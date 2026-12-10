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

  // ---------- app (signed-in) ----------
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: me } = await admin.auth.getUser(token);
  if (!me?.user) return json({ error: "Please sign in again." }, 401);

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
        "enabled_events[0]": "checkout.session.completed",
        "enabled_events[1]": "checkout.session.async_payment_succeeded",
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
