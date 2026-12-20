import { describe, expect, it } from 'vitest';
import {
  ALL_WINDOWS,
  CORNERS,
  HAND_SIZE,
  LAYOUT,
  PLAYER_COUNTS,
  applyMove,
  canPass,
  nextBotAction,
  checkSequences,
  draw,
  isDead,
  isValidConfig,
  performAction,
  publicView,
  seeded,
  targets,
  teamOptions,
  validateAction,
  type GameState,
} from '../src/index.js';
import { FULL_PACK, allCards, game } from './helpers.js';

const rng = seeded(1);
const cellsOf = (card: string) => LAYOUT.flatMap((c, i) => (c === card ? [i] : []));
/** Give player `pi` exactly these cards. Moves the replaced cards to the discard pile to keep 104 cards. */
function setHand(G: GameState, pi: number, cards: string[]) {
  const p = G.players[pi];
  G.discard.push(...p.hand);
  p.hand = [];
  for (const c of cards) {
    const from = G.deck.includes(c) ? G.deck : G.discard.includes(c) ? G.discard : G.players.find((q) => q.hand.includes(c))!.hand;
    from.splice(from.indexOf(c), 1);
    p.hand.push(c);
  }
}
const own = (G: GameState, cells: number[], team: number) => cells.forEach((c) => (G.owner[c] = team));

describe('board and deck', () => {
  it('board has every non-Jack card exactly twice and 4 free corners', () => {
    const counts = new Map<string, number>();
    LAYOUT.forEach((c, i) => {
      if (CORNERS.includes(i)) expect(c).toBe('FREE');
      else counts.set(c, (counts.get(c) ?? 0) + 1);
    });
    expect(counts.size).toBe(48);
    expect([...counts.values()].every((v) => v === 2)).toBe(true);
    expect([...counts.keys()].some((c) => c.startsWith('J'))).toBe(false);
  });

  it('uses the printed board layout, with no card next to its own copy', () => {
    expect(LAYOUT.slice(0, 10).join(' ')).toBe('FREE 6♦ 7♦ 8♦ 9♦ 10♦ Q♦ K♦ A♦ FREE');
    expect(LAYOUT.slice(50, 60).join(' ')).toBe('A♠ 7♥ 9♦ A♥ 4♥ 5♥ 6♥ 7♣ Q♠ 9♣');
    expect(LAYOUT.slice(90, 100).join(' ')).toBe('FREE 9♠ 8♠ 7♠ 6♠ 5♠ 4♠ 3♠ 2♠ FREE');
    for (const card of new Set(LAYOUT.filter((c) => c !== 'FREE'))) {
      const [a, b] = cellsOf(card);
      const near = Math.abs(Math.floor(a / 10) - Math.floor(b / 10)) <= 1 && Math.abs((a % 10) - (b % 10)) <= 1;
      expect(near, card).toBe(false);
    }
  });

  it('there are 192 five-cell lines (across, down, both diagonals)', () => {
    expect(ALL_WINDOWS.length).toBe(60 + 60 + 36 + 36);
  });
});

describe('setup and dealing', () => {
  it('allows only the official player and team counts', () => {
    expect(PLAYER_COUNTS).toEqual([2, 3, 4, 6, 8, 9, 10, 12]);
    expect(teamOptions(2)).toEqual([2]);
    expect(teamOptions(3)).toEqual([3]);
    expect(teamOptions(4)).toEqual([2]);
    expect(teamOptions(6)).toEqual([2, 3]);
    expect(teamOptions(8)).toEqual([2]);
    expect(teamOptions(9)).toEqual([3]);
    expect(teamOptions(10)).toEqual([2]);
    expect(teamOptions(12)).toEqual([2, 3]);
    expect(isValidConfig(5, 2)).toBe(false);
    expect(isValidConfig(4, 3)).toBe(false);
    expect(isValidConfig(1, 1)).toBe(false);
    expect(() => game(5, 2)).toThrow();
  });

  for (const n of PLAYER_COUNTS)
    for (const T of teamOptions(n))
      it(`${n} players / ${T} sides: deals ${HAND_SIZE[n]} each, alternates teams, sets the win target`, () => {
        const G = game(n, T, seeded(n * 10 + T));
        expect(G.players.every((p) => p.hand.length === HAND_SIZE[n])).toBe(true);
        expect(G.players.map((p) => p.team)).toEqual(G.players.map((_, i) => i % T));
        expect(G.deck.length).toBe(104 - n * HAND_SIZE[n]);
        expect(G.need).toBe(T === 2 ? 2 : 1);
        expect(allCards(G)).toEqual(FULL_PACK);
      });
});

describe('playing cards', () => {
  it('a normal card targets either open matching space', () => {
    const G = game(2, 2, rng);
    const card = LAYOUT[1], [a, b] = cellsOf(card);
    expect(targets(G, card, 0)).toEqual([a, b]);
    G.owner[a] = 1;
    expect(targets(G, card, 0)).toEqual([b]);
  });

  it('two-eyed Jacks are wild on any open space except corners', () => {
    const G = game(2, 2, rng);
    G.owner[5] = 1;
    for (const j of ['J♦', 'J♣']) {
      const t = targets(G, j, 0);
      expect(t.length).toBe(95);
      expect(t).not.toContain(5);
      CORNERS.forEach((c) => expect(t).not.toContain(c));
    }
  });

  it('one-eyed Jacks remove only unlocked opponent chips, and the turn ends', () => {
    const G = game(2, 2, rng);
    own(G, [11, 12], 1);
    own(G, [13], 0);
    G.locked[12] = true;
    expect(targets(G, 'J♥', 0)).toEqual([11]);
    expect(targets(G, 'J♠', 0)).toEqual([11]);
    setHand(G, 0, ['J♥']);
    expect(validateAction(G, 0, { type: 'play', handIndex: 0, cell: 12 })).toBe('illegal_cell');
    expect(validateAction(G, 0, { type: 'play', handIndex: 0, cell: 13 })).toBe('illegal_cell');
    const r = performAction(G, 0, { type: 'play', handIndex: 0, cell: 11 }, rng);
    expect(r.ok && r.type === 'play' && r.move.removed).toBe(1);
    expect(G.owner[11]).toBeNull();
    expect(G.turn).toBe(1);
    expect(G.players[0].hand.length).toBe(1);
  });

  it('rejects out-of-turn, bad index and illegal cell', () => {
    const G = game(2, 2, rng);
    const card = G.players[0].hand[0];
    expect(validateAction(G, 1, { type: 'play', handIndex: 0, cell: 1 })).toBe('not_your_turn');
    expect(validateAction(G, 0, { type: 'play', handIndex: 99, cell: 1 })).toBe('bad_card');
    expect(validateAction(G, 0, { type: 'play', handIndex: -1, cell: 1 })).toBe('bad_card');
    expect(validateAction(G, 0, { type: 'play', handIndex: 0.5, cell: 1 })).toBe('bad_card');
    expect(validateAction(G, 0, { type: 'play', handIndex: 0, cell: 0 })).toBe('illegal_cell');
    expect(validateAction(G, 0, { type: 'play', handIndex: 0, cell: 1.5 })).toBe('illegal_cell');
    const before = G.version;
    expect(performAction(G, 0, { type: 'play', handIndex: 0, cell: -1 }, rng)).toEqual({ ok: false, error: 'illegal_cell' });
    expect(G.version).toBe(before);
    expect(G.players[0].hand[0]).toBe(card);
  });

  it('a successful play places a chip, draws a card and passes the turn', () => {
    const G = game(2, 2, rng);
    setHand(G, 0, ['J♦', ...G.players[0].hand.slice(1)]);
    const r = performAction(G, 0, { type: 'play', handIndex: 0, cell: 44 }, rng);
    expect(r.ok).toBe(true);
    expect(G.owner[44]).toBe(0);
    expect(G.players[0].hand.length).toBe(7);
    expect(G.turn).toBe(1);
    expect(G.version).toBe(1);
    expect(allCards(G)).toEqual(FULL_PACK);
  });
});

describe('sequences', () => {
  it('five in a row makes a sequence and locks its chips', () => {
    const G = game(3, 3, rng);
    own(G, [11, 12, 13, 14], 0);
    setHand(G, 0, ['J♣']);
    const r = performAction(G, 0, { type: 'play', handIndex: 0, cell: 15 }, rng);
    expect(r.ok && r.type === 'play' && r.move.made).toEqual([[11, 12, 13, 14, 15]]);
    [11, 12, 13, 14, 15].forEach((c) => expect(G.locked[c]).toBe(true));
    expect(targets(G, 'J♥', 1)).toEqual([]);
    expect(G.over).toBe(true); // 3 sides need 1 sequence
    expect(G.winner).toBe(0);
  });

  it('a corner counts for everyone, so 4 chips are enough, and corners can be shared', () => {
    const G = game(2, 2, rng);
    own(G, [1, 2, 3, 4], 0);
    expect(checkSequences(G, 0)).toEqual([[0, 1, 2, 3, 4]]);
    own(G, [10, 20, 30, 40], 1);
    expect(checkSequences(G, 1)).toEqual([[0, 10, 20, 30, 40]]);
    expect(G.locked[0]).toBe(false);
  });

  it('a second sequence may reuse one space of the first, but not two', () => {
    const G = game(2, 2, rng);
    own(G, [21, 22, 23, 24, 25, 26], 0); // 6 in a row = still one sequence
    expect(checkSequences(G, 0).length).toBe(1);
    expect(G.teams[0].seqs.length).toBe(1);
    own(G, [27, 28, 29], 0); // 9 in a row = two sequences sharing one cell
    const made = checkSequences(G, 0);
    expect(made).toEqual([[25, 26, 27, 28, 29]]);
    expect(G.teams[0].seqs[0].filter((x) => made[0].includes(x))).toEqual([25]);
  });

  it('two sides need 2 sequences to win; a crossing line sharing one chip counts', () => {
    const G = game(2, 2, rng);
    own(G, [41, 42, 43, 44, 45], 0);
    checkSequences(G, 0);
    own(G, [13, 23, 33], 0); // column 3 from 13 to 53 shares only cell 43
    setHand(G, 0, ['J♦']);
    performAction(G, 0, { type: 'play', handIndex: 0, cell: 53 }, rng);
    expect(G.teams[0].seqs.length).toBe(2);
    expect(G.over).toBe(true);
    expect(G.winner).toBe(0);
  });

  it('one sequence is not enough to win with two sides', () => {
    const G = game(4, 2, rng);
    own(G, [61, 62, 63, 64], 1);
    G.turn = 1;
    setHand(G, 1, ['J♦']);
    performAction(G, 1, { type: 'play', handIndex: 0, cell: 65 }, rng);
    expect(G.teams[1].seqs.length).toBe(1);
    expect(G.over).toBe(false);
    expect(G.turn).toBe(2);
  });

  it('completed sequences never break', () => {
    const G = game(2, 2, rng);
    own(G, [71, 72, 73, 74, 75], 1);
    checkSequences(G, 1);
    setHand(G, 0, ['J♠']);
    for (const c of [71, 72, 73, 74, 75])
      expect(validateAction(G, 0, { type: 'play', handIndex: 0, cell: c })).toBe('illegal_cell');
  });

  it('no actions are accepted after the game is over', () => {
    const G = game(3, 3, rng);
    own(G, [81, 82, 83, 84, 85], 2);
    checkSequences(G, 2);
    G.over = true;
    expect(validateAction(G, 0, { type: 'pass' })).toBe('game_over');
  });
});

describe('dead cards and passing', () => {
  function deadSetup() {
    const G = game(2, 2, rng);
    const card = LAYOUT[1];
    own(G, cellsOf(card), 1);
    setHand(G, 0, [card, ...G.players[0].hand.filter((c) => c !== card).slice(0, 6)]);
    return { G, card };
  }

  it('a card whose two spaces are covered is dead; Jacks are never dead', () => {
    const { G, card } = deadSetup();
    expect(isDead(G, card, 0)).toBe(true);
    expect(isDead(G, 'J♦', 0)).toBe(false);
    expect(isDead(G, 'J♥', 0)).toBe(false);
  });

  it('a dead card can be swapped once per turn, then the player still plays', () => {
    const { G, card } = deadSetup();
    const r = performAction(G, 0, { type: 'swapDead', handIndex: 0 }, rng);
    expect(r).toEqual({ ok: true, type: 'swapDead', card });
    expect(G.turn).toBe(0);
    expect(G.players[0].hand.length).toBe(7);
    expect(G.discard).toContain(card);
    expect(validateAction(G, 0, { type: 'swapDead', handIndex: 0 })).toBe('dead_already_swapped');
    expect(allCards(G)).toEqual(FULL_PACK);
  });

  it('a live card cannot be swapped', () => {
    const { G } = deadSetup();
    const live = G.players[0].hand.findIndex((c) => !isDead(G, c, 0));
    expect(validateAction(G, 0, { type: 'swapDead', handIndex: live })).toBe('not_dead');
  });

  it('passing is only allowed with no legal move, after swapping a dead card', () => {
    const G = game(2, 2, rng);
    expect(validateAction(G, 0, { type: 'pass' })).toBe('has_move');
    // Fill the board so player 0's cards are all dead.
    for (let i = 0; i < 100; i++) if (!CORNERS.includes(i)) G.owner[i] = 0;
    setHand(G, 0, [LAYOUT[1], LAYOUT[2]]);
    expect(validateAction(G, 0, { type: 'pass' })).toBe('must_swap_dead');
    G.deadUsed = true;
    expect(validateAction(G, 0, { type: 'pass' })).toBeNull();
    performAction(G, 0, { type: 'pass' }, rng);
    expect(G.turn).toBe(1);
    expect(G.deadUsed).toBe(false);
    expect(G.log[0]).toEqual({ k: 'pass', player: 0 });
  });
});

describe('full board', () => {
  it('a play that covers the last open space ends the game in a draw', () => {
    const G = game(3, 3, rng);
    const last = 1, card = LAYOUT[last];
    for (let i = 0; i < 100; i++) if (!CORNERS.includes(i) && i !== last) G.owner[i] = 1 + (i % 2);
    setHand(G, 0, [card, ...G.players[0].hand.filter((c) => c !== card).slice(0, 5)]);
    const r = performAction(G, 0, { type: 'play', handIndex: 0, cell: last }, rng);
    expect(r.ok).toBe(true);
    expect(G.over).toBe(true);
    expect(G.winner).toBeNull();
    expect(G.log[0]).toEqual({ k: 'full' });
    expect(validateAction(G, 1, { type: 'pass' })).toBe('game_over');
  });

  it('a sequence made on the last open space is a win, not a draw', () => {
    const G = game(3, 3, rng);
    const row = [1, 2, 3, 4, 5], card = LAYOUT[5];
    for (let i = 0; i < 100; i++) if (!CORNERS.includes(i)) G.owner[i] = 1 + (i % 2);
    row.forEach((c) => (G.owner[c] = 0));
    G.owner[5] = null;
    setHand(G, 0, [card, ...G.players[0].hand.filter((c) => c !== card).slice(0, 5)]);
    performAction(G, 0, { type: 'play', handIndex: 0, cell: 5 }, rng);
    expect(G.winner).toBe(0);
  });
});

describe('deck', () => {
  it('when the deck runs out, all discards are reshuffled into a new deck', () => {
    const G = game(2, 2, rng);
    G.discard.push(...G.deck.splice(0, G.deck.length));
    const discarded = G.discard.length;
    draw(G, G.players[0], rng);
    expect(G.discard).toEqual([]);
    expect(G.deck.length).toBe(discarded - 1);
    expect(G.log[0]).toEqual({ k: 'shuf' });
    expect(allCards(G)).toEqual(FULL_PACK);
  });

  it('applyMove discards the played card before drawing', () => {
    const G = game(2, 2, rng);
    setHand(G, 0, ['J♦']);
    applyMove(G, 0, 0, 50, rng);
    expect(G.discard).toContain('J♦');
    expect(allCards(G)).toEqual(FULL_PACK);
  });
});

describe('public view', () => {
  it('hides the deck and every hand, keeping only counts', () => {
    const G = game(4, 2, seeded(7));
    const v = publicView(G);
    const json = JSON.stringify(v);
    expect('deck' in v || 'discard' in v).toBe(false);
    expect(v.deckCount).toBe(G.deck.length);
    v.players.forEach((p, i) => {
      expect(p.handCount).toBe(G.players[i].hand.length);
      expect('hand' in p).toBe(false);
    });
    expect(json).not.toContain('"hand":[');
    v.owner[0] = 1; // a copy, not a live reference
    expect(G.owner[0]).toBeNull();
  });
});

describe('drawing by hand (tap the deck)', () => {
  it('after a play the player must draw, and drawing ends the turn', () => {
    const G = game(2, 2, seeded(3));
    setHand(G, 0, ['J♦', ...G.players[0].hand.slice(1)]);
    const deckBefore = G.deck.length;
    expect(performAction(G, 0, { type: 'play', handIndex: 0, cell: 44 }, rng, { drawNow: false }).ok).toBe(true);
    expect(G.mustDraw).toBe('end');
    expect(G.turn).toBe(0);
    expect(G.players[0].hand.length).toBe(6);
    expect(G.deck.length).toBe(deckBefore);
    expect(validateAction(G, 0, { type: 'play', handIndex: 0, cell: 45 })).toBe('must_draw');
    expect(validateAction(G, 0, { type: 'pass' })).toBe('must_draw');
    expect(validateAction(G, 1, { type: 'draw' })).toBe('not_your_turn');
    expect(canPass(G, G.players[0].hand, 0)).toBe(false);
    expect(nextBotAction(G, 0, 1, rng)).toEqual({ type: 'draw' });
    const r = performAction(G, 0, { type: 'draw' }, rng);
    expect(r.ok && r.type === 'draw' && r.card).toBe(G.players[0].hand[6]);
    expect(G.players[0].hand.length).toBe(7);
    expect(G.mustDraw).toBeNull();
    expect(G.turn).toBe(1);
    expect(allCards(G)).toEqual(FULL_PACK);
  });

  it('after a dead-card swap the player draws, then still plays', () => {
    const G = game(2, 2, seeded(4));
    const card = LAYOUT[1];
    own(G, cellsOf(card), 1);
    setHand(G, 0, [card, 'J♦']);
    performAction(G, 0, { type: 'swapDead', handIndex: 0 }, rng, { drawNow: false });
    expect(G.mustDraw).toBe('play');
    expect(G.players[0].hand).toEqual(['J♦']);
    expect(validateAction(G, 0, { type: 'play', handIndex: 0, cell: 44 })).toBe('must_draw');
    performAction(G, 0, { type: 'draw' }, rng);
    expect(G.turn).toBe(0);
    expect(G.players[0].hand.length).toBe(2);
    expect(G.deadUsed).toBe(true);
    expect(performAction(G, 0, { type: 'play', handIndex: 0, cell: 44 }, rng).ok).toBe(true);
    expect(allCards(G)).toEqual(FULL_PACK);
  });

  it('there is nothing to draw unless a draw is pending', () => {
    const G = game(2, 2, rng);
    expect(validateAction(G, 0, { type: 'draw' })).toBe('nothing_to_draw');
  });

  it('a winning play ends the game without waiting for a draw', () => {
    const G = game(3, 3, rng);
    own(G, [11, 12, 13, 14], 0);
    setHand(G, 0, ['J♣']);
    performAction(G, 0, { type: 'play', handIndex: 0, cell: 15 }, rng, { drawNow: false });
    expect(G.over).toBe(true);
    expect(G.mustDraw).toBeNull();
  });

  it('the public view shows the discard pile but not the deck', () => {
    const G = game(2, 2, rng);
    setHand(G, 0, ['J♦', 'J♣']);
    G.discard = ['2♠', '3♠', '4♠', '5♠', '6♠', '7♠'];
    const v = publicView(G);
    expect(v.discardCount).toBe(6);
    expect(v.discardTop).toEqual(['3♠', '4♠', '5♠', '6♠', '7♠']);
  });
});
