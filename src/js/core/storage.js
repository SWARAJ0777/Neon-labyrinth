import { DIFFICULTY_IDS, SAVE_KEY, THEMES, TRAILS } from '../config.js';
import { clamp, deepClone } from './utils.js';

const THEME_IDS = new Set(THEMES.map((theme) => theme.id));
const TRAIL_IDS = new Set(TRAILS.map((trail) => trail.id));

export function createDefaultSave() {
  const unlocked = {};
  const completed = {};
  const stars = {};
  const bestScores = {};
  for (const id of DIFFICULTY_IDS) {
    unlocked[id] = 1;
    completed[id] = [];
    stars[id] = {};
    bestScores[id] = {};
  }
  return {
    version: 1,
    settings: {
      difficulty: 'normal',
      music: true,
      sfx: true,
      masterVolume: 0.65,
      musicVolume: 0.45,
      touchControls: 'auto',
      reducedMotion: false,
      motionTrail: true,
      colorblind: false,
      ghostReplay: true,
      gamepad: true
    },
    progress: {
      unlocked,
      completed,
      stars,
      bestScores,
      wallet: 0,
      ghosts: {},
      cosmetics: {
        owned: { theme: ['neon'], trail: ['classic'] },
        theme: 'neon',
        trail: 'classic'
      },
      stats: {
        bestOverall: 0,
        totalCoins: 0,
        totalLevels: 0,
        totalTime: 0,
        totalStars: 0,
        gamesPlayed: 0,
        perfectLevels: 0,
        flawlessClears: 0,
        expertClears: 0,
        speedClears: 0,
        allPowerupRuns: 0,
        dailyClears: 0,
        bestCombo: 0,
        ghostBeats: 0,
        nearMisses: 0,
        laserClears: 0,
        maxStreak: 0,
        cosmeticsOwned: 0
      },
      achievements: {},
      daily: {
        history: {},
        ghosts: {},
        lastPlayed: null
      }
    }
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Ghost paths are compact [time, x, y] triples; keep them small and sane. */
export function sanitizeGhost(value) {
  if (!isPlainObject(value)) return null;
  const path = [];
  const source = Array.isArray(value.path) ? value.path.slice(0, 5000) : [];
  for (const point of source) {
    if (!Array.isArray(point) || point.length < 3) continue;
    const t = Number(point[0]);
    const x = Math.round(Number(point[1]));
    const y = Math.round(Number(point[2]));
    if (!Number.isFinite(t) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (t < 0 || t > 7200 || x < 0 || y < 0 || x > 99 || y > 99) continue;
    path.push([Math.round(t * 1000) / 1000, x, y]);
  }
  if (path.length < 2) return null;
  const rawSeed = value.seed;
  const seed =
    typeof rawSeed === 'string' || (typeof rawSeed === 'number' && Number.isFinite(rawSeed))
      ? rawSeed
      : null;
  return {
    seed,
    time: Math.max(0, Number(value.time) || 0),
    score: Math.max(0, Math.round(Number(value.score) || 0)),
    path
  };
}

/** Merge stored values over defaults without letting a corrupt save break the game. */
function mergeWithDefaults(defaults, stored) {
  if (defaults === null) {
    return stored === undefined ? null : stored;
  }
  if (Array.isArray(defaults)) {
    return Array.isArray(stored) ? stored : [...defaults];
  }
  if (isPlainObject(defaults)) {
    const source = isPlainObject(stored) ? stored : {};
    const output = {};
    const keys = new Set([...Object.keys(defaults), ...Object.keys(source)]);
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(defaults, key)) {
        output[key] = mergeWithDefaults(defaults[key], source[key]);
      } else {
        // Map-like collections (stars, best scores, achievements, daily history)
        // start empty in the defaults. Preserve their stored entries so records
        // survive a reload; validateSave sanitises them afterwards.
        output[key] = deepClone(source[key]);
      }
    }
    return output;
  }
  return stored === undefined || typeof stored !== typeof defaults ? defaults : stored;
}

function validateSave(data) {
  const save = data;
  if (save.version !== 1) save.version = 1;

  if (!DIFFICULTY_IDS.includes(save.settings.difficulty)) save.settings.difficulty = 'normal';
  if (!['auto', 'always', 'off'].includes(save.settings.touchControls)) save.settings.touchControls = 'auto';
  save.settings.masterVolume = clamp(Number(save.settings.masterVolume) || 0, 0, 1);
  save.settings.musicVolume = clamp(Number(save.settings.musicVolume) || 0, 0, 1);
  for (const id of ['music', 'sfx', 'reducedMotion', 'motionTrail', 'colorblind', 'ghostReplay', 'gamepad']) {
    save.settings[id] = Boolean(save.settings[id]);
  }

  for (const difficulty of DIFFICULTY_IDS) {
    const unlocked = Number(save.progress.unlocked[difficulty]);
    save.progress.unlocked[difficulty] = clamp(Number.isFinite(unlocked) ? Math.round(unlocked) : 1, 1, 99);
    save.progress.completed[difficulty] = [
      ...new Set((save.progress.completed[difficulty] || []).map(Number).filter(Number.isFinite))
    ];
    const stars = {};
    for (const [key, value] of Object.entries(save.progress.stars[difficulty] || {})) {
      stars[key] = clamp(Math.round(Number(value) || 0), 0, 3);
    }
    save.progress.stars[difficulty] = stars;
    const best = {};
    for (const [key, value] of Object.entries(save.progress.bestScores[difficulty] || {})) {
      if (!isPlainObject(value)) continue;
      best[key] = {
        score: Math.max(0, Math.round(Number(value.score) || 0)),
        stars: clamp(Math.round(Number(value.stars) || 0), 0, 3),
        timeLeft: Math.max(0, Number(value.timeLeft) || 0),
        date: typeof value.date === 'string' ? value.date : ''
      };
    }
    save.progress.bestScores[difficulty] = best;
  }

  save.progress.wallet = clamp(Math.round(Number(save.progress.wallet) || 0), 0, 99_999_999);

  const ghosts = {};
  if (isPlainObject(save.progress.ghosts)) {
    for (const [key, value] of Object.entries(save.progress.ghosts)) {
      const ghost = sanitizeGhost(value);
      if (ghost) ghosts[key] = ghost;
    }
  }
  save.progress.ghosts = ghosts;

  const cosmetics = isPlainObject(save.progress.cosmetics) ? save.progress.cosmetics : {};
  const owned = isPlainObject(cosmetics.owned) ? cosmetics.owned : {};
  cosmetics.owned = {
    theme: [...new Set(Array.isArray(owned.theme) ? owned.theme : [])].filter((id) => THEME_IDS.has(id)),
    trail: [...new Set(Array.isArray(owned.trail) ? owned.trail : [])].filter((id) => TRAIL_IDS.has(id))
  };
  if (cosmetics.owned.theme.length === 0) cosmetics.owned.theme.push('neon');
  if (cosmetics.owned.trail.length === 0) cosmetics.owned.trail.push('classic');
  cosmetics.theme = THEME_IDS.has(cosmetics.theme) && cosmetics.owned.theme.includes(cosmetics.theme)
    ? cosmetics.theme
    : 'neon';
  cosmetics.trail = TRAIL_IDS.has(cosmetics.trail) && cosmetics.owned.trail.includes(cosmetics.trail)
    ? cosmetics.trail
    : 'classic';
  save.progress.cosmetics = cosmetics;

  for (const [key, value] of Object.entries(save.progress.stats)) {
    save.progress.stats[key] = Math.max(0, Number(value) || 0);
  }
  if (!isPlainObject(save.progress.achievements)) save.progress.achievements = {};
  for (const [key, value] of Object.entries(save.progress.achievements)) {
    if (!isPlainObject(value)) save.progress.achievements[key] = { date: '', name: '' };
  }
  if (!isPlainObject(save.progress.daily.history)) save.progress.daily.history = {};
  const dailyGhosts = {};
  if (isPlainObject(save.progress.daily.ghosts)) {
    for (const [key, value] of Object.entries(save.progress.daily.ghosts)) {
      const ghost = sanitizeGhost(value);
      if (ghost) dailyGhosts[key] = ghost;
    }
  }
  save.progress.daily.ghosts = dailyGhosts;
  if (typeof save.progress.daily.lastPlayed !== 'string') save.progress.daily.lastPlayed = null;
  save.progress.stats.cosmeticsOwned =
    cosmetics.owned.theme.length + cosmetics.owned.trail.length - 2;
  return save;
}

export class SaveManager {
  constructor(key = SAVE_KEY, storage = null) {
    this.key = key;
    this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    this.persistent = Boolean(this.storage);
    this.data = createDefaultSave();
    this.load();
  }

  load() {
    const defaults = createDefaultSave();
    if (!this.storage) {
      this.data = defaults;
      return this.data;
    }
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) {
        this.data = defaults;
        return this.data;
      }
      const parsed = JSON.parse(raw);
      this.data = validateSave(mergeWithDefaults(defaults, parsed));
    } catch (error) {
      console.warn('Neon Labyrinth: could not read save data, starting fresh.', error);
      this.data = defaults;
    }
    return this.data;
  }

  save() {
    if (!this.storage) return false;
    try {
      this.storage.setItem(this.key, JSON.stringify(this.data));
      return true;
    } catch (error) {
      console.warn('Neon Labyrinth: could not save progress.', error);
      return false;
    }
  }

  update(mutator) {
    const result = mutator(this.data);
    this.save();
    return result;
  }

  reset() {
    this.data = createDefaultSave();
    this.save();
    return this.data;
  }
}

export function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    }
  };
}

export { deepClone };
