import type { Scene } from "@babylonjs/core/scene";

export type ScreenId = "dev" | "game";

/**
 * Common lifecycle interface for game screens/modes (Dev Sandbox vs Game Arena)
 */
export interface IGameScreen {
  readonly id: ScreenId;
  readonly scene: Scene;
  init(): Promise<void>;
  update(deltaTime: number): void;
  dispose(): void;
}
