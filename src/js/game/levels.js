import { DIFFICULTIES, OBJECTIVES } from '../config.js';
import { randomSeed } from '../core/rng.js';

/**
 * Campaign sectors. Maze dimensions are odd so the recursive backtracker can
 * carve clean corridors. Time values are tuned for Normal and scaled by
 * difficulty at runtime.
 */
export const LEVELS = [
  { id: 1, name: 'First Contact', cols: 11, rows: 11, keys: 1, coins: 10, traps: 1, sentinels: 0, lasers: 0, collapse: 0, hunters: 0, powerups: 1, vaults: 0, braid: 0, time: 60, objective: 'coins' },
  { id: 2, name: 'Signal Lost', cols: 13, rows: 13, keys: 1, coins: 13, traps: 2, sentinels: 0, lasers: 0, collapse: 2, hunters: 0, powerups: 2, vaults: 1, braid: 0.04, time: 72, objective: 'noDamage' },
  { id: 3, name: 'Ghost Circuit', cols: 13, rows: 13, keys: 2, coins: 14, traps: 3, sentinels: 1, lasers: 1, collapse: 2, hunters: 0, powerups: 2, vaults: 1, braid: 0.08, time: 86, objective: 'speed' },
  { id: 4, name: 'Voltage', cols: 15, rows: 15, keys: 2, coins: 16, traps: 4, sentinels: 1, lasers: 1, collapse: 3, hunters: 0, powerups: 2, vaults: 1, braid: 0.06, time: 98, objective: 'allPowerups' },
  { id: 5, name: 'Echo Vault', cols: 15, rows: 15, keys: 2, coins: 18, traps: 5, sentinels: 2, lasers: 2, collapse: 3, hunters: 1, powerups: 3, vaults: 2, braid: 0.1, time: 108, objective: 'coins' },
  { id: 6, name: 'Zero Hour', cols: 17, rows: 17, keys: 2, coins: 20, traps: 5, sentinels: 2, lasers: 2, collapse: 4, hunters: 1, powerups: 3, vaults: 2, braid: 0.08, time: 120, objective: 'noDamage' },
  { id: 7, name: 'Fracture', cols: 17, rows: 17, keys: 3, coins: 22, traps: 6, sentinels: 2, lasers: 2, collapse: 4, hunters: 1, powerups: 3, vaults: 2, braid: 0.12, time: 130, objective: 'speed' },
  { id: 8, name: 'Blackout', cols: 19, rows: 19, keys: 3, coins: 24, traps: 7, sentinels: 3, lasers: 3, collapse: 5, hunters: 2, powerups: 3, vaults: 2, braid: 0.1, time: 142, objective: 'allPowerups' },
  { id: 9, name: 'The Lattice', cols: 19, rows: 19, keys: 3, coins: 26, traps: 8, sentinels: 3, lasers: 3, collapse: 5, hunters: 2, powerups: 3, vaults: 3, braid: 0.14, time: 152, objective: 'coins' },
  { id: 10, name: 'Deep Core', cols: 21, rows: 21, keys: 3, coins: 30, traps: 9, sentinels: 3, lasers: 4, collapse: 6, hunters: 2, powerups: 4, vaults: 3, braid: 0.12, time: 168, objective: 'noDamage' },
  { id: 11, name: 'Singularity', cols: 23, rows: 23, keys: 3, coins: 34, traps: 10, sentinels: 4, lasers: 4, collapse: 6, hunters: 3, powerups: 4, vaults: 3, braid: 0.15, time: 186, objective: 'speed' },
  { id: 12, name: 'Event Horizon', cols: 25, rows: 25, keys: 4, coins: 38, traps: 12, sentinels: 4, lasers: 5, collapse: 7, hunters: 3, powerups: 4, vaults: 4, braid: 0.18, time: 208, objective: 'coins' }
];

export const DAILY_LEVEL = {
  id: 'daily',
  name: 'Daily Challenge',
  cols: 21,
  rows: 21,
  keys: 3,
  coins: 28,
  traps: 7,
  sentinels: 3,
  lasers: 3,
  collapse: 5,
  hunters: 2,
  powerups: 4,
  vaults: 2,
  braid: 0.12,
  time: 172,
  objective: 'coins'
};

export function getLevel(levelId) {
  return LEVELS.find((level) => level.id === Number(levelId)) || null;
}

export function getObjective(level) {
  return OBJECTIVES[level.objective] || OBJECTIVES.coins;
}

/**
 * Build the complete, difficulty-adjusted spec handed to the world generator.
 * Campaign runs get a fresh seed; the daily challenge gets a deterministic one.
 */
export function buildLevelSpec(levelOrId, difficultyId = 'normal', options = {}) {
  const mode = options.mode || 'campaign';
  const level =
    mode === 'daily'
      ? DAILY_LEVEL
      : typeof levelOrId === 'object'
        ? levelOrId
        : getLevel(levelOrId);

  if (!level) throw new Error(`Unknown level: ${levelOrId}`);

  const effectiveDifficulty =
    mode === 'daily' ? DIFFICULTIES.normal : DIFFICULTIES[difficultyId] || DIFFICULTIES.normal;
  const dateKey = options.dateKey || null;
  const seed = options.seed ?? (mode === 'daily' && dateKey ? `daily:${dateKey}` : randomSeed());

  const timeLimit = Math.max(35, Math.round(level.time * effectiveDifficulty.timeScale));
  const traps = Math.max(0, Math.round(level.traps * effectiveDifficulty.trapScale));
  const sentinels = Math.max(0, level.sentinels + effectiveDifficulty.sentinelBonus);
  const lasers = Math.max(0, Math.round((level.lasers || 0) * (effectiveDifficulty.laserScale ?? effectiveDifficulty.trapScale)));
  const collapse = Math.max(0, Math.round((level.collapse || 0) * (effectiveDifficulty.collapseScale ?? effectiveDifficulty.trapScale)));
  const hunters = Math.max(0, (level.hunters || 0) + (effectiveDifficulty.hunterBonus || 0));
  const powerups = Math.max(1, Math.min(4, level.powerups));
  const objective = OBJECTIVES[level.objective] || OBJECTIVES.coins;

  return {
    id: mode === 'daily' ? 'daily' : level.id,
    levelIndex: mode === 'daily' ? 0 : level.id,
    name: level.name,
    subtitle: objective.label,
    mode,
    dateKey,
    seed,
    cols: level.cols,
    rows: level.rows,
    braid: level.braid,
    keys: level.keys,
    coins: level.coins,
    traps,
    sentinels,
    lasers,
    collapse,
    hunters,
    powerups,
    vaults: level.vaults,
    timeLimit,
    health: effectiveDifficulty.health,
    hints: effectiveDifficulty.hints,
    difficulty: effectiveDifficulty.id,
    difficultyLabel: effectiveDifficulty.label,
    scoreScale: effectiveDifficulty.scoreScale,
    timeBonus: effectiveDifficulty.timeBonus,
    trapTimePenalty: effectiveDifficulty.trapTimePenalty,
    trapScorePenalty: effectiveDifficulty.trapScorePenalty,
    objective: objective.id,
    objectiveLabel: objective.label,
    objectiveIcon: objective.icon
  };
}

export function getTotalCampaignLevels() {
  return LEVELS.length;
}
