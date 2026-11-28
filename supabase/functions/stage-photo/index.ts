// AI photo staging: places a photo of a finished platter onto the brand
// background (beige linen + eucalyptus) using OpenAI's image edit API.
//
// Secrets:  OPENAI_API_KEY (required), OPENAI_IMAGE_MODEL (optional, default gpt-image-1)
// Deploy WITH JWT verification so only signed-in app users can call it.

import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BACKGROUND_URL = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/site-images/staging/background.jpg`;
const ORIGINS = ["https://www.homepaintedplatters.com", "https://homepaintedplatters.com"];

const PROMPT = `Image 1 is a photo of a single hand-painted ceramic platter. Image 2 is the background scene: soft beige linen with eucalyptus sprigs and warm natural light.

Create one styled product photo by staging the platter from image 1 in the scene from image 2.

Rules:
- Do NOT change, retouch, redraw, reinterpret, or "improve" any of the original artwork, lettering, handwriting, names, numbers, or dates on the platter. They must stay exactly as they appear in image 1.
- Keep the platter's exact shape, rim details, proportions, and colors.
- If the platter is on a stand in image 1, keep that stand; otherwise show it upright on a simple white plate stand.
- Exactly one platter in the photo.
- Place the platter centered in the lower-middle of the frame, large and in sharp focus, facing the camera, resting on the linen.
- Match the background's soft, warm, diffused window light, with a gentle, realistic contact shadow.
- Keep the background's linen, eucalyptus, curtains and soft glow as in image 2, slightly out of focus behind the platter.
- Photorealistic, portrait orientation, clean and consistent with a premium product catalog.`;

function b64ToBlob(b64: string, type: string) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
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
  const { data: me } = await admin.auth.getUser(token);
  if (!me?.user) return json({ error: "Please sign in again." }, 401);

  const key = Deno.env.get("OPENAI_API_KEY");
  if (!key) return json({ error: "AI staging isn't set up yet: an OpenAI API key needs to be added in Supabase." }, 503);

  const { image } = await req.json().catch(() => ({}));
  const m = typeof image === "string" ? image.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/) : null;
  if (!m) return json({ error: "Please choose a photo first." }, 400);
  const plate = b64ToBlob(m[2], m[1]);
  if (plate.size > 8 * 1024 * 1024) return json({ error: "That photo is too large." }, 413);

  const bgRes = await fetch(BACKGROUND_URL);
  if (!bgRes.ok) return json({ error: "Couldn't load the staging background." }, 500);
  const background = await bgRes.blob();

  const form = new FormData();
  form.append("model", Deno.env.get("OPENAI_IMAGE_MODEL") || "gpt-image-1");
  form.append("prompt", PROMPT);
  form.append("image[]", new File([plate], "platter." + m[1].split("/")[1], { type: m[1] }));
  form.append("image[]", new File([background], "background.jpg", { type: "image/jpeg" }));
  form.append("size", "1024x1536");
  form.append("quality", "high");
  form.append("input_fidelity", "high");
  form.append("output_format", "jpeg");
  form.append("n", "1");

  let res: Response;
  try {
    res = await fetch("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(140_000),
    });
  } catch (e) {
    return json({ error: (e as Error).name === "TimeoutError" ? "The AI took too long. Please try again." : "Couldn't reach OpenAI. Please try again." }, 504);
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = out?.error?.message ?? `OpenAI error ${res.status}`;
    console.error("openai", res.status, msg);
    const friendly = res.status === 401 ? "The OpenAI API key was rejected. Check it in Supabase."
      : res.status === 429 ? "OpenAI is busy or the account is out of credit. Try again shortly or check billing."
      : /safety|moderation/i.test(msg) ? "OpenAI declined this photo. Try a different photo."
      : msg;
    return json({ error: friendly }, 502);
  }
  const b64 = out?.data?.[0]?.b64_json;
  if (!b64) return json({ error: "OpenAI didn't return an image. Please try again." }, 502);
  return json({ image: `data:image/jpeg;base64,${b64}` });
});
