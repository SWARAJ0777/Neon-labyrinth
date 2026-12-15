/**
 * End-to-end browser QA for Neon Labyrinth.
 *
 * Starts its own static server, drives a real Chromium instance through the
 * complete menu -> run -> completion -> game-over -> daily -> mobile flows and
 * asserts on live game state. Run with: npm run test:browser
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const PORT = Number(process.env.TEST_PORT) || 8091;
let BASE = `http://localhost:${PORT}`;
const SHOTS = 'tests/screenshots';
const today = new Date().toISOString().slice(0, 10);

await mkdir(SHOTS, { recursive: true });

const server = spawn(process.execPath, ['server.mjs'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe']
});
server.stdout.on('data', (chunk) => {
  // The static server walks forward when a port is busy — follow its real URL.
  const match = /localhost:(\d+)/.exec(String(chunk));
  if (match) BASE = `http://localhost:${match[1]}`;
});
server.stderr.on('data', (chunk) => process.stderr.write(chunk));

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${BASE}/`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {
      /* not ready yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Preview server did not start on ${BASE}`);
}

const errors = [];
const checks = [];
function check(name, condition, detail = '') {
  checks.push({ name, ok: Boolean(condition), detail });
  assert.ok(condition, `${name}${detail ? ` — ${detail}` : ''}`);
  console.log(`  ok  ${name}`);
}

async function attachDiagnostics(page, label) {
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${label} console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`${label} pageerror: ${error.message}`));
}

/**
 * Chromium occasionally reports ERR_NETWORK_IO_SUSPENDED when reloading while a
 * service worker / hash navigation is settling. Retry with a lighter wait
 * condition before failing the whole suite.
 */
async function reloadPage(page) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await page.reload({ waitUntil: attempt === 0 ? 'networkidle' : 'load' });
      return;
    } catch (error) {
      if (attempt === 2) throw error;
      await page.waitForTimeout(300);
    }
  }
}

async function boot(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__NEON_DEBUG__?.ready === true, null, { timeout: 15000 });
}

async function hideAmbient(page) {
  // Software-rendered headless Chromium cannot keep 60fps with the blurred
  // ambient background; hide only the decorative layer for timing determinism.
  await page.addStyleTag({ content: '.ambient{display:none!important} *{backdrop-filter:none!important}' });
}

const DIR_INFO = {
  up: { dx: 0, dy: -1, key: 'ArrowUp' },
  down: { dx: 0, dy: 1, key: 'ArrowDown' },
  left: { dx: -1, dy: 0, key: 'ArrowLeft' },
  right: { dx: 1, dy: 0, key: 'ArrowRight' }
};

async function snapshot(page) {
  return page.evaluate(() => window.__NEON_DEBUG__.snapshot());
}

async function waitForPlaying(page, level, mode = 'campaign') {
  await page.waitForFunction(
    ({ level, mode }) => {
      const g = window.__NEON_DEBUG__?.game;
      return g?.state === 'playing' && !g.paused && g.spec?.mode === mode && (level == null || g.spec?.id === level);
    },
    { level, mode },
    { timeout: 10000 }
  );
}

async function neighbourDirection(page, type) {
  return page.evaluate((type) => {
    const g = window.__NEON_DEBUG__.game;
    const { grid } = g.world;
    const x = g.player.cellX;
    const y = g.player.cellY;
    const dirs = [
      ['up', 0, -1],
      ['down', 0, 1],
      ['left', -1, 0],
      ['right', 1, 0]
    ];
    for (const [name, dx, dy] of dirs) {
      const cell = grid[y + dy]?.[x + dx];
      if (type === 'wall' && cell === 1) return name;
      if (type === 'floor' && cell === 0) {
        const door = g.doorsAt.get(`${x + dx},${y + dy}`);
        if (!door || door.open) return name;
      }
    }
    return null;
  }, type);
}

/** One keyboard tap toward a direction; returns the player cell before and after. */
async function keyboardStep(page, direction) {
  await page.waitForFunction(() => !window.__NEON_DEBUG__.game.player?.isMoving);
  const before = await page.evaluate(() => ({ x: window.__NEON_DEBUG__.game.player.cellX, y: window.__NEON_DEBUG__.game.player.cellY }));
  await page.keyboard.down(DIR_INFO[direction].key);
  await page.waitForTimeout(260);
  await page.keyboard.up(DIR_INFO[direction].key);
  await page.waitForFunction(() => !window.__NEON_DEBUG__.game.player?.isMoving);
  const after = await page.evaluate(() => ({ x: window.__NEON_DEBUG__.game.player.cellX, y: window.__NEON_DEBUG__.game.player.cellY }));
  return { before, after };
}

/**
 * Sends one automated grid step toward a target using the same collision and
 * collection code path as player input. Recomputes the route every step so a
 * trap respawn can never deadlock the bot.
 */
async function stepToward(page, target) {
  return page.evaluate((target) => {
    const g = window.__NEON_DEBUG__.game;
    if (g.state !== 'playing') return { status: 'not-playing', state: g.state };
    if (!g.player) return { status: 'no-player' };
    if (g.player.cellX === target.x && g.player.cellY === target.y) return { status: 'arrived' };
    if (g.player.isMoving) return { status: 'moving' };

    const { grid, cols, rows } = g.world;
    const start = { x: g.player.cellX, y: g.player.cellY };
    const index = (x, y) => y * cols + x;
    const prev = new Int32Array(cols * rows).fill(-1);
    const seen = new Uint8Array(cols * rows);
    const queue = new Int32Array(cols * rows);
    let head = 0;
    let tail = 0;
    const startIndex = index(start.x, start.y);
    const goalIndex = index(target.x, target.y);
    seen[startIndex] = 1;
    queue[tail++] = startIndex;

    const passable = (x, y) => {
      if (x < 0 || y < 0 || x >= cols || y >= rows) return false;
      if (grid[y][x] !== 0) return false;
      const door = g.doorsAt.get(`${x},${y}`);
      return !door || door.open || g.keysCollected > 0;
    };

    const dirs = [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0]
    ];
    let found = false;
    while (head < tail) {
      const current = queue[head++];
      if (current === goalIndex) {
        found = true;
        break;
      }
      const x = current % cols;
      const y = (current / cols) | 0;
      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (!passable(nx, ny)) continue;
        const nextIndex = index(nx, ny);
        if (seen[nextIndex]) continue;
        seen[nextIndex] = 1;
        prev[nextIndex] = current;
        queue[tail++] = nextIndex;
      }
    }
    if (!found) return { status: 'no-path', player: start };

    const path = [];
    let cursor = goalIndex;
    let guard = 0;
    while (cursor !== startIndex && cursor !== -1 && guard < cols * rows + 2) {
      path.push(cursor);
      cursor = prev[cursor];
      guard += 1;
    }
    path.reverse();
    const next = path[0];
    const nx = next % cols;
    const ny = (next / cols) | 0;
    const direction =
      nx > start.x ? 'right' : nx < start.x ? 'left' : ny > start.y ? 'down' : 'up';
    const started = g.tryStep(direction);
    return { status: started ? 'started' : 'blocked', direction, player: start };
  }, target);
}

async function moveTo(page, target, { maxSteps = 500, label = 'target' } = {}) {
  for (let step = 0; step < maxSteps; step += 1) {
    const state = await page.evaluate(() => window.__NEON_DEBUG__.game.state);
    if (state !== 'playing') return state;
    const result = await stepToward(page, target);
    if (result.status === 'arrived') return 'arrived';
    if (result.status === 'not-playing') return result.state;
    if (result.status === 'no-path') throw new Error(`No path to ${label} at ${JSON.stringify(result.player)}`);
    if (result.status === 'blocked') throw new Error(`Blocked while walking to ${label}`);
    await page.waitForFunction(
      () => {
        const g = window.__NEON_DEBUG__.game;
        return !g.player || !g.player.isMoving;
      },
      null,
      { timeout: 5000 }
    );
  }
  throw new Error(`Exceeded ${maxSteps} steps walking to ${label}`);
}

/** Escapes a live run through the pause -> quit -> confirm flow. */
async function quitToMenu(page) {
  await page.keyboard.press('Escape');
  await page.waitForSelector('#modal-pause:not([hidden])', { timeout: 5000 });
  await page.locator('#modal-pause [data-action="quit-level"]').click();
  await page.waitForSelector('#modal-confirm:not([hidden])');
  await page.locator('#confirm-yes').click();
  await page.waitForSelector('#screen-menu:not([hidden])');
}

async function runDesktopFlow(browser) {
  console.log('\nDesktop flow');
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  await attachDiagnostics(page, 'desktop');
  await boot(page);
  check('boot exposes debug surface', await page.evaluate(() => window.__NEON_DEBUG__.ready === true));
  check('menu is visible', await page.locator('#screen-menu').isVisible());
  await page.screenshot({ path: `${SHOTS}/desktop-menu.png`, fullPage: true });

  // ---- Help & achievements from the menu ----
  await page.locator('[data-action="open-help"]').first().click();
  await page.waitForSelector('#modal-help:not([hidden])');
  check('instructions modal opens', await page.locator('#modal-help').isVisible());
  await page.screenshot({ path: `${SHOTS}/desktop-help.png` });
  await page.locator('#modal-help [data-action="close-help"]').last().click();
  await page.waitForSelector('#modal-help[hidden]', { state: 'hidden' });

  // ---- Settings persistence ----
  await page.locator('[data-action="open-settings"]').first().click();
  await page.waitForSelector('#modal-settings:not([hidden])');
  check('settings modal opens', await page.locator('#modal-settings').isVisible());
  await page.locator('#set-motion').check();
  await page.locator('#set-touch').selectOption('always');
  await page.screenshot({ path: `${SHOTS}/desktop-settings.png` });
  await page.locator('#modal-settings [data-action="close-settings"]').last().click();
  await page.waitForSelector('#modal-settings[hidden]', { state: 'hidden' });
  check('reduced motion applies to body', await page.evaluate(() => document.body.classList.contains('reduced-motion')));

  await reloadPage(page);
  await page.waitForFunction(() => window.__NEON_DEBUG__?.ready);
  const persisted = await page.evaluate(() => ({
    reducedMotion: window.__NEON_DEBUG__.save.data.settings.reducedMotion,
    touch: window.__NEON_DEBUG__.save.data.settings.touchControls
  }));
  check('settings survive reload', persisted.reducedMotion === true && persisted.touch === 'always');
  await page.locator('[data-action="open-settings"]').first().click();
  await page.locator('#set-motion').uncheck();
  await page.locator('#set-touch').selectOption('auto');
  await page.locator('#modal-settings [data-action="close-settings"]').last().click();

  // ---- Start campaign and test pause ----
  await page.locator('#play-btn').click();
  await waitForPlaying(page, 1);
  await hideAmbient(page);
  check('audio unlocked after gesture', await page.evaluate(() => window.__NEON_DEBUG__.audio.unlocked));
  check('campaign starts at sector 1', (await snapshot(page)).level === 1);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${SHOTS}/desktop-game.png`, fullPage: true });

  // ---- Hint consumes a charge and reveals a route ----
  const hintBefore = await page.evaluate(() => window.__NEON_DEBUG__.game.hints);
  await page.keyboard.press('h');
  await page.waitForTimeout(150);
  const hintAfter = await page.evaluate(() => ({
    hints: window.__NEON_DEBUG__.game.hints,
    pathLength: window.__NEON_DEBUG__.game.hintPath?.length || 0,
    timer: window.__NEON_DEBUG__.game.hintTimer
  }));
  check(
    'hint reveals a route and consumes one charge',
    hintAfter.hints === hintBefore - 1 && hintAfter.pathLength > 1 && hintAfter.timer > 0,
    JSON.stringify(hintAfter)
  );

  await page.keyboard.press('p');
  await page.waitForSelector('#modal-pause:not([hidden])', { timeout: 3000 });
  const pausedAt = await page.evaluate(() => window.__NEON_DEBUG__.game.remaining);
  await page.waitForTimeout(800);
  const pausedAfter = await page.evaluate(() => window.__NEON_DEBUG__.game.remaining);
  check('pause freezes the countdown', Math.abs(pausedAfter - pausedAt) < 1e-6, `${pausedAt} -> ${pausedAfter}`);
  check('pause reports playing but paused', await page.evaluate(() => window.__NEON_DEBUG__.game.state === 'playing' && window.__NEON_DEBUG__.game.paused === true));
  await page.locator('#modal-pause [data-action="resume"]').last().click();
  await page.waitForSelector('#modal-pause[hidden]', { state: 'hidden' });
  check('resume continues the run', await page.evaluate(() => window.__NEON_DEBUG__.game.paused === false));

  // ---- Keyboard movement + wall collision ----
  const floorDir = await neighbourDirection(page, 'floor');
  check('start cell has an open corridor', Boolean(floorDir));
  const moved = await keyboardStep(page, floorDir);
  check(
    'keyboard moves the player one floor cell',
    moved.before.x !== moved.after.x || moved.before.y !== moved.after.y
  );
  await page.keyboard.down(DIR_INFO[floorDir].key);
  await page.waitForTimeout(220);
  await page.keyboard.up(DIR_INFO[floorDir].key);
  const wallDir = await neighbourDirection(page, 'wall');
  if (wallDir) {
    const beforeWall = await page.evaluate(() => ({ x: window.__NEON_DEBUG__.game.player.cellX, y: window.__NEON_DEBUG__.game.player.cellY }));
    await page.keyboard.down(DIR_INFO[wallDir].key);
    await page.waitForTimeout(240);
    await page.keyboard.up(DIR_INFO[wallDir].key);
    const afterWall = await page.evaluate(() => ({ x: window.__NEON_DEBUG__.game.player.cellX, y: window.__NEON_DEBUG__.game.player.cellY }));
    check('walls block movement', beforeWall.x === afterWall.x && beforeWall.y === afterWall.y);
  }

  // ---- Exit stays sealed without keys ----
  const worldInfo = await page.evaluate(() => {
    const g = window.__NEON_DEBUG__.game;
    return {
      exit: { ...g.world.exit },
      key: { ...g.world.keys[0] },
      totalCoins: g.world.totalCoins,
      totalKeys: g.world.totalKeys
    };
  });
  await page.evaluate(() => window.__NEON_DEBUG__.game.handleExit());
  check(
    'exit refuses completion without keys',
    await page.evaluate(() => window.__NEON_DEBUG__.game.state === 'playing')
  );
  check(
    'sealed exit shows an explanation',
    (await page.locator('#game-toast').textContent()).toLowerCase().includes('sealed')
  );

  // ---- Collect the key, then escape ----
  await moveTo(page, worldInfo.key, { label: 'key' });
  const afterKey = await snapshot(page);
  check('key collection is registered', afterKey.keys === 1, JSON.stringify(afterKey));
  check('key awards score', afterKey.score >= 150);

  await moveTo(page, worldInfo.exit, { label: 'exit' });
  await page.waitForSelector('#modal-complete:not([hidden])', { timeout: 8000 });
  const complete = await page.evaluate(() => ({
    state: window.__NEON_DEBUG__.game.state,
    unlocked: window.__NEON_DEBUG__.save.data.progress.unlocked.normal,
    completed: window.__NEON_DEBUG__.save.data.progress.completed.normal,
    stars: window.__NEON_DEBUG__.save.data.progress.stars.normal,
    best: window.__NEON_DEBUG__.save.data.progress.bestScores.normal[1],
    score: window.__NEON_DEBUG__.game.score
  }));
  check('escape completes the sector', complete.completed.includes(1));
  check('next sector unlocks', complete.unlocked >= 2);
  check('score is recorded', complete.score > 0 && complete.best?.score === complete.score);
  const starCount = await page.locator('#complete-stars .star.is-earned').count();
  check('at least one star is awarded', starCount >= 1, `${starCount} stars`);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${SHOTS}/desktop-complete.png` });
  const completeFit = await page.evaluate(() => {
    const card = document.querySelector('#modal-complete .modal-card');
    return { scroll: card.scrollHeight, client: card.clientHeight };
  });
  check(
    'completion card fits without clipping',
    completeFit.scroll <= completeFit.client + 2,
    JSON.stringify(completeFit)
  );
  check(
    'every completion action is reachable',
    (await page.locator('#complete-actions .btn:visible').count()) === 7
  );

  // ---- Credits, ghost recording, combo HUD and race replay ----
  const systems = await page.evaluate(() => {
    const progress = window.__NEON_DEBUG__.save.data.progress;
    return {
      credits: progress.wallet,
      ghost: progress.ghosts['normal:1'] || null,
      seed: String(window.__NEON_DEBUG__.game.world.seed),
      creditRow: Boolean(document.querySelector('#score-breakdown .is-credit')),
      seedLine: document.getElementById('complete-seed').textContent,
      nextHidden: document.getElementById('complete-actions').querySelector('[data-action="next-level"]').hidden,
      raceHidden: document.getElementById('complete-actions').querySelector('[data-action="race-ghost"]').hidden
    };
  });
  check('credits are awarded and itemised', systems.credits > 0 && systems.creditRow, `wallet ${systems.credits}`);
  check(
    'the fastest ghost is recorded for the sector',
    Boolean(systems.ghost) && systems.ghost.path.length >= 2 && String(systems.ghost.seed) === systems.seed,
    JSON.stringify(systems.ghost && { points: systems.ghost.path.length, seed: systems.ghost.seed })
  );
  check(
    'the result screen prints the replayable seed',
    systems.seedLine.includes(systems.seed.slice(0, 8).toUpperCase())
  );
  check('completion offers next and ghost-race actions', !systems.nextHidden && !systems.raceHidden);

  await page.locator('#complete-actions [data-action="race-ghost"]').click();
  await waitForPlaying(page, 1);
  await hideAmbient(page);
  await page.waitForFunction(() => document.getElementById('ghost-chip').hidden === false, null, {
    timeout: 5000
  });
  const race = await page.evaluate(() => ({
    seed: String(window.__NEON_DEBUG__.game.world.seed),
    ghost: Boolean(window.__NEON_DEBUG__.game.ghost),
    ghostSeed: window.__NEON_DEBUG__.game.ghost ? String(window.__NEON_DEBUG__.game.ghost.seed) : null,
    chipText: document.getElementById('ghost-delta').textContent,
    statusBar: Boolean(document.querySelector('.status-bar')),
    comboMeter: Boolean(document.getElementById('combo-meter'))
  }));
  check('race ghost replays the stored fastest line', race.ghost && race.ghostSeed === race.seed, JSON.stringify(race));
  check('combo and ghost HUD widgets are live', race.statusBar && race.comboMeter && race.chipText.length > 0);
  await page.screenshot({ path: `${SHOTS}/desktop-ghost-race.png` });

  await quitToMenu(page);
  await page.evaluate(() => window.__NEON_DEBUG__.startLevel(2, 'normal', 'campaign'));
  await waitForPlaying(page, 2);
  check('next sector starts', (await snapshot(page)).level === 2);
  await hideAmbient(page);
  await page.evaluate(() => {
    const g = window.__NEON_DEBUG__.game;
    g.remaining = 0.05;
  });
  await page.waitForSelector('#modal-gameover:not([hidden])', { timeout: 6000 });
  check('timeout ends the run', await page.evaluate(() => window.__NEON_DEBUG__.game.state === 'over'));
  check('game over explains time expiry', (await page.locator('#go-eyebrow').textContent()).includes('TIME'));
  const leftoverWarnings = await page.evaluate(() => ({
    critical: document.getElementById('low-time').classList.contains('is-visible'),
    gameToast: document.getElementById('game-toast').classList.contains('is-visible'),
    intro: document.getElementById('level-intro').classList.contains('is-visible')
  }));
  check(
    'game over clears live warnings and the level intro',
    !leftoverWarnings.critical && !leftoverWarnings.gameToast && !leftoverWarnings.intro,
    JSON.stringify(leftoverWarnings)
  );
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/desktop-gameover.png` });

  // ---- Menu + achievements reflect progress ----
  await page.locator('#modal-gameover [data-action="menu"]').click();
  await page.waitForSelector('#screen-menu:not([hidden])');
  check('menu shows the best score', (await page.locator('#menu-best').textContent()).replace(/,/g, '') !== '0');
  check('menu shows one escape', (await page.locator('#menu-cleared').textContent()).trim() === '1');

  // ---- Cosmetics shop ----
  const creditsText = (await page.locator('#menu-credits').textContent()).replace(/,/g, '');
  check('menu shows earned credits', Number(creditsText) > 0, creditsText);
  await page.locator('[data-action="open-shop"]').first().click();
  await page.waitForSelector('#modal-shop:not([hidden])');
  const shop = await page.evaluate(() => ({
    themes: document.querySelectorAll('#shop-themes .shop-card').length,
    trails: document.querySelectorAll('#shop-trails .shop-card').length,
    wallet: Number(document.getElementById('shop-wallet').textContent.replace(/,/g, ''))
  }));
  check('shop lists themes and trails for sale', shop.themes >= 4 && shop.trails >= 3, JSON.stringify(shop));
  await page.locator('#shop-trails [data-action="buy-trail"][data-id="comet"]').click();
  await page.waitForTimeout(250);
  const bought = await page.evaluate(() => ({
    owned: window.__NEON_DEBUG__.save.data.progress.cosmetics.owned.trail,
    trail: window.__NEON_DEBUG__.save.data.progress.cosmetics.trail,
    wallet: window.__NEON_DEBUG__.save.data.progress.wallet,
    style: window.__NEON_DEBUG__.game.trailStyle?.id ?? null
  }));
  check(
    'buying a trail deducts credits and equips it',
    bought.owned.includes('comet') && bought.trail === 'comet' && bought.style === 'comet',
    JSON.stringify(bought)
  );
  check('wallet drops by the trail price', bought.wallet === shop.wallet - 90, `${shop.wallet} -> ${bought.wallet}`);
  await page.screenshot({ path: `${SHOTS}/desktop-shop.png` });
  await page.locator('#modal-shop [data-action="close-shop"]').last().click();
  await page.waitForSelector('#modal-shop[hidden]', { state: 'hidden' });

  await page.locator('[data-action="open-achievements"]').first().click();
  await page.waitForSelector('#modal-achievements:not([hidden])');
  const unlockedAchievements = await page.locator('#achievement-list .achievement:not(.is-locked)').count();
  check('achievements unlock from the completed run', unlockedAchievements >= 1, `${unlockedAchievements} unlocked`);
  await page.screenshot({ path: `${SHOTS}/desktop-achievements.png` });
  await page.locator('#modal-achievements [data-action="close-achievements"]').last().click();
  await page.waitForSelector('#modal-achievements[hidden]', { state: 'hidden' });

  // ---- Level select ----
  await page.locator('[data-action="open-levels"]').first().click();
  await page.waitForSelector('#screen-levels:not([hidden])');
  const cards = page.locator('#level-grid .level-card');
  check('level select lists 12 sectors', (await cards.count()) === 12);
  check('first two sectors are playable', (await page.locator('#level-grid .level-card:not([disabled])').count()) >= 2);
  check('sector 2 is no longer locked', !(await cards.nth(1).isDisabled()));
  await page.screenshot({ path: `${SHOTS}/desktop-levels.png`, fullPage: true });
  await page.locator('#screen-levels [data-action="back-menu"]').click();
  await page.waitForSelector('#screen-menu:not([hidden])');

  // ---- Daily challenge reproducibility ----
  await page.locator('#daily-card').click();
  await waitForPlaying(page, 'daily', 'daily');
  await hideAmbient(page);
  const daily = await page.evaluate(() => ({
    seed: window.__NEON_DEBUG__.game.spec.seed,
    mode: window.__NEON_DEBUG__.game.spec.mode,
    difficulty: window.__NEON_DEBUG__.game.spec.difficulty,
    dateKey: window.__NEON_DEBUG__.game.spec.dateKey,
    fingerprint: JSON.stringify({
      seed: window.__NEON_DEBUG__.game.world.seed,
      grid: window.__NEON_DEBUG__.game.world.grid,
      keys: window.__NEON_DEBUG__.game.world.keys.map((key) => [key.x, key.y]),
      coins: window.__NEON_DEBUG__.game.world.coins.map((coin) => [coin.x, coin.y, Boolean(coin.vault)]),
      powerups: window.__NEON_DEBUG__.game.world.powerups.map((p) => [p.x, p.y, p.type]),
      traps: window.__NEON_DEBUG__.game.world.traps.map((trap) => [trap.x, trap.y, trap.period, trap.phase]),
      exit: [window.__NEON_DEBUG__.game.world.exit.x, window.__NEON_DEBUG__.game.world.exit.y]
    })
  }));
  check(
    'daily challenge is dated and tagged',
    daily.mode === 'daily' && daily.dateKey === today && Number.isFinite(daily.seed),
    JSON.stringify(daily)
  );
  check('daily challenge runs on Normal difficulty', daily.difficulty === 'normal');
  await page.screenshot({ path: `${SHOTS}/desktop-daily.png`, fullPage: true });

  await page.keyboard.press('Escape');
  await page.waitForSelector('#modal-pause:not([hidden])');
  await page.locator('#modal-pause [data-action="quit-level"]').click();
  await page.waitForSelector('#modal-confirm:not([hidden])');
  check('quit asks for confirmation', await page.locator('#modal-confirm').isVisible());
  await page.screenshot({ path: `${SHOTS}/desktop-confirm.png` });
  await page.locator('#confirm-yes').click();
  await page.waitForSelector('#screen-menu:not([hidden])');
  check('quit returns to the menu', await page.evaluate(() => window.__NEON_DEBUG__.game.state === 'idle'));

  // ---- Shareable seed links rebuild an exact shared run ----
  const share = await page.evaluate(async () => {
    const mod = await import('/src/js/game/share.js');
    const link = mod.buildSeedLink(
      { levelId: 12, difficulty: 'expert', seed: 'qa:hazards', mode: 'campaign' },
      window.location.href
    );
    return { link, parsed: mod.parseSeedLink(link) };
  });
  check(
    'seed links encode an exact replay',
    share.parsed?.levelId === 12 &&
      share.parsed?.seed === 'qa:hazards' &&
      share.parsed?.mode === 'seed' &&
      share.parsed?.difficulty === 'expert',
    JSON.stringify(share.parsed)
  );
  await page.goto(share.link, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__NEON_DEBUG__?.ready === true, null, { timeout: 15000 });
  await waitForPlaying(page, 12, 'seed');
  await hideAmbient(page);
  const sharedRun = await page.evaluate(() => ({
    mode: window.__NEON_DEBUG__.game.spec.mode,
    shareSeed: window.__NEON_DEBUG__.game.spec.shareSeed,
    seed: String(window.__NEON_DEBUG__.game.world.seed),
    lasers: window.__NEON_DEBUG__.game.world.totalLasers,
    collapse: window.__NEON_DEBUG__.game.world.totalCollapse,
    hunters: window.__NEON_DEBUG__.game.world.totalHunters,
    hash: window.location.hash
  }));
  check(
    'a seed link rebuilds the exact shared maze',
    sharedRun.shareSeed === 'qa:hazards' && sharedRun.mode === 'seed',
    JSON.stringify(sharedRun)
  );
  check(
    'the shared expert maze carries every hazard type',
    sharedRun.lasers > 0 && sharedRun.collapse > 0 && sharedRun.hunters > 0,
    JSON.stringify(sharedRun)
  );
  check('loading a seed link clears its hash', sharedRun.hash === '', sharedRun.hash);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/desktop-shared.png` });
  await quitToMenu(page);
  check(
    'shared runs stay off the ranked board',
    await page.evaluate(() => {
      const progress = window.__NEON_DEBUG__.save.data.progress;
      return !progress.completed.expert.includes(12) && !progress.bestScores.expert[12];
    })
  );

  // Replay the same daily and verify the world is identical byte-for-byte.
  await page.locator('#daily-card').click();
  await waitForPlaying(page, 'daily', 'daily');
  await hideAmbient(page);
  const dailyReplay = await page.evaluate(() => JSON.stringify({
    seed: window.__NEON_DEBUG__.game.world.seed,
    grid: window.__NEON_DEBUG__.game.world.grid,
    keys: window.__NEON_DEBUG__.game.world.keys.map((key) => [key.x, key.y]),
    coins: window.__NEON_DEBUG__.game.world.coins.map((coin) => [coin.x, coin.y, Boolean(coin.vault)]),
    powerups: window.__NEON_DEBUG__.game.world.powerups.map((p) => [p.x, p.y, p.type]),
    traps: window.__NEON_DEBUG__.game.world.traps.map((trap) => [trap.x, trap.y, trap.period, trap.phase]),
    exit: [window.__NEON_DEBUG__.game.world.exit.x, window.__NEON_DEBUG__.game.world.exit.y]
  }));
  check('daily maze reproduces exactly on replay', dailyReplay === daily.fingerprint);

  await page.keyboard.press('Escape');
  await page.waitForSelector('#modal-pause:not([hidden])');
  await page.locator('#modal-pause [data-action="quit-level"]').click();
  await page.waitForSelector('#modal-confirm:not([hidden])');
  await page.locator('#confirm-yes').click();
  await page.waitForSelector('#screen-menu:not([hidden])');

  // ---- Reload persistence ----
  await reloadPage(page);
  await page.waitForFunction(() => window.__NEON_DEBUG__?.ready);
  const reloaded = await page.evaluate(() => ({
    best: window.__NEON_DEBUG__.save.data.progress.bestScores.normal[1]?.score || 0,
    unlocked: window.__NEON_DEBUG__.save.data.progress.unlocked.normal,
    cleared: window.__NEON_DEBUG__.save.data.progress.completed.normal,
    achievements: Object.keys(window.__NEON_DEBUG__.save.data.progress.achievements)
  }));
  console.log('reloaded progress', reloaded);
  check('records persist after reload', reloaded.best > 0 && reloaded.unlocked >= 2 && reloaded.cleared.includes(1));
  check('achievements persist after reload', reloaded.achievements.length >= 1);

  // ---- Reset progress ----
  await page.locator('[data-action="open-settings"]').first().click();
  await page.waitForSelector('#modal-settings:not([hidden])');
  await page.locator('#modal-settings [data-action="reset-progress"]').click();
  await page.waitForSelector('#modal-confirm:not([hidden])');
  await page.locator('#confirm-yes').click();
  await page.waitForTimeout(300);
  const wiped = await page.evaluate(() => ({
    unlocked: window.__NEON_DEBUG__.save.data.progress.unlocked.normal,
    cleared: window.__NEON_DEBUG__.save.data.progress.completed.normal,
    best: window.__NEON_DEBUG__.save.data.progress.bestScores.normal[1] || null,
    achievements: Object.keys(window.__NEON_DEBUG__.save.data.progress.achievements).length
  }));
  check(
    'reset progress wipes unlocks and records',
    wiped.unlocked === 1 && wiped.cleared.length === 0 && wiped.best === null && wiped.achievements === 0,
    JSON.stringify(wiped)
  );
  await page.locator('#modal-settings [data-action="close-settings"]').last().click();
  await page.waitForSelector('#modal-settings[hidden]', { state: 'hidden' });

  check('no desktop console or page errors', errors.length === 0, errors.join(' | '));
  await context.close();
  return { score: complete.score, stars: starCount };
}

async function runMobileFlow(browser) {
  console.log('\nMobile flow');
  const context = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await context.newPage();
  await attachDiagnostics(page, 'mobile');
  await boot(page);
  check('mobile menu is visible', await page.locator('#screen-menu').isVisible());
  await page.locator('#play-btn').click();
  await waitForPlaying(page, 1);
  await hideAmbient(page);
  check('touch controls show on a coarse pointer', await page.locator('#mobile-controls').isVisible());
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/mobile-game.png`, fullPage: true });

  const floorDir = await neighbourDirection(page, 'floor');
  const before = await page.evaluate(() => ({ x: window.__NEON_DEBUG__.game.player.cellX, y: window.__NEON_DEBUG__.game.player.cellY }));
  await page.locator(`#mobile-controls [data-dir="${floorDir}"]`).tap();
  await page.waitForFunction(
    ({ x, y }) => {
      const g = window.__NEON_DEBUG__.game;
      return g.player.cellX !== x || g.player.cellY !== y;
    },
    before,
    { timeout: 3000 }
  );
  const after = await page.evaluate(() => ({ x: window.__NEON_DEBUG__.game.player.cellX, y: window.__NEON_DEBUG__.game.player.cellY }));
  check('touch D-pad moves the player', before.x !== after.x || before.y !== after.y);

  const swipeDir = await neighbourDirection(page, 'floor');
  const swipeBefore = await page.evaluate(() => ({ x: window.__NEON_DEBUG__.game.player.cellX, y: window.__NEON_DEBUG__.game.player.cellY }));
  const box = await page.locator('#game-canvas').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const delta = 80;
  const end = {
    up: [cx, cy - delta],
    down: [cx, cy + delta],
    left: [cx - delta, cy],
    right: [cx + delta, cy]
  }[swipeDir];
  await page.dispatchEvent('#game-canvas', 'pointerdown', { pointerId: 21, pointerType: 'touch', clientX: cx, clientY: cy, bubbles: true });
  await page.dispatchEvent('#game-canvas', 'pointerup', { pointerId: 21, pointerType: 'touch', clientX: end[0], clientY: end[1], bubbles: true });
  await page.waitForTimeout(700);
  const swipeAfter = await page.evaluate(() => ({ x: window.__NEON_DEBUG__.game.player.cellX, y: window.__NEON_DEBUG__.game.player.cellY }));
  check('swipe gesture moves the player', swipeBefore.x !== swipeAfter.x || swipeBefore.y !== swipeAfter.y);

  await page.keyboard.press('Escape');
  await page.waitForSelector('#modal-pause:not([hidden])');
  await page.screenshot({ path: `${SHOTS}/mobile-pause.png` });
  await page.locator('#modal-pause [data-action="resume"]').last().click();
  check('mobile pause resumes', await page.evaluate(() => window.__NEON_DEBUG__.game.paused === false));

  const layout = await page.evaluate(() => {
    const hud = document.querySelector('.hud').getBoundingClientRect();
    const shell = document.getElementById('canvas-shell').getBoundingClientRect();
    const controls = document.getElementById('mobile-controls').getBoundingClientRect();
    return {
      hud: { top: hud.top, bottom: hud.bottom, height: hud.height },
      shell: { top: shell.top, bottom: shell.bottom, height: shell.height },
      controls: { top: controls.top, bottom: controls.bottom, height: controls.height },
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight
    };
  });
  check('mobile board has usable height', layout.shell.height > 260, JSON.stringify(layout.shell));
  check('mobile layout does not overflow horizontally', layout.scrollWidth <= layout.innerWidth + 1, JSON.stringify(layout));
  check('no mobile console or page errors', errors.length === 0, errors.join(' | '));
  await context.close();
}

let summary = null;
try {
  await waitForServer();
  const browser = await chromium.launch({ headless: true });
  try {
    summary = await runDesktopFlow(browser);
    await runMobileFlow(browser);
  } finally {
    await browser.close();
  }
  console.log(`\nBrowser QA passed: ${checks.length} checks. Desktop score ${summary.score}.`);
} catch (error) {
  console.error('\nBrowser QA failed.');
  if (checks.length) console.error(`Passed ${checks.length} checks before failure.`);
  console.error(error);
  process.exitCode = 1;
} finally {
  server.kill();
}
