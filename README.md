# Sequence (working title)

An online multiplayer card and board game with an Indian festive look. Play against the computer or pass one phone around, or create a room, share its code and play from your own phones and laptops. English, हिंदी and ગુજરાતી.

> "Sequence" is a trademark. Choose a new name before a public launch.

## What's inside

| Folder | What it is |
|---|---|
| `shared/` | Rules engine, computer players, texts in 3 languages, socket message types. No DOM, no network. |
| `server/` | Node + Express + Socket.IO. Holds every game, checks every move, runs the computer players and turn timer. |
| `client/` | Vite + TypeScript (no framework). The game screens. `public/privacy.html` is the privacy page. |

The server is authoritative: players only send intents ("play this card here"), the server checks them, and each player only ever receives their own hand. Rooms live in memory (behind a small `RoomStore` interface), so a restart closes all rooms.

## Run it on your computer

Needs Node.js 20.19+ or 22.12+.

```bash
npm install
npm run build
npm start            # http://localhost:3000
```

For development with live reload, run `npm run dev:server` and `npm run dev` in two terminals (the client dev server is on http://localhost:5173 and talks to the game server on port 3000).

## Checks

```bash
npm run lint         # ESLint
npm run typecheck    # TypeScript, all packages
npm test             # rules, 4,000 computer-only games, server tests (about a minute)
SIM_GAMES=50 npm test   # quicker
```

GitHub Actions runs lint, typecheck, tests and build on every push (`.github/workflows/ci.yml`).

## Settings (environment variables)

See `.env.example`. None of them are secret.

| Name | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | Port to listen on. Render sets it. |
| `NODE_ENV` | (none) | Set to `production` online. |
| `ORIGIN` | (empty) | Extra websites allowed to connect, comma-separated. Empty = only the game's own site. |
| `TRUST_PROXY` | 1 | How many proxies sit in front of the server (Render: 1). Used to find each player's real address for rate limits. |
| `CLIENT_DIR` | `client/dist` | Folder with the built client. |

## Deploy on Render

One Render "Web Service" serves both the game server and the game pages.

1. Put this code in a GitHub repository.
2. On https://dashboard.render.com choose **New → Web Service** and pick the repository.
3. Settings:
   - **Language / Runtime:** Node
   - **Build Command:** `npm ci --include=dev && npm run build`
   - **Start Command:** `npm start`
   - **Instance type:** Free (to start)
   - **Environment variable:** `NODE_ENV` = `production`
   - **Health Check Path** (Advanced): `/health`
4. Create the service. When the log says `listening`, open the `https://….onrender.com` address it shows.

Notes:
- `--include=dev` is needed because the build tools (Vite, TypeScript, esbuild) are dev dependencies and npm skips them when `NODE_ENV=production`.
- Render provides HTTPS and WebSockets.
- Free services sleep after 15 minutes without visitors and take about a minute to wake up. A restart or new deploy closes all open rooms (players see "the server is restarting").
- Every push to the repository redeploys automatically.

## Privacy

Nicknames, rooms and chat are kept only in server memory and disappear when a room closes. Logs never contain chat text, cards or session keys. Details: `client/public/privacy.html`.
