'use strict';
const { Geo, clamp, WH } = require('./geometry');

const MAPS = ['manor', 'station', 'mall', 'forest', 'town', 'snow'];
const MAXC = 50, ROUND_T = 180, GRACE = 3.8, VOTE_T = 12, MAX_HUMANS = 10, SEATS = 10;
const POW = { murderer: 14, sheriff: 30, innocent: 25 };
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const BOT_NAMES = ['Mochi', 'Ziggy', 'Pixel', 'Noodle', 'Biscuit', 'Comet', 'Waffles', 'Echo', 'Pepper', 'Nova', 'Tango', 'Juno', 'Ember', 'Frost', 'Gizmo', 'Ranger'];
const cleanName = s => String(s || '').replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 12) || 'Player';
const okItem = (s, p) => typeof s === 'string' && new RegExp('^' + p + '\\d{1,2}$').test(s);
const num = (v, d = 0) => (typeof v === 'number' && isFinite(v)) ? v : d;

const MAPDATA = {};
const STATS = { since: new Date().toISOString(), rounds: 0, humanSeats: 0, maps: {}, wins: {}, peakPlayers: 0 };
function loadMaps(data) { for (const id of MAPS) MAPDATA[id] = new Geo(data[id]); }

class Room {
  constructor(code, onEmpty, isPublic = false, open = true) {
    this.isPublic = isPublic; this.open = isPublic || open; this.lobbyT = -1; this.lastLeft = -2;
    this.code = code; this.onEmpty = onEmpty;
    this.clients = new Map();      // slot id -> client { id, name, kd, gd, send(obj) }
    this.hostId = -1;
    this.phase = 'lobby';          // lobby | vote | play
    this.votes = new Map();
    this.ents = []; this.coins = []; this.projs = []; this.ev = [];
    this.nextId = 1;
    this.last = Date.now();
    this.timer = setInterval(() => this.tick(), 50);
  }
  destroy() { clearInterval(this.timer); }
  humans() { return [...this.clients.values()]; }

  // ---------- lobby ----------
  join(c) {
    if (this.phase !== 'lobby') return 'Round in progress. Try again in a minute.';
    if (this.clients.size >= MAX_HUMANS) return 'Room is full (10 players).';
    let id = 0; while (this.clients.has(id)) id++;
    c.id = id; c.lastIn = 0; c.tok = require('crypto').randomBytes(8).toString('hex'); c.gone = false; this.clients.set(id, c);
    if (this.hostId < 0) this.hostId = id;
    this.sendRoom(); return null;
  }
  // connection dropped: in a round, keep the seat for 60s (a bot plays it meanwhile) so the player can rejoin
  detach(c) {
    if (!this.clients.has(c.id)) return;
    if (this.phase === 'play' && !this.over && this.ents[c.id] && this.ents[c.id].human) {
      c.gone = true; c.goneT = 60; c.send = () => {};
      const e = this.ents[c.id]; e.human = false; e.bot = this.newBot(); e.wasHuman = true; return;
    }
    this.leave(c);
  }
  reattach(tok, send) {
    for (const c of this.clients.values()) if (c.gone && c.tok === tok) {
      c.gone = false; c.send = send; this.sendRoom();
      if (this.phase === 'play' && this.ents[c.id] && !this.over) {
        const e = this.ents[c.id]; e.human = true; e.bot = null; e.wasHuman = false; e.lastIn = Date.now(); e.fix = [+e.x.toFixed(2), +e.z.toFixed(2)];
        const roster = this.ents.map(o => ({ id: o.id, name: o.name, x: +o.x.toFixed(2), z: +o.z.toFixed(2), kd: o.kd, gd: o.gd, lv: o.lv, pt: o.pt, tr: o.tr }));
        c.send({ t: 'start', resume: true, map: this.map, hash: this.geo.hash, ents: roster, role: e.role, coins: this.coins.map(k => [k.id, k.x, k.z]), rt: this.roundT, gd: this.gunDrop ? [+this.gunDrop.x.toFixed(2), +this.gunDrop.z.toFixed(2)] : null });
      }
      return c;
    }
    return null;
  }
  leave(c) {
    if (!this.clients.has(c.id)) return;
    this.clients.delete(c.id); this.votes.delete(c.id);
    const e = this.ents[c.id];
    if (this.phase === 'play' && e) { e.human = false; e.bot = this.newBot(); e.name = e.name + '*'; }
    if (this.hostId === c.id) this.hostId = this.clients.size ? this.clients.keys().next().value : -1;
    if (!this.clients.size) { this.destroy(); this.onEmpty(this.code); return; }
    this.sendRoom();
  }
  sendRoom() {
    const players = this.humans().map(c => ({ id: c.id, name: c.name, lv: c.lv || 1 }));
    const left = this.lobbyT >= 0 ? Math.ceil(this.lobbyT) : null; this.lastLeft = left;
    for (const c of this.humans()) c.send({ t: 'room', code: this.isPublic ? 'PUBLIC' : this.code, rc: this.code, tok: c.tok, you: c.id, host: this.hostId, players, left, pub: this.isPublic, open: this.open });
  }
  bcast(o) { for (const c of this.humans()) c.send(o); }

  // ---------- messages ----------
  onMsg(c, m) {
    switch (m.t) {
      case 'open': if (c.id === this.hostId && this.phase === 'lobby' && !this.isPublic) { this.open = !!m.v; this.sendRoom(); } break;
      case 'start': if (c.id === this.hostId && this.phase === 'lobby') this.startVote(); break;
      case 'vote': if (this.phase === 'vote' && !this.voteWin && Number.isInteger(m.m) && m.m >= 0 && m.m < MAPS.length) this.votes.set(c.id, m.m); break;
      case 'in': if (this.phase === 'play') this.onInput(c, m); break;
      case 'act': if (this.phase === 'play') this.onAct(c, m); break;
      case 'chat': {   // quick chat: fixed phrases only, living players only, rate limited
        const e = this.ents[c.id], now = Date.now();
        if (this.phase === 'play' && e && e.alive && !this.over && Number.isInteger(m.i) && m.i >= 0 && m.i < 8 && now - (c.chatAt || 0) > 1500) { c.chatAt = now; this.push({ k: 'chat', i: c.id, p: m.i }); }
        break;
      }
    }
  }

  // ---------- vote ----------
  startVote() {
    this.phase = 'vote'; this.voteT = VOTE_T; this.voteWin = null; this.votes = new Map();
    this.botVotes = []; for (let i = 0; i < SEATS - this.clients.size; i++) this.botVotes.push({ t: rnd(1, 10), m: Math.floor(Math.random() * MAPS.length) });
    this.voteSent = 0;
  }
  tickVote(dt) {
    this.voteT -= dt; this.voteSent -= dt;
    const el = VOTE_T - this.voteT;
    const counts = MAPS.map(() => 0);
    for (const m of this.votes.values()) counts[m]++;
    for (const b of this.botVotes) if (el > b.t || this.voteWin !== null) counts[b.m]++;
    const allIn = this.votes.size >= this.clients.size && this.botVotes.every(b => el > b.t);
    if (this.voteWin === null && (this.voteT <= 0 || (allIn && el > 3))) {
      const mx = Math.max(...counts); this.voteWin = pick(counts.map((v, i) => v === mx ? i : -1).filter(i => i >= 0));
      this.voteEnd = 2.2; this.bcast({ t: 'vote', counts, left: 0, win: this.voteWin }); return;
    }
    if (this.voteWin !== null) { this.voteEnd -= dt; if (this.voteEnd <= 0) this.startRound(MAPS[this.voteWin]); return; }
    if (this.voteSent <= 0) { this.voteSent = 0.4; this.bcast({ t: 'vote', counts, left: this.voteT, win: null }); }
  }

  // ---------- round ----------
  newBot() { return { route: [], goal: null, reroute: 0, idle: 0, react: 0, lx: 0, lz: 0, chk: 0, mode: '', trackT: 0, wantGun: undefined }; }
  startRound(mapId) {
    STATS.rounds++; STATS.maps[mapId] = (STATS.maps[mapId] || 0) + 1; STATS.humanSeats += this.clients.size;
    this.phase = 'play'; this.map = mapId; this.geo = MAPDATA[mapId]; const G = this.geo;
    this.roundT = ROUND_T; this.grace = GRACE; this.projs = []; this.coins = []; this.gunDrop = null; this.ev = []; this.over = false;
    const roles = shuffle(['murderer', 'sheriff', ...Array(SEATS - 2).fill('innocent')]);
    const spawn = shuffle(G.nodes.map((n, i) => i)); const used = []; const names = shuffle(BOT_NAMES);
    this.ents = [];
    for (let i = 0; i < SEATS; i++) {
      let k = 0, nd; do { nd = G.nodes[spawn[(i * 7 + k++) % spawn.length]]; } while (k < 30 && used.some(u => Math.hypot(u.x - nd.x, u.z - nd.z) < 6)); used.push(nd);
      const h = this.clients.get(i);
      this.ents.push({
        id: i, human: !!h, pt: h ? (h.pt || 'p0') : 'p0', tr: h ? (h.tr || 't0') : 't0', lv: h ? (h.lv || 1) : 1 + Math.floor(Math.random() * 40), name: h ? h.name : names[i], kd: h ? h.kd : 'k' + Math.floor(Math.random() * 8), gd: h ? h.gd : 'g' + Math.floor(Math.random() * 8),
        role: roles[i], alive: true, x: nd.x, y: 0, z: nd.z, face: rnd(0, 6.28), hasGun: roles[i] === 'sheriff', coins: 0, curSpeed: 0,
        cdAtk: 0, cdThrow: 0, cdShoot: 0, cdPow: 0, knifeOutT: 0, gunOutT: 0, ghostT: 0, boostT: 0, scanT: 0, bloodT: 0, em: '', emT: 0,
        bot: h ? null : this.newBot(), fix: null, px: nd.x, pz: nd.z, lastIn: Date.now(), killer: -1
      });
    }
    for (let i = 0; i < 42; i++) this.spawnCoin();
    const roster = this.ents.map(e => ({ id: e.id, name: e.name, x: e.x, z: e.z, kd: e.kd, gd: e.gd, lv: e.lv, pt: e.pt, tr: e.tr }));
    for (const c of this.humans()) {
      const e = this.ents[c.id];
      c.send({ t: 'start', map: mapId, hash: G.hash, ents: roster, role: e.role, coins: this.coins.map(k => [k.id, k.x, k.z]), rt: this.roundT });
    }
  }
  spawnCoin() {
    const nd = pick(this.geo.nodes);
    const c = { id: this.nextId++, x: +(nd.x + rnd(-1, 1)).toFixed(2), z: +(nd.z + rnd(-1, 1)).toFixed(2) };
    this.coins.push(c); return c;
  }
  murderer() { return this.ents.find(e => e.role === 'murderer'); }
  push(ev) { this.ev.push(ev); }

  onInput(c, m) {
    const e = this.ents[c.id]; if (!e || !e.alive || !e.human) return;
    const now = Date.now(); const dt = Math.min(1, Math.max(0.02, (now - e.lastIn) / 1000)); e.lastIn = now;
    let x = num(m.x, e.x), z = num(m.z, e.z), y = clamp(num(m.y, 0), 0, 3), f = num(m.f, e.face);
    x = clamp(x, -39.4, 39.4); z = clamp(z, -39.4, 39.4);
    if (this.grace > 0) { e.fix = [e.x, e.z]; return; }
    const maxSp = 11.5 * (e.boostT > 0 ? 1.55 : 1) * 1.3 + (e.dashed ? 14 : 0);
    const allowed = maxSp * dt + 0.8; const d = Math.hypot(x - e.x, z - e.z);
    if (d > allowed) { const k = allowed / d; x = e.x + (x - e.x) * k; z = e.z + (z - e.z) * k; e.fix = [+x.toFixed(2), +z.toFixed(2)]; }
    const t = { x, z }; this.geo.resolve(t);
    if (Math.hypot(t.x - x, t.z - z) > 0.6) { e.fix = [+t.x.toFixed(2), +t.z.toFixed(2)]; }
    e.dashed = false; e.curSpeed = Math.hypot(t.x - e.x, t.z - e.z) / dt;
    e.x = t.x; e.z = t.z; e.y = y; e.face = f;
    if (e.em && e.curSpeed > 0.8) e.em = '';
  }

  onAct(c, m) {
    const e = this.ents[c.id]; if (!e || !e.alive || this.grace > 0 || this.over) return;
    const f = num(m.f, e.face);
    switch (m.a) {
      case 'emote': if (/^m\d$/.test(m.e) && e.curSpeed < 0.8) { e.em = m.e; e.emT = 6; } break;
      case 'stab': e.face = f; this.stab(e); break;
      case 'power': e.face = f; this.power(e); break;
      case 'throw': { const d = this.dir(m.d); if (d) { e.face = f; this.throwKnife(e, d); } break; }
      case 'shoot': {
        const d = this.dir(m.d); if (!d || !Array.isArray(m.o) || m.o.length < 3) break;
        const O = { x: num(m.o[0]), y: num(m.o[1]), z: num(m.o[2]) };
        if (Math.hypot(O.x - e.x, O.z - e.z) > 7.5 || Math.abs(O.y - (e.y + 1.5)) > 8) break;   // origin = third-person camera, must be near the player
        e.face = f; this.shoot(e, O, d); break;
      }
    }
  }
  dir(a) {
    if (!Array.isArray(a) || a.length < 3) return null; const x = num(a[0]), y = num(a[1]), z = num(a[2]); const l = Math.hypot(x, y, z);
    return l < 0.1 ? null : { x: x / l, y: y / l, z: z / l };
  }

  // ---------- combat (ported from the client) ----------
  stab(e) {
    if (e.role !== 'murderer' || e.cdAtk > 0 || !e.alive) return;
    e.cdAtk = 0.9; e.knifeOutT = 7; e.bloodT = 12; e.em = '';
    this.push({ k: 'atk', i: e.id, a: 'stab' });
    const fx = Math.sin(e.face), fz = Math.cos(e.face); let best = null, bd = 2.9;
    for (const o of this.ents) {
      if (o === e || !o.alive) continue; const dx = o.x - e.x, dz = o.z - e.z, d = Math.hypot(dx, dz);
      if (d < bd && (dx * fx + dz * fz) / (d || 1) > 0.2) { bd = d; best = o; }
    }
    if (best) { this.push({ k: 'feed', m: `${best.name} was stabbed` }); this.kill(best, e); }
  }
  throwKnife(e, d) {
    if (e.role !== 'murderer' || e.cdThrow > 0 || !e.alive) return;
    e.cdThrow = 3.5; e.knifeOutT = 7; e.bloodT = 12; e.em = '';
    this.push({ k: 'atk', i: e.id, a: 'throw' });
    const p = { id: this.nextId++, o: e.id, x: e.x + d.x * 0.9, y: e.y + 1.5 + d.y * 0.9, z: e.z + d.z * 0.9, vx: d.x * 36, vy: d.y * 36, vz: d.z * 36, life: 2 };
    this.projs.push(p);
    this.push({ k: 'pj', id: p.id, o: e.id, x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), vx: +p.vx.toFixed(2), vy: +p.vy.toFixed(2), vz: +p.vz.toFixed(2) });
  }
  shoot(e, O, d) {
    if (e.cdShoot > 0 || !e.alive || !e.hasGun) return;
    e.cdShoot = 0.9; e.gunOutT = 3.5; e.em = '';
    this.push({ k: 'atk', i: e.id, a: 'shoot' });
    const R = 70, tw = this.geo.segHit(O.x, O.z, O.x + d.x * R, O.z + d.z * R, true), maxS = R * tw; let best = null, bs = maxS;
    for (const o of this.ents) {
      if (o === e || !o.alive) continue;
      for (const [hy, r] of [[1.25, 0.65], [2.0, 0.38]]) {
        const px = o.x - O.x, py = o.y + hy - O.y, pz = o.z - O.z, s = px * d.x + py * d.y + pz * d.z; if (s < 0 || s > bs) continue;
        const cx = px - d.x * s, cy = py - d.y * s, cz = pz - d.z * s; if (cx * cx + cy * cy + cz * cz < r * r) { bs = s; best = o; }
      }
    }
    const A = [+(e.x + Math.sin(e.face) * 0.6).toFixed(2), +(e.y + 1.4).toFixed(2), +(e.z + Math.cos(e.face) * 0.6).toFixed(2)];
    this.push({ k: 'tr', a: A, b: [+(O.x + d.x * bs).toFixed(2), +(O.y + d.y * bs).toFixed(2), +(O.z + d.z * bs).toFixed(2)], c: e.role === 'murderer' ? 0xff4040 : 0xffffff });
    if (best) { this.push({ k: 'feed', m: `${best.name} was shot` }); this.kill(best, e); }
  }
  power(e) {
    if (e.cdPow > 0 || !e.alive) return; e.cdPow = POW[e.role]; e.em = '';
    if (e.role === 'murderer') {
      const fx = Math.sin(e.face), fz = Math.cos(e.face); const x0 = e.x, z0 = e.z; let tx = e.x, tz = e.z;
      for (let i = 0; i < 22; i++) { const nx = tx + fx * 0.5, nz = tz + fz * 0.5, t = { x: nx, z: nz }; this.geo.resolve(t); if (Math.hypot(t.x - nx, t.z - nz) > 0.04) break; tx = nx; tz = nz; }
      e.x = tx; e.z = tz; e.ghostT = 3; e.dashed = true; if (e.human) e.fix = [+tx.toFixed(2), +tz.toFixed(2)];
      this.push({ k: 'pw', i: e.id, r: 'murderer', x0: +x0.toFixed(2), z0: +z0.toFixed(2), x1: +tx.toFixed(2), z1: +tz.toFixed(2) });
    } else if (e.role === 'sheriff') { e.scanT = 4; if (e.bot) e.bot.trackT = 6; this.push({ k: 'pw', i: e.id, r: 'sheriff' }); }
    else { e.boostT = 4; this.push({ k: 'pw', i: e.id, r: 'innocent' }); }
  }
  kill(v, k) {
    if (!v.alive || this.over) return;
    v.alive = false; v.knifeOutT = 0; v.gunOutT = 0; v.em = ''; v.killer = k ? k.id : -1;
    if (v.hasGun) { v.hasGun = false; this.gunDrop = { x: v.x, z: v.z }; this.push({ k: 'gd', x: +v.x.toFixed(2), z: +v.z.toFixed(2) }); }
    if (k && k.role === 'murderer') k.bloodT = 12;
    this.lastKill = { k, v };
    this.push({ k: 'kill', v: v.id, a: k ? k.id : -1, sh: v.role === 'sheriff', vm: v.role === 'murderer' ? 1 : 0 });
    if (k && k.hasGun && v.role !== 'murderer' && k.alive && k !== v) { this.push({ k: 'feed', m: `${k.name} shot an innocent!` }); this.kill(k, null); }
    this.checkEnd();
  }
  checkEnd() {
    if (this.over) return; const m = this.murderer(); const others = this.ents.filter(e => e.role !== 'murderer' && e.alive);
    if (!m.alive) this.end('innocents', 'The murderer was eliminated.');
    else if (!others.length) this.end('murderer', 'Everyone else was eliminated.');
  }
  end(w, why) {
    STATS.wins[String(w)] = (STATS.wins[String(w)] || 0) + 1;
    this.over = true; const m = this.murderer(), s = this.ents.find(e => e.role === 'sheriff');
    // the last snapshot carries the kill events; send it first, then the end message
    this.snapshot();
    const lk = this.lastKill;
    this.bcast({ t: 'end', w, why, murderer: m.id, sheriff: s.id, killer: lk && lk.v === m && lk.k ? lk.k.id : -1, roles: this.ents.map(e => [e.id, e.role, e.coins]) });
    this.phase = 'lobby'; this.projs = []; this.coins = [];
    for (const c of [...this.clients.values()]) if (c.gone) this.leave(c);
    if (!this.clients.size) return;
    this.sendRoom();
  }

  // ---------- bots ----------
  follow(e, dt, speed) {
    const b = e.bot, G = this.geo; speed *= e.boostT > 0 ? 1.5 : 1; if (!b.goal) { e.curSpeed = 0; return; }
    b.reroute -= dt;
    if (b.reroute <= 0) {
      b.reroute = 0.7;
      if (G.segHit(e.x, e.z, b.goal.x, b.goal.z, false, 0.5) >= 1) b.route = [];
      else { const a = G.nearestNode(e.x, e.z), c = G.nearestNode(b.goal.x, b.goal.z); b.route = G.bfs(a, c).map(i => ({ x: G.nodes[i].x, z: G.nodes[i].z })); }
    }
    while (b.route.length > 1 && G.segHit(e.x, e.z, b.route[1].x, b.route[1].z, false, 0.5) >= 1) b.route.shift();
    let tgt = b.goal; while (b.route.length && Math.hypot(b.route[0].x - e.x, b.route[0].z - e.z) < 1.3) b.route.shift(); if (b.route.length) tgt = b.route[0];
    const dx = tgt.x - e.x, dz = tgt.z - e.z, d = Math.hypot(dx, dz); if (!b.route.length && d < 1.1) { e.curSpeed = 0; b.goal = null; return; }
    const mx = dx / d, mz = dz / d, px = e.x, pz = e.z; e.x += mx * speed * dt; e.z += mz * speed * dt; for (const o of this.ents) { if (o === e || !o.alive) continue; const sx = e.x - o.x, sz = e.z - o.z, sd = Math.hypot(sx, sz); if (sd < 1.6 && sd > 0.01) { e.x += sx / sd * (1.6 - sd) * dt * 3; e.z += sz / sd * (1.6 - sd) * dt * 3; } } G.resolve(e); e.curSpeed = Math.hypot(e.x - px, e.z - pz) / dt;
    let df = Math.atan2(mx, mz) - e.face; df = Math.atan2(Math.sin(df), Math.cos(df)); e.face += df * Math.min(1, dt * 10);
    b.chk += dt; if (b.chk > 1) { if (Math.hypot(e.x - b.lx, e.z - b.lz) < 0.8) { const n = pick(G.nodes); b.goal = { x: n.x, z: n.z }; b.route = []; b.reroute = 0; b.mode = 'wander'; } b.lx = e.x; b.lz = e.z; b.chk = 0; }
  }
  crowd(x, z, e) { let n = 0; for (const o of this.ents) if (o !== e && o.alive && o.bot) { if (Math.hypot(o.x - x, o.z - z) < 12 || (o.bot.goal && Math.hypot(o.bot.goal.x - x, o.bot.goal.z - z) < 12)) n++; } return n; }
  setGoal(b, x, z) { if (b.goal && Math.hypot(b.goal.x - x, b.goal.z - z) < 1.5) { b.goal.x = x; b.goal.z = z; return; } b.goal = { x, z }; b.reroute = 0; }
  faceTo(e, x, z) { e.face = Math.atan2(x - e.x, z - e.z); }
  botUpdate(e, dt) {
    const b = e.bot, G = this.geo, m = this.murderer(), alive = this.ents.filter(o => o.alive && o !== e);
    if (e.role === 'murderer') {
      let tgt = null, bd = 1e9; for (const o of alive) { const d = Math.hypot(o.x - e.x, o.z - e.z); if (d < bd) { bd = d; tgt = o; } }
      if (tgt) {
        this.setGoal(b, tgt.x, tgt.z);
        if (bd < 2.4) { this.faceTo(e, tgt.x, tgt.z); this.stab(e); }
        else if (bd < 15 && G.los(e, tgt) && e.cdThrow <= 0 && Math.random() < dt * 0.9) {
          this.faceTo(e, tgt.x, tgt.z); const dx = tgt.x - e.x, dy = tgt.y + 1.2 - (e.y + 1.5), dz = tgt.z - e.z, l = Math.hypot(dx, dy, dz); this.throwKnife(e, { x: dx / l, y: dy / l, z: dz / l });
        }
      }
      if (tgt && bd > 9 && bd < 24 && e.cdPow <= 0 && G.los(e, tgt) && Math.random() < dt * 0.6) { this.faceTo(e, tgt.x, tgt.z); this.power(e); }
      this.follow(e, dt, 7); return;
    }
    if (e.role === 'sheriff' && e.cdPow <= 0 && this.roundT < ROUND_T - 15 && Math.random() < dt * 0.3) this.power(e);
    const seen = m.alive && m.knifeOutT > 0 && Math.hypot(m.x - e.x, m.z - e.z) < 24 && G.los(e, m);
    if (seen) {
      b.react -= dt; e.em = '';
      if (e.hasGun) {
        if (b.react <= 0) {
          const d = Math.hypot(m.x - e.x, m.z - e.z); this.faceTo(e, m.x, m.z); const O = { x: e.x, y: e.y + 1.4, z: e.z };
          const sp = 0.045 + d * 0.0016; let dx = m.x - e.x + rnd(-sp, sp) * d, dy = m.y + 1.2 - O.y + rnd(-sp, sp) * d, dz = m.z - e.z + rnd(-sp, sp) * d; const l = Math.hypot(dx, dy, dz);
          this.shoot(e, O, { x: dx / l, y: dy / l, z: dz / l });
        }
        if (Math.hypot(m.x - e.x, m.z - e.z) > 12) { this.setGoal(b, m.x, m.z); this.follow(e, dt, 6.4); } else e.curSpeed = 0; return;
      }
      if (!b.goal || b.mode !== 'flee') {
        let best = null, bd = -1e9; for (let i = 0; i < 9; i++) { const n = pick(G.nodes), d = Math.hypot(n.x - m.x, n.z - m.z) - Math.hypot(n.x - e.x, n.z - e.z) * 0.35 + rnd(0, 10) - this.crowd(n.x, n.z, e) * 5; if (d > bd) { bd = d; best = n; } }
        this.setGoal(b, best.x, best.z); b.mode = 'flee';
      }
      if (e.cdPow <= 0 && Math.random() < dt * 2) this.power(e);
      this.follow(e, dt, 7.4); return;
    }
    b.react = 0.5 + Math.random() * 0.6; if (b.mode === 'flee') { b.mode = 'wander'; b.goal = null; }
    if (e.role === 'sheriff' && b.trackT > 0) { b.trackT -= dt; if (m.alive && m.bloodT > 0) { this.setGoal(b, m.x, m.z); this.follow(e, dt, 6.8); return; } }
    if (this.gunDrop && !e.hasGun && Math.hypot(this.gunDrop.x - e.x, this.gunDrop.z - e.z) < 30) {
      if (b.wantGun === undefined) b.wantGun = Math.random() < 0.6;
      if (b.wantGun) { this.setGoal(b, this.gunDrop.x, this.gunDrop.z); b.mode = 'gun'; e.em = ''; this.follow(e, dt, 6.8); return; }
    }
    if (e.em) { e.curSpeed = 0; return; }
    if (!b.goal || b.mode === 'gun' || b.mode === 'flee') {
      let best = null, bd = 40; if (e.coins < MAXC) for (const c of this.coins) { const d = Math.hypot(c.x - e.x, c.z - e.z); if (d < bd && !this.ents.some(o => o !== e && o.alive && o.bot && o.bot.mode === 'coin' && o.bot.goal && Math.hypot(o.bot.goal.x - c.x, o.bot.goal.z - c.z) < 3)) { bd = d; best = c; } }
      if (best) { this.setGoal(b, best.x, best.z); b.mode = 'coin'; }
      else if (b.idle <= 0) { let n = pick(G.nodes), bc = this.crowd(n.x, n.z, e); for (let i = 0; i < 2; i++) { const q = pick(G.nodes), c = this.crowd(q.x, q.z, e); if (c < bc) { bc = c; n = q; } } this.setGoal(b, n.x, n.z); b.mode = 'wander'; b.idle = rnd(0, 3); }
    }
    if (!b.goal) { b.idle -= dt; if (Math.random() < dt * 0.12) { e.em = 'm' + Math.floor(Math.random() * 8); e.emT = 5; } }
    this.follow(e, dt, 6.4);
  }

  // ---------- tick ----------
  tick() {
    const now = Date.now(); const dt = Math.min(0.2, (now - this.last) / 1000); this.last = now;
    if (this.phase === 'lobby' && this.isPublic) {
      if (this.clients.size >= 2) { if (this.lobbyT < 0) this.lobbyT = this.clients.size >= MAX_HUMANS ? 3 : 20; this.lobbyT -= dt; if (this.lobbyT <= 0) { this.lobbyT = -1; this.startVote(); this.sendRoom(); return; } if (Math.ceil(this.lobbyT) !== this.lastLeft) this.sendRoom(); }
      else if (this.lobbyT >= 0) { this.lobbyT = -1; this.sendRoom(); }
    }
    for (const c of [...this.clients.values()]) if (c.gone) { c.goneT -= dt; if (c.goneT <= 0) this.leave(c); }
    if (!this.clients.size) return;
    if (this.phase === 'vote') return this.tickVote(dt);
    if (this.phase !== 'play' || this.over) return;
    if (this.grace > 0) this.grace -= dt;
    else {
      this.roundT -= dt;
      if (this.roundT <= 0) return this.end('innocents', 'Time ran out. The murderer failed.');
      for (const e of this.ents) { if (this.over) return; if (e.alive && !e.human) this.botUpdate(e, dt); }
    }
    // projectiles
    for (let i = this.projs.length - 1; i >= 0; i--) {
      const p = this.projs[i]; p.life -= dt; let dead = p.life <= 0;
      for (let s = 0; s < 3 && !dead; s++) {
        p.x += p.vx * dt / 3; p.y += p.vy * dt / 3; p.z += p.vz * dt / 3; p.vy -= dt; if (p.y < 0.05) dead = true;
        for (const c of this.geo.colliders) if (c.tall && p.x > c.x1 && p.x < c.x2 && p.z > c.z1 && p.z < c.z2 && p.y < WH) { dead = true; break; }
        if (!dead) for (const o of this.ents) {
          if (!o.alive || o.id === p.o) continue;
          if (Math.hypot(o.x - p.x, o.z - p.z) < 0.75 && p.y > o.y && p.y < o.y + 2.2) { this.push({ k: 'feed', m: `${o.name} was hit by a knife` }); this.kill(o, this.ents[p.o]); dead = true; break; }
        }
        if (this.over) return;
      }
      if (dead) { this.projs.splice(i, 1); this.push({ k: 'pjx', id: p.id }); }
    }
    // timers, pickups
    for (const e of this.ents) {
      for (const k of ['cdAtk', 'cdThrow', 'cdShoot', 'cdPow', 'knifeOutT', 'gunOutT', 'ghostT', 'boostT', 'scanT', 'bloodT']) e[k] = Math.max(0, e[k] - dt);
      if (e.em) { e.emT -= dt; if (e.emT <= 0) e.em = ''; }
      if (!e.alive || this.grace > 0) continue;
      if (e.coins < MAXC) for (let i = this.coins.length - 1; i >= 0; i--) {
        const c = this.coins[i];
        if (Math.hypot(c.x - e.x, c.z - e.z) < 1.25) {
          e.coins++; this.coins.splice(i, 1); this.push({ k: 'cr', id: c.id, by: e.id });
          setTimeout(() => { if (this.phase === 'play' && !this.over) { const n = this.spawnCoin(); this.push({ k: 'ca', id: n.id, x: n.x, z: n.z }); } }, 5000);
          if (e.coins >= MAXC) break;
        }
      }
      if (this.gunDrop && e.role !== 'murderer' && !e.hasGun && Math.hypot(this.gunDrop.x - e.x, this.gunDrop.z - e.z) < 1.6) {
        e.hasGun = true; this.gunDrop = null; this.push({ k: 'gp', i: e.id, h: e.role === 'innocent' });
      }
    }
    this.snapshot();
  }

  snapshot() {
    if (!this.ents.length || this.phase !== 'play' && !this.over) return;
    const ev = this.ev; this.ev = [];
    const m = this.murderer();
    const e = this.ents.map(o => {
      const r = { i: o.id, x: +o.x.toFixed(2), y: +o.y.toFixed(2), z: +o.z.toFixed(2), f: +o.face.toFixed(2), a: o.alive ? 1 : 0 };
      if (o.role === 'murderer' && o.knifeOutT > 0) r.k = 1;
      if (o.hasGun && o.gunOutT > 0) r.g = 1;
      if (o.ghostT > 0) r.gh = 1; if (o.boostT > 0) r.b = 1; if (o.em) r.em = o.em;
      return r;
    });
    for (const c of this.humans()) {
      const o = this.ents[c.id]; if (!o) continue;
      const me = { role: o.role, hg: o.hasGun ? 1 : 0, c: o.coins, al: o.alive ? 1 : 0, ca: +o.cdAtk.toFixed(2), ct: +o.cdThrow.toFixed(2), cs: +o.cdShoot.toFixed(2), cp: +o.cdPow.toFixed(2), gh: +o.ghostT.toFixed(2), bo: +o.boostT.toFixed(2), sc: +o.scanT.toFixed(2) };
      if (o.fix) { me.fix = o.fix; o.fix = null; }
      if (o.scanT > 0 && m.alive && m.bloodT > 0) me.hot = [m.id];
      if (o.role !== 'murderer' && o.alive && m.alive) { const d = Math.hypot(m.x - o.x, m.z - o.z); if (d < 16 && m.knifeOutT > 0) me.hb = Math.round(16 - d); }
      c.send({ t: 's', rt: +this.roundT.toFixed(1), e, me, ev });
    }
  }
}

module.exports = { Room, loadMaps, MAPS, cleanName, okItem, STATS };
