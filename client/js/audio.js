// Fully synthesized audio (no asset downloads): SFX, wind ambience and a gentle music loop.
import { profile } from './profile.js';

class Audio {
  constructor() {
    this.ctx = null;
    this.started = false;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC());
    this.master = c.createGain();
    this.master.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.connect(this.master);
    this.music = c.createGain(); this.music.connect(this.master);
    this.amb = c.createGain(); this.amb.connect(this.master);
    this.applyVolumes();
    // shared noise buffer
    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startWind();
    this.startMusic();
  }

  applyVolumes() {
    if (!this.ctx) return;
    const s = profile.settings;
    this.master.gain.value = s.master;
    this.sfx.gain.value = s.sfx;
    this.music.gain.value = s.music * 0.35;
    this.amb.gain.value = s.sfx * 0.5;
  }

  noiseSrc() {
    const n = this.ctx.createBufferSource();
    n.buffer = this.noise;
    n.loop = true;
    n.playbackRate.value = 0.8 + Math.random() * 0.4;
    return n;
  }

  env(g, t, a, peak, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  // positional helper: volume falls off with distance, pan by side
  spatial(dist = 0, pan = 0) {
    const c = this.ctx;
    const g = c.createGain();
    g.gain.value = Math.max(0, 1 - dist / 45);
    let out = g;
    if (c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p); out = p;
    }
    out.connect(this.sfx);
    return g;
  }

  play(name, dist = 0, pan = 0) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    if (dist > 45) return;
    const c = this.ctx, t = c.currentTime;
    const out = this.spatial(dist, pan);
    const fns = {
      throw: () => {
        const n = this.noiseSrc(), f = c.createBiquadFilter(), g = c.createGain();
        f.type = 'bandpass'; f.Q.value = 1.2;
        f.frequency.setValueAtTime(600, t); f.frequency.exponentialRampToValueAtTime(2600, t + 0.18);
        this.env(g, t, 0.02, 0.5, 0.2);
        n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + 0.3);
      },
      impact: () => {
        const n = this.noiseSrc(), f = c.createBiquadFilter(), g = c.createGain();
        f.type = 'lowpass'; f.frequency.setValueAtTime(1800, t); f.frequency.exponentialRampToValueAtTime(200, t + 0.2);
        this.env(g, t, 0.005, 0.7, 0.22);
        n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + 0.3);
      },
      hit: () => {
        fns.impact();
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'sine'; o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(60, t + 0.18);
        this.env(g, t, 0.005, 0.6, 0.2);
        o.connect(g).connect(out); o.start(t); o.stop(t + 0.25);
      },
      hitmark: () => {
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'triangle'; o.frequency.setValueAtTime(1400, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.08);
        this.env(g, t, 0.003, 0.35, 0.09);
        o.connect(g).connect(out); o.start(t); o.stop(t + 0.12);
      },
      freeze: () => {
        [880, 1320, 1760, 2640].forEach((fq, i) => {
          const o = c.createOscillator(), g = c.createGain();
          o.type = 'sine'; o.frequency.value = fq;
          this.env(g, t + i * 0.04, 0.005, 0.22, 0.5);
          o.connect(g).connect(out); o.start(t + i * 0.04); o.stop(t + i * 0.04 + 0.6);
        });
        const n = this.noiseSrc(), f = c.createBiquadFilter(), g = c.createGain();
        f.type = 'highpass'; f.frequency.value = 3000;
        this.env(g, t, 0.01, 0.3, 0.4);
        n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + 0.5);
      },
      step: () => {
        const n = this.noiseSrc(), f = c.createBiquadFilter(), g = c.createGain();
        f.type = 'bandpass'; f.frequency.value = 900 + Math.random() * 500; f.Q.value = 0.9;
        this.env(g, t, 0.01, 0.18, 0.09);
        n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + 0.14);
      },
      scoop: () => {
        const n = this.noiseSrc(), f = c.createBiquadFilter(), g = c.createGain();
        f.type = 'lowpass'; f.frequency.setValueAtTime(400, t); f.frequency.linearRampToValueAtTime(1400, t + 0.25);
        this.env(g, t, 0.05, 0.3, 0.2);
        n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + 0.35);
      },
      jump: () => {
        const n = this.noiseSrc(), f = c.createBiquadFilter(), g = c.createGain();
        f.type = 'bandpass'; f.frequency.value = 700;
        this.env(g, t, 0.01, 0.25, 0.12);
        n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + 0.2);
      },
      slide: () => {
        const n = this.noiseSrc(), f = c.createBiquadFilter(), g = c.createGain();
        f.type = 'bandpass'; f.frequency.setValueAtTime(2000, t); f.frequency.exponentialRampToValueAtTime(500, t + 0.6);
        this.env(g, t, 0.03, 0.35, 0.55);
        n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + 0.7);
      },
      click: () => this.tone(out, t, 'triangle', 1200, 900, 0.25, 0.06),
      hover: () => this.tone(out, t, 'sine', 1800, 1800, 0.06, 0.04),
      flag: () => [523, 659, 784].forEach((f, i) => this.tone(out, t + i * 0.09, 'square', f, f, 0.12, 0.15)),
      capture: () => [523, 659, 784, 1047].forEach((f, i) => this.tone(out, t + i * 0.1, 'triangle', f, f, 0.3, 0.3)),
      victory: () => [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => this.tone(out, t + i * 0.13, 'triangle', f, f, 0.32, 0.35)),
      defeat: () => [440, 392, 349, 262].forEach((f, i) => this.tone(out, t + i * 0.22, 'sine', f, f * 0.98, 0.3, 0.45)),
      countdown: () => this.tone(out, t, 'square', 880, 880, 0.1, 0.12),
      emote: () => this.tone(out, t, 'sine', 660, 990, 0.18, 0.2),
    };
    (fns[name] || (() => {}))();
  }

  tone(out, t, type, f0, f1, peak, dur) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    this.env(g, t, 0.005, peak, dur);
    o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
  }

  startWind() {
    const c = this.ctx;
    const n = this.noiseSrc();
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 400; f.Q.value = 0.6;
    const g = c.createGain(); g.gain.value = 0.12;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.09;
    const lg = c.createGain(); lg.gain.value = 250;
    lfo.connect(lg).connect(f.frequency);
    const lfo2 = c.createOscillator(); lfo2.frequency.value = 0.13;
    const lg2 = c.createGain(); lg2.gain.value = 0.07;
    lfo2.connect(lg2).connect(g.gain);
    n.connect(f).connect(g).connect(this.amb);
    n.start(); lfo.start(); lfo2.start();
    this.windGain = g;
  }

  setWind(w) { if (this.windGain) this.windGain.gain.setTargetAtTime(0.06 + w * 0.16, this.ctx.currentTime, 1.5); }

  // Gentle procedural winter music: pad chords + twinkly arpeggio
  startMusic() {
    const c = this.ctx;
    const chords = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 60], [55, 59, 62, 67]];
    const hz = (m) => 440 * 2 ** ((m - 69) / 12);
    const bar = 3.2;
    let next = c.currentTime + 0.2, idx = 0;
    const verb = c.createConvolver();
    const ir = c.createBuffer(2, c.sampleRate * 2.5, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
    }
    verb.buffer = ir;
    const wet = c.createGain(); wet.gain.value = 0.6;
    verb.connect(wet).connect(this.music);
    const schedule = () => {
      while (next < c.currentTime + 1.5) {
        const ch = chords[idx % chords.length];
        ch.forEach((m) => {
          const o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
          o.type = 'sawtooth'; o.frequency.value = hz(m - 12); o.detune.value = Math.random() * 10 - 5;
          f.type = 'lowpass'; f.frequency.value = 700;
          g.gain.setValueAtTime(0.0001, next);
          g.gain.linearRampToValueAtTime(0.035, next + 0.8);
          g.gain.linearRampToValueAtTime(0.0001, next + bar + 0.3);
          o.connect(f).connect(g); g.connect(this.music); g.connect(verb);
          o.start(next); o.stop(next + bar + 0.4);
        });
        for (let i = 0; i < 8; i++) {
          if (Math.random() < 0.35) continue;
          const m = ch[(i * 3 + idx) % 4] + 12 + (i % 3 === 0 ? 12 : 0);
          const t = next + i * (bar / 8);
          const o = c.createOscillator(), g = c.createGain();
          o.type = 'sine'; o.frequency.value = hz(m);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.05, t + 0.01);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
          o.connect(g); g.connect(this.music); g.connect(verb);
          o.start(t); o.stop(t + 0.7);
        }
        next += bar; idx++;
      }
    };
    schedule();
    setInterval(schedule, 500);
  }
}

export const audio = new Audio();
