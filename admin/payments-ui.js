// Invoices & payments inside an order: send a Stripe invoice by email, record cash, see what's paid.
// Uses the app's helpers from window.HPP_ADMIN (api, esc, toast, reloadThread).
(() => {
  const A = () => window.HPP_ADMIN;
  const m = (n) => "$" + (Math.round(Number(n || 0) * 100) / 100).toFixed(2);
  const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
  const day = (d) => new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  // ---------- one invoice, several orders ----------
  // an invoice that covers several orders has covers: [{ id, weight }]; each order carries its part of the total and of every payment
  const covered = (i) => (i && i.covers && i.covers.length > 1 ? i.covers : null);
  const shareOf = (i, id) => { const c = covered(i); if (!c) return 1; const me = c.find((x) => x.id === id); return me ? me.weight / c.reduce((a, x) => a + x.weight, 0) : 0; };
  const paidBy = (data, id) => { const by = Object.fromEntries(data.invoices.map((i) => [i.id, i])); return r2(data.payments.reduce((a, p) => a + Number(p.amount) * shareOf(by[p.invoice_id], id), 0)); };
  const owedBy = (data, id) => r2(A().chargedInvoices(data.invoices).reduce((a, i) => a + Number(i.total) * shareOf(i, id), 0));
  const rowOf = (id) => A().rows().find((x) => x.id === id);
  const nameOf = (o) => (o && (o.name || o.email)) || "Order";
  const about = (o) => [A().piecesText ? A().piecesText(o) : o.platter, String(o.address || "").split(",")[0]].filter(Boolean).join(" · ");
  const lc = (s) => String(s || "").trim().toLowerCase();
  const sameCustomer = (a, b) => a.id !== b.id && ((lc(a.email) && lc(a.email) === lc(b.email)) || (lc(a.name) && lc(a.name) === lc(b.name)));
  // website price of an order's plates and stands (0 = unknown)
  const listPrice = async (o) => r2((await prefill(o)).reduce((a, l) => a + (Number(l.amount) || 0), 0));
  // split a total over weights to the cent; the last one takes the rounding
  const splitUp = (total, weights) => {
    const w = weights.every((x) => x > 0) ? weights : weights.map(() => 1), sum = w.reduce((a, x) => a + x, 0); let left = r2(total);
    return w.map((x, i) => { const v = i === w.length - 1 ? left : r2(total * x / sum); left = r2(left - v); return v; });
  };
  const orderRow = (o, on, extra = "") => `<label class="mny-ord"><input type="checkbox" data-ord="${A().esc(o.id)}" ${on ? "checked" : ""}>
    <span class="t">${A().esc(nameOf(o))}<small>${A().esc(about(o))}</small></span>${extra}</label>`;
  const orderPicker = (skip) => { const { esc } = A(), list = A().rows().filter((o) => o.status !== "archived" && !skip.has(o.id)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    return list.length ? `<select class="mny-more" data-more aria-label="Add another order"><option value="">+ Add another order…</option>${list.map((o) => `<option value="${esc(o.id)}">${esc([nameOf(o), about(o)].filter(Boolean).join(" · "))}</option>`).join("")}</select>` : ""; };

  let stripeStatus = null;
  const stripeReady = async () => {
    if (stripeStatus) return stripeStatus;
    try { stripeStatus = await A().api.pay({ action: "status" }); } catch { stripeStatus = { key: false, webhook: false }; }
    return stripeStatus;
  };

  const CSS = `
    .mny-tiles{display:flex;gap:8px;margin:2px 0 10px}
    .mny-tiles div{flex:1;background:#fff;border:1px solid var(--line);border-radius:14px;padding:10px 6px;text-align:center}
    .mny-tiles small{display:block;font-size:10px;letter-spacing:.8px;text-transform:uppercase;color:var(--muted)}
    .mny-tiles b{font-family:"Cormorant Garamond",Georgia,serif;font-size:26px;font-weight:600}
    .mny-pill{font-size:10px;font-weight:700;letter-spacing:.4px;padding:3px 9px;border-radius:99px;text-transform:uppercase;vertical-align:1px;margin-left:6px}
    .mny-paid{background:#E3F4E8;color:#1E7A3C}.mny-part{background:#FFF1D6;color:#9A6200}.mny-due{background:#FDE7E5;color:#B42318}
    .mny-list{background:#fff;border:1px solid var(--line);border-radius:14px;padding:2px 12px;margin-bottom:10px}
    .mny-it{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #F0ECE7;font-size:14px}
    .mny-it:last-child{border-bottom:0}
    .mny-ic{width:32px;height:32px;border-radius:9px;display:grid;place-items:center;color:#fff;font-size:15px;flex:none}
    .mny-it .t{flex:1;min-width:0}.mny-it .t small{display:block;color:var(--muted);font-size:12px}
    .mny-it .x{border:0;background:none;color:var(--muted);font-size:12px;padding:4px}
    .mny-it .cov{display:block;font-size:12px;color:var(--muted);margin-top:2px}.mny-it .cov a{color:var(--gold);font-weight:600}
    .mny-ord{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #F0ECE7;font-size:15px}
    .mny-ord input[type=checkbox]{width:20px;height:20px;flex:none;accent-color:#A8742A}
    .mny-ord .t{flex:1;min-width:0}.mny-ord .t small{display:block;color:var(--muted);font-size:12px}
    .mny-ord input.a{width:92px;flex:none;border:1px solid #d9d2cb;border-radius:10px;padding:8px 10px;font-size:16px;text-align:right;background:#fff;color:var(--ink)}
    .mny-more{width:100%;border:0;background:none;color:var(--gold);font-weight:600;font-size:14px;padding:12px 0;font-family:inherit}
    .mny-empty{color:var(--muted);font-size:14px;margin:2px 2px 10px}
    .mny-btns{display:grid;gap:8px;margin-bottom:14px}
    .mny-warn{background:#FFF6E5;border:1px solid #F1DDB4;border-radius:12px;padding:10px 12px;font-size:13px;margin-bottom:10px}
    .mny-sheet{position:fixed;inset:0;z-index:2000;background:#F8F6F3;display:flex;flex-direction:column;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);overflow:auto}
    .mny-top{display:flex;align-items:center;justify-content:space-between;padding:10px 14px}
    .mny-top b{font-family:"Cormorant Garamond",serif;font-size:22px;font-weight:600}
    .mny-top button{border:0;background:none;font-size:15px;color:#7a6f68;padding:8px;min-width:60px;text-align:left}
    .mny-body{padding:0 16px 20px}
    .mny-st{font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:var(--muted);margin:14px 4px 6px}
    .mny-box{background:#fff;border:1px solid var(--line);border-radius:14px;padding:4px 12px}
    .mny-line{display:flex;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid #F0ECE7}
    .mny-line:last-child{border-bottom:0}
    .mny-line input{border:0;background:none;font-size:16px;padding:6px 0;outline:none;min-width:0;color:var(--ink)}
    .mny-line .l{flex:1}.mny-line .a{width:88px;text-align:right}
    .mny-line .rm{border:0;background:none;color:var(--muted);font-size:16px;padding:4px 2px}
    .mny-add{border:0;background:none;color:var(--gold);font-weight:600;font-size:14px;padding:10px 0}
    .mny-adds{display:flex;gap:18px}
    .mny-calc{font-size:13px;color:#1E7A3C;white-space:nowrap}
    .mny-unit{display:flex;border:1px solid #d9d2cb;border-radius:8px;overflow:hidden;flex:none}
    .mny-unit button{border:0;background:#fff;width:30px;padding:5px 0;font-size:14px;color:#5d544e}
    .mny-unit button[aria-pressed="true"]{background:#3c3c3c;color:#fff}
    .mny-total{display:flex;justify-content:space-between;padding:10px 0;font-weight:600}
    .mny-seg{display:flex;border:1px solid #d9d2cb;border-radius:10px;overflow:hidden;margin:10px 0}
    .mny-seg button{flex:1;border:0;background:#fff;padding:9px 2px;font-size:13px;color:#5d544e}
    .mny-seg button[aria-pressed="true"]{background:#3c3c3c;color:#fff}
    .mny-field{display:block;font-size:12px;color:var(--muted);margin:10px 0}
    .mny-field input,.mny-field textarea{display:block;width:100%;margin-top:4px;padding:10px 12px;border:1px solid #d9d2cb;border-radius:10px;font-size:16px;background:#fff;font-family:inherit;color:var(--ink)}
    .mny-field textarea{min-height:96px;resize:none}
    .mny-go{display:block;width:100%;border:0;border-radius:12px;padding:14px;font-weight:600;font-size:15px;color:#fff;background:linear-gradient(135deg,#C9A56D,#A8742A);margin-top:16px}
    .mny-go:disabled{opacity:.5}`;
  const style = document.createElement("style"); style.textContent = CSS; document.head.appendChild(style);

  // ---------- the section inside an order ----------
  async function load(r, box) {
    box = box || document.getElementById("money-box"); if (!box) return;
    const { esc } = A();
    let data;
    try { data = await A().api.money(r.id); } catch (e) { box.innerHTML = `<div class="mny-empty">Couldn't load payments.</div>`; return; }
    if (!document.body.contains(box)) return;
    const invs = data.invoices.filter((i) => i.status !== "void");
    const latest = invs[invs.length - 1];
    const byId = Object.fromEntries(data.invoices.map((i) => [i.id, i]));
    const part = (i) => shareOf(i, r.id);
    const paid = paidBy(data, r.id);
    const total = latest ? owedBy(data, r.id) : r2(r.price || 0);
    const bal = r2(Math.max(0, total - paid));
    // keep the label on the order list in step
    r.money = (latest || paid) ? { invoiced: latest ? total : null, open: data.invoices.filter((i) => i.status === "sent").length, paid } : undefined;
    const pill = !total ? "" : paid >= total - 0.004 ? `<span class="mny-pill mny-paid">Paid</span>` : paid > 0 ? `<span class="mny-pill mny-part">Partly paid</span>` : `<span class="mny-pill mny-due">Unpaid</span>`;
    const title = document.getElementById("money-title"); if (title) title.innerHTML = `Payments${pill}`;
    // when the latest invoice covers several orders, the final invoice and cash are about all of them together
    let all = null;
    if (covered(latest)) {
      const others = await Promise.all(latest.covers.filter((c) => c.id !== r.id).map((c) => A().api.money(c.id).then((d) => ({ paid: paidBy(d, c.id), owed: owedBy(d, c.id) })))).catch(() => null);
      if (!document.body.contains(box)) return;
      if (others) { all = { bal: r2(Math.max(0, others.reduce((a, x) => a + x.owed - x.paid, total - paid))) }; }
    }
    const split = (i, whole) => (covered(i) ? `${m(whole)} in all, split over ${i.covers.length} orders` : "");
    const coverLine = (i) => {
      if (i.status === "void") return "";
      const c = covered(i); if (!c) return `<span class="cov"><a href="#" data-cover="${esc(i.id)}">Covers another order too?</a></span>`;
      const o = c.filter((x) => x.id !== r.id).map((x) => rowOf(x.id)).filter(Boolean);
      return `<span class="cov">${split(i, i.total)}. Also covers ${o.map((x) => `<a href="#/o/${esc(x.id)}">${esc(nameOf(x))}${x.platter ? ` (${esc(about(x))})` : ""}</a>`).join(", ")} · <a href="#" data-cover="${esc(i.id)}">Change</a></span>`;
    };
    const items = [
      ...data.invoices.map((i) => ({ when: i.created_at, html: i.source === "stripe"
        ? `<div class="mny-it"><span class="mny-ic" style="background:#635BFF">S</span>
          <span class="t">${i.hosted_url ? `<a href="${esc(i.hosted_url)}" target="_blank" rel="noopener" style="color:inherit">Stripe invoice ${esc(i.stripe_number || "")} ↗</a>` : `Stripe invoice ${esc(i.stripe_number || "")}`}
          <small>${day(i.created_at)} · ${i.status === "paid" ? "paid" : i.status === "void" ? "voided" : "open"} · made in Stripe</small>${coverLine(i)}</span>
          <span style="color:var(--muted)${i.status === "void" ? ";text-decoration:line-through" : ""}">${m(i.total * part(i))}</span></div>`
        : `<div class="mny-it"><span class="mny-ic" style="background:#C9A56D">✉</span>
        <span class="t">Invoice HPP-${i.number}${i.kind === "deposit" ? " · deposit" : i.kind === "balance" ? " · balance" : ""}<small>${day(i.created_at)} · ${i.status === "paid" ? "paid" : i.status === "void" ? "cancelled" : "sent"}${i.pdf_path ? ` · <a href="#" data-pdf="${esc(i.pdf_path)}" style="color:var(--gold);font-weight:600">PDF</a>` : ""}${i.hosted_url ? ` · <a href="${esc(i.hosted_url)}" target="_blank" rel="noopener" style="color:var(--gold);font-weight:600">In Stripe ↗</a>`
          : i.status === "sent" ? ` · <a href="#" data-mirror="${esc(i.id)}" style="color:var(--gold);font-weight:600">Add to Stripe</a>` : ""}</small>${coverLine(i)}</span>
        <span style="color:var(--muted)${i.status === "void" ? ";text-decoration:line-through" : ""}">${m(i.amount_due * part(i))}</span>
        ${i.status === "sent" ? `<button class="x" data-void="${esc(i.id)}" aria-label="Cancel invoice">✕</button>` : ""}</div>` })),
      ...data.payments.map((p) => ({ when: p.paid_at, html: `<div class="mny-it"><span class="mny-ic" style="background:${p.method === "stripe" ? "#635BFF" : "#2E7D4F"}">${p.method === "stripe" ? "💳" : "💵"}</span>
        <span class="t">${p.method === "stripe" ? "Card (Stripe)" : "Cash"}${p.note ? " · " + esc(p.note) : ""}<small>${day(p.paid_at)}${p.method === "stripe" ? " · recorded automatically" : ""}${covered(byId[p.invoice_id]) ? " · " + split(byId[p.invoice_id], p.amount) : ""}</small></span>
        <b>${m(p.amount * part(byId[p.invoice_id]))}</b>${p.stripe_invoice_id && p.method === "stripe" ? "" : `<button class="x" data-unpay="${esc(p.id)}" data-method="${esc(p.method)}" aria-label="Remove payment">✕</button>`}</div>` })),
    ].sort((a, b) => String(a.when).localeCompare(String(b.when)));
    box.innerHTML = `
      ${total || paid ? `<div class="mny-tiles"><div><small>Total</small><b>${m(total).replace(".00", "")}</b></div>
        <div><small>Paid</small><b style="color:#1E7A3C">${m(paid).replace(".00", "")}</b></div>
        <div><small>Balance</small><b style="color:${bal ? "#B42318" : "inherit"}">${m(bal).replace(".00", "")}</b></div></div>` : ""}
      ${items.length ? `<div class="mny-list">${items.map((x) => x.html).join("")}</div>` : `<div class="mny-empty">No invoice or payments yet.</div>`}
      <div class="mny-btns">
        ${r.email ? (latest && bal > 0 && paid > 0 ? `<button class="tool-btn" data-inv="balance">💳 Send final invoice (balance ${m(all ? all.bal : bal)}${all ? ` for ${latest.covers.length} orders` : ""} + shipping)</button>`
          : `<button class="tool-btn" data-inv="new">💳 ${latest ? "New invoice" : "Create invoice"}</button>`) : ""}
        <button class="tool-btn" data-cash>💵 Record cash payment</button>
      </div>`;
    // a change to a shared invoice or its payment touches the other orders' labels too
    const reload = (shared) => (shared ? A().refreshMoney() : load(r, box));
    box.onclick = async (e) => {
      const cv = e.target.closest("[data-cover]");
      if (cv) { e.preventDefault(); openCovers(r, byId[cv.dataset.cover]); return; }
      const mi = e.target.closest("[data-mirror]");
      if (mi) {
        e.preventDefault(); if (mi.dataset.busy) return;
        mi.dataset.busy = "1"; mi.textContent = "Adding…";
        try { await A().api.pay({ action: "mirror_invoice", invoice_id: mi.dataset.mirror }); A().toast("Added to Stripe"); }
        catch (err) { A().toast(err.message || "Couldn't add it to Stripe"); }
        load(r, box); return;
      }
      const v = e.target.closest("[data-void]");
      if (v) { const c = covered(byId[v.dataset.void]);
        if (!confirm(`Cancel this invoice${c ? ` for all ${c.length} orders it covers` : ""}? Its payment link will stop working.`)) return; try { await A().api.voidInvoice(v.dataset.void); reload(c); } catch (err) { A().toast(err.message || "Couldn't cancel. Try again."); } return; }
      const u = e.target.closest("[data-unpay]");
      if (u) {
        const card = u.dataset.method === "stripe", pay = data.payments.find((p) => p.id === u.dataset.unpay), c = covered(byId[pay && pay.invoice_id]);
        if (c && !confirm(`This ${m(pay.amount)} payment covers ${c.length} orders. Removing it takes it off all of them. Continue?`)) return;
        if (!confirm(card ? "Remove this card payment from the records? This does NOT refund the customer (do refunds in Stripe)." : `Remove this cash payment?${data.invoices.some((i) => i.source !== "stripe" && i.hosted_url && i.status === "paid") ? "\n\nAn invoice already marked paid in Stripe stays paid there." : ""}`)) return;
        try { await A().api.removePayment(u.dataset.unpay); reload(c); } catch { A().toast("Couldn't remove. Try again."); } return;
      }
      const pdf = e.target.closest("[data-pdf]");
      if (pdf) {
        e.preventDefault();
        const win = window.open("", "_blank"); // open right away so the phone doesn't block it
        try { const u = await A().api.invoicePdf(pdf.dataset.pdf); if (win) win.location = u; else location.href = u; }
        catch { if (win) win.close(); A().toast("Couldn't open the PDF"); }
        return;
      }
      const iv = e.target.closest("[data-inv]");
      if (iv) {
        if (iv.disabled) return;
        const label = iv.innerHTML; iv.disabled = true; iv.innerHTML = `<span class="spin" style="width:14px;height:14px;vertical-align:-2px;margin-right:8px"></span>Opening invoice…`;
        try { await openInvoice(r, iv.dataset.inv === "balance" ? { latest, bal: all ? all.bal : bal, paid: r2(Math.max(0, latest.total - (all ? all.bal : bal))) } : { latest }, (shared) => reload(shared)); }
        finally { iv.disabled = false; iv.innerHTML = label; }
        return;
      }
      if (e.target.closest("[data-cash]")) { openCash(r, bal, all && all.bal > 0 ? { inv: latest, bal: all.bal } : null, (shared) => reload(shared)); }
    };
  }

  // ---------- prefill from the order ----------
  async function prefill(r) {
    const lines = [];
    let pr = { products: [], addons: [] }; try { pr = await A().api.prices(); } catch {}
    const ps = A().piecesOf ? A().piecesOf(r) : [{ platter: r.platter, stand: r.stand, qty: 1 }];
    const many = ps.length > 1;
    const x = (q) => (q > 1 ? ` × ${q}` : "");
    for (const pc of ps) {
      const q = Math.max(1, Number(pc.qty) || 1);
      const plat = pc.platter ? String((A().platterLabel && A().platterLabel(pc.platter)) || pc.platter) : "";
      const prod = pr.products.find((p) => p.name === plat || (p.options || []).includes(plat));
      if (plat) {
        const unit = prod ? prod.price : (!many && q === 1 ? r.price || "" : "");
        lines.push({ label: plat + (/(plate|platter)/i.test(plat) ? "" : " platter") + x(q), amount: unit === "" ? "" : Math.round(Number(unit) * q * 100) / 100 });
      }
      const stand = pc.stand && pc.stand !== "none" ? String((A().standLabel && A().standLabel(pc.stand)) || pc.stand) : "";
      if (stand) {
        const raw = lc(pc.stand), lab = lc(stand);
        const a = pr.addons.find((y) => lc(y.name) === lab || lc(y.name) === raw || lc(y.name).startsWith(raw) || lc(y.name).startsWith(lab.split(" ")[0]));
        lines.push({ label: (a ? a.name : stand) + x(q), amount: a ? Math.round(Number(a.price) * q * 100) / 100 : "" });
      }
    }
    lines.push({ label: "Shipping", amount: "" });
    return lines;
  }

  // mirror the database's automatic status rules right away (they only move forward)
  const FLOW = ["new", "quoted", "painting", "shipped", "delivered"];
  function advance(r, to) {
    if (r.status === "archived" || FLOW.indexOf(r.status) >= FLOW.indexOf(to)) return;
    r.status = to; if (A().rerender) A().rerender();
  }

  function sheet(title, inner, closeLabel = "Cancel") {
    const w = document.createElement("div"); w.className = "mny-sheet";
    w.innerHTML = `<div class="mny-top"><button data-close>${closeLabel}</button><b>${title}</b><span style="width:60px"></span></div><div class="mny-body">${inner}</div>`;
    document.body.appendChild(w); w.querySelector("[data-close]").onclick = () => w.remove(); return w;
  }

  // ---------- which orders an invoice covers ----------
  async function openCovers(r, inv) {
    const { esc, toast } = A(), total = r2(inv.total), was = covered(inv);
    const shown = [r, ...A().rows().filter((o) => (was || []).some((c) => c.id === o.id) || (o.status !== "archived" && sameCustomer(r, o)))]
      .filter((o, i, list) => list.findIndex((x) => x.id === o.id) === i);
    const on = new Set(was ? was.map((c) => c.id) : [r.id]), amt = {};
    if (was) { const parts = splitUp(total, was.map((c) => c.weight)); was.forEach((c, i) => { amt[c.id] = parts[i].toFixed(2); }); }
    const w = sheet("Orders on this invoice", `
      <p style="font-size:14px;color:var(--muted);margin:0 0 10px;line-height:1.5">Tick every order that invoice ${esc(inv.stripe_number || "HPP-" + inv.number)} (${m(total)}) pays for. The total and its payments are split between them.</p>
      <div class="mny-box" data-orders></div>
      <button class="mny-go" data-save>Save</button>`);
    const $ = (s) => w.querySelector(s), picked = () => shown.filter((o) => on.has(o.id));
    const left = () => r2(total - picked().reduce((a, o) => a + (Number(amt[o.id]) || 0), 0));
    function check() {
      const n = picked().length, l = left(), bad = n > 1 && (Math.abs(l) > 0.004 || picked().some((o) => !(Number(amt[o.id]) > 0)));
      const el = $("[data-left]"); if (el) el.textContent = Math.abs(l) > 0.004 ? (l > 0 ? `${m(l)} left to split` : `${m(-l)} too much`) : m(total);
      $("[data-save]").disabled = !n || bad;
    }
    function draw() {
      const many = on.size > 1;
      $("[data-orders]").innerHTML = shown.map((o) => orderRow(o, on.has(o.id), many && on.has(o.id) ? `<input class="a" data-amt="${esc(o.id)}" inputmode="decimal" aria-label="Part of the invoice for ${esc(nameOf(o))}" value="${esc(amt[o.id] ?? "")}">` : "")).join("") +
        orderPicker(new Set(shown.map((o) => o.id))) + (many ? `<div class="mny-total"><span>Invoice total</span><span data-left></span></div>` : "");
      check();
    }
    // split by the website prices of what's on each order
    let turn = 0;
    async function resplit() {
      const mine = ++turn, list = picked(); draw();
      const prices = await Promise.all(list.map(listPrice)); if (mine !== turn) return;
      const parts = list.length ? splitUp(total, prices) : []; list.forEach((o, i) => { amt[o.id] = parts[i].toFixed(2); }); draw();
    }
    w.addEventListener("input", (e) => { const id = e.target.dataset.amt; if (id) { amt[id] = e.target.value.replace(/[^0-9.]/g, ""); check(); } });
    w.addEventListener("change", (e) => {
      const id = e.target.dataset.ord; if (id) { if (e.target.checked) on.add(id); else on.delete(id); resplit(); return; }
      if (e.target.matches("[data-more]") && e.target.value) { const o = rowOf(e.target.value); shown.push(o); on.add(o.id); resplit(); }
    });
    $("[data-save]").onclick = async (e) => {
      const b = e.currentTarget, list = picked(); b.disabled = true; b.textContent = "Saving…";
      try {
        await A().api.setInvoiceOrders(inv.id, list.map((o) => ({ id: o.id, weight: list.length > 1 ? r2(amt[o.id]) : 1 })));
        w.remove(); toast(list.length > 1 ? `Invoice split over ${list.length} orders` : "Invoice covers one order");
        if (inv.status !== "void") list.forEach((o) => advance(rowOf(o.id) || o, inv.status === "paid" ? "painting" : "quoted"));
        A().refreshMoney();
      } catch { toast("Couldn't save. Try again."); b.disabled = false; b.textContent = "Save"; }
    };
    draw();
  }

  // ---------- invoice ----------
  async function openInvoice(r, ctx, done) {
    const { esc, toast } = A();
    const balanceMode = ctx.bal != null;
    let shipLabels = [];
    // load everything the screen needs at the same time
    const [st, ss, pre] = await Promise.all([
      stripeReady(),
      A().api.siteList("site_settings").then((x) => x[0] || {}).catch(() => ({})),
      ctx.latest ? Promise.resolve(null) : prefill(r),
      A().api.shipments ? Promise.all((covered(ctx.latest) || [{ id: r.id }]).map((c) => A().api.shipments(c.id).catch(() => []))) : Promise.resolve([]),
    ]).then((x) => { shipLabels = x[3] || []; return x; });
    // the orders this invoice covers. Lines that came from an order carry its id, so they can be taken off again
    // and decide how the total is split between the orders.
    const group = new Set(covered(ctx.latest) ? ctx.latest.covers.map((c) => c.id) : [r.id]); group.add(r.id);
    const started = new Set(group);
    const own = (ls, id) => ls.map((l) => (/^shipping/i.test(l.label) ? l : { ...l, order: id }));
    // start from the last invoice's lines (discounts become editable discount lines) or from the order
    const fromInvoice = (items) => (items || []).map((i) => (Number(i.amount) < 0
      ? { disc: true, label: String(i.label).replace(/\s*\(\d+(\.\d+)?% off\)$/, ""), value: Math.abs(Number(i.amount)), pct: false }
      : { label: i.label, amount: i.amount, order: i.order }));
    let lines = ctx.latest ? fromInvoice(ctx.latest.items) : own(pre, r.id);
    // shipping usually isn't known for the deposit: make sure the final invoice has a Shipping line to fill in
    if (balanceMode && !lines.some((l) => !l.disc && /shipping/i.test(l.label) && Number(l.amount) > 0)) {
      lines = lines.filter((l) => !(!l.disc && /shipping/i.test(l.label))); lines.push({ label: "Shipping", amount: "" });
    }
    // a label already bought for this order fills the Shipping line
    const labels = shipLabels.map((list) => [...list].reverse().find((x) => x.label_url && x.status !== "refunded" && Number(x.rate) > 0)).filter(Boolean);
    const label = labels.length > 1 ? { carrier: `${labels.length} packages`, rate: r2(labels.reduce((a, x) => a + Number(x.rate), 0)) } : labels[0];
    if (label) {
      const svc = String(label.service || "").replace(/^(FEDEX|UPS)_/i, "").replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
      const shipLabel = `Shipping (${[label.carrier, svc].filter(Boolean).join(" ")})`;
      const i = lines.findIndex((l) => !l.disc && /shipping/i.test(l.label));
      if (i >= 0 && !(Number(lines[i].amount) > 0)) lines[i] = { label: shipLabel, amount: Number(label.rate) };
      else if (i < 0) lines.push({ label: shipLabel, amount: Number(label.rate) });
    }
    const paidSoFar = balanceMode ? r2(ctx.paid || 0) : 0;
    let mode = balanceMode ? "balance" : "deposit", other = "";
    // sales tax: rate from settings (Card payments screen); a balance invoice repeats the earlier invoice's tax
    let taxRate = 0, taxLabel = "Sales tax";
    taxRate = Number(ss.tax_rate) || 0; taxLabel = ss.tax_label || taxLabel;
    if (balanceMode) taxRate = Number(ctx.latest.tax_rate) || 0;
    let taxOn = taxRate > 0;
    const w = sheet(balanceMode ? "Final invoice" : "Invoice", `
      ${st.key && st.webhook ? "" : `<div class="mny-warn">Card payments aren't connected yet. Finish setup in <b>Edit Website → General → Card payments</b> first.</div>`}
      <div class="mny-st">Orders on this invoice</div><div class="mny-box" data-orders></div>
      <div class="mny-st">Items</div><div class="mny-box" data-lines></div>
      <div class="mny-st">Ask for</div><div data-ask></div>
      <label class="mny-field">Message (optional)<textarea data-msg placeholder="Hi ${esc((r.name || "").split(" ")[0] || "there")}, here's your invoice…"></textarea></label>
      <label class="mny-field">Note under the invoice (optional)<input data-note placeholder="e.g. The remaining balance is due before shipping."></label>
      <button class="mny-go" data-send>Send invoice</button>
      <p style="font-size:12px;color:var(--muted);text-align:center;margin-top:8px">Emailed to ${esc(r.email)} with a “Pay by card” button (card, Apple Pay, Google Pay).</p>`);
    const $ = (s) => w.querySelector(s);
    // discount lines: { disc: true, label, value, pct } — typed as a positive number, $ or % of the items
    const itemsSum = () => lines.filter((l) => !l.disc).reduce((a, l) => a + (Number(l.amount) || 0), 0);
    const amountOf = (l) => { if (!l.disc) return Number(l.amount) || 0; const v = Math.abs(Number(l.value) || 0); return -r2(l.pct ? itemsSum() * v / 100 : v); };
    const subtotal = () => r2(lines.reduce((a, l) => a + amountOf(l), 0));
    const tax = () => (taxOn ? r2(subtotal() * taxRate / 100) : 0);
    const total = () => r2(subtotal() + tax());
    const calcText = (l) => (Number(l.value) ? "−" + m(-amountOf(l)) : "");
    const due = () => mode === "full" ? total() : mode === "deposit" ? r2(total() / 2) : mode === "balance" ? r2(Math.max(0, total() - paidSoFar)) : r2(Number(other) || 0);
    const noShipping = () => !lines.some((l) => !l.disc && /shipping/i.test(l.label) && Number(l.amount) > 0);
    // a final invoice covers the same orders as the invoice before it
    const offered = [r, ...A().rows().filter((o) => o.id !== r.id && (group.has(o.id) || (!balanceMode && o.status !== "archived" && sameCustomer(r, o))))];
    function drawOrders() {
      $("[data-orders]").innerHTML = balanceMode ? offered.map((o) => `<div class="mny-ord"><span class="t">${esc(nameOf(o))}<small>${esc(about(o))}</small></span></div>`).join("")
        : offered.map((o) => orderRow(o, group.has(o.id), o.id !== r.id && !started.has(o.id) && o.money && o.money.invoiced != null ? `<small style="color:var(--muted)">already invoiced</small>` : "")).join("") + orderPicker(new Set(offered.map((o) => o.id)));
      const me = [...w.querySelectorAll("[data-ord]")].find((x) => x.dataset.ord === r.id); if (me) me.disabled = true;
    }
    const kept = new Set();   // taken off, but its lines (not tied to an order) are still in the list
    async function toggleOrder(o, on) {
      if (on) {
        group.add(o.id);
        if (kept.delete(o.id)) { drawAsk(); return; }
        const add = own((await prefill(o)).filter((l) => !/^shipping/i.test(l.label)), o.id); if (!group.has(o.id) || lines.some((l) => l.order === o.id)) return;
        const at = lines.findIndex((l) => l.disc || /shipping/i.test(l.label)); lines.splice(at < 0 ? lines.length : at, 0, ...add);
      } else {
        group.delete(o.id);
        if (lines.some((l) => l.order === o.id)) lines = lines.filter((l) => l.order !== o.id);
        else if (started.has(o.id)) { kept.add(o.id); toast("Remove its lines from the items below too"); }
      }
      drawLines(); drawAsk();
    }
    // each order's part: its own lines, plus its old part of any lines that aren't tied to an order
    function orderWeights() {
      const ids = [...group], sum = (f) => lines.filter((l) => !l.disc && !/shipping/i.test(l.label) && f(l)).reduce((a, l) => a + (Number(l.amount) || 0), 0);
      const loose = ctx.latest ? sum((l) => !group.has(l.order)) : 0;
      const base = ids.map((id) => (started.has(id) ? shareOf(ctx.latest, id) : 0));
      const ws = ids.map((id, i) => r2(sum((l) => l.order === id) + loose * base[i]));
      return ids.map((id, i) => ({ id, weight: ws.every((x) => x > 0) ? ws[i] : 1 }));
    }
    function drawLines() {
      $("[data-lines]").innerHTML = lines.map((l, i) => l.disc ? `<div class="mny-line mny-disc"><input class="l" data-i="${i}" data-k="label" value="${esc(l.label)}" placeholder="Discount">
          <span class="mny-calc" data-calc="${i}">${calcText(l)}</span>
          <span class="mny-unit"><button type="button" data-unit="${i}" data-u="$" aria-pressed="${!l.pct}">$</button><button type="button" data-unit="${i}" data-u="%" aria-pressed="${!!l.pct}">%</button></span>
          <input class="a" style="width:56px" data-i="${i}" data-k="value" inputmode="decimal" value="${esc(l.value ?? "")}" placeholder="0">
          <button class="rm" data-rm="${i}" aria-label="Remove discount">✕</button></div>` : `<div class="mny-line"><input class="l" data-i="${i}" data-k="label" value="${esc(l.label)}" placeholder="Item">
          <input class="a" data-i="${i}" data-k="amount" inputmode="decimal" value="${l.amount === "" ? "" : esc(l.amount)}" placeholder="$0">
          <button class="rm" data-rm="${i}" aria-label="Remove line">✕</button></div>`).join("") +
        `<div class="mny-adds"><button class="mny-add" data-addline>+ Add line</button><button class="mny-add" data-adddisc>+ Add discount</button></div>` +
        (taxRate > 0 ? `<div class="mny-line" style="font-size:14px"><span style="flex:1">Subtotal</span><span data-sub>${m(subtotal())}</span></div>
          <div class="mny-line" style="font-size:14px"><span style="flex:1">${esc(taxLabel)} (${taxRate}%)</span>
            <span class="mny-unit"><button type="button" data-tax="1" aria-pressed="${taxOn}">On</button><button type="button" data-tax="0" aria-pressed="${!taxOn}">Off</button></span>
            <span data-taxamt style="min-width:64px;text-align:right">${m(tax())}</span></div>` : "") +
        `<div class="mny-total"><span>Total</span><span data-total>${m(total())}</span></div>` +
        (balanceMode && paidSoFar ? `<div class="mny-line" style="font-size:14px;color:#1E7A3C"><span style="flex:1">Already paid</span><span>−${m(paidSoFar)}</span></div>
          <div class="mny-total" style="color:#8C6A3E"><span>Balance</span><span data-bal>${m(Math.max(0, total() - paidSoFar))}</span></div>` : "");
    }
    function drawAsk() {
      const opts = balanceMode ? [["balance", `Balance ${m(due())}`], ["other", "Other"]] : [["full", `Full ${m(total())}`], ["deposit", `50% deposit ${m(r2(total() / 2))}`], ["other", "Other"]];
      $("[data-ask]").innerHTML = `<div class="mny-seg">${opts.map(([k, l]) => `<button type="button" data-mode="${k}" aria-pressed="${mode === k}">${l}</button>`).join("")}</div>
        ${mode === "other" ? `<label class="mny-field">Amount to ask for<input data-other inputmode="decimal" value="${esc(other)}" placeholder="$0"></label>` : ""}`;
      $("[data-send]").textContent = `Send invoice for ${m(due())}`;
      $("[data-send]").disabled = !(st.key && st.webhook) || !(due() > 0);
      // keep the suggested note in step with the numbers, unless it was edited by hand
      const nt = $("[data-note]"), auto = mode === "deposit"
        ? (noShipping() ? `The remaining ${m(total() - due())}, plus shipping, will be invoiced when your ${group.size > 1 ? "platters are" : "platter is"} ready to ship.` : `The remaining ${m(total() - due())} is due before shipping.`)
        : "";
      if (!nt.dataset.edited) nt.value = auto;
    }
    drawOrders(); drawLines(); drawAsk();
    w.addEventListener("change", (e) => {
      const id = e.target.dataset.ord; if (id) { toggleOrder(rowOf(id), e.target.checked); return; }
      if (e.target.matches("[data-more]") && e.target.value) { const o = rowOf(e.target.value); offered.push(o); toggleOrder(o, true); drawOrders(); }
    });
    w.addEventListener("input", (e) => {
      const el = e.target;
      if (el.dataset.k) {
        const k = el.dataset.k; lines[Number(el.dataset.i)][k] = k === "amount" || k === "value" ? el.value.replace(/[^0-9.]/g, "") : el.value;
        lines.forEach((l, i) => { if (l.disc) { const c = w.querySelector(`[data-calc="${i}"]`); if (c) c.textContent = calcText(l); } });
        $("[data-total]").textContent = m(total()); if ($("[data-sub]")) { $("[data-sub]").textContent = m(subtotal()); $("[data-taxamt]").textContent = m(tax()); }
        if ($("[data-bal]")) $("[data-bal]").textContent = m(Math.max(0, total() - paidSoFar)); drawAsk();
      }
      if (el.matches("[data-note]")) { el.dataset.edited = el.value ? "1" : ""; }
      if (el.matches("[data-other]")) { other = el.value.replace(/[^0-9.]/g, ""); $("[data-send]").textContent = `Send invoice for ${m(due())}`; $("[data-send]").disabled = !(st.key && st.webhook) || !(due() > 0); }
    });
    w.addEventListener("click", async (e) => {
      if (e.target.closest("[data-addline]")) { lines.push({ label: "", amount: "" }); drawLines(); return; }
      if (e.target.closest("[data-adddisc]")) { lines.push({ disc: true, label: "Discount", value: "", pct: false }); drawLines(); drawAsk();
        const ins = w.querySelectorAll('.mny-disc input[data-k="value"]'); ins[ins.length - 1]?.focus(); return; }
      const un = e.target.closest("[data-unit]"); if (un) { lines[Number(un.dataset.unit)].pct = un.dataset.u === "%"; drawLines(); drawAsk(); return; }
      const rm = e.target.closest("[data-rm]"); if (rm) { lines.splice(Number(rm.dataset.rm), 1); drawLines(); drawAsk(); return; }
      const md = e.target.closest("[data-mode]"); if (md) { mode = md.dataset.mode; drawAsk(); return; }
      const tx = e.target.closest("[data-tax]"); if (tx) { taxOn = tx.dataset.tax === "1"; drawLines(); drawAsk(); return; }
      if (e.target.closest("[data-send]")) {
        const items = lines.map((l) => l.disc
            ? (Number(l.value) ? { label: (String(l.label).trim() || "Discount") + (l.pct ? ` (${Number(l.value)}% off)` : ""), amount: amountOf(l) } : null)
            : (String(l.label).trim() && l.amount !== "" && Number.isFinite(Number(l.amount)) ? { label: String(l.label).trim(), amount: r2(l.amount), ...(group.size > 1 && group.has(l.order) ? { order: l.order } : {}) } : null))
          .filter(Boolean);
        if (!items.length) { toast("Add at least one line with a price"); return; }
        const sub = r2(items.reduce((a, l) => a + l.amount, 0)), tot = r2(sub + (taxOn ? r2(sub * taxRate / 100) : 0)), amt = due();
        if (!(amt > 0) || amt > tot + 0.001) { toast("The amount must be more than $0 and not more than the total"); return; }
        // anything that settles the order in full: double-check when there's no shipping charge
        const settles = amt + paidSoFar >= tot - 0.004;
        const hasShipping = items.some((l) => /shipping/i.test(l.label) && l.amount > 0);
        if (settles && !hasShipping && !confirm(`Send this ${balanceMode ? "final " : ""}invoice without a shipping charge?\n\nIt will pay the order in full. Tap Cancel to add shipping first.`)) return;
        const b = $("[data-send]"); b.disabled = true; b.textContent = "Sending…";
        try {
          const orders = orderWeights(), many = orders.length > 1;
          const res = await A().api.gmail({ action: "send_invoice", inquiry_id: r.id, ...(many ? { orders } : {}), items, amount_due: amt, tax: taxOn, tax_rate: taxRate,
            kind: mode === "other" ? "custom" : mode, message: $("[data-msg]").value.trim(), note: $("[data-note]").value.trim() });
          w.remove(); toast(`Invoice HPP-${res.invoice.number} sent${res.stripe_error ? `, but not added to Stripe. ${res.stripe_error}` : ""}`);
          const parts = splitUp(tot, orders.map((o) => o.weight));
          orders.forEach((o, i) => { const x = o.id === r.id ? r : rowOf(o.id); if (x) { x.price = parts[i]; advance(x, "quoted"); } });
          done(many || covered(ctx.latest)); A().reloadThread && A().reloadThread(r.id);
        } catch (err) { toast(err.message || "Couldn't send. Try again."); b.disabled = false; drawAsk(); }
      }
    });
  }

  // ---------- cash ----------
  // shared: { inv, bal } when the order's latest invoice covers several orders and isn't paid yet
  function openCash(r, bal, shared, done) {
    const { toast } = A();
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    let forAll = !!shared;
    const start = () => { const b = forAll ? shared.bal : bal; return b > 0 ? b.toFixed(2) : ""; };
    const w = sheet("Cash payment", `
      ${shared ? `<div class="mny-seg"><button type="button" data-for="all" aria-pressed="true">All ${shared.inv.covers.length} orders on the invoice</button><button type="button" data-for="one" aria-pressed="false">Only this order</button></div>` : ""}
      <label class="mny-field">Amount<input data-amt inputmode="decimal" value="${start()}" placeholder="$0"></label>
      <label class="mny-field">Date<input data-date type="date" value="${today}"></label>
      <label class="mny-field">Note (optional)<input data-note placeholder="e.g. Paid at pickup"></label>
      <button class="mny-go" data-save>Save payment</button>`);
    w.querySelectorAll("[data-for]").forEach((b) => { b.onclick = () => {
      forAll = b.dataset.for === "all"; w.querySelectorAll("[data-for]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); w.querySelector("[data-amt]").value = start(); }; });
    w.querySelector("[data-save]").onclick = async () => {
      const amt = r2(String(w.querySelector("[data-amt]").value).replace(/[^0-9.]/g, ""));
      if (!(amt > 0)) { toast("Enter the amount"); return; }
      const d = w.querySelector("[data-date]").value;
      try {
        await A().api.addPayment({ ...(forAll ? { inquiry_id: shared.inv.inquiry_id, invoice_id: shared.inv.id } : { inquiry_id: r.id }), amount: amt, method: "cash", note: w.querySelector("[data-note]").value.trim() || null,
          paid_at: d ? new Date(d + "T12:00:00").toISOString() : new Date().toISOString() });
        w.remove(); toast(`Cash payment of ${m(amt)} saved`);
        // cash that covers the invoice also marks its copy in Stripe as paid
        await A().api.pay({ action: "settle_invoice", inquiry_id: r.id }).catch((err) => toast(`Cash saved, but Stripe wasn't updated. ${err.message}`));
        (forAll ? shared.inv.covers.map((c) => rowOf(c.id)).filter(Boolean) : [r]).forEach((o) => advance(o, "painting")); done(!!shared);
      } catch { toast("Couldn't save. Try again."); }
    };
  }

  // ---------- Stripe setup (Edit Website → General → Card payments) ----------
  async function openSetup() {
    const { toast, esc } = A();
    stripeStatus = null; const st = await stripeReady();
    const w = sheet("Card payments", `
      <div class="mny-box" style="padding:12px">
        <div style="font-size:15px;font-weight:600;margin-bottom:4px">${st.key && st.webhook ? "✅ Connected to Stripe" : st.key ? "Almost there" : "Not connected yet"}</div>
        <div style="font-size:13px;color:var(--muted);line-height:1.5">${st.key && st.webhook ? `Invoices can be paid by card${st.account ? " to <b>" + st.account + "</b>" : ""}. Payments are recorded in the order automatically.`
          : st.key ? "The Stripe key is saved. Tap below to finish connecting so payments are recorded automatically."
          : "Add the Stripe key in Supabase (Edge Functions → Secrets, named STRIPE_SECRET_KEY), then come back and tap Connect."}</div>
      </div>
      <button class="mny-go" data-setup ${st.key ? "" : "disabled"}>${st.webhook ? "Reconnect" : "Connect"}</button>
      <div class="mny-st" style="margin-top:22px">Sales tax on invoices</div>
      <div class="mny-box" style="padding:4px 12px">
        <label class="mny-field">Tax name<input data-taxlabel placeholder="NJ sales tax"></label>
        <label class="mny-field">Rate (%)<input data-taxrate inputmode="decimal" placeholder="6.625"></label>
        <button class="tool-btn" data-taxsave style="margin:4px 0 10px">Save tax settings</button>
      </div>
      ${st.key && st.webhook ? `<div class="mny-st" style="margin-top:22px">Invoices made in Stripe</div>
        <div class="mny-box" style="padding:12px;font-size:13px;color:var(--muted);line-height:1.5">They sync into the matching order (same customer email) automatically.
          <button class="tool-btn" data-syncinv style="margin-top:10px">↻ Sync Stripe invoices now</button></div>
        <div data-unmatched></div>` : ""}`, "Close");
    (async () => { try { const ss = (await A().api.siteList("site_settings"))[0] || {};
      w.querySelector("[data-taxrate]").value = ss.tax_rate ?? ""; w.querySelector("[data-taxlabel]").value = ss.tax_label || ""; } catch {} })();
    w.querySelector("[data-taxsave]").onclick = async () => {
      const rate = Number(String(w.querySelector("[data-taxrate]").value).replace(/[^0-9.]/g, ""));
      if (!(rate >= 0 && rate <= 20)) { toast("Enter a rate between 0 and 20"); return; }
      try { await A().api.siteSave("site_settings", { id: 1, tax_rate: rate, tax_label: w.querySelector("[data-taxlabel]").value.trim() || "Sales tax" }); toast("Tax settings saved"); }
      catch { toast("Couldn't save. Try again."); }
    };
    const um = w.querySelector("[data-unmatched]");
    async function drawUnmatched() {
      if (!um) return;
      let list = [];
      try { list = (await A().api.unmatchedInvoices()) || []; } catch {}
      if (!list.length) { um.innerHTML = ""; return; }
      const orders = A().rows().filter((r) => r.status !== "archived").sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
      um.innerHTML = `<div class="mny-st">Not matched to an order (${list.length})</div><div class="mny-list">${list.map((i) => `<div class="mny-it" style="flex-wrap:wrap">
          <span class="mny-ic" style="background:#635BFF">S</span>
          <span class="t">${esc(i.customer_name || i.customer_email || "Unknown")} · ${esc(i.stripe_number || "")}<small>${day(i.created_at)} · ${i.status === "paid" ? "paid" : i.status === "void" ? "voided" : "open"} · ${esc(i.customer_email || "")}</small></span>
          <b>${m(i.total)}</b>
          <select class="input" data-attach="${esc(i.id)}" style="width:100%;margin-top:6px"><option value="">Attach to order…</option>
            ${orders.map((r) => `<option value="${esc(r.id)}">${esc(r.name || r.email || "No name")}</option>`).join("")}</select></div>`).join("")}</div>`;
    }
    drawUnmatched();
    w.addEventListener("change", async (e) => {
      const s = e.target.closest("[data-attach]"); if (!s || !s.value) return;
      try { await A().api.pay({ action: "attach_invoice", invoice_id: s.dataset.attach, inquiry_id: s.value }); toast("Attached to the order"); drawUnmatched(); }
      catch (err) { toast(err.message || "Couldn't attach"); }
    });
    const sy = w.querySelector("[data-syncinv]");
    if (sy) sy.onclick = async () => {
      sy.disabled = true; sy.textContent = "Syncing…";
      try { const res = await A().api.pay({ action: "sync_invoices" }); toast(`Synced: ${res.matched} matched${res.unmatched ? `, ${res.unmatched} not matched` : ""}`); drawUnmatched(); }
      catch (err) { toast(err.message || "Couldn't sync"); }
      finally { sy.disabled = false; sy.textContent = "↻ Sync Stripe invoices now"; }
    };
    w.querySelector("[data-setup]").onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = "Connecting…";
      try { const res = await A().api.pay({ action: "setup" }); stripeStatus = null; toast(res.livemode === false ? "Connected (Stripe test mode)" : "Connected to Stripe"); w.remove(); }
      catch (err) { toast(err.message || "Couldn't connect"); b.disabled = false; b.textContent = "Connect"; }
    };
  }

  window.HPP_MONEY = { load, openSetup };
  // the app may have opened an order before this file finished loading
  const m0 = location.hash.match(/^#\/o\/(.+)$/), box0 = document.getElementById("money-box");
  if (m0 && box0 && A()) { const r0 = A().rows().find((x) => String(x.id) === decodeURIComponent(m0[1])); if (r0) load(r0, box0); }
})();
