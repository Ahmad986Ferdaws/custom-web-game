// Voxel raycast (Amanatides & Woo DDA): walks the ray block-by-block, so block
// targeting is exact — no mesh intersection needed.

import { Block } from './blocks.js';

// Returns { x, y, z, face: [nx, ny, nz] } for the first hit block, or null.
// Water is not targetable.
export function raycastVoxel(world, origin, dir, maxDist) {
  let ix = Math.floor(origin.x);
  let iy = Math.floor(origin.y);
  let iz = Math.floor(origin.z);

  const stepX = dir.x > 0 ? 1 : -1;
  const stepY = dir.y > 0 ? 1 : -1;
  const stepZ = dir.z > 0 ? 1 : -1;

  const tDeltaX = Math.abs(1 / dir.x);
  const tDeltaY = Math.abs(1 / dir.y);
  const tDeltaZ = Math.abs(1 / dir.z);

  let tMaxX = dir.x !== 0
    ? tDeltaX * (stepX > 0 ? ix + 1 - origin.x : origin.x - ix) : Infinity;
  let tMaxY = dir.y !== 0
    ? tDeltaY * (stepY > 0 ? iy + 1 - origin.y : origin.y - iy) : Infinity;
  let tMaxZ = dir.z !== 0
    ? tDeltaZ * (stepZ > 0 ? iz + 1 - origin.z : origin.z - iz) : Infinity;

  let t = 0;
  let face = [0, 0, 0];

  while (t <= maxDist) {
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      ix += stepX;
      t = tMaxX;
      tMaxX += tDeltaX;
      face = [-stepX, 0, 0];
    } else if (tMaxY < tMaxZ) {
      iy += stepY;
      t = tMaxY;
      tMaxY += tDeltaY;
      face = [0, -stepY, 0];
    } else {
      iz += stepZ;
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      face = [0, 0, -stepZ];
    }
    const id = world.getBlock(ix, iy, iz);
    if (id !== Block.AIR && id !== Block.WATER) {
      return { x: ix, y: iy, z: iz, face };
    }
  }
  return null;
}
