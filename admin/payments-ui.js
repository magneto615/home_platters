// Invoices & payments inside an order: send a Stripe invoice by email, record cash, see what's paid.
// Uses the app's helpers from window.HPP_ADMIN (api, esc, toast, reloadThread).
(() => {
  const A = () => window.HPP_ADMIN;
  const m = (n) => "$" + (Math.round(Number(n || 0) * 100) / 100).toFixed(2);
  const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
  const day = (d) => new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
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
    const paid = r2(data.payments.reduce((a, p) => a + Number(p.amount), 0));
    const total = latest ? r2(latest.total) : r2(r.price || 0);
    const bal = r2(Math.max(0, total - paid));
    // keep the label on the order list in step
    r.money = (latest || paid) ? { invoiced: latest ? r2(latest.total) : null, open: data.invoices.filter((i) => i.status === "sent").length, paid } : undefined;
    const pill = !total ? "" : paid >= total - 0.004 ? `<span class="mny-pill mny-paid">Paid</span>` : paid > 0 ? `<span class="mny-pill mny-part">Partly paid</span>` : `<span class="mny-pill mny-due">Unpaid</span>`;
    const title = document.getElementById("money-title"); if (title) title.innerHTML = `Payments${pill}`;
    const items = [
      ...data.invoices.map((i) => ({ when: i.created_at, html: i.source === "stripe"
        ? `<div class="mny-it"><span class="mny-ic" style="background:#635BFF">S</span>
          <span class="t">${i.hosted_url ? `<a href="${esc(i.hosted_url)}" target="_blank" rel="noopener" style="color:inherit">Stripe invoice ${esc(i.stripe_number || "")} ↗</a>` : `Stripe invoice ${esc(i.stripe_number || "")}`}
          <small>${day(i.created_at)} · ${i.status === "paid" ? "paid" : i.status === "void" ? "voided" : "open"} · made in Stripe</small></span>
          <span style="color:var(--muted)${i.status === "void" ? ";text-decoration:line-through" : ""}">${m(i.total)}</span></div>`
        : `<div class="mny-it"><span class="mny-ic" style="background:#C9A56D">✉</span>
        <span class="t">Invoice HPP-${i.number}${i.kind === "deposit" ? " · deposit" : i.kind === "balance" ? " · balance" : ""}<small>${day(i.created_at)} · ${i.status === "paid" ? "paid" : i.status === "void" ? "cancelled" : "sent"}${i.pdf_path ? ` · <a href="#" data-pdf="${esc(i.pdf_path)}" style="color:var(--gold);font-weight:600">PDF</a>` : ""}</small></span>
        <span style="color:var(--muted)${i.status === "void" ? ";text-decoration:line-through" : ""}">${m(i.amount_due)}</span>
        ${i.status === "sent" ? `<button class="x" data-void="${esc(i.id)}" aria-label="Cancel invoice">✕</button>` : ""}</div>` })),
      ...data.payments.map((p) => ({ when: p.paid_at, html: `<div class="mny-it"><span class="mny-ic" style="background:${p.method === "stripe" ? "#635BFF" : "#2E7D4F"}">${p.method === "stripe" ? "💳" : "💵"}</span>
        <span class="t">${p.method === "stripe" ? "Card (Stripe)" : "Cash"}${p.note ? " · " + esc(p.note) : ""}<small>${day(p.paid_at)}${p.method === "stripe" ? " · recorded automatically" : ""}</small></span>
        <b>${m(p.amount)}</b>${p.stripe_invoice_id ? "" : `<button class="x" data-unpay="${esc(p.id)}" data-method="${esc(p.method)}" aria-label="Remove payment">✕</button>`}</div>` })),
    ].sort((a, b) => String(a.when).localeCompare(String(b.when)));
    box.innerHTML = `
      ${total || paid ? `<div class="mny-tiles"><div><small>Total</small><b>${m(total).replace(".00", "")}</b></div>
        <div><small>Paid</small><b style="color:#1E7A3C">${m(paid).replace(".00", "")}</b></div>
        <div><small>Balance</small><b style="color:${bal ? "#B42318" : "inherit"}">${m(bal).replace(".00", "")}</b></div></div>` : ""}
      ${items.length ? `<div class="mny-list">${items.map((x) => x.html).join("")}</div>` : `<div class="mny-empty">No invoice or payments yet.</div>`}
      <div class="mny-btns">
        ${r.email ? (latest && bal > 0 && paid > 0 ? `<button class="tool-btn" data-inv="balance">💳 Send final invoice (balance ${m(bal)} + shipping)</button>`
          : `<button class="tool-btn" data-inv="new">💳 ${latest ? "New invoice" : "Create invoice"}</button>`) : ""}
        <button class="tool-btn" data-cash>💵 Record cash payment</button>
      </div>`;
    box.onclick = async (e) => {
      const v = e.target.closest("[data-void]");
      if (v) { if (!confirm("Cancel this invoice? Its payment link will stop working.")) return; try { await A().api.voidInvoice(v.dataset.void); load(r, box); } catch { A().toast("Couldn't cancel. Try again."); } return; }
      const u = e.target.closest("[data-unpay]");
      if (u) {
        const card = u.dataset.method === "stripe";
        if (!confirm(card ? "Remove this card payment from the records? This does NOT refund the customer (do refunds in Stripe)." : "Remove this cash payment?")) return;
        try { await A().api.removePayment(u.dataset.unpay); load(r, box); } catch { A().toast("Couldn't remove. Try again."); } return;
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
        try { await openInvoice(r, iv.dataset.inv === "balance" ? { latest, bal, paid } : { latest }, () => load(r, box)); }
        finally { iv.disabled = false; iv.innerHTML = label; }
        return;
      }
      if (e.target.closest("[data-cash]")) { openCash(r, bal, () => load(r, box)); }
    };
  }

  // ---------- prefill from the order ----------
  async function prefill(r) {
    const lines = [];
    let pr = { products: [], addons: [] }; try { pr = await A().api.prices(); } catch {}
    const lc = (s) => String(s).toLowerCase();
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
      A().api.shipments ? A().api.shipments(r.id).catch(() => []) : Promise.resolve([]),
    ]).then((x) => { shipLabels = x[3] || []; return x; });
    // start from the last invoice's lines (discounts become editable discount lines) or from the order
    const fromInvoice = (items) => (items || []).map((i) => (Number(i.amount) < 0
      ? { disc: true, label: String(i.label).replace(/\s*\(\d+(\.\d+)?% off\)$/, ""), value: Math.abs(Number(i.amount)), pct: false }
      : { label: i.label, amount: i.amount }));
    let lines = ctx.latest ? fromInvoice(ctx.latest.items) : pre;
    // shipping usually isn't known for the deposit: make sure the final invoice has a Shipping line to fill in
    if (balanceMode && !lines.some((l) => !l.disc && /shipping/i.test(l.label) && Number(l.amount) > 0)) {
      lines = lines.filter((l) => !(!l.disc && /shipping/i.test(l.label))); lines.push({ label: "Shipping", amount: "" });
    }
    // a label already bought for this order fills the Shipping line
    const label = [...shipLabels].reverse().find((x) => x.label_url && x.status !== "refunded" && Number(x.rate) > 0);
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
        ? (noShipping() ? `The remaining ${m(total() - due())}, plus shipping, will be invoiced when your platter is ready to ship.` : `The remaining ${m(total() - due())} is due before shipping.`)
        : "";
      if (!nt.dataset.edited) nt.value = auto;
    }
    drawLines(); drawAsk();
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
            : (String(l.label).trim() && l.amount !== "" && Number.isFinite(Number(l.amount)) ? { label: String(l.label).trim(), amount: r2(l.amount) } : null))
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
          const res = await A().api.gmail({ action: "send_invoice", inquiry_id: r.id, items, amount_due: amt, tax: taxOn, tax_rate: taxRate,
            kind: mode === "other" ? "custom" : mode, message: $("[data-msg]").value.trim(), note: $("[data-note]").value.trim() });
          w.remove(); toast(`Invoice HPP-${res.invoice.number} sent`);
          r.price = tot; advance(r, "quoted"); done(); A().reloadThread && A().reloadThread(r.id);
        } catch (err) { toast(err.message || "Couldn't send. Try again."); b.disabled = false; drawAsk(); }
      }
    });
  }

  // ---------- cash ----------
  function openCash(r, bal, done) {
    const { toast } = A();
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const w = sheet("Cash payment", `
      <label class="mny-field">Amount<input data-amt inputmode="decimal" value="${bal > 0 ? bal.toFixed(2) : ""}" placeholder="$0"></label>
      <label class="mny-field">Date<input data-date type="date" value="${today}"></label>
      <label class="mny-field">Note (optional)<input data-note placeholder="e.g. Paid at pickup"></label>
      <button class="mny-go" data-save>Save payment</button>`);
    w.querySelector("[data-save]").onclick = async () => {
      const amt = r2(String(w.querySelector("[data-amt]").value).replace(/[^0-9.]/g, ""));
      if (!(amt > 0)) { toast("Enter the amount"); return; }
      const d = w.querySelector("[data-date]").value;
      try {
        await A().api.addPayment({ inquiry_id: r.id, amount: amt, method: "cash", note: w.querySelector("[data-note]").value.trim() || null,
          paid_at: d ? new Date(d + "T12:00:00").toISOString() : new Date().toISOString() });
        w.remove(); toast(`Cash payment of ${m(amt)} saved`); advance(r, "painting"); done();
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
