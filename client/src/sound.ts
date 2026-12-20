/** Sound effects synthesised with Web Audio (no audio files), ported from the prototype. */
import { prefs } from './store.js';

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };
let AC: AudioContext | null = null;

function ac(): AudioContext | null {
  if (!AC) {
    try {
      const Ctor = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
      if (!Ctor) return null;
      AC = new Ctor();
    } catch {
      return null;
    }
  }
  if (AC.state === 'suspended') void AC.resume();
  return AC;
}

function tone(f: number, d: number, type: OscillatorType = 'sine', v = 0.15, when = 0, slide = 0): void {
  const a = ac();
  if (!a) return;
  const t0 = a.currentTime + when, o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t0 + d);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(v, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  o.connect(g).connect(a.destination);
  o.start(t0);
  o.stop(t0 + d + 0.05);
}

function noise(d: number, v = 0.2, f0 = 800, f1 = 800, when = 0, q = 1): void {
  const a = ac();
  if (!a) return;
  const t0 = a.currentTime + when, len = Math.floor(a.sampleRate * d), b = a.createBuffer(1, len, a.sampleRate), ch = b.getChannelData(0);
  for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  const s = a.createBufferSource(), fl = a.createBiquadFilter(), g = a.createGain();
  s.buffer = b;
  fl.type = 'bandpass';
  fl.Q.value = q;
  fl.frequency.setValueAtTime(f0, t0);
  fl.frequency.exponentialRampToValueAtTime(f1, t0 + d);
  g.gain.setValueAtTime(v, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  s.connect(fl).connect(g).connect(a.destination);
  s.start(t0);
}

const SFX = {
  tap() { tone(880, 0.06, 'triangle', 0.07); },
  card() { noise(0.12, 0.12, 2500, 900, 0, 0.8); },
  chip() { noise(0.05, 0.35, 1800, 1200, 0, 2); tone(190, 0.14, 'sine', 0.2, 0, 120); },
  whoosh() { noise(0.35, 0.18, 300, 3000, 0, 0.7); },
  remove() { tone(520, 0.2, 'square', 0.06, 0, 140); noise(0.15, 0.2, 900, 300, 0.02); },
  dead() { tone(300, 0.12, 'triangle', 0.08); tone(240, 0.16, 'triangle', 0.08, 0.1); },
  tick() { tone(1250, 0.05, 'square', 0.035); },
  msg() { tone(880, 0.07, 'sine', 0.04); tone(1320, 0.09, 'sine', 0.03, 0.06); },
  pop() { tone(700, 0.06, 'triangle', 0.04, 0, 1100); },
  turn() { tone(660, 0.09, 'sine', 0.06); tone(990, 0.12, 'sine', 0.05, 0.07); },
  seq() {
    [523, 659, 784, 1047].forEach((f, i) => { tone(f, 0.9, 'sine', 0.12, i * 0.09); tone(f * 2.01, 0.6, 'sine', 0.03, i * 0.09); });
    noise(0.6, 0.05, 6000, 9000, 0.3, 0.5);
  },
  win() {
    [392, 523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.5, 'triangle', 0.1, i * 0.11));
    [523, 659, 784].forEach((f) => tone(f, 1.4, 'sine', 0.08, 0.75));
    for (let i = 0; i < 6; i++) noise(0.25, 0.08, 3000, 500, 1 + i * 0.25, 0.6);
  },
};

export type Sfx = keyof typeof SFX;

export function sfx(k: Sfx): void {
  if (!prefs.sound) return;
  try {
    SFX[k]();
  } catch {
    /* audio unavailable: play silently */
  }
}
