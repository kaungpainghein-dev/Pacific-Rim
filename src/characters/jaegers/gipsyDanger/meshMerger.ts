import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { GIPSY_WEAPON_MESH_IDS } from "./modelMetaData";

// Meshes whose visibility or material is controlled independently at runtime
const MERGE_EXCLUDED_IDS = new Set<string>([
  ...GIPSY_WEAPON_MESH_IDS,
  "Object_203", // Gipsy-R-HandLight (glows during Plasma Cannon mode)
]);

/**
 * Merges Gipsy Danger meshes that share the same parent node, skeleton, and material
 * right after GLB load and before the first render frame, preserving rig bones and weapons.
 */
export function mergeGipsyMeshes(meshes: AbstractMesh[]): AbstractMesh[] {
  const groups = new Map<string, Mesh[]>();
  const kept: AbstractMesh[] = [];

  for (let i = 0; i < meshes.length; i++) {
    const m = meshes[i];
    // Preserve __root__ at index 0 and skip excluded, empty, or multi-material meshes
    if (
      i === 0 ||
      MERGE_EXCLUDED_IDS.has(m.name) ||
      !(m instanceof Mesh) ||
      m.getTotalVertices() === 0 ||
      m.subMeshes.length > 1
    ) {
      kept.push(m);
      continue;
    }

    const key = `${m.parent?.uniqueId ?? "none"}|${m.skeleton?.uniqueId ?? "none"}|${m.material?.uniqueId ?? "none"}`;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(m);
  }

  let groupIdx = 0;
  for (const group of groups.values()) {
    if (group.length < 2) {
      kept.push(group[0]);
      continue;
    }

    const sharedParent = group[0].parent;
    const sharedSkeleton = group[0].skeleton;
    const sharedMaterial = group[0].material;

    // Detach shared parent so MergeMeshes bakes transforms in parent-local space, not world space
    for (const m of group) m.parent = null;

    const merged = Mesh.MergeMeshes(group, true, true, undefined, false, false);
    if (!merged) {
      for (const m of group) {
        m.parent = sharedParent;
        kept.push(m);
      }
      continue;
    }

    merged.name = `gipsyMerged_${groupIdx++}`;
    merged.parent = sharedParent;
    merged.skeleton = sharedSkeleton;
    merged.material = sharedMaterial;
    // Merged skinned/animated bounds can lag behind extended limb poses
    merged.alwaysSelectAsActiveMesh = true;
    kept.push(merged);
  }

  console.info(`[GipsyDanger] Mesh merge: ${meshes.length} -> ${kept.length} meshes`);
  return kept;
}
