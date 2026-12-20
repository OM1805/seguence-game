/**
 * Connection to the game server. Connects only when online play is used, keeps
 * the session token in localStorage (same seat after a reload), and turns every
 * request into a promise of the server's answer.
 */
import { io, type Socket } from 'socket.io-client';
import type { AckResult, ChatMessage, ClientToServerEvents, ErrorCode, GameUpdate, ReactionEvent, RoomInfo, ServerToClientEvents } from '@sequence/shared';
import { store } from './store.js';

type S = Socket<ServerToClientEvents, ClientToServerEvents>;
type Req = keyof ClientToServerEvents;
type Payload<E extends Req> = Parameters<ClientToServerEvents[E]> extends [infer P, unknown] ? P : never;
type Result<E extends Req> = Parameters<ClientToServerEvents[E]> extends [...unknown[], (r: infer R) => void] ? R : never;

export interface NetHandlers {
  room(r: RoomInfo): void;
  game(g: GameUpdate): void;
  closed(reason: ErrorCode): void;
  status(online: boolean): void;
  restarting(): void;
  chat(m: ChatMessage): void;
  history(h: ChatMessage[]): void;
  reaction(r: ReactionEvent): void;
}

const TOKEN_KEY = 'token';
const ROOM_KEY = 'room';
const TIMEOUT_MS = 8000;

let sock: S | null = null;
let handlers: NetHandlers | null = null;
/** False until the first successful connection: then a failure means there is no game server here at all. */
let everConnected = false;
let failedToConnect = false;
export let playerId = '';

export function setHandlers(h: NetHandlers): void {
  handlers = h;
}

/** Room code we were last in, so a reload can find its way back. */
export const lastRoom = (): string | null => store.get<string | null>(ROOM_KEY, null);
export const rememberRoom = (code: string | null): void => store.set(ROOM_KEY, code);

export function connect(): S {
  if (sock) return sock;
  const s: S = io({
    auth: (cb) => cb({ token: store.get<string>(TOKEN_KEY, '') || undefined }),
    transports: ['websocket', 'polling'],
    reconnectionDelay: 800,
    reconnectionDelayMax: 8000,
  });
  s.on('session', (p) => {
    store.set(TOKEN_KEY, p.token);
    // A new player id means the server forgot us (it restarted): our room is gone.
    if (playerId && p.playerId !== playerId) handlers?.closed('server_restarting');
    playerId = p.playerId;
  });
  s.on('room:state', (r) => handlers?.room(r));
  s.on('game:update', (g) => handlers?.game(g));
  s.on('room:closed', (p) => handlers?.closed(p.reason));
  s.on('server:restarting', () => handlers?.restarting());
  s.on('chat:message', (m) => handlers?.chat(m));
  s.on('chat:history', (h) => handlers?.history(h));
  s.on('chat:reaction', (r) => handlers?.reaction(r));
  s.on('connect_error', () => (failedToConnect = true));
  s.on('connect', () => {
    everConnected = true;
    handlers?.status(true);
  });
  s.on('disconnect', () => handlers?.status(false));
  s.io.on('reconnect_attempt', () => handlers?.status(false));
  // The browser knows about a lost network before the socket times out: show the banner at once.
  addEventListener('offline', () => handlers?.status(false));
  addEventListener('online', () => s.connected && handlers?.status(true));
  sock = s;
  return s;
}

export const connected = (): boolean => !!sock?.connected;
export const hasConnected = (): boolean => everConnected;

/** Closes the connection (leaving online play while not in a room). */
export function disconnect(): void {
  sock?.disconnect();
  sock = null;
  handlers?.status(true);
}

/** Sends a request; resolves with the server's answer, or an error when offline or too slow. */
export function request<E extends Req>(event: E, ...payload: Payload<E> extends never ? [] : [Payload<E>]): Promise<Result<E> | AckResult> {
  const s = connect();
  return new Promise((resolve) => {
    const down = (): AckResult => ({ ok: false, error: (everConnected ? 'offline' : 'unavailable') as ErrorCode });
    // Never reached the server and the first try already failed: say so now instead of waiting.
    if ((!s.connected && !s.active) || (!everConnected && failedToConnect)) return resolve(down());
    const timed = s.timeout(TIMEOUT_MS) as unknown as { emit(e: string, ...a: unknown[]): void };
    timed.emit(event, ...payload, (err: Error | null, res: Result<E>) => resolve(err ? down() : res));
  });
}
