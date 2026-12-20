'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { Room, loadMaps, cleanName, okItem, STATS } = require('./room');

loadMaps(JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'maps.json'), 'utf8')));

const PORT = process.env.PORT || 8080;
const ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean); // e.g. https://yourname.github.io
const MAX_ROOMS = +process.env.MAX_ROOMS || 200;
const rooms = new Map();
const SERVER_ID = (process.env.SERVER_ID || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 1);   // first letter of every room code, lets a matchmaker route codes to this server

const server = http.createServer((req, res) => {
  if (req.url && req.url.startsWith('/stats')) {
    let players = 0; for (const r of rooms.values()) players += r.clients.size;
    if (players > STATS.peakPlayers) STATS.peakPlayers = players;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ server: SERVER_ID, note: 'counts reset whenever the server restarts or sleeps', playersNow: players, roomsNow: rooms.size, ...STATS }));
  }
  if (req.url && req.url.startsWith('/status')) {
    let players = 0; const open = [];
    for (const r of rooms.values()) { players += r.clients.size; if (r.open && r.phase === 'lobby' && r.clients.size < 10) open.push(r.clients.size); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ id: SERVER_ID, rooms: rooms.size, players, open }));
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end(`Mystery Manor server OK. rooms=${rooms.size}\n`);   // Render health check + keep-alive pings
});
const wss = new WebSocketServer({ server, maxPayload: 2048 });

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
function newCode() { for (;;) { let c = SERVER_ID; for (let i = c.length; i < 4; i++) c += LETTERS[Math.floor(Math.random() * LETTERS.length)]; if (!rooms.has(c)) return c; } }

wss.on('connection', (ws, req) => {
  { let n = 0; for (const r of rooms.values()) n += r.clients.size; if (n + 1 > STATS.peakPlayers) STATS.peakPlayers = n + 1; }
  if (ORIGINS.length && !ORIGINS.includes(req.headers.origin)) { ws.close(1008, 'origin'); return; }
  let client = null, room = null, tokens = 60, alive = true;
  const send = o => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  const refill = setInterval(() => { tokens = Math.min(60, tokens + 30); }, 1000);   // ~30 msgs/sec, burst 60
  ws.on('pong', () => { alive = true; });

  ws.on('message', buf => {
    if (--tokens < 0) return;
    let m; try { m = JSON.parse(buf.toString()); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'join' && m.rejoin) {
      if (client) return;
      const rr = rooms.get(String(m.room || '').toUpperCase().slice(0, 4)); const c = rr && rr.reattach(String(m.rejoin), send);
      if (!c) return send({ t: 'err', msg: 'Could not rejoin.' });
      client = c; room = rr; return;
    }
    if (m.t === 'join') {
      if (client) return;
      let r;
      if (m.room === 'PUBLIC') {
        r = [...rooms.values()].filter(x => x.open && x.phase === 'lobby' && x.clients.size < 10).sort((a, b) => b.clients.size - a.clients.size)[0];
        if (!r) { if (rooms.size >= MAX_ROOMS) return send({ t: 'err', msg: 'Server is full. Try again later.' }); const code = newCode(); r = new Room(code, c => rooms.delete(c), true, true); rooms.set(code, r); }
      } else if (m.room) {
        r = rooms.get(String(m.room).toUpperCase().slice(0, 4));
        if (!r) return send({ t: 'err', msg: 'Room not found. Check the code.' });
      } else {
        if (rooms.size >= MAX_ROOMS) return send({ t: 'err', msg: 'Server is full. Try again later.' });
        const code = newCode(); r = new Room(code, c => rooms.delete(c), false, m.open !== false); rooms.set(code, r);
      }
      client = { id: -1, name: cleanName(m.name), kd: okItem(m.kd, 'k') ? m.kd : 'k0', gd: okItem(m.gd, 'g') ? m.gd : 'g0', pt: /^p[0-5]$/.test(m.pt) ? m.pt : 'p0', tr: /^t[0-5]$/.test(m.tr) ? m.tr : 't0', send, lv: Math.max(1, Math.min(100, Math.floor(+m.lv) || 1)) };
      const err = r.join(client);
      if (err) { client = null; if (!m.room && !r.clients.size) { r.destroy(); rooms.delete(r.code); } return send({ t: 'err', msg: err }); }
      room = r; return;
    }
    if (client && room) room.onMsg(client, m);
  });
  ws.on('close', () => { clearInterval(refill); if (client && room) { if (client.send === send) room.detach(client); } });
  ws.on('error', () => {});
  const ping = setInterval(() => { if (!alive) return ws.terminate(); alive = false; try { ws.ping(); } catch (e) {} }, 20000);
  ws.on('close', () => clearInterval(ping));
});

server.listen(PORT, () => console.log('Mystery Manor server listening on', PORT));
