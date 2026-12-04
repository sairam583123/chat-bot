// Storage for private visitor <-> listener chats.
// PostgreSQL when DATABASE_URL is set, otherwise in-memory (lost on restart).
//
// Ticks (✓ sent, ✓✓ delivered, blue ✓✓ read) cost 4 numbers per conversation,
// never anything per message: "the reader has received / read everything up to message id X".
//
// Photos live in chat_media, linked to their message with ON DELETE CASCADE:
// deleting a message deletes its photo too.
const crypto = require("crypto");
const { Pool } = require("pg");

const HISTORY_LIMIT = 200;
const url = process.env.DATABASE_URL;
let pool = null;

// reader -> column names (whitelist; never build SQL from user input)
const COLS = {
  listener: { read: "last_read_id", delivered: "listener_delivered_id" },
  visitor: { read: "visitor_read_id", delivered: "visitor_delivered_id" },
};

/* ================= In-memory fallback ================= */
const mem = {
  conversations: new Map(), // id -> { id, name, createdAt, last_read_id, visitor_read_id, ... }
  messages: new Map(), // convId -> [msg]
  photos: new Map(), // photo id -> { mime, bytes }
  settings: new Map(), // key -> value
  nextId: 1,
};
const memMaxId = (convId) => {
  const msgs = mem.messages.get(convId) || [];
  return msgs.length ? msgs[msgs.length - 1].id : 0;
};

/* ================= Setup ================= */
async function init() {
  if (!url) {
    console.log("DATABASE_URL not set -> using in-memory storage (chats lost on restart)");
    return;
  }

  const isLocal = /localhost|127\.0\.0\.1/.test(url);
  pool = new Pool({
    connectionString: url,
    ssl: isLocal ? false : { rejectUnauthorized: false }, // hosted DBs (Supabase, Neon) need SSL
  });
  // Hosted DBs may close idle connections; the pool reconnects on the next query.
  pool.on("error", (err) => console.warn("Idle DB connection closed:", err.message));

  await pool.query(`
    CREATE TABLE IF NOT EXISTS conversations (
      id           UUID PRIMARY KEY,
      name         VARCHAR(20) NOT NULL,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_read_id BIGINT NOT NULL DEFAULT 0      -- listener has read up to this message
    );
    -- Tick pointers (added later, so ADD COLUMN IF NOT EXISTS keeps old databases working)
    ALTER TABLE conversations
      ADD COLUMN IF NOT EXISTS visitor_read_id       BIGINT NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS listener_delivered_id BIGINT NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS visitor_delivered_id  BIGINT NOT NULL DEFAULT 0;

    CREATE TABLE IF NOT EXISTS chat_messages (
      id              BIGSERIAL PRIMARY KEY,
      conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender          VARCHAR(10) NOT NULL CHECK (sender IN ('visitor', 'listener')),
      text            VARCHAR(1000) NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS chat_messages_conv_idx ON chat_messages (conversation_id, id);
    -- Reply to a message: the id of the quoted message. No foreign key on purpose: when the
    -- original is deleted the reply stays and shows "Original message was deleted".
    ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS reply_to BIGINT;

    -- Photos sent in chats (one per photo message). Deleting the message deletes the photo.
    CREATE TABLE IF NOT EXISTS chat_media (
      id              UUID PRIMARY KEY,
      conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      message_id      BIGINT NOT NULL UNIQUE REFERENCES chat_messages(id) ON DELETE CASCADE,
      mime            VARCHAR(40) NOT NULL,
      bytes           BYTEA NOT NULL,
      size            INTEGER NOT NULL,
      width           INTEGER,
      height          INTEGER,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS settings (
      key   VARCHAR(50) PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  console.log("Connected to PostgreSQL");
}

/* ================= Conversations ================= */

// Create the conversation, or update the name if it already exists.
async function upsertConversation(id, name) {
  if (!pool) {
    const existing = mem.conversations.get(id);
    if (existing) existing.name = name;
    else {
      mem.conversations.set(id, {
        id, name, createdAt: Date.now(),
        last_read_id: 0, visitor_read_id: 0, listener_delivered_id: 0, visitor_delivered_id: 0,
      });
      mem.messages.set(id, []);
    }
    return { id, name };
  }

  const { rows } = await pool.query(
    `INSERT INTO conversations (id, name) VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
     RETURNING id, name`,
    [id, name]
  );
  return rows[0];
}

async function conversationExists(id) {
  if (!pool) return mem.conversations.has(id);
  const { rowCount } = await pool.query("SELECT 1 FROM conversations WHERE id = $1", [id]);
  return rowCount > 0;
}

// Inbox rows: name, last message, unread count, visitor ticks. Pass an id to get just one.
async function listConversations(onlyId = null) {
  if (!pool) {
    const list = [...mem.conversations.values()]
      .filter((c) => !onlyId || c.id === onlyId)
      .map((c) => {
        const msgs = mem.messages.get(c.id);
        const last = msgs[msgs.length - 1];
        return {
          id: c.id,
          name: c.name,
          createdAt: c.createdAt,
          lastId: last?.id ?? null,
          lastText: last?.text ?? null,
          lastImage: !!last?.image,
          lastSender: last?.sender ?? null,
          lastAt: last?.time ?? null,
          unread: msgs.filter((m) => m.sender === "visitor" && m.id > c.last_read_id).length,
          visitorRead: c.visitor_read_id,
          visitorDelivered: c.visitor_delivered_id,
        };
      });
    return list.sort((a, b) => (b.lastAt ?? b.createdAt) - (a.lastAt ?? a.createdAt));
  }

  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.created_at, c.visitor_read_id, c.visitor_delivered_id,
            m.id AS last_id, m.text AS last_text, m.sender AS last_sender, m.created_at AS last_at,
            m.has_image AS last_image,
            (SELECT count(*) FROM chat_messages u
              WHERE u.conversation_id = c.id AND u.sender = 'visitor' AND u.id > c.last_read_id) AS unread
       FROM conversations c
       LEFT JOIN LATERAL (
         SELECT x.id, x.text, x.sender, x.created_at,
                EXISTS (SELECT 1 FROM chat_media p WHERE p.message_id = x.id) AS has_image
           FROM chat_messages x
          WHERE x.conversation_id = c.id ORDER BY x.id DESC LIMIT 1
       ) m ON true
      WHERE $1::uuid IS NULL OR c.id = $1::uuid
      ORDER BY COALESCE(m.created_at, c.created_at) DESC
      LIMIT 500`,
    [onlyId]
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    createdAt: new Date(r.created_at).getTime(),
    lastId: r.last_id ? Number(r.last_id) : null,
    lastText: r.last_text,
    lastImage: !!r.last_image,
    lastSender: r.last_sender,
    lastAt: r.last_at ? new Date(r.last_at).getTime() : null,
    unread: Number(r.unread),
    visitorRead: Number(r.visitor_read_id),
    visitorDelivered: Number(r.visitor_delivered_id),
  }));
}

/* ================= Ticks ================= */

// reader ("listener" | "visitor") has READ everything so far (reading implies delivered)
async function markRead(convId, reader = "listener") {
  const { read, delivered } = COLS[reader];
  if (!pool) {
    const c = mem.conversations.get(convId);
    if (!c) return;
    const max = memMaxId(convId);
    c[read] = Math.max(c[read], max);
    c[delivered] = Math.max(c[delivered], max);
    return;
  }
  await pool.query(
    `UPDATE conversations c
        SET ${read} = GREATEST(c.${read}, m.max_id),
            ${delivered} = GREATEST(c.${delivered}, m.max_id)
       FROM (SELECT COALESCE(max(id), 0) AS max_id FROM chat_messages WHERE conversation_id = $1) m
      WHERE c.id = $1`,
    [convId]
  );
}

// reader has RECEIVED everything so far (they are online)
async function markDelivered(convId, reader) {
  const { delivered } = COLS[reader];
  if (!pool) {
    const c = mem.conversations.get(convId);
    if (c) c[delivered] = Math.max(c[delivered], memMaxId(convId));
    return;
  }
  await pool.query(
    `UPDATE conversations c
        SET ${delivered} = GREATEST(c.${delivered}, m.max_id)
       FROM (SELECT COALESCE(max(id), 0) AS max_id FROM chat_messages WHERE conversation_id = $1) m
      WHERE c.id = $1`,
    [convId]
  );
}

// A listener came online: every visitor message so far is now delivered
async function markAllDeliveredToListener() {
  if (!pool) {
    for (const c of mem.conversations.values()) c.listener_delivered_id = Math.max(c.listener_delivered_id, memMaxId(c.id));
    return;
  }
  await pool.query(
    `UPDATE conversations c
        SET listener_delivered_id = m.max_id
       FROM (SELECT conversation_id, max(id) AS max_id FROM chat_messages GROUP BY conversation_id) m
      WHERE m.conversation_id = c.id AND c.listener_delivered_id < m.max_id`
  );
}

async function getReceipts(convId) {
  let r;
  if (!pool) r = mem.conversations.get(convId);
  else {
    const { rows } = await pool.query(
      `SELECT last_read_id, visitor_read_id, listener_delivered_id, visitor_delivered_id
         FROM conversations WHERE id = $1`,
      [convId]
    );
    r = rows[0];
  }
  if (!r) return null;
  return {
    convId,
    listenerRead: Number(r.last_read_id),
    listenerDelivered: Number(r.listener_delivered_id),
    visitorRead: Number(r.visitor_read_id),
    visitorDelivered: Number(r.visitor_delivered_id),
  };
}

/* ================= Messages ================= */

/* ----- Replies: a message can quote an earlier message of the same chat -----
   Quote shape sent to the browsers: { id, sender, text (first 200 chars), imageId }
   or { id, deleted: true } when the original was deleted. */
const QUOTE_MAX = 200;

const memQuote = (convId, id) => {
  const m = (mem.messages.get(convId) || []).find((x) => x.id === id);
  return m && { id: m.id, sender: m.sender, text: m.text.slice(0, QUOTE_MAX), imageId: m.image?.id ?? null };
};

// In-memory messages keep only replyToId; the quote is looked up when read (so deletes show)
function memOut(convId, m) {
  const { replyToId, ...msg } = m;
  if (replyToId) msg.replyTo = memQuote(convId, replyToId) || { id: replyToId, deleted: true };
  return msg;
}

// The message `id` of chat `convId` as a quote, or null if it isn't in that chat
async function getQuote(convId, id) {
  if (!pool) return memQuote(convId, id) || null;
  const { rows } = await pool.query(
    `SELECT r.id, r.sender, left(r.text, ${QUOTE_MAX}) AS text, p.id AS image_id
       FROM chat_messages r LEFT JOIN chat_media p ON p.message_id = r.id
      WHERE r.id = $1 AND r.conversation_id = $2`,
    [id, convId]
  );
  const r = rows[0];
  return r ? { id: Number(r.id), sender: r.sender, text: r.text, imageId: r.image_id || null } : null;
}

// photo (optional) = { mime, bytes, width, height }: a photo message, saved in one statement.
// quote (optional) = getQuote() result: this message is a reply to it.
async function saveMessage(convId, sender, text, photo = null, quote = null) {
  if (!pool) {
    const msg = { id: mem.nextId++, convId, sender, text, time: Date.now() };
    if (quote) msg.replyToId = quote.id;
    if (photo) {
      const id = crypto.randomUUID();
      mem.photos.set(id, { mime: photo.mime, bytes: photo.bytes });
      msg.image = { id, w: photo.width, h: photo.height };
    }
    mem.messages.get(convId).push(msg);
    return memOut(convId, msg);
  }
  const replyTo = quote?.id ?? null;
  let rows;
  if (!photo) {
    ({ rows } = await pool.query(
      `INSERT INTO chat_messages (conversation_id, sender, text, reply_to) VALUES ($1, $2, $3, $4)
       RETURNING id, conversation_id, sender, text, created_at`,
      [convId, sender, text, replyTo]
    ));
  } else {
    ({ rows } = await pool.query(
      `WITH msg AS (
         INSERT INTO chat_messages (conversation_id, sender, text, reply_to) VALUES ($1::uuid, $2, $3, $10::bigint)
         RETURNING id, conversation_id, sender, text, created_at
       ), photo AS (
         INSERT INTO chat_media (id, conversation_id, message_id, mime, bytes, size, width, height)
         SELECT $4::uuid, $1::uuid, msg.id, $5::varchar, $6::bytea, $7::int, $8::int, $9::int FROM msg
         RETURNING id, width, height
       )
       SELECT msg.*, photo.id AS image_id, photo.width AS image_w, photo.height AS image_h FROM msg, photo`,
      [convId, sender, text, crypto.randomUUID(), photo.mime, photo.bytes, photo.bytes.length, photo.width, photo.height, replyTo]
    ));
  }
  const msg = toMessage(rows[0]);
  if (quote) msg.replyTo = quote;
  return msg;
}

async function getMessages(convId) {
  if (!pool) return (mem.messages.get(convId) || []).slice(-HISTORY_LIMIT).map((m) => memOut(convId, m));
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT m.id, m.conversation_id, m.sender, m.text, m.created_at, m.reply_to,
              p.id AS image_id, p.width AS image_w, p.height AS image_h,
              r.id AS r_id, r.sender AS r_sender, left(r.text, ${QUOTE_MAX}) AS r_text, rp.id AS r_image_id
         FROM chat_messages m
         LEFT JOIN chat_media p ON p.message_id = m.id
         LEFT JOIN chat_messages r ON r.id = m.reply_to AND r.conversation_id = m.conversation_id
         LEFT JOIN chat_media rp ON rp.message_id = r.id
        WHERE m.conversation_id = $1 ORDER BY m.id DESC LIMIT $2
     ) t ORDER BY id`,
    [convId, HISTORY_LIMIT]
  );
  return rows.map(toMessage);
}

// The photo's bytes, for GET /chat/photo/:id
async function getPhoto(id) {
  if (!pool) return mem.photos.get(id) || null;
  const { rows } = await pool.query("SELECT mime, bytes FROM chat_media WHERE id = $1", [id]);
  return rows[0] || null;
}

async function countMessages(convId) {
  if (!pool) return (mem.messages.get(convId) || []).length;
  const { rows } = await pool.query("SELECT count(*) AS n FROM chat_messages WHERE conversation_id = $1", [convId]);
  return Number(rows[0].n);
}

// Delete the OLDEST `count` messages of one chat (the top of the thread first), with their photos.
// count = null deletes all of them. Returns how many were deleted.
async function deleteOldestMessages(convId, count) {
  if (!pool) {
    const msgs = mem.messages.get(convId);
    if (!msgs) return 0;
    const removed = msgs.splice(0, count ?? msgs.length);
    for (const m of removed) if (m.image) mem.photos.delete(m.image.id);
    return removed.length;
  }
  // chat_media rows go too (ON DELETE CASCADE)
  const { rowCount } = await pool.query(
    `DELETE FROM chat_messages WHERE id IN (
       SELECT id FROM chat_messages WHERE conversation_id = $1 ORDER BY id LIMIT $2
     )`,
    [convId, count] // LIMIT NULL = no limit
  );
  return rowCount;
}

// Delete whole chats: the conversation, all its messages and photos. Returns how many chats.
async function deleteConversations(ids) {
  if (!pool) {
    let n = 0;
    for (const id of ids) {
      if (!mem.conversations.delete(id)) continue;
      n++;
      for (const m of mem.messages.get(id) || []) if (m.image) mem.photos.delete(m.image.id);
      mem.messages.delete(id);
    }
    return n;
  }
  // chat_messages and chat_media rows go too (ON DELETE CASCADE)
  const { rowCount } = await pool.query("DELETE FROM conversations WHERE id = ANY($1::uuid[])", [ids]);
  return rowCount;
}

function toMessage(row) {
  const msg = {
    id: Number(row.id),
    convId: row.conversation_id,
    sender: row.sender,
    text: row.text,
    time: new Date(row.created_at).getTime(),
  };
  if (row.image_id) msg.image = { id: row.image_id, w: row.image_w, h: row.image_h };
  if (row.reply_to) {
    msg.replyTo = row.r_id
      ? { id: Number(row.r_id), sender: row.r_sender, text: row.r_text, imageId: row.r_image_id || null }
      : { id: Number(row.reply_to), deleted: true }; // the original was deleted
  }
  return msg;
}

/* ================= Settings (e.g. listener name) ================= */

async function getSetting(key) {
  if (!pool) return mem.settings.get(key) ?? null;
  const { rows } = await pool.query("SELECT value FROM settings WHERE key = $1", [key]);
  return rows[0]?.value ?? null;
}

async function setSetting(key, value) {
  if (!pool) return void mem.settings.set(key, value);
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, value]
  );
}

module.exports = {
  init,
  getPool: () => pool, // shared with the website store (site-store.js); null = in-memory
  getSetting,
  setSetting,
  upsertConversation,
  conversationExists,
  listConversations,
  markRead,
  markDelivered,
  markAllDeliveredToListener,
  getReceipts,
  saveMessage,
  getMessages,
  getQuote,
  getPhoto,
  countMessages,
  deleteOldestMessages,
  deleteConversations,
};
