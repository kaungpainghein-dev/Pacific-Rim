import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ImportMeshAsync } from "@babylonjs/core/Loading/sceneLoader";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector3, Color3, Matrix, Quaternion } from "@babylonjs/core/Maths/math";
import { getGraphicsPreset } from "../ui/sharedUi";
import { SEAWALL_DECK_Y } from "./types";
import {
  BUILDING_VARIANT_IDS,
  BUILDING_VARIANT_SPECS,
  type BuildingVariantId,
} from "./buildingKitMetaData";
import {
  rayHitsBuilding3D,
  type IBuildingData,
  type ICityLayout,
} from "./cityLayout";

interface IDustPuff {
  mesh: Mesh;
  startX: number;
  startY: number;
  startZ: number;
  vx: number;
  vy: number;
  vz: number;
  startScale: number;
  endScale: number;
  maxAlpha: number;
  delay: number;
}

interface IDebrisChunk {
  mesh: Mesh;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  rz: number;
}

interface ICollapseEffect {
  active: boolean;
  building: IBuildingData | null;
  proxyRoot: TransformNode;
  puffs: IDustPuff[];
  chunks: IDebrisChunk[];
  elapsed: number;
  duration: number;
  tiltX: number;
  tiltZ: number;
}

interface IVariantGroup {
  meshes: Mesh[];
  glowMeshes: Mesh[];
  buffer: Float32Array;
  count: number;
  bucketBuffers?: Float32Array[];
  instanceBucket?: Array<{ meshIdx: number; slot: number }>;
}

const COLLAPSE_POOL_SIZE = 4;
const PUFFS_PER_COLLAPSE = 20;
const CHUNKS_PER_COLLAPSE = 12;
const PROCEDURAL_BUILDING_TEXTURES: readonly string[] = [
  "/assets/buildings/building1.jpeg",
  "/assets/buildings/building2.jpeg",
  "/assets/buildings/building3.jpeg",
  "/assets/buildings/buidling4.jpeg",
];

export class SkylineManager {
  private readonly layout: ICityLayout;
  private readonly variantGroups: Record<BuildingVariantId, IVariantGroup>;
  private readonly allBuildingMeshes: Mesh[] = [];
  private readonly glowMeshes: Mesh[] = [];
  private readonly variantMaterials: Material[] = [];
  private rubbleMesh: Mesh;
  private contactAoMesh: Mesh;
  private contactAoMaterial: StandardMaterial;
  private contactAoTexture: DynamicTexture;
  private beaconMesh: Mesh;
  private beaconMaterial: StandardMaterial;
  private proxyMaterial: StandardMaterial;
  private rubbleMaterial: StandardMaterial;
  private dustMaterial: StandardMaterial;
  private chunkMaterial: StandardMaterial;
  private dustTexture: DynamicTexture;
  private windowEmissiveTexture: DynamicTexture;
  private readonly extraTextures: Texture[];
  private readonly isDaylight: boolean;
  private beaconTime: number = 0;

  private rubbleBuffer: Float32Array;
  private contactAoBuffer: Float32Array;
  private beaconBuffer: Float32Array;
  private readonly collapsePool: ICollapseEffect[] = [];
  private nextPoolIdx: number = 0;

  private readonly tmpMat = new Matrix();
  private readonly tmpScale = new Vector3();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly qIdentity = Quaternion.Identity();

  private constructor(
    scene: Scene,
    layout: ICityLayout,
    variantGroups: Record<BuildingVariantId, IVariantGroup>,
    variantMaterials: Material[],
    windowEmissiveTexture: DynamicTexture,
    extraTextures: Texture[] = [],
    isDaylight: boolean = false
  ) {
    this.layout = layout;
    this.variantGroups = variantGroups;
    this.variantMaterials = variantMaterials;
    this.windowEmissiveTexture = windowEmissiveTexture;
    this.extraTextures = extraTextures;
    this.isDaylight = isDaylight;

    for (const id of BUILDING_VARIANT_IDS) {
      for (const m of this.variantGroups[id].meshes) {
        this.allBuildingMeshes.push(m);
      }
      for (const m of this.variantGroups[id].glowMeshes) {
        this.glowMeshes.push(m);
      }
    }

    this.proxyMaterial = new StandardMaterial("collapseProxyMat", scene);
    this.proxyMaterial.diffuseColor = new Color3(0.14, 0.16, 0.20);
    this.proxyMaterial.specularColor = new Color3(0.18, 0.22, 0.28);
    this.proxyMaterial.maxSimultaneousLights = 5;
    this.proxyMaterial.freeze();

    // Pooled crushed-rubble slab revealed once a building collapses
    this.rubbleMaterial = new StandardMaterial("skylineRubbleMat", scene);
    this.rubbleMaterial.diffuseColor = new Color3(0.10, 0.11, 0.13);
    this.rubbleMaterial.specularColor = new Color3(0.08, 0.10, 0.12);
    this.rubbleMaterial.emissiveColor = new Color3(0.04, 0.015, 0.005);

    this.rubbleMesh = MeshBuilder.CreateBox("tower_rubble", { width: 1, height: 2.2, depth: 1 }, scene);
    this.rubbleMesh.material = this.rubbleMaterial;
    this.rubbleMesh.isPickable = false;

    this.contactAoTexture = this.createContactAoTexture(scene);
    this.contactAoMaterial = new StandardMaterial("buildingContactAoMat", scene);
    this.contactAoMaterial.disableLighting = true;
    this.contactAoMaterial.diffuseColor = Color3.Black();
    this.contactAoMaterial.specularColor = Color3.Black();
    this.contactAoMaterial.diffuseTexture = this.contactAoTexture;
    this.contactAoMaterial.opacityTexture = this.contactAoTexture;
    this.contactAoMaterial.alphaMode = Constants.ALPHA_COMBINE;
    this.contactAoMaterial.zOffset = -4;
    this.contactAoMaterial.zOffsetUnits = -4;
    this.contactAoMesh = MeshBuilder.CreateGround("buildingContactAo", { width: 1, height: 1, subdivisions: 1 }, scene);
    this.contactAoMesh.material = this.contactAoMaterial;
    this.contactAoMesh.isPickable = false;

    this.beaconMaterial = new StandardMaterial("aviationBeaconMat", scene);
    this.beaconMaterial.disableLighting = true;
    this.beaconMaterial.diffuseColor = Color3.Black();
    this.beaconMaterial.specularColor = Color3.Black();
    this.beaconMaterial.emissiveColor = new Color3(0.95, 0.12, 0.10);
    this.beaconMesh = MeshBuilder.CreateSphere("aviationBeacon", { diameter: 1.5, segments: 8 }, scene);
    this.beaconMesh.material = this.beaconMaterial;
    this.beaconMesh.isPickable = false;
    if (this.isDaylight) {
      this.beaconMesh.setEnabled(false);
    } else {
      this.glowMeshes.push(this.beaconMesh);
    }

    this.dustTexture = this.createDustPuffTexture(scene);
    this.dustMaterial = new StandardMaterial("collapseDustMat", scene);
    this.dustMaterial.diffuseTexture = this.dustTexture;
    this.dustMaterial.opacityTexture = this.dustTexture;
    this.dustMaterial.emissiveColor = new Color3(0.06, 0.065, 0.075);
    this.dustMaterial.specularColor = Color3.Black();
    this.dustMaterial.backFaceCulling = false;
    this.dustMaterial.alphaMode = Constants.ALPHA_COMBINE;

    this.chunkMaterial = new StandardMaterial("collapseChunkMat", scene);
    this.chunkMaterial.diffuseColor = new Color3(0.16, 0.17, 0.20);
    this.chunkMaterial.specularColor = new Color3(0.10, 0.10, 0.12);

    for (let i = 0; i < COLLAPSE_POOL_SIZE; i++) {
      // Clone the real normalized building parts BEFORE thinInstanceSetBuffer so collapses show the actual building
      const proxyRoot = new TransformNode(`collapseProxy_${i}`, scene);
      for (let p = 0; p < this.allBuildingMeshes.length; p++) {
        const src = this.allBuildingMeshes[p];
        const partClone = src.clone(`collapseProxy_${i}_p${p}`, proxyRoot, true);
        if (partClone) {
          partClone.material = src.material;
          partClone.isPickable = false;
        }
      }
      proxyRoot.setEnabled(false);

      const puffs: IDustPuff[] = [];
      for (let p = 0; p < PUFFS_PER_COLLAPSE; p++) {
        const puffMesh = MeshBuilder.CreatePlane(`collapsePuff_${i}_${p}`, { size: 1.0 }, scene);
        puffMesh.material = this.dustMaterial;
        puffMesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
        puffMesh.isPickable = false;
        puffMesh.setEnabled(false);
        puffs.push({
          mesh: puffMesh,
          startX: 0,
          startY: 0,
          startZ: 0,
          vx: 0,
          vy: 0,
          vz: 0,
          startScale: 10,
          endScale: 34,
          maxAlpha: 0.85,
          delay: 0,
        });
      }

      const chunks: IDebrisChunk[] = [];
      for (let c = 0; c < CHUNKS_PER_COLLAPSE; c++) {
        const chunkMesh = MeshBuilder.CreateBox(
          `collapseChunk_${i}_${c}`,
          { width: 3.2, height: 2.2, depth: 3.8 },
          scene
        );
        chunkMesh.material = this.chunkMaterial;
        chunkMesh.isPickable = false;
        chunkMesh.setEnabled(false);
        chunks.push({ mesh: chunkMesh, vx: 0, vy: 0, vz: 0, rx: 0, rz: 0 });
      }

      this.collapsePool.push({
        active: false,
        building: null,
        proxyRoot,
        puffs,
        chunks,
        elapsed: 0,
        duration: 2.4,
        tiltX: 0,
        tiltZ: 0,
      });
    }

    this.rubbleBuffer = new Float32Array(Math.max(1, this.layout.buildings.length) * 16);
    this.contactAoBuffer = new Float32Array(Math.max(1, this.layout.buildings.length) * 16);
    this.beaconBuffer = new Float32Array(Math.max(1, this.layout.buildings.length) * 16);

    this.buildInstances();
    for (const m of this.allBuildingMeshes) {
      m.freezeWorldMatrix();
    }
    this.rubbleMesh.freezeWorldMatrix();
    this.contactAoMesh.freezeWorldMatrix();
    this.beaconMesh.freezeWorldMatrix();
    this.rubbleMaterial.maxSimultaneousLights = 5;
    this.rubbleMaterial.freeze();
    for (const mat of this.variantMaterials) {
      if ("maxSimultaneousLights" in mat) (mat as StandardMaterial).maxSimultaneousLights = 5;
      // Don't freeze materials whose external photo Texture hasn't finished loading yet
      const stdMat = mat as StandardMaterial;
      const tex = stdMat.diffuseTexture;
      if (tex instanceof Texture && !tex.isReady()) {
        tex.onLoadObservable.addOnce(() => {
          if (!this.allBuildingMeshes[0]?.isDisposed()) stdMat.freeze();
        });
      } else {
        mat.freeze();
      }
    }
  }

  /**
   * Loads both GLB building kits, normalizes them into unit bottom-centered templates,
   * merges sub-meshes by material, and builds thin-instanced skyline groups.
   */
  public static async createAsync(
    scene: Scene,
    layout: ICityLayout,
    isDaylight: boolean = false
  ): Promise<SkylineManager> {
    const counts: Record<BuildingVariantId, number> = { modern: 0 };
    for (const b of layout.buildings) {
      counts[b.variantId]++;
    }

    const isLow = getGraphicsPreset() === "low";
    const windowEmissiveTexture = SkylineManager.createOccupiedWindowEmissiveTex(scene);
    const loaded = await Promise.all(
      BUILDING_VARIANT_IDS.map((id) =>
        isLow
          ? SkylineManager.createProceduralVariant(scene, id, isDaylight)
          : SkylineManager.loadNormalizedVariant(scene, id, windowEmissiveTexture, isDaylight)
      )
    );

    const variantGroups = {} as Record<BuildingVariantId, IVariantGroup>;
    const variantMaterials: Material[] = [];
    const extraTextures: Texture[] = [];
    for (let i = 0; i < BUILDING_VARIANT_IDS.length; i++) {
      const id = BUILDING_VARIANT_IDS[i];
      const item = loaded[i];
      variantGroups[id] = {
        meshes: item.meshes,
        glowMeshes: item.glowMeshes,
        buffer: new Float32Array(Math.max(1, counts[id]) * 16),
        count: 0,
      };
      variantMaterials.push(...item.materials);
      if (item.textures) extraTextures.push(...item.textures);
    }

    return new SkylineManager(
      scene,
      layout,
      variantGroups,
      variantMaterials,
      windowEmissiveTexture,
      extraTextures,
      isDaylight
    );
  }

  /**
   * Lightweight 12-tri procedural skyscraper for mobile matching modern_building.glb's night facade:
   * steel columns/spandrels, scattered ceiling-lit white office windows, bright lobby strip, concrete roof.
   */
  private static async createProceduralVariant(
    scene: Scene,
    variantId: BuildingVariantId,
    isDaylight: boolean = false
  ): Promise<{ meshes: Mesh[]; glowMeshes: Mesh[]; materials: Material[]; textures: Texture[] }> {
    const size = 512;
    const roofBandPx = 30;
    const lobbyTopPx = 486;

    const albedoTex = new DynamicTexture(`bldg_${variantId}_proc_albedo`, size, scene, true);
    const emisTex = new DynamicTexture(`bldg_${variantId}_proc_emis`, size, scene, true);
    const aCtx = albedoTex.getContext();
    const eCtx = emisTex.getContext();

    // Roof & structural frame: bright concrete/steel for daylight, dark gunmetal for night
    aCtx.fillStyle = isDaylight ? "#a8afb6" : "#171c24";
    aCtx.fillRect(0, 0, size, size);
    eCtx.fillStyle = "#000000";
    eCtx.fillRect(0, 0, size, size);

    aCtx.fillStyle = isDaylight ? "#9ca5ae" : "#222934";
    aCtx.fillRect(0, roofBandPx, size, size - roofBandPx);

    const cols = 12;
    const floors = 24;
    const bodyH = lobbyTopPx - roofBandPx;
    const cellW = size / cols;
    const cellH = bodyH / floors;

    let seed = 4177;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    for (let f = 0; f < floors; f++) {
      const y = roofBandPx + f * cellH;
      // Floor-band ledge highlight
      aCtx.fillStyle = isDaylight ? "#c2c9d0" : "#364050";
      aCtx.fillRect(0, y, size, 2);

      const floorBias = Math.abs(Math.sin(f * 12.9898 + 131) * 43758.5453) % 1;
      const litChance = floorBias > 0.72 ? 0.52 : floorBias < 0.22 ? 0.14 : 0.30;

      for (let c = 0; c < cols; c++) {
        const x = c * cellW;
        const padX = 4;
        const padTop = 4;
        const padBot = 3;
        const wx = x + padX;
        const wy = y + padTop;
        const ww = cellW - padX * 2;
        const wh = cellH - padTop - padBot;

        // Vertical structural column highlight edge
        aCtx.fillStyle = isDaylight ? "#b2bac2" : "#2f3846";
        aCtx.fillRect(x, y, 2, cellH);

        if (isDaylight) {
          // Daylight reflective sky-blue glass (no artificial lit office interiors)
          const tint = rnd() * 0.15;
          const gGrad = aCtx.createLinearGradient(0, wy, 0, wy + wh);
          gGrad.addColorStop(0.0, tint > 0.08 ? "#8db8de" : "#7ca8d0");
          gGrad.addColorStop(0.55, "#5c86ad");
          gGrad.addColorStop(1.0, "#436a8f");
          aCtx.fillStyle = gGrad;
          aCtx.fillRect(wx, wy, ww, wh);
        } else {
          const isLit = rnd() < litChance;
          if (isLit) {
            const grad = aCtx.createLinearGradient(0, wy, 0, wy + wh);
            grad.addColorStop(0.0, "#f5f8fc");
            grad.addColorStop(0.28, "#cdd8e6");
            grad.addColorStop(0.68, "#455060");
            grad.addColorStop(1.0, "#121822");
            aCtx.fillStyle = grad;
            aCtx.fillRect(wx, wy, ww, wh);

            const eGrad = eCtx.createLinearGradient(0, wy, 0, wy + wh);
            eGrad.addColorStop(0.0, "#ffffff");
            eGrad.addColorStop(0.22, "#dfe7f0");
            eGrad.addColorStop(0.55, "#4c5664");
            eGrad.addColorStop(1.0, "#080c12");
            eCtx.fillStyle = eGrad;
            eCtx.fillRect(wx, wy, ww, wh);
          } else {
            const dGrad = aCtx.createLinearGradient(0, wy, 0, wy + wh);
            dGrad.addColorStop(0.0, "#182234");
            dGrad.addColorStop(1.0, "#0a0f18");
            aCtx.fillStyle = dGrad;
            aCtx.fillRect(wx, wy, ww, wh);
          }
        }
      }
    }

    // Ground-floor lobby strip (glass in daylight, lit strip at night)
    aCtx.fillStyle = isDaylight ? "#6b8fb0" : "#eef4fc";
    aCtx.fillRect(0, lobbyTopPx + 3, size, size - lobbyTopPx - 5);
    eCtx.fillStyle = isDaylight ? "#000000" : "#e8f0ff";
    eCtx.fillRect(0, lobbyTopPx + 3, size, size - lobbyTopPx - 5);
    aCtx.fillStyle = isDaylight ? "#8e98a2" : "#1d2430";
    eCtx.fillStyle = "#000000";
    for (let c = 0; c <= cols; c++) {
      const px = c * cellW - 2;
      aCtx.fillRect(px, lobbyTopPx, 5, size - lobbyTopPx);
      eCtx.fillRect(px, lobbyTopPx, 5, size - lobbyTopPx);
    }

    albedoTex.update();
    emisTex.update();

    const wallVMax = 1 - roofBandPx / size;
    const makeProcBox = (name: string): Mesh => {
      const b = MeshBuilder.CreateBox(name, { width: 1, height: 1, depth: 1 }, scene);
      b.position.y = 0.5;
      b.bakeCurrentTransformIntoVertices();

      // Assign world-axis UVs directly so v=0 is always the ground lobby and u matches 46m/88m wall widths
      const positions = b.getVerticesData("position");
      const normals = b.getVerticesData("normal");
      const uvs = b.getVerticesData("uv");
      if (positions && normals && uvs) {
        const roofV = 1 - (roofBandPx * 0.5) / size;
        for (let i = 0; i < positions.length / 3; i++) {
          const px = positions[i * 3];
          const py = positions[i * 3 + 1];
          const pz = positions[i * 3 + 2];
          const nx = Math.abs(normals[i * 3]);
          const ny = Math.abs(normals[i * 3 + 1]);
          if (ny > 0.5) {
            uvs[i * 2] = 0.5;
            uvs[i * 2 + 1] = roofV;
          } else if (nx > 0.5) {
            // ±X walls span modelDepth (88m) -> full 12 columns
            uvs[i * 2] = pz + 0.5;
            uvs[i * 2 + 1] = py * wallVMax;
          } else {
            // ±Z walls span modelWidth (46m) -> 6 columns (same real-world bay width)
            uvs[i * 2] = (px + 0.5) * 0.5;
            uvs[i * 2 + 1] = py * wallVMax;
          }
        }
        b.setVerticesData("uv", uvs);
      }
      b.refreshBoundingInfo();
      b.isPickable = false;
      return b;
    };

    // In daylight procedural mode, give each facade photo its own dedicated Geometry (never clone() with thin instances)
    if (isDaylight) {
      const meshes: Mesh[] = [];
      const materials: Material[] = [];
      const textures: Texture[] = [albedoTex, emisTex];
      const loadPromises: Promise<void>[] = [];
      PROCEDURAL_BUILDING_TEXTURES.forEach((texUrl, idx) => {
        const m = makeProcBox(idx === 0 ? `bldg_${variantId}_proc` : `bldg_${variantId}_proc_${idx}`);
        const pMat = new StandardMaterial(`bldg_${variantId}_proc_photo_${idx}`, scene);
        const tex = new Texture(texUrl, scene, false, true);
        tex.wrapU = Texture.WRAP_ADDRESSMODE;
        tex.wrapV = Texture.CLAMP_ADDRESSMODE;
        if (!tex.isReady()) {
          loadPromises.push(
            new Promise<void>((resolve) => {
              tex.onLoadObservable.addOnce(() => resolve());
              Texture.WhenAllReady([tex], () => resolve());
            })
          );
        }
        pMat.diffuseTexture = tex;
        pMat.diffuseColor = new Color3(0.92, 0.94, 0.96);
        pMat.emissiveColor = Color3.Black();
        pMat.specularColor = new Color3(0.16, 0.19, 0.24);
        pMat.specularPower = 36;
        pMat.backFaceCulling = true;
        m.material = pMat;
        meshes.push(m);
        materials.push(pMat);
        textures.push(tex);
      });
      await Promise.all(loadPromises);
      return { meshes, glowMeshes: [], materials, textures };
    }

    const box = makeProcBox(`bldg_${variantId}_proc`);
    const mat = new StandardMaterial(`bldg_${variantId}_proc_mat`, scene);
    mat.diffuseTexture = albedoTex;
    mat.diffuseColor = new Color3(0.90, 0.94, 1.0);
    mat.emissiveTexture = emisTex;
    mat.emissiveColor = new Color3(0.95, 0.97, 1.0);
    mat.specularColor = new Color3(0.22, 0.28, 0.36);
    mat.specularPower = 48;
    mat.backFaceCulling = true;
    box.material = mat;

    return {
      meshes: [box],
      glowMeshes: [],
      materials: [mat],
      textures: [albedoTex, emisTex],
    };
  }

  private static async loadNormalizedVariant(
    scene: Scene,
    variantId: BuildingVariantId,
    windowEmissiveTexture: DynamicTexture,
    isDaylight: boolean = false
  ): Promise<{ meshes: Mesh[]; glowMeshes: Mesh[]; materials: Material[]; textures?: DynamicTexture[] }> {
    const spec = BUILDING_VARIANT_SPECS[variantId];
    const result = await ImportMeshAsync(`${spec.assetPath}${spec.fileName}`, scene);

    const isExcluded = (matName: string | undefined): boolean => {
      if (!matName) return false;
      return spec.excludedMaterialPrefixes.some((p) => matName.startsWith(p));
    };

    const keptMeshes: Mesh[] = [];
    const discardedMeshes: Mesh[] = [];
    for (const raw of result.meshes) {
      if (!(raw instanceof Mesh) || raw.getTotalVertices() === 0) continue;
      if (isExcluded(raw.material?.name)) {
        discardedMeshes.push(raw);
      } else {
        keptMeshes.push(raw);
      }
    }

    // Bake world transforms into vertices so each mesh sits flat in world orientation before normalizing
    const minAll = new Vector3(Infinity, Infinity, Infinity);
    const maxAll = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const m of keptMeshes) {
      m.computeWorldMatrix(true);
      m.setParent(null);
      m.bakeCurrentTransformIntoVertices();
      m.refreshBoundingInfo();
      const bb = m.getBoundingInfo().boundingBox;
      minAll.minimizeInPlace(bb.minimum);
      maxAll.maximizeInPlace(bb.maximum);
    }

    // Dispose discarded nodes/props (e.g. Sumele_* figure) and empty glTF parents
    for (const m of discardedMeshes) {
      const mat = m.material;
      m.dispose(false, false);
      if (mat && !keptMeshes.some((k) => k.material === mat)) mat.dispose();
    }
    for (const n of result.transformNodes) {
      if (!n.isDisposed()) n.dispose(false, false);
    }
    for (const raw of result.meshes) {
      if (!keptMeshes.includes(raw as Mesh) && !raw.isDisposed()) {
        raw.dispose(false, false);
      }
    }

    const rawSize = maxAll.subtract(minAll);
    const invX = rawSize.x > 1e-4 ? 1 / rawSize.x : 1;
    const invY = rawSize.y > 1e-4 ? 1 / rawSize.y : 1;
    const invZ = rawSize.z > 1e-4 ? 1 / rawSize.z : 1;
    const centerX = (minAll.x + maxAll.x) * 0.5;
    const centerZ = (minAll.z + maxAll.z) * 0.5;

    // Normalize template so bottom-center sits at (0, 0, 0) and unit size is (1, 1, 1)
    const normMat = Matrix.Compose(
      new Vector3(invX, invY, invZ),
      Quaternion.Identity(),
      new Vector3(-centerX * invX, -minAll.y * invY, -centerZ * invZ)
    );

    const byMaterial = new Map<Material | null, Mesh[]>();
    const keptMaterials = new Set<Material>();
    for (const m of keptMeshes) {
      m.bakeTransformIntoVertices(normMat);
      m.isPickable = false;
      const mat = m.material ?? null;
      if (mat) keptMaterials.add(mat);
      const list = byMaterial.get(mat);
      if (list) list.push(m);
      else byMaterial.set(mat, [m]);
    }

    // Merge meshes sharing the same material to minimize thin-instanced draw calls
    const mergedMeshes: Mesh[] = [];
    const glowMeshes: Mesh[] = [];
    const allMats = new Set<Material>(keptMaterials);
    let partIdx = 0;

    const glassMatName = "window.001";

    for (const [mat, group] of byMaterial) {
      let part: Mesh | null;
      if (group.length > 1) {
        part = Mesh.MergeMeshes(group, true, true, undefined, false, false);
      } else {
        part = group[0];
      }
      if (!part) continue;

      if (!isDaylight && mat && mat.name === glassMatName && mat instanceof PBRMaterial) {
        const split = SkylineManager.splitGlassLitUnlit(part, scene, variantId, mat, windowEmissiveTexture);
        if (split) {
          part.dispose(false, false);
          allMats.delete(mat);
          mat.dispose();
          allMats.add(split.unlitMat);
          allMats.add(split.litMat);
          mergedMeshes.push(split.unlitMesh, split.litMesh);
          glowMeshes.push(split.litMesh);
          continue;
        }
      }

      part.name = `bldg_${variantId}_part${partIdx++}`;
      part.material = mat;
      part.isPickable = false;
      part.refreshBoundingInfo();
      mergedMeshes.push(part);
      if (!isDaylight && mat && variantId === "modern" && mat.name === "light.001") {
        glowMeshes.push(part);
      }
    }

    // Match glTF doubleSided flags; in daylight preserve the model's original PBR tone untouched (only close night emissives)
    for (const mat of allMats) {
      mat.backFaceCulling = false;
      if (mat instanceof PBRMaterial) {
        mat.twoSidedLighting = true;
        if (isDaylight) {
          if (mat.name === "window.001" || mat.name === "light.001") {
            mat.emissiveTexture = null;
            mat.emissiveColor = Color3.Black();
            mat.emissiveIntensity = 0;
          }
          continue;
        }
        mat.environmentIntensity = 0.45;
        mat.directIntensity = 0.45;
        if (mat.name === "metal.001") {
          // Override glTF default metallic=1.0 (mirror chrome) so spotlights never blow steel into solid white
          mat.metallic = 0.35;
          mat.roughness = 0.62;
          mat.directIntensity = 0.42;
        } else if (mat.name === "light.001") {
          // Ground lobby light strip
          mat.emissiveColor = new Color3(0.95, 0.97, 1.0);
          mat.emissiveIntensity = 1.6;
          mat.directIntensity = 0.85;
        } else if (mat.name === "Concrete.001") {
          mat.roughness = 0.86;
        } else if (mat.name === "GREY.001") {
          mat.roughness = 0.68;
        }
      }
    }

    return { meshes: mergedMeshes, glowMeshes, materials: Array.from(allMats) };
  }

  /**
   * Splits a single window glass mesh into scattered ~32% lit panes and ~68% dark reflective panes
   * by spatial cell hash (works regardless of UV range, including residential's raw world UVs).
   */
  private static splitGlassLitUnlit(
    source: Mesh,
    scene: Scene,
    variantId: BuildingVariantId,
    baseMat: PBRMaterial,
    windowEmissiveTexture: DynamicTexture
  ): { unlitMesh: Mesh; litMesh: Mesh; unlitMat: PBRMaterial; litMat: PBRMaterial } | null {
    const positions = source.getVerticesData("position");
    const normals = source.getVerticesData("normal");
    const uvs = source.getVerticesData("uv");
    const indices = source.getIndices();
    if (!positions || !indices || indices.length < 3) return null;

    const triCount = Math.floor(indices.length / 3);
    const parent = new Int32Array(triCount);
    for (let t = 0; t < triCount; t++) parent[t] = t;
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a: number, b: number): void => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[ra] = rb;
    };

    // Group triangles sharing quantized positions so both triangles of a window quad stay together
    const vertToTri = new Map<string, number>();
    for (let t = 0; t < triCount; t++) {
      for (let k = 0; k < 3; k++) {
        const vi = indices[t * 3 + k] * 3;
        const key = `${Math.round(positions[vi] * 2000)},${Math.round(positions[vi + 1] * 2000)},${Math.round(positions[vi + 2] * 2000)}`;
        const prev = vertToTri.get(key);
        if (prev !== undefined) union(t, prev);
        else vertToTri.set(key, t);
      }
    }

    // Accumulate each window component's center and hash once per full pane
    const compSum = new Map<number, [number, number, number, number]>();
    for (let t = 0; t < triCount; t++) {
      const r = find(t);
      const i0 = indices[t * 3] * 3;
      const i1 = indices[t * 3 + 1] * 3;
      const i2 = indices[t * 3 + 2] * 3;
      const cx = (positions[i0] + positions[i1] + positions[i2]) / 3;
      const cy = (positions[i0 + 1] + positions[i1 + 1] + positions[i2 + 1]) / 3;
      const cz = (positions[i0 + 2] + positions[i1 + 2] + positions[i2 + 2]) / 3;
      const entry = compSum.get(r);
      if (entry) {
        entry[0] += cx;
        entry[1] += cy;
        entry[2] += cz;
        entry[3]++;
      } else {
        compSum.set(r, [cx, cy, cz, 1]);
      }
    }

    const litComp = new Map<number, boolean>();
    const seedOffset = 131;
    const floorBins = 28;
    const bayBins = 22;
    for (const [r, [sx, sy, sz, count]] of compSum) {
      const cx = sx / count;
      const cy = sy / count;
      const cz = sz / count;
      const fx = Math.floor((cx + 0.5) * bayBins);
      const fy = Math.floor(cy * floorBins);
      const fz = Math.floor((cz + 0.5) * bayBins);
      const floorHash = Math.abs(Math.sin(fy * 12.9898 + seedOffset) * 43758.5453) % 1;
      const paneHash = Math.abs(Math.sin(fx * 78.233 + fy * 37.719 + fz * 19.37 + seedOffset) * 43758.5453) % 1;
      const threshold = floorHash > 0.72 ? 0.52 : floorHash < 0.22 ? 0.14 : 0.30;
      litComp.set(r, paneHash < threshold);
    }

    const litIdx: number[] = [];
    const unlitIdx: number[] = [];
    for (let t = 0; t < triCount; t++) {
      const i0 = indices[t * 3];
      const i1 = indices[t * 3 + 1];
      const i2 = indices[t * 3 + 2];
      if (litComp.get(find(t))) {
        litIdx.push(i0, i1, i2);
      } else {
        unlitIdx.push(i0, i1, i2);
      }
    }

    if (litIdx.length === 0 || unlitIdx.length === 0) return null;

    const makeSubMesh = (name: string, subIndices: number[]): Mesh => {
      const mesh = new Mesh(name, scene);
      const vd = new VertexData();
      vd.positions = positions;
      if (normals) vd.normals = normals;
      if (uvs) vd.uvs = uvs;
      vd.indices = subIndices;
      vd.applyToMesh(mesh);
      mesh.isPickable = false;
      mesh.refreshBoundingInfo();
      return mesh;
    };

    const unlitMat = baseMat.clone(`bldg_${variantId}_glass_unlit`) as PBRMaterial;
    unlitMat.albedoColor = new Color3(0.03, 0.05, 0.08);
    unlitMat.metallic = 0.12;
    unlitMat.roughness = 0.28;
    unlitMat.directIntensity = 0.35;
    unlitMat.environmentIntensity = 0.42;
    unlitMat.alpha = 0.94;
    unlitMat.emissiveTexture = null;
    unlitMat.emissiveColor = Color3.Black();
    unlitMat.emissiveIntensity = 0;

    const litMat = baseMat.clone(`bldg_${variantId}_glass_lit`) as PBRMaterial;
    litMat.roughness = 0.14;
    litMat.alpha = 0.96;
    litMat.emissiveColor = new Color3(0.95, 0.97, 1.0);
    litMat.emissiveIntensity = 1.05;
    litMat.emissiveTexture = windowEmissiveTexture;

    const unlitMesh = makeSubMesh(`bldg_${variantId}_glass_unlit`, unlitIdx);
    unlitMesh.material = unlitMat;
    const litMesh = makeSubMesh(`bldg_${variantId}_glass_lit`, litIdx);
    litMesh.material = litMat;

    return { unlitMesh, litMesh, unlitMat, litMat };
  }

  private buildInstances(): void {
    const zeroScale = new Vector3(0, 0, 0);

    for (let i = 0; i < this.layout.buildings.length; i++) {
      const b = this.layout.buildings[i];
      const group = this.variantGroups[b.variantId];
      const slot = group.count++;
      b.instanceIndex = slot;

      this.tmpScale.set(b.modelWidth, b.height, b.modelDepth);
      Quaternion.RotationYawPitchRollToRef(b.rotY, 0, 0, this.tmpQuat);
      this.tmpPos.set(b.cx, SEAWALL_DECK_Y, b.cz);
      Matrix.ComposeToRef(this.tmpScale, this.tmpQuat, this.tmpPos, this.tmpMat);
      const off = slot * 16;
      for (let f = 0; f < 16; f++) group.buffer[off + f] = this.tmpMat.m[f];

      // Rubble slab starts hidden (zero scale) until collapse completes
      this.tmpPos.set(b.cx, SEAWALL_DECK_Y + 0.6, b.cz);
      Matrix.ComposeToRef(zeroScale, this.qIdentity, this.tmpPos, this.tmpMat);
      const rOff = b.id * 16;
      for (let f = 0; f < 16; f++) this.rubbleBuffer[rOff + f] = this.tmpMat.m[f];

      // Ground contact AO skirt sitting just above the sidewalk pad top (SEAWALL_DECK_Y + 0.24)
      this.tmpScale.set(b.width * 1.24, 1, b.depth * 1.24);
      this.tmpPos.set(b.cx, SEAWALL_DECK_Y + 0.26, b.cz);
      Matrix.ComposeToRef(this.tmpScale, this.qIdentity, this.tmpPos, this.tmpMat);
      for (let f = 0; f < 16; f++) this.contactAoBuffer[rOff + f] = this.tmpMat.m[f];

      // Red aviation warning beacon atop tall towers (>= 122m)
      if (b.height >= 122) {
        this.tmpScale.set(1, 1, 1);
        this.tmpPos.set(b.cx, SEAWALL_DECK_Y + b.height + 1.4, b.cz);
        Matrix.ComposeToRef(this.tmpScale, this.qIdentity, this.tmpPos, this.tmpMat);
      } else {
        Matrix.ComposeToRef(zeroScale, this.qIdentity, this.tmpPos, this.tmpMat);
      }
      for (let f = 0; f < 16; f++) this.beaconBuffer[rOff + f] = this.tmpMat.m[f];
    }

    for (const id of BUILDING_VARIANT_IDS) {
      const group = this.variantGroups[id];
      if (group.count > 0) {
        const isProceduralSplit =
          this.isDaylight &&
          group.meshes.length === PROCEDURAL_BUILDING_TEXTURES.length &&
          group.meshes.every((m) => m.name.includes("_proc"));
        if (isProceduralSplit) {
          // Randomly assign each building to exactly one of the 4 facade textures and track (meshIdx, slot) for collapse hiding
          const buckets: number[][] = group.meshes.map(() => []);
          const instanceBucket: Array<{ meshIdx: number; slot: number }> = [];
          for (let i = 0; i < group.count; i++) {
            const pick = Math.floor(Math.random() * group.meshes.length);
            const dst = buckets[pick];
            const slot = dst.length / 16;
            instanceBucket.push({ meshIdx: pick, slot });
            const off = i * 16;
            for (let f = 0; f < 16; f++) dst.push(group.buffer[off + f]);
          }
          const bucketBuffers = buckets.map((arr) => new Float32Array(arr));
          group.bucketBuffers = bucketBuffers;
          group.instanceBucket = instanceBucket;
          group.meshes.forEach((m, idx) => {
            if (bucketBuffers[idx].length > 0) {
              m.thinInstanceSetBuffer("matrix", bucketBuffers[idx], 16, false);
              m.thinInstanceRefreshBoundingInfo(true);
              m.alwaysSelectAsActiveMesh = true;
              m.thinInstanceEnablePicking = true;
            } else {
              m.setEnabled(false);
            }
          });
        } else {
          for (const m of group.meshes) {
            m.thinInstanceSetBuffer("matrix", group.buffer, 16, false);
            m.thinInstanceEnablePicking = true;
          }
        }
      } else {
        for (const m of group.meshes) {
          m.setEnabled(false);
        }
      }
    }

    if (this.layout.buildings.length > 0) {
      this.rubbleMesh.thinInstanceSetBuffer("matrix", this.rubbleBuffer, 16, false);
      this.contactAoMesh.thinInstanceSetBuffer("matrix", this.contactAoBuffer, 16, false);
      this.beaconMesh.thinInstanceSetBuffer("matrix", this.beaconBuffer, 16, false);
    } else {
      this.rubbleMesh.setEnabled(false);
      this.contactAoMesh.setEnabled(false);
      this.beaconMesh.setEnabled(false);
    }
  }

  public getBuildingMeshes(): Mesh[] {
    return this.allBuildingMeshes;
  }

  public getGlowMeshes(): Mesh[] {
    return this.glowMeshes;
  }

  /**
   * Applies area impact damage (melee shockwave / slam) to buildings overlapping radius around (x, z).
   * Returns count of buildings destroyed by this hit.
   */
  public damageInRadius(x: number, z: number, radius: number, damage: number): number {
    let destroyedCount = 0;
    const touchedVariants = new Set<BuildingVariantId>();

    for (const b of this.layout.buildings) {
      if (b.destroyed) continue;
      const closestX = Math.max(b.cx - b.halfW, Math.min(x, b.cx + b.halfW));
      const closestZ = Math.max(b.cz - b.halfD, Math.min(z, b.cz + b.halfD));
      const dx = x - closestX;
      const dz = z - closestZ;
      if (dx * dx + dz * dz <= radius * radius) {
        b.hp -= damage;
        if (b.hp <= 0) {
          this.collapseBuilding(b, touchedVariants);
          destroyedCount++;
        }
      }
    }

    this.flushVariantBuffers(touchedVariants);
    return destroyedCount;
  }

  /**
   * Returns the distance to the nearest intact building intersected along the ray, or null if clear.
   */
  public findNearestBuildingAlongRay(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    beamRadius: number
  ): number | null {
    let bestDist = Infinity;
    for (const b of this.layout.buildings) {
      if (b.destroyed) continue;
      const hitDist = rayHitsBuilding3D(b, ox, oy, oz, dx, dy, dz, maxDist, beamRadius);
      if (hitDist !== null && hitDist < bestDist) {
        bestDist = hitDist;
      }
    }
    return Number.isFinite(bestDist) ? bestDist : null;
  }

  /**
   * Finds only the single nearest intact building along the beam ray and damages it (no penetration).
   */
  public damageAlongRay(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    beamRadius: number,
    damage: number
  ): { hitDist: number | null; collapsed: boolean } {
    let bestBuilding: IBuildingData | null = null;
    let bestDist = Infinity;

    for (const b of this.layout.buildings) {
      if (b.destroyed) continue;
      const hitDist = rayHitsBuilding3D(b, ox, oy, oz, dx, dy, dz, maxDist, beamRadius);
      if (hitDist !== null && hitDist < bestDist) {
        bestDist = hitDist;
        bestBuilding = b;
      }
    }

    if (!bestBuilding) return { hitDist: null, collapsed: false };

    bestBuilding.hp -= damage;
    let collapsed = false;
    if (bestBuilding.hp <= 0) {
      const touched = new Set<BuildingVariantId>();
      this.collapseBuilding(bestBuilding, touched);
      this.flushVariantBuffers(touched);
      collapsed = true;
    }

    return { hitDist: bestDist, collapsed };
  }

  /**
   * Swept 3D segment check for a projectile against intact buildings, returning nearest building + normalized hitT.
   */
  public findBuildingSegmentHit(
    prevPos: { x: number; y: number; z: number },
    currPos: { x: number; y: number; z: number },
    radius: number
  ): { building: IBuildingData; hitT: number } | null {
    const dx = currPos.x - prevPos.x;
    const dy = currPos.y - prevPos.y;
    const dz = currPos.z - prevPos.z;
    const segLen = Math.hypot(dx, dy, dz);
    if (segLen < 1e-5) {
      for (const b of this.layout.buildings) {
        if (b.destroyed) continue;
        if (
          currPos.x >= b.cx - b.halfW - radius &&
          currPos.x <= b.cx + b.halfW + radius &&
          currPos.z >= b.cz - b.halfD - radius &&
          currPos.z <= b.cz + b.halfD + radius &&
          currPos.y >= b.baseY &&
          currPos.y <= b.baseY + b.height + radius
        ) {
          return { building: b, hitT: 0 };
        }
      }
      return null;
    }

    const ux = dx / segLen;
    const uy = dy / segLen;
    const uz = dz / segLen;
    let bestB: IBuildingData | null = null;
    let bestDist = Infinity;

    for (const b of this.layout.buildings) {
      if (b.destroyed) continue;
      const dist = rayHitsBuilding3D(b, prevPos.x, prevPos.y, prevPos.z, ux, uy, uz, segLen, radius);
      if (dist !== null && dist < bestDist) {
        bestDist = dist;
        bestB = b;
      }
    }
    return bestB ? { building: bestB, hitT: bestDist / segLen } : null;
  }

  /**
   * Applies damage to a single building and collapses it if HP hits zero.
   */
  public damageBuilding(b: IBuildingData, damage: number): boolean {
    if (b.destroyed) return false;
    b.hp -= damage;
    if (b.hp <= 0) {
      const touched = new Set<BuildingVariantId>();
      this.collapseBuilding(b, touched);
      this.flushVariantBuffers(touched);
      return true;
    }
    return false;
  }

  /**
   * Checks a projectile position against intact buildings and damages/collapses on impact.
   */
  public hitTestMissile(x: number, y: number, z: number, radius: number, damage: number): boolean {
    const hit = this.findBuildingSegmentHit({ x, y, z }, { x, y, z }, radius);
    if (!hit) return false;
    this.damageBuilding(hit.building, damage);
    return true;
  }

  private collapseBuilding(b: IBuildingData, touchedVariants: Set<BuildingVariantId>): void {
    b.destroyed = true;
    b.hp = 0;

    // Zero out scale in the matching thinInstance buffer (shared buffer or split procedural bucket) so the building vanishes immediately
    const group = this.variantGroups[b.variantId];
    this.tmpPos.set(b.cx, SEAWALL_DECK_Y - 500, b.cz);
    this.tmpScale.set(0, 0, 0);
    Matrix.ComposeToRef(this.tmpScale, this.qIdentity, this.tmpPos, this.tmpMat);
    const bucketInfo = group.instanceBucket?.[b.instanceIndex];
    if (group.bucketBuffers && bucketInfo) {
      const targetBuf = group.bucketBuffers[bucketInfo.meshIdx];
      const bOff = bucketInfo.slot * 16;
      for (let f = 0; f < 16; f++) targetBuf[bOff + f] = this.tmpMat.m[f];
    } else {
      const off = b.instanceIndex * 16;
      for (let f = 0; f < 16; f++) group.buffer[off + f] = this.tmpMat.m[f];
    }
    touchedVariants.add(b.variantId);
    const rOff = b.id * 16;
    for (let f = 0; f < 16; f++) {
      this.contactAoBuffer[rOff + f] = this.tmpMat.m[f];
      this.beaconBuffer[rOff + f] = this.tmpMat.m[f];
    }
    if (this.layout.buildings.length > 0) {
      this.contactAoMesh.thinInstanceBufferUpdated("matrix");
      this.beaconMesh.thinInstanceBufferUpdated("matrix");
    }

    // Activate pooled collapsing proxy + dust ring
    const fx = this.collapsePool[this.nextPoolIdx];
    this.nextPoolIdx = (this.nextPoolIdx + 1) % this.collapsePool.length;
    if (fx.active && fx.building) {
      this.revealRubble(fx.building);
    }

    fx.active = true;
    fx.building = b;
    fx.elapsed = 0;
    fx.tiltX = (b.id % 2 === 0 ? 1 : -1) * 0.16;
    fx.tiltZ = (b.id % 3 === 0 ? 1 : -1) * 0.14;

    fx.proxyRoot.scaling.set(b.modelWidth, b.height, b.modelDepth);
    fx.proxyRoot.position.set(b.cx, SEAWALL_DECK_Y, b.cz);
    fx.proxyRoot.rotation.set(0, b.rotY, 0);
    // For split procedural buckets, show only the proxy child matching this building's facade texture
    const proxyChildren = fx.proxyRoot.getChildMeshes(false);
    for (let p = 0; p < proxyChildren.length; p++) {
      proxyChildren[p].setEnabled(bucketInfo ? p === bucketInfo.meshIdx : true);
    }
    fx.proxyRoot.setEnabled(true);

    // Tight demolition smoke constrained within half the building footprint & height, climbing vertically
    fx.puffs.forEach((p, idx) => {
      const angle = (idx / fx.puffs.length) * Math.PI * 2 + (idx % 3) * 0.45;
      const isBase = idx < 8;
      const spreadX = isBase ? b.halfW * 0.52 : b.halfW * 0.28;
      const spreadZ = isBase ? b.halfD * 0.52 : b.halfD * 0.28;
      p.startX = b.cx + Math.cos(angle) * spreadX;
      p.startZ = b.cz + Math.sin(angle) * spreadZ;
      p.startY = SEAWALL_DECK_Y + (isBase ? 4 + (idx % 3) * 3 : 8 + ((idx - 8) / 11) * (b.height * 0.42));
      const outSpeed = isBase ? 7 + (idx % 3) * 3 : 2 + (idx % 3) * 2;
      p.vx = Math.cos(angle) * outSpeed;
      p.vz = Math.sin(angle) * outSpeed;
      p.vy = isBase ? 12 + (idx % 3) * 4 : 22 + (idx % 4) * 5;
      p.startScale = isBase ? 11 : 9;
      p.endScale = isBase ? 22 + (idx % 3) * 3 : 17 + (idx % 3) * 3;
      p.maxAlpha = isBase ? 0.88 : 0.78;
      p.delay = isBase ? (idx % 3) * 0.07 : 0.06 + (idx - 8) * 0.055;
      p.mesh.position.set(p.startX, p.startY, p.startZ);
      p.mesh.scaling.set(p.startScale, p.startScale, p.startScale);
      p.mesh.visibility = 0;
      p.mesh.setEnabled(true);
    });

    fx.chunks.forEach((c, idx) => {
      const angle = (idx / fx.chunks.length) * Math.PI * 2 + 0.25;
      c.mesh.position.set(
        b.cx + Math.cos(angle) * b.halfW * 0.55,
        SEAWALL_DECK_Y + 8 + (idx % 4) * 9,
        b.cz + Math.sin(angle) * b.halfD * 0.55
      );
      c.mesh.rotation.set(idx * 0.6, idx * 0.9, idx * 0.4);
      const scale = 0.8 + (idx % 3) * 0.55;
      c.mesh.scaling.set(scale, scale, scale);
      const speed = 18 + (idx % 4) * 7;
      c.vx = Math.cos(angle) * speed;
      c.vz = Math.sin(angle) * speed;
      c.vy = 20 + (idx % 5) * 6;
      c.rx = (idx % 2 === 0 ? 1 : -1) * 4.5;
      c.rz = (idx % 3 === 0 ? 1 : -1) * 3.8;
      c.mesh.setEnabled(true);
    });
  }

  private revealRubble(b: IBuildingData): void {
    this.tmpScale.set(b.width, 1, b.depth);
    this.tmpPos.set(b.cx, SEAWALL_DECK_Y + 0.9, b.cz);
    Matrix.ComposeToRef(this.tmpScale, this.qIdentity, this.tmpPos, this.tmpMat);
    const rOff = b.id * 16;
    for (let f = 0; f < 16; f++) this.rubbleBuffer[rOff + f] = this.tmpMat.m[f];
    if (this.layout.buildings.length > 0) {
      this.rubbleMesh.thinInstanceBufferUpdated("matrix");
    }
  }

  private flushVariantBuffers(touched: Set<BuildingVariantId>): void {
    if (touched.size === 0) return;
    for (const id of touched) {
      for (const m of this.variantGroups[id].meshes) {
        m.thinInstanceBufferUpdated("matrix");
      }
    }
  }

  public update(deltaTime: number): void {
    this.beaconTime += deltaTime;
    const pulse = Math.sin(this.beaconTime * 2.8) > 0.35 ? 1.0 : 0.12;
    this.beaconMaterial.emissiveColor.set(pulse * 0.95, pulse * 0.11, pulse * 0.09);

    for (const fx of this.collapsePool) {
      if (!fx.active || !fx.building) continue;
      fx.elapsed += deltaTime;
      const t = Math.min(1, fx.elapsed / fx.duration);
      const b = fx.building;

      const dropT = Math.min(1, fx.elapsed / 1.35);
      const dropEase = dropT * dropT;
      if (dropT < 1) {
        fx.proxyRoot.position.y = SEAWALL_DECK_Y - dropEase * (b.height + 6.0);
        fx.proxyRoot.rotation.set(fx.tiltX * dropT, b.rotY, fx.tiltZ * dropT);
      } else if (fx.proxyRoot.isEnabled()) {
        fx.proxyRoot.setEnabled(false);
        this.revealRubble(b);
      }

      for (const p of fx.puffs) {
        const age = fx.elapsed - p.delay;
        if (age <= 0) continue;
        const pDur = Math.max(0.5, fx.duration - p.delay);
        const pt = Math.min(1, age / pDur);
        const drag = 1 - pt * 0.45;
        p.mesh.position.set(
          p.startX + p.vx * age * drag,
          p.startY + p.vy * age * (1 - pt * 0.35),
          p.startZ + p.vz * age * drag
        );
        const s = p.startScale + (p.endScale - p.startScale) * Math.sqrt(pt);
        p.mesh.scaling.set(s, s, s);
        const fadeIn = Math.min(1, age / 0.14);
        p.mesh.visibility = p.maxAlpha * fadeIn * (1 - pt * pt);
      }

      for (const c of fx.chunks) {
        if (c.mesh.position.y > SEAWALL_DECK_Y + 0.6 || c.vy > 0) {
          c.vy -= 42 * deltaTime;
          c.mesh.position.x += c.vx * deltaTime;
          c.mesh.position.y = Math.max(SEAWALL_DECK_Y + 0.6, c.mesh.position.y + c.vy * deltaTime);
          c.mesh.position.z += c.vz * deltaTime;
          c.mesh.rotation.x += c.rx * deltaTime;
          c.mesh.rotation.z += c.rz * deltaTime;
        }
        c.mesh.visibility = t > 0.72 ? Math.max(0, (1 - t) / 0.28) : 1;
      }

      if (t >= 1) {
        fx.active = false;
        fx.proxyRoot.setEnabled(false);
        for (const p of fx.puffs) p.mesh.setEnabled(false);
        for (const c of fx.chunks) c.mesh.setEnabled(false);
        fx.building = null;
      }
    }
  }

  private static createOccupiedWindowEmissiveTex(scene: Scene): DynamicTexture {
    const size = 256;
    const tex = new DynamicTexture("buildingWindowEmisTex", size, scene, false);
    const ctx = tex.getContext();

    // High-contrast white single-pane ceiling light (no Y-flip so bright lamp sits at top of glTF UV0)
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0.0, "#ffffff");
    grad.addColorStop(0.18, "#dfe7f0");
    grad.addColorStop(0.45, "#4c5664");
    grad.addColorStop(0.78, "#121822");
    grad.addColorStop(1.0, "#080c12");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Subtle soft darkening at left/right edges for recessed room depth
    const sideGrad = ctx.createLinearGradient(0, 0, size, 0);
    sideGrad.addColorStop(0.0, "rgba(0, 0, 0, 0.62)");
    sideGrad.addColorStop(0.16, "rgba(0, 0, 0, 0.0)");
    sideGrad.addColorStop(0.84, "rgba(0, 0, 0, 0.0)");
    sideGrad.addColorStop(1.0, "rgba(0, 0, 0, 0.62)");
    ctx.fillStyle = sideGrad;
    ctx.fillRect(0, 0, size, size);

    tex.update(false);
    return tex;
  }

  private createContactAoTexture(scene: Scene): DynamicTexture {
    const size = 128;
    const tex = new DynamicTexture("buildingContactAoTex", size, scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, size, size);

    // Rectangular-soft edge fade so building bases cast crisp grounded contact darkening
    const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.22, size * 0.5, size * 0.5, size * 0.5);
    grad.addColorStop(0.0, "rgba(0, 0, 0, 0.72)");
    grad.addColorStop(0.65, "rgba(0, 0, 0, 0.42)");
    grad.addColorStop(1.0, "rgba(0, 0, 0, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    tex.update();
    tex.hasAlpha = true;
    return tex;
  }

  private createDustPuffTexture(scene: Scene): DynamicTexture {
    const tex = new DynamicTexture("collapseDustPuffTex", 128, scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, 128, 128);
    // Overlapping soft charcoal-concrete lobes create volumetric billowing smoke
    const lobes = [
      [64, 64, 52],
      [44, 56, 34],
      [84, 58, 34],
      [58, 42, 32],
      [68, 82, 32],
    ];
    for (const [cx, cy, r] of lobes) {
      const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
      grad.addColorStop(0, "rgba(74, 78, 86, 0.88)");
      grad.addColorStop(0.55, "rgba(44, 48, 56, 0.58)");
      grad.addColorStop(1, "rgba(28, 32, 38, 0.0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    tex.update();
    tex.hasAlpha = true;
    return tex;
  }

  public dispose(): void {
    for (const m of this.allBuildingMeshes) {
      m.dispose(false, false);
    }
    for (const mat of this.variantMaterials) {
      mat.dispose();
    }
    this.rubbleMesh.dispose();
    this.contactAoMesh.dispose();
    this.beaconMesh.dispose();
    for (const fx of this.collapsePool) {
      fx.proxyRoot.dispose();
      for (const p of fx.puffs) p.mesh.dispose();
      for (const c of fx.chunks) c.mesh.dispose();
    }
    this.contactAoMaterial.dispose();
    this.contactAoTexture.dispose();
    this.beaconMaterial.dispose();
    this.proxyMaterial.dispose();
    this.rubbleMaterial.dispose();
    this.dustMaterial.dispose();
    this.chunkMaterial.dispose();
    this.dustTexture.dispose();
    this.windowEmissiveTexture.dispose();
    for (const tex of this.extraTextures) {
      tex.dispose();
    }
  }
}
