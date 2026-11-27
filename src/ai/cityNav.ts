import { Vector3 } from "@babylonjs/core/Maths/math";
import { getGroundElevation } from "../world/cityGrid";
import {
  getActiveCityLayout,
  gridToWorldX,
  gridToWorldZ,
  isCellWalkable,
  isPointNearIntactBuilding,
  segmentHitsIntactBuilding,
  worldToGridCol,
  worldToGridRow,
  type ICityLayout,
} from "../world/cityLayout";
import { SEAWALL_DECK_Y, SEAWALL_Z } from "../world/types";

const NAV_OBSTACLE_CLEARANCE = 8.0;

export function isPointInsideObstacle(x: number, z: number): boolean {
  const layout = getActiveCityLayout();
  if (!layout) return false;
  return isPointNearIntactBuilding(layout, x, z, NAV_OBSTACLE_CLEARANCE);
}

export function hasLineOfSight(ax: number, az: number, bx: number, bz: number): boolean {
  const layout = getActiveCityLayout();
  if (!layout) return true;
  return !segmentHitsIntactBuilding(layout, ax, az, bx, bz, NAV_OBSTACLE_CLEARANCE);
}

function clampCell(layout: ICityLayout, row: number, col: number): { row: number; col: number } {
  return {
    row: Math.max(0, Math.min(layout.rows - 1, row)),
    col: Math.max(0, Math.min(layout.cols - 1, col)),
  };
}

function findNearestWalkableCell(
  layout: ICityLayout,
  x: number,
  z: number
): { row: number; col: number } {
  const clamped = clampCell(layout, worldToGridRow(layout, z), worldToGridCol(layout, x));
  if (isCellWalkable(layout, clamped.row, clamped.col)) {
    return clamped;
  }

  let bestRow = clamped.row;
  let bestCol = clamped.col;
  let bestDistSq = Infinity;
  for (let r = 0; r < layout.rows; r++) {
    for (let c = 0; c < layout.cols; c++) {
      if (!isCellWalkable(layout, r, c)) continue;
      const wx = gridToWorldX(layout, c);
      const wz = gridToWorldZ(layout, r);
      const dSq = (wx - x) * (wx - x) + (wz - z) * (wz - z);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestRow = r;
        bestCol = c;
      }
    }
  }
  return { row: bestRow, col: bestCol };
}

/**
 * Runs 4-neighbor A* directly on the live city grid (respecting randomized roads and demolished buildings).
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

  const layout = getActiveCityLayout();
  if (!layout) {
    outTarget.set(goalX, 0, goalZ);
    return;
  }

  const start = findNearestWalkableCell(layout, fromX, fromZ);
  const goal = findNearestWalkableCell(layout, goalX, goalZ);

  const cols = layout.cols;
  const rows = layout.rows;
  const startIdx = start.row * cols + start.col;
  const goalIdx = goal.row * cols + goal.col;

  if (startIdx === goalIdx) {
    const wx = gridToWorldX(layout, start.col);
    const wz = gridToWorldZ(layout, start.row);
    if (Math.hypot(wx - fromX, wz - fromZ) < 18) {
      outTarget.set(goalX, 0, goalZ);
    } else {
      outTarget.set(wx, 0, wz);
    }
    return;
  }

  const count = rows * cols;
  const gScore = new Float64Array(count).fill(Infinity);
  const fScore = new Float64Array(count).fill(Infinity);
  const cameFrom = new Int32Array(count).fill(-1);
  const closed = new Uint8Array(count);
  const open: number[] = [startIdx];

  gScore[startIdx] = 0;
  fScore[startIdx] = Math.abs(goal.row - start.row) + Math.abs(goal.col - start.col);

  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  while (open.length > 0) {
    let bestPos = 0;
    for (let i = 1; i < open.length; i++) {
      if (fScore[open[i]] < fScore[open[bestPos]]) bestPos = i;
    }
    const curr = open.splice(bestPos, 1)[0];
    if (curr === goalIdx) break;
    closed[curr] = 1;

    const cr = Math.floor(curr / cols);
    const cc = curr % cols;
    for (const [dr, dc] of dirs) {
      const nr = cr + dr;
      const nc = cc + dc;
      if (!isCellWalkable(layout, nr, nc)) continue;
      const next = nr * cols + nc;
      if (closed[next]) continue;

      const tentative = gScore[curr] + 1;
      if (tentative < gScore[next]) {
        cameFrom[next] = curr;
        gScore[next] = tentative;
        fScore[next] = tentative + Math.abs(goal.row - nr) + Math.abs(goal.col - nc);
        if (!open.includes(next)) open.push(next);
      }
    }
  }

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
    const r0 = Math.floor(path[0] / cols);
    const c0 = path[0] % cols;
    const r1 = Math.floor(path[1] / cols);
    const c1 = path[1] % cols;
    const x0 = gridToWorldX(layout, c0);
    const z0 = gridToWorldZ(layout, r0);
    const x1 = gridToWorldX(layout, c1);
    const z1 = gridToWorldZ(layout, r1);
    if (Math.hypot(x0 - fromX, z0 - fromZ) < 22.0 || hasLineOfSight(fromX, fromZ, x1, z1)) {
      chosenIdx = path[1];
    }
  }

  const cr = Math.floor(chosenIdx / cols);
  const cc = chosenIdx % cols;
  outTarget.set(gridToWorldX(layout, cc), 0, gridToWorldZ(layout, cr));
}

/**
 * Picks a valid walkable patrol destination along open streets, ruins, or harbor water.
 */
export function pickRandomPatrolTarget(originX: number, originZ: number, outTarget: Vector3): void {
  const layout = getActiveCityLayout();
  if (layout) {
    for (let attempt = 0; attempt < 20; attempt++) {
      // 25% chance to patrol toward open harbor water, 75% along city streets
      let tx: number;
      let tz: number;
      if (attempt < 5) {
        tx = (Math.random() - 0.5) * 320;
        tz = 10 + Math.random() * 65;
      } else {
        const r = Math.floor(Math.random() * layout.rows);
        const c = Math.floor(Math.random() * layout.cols);
        if (!isCellWalkable(layout, r, c)) continue;
        tx = gridToWorldX(layout, c) + (Math.random() - 0.5) * 14;
        tz = gridToWorldZ(layout, r) + (Math.random() - 0.5) * 14;
      }

      const dist = Math.hypot(tx - originX, tz - originZ);
      const elev = getGroundElevation(tx, tz, tz <= SEAWALL_Z ? SEAWALL_DECK_Y : 0);
      if (dist >= 65 && dist <= 280 && !elev.isBlocked && !isPointInsideObstacle(tx, tz)) {
        outTarget.set(tx, elev.y, tz);
        return;
      }
    }
  }

  outTarget.set(0, SEAWALL_DECK_Y, originZ <= SEAWALL_Z ? -69 : 45);
}

/**
 * Verifies lateral clearance before committing to a left (-1) or right (+1) dodge.
 */
export function pickSafeDodgeSide(pos: Vector3, yaw: number, preferredSide: -1 | 1): -1 | 1 {
  const rightX = -Math.cos(yaw);
  const rightZ = Math.sin(yaw);
  const testDist = 28.0;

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
