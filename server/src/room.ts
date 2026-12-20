/**
 * One game room: lobby seats, members, and the authoritative game state.
 * Knows nothing about sockets; it reports changes through `onChange`.
 */
import {
  DRAW_SECONDS,
  PLAY_SECONDS,
  createGame,
  nextBotAction,
  noteTimeout,
  performAction,
  publicView,
  type Action,
  CHAT_HISTORY,
  WATCHERS_MAX,
  CHAT_MAX,
  type ChatMessage,
  type ErrorCode,
  type GameEvent,
  type GameState,
  type GameUpdate,
  type RoomInfo,
  type RoomSettings,
  type RoomStatus,
  type Rng,
  type SeatInfo,
  type TurnClock,
} from '@sequence/shared';

type Seat = { kind: 'empty' } | { kind: 'bot' } | { kind: 'human'; playerId: string };

export interface Member {
  id: string;
  name: string;
  seat: number | null;
  spectator: boolean;
}

export interface RoomOptions {
  rng: Rng;
  /** Delay before each computer move, in ms. */
  botDelay: number;
  /** Turn timer lengths in ms; default 15 s to play and 5 s to draw. */
  playMs?: number;
  drawMs?: number;
  /** After this long offline a player is shown as away and the host may replace them. Default 90 s. */
  awayMs?: number;
  /** A dropped player's turn waits at least this long after they drop, so a quick reload loses nothing. Default 5 s. */
  graceMs?: number;
  isConnected: (playerId: string) => boolean;
  /** Called after any change; `event` is set for game moves. */
  onChange: (room: Room, event?: GameEvent) => void;
}

export class Room {
  status: RoomStatus = 'waiting';
  hostId: string;
  readonly members = new Map<string, Member>();
  game: GameState | null = null;
  /** Last time anything happened, for idle expiry. */
  lastActive = Date.now();
  /** When the last member left or disconnected; null while someone is here. */
  emptySince: number | null = null;
  private seats: Seat[];
  private kicked = new Set<string>();
  private muted = new Set<string>();
  /** Recent chat, kept in memory only until the room closes. */
  readonly chatLog: ChatMessage[] = [];
  private chatId = 0;
  private botTimer: ReturnType<typeof setTimeout> | undefined;
  /** The running turn clock for a person's turn, when the timer is on. */
  private clock: { seat: number; phase: 'play' | 'draw'; endsAt: number; totalMs: number } | null = null;
  /** Play time kept while a dead-card draw pauses the play clock. */
  private playLeft: number | null = null;
  private clockTimer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  /** When each member lost their last connection. */
  private offlineSince = new Map<string, number>();
  private awayTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(readonly code: string, readonly settings: RoomSettings, host: { id: string; name: string }, private opts: RoomOptions) {
    this.seats = Array.from({ length: settings.count }, () => ({ kind: 'empty' }));
    this.hostId = host.id;
    this.members.set(host.id, { id: host.id, name: host.name, seat: null, spectator: false });
    this.seats[0] = { kind: 'human', playerId: host.id };
    this.members.get(host.id)!.seat = 0;
  }

  private touch(): void {
    this.lastActive = Date.now();
  }

  private changed(event?: GameEvent): void {
    this.touch();
    if (!this.closed) this.opts.onChange(this, event);
  }

  get capacity(): number {
    return this.seats.length;
  }

  get filledSeats(): number {
    return this.seats.filter((s) => s.kind !== 'empty').length;
  }

  hostName(): string {
    return this.members.get(this.hostId)?.name ?? '';
  }

  private nameTaken(name: string, except?: string): boolean {
    const n = name.toLocaleLowerCase();
    return [...this.members.values()].some((m) => m.id !== except && m.name.toLocaleLowerCase() === n);
  }

  /* ---------------- membership ---------------- */

  join(id: string, name: string, spectator: boolean): ErrorCode | null {
    if (this.kicked.has(id)) return 'kicked';
    const existing = this.members.get(id);
    if (existing) {
      this.changed();
      return null;
    }
    if (this.nameTaken(name)) return 'name_taken';
    if (spectator) {
      if (!this.settings.isPublic) return 'spectators_closed';
      if ([...this.members.values()].filter((m) => m.spectator).length >= WATCHERS_MAX) return 'room_full';
      this.members.set(id, { id, name, seat: null, spectator: true });
      this.changed();
      return null;
    }
    if (this.status !== 'waiting') return 'game_started';
    const free = this.seats.findIndex((s) => s.kind === 'empty');
    if (free < 0) return 'room_full';
    this.members.set(id, { id, name, seat: free, spectator: false });
    this.seats[free] = { kind: 'human', playerId: id };
    this.changed();
    return null;
  }

  /** Removes a member. During a game their seat is taken over by the computer. */
  leave(id: string): void {
    const m = this.members.get(id);
    if (!m) return;
    this.members.delete(id);
    this.offlineSince.delete(id);
    clearTimeout(this.awayTimers.get(id));
    this.awayTimers.delete(id);
    if (m.seat !== null) {
      if (this.status === 'waiting') this.seats[m.seat] = { kind: 'empty' };
      else this.seats[m.seat] = { kind: 'bot' };
    }
    if (this.hostId === id) {
      const next = [...this.members.values()].find((x) => !x.spectator) ?? [...this.members.values()][0];
      this.hostId = next?.id ?? '';
    }
    this.schedule();
    this.changed();
  }

  kick(by: string, id: string): ErrorCode | null {
    if (by !== this.hostId) return 'not_host';
    if (id === by || !this.members.has(id)) return 'not_in_room';
    this.kicked.add(id);
    this.leave(id);
    return null;
  }

  isEmpty(): boolean {
    return this.members.size === 0;
  }

  /* ---------------- seats (lobby only) ---------------- */

  takeSeat(id: string, seat: number): ErrorCode | null {
    const m = this.members.get(id);
    if (!m) return 'not_in_room';
    if (this.status !== 'waiting') return 'game_started';
    if (!this.validSeat(seat)) return 'bad_request';
    if (this.seats[seat].kind !== 'empty') return 'seat_taken';
    if (m.seat !== null) this.seats[m.seat] = { kind: 'empty' };
    this.seats[seat] = { kind: 'human', playerId: id };
    m.seat = seat;
    m.spectator = false;
    this.changed();
    return null;
  }

  leaveSeat(id: string): ErrorCode | null {
    const m = this.members.get(id);
    if (!m) return 'not_in_room';
    if (this.status !== 'waiting') return 'game_started';
    if (m.seat !== null) this.seats[m.seat] = { kind: 'empty' };
    m.seat = null;
    this.changed();
    return null;
  }

  setBot(by: string, seat: number, on: boolean): ErrorCode | null {
    if (by !== this.hostId) return 'not_host';
    if (!this.validSeat(seat)) return 'bad_request';
    const s = this.seats[seat];
    if (this.status !== 'waiting') {
      // Mid-game the host may only hand an away player's seat to the computer.
      if (!on || s.kind !== 'human' || !this.isAway(s.playerId)) return 'game_started';
      this.members.get(s.playerId)!.seat = null;
      this.seats[seat] = { kind: 'bot' };
      this.schedule();
      this.changed();
      return null;
    }
    if (on && s.kind !== 'empty') return 'seat_taken';
    if (!on && s.kind !== 'bot') return 'bad_request';
    this.seats[seat] = on ? { kind: 'bot' } : { kind: 'empty' };
    this.changed();
    return null;
  }

  move(by: string, id: string, seat: number): ErrorCode | null {
    if (by !== this.hostId) return 'not_host';
    const m = this.members.get(id);
    if (!m) return 'not_in_room';
    if (!this.validSeat(seat)) return 'bad_request';
    if (this.status !== 'waiting') {
      // Mid-game a watcher may take over a computer's seat or an away player's seat.
      const s = this.seats[seat];
      if (m.seat !== null || !this.opts.isConnected(id)) return 'game_started';
      if (s.kind === 'empty' || (s.kind === 'human' && !this.isAway(s.playerId))) return 'seat_taken';
      if (s.kind === 'human') this.members.get(s.playerId)!.seat = null;
      this.seats[seat] = { kind: 'human', playerId: id };
      m.seat = seat;
      m.spectator = false;
      this.schedule();
      this.changed();
      return null;
    }
    if (this.seats[seat].kind !== 'empty') return 'seat_taken';
    if (m.seat !== null) this.seats[m.seat] = { kind: 'empty' };
    this.seats[seat] = { kind: 'human', playerId: id };
    m.seat = seat;
    m.spectator = false;
    this.changed();
    return null;
  }

  private validSeat(seat: number): boolean {
    return Number.isInteger(seat) && seat >= 0 && seat < this.seats.length;
  }

  /* ---------------- game ---------------- */

  private seatName(i: number): string {
    const s = this.seats[i];
    return s.kind === 'human' ? this.members.get(s.playerId)!.name : `Computer ${i + 1}`;
  }

  start(by: string): ErrorCode | null {
    if (by !== this.hostId) return 'not_host';
    if (this.status === 'playing') return 'game_started';
    if (this.seats.some((s) => s.kind === 'empty')) return 'seats_not_filled';
    this.game = createGame({ players: this.seats.map((_, i) => ({ name: this.seatName(i) })), teams: this.settings.teams }, this.opts.rng);
    this.status = 'playing';
    this.clock = null;
    this.playLeft = null;
    this.schedule();
    this.changed();
    return null;
  }

  /** A new game with the same seats (a seat whose player left stays with the computer). */
  rematch(by: string): ErrorCode | null {
    if (this.status !== 'finished') return 'game_started';
    return this.start(by);
  }

  isBotSeat(i: number): boolean {
    return this.seats[i]?.kind === 'bot';
  }

  /** The computer plays this seat: a computer seat, or a person who has dropped. */
  private isAuto(i: number): boolean {
    const s = this.seats[i];
    return s?.kind === 'bot' || (s?.kind === 'human' && !this.opts.isConnected(s.playerId));
  }

  isAway(id: string): boolean {
    const since = this.offlineSince.get(id);
    return since !== undefined && Date.now() - since >= (this.opts.awayMs ?? 90_000);
  }

  /** Called when a member's first connection opens or last connection closes. */
  connection(id: string, online: boolean): void {
    if (!this.members.has(id)) return;
    clearTimeout(this.awayTimers.get(id));
    this.awayTimers.delete(id);
    if (online) this.offlineSince.delete(id);
    else {
      this.offlineSince.set(id, Date.now());
      const t = setTimeout(() => {
        this.awayTimers.delete(id);
        if (this.closed || !this.members.has(id)) return;
        if (this.hostId === id) this.passHost();
        this.changed();
      }, this.opts.awayMs ?? 90_000);
      t.unref?.();
      this.awayTimers.set(id, t);
    }
    this.schedule();
    this.changed();
  }

  /** An away host hands the room to someone who is here, preferring a seated player. */
  private passHost(): void {
    const here = [...this.members.values()].filter((x) => x.id !== this.hostId && this.opts.isConnected(x.id));
    const next = here.find((x) => x.seat !== null) ?? here[0];
    if (next) this.hostId = next.id;
  }

  /** Validates and applies a player's intent. People draw by hand (tap the deck). */
  act(id: string, a: Action): ErrorCode | null {
    const m = this.members.get(id);
    if (!m) return 'not_in_room';
    if (this.status !== 'playing' || !this.game) return 'game_over';
    if (m.seat === null) return 'not_your_turn';
    return this.apply(m.seat, a, false);
  }

  private apply(seat: number, a: Action, drawNow: boolean, timedOut = false): ErrorCode | null {
    const G = this.game!;
    const card = a.type === 'play' || a.type === 'swapDead' ? G.players[seat].hand[a.handIndex] : null;
    const r = performAction(G, seat, a, this.opts.rng, { drawNow });
    if (!r.ok) return r.error;
    let event: GameEvent;
    switch (r.type) {
      case 'play':
        event = { type: 'play', seat, card: r.move.card, cell: r.move.cell, removed: r.move.removed, made: r.move.made };
        break;
      case 'swapDead':
        event = { type: 'swapDead', seat, card: card! };
        break;
      case 'draw':
        event = { type: 'draw', seat };
        break;
      case 'pass':
        event = { type: 'pass', seat };
        break;
    }
    if (timedOut) event.timedOut = true;
    if (G.over) this.status = 'finished';
    this.schedule();
    this.changed(event);
    return null;
  }

  /** Starts whatever runs the next step: a computer move or a person's turn clock. */
  private schedule(): void {
    this.scheduleBot();
    this.scheduleClock();
  }

  /**
   * Person's turn clock: 15 s to play, then 5 s to draw. A dead-card draw pauses
   * the play clock and resumes it with at least the draw time left.
   */
  private scheduleClock(): void {
    clearTimeout(this.clockTimer);
    const G = this.game;
    if (!this.settings.turnTimer || this.closed || !G || G.over || this.status !== 'playing' || this.isAuto(G.turn)) {
      this.clock = null;
      this.playLeft = null;
      return;
    }
    const seat = G.turn;
    const now = Date.now();
    const playMs = this.opts.playMs ?? PLAY_SECONDS * 1000;
    const drawMs = this.opts.drawMs ?? DRAW_SECONDS * 1000;
    const same = this.clock?.seat === seat;
    if (G.mustDraw) {
      if (!same || this.clock!.phase !== 'draw') {
        if (G.mustDraw === 'play' && same) this.playLeft = Math.max(0, this.clock!.endsAt - now);
        this.clock = { seat, phase: 'draw', endsAt: now + drawMs, totalMs: drawMs };
      }
    } else if (!same || this.clock!.phase !== 'play') {
      const left = same && this.playLeft !== null ? Math.max(this.playLeft, drawMs) : playMs;
      this.playLeft = null;
      this.clock = { seat, phase: 'play', endsAt: now + left, totalMs: playMs };
    }
    const { phase } = this.clock!;
    this.clockTimer = setTimeout(() => this.timeUp(seat, phase), Math.max(0, this.clock!.endsAt - now));
  }

  /**
   * Time ran out: draw for them, or play one step at normal bot level (swap a dead
   * card first, then play, else pass). Each step re-arms the clock, which has already
   * run out, so the turn finishes step by step.
   */
  private timeUp(seat: number, phase: 'play' | 'draw'): void {
    const G = this.game;
    if (this.closed || !G || G.over || G.turn !== seat || this.clock?.phase !== phase) return;
    if (phase === 'play' && G.log[0]?.k !== 'timeout') noteTimeout(G, seat);
    const a: Action = phase === 'draw' ? { type: 'draw' } : nextBotAction(G, seat, 1, this.opts.rng);
    this.apply(seat, a, phase === 'play', true);
  }

  /** The turn clock as one update should show it. */
  private clockView(): TurnClock | null {
    if (!this.clock) return null;
    const { seat, phase, endsAt, totalMs } = this.clock;
    return { seat, phase, msLeft: Math.max(0, endsAt - Date.now()), totalMs };
  }

  /** Plays the computer's turn after a short delay when a computer seat is up. */
  private scheduleBot(): void {
    clearTimeout(this.botTimer);
    const G = this.game;
    if (this.closed || !G || G.over || this.status !== 'playing' || !this.isAuto(G.turn)) return;
    const s = this.seats[G.turn];
    let delay = this.opts.botDelay;
    if (s.kind === 'human') {
      const since = this.offlineSince.get(s.playerId) ?? Date.now();
      delay = Math.max(delay, (this.opts.graceMs ?? 5000) - (Date.now() - since));
    }
    this.botTimer = setTimeout(() => {
      if (this.closed || !this.game || this.game.over || !this.isAuto(this.game.turn)) return;
      const seat = this.game.turn;
      // A dropped person's turns are played at normal level, like a timeout.
      const level = this.seats[seat].kind === 'bot' ? this.settings.botLevel : 1;
      this.apply(seat, nextBotAction(this.game, seat, level, this.opts.rng), true);
    }, delay);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.botTimer);
    clearTimeout(this.clockTimer);
    this.awayTimers.forEach((t) => clearTimeout(t));
    this.awayTimers.clear();
  }

  /* ---------------- chat ---------------- */

  /** Adds a chat line from a member. `text` is already cleaned and censored. */
  chat(id: string, text: string): ChatMessage | ErrorCode {
    const m = this.members.get(id);
    if (!m) return 'not_in_room';
    if (this.muted.has(id)) return 'muted';
    const body = [...text].slice(0, CHAT_MAX).join('');
    if (!body) return 'bad_request';
    const msg: ChatMessage = { id: ++this.chatId, playerId: id, name: m.name, team: m.seat === null ? null : m.seat % this.settings.teams, text: body, at: Date.now() };
    this.chatLog.push(msg);
    if (this.chatLog.length > CHAT_HISTORY) this.chatLog.shift();
    this.touch();
    return msg;
  }

  setMute(by: string, target: string, on: boolean): ErrorCode | null {
    if (by !== this.hostId) return 'not_host';
    if (!this.members.has(target) || target === by) return 'bad_request';
    if (on) this.muted.add(target);
    else this.muted.delete(target);
    this.changed();
    return null;
  }

  /* ---------------- views ---------------- */

  seatInfo(): SeatInfo[] {
    return this.seats.map((s, index) => {
      const team = index % this.settings.teams;
      if (s.kind === 'empty') return { index, team, kind: 'empty' };
      if (s.kind === 'bot') return { index, team, kind: 'bot', name: this.seatName(index) };
      return { index, team, kind: 'human', playerId: s.playerId, name: this.members.get(s.playerId)!.name, connected: this.opts.isConnected(s.playerId), away: this.isAway(s.playerId) };
    });
  }

  infoFor(id: string): RoomInfo {
    const m = this.members.get(id);
    return {
      code: this.code,
      settings: this.settings,
      status: this.status,
      hostId: this.hostId,
      seats: this.seatInfo(),
      watchers: [...this.members.values()].filter((x) => x.seat === null).map((x) => ({ playerId: x.id, name: x.name, spectator: x.spectator })),
      you: { playerId: id, seat: m?.seat ?? null, spectator: m?.spectator ?? true, isHost: id === this.hostId },
      muted: [...this.muted],
    };
  }

  /** The game as one member may see it: the public state plus only their own hand. */
  gameFor(id: string, event?: GameEvent): GameUpdate | null {
    if (!this.game) return null;
    const seat = this.members.get(id)?.seat ?? null;
    return {
      state: publicView(this.game),
      cpu: this.seats.map((s) => s.kind === 'bot'),
      offline: this.seats.map((s) => s.kind === 'human' && !this.opts.isConnected(s.playerId)),
      seat,
      hand: seat === null ? null : [...this.game.players[seat].hand],
      clock: this.clockView(),
      event,
    };
  }
}
