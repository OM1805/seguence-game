import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as ioc, type Socket } from 'socket.io-client';
import {
  boardFull,
  isDead,
  targets,
  type ChatMessage,
  type ClientToServerEvents,
  type ReactionEvent,
  type GameUpdate,
  type RoomInfo,
  type RoomSettings,
  type ServerToClientEvents,
} from '@sequence/shared';
import { createApp, type App } from '../src/app.js';

process.env.LOG_SILENT = '1';

type C = Socket<ServerToClientEvents, ClientToServerEvents>;
interface Client {
  s: C;
  token: string;
  playerId: string;
  room: RoomInfo | null;
  game: GameUpdate | null;
  updates: GameUpdate[];
  closed: string | null;
  chat: ChatMessage[];
  history: ChatMessage[] | null;
  reactions: ReactionEvent[];
}

let app: App, url: string;
const clients: Client[] = [];

beforeAll(async () => {
  const many: [number, number] = [100_000, 1000];
  app = createApp({ port: 0, origins: [], production: false, clientDir: null, trustProxy: 0 }, {
    botDelay: 1,
    playMs: 300,
    drawMs: 150,
    rateLimits: { connect: many, create: many, join: many, lobby: many, action: many, list: many },
    maxSocketsPerIp: 1000,
  });
  await new Promise<void>((r) => app.http.listen(0, r));
  url = `http://localhost:${(app.http.address() as AddressInfo).port}`;
});

afterAll(async () => {
  clients.forEach((c) => c.s.disconnect());
  await app.game.shutdown();
  await new Promise((r) => app.http.close(r));
});

async function connect(token?: string): Promise<Client> {
  const s: C = ioc(url, { auth: token ? { token } : {}, transports: ['websocket'], forceNew: true });
  const c: Client = { s, token: '', playerId: '', room: null, game: null, updates: [], closed: null, chat: [], history: null, reactions: [] };
  s.on('room:state', (r) => (c.room = r));
  s.on('game:update', (g) => {
    c.game = g;
    c.updates.push(g);
  });
  s.on('room:closed', (p) => (c.closed = p.reason));
  s.on('chat:message', (m) => c.chat.push(m));
  s.on('chat:history', (h) => (c.history = h));
  s.on('chat:reaction', (r) => c.reactions.push(r));
  await new Promise<void>((resolve) =>
    s.once('session', (p) => {
      c.token = p.token;
      c.playerId = p.playerId;
      resolve();
    }),
  );
  clients.push(c);
  return c;
}

// Sends an event and resolves with the server's ack.
function call(c: Client, event: string, ...args: unknown[]): Promise<any> {
  return new Promise((resolve) => (c.s.emit as (...a: unknown[]) => void)(event, ...args, resolve));
}

const until = async (cond: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

const settings = (over: Partial<RoomSettings> = {}): RoomSettings => ({ name: 'Test room', count: 2, teams: 2, isPublic: false, turnTimer: false, botLevel: 1, ...over });

/** Plays one legal intent for this client, like a simple person would. */
async function playOne(c: Client): Promise<void> {
  const g = c.game!, v = g.state, seat = g.seat!, team = v.players[seat].team, hand = g.hand!;
  if (v.mustDraw) return expect((await call(c, 'game:draw')).ok).toBe(true);
  for (let i = 0; i < hand.length; i++) {
    const cells = targets(v, hand[i], team);
    if (cells.length) return expect((await call(c, 'game:play', { handIndex: i, cell: cells[0] })).ok).toBe(true);
  }
  const d = hand.findIndex((card) => isDead(v, card, team));
  if (d >= 0 && !v.deadUsed) return expect((await call(c, 'game:swapDead', { handIndex: d })).ok).toBe(true);
  expect((await call(c, 'game:pass')).ok).toBe(true);
}

describe('http', () => {
  it('has a health check', async () => {
    const r = await fetch(`${url}/health`);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { ok: boolean }).ok).toBe(true);
  });
});

describe('sessions', () => {
  it('issues a token and gives the same player id back on reconnect', async () => {
    const a = await connect();
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const again = await connect(a.token);
    expect(again.playerId).toBe(a.playerId);
    const forged = await connect('not-a-real-token');
    expect(forged.playerId).not.toBe(a.playerId);
  });
});

describe('rooms', () => {
  it('creates a room with a 6-character code and seats the host', async () => {
    const a = await connect();
    const r = await call(a, 'room:create', { name: 'Asha', settings: settings() });
    expect(r.ok).toBe(true);
    expect(r.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    await until(() => !!a.room);
    expect(a.room!.you).toMatchObject({ seat: 0, isHost: true });
    expect(a.room!.seats[0]).toMatchObject({ kind: 'human', name: 'Asha' });
  });

  it('joins by code (any case), and rejects bad codes, names and payloads', async () => {
    const a = await connect(), b = await connect(), c = await connect();
    const { code } = await call(a, 'room:create', { name: 'Asha', settings: settings() });
    expect(await call(b, 'room:join', { code: 'ZZZZZZ', name: 'Ben' })).toEqual({ ok: false, error: 'room_not_found' });
    expect(await call(b, 'room:join', { code: 'abc', name: 'Ben' })).toEqual({ ok: false, error: 'bad_request' });
    expect(await call(b, 'room:join', { code, name: 'B' })).toEqual({ ok: false, error: 'name_invalid' });
    expect(await call(b, 'room:join', { code, name: 'what the fuck' })).toEqual({ ok: false, error: 'name_invalid' });
    expect(await call(b, 'room:join', { code, name: 'ASHA' })).toEqual({ ok: false, error: 'name_taken' });
    expect(await call(b, 'room:join', { code, name: 'Ben', extra: 1 })).toEqual({ ok: false, error: 'bad_request' });
    expect(await call(b, 'room:join', 'nonsense')).toEqual({ ok: false, error: 'bad_request' });
    expect(await call(b, 'room:join', { code: code.toLowerCase(), name: '  Ben  ' })).toEqual({ ok: true });
    await until(() => b.room?.you.seat === 1);
    expect(b.room!.seats[1]).toMatchObject({ kind: 'human', name: 'Ben' });
    expect(await call(c, 'room:join', { code, name: 'Chandni' })).toEqual({ ok: false, error: 'room_full' });
  });

  it('only the host can add computers, move, kick or start; start needs every seat filled', async () => {
    const a = await connect(), b = await connect();
    const { code } = await call(a, 'room:create', { name: 'Asha', settings: settings({ count: 4, teams: 2 }) });
    await call(b, 'room:join', { code, name: 'Ben' });
    expect(await call(b, 'host:start')).toEqual({ ok: false, error: 'not_host' });
    expect(await call(b, 'host:bot', { seat: 2, on: true })).toEqual({ ok: false, error: 'not_host' });
    expect(await call(a, 'host:start')).toEqual({ ok: false, error: 'seats_not_filled' });
    expect(await call(a, 'host:move', { playerId: b.playerId, seat: 3 })).toEqual({ ok: true });
    expect(await call(a, 'host:bot', { seat: 1, on: true })).toEqual({ ok: true });
    expect(await call(a, 'host:bot', { seat: 1, on: true })).toEqual({ ok: false, error: 'seat_taken' });
    expect(await call(b, 'seat:take', { seat: 2 })).toEqual({ ok: true });
    expect(await call(a, 'host:bot', { seat: 3, on: true })).toEqual({ ok: true });
    await until(() => a.room?.seats.every((s) => s.kind !== 'empty') ?? false);
    expect(a.room!.seats.map((s) => s.kind)).toEqual(['human', 'bot', 'human', 'bot']);
    expect(await call(a, 'host:start')).toEqual({ ok: true });
    await until(() => !!b.game);
    expect(await call(a, 'host:bot', { seat: 1, on: false })).toEqual({ ok: false, error: 'game_started' });
  });

  it('kicked players are removed and cannot rejoin', async () => {
    const a = await connect(), b = await connect();
    const { code } = await call(a, 'room:create', { name: 'Asha', settings: settings() });
    await call(b, 'room:join', { code, name: 'Ben' });
    expect(await call(a, 'host:kick', { playerId: b.playerId })).toEqual({ ok: true });
    await until(() => b.closed === 'kicked');
    await until(() => a.room?.seats[1].kind === 'empty');
    expect(await call(b, 'room:join', { code, name: 'Ben' })).toEqual({ ok: false, error: 'kicked' });
  });

  it('lists only public rooms that are waiting and not full', async () => {
    const a = await connect(), b = await connect(), c = await connect(), d = await connect();
    const pub = (await call(a, 'room:create', { name: 'Asha', settings: settings({ isPublic: true, name: 'Open table' }) })).code;
    const priv = (await call(b, 'room:create', { name: 'Ben', settings: settings({ isPublic: false }) })).code;
    const full = (await call(c, 'room:create', { name: 'Chandni', settings: settings({ isPublic: true }) })).code;
    await call(d, 'room:join', { code: full, name: 'Dev' });
    const { rooms } = await call(d, 'rooms:list');
    const codes = rooms.map((r: { code: string }) => r.code);
    expect(codes).toContain(pub);
    expect(codes).not.toContain(priv);
    expect(codes).not.toContain(full);
    expect(rooms.find((r: { code: string }) => r.code === pub)).toEqual({ code: pub, name: 'Open table', players: 1, capacity: 2, host: 'Asha' });
  });

  it('spectators may watch public rooms only, and never get a hand', async () => {
    const a = await connect(), s = await connect();
    const priv = (await call(a, 'room:create', { name: 'Asha', settings: settings() })).code;
    expect(await call(s, 'room:join', { code: priv, name: 'Watcher', spectator: true })).toEqual({ ok: false, error: 'spectators_closed' });
    const pub = (await call(a, 'room:create', { name: 'Asha', settings: settings({ isPublic: true }) })).code;
    expect(await call(s, 'room:join', { code: pub, name: 'Watcher', spectator: true })).toEqual({ ok: true });
    await call(a, 'host:bot', { seat: 1, on: true });
    expect(await call(a, 'host:start')).toEqual({ ok: true });
    await until(() => !!s.game);
    expect(s.game!.seat).toBeNull();
    expect(s.game!.hand).toBeNull();
  });
});

describe('server-authoritative play', () => {
  async function twoPlayerGame() {
    const a = await connect(), b = await connect();
    const { code } = await call(a, 'room:create', { name: 'Asha', settings: settings() });
    await call(b, 'room:join', { code, name: 'Ben' });
    await call(a, 'host:start');
    await until(() => !!a.game && !!b.game);
    return { a, b, code };
  }

  it('each player gets only their own hand; the deck and other hands are never sent', async () => {
    const { a, b } = await twoPlayerGame();
    await playOne(a); // play
    await playOne(a); // draw
    await until(() => b.updates.length >= 3);
    for (const c of [a, b])
      for (const u of c.updates) {
        expect(u.hand!.length).toBeLessThanOrEqual(7);
        const json = JSON.stringify(u.state);
        expect(json).not.toMatch(/"hand"\s*:\s*\[/);
        expect(json).not.toMatch(/"deck"\s*:/);
        expect(u.state.players.every((p) => !('hand' in p))).toBe(true);
      }
    // A's draw event tells B a card was drawn, but not which.
    const drawEvent = b.updates.find((u) => u.event?.type === 'draw');
    expect(drawEvent?.event).toEqual({ type: 'draw', seat: 0 });
    expect(a.game!.hand).not.toEqual(b.game!.hand);
  });

  it('rejects out-of-turn, illegal and malformed moves', async () => {
    const { a, b } = await twoPlayerGame();
    expect(await call(b, 'game:play', { handIndex: 0, cell: 1 })).toEqual({ ok: false, error: 'not_your_turn' });
    expect(await call(a, 'game:play', { handIndex: 0, cell: 0 })).toEqual({ ok: false, error: 'illegal_cell' });
    expect(await call(a, 'game:play', { handIndex: 9, cell: 1 })).toEqual({ ok: false, error: 'bad_card' });
    expect(await call(a, 'game:play', { handIndex: '0', cell: 1 })).toEqual({ ok: false, error: 'bad_request' });
    expect(await call(a, 'game:play', { handIndex: 0, cell: 100 })).toEqual({ ok: false, error: 'bad_request' });
    expect(await call(a, 'game:draw')).toEqual({ ok: false, error: 'nothing_to_draw' });
    await playOne(a);
    expect(a.game!.state.mustDraw).toBe('end');
    expect(await call(a, 'game:play', { handIndex: 0, cell: 1 })).toEqual({ ok: false, error: 'must_draw' });
    expect(await call(b, 'game:draw')).toEqual({ ok: false, error: 'not_your_turn' });
  });

  it('gives a reconnecting player the same seat and hand', async () => {
    const { a, b } = await twoPlayerGame();
    const hand = a.game!.hand;
    a.s.disconnect();
    await until(() => b.room?.seats[0].kind === 'human' && !(b.room.seats[0] as { connected: boolean }).connected);
    const back = await connect(a.token);
    await until(() => !!back.game);
    expect(back.playerId).toBe(a.playerId);
    expect(back.game!.seat).toBe(0);
    expect(back.game!.hand).toEqual(hand);
    await until(() => (b.room!.seats[0] as { connected: boolean }).connected);
  });

  it('a person playing against computers finishes a full game with a valid result', async () => {
    const a = await connect();
    await call(a, 'room:create', { name: 'Asha', settings: settings({ count: 3, teams: 3 }) });
    await call(a, 'host:bot', { seat: 1, on: true });
    await call(a, 'host:bot', { seat: 2, on: true });
    expect(await call(a, 'host:start')).toEqual({ ok: true });
    await until(() => !!a.game);
    for (let i = 0; i < 20000 && !a.game!.state.over; i++) {
      await until(() => a.game!.state.over || a.game!.state.turn === 0);
      if (a.game!.state.over) break;
      const v = a.game!.state.version;
      await playOne(a);
      await until(() => a.game!.state.version > v);
    }
    expect(a.game!.state.over).toBe(true);
    // A 3-side game ends with a winner, or in a draw once the board is full.
    const st = a.game!.state;
    if (st.winner === null) expect(boardFull(st)).toBe(true);
    else expect([0, 1, 2]).toContain(st.winner);
    await until(() => a.room?.status === 'finished');
    expect(await call(a, 'host:rematch')).toEqual({ ok: true });
    await until(() => a.room?.status === 'playing');
  }, 120_000);

  it('a player who leaves mid-game is replaced by the computer', async () => {
    const { a, b } = await twoPlayerGame();
    expect(await call(b, 'room:leave')).toEqual({ ok: true });
    await until(() => a.room?.seats[1].kind === 'bot');
    await playOne(a);
    await playOne(a);
    await until(() => a.updates.some((u) => u.event?.seat === 1) && a.game!.state.turn === 0); // the computer took Ben's turn
    expect(a.game!.cpu).toEqual([false, true]);
  });
});

describe('turn timer', () => {
  async function vsComputer(turnTimer: boolean): Promise<Client> {
    const a = await connect();
    await call(a, 'room:create', { name: 'Asha', settings: settings({ turnTimer }) });
    await call(a, 'host:bot', { seat: 1, on: true });
    expect(await call(a, 'host:start')).toEqual({ ok: true });
    await until(() => !!a.game);
    return a;
  }

  it('sends no clock when the timer is off', async () => {
    const a = await vsComputer(false);
    expect(a.game!.clock).toBeNull();
  });

  it('plays for an idle person when the play clock runs out, and no card is lost', async () => {
    const a = await vsComputer(true);
    expect(a.game!.state.turn).toBe(0);
    expect(a.game!.clock).toMatchObject({ seat: 0, phase: 'play', totalMs: 300 });
    expect(a.game!.clock!.msLeft).toBeGreaterThan(200);
    await until(() => a.updates.some((u) => u.event?.timedOut && u.event.seat === 0));
    const auto = a.updates.find((u) => u.event?.timedOut)!;
    expect(['play', 'swapDead', 'pass']).toContain(auto.event!.type);
    await until(() => a.game!.state.turn === 0 && a.game!.state.version > auto.state.version);
    expect(a.game!.hand!.length).toBe(7);
    expect(a.game!.clock).toMatchObject({ seat: 0, phase: 'play' });
  });

  it('draws for a person who played but did not tap the deck', async () => {
    const a = await vsComputer(true);
    const hand = a.game!.hand!, team = a.game!.state.players[0].team;
    const i = hand.findIndex((c) => targets(a.game!.state, c, team).length > 0);
    const v = a.game!.state.version;
    expect((await call(a, 'game:play', { handIndex: i, cell: targets(a.game!.state, hand[i], team)[0] })).ok).toBe(true);
    await until(() => a.game!.state.version > v);
    expect(a.game!.state.mustDraw).toBe('end');
    expect(a.game!.clock).toMatchObject({ seat: 0, phase: 'draw', totalMs: 150 });
    await until(() => a.updates.some((u) => u.event?.type === 'draw' && u.event.timedOut));
    await until(() => a.game!.state.turn === 0);
    expect(a.game!.hand!.length).toBe(7);
  });
});

describe('chat and reactions', () => {
  async function room() {
    const a = await connect(), b = await connect();
    const { code } = await call(a, 'room:create', { name: 'Asha', settings: settings() });
    await call(b, 'room:join', { code, name: 'Ben' });
    await until(() => b.room?.seats[1].kind === 'human');
    return { a, b, code };
  }

  it('delivers messages to everyone, trimmed, cut to 200 characters, with bad words hidden', async () => {
    const { a, b } = await room();
    expect(await call(a, 'chat:send', { text: '  hello   <b>there</b>  ' })).toEqual({ ok: true });
    await until(() => b.chat.length === 1 && a.chat.length === 1);
    expect(b.chat[0]).toMatchObject({ name: 'Asha', text: 'hello <b>there</b>', team: 0 });
    expect(await call(b, 'chat:send', { text: 'x'.repeat(300) })).toEqual({ ok: true });
    await call(b, 'chat:send', { text: 'what the fuck' });
    await until(() => a.chat.length === 3);
    expect(a.chat[1].text.length).toBe(200);
    expect(a.chat[2].text).toBe('what the ****');
    expect(await call(a, 'chat:send', { text: '' })).toEqual({ ok: false, error: 'bad_request' });
    expect(await call(a, 'chat:send', { text: '   ' })).toEqual({ ok: false, error: 'bad_request' });
  });

  it('sends recent chat to someone who joins later', async () => {
    const p = await connect();
    const { code } = await call(p, 'room:create', { name: 'Priya', settings: settings({ isPublic: true }) });
    await call(p, 'chat:send', { text: 'welcome' });
    const w = await connect();
    expect(await call(w, 'room:join', { code, name: 'Watcher', spectator: true })).toEqual({ ok: true });
    await until(() => !!w.history);
    expect(w.history!.map((m) => m.text)).toEqual(['welcome']);
  });

  it('limits chat to 5 messages per 10 seconds per player', async () => {
    const { a } = await room();
    const results = [];
    for (let i = 0; i < 7; i++) results.push((await call(a, 'chat:send', { text: 'm' + i })).ok);
    expect(results).toEqual([true, true, true, true, true, false, false]);
  });

  it('the host can mute a player; others cannot', async () => {
    const { a, b } = await room();
    expect(await call(b, 'host:mute', { playerId: a.playerId, on: true })).toEqual({ ok: false, error: 'not_host' });
    expect(await call(a, 'host:mute', { playerId: b.playerId, on: true })).toEqual({ ok: true });
    await until(() => !!b.room?.muted.includes(b.playerId));
    expect(await call(b, 'chat:send', { text: 'hi' })).toEqual({ ok: false, error: 'muted' });
    expect(await call(a, 'host:mute', { playerId: b.playerId, on: false })).toEqual({ ok: true });
    expect(await call(b, 'chat:send', { text: 'hi again' })).toEqual({ ok: true });
  });

  it('broadcasts reactions from the fixed set, one every 3 seconds per player', async () => {
    const { a, b } = await room();
    expect(await call(a, 'chat:react', { emoji: '🎉' })).toEqual({ ok: true });
    await until(() => b.reactions.length === 1);
    expect(b.reactions[0]).toMatchObject({ playerId: a.playerId, name: 'Asha', seat: 0, emoji: '🎉' });
    expect(await call(a, 'chat:react', { emoji: '😂' })).toEqual({ ok: false, error: 'rate_limited' });
    expect(await call(b, 'chat:react', { emoji: '💩' })).toEqual({ ok: false, error: 'bad_request' });
    expect(await call(b, 'chat:react', { emoji: '👏' })).toEqual({ ok: true });
  });
});

describe('rate limits', () => {
  it('limits room creation per address with the default limits', async () => {
    const strict = createApp({ port: 0, origins: [], production: false, clientDir: null, trustProxy: 0 });
    await new Promise<void>((r) => strict.http.listen(0, r));
    const s: C = ioc(`http://localhost:${(strict.http.address() as AddressInfo).port}`, { transports: ['websocket'], forceNew: true });
    const results: boolean[] = [];
    for (let i = 0; i < 7; i++)
      results.push(await new Promise<boolean>((r) => s.emit('room:create', { name: 'Asha', settings: settings() }, (res) => r(res.ok))));
    expect(results).toEqual([true, true, true, true, true, false, false]);
    s.disconnect();
    await strict.game.shutdown();
    await new Promise((r) => strict.http.close(r));
  });
});
