/**
 * Computer player, ported from the prototype's scoreMove / chooseCpuMove.
 * Levels: 0 easy, 1 normal, 2 hard (less noise, full defence).
 */
import { WINDOWS_AT, isCorner, isOneEyed, isTwoEyed, type Card, type Rng } from './board.js';
import { isDead, targets, type Action, type GameState } from './engine.js';

export type BotLevel = 0 | 1 | 2;

const ATK = [1, 6, 30, 160, 20000], DEF = [0, 3, 18, 110, 4000], REM = [0, 1, 6, 45, 500, 0];
const NOISE: Record<BotLevel, number> = { 0: 260, 1: 20, 2: 0.5 };

export function scoreMove(G: GameState, card: Card, cell: number, tm: number, lvl: BotLevel): number {
  const team = G.teams[tm], opps = G.teams.map((_, i) => i).filter((i) => i !== tm), defW = lvl === 0 ? 0.35 : 1;
  let s = 0;
  if (isOneEyed(card)) {
    const o = G.owner[cell];
    for (const w of WINDOWS_AT[cell]) {
      if (w.some((x) => G.owner[x] !== null && G.owner[x] !== o)) continue;
      s += REM[w.filter((x) => G.owner[x] === o || isCorner(x)).length];
    }
    return s * defW - 35;
  }
  for (const w of WINDOWS_AT[cell]) {
    const others = w.filter((x) => x !== cell);
    if (
      !others.some((x) => G.owner[x] !== null && G.owner[x] !== tm) &&
      !team.seqs.some((sq) => sq.filter((x) => w.includes(x)).length > 1)
    )
      s += ATK[others.filter((x) => G.owner[x] === tm || isCorner(x)).length];
    for (const o of opps) {
      if (others.some((x) => G.owner[x] !== null && G.owner[x] !== o)) continue;
      s += DEF[Math.min(others.filter((x) => G.owner[x] === o).length + (others.some(isCorner) ? 1 : 0), 4)] * defW;
    }
  }
  if (isTwoEyed(card)) s -= 45;
  const r = Math.floor(cell / 10), c = cell % 10;
  s += (9 - Math.abs(4.5 - r) - Math.abs(4.5 - c)) * 0.15;
  return s;
}

export function chooseBotMove(G: GameState, pi: number, lvl: BotLevel, rng: Rng): { handIndex: number; cell: number } | null {
  const p = G.players[pi], tm = p.team, noise = NOISE[lvl];
  let best: { handIndex: number; cell: number; s: number } | null = null;
  for (let handIndex = 0; handIndex < p.hand.length; handIndex++) {
    for (const cell of targets(G, p.hand[handIndex], tm)) {
      const s = scoreMove(G, p.hand[handIndex], cell, tm, lvl) + rng() * noise;
      if (!best || s > best.s) best = { handIndex, cell, s };
    }
  }
  return best && { handIndex: best.handIndex, cell: best.cell };
}

/**
 * The bot's next intent for player `pi`: take a pending card, swap a dead
 * card (once per turn), then the best play, else pass. Call again until the
 * turn moves on. Also used to play for a player whose turn timer ran out.
 */
export function nextBotAction(G: GameState, pi: number, lvl: BotLevel, rng: Rng): Action {
  const p = G.players[pi];
  if (G.mustDraw) return { type: 'draw' };
  if (!G.deadUsed) {
    const d = p.hand.findIndex((c) => isDead(G, c, p.team));
    if (d >= 0) return { type: 'swapDead', handIndex: d };
  }
  const m = chooseBotMove(G, pi, lvl, rng);
  return m ? { type: 'play', ...m } : { type: 'pass' };
}
