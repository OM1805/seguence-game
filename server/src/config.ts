/** Settings from environment variables. */
import { fileURLToPath } from 'node:url';

/** The built client next to this server bundle (server/dist → client/dist). */
const DEFAULT_CLIENT_DIR = fileURLToPath(new URL('../../client/dist', import.meta.url));
export interface Config {
  port: number;
  /** Allowed browser origins for Socket.IO (comma-separated ORIGIN). Empty = same origin only. */
  origins: string[];
  production: boolean;
  /** Proxies in front of the server (TRUST_PROXY, default 1 for Render). 0 = use the socket address. */
  trustProxy: number;
  /** Folder with the built client to serve (CLIENT_DIR, default client/dist). Skipped if it has no index.html. */
  clientDir: string | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be a port number');
  const trustProxy = Number(env.TRUST_PROXY || 1);
  if (!Number.isInteger(trustProxy) || trustProxy < 0 || trustProxy > 5) throw new Error('TRUST_PROXY must be 0-5');
  return {
    port,
    trustProxy,
    origins: (env.ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    production: env.NODE_ENV === 'production',
    clientDir: env.CLIENT_DIR || DEFAULT_CLIENT_DIR,
  };
}
