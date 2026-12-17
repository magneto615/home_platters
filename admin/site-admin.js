// Website tab: edit products, add-ons, gallery photos and general settings.
// Changes are saved to the database and appear on the public site right away.
(() => {
  "use strict";
  const A = window.HPP_ADMIN;
  if (!A) return;
  const { api, esc, toast, money, $ } = A;

  const T = { product: "site_products", addon: "site_addons", gallery: "site_gallery" };
  // must match DEFAULT_REVIEW_BODY in supabase/functions/gmail/index.ts
  const REVIEW_DEFAULT = `Hi {first_name},

I hope you're enjoying your {platter}! It was a joy to paint.

If you have a minute, would you leave a short review? It helps other people find a handmade gift like yours, and it means a lot to a small business.

Thank you so much,
Eleni`;
  const SHIP = [["8", 'Small box (9")'], ["11", 'Medium box (11")'], ["15", 'Large box (14"–15")']];
  let data = null;          // { site_products, site_addons, site_gallery, settings }
  let pendingImage = null;  // { blob, previewUrl } chosen in an edit form, uploaded on Save

  // ---------- styles ----------
  const css = document.createElement("style");
  css.textContent = `
    .site-note { color: var(--muted); font-size: 13px; margin: 6px 2px 4px; }
    .site-note a { color: var(--ink); }
    .srow { display: flex; align-items: center; gap: 10px; padding: 12px 0; border-bottom: 1px solid var(--line); min-height: 56px; }
    .srow:last-child { border-bottom: 0; }
    .srow-main { flex: 1; min-width: 0; cursor: pointer; }
    .srow-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .srow-sub { color: var(--muted); font-size: 13px; }
    .srow-sub .so { color: #B42318; font-weight: 600; }
    .srow-sub .hid { color: var(--muted); font-style: italic; }
    .mini { border: 1px solid var(--line); background: #fff; width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; cursor: pointer; flex: none; }
    .mini:disabled { opacity: .3; }
    .mini svg { width: 16px; height: 16px; stroke: var(--ink); fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .add-row { display: block; width: 100%; border: 0; background: none; padding: 14px 0; text-align: left; color: var(--gold);
      font-weight: 600; cursor: pointer; font-size: 14px; }
    .switch { position: relative; display: inline-flex; align-items: center; gap: 8px; cursor: pointer; flex: none; font-size: 12px; color: var(--muted); }
    .switch input { position: absolute; opacity: 0; width: 0; height: 0; }
    .switch .track { width: 46px; height: 28px; border-radius: 14px; background: var(--beige); position: relative; transition: background .15s; flex: none; }
    .switch .track::after { content: ""; position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 11px; background: #fff;
      box-shadow: 0 1px 3px rgba(0,0,0,.2); transition: transform .15s; }
    .switch input:checked + .track { background: #B42318; }
    .switch.green input:checked + .track { background: var(--st-delivered); }
    .switch input:checked + .track::after { transform: translateX(18px); }
    .switch input:focus-visible + .track { outline: 2px solid var(--gold); outline-offset: 2px; }
    .ggrid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; padding: 12px 0; }
    .gcard { background: var(--cream); border-radius: 12px; overflow: hidden; border: 1px solid var(--line); }
    .gcard img { width: 100%; aspect-ratio: 1; object-fit: cover; display: block; cursor: pointer; background: var(--beige); }
    .gcard.hidden-item img { opacity: .35; }
    .gcard-body { padding: 8px 10px; }
    .gcard-title { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .gcard-actions { display: flex; gap: 6px; justify-content: flex-end; margin-top: 6px; }
    .img-edit { padding: 12px 0; border-bottom: 1px solid var(--line); }
    .img-edit img { width: 100%; max-height: 320px; object-fit: contain; background: var(--beige); border-radius: 10px; display: block; }
    .img-edit .btn-lite { margin-top: 10px; }
    .btn-lite { display: block; width: 100%; border: 1px solid var(--line); background: #fff; border-radius: 12px; padding: 12px; font-weight: 600;
      font-size: 13px; letter-spacing: .06em; text-transform: uppercase; cursor: pointer; text-align: center; }
    .toggle-row { display: flex; justify-content: space-between; align-items: center; padding: 12px 0; border-bottom: 1px solid var(--line); }
    .toggle-row:last-child { border-bottom: 0; }
    .toggle-row .lbl { font-size: 15px; }
    .toggle-row .hint { display: block; color: var(--muted); font-size: 12px; }
    .danger { color: #B42318 !important; }
    .stage-box { margin-top: 10px; }
    @keyframes hpp-spin { to { transform: rotate(360deg); } }
    .spinner { width: 22px; height: 22px; border-radius: 50%; border: 2.5px solid rgba(184,147,90,.25); border-top-color: var(--gold);
      animation: hpp-spin .8s linear infinite; flex: none; display: inline-block; }
    .btn .spinner, .btn-stage .spinner { width: 15px; height: 15px; border-width: 2px; border-color: rgba(255,255,255,.35); border-top-color: #fff;
      vertical-align: -3px; margin-right: 8px; }
    .img-loading { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px;
      aspect-ratio: 4/3; max-height: 320px; width: 100%; border-radius: 10px; background: var(--beige); color: var(--ink2); font-size: 14px; font-weight: 500; }
    .img-loading .spinner { width: 34px; height: 34px; border-width: 3px; }
    .btn-stage { display: block; width: 100%; border: 0; border-radius: 12px; padding: 13px; font-weight: 600; font-size: 13px;
      letter-spacing: .06em; text-transform: uppercase; cursor: pointer; color: #fff; background: linear-gradient(135deg, #B8935A, #8C6A3E); }
    .btn-stage:disabled { opacity: .7; }
    .stage-hint { color: var(--muted); font-size: 12px; margin: 8px 2px 0; }
    .stage-compare { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
    .stage-opt { border: 2px solid var(--line); border-radius: 12px; padding: 4px; background: #fff; cursor: pointer; text-align: center; font-size: 12px; font-weight: 600; color: var(--muted); }
    .stage-opt img { width: 100%; aspect-ratio: 2/3; object-fit: cover; border-radius: 8px; display: block; margin-bottom: 4px; background: var(--beige); }
    .stage-opt[aria-pressed="true"] { border-color: var(--gold); color: var(--ink); }
    .stage-actions { display: flex; gap: 8px; margin-top: 8px; }
    .stage-actions .btn-lite { flex: 1; margin: 0; }
    .form-actions { margin-top: 18px; }
  `;
  document.head.appendChild(css);

  // ---------- helpers ----------
  const icon = {
    up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  };
  const view = () => $("view");
  const byId = (table, id) => data[table].find((r) => String(r.id) === String(id));
  const isOwnImage = (u) => /\/storage\/v1\/object\/public\/site-images\//.test(u || "");
  const imgSrc = (u) => (/^https:\/\//i.test(u || "") || /^(\/|blob:)/.test(u || "") ? u : "");
  const switchHtml = (attrs, checked, label, cls = "") =>
    `<label class="switch ${cls}">${label ? `<span>${esc(label)}</span>` : ""}<input type="checkbox" ${attrs} ${checked ? "checked" : ""}><span class="track"></span></label>`;
  const parsePrice = (v) => {
    v = String(v || "").replace(/[$,\s]/g, "");
    if (!v) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error("Price should be a number, like 150");
    return n;
  };

  async function loadData(force) {
    if (data && !force) return data;
    const [p, a, g, s] = await Promise.all(["site_products", "site_addons", "site_gallery", "site_settings"].map((t) => api.siteList(t)));
    data = { site_products: p, site_addons: a, site_gallery: g, settings: s[0] || { id: 1 } };
    return data;
  }

  async function save(table, row, msg) {
    const saved = await api.siteSave(table, row);
    if (table === "site_settings") data.settings = saved;
    else {
      const i = data[table].findIndex((r) => r.id === saved.id);
      if (i >= 0) data[table][i] = saved; else data[table].push(saved);
      data[table].sort((x, y) => (x.sort ?? 0) - (y.sort ?? 0));
    }
    if (msg) toast(msg);
    return saved;
  }

  async function move(table, id, dir) {
    const list = data[table].slice();
    const i = list.findIndex((r) => String(r.id) === String(id));
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    const changes = [];
    list.forEach((r, k) => { const s = (k + 1) * 10; if (r.sort !== s) { r.sort = s; changes.push({ id: r.id, sort: s }); } });
    data[table] = list;
    renderOverview();
    try { await Promise.all(changes.map((c) => api.siteSave(table, c))); toast("Order updated"); }
    catch (e) { console.error(e); toast("Couldn't save the new order"); await loadData(true); renderOverview(); }
  }

  // Resize to max 1600px and convert to JPEG so the website stays fast.
  async function prepareImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const max = 1600;
      const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * s);
      c.height = Math.round(img.naturalHeight * s);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.84));
      if (!blob) throw new Error("convert failed");
      return blob;
    } finally { URL.revokeObjectURL(url); }
  }

  // Spinner in the photo area while a picked photo is opened and resized
  let imgWasVisible = false;
  function setImgLoading(on, text) {
    const box = $("img-loading"), img = $("img-preview"), pick = document.querySelector("[data-pick-image]");
    if (!box) return;
    if (text) $("img-loading-text").textContent = text;
    if (on && box.classList.contains("hidden")) imgWasVisible = img && img.style.display !== "none";
    box.classList.toggle("hidden", !on);
    if (img) img.style.display = on ? "none" : (imgWasVisible || img.dataset.ready ? "" : img.style.display);
    if (pick) pick.disabled = on;
  }
  function pickImage(onPicked) {
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*";
    let done = false, fallback = null;
    // When the photo picker closes, show the spinner right away: iPhone can take a few
    // seconds to hand over the photo, before it reaches us.
    const onReturn = () => {
      window.removeEventListener("focus", onReturn); document.removeEventListener("visibilitychange", onVis);
      setTimeout(() => {
        if (done) return;
        setImgLoading(true, "Opening photo…");
        fallback = setTimeout(() => { if (!done) setImgLoading(false); }, 20000);
      }, 250);
    };
    const onVis = () => { if (!document.hidden) onReturn(); };
    window.addEventListener("focus", onReturn); document.addEventListener("visibilitychange", onVis);
    input.addEventListener("cancel", () => { done = true; clearTimeout(fallback); setImgLoading(false); });
    input.onchange = async () => {
      done = true; clearTimeout(fallback);
      const f = input.files && input.files[0];
      if (!f) { setImgLoading(false); return; }
      setImgLoading(true, "Preparing photo…");
      try {
        const blob = await prepareImage(f);
        if (pendingImage) URL.revokeObjectURL(pendingImage.previewUrl);
        pendingImage = { blob, previewUrl: URL.createObjectURL(blob) };
        const img = $("img-preview"); if (img) img.dataset.ready = "1";
        await new Promise((res) => { const im = new Image(); im.onload = im.onerror = res; im.src = pendingImage.previewUrl; });
        setImgLoading(false);
        onPicked(pendingImage.previewUrl);
      } catch (e) {
        console.error(e); setImgLoading(false);
        toast("That photo couldn't be opened. Try a JPG or PNG.");
      }
    };
    input.click();
  }

  // ---------- staging (free, on the phone: see stage-local.js) ----------
  let stage = null; // { original: {blob,url}, staged: {blob,url} | null, pick: "original"|"staged", busy }

  function renderStageBox() {
    const box = $("stage-box"); if (!box || !stage) return;
    box.classList.remove("hidden");
    if (!stage.staged) {
      box.innerHTML = `<button type="button" class="btn-stage" data-stage-run>✨ Place on linen background</button>
        <p class="stage-hint">Cuts the plate out of this photo and places it on the beige linen &amp; eucalyptus background. Free, done on this phone.</p>`;
      return;
    }
    box.innerHTML = `
      <div class="stage-compare">
        <button type="button" class="stage-opt" data-stage-pick="original" aria-pressed="${stage.pick === "original"}"><img src="${stage.original.url}" alt="">Original</button>
        <button type="button" class="stage-opt" data-stage-pick="staged" aria-pressed="${stage.pick === "staged"}"><img src="${stage.staged.url}" alt="">On linen</button>
      </div>
      <p class="stage-hint">Tap a photo to choose which one to save.</p>
      <div class="stage-actions"><button type="button" class="btn-lite" data-stage-run>Adjust again</button></div>`;
  }
  function choose(which) {
    stage.pick = which;
    const c = stage[which];
    pendingImage = { blob: c.blob, previewUrl: c.url };
    const img = $("img-preview"); img.src = c.url; img.style.display = "";
    renderStageBox();
  }
  async function runStaging() {
    if (!stage || stage.busy || !window.HPP_STAGE) return;
    stage.busy = true;
    try {
      const blob = await window.HPP_STAGE.open(stage.original.blob, {
        defaults: data.settings && data.settings.stage_defaults,
        onSave: async (vals) => { await save("site_settings", { id: data.settings.id || 1, stage_defaults: vals }); },
      });
      if (!blob) return;
      if (stage.staged) URL.revokeObjectURL(stage.staged.url);
      stage.staged = { blob, url: URL.createObjectURL(blob) };
      choose("staged");
      toast("Placed on linen. Compare and choose");
    } catch (e) {
      console.error(e); toast("That didn't work. Try again.");
    } finally { stage.busy = false; }
  }

  async function uploadPending() {
    if (!pendingImage) return null;
    const url = await api.uploadSiteImage(pendingImage.blob);
    URL.revokeObjectURL(pendingImage.previewUrl);
    pendingImage = null;
    return url;
  }

  // ---------- overview ----------
  function renderOverview() {
    const p = data.site_products, a = data.site_addons, g = data.site_gallery, s = data.settings;
    const status = (r) => [
      r.sold_out ? '<span class="so">Sold out</span>' : "",
      r.visible === false ? '<span class="hid">Hidden</span>' : "",
      r.visible !== false && r.show_card === false ? '<span class="hid">No card · order form only</span>' : "",
    ].filter(Boolean).join(" · ");
    const row = (kind, r, i, list, sub) => `
      <div class="srow">
        <div class="srow-main" data-edit="${kind}" data-id="${esc(r.id)}">
          <div class="srow-name">${esc(r.name || "Untitled")}</div>
          <div class="srow-sub">${[sub, status(r)].filter(Boolean).join(" · ")}</div>
        </div>
        ${switchHtml(`data-soldout="${kind}" data-id="${esc(r.id)}" aria-label="Sold out"`, r.sold_out, "Sold out")}
        <button class="mini" data-move="${kind}" data-id="${esc(r.id)}" data-dir="-1" aria-label="Move up" ${i === 0 ? "disabled" : ""}>${icon.up}</button>
        <button class="mini" data-move="${kind}" data-id="${esc(r.id)}" data-dir="1" aria-label="Move down" ${i === list.length - 1 ? "disabled" : ""}>${icon.down}</button>
      </div>`;

    view().innerHTML = `
      <p class="site-note">Changes show on <a href="/" target="_blank" rel="noopener">homepaintedplatters.com</a> as soon as you save.</p>

      <div class="section">
        <div class="srow"><div class="srow-main" data-edit="settings">
          <div class="srow-name">Announcement, lead time &amp; main photo</div>
          <div class="srow-sub">${s.banner_text ? "Banner: " + esc(s.banner_text) : "No banner"} · ${esc(s.lead_time || "")}</div>
        </div></div>
      </div>

      <div class="section-title">Products &amp; prices</div>
      <div class="section">
        ${p.map((r, i) => row("product", r, i, p, esc(money(r.price) + (r.price_suffix || "")))).join("")}
        <button class="add-row" data-new="product">+ Add product</button>
      </div>

      <div class="section-title">Stands &amp; add-ons</div>
      <div class="section">
        ${a.map((r, i) => row("addon", r, i, a, esc(money(r.price)))).join("")}
        <button class="add-row" data-new="addon">+ Add item</button>
      </div>

      <div class="section-title">Gallery photos (${g.filter((x) => x.visible !== false).length} showing)</div>
      <div class="section">
        <div class="ggrid">
          ${g.map((r, i) => `
            <div class="gcard ${r.visible === false ? "hidden-item" : ""}">
              <img src="${esc(imgSrc(r.image_url))}" alt="" loading="lazy" data-edit="gallery" data-id="${esc(r.id)}">
              <div class="gcard-body">
                <div class="gcard-title">${esc(r.title || r.caption || "No title")}${r.visible === false ? " (hidden)" : ""}</div>
                <div class="gcard-actions">
                  <button class="mini" data-move="gallery" data-id="${esc(r.id)}" data-dir="-1" aria-label="Move earlier" ${i === 0 ? "disabled" : ""}>${icon.up}</button>
                  <button class="mini" data-move="gallery" data-id="${esc(r.id)}" data-dir="1" aria-label="Move later" ${i === g.length - 1 ? "disabled" : ""}>${icon.down}</button>
                </div>
              </div>
            </div>`).join("")}
        </div>
        <button class="add-row" data-new="gallery">+ Add photo</button>
      </div>`;
  }

  // ---------- settings (its own tab) ----------
  // the Settings menu: a page of its own on phones, the left-hand menu on wide screens
  // (sel = the page open beside it, which is highlighted)
  function settingsMenu(s, sel) {
    const item = (attr, page, name, sub) => `
        <div class="srow"><div class="srow-main${sel && page === sel ? " sel" : ""}" ${attr}${sel && page === sel ? ' aria-current="page"' : ""}>
          <div class="srow-name">${name}</div>
          <div class="srow-sub">${sub}</div>
        </div></div>`;
    return `
      <div class="section-title">Business</div>
      <div class="section">
        ${item("data-card-payments", "", "Card payments", "Stripe connection for invoices paid by card")}
        ${item('data-goto="#/stats"', "#/stats", "Stats", "Visitors, where they came from, and tracked links")}
        ${item('data-goto="#/profit"', "#/profit", "Profit", "What each order earns after blanks, supplies, shipping, fees and overhead")}
        ${item('data-goto="#/site/email"', "#/site/email", "Email &amp; auto-reply", `${s.auto_reply_enabled ? "Auto-reply on" : "Auto-reply off"} · Gmail connection for order emails`)}
      </div>

      <div class="section-title">Account</div>
      <div class="section">
        ${item('data-goto="#/site/team"', "#/site/team", "Team", "Who can sign in to this app · invite or remove people")}
        ${item('data-goto="#/site/password"', "#/site/password", "Change my password", "For the account you're signed in with")}
        <div class="srow" id="push-setting"></div>
      </div>`;
  }
  const deskSettings = () => document.body.classList.contains("set-split");
  function renderSettings() {
    if (deskSettings()) {
      // wide screens: the menu is already on the left, so this side asks to pick one
      view().innerHTML = `<div class="pick-order"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>
        <h2>Choose a setting</h2><div>Pick one from the menu to open it here.</div></div>`;
      return;
    }
    view().innerHTML = settingsMenu(data.settings);
    if (window.HPP_PUSH) window.HPP_PUSH.fillRow($("push-setting"));
  }
  // wide screens: draw the Settings menu in the left pane, with the open page highlighted
  let menuFor = "";
  async function renderMenu(hash) {
    const box = $("set-menu"); if (!box) return;
    const sel = hash === "#/profit/costs" ? "#/profit" : hash;
    try { await loadData(); } catch (e) { console.error(e); if (!data) { box.innerHTML = `<div class="empty"><div>Couldn't load. Tap refresh.</div></div>`; return; } }
    if (!deskSettings() || location.hash !== hash) return;
    // only redraw when something changed, so the notifications row doesn't flicker
    const key = sel + "|" + !!data.settings.auto_reply_enabled;
    if (menuFor === key && box.firstChild) {
      const ps = $("push-setting"); if (ps && !ps.firstChild && window.HPP_PUSH) window.HPP_PUSH.fillRow(ps);
      return;
    }
    menuFor = key;
    box.innerHTML = settingsMenu(data.settings, sel);
    if (window.HPP_PUSH) window.HPP_PUSH.fillRow($("push-setting"));
  }
  $("set-menu")?.addEventListener("click", (e) => {
    const t = e.target;
    if (t.closest("[data-card-payments]")) { if (window.HPP_MONEY) window.HPP_MONEY.openSetup(); return; }
    const go = t.closest("[data-goto]"); if (go) location.hash = go.dataset.goto;
  });

  // ---------- edit forms ----------
  function field(label, name, value, opts = {}) {
    const v = esc(value ?? "");
    const ph = opts.placeholder ? ` placeholder="${esc(opts.placeholder)}"` : "";
    const hint = opts.hint ? ` <em style="font-style:normal">· ${esc(opts.hint)}</em>` : "";
    const input = opts.textarea
      ? `<textarea class="input" name="${name}"${ph}>${v}</textarea>`
      : `<input class="input" name="${name}" value="${v}"${ph}${opts.inputmode ? ` inputmode="${opts.inputmode}"` : ""}>`;
    return `<label class="field"><span>${esc(label)}${hint}</span>${input}</label>`;
  }
  const toggle = (label, hint, name, checked, cls) =>
    `<div class="toggle-row"><span class="lbl">${esc(label)}${hint ? `<span class="hint">${esc(hint)}</span>` : ""}</span>${switchHtml(`name="${name}"`, checked, "", cls)}</div>`;
  const imageBlock = (url, label, staging) => `
    <div class="img-edit">
      <div class="img-loading hidden" id="img-loading" role="status"><span class="spinner"></span><span id="img-loading-text">Preparing photo…</span></div>
      <img id="img-preview" src="${esc(imgSrc(url))}" alt="" ${url ? "" : 'style="display:none"'}>
      <button type="button" class="btn-lite" data-pick-image>${esc(label)}</button>
      ${staging ? `<div class="stage-box hidden" id="stage-box"></div>` : ""}
    </div>`;

  // Gallery title: pick one of the products, or "Other…" to type something custom
  function titlePicker(current) {
    const names = data.site_products.map((p) => p.name);
    const other = !!current && !names.includes(current);
    return `
      <label class="field"><span>Title (large text)</span>
        <select class="input" name="title_pick" data-title-pick>
          <option value="" ${!current ? "selected" : ""}>Choose a product…</option>
          ${names.map((n) => `<option value="${esc(n)}" ${current === n ? "selected" : ""}>${esc(n)}</option>`).join("")}
          <option value="__other" ${other ? "selected" : ""}>Other…</option>
        </select></label>
      <label class="field ${other ? "" : "hidden"}" id="title-other-wrap"><span>Custom title</span>
        <input class="input" name="title_other" value="${other ? esc(current) : ""}" placeholder="Type a title"></label>`;
  }

  function renderForm(kind, id) {
    pendingImage = null;
    stage = null;
    const isNew = id === "new";
    const table = T[kind];
    const r = kind === "settings" ? data.settings : isNew ? {} : byId(table, id);
    if (!r) { view().innerHTML = `<div class="empty"><h2>Not found</h2></div>`; return; }

    let body = "";
    if (kind === "product") {
      body = `
        <div class="section">
          ${field("Name", "name", r.name, { placeholder: 'e.g. 15" x 11" Oval', hint: "also what customers pick in the order form" })}
          ${field("Price", "price", r.price, { placeholder: "$0", inputmode: "decimal" })}
          ${toggle('Show "+" after the price', "For prices that can go up, like $150+", "price_plus", r.price_suffix === "+", "green")}
          ${field("Short line (gold text)", "tagline", r.tagline, { placeholder: "e.g. Oval · Rectangle · Wavy", hint: "optional" })}
          ${field("Description", "description", r.description, { textarea: true })}
          <label class="field"><span>Shipping box (for the shipping estimator)</span>
            <select class="input" name="shipping_size">${SHIP.map(([v, l]) => `<option value="${v}" ${String(r.shipping_size || "15") === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
        </div>
        <div class="section">
          ${toggle("Sold out", "Still shown on the website, but customers can't pick it in the order form", "sold_out", r.sold_out)}
          ${toggle("Show pricing card", "If off, there's no card in the Pricing section, but customers can still pick it in the order form", "show_card", r.show_card !== false, "green")}
          ${toggle("Show on website", "If off, it's hidden everywhere: no card and not in the order form", "visible", r.visible !== false, "green")}
        </div>`;
    } else if (kind === "addon") {
      body = `
        <div class="section">
          ${field("Name", "name", r.name, { placeholder: "e.g. Small Plate Stand" })}
          ${field("Price", "price", r.price, { placeholder: "$0", inputmode: "decimal" })}
        </div>
        <div class="section">
          ${toggle("Sold out", "", "sold_out", r.sold_out)}
          ${toggle("Show on website", "", "visible", r.visible !== false, "green")}
        </div>`;
    } else if (kind === "gallery") {
      body = `
        <div class="section">
          ${imageBlock(r.image_url, r.image_url ? "Change photo" : "Choose photo", true)}
          ${titlePicker(r.title)}
          ${field("Caption (small text)", "caption", r.caption, { placeholder: "e.g. Coastal Ranch Home" })}
          ${field("Photo description", "alt", r.alt, { textarea: true, hint: "helps Google & screen readers", placeholder: "e.g. Colonial home painted on an oval platter" })}
        </div>
        <div class="section">${toggle("Show on website", "", "visible", r.visible !== false, "green")}</div>`;
    } else {
      body = `
        <div class="section">
          ${field("Announcement banner", "banner_text", r.banner_text, { textarea: true, hint: "leave empty for none", placeholder: "e.g. Order by Dec 1 for Christmas delivery!" })}
          ${field("How long each piece takes", "lead_time", r.lead_time, { placeholder: "2-3 weeks" })}
        </div>
        <div class="section-title">Main photo (top of the website)</div>
        <div class="section">${imageBlock(r.hero_image_url, "Change main photo")}</div>`;
    }

    const titles = { product: "Product", addon: "Stand / add-on", gallery: "Gallery photo", settings: "Announcement &amp; main photo" };
    view().innerHTML = `
      <form class="detail" id="site-form" data-kind="${kind}" data-id="${esc(isNew ? "" : r.id)}" autocomplete="off">
        <h2>${isNew ? "New " + titles[kind].toLowerCase() : (kind === "settings" ? titles.settings : esc(r.name || r.title || titles[kind]))}</h2>
        ${body}
        <div class="form-actions"><button class="btn" type="submit">Save</button></div>
        ${!isNew && kind !== "settings" ? `<button type="button" class="link-btn danger" data-delete>Delete</button>` : ""}
      </form>`;
    (window.HPP_SCROLL_TOP || (() => window.scrollTo(0, 0)))();
  }

  async function submitForm(form) {
    const kind = form.dataset.kind, id = form.dataset.id;
    const f = Object.fromEntries(new FormData(form));
    const checked = (n) => !!form.querySelector(`[name="${n}"]`)?.checked;
    const btn = form.querySelector('button[type="submit"]');
    let row;
    try {
      if (kind === "product") {
        if (!f.name.trim()) throw new Error("Please enter a name");
        row = {
          name: f.name.trim(), price: parsePrice(f.price), price_suffix: checked("price_plus") ? "+" : "",
          tagline: f.tagline.trim() || null, description: f.description.trim() || null,
          options: [],   // the order form uses the product name
          shipping_size: f.shipping_size, sold_out: checked("sold_out"), visible: checked("visible"), show_card: checked("show_card"),
        };
      } else if (kind === "addon") {
        if (!f.name.trim()) throw new Error("Please enter a name");
        row = { name: f.name.trim(), price: parsePrice(f.price), sold_out: checked("sold_out"), visible: checked("visible") };
      } else if (kind === "gallery") {
        if (!id && !pendingImage) throw new Error("Please choose a photo");
        const title = f.title_pick === "__other" ? (f.title_other || "").trim() || null : f.title_pick || null;
        row = { title, caption: f.caption.trim() || null, alt: f.alt.trim() || null, visible: checked("visible") };
      } else {
        row = { id: 1, banner_text: f.banner_text.trim() || null, lead_time: f.lead_time.trim() || "2-3 weeks" };
      }
    } catch (e) { toast(e.message); return; }

    btn.disabled = true; btn.innerHTML = `<span class="spinner"></span>${pendingImage ? "Uploading photo…" : "Saving…"}`;
    try {
      const table = kind === "settings" ? "site_settings" : T[kind];
      const old = kind === "settings" ? data.settings : id ? byId(table, id) : null;
      const imgKey = kind === "gallery" ? "image_url" : kind === "settings" ? "hero_image_url" : null;
      if (imgKey && pendingImage) row[imgKey] = await uploadPending();
      if (id && kind !== "settings") row.id = old.id;
      if (!id) row.sort = (Math.max(0, ...data[table].map((r) => r.sort || 0)) + 10);
      await save(table, row, "Saved. Live on the website");
      if (imgKey && row[imgKey] && old && old[imgKey] !== row[imgKey] && isOwnImage(old[imgKey])) {
        api.deleteSiteImage(old[imgKey]).catch(() => {});
      }
      location.hash = "#/site";
    } catch (e) {
      console.error(e); toast("Couldn't save. Check your connection and try again.");
      btn.disabled = false; btn.textContent = "Save";
    }
  }

  async function deleteItem(form) {
    const kind = form.dataset.kind, id = form.dataset.id, table = T[kind];
    const r = byId(table, id);
    const what = kind === "gallery" ? "this photo" : `"${r.name}"`;
    if (!confirm(`Delete ${what} from the website? This can't be undone.\n\nTip: switch off "Show on website" instead to hide it for now.`)) return;
    try {
      await api.siteDelete(table, r.id);
      data[table] = data[table].filter((x) => x.id !== r.id);
      if (kind === "gallery" && isOwnImage(r.image_url)) api.deleteSiteImage(r.image_url).catch(() => {});
      toast("Deleted");
      location.hash = "#/site";
    } catch (e) { console.error(e); toast("Couldn't delete. Try again."); }
  }

  // ---------- team ----------
  const shortDate = (iso) => iso ? new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";
  async function renderTeam() {
    view().innerHTML = `<div class="empty"><div>Loading…</div></div>`;
    let res;
    try { res = await api.manageUsers({ action: "list" }); }
    catch (e) { view().innerHTML = `<div class="empty"><h2>Couldn't load</h2><div>${esc(e.message)}</div></div>`; return; }
    if (location.hash !== "#/site/team") return;
    view().innerHTML = `
      <div class="detail">
        <h2>Team</h2>
        <p class="site-note">Everyone here can see all orders and edit the website.</p>
        <div class="section">
          ${res.users.map((u) => `
            <div class="srow">
              <div class="srow-main" style="cursor:default">
                <div class="srow-name">${esc(u.email)}${u.id === res.me ? " (you)" : ""}</div>
                <div class="srow-sub">${u.pending ? "Invited " + esc(shortDate(u.invited_at)) + " · hasn't signed in yet" : "Last signed in " + esc(shortDate(u.last_sign_in_at))}</div>
              </div>
              ${u.pending ? `<button class="btn-lite" style="width:auto;padding:8px 10px" data-resend="${esc(u.email)}">Resend</button>` : ""}
              ${u.id !== res.me ? `<button class="mini" data-remove-user="${esc(u.id)}" data-email="${esc(u.email)}" aria-label="Remove ${esc(u.email)}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>` : ""}
            </div>`).join("")}
        </div>
        <div class="section-title">Invite someone</div>
        <form id="invite-form" autocomplete="off">
          <div class="section"><label class="field"><span>Email address</span><input class="input" name="email" type="email" required placeholder="name@example.com"></label></div>
          <button class="btn" type="submit">Send invite</button>
        </form>
        <p class="site-note">They'll get an email from Supabase Auth to choose a password (check spam). The link expires after 24 hours.</p>
      </div>`;
    (window.HPP_SCROLL_TOP || (() => window.scrollTo(0, 0)))();
  }

  async function invite(email, btn) {
    if (btn) { btn.disabled = true; btn.textContent = "Sending…"; }
    try { await api.manageUsers({ action: "invite", email }); toast("Invite sent to " + email); renderTeam(); }
    catch (e) { toast(e.message); if (btn) { btn.disabled = false; btn.textContent = btn.dataset.resend ? "Resend" : "Send invite"; } }
  }

  // ---------- change password ----------
  function renderPassword() {
    view().innerHTML = `
      <form class="detail" id="password-form" autocomplete="on">
        <h2>Change my password</h2>
        <div class="section">
          <label class="field"><span>New password (8+ characters)</span><input class="input" name="pw1" type="password" minlength="8" autocomplete="new-password" required></label>
          <label class="field"><span>Type it again</span><input class="input" name="pw2" type="password" minlength="8" autocomplete="new-password" required></label>
        </div>
        <div class="form-actions"><button class="btn" type="submit">Save password</button></div>
      </form>`;
    (window.HPP_SCROLL_TOP || (() => window.scrollTo(0, 0)))();
  }

  // ---------- email (Gmail) & auto-reply ----------
  function driveBackupLine(st) {
    const intro = "Every night at 1 AM, each order's details, photos, sketches, invoice PDFs and shipping labels are copied to a folder per order in " + esc(st.email || "order@") + "'s Google Drive. Emails stay in Gmail.";
    const d = st.drive_backup;
    if (!st.connected || !d) return intro;
    if (d.running) return intro + "<br>Backing up now…";
    if (!d.last_at) return intro + (d.error ? `<br><span class="so">${esc(d.error)}</span>` : "<br>Not run yet.");
    const when = new Date(d.last_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const sm = d.summary || {};
    const parts = [`Last backup ${esc(when)}`, `${Number(sm.files_total || 0)} files from ${Number(sm.orders || 0)} orders`];
    if (sm.remaining) parts.push("more to copy on the next run");
    return intro + "<br>" + parts.join(" · ") + (d.error ? `<br><span class="so">${esc(d.error)}</span>` : "");
  }

  async function renderEmail() {
    view().innerHTML = `<div class="empty"><div>Loading…</div></div>`;
    let st;
    try { st = await api.gmail({ action: "status" }); } catch (e) { st = { error: e.message }; }
    if (location.hash !== "#/site/email") return;
    const s = data.settings;
    const ago = st.last_sync_at ? new Date(st.last_sync_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
    const conn = st.error ? `<div class="srow-sub">${esc(st.error)}</div>`
      : !st.configured ? `<div class="srow-sub">Google sign-in isn't set up yet. Ask your developer to finish the Google setup.</div>`
      : st.connected ? `<div class="srow-name">Connected: ${esc(st.email)}</div><div class="srow-sub">${st.last_error ? `<span class="so">${esc(st.last_error)}</span>` : `Checking for new emails every few minutes${ago ? " · last checked " + esc(ago) : ""}`}</div>`
      : `<div class="srow-name">Not connected</div><div class="srow-sub">Connect order@homepaintedplatters.com to see and reply to emails inside each order.</div>`;
    view().innerHTML = `
      <form class="detail" id="email-form" autocomplete="off">
        <h2>Email &amp; auto-reply</h2>
        <div class="section-title">Gmail</div>
        <div class="section">
          <div class="srow"><div class="srow-main" style="cursor:default">${conn}</div></div>
          ${st.configured ? `<div class="srow">${st.connected
            ? `<button type="button" class="btn-lite" data-gmail-connect>Reconnect</button><button type="button" class="btn-lite danger" data-gmail-disconnect>Disconnect</button>`
            : `<button type="button" class="btn" data-gmail-connect>Connect Gmail</button>`}</div>` : ""}
        </div>

        <div class="section-title">Backups</div>
        <div class="section">
          <div class="srow"><div class="srow-main" style="cursor:default">
            <div class="srow-name">Weekly backup email</div>
            <div class="srow-sub">Every Monday morning, all orders and website content are emailed to ${esc(st.email || "order@")} as a spreadsheet and a full backup file.</div>
          </div></div>
          ${st.connected ? `<div class="srow"><button type="button" class="btn-lite" data-backup-now>Email a backup now</button></div>` : ""}
          <div class="srow"><div class="srow-main" style="cursor:default">
            <div class="srow-name">Order files in Google Drive</div>
            <div class="srow-sub">${driveBackupLine(st)}</div>
          </div></div>
          ${st.connected ? `<div class="srow">
            <button type="button" class="btn-lite" data-drive-backup-now${st.drive_backup && st.drive_backup.running ? " disabled" : ""}>${st.drive_backup && st.drive_backup.running ? "Backing up…" : "Back up now"}</button>
            ${st.drive_backup && st.drive_backup.folder_url ? `<a class="btn-lite" href="${esc(st.drive_backup.folder_url)}" target="_blank" rel="noopener">Open folder</a>` : ""}
          </div>` : ""}
          <div class="srow"><div class="srow-main" style="cursor:default">
            <div class="srow-name">Google Sheet copy</div>
            <div class="srow-sub">${st.sheet_url ? "Every new inquiry is also added as a row." : "Keeps a copy of every inquiry in a Google Sheet in " + esc(st.email || "order@") + "'s Google Drive."}</div>
          </div></div>
          ${st.connected ? `<div class="srow">${st.sheet_url
            ? `<a class="btn-lite" href="${esc(st.sheet_url)}" target="_blank" rel="noopener">Open the sheet</a>`
            : `<button type="button" class="btn-lite" data-sheet-setup>Create the sheet</button>`}</div>` : ""}
        </div>

        <div class="section-title">"New order inquiry" alert emails</div>
        <div class="section">
          ${toggle("Email an alert for each new inquiry", st.connected ? "Sent from " + (st.email || "order@") + " with the details and a link to the order. Replying answers the customer." : "Connect Gmail first", "alert_enabled", s.alert_enabled !== false, "green")}
          ${field("Send alerts to", "alert_emails", s.alert_emails, { placeholder: "order@homepaintedplatters.com", hint: "separate several with commas" })}
        </div>

        <div class="section-title">Automatic "inquiry received" email</div>
        <div class="section">
          ${toggle("Send automatically", st.connected ? "Emails each new website inquiry right away, from " + (st.email || "order@") : "Connect Gmail first", "auto_reply_enabled", !!s.auto_reply_enabled, "green")}
          ${field("From name", "email_from_name", s.email_from_name, { placeholder: "Home Painted Platters" })}
          ${field("Subject", "auto_reply_subject", s.auto_reply_subject)}
          ${field("Message", "auto_reply_body", s.auto_reply_body, { textarea: true })}
        </div>
        <p class="site-note">You can use <b>{first_name}</b>, <b>{name}</b> and <b>{platter}</b>; they're filled in for each customer. Customer replies land in that order's Emails.</p>

        <div class="section-title">Review request email</div>
        <div class="section">
          ${field("Google review link", "review_link", s.review_link, { placeholder: "https://g.page/r/…/review", hint: "from your Google Business Profile" })}
          ${field("Subject", "review_subject", s.review_subject || "How do you like your platter?")}
          ${field("Message", "review_body", s.review_body || REVIEW_DEFAULT, { textarea: true })}
        </div>
        <p class="site-note">Sent from an order with one tap once it's marked <b>Delivered</b>, with a gold "Leave a review" button. Same {first_name} / {platter} fill-ins.</p>
        <div class="form-actions"><button class="btn" type="submit">Save</button></div>
        ${st.connected ? `<button type="button" class="link-btn" data-autoreply-test>Send me a test (to ${esc(st.email)})</button>` : ""}
      </form>`;
    const ta = view().querySelector('[name="auto_reply_body"]'); if (ta) ta.style.minHeight = "220px";
    const rb = view().querySelector('[name="review_body"]'); if (rb) rb.style.minHeight = "200px";
    (window.HPP_SCROLL_TOP || (() => window.scrollTo(0, 0)))();
  }

  // ---------- routing ----------
  async function render(hash) {
    if (!data) view().innerHTML = `<div class="empty"><div>Loading…</div></div>`;
    try { await loadData(); } catch (e) {
      console.error(e);
      view().innerHTML = `<div class="empty"><h2>Couldn't load</h2><div>Check your connection, then tap refresh.</div></div>`;
      return;
    }
    if (location.hash !== hash) return; // navigated away while loading
    const m = hash.match(/^#\/site\/(product|addon|gallery)\/(.+)$/);
    if (m) renderForm(m[1], decodeURIComponent(m[2]));
    else if (hash === "#/site/settings") renderForm("settings", "1");
    else if (hash === "#/site/team") renderTeam();
    else if (hash === "#/site/password") renderPassword();
    else if (hash === "#/site/email") renderEmail();
    else if (hash === "#/site/more") renderSettings();
    else renderOverview();
  }

  // ---------- events (delegated on the shared view) ----------
  const inSite = () => location.hash.startsWith("#/site");
  view().addEventListener("click", async (e) => {
    if (!inSite()) return;
    const t = e.target;
    if (t.closest("[data-team]")) { location.hash = "#/site/team"; return; }
    const go = t.closest("[data-goto]"); if (go) { location.hash = go.dataset.goto; return; }
    if (t.closest("[data-card-payments]")) { if (window.HPP_MONEY) window.HPP_MONEY.openSetup(); return; }
    if (t.closest("[data-gmail-connect]")) {
      try { const r = await api.gmail({ action: "connect_url" }); location.href = r.url; }
      catch (err) { toast(err.message); }
      return;
    }
    if (t.closest("[data-gmail-disconnect]")) {
      if (!confirm("Disconnect Gmail? Emails will stop showing in orders and the auto-reply will stop until you reconnect.")) return;
      try { await api.gmail({ action: "disconnect" }); toast("Gmail disconnected"); renderEmail(); } catch (err) { toast(err.message); }
      return;
    }
    if (t.closest("[data-backup-now]")) {
      const b = t.closest("button"); b.disabled = true; b.textContent = "Sending…";
      try { const r = await api.gmail({ action: "backup_now" }); toast(`Backup emailed to ${r.to}`); }
      catch (err) { toast(err.message); } finally { b.disabled = false; b.textContent = "Email a backup now"; }
      return;
    }
    if (t.closest("[data-drive-backup-now]")) {
      const b = t.closest("button"); b.disabled = true; b.textContent = "Backing up…";
      try { await api.gmail({ action: "drive_backup_now" }); toast("Backup started. New files will appear in Drive over the next few minutes."); }
      catch (err) { toast(err.message); b.disabled = false; b.textContent = "Back up now"; }
      return;
    }
    if (t.closest("[data-sheet-setup]")) {
      const b = t.closest("button"); b.disabled = true; b.textContent = "Creating…";
      try { await api.gmail({ action: "sheet_setup" }); toast("Sheet created with all your orders"); renderEmail(); }
      catch (err) { toast(err.message); b.disabled = false; b.textContent = "Create the sheet"; }
      return;
    }
    if (t.closest("[data-autoreply-test]")) {
      const f = $("email-form"); const b = t.closest("button"); b.disabled = true;
      try { const r = await api.gmail({ action: "test_autoreply", subject: f.auto_reply_subject.value, body: f.auto_reply_body.value }); toast("Test sent to " + r.to); }
      catch (err) { toast(err.message); } finally { b.disabled = false; }
      return;
    }
    if (t.closest("[data-password]")) { location.hash = "#/site/password"; return; }
    const rs = t.closest("[data-resend]");
    if (rs) { invite(rs.dataset.resend, rs); return; }
    const rm = t.closest("[data-remove-user]");
    if (rm) {
      if (!confirm(`Remove ${rm.dataset.email}? They won't be able to sign in anymore.`)) return;
      try { await api.manageUsers({ action: "remove", id: rm.dataset.removeUser }); toast("Removed"); renderTeam(); }
      catch (err) { toast(err.message); }
      return;
    }
    const edit = t.closest("[data-edit]");
    if (edit) { location.hash = edit.dataset.edit === "settings" ? "#/site/settings" : `#/site/${edit.dataset.edit}/${encodeURIComponent(edit.dataset.id)}`; return; }
    const add = t.closest("[data-new]");
    if (add) { location.hash = `#/site/${add.dataset.new}/new`; return; }
    const mv = t.closest("[data-move]");
    if (mv) { move(T[mv.dataset.move], mv.dataset.id, Number(mv.dataset.dir)); return; }
    if (t.closest("[data-pick-image]")) {
      pickImage((url) => {
        const img = $("img-preview"); img.src = url; img.style.display = "";
        if ($("stage-box")) { stage = { original: { blob: pendingImage.blob, url }, staged: null, pick: "original", busy: false }; renderStageBox(); }
      });
      return;
    }
    if (t.closest("[data-stage-run]")) { runStaging(); return; }
    const sp = t.closest("[data-stage-pick]");
    if (sp) { choose(sp.dataset.stagePick); return; }
    if (t.closest("[data-delete]")) { deleteItem(t.closest("form")); }
  });
  view().addEventListener("change", async (e) => {
    if (!inSite()) return;
    const tp = e.target.closest("[data-title-pick]");
    if (tp) {
      const wrap = $("title-other-wrap"), isOther = tp.value === "__other";
      wrap.classList.toggle("hidden", !isOther);
      if (isOther) wrap.querySelector("input").focus();
      return;
    }
    const so = e.target.closest("[data-soldout]");
    if (!so) return;
    const table = T[so.dataset.soldout];
    const r = byId(table, so.dataset.id);
    try {
      await save(table, { id: r.id, sold_out: so.checked }, so.checked ? `${r.name} marked sold out` : `${r.name} available again`);
      renderOverview();
    } catch (err) { console.error(err); so.checked = !so.checked; toast("Couldn't save. Try again."); }
  });
  view().addEventListener("submit", async (e) => {
    if (!inSite()) return;
    if (e.target.id === "email-form") {
      e.preventDefault();
      const f = e.target, btn = f.querySelector('button[type="submit"]');
      const on = !!f.querySelector('[name="auto_reply_enabled"]')?.checked;
      if (!f.auto_reply_subject.value.trim() || !f.auto_reply_body.value.trim()) { toast("Subject and message can't be empty"); return; }
      const rl = f.review_link.value.trim();
      if (rl && !/^https:\/\/\S+$/.test(rl)) { toast("The review link should start with https://"); return; }
      btn.disabled = true;
      try {
        const alerts = f.alert_emails.value.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
        const bad = alerts.find((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
        if (bad) { toast(`"${bad}" doesn't look like an email address`); btn.disabled = false; return; }
        await save("site_settings", { id: 1, auto_reply_enabled: on, email_from_name: f.email_from_name.value.trim() || "Home Painted Platters",
          alert_enabled: !!f.querySelector('[name="alert_enabled"]')?.checked, alert_emails: alerts.join(", ") || "order@homepaintedplatters.com",
          auto_reply_subject: f.auto_reply_subject.value.trim(), auto_reply_body: f.auto_reply_body.value.replace(/\s+$/, ""),
          review_link: f.review_link.value.trim() || null, review_subject: f.review_subject.value.trim() || null,
          review_body: (f.review_body.value.replace(/\s+$/, "") === REVIEW_DEFAULT ? "" : f.review_body.value.replace(/\s+$/, "")) || null }, on ? "Saved. Auto-reply is on" : "Saved");
        location.hash = "#/site/more";
      } catch (err) { toast("Couldn't save. Try again."); btn.disabled = false; }
      return;
    }
    if (e.target.id === "password-form") {
      e.preventDefault();
      const f = e.target;
      if (f.pw1.value !== f.pw2.value) { toast("The passwords don't match"); return; }
      const btn = f.querySelector("button"); btn.disabled = true;
      try { await api.setPassword(f.pw1.value); toast("Password changed"); location.hash = "#/site/more"; }
      catch (err) { toast(err?.message || "Couldn't change the password"); btn.disabled = false; }
      return;
    }
    if (e.target.id === "invite-form") {
      e.preventDefault();
      invite(e.target.email.value.trim(), e.target.querySelector("button"));
      return;
    }
    if (e.target.id !== "site-form") return;
    e.preventDefault(); submitForm(e.target);
  });
  $("refresh").addEventListener("click", () => { if (inSite()) { data = null; render(location.hash); } });

  // Tapping the Edit Website tab always reloads products, photos and settings from the database
  function reset() { data = null; menuFor = ""; }
  window.HPP_SITE = { render, reset, renderMenu };
  if (inSite()) A.rerender();
  else if (deskSettings()) renderMenu(location.hash);
})();
