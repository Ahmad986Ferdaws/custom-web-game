// Day/night sky: drives sun level + fog color on the world materials and
// renders a sun, moon, star field and a drifting cloud layer. The celestial
// bodies sit on a rig that follows the camera POSITION (never its rotation)
// so they read as infinitely far away.
//
// Sun/moon/star materials keep transparent:false with custom normal-alpha
// blending: transparent:true would move them to the transparent pass, which
// renders after the opaque terrain — with depth testing off they would bleed
// through hills. In the opaque pass their negative renderOrder draws them
// first and the terrain always paints over them.

import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { WORLD_X, WORLD_Z } from './world.js';

export const DAY_LENGTH = 600; // real seconds per full in-game day

const NIGHT = new THREE.Color(0x0a0e24);
const DUSK = new THREE.Color(0xfda86b);
const DAY = new THREE.Color(0x87ceeb);

const ORBIT_R = 280; // beyond the fog, inside the camera far plane
const STAR_R = 300;
const CLOUD_Y = 80;
const CLOUD_SPEED = 0.003; // texture offset per second (+x drift)

// Normal alpha blending that stays in the opaque render pass (see header)
const OPAQUE_BLEND = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.SrcAlphaFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
};

function smoothstep(v, a, b) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function canvasTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Warm radial glow around a crisp square core
function sunTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 31);
  g.addColorStop(0, 'rgba(255, 246, 210, 1)');
  g.addColorStop(0.5, 'rgba(255, 206, 110, 0.8)');
  g.addColorStop(1, 'rgba(255, 170, 60, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = 'rgb(255, 243, 196)';
  ctx.fillRect(21, 21, 22, 22);
  return canvasTexture(c);
}

// Pale disc with a few darker blotches
function moonTexture(rand) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgb(214, 220, 232)';
  ctx.beginPath();
  ctx.arc(32, 32, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgb(168, 177, 198)';
  for (let i = 0; i < 7; i++) {
    const a = rand() * Math.PI * 2;
    const d = rand() * 15;
    ctx.beginPath();
    ctx.arc(32 + Math.cos(a) * d, 32 + Math.sin(a) * d, 2 + rand() * 4, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvasTexture(c);
}

// Pixelated cloud alpha map: tileable value noise (each octave's lattice
// wraps at its own grid size) pushed through a two-step threshold.
function cloudTexture(seed) {
  const SIZE = 64;
  const rand = mulberry32(seed);
  const octaves = [8, 16, 32].map((n) => {
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    return { n, g };
  });
  const sample = (o, u, v) => {
    const x = u * o.n;
    const y = v * o.n;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const sx = (x - xi) ** 2 * (3 - 2 * (x - xi));
    const sy = (y - yi) ** 2 * (3 - 2 * (y - yi));
    const at = (ix, iy) => o.g[(iy % o.n) * o.n + (ix % o.n)];
    const a = at(xi, yi);
    const b = at(xi + 1, yi);
    const c = at(xi, yi + 1);
    const d = at(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const n = 0.55 * sample(octaves[0], u, v) +
        0.3 * sample(octaves[1], u, v) +
        0.15 * sample(octaves[2], u, v);
      const i = (y * SIZE + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = n > 0.62 ? 200 : n > 0.56 ? 130 : 0;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

export class Sky {
  constructor(scene, camera, world) {
    this.scene = scene;
    this.camera = camera;
    this.world = world;
    this.time = 0.30; // 0 = midnight, 0.5 = noon
    this.skyColor = new THREE.Color(DAY);
    this.fogNear = 70;
    this.fogFar = 160;
    this.cloudOffset = 0;

    this.rig = new THREE.Group();
    scene.add(this.rig);

    const rand = mulberry32(0x51c7a11e);
    this.sun = this.addBillboard(sunTexture(), 46, -10);
    this.moon = this.addBillboard(moonTexture(rand), 30, -11);
    this.stars = this.addStars(rand, 450);
    this.clouds = this.addClouds();

    this.update(0);
  }

  addBillboard(texture, size, order) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({
        map: texture, depthWrite: false, depthTest: false, fog: false, ...OPAQUE_BLEND,
      }),
    );
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    this.rig.add(mesh);
    return mesh;
  }

  addStars(rand, count) {
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const u = rand() * 2 - 1; // uniform over the sphere
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u) * STAR_R;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = u * STAR_R;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xc8d4ff, size: 3, sizeAttenuation: false, opacity: 0,
      depthWrite: false, depthTest: false, fog: false,
      blending: THREE.AdditiveBlending,
    }));
    points.renderOrder = -12;
    points.frustumCulled = false;
    this.rig.add(points);
    return points;
  }

  addClouds() {
    this.cloudMat = new THREE.MeshBasicMaterial({
      map: cloudTexture(0xc1a0d5), transparent: true, depthWrite: false,
      side: THREE.DoubleSide, opacity: 0.85,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(512, 512), this.cloudMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(WORLD_X / 2, CLOUD_Y, WORLD_Z / 2);
    this.scene.add(mesh);
    return mesh;
  }

  setFogDistance(far) {
    this.fogFar = far;
    this.fogNear = Math.max(10, far - 90); // keep the 90-unit fade band
  }

  update(dt) {
    this.time = (this.time + dt / DAY_LENGTH) % 1;
    this.world.tick(dt);

    const angle = (this.time - 0.25) * Math.PI * 2; // 0 at sunrise
    const elev = Math.sin(angle); // sun elevation, -1..1

    const lit = smoothstep(elev, -0.06, 0.3);
    this.world.setSunLevel(0.12 + 0.88 * lit); // 0.12 moonlit floor

    // night <-> day, pulled toward the warm tint while the sun skims the horizon
    const day = smoothstep(elev, -0.14, 0.32);
    const warm = Math.max(0, 1 - Math.abs(elev) / 0.32);
    this.skyColor.copy(NIGHT).lerp(DAY, day).lerp(DUSK, warm * warm * 0.9);
    this.world.setFog(this.skyColor.getHex(), this.fogNear, this.fogFar);
    if (this.scene.fog) this.scene.fog.color.copy(this.skyColor);

    this.rig.position.copy(this.camera.position);
    this.sun.position.set(Math.cos(angle) * ORBIT_R, Math.sin(angle) * ORBIT_R, ORBIT_R * 0.18);
    this.moon.position.set(-Math.cos(angle) * ORBIT_R, -Math.sin(angle) * ORBIT_R, ORBIT_R * -0.18);
    this.sun.lookAt(this.camera.position);
    this.moon.lookAt(this.camera.position);

    this.stars.material.opacity = 0.9 * (1 - smoothstep(elev, -0.18, 0.05));
    this.stars.rotation.z = angle;

    this.cloudOffset += dt * CLOUD_SPEED;
    this.cloudMat.map.offset.x = -this.cloudOffset;
    this.cloudMat.color.setScalar(0.35 + 0.65 * lit); // clouds darken at night
  }
}
