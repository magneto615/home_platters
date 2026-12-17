// Push notifications: turn on/off for this device, and a one-time prompt
// card on the Orders list. iPhone needs iOS 16.4+ and the app opened from
// the Home Screen.
(() => {
  "use strict";
  const A = window.HPP_ADMIN;
  if (!A) return;
  const { api, toast, esc, $ } = A;
  const cfg = window.HPP_CONFIG || {};

  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const DISMISS_KEY = "hpp-push-card-dismissed";

  const css = document.createElement("style");
  css.textContent = `
    #push-card { max-width: 720px; margin: 0 auto; padding: 0 16px; }
    .push-card { margin-top: 12px; background: var(--gold-soft); border: 1px solid #E7D7BE; border-radius: 14px; padding: 14px; }
    .push-card b { display: block; margin-bottom: 4px; }
    .push-card p { margin: 0 0 10px; font-size: 14px; color: var(--ink2); }
    .push-card .row-btns { display: flex; gap: 8px; }
    .push-card .btn { padding: 11px; flex: 1; }
    .push-card .link-btn { padding: 11px; flex: 1; width: auto; }
  `;
  document.head.appendChild(css);

  function keyBytes(b64) {
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }

  async function getSub() {
    if (!supported) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }

  async function state() {
    if (isIOS && !standalone) return "install";
    if (!supported || !cfg.vapidPublicKey) return "unsupported";
    if (Notification.permission === "denied") return "denied";
    if (Notification.permission !== "granted") return "off";
    return (await getSub()) ? "on" : "off";
  }

  async function saveSub(sub) {
    const j = sub.toJSON();
    await api.savePush({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0, 300) });
  }

  async function enable() {
    // Must be the first thing in the tap handler on iPhone
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { toast("Notifications weren't allowed"); return false; }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ||
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(cfg.vapidPublicKey) }));
      await saveSub(sub);
      toast("Notifications on");
      return true;
    } catch (e) {
      console.error(e); toast("Couldn't turn on notifications. Try again.");
      return false;
    }
  }

  async function disable() {
    try {
      const sub = await getSub();
      if (sub) { await api.deletePush(sub.endpoint).catch(() => {}); await sub.unsubscribe(); }
      toast("Notifications off");
    } catch (e) { console.error(e); toast("Couldn't turn off notifications"); }
  }

  const MESSAGES = {
    install: "To get notifications, open this page in Safari, tap Share → Add to Home Screen, then open the app from the new icon.",
    unsupported: "This phone or browser doesn't support notifications. iPhones need iOS 16.4 or newer.",
    denied: "Notifications are blocked. Turn them on in Settings → Notifications → Orders.",
  };

  // ---------- Orders list prompt ----------
  async function renderCard() {
    const box = $("push-card");
    if (!box) return;
    const onList = !location.hash || location.hash === "#/" || location.hash === "#";
    let dismissed = false;
    try { dismissed = localStorage.getItem(DISMISS_KEY) === "1"; } catch {}
    const s = await state().catch(() => "unsupported");
    if (!onList || dismissed || s === "on" || s === "unsupported" || s === "denied") { box.innerHTML = ""; return; }
    box.innerHTML = `
      <div class="push-card">
        <b>Get notified about new inquiries</b>
        <p>${s === "install" ? esc(MESSAGES.install) : "Your phone will buzz when someone sends an inquiry from the website."}</p>
        <div class="row-btns">
          ${s === "off" ? `<button class="btn" data-push-on>Turn on</button>` : ""}
          <button class="link-btn" data-push-dismiss>${s === "off" ? "Not now" : "Got it"}</button>
        </div>
      </div>`;
  }

  // ---------- Website tab setting ----------
  async function fillRow(el) {
    if (!el) return;
    const s = await state().catch(() => "unsupported");
    const sub = { on: "On. You'll be notified of new inquiries", off: "Off", install: MESSAGES.install, unsupported: MESSAGES.unsupported, denied: MESSAGES.denied }[s];
    el.innerHTML = `
      <div class="srow-main" style="cursor:default">
        <div class="srow-name">Notifications on this phone</div>
        <div class="srow-sub">${esc(sub)}</div>
      </div>
      ${s === "on" || s === "off" ? `<label class="switch green"><input type="checkbox" data-push-toggle ${s === "on" ? "checked" : ""}><span class="track"></span></label>` : ""}`;
    if (s === "on") getSub().then((x) => x && saveSub(x)).catch(() => {}); // keep the server copy fresh
  }

  document.addEventListener("click", async (e) => {
    if (e.target.closest("[data-push-on]")) {
      if (await enable()) { try { localStorage.setItem(DISMISS_KEY, "1"); } catch {} }
      renderCard();
    } else if (e.target.closest("[data-push-dismiss]")) {
      try { localStorage.setItem(DISMISS_KEY, "1"); } catch {}
      renderCard();
    }
  });
  document.addEventListener("change", async (e) => {
    const t = e.target.closest("[data-push-toggle]");
    if (!t) return;
    t.disabled = true;
    if (t.checked) { if (!(await enable())) t.checked = false; } else await disable();
    t.disabled = false;
    fillRow($("push-setting"));
  });

  window.addEventListener("hashchange", renderCard);
  // show the card once the app (not the login screen) is visible
  const app = $("app");
  new MutationObserver(() => { if (!app.classList.contains("hidden")) renderCard(); }).observe(app, { attributes: true, attributeFilter: ["class"] });
  if (!app.classList.contains("hidden")) renderCard();

  window.HPP_PUSH = { fillRow, enable, disable, state };
  // the Settings menu can be drawn before this file loads (wide screens): fill its row now
  { const ps = $("push-setting"); if (ps && !ps.firstChild) fillRow(ps); }
})();
