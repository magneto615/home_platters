// Builds the invoice PDF (letter size) attached to the invoice email and saved for the app.
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

const LOGO_URL = "https://www.homepaintedplatters.com/images/email-logo-v2.png";
// built-in PDF fonts only know basic characters: swap the common fancy ones
const clean = (s: string) => String(s ?? "")
  .replace(/[‘’]/g, "'").replace(/[“”″]/g, '"').replace(/[–—−]/g, "-")
  .replace(/×/g, "x").replace(/…/g, "...").replace(/[^\x20-\x7E -ÿ]/g, "");
const money = (n: number) => (n < 0 ? "-$" : "$") + Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

export type InvoicePdf = {
  number: number | string; date: string; customer: { name?: string | null; email?: string | null; address?: string | null };
  items: { label: string; amount: number }[]; subtotal: number; taxLabel?: string; taxRate?: number; tax?: number;
  total: number; amountDue: number; dueLabel: string; paid?: number; note?: string; payUrl?: string;
};

export async function invoicePdf(o: InvoicePdf): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Invoice HPP-${o.number}`); pdf.setAuthor("Home Painted Platters");
  const page = pdf.addPage([612, 792]);
  const reg = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const ink = rgb(0.17, 0.17, 0.17), muted = rgb(0.54, 0.51, 0.47), gold = rgb(0.66, 0.45, 0.16), line = rgb(0.9, 0.88, 0.85);
  const L = 56, R = 556;
  const text = (s: string, x: number, y: number, size = 10, font = reg, color = ink) => page.drawText(clean(s), { x, y, size, font, color });
  const right = (s: string, x: number, y: number, size = 10, font = reg, color = ink) => { const t = clean(s); page.drawText(t, { x: x - font.widthOfTextAtSize(t, size), y, size, font, color }); };

  // header: logo left, INVOICE right
  let y = 736;
  try {
    const png = await pdf.embedPng(new Uint8Array(await (await fetch(LOGO_URL)).arrayBuffer()));
    const w = 170, h = png.height * w / png.width; page.drawImage(png, { x: L - 6, y: y - h + 22, width: w, height: h });
  } catch { text("Home Painted Platters", L, y, 18, serif); }
  right("INVOICE", R, y, 22, serif);
  right(`No. HPP-${o.number}`, R, y - 20, 10, reg, muted);
  right(o.date, R, y - 34, 10, reg, muted);

  // from / bill to
  y = 640;
  text("FROM", L, y, 8, bold, muted); text("BILL TO", 320, y, 8, bold, muted);
  const from = ["Home Painted Platters", "Eleni Tadejevic", "order@homepaintedplatters.com", "homepaintedplatters.com"];
  const to = [o.customer.name, o.customer.email, ...(String(o.customer.address ?? "").split(/,\s*/).filter(Boolean).slice(0, 3))].filter(Boolean) as string[];
  from.forEach((s, i) => text(s, L, y - 16 - i * 14, 10, i ? reg : bold));
  to.forEach((s, i) => text(s, 320, y - 16 - i * 14, 10, i ? reg : bold));

  // items
  y = 530;
  page.drawRectangle({ x: L, y: y - 6, width: R - L, height: 22, color: rgb(0.97, 0.96, 0.95) });
  text("DESCRIPTION", L + 8, y, 8, bold, muted); right("AMOUNT", R - 8, y, 8, bold, muted);
  y -= 28;
  for (const it of o.items.slice(0, 18)) {
    text(it.label.length > 70 ? it.label.slice(0, 68) + "..." : it.label, L + 8, y, 10.5);
    right(money(it.amount), R - 8, y, 10.5, reg, it.amount < 0 ? rgb(0.12, 0.48, 0.24) : ink);
    page.drawLine({ start: { x: L, y: y - 9 }, end: { x: R, y: y - 9 }, thickness: 0.6, color: line });
    y -= 26;
  }

  // totals
  y -= 6; const TX = 360;
  const tot = (label: string, val: string, f = reg, c = ink, size = 10.5) => { text(label, TX, y, size, f, c); right(val, R - 8, y, size, f, c); y -= 20; };
  tot("Subtotal", money(o.subtotal));
  if (o.tax && o.tax > 0) tot(`${o.taxLabel || "Sales tax"} (${Number(o.taxRate)}%)`, money(o.tax));
  page.drawLine({ start: { x: TX, y: y + 12 }, end: { x: R, y: y + 12 }, thickness: 0.8, color: line });
  tot("Total", money(o.total), bold, ink, 12);
  if (o.paid && o.paid > 0) tot("Paid", "-" + money(o.paid), reg, rgb(0.12, 0.48, 0.24));
  if (Math.abs(o.amountDue - o.total) > 0.004 || (o.paid && o.paid > 0)) tot(o.dueLabel, money(o.amountDue), bold, gold, 12);

  // note + how to pay
  y -= 14;
  if (o.note) { for (const ln of wrap(o.note, 90)) { text(ln, L, y, 10, reg, muted); y -= 14; } y -= 8; }
  if (o.payUrl) {
    text("Pay securely by card, Apple Pay or Google Pay:", L, y, 10, bold); y -= 15;
    text(o.payUrl, L, y, 9, reg, gold); y -= 14;
  }

  // footer
  page.drawLine({ start: { x: L, y: 70 }, end: { x: R, y: 70 }, thickness: 0.6, color: line });
  const thanks = "Thank you for supporting a small business!";
  page.drawText(thanks, { x: (612 - serif.widthOfTextAtSize(thanks, 12)) / 2, y: 50, size: 12, font: serif, color: muted });
  return await pdf.save();
}

function wrap(s: string, n: number) {
  const out: string[] = []; let cur = "";
  for (const w of clean(s).split(/\s+/)) { if ((cur + " " + w).trim().length > n) { out.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
  if (cur) out.push(cur); return out.slice(0, 6);
}
