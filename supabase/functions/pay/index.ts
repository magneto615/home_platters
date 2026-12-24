// Stripe card payments for invoices sent from the Orders app.
//
//   POST { action: "checkout", token }   public — from homepaintedplatters.com/pay.html; returns { url } of a
//                                         fresh Stripe Checkout page for that invoice (or { paid: true })
//   POST /pay/webhook                     Stripe → checkout.session.completed: records the payment, marks the
//                                         invoice paid, sends a phone notification
//   POST { action: "setup" }              signed-in app user — creates the Stripe webhook and saves its secret
//   POST { action: "status" }             signed-in app user — is Stripe connected?
//
// Secrets: STRIPE_SECRET_KEY (restricted key: Checkout Sessions write, Webhook Endpoints write, Account read),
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

async function stripe(path: string, params?: Record<string, string>, method = params ? "POST" : "GET") {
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

// returns "skipped" (drafts), "matched" or "unmatched"; notify=true sends a phone notification for new payments
async function upsertStripeInvoice(si: Dict, notify = false) {
  if (!si?.id || si.status === "draft") return "skipped";
  const created = new Date((si.created ?? Date.now() / 1000) * 1000).toISOString();
  const { data: existing } = await admin.from("invoices").select("id,inquiry_id").eq("stripe_invoice_id", si.id).maybeSingle();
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
  if (existing) await admin.from("invoices").update(row).eq("id", existing.id);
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
      note: `Stripe invoice ${si.number ?? ""}`.trim(), paid_at: paidAt ?? new Date().toISOString(),
    });
    if (!error && notify && PUSH_SECRET) {
      await fetch(`${SB_URL}/functions/v1/send-push`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-push-secret": PUSH_SECRET },
        body: JSON.stringify({ custom: true, title: `Payment received: ${money(amount)}`,
          text: `${si.customer_name || si.customer_email || "A customer"} paid Stripe invoice ${si.number ?? ""}`,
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
        const { data: inv } = await admin.from("invoices").select("id,inquiry_id,number").eq("id", invoiceId).maybeSingle();
        if (inv) {
          const amount = (s.amount_total ?? 0) / 100;
          const { error } = await admin.from("payments").insert({
            inquiry_id: inv.inquiry_id, invoice_id: inv.id, amount, method: "stripe",
            note: `Invoice HPP-${inv.number}`, stripe_session_id: s.id,
          });
          if (!error) { // first time we hear about this payment
            await admin.from("invoices").update({ status: "paid", paid_at: new Date().toISOString() }).eq("id", inv.id);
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
    const { data: inv } = await admin.from("invoices").select("id,number,amount_due,status,inquiry_id").eq("token", token).maybeSingle();
    if (!inv || inv.status === "void") return json({ error: "This invoice is no longer available. Please reply to the email for a new one." }, 404);
    if (inv.status === "paid") return json({ paid: true, number: inv.number });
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
