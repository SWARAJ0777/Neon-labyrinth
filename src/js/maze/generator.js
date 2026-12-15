import { RNG } from '../core/rng.js';
import { keyOf, manhattan } from '../core/utils.js';
import { HAZARDS, POWERUP_IDS } from '../config.js';

export const WALL = 1;
export const FLOOR = 0;

const CARDINALS = [
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 }
];

const POWERUP_WEIGHTS = [
  { value: 'shield', weight: 1.2 },
  { value: 'time', weight: 1.1 },
  { value: 'speed', weight: 1 },
  { value: 'detect', weight: 1 }
];

function isInside(x, y, cols, rows) {
  return x > 0 && y > 0 && x < cols - 1 && y < rows - 1;
}

function floorNeighbors(grid, x, y) {
  const rows = grid.length;
  const cols = grid[0].length;
  let count = 0;
  for (const { dx, dy } of CARDINALS) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && grid[ny][nx] === FLOOR) count += 1;
  }
  return count;
}

/** A straight corridor cell (exactly two opposite open neighbours). */
function corridorAxis(grid, x, y) {
  const left = grid[y][x - 1] === FLOOR;
  const right = grid[y][x + 1] === FLOOR;
  const up = grid[y - 1]?.[x] === FLOOR;
  const down = grid[y + 1]?.[x] === FLOOR;
  if (left && right && !up && !down) return 'horizontal';
  if (up && down && !left && !right) return 'vertical';
  return null;
}

/**
 * Recursive-backtracker maze generator. Produces a perfect maze, then applies
 * optional braiding (removing a few dead ends) to create loops on later levels.
 */
export function generateMaze({ cols, rows, seed, braid = 0 }) {
  let width = Math.max(7, Math.floor(cols) | 0);
  let height = Math.max(7, Math.floor(rows) | 0);
  if (width % 2 === 0) width += 1;
  if (height % 2 === 0) height += 1;

  const rng = new RNG(seed);
  const grid = Array.from({ length: height }, () => new Array(width).fill(WALL));
  grid[1][1] = FLOOR;

  const stack = [{ x: 1, y: 1 }];
  const visited = new Set(['1,1']);

  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const options = [];
    for (const { dx, dy } of CARDINALS) {
      const nx = current.x + dx * 2;
      const ny = current.y + dy * 2;
      if (isInside(nx, ny, width, height) && !visited.has(keyOf(nx, ny))) {
        options.push({ x: nx, y: ny, dx, dy });
      }
    }
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const next = rng.pick(options);
    grid[current.y + next.dy][current.x + next.dx] = FLOOR;
    grid[next.y][next.x] = FLOOR;
    visited.add(keyOf(next.x, next.y));
    stack.push({ x: next.x, y: next.y });
  }

  if (braid > 0) {
    const deadEnds = rng.shuffle(getDeadEnds(grid));
    let braided = 0;
    for (const cell of deadEnds) {
      if (!rng.chance(braid)) continue;
      const options = [];
      for (const { dx, dy } of CARDINALS) {
        const parentX = cell.x + dx;
        const parentY = cell.y + dy;
        const nextX = cell.x + dx * 2;
        const nextY = cell.y + dy * 2;
        if (nextX <= 0 || nextY <= 0 || nextX >= width - 1 || nextY >= height - 1) continue;
        if (grid[nextY][nextX] !== FLOOR) continue;
        if (grid[parentY][parentX] !== WALL) continue;
        options.push({ x: parentX, y: parentY });
      }
      if (options.length > 0) {
        const wall = rng.pick(options);
        grid[wall.y][wall.x] = FLOOR;
        braided += 1;
      }
    }

    // Guarantee at least one loop when braiding is requested: otherwise a
    // "braided" level can silently play like a perfect maze depending on seed.
    if (braided === 0) {
      const loopWalls = [];
      for (let y = 1; y < height - 1; y += 1) {
        for (let x = 1; x < width - 1; x += 1) {
          if (grid[y][x] !== WALL) continue;
          const horizontal = grid[y][x - 1] === FLOOR && grid[y][x + 1] === FLOOR;
          const vertical = grid[y - 1][x] === FLOOR && grid[y + 1][x] === FLOOR;
          if (horizontal || vertical) loopWalls.push({ x, y });
        }
      }
      if (loopWalls.length > 0) {
        const wall = rng.pick(loopWalls);
        grid[wall.y][wall.x] = FLOOR;
      }
    }
  }

  return { grid, cols: width, rows: height, seed: rng.seed };
}

export function getDeadEnds(grid) {
  const rows = grid.length;
  const cols = grid[0].length;
  const deadEnds = [];
  for (let y = 1; y < rows - 1; y += 1) {
    for (let x = 1; x < cols - 1; x += 1) {
      if (grid[y][x] === FLOOR && floorNeighbors(grid, x, y) === 1) {
        deadEnds.push({ x, y });
      }
    }
  }
  return deadEnds;
}

/** Breadth-first distance map. Returns -1 for walls/unreachable cells. */
export function computeDistances(grid, start) {
  const rows = grid.length;
  const cols = grid[0].length;
  const size = cols * rows;
  const dist = new Int32Array(size).fill(-1);
  const prev = new Int32Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  let maxDist = 0;
  let farthest = { x: start.x, y: start.y };

  const startIndex = start.y * cols + start.x;
  dist[startIndex] = 0;
  queue[tail] = startIndex;
  tail += 1;

  while (head < tail) {
    const index = queue[head];
    head += 1;
    const x = index % cols;
    const y = (index / cols) | 0;
    const distance = dist[index];

    for (const { dx, dy } of CARDINALS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      if (grid[ny][nx] !== FLOOR) continue;
      const nextIndex = ny * cols + nx;
      if (dist[nextIndex] !== -1) continue;
      dist[nextIndex] = distance + 1;
      prev[nextIndex] = index;
      queue[tail] = nextIndex;
      tail += 1;
      if (distance + 1 > maxDist) {
        maxDist = distance + 1;
        farthest = { x: nx, y: ny };
      }
    }
  }

  return { dist, prev, cols, rows, maxDist, farthest };
}

export function findFarthest(grid, start, distances = null) {
  return (distances || computeDistances(grid, start)).farthest;
}

/**
 * BFS path from start to goal. `passable(x, y)` lets callers treat locked
 * doors or other dynamic cells as walls.
 */
export function bfsPath(grid, start, goal, passable = null) {
  const rows = grid.length;
  const cols = grid[0].length;
  const canEnter = (x, y) => {
    if (x < 0 || y < 0 || x >= cols || y >= rows) return false;
    if (grid[y][x] !== FLOOR) return false;
    return passable ? Boolean(passable(x, y)) : true;
  };
  if (!canEnter(start.x, start.y) || !canEnter(goal.x, goal.y)) return null;
  if (start.x === goal.x && start.y === goal.y) return [{ x: start.x, y: start.y }];

  const size = cols * rows;
  const prev = new Int32Array(size).fill(-1);
  const seen = new Uint8Array(size);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;

  const startIndex = start.y * cols + start.x;
  const goalIndex = goal.y * cols + goal.x;
  seen[startIndex] = 1;
  queue[tail] = startIndex;
  tail += 1;

  while (head < tail) {
    const index = queue[head];
    head += 1;
    if (index === goalIndex) break;
    const x = index % cols;
    const y = (index / cols) | 0;
    for (const { dx, dy } of CARDINALS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!canEnter(nx, ny)) continue;
      const nextIndex = ny * cols + nx;
      if (seen[nextIndex]) continue;
      seen[nextIndex] = 1;
      prev[nextIndex] = index;
      queue[tail] = nextIndex;
      tail += 1;
    }
  }

  if (!seen[goalIndex]) return null;
  const path = [];
  let current = goalIndex;
  while (current !== -1) {
    path.push({ x: current % cols, y: (current / cols) | 0 });
    if (current === startIndex) break;
    current = prev[current];
  }
  path.reverse();
  return path;
}

function choosePowerupTypes(rng, count) {
  const remaining = rng.shuffle(POWERUP_IDS);
  const types = [];
  for (let i = 0; i < count && remaining.length > 0; i += 1) {
    const options = POWERUP_WEIGHTS.filter((entry) => remaining.includes(entry.value));
    const pick = rng.weighted(options);
    types.push(pick);
    remaining.splice(remaining.indexOf(pick), 1);
  }
  return types;
}

/**
 * Populates a generated maze with reachable keys, coins, power-ups, traps,
 * patrols and optional locked vaults. All required items are placed on the
 * connected floor and validated before returning.
 */
export function populateWorld({ grid, cols, rows, seed, spec }) {
  const rng = new RNG((Number(seed) ^ 0x85ebca6b) >>> 0);
  const start = { x: 1, y: 1 };
  const distances = computeDistances(grid, start);
  if (distances.dist[1 * cols + 1] < 0) throw new Error('Maze start is unreachable');

  const exit = findFarthest(grid, start, distances);
  const floorCells = [];
  for (let y = 1; y < rows - 1; y += 1) {
    for (let x = 1; x < cols - 1; x += 1) {
      if (grid[y][x] !== FLOOR) continue;
      const distance = distances.dist[y * cols + x];
      if (distance >= 0) floorCells.push({ x, y, dist: distance });
    }
  }
  const hazardDemand =
    (spec.lasers || 0) + (spec.collapse || 0) + (spec.hunters || 0) + (spec.sentinels || 0) * 5;
  if (floorCells.length < (spec.keys + spec.coins + spec.powerups + spec.traps + hazardDemand + 12)) {
    throw new Error('Maze is too small for this level configuration');
  }

  const occupied = new Map();
  occupied.set(keyOf(start.x, start.y), 'start');
  occupied.set(keyOf(exit.x, exit.y), 'exit');

  const keys = [];
  const coins = [];
  const powerups = [];
  const traps = [];
  const sentinels = [];
  const doors = [];
  const lasers = [];
  const collapse = [];
  const hunters = [];

  // ---- Keys (placed as far from the start as practical) ----
  const keyCandidates = rng.shuffle(floorCells.filter((cell) => cell.dist >= 6 && !occupied.has(keyOf(cell.x, cell.y))));
  const spacing = Math.max(3, Math.floor(Math.min(cols, rows) / 5));
  for (const cell of keyCandidates) {
    if (keys.length >= spec.keys) break;
    if (keys.every((key) => manhattan(key, cell) >= spacing)) {
      const key = { id: keys.length + 1, x: cell.x, y: cell.y, collected: false };
      keys.push(key);
      occupied.set(keyOf(cell.x, cell.y), 'key');
    }
  }
  if (keys.length < spec.keys) {
    for (const cell of keyCandidates) {
      if (keys.length >= spec.keys) break;
      if (occupied.has(keyOf(cell.x, cell.y))) continue;
      const key = { id: keys.length + 1, x: cell.x, y: cell.y, collected: false };
      keys.push(key);
      occupied.set(keyOf(cell.x, cell.y), 'key');
    }
  }
  if (keys.length < spec.keys) throw new Error('Unable to place all required keys');

  // ---- Power-ups (weighted, usually distinct types) ----
  const powerupTypes = choosePowerupTypes(rng, spec.powerups);
  const powerupCandidates = rng.shuffle(floorCells.filter((cell) => cell.dist >= 5 && !occupied.has(keyOf(cell.x, cell.y))));
  for (const type of powerupTypes) {
    const cell = powerupCandidates.find((candidate) => !occupied.has(keyOf(candidate.x, candidate.y)));
    if (!cell) break;
    powerups.push({ id: powerups.length + 1, x: cell.x, y: cell.y, type, collected: false });
    occupied.set(keyOf(cell.x, cell.y), 'powerup');
  }
  if (powerups.length === 0) throw new Error('Unable to place power-ups');

  // ---- Locked vaults in dead ends (bonus coins hidden behind a key-locked door) ----
  const vaultCandidates = rng.shuffle(
    getDeadEnds(grid).filter((cell) => {
      const distance = distances.dist[cell.y * cols + cell.x];
      return distance >= 6 && !occupied.has(keyOf(cell.x, cell.y));
    })
  );
  const vaultCount = Math.min(spec.vaults, vaultCandidates.length);
  for (let i = 0; i < vaultCount; i += 1) {
    const cell = vaultCandidates[i];
    const door = { id: i + 1, x: cell.x, y: cell.y, open: false };
    doors.push(door);
    occupied.set(keyOf(cell.x, cell.y), 'door');
    for (let loot = 0; loot < 2; loot += 1) {
      coins.push({ id: coins.length + 1, x: cell.x, y: cell.y, vault: true, doorId: door.id, collected: false });
    }
  }

  // ---- Coins ----
  const coinCandidates = rng.shuffle(floorCells.filter((cell) => cell.dist >= 2 && !occupied.has(keyOf(cell.x, cell.y))));
  for (const cell of coinCandidates) {
    if (coins.length >= spec.coins + vaultCount * 2) break;
    coins.push({ id: coins.length + 1, x: cell.x, y: cell.y, collected: false });
    occupied.set(keyOf(cell.x, cell.y), 'coin');
  }
  if (coins.length < spec.coins) throw new Error('Unable to place all required coins');

  // ---- Timed spike traps ----
  const trapCandidates = rng.shuffle(floorCells.filter((cell) => cell.dist >= 5 && !occupied.has(keyOf(cell.x, cell.y))));
  for (const cell of trapCandidates) {
    if (traps.length >= spec.traps) break;
    const period = 2.5 + rng.next() * 1.1;
    traps.push({
      id: traps.length + 1,
      x: cell.x,
      y: cell.y,
      type: 'spike',
      period,
      activeTime: 0.82,
      warningTime: 0.68,
      phase: rng.next() * period
    });
    occupied.set(keyOf(cell.x, cell.y), 'trap');
  }

  // ---- Laser gates: timed beams across straight corridors ----
  if ((spec.lasers || 0) > 0) {
    const laserCandidates = rng.shuffle(
      floorCells.filter((cell) => {
        if (cell.dist < 4 || occupied.has(keyOf(cell.x, cell.y))) return false;
        return Boolean(corridorAxis(grid, cell.x, cell.y));
      })
    );
    for (const cell of laserCandidates) {
      if (lasers.length >= spec.lasers) break;
      const axis = corridorAxis(grid, cell.x, cell.y);
      if (!axis) continue;
      const period = HAZARDS.laser.period + rng.next() * 1.6;
      lasers.push({
        id: lasers.length + 1,
        x: cell.x,
        y: cell.y,
        axis,
        period,
        activeTime: HAZARDS.laser.activeTime,
        warningTime: HAZARDS.laser.warningTime,
        phase: rng.next() * period
      });
      occupied.set(keyOf(cell.x, cell.y), 'laser');
    }
  }

  // ---- Collapsing floor: safe while standing, falls away after you leave ----
  if ((spec.collapse || 0) > 0) {
    const collapseCandidates = rng.shuffle(
      floorCells.filter(
        (cell) =>
          cell.dist >= 3 &&
          !occupied.has(keyOf(cell.x, cell.y)) &&
          floorNeighbors(grid, cell.x, cell.y) >= 2
      )
    );
    for (const cell of collapseCandidates) {
      if (collapse.length >= spec.collapse) break;
      collapse.push({
        id: collapse.length + 1,
        x: cell.x,
        y: cell.y,
        respawn: HAZARDS.collapse.respawn + rng.next() * 1.5,
        phase: rng.next()
      });
      occupied.set(keyOf(cell.x, cell.y), 'collapse');
    }
  }

  // ---- Hunter drones: slow, persistent pursuers ----
  if ((spec.hunters || 0) > 0) {
    const hunterCandidates = rng.shuffle(
      floorCells.filter(
        (cell) =>
          cell.dist >= Math.max(8, Math.round(distances.maxDist * 0.45)) &&
          !occupied.has(keyOf(cell.x, cell.y)) &&
          !(cell.x === exit.x && cell.y === exit.y)
      )
    );
    const spacing = Math.max(4, Math.floor(Math.min(cols, rows) / 6));
    for (const cell of hunterCandidates) {
      if (hunters.length >= spec.hunters) break;
      if (hunters.some((hunter) => manhattan(hunter, cell) < spacing)) continue;
      hunters.push({
        id: hunters.length + 1,
        x: cell.x,
        y: cell.y,
        cellX: cell.x,
        cellY: cell.y,
        stepDuration: HAZARDS.hunter.stepDuration,
        think: 0.35 + rng.next() * 0.3,
        route: null,
        moving: false,
        from: { x: cell.x, y: cell.y },
        to: { x: cell.x, y: cell.y },
        progress: 0
      });
      occupied.set(keyOf(cell.x, cell.y), 'hunter');
    }
  }

  // ---- Moving sentinels ----
  const doorCells = new Set(doors.map((door) => keyOf(door.x, door.y)));
  const routePassable = (x, y) => grid[y][x] === FLOOR && !doorCells.has(keyOf(x, y));
  const endpointCandidates = floorCells.filter(
    (cell) =>
      cell.dist >= 4 &&
      !(cell.x === start.x && cell.y === start.y) &&
      !(cell.x === exit.x && cell.y === exit.y) &&
      !doorCells.has(keyOf(cell.x, cell.y))
  );

  for (let index = 0; index < spec.sentinels; index += 1) {
    let route = null;
    for (let attempt = 0; attempt < 80 && !route; attempt += 1) {
      const a = rng.pick(endpointCandidates);
      const b = rng.pick(endpointCandidates);
      if (!a || !b || manhattan(a, b) < 7) continue;
      const candidate = bfsPath(grid, a, b, routePassable);
      if (!candidate || candidate.length < 5 || candidate.length > 46) continue;
      const invalid = candidate.some(
        (cell) =>
          (cell.x === start.x && cell.y === start.y) ||
          (cell.x === exit.x && cell.y === exit.y)
      );
      if (invalid) continue;
      route = candidate;
    }
    if (!route) throw new Error('Unable to build a sentinel patrol route');
    sentinels.push({
      id: index + 1,
      route,
      progress: rng.next() * Math.max(1, route.length - 1),
      dir: rng.chance(0.5) ? 1 : -1,
      speed: 1.2 + rng.next() * 0.6,
      x: route[0].x,
      y: route[0].y
    });
  }

  const world = {
    grid,
    cols,
    rows,
    seed,
    start,
    exit,
    keys,
    coins,
    powerups,
    traps,
    sentinels,
    doors,
    lasers,
    collapse,
    hunters,
    totalCoins: coins.length,
    totalKeys: keys.length,
    totalPowerups: powerups.length,
    totalTraps: traps.length,
    totalSentinels: sentinels.length,
    totalLasers: lasers.length,
    totalCollapse: collapse.length,
    totalHunters: hunters.length
  };

  validateWorld(world, spec);
  return world;
}

export function getTrapState(trap, time) {
  const period = trap.period;
  const t = ((time + trap.phase) % period + period) % period;
  const activeStart = period - trap.activeTime;
  const warnStart = activeStart - trap.warningTime;
  const active = t >= activeStart;
  const warning = !active && t >= warnStart;
  const untilChange = active ? period - t : warnStart > t ? warnStart - t : activeStart - t;
  return { active, warning, t, activeStart, warnStart, untilChange };
}

/** Laser gates share the trap cycle vocabulary but have their own window. */
export function getLaserState(laser, time) {
  const period = laser.period;
  const t = ((time + laser.phase) % period + period) % period;
  const activeStart = period - laser.activeTime;
  const warnStart = activeStart - laser.warningTime;
  const active = t >= activeStart;
  const warning = !active && t >= warnStart;
  const untilChange = active ? period - t : warnStart > t ? warnStart - t : activeStart - t;
  return { active, warning, t, activeStart, warnStart, untilChange };
}

/**
 * Assertions used by tests and at runtime. A world that fails these checks is
 * discarded and regenerated, so the player can never get an impossible maze.
 */
export function validateWorld(world, spec = null) {
  const {
    grid,
    cols,
    rows,
    start,
    exit,
    keys,
    coins,
    powerups,
    traps,
    sentinels,
    doors,
    lasers = [],
    collapse = [],
    hunters = []
  } = world;
  const fail = (message) => {
    throw new Error(`Invalid world: ${message}`);
  };

  if (grid.length !== rows || grid[0].length !== cols) fail('grid dimensions do not match');
  if (grid[start.y]?.[start.x] !== FLOOR) fail('start is not floor');
  if (grid[exit.y]?.[exit.x] !== FLOOR) fail('exit is not floor');

  for (let x = 0; x < cols; x += 1) {
    if (grid[0][x] !== WALL || grid[rows - 1][x] !== WALL) fail('maze border is open');
  }
  for (let y = 0; y < rows; y += 1) {
    if (grid[y][0] !== WALL || grid[y][cols - 1] !== WALL) fail('maze border is open');
  }

  const distances = computeDistances(grid, start);
  for (let i = 0; i < distances.dist.length; i += 1) {
    const x = i % cols;
    const y = (i / cols) | 0;
    if (grid[y][x] === FLOOR && distances.dist[i] < 0) fail(`floor cell ${x},${y} is unreachable`);
  }

  const requireReachable = (entity, label) => {
    if (grid[entity.y]?.[entity.x] !== FLOOR) fail(`${label} is inside a wall`);
    if (distances.dist[entity.y * cols + entity.x] < 0) fail(`${label} is unreachable`);
  };

  keys.forEach((key) => requireReachable(key, 'key'));
  coins.forEach((coin) => requireReachable(coin, 'coin'));
  powerups.forEach((powerup) => requireReachable(powerup, 'power-up'));
  doors.forEach((door) => requireReachable(door, 'door'));
  traps.forEach((trap) => requireReachable(trap, 'trap'));
  lasers.forEach((laser) => requireReachable(laser, 'laser'));
  collapse.forEach((tile) => requireReachable(tile, 'collapse tile'));
  hunters.forEach((hunter) => requireReachable(hunter, 'hunter'));
  sentinels.forEach((sentinel) => {
    sentinel.route.forEach((cell) => requireReachable(cell, 'patrol route'));
    for (let i = 1; i < sentinel.route.length; i += 1) {
      if (manhattan(sentinel.route[i - 1], sentinel.route[i]) !== 1) fail('patrol route is not contiguous');
    }
  });

  if (spec) {
    if (keys.length !== spec.keys) fail('key count mismatch');
    if (coins.length < spec.coins) fail('coin count mismatch');
    if (powerups.length > spec.powerups) fail('too many power-ups');
    if (traps.length > spec.traps) fail('too many traps');
    if (sentinels.length !== spec.sentinels) fail('sentinel count mismatch');
    if (doors.length > spec.vaults) fail('too many vaults');
    if (lasers.length !== (spec.lasers || 0)) fail('laser count mismatch');
    if (collapse.length !== (spec.collapse || 0)) fail('collapse count mismatch');
    if (hunters.length !== (spec.hunters || 0)) fail('hunter count mismatch');
  }

  const uniqueItems = new Set();
  for (const item of [...keys, ...powerups]) {
    const id = keyOf(item.x, item.y);
    if (uniqueItems.has(id)) fail('required item overlap');
    uniqueItems.add(id);
  }
  for (const coin of coins.filter((item) => !item.vault)) {
    const id = keyOf(coin.x, coin.y);
    if (uniqueItems.has(id)) fail('coin overlap');
    uniqueItems.add(id);
  }
  for (const trap of traps) {
    if (uniqueItems.has(keyOf(trap.x, trap.y))) fail('trap overlaps an item');
  }
  const hazardCells = new Set();
  for (const hazard of [...lasers, ...collapse, ...hunters]) {
    const id = keyOf(hazard.x, hazard.y);
    if (uniqueItems.has(id)) fail('hazard overlaps an item');
    if (hazardCells.has(id)) fail('hazards overlap');
    if (id === keyOf(start.x, start.y) || id === keyOf(exit.x, exit.y)) {
      fail('hazard blocks the start or exit');
    }
    hazardCells.add(id);
  }
  for (const door of doors) {
    if (floorNeighbors(grid, door.x, door.y) !== 1) fail('vault door is not on a dead end');
    if (keyOf(door.x, door.y) === keyOf(exit.x, exit.y)) fail('vault door covers the exit');
  }

  return true;
}
