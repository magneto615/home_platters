// "Make a sketch": turns a cropped house photo into a clean black line drawing with OpenAI's image
// edit API, for tracing onto a platter. The key stays here on the server.
//
//   POST multipart/form-data  image=<JPEG/PNG/WebP file>, detail=low|medium|high, extra=<text>, aspect=<w/h>
//   POST application/json     { image: "data:image/jpeg;base64,…", detail, extra, aspect }
//   →  { image: "data:image/png;base64,…", model }   or   { error: "no_key" | "<message>" }
//
// Secrets: OPENAI_API_KEY (required). Optional: OPENAI_IMAGE_MODEL (default gpt-image-2),
//          OPENAI_IMAGE_QUALITY (default medium: low | medium | high).
// Deploy with JWT verification OFF; this function checks the signed-in user itself.

import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const ORIGINS = ["https://www.homepaintedplatters.com", "https://homepaintedplatters.com"];
const MAX_BYTES = 8 * 1024 * 1024;

const DETAIL: Record<string, string> = {
  low: `Detail level: LOW. Draw only the essential outlines: the main walls, roof shape, chimney, windows and doors as simple shapes, porch and steps, and the outline of major trees and shrubs. Leave out shingles, siding boards, bricks, stone texture, leaves and other small surface detail. Bold, simple, easy to trace.`,
  medium: `Detail level: MEDIUM. Draw all the architectural outlines plus moderate detail: window panes and trim, shutters, door panels, porch railings and columns, gutters, and a light suggestion of roofing, siding or brick texture (a few strokes, not every one). Shrubs and trees as clean outlines with a little leaf texture.`,
  high: `Detail level: HIGH. Draw the house in rich, careful detail: every window pane and mullion, trim, shutters, railings, roof shingles or tiles, siding boards, brick or stone coursing, lights and house numbers as shapes, and foliage texture on trees and shrubs. Still clean, confident lines that can be traced; no messy sketching.`,
};

// "pencil" (default) matches what the artist gets from ChatGPT: a shaded graphite sketch with sky and landscaping
const pencilPrompt = (detail: string, extra: string) => `Turn this photo of a house into a detailed black-and-white pencil sketch.

- A hand-drawn graphite pencil illustration of the house: confident pencil linework, cross-hatching and shading on the roof, walls, windows and shadows, and realistic texture on shingles, brick, stone, timber and siding.
- Keep the house's exact proportions, perspective, roof pitch, and the number and placement of windows, doors and chimneys from the photo. Do not redesign or "improve" the house.
- Include the landscaping, trees, shrubs, walkway, steps and fences from the photo in the same pencil style, and a softly sketched sky with loose pencil strokes.
- Black and white only: no color.
- No text, no signature, no border or frame, no people, no animals, no cars or vehicles (draw the driveway empty), no power lines.
- The whole house in view, centered.

${DETAIL[detail] ?? DETAIL.medium}${extra ? `\n\nExtra instructions from the artist: ${extra}` : ""}`;

const prompt = (detail: string, extra: string) => `Turn this photo of a house into a clean black ink line drawing that a hand-painter will trace onto a ceramic platter.

- Keep the house's exact proportions, perspective, roof pitch, and the number and placement of windows, doors and chimneys from the photo. Do not redesign or "improve" the house.
- Crisp, continuous black outlines of the architecture: walls, roof lines, windows, doors, porch, steps, chimney, and key landscaping (trees, shrubs, walkway, fence) that appear in the photo.
- Pure white background. No sky, no clouds, no ground shading.
- Black lines only. No grey fills, no solid shading, no color, no gradients; at most light line hatching for shadows under eaves or inside doorways.
- No text, no signature, no border or frame, no people, no animals, no cars or vehicles (draw the driveway empty), no power lines.
- Centered, the whole house in view, like an architectural illustration.

${DETAIL[detail] ?? DETAIL.medium}${extra ? `\n\nExtra instructions from the artist: ${extra}` : ""}`;

function b64ToBytes(b64: string) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  const cors = {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: me } = token ? await admin.auth.getUser(token) : { data: null };
  if (!me?.user) return json({ error: "Please sign in again." }, 401);

  const key = Deno.env.get("OPENAI_API_KEY");
  if (!key) return json({ error: "no_key" }, 503);

  // ---- read the photo + options ----
  let photo: Blob | null = null, detail = "medium", extra = "", aspect = 1, style = "pencil";
  try {
    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const fd = await req.formData();
      const f = fd.get("image");
      if (f instanceof Blob) photo = f;
      detail = String(fd.get("detail") ?? "medium"); style = String(fd.get("style") ?? "pencil");
      extra = String(fd.get("extra") ?? "");
      aspect = Number(fd.get("aspect")) || 1;
    } else {
      const b = await req.json();
      const m = typeof b?.image === "string" ? b.image.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/) : null;
      if (m) photo = new Blob([b64ToBytes(m[2])], { type: m[1] });
      detail = String(b?.detail ?? "medium"); style = String(b?.style ?? "pencil");
      extra = String(b?.extra ?? "");
      aspect = Number(b?.aspect) || 1;
    }
  } catch {
    return json({ error: "Couldn't read the photo. Please try again." }, 400);
  }
  if (!photo || !photo.size) return json({ error: "Please choose a photo first." }, 400);
  if (photo.size > MAX_BYTES) return json({ error: "That photo is too large." }, 413);
  const type = /^image\/(jpeg|png|webp)$/.test(photo.type) ? photo.type : "image/jpeg";
  if (!DETAIL[detail]) detail = "medium";
  extra = extra.replace(/\s+/g, " ").trim().slice(0, 500);
  const size = aspect > 1.2 ? "1536x1024" : aspect < 0.83 ? "1024x1536" : "1024x1024";
  const model = Deno.env.get("OPENAI_IMAGE_MODEL") || "gpt-image-2";
  const quality = Deno.env.get("OPENAI_IMAGE_QUALITY") || "medium";

  const form = new FormData();
  form.append("model", model);
  form.append("prompt", style === "lines" ? prompt(detail, extra) : pencilPrompt(detail, extra));
  form.append("image", new File([photo], "house." + type.split("/")[1], { type }));
  form.append("size", size);
  form.append("quality", quality);
  form.append("output_format", "png");
  form.append("n", "1");

  const t0 = Date.now();
  let res: Response;
  try {
    res = await fetch("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(140_000),
    });
  } catch (e) {
    console.error("sketch-ai fetch failed", (e as Error).name);
    return json({ error: (e as Error).name === "TimeoutError" ? "ChatGPT took too long. Please try again." : "Couldn't reach OpenAI. Please try again." }, 504);
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(out?.error?.message ?? `OpenAI error ${res.status}`);
    console.error("sketch-ai openai", res.status, model, msg.slice(0, 300)); // never logs image data
    const friendly = res.status === 401 ? "The OpenAI key was rejected. Check OPENAI_API_KEY in Supabase → Edge Functions → Secrets."
      : res.status === 429 ? "OpenAI is busy or the account is out of credit. Try again shortly, or check billing at platform.openai.com."
      : /safety|moderation|rejected/i.test(msg) ? "OpenAI declined this photo. Try a different photo or crop."
      : /verif/i.test(msg) ? "Your OpenAI organization needs to be verified before it can use this image model (platform.openai.com → Settings → Organization)."
      : `OpenAI: ${msg}`;
    return json({ error: friendly }, 502);
  }
  const b64 = out?.data?.[0]?.b64_json;
  if (!b64) return json({ error: "OpenAI didn't return a drawing. Please try again." }, 502);
  console.log("sketch-ai ok", model, quality, size, detail, `${Date.now() - t0}ms`);
  return json({ image: `data:image/png;base64,${b64}`, model });
});
