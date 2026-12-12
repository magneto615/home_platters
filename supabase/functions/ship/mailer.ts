// Sends a customer email from the order@ mailbox, the same Gmail connection the gmail
// function uses (gmail_auth row + GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET secrets).
// It shows up in the order's Emails tab like any other email to the customer.


export function makeMailer(admin: any) {
  const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
  const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";

  async function gmail(token: string, path: string, init: RequestInit = {}) {
    const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
      ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j?.error?.message ?? `Gmail error ${res.status}`);
    return j;
  }

  const encWord = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(new TextEncoder().encode(s))}?=`;
  function b64(bytes: Uint8Array) { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); }
  const enc = (s: string) => b64(new TextEncoder().encode(s)).replace(/.{76}/g, "$&\r\n");

  return async function send(to: string, subject: string, text: string, html: string) {
    const { data: auth } = await admin.from("gmail_auth").select("email, refresh_token").eq("id", 1).maybeSingle();
    if (!auth?.refresh_token || !CLIENT_ID) throw new Error("Gmail isn't connected");
    const tr = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: auth.refresh_token, grant_type: "refresh_token" }),
    });
    const tok = await tr.json();
    if (!tr.ok) throw new Error(`Google sign-in: ${tok.error ?? tr.status}`);
    const token = tok.access_token as string;

    const { data: s } = await admin.from("site_settings").select("email_from_name").eq("id", 1).maybeSingle();
    const boundary = "hpp-alt-" + crypto.randomUUID();
    const head = [
      `From: ${encWord(s?.email_from_name || "Home Painted Platters")} <${auth.email}>`,
      `To: ${to}`, `Subject: ${encWord(subject)}`, "MIME-Version: 1.0",
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ];
    const body =
      `--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${enc(text)}\r\n` +
      `--${boundary}\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${enc(html)}\r\n` +
      `--${boundary}--`;
    const raw = b64(new TextEncoder().encode(head.join("\r\n") + "\r\n\r\n" + body)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    await gmail(token, "messages/send", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
  };
}
