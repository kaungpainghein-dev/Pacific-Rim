import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

export type CharacterMode = "idle" | "walk" | "punch" | "guard" | "turn";

export interface ICharacterAnimator {
  mode: CharacterMode;
  update(deltaTime: number): void;
  triggerAttack(): void;
  setGuard?(guarding: boolean): void;
}

export interface ICharacter {
  readonly meshes: AbstractMesh[];
  mode: CharacterMode;
  update(deltaTime: number): void;
  triggerAttack(): void;
  setGuard?(guarding: boolean): void;
  setMode?(mode: CharacterMode): void;
}
