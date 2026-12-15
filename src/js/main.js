import { GAME_VERSION } from './config.js';
import { AudioManager } from './core/audio.js';
import { InputManager } from './core/input.js';
import { SaveManager } from './core/storage.js';
import { MazeGame } from './game/game.js';
import { UI } from './ui/ui.js';

function boot() {
  const canvas = document.getElementById('game-canvas');
  if (!canvas) throw new Error('Game canvas is missing from the document');

  let save;
  try {
    save = new SaveManager();
  } catch (error) {
    console.warn('Neon Labyrinth: localStorage unavailable, progress will not persist.', error);
    save = new SaveManager(undefined, null);
  }

  const settings = save.data.settings;
  const audio = new AudioManager(settings);
  const input = new InputManager();
  const game = new MazeGame({
    canvas,
    audio,
    settings,
    callbacks: {}
  });
  const ui = new UI({ save, audio, game, input });

  ui.init();

  // First gesture unlocks Web Audio; the manager also listens for this itself,
  // this simply makes the intent explicit and resumes a suspended context.
  const unlock = () => {
    audio.unlock();
    document.removeEventListener('pointerdown', unlock);
    document.removeEventListener('keydown', unlock);
  };
  document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('keydown', unlock);

  // Keep the game responsive when the tab is hidden and focus returns.
  window.addEventListener('pagehide', () => {
    if (game.state === 'playing' && !game.paused) ui.pauseGame();
  });

  // Expose a small, read-only-friendly debug surface for QA and support without
  // leaking internals into the public UI.
  window.__NEON_DEBUG__ = {
    version: GAME_VERSION,
    game,
    ui,
    save,
    audio,
    ready: true,
    startLevel: (levelId, difficulty = 'normal', mode = 'campaign', options = {}) =>
      ui.startLevel(levelId, difficulty, mode, options),
    snapshot: () => ({
      state: game.state,
      paused: game.paused,
      level: game.spec?.id ?? null,
      difficulty: game.spec?.difficulty ?? null,
      remaining: game.remaining,
      score: game.score,
      coins: game.coinsCollected,
      totalCoins: game.world?.totalCoins ?? 0,
      keys: game.keysCollected,
      totalKeys: game.world?.totalKeys ?? 0,
      health: game.health,
      mistakes: game.mistakes,
      seed: game.world?.seed ?? null
    })
  };

  document.body.classList.add('is-ready');
  document.documentElement.dataset.gameVersion = GAME_VERSION;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
