import hongKongJson from "./hong-kong.json";
import tokyoJson from "./tokyo.json";

export type RgbTuple = [number, number, number];

export interface ICityAtmosphere {
  readonly isDaylight: boolean;
  readonly timeOfDay: string;
  readonly weather: string;
  readonly clearColor: RgbTuple;
  readonly fogColor: RgbTuple;
  readonly fogDensity: number;
  readonly environmentIntensity: number;
  readonly ambientIntensity: number;
  readonly ambientDiffuse: RgbTuple;
  readonly ambientGround: RgbTuple;
  readonly keyIntensity: number;
  readonly keyColor: RgbTuple;
  readonly keyDirection: RgbTuple;
  readonly rimIntensity: number;
  readonly rimColor: RgbTuple;
  readonly exposure: number;
  readonly contrast: number;
  readonly rain: boolean;
  readonly lightning: boolean;
  readonly streetLamps: boolean;
  readonly searchLights: boolean;
}

export interface ICityTerrain {
  readonly hasHarbor: boolean;
  readonly hasContainers: boolean;
  readonly hasGrass: boolean;
  readonly hasMountains: boolean;
}

export interface ICityMapConfig {
  readonly id: string;
  readonly name: string;
  readonly grid: {
    readonly cols: number;
    readonly rows: number;
    readonly cellSize: number;
    readonly cells: number[][];
  };
  readonly buildingHeight: {
    readonly min: number;
    readonly max: number;
  };
  readonly spawnPoint: {
    readonly row: number;
    readonly col: number;
  };
  readonly terrain?: ICityTerrain;
  readonly atmosphere: ICityAtmosphere;
}

function validateCityMap(raw: ICityMapConfig): ICityMapConfig {
  const { id, grid, buildingHeight, spawnPoint } = raw;
  if (grid.cells.length !== grid.rows) {
    throw new Error(`[CityMap:${id}] Expected ${grid.rows} rows, got ${grid.cells.length}`);
  }
  for (let r = 0; r < grid.rows; r++) {
    if (grid.cells[r].length !== grid.cols) {
      throw new Error(`[CityMap:${id}] Row ${r} expected ${grid.cols} cols, got ${grid.cells[r].length}`);
    }
  }
  if (buildingHeight.min <= 0 || buildingHeight.max < buildingHeight.min) {
    throw new Error(`[CityMap:${id}] Invalid buildingHeight range: ${buildingHeight.min}..${buildingHeight.max}`);
  }
  const spawnCell = grid.cells[spawnPoint.row]?.[spawnPoint.col];
  if (spawnCell === undefined || spawnCell === 0) {
    throw new Error(`[CityMap:${id}] spawnPoint (${spawnPoint.row},${spawnPoint.col}) is not walkable`);
  }
  return raw;
}

const CITY_MAPS: Readonly<Record<string, ICityMapConfig>> = {
  "hong-kong": validateCityMap(hongKongJson as unknown as ICityMapConfig),
  tokyo: validateCityMap(tokyoJson as unknown as ICityMapConfig),
};

export function hasCityMap(sectorId: string): boolean {
  return sectorId in CITY_MAPS;
}

export function getCityMapConfig(sectorId?: string): ICityMapConfig {
  if (sectorId && sectorId in CITY_MAPS) {
    return CITY_MAPS[sectorId];
  }
  return CITY_MAPS["hong-kong"];
}
