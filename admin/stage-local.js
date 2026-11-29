// Free photo staging, done entirely on the phone:
//   1. a background-removal model (ISNet, Apache-2.0) cuts the plate out of the photo
//   2. the plate is placed on the brand linen background with a soft shadow
//   3. Eleni drags / pinches it into place and matches brightness & warmth
// Nothing is sent to any service. The model (~45 MB) downloads once and is kept on the phone.
//
//   const blob = await window.HPP_STAGE.open(photoBlob);   // null if cancelled
(() => {
  const VENDOR = "/admin/vendor/";
  const MODEL_URL = VENDOR + "isnet-q8.onnx";
  const MODEL_CACHE = "hpp-models-v1";
  const BG_URL = "https://hjqsqwgjycryprpvxedo.supabase.co/storage/v1/object/public/site-images/staging/background.jpg";
  const OUT_W = 1024, OUT_H = 1536, S = 1024; // output size, model input size

  let ortReady = null, session = null;

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("load " + src));
      document.head.appendChild(s);
    });
  }
  async function modelBytes(onProgress) {
    let cache = null;
    try { cache = await caches.open(MODEL_CACHE); const hit = await cache.match(MODEL_URL); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch {}
    const res = await fetch(MODEL_URL, { cache: "no-cache" });
    if (!res.ok || !res.body) throw new Error("Couldn't download the cut-out tool.");
    const total = Number(res.headers.get("content-length")) || 46e6;
    const reader = res.body.getReader(); const parts = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress && onProgress(Math.min(0.99, got / total)); }
    const bytes = new Uint8Array(got); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
    try { if (cache) await cache.put(MODEL_URL, new Response(bytes, { headers: { "content-type": "application/octet-stream" } })); } catch {}
    return bytes;
  }
  async function getSession(onProgress) {
    if (session) return session;
    if (!ortReady) ortReady = loadScript(VENDOR + "ort.wasm.min.js");
    await ortReady;
    window.ort.env.wasm.wasmPaths = VENDOR; window.ort.env.wasm.numThreads = 1;
    const bytes = await modelBytes(onProgress);
    session = await window.ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
    return session;
  }
  const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = () => rej(new Error("image")); i.src = src; });
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

  // Returns a canvas holding just the plate (transparent around it), cropped tight.
  async function cutOut(img, onStep) {
    const sess = await getSession((p) => onStep(`Downloading the cut-out tool… ${Math.round(p * 100)}%`, "Only the first time. It's kept on this phone after."));
    onStep("Cutting out the plate…", "About 10–30 seconds.");
    await new Promise((r) => setTimeout(r, 50));
    const W = img.naturalWidth, H = img.naturalHeight;
    const c = canvas(S, S), x = c.getContext("2d"); x.drawImage(img, 0, 0, S, S);
    const d = x.getImageData(0, 0, S, S).data, f = new Float32Array(3 * S * S);
    for (let i = 0, n = S * S; i < n; i++) { f[i] = d[i * 4] / 255 - 0.5; f[i + n] = d[i * 4 + 1] / 255 - 0.5; f[i + 2 * n] = d[i * 4 + 2] / 255 - 0.5; }
    const out = await sess.run({ input_image: new window.ort.Tensor("float32", f, [1, 3, S, S]) });
    const m = out.output_image.data; let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < m.length; i++) { if (m[i] < lo) lo = m[i]; if (m[i] > hi) hi = m[i]; }
    const a = new Uint8ClampedArray(S * S);
    for (let i = 0; i < a.length; i++) a[i] = ((m[i] - lo) / (hi - lo || 1)) * 255;
    // Fill holes: light painted areas inside the plate can come out see-through.
    // Anything not connected to the photo's edge through background is part of the plate.
    const bg = new Uint8Array(S * S), q = new Int32Array(S * S); let qh = 0, qt = 0;
    const push = (i) => { if (!bg[i] && a[i] < 128) { bg[i] = 1; q[qt++] = i; } };
    for (let i = 0; i < S; i++) { push(i); push((S - 1) * S + i); push(i * S); push(i * S + S - 1); }
    while (qh < qt) { const i = q[qh++], y = (i / S) | 0, xx = i - y * S; if (xx > 0) push(i - 1); if (xx < S - 1) push(i + 1); if (y > 0) push(i - S); if (y < S - 1) push(i + S); }
    // keep the soft outer edge: only pixels at least 3px away from the background become solid
    const near = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) {
      if (!bg[y * S + xx]) continue;
      for (let dy = -3; dy <= 3; dy++) { const yy = y + dy; if (yy < 0 || yy >= S) continue;
        for (let dx = -3; dx <= 3; dx++) { const x2 = xx + dx; if (x2 >= 0 && x2 < S) near[yy * S + x2] = 1; } }
    }
    for (let i = 0; i < a.length; i++) if (!bg[i] && !near[i]) a[i] = 255;
    // mask -> photo size, then keep only the plate
    const mc = canvas(S, S), mx = mc.getContext("2d"), md = mx.createImageData(S, S);
    for (let i = 0; i < a.length; i++) md.data[i * 4 + 3] = a[i];
    mx.putImageData(md, 0, 0);
    const cut = canvas(W, H), cx = cut.getContext("2d");
    cx.drawImage(mc, 0, 0, W, H); cx.globalCompositeOperation = "source-in"; cx.drawImage(img, 0, 0);
    // crop to the plate
    let x0 = S, y0 = S, x1 = -1, y1 = -1;
    for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) if (a[y * S + xx] > 40) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) throw new Error("Couldn't find the plate in this photo. Try one with the plate filling more of the frame.");
    const sx = W / S, sy = H / S, pad = 2;
    const bx = Math.max(0, Math.floor(x0 * sx) - pad), by = Math.max(0, Math.floor(y0 * sy) - pad);
    const bw = Math.min(W, Math.ceil((x1 + 1) * sx) + pad) - bx, bh = Math.min(H, Math.ceil((y1 + 1) * sy) + pad) - by;
    const crop = canvas(bw, bh); crop.getContext("2d").drawImage(cut, bx, by, bw, bh, 0, 0, bw, bh);
    return crop;
  }

  // Brightness / warmth applied to the plate only.
  function adjusted(src, bright, warm) {
    const c = canvas(src.width, src.height), x = c.getContext("2d"); x.drawImage(src, 0, 0);
    if (!bright && !warm) return c;
    const id = x.getImageData(0, 0, c.width, c.height), p = id.data;
    const b = 1 + bright / 100, rw = 1 + warm / 250, bw = 1 - warm / 250;
    for (let i = 0; i < p.length; i += 4) { if (!p[i + 3]) continue; p[i] = p[i] * b * rw; p[i + 1] = p[i + 1] * b; p[i + 2] = p[i + 2] * b * bw; }
    x.putImageData(id, 0, 0); return c;
  }
  // Cheap soft blur that works on every iPhone: shrink then enlarge.
  function softShadow(plate, w, h, blurPx) {
    const k = Math.max(4, blurPx), sw = Math.max(1, Math.round(w / k)), sh = Math.max(1, Math.round(h / k));
    const small = canvas(sw + 4, sh + 4), sx = small.getContext("2d");
    sx.drawImage(plate, 2, 2, sw, sh); sx.globalCompositeOperation = "source-in"; sx.fillStyle = "#3a2c22"; sx.fillRect(0, 0, small.width, small.height);
    return small;
  }

  function open(blob) {
    return new Promise(async (resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "stg";
      wrap.innerHTML = `
        <style>
          .stg{position:fixed;inset:0;z-index:2000;background:#F8F6F3;display:flex;flex-direction:column;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
          .stg-top{display:flex;align-items:center;justify-content:space-between;padding:10px 14px}
          .stg-top b{font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:500}
          .stg-x{border:0;background:none;font-size:15px;color:#7a6f68;padding:8px}
          .stg-stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:0 14px}
          .stg-stage canvas{max-width:100%;max-height:100%;border-radius:12px;touch-action:none;box-shadow:0 2px 14px rgba(0,0,0,.08);background:#eee}
          .stg-busy{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center;color:#5d544e;padding:24px}
          .stg-busy .spinner{width:28px;height:28px;border-width:3px}
          .stg-busy small{color:#8b827b}
          .stg-ctl{padding:10px 18px 6px}
          .stg-row{display:flex;align-items:center;gap:12px;margin:6px 0;font-size:13px;color:#5d544e}
          .stg-row span{width:82px}
          .stg-row input{flex:1;accent-color:#A8742A}
          .stg-hint{font-size:12px;color:#8b827b;text-align:center;margin:2px 0 6px}
          .stg-btns{display:flex;gap:10px;padding:6px 18px 12px}
          .stg-btns button{flex:1;border-radius:12px;padding:13px;font-weight:600;font-size:14px;border:1px solid #d9d2cb;background:#fff;color:#3c3c3c}
          .stg-btns .go{background:linear-gradient(135deg,#C9A56D,#A8742A);color:#fff;border:0}
        </style>
        <div class="stg-top"><button class="stg-x" data-x>Cancel</button><b>Place on linen</b><span style="width:52px"></span></div>
        <div class="stg-stage"><div class="stg-busy"><span class="spinner"></span><div data-msg>Getting ready…</div><small data-sub></small></div></div>
        <div class="stg-ctl" hidden>
          <p class="stg-hint">Drag to move · pinch to resize</p>
          <label class="stg-row"><span>Size</span><input type="range" min="30" max="100" value="74" data-size></label>
          <label class="stg-row"><span>Brightness</span><input type="range" min="-30" max="40" value="0" data-bright></label>
          <label class="stg-row"><span>Warmth</span><input type="range" min="-40" max="40" value="0" data-warm></label>
        </div>
        <div class="stg-btns" hidden><button data-x>Cancel</button><button class="go" data-use>Use this photo</button></div>`;
      document.body.appendChild(wrap);
      const $ = (s) => wrap.querySelector(s);
      let finished = false;
      const finish = (v) => { if (finished) return; finished = true; wrap.remove(); resolve(v); };
      wrap.addEventListener("click", (e) => { if (e.target.closest("[data-x]")) finish(null); });
      const step = (msg, sub) => { $("[data-msg]").textContent = msg; $("[data-sub]").textContent = sub || ""; };

      const url = URL.createObjectURL(blob);
      let plate, bgImg;
      try {
        const [img, b] = await Promise.all([loadImg(url), loadImg(BG_URL)]);
        bgImg = b;
        plate = await cutOut(img, step);
      } catch (e) {
        console.error(e);
        step(e.message && !/^load |^image$/.test(e.message) ? e.message : "Something went wrong. Check the connection and try again.", "");
        wrap.querySelector(".spinner")?.remove();
        $(".stg-btns").hidden = false; $("[data-use]").hidden = true;
        return;
      } finally { URL.revokeObjectURL(url); }
      if (finished) return;

      // ---- editor ----
      const cv = canvas(OUT_W, OUT_H), ctx = cv.getContext("2d");
      $(".stg-stage").innerHTML = ""; $(".stg-stage").appendChild(cv);
      $(".stg-ctl").hidden = false; $(".stg-btns").hidden = false;
      const st = { size: 0.74, cx: OUT_W / 2, bottom: OUT_H * 0.8, bright: 0, warm: 0 };
      let look = plate;
      const fit = () => { // keep tall plates from running off the top
        const h = plate.height * (OUT_W * st.size) / plate.width;
        if (h > OUT_H * 0.7) st.size = (OUT_H * 0.7) * plate.width / plate.height / OUT_W;
      };
      fit(); $("[data-size]").value = Math.round(st.size * 100);
      function draw() {
        const w = OUT_W * st.size, h = plate.height * w / plate.width, x = st.cx - w / 2, y = st.bottom - h;
        ctx.drawImage(bgImg, 0, 0, OUT_W, OUT_H);
        // soft drop shadow behind, plus a tighter contact shadow at the base
        const sh = softShadow(plate, w, h, 22);
        ctx.save(); ctx.globalAlpha = 0.28; ctx.imageSmoothingQuality = "high";
        ctx.drawImage(sh, x + w * 0.02, y + h * 0.035, w, h); ctx.restore();
        const g = ctx.createRadialGradient(st.cx, st.bottom, 0, st.cx, st.bottom, w * 0.5);
        g.addColorStop(0, "rgba(58,44,34,.32)"); g.addColorStop(1, "rgba(58,44,34,0)");
        ctx.save(); ctx.translate(st.cx, st.bottom); ctx.scale(1, 0.09); ctx.translate(-st.cx, -st.bottom);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(st.cx, st.bottom, w * 0.5, 0, Math.PI * 2); ctx.fill(); ctx.restore();
        ctx.drawImage(look, x, y, w, h);
      }
      draw();
      let tone = 0;
      const retone = () => { cancelAnimationFrame(tone); tone = requestAnimationFrame(() => { look = adjusted(plate, st.bright, st.warm); draw(); }); };
      $("[data-size]").addEventListener("input", (e) => { st.size = e.target.value / 100; draw(); });
      $("[data-bright]").addEventListener("input", (e) => { st.bright = Number(e.target.value); retone(); });
      $("[data-warm]").addEventListener("input", (e) => { st.warm = Number(e.target.value); retone(); });

      // drag + pinch
      const pts = new Map(); let start = null;
      const scaleOf = () => OUT_W / cv.getBoundingClientRect().width;
      const snap = () => {
        const p = [...pts.values()];
        start = { size: st.size, cx: st.cx, bottom: st.bottom, mx: p.reduce((s, q) => s + q.x, 0) / p.length, my: p.reduce((s, q) => s + q.y, 0) / p.length,
          dist: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 };
      };
      cv.addEventListener("pointerdown", (e) => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); snap(); });
      cv.addEventListener("pointermove", (e) => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const p = [...pts.values()], k = scaleOf();
        const mx = p.reduce((s, q) => s + q.x, 0) / p.length, my = p.reduce((s, q) => s + q.y, 0) / p.length;
        st.cx = start.cx + (mx - start.mx) * k; st.bottom = start.bottom + (my - start.my) * k;
        if (p.length > 1 && start.dist) {
          st.size = Math.max(0.3, Math.min(1, start.size * Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) / start.dist));
          $("[data-size]").value = Math.round(st.size * 100);
        }
        draw();
      });
      const up = (e) => { pts.delete(e.pointerId); if (pts.size) snap(); };
      cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);

      $("[data-use]").addEventListener("click", () => {
        cv.toBlob((b) => finish(b), "image/jpeg", 0.9);
      });
    });
  }

  window.HPP_STAGE = { open };
})();
