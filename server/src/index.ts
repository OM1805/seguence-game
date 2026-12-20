import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { log } from './log.js';

const cfg = loadConfig();
const { http, game } = createApp(cfg);

http.listen(cfg.port, () => log('listening', { port: cfg.port, production: cfg.production }));

let stopping = false;
async function stop(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log('shutting_down', { signal });
  await game.shutdown();
  http.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => void stop('SIGTERM'));
process.on('SIGINT', () => void stop('SIGINT'));
