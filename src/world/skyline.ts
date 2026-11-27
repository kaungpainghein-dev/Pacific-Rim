import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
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

interface ICollapseEffect {
  active: boolean;
  building: IBuildingData | null;
  proxyMesh: Mesh;
  dustMesh: Mesh;
  elapsed: number;
  duration: number;
  tiltX: number;
  tiltZ: number;
}

const COLLAPSE_POOL_SIZE = 4;

export class SkylineManager {
  private readonly layout: ICityLayout;
  private lowRise: Mesh;
  private midRise: Mesh;
  private highRise: Mesh;
  private rubbleMesh: Mesh;
  private material: StandardMaterial;
  private rubbleMaterial: StandardMaterial;
  private dustMaterial: StandardMaterial;
  private windowTexture: DynamicTexture;
  private windowEmissiveTexture: DynamicTexture;

  private buffers: Record<BuildingArchetype, Float32Array>;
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

    // Pooled crushed-rubble slab revealed once a building collapses
    this.rubbleMaterial = new StandardMaterial("skylineRubbleMat", scene);
    this.rubbleMaterial.diffuseColor = new Color3(0.10, 0.11, 0.13);
    this.rubbleMaterial.specularColor = new Color3(0.08, 0.10, 0.12);
    this.rubbleMaterial.emissiveColor = new Color3(0.04, 0.015, 0.005);

    this.rubbleMesh = MeshBuilder.CreateBox("tower_rubble", { width: 38, height: 2.2, depth: 38 }, scene);
    this.rubbleMesh.material = this.rubbleMaterial;
    this.rubbleMesh.isPickable = false;

    this.dustMaterial = new StandardMaterial("collapseDustMat", scene);
    this.dustMaterial.diffuseColor = new Color3(0.20, 0.22, 0.26);
    this.dustMaterial.emissiveColor = new Color3(0.06, 0.03, 0.015);
    this.dustMaterial.alpha = 0.65;

    for (let i = 0; i < COLLAPSE_POOL_SIZE; i++) {
      const proxy = this.createTowerMesh(`collapseProxy_${i}`, 1, 1, scene, 4.5);
      proxy.isPickable = false;
      proxy.setEnabled(false);

      const dust = MeshBuilder.CreateTorus(
        `collapseDust_${i}`,
        { diameter: 1.0, thickness: 0.18, tessellation: 18 },
        scene
      );
      dust.material = this.dustMaterial;
      dust.isPickable = false;
      dust.setEnabled(false);

      this.collapsePool.push({
        active: false,
        building: null,
        proxyMesh: proxy,
        dustMesh: dust,
        elapsed: 0,
        duration: 1.35,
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
    this.rubbleBuffer = new Float32Array(Math.max(1, this.layout.buildings.length) * 16);

    this.buildInstances();
    this.lowRise.freezeWorldMatrix();
    this.midRise.freezeWorldMatrix();
    this.highRise.freezeWorldMatrix();
    this.rubbleMesh.freezeWorldMatrix();
    this.material.freeze();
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

      // Rubble slab starts hidden (zero scale) until collapse completes
      this.tmpPos.set(b.cx, SEAWALL_DECK_Y + 0.6, b.cz);
      Matrix.ComposeToRef(zeroScale, this.qIdentity, this.tmpPos, this.tmpMat);
      const rOff = b.id * 16;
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
      this.rubbleMesh.thinInstanceSetBuffer("matrix", this.rubbleBuffer, 16, false);
    } else {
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

    fx.dustMesh.position.set(b.cx, SEAWALL_DECK_Y + 1.2, b.cz);
    fx.dustMesh.scaling.set(b.width * 0.6, 1.5, b.depth * 0.6);
    fx.dustMesh.setEnabled(true);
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
      mesh.thinInstanceRefreshBoundingInfo(true);
    }
  }

  public update(deltaTime: number): void {
    for (const fx of this.collapsePool) {
      if (!fx.active || !fx.building) continue;
      fx.elapsed += deltaTime;
      const t = Math.min(1, fx.elapsed / fx.duration);
      const dropEase = t * t;
      const b = fx.building;

      fx.proxyMesh.position.y = SEAWALL_DECK_Y + b.height * 0.5 - dropEase * (b.height + 6.0);
      fx.proxyMesh.rotation.set(fx.tiltX * t, 0, fx.tiltZ * t);

      const dustScale = b.width * (0.6 + t * 1.45);
      fx.dustMesh.scaling.set(dustScale, 1.5 * (1 - t * 0.5), dustScale);
      fx.dustMesh.visibility = Math.max(0, 1 - t);

      if (t >= 1) {
        fx.active = false;
        fx.proxyMesh.setEnabled(false);
        fx.dustMesh.setEnabled(false);
        this.revealRubble(b);
        fx.building = null;
      }
    }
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
    this.rubbleMesh.dispose();
    for (const fx of this.collapsePool) {
      fx.proxyMesh.dispose();
      fx.dustMesh.dispose();
    }
    this.material.dispose();
    this.rubbleMaterial.dispose();
    this.dustMaterial.dispose();
    this.windowTexture.dispose();
    this.windowEmissiveTexture.dispose();
  }
}
