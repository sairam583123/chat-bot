# VibeCraft Events + Mini Chat

A luxury black & gold personal portfolio and event-industry networking website for
**Your Name – Founder of VibeCraft Events**, with a private live chat built in.

| Page | URL | Who |
|---|---|---|
| Website | `http://localhost:3000/` | Everyone |
| Admin dashboard | `http://localhost:3000/admin` | You (password) |
| Chat inbox | `http://localhost:3000/listener` | You (password) |
| Visitor chat, full page | `http://localhost:3000/chat` | Everyone (also opens as the popup on the website) |

## The website

One page with: Hero · About Me · What I Do · Experience timeline · Brand Associations · Projects ·
**Industry Wall** (posts with category filter, search, likes, share, copy link, post pages) ·
Opportunities Board (status worked out from the real deadline: Open / Closing Soon / Closed) ·
Gallery (masonry, filters, lightbox) · Collaboration enquiry form · Contact · chat popup.

Everything is managed from **`/admin`**:

| Admin section | What you can do |
|---|---|
| Overview | Counts, quick actions, latest enquiries |
| Industry Wall | Create / edit / delete / pin posts (image, location, event date, contact, link, button text) |
| Opportunities | Casting calls, sponsorships, registrations… with deadline, requirements, “mark closed” |
| Projects | Portfolio projects with cover + gallery images, role, partners |
| Experience | Timeline entries |
| Brand Associations | Brands with logos. Only brands ticked **Confirmed** are shown to visitors |
| Gallery | Upload many photos at once, set category and caption |
| Enquiries | Collaboration enquiries, contact messages, applications. Mark read, reply by email / WhatsApp, delete |
| Profile & Contact | Name, title, About text, hero + profile photo, email, WhatsApp, Instagram, LinkedIn, location, gallery categories |

- First start adds the four Industry Wall posts from the brief, three open calls and a few projects /
  experience entries tagged **Sample**, so the page isn't empty. Edit or delete them in the admin.
- Photos: upload in the admin (resized in the browser, stored in the database so they survive
  redeploys), or drop files into `client/assets/images/` (see the README there). Missing photos
  show a designed gold placeholder, never a broken image.
- Your name in the browser tab / search results comes from **Profile & Contact**.

## The chat

- **Visitors** click the gold chat button in the bottom-right corner. A popup opens,
  they enter a name and chat privately with you. Visitors never see each other; each chat is separate.
- **You** open `/listener`, log in and see an inbox of every visitor's chat, with unread counts,
  online status and typing indicators, and reply to each one.

### Add the chat popup to any website

The popup is one script line. It works on this app's own site and on any other website:

```html
<script src="https://<your-app>.onrender.com/widget.js" defer></script>
```

- Optional: `data-theme="gold"` (black & gold, as on the VibeCraft site), `data-position="left"` (bottom-left corner), `data-color="#0ea5e9"` (button colour).
- Open it from your own buttons: `MiniChat.open()`, `MiniChat.close()`, `MiniChat.toggle()`.
- The button shows a red badge with the number of unread replies while the popup is closed.
- On phones the popup fills the screen and has its own close (✕) button.

**Stack:** Node.js + Express + Socket.IO (`server/`), PostgreSQL (optional locally), plain HTML/CSS/JS (`client/`), mobile-first with light/dark themes.

---

## Settings (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | same as `LISTENER_KEY` | Password for the website admin (`/admin`). **Always set this when live.** Changing it logs everyone out. |
| `LISTENER_KEY` | `listener` | Password for the chat inbox (`/listener`). **Always set this when live.** |
| `LISTENER_NAME` | `Listener` | Starting name visitors see at the top of their chat. You can change it any time in the inbox (pencil icon); the edited name is saved in the DB and wins over this. |
| `DATABASE_URL` | (none) | PostgreSQL connection. Without it, chats **and all website content/photos** are kept in memory and lost on restart. Always set it when live. |
| `PORT` | `3000` | Port to listen on (Render sets this automatically) |

---

## Run locally

### Without a database (in memory)

```powershell
cd C:\Projects\chat-app\server
npm install
npm start
```

### With PostgreSQL (chats saved permanently)

```powershell
cd C:\Projects\chat-app
docker compose up -d
```
```powershell
cd C:\Projects\chat-app\server
$env:DATABASE_URL="postgres://chat:chat@localhost:5435/chat"; $env:LISTENER_KEY="pick-a-password"; npm start
```

The tables (`conversations`, `chat_messages`, `settings`, `site_content`, `site_enquiries`, `site_media`) are created automatically on first start.

Admin dashboard: `http://localhost:3000/admin` (password = `ADMIN_PASSWORD`, or `LISTENER_KEY` if that's not set).

Try it: open `/listener` in one tab and log in, then open `/` in another browser (or a phone on the same
Wi-Fi via `http://<your-PC-IP>:3000`), enter a name and send a message.

---

## Go live (free): Render + Supabase

| Part | Service | Free tier notes |
|---|---|---|
| App (Node + WebSockets) | [Render](https://render.com) Web Service | Sleeps after 15 min idle; first visit takes ~30–60 s to wake |
| Database (Postgres) | [Supabase](https://supabase.com) | 500 MB; project pauses after 7 days with no activity (resume it from the dashboard) |

### 1. Push the code to GitHub

```powershell
cd C:\Projects\chat-app
git init
git add .
git commit -m "Mini chat app"
```
Create an empty repo on github.com (e.g. `mini-chat`), then:
```powershell
git remote add origin https://github.com/<your-username>/mini-chat.git
git branch -M main
git push -u origin main
```

### 2. Create the database on Supabase

1. supabase.com → **New project**. Set a database password (letters and digits only is easiest) and pick the region closest to your Render region.
2. Click **Connect** (top bar) → **Session pooler** and copy that connection string:
   `postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`
   - Use the **Session pooler**, not "Direct connection": the direct one is IPv6-only and Render can't reach it.
   - Replace `[YOUR-PASSWORD]` with your DB password.

### 3. Deploy the app on Render

1. render.com → sign in with GitHub → **New → Web Service** → select the `mini-chat` repo.
2. Settings:
   - **Root Directory:** leave empty
   - **Runtime:** Node
   - **Build Command:** `cd server && npm install`
   - **Start Command:** `cd server && npm start`
   - **Instance Type:** Free
3. **Environment Variables:**
   - `DATABASE_URL` = the Supabase Session pooler connection string
   - `LISTENER_KEY` = a strong password for your chat inbox
   - `ADMIN_PASSWORD` = a strong password for the website admin
   - `LISTENER_NAME` = (optional) e.g. `Sairam` or `Support`
4. Click **Deploy**. When the logs show `Connected to PostgreSQL`, open:
   - `https://<your-app>.onrender.com/` → share this with visitors
   - `https://<your-app>.onrender.com/listener` → your chat inbox (keep this to yourself)
   - `https://<your-app>.onrender.com/admin` → your website admin (keep this to yourself)

Every `git push` to `main` redeploys automatically.

---

## How it works

`widget.js` adds the button and popup inside a shadow root, and the chat runs in an iframe
(`/chat?embed=1`), so the host page's CSS and the chat can't affect each other. The widget tells the
chat when the popup opens or closes (replies only count as read while it is open), and the chat sends
back the unread count for the badge, both with `postMessage`.

Each visitor gets a random conversation id (saved in their browser, so a refresh or return visit opens the
same chat). Socket.IO rooms keep chats apart: a visitor's tabs join `conv:<id>`, and listener tabs join `listeners`.
A message is sent only to its own conversation room plus the listeners.

| Event | From | Purpose |
|---|---|---|
| `visitor:join` `{name, id?}` | visitor | Start or resume a chat; ack returns history + listener status |
| `visitor:message` / `visitor:typing` | visitor | Send a message / typing indicator to the listener |
| `listener:join` `key` | listener | Log in; ack returns all conversations |
| `listener:open` / `listener:read` `convId` | listener | Load a chat's history / mark it read |
| `listener:message` `{convId, text}` / `listener:typing` | listener | Reply to one visitor / typing indicator |
| `message`, `conversation`, `typing`, `listener-status` | server | Live updates |
