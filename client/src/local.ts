/**
 * Single-device game (vs computer and pass-and-play), ported from the
 * prototype's turn flow. Runs the shared engine in the browser.
 */
import {
  createGame,
  nextBotAction,
  noteTimeout,
  performAction,
  PLAY_SECONDS,
  DRAW_SECONDS,
  publicView,
  type BotLevel,
  type Card,
  type GameState,
  type PublicState,
} from '@sequence/shared';
import { clockLeftMs, clockPhase, startClock, stopClock } from './clock.js';
import { $, wait } from './dom.js';
import { banner, burst, fireworks, flyBack, flyCard, sparkleCells } from './fx.js';
import { t } from './i18n.js';
import { TEAMHEX, type Controller } from './session.js';
import { sfx } from './sound.js';
import { addWin, prefs, store } from './store.js';
import { boardCell, buildBoard, dealIn, landDiscard, openWin, redrawLines, setController, setWinOpen, showGame, ui, update } from './view.js';

export interface LocalSetup {
  count: number;
  teams: number;
  /** 12 entries; the first `count` are used. */
  players: { name: string; cpu: boolean }[];
}

interface Saved {
  G: GameState;
  cpu: boolean[];
  scored: boolean;
}

const SAVE_KEY = 'game';
const rng = Math.random;
const PLAY_MS = PLAY_SECONDS * 1000, DRAW_MS = DRAW_SECONDS * 1000;

export class LocalGame implements Controller {
  view: PublicState;
  private revealed = false;
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  /** Play time kept while a dead-card draw pauses the play clock. */
  private playLeft = PLAY_MS;

  constructor(private G: GameState, readonly cpu: boolean[], private scored = false) {
    this.view = publicView(G);
  }

  static create(names: string[], cpu: boolean[], teams: number): LocalGame {
    return new LocalGame(createGame({ players: names.map((name) => ({ name })), teams }, rng), cpu);
  }

  /** Resumes a game saved in this browser, if any. */
  static resume(): LocalGame | null {
    const s = store.get<Saved | null>(SAVE_KEY, null);
    if (!s?.G?.players || !Array.isArray(s.cpu) || s.cpu.length !== s.G.players.length || typeof s.G.version !== 'number') return null;
    s.G.mustDraw ??= null; // saves from before drawing became a tap
    return new LocalGame(s.G, s.cpu, s.scored);
  }

  static hasSave(): boolean {
    return LocalGame.resume() !== null;
  }

  static clearSave(): void {
    store.set(SAVE_KEY, null);
  }

  /** Shows this game on screen and starts the current turn. */
  start(): void {
    setController(this);
    showGame();
    buildBoard();
    redrawLines(false);
    if (this.G.over) {
      update();
      setWinOpen(true);
      openWin();
    } else this.startTurn();
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    stopClock();
  }

  private humans(): number {
    return this.cpu.filter((c) => !c).length;
  }

  visibleSeat(): number {
    if (this.humans() === 1) return this.cpu.indexOf(false);
    if (!this.cpu[this.G.turn] && this.revealed) return this.G.turn;
    return -1;
  }

  visibleHand(): readonly Card[] {
    const o = this.visibleSeat();
    return o >= 0 ? this.G.players[o].hand : [];
  }

  canAct(): boolean {
    return !this.G.over && !this.cpu[this.G.turn] && this.visibleSeat() === this.G.turn && !this.busy;
  }

  private sync(): void {
    this.view = publicView(this.G);
    store.set(SAVE_KEY, { G: this.G, cpu: this.cpu, scored: this.scored } satisfies Saved);
  }

  private startTurn(): void {
    if (this.disposed) return;
    ui.sel = ui.hover = null;
    this.busy = false;
    const p = this.G.players[this.G.turn], isCpu = this.cpu[this.G.turn];
    this.revealed = this.humans() <= 1;
    update();
    const pill = $('turnPill');
    pill.classList.remove('pulse');
    void pill.offsetWidth;
    pill.classList.add('pulse');
    if (!isCpu && this.humans() > 1) this.showCurtain(p.name);
    else {
      if (this.G.players.length > 1) banner(t('turnOf')(p.name), true);
      if (!isCpu) sfx('turn');
    }
    if (isCpu) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.cpuTurn(), this.G.players.length > 6 ? 650 : 950);
    }
    if (!isCpu && this.revealed) this.startClock(this.G.mustDraw ? 'draw' : 'play');
    else stopClock();
  }

  /* ---------- turn timer: 15 s to play a card, then 5 s to draw ---------- */

  private startClock(phase: 'play' | 'draw', ms = phase === 'play' ? PLAY_MS : DRAW_MS): void {
    if (!prefs.timer || this.G.over || this.cpu[this.G.turn]) return stopClock();
    startClock(phase, ms, phase === 'play' ? PLAY_MS : DRAW_MS, () => this.timeUp(phase));
  }

  /** The menu switched the timer on or off. */
  timerPref(): void {
    if (!prefs.timer) stopClock();
    else if (this.canAct() && !clockPhase()) this.startClock(this.G.mustDraw ? 'draw' : 'play');
  }

  /** Time ran out: draw for them, or play a move at normal computer level. No card is lost. */
  private timeUp(phase: 'play' | 'draw'): void {
    if (this.disposed || this.G.over || this.cpu[this.G.turn]) return;
    if (this.busy) return void setTimeout(() => this.timeUp(phase), 100);
    if (phase === 'draw') {
      if (this.G.mustDraw) this.draw();
      return;
    }
    if (this.G.mustDraw) return;
    const pi = this.G.turn;
    ui.sel = ui.hover = null;
    noteTimeout(this.G, pi);
    let a = nextBotAction(this.G, pi, 1, rng);
    if (a.type === 'swapDead') {
      performAction(this.G, pi, a, rng);
      landDiscard();
      sfx('dead');
      a = nextBotAction(this.G, pi, 1, rng);
    }
    this.sync();
    if (a.type === 'play') {
      const src = $('fan').querySelector(`.hc[data-h="${a.handIndex}"]`);
      void this.performMove(pi, a.handIndex, a.cell, (src ?? $('turnPill')).getBoundingClientRect(), true);
    } else this.pass();
  }

  private showCurtain(name: string): void {
    const c = $('curtain'), btn = $('revealBtn');
    $('curName').textContent = name;
    btn.textContent = t('show')(name);
    c.hidden = false;
    c.classList.remove('up');
    btn.onclick = () => {
      this.revealed = true;
      sfx('card');
      c.classList.add('up');
      setTimeout(() => (c.hidden = true), prefs.motion ? 600 : 0);
      ui.newCard = -1;
      update();
      dealIn();
      this.startClock(this.G.mustDraw ? 'draw' : 'play');
    };
    setTimeout(() => btn.focus(), 50);
  }

  play(hi: number, cell: number, from: DOMRect | null): void {
    void this.performMove(this.G.turn, hi, cell, from);
  }

  /** A person swaps a dead card; they then tap the draw pile for its replacement. */
  swapDead(hi: number): void {
    if (!performAction(this.G, this.G.turn, { type: 'swapDead', handIndex: hi }, rng, { drawNow: false }).ok) return;
    this.playLeft = clockPhase() === 'play' ? clockLeftMs() : PLAY_MS;
    this.startClock('draw');
    this.sync();
    landDiscard();
    sfx('dead');
    update();
    $('drawPile').focus({ preventScroll: true });
  }

  /** A person takes their card from the draw pile. After a play this ends their turn. */
  draw(): void {
    void this.drawCard();
  }

  private async drawCard(): Promise<void> {
    if (!this.G.mustDraw || !this.canAct()) return;
    const pi = this.G.turn, then = this.G.mustDraw;
    stopClock();
    this.busy = true;
    sfx('card');
    const pile = $('drawPile').getBoundingClientRect(), fan = $('fan').getBoundingClientRect();
    await flyBack(pile, { left: fan.left + fan.width / 2 - 30, top: fan.top + fan.height / 2 - 40, width: 60, height: 85 });
    if (this.disposed) return;
    if (!performAction(this.G, pi, { type: 'draw' }, rng).ok) {
      this.busy = false;
      update();
      return;
    }
    this.sync();
    ui.newCard = this.G.players[pi].hand.length - 1;
    this.busy = false;
    update();
    if (then === 'play') this.startClock('play', Math.max(DRAW_MS, this.playLeft));
    if (then === 'end') {
      this.busy = true;
      await wait(320);
      if (this.disposed) return;
      this.startTurn();
    }
  }

  pass(): void {
    stopClock();
    if (!performAction(this.G, this.G.turn, { type: 'pass' }, rng).ok) return;
    this.sync();
    this.startTurn();
  }

  /** `auto`: played for a person whose time ran out, so the card is drawn at once too. */
  private async performMove(pi: number, hi: number, cell: number, from: DOMRect | null, auto = false): Promise<void> {
    const card = this.G.players[pi].hand[hi], human = !this.cpu[pi] && !auto;
    if (!this.cpu[pi]) stopClock();
    this.busy = true;
    update();
    sfx(card.startsWith('J') ? 'whoosh' : 'card');
    await flyCard(card, from, boardCell(cell));
    if (this.disposed) return;
    const cellEl = boardCell(cell) as HTMLElement;
    cellEl.dataset.fresh = '1';
    const r = performAction(this.G, pi, { type: 'play', handIndex: hi, cell }, rng, { drawNow: !human });
    if (!r.ok || r.type !== 'play') {
      this.busy = false;
      update();
      return;
    }
    this.sync();
    landDiscard();
    const res = r.move;
    sfx(res.removed !== null ? 'remove' : 'chip');
    if (res.removed !== null) {
      const b = cellEl.getBoundingClientRect();
      burst(b.left + b.width / 2, b.top + b.height / 2, 16, ['#ffffffaa', TEAMHEX[res.removed]], 2.4, 30, 0.02);
    }
    update();
    if (res.made.length) {
      redrawLines(true);
      await wait(250);
      if (this.disposed) return;
      sfx('seq');
      banner(t('sequence'));
      res.made.forEach((w) => sparkleCells(w));
      await wait(1300);
      if (this.disposed) return;
    }
    if (this.G.over) {
      this.endGame();
      return;
    }
    if (human) {
      // The person now taps the draw pile, which ends their turn.
      this.busy = false;
      update();
      this.startClock('draw');
      $('drawPile').focus({ preventScroll: true });
      return;
    }
    // Computers (and timed-out people) draw at once: show a card leaving the pile.
    await flyBack($('drawPile').getBoundingClientRect(), $('turnPill').getBoundingClientRect());
    if (this.disposed) return;
    update();
    await wait(200);
    if (this.disposed) return;
    this.startTurn();
  }

  private cpuTurn(): void {
    if (this.disposed || this.G.over) return;
    const pi = this.G.turn, lvl = prefs.level as BotLevel;
    let a = nextBotAction(this.G, pi, lvl, rng);
    if (a.type === 'draw') {
      // A computer that took over a seat with a pending draw.
      performAction(this.G, pi, a, rng);
      this.sync();
      this.startTurn();
      return;
    }
    if (a.type === 'swapDead') {
      performAction(this.G, pi, a, rng);
      this.sync();
      sfx('dead');
      a = nextBotAction(this.G, pi, lvl, rng);
    }
    if (a.type === 'play') void this.performMove(pi, a.handIndex, a.cell, $('turnPill').getBoundingClientRect());
    else if (a.type === 'pass') this.pass();
  }

  private endGame(): void {
    stopClock();
    this.busy = false;
    const w = this.G.winner;
    if (!this.scored) {
      this.scored = true;
      this.G.players.filter((p) => p.team === w).forEach((p) => addWin(p.name));
      this.sync();
    }
    update();
    sfx('win');
    if (w !== null) fireworks(TEAMHEX[w]);
    setTimeout(() => {
      if (this.disposed) return;
      setWinOpen(true);
      openWin();
    }, prefs.motion ? 700 : 0);
  }
}
