'use strict';
// Tiny matchmaker. Tells a player which game server to connect to. No dependencies.
// SERVERS="A=https://mystery-manor-server.onrender.com,B=https://another.onrender.com"   (letter = that server's SERVER_ID)
// CAP = soft player cap per game server (default 150)
const http = require('http');
const PORT = process.env.PORT || 8081;
const CAP = +process.env.CAP || 150;
const servers = (process.env.SERVERS || '').split(',').map(s => s.trim()).filter(Boolean).map(s => {
  const [id, url] = s.split('='); return { id: id.trim().toUpperCase().slice(0, 1), url: url.trim().replace(/\/$/, ''), ok: false, players: 0, rooms: 0, open: [], seen: 0 };
});

async function poll(s) {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(s.url + '/status', { signal: ctl.signal }); clearTimeout(t);
    const j = await r.json(); Object.assign(s, { ok: true, players: j.players, rooms: j.rooms, open: j.open || [], seen: Date.now() });
  } catch (e) { s.ok = false; }
}
const pollAll = () => Promise.all(servers.map(poll));
setInterval(pollAll, 5000); pollAll();

const wsUrl = u => u.replace(/^http/, 'ws');
function pickPublic() {            // prefer the fullest open room, then the emptiest server
  const live = servers.filter(s => s.ok && s.players < CAP);
  const withOpen = live.filter(s => s.open.length).sort((a, b) => Math.max(...b.open) - Math.max(...a.open));
  if (withOpen.length) return withOpen[0];
  return pickNew();
}
function pickNew() {
  const live = servers.filter(s => s.ok && s.players < CAP).sort((a, b) => a.players - b.players);
  if (live.length) return live[0];
  const asleep = servers.filter(s => !s.ok);     // maybe waking up: send them there
  return asleep[0] || null;
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (u.pathname === '/assign') { const s = u.searchParams.get('mode') === 'new' ? pickNew() : pickPublic(); return s ? send(200, { server: wsUrl(s.url), id: s.id }) : send(503, { error: 'All servers are full. Try again soon.' }); }
  if (u.pathname === '/route') {
    const code = (u.searchParams.get('code') || '').toUpperCase(); const s = servers.find(x => x.id === code[0]);
    return s ? send(200, { server: wsUrl(s.url), id: s.id }) : send(404, { error: 'Unknown room code.' });
  }
  if (u.pathname === '/stats') return send(200, { servers: servers.map(s => ({ id: s.id, ok: s.ok, players: s.players, rooms: s.rooms })), totalPlayers: servers.reduce((a, s) => a + s.players, 0) });
  res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('Mystery Manor matchmaker OK\n');
});
if (require.main === module) server.listen(PORT, () => console.log('matchmaker on', PORT, 'servers:', servers.map(s => s.id + '=' + s.url).join(' ')));
module.exports = { server, servers, pollAll };
