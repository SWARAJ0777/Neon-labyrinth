import { GAMEPLAY, OBJECTIVES } from '../config.js';
import { formatNumber } from '../core/utils.js';

export function evaluateObjective(objectiveId, stats) {
  const totalCoins = stats.totalCoins || 0;
  const totalPowerups = stats.totalPowerups || 0;
  const ratio = stats.timeLimit > 0 ? stats.remaining / stats.timeLimit : 0;

  switch (objectiveId) {
    case 'noDamage':
      return {
        complete: stats.mistakes === 0,
        progressText: stats.mistakes === 0 ? 'No damage taken' : `${stats.mistakes} hit${stats.mistakes === 1 ? '' : 's'} taken`,
        label: OBJECTIVES.noDamage.label
      };
    case 'speed':
      return {
        complete: ratio >= 0.3,
        progressText: `${Math.round(ratio * 100)}% time left — need 30%`,
        label: OBJECTIVES.speed.label
      };
    case 'allPowerups':
      return {
        complete: totalPowerups > 0 && stats.powerupsCollected >= totalPowerups,
        progressText: `${stats.powerupsCollected}/${totalPowerups} power-ups`,
        label: OBJECTIVES.allPowerups.label
      };
    case 'coins':
    default:
      return {
        complete: totalCoins > 0 && stats.coinsCollected >= totalCoins,
        progressText: `${stats.coinsCollected}/${totalCoins} coins`,
        label: OBJECTIVES.coins.label
      };
  }
}

/**
 * 1 star for escaping, 1 for finishing with 25%+ time, 1 for collecting 75%+
 * coins with at most 2 mistakes.
 */
export function computeStars({ remaining, timeLimit, coinsCollected, totalCoins, mistakes }) {
  let stars = 1;
  const ratio = timeLimit > 0 ? remaining / timeLimit : 0;
  if (ratio >= 0.25) stars += 1;
  if (totalCoins > 0 && coinsCollected / totalCoins >= 0.75 && mistakes <= 2) stars += 1;
  return Math.max(1, Math.min(3, stars));
}

/** Multiplier applied to every pickup while a combo chain is alive. */
export function comboMultiplier(combo, step = GAMEPLAY.comboStep, max = GAMEPLAY.comboMax) {
  const chain = Math.max(0, Math.min(max, Math.floor(Number(combo) || 0)));
  return 1 + Math.max(0, chain - 1) * step;
}

export function computeFinalScore({
  baseScore,
  remaining,
  mistakes,
  objectiveComplete,
  stars,
  levelNumber = 1,
  comboBonus = 0,
  flowBonus = 0,
  ghostBonus = 0
}) {
  const safeBase = Math.max(0, Math.round(baseScore));
  const timeBonus = Math.max(0, Math.floor(remaining)) * GAMEPLAY.timeBonusPerSecond;
  const flawlessBonus = mistakes === 0 ? GAMEPLAY.flawlessBonus : 0;
  const objectiveBonus = objectiveComplete ? GAMEPLAY.objectiveBonus : 0;
  const clearBonus = 150 + Math.max(0, levelNumber) * 40;
  const starBonus = stars * GAMEPLAY.starBonus;
  const combo = Math.max(0, Math.round(comboBonus));
  const flow = Math.max(0, Math.round(flowBonus));
  const ghost = Math.max(0, Math.round(ghostBonus));

  const breakdown = [
    { key: 'base', label: 'Coins, keys & pickups', value: safeBase },
    { key: 'time', label: `Time bonus · ${Math.max(0, Math.floor(remaining))}s`, value: timeBonus },
    { key: 'clear', label: 'Sector clear bonus', value: clearBonus },
    { key: 'star', label: `Star bonus · ${stars}★`, value: starBonus }
  ];
  if (objectiveBonus > 0) breakdown.push({ key: 'objective', label: 'Challenge objective', value: objectiveBonus });
  if (flawlessBonus > 0) breakdown.push({ key: 'flawless', label: 'Flawless clear', value: flawlessBonus });
  if (combo > 0) breakdown.push({ key: 'combo', label: 'Flow chain bonus', value: combo });
  if (flow > 0) breakdown.push({ key: 'flow', label: 'No-backtrack route', value: flow });
  if (ghost > 0) breakdown.push({ key: 'ghost', label: 'Ghost defeated', value: ghost });

  return {
    total: safeBase + timeBonus + clearBonus + starBonus + objectiveBonus + flawlessBonus + combo + flow + ghost,
    baseScore: safeBase,
    timeBonus,
    flawlessBonus,
    objectiveBonus,
    clearBonus,
    starBonus,
    comboBonus: combo,
    flowBonus: flow,
    ghostBonus: ghost,
    breakdown
  };
}

export function scoreLabel(value) {
  const rounded = Math.round(value);
  return rounded >= 0 ? `+${formatNumber(rounded)}` : formatNumber(rounded);
}
