// Voxel lighting engine: sky light and block light as 0..15 levels in two
// Uint8Array buffers shaped like world.data.
//
// Both channels share a bucketed flood fill (highest level first, so a cell
// settles at its final value in one pass). Sky light is seeded straight down
// each column at 15, attenuated by lightOpacity; block light is seeded from
// emitting blocks. relight() reworks a (2R+1)^2 full-height box around an
// edit: sun columns inside are rescanned, the ring of cells just outside the
// box re-injects its (unchanged) light, and the flood never writes outside
// the box. Light influence dies within 15 steps, so R = 18 is safe.

import { BLOCK_DEFS } from './blocks.js';

const MAX_LIGHT = 15;
const RELIGHT_RADIUS = 18;

// Per-id lookups (AIR stays at 0 / 0)
export const LIGHT_OPACITY = new Uint8Array(256);
export const LIGHT_EMIT = new Uint8Array(256);
for (const [id, def] of Object.entries(BLOCK_DEFS)) {
  LIGHT_OPACITY[id] = def.lightOpacity ?? (def.opaque ? MAX_LIGHT : 0);
  LIGHT_EMIT[id] = def.emit ?? 0;
}

export class LightEngine {
  constructor(world, sizeX, sizeY, sizeZ, chunk) {
    this.world = world;
    this.sx = sizeX;
    this.sy = sizeY;
    this.sz = sizeZ;
    this.chunk = chunk;
    this.skyLight = new Uint8Array(world.data.length);
    this.blockLight = new Uint8Array(world.data.length);
    this.buckets = Array.from({ length: MAX_LIGHT + 1 }, () => []);
    const boxMax = (2 * RELIGHT_RADIUS + 1) ** 2 * sizeY;
    this.oldSky = new Uint8Array(boxMax);
    this.oldBlock = new Uint8Array(boxMax);
  }

  index(x, y, z) {
    return (y * this.sz + z) * this.sx + x;
  }

  // Sunlight falls straight down the column, attenuated by lightOpacity.
  // Cells below the point it dies stay 0 (the caller cleared them).
  seedSkyColumn(x, z) {
    const { skyLight, buckets } = this;
    const data = this.world.data;
    const strideY = this.sx * this.sz;
    let cur = MAX_LIGHT;
    let idx = this.index(x, this.sy - 1, z);
    for (let y = this.sy - 1; y >= 0; y--, idx -= strideY) {
      cur -= LIGHT_OPACITY[data[idx]];
      if (cur <= 0) break;
      skyLight[idx] = cur;
      if (cur > 1) buckets[cur].push(idx);
    }
  }

  spread(light, level, nIdx) {
    const nl = level - 1 - LIGHT_OPACITY[this.world.data[nIdx]];
    if (nl > light[nIdx]) {
      light[nIdx] = nl;
      if (nl > 1) this.buckets[nl].push(nIdx);
    }
  }

  // Drain the buckets high-to-low; writes stay inside [x0..x1] x [z0..z1].
  // Seeds from the ring just outside never re-raise outside cells: the old
  // field was converged there, so the candidate level never beats it.
  propagate(light, x0, x1, z0, z1) {
    const { sx, sz, sy, buckets } = this;
    const strideY = sx * sz;
    for (let level = MAX_LIGHT; level > 1; level--) {
      const q = buckets[level];
      for (let i = 0; i < q.length; i++) {
        const idx = q[i];
        if (light[idx] !== level) continue; // stale entry
        const x = idx % sx;
        const z = ((idx - x) / sx) % sz;
        const y = (idx / strideY) | 0;
        if (x > x0) this.spread(light, level, idx - 1);
        if (x < x1) this.spread(light, level, idx + 1);
        if (z > z0) this.spread(light, level, idx - sx);
        if (z < z1) this.spread(light, level, idx + sx);
        if (y > 0) this.spread(light, level, idx - strideY);
        if (y < sy - 1) this.spread(light, level, idx + strideY);
      }
      q.length = 0;
    }
  }

  computeAll() {
    const { skyLight, blockLight, buckets, sx, sz } = this;
    const data = this.world.data;
    skyLight.fill(0);
    blockLight.fill(0);

    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) this.seedSkyColumn(x, z);
    }
    this.propagate(skyLight, 0, sx - 1, 0, sz - 1);

    for (let idx = 0; idx < data.length; idx++) {
      const emit = LIGHT_EMIT[data[idx]];
      if (emit > 0) {
        blockLight[idx] = emit;
        if (emit > 1) buckets[emit].push(idx);
      }
    }
    this.propagate(blockLight, 0, sx - 1, 0, sz - 1);
  }

  // Re-inject the unchanged light of the four side planes just outside the
  // box so it can flow back in (the box spans the full world height).
  seedRing(light, x0, x1, z0, z1) {
    const { sx, sz, sy, buckets } = this;
    const strideY = sx * sz;
    const pushColumn = (x, z) => {
      let idx = this.index(x, 0, z);
      for (let y = 0; y < sy; y++, idx += strideY) {
        const l = light[idx];
        if (l > 1) buckets[l].push(idx);
      }
    };
    if (x0 > 0) for (let z = z0; z <= z1; z++) pushColumn(x0 - 1, z);
    if (x1 < sx - 1) for (let z = z0; z <= z1; z++) pushColumn(x1 + 1, z);
    if (z0 > 0) for (let x = x0; x <= x1; x++) pushColumn(x, z0 - 1);
    if (z1 < sz - 1) for (let x = x0; x <= x1; x++) pushColumn(x, z1 + 1);
  }

  // Localized relight after one edit. Returns a Set of "cx,cz" chunk keys
  // whose light actually changed, with a 1-cell halo because face vertices
  // sample light from neighboring cells across chunk borders.
  relight(ex, ey, ez) {
    const { skyLight, blockLight, oldSky, oldBlock, buckets, sx, sy, sz, chunk } = this;
    const data = this.world.data;
    const x0 = Math.max(0, ex - RELIGHT_RADIUS);
    const x1 = Math.min(sx - 1, ex + RELIGHT_RADIUS);
    const z0 = Math.max(0, ez - RELIGHT_RADIUS);
    const z1 = Math.min(sz - 1, ez + RELIGHT_RADIUS);

    let n = 0;
    for (let y = 0; y < sy; y++) {
      for (let z = z0; z <= z1; z++) {
        let idx = this.index(x0, y, z);
        for (let x = x0; x <= x1; x++, idx++, n++) {
          oldSky[n] = skyLight[idx];
          oldBlock[n] = blockLight[idx];
          skyLight[idx] = 0;
          blockLight[idx] = 0;
        }
      }
    }

    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) this.seedSkyColumn(x, z);
    }
    this.seedRing(skyLight, x0, x1, z0, z1);
    this.propagate(skyLight, x0, x1, z0, z1);

    for (let y = 0; y < sy; y++) {
      for (let z = z0; z <= z1; z++) {
        let idx = this.index(x0, y, z);
        for (let x = x0; x <= x1; x++, idx++) {
          const emit = LIGHT_EMIT[data[idx]];
          if (emit > 0) {
            blockLight[idx] = emit;
            if (emit > 1) buckets[emit].push(idx);
          }
        }
      }
    }
    this.seedRing(blockLight, x0, x1, z0, z1);
    this.propagate(blockLight, x0, x1, z0, z1);

    const dirty = new Set();
    n = 0;
    for (let y = 0; y < sy; y++) {
      for (let z = z0; z <= z1; z++) {
        let idx = this.index(x0, y, z);
        for (let x = x0; x <= x1; x++, idx++, n++) {
          if (skyLight[idx] === oldSky[n] && blockLight[idx] === oldBlock[n]) continue;
          const cx0 = (Math.max(0, x - 1) / chunk) | 0;
          const cx1 = (Math.min(sx - 1, x + 1) / chunk) | 0;
          const cz0 = (Math.max(0, z - 1) / chunk) | 0;
          const cz1 = (Math.min(sz - 1, z + 1) / chunk) | 0;
          for (let cx = cx0; cx <= cx1; cx++) {
            for (let cz = cz0; cz <= cz1; cz++) dirty.add(cx + ',' + cz);
          }
        }
      }
    }
    return dirty;
  }
}
