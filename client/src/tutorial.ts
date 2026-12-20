/**
 * Guided practice game for new players. Each step sets up the board and hand,
 * shows a coach message, and waits for the one action it teaches. Moves go
 * through the shared engine, so the tutorial follows the real rules.
 */
import { CORNERS, createGame, performAction, publicView, type Card, type GameState, type PublicState } from '@sequence/shared';
import { $, esc, wait } from './dom.js';
import { banner, fireworks, flyBack, flyCard, sparkleCells } from './fx.js';
import { t } from './i18n.js';
import { IC } from './icons.js';
import { TEAMHEX, type Controller } from './session.js';
import { sfx } from './sound.js';
import { prefs, store } from './store.js';
import { boardCell, buildBoard, landDiscard, layout, nav, openSheet, redrawLines, setController, showGame, ui, update } from './view.js';

const BLUE = 0, GREEN = 1;
const rng = Math.random;

interface Step {
  /** Sets up the board and your hand for this step. */
  setup(G: GameState): void;
  /** Card the player must use, or null for a "read and tap Next" step. */
  card: Card | null;
  /** Cells to point at; for action steps also the only cells allowed. */
  cells?: number[];
  action?: 'play' | 'swapDead';
}

const own = (G: GameState, cells: number[], team: number | null) => cells.forEach((c) => (G.owner[c] = team));

const STEPS: Step[] = [
  {
    // Play a normal card on either of its two spaces (7♥ is at cells 46 and 51).
    setup: (G) => setHand(G, ['7♥', 'K♣', '4♠', '9♦', '5♥']),
    card: '7♥',
    action: 'play',
  },
  {
    setup: (G) => setHand(G, ['K♣', '4♠', '9♦', '5♥', 'Q♠']),
    card: null,
    cells: [...CORNERS],
  },
  {
    setup: (G) => setHand(G, ['K♣', 'J♦', '4♠', '9♦', '5♥']),
    card: 'J♦',
    action: 'play',
  },
  {
    // Green threatens Q♥ 10♥ 9♥ 8♥ in row 3.
    setup: (G) => {
      own(G, [33, 34, 35, 36], GREEN);
      setHand(G, ['K♣', '4♠', 'J♠', '9♦', '5♥']);
    },
    card: 'J♠',
    action: 'play',
  },
  {
    // 2♣ sits at 63 (inside your finished sequence) and 85 (green): it is dead. The swap draws the 6♠.
    setup: (G) => {
      own(G, [85], GREEN);
      setHand(G, ['K♣', '2♣', '4♠', '9♦', '5♥']);
      G.deck.push('6♠');
    },
    card: '2♣',
    action: 'swapDead',
  },
  {
    // Three blue chips next to the bottom-left corner coin; the 6♠ at 94 completes the line.
    setup: (G) => {
      own(G, [91, 92, 93], BLUE);
      own(G, [94], null);
      if (!G.players[0].hand.includes('6♠')) setHand(G, ['K♣', '6♠', '4♠', '9♦', '5♥']);
    },
    card: '6♠',
    cells: [94],
    action: 'play',
  },
];

function setHand(G: GameState, cards: Card[]): void {
  G.players[0].hand = [...cards];
}

/** The starting board: one finished blue sequence (8♥ 8♦ 2♣ 3♣ 4♣ in row 6) and a few green chips. */
function baseGame(): GameState {
  const G = createGame({ players: [{ name: t('you') }, { name: t('computer') }], teams: 2 }, rng);
  own(G, [61, 62, 63, 64, 65], BLUE);
  G.teams[BLUE].seqs.push([61, 62, 63, 64, 65]);
  [61, 62, 63, 64, 65].forEach((c) => (G.locked[c] = true));
  own(G, [22, 27, 48, 74, 77], GREEN);
  G.log = [];
  return G;
}

export class TutorialGame implements Controller {
  view: PublicState;
  readonly cpu = [false, true];
  private G: GameState;
  private step = 0;
  private busy = false;
  private disposed = false;

  constructor() {
    this.G = baseGame();
    this.view = publicView(this.G);
  }

  start(): void {
    store.set('tutSeen', true);
    setController(this);
    showGame();
    buildBoard();
    redrawLines(false);
    this.goTo(0);
  }

  dispose(): void {
    this.disposed = true;
    const coach = $('coach');
    coach.hidden = true;
    coach.innerHTML = '';
    layout();
  }

  /** Rebuilds the board for step `n` by replaying the setups of every step before it. */
  private goTo(n: number): void {
    if (n < this.step || n === 0) {
      this.G = baseGame();
      for (let k = 0; k < n; k++) STEPS[k].setup(this.G);
      buildBoard();
      redrawLines(false);
    }
    this.step = n;
    STEPS[n].setup(this.G);
    this.G.turn = 0;
    this.G.deadUsed = false;
    this.G.mustDraw = null;
    this.busy = false;
    ui.sel = ui.hover = null;
    ui.newCard = -1;
    this.sync();
    this.renderCoach();
    update();
    layout();
  }

  private sync(): void {
    this.view = publicView(this.G);
  }

  private get current(): Step {
    return STEPS[this.step];
  }

  private renderCoach(): void {
    const c = $('coach'), n = STEPS.length, s = this.current;
    c.hidden = false;
    c.innerHTML = `<div class="ctop"><b>${esc(t('tutorial'))}</b><span>${esc(t('tutStep')(this.step + 1, n))}</span>
      <span class="dots" aria-hidden="true">${STEPS.map((_, i) => `<i class="${i <= this.step ? 'on' : ''}"></i>`).join('')}</span></div>
      <p aria-live="polite">${esc(t('tutSteps')[this.step])}</p>
      <div class="cacts">
        ${this.step > 0 ? `<button class="btn" data-tut="back">${esc(t('tutBack'))}</button>` : ''}
        <button class="btn" data-tut="skip">${esc(t('tutSkip'))}</button>
        ${s.action ? '' : `<button class="btn gold" data-tut="next">${esc(t('tutNext'))}</button>`}
      </div>`;
    c.onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tut]');
      if (!b || this.busy) return;
      sfx('tap');
      if (b.dataset.tut === 'back') this.goTo(this.step - 1);
      else if (b.dataset.tut === 'next') this.goTo(this.step + 1);
      else nav.home();
    };
  }

  visibleSeat(): number {
    return 0;
  }

  visibleHand(): readonly Card[] {
    return this.G.players[0].hand;
  }

  canAct(): boolean {
    return !this.busy && !this.G.over && !!this.current.action && this.G.turn === 0;
  }

  hint(): { card: number | null; cells: number[] | null } {
    const s = this.current, i = s.card ? this.G.players[0].hand.indexOf(s.card) : -1;
    return { card: i >= 0 ? i : null, cells: s.cells ?? null };
  }

  play(hi: number, cell: number, from: DOMRect | null): void {
    const s = this.current;
    if (s.action !== 'play' || this.G.players[0].hand[hi] !== s.card || (s.cells && !s.cells.includes(cell))) {
      banner(t('tutWrong'), true);
      return;
    }
    void this.performMove(hi, cell, from);
  }

  swapDead(hi: number): void {
    if (this.current.action !== 'swapDead' || this.G.players[0].hand[hi] !== this.current.card) return;
    if (!performAction(this.G, 0, { type: 'swapDead', handIndex: hi }, rng, { drawNow: false }).ok) return;
    this.sync();
    landDiscard();
    sfx('dead');
    update();
  }

  /** Taking the card from the draw pile finishes a step. */
  draw(): void {
    void this.drawCard();
  }

  private async drawCard(): Promise<void> {
    if (!this.G.mustDraw || !this.canAct()) return;
    this.busy = true;
    sfx('card');
    const pile = $('drawPile').getBoundingClientRect(), fan = $('fan').getBoundingClientRect();
    await flyBack(pile, { left: fan.left + fan.width / 2 - 30, top: fan.top + fan.height / 2 - 40, width: 60, height: 85 });
    if (this.disposed) return;
    performAction(this.G, 0, { type: 'draw' }, rng);
    this.G.turn = 0; // the practice opponent never moves
    this.sync();
    ui.newCard = this.G.players[0].hand.length - 1;
    update();
    await this.advance();
  }

  pass(): void {
    /* never needed in the tutorial */
  }

  private async performMove(hi: number, cell: number, from: DOMRect | null): Promise<void> {
    const card = this.G.players[0].hand[hi];
    this.busy = true;
    update();
    sfx(card.startsWith('J') ? 'whoosh' : 'card');
    await flyCard(card, from, boardCell(cell));
    if (this.disposed) return;
    (boardCell(cell) as HTMLElement).dataset.fresh = '1';
    const r = performAction(this.G, 0, { type: 'play', handIndex: hi, cell }, rng, { drawNow: false });
    if (!r.ok || r.type !== 'play') {
      this.busy = false;
      update();
      return;
    }
    this.sync();
    landDiscard();
    sfx(r.move.removed !== null ? 'remove' : 'chip');
    update();
    if (r.move.made.length) {
      redrawLines(true);
      await wait(250);
      if (this.disposed) return;
      sfx('seq');
      banner(t('sequence'));
      r.move.made.forEach((w) => sparkleCells(w));
      await wait(1300);
      if (this.disposed) return;
    }
    if (this.G.over) {
      this.finish();
      return;
    }
    // Now the player taps the draw pile (see drawCard).
    this.busy = false;
    update();
  }

  private async advance(): Promise<void> {
    this.busy = true;
    await wait(700);
    if (this.disposed) return;
    this.goTo(this.step + 1);
  }

  private finish(): void {
    sfx('win');
    fireworks(TEAMHEX[BLUE]);
    $('coach').hidden = true;
    layout();
    setTimeout(() => {
      if (this.disposed) return;
      openSheet(
        `<div class="win"><div class="trophy">${IC.trophy}</div>
        <div class="big">${esc(t('tutDone'))}</div><p class="note">${esc(t('seqOf')(2))}</p>
        <div class="acts"><button class="btn gold" data-act="quickplay">${esc(t('tutPlayCpu'))}</button>
        <button class="btn" data-act="lobby">${esc(t('tutLobby'))}</button></div></div>`,
        t('tutDone'),
      );
    }, prefs.motion ? 700 : 0);
  }
}

/** Offers the tutorial once to first-time visitors. */
export function offerTutorialOnce(): void {
  if (store.get('tutSeen', false)) return;
  store.set('tutSeen', true);
  openSheet(
    `<h2>${esc(t('tutorial'))}</h2><p>${esc(t('tutWelcome'))}</p>
    <div class="acts" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
      <button class="btn gold" data-act="tutorial">${esc(t('tutorial'))}</button>
      <button class="btn" data-act="close">${esc(t('tutNotNow'))}</button></div>`,
    t('tutorial'),
  );
}
