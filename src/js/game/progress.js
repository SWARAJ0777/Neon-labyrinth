import { ACHIEVEMENTS, DIFFICULTY_IDS } from '../config.js';
import { shiftDateKey, todayKey } from '../core/utils.js';
import { ghostKey } from './ghost.js';

export function isLevelUnlocked(progress, difficulty, levelId) {
  return Number(levelId) <= Number(progress.unlocked[difficulty] || 1);
}

export function getLevelStatus(progress, difficulty, levelId) {
  return {
    unlocked: isLevelUnlocked(progress, difficulty, levelId),
    completed: (progress.completed[difficulty] || []).includes(Number(levelId)),
    stars: Number(progress.stars[difficulty]?.[levelId] || 0),
    best: progress.bestScores[difficulty]?.[levelId] || null
  };
}

export function getContinueLevel(progress, difficulty, totalLevels) {
  const unlocked = Math.max(1, Math.min(totalLevels, Number(progress.unlocked[difficulty] || 1)));
  const completed = new Set(progress.completed[difficulty] || []);
  for (let id = 1; id <= unlocked; id += 1) {
    if (!completed.has(id)) return { levelId: id, allComplete: false };
  }
  return { levelId: unlocked, allComplete: completed.size >= totalLevels };
}

export function getCampaignStars(progress) {
  let total = 0;
  for (const difficulty of DIFFICULTY_IDS) {
    for (const value of Object.values(progress.stars[difficulty] || {})) {
      total += Number(value) || 0;
    }
  }
  return total;
}

export function getClearedCount(progress) {
  let total = 0;
  for (const difficulty of DIFFICULTY_IDS) total += (progress.completed[difficulty] || []).length;
  return total;
}

export function countPerfectLevels(progress) {
  let total = 0;
  for (const difficulty of DIFFICULTY_IDS) {
    for (const value of Object.values(progress.stars[difficulty] || {})) {
      if (Number(value) >= 3) total += 1;
    }
  }
  return total;
}

export function recordRunStart(progress) {
  progress.stats.gamesPlayed += 1;
  return progress.stats.gamesPlayed;
}

/**
 * Applies a completed level to persistent progress. Mutates `progress`.
 */
export function applyLevelResult(progress, result, totalLevels) {
  const difficulty = result.difficulty;
  const stats = progress.stats;
  stats.totalCoins += Math.max(0, Number(result.coinsCollected) || 0);
  stats.totalTime += Math.max(0, Number(result.timeUsed) || 0);
  stats.bestOverall = Math.max(stats.bestOverall, Math.round(Number(result.score) || 0));
  stats.flawlessClears += result.mistakes === 0 ? 1 : 0;
  if (result.difficulty === 'expert' && result.mode !== 'daily') stats.expertClears += 1;
  if (result.timeLimit > 0 && result.timeLeft / result.timeLimit >= 0.5) stats.speedClears += 1;
  if (new Set(result.powerupTypes || []).size >= 4) stats.allPowerupRuns += 1;
  if (result.mode === 'daily') stats.dailyClears += 1;
  stats.bestCombo = Math.max(stats.bestCombo || 0, Number(result.comboPeak) || 0);
  stats.nearMisses = (stats.nearMisses || 0) + Math.max(0, Number(result.nearMisses) || 0);
  stats.ghostBeats = (stats.ghostBeats || 0) + (result.ghostBeaten ? 1 : 0);
  stats.laserClears = (stats.laserClears || 0) + Math.max(0, Number(result.laserClears) || 0);
  progress.wallet = Math.max(0, Number(progress.wallet) || 0) + Math.max(0, Number(result.credits) || 0);

  let newBest = false;
  let nextLevelId = null;
  let dailyBest = 0;
  const date = todayKey();

  if (result.mode === 'daily') {
    const dayKey = result.dateKey || date;
    const previous = progress.daily.history[dayKey] || { score: 0, stars: 0, attempts: 0 };
    newBest = result.score > previous.score;
    dailyBest = Math.max(previous.score, result.score);
    progress.daily.history[dayKey] = {
      score: dailyBest,
      stars: Math.max(previous.stars || 0, result.stars),
      timeLeft: newBest ? result.timeLeft : previous.timeLeft || 0,
      attempts: (previous.attempts || 0) + 1,
      completedAt: date
    };
    progress.daily.lastPlayed = dayKey;
    if (result.ghost) storeGhost(progress.daily.ghosts, dayKey, result.ghost);
  } else {
    const levelId = Number(result.levelId);
    const completed = progress.completed[difficulty] || [];
    if (!completed.includes(levelId)) completed.push(levelId);
    progress.completed[difficulty] = completed.sort((a, b) => a - b);

    const previousStars = Number(progress.stars[difficulty]?.[levelId] || 0);
    progress.stars[difficulty][levelId] = Math.max(previousStars, result.stars);

    progress.unlocked[difficulty] = Math.max(
      Number(progress.unlocked[difficulty] || 1),
      Math.min(totalLevels, levelId + 1)
    );

    const previousBest = progress.bestScores[difficulty]?.[levelId];
    if (!previousBest || result.score > previousBest.score) {
      newBest = true;
      progress.bestScores[difficulty][levelId] = {
        score: Math.round(result.score),
        stars: result.stars,
        timeLeft: Number(result.timeLeft) || 0,
        date
      };
    }
    nextLevelId = levelId < totalLevels ? levelId + 1 : null;
    if (result.ghost) storeGhost(progress.ghosts, ghostKey(difficulty, levelId), result.ghost);
  }

  stats.totalLevels = getClearedCount(progress);
  stats.totalStars = getCampaignStars(progress);
  stats.perfectLevels = countPerfectLevels(progress);
  stats.maxStreak = Math.max(
    Number(stats.maxStreak) || 0,
    computeDailyStreak(progress.daily.history, todayKey())
  );

  return { newBest, nextLevelId, dailyBest };
}

/** Keeps the fastest ghost for a level so the race stays meaningful. */
function storeGhost(collection, key, ghost) {
  const existing = collection[key];
  if (!ghost || !Array.isArray(ghost.path) || ghost.path.length < 2) return;
  if (existing && Number(existing.time) > 0 && Number(existing.time) <= Number(ghost.time)) return;
  collection[key] = ghost;
}

/** Checks every achievement definition and unlocks the ones now satisfied. */
export function evaluateAchievements(progress) {
  const unlocked = [];
  for (const achievement of ACHIEVEMENTS) {
    if (progress.achievements[achievement.id]) continue;
    let satisfied = false;
    try {
      satisfied = Boolean(achievement.check(progress));
    } catch {
      satisfied = false;
    }
    if (satisfied) {
      progress.achievements[achievement.id] = {
        date: new Date().toISOString(),
        name: achievement.name
      };
      unlocked.push(achievement);
    }
  }
  return unlocked;
}

export function computeDailyStreak(history, referenceDate = todayKey()) {
  let cursor = history[referenceDate] ? referenceDate : shiftDateKey(referenceDate, -1);
  let streak = 0;
  while (history[cursor] && streak < 400) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

export function getDailyRecord(progress, dateKey = todayKey()) {
  return progress.daily.history[dateKey] || null;
}

export function getAllBestScores(progress) {
  const list = [];
  for (const difficulty of DIFFICULTY_IDS) {
    for (const [levelId, record] of Object.entries(progress.bestScores[difficulty] || {})) {
      list.push({ difficulty, levelId: Number(levelId), ...record });
    }
  }
  return list;
}
