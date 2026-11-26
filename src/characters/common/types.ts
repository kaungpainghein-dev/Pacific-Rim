import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import type { Vector3 } from "@babylonjs/core/Maths/math";

export type CharacterMode = "idle" | "walk" | "punch" | "guard" | "turn" | "dodge";

export interface CharacterGroundElevation {
  y: number;
  stairFactor: number;
  isBlocked: boolean;
}

export type GroundElevationResolver = (x: number, z: number, currentY?: number) => CharacterGroundElevation;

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
  readonly isAttacking?: boolean;
  readonly isGuarding?: boolean;
  readonly isDodging?: boolean;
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
  setMode?(mode: CharacterMode): void;
  dispose?(): void;
}
