import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3, Color3, Matrix, Quaternion } from "@babylonjs/core/Maths/math";
import { SEAWALL_DECK_Y } from "./types";
import type { ICityLayout } from "./cityLayout";

interface ITrafficVehicle {
  x: number;
  z: number;
  isTaxi: boolean;
  yaw: number;
}

export class TrafficManager {
  private vehicles: ITrafficVehicle[] = [];
  private taxiMesh: Mesh;
  private sedanMesh: Mesh;
  private cabinMesh: Mesh;
  private headlightMesh: Mesh;
  private taillightMesh: Mesh;
  private materials: StandardMaterial[] = [];

  private taxiMatrices: Float32Array;
  private sedanMatrices: Float32Array;
  private cabinMatrices: Float32Array;
  private headlightMatrices: Float32Array;
  private taillightMatrices: Float32Array;

  private readonly tmpMat = new Matrix();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly unitScale = new Vector3(1, 1, 1);

  constructor(scene: Scene, layout: ICityLayout) {
    // 1. Two-tier car silhouette (lower chassis + dark glass upper cabin)
    this.taxiMesh = MeshBuilder.CreateBox(
      "carTaxiBase",
      { width: 1.9, height: 0.90, depth: 4.6 },
      scene
    );
    this.taxiMesh.isPickable = false;
    const taxiMat = new StandardMaterial("taxiMat", scene);
    taxiMat.diffuseColor = new Color3(0.58, 0.12, 0.09); // Muted Hong Kong red taxi
    taxiMat.specularColor = new Color3(0.32, 0.32, 0.34);
    this.taxiMesh.material = taxiMat;
    this.materials.push(taxiMat);

    this.sedanMesh = MeshBuilder.CreateBox(
      "carSedanBase",
      { width: 1.9, height: 0.90, depth: 4.6 },
      scene
    );
    this.sedanMesh.isPickable = false;
    const sedanMat = new StandardMaterial("sedanMat", scene);
    sedanMat.diffuseColor = new Color3(0.14, 0.18, 0.24); // Dark executive sedan
    sedanMat.specularColor = new Color3(0.35, 0.38, 0.44);
    this.sedanMesh.material = sedanMat;
    this.materials.push(sedanMat);

    this.cabinMesh = MeshBuilder.CreateBox(
      "carCabinBase",
      { width: 1.56, height: 0.58, depth: 2.25 },
      scene
    );
    this.cabinMesh.isPickable = false;
    const cabinMat = new StandardMaterial("carCabinMat", scene);
    cabinMat.diffuseColor = new Color3(0.06, 0.08, 0.12);
    cabinMat.specularColor = new Color3(0.48, 0.58, 0.72);
    cabinMat.specularPower = 64;
    this.cabinMesh.material = cabinMat;
    this.materials.push(cabinMat);

    // 2. Headlights & Taillights
    this.headlightMesh = MeshBuilder.CreateBox(
      "carHeadlightBase",
      { width: 0.35, height: 0.22, depth: 0.15 },
      scene
    );
    this.headlightMesh.isPickable = false;
    const headlightMat = new StandardMaterial("headlightMat", scene);
    headlightMat.emissiveColor = new Color3(1.0, 0.95, 0.75);
    this.headlightMesh.material = headlightMat;
    this.materials.push(headlightMat);

    this.taillightMesh = MeshBuilder.CreateBox(
      "carTaillightBase",
      { width: 0.35, height: 0.18, depth: 0.15 },
      scene
    );
    this.taillightMesh.isPickable = false;
    const taillightMat = new StandardMaterial("taillightMat", scene);
    taillightMat.emissiveColor = new Color3(0.95, 0.05, 0.05);
    this.taillightMesh.material = taillightMat;
    this.materials.push(taillightMat);

    // 3. Place parked vehicles strictly inside valid `1` (road) cells from the grid
    for (let r = 0; r < layout.rows; r++) {
      for (let c = 0; c < layout.cols; c++) {
        if (layout.grid[r][c] !== 1) continue;
        if ((r + c) % 2 !== 0) continue;

        const roadN = r + 1 < layout.rows && layout.grid[r + 1][c] === 1;
        const roadS = r - 1 >= 0 && layout.grid[r - 1][c] === 1;
        const roadW = c - 1 >= 0 && layout.grid[r][c - 1] === 1;
        const roadE = c + 1 < layout.cols && layout.grid[r][c + 1] === 1;

        const cx = layout.originX + c * layout.cellSize;
        const cz = layout.originZ - r * layout.cellSize;
        const isNs = (roadN || roadS) && !(roadW && roadE);
        const isEw = (roadW || roadE) && !(roadN && roadS);
        if (!isNs && !isEw) continue;

        const side = (r + c) % 4 === 0 ? 1 : -1;
        if (isNs) {
          this.vehicles.push({
            x: cx + side * 10.0,
            z: cz + ((r % 3) - 1) * 12,
            isTaxi: (r + c) % 3 === 0,
            yaw: side > 0 ? 0 : Math.PI,
          });
        } else {
          this.vehicles.push({
            x: cx + ((c % 3) - 1) * 12,
            z: cz + side * 10.0,
            isTaxi: (r + c) % 3 === 0,
            yaw: side > 0 ? Math.PI / 2 : -Math.PI / 2,
          });
        }
      }
    }

    const taxiCount = this.vehicles.filter((v) => v.isTaxi).length;
    const sedanCount = this.vehicles.length - taxiCount;
    this.taxiMatrices = new Float32Array(Math.max(1, taxiCount) * 16);
    this.sedanMatrices = new Float32Array(Math.max(1, sedanCount) * 16);
    this.cabinMatrices = new Float32Array(Math.max(1, this.vehicles.length) * 16);
    this.headlightMatrices = new Float32Array(Math.max(1, this.vehicles.length * 2) * 16);
    this.taillightMatrices = new Float32Array(Math.max(1, this.vehicles.length * 2) * 16);

    if (this.vehicles.length > 0) {
      this.uploadStaticParkedBuffers(taxiCount > 0, sedanCount > 0);
    } else {
      this.taxiMesh.setEnabled(false);
      this.sedanMesh.setEnabled(false);
      this.cabinMesh.setEnabled(false);
      this.headlightMesh.setEnabled(false);
      this.taillightMesh.setEnabled(false);
    }
    this.taxiMesh.freezeWorldMatrix();
    this.sedanMesh.freezeWorldMatrix();
    this.cabinMesh.freezeWorldMatrix();
    this.headlightMesh.freezeWorldMatrix();
    this.taillightMesh.freezeWorldMatrix();
    for (const mat of this.materials) {
      if ("maxSimultaneousLights" in mat) (mat as StandardMaterial).maxSimultaneousLights = 3;
      mat.freeze();
    }
  }

  public update(_deltaTime: number): void {
    // Parked vehicles stay static so thin-instance matrices never re-upload per frame
  }

  private uploadStaticParkedBuffers(hasTaxis: boolean, hasSedans: boolean): void {
    let taxiIdx = 0;
    let sedanIdx = 0;
    let cabinIdx = 0;
    let lightIdx = 0;

    const carY = SEAWALL_DECK_Y + 0.45;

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

      this.tmpPos.set(v.x - forwardX * 0.18, carY + 0.72, v.z - forwardZ * 0.18);
      Matrix.ComposeToRef(this.unitScale, this.tmpQuat, this.tmpPos, this.tmpMat);
      const cOff = (cabinIdx++) * 16;
      for (let f = 0; f < 16; f++) this.cabinMatrices[cOff + f] = this.tmpMat.m[f];

      for (const side of [-0.65, 0.65]) {
        const lOff = lightIdx * 16;
        this.tmpPos.set(v.x + forwardX * 2.3 + rightX * side, carY, v.z + forwardZ * 2.3 + rightZ * side);
        Matrix.ComposeToRef(this.unitScale, this.tmpQuat, this.tmpPos, this.tmpMat);
        for (let f = 0; f < 16; f++) this.headlightMatrices[lOff + f] = this.tmpMat.m[f];

        this.tmpPos.set(v.x - forwardX * 2.3 + rightX * side, carY + 0.05, v.z - forwardZ * 2.3 + rightZ * side);
        Matrix.ComposeToRef(this.unitScale, this.tmpQuat, this.tmpPos, this.tmpMat);
        for (let f = 0; f < 16; f++) this.taillightMatrices[lOff + f] = this.tmpMat.m[f];

        lightIdx++;
      }
    }

    if (hasTaxis) this.taxiMesh.thinInstanceSetBuffer("matrix", this.taxiMatrices, 16, true);
    else this.taxiMesh.setEnabled(false);

    if (hasSedans) this.sedanMesh.thinInstanceSetBuffer("matrix", this.sedanMatrices, 16, true);
    else this.sedanMesh.setEnabled(false);

    this.cabinMesh.thinInstanceSetBuffer("matrix", this.cabinMatrices, 16, true);
    this.headlightMesh.thinInstanceSetBuffer("matrix", this.headlightMatrices, 16, true);
    this.taillightMesh.thinInstanceSetBuffer("matrix", this.taillightMatrices, 16, true);
  }

  public dispose(): void {
    this.taxiMesh.dispose();
    this.sedanMesh.dispose();
    this.cabinMesh.dispose();
    this.headlightMesh.dispose();
    this.taillightMesh.dispose();
    this.materials.forEach((m) => m.dispose());
    this.materials = [];
    this.vehicles = [];
  }
}
