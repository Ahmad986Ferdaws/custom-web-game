// Voxelcraft — entry point. Scene setup, module wiring, hotbar UI, game loop.

import * as THREE from 'three';
import { Block, BLOCK_DEFS, HOTBAR, makeAtlas, drawTileThumb } from './blocks.js';
import { World, WORLD_X, WORLD_Z } from './world.js';
import { Player } from './player.js';
import { raycastVoxel } from './raycast.js';
import { Sky } from './sky.js';
import { Viewmodel } from './viewmodel.js';
import { GameAudio } from './audio.js';
import { Particles } from './particles.js';
import { saveWorld, loadWorld, clearSave } from './save.js';
import { UI, UIState } from './ui.js';

const SKY = 0x87ceeb;
const REACH = 6;
const SPRINT_FOV = 10; // added on top of the FOV setting while sprinting
const UNDERWATER = 0x0e4a73;
const AUTOSAVE_S = 20;

// Plain integers are used as-is; any other seed text hashes via FNV-1a,
// so the same phrase always maps to the same int32 seed.
function seedFrom(str) {
  if (/^-?\d+$/.test(str)) return Number.parseInt(str, 10) | 0;
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h | 0;
}
const randomSeed = () => (Math.random() * 0x7fffffff) | 0;

// --- Renderer / scene ---------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(SKY);
document.getElementById('game').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(SKY, 70, 160);

const camera = new THREE.PerspectiveCamera(
  75, window.innerWidth / window.innerHeight, 0.1, 500,
);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- World (restored from the save when one exists) -----------------------
const atlas = makeAtlas();
const world = new World(scene, atlas.texture);
const saved = loadWorld();
let seed = saved ? saved.seed : randomSeed();
if (saved) {
  world.data.set(saved.data);
  world.light.computeAll();
} else {
  world.generate(seed);
}
world.buildAllChunks();

const player = new Player(camera, world);
if (saved) {
  player.pos = { x: saved.player.x, y: saved.player.y, z: saved.player.z };
  player.yaw = saved.player.yaw;
  player.pitch = saved.player.pitch;
  player.flying = saved.player.flying;
  player.syncCamera();
} else {
  player.spawn();
}

const sky = new Sky(scene, camera, world);
if (saved) sky.time = saved.time;
const viewmodel = new Viewmodel(camera, scene, atlas.texture);
const audio = new GameAudio();
const particles = new Particles(scene, atlas.canvas);

// Block highlight outline
const highlight = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
  new THREE.LineBasicMaterial({ color: 0x111111 }),
);
highlight.visible = false;
scene.add(highlight);

// --- Hotbar ---------------------------------------------------------------
const hud = document.getElementById('hud');
const hotbarEl = document.getElementById('hotbar');
const underwaterEl = document.getElementById('underwater');

let selected = 0;
const slotEls = HOTBAR.map((id, i) => {
  const slot = document.createElement('div');
  slot.className = 'slot';
  const canvas = document.createElement('canvas');
  canvas.width = 40;
  canvas.height = 40;
  drawTileThumb(atlas.canvas, BLOCK_DEFS[id].tiles[1], canvas);
  const num = document.createElement('span');
  num.textContent = i + 1;
  slot.append(canvas, num);
  hotbarEl.appendChild(slot);
  return slot;
});

function selectSlot(i) {
  selected = (i + HOTBAR.length) % HOTBAR.length;
  slotEls.forEach((el, j) => el.classList.toggle('selected', j === selected));
  document.getElementById('block-name').textContent = BLOCK_DEFS[HOTBAR[selected]].name;
  viewmodel.setBlock(HOTBAR[selected]);
  audio.uiClick();
}
selectSlot(saved ? saved.selected : 0);

// Inventory/middle-click pick: select if already on the hotbar, otherwise
// the picked block replaces the current slot.
function pickBlock(id) {
  const i = HOTBAR.indexOf(id);
  if (i >= 0) {
    selectSlot(i);
    return;
  }
  HOTBAR[selected] = id;
  drawTileThumb(atlas.canvas, BLOCK_DEFS[id].tiles[1], slotEls[selected].querySelector('canvas'));
  selectSlot(selected);
}

// --- Save / new world ------------------------------------------------------
let dirty = false;
world.onEdit = () => { dirty = true; };

function doSave() {
  if (saveWorld({ world, seed, player, sky, selected })) {
    dirty = false;
    ui.setHasSave(true);
  }
}
setInterval(() => { if (dirty) doSave(); }, AUTOSAVE_S * 1000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && dirty) doSave();
});

function startNewWorld(seedStr) {
  clearSave();
  seed = seedStr ? seedFrom(seedStr) : randomSeed();
  world.data.fill(Block.AIR); // generate() only writes terrain cells
  world.generate(seed);
  world.buildAllChunks();
  player.flying = false;
  player.spawn();
  sky.time = 0.30;
  selectSlot(0);
  dirty = false;
  ui.setHasSave(false);
  window.GAME.seed = seed;
}

// --- UI / settings ----------------------------------------------------------
const ui = new UI({
  atlasCanvas: atlas.canvas,
  hasSave: !!saved, // only offer Continue for a save that actually loads
  hooks: {
    onNewWorld: startNewWorld,
    onPickBlock: pickBlock,
    onSettingsChanged: applySettings,
    lockPointer: () => {
      // Chrome throttles relock right after an Esc exit; swallow the
      // rejection and the UI simply stays on the pause screen.
      renderer.domElement.requestPointerLock()?.catch?.(() => {});
    },
  },
});

let baseFov = ui.settings.fov;

function applySettings(s) {
  baseFov = s.fov;
  player.sensitivity = s.sensitivity;
  player.bobEnabled = s.viewBob;
  sky.setFogDistance(s.renderDist);
  scene.fog.near = sky.fogNear;
  scene.fog.far = sky.fogFar;
  audio.setVolume(s.volume / 100);
}
applySettings(ui.settings);
camera.fov = baseFov;
camera.updateProjectionMatrix();

document.addEventListener('pointerlockchange', () => {
  ui.onPointerLockChanged(!!document.pointerLockElement);
});

// --- Audio wiring -----------------------------------------------------------
// init() is idempotent and also resumes a suspended context, so it can ride
// on every gesture (autoplay policy requires the first one).
document.addEventListener('pointerdown', () => audio.init());
document.addEventListener('keydown', () => audio.init());
document.addEventListener('click', (e) => {
  if (e.target.closest('.btn')) audio.uiClick();
});

player.events.on('step', () => audio.footstep(world.getBlock(
  Math.floor(player.pos.x), Math.floor(player.pos.y) - 1, Math.floor(player.pos.z),
)));
player.events.on('jump', () => audio.jump());
player.events.on('land', (impact) => audio.land(impact));
player.events.on('surface', () => audio.surface());
player.events.on('splash', () => {
  audio.splash();
  particles.spawnSplash(player.pos.x, player.pos.y + 0.4, player.pos.z);
});

// --- Input -------------------------------------------------------------------
document.addEventListener('keydown', (e) => {
  if (ui.state !== UIState.PLAYING) return;
  if (e.code === 'KeyT' && !e.repeat) sky.time = (sky.time + 0.1) % 1;
  if (e.code.startsWith('Digit')) {
    const n = Number(e.code.slice(5));
    if (n >= 1 && n <= HOTBAR.length) selectSlot(n - 1);
  }
});
document.addEventListener('wheel', (e) => {
  if (document.pointerLockElement) selectSlot(selected + (e.deltaY > 0 ? 1 : -1));
});

// --- Block interaction ----------------------------------------------------
const lookDir = new THREE.Vector3();
let target = null;

document.addEventListener('mousedown', (e) => {
  if (!document.pointerLockElement) return;
  if (e.button === 0 || e.button === 2) viewmodel.swing();
  if (!target) return;
  if (e.button === 0) {
    // break
    const id = world.getBlock(target.x, target.y, target.z);
    if (BLOCK_DEFS[id]?.breakable) {
      world.setBlock(target.x, target.y, target.z, Block.AIR);
      particles.spawnBreak(target.x, target.y, target.z, id, BLOCK_DEFS);
      audio.blockBreak(id);
    }
  } else if (e.button === 2) {
    // place against the hit face
    const px = target.x + target.face[0];
    const py = target.y + target.face[1];
    const pz = target.z + target.face[2];
    const existing = world.getBlock(px, py, pz);
    if ((existing === Block.AIR || existing === Block.WATER) &&
        !player.intersectsBlock(px, py, pz)) {
      world.setBlock(px, py, pz, HOTBAR[selected]);
      audio.blockPlace(HOTBAR[selected]);
    }
  } else if (e.button === 1) {
    // pick block into hotbar
    const id = world.getBlock(target.x, target.y, target.z);
    if (BLOCK_DEFS[id]?.breakable) pickBlock(id);
  }
});
document.addEventListener('contextmenu', (e) => e.preventDefault());

// --- Loop -----------------------------------------------------------------
let last = performance.now();
let fpsTime = 0;
let fpsFrames = 0;

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;

  if (document.pointerLockElement && ui.state === UIState.PLAYING) player.update(dt);

  sky.update(dt);
  audio.setTimeOfDay(sky.time);
  particles.update(dt, world);

  // Underwater overrides win over the fog the sky just wrote for this frame
  const submerged = player.eyeInWater;
  if (submerged) world.setFog(UNDERWATER, 2, 26);
  renderer.setClearColor(submerged ? UNDERWATER : sky.skyColor);
  underwaterEl.style.display = submerged ? 'block' : 'none';

  const targetFov = baseFov + (player.sprinting ? SPRINT_FOV : 0);
  if (Math.abs(camera.fov - targetFov) > 0.005) {
    camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
    camera.updateProjectionMatrix();
  }

  viewmodel.update(dt, player, ui.state === UIState.PLAYING);

  camera.getWorldDirection(lookDir);
  target = raycastVoxel(world, camera.position, lookDir, REACH);
  highlight.visible = !!target;
  if (target) highlight.position.set(target.x + 0.5, target.y + 0.5, target.z + 0.5);

  renderer.render(scene, camera);

  fpsFrames++;
  fpsTime += dt;
  if (fpsTime >= 0.25) { // ~4 Hz: HUD line + F3 panel
    const fps = Math.round(fpsFrames / fpsTime);
    const h = sky.time * 24;
    const clock = `${String(h | 0).padStart(2, '0')}:${String(((h % 1) * 60) | 0).padStart(2, '0')}`;
    hud.textContent =
      `${fps} fps | x ${player.pos.x.toFixed(1)} y ${player.pos.y.toFixed(1)} z ${player.pos.z.toFixed(1)}` +
      ` | seed ${seed} | ${clock}${player.flying ? ' | FLYING' : ''}`;
    if (ui.debugVisible) {
      const ex = Math.floor(camera.position.x);
      const ey = Math.floor(camera.position.y);
      const ez = Math.floor(camera.position.z);
      const tid = target ? world.getBlock(target.x, target.y, target.z) : 0;
      ui.setDebugInfo({
        fps,
        pos: `${player.pos.x.toFixed(2)} ${player.pos.y.toFixed(2)} ${player.pos.z.toFixed(2)}`,
        facing: `yaw ${player.yaw.toFixed(2)} pitch ${player.pitch.toFixed(2)}`,
        target: target
          ? `${BLOCK_DEFS[tid]?.name ?? 'Air'} (${target.x} ${target.y} ${target.z})`
          : '-',
        light: `sky ${world.getSkyLight(ex, ey, ez)} block ${world.getBlockLight(ex, ey, ez)}`,
        seed,
        clock,
      });
    }
    fpsTime = 0;
    fpsFrames = 0;
  }

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Exposed for debugging in the console
window.GAME = {
  world, player, sky, viewmodel, audio, particles, ui,
  scene, renderer, seed, WORLD_X, WORLD_Z,
};
