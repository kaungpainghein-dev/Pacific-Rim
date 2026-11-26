import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3, Color3, Matrix, Quaternion } from "@babylonjs/core/Maths/math";
import { SEAWALL_DECK_Y } from "./types";

interface ITrafficVehicle {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
  minBound: number;
  maxBound: number;
  isTaxi: boolean;
  yaw: number;
}

export class TrafficManager {
  private vehicles: ITrafficVehicle[] = [];
  private taxiMesh: Mesh;
  private sedanMesh: Mesh;
  private headlightMesh: Mesh;
  private taillightMesh: Mesh;
  private materials: StandardMaterial[] = [];

  private taxiMatrices: Float32Array;
  private sedanMatrices: Float32Array;
  private headlightMatrices: Float32Array;
  private taillightMatrices: Float32Array;

  private readonly tmpMat = new Matrix();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly unitScale = new Vector3(1, 1, 1);
  private uploadTimer = 0;

  constructor(scene: Scene) {
    // 1. Car body meshes (Length: 4.6m, Height: 1.4m, Width: 1.9m)
    this.taxiMesh = MeshBuilder.CreateBox(
      "carTaxiBase",
      { width: 1.9, height: 1.35, depth: 4.6 },
      scene
    );
    const taxiMat = new StandardMaterial("taxiMat", scene);
    taxiMat.diffuseColor = new Color3(0.72, 0.14, 0.10); // Hong Kong red taxi
    taxiMat.specularColor = new Color3(0.3, 0.3, 0.3);
    this.taxiMesh.material = taxiMat;
    this.materials.push(taxiMat);

    this.sedanMesh = MeshBuilder.CreateBox(
      "carSedanBase",
      { width: 1.9, height: 1.35, depth: 4.6 },
      scene
    );
    const sedanMat = new StandardMaterial("sedanMat", scene);
    sedanMat.diffuseColor = new Color3(0.14, 0.18, 0.24); // Dark executive sedan
    sedanMat.specularColor = new Color3(0.35, 0.35, 0.4);
    this.sedanMesh.material = sedanMat;
    this.materials.push(sedanMat);

    // 2. Headlights & Taillights
    this.headlightMesh = MeshBuilder.CreateBox(
      "carHeadlightBase",
      { width: 0.35, height: 0.22, depth: 0.15 },
      scene
    );
    const headlightMat = new StandardMaterial("headlightMat", scene);
    headlightMat.emissiveColor = new Color3(1.0, 0.95, 0.75);
    this.headlightMesh.material = headlightMat;
    this.materials.push(headlightMat);

    this.taillightMesh = MeshBuilder.CreateBox(
      "carTaillightBase",
      { width: 0.35, height: 0.18, depth: 0.15 },
      scene
    );
    const taillightMat = new StandardMaterial("taillightMat", scene);
    taillightMat.emissiveColor = new Color3(0.95, 0.05, 0.05);
    this.taillightMesh.material = taillightMat;
    this.materials.push(taillightMat);

    // 3. Initialize vehicles along avenues
    const nsAvenues = [-260, -156, -52, 52, 156, 260];
    nsAvenues.forEach((avenueX, aIdx) => {
      for (let i = 0; i < 4; i++) {
        const isNorth = i % 2 === 0;
        const laneX = avenueX + (isNorth ? 5.5 : -5.5);
        const z = -60 - (i * 90) - (aIdx * 15);
        this.vehicles.push({
          x: laneX,
          z,
          dirX: 0,
          dirZ: isNorth ? 1 : -1,
          speed: 16.0 + (i * 2.5),
          minBound: -440,
          maxBound: -52,
          isTaxi: (aIdx + i) % 2 === 0,
          yaw: isNorth ? 0 : Math.PI,
        });
      }
    });

    const ewAvenues = [-54, -156, -260, -364];
    ewAvenues.forEach((avenueZ, aIdx) => {
      for (let i = 0; i < 4; i++) {
        const isEast = i % 2 === 0;
        const laneZ = avenueZ + (isEast ? 5.5 : -5.5);
        const x = -300 + (i * 150) + (aIdx * 20);
        this.vehicles.push({
          x,
          z: laneZ,
          dirX: isEast ? 1 : -1,
          dirZ: 0,
          speed: 18.0 + (i * 2.0),
          minBound: -340,
          maxBound: 340,
          isTaxi: (aIdx + i) % 3 === 0,
          yaw: isEast ? Math.PI / 2 : -Math.PI / 2,
        });
      }
    });

    const taxiCount = this.vehicles.filter((v) => v.isTaxi).length;
    const sedanCount = this.vehicles.length - taxiCount;
    this.taxiMatrices = new Float32Array(taxiCount * 16);
    this.sedanMatrices = new Float32Array(sedanCount * 16);
    this.headlightMatrices = new Float32Array(this.vehicles.length * 2 * 16);
    this.taillightMatrices = new Float32Array(this.vehicles.length * 2 * 16);

    this.updateBuffers();
  }

  public update(deltaTime: number): void {
    for (const v of this.vehicles) {
      v.x += v.dirX * v.speed * deltaTime;
      v.z += v.dirZ * v.speed * deltaTime;

      if (v.dirZ > 0 && v.z > v.maxBound) v.z = v.minBound;
      if (v.dirZ < 0 && v.z < v.minBound) v.z = v.maxBound;
      if (v.dirX > 0 && v.x > v.maxBound) v.x = v.minBound;
      if (v.dirX < 0 && v.x < v.minBound) v.x = v.maxBound;
    }

    this.uploadTimer += deltaTime;
    if (this.uploadTimer >= 1 / 30) {
      this.uploadTimer = 0;
      this.updateBuffers();
    }
  }

  private updateBuffers(): void {
    let taxiIdx = 0;
    let sedanIdx = 0;
    let lightIdx = 0;

    const carY = SEAWALL_DECK_Y + 0.68;

    for (const v of this.vehicles) {
      Quaternion.RotationYawPitchRollToRef(v.yaw, 0, 0, this.tmpQuat);

      this.tmpPos.set(v.x, carY, v.z);
      Matrix.ComposeToRef(this.unitScale, this.tmpQuat, this.tmpPos, this.tmpMat);
      const targetArray = v.isTaxi ? this.taxiMatrices : this.sedanMatrices;
      const offset = (v.isTaxi ? taxiIdx++ : sedanIdx++) * 16;
      for (let f = 0; f < 16; f++) targetArray[offset + f] = this.tmpMat.m[f];

      const forwardX = Math.sin(v.yaw);
      const forwardZ = Math.cos(v.yaw);
      const rightX = Math.cos(v.yaw);
      const rightZ = -Math.sin(v.yaw);

      // 2 Headlights
      [-0.65, 0.65].forEach((side) => {
        this.tmpPos.set(v.x + forwardX * 2.3 + rightX * side, carY - 0.1, v.z + forwardZ * 2.3 + rightZ * side);
        Matrix.ComposeToRef(this.unitScale, this.tmpQuat, this.tmpPos, this.tmpMat);
        const lOff = lightIdx * 16;
        for (let f = 0; f < 16; f++) this.headlightMatrices[lOff + f] = this.tmpMat.m[f];
      });

      // 2 Taillights
      [-0.65, 0.65].forEach((side) => {
        this.tmpPos.set(v.x - forwardX * 2.3 + rightX * side, carY - 0.05, v.z - forwardZ * 2.3 - rightZ * side);
        Matrix.ComposeToRef(this.unitScale, this.tmpQuat, this.tmpPos, this.tmpMat);
        const lOff = lightIdx * 16;
        for (let f = 0; f < 16; f++) this.taillightMatrices[lOff + f] = this.tmpMat.m[f];
      });

      lightIdx += 2;
    }

    this.taxiMesh.thinInstanceSetBuffer("matrix", this.taxiMatrices, 16);
    this.sedanMesh.thinInstanceSetBuffer("matrix", this.sedanMatrices, 16);
    this.headlightMesh.thinInstanceSetBuffer("matrix", this.headlightMatrices, 16);
    this.taillightMesh.thinInstanceSetBuffer("matrix", this.taillightMatrices, 16);
  }

  public dispose(): void {
    this.taxiMesh.dispose();
    this.sedanMesh.dispose();
    this.headlightMesh.dispose();
    this.taillightMesh.dispose();
    this.materials.forEach((m) => m.dispose());
    this.materials = [];
    this.vehicles = [];
  }
}
