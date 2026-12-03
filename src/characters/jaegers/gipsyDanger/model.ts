import { Scene } from "@babylonjs/core/scene";
import { ImportMeshAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Scalar } from "@babylonjs/core/Maths/math.scalar";
import { Color3, Vector3 } from "@babylonjs/core/Maths/math";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { GipsyDangerRig } from "./rig";
import { GipsyDangerAnimator } from "./animator";
import { getTurnRootFactor } from "./animations/turn";
import { GIPSY_WEAPON_MESH_IDS } from "./modelMetaData";
import { mergeGipsyMeshes } from "./meshMerger";
import { PlasmaVfx } from "./vfx/plasmaVfx";
import { getGroundElevation } from "../../../world/cityGrid";
import type {
  CharacterMode,
  GroundElevationResolver,
  IAimCameraState,
  ICharacter,
} from "../../common/types";

export interface IGipsyDangerLoadOptions {
  onProgress?: (pct: number) => void;
  assetPath?: string;
  fileName?: string;
}

/**
 * Gipsy Danger Jaeger Entity:
 * Encapsulates the 3D model asset, skeleton, procedural rig, and animator.
 */
export class GipsyDanger implements ICharacter {
  public readonly meshes: AbstractMesh[];
  public readonly skeleton: Skeleton;
  public readonly rig: GipsyDangerRig;
  public readonly animator: GipsyDangerAnimator;
  public readonly plasmaVfx: PlasmaVfx;
  public onPlasmaBeamFire?: (muzzlePos: Vector3, aimDir: Vector3) => void;
  private plasmaCasterMesh: AbstractMesh | null = null;
  private plasmaCasterMat: PBRMaterial | null = null;
  private handLightMesh: AbstractMesh | null = null;
  private handLightMat: PBRMaterial | null = null;
  private readonly tmpMoveDir = new Vector3();

  constructor(meshes: AbstractMesh[], skeleton: Skeleton) {
    this.meshes = meshes;
    this.skeleton = skeleton;

    // 1. Mesh visibility & cleanup (hide arm blades & weapons for clean fist combat)
    this.meshes.forEach((m) => {
      m.isPickable = false;
      if (m.name === "Object_11") {
        this.plasmaCasterMesh = m;
        if (m.material) {
          // Clone shared GLB material so Plasma Cannon charge glow stays isolated to Object_11
          const cloned = m.material.clone("gipsyPlasmaCasterMat") as PBRMaterial | null;
          if (cloned) {
            m.material = cloned;
            this.plasmaCasterMat = cloned;
          }
        }
      }
      if (m.name === "Object_203") {
        this.handLightMesh = m;
        const cloned = m.material?.clone("gipsyHandLightMat") as PBRMaterial | null;
        if (cloned) { m.material = cloned; this.handLightMat = cloned; }
      }
      if ((GIPSY_WEAPON_MESH_IDS as readonly string[]).includes(m.name)) {
        m.setEnabled(false);
      }
    });

    if (this.meshes[0].rotationQuaternion) {
      this.meshes[0].rotation = this.meshes[0].rotationQuaternion.toEulerAngles();
      this.meshes[0].rotationQuaternion = null;
    }

    // 2. Setup rig, procedural animator & Phase 2 Plasma VFX
    this.rig = new GipsyDangerRig(this.skeleton);
    this.animator = new GipsyDangerAnimator(this.rig);
    this.plasmaVfx = new PlasmaVfx(this.meshes[0].getScene(), this.rig);

    const tmpMuzzlePos = new Vector3();
    const tmpAimDir = new Vector3();
    this.animator.onPlasmaFire = () => {
      this.plasmaVfx.triggerBeam();
      if (this.onPlasmaBeamFire && this.plasmaVfx.getMuzzleWorldRay(tmpMuzzlePos, tmpAimDir)) {
        this.onPlasmaBeamFire(tmpMuzzlePos.clone(), tmpAimDir.clone());
      }
    };
  }

  /**
   * Factory method to load Gipsy Danger asset directly into the scene
   */
  public static async load(
    scene: Scene,
    options?: IGipsyDangerLoadOptions
  ): Promise<GipsyDanger> {
    const assetPath = options?.assetPath ?? "/assets/";
    const fileName = options?.fileName ?? "gipsy_danger.glb";

    const fullUrl = `${assetPath}${fileName}`;
    const result = await ImportMeshAsync(
      fullUrl,
      scene,
      {
        onProgress: (evt) => {
          if (evt.lengthComputable && options?.onProgress) {
            const pct = Math.round((evt.loaded / evt.total) * 100);
            options.onProgress(pct);
          }
        },
      }
    );

    if (result.skeletons.length === 0) {
      throw new Error(`[GipsyDanger] Failed to load skeleton from ${fileName}`);
    }

    const mergedMeshes = mergeGipsyMeshes(result.meshes);
    return new GipsyDanger(mergedMeshes, result.skeletons[0]);
  }

  public update(deltaTime: number): void {
    this.animator.update(deltaTime);
    if (this.plasmaCasterMesh) {
      const visible = this.animator.plasmaWeight > 0.05;
      if (this.plasmaCasterMesh.isEnabled() !== visible) {
        this.plasmaCasterMesh.setEnabled(visible);
      }
      if (visible && this.plasmaCasterMat) {
        const charge = this.animator.plasmaChargeLevel;
        if ("emissiveColor" in this.plasmaCasterMat && this.plasmaCasterMat.emissiveColor) {
          this.plasmaCasterMat.emissiveColor.set(0.0, 0.28 + charge * 0.16, 1.0);
          this.plasmaCasterMat.emissiveIntensity = 2.6 + charge * 3.8;
        }
      }
    }
    this.plasmaVfx.update(deltaTime, this.animator.plasmaWeight, this.animator.plasmaChargeLevel);

    if (this.handLightMat) {
      const charge = this.animator.plasmaChargeLevel;
      const visible = this.animator.plasmaWeight > 0.05;
      if (this.handLightMesh && visible && !this.handLightMesh.isEnabled()) {
        this.handLightMesh.setEnabled(true);
      }
      const handMat = this.handLightMat as PBRMaterial;
      if (handMat.emissiveColor) {
        handMat.emissiveColor.set(0.0, 0.08 + charge * 0.06, 1.0);
      }
      handMat.emissiveIntensity = visible ? 1.8 + charge * 2.2 : 0;
    }
  }

  public getGlowMeshes(): Mesh[] {
    const meshes = this.plasmaVfx.getGlowMeshes();
    // Include Gipsy's body meshes so they write depth in GlowLayer and occlude beam/vent glow from behind
    for (const m of this.meshes) {
      if (m instanceof Mesh && !(GIPSY_WEAPON_MESH_IDS as readonly string[]).includes(m.name)) {
        meshes.push(m);
      }
    }
    if (this.plasmaCasterMesh instanceof Mesh) meshes.push(this.plasmaCasterMesh);
    return meshes;
  }

  public triggerAttack(): void {
    this.animator.triggerAttack();
  }

  public setGuard(guarding: boolean): void {
    this.animator.setGuard(guarding);
  }

  public triggerDodge(dir: -1 | 1): void {
    this.animator.triggerDodge(dir);
  }

  public togglePlasmaMode(): boolean {
    return this.animator.togglePlasmaMode();
  }

  public toggleRunMode(): boolean {
    return this.animator.toggleRunMode();
  }

  public get isRunMode(): boolean {
    return this.animator.isRunMode;
  }

  public setPlasmaAim(blend: number, pitchOffset: number, yawOffset: number): void {
    this.animator.plasmaAimBlend = blend;
    this.animator.plasmaAimPitch = pitchOffset;
    this.animator.plasmaAimYaw = yawOffset;
  }

  public get isPlasmaMode(): boolean {
    return this.animator.isPlasmaMode;
  }

  public setMode(mode: CharacterMode): void {
    this.animator.mode = mode;
  }

  public get mode(): CharacterMode {
    return this.animator.mode;
  }

  public set mode(value: CharacterMode) {
    this.animator.mode = value;
  }

  public get isAttacking(): boolean {
    return this.animator.isAttacking;
  }

  public get isGuarding(): boolean {
    return this.animator.isGuarding;
  }

  public get isDodging(): boolean {
    return this.animator.isDodging;
  }

  public get isDodgeInvulnerable(): boolean {
    return this.animator.isDodgeInvulnerable;
  }

  public get position(): Vector3 {
    return this.meshes[0].position;
  }

  public get rotation(): Vector3 {
    return this.meshes[0].rotation;
  }

  public getFootWorldPosition(foot: "left" | "right"): Vector3 | null {
    const footBone = foot === "left" ? this.rig.bones.lFoot : this.rig.bones.rFoot;
    if (footBone && this.meshes[0]) {
      return footBone.getAbsolutePosition(this.meshes[0]);
    }
    return null;
  }

  public getAimCameraState(): IAimCameraState {
    return {
      active: this.isPlasmaMode && this.animator.plasmaWeight >= 0.99,
      shoulderOffsetRight: 30.0,
      shoulderOffsetUp: 78.0,
      radiusLimit: 96,
      shoulderJointRight: 14,
      shoulderJointUp: 62,
    };
  }

  public setAimAngles(blend: number, pitchOffset: number, yawOffset: number): void {
    this.setPlasmaAim(blend, pitchOffset, yawOffset);
  }

  public getRangedMuzzleRay(outPos: Vector3, outDir: Vector3): boolean {
    return this.plasmaVfx.getMuzzleWorldRay(outPos, outDir);
  }

  public getActiveBeamRay(outPos: Vector3, outDir: Vector3): boolean {
    return this.plasmaVfx.isBeaming && this.plasmaVfx.getMuzzleWorldRay(outPos, outDir);
  }

  public setActiveBeamLength(dist: number): void {
    this.plasmaVfx.setBeamLength(dist);
  }

  /**
   * Translates and turns Gipsy Danger:
   * - Continuous Hold-to-Turn: if angle difference > 20° (0.35 rad), pivot march in-place at 0.80 rad/s (~27°/stomp)
   * - Aligned (<= 20°): stride forward at 16 m/s
   * - No keys: idle
   */
  public move(
    moveDir: Vector3,
    deltaTime: number,
    lockFacingYaw?: number,
    getElevation: GroundElevationResolver = getGroundElevation
  ): void {
    if (this.animator.isAttacking) return;

    // Lateral Tekken sidestep keeps chest squared forward along true perpendicular axis
    if (this.animator.isDodging) {
      const yaw = this.meshes[0].rotation.y;
      const forwardX = -Math.sin(yaw);
      const forwardZ = -Math.cos(yaw);
      const rightX = forwardZ;
      const rightZ = -forwardX;
      const latStep = this.animator.dodgeDir * this.animator.dodgeVelocity * deltaTime;
      const newX = this.meshes[0].position.x + rightX * latStep;
      const newZ = this.meshes[0].position.z + rightZ * latStep;

      const elevation = getElevation(newX, newZ, this.meshes[0].position.y);
      if (!elevation.isBlocked) {
        this.meshes[0].position.x = elevation.resolvedX ?? newX;
        this.meshes[0].position.z = elevation.resolvedZ ?? newZ;
      }
      this.meshes[0].position.y = Scalar.Lerp(this.meshes[0].position.y, elevation.y, deltaTime * 8.0);
      this.animator.stairFactor = elevation.stairFactor;
      return;
    }

    // Anchor locomotion while planted in Armored Forearm Block
    if (this.animator.isGuarding) {
      const elevation = getElevation(this.meshes[0].position.x, this.meshes[0].position.z, this.meshes[0].position.y);
      this.meshes[0].position.y = Scalar.Lerp(this.meshes[0].position.y, elevation.y, deltaTime * 8.0);
      this.animator.stairFactor = elevation.stairFactor;
      return;
    }

    // 1. No directional input
    if (moveDir.lengthSquared() < 0.001) {
      if (this.animator.mode !== "idle") {
        this.animator.mode = "idle";
      }

      const elevation = getElevation(this.meshes[0].position.x, this.meshes[0].position.z, this.meshes[0].position.y);
      this.meshes[0].position.y = Scalar.Lerp(this.meshes[0].position.y, elevation.y, deltaTime * 8.0);
      this.animator.stairFactor = elevation.stairFactor;
      return;
    }

    // 2. Aim-locked strafe/backstep: keep facing target yaw while translating along moveDir
    if (lockFacingYaw !== undefined) {
      const rootYaw = this.meshes[0].rotation.y;
      const yawDiff = Math.atan2(Math.sin(lockFacingYaw - rootYaw), Math.cos(lockFacingYaw - rootYaw));
      this.meshes[0].rotation.y += yawDiff * Math.min(1, deltaTime * 12.0);

      const dir = this.tmpMoveDir.copyFrom(moveDir).normalize();
      const fwdDot = dir.x * (-Math.sin(lockFacingYaw)) + dir.z * (-Math.cos(lockFacingYaw));
      const rightDot = dir.x * (-Math.cos(lockFacingYaw)) + dir.z * Math.sin(lockFacingYaw);

      const isStrafe = Math.abs(rightDot) > Math.abs(fwdDot) + 0.1;
      const isForwardSprint = !isStrafe && fwdDot >= 0 && this.animator.isRunMode;

      if (isStrafe) {
        // Lightweight lower-body sideWalk for A/D strafing
        this.animator.walkDirection = 1;
        this.animator.setStrafeDirection(rightDot >= 0 ? 1 : -1);
      } else {
        // Forward run when sprint (Q) is active, or walk/reverse-walk otherwise
        this.animator.setStrafeDirection(0);
        this.animator.walkDirection = fwdDot >= 0 ? 1 : -1;
      }

      const targetMode: CharacterMode = isForwardSprint ? "run" : "walk";
      if (this.animator.mode !== targetMode) {
        this.animator.mode = targetMode;
      }

      const moveScale = isForwardSprint ? 1 : this.animator.getSideWalkMoveFactor();
      const baseSpeed = isForwardSprint ? 48.0 : this.animator.isRunMode ? 34.0 : 24.0;
      const newX = this.meshes[0].position.x + dir.x * baseSpeed * moveScale * deltaTime;
      const newZ = this.meshes[0].position.z + dir.z * baseSpeed * moveScale * deltaTime;
      const elevation = getElevation(newX, newZ, this.meshes[0].position.y);
      if (!elevation.isBlocked) {
        this.meshes[0].position.x = elevation.resolvedX ?? newX;
        this.meshes[0].position.z = elevation.resolvedZ ?? newZ;
      }
      this.meshes[0].position.y = Scalar.Lerp(this.meshes[0].position.y, elevation.y, deltaTime * 8.0);
      this.animator.stairFactor = elevation.stairFactor;
      return;
    }

    this.animator.setStrafeDirection(0);
    this.animator.walkDirection = 1;
    // 2b. Directional input active: evaluate shortest arc to target heading
    const targetYaw = Math.atan2(-moveDir.x, -moveDir.z);
    const rootYaw = this.meshes[0].rotation.y;
    const diff = Math.atan2(Math.sin(targetYaw - rootYaw), Math.cos(targetYaw - rootYaw));

    // When already walking/running, allow dynamic curving (up to ~83° / 1.45 rad) without halting translation.
    // Hard pivot stomp triggers on sharp turns (> 83°) or when starting/pivoting from a stop (> 49°).
    const moveMode: CharacterMode = this.animator.isRunMode ? "run" : "walk";
    const isMoving = this.animator.mode === "walk" || this.animator.mode === "run";
    const turnThreshold = isMoving ? 1.45 : 0.85;

    if (Math.abs(diff) > turnThreshold) {
      // 180° reversal bias: if nearly opposite (~PI), consistently turn Clockwise (+1) so right leg lifts first
      const dirSign = Math.abs(diff) > Math.PI - 0.05 ? 1 : Math.sign(diff);
      this.animator.setTurnDirection(dirSign);
      if (this.animator.mode !== "turn") {
        this.animator.mode = "turn";
      }
      const rootTurnRate = 3.50 * getTurnRootFactor(this.animator.turnTime);
      this.meshes[0].rotation.y += dirSign * Math.min(rootTurnRate * deltaTime, Math.abs(diff));

      const elevation = getElevation(this.meshes[0].position.x, this.meshes[0].position.z, this.meshes[0].position.y);
      this.meshes[0].position.y = Scalar.Lerp(this.meshes[0].position.y, elevation.y, deltaTime * 8.0);
      this.animator.stairFactor = elevation.stairFactor;
      return;
    }

    // 3. Aligned or active curving: Walk or Run forward and smoothly steer heading toward target
    const steerSpeed = isMoving ? 5.8 : 9.5;
    this.meshes[0].rotation.y += Math.sign(diff) * Math.min(Math.abs(diff), deltaTime * steerSpeed);
    if (this.animator.mode !== moveMode) {
      this.animator.mode = moveMode;
    }

    const speed = moveMode === "run" ? 48.0 : 27.0;
    const yaw = this.meshes[0].rotation.y;
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);

    const newX = this.meshes[0].position.x + forwardX * speed * deltaTime;
    const newZ = this.meshes[0].position.z + forwardZ * speed * deltaTime;

    const elevation = getElevation(newX, newZ, this.meshes[0].position.y);
    if (!elevation.isBlocked) {
      this.meshes[0].position.x = elevation.resolvedX ?? newX;
      this.meshes[0].position.z = elevation.resolvedZ ?? newZ;
    }

    this.meshes[0].position.y = Scalar.Lerp(this.meshes[0].position.y, elevation.y, deltaTime * 8.0);
    this.animator.stairFactor = elevation.stairFactor;
  }

  public dispose(): void {
    this.plasmaVfx.dispose();
    this.plasmaCasterMat?.dispose();
    this.handLightMat?.dispose();
    for (const m of this.meshes) {
      if (!m.isDisposed()) m.dispose(false, true);
    }
    this.skeleton.dispose();
  }
}
