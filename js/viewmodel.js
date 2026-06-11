// Held-block viewmodel: a small cube parented to the camera, anchored
// bottom-right, textured from the atlas with the selected hotbar block.
// Idle breathing + walk sway, and a quick swing arc on click. Drawn last
// with depth testing off so it never clips into terrain.

import * as THREE from 'three';
import { BLOCK_DEFS, ATLAS_COLS, ATLAS_ROWS } from './blocks.js';

// BoxGeometry face order +x,-x,+y,-y,+z,-z -> index into tiles [top,side,bottom]
const FACE_TILE = [1, 1, 0, 2, 1, 1];
const FACE_SHADE = [0.8, 0.7, 1.0, 0.55, 0.9, 0.75];
const SWING_TIME = 0.22;

export class Viewmodel {
  constructor(camera, scene, atlasTexture) {
    scene.add(camera); // children of the camera only render if it's in the graph

    this.geo = new THREE.BoxGeometry(0.34, 0.34, 0.34);
    const shade = new Float32Array(24 * 3);
    for (let f = 0; f < 6; f++) {
      shade.fill(FACE_SHADE[f], f * 12, f * 12 + 12);
    }
    this.geo.setAttribute('color', new THREE.BufferAttribute(shade, 3));
    this.baseUv = this.geo.attributes.uv.array.slice();

    this.mesh = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({
      map: atlasTexture, vertexColors: true, transparent: true,
      depthTest: false, fog: false,
    }));
    this.mesh.renderOrder = 30;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    camera.add(this.mesh);

    this.time = 0;
    this.swingT = 1; // 1 = swing finished
  }

  setBlock(id) {
    const tiles = BLOCK_DEFS[id].tiles;
    const uv = this.geo.attributes.uv;
    for (let f = 0; f < 6; f++) {
      const tile = tiles[FACE_TILE[f]];
      const tu = tile % ATLAS_COLS;
      const tv = (tile / ATLAS_COLS) | 0;
      for (let v = 0; v < 4; v++) {
        const i = (f * 4 + v) * 2;
        uv.array[i] = (tu + this.baseUv[i]) / ATLAS_COLS;
        uv.array[i + 1] = 1 - (tv + 1 - this.baseUv[i + 1]) / ATLAS_ROWS;
      }
    }
    uv.needsUpdate = true;
  }

  swing() {
    this.swingT = 0;
  }

  update(dt, player, visible) {
    this.mesh.visible = visible;
    if (!visible) return;
    this.time += dt;
    if (this.swingT < 1) this.swingT = Math.min(1, this.swingT + dt / SWING_TIME);

    const walk = player.onGround
      ? Math.min(1, Math.hypot(player.vel.x, player.vel.z) / 4.5) : 0;
    const swing = Math.sin(this.swingT * Math.PI); // 0 -> 1 -> 0 arc
    const swayX = Math.sin(player.bobPhase) * 0.02 * walk;
    const swayY = -Math.abs(Math.cos(player.bobPhase)) * 0.012 * walk +
      Math.sin(this.time * 1.7) * 0.006;

    this.mesh.position.set(
      0.34 + swayX,
      -0.32 + swayY - swing * 0.12,
      -0.62 - swing * 0.1,
    );
    this.mesh.rotation.set(0.18 - swing * 1.0, 0.62 + swing * 0.35, 0);
  }
}
