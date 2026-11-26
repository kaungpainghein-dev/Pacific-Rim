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
const MISSILE_SPEED = 145;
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

  private readonly missileBodyMat: StandardMaterial;
  private readonly missileGlowMat: StandardMaterial;
  private readonly trailMat: StandardMaterial;
  private readonly missiles: IActiveMissile[] = [];

  private readonly tmpQuat = new Quaternion();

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
      body.setEnabled(false);

      const glow = MeshBuilder.CreateSphere(`obsidianMissileGlow_${i}`, { diameter: 1.8, segments: 8 }, scene);
      glow.material = this.missileGlowMat;
      glow.parent = body;
      glow.position.y = -2.4;
      glow.alwaysSelectAsActiveMesh = true;

      const trails: Mesh[] = [];
      for (let t = 0; t < TRAIL_PER_MISSILE; t++) {
        const puff = MeshBuilder.CreateSphere(`obsidianMissileTrail_${i}_${t}`, { diameter: 2.4, segments: 6 }, scene);
        puff.material = this.trailMat;
        puff.alwaysSelectAsActiveMesh = true;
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
    const fwdX = -Math.sin(facingYaw);
    const fwdZ = -Math.cos(facingYaw);
    const rightX = -Math.cos(facingYaw);
    const rightZ = Math.sin(facingYaw);

    const spreadLift = [
      { spread: -0.07, lift: 0.22 },
      { spread: 0.07, lift: 0.22 },
      { spread: -0.02, lift: 0.14 },
      { spread: 0.02, lift: 0.14 },
    ];

    for (let i = 0; i < this.missiles.length; i++) {
      const m = this.missiles[i];
      const spec = spreadLift[i % spreadLift.length];

      const dir = new Vector3(
        fwdX + rightX * spec.spread,
        spec.lift,
        fwdZ + rightZ * spec.spread
      ).normalize();

      const anchor = this.muzzleAnchors[i];
      if (anchor) {
        const wm = anchor.computeWorldMatrix(true);
        Vector3.TransformCoordinatesToRef(Vector3.Zero(), wm, m.body.position);
      } else {
        const lFallback = this.rig.getBoneWorldPosition(this.rig.bones.lShoulderPlate) ?? new Vector3(rightX * -17, 76, rightZ * -17);
        const rFallback = this.rig.getBoneWorldPosition(this.rig.bones.rShoulderPlate) ?? new Vector3(rightX * 17, 76, rightZ * 17);
        m.body.position.copyFrom(i % 2 === 0 ? lFallback : rFallback);
      }
      // Offset half a cylinder forward so exhaust tail sits inside the tube and nose clears the socket
      m.body.position.addInPlaceFromFloats(dir.x * 1.8, dir.y * 1.8, dir.z * 1.8);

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

  public update(deltaTime: number, _missilePodWeight: number = 0): void {
    for (const m of this.missiles) {
      if (!m.active) continue;
      m.age += deltaTime;

      m.velocity.y -= 28.0 * deltaTime;
      m.body.position.addInPlaceFromFloats(
        m.velocity.x * deltaTime,
        m.velocity.y * deltaTime,
        m.velocity.z * deltaTime
      );

      const dir = m.velocity.normalizeToNew();
      Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir, this.tmpQuat);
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

      if (m.age >= MISSILE_LIFETIME || m.body.position.y <= 0.5) {
        m.active = false;
        m.body.setEnabled(false);
        m.glow.setEnabled(false);
        for (const puff of m.trails) puff.setEnabled(false);
      }
    }
  }

  public dispose(): void {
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
