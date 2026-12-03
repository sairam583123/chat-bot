// Storage for the VibeCraft website: content (posts, projects, ...), visitor enquiries,
// uploaded images and the site settings. Uses the chat app's PostgreSQL pool when
// DATABASE_URL is set, otherwise memory (lost on restart, fine for trying it out).
//
// Images are stored in the database (BYTEA) on purpose: free hosts like Render wipe
// their disk on every deploy, so files saved to disk would disappear.
const crypto = require("crypto");
const db = require("./db");
const { DEFAULT_SETTINGS } = require("./site-schema");

const pool = () => db.getPool();
const mem = { content: new Map(), enquiries: [], media: new Map(), nextEnquiry: 1, seeded: false };

/* ================= Setup ================= */
async function init() {
  if (pool()) {
    await pool().query(`
      CREATE TABLE IF NOT EXISTS site_content (
        id         UUID PRIMARY KEY,
        type       VARCHAR(20) NOT NULL,
        data       JSONB NOT NULL,
        pinned     BOOLEAN NOT NULL DEFAULT false,
        likes      INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS site_content_type_idx ON site_content (type, created_at DESC);

      CREATE TABLE IF NOT EXISTS site_enquiries (
        id         BIGSERIAL PRIMARY KEY,
        kind       VARCHAR(20) NOT NULL,
        data       JSONB NOT NULL,
        is_read    BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS site_media (
        id         UUID PRIMARY KEY,
        mime       VARCHAR(40) NOT NULL,
        bytes      BYTEA NOT NULL,
        size       INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
  }
  if (!(await db.getSetting("site_seeded"))) {
    await seed();
    await db.setSetting("site_seeded", "1");
  }
}

/* ================= Content ================= */
const toItem = (r) => ({
  ...r.data,
  id: r.id,
  type: r.type,
  pinned: r.pinned,
  likes: Number(r.likes),
  createdAt: new Date(r.created_at).getTime(),
  updatedAt: new Date(r.updated_at).getTime(),
});

// Pinned first, then newest first
const order = (a, b) => b.pinned - a.pinned || b.createdAt - a.createdAt;

async function listContent() {
  if (!pool()) return [...mem.content.values()].map(toItem).sort(order);
  const { rows } = await pool().query(
    "SELECT * FROM site_content ORDER BY pinned DESC, created_at DESC LIMIT 2000"
  );
  return rows.map(toItem);
}

async function getContent(id) {
  if (!pool()) {
    const r = mem.content.get(id);
    return r ? toItem(r) : null;
  }
  const { rows } = await pool().query("SELECT * FROM site_content WHERE id = $1", [id]);
  return rows[0] ? toItem(rows[0]) : null;
}

async function createContent(type, data, { pinned = false, createdAt = null } = {}) {
  const id = crypto.randomUUID();
  if (!pool()) {
    const now = createdAt || new Date();
    mem.content.set(id, { id, type, data, pinned, likes: 0, created_at: now, updated_at: now });
    return getContent(id);
  }
  await pool().query(
    `INSERT INTO site_content (id, type, data, pinned, created_at, updated_at)
     VALUES ($1, $2, $3, $4, COALESCE($5, now()), COALESCE($5, now()))`,
    [id, type, data, pinned, createdAt]
  );
  return getContent(id);
}

async function updateContent(id, type, data) {
  if (!pool()) {
    const r = mem.content.get(id);
    if (!r || r.type !== type) return null;
    Object.assign(r, { data, updated_at: new Date() });
    return toItem(r);
  }
  const { rows } = await pool().query(
    "UPDATE site_content SET data = $3, updated_at = now() WHERE id = $1 AND type = $2 RETURNING *",
    [id, type, data]
  );
  return rows[0] ? toItem(rows[0]) : null;
}

async function setPinned(id, type, pinned) {
  if (!pool()) {
    const r = mem.content.get(id);
    if (!r || r.type !== type) return null;
    r.pinned = pinned;
    return toItem(r);
  }
  const { rows } = await pool().query(
    "UPDATE site_content SET pinned = $3 WHERE id = $1 AND type = $2 RETURNING *",
    [id, type, pinned]
  );
  return rows[0] ? toItem(rows[0]) : null;
}

async function deleteContent(id, type) {
  if (!pool()) {
    const r = mem.content.get(id);
    if (!r || r.type !== type) return false;
    return mem.content.delete(id);
  }
  const { rowCount } = await pool().query("DELETE FROM site_content WHERE id = $1 AND type = $2", [id, type]);
  return rowCount > 0;
}

// delta is +1 or -1; never below 0. Only posts can be liked.
async function addLike(id, delta) {
  if (!pool()) {
    const r = mem.content.get(id);
    if (!r || r.type !== "post") return null;
    r.likes = Math.max(0, r.likes + delta);
    return r.likes;
  }
  const { rows } = await pool().query(
    "UPDATE site_content SET likes = GREATEST(0, likes + $2) WHERE id = $1 AND type = 'post' RETURNING likes",
    [id, delta]
  );
  return rows[0] ? Number(rows[0].likes) : null;
}

/* ================= Enquiries ================= */
const toEnquiry = (r) => ({
  ...r.data,
  id: Number(r.id),
  kind: r.kind,
  read: r.is_read,
  createdAt: new Date(r.created_at).getTime(),
});

async function addEnquiry(kind, data) {
  if (!pool()) {
    const r = { id: mem.nextEnquiry++, kind, data, is_read: false, created_at: new Date() };
    mem.enquiries.unshift(r);
    return toEnquiry(r);
  }
  const { rows } = await pool().query(
    "INSERT INTO site_enquiries (kind, data) VALUES ($1, $2) RETURNING *",
    [kind, data]
  );
  return toEnquiry(rows[0]);
}

async function listEnquiries() {
  if (!pool()) return mem.enquiries.map(toEnquiry);
  const { rows } = await pool().query("SELECT * FROM site_enquiries ORDER BY id DESC LIMIT 1000");
  return rows.map(toEnquiry);
}

async function markEnquiry(id, read) {
  if (!pool()) {
    const r = mem.enquiries.find((e) => e.id === id);
    if (r) r.is_read = read;
    return !!r;
  }
  const { rowCount } = await pool().query("UPDATE site_enquiries SET is_read = $2 WHERE id = $1", [id, read]);
  return rowCount > 0;
}

async function deleteEnquiry(id) {
  if (!pool()) {
    const i = mem.enquiries.findIndex((e) => e.id === id);
    if (i >= 0) mem.enquiries.splice(i, 1);
    return i >= 0;
  }
  const { rowCount } = await pool().query("DELETE FROM site_enquiries WHERE id = $1", [id]);
  return rowCount > 0;
}

/* ================= Media (uploaded images) ================= */
async function saveMedia(mime, bytes) {
  const id = crypto.randomUUID();
  if (!pool()) mem.media.set(id, { mime, bytes });
  else {
    await pool().query("INSERT INTO site_media (id, mime, bytes, size) VALUES ($1, $2, $3, $4)", [
      id, mime, bytes, bytes.length,
    ]);
  }
  return id;
}

async function getMedia(id) {
  if (!pool()) return mem.media.get(id) || null;
  const { rows } = await pool().query("SELECT mime, bytes FROM site_media WHERE id = $1", [id]);
  return rows[0] || null;
}

/* ================= Settings ================= */
async function getSettings() {
  let saved = {};
  try {
    saved = JSON.parse((await db.getSetting("site")) || "{}");
  } catch {}
  return { ...DEFAULT_SETTINGS, ...saved };
}

async function saveSettings(data) {
  await db.setSetting("site", JSON.stringify(data));
  return getSettings();
}

/* ================= First-run content =================
   Real announcements from the brief, plus clearly tagged samples the owner replaces.
   No made-up brands, dates or deadlines. */
async function seed() {
  const ago = (min) => new Date(Date.now() - min * 60000);
  const posts = [
    {
      category: "Brand Collaboration",
      title: "Looking for Brand Partners!",
      description:
        "We are looking to collaborate with fashion, beauty, lifestyle, hospitality and luxury brands for upcoming events and entertainment projects.",
      ctaLabel: "Connect for Collaboration",
    },
    {
      category: "Model Casting",
      title: "Models Required for Upcoming Projects!",
      description:
        "Calling aspiring models, professional models and fresh talent for upcoming fashion shows, pageants and creative projects.",
      ctaLabel: "Apply / Express Interest",
    },
    {
      category: "Sponsorship Call",
      title: "Sponsorship & Associate Partner Opportunities.",
      description:
        "Interested brands and businesses are invited to explore sponsorship opportunities, brand visibility and event partnerships.",
      ctaLabel: "Become a Partner",
    },
    {
      category: "Event Announcement",
      title: "Upcoming Events & Experiences.",
      description:
        "Stay connected for upcoming fashion shows, entertainment events, pageants and special celebrations.",
      ctaLabel: "Stay Updated",
    },
  ];
  // Oldest first so the first post ends up on top
  for (let i = posts.length - 1; i >= 0; i--) {
    await createContent("post", { image: "", location: "", eventDate: "", contact: "", link: "", ...posts[i] }, {
      pinned: i === 0,
      createdAt: ago(i + 1),
    });
  }

  const opportunities = [
    ["Brand Partnerships", "Brand Partners for Upcoming Events", "Fashion, beauty, lifestyle and hospitality brands can partner with VibeCraft Events for visibility at upcoming shows and experiences.", "Registered business or brand with products or services suited to a premium event audience."],
    ["Model Casting", "Open Casting: Models & Fresh Faces", "Register your interest for fashion shows, pageants and creative shoots. Shortlisted profiles are contacted directly.", "Aspiring or professional models. Share recent photos and your city when you apply."],
    ["Sponsorship Opportunities", "Title & Associate Sponsors", "Sponsorship packages with brand visibility, on-stage mentions and partner activations.", "Brands and businesses interested in event sponsorship."],
  ];
  for (const [category, title, description, requirements] of opportunities) {
    await createContent("opportunity", { category, title, description, requirements, location: "", deadline: "", contact: "", link: "", closed: false });
  }

  const projects = [
    ["Runway Showcase", "Fashion Shows", "fashion-show"],
    ["Pageant Grand Finale", "Beauty Pageants", "pageant"],
    ["Brand Launch Evening", "Brand Launches", "brand-event"],
  ];
  for (const [title, category] of projects) {
    await createContent("project", {
      title, category, date: "", location: "", role: "Event Producer", partners: "",
      description: "This is a sample project. Replace it with a real event from the admin dashboard: add photos, your role, the venue and the partners involved.",
      image: "", images: [], sample: true,
    });
  }

  const experience = [
    ["Your Organization", "Founder", "Present", "VibeCraft Events"],
    ["Previous Organization", "Your Role", "Year – Year", "Event Name"],
  ];
  for (let i = experience.length - 1; i >= 0; i--) {
    const [organization, role, duration, eventName] = experience[i];
    await createContent("experience", {
      organization, role, duration, eventName,
      description: "Sample entry. Replace it with your real experience from the admin dashboard.",
      image: "", sample: true,
    }, { createdAt: ago(i + 1) });
  }
}

module.exports = {
  init,
  listContent,
  getContent,
  createContent,
  updateContent,
  setPinned,
  deleteContent,
  addLike,
  addEnquiry,
  listEnquiries,
  markEnquiry,
  deleteEnquiry,
  saveMedia,
  getMedia,
  getSettings,
  saveSettings,
};
