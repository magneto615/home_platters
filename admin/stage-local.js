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

  // ---- plate look: edge cleanup, brightness, warmth, contrast, light side ----
  function eroded(src, px) {
    if (!px) return src;
    const w = src.width, h = src.height, c = canvas(w, h), x = c.getContext("2d"); x.drawImage(src, 0, 0);
    const id = x.getImageData(0, 0, w, h), p = id.data, a = new Uint8Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = p[i * 4 + 3];
    let cur = a;
    for (let k = 0; k < px; k++) { // shrink the edge 1px at a time (removes the old background's fringe)
      const nx = new Uint8Array(cur);
      for (let y = 1; y < h - 1; y++) for (let xx = 1; xx < w - 1; xx++) {
        const i = y * w + xx; if (!cur[i]) continue;
        const m = Math.min(cur[i - 1], cur[i + 1], cur[i - w], cur[i + w]); if (m < nx[i]) nx[i] = m;
      }
      cur = nx;
    }
    for (let i = 0; i < cur.length; i++) p[i * 4 + 3] = cur[i];
    x.putImageData(id, 0, 0); return c;
  }
  function adjusted(src, o) {
    const c = canvas(src.width, src.height), x = c.getContext("2d"); x.drawImage(src, 0, 0);
    if (!o.bright && !o.warm && !o.contrast && !o.side) return c;
    const w = c.width, id = x.getImageData(0, 0, w, c.height), p = id.data;
    const b = 1 + o.bright / 100, rw = 1 + o.warm / 250, bw = 1 - o.warm / 250, ct = 1 + o.contrast / 100, sd = o.side / 100 * 0.32;
    for (let i = 0; i < p.length; i += 4) {
      if (!p[i + 3]) continue;
      const xx = (i / 4) % w, lit = b * (1 + sd * (0.5 - xx / w));
      p[i] = ((p[i] * lit * rw) - 128) * ct + 128; p[i + 1] = ((p[i + 1] * lit) - 128) * ct + 128; p[i + 2] = ((p[i + 2] * lit * bw) - 128) * ct + 128;
    }
    x.putImageData(id, 0, 0); return c;
  }
  // ---- shadows, all built from the plate's real outline ----
  // Soft blur that works on every iPhone: draw small, then scale up smoothly.
  function blurred(src, w, h, amount) {
    const k = Math.max(1, amount), sw = Math.max(2, Math.round(w / k)), sh = Math.max(2, Math.round(h / k));
    const c = canvas(sw + 4, sh + 4), x = c.getContext("2d"); x.imageSmoothingQuality = "high";
    x.drawImage(src, 2, 2, sw, sh); return { c, pad: 2 * w / sw };
  }
  function silhouette(plate) { // dark warm shape of the plate, small for speed
    const W = 360, H = Math.max(1, Math.round(plate.height * W / plate.width));
    const c = canvas(W, H), x = c.getContext("2d"); x.drawImage(plate, 0, 0, W, H);
    x.globalCompositeOperation = "source-in"; x.fillStyle = "#2e2219"; x.fillRect(0, 0, W, H); return c;
  }
  function feetOf(sil) { // just the bottom of the shape (stand feet / where it touches the linen)
    const H = sil.height, band = Math.max(3, Math.round(H * 0.07));
    const c = canvas(sil.width, band); c.getContext("2d").drawImage(sil, 0, H - band, sil.width, band, 0, 0, sil.width, band); return c;
  }

  // opts.defaults: saved slider values; opts.onSave(values): store them for next time
  const SLIDERS = ["size", "bright", "warm", "contrast", "side", "edge", "shStrength", "shLength", "shDir", "shSoft", "shRipple"];
  function open(blob, opts = {}) {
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
          .stg-ctl{padding:8px 18px 4px}
          .stg-tabs{display:flex;gap:6px;justify-content:center;margin:0 0 6px}
          .stg-tabs button{border:1px solid #d9d2cb;background:#fff;border-radius:99px;padding:6px 14px;font-size:13px;color:#5d544e}
          .stg-tabs button[aria-pressed="true"]{background:#3c3c3c;color:#fff;border-color:#3c3c3c}
          .stg-pane[hidden]{display:none}
          .stg-save{text-align:center;padding:0 18px}
          .stg-save button{border:0;background:none;color:#A8742A;font-size:13px;font-weight:600;padding:6px 10px;text-decoration:underline;text-underline-offset:3px}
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
          <div class="stg-tabs"><button type="button" data-tab="plate" aria-pressed="true">Plate</button><button type="button" data-tab="shadow" aria-pressed="false">Shadow</button></div>
          <div class="stg-pane" data-pane="plate">
            <label class="stg-row"><span>Size</span><input type="range" min="30" max="100" value="74" data-k="size"></label>
            <label class="stg-row"><span>Brightness</span><input type="range" min="-30" max="40" value="0" data-k="bright"></label>
            <label class="stg-row"><span>Warmth</span><input type="range" min="-40" max="40" value="8" data-k="warm"></label>
            <label class="stg-row"><span>Contrast</span><input type="range" min="-30" max="30" value="-6" data-k="contrast"></label>
            <label class="stg-row"><span>Light side</span><input type="range" min="-100" max="100" value="35" data-k="side"></label>
            <label class="stg-row"><span>Edge</span><input type="range" min="0" max="3" step="1" value="1" data-k="edge"></label>
          </div>
          <div class="stg-pane" data-pane="shadow" hidden>
            <label class="stg-row"><span>Strength</span><input type="range" min="0" max="100" value="70" data-k="shStrength"></label>
            <label class="stg-row"><span>Length</span><input type="range" min="-100" max="100" value="40" data-k="shLength"></label>
            <label class="stg-row"><span>Direction</span><input type="range" min="-100" max="100" value="40" data-k="shDir"></label>
            <label class="stg-row"><span>Softness</span><input type="range" min="0" max="100" value="45" data-k="shSoft"></label>
            <label class="stg-row"><span>Ripple</span><input type="range" min="0" max="100" value="60" data-k="shRipple"></label>
          </div>
        </div>
        <div class="stg-save" hidden><button type="button" data-save>Save these settings for next time</button></div>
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
      // starting values match the background: warm light from the window on the left
      const st = { size: 0.74, cx: OUT_W / 2, bottom: OUT_H * 0.8, bright: 0, warm: 8, contrast: -6, side: 35, edge: 1,
        shStrength: 70, shLength: 40, shDir: 40, shSoft: 45, shRipple: 60 };
      const saved = opts.defaults || {};
      for (const key of SLIDERS) if (typeof saved[key] === "number") st[key] = key === "size" ? saved[key] / 100 : saved[key];
      const savedSize = typeof saved.size === "number";
      const fit = () => { const h = plate.height * (OUT_W * st.size) / plate.width; if (h > OUT_H * 0.7) st.size = (OUT_H * 0.7) * plate.width / plate.height / OUT_W; };
      if (!savedSize) fit();
      for (const key of SLIDERS) { const el = wrap.querySelector(`[data-k="${key}"]`); if (el) el.value = key === "size" ? Math.round(st.size * 100) : st[key]; }
      $(".stg-save").hidden = !opts.onSave;
      $("[data-save]")?.addEventListener("click", async (e) => {
        const vals = {}; for (const key of SLIDERS) vals[key] = key === "size" ? Math.round(st.size * 100) : st[key];
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Saving…";
        try { await opts.onSave(vals); btn.textContent = "Saved ✓ These will be used next time"; }
        catch (err) { console.error(err); btn.textContent = "Couldn't save. Tap to try again"; }
        finally { btn.disabled = false; }
      });
      let edged = eroded(plate, st.edge), look = adjusted(edged, st), sil = silhouette(edged), feet = feetOf(sil);
      const tmp = canvas(OUT_W, OUT_H), tx = tmp.getContext("2d");
      const layer = canvas(OUT_W, OUT_H), lx = layer.getContext("2d");
      // Fold map of the linen: brightness minus its blurred version = ridges (+) and dips (-).
      const folds = (() => {
        const g = canvas(OUT_W, OUT_H), gx = g.getContext("2d"); gx.drawImage(bgImg, 0, 0, OUT_W, OUT_H);
        const fine = gx.getImageData(0, 0, OUT_W, OUT_H).data;
        const sm = canvas(OUT_W / 48, OUT_H / 48), sx = sm.getContext("2d"); sx.imageSmoothingQuality = "high"; sx.drawImage(bgImg, 0, 0, sm.width, sm.height);
        gx.imageSmoothingQuality = "high"; gx.drawImage(sm, 0, 0, OUT_W, OUT_H);
        const coarse = gx.getImageData(0, 0, OUT_W, OUT_H).data;
        // light blur of the fine image so linen weave texture doesn't count as a fold
        const med = canvas(OUT_W / 10, OUT_H / 10), mx = med.getContext("2d"); mx.imageSmoothingQuality = "high"; mx.drawImage(bgImg, 0, 0, med.width, med.height);
        gx.drawImage(med, 0, 0, OUT_W, OUT_H); const mid = gx.getImageData(0, 0, OUT_W, OUT_H).data;
        const f = new Float32Array(OUT_W * OUT_H);
        for (let i = 0; i < f.length; i++) {
          const l = (mid[i * 4] * 0.3 + mid[i * 4 + 1] * 0.59 + mid[i * 4 + 2] * 0.11), c = (coarse[i * 4] * 0.3 + coarse[i * 4 + 1] * 0.59 + coarse[i * 4 + 2] * 0.11);
          f[i] = Math.max(-1, Math.min(1, (l - c) / 22));
        }
        return f;
      })();
      function ripple(amount, bx0, by0, bx1, by1) { // bend the shadow along the folds, darker in dips, lighter on ridges
        if (!amount) return;
        const X0 = Math.max(0, Math.floor(bx0)), Y0 = Math.max(0, Math.floor(by0)), X1 = Math.min(OUT_W, Math.ceil(bx1)), Y1 = Math.min(OUT_H, Math.ceil(by1));
        const W = X1 - X0, H = Y1 - Y0; if (W <= 0 || H <= 0) return;
        const id = lx.getImageData(X0, Y0, W, H), src = id.data, out = new Uint8ClampedArray(src.length);
        const amp = 26 * amount, shade = 0.9 * amount;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const fv = folds[(y + Y0) * OUT_W + x + X0];
          const fy = Math.max(0, Math.min(H - 1.001, y - fv * amp)), y0 = fy | 0, t = fy - y0;
          const j0 = (y0 * W + x) * 4, j1 = j0 + W * 4, a = src[j0 + 3] * (1 - t) + src[j1 + 3] * t; if (a < 1) continue;
          const j = t < 0.5 ? j0 : j1, o = (y * W + x) * 4; out[o] = src[j]; out[o + 1] = src[j + 1]; out[o + 2] = src[j + 2];
          out[o + 3] = a * Math.max(0.15, 1 - fv * shade);
        }
        id.data.set(out); lx.putImageData(id, X0, Y0);
      }
      function draw() {
        const w = OUT_W * st.size, h = plate.height * w / plate.width, x = st.cx - w / 2, y = st.bottom - h;
        const k = st.shStrength / 100, soft = st.shSoft / 100;
        ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
        ctx.drawImage(bgImg, 0, 0, OUT_W, OUT_H);
        ctx.imageSmoothingQuality = "high";
        lx.setTransform(1, 0, 0, 1, 0, 0); lx.globalCompositeOperation = "source-over"; lx.globalAlpha = 1; lx.clearRect(0, 0, OUT_W, OUT_H);
        // 1) cast shadow: the plate's outline laid flat on the linen, fading with distance
        const dirY = st.shLength < 0 ? -1 : 1, len = h * Math.abs(st.shLength) / 100 * 0.63, skew = (st.shDir / 100) * 1.1;
        if (k > 0 && len > 2) {
          const bl = blurred(sil, w, h, 4 + 12.4 * soft + 37.6 * soft ** 3);
          tx.setTransform(1, 0, 0, 1, 0, 0); tx.clearRect(0, 0, OUT_W, OUT_H); tx.globalCompositeOperation = "source-over";
          tx.setTransform(1, 0, skew * (len / h), dirY * len / h, x, st.bottom); // top of the plate lands farthest away (in front, or behind when dirY = -1)
          tx.scale(1, -1); tx.translate(0, -h);
          tx.drawImage(bl.c, -bl.pad, -bl.pad, w + 2 * bl.pad, h + 2 * bl.pad);
          tx.setTransform(1, 0, 0, 1, 0, 0);
          tx.globalCompositeOperation = "destination-in"; // fade: dark at the base, gone at the far end
          const g = tx.createLinearGradient(0, st.bottom, 0, st.bottom + dirY * len * 1.1);
          g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)");
          tx.fillStyle = g; tx.fillRect(0, 0, OUT_W, OUT_H);
          lx.globalAlpha = 0.8 * k; lx.drawImage(tmp, 0, 0); lx.globalAlpha = 1;
        }
        // 2) ambient shadow: a soft pool under the whole piece
        if (k > 0) {
          const g = lx.createRadialGradient(st.cx, st.bottom, 0, st.cx, st.bottom, w * 0.55);
          g.addColorStop(0, `rgba(46,34,25,${0.38 * k})`); g.addColorStop(1, "rgba(46,34,25,0)");
          lx.save(); lx.translate(st.cx, st.bottom); lx.scale(1, 0.12); lx.translate(-st.cx, -st.bottom);
          lx.fillStyle = g; lx.beginPath(); lx.arc(st.cx, st.bottom, w * 0.55, 0, Math.PI * 2); lx.fill(); lx.restore();
        }
        // 3) contact shadow: tight and dark exactly where the feet touch the linen (not rippled: it sits right under the feet)
        if (k > 0) {
          const sk = skew * len, m = 60, far = st.bottom + dirY * len * 1.15;
          ripple(st.shRipple / 100, Math.min(x, x + sk) - w * 0.1 - m, Math.min(st.bottom - h * 0.1, far) - m, Math.max(x + w, x + w + sk) + w * 0.1 + m, Math.max(st.bottom, far) + m);
        }
        if (k > 0) {
          const fh = feet.height * w / feet.width, bl = blurred(feet, w, fh, 3 + 4.5 * soft + 13.5 * soft ** 3);
          lx.globalAlpha = Math.min(1, 1.1 * k); lx.drawImage(bl.c, x - bl.pad, st.bottom - fh * 0.55 - bl.pad, w + 2 * bl.pad, fh * 0.9 + 2 * bl.pad);
          lx.globalAlpha = 1;
        }
        ctx.globalCompositeOperation = "multiply"; ctx.drawImage(layer, 0, 0);
        // 4) the plate itself
        ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
        ctx.drawImage(look, x, y, w, h);
      }
      draw();
      let tone = 0;
      const retone = (edgeChanged) => { cancelAnimationFrame(tone); tone = requestAnimationFrame(() => {
        if (edgeChanged) { edged = eroded(plate, st.edge); sil = silhouette(edged); feet = feetOf(sil); }
        look = adjusted(edged, st); draw(); }); };
      wrap.querySelectorAll("[data-k]").forEach((el) => el.addEventListener("input", () => {
        const key = el.dataset.k, v = Number(el.value);
        const sb = $("[data-save]"); if (sb && !sb.disabled) sb.textContent = "Save these settings for next time";
        if (key === "size") { st.size = v / 100; draw(); return; }
        st[key] = v;
        if (key.startsWith("sh")) draw(); else retone(key === "edge");
      }));
      wrap.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
        wrap.querySelectorAll("[data-tab]").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
        wrap.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
      }));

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
          $('[data-k="size"]').value = Math.round(st.size * 100);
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
