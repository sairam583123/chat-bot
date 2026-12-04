/* Mini Chat website widget: a chat button in the bottom-right corner that opens the
   visitor chat in a popup. Add it to any page (this site or another one):

     <script src="https://<your-app>/widget.js" defer></script>

   Optional attributes:  data-position="left"   data-color="#0ea5e9"
   From your own buttons: MiniChat.open(), MiniChat.close(), MiniChat.toggle()

   The chat itself runs in an iframe (/chat?embed=1), so the page's CSS can't break it
   and it can't break the page. Styles live in a shadow root for the same reason. */
(() => {
  if (window.MiniChat) return; // included twice

  const script = document.currentScript;
  const ORIGIN = new URL(script?.src || "/", location.href).origin;
  const LEFT = script?.dataset.position === "left";
  const GOLD = script?.dataset.theme === "gold"; // black & gold look (VibeCraft site)

  const host = document.createElement("div");
  host.id = "mini-chat-widget";
  if (GOLD) {
    host.style.setProperty("--mc-bg", "linear-gradient(135deg, #f0dba5, #d6b36a 45%, #a8853f)");
    host.style.setProperty("--mc-fg", "#17130b");
    host.style.setProperty("--mc-panel", "#151416");
    host.style.setProperty("--mc-glow", "rgba(214, 179, 106, 0.55)");
  }
  if (script?.dataset.color) host.style.setProperty("--mc-bg", script.dataset.color);
  const root = host.attachShadow({ mode: "open" });

  root.innerHTML = `
    <style>
      :host {
        all: initial;
        --mc-bg: linear-gradient(135deg, #5b5bf6, #8b5cf6);
        --mc-fg: #fff;
        --mc-panel: #fff;
        --mc-glow: rgba(91, 91, 246, 0.55);
      }
      [hidden] { display: none !important; }

      .launcher {
        position: fixed; bottom: 24px; right: 24px; z-index: 2147483646;
        width: 60px; height: 60px; padding: 0;
        display: grid; place-items: center;
        border: none; border-radius: 50%; cursor: pointer;
        background: var(--mc-bg); color: var(--mc-fg);
        box-shadow: 0 10px 28px -6px var(--mc-glow), 0 2px 6px rgba(0, 0, 0, 0.15);
        transition: transform 0.2s;
        -webkit-tap-highlight-color: transparent;
      }
      .launcher:hover { transform: scale(1.06); }
      .launcher:active { transform: scale(0.95); }
      .launcher:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
      .launcher svg { grid-area: 1 / 1; transition: transform 0.25s, opacity 0.2s; }
      .i-close { opacity: 0; transform: rotate(-90deg) scale(0.5); }
      .open .i-chat { opacity: 0; transform: rotate(90deg) scale(0.5); }
      .open .i-close { opacity: 1; transform: none; }

      .badge {
        position: absolute; top: -3px; right: -3px;
        min-width: 20px; height: 20px; padding: 0 6px; box-sizing: border-box;
        border-radius: 999px; border: 2px solid #fff;
        background: #e5484d; color: #fff;
        font: 700 11px/16px system-ui, sans-serif; text-align: center;
        animation: bump 0.3s ease-out;
      }

      .panel {
        position: fixed; bottom: 96px; right: 24px; z-index: 2147483647;
        width: 380px; height: 600px;
        max-width: calc(100vw - 48px);
        max-height: calc(100vh - 120px); max-height: calc(100dvh - 120px);
        border-radius: 20px; overflow: hidden;
        background: var(--mc-panel);
        box-shadow: 0 24px 60px -12px rgba(20, 20, 60, 0.35), 0 0 0 1px rgba(0, 0, 0, 0.06);
        transform-origin: bottom right;
        opacity: 0; transform: translateY(12px) scale(0.96);
        visibility: hidden; pointer-events: none;
        transition: opacity 0.2s, transform 0.2s, visibility 0s 0.2s;
      }
      .open .panel {
        opacity: 1; transform: none; visibility: visible; pointer-events: auto;
        transition: opacity 0.2s, transform 0.2s;
      }
      iframe { display: block; width: 100%; height: 100%; border: 0; }

      .left .launcher, .left .panel { right: auto; left: 24px; }
      .left .panel { transform-origin: bottom left; }
      .left .badge { right: auto; left: -3px; }

      /* Phones: the chat takes the whole screen and has its own close button */
      @media (max-width: 480px) {
        .launcher { bottom: 16px; right: 16px; }
        .left .launcher { left: 16px; }
        .panel { inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; border-radius: 0; }
        .open .launcher { display: none; }
      }
      @media (prefers-color-scheme: dark) {
        .panel { background: #151824; box-shadow: 0 24px 60px -12px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(255, 255, 255, 0.08); }
      }
      @media (prefers-reduced-motion: reduce) {
        * { transition: none !important; animation: none !important; }
      }
      @keyframes bump { from { transform: scale(0.4); } to { transform: scale(1); } }
    </style>

    <div class="w${LEFT ? " left" : ""}">
      <div class="panel" role="dialog" aria-label="Chat" aria-hidden="true">
        <iframe title="Chat"></iframe>
      </div>
      <button class="launcher" type="button" aria-label="Open chat" aria-expanded="false">
        <svg class="i-chat" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
        <svg class="i-close" viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        <span class="badge" hidden></span>
      </button>
    </div>`;

  const w = root.querySelector(".w");
  const panel = root.querySelector(".panel");
  const frame = root.querySelector("iframe");
  const launcher = root.querySelector(".launcher");
  const badge = root.querySelector(".badge");
  const phone = window.matchMedia("(max-width: 480px)");

  let open = false;
  let unread = 0;
  panel.inert = true;

  // Loaded straight away (hidden) so a returning visitor gets an unread badge for new replies
  frame.src = ORIGIN + "/chat?embed=1" + (GOLD ? "&theme=gold" : "");

  const tellChat = () =>
    frame.contentWindow?.postMessage({ source: "mini-chat-widget", type: "panel", open }, ORIGIN);
  frame.addEventListener("load", tellChat); // also after the chat reloads itself ("new chat")

  function showBadge() {
    badge.hidden = open || !unread;
    badge.textContent = unread > 99 ? "99+" : unread;
  }

  // Unread replies also show in the tab title, like the listener inbox:
  // "(2) New message · Page title", so a visitor on another tab can see you replied.
  let baseTitle = document.title;
  let shownTitle = null; // the title we last set
  function showTitle() {
    if (document.title !== shownTitle) baseTitle = document.title; // the page changed its own title
    if (unread > 0) {
      shownTitle = `(${unread > 99 ? "99+" : unread}) New message · ${baseTitle}`;
      document.title = shownTitle;
    } else if (shownTitle !== null) {
      if (document.title === shownTitle) document.title = baseTitle;
      shownTitle = null;
    }
  }

  function setOpen(value) {
    if (open === value) return;
    open = value;
    w.classList.toggle("open", open);
    panel.inert = !open;
    panel.setAttribute("aria-hidden", String(!open));
    launcher.setAttribute("aria-expanded", String(open));
    launcher.setAttribute("aria-label", open ? "Close chat" : "Open chat");
    // Full-screen on phones: stop the page behind from scrolling
    document.documentElement.style.overflow = open && phone.matches ? "hidden" : "";
    showBadge();
    tellChat();
    if (open) frame.focus();
    else if (root.activeElement === frame) launcher.focus();
  }

  launcher.addEventListener("click", () => setOpen(!open));
  document.addEventListener("keydown", (e) => e.key === "Escape" && setOpen(false));

  // Messages from the chat inside the iframe
  window.addEventListener("message", (e) => {
    if (e.source !== frame.contentWindow || e.origin !== ORIGIN || e.data?.source !== "mini-chat") return;
    if (e.data.type === "close") setOpen(false);
    if (e.data.type === "unread") {
      unread = Math.max(0, Number(e.data.count) || 0);
      showBadge();
      showTitle();
    }
  });

  window.MiniChat = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!open),
  };

  const mount = () => document.body.appendChild(host);
  document.body ? mount() : document.addEventListener("DOMContentLoaded", mount);
})();
