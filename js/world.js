// Voxel world: flat-array block storage, terrain generation, per-chunk meshing.
//
// The mesher only emits faces that touch a non-opaque block (culled meshing),
// bakes directional shading + vertex ambient occlusion into vertex colors,
// emits smooth per-vertex sky/block light as aSky/aBlock attributes, and
// keeps water in a separate transparent mesh per chunk.

import * as THREE from 'three';
import { Block, BLOCK_DEFS, ATLAS_COLS, ATLAS_ROWS } from './blocks.js';
import { Noise2D, Noise3D, mulberry32 } from './noise.js';
import { LightEngine, LIGHT_OPACITY } from './light.js';

export const CHUNK = 16;
export const WORLD_CX = 8; // chunks along x
export const WORLD_CZ = 8; // chunks along z
export const WORLD_X = WORLD_CX * CHUNK; // 128
export const WORLD_Z = WORLD_CZ * CHUNK; // 128
export const HEIGHT = 64;
export const SEA_LEVEL = 26;

// Face table (CCW winding viewed from outside the block).
// uv [0..1] within the tile; shade is the baked directional light.
const FACES = [
  { dir: [-1, 0, 0], shade: 0.7, corners: [
    { pos: [0, 1, 0], uv: [0, 1] }, { pos: [0, 0, 0], uv: [0, 0] },
    { pos: [0, 1, 1], uv: [1, 1] }, { pos: [0, 0, 1], uv: [1, 0] } ] },
  { dir: [1, 0, 0], shade: 0.7, corners: [
    { pos: [1, 1, 1], uv: [0, 1] }, { pos: [1, 0, 1], uv: [0, 0] },
    { pos: [1, 1, 0], uv: [1, 1] }, { pos: [1, 0, 0], uv: [1, 0] } ] },
  { dir: [0, -1, 0], shade: 0.55, corners: [
    { pos: [1, 0, 1], uv: [1, 0] }, { pos: [0, 0, 1], uv: [0, 0] },
    { pos: [1, 0, 0], uv: [1, 1] }, { pos: [0, 0, 0], uv: [0, 1] } ] },
  { dir: [0, 1, 0], shade: 1.0, corners: [
    { pos: [0, 1, 1], uv: [1, 1] }, { pos: [1, 1, 1], uv: [0, 1] },
    { pos: [0, 1, 0], uv: [1, 0] }, { pos: [1, 1, 0], uv: [0, 0] } ] },
  { dir: [0, 0, -1], shade: 0.85, corners: [
    { pos: [1, 0, 0], uv: [0, 0] }, { pos: [0, 0, 0], uv: [1, 0] },
    { pos: [1, 1, 0], uv: [0, 1] }, { pos: [0, 1, 0], uv: [1, 1] } ] },
  { dir: [0, 0, 1], shade: 0.85, corners: [
    { pos: [0, 0, 1], uv: [0, 0] }, { pos: [1, 0, 1], uv: [1, 0] },
    { pos: [0, 1, 1], uv: [0, 1] }, { pos: [1, 1, 1], uv: [1, 1] } ] },
];

const AO_LEVELS = [0.45, 0.65, 0.82, 1.0];

// Render-opacity lookup for face culling and AO. Light opacity differs:
// leaves barely block light but still cull faces between each other.
const OPAQUE = new Uint8Array(256);
for (const [id, def] of Object.entries(BLOCK_DEFS)) OPAQUE[id] = def.opaque ? 1 : 0;

// Compile per-corner sample offsets (face neighbor, side1, side2, corner —
// the classic AO cells, reused for smooth light) so the mesher inner loop
// never allocates.
for (const face of FACES) {
  const k = face.dir[0] !== 0 ? 0 : face.dir[1] !== 0 ? 1 : 2;
  const a1 = k === 0 ? 1 : 0;
  const a2 = k === 2 ? 1 : 2;
  for (const corner of face.corners) {
    const o1 = corner.pos[a1] === 1 ? 1 : -1;
    const o2 = corner.pos[a2] === 1 ? 1 : -1;
    const s = new Int8Array(12);
    for (let i = 0; i < 12; i += 3) {
      s[i] = face.dir[0];
      s[i + 1] = face.dir[1];
      s[i + 2] = face.dir[2];
    }
    s[3 + a1] += o1;
    s[6 + a2] += o2;
    s[9 + a1] += o1;
    s[9 + a2] += o2;
    corner.samples = s;
  }
}

// One GLSL pair drives both chunk materials. Brightness is
// max(blockLight, skyLight * sun), AO * directional shade rides in the color
// attribute, and fog is linear in view depth — the materials ignore
// scene.fog on purpose, uFogColor/uFogNear/uFogFar mirror it instead.
const CHUNK_VERT = /* glsl */ `
  attribute vec3 color;
  attribute float aSky;
  attribute float aBlock;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vSky;
  varying float vBlock;
  varying float vDepth;
  void main() {
    vUv = uv;
    vColor = color;
    vSky = aSky;
    vBlock = aBlock;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vDepth = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const CHUNK_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uSunLevel;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uWobble;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vSky;
  varying float vBlock;
  varying float vDepth;
  void main() {
    vec2 uv = vUv;
    if (uWobble > 0.0) {
      // Water surface shimmer: tiny sin drift, clamped half a texel inside
      // the 16px tile so it never samples a neighbor (8x8 atlas).
      vec2 base = floor(vUv * 8.0) / 8.0;
      uv += vec2(sin(uTime * 1.7 + vUv.y * 51.0), sin(uTime * 2.3 + vUv.x * 47.0)) * uWobble;
      uv = clamp(uv, base + 0.0039, base + 0.1211);
    }
    vec4 texel = texture2D(uMap, uv);
    if (texel.a < 0.5) discard;
    float light = clamp(max(vBlock, vSky * uSunLevel), 0.04, 1.0);
    vec3 rgb = texel.rgb * vColor * light;
    float fogFactor = clamp((vDepth - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
    gl_FragColor = vec4(mix(rgb, uFogColor, fogFactor), texel.a * uOpacity);
    #include <colorspace_fragment>
  }
`;

export class World {
  constructor(scene, atlasTexture) {
    this.scene = scene;
    this.data = new Uint8Array(WORLD_X * HEIGHT * WORLD_Z);
    this.meshes = new Map(); // "cx,cz" -> { opaque, water }
    this.light = new LightEngine(this, WORLD_X, HEIGHT, WORLD_Z, CHUNK);
    this.sunLevel = 1;
    this.time = 0;
    this.lastRemesh = []; // chunk keys rebuilt by the latest setBlock

    const uniforms = (opacity, wobble) => ({
      uMap: { value: atlasTexture },
      uSunLevel: { value: 1.0 },
      uFogColor: { value: new THREE.Color(0x87ceeb) },
      uFogNear: { value: 70 },
      uFogFar: { value: 160 },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
      uWobble: { value: wobble },
    });
    // The shader discards texels with alpha < 0.5 (plants, torches, glass)
    this.opaqueMat = new THREE.ShaderMaterial({
      vertexShader: CHUNK_VERT, fragmentShader: CHUNK_FRAG, uniforms: uniforms(1.0, 0),
    });
    this.waterMat = new THREE.ShaderMaterial({
      vertexShader: CHUNK_VERT, fragmentShader: CHUNK_FRAG, uniforms: uniforms(0.7, 0.0035),
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
  }

  index(x, y, z) {
    return (y * WORLD_Z + z) * WORLD_X + x;
  }

  inBounds(x, y, z) {
    return x >= 0 && x < WORLD_X && y >= 0 && y < HEIGHT && z >= 0 && z < WORLD_Z;
  }

  getBlock(x, y, z) {
    if (!this.inBounds(x, y, z)) return Block.AIR;
    return this.data[this.index(x, y, z)];
  }

  isOpaque(x, y, z) {
    const id = this.getBlock(x, y, z);
    return id !== Block.AIR && BLOCK_DEFS[id].opaque;
  }

  isSolid(x, y, z) {
    const id = this.getBlock(x, y, z);
    return id !== Block.AIR && BLOCK_DEFS[id].solid;
  }

  setBlock(x, y, z, id) {
    if (!this.inBounds(x, y, z)) return;
    this.data[this.index(x, y, z)] = id;
    // Relight reports chunks whose light changed; the edit itself also
    // changes geometry and AO within a 1-cell halo around the block.
    const dirty = this.light.relight(x, y, z);
    const cx0 = (Math.max(0, x - 1) / CHUNK) | 0;
    const cx1 = (Math.min(WORLD_X - 1, x + 1) / CHUNK) | 0;
    const cz0 = (Math.max(0, z - 1) / CHUNK) | 0;
    const cz1 = (Math.min(WORLD_Z - 1, z + 1) / CHUNK) | 0;
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) dirty.add(cx + ',' + cz);
    }
    this.lastRemesh = [...dirty];
    for (const key of dirty) {
      const c = key.split(',');
      this.rebuildChunk(+c[0], +c[1]);
    }
    this.onEdit?.();
  }

  // Highest solid, non-water block at column (x, z), or -1
  heightAt(x, z) {
    for (let y = HEIGHT - 1; y >= 0; y--) {
      const id = this.getBlock(x, y, z);
      if (id !== Block.AIR && id !== Block.WATER && BLOCK_DEFS[id].solid) return y;
    }
    return -1;
  }

  getSkyLight(x, y, z) {
    if (!this.inBounds(x, y, z)) return y >= HEIGHT ? 15 : 0;
    return this.light.skyLight[this.index(x, y, z)];
  }

  getBlockLight(x, y, z) {
    if (!this.inBounds(x, y, z)) return 0;
    return this.light.blockLight[this.index(x, y, z)];
  }

  setSunLevel(f) {
    this.sunLevel = f;
    this.opaqueMat.uniforms.uSunLevel.value = f;
    this.waterMat.uniforms.uSunLevel.value = f;
  }

  setFog(hexColor, near, far) {
    for (const mat of [this.opaqueMat, this.waterMat]) {
      mat.uniforms.uFogColor.value.set(hexColor);
      mat.uniforms.uFogNear.value = near;
      mat.uniforms.uFogFar.value = far;
    }
  }

  tick(dt) {
    this.time += dt;
    this.opaqueMat.uniforms.uTime.value = this.time;
    this.waterMat.uniforms.uTime.value = this.time;
  }

  generate(seed) {
    const t0 = performance.now();
    const heightNoise = new Noise2D(seed);
    const tempNoise = new Noise2D((seed ^ 0x2c1b3c6d) >>> 0);
    const moistNoise = new Noise2D((seed ^ 0x668265d1) >>> 0);
    const gravelNoise = new Noise2D((seed ^ 0x1b56c4e9) >>> 0);
    const caveNoise = new Noise3D((seed ^ 0x85ebca6b) >>> 0);
    const rand = mulberry32((seed ^ 0x9e3779b9) >>> 0);

    const PLAINS = 0, FOREST = 1, DESERT = 2, SNOWY = 3;
    const col = (x, z) => z * WORLD_X + x;
    const smooth01 = (v, a, b) => {
      const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };

    // Temperature / moisture fields, rescaled to the full 0..1 range per map
    // so every seed gets all four biomes somewhere.
    const temp = new Float32Array(WORLD_X * WORLD_Z);
    const moist = new Float32Array(WORLD_X * WORLD_Z);
    let tMin = 1, tMax = 0, mMin = 1, mMax = 0;
    for (let z = 0; z < WORLD_Z; z++) {
      for (let x = 0; x < WORLD_X; x++) {
        const t = tempNoise.fractal(x * 0.011, z * 0.011, 3);
        const m = moistNoise.fractal(x * 0.013, z * 0.013, 3);
        temp[col(x, z)] = t;
        moist[col(x, z)] = m;
        if (t < tMin) tMin = t;
        if (t > tMax) tMax = t;
        if (m < mMin) mMin = m;
        if (m > mMax) mMax = m;
      }
    }

    // Per-column height: each biome has its own height curve and the result
    // is blended by biome weight, so borders ramp instead of stepping.
    const heights = new Int16Array(WORLD_X * WORLD_Z);
    const biomes = new Uint8Array(WORLD_X * WORLD_Z);
    for (let z = 0; z < WORLD_Z; z++) {
      for (let x = 0; x < WORLD_X; x++) {
        const i = col(x, z);
        const t = (temp[i] - tMin) / (tMax - tMin || 1);
        const m = (moist[i] - mMin) / (mMax - mMin || 1);
        const n = heightNoise.fractal(x * 0.018, z * 0.018, 4);

        const wSnowy = 1 - smooth01(t, 0.3, 0.42);
        const wDesert = smooth01(t, 0.6, 0.72) * (1 - smooth01(m, 0.45, 0.6));
        const rest = (1 - wSnowy) * (1 - wDesert);
        const wForest = rest * smooth01(m, 0.52, 0.64);
        const wPlains = rest - wForest;

        const h = Math.round(
          wPlains * (20 + n * 18) +
          wForest * (20 + n * 21) +
          wDesert * (24 + n * 9) +
          wSnowy * (22 + n * 36),
        );
        heights[i] = Math.max(2, Math.min(HEIGHT - 8, h));
        biomes[i] =
          wSnowy >= wDesert && wSnowy >= wForest && wSnowy >= wPlains ? SNOWY :
          wDesert >= wForest && wDesert >= wPlains ? DESERT :
          wForest >= wPlains ? FOREST : PLAINS;
      }
    }

    for (let z = 0; z < WORLD_Z; z++) {
      for (let x = 0; x < WORLD_X; x++) {
        const i = col(x, z);
        const h = heights[i];
        const b = biomes[i];
        const beach = h <= SEA_LEVEL + 1;
        const steep =
          Math.abs(h - heights[col(Math.max(0, x - 1), z)]) > 2 ||
          Math.abs(h - heights[col(Math.min(WORLD_X - 1, x + 1), z)]) > 2 ||
          Math.abs(h - heights[col(x, Math.max(0, z - 1))]) > 2 ||
          Math.abs(h - heights[col(x, Math.min(WORLD_Z - 1, z + 1))]) > 2;
        const gravel = gravelNoise.at(x * 0.11, z * 0.11) > 0.8;

        for (let y = 0; y <= h; y++) {
          let id;
          if (y === 0) id = Block.BEDROCK;
          else if (y < h - 3) id = Block.STONE;
          else if (b === DESERT || beach) id = Block.SAND;
          else if (b === SNOWY) {
            if (steep) id = Block.STONE; // exposed rock on steep slopes
            else if (y === h) id = h >= 46 ? Block.SNOW : Block.SNOWY_GRASS;
            else id = Block.DIRT;
          } else if (gravel) id = Block.GRAVEL;
          else id = y === h ? Block.GRASS : Block.DIRT;
          this.data[this.index(x, y, z)] = id;
        }
        for (let y = h + 1; y <= SEA_LEVEL; y++) {
          this.data[this.index(x, y, z)] = Block.WATER;
        }
      }
    }

    // Caves: carve where 3D fractal noise spikes, keeping the bedrock floor
    // and a roof under the surface; underwater columns are left intact so
    // lakes don't drain into them.
    for (let z = 0; z < WORLD_Z; z++) {
      for (let x = 0; x < WORLD_X; x++) {
        const h = heights[col(x, z)];
        if (h < SEA_LEVEL) continue;
        for (let y = 2; y <= h - 4; y++) {
          if (caveNoise.fractal(x * 0.065, y * 0.1, z * 0.065, 2) > 0.66) {
            this.data[this.index(x, y, z)] = Block.AIR;
          }
        }
      }
    }

    // Ore veins: short random walks that only replace stone
    const veins = (count, yMin, yMax, ore, size) => {
      for (let i = 0; i < count; i++) {
        let x = Math.floor(rand() * WORLD_X);
        let z = Math.floor(rand() * WORLD_Z);
        let y = yMin + Math.floor(rand() * (yMax - yMin + 1));
        const len = 2 + Math.floor(rand() * size);
        for (let n = 0; n < len; n++) {
          if (this.inBounds(x, y, z) && this.data[this.index(x, y, z)] === Block.STONE) {
            this.data[this.index(x, y, z)] = ore;
          }
          x += Math.floor(rand() * 3) - 1;
          z += Math.floor(rand() * 3) - 1;
          y = Math.max(yMin, Math.min(yMax, y + Math.floor(rand() * 3) - 1));
        }
      }
    };
    veins(120, 4, 46, Block.COAL_ORE, 7);
    veins(70, 2, 31, Block.IRON_ORE, 5);
    veins(26, 2, 15, Block.GOLD_ORE, 4);
    veins(20, 2, 11, Block.DIAMOND_ORE, 3);

    // Trees (dense in forests, sparse on plains) and desert cacti
    for (let z = 3; z < WORLD_Z - 3; z++) {
      for (let x = 3; x < WORLD_X - 3; x++) {
        const b = biomes[col(x, z)];
        const r = rand();
        if (b === DESERT) {
          if (r < 0.004) this.plantCactus(x, z, rand);
        } else if (r < (b === FOREST ? 0.022 : b === PLAINS ? 0.004 : 0)) {
          this.plantTree(x, z, rand);
        }
      }
    }

    // Surface plants: ~8% tall grass, ~1% flowers on plains/forest grass
    for (let z = 0; z < WORLD_Z; z++) {
      for (let x = 0; x < WORLD_X; x++) {
        const b = biomes[col(x, z)];
        const r = rand();
        if ((b !== PLAINS && b !== FOREST) || r >= 0.09) continue;
        const h = this.heightAt(x, z);
        if (h < 0 || h + 1 >= HEIGHT) continue;
        if (this.getBlock(x, h, z) !== Block.GRASS) continue;
        if (this.getBlock(x, h + 1, z) !== Block.AIR) continue;
        this.data[this.index(x, h + 1, z)] =
          r < 0.08 ? Block.TALL_GRASS :
          r < 0.085 ? Block.FLOWER_RED : Block.FLOWER_YELLOW;
      }
    }

    const t1 = performance.now();
    this.light.computeAll();
    this.stats = { genMs: t1 - t0, lightMs: performance.now() - t1, meshMs: 0 };
  }

  plantTree(x, z, rand) {
    const h = this.heightAt(x, z);
    if (h < 0 || this.getBlock(x, h, z) !== Block.GRASS) return;
    const trunk = 4 + Math.floor(rand() * 2);
    if (h + trunk + 2 >= HEIGHT) return;

    this.data[this.index(x, h, z)] = Block.DIRT;
    for (let y = h + 1; y <= h + trunk; y++) {
      this.data[this.index(x, y, z)] = Block.LOG;
    }
    // Canopy: two wide layers around the trunk top, one small cap above
    for (let ly = h + trunk - 1; ly <= h + trunk + 1; ly++) {
      const r = ly === h + trunk + 1 ? 1 : 2;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx === 0 && dz === 0 && ly <= h + trunk) continue;
          if (Math.abs(dx) === r && Math.abs(dz) === r && rand() < 0.5) continue;
          const tx = x + dx, tz = z + dz;
          if (this.getBlock(tx, ly, tz) === Block.AIR) {
            this.data[this.index(tx, ly, tz)] = Block.LEAVES;
          }
        }
      }
    }
  }

  plantCactus(x, z, rand) {
    const h = this.heightAt(x, z);
    if (h <= SEA_LEVEL || this.getBlock(x, h, z) !== Block.SAND) return;
    const tall = 1 + Math.floor(rand() * 3);
    for (let y = h + 1; y <= Math.min(h + tall, HEIGHT - 2); y++) {
      if (this.getBlock(x, y, z) !== Block.AIR) break;
      this.data[this.index(x, y, z)] = Block.CACTUS;
    }
  }

  buildAllChunks() {
    const t0 = performance.now();
    for (let cz = 0; cz < WORLD_CZ; cz++) {
      for (let cx = 0; cx < WORLD_CX; cx++) {
        this.rebuildChunk(cx, cz);
      }
    }
    if (this.stats) this.stats.meshMs = performance.now() - t0;
  }

  rebuildChunk(cx, cz) {
    if (cx < 0 || cx >= WORLD_CX || cz < 0 || cz >= WORLD_CZ) return;
    const key = `${cx},${cz}`;
    const old = this.meshes.get(key);
    if (old) {
      for (const mesh of [old.opaque, old.water]) {
        if (!mesh) continue;
        this.scene.remove(mesh);
        mesh.geometry.dispose();
      }
      this.meshes.delete(key);
    }

    const opaque = { pos: [], uv: [], col: [], sky: [], blk: [], idx: [] };
    const water = { pos: [], uv: [], col: [], sky: [], blk: [], idx: [] };
    const data = this.data;
    const skyArr = this.light.skyLight;
    const blkArr = this.light.blockLight;
    const x0 = cx * CHUNK;
    const z0 = cz * CHUNK;

    for (let y = 0; y < HEIGHT; y++) {
      for (let z = z0; z < z0 + CHUNK; z++) {
        for (let x = x0; x < x0 + CHUNK; x++) {
          const id = data[this.index(x, y, z)];
          if (id === Block.AIR) continue;
          const def = BLOCK_DEFS[id];
          const isWater = id === Block.WATER;

          if (def.cross) {
            this.emitCross(opaque, x, y, z, def.tiles[1]);
            continue;
          }

          for (const face of FACES) {
            const nid = this.getBlock(x + face.dir[0], y + face.dir[1], z + face.dir[2]);
            if (isWater) {
              if (nid !== Block.AIR) continue; // water surface only against air
            } else if (def.glass) {
              if (nid !== Block.AIR && BLOCK_DEFS[nid].glass) continue; // cull only glass-glass seams
            } else if (OPAQUE[nid]) {
              continue;
            }

            const tile = face.dir[1] === 1 ? def.tiles[0]
              : face.dir[1] === -1 ? def.tiles[2] : def.tiles[1];
            const tu = tile % ATLAS_COLS;
            const tv = (tile / ATLAS_COLS) | 0;
            const target = isWater ? water : opaque;
            const base = target.pos.length / 3;

            for (let ci = 0; ci < 4; ci++) {
              const corner = face.corners[ci];
              // One pass over the 4 sample cells of this vertex: AO from the
              // side/corner blocks, smooth light averaged over all 4 (cells
              // with full light opacity contribute 0).
              const smp = corner.samples;
              let s1 = 0, s2 = 0, sc = 0, sky = 0, blk = 0;
              for (let i = 0; i < 12; i += 3) {
                const sx = x + smp[i];
                const sy = y + smp[i + 1];
                const sz = z + smp[i + 2];
                if (sy >= HEIGHT || sx < 0 || sx >= WORLD_X || sz < 0 || sz >= WORLD_Z) {
                  if (sy >= 0) sky += 15; // outside the world reads as open sky
                  continue;
                }
                if (sy < 0) continue;
                const li = (sy * WORLD_Z + sz) * WORLD_X + sx;
                const sid = data[li];
                if (i > 0 && OPAQUE[sid]) {
                  if (i === 3) s1 = 1; else if (i === 6) s2 = 1; else sc = 1;
                }
                if (LIGHT_OPACITY[sid] < 15) {
                  sky += skyArr[li];
                  blk += blkArr[li];
                }
              }
              let c = face.shade;
              if (!isWater) c *= AO_LEVELS[s1 && s2 ? 0 : 3 - (s1 + s2 + sc)];
              target.pos.push(x + corner.pos[0], y + corner.pos[1], z + corner.pos[2]);
              target.uv.push(
                (tu + corner.uv[0]) / ATLAS_COLS,
                1 - (tv + 1 - corner.uv[1]) / ATLAS_ROWS,
              );
              target.col.push(c, c, c);
              target.sky.push(sky / 60); // 4 cells x 15 levels
              target.blk.push(blk / 60);
            }
            target.idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
          }
        }
      }
    }

    const entry = {
      opaque: this.makeMesh(opaque, this.opaqueMat),
      water: this.makeMesh(water, this.waterMat),
    };
    this.meshes.set(key, entry);
  }

  // Cross block (plants, torches): two diagonal quads through the cell, each
  // emitted with both windings so they read from every side. No AO, shade 1,
  // the cell's own light on every vertex.
  emitCross(target, x, y, z, tile) {
    const tu = tile % ATLAS_COLS;
    const tv = (tile / ATLAS_COLS) | 0;
    const li = this.index(x, y, z);
    const sky = this.light.skyLight[li] / 15;
    const blk = this.light.blockLight[li] / 15;
    const quads = [
      [[0, 0, 0], [1, 0, 1], [0, 1, 0], [1, 1, 1]],
      [[1, 0, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1]],
    ];
    const uvs = [[0, 0], [1, 0], [0, 1], [1, 1]];
    for (const quad of quads) {
      const base = target.pos.length / 3;
      for (let i = 0; i < 4; i++) {
        target.pos.push(x + quad[i][0], y + quad[i][1], z + quad[i][2]);
        target.uv.push(
          (tu + uvs[i][0]) / ATLAS_COLS,
          1 - (tv + 1 - uvs[i][1]) / ATLAS_ROWS,
        );
        target.col.push(1, 1, 1);
        target.sky.push(sky);
        target.blk.push(blk);
      }
      target.idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
      target.idx.push(base + 2, base + 1, base, base + 3, base + 1, base + 2);
    }
  }

  makeMesh(buf, material) {
    if (buf.idx.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3));
    geo.setAttribute('aSky', new THREE.Float32BufferAttribute(buf.sky, 1));
    geo.setAttribute('aBlock', new THREE.Float32BufferAttribute(buf.blk, 1));
    geo.setIndex(buf.idx);
    const mesh = new THREE.Mesh(geo, material);
    mesh.frustumCulled = true;
    this.scene.add(mesh);
    return mesh;
  }
}
