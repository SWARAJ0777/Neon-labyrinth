/**
 * Global game configuration: difficulty tuning, power-ups, achievements.
 */
export const GAME_VERSION = '2.0.0';
export const SAVE_KEY = 'neon-labyrinth.save.v1';

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard', 'expert'];

export const DIFFICULTIES = {
  easy: {
    id: 'easy',
    label: 'Easy',
    tagline: 'Forgiving timers, extra hearts, more hints. Learn the grid.',
    timeScale: 1.3,
    trapScale: 0.55,
    laserScale: 0.5,
    collapseScale: 0.6,
    sentinelBonus: -1,
    hunterBonus: -1,
    health: 4,
    hints: 3,
    scoreScale: 0.85,
    timeBonus: 25,
    trapTimePenalty: 4,
    trapScorePenalty: 50
  },
  normal: {
    id: 'normal',
    label: 'Normal',
    tagline: 'The intended escape. Balanced traps, keys and countdown.',
    timeScale: 1,
    trapScale: 1,
    laserScale: 1,
    collapseScale: 1,
    sentinelBonus: 0,
    hunterBonus: 0,
    health: 3,
    hints: 2,
    scoreScale: 1,
    timeBonus: 20,
    trapTimePenalty: 5,
    trapScorePenalty: 75
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    tagline: 'Tighter clocks, more patrols and only two hearts.',
    timeScale: 0.9,
    trapScale: 1.35,
    laserScale: 1.3,
    collapseScale: 1.3,
    sentinelBonus: 1,
    hunterBonus: 0,
    health: 2,
    hints: 1,
    scoreScale: 1.3,
    timeBonus: 18,
    trapTimePenalty: 5,
    trapScorePenalty: 100
  },
  expert: {
    id: 'expert',
    label: 'Expert',
    tagline: 'One heart. Dense hazards. A single mistake ends the run.',
    timeScale: 0.78,
    trapScale: 1.75,
    laserScale: 1.65,
    collapseScale: 1.6,
    sentinelBonus: 2,
    hunterBonus: 1,
    health: 1,
    hints: 1,
    scoreScale: 1.6,
    timeBonus: 15,
    trapTimePenalty: 6,
    trapScorePenalty: 125
  }
};

export const POWERUPS = {
  shield: {
    id: 'shield',
    label: 'Shield',
    short: 'SHIELD',
    description: 'Blocks all trap damage for a short window.',
    icon: 'i-shield',
    color: '#4ff0ff',
    duration: 12
  },
  time: {
    id: 'time',
    label: 'Extra Time',
    short: 'TIME',
    description: 'Adds seconds to the countdown, up to the cap.',
    icon: 'i-clock',
    color: '#ffcc5c',
    duration: 0
  },
  speed: {
    id: 'speed',
    label: 'Speed Boost',
    short: 'SPEED',
    description: 'Move faster for a few seconds.',
    icon: 'i-bolt',
    color: '#8b6cff',
    duration: 8
  },
  detect: {
    id: 'detect',
    label: 'Trap Detection',
    short: 'DETECT',
    description: 'Reveals nearby trap timing and patrol routes.',
    icon: 'i-radar',
    color: '#7fffd4',
    duration: 12
  }
};

export const POWERUP_IDS = Object.keys(POWERUPS);

export const GAMEPLAY = {
  stepDuration: 0.115,
  speedFactor: 0.58,
  detectRadius: 7,
  maxTimeBonus: 30,
  invulnerability: 1.6,
  shieldInvulnerability: 0.7,
  hintDuration: 6.5,
  lowTimeThreshold: 20,
  criticalTimeThreshold: 10,
  objectiveBonus: 300,
  flawlessBonus: 400,
  starBonus: 100,
  timeBonusPerSecond: 8,
  // Flow / combo system
  comboWindow: 3.1,
  comboMax: 10,
  comboStep: 0.1,
  comboMilestone: 5,
  comboPeakBonus: 30,
  nearMissRadius: 1.35,
  nearMissBonus: 30,
  nearMissCooldown: 2.2,
  flowBonus: 260,
  // Ghost replay
  ghostBonus: 250,
  ghostMaxPoints: 5000,
  ghostLeadThreshold: 0.35,
  // Share cards
  shareSize: 1080
};

/**
 * Hazard tuning. Keep all timing in one place so the simulation and renderer
 * always agree on charge windows.
 */
export const HAZARDS = {
  laser: {
    period: 3.6,
    activeTime: 0.44,
    warningTime: 0.72,
    damagePenalty: 4,
    color: '#ff5a6e',
    warningColor: '#ff9f43'
  },
  collapse: {
    respawn: 6,
    warnTime: 0.75,
    color: '#8b6cff',
    dangerColor: '#ff5a6e'
  },
  hunter: {
    stepDuration: 0.72,
    thinkTime: 0.5,
    grace: 5,
    catchRadius: 0.62,
    color: '#ff4fd8'
  }
};

/** Cosmetic board themes. Prices are in persisted credits. */
export const THEMES = [
  {
    id: 'neon',
    name: 'Neon Grid',
    description: 'The original cyan and violet laboratory.',
    price: 0,
    accent: '#4ff0ff',
    accent2: '#8b6cff',
    floorA: '#081324',
    floorB: '#0a172a',
    wallA: '#1e3459',
    wallB: '#13223d',
    glow: 'rgba(79, 240, 255, 0.34)'
  },
  {
    id: 'ember',
    name: 'Ember Core',
    description: 'Molten orange plating and a burning horizon.',
    price: 120,
    accent: '#ff9f43',
    accent2: '#ff5a6e',
    floorA: '#1a0d08',
    floorB: '#23110a',
    wallA: '#4a2415',
    wallB: '#2a140c',
    glow: 'rgba(255, 159, 67, 0.36)'
  },
  {
    id: 'venom',
    name: 'Venom Vault',
    description: 'Toxic green corridors with a cold edge.',
    price: 180,
    accent: '#57f2a6',
    accent2: '#4ff0ff',
    floorA: '#06170f',
    floorB: '#081f15',
    wallA: '#173f2e',
    wallB: '#0d241c',
    glow: 'rgba(87, 242, 166, 0.32)'
  },
  {
    id: 'chrome',
    name: 'Ghost Chrome',
    description: 'A monochrome signal from a dead satellite.',
    price: 240,
    accent: '#e8f5ff',
    accent2: '#8b9bb4',
    floorA: '#0c121a',
    floorB: '#111925',
    wallA: '#2c3a4f',
    wallB: '#1b2636',
    glow: 'rgba(232, 245, 255, 0.3)'
  }
];

/** Cosmetic player trails. */
export const TRAILS = [
  { id: 'classic', name: 'Ion Trail', description: 'Soft cyan after-images.', price: 0, color: '#4ff0ff', style: 'dots' },
  { id: 'comet', name: 'Comet Tail', description: 'A golden streak that stretches with speed.', price: 90, color: '#ffcc5c', style: 'streak' },
  { id: 'ribbon', name: 'Void Ribbon', description: 'A violet ribbon that curls behind you.', price: 150, color: '#8b6cff', style: 'ribbon' },
  { id: 'spark', name: 'Ember Sparks', description: 'Scattered sparks that fade like embers.', price: 210, color: '#ff9f43', style: 'spark' }
];

export function getTheme(id) {
  return THEMES.find((theme) => theme.id === id) || THEMES[0];
}

export function getTrail(id) {
  return TRAILS.find((trail) => trail.id === id) || TRAILS[0];
}

export const ACHIEVEMENTS = [
  {
    id: 'first_escape',
    name: 'First Light',
    description: 'Escape your first maze.',
    icon: 'i-target',
    check: (p) => p.stats.totalLevels >= 1
  },
  {
    id: 'coin_hoarder',
    name: 'Coin Hoarder',
    description: 'Collect 100 coins across all runs.',
    icon: 'i-coin',
    check: (p) => p.stats.totalCoins >= 100
  },
  {
    id: 'three_star',
    name: 'Perfectionist',
    description: 'Earn 3 stars in a single sector.',
    icon: 'i-star',
    check: (p) => p.stats.perfectLevels >= 1
  },
  {
    id: 'maze_master',
    name: 'Maze Master',
    description: 'Clear 6 sectors.',
    icon: 'i-grid',
    check: (p) => p.stats.totalLevels >= 6
  },
  {
    id: 'expert_escape',
    name: 'Expert Escape',
    description: 'Clear any sector on Expert difficulty.',
    icon: 'i-skull',
    check: (p) => p.stats.expertClears >= 1
  },
  {
    id: 'flawless',
    name: 'Untouchable',
    description: 'Clear a sector without taking a single hit.',
    icon: 'i-shield',
    check: (p) => p.stats.flawlessClears >= 1
  },
  {
    id: 'speed_demon',
    name: 'Speed Demon',
    description: 'Finish a sector with at least 50% time remaining.',
    icon: 'i-bolt',
    check: (p) => p.stats.speedClears >= 1
  },
  {
    id: 'power_surge',
    name: 'Power Surge',
    description: 'Collect all four power-up types in one run.',
    icon: 'i-power',
    check: (p) => p.stats.allPowerupRuns >= 1
  },
  {
    id: 'daily_devotee',
    name: 'Daily Signal',
    description: 'Complete a daily challenge.',
    icon: 'i-calendar',
    check: (p) => p.stats.dailyClears >= 1
  },
  {
    id: 'combo_king',
    name: 'Flow State',
    description: 'Reach an 8x combo chain in a single run.',
    icon: 'i-flame',
    check: (p) => (p.stats.bestCombo || 0) >= 8
  },
  {
    id: 'ghost_rider',
    name: 'Ghost Rider',
    description: 'Beat your own best-run ghost.',
    icon: 'i-ghost',
    check: (p) => (p.stats.ghostBeats || 0) >= 1
  },
  {
    id: 'hazard_dancer',
    name: 'Hazard Dancer',
    description: 'Log 12 close calls without taking the hit.',
    icon: 'i-bolt',
    check: (p) => (p.stats.nearMisses || 0) >= 12
  },
  {
    id: 'streak_three',
    name: 'Triple Signal',
    description: 'Clear daily challenges three days in a row.',
    icon: 'i-calendar',
    check: (p) => (p.stats.maxStreak || 0) >= 3
  },
  {
    id: 'stylist',
    name: 'System Stylist',
    description: 'Own two cosmetic unlocks.',
    icon: 'i-shop',
    check: (p) => (p.stats.cosmeticsOwned || 0) >= 2
  }
];

export const OBJECTIVES = {
  coins: { id: 'coins', label: 'Collect every coin', icon: 'i-coin' },
  noDamage: { id: 'noDamage', label: 'Take no trap damage', icon: 'i-shield' },
  speed: { id: 'speed', label: 'Finish with 30% time left', icon: 'i-clock' },
  allPowerups: { id: 'allPowerups', label: 'Collect every power-up', icon: 'i-power' }
};
