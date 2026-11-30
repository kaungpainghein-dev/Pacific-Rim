import type { Scene } from "@babylonjs/core/scene";
import type { Engine } from "@babylonjs/core/Engines/engine";

import type { CharacterId } from "../characters/characterManager";

export type ScreenId = "hangar" | "dev" | "game";

export interface IGameLaunchOptions {
  charId?: CharacterId;
  sectorId?: string;
  deployIntro?: boolean;
}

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

/**
 * Updates the #fps-counter HUD badge ~4x/sec using Babylon's smoothed engine FPS.
 */
export function createFpsDetector(engine: Engine): (deltaTime: number) => void {
  let elapsed = 0.25;
  return (deltaTime: number) => {
    elapsed += deltaTime;
    if (elapsed < 0.25) return;
    elapsed = 0;
    const el = document.getElementById("fps-counter");
    if (!el) return;
    const fps = Math.round(engine.getFps());
    el.textContent = `${fps} FPS`;
    el.style.color = fps >= 50 ? "#4ade80" : fps >= 30 ? "#facc15" : "#f87171";
  };
}
