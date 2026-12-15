import { keyOf } from '../core/utils.js';

/**
 * Best-run ghost data. Paths are stored as [time, x, y] triples so they stay
 * compact in localStorage and cheap to sample during rendering.
 */
export function createGhostPath(start) {
  return [{ t: 0, x: start.x, y: start.y }];
}

export function recordGhostPoint(path, time, x, y) {
  if (!Array.isArray(path)) return path;
  const last = path[path.length - 1];
  const safeTime = Math.max(0, Number(time) || 0);
  if (last && last.x === x && last.y === y && safeTime - last.t < 0.08) return path;
  path.push({ t: Math.round(safeTime * 1000) / 1000, x, y });
  if (path.length > 5000) path.splice(1, path.length - 5000);
  return path;
}

export function compressGhostPath(path) {
  return path.map((point) => [point.t, point.x, point.y]);
}

/** Interpolates the ghost's position at `time` seconds into the run. */
export function sampleGhostPath(path, time) {
  if (!Array.isArray(path) || path.length === 0) return null;
  const target = Math.max(0, Number(time) || 0);
  if (target <= path[0].t) return { x: path[0].x, y: path[0].y, index: 0 };
  for (let i = 1; i < path.length; i += 1) {
    const point = path[i];
    if (point.t >= target) {
      const previous = path[i - 1];
      const span = point.t - previous.t;
      const fraction = span > 0 ? (target - previous.t) / span : 1;
      return {
        x: previous.x + (point.x - previous.x) * fraction,
        y: previous.y + (point.y - previous.y) * fraction,
        index: i
      };
    }
  }
  const last = path[path.length - 1];
  return { x: last.x, y: last.y, index: path.length - 1 };
}

/** True when the stored ghost can be drawn on this exact maze. */
export function ghostMatchesWorld(ghost, world) {
  if (!ghost || !world || !Array.isArray(ghost.path) || ghost.path.length < 2) return false;
  if (String(ghost.seed) !== String(world.seed)) return false;
  for (const point of ghost.path) {
    const x = Array.isArray(point) ? point[1] : point.x;
    const y = Array.isArray(point) ? point[2] : point.y;
    if (world.grid[y]?.[x] !== 0) return false;
  }
  return true;
}

export function normalizeGhostPath(record) {
  if (!record || !Array.isArray(record.path)) return null;
  const path = [];
  for (const point of record.path) {
    if (Array.isArray(point)) {
      const [t, x, y] = point;
      if (![t, x, y].every(Number.isFinite)) continue;
      path.push({ t, x, y });
    } else if (point && Number.isFinite(point.t) && Number.isFinite(point.x) && Number.isFinite(point.y)) {
      path.push({ t: point.t, x: point.x, y: point.y });
    }
  }
  if (path.length < 2) return null;
  return {
    seed: record.seed,
    time: Math.max(0, Number(record.time) || path[path.length - 1].t),
    score: Math.max(0, Number(record.score) || 0),
    path
  };
}

export function ghostKey(difficulty, levelId) {
  return `${difficulty}:${levelId}`;
}

/** Cells visited by a ghost path, useful for tests and minimap-style overlays. */
export function ghostCells(path) {
  return [...new Set(path.map((point) => keyOf(point.x, point.y)))];
}

export function formatGhostDelta(seconds) {
  const value = Math.abs(Number(seconds) || 0);
  return `${value.toFixed(1)}s`;
}
