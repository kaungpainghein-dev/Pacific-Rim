/**
 * Metadata registry for real GLB buildings used in the Hong Kong Harbor arena.
 * Raw ratios verified from glTF JSON chunks:
 * - modern_building.glb: W/H = 0.591, D/H = 0.956, W/D = 0.618 (62.8k tris, 8 mats)
 */

export type BuildingVariantId = "modern";

export interface IBuildingVariantSpec {
  readonly id: BuildingVariantId;
  readonly assetPath: string;
  readonly fileName: string;
  /** Short axis footprint (m) in world space */
  readonly shortFootprint: number;
  /** Long axis footprint (m) in world space */
  readonly longFootprint: number;
  /** Randomized height range (m) compared to ~88m Jaegers */
  readonly minHeight: number;
  readonly maxHeight: number;
  /** Exclude leftover detached/prop material prefixes from instancing */
  readonly excludedMaterialPrefixes: readonly string[];
}

export const BUILDING_VARIANT_SPECS: Record<BuildingVariantId, IBuildingVariantSpec> = {
  modern: {
    id: "modern",
    assetPath: "/assets/",
    fileName: "modern_building.glb",
    shortFootprint: 46,
    longFootprint: 88,
    minHeight: 102,
    maxHeight: 158,
    excludedMaterialPrefixes: ["white.003", "white.004"],
  },
};

export const BUILDING_VARIANT_IDS: readonly BuildingVariantId[] = ["modern"];
