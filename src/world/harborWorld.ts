import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Vector3 } from "@babylonjs/core/Maths/math";
import type { IWorldEnvironment } from "./types";
import { CityGridManager } from "./cityGrid";
import { WaterRippleManager } from "./waterRipples";
import { SkylineManager } from "./skyline";
import { TrafficManager } from "./traffic";

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Split-Level Hong Kong Harbor Arena Environment Host
 */
export class HarborWorld implements IWorldEnvironment {
  private cityGrid: CityGridManager;
  private ripples: WaterRippleManager;
  private skyline: SkylineManager;
  private traffic: TrafficManager;

  constructor(
    sceneOrParts:
      | Scene
      | {
          cityGrid: CityGridManager;
          ripples: WaterRippleManager;
          skyline: SkylineManager;
          traffic: TrafficManager;
        }
  ) {
    if ("cityGrid" in sceneOrParts) {
      this.cityGrid = sceneOrParts.cityGrid;
      this.ripples = sceneOrParts.ripples;
      this.skyline = sceneOrParts.skyline;
      this.traffic = sceneOrParts.traffic;
    } else {
      this.cityGrid = new CityGridManager(sceneOrParts);
      this.ripples = new WaterRippleManager(sceneOrParts);
      this.skyline = new SkylineManager(sceneOrParts);
      this.traffic = new TrafficManager(sceneOrParts);
    }
  }

  /**
   * Builds world subsystems across separate animation frames so initial arena entry stays responsive.
   */
  public static async createAsync(scene: Scene, onStage?: (stage: string) => void): Promise<HarborWorld> {
    onStage?.("Harbor grid");
    const cityGrid = new CityGridManager(scene);
    await yieldFrame();

    onStage?.("Skyline towers");
    const skyline = new SkylineManager(scene);
    const ripples = new WaterRippleManager(scene);
    await yieldFrame();

    onStage?.("City streets");
    const traffic = new TrafficManager(scene);
    await yieldFrame();

    return new HarborWorld({ cityGrid, ripples, skyline, traffic });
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
