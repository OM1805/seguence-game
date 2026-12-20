import { DECK_SIZE, RANKS, SUITS, createGame, teamOptions, type GameState, type Rng } from '../src/index.js';

export const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}` }));

export function game(n = 2, teams = teamOptions(n)[0], rng: Rng = Math.random): GameState {
  return createGame({ players: names(n), teams }, rng);
}

/** Every card in deck, discard and hands, sorted. Must always be the full 104-card double pack. */
export function allCards(G: GameState): string[] {
  return [...G.deck, ...G.discard, ...G.players.flatMap((p) => p.hand)].sort();
}

export const FULL_PACK: string[] = (() => {
  const d: string[] = [];
  for (let k = 0; k < 2; k++) for (const s of SUITS) for (const r of [...RANKS, 'J']) d.push(r + s);
  if (d.length !== DECK_SIZE) throw new Error('pack size');
  return d.sort();
})();
