/**
 * requestAnimationFrame loop with a single-flight guarantee. Calling start()
 * twice can never create two animation loops.
 */
export class GameLoop {
  constructor(onFrame) {
    this.onFrame = onFrame;
    this.running = false;
    this.rafId = null;
    this.lastTime = 0;
    this.frame = this.frame.bind(this);
  }

  start() {
    if (this.running) return false;
    this.running = true;
    this.lastTime = 0;
    this.rafId = requestAnimationFrame(this.frame);
    return true;
  }

  stop() {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  frame(timestamp) {
    if (!this.running) return;
    const dt = this.lastTime === 0 ? 0 : Math.min(0.2, (timestamp - this.lastTime) / 1000);
    this.lastTime = timestamp;
    this.onFrame(dt, timestamp);
    if (this.running) this.rafId = requestAnimationFrame(this.frame);
  }
}
