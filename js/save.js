// World persistence: RLE + base64 snapshot of the voxel grid in localStorage.
//
// Save format (JSON under "voxelcraft.save.v1"):
//   { version: 1, seed, time, selected,
//     player: { x, y, z, yaw, pitch, flying },
//     data: base64( runs of [runLength: uint16 LE, blockId: uint8] ) }
//
// Restore sequence (implemented by the integrator in main.js):
//   const s = loadWorld();
//   if (s) {
//     world.data.set(s.data);       // instead of world.generate(s.seed)
//     world.light.computeAll();
//     world.buildAllChunks();
//     Object.assign(player.pos, s.player);   // x/y/z (extra keys are harmless
//     player.yaw = s.player.yaw;             //  but copy fields explicitly if
//     player.pitch = s.player.pitch;         //  preferred)
//     player.flying = s.player.flying;
//     player.syncCamera();
//     sky.time = s.time;
//     selectSlot(s.selected);
//   }

import { WORLD_X, WORLD_Z, HEIGHT } from './world.js';

export const SAVE_KEY = 'voxelcraft.save.v1';

const WORLD_BYTES = WORLD_X * HEIGHT * WORLD_Z;
const MAX_RUN = 0xffff;
const B64_CHUNK = 0x8000; // keep String.fromCharCode arg counts stack-safe

export function encodeRLE(src) {
  const runs = [];
  for (let i = 0; i < src.length;) {
    const id = src[i];
    let n = 1;
    while (n < MAX_RUN && i + n < src.length && src[i + n] === id) n++;
    runs.push(n, id);
    i += n;
  }
  const out = new Uint8Array((runs.length / 2) * 3);
  for (let r = 0, o = 0; r < runs.length; r += 2, o += 3) {
    out[o] = runs[r] & 0xff;
    out[o + 1] = runs[r] >> 8;
    out[o + 2] = runs[r + 1];
  }
  return out;
}

// Returns null unless the runs decode to exactly expectedLength bytes.
export function decodeRLE(bytes, expectedLength) {
  if (bytes.length % 3 !== 0) return null;
  const out = new Uint8Array(expectedLength);
  let o = 0;
  for (let i = 0; i < bytes.length; i += 3) {
    const n = bytes[i] | (bytes[i + 1] << 8);
    if (n === 0 || o + n > expectedLength) return null;
    out.fill(bytes[i + 2], o, o + n);
    o += n;
  }
  return o === expectedLength ? out : null;
}

export function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += B64_CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + B64_CHUNK));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function saveWorld({ world, seed, player, sky, selected }) {
  const payload = {
    version: 1,
    seed,
    time: sky.time,
    selected,
    player: {
      x: player.pos.x, y: player.pos.y, z: player.pos.z,
      yaw: player.yaw, pitch: player.pitch, flying: player.flying,
    },
    data: bytesToBase64(encodeRLE(world.data)),
  };
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false; // quota exceeded or storage unavailable
  }
}

export function loadWorld() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (s?.version !== 1 || typeof s.data !== 'string') return null;
    const p = s.player;
    if (![s.seed, s.time, s.selected, p?.x, p?.y, p?.z, p?.yaw, p?.pitch]
      .every(Number.isFinite)) return null;
    const data = decodeRLE(base64ToBytes(s.data), WORLD_BYTES);
    if (!data) return null;
    return {
      seed: s.seed | 0,
      time: s.time,
      selected: s.selected | 0,
      player: { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, flying: !!p.flying },
      data,
    };
  } catch {
    return null; // corrupt JSON / bad base64 / storage unavailable
  }
}

export function hasSave() {
  try {
    return localStorage.getItem(SAVE_KEY) !== null;
  } catch {
    return false;
  }
}

export function clearSave() {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch { /* storage unavailable */ }
}

// Round-trips a synthetic array (including a run longer than 0xffff, which
// must split across two runs) through encode -> base64 -> decode.
export function selfTest() {
  const src = new Uint8Array(70000 + 257);
  src.fill(7, 0, 70000);
  for (let i = 0; i < 257; i++) src[70000 + i] = i & 0xff;
  const back = decodeRLE(base64ToBytes(bytesToBase64(encodeRLE(src))), src.length);
  if (!back || back.length !== src.length) return false;
  for (let i = 0; i < src.length; i++) if (back[i] !== src[i]) return false;
  return true;
}
