// Stats tab: website visitors, where they came from, what they looked at, inquiries,
// plus a tracked-link maker for ads, Instagram bio, flyers, etc.
// Data: site_events (js/stats.js on the website) + inquiries.
(() => {
  "use strict";
  const A = window.HPP_ADMIN;
  if (!A) return;
  const { api, esc, toast, $ } = A;
  const SITE = "https://www.homepaintedplatters.com/";
  const BAR = "#A8742A";           // single-series mark color (validated: chroma, lightness, 3:1 contrast on white)
  let range = 30;
  try { range = Number(localStorage.getItem("hpp-stats-range")) || 30; } catch {}
  let cache = { key: "", events: null };

  const css = document.createElement("style");
  css.textContent = `
    .st-wrap { padding-top: 6px; }
    .st-range { display: inline-flex; background: var(--beige); border-radius: 10px; padding: 3px; margin: 6px 0 4px; }
    .st-range button { border: 0; background: none; padding: 7px 14px; border-radius: 8px; font-size: 13px; font-weight: 600; color: var(--muted); cursor: pointer; }
    .st-range button[aria-pressed="true"] { background: #fff; color: var(--ink); box-shadow: 0 1px 3px rgba(0,0,0,.12); }
    .st-tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 12px 0; }
    .st-tile { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 12px; }
    .st-tile .n { font-family: "Cormorant Garamond", Georgia, serif; font-size: 32px; font-weight: 600; line-height: 1.1; color: var(--ink); }
    .st-tile .l { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; font-weight: 600; }
    .st-card { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 14px; margin: 10px 0 16px; }
    .st-card h3 { font-family: Montserrat, sans-serif; font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); margin: 0 0 10px; }
    .st-tip { font-size: 13px; color: var(--ink2); min-height: 20px; margin-bottom: 6px; }
    .st-cols { display: flex; align-items: flex-end; gap: 2px; height: 130px; border-bottom: 1px solid var(--line); position: relative; }
    .st-col { flex: 1; height: 100%; display: flex; align-items: flex-end; cursor: pointer; min-width: 2px; }
    .st-col span { display: block; width: 100%; background: ${BAR}; border-radius: 4px 4px 0 0; min-height: 0; }
    .st-col[aria-selected="true"] span, .st-col:hover span { opacity: .75; }
    .st-col:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }
    .st-axis { display: flex; justify-content: space-between; font-size: 11px; color: var(--muted); margin-top: 4px; }
    .st-max { position: absolute; top: -2px; left: 0; font-size: 11px; color: var(--muted); }
    .st-row { display: grid; grid-template-columns: 104px 1fr 78px; gap: 10px; align-items: center; padding: 6px 0; font-size: 14px; }
    .st-row .bar { height: 12px; background: #F1EDE7; border-radius: 0 4px 4px 0; overflow: hidden; }
    .st-row .bar span { display: block; height: 100%; background: ${BAR}; border-radius: 0 4px 4px 0; }
    .st-row .v { font-variant-numeric: tabular-nums; color: var(--ink2); font-size: 13px; white-space: nowrap; text-align: right; }
    .st-row .k { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .st-note { font-size: 12px; color: var(--muted); margin: 4px 2px 0; line-height: 1.5; }
    .st-empty { color: var(--muted); font-size: 14px; padding: 6px 0; }
    .st-link { display: block; word-break: break-all; font-size: 13px; background: var(--cream); border: 1px solid var(--line); border-radius: 10px; padding: 10px; margin: 8px 0; }
    .st-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .st-table th { text-align: left; color: var(--muted); font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; padding: 6px 4px; border-bottom: 1px solid var(--line); }
    .st-table td { padding: 7px 4px; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; }
    .st-table td:not(:first-child), .st-table th:not(:first-child) { text-align: right; }
  `;
  document.head.appendChild(css);

  const SOURCE_NAMES = { instagram: "Instagram", facebook: "Facebook", pinterest: "Pinterest", google: "Google", bing: "Bing",
    duckduckgo: "DuckDuckGo", yahoo: "Yahoo", etsy: "Etsy", tiktok: "TikTok", x: "X / Twitter", direct: "Direct",
    flyer: "Flyer / QR code", realtor: "Realtor partner", email: "Email" };
  const sourceName = (s) => SOURCE_NAMES[s] || s || "Unknown";
  const MEDIUM_NAMES = { ad: "ad", bio: "bio link", social: "", search: "", none: "", referral: "", pin: "pin", print: "print", partner: "partner" };
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const dayKey = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
  const fmtDay = (k) => new Date(k + "T12:00:00").toLocaleDateString([], { month: "short", day: "numeric" });

  function summarize(events, rows, days) {
    const since = new Date(Date.now() - days * 864e5);
    const visits = new Map();   // visit_id -> {source, medium, campaign, device, day, sections:Set, form, inquiry}
    for (const e of events) {
      let v = visits.get(e.visit_id);
      if (!v) { v = { source: e.source || "direct", medium: e.medium || "", campaign: e.campaign || "", device: e.device, day: dayKey(e.created_at), sections: new Set(), form: false, inquiry: false }; visits.set(e.visit_id, v); }
      if (e.type === "section") v.sections.add(e.detail);
      if (e.type === "form_start") v.form = true;
      if (e.type === "inquiry") v.inquiry = true;
    }
    const list = [...visits.values()];
    const perDay = new Map();
    for (let t = since.getTime(); t <= Date.now(); t += 864e5) perDay.set(dayKey(t), 0);
    for (const v of list) if (perDay.has(v.day)) perDay.set(v.day, perDay.get(v.day) + 1);
    const bySource = new Map();
    for (const v of list) {
      const key = v.source + (v.medium === "ad" || v.medium === "bio" ? "|" + v.medium : "");
      const s = bySource.get(key) || { source: v.source, medium: v.medium, visits: 0, inquiries: 0 };
      s.visits++; if (v.inquiry) s.inquiries++; bySource.set(key, s);
    }
    const campaigns = new Map();
    for (const v of list) if (v.campaign) {
      const c = campaigns.get(v.campaign) || { name: v.campaign, source: v.source, visits: 0, inquiries: 0 };
      c.visits++; if (v.inquiry) c.inquiries++; campaigns.set(v.campaign, c);
    }
    const inquiries = rows.filter((r) => r.source === "website" && new Date(r.created_at) >= since && !(r.raw && r.raw.imported) && !/possible spam/i.test(r.notes || "")).length;
    return {
      visitors: list.length, inquiries,
      perDay: [...perDay.entries()],
      sources: [...bySource.values()].sort((a, b) => b.visits - a.visits),
      campaigns: [...campaigns.values()].sort((a, b) => b.visits - a.visits),
      seen: ["gallery", "pricing", "faq", "contact"].map((s) => [s, list.filter((v) => v.sections.has(s)).length]),
      formStarts: list.filter((v) => v.form).length,
      tracked: list.filter((v) => v.inquiry).length,
      mobile: list.filter((v) => v.device === "mobile").length,
    };
  }

  function bars(rowsHtml) { return rowsHtml.length ? rowsHtml.join("") : `<div class="st-empty">No visits yet in this period.</div>`; }

  function linkBuilder() {
    return `
      <div class="st-card">
        <h3>Make a tracked link</h3>
        <p class="st-note" style="margin:0 0 10px">Use these links in ads, your Instagram bio, flyers or emails. Visits and inquiries from each one show up above under its name.</p>
        <label class="field"><span>Where will you use it?</span>
          <select class="input" id="tl-where">
            <option value="instagram|ad">Instagram ad</option><option value="facebook|ad">Facebook ad</option>
            <option value="pinterest|ad">Pinterest ad</option><option value="google|ad">Google ad</option>
            <option value="instagram|bio">Instagram bio</option><option value="pinterest|pin">Pinterest pin</option>
            <option value="flyer|print">Flyer / QR code</option><option value="realtor|partner">Realtor partner</option>
            <option value="email|email">Email / newsletter</option>
          </select></label>
        <label class="field"><span>Name it (e.g. spring-test, sarah-realtor)</span><input class="input" id="tl-name" placeholder="spring-test" autocomplete="off"></label>
        <code class="st-link" id="tl-out"></code>
        <button type="button" class="btn-lite" id="tl-copy">Copy link</button>
      </div>`;
  }
  function updateLink() {
    const [source, medium] = ($("tl-where")?.value || "instagram|ad").split("|");
    const name = ($("tl-name")?.value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    const p = new URLSearchParams({ utm_source: source, utm_medium: medium });
    if (name) p.set("utm_campaign", name);
    const out = $("tl-out"); if (out) out.textContent = SITE + "?" + p.toString();
  }

  async function render() {
    const view = $("view");
    view.innerHTML = `<div class="empty"><div>Loading stats…</div></div>`;
    const since = new Date(Date.now() - range * 864e5); since.setHours(0, 0, 0, 0);
    let events;
    try {
      const key = range + ":" + Math.floor(Date.now() / 60000);
      events = cache.key === key ? cache.events : await api.siteEvents(since.toISOString());
      cache = { key, events };
    } catch (e) { view.innerHTML = `<div class="empty"><h2>Couldn't load stats</h2><div>${esc(e.message || "")}</div></div>`; return; }
    if (location.hash !== "#/stats") return;
    const s = summarize(events, A.rows() || [], range);
    const maxDay = Math.max(1, ...s.perDay.map(([, n]) => n));
    const maxSrc = Math.max(1, ...s.sources.map((x) => x.visits));
    const steps = [["Saw gallery", s.seen[0][1]], ["Saw prices", s.seen[1][1]], ["Saw FAQ", s.seen[2][1]], ["Reached form", s.seen[3][1]], ["Started form", s.formStarts], ["Sent inquiry", s.tracked]];

    view.innerHTML = `
      <div class="st-wrap">
        <div class="st-range" role="group" aria-label="Time period">
          ${[7, 30, 90].map((d) => `<button type="button" data-range="${d}" aria-pressed="${d === range}">${d} days</button>`).join("")}
        </div>

        <div class="st-tiles">
          <div class="st-tile"><div class="n">${s.visitors}</div><div class="l">Visitors</div></div>
          <div class="st-tile"><div class="n">${s.inquiries}</div><div class="l">Inquiries</div></div>
          <div class="st-tile"><div class="n">${s.visitors ? pct(s.inquiries, s.visitors) + "%" : "–"}</div><div class="l">Inquiry rate</div></div>
        </div>

        <div class="st-card">
          <h3>Visitors per day</h3>
          <div class="st-tip" id="st-tip" aria-live="polite">Tap a day to see its number.</div>
          <div class="st-cols" role="list">
            <span class="st-max">${maxDay}</span>
            ${s.perDay.map(([k, n]) => `<div class="st-col" role="listitem" tabindex="0" data-tip="${esc(fmtDay(k))}: ${n} visitor${n === 1 ? "" : "s"}" aria-label="${esc(fmtDay(k))}: ${n} visitors"><span style="height:${(n / maxDay) * 100}%"></span></div>`).join("")}
          </div>
          <div class="st-axis"><span>${esc(fmtDay(s.perDay[0]?.[0] || dayKey(Date.now())))}</span><span>Today</span></div>
        </div>

        <div class="st-card">
          <h3>Where visitors came from</h3>
          ${bars(s.sources.map((x) => `
            <div class="st-row"><span class="k">${esc(sourceName(x.source))}${x.medium === "ad" ? " ad" : x.medium === "bio" ? " bio" : ""}</span>
              <span class="bar"><span style="width:${(x.visits / maxSrc) * 100}%"></span></span>
              <span class="v">${x.visits}${x.inquiries ? ` · ${x.inquiries} inq.` : ""}</span></div>`))}
          <p class="st-note">"Direct" means people who typed the address, used a bookmark, or tapped a link in a text message or some email apps. "inq." = inquiries sent.</p>
        </div>

        <div class="st-card">
          <h3>What visitors did</h3>
          ${s.visitors ? steps.map(([label, n]) => `
            <div class="st-row"><span class="k">${esc(label)}</span>
              <span class="bar"><span style="width:${pct(n, s.visitors)}%"></span></span>
              <span class="v">${pct(n, s.visitors)}% · ${n}</span></div>`).join("") : `<div class="st-empty">No visits yet in this period.</div>`}
          <p class="st-note">${s.visitors ? `${pct(s.mobile, s.visitors)}% on a phone, ${100 - pct(s.mobile, s.visitors)}% on a computer.` : ""}</p>
        </div>

        ${s.campaigns.length ? `<div class="st-card"><h3>Tracked links</h3>
          <table class="st-table"><thead><tr><th>Link</th><th>Visitors</th><th>Inquiries</th></tr></thead><tbody>
          ${s.campaigns.map((c) => `<tr><td>${esc(c.name)} <span style="color:var(--muted)">(${esc(sourceName(c.source))})</span></td><td>${c.visits}</td><td>${c.inquiries}</td></tr>`).join("")}
          </tbody></table></div>` : ""}

        ${linkBuilder()}
        <p class="st-note">No cookies or personal data are collected. Visits from phones and computers where the Orders app is used aren't counted. Stats began Nov 28, 2026.</p>
      </div>`;
    updateLink();
    (window.HPP_SCROLL_TOP || (() => window.scrollTo(0, 0)))();
  }

  $("view").addEventListener("click", async (e) => {
    if (location.hash !== "#/stats") return;
    const r = e.target.closest("[data-range]");
    if (r) { range = Number(r.dataset.range); try { localStorage.setItem("hpp-stats-range", String(range)); } catch {} render(); return; }
    const col = e.target.closest(".st-col");
    if (col) {
      document.querySelectorAll(".st-col[aria-selected]").forEach((c) => c.removeAttribute("aria-selected"));
      col.setAttribute("aria-selected", "true"); $("st-tip").textContent = col.dataset.tip; return;
    }
    if (e.target.closest("#tl-copy")) {
      const text = $("tl-out").textContent;
      try { await navigator.clipboard.writeText(text); toast("Link copied"); }
      catch { const r2 = document.createRange(); r2.selectNodeContents($("tl-out")); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r2); toast("Link selected: tap Copy"); }
    }
  });
  $("view").addEventListener("mouseover", (e) => { if (location.hash !== "#/stats") return; const col = e.target.closest(".st-col"); if (col) $("st-tip").textContent = col.dataset.tip; });
  $("view").addEventListener("focusin", (e) => { const col = e.target.closest?.(".st-col"); if (col && $("st-tip")) $("st-tip").textContent = col.dataset.tip; });
  $("view").addEventListener("input", (e) => { if (e.target.id === "tl-name") updateLink(); });
  $("view").addEventListener("change", (e) => { if (e.target.id === "tl-where") updateLink(); });

  window.HPP_STATS_VIEW = { render };
  if (location.hash === "#/stats") A.rerender();
})();
