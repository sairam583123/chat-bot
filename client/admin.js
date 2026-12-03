// VibeCraft admin dashboard. Forms are built from the field definitions the server sends
// (server/site-schema.js), so the dashboard and the server always agree on what is valid.
(() => {
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];

  const state = { types: {}, settingsFields: [], enquiryKinds: {}, settings: {}, items: [], enquiries: [] };
  const ui = { tab: "overview", query: "", enqFilter: "all" };

  const TABS = [
    { id: "overview", label: "Overview" },
    { id: "post" },
    { id: "opportunity" },
    { id: "project" },
    { id: "experience" },
    { id: "brand" },
    { id: "gallery" },
    { id: "enquiries", label: "Enquiries" },
    { id: "settings", label: "Profile & Contact" },
  ];

  /* ================= Helpers ================= */
  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) if (c != null && c !== false) el.append(c);
    return el;
  }

  const media = (id) => (id ? "/media/" + id : "");
  const fmtDate = (t) => new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const fmtDay = (s) => {
    if (!s) return "";
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  };
  const byType = (t) => state.items.filter((i) => i.type === t);

  function toast(text, err = false) {
    $(".toast")?.remove();
    const t = h("div", { class: "toast" + (err ? " err" : ""), role: "status", text });
    document.body.append(t);
    setTimeout(() => t.remove(), 2600);
  }

  async function api(method, url, body, raw = false) {
    const opts = { method, headers: { "X-VC-Admin": "1" }, credentials: "same-origin" };
    if (raw) {
      opts.headers["Content-Type"] = body.type || "application/octet-stream";
      opts.body = body;
    } else if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.endsWith("/login")) {
      showLogin(ui.loggedIn ? "Your session ended. Please sign in again." : "");
      ui.loggedIn = false;
      throw new Error("Please sign in again");
    }
    if (!res.ok) throw new Error(data.error || "Something went wrong");
    return data;
  }

  function oppStatus(o) {
    if (o.closed) return ["Closed", "grey"];
    if (!o.deadline) return ["Open", "green"];
    const [y, m, d] = o.deadline.split("-").map(Number);
    const left = new Date(y, m - 1, d, 23, 59, 59) - Date.now();
    if (left < 0) return ["Closed", "grey"];
    if (left <= 7 * 86400000) return ["Closing Soon", "amber"];
    return ["Open", "green"];
  }

  function itemTitle(it) {
    if (it.type === "experience") return `${it.role} · ${it.organization}`;
    return it.title || it.name || it.caption || "Photo";
  }
  const itemThumb = (it) => it.image || it.logo || it.images?.[0] || "";

  /* ================= Images: shrink in the browser, then upload ================= */
  async function prepareImage(file, { maxSide = 1800, keepPng = false } = {}) {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error(`${file.name}: please use JPG, PNG, WebP or GIF`);
    if (file.type === "image/gif") {
      if (file.size > 6 * 1024 * 1024) throw new Error(`${file.name} is larger than 6 MB`);
      return file;
    }
    let bmp;
    try {
      bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      throw new Error(`${file.name} could not be read`);
    }
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const png = keepPng && file.type === "image/png"; // logos keep their transparent background
    const blob = await new Promise((r) => canvas.toBlob(r, png ? "image/png" : "image/jpeg", 0.86));
    if (!blob) throw new Error(`${file.name} could not be processed`);
    if (blob.size > 6 * 1024 * 1024) throw new Error(`${file.name} is still too large after resizing`);
    return blob;
  }

  async function upload(file, opts) {
    const blob = await prepareImage(file, opts);
    const { id } = await api("POST", "/api/admin/media", blob, true);
    return id;
  }

  /* ================= Form fields from definitions ================= */
  function optionsFor(f) {
    return typeof f.options === "string" ? state.settings[f.options] || [] : f.options || [];
  }

  function buildField(f, value) {
    const id = "f-" + f.key;
    const label = f.label + (f.required ? " *" : "");
    let get, input, el;

    if (f.type === "checkbox") {
      input = h("input", { type: "checkbox", id, checked: !!value });
      el = h("label", { class: "check" }, input, h("div", {}, h("span", { text: f.label }), f.help ? h("div", { class: "help", text: f.help }) : null));
      return { f, el, input, get: () => input.checked };
    }

    if (f.type === "image") {
      let current = value || "";
      const thumb = h("div", { class: "thumb" });
      const status = h("span", { class: "help" });
      const fileInput = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp,image/gif", "aria-label": "Upload " + f.label });
      const paint = () => {
        thumb.innerHTML = "";
        if (current) {
          thumb.append(h("img", { src: media(current), alt: "" }), h("button", { type: "button", class: "x", "aria-label": "Remove image", text: "×", onclick: () => { current = ""; paint(); } }));
        } else thumb.textContent = "No image";
      };
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files[0];
        fileInput.value = "";
        if (!file) return;
        status.textContent = "Uploading…";
        try {
          current = await upload(file, { maxSide: f.key === "logo" ? 800 : 1800, keepPng: f.key === "logo" });
          status.textContent = "";
          paint();
        } catch (e) {
          status.textContent = e.message;
        }
      });
      paint();
      el = h("div", { class: "field" },
        h("span", { class: "field-label", text: label }),
        h("div", { class: "img-field" }, thumb, h("label", { class: "btn btn-ghost btn-sm upload-btn" }, current ? "Replace" : "Upload image", fileInput), status),
        f.help ? h("div", { class: "help", text: f.help }) : null
      );
      return { f, el, input: fileInput, get: () => current };
    }

    if (f.type === "images") {
      let list = [...(value || [])];
      const box = h("div", { class: "thumbs" });
      const status = h("span", { class: "help" });
      const fileInput = h("input", { type: "file", multiple: true, accept: "image/jpeg,image/png,image/webp,image/gif", "aria-label": "Add " + f.label });
      const paint = () => {
        box.innerHTML = "";
        list.forEach((mid, i) =>
          box.append(h("div", { class: "thumb" }, h("img", { src: media(mid), alt: "" }),
            h("button", { type: "button", class: "x", "aria-label": "Remove image", text: "×", onclick: () => { list.splice(i, 1); paint(); } })))
        );
        if (!list.length) box.append(h("div", { class: "thumb", text: "No images" }));
      };
      fileInput.addEventListener("change", async () => {
        const files = [...fileInput.files];
        fileInput.value = "";
        for (const [n, file] of files.entries()) {
          status.textContent = `Uploading ${n + 1} of ${files.length}…`;
          try {
            list.push(await upload(file));
            paint();
          } catch (e) {
            toast(e.message, true);
          }
        }
        status.textContent = "";
      });
      paint();
      el = h("div", { class: "field" },
        h("span", { class: "field-label", text: label }), box,
        h("div", { class: "img-field" }, h("label", { class: "btn btn-ghost btn-sm upload-btn" }, "Add images", fileInput), status)
      );
      return { f, el, input: fileInput, get: () => list };
    }

    if (f.type === "textarea" || f.type === "list") {
      input = h("textarea", { id, rows: f.type === "list" ? 6 : 5, maxlength: f.max || null });
      input.value = f.type === "list" ? (value || []).join("\n") : value || "";
      get = () => input.value;
    } else if (f.type === "select") {
      input = h("select", { id }, h("option", { value: "", text: "Choose…" }), optionsFor(f).map((o) => h("option", { value: o, text: o })));
      input.value = value || "";
      get = () => input.value;
    } else {
      const type = { date: "date", url: "url", email: "email" }[f.type] || "text";
      input = h("input", { id, type, maxlength: f.max || null, placeholder: f.type === "url" ? "https://" : null });
      input.value = value || "";
      get = () => input.value.trim();
    }
    input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
    el = h("div", { class: "field" + (f.type === "textarea" || f.type === "list" ? " wide" : "") },
      h("label", { for: id }, h("span", { class: "field-label", text: label })), input,
      f.help ? h("div", { class: "help", text: f.help }) : null
    );
    return { f, el, input, get };
  }

  // Quick browser-side check; the server validates everything again
  function checkFields(built) {
    for (const b of built) {
      const v = b.get();
      const empty = v === "" || v == null || (Array.isArray(v) && !v.length);
      if (b.f.required && empty) {
        b.input?.setAttribute("aria-invalid", "true");
        b.input?.focus();
        return `${b.f.label} is required`;
      }
      if (!empty && b.f.type === "url" && !/^https?:\/\/\S+\.\S+/.test(v)) {
        b.input.setAttribute("aria-invalid", "true");
        b.input.focus();
        return `${b.f.label} must be a full link starting with https://`;
      }
    }
    return null;
  }

  const collect = (built) => Object.fromEntries(built.map((b) => [b.f.key, b.get()]));

  /* ================= Editor drawer ================= */
  const drawer = $("#drawer");
  let editing = null; // { type, item, built }

  function openEditor(type, item = null) {
    const t = state.types[type];
    editing = { type, item, built: t.fields.map((f) => buildField(f, item ? item[f.key] : f.type === "checkbox" ? false : "")) };
    $("#drawer-title").textContent = (item ? "Edit " : "New ") + t.singular.toLowerCase();
    $("#editor-save").textContent = item ? "Save changes" : type === "post" ? "Publish post" : "Save";
    const body = $("#editor-fields");
    body.innerHTML = "";
    editing.built.forEach((b) => body.append(b.el));
    $("#editor-msg").textContent = "";
    $("#editor-msg").className = "msg";
    drawer.showModal();
    body.scrollTop = 0;
    setTimeout(() => editing.built.find((b) => b.input && b.f.type !== "image")?.input.focus(), 60);
  }

  $$("[data-close]", drawer).forEach((b) => b.addEventListener("click", () => drawer.close()));
  drawer.addEventListener("click", (e) => e.target === drawer && drawer.close());

  $("#editor").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("#editor-msg");
    const problem = checkFields(editing.built);
    if (problem) {
      msg.textContent = problem;
      msg.className = "msg err";
      return;
    }
    const btn = $("#editor-save");
    btn.disabled = true;
    msg.textContent = "Saving…";
    msg.className = "msg";
    try {
      const { type, item } = editing;
      const data = collect(editing.built);
      const res = item
        ? await api("PUT", `/api/admin/content/${type}/${item.id}`, data)
        : await api("POST", `/api/admin/content/${type}`, data);
      upsertItem(res.item);
      drawer.close();
      toast(item ? "Saved" : type === "post" ? "Published to the Industry Wall" : "Added");
      render();
    } catch (err) {
      msg.textContent = err.message;
      msg.className = "msg err";
    } finally {
      btn.disabled = false;
    }
  });

  function upsertItem(item) {
    const i = state.items.findIndex((x) => x.id === item.id);
    if (i >= 0) state.items[i] = item;
    else state.items.unshift(item);
    state.items.sort((a, b) => b.pinned - a.pinned || b.createdAt - a.createdAt);
  }

  async function removeItem(it) {
    if (!confirm(`Delete “${itemTitle(it)}”? This can't be undone.`)) return;
    try {
      await api("DELETE", `/api/admin/content/${it.type}/${it.id}`);
      state.items = state.items.filter((x) => x.id !== it.id);
      toast("Deleted");
      render();
    } catch (e) {
      toast(e.message, true);
    }
  }

  async function togglePin(it) {
    try {
      const res = await api("PATCH", `/api/admin/content/${it.type}/${it.id}/pin`, { pinned: !it.pinned });
      upsertItem(res.item);
      toast(res.item.pinned ? "Pinned to the top" : "Unpinned");
      render();
    } catch (e) {
      toast(e.message, true);
    }
  }

  /* ================= Tabs ================= */
  function tabLabel(t) {
    return t.label || state.types[t.id]?.label || t.id;
  }

  function renderTabs() {
    const nav = $("#tabs");
    nav.innerHTML = "";
    const unread = state.enquiries.filter((e) => !e.read).length;
    for (const t of TABS) {
      nav.append(
        h("a", { class: "tab", href: "#" + t.id, "aria-current": ui.tab === t.id ? "page" : null },
          h("span", { text: tabLabel(t) }),
          t.id === "enquiries" && unread ? h("span", { class: "count", text: String(unread) }) : null
        )
      );
    }
  }

  function route() {
    let hash = location.hash.slice(1) || "overview";
    let openNew = null;
    if (hash.startsWith("new-")) {
      openNew = hash.slice(4);
      hash = openNew;
      history.replaceState(null, "", "#" + hash);
    }
    ui.tab = TABS.some((t) => t.id === hash) ? hash : "overview";
    ui.query = "";
    render();
    $("#main").focus({ preventScroll: true });
    window.scrollTo(0, 0);
    if (openNew && state.types[openNew]) openEditor(openNew);
  }
  window.addEventListener("hashchange", route);

  function render() {
    renderTabs();
    const main = $("#main");
    main.innerHTML = "";
    if (ui.tab === "overview") main.append(...overview());
    else if (ui.tab === "enquiries") main.append(...enquiriesPage());
    else if (ui.tab === "settings") main.append(...settingsPage());
    else if (ui.tab === "gallery") main.append(...galleryPage());
    else main.append(...contentPage(ui.tab));
  }

  /* ================= Overview ================= */
  function overview() {
    const unread = state.enquiries.filter((e) => !e.read).length;
    const openOpps = byType("opportunity").filter((o) => oppStatus(o)[0] !== "Closed").length;
    const stat = (n, label, tab) => h("a", { class: "stat", href: "#" + tab }, h("strong", { text: String(n) }), h("span", { text: label }));
    const recent = state.enquiries.slice(0, 4);
    return [
      h("div", { class: "page-head" }, h("div", {}, h("h1", { text: `Welcome, ${state.settings.name}` }), h("p", { text: "Here's what's happening on your website." }))),
      h("div", { class: "stats" },
        stat(unread, "Unread enquiries", "enquiries"),
        stat(byType("post").length, "Industry Wall posts", "post"),
        stat(openOpps, "Open opportunities", "opportunity"),
        stat(byType("project").length, "Projects", "project"),
        stat(byType("gallery").length, "Gallery photos", "gallery"),
        stat(byType("brand").filter((b) => b.confirmed).length, "Confirmed brands", "brand")
      ),
      h("div", { class: "quick" },
        h("a", { class: "btn btn-gold", href: "#new-post" }, "+ Create new post"),
        h("a", { class: "btn btn-ghost", href: "#new-opportunity" }, "+ Casting call / opportunity"),
        h("a", { class: "btn btn-ghost", href: "#new-project" }, "+ Project"),
        h("a", { class: "btn btn-ghost", href: "#gallery" }, "Upload photos")
      ),
      h("h2", { class: "section-title", text: "Latest enquiries" }),
      recent.length ? h("div", { class: "list" }, recent.map(enquiryCard)) : h("div", { class: "empty", text: "No enquiries yet. They'll appear here when visitors use the forms." }),
      h("div", { class: "mobile-links" },
        h("a", { class: "btn btn-ghost btn-sm", href: "/", target: "_blank", rel: "noopener" }, "View website ↗"),
        h("a", { class: "btn btn-ghost btn-sm", href: "/listener", target: "_blank", rel: "noopener" }, "Chat inbox ↗"),
        h("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: logout }, "Log out")
      ),
    ];
  }

  /* ================= Content lists ================= */
  const HINTS = {
    post: "Announcements, casting calls and updates. Published posts appear on the Industry Wall straight away.",
    opportunity: "Open calls with deadlines. Status (Open / Closing Soon / Closed) is worked out from the deadline.",
    project: "Your event portfolio. Remove the sample projects once you add real ones.",
    experience: "Your timeline. Newest added appears first.",
    brand: "Brands you've worked with. Only ticked “Confirmed” brands are shown to visitors.",
  };

  function contentPage(type) {
    const t = state.types[type];
    const search = h("input", { type: "search", placeholder: "Search " + t.label.toLowerCase(), value: ui.query, "aria-label": "Search" });
    const list = h("div", { class: "list" });
    const paint = () => {
      const q = ui.query.trim().toLowerCase();
      const items = byType(type).filter((it) => !q || JSON.stringify(it).toLowerCase().includes(q));
      list.innerHTML = "";
      if (!items.length) list.append(h("div", { class: "empty", text: q ? "Nothing matches your search." : `No ${t.label.toLowerCase()} yet.` }));
      items.forEach((it) => list.append(contentRow(it, t)));
    };
    search.addEventListener("input", () => {
      ui.query = search.value;
      paint();
    });
    paint();
    return [
      h("div", { class: "page-head" },
        h("div", {}, h("h1", { text: t.label }), h("p", { text: HINTS[type] || "" })),
        h("button", { class: "btn btn-gold", type: "button", onclick: () => openEditor(type) }, (type === "post" ? "+ Create new post" : "+ New " + t.singular.toLowerCase()))
      ),
      h("div", { class: "toolbar" }, search),
      list,
    ];
  }

  function contentRow(it, t) {
    const sub = h("div", { class: "row-sub" });
    if (it.category) sub.append(h("span", { text: it.category }));
    if (it.type === "opportunity") {
      const [label, color] = oppStatus(it);
      sub.append(h("span", { class: "pill " + color, text: label }));
      sub.append(h("span", { text: it.deadline ? "Deadline " + fmtDay(it.deadline) : "No deadline" }));
    }
    if (it.type === "experience" && it.duration) sub.append(h("span", { text: it.duration }));
    if (it.type === "project" && it.date) sub.append(h("span", { text: fmtDay(it.date) }));
    if (it.type === "post") sub.append(h("span", { text: `${fmtDate(it.createdAt)} · ♥ ${it.likes || 0}` }));
    if (it.type === "brand") sub.append(h("span", { class: "pill " + (it.confirmed ? "green" : "grey"), text: it.confirmed ? "Shown on website" : "Hidden (not confirmed)" }));
    if (it.pinned) sub.append(h("span", { class: "pill", text: "📌 Pinned" }));
    if (it.sample) sub.append(h("span", { class: "pill grey", text: "Sample" }));

    const thumbId = itemThumb(it);
    return h("div", { class: "row" + (it.pinned ? " pinned" : "") },
      h("div", { class: "thumb" }, thumbId ? h("img", { src: media(thumbId), alt: "" }) : "No image"),
      h("div", { class: "row-main" }, h("div", { class: "row-title", text: itemTitle(it) }), sub),
      h("div", { class: "row-actions" },
        it.type === "post" ? h("a", { class: "btn btn-ghost btn-sm", href: "/#post-" + it.id, target: "_blank", rel: "noopener" }, "View") : null,
        t.pinnable ? h("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: () => togglePin(it) }, it.pinned ? "Unpin" : "Pin") : null,
        h("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: () => openEditor(it.type, it) }, "Edit"),
        h("button", { class: "btn btn-danger btn-sm", type: "button", onclick: () => removeItem(it) }, "Delete")
      )
    );
  }

  /* ================= Gallery ================= */
  function galleryPage() {
    const cats = state.settings.galleryCategories || [];
    const catSel = h("select", { "aria-label": "Category for new photos" }, cats.map((c) => h("option", { value: c, text: c })));
    const status = h("span", { class: "help" });
    const fileInput = h("input", { type: "file", multiple: true, accept: "image/jpeg,image/png,image/webp,image/gif", "aria-label": "Choose photos" });
    fileInput.addEventListener("change", async () => {
      const files = [...fileInput.files];
      fileInput.value = "";
      let done = 0;
      for (const file of files) {
        status.textContent = `Uploading ${done + 1} of ${files.length}…`;
        try {
          const image = await upload(file);
          const res = await api("POST", "/api/admin/content/gallery", { image, category: catSel.value, caption: "" });
          upsertItem(res.item);
          done++;
        } catch (e) {
          toast(e.message, true);
        }
      }
      status.textContent = "";
      if (done) toast(`${done} photo${done > 1 ? "s" : ""} added`);
      render();
    });

    const filterSel = h("select", { "aria-label": "Filter by category" }, h("option", { value: "", text: "All categories" }), cats.map((c) => h("option", { value: c, text: c })));
    const grid = h("div", { class: "grid-photos" });
    const paint = () => {
      grid.innerHTML = "";
      const items = byType("gallery").filter((g) => !filterSel.value || g.category === filterSel.value);
      if (!items.length) grid.append(h("div", { class: "empty", style: "grid-column:1/-1", text: "No photos yet. Until you add some, the website shows elegant placeholders." }));
      for (const g of items) {
        grid.append(
          h("div", { class: "photo" },
            h("img", { src: media(g.image), alt: g.caption || "", loading: "lazy" }),
            h("div", { class: "photo-actions" },
              h("button", { type: "button", "aria-label": "Edit photo", title: "Edit caption / category", text: "✎", onclick: () => openEditor("gallery", g) }),
              h("button", { type: "button", class: "del", "aria-label": "Delete photo", title: "Delete", text: "🗑", onclick: () => removeItem(g) })
            ),
            h("div", { class: "photo-info" }, h("strong", { text: g.category }), g.caption || h("span", { class: "muted", text: "No caption" }))
          )
        );
      }
    };
    filterSel.addEventListener("change", paint);
    paint();
    return [
      h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Gallery" }), h("p", { text: "Upload photos straight from your phone or computer. Large photos are resized automatically." }))),
      h("div", { class: "uploader" },
        h("span", { class: "field-label", text: "Add photos to" }), catSel,
        h("label", { class: "btn btn-gold upload-btn" }, "Choose photos", fileInput),
        status,
        h("a", { href: "#settings", class: "help", style: "margin-left:auto;color:var(--gold)", text: "Manage categories →" })
      ),
      h("div", { class: "toolbar" }, filterSel),
      grid,
    ];
  }

  /* ================= Enquiries ================= */
  function enquiryCard(e) {
    const kindLabel = state.enquiryKinds[e.kind] || e.kind;
    const wa = e.phone ? "https://wa.me/" + e.phone.replace(/\D/g, "") : null;
    const subject = encodeURIComponent("Re: " + (e.refTitle || kindLabel) + " · VibeCraft Events");
    return h("article", { class: "enq" + (e.read ? "" : " unread") },
      h("div", { class: "enq-top" },
        h("span", { class: "pill", text: kindLabel }),
        h("strong", { text: e.name }),
        e.company ? h("span", { class: "muted", text: "· " + e.company }) : null,
        h("time", { text: fmtDate(e.createdAt) + " " + new Date(e.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })
      ),
      e.collabType || e.refTitle
        ? h("div", { class: "row-sub" },
            e.collabType ? h("span", { text: "Type: " + e.collabType }) : null,
            e.refTitle ? h("span", { text: "For: " + e.refTitle }) : null)
        : null,
      h("div", { class: "enq-contact" },
        h("a", { href: `mailto:${e.email}?subject=${subject}`, text: e.email }),
        e.phone ? h("a", { href: "tel:" + e.phone.replace(/[^\d+]/g, ""), text: e.phone }) : null,
        wa ? h("a", { href: wa, target: "_blank", rel: "noopener", text: "WhatsApp ↗" }) : null
      ),
      e.message ? h("div", { class: "enq-msg", text: e.message }) : null,
      h("div", { class: "enq-actions" },
        h("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: () => markEnquiry(e, !e.read) }, e.read ? "Mark unread" : "Mark as read"),
        h("a", { class: "btn btn-ghost btn-sm", href: `mailto:${e.email}?subject=${subject}` }, "Reply by email"),
        h("button", { class: "btn btn-danger btn-sm", type: "button", onclick: () => deleteEnquiry(e) }, "Delete")
      )
    );
  }

  async function markEnquiry(e, read) {
    try {
      await api("PATCH", `/api/admin/enquiries/${e.id}`, { read });
      e.read = read;
      render();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function deleteEnquiry(e) {
    if (!confirm(`Delete the message from ${e.name}? This can't be undone.`)) return;
    try {
      await api("DELETE", `/api/admin/enquiries/${e.id}`);
      state.enquiries = state.enquiries.filter((x) => x.id !== e.id);
      toast("Deleted");
      render();
    } catch (err) {
      toast(err.message, true);
    }
  }

  function enquiriesPage() {
    const sel = h("select", { "aria-label": "Show" },
      h("option", { value: "all", text: "All enquiries" }),
      h("option", { value: "unread", text: "Unread only" }),
      Object.entries(state.enquiryKinds).map(([k, v]) => h("option", { value: k, text: v + "s" }))
    );
    sel.value = ui.enqFilter;
    sel.addEventListener("change", () => {
      ui.enqFilter = sel.value;
      render();
    });
    const list = state.enquiries.filter((e) =>
      ui.enqFilter === "all" ? true : ui.enqFilter === "unread" ? !e.read : e.kind === ui.enqFilter
    );
    return [
      h("div", { class: "page-head" },
        h("div", {}, h("h1", { text: "Enquiries" }), h("p", { text: "Collaboration enquiries, contact messages and applications from the website." })),
        h("button", { class: "btn btn-ghost", type: "button", onclick: refresh }, "Refresh")
      ),
      h("div", { class: "toolbar" }, sel),
      list.length ? h("div", { class: "list" }, list.map(enquiryCard)) : h("div", { class: "empty", text: "Nothing here yet." }),
    ];
  }

  /* ================= Settings ================= */
  function settingsPage() {
    const built = state.settingsFields.map((f) => buildField(f, state.settings[f.key]));
    built.forEach((b) => (b.f.type === "image" || b.f.type === "textarea" || b.f.type === "list") && b.el.classList.add("wide"));
    const msg = h("p", { class: "msg", role: "status" });
    const save = h("button", { class: "btn btn-gold", type: "submit" }, "Save changes");
    const form = h("form", { class: "form-card", novalidate: true }, built.map((b) => b.el), h("div", { class: "form-actions" }, msg, save));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const problem = checkFields(built);
      if (problem) {
        msg.textContent = problem;
        msg.className = "msg err";
        return;
      }
      save.disabled = true;
      try {
        const res = await api("PUT", "/api/admin/settings", collect(built));
        state.settings = res.settings;
        msg.textContent = "Saved. Your website is updated.";
        msg.className = "msg ok";
        renderTabs();
      } catch (err) {
        msg.textContent = err.message;
        msg.className = "msg err";
      } finally {
        save.disabled = false;
      }
    });
    return [
      h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Profile & Contact" }), h("p", { text: "Your name, photos, About text, contact buttons and gallery categories." }))),
      form,
    ];
  }

  /* ================= Login / session ================= */
  function showLogin(message = "") {
    $("#shell").hidden = true;
    $("#login").hidden = false;
    if (drawer.open) drawer.close();
    $("#login-msg").textContent = message;
    $("#password").focus();
  }

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("button[type=submit]", e.target);
    btn.disabled = true;
    $("#login-msg").textContent = "";
    try {
      await api("POST", "/api/admin/login", { password: $("#password").value });
      $("#password").value = "";
      await refresh();
    } catch (err) {
      $("#login-msg").textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  async function logout() {
    try {
      await api("POST", "/api/admin/logout");
    } catch {}
    showLogin();
  }
  $("#logout").addEventListener("click", logout);

  async function refresh() {
    const data = await api("GET", "/api/admin/bootstrap");
    Object.assign(state, data);
    ui.loggedIn = true;
    $("#login").hidden = true;
    $("#shell").hidden = false;
    route();
  }

  refresh().catch(() => {}); // 401 shows the login screen
})();
