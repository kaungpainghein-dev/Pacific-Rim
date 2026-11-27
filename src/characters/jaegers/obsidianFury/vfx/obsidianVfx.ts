import type { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Constants } from "@babylonjs/core/Engines/constants";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3, Quaternion, Vector3 } from "@babylonjs/core/Maths/math";
import type { ObsidianFuryRig } from "../rig";

const MISSILE_POOL_SIZE = 4;
const MISSILE_LIFETIME = 1.4;
const MISSILE_SPEED = 175;
const TRAIL_PER_MISSILE = 4;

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
  private readonly missiles: IActiveMissile[] = [];

  private readonly tmpQuat = new Quaternion();
  private readonly tmpDir = new Vector3();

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

    // Target zone 185m ahead with light gravity lead -> rockets streak level/straight across upper-chest height
    const salvoOffsets = [
      { sideM: -3.5, dropM: 2.0 },
      { sideM: 3.5, dropM: 0.5 },
      { sideM: -1.5, dropM: -2.5 },
      { sideM: 1.5, dropM: -4.0 },
    ];

    for (let i = 0; i < this.missiles.length; i++) {
      const m = this.missiles[i];
      const spec = salvoOffsets[i % salvoOffsets.length];
      const muzzle = muzzlePositions[i];

      const targetX = centerX + fwdX * 185 + rightX * spec.sideM;
      const targetY = centerY + spec.dropM;
      const targetZ = centerZ + fwdZ * 185 + rightZ * spec.sideM;

      const dir = new Vector3(targetX - muzzle.x, targetY - muzzle.y, targetZ - muzzle.z).normalize();

      // Offset half a cylinder forward so exhaust tail sits inside the tube and nose clears the socket
      m.body.position.copyFrom(muzzle).addInPlaceFromFloats(dir.x * 1.8, dir.y * 1.8, dir.z * 1.8);

      m.velocity.copyFrom(dir).scaleInPlace(MISSILE_SPEED);
      Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir, this.tmpQuat);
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

  public update(
    deltaTime: number,
    missilePodWeight: number = 0,
    onMissileHitCheck?: (pos: Vector3) => boolean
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

      const hitObstacle = onMissileHitCheck ? onMissileHitCheck(m.body.position) : false;
      if (hitObstacle || m.age >= MISSILE_LIFETIME || m.body.position.y <= 0.5) {
        m.active = false;
        m.body.setEnabled(false);
        m.glow.setEnabled(false);
        for (const puff of m.trails) puff.setEnabled(false);
      }
    }
  }

  public getGlowMeshes(): Mesh[] {
    const meshes: Mesh[] = [...this.barrelGlows];
    for (const m of this.missiles) {
      meshes.push(m.glow, ...m.trails);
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
    this.missileBodyMat.dispose();
    this.missileGlowMat.dispose();
    this.trailMat.dispose();
  }
}
