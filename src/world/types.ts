import type { Vector3 } from "@babylonjs/core/Maths/math.vector";

/**
 * Split-Level Hong Kong Harbor Arena Layout Constants
 */
export const SEABED_Y = 0.0;             // Jaeger boot resting plane
export const WATER_SURFACE_Y = 13.0;     // Coastal harbor water surface
export const SEAWALL_DECK_Y = 14.0;      // Elevated city dockyard and road plane
export const SEAWALL_Z = -45.0;          // Crest where harbor ramp meets city deck (Z <= -45 city)
export const HARBOR_RAMP_START_Z = -10.0; // Toe of full-width harbor slope in seabed (Z > -10 flat basin)

export const GRID_CELL_SIZE = 48.0;      // Uniform road & building cell pitch (1 = road, 0 = building)
export const GRID_COLS = 13;             // X columns: [-312, +312]
export const GRID_ROWS = 10;             // Z rows starting behind SEAWALL_Z
export const JAEGER_COLLISION_RADIUS = 13.0;

/**
 * World Environment Lifecycle Contract
 */
export interface IWorldEnvironment {
  update(deltaTime: number): void;
  triggerWaterRipple(worldPos: Vector3, intensity?: number): void;
  dispose(): void;
}
