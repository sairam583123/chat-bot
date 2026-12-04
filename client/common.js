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

  /* ---------- Links in messages ---------- */
  // http(s)://… and www.… become clickable links; everything else stays plain text.
  // Built with DOM nodes (never innerHTML), so a message can't inject HTML.
  const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;

  // Leave sentence punctuation outside the link: "see example.com." / "(https://example.com)".
  // A ")" stays only if it closes a "(" inside the link, e.g. wiki/Foo_(bar)
  const count = (s, ch) => s.split(ch).length - 1;
  function trimUrl(raw) {
    for (;;) {
      const end = raw.slice(-1);
      if (/[.,!?;:'"]/.test(end) || (end === ")" && count(raw, ")") > count(raw, "("))) raw = raw.slice(0, -1);
      else return raw;
    }
  }

  function linkify(el, text) {
    let last = 0;
    for (const m of text.matchAll(URL_RE)) {
      const raw = trimUrl(m[0]);
      let url;
      try {
        url = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
      } catch {
        continue; // not a real link: stays plain text
      }
      if (m.index > last) el.append(text.slice(last, m.index));
      const a = document.createElement("a");
      a.href = url.href;
      a.textContent = raw;
      a.target = "_blank"; // new tab: never navigate away from the chat (or inside the popup)
      a.rel = "noopener noreferrer";
      el.append(a);
      last = m.index + raw.length;
    }
    if (last < text.length) el.append(text.slice(last));
  }

  /* ---------- Photos ---------- */
  const PHOTO_MAX_SIDE = 1600; // px, longest side after shrinking
  const PHOTO_MAX_BYTES = 2.5 * 1024 * 1024; // the server accepts up to 3 MB

  // Shrink in the browser (fast uploads, small database) and re-encode as JPEG.
  // Re-encoding also drops hidden photo data such as GPS location.
  async function preparePhoto(file) {
    if (file.type && !file.type.startsWith("image/")) throw new Error("Please choose a photo");
    let bmp;
    try {
      bmp = await createImageBitmap(file); // follows the photo's rotation (EXIF)
    } catch {
      throw new Error("This photo format isn't supported. Try a JPG or PNG.");
    }
    // Small GIFs are sent as they are, so they keep their animation
    if (file.type === "image/gif" && file.size <= PHOTO_MAX_BYTES) {
      const out = { blob: file, width: bmp.width, height: bmp.height };
      bmp.close();
      return out;
    }
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bmp.width, bmp.height));
    const width = Math.max(1, Math.round(bmp.width * scale));
    const height = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // transparent PNGs get a white background
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bmp, 0, 0, width, height);
    bmp.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error("Couldn't read this photo");
    if (blob.size > PHOTO_MAX_BYTES) throw new Error("This photo is too large");
    return { blob, width, height };
  }

  // Attach button + hidden file input + paste into the message box.
  // getHeaders() -> extra request headers (who is sending), or null to cancel.
  function setupPhotoPicker({ button, input, textarea, getHeaders, onError, onSent }) {
    let busy = false;

    async function send(file) {
      if (busy || !file) return;
      const headers = getHeaders();
      if (!headers) return;
      busy = true;
      button.disabled = true;
      button.classList.add("busy");
      try {
        const { blob, width, height } = await preparePhoto(file);
        let res;
        try {
          res = await fetch("/chat/photo", {
            method: "POST",
            headers: { "Content-Type": blob.type || "application/octet-stream", "X-Image-Size": `${width}x${height}`, ...headers },
            body: blob,
          });
        } catch {
          throw new Error("Can't reach the server. Try again.");
        }
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "Couldn't send the photo");
        // The photo arrives back as a normal "message" event, like a text message
        onSent?.();
      } catch (err) {
        onError(err.message || "Couldn't send the photo");
      } finally {
        busy = false;
        button.disabled = false;
        button.classList.remove("busy");
      }
    }

    button.addEventListener("pointerdown", (e) => e.preventDefault()); // keep the phone keyboard as it is
    button.addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      const file = input.files[0];
      input.value = ""; // the same photo can be picked again
      send(file);
    });
    // Paste a screenshot / copied image straight into the message box
    textarea.addEventListener("paste", (e) => {
      const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith("image/"));
      if (file) {
        e.preventDefault();
        send(file);
      }
    });
  }

  // Full-screen photo viewer (click anywhere or Esc to close)
  let viewer = null;
  function openPhoto(src) {
    if (!viewer) {
      viewer = document.createElement("div");
      viewer.className = "viewer";
      viewer.hidden = true;
      viewer.setAttribute("role", "dialog");
      viewer.setAttribute("aria-modal", "true");
      viewer.setAttribute("aria-label", "Photo");
      viewer.innerHTML = `
        <button type="button" class="viewer-close" aria-label="Close photo">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
        <img alt="Photo" />`;
      viewer.addEventListener("click", (e) => e.target.tagName !== "IMG" && closePhoto());
      // Capture phase: Esc closes the photo first, not the whole chat popup
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !viewer.hidden) {
          e.stopPropagation();
          closePhoto();
        }
      }, true);
      document.body.append(viewer);
    }
    viewer.querySelector("img").src = src;
    viewer.hidden = false;
    viewer.querySelector(".viewer-close").focus();
  }
  function closePhoto() {
    if (viewer) viewer.hidden = true;
  }

  // The photo inside a message bubble. Width/height reserve its space before it loads,
  // so the chat doesn't jump while scrolling.
  function photoEl(image) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "photo-btn";
    btn.setAttribute("aria-label", "Open photo");
    const img = document.createElement("img");
    img.alt = "Photo";
    img.decoding = "async";
    if (image.w && image.h) {
      img.width = image.w;
      img.height = image.h;
    }
    img.src = "/chat/photo/" + encodeURIComponent(image.id);
    img.addEventListener("error", () => {
      const gone = document.createElement("div");
      gone.className = "photo-missing";
      gone.textContent = "Photo unavailable";
      btn.replaceWith(gone);
    });
    btn.append(img);
    btn.addEventListener("click", () => openPhoto(img.src));
    return btn;
  }

  /* ---------- Replies ---------- */
  const REPLY_SVG = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>`;
  const quoteText = (q) => q.text || (q.imageId || q.image ? "📷 Photo" : "");

  /* ---------- Message thread ---------- */
  // isMine(msg) -> boolean, avatarName(msg) -> name for the other side's avatar,
  // tickFor(msg) -> "sent" | "delivered" | "read" for my own messages,
  // onReply(msg) -> the user chose to reply to msg (reply button or swipe right)
  function createThread(container, { isMine, avatarName, tickFor, onReply }) {
    let lastMsg = null;
    let lastRow = null;
    let ticks = []; // { msg, span } for my messages, so ticks can update later
    let byId = new Map(); // message id -> msg, for replies

    const isNearBottom = () =>
      container.scrollHeight - container.scrollTop - container.clientHeight < 120;

    const scrollToBottom = (smooth = true) =>
      container.scrollTo({ top: container.scrollHeight, behavior: smooth ? "smooth" : "instant" });

    // "You" for my messages, otherwise the other person's name
    const nameOf = (sender) => (isMine({ sender }) ? "You" : avatarName({ sender }));

    // Scroll to a message and flash it (tapping a quote)
    function jumpTo(id) {
      const row = container.querySelector(`.row[data-id="${Number(id)}"]`);
      if (!row) return;
      row.scrollIntoView({ block: "center", behavior: "smooth" });
      row.classList.remove("flash");
      void row.offsetWidth; // restart the animation
      row.classList.add("flash");
      setTimeout(() => row.classList.remove("flash"), 1400);
    }

    // The quoted message at the top of a reply bubble
    function quoteEl(q) {
      const box = document.createElement("button");
      box.type = "button";
      box.className = "quote" + (q.deleted ? " deleted" : "");
      if (q.deleted) {
        box.textContent = "🚫 Original message was deleted";
        box.disabled = true;
        return box;
      }
      const body = document.createElement("span");
      body.className = "quote-body";
      const name = document.createElement("span");
      name.className = "quote-name";
      name.textContent = nameOf(q.sender);
      const text = document.createElement("span");
      text.className = "quote-text";
      text.textContent = quoteText(q);
      body.append(name, text);
      box.append(body);
      if (q.imageId) {
        const img = document.createElement("img");
        img.className = "quote-thumb";
        img.alt = "";
        img.src = "/chat/photo/" + encodeURIComponent(q.imageId);
        img.addEventListener("error", () => img.remove());
        box.append(img);
      }
      box.setAttribute("aria-label", `Reply to ${name.textContent}: ${text.textContent}. Show message`);
      box.addEventListener("click", () => jumpTo(q.id));
      return box;
    }

    // Swipe a message to the right to reply (phones)
    let swipe = null;
    const SWIPE_AT = 56; // px
    container.addEventListener("pointerdown", (e) => {
      if (!onReply || e.pointerType !== "touch") return;
      const row = e.target.closest(".row[data-id]");
      if (row) swipe = { row, x: e.clientX, y: e.clientY, dx: 0, on: false };
    });
    container.addEventListener("pointermove", (e) => {
      if (!swipe) return;
      const dx = e.clientX - swipe.x;
      const dy = e.clientY - swipe.y;
      if (!swipe.on) {
        if (Math.abs(dy) > 12 || dx < -12) return void (swipe = null); // scrolling, not swiping
        if (dx < 12) return;
        swipe.on = true;
        swipe.row.classList.add("swiping");
      }
      swipe.dx = Math.max(0, Math.min(dx, 90));
      swipe.row.style.transform = `translateX(${swipe.dx}px)`;
      swipe.row.classList.toggle("swipe-ready", swipe.dx >= SWIPE_AT);
    });
    const endSwipe = () => {
      if (!swipe) return;
      const { row, dx, on } = swipe;
      swipe = null;
      if (!on) return;
      row.classList.remove("swiping", "swipe-ready");
      row.style.transform = "";
      if (dx >= SWIPE_AT) {
        if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(10); // tiny buzz on phones
        onReply(byId.get(Number(row.dataset.id)));
      }
    };
    container.addEventListener("pointerup", endSwipe);
    container.addEventListener("pointercancel", endSwipe);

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
      row.dataset.id = msg.id;
      byId.set(msg.id, msg);

      const bubble = document.createElement("div");
      bubble.className = "bubble" + (msg.image ? " photo" : "");
      if (msg.replyTo) bubble.append(quoteEl(msg.replyTo));
      if (msg.image) bubble.append(photoEl(msg.image));
      if (msg.text) {
        const text = document.createElement("div");
        text.className = "text";
        linkify(text, msg.text); // links clickable, the rest as plain text (safe from HTML injection)
        bubble.append(text);
      }
      const time = document.createElement("div");
      time.className = "time";
      time.textContent = timeLabel(msg.time);
      if (mine && tickFor) {
        const span = document.createElement("span");
        setTick(span, tickFor(msg));
        time.append(span);
        ticks.push({ msg, span });
      }
      bubble.append(time);

      if (mine) row.append(bubble);
      else row.append(avatarEl(avatarName(msg)), bubble);

      // Reply button next to the bubble (shows on hover / focus)
      if (onReply) {
        const replyBtn = document.createElement("button");
        replyBtn.type = "button";
        replyBtn.className = "reply-btn";
        replyBtn.title = "Reply";
        replyBtn.setAttribute("aria-label", "Reply");
        replyBtn.innerHTML = REPLY_SVG;
        replyBtn.addEventListener("pointerdown", (e) => e.preventDefault()); // keep the keyboard as it is
        replyBtn.addEventListener("click", () => onReply(msg));
        row.append(replyBtn);
      }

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
      byId = new Map();
      if (!history.length && emptyHtml) showEmpty(emptyHtml);
      history.forEach((m) => render(m));
      scrollToBottom(false);
    }

    // Re-check every tick after new receipts arrive (only changed ones touch the DOM)
    function refreshTicks() {
      if (tickFor) ticks.forEach(({ msg, span }) => setTick(span, tickFor(msg)));
    }

    return { render, setHistory, isNearBottom, scrollToBottom, refreshTicks, nameOf, has: (id) => byId.has(id) };
  }

  /* ---------- "Replying to …" bar above the message box ---------- */
  // Elements: bar, name, text, thumb (img), cancel button; input = the message textarea.
  // nameOf(sender) -> "You" / the other person's name.
  function setupReplyBar({ bar, name, text, thumb, cancel, input, nameOf }) {
    let current = null;

    function set(msg) {
      if (!msg) return;
      current = msg;
      name.textContent = "Replying to " + nameOf(msg.sender);
      text.textContent = quoteText(msg);
      thumb.hidden = !msg.image;
      if (msg.image) thumb.src = "/chat/photo/" + encodeURIComponent(msg.image.id);
      bar.hidden = false;
      input.focus();
    }
    function clear() {
      current = null;
      bar.hidden = true;
      thumb.removeAttribute("src");
    }

    cancel.addEventListener("pointerdown", (e) => e.preventDefault());
    cancel.addEventListener("click", clear);
    // Esc in the message box cancels the reply first (not the whole chat popup)
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && current) {
        e.stopPropagation();
        clear();
      }
    });

    return { set, clear, id: () => current?.id ?? null };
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

  return {
    store, isTouch, avatarEl, shortTime, createThread, attachScrollHelper, setupComposer, setupPhotoPicker,
    setupReplyBar, setTick, tickState,
  };
})();
