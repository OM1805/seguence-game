/** Regression tests for the pre-deploy security audit fixes. */
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { io as ioc, type Socket } from 'socket.io-client';
import { WATCHERS_MAX } from '@sequence/shared';
import { createApp, type App } from '../src/app.js';
import { clientIp, originAllowed } from '../src/game-server.js';
import { Room } from '../src/room.js';

process.env.LOG_SILENT = '1';

const apps: App[] = [];
const socks: Socket[] = [];
afterEach(async () => {
  socks.splice(0).forEach((s) => s.disconnect());
  for (const a of apps.splice(0)) {
    await a.game.shutdown();
    await new Promise((r) => a.http.close(r));
  }
});

async function start(opts: Parameters<typeof createApp>[1] = {}, production = false): Promise<string> {
  const app = createApp({ port: 0, origins: ['https://friend.example'], production, clientDir: null, trustProxy: 1 }, opts);
  apps.push(app);
  await new Promise<void>((r) => app.http.listen(0, r));
  return `http://localhost:${(app.http.address() as AddressInfo).port}`;
}

/** Resolves 'ok' once the server sends a session, or the connect error message. */
function tryConnect(url: string, headers: Record<string, string> = {}): Promise<string> {
  const s = ioc(url, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: headers });
  socks.push(s);
  return new Promise((resolve) => {
    s.once('session' as never, () => resolve('ok'));
    s.once('connect_error', (e) => resolve(e.message));
  });
}

describe('client address behind a proxy', () => {
  it('uses the address our proxy added, not ones the client wrote', () => {
    expect(clientIp('9.9.9.9, 1.2.3.4', '10.0.0.1', 1)).toBe('1.2.3.4');
    expect(clientIp('1.2.3.4', '10.0.0.1', 1)).toBe('1.2.3.4');
    expect(clientIp(undefined, '10.0.0.1', 1)).toBe('10.0.0.1');
    expect(clientIp('1.2.3.4', '10.0.0.1', 0)).toBe('10.0.0.1');
  });

  it('keeps separate rate limits for different visitors behind the same proxy', async () => {
    const url = await start({ maxSocketsPerIp: 2 });
    expect(await tryConnect(url, { 'x-forwarded-for': '1.1.1.1' })).toBe('ok');
    expect(await tryConnect(url, { 'x-forwarded-for': '1.1.1.1' })).toBe('ok');
    expect(await tryConnect(url, { 'x-forwarded-for': '1.1.1.1' })).toBe('rate_limited');
    // Another visitor is not blocked, and writing a fake first address doesn't help.
    expect(await tryConnect(url, { 'x-forwarded-for': '2.2.2.2' })).toBe('ok');
    expect(await tryConnect(url, { 'x-forwarded-for': '7.7.7.7, 1.1.1.1' })).toBe('rate_limited');
  });
});

describe('connection limits', () => {
  it('caps new connections per address per minute', async () => {
    const url = await start({ rateLimits: { connect: [3, 60_000] } });
    const got: string[] = [];
    for (let i = 0; i < 4; i++) {
      got.push(await tryConnect(url));
      socks.splice(0).forEach((s) => s.disconnect());
    }
    expect(got).toEqual(['ok', 'ok', 'ok', 'rate_limited']);
  });
});

describe('origin check', () => {
  it('allows the game site itself, listed sites and non-browser clients only', () => {
    expect(originAllowed('https://game.example', 'game.example', [])).toBe(true);
    expect(originAllowed('https://friend.example', 'game.example', ['https://friend.example'])).toBe(true);
    expect(originAllowed(undefined, 'game.example', [])).toBe(true);
    expect(originAllowed('https://evil.example', 'game.example', [])).toBe(false);
    expect(originAllowed('not a url', 'game.example', [])).toBe(false);
  });

  it('refuses a socket opened from another website', async () => {
    const url = await start();
    expect(await tryConnect(url, { origin: 'https://evil.example' })).not.toBe('ok');
    expect(await tryConnect(url, { origin: 'https://friend.example' })).toBe('ok');
    expect(await tryConnect(url, { origin: url })).toBe('ok');
  });
});

describe('watchers', () => {
  it(`allows at most ${WATCHERS_MAX} watchers in a room`, () => {
    const room = new Room('ABCDEF', { name: 'T', count: 2, teams: 2, isPublic: true, turnTimer: false, botLevel: 1 }, { id: 'h', name: 'Host' }, {
      rng: Math.random,
      botDelay: 60_000,
      isConnected: () => true,
      onChange: () => {},
    });
    for (let i = 0; i < WATCHERS_MAX; i++) expect(room.join(`w${i}`, `Watcher ${i}`, true)).toBeNull();
    expect(room.join('late', 'Late', true)).toBe('room_full');
    room.close();
  });
});

describe('security headers', () => {
  it('sends a content security policy and related headers', async () => {
    const url = await start({}, true);
    const res = await fetch(`${url}/health`);
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });
});
