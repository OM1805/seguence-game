/** Per-browser storage: preferences and the local scoreboard. Keys keep the prototype's prefix so saved data carries over. */
import type { BotLevel, Lang } from '@sequence/shared';
import type { CoinStyle } from './cardart.js';

const PREFIX = 'seqfest.';

export const store = {
  get<T>(k: string, d: T): T {
    try {
      const v = localStorage.getItem(PREFIX + k);
      return v === null ? d : (JSON.parse(v) as T);
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown): void {
    try {
      localStorage.setItem(PREFIX + k, JSON.stringify(v));
    } catch {
      /* storage full or blocked: preferences just won't persist */
    }
  },
};

export interface Prefs {
  lang: Lang;
  sound: boolean;
  motion: boolean;
  level: BotLevel;
  board: BoardStyle;
  coin: CoinStyle;
  /** Turn timer: 15 s to play, 5 s to draw. */
  timer: boolean;
}

export const BOARDS = ['wood', 'felt', 'royal', 'marble'] as const;
export type BoardStyle = (typeof BOARDS)[number];
export const COIN_STYLES: readonly CoinStyle[] = ['gold', 'silver', 'classic', 'lotus'];

const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export const prefs: Prefs = Object.assign({ lang: 'en', sound: true, motion: !reduceMotion, level: 1, board: 'wood', coin: 'gold', timer: true } as Prefs, store.get('prefs', {}));
export const savePrefs = (): void => store.set('prefs', prefs);

export let scores: Record<string, number> = store.get('scores', {});
export function addWin(name: string): void {
  scores[name] = (scores[name] ?? 0) + 1;
  store.set('scores', scores);
}
export function resetScores(): void {
  scores = {};
  store.set('scores', scores);
}
