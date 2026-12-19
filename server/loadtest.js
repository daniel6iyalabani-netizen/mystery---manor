'use strict';
// Measures how much CPU one room costs. Run: node loadtest.js
const fs = require('fs'), path = require('path');
const { Room, loadMaps, MAPS } = require('./room');
loadMaps(JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'maps.json'), 'utf8')));
let T = 1e6; const realNow = Date.now; Date.now = () => T;
const realST = global.setTimeout; global.setTimeout = (f, ms) => 0;
let bytes = 0;
function run(nRooms, humans, secs) {
  const rooms = [];
  for (let r = 0; r < nRooms; r++) {
    const room = new Room('R' + r, () => {}); clearInterval(room.timer);
    for (let h = 0; h < humans; h++) room.join({ name: 'P' + h, kd: 'k0', gd: 'g0', send: o => { bytes += JSON.stringify(o).length; } });
    room.startRound(MAPS[r % 5]); room.grace = 0; rooms.push(room);
  }
  const t0 = process.hrtime.bigint(); let ticks = 0;
  for (let i = 0; i < secs * 20; i++) { T += 50; for (const r of rooms) { if (r.phase !== 'play' || r.over) { r.phase = 'lobby'; r.startRound(MAPS[0]); r.grace = 0; } r.tick(); ticks++; } }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { ms, perTick: ms / ticks, perRoomSecCPU: ms / nRooms / secs };
}
for (const n of [10, 50, 100]) {
  bytes = 0; const r = run(n, 4, 30);
  console.log(`${n} rooms x 4 humans (+6 bots): ${r.perTick.toFixed(3)} ms per room-tick, ${(r.perRoomSecCPU).toFixed(1)} ms CPU per room per second, ${(bytes / 30 / n / 1024).toFixed(1)} KB/s out per room`);
}
const mem = process.memoryUsage().rss / 1048576; console.log('memory RSS MB', mem.toFixed(0));
