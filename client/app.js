// Visitor page: one private chat with the listener.
const { store, isTouch, createThread, attachScrollHelper, setupComposer, tickState } = Chat;
const socket = io();
const $ = (id) => document.getElementById(id);

const el = {
  joinScreen: $("join-screen"),
  joinForm: $("join-form"),
  joinBtn: $("join-btn"),
  joinError: $("join-error"),
  username: $("username"),
  app: $("app"),
  listenerAvatar: $("listener-avatar"),
  listenerName: $("listener-name"),
  status: $("status"),
  newChatBtn: $("new-chat-btn"),
  banner: $("banner"),
  messages: $("messages"),
};

const SAVE_KEY = "chat:visitor"; // { id, name } so a returning visitor gets the same chat
let me = null;
let listenerOnline = false;
let listenerTyping = false;
let receipts = { listenerRead: 0, listenerDelivered: 0, visitorRead: 0 }; // tick pointers
let lastListenerMsgId = 0; // newest reply from the listener we have shown
let listenerMsgIds = []; // ids of the listener's replies, to count unread ones

// Inside the website popup (widget.js) the page stays "visible" even while the popup is
// closed, so the widget tells us when it is open; only then do replies count as read.
const EMBED = document.documentElement.classList.contains("embed");
let panelOpen = !EMBED;
const toWidget = (type, data = {}) => EMBED && parent.postMessage({ source: "mini-chat", type, ...data }, "*");
const BASE_TITLE = document.title;
const sendUnread = () => {
  const count = listenerMsgIds.filter((id) => id > receipts.visitorRead).length;
  toWidget("unread", { count }); // the website popup shows it on its badge and tab title
  if (!EMBED) document.title = (count ? `(${count > 99 ? "99+" : count}) ` : "") + BASE_TITLE; // the /chat page's own tab
};

const EMPTY_HTML = `<div class="emoji">👋</div><strong>Say hello!</strong>
  Your chat is private. Only the listener can read it.`;

const thread = createThread(el.messages, {
  isMine: (m) => m.sender === "visitor",
  avatarName: () => el.listenerName.textContent,
  // My messages: blue when the listener has read them
  tickFor: (m) => tickState(m.id, receipts.listenerRead, receipts.listenerDelivered),
  onReply: (m) => reply.set(m),
});

// "Replying to …" bar: the next message (text or photo) quotes the chosen one
const reply = Chat.setupReplyBar({
  bar: $("reply-bar"),
  name: $("reply-name"),
  text: $("reply-text"),
  thumb: $("reply-thumb"),
  cancel: $("reply-cancel"),
  input: $("message-input"),
  nameOf: thread.nameOf,
});

// Show/refresh a chat's history and receipts (used on join and on reconnect)
function loadChat(res) {
  if (res.receipts) receipts = res.receipts;
  listenerMsgIds = res.history.filter((m) => m.sender === "listener").map((m) => m.id);
  lastListenerMsgId = Math.max(0, ...listenerMsgIds);
  thread.setHistory(res.history, EMPTY_HTML);
  markRead();
}

// Tell the server we've seen the listener's replies (turns their ticks blue)
function markRead() {
  if (me && panelOpen && document.visibilityState === "visible" && lastListenerMsgId > receipts.visitorRead) {
    receipts.visitorRead = lastListenerMsgId; // avoid sending twice
    socket.emit("visitor:read");
  }
  sendUnread();
}
document.addEventListener("visibilitychange", markRead);
window.addEventListener("focus", markRead);
const scroller = attachScrollHelper(thread, el.messages, $("scroll-btn"), $("unread"));

setupComposer({
  form: $("composer"),
  input: $("message-input"),
  sendBtn: $("send-btn"),
  onSend: (text) => {
    socket.emit("visitor:message", { text, replyTo: reply.id() });
    reply.clear();
  },
  onTyping: (on) => socket.emit("visitor:typing", on),
});

// Photos: attach button or paste. The server checks this tab's live chat connection.
Chat.setupPhotoPicker({
  button: $("photo-btn"),
  input: $("photo-input"),
  textarea: $("message-input"),
  getHeaders: () => {
    if (!me) return null;
    if (!socket.connected) return toast("Reconnecting… try again in a moment"), null;
    return reply.id() ? { "X-Socket-Id": socket.id, "X-Reply-To": String(reply.id()) } : { "X-Socket-Id": socket.id };
  },
  onError: toast,
  onSent: () => reply.clear(),
});

function toast(text) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

/* ============ Join ============ */
function join(name, id, { silent = false } = {}) {
  el.joinBtn.disabled = true;
  el.joinError.textContent = "";

  socket.timeout(8000).emit("visitor:join", { name, id }, (err, res) => {
    el.joinBtn.disabled = false;
    if (err || !res?.ok) {
      if (silent) return showJoinScreen(name); // auto-resume failed: let them try again
      el.joinError.textContent = err ? "Can't reach the server. Try again." : res.error;
      return;
    }

    me = { id: res.id, name: res.name };
    store.set(SAVE_KEY, JSON.stringify(me));

    setListenerName(res.listenerName);
    listenerOnline = res.listenerOnline;
    updateStatus();

    el.joinScreen.classList.add("hidden");
    el.app.classList.remove("hidden"); // must be visible before setHistory can scroll
    loadChat(res);
    scroller.reset();
    if (!isTouch && panelOpen) $("message-input").focus();
  });
}

function showJoinScreen(prefill = "") {
  el.app.classList.add("hidden");
  el.joinScreen.classList.remove("hidden");
  el.username.value = prefill;
}

el.joinForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = el.username.value.trim();
  if (name) join(name, null);
});

// Returning visitor: resume the same chat straight away
const saved = store.getJSON(SAVE_KEY);
if (saved?.id && saved?.name) {
  el.joinScreen.classList.add("hidden");
  join(saved.name, saved.id, { silent: true });
}

/* ============ Website popup (embed mode) ============ */
if (EMBED) {
  document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => toWidget("close")));
  document.addEventListener("keydown", (e) => e.key === "Escape" && toWidget("close"));

  window.addEventListener("message", (e) => {
    if (e.source !== parent || e.data?.source !== "mini-chat-widget" || e.data.type !== "panel") return;
    panelOpen = !!e.data.open;
    if (!panelOpen) return;
    markRead();
    if (!isTouch) (me ? $("message-input") : el.username).focus();
  });
}

el.newChatBtn.addEventListener("click", () => {
  if (!confirm("Start a new chat? This one will be closed on this device.")) return;
  store.del(SAVE_KEY);
  location.reload();
});

/* ============ Connection ============ */
socket.on("connect", () => {
  el.banner.classList.add("hidden");
  // The server forgets this tab after a disconnect, so re-join silently
  if (me) {
    socket.emit("visitor:join", me, (res) => {
      if (!res?.ok) return;
      listenerOnline = res.listenerOnline;
      updateStatus();
      loadChat(res);
    });
  }
});

socket.on("disconnect", () => {
  if (me) el.banner.classList.remove("hidden");
  listenerTyping = false;
  updateStatus();
});

/* ============ Live events ============ */
socket.on("message", (msg) => {
  if (me && msg.convId === me.id) {
    if (msg.sender === "listener") {
      listenerTyping = false;
      lastListenerMsgId = Math.max(lastListenerMsgId, msg.id);
      listenerMsgIds.push(msg.id);
    }
    scroller.add(msg, msg.sender === "visitor");
    updateStatus();
    markRead();
  }
});

socket.on("receipts", (r) => {
  if (!me || r.convId !== me.id) return;
  receipts = { ...r, visitorRead: Math.max(r.visitorRead, receipts.visitorRead) };
  thread.refreshTicks();
  sendUnread(); // read in another tab -> clear the badge here too
});

// The listener deleted messages from this chat: redraw it without them
socket.on("messages-deleted", (res) => {
  if (!me || res.convId !== me.id) return;
  loadChat(res);
  scroller.reset();
  if (reply.id() && !thread.has(reply.id())) reply.clear(); // the message being replied to is gone
});

// The listener deleted this whole chat: empty it. Writing again starts a fresh chat.
socket.on("chat-deleted", ({ convId }) => {
  if (!me || convId !== me.id) return;
  reply.clear();
  loadChat({ history: [], receipts: { listenerRead: 0, listenerDelivered: 0, visitorRead: 0, visitorDelivered: 0 } });
  scroller.reset();
});

// The listener renamed themselves: update the header and avatars in the chat
socket.on("listener-name", (name) => {
  setListenerName(name);
  el.messages.querySelectorAll(".row:not(.mine) .avatar").forEach((a) => a.replaceWith(Chat.avatarEl(name)));
});

function setListenerName(name) {
  el.listenerName.textContent = name;
  el.listenerAvatar.textContent = [...name.trim()][0]?.toUpperCase() || "L";
}

socket.on("listener-status", (online) => {
  listenerOnline = online;
  if (!online) listenerTyping = false;
  updateStatus();
});

socket.on("typing", (on) => {
  listenerTyping = on;
  updateStatus();
});

function updateStatus() {
  const s = el.status;
  s.classList.remove("online", "typing");
  if (!socket.connected) s.textContent = "Offline";
  else if (listenerTyping) {
    s.textContent = "typing…";
    s.classList.add("typing");
  } else if (listenerOnline) {
    s.textContent = "Online";
    s.classList.add("online");
  } else {
    s.textContent = "Away · will reply when back";
  }
  el.listenerAvatar.classList.toggle("online", listenerOnline && socket.connected);
}
