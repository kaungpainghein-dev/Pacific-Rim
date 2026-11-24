import type { Vector3 } from "@babylonjs/core/Maths/math.vector";

/**
 * Split-Level Hong Kong Harbor Arena Layout Constants
 */
export const SEABED_Y = 0.0;          // Jaeger boot resting plane
export const WATER_SURFACE_Y = 13.0;  // Coastal harbor water surface
export const SEAWALL_DECK_Y = 14.0;   // Elevated city dockyard and road plane
export const SEAWALL_Z = -45.0;       // Retaining wall boundary (Z >= -45 water, Z < -45 city)

export const BLOCK_SIZE = 80.0;       // City block width/depth
export const ROAD_WIDTH = 24.0;       // Avenue width
export const GRID_PITCH = 104.0;      // BLOCK_SIZE + ROAD_WIDTH

/**
 * World Environment Lifecycle Contract
 */
export interface IWorldEnvironment {
  update(deltaTime: number): void;
  triggerWaterRipple(worldPos: Vector3, intensity?: number): void;
  dispose(): void;
}
