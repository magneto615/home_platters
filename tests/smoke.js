const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await (await b.newContext(devices['iPhone 13'])).newPage();
  const errs = []; p.on('pageerror', e => errs.push(location + ': ' + e.message)); let location = '';
  p.on('console', m => { if (m.type() === 'error') errs.push(location + ': ' + m.text().slice(0, 140)); });
  p.on('dialog', d => d.dismiss());
  await p.route('**/admin/config.js', r => r.fulfill({ contentType: 'application/javascript', body: '' }));
  const visit = async (hash, wait = 1200) => { location = hash; await p.goto('http://localhost:8766/admin/' + hash); await p.waitForTimeout(wait); };
  const hscroll = async () => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2);
  const out = [];
  for (const h of ['', '#/o/d1', '#/o/d3', '#/o/d4', '#/o/d5', '#/site', '#/site/product/' , '#/site/settings', '#/site/email', '#/site/more', '#/stats', '#/profit', '#/profit/costs', '#/view']) {
    await visit(h); out.push(`${h || 'list'}: hscroll=${await hscroll()} title="${await p.textContent('#title').catch(() => '')}"`);
  }
  // every order tab
  await visit('#/o/d3'); for (const t of ['order', 'emails', 'payments', 'shipping']) { location = 'd3 tab ' + t; await p.click(`[data-dtab="${t}"]`).catch(() => {}); await p.waitForTimeout(500); if (await hscroll()) out.push('hscroll on tab ' + t); }
  // gallery / product edit screens
  await visit('#/site'); const editLinks = await p.$$eval('[data-edit]', e => e.slice(0, 3).map(x => '#/site/' + x.dataset.edit + '/' + encodeURIComponent(x.dataset.id)));
  for (const h of editLinks) { await visit(h, 800); out.push(`${h}: ok`); }
  // overlays
  await visit('#/site/more'); location = 'card payments'; await p.click('[data-card-payments]'); await p.waitForTimeout(800); await p.click('.mny-sheet [data-close]');

  location = 'team'; await p.click('[data-team]').catch(() => {}); await p.waitForTimeout(600);
  await visit('#/'); location = 'add order'; await p.click('#add'); await p.waitForTimeout(400);
  out.push('add-order form fields: ' + (await p.$$eval('.sheet-bg [name]', e => e.map(x => x.name).join(','))));
  console.log(out.join('\n')); console.log('ERRORS:', errs.length ? '\n  ' + [...new Set(errs)].join('\n  ') : 'none');
  await b.close();
})();
