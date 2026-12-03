// VibeCraft Events: public website. Loads everything from /api/site and renders it.
// All visitor-facing text goes in with textContent, never innerHTML, so posts can't inject HTML.
(() => {
  document.documentElement.classList.add("js");
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];

  let S = {}; // settings
  let C = { post: [], opportunity: [], project: [], experience: [], brand: [], gallery: [] };
  let CATS = {};
  const view = { wallCat: "All", wallQuery: "", projectCat: "All", oppCat: "All", galleryCat: "All" };

  /* ================= Small helpers ================= */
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

  const ICON = {
    pin: '<path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3z"/>',
    place: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    date: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 6-10 7L2 6"/>',
    chat: '<path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 21l2.1-5.6A8.4 8.4 0 1 1 21 11.5z"/>',
    insta: '<rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1"/>',
    linkedin: '<path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6zM2 9h4v12H2z"/><circle cx="4" cy="4" r="2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  };
  const icon = (name, size = 16) => {
    const span = document.createElement("span");
    span.style.display = "contents";
    span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;
    return span.firstChild;
  };

  const media = (id) => (id ? "/media/" + id : "");
  const LOCAL = "assets/images/";
  const PROJECT_IMG = {
    "Fashion Shows": "fashion-show.jpg", "Beauty Pageants": "pageant.jpg", "Brand Launches": "brand-event.jpg",
    "Corporate Events": "event-gallery-01.jpg", "Celebrity Events": "event-gallery-02.jpg",
    "Entertainment Shows": "event-gallery-03.jpg", "Luxury Celebrations": "event-gallery-01.jpg",
    "Special Collaborations": "collaboration.jpg",
  };

  // Image with a designed placeholder behind it: if the file is missing the placeholder shows
  function pic(src, label, cls = "", alt = "") {
    const box = h("div", { class: ("ph " + cls).trim(), "data-label": label });
    if (src) {
      const img = h("img", { src, alt, loading: "lazy", decoding: "async" });
      img.addEventListener("error", () => img.remove());
      box.append(img);
    }
    return box;
  }

  function setPic(box, src) {
    $("img", box)?.remove();
    if (!src) return;
    const img = h("img", { src, alt: box.dataset.label || "" });
    img.addEventListener("error", () => img.remove());
    box.append(img);
  }

  // "2026-12-31" -> local date (no timezone shift)
  const parseDay = (d) => {
    const [y, m, day] = String(d).split("-").map(Number);
    return new Date(y, m - 1, day);
  };
  const fmtDate = (d) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const fmtDay = (s) => (s ? fmtDate(parseDay(s)) : "");

  function initials(name) {
    return (String(name).trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join("") || "V").toUpperCase();
  }

  function metaRow(items) {
    const row = h("div", { class: "meta" });
    for (const [ic, text] of items) if (text) row.append(h("span", {}, icon(ic, 15), text));
    return row.childNodes.length ? row : null;
  }

  function toast(text) {
    $(".toast")?.remove();
    const t = h("div", { class: "toast", role: "status", text });
    document.body.append(t);
    setTimeout(() => t.remove(), 2200);
  }

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  function filters(container, options, current, onPick) {
    container.innerHTML = "";
    for (const opt of ["All", ...options]) {
      container.append(
        h("button", {
          class: "filter", type: "button", "aria-pressed": String(opt === current), text: opt,
          onclick: () => onPick(opt),
        })
      );
    }
  }

  /* ================= Opportunity status (from the real deadline) ================= */
  function oppStatus(o) {
    if (o.closed) return { key: "closed", label: "Closed" };
    if (!o.deadline) return { key: "open", label: "Open" };
    const end = parseDay(o.deadline);
    end.setHours(23, 59, 59, 999);
    const left = end - Date.now();
    if (left < 0) return { key: "closed", label: "Closed" };
    if (left <= 7 * 86400000) return { key: "soon", label: "Closing Soon" };
    return { key: "open", label: "Open" };
  }

  /* ================= Settings into the page ================= */
  function applySettings() {
    $$("[data-s]").forEach((el) => (el.textContent = S[el.dataset.s] || ""));
    const paras = (box, text) => {
      box.innerHTML = "";
      String(text || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).forEach((p) => box.append(h("p", { text: p })));
    };
    paras($("#about-intro"), S.aboutIntro);
    paras($("#about-journey"), S.journey);
    if (S.heroImage) setPic($(".hero-media"), media(S.heroImage));
    if (S.profileImage) setPic($(".frame"), media(S.profileImage));
    $("#side-avatar").textContent = initials(S.name);
    if (S.instagram) {
      const a = $("#side-instagram");
      a.href = S.instagram;
      a.classList.remove("hidden");
    }
    renderContact();
  }

  function contactLinks() {
    const out = [];
    if (S.email) out.push({ ic: "mail", label: "Email", value: S.email, href: "mailto:" + S.email });
    if (S.whatsapp) {
      const digits = S.whatsapp.replace(/\D/g, "");
      out.push({ ic: "chat", label: "WhatsApp", value: S.whatsapp, href: "https://wa.me/" + digits });
    }
    if (S.instagram) out.push({ ic: "insta", label: "Instagram", value: prettyUrl(S.instagram), href: S.instagram, ext: true });
    if (S.linkedin) out.push({ ic: "linkedin", label: "LinkedIn", value: prettyUrl(S.linkedin), href: S.linkedin, ext: true });
    if (S.location) out.push({ ic: "place", label: "Location", value: S.location });
    return out;
  }

  const prettyUrl = (u) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

  function renderContact() {
    const list = $("#contact-list");
    list.innerHTML = "";
    for (const c of contactLinks()) {
      const inner = [h("span", { class: "contact-icon" }, icon(c.ic, 19)), h("div", {}, h("small", { text: c.label }), h("strong", { text: c.value }))];
      list.append(
        c.href
          ? h("a", { class: "contact-item", href: c.href, target: c.ext ? "_blank" : null, rel: c.ext ? "noopener" : null }, inner)
          : h("div", { class: "contact-item" }, inner)
      );
    }
  }

  /* ================= Experience ================= */
  function renderExperience() {
    const box = $("#timeline");
    box.innerHTML = "";
    if (!C.experience.length) {
      box.append(h("li", { class: "empty-note", text: "Experience will be added soon." }));
      return;
    }
    for (const x of C.experience) {
      box.append(
        h("li", { class: "tl-item reveal" },
          h("div", { class: "tl-card" },
            h("div", { class: "tl-when" }, x.duration || ""),
            h("h3", { text: x.role }),
            h("div", { class: "tl-org", text: x.organization }),
            x.eventName ? h("div", { class: "tl-event", text: "Event: " + x.eventName }) : null,
            x.description ? h("p", { class: "tl-desc", text: x.description }) : null,
            x.sample ? h("p", { style: "margin-top:12px" }, h("span", { class: "tag", text: "Sample" })) : null
          ),
          pic(media(x.image), x.eventName || "Event photograph", "tl-img", x.eventName || "")
        )
      );
    }
  }

  /* ================= Brands ================= */
  function renderBrands() {
    const box = $("#brand-grid");
    box.innerHTML = "";
    for (const cat of CATS.brand || []) {
      const brands = C.brand.filter((b) => b.category === cat);
      const card = h("div", { class: "brand-cat reveal" }, h("h3", { text: cat }));
      if (brands.length) {
        const logos = h("div", { class: "brand-logos" });
        for (const b of brands) {
          const inner = b.logo ? h("img", { src: media(b.logo), alt: b.name, loading: "lazy" }) : b.name;
          logos.append(
            b.website
              ? h("a", { class: "brand-logo", href: b.website, target: "_blank", rel: "noopener", title: b.name }, inner)
              : h("div", { class: "brand-logo", title: b.name }, inner)
          );
        }
        card.append(logos);
      } else {
        card.append(h("div", { class: "brand-slot", text: "Partner slot open" }));
      }
      box.append(card);
    }
  }

  /* ================= Projects ================= */
  function projectCover(p) {
    return media(p.image) || media(p.images?.[0]) || LOCAL + (PROJECT_IMG[p.category] || "event-gallery-02.jpg");
  }

  function renderProjects() {
    filters($("#project-filters"), CATS.project || [], view.projectCat, (c) => {
      view.projectCat = c;
      renderProjects();
    });
    const grid = $("#project-grid");
    grid.innerHTML = "";
    const list = C.project.filter((p) => view.projectCat === "All" || p.category === view.projectCat);
    if (!list.length) {
      grid.append(h("p", { class: "empty-note", style: "grid-column:1/-1", text: C.project.length ? "No projects in this category yet." : "Projects will be added soon." }));
      return;
    }
    list.forEach((p, i) => {
      const cover = pic(projectCover(p), p.category, "project-img", p.title);
      cover.append(h("span", { class: "badge-cat", text: p.category }));
      grid.append(
        h("article", { class: "project", style: `animation-delay:${Math.min(i, 8) * 60}ms` },
          cover,
          h("div", { class: "project-body" },
            p.sample ? h("div", {}, h("span", { class: "tag", text: "Sample" })) : null,
            h("h3", { text: p.title }),
            metaRow([["date", fmtDay(p.date)], ["place", p.location]]),
            p.role ? h("div", { class: "role", text: "My role: " + p.role }) : null,
            h("button", { class: "btn btn-outline btn-sm", type: "button", onclick: () => openProject(p) }, "Explore Project")
          )
        )
      );
    });
  }

  function openProject(p) {
    const imgs = [p.image, ...(p.images || [])].filter(Boolean);
    const facts = h("div", { class: "facts" });
    for (const [label, val] of [["Category", p.category], ["Event date", fmtDay(p.date)], ["Location", p.location], ["My role", p.role], ["Brands / partners", p.partners]]) {
      if (val) facts.append(h("div", { class: "fact" }, h("small", { text: label }), h("span", { text: val })));
    }
    const thumbs = imgs.length > 1 ? h("div", { class: "thumbs" }) : null;
    const lbItems = imgs.map((id) => ({ src: media(id), caption: p.title, category: p.category }));
    imgs.forEach((id, i) => thumbs?.append(h("button", { type: "button", "aria-label": "Open photo " + (i + 1), onclick: () => openLightbox(lbItems, i) }, pic(media(id), "", "", ""))));
    thumbs && $$(".ph", thumbs).forEach((t) => (t.style.cssText = "width:100%;height:100%"));

    openModal(
      pic(projectCover(p), p.category, "modal-hero", p.title),
      h("div", { class: "modal-content" },
        h("span", { class: "badge-cat", style: "align-self:flex-start", text: p.category }),
        h("h2", { id: "modal-title", text: p.title }),
        facts,
        h("p", { class: "desc", text: p.description }),
        thumbs
      )
    );
  }

  /* ================= Industry Wall ================= */
  const liked = new Set(store.get("vc:liked") || []);

  function postMatches(p) {
    if (view.wallCat !== "All" && p.category !== view.wallCat) return false;
    const q = view.wallQuery.trim().toLowerCase();
    if (!q) return true;
    return [p.title, p.description, p.category, p.location].some((v) => String(v || "").toLowerCase().includes(q));
  }

  function renderWall() {
    filters($("#wall-filters"), CATS.post || [], view.wallCat, (c) => {
      view.wallCat = c;
      renderWall();
    });
    const feed = $("#feed");
    feed.innerHTML = "";
    const list = C.post.filter(postMatches);
    if (!list.length) {
      feed.append(h("p", { class: "empty-note", text: C.post.length ? "No posts match your search." : "New announcements will appear here soon." }));
    }
    list.forEach((p, i) => feed.append(postCard(p, i)));
    renderSideOpps();
  }

  function postCard(p, i = 0) {
    const card = h("article", { class: "post" + (p.pinned ? " pinned" : ""), id: "post-" + p.id, style: `animation-delay:${Math.min(i, 6) * 60}ms` });
    card.append(
      h("header", { class: "post-head" },
        h("div", { class: "avatar", "aria-hidden": "true", text: initials(S.name) }),
        h("div", { class: "post-who" },
          h("strong", { text: S.name }),
          h("small", { text: `${fmtDate(new Date(p.createdAt))} · ${p.category}` })
        ),
        p.pinned ? h("span", { class: "pin-badge" }, icon("pin", 14), "Pinned") : null
      )
    );
    if (p.image) {
      const img = pic(media(p.image), p.category, "post-img", p.title);
      img.addEventListener("click", () => openPost(p));
      card.append(img);
    }
    card.append(
      h("div", { class: "post-body" },
        h("span", { class: "badge-cat", text: p.category }),
        h("h3", { class: "post-title", tabindex: "0", text: p.title, onclick: () => openPost(p), onkeydown: (e) => e.key === "Enter" && openPost(p) }),
        h("p", { class: "post-desc clamp", text: p.description }),
        metaRow([["place", p.location], ["date", p.eventDate && "Event: " + fmtDay(p.eventDate)], ["phone", p.contact]])
      ),
      postActions(p)
    );
    return card;
  }

  function postActions(p) {
    const likeBtn = h("button", { class: "act" + (liked.has(p.id) ? " liked" : ""), type: "button", "data-like": p.id, "aria-pressed": String(liked.has(p.id)), "aria-label": "Like" },
      icon("heart", 18), h("span", { text: String(p.likes || 0) }));
    likeBtn.addEventListener("click", () => toggleLike(p));
    return h("footer", { class: "post-foot" },
      likeBtn,
      h("button", { class: "act", type: "button", onclick: () => sharePost(p) }, icon("share", 17), "Share"),
      h("button", { class: "act", type: "button", onclick: () => copy(postUrl(p), "Link copied") }, icon("link", 17), "Copy link"),
      ctaButton(p, "post")
    );
  }

  function ctaButton(item, kind) {
    const label = item.ctaLabel || (kind === "opportunity" ? "Apply Now" : "Express Interest");
    if (kind === "opportunity" && oppStatus(item).key === "closed") {
      return h("button", { class: "btn btn-gold btn-sm", type: "button", disabled: true }, "Applications Closed");
    }
    if (item.link) return h("a", { class: "btn btn-gold btn-sm", href: item.link, target: "_blank", rel: "noopener" }, label);
    return h("button", { class: "btn btn-gold btn-sm", type: "button", onclick: () => openInterest(item, label) }, label);
  }

  async function toggleLike(p) {
    const on = !liked.has(p.id);
    on ? liked.add(p.id) : liked.delete(p.id);
    store.set("vc:liked", [...liked]);
    p.likes = Math.max(0, (p.likes || 0) + (on ? 1 : -1));
    paintLikes(p, on);
    try {
      const res = await api(`/api/posts/${p.id}/like`, { liked: on });
      p.likes = res.likes;
      paintLikes(p, on);
    } catch {}
  }

  // Every like button for this post (feed card + open post window)
  function paintLikes(p, on) {
    for (const b of $$(`[data-like="${p.id}"]`)) {
      b.classList.toggle("liked", on);
      b.setAttribute("aria-pressed", String(on));
      b.lastChild.textContent = p.likes;
    }
  }

  const postUrl = (p) => location.origin + location.pathname + "#post-" + p.id;

  async function sharePost(p) {
    const data = { title: p.title, text: p.description.slice(0, 140), url: postUrl(p) };
    if (navigator.share) {
      try {
        await navigator.share(data);
      } catch {}
    } else copy(data.url, "Link copied: share it anywhere");
  }

  async function copy(text, msg) {
    try {
      await navigator.clipboard.writeText(text);
      toast(msg);
    } catch {
      window.prompt("Copy this link:", text);
    }
  }

  function openPost(p) {
    const contact = p.contact || [S.email, S.whatsapp].filter(Boolean).join(" · ");
    const facts = h("div", { class: "facts" });
    for (const [label, val] of [["Category", p.category], ["Published", fmtDate(new Date(p.createdAt))], ["Event date", fmtDay(p.eventDate)], ["Location", p.location], ["Contact", contact]]) {
      if (val) facts.append(h("div", { class: "fact" }, h("small", { text: label }), h("span", { text: val })));
    }
    const actions = postActions(p);
    actions.classList.add("modal-actions");
    openModal(
      p.image ? pic(media(p.image), p.category, "modal-hero", p.title) : null,
      h("div", { class: "modal-content" },
        h("span", { class: "badge-cat", style: "align-self:flex-start", text: p.category }),
        h("h2", { id: "modal-title", text: p.title }),
        h("p", { class: "desc", text: p.description }),
        facts,
        actions
      ),
      "#post-" + p.id
    );
  }

  function renderSideOpps() {
    const ul = $("#side-opps");
    ul.innerHTML = "";
    const open = C.opportunity.filter((o) => oppStatus(o).key !== "closed").slice(0, 4);
    if (!open.length) ul.append(h("li", { class: "muted", text: "No open calls right now." }));
    for (const o of open) {
      const st = oppStatus(o);
      ul.append(h("li", {}, h("a", { href: "#opportunities", text: o.title }), h("small", { text: `${o.category} · ${st.label}` })));
    }
  }

  /* ================= Opportunities ================= */
  function renderOpps() {
    filters($("#opp-filters"), CATS.opportunity || [], view.oppCat, (c) => {
      view.oppCat = c;
      renderOpps();
    });
    const grid = $("#opp-grid");
    grid.innerHTML = "";
    const order = { open: 0, soon: 0, closed: 1 };
    const list = C.opportunity
      .filter((o) => view.oppCat === "All" || o.category === view.oppCat)
      .sort((a, b) => order[oppStatus(a).key] - order[oppStatus(b).key]);
    if (!list.length) {
      grid.append(h("p", { class: "empty-note", style: "grid-column:1/-1", text: "No opportunities in this category right now. Check back soon." }));
      return;
    }
    list.forEach((o, i) => {
      const st = oppStatus(o);
      grid.append(
        h("article", { class: "opp" + (st.key === "closed" ? " is-closed" : ""), style: `animation-delay:${Math.min(i, 8) * 60}ms` },
          h("div", { class: "opp-top" }, h("span", { class: "opp-cat", text: o.category }), h("span", { class: "status " + st.key, text: st.label })),
          h("h3", { text: o.title }),
          h("p", { text: o.description }),
          o.requirements ? h("div", { class: "req" }, h("strong", { text: "Eligibility" }), o.requirements) : null,
          metaRow([
            ["place", o.location],
            ["clock", o.deadline ? "Apply by " + fmtDay(o.deadline) : "No fixed deadline"],
            ["phone", o.contact],
          ]),
          ctaButton(o, "opportunity")
        )
      );
    });
  }

  /* ================= Gallery + lightbox ================= */
  const SAMPLE_GALLERY = [
    ["event-gallery-01.jpg", "Events", "4/5"], ["fashion-show.jpg", "Fashion", "1/1"], ["pageant.jpg", "Pageants", "3/4"],
    ["modelling.jpg", "Modelling", "4/3"], ["event-gallery-02.jpg", "Backstage", "4/5"], ["collaboration.jpg", "Brand Collaborations", "1/1"],
    ["event-gallery-03.jpg", "Events", "4/3"], ["brand-event.jpg", "Brand Collaborations", "3/4"], ["hero-event.jpg", "Events", "1/1"],
  ];

  function galleryItems() {
    if (C.gallery.length) {
      return C.gallery.map((g) => ({ src: media(g.image), category: g.category, caption: g.caption, real: true }));
    }
    // No photos uploaded yet: local placeholder files (or the designed placeholder if missing)
    return SAMPLE_GALLERY.map(([file, category, ratio]) => ({ src: LOCAL + file, category, caption: "", ratio }));
  }

  function renderGallery() {
    const items = galleryItems();
    filters($("#gallery-filters"), S.galleryCategories || [], view.galleryCat, (c) => {
      view.galleryCat = c;
      renderGallery();
    });
    const box = $("#masonry");
    box.innerHTML = "";
    const list = items.filter((g) => view.galleryCat === "All" || g.category === view.galleryCat);
    if (!list.length) box.append(h("p", { class: "empty-note", text: "No photos in this category yet." }));
    list.forEach((g, i) => {
      const ph = h("div", { class: "ph", "data-label": g.category });
      const ratios = ["4/5", "1/1", "3/4", "4/3"];
      if (g.real) {
        // Real photos keep their own shape; fall back to a fixed ratio if the file is gone
        const img = h("img", { src: g.src, alt: g.caption || g.category, loading: "lazy", decoding: "async", style: "position:static;height:auto" });
        img.addEventListener("error", () => {
          img.remove();
          ph.style.aspectRatio = ratios[i % 4];
        });
        ph.append(img);
      } else {
        ph.style.aspectRatio = g.ratio;
        const img = h("img", { src: g.src, alt: "", loading: "lazy" });
        img.addEventListener("error", () => img.remove());
        ph.append(img);
      }
      box.append(
        h("figure", { class: "tile", tabindex: "0", role: "button", "aria-label": "Open photo: " + (g.caption || g.category), style: `animation-delay:${Math.min(i, 9) * 50}ms`,
          onclick: () => openLightbox(list, i), onkeydown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), openLightbox(list, i)) },
          ph,
          h("figcaption", {}, h("small", { text: g.category }), g.caption || "")
        )
      );
    });
  }

  const lb = { el: $("#lightbox"), items: [], i: 0, lastFocus: null };
  function openLightbox(items, i) {
    lb.items = items;
    lb.i = i;
    lb.lastFocus = document.activeElement;
    lb.el.hidden = false;
    document.body.style.overflow = "hidden";
    showLb();
    $(".lb-close", lb.el).focus();
  }
  function showLb() {
    const g = lb.items[lb.i];
    const box = $("#lb-img");
    box.dataset.label = g.category || "";
    setPic(box, g.src);
    const cap = $("#lb-caption");
    cap.innerHTML = "";
    cap.append(h("strong", { text: g.category || "" }), g.caption ? " · " + g.caption : "", `  (${lb.i + 1} / ${lb.items.length})`);
    const many = lb.items.length > 1;
    $(".lb-prev", lb.el).hidden = !many;
    $(".lb-next", lb.el).hidden = !many;
  }
  const lbStep = (d) => {
    lb.i = (lb.i + d + lb.items.length) % lb.items.length;
    showLb();
  };
  function closeLightbox() {
    lb.el.hidden = true;
    if (!$("#modal").open) document.body.style.overflow = "";
    lb.lastFocus?.focus?.();
  }
  $(".lb-close", lb.el).addEventListener("click", closeLightbox);
  $(".lb-prev", lb.el).addEventListener("click", () => lbStep(-1));
  $(".lb-next", lb.el).addEventListener("click", () => lbStep(1));
  lb.el.addEventListener("click", (e) => e.target === lb.el && closeLightbox());
  document.addEventListener("keydown", (e) => {
    if (lb.el.hidden) return;
    if (e.key === "Escape") { e.stopPropagation(); closeLightbox(); }
    if (e.key === "ArrowLeft") lbStep(-1);
    if (e.key === "ArrowRight") lbStep(1);
  }, true);
  let touchX = null;
  lb.el.addEventListener("touchstart", (e) => (touchX = e.touches[0].clientX), { passive: true });
  lb.el.addEventListener("touchend", (e) => {
    if (touchX == null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50 && lb.items.length > 1) lbStep(dx < 0 ? 1 : -1);
    touchX = null;
  });

  /* ================= Modal ================= */
  const modal = $("#modal");
  let modalHash = null;
  function openModal(top, content, hash = null) {
    const body = $("#modal-body");
    body.innerHTML = "";
    if (top) body.append(top);
    body.append(content);
    body.scrollTop = 0;
    if (!modal.open) modal.showModal();
    document.body.style.overflow = "hidden";
    modalHash = hash;
    if (hash && location.hash !== hash) history.replaceState(null, "", hash);
    else if (!hash && location.hash.startsWith("#post-")) history.replaceState(null, "", location.pathname + location.search);
  }
  function closeModal() {
    if (modal.open) modal.close();
  }
  modal.addEventListener("close", () => {
    document.body.style.overflow = "";
    if (modalHash && location.hash === modalHash) history.replaceState(null, "", location.pathname + location.search);
    modalHash = null;
  });
  modal.addEventListener("click", (e) => e.target === modal && closeModal());
  $("[data-close-modal]").addEventListener("click", closeModal);

  /* ================= Forms ================= */
  async function api(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
    return data;
  }

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const PHONE_RE = /^[+\d][\d\s()-]{5,19}$/;

  // Browser-side checks (the server checks again)
  function checkForm(form) {
    for (const el of form.elements) el.removeAttribute?.("aria-invalid");
    const bad = (el, msg) => {
      el.setAttribute("aria-invalid", "true");
      el.focus();
      return msg;
    };
    for (const el of form.querySelectorAll("[required]")) {
      if (!el.value.trim()) return bad(el, `Please fill in ${el.closest(".field").querySelector("span").textContent.replace(" *", "").toLowerCase()}.`);
    }
    const email = form.elements.email;
    if (email && email.value.trim() && !EMAIL_RE.test(email.value.trim())) return bad(email, "Please enter a valid email address.");
    const phone = form.elements.phone;
    if (phone && phone.value.trim() && !PHONE_RE.test(phone.value.trim())) return bad(phone, "Please enter a valid phone number.");
    return null;
  }

  function wireForm(form, extra = () => ({}), onDone = null) {
    const msg = $(".form-msg", form);
    const btn = $("button[type=submit]", form);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      msg.className = "form-msg";
      const problem = checkForm(form);
      if (problem) {
        msg.textContent = problem;
        msg.classList.add("err");
        return;
      }
      const data = Object.fromEntries(new FormData(form).entries());
      btn.disabled = true;
      const label = btn.textContent;
      btn.textContent = "Sending…";
      try {
        await api("/api/enquiries", { ...data, ...extra() });
        form.reset();
        msg.textContent = "Thank you! Your message has been received. We'll be in touch soon.";
        msg.classList.add("ok");
        onDone?.();
      } catch (err) {
        msg.textContent = err.message;
        msg.classList.add("err");
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
    form.addEventListener("input", (e) => e.target.removeAttribute("aria-invalid"));
  }

  function openInterest(item, label) {
    const form = h("form", { class: "card-form", novalidate: true, style: "box-shadow:none;border:none;padding:0;background:none" },
      h("div", { class: "hp", "aria-hidden": "true" }, h("label", {}, "Website ", h("input", { name: "website", tabindex: "-1", autocomplete: "off" }))),
      h("div", { class: "grid-2" },
        h("label", { class: "field" }, h("span", { text: "Name *" }), h("input", { name: "name", required: true, maxlength: "80", autocomplete: "name" })),
        h("label", { class: "field" }, h("span", { text: "Phone" }), h("input", { name: "phone", type: "tel", maxlength: "20", autocomplete: "tel" }))
      ),
      h("label", { class: "field" }, h("span", { text: "Email *" }), h("input", { name: "email", type: "email", required: true, maxlength: "120", autocomplete: "email" })),
      h("label", { class: "field" }, h("span", { text: "Message (portfolio link, experience, city…)" }), h("textarea", { name: "message", rows: "4", maxlength: "2000" })),
      h("p", { class: "form-msg", role: "status" }),
      h("button", { class: "btn btn-gold btn-block", type: "submit" }, "Send")
    );
    wireForm(form, () => ({ kind: "interest", refId: item.id }), () => {
      $("button[type=submit]", form).classList.add("hidden");
    });
    openModal(null,
      h("div", { class: "modal-content" },
        h("p", { class: "kicker", text: label }),
        h("h2", { id: "modal-title", text: item.title }),
        h("p", { class: "muted", text: "Share your details and we'll get back to you." }),
        form
      )
    );
    setTimeout(() => form.elements.name.focus(), 50);
  }

  /* ================= Collaboration ================= */
  function renderCollab() {
    const ul = $("#partner-types");
    ul.innerHTML = "";
    (CATS.collab || []).forEach((c) => ul.append(h("li", { text: c })));
    const sel = $("#collab-type");
    sel.length = 1;
    (CATS.collab || []).forEach((c) => sel.append(h("option", { value: c, text: c })));
  }

  /* ================= Navigation ================= */
  const nav = $("#nav");
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 20);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const burger = $("#burger");
  const setMenu = (open) => {
    document.body.classList.toggle("menu-open", open);
    burger.setAttribute("aria-expanded", String(open));
    burger.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  };
  burger.addEventListener("click", () => setMenu(!document.body.classList.contains("menu-open")));
  $$("#nav-links a").forEach((a) => a.addEventListener("click", () => setMenu(false)));
  document.addEventListener("keydown", (e) => e.key === "Escape" && setMenu(false));

  // Highlight the section you're looking at
  const links = new Map($$("#nav-links a:not(.btn)").map((a) => [a.getAttribute("href").slice(1), a]));
  const spy = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const id = e.target.id === "opportunities" ? "wall" : e.target.id === "collaborate" ? "contact" : e.target.id;
        links.forEach((a, key) => a.classList.toggle("active", key === id));
      }
    },
    { rootMargin: "-45% 0px -50% 0px" }
  );
  $$("main section[id]").forEach((s) => spy.observe(s));

  // Fade sections in as they scroll into view
  const revealer = new IntersectionObserver(
    (entries) => entries.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), revealer.unobserve(e.target))),
    { rootMargin: "0px 0px -8% 0px" }
  );
  const watchReveal = () => $$(".reveal:not(.in)").forEach((el) => revealer.observe(el));

  $("#year").textContent = new Date().getFullYear();
  $$("[data-open-chat]").forEach((b) => b.addEventListener("click", () => window.MiniChat?.open()));

  /* ================= Deep links: /#post-<id> ================= */
  function openFromHash() {
    const m = location.hash.match(/^#post-([0-9a-f-]{36})$/);
    if (!m) return;
    const p = C.post.find((x) => x.id === m[1]);
    if (p) {
      document.getElementById("wall").scrollIntoView();
      openPost(p);
    }
  }
  window.addEventListener("hashchange", openFromHash);

  /* ================= Load ================= */
  wireForm($("#collab-form"));
  wireForm($("#contact-form"));
  $$("a[href='#collab-form']").forEach((a) =>
    a.addEventListener("click", () => setTimeout(() => $("#collab-form").elements.name.focus({ preventScroll: true }), 500))
  );

  async function load() {
    try {
      const res = await fetch("/api/site", { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error();
      const data = await res.json();
      S = data.settings;
      C = data.content;
      CATS = data.categories;
      if (data.admin) $("#new-post-btn").classList.remove("hidden");
    } catch {
      toast("Couldn't load the latest updates. Please refresh.");
    }
    applySettings();
    renderExperience();
    renderBrands();
    renderProjects();
    renderWall();
    renderOpps();
    renderGallery();
    renderCollab();
    watchReveal();
    openFromHash();
  }

  $("#wall-search").addEventListener("input", (e) => {
    view.wallQuery = e.target.value;
    renderWall();
  });

  watchReveal();
  load();
})();
