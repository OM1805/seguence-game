/**
 * Rules engine, ported from the prototype (index.html). Pure and DOM-free.
 *
 * Functions mutate the GameState they are given, as in the prototype. All
 * randomness comes from the `rng` argument so the server stays the only source
 * of shuffles. `performAction` is the validated entry point for player intents;
 * the lower-level helpers trust their caller.
 */
import {
  ALL_WINDOWS,
  BOARD_CELLS,
  LAYOUT,
  isCorner,
  isJack,
  isOneEyed,
  isTwoEyed,
  newDeck,
  shuffle,
  type Card,
  type Rng,
} from './board.js';

export const PLAYER_COUNTS = [2, 3, 4, 6, 8, 9, 10, 12] as const;
export const HAND_SIZE: Readonly<Record<number, number>> = { 2: 7, 3: 6, 4: 6, 6: 5, 8: 4, 9: 4, 10: 3, 12: 3 };
export const LOG_LIMIT = 60;

export interface PlayerState {
  name: string;
  team: number;
  hand: Card[];
  /** Last card this player played (shown on the players panel). */
  last: Card | null;
}

export interface TeamState {
  /** Completed sequences, each a 5-cell window. */
  seqs: number[][];
}

/** Log entries hold indexes, not text, so each client can translate them. */
export type LogEntry =
  | { k: 'newg'; players: number; teams: number; hand: number }
  | { k: 'play'; player: number; card: Card }
  | { k: 'wildp'; player: number; card: Card; cell: number }
  | { k: 'rem'; player: number; card: Card; removedTeam: number }
  | { k: 'dead'; player: number; card: Card }
  | { k: 'pass'; player: number }
  | { k: 'timeout'; player: number }
  | { k: 'shuf' }
  | { k: 'seq'; team: number; count: number; need: number }
  | { k: 'win'; team: number }
  | { k: 'full' };

export interface GameState {
  players: PlayerState[];
  teams: TeamState[];
  deck: Card[];
  discard: Card[];
  /** Team index owning each cell, or null. Corners are always null. */
  owner: (number | null)[];
  /** Cells that are part of a completed sequence and can't be removed. */
  locked: boolean[];
  turn: number;
  deadUsed: boolean;
  /**
   * Set while the current player still has to take a card from the deck:
   * 'end' after a play (drawing ends the turn), 'play' after a dead-card swap
   * (they draw, then play). Null when no draw is pending.
   */
  mustDraw: 'end' | 'play' | null;
  /** Sequences needed to win: 2 for two sides, 1 for three. */
  need: number;
  handSize: number;
  lastMove: { cell: number; removed?: boolean } | null;
  /** Newest first, capped at LOG_LIMIT. */
  log: LogEntry[];
  over: boolean;
  /** Winning team, or null while playing and when a full board ended the game in a draw. */
  winner: number | null;
  /** Bumped on every state change; used by clients to order updates. */
  version: number;
}

export interface GameConfig {
  /** One entry per seat, in seat order. */
  players: { name: string }[];
  teams: number;
}

/** Valid team counts for a player count. Up to 3 players play individually. */
export function teamOptions(n: number): number[] {
  if (n <= 3) return [n];
  const o: number[] = [];
  if (n % 2 === 0) o.push(2);
  if (n % 3 === 0) o.push(3);
  return o;
}

export function isValidConfig(count: number, teams: number): boolean {
  return (PLAYER_COUNTS as readonly number[]).includes(count) && teamOptions(count).includes(teams);
}

/** Logs that a person's turn timer ran out; the move made for them follows. */
export function noteTimeout(G: GameState, pi: number): void {
  addLog(G, { k: 'timeout', player: pi });
}

function addLog(G: GameState, e: LogEntry): void {
  G.log.unshift(e);
  if (G.log.length > LOG_LIMIT) G.log.pop();
}

export function createGame(cfg: GameConfig, rng: Rng): GameState {
  const n = cfg.players.length, T = cfg.teams;
  if (!isValidConfig(n, T)) throw new Error(`Invalid game config: ${n} players, ${T} teams`);
  const G: GameState = {
    players: cfg.players.map((p, i) => ({ name: p.name, team: i % T, hand: [], last: null })),
    teams: Array.from({ length: T }, () => ({ seqs: [] })),
    deck: newDeck(rng),
    discard: [],
    owner: Array(BOARD_CELLS).fill(null),
    locked: Array(BOARD_CELLS).fill(false),
    turn: 0,
    deadUsed: false,
    mustDraw: null,
    need: T === 2 ? 2 : 1,
    handSize: HAND_SIZE[n],
    lastMove: null,
    log: [],
    over: false,
    winner: null,
    version: 0,
  };
  for (let k = 0; k < G.handSize; k++) for (const p of G.players) draw(G, p, rng);
  addLog(G, { k: 'newg', players: n, teams: n > 3 ? T : 0, hand: G.handSize });
  return G;
}

/** The parts of the state needed to find legal cells (also available to clients). */
export type BoardView = Pick<GameState, 'owner' | 'locked'>;

/** Cells where `card` can be played by `team`. */
export function targets(G: BoardView, card: Card, team: number): number[] {
  const out: number[] = [];
  if (isTwoEyed(card)) {
    for (let i = 0; i < BOARD_CELLS; i++) if (!isCorner(i) && G.owner[i] === null) out.push(i);
  } else if (isOneEyed(card)) {
    for (let i = 0; i < BOARD_CELLS; i++) if (G.owner[i] !== null && G.owner[i] !== team && !G.locked[i]) out.push(i);
  } else {
    for (let i = 0; i < BOARD_CELLS; i++) if (LAYOUT[i] === card && G.owner[i] === null) out.push(i);
  }
  return out;
}

/** A dead card is a non-Jack whose two spaces are both covered. */
export const isDead = (G: BoardView, card: Card, team: number): boolean =>
  !isJack(card) && targets(G, card, team).length === 0;

export const handHasMove = (G: BoardView, hand: readonly Card[], team: number): boolean =>
  hand.some((c) => targets(G, c, team).length > 0);

export const hasAnyMove = (G: GameState, pi: number): boolean => handHasMove(G, G.players[pi].hand, G.players[pi].team);

/** Whether a player holding `hand` may pass: no legal play, and no dead card left to swap this turn. */
export const canPass = (G: BoardView & Pick<GameState, 'deadUsed' | 'mustDraw'>, hand: readonly Card[], team: number): boolean =>
  !G.mustDraw && !handHasMove(G, hand, team) && (G.deadUsed || !hand.some((c) => isDead(G, c, team)));

/** Draws one card; reshuffles all discards into a new deck when the deck is empty. */
export function draw(G: GameState, p: PlayerState, rng: Rng): void {
  if (!G.deck.length) {
    if (!G.discard.length) return;
    G.deck = shuffle(G.discard, rng);
    G.discard = [];
    addLog(G, { k: 'shuf' });
  }
  p.hand.push(G.deck.pop()!);
}

/**
 * Records any new sequences for team `tm`. A new sequence may share at most
 * one cell with each existing one; cells in a sequence become locked.
 */
export function checkSequences(G: GameState, tm: number): number[][] {
  const team = G.teams[tm], own = (i: number) => G.owner[i] === tm || isCorner(i), made: number[][] = [];
  let found = true;
  while (found) {
    found = false;
    for (const w of ALL_WINDOWS) {
      if (team.seqs.length >= G.need) break;
      if (!w.every(own)) continue;
      if (team.seqs.some((s) => s.filter((x) => w.includes(x)).length > 1)) continue;
      const seq = [...w];
      team.seqs.push(seq);
      seq.forEach((x) => { if (!isCorner(x)) G.locked[x] = true; });
      made.push(seq);
      found = true;
      break;
    }
  }
  return made;
}

export interface MoveResult {
  card: Card;
  cell: number;
  /** Team whose chip was removed (one-eyed Jack), else null. */
  removed: number | null;
  /** Sequences completed by this move. */
  made: number[][];
  team: number;
}

/** Plays hand card `hi` of player `pi` onto `cell`, then draws unless `drawNow` is false. No validation, no turn change. */
export function applyMove(G: GameState, pi: number, hi: number, cell: number, rng: Rng, drawNow = true): MoveResult {
  const p = G.players[pi], tm = p.team, card = p.hand.splice(hi, 1)[0];
  G.discard.push(card);
  p.last = card;
  let removed: number | null = null, made: number[][] = [];
  if (isOneEyed(card)) {
    removed = G.owner[cell];
    G.owner[cell] = null;
    G.lastMove = { cell, removed: true };
    addLog(G, { k: 'rem', player: pi, card, removedTeam: removed! });
  } else {
    G.owner[cell] = tm;
    G.lastMove = { cell };
    addLog(G, isTwoEyed(card) ? { k: 'wildp', player: pi, card, cell } : { k: 'play', player: pi, card });
  }
  if (drawNow) draw(G, p, rng);
  if (!isOneEyed(card)) {
    made = checkSequences(G, tm);
    made.forEach((_, k) =>
      addLog(G, { k: 'seq', team: tm, count: G.teams[tm].seqs.length - made.length + k + 1, need: G.need }),
    );
  }
  if (G.teams[tm].seqs.length >= G.need) {
    G.over = true;
    G.winner = tm;
    addLog(G, { k: 'win', team: tm });
  } else if (!isOneEyed(card) && boardFull(G)) {
    // House rule: once every space is covered nobody can play except with a one-eyed Jack,
    // which in 3-side games left players passing for dozens of rounds. A full board is a draw.
    G.over = true;
    addLog(G, { k: 'full' });
  }
  return { card, cell, removed, made, team: tm };
}

/** True when every space except the four corners holds a chip. */
export const boardFull = (G: Pick<GameState, 'owner'>): boolean => G.owner.every((o, c) => o !== null || isCorner(c));

/** Discards dead card `hi` and draws a replacement unless `drawNow` is false. No validation. */
export function turnInDead(G: GameState, pi: number, hi: number, rng: Rng, drawNow = true): Card {
  const p = G.players[pi], card = p.hand.splice(hi, 1)[0];
  G.discard.push(card);
  if (drawNow) draw(G, p, rng);
  G.deadUsed = true;
  addLog(G, { k: 'dead', player: pi, card });
  return card;
}

function nextTurn(G: GameState): void {
  G.turn = (G.turn + 1) % G.players.length;
  G.deadUsed = false;
}

/* ---------------- validated player intents ---------------- */

export type Action =
  | { type: 'play'; handIndex: number; cell: number }
  | { type: 'swapDead'; handIndex: number }
  | { type: 'pass' }
  /** Take the pending card from the deck (see GameState.mustDraw). */
  | { type: 'draw' };

export type ActionError =
  | 'game_over'
  | 'not_your_turn'
  | 'bad_card'
  | 'illegal_cell'
  | 'not_dead'
  | 'dead_already_swapped'
  | 'has_move'
  | 'must_swap_dead'
  | 'must_draw'
  | 'nothing_to_draw';

export type ActionResult =
  | { ok: true; type: 'play'; move: MoveResult }
  | { ok: true; type: 'swapDead'; card: Card }
  | { ok: true; type: 'pass' }
  | { ok: true; type: 'draw'; card: Card }
  | { ok: false; error: ActionError };

const validCardIndex = (G: GameState, pi: number, hi: number) =>
  Number.isInteger(hi) && hi >= 0 && hi < G.players[pi].hand.length;

/** Returns why `action` by player `pi` is illegal, or null if it is legal. */
export function validateAction(G: GameState, pi: number, a: Action): ActionError | null {
  if (G.over) return 'game_over';
  if (pi !== G.turn) return 'not_your_turn';
  const p = G.players[pi];
  if (a.type === 'draw') return G.mustDraw ? null : 'nothing_to_draw';
  if (G.mustDraw) return 'must_draw';
  switch (a.type) {
    case 'play':
      if (!validCardIndex(G, pi, a.handIndex)) return 'bad_card';
      if (!Number.isInteger(a.cell) || !targets(G, p.hand[a.handIndex], p.team).includes(a.cell)) return 'illegal_cell';
      return null;
    case 'swapDead':
      if (!validCardIndex(G, pi, a.handIndex)) return 'bad_card';
      if (G.deadUsed) return 'dead_already_swapped';
      if (!isDead(G, p.hand[a.handIndex], p.team)) return 'not_dead';
      return null;
    case 'pass':
      if (handHasMove(G, p.hand, p.team)) return 'has_move';
      if (!G.deadUsed && p.hand.some((c) => isDead(G, c, p.team))) return 'must_swap_dead';
      return null;
  }
}

export interface ActionOptions {
  /**
   * Draw the replacement card at once (default, used for computer players).
   * When false, the player must send a 'draw' action: after a play that ends
   * the turn, after a dead-card swap they then play.
   */
  drawNow?: boolean;
}

/** Validates and applies a player intent. A play ends the turn once its card is drawn; a dead-card swap does not. */
export function performAction(G: GameState, pi: number, a: Action, rng: Rng, opts: ActionOptions = {}): ActionResult {
  const err = validateAction(G, pi, a);
  if (err) return { ok: false, error: err };
  const drawNow = opts.drawNow ?? true;
  G.version++;
  switch (a.type) {
    case 'play': {
      const move = applyMove(G, pi, a.handIndex, a.cell, rng, drawNow);
      if (!G.over) {
        if (drawNow) nextTurn(G);
        else G.mustDraw = 'end';
      }
      return { ok: true, type: 'play', move };
    }
    case 'swapDead': {
      const card = turnInDead(G, pi, a.handIndex, rng, drawNow);
      if (!drawNow) G.mustDraw = 'play';
      return { ok: true, type: 'swapDead', card };
    }
    case 'draw': {
      const p = G.players[pi], then = G.mustDraw;
      draw(G, p, rng);
      G.mustDraw = null;
      if (then === 'end') nextTurn(G);
      return { ok: true, type: 'draw', card: p.hand[p.hand.length - 1] };
    }
    case 'pass':
      addLog(G, { k: 'pass', player: pi });
      nextTurn(G);
      return { ok: true, type: 'pass' };
  }
}

/* ---------------- what clients may see ---------------- */

export interface PublicPlayer {
  name: string;
  team: number;
  handCount: number;
  last: Card | null;
}

/** Game state without hidden information: no deck order and no hands, only counts. */
export type PublicState = Omit<GameState, 'players' | 'deck' | 'discard'> & {
  players: PublicPlayer[];
  deckCount: number;
  /** Cards played face up so far (since the last reshuffle). */
  discardCount: number;
  /** The last few discarded cards, newest last, for the face-up pile. */
  discardTop: Card[];
};

export const DISCARD_SHOWN = 5;

export function publicView(G: GameState): PublicState {
  const { players, deck, discard, ...rest } = G;
  return JSON.parse(JSON.stringify({
    ...rest,
    players: players.map((p) => ({ name: p.name, team: p.team, handCount: p.hand.length, last: p.last })),
    deckCount: deck.length,
    discardCount: discard.length,
    discardTop: discard.slice(-DISCARD_SHOWN),
  })) as PublicState;
}
