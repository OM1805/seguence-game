/**
 * Cards, board layout and line geometry. Pure data, no game state.
 * Card ids are rank + suit, e.g. "10♥", "J♠". Ranks and suits are never translated.
 */

export type Card = string;
/** Random number source in [0, 1). The server passes a crypto-backed one. */
export type Rng = () => number;

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Q', 'K'] as const;
export const SUITS = ['♠', '♥', '♦', '♣'] as const;
export const TWO_EYED: readonly Card[] = ['J♦', 'J♣'];
export const ONE_EYED: readonly Card[] = ['J♥', 'J♠'];
export const CORNERS: readonly number[] = [0, 9, 90, 99];
export const DIRS: readonly (readonly [number, number])[] = [[0, 1], [1, 0], [1, 1], [1, -1]];
export const BOARD_CELLS = 100;
export const DECK_SIZE = 104;

export const rankOf = (c: Card): string => c.slice(0, -1);
export const suitOf = (c: Card): string => c.slice(-1);
export const isRed = (c: Card): boolean => /[♥♦]/.test(suitOf(c));
export const isCorner = (i: number): boolean => CORNERS.includes(i);
export const isJack = (c: Card): boolean => rankOf(c) === 'J';
export const isTwoEyed = (c: Card): boolean => TWO_EYED.includes(c);
export const isOneEyed = (c: Card): boolean => ONE_EYED.includes(c);

/** Deterministic PRNG (mulberry32), for tests and simulations. */
export function seeded(seed: number): Rng {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates shuffle, in place. */
export function shuffle<T>(a: T[], r: Rng): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * The printed Sequence board, row by row from the top, as in the photos of the
 * original board. 'FREE' marks the four corners. Every non-Jack card appears twice.
 */
const BOARD_ROWS = [
  'FREE 6♦ 7♦ 8♦ 9♦ 10♦ Q♦ K♦ A♦ FREE',
  '5♦ 3♥ 2♥ 2♠ 3♠ 4♠ 5♠ 6♠ 7♠ A♣',
  '4♦ 4♥ K♦ A♦ A♣ K♣ Q♣ 10♣ 8♠ K♣',
  '3♦ 5♥ Q♦ Q♥ 10♥ 9♥ 8♥ 9♣ 9♠ Q♣',
  '2♦ 6♥ 10♦ K♥ 3♥ 2♥ 7♥ 8♣ 10♠ 10♣',
  'A♠ 7♥ 9♦ A♥ 4♥ 5♥ 6♥ 7♣ Q♠ 9♣',
  'K♠ 8♥ 8♦ 2♣ 3♣ 4♣ 5♣ 6♣ K♠ 8♣',
  'Q♠ 9♥ 7♦ 6♦ 5♦ 4♦ 3♦ 2♦ A♠ 7♣',
  '10♠ 10♥ Q♥ K♥ A♥ 2♣ 3♣ 4♣ 5♣ 6♣',
  'FREE 9♠ 8♠ 7♠ 6♠ 5♠ 4♠ 3♠ 2♠ FREE',
];
export const LAYOUT: readonly Card[] = BOARD_ROWS.flatMap((row) => row.split(' '));

/** Two 52-card packs, no Jokers, shuffled with the given rng. */
export function newDeck(r: Rng): Card[] {
  const d: Card[] = [];
  for (let k = 0; k < 2; k++) for (const s of SUITS) for (const rk of [...RANKS, 'J']) d.push(rk + s);
  return shuffle(d, r);
}

/** Every run of 5 cells in a straight line (across, down, both diagonals). */
export const ALL_WINDOWS: readonly (readonly number[])[] = (() => {
  const ws: number[][] = [];
  for (let r = 0; r < 10; r++)
    for (let c = 0; c < 10; c++)
      for (const [dr, dc] of DIRS) {
        const er = r + 4 * dr, ec = c + 4 * dc;
        if (er < 0 || er > 9 || ec < 0 || ec > 9) continue;
        const w: number[] = [];
        for (let k = 0; k < 5; k++) w.push((r + k * dr) * 10 + (c + k * dc));
        ws.push(w);
      }
  return ws;
})();

export const WINDOWS_AT: readonly (readonly (readonly number[])[])[] = Array.from({ length: BOARD_CELLS }, (_, i) =>
  ALL_WINDOWS.filter((w) => w.includes(i)),
);
