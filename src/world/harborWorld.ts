import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Vector3 } from "@babylonjs/core/Maths/math";
import type { IWorldEnvironment } from "./types";
import { CityGridManager } from "./cityGrid";
import { WaterRippleManager } from "./waterRipples";
import { SkylineManager } from "./skyline";
import { TrafficManager } from "./traffic";

/**
 * Split-Level Hong Kong Harbor Arena Environment Host
 */
export class HarborWorld implements IWorldEnvironment {
  private cityGrid: CityGridManager;
  private ripples: WaterRippleManager;
  private skyline: SkylineManager;
  private traffic: TrafficManager;

  constructor(scene: Scene) {
    this.cityGrid = new CityGridManager(scene);
    this.ripples = new WaterRippleManager(scene);
    this.skyline = new SkylineManager(scene);
    this.traffic = new TrafficManager(scene);
  }

  public triggerWaterRipple(worldPos: Vector3, intensity: number = 1.0): void {
    this.ripples.trigger(worldPos, intensity);
  }

  public getBuildingMeshes(): Mesh[] {
    return this.skyline.getBuildingMeshes();
  }

  public update(deltaTime: number): void {
    this.cityGrid.update(deltaTime);
    this.ripples.update(deltaTime);
    this.traffic.update(deltaTime);
  }

  public dispose(): void {
    this.cityGrid.dispose();
    this.ripples.dispose();
    this.skyline.dispose();
    this.traffic.dispose();
  }
}

export function createHarborWorld(scene: Scene): HarborWorld {
  return new HarborWorld(scene);
}
