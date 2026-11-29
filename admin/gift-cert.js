// Printable gift certificate, made on the phone from an order.
//   const res = await HPP_GIFT.open({ recipient, from, includes, message, code, canEmail });
//   res: null (cancelled) | { blob, filename, action: "email" | "saved" }
// 7 x 5 in landscape at 300 dpi (2100 x 1500 PNG): prints well at home or at a shop.
(() => {
  const W = 2100, H = 1500;
  const LOGO = "/images/logo-house-ink.png";
  const C = { paper: "#F3EDEB", ink: "#3C3C3C", soft: "#6B605B", gold: "#A8742A", line: "#C9A56D" };
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let logoP = null;
  const logo = () => logoP || (logoP = new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = LOGO; }));

  function wrap(ctx, text, maxW) {
    const words = String(text).split(/\s+/).filter(Boolean), lines = []; let cur = "";
    for (const w of words) { const t = cur ? cur + " " + w : w; if (ctx.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; } }
    if (cur) lines.push(cur); return lines;
  }
  function spaced(ctx, text, x, y, sp) { // letter-spaced caps, centred on x
    const ws = [...text].map((ch) => ctx.measureText(ch).width), total = ws.reduce((a, b) => a + b, 0) + sp * (ws.length - 1);
    let cx = x - total / 2; [...text].forEach((ch, i) => { ctx.fillText(ch, cx, y); cx += ws[i] + sp; });
  }

  async function draw(cv, d) {
    await Promise.all([document.fonts.load('600 80px "Cormorant Garamond"'), document.fonts.load('italic 500 60px "Cormorant Garamond"'),
      document.fonts.load('500 30px "Montserrat"')]).catch(() => {});
    const img = await logo().catch(() => null);
    const x = cv.getContext("2d"); x.textAlign = "left"; x.textBaseline = "alphabetic";
    x.fillStyle = C.paper; x.fillRect(0, 0, W, H);
    // double gold frame
    x.strokeStyle = C.line; x.lineWidth = 6; x.strokeRect(70, 70, W - 140, H - 140);
    x.lineWidth = 2; x.strokeRect(96, 96, W - 192, H - 192);
    // logo
    let y = 150;
    if (img) { const lw = 620, lh = img.height * lw / img.width; x.drawImage(img, (W - lw) / 2, y, lw, lh); y += lh + 55; }
    x.fillStyle = C.gold; x.font = '500 34px "Montserrat", sans-serif'; spaced(x, "GIFT CERTIFICATE", W / 2, y + 30, 14); y += 130;
    x.textAlign = "center";
    x.fillStyle = C.soft; x.font = 'italic 500 50px "Cormorant Garamond", Georgia, serif';
    x.fillText("A hand-painted platter of your home", W / 2, y); y += 150;
    // for / from
    x.fillStyle = C.ink; x.font = '600 92px "Cormorant Garamond", Georgia, serif';
    x.fillText(d.recipient ? `For ${d.recipient}` : "For you", W / 2, y); y += 88;
    if (d.from) { x.fillStyle = C.soft; x.font = 'italic 500 46px "Cormorant Garamond", Georgia, serif'; x.fillText(`with love from ${d.from}`, W / 2, y); y += 84; }
    if (d.includes) { x.fillStyle = C.ink; x.font = '500 30px "Montserrat", sans-serif'; x.fillText(d.includes, W / 2, y); y += 84; }
    if (d.message) {
      x.fillStyle = C.ink; x.font = 'italic 500 44px "Cormorant Garamond", Georgia, serif';
      const lines = wrap(x, `“${d.message}”`, 1500).slice(0, 3);
      for (const ln of lines) { x.fillText(ln, W / 2, y); y += 56; }
    }
    // footer
    x.strokeStyle = C.line; x.lineWidth = 2; x.beginPath(); x.moveTo(W / 2 - 360, H - 250); x.lineTo(W / 2 + 360, H - 250); x.stroke();
    x.fillStyle = C.ink; x.font = '500 30px "Montserrat", sans-serif';
    x.fillText("To redeem, email a photo of your home to order@homepaintedplatters.com", W / 2, H - 190);
    x.fillStyle = C.soft; x.font = '400 26px "Montserrat", sans-serif';
    x.fillText(`homepaintedplatters.com${d.code ? "   ·   Certificate No. " + d.code : ""}`, W / 2, H - 140);
  }

  function open(d) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.innerHTML = `
        <style>
          .gc{position:fixed;inset:0;z-index:2000;background:#F8F6F3;display:flex;flex-direction:column;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);overflow:auto}
          .gc-top{display:flex;align-items:center;justify-content:space-between;padding:10px 14px}
          .gc-top b{font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:600}
          .gc-x{border:0;background:none;font-size:15px;color:#7a6f68;padding:8px}
          .gc canvas{display:block;width:calc(100% - 28px);margin:0 14px;border-radius:8px;box-shadow:0 2px 14px rgba(0,0,0,.1)}
          .gc-f{padding:12px 18px 0}
          .gc-f label{display:block;margin:0 0 10px;font-size:12px;color:#8b827b}
          .gc-f input,.gc-f textarea{display:block;width:100%;margin-top:4px;padding:10px 12px;border:1px solid #d9d2cb;border-radius:10px;font-size:16px;background:#fff;font-family:inherit;color:#3c3c3c}
          .gc-f textarea{min-height:64px;resize:none}
          .gc-b{display:flex;gap:10px;padding:8px 18px 18px}
          .gc-b button{flex:1;border-radius:12px;padding:13px;font-weight:600;font-size:14px;border:1px solid #d9d2cb;background:#fff;color:#3c3c3c}
          .gc-b .go{background:linear-gradient(135deg,#C9A56D,#A8742A);color:#fff;border:0}
        </style>
        <div class="gc">
          <div class="gc-top"><button class="gc-x" data-x>Cancel</button><b>Gift certificate</b><span style="width:52px"></span></div>
          <canvas width="${W}" height="${H}"></canvas>
          <div class="gc-f">
            <label>For (recipient)<input data-f="recipient" value="${esc(d.recipient)}" placeholder="e.g. Mom & Dad"></label>
            <label>From<input data-f="from" value="${esc(d.from)}" placeholder="e.g. Sarah"></label>
            <label>Includes<input data-f="includes" value="${esc(d.includes)}" placeholder='e.g. 11" Plate with stand'></label>
            <label>Message (optional)<textarea data-f="message" placeholder="A short note">${esc(d.message)}</textarea></label>
          </div>
          <div class="gc-b"><button data-save>Save or print</button>${d.canEmail ? `<button class="go" data-email>Attach to email</button>` : ""}</div>
        </div>`;
      document.body.appendChild(wrap);
      const cv = wrap.querySelector("canvas"), data = { ...d };
      let t = 0; const redraw = () => { clearTimeout(t); t = setTimeout(() => draw(cv, data), 120); };
      draw(cv, data);
      wrap.querySelectorAll("[data-f]").forEach((el) => el.addEventListener("input", () => { data[el.dataset.f] = el.value.trim(); redraw(); }));
      const done = (v) => { wrap.remove(); resolve(v); };
      const fileName = () => `Gift certificate${data.recipient ? " - " + data.recipient.replace(/[\\/:*?"<>|]+/g, "") : ""}.png`;
      const makeBlob = async () => { await draw(cv, data); return new Promise((r) => cv.toBlob(r, "image/png")); };
      wrap.addEventListener("click", async (e) => {
        if (e.target.closest("[data-x]")) return done(null);
        if (e.target.closest("[data-email]")) { const blob = await makeBlob(); return done({ blob, filename: fileName(), action: "email" }); }
        if (e.target.closest("[data-save]")) {
          const blob = await makeBlob(), file = new File([blob], fileName(), { type: "image/png" });
          try {
            if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: "Gift certificate" });
            else { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
          } catch (err) { if (err && err.name === "AbortError") return; console.error(err); }
          return done({ blob, filename: file.name, action: "saved" });
        }
      });
    });
  }
  window.HPP_GIFT = { open };
})();
