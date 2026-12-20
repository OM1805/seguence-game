/**
 * The online game on screen. The server holds the game; this controller sends
 * intents, then animates each update the server broadcasts, one at a time.
 */
import { addWin, prefs } from './store.js';
import { $, wait } from './dom.js';
import { banner, burst, fireworks, flyBack, flyCard, sparkleCells } from './fx.js';
import { t } from './i18n.js';
import { request } from './net.js';
import { TEAMHEX, type Controller } from './session.js';
import { sfx } from './sound.js';
import { startClock, stopClock } from './clock.js';
import { chatSeen, mountChat, reactsHTML, unmountChat } from './chat.js';
import { boardCell, buildBoard, landDiscard, nav, openWin, redrawLines, setController, setWinOpen, showGame, toast, ui, update } from './view.js';
import type { AckResult, Card, GameUpdate, PublicState } from '@sequence/shared';

export interface OnlineHooks {
  isHost(): boolean;
  backToRoom(): void;
  leave(): void;
}

const errText = (r: AckResult): string => (r.ok ? '' : (t('err')[r.error] ?? t('err').generic));

export class OnlineGame implements Controller {
  view: PublicState;
  cpu: boolean[];
  offline: boolean[];
  private seat: number | null;
  private hand: Card[];
  private busy = false;
  private disposed = false;
  private queue: Promise<void> = Promise.resolve();
  /** Where the card the person just played came from, for the fly animation. */
  private from: DOMRect | null = null;
  private scoredVersion = -1;
  readonly online: NonNullable<Controller['online']>;

  constructor(first: GameUpdate, private hooks: OnlineHooks) {
    this.view = first.state;
    this.cpu = first.cpu;
    this.offline = first.offline;
    this.seat = first.seat;
    this.hand = first.hand ?? [];
    this.online = {
      again: hooks.isHost() ? () => void this.send(request('host:rematch')) : null,
      backToRoom: () => hooks.backToRoom(),
      leave: () => hooks.leave(),
    };
    this.applyClock(first);
  }

  /** Shows the game (again) on screen. */
  start(): void {
    setController(this);
    showGame();
    this.showChat(true);
    buildBoard();
    redrawLines(false);
    update();
    if (this.view.over) {
      setWinOpen(true);
      openWin();
    }
  }

  dispose(): void {
    this.disposed = true;
    stopClock();
    this.showChat(false);
  }

  /** Chat in the side panel and drawer, plus the chat and reaction buttons, only for online games. */
  private showChat(on: boolean): void {
    for (const id of ['sideChat', 'drawerChat']) {
      if (on) mountChat($(id));
      else unmountChat($(id));
    }
    $('chatBtn').hidden = !on;
    $('reactBtn').hidden = !on;
    $('reactBar').innerHTML = on ? reactsHTML() : '';
    $('reactBar').hidden = true;
    nav.drawerOpened = on ? chatSeen : () => {};
  }

  get gameId(): number {
    return this.view.version;
  }

  visibleSeat(): number {
    return this.seat ?? -1;
  }

  visibleHand(): readonly Card[] {
    return this.hand;
  }

  canAct(): boolean {
    return !this.view.over && this.seat !== null && this.view.turn === this.seat && !this.busy;
  }

  /** Queues a server update so animations play in order. */
  push(g: GameUpdate): void {
    this.queue = this.queue.then(() => this.handle(g)).catch(() => undefined);
  }

  private async send(p: Promise<AckResult>): Promise<void> {
    this.busy = true;
    update();
    const r = await p;
    if (!r.ok && !this.disposed) {
      this.busy = false;
      toast(errText(r));
      update();
    }
  }

  play(hi: number, cell: number, from: DOMRect | null): void {
    this.from = from;
    void this.send(request('game:play', { handIndex: hi, cell }));
  }

  swapDead(hi: number): void {
    void this.send(request('game:swapDead', { handIndex: hi }));
  }

  draw(): void {
    void this.send(request('game:draw'));
  }

  pass(): void {
    void this.send(request('game:pass'));
  }

  private applyClock(g: GameUpdate): void {
    if (g.clock && !g.state.over) startClock(g.clock.phase, g.clock.msLeft, g.clock.totalMs, undefined, g.clock.seat === g.seat);
    else stopClock();
  }

  private set(g: GameUpdate): void {
    this.view = g.state;
    this.cpu = g.cpu;
    this.offline = g.offline;
    this.seat = g.seat;
    this.hand = g.hand ?? [];
  }

  private async handle(g: GameUpdate): Promise<void> {
    if (this.disposed) return;
    const prev = this.view, e = g.event, mine = e?.seat === g.seat && g.seat !== null;
    if (g.state.version < prev.version) {
      // A rematch: a new game in the same room.
      this.set(g);
      this.busy = false;
      this.applyClock(g);
      this.start();
      return;
    }
    if (!e || g.state.version === prev.version) {
      this.set(g);
      this.applyClock(g);
      update();
      return;
    }
    stopClock();
    if (e.type === 'play') {
      const fly = mine && this.from ? this.from : $('turnPill').getBoundingClientRect();
      this.from = null;
      sfx(e.card.startsWith('J') ? 'whoosh' : 'card');
      await flyCard(e.card, fly, boardCell(e.cell));
      if (this.disposed) return;
      (boardCell(e.cell) as HTMLElement).dataset.fresh = '1';
      this.set(g);
      landDiscard();
      sfx(e.removed !== null ? 'remove' : 'chip');
      if (e.removed !== null) {
        const b = boardCell(e.cell)!.getBoundingClientRect();
        burst(b.left + b.width / 2, b.top + b.height / 2, 16, ['#ffffffaa', TEAMHEX[e.removed]], 2.4, 30, 0.02);
      }
      update();
      if (e.made.length) {
        redrawLines(true);
        await wait(250);
        sfx('seq');
        banner(t('sequence'));
        e.made.forEach((w) => sparkleCells(w));
        await wait(1300);
        if (this.disposed) return;
      }
    } else if (e.type === 'draw') {
      if (mine) {
        sfx('card');
        const pile = $('drawPile').getBoundingClientRect(), fan = $('fan').getBoundingClientRect();
        await flyBack(pile, { left: fan.left + fan.width / 2 - 30, top: fan.top + fan.height / 2 - 40, width: 60, height: 85 });
        if (this.disposed) return;
        this.set(g);
        ui.newCard = this.hand.length - 1;
      } else this.set(g);
      update();
    } else {
      if (e.type === 'swapDead') {
        landDiscard();
        sfx('dead');
      }
      this.set(g);
      update();
    }
    this.busy = false;
    if (g.state.over) return this.endGame();
    const turnChanged = g.state.turn !== prev.turn;
    if (turnChanged && g.state.turn === g.seat) {
      sfx('turn');
      banner(t('turnOf')(g.state.players[g.state.turn].name), true);
    }
    update();
    this.applyClock(g);
  }

  private endGame(): void {
    stopClock();
    const v = this.view, w = v.winner;
    if (this.scoredVersion !== v.version) {
      this.scoredVersion = v.version;
      v.players.filter((p) => p.team === w).forEach((p) => addWin(p.name));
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

  /** The host changed: only the host may start a rematch. */
  refreshHost(): void {
    this.online.again = this.hooks.isHost() ? () => void this.send(request('host:rematch')) : null;
  }
}
