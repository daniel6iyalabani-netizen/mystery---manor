# Mystery Manor (online)

A browser murder-mystery game. Original game, not affiliated with Roblox. Play with friends via a 4-letter room code (up to 8 players, empty seats are filled by bots).

- `docs/` the game (GitHub Pages serves this)
- `server/` the game server (Node + `ws`, runs on Render)
- `tools/export-maps.js` regenerates `server/data/maps.json` if you change a map

## 1. Put the game online (GitHub Pages)
1. Repo **Settings > Pages**.
2. Source: **Deploy from a branch**. Branch **main**, folder **/docs**. Save.
3. After a minute your game is at `https://daniel6iyalabani-netizen.github.io/mystery---manor/`.

## 2. Start the server (Render, free)
1. Sign up at render.com with your GitHub account.
2. **New > Blueprint**, pick this repo. Render reads `render.yaml`. Click **Apply**.
3. When it's live, copy its URL, e.g. `https://mystery-manor-server.onrender.com`.
4. Edit `docs/config.js` on GitHub: set `server: 'wss://mystery-manor-server.onrender.com'` (use your URL, `wss://` instead of `https://`). Commit.
5. Optional but recommended: in Render > Environment add `ALLOWED_ORIGINS` = `https://daniel6iyalabani-netizen.github.io` so other sites can't use your server.

The free Render plan sleeps after ~15 minutes without visitors. The first player waits up to a minute for it to wake.

## Play
Open the Pages link, **PLAY ONLINE**, **CREATE ROOM**, send the 4-letter code to friends, host presses **START**.

## Test the server logic
`cd server && npm install && npm test` (the test uses fake clients, no network).

## Known limits of step 1
- Cosmetics are trusted from the client (a modified client could equip items it doesn't own). Accounts and server-side inventory are a later step.
- Movement is client-reported but speed/position-checked by the server. Combat, roles, coins and bots are server-side. There is no lag compensation yet.
- One server instance holds all rooms in memory. Thousands of players means several instances plus a matchmaker (later step).

## Scaling to many servers (matchmaker)
One game server holds roughly 200 players at once on the free plan (see `server/loadtest.js`). To go beyond that:
1. Deploy more copies of `server/` on Render. Give each an env var `SERVER_ID` = one letter (A, B, C...). Room codes then start with that letter.
2. Deploy `matchmaker/` (Node, no dependencies, start command `npm start`) with env var
   `SERVERS` = `A=https://server-a.onrender.com,B=https://server-b.onrender.com` (letter = that server's SERVER_ID).
   Optional `CAP` = soft player limit per server (default 150).
3. In `docs/config.js` set `matchmaker: 'https://your-matchmaker.onrender.com'`.

FIND A GAME then goes to the server with the fullest open room (or the emptiest server), and a room code is routed by its first letter. `GET /stats` on the matchmaker shows load. Tests: `cd matchmaker && npm test`.
