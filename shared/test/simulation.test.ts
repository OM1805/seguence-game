/**
 * Bot-only games across every player count and team option, with a mix of
 * immediate and by-hand drawing. Every game must end with a valid winner (or a draw on a full board), every bot intent must pass server validation, and
 * all 104 cards must be accounted for after every action.
 */
import { describe, expect, it } from 'vitest';
import {
  ALL_WINDOWS,
  boardFull,
  CORNERS,
  PLAYER_COUNTS,
  isCorner,
  nextBotAction,
  performAction,
  seeded,
  teamOptions,
  type BotLevel,
  type GameState,
} from '../src/index.js';
import { FULL_PACK, allCards, game } from './helpers.js';

const GAMES_PER_CONFIG = Number(process.env.SIM_GAMES ?? 400);
const MAX_ACTIONS = 20000;
const windowKeys = new Set(ALL_WINDOWS.map((w) => w.join(',')));

/** Checks a finished game: a valid winner, or a draw on a full board. Returns true for a draw. */
function checkResult(G: GameState): boolean {
  expect(G.over).toBe(true);
  if (G.winner === null) {
    expect(boardFull(G)).toBe(true);
    G.teams.forEach((t) => expect(t.seqs.length).toBeLessThan(G.need));
    return true;
  }
  const w = G.winner!;
  const seqs = G.teams[w].seqs;
  expect(seqs.length).toBe(G.need);
  for (const s of seqs) {
    expect(windowKeys.has(s.join(','))).toBe(true);
    for (const c of s) expect(isCorner(c) || (G.owner[c] === w && G.locked[c])).toBe(true);
  }
  if (seqs.length === 2) expect(seqs[0].filter((x) => seqs[1].includes(x)).length).toBeLessThanOrEqual(1);
  // No other side finished first.
  G.teams.forEach((t, i) => i !== w && expect(t.seqs.length).toBeLessThan(G.need));
  return false;
}

describe('bot-only simulation', () => {
  for (const n of PLAYER_COUNTS)
    for (const T of teamOptions(n))
      it(`${n} players, ${T} sides: ${GAMES_PER_CONFIG} games end with a valid result`, () => {
        const stats = { actions: 0, passes: 0, swaps: 0, reshuffles: 0, draws: 0 };
        for (let g = 0; g < GAMES_PER_CONFIG; g++) {
          const rng = seeded(n * 1_000_003 + T * 10_007 + g);
          const G = game(n, T, rng);
          const levels = G.players.map((_, i) => ((g + i) % 3) as BotLevel);
          // Half the seats draw by hand (as people do), the rest draw at once (as computers do).
          const manual = G.players.map((_, i) => (g + i) % 2 === 0);
          let actions = 0;
          while (!G.over) {
            if (actions++ >= MAX_ACTIONS) throw new Error(`Game ${g} still running after ${MAX_ACTIONS} actions: ${stats.passes} passes in this config so far, ${G.owner.filter((o) => o !== null).length} chips on the board`);
            const a = nextBotAction(G, G.turn, levels[G.turn], rng);
            const r = performAction(G, G.turn, a, rng, { drawNow: !manual[G.turn] });
            if (!r.ok) throw new Error(`Bot action rejected: ${r.error} (${JSON.stringify(a)})`);
            if (a.type === 'pass') stats.passes++;
            if (a.type === 'swapDead') stats.swaps++;
            if (G.log[0]?.k === 'shuf' || G.log[1]?.k === 'shuf') stats.reshuffles++;
            expect(allCards(G)).toEqual(FULL_PACK);
            CORNERS.forEach((c) => expect(G.owner[c]).toBeNull());
            if (!G.mustDraw && !G.over) G.players.forEach((p) => expect(p.hand.length).toBe(G.handSize));
          }
          stats.actions += actions;
          if (checkResult(G)) stats.draws++;
        }
        console.log(`${n}p/${T}: avg ${(stats.actions / GAMES_PER_CONFIG).toFixed(0)} actions, ` +
          `${stats.swaps} dead swaps, ${stats.passes} passes, ${stats.reshuffles} reshuffles, ${stats.draws} full-board draws`);
      }, 120_000);
});
