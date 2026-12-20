/**
 * What the game screen needs from whoever runs the game. The single-device
 * game implements it now; the online game will implement it with server state.
 */
import { LAYOUT, type Card, type LogEntry, type PublicState } from '@sequence/shared';
import { t } from './i18n.js';

export const TEAMHEX = ['#2d6cdf', '#17a05d', '#e23b4b'];

export interface Controller {
  /** Latest state everyone may see. */
  readonly view: PublicState;
  /** Computer-controlled seats. */
  readonly cpu: readonly boolean[];
  /** Seat whose hand is shown on this screen, or -1. */
  visibleSeat(): number;
  visibleHand(): readonly Card[];
  /** True when the person at this screen may act now. */
  canAct(): boolean;
  play(handIndex: number, cell: number, from: DOMRect | null): void;
  swapDead(handIndex: number): void;
  pass(): void;
  /** Take the pending card from the draw pile. */
  draw(): void;
  dispose(): void;
  /** Online games: what the win sheet and menu buttons do instead of the single-device defaults. */
  online?: {
    /** "Play again": null hides it (only the host can start a rematch). */
    again: (() => void) | null;
    backToRoom: () => void;
    leave: () => void;
  };
  /** Online: seats whose player has dropped (the computer plays for them meanwhile). */
  offline?: readonly boolean[];
  /** The turn-timer setting changed in the menu. */
  timerPref?(): void;
  /** Tutorial guidance: the only card that may be played, and the cells to point at (and the only ones allowed). */
  hint?(): { card: number | null; cells: number[] | null };
}

export const teamed = (v: PublicState): boolean => v.players.length > 3;

export const teamName = (v: PublicState, ti: number): string =>
  teamed(v) ? t('team')(t('color')[ti]) : (v.players.find((p) => p.team === ti)?.name ?? '');

/** One log line in the current language. */
export function logText(v: PublicState, e: LogEntry): string {
  const L = t('lg'), name = (i: number) => v.players[i]?.name ?? '?';
  switch (e.k) {
    case 'newg': return L.newg(e.players, e.teams, e.hand);
    case 'play': return L.play(name(e.player), e.card);
    case 'wildp': return L.wildp(name(e.player), e.card, LAYOUT[e.cell]);
    case 'rem': return L.rem(name(e.player), e.card, t('color')[e.removedTeam].toLowerCase());
    case 'dead': return L.dead(name(e.player), e.card);
    case 'pass': return L.pass(name(e.player));
    case 'timeout': return L.timeout(name(e.player));
    case 'shuf': return L.shuf;
    case 'seq': return L.seq(teamName(v, e.team), e.count, e.need);
    case 'win': return L.win(teamName(v, e.team));
    case 'full': return L.full;
  }
}
