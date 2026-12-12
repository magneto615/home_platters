// Shipping labels through EasyPost (USPS, UPS, FedEx…) and automatic "Delivered" from tracking.
//
//   POST { action: "status" }                                   is EasyPost connected? test or live key?
//   POST { action: "rates", inquiry_id, to, parcel }            rates for a package (parcel weight in ounces)
//   POST { action: "buy", inquiry_id, shipment_id, rate_id }    buy the label → tracking number on the order
//   POST { action: "track", inquiry_id, tracking, carrier? }    follow a tracking number from a label bought elsewhere
//   POST { action: "refund", id }                               void an unused label (refund of the postage)
//   POST /ship/webhook                                          EasyPost → tracker.updated (see tracking.ts:
//                                                               team push on each status change, customer
//                                                               "shipped" and "delivered" emails)
//
// Secret: EASYPOST_API_KEY (customer emails also use the gmail function's GOOGLE_CLIENT_ID / _SECRET).
// Deploy with JWT verification OFF; app actions check the signed-in user themselves.
// Deploy files: index.ts, tracking.ts, mailer.ts and ../gmail/email-template.ts.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { handleTrackerEvent } from "./tracking.ts";
import { makeMailer } from "./mailer.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const KEY = Deno.env.get("EASYPOST_API_KEY") ?? "";
const PUSH_SECRET = Deno.env.get("PUSH_SECRET") ?? "";
const ORIGINS = ["https://www.homepaintedplatters.com", "https://homepaintedplatters.com"];
type Dict = Record<string, any>;

async function ep(path: string, body?: unknown, method = body ? "POST" : "GET") {
  const res = await fetch(`https://api.easypost.com/v2/${path}`, {
    method,
    headers: { Authorization: "Basic " + btoa(KEY + ":"), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data?.error; const detail = (e?.errors ?? []).map((x: Dict) => x.message || x.field).filter(Boolean).join("; ");
    throw new Error([e?.message, detail].filter(Boolean).join(": ") || `EasyPost error ${res.status}`);
  }
  return data;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
async function hmacHex(secret: string, raw: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret.normalize("NFKD")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
}

// EasyPost keeps test and live webhooks apart, so a webhook made with the test key never fires for live
// labels. Remember which mode made it, and make a new one when the key's mode changes (test → live).
const KEY_MODE = KEY.startsWith("EZTK") ? "test" : "live";
async function ensureWebhook() {
  const { data: cfg, error } = await admin.from("easypost_config").select("webhook_id, webhook_mode").eq("id", 1).maybeSingle();
  if (error) throw error;
  if (cfg?.webhook_id && (cfg.webhook_mode ?? "test") === KEY_MODE) return;
  const secret = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  const wh = await ep("webhooks", { webhook: { url: `${SB_URL}/functions/v1/ship/webhook`, webhook_secret: secret } });
  await admin.from("easypost_config").upsert({ id: 1, webhook_id: wh.id, webhook_secret: secret, webhook_mode: KEY_MODE, updated_at: new Date().toISOString() });
}

async function notify(title: string, text: string, url: string, tag: string) {
  if (!PUSH_SECRET) return;
  await fetch(`${SB_URL}/functions/v1/send-push`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-push-secret": PUSH_SECRET },
    body: JSON.stringify({ custom: true, title, text, url, tag }),
  }).catch(() => {});
}

const sendMail = makeMailer(admin);
let team: { emails: string[]; at: number } | null = null;
const trackerDeps = {
  findShipments: async (tracking: string) =>
    (await admin.from("shipments").select("id,inquiry_id,status,carrier,tracking,shipped_email_at,delivered_email_at").eq("tracking", tracking)).data ?? [],
  updateShipment: async (id: string, patch: Dict) => { await admin.from("shipments").update(patch).eq("id", id); },
  claimEmail: async (id: string, col: string) =>
    ((await admin.from("shipments").update({ [col]: new Date().toISOString() }).eq("id", id).is(col, null).select("id")).data ?? []).length > 0,
  releaseEmail: async (id: string, col: string) => { await admin.from("shipments").update({ [col]: null }).eq("id", id); },
  getInquiry: async (id: string) => (await admin.from("inquiries").select("id,name,email").eq("id", id).maybeSingle()).data,
  markDelivered: async (id: string) => { await admin.rpc("advance_status", { p_id: id, p_to: "delivered" }); },
  emailsEnabled: async () => (await admin.from("site_settings").select("ship_emails_enabled").eq("id", 1).maybeSingle()).data?.ship_emails_enabled !== false,
  isTeamAddress: async (email: string) => {
    if (!team || Date.now() - team.at > 10 * 60_000) {
      const { data } = await admin.auth.admin.listUsers({ perPage: 200 });
      team = { emails: (data?.users ?? []).map((u) => String(u.email ?? "").toLowerCase()).filter(Boolean), at: Date.now() };
    }
    return team.emails.includes(email.trim().toLowerCase());
  },
  push: notify,
  sendEmail: async (to: string, subject: string, text: string, html: string) => {
    await sendMail(to, subject, text, html);
    await admin.from("inquiries").update({ last_email_at: new Date().toISOString() }).eq("email", to);
  },
  log: console.error,
};

const addr = (a: Dict) => ({
  name: String(a.name ?? "").slice(0, 80) || undefined, company: a.company || undefined,
  street1: String(a.street1 ?? "").slice(0, 100), street2: a.street2 ? String(a.street2).slice(0, 100) : undefined,
  city: String(a.city ?? "").slice(0, 60), state: String(a.state ?? "").slice(0, 30), zip: String(a.zip ?? "").slice(0, 12),
  country: a.country || "US", phone: a.phone || undefined, email: a.email || undefined,
});

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const origin = req.headers.get("origin") ?? "";
  const headers = {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
  };
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...headers, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return new Response("ok", { headers });

  // ---------- EasyPost webhook: tracking updates ----------
  if (url.pathname.endsWith("/webhook")) {
    const raw = await req.text();
    const { data: cfg } = await admin.from("easypost_config").select("webhook_secret").eq("id", 1).maybeSingle();
    const sig = (req.headers.get("x-hmac-signature") ?? "").replace(/^hmac-sha256-hex=/, "");
    if (!cfg?.webhook_secret || !sig || sig !== (await hmacHex(cfg.webhook_secret, raw))) return new Response("bad signature", { status: 400 });
    const ev = JSON.parse(raw);
    const work = handleTrackerEvent(ev, trackerDeps).catch((e) => console.error("tracker event", e));
    // answer EasyPost straight away; the pushes and emails finish in the background
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work); else await work;
    return new Response("ok");
  }

  // ---------- app (signed-in) ----------
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: me } = await admin.auth.getUser(token);
  if (!me?.user) return json({ error: "Please sign in again." }, 401);
  const body = await req.json().catch(() => ({}));

  if (body.action === "status") return json({ connected: !!KEY, test: KEY.startsWith("EZTK"), auto_emails: await trackerDeps.emailsEnabled() });
  if (!KEY) return json({ error: "EasyPost isn't connected yet: add EASYPOST_API_KEY in Supabase." }, 400);

  try {
    if (body.action === "rates") {
      const { data: s } = await admin.from("site_settings").select("ship_from").eq("id", 1).maybeSingle();
      if (!s?.ship_from) return json({ error: "Add a ship-from address first." }, 400);
      const p = body.parcel ?? {};
      const parcel = { length: Number(p.length) || undefined, width: Number(p.width) || undefined, height: Number(p.height) || undefined, weight: Math.max(1, Number(p.weight) || 0) };
      const shp = await ep("shipments", { shipment: {
        to_address: addr(body.to ?? {}), from_address: addr(s.ship_from), parcel,
        options: { label_format: "PDF", label_size: "4x6", print_custom_1: body.reference || undefined },
      } });
      const rates = (shp.rates ?? []).map((r: Dict) => ({ id: r.id, carrier: r.carrier, service: r.service, rate: Number(r.rate),
        retail: r.retail_rate ? Number(r.retail_rate) : null, days: r.delivery_days ?? r.est_delivery_days ?? null }))
        .sort((a: Dict, b: Dict) => a.rate - b.rate);
      const warn = (shp.messages ?? []).map((m: Dict) => m.message).filter(Boolean);
      if (!rates.length) return json({ error: warn[0] || "No rates came back. Check the address and package size." }, 400);
      return json({ shipment_id: shp.id, rates, warnings: warn.slice(0, 3), to_verified: shp.to_address?.verifications?.delivery?.success ?? null });
    }

    if (body.action === "buy") {
      const bought = await ep(`shipments/${encodeURIComponent(body.shipment_id)}/buy`, { rate: { id: body.rate_id } });
      const sr = bought.selected_rate ?? {};
      const label = bought.postage_label?.label_pdf_url || bought.postage_label?.label_url || null;
      const { data: row } = await admin.from("shipments").insert({
        inquiry_id: body.inquiry_id || null, easypost_shipment_id: bought.id, tracker_id: bought.tracker?.id ?? null,
        carrier: sr.carrier, service: sr.service, rate: Number(sr.rate) || null, tracking: bought.tracking_code, label_url: label,
      }).select("*").single();
      if (body.inquiry_id) await admin.from("inquiries").update({ tracking: bought.tracking_code }).eq("id", body.inquiry_id);
      ensureWebhook().catch((e) => console.error("webhook", e));
      return json({ ok: true, shipment: row });
    }

    if (body.action === "track") {
      const code = String(body.tracking ?? "").replace(/\s+/g, "");
      if (!code) return json({ error: "No tracking number." }, 400);
      const { data: existing } = await admin.from("shipments").select("id").eq("tracking", code).maybeSingle();
      if (existing) return json({ ok: true, already: true });
      const tr = await ep("trackers", { tracker: { tracking_code: code, carrier: body.carrier || undefined } });
      await admin.from("shipments").insert({ inquiry_id: body.inquiry_id || null, tracker_id: tr.id, carrier: tr.carrier, tracking: code,
        status: tr.status === "delivered" ? "delivered" : "in_transit" });
      if (tr.status === "delivered" && body.inquiry_id) await admin.rpc("advance_status", { p_id: body.inquiry_id, p_to: "delivered" });
      await ensureWebhook();
      return json({ ok: true, carrier: tr.carrier, status: tr.status });
    }

    if (body.action === "refund") {
      const { data: s } = await admin.from("shipments").select("*").eq("id", body.id).maybeSingle();
      if (!s?.easypost_shipment_id) return json({ error: "Label not found." }, 404);
      await ep(`shipments/${encodeURIComponent(s.easypost_shipment_id)}/refund`, {});
      await admin.from("shipments").update({ status: "refunded" }).eq("id", s.id);
      if (s.inquiry_id) await admin.from("inquiries").update({ tracking: null }).eq("id", s.inquiry_id).eq("tracking", s.tracking);
      return json({ ok: true });
    }
  } catch (e) {
    return json({ error: (e as Error).message || "EasyPost didn't respond. Try again." }, 400);
  }
  return json({ error: "Unknown action" }, 400);
});
