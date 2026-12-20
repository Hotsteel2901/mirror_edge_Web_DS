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
    const hero = page.locator('#amui-menu-hero [role=switch]');
    const box = await hero.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height < 800, 'Music switch outside first screen');
    await hero.tap({timeout: 90000});
    await page.waitForFunction(() => {
      const {music} = window.__MIRROR;
      return music.advanced && !music.media?.paused && music.media?.currentTime > 0;
    }, null, {timeout: 90000});
    assert.equal(await hero.getAttribute('aria-checked'), 'true');
    const report = await page.evaluate(async () => {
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
      // Isolate the probe from the main runner, rewards and particle pool.
      const {createPlayer} = await import('/src/player.js');
      const move = {x:0, y:0, len:1};
      const noop = () => {};
      const probe = createPlayer({...w, burst:noop, setPadHeading:noop}, {
        getMoveInput:()=>move, keys:new Set(), flow:{timer:0}, sprintHeld:noop,
        crouchHeld:noop, onFlow:noop, onStat:noop, onLand:noop, onToast:noop,
      });
      let padChecks = 0;
      for (const box of w.colliders) {
        if (box.kind !== 'bounce' && box.kind !== 'boost') continue;
        const pos = box.min.clone().lerp(box.max, 0.5);
        for (let i = 0; i < 8; i++) {
          move.x = Math.sin(i * Math.PI / 4);
          move.y = Math.cos(i * Math.PI / 4);
          probe.teleport(pos.x, box.max.y + 0.01, pos.z, 0);
          probe.update(1/120);
          const {vel, yaw} = probe.P;
          const expected = box.kind === 'bounce' ? box.launchSpeed : 18.2;
          check(vel.x * move.x - vel.z * move.y >= expected - 1e-5 && yaw === 0,
            `Blocked or misdirected ${box.kind} at ${pos.toArray()}, direction ${i}`);
          padChecks++;
        }
      }
      check(padChecks > 0, 'Missing pads');
      for (const c of w.climbs) for (const a of [c.exitBottom, c.dismount]) {
        check(w.findLanding(a.x, a.y - 0.06, a.z, 8, 0.4), `Blocked climb exit at ${a.toArray()}`);
      }
      // Run each real wall in both directions, checking the player's full volume.
      const {PHYS} = await import('/src/util.js');
      let wallRuns = 0, wallSteps = 0;
      move.x = move.y = move.len = 0;
      for (const wall of w.zones.filter(z => z.name === 'wallrunZone')) {
        for (const sign of [-1, 1]) {
          const pos = wall.face.clone().addScaledVector(wall.wallNormal, 0.85)
            .addScaledVector(wall.tangent, (wall.endT - wall.startT) * 0.5);
          pos.y = (wall.min.y + wall.max.y) / 2;
          probe.teleport(pos.x, pos.y, pos.z, 0);
          const runner = probe.P;
          runner.wallCooldown = 0;
          runner.vel.copy(wall.tangent).multiplyScalar(sign * 10);
          for (let step = 0; step < 100; step++) {
            probe.update(1/60);
            if (runner.moveState !== 'wallrun') break;
            if (!step) wallRuns++;
            wallSteps++;
            const {x,y,z} = runner.pos, r = PHYS.PLAYER_RADIUS - 0.0001;
            const hits = w.queryAABB({x:x-r,y:y+0.0001,z:z-r}, {x:x+r,y:y+runner.height-0.0001,z:z+r});
            check(!hits.length, `Wall penetration at ${runner.pos.toArray()}`);
          }
        }
      }
      check(wallRuns >= 2 && wallSteps > 100, 'No sustained wall runs');
      move.len = 1;
      const card = document.querySelector('#menu .card');
      for (const button of document.querySelectorAll('.tools button')) {
        button.click();
        check(!document.getElementById(button.getAttribute('aria-controls')).hidden, 'Panel did not open');
        check(card.scrollWidth <= card.clientWidth + 1, button.textContent + ' menu overflow');
        button.click();
      }
      document.querySelector('[data-act="start-story"]').click();
      check(m.state() === 'playing' && m.missions.active?.story, 'Story did not start');
      check(m.missions.storyDefs().length === 10, 'Missing chapters');
      for (let i = 0; i < m.missions.storyDefs().length; i++) {
        for (const s of m.missions.buildStoryMission(i).stages) {
          check((s.roof || s.station !== undefined) && w.findLanding(s.x, s.y - 1.55, s.z, 0, 1), 'Unsafe stage ' + s.label);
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
      // Exercise the campaign state machine. Simulate travel and cleared
      // encounters, while using real mission selection, timers and rewards.
      const ms = m.missions;
      check(!ms.startStoryChapter(9), 'Final chapter unlocked early');
      let stages = 0;
      for (let chapter = 0; chapter < 10; chapter++) {
        check(ms.startStoryChapter(chapter), 'Could not start chapter ' + chapter);
        const mission = ms.active;
        for (const st of mission.stages) {
          check(ms.active === mission && mission.stages[mission.stage] === st, 'Stuck at ' + st.label);
          m.teleport(st.x, st.y - 1.55, st.z);
          m.P.grounded = true;
          if (st.type === 'clear') {
            check(m.combat.getMissionAliveCount(st.squadTag) > 0, 'Missing squad');
            m.combat.clearMissionSquad(st.squadTag);
          }
          ms.update(st.type === 'hack' ? st.hackDuration + 0.1 : 0.05, m.P);
          stages++;
        }
        check(ms.active === null && m.profile.story === chapter + 1, 'No chapter advancement');
      }
      check(ms.storyDone() && ms.transcript.at(-1).text.includes('交班'), 'Missing ending');
      m.toggleMissions(true);
      check(document.querySelector('#radio-log').textContent.includes('交班'), 'No radio archive');
      m.toggleMissions(false);
      const grid = m.powerRun;
      document.querySelector('#btn-pause-power').click();
      check(grid.active && w.powerCourse.escapeZip, 'Missing grid or zipline');
      const visit = index => {
        const s = grid.course.stations[index];
        m.teleport(s.x, s.y + 0.06, s.z, s.yaw);
        m.step(12);
        check(m.P.grounded, 'No floor under ' + s.name);
      };
      visit(3);
      check(!grid.interact(m.P), 'Skipped feeder lock');
      for (const index of [0, 2, 1, 3, 4, 5]) {
        visit(index);
        check(grid.index === index, 'Bad branch selection ' + index);
        m.queueInteract();
        check(grid.charging, 'Missed grid input ' + index);
        if (index === 2) {
          m.step(60);
          check(grid.canSync, 'No sync window');
          m.queueInteract();
          m.respawn();
          check(grid.resets === 1 && grid.checkpoint()[0] === m.P.pos.x, 'Wrong checkpoint');
        } else m.step(150);
        check(grid.online.has(index), 'Missed station ' + index);
      }
      const departure = grid.course.escapeZip.from;
      m.teleport(departure.x, departure.y - 1.3, departure.z);
      m.queueInteract();
      m.step(1);
      check(m.P.zipline?.data === grid.course.escapeZip, 'Wrong departure handle');
      m.step(100);
      check(m.P.moveState !== 'zipline' && m.P.pos.x > departure.x + 12, 'Did not cross arena');
      if (grid.active) visit(6);
      check(!grid.active && grid.perfect === 1 && m.profile.gridBest > 0, 'No grid result');
      document.querySelector('#btn-again').click();
      check(grid.active && grid.online.size === 0, 'Retry retained progress');
      const balance = m.profile.credits;
      grid.update(8, m.P);
      check(grid.remaining === 150, 'Loading consumed time');
      visit(0);
      m.queueInteract();
      visit(1);
      check(!grid.charging && grid.online.size === 0, 'Left ring while charging');
      for (const i of [0, 1, 2]) {
        visit(i);
        m.queueInteract();
        m.step(125);
        check(grid.online.has(i), 'West-first feeder failed');
      }
      grid.update(151, m.P);
      check(!grid.active && m.profile.credits === balance, 'Bad timeout settlement');
      document.querySelector('#btn-finish-continue').click();
      check(!m.isPaused() && m.ultra.mode === 'freerun', 'Cannot return to free run');
      return { stages, wallRuns, wallSteps, padChecks, climbs:w.climbs.length, cells: g.cells, buildings: g.buildings, coins: w.coins.length, zips: w.zips.length };
    });
    console.log(report);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})();
