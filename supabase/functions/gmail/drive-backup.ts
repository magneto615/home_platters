// Copies everything inside each order to Google Drive (order@'s Drive, "Home Painted Platters – Order backups"):
//   one folder per order with
//     - order-details.json  the order, its invoices, payments and shipments (rewritten only when something changes)
//     - every photo on the order (customer uploads, photos added in the app, sketches)
//     - invoice PDFs
//     - shipping labels
// Emails are not copied: they already live in Gmail.
//
// It is incremental: files already copied are remembered in `order_backup_files` and never uploaded twice,
// and nothing is ever deleted from Drive (removing a photo from an order keeps its backup).
// One run stops starting new uploads after TIME_BUDGET_MS; the next run carries on where it left off.
// Uses the drive.file scope the Gmail connection already has (only files this app creates).

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

type Dict = Record<string, any>;

const ROOT_NAME = "Home Painted Platters – Order backups";
const FOLDER = "application/vnd.google-apps.folder";
const TIME_BUDGET_MS = 100_000;
const MAX_FILE_BYTES = 40 * 1024 * 1024;

async function drive(token: string, url: string, init: RequestInit = {}) {
  const res = await fetch(url.startsWith("http") ? url : `https://www.googleapis.com/drive/v3/${url}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(j?.error?.message ?? `Google Drive error ${res.status}`);
    const friendly = /has not been used|is disabled|SERVICE_DISABLED/i.test(msg) ? "Turn on the Google Drive API in Google Cloud, then try again."
      : /insufficient|scope/i.test(msg) ? "Google Drive needs permission: tap Reconnect on the Email page."
      : msg;
    throw Object.assign(new Error(friendly), { status: res.status });
  }
  return j;
}

async function createFolder(token: string, name: string, parent?: string): Promise<string> {
  const j = await drive(token, "files?fields=id", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }),
  });
  return j.id;
}

// multipart upload without base64 (keeps CPU low for large photos)
async function uploadFile(token: string, parent: string, name: string, type: string, bytes: Uint8Array<ArrayBuffer> | string): Promise<string> {
  const boundary = "hpp" + crypto.randomUUID().replace(/-/g, "");
  const meta = JSON.stringify({ name, parents: [parent] });
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`,
    `--${boundary}\r\nContent-Type: ${type}\r\n\r\n`, bytes, `\r\n--${boundary}--`,
  ]);
  const j = await drive(token, "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
    method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body,
  });
  return j.id;
}

async function replaceFile(token: string, id: string, type: string, text: string) {
  await drive(token, `https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media&fields=id`, {
    method: "PATCH", headers: { "Content-Type": type }, body: text,
  });
}

async function sha256(s: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const clean = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
const orderFolderName = (o: Dict) =>
  clean(`${String(o.created_at).slice(0, 10)} ${o.name || o.email || "Order"} (${String(o.id).slice(0, 8)})`);
const isSpam = (o: Dict) => o.status === "archived" && /^Auto-archived as possible spam/.test(o.notes ?? "");

async function all(admin: SupabaseClient, table: string, cols = "*") {
  const out: Dict[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from(table).select(cols).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

type Item = { source: string; name: string; get: () => Promise<{ bytes: Uint8Array<ArrayBuffer>; type: string } | null> };

function filesFor(admin: SupabaseClient, o: Dict, invoices: Dict[], shipments: Dict[]): Item[] {
  const items: Item[] = [];
  const fromBucket = (bucket: string, path: string) => async () => {
    const { data, error } = await admin.storage.from(bucket).download(path);
    if (error && /not.?found|404/i.test(`${error.message} ${(error as Dict).statusCode ?? ""}`)) return null;   // deleted from storage
    if (error || !data) throw new Error(`${bucket}/${path}: ${error?.message ?? "missing"}`);
    return { bytes: new Uint8Array(await data.arrayBuffer()), type: data.type || "application/octet-stream" };
  };
  const fromUrl = (url: string) => async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get("content-type") || "application/octet-stream" };
  };
  const photos = Array.isArray(o.photos) ? o.photos : [];
  photos.forEach((p: unknown, i: number) => {
    if (typeof p !== "string") return;
    if (p.startsWith("storage:")) {
      const path = p.slice(8);
      items.push({ source: `inquiry-photos:${path}`, name: path.split("/").pop() || `photo-${i + 1}`, get: fromBucket("inquiry-photos", path) });
    } else if (/^https:\/\//i.test(p)) {
      const base = clean(decodeURIComponent(new URL(p).pathname.split("/").pop() || "")) || `photo-${i + 1}`;
      items.push({ source: `url:${p}`, name: base, get: fromUrl(p) });
    }
  });
  for (const inv of invoices) {
    if (inv.pdf_path) items.push({ source: `invoices:${inv.pdf_path}`, name: `HPP-${inv.number}.pdf`, get: fromBucket("invoices", inv.pdf_path) });
  }
  for (const s of shipments) {
    if (!s.label_url || s.status === "refunded" || !/^https:\/\//i.test(s.label_url)) continue;
    const ext = (s.label_url.match(/\.(pdf|png|zpl|epl2)(\?|$)/i)?.[1] ?? "pdf").toLowerCase();
    items.push({ source: `label:${s.id}`, name: clean(`label ${s.carrier ?? ""} ${s.tracking ?? s.id}`) + `.${ext}`, get: fromUrl(s.label_url) });
  }
  return items;
}

export async function driveBackup(admin: SupabaseClient, token: string, auth: Dict) {
  const started = Date.now();
  const outOfTime = () => Date.now() - started > TIME_BUDGET_MS;

  // the top folder (made again, with a fresh start, if it was deleted or the mailbox changed)
  let root: string | null = auth.drive_backup_folder_id ?? null;
  if (root) {
    const f = await drive(token, `files/${root}?fields=id,trashed`).catch((e) => { if (e.status === 404) return null; throw e; });
    if (!f || f.trashed) root = null;
  }
  if (!root) {
    await admin.from("order_backup_files").delete().neq("source", "");
    await admin.from("order_backups").delete().not("inquiry_id", "is", null);
    root = await createFolder(token, ROOT_NAME);
    await admin.from("gmail_auth").update({ drive_backup_folder_id: root }).eq("id", 1);
  }

  const [orders, invoices, payments, shipments, links, folders, done] = await Promise.all([
    all(admin, "inquiries"), all(admin, "invoices"), all(admin, "payments"), all(admin, "shipments"),
    all(admin, "invoice_orders"),
    all(admin, "order_backups"), all(admin, "order_backup_files", "source"),
  ]);
  const by = (rows: Dict[]) => rows.reduce((m, r) => { (m[r.inquiry_id] ??= []).push(r); return m; }, {} as Record<string, Dict[]>);
  const invBy = by(invoices), payBy = by(payments), shipBy = by(shipments);
  // an invoice that covers several orders is in each one's order-details.json, with its payments and the orders it
  // covers (its PDF is copied to the main order's folder)
  const invById: Record<string, Dict> = Object.fromEntries(invoices.map((i) => [i.id, i]));
  links.sort((a, b) => String(a.inquiry_id).localeCompare(String(b.inquiry_id)));
  for (const l of links) if (invById[l.invoice_id]) (invById[l.invoice_id].covers ??= []).push({ inquiry_id: l.inquiry_id, weight: l.weight });
  for (const l of links) {
    const i = invById[l.invoice_id]; if (!i || i.inquiry_id === l.inquiry_id) continue;
    (invBy[l.inquiry_id] ??= []).push(i);
    for (const p of payments) if (p.invoice_id === i.id && p.inquiry_id !== l.inquiry_id) (payBy[l.inquiry_id] ??= []).push(p);
  }
  const folderBy: Record<string, Dict> = Object.fromEntries(folders.map((f) => [f.inquiry_id, f]));
  const copied = new Set(done.map((d) => d.source));

  let detailsWritten = 0, filesCopied = 0, failed = 0, remaining = 0;
  const errors: string[] = [];
  orders.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));   // newest first

  for (const o of orders) {
    if (isSpam(o)) continue;
    const inv = invBy[o.id] ?? [], pay = payBy[o.id] ?? [], ship = shipBy[o.id] ?? [];
    const details = JSON.stringify({ order: o, invoices: inv, payments: pay, shipments: ship }, null, 2);
    const hash = await sha256(details);
    const items = filesFor(admin, o, inv.filter((i) => i.inquiry_id === o.id), ship).filter((it) => !copied.has(it.source));
    let rec = folderBy[o.id];
    if (rec && rec.details_hash === hash && !items.length) continue;
    if (outOfTime()) { remaining++; continue; }

    try {
      if (!rec) {
        const folder = await createFolder(token, orderFolderName(o), root);
        rec = { inquiry_id: o.id, folder_id: folder, details_file_id: null, details_hash: null };
        await admin.from("order_backups").insert(rec);
        folderBy[o.id] = rec;
      }
      if (rec.details_hash !== hash) {
        if (rec.details_file_id) await replaceFile(token, rec.details_file_id, "application/json", details);
        else rec.details_file_id = await uploadFile(token, rec.folder_id, "order-details.json", "application/json", details);
        rec.details_hash = hash;
        await admin.from("order_backups").update({ details_file_id: rec.details_file_id, details_hash: hash, updated_at: new Date().toISOString() }).eq("inquiry_id", o.id);
        detailsWritten++;
      }
      for (const it of items) {
        if (outOfTime()) { remaining++; break; }
        try {
          const f = await it.get();
          if (!f) {   // gone from storage: remember it so it isn't retried every run
            await admin.from("order_backup_files").insert({ source: it.source, inquiry_id: o.id, drive_file_id: "missing" });
            copied.add(it.source);
            continue;
          }
          if (f.bytes.length > MAX_FILE_BYTES) throw new Error("file too large");
          const id = await uploadFile(token, rec.folder_id, it.name, f.type, f.bytes);
          await admin.from("order_backup_files").insert({ source: it.source, inquiry_id: o.id, drive_file_id: id });
          copied.add(it.source);
          filesCopied++;
        } catch (e) {
          failed++;
          if (errors.length < 5) errors.push(`${o.name || o.id}: ${it.name}: ${(e as Error).message}`);
          if ((e as Dict).status === 401 || (e as Dict).status === 403) throw e;
        }
      }
    } catch (e) {
      if ((e as Dict).status === 401 || (e as Dict).status === 403) throw e;
      failed++;
      if (errors.length < 5) errors.push(`${o.name || o.id}: ${(e as Error).message}`);
    }
  }

  const summary = {
    orders: orders.filter((o) => !isSpam(o)).length,
    details_written: detailsWritten, files_copied: filesCopied, failed, remaining,
    files_total: copied.size, seconds: Math.round((Date.now() - started) / 1000),
  };
  return { summary, errors, folder_url: `https://drive.google.com/drive/folders/${root}` };
}

// ---------- nightly schedule & failure alerts ----------
// pg_cron runs in UTC, so the job fires at 05:00 and 06:00 UTC and only the one that is 1 AM in
// New York (EST or EDT) goes ahead.
export function isBackupHour(now = new Date(), tz = "America/New_York", hour = 1) {
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now));
  return h === hour;
}

// After a night's backup finishes: a clean night resets the count; a failed one adds to it.
// The team is emailed on the 3rd failed night in a row (and every 3rd after that, so it never goes quiet).
export function nextFailState(prevCount: number, failed: boolean) {
  const count = failed ? (prevCount || 0) + 1 : 0;
  return { count, alert: failed && count % 3 === 0 };
}
