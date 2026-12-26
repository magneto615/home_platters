# Home Painted Platters

The website **homepaintedplatters.com** and the **Orders app** at **homepaintedplatters.com/admin**.

- **Website**: hosted free on GitHub Pages from this repository. Prices, products, gallery photos, the
  announcement banner and the lead time load live from the database, so edits made in the app appear
  right away.
- **Orders app**: a web app (on iPhone: open it in Safari → Share → Add to Home Screen) for orders,
  customer email, invoices and card payments, shipping labels, photo tools, stats and editing the
  website. Every login has the same access.
  On phones the app scrolls inside its own frame rather than the whole page, so the bottom dock stays
  put even when iOS loses track of the screen size (after the keyboard closes, or after a long time
  in the background). If iOS still gets it wrong, the app re-measures the screen when it comes back.
- **Database, logins, photos and server functions**: one free [Supabase](https://supabase.com) project.

---

## Where things live

| Path | What it is |
|---|---|
| `index.html` | The website. Products, gallery, prices and FAQ written into it are a **fallback**: they show if the database can't be reached, and they're what Google mostly reads (kept current by `refresh-static`, below). |
| `realtors.html` | Page for realtors (closing gifts). |
| `thank-you.html` | Shown after someone sends the contact form. |
| `pay.html`, `paid.html` | "Pay by card" page linked from invoice emails (opens Stripe Checkout), and the page shown after paying. Hidden from search engines in `robots.txt`. |
| `404.html` | "Page not found" page. |
| `js/site-content.js` | Loads live content from the database into the website; also sets the banner height. |
| `js/stats.js` | Privacy-friendly visit counter for the Stats screen (the app's own phones aren't counted). |
| `images/` | Website photos, logo, icons (`apple-touch-icon.png`, `favicon-32.png`) and the share image (`social-share.jpg`). Gallery photos use the `*-full.jpg` versions. |
| `pins/` | Pinterest pin images (used by the Pinterest bulk upload). |
| `admin/` | The Orders app — see below. |
| `supabase/` | Database setup SQL and server functions — see below. |
| `scripts/refresh-static.mjs`, `.github/workflows/refresh-static.yml` | Daily job that rewrites the built-in content of `index.html` (prices, products, gallery, FAQ, title/description, structured data for Google) from the live database, between `<!-- live:… -->` markers. Anything outside the markers (e.g. the Pinterest `p:domain_verify` tag) is left alone. |
| `.github/workflows/keep-awake.yml` | Twice-weekly check that keeps the free database from pausing. |

### The Orders app (`admin/`)

| File | What it does |
|---|---|
| `index.html` | Login, order list (tabs New / Active / Delivered / Archived / All, payment labels, new-email highlights), the order screen with its **Order / Emails / Payments / Shipping** tabs, "+ Add order", and push sign-up. Also holds the demo data used when `config.js` is empty. |
| `site-admin.js` | **Edit Website** tab: products, stands, gallery, banner, FAQ, settings, Team, Email & auto-reply, Card payments, Stats. |
| `payments-ui.js` | Payments tab: invoices (deposit and final, discounts, NJ sales tax, PDF copies), cash payments, history and balance. |
| `shipping-ui.js` | Shipping tab: EasyPost rates (USPS / UPS / FedEx), buy / void 4×6 labels, email the tracking link, box presets. |
| `stage-local.js` | "Place on linen" photo staging, run entirely on the phone. |
| `sketch-local.js` | "Make a sketch": pick an order photo (or one from the phone), crop to the house, choose Detail (Low / Medium / High) and optional extra instructions; ChatGPT (OpenAI image model, via the `sketch-ai` function) draws a shaded black-and-white pencil sketch of the house (about 5–7¢). The result is saved automatically to the order's photos (`manual/<order id>/sketch-…png`) and can be printed (🖨 Print opens the print dialog / iOS print sheet). In demo mode it makes a rough on-device outline marked "DEMO". Opened from an order with `HPP_SKETCH.open(photos, { start, onResult })`. |
| `stats-admin.js` | Stats screen. |
| `profit-admin.js` | Profit screen (Settings → Profit) and its Costs form. Costs live in the `business_costs` table (`supabase/profit.sql`, signed-in users only). |
| `push.js` | Phone notifications. |
| `sw.js` | Offline helper. **Bump `CACHE` (e.g. `hpp-admin-v64` → `v65`) after changing any app file** so phones pick up the new version. |
| `config.js` | Public database address and public key. |
| `vendor/` | ONNX Runtime Web (MIT) and the on-phone background-removal model `isnet-q8.onnx` (Apache-2.0) used by "Place on linen". It downloads once and stays in the phone's cache. |

Order statuses: **New → Invoiced → Painting → Shipped → Delivered** (+ Archived). The internal id for
"Invoiced" is `quoted`. Status moves forward automatically (never backward, archived orders untouched):
an invoice is created → Invoiced; a payment is recorded → Painting; a tracking number is added →
Shipped; the EasyPost tracker reports delivery or "Mark hand-delivered" is tapped → Delivered.

Each order's **Shipping** tab starts with a **Ship it / Hand deliver** switch (saved in `inquiries.delivery`,
`ship` or `hand`; empty means ship). Hand deliver hides the label and tracking fields, shows the delivery
address with a Directions link, and a **Mark hand-delivered** button that sets the order to Delivered and
adds a dated note.

**Order tab layout.** A **Customer** section (Came from, Email, Phone, Shipping address) and a **Plate / Plates**
section. Each plate has its own Size, Stand and House address (the house painted on it); "+ Add another plate"
adds one. An order never has two identical plates, so there's no quantity. With more than one plate they're saved
in `inquiries.pieces` (`[{platter, stand, address, message}]`); `platter` / `stand` / `address` always mirror plate 1, so a
one-plate order with no message keeps `pieces` empty. New invoices start with one line per plate, the Ship screen picks the biggest
box and adds up the weight, and Profit counts each plate's blank and stand cost exactly. An order with no plates
list is one plate. Order cards group the same sizes ("4 × 9" Plate"), search also finds a plate's message and house
address, and the review-request email says "your platters" when there are several.

## How an inquiry flows

1. A customer sends the contact form on the website.
2. The form posts to the **`submit-inquiry`** function, which stores it in the database (photos go to
   private storage). Spam guards: a hidden trap field, a "too fast" check, hourly limits per email and per
   sender (a salted hash of their IP, never the IP itself), a flood guard (more than 30 website inquiries in
   an hour are refused, and the form asks people to email instead), and link-heavy or spammy messages are
   auto-archived.
3. The customer sees `thank-you.html`. If saving fails, they stay on the form with a message to try again
   or email order@.
4. A database trigger calls **`send-push`** (phone notifications) and **`gmail`**, which emails the "New
   order inquiry" alert, adds a row to the inquiries Google Sheet, and sends the customer the automatic
   "inquiry received" email (each can be switched off in the app).

## Supabase project

Project **home-platters** (dashboard: `https://supabase.com/dashboard/project/hjqsqwgjycryprpvxedo`).

**Tables**

| Table | Contents | Who can read |
|---|---|---|
| `inquiries` | Orders: contact details, platter, stand, message, photos, status, price, tracking, notes, email flags | Signed-in users |
| `invoices`, `payments` | Invoices (numbers from 1001, Stripe-synced ones too) and payments (card, cash, Stripe) | Signed-in users |
| `invoice_orders` | Which orders an invoice covers and each one's part of it. Only filled when an invoice covers several | Signed-in users |
| `invoice_shares` (view) | Every invoice's order(s) with each one's share (0 to 1) | Signed-in users |
| `order_money` (view) | Per order: invoiced, open invoices, paid | Signed-in users |
| `shipments` | Labels and trackers bought through EasyPost | Signed-in users |
| `site_products`, `site_addons`, `site_gallery` | Products/prices, stands, gallery photos | Public (visible rows) |
| `site_settings` | Banner, lead time, main photo, review link, tax rate, staging defaults, ship-from address, box presets | Public (some columns), signed-in users |
| `push_subscriptions` | Phones signed up for notifications | Each user's own |
| `gmail_auth`, `gmail_oauth_states`, `stripe_config`, `easypost_config` | Connection tokens and webhook secrets | Server functions only |

Setup SQL: `schema.sql`, `site_content.sql`, `push.sql`, `gmail.sql`, `stats.sql`, `payments.sql`,
`shipping.sql`. Placeholders such as `PUSH_SECRET_HERE` and the ship-from address are never filled in
here; the real values live only in the database.

**Storage buckets**: `inquiry-photos` (private, customer uploads), `invoices` (private, invoice PDFs),
`site-images` (public, website photos and the staging background).

**Scheduled jobs** (pg_cron): `gmail-sync` every 3 minutes, `weekly-backup` Mondays, `drive-backup` nightly at 1 AM New York time.

**Server functions** (`supabase/functions/`)

| Function | Purpose | Login |
|---|---|---|
| `submit-inquiry` | Receives the website form | Public form |
| `send-push` | Sends notifications and sets the app badge count | Secret header |
| `manage-users` | Team page: list, invite, remove logins | Yes |
| `gmail` | Connects the order@ mailbox: email threads in each order, replies with attachments, the automatic "inquiry received" email, review requests, invoice emails with PDF (`email-template.ts`, `invoice-pdf.ts`), backups and the inquiries Sheet | App: yes. `/oauth`: one-time state. `/sync`: secret header |
| `pay` | Stripe: Checkout for "Pay by card", the payment webhook, copying app invoices into Stripe, syncing Stripe invoices and attaching them to orders | Checkout and webhook: public (signed). Others: yes |
| `ship` | EasyPost: rates, labels, voiding, trackers and the delivery webhook | Webhook: public (signed). Others: yes |
| `sketch-ai` | "Make a sketch": sends the cropped house photo to OpenAI's image edit API and returns the line drawing (PNG). Answers `{error:"no_key"}` until `OPENAI_API_KEY` is set | Yes |

**Function secrets** (Dashboard → Edge Functions → Secrets; never stored in this repo):
`PUSH_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`STRIPE_SECRET_KEY` (restricted key: Checkout Sessions write, Webhook Endpoints write, Invoices write,
Customers write), `EASYPOST_API_KEY`, `OPENAI_API_KEY` (for "Make a sketch"; create it at platform.openai.com → API keys and add
billing credit). Optional: `OPENAI_IMAGE_MODEL` (default `gpt-image-2`; e.g. `gpt-image-2.5-flare` or `gpt-image-1-mini`
to try a newer or cheaper model) and `OPENAI_IMAGE_QUALITY` (default `medium`; `low` is cheaper, `high` about 4× the cost). The Stripe and EasyPost webhooks create themselves and keep their
signing secrets in `stripe_config` / `easypost_config`. Switching `EASYPOST_API_KEY` from the test key (`EZTK…`) to the live key
needs nothing else: the first live rates check, label or tracked number makes a live webhook, so "Delivered" keeps updating by itself.

**Keys**: the public key in `admin/config.js` and `js/site-content.js` is meant to be public; data is
protected by login and row-level security. **Never** put the `service_role` / secret key in this
repository or in any page.

---

## Common tasks

**Add or remove someone** — Edit Website → General → **Team**.

**Someone can't sign in**
- Use the **exact** email on their login (the Team page shows it). "Forgot password?" sends a reset email.
- The built-in email service sends only **2 emails per hour**, and email/iMessage link previews can use
  up a link before it's tapped. If a link lands on the sign-in page, create a recovery link with
  Supabase's admin `generate_link` API and send
  `https://www.homepaintedplatters.com/admin/?token_hash=<hashed_token>&type=recovery`
  (used only when "Save password" is tapped; expires in 1 hour).

**Email (Gmail)** — Edit Website → General → **Email & auto-reply**: connect order@ (Google sign-in,
read + send), edit the auto-reply and review-request wording, choose who gets "New order inquiry"
alerts. To cut access: Disconnect in the app, or remove "Home Painted Platters Orders" at
myaccount.google.com → Security → Third-party apps (signed in as order@).

**Card payments (Stripe)** — Edit Website → General → **Card payments**: connection status, sales-tax
rate and label, sync Stripe invoices, attach unmatched invoices to orders.

**App invoices in Stripe** — an invoice sent from the app is also created in Stripe with the same number (HPP-1035…), linked by
`metadata.hpp_invoice_id`. The customer only gets the app's email: the Stripe copy has automatic collection off, so Stripe doesn't
send it. "Pay by card" opens the copy's Stripe page. A deposit or final invoice is one line in Stripe for the amount due, with the
order's lines in the memo. Paying, cancelling or covering it with cash updates both. If Stripe can't be reached the invoice is
still sent, and its row in Payments shows **Add to Stripe**.

**One invoice for several orders** — in an order's Payments tab, tap **Covers another order too?** under an invoice
(app or Stripe) and tick the orders it pays for. The total is split by website prices, and the amounts can be changed.
The Invoice screen can also bill several orders at once. Each order then shows its own part of the invoice and of every
payment, and the labels, statuses, Profit and backups follow. The orders themselves stay separate.

**Shipping (EasyPost)** — in an order's Shipping tab. Labels are 4×6 PDFs. Tapping "Label" opens a sheet that makes a letter-size PDF with the label at its true 4×6 size (always sideways in the top half of the sheet; saved under `invoices/labels/`, opened with a signed link) so the phone doesn't blow the 4×6 PDF up to fill the page. Void lives in that sheet, not on the list. An unused label can be voided (after a confirm; the app checks the carrier tracking first and refuses once the package has been scanned)
for a refund to the EasyPost balance (about 30 days).

**Notifications** — iPhone (iOS 16.4+) only from the Home Screen app. Edit Website → General →
Notifications on this phone.

**If the database pauses** — free projects pause after about a week idle. `keep-awake.yml` prevents that;
if a check fails GitHub emails the repo owner: open the Supabase dashboard → **Restore project**.

**Backups** — every Monday a spreadsheet of all orders plus a full JSON backup is emailed to order@
("Email a backup now" is under Email & auto-reply). Each new inquiry is also copied to the "Home Painted
Platters – Inquiries" Google Sheet in order@'s Drive.

**Order files in Google Drive** — every night at 1 AM (New York time), `drive-backup` copies everything inside each order to
order@'s Google Drive, in "Home Painted Platters – Order backups", one folder per order:
`order-details.json` (the order, its invoices, payments and shipments; rewritten when anything changes),
every photo and sketch on the order, invoice PDFs and shipping labels. Emails are not copied (they're in
Gmail). It only uploads new files (tracked in `order_backup_files`), never deletes anything from Drive, and
skips auto-archived spam. Each run uploads for up to about 100 seconds; if files are left, it hands over to a fresh run right away (up to 20 in a night). The cron job fires at 05:00 and 06:00 UTC and only the one at 1 AM New York time runs. A failed night is retried the next night; after 3 failed nights in a row (and every 3rd after that) the team's app logins are emailed from order@, or get a phone alert if email can't be sent. The count is `gmail_auth.drive_backup_fail_count`. Settings →
Email & auto-reply shows the last run and has **Back up now** and **Open the folder**. It needs the
**Google Drive API** turned on in the same Google Cloud project as the Sheets API. If the top folder is
deleted, the next run starts a fresh full copy. Code: `supabase/functions/gmail/drive-backup.ts`.

---

## Making changes to the code

- Pushing to `main` publishes the website and app within about a minute (GitHub Pages).
- After changing any app file, bump `CACHE` in `admin/sw.js`.
- Server functions deploy through Supabase (CLI: `supabase functions deploy <name>`; `submit-inquiry`,
  `send-push`, `gmail`, `pay`, `ship` and `sketch-ai` use `--no-verify-jwt` and check access themselves). `gmail`
  needs all four of its files.
- Testing the app without real data: serve the folder locally with an empty `admin/config.js` and the
  app runs on built-in demo data.
- If prices or gallery change a lot, the daily `refresh-static` job updates `index.html`; run it by hand
  from GitHub → Actions if you need it sooner.

## Orders: addresses, phone numbers and Settings

- Each order has a **House address** (from the website form) and a separate **Shipping address**. If the shipping address is empty, labels ship to the house address.
- The app looks through what the customer wrote (their emails, not the quoted replies, and the website message) for street addresses and phone numbers. Anything it finds shows under an **empty** field as a "From emails" chip; tap it to fill the field.
- An address typed or corrected on the **Ship** screen is saved to the order as its shipping address. The Shipping tab also has its own Shipping address field.
- **Settings** has its own tab: Card payments, Stats, Profit, Email & auto-reply, Team, password and notifications. Only the announcement banner, lead time and main photo stay in Edit Website, at the top. On a computer (1000px or wider) Settings works like Orders: its menu stays on the left and the chosen page opens on the right, with the open one highlighted.
- **Profit** (Settings → Profit) shows sales, costs and profit for this month, last month, this year or all time. An order counts once it's paid in full, in the month its last payment came in. Each payment is split by the invoice it paid: its sales-tax part and its shipping part (invoice lines with "shipping" in the name) are taken out of sales. Shipping is pass-through: what customers paid for it is set against the labels bought (voided ones left out), shown as one Shipping line. Costs per order are each plate's blank and stand (from the order's Plates list), the supplies (box, card…) once per shipping label bought, or once if the order has no label and card fees on Stripe payments (2.9% + 30¢ by default). Invoices made in Stripe are synced with their sales tax and shipping (Stripe's shipping isn't a line, so the sync adds a "Shipping" line); ones synced before Dec 14, 2026 count everything above their lines as tax until **Sync Stripe invoices now** is tapped. A Stripe invoice marked **Paid outside of Stripe** is never saved as a card payment: the order's cash payment with no invoice (within $1 of the total) is linked to it, or else a cash payment is recorded with the note "Marked paid outside Stripe". So cash can be recorded in the app, marked paid in Stripe, or both, and it counts once with no card fee. Overhead comes off the period total: monthly and yearly items count for each month since the first paid order, one-time items in the month of their date. An order is marked in red when its invoices charged for a different number or size of plates than its Plates list (Stripe invoices each count; of the app's invoices only the latest, since a final invoice repeats the deposit's lines), or when more was paid than invoiced (a payment recorded twice). Shipping charged with no label bought in the app counts the label at what the customer paid. A per-piece table shows each product's profit at today's website price. **Edit costs** opens the form where all of these are typed in.
- Profit's breakdown (Chris, Dec 15) is: **Sales** (all money in except sales tax, shipping charged included) − **Supplies** (plates, stands, box & card) − **Shipping** (labels) − **Credit card fees** = **Profit**, then **Sales tax** on its own line. Overhead is not part of this screen (the costs form no longer shows it), even where older notes above mention it.
- **Expected from open orders** (below the paid orders): every order that isn't archived and isn't paid in full (New included), with estimated sales (invoice without tax, else the order's price, else website prices), costs (same rules, remaining balance assumed paid by card) and profit. Not part of the totals.
