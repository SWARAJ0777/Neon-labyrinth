import { GAMEPLAY, HAZARDS, POWERUPS, getTheme, getTrail } from '../config.js';
import { getLaserState, getTrapState } from '../maze/generator.js';
import { clamp, hash2, keyOf, parseKey } from '../core/utils.js';
import { sampleGhostPath } from './ghost.js';

const COLORS = {
  bg0: '#03060d',
  bg1: '#07101f',
  floorA: '#081324',
  floorB: '#0a172a',
  wallA: '#15243f',
  wallB: '#0f1a30',
  cyan: '#4ff0ff',
  violet: '#8b6cff',
  gold: '#ffcc5c',
  danger: '#ff5a6e',
  orange: '#ff9f43',
  green: '#57f2a6',
  text: '#e8f5ff'
};

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/** Converts #rrggbb into an rgba() string for theme tinting. */
function withAlpha(hex, alpha) {
  const value = String(hex || '#4ff0ff').replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  const number = Number.parseInt(full, 16);
  if (!Number.isFinite(number)) return `rgba(79, 240, 255, ${alpha})`;
  const r = (number >> 16) & 255;
  const g = (number >> 8) & 255;
  const b = number & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export class MazeRenderer {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.game = game;
    this.world = null;
    this.spec = null;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.cell = 24;
    this.originX = 0;
    this.originY = 0;
    this.mazeW = 0;
    this.mazeH = 0;
    this.staticCanvas = document.createElement('canvas');
    this.staticCtx = this.staticCanvas.getContext('2d');
    this.resizeTimer = null;
    this.theme = getTheme('neon');
    this.fontFamily =
      (typeof getComputedStyle === 'function' && getComputedStyle(canvas).fontFamily) || 'sans-serif';

    this.resize = this.resize.bind(this);
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas.parentElement);
    } else {
      window.addEventListener('resize', this.resize);
    }
    this.resize();
  }

  setWorld(world, spec) {
    this.world = world;
    this.spec = spec;
    if (!world) {
      this.staticCanvas.width = 1;
      this.staticCanvas.height = 1;
      return;
    }
    this.buildStatic();
  }

  setTheme(theme) {
    this.theme = getTheme(theme?.id || theme);
    if (this.world && this.width >= 20) this.buildStatic();
  }

  clear() {
    if (!this.ctx) return;
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    const gradient = ctx.createLinearGradient(0, 0, 0, this.height);
    gradient.addColorStop(0, this.theme.floorB);
    gradient.addColorStop(1, '#03060d');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, this.width, this.height);
  }

  resize() {
    if (!this.canvas) return;
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (width === this.width && height === this.height && dpr === this.dpr) return;

    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.layout();
    if (this.world) this.buildStatic();
  }

  layout() {
    if (!this.world) return;
    const { cols, rows } = this.world;
    const padding = clamp(Math.min(this.width, this.height) * 0.025, 8, 22);
    const availableW = Math.max(20, this.width - padding * 2);
    const availableH = Math.max(20, this.height - padding * 2);
    const cell = Math.max(3, Math.floor(Math.min(availableW / cols, availableH / rows)));
    this.cell = cell;
    this.mazeW = cell * cols;
    this.mazeH = cell * rows;
    this.originX = Math.round((this.width - this.mazeW) / 2);
    this.originY = Math.round((this.height - this.mazeH) / 2);
  }

  buildStatic() {
    if (!this.world || this.width < 20 || this.height < 20) return;
    this.layout();
    const canvas = this.staticCanvas;
    canvas.width = Math.round(this.width * this.dpr);
    canvas.height = Math.round(this.height * this.dpr);
    const ctx = this.staticCtx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    const background = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.42,
      12,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.82
    );
    background.addColorStop(0, withAlpha(this.theme.accent, 0.14));
    background.addColorStop(0.55, this.theme.floorA);
    background.addColorStop(1, '#03060d');
    ctx.fillStyle = '#03060d';
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, this.width, this.height);

    // Faint global circuit grid behind the maze.
    ctx.save();
    ctx.strokeStyle = withAlpha(this.theme.accent, 0.04);
    ctx.lineWidth = 1;
    const gridStep = Math.max(22, this.cell * 2);
    for (let x = this.originX % gridStep; x < this.width; x += gridStep) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, this.height);
      ctx.stroke();
    }
    for (let y = this.originY % gridStep; y < this.height; y += gridStep) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(this.width, y + 0.5);
      ctx.stroke();
    }
    ctx.restore();

    const { cols, rows, grid } = this.world;
    const cell = this.cell;
    const ox = this.originX;
    const oy = this.originY;

    // Maze floor field / rounded frame.
    roundRect(ctx, ox - 4, oy - 4, this.mazeW + 8, this.mazeH + 8, Math.max(6, cell * 0.35));
    ctx.fillStyle = '#050b16';
    ctx.fill();
    ctx.strokeStyle = 'rgba(79, 240, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Floor tiles.
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        if (grid[y][x] !== 0) continue;
        const px = ox + x * cell;
        const py = oy + y * cell;
        const variation = hash2(x, y, this.world.seed || 1);
        ctx.fillStyle = variation > 0.5 ? this.theme.floorB : this.theme.floorA;
        ctx.fillRect(px, py, cell, cell);
        if (cell >= 11) {
          ctx.fillStyle = withAlpha(this.theme.accent, 0.018 + variation * 0.02);
          ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
        }
        // Micro circuit detail on a few floor cells.
        if (variation > 0.86 && cell >= 12) {
          ctx.strokeStyle = withAlpha(this.theme.accent, 0.12);
          ctx.lineWidth = Math.max(1, cell * 0.035);
          ctx.beginPath();
          ctx.moveTo(px + cell * 0.25, py + cell * 0.7);
          ctx.lineTo(px + cell * 0.5, py + cell * 0.7);
          ctx.lineTo(px + cell * 0.5, py + cell * 0.35);
          ctx.stroke();
          ctx.fillStyle = withAlpha(this.theme.accent, 0.24);
          ctx.beginPath();
          ctx.arc(px + cell * 0.5, py + cell * 0.7, Math.max(0.8, cell * 0.045), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Wall blocks. Cells are painted edge-to-edge so neighbouring walls merge
    // into continuous barriers instead of reading as a grid of separate tiles.
    const wallField = ctx.createLinearGradient(0, oy, 0, oy + this.mazeH);
    wallField.addColorStop(0, this.theme.wallA);
    wallField.addColorStop(0.55, this.theme.wallA);
    wallField.addColorStop(1, this.theme.wallB);
    const isWall = (x, y) =>
      x >= 0 && y >= 0 && x < cols && y < rows && grid[y][x] === 1;

    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        if (grid[y][x] !== 1) continue;
        const px = ox + x * cell;
        const py = oy + y * cell;
        ctx.fillStyle = wallField;
        ctx.fillRect(px, py, cell + 0.5, cell + 0.5);
        // Faint horizontal scanline texture for depth.
        if (cell >= 14) {
          ctx.fillStyle = 'rgba(6, 12, 24, 0.22)';
          for (let line = py + 5; line < py + cell - 2; line += Math.max(6, cell * 0.18)) {
            ctx.fillRect(px, line, cell, 1);
          }
        }
      }
    }

    // Edge lighting: only exposed faces catch the cyan rim light, so wall
    // masses get crisp silhouettes against the corridor floor.
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        if (grid[y][x] !== 1) continue;
        const px = ox + x * cell;
        const py = oy + y * cell;
        if (!isWall(x, y - 1)) {
          ctx.fillStyle = 'rgba(150, 210, 255, 0.18)';
          ctx.fillRect(px, py, cell, 1.5);
        }
        if (!isWall(x - 1, y)) {
          ctx.fillStyle = 'rgba(150, 210, 255, 0.08)';
          ctx.fillRect(px, py, 1, cell);
        }
        if (!isWall(x + 1, y)) {
          ctx.fillStyle = 'rgba(2, 6, 14, 0.5)';
          ctx.fillRect(px + cell - 1, py, 1, cell);
        }
        if (!isWall(x, y + 1)) {
          ctx.fillStyle = 'rgba(2, 6, 14, 0.55)';
          ctx.fillRect(px, py + cell - 1, cell, 1);
        }
      }
    }

    // Perimeter glow + corner brackets.
    ctx.save();
    roundRect(ctx, ox - 3, oy - 3, this.mazeW + 6, this.mazeH + 6, Math.max(5, cell * 0.3));
    ctx.strokeStyle = withAlpha(this.theme.accent, 0.4);
    ctx.lineWidth = 1.4;
    ctx.shadowColor = withAlpha(this.theme.accent, 0.5);
    ctx.shadowBlur = Math.min(26, cell * 1.1);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = withAlpha(this.theme.accent2, 0.45);
    ctx.lineWidth = 2;
    const corner = Math.max(10, cell * 0.9);
    const corners = [
      [ox - 5, oy - 5, 1, 1],
      [ox + this.mazeW + 5, oy - 5, -1, 1],
      [ox - 5, oy + this.mazeH + 5, 1, -1],
      [ox + this.mazeW + 5, oy + this.mazeH + 5, -1, -1]
    ];
    for (const [x, y, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(x + dx * corner, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * corner);
      ctx.stroke();
    }

    // Start pad.
    const start = this.world.start;
    const sx = ox + (start.x + 0.5) * cell;
    const sy = oy + (start.y + 0.5) * cell;
    ctx.save();
    ctx.strokeStyle = withAlpha(this.theme.accent, 0.48);
    ctx.lineWidth = Math.max(1, cell * 0.06);
    ctx.setLineDash([cell * 0.2, cell * 0.16]);
    ctx.beginPath();
    ctx.arc(sx, sy, cell * 0.32, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Exit base.
    const exit = this.world.exit;
    const ex = ox + (exit.x + 0.5) * cell;
    const ey = oy + (exit.y + 0.5) * cell;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 204, 92, 0.25)';
    ctx.lineWidth = Math.max(1, cell * 0.05);
    ctx.beginPath();
    ctx.arc(ex, ey, cell * 0.34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Gentle scanline texture over the board.
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
    for (let y = oy; y < oy + this.mazeH; y += 4) ctx.fillRect(ox, y, this.mazeW, 1);
    ctx.restore();
  }

  centerX(x) {
    return this.originX + (x + 0.5) * this.cell;
  }

  centerY(y) {
    return this.originY + (y + 0.5) * this.cell;
  }

  render(dt = 0) {
    if (!this.world || !this.game || !this.ctx || this.width < 20) return;
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = '#03060d';
    ctx.fillRect(0, 0, this.width, this.height);

    const reduced = Boolean(this.game.settings?.reducedMotion);
    const shake = reduced ? 0 : this.game.shake || 0;
    const offsetX = shake > 0 ? (Math.random() - 0.5) * shake * this.cell * 0.28 : 0;
    const offsetY = shake > 0 ? (Math.random() - 0.5) * shake * this.cell * 0.28 : 0;

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.drawImage(this.staticCanvas, 0, 0, this.width, this.height);

    const time = this.game.time;
    this.drawVisited(ctx, time);
    this.drawHintPath(ctx, time);
    this.drawDoors(ctx, time);
    this.drawCollapse(ctx, time);
    this.drawCoins(ctx, time);
    this.drawKeys(ctx, time);
    this.drawPowerups(ctx, time);
    this.drawExit(ctx, time);
    this.drawTraps(ctx, time);
    this.drawLasers(ctx, time);
    this.drawSentinels(ctx, time);
    this.drawHunters(ctx, time);
    this.drawGhost(ctx, time);
    this.drawPlayer(ctx, time);
    this.drawParticles(ctx);
    this.drawFloaters(ctx);
    ctx.restore();

    this.drawEdgeEffects(ctx);
  }

  drawVisited(ctx, time) {
    const visited = this.game.visited;
    if (!visited || visited.size === 0) return;
    const cell = this.cell;
    ctx.save();
    for (const key of visited) {
      const { x, y } = parseKey(key);
      const px = this.originX + x * cell;
      const py = this.originY + y * cell;
      ctx.fillStyle = 'rgba(79, 240, 255, 0.035)';
      ctx.fillRect(px, py, cell, cell);
    }
    ctx.restore();
  }

  drawHintPath(ctx, time) {
    const path = this.game.hintPath;
    if (!path || path.length < 2) return;
    const cell = this.cell;
    const alpha = Math.min(1, this.game.hintTimer / 0.7);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = 'rgba(79, 240, 255, 0.8)';
    ctx.lineWidth = Math.max(2, cell * 0.12);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(79, 240, 255, 0.8)';
    ctx.shadowBlur = Math.min(18, cell * 0.7);
    ctx.setLineDash([cell * 0.22, cell * 0.16]);
    ctx.lineDashOffset = -time * cell * 2;
    ctx.beginPath();
    ctx.moveTo(this.centerX(path[0].x), this.centerY(path[0].y));
    for (let i = 1; i < path.length; i += 1) {
      ctx.lineTo(this.centerX(path[i].x), this.centerY(path[i].y));
    }
    ctx.stroke();
    ctx.setLineDash([]);

    const end = path[path.length - 1];
    const pulse = 0.5 + Math.sin(time * 4) * 0.2;
    ctx.globalAlpha = alpha * pulse;
    ctx.beginPath();
    ctx.arc(this.centerX(end.x), this.centerY(end.y), cell * 0.36, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffcc5c';
    ctx.stroke();
    ctx.restore();
  }

  drawDoors(ctx, time) {
    const cell = this.cell;
    for (const door of this.world.doors) {
      const x = this.originX + door.x * cell;
      const y = this.originY + door.y * cell;
      const cx = x + cell / 2;
      const cy = y + cell / 2;
      const hasKey = this.game.keysCollected > 0;

      if (door.open) {
        ctx.save();
        ctx.globalAlpha = 0.5 + Math.sin(time * 3) * 0.12;
        ctx.strokeStyle = 'rgba(79, 240, 255, 0.6)';
        ctx.lineWidth = Math.max(1, cell * 0.05);
        ctx.setLineDash([cell * 0.12, cell * 0.12]);
        roundRect(ctx, x + cell * 0.12, y + cell * 0.12, cell * 0.76, cell * 0.76, cell * 0.14);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      // Locked vault door.
      ctx.save();
      roundRect(ctx, x + cell * 0.09, y + cell * 0.09, cell * 0.82, cell * 0.82, cell * 0.14);
      ctx.fillStyle = 'rgba(9, 18, 34, 0.88)';
      ctx.fill();
      ctx.strokeStyle = hasKey ? 'rgba(79, 240, 255, 0.75)' : 'rgba(255, 90, 110, 0.6)';
      ctx.lineWidth = Math.max(1.2, cell * 0.055);
      ctx.shadowColor = hasKey ? 'rgba(79, 240, 255, 0.5)' : 'rgba(255, 90, 110, 0.35)';
      ctx.shadowBlur = Math.min(14, cell * 0.5);
      ctx.stroke();

      // Bars.
      ctx.shadowBlur = 0;
      ctx.strokeStyle = hasKey ? 'rgba(79, 240, 255, 0.28)' : 'rgba(255, 90, 110, 0.28)';
      ctx.lineWidth = Math.max(1, cell * 0.04);
      for (let i = 1; i <= 2; i += 1) {
        const bx = x + (cell * i) / 3;
        ctx.beginPath();
        ctx.moveTo(bx, y + cell * 0.2);
        ctx.lineTo(bx, y + cell * 0.8);
        ctx.stroke();
      }

      // Lock glyph.
      const lockW = cell * 0.22;
      const lockH = cell * 0.18;
      ctx.strokeStyle = hasKey ? '#9ff9ff' : '#ff9aa7';
      ctx.fillStyle = hasKey ? '#9ff9ff' : '#ff9aa7';
      ctx.lineWidth = Math.max(1, cell * 0.04);
      roundRect(ctx, cx - lockW / 2, cy - lockH * 0.1, lockW, lockH, lockW * 0.18);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy - lockH * 0.1, lockW * 0.28, Math.PI, 0);
      ctx.stroke();
      ctx.restore();
    }
  }

  drawCollapse(ctx, time) {
    const cell = this.cell;
    const player = this.game.player;
    for (const entry of this.game.collapseAt?.values() || []) {
      const { tile, state } = entry;
      const x = this.originX + tile.x * cell;
      const y = this.originY + tile.y * cell;
      const cx = x + cell / 2;
      const cy = y + cell / 2;
      const standing =
        player && player.cellX === tile.x && player.cellY === tile.y;
      ctx.save();

      if (state === 'solid') {
        ctx.globalAlpha = standing ? 0.7 : 0.34;
        ctx.strokeStyle = withAlpha(this.theme.accent2, 0.75);
        ctx.lineWidth = Math.max(1, cell * 0.035);
        ctx.setLineDash([cell * 0.12, cell * 0.1]);
        roundRect(ctx, x + cell * 0.12, y + cell * 0.12, cell * 0.76, cell * 0.76, cell * 0.1);
        ctx.stroke();
        ctx.setLineDash([]);
        // Stress cracks hint that the plate is fragile.
        ctx.globalAlpha = 0.3;
        ctx.beginPath();
        ctx.moveTo(cx - cell * 0.14, cy - cell * 0.2);
        ctx.lineTo(cx - cell * 0.02, cy - cell * 0.02);
        ctx.lineTo(cx + cell * 0.16, cy + cell * 0.18);
        ctx.stroke();
      } else if (state === 'warning') {
        const pulse = 0.5 + Math.sin(time * 16 + tile.id) * 0.5;
        ctx.fillStyle = `rgba(255, 159, 67, ${0.12 + pulse * 0.18})`;
        ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
        ctx.strokeStyle = `rgba(255, 159, 67, ${0.55 + pulse * 0.35})`;
        ctx.lineWidth = Math.max(1.2, cell * 0.05);
        roundRect(ctx, x + cell * 0.1, y + cell * 0.1, cell * 0.8, cell * 0.8, cell * 0.1);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + cell * 0.28, y + cell * 0.28);
        ctx.lineTo(cx, cy);
        ctx.lineTo(x + cell * 0.7, y + cell * 0.72);
        ctx.stroke();
      } else {
        // Gone: a dark pit with a rebuilding countdown ring.
        const progress = clamp(1 - entry.timer / Math.max(0.001, tile.respawn), 0, 1);
        ctx.fillStyle = '#01040a';
        ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
        const pit = ctx.createRadialGradient(cx, cy, cell * 0.05, cx, cy, cell * 0.5);
        pit.addColorStop(0, 'rgba(0, 0, 0, 0.95)');
        pit.addColorStop(1, 'rgba(30, 20, 55, 0.45)');
        ctx.fillStyle = pit;
        ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
        ctx.strokeStyle = 'rgba(139, 108, 255, 0.35)';
        ctx.lineWidth = Math.max(1, cell * 0.035);
        ctx.strokeRect(x + cell * 0.14, y + cell * 0.14, cell * 0.72, cell * 0.72);
        ctx.strokeStyle = 'rgba(139, 108, 255, 0.8)';
        ctx.lineWidth = Math.max(1.4, cell * 0.06);
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  drawLasers(ctx, time) {
    const cell = this.cell;
    const colorblind = Boolean(this.game.settings?.colorblind);
    for (const laser of this.game.lasersAt?.values() || []) {
      const state = getLaserState(laser, this.game.time);
      const cx = this.centerX(laser.x);
      const cy = this.centerY(laser.y);
      const vertical = laser.axis === 'horizontal';
      const half = cell * 0.42;
      const x1 = vertical ? cx : cx - half;
      const x2 = vertical ? cx : cx + half;
      const y1 = vertical ? cy - half : cy;
      const y2 = vertical ? cy + half : cy;

      ctx.save();
      // Emitter nodes.
      ctx.fillStyle = state.active
        ? colorblind
          ? '#ffe066'
          : '#ff8a98'
        : 'rgba(255, 159, 67, 0.55)';
      for (const [nx, ny] of [
        [x1, y1],
        [x2, y2]
      ]) {
        ctx.beginPath();
        ctx.arc(nx, ny, Math.max(1.4, cell * 0.07), 0, Math.PI * 2);
        ctx.fill();
      }

      if (state.active) {
        ctx.strokeStyle = colorblind ? '#ffe066' : HAZARDS.laser.color;
        ctx.lineWidth = Math.max(2, cell * 0.11);
        ctx.shadowColor = colorblind ? 'rgba(255, 224, 102, 0.9)' : 'rgba(255, 90, 110, 0.9)';
        ctx.shadowBlur = Math.min(22, cell * 0.8);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.shadowBlur = 0;
        // Cross-hatch marks read clearly without relying on colour.
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.lineWidth = Math.max(1, cell * 0.035);
        for (let i = -1; i <= 1; i += 1) {
          const offset = i * cell * 0.18;
          ctx.beginPath();
          if (vertical) {
            ctx.moveTo(cx - cell * 0.12, cy + offset);
            ctx.lineTo(cx + cell * 0.12, cy + offset);
          } else {
            ctx.moveTo(cx + offset, cy - cell * 0.12);
            ctx.lineTo(cx + offset, cy + cell * 0.12);
          }
          ctx.stroke();
        }
      } else {
        const pulse = 0.5 + Math.sin(time * 7 + laser.id) * 0.5;
        ctx.strokeStyle = state.warning
          ? `rgba(255, 159, 67, ${0.6 + pulse * 0.35})`
          : 'rgba(255, 159, 67, 0.18)';
        ctx.lineWidth = Math.max(1, cell * (state.warning ? 0.06 : 0.035));
        ctx.setLineDash([cell * 0.12, cell * 0.11]);
        ctx.lineDashOffset = -time * cell * 0.6;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }
  }

  drawHunters(ctx, time) {
    const cell = this.cell;
    const colorblind = Boolean(this.game.settings?.colorblind);
    const glow = colorblind ? '#9d7bff' : HAZARDS.hunter.color;
    for (const hunter of this.game.hunters || []) {
      const sx = this.centerX(hunter.x);
      const sy = this.centerY(hunter.y);
      const radius = Math.max(3, cell * 0.24);
      const stunned = hunter.stun > 0;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.globalAlpha = stunned ? 0.45 : 1;

      // Threat ring.
      ctx.strokeStyle = withAlpha(glow, 0.35 + Math.sin(time * 6 + hunter.id) * 0.15);
      ctx.lineWidth = Math.max(0.8, cell * 0.028);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 1.7, 0, Math.PI * 2);
      ctx.stroke();

      // Rotating blades.
      ctx.rotate(time * 2.4 + hunter.id);
      ctx.strokeStyle = withAlpha(glow, 0.85);
      ctx.lineWidth = Math.max(1, cell * 0.04);
      for (let i = 0; i < 4; i += 1) {
        const angle = (Math.PI / 2) * i;
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * radius * 0.5, Math.sin(angle) * radius * 0.5);
        ctx.lineTo(Math.cos(angle) * radius * 1.35, Math.sin(angle) * radius * 1.35);
        ctx.stroke();
      }

      // Core.
      ctx.rotate(-(time * 2.4 + hunter.id));
      ctx.fillStyle = 'rgba(30, 4, 26, 0.95)';
      ctx.strokeStyle = glow;
      ctx.lineWidth = Math.max(1.2, cell * 0.05);
      ctx.shadowColor = withAlpha(glow, 0.85);
      ctx.shadowBlur = Math.min(16, cell * 0.55);
      ctx.beginPath();
      for (let i = 0; i < 6; i += 1) {
        const angle = (Math.PI / 3) * i - Math.PI / 2;
        const px = Math.cos(angle) * radius;
        const py = Math.sin(angle) * radius;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      // Slit eye.
      ctx.fillStyle = stunned ? '#a6bdd5' : '#ffd2f5';
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 0.36, radius * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (stunned) {
        ctx.save();
        ctx.fillStyle = 'rgba(166, 189, 213, 0.8)';
        ctx.font = `700 ${Math.max(7, cell * 0.24)}px ${this.fontFamily}`;
        ctx.textAlign = 'center';
        ctx.fillText('RESET', sx, sy - cell * 0.6);
        ctx.restore();
      }
    }
  }

  drawGhost(ctx, time) {
    const ghost = this.game.getGhostPosition?.();
    if (!ghost) return;
    const cell = this.cell;
    const x = this.centerX(ghost.x);
    const y = this.centerY(ghost.y);
    const radius = Math.max(3, cell * 0.22);
    const color = '#a78bfa';
    ctx.save();
    ctx.globalAlpha = 0.55;
    const glow = ctx.createRadialGradient(x, y, 1, x, y, cell * 0.7);
    glow.addColorStop(0, 'rgba(167, 139, 250, 0.35)');
    glow.addColorStop(1, 'rgba(167, 139, 250, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, cell * 0.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, cell * 0.045);
    ctx.setLineDash([cell * 0.11, cell * 0.09]);
    ctx.beginPath();
    ctx.arc(x, y, radius * 1.15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // Ghost core: hollow diamond.
    ctx.fillStyle = 'rgba(20, 12, 40, 0.55)';
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.lineTo(x + radius * 0.8, y);
    ctx.lineTo(x, y + radius);
    ctx.lineTo(x - radius * 0.8, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.globalAlpha = 0.65 + Math.sin(time * 4) * 0.2;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.9, radius * 0.22), 0, Math.PI * 2);
    ctx.fill();
    if (cell > 18) {
      ctx.globalAlpha = 0.7;
      ctx.font = `600 ${Math.max(7, cell * 0.2)}px ${this.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.fillText('GHOST', x, y - cell * 0.55);
    }
    ctx.restore();
  }

  drawCoins(ctx, time) {
    const cell = this.cell;
    for (const [key, coins] of this.game.coinsAt) {
      const door = this.game.doorsAt.get(key);
      if (door && !door.open) continue;
      const { x, y } = parseKey(key);
      const cx = this.centerX(x);
      const cy = this.centerY(y);
      coins.forEach((coin, index) => {
        const phase = hash2(coin.x, coin.y, coin.id || index) * Math.PI * 2;
        const bob = Math.sin(time * 3.4 + phase + index) * cell * 0.045;
        const offset = coins.length > 1 ? (index - (coins.length - 1) / 2) * cell * 0.18 : 0;
        const radius = Math.max(1.7, cell * 0.15);
        ctx.save();
        ctx.translate(cx + offset, cy + bob);
        ctx.shadowColor = 'rgba(255, 204, 92, 0.75)';
        ctx.shadowBlur = Math.min(12, cell * 0.42);
        ctx.fillStyle = '#ffd975';
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#c89128';
        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.62, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 246, 200, 0.9)';
        ctx.lineWidth = Math.max(0.8, cell * 0.028);
        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.62, 0, Math.PI * 2);
        ctx.stroke();
        if (cell > 14) {
          ctx.strokeStyle = 'rgba(255, 246, 200, 0.8)';
          ctx.beginPath();
          ctx.moveTo(0, -radius * 0.35);
          ctx.lineTo(0, radius * 0.35);
          ctx.stroke();
        }
        ctx.restore();
      });
    }
  }

  drawKeys(ctx, time) {
    const cell = this.cell;
    for (const key of this.game.keysAt.values()) {
      const cx = this.centerX(key.x);
      const cy = this.centerY(key.y);
      const bob = Math.sin(time * 2.7 + key.id) * cell * 0.06;
      const rotation = Math.sin(time * 2 + key.id) * 0.12 - 0.35;
      const size = Math.max(3.5, cell * 0.28);
      ctx.save();
      ctx.translate(cx, cy + bob);
      ctx.rotate(rotation);
      ctx.shadowColor = 'rgba(255, 204, 92, 0.9)';
      ctx.shadowBlur = Math.min(16, cell * 0.6);
      ctx.strokeStyle = '#ffe28b';
      ctx.fillStyle = '#ffe28b';
      ctx.lineWidth = Math.max(1.2, size * 0.18);
      ctx.beginPath();
      ctx.arc(-size * 0.42, 0, size * 0.34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-size * 0.08, 0);
      ctx.lineTo(size * 0.65, 0);
      ctx.lineTo(size * 0.65, size * 0.28);
      ctx.moveTo(size * 0.32, 0);
      ctx.lineTo(size * 0.32, size * 0.34);
      ctx.stroke();
      ctx.restore();
    }
  }

  drawPowerups(ctx, time) {
    const cell = this.cell;
    for (const powerup of this.game.powerupsAt.values()) {
      const config = POWERUPS[powerup.type];
      if (!config) continue;
      const cx = this.centerX(powerup.x);
      const cy = this.centerY(powerup.y);
      const pulse = 0.5 + Math.sin(time * 3 + powerup.id) * 0.5;
      const radius = Math.max(3, cell * 0.27);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.shadowColor = config.color;
      ctx.shadowBlur = Math.min(22, cell * (0.5 + pulse * 0.3));
      ctx.strokeStyle = config.color;
      ctx.fillStyle = 'rgba(6, 14, 26, 0.9)';
      ctx.lineWidth = Math.max(1.2, cell * 0.05);
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 0.3 + pulse * 0.35;
      ctx.beginPath();
      ctx.arc(0, 0, radius + cell * 0.1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      this.drawPowerupGlyph(ctx, powerup.type, radius * 0.62, config.color);
      ctx.restore();
    }
  }

  drawPowerupGlyph(ctx, type, size, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1, size * 0.17);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (type === 'shield') {
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.lineTo(size * 0.78, -size * 0.55);
      ctx.lineTo(size * 0.78, size * 0.08);
      ctx.quadraticCurveTo(size * 0.7, size * 0.72, 0, size);
      ctx.quadraticCurveTo(-size * 0.7, size * 0.72, -size * 0.78, size * 0.08);
      ctx.lineTo(-size * 0.78, -size * 0.55);
      ctx.closePath();
      ctx.stroke();
    } else if (type === 'time') {
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -size * 0.5);
      ctx.lineTo(0, 0);
      ctx.lineTo(size * 0.45, size * 0.3);
      ctx.stroke();
    } else if (type === 'speed') {
      ctx.beginPath();
      ctx.moveTo(-size * 0.12, -size);
      ctx.lineTo(-size * 0.82, size * 0.12);
      ctx.lineTo(-size * 0.1, size * 0.12);
      ctx.lineTo(-size * 0.3, size);
      ctx.lineTo(size * 0.85, -size * 0.25);
      ctx.lineTo(size * 0.1, -size * 0.25);
      ctx.closePath();
      ctx.fill();
    } else if (type === 'detect') {
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.95, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(0.9, size * 0.13), 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(size * 0.66, -size * 0.66);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawExit(ctx, time) {
    const cell = this.cell;
    const exit = this.world.exit;
    const cx = this.centerX(exit.x);
    const cy = this.centerY(exit.y);
    const unlocked = this.game.keysCollected >= this.world.totalKeys;
    ctx.save();
    ctx.translate(cx, cy);

    if (unlocked) {
      const pulse = 0.5 + Math.sin(time * 3.2) * 0.5;
      const radius = cell * (0.3 + pulse * 0.05);
      const gradient = ctx.createRadialGradient(0, 0, 1, 0, 0, cell * 0.6);
      gradient.addColorStop(0, 'rgba(255, 246, 200, 0.95)');
      gradient.addColorStop(0.35, 'rgba(255, 204, 92, 0.72)');
      gradient.addColorStop(0.7, 'rgba(139, 108, 255, 0.24)');
      gradient.addColorStop(1, 'rgba(139, 108, 255, 0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(0, 0, cell * 0.58, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 230, 150, 0.9)';
      ctx.lineWidth = Math.max(1.2, cell * 0.055);
      ctx.shadowColor = 'rgba(255, 204, 92, 0.8)';
      ctx.shadowBlur = Math.min(20, cell * 0.7);
      for (let ring = 0; ring < 2; ring += 1) {
        ctx.beginPath();
        ctx.arc(0, 0, radius + ring * cell * 0.09, time * (ring ? -1.2 : 1.6), time * (ring ? -1.2 : 1.6) + Math.PI * 1.35);
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255, 250, 230, 0.95)';
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(1.6, radius * 0.22), 0, Math.PI * 2);
      ctx.fill();
      if (cell > 18) {
        ctx.fillStyle = 'rgba(255, 230, 150, 0.75)';
        ctx.font = `600 ${Math.max(7, cell * 0.24)}px ${this.fontFamily}`;
        ctx.textAlign = 'center';
        ctx.fillText('EXIT', 0, -cell * 0.5);
      }
    } else {
      ctx.strokeStyle = 'rgba(255, 204, 92, 0.4)';
      ctx.fillStyle = 'rgba(9, 16, 29, 0.8)';
      ctx.lineWidth = Math.max(1, cell * 0.05);
      ctx.beginPath();
      for (let i = 0; i < 6; i += 1) {
        const angle = (Math.PI / 3) * i - Math.PI / 2;
        const px = Math.cos(angle) * cell * 0.29;
        const py = Math.sin(angle) * cell * 0.29;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -cell * 0.02, cell * 0.11, Math.PI, 0);
      ctx.stroke();
      ctx.strokeRect(-cell * 0.1, 0, cell * 0.2, cell * 0.15);
      ctx.fillStyle = 'rgba(255, 204, 92, 0.5)';
      ctx.beginPath();
      ctx.arc(0, cell * 0.07, Math.max(0.7, cell * 0.025), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawTraps(ctx, time) {
    const cell = this.cell;
    const player = this.game.player;
    const detect = this.game.effects.detect > 0;
    const colorblind = Boolean(this.game.settings?.colorblind);
    for (const trap of this.world.traps) {
      const state = getTrapState(trap, time);
      const cx = this.centerX(trap.x);
      const cy = this.centerY(trap.y);
      const revealed =
        detect &&
        player &&
        Math.hypot(player.renderX - trap.x, player.renderY - trap.y) <= GAMEPLAY.detectRadius;
      const warningPulse = 0.5 + Math.sin(time * 9 + trap.id) * 0.5;
      const baseColor = state.active
        ? colorblind
          ? 'rgba(255, 224, 102, 0.95)'
          : 'rgba(255, 90, 110, 0.9)'
        : state.warning
          ? colorblind
            ? `rgba(77, 163, 255, ${0.5 + warningPulse * 0.4})`
            : `rgba(255, 159, 67, ${0.45 + warningPulse * 0.4})`
          : revealed
            ? colorblind
              ? 'rgba(255, 224, 102, 0.5)'
              : 'rgba(255, 90, 110, 0.42)'
            : colorblind
              ? 'rgba(255, 224, 102, 0.24)'
              : 'rgba(255, 90, 110, 0.18)';

      ctx.save();
      roundRect(ctx, cx - cell * 0.36, cy - cell * 0.36, cell * 0.72, cell * 0.72, cell * 0.12);
      ctx.fillStyle = state.active ? 'rgba(90, 12, 24, 0.6)' : 'rgba(40, 9, 18, 0.3)';
      ctx.fill();
      ctx.strokeStyle = baseColor;
      ctx.lineWidth = Math.max(1, cell * 0.045);
      if (revealed) {
        ctx.shadowColor = state.active ? 'rgba(255, 90, 110, 0.9)' : 'rgba(255, 159, 67, 0.6)';
        ctx.shadowBlur = Math.min(16, cell * 0.5);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Retracted spikes / warning icon.
      if (state.active) {
        ctx.fillStyle = colorblind ? '#ffe066' : 'rgba(255, 120, 135, 0.95)';
        const spikes = 5;
        const width = cell * 0.54;
        for (let i = 0; i < spikes; i += 1) {
          const x = cx - width / 2 + (i / (spikes - 1)) * width;
          const h = cell * (0.16 + (i % 2) * 0.08);
          ctx.beginPath();
          ctx.moveTo(x - cell * 0.055, cy + cell * 0.15);
          ctx.lineTo(x, cy + cell * 0.15 - h);
          ctx.lineTo(x + cell * 0.055, cy + cell * 0.15);
          ctx.closePath();
          ctx.fill();
        }
      } else {
        ctx.strokeStyle = baseColor;
        ctx.lineWidth = Math.max(1, cell * 0.035);
        ctx.beginPath();
        ctx.moveTo(cx, cy - cell * 0.1);
        ctx.lineTo(cx + cell * 0.12, cy + cell * 0.1);
        ctx.lineTo(cx - cell * 0.12, cy + cell * 0.1);
        ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = baseColor;
        ctx.beginPath();
        ctx.arc(cx, cy + cell * 0.04, Math.max(0.7, cell * 0.02), 0, Math.PI * 2);
        ctx.fill();
      }

      if (revealed) {
        const period = trap.period;
        const fraction = state.active ? 1 : state.untilChange > 0 ? 1 - state.untilChange / (period - trap.activeTime) : 0;
        ctx.strokeStyle = state.active ? 'rgba(255, 90, 110, 0.9)' : 'rgba(79, 240, 255, 0.65)';
        ctx.lineWidth = Math.max(1.2, cell * 0.05);
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.43, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(fraction, 0, 1));
        ctx.stroke();
        ctx.setLineDash([cell * 0.08, cell * 0.08]);
        ctx.strokeStyle = 'rgba(255, 159, 67, 0.35)';
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.55, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }
  }

  drawSentinels(ctx, time) {
    const cell = this.cell;
    const detect = this.game.effects.detect > 0;
    const player = this.game.player;
    for (const sentinel of this.game.sentinels || this.world.sentinels) {
      const sx = this.centerX(sentinel.x);
      const sy = this.centerY(sentinel.y);
      const distance = player
        ? Math.hypot(player.renderX - sentinel.x, player.renderY - sentinel.y)
        : 999;

      if (detect && distance <= GAMEPLAY.detectRadius + 3) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 90, 110, 0.32)';
        ctx.lineWidth = Math.max(1, cell * 0.045);
        ctx.setLineDash([cell * 0.14, cell * 0.18]);
        ctx.beginPath();
        sentinel.route.forEach((point, index) => {
          const px = this.centerX(point.x);
          const py = this.centerY(point.y);
          if (index === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = 'rgba(255, 90, 110, 0.22)';
        ctx.beginPath();
        ctx.arc(sx, sy, cell * 0.9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(time * 1.8 + sentinel.id);
      ctx.shadowColor = 'rgba(255, 90, 110, 0.9)';
      ctx.shadowBlur = Math.min(18, cell * 0.6);
      ctx.strokeStyle = '#ff8a98';
      ctx.fillStyle = 'rgba(70, 7, 18, 0.9)';
      ctx.lineWidth = Math.max(1.2, cell * 0.05);
      const radius = Math.max(2.8, cell * 0.23);
      ctx.beginPath();
      ctx.moveTo(0, -radius);
      ctx.lineTo(radius, 0);
      ctx.lineTo(0, radius);
      ctx.lineTo(-radius, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ff5a6e';
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(1.2, radius * 0.35), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Outer scan ring.
      ctx.save();
      ctx.globalAlpha = 0.32 + Math.sin(time * 5 + sentinel.id) * 0.12;
      ctx.strokeStyle = 'rgba(255, 90, 110, 0.7)';
      ctx.lineWidth = Math.max(0.8, cell * 0.025);
      ctx.beginPath();
      ctx.arc(sx, sy, radius * 1.9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  drawPlayer(ctx, time) {
    const player = this.game.player;
    if (!player) return;
    const cell = this.cell;
    const x = this.centerX(player.renderX);
    const y = this.centerY(player.renderY);
    const reduced = Boolean(this.game.settings?.reducedMotion);

    // Motion trail, styled by the equipped cosmetic.
    if (this.game.settings?.motionTrail !== false && this.game.trail.length > 0) {
      const trail = this.game.trailStyle || getTrail('classic');
      if (trail.style === 'ribbon') {
        ctx.save();
        ctx.strokeStyle = withAlpha(trail.color, 0.4);
        ctx.lineWidth = Math.max(1.4, cell * 0.09);
        ctx.lineCap = 'round';
        ctx.beginPath();
        this.game.trail.forEach((sample, step) => {
          const sx = this.centerX(sample.x);
          const sy = this.centerY(sample.y);
          if (step === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.restore();
      }
      for (let index = 0; index < this.game.trail.length; index += 1) {
        const point = this.game.trail[index];
        const life = point.life / point.max;
        if (life <= 0) continue;
        const px = this.centerX(point.x);
        const py = this.centerY(point.y);
        if (trail.style === 'streak') {
          ctx.strokeStyle = withAlpha(trail.color, life * 0.5);
          ctx.lineWidth = Math.max(1, cell * 0.13 * life);
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(x, y);
          ctx.stroke();
        } else if (trail.style === 'spark') {
          const wobble = Math.sin(index * 1.7 + time * 12) * cell * 0.16;
          ctx.fillStyle = withAlpha(trail.color, life * 0.7);
          ctx.fillRect(
            px + wobble,
            py - wobble,
            Math.max(1.2, cell * 0.07),
            Math.max(1.2, cell * 0.07)
          );
        } else if (trail.style === 'dots') {
          ctx.fillStyle = withAlpha(trail.color, life * 0.34);
          ctx.beginPath();
          ctx.arc(px, py, Math.max(0.8, cell * 0.17 * life), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Detection aura.
    if (this.game.effects.detect > 0) {
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.strokeStyle = 'rgba(127, 255, 212, 0.55)';
      ctx.lineWidth = Math.max(1, cell * 0.035);
      ctx.setLineDash([cell * 0.2, cell * 0.22]);
      ctx.lineDashOffset = -time * cell * 0.8;
      ctx.beginPath();
      ctx.arc(x, y, GAMEPLAY.detectRadius * cell, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const flickering = this.game.invulnerable > 0;
    const alpha = flickering ? 0.55 + Math.abs(Math.sin(time * 18)) * 0.45 : 1;

    ctx.save();
    ctx.globalAlpha = alpha;
    if (!reduced) {
      const glow = ctx.createRadialGradient(x, y, 1, x, y, cell * 0.8);
      glow.addColorStop(0, 'rgba(79, 240, 255, 0.5)');
      glow.addColorStop(1, 'rgba(79, 240, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, cell * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }

    if (this.game.effects.speed > 0) {
      ctx.strokeStyle = 'rgba(139, 108, 255, 0.6)';
      ctx.lineWidth = Math.max(1, cell * 0.045);
      for (let i = 0; i < 3; i += 1) {
        const offset = Math.sin(time * 15 + i * 2) * cell * 0.28;
        ctx.beginPath();
        ctx.moveTo(x - player.facing.x * cell * 0.35, y - player.facing.y * cell * 0.35 + offset * 0.25);
        ctx.lineTo(x - player.facing.x * cell * 0.68, y - player.facing.y * cell * 0.68 + offset * 0.25);
        ctx.stroke();
      }
    }

    const bodyRadius = Math.max(3, cell * 0.24);
    const bodyGradient = ctx.createRadialGradient(x - bodyRadius * 0.3, y - bodyRadius * 0.35, 1, x, y, bodyRadius);
    bodyGradient.addColorStop(0, '#ffffff');
    bodyGradient.addColorStop(0.32, '#a8fbff');
    bodyGradient.addColorStop(0.75, '#36d7ee');
    bodyGradient.addColorStop(1, '#106a9b');
    ctx.shadowColor = 'rgba(79, 240, 255, 0.9)';
    ctx.shadowBlur = Math.min(22, cell * 0.75);
    ctx.fillStyle = bodyGradient;
    ctx.beginPath();
    ctx.arc(x, y, bodyRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(210, 255, 255, 0.85)';
    ctx.lineWidth = Math.max(0.8, cell * 0.03);
    ctx.stroke();

    // Direction indicator.
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(player.facing.y, player.facing.x));
    ctx.fillStyle = 'rgba(4, 23, 35, 0.75)';
    ctx.beginPath();
    ctx.moveTo(bodyRadius * 0.95, 0);
    ctx.lineTo(bodyRadius * 0.15, -bodyRadius * 0.42);
    ctx.lineTo(bodyRadius * 0.15, bodyRadius * 0.42);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Shield bubble.
    if (this.game.effects.shield > 0) {
      const pulse = 0.5 + Math.sin(time * 5) * 0.5;
      ctx.strokeStyle = `rgba(79, 240, 255, ${0.55 + pulse * 0.3})`;
      ctx.lineWidth = Math.max(1.2, cell * 0.055);
      ctx.shadowColor = 'rgba(79, 240, 255, 0.8)';
      ctx.shadowBlur = Math.min(20, cell * 0.6);
      ctx.beginPath();
      ctx.arc(x, y, cell * (0.4 + pulse * 0.025), 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.4 + pulse * 0.2;
      ctx.setLineDash([cell * 0.1, cell * 0.14]);
      ctx.beginPath();
      ctx.arc(x, y, cell * 0.49, time, time + Math.PI * 1.6);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  drawParticles(ctx) {
    const cell = this.cell;
    for (const particle of this.game.particles) {
      const alpha = clamp(particle.life / particle.maxLife, 0, 1);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(
        this.centerX(particle.x - 0.5),
        this.centerY(particle.y - 0.5),
        Math.max(0.7, particle.size * cell),
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawFloaters(ctx) {
    const cell = this.cell;
    for (const floater of this.game.floaters) {
      const alpha = clamp(floater.life / floater.maxLife, 0, 1);
      const size = clamp(cell * 0.36, 8, 16);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = floater.color;
      ctx.font = `700 ${size}px ${this.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 6;
      ctx.fillText(floater.text, this.centerX(floater.x - 0.5), this.centerY(floater.y - 0.5));
      ctx.restore();
    }
  }

  drawEdgeEffects(ctx) {
    const critical = this.game.remaining <= GAMEPLAY.criticalTimeThreshold;
    const vignette = ctx.createRadialGradient(
      this.width / 2,
      this.height / 2,
      Math.min(this.width, this.height) * 0.3,
      this.width / 2,
      this.height / 2,
      Math.max(this.width, this.height) * 0.72
    );
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, critical ? 'rgba(60, 4, 12, 0.5)' : 'rgba(0, 0, 0, 0.42)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, this.width, this.height);

    if (this.game.flash > 0 && !this.game.settings?.reducedMotion) {
      ctx.fillStyle = `rgba(255, 40, 70, ${this.game.flash * 0.15})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }
  }
}
