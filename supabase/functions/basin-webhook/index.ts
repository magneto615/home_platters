// Receives Basin webhooks (submissions that passed Basin's spam filter)
// and stores them in the `inquiries` table.
//
// Deploy with JWT verification off (Basin can't send a Supabase JWT):
//   supabase functions deploy basin-webhook --no-verify-jwt
// Secret:
//   supabase secrets set BASIN_WEBHOOK_TOKEN=<long random string>
// Basin webhook URL:
//   https://<project>.supabase.co/functions/v1/basin-webhook?token=<same string>

import { createClient } from "jsr:@supabase/supabase-js@2";

type Dict = Record<string, unknown>;

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

function str(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  const s = (Array.isArray(v) ? v.join(", ") : String(v)).trim();
  return s ? s.slice(0, 5000) : null;
}

// Find a value by any of several keys, case-insensitively, at the top
// level or one level down (Basin may nest fields under e.g. "data").
function pick(body: Dict, keys: string[]): unknown {
  const scopes: Dict[] = [body];
  for (const v of Object.values(body)) {
    if (v && typeof v === "object" && !Array.isArray(v)) scopes.push(v as Dict);
  }
  for (const scope of scopes) {
    for (const [k, v] of Object.entries(scope)) {
      if (keys.includes(k.toLowerCase())) return v;
    }
  }
  return undefined;
}

// Collect every https URL that looks like an uploaded file.
function findPhotoUrls(v: unknown, out: Set<string>, key = "") {
  if (typeof v === "string") {
    if (/^https:\/\//i.test(v) &&
        (/photo|file|upload|attachment/i.test(key) ||
         /\.(jpe?g|png|heic|heif|webp|gif)(\?|$)/i.test(v))) out.add(v);
  } else if (Array.isArray(v)) {
    v.forEach((x) => findPhotoUrls(x, out, key));
  } else if (v && typeof v === "object") {
    // Basin attachments: { public_url, attachment_proxy_url } — keep one per file
    const o = v as Dict;
    const direct = o.public_url ?? o.attachment_proxy_url;
    if (typeof direct === "string" && /^https:\/\//i.test(direct)) { out.add(direct); return; }
    for (const [k, x] of Object.entries(o)) findPhotoUrls(x, out, k);
  }
}

async function readBody(req: Request): Promise<Dict> {
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) return await req.json();
  const fd = await req.formData();
  const out: Dict = {};
  for (const [k, v] of fd.entries()) {
    const val = typeof v === "string" ? v : v.name;
    if (k in out) out[k] = ([] as unknown[]).concat(out[k], val);
    else out[k] = val;
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");

  const token = new URL(req.url).searchParams.get("token");
  const expected = Deno.env.get("BASIN_WEBHOOK_TOKEN");
  if (!expected || token !== expected) {
    return new Response("forbidden", { status: 403 });
  }

  let body: Dict;
  try {
    body = await readBody(req);
  } catch {
    return new Response("bad request", { status: 400 });
  }

  const photos = new Set<string>();
  findPhotoUrls(body, photos);

  const row = {
    basin_id: str(pick(body, ["id", "_id", "submission_id", "uuid"])),
    source: "website",
    name: str(pick(body, ["name"])),
    email: str(pick(body, ["email", "_replyto"])),
    address: str(pick(body, ["homeaddress", "address"])),
    platter: str(pick(body, ["platteroption", "platter"])),
    stand: str(pick(body, ["standoption", "stand"])),
    message: str(pick(body, ["message"])),
    photos: [...photos],
    raw: body,
  };

  const { error } = row.basin_id
    ? await supabase.from("inquiries").upsert(row, { onConflict: "basin_id", ignoreDuplicates: true })
    : await supabase.from("inquiries").insert(row);

  if (error) {
    console.error(error);
    return new Response("error", { status: 500 });
  }
  return new Response("stored", { status: 200 });
});
