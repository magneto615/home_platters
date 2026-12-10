// Branded HTML version of the automatic "inquiry received" email.
// The wording comes from the app (Email & auto-reply); this only wraps it in the design.
// Email-safe HTML: tables, inline styles, no web fonts or scripts. Has a light and a dark
// version; mail apps that support dark mode (Apple Mail / iPhone Mail, Outlook) switch automatically.

const SITE = "https://www.homepaintedplatters.com";

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Plain message -> paragraphs (blank lines) and line breaks; the site address becomes a link.
function messageToHtml(text) {
  return String(text).replace(/\r\n/g, "\n").trim().split(/\n{2,}/).map((para) => {
    const html = escapeHtml(para).split("\n").join("<br>")
      .replace(/(?:https?:\/\/)?(?:www\.)?homepaintedplatters\.com\b/gi,
        `<a href="${SITE}" class="hpp-link" style="color:#8C6A3E;text-decoration:underline;">homepaintedplatters.com</a>`);
    return `<p style="margin:0 0 18px;">${html}</p>`;
  }).join("");
}

const DARK_CSS = `
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  @media (prefers-color-scheme: dark) {
    .hpp-bg   { background:#1A1917 !important; }
    .hpp-card { background:#24221F !important; border-color:#3A3631 !important; }
    .hpp-text { color:#E8E3DD !important; }
    .hpp-muted, .hpp-muted a { color:#A9A097 !important; }
    .hpp-link { color:#D9B77E !important; }
    .hpp-rule { background:#C9A56D !important; }
    .hpp-btn  { background:#C9A56D !important; }
    .hpp-btn a { color:#1A1917 !important; }
    .hpp-logo-light { display:none !important; max-height:0 !important; overflow:hidden !important; }
    .hpp-logo-dark  { display:block !important; max-height:none !important; overflow:visible !important; }
  }
  /* Outlook apps' dark mode */
  [data-ogsc] .hpp-text { color:#E8E3DD !important; }
  [data-ogsc] .hpp-muted { color:#A9A097 !important; }
  [data-ogsc] .hpp-link { color:#D9B77E !important; }
  [data-ogsb] .hpp-bg { background:#1A1917 !important; }
  [data-ogsb] .hpp-card { background:#24221F !important; }
  [data-ogsb] .hpp-btn { background:#C9A56D !important; }
`;

// Invoice email: message, itemized table, amount due and a "Pay by card" button (Stripe).
export function invoiceHtml(o) {
  const m = (n) => "$" + Number(n).toFixed(2);
  const row = (l, r, style = "") => `<tr><td class="hpp-text" style="padding:9px 0;border-bottom:1px solid #EFEBE6;font-size:15px;color:#3C3C3C;${style}">${escapeHtml(l)}</td>
    <td class="hpp-text" align="right" style="padding:9px 0;border-bottom:1px solid #EFEBE6;font-size:15px;color:#3C3C3C;white-space:nowrap;${style}">${r}</td></tr>`;
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-family:Helvetica,Arial,sans-serif;margin:6px 0 4px;">
      ${o.items.map((i) => row(i.label, m(i.amount))).join("")}
      ${o.tax ? row("Subtotal", m(o.subtotal)) + row(`${o.taxLabel || "Sales tax"} (${o.taxRate}%)`, m(o.tax)) : ""}
      ${row("Total", m(o.total), "font-weight:bold;")}
      ${o.amount_due !== o.total ? row(o.dueLabel, m(o.amount_due), "font-weight:bold;color:#8C6A3E;border-bottom:0;") : ""}
    </table>`;
  const body = `${messageToHtml(o.message)}
    <div style="text-align:center;font-family:Georgia,'Times New Roman',serif;font-size:22px;margin:8px 0 2px;">Invoice</div>
    <div class="hpp-muted" style="text-align:center;font-size:12px;color:#8A8178;margin-bottom:10px;">No. HPP-${o.number} · ${escapeHtml(o.date)}</div>
    ${table}
    ${o.note ? `<p class="hpp-muted" style="margin:12px 0 0;font-size:13px;color:#8A8178;">${escapeHtml(o.note)}</p>` : ""}`;
  return autoReplyHtml("", o.subject, { label: `Pay ${m(o.amount_due)} by card`, href: o.payUrl }, `Invoice HPP-${o.number}: ${m(o.amount_due)} due`)
    .replace('<p style="margin:0 0 18px;"></p>', body);
}

// button: the gold button under the message; preheader: the preview line mail apps show
export function autoReplyHtml(text, subject, button = { label: "See our work", href: `${SITE}/#gallery` },
  preheader = "Thank you for reaching out to Home Painted Platters.") {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject || "Home Painted Platters")}</title>
<style>${DARK_CSS}</style>
</head>
<body class="hpp-bg" style="margin:0;padding:0;background:#F8F6F3;">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(preheader)}</div>
<table role="presentation" class="hpp-bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8F6F3;">
  <tr><td align="center" style="padding:28px 14px;">
    <table role="presentation" class="hpp-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#FFFFFF;border:1px solid #E8E3DD;border-radius:6px;">
      <tr><td align="center" style="padding:34px 28px 10px;">
        <a href="${SITE}">
          <img class="hpp-logo-light" src="${SITE}/images/email-logo-v2.png" width="230" alt="Home Painted Platters" style="display:block;width:230px;max-width:70%;height:auto;border:0;">
          <!--[if !mso]><!-->
          <img class="hpp-logo-dark" src="${SITE}/images/email-logo-dark-v2.png" width="230" alt="Home Painted Platters" style="display:none;max-height:0;overflow:hidden;width:230px;max-width:70%;height:auto;border:0;">
          <!--<![endif]-->
        </a>
      </td></tr>
      <tr><td align="center" style="padding:6px 0 4px;">
        <div class="hpp-rule" style="width:60px;height:1px;background:#C9A56D;line-height:1px;font-size:1px;">&nbsp;</div>
      </td></tr>
      <tr><td class="hpp-text" style="padding:22px 36px 6px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:1.65;color:#3C3C3C;">
        ${messageToHtml(text)}
      </td></tr>
      <tr><td align="center" style="padding:4px 36px 34px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td class="hpp-btn" style="background:#C9A56D;border-radius:2px;">
            <a href="${escapeHtml(button.href)}" style="display:inline-block;padding:13px 28px;font-family:Helvetica,Arial,sans-serif;font-size:13px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#1A1917;text-decoration:none;">${escapeHtml(button.label)}</a>
          </td>
        </tr></table>
      </td></tr>
    </table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
      <tr><td align="center" class="hpp-muted" style="padding:18px 20px 6px;font-family:Georgia,'Times New Roman',serif;font-size:15px;font-style:italic;color:#8A8178;">
        Hand-painted portraits of the homes you love
      </td></tr>
      <tr><td align="center" class="hpp-muted" style="padding:4px 20px 0;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#8A8178;">
        <a href="${SITE}" style="color:#8A8178;text-decoration:none;">homepaintedplatters.com</a>
        &nbsp;·&nbsp;
        <a href="https://instagram.com/homepaintedplatters" style="color:#8A8178;text-decoration:none;">@homepaintedplatters</a>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}
