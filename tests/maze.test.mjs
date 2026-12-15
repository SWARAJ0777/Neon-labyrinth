import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bfsPath,
  computeDistances,
  generateMaze,
  getDeadEnds,
  getTrapState,
  populateWorld,
  validateWorld
} from '../src/js/maze/generator.js';
import { DIFFICULTY_IDS } from '../src/js/config.js';
import { buildLevelSpec, DAILY_LEVEL, LEVELS } from '../src/js/game/levels.js';
import { keyOf } from '../src/js/core/utils.js';

function buildWorld(level, difficulty = 'normal', seed = `test:${level.id}:${difficulty}`) {
  const spec = buildLevelSpec(level, difficulty, { mode: 'campaign', seed });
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

test('generation is deterministic for a given seed', () => {
  const a = generateMaze({ cols: 21, rows: 21, seed: 'neon-seed', braid: 0.1 });
  const b = generateMaze({ cols: 21, rows: 21, seed: 'neon-seed', braid: 0.1 });
  assert.deepEqual(a.grid, b.grid);
  assert.equal(a.seed, b.seed);
  assert.notDeepEqual(
    a.grid,
    generateMaze({ cols: 21, rows: 21, seed: 'neon-seed-2', braid: 0.1 }).grid
  );
});

test('generated mazes have closed borders, odd dimensions and every floor connected', () => {
  for (let i = 0; i < 40; i += 1) {
    const { grid, cols, rows } = generateMaze({
      cols: 8 + (i % 12),
      rows: 8 + ((i * 3) % 12),
      seed: `invariant:${i}`,
      braid: i % 4 === 0 ? 0.15 : 0
    });
    assert.equal(cols % 2, 1, 'columns should be odd');
    assert.equal(rows % 2, 1, 'rows should be odd');
    assert.equal(grid.length, rows);
    assert.equal(grid[0].length, cols);
    for (let x = 0; x < cols; x += 1) {
      assert.equal(grid[0][x], 1);
      assert.equal(grid[rows - 1][x], 1);
    }
    for (let y = 0; y < rows; y += 1) {
      assert.equal(grid[y][0], 1);
      assert.equal(grid[y][cols - 1], 1);
    }
    const distances = computeDistances(grid, { x: 1, y: 1 });
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        if (grid[y][x] === 0) {
          assert.ok(distances.dist[y * cols + x] >= 0, `floor ${x},${y} must be reachable`);
        }
      }
    }
  }
});

test('perfect mazes are acyclic and braiding adds loops', () => {
  for (let i = 0; i < 12; i += 1) {
    const seed = `tree:${i}`;
    const perfect = generateMaze({ cols: 15, rows: 15, seed, braid: 0 });
    const floorCount = perfect.grid.flat().filter((cell) => cell === 0).length;
    let edges = 0;
    for (let y = 1; y < perfect.rows - 1; y += 1) {
      for (let x = 1; x < perfect.cols - 1; x += 1) {
        if (perfect.grid[y][x] !== 0) continue;
        if (perfect.grid[y][x + 1] === 0) edges += 1;
        if (perfect.grid[y + 1][x] === 0) edges += 1;
      }
    }
    assert.equal(edges, floorCount - 1, 'a perfect maze is a spanning tree');

    const braided = generateMaze({ cols: 15, rows: 15, seed, braid: 0.5 });
    let braidedEdges = 0;
    for (let y = 1; y < braided.rows - 1; y += 1) {
      for (let x = 1; x < braided.cols - 1; x += 1) {
        if (braided.grid[y][x] !== 0) continue;
        if (braided.grid[y][x + 1] === 0) braidedEdges += 1;
        if (braided.grid[y + 1][x] === 0) braidedEdges += 1;
      }
    }
    assert.ok(braidedEdges > edges, 'braiding should introduce cycles');
  }
});

test('BFS pathfinding finds a solvable route and honours blocked cells', () => {
  const { grid, cols, rows } = generateMaze({ cols: 17, rows: 17, seed: 'pathfinding' });
  const start = { x: 1, y: 1 };
  const distances = computeDistances(grid, start);
  const goal = distances.farthest;
  assert.ok(distances.dist[goal.y * cols + goal.x] > 0);

  const path = bfsPath(grid, start, goal);
  assert.ok(path && path.length >= 2);
  assert.deepEqual(path[0], start);
  assert.deepEqual(path[path.length - 1], goal);
  for (let i = 1; i < path.length; i += 1) {
    const step =
      Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y);
    assert.equal(step, 1, 'path must be contiguous');
    assert.equal(grid[path[i].y][path[i].x], 0, 'path must stay on floor');
  }

  // Block every neighbour of the start except one; the path must route elsewhere.
  const neighbour = path[1];
  const blocked = new Set([keyOf(neighbour.x, neighbour.y)]);
  const blockedPath = bfsPath(
    grid,
    start,
    goal,
    (x, y) => !blocked.has(keyOf(x, y))
  );
  assert.equal(blockedPath, null, 'blocking the only corridor must make the goal unreachable');
  assert.ok(rows > 0 && cols > 0);
});

test('every campaign level populates a valid, solvable world across difficulties', () => {
  for (const level of LEVELS) {
    for (const difficulty of DIFFICULTY_IDS) {
      for (let seedIndex = 0; seedIndex < 2; seedIndex += 1) {
        const { spec, world } = buildWorld(
          level,
          difficulty,
          `campaign:${level.id}:${difficulty}:${seedIndex}`
        );
        assert.ok(validateWorld(world, spec));
        assert.equal(world.keys.length, spec.keys);
        assert.ok(world.coins.length >= spec.coins);
        assert.equal(world.totalCoins, world.coins.length);
        assert.ok(world.powerups.length >= 1);
        assert.equal(world.sentinels.length, spec.sentinels);
        assert.equal(world.doors.length, Math.min(spec.vaults, world.doors.length));

        const distances = computeDistances(world.grid, world.start);
        for (const item of [...world.keys, ...world.coins, ...world.powerups, ...world.doors]) {
          assert.ok(distances.dist[item.y * world.cols + item.x] >= 0, 'items are reachable');
        }
        assert.deepEqual(
          bfsPath(world.grid, world.start, world.exit),
          bfsPath(world.grid, world.start, distances.farthest),
          'the exit should be the farthest reachable cell'
        );

        for (const door of world.doors) {
          assert.equal(getDeadEnds(world.grid).some((c) => c.x === door.x && c.y === door.y), true);
          const vaultCoins = world.coins.filter((coin) => coin.doorId === door.id);
          assert.equal(vaultCoins.length, 2);
          assert.ok(vaultCoins.every((coin) => coin.vault));
        }
      }
    }
  }
});

test('the daily challenge is reproducible and uses the fixed date seed', () => {
  const dateKey = '2026-12-10';
  const specA = buildLevelSpec(null, 'expert', { mode: 'daily', dateKey });
  const specB = buildLevelSpec(null, 'expert', { mode: 'daily', dateKey });
  assert.equal(specA.seed, `daily:${dateKey}`);
  assert.equal(specA.seed, specB.seed);
  assert.equal(specA.difficulty, 'normal', 'daily challenge always uses Normal tuning');
  assert.equal(specA.cols, DAILY_LEVEL.cols);

  const mazeA = generateMaze({
    cols: specA.cols,
    rows: specA.rows,
    seed: specA.seed,
    braid: specA.braid
  });
  const mazeB = generateMaze({
    cols: specB.cols,
    rows: specB.rows,
    seed: specB.seed,
    braid: specB.braid
  });
  assert.deepEqual(mazeA.grid, mazeB.grid);

  const worldA = populateWorld({
    grid: mazeA.grid,
    cols: mazeA.cols,
    rows: mazeA.rows,
    seed: mazeA.seed,
    spec: specA
  });
  const worldB = populateWorld({
    grid: mazeB.grid,
    cols: mazeB.cols,
    rows: mazeB.rows,
    seed: mazeB.seed,
    spec: specB
  });
  assert.deepEqual(worldA.keys, worldB.keys);
  assert.deepEqual(worldA.coins, worldB.coins);
  assert.deepEqual(
    worldA.traps.map(({ x, y }) => [x, y]),
    worldB.traps.map(({ x, y }) => [x, y])
  );
});

test('trap timing cycles through safe, warning and active states', () => {
  const trap = { period: 3, activeTime: 1, warningTime: 0.5, phase: 0 };
  const results = [];
  for (let time = 0; time < 3; time += 0.1) results.push(getTrapState(trap, time));
  assert.ok(results.some((state) => state.active), 'trap must become active');
  assert.ok(results.some((state) => state.warning && !state.active), 'trap warns before activation');
  assert.ok(results.some((state) => !state.active && !state.warning), 'trap must offer a safe window');
  for (const state of results) {
    assert.ok(state.untilChange >= -1e-9);
    assert.ok(state.untilChange <= trap.period + 1e-9);
  }
  assert.equal(getTrapState(trap, 2.5 + 6).active, getTrapState(trap, 2.5).active);
});
