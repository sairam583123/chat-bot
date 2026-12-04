// Listener inbox: every visitor's private chat, reply to each one separately.
const {
  store, isTouch, avatarEl, shortTime, createThread, attachScrollHelper, setupComposer, setupPhotoPicker, setTick, tickState,
} = Chat;
const socket = io();
const $ = (id) => document.getElementById(id);

const el = {
  loginScreen: $("login-screen"),
  loginForm: $("login-form"),
  loginBtn: $("login-btn"),
  loginError: $("login-error"),
  key: $("key"),
  app: $("app"),
  banner: $("banner"),
  search: $("search"),
  list: $("conv-list"),
  threadAvatar: $("thread-avatar"),
  threadName: $("thread-name"),
  threadStatus: $("thread-status"),
  messages: $("messages"),
  input: $("message-input"),
};

const KEY_STORE = "chat:listenerKey";
const MOBILE = window.matchMedia("(max-width: 899px)");
const VISITOR_LINK = location.origin + "/";

let key = null; // set once logged in
let activeId = null; // open conversation
const convs = new Map(); // id -> summary
const typing = new Set(); // convIds where the visitor is typing
let receipts = null; // tick pointers of the open chat
let selecting = false; // select mode: tick chats to delete them
const selected = new Set(); // ticked chat ids
let visibleIds = []; // chats shown in the list right now (after search)

const thread = createThread(el.messages, {
  isMine: (m) => m.sender === "listener",
  avatarName: () => convs.get(activeId)?.name || "?",
  // My replies: blue when the visitor has read them
  tickFor: (m) => (receipts ? tickState(m.id, receipts.visitorRead, receipts.visitorDelivered) : "sent"),
  onReply: (m) => reply.set(m),
});

// "Replying to …" bar: the next message (text or photo) quotes the chosen one
const reply = Chat.setupReplyBar({
  bar: $("reply-bar"),
  name: $("reply-name"),
  text: $("reply-text"),
  thumb: $("reply-thumb"),
  cancel: $("reply-cancel"),
  input: el.input,
  nameOf: thread.nameOf,
});
const scroller = attachScrollHelper(thread, el.messages, $("scroll-btn"), $("unread"));

const composer = setupComposer({
  form: $("composer"),
  input: el.input,
  sendBtn: $("send-btn"),
  onSend: (text) => {
    if (!activeId) return;
    socket.emit("listener:message", { convId: activeId, text, replyTo: reply.id() });
    reply.clear();
  },
  onTyping: (on) => activeId && socket.emit("listener:typing", { convId: activeId, typing: on }),
});

// Photos into the open chat: attach button or paste
setupPhotoPicker({
  button: $("photo-btn"),
  input: $("photo-input"),
  textarea: el.input,
  getHeaders: () => {
    if (!activeId) return null;
    if (!socket.connected) return toast("Reconnecting… try again in a moment"), null;
    const headers = { "X-Socket-Id": socket.id, "X-Conv-Id": activeId };
    if (reply.id()) headers["X-Reply-To"] = String(reply.id());
    return headers;
  },
  onError: toast,
  onSent: () => reply.clear(),
});

/* ============ Login ============ */
function login(k, { silent = false } = {}) {
  el.loginBtn.disabled = true;
  el.loginError.textContent = "";

  socket.timeout(8000).emit("listener:join", k, (err, res) => {
    el.loginBtn.disabled = false;
    if (err || !res?.ok) {
      store.del(KEY_STORE);
      el.loginScreen.classList.remove("hidden");
      if (!silent) el.loginError.textContent = err ? "Can't reach the server. Try again." : res.error;
      return;
    }
    key = k;
    store.set(KEY_STORE, k);
    setMyName(res.name);
    loadConversations(res.conversations);
    el.loginScreen.classList.add("hidden");
    el.app.classList.remove("hidden");
  });
}

el.loginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (el.key.value) login(el.key.value);
});

const savedKey = store.get(KEY_STORE);
if (savedKey) {
  el.loginScreen.classList.add("hidden");
  login(savedKey, { silent: true });
}

$("logout-btn").addEventListener("click", () => {
  store.del(KEY_STORE);
  location.reload();
});

/* ============ Conversation list ============ */
function loadConversations(list) {
  convs.clear();
  list.forEach((c) => convs.set(c.id, c));
  renderList();
}

function renderList() {
  const q = el.search.value.trim().toLowerCase();
  const items = [...convs.values()]
    .filter((c) => !q || c.name.toLowerCase().includes(q))
    .sort((a, b) => (b.lastAt ?? b.createdAt) - (a.lastAt ?? a.createdAt));

  el.list.innerHTML = "";
  visibleIds = items.map((c) => c.id);

  if (!items.length) {
    el.list.appendChild(q ? emptySearch() : emptyInbox());
  }

  for (const c of items) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    const picked = selecting && selected.has(c.id);
    btn.className =
      "conv" +
      (!selecting && c.id === activeId ? " active" : "") +
      (c.unread ? " has-unread" : "") +
      (selecting ? " selecting" : "") +
      (picked ? " picked" : "");
    if (selecting) btn.setAttribute("aria-pressed", String(picked));
    btn.addEventListener("click", () => (selecting ? toggleSelect(c.id) : openConversation(c.id)));

    const main = document.createElement("div");
    main.className = "conv-main";

    const top = document.createElement("div");
    top.className = "conv-top";
    const name = document.createElement("span");
    name.className = "conv-name";
    name.textContent = c.name;
    const time = document.createElement("span");
    time.className = "conv-time";
    time.textContent = shortTime(c.lastAt ?? c.createdAt);
    top.append(name, time);

    const bottom = document.createElement("div");
    bottom.className = "conv-bottom";
    const preview = document.createElement("span");
    preview.className = "conv-preview";
    if (typing.has(c.id)) {
      preview.textContent = "typing…";
      preview.classList.add("typing");
    } else if (c.lastId) {
      const last = c.lastImage ? "📷 Photo" : c.lastText;
      if (c.lastSender === "listener") {
        // Like WhatsApp: tick before your own last message
        const tick = document.createElement("span");
        setTick(tick, tickState(c.lastId, c.visitorRead, c.visitorDelivered));
        preview.append(tick, "You: " + last);
      } else {
        preview.textContent = last;
      }
    } else {
      preview.textContent = "New visitor · no messages yet";
    }
    bottom.append(preview);
    if (c.unread) {
      const badge = document.createElement("span");
      badge.className = "count-badge";
      badge.textContent = c.unread > 99 ? "99+" : c.unread;
      bottom.append(badge);
    }

    main.append(top, bottom);
    if (selecting) {
      const check = document.createElement("span");
      check.className = "conv-check";
      check.setAttribute("aria-hidden", "true");
      check.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>`;
      btn.append(check);
    }
    btn.append(avatarEl(c.name, c.online ? "online" : ""), main);
    li.append(btn);
    el.list.appendChild(li);
  }

  updateTitle();
}

function emptyInbox() {
  const li = document.createElement("li");
  li.className = "inbox-empty";
  li.innerHTML = `<div class="emoji">📭</div><strong>No chats yet</strong>
    Share this link. Anyone who opens it can chat with you privately.`;
  const box = document.createElement("div");
  box.className = "link-box";
  const span = document.createElement("span");
  span.textContent = VISITOR_LINK;
  const btn = document.createElement("button");
  btn.textContent = "Copy";
  btn.addEventListener("click", copyLink);
  box.append(span, btn);
  li.append(box);
  return li;
}

function emptySearch() {
  const li = document.createElement("li");
  li.className = "inbox-empty";
  li.textContent = "No chats match your search.";
  return li;
}

el.search.addEventListener("input", renderList);

function updateTitle() {
  const total = [...convs.values()].reduce((n, c) => n + c.unread, 0);
  document.title = (total ? `(${total}) ` : "") + "Inbox · Mini Chat";
}

/* ============ Open a conversation ============ */
function openConversation(id) {
  const c = convs.get(id);
  if (!c) return;
  if (activeId !== id) {
    composer.stopTyping(); // typing and a half-made reply belong to the previous chat
    reply.clear();
  }

  activeId = id;
  el.app.classList.add("has-active", "show-thread");
  if (MOBILE.matches && !history.state?.thread) history.pushState({ thread: true }, "");

  el.threadName.textContent = c.name;
  const avatar = avatarEl(c.name); // new avatar so the colour matches this visitor
  avatar.id = "thread-avatar";
  el.threadAvatar.replaceWith(avatar);
  el.threadAvatar = avatar;
  updateThreadHeader();
  el.messages.innerHTML = "";
  scroller.reset();
  receipts = null;
  renderList();

  socket.emit("listener:open", id, (res) => {
    if (res?.ok && activeId === id) {
      receipts = res.receipts;
      thread.setHistory(res.history, emptyThreadHtml(c));
    }
  });
  if (!isTouch) el.input.focus();
}

function closeConversation() {
  composer.stopTyping();
  reply.clear();
  el.app.classList.remove("show-thread");
  if (!MOBILE.matches) return;
  activeId = null; // on phones, leaving the chat means you are no longer reading it
  el.app.classList.remove("has-active");
  renderList();
}

$("back-btn").addEventListener("click", () => (history.state?.thread ? history.back() : closeConversation()));
window.addEventListener("popstate", () => el.app.classList.contains("show-thread") && closeConversation());

function updateThreadHeader() {
  const c = convs.get(activeId);
  if (!c) return;
  const s = el.threadStatus;
  s.classList.remove("online", "typing");
  if (typing.has(c.id)) {
    s.textContent = "typing…";
    s.classList.add("typing");
  } else if (c.online) {
    s.textContent = "Online";
    s.classList.add("online");
  } else {
    s.textContent = "Offline";
  }
  el.threadAvatar.classList.toggle("online", !!c.online);
}

const emptyThreadHtml = (c, cleared = false) =>
  cleared
    ? `<div class="emoji">🧹</div><strong>Chat cleared</strong>
      All messages were deleted for you and ${escapeHtml(c?.name || "the visitor")}.`
    : `<div class="emoji">🙂</div><strong>${escapeHtml(c?.name || "Visitor")} joined</strong>
      They haven't written yet. Say hi first!`;

function escapeHtml(s) {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

/* ============ Live events ============ */
socket.on("conversation", (c) => {
  convs.set(c.id, c);
  // Viewing this chat right now -> mark the new message as read
  if (c.id === activeId && c.unread && document.visibilityState === "visible") {
    socket.emit("listener:read", c.id);
  }
  if (c.id === activeId) {
    el.threadName.textContent = c.name;
    updateThreadHeader();
  }
  renderList();
});

socket.on("message", (msg) => {
  if (msg.convId !== activeId) return;
  if (msg.sender === "visitor") typing.delete(msg.convId);
  scroller.add(msg, msg.sender === "listener");
  updateThreadHeader();
});

socket.on("receipts", (r) => {
  if (r.convId !== activeId) return;
  receipts = r;
  thread.refreshTicks();
});

// Messages were deleted (from this tab or another one): redraw the open chat without them
socket.on("messages-deleted", (res) => {
  if (res.convId !== activeId) return;
  receipts = res.receipts;
  thread.setHistory(res.history, emptyThreadHtml(convs.get(activeId), true));
  scroller.reset();
  if (reply.id() && !thread.has(reply.id())) reply.clear(); // the message being replied to is gone
});

socket.on("typing", ({ convId, typing: on }) => {
  on ? typing.add(convId) : typing.delete(convId);
  if (convId === activeId) updateThreadHeader();
  renderList();
});

document.addEventListener("visibilitychange", () => {
  const c = convs.get(activeId);
  if (document.visibilityState === "visible" && c?.unread) socket.emit("listener:read", c.id);
});

socket.on("connect", () => {
  el.banner.classList.add("hidden");
  if (!key) return;
  // The server forgets this tab after a disconnect: log in again and refresh
  socket.emit("listener:join", key, (res) => {
    if (!res?.ok) return;
    setMyName(res.name);
    loadConversations(res.conversations);
    if (activeId) openConversation(activeId);
  });
});

socket.on("disconnect", () => {
  if (key) el.banner.classList.remove("hidden");
  typing.clear();
});

/* ============ Your name (what visitors see) ============ */
const nameEl = {
  view: $("profile-view"),
  editBtn: $("edit-name-btn"),
  form: $("name-form"),
  input: $("name-input"),
  cancel: $("cancel-name-btn"),
  name: $("me-name"),
  avatar: $("me-avatar"),
};
let myName = "Listener";

function setMyName(name) {
  myName = name;
  nameEl.name.textContent = name;
  nameEl.avatar.textContent = [...name.trim()][0]?.toUpperCase() || "L";
}

function setEditing(on) {
  nameEl.view.classList.toggle("hidden", on);
  nameEl.editBtn.classList.toggle("hidden", on);
  nameEl.form.classList.toggle("hidden", !on);
  if (on) {
    nameEl.input.value = myName;
    nameEl.input.focus();
    nameEl.input.select();
  }
}

nameEl.view.addEventListener("click", () => setEditing(true));
nameEl.editBtn.addEventListener("click", () => setEditing(true));
nameEl.cancel.addEventListener("click", () => setEditing(false));
nameEl.input.addEventListener("keydown", (e) => e.key === "Escape" && setEditing(false));

nameEl.form.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = nameEl.input.value.trim();
  if (!name) return;
  if (name === myName) return setEditing(false);

  socket.timeout(8000).emit("listener:rename", name, (err, res) => {
    if (err || !res?.ok) return toast(err ? "Can't reach the server" : res.error);
    setMyName(res.name);
    setEditing(false);
    toast("Name updated for all visitors");
  });
});

// Renamed from another listener tab or device
socket.on("listener-name", setMyName);

/* ============ Delete messages (oldest first, for both sides) ============ */
const del = {
  dialog: $("delete-dialog"),
  form: $("delete-form"),
  info: $("delete-info"),
  input: $("delete-count"),
  hint: $("delete-hint"),
  error: $("delete-error"),
  confirm: $("delete-confirm"),
};
let delConv = null; // chat the dialog is for
let delTotal = 0; // its message count when the dialog opened

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Number typed in the box, capped at the total (more than the total = all)
function deleteCount() {
  const n = Number(del.input.value);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, delTotal) : 0;
}

function updateDeleteHint() {
  const n = deleteCount();
  del.error.textContent = "";
  del.confirm.disabled = !n;
  if (!n) {
    del.hint.textContent = `Enter a number from 1 to ${delTotal}.`;
    del.confirm.textContent = "Delete";
  } else if (n >= delTotal) {
    del.hint.textContent = `The whole chat (all ${plural(delTotal, "message")}) will be deleted.`;
    del.confirm.textContent = "Delete all";
  } else {
    del.hint.textContent = `Messages 1 to ${n} will be deleted. The newest ${delTotal - n} stay.`;
    del.confirm.textContent = `Delete ${plural(n, "message")}`;
  }
}

$("delete-btn").addEventListener("click", () => {
  const id = activeId;
  if (!id) return;
  socket.timeout(8000).emit("listener:count", id, (err, res) => {
    if (err || !res?.ok) return toast(err ? "Can't reach the server" : res.error);
    if (activeId !== id) return; // switched chats meanwhile
    if (!res.total) return openDeleteChats([id]); // nothing to trim: offer to delete the chat itself

    delConv = id;
    delTotal = res.total;
    del.info.textContent = `Your chat with ${convs.get(id)?.name || "this visitor"} has ${plural(delTotal, "message")}.`;
    del.input.max = delTotal;
    del.input.value = "";
    updateDeleteHint();
    del.dialog.showModal();
    del.input.focus();
  });
});

del.input.addEventListener("input", updateDeleteHint);
$("delete-all-btn").addEventListener("click", () => {
  del.input.value = delTotal;
  updateDeleteHint();
  del.confirm.focus();
});
$("delete-cancel").addEventListener("click", () => del.dialog.close());

del.form.addEventListener("submit", (e) => {
  e.preventDefault();
  const n = deleteCount();
  if (!n) return;
  // "All" also removes anything the visitor sent after the dialog opened
  const payload = n >= delTotal ? { convId: delConv, all: true } : { convId: delConv, count: n };
  del.confirm.disabled = true;

  socket.timeout(8000).emit("listener:delete", payload, (err, res) => {
    del.confirm.disabled = false;
    if (err || !res?.ok) {
      del.error.textContent = err ? "Can't reach the server. Try again." : res.error;
      return;
    }
    del.dialog.close();
    toast(res.left ? `Deleted ${plural(res.deleted, "message")}` : "Chat cleared");
  });
});

/* ============ Delete whole chats (select mode) ============ */
const sel = { bar: $("select-bar"), btn: $("select-btn"), count: $("select-count"), all: $("select-all"), del: $("select-delete") };

function setSelecting(on) {
  selecting = on;
  selected.clear();
  sel.bar.hidden = !on;
  sel.btn.classList.toggle("on", on);
  sel.btn.setAttribute("aria-pressed", String(on));
  renderList();
  updateSelectBar();
}

function toggleSelect(id) {
  selected.has(id) ? selected.delete(id) : selected.add(id);
  renderList();
  updateSelectBar();
}

const allVisiblePicked = () => visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

function updateSelectBar() {
  const n = selected.size;
  sel.count.textContent = n ? `${n} selected` : "Tap chats to select";
  sel.del.disabled = !n;
  sel.del.textContent = n ? `Delete (${n})` : "Delete";
  sel.all.textContent = allVisiblePicked() ? "Clear" : "Select all";
  sel.all.disabled = !visibleIds.length;
}

sel.btn.addEventListener("click", () => setSelecting(!selecting));
$("select-cancel").addEventListener("click", () => setSelecting(false));
sel.all.addEventListener("click", () => {
  const clear = allVisiblePicked();
  visibleIds.forEach((id) => (clear ? selected.delete(id) : selected.add(id))); // "all" = what the search shows
  renderList();
  updateSelectBar();
});
sel.del.addEventListener("click", () => openDeleteChats([...selected]));
el.search.addEventListener("input", () => selecting && updateSelectBar());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && selecting && !document.querySelector("dialog[open]")) setSelecting(false);
});

// Confirm dialog (also used for one chat from the 🗑 dialog)
const dc = {
  dialog: $("delete-chats-dialog"),
  form: $("delete-chats-form"),
  title: $("delete-chats-title"),
  names: $("delete-chats-names"),
  error: $("delete-chats-error"),
  confirm: $("delete-chats-confirm"),
};
let dcIds = [];
const NAMES_SHOWN = 8;

function openDeleteChats(ids) {
  dcIds = ids.filter((id) => convs.has(id));
  if (!dcIds.length) return;
  const n = dcIds.length;
  dc.title.textContent = n === 1 ? `Delete chat with ${convs.get(dcIds[0]).name}?` : `Delete ${n} chats?`;
  dc.names.innerHTML = "";
  for (const id of dcIds.slice(0, NAMES_SHOWN)) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = convs.get(id).name;
    li.append(avatarEl(convs.get(id).name), name);
    dc.names.append(li);
  }
  if (n > NAMES_SHOWN) {
    const more = document.createElement("li");
    more.className = "more";
    more.textContent = `+ ${n - NAMES_SHOWN} more`;
    dc.names.append(more);
  }
  dc.error.textContent = "";
  dc.confirm.disabled = false;
  dc.confirm.textContent = n === 1 ? "Delete chat" : `Delete ${n} chats`;
  dc.dialog.showModal();
  $("delete-chats-cancel").focus(); // the safe button gets focus, not Delete
}

$("delete-chats-cancel").addEventListener("click", () => dc.dialog.close());

dc.form.addEventListener("submit", (e) => {
  e.preventDefault();
  dc.confirm.disabled = true;
  socket.timeout(10000).emit("listener:delete-chats", { ids: dcIds }, (err, res) => {
    dc.confirm.disabled = false;
    if (err || !res?.ok) {
      dc.error.textContent = err ? "Can't reach the server. Try again." : res.error;
      return;
    }
    dc.dialog.close();
    if (selecting) setSelecting(false);
    toast(res.deleted === 1 ? "Chat deleted" : `Deleted ${res.deleted} chats`);
  });
});

// "Delete whole chat" inside the delete-messages dialog
$("delete-whole-chat").addEventListener("click", () => {
  del.dialog.close();
  openDeleteChats([delConv]);
});

// Chats deleted (from this tab or another one): drop them from the list, close the open one
socket.on("conversations-removed", (ids) => {
  for (const id of ids) {
    convs.delete(id);
    typing.delete(id);
    selected.delete(id);
    if (id === activeId) leaveDeletedChat();
  }
  renderList();
  if (selecting) updateSelectBar();
});

function leaveDeletedChat() {
  composer.stopTyping();
  reply.clear();
  if (del.dialog.open) del.dialog.close();
  activeId = null;
  receipts = null;
  el.messages.innerHTML = "";
  el.app.classList.remove("has-active", "show-thread");
  if (history.state?.thread) history.back(); // phones: the back button shouldn't reopen it
}

/* ============ Copy visitor link ============ */
async function copyLink() {
  try {
    await navigator.clipboard.writeText(VISITOR_LINK);
    toast("Visitor link copied");
  } catch {
    prompt("Copy this link:", VISITOR_LINK);
  }
}
$("copy-link-btn").addEventListener("click", copyLink);

function toast(text) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 1800);
}

// Refresh "Yesterday" / times in the list once a minute
setInterval(renderList, 60000);
