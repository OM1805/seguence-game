/**
 * Messages between the browser and the game server (Socket.IO). Types only:
 * the server validates every incoming payload before using it.
 */
import type { Card } from './board.js';
import type { BotLevel } from './bot.js';
import type { ActionError, PublicState } from './engine.js';

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
export const ROOM_CODE_LENGTH = 6;
export const NAME_MIN = 2;
export const NAME_MAX = 16;
export const ROOM_NAME_MAX = 30;
export const CHAT_MAX = 200;
/** Messages kept per room for people who join or reconnect. */
export const CHAT_HISTORY = 50;
/** Most people who may watch one public room. */
export const WATCHERS_MAX = 20;
export const REACTIONS = ['🎉', '😮', '😂', '🔥', '👏', '😢'] as const;
export type Reaction = (typeof REACTIONS)[number];
/** Turn timer: 15 s to play a card, then 5 s to draw. */
export const PLAY_SECONDS = 15;
export const DRAW_SECONDS = 5;

export type RoomStatus = 'waiting' | 'playing' | 'finished';

export interface RoomSettings {
  name: string;
  /** Number of seats. */
  count: number;
  teams: number;
  isPublic: boolean;
  /** Turn timer on or off. */
  turnTimer: boolean;
  botLevel: BotLevel;
}

export type SeatInfo =
  | { index: number; team: number; kind: 'empty' }
  | { index: number; team: number; kind: 'bot'; name: string }
  | { index: number; team: number; kind: 'human'; playerId: string; name: string; connected: boolean; away: boolean };

/** Lobby view of a room, personalised for one member. */
export interface RoomInfo {
  code: string;
  settings: RoomSettings;
  status: RoomStatus;
  hostId: string;
  seats: SeatInfo[];
  /** Members who have joined but don't hold a seat (includes spectators). */
  watchers: { playerId: string; name: string; spectator: boolean }[];
  you: { playerId: string; seat: number | null; spectator: boolean; isHost: boolean };
  /** Players the host has muted in chat. */
  muted: string[];
}

export interface ChatMessage {
  id: number;
  playerId: string;
  name: string;
  /** Team colour of the sender's seat, or null for watchers. */
  team: number | null;
  /** Plain text: clients must escape it when showing it. */
  text: string;
  at: number;
}

export interface ReactionEvent {
  playerId: string;
  name: string;
  seat: number | null;
  emoji: Reaction;
}

/** What just happened, so clients can animate it. Never reveals a drawn card. */
export type GameEvent = (
  | { type: 'play'; seat: number; card: Card; cell: number; removed: number | null; made: number[][] }
  | { type: 'swapDead'; seat: number; card: Card }
  | { type: 'draw'; seat: number }
  | { type: 'pass'; seat: number }
) & {
  /** Set when the server acted for a person whose turn timer ran out. */
  timedOut?: true;
};

/** The running turn clock. `msLeft` is measured when the update is sent. */
export interface TurnClock {
  seat: number;
  phase: 'play' | 'draw';
  msLeft: number;
  totalMs: number;
}

export interface GameUpdate {
  state: PublicState;
  /** Seats played by the computer. */
  cpu: boolean[];
  /** Seats whose player has dropped: the computer plays for them until they come back. */
  offline: boolean[];
  /** Your seat, or null for spectators. */
  seat: number | null;
  /** Your hand only; null for spectators. */
  hand: Card[] | null;
  /** Null when the timer is off or a computer is playing. */
  clock: TurnClock | null;
  event?: GameEvent;
}

export interface OpenRoom {
  code: string;
  name: string;
  players: number;
  capacity: number;
  host: string;
}

export type ErrorCode =
  | 'bad_request'
  | 'rate_limited'
  | 'room_not_found'
  | 'room_full'
  | 'game_started'
  | 'kicked'
  | 'not_host'
  | 'not_in_room'
  | 'name_invalid'
  | 'name_taken'
  | 'seat_taken'
  | 'seats_not_filled'
  | 'spectators_closed'
  | 'server_restarting'
  | 'muted'
  | ActionError;

export type AckResult<T = object> = ({ ok: true } & T) | { ok: false; error: ErrorCode };
export type Ack<T = object> = (res: AckResult<T>) => void;

export interface ClientToServerEvents {
  'room:create': (p: { name: string; settings: RoomSettings }, ack: Ack<{ code: string }>) => void;
  'room:join': (p: { code: string; name: string; spectator?: boolean }, ack: Ack) => void;
  'room:leave': (ack: Ack) => void;
  'rooms:list': (ack: Ack<{ rooms: OpenRoom[] }>) => void;
  'seat:take': (p: { seat: number }, ack: Ack) => void;
  'seat:leave': (ack: Ack) => void;
  'host:bot': (p: { seat: number; on: boolean }, ack: Ack) => void;
  'host:move': (p: { playerId: string; seat: number }, ack: Ack) => void;
  'host:kick': (p: { playerId: string }, ack: Ack) => void;
  'host:start': (ack: Ack) => void;
  'host:rematch': (ack: Ack) => void;
  'game:play': (p: { handIndex: number; cell: number }, ack: Ack) => void;
  'game:swapDead': (p: { handIndex: number }, ack: Ack) => void;
  'game:draw': (ack: Ack) => void;
  'game:pass': (ack: Ack) => void;
  'chat:send': (p: { text: string }, ack: Ack) => void;
  'chat:react': (p: { emoji: Reaction }, ack: Ack) => void;
  'host:mute': (p: { playerId: string; on: boolean }, ack: Ack) => void;
}

export interface ServerToClientEvents {
  /** Your session token: keep it to get your seat back after reconnecting. */
  session: (p: { token: string; playerId: string }) => void;
  'room:state': (p: RoomInfo) => void;
  'room:closed': (p: { reason: ErrorCode }) => void;
  'game:update': (p: GameUpdate) => void;
  'server:restarting': () => void;
  /** New chat message, or the recent history (on join or reconnect) with `history` set. */
  'chat:message': (p: ChatMessage) => void;
  'chat:history': (p: ChatMessage[]) => void;
  'chat:reaction': (p: ReactionEvent) => void;
}
