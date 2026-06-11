// Synthesized audio engine. Every sound is generated live from oscillators
// and one shared noise buffer — no samples, no files. The AudioContext is
// created lazily on the first user gesture (call init() there); every public
// method no-ops safely before init, while muted, or while the context is
// suspended.

import { Block } from './blocks.js';

const DEFAULT_VOLUME = 0.7;

// Block id -> sound material. Owned here so blocks.js stays audio-agnostic.
const MATERIAL = {
  [Block.GRASS]: 'soft',
  [Block.DIRT]: 'soft',
  [Block.SNOW]: 'soft',
  [Block.SNOWY_GRASS]: 'soft',
  [Block.LEAVES]: 'soft',
  [Block.CACTUS]: 'soft',
  [Block.STONE]: 'stone',
  [Block.COBBLE]: 'stone',
  [Block.BRICK]: 'stone',
  [Block.BEDROCK]: 'stone',
  [Block.GRAVEL]: 'stone',
  [Block.COAL_ORE]: 'stone',
  [Block.IRON_ORE]: 'stone',
  [Block.GOLD_ORE]: 'stone',
  [Block.DIAMOND_ORE]: 'stone',
  [Block.PLANKS]: 'wood',
  [Block.LOG]: 'wood',
  [Block.SAND]: 'sand',
  [Block.GLASS]: 'glass',
  [Block.FLOWER_RED]: 'plant',
  [Block.FLOWER_YELLOW]: 'plant',
  [Block.TALL_GRASS]: 'plant',
  [Block.TORCH]: 'plant',
  [Block.WATER]: 'water',
};

export function materialOf(id) {
  return MATERIAL[id] ?? 'soft';
}

// Per-material impact recipe: a filtered noise burst, optionally a tonal
// knock layered under it. lp = lowpass instead of bandpass (dull thuds).
const IMPACT = {
  stone: { freq: 1500, fEnd: 600, q: 1.4, dur: 0.07, gain: 1.0, tone: 280, toneDur: 0.04 },
  wood:  { freq: 520, fEnd: 280, q: 2.0, dur: 0.09, gain: 0.9, tone: 170, toneDur: 0.08 },
  soft:  { freq: 850, fEnd: 320, q: 0.7, dur: 0.10, gain: 0.8, lp: true },
  sand:  { freq: 420, fEnd: 200, q: 0.7, dur: 0.13, gain: 0.85, lp: true },
  glass: { freq: 2700, fEnd: 1400, q: 4.0, dur: 0.11, gain: 0.7 },
  plant: { freq: 2300, fEnd: 900, q: 0.6, dur: 0.06, gain: 0.45 },
  water: { freq: 1000, fEnd: 320, q: 0.8, dur: 0.18, gain: 0.7, lp: true },
};

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    this.volume = DEFAULT_VOLUME;
    this.muted = false;
    this.birdGain = null;
    this.cricketGain = null;
    this._birdLevel = 0;
    this._cricketLevel = 0;
    this._lastDay = -1;
    this._lastNight = -1;
    this._birdTimer = 0;
  }

  // Call from the first user gesture (pointerdown/keydown). Idempotent; also
  // resumes a context the browser suspended (e.g. tab backgrounded).
  init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume * this.volume;
      this.master.connect(this.ctx.destination);
      this.noiseBuf = this._makeNoise(2);
      this._buildAmbient();
      this._scheduleBirds();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  dispose() {
    clearTimeout(this._birdTimer);
    if (this.ctx) this.ctx.close();
    this.ctx = null;
  }

  // --- Volume -------------------------------------------------------------

  setVolume(v) {
    this.volume = Math.min(1, Math.max(0, v));
    this._applyMaster();
  }

  getVolume() {
    return this.volume;
  }

  setMuted(m) {
    this.muted = !!m;
    this._applyMaster();
  }

  _applyMaster() {
    if (!this.master) return;
    // Squared for a more even perceptual taper
    const g = this.muted ? 0 : this.volume * this.volume;
    this.master.gain.setTargetAtTime(g, this.ctx.currentTime, 0.08);
  }

  // --- One-shot SFX ---------------------------------------------------------

  blockBreak(id) {
    const t = this._t();
    if (t == null) return;
    const cat = materialOf(id);
    this._impact(cat, t, 0.55, 0.9 + Math.random() * 0.08);
    if (cat === 'glass') {
      // Shatter: a few falling high pings after the initial crack
      for (let i = 0; i < 3; i++) {
        this._ping(t + 0.015 + i * 0.025, {
          freq: 2200 + Math.random() * 2400,
          fEnd: 700 + Math.random() * 500,
          dur: 0.07,
          peak: 0.1,
        });
      }
    }
  }

  blockPlace(id) {
    const t = this._t();
    if (t == null) return;
    this._impact(materialOf(id), t, 0.4, 1.1 + Math.random() * 0.08);
  }

  footstep(id) {
    const t = this._t();
    if (t == null) return;
    const p = IMPACT[materialOf(id)];
    const pitch = 0.85 + Math.random() * 0.3;
    this._burst(t, {
      type: p.lp ? 'lowpass' : 'bandpass',
      freq: p.freq * 0.8 * pitch,
      fEnd: p.fEnd * pitch,
      q: p.q,
      dur: p.dur * 0.7,
      peak: 0.1,
    });
  }

  splash() {
    const t = this._t();
    if (t == null) return;
    this._burst(t, { type: 'lowpass', freq: 1200, fEnd: 280, q: 0.7, dur: 0.3, peak: 0.45 });
    this._burst(t + 0.04, { freq: 2400, fEnd: 800, q: 1, dur: 0.18, peak: 0.12 }); // spray
  }

  surface() {
    const t = this._t();
    if (t == null) return;
    this._burst(t, { freq: 600, fEnd: 1600, q: 1, dur: 0.16, peak: 0.18 }); // rising gurgle
  }

  jump() {
    const t = this._t();
    if (t == null) return;
    this._burst(t, { type: 'lowpass', freq: 700, fEnd: 350, q: 0.7, dur: 0.07, peak: 0.08 });
  }

  land(impact = 8) {
    const t = this._t();
    if (t == null) return;
    const f = Math.min(1, (impact - 3) / 15);
    if (f <= 0) return; // stepping off a half-stumble shouldn't thud
    this._burst(t, {
      type: 'lowpass',
      freq: 500,
      fEnd: 160,
      q: 0.7,
      dur: 0.09 + f * 0.06,
      peak: 0.12 + f * 0.4,
    });
  }

  uiClick() {
    const t = this._t();
    if (t == null) return;
    this._ping(t, { type: 'square', freq: 1900, dur: 0.03, peak: 0.045 });
  }

  // --- Ambient bed ----------------------------------------------------------

  // Call each frame with sky.time (0 = midnight, 0.5 = noon). Cheap: gain
  // params are only touched when the target moves.
  setTimeOfDay(time01) {
    const elev = Math.sin((time01 - 0.25) * Math.PI * 2); // matches sky.js sun
    this._birdLevel = Math.max(0, elev);
    this._cricketLevel = Math.max(0, -elev);
    if (!this.ctx) return;
    if (Math.abs(this._birdLevel - this._lastDay) > 0.01) {
      this._lastDay = this._birdLevel;
      this.birdGain.gain.setTargetAtTime(this._birdLevel, this.ctx.currentTime, 0.5);
    }
    if (Math.abs(this._cricketLevel - this._lastNight) > 0.01) {
      this._lastNight = this._cricketLevel;
      this.cricketGain.gain.setTargetAtTime(this._cricketLevel * 0.02, this.ctx.currentTime, 0.5);
    }
  }

  _buildAmbient() {
    const ctx = this.ctx;

    // Wind: looping noise through a low bandpass, gain breathing on a slow LFO
    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuf;
    wind.loop = true;
    const windFilt = ctx.createBiquadFilter();
    windFilt.type = 'bandpass';
    windFilt.frequency.value = 320;
    windFilt.Q.value = 0.6;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.016;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.008;
    lfo.connect(lfoDepth).connect(windGain.gain);
    wind.connect(windFilt).connect(windGain).connect(this.master);
    wind.start();
    lfo.start();

    // Crickets: a high sine trembled at chirp rate — continuous trill whose
    // bed gain is the night side of the day/night crossfade
    this.cricketGain = ctx.createGain();
    this.cricketGain.gain.value = 0;
    const carrier = ctx.createOscillator();
    carrier.frequency.value = 4300;
    const trem = ctx.createGain();
    trem.gain.value = 0.5;
    const tremLfo = ctx.createOscillator();
    tremLfo.frequency.value = 13;
    const tremDepth = ctx.createGain();
    tremDepth.gain.value = 0.5;
    tremLfo.connect(tremDepth).connect(trem.gain);
    carrier.connect(trem).connect(this.cricketGain).connect(this.master);
    carrier.start();
    tremLfo.start();

    // Birds route through this; chirp clusters are scheduled by a timer
    this.birdGain = ctx.createGain();
    this.birdGain.gain.value = 0;
    this.birdGain.connect(this.master);
  }

  _scheduleBirds() {
    this._birdTimer = setTimeout(() => {
      if (this.ctx.state === 'running' && !this.muted && this._birdLevel > 0.05) {
        this._chirpCluster();
      }
      this._scheduleBirds();
    }, 3000 + Math.random() * 6000);
  }

  _chirpCluster() {
    const t0 = this.ctx.currentTime + 0.05;
    const n = 2 + ((Math.random() * 3) | 0);
    const base = 2500 + Math.random() * 900;
    for (let i = 0; i < n; i++) {
      const t = t0 + i * (0.13 + Math.random() * 0.07);
      const f = base * (0.92 + Math.random() * 0.16);
      const osc = this.ctx.createOscillator();
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 1.35, t + 0.03);
      osc.frequency.exponentialRampToValueAtTime(f * 0.8, t + 0.09);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      osc.connect(g).connect(this.birdGain);
      osc.start(t);
      osc.stop(t + 0.12);
    }
  }

  // --- Synth primitives -------------------------------------------------------

  // Start time for a one-shot, or null when sound should be skipped entirely
  _t() {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return null;
    return this.ctx.currentTime;
  }

  _impact(cat, t, peak, pitch) {
    const p = IMPACT[cat];
    this._burst(t, {
      type: p.lp ? 'lowpass' : 'bandpass',
      freq: p.freq * pitch,
      fEnd: p.fEnd * pitch,
      q: p.q,
      dur: p.dur,
      peak: peak * p.gain,
    });
    if (p.tone) {
      this._ping(t, {
        type: 'triangle',
        freq: p.tone * pitch,
        fEnd: p.tone * pitch * 0.6,
        dur: p.toneDur,
        peak: peak * p.gain * 0.5,
      });
    }
  }

  // Filtered slice of the shared noise buffer with a percussive envelope.
  // Per call we only allocate source/filter/gain nodes — the buffer is shared.
  _burst(t, { type = 'bandpass', freq = 1000, fEnd, q = 1, dur = 0.08, peak = 0.3 }) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filt = this.ctx.createBiquadFilter();
    filt.type = type;
    filt.frequency.setValueAtTime(freq, t);
    if (fEnd) filt.frequency.exponentialRampToValueAtTime(fEnd, t + dur);
    filt.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filt).connect(g).connect(this.master);
    // Random read offset so repeats don't sound identical
    src.start(t, Math.random() * (this.noiseBuf.duration - dur - 0.1), dur + 0.05);
  }

  _ping(t, { type = 'sine', freq = 800, fEnd, dur = 0.08, peak = 0.2 }) {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (fEnd) osc.frequency.exponentialRampToValueAtTime(fEnd, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  _makeNoise(seconds) {
    const buf = this.ctx.createBuffer(1, (this.ctx.sampleRate * seconds) | 0, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }
}
