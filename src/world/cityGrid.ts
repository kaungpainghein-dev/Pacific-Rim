import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3, Color3, Matrix, Quaternion } from "@babylonjs/core/Maths/math";
import {
  SEABED_Y,
  WATER_SURFACE_Y,
  SEAWALL_DECK_Y,
  SEAWALL_Z,
} from "./types";

export interface GroundElevation {
  y: number;
  stairFactor: number;
  isBlocked: boolean;
}

/**
 * Calculates surface height and stair climbing factor for locomotion
 */
export function getGroundElevation(x: number, z: number, currentY: number = 0): GroundElevation {
  // 1. Elevated City Deck (Z <= -45m)
  if (z <= SEAWALL_Z) {
    return { y: SEAWALL_DECK_Y, stairFactor: 0.0, isBlocked: false };
  }

  // 2. Central Ocean-to-Land Stairs Zone (X in [-22m, 22m], Z in [-45m, -20m])
  if (Math.abs(x) <= 22.0 && z > -45.0 && z <= -20.0) {
    const progress = (-20.0 - z) / 25.0; // 0.0 at Z = -20m, 1.0 at Z = -45m
    const targetY = progress * SEAWALL_DECK_Y;
    return { y: targetY, stairFactor: 1.0, isBlocked: false };
  }

  // 3. Seawall Collision (Outside the stairs slipway, 14m sheer wall blocks bipedal passage)
  if (Math.abs(x) > 22.0 && z < -42.0 && currentY < 12.0) {
    return { y: SEABED_Y, stairFactor: 0.0, isBlocked: true };
  }

  // 4. Shallow Harbor Basin (Z > -45m)
  return { y: SEABED_Y, stairFactor: 0.0, isBlocked: false };
}

export class CityGridManager {
  private meshes: Mesh[] = [];
  private materials: StandardMaterial[] = [];
  private beaconMaterial: StandardMaterial | null = null;
  private waterMaterial: StandardMaterial | null = null;
  private time: number = 0;

  constructor(scene: Scene) {
    this.createSeabed(scene);
    this.createWaterSurface(scene);
    this.createSeawall(scene);
    this.createOceanStairs(scene);
    this.createCityDeck(scene);
    this.createRoadsAndSidewalks(scene);
    this.createDockContainers(scene);
    this.createWarningBeacons(scene);
  }

  private createSeabed(scene: Scene): void {
    const seabed = MeshBuilder.CreateGround("harborSeabed", { width: 1200, height: 1200, subdivisions: 2 }, scene);
    seabed.position.set(0, SEABED_Y, 0);

    const seabedMat = new StandardMaterial("seabedMat", scene);
    seabedMat.diffuseColor = new Color3(0.04, 0.06, 0.09);
    seabedMat.specularColor = new Color3(0.02, 0.03, 0.04);
    seabedMat.roughness = 0.95;
    seabed.material = seabedMat;

    this.track(seabed, seabedMat);
  }

  private createWaterSurface(scene: Scene): void {
    const water = MeshBuilder.CreateGround("harborWaterSurface", { width: 1200, height: 700, subdivisions: 8 }, scene);
    water.position.set(0, WATER_SURFACE_Y, 305);

    const waterMat = new StandardMaterial("harborWaterMat", scene);
    waterMat.diffuseColor = new Color3(0.03, 0.08, 0.12);
    waterMat.specularColor = new Color3(0.45, 0.65, 0.85);
    waterMat.specularPower = 72;
    waterMat.alpha = 0.80;
    waterMat.needDepthPrePass = true;
    water.material = waterMat;

    this.waterMaterial = waterMat;
    this.track(water, waterMat);
  }

  private createSeawall(scene: Scene): void {
    // Retaining wall flanks on left and right of the 44m central stair slipway
    const leftWall = MeshBuilder.CreateBox("seawallLeft", { width: 578, height: SEAWALL_DECK_Y, depth: 8 }, scene);
    leftWall.position.set(-311, SEAWALL_DECK_Y / 2, SEAWALL_Z - 4.0);

    const rightWall = MeshBuilder.CreateBox("seawallRight", { width: 578, height: SEAWALL_DECK_Y, depth: 8 }, scene);
    rightWall.position.set(311, SEAWALL_DECK_Y / 2, SEAWALL_Z - 4.0);

    const wallMat = new StandardMaterial("seawallMat", scene);
    wallMat.diffuseColor = new Color3(0.10, 0.12, 0.15);
    wallMat.specularColor = new Color3(0.05, 0.06, 0.08);
    leftWall.material = wallMat;
    rightWall.material = wallMat;
    this.track(leftWall, wallMat);
    this.meshes.push(rightWall);

    // Hazard striped lip beam on wall crests
    const leftLip = MeshBuilder.CreateBox("seawallLipLeft", { width: 578, height: 0.4, depth: 1.6 }, scene);
    leftLip.position.set(-311, SEAWALL_DECK_Y + 0.2, SEAWALL_Z);

    const rightLip = MeshBuilder.CreateBox("seawallLipRight", { width: 578, height: 0.4, depth: 1.6 }, scene);
    rightLip.position.set(311, SEAWALL_DECK_Y + 0.2, SEAWALL_Z);

    const lipMat = new StandardMaterial("hazardLipMat", scene);
    lipMat.diffuseColor = new Color3(0.65, 0.50, 0.08);
    lipMat.emissiveColor = new Color3(0.18, 0.13, 0.02);
    leftLip.material = lipMat;
    rightLip.material = lipMat;
    this.track(leftLip, lipMat);
    this.meshes.push(rightLip);
  }

  /**
   * 4 Colossal Stepped Concrete Terraces bridging Ocean (Y=0m) to City (Y=14m)
   */
  private createOceanStairs(scene: Scene): void {
    const stairMat = new StandardMaterial("stairConcreteMat", scene);
    stairMat.diffuseColor = new Color3(0.13, 0.15, 0.19);
    stairMat.specularColor = new Color3(0.08, 0.09, 0.12);
    this.materials.push(stairMat);

    const edgeMat = new StandardMaterial("stairEdgeMat", scene);
    edgeMat.diffuseColor = new Color3(0.75, 0.60, 0.10);
    edgeMat.emissiveColor = new Color3(0.25, 0.20, 0.03);
    this.materials.push(edgeMat);

    const stepDepth = 6.25; // 4 steps x 6.25m = 25m total length (Z from -20m to -45m)
    const stepWidth = 44.0; // 44m wide colossal Jaeger slipway

    for (let i = 0; i < 4; i++) {
      const stepHeight = (i + 1) * 3.5; // 3.5m, 7.0m, 10.5m, 14.0m
      const stepZ = -20.0 - (i * stepDepth) - (stepDepth / 2); // Center of step

      const step = MeshBuilder.CreateBox(
        `oceanStairStep_${i}`,
        { width: stepWidth, height: stepHeight, depth: stepDepth },
        scene
      );
      step.position.set(0, stepHeight / 2, stepZ);
      step.material = stairMat;
      this.meshes.push(step);

      // Warning marker stripe on step landing edge
      const edge = MeshBuilder.CreateBox(
        `stairEdge_${i}`,
        { width: stepWidth, height: 0.05, depth: 0.6 },
        scene
      );
      edge.position.set(0, stepHeight + 0.03, stepZ + (stepDepth / 2) - 0.3);
      edge.material = edgeMat;
      this.meshes.push(edge);
    }

    // Side guide retaining buttresses along X = +-22m
    [-22.5, 22.5].forEach((sideX, idx) => {
      const buttress = MeshBuilder.CreateBox(
        `stairButtress_${idx}`,
        { width: 1.8, height: 16.0, depth: 27.0 },
        scene
      );
      buttress.position.set(sideX, 8.0, -32.5);
      buttress.material = stairMat;
      this.meshes.push(buttress);
    });
  }

  private createCityDeck(scene: Scene): void {
    const deck = MeshBuilder.CreateGround("cityRoadDeck", { width: 1200, height: 600, subdivisions: 2 }, scene);
    deck.position.set(0, SEAWALL_DECK_Y, -345);

    const deckMat = new StandardMaterial("cityDeckMat", scene);
    deckMat.diffuseColor = new Color3(0.06, 0.07, 0.09);
    deckMat.specularColor = new Color3(0.16, 0.20, 0.24);
    deckMat.roughness = 0.75;
    deck.material = deckMat;
    this.track(deck, deckMat);
  }

  private createRoadsAndSidewalks(scene: Scene): void {
    // 1. Sidewalk Pads (80m x 80m)
    const padBase = MeshBuilder.CreateBox("sidewalkPadBase", { width: 80, height: 0.24, depth: 80 }, scene);
    const padMat = new StandardMaterial("sidewalkPadMat", scene);
    padMat.diffuseColor = new Color3(0.14, 0.16, 0.20);
    padMat.specularColor = new Color3(0.06, 0.06, 0.08);
    padBase.material = padMat;
    this.track(padBase, padMat);

    const blockX = [-312, -208, -104, 104, 208, 312];
    const blockZ = [-104, -208, -312, -416];
    const padMatrices: number[] = [];
    const tempMat = new Matrix();
    const qIdentity = Quaternion.Identity();
    const vScale = new Vector3(1, 1, 1);

    blockX.forEach((x) => {
      blockZ.forEach((z) => {
        Matrix.ComposeToRef(vScale, qIdentity, new Vector3(x, SEAWALL_DECK_Y + 0.12, z), tempMat);
        for (let f = 0; f < 16; f++) padMatrices.push(tempMat.m[f]);
      });
    });
    padBase.thinInstanceSetBuffer("matrix", new Float32Array(padMatrices), 16);

    // 2. Yellow Double Centerlines (including central middle line at X = 0 between the two sub-roads)
    const stripeBase = MeshBuilder.CreateBox("roadYellowStripeBase", { width: 0.35, height: 0.04, depth: 10.0 }, scene);
    const yellowMat = new StandardMaterial("yellowStripeMat", scene);
    yellowMat.diffuseColor = new Color3(0.85, 0.65, 0.08);
    yellowMat.emissiveColor = new Color3(0.40, 0.30, 0.04);
    stripeBase.material = yellowMat;
    this.track(stripeBase, yellowMat);

    const yellowMatrices: number[] = [];
    // North-South centerlines: X = 0 (the middle line between the two sub-roads) and side avenues
    const nsCenterlines = [-260, -156, 0, 156, 260];
    nsCenterlines.forEach((x) => {
      const zStart = x === 0 ? -48 : -60;
      for (let z = zStart; z >= -450; z -= 14) {
        [-0.28, 0.28].forEach((xOff) => {
          Matrix.ComposeToRef(vScale, qIdentity, new Vector3(x + xOff, SEAWALL_DECK_Y + 0.03, z), tempMat);
          for (let f = 0; f < 16; f++) yellowMatrices.push(tempMat.m[f]);
        });
      }
    });

    const ewAvenues = [-54, -156, -260, -364];
    const qRot90 = Quaternion.RotationYawPitchRoll(Math.PI / 2, 0, 0);
    ewAvenues.forEach((z) => {
      for (let x = -360; x <= 360; x += 14) {
        [-0.28, 0.28].forEach((zOff) => {
          Matrix.ComposeToRef(vScale, qRot90, new Vector3(x, SEAWALL_DECK_Y + 0.03, z + zOff), tempMat);
          for (let f = 0; f < 16; f++) yellowMatrices.push(tempMat.m[f]);
        });
      }
    });

    stripeBase.thinInstanceSetBuffer("matrix", new Float32Array(yellowMatrices), 16);

    // 3. White Dashed Lane Dividers on the Sub-Roads (X = -52m and X = +52m)
    const whiteStripeBase = MeshBuilder.CreateBox("roadWhiteStripeBase", { width: 0.22, height: 0.04, depth: 4.5 }, scene);
    const whiteMat = new StandardMaterial("whiteStripeMat", scene);
    whiteMat.diffuseColor = new Color3(0.85, 0.85, 0.88);
    whiteMat.emissiveColor = new Color3(0.35, 0.35, 0.38);
    whiteStripeBase.material = whiteMat;
    this.track(whiteStripeBase, whiteMat);

    const whiteMatrices: number[] = [];
    [-52, 52].forEach((x) => {
      for (let z = -55; z >= -450; z -= 9) {
        Matrix.ComposeToRef(vScale, qIdentity, new Vector3(x, SEAWALL_DECK_Y + 0.03, z), tempMat);
        for (let f = 0; f < 16; f++) whiteMatrices.push(tempMat.m[f]);
      }
    });
    whiteStripeBase.thinInstanceSetBuffer("matrix", new Float32Array(whiteMatrices), 16);
  }

  private createDockContainers(scene: Scene): void {
    const baseMesh = MeshBuilder.CreateBox("containerBase", { width: 12.0, height: 2.6, depth: 2.4 }, scene);
    const containerMat = new StandardMaterial("containerMat", scene);
    containerMat.diffuseColor = new Color3(0.18, 0.32, 0.52);
    containerMat.specularColor = new Color3(0.15, 0.18, 0.22);
    baseMesh.material = containerMat;
    this.track(baseMesh, containerMat);

    const redMesh = MeshBuilder.CreateBox("containerRedBase", { width: 12.0, height: 2.6, depth: 2.4 }, scene);
    const redMat = new StandardMaterial("containerRedMat", scene);
    redMat.diffuseColor = new Color3(0.55, 0.18, 0.14);
    redMat.specularColor = new Color3(0.12, 0.12, 0.12);
    redMesh.material = redMat;
    this.track(redMesh, redMat);

    const blueMatrices: number[] = [];
    const redMatrices: number[] = [];
    const tempMat = new Matrix();
    const qIdentity = Quaternion.Identity();
    const vScale = new Vector3(1, 1, 1);

    const zBands = [-52, -58, -66];
    for (let x = -160; x <= 160; x += 15) {
      if (Math.abs(x) < 25) continue; // Keep central 50m stair slipway clear

      zBands.forEach((z, bIdx) => {
        const stackHeight = 2 + Math.floor(Math.sin(x * 0.1 + bIdx) * 1.5 + 1.5);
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

    const beaconPositions = [
      new Vector3(-240, SEAWALL_DECK_Y + 12, SEAWALL_Z),
      new Vector3(-90, SEAWALL_DECK_Y + 12, SEAWALL_Z),
      new Vector3(90, SEAWALL_DECK_Y + 12, SEAWALL_Z),
      new Vector3(240, SEAWALL_DECK_Y + 12, SEAWALL_Z),
    ];

    beaconPositions.forEach((pos, idx) => {
      const pole = MeshBuilder.CreateCylinder(`beaconMast_${idx}`, { diameter: 0.6, height: 12 }, scene);
      pole.position.set(pos.x, pos.y - 6, pos.z);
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

    if (this.waterMaterial) {
      this.waterMaterial.specularPower = 72 + Math.sin(this.time * 1.8) * 12;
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
    this.waterMaterial = null;
  }
}
