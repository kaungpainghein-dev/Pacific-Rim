import "@babylonjs/core/Meshes/thinInstanceMesh";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector3, Color3, Matrix, Quaternion } from "@babylonjs/core/Maths/math";
import { getGraphicsPreset } from "../ui/sharedUi";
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
import type { ICityAtmosphere, ICityTerrain } from "./maps/cityMaps";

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
  if (layout && (!layout.hasHarbor || z <= SEAWALL_Z + JAEGER_COLLISION_RADIUS)) {
    const resolved = resolveBuildingCollision(layout, x, z, JAEGER_COLLISION_RADIUS);
    rx = resolved.x;
    rz = resolved.z;
  }

  // Landlocked cities (e.g. Tokyo) stay completely flat at city deck elevation
  if (layout && !layout.hasHarbor) {
    return { y: SEAWALL_DECK_Y, stairFactor: 0.0, isBlocked: false, resolvedX: rx, resolvedZ: rz };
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
  private materials: Material[] = [];
  private textures: Texture[] = [];
  private beaconMaterial: StandardMaterial | null = null;
  private waterMaterial: StandardMaterial | null = null;
  private waterNormalTex: DynamicTexture | null = null;
  private time: number = 0;
  private readonly isDaylight: boolean;
  private readonly streetLampsEnabled: boolean;
  private readonly hasRain: boolean;
  private readonly hasGrass: boolean;

  constructor(
    scene: Scene,
    layout: ICityLayout,
    atmosphere?: ICityAtmosphere,
    terrain?: ICityTerrain
  ) {
    this.isDaylight = Boolean(atmosphere?.isDaylight);
    this.streetLampsEnabled = atmosphere?.streetLamps ?? !this.isDaylight;
    this.hasRain = atmosphere?.rain ?? !this.isDaylight;
    const hasHarbor = terrain?.hasHarbor ?? true;
    const hasContainers = terrain?.hasContainers ?? hasHarbor;
    this.hasGrass = Boolean(terrain?.hasGrass);
    const hasMountains = Boolean(terrain?.hasMountains);

    if (hasHarbor) {
      this.createSeabed(scene);
      this.createWaterSurface(scene);
      this.createHarborSlope(scene);
    }
    this.createCityDeck(scene, layout, hasHarbor);
    this.createRoadsAndSidewalks(scene, layout);
    if (hasContainers) {
      this.createDockContainers(scene);
    }
    if (hasHarbor) {
      this.createWarningBeacons(scene);
    }
    if (hasMountains) {
      this.createBackgroundMountains(scene, layout);
    }
    for (const m of this.meshes) {
      m.isPickable = false;
      m.freezeWorldMatrix();
    }
    for (const mat of this.materials) {
      if ("maxSimultaneousLights" in mat) (mat as StandardMaterial).maxSimultaneousLights = 5;
      if (mat !== this.beaconMaterial && mat !== this.waterMaterial) {
        mat.freeze();
      }
    }
  }

  private createSeabed(scene: Scene): void {
    const seabed = MeshBuilder.CreateGround("harborSeabed", { width: 1200, height: 650, subdivisions: 1 }, scene);
    seabed.position.set(0, SEABED_Y, 280);

    const seabedMat = new StandardMaterial("seabedMat", scene);
    seabedMat.diffuseColor = this.isDaylight
      ? new Color3(0.08, 0.14, 0.20)
      : new Color3(0.015, 0.024, 0.038);
    seabedMat.specularColor = new Color3(0.01, 0.015, 0.02);
    seabedMat.roughness = 0.95;
    seabed.material = seabedMat;

    this.track(seabed, seabedMat);
  }

  private createWaterSurface(scene: Scene): void {
    const water = MeshBuilder.CreateGround("harborWaterSurface", { width: 1200, height: 700, subdivisions: 1 }, scene);
    water.position.set(0, WATER_SURFACE_Y, 305);

    const waveNormal = this.createWaterNormalTexture(scene);
    waveNormal.uScale = 6;
    waveNormal.vScale = 4;
    this.waterNormalTex = waveNormal;

    const waterMat = new StandardMaterial("harborWaterMat", scene);
    waterMat.diffuseColor = this.isDaylight
      ? new Color3(0.06, 0.20, 0.34)
      : new Color3(0.008, 0.022, 0.042);
    waterMat.specularColor = this.isDaylight
      ? new Color3(0.55, 0.65, 0.78)
      : new Color3(0.24, 0.36, 0.50);
    waterMat.specularPower = 96;
    waterMat.bumpTexture = waveNormal;
    waterMat.bumpTexture.level = 0.35;
    waterMat.alpha = 0.90;
    water.material = waterMat;

    this.waterMaterial = waterMat;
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

    const { albedoTex: concreteAlbedo, bumpTex: concreteBump } = this.createConcreteSlabTextures(scene, 36, 4);
    const rampMat = new StandardMaterial("harborSlopeMat", scene);
    rampMat.diffuseTexture = concreteAlbedo;
    rampMat.bumpTexture = concreteBump;
    rampMat.bumpTexture.level = 0.55;
    rampMat.diffuseColor = new Color3(0.78, 0.82, 0.88);
    rampMat.specularColor = new Color3(0.14, 0.18, 0.24);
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

  private createCityDeck(scene: Scene, layout: ICityLayout, hasHarbor: boolean): void {
    const citySpanX = layout.cols * layout.cellSize;
    const citySpanZ = layout.rows * layout.cellSize;
    const deckW = hasHarbor ? Math.max(1200, citySpanX + 480) : citySpanX + 64;
    const deckD = hasHarbor ? Math.max(600, citySpanZ + 120) : citySpanZ + 180;
    const centerZ = hasHarbor ? SEAWALL_Z - deckD * 0.5 : SEAWALL_Z - citySpanZ * 0.5 + 45;

    // Wide green grass countryside plane outside the dense road grid for landlocked cities
    if (!hasHarbor && this.hasGrass) {
      const grassTex = this.createGrassTexture(scene, 24, 24);
      const outerGround = MeshBuilder.CreateGround("tokyoOuterGrass", { width: 3800, height: 3800, subdivisions: 1 }, scene);
      outerGround.position.set(0, SEAWALL_DECK_Y - 0.16, centerZ);
      const outerMat = new StandardMaterial("tokyoOuterGrassMat", scene);
      outerMat.diffuseTexture = grassTex;
      outerMat.diffuseColor = new Color3(0.84, 0.92, 0.78);
      outerMat.specularColor = new Color3(0.03, 0.04, 0.03);
      outerMat.specularPower = 8;
      outerGround.material = outerMat;
      this.track(outerGround, outerMat);
    }

    const deck = MeshBuilder.CreateGround("cityRoadDeck", { width: deckW, height: deckD, subdivisions: 2 }, scene);
    deck.position.set(0, SEAWALL_DECK_Y, centerZ);

    const isLow = getGraphicsPreset() === "low";
    const { albedoTex, bumpTex } = this.createWetAsphaltTextures(scene, this.isDaylight);
    const deckMat = new StandardMaterial("cityDeckMat", scene);
    deckMat.diffuseTexture = albedoTex;
    deckMat.bumpTexture = bumpTex;
    deckMat.bumpTexture.level = this.hasRain ? 0.26 : 0.14;
    if (this.hasRain) {
      const puddleSpec = this.createWetPuddleSpecularTexture(scene, isLow);
      deckMat.specularTexture = puddleSpec;
      deckMat.diffuseColor = new Color3(0.95, 0.98, 1.0);
      deckMat.specularColor = isLow ? new Color3(0.24, 0.28, 0.36) : new Color3(0.42, 0.48, 0.58);
      deckMat.specularPower = 72;
    } else {
      // Dry daylight asphalt: matte light-medium grey, no rain puddles or glossy reflections
      deckMat.diffuseColor = new Color3(0.88, 0.89, 0.90);
      deckMat.specularColor = new Color3(0.06, 0.06, 0.06);
      deckMat.specularPower = 16;
    }
    deck.material = deckMat;
    this.track(deck, deckMat);
  }

  private createRoadsAndSidewalks(scene: Scene, layout: ICityLayout): void {
    // 1. Textured Concrete Sidewalk Pads (and optional green park grass pads on empty blocks)
    const { albedoTex: swAlbedo, bumpTex: swBump } = this.createConcreteSlabTextures(scene, 5, 5);
    const padBase = MeshBuilder.CreateBox("sidewalkPadBase", { width: 1, height: 0.24, depth: 1 }, scene);
    const padMat = new StandardMaterial("sidewalkPadMat", scene);
    padMat.diffuseTexture = swAlbedo;
    padMat.bumpTexture = swBump;
    padMat.bumpTexture.level = 0.45;
    padMat.diffuseColor = this.isDaylight
      ? new Color3(1.0, 0.99, 0.97)
      : new Color3(0.86, 0.85, 0.84);
    padMat.specularColor = new Color3(0.08, 0.08, 0.08);
    padBase.material = padMat;
    this.track(padBase, padMat);

    let grassBase: Mesh | null = null;
    if (this.hasGrass) {
      const grassTex = this.createGrassTexture(scene);
      grassBase = MeshBuilder.CreateBox("parkGrassPadBase", { width: 1, height: 0.26, depth: 1 }, scene);
      const grassMat = new StandardMaterial("parkGrassPadMat", scene);
      grassMat.diffuseTexture = grassTex;
      grassMat.diffuseColor = new Color3(0.88, 0.96, 0.84);
      grassMat.specularColor = new Color3(0.03, 0.04, 0.03);
      grassMat.specularPower = 12;
      grassBase.material = grassMat;
      this.track(grassBase, grassMat);
    }

    const padMatrices: number[] = [];
    const grassMatrices: number[] = [];
    const tempMat = new Matrix();
    const qIdentity = Quaternion.Identity();
    const tmpScale = new Vector3();
    const tmpPos = new Vector3();

    for (const rect of layout.sidewalkRects) {
      const isGrassPad = this.hasGrass && Boolean(rect.isGrass);
      tmpScale.set(rect.width, 1, rect.depth);
      tmpPos.set(rect.cx, SEAWALL_DECK_Y + (isGrassPad ? 0.13 : 0.12), rect.cz);
      Matrix.ComposeToRef(tmpScale, qIdentity, tmpPos, tempMat);
      const target = isGrassPad ? grassMatrices : padMatrices;
      for (let f = 0; f < 16; f++) target.push(tempMat.m[f]);
    }
    if (padMatrices.length > 0) {
      padBase.thinInstanceSetBuffer("matrix", new Float32Array(padMatrices), 16);
    } else {
      padBase.setEnabled(false);
    }
    if (grassBase) {
      if (grassMatrices.length > 0) {
        grassBase.thinInstanceSetBuffer("matrix", new Float32Array(grassMatrices), 16);
      } else {
        grassBase.setEnabled(false);
      }
    }

    // 2. Flat Road Markings (zero-height decals with zOffset so lines sit flush on asphalt)
    const markingTex = this.createRoadMarkingTexture(scene);
    const stripeBase = MeshBuilder.CreateGround("roadStripeBase", { width: 0.55, height: 9.0, subdivisions: 1 }, scene);
    const stripeMat = new StandardMaterial("roadStripeMat", scene);
    stripeMat.diffuseTexture = markingTex;
    stripeMat.emissiveTexture = markingTex;
    // Warm off-white compensation so blue storm lighting renders weathered dusty white instead of cyan
    stripeMat.diffuseColor = new Color3(1.0, 0.74, 0.55);
    stripeMat.emissiveColor = new Color3(0.16, 0.13, 0.095);
    stripeMat.specularColor = Color3.Black();
    stripeMat.zOffset = -8;
    stripeMat.zOffsetUnits = -8;
    stripeBase.material = stripeMat;
    this.track(stripeBase, stripeMat);

    const edgeBase = MeshBuilder.CreateGround("roadEdgeStripeBase", { width: 0.55, height: layout.cellSize, subdivisions: 1 }, scene);
    edgeBase.material = stripeMat;
    this.meshes.push(edgeBase);

    const crosswalkBase = MeshBuilder.CreateGround("roadCrosswalkBar", { width: 3.0, height: 1.0, subdivisions: 1 }, scene);
    crosswalkBase.material = stripeMat;
    this.meshes.push(crosswalkBase);

    // Curbside streetlights (dark poles + warm glowing heads + soft wet asphalt glow pools)
    const poleBase = MeshBuilder.CreateCylinder("streetLampPole", { diameter: 0.5, height: 14 }, scene);
    const poleMat = new StandardMaterial("streetLampPoleMat", scene);
    poleMat.diffuseColor = new Color3(0.12, 0.14, 0.18);
    poleMat.specularColor = new Color3(0.25, 0.28, 0.32);
    poleBase.material = poleMat;
    this.track(poleBase, poleMat);

    const headBase = MeshBuilder.CreateBox("streetLampHead", { width: 2.2, height: 0.55, depth: 1.1 }, scene);
    const headMat = new StandardMaterial("streetLampHeadMat", scene);
    headMat.disableLighting = true;
    headMat.diffuseColor = this.streetLampsEnabled
      ? new Color3(1.0, 0.90, 0.68)
      : new Color3(0.62, 0.66, 0.70);
    headMat.emissiveColor = this.streetLampsEnabled
      ? new Color3(1.0, 0.80, 0.46)
      : new Color3(0.0, 0.0, 0.0);
    headBase.material = headMat;
    this.track(headBase, headMat);

    const isLow = getGraphicsPreset() === "low";

    // Soft additive amber pools projected onto the wet asphalt under each streetlamp (High preset, night only)
    let poolBase: Mesh | null = null;
    if (!isLow && this.streetLampsEnabled) {
      const poolTex = this.createLampPoolTexture(scene);
      poolBase = MeshBuilder.CreateGround("streetLampPool", { width: 28, height: 28, subdivisions: 1 }, scene);
      const poolMat = new StandardMaterial("streetLampPoolMat", scene);
      poolMat.disableLighting = true;
      poolMat.diffuseColor = Color3.Black();
      poolMat.specularColor = Color3.Black();
      poolMat.emissiveTexture = poolTex;
      poolMat.opacityTexture = poolTex;
      poolMat.alpha = 0.72;
      poolMat.alphaMode = Constants.ALPHA_ADD;
      poolMat.zOffset = -6;
      poolMat.zOffsetUnits = -6;
      poolBase.material = poolMat;
      this.track(poolBase, poolMat);
    }

    const yellowMatrices: number[] = [];
    const edgeMatrices: number[] = [];
    const crosswalkMatrices: number[] = [];
    const poleMatrices: number[] = [];
    const headMatrices: number[] = [];
    const poolMatrices: number[] = [];
    const qRot90 = Quaternion.RotationYawPitchRoll(Math.PI / 2, 0, 0);
    const unitScale = new Vector3(1, 1, 1);
    const halfCell = layout.cellSize * 0.5;
    const laneEdgeOffset = halfCell - 4.2;

    const pushMat = (arr: number[], x: number, y: number, z: number, q: Quaternion) => {
      tmpPos.set(x, y, z);
      Matrix.ComposeToRef(unitScale, q, tmpPos, tempMat);
      for (let f = 0; f < 16; f++) arr.push(tempMat.m[f]);
    };

    for (let r = 0; r < layout.rows; r++) {
      for (let c = 0; c < layout.cols; c++) {
        if (layout.grid[r][c] !== 1) continue;
        const cx = layout.originX + c * layout.cellSize;
        const cz = layout.originZ - r * layout.cellSize;

        const roadN = r + 1 < layout.rows && layout.grid[r + 1][c] === 1;
        const roadS = r - 1 >= 0 && layout.grid[r - 1][c] === 1;
        const roadW = c - 1 >= 0 && layout.grid[r][c - 1] === 1;
        const roadE = c + 1 < layout.cols && layout.grid[r][c + 1] === 1;

        const hasNs = roadN || roadS;
        const hasEw = roadW || roadE;
        const isNsCorridor = hasNs && !hasEw;
        const isEwCorridor = hasEw && !hasNs;
        const isJunction = hasNs && hasEw;

        if (isNsCorridor) {
          for (const zOff of [-halfCell * 0.5, 0, halfCell * 0.5]) {
            for (const xOff of [-0.45, 0.45]) {
              pushMat(yellowMatrices, cx + xOff, SEAWALL_DECK_Y + 0.12, cz + zOff, qIdentity);
            }
          }
          for (const side of [-laneEdgeOffset, laneEdgeOffset]) {
            pushMat(edgeMatrices, cx + side, SEAWALL_DECK_Y + 0.12, cz, qIdentity);
          }
          if (r % 2 === 1) {
            for (const side of [-1, 1]) {
              const px = cx + side * (halfCell - 2.0);
              pushMat(poleMatrices, px, SEAWALL_DECK_Y + 7.0, cz, qIdentity);
              pushMat(headMatrices, px - side * 1.1, SEAWALL_DECK_Y + 13.8, cz, qIdentity);
              pushMat(poolMatrices, px - side * 3.0, SEAWALL_DECK_Y + 0.18, cz, qIdentity);
            }
          }
        } else if (isEwCorridor) {
          for (const xOff of [-halfCell * 0.5, 0, halfCell * 0.5]) {
            for (const zOff of [-0.45, 0.45]) {
              pushMat(yellowMatrices, cx + xOff, SEAWALL_DECK_Y + 0.12, cz + zOff, qRot90);
            }
          }
          for (const side of [-laneEdgeOffset, laneEdgeOffset]) {
            pushMat(edgeMatrices, cx, SEAWALL_DECK_Y + 0.12, cz + side, qRot90);
          }
          if (c % 2 === 1) {
            for (const side of [-1, 1]) {
              const pz = cz + side * (halfCell - 2.0);
              pushMat(poleMatrices, cx, SEAWALL_DECK_Y + 7.0, pz, qRot90);
              pushMat(headMatrices, cx, SEAWALL_DECK_Y + 13.8, pz - side * 1.1, qRot90);
              pushMat(poolMatrices, cx, SEAWALL_DECK_Y + 0.18, pz - side * 3.0, qRot90);
            }
          }
        } else if (isJunction) {
          // Leave +, T, and L junctions open without cutting center dashes across incoming lanes
          const armCount = (roadN ? 1 : 0) + (roadS ? 1 : 0) + (roadW ? 1 : 0) + (roadE ? 1 : 0);
          if (armCount === 4) {
            const cbOff = halfCell - 4.5;
            for (let bar = -14; bar <= 14; bar += 5.6) {
              pushMat(crosswalkMatrices, cx + bar, SEAWALL_DECK_Y + 0.12, cz + cbOff, qRot90);
              pushMat(crosswalkMatrices, cx + bar, SEAWALL_DECK_Y + 0.12, cz - cbOff, qRot90);
              pushMat(crosswalkMatrices, cx + cbOff, SEAWALL_DECK_Y + 0.12, cz + bar, qIdentity);
              pushMat(crosswalkMatrices, cx - cbOff, SEAWALL_DECK_Y + 0.12, cz + bar, qIdentity);
            }
          }
          // Continue dotted centerline along the through-road & outer curb along the closed side of T-junctions
          if (armCount === 3) {
            if (roadN && roadS) {
              for (const zOff of [-halfCell * 0.5, 0, halfCell * 0.5]) {
                for (const xOff of [-0.45, 0.45]) {
                  pushMat(yellowMatrices, cx + xOff, SEAWALL_DECK_Y + 0.12, cz + zOff, qIdentity);
                }
              }
            } else if (roadW && roadE) {
              for (const xOff of [-halfCell * 0.5, 0, halfCell * 0.5]) {
                for (const zOff of [-0.45, 0.45]) {
                  pushMat(yellowMatrices, cx + xOff, SEAWALL_DECK_Y + 0.12, cz + zOff, qRot90);
                }
              }
            }
            if (!roadS) pushMat(edgeMatrices, cx, SEAWALL_DECK_Y + 0.12, cz + laneEdgeOffset, qRot90);
            if (!roadN) pushMat(edgeMatrices, cx, SEAWALL_DECK_Y + 0.12, cz - laneEdgeOffset, qRot90);
            if (!roadE) pushMat(edgeMatrices, cx + laneEdgeOffset, SEAWALL_DECK_Y + 0.12, cz, qIdentity);
            if (!roadW) pushMat(edgeMatrices, cx - laneEdgeOffset, SEAWALL_DECK_Y + 0.12, cz, qIdentity);
          }
        }
      }
    }

    const bindOrHide = (mesh: Mesh, arr: number[]) => {
      if (arr.length > 0) {
        mesh.thinInstanceSetBuffer("matrix", new Float32Array(arr), 16);
      } else {
        mesh.setEnabled(false);
      }
    };
    bindOrHide(stripeBase, yellowMatrices);
    bindOrHide(edgeBase, edgeMatrices);
    bindOrHide(crosswalkBase, crosswalkMatrices);
    bindOrHide(poleBase, poleMatrices);
    bindOrHide(headBase, headMatrices);
    if (poolBase) bindOrHide(poolBase, poolMatrices);
  }

  private createDockContainers(scene: Scene): void {
    const ribBump = this.createCorrugatedBumpTexture(scene);
    const baseMesh = MeshBuilder.CreateBox("containerBase", { width: 12.0, height: 2.6, depth: 2.4 }, scene);
    const containerMat = new StandardMaterial("containerMat", scene);
    containerMat.diffuseColor = new Color3(0.14, 0.24, 0.38);
    containerMat.specularColor = new Color3(0.22, 0.28, 0.36);
    containerMat.bumpTexture = ribBump;
    containerMat.bumpTexture.level = 0.45;
    baseMesh.material = containerMat;
    this.track(baseMesh, containerMat);

    const redMesh = MeshBuilder.CreateBox("containerRedBase", { width: 12.0, height: 2.6, depth: 2.4 }, scene);
    const redMat = new StandardMaterial("containerRedMat", scene);
    redMat.diffuseColor = new Color3(0.38, 0.14, 0.12);
    redMat.specularColor = new Color3(0.18, 0.20, 0.22);
    redMat.bumpTexture = ribBump;
    redMat.bumpTexture.level = 0.45;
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

    if (this.waterNormalTex) {
      this.waterNormalTex.uOffset = (this.time * 0.022) % 1;
      this.waterNormalTex.vOffset = (this.time * 0.015) % 1;
    }
    if (this.beaconMaterial) {
      const flash = Math.sin(this.time * 5.0) > 0.2 ? 1.0 : 0.08;
      this.beaconMaterial.emissiveColor.set(flash * 0.95, flash * 0.12, flash * 0.12);
    }
  }

  private createWetPuddleSpecularTexture(scene: Scene, isLow: boolean): DynamicTexture {
    const size = 256;
    const tex = new DynamicTexture("roadPuddleSpecTex", size, scene, true);
    const ctx = tex.getContext();
    ctx.fillStyle = "rgb(42, 46, 52)";
    ctx.fillRect(0, 0, size, size);

    // Low-frequency smooth rain puddles catching moonlight, streetlamp & window reflections
    let seed = 3307;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    const count = isLow ? 10 : 28;
    const peakAlpha = isLow ? 0.42 : 0.85;
    const midAlpha = isLow ? 0.22 : 0.45;
    for (let i = 0; i < count; i++) {
      const cx = rnd() * size;
      const cy = rnd() * size;
      const rx = (isLow ? 14 : 18) + rnd() * (isLow ? 30 : 44);
      const ry = (isLow ? 10 : 14) + rnd() * (isLow ? 24 : 34);
      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          const px = cx + ox;
          const py = cy + oy;
          if (px + rx < 0 || px - rx > size || py + ry < 0 || py - ry > size) continue;
          ctx.save();
          ctx.translate(px, py);
          ctx.scale(1, ry / rx);
          const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, rx);
          grad.addColorStop(0.0, `rgba(215, 226, 242, ${peakAlpha})`);
          grad.addColorStop(0.55, `rgba(145, 160, 180, ${midAlpha})`);
          grad.addColorStop(1.0, "rgba(42, 46, 52, 0.0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(0, 0, rx, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }
    tex.update();
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = 24;
    tex.vScale = 12;
    this.textures.push(tex);
    return tex;
  }

  private createLampPoolTexture(scene: Scene): DynamicTexture {
    const size = 128;
    const tex = new DynamicTexture("streetLampPoolTex", size, scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, size, size);
    const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, 6, size * 0.5, size * 0.5, size * 0.48);
    grad.addColorStop(0.0, "rgba(255, 214, 138, 1.0)");
    grad.addColorStop(0.42, "rgba(235, 162, 74, 0.52)");
    grad.addColorStop(1.0, "rgba(0, 0, 0, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    tex.update();
    tex.hasAlpha = true;
    this.textures.push(tex);
    return tex;
  }

  private createWaterNormalTexture(scene: Scene): DynamicTexture {
    const size = 256;
    const tex = new DynamicTexture("harborWaveNormal", size, scene, true);
    const ctx = tex.getContext();
    const img = ctx.getImageData(0, 0, size, size);
    const d = img.data;
    const tau = Math.PI * 2;
    for (let y = 0; y < size; y++) {
      const v = (y / size) * tau;
      for (let x = 0; x < size; x++) {
        const u = (x / size) * tau;
        const dx = Math.cos(u * 2 + v) * 0.14 + Math.cos(u * 4 - v * 2) * 0.07;
        const dy = Math.sin(v * 2 - u) * 0.14 + Math.sin(v * 4 + u * 2) * 0.07;
        const idx = (y * size + x) * 4;
        d[idx] = Math.round((0.5 + dx * 0.5) * 255);
        d[idx + 1] = Math.round((0.5 + dy * 0.5) * 255);
        d[idx + 2] = 248;
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    tex.update();
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    this.textures.push(tex);
    return tex;
  }

  private createRoadMarkingTexture(scene: Scene): DynamicTexture {
    const size = 128;
    const tex = new DynamicTexture("roadMarkingPaintTex", size, scene, true);
    const ctx = tex.getContext();
    const img = ctx.getImageData(0, 0, size, size);
    let seed = 6731;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    for (let i = 0; i < size * size; i++) {
      const grain = (rnd() - 0.5) * 24;
      const dust = rnd() < 0.16 ? -24 - rnd() * 26 : 0;
      const val = Math.max(132, Math.min(234, Math.round(212 + grain + dust)));
      const idx = i * 4;
      img.data[idx] = Math.min(238, val + 4);
      img.data[idx + 1] = Math.min(235, val + 1);
      img.data[idx + 2] = Math.max(122, val - 6);
      img.data[idx + 3] = 255;
    }

    ctx.putImageData(img, 0, 0);
    tex.update();
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    this.textures.push(tex);
    return tex;
  }

  private createWetAsphaltTextures(scene: Scene, isDaylight: boolean): {
    albedoTex: DynamicTexture;
    bumpTex: DynamicTexture;
  } {
    const size = 256;
    const albedoTex = new DynamicTexture("roadAsphaltAlbedo", size, scene, true);
    const bumpTex = new DynamicTexture("roadWetBump", size, scene, true);
    const aCtx = albedoTex.getContext();
    const bCtx = bumpTex.getContext();
    const aImg = aCtx.getImageData(0, 0, size, size);
    const bImg = bCtx.getImageData(0, 0, size, size);
    let seed = 9182;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    // Pure granular rough asphalt stone aggregate (lighter grey for dry daylight, dark charcoal for wet night)
    const meanVal = isDaylight ? 96 : 30;
    const minVal = isDaylight ? 72 : 14;
    const maxVal = isDaylight ? 124 : 56;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const fine = (rnd() - 0.5) * 26;
        const grit = rnd() > 0.88 ? 10 : rnd() < 0.10 ? -8 : 0;
        const base = Math.max(minVal, Math.min(maxVal, Math.round(meanVal + fine + grit)));

        const idx = (y * size + x) * 4;
        aImg.data[idx] = base;
        aImg.data[idx + 1] = isDaylight ? base + 1 : base + 2;
        aImg.data[idx + 2] = isDaylight ? base + 2 : base + 5;
        aImg.data[idx + 3] = 255;

        bImg.data[idx] = Math.round(128 + (rnd() - 0.5) * 44);
        bImg.data[idx + 1] = Math.round(128 + (rnd() - 0.5) * 44);
        bImg.data[idx + 2] = 246;
        bImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);
    albedoTex.update();
    bumpTex.update();
    for (const tex of [albedoTex, bumpTex]) {
      tex.wrapU = Texture.WRAP_ADDRESSMODE;
      tex.wrapV = Texture.WRAP_ADDRESSMODE;
      tex.uScale = 120;
      tex.vScale = 60;
      this.textures.push(tex);
    }
    return { albedoTex, bumpTex };
  }

  private createConcreteSlabTextures(
    scene: Scene,
    uScale: number,
    vScale: number
  ): { albedoTex: DynamicTexture; bumpTex: DynamicTexture } {
    const size = 256;
    const albedoTex = new DynamicTexture(`concreteAlbedo_${uScale}`, size, scene, true);
    const bumpTex = new DynamicTexture(`concreteBump_${uScale}`, size, scene, true);
    const aCtx = albedoTex.getContext();
    const bCtx = bumpTex.getContext();
    const aImg = aCtx.getImageData(0, 0, size, size);
    const bImg = bCtx.getImageData(0, 0, size, size);

    let seed = 4211;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    const slab = 64;
    for (let y = 0; y < size; y++) {
      const sy = y % slab;
      const isJointY = sy <= 1 || sy >= slab - 1;
      for (let x = 0; x < size; x++) {
        const sx = x % slab;
        const isJointX = sx <= 1 || sx >= slab - 1;
        const isJoint = isJointX || isJointY;
        const tileTint = (((Math.floor(x / slab) + Math.floor(y / slab) * 3) % 4) - 1.5) * 4;
        const grain = (rnd() - 0.5) * 16;
        const val = isJoint
          ? 24
          : Math.max(36, Math.min(92, Math.round(62 + tileTint + grain)));

        const idx = (y * size + x) * 4;
        aImg.data[idx] = val;
        aImg.data[idx + 1] = val;
        aImg.data[idx + 2] = val + 2;
        aImg.data[idx + 3] = 255;

        bImg.data[idx] = isJointX ? 86 : Math.round(128 + (rnd() - 0.5) * 20);
        bImg.data[idx + 1] = isJointY ? 86 : Math.round(128 + (rnd() - 0.5) * 20);
        bImg.data[idx + 2] = isJoint ? 210 : 248;
        bImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);
    albedoTex.update();
    bumpTex.update();
    for (const tex of [albedoTex, bumpTex]) {
      tex.wrapU = Texture.WRAP_ADDRESSMODE;
      tex.wrapV = Texture.WRAP_ADDRESSMODE;
      tex.uScale = uScale;
      tex.vScale = vScale;
      this.textures.push(tex);
    }
    return { albedoTex, bumpTex };
  }

  private createCorrugatedBumpTexture(scene: Scene): DynamicTexture {
    const tex = new DynamicTexture("containerRibNormal", { width: 128, height: 64 }, scene, false);
    const ctx = tex.getContext();
    const img = ctx.getImageData(0, 0, 128, 64);
    for (let x = 0; x < 128; x++) {
      const nx = Math.round(128 + Math.cos((x / 128) * Math.PI * 2 * 16) * 48);
      for (let y = 0; y < 64; y++) {
        const idx = (y * 128 + x) * 4;
        img.data[idx] = nx;
        img.data[idx + 1] = 128;
        img.data[idx + 2] = 245;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    tex.update();
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    this.textures.push(tex);
    return tex;
  }

  private createGrassTexture(
    scene: Scene,
    uScale: number = 4,
    vScale: number = 4
  ): Texture {
    const tex = new Texture("/assets/grass_ground.jpg", scene, false, false);
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = uScale;
    tex.vScale = vScale;
    this.textures.push(tex);
    return tex;
  }

  private createBackgroundMountains(scene: Scene, layout: ICityLayout): void {
    const rockTex = this.createMountainRockTexture(scene);
    const rockMat = new StandardMaterial("tokyoMountainRockMat", scene);
    rockMat.diffuseTexture = rockTex;
    rockMat.diffuseColor = new Color3(0.76, 0.74, 0.70);
    rockMat.specularColor = new Color3(0.05, 0.05, 0.05);
    rockMat.roughness = 0.96;
    this.materials.push(rockMat);

    // Distant rounded rocky ridges sitting low on the horizon so blue sky stays visible behind the skyline
    const backZ = layout.originZ - layout.rows * layout.cellSize - 560;
    const ridges: ReadonlyArray<{ x: number; z: number; rx: number; ry: number; rz: number; rotY: number }> = [
      { x: -1350, z: backZ + 60, rx: 460, ry: 150, rz: 320, rotY: 0.2 },
      { x: -860, z: backZ - 40, rx: 500, ry: 185, rz: 360, rotY: -0.15 },
      { x: -390, z: backZ + 20, rx: 430, ry: 155, rz: 310, rotY: 0.1 },
      { x: 60, z: backZ - 80, rx: 520, ry: 205, rz: 380, rotY: -0.12 },
      { x: 520, z: backZ - 10, rx: 460, ry: 165, rz: 330, rotY: 0.18 },
      { x: 960, z: backZ - 50, rx: 500, ry: 190, rz: 360, rotY: -0.2 },
      { x: 1380, z: backZ + 70, rx: 440, ry: 145, rz: 310, rotY: 0.12 },
    ];

    ridges.forEach((r, idx) => {
      const m = MeshBuilder.CreateSphere(
        `tokyoMountainRidge_${idx}`,
        { diameter: 2.0, segments: 14 },
        scene
      );
      m.scaling.set(r.rx, r.ry, r.rz);
      m.rotation.y = r.rotY;
      m.position.set(r.x, SEAWALL_DECK_Y + r.ry * 0.05 - 24, r.z);
      m.material = rockMat;
      this.meshes.push(m);
    });
  }

  private createMountainRockTexture(scene: Scene): DynamicTexture {
    const size = 256;
    const tex = new DynamicTexture("mountainRockTex", size, scene, true);
    const ctx = tex.getContext();
    const img = ctx.getImageData(0, 0, size, size);
    let seed = 8217;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    for (let y = 0; y < size; y++) {
      const band = Math.sin((y / size) * Math.PI * 10) * 10;
      for (let x = 0; x < size; x++) {
        const grain = (rnd() - 0.5) * 28;
        const slopeTint = Math.sin((x / size) * Math.PI * 6 + y * 0.04) * 8;
        const v = Math.max(58, Math.min(138, Math.round(92 + band + slopeTint + grain)));
        const idx = (y * size + x) * 4;
        // Natural weathered rock grey-brown with subtle cool mineral tint
        img.data[idx] = Math.min(150, v + 4);
        img.data[idx + 1] = v;
        img.data[idx + 2] = Math.max(52, v - 5);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    tex.update();
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = 3;
    tex.vScale = 2;
    this.textures.push(tex);
    return tex;
  }

  private track(mesh: Mesh, material: Material): void {
    this.meshes.push(mesh);
    this.materials.push(material);
  }

  public dispose(): void {
    this.meshes.forEach((m) => m.dispose());
    this.meshes = [];
    this.materials.forEach((mat) => mat.dispose());
    this.materials = [];
    this.textures.forEach((t) => t.dispose());
    this.textures = [];
    this.beaconMaterial = null;
    this.waterMaterial = null;
    this.waterNormalTex = null;
  }
}
