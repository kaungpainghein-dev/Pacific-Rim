import { Vector3 } from "@babylonjs/core/Maths/math";
import { getGroundElevation } from "../world/cityGrid";
import { SEAWALL_DECK_Y, SEAWALL_Z } from "../world/types";

interface IAabb2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface INavNode {
  x: number;
  z: number;
  neighbors: number[];
}

// 24 skyscraper block centers from src/world/skyline.ts & cityGrid.ts
const BLOCK_X = [-312, -208, -104, 104, 208, 312] as const;
const BLOCK_Z = [-104, -208, -312, -416] as const;
const STREET_X = [-364, -260, -156, 0, 156, 260, 364] as const;
const STREET_Z = [-52, -156, -260, -364, -468] as const;

// Max tower half-width (21m) + max jitter (6m) + Jaeger shoulder clearance (~9m)
const BLOCK_CLEARANCE_HALF = 36.0;

const OBSTACLES: IAabb2D[] = (() => {
  const boxes: IAabb2D[] = [];
  for (const bx of BLOCK_X) {
    for (const bz of BLOCK_Z) {
      boxes.push({
        minX: bx - BLOCK_CLEARANCE_HALF,
        maxX: bx + BLOCK_CLEARANCE_HALF,
        minZ: bz - BLOCK_CLEARANCE_HALF,
        maxZ: bz + BLOCK_CLEARANCE_HALF,
      });
    }
  }
  // Seawall retaining flanks (leaves central X in [-22, 22] ocean stairs open)
  boxes.push({ minX: -600, maxX: -22.5, minZ: -47.0, maxZ: -41.0 });
  boxes.push({ minX: 22.5, maxX: 600, minZ: -47.0, maxZ: -41.0 });
  return boxes;
})();

const NAV_NODES: INavNode[] = (() => {
  const nodes: INavNode[] = [];
  const gridIndex = (xi: number, zi: number) => xi * STREET_Z.length + zi;

  for (let xi = 0; xi < STREET_X.length; xi++) {
    for (let zi = 0; zi < STREET_Z.length; zi++) {
      const neighbors: number[] = [];
      if (xi > 0) neighbors.push(gridIndex(xi - 1, zi));
      if (xi < STREET_X.length - 1) neighbors.push(gridIndex(xi + 1, zi));
      if (zi > 0) neighbors.push(gridIndex(xi, zi - 1));
      if (zi < STREET_Z.length - 1) neighbors.push(gridIndex(xi, zi + 1));
      nodes.push({ x: STREET_X[xi], z: STREET_Z[zi], neighbors });
    }
  }

  // Harbor slipway entrance (idx 35) + 3 open harbor basin waypoints (idx 36..38)
  const stairsIdx = nodes.length; // 35: (0, -18)
  const harborLeftIdx = stairsIdx + 1; // 36: (-160, 75)
  const harborMidIdx = stairsIdx + 2; // 37: (0, 75)
  const harborRightIdx = stairsIdx + 3; // 38: (160, 75)

  const boulevardFrontIdx = gridIndex(3, 0); // (0, -52)
  nodes[boulevardFrontIdx].neighbors.push(stairsIdx);

  nodes.push({
    x: 0,
    z: -18,
    neighbors: [boulevardFrontIdx, harborLeftIdx, harborMidIdx, harborRightIdx],
  });
  nodes.push({ x: -160, z: 75, neighbors: [stairsIdx, harborMidIdx] });
  nodes.push({ x: 0, z: 75, neighbors: [stairsIdx, harborLeftIdx, harborRightIdx] });
  nodes.push({ x: 160, z: 75, neighbors: [stairsIdx, harborMidIdx] });

  return nodes;
})();

function segmentIntersectsAabb(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  box: IAabb2D
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-6) {
    if (ax < box.minX || ax > box.maxX) return false;
  } else {
    const invDx = 1 / dx;
    let t1 = (box.minX - ax) * invDx;
    let t2 = (box.maxX - ax) * invDx;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dz) < 1e-6) {
    if (az < box.minZ || az > box.maxZ) return false;
  } else {
    const invDz = 1 / dz;
    let t1 = (box.minZ - az) * invDz;
    let t2 = (box.maxZ - az) * invDz;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return true;
}

export function isPointInsideObstacle(x: number, z: number): boolean {
  for (const box of OBSTACLES) {
    if (x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ) {
      return true;
    }
  }
  return false;
}

export function hasLineOfSight(ax: number, az: number, bx: number, bz: number): boolean {
  for (const box of OBSTACLES) {
    if (segmentIntersectsAabb(ax, az, bx, bz, box)) {
      return false;
    }
  }
  return true;
}

function findNearestClearNode(x: number, z: number): number {
  let bestLosIdx = -1;
  let bestLosDistSq = Infinity;
  let fallbackIdx = 0;
  let fallbackDistSq = Infinity;

  for (let i = 0; i < NAV_NODES.length; i++) {
    const n = NAV_NODES[i];
    const dSq = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
    if (dSq < fallbackDistSq) {
      fallbackDistSq = dSq;
      fallbackIdx = i;
    }
    if (dSq < bestLosDistSq && hasLineOfSight(x, z, n.x, n.z)) {
      bestLosDistSq = dSq;
      bestLosIdx = i;
    }
  }

  return bestLosIdx >= 0 ? bestLosIdx : fallbackIdx;
}

/**
 * Lightweight A* across the ~39-node Hong Kong Harbor intersection + slipway graph.
 * Returns the next world (x, z) target point to steer toward from `from` to reach `goal`.
 */
export function computeNextNavWaypoint(
  fromX: number,
  fromZ: number,
  goalX: number,
  goalZ: number,
  outTarget: Vector3
): void {
  if (hasLineOfSight(fromX, fromZ, goalX, goalZ)) {
    outTarget.set(goalX, 0, goalZ);
    return;
  }

  const startIdx = findNearestClearNode(fromX, fromZ);
  const goalIdx = findNearestClearNode(goalX, goalZ);

  if (startIdx === goalIdx) {
    const n = NAV_NODES[startIdx];
    const distSq = (n.x - fromX) * (n.x - fromX) + (n.z - fromZ) * (n.z - fromZ);
    if (distSq < 18 * 18) {
      outTarget.set(goalX, 0, goalZ);
    } else {
      outTarget.set(n.x, 0, n.z);
    }
    return;
  }

  const count = NAV_NODES.length;
  const gScore = new Float64Array(count).fill(Infinity);
  const fScore = new Float64Array(count).fill(Infinity);
  const cameFrom = new Int32Array(count).fill(-1);
  const closed = new Uint8Array(count);
  const open: number[] = [startIdx];

  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(
    NAV_NODES[goalIdx].x - NAV_NODES[startIdx].x,
    NAV_NODES[goalIdx].z - NAV_NODES[startIdx].z
  );

  while (open.length > 0) {
    let bestPos = 0;
    for (let i = 1; i < open.length; i++) {
      if (fScore[open[i]] < fScore[open[bestPos]]) bestPos = i;
    }
    const curr = open.splice(bestPos, 1)[0];
    if (curr === goalIdx) break;
    closed[curr] = 1;

    const cNode = NAV_NODES[curr];
    for (const next of cNode.neighbors) {
      if (closed[next]) continue;
      const nNode = NAV_NODES[next];
      const step = Math.hypot(nNode.x - cNode.x, nNode.z - cNode.z);
      const tentative = gScore[curr] + step;
      if (tentative < gScore[next]) {
        cameFrom[next] = curr;
        gScore[next] = tentative;
        fScore[next] =
          tentative + Math.hypot(NAV_NODES[goalIdx].x - nNode.x, NAV_NODES[goalIdx].z - nNode.z);
        if (!open.includes(next)) open.push(next);
      }
    }
  }

  // Reconstruct path nodes from startIdx -> goalIdx
  const path: number[] = [];
  let trace = goalIdx;
  while (trace !== -1) {
    path.push(trace);
    if (trace === startIdx) break;
    trace = cameFrom[trace];
  }
  path.reverse();

  let chosenIdx = path[0] ?? startIdx;
  if (path.length >= 2) {
    const first = NAV_NODES[path[0]];
    const second = NAV_NODES[path[1]];
    const nearFirst = Math.hypot(first.x - fromX, first.z - fromZ) < 22.0;
    if (nearFirst || hasLineOfSight(fromX, fromZ, second.x, second.z)) {
      chosenIdx = path[1];
    }
  }

  const chosen = NAV_NODES[chosenIdx];
  outTarget.set(chosen.x, 0, chosen.z);
}

/**
 * Picks a valid walkable patrol destination ~70–130m from (originX, originZ) along avenues or harbor water.
 */
export function pickRandomPatrolTarget(originX: number, originZ: number, outTarget: Vector3): void {
  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = NAV_NODES[Math.floor(Math.random() * NAV_NODES.length)];
    const jitterX = candidate.x + (Math.random() - 0.5) * 14;
    const jitterZ = candidate.z + (Math.random() - 0.5) * 14;
    const dist = Math.hypot(jitterX - originX, jitterZ - originZ);
    const elev = getGroundElevation(jitterX, jitterZ, jitterZ <= SEAWALL_Z ? SEAWALL_DECK_Y : 0);
    if (dist >= 65 && dist <= 260 && !elev.isBlocked && !isPointInsideObstacle(jitterX, jitterZ)) {
      outTarget.set(jitterX, elev.y, jitterZ);
      return;
    }
  }
  // Safe central boulevard fallback
  outTarget.set(0, SEAWALL_DECK_Y, originZ <= SEAWALL_Z ? -156 : 55);
}

/**
 * Verifies lateral clearance before committing to a left (-1) or right (+1) dodge,
 * flipping to the opposite side if a skyscraper or seawall blocks the preferred direction.
 */
export function pickSafeDodgeSide(pos: Vector3, yaw: number, preferredSide: -1 | 1): -1 | 1 {
  const rightX = -Math.cos(yaw);
  const rightZ = Math.sin(yaw);
  const testDist = 20.0;

  const isSideClear = (side: -1 | 1): boolean => {
    const nx = pos.x + rightX * side * testDist;
    const nz = pos.z + rightZ * side * testDist;
    const elev = getGroundElevation(nx, nz, pos.y);
    return !elev.isBlocked && !isPointInsideObstacle(nx, nz) && hasLineOfSight(pos.x, pos.z, nx, nz);
  };

  if (isSideClear(preferredSide)) return preferredSide;
  const altSide: -1 | 1 = preferredSide === 1 ? -1 : 1;
  if (isSideClear(altSide)) return altSide;
  return preferredSide;
}
