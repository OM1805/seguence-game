/**
 * The turn-timer ring next to the status line. Local games start it with a
 * time-up callback; online games show the server's clock (the server acts on time-up).
 */
import { $ } from './dom.js';
import { t } from './i18n.js';
import { sfx } from './sound.js';

export type ClockPhase = 'play' | 'draw';

const ARC = 97.4; // circumference of the r=15.5 ring
/** The ring moves in small steps: redrawing it every frame made the whole game repaint and lag on phones. */
const STEP_MS = 200;
let phase: ClockPhase | null = null, end = 0, total = 1, timer: ReturnType<typeof setTimeout> | undefined, sec = -1;
let onUp: (() => void) | null = null;
let ticks = true;

/** `sound`: tick in the last seconds (off while watching someone else's clock). */
export function startClock(p: ClockPhase, msLeft: number, totalMs: number, up?: () => void, sound = true): void {
  stopClock();
  phase = p;
  end = performance.now() + msLeft;
  total = totalMs;
  sec = -1;
  onUp = up ?? null;
  ticks = sound;
  tick();
}

export function stopClock(): void {
  clearTimeout(timer);
  phase = null;
  onUp = null;
  const el = $('tmr');
  el.hidden = true;
  el.classList.remove('low');
}

export const clockPhase = (): ClockPhase | null => phase;
export const clockLeftMs = (): number => (phase ? Math.max(0, end - performance.now()) : 0);

function tick(): void {
  const left = clockLeftMs(), s = Math.ceil(left / 1000), el = $('tmr');
  const low = left <= (phase === 'play' ? 5000 : 2000);
  el.hidden = false;
  el.classList.toggle('low', low);
  $('tmrArc').style.strokeDashoffset = (ARC * (1 - left / total)).toFixed(1);
  if (s !== sec) {
    sec = s;
    $('tmrNum').textContent = String(s);
    el.setAttribute('aria-label', t('timeLeft')(s));
    if (low && s > 0 && ticks) sfx('tick');
  }
  if (left <= 0) {
    const up = onUp;
    stopClock();
    up?.();
    return;
  }
  timer = setTimeout(tick, Math.min(STEP_MS, left));
}
