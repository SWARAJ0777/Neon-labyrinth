import { GAMEPLAY, HAZARDS, POWERUPS, getTheme, getTrail } from '../config.js';
import { GameLoop } from '../core/engine.js';
import { clamp, keyOf, DIRECTIONS } from '../core/utils.js';
import {
  bfsPath,
  computeDistances,
  generateMaze,
  getLaserState,
  getTrapState,
  populateWorld
} from '../maze/generator.js';
import {
  compressGhostPath,
  createGhostPath,
  ghostMatchesWorld,
  normalizeGhostPath,
  recordGhostPoint,
  sampleGhostPath
} from './ghost.js';
import { GridMover } from './player.js';
import { comboMultiplier, computeFinalScore, computeStars, evaluateObjective } from './scoring.js';
import { MazeRenderer } from './renderer.js';

/**
 * Owns one active run: world state, player, timers, hazards, power-ups,
 * scoring and the animation loop. UI screens live entirely outside this class.
 */
export class MazeGame {
  constructor({ canvas, audio, settings, callbacks = {} }) {
    this.canvas = canvas;
    this.audio = audio;
    this.settings = settings || {};
    this.callbacks = callbacks;

    this.renderer = new MazeRenderer(canvas, this);
    this.loop = new GameLoop((dt) => this.frame(dt));

    this.state = 'idle';
    this.paused = false;
    this.spec = null;
    this.world = null;
    this.time = 0;
    this.remaining = 0;
    this.inputDirection = null;

    this.player = null;
    this.health = 0;
    this.maxHealth = 0;
    this.hints = 0;
    this.score = 0;
    this.baseScore = 0;
    this.coinsCollected = 0;
    this.keysCollected = 0;
    this.powerupsCollected = 0;
    this.powerupTypes = new Set();
    this.mistakes = 0;
    this.doorsOpened = 0;
    this.invulnerable = 0;
    this.effects = { shield: 0, speed: 0, detect: 0 };
    this.hintPath = null;
    this.hintTimer = 0;
    this.visited = new Set();
    this.trail = [];
    this.trailTimer = 0;
    this.particles = [];
    this.floaters = [];
    this.shake = 0;
    this.flash = 0;
    this.hudTimer = 0;
    this.lowWarned = false;
    this.criticalWarned = false;
    this.lastTickSecond = null;
    this.messageCooldown = 0;
    this.pendingTimer = 0;
    this.pendingGameOver = null;
    this.pendingStats = null;
    this.reportedComplete = false;

    this.coinsAt = new Map();
    this.keysAt = new Map();
    this.powerupsAt = new Map();
    this.trapsAt = new Map();
    this.doorsAt = new Map();
    this.lasersAt = new Map();
    this.collapseAt = new Map();
    this.sentinels = [];
    this.hunters = [];
    this.lastSafe = { x: 1, y: 1 };

    // Flow / combo state
    this.combo = 0;
    this.comboTimer = 0;
    this.comboPeak = 0;
    this.comboBonus = 0;
    this.comboMilestones = 0;
    this.flowScore = 0;
    this.nearMisses = 0;
    this.nearMissCooldown = 0;
    this.revisits = 0;

    // Ghost replay state
    this.ghost = null;
    this.ghostPath = [];
    this.ghostTimes = null;
    this.ghostBeaten = false;
    this.ghostLead = null;
    this.ghostAheadAnnounced = false;

    // Damage attribution for end-of-run stats and achievements.
    this.damageBy = { spike: 0, sentinel: 0, laser: 0, hunter: 0 };

    // Cosmetics
    this.theme = getTheme('neon');
    this.trailStyle = getTrail('classic');
  }

  get isPlaying() {
    return this.state === 'playing' && !this.paused;
  }

  setCallbacks(callbacks) {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  setSettings(settings) {
    this.settings = settings;
  }

  /** Applies the currently equipped board theme and movement trail. */
  setCosmetics({ theme, trail } = {}) {
    this.theme = getTheme(theme);
    this.trailStyle = getTrail(trail);
    this.renderer.setTheme(this.theme);
  }

  /** Generate a fresh solvable world and begin a run. */
  start(config) {
    const spec = config.spec;
    if (!spec) throw new Error('start() requires a level spec');

    let world = null;
    let attemptSpec = spec;
    let lastError = null;
    let shareSeed = spec.seed;
    for (let attempt = 0; attempt < 7; attempt += 1) {
      const seed =
        attempt === 0
          ? spec.seed
          : typeof spec.seed === 'string'
            ? `${spec.seed}:retry:${attempt}`
            : (Number(spec.seed) ^ (attempt * 0x9e3779b9)) >>> 0;
      try {
        const maze = generateMaze({
          cols: spec.cols,
          rows: spec.rows,
          seed,
          braid: spec.braid
        });
        world = populateWorld({
          grid: maze.grid,
          cols: maze.cols,
          rows: maze.rows,
          seed: maze.seed,
          spec
        });
        // `maze.seed` is the resolved numeric seed used for the world; keep the
        // original input around so seed links can rebuild the identical maze.
        shareSeed = seed;
        attemptSpec = { ...spec, seed: maze.seed, shareSeed };
        break;
      } catch (error) {
        lastError = error;
        console.warn(`Neon Labyrinth: maze generation attempt ${attempt + 1} failed — retrying.`, error);
      }
    }
    if (!world) throw lastError || new Error('Could not generate a playable maze');

    this.spec = attemptSpec;
    this.world = world;
    this.config = config;
    this.state = 'playing';
    this.paused = false;
    this.time = 0;
    this.remaining = spec.timeLimit;
    this.maxTime = spec.timeLimit + GAMEPLAY.maxTimeBonus;
    this.health = spec.health;
    this.maxHealth = spec.health;
    this.hints = spec.hints;
    this.score = 0;
    this.baseScore = 0;
    this.coinsCollected = 0;
    this.keysCollected = 0;
    this.powerupsCollected = 0;
    this.powerupTypes = new Set();
    this.mistakes = 0;
    this.doorsOpened = 0;
    this.invulnerable = 0;
    this.effects = { shield: 0, speed: 0, detect: 0 };
    this.hintPath = null;
    this.hintTimer = 0;
    this.visited = new Set([keyOf(world.start.x, world.start.y)]);
    this.trail = [];
    this.trailTimer = 0;
    this.particles = [];
    this.floaters = [];
    this.shake = 0;
    this.flash = 0;
    this.hudTimer = 0;
    this.lowWarned = false;
    this.criticalWarned = false;
    this.lastTickSecond = null;
    this.messageCooldown = 0;
    this.pendingTimer = 0;
    this.pendingGameOver = null;
    this.pendingStats = null;
    this.reportedComplete = false;
    this.inputDirection = null;
    this.lastSafe = { ...world.start };

    this.combo = 0;
    this.comboTimer = 0;
    this.comboPeak = 0;
    this.comboBonus = 0;
    this.comboMilestones = 0;
    this.flowScore = 0;
    this.nearMisses = 0;
    this.nearMissCooldown = 0;
    this.revisits = 0;
    this.ghostBeaten = false;
    this.ghostLead = null;
    this.ghostAheadAnnounced = false;
    this.damageBy = { spike: 0, sentinel: 0, laser: 0, hunter: 0 };
    this.ghostPath = createGhostPath(world.start);
    this.ghost = null;
    this.ghostTimes = null;

    if (config.ghost) {
      const candidate = normalizeGhostPath(config.ghost);
      if (candidate && ghostMatchesWorld(candidate, world)) {
        this.ghost = candidate;
        this.ghostTimes = new Map();
        for (const point of candidate.path) {
          const key = keyOf(point.x, point.y);
          if (!this.ghostTimes.has(key)) this.ghostTimes.set(key, point.t);
        }
      }
    }
    if (config.cosmetics) this.setCosmetics(config.cosmetics);

    this.player = new GridMover(world.start.x, world.start.y, {
      stepDuration: GAMEPLAY.stepDuration
    });

    this.coinsAt = new Map();
    this.keysAt = new Map();
    this.powerupsAt = new Map();
    this.trapsAt = new Map();
    this.doorsAt = new Map();
    this.lasersAt = new Map();
    this.collapseAt = new Map();
    for (const coin of world.coins) {
      const key = keyOf(coin.x, coin.y);
      const list = this.coinsAt.get(key) || [];
      list.push(coin);
      this.coinsAt.set(key, list);
    }
    for (const key of world.keys) this.keysAt.set(keyOf(key.x, key.y), key);
    for (const powerup of world.powerups) this.powerupsAt.set(keyOf(powerup.x, powerup.y), powerup);
    for (const trap of world.traps) this.trapsAt.set(keyOf(trap.x, trap.y), trap);
    for (const door of world.doors) this.doorsAt.set(keyOf(door.x, door.y), door);
    for (const laser of world.lasers || []) this.lasersAt.set(keyOf(laser.x, laser.y), laser);
    for (const tile of world.collapse || []) {
      this.collapseAt.set(keyOf(tile.x, tile.y), { tile, state: 'solid', timer: 0 });
    }

    this.hunters = (world.hunters || []).map((hunter) => ({
      ...hunter,
      cellX: hunter.x,
      cellY: hunter.y,
      spawnX: hunter.x,
      spawnY: hunter.y,
      from: { x: hunter.x, y: hunter.y },
      to: { x: hunter.x, y: hunter.y },
      progress: 0,
      moving: false,
      think: HAZARDS.hunter.thinkTime + Math.random() * 0.4,
      stun: 0,
      x: hunter.x,
      y: hunter.y
    }));

    this.sentinels = world.sentinels.map((sentinel) => {
      const copy = {
        ...sentinel,
        route: sentinel.route.map((cell) => ({ ...cell })),
        x: sentinel.route[0].x,
        y: sentinel.route[0].y
      };
      this.updateSentinelPosition(copy);
      return copy;
    });

    this.audio?.duck(false);
    this.audio?.play('start');
    this.renderer.setWorld(world, attemptSpec);
    this.renderer.resize();
    this.loop.start();
    this.emitHud(true);
    this.renderer.render(0);
    return { world, spec: attemptSpec };
  }

  frame(dt) {
    if (this.state === 'playing') {
      if (!this.paused) {
        this.update(dt);
        this.renderer.render(dt);
      }
    } else if (this.state === 'ending') {
      this.updateVisuals(dt);
      this.pendingTimer -= dt;
      this.renderer.render(dt);
      if (this.pendingTimer <= 0) {
        this.gameOver(this.pendingGameOver || 'unknown');
      }
    } else if (this.state === 'endingComplete') {
      this.updateVisuals(dt);
      this.pendingTimer -= dt;
      this.renderer.render(dt);
      if (this.pendingTimer <= 0 && !this.reportedComplete) {
        this.reportedComplete = true;
        this.callbacks.onComplete?.(this.pendingStats);
      }
    } else if (this.state === 'over' || this.state === 'complete') {
      this.updateVisuals(dt);
      this.renderer.render(dt);
    }
  }

  update(dt) {
    this.time += dt;
    this.remaining = Math.max(0, this.remaining - dt);
    this.invulnerable = Math.max(0, this.invulnerable - dt);
    this.messageCooldown = Math.max(0, this.messageCooldown - dt);
    this.nearMissCooldown = Math.max(0, this.nearMissCooldown - dt);
    this.hintTimer = Math.max(0, this.hintTimer - dt);
    if (this.hintTimer <= 0 && this.hintPath) this.hintPath = null;

    this.updateCombo(dt);
    this.updateEffects(dt);
    this.updateSentinels(dt);
    this.updateHunters(dt);
    this.updatePlayer(dt);
    this.updateCollapse(dt);
    this.checkStandingHazard();
    this.checkLaserCrossing();
    this.checkNearMisses();
    this.updateGhostLead();
    this.updateVisuals(dt);
    this.checkTimeWarnings();

    if (this.remaining <= 0) {
      this.beginGameOver('time');
      return;
    }

    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.1;
      this.emitHud();
    }
  }

  updateCombo(dt) {
    if (this.comboTimer <= 0) return;
    this.comboTimer = Math.max(0, this.comboTimer - dt);
    if (this.comboTimer === 0 && this.combo > 0) {
      this.combo = 0;
      this.hudTimer = 0;
      this.emitHud();
    }
  }

  /** Extends (or starts) the flow chain. Points are multiplied in addScore(). */
  registerCombo(cell = null) {
    this.combo = Math.min(GAMEPLAY.comboMax, this.combo + 1);
    this.comboTimer = GAMEPLAY.comboWindow;
    this.comboPeak = Math.max(this.comboPeak, this.combo);
    if (this.combo >= GAMEPLAY.comboMilestone && this.combo % GAMEPLAY.comboMilestone === 0) {
      const bonus = Math.round(
        GAMEPLAY.comboPeakBonus * (this.combo / GAMEPLAY.comboMilestone) * this.spec.scoreScale
      );
      this.comboBonus += bonus;
      this.score += bonus;
      this.comboMilestones += 1;
      this.audio?.play('combo');
      const x = cell?.x ?? this.player?.cellX ?? 1;
      const y = cell?.y ?? this.player?.cellY ?? 1;
      this.spawnFloat(`${this.combo}x FLOW`, x, y - 0.25, '#ff9f43');
    }
    this.hudTimer = 0;
  }

  breakCombo() {
    if (this.combo === 0 && this.comboTimer === 0) return;
    this.combo = 0;
    this.comboTimer = 0;
    this.hudTimer = 0;
  }

  updateCollapse(dt) {
    if (this.collapseAt.size === 0) return;
    for (const entry of this.collapseAt.values()) {
      if (entry.state === 'solid') continue;
      entry.timer -= dt;
      if (entry.timer > 0) continue;
      if (entry.state === 'warning') {
        entry.state = 'gone';
        entry.timer = entry.tile.respawn;
        this.audio?.play('collapse');
      } else {
        entry.state = 'solid';
        entry.timer = 0;
        this.spawnBurst(entry.tile.x, entry.tile.y, '#8b6cff', 6);
        this.audio?.play('rebuild');
      }
    }
  }

  updateHunters(dt) {
    if (!this.hunters.length || !this.player || this.state !== 'playing') return;
    const active = this.time >= HAZARDS.hunter.grace;
    const passable = (x, y) => {
      const key = keyOf(x, y);
      const door = this.doorsAt.get(key);
      if (door && !door.open) return false;
      const collapse = this.collapseAt.get(key);
      if (collapse && collapse.state === 'gone') return false;
      return true;
    };

    for (const hunter of this.hunters) {
      if (hunter.stun > 0) {
        hunter.stun = Math.max(0, hunter.stun - dt);
        continue;
      }
      if (!active) continue;

      if (!hunter.moving) {
        hunter.think -= dt;
        if (hunter.think <= 0) {
          hunter.think = HAZARDS.hunter.thinkTime + Math.random() * 0.35;
          const route = bfsPath(
            this.world.grid,
            { x: hunter.cellX, y: hunter.cellY },
            { x: this.player.cellX, y: this.player.cellY },
            passable
          );
          hunter.route = route;
          if (route && route.length > 1) {
            hunter.from = { x: hunter.cellX, y: hunter.cellY };
            hunter.to = { x: route[1].x, y: route[1].y };
            hunter.progress = 0;
            hunter.moving = true;
          }
        }
      }

      if (hunter.moving) {
        hunter.progress = Math.min(1, hunter.progress + dt / hunter.stepDuration);
        hunter.x = hunter.from.x + (hunter.to.x - hunter.from.x) * hunter.progress;
        hunter.y = hunter.from.y + (hunter.to.y - hunter.from.y) * hunter.progress;
        if (hunter.progress >= 1) {
          hunter.cellX = hunter.to.x;
          hunter.cellY = hunter.to.y;
          hunter.x = hunter.cellX;
          hunter.y = hunter.cellY;
          hunter.moving = false;
          hunter.progress = 0;
        }
      }

      if (this.invulnerable > 0) continue;
      const distance = Math.hypot(
        this.player.renderX - hunter.x,
        this.player.renderY - hunter.y
      );
      if (distance < HAZARDS.hunter.catchRadius) {
        this.stunHunter(hunter);
        this.takeDamage('hunter');
        break;
      }
    }
  }

  stunHunter(hunter) {
    hunter.cellX = hunter.spawnX ?? hunter.cellX;
    hunter.cellY = hunter.spawnY ?? hunter.cellY;
    hunter.from = { x: hunter.cellX, y: hunter.cellY };
    hunter.to = { x: hunter.cellX, y: hunter.cellY };
    hunter.x = hunter.cellX;
    hunter.y = hunter.cellY;
    hunter.progress = 0;
    hunter.moving = false;
    hunter.route = null;
    hunter.think = 1.2;
    hunter.stun = 1.6;
  }

  checkLaserCrossing() {
    if (!this.player || this.invulnerable > 0 || this.state !== 'playing') return;
    for (const laser of this.lasersAt.values()) {
      const state = getLaserState(laser, this.time);
      if (!state.active) continue;
      const distance = Math.hypot(
        this.player.renderX - laser.x,
        this.player.renderY - laser.y
      );
      if (distance < 0.42) {
        this.takeDamage('laser');
        return;
      }
    }
  }

  checkNearMisses() {
    if (!this.player || this.state !== 'playing' || this.invulnerable > 0) return;
    if (this.nearMissCooldown > 0) return;
    const px = this.player.renderX;
    const py = this.player.renderY;
    const radius = GAMEPLAY.nearMissRadius;

    let source = null;
    for (const trap of this.trapsAt.values()) {
      if (!getTrapState(trap, this.time).active) continue;
      const distance = Math.hypot(px - trap.x, py - trap.y);
      if (distance > 0.3 && distance <= radius) {
        source = trap;
        break;
      }
    }
    if (!source) {
      for (const laser of this.lasersAt.values()) {
        if (!getLaserState(laser, this.time).active) continue;
        const distance = Math.hypot(px - laser.x, py - laser.y);
        if (distance > 0.3 && distance <= radius) {
          source = laser;
          break;
        }
      }
    }
    if (!source) {
      for (const sentinel of this.sentinels) {
        if (Math.hypot(px - sentinel.x, py - sentinel.y) <= radius) {
          source = sentinel;
          break;
        }
      }
    }
    if (!source) {
      for (const hunter of this.hunters) {
        if (Math.hypot(px - hunter.x, py - hunter.y) <= radius + 0.2) {
          source = hunter;
          break;
        }
      }
    }
    if (source) this.awardNearMiss(source.x, source.y);
  }

  awardNearMiss(x, y) {
    this.nearMissCooldown = GAMEPLAY.nearMissCooldown;
    this.nearMisses += 1;
    const points = Math.round(
      GAMEPLAY.nearMissBonus * this.spec.scoreScale * comboMultiplier(this.combo)
    );
    this.flowScore += points;
    this.score += points;
    this.audio?.play('nearMiss');
    this.spawnFloat(`CLOSE +${points}`, x, y, '#57f2a6');
    this.hudTimer = 0;
  }

  updateGhostLead() {
    this.ghostLead = null;
    if (!this.ghost || !this.ghostTimes || !this.player) return;
    const timestamp = this.ghostTimes.get(keyOf(this.player.cellX, this.player.cellY));
    if (timestamp === undefined) return;
    this.ghostLead = timestamp - this.time;
    if (
      !this.ghostAheadAnnounced &&
      this.ghostLead >= GAMEPLAY.ghostLeadThreshold &&
      this.time > 1
    ) {
      this.ghostAheadAnnounced = true;
      this.ghostBeaten = true;
      this.audio?.play('ghost');
      this.spawnFloat('AHEAD OF GHOST', this.player.cellX, this.player.cellY, '#a78bfa');
      this.notify('You are ahead of the ghost — hold the pace!', 'info', 0.5);
    }
  }

  /** Current ghost position for the renderer, or null when disabled/absent. */
  getGhostPosition() {
    if (!this.ghost || this.settings.ghostReplay === false) return null;
    return sampleGhostPath(this.ghost.path, this.time);
  }

  updateEffects(dt) {
    let changed = false;
    for (const type of ['shield', 'speed', 'detect']) {
      if (this.effects[type] > 0) {
        const before = this.effects[type];
        this.effects[type] = Math.max(0, this.effects[type] - dt);
        if (this.effects[type] === 0 && before > 0) {
          changed = true;
          if (type === 'shield') {
            this.audio?.play('shieldBreak');
            this.notify('Shield depleted.', 'info', 0.5);
          }
          if (type === 'speed') {
            this.player.setStepDuration(GAMEPLAY.stepDuration);
            this.notify('Speed boost ended.', 'info', 0.5);
          }
          if (type === 'detect') {
            this.notify('Trap detection offline.', 'info', 0.5);
          }
        }
      }
    }
    if (this.effects.speed > 0) {
      this.player.setStepDuration(GAMEPLAY.stepDuration * GAMEPLAY.speedFactor);
    }
    if (changed) {
      this.hudTimer = 0;
      this.emitHud();
    }
  }

  updateSentinels(dt) {
    for (const sentinel of this.sentinels) {
      const length = sentinel.route.length;
      if (length < 2) continue;
      sentinel.progress += sentinel.dir * sentinel.speed * dt;
      if (sentinel.progress >= length - 1) {
        sentinel.progress = length - 1;
        sentinel.dir = -1;
      } else if (sentinel.progress <= 0) {
        sentinel.progress = 0;
        sentinel.dir = 1;
      }
      this.updateSentinelPosition(sentinel);
    }

    if (!this.player || this.invulnerable > 0 || this.state !== 'playing') return;
    const playerPos = this.player.position;
    for (const sentinel of this.sentinels) {
      const distance = Math.hypot(playerPos.x - sentinel.x, playerPos.y - sentinel.y);
      if (distance < 0.44) {
        this.takeDamage('sentinel');
        break;
      }
    }
  }

  updateSentinelPosition(sentinel) {
    const length = sentinel.route.length;
    if (length === 0) return;
    const clamped = clamp(sentinel.progress, 0, length - 1);
    const index = Math.min(length - 1, Math.floor(clamped));
    const nextIndex = Math.min(length - 1, index + 1);
    const fraction = clamped - index;
    const a = sentinel.route[index];
    const b = sentinel.route[nextIndex];
    sentinel.x = a.x + (b.x - a.x) * fraction;
    sentinel.y = a.y + (b.y - a.y) * fraction;
  }

  updatePlayer(dt) {
    if (!this.player) return;
    if (!this.player.isMoving && this.inputDirection) {
      const dir = DIRECTIONS[this.inputDirection];
      if (dir) this.attemptMove(dir);
    }

    const arrival = this.player.update(dt);
    if (arrival) this.handleArrival(arrival);

    if (this.player.isMoving && this.settings.motionTrail !== false) {
      this.trailTimer -= dt;
      if (this.trailTimer <= 0) {
        this.trailTimer = 0.045;
        this.trail.push({
          x: this.player.renderX,
          y: this.player.renderY,
          life: 0.46,
          max: 0.46
        });
      }
    }

    if (this.state === 'playing' && !this.player.isMoving && this.inputDirection) {
      const dir = DIRECTIONS[this.inputDirection];
      if (dir) this.attemptMove(dir);
    }
  }

  setDirection(directionName) {
    this.inputDirection = directionName || null;
    if (this.state !== 'playing' || this.paused || !this.player || this.player.isMoving) return;
    const dir = DIRECTIONS[this.inputDirection];
    if (dir) this.attemptMove(dir);
  }

  /** One-shot movement for a swipe gesture. */
  tryStep(directionName) {
    if (this.state !== 'playing' || this.paused || !this.player || this.player.isMoving) return false;
    const dir = DIRECTIONS[directionName];
    return dir ? this.attemptMove(dir) : false;
  }

  attemptMove(dir) {
    if (!this.player || this.player.isMoving || this.state !== 'playing' || this.paused) return false;
    const targetX = this.player.cellX + dir.dx;
    const targetY = this.player.cellY + dir.dy;
    if (!this.world) return false;
    if (this.world.grid[targetY]?.[targetX] !== 0) return false;

    const door = this.doorsAt.get(keyOf(targetX, targetY));
    if (door && !door.open) {
      if (this.keysCollected > 0) {
        this.unlockDoor(door);
      } else {
        this.notify('Vault door sealed. Find a key first.', 'danger', 1.1);
        this.audio?.play('locked');
        return false;
      }
    }

    const collapse = this.collapseAt.get(keyOf(targetX, targetY));
    if (collapse && collapse.state === 'gone') {
      this.notify('Floor collapsed — it is rebuilding. Take another route.', 'danger', 1.2);
      this.audio?.play('locked');
      return false;
    }

    return this.player.tryStart(dir.dx, dir.dy);
  }

  handleArrival({ from, to }) {
    const key = keyOf(to.x, to.y);
    if (this.visited.has(key)) this.revisits += 1;
    else this.visited.add(key);

    // Leaving a fragile tile starts its collapse timer.
    const departed = this.collapseAt.get(keyOf(from.x, from.y));
    if (departed && departed.state === 'solid' && (from.x !== to.x || from.y !== to.y)) {
      departed.state = 'warning';
      departed.timer = HAZARDS.collapse.warnTime;
    }
    const landed = this.collapseAt.get(key);
    if (landed) {
      landed.state = 'solid';
      landed.timer = 0;
    }

    const trap = this.trapsAt.get(key);
    if (trap) {
      const state = getTrapState(trap, this.time);
      if (state.active) {
        this.takeDamage('spike', from);
        return;
      }
    }

    const laser = this.lasersAt.get(key);
    if (laser) {
      const state = getLaserState(laser, this.time);
      if (state.active) {
        this.takeDamage('laser', from);
        return;
      }
    }

    const door = this.doorsAt.get(key);
    if (door && !door.open) {
      // Doors are normally opened in attemptMove; this is a safety fallback.
      if (this.keysCollected > 0) this.unlockDoor(door);
      else {
        this.player.snapTo(from.x, from.y);
        return;
      }
    }

    this.collectAt(to);
    recordGhostPoint(this.ghostPath, this.time, to.x, to.y);

    if (this.world.exit.x === to.x && this.world.exit.y === to.y) {
      this.handleExit();
    }

    const currentTrap = this.trapsAt.get(key);
    if (!currentTrap) this.lastSafe = { ...to };
    this.emitHud();
  }

  collectAt(cell) {
    const key = keyOf(cell.x, cell.y);
    const gameKey = this.keysAt.get(key);
    const powerup = this.powerupsAt.get(key);
    const coins = this.coinsAt.get(key);
    const hasPickup = Boolean(gameKey || powerup || (coins && coins.length > 0));
    if (hasPickup) this.registerCombo(cell);

    if (gameKey) {
      gameKey.collected = true;
      this.keysAt.delete(key);
      this.keysCollected += 1;
      this.addScore(150, cell, 'KEY');
      this.audio?.play('key');
      this.spawnBurst(cell.x, cell.y, '#ffcc5c', 14);
      this.spawnFloat('KEY FOUND', cell.x, cell.y, '#ffcc5c');
      const remaining = this.world.totalKeys - this.keysCollected;
      if (remaining > 0) {
        this.notify(`Key ${this.keysCollected}/${this.world.totalKeys} secured. ${remaining} remaining.`, 'gold', 0.4);
      } else {
        this.notify('All keys secured — the exit portal is open.', 'gold', 0.2);
      }
      this.hudTimer = 0;
    }

    if (powerup) {
      this.powerupsAt.delete(key);
      this.collectPowerup(powerup, cell);
    }

    if (coins && coins.length > 0) {
      this.coinsAt.delete(key);
      for (const coin of coins) {
        if (coin.collected) continue;
        coin.collected = true;
        this.coinsCollected += 1;
        this.addScore(50, cell, '');
        this.spawnBurst(cell.x, cell.y, '#ffcc5c', 4);
      }
      this.audio?.play('coin');
      if (this.coinsCollected >= this.world.totalCoins) {
        this.notify('Every coin collected. Perfect haul!', 'gold', 0.2);
      }
      this.hudTimer = 0;
    }
  }

  collectPowerup(powerup, cell) {
    const config = POWERUPS[powerup.type];
    if (!config) return;
    this.powerupsCollected += 1;
    this.powerupTypes.add(powerup.type);
    this.addScore(100, cell, '');
    this.spawnBurst(cell.x, cell.y, config.color, 16);

    switch (powerup.type) {
      case 'shield':
        // Refreshing does not stack durations; it resets to the configured cap.
        this.effects.shield = Math.max(this.effects.shield, config.duration);
        this.audio?.play('shield');
        this.notify('Shield online — trap damage blocked for 12s.', 'info', 0.2);
        this.spawnFloat('SHIELD', cell.x, cell.y, config.color);
        break;
      case 'speed':
        this.effects.speed = Math.max(this.effects.speed, config.duration);
        this.player.setStepDuration(GAMEPLAY.stepDuration * GAMEPLAY.speedFactor);
        this.audio?.play('speed');
        this.notify('Speed boost engaged for 8s.', 'info', 0.2);
        this.spawnFloat('SPEED', cell.x, cell.y, config.color);
        break;
      case 'detect':
        this.effects.detect = Math.max(this.effects.detect, config.duration);
        this.audio?.play('detect');
        this.notify('Trap detection online — hazards revealed.', 'info', 0.2);
        this.spawnFloat('DETECT', cell.x, cell.y, config.color);
        break;
      case 'time': {
        const before = this.remaining;
        this.remaining = Math.min(this.maxTime, this.remaining + this.spec.timeBonus);
        const gained = Math.round(this.remaining - before);
        this.audio?.play('powerup');
        this.notify(`+${gained}s added to the countdown.`, 'gold', 0.2);
        this.spawnFloat(`+${gained}s`, cell.x, cell.y, config.color);
        break;
      }
      default:
        break;
    }
    this.hudTimer = 0;
    this.emitHud();
  }

  unlockDoor(door) {
    if (door.open) return;
    door.open = true;
    this.doorsOpened += 1;
    this.registerCombo(door);
    this.addScore(200, door, 'VAULT');
    this.audio?.play('door');
    this.spawnBurst(door.x, door.y, '#4ff0ff', 20);
    this.spawnFloat('VAULT OPEN', door.x, door.y, '#4ff0ff');
    this.notify('Vault door unlocked. Bonus coins inside.', 'info', 0.3);
    this.hudTimer = 0;
    this.emitHud();
  }

  handleExit() {
    if (this.keysCollected >= this.world.totalKeys) {
      this.completeLevel();
    } else {
      this.notify(
        `The exit is sealed. ${this.world.totalKeys - this.keysCollected} key${this.world.totalKeys - this.keysCollected === 1 ? '' : 's'} still missing.`,
        'danger',
        1.3
      );
      this.audio?.play('locked');
    }
  }

  checkStandingHazard() {
    if (!this.player || this.player.isMoving || this.state !== 'playing') return;
    const key = keyOf(this.player.cellX, this.player.cellY);
    const trap = this.trapsAt.get(key);
    if (trap) {
      const state = getTrapState(trap, this.time);
      if (state.active && this.invulnerable <= 0) {
        this.takeDamage('spike', null, true);
        return;
      }
    }
    const laser = this.lasersAt.get(key);
    if (laser) {
      const state = getLaserState(laser, this.time);
      if (state.active && this.invulnerable <= 0) {
        this.takeDamage('laser', null, true);
      }
    }
  }

  takeDamage(source, from = null, standing = false) {
    if (this.state !== 'playing' || this.invulnerable > 0) return 'ignored';
    const cell = this.player
      ? { x: this.player.cellX, y: this.player.cellY }
      : { x: 1, y: 1 };

    if (this.effects.shield > 0) {
      this.invulnerable = GAMEPLAY.shieldInvulnerability;
      this.shake = 0.35;
      this.spawnBurst(cell.x, cell.y, '#4ff0ff', 18);
      this.spawnFloat('BLOCKED', cell.x, cell.y, '#4ff0ff');
      this.audio?.play('shield');
      this.emitHud();
      return 'blocked';
    }

    this.health -= 1;
    this.mistakes += 1;
    if (this.damageBy[source] !== undefined) this.damageBy[source] += 1;
    this.breakCombo();
    this.remaining = Math.max(0, this.remaining - this.spec.trapTimePenalty);
    this.score = Math.max(0, this.score - this.spec.trapScorePenalty);
    this.baseScore = Math.max(0, this.baseScore - this.spec.trapScorePenalty);
    this.invulnerable = GAMEPLAY.invulnerability;
    this.shake = 1;
    this.flash = 1;
    this.audio?.play('hit');
    this.spawnBurst(cell.x, cell.y, '#ff5a6e', 26);
    this.spawnFloat(`-${this.spec.trapTimePenalty}s`, cell.x, cell.y, '#ff5a6e');
    this.callbacks.onEvent?.({ type: 'damage', source });
    const messages = {
      sentinel: 'Sentinel strike! Time and score lost.',
      laser: 'Laser gate seared you! Time and score lost.',
      hunter: 'Hunter drone caught you! Time and score lost.',
      spike: 'Pulse trap hit! Time and score lost.'
    };
    this.notify(messages[source] || 'Hazard hit! Time and score lost.', 'danger', 0.5);

    if (this.health <= 0) {
      this.player?.cancelStep();
      this.beginGameOver('health');
      return 'fatal';
    }

    const respawn = this.pickRespawn(from, standing);
    if (respawn && this.player) {
      this.spawnBurst(this.player.cellX, this.player.cellY, '#8b6cff', 10);
      this.player.snapTo(respawn.x, respawn.y);
      this.visited.add(keyOf(respawn.x, respawn.y));
      recordGhostPoint(this.ghostPath, this.time, respawn.x, respawn.y);
      this.lastSafe = { ...respawn };
    }
    this.hudTimer = 0;
    this.emitHud();
    return 'hit';
  }

  pickRespawn(from, standing) {
    const candidates = [];
    if (from) candidates.push(from);
    if (!standing && this.player) candidates.push({ x: this.player.cellX, y: this.player.cellY });
    candidates.push(this.lastSafe);
    candidates.push(this.world.start);
    for (const cell of candidates) {
      if (!cell) continue;
      if (this.world.grid[cell.y]?.[cell.x] !== 0) continue;
      const key = keyOf(cell.x, cell.y);
      if (this.trapsAt.has(key)) continue;
      const collapse = this.collapseAt.get(key);
      if (collapse && collapse.state !== 'solid') continue;
      const laser = this.lasersAt.get(key);
      if (laser && getLaserState(laser, this.time).active) continue;
      const hunterNear = this.hunters.some(
        (hunter) => Math.hypot(hunter.x - cell.x, hunter.y - cell.y) < 2.2
      );
      if (hunterNear) continue;
      return { x: cell.x, y: cell.y };
    }
    return { ...this.world.start };
  }

  addScore(amount, cell, label = '', { combo = true } = {}) {
    const base = Math.round(amount * this.spec.scoreScale);
    if (base <= 0) return 0;
    const multiplier = combo ? comboMultiplier(this.combo) : 1;
    const points = Math.round(base * multiplier);
    this.baseScore += base;
    this.score += points;
    this.comboBonus += points - base;
    if (cell) {
      this.spawnFloat(
        `+${points}`,
        cell.x + 0.25,
        cell.y - 0.1,
        label === 'KEY' ? '#ffcc5c' : multiplier > 1 ? '#ff9f43' : '#e8f5ff'
      );
    }
    return points;
  }

  activateHint() {
    if (this.state !== 'playing' || this.paused) return false;
    if (this.hints <= 0) {
      this.notify('No hints remaining this sector.', 'danger', 1);
      this.audio?.play('locked');
      return false;
    }
    if (!this.player) return false;

    const origin = { x: this.player.cellX, y: this.player.cellY };
    const distances = computeDistances(this.world.grid, origin);
    const uncollectedKeys = [...this.keysAt.values()];
    let target = null;
    let bestDistance = Infinity;
    for (const key of uncollectedKeys) {
      const distance = distances.dist[key.y * this.world.cols + key.x];
      if (distance >= 0 && distance < bestDistance) {
        bestDistance = distance;
        target = { x: key.x, y: key.y };
      }
    }
    if (!target) target = { x: this.world.exit.x, y: this.world.exit.y };

    const path = this.reconstructPath(distances, origin, target);
    if (!path || path.length < 2) {
      this.notify('You are already on the objective.', 'info', 0.8);
      return false;
    }

    this.hints -= 1;
    this.hintPath = path;
    this.hintTimer = GAMEPLAY.hintDuration;
    this.audio?.play('hint');
    this.notify(
      uncollectedKeys.length > 0 ? 'Path to the nearest key revealed.' : 'Path to the exit revealed.',
      'info',
      0.3
    );
    this.hudTimer = 0;
    this.emitHud();
    return true;
  }

  reconstructPath(distances, origin, target) {
    const { cols } = this.world;
    const targetIndex = target.y * cols + target.x;
    if (distances.dist[targetIndex] < 0) return null;
    const path = [];
    let current = targetIndex;
    let guard = 0;
    while (current !== -1 && guard < cols * this.world.rows + 5) {
      path.push({ x: current % cols, y: (current / cols) | 0 });
      if (current === origin.y * cols + origin.x) break;
      current = distances.prev[current];
      guard += 1;
    }
    return path.reverse();
  }

  checkTimeWarnings() {
    if (!this.lowWarned && this.remaining <= GAMEPLAY.lowTimeThreshold) {
      this.lowWarned = true;
      this.notify(`Warning: ${Math.ceil(this.remaining)} seconds remaining.`, 'danger', 0.2);
      this.audio?.play('tick');
    }
    if (!this.criticalWarned && this.remaining <= GAMEPLAY.criticalTimeThreshold) {
      this.criticalWarned = true;
      this.notify('Time critical. Reach the exit now.', 'danger', 0.2);
    }
    const currentSecond = Math.ceil(this.remaining);
    if (currentSecond <= 10 && currentSecond > 0 && currentSecond !== this.lastTickSecond) {
      this.lastTickSecond = currentSecond;
      this.audio?.play('tick');
    }
  }

  beginGameOver(reason) {
    if (this.state !== 'playing') return;
    this.state = 'ending';
    this.player?.cancelStep();
    this.pendingGameOver = reason;
    this.pendingTimer = 0.8;
    this.audio?.duck(true);
    this.emitHud();
  }

  gameOver(reason) {
    if (this.state === 'over') return;
    this.state = 'over';
    this.paused = false;
    const stats = this.buildRunStats(reason);
    this.audio?.duck(false);
    this.audio?.play('gameover');
    this.emitHud();
    this.callbacks.onGameOver?.(stats);
  }

  completeLevel() {
    if (this.state !== 'playing') return;
    this.state = 'endingComplete';
    this.player?.cancelStep();
    this.audio?.duck(true);
    this.audio?.play('victory');
    this.spawnBurst(this.world.exit.x, this.world.exit.y, '#4ff0ff', 40);
    this.spawnBurst(this.world.exit.x, this.world.exit.y, '#ffcc5c', 24);

    const objective = this.getObjectiveState();
    const stars = computeStars({
      remaining: this.remaining,
      timeLimit: this.spec.timeLimit,
      coinsCollected: this.coinsCollected,
      totalCoins: this.world.totalCoins,
      mistakes: this.mistakes
    });
    const revisitRatio =
      this.player && this.player.steps > 0 ? this.revisits / this.player.steps : 1;
    const routeFlow =
      this.player && this.player.steps >= 12 && revisitRatio <= 0.3 ? GAMEPLAY.flowBonus : 0;
    const flowBonus = Math.round((this.flowScore + routeFlow) * 1);
    this.ghostBeaten = Boolean(this.ghost && this.time < this.ghost.time);
    const ghostBonus = this.ghostBeaten
      ? Math.round(
          (GAMEPLAY.ghostBonus + Math.min(250, Math.max(0, (this.ghost.time - this.time) * 8))) *
            this.spec.scoreScale
        )
      : 0;
    const score = computeFinalScore({
      baseScore: this.baseScore,
      remaining: this.remaining,
      mistakes: this.mistakes,
      objectiveComplete: objective.complete,
      stars,
      levelNumber: this.spec.levelIndex || 0,
      comboBonus: this.comboBonus,
      flowBonus,
      ghostBonus
    });
    this.score = score.total;
    this.starRating = stars;
    const ghostRecord =
      this.ghostPath.length > 1
        ? {
            seed: this.world.seed,
            time: Math.round(this.time * 1000) / 1000,
            score: score.total,
            path: compressGhostPath(this.ghostPath)
          }
        : null;
    this.pendingStats = this.buildRunStats('cleared', {
      stars,
      score,
      breakdown: score.breakdown,
      objectiveComplete: objective.complete,
      objectiveLabel: objective.label,
      ghost: ghostRecord
    });
    this.pendingTimer = 0.85;
    this.hudTimer = 0;
    this.emitHud();
  }

  buildRunStats(reason, extra = {}) {
    const objective = this.getObjectiveState();
    const finalScore = extra.score?.total ?? this.score;
    const stars = extra.stars ?? 0;
    const credits =
      reason === 'cleared'
        ? Math.max(
            0,
            Math.round(
              finalScore / 12 +
                this.coinsCollected * 2 +
                stars * 20 +
                (this.ghostBeaten ? 75 : 0)
            )
          )
        : 0;
    return {
      mode: this.spec.mode,
      levelId: this.spec.id,
      levelIndex: this.spec.levelIndex,
      levelName: this.spec.name,
      difficulty: this.spec.difficulty,
      difficultyLabel: this.spec.difficultyLabel,
      seed: this.spec.shareSeed ?? this.world.seed,
      dateKey: this.spec.dateKey,
      score: finalScore,
      stars,
      credits,
      breakdown: extra.breakdown || null,
      baseScore: this.baseScore,
      coinsCollected: this.coinsCollected,
      totalCoins: this.world.totalCoins,
      keysCollected: this.keysCollected,
      totalKeys: this.world.totalKeys,
      powerupsCollected: this.powerupsCollected,
      totalPowerups: this.world.totalPowerups,
      powerupTypes: [...this.powerupTypes],
      doorsOpened: this.doorsOpened,
      mistakes: this.mistakes,
      damageBy: { ...this.damageBy },
      health: this.health,
      maxHealth: this.maxHealth,
      hintsLeft: this.hints,
      timeLeft: this.remaining,
      timeLimit: this.spec.timeLimit,
      timeUsed: this.time,
      objectiveComplete: extra.objectiveComplete ?? objective.complete,
      objectiveLabel: extra.objectiveLabel ?? objective.label,
      reason,
      totalTraps: this.world.totalTraps,
      totalSentinels: this.world.totalSentinels,
      totalLasers: this.world.totalLasers || 0,
      totalCollapse: this.world.totalCollapse || 0,
      totalHunters: this.world.totalHunters || 0,
      comboPeak: this.comboPeak,
      comboMilestones: this.comboMilestones,
      nearMisses: this.nearMisses,
      revisits: this.revisits,
      steps: this.player?.steps ?? 0,
      ghostBeaten: this.ghostBeaten,
      ghostTime: this.ghost?.time ?? null,
      ghost: extra.ghost || null,
      laserClears:
        (this.world.totalLasers || 0) > 0 && this.damageBy.laser === 0 ? 1 : 0
    };
  }

  getObjectiveState() {
    return evaluateObjective(this.spec.objective, {
      coinsCollected: this.coinsCollected,
      totalCoins: this.world.totalCoins,
      powerupsCollected: this.powerupsCollected,
      totalPowerups: this.world.totalPowerups,
      mistakes: this.mistakes,
      remaining: this.remaining,
      timeLimit: this.spec.timeLimit
    });
  }

  pause() {
    if (this.state !== 'playing' || this.paused) return false;
    this.paused = true;
    this.audio?.duck(true);
    this.emitHud();
    return true;
  }

  resume() {
    if (this.state !== 'playing' || !this.paused) return false;
    this.paused = false;
    this.audio?.duck(false);
    this.emitHud();
    return true;
  }

  quit() {
    this.state = 'idle';
    this.paused = false;
    this.inputDirection = null;
    this.player = null;
    this.world = null;
    this.hintPath = null;
    this.particles = [];
    this.floaters = [];
    this.trail = [];
    this.lasersAt = new Map();
    this.collapseAt = new Map();
    this.hunters = [];
    this.sentinels = [];
    this.ghost = null;
    this.ghostPath = [];
    this.ghostTimes = null;
    this.ghostLead = null;
    this.ghostAheadAnnounced = false;
    this.ghostBeaten = false;
    this.damageBy = { spike: 0, sentinel: 0, laser: 0, hunter: 0 };
    this.combo = 0;
    this.comboTimer = 0;
    this.loop.stop();
    this.audio?.duck(false);
    this.renderer.setWorld(null, null);
    this.renderer.clear();
  }

  updateVisuals(dt) {
    this.shake = Math.max(0, this.shake - dt * 2.6);
    this.flash = Math.max(0, this.flash - dt * 3.2);
    if (this.settings.motionTrail === false) {
      this.trail.length = 0;
    } else {
      for (const point of this.trail) point.life -= dt;
      this.trail = this.trail.filter((point) => point.life > 0);
    }
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= Math.pow(0.06, dt);
      particle.vy *= Math.pow(0.06, dt);
    }
    this.particles = this.particles.filter((particle) => particle.life > 0);
    for (const floater of this.floaters) {
      floater.life -= dt;
      floater.y -= dt * 0.85;
    }
    this.floaters = this.floaters.filter((floater) => floater.life > 0);
  }

  spawnBurst(x, y, color, count = 12) {
    const reduced = this.settings.reducedMotion;
    const total = Math.max(2, Math.round(reduced ? count * 0.25 : count));
    for (let i = 0; i < total; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.7 + Math.random() * 2.2;
      const life = 0.35 + Math.random() * 0.45;
      this.particles.push({
        x: x + 0.5,
        y: y + 0.5,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        maxLife: life,
        size: 0.04 + Math.random() * 0.09,
        color
      });
    }
  }

  spawnFloat(text, x, y, color = '#e8f5ff') {
    this.floaters.push({
      text,
      x: x + 0.5,
      y: y + 0.25,
      color,
      life: 0.95,
      maxLife: 0.95
    });
  }

  notify(text, flavor = 'info', cooldown = 0.4) {
    if (cooldown > 0 && this.messageCooldown > 0) return;
    this.messageCooldown = Math.max(this.messageCooldown, cooldown);
    this.callbacks.onEvent?.({ type: 'toast', text, flavor });
  }

  /** Snapshot consumed by the HUD renderer. */
  buildHud() {
    if (!this.spec || !this.world) return null;
    const objective = this.getObjectiveState();
    const activeEffects = [];
    for (const type of ['shield', 'speed', 'detect']) {
      if (this.effects[type] > 0) {
        activeEffects.push({
          type,
          label: POWERUPS[type].label,
          remaining: this.effects[type],
          duration: POWERUPS[type].duration
        });
      }
    }
    return {
      state: this.state,
      paused: this.paused,
      levelId: this.spec.id,
      levelIndex: this.spec.levelIndex,
      levelName: this.spec.name,
      difficulty: this.spec.difficulty,
      difficultyLabel: this.spec.difficultyLabel,
      mode: this.spec.mode,
      remaining: this.remaining,
      timeLimit: this.spec.timeLimit,
      timePercent: clamp(this.remaining / Math.max(1, this.spec.timeLimit), 0, 1),
      lowTime: this.remaining <= GAMEPLAY.lowTimeThreshold,
      criticalTime: this.state === 'playing' && this.remaining <= GAMEPLAY.criticalTimeThreshold,
      score: this.score,
      coinsCollected: this.coinsCollected,
      totalCoins: this.world.totalCoins,
      keysCollected: this.keysCollected,
      totalKeys: this.world.totalKeys,
      health: this.health,
      maxHealth: this.maxHealth,
      hints: this.hints,
      effects: activeEffects,
      objective: {
        label: objective.label,
        progressText: objective.progressText,
        complete: objective.complete,
        failed: this.spec.objective === 'noDamage' && this.mistakes > 0
      },
      mistakes: this.mistakes,
      powerupsCollected: this.powerupsCollected,
      totalPowerups: this.world.totalPowerups,
      combo: this.combo,
      comboPeak: this.comboPeak,
      comboActive: this.combo > 0 && this.comboTimer > 0,
      comboTimer: this.comboTimer,
      comboRatio: clamp(this.comboTimer / GAMEPLAY.comboWindow, 0, 1),
      comboMultiplier: comboMultiplier(this.combo),
      nearMisses: this.nearMisses,
      ghost: this.ghost
        ? {
            time: this.ghost.time,
            lead: this.ghostLead,
            beating: this.ghostLead !== null && this.ghostLead > 0
          }
        : null,
      hazards: {
        lasers: this.world.totalLasers || 0,
        collapse: this.world.totalCollapse || 0,
        hunters: this.world.totalHunters || 0
      }
    };
  }

  emitHud() {
    const hud = this.buildHud();
    if (hud) this.callbacks.onHud?.(hud);
  }
}
