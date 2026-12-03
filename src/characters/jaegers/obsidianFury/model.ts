import { Scene } from "@babylonjs/core/scene";
import { ImportMeshAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color3, Vector3 } from "@babylonjs/core/Maths/math";
import { Scalar } from "@babylonjs/core/Maths/math.scalar";
import { getGroundElevation } from "../../../world/cityGrid";
import type { CharacterMode, GroundElevationResolver, ICharacter } from "../../common/types";
import {
  OBSIDIAN_ASSET_FILE,
  OBSIDIAN_FACING_YAW_OFFSET,
  OBSIDIAN_MATERIALS,
  OBSIDIAN_SCALE_MULTIPLIER,
} from "./modelMetaData";
import { ObsidianFuryRig } from "./rig";
import { ObsidianFuryAnimator } from "./animator";
import { getTurnRootFactor } from "./animations/turn";
import { ObsidianVfx, type MissileHitTest } from "./vfx/obsidianVfx";

export interface IObsidianFuryLoadOptions {
  onProgress?: (pct: number) => void;
  assetPath?: string;
  fileName?: string;
}

/**
 * Obsidian Fury Jaeger Entity:
 * Loads obsidian_fury_cinematic.glb, normalizes height (~88m) & -Z facing to match Gipsy Danger,
 * and exposes the shared ICharacter interface for Dev Sandbox and Battle Arena.
 */
export class ObsidianFury implements ICharacter {
  public readonly meshes: AbstractMesh[];
  public readonly skeleton: Skeleton;
  public readonly rig: ObsidianFuryRig;
  public readonly animator: ObsidianFuryAnimator;
  public readonly vfx: ObsidianVfx;
  public onShoulderMissileFire?: () => void;
  public onMissileHitCheck?: MissileHitTest = undefined;

  private readonly rootMesh: Mesh;
  private readonly visualOffset: TransformNode;
  private armorLightMask: RawTexture | null = null;
  private readonly maskReadyPromise: Promise<void>;
  private readonly tmpMoveDir = new Vector3();

  constructor(rootMesh: Mesh, visualOffset: TransformNode, meshes: AbstractMesh[], skeleton: Skeleton) {
    this.rootMesh = rootMesh;
    this.visualOffset = visualOffset;
    this.meshes = meshes;
    for (const m of this.meshes) {
      m.isPickable = false;
    }
    this.skeleton = skeleton;
    this.rig = new ObsidianFuryRig(this.skeleton);
    this.animator = new ObsidianFuryAnimator(this.rig);
    this.rootMesh.computeWorldMatrix(true);
    this.visualOffset.computeWorldMatrix(true);
    this.maskReadyPromise = this.tuneArmorReflections();
    this.vfx = new ObsidianVfx(this.rootMesh.getScene(), this.rig);

    this.animator.onMissileFire = () => {
      this.vfx.triggerMissileSalvo(this.rootMesh.rotation.y);
      this.onShoulderMissileFire?.();
    };
  }

  /**
   * Gives Obsidian Fury subtle gunmetal armor reflections without chrome washout,
   * and isolates HDR emissive glow strictly to its orange visor, chest vents, and armor lights.
   */
  private tuneArmorReflections(): Promise<void> {
    const tuned = new Set<PBRMaterial>();
    const maskPromises: Promise<void>[] = [];
    for (const m of this.meshes) {
      const mat = m.material;
      if (!(mat instanceof PBRMaterial) || tuned.has(mat)) continue;
      tuned.add(mat);

      if (mat.name === OBSIDIAN_MATERIALS.BLADE) {
        mat.metallic = 0.30;
        mat.roughness = 0.42;
        mat.environmentIntensity = 0.50;
        mat.directIntensity = 0.90;
      } else {
        mat.metallic = 0.22;
        mat.roughness = 0.48;
        mat.environmentIntensity = 0.45;
        mat.directIntensity = 0.85;
        maskPromises.push(this.applyOrangeVentEmissiveMask(mat));
      }
    }
    return Promise.all(maskPromises).then(() => undefined);
  }

  private applyOrangeVentEmissiveMask(mat: PBRMaterial): Promise<void> {
    const albedo = mat.albedoTexture;
    if (!albedo) return Promise.resolve();

    return new Promise<void>((resolve) => {
      const buildMask = (): void => {
        const { width, height } = albedo.getSize();
        if (width <= 0 || height <= 0) {
          resolve();
          return;
        }

        const pixelPromise = albedo.readPixels();
        if (!pixelPromise) {
          resolve();
          return;
        }

        void pixelPromise
          .then((raw) => {
            if (!raw || this.rootMesh.isDisposed()) return;
            const src = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
            if (src.length < width * height * 4) return;

            const step = Math.max(1, Math.ceil(Math.max(width, height) / 512));
            const outW = Math.max(1, Math.floor(width / step));
            const outH = Math.max(1, Math.floor(height / step));
            const mask = new Uint8Array(outW * outH * 4);

            for (let oy = 0; oy < outH; oy++) {
              const sy = oy * step;
              for (let ox = 0; ox < outW; ox++) {
                const sx = ox * step;
                const si = (sy * width + sx) * 4;
                const di = (oy * outW + ox) * 4;
                const r = src[si];
                const g = src[si + 1];
                const b = src[si + 2];
                // Isolate core glowing orange vents/visor/reactor lines while keeping dark armor & trim at 0
                const orangeExcess = r - b;
                if (r > 125 && orangeExcess > 65 && g < 210) {
                  const strength = Math.min(1, (orangeExcess - 65) / 100);
                  mask[di] = Math.round(r * strength);
                  mask[di + 1] = Math.round(g * strength * 0.85);
                  mask[di + 2] = Math.round(b * strength * 0.3);
                }
                mask[di + 3] = 255;
              }
            }

            const invertY = albedo instanceof Texture ? albedo.invertY : false;
            const maskTex = RawTexture.CreateRGBATexture(
              mask,
              outW,
              outH,
              this.rootMesh.getScene(),
              true,
              invertY,
              Constants.TEXTURE_TRILINEAR_SAMPLINGMODE
            );
            this.armorLightMask?.dispose();
            this.armorLightMask = maskTex;
            mat.emissiveTexture = maskTex;
            mat.emissiveColor = new Color3(0.95, 0.34, 0.05);
            mat.emissiveIntensity = 1.65;
          })
          .finally(resolve);
      };

      if (albedo.isReady()) {
        buildMask();
      } else if (albedo instanceof Texture) {
        albedo.onLoadObservable.addOnce(buildMask);
      } else {
        resolve();
      }
    });
  }

  public waitForReady(): Promise<void> {
    return this.maskReadyPromise;
  }

  public static async load(
    scene: Scene,
    options?: IObsidianFuryLoadOptions
  ): Promise<ObsidianFury> {
    const assetPath = options?.assetPath ?? "/assets/";
    const fileName = options?.fileName ?? OBSIDIAN_ASSET_FILE;
    const fullUrl = `${assetPath}${fileName}`;

    const result = await ImportMeshAsync(fullUrl, scene, {
      onProgress: (evt) => {
        if (evt.lengthComputable && options?.onProgress) {
          options.onProgress(Math.round((evt.loaded / evt.total) * 100));
        }
      },
    });

    if (result.skeletons.length === 0 || result.meshes.length === 0) {
      throw new Error(`[ObsidianFury] Failed to load skeleton/meshes from ${fileName}`);
    }

    // Outer gameplay root aligned to world Y=0 and -Z forward (matches GipsyDanger)
    const rootMesh = new Mesh("obsidianFuryRoot", scene);
    const visualOffset = new TransformNode("obsidianFuryVisualOffset", scene);
    visualOffset.parent = rootMesh;
    visualOffset.scaling.setAll(OBSIDIAN_SCALE_MULTIPLIER);
    visualOffset.rotation.y = OBSIDIAN_FACING_YAW_OFFSET;

    const glbRoot = result.meshes[0];
    glbRoot.parent = visualOffset;

    const childMeshes = result.meshes.slice(1);
    for (const m of childMeshes) {
      // Unskinned local bounds are ~0.85m before Puppet_00_18 100x skeleton scaling; skip frustum culling
      m.alwaysSelectAsActiveMesh = true;
    }

    const skeleton = result.skeletons[0];
    // Store 87 bone matrices in a float texture instead of 352 vertex uniform vectors
    skeleton.useTextureToStoreBoneMatrices = true;

    const orderedMeshes: AbstractMesh[] = [rootMesh, ...childMeshes];
    return new ObsidianFury(rootMesh, visualOffset, orderedMeshes, skeleton);
  }

  public getGlowMeshes(): Mesh[] {
    const meshes = this.vfx.getGlowMeshes();
    // Include armor meshes so GlowLayer both blooms the orange vent mask and writes depth to block enemy glow X-ray
    for (const m of this.meshes) {
      if (m instanceof Mesh && m !== this.rootMesh && m.getTotalVertices() > 0) {
        meshes.push(m);
      }
    }
    return meshes;
  }

  public update(deltaTime: number): void {
    this.animator.update(deltaTime);
    this.vfx.update(deltaTime, this.animator.missilePodWeight, this.onMissileHitCheck);
  }

  public triggerAttack(): void {
    this.animator.triggerAttack();
  }

  public triggerRangedAttack(): void {
    this.animator.triggerRangedAttack();
  }

  public toggleMissileMode(): boolean {
    return this.animator.toggleMissileMode();
  }

  public toggleRunMode(): boolean {
    return this.animator.toggleRunMode();
  }

  public get isRunMode(): boolean {
    return this.animator.isRunMode;
  }

  public get isMissileMode(): boolean {
    return this.animator.isMissileMode;
  }

  public setGuard(guarding: boolean): void {
    this.animator.setGuard(guarding);
  }

  public triggerDodge(dir: -1 | 1): void {
    this.animator.triggerDodge(dir);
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
    return this.rootMesh.position;
  }

  public get rotation(): Vector3 {
    return this.rootMesh.rotation;
  }

  public getFootWorldPosition(foot: "left" | "right"): Vector3 | null {
    const bone = foot === "left" ? this.rig.bones.lFoot : this.rig.bones.rFoot;
    return this.rig.getBoneWorldPosition(bone);
  }

  public getShoulderWorldPosition(side: "left" | "right"): Vector3 | null {
    const bone = side === "left" ? this.rig.bones.lShoulderPlate : this.rig.bones.rShoulderPlate;
    return this.rig.getBoneWorldPosition(bone);
  }

  public move(
    moveDir: Vector3,
    deltaTime: number,
    lockFacingYaw?: number,
    getElevation: GroundElevationResolver = getGroundElevation
  ): void {
    if (this.animator.isAttacking) return;

    if (this.animator.isDodging) {
      const yaw = this.rootMesh.rotation.y;
      const forwardX = -Math.sin(yaw);
      const forwardZ = -Math.cos(yaw);
      const rightX = forwardZ;
      const rightZ = -forwardX;
      const latStep = this.animator.dodgeDir * this.animator.dodgeVelocity * deltaTime;
      const newX = this.rootMesh.position.x + rightX * latStep;
      const newZ = this.rootMesh.position.z + rightZ * latStep;

      const elevation = getElevation(newX, newZ, this.rootMesh.position.y);
      if (!elevation.isBlocked) {
        this.rootMesh.position.x = elevation.resolvedX ?? newX;
        this.rootMesh.position.z = elevation.resolvedZ ?? newZ;
      }
      this.rootMesh.position.y = Scalar.Lerp(this.rootMesh.position.y, elevation.y, deltaTime * 8.0);
      this.animator.stairFactor = elevation.stairFactor;
      return;
    }

    if (this.animator.isGuarding) {
      const elevation = getElevation(this.rootMesh.position.x, this.rootMesh.position.z, this.rootMesh.position.y);
      this.rootMesh.position.y = Scalar.Lerp(this.rootMesh.position.y, elevation.y, deltaTime * 8.0);
      this.animator.stairFactor = elevation.stairFactor;
      return;
    }

    if (moveDir.lengthSquared() < 0.001) {
      if (this.animator.mode !== "idle") {
        this.animator.mode = "idle";
      }
      const elevation = getElevation(this.rootMesh.position.x, this.rootMesh.position.z, this.rootMesh.position.y);
      this.rootMesh.position.y = Scalar.Lerp(this.rootMesh.position.y, elevation.y, deltaTime * 8.0);
      this.animator.stairFactor = elevation.stairFactor;
      return;
    }

    if (lockFacingYaw !== undefined) {
      const rootYaw = this.rootMesh.rotation.y;
      const yawDiff = Math.atan2(Math.sin(lockFacingYaw - rootYaw), Math.cos(lockFacingYaw - rootYaw));
      this.rootMesh.rotation.y += yawDiff * Math.min(1, deltaTime * 12.0);

      const dir = this.tmpMoveDir.copyFrom(moveDir).normalize();
      const fwdDot = dir.x * (-Math.sin(lockFacingYaw)) + dir.z * (-Math.cos(lockFacingYaw));
      const rightDot = dir.x * (-Math.cos(lockFacingYaw)) + dir.z * Math.sin(lockFacingYaw);

      const isStrafe = Math.abs(rightDot) > Math.abs(fwdDot) + 0.1;
      const isForwardSprint = !isStrafe && fwdDot >= 0 && this.animator.isRunMode;

      if (isStrafe) {
        this.animator.walkDirection = 1;
        this.animator.setStrafeDirection(rightDot >= 0 ? 1 : -1);
      } else {
        this.animator.setStrafeDirection(0);
        this.animator.walkDirection = fwdDot >= 0 ? 1 : -1;
      }
      const targetMode: CharacterMode = isForwardSprint ? "run" : "walk";
      if (this.animator.mode !== targetMode) {
        this.animator.mode = targetMode;
      }

      const moveScale = isForwardSprint ? 1 : this.animator.getSideWalkMoveFactor();
      const baseSpeed = isForwardSprint ? 48.0 : this.animator.isRunMode ? 34.0 : 24.0;
      const newX = this.rootMesh.position.x + dir.x * baseSpeed * moveScale * deltaTime;
      const newZ = this.rootMesh.position.z + dir.z * baseSpeed * moveScale * deltaTime;
      const elevation = getElevation(newX, newZ, this.rootMesh.position.y);
      if (!elevation.isBlocked) {
        this.rootMesh.position.x = elevation.resolvedX ?? newX;
        this.rootMesh.position.z = elevation.resolvedZ ?? newZ;
      }
      this.rootMesh.position.y = Scalar.Lerp(this.rootMesh.position.y, elevation.y, deltaTime * 8.0);
      this.animator.stairFactor = elevation.stairFactor;
      return;
    }

    this.animator.setStrafeDirection(0);
    this.animator.walkDirection = 1;

    const targetYaw = Math.atan2(-moveDir.x, -moveDir.z);
    const rootYaw = this.rootMesh.rotation.y;
    const diff = Math.atan2(Math.sin(targetYaw - rootYaw), Math.cos(targetYaw - rootYaw));
    const moveMode: CharacterMode = this.animator.isRunMode ? "run" : "walk";
    const isMoving = this.animator.mode === "walk" || this.animator.mode === "run";
    const turnThreshold = isMoving ? 1.45 : 0.85;

    if (Math.abs(diff) > turnThreshold) {
      const dirSign = Math.abs(diff) > Math.PI - 0.05 ? 1 : Math.sign(diff);
      this.animator.setTurnDirection(dirSign);
      if (this.animator.mode !== "turn") {
        this.animator.mode = "turn";
      }
      const rootTurnRate = 3.50 * getTurnRootFactor(this.animator.turnTime);
      this.rootMesh.rotation.y += dirSign * Math.min(rootTurnRate * deltaTime, Math.abs(diff));

      const elevation = getElevation(this.rootMesh.position.x, this.rootMesh.position.z, this.rootMesh.position.y);
      this.rootMesh.position.y = Scalar.Lerp(this.rootMesh.position.y, elevation.y, deltaTime * 8.0);
      this.animator.stairFactor = elevation.stairFactor;
      return;
    }

    const steerSpeed = isMoving ? 5.8 : 9.5;
    this.rootMesh.rotation.y += Math.sign(diff) * Math.min(Math.abs(diff), deltaTime * steerSpeed);
    if (this.animator.mode !== moveMode) {
      this.animator.mode = moveMode;
    }

    const speed = moveMode === "run" ? 48.0 : 27.0;
    const yaw = this.rootMesh.rotation.y;
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);

    const newX = this.rootMesh.position.x + forwardX * speed * deltaTime;
    const newZ = this.rootMesh.position.z + forwardZ * speed * deltaTime;

    const elevation = getElevation(newX, newZ, this.rootMesh.position.y);
    if (!elevation.isBlocked) {
      this.rootMesh.position.x = elevation.resolvedX ?? newX;
      this.rootMesh.position.z = elevation.resolvedZ ?? newZ;
    }

    this.rootMesh.position.y = Scalar.Lerp(this.rootMesh.position.y, elevation.y, deltaTime * 8.0);
    this.animator.stairFactor = elevation.stairFactor;
  }

  public dispose(): void {
    this.armorLightMask?.dispose();
    this.armorLightMask = null;
    this.vfx.dispose();
    this.rootMesh.dispose(false, true);
    this.skeleton.dispose();
  }
}
