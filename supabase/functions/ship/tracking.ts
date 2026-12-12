// Tracking updates from EasyPost → phone notifications for the team, and
// "shipped" / "delivered" emails to the customer.
//
// Kept free of Supabase / network imports so it can be tested on its own
// (tests/tracking.test.mjs). index.ts passes in the real database, push and mail.
//
// Rules:
// - The team (every device with notifications on) gets one push each time a package's
//   status changes: picked up (in transit), out for delivery, ready for pickup,
//   delivery problem, delivered, returned. Not for every single scan.
// - The customer gets an email when the carrier first scans the package ("on its way")
//   and when it is delivered. Each is sent once per package.
// - Customer emails only go out for LIVE (production) EasyPost events, so test labels
//   never email a real customer. The one exception is an order whose email is one of the
//   app's own logins (Chris or Eleni), so the whole flow can be tried with the test key.
// - Turning off site_settings.ship_emails_enabled stops the customer emails (pushes still go).

import { autoReplyHtml } from "../gmail/email-template.ts";

type Dict = Record<string, any>;

// shipments.status values: label | in_transit | out_for_delivery | available_for_pickup |
// exception | delivered | returned | refunded
export function mapStatus(epStatus: string): string | null {
  switch (epStatus) {
    case "in_transit": return "in_transit";
    case "out_for_delivery": return "out_for_delivery";
    case "available_for_pickup": return "available_for_pickup";
    case "failure": return "exception";
    case "delivered": return "delivered";
    case "return_to_sender": return "returned";
    default: return null; // unknown, pre_transit, cancelled, error: nothing to tell anyone
  }
}

const FINAL = ["delivered", "returned", "refunded"];
const NOT_MOVED = ["label", "pre_transit", "", null, undefined];

// Should the shipment row move from `from` to `to`? Never leaves a final state,
// and never goes back from a later step to "label".
export function shouldUpdate(from: string | null, to: string) {
  if (FINAL.includes(String(from))) return false;
  return from !== to;
}

// Should the team get a push for this change? (Going back to "in transit" after a missed
// delivery is recorded quietly; the "picked up" push only comes the first time.)
export function shouldPush(from: string | null, to: string) {
  if (to === "in_transit") return NOT_MOVED.includes(from as any);
  return true;
}

const CARRIER_NAME: Record<string, string> = { USPS: "USPS", UPS: "UPS", FedEx: "FedEx", FEDEX: "FedEx", DHLExpress: "DHL" };
export const carrierName = (c: string) => CARRIER_NAME[c] ?? c ?? "the carrier";

export function trackUrl(carrier: string, code: string, publicUrl?: string | null) {
  const c = encodeURIComponent(code);
  if (carrier === "USPS") return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${c}`;
  if (carrier === "UPS") return `https://www.ups.com/track?tracknum=${c}`;
  if (/^fedex$/i.test(carrier)) return `https://www.fedex.com/fedextrack/?trknbr=${c}`;
  if (/^dhl/i.test(carrier)) return `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${c}`;
  return publicUrl && /^https:\/\//.test(publicUrl) ? publicUrl : null;
}

function latestDetail(t: Dict): Dict {
  const d = Array.isArray(t.tracking_details) ? t.tracking_details : [];
  return d.length ? d[d.length - 1] : {};
}
function where(detail: Dict) {
  const l = detail.tracking_location ?? {};
  return [l.city, l.state].filter(Boolean).map((x: string) => x.charAt(0) + x.slice(1).toLowerCase()).join(", ").replace(/, (\w\w)$/i, (_m, s) => ", " + s.toUpperCase());
}

const PUSH_TITLE: Record<string, string> = {
  in_transit: "Shipped 🚚", out_for_delivery: "Out for delivery 🚚", available_for_pickup: "Ready for pickup 📮",
  exception: "Delivery problem ⚠️", delivered: "Delivered 📦", returned: "Returning to you ↩️",
};

export function pushFor(to: string, t: Dict, customer: string | null, test: boolean) {
  const d = latestDetail(t);
  const who = customer ? `${customer}'s platter` : "A platter";
  const place = where(d);
  const msg = String(d.message ?? "").replace(/\s+/g, " ").trim();
  const lead = {
    in_transit: `${who} was picked up by ${carrierName(t.carrier)}`,
    out_for_delivery: `${who} is out for delivery`,
    available_for_pickup: `${who} is waiting at ${carrierName(t.carrier)} for pickup`,
    exception: `${who} has a delivery problem`,
    delivered: `${who} was delivered`,
    returned: `${who} is being returned`,
  }[to] ?? `${who}: ${to}`;
  const extra = to === "exception" && msg ? `: ${msg}` : place ? ` (${place})` : "";
  return { title: (test ? "[Test] " : "") + (PUSH_TITLE[to] ?? "Tracking update"), text: (lead + extra).slice(0, 160) };
}

function niceFirstName(name: string | null) {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!first) return "there";
  return first === first.toUpperCase() || first === first.toLowerCase()
    ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : first;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

// The two customer emails, in Eleni's voice. Returns plain text + branded HTML.
export function customerEmail(kind: "shipped" | "delivered", o: { name: string | null; carrier: string; tracking: string; url: string | null; est?: string | null }) {
  const first = niceFirstName(o.name);
  if (kind === "shipped") {
    const subject = "Your platter is on its way!";
    const lines = [
      `Hi ${first},`,
      `Good news: your platter is on its way! It shipped with ${carrierName(o.carrier)}, and the tracking number is ${o.tracking}.` +
        (o.est ? ` It's expected to arrive ${fmtDate(o.est)}.` : ""),
      `Thank you so much for your order. I hope you love it!`,
      `Warmly,\nEleni`,
    ];
    const text = lines.join("\n\n");
    const html = autoReplyHtml(text, subject, o.url ? { label: "Track your package", href: o.url } : undefined,
      `${first}, your platter shipped with ${carrierName(o.carrier)}.`);
    return { subject, text: o.url ? `${text}\n\nTrack your package: ${o.url}` : text, html };
  }
  const subject = "Your platter was delivered";
  const text = [
    `Hi ${first},`,
    `Your platter was just delivered! I hope it arrived safely and that you love it.`,
    `If anything isn't right, just reply to this email and let me know.`,
    `Warmly,\nEleni`,
  ].join("\n\n");
  const html = autoReplyHtml(text, subject, undefined, `${first}, your platter was delivered.`);
  return { subject, text, html };
}

// ---------- the webhook handler ----------
export type Deps = {
  findShipments(tracking: string): Promise<Dict[]>;                       // id, inquiry_id, status, carrier, tracking, shipped_email_at, delivered_email_at
  updateShipment(id: string, patch: Dict): Promise<void>;
  claimEmail(id: string, column: "shipped_email_at" | "delivered_email_at"): Promise<boolean>;   // true = we set it (it was empty)
  releaseEmail(id: string, column: "shipped_email_at" | "delivered_email_at"): Promise<void>;
  getInquiry(id: string): Promise<Dict | null>;                           // name, email
  markDelivered(inquiryId: string): Promise<void>;
  emailsEnabled(): Promise<boolean>;
  push(title: string, text: string, url: string, tag: string): Promise<void>;
  sendEmail(to: string, subject: string, text: string, html: string): Promise<void>;
  isTeamAddress(email: string): Promise<boolean>;                         // one of the app's logins (for test-mode emails)
  log?(...a: unknown[]): void;
};

export async function handleTrackerEvent(ev: Dict, deps: Deps) {
  const out: Dict = { pushes: 0, emails: [] as string[] };
  if (!String(ev?.description ?? "").startsWith("tracker.")) return out;
  const t = ev.result ?? {};
  if (!t.tracking_code) return out;
  const to = mapStatus(t.status);
  const live = ev.mode === "production";
  const rows = await deps.findShipments(t.tracking_code);

  for (const s of rows) {
    if (to && shouldUpdate(s.status, to)) {
      await deps.updateShipment(s.id, { status: to, delivered_at: to === "delivered" ? new Date().toISOString() : null });
      const inq = s.inquiry_id ? await deps.getInquiry(s.inquiry_id) : null;
      if (to === "delivered" && s.inquiry_id) await deps.markDelivered(s.inquiry_id);
      if (shouldPush(s.status, to)) {
        const p = pushFor(to, t, inq?.name ?? null, !live);
        await deps.push(p.title, p.text, s.inquiry_id ? `/admin/#/o/${s.inquiry_id}` : "/admin/", `track-${s.id}`);
        out.pushes++;
      }
    }

    // customer emails: "on its way" at the first carrier scan, "delivered" when delivered
    const kind = t.status === "delivered" ? "delivered"
      : ["in_transit", "out_for_delivery", "available_for_pickup"].includes(t.status) ? "shipped" : null;
    if (!kind || !s.inquiry_id || s.status === "refunded") continue;
    const column = kind === "shipped" ? "shipped_email_at" : "delivered_email_at";
    if (s[column]) continue;
    if (kind === "shipped" && (s.status === "delivered" || s.delivered_email_at)) continue;   // late event: already delivered
    const inq = await deps.getInquiry(s.inquiry_id);
    const email = String(inq?.email ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    if (!live && !(await deps.isTeamAddress(email))) continue;                                 // test labels never email customers
    if (!(await deps.emailsEnabled())) continue;
    if (!(await deps.claimEmail(s.id, column))) continue;                                      // another delivery of this webhook got it
    const m = customerEmail(kind, { name: inq?.name ?? null, carrier: t.carrier ?? s.carrier, tracking: t.tracking_code,
      url: trackUrl(t.carrier ?? s.carrier, t.tracking_code, t.public_url), est: t.est_delivery_date ?? null });
    try {
      await deps.sendEmail(email, m.subject, m.text, m.html);
      out.emails.push(kind);
    } catch (e) {
      deps.log?.("ship email failed", kind, (e as Error).message);
      await deps.releaseEmail(s.id, column);                                                   // try again on the next update
    }
  }
  return out;
}
