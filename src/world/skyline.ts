import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector3, Vector4, Color3, Matrix, Quaternion } from "@babylonjs/core/Maths/math";
import { SEAWALL_DECK_Y } from "./types";
import {
  rayHitsBuilding3D,
  type BuildingArchetype,
  type IBuildingData,
  type ICityLayout,
} from "./cityLayout";

interface IDustPuff {
  mesh: Mesh;
  startX: number;
  startY: number;
  startZ: number;
  vx: number;
  vy: number;
  vz: number;
  startScale: number;
  endScale: number;
  maxAlpha: number;
  delay: number;
}

interface IDebrisChunk {
  mesh: Mesh;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  rz: number;
}

interface ICollapseEffect {
  active: boolean;
  building: IBuildingData | null;
  proxyMesh: Mesh;
  puffs: IDustPuff[];
  chunks: IDebrisChunk[];
  elapsed: number;
  duration: number;
  tiltX: number;
  tiltZ: number;
}

const COLLAPSE_POOL_SIZE = 4;
const PUFFS_PER_COLLAPSE = 20;
const CHUNKS_PER_COLLAPSE = 12;

export class SkylineManager {
  private readonly layout: ICityLayout;
  private lowRise: Mesh;
  private midRise: Mesh;
  private highRise: Mesh;
  private rooftopMesh: Mesh;
  private rubbleMesh: Mesh;
  private material: StandardMaterial;
  private rooftopMaterial: StandardMaterial;
  private rubbleMaterial: StandardMaterial;
  private dustMaterial: StandardMaterial;
  private chunkMaterial: StandardMaterial;
  private dustTexture: DynamicTexture;
  private windowTexture: DynamicTexture;
  private windowEmissiveTexture: DynamicTexture;

  private buffers: Record<BuildingArchetype, Float32Array>;
  private rooftopBuffer: Float32Array;
  private rubbleBuffer: Float32Array;
  private readonly collapsePool: ICollapseEffect[] = [];
  private nextPoolIdx: number = 0;

  private readonly tmpMat = new Matrix();
  private readonly tmpScale = new Vector3();
  private readonly tmpPos = new Vector3();
  private readonly qIdentity = Quaternion.Identity();

  constructor(scene: Scene, layout: ICityLayout) {
    this.layout = layout;
    const textures = this.createWindowTextures(scene);
    this.windowTexture = textures.diffuse;
    this.windowEmissiveTexture = textures.emissive;

    this.material = new StandardMaterial("skylineTowerMat", scene);
    this.material.diffuseTexture = this.windowTexture;
    this.material.emissiveTexture = this.windowEmissiveTexture;
    this.material.specularColor = new Color3(0.42, 0.55, 0.72);
    this.material.specularPower = 52;

    this.lowRise = this.createTowerMesh("tower_lowRise", 38, 76, scene);
    this.midRise = this.createTowerMesh("tower_midRise", 42, 98, scene);
    this.highRise = this.createTowerMesh("tower_highRise", 44, 148, scene);

    this.rooftopMaterial = new StandardMaterial("skylineRoofUnitMat", scene);
    this.rooftopMaterial.diffuseColor = new Color3(0.12, 0.14, 0.18);
    this.rooftopMaterial.specularColor = new Color3(0.18, 0.22, 0.28);
    this.rooftopMesh = MeshBuilder.CreateBox("tower_rooftopUnit", { width: 16, height: 5.5, depth: 16 }, scene);
    this.rooftopMesh.material = this.rooftopMaterial;
    this.rooftopMesh.isPickable = false;

    // Pooled crushed-rubble slab revealed once a building collapses
    this.rubbleMaterial = new StandardMaterial("skylineRubbleMat", scene);
    this.rubbleMaterial.diffuseColor = new Color3(0.10, 0.11, 0.13);
    this.rubbleMaterial.specularColor = new Color3(0.08, 0.10, 0.12);
    this.rubbleMaterial.emissiveColor = new Color3(0.04, 0.015, 0.005);

    this.rubbleMesh = MeshBuilder.CreateBox("tower_rubble", { width: 38, height: 2.2, depth: 38 }, scene);
    this.rubbleMesh.material = this.rubbleMaterial;
    this.rubbleMesh.isPickable = false;

    this.dustTexture = this.createDustPuffTexture(scene);
    this.dustMaterial = new StandardMaterial("collapseDustMat", scene);
    this.dustMaterial.diffuseTexture = this.dustTexture;
    this.dustMaterial.opacityTexture = this.dustTexture;
    this.dustMaterial.emissiveColor = new Color3(0.06, 0.065, 0.075);
    this.dustMaterial.specularColor = Color3.Black();
    this.dustMaterial.backFaceCulling = false;
    this.dustMaterial.alphaMode = Constants.ALPHA_COMBINE;

    this.chunkMaterial = new StandardMaterial("collapseChunkMat", scene);
    this.chunkMaterial.diffuseColor = new Color3(0.16, 0.17, 0.20);
    this.chunkMaterial.specularColor = new Color3(0.10, 0.10, 0.12);

    for (let i = 0; i < COLLAPSE_POOL_SIZE; i++) {
      const proxy = this.createTowerMesh(`collapseProxy_${i}`, 1, 1, scene, 4.5);
      proxy.isPickable = false;
      proxy.setEnabled(false);

      const puffs: IDustPuff[] = [];
      for (let p = 0; p < PUFFS_PER_COLLAPSE; p++) {
        const puffMesh = MeshBuilder.CreatePlane(`collapsePuff_${i}_${p}`, { size: 1.0 }, scene);
        puffMesh.material = this.dustMaterial;
        puffMesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
        puffMesh.isPickable = false;
        puffMesh.setEnabled(false);
        puffs.push({
          mesh: puffMesh,
          startX: 0,
          startY: 0,
          startZ: 0,
          vx: 0,
          vy: 0,
          vz: 0,
          startScale: 10,
          endScale: 34,
          maxAlpha: 0.85,
          delay: 0,
        });
      }

      const chunks: IDebrisChunk[] = [];
      for (let c = 0; c < CHUNKS_PER_COLLAPSE; c++) {
        const chunkMesh = MeshBuilder.CreateBox(
          `collapseChunk_${i}_${c}`,
          { width: 3.2, height: 2.2, depth: 3.8 },
          scene
        );
        chunkMesh.material = this.chunkMaterial;
        chunkMesh.isPickable = false;
        chunkMesh.setEnabled(false);
        chunks.push({ mesh: chunkMesh, vx: 0, vy: 0, vz: 0, rx: 0, rz: 0 });
      }

      this.collapsePool.push({
        active: false,
        building: null,
        proxyMesh: proxy,
        puffs,
        chunks,
        elapsed: 0,
        duration: 2.4,
        tiltX: 0,
        tiltZ: 0,
      });
    }

    const counts: Record<BuildingArchetype, number> = { low: 0, mid: 0, high: 0 };
    for (const b of this.layout.buildings) {
      counts[b.archetype]++;
    }

    this.buffers = {
      low: new Float32Array(Math.max(1, counts.low) * 16),
      mid: new Float32Array(Math.max(1, counts.mid) * 16),
      high: new Float32Array(Math.max(1, counts.high) * 16),
    };
    this.rooftopBuffer = new Float32Array(Math.max(1, this.layout.buildings.length) * 16);
    this.rubbleBuffer = new Float32Array(Math.max(1, this.layout.buildings.length) * 16);

    this.buildInstances();
    this.lowRise.freezeWorldMatrix();
    this.midRise.freezeWorldMatrix();
    this.highRise.freezeWorldMatrix();
    this.rooftopMesh.freezeWorldMatrix();
    this.rubbleMesh.freezeWorldMatrix();
    this.material.maxSimultaneousLights = 3;
    this.rooftopMaterial.maxSimultaneousLights = 3;
    this.rubbleMaterial.maxSimultaneousLights = 3;
    this.material.freeze();
    this.rooftopMaterial.freeze();
    this.rubbleMaterial.freeze();
  }

  private createTowerMesh(
    name: string,
    width: number,
    height: number,
    scene: Scene,
    vRepeatOverride?: number
  ): Mesh {
    const uRepeat = 2;
    // Quantize vertical repeat to 1/8th tiles (8x8 window grid) so top/bottom floors never clip mid-pane
    const vRepeat = vRepeatOverride ?? Math.round((height / width) * uRepeat * 8) / 8;
    const roofUV = new Vector4(0, 0, 0.01, 0.01);
    const mesh = MeshBuilder.CreateBox(
      name,
      {
        width,
        height,
        depth: width,
        updatable: true,
        faceUV: [
          new Vector4(0, 0, uRepeat, vRepeat),
          new Vector4(0, 0, uRepeat, vRepeat),
          new Vector4(0, 0, vRepeat, uRepeat), // Pre-swapped for +X/-X Babylon rotated UV axes
          new Vector4(0, 0, vRepeat, uRepeat),
          roofUV,
          roofUV,
        ],
      },
      scene
    );
    // Babylon CreateBox swaps U/V on faces 2 (+X) and 3 (-X); flip them back so windows stay square on all 4 sides
    const uv = mesh.getVerticesData("uv");
    if (uv) {
      for (let vi = 8; vi < 16; vi++) {
        const uIdx = vi * 2;
        const prevU = uv[uIdx];
        uv[uIdx] = uv[uIdx + 1];
        uv[uIdx + 1] = prevU;
      }
      mesh.updateVerticesData("uv", uv);
    }
    mesh.material = this.material;
    return mesh;
  }

  private buildInstances(): void {
    const idxMap: Record<BuildingArchetype, number> = { low: 0, mid: 0, high: 0 };
    const unitScale = new Vector3(1, 1, 1);
    const zeroScale = new Vector3(0, 0, 0);

    for (let i = 0; i < this.layout.buildings.length; i++) {
      const b = this.layout.buildings[i];
      const slot = idxMap[b.archetype]++;
      b.instanceIndex = slot;

      this.tmpPos.set(b.cx, SEAWALL_DECK_Y + b.height * 0.5, b.cz);
      Matrix.ComposeToRef(unitScale, this.qIdentity, this.tmpPos, this.tmpMat);
      const buf = this.buffers[b.archetype];
      const off = slot * 16;
      for (let f = 0; f < 16; f++) buf[off + f] = this.tmpMat.m[f];

      // Rooftop mechanical unit above each intact tower
      this.tmpPos.set(b.cx + ((b.id % 3) - 1) * 3.0, SEAWALL_DECK_Y + b.height + 2.75, b.cz);
      Matrix.ComposeToRef(unitScale, this.qIdentity, this.tmpPos, this.tmpMat);
      const rOff = b.id * 16;
      for (let f = 0; f < 16; f++) this.rooftopBuffer[rOff + f] = this.tmpMat.m[f];

      // Rubble slab starts hidden (zero scale) until collapse completes
      this.tmpPos.set(b.cx, SEAWALL_DECK_Y + 0.6, b.cz);
      Matrix.ComposeToRef(zeroScale, this.qIdentity, this.tmpPos, this.tmpMat);
      for (let f = 0; f < 16; f++) this.rubbleBuffer[rOff + f] = this.tmpMat.m[f];
    }

    const meshMap = this.getArchetypeMeshMap();
    (["low", "mid", "high"] as const).forEach((arch) => {
      const mesh = meshMap[arch];
      if (idxMap[arch] > 0) {
        mesh.thinInstanceSetBuffer("matrix", this.buffers[arch], 16, false);
        mesh.thinInstanceEnablePicking = true;
      } else {
        mesh.setEnabled(false);
      }
    });

    if (this.layout.buildings.length > 0) {
      this.rooftopMesh.thinInstanceSetBuffer("matrix", this.rooftopBuffer, 16, false);
      this.rubbleMesh.thinInstanceSetBuffer("matrix", this.rubbleBuffer, 16, false);
    } else {
      this.rooftopMesh.setEnabled(false);
      this.rubbleMesh.setEnabled(false);
    }
  }

  private getArchetypeMeshMap(): Record<BuildingArchetype, Mesh> {
    return {
      low: this.lowRise,
      mid: this.midRise,
      high: this.highRise,
    };
  }

  public getBuildingMeshes(): Mesh[] {
    return [this.lowRise, this.midRise, this.highRise];
  }

  /**
   * Applies area impact damage (melee shockwave / slam) to buildings overlapping radius around (x, z).
   * Returns count of buildings destroyed by this hit.
   */
  public damageInRadius(x: number, z: number, radius: number, damage: number): number {
    let destroyedCount = 0;
    const touchedArchetypes = new Set<BuildingArchetype>();

    for (const b of this.layout.buildings) {
      if (b.destroyed) continue;
      const closestX = Math.max(b.cx - b.halfW, Math.min(x, b.cx + b.halfW));
      const closestZ = Math.max(b.cz - b.halfD, Math.min(z, b.cz + b.halfD));
      const dx = x - closestX;
      const dz = z - closestZ;
      if (dx * dx + dz * dz <= radius * radius) {
        b.hp -= damage;
        if (b.hp <= 0) {
          this.collapseBuilding(b, touchedArchetypes);
          destroyedCount++;
        }
      }
    }

    this.flushArchetypeBuffers(touchedArchetypes);
    return destroyedCount;
  }

  /**
   * Returns the distance to the nearest intact building intersected along the ray, or null if clear.
   */
  public findNearestBuildingAlongRay(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    beamRadius: number
  ): number | null {
    let bestDist = Infinity;
    for (const b of this.layout.buildings) {
      if (b.destroyed) continue;
      const hitDist = rayHitsBuilding3D(b, ox, oy, oz, dx, dy, dz, maxDist, beamRadius);
      if (hitDist !== null && hitDist < bestDist) {
        bestDist = hitDist;
      }
    }
    return Number.isFinite(bestDist) ? bestDist : null;
  }

  /**
   * Finds only the single nearest intact building along the beam ray and damages it (no penetration).
   */
  public damageAlongRay(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    beamRadius: number,
    damage: number
  ): { hitDist: number | null; collapsed: boolean } {
    let bestBuilding: IBuildingData | null = null;
    let bestDist = Infinity;

    for (const b of this.layout.buildings) {
      if (b.destroyed) continue;
      const hitDist = rayHitsBuilding3D(b, ox, oy, oz, dx, dy, dz, maxDist, beamRadius);
      if (hitDist !== null && hitDist < bestDist) {
        bestDist = hitDist;
        bestBuilding = b;
      }
    }

    if (!bestBuilding) return { hitDist: null, collapsed: false };

    bestBuilding.hp -= damage;
    let collapsed = false;
    if (bestBuilding.hp <= 0) {
      const touched = new Set<BuildingArchetype>();
      this.collapseBuilding(bestBuilding, touched);
      this.flushArchetypeBuffers(touched);
      collapsed = true;
    }

    return { hitDist: bestDist, collapsed };
  }

  /**
   * Swept 3D segment check for a projectile against intact buildings, returning nearest building + normalized hitT.
   */
  public findBuildingSegmentHit(
    prevPos: { x: number; y: number; z: number },
    currPos: { x: number; y: number; z: number },
    radius: number
  ): { building: IBuildingData; hitT: number } | null {
    const dx = currPos.x - prevPos.x;
    const dy = currPos.y - prevPos.y;
    const dz = currPos.z - prevPos.z;
    const segLen = Math.hypot(dx, dy, dz);
    if (segLen < 1e-5) {
      for (const b of this.layout.buildings) {
        if (b.destroyed) continue;
        if (
          currPos.x >= b.cx - b.halfW - radius &&
          currPos.x <= b.cx + b.halfW + radius &&
          currPos.z >= b.cz - b.halfD - radius &&
          currPos.z <= b.cz + b.halfD + radius &&
          currPos.y >= b.baseY &&
          currPos.y <= b.baseY + b.height + radius
        ) {
          return { building: b, hitT: 0 };
        }
      }
      return null;
    }

    const ux = dx / segLen;
    const uy = dy / segLen;
    const uz = dz / segLen;
    let bestB: IBuildingData | null = null;
    let bestDist = Infinity;

    for (const b of this.layout.buildings) {
      if (b.destroyed) continue;
      const dist = rayHitsBuilding3D(b, prevPos.x, prevPos.y, prevPos.z, ux, uy, uz, segLen, radius);
      if (dist !== null && dist < bestDist) {
        bestDist = dist;
        bestB = b;
      }
    }
    return bestB ? { building: bestB, hitT: bestDist / segLen } : null;
  }

  /**
   * Applies damage to a single building and collapses it if HP hits zero.
   */
  public damageBuilding(b: IBuildingData, damage: number): boolean {
    if (b.destroyed) return false;
    b.hp -= damage;
    if (b.hp <= 0) {
      const touched = new Set<BuildingArchetype>();
      this.collapseBuilding(b, touched);
      this.flushArchetypeBuffers(touched);
      return true;
    }
    return false;
  }

  /**
   * Checks a projectile position against intact buildings and damages/collapses on impact.
   */
  public hitTestMissile(x: number, y: number, z: number, radius: number, damage: number): boolean {
    const hit = this.findBuildingSegmentHit({ x, y, z }, { x, y, z }, radius);
    if (!hit) return false;
    this.damageBuilding(hit.building, damage);
    return true;
  }

  private collapseBuilding(b: IBuildingData, touchedArchetypes: Set<BuildingArchetype>): void {
    b.destroyed = true;
    b.hp = 0;

    // Zero out scale in the static thinInstance buffer so intact tower vanishes immediately
    const buf = this.buffers[b.archetype];
    const off = b.instanceIndex * 16;
    this.tmpPos.set(b.cx, SEAWALL_DECK_Y - 500, b.cz);
    this.tmpScale.set(0, 0, 0);
    Matrix.ComposeToRef(this.tmpScale, this.qIdentity, this.tmpPos, this.tmpMat);
    for (let f = 0; f < 16; f++) buf[off + f] = this.tmpMat.m[f];
    const rOff = b.id * 16;
    for (let f = 0; f < 16; f++) this.rooftopBuffer[rOff + f] = this.tmpMat.m[f];
    if (this.layout.buildings.length > 0) {
      this.rooftopMesh.thinInstanceBufferUpdated("matrix");
    }
    touchedArchetypes.add(b.archetype);

    // Activate pooled collapsing tower + dust ring
    const fx = this.collapsePool[this.nextPoolIdx];
    this.nextPoolIdx = (this.nextPoolIdx + 1) % this.collapsePool.length;
    if (fx.active && fx.building) {
      this.revealRubble(fx.building);
    }

    fx.active = true;
    fx.building = b;
    fx.elapsed = 0;
    fx.tiltX = (b.id % 2 === 0 ? 1 : -1) * 0.16;
    fx.tiltZ = (b.id % 3 === 0 ? 1 : -1) * 0.14;

    fx.proxyMesh.scaling.set(b.width, b.height, b.depth);
    fx.proxyMesh.position.set(b.cx, SEAWALL_DECK_Y + b.height * 0.5, b.cz);
    fx.proxyMesh.rotation.set(0, 0, 0);
    fx.proxyMesh.setEnabled(true);

    // Tight demolition smoke constrained within half the building footprint & height, climbing vertically
    fx.puffs.forEach((p, idx) => {
      const angle = (idx / fx.puffs.length) * Math.PI * 2 + (idx % 3) * 0.45;
      const isBase = idx < 8;
      const spreadR = isBase ? b.halfW * 0.52 : b.halfW * 0.28;
      p.startX = b.cx + Math.cos(angle) * spreadR;
      p.startZ = b.cz + Math.sin(angle) * spreadR;
      p.startY = SEAWALL_DECK_Y + (isBase ? 4 + (idx % 3) * 3 : 8 + ((idx - 8) / 11) * (b.height * 0.42));
      const outSpeed = isBase ? 7 + (idx % 3) * 3 : 2 + (idx % 3) * 2;
      p.vx = Math.cos(angle) * outSpeed;
      p.vz = Math.sin(angle) * outSpeed;
      p.vy = isBase ? 12 + (idx % 3) * 4 : 22 + (idx % 4) * 5;
      p.startScale = isBase ? 11 : 9;
      p.endScale = isBase ? 22 + (idx % 3) * 3 : 17 + (idx % 3) * 3;
      p.maxAlpha = isBase ? 0.88 : 0.78;
      p.delay = isBase ? (idx % 3) * 0.07 : 0.06 + (idx - 8) * 0.055;
      p.mesh.position.set(p.startX, p.startY, p.startZ);
      p.mesh.scaling.set(p.startScale, p.startScale, p.startScale);
      p.mesh.visibility = 0;
      p.mesh.setEnabled(true);
    });

    fx.chunks.forEach((c, idx) => {
      const angle = (idx / fx.chunks.length) * Math.PI * 2 + 0.25;
      const rOff = b.halfW * 0.55;
      c.mesh.position.set(b.cx + Math.cos(angle) * rOff, SEAWALL_DECK_Y + 8 + (idx % 4) * 9, b.cz + Math.sin(angle) * rOff);
      c.mesh.rotation.set(idx * 0.6, idx * 0.9, idx * 0.4);
      const scale = 0.8 + (idx % 3) * 0.55;
      c.mesh.scaling.set(scale, scale, scale);
      const speed = 18 + (idx % 4) * 7;
      c.vx = Math.cos(angle) * speed;
      c.vz = Math.sin(angle) * speed;
      c.vy = 20 + (idx % 5) * 6;
      c.rx = (idx % 2 === 0 ? 1 : -1) * 4.5;
      c.rz = (idx % 3 === 0 ? 1 : -1) * 3.8;
      c.mesh.setEnabled(true);
    });
  }

  private revealRubble(b: IBuildingData): void {
    this.tmpScale.set(1, 1, 1);
    this.tmpPos.set(b.cx, SEAWALL_DECK_Y + 0.9, b.cz);
    Matrix.ComposeToRef(this.tmpScale, this.qIdentity, this.tmpPos, this.tmpMat);
    const rOff = b.id * 16;
    for (let f = 0; f < 16; f++) this.rubbleBuffer[rOff + f] = this.tmpMat.m[f];
    if (this.layout.buildings.length > 0) {
      this.rubbleMesh.thinInstanceBufferUpdated("matrix");
    }
  }

  private flushArchetypeBuffers(touched: Set<BuildingArchetype>): void {
    if (touched.size === 0) return;
    const meshMap = this.getArchetypeMeshMap();
    for (const arch of touched) {
      const mesh = meshMap[arch];
      mesh.thinInstanceBufferUpdated("matrix");
    }
  }

  public update(deltaTime: number): void {
    for (const fx of this.collapsePool) {
      if (!fx.active || !fx.building) continue;
      fx.elapsed += deltaTime;
      const t = Math.min(1, fx.elapsed / fx.duration);
      const b = fx.building;

      const dropT = Math.min(1, fx.elapsed / 1.35);
      const dropEase = dropT * dropT;
      if (dropT < 1) {
        fx.proxyMesh.position.y = SEAWALL_DECK_Y + b.height * 0.5 - dropEase * (b.height + 6.0);
        fx.proxyMesh.rotation.set(fx.tiltX * dropT, 0, fx.tiltZ * dropT);
      } else if (fx.proxyMesh.isEnabled()) {
        fx.proxyMesh.setEnabled(false);
        this.revealRubble(b);
      }

      for (const p of fx.puffs) {
        const age = fx.elapsed - p.delay;
        if (age <= 0) continue;
        const pDur = Math.max(0.5, fx.duration - p.delay);
        const pt = Math.min(1, age / pDur);
        const drag = 1 - pt * 0.45;
        p.mesh.position.set(
          p.startX + p.vx * age * drag,
          p.startY + p.vy * age * (1 - pt * 0.35),
          p.startZ + p.vz * age * drag
        );
        const s = p.startScale + (p.endScale - p.startScale) * Math.sqrt(pt);
        p.mesh.scaling.set(s, s, s);
        const fadeIn = Math.min(1, age / 0.14);
        p.mesh.visibility = p.maxAlpha * fadeIn * (1 - pt * pt);
      }

      for (const c of fx.chunks) {
        if (c.mesh.position.y > SEAWALL_DECK_Y + 0.6 || c.vy > 0) {
          c.vy -= 42 * deltaTime;
          c.mesh.position.x += c.vx * deltaTime;
          c.mesh.position.y = Math.max(SEAWALL_DECK_Y + 0.6, c.mesh.position.y + c.vy * deltaTime);
          c.mesh.position.z += c.vz * deltaTime;
          c.mesh.rotation.x += c.rx * deltaTime;
          c.mesh.rotation.z += c.rz * deltaTime;
        }
        c.mesh.visibility = t > 0.72 ? Math.max(0, (1 - t) / 0.28) : 1;
      }

      if (t >= 1) {
        fx.active = false;
        fx.proxyMesh.setEnabled(false);
        for (const p of fx.puffs) p.mesh.setEnabled(false);
        for (const c of fx.chunks) c.mesh.setEnabled(false);
        fx.building = null;
      }
    }
  }

  private createDustPuffTexture(scene: Scene): DynamicTexture {
    const tex = new DynamicTexture("collapseDustPuffTex", 128, scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, 128, 128);
    // Overlapping soft charcoal-concrete lobes create volumetric billowing smoke
    const lobes = [
      [64, 64, 52],
      [44, 56, 34],
      [84, 58, 34],
      [58, 42, 32],
      [68, 82, 32],
    ];
    for (const [cx, cy, r] of lobes) {
      const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
      grad.addColorStop(0, "rgba(74, 78, 86, 0.88)");
      grad.addColorStop(0.55, "rgba(44, 48, 56, 0.58)");
      grad.addColorStop(1, "rgba(28, 32, 38, 0.0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    tex.update();
    tex.hasAlpha = true;
    return tex;
  }

  private createWindowTextures(scene: Scene): { diffuse: DynamicTexture; emissive: DynamicTexture } {
    const size = 512;
    const diffuse = new DynamicTexture("skyscraperWindowsDiff", size, scene, false);
    const emissive = new DynamicTexture("skyscraperWindowsEmis", size, scene, false);
    const dCtx = diffuse.getContext();
    const eCtx = emissive.getContext();

    // Moody blue-black storm steel facade on diffuse; pure black non-glowing base on emissive
    dCtx.fillStyle = "#080d14";
    dCtx.fillRect(0, 0, size, size);
    eCtx.fillStyle = "#000000";
    eCtx.fillRect(0, 0, size, size);

    const cols = 8;
    const rows = 8;
    const cell = size / cols; // 64px square cells
    const winSize = 40;       // Exact square window panes
    const pad = (cell - winSize) * 0.5;

    // Realistic soft bulb-white / warm & neutral office fluorescent tones
    const officePalettes = [
      [246, 238, 222],
      [238, 232, 218],
      [240, 243, 246],
      [226, 224, 216],
    ] as const;

    let seed = 2026;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    for (let r = 0; r < rows; r++) {
      // Subtle floor spandrel & vertical structural mullion seams
      dCtx.fillStyle = "#121d2b";
      dCtx.fillRect(0, r * cell, size, 4);

      const floorLit = rnd() > 0.52;
      const [cr, cg, cb] = officePalettes[Math.floor(rnd() * officePalettes.length)];
      let inCluster = false;
      let clusterLength = 0;

      for (let c = 0; c < cols; c++) {
        if (r === 0) {
          dCtx.fillStyle = "#0e1724";
          dCtx.fillRect(c * cell, 0, 2, size);
        }

        if (floorLit && !inCluster && rnd() > 0.62) {
          inCluster = true;
          clusterLength = 1 + Math.floor(rnd() * 2);
        }

        const x = c * cell + pad;
        const y = r * cell + pad;

        if (inCluster && clusterLength > 0) {
          clusterLength--;
          if (clusterLength <= 0) inCluster = false;

          const intensity = 0.50 + rnd() * 0.34;
          const coreAlpha = Math.min(1, intensity + 0.14);
          const edgeAlpha = intensity * 0.52;

          // Ceiling-bulb radial falloff + baked outer bloom so each lit pane reads as an actual light source
          const cx = x + winSize * 0.5;
          const cy = y + winSize * 0.36;
          const eGrad = eCtx.createRadialGradient(cx, cy, 2, cx, y + winSize * 0.5, winSize * 0.85);
          eGrad.addColorStop(0, `rgba(255, 252, 244, ${coreAlpha.toFixed(2)})`);
          eGrad.addColorStop(0.55, `rgba(${cr}, ${cg}, ${cb}, ${intensity.toFixed(2)})`);
          eGrad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, ${edgeAlpha.toFixed(2)})`);

          const dGrad = dCtx.createRadialGradient(cx, cy, 2, cx, y + winSize * 0.5, winSize * 0.85);
          dGrad.addColorStop(0, `rgba(255, 252, 244, ${Math.min(1, coreAlpha * 0.92).toFixed(2)})`);
          dGrad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, ${(intensity * 0.72).toFixed(2)})`);
          dCtx.fillStyle = dGrad;
          dCtx.fillRect(x, y, winSize, winSize);

          eCtx.save();
          eCtx.shadowBlur = 8;
          eCtx.shadowColor = `rgba(${cr}, ${cg}, ${cb}, ${(intensity * 0.75).toFixed(2)})`;
          eCtx.fillStyle = eGrad;
          eCtx.fillRect(x, y, winSize, winSize);
          eCtx.restore();

          // Thin center transom bar (unshadowed) keeps architectural framing crisp
          eCtx.fillStyle = "rgba(0, 0, 0, 0.72)";
          eCtx.fillRect(x, y + winSize * 0.48, winSize, 2);
        } else {
          dCtx.fillStyle = "#192a40";
          dCtx.fillRect(x, y, winSize, winSize);
          dCtx.fillStyle = "rgba(48, 74, 108, 0.42)";
          dCtx.fillRect(x, y, winSize, winSize * 0.35);
        }

        dCtx.fillStyle = "rgba(6, 10, 16, 0.65)";
        dCtx.fillRect(x, y + winSize * 0.48, winSize, 2);
      }
    }

    diffuse.update();
    emissive.update();
    diffuse.wrapU = Texture.WRAP_ADDRESSMODE;
    diffuse.wrapV = Texture.WRAP_ADDRESSMODE;
    emissive.wrapU = Texture.WRAP_ADDRESSMODE;
    emissive.wrapV = Texture.WRAP_ADDRESSMODE;
    return { diffuse, emissive };
  }

  public dispose(): void {
    this.lowRise.dispose();
    this.midRise.dispose();
    this.highRise.dispose();
    this.rooftopMesh.dispose();
    this.rubbleMesh.dispose();
    for (const fx of this.collapsePool) {
      fx.proxyMesh.dispose();
      for (const p of fx.puffs) p.mesh.dispose();
      for (const c of fx.chunks) c.mesh.dispose();
    }
    this.material.dispose();
    this.rooftopMaterial.dispose();
    this.rubbleMaterial.dispose();
    this.dustMaterial.dispose();
    this.chunkMaterial.dispose();
    this.dustTexture.dispose();
    this.windowTexture.dispose();
    this.windowEmissiveTexture.dispose();
  }
}
