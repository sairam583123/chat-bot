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

  socket.on("visitor:message", safe(async (rawText) => {
    if (!isVisitor()) return;
    const text = clean(rawText, 1000);
    if (!text) return;
    const msg = await db.saveMessage(socket.data.convId, "visitor", text);
    if (listenerTabs > 0) await db.markDelivered(msg.convId, "listener");
    io.to(convRoom(msg.convId)).to(LISTENERS).emit("message", msg);
    await pushSummary(msg.convId);
    await pushReceipts(msg.convId);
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

    const msg = await db.saveMessage(convId, "listener", text);
    await db.markRead(convId, "listener"); // replying means the listener has read the chat
    if (visitorTabs.has(convId)) await db.markDelivered(convId, "visitor");
    io.to(convRoom(convId)).to(LISTENERS).emit("message", msg);
    await pushSummary(convId);
    await pushReceipts(convId);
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
