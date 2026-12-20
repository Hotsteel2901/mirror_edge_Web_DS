// Serve the repository root on localhost:8080 before running this test.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('pageerror', e => { console.error(e); errors.push(e.message); });
    await page.addInitScript(() => {
      localStorage.setItem('mirrorweb-coins', JSON.stringify(['retired-coin']));
      localStorage.setItem('mirrorweb-settings', JSON.stringify({ quality: 'low', musicOn: false, net: false }));
    });
    await page.goto('http://localhost:8080/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#loading.hidden') && window.__MIRROR?.missions, null, { timeout: 150000 });
    const report = await page.evaluate(() => {
      const m = window.__MIRROR, w = m.world, g = w.generationStats;
      const check = (ok, reason) => { if (!ok) throw new Error(reason); };
      check(g.cells === g.reachable && g.cells === g.canReturn, 'Disconnected city');
      check(new Set(w.coins.map(c => c.id)).size === w.coins.length, 'Duplicate collectible ID');
      for (const coin of w.coins) {
        let found = 0;
        w.nearbyCoins(coin, 2, c => { if (c === coin) found++; });
        check(found === 1, 'Bad coin grid entry');
      }
      for (const zip of w.zips) for (const end of ['from', 'to']) {
        const pos = zip[end].clone();
        pos.y -= 1.3;
        check(w.zipHandle({ pos, grounded: false, moveState: 'normal' }), 'Missing zip handle');
      }
      const card = document.querySelector('#menu .card');
      for (const button of document.querySelectorAll('.tools button')) {
        button.click();
        check(!document.getElementById(button.getAttribute('aria-controls')).hidden, 'Panel did not open');
        check(card.scrollWidth <= card.clientWidth + 1, button.textContent + ' menu overflow');
        button.click();
      }
      document.querySelector('[data-act="start-story"]').click();
      check(m.state() === 'playing' && m.missions.active?.story, 'Story did not start');
      for (let i = 0; i < 6; i++) {
        for (const s of m.missions.buildStoryMission(i).stages) {
          check(s.roof && w.findLanding(s.x, s.y - 1.55, s.z, 0, 1), 'Unsafe stage ' + s.label);
        }
      }
      check(m.stats.coins === 0, 'Obsolete coin in HUD');
      check(m.missions.daily.stages.length === 3, 'Daily challenge is incomplete');
      for (const mode of ['delivery', 'evade', 'courier', 'scout']) {
        for (const s of m.missions.makeMission(mode).stages) {
          check(s.roof && w.findLanding(s.x, s.y - 1.55, s.z, 0, 1), 'Unsafe contract ' + mode);
        }
      }
      const first = m.missions.active.stages[0];
      m.teleport(first.x, first.y - 1.55, first.z);
      m.step(2);
      check(m.missions.active.stage === 1, 'No mission progress');
      m.missions.abandon(true);
      m.profile.credits = 2000;
      m.toggleShop(true);
      document.querySelector('#skill-list button:not(:disabled)').click();
      check(m.profile.credits < 2000, 'Purchase failed');
      m.toggleShop(false);
      const zip = w.zips[0];
      m.teleport(zip.from.x, zip.from.y - 1.3, zip.from.z);
      m.queueInteract();
      m.step(1);
      check(m.P.moveState === 'zipline', 'Missed airborne grab');
      m.step(140);
      check(m.P.moveState !== 'zipline' && Number.isFinite(m.P.pos.y), 'Zip release failed');
      return { cells: g.cells, buildings: g.buildings, coins: w.coins.length, zips: w.zips.length };
    });
    console.log(report);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})();
