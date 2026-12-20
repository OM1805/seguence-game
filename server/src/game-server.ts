/**
 * Socket.IO layer: sessions, room lifecycle, payload validation, rate limits,
 * and sending each player only what they may see.
 */
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import type { ZodType } from 'zod';
import type { Ack, ClientToServerEvents, ErrorCode, GameEvent, OpenRoom, ServerToClientEvents } from '@sequence/shared';
import { censor, checkName, cleanText } from './names.js';
import { newPlayerId, newToken, roomCode, secureRng } from './random.js';
import { RateLimiter } from './ratelimit.js';
import { Room } from './room.js';
import {
  botSchema,
  chatSchema,
  muteSchema,
  reactSchema,
  createSchema,
  joinSchema,
  kickSchema,
  moveSchema,
  playSchema,
  seatSchema,
  swapSchema,
  tokenSchema,
} from './schemas.js';
import { MemoryRoomStore, type RoomStore } from './store.js';
import { log } from './log.js';

type IO = Server<ClientToServerEvents, ServerToClientEvents>;
type Sock = Socket<ClientToServerEvents, ServerToClientEvents, object, { playerId: string; ip: string }>;

export interface GameServerOptions {
  origins: string[];
  /** Proxies in front of the server; the client address is taken from X-Forwarded-For that many hops back. */
  trustProxy?: number;
  botDelay?: number;
  /** Turn timer lengths in ms (tests shorten them). */
  playMs?: number;
  drawMs?: number;
  /** Away and reconnect-grace times in ms (tests shorten them). */
  awayMs?: number;
  graceMs?: number;
  /** Open connections allowed from one address at once. */
  maxSocketsPerIp?: number;
  /** Close a room with no activity for this long. */
  idleMs?: number;
  /** Close a finished room this long after everyone has left. */
  finishedEmptyMs?: number;
  sweepMs?: number;
  store?: RoomStore;
  /** Override rate limits: [events, per ms]. */
  rateLimits?: Partial<Record<LimitName, [number, number]>>;
}

type LimitName = 'connect' | 'create' | 'join' | 'lobby' | 'action' | 'list' | 'chat' | 'react';
const DEFAULT_LIMITS: Record<LimitName, [number, number]> = {
  connect: [30, 60_000], // per IP: new connections
  create: [5, 60_000], // per IP
  join: [20, 60_000], // per IP
  lobby: [30, 10_000], // per socket
  action: [20, 10_000], // per socket
  list: [10, 10_000], // per socket
  chat: [5, 10_000], // per player
  react: [1, 3_000], // per player: one reaction every 3 s
};

export interface GameServer {
  io: IO;
  rooms: RoomStore;
  /** Tells everyone the server is restarting, then closes all connections. */
  shutdown(): Promise<void>;
}

export function createGameServer(http: HttpServer, o: GameServerOptions): GameServer {
  const rooms = o.store ?? new MemoryRoomStore();
  const botDelay = o.botDelay ?? 900;
  const idleMs = o.idleMs ?? 30 * 60_000;
  const finishedEmptyMs = o.finishedEmptyMs ?? 10 * 60_000;

  const trustProxy = o.trustProxy ?? 0;
  const maxSocketsPerIp = o.maxSocketsPerIp ?? 30;
  const io: IO = new Server(http, {
    cors: o.origins.length ? { origin: o.origins } : undefined,
    // Browsers may only connect from this site or an ORIGIN listed site. (Clients without an
    // Origin header aren't browsers, so they can't ride on a visitor's session anyway.)
    allowRequest: (req, cb) => cb(null, originAllowed(req.headers.origin, req.headers.host, o.origins)),
    maxHttpBufferSize: 4096,
    pingInterval: 20_000,
    pingTimeout: 20_000,
  });

  /** token → playerId. Tokens are secret; player ids are shown to others. */
  const sessions = new Map<string, string>();
  /** token → last time it was used, so unused sessions can be forgotten. */
  const sessionSeen = new Map<string, number>();
  const SESSION_TTL = 24 * 60 * 60_000;
  /** playerId → open sockets. */
  const sockets = new Map<string, Set<Sock>>();
  /** playerId → room code (one room at a time). */
  const membership = new Map<string, string>();
  /** Client address → open sockets, to cap connections per address. */
  const perIp = new Map<string, number>();
  const MAX_SESSIONS = 100_000;

  const limitOf = (k: LimitName) => new RateLimiter(...(o.rateLimits?.[k] ?? DEFAULT_LIMITS[k]));
  const limits = { connect: limitOf('connect'), create: limitOf('create'), join: limitOf('join'), lobby: limitOf('lobby'), action: limitOf('action'), list: limitOf('list'), chat: limitOf('chat'), react: limitOf('react') };

  const isConnected = (pid: string) => (sockets.get(pid)?.size ?? 0) > 0;
  const emitTo = (pid: string, fn: (s: Sock) => void) => sockets.get(pid)?.forEach(fn);

  function broadcast(room: Room, event?: GameEvent): void {
    for (const pid of room.members.keys()) {
      const info = room.infoFor(pid), game = room.gameFor(pid, event);
      emitTo(pid, (s) => {
        s.emit('room:state', info);
        if (game) s.emit('game:update', game);
      });
    }
  }

  function closeRoom(room: Room, reason: ErrorCode): void {
    room.close();
    for (const pid of room.members.keys()) {
      membership.delete(pid);
      emitTo(pid, (s) => s.emit('room:closed', { reason }));
    }
    rooms.delete(room.code);
    log('room_closed', { code: room.code, reason });
  }

  function newRoom(code: string, settings: Room['settings'], host: { id: string; name: string }): Room {
    return new Room(code, settings, host, { rng: secureRng, botDelay, playMs: o.playMs, drawMs: o.drawMs, awayMs: o.awayMs, graceMs: o.graceMs, isConnected, onChange: (r, e) => broadcast(r, e) });
  }

  function leaveCurrent(pid: string): void {
    const code = membership.get(pid);
    if (!code) return;
    membership.delete(pid);
    const room = rooms.get(code);
    if (!room) return;
    room.leave(pid);
    if (room.isEmpty()) closeRoom(room, 'room_not_found');
  }

  /* -------- expiry -------- */
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const room of [...rooms.all()]) {
      const anyoneHere = [...room.members.keys()].some(isConnected);
      if (anyoneHere) room.emptySince = null;
      else room.emptySince ??= now;
      if (now - room.lastActive > idleMs) closeRoom(room, 'room_not_found');
      else if (room.status === 'finished' && room.emptySince !== null && now - room.emptySince > finishedEmptyMs) closeRoom(room, 'room_not_found');
      else if (room.isEmpty()) closeRoom(room, 'room_not_found');
    }
    Object.values(limits).forEach((l) => l.sweep(now));
    for (const [token, seen] of sessionSeen) {
      const p = sessions.get(token)!;
      if (now - seen > SESSION_TTL && !isConnected(p) && !membership.has(p)) {
        sessions.delete(token);
        sessionSeen.delete(token);
      }
    }
  }, o.sweepMs ?? 60_000);
  sweeper.unref();

  /* -------- sessions -------- */
  io.use((socket, next) => {
    const s = socket as Sock;
    const ip = clientIp(socket.handshake.headers['x-forwarded-for'], socket.handshake.address, trustProxy);
    if ((perIp.get(ip) ?? 0) >= maxSocketsPerIp || !limits.connect.take(ip)) return next(new Error('rate_limited'));
    const given = tokenSchema.safeParse(socket.handshake.auth?.token);
    let token = given.success ? given.data : null;
    let pid = token ? sessions.get(token) : undefined;
    if (!token || !pid) {
      if (sessions.size >= MAX_SESSIONS) return next(new Error('server_busy'));
      token = newToken();
      pid = newPlayerId();
      sessions.set(token, pid);
    }
    sessionSeen.set(token, Date.now());
    s.data.playerId = pid;
    s.data.ip = ip;
    s.emit('session', { token, playerId: pid });
    next();
  });

  io.on('connection', (raw) => {
    const socket = raw as Sock;
    const pid = socket.data.playerId;
    let set = sockets.get(pid);
    if (!set) sockets.set(pid, (set = new Set()));
    set.add(socket);
    perIp.set(socket.data.ip, (perIp.get(socket.data.ip) ?? 0) + 1);

    // Back in a room after a reconnect: same seat, same hand.
    const current = membership.get(pid);
    const currentRoom = current ? rooms.get(current) : undefined;
    if (currentRoom) {
      if (set.size === 1) currentRoom.connection(pid, true);
      else broadcast(currentRoom);
      socket.emit('chat:history', currentRoom.chatLog);
    }

    socket.on('disconnect', () => {
      const n = (perIp.get(socket.data.ip) ?? 1) - 1;
      if (n > 0) perIp.set(socket.data.ip, n);
      else perIp.delete(socket.data.ip);
      set!.delete(socket);
      if (!set!.size) sockets.delete(pid);
      const code = membership.get(pid);
      const room = code ? rooms.get(code) : undefined;
      if (room && !set!.size) room.connection(pid, false);
    });

    /** Wraps a handler with an ack check, payload validation and a rate limit. */
    function on<P>(event: keyof ClientToServerEvents, schema: ZodType<P> | null, limiter: RateLimiter, key: 'socket' | 'ip', fn: (p: P, ack: Ack<any>) => void): void {
      socket.on(event as 'room:leave', (...args: unknown[]) => {
        const ack = args[args.length - 1];
        if (typeof ack !== 'function') return;
        const reply = ack as Ack<any>;
        if (!limiter.take(key === 'ip' ? socket.data.ip : socket.id)) return reply({ ok: false, error: 'rate_limited' });
        let payload: P = undefined as P;
        if (schema) {
          const r = schema.safeParse(args.length > 1 ? args[0] : undefined);
          if (!r.success) return reply({ ok: false, error: 'bad_request' });
          payload = r.data;
        } else if (args.length > 1) return reply({ ok: false, error: 'bad_request' });
        try {
          fn(payload, reply);
        } catch (err) {
          log('handler_error', { event, error: String(err) });
          reply({ ok: false, error: 'bad_request' });
        }
      });
    }

    const roomOf = (): Room | undefined => {
      const code = membership.get(pid);
      return code ? rooms.get(code) : undefined;
    };
    const result = (ack: Ack, err: ErrorCode | null) => ack(err ? { ok: false, error: err } : { ok: true });
    /** Runs `fn` on this player's room; 'not_in_room' if they have none. */
    const inRoom = (fn: (r: Room) => ErrorCode | null): ErrorCode | null => {
      const r = roomOf();
      return r ? fn(r) : 'not_in_room';
    };

    on('room:create', createSchema, limits.create, 'ip', (p, ack) => {
      const name = checkName(p.name);
      if (!name) return ack({ ok: false, error: 'name_invalid' });
      const roomName = cleanText(p.settings.name).slice(0, 30) || `${name}'s room`;
      leaveCurrent(pid);
      let code = roomCode();
      while (rooms.has(code)) code = roomCode();
      const room = newRoom(code, { ...p.settings, name: roomName }, { id: pid, name });
      rooms.set(room);
      membership.set(pid, code);
      log('room_created', { code, count: p.settings.count, public: p.settings.isPublic });
      ack({ ok: true, code });
      broadcast(room);
    });

    on('room:join', joinSchema, limits.join, 'ip', (p, ack) => {
      const name = checkName(p.name);
      if (!name) return ack({ ok: false, error: 'name_invalid' });
      const room = rooms.get(p.code);
      if (!room) return ack({ ok: false, error: 'room_not_found' });
      if (membership.get(pid) !== room.code) leaveCurrent(pid);
      const err = room.join(pid, name, !!p.spectator);
      if (err) return ack({ ok: false, error: err });
      membership.set(pid, room.code);
      ack({ ok: true });
      emitTo(pid, (s) => s.emit('chat:history', room.chatLog));
    });

    on('room:leave', null, limits.lobby, 'socket', (_, ack) => {
      leaveCurrent(pid);
      ack({ ok: true });
    });

    on('rooms:list', null, limits.list, 'socket', (_, ack) => {
      const list: OpenRoom[] = [];
      for (const r of rooms.all()) {
        if (!r.settings.isPublic || r.status !== 'waiting' || r.filledSeats >= r.capacity) continue;
        list.push({ code: r.code, name: r.settings.name, players: r.filledSeats, capacity: r.capacity, host: r.hostName() });
      }
      ack({ ok: true, rooms: list.slice(0, 50) });
    });

    on('seat:take', seatSchema, limits.lobby, 'socket', (p, ack) => result(ack, inRoom((r) => r.takeSeat(pid, p.seat))));
    on('seat:leave', null, limits.lobby, 'socket', (_, ack) => result(ack, inRoom((r) => r.leaveSeat(pid))));
    on('host:bot', botSchema, limits.lobby, 'socket', (p, ack) => result(ack, inRoom((r) => r.setBot(pid, p.seat, p.on))));
    on('host:move', moveSchema, limits.lobby, 'socket', (p, ack) => result(ack, inRoom((r) => r.move(pid, p.playerId, p.seat))));
    on('host:kick', kickSchema, limits.lobby, 'socket', (p, ack) => {
      const err = inRoom((r) => r.kick(pid, p.playerId));
      if (!err) {
        membership.delete(p.playerId);
        emitTo(p.playerId, (s) => s.emit('room:closed', { reason: 'kicked' }));
      }
      result(ack, err);
    });
    on('host:start', null, limits.lobby, 'socket', (_, ack) => result(ack, inRoom((r) => r.start(pid))));
    on('host:rematch', null, limits.lobby, 'socket', (_, ack) => result(ack, inRoom((r) => r.rematch(pid))));

    on('game:play', playSchema, limits.action, 'socket', (p, ack) => result(ack, inRoom((r) => r.act(pid, { type: 'play', ...p }))));
    on('game:swapDead', swapSchema, limits.action, 'socket', (p, ack) => result(ack, inRoom((r) => r.act(pid, { type: 'swapDead', ...p }))));
    on('game:draw', null, limits.action, 'socket', (_, ack) => result(ack, inRoom((r) => r.act(pid, { type: 'draw' }))));
    // Chat and reactions: limited per player (not per tab), so opening more tabs doesn't help.
    on('chat:send', chatSchema, limits.lobby, 'socket', (p, ack) => {
      if (!limits.chat.take(pid)) return ack({ ok: false, error: 'rate_limited' });
      const text = censor(cleanText(p.text));
      const room = roomOf();
      if (!room) return ack({ ok: false, error: 'not_in_room' });
      const msg = room.chat(pid, text);
      if (typeof msg === 'string') return ack({ ok: false, error: msg });
      for (const id of room.members.keys()) emitTo(id, (s) => s.emit('chat:message', msg));
      ack({ ok: true });
    });
    on('chat:react', reactSchema, limits.lobby, 'socket', (p, ack) => {
      const room = roomOf(), m = room?.members.get(pid);
      if (!room || !m) return ack({ ok: false, error: 'not_in_room' });
      if (!limits.react.take(pid)) return ack({ ok: false, error: 'rate_limited' });
      const ev = { playerId: pid, name: m.name, seat: m.seat, emoji: p.emoji };
      for (const id of room.members.keys()) emitTo(id, (s) => s.emit('chat:reaction', ev));
      ack({ ok: true });
    });
    on('host:mute', muteSchema, limits.lobby, 'socket', (p, ack) => result(ack, inRoom((r) => r.setMute(pid, p.playerId, p.on))));

    on('game:pass', null, limits.action, 'socket', (_, ack) => result(ack, inRoom((r) => r.act(pid, { type: 'pass' }))));
  });

  return {
    io,
    rooms,
    async shutdown() {
      clearInterval(sweeper);
      io.emit('server:restarting');
      for (const r of rooms.all()) r.close();
      await new Promise((r) => setTimeout(r, 200));
      await io.close();
    },
  };
}

/**
 * The visitor's address. Behind `hops` proxies (Render: 1), each proxy appends the address it saw
 * to X-Forwarded-For, so the entry `hops` from the end is the one our own proxy saw. Entries
 * further left were written by the client and can't be trusted.
 */
export function clientIp(forwarded: string | string[] | undefined, socketAddress: string, hops: number): string {
  if (hops <= 0 || !forwarded) return socketAddress;
  const list = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded).split(',').map((x) => x.trim()).filter(Boolean);
  return list[Math.max(0, list.length - hops)] ?? socketAddress;
}

/** True if a browser on `origin` may connect: the game's own site, or one listed in ORIGIN. */
export function originAllowed(origin: string | undefined, host: string | undefined, allowed: string[]): boolean {
  if (!origin) return true;
  if (allowed.includes(origin)) return true;
  try {
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}
