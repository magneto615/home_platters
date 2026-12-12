// Tests for supabase/functions/ship/tracking.ts (tracking pushes + customer shipping emails).
// Run: node --experimental-strip-types tests/tracking.test.mjs
import assert from "node:assert/strict";
import { handleTrackerEvent, mapStatus, trackUrl, customerEmail, pushFor } from "../supabase/functions/ship/tracking.ts";

const TEAM = "team@example.com";

function world({ shipment = {}, inquiry = {}, enabled = true, failSend = false } = {}) {
  const ship = { id: "s1", inquiry_id: "q1", status: "label", carrier: "USPS", tracking: "9400TEST", shipped_email_at: null, delivered_email_at: null, ...shipment };
  const inq = { id: "q1", name: "jane SMITH", email: "jane@example.com", status: "shipped", ...inquiry };
  const log = { pushes: [], emails: [], delivered: 0 };
  const deps = {
    findShipments: async (t) => (t === ship.tracking ? [{ ...ship }] : []),
    updateShipment: async (_id, patch) => Object.assign(ship, patch),
    claimEmail: async (_id, col) => { if (ship[col]) return false; ship[col] = "now"; return true; },
    releaseEmail: async (_id, col) => { ship[col] = null; },
    getInquiry: async () => inq,
    markDelivered: async () => { log.delivered++; },
    emailsEnabled: async () => enabled,
    isTeamAddress: async (e) => e.toLowerCase() === TEAM,
    push: async (title, text, url, tag) => log.pushes.push({ title, text, url, tag }),
    sendEmail: async (to, subject, text, html) => { if (failSend) throw new Error("gmail down"); log.emails.push({ to, subject, text, html }); },
  };
  return { ship, inq, log, deps };
}

const ev = (status, mode = "production", extra = {}) => ({
  description: "tracker.updated", mode,
  result: { tracking_code: "9400TEST", carrier: "USPS", status, est_delivery_date: "2026-12-16T00:00:00Z",
    public_url: "https://track.easypost.com/x", tracking_details: [{ message: "Accepted at USPS Origin Facility", status, tracking_location: { city: "PARAMUS", state: "NJ" } }], ...extra },
});

let n = 0;
async function test(name, fn) { await fn(); n++; console.log("ok -", name); }

await test("status mapping", () => {
  assert.equal(mapStatus("pre_transit"), null);
  assert.equal(mapStatus("failure"), "exception");
  assert.equal(mapStatus("return_to_sender"), "returned");
  assert.equal(trackUrl("USPS", "9400 1"), "https://tools.usps.com/go/TrackConfirmAction?tLabels=9400%201");
  assert.equal(trackUrl("OnTrac", "X", "https://track.easypost.com/x"), "https://track.easypost.com/x");
  assert.equal(trackUrl("OnTrac", "X", "javascript:alert(1)"), null);
});

await test("live: full journey gives 3 pushes and 2 customer emails, each once", async () => {
  const w = world();
  await handleTrackerEvent(ev("pre_transit"), w.deps);
  assert.equal(w.log.pushes.length, 0);
  await handleTrackerEvent(ev("in_transit"), w.deps);
  await handleTrackerEvent(ev("in_transit"), w.deps);            // another scan: nothing new
  await handleTrackerEvent(ev("out_for_delivery"), w.deps);
  await handleTrackerEvent(ev("delivered"), w.deps);
  await handleTrackerEvent(ev("delivered"), w.deps);             // EasyPost retry
  assert.deepEqual(w.log.pushes.map((p) => p.title), ["Shipped 🚚", "Out for delivery 🚚", "Delivered 📦"]);
  assert.equal(w.log.pushes[0].text, "jane SMITH's platter was picked up by USPS (Paramus, NJ)");
  assert.equal(w.log.pushes[0].url, "/admin/#/o/q1");
  assert.ok(w.log.pushes.every((p) => p.tag === "track-s1"));
  assert.deepEqual(w.log.emails.map((e) => e.subject), ["Your platter is on its way!", "Your platter was delivered"]);
  assert.ok(w.log.emails.every((e) => e.to === "jane@example.com"));
  assert.match(w.log.emails[0].text, /^Hi Jane,/);
  assert.match(w.log.emails[0].text, /tracking number is 9400TEST/);
  assert.match(w.log.emails[0].text, /Wednesday, December 16/);
  assert.match(w.log.emails[0].html, /Track your package/);
  assert.equal(w.log.delivered, 1);
  assert.equal(w.ship.status, "delivered");
});

await test("test mode: team gets pushes marked [Test], real customer gets no email", async () => {
  const w = world();
  await handleTrackerEvent(ev("in_transit", "test"), w.deps);
  await handleTrackerEvent(ev("delivered", "test"), w.deps);
  assert.deepEqual(w.log.pushes.map((p) => p.title), ["[Test] Shipped 🚚", "[Test] Delivered 📦"]);
  assert.equal(w.log.emails.length, 0);
  assert.equal(w.ship.shipped_email_at, null);
});

await test("test mode: an order with a team login's email does get the emails", async () => {
  const w = world({ inquiry: { email: "Team@Example.com" } });
  await handleTrackerEvent(ev("in_transit", "test"), w.deps);
  await handleTrackerEvent(ev("delivered", "test"), w.deps);
  assert.equal(w.log.emails.length, 2);
});

await test("emails switched off in Settings: pushes only", async () => {
  const w = world({ enabled: false });
  await handleTrackerEvent(ev("in_transit"), w.deps);
  await handleTrackerEvent(ev("delivered"), w.deps);
  assert.equal(w.log.pushes.length, 2);
  assert.equal(w.log.emails.length, 0);
});

await test("late in_transit after delivered: no push, no 'on its way' email", async () => {
  const w = world();
  await handleTrackerEvent(ev("delivered"), w.deps);
  await handleTrackerEvent(ev("in_transit"), w.deps);
  assert.deepEqual(w.log.pushes.map((p) => p.title), ["Delivered 📦"]);
  assert.deepEqual(w.log.emails.map((e) => e.subject), ["Your platter was delivered"]);
  assert.equal(w.ship.status, "delivered");
});

await test("missed delivery goes back to in transit quietly; problems are pushed with the carrier's words", async () => {
  const w = world({ shipment: { status: "out_for_delivery", shipped_email_at: "x" } });
  await handleTrackerEvent(ev("in_transit"), w.deps);
  assert.equal(w.log.pushes.length, 0);
  assert.equal(w.ship.status, "in_transit");
  await handleTrackerEvent(ev("failure", "production", { tracking_details: [{ message: "Addressee unknown" }] }), w.deps);
  assert.equal(w.log.pushes[0].title, "Delivery problem ⚠️");
  assert.equal(w.log.pushes[0].text, "jane SMITH's platter has a delivery problem: Addressee unknown");
  assert.equal(w.log.emails.length, 0);
});

await test("voided label and unknown tracking numbers are left alone", async () => {
  const w = world({ shipment: { status: "refunded" } });
  await handleTrackerEvent(ev("delivered"), w.deps);
  assert.equal(w.log.pushes.length + w.log.emails.length, 0);
  const w2 = world();
  await handleTrackerEvent({ ...ev("delivered"), result: { ...ev("delivered").result, tracking_code: "OTHER" } }, w2.deps);
  assert.equal(w2.log.pushes.length, 0);
  await handleTrackerEvent({ description: "batch.updated", result: {} }, w2.deps);
});

await test("a failed send is released so the next update retries it", async () => {
  const w = world({ failSend: true });
  await handleTrackerEvent(ev("in_transit"), w.deps);
  assert.equal(w.ship.shipped_email_at, null);
  w.deps.sendEmail = async (to, subject) => { w.log.emails.push({ to, subject }); };
  await handleTrackerEvent(ev("out_for_delivery"), w.deps);
  assert.deepEqual(w.log.emails.map((e) => e.subject), ["Your platter is on its way!"]);
});

await test("order without an email or not linked to an order: pushes only", async () => {
  const w = world({ inquiry: { email: null } });
  await handleTrackerEvent(ev("delivered"), w.deps);
  assert.equal(w.log.emails.length, 0);
  const w2 = world({ shipment: { inquiry_id: null } });
  await handleTrackerEvent(ev("delivered"), w2.deps);
  assert.equal(w2.log.pushes[0].text, "A platter was delivered (Paramus, NJ)");
  assert.equal(w2.log.delivered, 0);
});

await test("email text without an estimate or a known carrier link", () => {
  const m = customerEmail("shipped", { name: "", carrier: "OnTrac", tracking: "D1", url: null, est: null });
  assert.match(m.text, /^Hi there,/);
  assert.doesNotMatch(m.text, /expected|Track your package/);
  const p = pushFor("available_for_pickup", { carrier: "USPS", tracking_details: [] }, "Al", true);
  assert.equal(p.title, "[Test] Ready for pickup 📮");
});

console.log(`\n${n} tests passed`);
