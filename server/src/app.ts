/** HTTP side: health check, the built client, and share links (/r/CODE). */
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join, resolve } from 'node:path';
import express, { type RequestHandler } from 'express';
import type { Config } from './config.js';
import { createGameServer, type GameServer, type GameServerOptions } from './game-server.js';

export interface App {
  http: Server;
  game: GameServer;
}

export function createApp(cfg: Config, gameOpts: Partial<GameServerOptions> = {}): App {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', cfg.trustProxy);
  app.use(securityHeaders(cfg.production));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, rooms: game.rooms.size(), uptime: Math.round(process.uptime()) });
  });

  const dir = cfg.clientDir ? resolve(cfg.clientDir) : null;
  if (dir && existsSync(join(dir, 'index.html'))) {
    app.use(
      express.static(dir, {
        index: 'index.html',
        // Built files in /assets have a content hash in their name, so they can be kept for a year.
        // Everything else (index.html, privacy.html) is checked again on each visit so updates show at once.
        setHeaders: (res, path) =>
          res.setHeader('Cache-Control', cfg.production && /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'),
      }),
    );
    app.get('/r/:code', (_req, res) => res.sendFile(join(dir, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));
  }

  const http = createServer(app);
  const game = createGameServer(http, { origins: cfg.origins, trustProxy: cfg.trustProxy, ...gameOpts });
  return { http, game };
}

/**
 * Browser security headers. Scripts only from this site; inline styles are allowed because
 * the game sets positions and colours in style attributes. Fonts come from Google Fonts.
 */
function securityHeaders(production: boolean): RequestHandler {
  return (req, res, next) => {
    const host = req.headers.host ?? '';
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        'font-src https://fonts.gstatic.com',
        "img-src 'self' data:",
        // The game's own Socket.IO connection (some browsers don't count ws(s): as 'self').
        `connect-src 'self'${/^[\w.:-]+$/.test(host) ? ` wss://${host} ws://${host}` : ''}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
      ].join('; '),
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (production) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    next();
  };
}
