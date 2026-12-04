// VibeCraft website: public pages, JSON API, admin login and image uploads.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const store = require("./site-store");
const { TYPES, SETTINGS_FIELDS, CATEGORIES, ENQUIRY_KINDS, MEDIA_RE, validate, validateEnquiry } = require("./site-schema");

const CLIENT_DIR = path.join(__dirname, "..", "client");

// Admin password: ADMIN_PASSWORD, else the chat's LISTENER_KEY, so one password works for both.
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || process.env.LISTENER_KEY || "listener";
if (!process.env.ADMIN_PASSWORD && !process.env.LISTENER_KEY) {
  console.warn('ADMIN_PASSWORD not set -> the admin password is "listener". Set ADMIN_PASSWORD before going live!');
}
// Sessions are signed with a key derived from the password: they survive restarts,
// and changing the password logs everyone out.
const SESSION_KEY = crypto.createHash("sha256").update("vibecraft-admin:" + ADMIN_PASSWORD).digest();
const SESSION_DAYS = 7;
const COOKIE = "vc_admin";

/* ---------------- Helpers ---------------- */
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const sign = (payload) => b64url(crypto.createHmac("sha256", SESSION_KEY).update(payload).digest());

function makeToken() {
  const payload = b64url(JSON.stringify({ exp: Date.now() + SESSION_DAYS * 86400000 }));
  return payload + "." + sign(payload);
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function isAdmin(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return false;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEqual(sig, sign(payload))) return false;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString()).exp > Date.now();
  } catch {
    return false;
  }
}

function setSessionCookie(req, res, token, maxAgeSec) {
  const secure = req.secure ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure}`
  );
}

// Simple fixed-window rate limit per IP, kept in memory
const hits = new Map();
function limit(bucket, max, windowMs) {
  return (req, res, next) => {
    const key = bucket + ":" + req.ip;
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, (h = { count: 0, reset: now + windowMs }));
    if (++h.count > max) return res.status(429).json({ error: "Too many requests. Please wait a few minutes." });
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const [k, h] of hits) if (h.reset < now) hits.delete(k);
}, 60000).unref();

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Admin API: valid session + a custom header (other websites can't send it, so no CSRF)
function requireAdmin(req, res, next) {
  if (!isAdmin(req)) return res.status(401).json({ error: "Please log in again" });
  if (req.method !== "GET" && req.get("X-VC-Admin") !== "1") return res.status(403).json({ error: "Not allowed" });
  next();
}

const typeOf = (req, res) => {
  const t = TYPES[req.params.type];
  if (!t) res.status(404).json({ error: "Unknown content type" });
  return t;
};

// Image type from the file's first bytes (never trust the browser's label)
function sniffImage(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.subarray(0, 4).toString() === "GIF8") return "image/gif";
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Public view of all content: brands only when confirmed
function publicContent(items) {
  const out = { post: [], opportunity: [], project: [], experience: [], brand: [], gallery: [] };
  for (const it of items) {
    if (it.type === "brand" && !it.confirmed) continue;
    out[it.type]?.push(it);
  }
  return out;
}

/* ---------------- Routes ---------------- */
function mount(app) {
  app.set("trust proxy", 1); // Render/most hosts sit behind one proxy: real IP + https detection

  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });

  // Home page: the site name goes into <title> and meta tags on the server, for search engines
  const indexPath = path.join(CLIENT_DIR, "index.html");
  app.get(["/", "/index.html"], wrap(async (req, res) => {
    const s = await store.getSettings();
    const html = (await fs.promises.readFile(indexPath, "utf8"))
      .replaceAll("{{NAME}}", escapeHtml(s.name))
      .replaceAll("{{ROLE}}", escapeHtml(s.role));
    res.set("Cache-Control", "no-cache").type("html").send(html);
  }));

  app.get("/admin", (req, res) => {
    res.setHeader("X-Frame-Options", "DENY");
    res.sendFile(path.join(CLIENT_DIR, "admin.html"));
  });

  app.get("/media/:id", wrap(async (req, res) => {
    if (!MEDIA_RE.test(req.params.id)) return res.sendStatus(404);
    const m = await store.getMedia(req.params.id);
    if (!m) return res.sendStatus(404);
    res.set({ "Content-Type": m.mime, "Cache-Control": "public, max-age=31536000, immutable" });
    res.send(m.bytes);
  }));

  const api = express.Router();
  api.use(express.json({ limit: "200kb" }));

  /* ----- Public ----- */
  api.get("/site", wrap(async (req, res) => {
    const [settings, items] = await Promise.all([store.getSettings(), store.listContent()]);
    res.set("Cache-Control", "no-cache");
    res.json({ settings, content: publicContent(items), categories: CATEGORIES, admin: isAdmin(req) });
  }));

  api.post("/posts/:id/like", limit("like", 60, 60000), wrap(async (req, res) => {
    if (!MEDIA_RE.test(req.params.id)) return res.status(404).json({ error: "Not found" });
    const likes = await store.addLike(req.params.id, req.body?.liked === false ? -1 : 1);
    if (likes == null) return res.status(404).json({ error: "Not found" });
    res.json({ likes });
  }));

  api.post("/enquiries", limit("enquiry", 6, 10 * 60000), wrap(async (req, res) => {
    const body = req.body || {};
    if (body.website) return res.json({ ok: true }); // hidden honeypot field: bots fill it, people don't
    const kind = String(body.kind || "");
    const v = validateEnquiry(kind, body);
    if (v.error) return res.status(400).json({ error: v.error });

    // "I'm interested" on a post or opportunity: remember which one
    if (kind === "interest") {
      const ref = MEDIA_RE.test(body.refId || "") ? await store.getContent(body.refId) : null;
      if (!ref || !["post", "opportunity"].includes(ref.type)) return res.status(400).json({ error: "That listing no longer exists" });
      if (ref.type === "opportunity" && opportunityClosed(ref)) return res.status(400).json({ error: "Applications for this opportunity are closed" });
      Object.assign(v.data, { refId: ref.id, refType: ref.type, refTitle: ref.title });
    }
    await store.addEnquiry(kind, v.data);
    res.json({ ok: true });
  }));

  /* ----- Admin login ----- */
  api.post("/admin/login", limit("login", 8, 15 * 60000), (req, res) => {
    if (!safeEqual(String(req.body?.password || ""), ADMIN_PASSWORD)) {
      return res.status(401).json({ error: "Wrong password" });
    }
    setSessionCookie(req, res, makeToken(), SESSION_DAYS * 86400);
    res.json({ ok: true });
  });

  api.post("/admin/logout", (req, res) => {
    setSessionCookie(req, res, "", 0);
    res.json({ ok: true });
  });

  /* ----- Admin (logged in) ----- */
  api.use("/admin", requireAdmin);

  api.get("/admin/bootstrap", wrap(async (req, res) => {
    const [settings, items, enquiries] = await Promise.all([
      store.getSettings(), store.listContent(), store.listEnquiries(),
    ]);
    res.json({ types: TYPES, settingsFields: SETTINGS_FIELDS, enquiryKinds: ENQUIRY_KINDS, settings, items, enquiries });
  }));

  api.put("/admin/settings", wrap(async (req, res) => {
    const v = validate(SETTINGS_FIELDS, req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    if (!v.data.galleryCategories.length) return res.status(400).json({ error: "Keep at least one gallery category" });
    res.json({ settings: await store.saveSettings(v.data) });
  }));

  async function validateItem(type, body) {
    const settings = await store.getSettings();
    return validate(TYPES[type].fields, body, { galleryCategories: settings.galleryCategories });
  }

  api.post("/admin/content/:type", wrap(async (req, res) => {
    if (!typeOf(req, res)) return;
    const v = await validateItem(req.params.type, req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    res.json({ item: await store.createContent(req.params.type, v.data) });
  }));

  api.put("/admin/content/:type/:id", wrap(async (req, res) => {
    if (!typeOf(req, res)) return;
    const v = await validateItem(req.params.type, req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const item = await store.updateContent(req.params.id, req.params.type, v.data);
    if (!item) return res.status(404).json({ error: "Not found" });
    res.json({ item });
  }));

  api.patch("/admin/content/:type/:id/pin", wrap(async (req, res) => {
    const t = typeOf(req, res);
    if (!t) return;
    if (!t.pinnable) return res.status(400).json({ error: "This can't be pinned" });
    const item = await store.setPinned(req.params.id, req.params.type, !!req.body?.pinned);
    if (!item) return res.status(404).json({ error: "Not found" });
    res.json({ item });
  }));

  api.delete("/admin/content/:type/:id", wrap(async (req, res) => {
    if (!typeOf(req, res)) return;
    if (!(await store.deleteContent(req.params.id, req.params.type))) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true });
  }));

  api.patch("/admin/enquiries/:id", wrap(async (req, res) => {
    const ok = await store.markEnquiry(Number(req.params.id), !!req.body?.read);
    res.status(ok ? 200 : 404).json(ok ? { ok } : { error: "Not found" });
  }));

  api.delete("/admin/enquiries/:id", wrap(async (req, res) => {
    const ok = await store.deleteEnquiry(Number(req.params.id));
    res.status(ok ? 200 : 404).json(ok ? { ok } : { error: "Not found" });
  }));

  // Image upload: raw bytes in the body (the dashboard shrinks photos before sending)
  api.post(
    "/admin/media",
    express.raw({ type: () => true, limit: "6mb" }),
    wrap(async (req, res) => {
      const buf = Buffer.isBuffer(req.body) ? req.body : null;
      const mime = buf && sniffImage(buf);
      if (!mime) return res.status(400).json({ error: "Please upload a JPG, PNG, WebP or GIF image" });
      const id = await store.saveMedia(mime, buf);
      res.json({ id, url: "/media/" + id });
    })
  );

  api.use((err, req, res, next) => {
    if (err.type === "entity.too.large") return res.status(413).json({ error: "That file is too large" });
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Bad request" });
    console.error(err);
    res.status(500).json({ error: "Server error, please try again" });
  });

  app.use("/api", api);
}

// Same rule as the website: closed when ticked, or after the deadline day
function opportunityClosed(o) {
  if (o.closed) return true;
  if (!o.deadline) return false;
  return new Date(o.deadline + "T23:59:59").getTime() < Date.now();
}

// limit + sniffImage are also used by the chat's photo upload (server.js)
module.exports = { mount, init: store.init, limit, sniffImage };
