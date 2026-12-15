import {
  ACHIEVEMENTS,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  OBJECTIVES,
  POWERUPS,
  THEMES,
  TRAILS,
  getTheme,
  getTrail
} from '../config.js';
import { clamp, formatNumber, formatTime, keyOf, pad2, todayKey } from '../core/utils.js';
import {
  applyLevelResult,
  computeDailyStreak,
  evaluateAchievements,
  getCampaignStars,
  getClearedCount,
  getContinueLevel,
  getDailyRecord,
  getLevelStatus,
  recordRunStart
} from '../game/progress.js';
import { buildLevelSpec, getObjective, LEVELS } from '../game/levels.js';
import { ghostKey } from '../game/ghost.js';
import {
  buildSeedLink,
  copyText,
  downloadCanvas,
  parseSeedLink,
  renderResultCard
} from '../game/share.js';
import { computeDistances, findFarthest, generateMaze } from '../maze/generator.js';

const $ = (id) => document.getElementById(id);
const iconUse = (id) => `<svg class="icon" viewBox="0 0 24 24"><use href="#${id}"></use></svg>`;

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatDateLabel(dateKey) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric'
    }).format(new Date(`${dateKey}T12:00:00`));
  } catch {
    return dateKey;
  }
}

export class UI {
  constructor({ save, audio, game, input }) {
    this.save = save;
    this.audio = audio;
    this.game = game;
    this.input = input;

    this.screens = {
      menu: $('screen-menu'),
      levels: $('screen-levels'),
      game: $('screen-game')
    };
    this.modals = {
      pause: $('modal-pause'),
      settings: $('modal-settings'),
      help: $('modal-help'),
      achievements: $('modal-achievements'),
      shop: $('modal-shop'),
      complete: $('modal-complete'),
      gameover: $('modal-gameover'),
      confirm: $('modal-confirm')
    };

    this.selectedDifficulty = this.settings.difficulty || 'normal';
    this.activeModal = null;
    this.confirmOpen = false;
    this.confirmCallback = null;
    this.settingsReturn = null;
    this.currentScreen = 'menu';
    this.currentRun = null;
    this.lastComplete = null;
    this.lastGameOver = null;
    this.lastFocused = null;
    this.settingsOpenedAt = 0;

    this.lastHealth = null;
    this.lastMaxHealth = null;
    this.effectChips = new Map();
    this.gameToastTimer = null;
    this.flashTimer = null;
    this.damageTimer = null;
    this.introTimer = null;
    this.dpadPointers = new Map();
    this.swipe = null;
    this.holoBuilt = false;

    this.handleClick = this.handleClick.bind(this);
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleWindowPointerUp = this.handleWindowPointerUp.bind(this);
  }

  get settings() {
    return this.save.data.settings;
  }

  get progress() {
    return this.save.data.progress;
  }

  get totalLevels() {
    return LEVELS.length;
  }

  init() {
    this.input.onAction = (action) => this.handleInputAction(action);
    this.input.onDirection = (direction) => this.game.setDirection(direction);

    this.game.setCallbacks({
      onHud: (hud) => this.onHud(hud),
      onEvent: (event) => this.onGameEvent(event),
      onComplete: (stats) => this.onLevelComplete(stats),
      onGameOver: (stats) => this.onGameOver(stats)
    });

    this.bindEvents();
    this.populateSettingsForm();
    this.applySettingsVisuals();
    this.applyCosmetics();
    this.buildHoloMaze();
    this.updateDifficultyUI();
    this.refreshMenu();
    this.updateDailyCard();
    this.showScreen('menu');
    this.input.setEnabled(false);
    this.consumeSeedLink();
  }

  bindEvents() {
    document.addEventListener('click', this.handleClick);
    document.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('pointerup', this.handleWindowPointerUp);
    window.addEventListener('pointercancel', this.handleWindowPointerUp);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.game.state === 'playing' && !this.game.paused) {
        this.pauseGame();
      }
    });
    // Pasting a seed link into an already-open tab updates only the hash, so
    // listen for it instead of relying on a full page load.
    window.addEventListener('hashchange', () => this.consumeSeedLink());

    $('confirm-yes').addEventListener('click', () => {
      const callback = this.confirmCallback;
      this.closeConfirm();
      callback?.();
    });

    this.bindDpad();
    this.bindSwipe();
    this.bindSettings();
  }

  bindDpad() {
    const controls = $('mobile-controls');
    controls.querySelectorAll('[data-dir]').forEach((button) => {
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        this.audio.unlock();
        const direction = button.dataset.dir;
        this.dpadPointers.set(event.pointerId, { direction, button });
        button.classList.add('is-pressed');
        this.input.pressVirtual(direction, direction);
      });
      button.addEventListener('contextmenu', (event) => event.preventDefault());
    });
    const release = (pointerId) => {
      const active = this.dpadPointers.get(pointerId);
      if (!active) return;
      active.button.classList.remove('is-pressed');
      this.input.releaseVirtual(active.direction);
      this.dpadPointers.delete(pointerId);
    };
    controls.addEventListener('pointerup', (event) => release(event.pointerId));
    controls.addEventListener('pointercancel', (event) => release(event.pointerId));
    controls.addEventListener('pointerleave', (event) => {
      if (event.pointerType !== 'touch') release(event.pointerId);
    });
    controls.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  bindSwipe() {
    const canvas = $('game-canvas');
    canvas.addEventListener('pointerdown', (event) => {
      if (this.game.state !== 'playing' || this.game.paused || this.activeModal) return;
      this.swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });
    canvas.addEventListener('pointerup', (event) => {
      if (!this.swipe || this.swipe.id !== event.pointerId) return;
      const dx = event.clientX - this.swipe.x;
      const dy = event.clientY - this.swipe.y;
      this.swipe = null;
      if (Math.hypot(dx, dy) < 26) return;
      const direction = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
      this.game.tryStep(direction);
    });
    canvas.addEventListener('pointercancel', () => {
      this.swipe = null;
    });
  }

  bindSettings() {
    const music = $('set-music');
    const sfx = $('set-sfx');
    const master = $('set-master');
    const musicVol = $('set-musicvol');
    const touch = $('set-touch');
    const motion = $('set-motion');
    const trail = $('set-trail');

    music.addEventListener('change', () => {
      this.settings.music = music.checked;
      this.commitSettings();
    });
    sfx.addEventListener('change', () => {
      this.settings.sfx = sfx.checked;
      this.audio.unlock();
      this.commitSettings();
    });
    master.addEventListener('input', () => {
      this.settings.masterVolume = Number(master.value) / 100;
      $('out-master').textContent = `${master.value}%`;
      this.audio.setSettings(this.settings);
    });
    master.addEventListener('change', () => this.commitSettings());
    musicVol.addEventListener('input', () => {
      this.settings.musicVolume = Number(musicVol.value) / 100;
      $('out-music').textContent = `${musicVol.value}%`;
      this.audio.setSettings(this.settings);
    });
    musicVol.addEventListener('change', () => this.commitSettings());
    touch.addEventListener('change', () => {
      this.settings.touchControls = touch.value;
      this.commitSettings();
    });
    motion.addEventListener('change', () => {
      this.settings.reducedMotion = motion.checked;
      this.commitSettings();
    });
    trail.addEventListener('change', () => {
      this.settings.motionTrail = trail.checked;
      this.commitSettings();
    });
    $('set-ghost').addEventListener('change', () => {
      this.settings.ghostReplay = $('set-ghost').checked;
      this.commitSettings();
    });
    $('set-colorblind').addEventListener('change', () => {
      this.settings.colorblind = $('set-colorblind').checked;
      this.commitSettings();
    });
    $('set-gamepad').addEventListener('change', () => {
      this.settings.gamepad = $('set-gamepad').checked;
      this.commitSettings();
    });
  }

  commitSettings() {
    this.save.save();
    this.audio.setSettings(this.settings);
    this.applySettingsVisuals();
  }

  populateSettingsForm() {
    const settings = this.settings;
    $('set-music').checked = Boolean(settings.music);
    $('set-sfx').checked = Boolean(settings.sfx);
    $('set-master').value = Math.round(settings.masterVolume * 100);
    $('out-master').textContent = `${Math.round(settings.masterVolume * 100)}%`;
    $('set-musicvol').value = Math.round(settings.musicVolume * 100);
    $('out-music').textContent = `${Math.round(settings.musicVolume * 100)}%`;
    $('set-touch').value = settings.touchControls;
    $('set-motion').checked = Boolean(settings.reducedMotion);
    $('set-trail').checked = settings.motionTrail !== false;
    $('set-ghost').checked = settings.ghostReplay !== false;
    $('set-colorblind').checked = Boolean(settings.colorblind);
    $('set-gamepad').checked = settings.gamepad !== false;
  }

  applySettingsVisuals() {
    document.body.classList.toggle('reduced-motion', Boolean(this.settings.reducedMotion));
    document.body.classList.toggle('colorblind-hazards', Boolean(this.settings.colorblind));
    const use = $('audio-toggle').querySelector('use');
    const enabled = this.settings.music || this.settings.sfx;
    use.setAttribute('href', enabled ? '#i-sound-on' : '#i-sound-off');
    this.game.setSettings(this.settings);
    this.input.setGamepadEnabled?.(this.settings.gamepad !== false);
    this.syncTouchControls();
  }

  applyCosmetics() {
    const cosmetics = this.progress.cosmetics;
    const theme = getTheme(cosmetics?.theme);
    const trail = getTrail(cosmetics?.trail);
    this.game.setCosmetics({ theme: theme.id, trail: trail.id });
  }

  syncTouchControls() {
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const showBySetting =
      this.settings.touchControls === 'always' ||
      (this.settings.touchControls === 'auto' && coarse);
    const visible = showBySetting && this.currentScreen === 'game';
    $('mobile-controls').hidden = !visible;
  }

  syncInput() {
    const modalOpen = Boolean(this.activeModal) || this.confirmOpen;
    const enabled =
      this.game.state === 'playing' &&
      !this.game.paused &&
      !modalOpen &&
      this.currentScreen === 'game';
    this.input.setEnabled(enabled);
  }

  handleInputAction(action) {
    if (action === 'pause') this.pauseGame();
    else if (action === 'hint') this.game.activateHint();
    else if (action === 'mute') this.toggleAudio();
  }

  handleClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const difficultyButton = target.closest('[data-difficulty]');
    if (difficultyButton && difficultyButton.closest('.segmented')) {
      this.audio.unlock();
      this.audio.play('click');
      this.setDifficulty(difficultyButton.dataset.difficulty);
      return;
    }

    const closeBackdrop = target.closest('[data-close]');
    if (closeBackdrop) {
      const which = closeBackdrop.dataset.close;
      if (which === 'confirm') this.closeConfirm();
      else if (which === 'settings') this.closeSettings();
      else if (which === 'pause') this.resumeGame();
      else this.closeActiveModal();
      return;
    }

    const actionElement = target.closest('[data-action]');
    if (!actionElement) return;
    this.audio.unlock();
    this.audio.play('click');
    this.handleAction(actionElement.dataset.action, actionElement);
  }

  handleAction(action, element = null) {
    switch (action) {
      case 'play':
        this.startContinue();
        break;
      case 'start-level':
        this.startLevel(Number(element?.dataset.level), this.selectedDifficulty, 'campaign');
        break;
      case 'open-levels':
        this.openLevels();
        break;
      case 'back-menu':
        this.showMenu();
        break;
      case 'daily':
        this.startDaily();
        break;
      case 'open-settings':
        this.openSettings();
        break;
      case 'close-settings':
        this.closeSettings();
        break;
      case 'open-help':
        this.openModal('help');
        break;
      case 'close-help':
        this.closeActiveModal();
        break;
      case 'open-achievements':
        this.openAchievements();
        break;
      case 'close-achievements':
        this.closeActiveModal();
        break;
      case 'open-shop':
        this.openShop();
        break;
      case 'close-shop':
        this.closeActiveModal();
        break;
      case 'buy-theme':
        this.purchaseCosmetic('theme', element?.dataset.id);
        break;
      case 'equip-theme':
        this.equipCosmetic('theme', element?.dataset.id);
        break;
      case 'buy-trail':
        this.purchaseCosmetic('trail', element?.dataset.id);
        break;
      case 'equip-trail':
        this.equipCosmetic('trail', element?.dataset.id);
        break;
      case 'copy-seed':
        this.copySeedLink();
        break;
      case 'share-card':
        this.shareResultCard();
        break;
      case 'race-ghost':
        this.raceGhost();
        break;
      case 'toggle-audio':
        this.toggleAudio();
        break;
      case 'pause':
        this.pauseGame();
        break;
      case 'resume':
        this.resumeGame();
        break;
      case 'restart':
        this.restartLevel();
        break;
      case 'quit-level':
        this.confirmQuit();
        break;
      case 'hint':
        this.game.activateHint();
        break;
      case 'next-level':
        this.nextLevel();
        break;
      case 'replay':
      case 'retry':
        this.retryLevel();
        break;
      case 'menu':
        this.showMenu();
        break;
      case 'reset-progress':
        this.confirmReset();
        break;
      default:
        break;
    }
  }

  handleKeyDown(event) {
    const target = event.target;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) && event.code !== 'Escape') return;

    if (event.code === 'Escape') {
      if (this.confirmOpen) {
        this.closeConfirm();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (this.activeModal) {
        if (this.activeModal === 'complete' || this.activeModal === 'gameover') return;
        if (this.activeModal === 'settings') this.closeSettings();
        else if (this.activeModal === 'pause') this.resumeGame();
        else this.closeActiveModal();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (this.currentScreen === 'levels') {
        this.showMenu();
        event.preventDefault();
      }
    }
  }

  handleWindowPointerUp(event) {
    const active = this.dpadPointers.get(event.pointerId);
    if (!active) return;
    active.button.classList.remove('is-pressed');
    this.input.releaseVirtual(active.direction);
    this.dpadPointers.delete(event.pointerId);
  }

  showScreen(name) {
    for (const [screenName, element] of Object.entries(this.screens)) {
      if (!element) continue;
      const active = screenName === name;
      element.hidden = !active;
      element.classList.toggle('is-active', active);
    }
    this.currentScreen = name;
    document.body.classList.toggle('is-playing', name === 'game');
    this.syncTouchControls();
    if (name !== 'game') window.scrollTo(0, 0);
  }

  showMenu() {
    this.closeAllModals();
    if (this.game.state !== 'idle') this.game.quit();
    this.input.setEnabled(false);
    this.showScreen('menu');
    this.audio.duck(false);
    this.refreshMenu();
    this.updateDailyCard();
    this.syncTouchControls();
  }

  openLevels() {
    this.closeAllModals();
    if (this.game.state !== 'idle') this.game.quit();
    this.input.setEnabled(false);
    this.audio.duck(false);
    this.showScreen('levels');
    this.renderLevels();
  }

  setDifficulty(difficulty) {
    if (!DIFFICULTY_IDS.includes(difficulty)) return;
    this.selectedDifficulty = difficulty;
    if (this.settings.difficulty !== difficulty) {
      this.settings.difficulty = difficulty;
      this.save.save();
    }
    this.updateDifficultyUI();
    this.refreshMenu();
    if (this.currentScreen === 'levels') this.renderLevels();
  }

  updateDifficultyUI() {
    document.querySelectorAll('[data-difficulty]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.difficulty === this.selectedDifficulty);
    });
    const config = DIFFICULTIES[this.selectedDifficulty] || DIFFICULTIES.normal;
    $('difficulty-desc').textContent = config.tagline;
  }

  refreshMenu() {
    const stats = this.progress.stats;
    $('menu-best').textContent = formatNumber(stats.bestOverall);
    $('menu-cleared').textContent = formatNumber(getClearedCount(this.progress));
    $('menu-stars').textContent = formatNumber(getCampaignStars(this.progress));
    $('menu-coins').textContent = formatNumber(stats.totalCoins);
    const credits = $('menu-credits');
    if (credits) credits.textContent = formatNumber(this.progress.wallet || 0);

    const cont = getContinueLevel(this.progress, this.selectedDifficulty, this.totalLevels);
    const config = DIFFICULTIES[this.selectedDifficulty] || DIFFICULTIES.normal;
    const hasProgress = getClearedCount(this.progress) > 0 || stats.gamesPlayed > 0;
    $('play-label').textContent = hasProgress ? 'Continue' : 'Play';
    $('play-sub').textContent = cont.allComplete
      ? `${config.label} · All sectors cleared — replay`
      : `${config.label} · Sector ${pad2(cont.levelId)}`;
    $('play-btn').dataset.level = String(cont.levelId);
  }

  updateDailyCard() {
    const dayKey = todayKey();
    const record = getDailyRecord(this.progress, dayKey);
    const streak = computeDailyStreak(this.progress.daily.history, dayKey);
    $('daily-date').textContent = `Daily Challenge · ${formatDateLabel(dayKey)}`;
    if (record) {
      $('daily-badge').textContent = 'CLEARED';
      $('daily-badge').classList.add('is-done');
      $('daily-status').textContent = `Best ${formatNumber(record.score)} pts · ${record.stars}★${streak > 1 ? ` · ${streak}-day streak` : ''}`;
    } else {
      $('daily-badge').textContent = 'NEW';
      $('daily-badge').classList.remove('is-done');
      $('daily-status').textContent = streak > 1 ? `${streak}-day streak on the line` : 'One reproducible maze · best score saved';
    }
  }

  buildHoloMaze() {
    const container = $('holo-maze');
    if (!container || this.holoBuilt) return;
    try {
      const maze = generateMaze({ cols: 15, rows: 15, seed: 'neon-labyrinth-holo', braid: 0.16 });
      const distances = computeDistances(maze.grid, { x: 1, y: 1 });
      const exit = findFarthest(maze.grid, { x: 1, y: 1 }, distances);
      const path = [];
      let current = exit.y * maze.cols + exit.x;
      let guard = 0;
      while (current !== -1 && guard < maze.cols * maze.rows) {
        path.push({ x: current % maze.cols, y: (current / maze.cols) | 0 });
        if (current === 1 * maze.cols + 1) break;
        current = distances.prev[current];
        guard += 1;
      }
      const pathSet = new Set(path.map((cell) => keyOf(cell.x, cell.y)));
      const fragment = document.createDocumentFragment();
      container.style.gridTemplateColumns = `repeat(${maze.cols}, 1fr)`;
      container.style.gridTemplateRows = `repeat(${maze.rows}, 1fr)`;
      for (let y = 0; y < maze.rows; y += 1) {
        for (let x = 0; x < maze.cols; x += 1) {
          const cell = document.createElement('span');
          cell.className = 'holo-cell';
          if (maze.grid[y][x] === 1) cell.classList.add('is-wall');
          if (x === 1 && y === 1) cell.classList.add('is-start');
          else if (x === exit.x && y === exit.y) cell.classList.add('is-exit');
          else if (pathSet.has(keyOf(x, y)) && (x + y) % 3 === 0) cell.classList.add('is-path');
          fragment.append(cell);
        }
      }
      container.replaceChildren(fragment);
      this.holoBuilt = true;
    } catch (error) {
      console.warn('Could not build decorative maze preview.', error);
    }
  }

  startContinue() {
    const cont = getContinueLevel(this.progress, this.selectedDifficulty, this.totalLevels);
    this.startLevel(cont.levelId, this.selectedDifficulty, 'campaign');
  }

  startDaily() {
    this.audio.unlock();
    this.startLevel(null, 'normal', 'daily', { dateKey: todayKey() });
  }

  startLevel(levelId, difficulty = this.selectedDifficulty, mode = 'campaign', options = {}) {
    let spec;
    let resolvedLevelId = levelId;
    let seed = options.seed;

    if (mode === 'daily') {
      const dateKey = options.dateKey || todayKey();
      spec = buildLevelSpec(null, 'normal', { mode: 'daily', dateKey });
      resolvedLevelId = 'daily';
    } else if (mode === 'seed') {
      resolvedLevelId = Number(options.levelId ?? levelId);
      const base = buildLevelSpec(resolvedLevelId, difficulty, {
        mode: 'campaign',
        seed: seed || String(options.seedCode || 'shared-seed')
      });
      spec = {
        ...base,
        mode: 'seed',
        dateKey: null,
        name: `${base.name} // SHARED`
      };
    } else {
      if (levelId === null || levelId === undefined) {
        resolvedLevelId = getContinueLevel(this.progress, difficulty, this.totalLevels).levelId;
      }
      const status = getLevelStatus(this.progress, difficulty, resolvedLevelId);
      if (!status.unlocked) {
        this.toast('That sector is still locked. Clear the previous one first.', 'danger', 'i-lock');
        return;
      }
      spec = buildLevelSpec(resolvedLevelId, difficulty, { mode: 'campaign', seed });
    }

    // Ghost replay: daily ghosts always belong to the fixed day seed; campaign
    // ghosts are used for an explicit "race" replay of the seed they were set on.
    let ghost = null;
    if (mode === 'daily') {
      ghost = this.progress.daily.ghosts[spec.dateKey] || null;
    } else if (mode === 'campaign' && options.race) {
      ghost = this.progress.ghosts[ghostKey(spec.difficulty, spec.id)] || null;
      if (ghost && (typeof ghost.seed === 'string' || typeof ghost.seed === 'number')) {
        spec = buildLevelSpec(resolvedLevelId, difficulty, {
          mode: 'campaign',
          seed: ghost.seed
        });
      }
    }

    this.currentRun = {
      levelId: resolvedLevelId,
      levelIndex: spec.levelIndex,
      difficulty: spec.difficulty,
      mode,
      dateKey: spec.dateKey,
      name: spec.name,
      seed: spec.seed,
      race: Boolean(options.race)
    };
    this.lastComplete = null;
    this.lastGameOver = null;

    recordRunStart(this.progress);
    this.save.save();

    this.closeAllModals();
    if (this.game.state !== 'idle') this.game.quit();
    this.audio.unlock();
    this.showScreen('game');
    this.resetHudForStart(spec);
    this.showIntro(spec);

    try {
      this.game.setSettings(this.settings);
      const started = this.game.start({
        spec,
        ghost,
        cosmetics: {
          theme: this.progress.cosmetics.theme,
          trail: this.progress.cosmetics.trail
        }
      });
      this.currentRun.seed = started.spec.shareSeed ?? started.spec.seed;
    } catch (error) {
      console.error(error);
      this.toast('Could not generate this maze. Please try again.', 'danger', 'i-skull');
      this.showMenu();
      return;
    }
    this.syncInput();
    this.syncTouchControls();
  }

  resetHudForStart(spec) {
    this.lastHealth = null;
    this.lastMaxHealth = null;
    this.effectChips.clear();
    $('effect-bar').replaceChildren();
    $('hud-health').replaceChildren();
    $('hud-level-num').textContent = spec.mode === 'daily' ? '★' : pad2(spec.levelIndex);
    $('hud-level-name').textContent = spec.name;
    $('hud-difficulty').textContent = spec.mode === 'daily' ? 'DAILY CHALLENGE' : spec.difficultyLabel.toUpperCase();
    $('hud-objective-text').textContent = spec.objectiveLabel;
    $('timer-value').textContent = formatTime(spec.timeLimit);
    $('timer-fill').style.width = '100%';
    $('timer').classList.remove('is-low');
    $('low-time').classList.remove('is-visible');
    $('hud-score').textContent = '0';
    $('hud-coins').textContent = '0/0';
    $('hud-keys').textContent = '0/0';
    $('hud-hints').textContent = String(spec.hints);
    $('hint-btn').disabled = false;
    this.updateComboMeter(null);
    this.updateGhostChip(null);
    $('game-toast').classList.remove('is-visible');
    $('game-flash').classList.remove('is-active');
  }

  showIntro(spec) {
    const intro = $('level-intro');
    $('intro-index').textContent = spec.mode === 'daily' ? 'DAILY SIGNAL' : `SECTOR ${pad2(spec.levelIndex)}`;
    $('intro-name').textContent = spec.name;
    $('intro-difficulty').textContent = spec.mode === 'daily' ? 'REPRODUCIBLE MAZE' : spec.difficultyLabel.toUpperCase();
    intro.classList.remove('is-visible');
    void intro.offsetWidth;
    intro.classList.add('is-visible');
    clearTimeout(this.introTimer);
    this.introTimer = window.setTimeout(() => intro.classList.remove('is-visible'), 2400);
  }

  pauseGame() {
    if (this.game.state !== 'playing' || this.game.paused) return;
    if (!this.game.pause()) return;
    this.updatePauseStats();
    this.openModal('pause');
    this.audio.play('click');
  }

  resumeGame() {
    if (this.game.state !== 'playing') {
      this.closeActiveModal();
      return;
    }
    this.game.resume();
    this.hideAllModals();
    this.activeModal = null;
    this.syncInput();
    this.lastFocused?.focus?.();
    this.audio.play('click');
  }

  updatePauseStats() {
    const hud = this.game.buildHud();
    if (!hud) return;
    $('pause-stats').innerHTML = `
      <div class="pause-stat"><small>LEVEL</small><strong>${hud.mode === 'daily' ? 'DAILY' : pad2(hud.levelIndex)}</strong></div>
      <div class="pause-stat"><small>TIME</small><strong>${formatTime(Math.ceil(hud.remaining))}</strong></div>
      <div class="pause-stat"><small>SCORE</small><strong>${formatNumber(hud.score)}</strong></div>
    `;
  }

  restartLevel() {
    if (!this.currentRun) return;
    this.retryLevel();
  }

  retryLevel() {
    if (!this.currentRun) return;
    const run = { ...this.currentRun };
    this.closeAllModals();
    this.startLevel(run.levelId, run.difficulty, run.mode, {
      dateKey: run.dateKey,
      seed: run.seed,
      race: run.race
    });
  }

  nextLevel() {
    if (!this.lastComplete) return;
    const { stats, outcome } = this.lastComplete;
    if (!outcome?.nextLevelId) {
      this.openLevels();
      return;
    }
    this.selectedDifficulty = stats.difficulty;
    this.settings.difficulty = stats.difficulty;
    this.save.save();
    this.updateDifficultyUI();
    this.startLevel(outcome.nextLevelId, stats.difficulty, 'campaign');
  }

  confirmQuit() {
    this.confirmAction({
      title: 'Abandon this sector?',
      message: 'Your current run and score will be lost. Cleared sectors and records stay saved.',
      label: 'Abandon Run',
      onConfirm: () => {
        this.showMenu();
      }
    });
  }

  confirmReset() {
    this.confirmAction({
      title: 'Reset all progress?',
      message: 'Every sector, star, record and achievement will be erased from this device. This cannot be undone.',
      label: 'Erase Progress',
      onConfirm: () => {
        this.save.reset();
        this.selectedDifficulty = this.settings.difficulty || 'normal';
        this.game.setSettings(this.settings);
        this.audio.setSettings(this.settings);
        this.populateSettingsForm();
        this.applySettingsVisuals();
        this.applyCosmetics();
        this.updateDifficultyUI();
        this.refreshMenu();
        this.updateDailyCard();
        this.toast('Progress erased. A clean grid awaits.', 'info', 'i-restart');
      }
    });
  }

  confirmAction({ title, message, label, onConfirm }) {
    this.confirmCallback = onConfirm;
    this.confirmOpen = true;
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;
    $('confirm-yes').querySelector('span').textContent = label || 'Confirm';
    this.modals.confirm.hidden = false;
    this.syncInput();
    window.setTimeout(() => $('confirm-yes').focus(), 30);
  }

  closeConfirm() {
    if (!this.confirmOpen) return;
    this.confirmOpen = false;
    this.confirmCallback = null;
    this.modals.confirm.hidden = true;
    this.syncInput();
    this.lastFocused?.focus?.();
  }

  openModal(name) {
    if (!this.modals[name]) return;
    this.hideAllModals();
    if (name === 'complete' || name === 'gameover') this.clearToasts();
    this.lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.modals[name].hidden = false;
    this.activeModal = name;
    this.syncInput();
    window.setTimeout(() => {
      const focusable = this.modals[name].querySelector('.modal-card button:not([disabled])');
      focusable?.focus();
    }, 40);
  }

  closeActiveModal() {
    if (!this.activeModal) return;
    if (this.activeModal === 'pause') {
      this.resumeGame();
      return;
    }
    if (this.activeModal === 'settings') {
      this.closeSettings();
      return;
    }
    const modal = this.modals[this.activeModal];
    if (modal) modal.hidden = true;
    this.activeModal = null;
    this.syncInput();
    this.lastFocused?.focus?.();
  }

  hideAllModals() {
    for (const modal of Object.values(this.modals)) {
      if (modal) modal.hidden = true;
    }
    this.confirmOpen = false;
    this.confirmCallback = null;
  }

  closeAllModals() {
    this.hideAllModals();
    this.activeModal = null;
    this.settingsReturn = null;
    this.syncInput();
  }

  openSettings() {
    if (this.activeModal === 'settings') return;
    this.settingsReturn = this.activeModal;
    if (this.activeModal) {
      const current = this.modals[this.activeModal];
      if (current) current.hidden = true;
    } else {
      this.lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    this.activeModal = 'settings';
    this.modals.settings.hidden = false;
    this.populateSettingsForm();
    this.syncInput();
    window.setTimeout(() => $('set-music').focus(), 40);
  }

  closeSettings() {
    if (this.activeModal !== 'settings') return;
    this.modals.settings.hidden = true;
    this.activeModal = null;
    const returnTo = this.settingsReturn;
    this.settingsReturn = null;
    this.syncInput();
    if (returnTo && returnTo !== 'settings' && this.modals[returnTo]) {
      if (returnTo === 'pause' && this.game.paused) {
        this.openModal('pause');
      } else if (returnTo === 'help' || returnTo === 'achievements' || returnTo === 'shop') {
        this.openModal(returnTo);
      }
    } else {
      this.lastFocused?.focus?.();
    }
  }

  openAchievements() {
    this.renderAchievements();
    this.openModal('achievements');
  }

  renderAchievements() {
    const stats = this.progress.stats;
    $('profile-stats').innerHTML = `
      <div class="profile-stat"><small>RUNS</small><strong>${formatNumber(stats.gamesPlayed)}</strong></div>
      <div class="profile-stat"><small>ESCAPES</small><strong>${formatNumber(stats.totalLevels)}</strong></div>
      <div class="profile-stat"><small>STARS</small><strong>${formatNumber(stats.totalStars)}</strong></div>
      <div class="profile-stat"><small>BEST</small><strong>${formatNumber(stats.bestOverall)}</strong></div>
    `;
    const list = $('achievement-list');
    const fragment = document.createDocumentFragment();
    for (const achievement of ACHIEVEMENTS) {
      const unlocked = Boolean(this.progress.achievements[achievement.id]);
      const item = document.createElement('div');
      item.className = `achievement${unlocked ? '' : ' is-locked'}`;
      item.innerHTML = `
        <span class="achievement-icon">${iconUse(achievement.icon)}</span>
        <span class="achievement-copy">
          <strong>${escapeHtml(achievement.name)}</strong>
          <small>${escapeHtml(achievement.description)}</small>
        </span>
        <span class="achievement-state">${unlocked ? 'UNLOCKED' : 'LOCKED'}</span>
      `;
      fragment.append(item);
    }
    list.replaceChildren(fragment);
  }

  toggleAudio() {
    const enabled = !(this.settings.music || this.settings.sfx);
    this.settings.music = enabled;
    this.settings.sfx = enabled;
    this.populateSettingsForm();
    this.commitSettings();
    this.audio.unlock();
    this.audio.play('click');
    this.toast(enabled ? 'Audio enabled.' : 'Audio muted.', 'info', enabled ? 'i-sound-on' : 'i-sound-off', 1500);
  }

  renderLevels() {
    document.querySelectorAll('#level-difficulty [data-difficulty]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.difficulty === this.selectedDifficulty);
    });
    const cleared = getClearedCount(this.progress);
    const stars = getCampaignStars(this.progress);
    const best = this.progress.stats.bestOverall;
    $('level-summary').innerHTML = `
      <span><b>${cleared}/${this.totalLevels}</b> cleared</span>
      <span><b>${stars}</b> stars</span>
      <span><b>${formatNumber(best)}</b> best</span>
    `;
    const cont = getContinueLevel(this.progress, this.selectedDifficulty, this.totalLevels);
    const grid = $('level-grid');
    const fragment = document.createDocumentFragment();
    const difficulty = DIFFICULTIES[this.selectedDifficulty] || DIFFICULTIES.normal;
    for (const level of LEVELS) {
      const status = getLevelStatus(this.progress, this.selectedDifficulty, level.id);
      const isNext = !status.completed && status.unlocked && cont.levelId === level.id;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `level-card${status.unlocked ? '' : ' is-locked'}${status.completed ? ' is-completed' : ''}${isNext ? ' is-next' : ''}`;
      card.dataset.action = 'start-level';
      card.dataset.level = String(level.id);
      card.disabled = !status.unlocked;
      card.setAttribute(
        'aria-label',
        status.unlocked
          ? `Play sector ${level.id}, ${level.name}, ${status.completed ? 'cleared' : 'locked? no, ready'}`
          : `Sector ${level.id} locked`
      );
      const objective = getObjective(level);
      const starsHtml = [1, 2, 3]
        .map((value) => `<svg class="icon${value <= status.stars ? ' is-earned' : ''}" aria-hidden="true"><use href="#i-star"></use></svg>`)
        .join('');
      card.innerHTML = `
        <span class="level-card-top">
          <span class="level-num">${pad2(level.id)}</span>
          <span class="level-status${status.completed ? ' done' : ''}">
            ${status.completed ? iconUse('i-check') : status.unlocked ? iconUse('i-target') : iconUse('i-lock')}
            ${status.completed ? 'CLEARED' : status.unlocked ? (isNext ? 'NEXT UP' : 'READY') : 'LOCKED'}
          </span>
        </span>
        <span class="level-name">${escapeHtml(level.name)}</span>
        <span class="level-meta">
          <span>${iconUse('i-grid')} ${level.cols}×${level.rows}</span>
          <span>${iconUse('i-key')} ${level.keys}</span>
          <span>${iconUse('i-coin')} ${level.coins + level.vaults * 2}</span>
        </span>
        <span class="level-objective">${iconUse(objective.icon)} ${escapeHtml(objective.label)}</span>
        <span class="level-bottom">
          <span class="level-stars" aria-label="${status.stars} of 3 stars">${starsHtml}</span>
          <span class="level-best">${status.best ? `BEST <b>${formatNumber(status.best.score)}</b>` : 'BEST —'}</span>
        </span>
        ${status.unlocked ? '' : `<span class="level-lock">${iconUse('i-lock')}</span>`}
      `;
      fragment.append(card);
    }
    grid.replaceChildren(fragment);
    $('level-toolbar')?.setAttribute('data-difficulty-label', difficulty.label);
  }

  onHud(hud) {
    if (!hud) return;
    $('hud-level-num').textContent = hud.mode === 'daily' ? '★' : pad2(hud.levelIndex);
    $('hud-level-name').textContent = hud.levelName;
    $('hud-difficulty').textContent =
      hud.mode === 'daily' ? 'DAILY CHALLENGE' : hud.difficultyLabel.toUpperCase();
    const seconds = Math.ceil(hud.remaining);
    $('timer-value').textContent = formatTime(seconds);
    $('timer-fill').style.width = `${(hud.timePercent * 100).toFixed(1)}%`;
    $('timer').classList.toggle('is-low', hud.lowTime);
    $('low-time').classList.toggle('is-visible', hud.criticalTime);
    $('hud-score').textContent = formatNumber(hud.score);
    $('hud-coins').textContent = `${hud.coinsCollected}/${hud.totalCoins}`;
    $('hud-keys').textContent = `${hud.keysCollected}/${hud.totalKeys}`;
    $('hud-hints').textContent = String(hud.hints);
    $('hint-btn').disabled = hud.hints <= 0;
    $('hud-objective-text').textContent = `${hud.objective.label} · ${hud.objective.progressText}`;
    $('hud-objective').classList.toggle('is-complete', hud.objective.complete);
    $('hud-objective').classList.toggle('is-failed', Boolean(hud.objective.failed));

    this.updateHearts(hud.health, hud.maxHealth);
    this.updateEffectChips(hud.effects);
    this.updateComboMeter(hud);
    this.updateGhostChip(hud);
    if (hud.state !== 'playing' || hud.paused) {
      this.input.setEnabled(false);
    } else {
      this.syncInput();
    }
    if (this.currentScreen === 'game') this.syncTouchControls();
  }

  updateComboMeter(hud) {
    const meter = $('combo-meter');
    if (!meter) return;
    if (!hud || !hud.comboActive) {
      meter.classList.remove('is-active');
      meter.classList.remove('is-hot');
      $('combo-value').textContent = '0x';
      $('combo-mult').textContent = 'x1.0';
      $('combo-fill').style.width = '0%';
      return;
    }
    meter.classList.add('is-active');
    meter.classList.toggle('is-hot', hud.combo >= 5);
    $('combo-value').textContent = `${hud.combo}x`;
    $('combo-mult').textContent = `x${hud.comboMultiplier.toFixed(1)}`;
    $('combo-fill').style.width = `${(hud.comboRatio * 100).toFixed(1)}%`;
  }

  updateGhostChip(hud) {
    const chip = $('ghost-chip');
    if (!chip) return;
    const ghost = hud?.ghost;
    if (!ghost || this.settings.ghostReplay === false) {
      chip.hidden = true;
      return;
    }
    chip.hidden = false;
    chip.classList.toggle('is-ahead', Boolean(ghost.beating));
    chip.classList.toggle('is-behind', !ghost.beating);
    const delta = ghost.lead;
    const label = $('ghost-delta');
    if (delta === null || delta === undefined) {
      label.textContent = `${formatTime(ghost.time)} RUN`;
    } else if (Math.abs(delta) < 0.1) {
      label.textContent = 'NECK & NECK';
    } else {
      label.textContent = ghost.beating
        ? `AHEAD ${Math.abs(delta).toFixed(1)}s`
        : `BEHIND ${Math.abs(delta).toFixed(1)}s`;
    }
  }

  updateHearts(health, maxHealth) {
    const container = $('hud-health');
    if (this.lastMaxHealth !== maxHealth) {
      container.innerHTML = Array.from({ length: maxHealth })
        .map(() => `<span class="heart">${iconUse('i-heart')}</span>`)
        .join('');
      this.lastMaxHealth = maxHealth;
      this.lastHealth = null;
    }
    const hearts = [...container.children];
    hearts.forEach((heart, index) => {
      const full = index < health;
      heart.classList.toggle('is-empty', !full);
      if (!full) heart.classList.remove('is-lost');
    });
    if (this.lastHealth !== null && health < this.lastHealth) {
      for (let index = health; index < this.lastHealth; index += 1) {
        hearts[index]?.classList.add('is-lost');
      }
    }
    this.lastHealth = health;
  }

  updateEffectChips(effects) {
    const container = $('effect-bar');
    const present = new Set(effects.map((effect) => effect.type));
    for (const [type, chip] of this.effectChips) {
      if (!present.has(type)) {
        chip.remove();
        this.effectChips.delete(type);
      }
    }
    for (const effect of effects) {
      let chip = this.effectChips.get(effect.type);
      if (!chip) {
        chip = document.createElement('span');
        chip.className = `effect-chip effect-chip--${effect.type}`;
        chip.innerHTML = `${iconUse(POWERUPS[effect.type].icon)}<span>${POWERUPS[effect.type].short}</span><span class="effect-time"></span><span class="effect-bar-mini"><i></i></span>`;
        container.append(chip);
        this.effectChips.set(effect.type, chip);
      }
      chip.querySelector('.effect-time').textContent = `${Math.ceil(effect.remaining)}s`;
      const fill = chip.querySelector('.effect-bar-mini i');
      const ratio = effect.duration > 0 ? clamp(effect.remaining / effect.duration, 0, 1) : 0;
      fill.style.width = `${(ratio * 100).toFixed(1)}%`;
      chip.classList.toggle('is-expiring', effect.remaining <= 3);
    }
  }

  onGameEvent(event) {
    if (!event) return;
    if (event.type === 'toast') {
      this.showGameToast(event.text, event.flavor);
    } else if (event.type === 'damage') {
      const flash = $('game-flash');
      flash.classList.remove('is-active');
      void flash.offsetWidth;
      flash.classList.add('is-active');
      clearTimeout(this.flashTimer);
      this.flashTimer = window.setTimeout(() => flash.classList.remove('is-active'), 480);
      const shell = $('canvas-shell');
      shell.classList.remove('is-damaged');
      void shell.offsetWidth;
      shell.classList.add('is-damaged');
      clearTimeout(this.damageTimer);
      this.damageTimer = window.setTimeout(() => shell.classList.remove('is-damaged'), 420);
      if (navigator.vibrate) navigator.vibrate(35);
    }
  }

  showGameToast(text, flavor = 'info') {
    const toast = $('game-toast');
    toast.textContent = text;
    toast.classList.remove('is-gold', 'is-danger', 'is-visible');
    if (flavor === 'gold') toast.classList.add('is-gold');
    if (flavor === 'danger') toast.classList.add('is-danger');
    void toast.offsetWidth;
    toast.classList.add('is-visible');
    clearTimeout(this.gameToastTimer);
    this.gameToastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2600);
  }

  onLevelComplete(stats) {
    this.input.setEnabled(false);
    const progress = this.progress;
    const unranked = stats.mode === 'seed';
    let outcome;
    let achievements = [];
    if (unranked) {
      outcome = { newBest: false, nextLevelId: null, dailyBest: 0 };
    } else {
      outcome = applyLevelResult(progress, stats, this.totalLevels);
      achievements = evaluateAchievements(progress);
      this.save.save();
    }
    stats.newBest = outcome.newBest;
    stats.unranked = unranked;

    this.lastComplete = {
      stats,
      outcome,
      achievements,
      ghostSeed: stats.ghost?.seed ?? stats.seed
    };
    this.refreshMenu();
    this.updateDailyCard();
    if (this.currentScreen === 'levels') this.renderLevels();

    const daily = stats.mode === 'daily';
    const finalLevel = !daily && !unranked && !outcome.nextLevelId;
    $('complete-eyebrow').textContent = daily
      ? 'DAILY SIGNAL CLEARED'
      : unranked
        ? 'SHARED MAZE CLEARED'
        : finalLevel
          ? 'CAMPAIGN COMPLETE'
          : 'SECTOR CLEARED';
    $('complete-title').textContent = daily
      ? 'Daily Clear'
      : unranked
        ? 'Signal Recovered'
        : finalLevel
          ? 'Event Horizon Reached'
          : 'Maze Escaped';
    $('complete-level').textContent = daily
      ? `Daily Challenge — ${formatDateLabel(stats.dateKey || todayKey())}`
      : `Sector ${pad2(stats.levelIndex)} — ${stats.levelName} · ${stats.difficultyLabel}${unranked ? ' · UNRANKED' : ''}`;

    const starsContainer = $('complete-stars');
    starsContainer.innerHTML = [1, 2, 3]
      .map(
        (value) =>
          `<span class="star${value <= stats.stars ? ' is-earned' : ''}">${iconUse('i-star')}</span>`
      )
      .join('');
    starsContainer.setAttribute('aria-label', `${stats.stars} of 3 stars`);

    const best = $('complete-best');
    best.hidden = !outcome.newBest;
    if (outcome.newBest) {
      best.querySelector('span').textContent = daily ? 'NEW DAILY BEST' : 'NEW PERSONAL BEST';
    }
    $('complete-score').textContent = formatNumber(stats.score);

    const breakdown = stats.breakdown || [];
    $('score-breakdown').innerHTML = [
      ...breakdown.map(
        (row) => `
          <div class="breakdown-row">
            <span>${escapeHtml(row.label)}</span>
            <b>+${formatNumber(row.value)}</b>
          </div>`
      ),
      `<div class="breakdown-row is-total"><span>Total score</span><b>${formatNumber(stats.score)}</b></div>`,
      unranked
        ? ''
        : `<div class="breakdown-row is-credit"><span>Credits earned</span><b>+${formatNumber(stats.credits || 0)} ◈</b></div>`
    ].join('');

    const timeUsed = stats.timeUsed || 0;
    const ghostLine =
      stats.ghostBeaten && stats.ghostTime
        ? `<div class="run-stat-row is-highlight"><span>${iconUse('i-ghost')} Ghost race</span><b>WON</b></div>`
        : stats.ghostTime
          ? `<div class="run-stat-row"><span>${iconUse('i-ghost')} Ghost time</span><b>${formatTime(stats.ghostTime)}</b></div>`
          : '';
    $('complete-stats').innerHTML = `
      <div class="run-stat-row"><span>${iconUse('i-clock')} Completion time</span><b>${formatTime(timeUsed)}</b></div>
      <div class="run-stat-row"><span>${iconUse('i-clock')} Time remaining</span><b>${formatTime(Math.ceil(stats.timeLeft))}</b></div>
      <div class="run-stat-row"><span>${iconUse('i-coin')} Coins</span><b>${stats.coinsCollected}/${stats.totalCoins}</b></div>
      <div class="run-stat-row"><span>${iconUse('i-key')} Keys</span><b>${stats.keysCollected}/${stats.totalKeys}</b></div>
      <div class="run-stat-row"><span>${iconUse('i-flame')} Best combo</span><b>${stats.comboPeak || 0}x</b></div>
      <div class="run-stat-row"><span>${iconUse('i-bolt')} Close calls</span><b>${stats.nearMisses || 0}</b></div>
      <div class="run-stat-row"><span>${iconUse('i-shield')} Hits taken</span><b>${stats.mistakes}</b></div>
      ${ghostLine}
    `;

    const objective = $('complete-objective');
    objective.className = `objective-result ${stats.objectiveComplete ? 'is-complete' : 'is-failed'}`;
    objective.innerHTML = `${iconUse(stats.objectiveComplete ? 'i-check' : 'i-target')}<span>${
      stats.objectiveComplete ? 'Challenge complete' : 'Challenge failed'
    } — <b>${escapeHtml(stats.objectiveLabel)}</b></span>`;

    const nextButton = $('complete-actions').querySelector('[data-action="next-level"]');
    nextButton.hidden = daily || unranked || !outcome.nextLevelId;

    const raceButton = $('complete-actions').querySelector('[data-action="race-ghost"]');
    if (raceButton) {
      const available =
        !unranked &&
        (daily
          ? Boolean(this.progress.daily.ghosts[stats.dateKey])
          : Boolean(this.progress.ghosts[ghostKey(stats.difficulty, stats.levelId)]));
      raceButton.hidden = !available;
    }
    const seedLine = $('complete-seed');
    if (seedLine) {
      const seed = String(stats.seed ?? '');
      seedLine.textContent = seed
        ? `SEED ${seed.length > 26 ? `${seed.slice(0, 26)}…` : seed.toUpperCase()}`
        : '';
    }

    this.openModal('complete');
    const earned = $('complete-achievements');
    earned.hidden = achievements.length === 0;
    earned.innerHTML = achievements
      .map(
        (achievement) =>
          `<span class="earned-chip">${iconUse(achievement.icon)} ${escapeHtml(achievement.name)}</span>`
      )
      .join('');
    if (achievements.length > 0) {
      this.audio.play('achievement');
      earned.setAttribute(
        'aria-label',
        `Achievements unlocked: ${achievements.map((achievement) => achievement.name).join(', ')}`
      );
    } else {
      earned.removeAttribute('aria-label');
    }
  }

  onGameOver(stats) {
    this.input.setEnabled(false);
    this.lastGameOver = stats;
    // The run is finished: clear transient in-game warnings and the intro
    // overlay so they never sit on top of the failure dialog.
    clearTimeout(this.introTimer);
    clearTimeout(this.gameToastTimer);
    $('level-intro').classList.remove('is-visible');
    $('game-toast').classList.remove('is-visible');
    $('low-time').classList.remove('is-visible');
    const timeOut = stats.reason === 'time';
    $('go-eyebrow').textContent = timeOut ? 'TIME EXPIRED' : 'SUIT FAILURE';
    $('go-title').textContent = timeOut ? "Time's Up" : 'Run Terminated';
    $('go-reason').textContent = timeOut
      ? 'The countdown reached zero and the grid sealed behind you.'
      : 'Your suit integrity failed. The hazards of the labyrinth won this round.';
    $('go-icon').innerHTML = `<svg class="icon"><use href="#${timeOut ? 'i-clock' : 'i-skull'}"></use></svg>`;
    $('go-score').textContent = formatNumber(stats.score);
    $('go-stats').innerHTML = `
      <div class="run-stat-row"><span>${iconUse('i-grid')} Sector</span><b>${stats.mode === 'daily' ? 'Daily' : `${pad2(stats.levelIndex)} · ${escapeHtml(stats.levelName)}`}</b></div>
      <div class="run-stat-row"><span>${iconUse('i-coin')} Coins</span><b>${stats.coinsCollected}/${stats.totalCoins}</b></div>
      <div class="run-stat-row"><span>${iconUse('i-key')} Keys</span><b>${stats.keysCollected}/${stats.totalKeys}</b></div>
      <div class="run-stat-row"><span>${iconUse('i-clock')} Survived</span><b>${formatTime(stats.timeUsed || 0)}</b></div>
      <div class="run-stat-row"><span>${iconUse('i-shield')} Trap hits</span><b>${stats.mistakes}</b></div>
    `;
    this.openModal('gameover');
  }

  openShop() {
    this.renderShop();
    this.openModal('shop');
  }

  renderShop() {
    const wallet = $('shop-wallet');
    if (wallet) wallet.textContent = formatNumber(this.progress.wallet || 0);
    const cosmetics = this.progress.cosmetics;
    const themeList = $('shop-themes');
    const trailList = $('shop-trails');
    if (themeList) {
      themeList.innerHTML = THEMES.map((theme) => {
        const owned = cosmetics.owned.theme.includes(theme.id);
        const equipped = cosmetics.theme === theme.id;
        const action = owned ? 'equip-theme' : 'buy-theme';
        const state = equipped ? 'EQUIPPED' : owned ? 'EQUIP' : `${formatNumber(theme.price)} ◈`;
        return `
          <button type="button" class="shop-card${equipped ? ' is-equipped' : ''}${owned ? ' is-owned' : ''}"
            data-action="${action}" data-id="${theme.id}">
            <span class="shop-swatch" style="--swatch-a:${theme.accent};--swatch-b:${theme.accent2};--swatch-floor:${theme.floorA}"></span>
            <span class="shop-copy"><strong>${escapeHtml(theme.name)}</strong><small>${escapeHtml(theme.description)}</small></span>
            <span class="shop-state">${state}</span>
          </button>`;
      }).join('');
    }
    if (trailList) {
      trailList.innerHTML = TRAILS.map((trail) => {
        const owned = cosmetics.owned.trail.includes(trail.id);
        const equipped = cosmetics.trail === trail.id;
        const action = owned ? 'equip-trail' : 'buy-trail';
        const state = equipped ? 'EQUIPPED' : owned ? 'EQUIP' : `${formatNumber(trail.price)} ◈`;
        return `
          <button type="button" class="shop-card shop-card--trail${equipped ? ' is-equipped' : ''}${owned ? ' is-owned' : ''}"
            data-action="${action}" data-id="${trail.id}">
            <span class="shop-swatch shop-swatch--trail" style="--swatch-a:${trail.color}"></span>
            <span class="shop-copy"><strong>${escapeHtml(trail.name)}</strong><small>${escapeHtml(trail.description)}</small></span>
            <span class="shop-state">${state}</span>
          </button>`;
      }).join('');
    }
  }

  purchaseCosmetic(kind, id) {
    const list = kind === 'theme' ? THEMES : TRAILS;
    const item = list.find((entry) => entry.id === id);
    if (!item) return;
    const cosmetics = this.progress.cosmetics;
    const owned = cosmetics.owned[kind];
    if (owned.includes(id)) {
      this.equipCosmetic(kind, id);
      return;
    }
    if ((this.progress.wallet || 0) < item.price) {
      this.audio.play('error');
      this.toast('Not enough credits. Clear sectors and beat ghosts to earn more.', 'danger', 'i-coin');
      return;
    }
    this.progress.wallet -= item.price;
    owned.push(id);
    cosmetics[kind] = id;
    this.progress.stats.cosmeticsOwned = cosmetics.owned.theme.length + cosmetics.owned.trail.length - 2;
    const unlocked = evaluateAchievements(this.progress);
    this.save.save();
    this.audio.play('purchase');
    this.applyCosmetics();
    this.renderShop();
    this.refreshMenu();
    this.toast(`${item.name} unlocked and equipped.`, 'achievement', kind === 'theme' ? 'i-shop' : 'i-flame');
    for (const achievement of unlocked) {
      this.toast(`Achievement: ${achievement.name}`, 'achievement', achievement.icon, 3600);
    }
  }

  equipCosmetic(kind, id) {
    const list = kind === 'theme' ? THEMES : TRAILS;
    const item = list.find((entry) => entry.id === id);
    if (!item) return;
    const cosmetics = this.progress.cosmetics;
    if (!cosmetics.owned[kind].includes(id)) return;
    cosmetics[kind] = id;
    this.save.save();
    this.audio.play('click');
    this.applyCosmetics();
    this.renderShop();
    this.toast(`${item.name} equipped.`, 'success', kind === 'theme' ? 'i-grid' : 'i-flame', 1800);
  }

  async copySeedLink() {
    if (!this.lastComplete) return;
    const { stats } = this.lastComplete;
    const link = buildSeedLink(
      {
        levelId: stats.levelIndex || stats.levelId || 1,
        difficulty: stats.difficulty,
        seed: stats.seed,
        mode: stats.mode,
        dateKey: stats.dateKey
      },
      window.location.href
    );
    const ok = await copyText(link);
    if (ok) {
      this.audio.play('click');
      this.toast('Seed link copied — send it to a friend.', 'success', 'i-link');
    } else {
      window.prompt('Copy this seed link:', link);
    }
  }

  async shareResultCard() {
    if (!this.lastComplete) return;
    const { stats } = this.lastComplete;
    const canvas = document.createElement('canvas');
    renderResultCard(canvas, stats, this.progress.cosmetics.theme);
    const filename = `neon-labyrinth-${stats.levelIndex || 'daily'}-${stats.score}.png`;
    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob && navigator.canShare) {
        const file = new File([blob], filename, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: 'Neon Labyrinth run',
            text: `I scored ${formatNumber(stats.score)} in Neon Labyrinth. Think you can beat it?`
          });
          return;
        }
      }
    } catch (error) {
      if (error?.name === 'AbortError') return;
    }
    const ok = await downloadCanvas(canvas, filename);
    this.toast(
      ok ? 'Result card saved as PNG.' : 'Could not export the card on this device.',
      ok ? 'success' : 'danger',
      ok ? 'i-share' : 'i-skull'
    );
  }

  raceGhost() {
    if (!this.lastComplete) return;
    const { stats } = this.lastComplete;
    if (stats.mode === 'daily') {
      this.startLevel(null, 'normal', 'daily', { dateKey: stats.dateKey || todayKey() });
      return;
    }
    this.startLevel(stats.levelId, stats.difficulty, 'campaign', { race: true });
  }

  consumeSeedLink() {
    const payload = parseSeedLink(window.location.hash || window.location.search || '');
    if (!payload) return false;
    try {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    } catch {
      // Non-fatal: the hash can stay in the address bar.
    }
    if (payload.mode === 'daily') {
      this.startLevel(null, 'normal', 'daily', {
        dateKey: payload.dateKey || todayKey(),
        seed: payload.seed
      });
    } else {
      this.startLevel(payload.levelId, payload.difficulty, 'seed', {
        seed: payload.seed,
        levelId: payload.levelId
      });
    }
    this.toast('Shared maze loaded. Set a time worth beating.', 'info', 'i-link', 3400);
    return true;
  }

  clearToasts() {
    $('toast-root').replaceChildren();
  }

  toast(message, type = 'info', icon = null, duration = 2800) {
    const root = $('toast-root');
    while (root.children.length >= 4) root.firstElementChild?.remove();
    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    const iconId =
      icon ||
      (type === 'success'
        ? 'i-check'
        : type === 'gold'
          ? 'i-star'
          : type === 'danger'
            ? 'i-skull'
            : type === 'achievement'
              ? 'i-trophy'
              : 'i-spark');
    toast.innerHTML = `${iconUse(iconId)}<span></span>`;
    toast.querySelector('span:last-child').textContent = message;
    root.append(toast);
    window.setTimeout(() => {
      toast.classList.add('is-leaving');
      window.setTimeout(() => toast.remove(), 320);
    }, duration);
  }
}
