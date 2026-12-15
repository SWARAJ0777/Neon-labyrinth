import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compressGhostPath,
  createGhostPath,
  formatGhostDelta,
  ghostCells,
  ghostKey,
  ghostMatchesWorld,
  normalizeGhostPath,
  recordGhostPoint,
  sampleGhostPath
} from '../src/js/game/ghost.js';
import {
  buildSeedLink,
  decodeSeedPayload,
  encodeSeedPayload,
  parseSeedLink
} from '../src/js/game/share.js';
import { comboMultiplier, computeFinalScore } from '../src/js/game/scoring.js';
import {
  generateMaze,
  getLaserState,
  populateWorld,
  validateWorld
} from '../src/js/maze/generator.js';
import { buildLevelSpec } from '../src/js/game/levels.js';
import { createDefaultSave, sanitizeGhost } from '../src/js/core/storage.js';
import { GAMEPLAY } from '../src/js/config.js';

function buildWorld(levelId, difficulty, seed) {
  const spec = buildLevelSpec(levelId, difficulty, { mode: 'campaign', seed });
  const maze = generateMaze({
    cols: spec.cols,
    rows: spec.rows,
    seed: spec.seed,
    braid: spec.braid
  });
  const world = populateWorld({
    grid: maze.grid,
    cols: maze.cols,
    rows: maze.rows,
    seed: maze.seed,
    spec
  });
  return { spec, maze, world };
}

test('ghost paths record, compress and interpolate cleanly', () => {
  const path = createGhostPath({ x: 1, y: 1 });
  recordGhostPoint(path, 0.5, 3, 1);
  recordGhostPoint(path, 0.9, 3, 1); // same cell within 0.08s? no, but still records
  recordGhostPoint(path, 1.5, 3, 3);
  assert.equal(path.length, 4);
  assert.deepEqual(path[2], { t: 0.9, x: 3, y: 1 });

  const duplicate = recordGhostPoint(createGhostPath({ x: 2, y: 2 }), 0.02, 2, 2);
  assert.equal(duplicate.length, 1, 'a same-cell sample inside the window is dropped');

  const compressed = compressGhostPath(path);
  assert.deepEqual(compressed[0], [0, 1, 1]);
  const restored = normalizeGhostPath({ seed: 's', time: 1.5, score: 42, path: compressed });
  assert.deepEqual(restored.path, path);
  assert.equal(restored.time, 1.5);
  assert.equal(restored.score, 42);

  const mid = sampleGhostPath(path, 1.2);
  assert.ok(Math.abs(mid.y - 2) < 1e-9, 'position interpolates halfway between samples');
  assert.equal(mid.x, 3);
  assert.equal(sampleGhostPath(path, -5).t, undefined);
  assert.equal(sampleGhostPath([], 1), null);
});

test('ghost normalisation rejects junk and keeps valid floor paths', () => {
  assert.equal(normalizeGhostPath(null), null);
  assert.equal(normalizeGhostPath({ path: [] }), null);
  assert.equal(
    normalizeGhostPath({ path: [[0, 1, 1], [1, 'x', 2]] }),
    null,
    'a short path after filtering is rejected'
  );
  const { world } = buildWorld(1, 'normal', 'ghost:level:1');
  const ghost = {
    seed: world.seed,
    time: 12,
    path: [
      { t: 0, x: world.start.x, y: world.start.y },
      { t: 2, x: world.start.x, y: world.start.y }
    ]
  };
  assert.ok(ghostMatchesWorld(ghost, world));
  assert.ok(!ghostMatchesWorld({ ...ghost, seed: 'other' }, world));
  assert.ok(!ghostMatchesWorld(ghost, null));
  assert.deepEqual(ghostCells(ghost.path), [`${world.start.x},${world.start.y}`]);
  assert.equal(ghostKey('hard', 4), 'hard:4');
  assert.equal(formatGhostDelta(-2.34), '2.3s');
});

test('sanitizeGhost bounds untrusted ghost saves', () => {
  assert.equal(sanitizeGhost({ path: [[0, 1, 1]] }), null);
  assert.equal(sanitizeGhost('nope'), null);

  const cleaned = sanitizeGhost({
    seed: 'seed-1',
    time: -4,
    score: 88.6,
    path: [
      [0, 1, 1],
      [1, 98.6, 2.4],
      [2, 4, 4],
      ['bad', 1, 1],
      [3, 120, 4]
    ]
  });
  assert.equal(cleaned.seed, 'seed-1');
  assert.equal(cleaned.time, 0);
  assert.equal(cleaned.score, 89);
  assert.deepEqual(cleaned.path, [
    [0, 1, 1],
    [1, 99, 2],
    [2, 4, 4]
  ]);

  const many = Array.from({ length: 6000 }, (_, index) => [index / 100, 1, 1]);
  assert.equal(sanitizeGhost({ path: many }).path.length, 5000);
});

test('combo multiplier grows with the chain and caps at the config limit', () => {
  assert.equal(comboMultiplier(0), 1);
  assert.equal(comboMultiplier(1), 1, 'the first link only starts the chain');
  assert.equal(comboMultiplier(2), 1 + GAMEPLAY.comboStep);
  assert.ok(comboMultiplier(5) > comboMultiplier(2));
  assert.equal(comboMultiplier(999), 1 + GAMEPLAY.comboStep * (GAMEPLAY.comboMax - 1));
  assert.equal(comboMultiplier(3, 0.2, 5), 1.4);
});

test('final score adds combo, flow and ghost bonuses to the breakdown', () => {
  const base = {
    baseScore: 500,
    remaining: 20,
    mistakes: 0,
    objectiveComplete: true,
    stars: 3,
    levelNumber: 2
  };
  const plain = computeFinalScore(base);
  const boosted = computeFinalScore({ ...base, comboBonus: 120, flowBonus: 40, ghostBonus: 90 });
  assert.equal(boosted.total, plain.total + 250);
  const keys = boosted.breakdown.map((row) => row.key);
  assert.ok(keys.includes('combo'));
  assert.ok(keys.includes('flow'));
  assert.ok(keys.includes('ghost'));
  assert.equal(
    boosted.breakdown.reduce((sum, row) => sum + row.value, 0),
    boosted.total
  );
  assert.equal(computeFinalScore({ ...base, comboBonus: -20 }).comboBonus, 0);
});

test('hazard generation is deterministic, reachable and matches the spec', () => {
  const a = buildWorld(12, 'expert', 'hazards:shared');
  const b = buildWorld(12, 'expert', 'hazards:shared');
  assert.equal(a.world.seed, b.world.seed);
  assert.deepEqual(a.world.lasers, b.world.lasers);
  assert.deepEqual(a.world.collapse, b.world.collapse);
  assert.deepEqual(a.world.hunters, b.world.hunters);

  const { spec, world } = a;
  assert.ok((spec.lasers || 0) > 0, 'expert level 12 asks for lasers');
  assert.equal(world.lasers.length, spec.lasers);
  assert.equal(world.collapse.length, spec.collapse);
  assert.equal(world.hunters.length, spec.hunters);
  assert.equal(world.totalLasers, world.lasers.length);
  assert.equal(world.totalCollapse, world.collapse.length);
  assert.equal(world.totalHunters, world.hunters.length);
  assert.doesNotThrow(() => validateWorld(world, spec));

  for (const laser of world.lasers) {
    assert.ok(laser.period > 0);
    assert.ok(laser.activeTime > 0);
    assert.ok(laser.warningTime > 0);
    // Sample relative to this laser's own phase so the cycle is deterministic.
    const at = (offset) => getLaserState(laser, offset - laser.phase);
    const active = at(laser.period - laser.activeTime + 0.01);
    const warning = at(laser.period - laser.activeTime - laser.warningTime + 0.01);
    const idle = at(0.01);
    assert.ok(active.active && !active.warning);
    assert.ok(warning.warning && !warning.active);
    assert.ok(!idle.active && !idle.warning);
    for (const state of [active, warning, idle]) {
      assert.ok(state.untilChange >= 0);
    }
  }
});

test('hazard scaling respects difficulty', () => {
  const easy = buildLevelSpec(12, 'easy', { mode: 'campaign' });
  const expert = buildLevelSpec(12, 'expert', { mode: 'campaign' });
  assert.ok(expert.lasers >= easy.lasers);
  assert.ok(expert.collapse >= easy.collapse);
  assert.ok(expert.hunters >= easy.hunters);
  assert.equal(
    buildLevelSpec(12, 'normal', { mode: 'campaign' }).lasers,
    buildLevelSpec(12, 'normal', { mode: 'campaign', seed: 'other' }).lasers,
    'difficulty alone decides hazard counts'
  );
});

test('seed links round-trip and force shared runs to be unranked', () => {
  const link = buildSeedLink(
    { levelId: 7, difficulty: 'hard', seed: 'abc:123', mode: 'campaign' },
    'https://example.test/game/index.html?x=1#ignored'
  );
  assert.match(link, /#nl2=/);
  const parsed = parseSeedLink(link);
  assert.deepEqual(parsed, {
    version: 2,
    levelId: 7,
    difficulty: 'hard',
    seed: 'abc:123',
    mode: 'seed',
    dateKey: null
  });

  const dailyLink = buildSeedLink(
    { levelId: 1, difficulty: 'normal', seed: 'daily-seed', mode: 'daily', dateKey: '2026-12-14' },
    'https://example.test/'
  );
  const daily = parseSeedLink(dailyLink);
  assert.equal(daily.mode, 'daily');
  assert.equal(daily.dateKey, '2026-12-14');

  const payload = encodeSeedPayload({ l: 3, d: 'expert', s: 'sig', m: 'seed' });
  assert.equal(decodeSeedPayload(payload).l, 3);
  assert.equal(decodeSeedPayload('not-base64-json'), null);

  const numeric = buildSeedLink(
    { levelId: 4, difficulty: 'easy', seed: 305419896, mode: 'campaign' },
    'https://example.test/'
  );
  const numericParsed = parseSeedLink(numeric);
  assert.equal(typeof numericParsed.seed, 'number', 'numeric seeds keep their type');
  assert.equal(numericParsed.seed, 305419896);

  assert.equal(parseSeedLink(''), null);
  assert.equal(parseSeedLink('https://example.test/'), null);
  assert.equal(parseSeedLink(`#nl2=${payload}`).levelId, 3, 'bare hash tokens are accepted');
  assert.equal(parseSeedLink('https://x.test/#nl2=%%%'), null);
  assert.equal(
    parseSeedLink(`#nl2=${encodeSeedPayload({ l: 0, d: 'normal', s: 'x', m: 'seed' })}`),
    null,
    'level ids must stay in range'
  );
  assert.equal(
    parseSeedLink(`#nl2=${encodeSeedPayload({ l: 2, d: 'normal', s: '', m: 'seed' })}`),
    null,
    'a blank seed is rejected'
  );
});

test('seed links rebuild the exact maze they encode', () => {
  for (const seed of [305419896, 'qa:hazards']) {
    const levelId = seed === 'qa:hazards' ? 12 : 5;
    const difficulty = seed === 'qa:hazards' ? 'expert' : 'hard';
    const source = buildWorld(levelId, difficulty, seed);
    const link = buildSeedLink({ levelId, difficulty, seed, mode: 'campaign' }, 'https://example.test/');
    const parsed = parseSeedLink(link);
    const replay = buildWorld(parsed.levelId, parsed.difficulty, parsed.seed);
    assert.equal(typeof parsed.seed, typeof seed, `seed type survives: ${String(seed)}`);
    assert.deepEqual(replay.maze.grid, source.maze.grid, `grid matches for ${String(seed)}`);
    assert.deepEqual(
      replay.world.coins.map((coin) => [coin.x, coin.y, Boolean(coin.vault)]),
      source.world.coins.map((coin) => [coin.x, coin.y, Boolean(coin.vault)])
    );
    assert.deepEqual(
      replay.world.lasers.map((laser) => [laser.x, laser.y, laser.phase]),
      source.world.lasers.map((laser) => [laser.x, laser.y, laser.phase])
    );
  }
});

test('default save carries the new gameplay collections', () => {
  const save = createDefaultSave();
  assert.equal(save.progress.wallet, 0);
  assert.deepEqual(save.progress.ghosts, {});
  assert.deepEqual(save.progress.daily.ghosts, {});
  assert.ok(save.progress.cosmetics.owned.theme.includes('neon'));
  assert.ok(save.progress.cosmetics.owned.trail.includes('classic'));
  assert.equal(save.settings.ghostReplay, true);
  assert.equal(save.settings.gamepad, true);
  assert.equal(save.settings.colorblind, false);
});
