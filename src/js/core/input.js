const DIRECTION_KEYS = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyW: 'up',
  KeyS: 'down',
  KeyA: 'left',
  KeyD: 'right'
};

const ACTION_KEYS = {
  Escape: 'pause',
  KeyP: 'pause',
  KeyH: 'hint',
  KeyM: 'mute'
};

/**
 * Keyboard + virtual (touch) direction manager. Held directions are stored as
 * an ordered stack so releasing one input never cancels another that is still
 * held.
 */
export class InputManager {
  constructor() {
    this.enabled = false;
    this.sources = [];
    this.currentDirection = null;
    this.onDirection = null;
    this.onAction = null;
    this.gamepadEnabled = true;
    this.padDirection = null;
    this.padPressed = new Set();
    this.padSeen = false;
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
    this.clearAll = this.clearAll.bind(this);
    this.pollGamepad = this.pollGamepad.bind(this);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.clearAll);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearAll();
    });
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(this.pollGamepad);
  }

  setGamepadEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.gamepadEnabled === next) return;
    this.gamepadEnabled = next;
    this.releasePad();
  }

  /** Reads the first connected pad at display rate; edges trigger actions. */
  pollGamepad() {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(this.pollGamepad);
    if (!this.gamepadEnabled || document.hidden) {
      if (this.padSeen) this.releasePad();
      return;
    }
    const pads = navigator.getGamepads?.() || [];
    const pad = [...pads].find(Boolean);
    if (!pad) {
      if (this.padSeen) this.releasePad();
      this.padSeen = false;
      return;
    }
    this.padSeen = true;

    const pressed = (index) => Boolean(pad.buttons?.[index]?.pressed);
    let direction = null;
    if (pressed(12)) direction = 'up';
    else if (pressed(13)) direction = 'down';
    else if (pressed(14)) direction = 'left';
    else if (pressed(15)) direction = 'right';
    if (!direction) {
      const axisX = Number(pad.axes?.[0]) || 0;
      const axisY = Number(pad.axes?.[1]) || 0;
      const magnitude = Math.hypot(axisX, axisY);
      if (magnitude > 0.45) {
        direction =
          Math.abs(axisX) > Math.abs(axisY)
            ? axisX > 0
              ? 'right'
              : 'left'
            : axisY > 0
              ? 'down'
              : 'up';
      }
    }
    if (direction !== this.padDirection) {
      this.padDirection = direction;
      this.releaseSource('pad:direction');
      if (direction && this.enabled) this.pressSource('pad:direction', direction);
    }

    const actions = [
      [9, 'pause'],
      [3, 'hint'],
      [8, 'mute']
    ];
    for (const [index, action] of actions) {
      const active = pressed(index);
      const wasActive = this.padPressed.has(index);
      if (active && !wasActive && this.enabled) this.onAction?.(action);
      if (active) this.padPressed.add(index);
      else this.padPressed.delete(index);
    }
  }

  releasePad() {
    this.padPressed.clear();
    if (this.padDirection !== null) {
      this.padDirection = null;
      this.releaseSource('pad:direction');
    }
  }

  setEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.enabled === next) return;
    this.enabled = next;
    if (!next) this.clearAll();
  }

  handleKeyDown(event) {
    if (!this.enabled) return;
    const target = event.target;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const direction = DIRECTION_KEYS[event.code];
    if (direction) {
      event.preventDefault();
      this.pressSource(`key:${event.code}`, direction);
      return;
    }
    const action = ACTION_KEYS[event.code];
    if (action) {
      if (!event.repeat) {
        event.preventDefault();
        this.onAction?.(action);
      }
    }
  }

  handleKeyUp(event) {
    const direction = DIRECTION_KEYS[event.code];
    if (!direction) return;
    if (this.enabled) event.preventDefault();
    this.releaseSource(`key:${event.code}`);
  }

  pressSource(id, direction) {
    if (this.sources.some((source) => source.id === id)) return;
    this.sources.push({ id, direction });
    this.emitDirection();
  }

  releaseSource(id) {
    const index = this.sources.findIndex((source) => source.id === id);
    if (index === -1) return;
    this.sources.splice(index, 1);
    this.emitDirection();
  }

  /** Touch d-pad buttons use a stable id per button. */
  pressVirtual(id, direction) {
    if (!this.enabled) return;
    this.pressSource(`virtual:${id}`, direction);
  }

  releaseVirtual(id) {
    this.releaseSource(`virtual:${id}`);
  }

  clearAll() {
    this.padDirection = null;
    this.padPressed.clear();
    if (this.sources.length === 0) {
      if (this.currentDirection !== null) {
        this.currentDirection = null;
        this.onDirection?.(null);
      }
      return;
    }
    this.sources = [];
    this.emitDirection();
  }

  emitDirection() {
    const direction = this.sources.length > 0 ? this.sources[this.sources.length - 1].direction : null;
    if (direction === this.currentDirection) return;
    this.currentDirection = direction;
    this.onDirection?.(direction);
  }
}
