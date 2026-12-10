# Handoff: Home Painted Platters website and Orders app

Written 10 Dec 2026 by the coordinator session "Platters project advisor", for whoever manages the project next. Chris owns the project and makes the decisions. Eleni runs the business.

The repo holds everything needed. Read these in order: `CLAUDE.md` (rules and how to work), `Docs/Workflow.md` (coordinator and task sessions), `Docs/Status.md` (the live to-do list), then `README.md` (how the app and site work). This file is the summary, plus the parts that live outside the repo.

---

## 1. The business and the product

- **Home Painted Platters**: Eleni hand-paints portraits of people's houses on platters. Home-based in Paramus, NJ (Bergen County). Popular as closing gifts for realtors.
- **Website**: homepaintedplatters.com (`index.html`, `realtors.html`, pay / paid / thank-you / 404 pages). GitHub Pages from `magneto615/home_platters`, branch `main`. A push deploys in about a minute.
- **Orders app**: homepaintedplatters.com/admin. A phone-first web app (iPhone: Add to Home Screen) with a desktop split view at 1000px and wider. It covers:
  - orders and statuses (New → Invoiced → Painting → Shipped → Delivered, plus Archived);
  - customer email through Gmail;
  - invoices and card payments (Stripe), with NJ sales tax;
  - shipping labels (EasyPost);
  - photo tools: ChatGPT pencil sketches with Print, and "Place on linen";
  - stats;
  - editing the website's content, plus a Settings tab.
- **Backend**: Supabase project `hjqsqwgjycryprpvxedo` (Postgres with RLS, storage, pg_cron, pg_net). Edge functions: submit-inquiry, gmail, pay, ship, sketch-ai, send-push, manage-users.

## 2. How Claude works on it

- **Coordinator** (one long-running chat): talks with Chris, keeps `Docs/Status.md` up to date, and gives each feature request its own **task session**.
  - Each task session gets a branch `task/<name>` and a standalone brief: what to change, why, which files, how to test, and what "done" means.
  - The coordinator reviews the result (`git diff main...origin/task/<name>`, `node tests/smoke.js`, the CLAUDE.md rules), then merges it to `main`, pushes, applies any SQL or function deploys, and tells Chris in plain words.
- **Cloud environment**: Claude Code on the web, environment `env_014zvRD7uWpfR9iJiJXHcwjJ`, with repo `magneto615/home_platters`. The proxy adds the Supabase management token, so `scripts/sql.sh "SQL"` and the function-deploy `curl` in CLAUDE.md work without keys.
- **Testing**: run `python3 -m http.server 8766` and then `node tests/smoke.js`, which must end with `ERRORS: none`. Demo mode is used by emptying `admin/config.js`, or by routing it to an empty body in Playwright. Check the phone (iPhone 13) and desktop (1280 and 1440) layouts.
- **Every app change** bumps `admin/sw.js` `hpp-admin-vNN`. It is **v77** as of this writing, and the sketch-print task will make it v78.

## 3. Standing rules from Chris (also in CLAUDE.md)

- **Public repo:**
  - never commit secrets, the business's home or ship-from address, or anyone's personal email;
  - the ship-from address lives only in `site_settings.ship_from`, and the anon role can't read it.
- **Secrets** (Stripe, EasyPost, OpenAI, Gmail OAuth) are set by Chris in Supabase → Edge Functions → Secrets. Never ask for them in chat.
- **Trashing emails** is allowed only for the single `TEST_EMAIL` address.
- **No real customer contact in tests:** no emails or push notifications to customers, and no real customer photos sent to OpenAI.
- **Don't mention deleting the Supabase access token.**
- **Customer-facing writing** is warm and plain, from Eleni.
- **Commit and push to `main`** only once a task is done and tested.
- **Talking to Chris:** keep replies short and plain. He often answers in quick lists ("x works, add y").

## 4. Current state (10 Dec 2026)

**Confirmed working in real use:**
- ChatGPT sketches;
- adding real photos to an order;
- the "From emails" address and phone chips.

**In progress:**
- **Print button on sketches in the order's Photos album.**
  - Task session "Print button on sketch photos" (`session_01V8F9KYDZPQCMKDUCZoHwXT`), branch `task/sketch-print`.
  - When it reports back: review it, run the smoke test, merge to `main`, push, and tell Chris.
- **Google Business Profile appeal.**
  - Session "Google Business Profile appeal" (`session_01V8F9KXUak9y3bw4GuvKXZK`) is walking Chris through it:
    1. Remove "Gift certificates available." from the description.
    2. Upload proof: a utility bill, the NJ trade-name certificate if there is one, and the Stripe invoices HPP-0002 ($300), HPP-0004 ($180) and HPP-0006 ($117.26).
    3. Submit the appeal with the statement.
  - The original statement draft is in the archived session `session_01V8F9KYockwQZu8NdpRMKCJ`. The appeal session will recover it or write a fresh one.
  - Once the appeal succeeds, add the review link in Settings → Email & auto-reply.

**Waiting on Chris:**
- Does **Print on iPhone** work from the sketch screen? If it does nothing, add a share-sheet fallback in `admin/sketch-local.js` `printImage()`.

**Later:**
- **Use the house logo everywhere** (audit item 18): the website header and the browser-tab icon too, not just the app icon. Chris said to look into it later and remind him now and then.
  - A scheduled task, "Logo reminder" (`trig_01XPM4EqkXeSo4MXZDL4YRme`), fires into **this** coordinator session (`session_01V8F9KZz1cGoTLxTezB6XHv`).
  - **When this session is archived, re-point it** to the new coordinator, or recreate it there.

**Decisions on record:**
- A sketch costs about 5–7¢ (OpenAI). No price is shown in the app.
- The order name stays at full size. On desktop, the status buttons are reformatted to fit instead, with a dropdown as the last resort.

## 5. Recently built (Dec 2026)

- Separate House and Shipping addresses, "From emails" chips for an empty address or phone, and the Ship screen saves its address to the order.
- A Settings tab (payments, stats, email, team, password, notifications). The banner stays at the top of Edit Website.
- Sketches:
  - ChatGPT pencil style only, with a Print button;
  - every sketch is saved to the order's photos;
  - Eleni can upload her own photos and choose which one to sketch.
- Desktop split view with a resizable list and compact status buttons.
- Order details are always editable, and the Emails tab is always shown.
- Security audit fixes.

## 6. Other sessions

- **"Homepaintedplatters.com website"** (`session_01V8F9KYockwQZu8NdpRMKCJ`), archived: the original long build chat. You don't need to unarchive it. Everything that matters is in the repo, except the appeal statement draft (see above).
- **"Platters project advisor"** (`session_01V8F9KZz1cGoTLxTezB6XHv`): this coordinator. Archive it once the new chat has taken over **and** the two sessions above have been merged or handed over.

## 7. First message for a new coordinator (Claude Code on the web, repo attached)

> You are the coordinator for the Home Painted Platters website and Orders app. Read CLAUDE.md, Docs/Workflow.md, Docs/Status.md and Docs/Handoff.md first, then follow the workflow: talk with me, keep Docs/Status.md current, and give each feature request its own task session (branch task/<name>, a standalone brief). Review, merge to main and deploy what they finish. First, check on the two open sessions listed in Docs/Handoff.md section 4 and move the "Logo reminder" scheduled task to this session. Then say hello with the items waiting on me.

If the new chat is a claude.ai **Project** without the repo attached, add this file and `CLAUDE.md` to the project's knowledge. It can then advise and plan, but it can't build, test or deploy. Those need a Claude Code session with the repo.
