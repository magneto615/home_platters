# Home Painted Platters

The website **homepaintedplatters.com** and the **Orders app** at **homepaintedplatters.com/admin**.

- **Website**: a single page hosted free on GitHub Pages from this repository. Prices, products, gallery
  photos, the announcement banner and the lead time are loaded live from the database, so edits made in
  the app appear right away.
- **Orders app**: a web app (add it to an iPhone Home Screen from Safari: Share → Add to Home Screen)
  for viewing inquiries, tracking order status, and editing the website. Every login has the same access.
- **Database, logins, photos and server functions**: one free [Supabase](https://supabase.com) project.

---

## Where things live

| Path | What it is |
|---|---|
| `index.html` | The website. The products, gallery and prices written into it are a **fallback**: they show if the database can't be reached, and they're what Google mostly reads. |
| `js/site-content.js` | Loads live content from the database into the website. |
| `thank-you.html` | Page shown after someone sends the contact form. |
| `images/` | Website images, icons (`apple-touch-icon.png`, `icon-192.png`) and the share image (`social-share.jpg`). |
| `admin/` | The Orders app. `index.html` (orders, login, push), `site-admin.js` (Edit Website tab, Team page), `push.js` (notifications), `sw.js` (offline helper), `config.js` (public database address and keys). |
| `supabase/` | Database setup SQL and server functions (see below). `assets/staging-background.jpg` is the photo staging background. |
| `scripts/refresh-static.mjs`, `.github/workflows/refresh-static.yml` | Daily job that rewrites the built-in content of `index.html` (prices, products, gallery, FAQ, page title/description, structured data for Google) from the live database, between `<!-- live:… -->` markers. |
| `.github/workflows/keep-awake.yml` | Twice-weekly check that keeps the free database from pausing (see "If the database pauses"). |

## How an inquiry flows

1. A customer sends the contact form on the website.
2. The form posts a copy to the **`submit-inquiry`** function, which stores it in the database
   (photos go to private storage). Spam guards: a hidden trap field, a "too fast" check, a per-email
   hourly limit, and link-heavy or spammy messages are auto-archived.
3. The customer is shown `thank-you.html`. If saving fails, they stay on the form with a message to try
   again or email order@ (Basin is no longer used).
4. A database trigger calls **`send-push`** (phone notifications) and the **`gmail`** function, which
   emails the "New order inquiry" alert, adds a row to the inquiries Google Sheet, and sends the
   customer the automatic "inquiry received" email (each can be switched off in the app).

## Supabase project

Project: **home-platters** (dashboard: `https://supabase.com/dashboard/project/hjqsqwgjycryprpvxedo`).

**Tables**

| Table | Contents | Who can read |
|---|---|---|
| `inquiries` | Orders/inquiries: contact details, message, photos, status, price, tracking, notes | Signed-in users only |
| `site_products` | The products/prices on the website (`show_card`, `sold_out`, `visible`) | Public (visible rows) |
| `site_addons` | Stands and add-ons | Public (visible rows) |
| `site_gallery` | Gallery photos, titles, captions | Public (visible rows) |
| `site_settings` | Banner text, lead time, main photo | Public |
| `push_subscriptions` | Phones signed up for notifications | Each user's own |

Setup SQL: `supabase/schema.sql`, `supabase/site_content.sql`, `supabase/push.sql`, `supabase/gmail.sql`
(`push.sql` contains a placeholder `PUSH_SECRET_HERE` for the real secret).

**Storage buckets**: `inquiry-photos` (private, customer uploads) and `site-images` (public, website photos).

**Server functions** (`supabase/functions/`)

| Function | Purpose | Login required |
|---|---|---|
| `submit-inquiry` | Receives the website form | No (public form) |
| `send-push` | Sends notifications; called by the database trigger with a secret header | No (secret header) |
| `manage-users` | Team page: list, invite, remove logins | Yes |
| `stage-photo` | Old paid AI staging via OpenAI. Not used by the app any more (replaced by the free on-phone version) | Yes |
| `gmail` | Connects the order@ Google Workspace mailbox: shows each customer's email conversations in their order, sends replies and the automatic "inquiry received" email from order@, and checks for new customer emails every 3 minutes (database cron `gmail-sync`) | App actions: yes. `/gmail/oauth`: one-time state. `/gmail/sync`: secret header |

**Function secrets** (Dashboard → Edge Functions → Secrets; values are never stored in this repo):
`PUSH_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and optionally
`OPENAI_API_KEY` / `OPENAI_IMAGE_MODEL`.

**Keys**: the **anon** key in `admin/config.js` and `js/site-content.js` is meant to be public; the data
is protected by login and row-level security. **Never** put the `service_role` / secret key in this
repository or in any page.

---

## Common tasks

**Add or remove someone** — Orders app → Edit Website → General → **Team**.

**Someone can't sign in**
- Sign in with the **exact** email on their login (the Team page shows it).
- "Forgot password?" on the sign-in screen sends a reset email.
- The free email service only sends **2 emails per hour** in total, and email/iMessage link previews can
  use up a link before it's tapped. If an emailed link lands on the sign-in page, send a
  preview-safe link instead: create a recovery link with Supabase's admin `generate_link` API and send
  `https://www.homepaintedplatters.com/admin/?token_hash=<hashed_token>&type=recovery`
  (the code is only used when "Save password" is tapped; it expires in 1 hour).
- Connecting your own email sending (Supabase → Authentication → SMTP, e.g. Gmail app password or
  Resend) removes the 2-per-hour limit and allows custom, preview-safe email templates.

**Email in orders (Gmail)** — Edit Website → General → **Email & auto-reply**: connect
order@homepaintedplatters.com (Google sign-in, read + send only), turn the automatic "inquiry received"
email on/off and edit its wording, and choose who gets the "New order inquiry" alert emails (sent from
order@ for every new website inquiry; replying answers the customer). Basin only keeps a backup copy of
each submission: its emails and pages aren't used. The Gmail connection is stored only in the private `gmail_auth` table.
To cut access instantly: Disconnect in the app, or remove "Home Painted Platters Orders" at
myaccount.google.com → Security → Third-party apps (signed in as order@).

**Change your password** — Edit Website → General → Change my password.

**Notifications** — iPhone (iOS 16.4+) only from the Home Screen app. Turn on/off under
Edit Website → General → Notifications on this phone.

**If the database pauses** — free Supabase projects pause after about a week with no activity.
`keep-awake.yml` prevents that by checking twice a week. If a check fails, GitHub emails the repository
owner; open the Supabase dashboard and click **Restore project**. To run the check by hand:
GitHub → Actions → "Keep database awake" → Run workflow.

**Backups** — every Monday (database cron `weekly-backup`) a spreadsheet of all orders plus a full
JSON backup is emailed to order@; "Email a backup now" is under Edit Website → General → Email &
auto-reply. Every new inquiry is also copied to the "Home Painted Platters – Inquiries" Google Sheet in
order@'s Google Drive (needs the Google Sheets API turned on in the Google Cloud project).

**Photo staging (free)** — `admin/stage-local.js`. On the phone, a background-removal model
(ISNet general-use, Apache-2.0, quantized to `admin/vendor/isnet-q8.onnx`) runs with ONNX Runtime Web
(MIT, `admin/vendor/ort*`). It cuts the plate out, places it on `site-images/staging/background.jpg`
with a soft shadow, and lets you drag/pinch and adjust brightness and warmth. Nothing is sent anywhere;
the model downloads once (~45 MB) and is kept in the phone's Cache Storage (`hpp-models-v1`).

**Import old Basin submissions** — export from Basin (paid feature) as CSV; imported rows are stored
with `raw.imported = true`, which never triggers notifications. Re-importing skips rows already
present (`basin_id`).

---

## Making changes to the code

- Pushing to `main` publishes the website within about a minute (GitHub Pages).
- GitHub Pages lets browsers keep files for 10 minutes. The website loads `js/site-content.js` with a
  per-minute version, and the app's service worker always revalidates, so changes show on the next open.
- After changing any app file, bump `CACHE` in `admin/sw.js` (e.g. `hpp-admin-v19` → `v20`) so phones
  refresh their offline copy.
- Server functions are deployed through Supabase (CLI: `supabase functions deploy <name>`, using
  `--no-verify-jwt` for `submit-inquiry`, `send-push` and `basin-webhook`).
- If prices or gallery content change a lot, update the fallback content in `index.html` so Google's
  copy stays current.
