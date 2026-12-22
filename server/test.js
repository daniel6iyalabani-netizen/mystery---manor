'use strict';
// Logic test with fake clients (no network, no `ws` needed): node test.js
const fs = require('fs'), path = require('path');
const { Room, loadMaps, MAPS } = require('./room');
loadMaps(JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'maps.json'), 'utf8')));
let T = 1e6; Date.now = () => T;                 // fake clock
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1); } };
const real = global.setTimeout; global.setTimeout = (f, ms) => { pend.push([T + ms, f]); return 0; }; const pend = [];
const adv = (r, sec) => { for (let i = 0; i < sec * 20; i++) { T += 50; for (let j = pend.length - 1; j >= 0; j--) if (pend[j][0] <= T) pend.splice(j, 1)[0][1](); r.tick(); } };

function freezeStart(r) { let n = 0; while (r.phase !== 'play' && n++ < 400) adv(r, 0.05); r.ents.forEach(o => { o.cdAtk = 1e9; o.cdThrow = 1e9; o.cdShoot = 0; }); }
function mk(name) { const c = { name, kd: 'k0', gd: 'g0', msgs: [], send(o) { this.msgs.push(o); } }; return c; }
let leaks = 0;
for (const mapIdx of [0, 1, 2, 3, 4]) {
  const r = new Room('TEST', () => {}); clearInterval(r.timer);
  const cs = [mk('A'), mk('B'), mk('C')]; cs.forEach(c => assert(!r.join(c), 'join'));
  assert(r.hostId === 0, 'host');
  r.onMsg(cs[0], { t: 'start' }); assert(r.phase === 'vote', 'vote phase'); r.botVotes = [];
  for (const c of cs) r.onMsg(c, { t: 'vote', m: mapIdx });
  adv(r, 15); assert(cs[0].msgs.some(m => m.t === 'start'), 'round started'); assert(r.map === MAPS[mapIdx], 'vote winner ' + r.map);
  const st = cs[0].msgs.find(m => m.t === 'start'); assert(st && st.ents.length === 10 && st.coins.length === 42, 'start msg');
  assert(st.hash === r.geo.hash, 'hash');
  // humans stand still; bots play. run until end
  let n = 0; while (r.phase === 'play' && n++ < 20 * 200) adv(r, 0.05 * 20 / 20);
  const ends = cs[0].msgs.filter(m => m.t === 'end'); assert(ends.length === 1, 'end msg ' + ends.length);
  assert(r.phase === 'lobby', 'back to lobby');
  const snaps = cs[0].msgs.filter(m => m.t === 's');
  // role secrecy: the snapshot never contains other roles
  for (const s of snaps) for (const e of s.e) assert(!('role' in e), 'role leaked');
  for (const e of ends[0].roles) assert(e[2] <= 50, 'coin cap');
  console.log(MAPS[mapIdx], 'ok: end=', ends[0].w, '|', ends[0].why, '| snaps', snaps.length);
}
// anti-cheat: teleport is clamped
{
  const r = new Room('TEST', () => {}); clearInterval(r.timer); const c = mk('A'); r.join(c); r.onMsg(c, { t: 'start' }); r.onMsg(c, { t: 'vote', m: 0 }); for (let i = 0; i < 38; i++) { r.ents.forEach(o => { if (o.id) { o.cdAtk = 1e9; o.cdThrow = 1e9; o.cdShoot = 1e9; } }); adv(r, 0.5); }
  const e = r.ents[0]; const x0 = e.x, z0 = e.z; r.onMsg(c, { t: 'in', x: x0, y: 0, z: z0, f: 0 }); T += 50; r.onMsg(c, { t: 'in', x: x0 + 30, y: 0, z: z0, f: 0 });
  assert(Math.hypot(e.x - x0, e.z - z0) < 3, 'teleport clamped, moved ' + Math.hypot(e.x - x0, e.z - z0));
  adv(r, 0.1); assert(c.msgs.some(m => m.t === 's' && m.me.fix), 'fix sent');
  // non-murderer cannot stab
  const o = r.ents.find(x => x.role !== 'murderer' && x.id !== 0 || false);
  if (e.role !== 'murderer') { const before = r.ev.length; r.onMsg(c, { t: 'act', a: 'stab', f: 0 }); assert(r.ev.length === before, 'innocent stab ignored'); }
  // malformed messages don't crash
  for (const m of [{ t: 'in' }, { t: 'act', a: 'shoot', o: 'x', d: 5 }, { t: 'act', a: 'throw', d: [0, 0, 0] }, { t: 'vote', m: 99 }, { t: 'act', a: 'emote', e: '<x>' }]) r.onMsg(c, m);
  adv(r, 1); console.log('anti-cheat + malformed input ok');
}
// reconnect: drop mid-round, a bot plays the seat, rejoin restores it
{
  const r = new Room('TEST', () => {}); clearInterval(r.timer); const a = mk('A'), b = mk('B'); r.join(a); r.join(b); r.onMsg(a, { t: 'start' }); r.botVotes = []; r.onMsg(a, { t: 'vote', m: 0 }); r.onMsg(b, { t: 'vote', m: 0 }); freezeStart(r); adv(r, 4.5);
  const tok = a.tok; assert(tok && a.msgs.some(m => m.t === 'room' && m.tok === tok && m.rc === 'TEST'), 'token sent');
  r.detach(a); assert(a.gone && !r.ents[0].human && r.ents[0].bot, 'seat kept for a bot');
  assert(!r.reattach('wrong', () => {}), 'bad token refused');
  adv(r, 5);
  const got = []; const back = r.reattach(tok, o => got.push(o)); assert(back === a, 'rejoin ok');
  const st = got.find(m => m.t === 'start'); assert(st && st.resume && st.ents.length === 10 && st.role === r.ents[0].role, 'resume message');
  assert(r.ents[0].human && !r.ents[0].bot, 'human control restored');
  adv(r, 1); assert(got.some(m => m.t === 's'), 'snapshots resume');
  r.detach(a); adv(r, 61); assert(!r.clients.has(a.id), 'seat released after 60s');
  console.log('reconnect ok');
}
// shooting from a third-person camera position is accepted
{
  const r = new Room('TEST', () => {}); clearInterval(r.timer); const a = mk('A'); r.join(a); r.onMsg(a, { t: 'start' }); r.botVotes = []; r.onMsg(a, { t: 'vote', m: 0 }); freezeStart(r); adv(r, 4.5);
  const e = r.ents[0]; e.role = 'sheriff'; e.hasGun = true; e.cdShoot = 0;
  const before = r.ev.length; r.onAct(a, { t: 'act', a: 'shoot', o: [e.x + 4, e.y + 6, e.z], d: [0, -0.3, 0.95], f: 0 }); assert(r.ev.some(x => x.k === 'atk' && x.a === 'shoot'), 'camera-origin shot accepted alive=' + e.alive + ' over=' + r.over + ' grace=' + r.grace + ' phase=' + r.phase + ' cd=' + e.cdShoot + ' hasGun=' + e.hasGun);
  console.log('camera-origin shooting ok');
}
// leave handling
{
  const r = new Room('TEST', () => {}); clearInterval(r.timer); const a = mk('A'), b = mk('B'); r.join(a); r.join(b); r.leave(a); assert(r.hostId === 1, 'host migrates'); console.log('host migration ok');
}
// quick chat: valid phrase accepted, rate limited, bad index and dead players ignored
{
  const r = new Room('TEST', () => {}); clearInterval(r.timer); const a = mk('A'); r.join(a); r.onMsg(a, { t: 'start' }); r.botVotes = []; r.onMsg(a, { t: 'vote', m: 0 }); freezeStart(r); adv(r, 4.5);
  r.ev = []; r.onMsg(a, { t: 'chat', i: 2 }); assert(r.ev.some(x => x.k === 'chat' && x.p === 2 && x.i === a.id), 'chat accepted');
  r.ev = []; r.onMsg(a, { t: 'chat', i: 3 }); assert(!r.ev.some(x => x.k === 'chat'), 'chat rate limited');
  a.chatAt = 0; r.ev = []; r.onMsg(a, { t: 'chat', i: 99 }); r.onMsg(a, { t: 'chat', i: 'x' }); assert(!r.ev.some(x => x.k === 'chat'), 'bad chat index ignored');
  r.ents[a.id].alive = false; a.chatAt = 0; r.ev = []; r.onMsg(a, { t: 'chat', i: 1 }); assert(!r.ev.some(x => x.k === 'chat'), 'dead players cannot chat');
  console.log('chat ok');
}
// pets/trails travel to other players in the roster
{
  const r = new Room('TEST', () => {}); clearInterval(r.timer); const a = mk('A'); a.pt = 'p3'; a.tr = 't2'; const got = a.msgs; r.join(a); r.onMsg(a, { t: 'start' }); r.botVotes = []; r.onMsg(a, { t: 'vote', m: 0 }); freezeStart(r); adv(r, 4.5);
  const st = got.find(m => m.t === 'start'); assert(st && st.ents && st.ents[0].pt === 'p3' && st.ents[0].tr === 't2', 'roster carries pet and trail');
  assert(st.ents[1].pt === 'p0' && st.ents[1].tr === 't0', 'bots have no pet or trail');
  console.log('cosmetics roster ok');
}
console.log('ALL TESTS PASSED'); process.exit(0);
