// Privacy-friendly visitor stats for the Orders app's Stats tab.
// No cookies, no IP addresses, nothing personal: a random id for this visit (kept only
// in this browser tab), where the visitor came from, which sections they saw, and
// phone vs computer. Visits from devices where the Orders app is used aren't counted.
(function () {
  "use strict";
  var SUPABASE_URL = "https://hjqsqwgjycryprpvxedo.supabase.co";
  var KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhqcXNxd2dqeWNyeXBycHZ4ZWRvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MjQxMjQsImV4cCI6MjExMTQwMDEyNH0.TQHrfbBxh19S0CsxZp76aR8LpHp-vx6CSXSUu7ZMxCg";

  var off = false;
  try { off = localStorage.getItem("hpp-no-stats") === "1"; } catch (e) {}
  if (/[?&]preview=/.test(location.search)) off = true;                       // the app's own preview
  if (navigator.webdriver || /bot|crawl|spider|slurp|lighthouse|headless|preview/i.test(navigator.userAgent)) off = true;

  function load() { try { return JSON.parse(sessionStorage.getItem("hpp-visit") || "null"); } catch (e) { return null; } }
  function save(v) { try { sessionStorage.setItem("hpp-visit", JSON.stringify(v)); } catch (e) {} }

  var v = load();
  if (!v) {
    var q = new URLSearchParams(location.search), ref = "";
    try { ref = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : ""; } catch (e) {}
    if (/homepaintedplatters\.com$/.test(ref)) ref = "";
    var src = (q.get("utm_source") || "").toLowerCase(), med = (q.get("utm_medium") || "").toLowerCase(), camp = q.get("utm_campaign") || "";
    if (!src) {
      var known = [
        [/instagram/, "instagram", "social"], [/facebook|^fb\.|\.fb\./, "facebook", "social"],
        [/pinterest|^pin\.it/, "pinterest", "social"], [/tiktok/, "tiktok", "social"],
        [/^t\.co$|twitter|^x\.com/, "x", "social"], [/google\./, "google", "search"],
        [/bing\./, "bing", "search"], [/duckduckgo/, "duckduckgo", "search"], [/yahoo\./, "yahoo", "search"],
        [/etsy/, "etsy", "referral"]];
      src = "direct"; med = "none";
      if (ref) {
        src = ref; med = "referral";
        for (var i = 0; i < known.length; i++) if (known[i][0].test(ref)) { src = known[i][1]; med = known[i][2]; break; }
      } else if (/Instagram/.test(navigator.userAgent)) { src = "instagram"; med = "social"; }   // Instagram's in-app browser hides the referrer
      else if (/FBAN|FBAV/.test(navigator.userAgent)) { src = "facebook"; med = "social"; }
    }
    v = {
      id: (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/-/g, "").slice(0, 32),
      source: src.slice(0, 40), medium: (med || "").slice(0, 40), campaign: camp.slice(0, 60), referrer: ref.slice(0, 120), sent: {}
    };
    save(v);
  }

  var device = window.matchMedia("(max-width: 768px)").matches ? "mobile" : "desktop";

  function send(type, detail) {
    if (off) return;
    var key = type + ":" + (detail || "");
    if (v.sent[key]) return;            // each event at most once per visit
    v.sent[key] = 1; save(v);
    try {
      fetch(SUPABASE_URL + "/rest/v1/site_events", {
        method: "POST", keepalive: true,
        headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ visit_id: v.id, type: type, detail: detail || null, source: v.source, medium: v.medium || null,
          campaign: v.campaign || null, referrer: v.referrer || null, device: device })
      }).catch(function () {});
    } catch (e) {}
  }

  send("view");

  // which sections people actually scroll to
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { send("section", en.target.id); io.unobserve(en.target); } });
    }, { threshold: 0, rootMargin: "-35% 0px -35% 0px" });   // counts once a section reaches the middle of the screen (works for tall sections too)
    ["gallery", "pricing", "faq", "contact"].forEach(function (id) { var el = document.getElementById(id); if (el) io.observe(el); });
  }

  var form = document.querySelector('form[name="contact"]');
  if (form) form.addEventListener("focusin", function () { send("form_start"); });

  window.HPP_STATS = {
    inquiry: function () { send("inquiry"); },
    cameFrom: function () { return [v.source, v.medium !== "none" ? v.medium : "", v.campaign].filter(Boolean).join(" · "); }
  };
})();
