/**
 * Procedural Web Audio soundtrack and synthesised sound effects.
 * No audio nodes are created until the first user gesture.
 */
export class AudioManager {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.master = null;
    this.sfxBus = null;
    this.musicBus = null;
    this.noiseBuffer = null;
    this.pad = null;
    this.musicTimer = null;
    this.musicStep = 0;
    this.ducked = false;
    this.unlocked = false;
    this.supported = typeof window !== 'undefined' && Boolean(window.AudioContext || window.webkitAudioContext);
    this.bindUnlock();
  }

  bindUnlock() {
    if (typeof document === 'undefined') return;
    const unlock = () => this.unlock();
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('keydown', unlock);
  }

  init() {
    if (this.ctx || !this.supported) return Boolean(this.ctx);
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -18;
      this.compressor.knee.value = 22;
      this.compressor.ratio.value = 8;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.22;
      this.master.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);

      this.musicBus = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.musicBus.connect(this.master);
      this.sfxBus.connect(this.master);

      this.noiseBuffer = this.createNoiseBuffer();
      this.applyVolumes();
      return true;
    } catch (error) {
      console.warn('Neon Labyrinth: Web Audio unavailable.', error);
      this.supported = false;
      return false;
    }
  }

  async unlock() {
    if (!this.init()) return;
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        /* Browser still waiting for a stronger gesture. */
      }
    }
    this.unlocked = true;
    if (this.settings.music) this.startMusic();
  }

  applyVolumes() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const master = this.settings.masterVolume;
    const music = this.settings.musicVolume * (this.ducked ? 0.28 : 1);
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(master, now, 0.03);
    this.musicBus.gain.cancelScheduledValues(now);
    this.musicBus.gain.setTargetAtTime(this.settings.music ? music : 0, now, 0.15);
    this.sfxBus.gain.cancelScheduledValues(now);
    this.sfxBus.gain.setTargetAtTime(this.settings.sfx ? 1 : 0, now, 0.02);
  }

  setSettings(settings) {
    this.settings = settings;
    if (!this.ctx) return;
    if (settings.music && this.unlocked) this.startMusic();
    if (!settings.music) this.stopMusic();
    this.applyVolumes();
  }

  duck(enabled) {
    this.ducked = Boolean(enabled);
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const target = this.settings.music
      ? this.settings.musicVolume * (enabled ? 0.25 : 1)
      : 0;
    this.musicBus.gain.cancelScheduledValues(now);
    this.musicBus.gain.setTargetAtTime(target, now, 0.2);
  }

  createNoiseBuffer() {
    const length = Math.floor(this.ctx.sampleRate * 0.35);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      channel[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  startMusic() {
    if (!this.ctx || !this.settings.music || this.musicTimer) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const padGain = this.ctx.createGain();
    padGain.gain.setValueAtTime(0.0001, now);
    padGain.gain.exponentialRampToValueAtTime(0.055, now + 2.5);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 460;
    filter.Q.value = 1.4;
    padGain.connect(filter);
    filter.connect(this.musicBus);

    const frequencies = [55, 82.5, 110];
    const oscillators = frequencies.map((frequency, index) => {
      const osc = this.ctx.createOscillator();
      osc.type = index === 1 ? 'triangle' : 'sine';
      osc.frequency.value = frequency;
      osc.detune.value = index === 2 ? -6 : index * 4;
      osc.connect(padGain);
      osc.start();
      return osc;
    });

    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 0.055;
    lfoGain.gain.value = 130;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();

    this.pad = { padGain, filter, oscillators, lfo };

    const pattern = [0, 3, 5, 7, 5, 3, 7, 10, 7, 5, 3, 0];
    const notes = [220, 246.94, 293.66, 329.63, 392, 440, 523.25];
    this.musicStep = 0;
    this.musicTimer = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running' || !this.settings.music) return;
      const noteIndex = pattern[this.musicStep % pattern.length];
      const frequency = notes[Math.min(notes.length - 1, noteIndex % notes.length)];
      this.musicStep += 1;
      this.pluck(frequency, 0.5, 0.018);
      if (this.musicStep % 4 === 1) this.pluck(frequency / 2, 0.9, 0.012);
    }, 490);
  }

  pluck(frequency, duration, volume) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    osc.type = 'triangle';
    osc.frequency.value = frequency;
    filter.type = 'lowpass';
    filter.frequency.value = 1500;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicBus);
    osc.start(now);
    osc.stop(now + duration + 0.05);
  }

  stopMusic() {
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    if (!this.ctx || !this.pad) return;
    const pad = this.pad;
    const now = this.ctx.currentTime;
    this.pad = null;
    pad.padGain.gain.cancelScheduledValues(now);
    pad.padGain.gain.setTargetAtTime(0.0001, now, 0.3);
    setTimeout(() => {
      pad.oscillators.forEach((osc) => {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          /* already stopped */
        }
      });
      try {
        pad.lfo.stop();
        pad.lfo.disconnect();
        pad.filter.disconnect();
      } catch {
        /* already stopped */
      }
    }, 900);
  }

  tone({ frequency, endFrequency = null, type = 'sine', duration = 0.15, volume = 0.08, delay = 0, filterFreq = null }) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, frequency), now);
    if (endFrequency) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    let node = osc;
    if (filterFreq) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = filterFreq;
      osc.connect(filter);
      node = filter;
    }
    node.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + duration + 0.05);
  }

  noise(duration = 0.2, volume = 0.08, filterFreq = 900) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = filterFreq;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    source.start(now);
    source.stop(now + duration + 0.02);
  }

  play(name) {
    if (!this.ctx || !this.settings.sfx || this.ctx.state !== 'running') return;
    switch (name) {
      case 'click':
        this.tone({ frequency: 540, endFrequency: 680, type: 'sine', duration: 0.055, volume: 0.035 });
        break;
      case 'coin':
        this.tone({ frequency: 920, type: 'sine', duration: 0.075, volume: 0.06 });
        this.tone({ frequency: 1380, type: 'sine', duration: 0.11, volume: 0.045, delay: 0.055 });
        break;
      case 'key':
        this.tone({ frequency: 659.25, type: 'triangle', duration: 0.18, volume: 0.065 });
        this.tone({ frequency: 987.77, type: 'sine', duration: 0.22, volume: 0.055, delay: 0.07 });
        break;
      case 'powerup':
        [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
          this.tone({ frequency, type: 'triangle', duration: 0.16, volume: 0.05, delay: index * 0.055 });
        });
        break;
      case 'shield':
        this.tone({ frequency: 280, endFrequency: 880, type: 'sine', duration: 0.28, volume: 0.06 });
        this.noise(0.18, 0.03, 2200);
        break;
      case 'shieldBreak':
        this.tone({ frequency: 720, endFrequency: 220, type: 'sine', duration: 0.2, volume: 0.045 });
        break;
      case 'speed':
        this.tone({ frequency: 300, endFrequency: 1200, type: 'sawtooth', duration: 0.22, volume: 0.03, filterFreq: 1800 });
        break;
      case 'detect':
        this.tone({ frequency: 1200, endFrequency: 1800, type: 'sine', duration: 0.18, volume: 0.035 });
        this.tone({ frequency: 1500, endFrequency: 2100, type: 'sine', duration: 0.18, volume: 0.025, delay: 0.1 });
        break;
      case 'hit':
        this.noise(0.24, 0.13, 460);
        this.tone({ frequency: 180, endFrequency: 55, type: 'sawtooth', duration: 0.28, volume: 0.09, filterFreq: 500 });
        break;
      case 'door':
        this.tone({ frequency: 130, endFrequency: 80, type: 'triangle', duration: 0.22, volume: 0.08 });
        this.tone({ frequency: 880, endFrequency: 1320, type: 'sine', duration: 0.2, volume: 0.04, delay: 0.09 });
        break;
      case 'locked':
        this.tone({ frequency: 210, endFrequency: 150, type: 'square', duration: 0.11, volume: 0.035, filterFreq: 700 });
        break;
      case 'hint':
        [880, 1174.66, 1567.98].forEach((frequency, index) => {
          this.tone({ frequency, type: 'sine', duration: 0.24, volume: 0.03, delay: index * 0.07 });
        });
        break;
      case 'tick':
        this.tone({ frequency: 1046, type: 'sine', duration: 0.04, volume: 0.02 });
        break;
      case 'start':
        this.tone({ frequency: 330, endFrequency: 660, type: 'triangle', duration: 0.3, volume: 0.055 });
        break;
      case 'victory':
        [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((frequency, index) => {
          this.tone({ frequency, type: 'triangle', duration: 0.5, volume: 0.06, delay: index * 0.11 });
        });
        this.noise(0.5, 0.025, 2400);
        break;
      case 'gameover':
        [329.63, 261.63, 196, 146.83].forEach((frequency, index) => {
          this.tone({ frequency, type: 'sawtooth', duration: 0.42, volume: 0.04, delay: index * 0.16, filterFreq: 900 });
        });
        break;
      case 'achievement':
        [659.25, 880, 1318.51].forEach((frequency, index) => {
          this.tone({ frequency, type: 'sine', duration: 0.38, volume: 0.045, delay: index * 0.1 });
        });
        break;
      case 'combo':
        [660, 880].forEach((frequency, index) => {
          this.tone({ frequency, type: 'triangle', duration: 0.14, volume: 0.045, delay: index * 0.07 });
        });
        break;
      case 'nearMiss':
        this.tone({ frequency: 1400, endFrequency: 1900, type: 'sine', duration: 0.13, volume: 0.03 });
        break;
      case 'collapse':
        this.noise(0.32, 0.055, 520);
        this.tone({ frequency: 150, endFrequency: 60, type: 'sawtooth', duration: 0.3, volume: 0.045, filterFreq: 420 });
        break;
      case 'rebuild':
        this.tone({ frequency: 220, endFrequency: 520, type: 'triangle', duration: 0.2, volume: 0.04 });
        break;
      case 'ghost':
        [523.25, 783.99, 1046.5].forEach((frequency, index) => {
          this.tone({ frequency, type: 'sine', duration: 0.24, volume: 0.035, delay: index * 0.09 });
        });
        break;
      case 'purchase':
        [659.25, 880, 1174.66].forEach((frequency, index) => {
          this.tone({ frequency, type: 'triangle', duration: 0.22, volume: 0.045, delay: index * 0.08 });
        });
        break;
      case 'error':
        this.tone({ frequency: 240, endFrequency: 160, type: 'square', duration: 0.16, volume: 0.035, filterFreq: 800 });
        break;
      default:
        break;
    }
  }
}
