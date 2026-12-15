// Shipping labels through EasyPost (USPS, UPS, FedEx…) and automatic "Delivered" from tracking.
//
//   POST { action: "status" }                                   is EasyPost connected? test or live key?
//   POST { action: "rates", inquiry_id, to, parcel }            rates for a package (parcel weight in ounces)
//   POST { action: "buy", inquiry_id, shipment_id, rate_id }    buy the label → tracking number on the order
//   POST { action: "track", inquiry_id, tracking, carrier? }    follow a tracking number from a label bought elsewhere
//   POST { action: "letter", id, layout: "up"|"side" }          the label on a letter-size PDF at true 4×6 (signed link)
//   POST { action: "refund", id }                               void an unused label (refund of the postage)
//   POST /ship/webhook                                          EasyPost → tracker.updated (Delivered etc.)
//
// Secret: EASYPOST_API_KEY. Deploy with JWT verification OFF; app actions check the signed-in user themselves.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { PDFDocument, degrees } from "npm:pdf-lib@1.17.1";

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
    const t = ev.result ?? {};
    if (String(ev.description).startsWith("tracker.") && t.tracking_code) {
      const status = t.status === "delivered" ? "delivered" : t.status === "return_to_sender" ? "returned" : ["in_transit", "out_for_delivery"].includes(t.status) ? "in_transit" : null;
      if (status) {
        const { data: rows } = await admin.from("shipments").select("id,inquiry_id,status").eq("tracking", t.tracking_code);
        for (const s of rows ?? []) {
          if (s.status === status || s.status === "refunded") continue;
          await admin.from("shipments").update({ status, delivered_at: status === "delivered" ? new Date().toISOString() : null }).eq("id", s.id);
          if (status === "delivered" && s.inquiry_id) {
            await admin.rpc("advance_status", { p_id: s.inquiry_id, p_to: "delivered" });
            const { data: q } = await admin.from("inquiries").select("name").eq("id", s.inquiry_id).maybeSingle();
            await notify("Delivered 📦", `${q?.name || "An order"} was delivered`, `/admin/#/o/${s.inquiry_id}`, `deliv-${s.id}`);
          }
        }
      }
    }
    return new Response("ok");
  }

  // ---------- app (signed-in) ----------
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: me } = await admin.auth.getUser(token);
  if (!me?.user) return json({ error: "Please sign in again." }, 401);
  const body = await req.json().catch(() => ({}));

  if (body.action === "status") return json({ connected: !!KEY, test: KEY.startsWith("EZTK") });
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
      // Getting rates is free, so make sure the tracking webhook matches the key's mode before the first label.
      await ensureWebhook().catch((e) => console.error("webhook", e));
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

    // The label on a letter-size PDF at its true 4×6 size, so a phone's print screen doesn't blow it up to fill the page.
    // layout "up": upright near the top. "side": sideways in the top half (fits half-sheet labels).
    if (body.action === "letter") {
      const { data: s } = await admin.from("shipments").select("id, label_url").eq("id", body.id).maybeSingle();
      if (!s?.label_url || !/^https:\/\//i.test(s.label_url)) return json({ error: "Label not found." }, 404);
      const side = body.layout !== "up"; // the app always asks for sideways
      const res = await fetch(s.label_url);
      if (!res.ok) return json({ error: "Couldn't download the label." }, 400);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const out = await PDFDocument.create();
      const page = out.addPage([612, 792]); // 8.5 × 11 in
      const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50; // "%P"
      const src = isPdf ? await out.embedPage((await PDFDocument.load(bytes)).getPages()[0])
        : (bytes[0] === 0x89 ? await out.embedPng(bytes) : await out.embedJpg(bytes));
      // fit inside 4 × 6 in (288 × 432 pt), keeping its shape
      const k = Math.min(288 / src.width, 432 / src.height), w = src.width * k, h = src.height * k;
      const draw = (o: Dict) => isPdf ? page.drawPage(src as any, o) : page.drawImage(src as any, o);
      if (side) draw({ x: (612 - h) / 2, y: 792 - (396 - w) / 2, width: w, height: h, rotate: degrees(-90) });
      else draw({ x: (612 - w) / 2, y: 792 - 36 - h, width: w, height: h });
      const path = `labels/${s.id}-${side ? "side" : "up"}.pdf`;
      const { error: ue } = await admin.storage.from("invoices").upload(path, await out.save(), { contentType: "application/pdf", upsert: true });
      if (ue) throw ue;
      const { data: signed, error: se } = await admin.storage.from("invoices").createSignedUrl(path, 3600);
      if (se) throw se;
      return json({ url: signed.signedUrl });
    }

    if (body.action === "refund") {
      const { data: s } = await admin.from("shipments").select("*").eq("id", body.id).maybeSingle();
      if (!s?.easypost_shipment_id) return json({ error: "Label not found." }, 404);
      // Check the carrier's tracking first: once the package has been scanned it's on its way and can't be voided.
      if (s.status !== "label") return json({ error: "This label is already on its way with the carrier, so it can't be voided." }, 400);
      if (s.tracker_id) {
        const tr = await ep(`trackers/${encodeURIComponent(s.tracker_id)}`).catch(() => null);
        if (tr && !["pre_transit", "unknown", null, undefined, ""].includes(tr.status)) {
          const status = tr.status === "delivered" ? "delivered" : "in_transit";
          await admin.from("shipments").update({ status }).eq("id", s.id);
          return json({ error: "The carrier has already scanned this package, so the label can't be voided." }, 400);
        }
      }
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
