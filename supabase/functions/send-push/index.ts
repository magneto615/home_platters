// Sends a push notification to every subscribed device when a new inquiry
// arrives. Called by a database trigger (see supabase/push.sql).
//
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PUSH_SECRET
// Deploy with JWT verification off; requests must carry x-push-secret.

import webpush from "npm:web-push@3.6.7";
import { createClient } from "jsr:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

webpush.setVapidDetails(
  "https://www.homepaintedplatters.com",
  Deno.env.get("VAPID_PUBLIC_KEY")!,
  Deno.env.get("VAPID_PRIVATE_KEY")!,
);

const PLATTERS: Record<string, string> = {
  "9in-round": '9" Round', "11in-round": '11" Round', "14x11-wavy": '14" x 11" Wavy',
  "15x11-rectangle": '15" x 11" Rectangle', "15x11-oval": '15" x 11" Oval',
};

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const secret = Deno.env.get("PUSH_SECRET");
  if (!secret || req.headers.get("x-push-secret") !== secret) {
    return new Response("forbidden", { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const name = (body.name || "Someone").toString().slice(0, 80);
  const platter = PLATTERS[body.platter] ?? body.platter ?? "";
  const message = (body.message || "").toString().replace(/\s+/g, " ").slice(0, 120);

  // app badge = orders needing attention: new & unopened, or with an unread customer email
  const { count } = await supabase.from("inquiries")
    .select("id", { count: "exact", head: true })
    .neq("status", "archived")
    .or("and(status.eq.new,is_read.eq.false),email_unread.eq.true");

  // body.custom: a ready-made notification (e.g. "New email from ...") from the gmail function
  const payload = JSON.stringify(body.custom ? {
    title: String(body.title ?? "Orders").slice(0, 120),
    body: String(body.text ?? "").replace(/\s+/g, " ").slice(0, 160),
    url: String(body.url ?? "/admin/"),
    tag: String(body.tag ?? "orders"),
    badge: count ?? undefined,
  } : {
    title: `New inquiry from ${name}`,
    body: [platter, message].filter(Boolean).join(" · ") || "Tap to view",
    url: body.id ? `/admin/#/o/${encodeURIComponent(body.id)}` : "/admin/",
    tag: body.id ? `inquiry-${body.id}` : "inquiry",
    badge: count ?? undefined,
  });

  // body.user_id: only that person's devices (used for test notifications); without it, everyone's
  let q = supabase.from("push_subscriptions").select("id,endpoint,p256dh,auth");
  if (body.user_id) q = q.eq("user_id", String(body.user_id));
  const { data: subs, error } = await q;
  if (error) return new Response("error", { status: 500 });

  let sent = 0;
  const removed: string[] = [];
  const failed: (number | string)[] = [];
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 60 * 60 * 24, urgency: "high" },
      );
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      // 404/410: the subscription is gone (app removed / notifications turned off)
      if (code === 404 || code === 410) {
        await supabase.from("push_subscriptions").delete().eq("id", s.id);
        removed.push(s.id);
      } else {
        console.error("push failed", code, (e as Error).message);
        failed.push(code ?? (e as Error).message);
      }
    }
  }));

  return new Response(JSON.stringify({ sent, removed: removed.length, failed, total: subs?.length ?? 0 }), {
    headers: { "Content-Type": "application/json" },
  });
});
