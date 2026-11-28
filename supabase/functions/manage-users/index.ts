// Team management for the Orders app: list, invite, re-send invite, remove.
// Any signed-in user may manage the team (everyone has the same access).
// Deploy WITH JWT verification (the default) so only signed-in users can call it.

import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);
const REDIRECT = "https://www.homepaintedplatters.com/admin/";
const ORIGINS = ["https://www.homepaintedplatters.com", "https://homepaintedplatters.com"];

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

  const { action, email, id } = await req.json().catch(() => ({}));

  if (action === "list") {
    const { data, error } = await admin.auth.admin.listUsers({ perPage: 200 });
    if (error) return json({ error: error.message }, 500);
    return json({
      me: me.user.id,
      users: data.users.map((u) => ({
        id: u.id,
        email: u.email,
        pending: !u.last_sign_in_at,
        invited_at: u.invited_at,
        last_sign_in_at: u.last_sign_in_at,
      })).sort((a, b) => (a.email ?? "").localeCompare(b.email ?? "")),
    });
  }

  if (action === "invite") {
    const e = String(email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return json({ error: "That doesn't look like an email address." }, 400);
    const { error } = await admin.auth.admin.inviteUserByEmail(e, { redirectTo: REDIRECT });
    if (error) {
      const msg = /already/i.test(error.message)
        ? "That person already has a login. They can use “Forgot password?” on the sign-in screen."
        : /rate|too many/i.test(error.message)
        ? "Too many emails sent recently. Please try again in an hour."
        : error.message;
      return json({ error: msg }, 400);
    }
    return json({ ok: true });
  }

  if (action === "remove") {
    if (!id) return json({ error: "Missing user" }, 400);
    if (id === me.user.id) return json({ error: "You can't remove yourself." }, 400);
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  return json({ error: "Unknown action" }, 400);
});
