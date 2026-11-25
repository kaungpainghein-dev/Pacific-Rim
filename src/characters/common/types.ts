import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

export type CharacterMode = "idle" | "walk" | "punch" | "guard" | "turn" | "dodge";

export interface ICharacterAnimator {
  mode: CharacterMode;
  isPlasmaMode?: boolean;
  update(deltaTime: number): void;
  triggerAttack(): void;
  setGuard?(guarding: boolean): void;
  triggerDodge?(dir: -1 | 1): void;
  togglePlasmaMode?(): boolean;
}

export interface ICharacter {
  readonly meshes: AbstractMesh[];
  mode: CharacterMode;
  isPlasmaMode?: boolean;
  update(deltaTime: number): void;
  triggerAttack(): void;
  setGuard?(guarding: boolean): void;
  triggerDodge?(dir: -1 | 1): void;
  togglePlasmaMode?(): boolean;
  setMode?(mode: CharacterMode): void;
}
