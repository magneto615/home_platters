// Photo → black-and-white line sketch, done on the phone (free, nothing is uploaded).
// Model: "Informative Drawings" line-drawing network (MIT licence), anime style, 512×512 ONNX,
// run with ONNX Runtime Web (already used by the "Place on linen" tool).
//   HPP_SKETCH.open(photos)   photos: [{ label, load: () => Promise<Blob> }]  (can be empty)
(() => {
  const VENDOR = "/admin/vendor/";
  const MODEL_URL = VENDOR + "sketch-lines-512.onnx";
  const MODEL_CACHE = "hpp-models-v1";
  const T = 512, OVERLAP = 96;
  let session = null, ortP = null;

  const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  async function modelBytes(onProgress) {
    let cache = null;
    try { cache = await caches.open(MODEL_CACHE); const hit = await cache.match(MODEL_URL); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch {}
    const res = await fetch(MODEL_URL, { cache: "no-cache" });
    if (!res.ok || !res.body) throw new Error("Couldn't download the sketch tool.");
    const total = Number(res.headers.get("content-length")) || 18e6, reader = res.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress(Math.min(0.99, got / total)); }
    const bytes = new Uint8Array(got); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
    try { if (cache) await cache.put(MODEL_URL, new Response(bytes)); } catch {}
    return bytes;
  }
  async function getSession(onProgress) {
    if (session) return session;
    if (!window.ort) { ortP = ortP || loadScript(VENDOR + "ort.wasm.min.js"); await ortP; }
    window.ort.env.wasm.wasmPaths = VENDOR; window.ort.env.wasm.numThreads = 1;
    session = await window.ort.InferenceSession.create(await modelBytes(onProgress), { executionProviders: ["wasm"] });
    return session;
  }
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  // Run the model over the picture in overlapping 512px squares (more detail than one squashed pass).
  async function sketch(src, detail, onProgress) {
    const sess = await getSession((p) => onProgress(`Downloading the sketch tool… ${Math.round(p * 100)}%`, "Only the first time. It's kept on this phone after."));
    const long = Math.max(src.width, src.height);
    const target = detail === "low" ? T : detail === "medium" ? 1000 : Math.min(1600, Math.max(1000, long));
    const s = target / long, w = Math.max(1, Math.round(src.width * s)), h = Math.max(1, Math.round(src.height * s));
    const work = canvas(w, h), wx = work.getContext("2d"); wx.imageSmoothingQuality = "high"; wx.drawImage(src, 0, 0, w, h);
    const px = wx.getImageData(0, 0, w, h).data;
    if (detail === "low") { // one pass, squashed to 512×512
      const sq = canvas(T, T), sx = sq.getContext("2d"); sx.imageSmoothingQuality = "high"; sx.drawImage(src, 0, 0, T, T);
      const d = sx.getImageData(0, 0, T, T).data, x = new Float32Array(3 * T * T);
      for (let i = 0; i < T * T; i++) { x[i] = d[i * 4]; x[i + T * T] = d[i * 4 + 1]; x[i + 2 * T * T] = d[i * 4 + 2]; }
      onProgress("Sketching…", ""); await tick();
      const r = (await sess.run({ input_image: new window.ort.Tensor("float32", x, [1, 3, T, T]) })).output_image.data;
      const g = canvas(T, T), gx = g.getContext("2d"), gd = gx.createImageData(T, T);
      for (let i = 0; i < T * T; i++) { const v = r[i] * 255; gd.data[i * 4] = gd.data[i * 4 + 1] = gd.data[i * 4 + 2] = v; gd.data[i * 4 + 3] = 255; }
      gx.putImageData(gd, 0, 0);
      const out = canvas(w, h), ox = out.getContext("2d"); ox.imageSmoothingQuality = "high"; ox.drawImage(g, 0, 0, w, h);
      const od = ox.getImageData(0, 0, w, h).data, f = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) f[i] = od[i * 4] / 255;
      return { w, h, f };
    }
    const acc = new Float32Array(w * h), wt = new Float32Array(w * h);
    const ramp = new Float32Array(T); for (let i = 0; i < T; i++) ramp[i] = Math.min(1, (Math.min(i + 1, T - i)) / OVERLAP);
    const starts = (n) => { if (n <= T) return [0]; const a = []; for (let p = 0; p + T < n; p += T - OVERLAP) a.push(p); a.push(n - T); return a; };
    const ys = starts(h), xs = starts(w), total = ys.length * xs.length; let done = 0;
    const x = new Float32Array(3 * T * T);
    for (const y0 of ys) for (const x0 of xs) {
      onProgress(`Sketching… ${done + 1} of ${total}`, total > 4 ? "High detail takes a little longer." : ""); await tick();
      for (let ty = 0; ty < T; ty++) {
        const sy = Math.min(h - 1, y0 + ty); // repeat the edge when the photo is smaller than a square
        for (let tx = 0; tx < T; tx++) {
          const sx = Math.min(w - 1, x0 + tx), si = (sy * w + sx) * 4, ti = ty * T + tx;
          x[ti] = px[si]; x[ti + T * T] = px[si + 1]; x[ti + 2 * T * T] = px[si + 2];
        }
      }
      const r = (await sess.run({ input_image: new window.ort.Tensor("float32", x, [1, 3, T, T]) })).output_image.data;
      for (let ty = 0; ty < T && y0 + ty < h; ty++) for (let tx = 0; tx < T && x0 + tx < w; tx++) {
        const k = ramp[ty] * ramp[tx], i = (y0 + ty) * w + x0 + tx; acc[i] += r[ty * T + tx] * k; wt[i] += k;
      }
      done++;
    }
    for (let i = 0; i < acc.length; i++) acc[i] /= wt[i] || 1;
    return { w, h, f: acc };
  }

  // Darkness and clean-up are instant: they only re-tone the finished sketch.
  function toned(sk, dark, clean) {
    const c = canvas(sk.w, sk.h), x = c.getContext("2d"), d = x.createImageData(sk.w, sk.h);
    const lo = clean / 100 * 0.4, gamma = 0.6 + dark / 100 * 2.2;
    for (let i = 0; i < sk.f.length; i++) {
      const v = Math.pow(Math.min(1, Math.max(0, (sk.f[i] - lo) / (1 - lo))), gamma) * 255;
      d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = v; d.data[i * 4 + 3] = 255;
    }
    x.putImageData(d, 0, 0); return c;
  }

  function open(photos = []) {
    const wrap = document.createElement("div");
    wrap.className = "sk";
    wrap.innerHTML = `
      <style>
        .sk{position:fixed;inset:0;z-index:2000;background:#F8F6F3;display:flex;flex-direction:column;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
        .sk-top{display:flex;align-items:center;justify-content:space-between;padding:10px 14px}
        .sk-top b{font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:600}
        .sk-x{border:0;background:none;font-size:15px;color:#7a6f68;padding:8px;min-width:60px;text-align:left}
        .sk-stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:0 14px;position:relative}
        .sk-stage canvas{max-width:100%;max-height:100%;border-radius:8px;box-shadow:0 2px 14px rgba(0,0,0,.08);touch-action:none;background:#fff}
        .sk-busy{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center;color:#5d544e;padding:24px}
        .sk-busy .spinner{width:28px;height:28px;border-width:3px}
        .sk-busy small{color:#8b827b}
        .sk-pick{display:flex;gap:8px;overflow-x:auto;padding:0 14px 8px}
        .sk-pick button{flex:none;border:1px solid #d9d2cb;background:#fff;border-radius:99px;padding:7px 13px;font-size:13px;color:#3c3c3c}
        .sk-ctl{padding:8px 18px 2px}
        .sk-row{display:flex;align-items:center;gap:12px;margin:6px 0;font-size:13px;color:#5d544e}
        .sk-row > span{width:82px;flex:none}
        .sk-row input{flex:1;accent-color:#A8742A}
        .sk-seg{flex:1;display:flex;border:1px solid #d9d2cb;border-radius:10px;overflow:hidden}
        .sk-seg button{flex:1;border:0;background:#fff;padding:7px 0;font-size:13px;color:#5d544e}
        .sk-seg button[aria-pressed="true"]{background:#3c3c3c;color:#fff}
        .sk-hint{font-size:12px;color:#8b827b;text-align:center;margin:4px 0 6px}
        .sk-btns{display:flex;gap:10px;padding:6px 18px 12px}
        .sk-btns button{flex:1;border-radius:12px;padding:13px;font-weight:600;font-size:14px;border:1px solid #d9d2cb;background:#fff;color:#3c3c3c}
        .sk-btns .go{background:linear-gradient(135deg,#C9A56D,#A8742A);color:#fff;border:0}
        [hidden]{display:none!important}
      </style>
      <div class="sk-top"><button class="sk-x" data-x>Close</button><b>Make a sketch</b><span style="width:60px"></span></div>
      <div class="sk-pick" data-pick></div>
      <div class="sk-stage" data-stage><div class="sk-busy"><div>Choose a photo of the house</div><small>Pick one from this order, or from your phone.</small></div></div>
      <p class="sk-hint" data-crophint hidden>Drag the corners to frame just the house</p>
      <div class="sk-ctl" data-ctl hidden>
        <div class="sk-row"><span>Detail</span><div class="sk-seg" data-detail>
          <button type="button" data-d="low" aria-pressed="false">Low</button><button type="button" data-d="medium" aria-pressed="false">Medium</button><button type="button" data-d="high" aria-pressed="true">High</button></div></div>
        <label class="sk-row"><span>Darkness</span><input type="range" min="0" max="100" value="35" data-dark></label>
        <label class="sk-row"><span>Clean up</span><input type="range" min="0" max="100" value="30" data-clean></label>
      </div>
      <div class="sk-btns" data-cropbtns hidden><button data-repick>Change photo</button><button class="go" data-run>Make sketch</button></div>
      <div class="sk-btns" data-donebtns hidden><button data-recrop>Crop again</button><button class="go" data-save>Save or print</button></div>`;
    document.body.appendChild(wrap);
    const $ = (s) => wrap.querySelector(s), stage = $("[data-stage]");
    let img = null, crop = null, sk = null, detail = "high", busy = false;
    const show = (sel, on) => { $(sel).hidden = !on; };
    const busyMsg = (msg, sub) => { stage.innerHTML = `<div class="sk-busy"><span class="spinner"></span><div>${msg}</div><small>${sub || ""}</small></div>`; };
    const close = () => wrap.remove();
    wrap.addEventListener("click", (e) => { if (e.target.closest("[data-x]")) close(); });

    // --- choosing a photo ---
    const pick = $("[data-pick]");
    pick.innerHTML = photos.map((p, i) => `<button type="button" data-ph="${i}">${p.label}</button>`).join("") +
      `<button type="button" data-phone>📷 From phone…</button>`;
    async function useBlob(blob) {
      busyMsg("Opening photo…");
      const url = URL.createObjectURL(blob);
      try {
        const im = new Image(); im.src = url; await im.decode();
        // keep it a sensible size for the phone
        const s = Math.min(1, 2000 / Math.max(im.naturalWidth, im.naturalHeight));
        img = canvas(Math.round(im.naturalWidth * s), Math.round(im.naturalHeight * s));
        img.getContext("2d").drawImage(im, 0, 0, img.width, img.height);
        crop = { x: 0, y: 0, w: img.width, h: img.height };
        showCrop();
      } catch { stage.innerHTML = `<div class="sk-busy"><div>That photo couldn't be opened.</div></div>`; }
      finally { URL.revokeObjectURL(url); }
    }
    pick.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-ph]");
      if (b) { busyMsg("Loading photo…"); try { await useBlob(await photos[Number(b.dataset.ph)].load()); } catch { stage.innerHTML = `<div class="sk-busy"><div>Couldn't load that photo.</div></div>`; } return; }
      if (e.target.closest("[data-phone]")) {
        const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*";
        inp.onchange = () => { if (inp.files && inp.files[0]) useBlob(inp.files[0]); }; inp.click();
      }
    });

    // --- crop ---
    function showCrop() {
      sk = null; show("[data-pick]", false); show("[data-ctl]", true); show("[data-crophint]", true); show("[data-cropbtns]", true); show("[data-donebtns]", false);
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
        drag = near(c.x, c.y) ? "tl" : near(c.x + c.w, c.y) ? "tr" : near(c.x, c.y + c.h) ? "bl" : near(c.x + c.w, c.y + c.h) ? "br" : "move";
        drag = { mode: drag, p, c0: { ...c } };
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
    let view = null;
    const retone = () => { if (!sk) return; const c = toned(sk, Number($("[data-dark]").value), Number($("[data-clean]").value)); if (!view) { view = canvas(sk.w, sk.h); stage.innerHTML = ""; stage.appendChild(view); } view.width = sk.w; view.height = sk.h; view.getContext("2d").drawImage(c, 0, 0); return c; };
    async function run() {
      if (!img || busy) return; busy = true; view = null;
      show("[data-crophint]", false); show("[data-cropbtns]", false); show("[data-donebtns]", false);
      const src = canvas(Math.round(crop.w), Math.round(crop.h)); src.getContext("2d").drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, src.width, src.height);
      try { sk = await sketch(src, detail, busyMsg); retone(); show("[data-donebtns]", true); }
      catch (err) { console.error(err); stage.innerHTML = `<div class="sk-busy"><div>${(err && err.message) || "Something went wrong."}</div><small>Check the connection and try again.</small></div>`; show("[data-cropbtns]", true); }
      finally { busy = false; }
    }
    $("[data-run]").addEventListener("click", run);
    $("[data-recrop]").addEventListener("click", showCrop);
    $("[data-repick]").addEventListener("click", () => { img = null; sk = null; show("[data-ctl]", false); show("[data-crophint]", false); show("[data-cropbtns]", false); show("[data-pick]", true); stage.innerHTML = `<div class="sk-busy"><div>Choose a photo of the house</div></div>`; });
    $("[data-dark]").addEventListener("input", retone); $("[data-clean]").addEventListener("input", retone);
    $("[data-detail]").addEventListener("click", (e) => {
      const b = e.target.closest("[data-d]"); if (!b || busy) return; detail = b.dataset.d;
      wrap.querySelectorAll("[data-d]").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
      if (sk) run(); // re-sketch at the new detail level
    });
    $("[data-save]").addEventListener("click", async () => {
      const c = retone(); if (!c) return;
      const blob = await new Promise((r) => c.toBlob(r, "image/png")), file = new File([blob], "House sketch.png", { type: "image/png" });
      try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: "House sketch" });
        else { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
      } catch (err) { if (!err || err.name !== "AbortError") console.error(err); }
    });
    if (photos.length === 1) pick.querySelector("[data-ph]").click();
  }

  window.HPP_SKETCH = { open };
})();
