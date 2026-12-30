import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Vector3 } from "@babylonjs/core/Maths/math";
import { SEAWALL_DECK_Y, WATER_SURFACE_Y, type IWorldEnvironment } from "./types";
import {
  createCityLayout,
  getActiveCityLayout,
  setActiveCityLayout,
  type IBuildingData,
  type ICityLayout,
} from "./cityLayout";
import { CityGridManager, getGroundElevation } from "./cityGrid";
import type { ICityMapConfig } from "./maps/cityMaps";
import { getCityMapConfig } from "./maps/cityMaps";
import { SkylineManager } from "./skyline";
import { TrafficManager } from "./traffic";

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Full-Width Harbor Slope & Randomized City Grid Arena Environment Host
 */
export class HarborWorld implements IWorldEnvironment {
  public readonly layout: ICityLayout;
  private cityGrid: CityGridManager;
  private skyline: SkylineManager;
  private traffic: TrafficManager;

  constructor(parts: {
    layout: ICityLayout;
    cityGrid: CityGridManager;
    skyline: SkylineManager;
    traffic: TrafficManager;
  }) {
    this.layout = parts.layout;
    this.cityGrid = parts.cityGrid;
    this.skyline = parts.skyline;
    this.traffic = parts.traffic;
  }

  /**
   * Builds world subsystems across separate animation frames so initial arena entry stays responsive.
   */
  public static async createAsync(
    scene: Scene,
    cityMap: ICityMapConfig,
    onStage?: (stage: string) => void
  ): Promise<HarborWorld> {
    const layout = createCityLayout(cityMap);
    setActiveCityLayout(layout);

    onStage?.("Harbor grid");
    const cityGrid = new CityGridManager(scene, layout, cityMap.atmosphere, cityMap.terrain);
    await yieldFrame();

    onStage?.("Skyline buildings");
    const skyline = await SkylineManager.createAsync(scene, layout, cityMap.atmosphere.isDaylight);
    await yieldFrame();

    onStage?.("City streets");
    const traffic = new TrafficManager(scene, layout);
    await yieldFrame();

    return new HarborWorld({ layout, cityGrid, skyline, traffic });
  }

  public getBuildingMeshes(): Mesh[] {
    return this.skyline.getBuildingMeshes();
  }

  public getGlowMeshes(): Mesh[] {
    return this.skyline.getGlowMeshes();
  }

  public getRecommendedBotSpawn(): { x: number; y: number; z: number } {
    return {
      x: this.layout.spawnPoint.x,
      y: SEAWALL_DECK_Y,
      z: this.layout.spawnPoint.z,
    };
  }

  public applyMeleeDamage(shockwavePos: Vector3, strength: number): number {
    return this.skyline.damageInRadius(
      shockwavePos.x,
      shockwavePos.z,
      24 + strength * 4,
      90 + strength * 20
    );
  }

  public getNearestBeamBuildingDist(muzzlePos: Vector3, aimDir: Vector3): number | null {
    return this.skyline.findNearestBuildingAlongRay(
      muzzlePos.x,
      muzzlePos.y,
      muzzlePos.z,
      aimDir.x,
      aimDir.y,
      aimDir.z,
      620,
      2.8
    );
  }

  public applyBeamDamage(
    muzzlePos: Vector3,
    aimDir: Vector3,
    damage: number = 260
  ): { hitDist: number | null; collapsed: boolean } {
    return this.skyline.damageAlongRay(
      muzzlePos.x,
      muzzlePos.y,
      muzzlePos.z,
      aimDir.x,
      aimDir.y,
      aimDir.z,
      620,
      2.8,
      damage
    );
  }

  public checkMissileHit(pos: Vector3): boolean {
    return this.skyline.hitTestMissile(pos.x, pos.y, pos.z, 3.0, 95);
  }

  /**
   * Swept 3D missile collision against buildings and sloped/water world surfaces.
   */
  public findMissileWorldHit(
    prevPos: Vector3,
    currPos: Vector3
  ): { kind: "building" | "ground" | "water"; hitT: number; hitPos: Vector3; building?: IBuildingData } | null {
    const bHit = this.skyline.findBuildingSegmentHit(prevPos, currPos, 3.0);

    // Sample terrain / water surface height across segment endpoints (works across flat, harbor & sloped maps)
    const waterSurfaceAt = (z: number) => (this.layout.hasHarbor && z > -45 ? WATER_SURFACE_Y : 0);
    const groundYPrev = Math.max(getGroundElevation(prevPos.x, prevPos.z, prevPos.y).y, waterSurfaceAt(prevPos.z));
    const groundYCurr = Math.max(getGroundElevation(currPos.x, currPos.z, currPos.y).y, waterSurfaceAt(currPos.z));

    let gHitT: number | null = null;
    if (currPos.y <= groundYCurr) {
      const denom = (prevPos.y - groundYPrev) - (currPos.y - groundYCurr);
      gHitT = Math.abs(denom) > 1e-4 ? Math.max(0, Math.min(1, (prevPos.y - groundYPrev) / denom)) : 1;
    }

    if (bHit && (gHitT === null || bHit.hitT <= gHitT)) {
      return {
        kind: "building",
        hitT: bHit.hitT,
        hitPos: Vector3.Lerp(prevPos, currPos, bHit.hitT),
        building: bHit.building,
      };
    }

    if (gHitT !== null) {
      const hitPos = Vector3.Lerp(prevPos, currPos, gHitT);
      const isWater =
        this.layout.hasHarbor &&
        hitPos.z > -45 &&
        getGroundElevation(hitPos.x, hitPos.z, hitPos.y).y < WATER_SURFACE_Y;
      return {
        kind: isWater ? "water" : "ground",
        hitT: gHitT,
        hitPos,
      };
    }

    return null;
  }

  public damageMissileBuilding(b: IBuildingData, damage: number = 95): boolean {
    return this.skyline.damageBuilding(b, damage);
  }

  public update(deltaTime: number): void {
    this.cityGrid.update(deltaTime);
    this.skyline.update(deltaTime);
    this.traffic.update(deltaTime);
  }

  public dispose(): void {
    if (getActiveCityLayout() === this.layout) {
      setActiveCityLayout(null);
    }
    this.cityGrid.dispose();
    this.skyline.dispose();
    this.traffic.dispose();
  }
}

export async function createHarborWorld(
  scene: Scene,
  cityMap: ICityMapConfig = getCityMapConfig()
): Promise<HarborWorld> {
  return HarborWorld.createAsync(scene, cityMap);
}
