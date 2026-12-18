'use strict';
// Server-side copy of the client's collision + navigation code.
// Map data (colliders, nav nodes) is exported from the client by tools/export-maps.js.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const WH = 6;

class Geo {
  constructor(data) {
    this.hash = data.hash;
    this.colliders = data.colliders.map(c => ({ x1: c[0], z1: c[1], x2: c[2], z2: c[3], tall: !!c[4] }));
    this.nodes = data.nodes.map(n => ({ x: n[0], z: n[1], n: n[2] }));
  }
  segHit(x0, z0, x1, z1, onlyTall = true, pad = 0) {
    let best = 1; const dx = x1 - x0, dz = z1 - z0;
    for (const c of this.colliders) {
      if (onlyTall && !c.tall) continue;
      const ax = c.x1 - pad, bx = c.x2 + pad, az = c.z1 - pad, bz = c.z2 + pad; let a = 0, b = 1;
      if (Math.abs(dx) < 1e-9) { if (x0 < ax || x0 > bx) continue; }
      else { let t1 = (ax - x0) / dx, t2 = (bx - x0) / dx; if (t1 > t2) { const q = t1; t1 = t2; t2 = q; } a = Math.max(a, t1); b = Math.min(b, t2); if (a > b) continue; }
      if (Math.abs(dz) < 1e-9) { if (z0 < az || z0 > bz) continue; }
      else { let t1 = (az - z0) / dz, t2 = (bz - z0) / dz; if (t1 > t2) { const q = t1; t1 = t2; t2 = q; } a = Math.max(a, t1); b = Math.min(b, t2); if (a > b) continue; }
      if (a < best) best = a;
    }
    return best;
  }
  los(a, b) { return this.segHit(a.x, a.z, b.x, b.z, true) >= 1; }
  resolve(e, r = 0.45) {
    for (let k = 0; k < 2; k++) for (const c of this.colliders) {
      const cx = clamp(e.x, c.x1, c.x2), cz = clamp(e.z, c.z1, c.z2), ox = e.x - cx, oz = e.z - cz, d2 = ox * ox + oz * oz;
      if (d2 < r * r) {
        if (d2 > 1e-8) { const d = Math.sqrt(d2); e.x += ox / d * (r - d); e.z += oz / d * (r - d); }
        else { const l = e.x - c.x1, rr = c.x2 - e.x, t = e.z - c.z1, b = c.z2 - e.z, m = Math.min(l, rr, t, b); if (m === l) e.x = c.x1 - r; else if (m === rr) e.x = c.x2 + r; else if (m === t) e.z = c.z1 - r; else e.z = c.z2 + r; }
      }
    }
    e.x = clamp(e.x, -39.4, 39.4); e.z = clamp(e.z, -39.4, 39.4);
  }
  nearestNode(x, z) {
    let best = 0, bd = 1e9;
    const c = [];
    for (let i = 0; i < this.nodes.length; i++) { const d = Math.hypot(this.nodes[i].x - x, this.nodes[i].z - z); if (d < 9) c.push([d, i]); }
    c.sort((a, b) => a[0] - b[0]);
    for (const [, i] of c.slice(0, 6)) {
      if (this.segHit(x, z, this.nodes[i].x, this.nodes[i].z, false, 0.4) >= 1) return i;
    }
    if (c.length) return c[0][1];
    for (let i = 0; i < this.nodes.length; i++) { const d = Math.hypot(this.nodes[i].x - x, this.nodes[i].z - z); if (d < bd) { bd = d; best = i; } }
    return best;
  }
  bfs(a, b) {
    if (a === b) return [a];
    const prev = new Map([[a, -1]]); const q = [a];
    for (let h = 0; h < q.length; h++) {
      const u = q[h]; if (u === b) break;
      for (const v of this.nodes[u].n) if (!prev.has(v)) { prev.set(v, u); q.push(v); }
    }
    if (!prev.has(b)) return [a];
    const out = []; for (let u = b; u !== -1; u = prev.get(u)) out.push(u); return out.reverse();
  }
  blockedPoint(x, z) { return this.colliders.some(c => c.tall && x > c.x1 && x < c.x2 && z > c.z1 && z < c.z2); }
}
module.exports = { Geo, clamp, WH };
