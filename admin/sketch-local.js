// Photo → black-and-white line drawing of the house, made by ChatGPT (OpenAI image model) through the
// `sketch-ai` server function, so the OpenAI key never reaches the phone. About 5–7¢ per drawing.
//   HPP_SKETCH.open(photos, opts)   photos: [{ label, load: () => Promise<Blob> }]  (can be empty)
//   HPP_SKETCH.printImage(url, blob?)   print one image filling the page (blob is fetched from url if needed)
//                                   opts.start: index of the photo to open with (optional)
// Demo mode (no config.js): makes a quick on-phone outline of the photo instead, marked "Demo".
(() => {
  const NO_KEY = "ChatGPT isn't connected yet. Add your OpenAI key in Supabase → Edge Functions → Secrets (name it OPENAI_API_KEY).";
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));
  const isDemo = () => { const c = window.HPP_CONFIG || {}; return !c.supabaseUrl || !c.supabaseAnonKey; };

  // ---- server call ----
  async function aiSketch(src, detail, extra, style) {
    const cfg = window.HPP_CONFIG || {};
    const A = window.HPP_ADMIN;
    const session = A && A.api && A.api.session ? await A.api.session().catch(() => null) : null;
    if (!session || !session.access_token) throw new Error("Please sign in again.");
    // send at most 1536px on the long side as a JPEG
    const s = Math.min(1, 1536 / Math.max(src.width, src.height));
    const small = canvas(Math.max(1, Math.round(src.width * s)), Math.max(1, Math.round(src.height * s)));
    const sx = small.getContext("2d"); sx.imageSmoothingQuality = "high"; sx.drawImage(src, 0, 0, small.width, small.height);
    const fd = new FormData();
    fd.append("image", await toBlob(small, "image/jpeg", 0.9), "house.jpg");
    fd.append("detail", detail); fd.append("style", style || "pencil"); fd.append("extra", extra); fd.append("aspect", String(src.width / src.height));
    if (navigator.onLine === false) throw new Error("You're offline. Connect to the internet and try again.");
    let res;
    try {
      res = await fetch(`${cfg.supabaseUrl}/functions/v1/sketch-ai`, {
        method: "POST", body: fd,
        headers: { Authorization: `Bearer ${session.access_token}`, apikey: cfg.supabaseAnonKey },
      });
    } catch { throw new Error("Couldn't reach the server. Check the connection and try again."); }
    const out = await res.json().catch(() => ({}));
    if (out.error === "no_key") { const e = new Error(NO_KEY); e.noKey = true; throw e; }
    if (!res.ok || !out.image) throw new Error(out.error || `Something went wrong (${res.status}). Please try again.`);
    const blob = await (await fetch(out.image)).blob();
    return { blob, demo: false };
  }

  // Demo: a quick outline of the photo (edge filter) so the tool can be tried without a server.
  async function demoSketch(src) {
    await new Promise((r) => setTimeout(r, 900));
    const s = Math.min(1, 1024 / Math.max(src.width, src.height)), w = Math.max(3, Math.round(src.width * s)), h = Math.max(3, Math.round(src.height * s));
    const c = canvas(w, h), x = c.getContext("2d"); x.drawImage(src, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h), p = d.data, g = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) g[i] = 0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2];
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
      const at = (a, b) => g[Math.min(h - 1, Math.max(0, b)) * w + Math.min(w - 1, Math.max(0, a))];
      const gx = at(xx + 1, y - 1) + 2 * at(xx + 1, y) + at(xx + 1, y + 1) - at(xx - 1, y - 1) - 2 * at(xx - 1, y) - at(xx - 1, y + 1);
      const gy = at(xx - 1, y + 1) + 2 * at(xx, y + 1) + at(xx + 1, y + 1) - at(xx - 1, y - 1) - 2 * at(xx, y - 1) - at(xx + 1, y - 1);
      const v = 255 - Math.min(255, Math.hypot(gx, gy) * 1.4), i = (y * w + xx) * 4;
      p[i] = p[i + 1] = p[i + 2] = v; p[i + 3] = 255;
    }
    x.putImageData(d, 0, 0);
    x.font = `600 ${Math.round(w / 18)}px sans-serif`; x.fillStyle = "rgba(168,116,42,.85)"; x.fillText("DEMO", Math.round(w / 40), Math.round(w / 14));
    return { blob: await toBlob(c, "image/png"), demo: true };
  }

  // Print just the sketch, filling the page (the rest of the app is hidden while printing).
  // Works in Safari / the iPhone home-screen app (opens the iOS print sheet) and desktop browsers.
  async function printImage(url, blob) {
    let layer = document.getElementById("hpp-print"), st = document.getElementById("hpp-print-css");
    if (!layer) { layer = document.createElement("div"); layer.id = "hpp-print"; document.body.appendChild(layer); }
    if (!st) { st = document.createElement("style"); st.id = "hpp-print-css"; document.head.appendChild(st); }
    const im = new Image(); im.alt = "House sketch"; im.src = url;
    layer.innerHTML = ""; layer.appendChild(im);
    try { await im.decode(); } catch {}
    const wide = im.naturalWidth > im.naturalHeight;
    st.textContent = `#hpp-print{display:none}
      @media print{@page{size:${wide ? "landscape" : "portrait"};margin:.35in}
        html,body{background:#fff!important;height:auto!important}
        body>*:not(#hpp-print){display:none!important}
        #hpp-print{display:flex!important;align-items:center;justify-content:center;width:100%;height:95vh}
        #hpp-print img{max-width:100%;max-height:95vh;object-fit:contain}}`;
    if (typeof window.print === "function") { window.print(); return; }
    // very old browsers without print: hand the image to the share sheet (it has Print)
    if (!blob) { try { const res = await fetch(url); if (!res.ok) return; blob = await res.blob(); } catch { return; } }
    const file = new File([blob], "House sketch.png", { type: "image/png" });
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: "House sketch" }); } catch {}
  }

  function open(photos = [], opts = {}) {
    photos = Array.isArray(photos) ? photos : [];
    const wrap = document.createElement("div");
    wrap.className = "sk";
    wrap.innerHTML = `
      <style>
        .sk{position:fixed;inset:0;z-index:2000;background:#F8F6F3;display:flex;flex-direction:column;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
        .sk-top{display:flex;align-items:center;justify-content:space-between;padding:10px 14px}
        .sk-top b{font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:600}
        .sk-x{border:0;background:none;font-size:15px;color:#7a6f68;padding:8px;min-width:60px;text-align:left}
        .sk-stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:0 14px;position:relative}
        .sk-stage canvas,.sk-stage img{max-width:100%;max-height:100%;border-radius:8px;box-shadow:0 2px 14px rgba(0,0,0,.08);touch-action:none;background:#fff;object-fit:contain}
        .sk-busy{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center;color:#5d544e;padding:24px;max-width:420px}
        .sk-busy small{color:#8b827b}
        .sk-spin{width:28px;height:28px;border-radius:50%;border:3px solid rgba(184,147,90,.25);border-top-color:#A8742A;animation:sk-spin .9s linear infinite}
        @keyframes sk-spin{to{transform:rotate(360deg)}}
        .sk-hint.sk-err{color:#9a3b2e;font-size:13px;padding:0 18px}
        .sk-pick{display:flex;gap:8px;overflow-x:auto;padding:0 14px 8px}
        .sk-pick button{flex:none;border:1px solid #d9d2cb;background:#fff;border-radius:99px;padding:7px 13px;font-size:13px;color:#3c3c3c}
        .sk-ctl{padding:8px 18px 2px;max-width:640px;width:100%;margin:0 auto;box-sizing:border-box}
        .sk-row{display:flex;align-items:center;gap:12px;margin:6px 0;font-size:13px;color:#5d544e}
        .sk-row > span{width:82px;flex:none}
        .sk-row input[type=text]{flex:1;min-width:0;border:1px solid #d9d2cb;border-radius:10px;padding:8px 10px;font-size:16px;background:#fff;color:#3c3c3c}
        .sk-seg{flex:1;display:flex;border:1px solid #d9d2cb;border-radius:10px;overflow:hidden}
        .sk-seg button{flex:1;border:0;background:#fff;padding:7px 0;font-size:13px;color:#5d544e}
        .sk-seg button[aria-pressed="true"]{background:#3c3c3c;color:#fff}
        .sk-hint{font-size:12px;color:#8b827b;text-align:center;margin:4px 0 6px}
        .sk-cost{font-size:11px;color:#9b928b;text-align:center;margin:2px 0 0}
        .sk-btns{display:flex;gap:10px;padding:6px 18px 12px;max-width:640px;width:100%;margin:0 auto;box-sizing:border-box}
        .sk-btns button{flex:1;border-radius:12px;padding:13px 8px;font-weight:600;font-size:14px;border:1px solid #d9d2cb;background:#fff;color:#3c3c3c}
        .sk-btns .go{background:linear-gradient(135deg,#C9A56D,#A8742A);color:#fff;border:0}
        .sk [hidden]{display:none!important}
      </style>
      <div class="sk-top"><button class="sk-x" data-x>Close</button><b>Make a sketch</b><span style="width:60px"></span></div>
      <div class="sk-pick" data-pick></div>
      <div class="sk-stage" data-stage><div class="sk-busy"><div>Choose a photo of the house</div><small>Pick one from this order, or from your phone.</small></div></div>
      <p class="sk-hint" data-crophint hidden>Drag the corners to frame just the house</p>
      <div class="sk-ctl" data-ctl hidden>
        <div class="sk-row"><span>Detail</span><div class="sk-seg" data-detail>
          <button type="button" data-d="low" aria-pressed="false">Low</button><button type="button" data-d="medium" aria-pressed="true">Medium</button><button type="button" data-d="high" aria-pressed="false">High</button></div></div>
        <label class="sk-row"><span>Extra</span><input type="text" data-extra maxlength="300" placeholder="Optional, e.g. skip the tree on the left" enterkeyhint="done"></label>
      </div>
      <div class="sk-btns" data-cropbtns hidden><button data-repick>Change photo</button><button class="go" data-run>Make sketch</button></div>
      <p class="sk-hint" data-savedmsg hidden></p>
      <div class="sk-btns" data-donebtns hidden><button class="go" data-print>🖨 Print</button></div>`;
    document.body.appendChild(wrap);
    const $ = (s) => wrap.querySelector(s), stage = $("[data-stage]");
    let img = null, crop = null, result = null, detail = "medium", busy = false;
    const style = "pencil";
    const show = (sel, on) => { $(sel).hidden = !on; };
    const busyMsg = (msg, sub) => { stage.innerHTML = `<div class="sk-busy"><span class="sk-spin"></span><div>${esc(msg)}</div><small>${esc(sub || "")}</small></div>`; };
    const close = () => { if (result && result.url) URL.revokeObjectURL(result.url); wrap.remove(); };
    wrap.addEventListener("click", (e) => { if (e.target.closest("[data-x]")) close(); });

    // --- choosing a photo ---
    const pick = $("[data-pick]");
    pick.innerHTML = photos.map((p, i) => `<button type="button" data-ph="${i}">${esc(p.label)}</button>`).join("") +
      `<button type="button" data-phone>📷 From phone…</button>`;
    async function useBlob(blob) {
      busyMsg("Opening photo…");
      const url = URL.createObjectURL(blob);
      try {
        const im = new Image(); im.src = url; await im.decode();
        const s = Math.min(1, 2000 / Math.max(im.naturalWidth, im.naturalHeight)); // keep it a sensible size for the phone
        img = canvas(Math.round(im.naturalWidth * s), Math.round(im.naturalHeight * s));
        img.getContext("2d").drawImage(im, 0, 0, img.width, img.height);
        crop = { x: 0, y: 0, w: img.width, h: img.height };
        showCrop();
      } catch { stage.innerHTML = `<div class="sk-busy"><div>That photo couldn't be opened.</div></div>`; }
      finally { URL.revokeObjectURL(url); }
    }
    async function usePhoto(i) {
      busyMsg("Loading photo…");
      try { await useBlob(await photos[i].load()); }
      catch { stage.innerHTML = `<div class="sk-busy"><div>Couldn't load that photo.</div></div>`; }
    }
    pick.addEventListener("click", (e) => {
      const b = e.target.closest("[data-ph]");
      if (b) { usePhoto(Number(b.dataset.ph)); return; }
      if (e.target.closest("[data-phone]")) {
        const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*";
        inp.onchange = () => { if (inp.files && inp.files[0]) useBlob(inp.files[0]); }; inp.click();
      }
    });

    // --- crop ---
    function showCrop() {
      const hint = $("[data-crophint]"); hint.textContent = "Drag the corners to frame just the house"; hint.classList.remove("sk-err");
      show("[data-pick]", false); show("[data-ctl]", true); show("[data-crophint]", true); show("[data-cropbtns]", true); show("[data-donebtns]", false);
      const cv = canvas(img.width, img.height), x = cv.getContext("2d"); stage.innerHTML = ""; stage.appendChild(cv);
      const H = Math.max(18, img.width / 28); // handle size in photo pixels
      const draw = () => {
        x.drawImage(img, 0, 0); x.fillStyle = "rgba(0,0,0,.45)";
        x.fillRect(0, 0, img.width, crop.y); x.fillRect(0, crop.y + crop.h, img.width, img.height - crop.y - crop.h);
        x.fillRect(0, crop.y, crop.x, crop.h); x.fillRect(crop.x + crop.w, crop.y, img.width - crop.x - crop.w, crop.h);
        x.strokeStyle = "#fff"; x.lineWidth = Math.max(2, img.width / 400); x.strokeRect(crop.x, crop.y, crop.w, crop.h);
        x.fillStyle = "#C9A56D";
        for (const [cx, cy] of [[crop.x, crop.y], [crop.x + crop.w, crop.y], [crop.x, crop.y + crop.h], [crop.x + crop.w, crop.y + crop.h]]) { x.beginPath(); x.arc(cx, cy, H / 2, 0, 7); x.fill(); }
      };
      draw();
      let drag = null;
      const at = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * img.width / r.width, y: (e.clientY - r.top) * img.height / r.height }; };
      cv.addEventListener("pointerdown", (e) => {
        cv.setPointerCapture(e.pointerId); const p = at(e), reach = H * 1.6;
        const near = (cx, cy) => Math.hypot(p.x - cx, p.y - cy) < reach;
        const c = crop;
        const mode = near(c.x, c.y) ? "tl" : near(c.x + c.w, c.y) ? "tr" : near(c.x, c.y + c.h) ? "bl" : near(c.x + c.w, c.y + c.h) ? "br" : "move";
        drag = { mode, p, c0: { ...c } };
      });
      cv.addEventListener("pointermove", (e) => {
        if (!drag) return; const p = at(e), dx = p.x - drag.p.x, dy = p.y - drag.p.y, c0 = drag.c0, min = img.width / 8;
        let { x: cx, y: cy, w: cw, h: ch } = c0;
        if (drag.mode === "move") { cx = Math.min(img.width - cw, Math.max(0, c0.x + dx)); cy = Math.min(img.height - ch, Math.max(0, c0.y + dy)); }
        else {
          let x1 = c0.x, y1 = c0.y, x2 = c0.x + c0.w, y2 = c0.y + c0.h;
          if (drag.mode.includes("l")) x1 = Math.min(x2 - min, Math.max(0, x1 + dx)); else x2 = Math.max(x1 + min, Math.min(img.width, x2 + dx));
          if (drag.mode.includes("t")) y1 = Math.min(y2 - min, Math.max(0, y1 + dy)); else y2 = Math.max(y1 + min, Math.min(img.height, y2 + dy));
          cx = x1; cy = y1; cw = x2 - x1; ch = y2 - y1;
        }
        crop = { x: cx, y: cy, w: cw, h: ch }; draw();
      });
      const up = () => { drag = null; }; cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
    }

    // --- sketch ---
    function showResult() {
      stage.innerHTML = "";
      const im = new Image(); im.alt = result.demo ? "Demo sketch" : "House sketch"; if (result.demo) im.dataset.demo = "1"; im.src = result.url; stage.appendChild(im);
    }
    async function run() {
      if (!img || busy) return; busy = true;
      show("[data-crophint]", false); show("[data-cropbtns]", false); show("[data-donebtns]", false);
      const src = canvas(Math.max(1, Math.round(crop.w)), Math.max(1, Math.round(crop.h)));
      src.getContext("2d").drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, src.width, src.height);
      const extra = $("[data-extra]").value.trim();
      busyMsg("Drawing… ~20–40 s", isDemo() ? "Demo mode" : "ChatGPT is drawing your house. Keep this screen open.");
      try {
        const r = isDemo() ? await demoSketch(src) : await aiSketch(src, detail, extra, style);
        if (result && result.url) URL.revokeObjectURL(result.url);
        result = { ...r, url: URL.createObjectURL(r.blob) };
        showResult(); show("[data-donebtns]", true);
        // keep a copy with the order's photos
        if (opts && typeof opts.onResult === "function") {
          const m = $("[data-savedmsg]"); m.textContent = "Saving to this order…"; m.classList.remove("sk-err"); show("[data-savedmsg]", true);
          Promise.resolve(opts.onResult(r.blob)).then(() => { m.textContent = "✓ Saved to this order's photos"; })
            .catch(() => { m.textContent = "Couldn't save it to the order. Print it now, or try again later."; m.classList.add("sk-err"); });
        }
      } catch (err) {
        console.warn("sketch:", err && err.message);
        showCrop(); // back to the photo, with the reason shown under it
        const h = $("[data-crophint]"); h.textContent = (err && err.message) || "Something went wrong. Please try again."; h.classList.add("sk-err");
      } finally { busy = false; }
    }
    $("[data-run]").addEventListener("click", run);
    $("[data-repick]").addEventListener("click", () => { img = null; show("[data-ctl]", false); show("[data-crophint]", false); show("[data-cropbtns]", false); show("[data-donebtns]", false); show("[data-pick]", true); stage.innerHTML = `<div class="sk-busy"><div>Choose a photo of the house</div></div>`; });
    $("[data-extra]").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });
    $("[data-detail]").addEventListener("click", (e) => {
      const b = e.target.closest("[data-d]"); if (!b || busy) return; detail = b.dataset.d;
      wrap.querySelectorAll("[data-d]").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
    });
    $("[data-print]").addEventListener("click", () => { if (result) printImage(result.url, result.blob); });

    const start = Number.isInteger(opts && opts.start) ? opts.start : photos.length === 1 ? 0 : -1;
    if (start >= 0 && start < photos.length) usePhoto(start);
  }

  window.HPP_SKETCH = { open, printImage };
})();
