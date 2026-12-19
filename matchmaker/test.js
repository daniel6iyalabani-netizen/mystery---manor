'use strict';
const http = require('http');
const mk = (port, status) => new Promise(r => { const s = http.createServer((q, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(status)); }); s.listen(port, () => r(s)); });
const get = (port, p) => new Promise((res, rej) => http.get({ port, path: p }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res({ code: r.statusCode, body: JSON.parse(b || 'null') })); }).on('error', rej));
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } };
(async () => {
  const A = await mk(9101, { id: 'A', rooms: 5, players: 40, open: [3, 7] });
  const B = await mk(9102, { id: 'B', rooms: 1, players: 2, open: [] });
  process.env.SERVERS = 'A=http://127.0.0.1:9101,B=http://127.0.0.1:9102,C=http://127.0.0.1:9103'; process.env.PORT = 9100; process.env.CAP = 50;
  const mm = require('./index.js'); mm.server.listen(9100); await mm.pollAll();
  let r = await get(9100, '/assign'); assert(r.body.id === 'A', 'public goes to the fullest open room (A), got ' + r.body.id);
  r = await get(9100, '/assign?mode=new'); assert(r.body.id === 'B', 'new room goes to emptiest server (B), got ' + r.body.id);
  r = await get(9100, '/route?code=BQRS'); assert(r.body.id === 'B' && r.body.server.startsWith('ws://'), 'code B... routes to B');
  r = await get(9100, '/route?code=ZZZZ'); assert(r.code === 404, 'unknown code 404');
  mm.servers[0].players = 60; mm.servers[1].players = 60;   // both over the cap
  r = await get(9100, '/assign'); assert(r.code === 200 && r.body.id === 'C', 'full servers: falls back to the sleeping one (C) so it wakes');
  A.close(); B.close(); mm.server.close(); console.log('MATCHMAKER TESTS PASSED'); process.exit(0);
})();
