# Status (kept by the coordinator)

## Waiting on Chris
- **Google Business Profile appeal**
  1. Remove "Gift certificates available." from the business description.
  2. Upload proof: a utility bill, the NJ trade-name certificate if there is one, and the Stripe invoices HPP-0002 ($300), HPP-0004 ($180) and HPP-0006 ($117.26).
  3. Submit through the appeal link with the statement drafted in the old "Homepaintedplatters.com website" session.
  4. Once it succeeds, add the review link in Settings → Email & auto-reply.
- **Print on iPhone** (from the sketch screen): still to report. If it does nothing, add a share-sheet fallback in `admin/sketch-local.js` `printImage()`.

## In progress
- **Google appeal:** its own session, "Google Business Profile appeal" (`session_01V8F9KXUak9y3bw4GuvKXZK`), walks Chris through it.
- **Print button on sketches in the order's Photos album:** task session `session_01V8F9KYDZPQCMKDUCZoHwXT`, branch `task/sketch-print`.

## Later
- **Use the house logo everywhere** (audit item 18). Chris said "look into it later, remind me every once in a while". A scheduled reminder runs on the 1st, 15th and 29th.

## Recently done (Dec 2026)
- Orders:
  - separate House address and Shipping address;
  - "From emails" chips for an empty address or phone;
  - the Ship screen saves its address to the order.
- Settings tab (payments, stats, email, team, password, notifications). The banner stays at the top of Edit Website.
- Sketches:
  - ChatGPT pencil style only, with a Print button;
  - every sketch is saved to the order's photos;
  - your own photos can be uploaded, and you pick which one to sketch.
- Desktop layout: split view with a resizable list and compact status buttons.
- Order details are always editable, and the Emails tab is always shown.
- Security audit fixes. The anon role can no longer read `ship_from` or the alert emails.

## Decisions
- Confirmed working in real use (Dec 10): ChatGPT sketches, adding real photos to an order, and the "From emails" address and phone chips.
- The sketch costs about 5–7¢ an image (OpenAI). No price text is shown in the app.
- The order name stays at full size. On desktop, the status buttons are reformatted to fit instead, and a dropdown is the last resort.
