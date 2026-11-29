// Refreshes the built-in ("fallback") content of index.html from the live database:
// prices, sold-out status, order-form choices, gallery, lead time, FAQ, the page
// title/description, and the structured data search engines read. Visitors with
// JavaScript also get live content from js/site-content.js; this keeps the HTML that
// Google indexes (and no-JavaScript visitors see) current.
//
// Run by .github/workflows/refresh-static.yml daily, or by hand:  node scripts/refresh-static.mjs
// Only rewrites files when something changed. Uses the public read-only key.

import { readFileSync, writeFileSync } from "node:fs";

const SUPABASE_URL = "https://hjqsqwgjycryprpvxedo.supabase.co";
const ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhqcXNxd2dqeWNyeXBycHZ4ZWRvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MjQxMjQsImV4cCI6MjExMTQwMDEyNH0.TQHrfbBxh19S0CsxZp76aR8LpHp-vx6CSXSUu7ZMxCg";
const SITE = "https://www.homepaintedplatters.com";

async function get(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` } });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => (n == null || n === "" ? "" : "$" + (Number(n) % 1 ? Number(n).toFixed(2) : String(Number(n))));
const absUrl = (u) => (/^https?:\/\//.test(u) ? u : SITE + (u.startsWith("/") ? u : "/" + u));

const CARD = "background: white; padding: 2rem; border-radius: 2px; border: 1px solid rgba(184, 175, 165, 0.2);";
const H3 = "font-family: 'Cormorant Garamond', serif; font-size: 2rem; margin-bottom: 1rem; color: var(--soft-black);";

function build({ products, addons, gallery, settings }) {
  const leadTime = settings.lead_time || "2-3 weeks";
  const available = products.filter((p) => !p.sold_out && p.price != null);
  const fromPrice = available.length ? Math.min(...available.map((p) => Number(p.price))) : null;
  const cards = products.filter((p) => p.show_card !== false);
  const out = {};

  out.head = `
    <title>Custom Hand-Painted House Portrait Platters | Home Painted Platters</title>
    <meta name="description" content="${esc(`Custom hand-painted platters featuring a portrait of your home: a one-of-a-kind housewarming, wedding, anniversary or realtor closing gift. Ships nationwide.${fromPrice != null ? ` Platters from ${money(fromPrice)}.` : ""}`)}">
    `;

  out["hero-price"] = fromPrice != null ? `PLATES START AT ${money(fromPrice)}` : "HAND-PAINTED TO ORDER";
  out["lead-time"] = esc(leadTime);

  out.pricing = "\n" + cards.map((p) => `                <div class="pricing-details${p.sold_out ? " is-sold-out" : ""}" style="${CARD}">
                    ${p.sold_out ? '<div class="sold-out-badge">Sold out</div>\n                    ' : ""}<h3 style="${H3}">${esc(p.name)}</h3>
                    <div class="price-range" style="font-size: 2.5rem; margin: 1rem 0;">${esc(money(p.price) + (p.price_suffix || ""))}</div>
                    ${p.tagline ? `<p style="color: var(--accent-gold); font-size: 0.85rem; letter-spacing: 1px; text-transform: uppercase; margin-bottom: 0.75rem;">${esc(p.tagline)}</p>\n                    ` : ""}${p.description ? `<p style="color: var(--charcoal); margin-bottom: 1.5rem;">${esc(p.description)}</p>` : ""}
                </div>`).join("\n") + "\n            ";

  out.addons = "\n" + addons.map((a) => `                    <div style="text-align: center; padding: 1.5rem; background: var(--cream); border-radius: 2px;${a.sold_out ? " opacity: 0.6;" : ""}">
                        <p style="font-size: 1.5rem; color: var(--accent-gold); margin-bottom: 0.5rem; font-weight: 600;">${esc(money(a.price))}</p>
                        <p style="color: var(--charcoal);">${esc(a.name)}${a.sold_out ? " <em>(sold out)</em>" : ""}</p>
                    </div>`).join("\n") + "\n                ";

  const opt = (value, label, disabled) => `                            <option value="${esc(value)}"${disabled ? " disabled" : ""}>${esc(label)}</option>`;
  out["platter-options"] = "\n" + ['                            <option value="" disabled selected>Select a platter size</option>',
    ...products.flatMap((p) => (p.options?.length ? p.options : [p.name]).map((o) => opt(o, o + (p.sold_out ? " (sold out)" : ""), p.sold_out))),
    opt("Gift certificate", "Gift certificate")].join("\n") + "\n                        ";
  out["stand-options"] = "\n" + ['                            <option value="" disabled selected>Select a stand option</option>',
    ...addons.map((a) => opt(a.name, a.name + (a.price != null ? ` (+${money(a.price)})` : "") + (a.sold_out ? " (sold out)" : ""), a.sold_out)),
    '                            <option value="none">None</option>'].join("\n") + "\n                        ";
  out["shipping-options"] = "\n" + products.map((p) => opt(p.shipping_size || "15", p.name)).join("\n") + "\n                        ";

  out.gallery = "\n" + gallery.map((g) => `            <div class="gallery-item" data-lightbox="${esc(g.image_url)}" data-title="${esc(g.title)}" data-caption="${esc(g.caption)}">
                <img src="${esc(g.image_url)}" alt="${esc(g.alt || g.title || "Hand-painted home platter")}" loading="lazy">
                ${g.title || g.caption ? `<div class="gallery-overlay">
                    ${g.title ? `<h4>${esc(g.title)}</h4>` : ""}
                    ${g.caption ? `<p>${esc(g.caption)}</p>` : ""}
                </div>` : ""}
            </div>`).join("\n") + "\n        ";

  // FAQ: only facts the business has published on the site
  const priceList = products.filter((p) => p.price != null)
    .map((p) => `${p.name} ${money(p.price)}${p.price_suffix || ""}${p.sold_out ? " (currently sold out)" : ""}`).join(", ");
  const stands = addons.filter((a) => a.price != null).map((a) => `${a.name.toLowerCase()} (${money(a.price)})`).join(" or a ");
  const faq = [
    ["How do I order a custom house portrait platter?",
      "Send a clear photo of the home through the inquiry form below, choose your platter shape and size, and tell us about any special details. Eleni hand-paints the portrait and carefully packages it for delivery."],
    ["How long does it take?",
      `Each piece takes ${leadTime} to complete, plus shipping time. If you need it for a particular date, such as a holiday, closing or wedding, mention it in your inquiry.`],
    ["What kind of photo should I send?",
      "A clear photo of the home. Front views work best, but any angle can work. You can attach photos to the inquiry form or reply to our email with more."],
    ["Can you include our name or a date?",
      "Yes. Every platter is signed and dated and includes the family name, so it becomes a truly personal keepsake. Tell us the exact wording you'd like."],
    ["What sizes are available and how much do they cost?",
      `${priceList}.${stands ? ` A ${stands} can be added.` : ""} Prices are for the hand-painted platter; shipping is extra.`],
    ["Do you ship nationwide?",
      "Yes, we ship across the US with USPS Priority Mail. Use the shipping estimator in the Pricing section to see the cost to your ZIP code."],
    ["Do you offer local pickup or delivery?",
      "Yes. If you're in or near Bergen County, NJ, you can pick up your platter or have it hand-delivered instead of shipping. Just mention it in your inquiry and we'll arrange a time."],
    ["Is the platter food-safe?",
      "No. The platters are decorative only: hand wash gently with mild soap and warm water, and don't put them in the dishwasher or microwave."],
    ["What occasions is it good for?",
      "Housewarmings, new homeowners, weddings, anniversaries, realtor closing gifts, or any milestone tied to a special home."],
    ["Do you offer gift certificates?",
      "Yes. Choose \"Gift certificate\" as the platter option on the inquiry form and you'll receive a printable certificate to give. The recipient emails a photo of their home whenever they're ready, so it works for surprises and last-minute gifts."],
  ];
  out.faq = "\n" + faq.map(([q, a]) => `            <details>
                <summary>${esc(q)}</summary>
                <p>${esc(a)}</p>
            </details>`).join("\n") + "\n";

  // Structured data (schema.org) for search engines
  const galleryFor = (name) => gallery.find((g) => g.title === name)?.image_url;
  const fallbackImage = settings.hero_image_url || "/images/group-plates.jpg";
  const graph = [
    { "@type": "Organization", "@id": `${SITE}/#org`, name: "Home Painted Platters", url: `${SITE}/`,
      logo: `${SITE}/images/logo.png`, email: "order@homepaintedplatters.com",
      founder: { "@type": "Person", name: "Eleni Tadejevic" },
      sameAs: ["https://instagram.com/homepaintedplatters", "https://www.pinterest.com/homepaintedplatters/"] },
    { "@type": "WebSite", "@id": `${SITE}/#website`, url: `${SITE}/`, name: "Home Painted Platters", publisher: { "@id": `${SITE}/#org` } },
    ...products.filter((p) => p.price != null).map((p) => ({
      "@type": "Product",
      name: `Hand-painted house portrait platter – ${p.name}`,
      description: p.description || "A custom hand-painted portrait of your home on a ceramic platter.",
      image: [absUrl(galleryFor(p.name) || fallbackImage)],
      brand: { "@type": "Brand", name: "Home Painted Platters" },
      offers: { "@type": "Offer", price: Number(p.price).toFixed(2), priceCurrency: "USD", url: `${SITE}/#pricing`,
        availability: p.sold_out ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
        seller: { "@id": `${SITE}/#org` } },
    })),
    { "@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ];
  out.jsonld = `\n    <script type="application/ld+json">\n${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }, null, 2).replace(/</g, "\\u003c")}\n    </script>\n    `;
  return out;
}

// realtors.html: the same live data, in that page's layout
function buildRealtor({ products, addons, gallery, settings }) {
  const available = products.filter((p) => !p.sold_out && p.price != null);
  const fromPrice = available.length ? Math.min(...available.map((p) => Number(p.price))) : null;
  const opt = (value, label, disabled) => `<option value="${esc(value)}"${disabled ? " disabled" : ""}>${esc(label)}</option>`;
  return {
    "realtor-from": `${fromPrice != null ? `Platters from ${money(fromPrice)} · ` : ""}ships nationwide`,
    "lead-time": esc(settings.lead_time || "2-3 weeks"),
    "realtor-gallery": gallery.slice(0, 6).map((g) =>
      `<figure><img src="${esc(g.image_url)}" alt="${esc(g.alt || g.title || "Hand-painted home platter")}" loading="lazy"></figure>`).join(""),
    "realtor-prices": products.filter((p) => p.price != null).map((p) =>
      `<div class="price-row"><span>${esc(p.name)}${p.sold_out ? " <em>(sold out)</em>" : ""}</span><span class="p">${esc(money(p.price) + (p.price_suffix || ""))}</span></div>`).join("") +
      addons.filter((a) => a.price != null).map((a) =>
      `<div class="price-row"><span>${esc(a.name)}${a.sold_out ? " <em>(sold out)</em>" : ""}</span><span class="p">+${esc(money(a.price))}</span></div>`).join(""),
    "realtor-platter-options": '<option value="" disabled selected>Select a platter</option>' +
      products.map((p) => opt(p.name, `${p.name} – ${money(p.price)}${p.sold_out ? " (sold out)" : ""}`, p.sold_out)).join(""),
    "realtor-stand-options": '<option value="" disabled selected>Select a stand option</option>' +
      addons.map((a) => opt(a.name, `${a.name} (+${money(a.price)})${a.sold_out ? " (sold out)" : ""}`, a.sold_out)).join("") +
      '<option value="none">None</option>',
  };
}

function replaceMarkers(html, parts) {
  for (const [name, content] of Object.entries(parts)) {
    const re = new RegExp(`(<!-- live:${name} -->)[\\s\\S]*?(<!-- /live:${name} -->)`);
    if (!re.test(html)) throw new Error(`marker live:${name} missing in index.html`);
    html = html.replace(re, (_, a, b) => a + content + b);
  }
  return html;
}

const [products, addons, gallery, settingsRows] = await Promise.all([
  get("site_products?select=*&visible=eq.true&order=sort.asc,name.asc"),
  get("site_addons?select=*&visible=eq.true&order=sort.asc,name.asc"),
  get("site_gallery?select=*&visible=eq.true&order=sort.asc"),
  get("site_settings?select=*&id=eq.1"),
]);
if (!products.length) throw new Error("No products returned; refusing to overwrite the page.");

const data = { products, addons, gallery, settings: settingsRows[0] || {} };
const pages = [["index.html", build(data)], ["realtors.html", buildRealtor(data)]];
let changed = false;
for (const [file, parts] of pages) {
  const html = readFileSync(file, "utf8");
  const next = replaceMarkers(html, parts);
  if (next !== html) { writeFileSync(file, next); changed = true; console.log(`${file} refreshed`); }
  else console.log(`${file} already up to date`);
}
if (changed) {
  const today = new Date().toISOString().slice(0, 10);
  const sm = readFileSync("sitemap.xml", "utf8").replace(/<lastmod>[^<]*<\/lastmod>/g, `<lastmod>${today}</lastmod>`);
  writeFileSync("sitemap.xml", sm);
  console.log(`(${products.length} products, ${gallery.length} gallery photos); sitemap lastmod ${today}`);
}
