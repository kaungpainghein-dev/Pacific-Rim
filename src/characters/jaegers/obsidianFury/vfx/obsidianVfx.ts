import type { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Constants } from "@babylonjs/core/Engines/constants";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3, Quaternion, Vector3 } from "@babylonjs/core/Maths/math";
import type { ObsidianFuryRig } from "../rig";

const MISSILE_POOL_SIZE = 4;
const MISSILE_LIFETIME = 1.6;
const MISSILE_SPEED = 175;
const TRAIL_PER_MISSILE = 4;
const EXPLOSION_POOL_SIZE = 6;
const SMOKE_PUFFS_PER_EXPLOSION = 4;
const SPARKS_PER_EXPLOSION = 5;

export type MissileHitTest = (prevPos: Vector3, currPos: Vector3, outHitPos: Vector3) => boolean;

interface IExplosionParticle {
  mesh: Mesh;
  vx: number;
  vy: number;
  vz: number;
}

interface IActiveExplosion {
  active: boolean;
  age: number;
  duration: number;
  core: Mesh;
  smokePuffs: IExplosionParticle[];
  sparks: IExplosionParticle[];
}

interface IActiveMissile {
  body: Mesh;
  glow: Mesh;
  velocity: Vector3;
  age: number;
  active: boolean;
  trails: Mesh[];
  trailTimer: number;
  trailCursor: number;
}

function makeGlowMat(name: string, scene: Scene, color: Color3, alpha: number = 0.94): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  mat.diffuseColor = Color3.Black();
  mat.specularColor = Color3.Black();
  mat.emissiveColor = color.clone();
  mat.alpha = Math.min(0.98, alpha);
  mat.alphaMode = Constants.ALPHA_ADD;
  return mat;
}

/**
 * Manages Obsidian Fury VFX:
 *  - Pooled shoulder-pod missile salvo + glowing smoke trails
 */
export class ObsidianVfx {
  private readonly rig: ObsidianFuryRig;
  private readonly muzzleAnchors: TransformNode[] = [];
  private readonly barrelGlows: Mesh[] = [];
  private readonly barrelGlowMat: StandardMaterial;
  private pulseTime: number = 0;
  private fireSurge: number = 0;

  private readonly missileBodyMat: StandardMaterial;
  private readonly missileGlowMat: StandardMaterial;
  private readonly trailMat: StandardMaterial;
  private readonly explosionSmokeMat: StandardMaterial;
  private readonly explosionCoreMat: StandardMaterial;
  private readonly explosionSparkMat: StandardMaterial;
  private readonly missiles: IActiveMissile[] = [];
  private readonly explosions: IActiveExplosion[] = [];
  private nextExplosionIndex: number = 0;

  private readonly tmpQuat = new Quaternion();
  private readonly tmpDir = new Vector3();
  private readonly tmpPrevPos = new Vector3();
  private readonly tmpHitPos = new Vector3();

  constructor(scene: Scene, rig: ObsidianFuryRig) {
    this.rig = rig;

    // Attach 4 front-tube muzzle anchors directly to L/R Clavicles so spawns track world yaw & shoulder flare
    const muzzleSpecs: Array<{ side: "left" | "right"; worldRest: Vector3 }> = [
      { side: "left", worldRest: new Vector3(17.1, 77.5, 0.8) },
      { side: "right", worldRest: new Vector3(-18.3, 77.5, 0.8) },
      { side: "left", worldRest: new Vector3(18.1, 75.0, 0.8) },
      { side: "right", worldRest: new Vector3(-19.2, 75.0, 0.8) },
    ];
    const lClav = this.rig.getNode(this.rig.bones.lClavicle);
    const rClav = this.rig.getNode(this.rig.bones.rClavicle);
    const lInv = lClav ? lClav.computeWorldMatrix(true).clone().invert() : null;
    const rInv = rClav ? rClav.computeWorldMatrix(true).clone().invert() : null;

    muzzleSpecs.forEach((spec, idx) => {
      const parent = spec.side === "left" ? lClav : rClav;
      const inv = spec.side === "left" ? lInv : rInv;
      if (!parent || !inv) return;
      const anchor = new TransformNode(`obsidianMuzzleAnchor_${idx}`, scene);
      anchor.parent = parent;
      anchor.position.copyFrom(Vector3.TransformCoordinates(spec.worldRest, inv));
      this.muzzleAnchors.push(anchor);
    });

    // 12 recessed orange glow cores (6 Left + 6 Right) inside the shoulder missile barrels
    this.barrelGlowMat = new StandardMaterial("obsidianBarrelGlowMat", scene);
    this.barrelGlowMat.disableLighting = true;
    this.barrelGlowMat.diffuseColor = Color3.Black();
    this.barrelGlowMat.specularColor = Color3.Black();
    this.barrelGlowMat.emissiveColor = Color3.Black();
    this.barrelGlowMat.alpha = 0;

    const barrelCenters: Array<{ side: "left" | "right"; x: number; y: number }> = [
      { side: "left", x: 17.1, y: 77.7 },
      { side: "left", x: 18.3, y: 77.0 },
      { side: "left", x: 15.4, y: 76.0 },
      { side: "left", x: 19.6, y: 76.2 },
      { side: "left", x: 16.7, y: 75.2 },
      { side: "left", x: 18.1, y: 74.4 },
      { side: "right", x: -18.5, y: 77.7 },
      { side: "right", x: -19.7, y: 77.0 },
      { side: "right", x: -16.8, y: 76.0 },
      { side: "right", x: -21.0, y: 76.2 },
      { side: "right", x: -18.1, y: 75.2 },
      { side: "right", x: -19.5, y: 74.4 },
    ];

    barrelCenters.forEach((b, idx) => {
      const parent = b.side === "left" ? lClav : rClav;
      const inv = b.side === "left" ? lInv : rInv;
      if (!parent || !inv) return;

      const disc = MeshBuilder.CreateCylinder(
        `obsidianBarrelGlow_${idx}`,
        { height: 0.004, diameter: 0.0072, tessellation: 12 },
        scene
      );
      disc.material = this.barrelGlowMat;
      disc.parent = parent;
      disc.position.copyFrom(Vector3.TransformCoordinates(new Vector3(b.x, b.y, 1.25), inv));
      const localFwd = Vector3.TransformNormal(Vector3.Forward(), inv).normalize();
      disc.rotationQuaternion = Quaternion.FromUnitVectorsToRef(Vector3.Up(), localFwd, new Quaternion());
      disc.alwaysSelectAsActiveMesh = true;
      disc.isPickable = false;
      this.barrelGlows.push(disc);
    });

    this.missileBodyMat = new StandardMaterial("obsidianMissileBodyMat", scene);
    this.missileBodyMat.diffuseColor = new Color3(0.15, 0.16, 0.18);
    this.missileBodyMat.emissiveColor = new Color3(0.6, 0.15, 0.04);

    this.missileGlowMat = makeGlowMat("obsidianMissileGlowMat", scene, new Color3(2.8, 0.85, 0.12), 0.96);
    this.trailMat = makeGlowMat("obsidianMissileTrailMat", scene, new Color3(1.6, 0.48, 0.10), 0.55);

    this.explosionSmokeMat = new StandardMaterial("obsidianExpSmokeMat", scene);
    this.explosionSmokeMat.diffuseColor = new Color3(0.14, 0.14, 0.16);
    this.explosionSmokeMat.emissiveColor = new Color3(0.06, 0.04, 0.04);
    this.explosionSmokeMat.specularColor = Color3.Black();
    this.explosionSmokeMat.alpha = 0.86;
    this.explosionSmokeMat.alphaMode = Constants.ALPHA_COMBINE;

    // Small, warm-orange inner fire burst & embers (kept controlled so they illuminate from inside the smoke)
    this.explosionCoreMat = makeGlowMat("obsidianExpCoreMat", scene, new Color3(1.65, 0.55, 0.08), 0.90);
    this.explosionSparkMat = makeGlowMat("obsidianExpSparkMat", scene, new Color3(1.45, 0.45, 0.08), 0.85);

    for (let i = 0; i < EXPLOSION_POOL_SIZE; i++) {
      const core = MeshBuilder.CreateSphere(`obsidianExpCore_${i}`, { diameter: 2.0, segments: 8 }, scene);
      core.material = this.explosionCoreMat;
      core.alwaysSelectAsActiveMesh = true;
      core.isPickable = false;
      core.setEnabled(false);

      const smokePuffs: IExplosionParticle[] = [];
      for (let p = 0; p < SMOKE_PUFFS_PER_EXPLOSION; p++) {
        const puff = MeshBuilder.CreateSphere(`obsidianExpSmoke_${i}_${p}`, { diameter: 4.0, segments: 8 }, scene);
        puff.material = this.explosionSmokeMat;
        puff.alwaysSelectAsActiveMesh = true;
        puff.isPickable = false;
        puff.setEnabled(false);
        smokePuffs.push({ mesh: puff, vx: 0, vy: 0, vz: 0 });
      }

      const sparks: IExplosionParticle[] = [];
      for (let s = 0; s < SPARKS_PER_EXPLOSION; s++) {
        const spark = MeshBuilder.CreateBox(`obsidianExpSpark_${i}_${s}`, { size: 0.55 }, scene);
        spark.material = this.explosionSparkMat;
        spark.alwaysSelectAsActiveMesh = true;
        spark.isPickable = false;
        spark.setEnabled(false);
        sparks.push({ mesh: spark, vx: 0, vy: 0, vz: 0 });
      }

      this.explosions.push({
        active: false,
        age: 0,
        duration: 0.80,
        core,
        smokePuffs,
        sparks,
      });
    }

    for (let i = 0; i < MISSILE_POOL_SIZE; i++) {
      const body = MeshBuilder.CreateCylinder(
        `obsidianMissile_${i}`,
        { height: 4.8, diameterTop: 0.3, diameterBottom: 1.1, tessellation: 10 },
        scene
      );
      body.material = this.missileBodyMat;
      body.alwaysSelectAsActiveMesh = true;
      body.isPickable = false;
      body.setEnabled(false);

      const glow = MeshBuilder.CreateSphere(`obsidianMissileGlow_${i}`, { diameter: 1.8, segments: 8 }, scene);
      glow.material = this.missileGlowMat;
      glow.parent = body;
      glow.position.y = -2.4;
      glow.alwaysSelectAsActiveMesh = true;
      glow.isPickable = false;

      const trails: Mesh[] = [];
      for (let t = 0; t < TRAIL_PER_MISSILE; t++) {
        const puff = MeshBuilder.CreateSphere(`obsidianMissileTrail_${i}_${t}`, { diameter: 2.4, segments: 6 }, scene);
        puff.material = this.trailMat;
        puff.alwaysSelectAsActiveMesh = true;
        puff.isPickable = false;
        puff.setEnabled(false);
        trails.push(puff);
      }

      this.missiles.push({
        body,
        glow,
        velocity: new Vector3(),
        age: 0,
        active: false,
        trails,
        trailTimer: 0,
        trailCursor: 0,
      });
    }
  }

  public triggerMissileSalvo(facingYaw: number): void {
    this.fireSurge = 1.0;
    const fwdX = -Math.sin(facingYaw);
    const fwdZ = -Math.cos(facingYaw);
    const rightX = -Math.cos(facingYaw);
    const rightZ = Math.sin(facingYaw);

    // Resolve all 4 muzzle world positions first so we can aim relative to the character centerline
    const muzzlePositions: Vector3[] = [];
    for (let i = 0; i < this.missiles.length; i++) {
      const pos = new Vector3();
      const anchor = this.muzzleAnchors[i];
      if (anchor) {
        const wm = anchor.computeWorldMatrix(true);
        Vector3.TransformCoordinatesToRef(Vector3.Zero(), wm, pos);
      } else {
        const fallback = this.rig.getBoneWorldPosition(
          i % 2 === 0 ? this.rig.bones.lShoulderPlate : this.rig.bones.rShoulderPlate
        );
        if (fallback) {
          pos.copyFrom(fallback);
        } else {
          const sideSign = i % 2 === 0 ? -1 : 1;
          pos.set(rightX * 17 * sideSign, 76, rightZ * 17 * sideSign);
        }
      }
      muzzlePositions.push(pos);
    }

    // Centerline origin at shoulder height; converge inward to staggered torso offsets (not a single pinpoint)
    const centerX = muzzlePositions.length >= 2 ? (muzzlePositions[0].x + muzzlePositions[1].x) * 0.5 : 0;
    const centerY = muzzlePositions.length >= 2 ? (muzzlePositions[0].y + muzzlePositions[1].y) * 0.5 : 76;
    const centerZ = muzzlePositions.length >= 2 ? (muzzlePositions[0].z + muzzlePositions[1].z) * 0.5 : 0;

    // Target zone 185m ahead aimed into opposing Jaeger chest/torso height instead of skimming head
    const salvoOffsets = [
      { sideM: -3.5, dropM: -6.0 },
      { sideM: 3.5, dropM: -9.0 },
      { sideM: -1.5, dropM: -12.0 },
      { sideM: 1.5, dropM: -15.0 },
    ];

    for (let i = 0; i < this.missiles.length; i++) {
      const m = this.missiles[i];
      const spec = salvoOffsets[i % salvoOffsets.length];
      const muzzle = muzzlePositions[i];

      const targetX = centerX + fwdX * 185 + rightX * spec.sideM;
      const targetY = centerY + spec.dropM;
      const targetZ = centerZ + fwdZ * 185 + rightZ * spec.sideM;

      this.tmpDir.set(targetX - muzzle.x, targetY - muzzle.y, targetZ - muzzle.z).normalize();

      // Offset half a cylinder forward so exhaust tail sits inside the tube and nose clears the socket
      m.body.position.copyFrom(muzzle).addInPlaceFromFloats(this.tmpDir.x * 1.8, this.tmpDir.y * 1.8, this.tmpDir.z * 1.8);

      m.velocity.copyFrom(this.tmpDir).scaleInPlace(MISSILE_SPEED);
      Quaternion.FromUnitVectorsToRef(Vector3.Up(), this.tmpDir, this.tmpQuat);
      if (!m.body.rotationQuaternion) m.body.rotationQuaternion = new Quaternion();
      m.body.rotationQuaternion.copyFrom(this.tmpQuat);

      m.age = 0;
      m.trailTimer = 0;
      m.trailCursor = 0;
      m.active = true;
      m.body.setEnabled(true);
      m.glow.setEnabled(true);
      for (const puff of m.trails) puff.setEnabled(false);
    }
  }

  public spawnExplosion(pos: Vector3): void {
    const exp = this.explosions[this.nextExplosionIndex];
    this.nextExplosionIndex = (this.nextExplosionIndex + 1) % this.explosions.length;

    exp.active = true;
    exp.age = 0;
    exp.core.position.copyFrom(pos);
    exp.core.scaling.setAll(1.0);
    exp.core.visibility = 1.0;
    exp.core.setEnabled(true);

    for (let p = 0; p < exp.smokePuffs.length; p++) {
      const puff = exp.smokePuffs[p];
      const ang = (p / exp.smokePuffs.length) * Math.PI * 2 + Math.random() * 0.6;
      const offsetR = 1.2 + Math.random() * 1.4;
      puff.vx = Math.cos(ang) * (5 + Math.random() * 5);
      puff.vy = 8 + Math.random() * 7;
      puff.vz = Math.sin(ang) * (5 + Math.random() * 5);
      puff.mesh.position.set(pos.x + Math.cos(ang) * offsetR, pos.y + (Math.random() - 0.3) * 1.5, pos.z + Math.sin(ang) * offsetR);
      puff.mesh.scaling.setAll(0.7);
      puff.mesh.visibility = 0.85;
      puff.mesh.setEnabled(true);
    }

    for (let i = 0; i < exp.sparks.length; i++) {
      const sp = exp.sparks[i];
      const ang = (i / exp.sparks.length) * Math.PI * 2 + Math.random() * 0.5;
      const spd = 20 + Math.random() * 18;
      sp.vx = Math.cos(ang) * spd;
      sp.vy = 10 + Math.random() * 16;
      sp.vz = Math.sin(ang) * spd;
      sp.mesh.position.copyFrom(pos);
      sp.mesh.scaling.setAll(1.0);
      sp.mesh.visibility = 0.95;
      sp.mesh.setEnabled(true);
    }
  }

  public update(
    deltaTime: number,
    missilePodWeight: number = 0,
    onMissileHitCheck?: MissileHitTest
  ): void {
    this.pulseTime += deltaTime;
    this.fireSurge = Math.max(0, this.fireSurge - deltaTime * 2.4);

    // Keep a very faint dormant orange ember when inactive (w=0), ramping to bright glow when armed (w=1)
    const w = Math.max(0, Math.min(1, missilePodWeight));
    const smoothW = w * w * (3 - 2 * w);
    const activePulse = 1.9 + 0.28 * Math.sin(this.pulseTime * 5.0) + this.fireSurge * 1.4;
    const intensity = 0.22 + (activePulse - 0.22) * smoothW;
    this.barrelGlowMat.emissiveColor.set(0.95 * intensity, 0.34 * intensity, 0.05 * intensity);
    this.barrelGlowMat.alpha = 0.42 + 0.54 * smoothW;

    for (const m of this.missiles) {
      if (!m.active) continue;
      m.age += deltaTime;
      this.tmpPrevPos.copyFrom(m.body.position);

      m.velocity.y -= 6.5 * deltaTime;
      m.body.position.addInPlaceFromFloats(
        m.velocity.x * deltaTime,
        m.velocity.y * deltaTime,
        m.velocity.z * deltaTime
      );

      this.tmpDir.copyFrom(m.velocity).normalize();
      Quaternion.FromUnitVectorsToRef(Vector3.Up(), this.tmpDir, this.tmpQuat);
      m.body.rotationQuaternion?.copyFrom(this.tmpQuat);

      m.trailTimer += deltaTime;
      if (m.trailTimer >= 0.045) {
        m.trailTimer = 0;
        const puff = m.trails[m.trailCursor % m.trails.length];
        m.trailCursor++;
        puff.position.copyFrom(m.body.position);
        puff.scaling.setAll(0.7 + Math.random() * 0.5);
        puff.setEnabled(true);
      }
      for (const puff of m.trails) {
        if (puff.isEnabled()) {
          puff.scaling.scaleInPlace(1 + deltaTime * 1.8);
        }
      }

      this.tmpHitPos.copyFrom(m.body.position);
      const hitSurface = onMissileHitCheck
        ? onMissileHitCheck(this.tmpPrevPos, m.body.position, this.tmpHitPos)
        : m.body.position.y <= 0;

      if (hitSurface || m.age >= MISSILE_LIFETIME) {
        if (hitSurface) {
          this.spawnExplosion(this.tmpHitPos);
        }
        m.active = false;
        m.body.setEnabled(false);
        m.glow.setEnabled(false);
        for (const puff of m.trails) puff.setEnabled(false);
      }
    }

    for (const exp of this.explosions) {
      if (!exp.active) continue;
      exp.age += deltaTime;
      const t = Math.min(1, exp.age / exp.duration);

      // Brief inner fire burst (0..0.24s) tucked inside expanding dark smoke
      const fireT = Math.min(1, exp.age / 0.24);
      if (fireT < 1) {
        exp.core.scaling.setAll(1.0 + fireT * 1.3);
        exp.core.visibility = (1 - fireT) * 0.92;
      } else if (exp.core.isEnabled()) {
        exp.core.setEnabled(false);
      }

      // Billowing dark smoke cloud lingers & rises slowly across 0.80s
      const smokeScale = 0.7 + t * 2.1;
      const smokeAlpha = t < 0.2 ? 0.85 : 0.85 * (1 - (t - 0.2) / 0.8);
      for (const puff of exp.smokePuffs) {
        puff.mesh.position.addInPlaceFromFloats(puff.vx * deltaTime, puff.vy * deltaTime, puff.vz * deltaTime);
        puff.mesh.scaling.setAll(smokeScale);
        puff.mesh.visibility = Math.max(0, smokeAlpha);
      }

      const sparkT = Math.min(1, exp.age / 0.45);
      for (const sp of exp.sparks) {
        if (sparkT >= 1) {
          if (sp.mesh.isEnabled()) sp.mesh.setEnabled(false);
          continue;
        }
        sp.vy -= 42 * deltaTime;
        sp.mesh.position.addInPlaceFromFloats(sp.vx * deltaTime, sp.vy * deltaTime, sp.vz * deltaTime);
        sp.mesh.scaling.setAll(Math.max(0.15, 1 - sparkT));
        sp.mesh.visibility = 1 - sparkT;
      }

      if (t >= 1) {
        exp.active = false;
        exp.core.setEnabled(false);
        for (const puff of exp.smokePuffs) puff.mesh.setEnabled(false);
        for (const sp of exp.sparks) sp.mesh.setEnabled(false);
      }
    }
  }

  public getGlowMeshes(): Mesh[] {
    const meshes: Mesh[] = [...this.barrelGlows];
    for (const m of this.missiles) {
      meshes.push(m.glow, ...m.trails);
    }
    // Only inner fire core & embers bloom in GlowLayer; dark smoke puffs stay non-glowing
    for (const exp of this.explosions) {
      meshes.push(exp.core);
      for (const sp of exp.sparks) meshes.push(sp.mesh);
    }
    return meshes;
  }

  public dispose(): void {
    for (const disc of this.barrelGlows) disc.dispose();
    this.barrelGlowMat.dispose();
    for (const anchor of this.muzzleAnchors) anchor.dispose();
    for (const m of this.missiles) {
      for (const puff of m.trails) puff.dispose();
      m.glow.dispose();
      m.body.dispose();
    }
    for (const exp of this.explosions) {
      exp.core.dispose();
      for (const puff of exp.smokePuffs) puff.mesh.dispose();
      for (const sp of exp.sparks) sp.mesh.dispose();
    }
    this.missileBodyMat.dispose();
    this.missileGlowMat.dispose();
    this.trailMat.dispose();
    this.explosionSmokeMat.dispose();
    this.explosionCoreMat.dispose();
    this.explosionSparkMat.dispose();
  }
}
