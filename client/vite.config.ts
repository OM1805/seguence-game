import { defineConfig } from 'vite';

export default defineConfig({
  build: { target: 'es2020', outDir: 'dist', emptyOutDir: true },
  // In development the game server runs separately on port 3000 (npm run dev:server).
  server: { proxy: { '/socket.io': { target: 'http://localhost:3000', ws: true } } },
});
