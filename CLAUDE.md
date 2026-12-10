# Home Painted Platters

The website and order app for Home Painted Platters, a hand-painted house-portrait platter business run by Eleni from Paramus, NJ (Bergen County). Chris maintains it with Claude.

**Read `Docs/Workflow.md` before starting.** It explains how work is split between a coordinator session and task sessions.

## What's here

| Part | Where | Notes |
|---|---|---|
| Public website | `index.html`, `realtors.html`, `pay.html`, `paid.html`, `thank-you.html`, `404.html`, `js/` | GitHub Pages, homepaintedplatters.com. Pushing to `main` deploys in about a minute. |
| Orders app (PWA) | `admin/` | `admin/index.html` is the main app. Modules: `site-admin.js` (Edit Website + Settings), `payments-ui.js` (HPP_MONEY), `shipping-ui.js` (HPP_SHIP), `sketch-local.js` (HPP_SKETCH, ChatGPT sketches), `stage-local.js` (HPP_STAGE, "Place on linen"), `stats-admin.js`, `push.js`, `sw.js` |
| Backend | Supabase project `hjqsqwgjycryprpvxedo` | Postgres with RLS, storage, pg_cron, pg_net. Schema lives in `supabase/*.sql`. |
| Edge functions | `supabase/functions/*` | submit-inquiry, gmail, pay (Stripe), ship (EasyPost), sketch-ai (OpenAI images), send-push, manage-users |
| Static refresh | `scripts/refresh-static.mjs`, `.github/workflows/` | Bakes site content into the HTML |

Shared app helpers: `window.HPP_ADMIN = { api, esc, toast, money, $, platterLabel, standLabel, rerender, rows, saveOrder, reloadThread }`.

## Rules (all standing instructions from Chris)

- **Privacy.** The repo is public. Never commit secrets, API keys, the business's home / ship-from address, or anyone's personal email address. The ship-from address lives only in the database (`site_settings.ship_from`, hidden from the anon role). Use made-up addresses such as `name@example.com` in tests.
- **Secrets** (STRIPE_SECRET_KEY, EASYPOST_API_KEY, OPENAI_API_KEY, Gmail OAuth) are set by Chris in Supabase → Edge Functions → Secrets. Never ask for them in chat.
- **Trashing emails** is only ever allowed for the single test address hard-coded as `TEST_EMAIL` in `admin/index.html` and `supabase/functions/gmail/index.ts`, and for nobody else.
- **No real customer contact in tests.** Don't send emails or push notifications to customers, and don't send real customer photos to OpenAI.
- **Don't mention deleting the Supabase access token.** Chris asked not to be reminded.
- **Customer-facing writing** is warm and plain, from Eleni.
- **Commit and push to `main`** only when the task is done and tested. Don't commit `.claude/` worktrees.

## How to work on it

- **Every app change bumps the service-worker cache** in `admin/sw.js` (`hpp-admin-vNN`), or phones keep the old app.
- **Desktop CSS** (≥1000px: split list/detail, sidebar) must stay at the **end** of the `<style>` block in `admin/index.html`. Base rules written after it override it.
- **Database changes:** run them live with `scripts/sql.sh "SQL"`, **and** save the same SQL in the matching `supabase/*.sql` file.
- **Deploying an edge function:**
  ```
  curl -s -X POST "https://api.supabase.com/v1/projects/hjqsqwgjycryprpvxedo/functions/deploy?slug=NAME" \
    -F 'metadata={"entrypoint_path":"index.ts","name":"NAME","verify_jwt":false}' -F file=@supabase/functions/NAME/index.ts
  ```
  (Functions with extra files need each file added with `-F file=@…`.) The cloud environment's proxy adds the Supabase token.
- **Demo mode:** if `admin/config.js` is emptied, the app runs on built-in sample data (the demo `api` in `admin/index.html`). Tests use this.
- **Testing:**
  - Start `python3 -m http.server 8766` from the repo root, in the background.
  - Run `node tests/smoke.js`. It crawls every screen in demo mode and must end with `ERRORS: none`.
  - Write extra Playwright checks the same way. Use `serviceWorkers: 'block'`, or the real login loads, and route `**/admin/config.js` to an empty body.
  - Check phone (`devices['iPhone 13']`) and desktop (1280 and 1440 wide) layouts.
- **The privacy plugin** blocks shell commands that read files containing an email address (`gmail/index.ts`, `site-admin.js`). Use the Read, Grep and Edit tools on those files.
- **Update `README.md`** when behaviour changes.
