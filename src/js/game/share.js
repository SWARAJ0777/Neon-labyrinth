import { DIFFICULTY_IDS, getTheme } from '../config.js';
import { formatNumber, formatTime } from '../core/utils.js';

/**
 * Shareable seed links and result cards. Links are self-contained so a friend
 * can replay the exact same maze without any server or account.
 */
const LINK_PREFIX = 'nl2';
const SEED_MODES = new Set(['seed', 'daily']);

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(text, 'utf8').toString('base64');
  return base64.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64Url(value) {
  const normalized = String(value).replaceAll('-', '+').replaceAll('_', '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary =
    typeof atob === 'function'
      ? atob(padded)
      : Buffer.from(padded, 'base64').toString('binary');
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeSeedPayload(payload) {
  return toBase64Url(JSON.stringify(payload));
}

export function decodeSeedPayload(value) {
  try {
    return JSON.parse(fromBase64Url(value));
  } catch {
    return null;
  }
}

/**
 * Builds a link such as https://game/#nl2=eyJ2IjoyLCJsIjozLC...
 * `mode: 'daily'` keeps the date; anything else becomes an unranked seed run.
 */
export function buildSeedLink(run, baseHref = 'https://neon-labyrinth.local/') {
  const mode = run.mode === 'daily' ? 'daily' : 'seed';
  const rawSeed = run.seed;
  const seed =
    typeof rawSeed === 'number' && Number.isFinite(rawSeed) ? rawSeed : String(rawSeed ?? '');
  const payload = {
    v: 2,
    l: Number(run.levelId) || 1,
    d: DIFFICULTY_IDS.includes(run.difficulty) ? run.difficulty : 'normal',
    s: seed,
    m: mode
  };
  if (mode === 'daily' && run.dateKey) payload.t = String(run.dateKey);
  const base = String(baseHref).split('#')[0].split('?')[0];
  return `${base}#${LINK_PREFIX}=${encodeSeedPayload(payload)}`;
}

/** Accepts a full URL, a hash, or the bare payload token. */
export function parseSeedLink(input) {
  if (typeof input !== 'string' || input.trim() === '') return null;
  let token = input.trim();
  if (token.includes('#')) token = token.slice(token.indexOf('#') + 1);
  else if (token.includes('?')) token = token.slice(token.indexOf('?') + 1);
  const params = new URLSearchParams(token);
  const raw = params.get(LINK_PREFIX) || params.get('seed');
  if (!raw) return null;
  const payload = decodeSeedPayload(raw);
  if (!payload || typeof payload !== 'object') return null;

  const levelId = Math.round(Number(payload.l));
  const difficulty = DIFFICULTY_IDS.includes(payload.d) ? payload.d : 'normal';
  const rawSeed = payload.s;
  const seed =
    typeof rawSeed === 'number' && Number.isFinite(rawSeed)
      ? rawSeed
      : String(rawSeed ?? '').slice(0, 120);
  const mode = SEED_MODES.has(payload.m) ? payload.m : 'seed';
  if (!Number.isFinite(levelId) || levelId < 1 || levelId > 99) return null;
  if (String(seed).length === 0) return null;

  return {
    version: 2,
    levelId,
    difficulty,
    seed,
    mode,
    dateKey: mode === 'daily' && /^\d{4}-\d{2}-\d{2}$/.test(String(payload.t || ''))
      ? String(payload.t)
      : null
  };
}

/** Layout constants keep the generated card identical across browsers. */
const CARD_SIZE = 1080;

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function hexToRgba(hex, alpha) {
  const raw = String(hex || '#4ff0ff').replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  const value = Number.parseInt(full, 16);
  if (!Number.isFinite(value)) return `rgba(79, 240, 255, ${alpha})`;
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

/**
 * Draws a 1080×1080 share card onto a canvas. Returns the same canvas so the
 * caller can export it with toBlob().
 */
export function renderResultCard(canvas, stats, themeOrId = 'neon') {
  if (!canvas || typeof canvas.getContext !== 'function') return null;
  const theme = getTheme(themeOrId?.id || themeOrId);
  canvas.width = CARD_SIZE;
  canvas.height = CARD_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const font = '"Segoe UI", "Trebuchet MS", system-ui, sans-serif';
  const background = ctx.createLinearGradient(0, 0, CARD_SIZE, CARD_SIZE);
  background.addColorStop(0, '#050a14');
  background.addColorStop(0.55, theme.floorA);
  background.addColorStop(1, '#04070d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, CARD_SIZE, CARD_SIZE);

  // Circuit grid.
  ctx.strokeStyle = hexToRgba(theme.accent, 0.07);
  ctx.lineWidth = 1;
  for (let x = 0; x <= CARD_SIZE; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, CARD_SIZE);
    ctx.stroke();
  }
  for (let y = 0; y <= CARD_SIZE; y += 60) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(CARD_SIZE, y + 0.5);
    ctx.stroke();
  }

  // Glow orb.
  const glow = ctx.createRadialGradient(CARD_SIZE * 0.78, 220, 20, CARD_SIZE * 0.78, 220, 480);
  glow.addColorStop(0, hexToRgba(theme.accent, 0.22));
  glow.addColorStop(1, hexToRgba(theme.accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_SIZE, CARD_SIZE);

  // Frame.
  roundedRect(ctx, 44, 44, CARD_SIZE - 88, CARD_SIZE - 88, 42);
  ctx.strokeStyle = hexToRgba(theme.accent, 0.35);
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = hexToRgba(theme.accent, 0.9);
  ctx.font = `700 30px ${font}`;
  ctx.fillText('NEON LABYRINTH', 100, 132);
  ctx.fillStyle = 'rgba(232, 245, 255, 0.55)';
  ctx.font = `600 22px ${font}`;
  ctx.fillText('ESCAPE REPORT // VERIFIED RUN', 100, 172);

  const daily = stats.mode === 'daily';
  const shared = stats.mode === 'seed';
  ctx.fillStyle = '#e8f5ff';
  ctx.font = `800 74px ${font}`;
  ctx.fillText(daily ? 'DAILY CLEAR' : shared ? 'SHARED MAZE' : 'MAZE ESCAPED', 100, 290);

  ctx.fillStyle = hexToRgba(theme.accent2, 0.95);
  ctx.font = `700 34px ${font}`;
  const subtitle = daily
    ? `Daily challenge ${stats.dateKey || ''}`.trim()
    : `Sector ${String(stats.levelIndex || 0).padStart(2, '0')} — ${stats.levelName || ''}`;
  ctx.fillText(subtitle.slice(0, 44), 100, 342);

  // Stars.
  ctx.font = `700 64px ${font}`;
  for (let index = 0; index < 3; index += 1) {
    ctx.fillStyle =
      index < (stats.stars || 0) ? '#ffcc5c' : 'rgba(232, 245, 255, 0.16)';
    ctx.fillText('★', 100 + index * 78, 430);
  }

  // Score block.
  roundedRect(ctx, 100, 486, CARD_SIZE - 200, 196, 28);
  ctx.fillStyle = 'rgba(7, 16, 30, 0.72)';
  ctx.fill();
  ctx.strokeStyle = hexToRgba(theme.accent, 0.24);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = 'rgba(232, 245, 255, 0.5)';
  ctx.font = `700 24px ${font}`;
  ctx.fillText('FINAL SCORE', 136, 540);
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 92px ${font}`;
  ctx.fillText(formatNumber(stats.score || 0), 136, 636);

  const chips = [
    `TIME ${formatTime(stats.timeUsed || 0)}`,
    `COINS ${stats.coinsCollected || 0}/${stats.totalCoins || 0}`,
    `KEYS ${stats.keysCollected || 0}/${stats.totalKeys || 0}`,
    `HITS ${stats.mistakes || 0}`,
    `COMBO ${stats.comboPeak || 0}x`
  ];
  ctx.font = `700 24px ${font}`;
  let chipX = 100;
  let chipY = 736;
  for (const chip of chips) {
    const width = ctx.measureText(chip).width + 36;
    if (chipX + width > CARD_SIZE - 100) {
      chipX = 100;
      chipY += 66;
    }
    roundedRect(ctx, chipX, chipY - 40, width, 52, 26);
    ctx.fillStyle = 'rgba(232, 245, 255, 0.07)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(232, 245, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(232, 245, 255, 0.78)';
    ctx.fillText(chip, chipX + 18, chipY - 5);
    chipX += width + 14;
  }

  if (stats.ghostBeaten) {
    ctx.fillStyle = '#a78bfa';
    ctx.font = `700 28px ${font}`;
    ctx.fillText('GHOST DEFEATED', 100, chipY + 78);
  }

  // Seed snippet + footer.
  const seed = String(stats.seed ?? '');
  const seedLabel = seed.length > 30 ? `${seed.slice(0, 30)}…` : seed;
  ctx.fillStyle = 'rgba(232, 245, 255, 0.4)';
  ctx.font = `600 22px ${font}`;
  ctx.fillText(`SEED ${seedLabel.toUpperCase()}`, 100, 944);
  ctx.fillStyle = hexToRgba(theme.accent, 0.8);
  ctx.font = `700 22px ${font}`;
  ctx.fillText(`${stats.difficultyLabel || 'NORMAL'} DIFFICULTY`, 100, 982);

  ctx.fillStyle = 'rgba(232, 245, 255, 0.32)';
  ctx.font = `600 20px ${font}`;
  ctx.fillText('CAN YOU BEAT THIS RUN?', 100, 1006);
  ctx.textAlign = 'right';
  ctx.fillStyle = hexToRgba(theme.accent, 0.65);
  ctx.fillText('NEON // 2.0', CARD_SIZE - 100, 1006);
  ctx.textAlign = 'left';
  return canvas;
}

/** Triggers a PNG download without adding anything to the DOM permanently. */
export function downloadCanvas(canvas, filename = 'neon-labyrinth.png') {
  return new Promise((resolve) => {
    if (!canvas || typeof canvas.toBlob !== 'function') {
      resolve(false);
      return;
    }
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(false);
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.rel = 'noopener';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      resolve(true);
    }, 'image/png');
  });
}

/** Clipboard copy with a textarea fallback for older/insecure contexts. */
export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
