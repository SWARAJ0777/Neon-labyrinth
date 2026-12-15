import { clamp, lerp } from '../core/utils.js';

/**
 * Grid-based movement controller with smooth interpolated rendering.
 * Collision decisions are injected by the game so the moving rules can be
 * tested independently of Canvas or DOM.
 */
export class GridMover {
  constructor(x, y, { stepDuration = 0.115 } = {}) {
    this.cellX = x;
    this.cellY = y;
    this.from = { x, y };
    this.to = { x, y };
    this.renderX = x;
    this.renderY = y;
    this.moving = false;
    this.progress = 0;
    this.stepDuration = Math.max(0.03, stepDuration);
    this.facing = { x: 1, y: 0 };
    this.steps = 0;
  }

  setStepDuration(duration) {
    this.stepDuration = clamp(duration, 0.03, 0.6);
  }

  get isMoving() {
    return this.moving;
  }

  get position() {
    return { x: this.renderX, y: this.renderY };
  }

  /** Begins a one-cell step. The caller must validate the destination first. */
  tryStart(dx, dy) {
    if (this.moving) return false;
    if (dx === 0 && dy === 0) return false;
    this.from = { x: this.cellX, y: this.cellY };
    this.to = { x: this.cellX + dx, y: this.cellY + dy };
    this.facing = { x: dx, y: dy };
    this.progress = 0;
    this.moving = true;
    return true;
  }

  /**
   * Advances interpolation. Returns the arrival event exactly once when a step
   * completes. Safe to call with large delta-time values.
   */
  update(dt) {
    if (!this.moving) return null;
    this.progress = Math.min(1, this.progress + Math.max(0, dt) / this.stepDuration);
    this.renderX = lerp(this.from.x, this.to.x, this.progress);
    this.renderY = lerp(this.from.y, this.to.y, this.progress);
    if (this.progress < 1) return null;

    this.cellX = this.to.x;
    this.cellY = this.to.y;
    this.renderX = this.cellX;
    this.renderY = this.cellY;
    this.moving = false;
    this.progress = 0;
    this.steps += 1;
    return {
      from: { x: this.from.x, y: this.from.y },
      to: { x: this.cellX, y: this.cellY }
    };
  }

  snapTo(x, y) {
    this.cellX = x;
    this.cellY = y;
    this.from = { x, y };
    this.to = { x, y };
    this.renderX = x;
    this.renderY = y;
    this.progress = 0;
    this.moving = false;
  }

  cancelStep() {
    this.moving = false;
    this.progress = 0;
    this.renderX = this.cellX;
    this.renderY = this.cellY;
  }

  reset(x, y) {
    this.snapTo(x, y);
    this.facing = { x: 1, y: 0 };
    this.steps = 0;
  }
}
