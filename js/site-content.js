// Loads editable content (products, add-ons, gallery, settings) from the
// database and updates the page. If anything fails, the content already in
// the HTML stays as-is, so the site never breaks.
(function () {
  "use strict";

  var SUPABASE_URL = "https://hjqsqwgjycryprpvxedo.supabase.co";
  var ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhqcXNxd2dqeWNyeXBycHZ4ZWRvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MjQxMjQsImV4cCI6MjExMTQwMDEyNH0.TQHrfbBxh19S0CsxZp76aR8LpHp-vx6CSXSUu7ZMxCg";

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) {
    if (n == null || n === "") return "";
    n = Number(n);
    return "$" + (n % 1 ? n.toFixed(2) : String(n));
  }
  function safeImg(u) {
    return /^https:\/\//i.test(u || "") || /^\/[\w\-./]+$/.test(u || "") ? u : null;
  }

  function get(path) {
    var ctrl = "AbortController" in window ? new AbortController() : null;
    var timer = ctrl && setTimeout(function () { ctrl.abort(); }, 5000);
    return fetch(SUPABASE_URL + "/rest/v1/" + path, {
      headers: { apikey: ANON_KEY, Authorization: "Bearer " + ANON_KEY },
      signal: ctrl ? ctrl.signal : undefined,
    }).then(function (r) {
      if (timer) clearTimeout(timer);
      if (!r.ok) throw new Error(r.status);
      return r.json();
    });
  }

  var CARD = "background: white; padding: 2rem; border-radius: 2px; border: 1px solid rgba(184, 175, 165, 0.2);";
  var H3 = "font-family: 'Cormorant Garamond', serif; font-size: 2rem; margin-bottom: 1rem; color: var(--soft-black);";

  function renderProducts(products) {
    var grid = $("pricingGrid");
    var cards = products.filter(function (p) { return p.show_card !== false; });
    if (grid && products.length) {
      grid.style.display = cards.length ? "" : "none";
      grid.classList.add("cards");          // up to 3 per row, last row centered
      grid.style.gridTemplateColumns = "";
      grid.innerHTML = cards.map(function (p) {
        return '<div class="pricing-details' + (p.sold_out ? " is-sold-out" : "") + '" style="' + CARD + '">' +
          (p.sold_out ? '<div class="sold-out-badge">Sold out</div>' : "") +
          '<h3 style="' + H3 + '">' + esc(p.name) + "</h3>" +
          '<div class="price-range" style="font-size: 2.5rem; margin: 1rem 0;">' + esc(money(p.price) + (p.price_suffix || "")) + "</div>" +
          (p.tagline ? '<p style="color: var(--accent-gold); font-size: 0.85rem; letter-spacing: 1px; text-transform: uppercase; margin-bottom: 0.75rem;">' + esc(p.tagline) + "</p>" : "") +
          (p.description ? '<p style="color: var(--charcoal); margin-bottom: 1.5rem;">' + esc(p.description) + "</p>" : "") +
          "</div>";
      }).join("");
    }

    // Order form: one choice per shape/size option
    var sel = $("platterOption");
    if (sel && products.length) {
      var html = '<option value="" disabled selected>Select a platter size</option>';
      products.forEach(function (p) {
        var opts = p.options && p.options.length ? p.options : [p.name];
        opts.forEach(function (o) {
          html += '<option value="' + esc(o) + '"' + (p.sold_out ? " disabled" : "") + ">" +
            esc(o) + (p.sold_out ? " (sold out)" : "") + "</option>";
        });
      });
      html += '<option value="Gift certificate">Gift certificate</option>';
      var keep = sel.value;
      sel.innerHTML = html;
      if (keep === "Gift certificate") sel.value = keep;
    }

    // Shipping estimator
    var ship = $("platterSize");
    if (ship && products.length) {
      ship.innerHTML = products.map(function (p) {
        return '<option value="' + esc(p.shipping_size || "15") + '">' + esc(p.name) + "</option>";
      }).join("");
    }

    // "Plates start at" uses the lowest available price
    var prices = products.filter(function (p) { return !p.sold_out && p.price != null; })
      .map(function (p) { return Number(p.price); });
    if ($("heroPrice") && prices.length) {
      $("heroPrice").textContent = "PLATES START AT " + money(Math.min.apply(null, prices));
    }
  }

  function renderAddons(addons) {
    var grid = $("addonsGrid");
    if (grid) {
      var section = grid.parentElement;
      if (!addons.length) { section.style.display = "none"; }
      else {
        section.style.display = "";
        grid.style.gridTemplateColumns = "repeat(" + Math.min(addons.length, 3) + ", 1fr)";
        grid.innerHTML = addons.map(function (a) {
          return '<div style="text-align: center; padding: 1.5rem; background: var(--cream); border-radius: 2px;' + (a.sold_out ? " opacity: 0.6;" : "") + '">' +
            '<p style="font-size: 1.5rem; color: var(--accent-gold); margin-bottom: 0.5rem; font-weight: 600;">' + esc(money(a.price)) + "</p>" +
            '<p style="color: var(--charcoal);">' + esc(a.name) + (a.sold_out ? " <em>(sold out)</em>" : "") + "</p></div>";
        }).join("");
      }
    }
    var sel = $("standOption");
    if (sel) {
      var html = '<option value="" disabled selected>Select a stand option</option>';
      addons.forEach(function (a) {
        html += '<option value="' + esc(a.name) + '"' + (a.sold_out ? " disabled" : "") + ">" +
          esc(a.name) + (a.price != null ? " (+" + esc(money(a.price)) + ")" : "") + (a.sold_out ? " (sold out)" : "") + "</option>";
      });
      html += '<option value="none">None</option>';
      sel.innerHTML = html;
    }
  }

  function renderGallery(items) {
    var grid = $("galleryGrid");
    if (!grid || !items.length) return;
    grid.innerHTML = "";
    items.forEach(function (g) {
      var src = safeImg(g.image_url);
      if (!src) return;
      var item = document.createElement("div");
      item.className = "gallery-item";
      item.innerHTML = '<img src="' + esc(src) + '" alt="' + esc(g.alt || g.title || "Hand-painted home platter") + '" loading="lazy">' +
        ((g.title || g.caption) ? '<div class="gallery-overlay">' +
          (g.title ? "<h4>" + esc(g.title) + "</h4>" : "") +
          (g.caption ? "<p>" + esc(g.caption) + "</p>" : "") + "</div>" : "");
      item.addEventListener("click", function () {
        if (typeof window.openLightbox === "function") window.openLightbox(src, g.alt || g.title || "", g.title || "", g.caption || "");
      });
      grid.appendChild(item);
    });
  }

  function renderSettings(s) {
    if (!s) return;
    var banner = $("siteBanner");
    if (banner) {
      if (s.banner_text) { banner.textContent = s.banner_text; banner.hidden = false; }
      else banner.hidden = true;
      // the banner sits above the menu bar: push the menu and page down by its height
      var fitBanner = function () {
        var h = banner.hidden ? 0 : banner.offsetHeight;
        document.documentElement.style.setProperty("--banner-h", h + "px");
        var nav = document.querySelector("nav");
        if (nav) document.documentElement.style.setProperty("--menu-top", nav.offsetHeight + "px");
      };
      fitBanner(); window.addEventListener("resize", fitBanner);
    }
    if (s.lead_time && $("leadTime")) $("leadTime").textContent = s.lead_time;
    var hero = safeImg(s.hero_image_url);
    if (hero && $("heroImage")) $("heroImage").src = hero;
  }

  var visible = "visible=eq.true&order=sort.asc,name.asc";
  Promise.allSettled([
    get("site_products?select=name,price,price_suffix,tagline,description,options,shipping_size,sold_out,show_card&" + visible),
    get("site_addons?select=name,price,sold_out&" + visible),
    get("site_gallery?select=image_url,title,caption,alt&visible=eq.true&order=sort.asc"),
    get("site_settings?select=banner_text,lead_time,hero_image_url&id=eq.1"),
  ]).then(function (r) {
    function ok(i) { return r[i].status === "fulfilled" ? r[i].value : null; }
    try { if (ok(0)) renderProducts(ok(0)); } catch (e) { console.error(e); }
    try { if (ok(1)) renderAddons(ok(1)); } catch (e) { console.error(e); }
    try { if (ok(2)) renderGallery(ok(2)); } catch (e) { console.error(e); }
    try { if (ok(3)) renderSettings(ok(3)[0]); } catch (e) { console.error(e); }
  });
})();
