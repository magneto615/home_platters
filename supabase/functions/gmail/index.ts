// Gmail connector for the Orders app: uses the order@ Google Workspace mailbox
// (via the official Gmail API) to show each customer's email conversations in
// their order, send replies from order@, notify about new customer emails, and
// send the automatic "inquiry received" email.
//
// Routes (deploy with --no-verify-jwt; each route checks access itself):
//   POST /gmail            app actions, needs a signed-in user's token
//   GET  /gmail/oauth      Google sign-in callback (checks a one-time state)
//   POST /gmail/sync       mailbox check + auto-reply, needs the x-push-secret header
//
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PUSH_SECRET

import { createClient } from "jsr:@supabase/supabase-js@2";
import { autoReplyHtml, invoiceHtml } from "./email-template.ts";
import { invoicePdf } from "./invoice-pdf.ts";
import { driveBackup, isBackupHour, nextFailState } from "./drive-backup.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const INTERNAL_SECRET = Deno.env.get("PUSH_SECRET") ?? "";
const REDIRECT_URI = `${SB_URL}/functions/v1/gmail/oauth`;
const DOMAIN = "homepaintedplatters.com";
const APP_URL = "https://www.homepaintedplatters.com/admin/";
const SCOPES = [
  "openid", "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.modify",   // only used to move the test address's emails to Trash
  "https://www.googleapis.com/auth/drive.file",     // only files this app creates (the inquiries Google Sheet)
].join(" ");
// The ONLY address whose emails may be moved to Trash (testing). Enforced here, on the server.
const TEST_EMAIL = "chris.diamantes@gmail.com";
const ORIGINS = ["https://www.homepaintedplatters.com", "https://homepaintedplatters.com"];
const PLATTERS: Record<string, string> = {
  "9in-round": '9" Round', "11in-round": '11" Round', "14x11-wavy": '14" x 11" Wavy',
  "15x11-rectangle": '15" x 11" Rectangle', "15x11-oval": '15" x 11" Oval',
};

type Dict = Record<string, any>;

// Website form services email notifications about EVERY customer and also copy the test
// account, so for those only the "Reply-To" (who submitted the form) decides.
const FORM_SENDERS = /@(?:[\w-]+\.)*usebasin\.com\b|formresponses@netlify\.com/i;
function isTestAccountEmail(m: Record<string, any>) {
  // exact address match (not lookalikes that merely contain the address)
  const exact = new RegExp(`(^|[\\s<,;"'])${TEST_EMAIL.replace(/[.]/g, "\\.")}($|[\\s>,;"'])`, "i");
  const h = (name: string) =>
    (m.payload?.headers ?? []).find((x: Record<string, string>) => x.name.toLowerCase() === name.toLowerCase())?.value ?? "";
  if (FORM_SENDERS.test(h("From"))) return exact.test(h("Reply-To"));   // only the test account's own form submissions
  if (h("X-HPP-Alert")) return exact.test(h("Reply-To"));               // the app's alerts: only about the test account's own inquiry
  return ["From", "To", "Cc"].some((n) => exact.test(h(n)));
}

// ---------- Google auth ----------
async function getAuth(): Promise<Dict | null> {
  const { data } = await admin.from("gmail_auth").select("*").eq("id", 1).maybeSingle();
  return data;
}

let tokenCache: { token: string; exp: number } | null = null;
async function accessToken(auth: Dict): Promise<string> {
  if (tokenCache && tokenCache.exp > Date.now() + 60_000) return tokenCache.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
      refresh_token: auth.refresh_token, grant_type: "refresh_token",
    }),
  });
  const j = await res.json();
  if (!res.ok) {
    const msg = j.error === "invalid_grant" ? "Gmail access was removed or expired. Reconnect Gmail." : `Google error: ${j.error ?? res.status}`;
    await admin.from("gmail_auth").update({ last_error: msg }).eq("id", 1);
    throw new Error(msg);
  }
  tokenCache = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return j.access_token;
}

async function gmail(token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(j?.error?.message ?? `Gmail error ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return j;
}

// ---------- message parsing ----------
const header = (m: Dict, name: string) =>
  (m.payload?.headers ?? []).find((h: Dict) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

function b64urlToBytes(s: string) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
const decodeText = (s: string) => new TextDecoder().decode(b64urlToBytes(s));

function parseAddress(v: string) {
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
  return m ? { name: m[1].trim(), email: m[2].trim().toLowerCase() } : { name: "", email: v.trim().toLowerCase() };
}

function htmlToText(h: string) {
  return h
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n").trim();
}

// Hide the quoted earlier conversation that email apps append to replies.
function splitQuoted(t: string) {
  const markers = [
    /\n[^\n]*On [^\n]{5,200}(?:\n[^\n]{0,120})?wrote:\s*\n/,
    /\n-{2,}\s*Original Message\s*-{2,}/i,
    /\n_{5,}\s*\nFrom: /,
    /\nFrom: [^\n]+\n(?:Sent|Date): /,
  ];
  let cut = t.length;
  for (const re of markers) { const m = t.match(re); if (m && m.index! < cut) cut = m.index!; }
  let main = t.slice(0, cut);
  main = main.split("\n").filter((l, i, a) => !(l.startsWith(">") && a.slice(i).every((x) => x.startsWith(">") || !x.trim()))).join("\n");
  return { text: main.trim(), quoted: t.slice(cut).trim() };
}

function walk(part: Dict, out: Dict) {
  const mt = part.mimeType ?? "";
  if (part.filename && part.body?.attachmentId) {
    out.attachments.push({ filename: part.filename, mimeType: mt, size: part.body.size ?? 0, attachmentId: part.body.attachmentId });
  } else if (mt === "text/plain" && part.body?.data && out.text == null) out.text = decodeText(part.body.data);
  else if (mt === "text/html" && part.body?.data && out.html == null) out.html = decodeText(part.body.data);
  for (const p of part.parts ?? []) walk(p, out);
}

function parseMessage(m: Dict, me: string) {
  const out: Dict = { text: null, html: null, attachments: [] };
  walk(m.payload ?? {}, out);
  const raw = out.text ?? (out.html ? htmlToText(out.html) : (m.snippet ?? ""));
  const { text, quoted } = splitQuoted("\n" + raw.replace(/\r\n/g, "\n"));
  const from = parseAddress(header(m, "From"));
  return {
    id: m.id, threadId: m.threadId,
    date: new Date(Number(m.internalDate)).toISOString(),
    from, to: header(m, "To"), subject: header(m, "Subject"),
    messageId: header(m, "Message-ID") || header(m, "Message-Id"),
    text, hasQuoted: !!quoted,
    attachments: out.attachments,
    outgoing: from.email === me.toLowerCase(),
    isAlert: !!header(m, "X-HPP-Alert"),
  };
}

// mentions: also include emails that only mention the address (e.g. Basin's form notifications)
async function conversation(token: string, me: string, email: string, mentions = false) {
  const q = encodeURIComponent(`(from:${email} OR to:${email}${mentions ? ` OR "${email}"` : ""}) -in:chats -in:drafts`);
  const list = await gmail(token, `messages?q=${q}&maxResults=40&includeSpamTrash=false`);
  const ids: string[] = (list.messages ?? []).map((x: Dict) => x.id);
  const msgs = await Promise.all(ids.map((id) => gmail(token, `messages/${id}?format=full`)));
  return msgs.map((m) => parseMessage(m, me))
    // website-form notifications (Basin) repeat the order details and are mostly layout, so
    // they're left out of conversations (the "mentions" search used for imports keeps them)
    .filter((m) => mentions || (!FORM_SENDERS.test(m.from.email) && !m.isAlert))   // app alerts are for the team, not the conversation
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ---------- sending ----------
const encWord = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(s)))}?=`;
function bytesToB64(bytes: Uint8Array) { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); }

type Attachment = { filename: string; mimeType: string; data: string }; // data = base64
async function sendMail(token: string, opts: { fromName: string; fromEmail: string; to: string; subject: string; body: string; threadId?: string; inReplyTo?: string; replyTo?: string; alert?: boolean; html?: string; attachments?: Attachment[] }) {
  const lines = [
    `From: ${encWord(opts.fromName)} <${opts.fromEmail}>`,
    `To: ${opts.to}`,
    `Subject: ${encWord(opts.subject)}`,
    "MIME-Version: 1.0",
  ];
  if (opts.inReplyTo) lines.push(`In-Reply-To: ${opts.inReplyTo}`, `References: ${opts.inReplyTo}`);
  if (opts.replyTo) lines.push(`Reply-To: ${opts.replyTo}`);
  if (opts.alert) lines.push("X-HPP-Alert: new-inquiry");   // marks the app's own alert emails
  const enc = (s: string) => bytesToB64(new TextEncoder().encode(s)).replace(/.{76}/g, "$&\r\n");
  let body: string;
  if (opts.html) {
    // plain text + designed HTML version in one email; mail apps show the best one they support
    const boundary = "hpp-alt-" + crypto.randomUUID();
    lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    body =
      `--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${enc(opts.body)}\r\n` +
      `--${boundary}\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${enc(opts.html)}\r\n` +
      `--${boundary}--`;
  } else {
    lines.push("Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64");
    body = enc(opts.body);
  }
  if (opts.attachments?.length) {
    // wrap the message so files can ride along: [text or text+html] + each file
    const mixed = "hpp-mix-" + crypto.randomUUID();
    const ct = lines.findIndex((l) => l.startsWith("Content-Type:"));
    const inner = lines.splice(ct).join("\r\n"); // the message's own Content-Type (+ encoding) headers
    lines.push(`Content-Type: multipart/mixed; boundary="${mixed}"`);
    const safe = (n: string) => n.replace(/[\r\n"]/g, "").slice(0, 120) || "file";
    body = `--${mixed}\r\n${inner}\r\n\r\n${body}\r\n` +
      opts.attachments.map((a) =>
        `--${mixed}\r\nContent-Type: ${a.mimeType}; name="${safe(a.filename)}"\r\nContent-Disposition: attachment; filename="${safe(a.filename)}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${a.data.replace(/\s+/g, "").replace(/.{76}/g, "$&\r\n")}\r\n`).join("") +
      `--${mixed}--`;
  }
  const raw = bytesToB64(new TextEncoder().encode(lines.join("\r\n") + "\r\n\r\n" + body))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return gmail(token, "messages/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts.threadId ? { raw, threadId: opts.threadId } : { raw }),
  });
}

async function settings() {
  const { data } = await admin.from("site_settings").select("*").eq("id", 1).maybeSingle();
  return data ?? {};
}

function niceFirstName(name: string | null) {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!first) return "there";
  return first === first.toUpperCase() || first === first.toLowerCase()
    ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : first;
}

const DEFAULT_REVIEW_BODY = `Hi {first_name},

I hope you're enjoying your {platter}! It was a joy to paint.

If you have a minute, would you leave a short review? It helps other people find a handmade gift like yours, and it means a lot to a small business.

Thank you so much,
Eleni`;

function fillTemplate(t: string, inq: Dict) {
  return t
    .replace(/\{first_name\}/g, niceFirstName(inq.name))
    .replace(/\{name\}/g, (inq.name ?? "").trim() || "there")
    // an order with several plates (its Plates list) reads "your platters"
    .replace(/\{platter\}/g, Array.isArray(inq.pieces) && inq.pieces.length > 1 ? "platters" : PLATTERS[inq.platter] ?? inq.platter ?? "platter");
}

// ---------- background: mailbox check & auto-reply ----------
const SKIP_SENDERS = /(no-?reply|mailer-daemon|postmaster|usebasin|supabase|notifications?@|bounce)/i;

async function notify(title: string, text: string, url: string, tag: string) {
  await fetch(`${SB_URL}/functions/v1/send-push`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-push-secret": INTERNAL_SECRET },
    body: JSON.stringify({ custom: true, title, text, url, tag }),
  }).catch(() => {});
}

async function sync() {
  const auth = await getAuth();
  if (!auth || !CLIENT_ID) return { skipped: "not connected" };
  const token = await accessToken(auth);
  if (!auth.history_id) {
    const p = await gmail(token, "profile");
    await admin.from("gmail_auth").update({ history_id: String(p.historyId), last_sync_at: new Date().toISOString(), last_error: null }).eq("id", 1);
    return { started: true };
  }
  let page: string | undefined, latest = auth.history_id;
  const added = new Set<string>();
  try {
    do {
      const h = await gmail(token, `history?startHistoryId=${auth.history_id}&historyTypes=messageAdded&labelId=INBOX${page ? `&pageToken=${page}` : ""}`);
      for (const rec of h.history ?? []) for (const a of rec.messagesAdded ?? []) {
        const labels: string[] = a.message?.labelIds ?? [];
        if (labels.includes("INBOX") && !labels.includes("SENT") && !labels.includes("SPAM") && !labels.includes("DRAFT")) added.add(a.message.id);
      }
      latest = h.historyId ?? latest; page = h.nextPageToken;
    } while (page);
  } catch (e) {
    if ((e as { status?: number }).status === 404) { // history too old: start fresh from now
      const p = await gmail(token, "profile");
      await admin.from("gmail_auth").update({ history_id: String(p.historyId), last_sync_at: new Date().toISOString() }).eq("id", 1);
      return { reset: true };
    }
    throw e;
  }
  let matched = 0;
  for (const id of added) {
    // an email deleted for good since it arrived is gone (404): skip it, or every later check would stop here too
    const m = await gmail(token, `messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`)
      .catch((e) => { if (e.status === 404) return null; throw e; });
    if (!m) continue;
    const from = parseAddress(header(m, "From"));
    if (!from.email || from.email === auth.email.toLowerCase() || from.email.endsWith("@" + DOMAIN) || SKIP_SENDERS.test(from.email)) continue;
    const { data: inq } = await admin.from("inquiries").select("id,name,status")
      .ilike("email", from.email.replace(/[\\%_]/g, "\\$&")).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!inq) continue;
    matched++;
    await admin.from("inquiries").update({ email_unread: true, last_email_at: new Date(Number(m.internalDate)).toISOString() }).eq("id", inq.id);
    await notify(`New email from ${inq.name || from.name || from.email}`, header(m, "Subject") || m.snippet || "", `/admin/#/o/${encodeURIComponent(inq.id)}`, `email-${id}`);
  }
  await admin.from("gmail_auth").update({ history_id: String(latest), last_sync_at: new Date().toISOString(), last_error: null }).eq("id", 1);
  return { checked: added.size, matched };
}

// "New order inquiry" email to the team (replaces Basin's notification emails).
// Reply-To is the customer, so hitting Reply in Gmail answers them directly.
async function newInquiryAlert(inquiryId: string) {
  const s = await settings();
  if (s.alert_enabled === false) return { skipped: "alerts off" };
  const to = String(s.alert_emails ?? "").split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
  if (!to.length) return { skipped: "no recipients" };
  const auth = await getAuth();
  if (!auth) return { skipped: "not connected" };
  await new Promise((r) => setTimeout(r, 6000));   // give the website a moment to finish uploading photos
  const { data: inq } = await admin.from("inquiries").select("*").eq("id", inquiryId).maybeSingle();
  if (!inq || inq.status !== "new" || inq.source !== "website" || inq.raw?.imported) return { skipped: "not eligible" };
  const photos = Array.isArray(inq.photos) ? inq.photos.length : 0;
  const line = (k: string, v: unknown) => (v ? `${k}: ${v}\n` : "");
  const text =
    `New order inquiry from the website\n\n` +
    line("Name", inq.name) + line("Email", inq.email) + line("Phone", inq.phone) + line("Address", inq.address) +
    line("Platter", PLATTERS[inq.platter] ?? inq.platter) + line("Stand", inq.stand) +
    `Photos: ${photos ? `${photos} (view them in the app)` : "none"}\n` +
    (inq.message ? `\nMessage:\n${inq.message}\n` : "") +
    `\nReply to this email to answer ${niceFirstName(inq.name)} directly.`;
  const token = await accessToken(auth);
  await sendMail(token, {
    fromName: s.email_from_name || "Home Painted Platters", fromEmail: auth.email, to: to.join(", "),
    subject: `New order inquiry – ${(inq.name ?? "").trim() || inq.email}`, body: text,
    replyTo: inq.email || undefined, alert: true,
  });
  return { sent: to.length };
}

async function autoReply(inquiryId: string) {
  const s = await settings();
  if (!s.auto_reply_enabled) return { skipped: "auto-reply off" };
  const auth = await getAuth();
  if (!auth) return { skipped: "not connected" };
  const { data: inq } = await admin.from("inquiries").select("*").eq("id", inquiryId).maybeSingle();
  if (!inq || !inq.email || inq.status !== "new" || inq.source !== "website" || inq.raw?.imported) return { skipped: "not eligible" };
  const token = await accessToken(auth);
  await sendMail(token, {
    fromName: s.email_from_name || "Home Painted Platters", fromEmail: auth.email, to: inq.email,
    subject: fillTemplate(s.auto_reply_subject, inq), body: fillTemplate(s.auto_reply_body, inq),
    html: autoReplyHtml(fillTemplate(s.auto_reply_body, inq), fillTemplate(s.auto_reply_subject, inq)),
  });
  await admin.from("inquiries").update({ last_email_at: new Date().toISOString() }).eq("id", inq.id);
  await admin.from("site_settings").update({ auto_reply_last_sent_at: new Date().toISOString() }).eq("id", 1);
  return { sent: true };
}

// ---------- Google Sheet copy of every inquiry ----------
const SHEET_TAB = "Inquiries";
const SHEET_HEADER = ["Received", "Name", "Email", "Phone", "Address", "Platter", "Stand", "Message", "Photos", "Open in app", "Order ID"];

async function sheets(token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets${path}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(j?.error?.message ?? `Sheets error ${res.status}`);
    const friendly = /has not been used|is disabled|SERVICE_DISABLED/i.test(msg) ? "Turn on the Google Sheets API in Google Cloud, then try again."
      : res.status === 403 ? "Google Sheets needs permission: tap Reconnect on the Email page." : msg;
    throw new Error(friendly);
  }
  return j;
}

function sheetRow(inq: Dict) {
  return [
    new Date(inq.created_at).toLocaleString("en-US", { timeZone: "America/New_York" }),
    inq.name ?? "", inq.email ?? "", inq.phone ?? "", inq.address ?? "",
    PLATTERS[inq.platter] ?? inq.platter ?? "", inq.stand ?? "", inq.message ?? "",
    Array.isArray(inq.photos) ? inq.photos.length : 0,
    `${APP_URL}#/o/${encodeURIComponent(inq.id)}`, inq.id,
  ];
}

// Creates the sheet the first time (with every existing order), then returns its id.
async function ensureSheet(token: string, auth: Dict): Promise<string> {
  if (auth.sheet_id) return auth.sheet_id;
  const created = await sheets(token, "", {
    method: "POST",
    body: JSON.stringify({
      properties: { title: "Home Painted Platters – Inquiries" },
      sheets: [{ properties: { title: SHEET_TAB, gridProperties: { frozenRowCount: 1 } } }],
    }),
  });
  const id = created.spreadsheetId as string;
  const { data: all } = await admin.from("inquiries").select("*").order("created_at", { ascending: true });
  await sheets(token, `/${id}/values/${SHEET_TAB}!A1:append?valueInputOption=RAW`, {
    method: "POST", body: JSON.stringify({ values: [SHEET_HEADER, ...(all ?? []).map(sheetRow)] }),
  });
  await admin.from("gmail_auth").update({ sheet_id: id }).eq("id", 1);
  auth.sheet_id = id;
  return id;
}

async function addToSheet(inquiryId: string) {
  const auth = await getAuth();
  if (!auth) return { skipped: "not connected" };
  const { data: inq } = await admin.from("inquiries").select("*").eq("id", inquiryId).maybeSingle();
  if (!inq || inq.raw?.imported) return { skipped: "not eligible" };
  const token = await accessToken(auth);
  const had = !!auth.sheet_id;
  const id = await ensureSheet(token, auth);           // a brand-new sheet already includes this order
  if (had) {
    await sheets(token, `/${id}/values/${SHEET_TAB}!A1:append?valueInputOption=RAW`, {
      method: "POST", body: JSON.stringify({ values: [sheetRow(inq)] }),
    });
  }
  return { added: true };
}

// ---------- weekly backup email ----------
function csvCell(v: unknown) {
  const s = v == null ? "" : Array.isArray(v) || typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function sendBackup(to?: string) {
  const auth = await getAuth();
  if (!auth) return { skipped: "not connected" };
  const tables = ["inquiries", "site_products", "site_addons", "site_gallery", "site_settings"];
  const data: Record<string, Dict[]> = {};
  for (const t of tables) {
    const { data: rows, error } = await admin.from(t).select("*");
    if (error) throw new Error(`backup: ${t}: ${error.message}`);
    data[t] = rows ?? [];
  }
  const day = new Date().toISOString().slice(0, 10);
  const orders = [...data.inquiries].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const cols = ["created_at", "status", "name", "email", "phone", "address", "platter", "stand", "pieces", "ship_address", "delivery", "price", "tracking", "message", "notes", "source", "photos", "id"];
  const csv = "﻿" + [cols.join(","), ...orders.map((r) => cols.map((c) => csvCell(c === "platter" ? (PLATTERS[r[c]] ?? r[c]) : r[c])).join(","))].join("\r\n");
  const json = JSON.stringify({ exported_at: new Date().toISOString(), note: "Home Painted Platters backup. Photos are stored in the app; 'photos' lists them.", ...data }, null, 2);
  const counts: Record<string, number> = {};
  for (const r of orders) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const summary = `Weekly backup of the Orders app (${day}).\n\n` +
    `Orders: ${orders.length}  (${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"})\n` +
    `Products: ${data.site_products.length} · Add-ons: ${data.site_addons.length} · Gallery photos: ${data.site_gallery.length}\n\n` +
    `Attached:\n- orders-${day}.csv (opens in Excel / Google Sheets)\n- backup-${day}.json (everything, for restoring)\n\n` +
    `Keep these emails; each one is a complete copy as of that day. Customer photos stay in the app.`;
  const token = await accessToken(auth);
  const s = await settings();
  const boundary = "hpp-" + crypto.randomUUID();
  const b64 = (str: string) => bytesToB64(new TextEncoder().encode(str)).replace(/.{76}/g, "$&\r\n");
  const part = (type: string, name: string | null, body: string) =>
    `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8${name ? `; name="${name}"` : ""}\r\n` +
    (name ? `Content-Disposition: attachment; filename="${name}"\r\n` : "") +
    `Content-Transfer-Encoding: base64\r\n\r\n${b64(body)}\r\n`;
  const mime =
    `From: ${encWord(s.email_from_name || "Home Painted Platters")} <${auth.email}>\r\n` +
    `To: ${to || auth.email}\r\n` +
    `Subject: ${encWord(`Weekly backup – Home Painted Platters – ${day}`)}\r\n` +
    `MIME-Version: 1.0\r\nX-HPP-Alert: backup\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n` +
    part("text/plain", null, summary) +
    part("text/csv", `orders-${day}.csv`, csv) +
    part("application/json", `backup-${day}.json`, json) +
    `--${boundary}--`;
  const raw = bytesToB64(new TextEncoder().encode(mime)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await gmail(token, "messages/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ raw }) });
  return { sent: true, to: to || auth.email, orders: orders.length };
}

// ---------- order files → Google Drive (see drive-backup.ts) ----------
// Runs in the background: nightly at 1 AM New York time from pg_cron, or "Back up now" in the app.
// A lock stops two runs overlapping. Each run uploads for ~100 s; if files are left, the nightly run
// hands over to a fresh run straight away (up to MAX_PARTS), so one night finishes the job.
// A failed night is simply retried the next night; after 3 failed nights in a row the team is emailed.
const MAX_PARTS = 20;
type BackupRun = { nightly?: boolean; part?: number; hadFailure?: boolean };

async function runDriveBackup(run: BackupRun = {}) {
  const auth = await getAuth();
  if (!auth) {
    if (run.nightly) await finishNight(null, true, "Gmail / Google isn't connected in the app.");
    return { skipped: "not connected" };
  }
  const lockedSince = auth.drive_backup_running_at ? Date.now() - new Date(auth.drive_backup_running_at).getTime() : Infinity;
  if (lockedSince < 3 * 60_000) return { skipped: "already running" };
  await admin.from("gmail_auth").update({ drive_backup_running_at: new Date().toISOString() }).eq("id", 1);
  let failed = !!run.hadFailure, problem = "", remaining = 0;
  let result: unknown;
  try {
    const token = await accessToken(auth);
    const out = await driveBackup(admin, token, auth);
    remaining = out.summary.remaining ?? 0;
    if (out.summary.failed) { failed = true; problem = out.errors.join("\n"); }
    await admin.from("gmail_auth").update({
      drive_backup_at: new Date().toISOString(), drive_backup_summary: out.summary,
      drive_backup_error: out.errors.length ? out.errors.join("\n") : null,
    }).eq("id", 1);
    result = out;
  } catch (e) {
    console.error(e);
    failed = true; problem = (e as Error).message;
    await admin.from("gmail_auth").update({ drive_backup_error: problem }).eq("id", 1);
    result = { error: problem };
  } finally {
    await admin.from("gmail_auth").update({ drive_backup_running_at: null }).eq("id", 1);
  }
  const part = run.part ?? 1;
  if (run.nightly && remaining > 0 && part < MAX_PARTS) {
    // more to copy tonight: start the next part as its own request (fresh time limit)
    await fetch(`${SB_URL}/functions/v1/gmail/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-push-secret": INTERNAL_SECRET },
      body: JSON.stringify({ action: "drive_backup", nightly: true, continued: true, part: part + 1, hadFailure: failed }),
    }).catch((e) => console.error("next part", e));
    return result;
  }
  if (run.nightly) await finishNight(auth, failed, problem || (remaining > 0 ? `${remaining} orders still waiting after ${part} runs.` : ""));
  else if (!failed && remaining === 0) await admin.from("gmail_auth").update({ drive_backup_fail_count: 0 }).eq("id", 1);  // a clean manual run clears it
  return result;
}

// Records how the night went and emails the team (their app logins) on the 3rd failed night in a row.
async function finishNight(auth: Dict | null, failed: boolean, problem: string) {
  const { data: row } = await admin.from("gmail_auth").select("drive_backup_fail_count").eq("id", 1).maybeSingle();
  const { count, alert } = nextFailState(row?.drive_backup_fail_count ?? 0, failed);
  await admin.from("gmail_auth").update({ drive_backup_fail_count: count }).eq("id", 1);
  if (!alert) return;
  const title = `Drive backup has failed ${count} nights in a row`;
  const text =
    `The nightly backup of order files to Google Drive has failed ${count} nights in a row.\n\n` +
    (problem ? `Last error:\n${problem}\n\n` : "") +
    `It will try again tonight at 1 AM. To check it now, open the Orders app, go to Settings, then Email & auto-reply, and press "Back up now".\n\n` +
    `${APP_URL}#/site/more`;
  try {
    if (!auth) throw new Error("not connected");
    const { data } = await admin.auth.admin.listUsers({ perPage: 200 });
    const to = (data?.users ?? []).map((u) => u.email).filter((e): e is string => !!e);
    if (!to.length) throw new Error("no team logins");
    const s = await settings();
    await sendMail(await accessToken(auth), {
      fromName: s.email_from_name || "Home Painted Platters", fromEmail: auth.email,
      to: to.join(", "), subject: title, body: text, alert: true,
    });
  } catch (e) {
    console.error("backup alert email", e);
    await notify(title, "Open Settings → Email & auto-reply to check it.", "/admin/#/site/more", "drive-backup-failed");   // phone alert instead
  }
}
function inBackground(p: Promise<unknown>) {
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(p);
}

// ---------- HTTP ----------
const page = (title: string, msg: string) => new Response(
  `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>${title}</title>
   <body style="font-family:-apple-system,system-ui,sans-serif;background:#F8F6F3;color:#2B2B2B;padding:40px 20px;text-align:center">
   <h2 style="font-family:Georgia,serif;font-weight:normal">${title}</h2><p>${msg}</p>
   <p><a href="${APP_URL}#/site/email" style="color:#2B2B2B">Back to the Orders app</a></p></body>`,
  { headers: { "Content-Type": "text/html; charset=utf-8" } });

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");

  // Google sign-in callback
  if (path.endsWith("/oauth")) {
    const code = url.searchParams.get("code"), state = url.searchParams.get("state") ?? "";
    if (url.searchParams.get("error")) return page("Gmail not connected", "Google sign-in was cancelled.");
    const { data: st } = await admin.from("gmail_oauth_states").select("*").eq("state", state).maybeSingle();
    await admin.from("gmail_oauth_states").delete().eq("state", state);
    if (!code || !st || Date.now() - new Date(st.created_at).getTime() > 15 * 60_000) {
      return page("Link expired", "Please start again from the app: Edit Website → General → Email.");
    }
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: REDIRECT_URI, grant_type: "authorization_code" }),
    });
    const tok = await res.json();
    if (!res.ok || !tok.refresh_token) return page("Gmail not connected", `Google didn't grant access (${tok.error ?? "no refresh token"}). Please try again.`);
    const profile = await gmail(tok.access_token, "profile");
    const email = String(profile.emailAddress).toLowerCase();
    if (!email.endsWith("@" + DOMAIN)) {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${tok.refresh_token}`, { method: "POST" }).catch(() => {});
      return page("Wrong account", `Please sign in with an @${DOMAIN} account (you signed in as ${email}).`);
    }
    tokenCache = null;
    await admin.from("gmail_auth").upsert({ id: 1, email, refresh_token: tok.refresh_token, history_id: String(profile.historyId), connected_at: new Date().toISOString(), last_error: null });
    return Response.redirect(`${APP_URL}?gmail=connected#/site/email`, 302);
  }

  // Background jobs (database cron + new-inquiry trigger)
  if (path.endsWith("/sync")) {
    if (!INTERNAL_SECRET || req.headers.get("x-push-secret") !== INTERNAL_SECRET) return new Response("forbidden", { status: 403 });
    const body = await req.json().catch(() => ({}));
    try {
      // "autoreply" is what the new-inquiry trigger sends: alert email to the team + auto-reply to the customer
      let out: unknown;
      if (body.action === "autoreply") {
        const alert = await newInquiryAlert(body.id).catch((e) => ({ alert_error: (e as Error).message }));
        const sheet = await addToSheet(body.id).catch(async (e) => {
          await admin.from("gmail_auth").update({ last_error: "Google Sheet: " + (e as Error).message }).eq("id", 1);
          return { sheet_error: (e as Error).message };
        });
        const reply = await autoReply(body.id);
        out = { alert, sheet, reply };
      } else if (body.action === "backup") out = await sendBackup();
      else if (body.action === "drive_backup") {
        // the nightly cron fires at 05:00 and 06:00 UTC; only the one at 1 AM New York time runs
        if (body.nightly && !body.continued && !isBackupHour()) out = { skipped: "not 1 AM in New York" };
        else {
          inBackground(runDriveBackup({ nightly: !!body.nightly, part: Number(body.part) || 1, hadFailure: !!body.hadFailure }));
          out = { started: true };
        }
      }
      else out = await sync();
      return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
    } catch (e) {
      console.error(e);
      await admin.from("gmail_auth").update({ last_error: (e as Error).message }).eq("id", 1);
      return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500 });
    }
  }

  // App actions
  const origin = req.headers.get("origin") ?? "";
  const cors = {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
  };
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: me } = await admin.auth.getUser(jwt);
  if (!me?.user) return json({ error: "Please sign in again." }, 401);

  const body = await req.json().catch(() => ({}));
  try {
    const auth = await getAuth();
    switch (body.action) {
      case "status":
        return json({ configured: !!CLIENT_ID && !!CLIENT_SECRET, connected: !!auth, email: auth?.email ?? null, last_sync_at: auth?.last_sync_at ?? null, last_error: auth?.last_error ?? null,
          sheet_url: auth?.sheet_id ? `https://docs.google.com/spreadsheets/d/${auth.sheet_id}/edit` : null,
          drive_backup: auth ? {
            folder_url: auth.drive_backup_folder_id ? `https://drive.google.com/drive/folders/${auth.drive_backup_folder_id}` : null,
            last_at: auth.drive_backup_at ?? null, summary: auth.drive_backup_summary ?? null,
            error: auth.drive_backup_error ?? null, running: !!auth.drive_backup_running_at && Date.now() - new Date(auth.drive_backup_running_at).getTime() < 3 * 60_000,
          } : null });

      case "drive_backup_now":
        inBackground(runDriveBackup());
        return json({ started: true });

      case "connect_url": {
        if (!CLIENT_ID || !CLIENT_SECRET) return json({ error: "Google sign-in isn't set up yet (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing in Supabase)." }, 503);
        const state = crypto.randomUUID() + crypto.randomUUID();
        await admin.from("gmail_oauth_states").delete().lt("created_at", new Date(Date.now() - 3600_000).toISOString());
        await admin.from("gmail_oauth_states").insert({ state });
        const p = new URLSearchParams({
          client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: "code", scope: SCOPES,
          access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
          login_hint: `order@${DOMAIN}`, hd: DOMAIN,
        });
        return json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${p}` });
      }

      case "disconnect": {
        if (auth) await fetch(`https://oauth2.googleapis.com/revoke?token=${auth.refresh_token}`, { method: "POST" }).catch(() => {});
        await admin.from("gmail_auth").delete().eq("id", 1);
        tokenCache = null;
        return json({ ok: true });
      }
    }

    if (!auth) return json({ connected: false });
    const token = await accessToken(auth);

    switch (body.action) {
      case "thread": {
        const { data: inq } = await admin.from("inquiries").select("id,email").eq("id", body.inquiry_id).maybeSingle();
        if (!inq?.email) return json({ connected: true, account: auth.email, messages: [] });
        const messages = await conversation(token, auth.email, inq.email.toLowerCase(), !!body.mentions);
        await admin.from("inquiries").update({ email_unread: false }).eq("id", inq.id).eq("email_unread", true);
        return json({ connected: true, account: auth.email, messages });
      }

      case "send": {
        const text = String(body.text ?? "").trim();
        if (!text) return json({ error: "Write a message first." }, 400);
        const { data: inq } = await admin.from("inquiries").select("id,email,name").eq("id", body.inquiry_id).maybeSingle();
        if (!inq?.email) return json({ error: "This order has no email address." }, 400);
        const s = await settings();
        const convo = await conversation(token, auth.email, inq.email.toLowerCase());
        const last = convo[convo.length - 1];
        const subject = last ? (/^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject || "Your Home Painted Platters inquiry"}`) : "Your Home Painted Platters inquiry";
        // optional photos/PDFs attached in the app: up to 6, ~7 MB each (the app shrinks photos first)
        const files: Attachment[] = (Array.isArray(body.attachments) ? body.attachments : []).slice(0, 6)
          .filter((a: Dict) => a && typeof a.data === "string" && a.data.length < 10_000_000 &&
            /^(image\/(png|jpeg)|application\/pdf)$/.test(String(a.mimeType)))
          .map((a: Dict) => ({ filename: String(a.filename || "attachment"), mimeType: String(a.mimeType), data: String(a.data) }));
        const sent = await sendMail(token, {
          fromName: s.email_from_name || "Home Painted Platters", fromEmail: auth.email, to: inq.email,
          subject, body: text, threadId: last?.threadId, inReplyTo: last?.messageId || undefined, attachments: files,
        });
        const full = await gmail(token, `messages/${sent.id}?format=full`);
        await admin.from("inquiries").update({ last_email_at: new Date().toISOString() }).eq("id", inq.id);
        return json({ ok: true, message: parseMessage(full, auth.email) });
      }

      // "Ask for a review": designed email with a button to the Google review page
      // Invoice with a "Pay by card" button (Stripe, via homepaintedplatters.com/pay.html)
      // body.orders = [{ id, weight }] when it covers several orders (inquiry_id, the one it's emailed for, is among them)
      case "send_invoice": {
        const covers: Dict[] = (Array.isArray(body.orders) ? body.orders : []).slice(0, 20)
          .map((o: Dict) => ({ id: String(o?.id ?? ""), weight: Math.round(Number(o?.weight) * 100) / 100 }));
        if (covers.length && (!covers.every((o) => o.weight > 0) || !covers.some((o) => o.id === body.inquiry_id))) return json({ error: "Couldn't read which orders this invoice covers." }, 400);
        const shared = covers.length > 1, orderIds = shared ? covers.map((o) => o.id) : [body.inquiry_id];
        // a line keeps the order it came from, so a later invoice can start from the same lines
        const items = (Array.isArray(body.items) ? body.items : []).slice(0, 20)
          .map((i: Dict) => ({ label: String(i.label ?? "").trim().slice(0, 120), amount: Math.round(Number(i.amount) * 100) / 100, ...(shared && orderIds.includes(i.order) ? { order: i.order } : {}) }))
          .filter((i: Dict) => i.label && Number.isFinite(i.amount));
        const r2 = (n: number) => Math.round(n * 100) / 100;
        const subtotal = r2(items.reduce((a: number, i: Dict) => a + i.amount, 0));
        const s = await settings();
        const taxRate = body.tax === false ? 0 : Math.max(0, Math.min(20, Number(body.tax_rate ?? s.tax_rate ?? 0) || 0));
        const tax = r2(subtotal * taxRate / 100);
        const total = r2(subtotal + tax);
        const due = r2(Number(body.amount_due));
        const kind = ["full", "deposit", "balance", "custom"].includes(body.kind) ? body.kind : "full";
        if (!items.length || subtotal <= 0) return json({ error: "Add at least one line with a price." }, 400);
        if (!(due > 0) || due > total + 0.001) return json({ error: "The amount due must be more than $0 and not more than the total." }, 400);
        const { data: inq } = await admin.from("inquiries").select("id,email,name,platter,address").eq("id", body.inquiry_id).maybeSingle();
        if (!inq?.email) return json({ error: "This order has no email address." }, 400);
        const { data: pays } = await admin.from("order_money").select("paid").in("inquiry_id", orderIds);
        const paidSoFar = r2((pays ?? []).reduce((a: number, p: Dict) => a + Number(p.paid), 0));
        const { data: inv, error: ie } = await admin.from("invoices")
          .insert({ inquiry_id: inq.id, items, subtotal, tax_rate: taxRate || null, tax_amount: tax || null, total, amount_due: due, kind,
            note: body.note ? String(body.note).slice(0, 400) : null })
          .select("id,number,token,created_at").single();
        if (ie || !inv) return json({ error: "Couldn't create the invoice." }, 500);
        if (shared) {
          const { error: ce } = await admin.rpc("set_invoice_orders", { p_invoice: inv.id, p_orders: covers });
          if (ce) { console.error("invoice orders", ce); await admin.from("invoices").delete().eq("id", inv.id); return json({ error: "Couldn't link the invoice to its orders." }, 500); }
        }
        const first = niceFirstName(inq.name);
        const dueLabel = kind === "deposit" ? "Deposit due now" : kind === "balance" ? "Balance due now" : "Due now";
        const taxLabel = String(s.tax_label || "Sales tax");
        const m = (n: number) => "$" + n.toFixed(2);
        const message = String(body.message ?? "").trim() || `Hi ${first},\n\nHere's your invoice (a PDF copy is attached). You can pay securely by card, Apple Pay or Google Pay with the button below.\n\nThank you!\nEleni`;
        const payUrl = `https://www.homepaintedplatters.com/pay.html?t=${inv.token}`;
        const date = new Date(inv.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
        const subject = `Invoice HPP-${inv.number} from Home Painted Platters`;
        const text = `${message}\n\nInvoice HPP-${inv.number} · ${date}\n` + items.map((i: Dict) => `${i.label}: ${m(i.amount)}`).join("\n") +
          (tax ? `\nSubtotal: ${m(subtotal)}\n${taxLabel} (${taxRate}%): ${m(tax)}` : "") +
          `\nTotal: ${m(total)}` + (due !== total ? `\n${dueLabel}: ${m(due)}` : "") + (body.note ? `\n\n${body.note}` : "") + `\n\nPay by card: ${payUrl}`;
        // PDF copy: attached to the email and kept for the app
        let pdfB64 = "", pdfPath: string | null = null;
        try {
          const bytes = await invoicePdf({ number: inv.number, date, customer: { name: inq.name, email: inq.email, address: inq.address },
            items, subtotal, taxLabel, taxRate, tax, total, amountDue: due, dueLabel,
            paid: kind === "balance" ? paidSoFar : 0, note: body.note ? String(body.note) : "", payUrl });
          pdfB64 = bytesToB64(bytes);
          const path = `${inq.id}/HPP-${inv.number}.pdf`;
          const { error: ue } = await admin.storage.from("invoices").upload(path, bytes, { contentType: "application/pdf", upsert: true });
          if (!ue) { pdfPath = path; await admin.from("invoices").update({ pdf_path: path }).eq("id", inv.id); }
        } catch (e) { console.error("invoice pdf", e); }
        const convo = await conversation(token, auth.email, inq.email.toLowerCase());
        const last = convo[convo.length - 1];
        const sent = await sendMail(token, {
          fromName: s.email_from_name || "Home Painted Platters", fromEmail: auth.email, to: inq.email,
          subject, body: text, threadId: last?.threadId, inReplyTo: last?.messageId || undefined,
          html: invoiceHtml({ number: inv.number, date, items, subtotal, tax, taxRate, taxLabel, total, amount_due: due, dueLabel,
            note: body.note ? String(body.note) : "", message, payUrl, subject }),
          attachments: pdfB64 ? [{ filename: `Invoice HPP-${inv.number}.pdf`, mimeType: "application/pdf", data: pdfB64 }] : [],
        });
        // a copy in Stripe, so it's listed there too (Stripe doesn't email it). The invoice is already sent: a problem here
        // doesn't undo it, "Pay by card" still works, and the app offers "Add to Stripe" to try again
        const copy = await fetch(`${SB_URL}/functions/v1/pay`, { method: "POST", headers: { "Content-Type": "application/json", "x-push-secret": INTERNAL_SECRET },
          body: JSON.stringify({ action: "mirror_invoice", invoice_id: inv.id }) }).then((r) => r.json()).catch((e) => ({ error: (e as Error).message }));
        const full = await gmail(token, `messages/${sent.id}?format=full`);
        await admin.from("inquiries").update({ last_email_at: new Date().toISOString(), ...(shared ? {} : { price: total }) }).eq("id", inq.id);
        if (shared) { // each order's price is its part of the total (the last one takes the rounding)
          const sum = covers.reduce((a, o) => a + o.weight, 0); let left = total;
          for (const [i, o] of covers.entries()) {
            const part = i === covers.length - 1 ? r2(left) : r2(total * o.weight / sum); left -= part;
            await admin.from("inquiries").update({ price: part }).eq("id", o.id);
          }
        }
        return json({ ok: true, message: parseMessage(full, auth.email), invoice: { id: inv.id, number: inv.number, pdf_path: pdfPath },
          stripe_error: copy?.ok ? null : String(copy?.error || "Stripe didn't answer.") });
      }

      case "review_request": {
        const s = await settings();
        const link = String(s.review_link ?? "").trim();
        if (!/^https:\/\//.test(link)) return json({ error: "Add your Google review link first (Edit Website → Email & auto-reply)." }, 400);
        const { data: inq } = await admin.from("inquiries").select("id,email,name,platter,pieces").eq("id", body.inquiry_id).maybeSingle();
        if (!inq?.email) return json({ error: "This order has no email address." }, 400);
        const first = niceFirstName(inq.name);
        const text = fillTemplate(String(s.review_body || DEFAULT_REVIEW_BODY), inq);
        const subject = fillTemplate(String(s.review_subject || "How do you like your platter?"), inq);
        const convo = await conversation(token, auth.email, inq.email.toLowerCase());
        const last = convo[convo.length - 1];
        const sent = await sendMail(token, {
          fromName: s.email_from_name || "Home Painted Platters", fromEmail: auth.email, to: inq.email,
          subject, body: `${text}\n\nLeave a review: ${link}`, threadId: last?.threadId, inReplyTo: last?.messageId || undefined,
          html: autoReplyHtml(text, subject, { label: "Leave a review", href: link }, `${first}, would you share a few words about your platter?`),
        });
        const full = await gmail(token, `messages/${sent.id}?format=full`);
        const now = new Date().toISOString();
        await admin.from("inquiries").update({ last_email_at: now, review_requested_at: now }).eq("id", inq.id);
        return json({ ok: true, message: parseMessage(full, auth.email), review_requested_at: now });
      }

      case "attachment": {
        const a = await gmail(token, `messages/${encodeURIComponent(body.message_id)}/attachments/${encodeURIComponent(body.attachment_id)}`);
        return json({ data: String(a.data).replace(/-/g, "+").replace(/_/g, "/") });
      }

      // Testing only: when an order from TEST_EMAIL is deleted, move every email
      // sent from/to that exact address to Gmail's Trash. Refuses any other address.
      case "trash_test_emails": {
        const email = String(body.email ?? "").trim().toLowerCase();
        if (email !== TEST_EMAIL) return json({ error: "Deleting emails is only allowed for the test address." }, 403);
        const q = encodeURIComponent(`from:${TEST_EMAIL} OR to:${TEST_EMAIL} OR cc:${TEST_EMAIL}`);
        const ids: string[] = [];
        let pageToken = "";
        do {
          const l = await gmail(token, `messages?q=${q}&maxResults=100${pageToken ? `&pageToken=${pageToken}` : ""}`);
          for (const m of l.messages ?? []) ids.push(m.id);
          pageToken = l.nextPageToken ?? "";
        } while (pageToken && ids.length < 1000);
        let trashed = 0, skipped = 0;
        for (const id of ids) {
          const m = await gmail(token, `messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Reply-To&metadataHeaders=X-HPP-Alert`);
          if (!isTestAccountEmail(m)) { skipped++; continue; }   // double-check before touching anything
          try { await gmail(token, `messages/${id}/trash`, { method: "POST" }); trashed++; }
          catch (e) {
            if ((e as { status?: number }).status === 403) return json({ error: "Gmail needs permission to delete. Tap Reconnect on the Email page, then try again.", trashed }, 403);
            throw e;
          }
        }
        return json({ ok: true, trashed, skipped });
      }

      case "backup_now":
        return json(await sendBackup());

      case "sheet_setup": {
        try {
          const id = await ensureSheet(token, auth);
          await admin.from("gmail_auth").update({ last_error: null }).eq("id", 1);
          return json({ ok: true, url: `https://docs.google.com/spreadsheets/d/${id}/edit` });
        } catch (e) { return json({ error: (e as Error).message }, 400); }
      }

      case "test_autoreply": {
        const s = await settings();
        const sample = { name: (me.user.email ?? "").split("@")[0], platter: "15x11-oval" };
        await sendMail(token, {
          fromName: s.email_from_name || "Home Painted Platters", fromEmail: auth.email, to: auth.email,
          // the time makes each test its own Gmail conversation (same subjects get grouped)
          subject: `[Test ${new Date().toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", second: "2-digit" })}] ` + fillTemplate(body.subject ?? s.auto_reply_subject, sample),
          body: fillTemplate(body.body ?? s.auto_reply_body, sample),
          html: autoReplyHtml(fillTemplate(body.body ?? s.auto_reply_body, sample), fillTemplate(body.subject ?? s.auto_reply_subject, sample)),
        });
        return json({ ok: true, to: auth.email });
      }
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 502);
  }
});
