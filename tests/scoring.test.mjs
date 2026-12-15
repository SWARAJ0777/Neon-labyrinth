import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFinalScore,
  computeStars,
  evaluateObjective,
  scoreLabel
} from '../src/js/game/scoring.js';
import { GAMEPLAY } from '../src/js/config.js';

test('star ratings reward speed and thorough, careful clears', () => {
  assert.equal(
    computeStars({ remaining: 0, timeLimit: 100, coinsCollected: 0, totalCoins: 10, mistakes: 5 }),
    1,
    'a clear alone is one star'
  );
  assert.equal(
    computeStars({ remaining: 25, timeLimit: 100, coinsCollected: 0, totalCoins: 10, mistakes: 5 }),
    2,
    '25% time remaining adds a star'
  );
  assert.equal(
    computeStars({ remaining: 24.9, timeLimit: 100, coinsCollected: 10, totalCoins: 10, mistakes: 0 }),
    2,
    'coins alone add only one star'
  );
  assert.equal(
    computeStars({ remaining: 25, timeLimit: 100, coinsCollected: 8, totalCoins: 10, mistakes: 2 }),
    3,
    '75% coins with two mistakes completes the set'
  );
  assert.equal(
    computeStars({ remaining: 90, timeLimit: 100, coinsCollected: 8, totalCoins: 10, mistakes: 3 }),
    2,
    'too many mistakes blocks the coin star'
  );
  assert.ok(computeStars({ remaining: 200, timeLimit: 100, coinsCollected: 100, totalCoins: 100, mistakes: 0 }) <= 3);
});

test('objectives evaluate coins, damage, speed and power-ups', () => {
  const base = {
    coinsCollected: 5,
    totalCoins: 10,
    powerupsCollected: 1,
    totalPowerups: 3,
    mistakes: 0,
    remaining: 50,
    timeLimit: 100
  };
  assert.equal(evaluateObjective('coins', base).complete, false);
  assert.equal(evaluateObjective('coins', { ...base, coinsCollected: 10 }).complete, true);
  assert.equal(evaluateObjective('noDamage', base).complete, true);
  assert.equal(evaluateObjective('noDamage', { ...base, mistakes: 1 }).complete, false);
  assert.equal(evaluateObjective('speed', base).complete, true);
  assert.equal(evaluateObjective('speed', { ...base, remaining: 29 }).complete, false);
  assert.equal(evaluateObjective('allPowerups', base).complete, false);
  assert.equal(evaluateObjective('allPowerups', { ...base, powerupsCollected: 3 }).complete, true);
  assert.match(evaluateObjective('speed', { ...base, remaining: 29 }).progressText, /29%/);
});

test('final score is the sum of its displayed breakdown', () => {
  const result = computeFinalScore({
    baseScore: 500,
    remaining: 42.8,
    mistakes: 0,
    objectiveComplete: true,
    stars: 3,
    levelNumber: 4
  });
  const sum = result.breakdown.reduce((total, row) => total + row.value, 0);
  assert.equal(result.total, sum);
  assert.equal(result.timeBonus, 42 * GAMEPLAY.timeBonusPerSecond);
  assert.equal(result.flawlessBonus, GAMEPLAY.flawlessBonus);
  assert.equal(result.objectiveBonus, GAMEPLAY.objectiveBonus);
  assert.equal(result.starBonus, 3 * GAMEPLAY.starBonus);
  assert.equal(result.clearBonus, 150 + 4 * 40);

  const imperfect = computeFinalScore({
    baseScore: 0,
    remaining: 0,
    mistakes: 2,
    objectiveComplete: false,
    stars: 1,
    levelNumber: 1
  });
  assert.equal(imperfect.flawlessBonus, 0);
  assert.equal(imperfect.objectiveBonus, 0);
  assert.equal(imperfect.timeBonus, 0);
  assert.equal(imperfect.total, imperfect.clearBonus + imperfect.starBonus);
});

test('score labels use a signed display', () => {
  assert.equal(scoreLabel(1200), '+1,200');
  assert.equal(scoreLabel(0), '+0');
  assert.equal(scoreLabel(-25), '-25');
});
