// All sound is synthesised with WebAudio: oscillators and filtered noise.
// Nothing is downloaded. The context is created on the first user gesture.

import { AUDIO } from '../config.js';

export class AudioSystem {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.master = null;
    this.engine = null;
    this.siren = null;
    this.skid = null;
    this.noiseBuf = null;
  }

  // Must be called from a click or key handler.
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch { return; }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : AUDIO.master;
    this.master.connect(ctx.destination);

    // One second of white noise, reused by every burst.
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // Engine: two detuned saws through a low-pass.
    this.engine = this.makeEngine();
    // Siren: one oscillator whose frequency sweeps.
    this.siren = this.makeSiren();
    // Tyre skid: looping band-passed noise.
    this.skid = this.makeSkid();
  }

  makeEngine() {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 400;
    const o1 = ctx.createOscillator();
    o1.type = 'sawtooth';
    const o2 = ctx.createOscillator();
    o2.type = 'square';
    o1.frequency.value = 55;
    o2.frequency.value = 82;
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    o1.connect(lp); o2.connect(g2); g2.connect(lp);
    lp.connect(g); g.connect(this.master);
    o1.start(); o2.start();
    return { gain: g, lp, o1, o2 };
  }

  makeSiren() {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = 0;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = 700;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 1.1;
    const depth = ctx.createGain();
    depth.gain.value = 260;
    lfo.connect(depth); depth.connect(o.frequency);
    o.connect(g); g.connect(this.master);
    o.start(); lfo.start();
    return { gain: g, o, lfo };
  }

  makeSkid() {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500;
    bp.Q.value = 2.5;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start();
    return { gain: g, bp };
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : AUDIO.master, this.ctx.currentTime, 0.03);
  }

  // rpm: 0..1, load: 0..1, on: whether the player is in a car.
  updateEngine(on, rpm, load) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const e = this.engine;
    e.gain.gain.setTargetAtTime(on ? 0.1 + load * 0.09 : 0, t, 0.08);
    const f = 42 + rpm * 120;
    e.o1.frequency.setTargetAtTime(f, t, 0.06);
    e.o2.frequency.setTargetAtTime(f * 1.5, t, 0.06);
    e.lp.frequency.setTargetAtTime(260 + rpm * 1300, t, 0.08);
  }

  updateSkid(amount) {
    if (!this.ctx) return;
    this.skid.gain.gain.setTargetAtTime(Math.min(0.22, amount * 0.22), this.ctx.currentTime, 0.05);
  }

  // distance: metres from the player, or null to silence.
  updateSiren(distance) {
    if (!this.ctx) return;
    const v = distance === null ? 0 : Math.max(0, 1 - distance / 150) * 0.13;
    this.siren.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.15);
  }

  burst({ dur = 0.12, freq = 1200, q = 0.8, gain = 0.4, type = 'lowpass', sweepTo = null }) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random() * 0.5, dur + 0.02);
  }

  tone({ freq = 440, to = null, dur = 0.15, gain = 0.2, type = 'sine', delay = 0 }) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  gunshot(kind = 'pistol') {
    if (kind === 'smg') {
      this.burst({ dur: 0.09, freq: 2600, gain: 0.42, sweepTo: 500 });
      this.tone({ freq: 180, to: 70, dur: 0.06, gain: 0.25, type: 'square' });
    } else {
      this.burst({ dur: 0.16, freq: 2200, gain: 0.55, sweepTo: 300 });
      this.tone({ freq: 150, to: 50, dur: 0.1, gain: 0.35, type: 'triangle' });
    }
  }

  distantShot(distance) {
    const v = Math.max(0.05, 1 - distance / 110) * 0.3;
    this.burst({ dur: 0.14, freq: 900, gain: v, sweepTo: 220 });
  }

  horn() { this.tone({ freq: 392, dur: 0.32, gain: 0.16, type: 'square' }); this.tone({ freq: 494, dur: 0.32, gain: 0.14, type: 'square' }); }
  reload() { this.burst({ dur: 0.05, freq: 3000, gain: 0.2, type: 'highpass' }); this.burst({ dur: 0.07, freq: 1800, gain: 0.25, type: 'bandpass' }); }
  empty() { this.tone({ freq: 900, dur: 0.04, gain: 0.12, type: 'square' }); }
  jump() { this.tone({ freq: 180, to: 260, dur: 0.1, gain: 0.06, type: 'sine' }); }
  hurt() { this.burst({ dur: 0.12, freq: 500, gain: 0.3 }); this.tone({ freq: 220, to: 110, dur: 0.18, gain: 0.2, type: 'sawtooth' }); }
  crash(strength = 1) {
    const v = Math.min(0.7, 0.2 + strength * 0.05);
    this.burst({ dur: 0.28, freq: 900, gain: v, sweepTo: 160 });
    this.tone({ freq: 90, to: 40, dur: 0.2, gain: v * 0.6, type: 'triangle' });
  }
  explosion() {
    this.burst({ dur: 1.1, freq: 500, gain: 0.9, sweepTo: 60 });
    this.tone({ freq: 70, to: 28, dur: 0.9, gain: 0.6, type: 'sine' });
  }
  pickup() { this.tone({ freq: 660, dur: 0.09, gain: 0.16 }); this.tone({ freq: 990, dur: 0.14, gain: 0.16, delay: 0.09 }); }
  cash() { for (let i = 0; i < 3; i++) this.tone({ freq: 880 + i * 220, dur: 0.1, gain: 0.13, delay: i * 0.08 }); }
  wantedUp() { this.tone({ freq: 520, to: 780, dur: 0.16, gain: 0.14, type: 'triangle' }); }
  missionPassed() { [523, 659, 784, 1047].forEach((f, i) => this.tone({ freq: f, dur: 0.28, gain: 0.16, type: 'triangle', delay: i * 0.16 })); }
  wasted() { [330, 262, 196, 131].forEach((f, i) => this.tone({ freq: f, dur: 0.5, gain: 0.18, type: 'sawtooth', delay: i * 0.28 })); }
  fail() { [392, 311, 233].forEach((f, i) => this.tone({ freq: f, dur: 0.3, gain: 0.16, type: 'square', delay: i * 0.2 })); }
  door() { this.burst({ dur: 0.08, freq: 300, gain: 0.35 }); }

  dispose() {
    if (this.ctx) this.ctx.close().catch(() => {});
    this.ctx = null;
  }
}
