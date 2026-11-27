import {
  GRID_CELL_SIZE,
  GRID_COLS,
  GRID_ROWS,
  SEAWALL_DECK_Y,
  SEAWALL_Z,
} from "./types";

export type BuildingArchetype = "low" | "mid" | "high";

export interface IBuildingData {
  readonly id: number;
  readonly row: number;
  readonly col: number;
  readonly cx: number;
  readonly cz: number;
  readonly width: number;
  readonly depth: number;
  readonly halfW: number;
  readonly halfD: number;
  readonly baseY: number;
  readonly height: number;
  readonly archetype: BuildingArchetype;
  instanceIndex: number;
  hp: number;
  readonly maxHp: number;
  destroyed: boolean;
}

export interface ISidewalkRect {
  readonly cx: number;
  readonly cz: number;
  readonly width: number;
  readonly depth: number;
}

export interface ICityLayout {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly originX: number; // Center X of col 0
  readonly originZ: number; // Center Z of row 0
  /** 0 = building cell, 1 = uniform road cell, 2 = empty block lot (walkable plaza, not road) */
  readonly grid: number[][];
  readonly buildings: IBuildingData[];
  /** Lookup [row][col] -> building or null */
  readonly buildingAt: Array<Array<IBuildingData | null>>;
  readonly sidewalkRects: ISidewalkRect[];
  readonly spawnPoint: { x: number; z: number };
}

let activeLayout: ICityLayout | null = null;

export function setActiveCityLayout(layout: ICityLayout | null): void {
  activeLayout = layout;
}

export function getActiveCityLayout(): ICityLayout | null {
  return activeLayout;
}

export function gridToWorldX(layout: ICityLayout, col: number): number {
  return layout.originX + col * layout.cellSize;
}

export function gridToWorldZ(layout: ICityLayout, row: number): number {
  return layout.originZ - row * layout.cellSize;
}

export function worldToGridCol(layout: ICityLayout, x: number): number {
  return Math.round((x - layout.originX) / layout.cellSize);
}

export function worldToGridRow(layout: ICityLayout, z: number): number {
  return Math.round((layout.originZ - z) / layout.cellSize);
}

export function isCellWalkable(layout: ICityLayout, row: number, col: number): boolean {
  if (row < 0 || row >= layout.rows || col < 0 || col >= layout.cols) return false;
  if (layout.grid[row][col] !== 0) return true;
  const b = layout.buildingAt[row][col];
  return b ? b.destroyed : true;
}

let lastAutoSeed = -1;

/**
 * Generates a city grid where 1 = fixed uniform avenues (row % 3 === 0 || col % 3 === 0),
 * 0 = building cell, and 2 = open plaza lot inside a block when fewer than 4 buildings spawn.
 */
export function createCityLayout(seed?: number): ICityLayout {
  if (seed === undefined) {
    // Guarantee consecutive resets generate distinct layouts
    seed = (Math.max(0, lastAutoSeed) + 1 + Math.floor(Math.random() * 99998)) % 233280;
    lastAutoSeed = seed;
  }
  const cols = GRID_COLS;
  const rows = GRID_ROWS;
  const cellSize = GRID_CELL_SIZE;
  const originX = -((cols - 1) * cellSize) / 2; // -288 for 13 cols @ 48m
  const originZ = SEAWALL_Z - cellSize / 2;     // -69 (row 0 hugs harbor ramp crest)

  let s = (seed % 233280) + 1;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };

  // Fixed uniform street grid (1); interior 2x2 block cells default to empty plaza (2)
  const grid: number[][] = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (__, c) => (r % 3 === 0 || c % 3 === 0 ? 1 : 2))
  );

  // Interior 2x2 bays sit at rows (1..2), (4..5), (7..8) and cols (1..2), (4..5), (7..8), (10..11)
  for (let br = 1; br + 1 < rows; br += 3) {
    for (let bc = 1; bc + 1 < cols; bc += 3) {
      const roll = rnd();
      if (roll < 0.36) {
        // 4-building merged block (2x2)
        grid[br][bc] = 0;
        grid[br][bc + 1] = 0;
        grid[br + 1][bc] = 0;
        grid[br + 1][bc + 1] = 0;
      } else if (roll < 0.58) {
        // 2-building horizontal pair (2x1), remaining 2 cells stay empty lot (2)
        const rOff = rnd() < 0.5 ? 0 : 1;
        grid[br + rOff][bc] = 0;
        grid[br + rOff][bc + 1] = 0;
      } else if (roll < 0.78) {
        // 2-building vertical pair (1x2), remaining 2 cells stay empty lot (2)
        const cOff = rnd() < 0.5 ? 0 : 1;
        grid[br][bc + cOff] = 0;
        grid[br + 1][bc + cOff] = 0;
      } else if (roll < 0.94) {
        // Single building (1x1), remaining 3 cells stay empty lot (2) — never turned into road
        const rOff = rnd() < 0.5 ? 0 : 1;
        const cOff = rnd() < 0.5 ? 0 : 1;
        grid[br + rOff][bc + cOff] = 0;
      }
      // Remaining ~6%: open concrete plaza block (all 4 cells stay 2)
    }
  }

  const buildings: IBuildingData[] = [];
  const buildingAt: Array<Array<IBuildingData | null>> = Array.from({ length: rows }, () =>
    Array<IBuildingData | null>(cols).fill(null)
  );

  let nextId = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] !== 0) continue;

      let archetype: BuildingArchetype;
      if (r <= 2) {
        archetype = rnd() > 0.35 ? "low" : "mid";
      } else if (r <= 5) {
        archetype = rnd() > 0.30 ? "mid" : "high";
      } else {
        archetype = rnd() > 0.25 ? "high" : "mid";
      }

      const width = archetype === "low" ? 38 : archetype === "mid" ? 42 : 44;
      const depth = width;
      const height = archetype === "low" ? 76 : archetype === "mid" ? 98 : 148;
      const maxHp = archetype === "low" ? 120 : archetype === "mid" ? 180 : 250;

      // Nudge paired cells slightly toward each other so side-by-side blocks look dense like a city block
      const hasLeft = c > 0 && grid[r][c - 1] === 0;
      const hasRight = c + 1 < cols && grid[r][c + 1] === 0;
      const hasFront = r > 0 && grid[r - 1][c] === 0;
      const hasBack = r + 1 < rows && grid[r + 1][c] === 0;
      const shiftX = (hasRight && !hasLeft ? 2.5 : 0) + (hasLeft && !hasRight ? -2.5 : 0);
      const shiftZ = (hasFront && !hasBack ? 2.5 : 0) + (hasBack && !hasFront ? -2.5 : 0);

      const building: IBuildingData = {
        id: nextId++,
        row: r,
        col: c,
        cx: originX + c * cellSize + shiftX,
        cz: originZ - r * cellSize + shiftZ,
        width,
        depth,
        halfW: width * 0.5,
        halfD: depth * 0.5,
        baseY: SEAWALL_DECK_Y,
        height,
        archetype,
        instanceIndex: -1,
        hp: maxHp,
        maxHp,
        destroyed: false,
      };
      buildings.push(building);
      buildingAt[r][c] = building;
    }
  }

  // Build uniform sidewalk/plaza pads over every non-road city block (0 buildings + 2 open lots)
  const visited: boolean[][] = Array.from({ length: rows }, () => Array<boolean>(cols).fill(false));
  const sidewalkRects: ISidewalkRect[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] === 1 || visited[r][c]) continue;
      let spanC = 1;
      while (c + spanC < cols && grid[r][c + spanC] !== 1 && !visited[r][c + spanC]) {
        spanC++;
      }
      let spanR = 1;
      outer: while (r + spanR < rows) {
        for (let k = 0; k < spanC; k++) {
          if (grid[r + spanR][c + k] === 1 || visited[r + spanR][c + k]) break outer;
        }
        spanR++;
      }
      for (let rr = r; rr < r + spanR; rr++) {
        for (let cc = c; cc < c + spanC; cc++) {
          visited[rr][cc] = true;
        }
      }
      const padMargin = 3.0;
      const minX = originX + c * cellSize - cellSize * 0.5 + padMargin;
      const maxX = originX + (c + spanC - 1) * cellSize + cellSize * 0.5 - padMargin;
      const maxZ = originZ - r * cellSize + cellSize * 0.5 - padMargin;
      const minZ = originZ - (r + spanR - 1) * cellSize - cellSize * 0.5 + padMargin;
      sidewalkRects.push({
        cx: (minX + maxX) * 0.5,
        cz: (minZ + maxZ) * 0.5,
        width: maxX - minX,
        depth: maxZ - minZ,
      });
    }
  }

  // Pick a guaranteed open road intersection near middle-back city for enemy spawn
  const spawnCol = Math.min(cols - 1, 6);
  const spawnRow = Math.min(rows - 1, 6);
  const spawnPoint = {
    x: originX + spawnCol * cellSize,
    z: originZ - spawnRow * cellSize,
  };

  return {
    cols,
    rows,
    cellSize,
    originX,
    originZ,
    grid,
    buildings,
    buildingAt,
    sidewalkRects,
    spawnPoint,
  };
}

/**
 * Resolves smooth circle-vs-AABB sliding against intact buildings near (x, z).
 */
export function resolveBuildingCollision(
  layout: ICityLayout,
  x: number,
  z: number,
  radius: number
): { x: number; z: number; hitBuilding: boolean } {
  let rx = x;
  let rz = z;
  let hitBuilding = false;

  const baseCol = worldToGridCol(layout, x);
  const baseRow = worldToGridRow(layout, z);

  for (let pass = 0; pass < 2; pass++) {
    for (let dr = -1; dr <= 1; dr++) {
      const r = baseRow + dr;
      if (r < 0 || r >= layout.rows) continue;
      for (let dc = -1; dc <= 1; dc++) {
        const c = baseCol + dc;
        if (c < 0 || c >= layout.cols) continue;
        const b = layout.buildingAt[r][c];
        if (!b || b.destroyed) continue;

        const minX = b.cx - b.halfW;
        const maxX = b.cx + b.halfW;
        const minZ = b.cz - b.halfD;
        const maxZ = b.cz + b.halfD;

        const closestX = Math.max(minX, Math.min(rx, maxX));
        const closestZ = Math.max(minZ, Math.min(rz, maxZ));
        const dx = rx - closestX;
        const dz = rz - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq >= radius * radius) continue;
        hitBuilding = true;

        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const push = radius - dist;
          rx += (dx / dist) * push;
          rz += (dz / dist) * push;
        } else {
          // Center fell inside AABB: push out along shallowest edge
          const penLeft = Math.abs(rx - minX);
          const penRight = Math.abs(maxX - rx);
          const penBack = Math.abs(rz - minZ);
          const penFront = Math.abs(maxZ - rz);
          const minPen = Math.min(penLeft, penRight, penBack, penFront);
          if (minPen === penLeft) rx = minX - radius;
          else if (minPen === penRight) rx = maxX + radius;
          else if (minPen === penBack) rz = minZ - radius;
          else rz = maxZ + radius;
        }
      }
    }
  }

  return { x: rx, z: rz, hitBuilding };
}

export function isPointNearIntactBuilding(
  layout: ICityLayout,
  x: number,
  z: number,
  margin: number
): boolean {
  const baseCol = worldToGridCol(layout, x);
  const baseRow = worldToGridRow(layout, z);
  for (let dr = -1; dr <= 1; dr++) {
    const r = baseRow + dr;
    if (r < 0 || r >= layout.rows) continue;
    for (let dc = -1; dc <= 1; dc++) {
      const c = baseCol + dc;
      if (c < 0 || c >= layout.cols) continue;
      const b = layout.buildingAt[r][c];
      if (!b || b.destroyed) continue;
      if (
        x >= b.cx - b.halfW - margin &&
        x <= b.cx + b.halfW + margin &&
        z >= b.cz - b.halfD - margin &&
        z <= b.cz + b.halfD + margin
      ) {
        return true;
      }
    }
  }
  return false;
}

export function segmentHitsIntactBuilding(
  layout: ICityLayout,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  margin: number
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  for (const b of layout.buildings) {
    if (b.destroyed) continue;
    const minX = b.cx - b.halfW - margin;
    const maxX = b.cx + b.halfW + margin;
    const minZ = b.cz - b.halfD - margin;
    const maxZ = b.cz + b.halfD + margin;

    let tMin = 0;
    let tMax = 1;
    if (Math.abs(dx) < 1e-6) {
      if (ax < minX || ax > maxX) continue;
    } else {
      const inv = 1 / dx;
      let t1 = (minX - ax) * inv;
      let t2 = (maxX - ax) * inv;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) continue;
    }
    if (Math.abs(dz) < 1e-6) {
      if (az < minZ || az > maxZ) continue;
    } else {
      const inv = 1 / dz;
      let t1 = (minZ - az) * inv;
      let t2 = (maxZ - az) * inv;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) continue;
    }
    return true;
  }
  return false;
}

/**
 * Ray-vs-AABB hit check in 3D for beams / projectiles against intact city buildings.
 */
export function rayHitsBuilding3D(
  b: IBuildingData,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  inflateRadius: number = 0
): number | null {
  if (b.destroyed) return null;
  const minX = b.cx - b.halfW - inflateRadius;
  const maxX = b.cx + b.halfW + inflateRadius;
  const minY = b.baseY;
  const maxY = b.baseY + b.height + inflateRadius;
  const minZ = b.cz - b.halfD - inflateRadius;
  const maxZ = b.cz + b.halfD + inflateRadius;

  let tMin = 0;
  let tMax = maxDist;

  const axes: Array<[number, number, number, number]> = [
    [ox, dx, minX, maxX],
    [oy, dy, minY, maxY],
    [oz, dz, minZ, maxZ],
  ];
  for (const [o, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-6) {
      if (o < lo || o > hi) return null;
    } else {
      const inv = 1 / d;
      let t1 = (lo - o) * inv;
      let t2 = (hi - o) * inv;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return null;
    }
  }
  return tMin;
}
