// Shared helpers for the visitor page and the listener inbox.
window.Chat = (() => {
  const GROUP_WINDOW_MS = 5 * 60 * 1000; // messages within 5 min form one group
  const isTouch = window.matchMedia("(pointer: coarse)").matches;

  // localStorage can throw (private mode, blocked storage), so wrap it
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
    getJSON(k) { try { return JSON.parse(this.get(k)); } catch { return null; } },
  };

  /* ---------- Avatars & time ---------- */
  function hueFor(name) {
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return h % 360;
  }

  function initials(name) {
    return name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase() || "?";
  }

  function avatarEl(name, extraClass = "") {
    const a = document.createElement("div");
    a.className = ("avatar " + extraClass).trim();
    a.style.setProperty("--h", hueFor(name));
    a.textContent = initials(name);
    return a;
  }

  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const timeLabel = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  function dayLabel(t) {
    if (sameDay(t, Date.now())) return "Today";
    if (sameDay(t, Date.now() - 86400000)) return "Yesterday";
    return new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  }

  // Compact time for list rows: "10:42", "Yesterday", "3 Dec"
  function shortTime(t) {
    if (sameDay(t, Date.now())) return timeLabel(t);
    if (sameDay(t, Date.now() - 86400000)) return "Yesterday";
    return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  }

  /* ---------- Ticks: ✓ sent, ✓✓ delivered, blue ✓✓ read ---------- */
  const TICK_SVG = {
    sent: `<svg viewBox="0 0 16 11" width="16" height="11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6l2.8 2.8L11.5 2.5"/></svg>`,
    double: `<svg viewBox="0 0 16 11" width="16" height="11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M1 6l2.8 2.8L9.5 2.5"/><path d="M7.6 8.2l.6.6L14.5 2.5"/></svg>`,
  };
  const TICK_LABEL = { sent: "Sent", delivered: "Delivered", read: "Read" };

  function setTick(span, state) {
    if (span.dataset.state === state) return;
    span.dataset.state = state;
    span.className = "tick " + state;
    span.innerHTML = state === "sent" ? TICK_SVG.sent : TICK_SVG.double;
    span.title = TICK_LABEL[state];
    span.setAttribute("aria-label", TICK_LABEL[state]);
  }

  /* ---------- Message thread ---------- */
  // isMine(msg) -> boolean, avatarName(msg) -> name for the other side's avatar,
  // tickFor(msg) -> "sent" | "delivered" | "read" for my own messages
  function createThread(container, { isMine, avatarName, tickFor }) {
    let lastMsg = null;
    let lastRow = null;
    let ticks = []; // { msg, span } for my messages, so ticks can update later

    const isNearBottom = () =>
      container.scrollHeight - container.scrollTop - container.clientHeight < 120;

    const scrollToBottom = (smooth = true) =>
      container.scrollTo({ top: container.scrollHeight, behavior: smooth ? "smooth" : "instant" });

    function showEmpty(html) {
      const e = document.createElement("div");
      e.className = "empty";
      e.dataset.empty = "";
      e.innerHTML = html;
      container.appendChild(e);
    }

    function render(msg, animate = false) {
      container.querySelector("[data-empty]")?.remove();

      if (!lastMsg || !sameDay(lastMsg.time, msg.time)) {
        const d = document.createElement("div");
        d.className = "day";
        d.textContent = dayLabel(msg.time);
        container.appendChild(d);
        lastMsg = null;
        lastRow = null;
      }

      const mine = isMine(msg);
      const cont = lastMsg && lastMsg.sender === msg.sender && msg.time - lastMsg.time < GROUP_WINDOW_MS;

      const row = document.createElement("div");
      row.className = "row" + (mine ? " mine" : "") + (cont ? " cont" : "") + (animate ? " new" : "");

      const bubble = document.createElement("div");
      bubble.className = "bubble";
      const text = document.createElement("div");
      text.className = "text";
      text.textContent = msg.text; // textContent keeps it safe from HTML injection
      const time = document.createElement("div");
      time.className = "time";
      time.textContent = timeLabel(msg.time);
      if (mine && tickFor) {
        const span = document.createElement("span");
        setTick(span, tickFor(msg));
        time.append(span);
        ticks.push({ msg, span });
      }
      bubble.append(text, time);

      if (mine) row.append(bubble);
      else row.append(avatarEl(avatarName(msg)), bubble);

      if (cont && lastRow) lastRow.classList.add("has-next");
      container.appendChild(row);
      lastMsg = msg;
      lastRow = row;
    }

    function setHistory(history, emptyHtml) {
      container.innerHTML = "";
      lastMsg = null;
      lastRow = null;
      ticks = [];
      if (!history.length && emptyHtml) showEmpty(emptyHtml);
      history.forEach((m) => render(m));
      scrollToBottom(false);
    }

    // Re-check every tick after new receipts arrive (only changed ones touch the DOM)
    function refreshTicks() {
      if (tickFor) ticks.forEach(({ msg, span }) => setTick(span, tickFor(msg)));
    }

    return { render, setHistory, isNearBottom, scrollToBottom, refreshTicks };
  }

  /* ---------- "New messages" scroll button ---------- */
  function attachScrollHelper(thread, container, btn, badge) {
    let unread = 0;
    const hide = () => {
      btn.classList.add("hidden");
      badge.classList.add("hidden");
      unread = 0;
    };
    container.addEventListener("scroll", () => (thread.isNearBottom() ? hide() : btn.classList.remove("hidden")));
    btn.addEventListener("click", () => thread.scrollToBottom());

    return {
      // Render a live message and either follow it or count it as unread
      add(msg, mine) {
        const atBottom = thread.isNearBottom();
        thread.render(msg, true);
        if (atBottom || mine) return thread.scrollToBottom();
        unread++;
        badge.textContent = unread > 99 ? "99+" : unread;
        badge.classList.remove("hidden");
        btn.classList.remove("hidden");
      },
      reset: hide,
    };
  }

  /* ---------- Composer (textarea + send + typing) ---------- */
  function setupComposer({ form, input, sendBtn, onSend, onTyping }) {
    let timer = null;
    let typing = false;

    const setTyping = (on) => {
      if (on === typing) return;
      typing = on;
      onTyping(on);
    };
    const stopTyping = () => {
      clearTimeout(timer);
      setTyping(false);
    };
    const autosize = () => {
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight, 140) + "px";
    };
    const clear = () => {
      input.value = "";
      sendBtn.disabled = true;
      autosize();
    };

    input.addEventListener("input", () => {
      autosize();
      sendBtn.disabled = !input.value.trim();
      setTyping(true);
      clearTimeout(timer);
      timer = setTimeout(() => setTyping(false), 1500);
    });

    // Desktop: Enter sends, Shift+Enter = new line. Phones: Enter = new line, tap Send.
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !isTouch && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });

    // Keep the phone keyboard open when tapping Send
    sendBtn.addEventListener("pointerdown", (e) => e.preventDefault());

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      onSend(text);
      clear();
      stopTyping();
      input.focus();
    });

    return { clear, stopTyping };
  }

  // Tick state of a message I sent, given the other side's read/delivered pointers
  const tickState = (id, readUpTo, deliveredUpTo) =>
    id <= readUpTo ? "read" : id <= deliveredUpTo ? "delivered" : "sent";

  return { store, isTouch, avatarEl, shortTime, createThread, attachScrollHelper, setupComposer, setTick, tickState };
})();
