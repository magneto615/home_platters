// Shipping inside an order: compare USPS / UPS / FedEx rates, buy a label (PDF), email the tracking link.
// Uses window.HPP_ADMIN (api, esc, toast, platterLabel, rerender, reloadThread).
(() => {
  const A = () => window.HPP_ADMIN;
  const m = (n) => "$" + Number(n || 0).toFixed(2);
  const day = (d) => new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const CSS = `
    .shp-list{background:#fff;border:1px solid var(--line);border-radius:14px;padding:2px 12px;margin:6px 0 10px}
    .shp-it{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #F0ECE7;font-size:14px}
    .shp-it:last-child{border-bottom:0}.shp-it .t{flex:1;min-width:0}.shp-it small{display:block;color:var(--muted);font-size:12px}
    .shp-it a{color:var(--gold);font-weight:600;text-decoration:none}
    .shp-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}
    .shp-grid .full{grid-column:1/-1}
    .shp-rate{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px;margin:6px 0;font-size:14px;color:var(--ink)}
    .shp-rate[aria-pressed="true"]{border-color:var(--gold);box-shadow:inset 0 0 0 1px var(--gold)}
    .shp-rate .t{flex:1}.shp-rate small{display:block;color:var(--muted);font-size:12px}
    .shp-rate b{font-size:16px}
    .shp-lbl-prev{margin:10px auto;width:170px;height:220px;position:relative;background:#fff;border:1px solid var(--line);box-shadow:0 2px 10px rgba(0,0,0,.08)}
    .shp-lbl-prev i{position:absolute;border:1.5px dashed var(--gold);background:#FBF6EE}`;
  const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);

  let status = null;
  const shipStatus = async () => status || (status = await A().api.ship({ action: "status" }).catch(() => ({ connected: false })));

  // "42 Maple Lane, Montclair, NJ 07042" → parts (editable before getting rates)
  function parseAddress(s) {
    const t = String(s || "").replace(/\s+/g, " ").trim();
    const mm = t.match(/^(.*?),\s*([^,]+?),?\s+([A-Za-z]{2})\.?,?\s*(\d{5}(?:-\d{4})?)?\s*(?:,?\s*(?:USA|US|United States))?$/i);
    if (mm) return { street1: mm[1].trim(), city: mm[2].trim(), state: mm[3].toUpperCase(), zip: mm[4] || "" };
    return { street1: t, city: "", state: "", zip: "" };
  }
  function presetFor(r, presets) {
    const p = String((A().platterLabel && A().platterLabel(r.platter)) || r.platter || "").toLowerCase();
    return presets.find((x) => p && new RegExp(x.match, "i").test(p)) || presets[presets.length - 1] || { label: "Box", length: 14, width: 14, height: 4, weight_lb: 3 };
  }

  // ---------- list of labels on the order ----------
  async function load(r, box) {
    box = box || document.getElementById("ship-box"); if (!box) return;
    const { esc } = A();
    let list = [];
    try { list = await A().api.shipments(r.id); } catch { /* table may be empty */ }
    if (!document.body.contains(box)) return;
    box.innerHTML = `${list.length ? `<div class="shp-list">${list.map((s) => `<div class="shp-it"${s.status === "refunded" ? ' style="color:var(--muted)"' : ""}>
        <span class="t">${esc([s.carrier, svc(s.service)].filter(Boolean).join(" "))}${s.rate ? ` · <span${s.status === "refunded" ? ' style="text-decoration:line-through"' : ""}>${m(s.rate)}</span>` : ""}
          <small>${esc(s.tracking || "")} · ${day(s.created_at)} · ${s.status === "delivered" ? "delivered ✓" : s.status === "refunded" ? "label voided" : s.status === "in_transit" ? "in transit" : s.label_url ? "label bought" : "tracking"}</small></span>
        ${s.label_url && s.status !== "refunded" ? `<a href="${esc(s.label_url)}" data-print="${esc(s.id)}" target="_blank" rel="noopener">Label</a>` : ""}
      </div>`).join("")}</div>` : ""}
      ${["delivered", "archived"].includes(r.status) ? "" : `<button class="tool-btn" data-ship style="margin:2px 0 8px">📦 Ship · buy a label</button>`}`;
    box.onclick = async (e) => {
      const pr = e.target.closest("[data-print]");
      if (pr) { e.preventDefault(); printLabel(list.find((x) => x.id === pr.dataset.print), () => load(r, box)); return; }
      const b = e.target.closest("[data-ship]");
      if (b) {
        if (b.disabled) return; const label = b.innerHTML; b.disabled = true; b.innerHTML = `<span class="spin" style="width:14px;height:14px;vertical-align:-2px;margin-right:8px"></span>Opening…`;
        try { await openShip(r, () => load(r, box)); } finally { b.disabled = false; b.innerHTML = label; }
      }
    };
  }

  // ---------- print a label at its true 4×6 size on regular letter paper ----------
  // EasyPost's PDF is a 4×6 page, so the phone's print screen blows it up to fill the sheet.
  // The server puts it on a letter-size page at exactly 4×6 inches instead. Void lives here too, away from the list.
  function printLabel(s, changed) {
    if (!s) return;
    const { esc, toast } = A();
    let side = localStorage.getItem("hpp-label-side") === "1", seq = 0;
    const w = sheet("Label", `
      <div style="font-size:13px;color:var(--muted);text-align:center">${esc([s.carrier, svc(s.service)].filter(Boolean).join(" "))} · ${esc(s.tracking || "")}<br>Prints at the real 4 × 6 inch size on regular 8.5 × 11 paper.</div>
      <div style="display:flex;gap:8px;margin:12px 0 4px">
        <button class="tool-btn" data-side="0" style="flex:1">Upright</button>
        <button class="tool-btn" data-side="1" style="flex:1">Sideways, top half</button>
      </div>
      <div class="shp-lbl-prev"><i data-box></i></div>
      <div style="font-size:12px;color:var(--muted);text-align:center" data-hint></div>
      <a class="mny-go" data-open style="display:block;text-align:center;text-decoration:none;margin-top:12px" target="_blank" rel="noopener">Getting the label ready…</a>
      <a href="${esc(s.label_url)}" target="_blank" rel="noopener" style="display:block;text-align:center;font-size:13px;color:var(--muted);margin-top:12px">Open the original 4×6 PDF instead</a>
      ${s.status === "label" ? `<div style="border-top:1px solid var(--line);margin-top:28px;padding-top:16px;text-align:center">
        <button class="tool-btn" data-refund style="color:#A33">Void this label</button>
        <div style="font-size:12px;color:var(--muted);margin-top:6px">Refunds the postage. Only for a package the carrier hasn't picked up.</div></div>` : ""}`);
    const open = w.querySelector("[data-open]");
    const draw = async () => {
      w.querySelectorAll("[data-side]").forEach((b) => { const on = (b.dataset.side === "1") === side; b.style.borderColor = on ? "var(--gold)" : ""; b.style.fontWeight = on ? "600" : ""; });
      // the letter page shrunk down (20 px per inch), with the label where it will print
      Object.assign(w.querySelector("[data-box]").style, side ? { left: "25px", top: "15px", width: "120px", height: "80px" } : { left: "45px", top: "10px", width: "80px", height: "120px" });
      w.querySelector("[data-hint]").textContent = side ? "Fits the top half of the sheet, or a half-sheet label." : "Upright at the top of the sheet. Cut it out and tape it on.";
      const my = ++seq; open.removeAttribute("href"); open.style.opacity = ".6"; open.textContent = "Getting the label ready…";
      try {
        const { url } = await A().api.ship({ action: "letter", id: s.id, layout: side ? "side" : "up" });
        if (my !== seq) return;
        open.href = url; open.style.opacity = ""; open.textContent = "Open to print";
      } catch (err) { if (my === seq) { open.textContent = "Couldn't make the letter page"; toast(err.message || "Use the original PDF below"); } }
    };
    draw();
    w.addEventListener("click", async (e) => {
      if (e.target.closest("[data-open]") && !open.href) { e.preventDefault(); return; }
      const b = e.target.closest("[data-side]");
      if (b) { side = b.dataset.side === "1"; localStorage.setItem("hpp-label-side", side ? "1" : "0"); draw(); return; }
      const rf = e.target.closest("[data-refund]");
      if (rf) {
        if (!confirm("Void this label and get the postage refunded?\n\nOnly do this if the package hasn't been handed to the carrier. The app checks the carrier's tracking first and won't void a label that has been scanned.")) return;
        rf.disabled = true;
        try { await A().api.ship({ action: "refund", id: s.id }); toast("Label voided. Refunds take a few days"); w.remove(); changed && changed(); }
        catch (err) { toast(err.message || "Couldn't void the label"); rf.disabled = false; }
      }
    });
  }

  function sheet(title, inner) {
    const w = document.createElement("div"); w.className = "mny-sheet";
    w.innerHTML = `<div class="mny-top"><button data-close>Cancel</button><b>${title}</b><span style="width:60px"></span></div><div class="mny-body">${inner}</div>`;
    document.body.appendChild(w); w.querySelector("[data-close]").onclick = () => w.remove(); return w;
  }

  // ---------- ship screen ----------
  async function openShip(r, done) {
    const { esc, toast } = A();
    const [stt, ss] = await Promise.all([shipStatus(), A().api.siteList("site_settings").then((x) => x[0] || {}).catch(() => ({}))]);
    const presets = Array.isArray(ss.box_presets) && ss.box_presets.length ? ss.box_presets : [];
    // several pieces: the biggest box, and the weight of every piece and stand added up
    r = (A().rows && A().rows().find((x) => x.id === r.id)) || r;   // the order as it is now (plates may have changed)
    const sLb = (st) => (/large/i.test(st || "") ? 1 : /small/i.test(st || "") ? 0.5 : 0);
    const pcs = (A().piecesOf ? A().piecesOf(r) : []).map((p) => ({ ...p, q: Math.max(1, Number(p.qty) || 1), pre: presetFor({ platter: p.platter }, presets) }));
    const vol = (p) => (Number(p.length) || 0) * (Number(p.width) || 0) * (Number(p.height) || 0);
    const pre = pcs.length > 1 ? pcs.reduce((a, p) => (vol(p.pre) > vol(a) ? p.pre : a), pcs[0].pre) : presetFor(r, presets);
    const total = pcs.reduce((a, p) => a + (Number(p.pre.weight_lb) || 0) * p.q + sLb(p.stand) * p.q, 0);
    const standLb = pcs.length > 1 || (pcs[0] && pcs[0].q > 1) ? Math.max(0, total - (Number(pre.weight_lb) || 0)) : sLb(r.stand);
    // the shipping address if there is one, otherwise the house address
    const a = parseAddress(r.ship_address || r.address);
    const f = (k, label, val, cls = "", attrs = "") => `<label class="mny-field ${cls}">${label}<input data-f="${k}" value="${esc(val ?? "")}" ${attrs}></label>`;
    const w = sheet("Ship order", `
      ${!stt.connected ? `<div class="mny-warn">EasyPost isn't connected yet. Add <b>EASYPOST_API_KEY</b> in Supabase (Edge Functions → Secrets).</div>`
        : stt.test ? `<div class="mny-warn">Test mode: rates are real, but labels are samples and nothing is charged.</div>` : ""}
      <div class="mny-st">Ship to</div>
      <div class="mny-box" style="padding:2px 12px"><div class="shp-grid">
        ${f("name", "Name", r.name, "full")}${f("street1", "Street", a.street1, "full")}${f("street2", "Apt / suite (optional)", "", "full")}
        ${f("city", "City", a.city)}${f("state", "State", a.state, "", 'maxlength="2" style="text-transform:uppercase"')}
        ${f("zip", "ZIP", a.zip, "", 'inputmode="numeric"')}${f("phone", "Phone (optional)", r.phone || "", "", 'inputmode="tel"')}
      </div></div>
      <div class="mny-st">Package</div>
      <div class="mny-box" style="padding:2px 12px">
        <label class="mny-field">Box<select class="input" data-preset style="width:100%">${presets.map((p, i) => `<option value="${i}" ${p === pre ? "selected" : ""}>${esc(p.label)}</option>`).join("")}<option value="custom">Custom size</option></select></label>
        <div class="shp-grid">
          ${f("length", "Length (in)", pre.length, "", 'inputmode="decimal"')}${f("width", "Width (in)", pre.width, "", 'inputmode="decimal"')}
          ${f("height", "Height (in)", pre.height, "", 'inputmode="decimal"')}${f("weight", "Weight (lb)", Math.round((pre.weight_lb + standLb) * 10) / 10, "", 'inputmode="decimal"')}
        </div>
        <p style="font-size:12px;color:var(--muted);margin:0 0 10px">Packed weight including the stand and padding. Weigh it if you can: carriers adjust the price if it's off.</p>
      </div>
      <button class="mny-go" data-rates ${stt.connected ? "" : "disabled"}>Get rates</button>
      <div data-out></div>`);
    const $ = (s) => w.querySelector(s), val = (k) => (w.querySelector(`[data-f="${k}"]`)?.value || "").trim();
    $("[data-preset]").onchange = (e) => {
      const p = presets[Number(e.target.value)]; if (!p) return;
      w.querySelector('[data-f="length"]').value = p.length; w.querySelector('[data-f="width"]').value = p.width;
      w.querySelector('[data-f="height"]').value = p.height; w.querySelector('[data-f="weight"]').value = Math.round((p.weight_lb + standLb) * 10) / 10;
    };
    let shipment = null, chosen = null;
    $("[data-rates]").onclick = async (e) => {
      const b = e.currentTarget;
      if (!val("street1") || !val("city") || !val("state") || !val("zip")) { toast("Fill in street, city, state and ZIP"); return; }
      b.disabled = true; b.textContent = "Getting rates…"; $("[data-out]").innerHTML = "";
      try {
        shipment = await A().api.ship({ action: "rates", inquiry_id: r.id, reference: r.name,
          to: { name: val("name"), street1: val("street1"), street2: val("street2"), city: val("city"), state: val("state").toUpperCase(), zip: val("zip"), phone: val("phone"), email: r.email },
          parcel: { length: Number(val("length")), width: Number(val("width")), height: Number(val("height")), weight: Math.round(Number(val("weight")) * 16 * 10) / 10 } });
        chosen = shipment.rates[0];
        drawRates();
        // an address typed or fixed here becomes the order's shipping address
        const typed = [[val("street1"), val("street2")].filter(Boolean).join(" "), val("city"), `${val("state").toUpperCase()} ${val("zip")}`].join(", ");
        const flat = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        if (flat(typed) !== flat(r.ship_address || r.address) && A().saveOrder) A().saveOrder(r.id, { ship_address: typed }).then((ok) => { if (ok) r = { ...r, ship_address: typed }; });
      } catch (err) { toast(err.message || "Couldn't get rates"); }
      finally { b.disabled = false; b.textContent = "Refresh rates"; }
    };
    function drawRates() {
      $("[data-out]").innerHTML = `<div class="mny-st">Choose a service</div>
        ${shipment.to_verified === false ? `<div class="mny-warn">USPS couldn't confirm this address. Double-check it before buying.</div>` : ""}
        ${shipment.rates.map((x) => `<button type="button" class="shp-rate" data-rate="${esc(x.id)}" aria-pressed="${chosen && chosen.id === x.id}">
          <span class="t">${esc(x.carrier)} · ${esc(svc(x.service))}<small>${x.days ? `about ${x.days} day${x.days > 1 ? "s" : ""}` : "delivery time varies"}${x.retail && x.retail > x.rate ? ` · post office price ${m(x.retail)}` : ""}</small></span>
          <b>${m(x.rate)}</b></button>`).join("")}
        <button class="mny-go" data-buy>Buy label · ${m(chosen.rate)}</button>`;
    }
    w.addEventListener("click", async (e) => {
      const rt = e.target.closest("[data-rate]");
      if (rt) { chosen = shipment.rates.find((x) => x.id === rt.dataset.rate); drawRates(); return; }
      const by = e.target.closest("[data-buy]");
      if (by && chosen) {
        if (!confirm(`Buy a ${chosen.carrier} ${svc(chosen.service)} label for ${m(chosen.rate)}?${stt.test ? " (test mode: not charged)" : " It's paid from your EasyPost wallet."}`)) return;
        by.disabled = true; by.textContent = "Buying label…";
        try {
          const res = await A().api.ship({ action: "buy", inquiry_id: r.id, shipment_id: shipment.shipment_id, rate_id: chosen.id });
          const s = res.shipment; r.tracking = s.tracking; if (!["shipped", "delivered", "archived"].includes(r.status)) r.status = "shipped";
          $("[data-out]").innerHTML = `<div class="mny-box" style="padding:14px;text-align:center;margin-top:12px">
              <div style="font-size:16px;font-weight:600">Label ready ✓</div>
              <div style="font-size:13px;color:var(--muted);margin:4px 0 12px">${esc(s.carrier)} ${esc(svc(s.service))} · tracking ${esc(s.tracking)}</div>
              ${s.label_url ? `<a class="mny-go" data-printnew style="display:block;text-decoration:none;margin-top:0" href="${esc(s.label_url)}" target="_blank" rel="noopener">Print label</a>` : ""}
              ${r.email ? `<button class="tool-btn" data-mailtrack style="margin-top:10px">✉ Email the tracking link to ${esc((r.name || "the customer").split(" ")[0])}</button>` : ""}
            </div>`;
          const pn = $("[data-printnew]"); if (pn) pn.onclick = (ev) => { ev.preventDefault(); printLabel(s, done); };
          $("[data-rates]").remove(); done && done(); A().rerender && A().rerender();
          // the label is bought: nothing to cancel any more
          w.querySelector("[data-close]").textContent = "Done";
          $("[data-out]").insertAdjacentHTML("beforeend", `<button class="mny-go" data-finish style="margin-top:14px">Done</button>`);
          $("[data-finish]").onclick = () => w.remove();
          const mt = $("[data-mailtrack]");
          if (mt) mt.onclick = async () => {
            mt.disabled = true; mt.textContent = "Sending…";
            const link = trackUrl(s.carrier, s.tracking), first = (r.name || "").trim().split(/\s+/)[0] || "there";
            try {
              await A().api.gmail({ action: "send", inquiry_id: r.id, text: `Hi ${first},\n\nGreat news: your platter is on its way! It's shipping with ${s.carrier} (${svc(s.service)}).\n\nTracking number: ${s.tracking}\nTrack it here: ${link}\n\nThank you so much!\nEleni` });
              mt.textContent = "Tracking link sent ✓"; A().reloadThread && A().reloadThread(r.id);
            } catch (err) { toast(err.message || "Couldn't send"); mt.disabled = false; mt.textContent = "Try again"; }
          };
        } catch (err) { toast(err.message || "Couldn't buy the label"); by.disabled = false; by.textContent = `Buy label · ${m(chosen.rate)}`; }
      }
    });
  }

  // "GroundAdvantage" / "FEDEX_GROUND" → "Ground Advantage" / "Ground"
  function svc(name) {
    return String(name || "").replace(/^(FEDEX|UPS)_/i, "").replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  }
  function trackUrl(carrier, code) {
    const c = String(carrier || "").toUpperCase(), t = encodeURIComponent(code);
    if (c.includes("UPS")) return `https://www.ups.com/track?tracknum=${t}`;
    if (c.includes("FEDEX")) return `https://www.fedex.com/fedextrack/?trknbr=${t}`;
    if (c.includes("DHL")) return `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${t}`;
    return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${t}`;
  }

  window.HPP_SHIP = { load };
  const m0 = location.hash.match(/^#\/o\/(.+)$/), box0 = document.getElementById("ship-box");
  if (m0 && box0 && A()) { const r0 = A().rows().find((x) => String(x.id) === decodeURIComponent(m0[1])); if (r0) load(r0, box0); }
})();
