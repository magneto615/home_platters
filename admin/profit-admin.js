// Profit screen (Settings → Profit): what each paid order earned after costs, 
// Costs (blanks, stands, supplies per shipment, card fee) are typed in on #/profit/costs
// and kept in the business_costs table (signed-in users only).
// An order counts once it's paid in full, in the month its last payment came in.
(() => {
  "use strict";
  const A = window.HPP_ADMIN;
  if (!A) return;
  const { api, esc, toast, $ } = A;
  const DEFAULTS = { products: {}, addons: {}, supplies: [], overhead: [], card_pct: 2.9, card_fixed: 0.3 };
  const PERIODS = [["month", "This month"], ["last", "Last month"], ["year", "This year"], ["all", "All time"]];
  let period = "month";
  try { period = localStorage.getItem("hpp-profit-period") || "month"; } catch {}
  let data = null;   // { orders, payments, invoices, shipments, costs, products, addons }

  const css = document.createElement("style");
  css.textContent = `
    .pf-wrap { padding-top: 6px; }
    .pf-range { display: grid; grid-template-columns: repeat(4, auto); max-width: 420px; background: var(--beige); border-radius: 10px; padding: 3px; margin: 6px 0 4px; }
    .pf-range button { border: 0; background: none; padding: 7px 4px; white-space: nowrap; border-radius: 8px; font-size: 13px; font-weight: 600; color: var(--muted); cursor: pointer; }
    .pf-range button[aria-pressed="true"] { background: #fff; color: var(--ink); box-shadow: 0 1px 3px rgba(0,0,0,.12); }
    .pf-tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 12px 0; }
    .pf-tile { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 12px; min-width: 0; }
    .pf-tile .n { font-family: "Cormorant Garamond", Georgia, serif; font-size: 28px; font-weight: 600; line-height: 1.1; color: var(--ink); white-space: nowrap; }
    .pf-tile .n.neg { color: #B42318; }
    .pf-tile .l { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; font-weight: 600; }
    .pf-card { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 14px; margin: 10px 0 16px; }
    .pf-card h3 { font-family: Montserrat, sans-serif; font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); margin: 0 0 8px; }
    .pf-line { display: flex; gap: 10px; padding: 7px 0; font-size: 14px; border-bottom: 1px solid var(--line); }
    .pf-line:last-child { border-bottom: 0; }
    .pf-line .k { flex: 1; min-width: 0; }
    .pf-line .k small { display: block; color: var(--muted); font-size: 12px; }
    .pf-line .v { font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
    .pf-line.minus .v { color: var(--ink2); }
    .pf-line.total { font-weight: 700; border-top: 2px solid var(--ink); border-bottom: 0; margin-top: 2px; }
    .pf-line.total .v.neg, .pf-neg { color: #B42318; }
    .pf-line.dim { color: var(--muted); font-size: 13px; }
    .pf-note { font-size: 12px; color: var(--muted); margin: 6px 2px 0; line-height: 1.5; }
    .pf-warn { background: #FFF6E5; border: 1px solid #F1D9A8; color: #7A5200; border-radius: 12px; padding: 10px 12px; font-size: 13px; margin: 10px 0; line-height: 1.45; }
    .pf-warn a, .pf-note a { color: inherit; font-weight: 600; }
    .pf-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .pf-table th { text-align: left; color: var(--muted); font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; padding: 6px 4px; border-bottom: 1px solid var(--line); }
    .pf-table td { padding: 8px 4px; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; vertical-align: top; }
    .pf-table tr:last-child td { border-bottom: 0; }
    .pf-table td:not(:first-child), .pf-table th:not(:first-child) { text-align: right; white-space: nowrap; }
    .pf-table td small { display: block; white-space: normal; color: var(--muted); font-size: 11px; }
    .pf-table tr[data-order] { cursor: pointer; }
    .pf-empty { color: var(--muted); font-size: 14px; padding: 6px 0; }
    .pf-cost-row { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--line); }
    .pf-cost-row:last-child { border-bottom: 0; }
    .pf-cost-row .nm { flex: 1; min-width: 0; font-size: 15px; }
    .pf-cost-row .nm small { display: block; color: var(--muted); font-size: 12px; }
    .pf-cost-row input, .pf-cost-row select { border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; font-size: 16px; background: #fff; min-width: 0; }
    .pf-cost-row input.amt { width: 92px; text-align: right; flex: none; }
    .pf-cost-row input.lbl { flex: 1; }
    .pf-cost-row select { flex: none; }
    .pf-cost-row input.dt { width: 150px; flex: none; }
    .pf-cost-row .rm { border: 0; background: none; color: var(--muted); font-size: 16px; cursor: pointer; padding: 6px; flex: none; }
    .pf-ovh { flex-wrap: wrap; }
    .pf-ovh .lbl { flex-basis: 100% !important; }
    .pf-add { display: block; width: 100%; border: 0; background: none; padding: 12px 0; text-align: left; color: var(--gold); font-weight: 600; cursor: pointer; font-size: 14px; }
  `;
  document.head.appendChild(css);

  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const num = (v) => { const n = Number(String(v ?? "").replace(/[$,\s]/g, "")); return Number.isFinite(n) && n > 0 ? n : 0; };
  const m = (n) => { const v = r2(n); return (v < 0 ? "−$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const m0 = (n) => { const v = Math.round(Number(n) || 0); return (v < 0 ? "−$" : "$") + Math.abs(v).toLocaleString("en-US"); };
  const costsOf = (c) => ({ ...DEFAULTS, ...(c || {}), products: { ...(c && c.products) }, addons: { ...(c && c.addons) },
    supplies: [...((c && c.supplies) || [])], overhead: [...((c && c.overhead) || [])] });
  const monthStart = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
  const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
  const shortDay = (d) => new Date(d).toLocaleDateString([], { month: "short", day: "numeric" });

  // ---------- plates vs invoices ----------
  const plates = (o) => (Array.isArray(o.pieces) && o.pieces.length ? o.pieces : [{ platter: o.platter, stand: o.stand }]);
  // a platter name or invoice line → its shape: "9", "11", "oval", "rect", "wavy" (null if it isn't a platter)
  const shapeOf = (t) => {
    const s = String(t || "").toLowerCase();
    if (/stand|ship|tax|discount|fee|deposit|balance/.test(s)) return null;
    if (/oval/.test(s)) return "oval"; if (/rect/.test(s)) return "rect"; if (/wav/.test(s)) return "wavy";
    if (/(^|[^\d$.])11(?!\d)/.test(s) && !/x\s*11|11\s*x/.test(s)) return "11";
    if (/(^|[^\d$.])9(?!\d)/.test(s)) return "9";
    return /plate|platter/.test(s) ? "?" : null;
  };
  const SHAPE_NAME = { 9: '9" plate', 11: '11" plate', oval: "oval", rect: "rectangle", wavy: "wavy", "?": "platter" };
  // the plates the invoices charged for. A final invoice made in the app repeats the deposit invoice's lines,
  // so only the latest app invoice counts; invoices made in Stripe itself are each their own charge.
  function invoicedShapes(iv) {
    const app = iv.filter((i) => i.source !== "stripe"), list = iv.filter((i) => i.source === "stripe").concat(app.length ? [app[app.length - 1]] : []);
    const out = [];
    for (const inv of list) for (const l of Array.isArray(inv.items) ? inv.items : []) {
      const sh = shapeOf(l.label), amt = Number(l.amount) || 0; if (!sh || amt <= 0) continue;
      const x = String(l.label).match(/[×x]\s*(\d+)\s*$/);
      const prod = data.products.find((p) => shapeOf(p.name) === sh), unit = prod ? Number(prod.price) : 0;
      const n = x ? Number(x[1]) : unit > 0 ? Math.max(1, Math.floor(amt / unit + 0.25)) : 1;
      for (let k = 0; k < n; k++) out.push(sh);
    }
    return out;
  }
  // what the order's invoices ask for in all (same rule: Stripe invoices each count, plus the latest app invoice)
  function invoicedTotal(iv) {
    const app = iv.filter((i) => i.source !== "stripe");
    return r2(iv.filter((i) => i.source === "stripe").concat(app.length ? [app[app.length - 1]] : []).reduce((a, i) => a + (Number(i.total) || 0), 0));
  }
  // An invoice that covers several orders (covers: [{ id, weight }]) becomes one invoice per order, each with that
  // order's part of the amounts, and so does every payment on it. "whole" keeps the original for the plate check.
  function perOrder(d) {
    const byId = Object.fromEntries(d.invoices.map((i) => [i.id, i]));
    const parts = (i) => { const c = i && i.covers && i.covers.length > 1 ? i.covers : null; if (!c) return null;
      const sum = c.reduce((a, x) => a + x.weight, 0); return c.map((x) => ({ id: x.id, share: x.weight / sum })); };
    return {
      invoices: d.invoices.flatMap((i) => { const ps = parts(i); if (!ps) return [i];
        return ps.map(({ id, share }) => ({ ...i, inquiry_id: id, whole: i, total: Number(i.total) * share, tax_amount: i.tax_amount == null ? null : Number(i.tax_amount) * share,
          items: (Array.isArray(i.items) ? i.items : []).map((l) => ({ ...l, amount: Number(l.amount) * share })) })); }),
      payments: d.payments.flatMap((p) => { const ps = parts(byId[p.invoice_id]); return ps ? ps.map(({ id, share }) => ({ ...p, inquiry_id: id, amount: Number(p.amount) * share, share })) : [p]; }),
    };
  }
  // the card fee on a payment; its fixed part is shared too when the payment covers several orders
  const cardFee = (p, c) => Number(p.amount) * (Number(c.card_pct) || 0) / 100 + (Number(c.card_fixed) || 0) * (p.share || 1);
  // every order that shares an invoice with this one (itself included)
  function together(o) {
    const ids = new Set([o.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const i of data.invoices) if (i.whole && ids.has(i.inquiry_id)) for (const c of i.whole.covers) if (!ids.has(c.id)) { ids.add(c.id); grew = true; }
    }
    return data.orders.filter((x) => ids.has(x.id));
  }
  // a short warning when the order's plates and what was invoiced don't match (count or sizes).
  // Orders on a shared invoice are checked together.
  function plateCheck(o, iv) {
    const all = together(o), many = all.length > 1;
    if (many) {
      // each order's own list first (only the latest app invoice counts), then every invoice once, with its full amounts
      const use = all.flatMap((x) => {
        const l = data.invoices.filter((i) => i.inquiry_id === x.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
        return l.filter((i) => i.source === "stripe").concat(l.filter((i) => i.source !== "stripe").slice(-1));
      });
      iv = [...new Map(use.map((i) => [i.id, i.whole || i])).values()];
    }
    const inv = many ? iv.flatMap((i) => invoicedShapes([i])) : invoicedShapes(iv); if (!inv.length) return "";
    const mine = all.flatMap(plates).flatMap((p) => Array(Math.max(1, Number(p.qty) || 1)).fill(shapeOf(p.platter) || "?"));
    if (inv.length !== mine.length) return `invoice has ${inv.length} plate${inv.length === 1 ? "" : "s"}, ${many ? `its ${all.length} orders have` : "order has"} ${mine.length}`;
    const a = mine.slice().sort().join(), b = inv.slice().sort().join();
    if (a === b || inv.includes("?") || mine.includes("?")) return "";
    const extra = inv.filter((x) => { const i = mine.indexOf(x); if (i < 0) return true; mine.splice(i, 1); return false; });
    return `invoice says ${extra.map((x) => SHAPE_NAME[x]).join(", ")}`;
  }

  // ---------- the numbers ----------
  function orderBreakdown(c) {
    const pays = {}, invs = {}, ships = {};
    for (const p of data.payments) (pays[p.inquiry_id] = pays[p.inquiry_id] || []).push(p);
    for (const i of data.invoices) (invs[i.inquiry_id] = invs[i.inquiry_id] || []).push(i);
    for (const s of data.shipments) if (s.inquiry_id) (ships[s.inquiry_id] = ships[s.inquiry_id] || []).push(s);
    const perShip = c.supplies.reduce((a, x) => a + num(x.amount), 0);   // box, card… for each shipment
    const done = [], open = [];
    for (const o of data.orders) {
      const ps = pays[o.id]; if (!ps || !ps.length) continue;
      const paid = r2(ps.reduce((a, p) => a + Number(p.amount), 0));
      const iv = (invs[o.id] || []).slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      const latest = iv[iv.length - 1];
      const openInv = iv.some((i) => i.status === "sent");
      const full = !openInv && (!latest || paid >= Number(latest.total) - 0.01);
      const last = ps.reduce((a, p) => (String(p.paid_at) > a ? String(p.paid_at) : a), "");
      if (!full) { open.push({ o, paid, last }); continue; }
      // Each payment is split by the invoice it paid (cash with no invoice: the order's latest invoice made in the app):
      // the sales tax part and the shipping part come out of sales. Shipping is passed on to the customer,
      // so it's set against the label cost instead.
      const byId = Object.fromEntries(iv.map((i) => [i.id, i]));
      const appInv = iv.filter((i) => i.source !== "stripe").pop() || latest;
      let tax = 0, shipIn = 0;
      for (const p of ps) {
        const inv = (p.invoice_id && byId[p.invoice_id]) || appInv;
        const t = inv ? Number(inv.total) : 0; if (!(t > 0)) continue;
        const lines = Array.isArray(inv.items) ? inv.items : [];
        const shipLine = lines.filter((l) => /shipping/i.test(l.label || "") && Number(l.amount) > 0).reduce((a, l) => a + Number(l.amount), 0);
        // invoices synced from Stripe before Dec 14, 2026 have no tax amount: whatever the total is above its lines is tax
        const invTax = inv.tax_amount != null ? Number(inv.tax_amount) : Math.max(0, t - lines.reduce((a, l) => a + (Number(l.amount) || 0), 0));
        const share = Math.min(1, Number(p.amount) / t);
        tax += invTax * share; shipIn += shipLine * share;
      }
      tax = r2(tax); shipIn = r2(shipIn);
      const card = r2(ps.filter((p) => p.method === "stripe").reduce((a, p) => a + cardFee(p, c), 0));
      const shipBought = r2((ships[o.id] || []).filter((s) => s.status !== "refunded" && Number(s.rate) > 0).reduce((a, s) => a + Number(s.rate), 0));
      const isSet = (map, k) => map[k] != null && map[k] !== "";
      let pieces = 0, blank = 0, stand = 0, missing = false;
      // the order's plates (an order with no plates list is one plate), each counted exactly
      for (const pc of plates(o)) {
        const q = Math.max(1, Number(pc.qty) || 1), sn = pc.stand && pc.stand !== "none" ? pc.stand : null;
        pieces += q; blank += num(c.products[pc.platter]) * q; stand += sn ? num(c.addons[sn]) * q : 0;
        if (!pc.platter || !isSet(c.products, pc.platter) || (sn && !isSet(c.addons, sn))) missing = true;
      }
      blank = r2(blank); stand = r2(stand);
      // shipping charged but no label bought in the app (e.g. paid at the post office): count the label at what the customer paid
      let ship = shipBought, noLabel = false;
      // (orders on one invoice may go out under one label, so a label on any of them counts)
      if (!together(o).some((x) => (ships[x.id] || []).some((s) => s.status !== "refunded" && Number(s.rate) > 0)) && shipIn > 0) { ship = shipIn; noLabel = true; }
      const owed = iv.length ? invoicedTotal(iv) : 0;
      const check = [plateCheck(o, iv), owed > 0 && paid > owed + 0.5 ? `paid ${m(paid - owed)} more than invoiced, check for a double payment` : ""].filter(Boolean).join(" · ");
      const sales = r2(paid - tax);   // everything that came in except sales tax (shipping charged included)
      // one set of supplies per shipping label bought (voided ones left out); one set if there's no label
      const shipments = Math.max(1, (ships[o.id] || []).filter((s) => s.status !== "refunded" && Number(s.rate) > 0).length);
      const supplies = r2(perShip * shipments);
      const costs = r2(blank + stand + supplies + ship + card);
      done.push({ o, pieces, shipments, paid, tax, sales, blank, stand, supplies, ship, shipIn, card, costs, profit: r2(sales - costs), last: new Date(last), missing, noLabel, check });
    }
    return { done, open };
  }

  // Orders not archived and not paid in full yet (New included): what they should earn.
  // Sales = what the invoices ask for without sales tax, or the order's price, or the website prices of its plates and stands.
  // Costs as for paid orders; card fees assume what's still owed is paid by card.
  function expected(c, doneIds) {
    const perShip = c.supplies.reduce((a, x) => a + num(x.amount), 0);
    const fee = (amt) => amt > 0 ? amt * (Number(c.card_pct) || 0) / 100 + (Number(c.card_fixed) || 0) : 0;
    const out = [];
    for (const o of data.orders) {
      if (doneIds.has(o.id) || o.status === "archived") continue;   // every order that isn't archived (Chris, Dec 15)
      const iv = data.invoices.filter((i) => i.inquiry_id === o.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      const ps = data.payments.filter((p) => p.inquiry_id === o.id);
      const paid = r2(ps.reduce((a, p) => a + Number(p.amount), 0));
      const sh = data.shipments.filter((x) => x.inquiry_id === o.id && x.status !== "refunded" && Number(x.rate) > 0);
      let blank = 0, stand = 0, list = 0, missing = false;
      for (const pc of plates(o)) {
        const q = Math.max(1, Number(pc.qty) || 1), sn = pc.stand && pc.stand !== "none" ? pc.stand : null;
        blank += num(c.products[pc.platter]) * q; stand += sn ? num(c.addons[sn]) * q : 0;
        list += ((priceOf(pc.platter) || 0) + (sn ? Number((data.addons.find((a) => a.name === sn) || {}).price) || 0 : 0)) * q;
        if (!pc.platter || priceOf(pc.platter) == null) missing = true;
      }
      let sales, owed, shipIn = 0, from;
      if (iv.length) {
        const app = iv.filter((i) => i.source !== "stripe"), use = iv.filter((i) => i.source === "stripe").concat(app.length ? [app[app.length - 1]] : []);
        owed = use.reduce((a, i) => a + (Number(i.total) || 0), 0);
        const tax = use.reduce((a, i) => { const lines = Array.isArray(i.items) ? i.items : [];
          return a + (i.tax_amount != null ? Number(i.tax_amount) : Math.max(0, Number(i.total) - lines.reduce((b, l) => b + (Number(l.amount) || 0), 0))); }, 0);
        shipIn = use.reduce((a, i) => a + (Array.isArray(i.items) ? i.items : []).filter((l) => /shipping/i.test(l.label || "") && Number(l.amount) > 0).reduce((b, l) => b + Number(l.amount), 0), 0);
        sales = owed - tax; from = "invoice";
      } else if (Number(o.price) > 0) { sales = owed = Number(o.price); from = "order price"; }
      else { sales = owed = list; from = "website prices"; }
      const ship = sh.reduce((a, x) => a + Number(x.rate), 0) || shipIn;
      const supplies = perShip * Math.max(1, sh.length);
      const card = ps.filter((p) => p.method === "stripe").reduce((a, p) => a + cardFee(p, c), 0) + fee(r2(owed - paid));
      const costs = r2(blank + stand + supplies + ship + card);
      out.push({ o, from, paid, sales: r2(sales), costs, profit: r2(sales - costs), missing });
    }
    return out;
  }

  function periodRange(firstMonth) {
    const now = new Date(), thisM = monthStart(now);
    if (period === "last") return { from: addMonths(thisM, -1), to: thisM };
    if (period === "year") return { from: new Date(now.getFullYear(), 0, 1), to: addMonths(thisM, 1) };
    if (period === "all") return { from: firstMonth || thisM, to: addMonths(thisM, 1) };
    return { from: thisM, to: addMonths(thisM, 1) };
  }

  // Monthly and yearly costs count for every month in the period (from the first paid order on);
  // one-time costs count in the period their date falls in.
  function overheadFor(c, from, to, firstMonth) {
    let months = 0;
    const start = firstMonth && firstMonth > from ? firstMonth : from;
    for (let d = monthStart(start); d < to; d = addMonths(d, 1)) months++;
    const items = c.overhead.map((x) => {
      const a = num(x.amount);
      if (x.every === "once") { const d = x.date ? new Date(x.date + "T12:00:00") : null; return { label: x.label, amount: d && d >= from && d < to ? a : 0 }; }
      return { label: x.label, amount: r2(x.every === "year" ? a / 12 * months : a * months) };
    }).filter((x) => x.amount > 0);
    return { items, total: r2(items.reduce((a, x) => a + x.amount, 0)), months };
  }

  // ---------- main screen ----------
  async function load(force) {
    if (data && !force) return data;
    const [d, pr] = await Promise.all([api.profitData(), api.prices ? api.prices() : { products: [], addons: [] }]);
    data = { ...d, ...perOrder(d), costs: costsOf(d.costs), products: pr.products || [], addons: pr.addons || [] };
    return data;
  }

  function productNames() {
    // the products on the website, plus any platter name used on an order
    const names = new Set(data.products.flatMap((p) => (p.options && p.options.length ? p.options : [p.name])));
    data.orders.forEach((o) => { if (o.platter) names.add(o.platter); (o.pieces || []).forEach((pc) => pc.platter && names.add(pc.platter)); });
    return [...names];
  }
  function standNames() {
    const names = new Set(data.addons.map((a) => a.name));
    data.orders.forEach((o) => { [o, ...(o.pieces || [])].forEach((x) => { if (x.stand && x.stand !== "none") names.add(x.stand); }); });
    return [...names];
  }
  function priceOf(name) {
    const p = data.products.find((x) => x.name === name || (x.options || []).includes(name));
    return p ? Number(p.price) : null;
  }

  async function render() {
    const view = $("view");
    if (!data) view.innerHTML = `<div class="empty"><div>Loading…</div></div>`;
    try { await load(); } catch (e) { view.innerHTML = `<div class="empty"><h2>Couldn't load</h2><div>${esc(e.message || "Check your connection, then tap refresh.")}</div></div>`; return; }
    if (location.hash === "#/profit/costs") { renderCosts(); return; }
    if (location.hash !== "#/profit") return;
    const c = data.costs;
    const { done, open } = orderBreakdown(c);
    const firstMonth = done.length ? monthStart(new Date(Math.min(...done.map((x) => x.last)))) : null;
    const { from, to } = periodRange(firstMonth);
    const inP = done.filter((x) => x.last >= from && x.last < to).sort((a, b) => b.last - a.last);
    const sum = (k) => r2(inP.reduce((a, x) => a + x[k], 0));
    const sales = sum("sales"), blanks = r2(sum("blank") + sum("stand")), supplies = sum("supplies"), ship = sum("ship"), shipIn = sum("shipIn"), card = sum("card"), tax = sum("tax");
    // overhead isn't part of this screen (Chris, Dec 15)
    const profit = r2(sales - blanks - supplies - ship - card);
    const noCosts = !Object.values(c.products).some((v) => v !== "" && v != null) && !c.supplies.length;
    const missing = inP.filter((x) => x.missing).length;
    const openPaid = r2(open.reduce((a, x) => a + x.paid, 0));
    const pct = sales ? Math.round(profit / sales * 100) : 0;
    const line = (k, v, cls = "", sub = "") => `<div class="pf-line ${cls}"><span class="k">${k}${sub ? `<small>${sub}</small>` : ""}</span><span class="v">${v}</span></div>`;

    view.innerHTML = `
      <div class="pf-wrap">
        <div class="pf-range" role="group" aria-label="Time period">
          ${PERIODS.map(([k, l]) => `<button type="button" data-period="${k}" aria-pressed="${k === period}">${l}</button>`).join("")}
        </div>
        ${noCosts ? `<div class="pf-warn">No costs entered yet, so profit is the same as sales. <a href="#/profit/costs">Enter your costs</a> to see the real numbers.</div>`
          : missing ? `<div class="pf-warn">${missing} order${missing === 1 ? " has a platter or stand" : "s have a platter or stand"} with no cost set, so ${missing === 1 ? "its" : "their"} profit is too high. <a href="#/profit/costs">Add the missing costs</a>.</div>` : ""}

        <div class="pf-tiles">
          <div class="pf-tile"><div class="n">${m0(sales)}</div><div class="l">Sales</div></div>
          <div class="pf-tile"><div class="n">${m0(sales - profit)}</div><div class="l">Costs</div></div>
          <div class="pf-tile"><div class="n ${profit < 0 ? "neg" : ""}">${m0(profit)}</div><div class="l">Profit${sales ? " · " + pct + "%" : ""}</div></div>
        </div>

        <div class="pf-card">
          <h3>Breakdown</h3>
          ${line("Sales", m(sales), "", `${inP.length} paid order${inP.length === 1 ? "" : "s"}: all money in except sales tax${shipIn ? ` (includes ${m(shipIn)} shipping charged)` : ""}`)}
          ${line("Supplies", "−" + m(r2(blanks + supplies)), "minus", `Plates &amp; stands ${m(blanks)} · box &amp; card ${m(supplies)}`)}
          ${line("Shipping", "−" + m(ship), "minus", "Labels")}
          ${line("Credit card fees", "−" + m(card), "minus", `${Number(c.card_pct) || 0}% + ${m(Number(c.card_fixed) || 0)} per card payment`)}
          <div class="pf-line total"><span class="k">Profit</span><span class="v ${profit < 0 ? "neg" : ""}">${m(profit)}</span></div>
          ${line("Sales tax", m(tax), "", "Collected for the state, not part of sales or profit")}
          ${openPaid ? line(`Deposits on ${open.length} unfinished order${open.length === 1 ? "" : "s"} (counted once paid in full)`, m(openPaid), "dim") : ""}
        </div>

        <div class="pf-card">
          <h3>Orders</h3>
          ${inP.length ? `<table class="pf-table"><thead><tr><th>Order</th><th>Sales</th><th>Costs</th><th>Profit</th></tr></thead><tbody>
            ${inP.map((x) => `<tr data-order="${esc(x.o.id)}"><td>${esc(x.o.name || "Order")}<small>${esc(shortDay(x.last))} · ${esc((window.HPP_ADMIN && window.HPP_ADMIN.piecesText ? window.HPP_ADMIN.piecesText(x.o) : x.o.platter) || "No platter")}${x.missing ? ' · <span class="pf-neg">cost missing</span>' : ""}${x.check ? ` · <span class="pf-neg">${esc(x.check)}</span>` : ""}<br>${[x.blank + x.stand ? "blank " + m(x.blank + x.stand) + (x.pieces > 1 ? ` (${x.pieces} pieces)` : "") : "", x.supplies ? "supplies " + m(x.supplies) + (x.shipments > 1 ? ` (${x.shipments} shipments)` : "") : "", x.ship ? `label ${m(x.ship)}${x.noLabel ? " (not bought in the app: counted at the shipping charged)" : ""}` : "", x.card ? "card fee " + m(x.card) : ""].filter(Boolean).join(" · ")}</small></td>
              <td>${m(x.sales)}</td><td>${m(x.costs)}</td>
              <td class="${x.profit < 0 ? "pf-neg" : ""}">${m(x.profit)}</td></tr>`).join("")}
            </tbody></table>` : `<div class="pf-empty">No orders paid in full in this period.</div>`}
          <p class="pf-note">An order counts once it's paid in full, in the month its last payment came in. Sales include the shipping the customer paid; costs include the label. Each plate on the order's Plates list is counted. If its invoices charged for a different number or size of plates, the order is marked in red so you can fix the Plates list. It's also marked when more was paid than the invoices asked for, which usually means a payment was recorded twice. When shipping was charged but no label was bought in the app, the label is counted at what the customer paid.</p>
        </div>

        ${(() => {
          const ex = expected(c, new Set(done.map((x) => x.o.id)));
          if (!ex.length) return "";
          const t = (k) => r2(ex.reduce((a, x) => a + x[k], 0));
          const label = { new: "New", quoted: "Invoiced", painting: "Painting", shipped: "Shipped", delivered: "Delivered" };
          return `<div class="pf-card">
          <h3>Expected from open orders</h3>
          <div class="pf-tiles" style="margin-top:4px">
            <div class="pf-tile"><div class="n">${m0(t("sales"))}</div><div class="l">Sales</div></div>
            <div class="pf-tile"><div class="n">${m0(t("costs"))}</div><div class="l">Costs</div></div>
            <div class="pf-tile"><div class="n ${t("profit") < 0 ? "neg" : ""}">${m0(t("profit"))}</div><div class="l">Profit</div></div>
          </div>
          <table class="pf-table"><thead><tr><th>Order</th><th>Sales</th><th>Costs</th><th>Profit</th></tr></thead><tbody>
          ${ex.map((x) => `<tr data-order="${esc(x.o.id)}"><td>${esc(x.o.name || "Order")}<small>${esc(label[x.o.status] || "")} · ${esc((window.HPP_ADMIN && window.HPP_ADMIN.piecesText ? window.HPP_ADMIN.piecesText(x.o) : x.o.platter) || "No platter")}<br>from the ${esc(x.from)}${x.paid ? ` · ${m(x.paid)} paid so far` : ""}${x.missing && x.from === "website prices" ? ' · <span class="pf-neg">no price</span>' : ""}</small></td>
            <td>${m(x.sales)}</td><td>${m(x.costs)}</td><td class="${x.profit < 0 ? "pf-neg" : ""}">${m(x.profit)}</td></tr>`).join("")}
          </tbody></table>
          <p class="pf-note">Every order that isn't archived and isn't paid in full, New ones included. Sales come from the invoice (without sales tax), or the order's price, or the website prices of its plates and stands. Costs are worked out the same way as paid orders, assuming the rest is paid by card. This isn't in the totals above.</p>
        </div>`;
        })()}

        <div class="pf-card">
          <h3>Per piece, at today's prices</h3>
          ${perPiece(c)}
          <p class="pf-note">Website price minus the blank, box &amp; card and the card fee. Shipping isn't included.</p>
        </div>

        <button type="button" class="btn" data-goto-costs>Edit costs</button>
        <p class="pf-note" style="text-align:center;margin-top:10px">${noCosts ? "" : "Costs are only seen in this app, never on the website."}</p>
      </div>`;
    (window.HPP_SCROLL_TOP || (() => window.scrollTo(0, 0)))();
  }

  function perPiece(c) {
    const supplies = c.supplies.reduce((a, x) => a + num(x.amount), 0);
    const fee = (p) => p * (Number(c.card_pct) || 0) / 100 + (Number(c.card_fixed) || 0);
    const rows = [];
    for (const p of data.products) for (const name of (p.options && p.options.length ? p.options : [p.name])) {
      const price = Number(p.price); if (!(price > 0)) continue;
      const set = c.products[name] != null && c.products[name] !== "";
      const profit = r2(price - num(c.products[name]) - supplies - fee(price));
      rows.push(`<tr><td>${esc(name)}<small>${set ? "blank " + m(num(c.products[name])) : '<span class="pf-neg">no blank cost</span>'}</small></td><td>${m(price)}</td><td class="${profit < 0 ? "pf-neg" : ""}">${m(profit)}<small>${Math.round(profit / price * 100)}%</small></td></tr>`);
    }
    for (const a of data.addons) {
      const price = Number(a.price); if (!(price > 0)) continue;
      const set = c.addons[a.name] != null && c.addons[a.name] !== "";
      const profit = r2(price - num(c.addons[a.name]));
      rows.push(`<tr><td>${esc(a.name)}<small>${set ? "costs " + m(num(c.addons[a.name])) : '<span class="pf-neg">no cost</span>'}</small></td><td>${m(price)}</td><td class="${profit < 0 ? "pf-neg" : ""}">${m(profit)}<small>${Math.round(profit / price * 100)}%</small></td></tr>`);
    }
    return rows.length ? `<table class="pf-table"><thead><tr><th>Item</th><th>Price</th><th>Profit</th></tr></thead><tbody>${rows.join("")}</tbody></table>` : `<div class="pf-empty">No products yet.</div>`;
  }

  // ---------- costs editor ----------
  let draft = null;
  function renderCosts() {
    if (!draft) draft = costsOf(data.costs);
    const c = draft;
    const val = (v) => (v == null || v === "" ? "" : esc(v));
    const prodRow = (name, kind) => {
      const price = kind === "products" ? priceOf(name) : (data.addons.find((a) => a.name === name) || {}).price;
      return `<div class="pf-cost-row"><span class="nm">${esc(name)}${price != null ? `<small>Sells for ${m(price)}</small>` : ""}</span>
        <input class="amt" inputmode="decimal" placeholder="$0" data-cost="${kind}" data-name="${esc(name)}" value="${val(c[kind][name])}" aria-label="Cost of ${esc(name)}"></div>`;
    };
    $("view").innerHTML = `
      <form class="detail" id="pf-costs" autocomplete="off">
        <h2>Costs</h2>
        <p class="site-note">What you pay, not what you charge. Only people signed in to this app can see these.</p>

        <div class="section-title">Blanks (what each platter costs you)</div>
        <div class="section">${productNames().map((n) => prodRow(n, "products")).join("") || `<div class="pf-empty">No products yet.</div>`}</div>

        <div class="section-title">Stands</div>
        <div class="section">${standNames().map((n) => prodRow(n, "addons")).join("") || `<div class="pf-empty">No stands yet.</div>`}</div>

        <div class="section-title">Supplies for every shipment</div>
        <div class="section" data-list="supplies">
          ${c.supplies.map((x, i) => `<div class="pf-cost-row"><input class="lbl" data-sup="${i}" data-k="label" value="${val(x.label)}" placeholder="e.g. Paint &amp; varnish" aria-label="What">
            <input class="amt" inputmode="decimal" data-sup="${i}" data-k="amount" value="${val(x.amount)}" placeholder="$0" aria-label="Cost per order">
            <button type="button" class="rm" data-rm-sup="${i}" aria-label="Remove">✕</button></div>`).join("")}
          <button type="button" class="pf-add" data-add-sup>+ Add a supply</button>
        </div>
        <p class="site-note">Box, bubble wrap, tissue, thank-you card. Counted once for each shipping label bought, or once for an order with no label.</p>

        <div class="section-title">Card fees (Stripe)</div>
        <div class="section">
          <div class="pf-cost-row"><span class="nm">Percent of each card payment</span><input class="amt" inputmode="decimal" data-fee="card_pct" value="${val(c.card_pct)}" placeholder="2.9" aria-label="Percent"></div>
          <div class="pf-cost-row"><span class="nm">Plus, per payment</span><input class="amt" inputmode="decimal" data-fee="card_fixed" value="${val(c.card_fixed)}" placeholder="$0.30" aria-label="Fixed fee"></div>
        </div>
        <p class="site-note">Shipping labels and sales tax come from the orders automatically.</p>

        <div class="form-actions"><button class="btn" type="submit">Save</button></div>
      </form>`;
  }

  function readDraft(el) {
    const k = el.dataset.k, v = el.value;
    if (el.dataset.cost) draft[el.dataset.cost][el.dataset.name] = v.replace(/[^0-9.]/g, "");
    else if (el.dataset.sup != null) draft.supplies[Number(el.dataset.sup)][k] = k === "amount" ? v.replace(/[^0-9.]/g, "") : v;
    else if (el.dataset.ovh != null) draft.overhead[Number(el.dataset.ovh)][k] = k === "amount" ? v.replace(/[^0-9.]/g, "") : v;
    else if (el.dataset.fee) draft[el.dataset.fee] = v.replace(/[^0-9.]/g, "");
  }

  async function saveCosts(form) {
    const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v != null).map(([k, v]) => [k, r2(v)]));
    const costs = {
      products: clean(draft.products), addons: clean(draft.addons),
      supplies: draft.supplies.filter((x) => String(x.label || "").trim() || num(x.amount)).map((x) => ({ label: String(x.label || "").trim() || "Supplies", amount: r2(num(x.amount)) })),
      overhead: draft.overhead.filter((x) => String(x.label || "").trim() || num(x.amount)).map((x) => ({ label: String(x.label || "").trim() || "Other", amount: r2(num(x.amount)), every: x.every || "month", ...(x.every === "once" ? { date: x.date || new Date().toISOString().slice(0, 10) } : {}) })),
      card_pct: draft.card_pct === "" ? 0 : Number(draft.card_pct) || 0,
      card_fixed: draft.card_fixed === "" ? 0 : r2(draft.card_fixed),
    };
    if (costs.card_pct > 20) { toast("The card fee percent looks too high"); return; }
    const btn = form.querySelector('button[type="submit"]'); btn.disabled = true; btn.textContent = "Saving…";
    try {
      await api.saveCosts(costs);
      data.costs = costsOf(costs); draft = null;
      toast("Costs saved"); location.hash = "#/profit";
    } catch (e) { console.error(e); toast("Couldn't save. Check your connection and try again."); btn.disabled = false; btn.textContent = "Save"; }
  }

  // ---------- events ----------
  const here = () => location.hash.startsWith("#/profit");
  const view = $("view");
  view.addEventListener("click", (e) => {
    if (!here()) return;
    const t = e.target;
    const p = t.closest("[data-period]");
    if (p) { period = p.dataset.period; try { localStorage.setItem("hpp-profit-period", period); } catch {} render(); return; }
    if (t.closest("[data-goto-costs]")) { location.hash = "#/profit/costs"; return; }
    const o = t.closest("tr[data-order]"); if (o) { location.hash = "#/o/" + encodeURIComponent(o.dataset.order); return; }
    if (t.closest("[data-add-sup]")) { draft.supplies.push({ label: "", amount: "" }); renderCosts(); view.querySelector(`[data-sup="${draft.supplies.length - 1}"]`)?.focus(); return; }
    if (t.closest("[data-add-ovh]")) { draft.overhead.push({ label: "", amount: "", every: "month" }); renderCosts(); view.querySelector(`[data-ovh="${draft.overhead.length - 1}"]`)?.focus(); return; }
    const rs = t.closest("[data-rm-sup]"); if (rs) { draft.supplies.splice(Number(rs.dataset.rmSup), 1); renderCosts(); return; }
    const ro = t.closest("[data-rm-ovh]"); if (ro) { draft.overhead.splice(Number(ro.dataset.rmOvh), 1); renderCosts(); }
  });
  view.addEventListener("input", (e) => { if (location.hash === "#/profit/costs" && draft) readDraft(e.target); });
  view.addEventListener("change", (e) => {
    if (location.hash !== "#/profit/costs" || !draft) return;
    readDraft(e.target);
    if (e.target.dataset.k === "every") renderCosts();   // show or hide the date
  });
  view.addEventListener("submit", (e) => { if (e.target.id === "pf-costs") { e.preventDefault(); saveCosts(e.target); } });
  $("refresh").addEventListener("click", () => { if (here()) { data = null; draft = null; render(); } });

  // Opening the screen from Settings reloads the numbers; leaving the costs form drops unsaved edits
  window.HPP_PROFIT_VIEW = { render: (h) => { if (h === "#/profit") { data = null; draft = null; } render(); } };
  if (here()) A.rerender();
})();
