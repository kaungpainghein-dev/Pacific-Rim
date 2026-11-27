import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3, Color3, Matrix, Quaternion } from "@babylonjs/core/Maths/math";
import {
  HARBOR_RAMP_START_Z,
  JAEGER_COLLISION_RADIUS,
  SEABED_Y,
  WATER_SURFACE_Y,
  SEAWALL_DECK_Y,
  SEAWALL_Z,
} from "./types";
import {
  getActiveCityLayout,
  resolveBuildingCollision,
  type ICityLayout,
} from "./cityLayout";

export interface IGroundElevation {
  y: number;
  stairFactor: number;
  isBlocked: boolean;
  resolvedX?: number;
  resolvedZ?: number;
}

/**
 * Calculates full-width harbor ramp elevation and resolves smooth sliding against intact city buildings.
 */
export function getGroundElevation(x: number, z: number, _currentY: number = 0): IGroundElevation {
  let rx = x;
  let rz = z;

  const layout = getActiveCityLayout();
  if (layout && z <= SEAWALL_Z + JAEGER_COLLISION_RADIUS) {
    const resolved = resolveBuildingCollision(layout, x, z, JAEGER_COLLISION_RADIUS);
    rx = resolved.x;
    rz = resolved.z;
  }

  // 1. Elevated City Deck (Z <= -45m)
  if (rz <= SEAWALL_Z) {
    return { y: SEAWALL_DECK_Y, stairFactor: 0.0, isBlocked: false, resolvedX: rx, resolvedZ: rz };
  }

  // 2. Full-Width Sloped Harbor Ramp (Z from -10m seabed up to -45m city crest across entire X width)
  if (rz <= HARBOR_RAMP_START_Z) {
    const progress = (HARBOR_RAMP_START_Z - rz) / (HARBOR_RAMP_START_Z - SEAWALL_Z);
    const targetY = progress * SEAWALL_DECK_Y;
    return { y: targetY, stairFactor: 0.85, isBlocked: false, resolvedX: rx, resolvedZ: rz };
  }

  // 3. Flat Harbor Basin (Z > -10m)
  return { y: SEABED_Y, stairFactor: 0.0, isBlocked: false, resolvedX: rx, resolvedZ: rz };
}

export class CityGridManager {
  private meshes: Mesh[] = [];
  private materials: StandardMaterial[] = [];
  private beaconMaterial: StandardMaterial | null = null;
  private time: number = 0;

  constructor(scene: Scene, layout: ICityLayout) {
    this.createSeabed(scene);
    this.createWaterSurface(scene);
    this.createHarborSlope(scene);
    this.createCityDeck(scene);
    this.createRoadsAndSidewalks(scene, layout);
    this.createDockContainers(scene);
    this.createWarningBeacons(scene);
    for (const m of this.meshes) {
      m.isPickable = false;
      m.freezeWorldMatrix();
    }
    for (const mat of this.materials) {
      if (mat !== this.beaconMaterial) {
        mat.freeze();
      }
    }
  }

  private createSeabed(scene: Scene): void {
    const seabed = MeshBuilder.CreateGround("harborSeabed", { width: 1200, height: 650, subdivisions: 1 }, scene);
    seabed.position.set(0, SEABED_Y, 280);

    const seabedMat = new StandardMaterial("seabedMat", scene);
    seabedMat.diffuseColor = new Color3(0.04, 0.06, 0.09);
    seabedMat.specularColor = new Color3(0.02, 0.03, 0.04);
    seabedMat.roughness = 0.95;
    seabed.material = seabedMat;

    this.track(seabed, seabedMat);
  }

  private createWaterSurface(scene: Scene): void {
    const water = MeshBuilder.CreateGround("harborWaterSurface", { width: 1200, height: 700, subdivisions: 1 }, scene);
    water.position.set(0, WATER_SURFACE_Y, 305);

    const waterMat = new StandardMaterial("harborWaterMat", scene);
    waterMat.diffuseColor = new Color3(0.03, 0.08, 0.12);
    waterMat.specularColor = new Color3(0.45, 0.65, 0.85);
    waterMat.specularPower = 72;
    waterMat.alpha = 0.80;
    water.material = waterMat;

    this.track(water, waterMat);
  }

  /**
   * Continuous full-width concrete harbor slope rising smoothly from seabed (Y=0 at Z=-10)
   * up to the city crest (Y=14 at Z=-45) so Jaegers can climb ashore at any X position.
   */
  private createHarborSlope(scene: Scene): void {
    const run = HARBOR_RAMP_START_Z - SEAWALL_Z; // 35m
    const rise = SEAWALL_DECK_Y - SEABED_Y;      // 14m
    const rampLen = Math.hypot(run, rise);
    const theta = Math.atan2(rise, run);
    const thickness = 4.0;

    const ramp = MeshBuilder.CreateBox(
      "harborConcreteSlope",
      { width: 1200, height: thickness, depth: rampLen },
      scene
    );
    const midY = (SEABED_Y + SEAWALL_DECK_Y) * 0.5;
    const midZ = (HARBOR_RAMP_START_Z + SEAWALL_Z) * 0.5;
    ramp.position.set(
      0,
      midY - (thickness * 0.5) * Math.cos(theta),
      midZ - (thickness * 0.5) * Math.sin(theta)
    );
    ramp.rotation.x = theta;

    const rampMat = new StandardMaterial("harborSlopeMat", scene);
    rampMat.diffuseColor = new Color3(0.09, 0.11, 0.15);
    rampMat.specularColor = new Color3(0.12, 0.16, 0.22);
    ramp.material = rampMat;
    this.track(ramp, rampMat);

    // Hazard stripe along the top crest where the harbor slope meets the city avenue
    const crestLip = MeshBuilder.CreateBox("harborCrestLip", { width: 1200, height: 0.35, depth: 1.8 }, scene);
    crestLip.position.set(0, SEAWALL_DECK_Y + 0.12, SEAWALL_Z);

    const lipMat = new StandardMaterial("hazardLipMat", scene);
    lipMat.diffuseColor = new Color3(0.48, 0.36, 0.08);
    lipMat.emissiveColor = new Color3(0.06, 0.04, 0.008);
    crestLip.material = lipMat;
    this.track(crestLip, lipMat);
  }

  private createCityDeck(scene: Scene): void {
    const deck = MeshBuilder.CreateGround("cityRoadDeck", { width: 1200, height: 600, subdivisions: 2 }, scene);
    deck.position.set(0, SEAWALL_DECK_Y, -345);

    const deckMat = new StandardMaterial("cityDeckMat", scene);
    deckMat.diffuseColor = new Color3(0.045, 0.055, 0.075);
    deckMat.specularColor = new Color3(0.18, 0.23, 0.30);
    deckMat.roughness = 0.68;
    deck.material = deckMat;
    this.track(deck, deckMat);
  }

  private createRoadsAndSidewalks(scene: Scene, layout: ICityLayout): void {
    // 1. Merged Sidewalk Pads around 1x1, 2x1, 1x2, and 2x2 building blocks
    const padBase = MeshBuilder.CreateBox("sidewalkPadBase", { width: 1, height: 0.24, depth: 1 }, scene);
    const padMat = new StandardMaterial("sidewalkPadMat", scene);
    padMat.diffuseColor = new Color3(0.17, 0.165, 0.155);
    padMat.specularColor = new Color3(0.08, 0.08, 0.08);
    padBase.material = padMat;
    this.track(padBase, padMat);

    const padMatrices: number[] = [];
    const tempMat = new Matrix();
    const qIdentity = Quaternion.Identity();
    const tmpScale = new Vector3();
    const tmpPos = new Vector3();

    for (const rect of layout.sidewalkRects) {
      tmpScale.set(rect.width, 1, rect.depth);
      tmpPos.set(rect.cx, SEAWALL_DECK_Y + 0.12, rect.cz);
      Matrix.ComposeToRef(tmpScale, qIdentity, tmpPos, tempMat);
      for (let f = 0; f < 16; f++) padMatrices.push(tempMat.m[f]);
    }
    if (padMatrices.length > 0) {
      padBase.thinInstanceSetBuffer("matrix", new Float32Array(padMatrices), 16);
    } else {
      padBase.setEnabled(false);
    }

    // 2. Uniform Road Centerlines generated strictly from `1` (road) cells (weathered gray-white paint)
    const stripeBase = MeshBuilder.CreateBox("roadYellowStripeBase", { width: 0.55, height: 0.12, depth: 9.0 }, scene);
    const yellowMat = new StandardMaterial("yellowStripeMat", scene);
    yellowMat.diffuseColor = new Color3(0.46, 0.47, 0.48);
    yellowMat.emissiveColor = new Color3(0.04, 0.04, 0.042);
    yellowMat.zOffset = -2; // Prevent Z-fighting against road deck during camera shake
    stripeBase.material = yellowMat;
    this.track(stripeBase, yellowMat);

    const yellowMatrices: number[] = [];
    const qRot90 = Quaternion.RotationYawPitchRoll(Math.PI / 2, 0, 0);
    const unitScale = new Vector3(1, 1, 1);
    const halfCell = layout.cellSize * 0.5;

    for (let r = 0; r < layout.rows; r++) {
      for (let c = 0; c < layout.cols; c++) {
        if (layout.grid[r][c] !== 1) continue;
        const cx = layout.originX + c * layout.cellSize;
        const cz = layout.originZ - r * layout.cellSize;

        const roadN = r + 1 < layout.rows && layout.grid[r + 1][c] === 1;
        const roadS = r - 1 >= 0 && layout.grid[r - 1][c] === 1;
        const roadW = c - 1 >= 0 && layout.grid[r][c - 1] === 1;
        const roadE = c + 1 < layout.cols && layout.grid[r][c + 1] === 1;

        // Draw uniform double-yellow dashes along straight segments; leave intersections open
        const isNsCorridor = (roadN || roadS) && !(roadW && roadE);
        const isEwCorridor = (roadW || roadE) && !(roadN && roadS);

        if (isNsCorridor) {
          for (const zOff of [-halfCell * 0.5, 0, halfCell * 0.5]) {
            for (const xOff of [-0.45, 0.45]) {
              tmpPos.set(cx + xOff, SEAWALL_DECK_Y + 0.08, cz + zOff);
              Matrix.ComposeToRef(unitScale, qIdentity, tmpPos, tempMat);
              for (let f = 0; f < 16; f++) yellowMatrices.push(tempMat.m[f]);
            }
          }
        } else if (isEwCorridor) {
          for (const xOff of [-halfCell * 0.5, 0, halfCell * 0.5]) {
            for (const zOff of [-0.45, 0.45]) {
              tmpPos.set(cx + xOff, SEAWALL_DECK_Y + 0.08, cz + zOff);
              Matrix.ComposeToRef(unitScale, qRot90, tmpPos, tempMat);
              for (let f = 0; f < 16; f++) yellowMatrices.push(tempMat.m[f]);
            }
          }
        }
      }
    }

    if (yellowMatrices.length > 0) {
      stripeBase.thinInstanceSetBuffer("matrix", new Float32Array(yellowMatrices), 16);
    } else {
      stripeBase.setEnabled(false);
    }
  }

  private createDockContainers(scene: Scene): void {
    const baseMesh = MeshBuilder.CreateBox("containerBase", { width: 12.0, height: 2.6, depth: 2.4 }, scene);
    const containerMat = new StandardMaterial("containerMat", scene);
    containerMat.diffuseColor = new Color3(0.13, 0.23, 0.38);
    containerMat.specularColor = new Color3(0.16, 0.20, 0.26);
    baseMesh.material = containerMat;
    this.track(baseMesh, containerMat);

    const redMesh = MeshBuilder.CreateBox("containerRedBase", { width: 12.0, height: 2.6, depth: 2.4 }, scene);
    const redMat = new StandardMaterial("containerRedMat", scene);
    redMat.diffuseColor = new Color3(0.38, 0.13, 0.11);
    redMat.specularColor = new Color3(0.12, 0.13, 0.15);
    redMesh.material = redMat;
    this.track(redMesh, redMat);

    const blueMatrices: number[] = [];
    const redMatrices: number[] = [];
    const tempMat = new Matrix();
    const qIdentity = Quaternion.Identity();
    const vScale = new Vector3(1, 1, 1);

    // Park shipping containers on the outer harbor flanks outside the city road grid
    const flankXs = [-420, -400, -382, 382, 400, 420];
    const zBands = [-54, -62, -70];
    for (const x of flankXs) {
      zBands.forEach((z, bIdx) => {
        const stackHeight = 2 + ((Math.abs(x) + bIdx) % 3);
        for (let tier = 0; tier < stackHeight; tier++) {
          const posY = SEAWALL_DECK_Y + 1.3 + tier * 2.6;
          Matrix.ComposeToRef(vScale, qIdentity, new Vector3(x, posY, z), tempMat);
          const targetList = (tier + bIdx + Math.abs(x)) % 2 === 0 ? blueMatrices : redMatrices;
          for (let f = 0; f < 16; f++) targetList.push(tempMat.m[f]);
        }
      });
    }

    baseMesh.thinInstanceSetBuffer("matrix", new Float32Array(blueMatrices), 16);
    redMesh.thinInstanceSetBuffer("matrix", new Float32Array(redMatrices), 16);
  }

  private createWarningBeacons(scene: Scene): void {
    const beaconMat = new StandardMaterial("beaconMat", scene);
    beaconMat.diffuseColor = new Color3(0.8, 0.1, 0.1);
    beaconMat.emissiveColor = new Color3(0.9, 0.15, 0.15);
    this.beaconMaterial = beaconMat;
    this.materials.push(beaconMat);

    const beaconXs = [-336, -168, 0, 168, 336];
    beaconXs.forEach((bx, idx) => {
      const pos = new Vector3(bx, SEAWALL_DECK_Y + 10, SEAWALL_Z);
      const pole = MeshBuilder.CreateCylinder(`beaconMast_${idx}`, { diameter: 0.6, height: 10 }, scene);
      pole.position.set(pos.x, pos.y - 5, pos.z);
      const poleMat = new StandardMaterial(`mastMat_${idx}`, scene);
      poleMat.diffuseColor = new Color3(0.2, 0.22, 0.25);
      pole.material = poleMat;
      this.track(pole, poleMat);

      const lamp = MeshBuilder.CreateSphere(`beaconLamp_${idx}`, { diameter: 1.6, segments: 12 }, scene);
      lamp.position.copyFrom(pos);
      lamp.material = beaconMat;
      this.meshes.push(lamp);
    });
  }

  public update(deltaTime: number): void {
    this.time += deltaTime;

    if (this.beaconMaterial) {
      const flash = Math.sin(this.time * 5.0) > 0.2 ? 1.0 : 0.08;
      this.beaconMaterial.emissiveColor.set(flash * 0.95, flash * 0.12, flash * 0.12);
    }
  }

  private track(mesh: Mesh, material: StandardMaterial): void {
    this.meshes.push(mesh);
    this.materials.push(material);
  }

  public dispose(): void {
    this.meshes.forEach((m) => m.dispose());
    this.meshes = [];
    this.materials.forEach((mat) => mat.dispose());
    this.materials = [];
    this.beaconMaterial = null;
  }
}
