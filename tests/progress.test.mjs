import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLevelResult,
  computeDailyStreak,
  countPerfectLevels,
  evaluateAchievements,
  getAllBestScores,
  getCampaignStars,
  getClearedCount,
  getContinueLevel,
  getDailyRecord,
  getLevelStatus,
  isLevelUnlocked,
  recordRunStart
} from '../src/js/game/progress.js';
import { createDefaultSave, createMemoryStorage, SaveManager } from '../src/js/core/storage.js';
import { DIFFICULTY_IDS } from '../src/js/config.js';
import { shiftDateKey, todayKey } from '../src/js/core/utils.js';

function result(overrides = {}) {
  return {
    mode: 'campaign',
    levelId: 1,
    levelIndex: 1,
    levelName: 'First Contact',
    difficulty: 'normal',
    score: 1200,
    stars: 3,
    coinsCollected: 10,
    totalCoins: 10,
    timeUsed: 40,
    timeLeft: 40,
    timeLimit: 80,
    mistakes: 0,
    powerupTypes: ['shield', 'speed', 'detect', 'time'],
    ...overrides
  };
}

test('fresh progress unlocks only the first sector in every difficulty', () => {
  const save = createDefaultSave();
  for (const difficulty of DIFFICULTY_IDS) {
    assert.equal(isLevelUnlocked(save.progress, difficulty, 1), true);
    assert.equal(isLevelUnlocked(save.progress, difficulty, 2), false);
    assert.deepEqual(getLevelStatus(save.progress, difficulty, 1), {
      unlocked: true,
      completed: false,
      stars: 0,
      best: null
    });
  }
  assert.deepEqual(getContinueLevel(save.progress, 'normal', 12), {
    levelId: 1,
    allComplete: false
  });
});

test('clearing a sector records stars, score, unlocks the next and updates totals', () => {
  const save = createDefaultSave();
  const progress = save.progress;
  assert.equal(recordRunStart(progress), 1);
  const outcome = applyLevelResult(progress, result(), 12);
  assert.equal(outcome.newBest, true);
  assert.equal(outcome.nextLevelId, 2);
  assert.deepEqual(progress.completed.normal, [1]);
  assert.equal(progress.unlocked.normal, 2);
  assert.equal(progress.stars.normal[1], 3);
  assert.equal(progress.bestScores.normal[1].score, 1200);
  assert.equal(progress.stats.totalLevels, 1);
  assert.equal(progress.stats.totalStars, 3);
  assert.equal(progress.stats.perfectLevels, 1);
  assert.equal(progress.stats.flawlessClears, 1);
  assert.equal(progress.stats.speedClears, 1);
  assert.equal(progress.stats.allPowerupRuns, 1);
  assert.equal(progress.stats.bestOverall, 1200);
  assert.equal(progress.stats.totalCoins, 10);
  assert.equal(progress.stats.totalTime, 40);
  assert.equal(getContinueLevel(progress, 'normal', 12).levelId, 2);
  assert.equal(getCampaignStars(progress), 3);
  assert.equal(getClearedCount(progress), 1);
});

test('replays keep the best score and highest star rating', () => {
  const save = createDefaultSave();
  const progress = save.progress;
  applyLevelResult(progress, result({ score: 1500, stars: 3, timeLeft: 50 }), 12);
  const worse = applyLevelResult(
    progress,
    result({ score: 900, stars: 2, timeLeft: 10, coinsCollected: 4, mistakes: 2 }),
    12
  );
  assert.equal(worse.newBest, false);
  assert.equal(progress.bestScores.normal[1].score, 1500);
  assert.equal(progress.stars.normal[1], 3);
  assert.equal(progress.stats.totalStars, 3, 'stars do not double count');

  const better = applyLevelResult(
    progress,
    result({ score: 2100, stars: 3, timeLeft: 55 }),
    12
  );
  assert.equal(better.newBest, true);
  assert.equal(progress.bestScores.normal[1].score, 2100);
  assert.equal(progress.stats.bestOverall, 2100);
});

test('multiple difficulties track independent unlocks and totals', () => {
  const save = createDefaultSave();
  const progress = save.progress;
  applyLevelResult(progress, result({ difficulty: 'easy', levelId: 2, stars: 1, score: 500 }), 12);
  assert.equal(progress.unlocked.easy, 3);
  assert.equal(progress.unlocked.normal, 1);
  assert.equal(progress.completed.easy.length, 1);
  assert.equal(progress.completed.normal.length, 0);
  assert.equal(progress.stats.expertClears, 0);

  applyLevelResult(progress, result({ difficulty: 'expert', levelId: 1, stars: 2 }), 12);
  assert.equal(progress.stats.expertClears, 1);
  assert.equal(progress.unlocked.expert, 2);
  assert.equal(getClearedCount(progress), 2);
  assert.equal(getCampaignStars(progress), 3);
  assert.equal(countPerfectLevels(progress), 0);
});

test('all levels complete stops advancing and reports completion', () => {
  const save = createDefaultSave();
  const progress = save.progress;
  for (let levelId = 1; levelId <= 12; levelId += 1) {
    applyLevelResult(progress, result({ levelId, levelIndex: levelId, stars: 1 }), 12);
  }
  assert.equal(progress.unlocked.normal, 12);
  assert.equal(getContinueLevel(progress, 'normal', 12).allComplete, true);
  assert.equal(getContinueLevel(progress, 'normal', 12).levelId, 12);
  assert.equal(getLevelStatus(progress, 'normal', 12).completed, true);
  assert.equal(getAllBestScores(progress).length, 12);
});

test('daily results are reproducible-per-day and maintain a streak', () => {
  const save = createDefaultSave();
  const progress = save.progress;
  const date = '2026-12-10';
  applyLevelResult(
    progress,
    result({ mode: 'daily', levelId: 'daily', levelIndex: 0, dateKey: date, difficulty: 'normal', score: 900, stars: 2 }),
    12
  );
  assert.deepEqual(getDailyRecord(progress, date).score, 900);
  assert.equal(progress.stats.dailyClears, 1);
  assert.equal(progress.completed.normal.length, 0, 'daily does not unlock campaign levels');
  assert.equal(progress.daily.lastPlayed, date);

  applyLevelResult(
    progress,
    result({ mode: 'daily', levelId: 'daily', levelIndex: 0, dateKey: date, difficulty: 'normal', score: 700, stars: 1 }),
    12
  );
  assert.equal(progress.daily.history[date].score, 900, 'daily keeps the best score');
  assert.equal(progress.daily.history[date].stars, 2);
  assert.equal(progress.daily.history[date].attempts, 2);

  const history = {};
  let cursor = todayKey();
  for (let i = 0; i < 3; i += 1) {
    history[cursor] = { score: 100 };
    cursor = shiftDateKey(cursor, -1);
  }
  assert.equal(computeDailyStreak(history), 3);
  assert.equal(computeDailyStreak(history, shiftDateKey(todayKey(), -1)), 2);
  assert.equal(computeDailyStreak({}, todayKey()), 0);
});

test('achievements unlock once and persist their metadata', () => {
  const save = createDefaultSave();
  const progress = save.progress;
  assert.equal(evaluateAchievements(progress).length, 0);

  applyLevelResult(progress, result(), 12);
  const unlocked = evaluateAchievements(progress);
  assert.ok(unlocked.some((achievement) => achievement.id === 'first_escape'));
  assert.ok(unlocked.some((achievement) => achievement.id === 'three_star'));
  assert.ok(unlocked.some((achievement) => achievement.id === 'flawless'));
  assert.ok(unlocked.some((achievement) => achievement.id === 'speed_demon'));
  assert.ok(unlocked.some((achievement) => achievement.id === 'power_surge'));
  assert.ok(progress.achievements.first_escape.date);
  assert.equal(progress.achievements.first_escape.name, 'First Light');
  assert.equal(evaluateAchievements(progress).length, 0, 'achievements do not unlock twice');
});

test('save data round-trips through storage and resists corrupt values', () => {
  const storage = createMemoryStorage();
  const manager = new SaveManager('test.save', storage);
  manager.data.progress.unlocked.normal = 4;
  manager.data.progress.completed.normal = [1, 2, 3];
  manager.data.progress.stars.normal[1] = 3;
  manager.data.progress.bestScores.normal[1] = { score: 2450, stars: 3, timeLeft: 41, date: '2026-12-10' };
  manager.data.progress.achievements.first_escape = { date: '2026-12-10T10:00:00.000Z', name: 'First Light' };
  manager.data.progress.daily.history['2026-12-10'] = { score: 900, stars: 2, attempts: 1, completedAt: '2026-12-10' };
  manager.data.progress.daily.lastPlayed = '2026-12-10';
  manager.data.settings.masterVolume = 0.3;
  assert.equal(manager.save(), true);

  const reloaded = new SaveManager('test.save', storage);
  assert.equal(reloaded.data.progress.unlocked.normal, 4);
  assert.deepEqual(reloaded.data.progress.completed.normal, [1, 2, 3]);
  assert.equal(reloaded.data.progress.stars.normal[1], 3);
  assert.equal(reloaded.data.progress.bestScores.normal[1].score, 2450);
  assert.equal(reloaded.data.progress.bestScores.normal[1].stars, 3);
  assert.equal(reloaded.data.progress.achievements.first_escape.name, 'First Light');
  assert.equal(reloaded.data.progress.daily.history['2026-12-10'].score, 900);
  assert.equal(reloaded.data.progress.daily.lastPlayed, '2026-12-10');
  assert.equal(reloaded.data.settings.masterVolume, 0.3);

  storage.setItem('test.save', '{ this is not json');
  const broken = new SaveManager('test.save', storage);
  assert.equal(broken.data.progress.unlocked.normal, 1);
  assert.equal(broken.data.settings.masterVolume, 0.65);

  storage.setItem(
    'test.save',
    JSON.stringify({
      version: 1,
      settings: { difficulty: 'impossible', masterVolume: 900, touchControls: 'sometimes' },
      progress: { unlocked: { normal: 999 }, stats: { bestOverall: -4 } }
    })
  );
  const sanitized = new SaveManager('test.save', storage);
  assert.equal(sanitized.data.settings.difficulty, 'normal');
  assert.equal(sanitized.data.settings.masterVolume, 1);
  assert.equal(sanitized.data.settings.touchControls, 'auto');
  assert.equal(sanitized.data.progress.unlocked.normal, 99);
  assert.equal(sanitized.data.progress.stats.bestOverall, 0);
  assert.equal(sanitized.data.settings.music, true, 'missing fields fall back to defaults');
});
