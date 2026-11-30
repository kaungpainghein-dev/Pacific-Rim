import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import type { Vector3 } from "@babylonjs/core/Maths/math";

export type CharacterMode = "idle" | "walk" | "run" | "punch" | "guard" | "turn" | "dodge" | "fall";

export interface ICharacterGroundElevation {
  y: number;
  stairFactor: number;
  isBlocked: boolean;
  resolvedX?: number;
  resolvedZ?: number;
}

export type GroundElevationResolver = (x: number, z: number, currentY?: number) => ICharacterGroundElevation;

export interface IAimCameraState {
  active: boolean;
  shoulderOffsetRight: number;
  shoulderOffsetUp: number;
  radiusLimit?: number;
  shoulderJointRight?: number;
  shoulderJointUp?: number;
}

export interface ICharacterAnimator {
  mode: CharacterMode;
  isPlasmaMode?: boolean;
  isAttacking?: boolean;
  isGuarding?: boolean;
  isDodging?: boolean;
  turnTime?: number;
  stairFactor?: number;
  walkDirection?: 1 | -1;
  onFootstepImpact?: (foot: "left" | "right") => void;
  update(deltaTime: number): void;
  triggerAttack(): void;
  triggerRangedAttack?(): void;
  setGuard?(guarding: boolean): void;
  triggerDodge?(dir: -1 | 1): void;
  setTurnDirection?(dir: number): void;
  setStrafeDirection?(dir: -1 | 0 | 1): void;
  setFallState?(phase: "hover" | "air" | "land", progress: number, airVelocity?: number): void;
  togglePlasmaMode?(): boolean;
}

export interface ICharacter {
  readonly meshes: AbstractMesh[];
  readonly skeleton: Skeleton;
  readonly animator: ICharacterAnimator;
  readonly position: Vector3;
  readonly rotation: Vector3;
  mode: CharacterMode;
  isPlasmaMode?: boolean;
  isMissileMode?: boolean;
  isRunMode?: boolean;
  readonly isAttacking?: boolean;
  readonly isGuarding?: boolean;
  readonly isDodging?: boolean;
  readonly isDodgeInvulnerable?: boolean;
  update(deltaTime: number): void;
  move(
    moveDir: Vector3,
    deltaTime: number,
    lockFacingYaw?: number,
    getElevation?: GroundElevationResolver
  ): void;
  triggerAttack(): void;
  triggerRangedAttack?(): void;
  setGuard?(guarding: boolean): void;
  triggerDodge?(dir: -1 | 1): void;
  togglePlasmaMode?(): boolean;
  toggleMissileMode?(): boolean;
  toggleRunMode?(): boolean;
  setMode?(mode: CharacterMode): void;
  getFootWorldPosition?(foot: "left" | "right"): Vector3 | null;
  getAimCameraState?(): IAimCameraState | null;
  setAimAngles?(blend: number, pitchOffset: number, yawOffset: number): void;
  getRangedMuzzleRay?(outPos: Vector3, outDir: Vector3): boolean;
  getActiveBeamRay?(outPos: Vector3, outDir: Vector3): boolean;
  setActiveBeamLength?(dist: number): void;
  getGlowMeshes?(): Mesh[];
  waitForReady?(): Promise<void>;
  dispose?(): void;
}
