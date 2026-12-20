import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as ioc, type Socket } from 'socket.io-client';
import { targets, type ClientToServerEvents, type GameUpdate, type RoomInfo, type RoomSettings, type ServerToClientEvents } from '@sequence/shared';
import { createApp, type App } from '../src/app.js';

process.env.LOG_SILENT = '1';

type C = Socket<ServerToClientEvents, ClientToServerEvents>;
interface Client { s: C; token: string; playerId: string; room: RoomInfo | null; game: GameUpdate | null }

let app: App, url: string;
const clients: Client[] = [];
const AWAY = 400, GRACE = 80;

beforeAll(async () => {
  const many: [number, number] = [100_000, 1000];
  app = createApp({ port: 0, origins: [], production: false, clientDir: null, trustProxy: 0 }, {
    botDelay: 1,
    awayMs: AWAY,
    graceMs: GRACE,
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
  const c: Client = { s, token: '', playerId: '', room: null, game: null };
  s.on('room:state', (r) => (c.room = r));
  s.on('game:update', (g) => (c.game = g));
  await new Promise<void>((resolve) => s.once('session', (p) => { c.token = p.token; c.playerId = p.playerId; resolve(); }));
  clients.push(c);
  return c;
}
const call = (c: Client, event: string, ...args: unknown[]): Promise<any> =>
  new Promise((resolve) => (c.s.emit as (...a: unknown[]) => void)(event, ...args, resolve));
const until = async (cond: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};
const settings = (over: Partial<RoomSettings> = {}): RoomSettings => ({ name: 'Away room', count: 2, teams: 2, isPublic: true, turnTimer: false, botLevel: 1, ...over });
const human = (c: Client, i: number) => c.room!.seats[i] as { kind: string; connected: boolean; away: boolean };

async function game() {
  const a = await connect(), b = await connect();
  const { code } = await call(a, 'room:create', { name: 'Asha', settings: settings() });
  await call(b, 'room:join', { code, name: 'Ben' });
  await call(a, 'host:start');
  await until(() => !!a.game && !!b.game);
  return { a, b, code };
}

/** Plays Asha's (seat 0) turn: a card, then the draw. */
async function playTurn(a: Client) {
  const v = a.game!.state, hand = a.game!.hand!;
  const i = hand.findIndex((c) => targets(v, c, 0).length > 0);
  await call(a, 'game:play', { handIndex: i, cell: targets(v, hand[i], 0)[0] });
  await until(() => !!a.game!.state.mustDraw);
  await call(a, 'game:draw');
}

describe('dropped players', () => {
  it('holds the seat while the computer plays the dropped player\'s turns, then shows them as away', async () => {
    const { a, b } = await game();
    b.s.disconnect();
    await until(() => human(a, 1).kind === 'human' && !human(a, 1).connected);
    expect(human(a, 1).away).toBe(false);
    expect(a.game!.offline).toEqual([false, true]);
    await playTurn(a);
    const v = a.game!.state.version;
    // Ben's turn is played for him after the short grace time.
    await until(() => a.game!.state.turn === 0 && a.game!.state.version > v && a.game!.event?.seat === 1);
    await until(() => human(a, 1).away, AWAY + 1000);
    // He comes back to the same seat and is no longer away.
    const back = await connect(b.token);
    await until(() => !!back.game && back.game.seat === 1);
    await until(() => human(a, 1).connected && !human(a, 1).away);
    expect(a.game!.offline).toEqual([false, false]);
  });

  it('a quick reload inside the grace time does not lose the turn', async () => {
    const { a, b } = await game();
    await playTurn(a);
    await until(() => a.game!.state.turn === 1);
    const v = a.game!.state.version;
    b.s.disconnect();
    const back = await connect(b.token);
    await until(() => !!back.game);
    await new Promise((r) => setTimeout(r, GRACE + 100));
    expect(back.game!.state.turn).toBe(1);
    expect(back.game!.state.version).toBe(v);
  });

  it('the host can give an away seat to the computer, but not before it is away', async () => {
    const { a, b } = await game();
    b.s.disconnect();
    await until(() => !human(a, 1).connected);
    expect(await call(a, 'host:bot', { seat: 1, on: true })).toEqual({ ok: false, error: 'game_started' });
    await until(() => human(a, 1).away, AWAY + 1000);
    expect(await call(a, 'host:bot', { seat: 1, on: true })).toEqual({ ok: true });
    await until(() => a.room!.seats[1].kind === 'bot');
    expect(a.game!.cpu).toEqual([false, true]);
    // Ben can come back, but only to watch.
    const back = await connect(b.token);
    await until(() => !!back.room);
    expect(back.room!.you.seat).toBeNull();
    expect(back.game!.hand).toBeNull();
  });

  it('the host can seat a watcher in an away seat, who then gets that hand', async () => {
    const { a, b, code } = await game();
    const w = await connect();
    expect(await call(w, 'room:join', { code, name: 'Wren', spectator: true })).toEqual({ ok: true });
    b.s.disconnect();
    await until(() => human(a, 1).away, AWAY + 1000);
    expect(await call(a, 'host:move', { playerId: w.playerId, seat: 1 })).toEqual({ ok: true });
    await until(() => w.game?.seat === 1 && !!w.game.hand);
    expect(w.game!.hand!.length).toBeGreaterThan(0);
  });

  it('an away host hands the room to a player who is here', async () => {
    const { a, b } = await game();
    a.s.disconnect();
    await until(() => b.room!.hostId === b.playerId, AWAY + 1000);
    expect(b.room!.you.isHost).toBe(true);
  });
});
