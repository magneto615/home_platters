// Stripe card payments for invoices sent from the Orders app.
//
//   POST { action: "checkout", token }   public — from homepaintedplatters.com/pay.html; returns { url } of a
//                                         fresh Stripe Checkout page for that invoice (or { paid: true })
//   POST /pay/webhook                     Stripe → checkout.session.completed: records the payment, marks the
//                                         invoice paid, sends a phone notification
//   POST { action: "setup" }              signed-in app user — creates the Stripe webhook and saves its secret
//   POST { action: "status" }             signed-in app user — is Stripe connected?
//   POST { action: "mirror_invoice", invoice_id }   copies an invoice made in the app into Stripe (same number, not
//                                         emailed by Stripe); called by the gmail function after it sends an invoice
//   POST { action: "void_invoice", invoice_id }     cancels an app invoice, and its copy in Stripe
//   POST { action: "void_order_invoices", inquiry_id }   the same for an order about to be deleted (Stripe side only)
//   POST { action: "settle_invoice", inquiry_id }   after cash is recorded: marks the Stripe copy paid if it's covered
//
// Secrets: STRIPE_SECRET_KEY (restricted key: Checkout Sessions write, Webhook Endpoints write, Invoices write,
//          Customers write, Account read),
//          PUSH_SECRET (already set, for notifications). Deploy with JWT verification OFF (Stripe and the
//          public pay page call it); app actions check the user's token themselves.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const STRIPE_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const PUSH_SECRET = Deno.env.get("PUSH_SECRET") ?? "";
const SITE = "https://www.homepaintedplatters.com";
const ORIGINS = [SITE, "https://homepaintedplatters.com"];

const cors = (req: Request) => {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : SITE,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
};

async function stripe(path: string, params?: Record<string, string>, method = params ? "POST" : "GET"): Promise<Record<string, any>> {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${STRIPE_KEY}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: params ? new URLSearchParams(params).toString() : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || `Stripe error ${res.status}`), { status: res.status });
  return data;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
async function validSignature(raw: string, header: string, secret: string) {
  const parts = Object.fromEntries(header.split(",").map((p) => { const i = p.indexOf("="); return [p.slice(0, i).trim(), p.slice(i + 1)]; }));
  const t = Number(parts.t); const sigs = header.split(",").filter((p) => p.trim().startsWith("v1=")).map((p) => p.trim().slice(3));
  if (!t || !sigs.length || Math.abs(Date.now() / 1000 - t) > 600) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${raw}`)));
  return sigs.some((s) => s.length === expected.length && [...s].every((c, i) => c === expected[i]));
}

const money = (n: number) => "$" + Number(n).toFixed(2);

// ---------- invoices made in Stripe itself → app ----------
const WEBHOOK_EVENTS = ["checkout.session.completed", "checkout.session.async_payment_succeeded",
  "invoice.finalized", "invoice.paid", "invoice.voided", "invoice.marked_uncollectible", "invoice.updated"];
type Dict = Record<string, any>;

async function matchOrder(email: string | null, createdIso: string) {
  if (!email) return null;
  const e = email.toLowerCase().replace(/[\\%_]/g, "\\$&");
  // the customer's latest order placed before (or within a week after) the invoice; else their latest order
  const before = new Date(new Date(createdIso).getTime() + 7 * 864e5).toISOString();
  const { data: a } = await admin.from("inquiries").select("id").ilike("email", e).lte("created_at", before)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (a) return a.id as string;
  const { data: b } = await admin.from("inquiries").select("id").ilike("email", e).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return (b?.id as string) ?? null;
}

// An invoice marked paid outside Stripe: which cash already recorded on its orders pays for it (link), and how much
// is still missing and has to be recorded (add). mine = payments already on the invoice; loose = cash on no invoice.
function cashPlan(total: number, invoiceCreated: string, mine: Dict[], loose: Dict[]): { link: string[]; add: number } {
  const sum = (l: Dict[]) => l.reduce((a, p) => a + Number(p.amount), 0), near = (a: number, b: number) => Math.abs(a - b) <= 1;
  const need = Math.round((total - sum(mine)) * 100) / 100;
  if (need <= 1) return { link: [], add: 0 };
  const one = loose.find((p) => near(Number(p.amount), need));
  if (one) return { link: [one.id], add: 0 };
  if (near(sum(loose), need)) return { link: loose.map((p) => p.id), add: 0 };
  // part payments: only cash from the invoice's day on, and only if it's less than what's due
  const since = loose.filter((p) => String(p.paid_at).slice(0, 10) >= invoiceCreated.slice(0, 10)), part = sum(since);
  if (part > need) return { link: [], add: need };
  return { link: since.map((p) => p.id), add: near(part, need) ? 0 : Math.round((need - part) * 100) / 100 };
}

// ---------- invoices made in the app → a copy in Stripe ----------
// The app's email and PDF stay the customer's invoice. The copy is finalized with automatic collection off, which
// means Stripe doesn't email it. "Pay by card" then opens the copy's payment page, so the payment lands on it.
const cents = (n: unknown) => Math.round(Number(n) * 100);
const stripeProblem = (e: unknown) => {
  const msg = (e as Error).message || "";
  return /permission|restricted|rak_/i.test(msg) ? "The Stripe key needs “Invoices: Write” and “Customers: Write” permission." : `Stripe said: ${msg}`;
};

// What the copy bills: the app invoice's own lines when it asks for the whole total, else one line for the part due now
function mirrorLines(inv: Dict): { label: string; amount: number }[] {
  const due = cents(inv.amount_due);
  const lines = (inv.items ?? []).map((i: Dict) => ({ label: String(i.label || "Item"), amount: cents(i.amount) }));
  if (cents(inv.tax_amount ?? 0)) lines.push({ label: `Sales tax${inv.tax_rate ? ` (${Number(inv.tax_rate)}%)` : ""}`, amount: cents(inv.tax_amount) });
  if (due === cents(inv.total) && lines.reduce((a: number, l: Dict) => a + l.amount, 0) === due) return lines;
  const what = inv.kind === "deposit" ? "Deposit" : inv.kind === "balance" ? "Remaining balance" : "Payment";
  return [{ label: `${what} (order total ${money(inv.total)})`, amount: due }];
}

async function mirrorInvoice(id: string) {
  const { data: inv } = await admin.from("invoices").select("*").eq("id", id).maybeSingle();
  if (!inv || inv.source !== "app") throw new Error("Invoice not found.");
  if (inv.hosted_url) return { hosted_url: inv.hosted_url };
  if (inv.status !== "sent") throw new Error("Only an unpaid invoice can be added to Stripe.");
  const save = (si: Dict) => admin.from("invoices").update({ stripe_invoice_id: si.id, stripe_number: si.number ?? null, hosted_url: si.hosted_invoice_url ?? null }).eq("id", id);
  if (inv.stripe_invoice_id) { // an earlier try stopped halfway: keep it if it was finished, else start again
    const old = await stripe(`invoices/${inv.stripe_invoice_id}`).catch((e) => { if (e.status === 404) return null; throw e; });
    if (old && !old.deleted && old.status !== "draft") { await save(old); return { hosted_url: old.hosted_invoice_url }; }
    if (old?.status === "draft") await stripe(`invoices/${old.id}`, undefined, "DELETE");
  }
  const { data: q } = await admin.from("inquiries").select("name,email").eq("id", inv.inquiry_id).maybeSingle();
  if (!q?.email) throw new Error("This order has no email address.");
  const found = await stripe(`customers?${new URLSearchParams({ limit: "1", email: q.email })}`);
  const customer = found.data?.[0] ?? await stripe("customers", { email: q.email, ...(q.name ? { name: q.name } : {}) });
  const si = await stripe("invoices", {
    customer: customer.id, currency: "usd", number: `HPP-${inv.number}`,
    collection_method: "send_invoice", days_until_due: "30", auto_advance: "false", pending_invoice_items_behavior: "exclude",
    description: (inv.items ?? []).map((i: Dict) => `${i.label}: ${Number(i.amount) < 0 ? "-" : ""}${money(Math.abs(Number(i.amount)))}`).join("\n").slice(0, 480),
    "metadata[hpp_invoice_id]": inv.id,
  });
  await admin.from("invoices").update({ stripe_invoice_id: si.id }).eq("id", id);
  // Stripe lists the newest line first, so add them last to first
  for (const l of mirrorLines(inv).reverse()) {
    await stripe("invoiceitems", { customer: customer.id, invoice: si.id, currency: "usd", amount: String(l.amount), description: l.label });
  }
  const done = await stripe(`invoices/${si.id}/finalize`, { auto_advance: "false" });
  await save(done);
  return { hosted_url: done.hosted_invoice_url };
}

// Voids the Stripe copy. Throws if it can't be cancelled (already paid, say).
async function voidMirror(stripeId: string) {
  const si = await stripe(`invoices/${stripeId}`).catch((e) => { if (e.status === 404) return null; throw e; });
  if (!si || si.deleted || si.status === "void") return;
  if (si.status === "paid") throw new Error("This invoice is already paid in Stripe.");
  if (si.status === "draft") await stripe(`invoices/${stripeId}`, undefined, "DELETE");
  else await stripe(`invoices/${stripeId}/void`, {});
}

// Marks the Stripe copy "paid outside Stripe". The app's invoice is set to paid first: that's how the
// webhook knows the money is already recorded here.
async function markMirrorPaid(inv: Dict) {
  await admin.from("invoices").update({ status: "paid", paid_at: new Date().toISOString() }).eq("id", inv.id);
  try { await stripe(`invoices/${inv.stripe_invoice_id}/pay`, { paid_out_of_band: "true" }); }
  catch (e) { await admin.from("invoices").update({ status: inv.status, paid_at: inv.paid_at ?? null }).eq("id", inv.id); throw e; }
}

// Cash was recorded on an order: if the cash recorded since its latest app invoice covers that invoice, it's settled
async function settleInvoice(inquiryId: string) {
  const { data: links } = await admin.from("invoice_orders").select("invoice_id").eq("inquiry_id", inquiryId);
  const shared = (links ?? []).map((l: Dict) => l.invoice_id);
  const { data: own } = await admin.from("invoices").select("*").eq("inquiry_id", inquiryId).eq("source", "app").neq("status", "void");
  const { data: more } = shared.length ? await admin.from("invoices").select("*").in("id", shared).eq("source", "app").neq("status", "void") : { data: [] };
  const inv = [...(own ?? []), ...(more ?? [])].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).pop();
  if (!inv?.stripe_invoice_id || !inv.hosted_url || inv.status !== "sent") return { settled: false };
  const { data: covers } = await admin.from("invoice_orders").select("inquiry_id").eq("invoice_id", inv.id);
  const orders = covers?.length ? covers.map((c: Dict) => c.inquiry_id) : [inv.inquiry_id];
  const { data: mine } = await admin.from("payments").select("id,amount").eq("invoice_id", inv.id);
  const { data: loose } = await admin.from("payments").select("id,amount").in("inquiry_id", orders)
    .is("invoice_id", null).neq("method", "stripe").gt("created_at", inv.created_at);
  const got = [...(mine ?? []), ...(loose ?? [])].reduce((a, p) => a + cents(p.amount), 0);
  if (got < cents(inv.amount_due)) return { settled: false };
  await markMirrorPaid(inv);
  return { settled: true };
}

// returns "skipped" (drafts), "matched" or "unmatched"; notify=true sends a phone notification for new payments
async function upsertStripeInvoice(si: Dict, notify = false) {
  if (!si?.id || si.status === "draft") return "skipped";
  const created = new Date((si.created ?? Date.now() / 1000) * 1000).toISOString();
  let { data: existing } = await admin.from("invoices").select("id,inquiry_id,source,status,number").eq("stripe_invoice_id", si.id).maybeSingle();
  // the copy of an invoice made in the app: Stripe may tell us about it before its id is saved
  const copyOf = si.metadata?.hpp_invoice_id;
  if (!existing && copyOf) {
    ({ data: existing } = await admin.from("invoices").select("id,inquiry_id,source,status,number").eq("id", copyOf).maybeSingle());
    if (!existing && si.status !== "paid") return "skipped";   // its order was deleted in the app
  }
  const app = existing?.source === "app" ? existing : null;
  const inquiryId = existing?.inquiry_id ?? await matchOrder(si.customer_email, created);
  const status = si.status === "paid" ? "paid" : si.status === "void" || si.status === "uncollectible" ? "void" : "sent";
  const paidAt = si.status_transitions?.paid_at ? new Date(si.status_transitions.paid_at * 1000).toISOString() : null;
  const items = (si.lines?.data ?? []).map((l: Dict) => ({ label: String(l.description || "Item").slice(0, 120), amount: (l.amount ?? 0) / 100 }));
  // Shipping set on a Stripe invoice isn't one of its lines: add it as a "Shipping" line (before tax),
  // so the order and the Profit screen see it. Sales tax is kept apart from the items too.
  const shipCents = si.shipping_cost?.amount_subtotal ?? 0;
  if (shipCents > 0) items.push({ label: "Shipping", amount: shipCents / 100 });
  const exTax = typeof si.total_excluding_tax === "number" ? si.total_excluding_tax : (si.total ?? 0);   // includes shipping, after discounts
  const taxCents = Math.max(0, (si.total ?? 0) - exTax);
  const row = {
    inquiry_id: inquiryId, source: "stripe", stripe_invoice_id: si.id, stripe_number: si.number ?? null,
    hosted_url: si.hosted_invoice_url ?? null, customer_email: si.customer_email ?? null, customer_name: si.customer_name ?? null,
    items, total: (si.total ?? 0) / 100, amount_due: (si.total ?? 0) / 100, kind: "full", status, paid_at: paidAt,
    subtotal: exTax / 100, tax_amount: taxCents / 100, tax_rate: exTax > 0 && taxCents > 0 ? Math.round((taxCents / exTax) * 100000) / 1000 : null,
  };
  let invId = existing?.id;
  if (app) {
    // the app's invoice keeps its own lines, total and kind; it only follows the copy to paid or void
    const already = app.status === "paid";
    await admin.from("invoices").update({ stripe_invoice_id: si.id, stripe_number: row.stripe_number, hosted_url: row.hosted_url,
      ...(status !== "sent" && !already ? { status, paid_at: paidAt } : {}) }).eq("id", app.id);
    if (status === "paid" && si.paid_out_of_band && already) return "matched";   // cash or card the app already has
  } else if (existing) await admin.from("invoices").update(row).eq("id", existing.id);
  else { const { data } = await admin.from("invoices").insert({ ...row, created_at: created }).select("id").single(); invId = data?.id; }
  // Marked "Paid outside of Stripe" (cash, check…): not a card payment. Link the order's own cash payment
  // with no invoice to this invoice if there is one, else record it as cash. Never a card payment, so no card fee.
  if (status === "paid" && invId && si.paid_out_of_band) {
    await admin.from("payments").delete().eq("stripe_invoice_id", si.id).eq("method", "stripe");
    const { data: mine } = await admin.from("payments").select("id,amount").eq("invoice_id", invId);
    // every order the invoice covers: cash may be recorded on any of them, or a part on each
    const { data: links } = await admin.from("invoice_orders").select("inquiry_id").eq("invoice_id", invId);
    const orderIds = links?.length ? links.map((l: Dict) => l.inquiry_id) : inquiryId ? [inquiryId] : [];
    const { data: loose } = orderIds.length ? await admin.from("payments").select("id,amount,paid_at").in("inquiry_id", orderIds)
      .is("invoice_id", null).neq("method", "stripe").order("paid_at") : { data: [] };
    const plan = cashPlan((si.total ?? 0) / 100, created, mine ?? [], loose ?? []);
    if (plan.link.length) await admin.from("payments").update({ invoice_id: invId }).in("id", plan.link);
    // stripe_invoice_id is unique, so two Stripe events arriving together can't both record the rest
    if (plan.add > 0 && inquiryId) await admin.from("payments").insert({
      inquiry_id: inquiryId, invoice_id: invId, amount: plan.add, method: "cash", stripe_invoice_id: si.id,
      note: `Marked paid outside Stripe (${si.number ?? "invoice"})`, paid_at: paidAt ?? new Date().toISOString(),
    });
    return inquiryId ? "matched" : "unmatched";
  }
  if (status === "paid" && invId && (si.amount_paid ?? 0) > 0) {
    const amount = si.amount_paid / 100;
    const { error } = await admin.from("payments").insert({
      inquiry_id: inquiryId, invoice_id: invId, amount, method: "stripe", stripe_invoice_id: si.id,
      note: app ? `Invoice HPP-${app.number}` : `Stripe invoice ${si.number ?? ""}`.trim(), paid_at: paidAt ?? new Date().toISOString(),
    });
    if (!error && notify && PUSH_SECRET) {
      await fetch(`${SB_URL}/functions/v1/send-push`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-push-secret": PUSH_SECRET },
        body: JSON.stringify({ custom: true, title: `Payment received: ${money(amount)}`,
          text: `${si.customer_name || si.customer_email || "A customer"} paid ${app ? `invoice HPP-${app.number} by card` : `Stripe invoice ${si.number ?? ""}`}`,
          url: inquiryId ? `/admin/#/o/${inquiryId}` : "/admin/", tag: `inv-${si.id}` }),
      }).catch(() => {});
    }
  }
  if (status === "void" && invId) await admin.from("payments").delete().eq("stripe_invoice_id", si.id); // voided after a mistaken record
  return inquiryId ? "matched" : "unmatched";
}

async function syncAllInvoices() {
  const out = { matched: 0, unmatched: 0, skipped: 0 };
  let after = "";
  for (let page = 0; page < 20; page++) {
    const l = await stripe(`invoices?limit=100${after ? `&starting_after=${after}` : ""}`);
    for (const si of l.data ?? []) out[(await upsertStripeInvoice(si)) as keyof typeof out]++;
    if (!l.has_more || !l.data?.length) break;
    after = l.data[l.data.length - 1].id;
  }
  // make sure Stripe also tells us about invoices from now on
  const { data: cfg } = await admin.from("stripe_config").select("webhook_id").eq("id", 1).maybeSingle();
  if (cfg?.webhook_id) {
    const p: Record<string, string> = {}; WEBHOOK_EVENTS.forEach((e, i) => { p[`enabled_events[${i}]`] = e; });
    await stripe(`webhook_endpoints/${cfg.webhook_id}`, p).catch((e) => console.error("webhook update", e));
  }
  return out;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const headers = cors(req);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return new Response("ok", { headers });

  // ---------- Stripe webhook ----------
  if (url.pathname.endsWith("/webhook")) {
    const raw = await req.text();
    const { data: cfg } = await admin.from("stripe_config").select("webhook_secret").eq("id", 1).maybeSingle();
    if (!cfg?.webhook_secret || !(await validSignature(raw, req.headers.get("stripe-signature") ?? "", cfg.webhook_secret))) {
      return new Response("bad signature", { status: 400 });
    }
    const event = JSON.parse(raw);
    if (String(event.type).startsWith("invoice.")) {
      try { await upsertStripeInvoice(event.data.object, event.type === "invoice.paid"); } catch (e) { console.error(e); return new Response("retry", { status: 500 }); }
      return new Response("ok");
    }
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const s = event.data.object;
      const invoiceId = s.metadata?.invoice_id;
      if (s.payment_status === "paid" && invoiceId) {
        const { data: inv } = await admin.from("invoices").select("id,inquiry_id,number,status,paid_at,stripe_invoice_id,hosted_url").eq("id", invoiceId).maybeSingle();
        if (inv) {
          const amount = (s.amount_total ?? 0) / 100;
          const { error } = await admin.from("payments").insert({
            inquiry_id: inv.inquiry_id, invoice_id: inv.id, amount, method: "stripe",
            note: `Invoice HPP-${inv.number}`, stripe_session_id: s.id,
          });
          if (!error) { // first time we hear about this payment
            await admin.from("invoices").update({ status: "paid", paid_at: new Date().toISOString() }).eq("id", inv.id);
            // paid on a payment page opened before the invoice was copied to Stripe: close the copy too
            if (inv.hosted_url) await markMirrorPaid({ ...inv, status: "paid", paid_at: new Date().toISOString() }).catch((e) => console.error("close copy", e));
            const { data: q } = await admin.from("inquiries").select("name").eq("id", inv.inquiry_id).maybeSingle();
            if (PUSH_SECRET) {
              await fetch(`${SB_URL}/functions/v1/send-push`, {
                method: "POST", headers: { "Content-Type": "application/json", "x-push-secret": PUSH_SECRET },
                body: JSON.stringify({ custom: true, title: `Payment received: ${money(amount)}`,
                  text: `${q?.name || "A customer"} paid invoice HPP-${inv.number} by card`, url: `/admin/#/o/${inv.inquiry_id}`, tag: `pay-${s.id}` }),
              }).catch(() => {});
            }
          }
        }
      }
    }
    return new Response("ok");
  }

  const body = await req.json().catch(() => ({}));

  // ---------- public: customer tapped "Pay" ----------
  if (body.action === "checkout") {
    if (!STRIPE_KEY) return json({ error: "Card payments aren't set up yet. Please reply to the invoice email." }, 503);
    const token = String(body.token ?? "");
    if (!/^[a-f0-9]{20,64}$/.test(token)) return json({ error: "This payment link isn't valid." }, 400);
    const { data: inv } = await admin.from("invoices").select("id,number,amount_due,status,inquiry_id,stripe_invoice_id,hosted_url").eq("token", token).maybeSingle();
    if (!inv || inv.status === "void") return json({ error: "This invoice is no longer available. Please reply to the email for a new one." }, 404);
    if (inv.status === "paid") return json({ paid: true, number: inv.number });
    if (inv.stripe_invoice_id && inv.hosted_url) {
      // ask for the link each time: Stripe's payment page links expire
      try {
        const si = await stripe(`invoices/${inv.stripe_invoice_id}`);
        if (si.status === "paid") return json({ paid: true, number: inv.number });
        if (si.status === "open") return json({ url: si.hosted_invoice_url });
        return json({ error: "This invoice is no longer available. Please reply to the email for a new one." }, 404);
      } catch (e) { console.error(e); return json({ url: inv.hosted_url }); }
    }
    const { data: q } = await admin.from("inquiries").select("email").eq("id", inv.inquiry_id).maybeSingle();
    const params: Record<string, string> = {
      mode: "payment",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": String(Math.round(Number(inv.amount_due) * 100)),
      "line_items[0][price_data][product_data][name]": `Home Painted Platters · Invoice HPP-${inv.number}`,
      "metadata[invoice_id]": inv.id,
      "payment_intent_data[metadata][invoice_id]": inv.id,
      "payment_intent_data[description]": `Invoice HPP-${inv.number}`,
      success_url: `${SITE}/paid.html?i=${inv.number}`,
      cancel_url: `${SITE}/pay.html?t=${token}&cancelled=1`,
    };
    if (q?.email) params.customer_email = q.email;
    try { const s = await stripe("checkout/sessions", params); return json({ url: s.url }); }
    catch (e) { console.error(e); return json({ error: "Couldn't open the payment page. Please try again in a minute." }, 502); }
  }

  // ---------- app (signed-in), or the server itself with the internal secret ----------
  const internal = !!PUSH_SECRET && req.headers.get("x-push-secret") === PUSH_SECRET;
  if (!internal) {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: me } = await admin.auth.getUser(token);
    if (!me?.user) return json({ error: "Please sign in again." }, 401);
  }

  if (body.action === "sync_invoices") {
    if (!STRIPE_KEY) return json({ error: "Stripe isn't connected." }, 400);
    try { return json({ ok: true, ...(await syncAllInvoices()) }); }
    catch (e) {
      const msg = (e as Error).message || "";
      return json({ error: /permission|restricted|rak_/i.test(msg) ? "The Stripe key needs “Invoices: Read” permission." : `Stripe said: ${msg}` }, 400);
    }
  }

  if (body.action === "mirror_invoice") {
    if (!STRIPE_KEY) return json({ error: "Stripe isn't connected." }, 400);
    try { return json({ ok: true, ...(await mirrorInvoice(String(body.invoice_id ?? ""))) }); }
    catch (e) { console.error("mirror", e); return json({ error: stripeProblem(e) }, 400); }
  }

  if (body.action === "void_invoice") {
    const { data: inv } = await admin.from("invoices").select("id,source,stripe_invoice_id").eq("id", body.invoice_id).maybeSingle();
    if (!inv || inv.source !== "app") return json({ error: "Invoice not found." }, 404);
    try { if (inv.stripe_invoice_id) await voidMirror(inv.stripe_invoice_id); }
    catch (e) { console.error("void", e); return json({ error: stripeProblem(e) }, 400); }
    const { error } = await admin.from("invoices").update({ status: "void" }).eq("id", inv.id);
    return error ? json({ error: "Couldn't cancel. Try again." }, 500) : json({ ok: true });
  }

  if (body.action === "void_order_invoices") {
    // invoices that also cover other orders move to one of those when this order is deleted, so they stay
    const { data: list } = await admin.from("invoices").select("id,stripe_invoice_id").eq("inquiry_id", body.inquiry_id).eq("source", "app").eq("status", "sent").not("stripe_invoice_id", "is", null);
    try {
      for (const inv of list ?? []) {
        const { data: c } = await admin.from("invoice_orders").select("inquiry_id").eq("invoice_id", inv.id).neq("inquiry_id", body.inquiry_id);
        if (!c?.length) await voidMirror(inv.stripe_invoice_id);
      }
      return json({ ok: true });
    } catch (e) { console.error("void order", e); return json({ error: stripeProblem(e) }, 400); }
  }

  if (body.action === "settle_invoice") {
    try { return json({ ok: true, ...(await settleInvoice(String(body.inquiry_id ?? ""))) }); }
    catch (e) { console.error("settle", e); return json({ error: stripeProblem(e) }, 400); }
  }

  if (body.action === "attach_invoice") {
    const { data: inv } = await admin.from("invoices").select("id,stripe_invoice_id").eq("id", body.invoice_id).maybeSingle();
    if (!inv) return json({ error: "Invoice not found." }, 404);
    await admin.from("invoices").update({ inquiry_id: body.inquiry_id }).eq("id", inv.id);
    await admin.from("payments").update({ inquiry_id: body.inquiry_id }).eq("invoice_id", inv.id);
    return json({ ok: true });
  }

  if (body.action === "status") {
    const { data: cfg } = await admin.from("stripe_config").select("webhook_id,account_name").eq("id", 1).maybeSingle();
    return json({ key: !!STRIPE_KEY, webhook: !!cfg?.webhook_id, account: cfg?.account_name ?? null });
  }

  if (body.action === "setup") {
    if (!STRIPE_KEY) return json({ error: "Add the Stripe key in Supabase first (STRIPE_SECRET_KEY)." }, 400);
    try {
      let name: string | null = null;
      try { const a = await stripe("account"); name = a?.settings?.dashboard?.display_name || a?.business_profile?.name || null; } catch { /* optional */ }
      const { data: cfg } = await admin.from("stripe_config").select("webhook_id").eq("id", 1).maybeSingle();
      if (cfg?.webhook_id) { try { await stripe(`webhook_endpoints/${cfg.webhook_id}`, undefined, "DELETE"); } catch { /* already gone */ } }
      const wh = await stripe("webhook_endpoints", {
        url: `${SB_URL}/functions/v1/pay/webhook`,
        ...Object.fromEntries(WEBHOOK_EVENTS.map((e, i) => [`enabled_events[${i}]`, e])),
        description: "Home Painted Platters Orders app",
      });
      await admin.from("stripe_config").upsert({ id: 1, webhook_id: wh.id, webhook_secret: wh.secret, account_name: name, updated_at: new Date().toISOString() });
      return json({ ok: true, account: name, livemode: wh.livemode });
    } catch (e) {
      return json({ error: `Stripe said: ${(e as Error).message}` }, 400);
    }
  }

  return json({ error: "Unknown action" }, 400);
});
