// First-person player: mouse look, walk/jump/swim/fly, AABB collision against voxels.
//
// Movement resolves one axis at a time — if moving along an axis would put the
// player's box inside a solid block, that axis component is cancelled. This is
// the simplest collision scheme that still slides cleanly along walls.

import { Block } from './blocks.js';

const HALF_W = 0.3;
const BODY_H = 1.8;
const EYE_H = 1.62;
const GRAVITY = 28;
const JUMP_V = 9;
const WALK_SPEED = 4.5;
const SPRINT_SPEED = 6.5;
const FLY_SPEED = 10;
const SWIM_FACTOR = 0.6; // horizontal speed multiplier in water
const SINK_MAX = -3;
const SWIM_UP = 4;
const SHORE_HOP = 4.5; // enough to pop over a 1-block shore
const BOB_AMP = 0.045;
const STEP_LEN = 2.2; // meters walked per "step" event

export class Player {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.pos = { x: 0, y: 0, z: 0 }; // feet position
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = 0;
    this.pitch = 0;
    this.sensitivity = 1; // scales mouse-look speed
    this.flying = false;
    this.onGround = false;
    this.inWater = false; // feet cell is water
    this.eyeInWater = false; // eye cell is water (drives underwater presentation)
    this.sprinting = false;
    this.bobEnabled = true;
    this.bobPhase = 0;
    this.bobAmount = 0;
    this.bobOffset = 0;
    this.stepDist = 0;
    this.keys = new Set();
    camera.rotation.order = 'YXZ';

    const handlers = {};
    this.events = {
      on(name, fn) { (handlers[name] ??= []).push(fn); },
      emit(name, ...args) { for (const fn of handlers[name] ?? []) fn(...args); },
    };

    document.addEventListener('mousemove', (e) => {
      if (!document.pointerLockElement) return;
      this.yaw -= e.movementX * 0.0022 * this.sensitivity;
      this.pitch -= e.movementY * 0.0022 * this.sensitivity;
      const lim = Math.PI / 2 - 0.01;
      this.pitch = Math.max(-lim, Math.min(lim, this.pitch));
    });

    document.addEventListener('keydown', (e) => {
      // Lock check keeps typing in menu inputs from toggling flight
      if (e.code === 'KeyF' && !e.repeat && document.pointerLockElement) {
        this.flying = !this.flying;
      }
      this.keys.add(e.code);
    });
    document.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  spawn() {
    // Search near the center for a dry surface column; prefer grass, fall
    // back to snowy grass or dry sand so every biome mix is spawnable.
    const cx = 64;
    let fallback = null;
    for (let r = 0; r < 48; r++) {
      for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, -r]]) {
        const x = cx + dx;
        const z = cx + dz;
        const h = this.world.heightAt(x, z);
        if (h <= 0) continue;
        const top = this.world.getBlock(x, h, z);
        if (top === Block.GRASS) {
          this.placeAt(x, h, z);
          return;
        }
        if (!fallback && (top === Block.SNOWY_GRASS || top === Block.SAND) &&
            this.world.getBlock(x, h + 1, z) === Block.AIR) {
          fallback = { x, h, z };
        }
      }
    }
    if (fallback) {
      this.placeAt(fallback.x, fallback.h, fallback.z);
      return;
    }
    this.pos = { x: 64.5, y: 45, z: 64.5 };
    this.syncCamera();
  }

  placeAt(x, h, z) {
    this.pos = { x: x + 0.5, y: h + 1, z: z + 0.5 };
    this.vel = { x: 0, y: 0, z: 0 };
    this.syncCamera();
  }

  collides(px, py, pz) {
    const x0 = Math.floor(px - HALF_W);
    const x1 = Math.floor(px + HALF_W);
    const y0 = Math.floor(py);
    const y1 = Math.floor(py + BODY_H);
    const z0 = Math.floor(pz - HALF_W);
    const z1 = Math.floor(pz + HALF_W);
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          if (this.world.isSolid(x, y, z)) return true;
        }
      }
    }
    return false;
  }

  // True if placing a block at voxel (bx,by,bz) would overlap the player
  intersectsBlock(bx, by, bz) {
    return (
      bx + 1 > this.pos.x - HALF_W && bx < this.pos.x + HALF_W &&
      by + 1 > this.pos.y && by < this.pos.y + BODY_H &&
      bz + 1 > this.pos.z - HALF_W && bz < this.pos.z + HALF_W
    );
  }

  update(dt) {
    const k = this.keys;
    let fwd = 0;
    let strafe = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) fwd += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) fwd -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) strafe += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) strafe -= 1;
    const len = Math.hypot(fwd, strafe) || 1;
    fwd /= len;
    strafe /= len;

    const fx = Math.floor(this.pos.x);
    const fz = Math.floor(this.pos.z);
    const feetWater = this.world.getBlock(fx, Math.floor(this.pos.y), fz) === Block.WATER;
    this.eyeInWater =
      this.world.getBlock(fx, Math.floor(this.pos.y + EYE_H), fz) === Block.WATER;
    if (feetWater !== this.inWater) this.events.emit(feetWater ? 'splash' : 'surface');
    this.inWater = feetWater;

    const swimming = feetWater && !this.flying;
    this.sprinting = fwd > 0 && !swimming && !this.flying && k.has('ControlLeft');

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const speed = this.flying ? FLY_SPEED
      : swimming ? WALK_SPEED * SWIM_FACTOR
      : this.sprinting ? SPRINT_SPEED : WALK_SPEED;
    this.vel.x = (-sin * fwd + cos * strafe) * speed;
    this.vel.z = (-cos * fwd - sin * strafe) * speed;

    if (this.flying) {
      this.vel.y = 0;
      if (k.has('Space')) this.vel.y = FLY_SPEED;
      if (k.has('ShiftLeft') || k.has('ShiftRight')) this.vel.y = -FLY_SPEED;
    } else if (swimming) {
      // Buoyancy-damped fall; holding Space paddles upward
      this.vel.y -= GRAVITY * 0.3 * dt;
      if (k.has('Space')) this.vel.y = Math.min(this.vel.y + 26 * dt, SWIM_UP);
      this.vel.y = Math.max(this.vel.y, SINK_MAX);
    } else {
      this.vel.y -= GRAVITY * dt;
      this.vel.y = Math.max(this.vel.y, -50);
      if (k.has('Space') && this.onGround) {
        this.vel.y = JUMP_V;
        this.onGround = false;
        this.events.emit('jump');
      }
    }

    // Axis-separated movement with collision
    const next = { ...this.pos };
    let bumped = false;

    next.x = this.pos.x + this.vel.x * dt;
    if (this.collides(next.x, next.y, next.z)) {
      next.x = this.pos.x;
      this.vel.x = 0;
      bumped = true;
    }

    next.z = next.z + this.vel.z * dt;
    if (this.collides(next.x, next.y, next.z)) {
      next.z = this.pos.z;
      this.vel.z = 0;
      bumped = true;
    }

    // Pushing against a shore at the surface: hop high enough to climb out
    if (swimming && bumped && !this.eyeInWater && (fwd !== 0 || strafe !== 0)) {
      this.vel.y = Math.max(this.vel.y, SHORE_HOP);
    }

    next.y = next.y + this.vel.y * dt;
    if (this.collides(next.x, next.y, next.z)) {
      if (this.vel.y < 0) {
        if (!this.onGround) this.events.emit('land', -this.vel.y);
        this.onGround = true;
      }
      next.y = this.pos.y;
      this.vel.y = 0;
    } else if (this.vel.y !== 0) {
      this.onGround = false;
    }

    // Safety net: fell out of the world
    if (next.y < -10) {
      this.spawn();
      return;
    }

    // Step events and view bob, both driven by actual ground movement
    const moved = Math.hypot(next.x - this.pos.x, next.z - this.pos.z);
    if (this.onGround && !swimming) {
      this.stepDist += moved;
      if (this.stepDist >= STEP_LEN) {
        this.stepDist -= STEP_LEN;
        this.events.emit('step');
      }
    }
    const bobbing = this.bobEnabled && this.onGround && !this.flying &&
      !swimming && moved > 0.001;
    this.bobAmount += ((bobbing ? 1 : 0) - this.bobAmount) * Math.min(1, dt * 8);
    if (bobbing) this.bobPhase += moved * 2.2; // frequency follows ground speed
    this.bobOffset = Math.sin(this.bobPhase) * BOB_AMP * this.bobAmount;

    this.pos = next;
    this.syncCamera();
  }

  syncCamera() {
    this.camera.position.set(this.pos.x, this.pos.y + EYE_H + this.bobOffset, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }
}
