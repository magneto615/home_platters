// Receives the website contact form and
// stores it in `inquiries`, with photos in the private `inquiry-photos` bucket.
//
// Deploy with JWT verification off (public form):
//   supabase functions deploy submit-inquiry --no-verify-jwt
//
// Spam guards:
//   - honeypot field `company_website` must be empty        -> silently dropped
//   - `_elapsed` (ms on page before submit) must be >= 3s   -> silently dropped
//   - more than 5 submissions from one email in an hour      -> silently dropped
//   - more than 5 submissions from one device/network (IP) in an hour -> silently dropped
//     (only a salted hash of the IP is stored, never the IP itself)
//   - more than 30 website submissions in an hour in total    -> refused (flood guard)
//   - link-heavy / spammy text                               -> stored as Archived, flagged in notes

import { createClient } from "jsr:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ["https://www.homepaintedplatters.com", "https://homepaintedplatters.com"];
const BUCKET = "inquiry-photos";
const MAX_FILES = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

function cors(req: Request): HeadersInit {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Vary": "Origin",
  };
}

const text = (fd: FormData, k: string, max = 2000) => {
  const v = fd.get(k);
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s.slice(0, max) : null;
};

function looksLikeSpam(...parts: (string | null)[]): string | null {
  const all = parts.filter(Boolean).join(" ");
  const links = (all.match(/https?:\/\/|www\./gi) ?? []).length;
  if (links >= 2) return "contains several links";
  if (/\b(seo|backlinks?|crypto|bitcoin|casino|viagra|loan offer|guest post|web ?design services?)\b/i.test(all)) {
    return "contains common spam phrases";
  }
  if (/[Ѐ-ӿ一-鿿]{10,}/.test(all)) return "mostly non-English characters";
  return null;
}

// salted, one-way hash of the sender's IP: lets us count repeat senders without storing their address
async function clientHash(req: Request): Promise<string | null> {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "";
  if (!ip) return null;
  const salt = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`hpp:${salt}:${ip}`));
  return [...new Uint8Array(h)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const safeName = (n: string) =>
  n.normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/_+/g, "_").slice(-80) || "photo";

Deno.serve(async (req) => {
  const headers = cors(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return new Response("ok", { headers });

  const ok = () => new Response(JSON.stringify({ ok: true }), {
    headers: { ...headers, "Content-Type": "application/json" },
  });

  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return new Response("bad request", { status: 400, headers });
  }

  // --- silent drops (bots get a normal-looking response) ---
  if (text(fd, "company_website")) return ok();
  const elapsed = Number(fd.get("_elapsed"));
  if (!Number.isFinite(elapsed) || elapsed < 3000) return ok();

  const name = text(fd, "name", 200);
  const email = text(fd, "email", 320);
  const message = text(fd, "message", 5000);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return ok();

  const since = new Date(Date.now() - 3600e3).toISOString();
  const { count } = await supabase.from("inquiries")
    .select("id", { count: "exact", head: true })
    .eq("email", email).gte("created_at", since);
  if ((count ?? 0) >= 5) return ok();

  const client = await clientHash(req);
  if (client) {
    const { count: fromClient } = await supabase.from("inquiries")
      .select("id", { count: "exact", head: true })
      .eq("client_hash", client).gte("created_at", since);
    if ((fromClient ?? 0) >= 5) return ok();
  }

  // flood guard: a normal hour has a handful of inquiries at most. Real visitors are told to email instead.
  const { count: lastHour } = await supabase.from("inquiries")
    .select("id", { count: "exact", head: true })
    .eq("source", "website").gte("created_at", since);
  if ((lastHour ?? 0) >= 30) return new Response("busy", { status: 503, headers });

  // --- store ---
  const spamReason = looksLikeSpam(name, message);
  const { data: row, error } = await supabase.from("inquiries").insert({
    source: "website",
    name,
    email,
    phone: text(fd, "phone", 40),
    address: text(fd, "homeAddress", 500),
    platter: text(fd, "platterOption", 100),
    stand: text(fd, "standOption", 100),
    message,
    came_from: text(fd, "_came_from", 120),
    client_hash: client,
    status: spamReason ? "archived" : "new",
    notes: spamReason ? `Auto-archived as possible spam (${spamReason}).` : null,
  }).select("id").single();

  if (error || !row) {
    console.error(error);
    return new Response("error", { status: 500, headers });
  }

  // --- photos ---
  const files = fd.getAll("photos[]").filter((f): f is File => f instanceof File && f.size > 0);
  const paths: string[] = [];
  for (const [i, file] of files.slice(0, MAX_FILES).entries()) {
    const isImage = file.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp)$/i.test(file.name);
    if (!isImage || file.size > MAX_FILE_BYTES) continue;
    const path = `${row.id}/${i + 1}-${safeName(file.name)}`;
    const { error: upErr } = await supabase.storage.from(BUCKET)
      .upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
    if (upErr) console.error(upErr);
    else paths.push(`storage:${path}`);
  }
  if (paths.length) {
    await supabase.from("inquiries").update({ photos: paths }).eq("id", row.id);
  }

  return ok();
});
