const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");
const { Server } = require("socket.io");
const db = require("./db");
const site = require("./site");

const PORT = process.env.PORT || 3000;
const NAME_MAX = 30;
// Default name; the listener can change it from the inbox (saved in the DB)
let listenerName = (process.env.LISTENER_NAME || "Listener").slice(0, NAME_MAX);
const LISTENER_KEY = process.env.LISTENER_KEY || "listener";
if (!process.env.LISTENER_KEY) {
  console.warn('LISTENER_KEY not set -> the listener password is "listener". Set LISTENER_KEY before going live!');
}

const CLIENT_DIR = path.join(__dirname, "..", "client");
const app = express();
const server = http.createServer(app);
const io = new Server(server);

site.mount(app); // the VibeCraft website: "/", "/admin", "/api/...", "/media/..."
app.use(express.static(CLIENT_DIR, { index: false }));
app.get("/chat", (req, res) => res.sendFile(path.join(CLIENT_DIR, "chat.html"))); // visitor chat (also inside the website popup)
app.get("/listener", (req, res) => res.sendFile(path.join(CLIENT_DIR, "listener.html")));
app.get("/health", (req, res) => res.send("ok"));

/* ---------------- Live presence (in memory) ---------------- */
const LISTENERS = "listeners"; // socket.io room every listener tab joins
const convRoom = (id) => `conv:${id}`; // each visitor's tabs join their own room
const visitorTabs = new Map(); // convId -> number of open tabs
let listenerTabs = 0;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = (v, max) => String(v ?? "").trim().slice(0, max);

async function summary(convId) {
  const [conv] = await db.listConversations(convId);
  return conv && { ...conv, online: visitorTabs.has(conv.id) };
}

async function allSummaries() {
  const list = await db.listConversations();
  return list.map((c) => ({ ...c, online: visitorTabs.has(c.id) }));
}

async function pushSummary(convId) {
  const s = await summary(convId);
  if (s) io.to(LISTENERS).emit("conversation", s);
}

// Tick state (read/delivered pointers) to both sides of one chat
async function pushReceipts(convId) {
  const r = await db.getReceipts(convId);
  if (r) io.to(convRoom(convId)).to(LISTENERS).emit("receipts", r);
}

// Save-side bookkeeping shared by text and photo messages: ticks, live delivery, inbox row
async function publishMessage(msg) {
  const { convId } = msg;
  if (msg.sender === "visitor") {
    if (listenerTabs > 0) await db.markDelivered(convId, "listener");
  } else {
    await db.markRead(convId, "listener"); // replying means the listener has read the chat
    if (visitorTabs.has(convId)) await db.markDelivered(convId, "visitor");
  }
  io.to(convRoom(convId)).to(LISTENERS).emit("message", msg);
  await pushSummary(convId);
  await pushReceipts(convId);
}

// The listener may have deleted this visitor's whole chat while they were online:
// their next message starts it again (it shows up in the inbox as a new chat).
async function ensureVisitorChat(convId, name) {
  if (!(await db.conversationExists(convId))) await db.upsertConversation(convId, name || "Visitor");
}

// A reply must quote a message of the same chat; anything else is sent as a normal message
async function replyQuote(convId, replyTo) {
  const id = Number(replyTo);
  return Number.isInteger(id) && id > 0 ? db.getQuote(convId, id) : null;
}

/* ---------------- Photos in chats ---------------- */
// Upload = raw image bytes over HTTP (socket messages stay small). The sender proves who they
// are with their live socket id: a visitor posts into their own chat, a listener into X-Conv-Id.
const PHOTO_MAX = "3mb";
const visitorPhotoLimit = site.limit("chat-photo", 10, 10 * 60000); // visitors: 10 photos / 10 min per IP
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function photoSender(req, res, next) {
  const s = io.sockets.sockets.get(String(req.get("X-Socket-Id") || ""));
  const role = s?.data.role;
  if (!role) return res.status(401).json({ error: "Chat not connected. Wait a moment and try again." });
  const convId = role === "listener" ? String(req.get("X-Conv-Id") || "").toLowerCase() : s.data.convId;
  if (!UUID_RE.test(convId)) return res.status(400).json({ error: "Open a chat first" });
  req.chat = { sender: role, convId, name: s.data.name };
  role === "listener" ? next() : visitorPhotoLimit(req, res, next);
}

app.post(
  "/chat/photo",
  photoSender,
  express.raw({ type: () => true, limit: PHOTO_MAX }),
  wrap(async (req, res) => {
    const { sender, convId } = req.chat;
    const bytes = Buffer.isBuffer(req.body) ? req.body : null;
    const mime = bytes && site.sniffImage(bytes); // real file type from its first bytes
    if (!mime) return res.status(400).json({ error: "Please send a JPG, PNG, WebP or GIF photo" });
    if (sender === "visitor") await ensureVisitorChat(convId, req.chat.name);
    else if (!(await db.conversationExists(convId))) return res.status(404).json({ error: "Chat not found" });

    // Width x height from the browser, only used to reserve the photo's space in the chat
    const [w, h] = String(req.get("X-Image-Size") || "").split("x").map(Number);
    const ok = (n) => Number.isInteger(n) && n > 0 && n <= 10000;
    const size = ok(w) && ok(h) ? { width: w, height: h } : { width: null, height: null };

    const quote = await replyQuote(convId, req.get("X-Reply-To")); // photo sent as a reply
    const msg = await db.saveMessage(convId, sender, "", { mime, bytes, ...size }, quote);
    await publishMessage(msg);
    res.json({ ok: true, id: msg.id });
  }),
  (err, req, res, next) => {
    if (err.type === "entity.too.large") return res.status(413).json({ error: "That photo is too large (max 3 MB)" });
    console.error(err);
    res.status(500).json({ error: "Couldn't send the photo, try again" });
  }
);

app.get("/chat/photo/:id", wrap(async (req, res) => {
  if (!UUID_RE.test(req.params.id)) return res.sendStatus(404);
  const photo = await db.getPhoto(req.params.id.toLowerCase());
  if (!photo) return res.sendStatus(404); // deleted
  res.set({
    "Content-Type": photo.mime,
    "Cache-Control": "private, max-age=31536000, immutable", // browser only, never shared caches
    "Content-Security-Policy": "default-src 'none'",
  });
  res.send(photo.bytes);
}));

// Wrap async handlers so one failure never crashes the server
const safe = (fn) => async (...args) => {
  try {
    await fn(...args);
  } catch (err) {
    console.error(err);
    const ack = args[args.length - 1];
    if (typeof ack === "function") ack({ ok: false, error: "Server error, try again" });
  }
};

io.on("connection", (socket) => {
  const isVisitor = () => socket.data.role === "visitor";
  const isListener = () => socket.data.role === "listener";

  /* ================= Visitor ================= */
  socket.on("visitor:join", safe(async (data, ack) => {
    if (socket.data.role) return ack?.({ ok: false, error: "Already joined" });
    const name = clean(data?.name, 20);
    if (!name) return ack?.({ ok: false, error: "Please enter your name" });

    // Returning visitors send their saved id so they get the same chat back
    const id = UUID_RE.test(data?.id || "") ? data.id.toLowerCase() : crypto.randomUUID();
    const conv = await db.upsertConversation(id, name);

    socket.data.role = "visitor";
    socket.data.convId = conv.id;
    socket.data.name = conv.name;
    socket.join(convRoom(conv.id));
    visitorTabs.set(conv.id, (visitorTabs.get(conv.id) || 0) + 1);
    await db.markDelivered(conv.id, "visitor"); // they're online: listener's replies reached them

    ack?.({
      ok: true,
      id: conv.id,
      name: conv.name,
      history: await db.getMessages(conv.id),
      receipts: await db.getReceipts(conv.id),
      listenerName,
      listenerOnline: listenerTabs > 0,
    });
    await pushSummary(conv.id);
    await pushReceipts(conv.id);
  }));

  // { text, replyTo? } (older pages send just the text)
  socket.on("visitor:message", safe(async (data) => {
    if (!isVisitor()) return;
    const { text: rawText, replyTo } = typeof data === "string" ? { text: data } : data || {};
    const text = clean(rawText, 1000);
    if (!text) return;
    const convId = socket.data.convId;
    await ensureVisitorChat(convId, socket.data.name);
    await publishMessage(await db.saveMessage(convId, "visitor", text, null, await replyQuote(convId, replyTo)));
  }));

  // The visitor has the chat open and visible: everything so far is read
  socket.on("visitor:read", safe(async () => {
    if (!isVisitor()) return;
    await db.markRead(socket.data.convId, "visitor");
    await pushSummary(socket.data.convId);
    await pushReceipts(socket.data.convId);
  }));

  socket.on("visitor:typing", (typing) => {
    if (isVisitor()) io.to(LISTENERS).emit("typing", { convId: socket.data.convId, typing: !!typing });
  });

  /* ================= Listener ================= */
  socket.on("listener:join", safe(async (key, ack) => {
    if (clean(key, 200) !== LISTENER_KEY) return ack?.({ ok: false, error: "Wrong password" });
    if (!isListener()) {
      socket.data.role = "listener";
      socket.join(LISTENERS);
      listenerTabs++;
      if (listenerTabs === 1) {
        io.emit("listener-status", true);
        // Listener is back online: visitor messages sent meanwhile are now delivered
        await db.markAllDeliveredToListener();
        for (const convId of visitorTabs.keys()) await pushReceipts(convId);
      }
    }
    ack?.({ ok: true, name: listenerName, conversations: await allSummaries() });
  }));

  socket.on("listener:rename", safe(async (rawName, ack) => {
    if (!isListener()) return ack?.({ ok: false, error: "Not allowed" });
    const name = clean(rawName, NAME_MAX);
    if (!name) return ack?.({ ok: false, error: "Name can't be empty" });
    await db.setSetting("listener_name", name);
    listenerName = name;
    io.emit("listener-name", name); // every visitor and listener tab updates live
    ack?.({ ok: true, name });
  }));

  socket.on("listener:open", safe(async (convId, ack) => {
    if (!isListener() || !UUID_RE.test(convId || "")) return ack?.({ ok: false, error: "Not allowed" });
    const history = await db.getMessages(convId);
    await db.markRead(convId, "listener");
    ack?.({ ok: true, history, receipts: await db.getReceipts(convId) });
    await pushSummary(convId);
    await pushReceipts(convId);
  }));

  socket.on("listener:read", safe(async (convId) => {
    if (!isListener() || !UUID_RE.test(convId || "")) return;
    await db.markRead(convId, "listener");
    await pushSummary(convId);
    await pushReceipts(convId);
  }));

  socket.on("listener:message", safe(async (data) => {
    if (!isListener()) return;
    const convId = data?.convId;
    const text = clean(data?.text, 1000);
    if (!UUID_RE.test(convId || "") || !text || !(await db.conversationExists(convId))) return;

    const quote = await replyQuote(convId, data?.replyTo);
    await publishMessage(await db.saveMessage(convId, "listener", text, null, quote));
  }));

  /* ----- Delete messages (for both sides) ----- */
  // How many messages a chat has (the delete dialog shows it)
  socket.on("listener:count", safe(async (convId, ack) => {
    if (!isListener() || !UUID_RE.test(convId || "")) return ack?.({ ok: false, error: "Not allowed" });
    ack?.({ ok: true, total: await db.countMessages(convId) });
  }));

  // Delete the oldest N messages of one chat from the database, or all of them ({ all: true }).
  // The visitor's and listener's open chats redraw without them straight away.
  socket.on("listener:delete", safe(async (data, ack) => {
    const convId = data?.convId;
    if (!isListener() || !UUID_RE.test(convId || "")) return ack?.({ ok: false, error: "Not allowed" });
    const count = Number(data?.count);
    if (!data?.all && (!Number.isInteger(count) || count < 1)) {
      return ack?.({ ok: false, error: "Enter how many messages to delete" });
    }

    const deleted = await db.deleteOldestMessages(convId, data?.all ? null : Math.min(count, 1e6));
    const update = { convId, history: await db.getMessages(convId), receipts: await db.getReceipts(convId) };
    io.to(convRoom(convId)).to(LISTENERS).emit("messages-deleted", update);
    await pushSummary(convId); // inbox row: new last message / unread count
    ack?.({ ok: true, deleted, left: await db.countMessages(convId) });
  }));

  // Delete whole chats ({ ids: [convId, ...] }): conversation, messages and photos.
  // The visitors' open chats are emptied; every inbox tab drops them from the list.
  socket.on("listener:delete-chats", safe(async (data, ack) => {
    if (!isListener()) return ack?.({ ok: false, error: "Not allowed" });
    const ids = [...new Set((Array.isArray(data?.ids) ? data.ids : []).map((id) => String(id).toLowerCase()))]
      .filter((id) => UUID_RE.test(id))
      .slice(0, 500);
    if (!ids.length) return ack?.({ ok: false, error: "Pick at least one chat" });

    const deleted = await db.deleteConversations(ids);
    for (const id of ids) io.to(convRoom(id)).emit("chat-deleted", { convId: id });
    io.to(LISTENERS).emit("conversations-removed", ids);
    ack?.({ ok: true, deleted });
  }));

  socket.on("listener:typing", (data) => {
    if (isListener() && UUID_RE.test(data?.convId || "")) {
      io.to(convRoom(data.convId)).emit("typing", !!data.typing);
    }
  });

  /* ================= Disconnect ================= */
  socket.on("disconnect", safe(async () => {
    if (isVisitor()) {
      const id = socket.data.convId;
      const left = (visitorTabs.get(id) || 1) - 1;
      if (left > 0) return visitorTabs.set(id, left);
      visitorTabs.delete(id);
      io.to(LISTENERS).emit("typing", { convId: id, typing: false });
      await pushSummary(id); // shows them as offline
    } else if (isListener()) {
      listenerTabs--;
      if (listenerTabs === 0) io.emit("listener-status", false);
    }
  }));
});

db.init()
  .then(site.init)
  .then(async () => {
    listenerName = (await db.getSetting("listener_name")) || listenerName;
    server.listen(PORT, () => {
      console.log(`Visitor chat:  http://localhost:${PORT}`);
      console.log(`Listener inbox: http://localhost:${PORT}/listener`);
    });
  })
  .catch((err) => {
    console.error("Database connection failed:", err.message);
    process.exit(1);
  });
