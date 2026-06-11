// Block registry + procedurally generated texture atlas.
// Every texture is painted pixel-by-pixel from seeded noise — original assets, no copied art.

import * as THREE from 'three';
import { mulberry32 } from './noise.js';

export const Block = {
  AIR: 0,
  GRASS: 1,
  DIRT: 2,
  STONE: 3,
  PLANKS: 4,
  LOG: 5,
  LEAVES: 6,
  SAND: 7,
  COBBLE: 8,
  BRICK: 9,
  WATER: 10,
  BEDROCK: 11,
  GLASS: 12,
  SNOW: 13,
  SNOWY_GRASS: 14,
  GRAVEL: 15,
  COAL_ORE: 16,
  IRON_ORE: 17,
  GOLD_ORE: 18,
  DIAMOND_ORE: 19,
  FLOWER_RED: 20,
  FLOWER_YELLOW: 21,
  TALL_GRASS: 22,
  TORCH: 23,
  CACTUS: 24,
};

// Atlas tile indices (8x8 grid of 16px tiles)
const T = {
  GRASS_TOP: 0,
  GRASS_SIDE: 1,
  DIRT: 2,
  STONE: 3,
  PLANKS: 4,
  LOG_SIDE: 5,
  LOG_TOP: 6,
  LEAVES: 7,
  SAND: 8,
  COBBLE: 9,
  BRICK: 10,
  WATER: 11,
  BEDROCK: 12,
  GLASS: 13,
  SNOW: 14,
  SNOWY_SIDE: 15,
  GRAVEL: 16,
  COAL_ORE: 17,
  IRON_ORE: 18,
  GOLD_ORE: 19,
  DIAMOND_ORE: 20,
  FLOWER_RED: 21,
  FLOWER_YELLOW: 22,
  TALL_GRASS: 23,
  TORCH: 24,
  CACTUS_SIDE: 25,
  CACTUS_TOP: 26,
};

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 8;
const TILE = 16;

// tiles: [top, side, bottom]
export const BLOCK_DEFS = {
  [Block.GRASS]:   { name: 'Grass',   tiles: [T.GRASS_TOP, T.GRASS_SIDE, T.DIRT], solid: true, opaque: true, breakable: true },
  [Block.DIRT]:    { name: 'Dirt',    tiles: [T.DIRT, T.DIRT, T.DIRT], solid: true, opaque: true, breakable: true },
  [Block.STONE]:   { name: 'Stone',   tiles: [T.STONE, T.STONE, T.STONE], solid: true, opaque: true, breakable: true },
  [Block.PLANKS]:  { name: 'Planks',  tiles: [T.PLANKS, T.PLANKS, T.PLANKS], solid: true, opaque: true, breakable: true },
  [Block.LOG]:     { name: 'Log',     tiles: [T.LOG_TOP, T.LOG_SIDE, T.LOG_TOP], solid: true, opaque: true, breakable: true },
  [Block.LEAVES]:  { name: 'Leaves',  tiles: [T.LEAVES, T.LEAVES, T.LEAVES], solid: true, opaque: true, breakable: true, lightOpacity: 1 },
  [Block.SAND]:    { name: 'Sand',    tiles: [T.SAND, T.SAND, T.SAND], solid: true, opaque: true, breakable: true },
  [Block.COBBLE]:  { name: 'Cobble',  tiles: [T.COBBLE, T.COBBLE, T.COBBLE], solid: true, opaque: true, breakable: true },
  [Block.BRICK]:   { name: 'Brick',   tiles: [T.BRICK, T.BRICK, T.BRICK], solid: true, opaque: true, breakable: true },
  [Block.WATER]:   { name: 'Water',   tiles: [T.WATER, T.WATER, T.WATER], solid: false, opaque: false, breakable: false, lightOpacity: 2 },
  [Block.BEDROCK]: { name: 'Bedrock', tiles: [T.BEDROCK, T.BEDROCK, T.BEDROCK], solid: true, opaque: true, breakable: false },
  [Block.GLASS]:   { name: 'Glass',   tiles: [T.GLASS, T.GLASS, T.GLASS], solid: true, opaque: false, glass: true, breakable: true },
  [Block.SNOW]:    { name: 'Snow',    tiles: [T.SNOW, T.SNOW, T.SNOW], solid: true, opaque: true, breakable: true },
  [Block.SNOWY_GRASS]: { name: 'Snowy Grass', tiles: [T.SNOW, T.SNOWY_SIDE, T.DIRT], solid: true, opaque: true, breakable: true },
  [Block.GRAVEL]:  { name: 'Gravel',  tiles: [T.GRAVEL, T.GRAVEL, T.GRAVEL], solid: true, opaque: true, breakable: true },
  [Block.COAL_ORE]:    { name: 'Coal Ore',    tiles: [T.COAL_ORE, T.COAL_ORE, T.COAL_ORE], solid: true, opaque: true, breakable: true },
  [Block.IRON_ORE]:    { name: 'Iron Ore',    tiles: [T.IRON_ORE, T.IRON_ORE, T.IRON_ORE], solid: true, opaque: true, breakable: true },
  [Block.GOLD_ORE]:    { name: 'Gold Ore',    tiles: [T.GOLD_ORE, T.GOLD_ORE, T.GOLD_ORE], solid: true, opaque: true, breakable: true },
  [Block.DIAMOND_ORE]: { name: 'Diamond Ore', tiles: [T.DIAMOND_ORE, T.DIAMOND_ORE, T.DIAMOND_ORE], solid: true, opaque: true, breakable: true },
  [Block.FLOWER_RED]:    { name: 'Red Flower',    tiles: [T.FLOWER_RED, T.FLOWER_RED, T.FLOWER_RED], cross: true, solid: false, opaque: false, breakable: true },
  [Block.FLOWER_YELLOW]: { name: 'Yellow Flower', tiles: [T.FLOWER_YELLOW, T.FLOWER_YELLOW, T.FLOWER_YELLOW], cross: true, solid: false, opaque: false, breakable: true },
  [Block.TALL_GRASS]:    { name: 'Tall Grass',    tiles: [T.TALL_GRASS, T.TALL_GRASS, T.TALL_GRASS], cross: true, solid: false, opaque: false, breakable: true },
  [Block.TORCH]:   { name: 'Torch',   tiles: [T.TORCH, T.TORCH, T.TORCH], cross: true, solid: false, opaque: false, breakable: true, emit: 14 },
  [Block.CACTUS]:  { name: 'Cactus',  tiles: [T.CACTUS_TOP, T.CACTUS_SIDE, T.CACTUS_TOP], solid: true, opaque: true, breakable: true },
};

// Blocks the player can select and place
export const HOTBAR = [
  Block.GRASS, Block.DIRT, Block.STONE, Block.PLANKS, Block.LOG,
  Block.GLASS, Block.TORCH, Block.SAND, Block.BRICK,
];

// Every placeable block id (for a future inventory UI)
export const ALL_PLACEABLE = Object.keys(BLOCK_DEFS)
  .map(Number)
  .filter((id) => BLOCK_DEFS[id].breakable);

function rgb(r, g, b) {
  return `rgb(${Math.max(0, Math.min(255, r | 0))},${Math.max(0, Math.min(255, g | 0))},${Math.max(0, Math.min(255, b | 0))})`;
}

function px(ctx, x0, y0, x, y, color, f = 1) {
  ctx.fillStyle = rgb(color[0] * f, color[1] * f, color[2] * f);
  ctx.fillRect(x0 + x, y0 + y, 1, 1);
}

// Fill a tile with a base color jittered per pixel
function paintNoise(ctx, x0, y0, base, vary, rand) {
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const f = 1 + (rand() * 2 - 1) * vary;
      px(ctx, x0, y0, x, y, base, f);
    }
  }
}

export function makeAtlas(seed = 1337) {
  const rand = mulberry32(seed);
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLS * TILE;
  canvas.height = ATLAS_ROWS * TILE;
  const ctx = canvas.getContext('2d');

  const at = (tile) => [(tile % ATLAS_COLS) * TILE, Math.floor(tile / ATLAS_COLS) * TILE];

  const GRASS = [106, 170, 64];
  const DIRT = [134, 96, 67];
  const STONE = [125, 125, 125];
  const WOOD = [162, 130, 78];
  const BARK = [104, 82, 50];

  // grass top
  let [x0, y0] = at(T.GRASS_TOP);
  paintNoise(ctx, x0, y0, GRASS, 0.1, rand);

  // grass side: dirt with a grass fringe on top
  [x0, y0] = at(T.GRASS_SIDE);
  paintNoise(ctx, x0, y0, DIRT, 0.12, rand);
  for (let x = 0; x < TILE; x++) {
    const depth = 2 + Math.floor(rand() * 3);
    for (let y = 0; y < depth; y++) {
      px(ctx, x0, y0, x, y, GRASS, 0.9 + rand() * 0.2);
    }
  }

  [x0, y0] = at(T.DIRT);
  paintNoise(ctx, x0, y0, DIRT, 0.12, rand);

  [x0, y0] = at(T.STONE);
  paintNoise(ctx, x0, y0, STONE, 0.08, rand);

  // planks: horizontal boards with dark seams
  [x0, y0] = at(T.PLANKS);
  paintNoise(ctx, x0, y0, WOOD, 0.06, rand);
  for (let y = 0; y < TILE; y += 4) {
    for (let x = 0; x < TILE; x++) px(ctx, x0, y0, x, y, WOOD, 0.6);
  }

  // log side: vertical bark streaks (per-column shading)
  [x0, y0] = at(T.LOG_SIDE);
  for (let x = 0; x < TILE; x++) {
    const colF = 0.8 + rand() * 0.4;
    for (let y = 0; y < TILE; y++) {
      px(ctx, x0, y0, x, y, BARK, colF * (0.95 + rand() * 0.1));
    }
  }

  // log top: bark ring around lighter heartwood rings
  [x0, y0] = at(T.LOG_TOP);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      if (d > 6) px(ctx, x0, y0, x, y, BARK, 0.9 + rand() * 0.2);
      else px(ctx, x0, y0, x, y, WOOD, (Math.floor(d) % 2 ? 0.85 : 1.0) * (0.95 + rand() * 0.1));
    }
  }

  // leaves: deep green with darker holes
  [x0, y0] = at(T.LEAVES);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const f = rand() < 0.2 ? 0.5 : 0.85 + rand() * 0.3;
      px(ctx, x0, y0, x, y, [58, 124, 40], f);
    }
  }

  [x0, y0] = at(T.SAND);
  paintNoise(ctx, x0, y0, [218, 205, 160], 0.07, rand);

  // cobble: stone in coarse cells with dark mortar between
  [x0, y0] = at(T.COBBLE);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const cell = ((x / 5) | 0) * 7 + ((y / 5) | 0) * 13;
      const cellF = 0.8 + ((cell * 2654435761) % 100) / 250;
      const mortar = x % 5 === 0 || y % 5 === 0;
      px(ctx, x0, y0, x, y, STONE, mortar ? 0.55 : cellF * (0.95 + rand() * 0.1));
    }
  }

  // brick: running bond with light mortar
  [x0, y0] = at(T.BRICK);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const row = (y / 4) | 0;
      const offset = row % 2 ? 4 : 0;
      const mortar = y % 4 === 3 || (x + offset) % 8 === 7;
      if (mortar) px(ctx, x0, y0, x, y, [168, 162, 155], 0.95 + rand() * 0.1);
      else px(ctx, x0, y0, x, y, [152, 70, 60], 0.9 + rand() * 0.2);
    }
  }

  [x0, y0] = at(T.WATER);
  paintNoise(ctx, x0, y0, [55, 95, 200], 0.08, rand);

  [x0, y0] = at(T.BEDROCK);
  paintNoise(ctx, x0, y0, [62, 62, 62], 0.35, rand);

  // glass: transparent pane, light frame, two faint diagonal streaks
  [x0, y0] = at(T.GLASS);
  for (let i = 0; i < TILE; i++) {
    for (const [x, y] of [[i, 0], [i, TILE - 1], [0, i], [TILE - 1, i]]) {
      px(ctx, x0, y0, x, y, [205, 226, 236], 0.9 + rand() * 0.18);
    }
  }
  ctx.fillStyle = 'rgba(228,242,250,0.7)';
  for (let i = 2; i < 12; i++) ctx.fillRect(x0 + i, y0 + i + 2, 1, 1);
  for (let i = 6; i < 12; i++) ctx.fillRect(x0 + i + 2, y0 + i - 4, 1, 1);

  // snow: white with a subtle blue-gray jitter
  [x0, y0] = at(T.SNOW);
  paintNoise(ctx, x0, y0, [233, 239, 248], 0.035, rand);

  // snowy grass side: dirt with a snow fringe on the top rows
  [x0, y0] = at(T.SNOWY_SIDE);
  paintNoise(ctx, x0, y0, DIRT, 0.12, rand);
  for (let x = 0; x < TILE; x++) {
    const depth = 2 + Math.floor(rand() * 3);
    for (let y = 0; y < depth; y++) {
      px(ctx, x0, y0, x, y, [233, 239, 248], 0.93 + rand() * 0.07);
    }
  }

  // gravel: gray-brown speckle
  [x0, y0] = at(T.GRAVEL);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const base = rand() < 0.35 ? [110, 97, 86] : [137, 131, 124];
      px(ctx, x0, y0, x, y, base, 0.85 + rand() * 0.3);
    }
  }

  // ores: stone base plus clustered colored specks
  const paintOre = (tile, colors) => {
    const [ox, oy] = at(tile);
    paintNoise(ctx, ox, oy, STONE, 0.08, rand);
    const clusters = 3 + Math.floor(rand() * 2);
    for (let c = 0; c < clusters; c++) {
      const cx = 2 + Math.floor(rand() * 12);
      const cy = 2 + Math.floor(rand() * 12);
      const n = 3 + Math.floor(rand() * 3);
      for (let i = 0; i < n; i++) {
        const sx = Math.max(0, Math.min(15, cx + Math.floor(rand() * 3) - 1));
        const sy = Math.max(0, Math.min(15, cy + Math.floor(rand() * 3) - 1));
        px(ctx, ox, oy, sx, sy, colors[Math.floor(rand() * colors.length)], 0.9 + rand() * 0.2);
      }
    }
  };
  paintOre(T.COAL_ORE, [[34, 34, 38]]);
  paintOre(T.IRON_ORE, [[178, 120, 84], [224, 202, 172]]);
  paintOre(T.GOLD_ORE, [[238, 192, 58]]);
  paintOre(T.DIAMOND_ORE, [[92, 222, 224]]);

  // flowers: stem + petal ring around a contrasting center, transparent tile
  const paintFlower = (tile, petal, center) => {
    const [fx, fy] = at(tile);
    for (let y = 6; y < TILE; y++) px(ctx, fx, fy, 7, y, [62, 122, 48], 0.85 + rand() * 0.3);
    px(ctx, fx, fy, 6, 11, [62, 122, 48], 0.95);
    px(ctx, fx, fy, 8, 12, [62, 122, 48], 0.95);
    for (const [dx, dy] of [[0, -2], [0, 2], [-2, 0], [2, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      px(ctx, fx, fy, 7 + dx, 4 + dy, petal, 0.9 + rand() * 0.2);
    }
    px(ctx, fx, fy, 7, 4, center, 1);
  };
  paintFlower(T.FLOWER_RED, [208, 48, 44], [244, 212, 96]);
  paintFlower(T.FLOWER_YELLOW, [236, 198, 52], [150, 110, 36]);

  // tall grass: a fan of wavering blades on a transparent tile
  [x0, y0] = at(T.TALL_GRASS);
  for (let i = 0; i < 8; i++) {
    let bx = 2 + Math.floor(rand() * 12);
    const top = 4 + Math.floor(rand() * 6);
    for (let y = TILE - 1; y >= top; y--) {
      px(ctx, x0, y0, bx, y, GRASS, 0.7 + rand() * 0.45);
      if (rand() < 0.25) bx = Math.max(0, Math.min(15, bx + (rand() < 0.5 ? 1 : -1)));
    }
  }

  // torch: thin stick with a bright warm tip
  [x0, y0] = at(T.TORCH);
  for (let y = 6; y < TILE; y++) {
    px(ctx, x0, y0, 7, y, [142, 110, 68], 0.9 + rand() * 0.2);
    px(ctx, x0, y0, 8, y, [142, 110, 68], 0.78 + rand() * 0.2);
  }
  px(ctx, x0, y0, 7, 5, [255, 196, 72], 1);
  px(ctx, x0, y0, 8, 5, [255, 196, 72], 1);
  px(ctx, x0, y0, 7, 4, [255, 232, 150], 1);
  px(ctx, x0, y0, 8, 4, [255, 232, 150], 1);
  px(ctx, x0, y0, 7, 3, [255, 246, 205], 1);

  // cactus side: green with darker vertical ribs
  [x0, y0] = at(T.CACTUS_SIDE);
  for (let x = 0; x < TILE; x++) {
    const rib = x % 4 === 2 ? 0.62 : 1;
    for (let y = 0; y < TILE; y++) {
      px(ctx, x0, y0, x, y, [76, 142, 60], rib * (0.9 + rand() * 0.2));
    }
  }

  // cactus top: green with a darker rim
  [x0, y0] = at(T.CACTUS_TOP);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const rim = x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1;
      px(ctx, x0, y0, x, y, [76, 142, 60], (rim ? 0.68 : 1) * (0.9 + rand() * 0.2));
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;

  return { canvas, texture };
}

// Draw one atlas tile into a target canvas (used for hotbar thumbnails)
export function drawTileThumb(atlasCanvas, tile, target) {
  const ctx = target.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const sx = (tile % ATLAS_COLS) * TILE;
  const sy = Math.floor(tile / ATLAS_COLS) * TILE;
  ctx.clearRect(0, 0, target.width, target.height);
  ctx.drawImage(atlasCanvas, sx, sy, TILE, TILE, 0, 0, target.width, target.height);
}
