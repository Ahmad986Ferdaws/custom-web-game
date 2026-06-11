// Particle system: one pooled THREE.Points for block-break debris and
// water splashes. Colors are sampled from the procedural atlas canvas so
// debris always matches the block it came from. No per-frame allocations:
// the pool's attribute arrays are mutated in place.

import * as THREE from 'three';

const POOL = 512;
const GRAVITY = 18;
const PARKED_Y = -100; // dead particles wait here, alpha 0
const ATLAS_COLS = 8;
const TILE = 16;
const BRIGHTNESS = 0.9; // PointsMaterial ignores scene light; bake this in

export class Particles {
  constructor(scene, atlasCanvas) {
    const ctx = atlasCanvas.getContext('2d');
    this.atlas = ctx.getImageData(0, 0, atlasCanvas.width, atlasCanvas.height);

    this.pos = new Float32Array(POOL * 3);
    this.col = new Float32Array(POOL * 4); // RGBA; itemSize 4 enables vertexAlphas
    this.psize = new Float32Array(POOL);
    this.vel = new Float32Array(POOL * 3);
    this.life = new Float32Array(POOL);
    this.maxLife = new Float32Array(POOL);
    for (let i = 0; i < POOL; i++) this.pos[i * 3 + 1] = PARKED_Y;

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4));
    this.geo.setAttribute('psize', new THREE.BufferAttribute(this.psize, 1));

    const mat = new THREE.PointsMaterial({
      size: 0.12, sizeAttenuation: true, vertexColors: true,
      transparent: true, depthWrite: false,
    });
    // Per-vertex size on top of the stock points shader
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'attribute float psize;\nvoid main() {')
        .replace('gl_PointSize = size;', 'gl_PointSize = size * psize;');
    };

    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false; // pool spans the whole world
    this.points.renderOrder = 2;
    scene.add(this.points);

    this.cursor = 0;
    this.alive = 0;
  }

  // Random texel of an atlas tile, premultiplied by BRIGHTNESS.
  // Cross tiles are mostly transparent, so retry a few times.
  sampleTile(tile, out) {
    const tx = (tile % ATLAS_COLS) * TILE;
    const ty = ((tile / ATLAS_COLS) | 0) * TILE;
    const d = this.atlas.data;
    for (let tries = 0; tries < 8; tries++) {
      const x = tx + ((Math.random() * TILE) | 0);
      const y = ty + ((Math.random() * TILE) | 0);
      const i = (y * this.atlas.width + x) * 4;
      if (d[i + 3] > 0 || tries === 7) {
        out[0] = (d[i] / 255) * BRIGHTNESS;
        out[1] = (d[i + 1] / 255) * BRIGHTNESS;
        out[2] = (d[i + 2] / 255) * BRIGHTNESS;
        return;
      }
    }
  }

  emit(x, y, z, vx, vy, vz, r, g, b, size, life) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % POOL;
    if (this.life[i] <= 0) this.alive++;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.col[i * 4] = r;
    this.col[i * 4 + 1] = g;
    this.col[i * 4 + 2] = b;
    this.col[i * 4 + 3] = 1;
    this.psize[i] = size;
    this.life[i] = this.maxLife[i] = life;
    this.geo.attributes.psize.needsUpdate = true;
  }

  // Debris burst from a broken block at integer block coords (x, y, z)
  spawnBreak(x, y, z, blockId, defs) {
    const def = defs[blockId];
    if (!def) return;
    const tile = def.tiles[1];
    const rgb = [1, 1, 1];
    for (let n = 0; n < 24; n++) {
      this.sampleTile(tile, rgb);
      const ox = 0.15 + Math.random() * 0.7;
      const oy = 0.15 + Math.random() * 0.7;
      const oz = 0.15 + Math.random() * 0.7;
      const speed = 1.5 + Math.random() * 2;
      this.emit(
        x + ox, y + oy, z + oz,
        (ox - 0.5) * 2 * speed,
        (oy - 0.5) * speed + 2.5 + Math.random() * 1.5,
        (oz - 0.5) * 2 * speed,
        rgb[0], rgb[1], rgb[2],
        0.6 + Math.random() * 0.8,
        0.55 + Math.random() * 0.3,
      );
    }
    const a = this.geo.attributes;
    a.position.needsUpdate = a.color.needsUpdate = true;
  }

  // Blue-white droplet arc at world coords (x, y, z), e.g. the water surface
  spawnSplash(x, y, z) {
    for (let n = 0; n < 14; n++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 0.5 + Math.random() * 1.5;
      // mix water blue toward white per droplet
      const t = Math.random() * 0.6;
      this.emit(
        x + Math.cos(ang) * 0.3, y + Math.random() * 0.2, z + Math.sin(ang) * 0.3,
        Math.cos(ang) * rad,
        2.5 + Math.random() * 2,
        Math.sin(ang) * rad,
        (0.35 + 0.55 * t) * BRIGHTNESS,
        (0.55 + 0.40 * t) * BRIGHTNESS,
        1.0 * BRIGHTNESS,
        0.5 + Math.random() * 0.6,
        0.4 + Math.random() * 0.2,
      );
    }
    const a = this.geo.attributes;
    a.position.needsUpdate = a.color.needsUpdate = true;
  }

  update(dt, world) {
    if (this.alive === 0) return;
    for (let i = 0; i < POOL; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.pos[i * 3 + 1] = PARKED_Y;
        this.col[i * 4 + 3] = 0;
        this.alive--;
        continue;
      }
      const p = i * 3;
      this.vel[p + 1] -= GRAVITY * dt;
      const nx = this.pos[p] + this.vel[p] * dt;
      const ny = this.pos[p + 1] + this.vel[p + 1] * dt;
      const nz = this.pos[p + 2] + this.vel[p + 2] * dt;
      if (world && this.vel[p + 1] < 0 &&
          world.isSolid(Math.floor(nx), Math.floor(ny), Math.floor(nz))) {
        // settle on top of the block instead of falling through
        this.vel[p] = this.vel[p + 1] = this.vel[p + 2] = 0;
      } else {
        this.pos[p] = nx;
        this.pos[p + 1] = ny;
        this.pos[p + 2] = nz;
      }
      // fade out over the last 40% of life
      this.col[i * 4 + 3] = Math.min(1, this.life[i] / (this.maxLife[i] * 0.4));
    }
    const a = this.geo.attributes;
    a.position.needsUpdate = a.color.needsUpdate = true;
  }
}
