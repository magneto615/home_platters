// Print button on sketch tiles in an order's Photos album (demo mode).
// Run with `python3 -m http.server 8766` going in the repo root. Optional arg: screenshot folder.
const { chromium, devices } = require('playwright');
const shots = process.argv[2];
(async () => {
  const b = await chromium.launch(); const fails = [];
  const check = (ok, msg) => { if (!ok) fails.push(msg); };
  const sizes = [['iphone', devices['iPhone 13']], ['1280', { viewport: { width: 1280, height: 860 } }], ['1440', { viewport: { width: 1440, height: 900 } }]];
  for (const [name, dev] of sizes) {
    const ctx = await b.newContext({ ...dev, serviceWorkers: 'block' }); const p = await ctx.newPage();
    p.on('pageerror', (e) => fails.push(`${name}: ${e.message}`));
    p.on('dialog', (d) => d.dismiss());
    await p.route('**/admin/config.js', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    await p.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await p.goto('http://localhost:8766/admin/#/o/d3'); await p.waitForTimeout(1200);
    const tiles = await p.$$eval('.photos .ph', (els) => els.map((el) => ({ path: el.dataset.photo || '', print: !!el.querySelector('[data-printphoto]'), src: el.querySelector('img').getAttribute('src') || '' })));
    const sketch = tiles.filter((t) => t.path.includes('/sketch-')), other = tiles.filter((t) => !t.path.includes('/sketch-'));
    check(sketch.length === 1 && sketch[0].print, `${name}: print button missing on sketch tile`);
    check(other.length >= 1 && other.every((t) => !t.print), `${name}: print button on a customer photo`);
    check(sketch[0] && sketch[0].src.startsWith('data:image/svg'), `${name}: sketch not hydrated`);
    const box = await p.$eval('.ph-print', (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el, '::before'); return { w: r.width + 2 * -parseFloat(s.left), h: r.height + 2 * -parseFloat(s.top) }; });
    check(box.w >= 44 && box.h >= 44, `${name}: tap area ${box.w}x${box.h}`);
    // no overlap with ✓ ↗ ✕
    const overlap = await p.$eval('.ph-print', (el) => { const r = el.getBoundingClientRect(); return [...el.parentElement.querySelectorAll('.ph-open,.ph-del,.ph-check')].some((o) => { const q = o.getBoundingClientRect(); return q.width && !(q.right <= r.left || q.left >= r.right || q.bottom <= r.top || q.top >= r.bottom); }); });
    check(!overlap, `${name}: print button overlaps another tile button`);
    if (shots) { await p.click('[data-pick="1"]'); await p.locator('.photos').scrollIntoViewIfNeeded(); await p.screenshot({ path: `${shots}/album-${name}.png` }); }
    await p.click('.ph-print'); await p.waitForTimeout(600);
    check(await p.evaluate(() => window.__printed) === 1, `${name}: window.print not called`);
    const printed = await p.$eval('#hpp-print img', (i) => i.src).catch(() => '');
    check(printed && printed === sketch[0].src, `${name}: #hpp-print img is not the sketch`);
    check(await p.$eval('#hpp-print-css', (s) => s.textContent.includes('landscape')), `${name}: wide sketch should print landscape`);
    await ctx.close();
  }
  console.log('FAILS:', fails.length ? '\n  ' + fails.join('\n  ') : 'none');
  await b.close(); process.exit(fails.length ? 1 : 0);
})();
