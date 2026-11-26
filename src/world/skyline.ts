import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector3, Vector4, Color3, Matrix, Quaternion } from "@babylonjs/core/Maths/math";
import { SEAWALL_DECK_Y } from "./types";

export class SkylineManager {
  private lowRise: Mesh;
  private midRise: Mesh;
  private highRise: Mesh;
  private material: StandardMaterial;
  private windowTexture: DynamicTexture;

  constructor(scene: Scene) {
    this.windowTexture = this.createWindowGridTexture(scene);

    this.material = new StandardMaterial("skylineTowerMat", scene);
    this.material.diffuseTexture = this.windowTexture;
    this.material.emissiveTexture = this.windowTexture;
    this.material.specularColor = new Color3(0.35, 0.45, 0.55);

    // 3 Archetypes: Exact Proportions (Width == Depth) with faceUV mapping:
    // Face 4 (Roof) points to (0, 0, 0.01, 0.01) dark concrete roof with 0 windows.
    const roofUV = new Vector4(0, 0, 0.01, 0.01);

    this.lowRise = MeshBuilder.CreateBox(
      "tower_lowRise",
      {
        width: 34,
        height: 58,
        depth: 34,
        faceUV: [
          new Vector4(0, 0, 2.0, 1.7),
          new Vector4(0, 0, 2.0, 1.7),
          new Vector4(0, 0, 2.0, 1.7),
          new Vector4(0, 0, 2.0, 1.7),
          roofUV,
          roofUV,
        ],
      },
      scene
    );
    this.lowRise.material = this.material;

    this.midRise = MeshBuilder.CreateBox(
      "tower_midRise",
      {
        width: 38,
        height: 98,
        depth: 38,
        faceUV: [
          new Vector4(0, 0, 2.0, 2.8),
          new Vector4(0, 0, 2.0, 2.8),
          new Vector4(0, 0, 2.0, 2.8),
          new Vector4(0, 0, 2.0, 2.8),
          roofUV,
          roofUV,
        ],
      },
      scene
    );
    this.midRise.material = this.material;

    this.highRise = MeshBuilder.CreateBox(
      "tower_highRise",
      {
        width: 42,
        height: 148,
        depth: 42,
        faceUV: [
          new Vector4(0, 0, 2.0, 4.2),
          new Vector4(0, 0, 2.0, 4.2),
          new Vector4(0, 0, 2.0, 4.2),
          new Vector4(0, 0, 2.0, 4.2),
          roofUV,
          roofUV,
        ],
      },
      scene
    );
    this.highRise.material = this.material;

    this.buildInstances();
    this.lowRise.freezeWorldMatrix();
    this.midRise.freezeWorldMatrix();
    this.highRise.freezeWorldMatrix();
    this.material.freeze();
  }

  private buildInstances(): void {
    const lowMatrices: number[] = [];
    const midMatrices: number[] = [];
    const highMatrices: number[] = [];
    const tempMat = new Matrix();
    const qIdentity = Quaternion.Identity();
    const vScale = new Vector3(1, 1, 1);

    const blockX = [-312, -208, -104, 104, 208, 312];
    const blockZ = [-104, -208, -312, -416];

    let seed = 77;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    blockX.forEach((bx) => {
      blockZ.forEach((bz) => {
        let archetype: "low" | "mid" | "high";
        let h: number;

        if (bz === -104) {
          archetype = rnd() > 0.4 ? "low" : "mid";
        } else if (bz === -208) {
          archetype = rnd() > 0.3 ? "mid" : "high";
        } else {
          archetype = rnd() > 0.2 ? "high" : "mid";
        }

        h = archetype === "low" ? 58 : archetype === "mid" ? 98 : 148;
        const posY = SEAWALL_DECK_Y + h / 2;
        const posX = bx + (rnd() - 0.5) * 12;
        const posZ = bz + (rnd() - 0.5) * 12;

        Matrix.ComposeToRef(vScale, qIdentity, new Vector3(posX, posY, posZ), tempMat);

        const target = archetype === "low" ? lowMatrices : archetype === "mid" ? midMatrices : highMatrices;
        for (let f = 0; f < 16; f++) {
          target.push(tempMat.m[f]);
        }
      });
    });

    this.lowRise.thinInstanceSetBuffer("matrix", new Float32Array(lowMatrices), 16);
    this.midRise.thinInstanceSetBuffer("matrix", new Float32Array(midMatrices), 16);
    this.highRise.thinInstanceSetBuffer("matrix", new Float32Array(highMatrices), 16);
    this.lowRise.thinInstanceEnablePicking = true;
    this.midRise.thinInstanceEnablePicking = true;
    this.highRise.thinInstanceEnablePicking = true;
  }

  public getBuildingMeshes(): Mesh[] {
    return [this.lowRise, this.midRise, this.highRise];
  }

  private createWindowGridTexture(scene: Scene): DynamicTexture {
    const tex = new DynamicTexture("skyscraperWindows", 512, scene, false);
    const ctx = tex.getContext();

    ctx.fillStyle = "#070b10";
    ctx.fillRect(0, 0, 512, 512);

    const cols = 6;
    const rows = 10;
    const cellW = 512 / cols;
    const cellH = 512 / rows;
    const windowH = cellH * 0.62;
    const windowW = cellW * 0.72;
    const padX = (cellW - windowW) / 2;
    const padY = cellH * 0.22;

    const officePalettes = [
      { tint: "rgba(255, 224, 153, " },
      { tint: "rgba(255, 209, 102, " },
      { tint: "rgba(226, 234, 252, " },
      { tint: "rgba(144, 224, 239, " },
    ];

    let seed = 2026;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    for (let r = 0; r < rows; r++) {
      const floorLit = rnd() > 0.35;
      const floorPalette = officePalettes[Math.floor(rnd() * officePalettes.length)];
      let inCluster = false;
      let clusterLength = 0;

      for (let c = 0; c < cols; c++) {
        if (floorLit && !inCluster && rnd() > 0.38) {
          inCluster = true;
          clusterLength = 1 + Math.floor(rnd() * 3);
        }

        const x = c * cellW + padX;
        const y = r * cellH + padY;

        if (inCluster && clusterLength > 0) {
          clusterLength--;
          if (clusterLength <= 0) inCluster = false;

          const alpha = 0.60 + rnd() * 0.38;
          ctx.fillStyle = floorPalette.tint + alpha + ")";
          ctx.fillRect(x, y, windowW, windowH);

          ctx.fillStyle = "rgba(10, 16, 24, 0.4)";
          ctx.fillRect(x, y + windowH * 0.48, windowW, 2);
        } else {
          ctx.fillStyle = "rgba(22, 32, 45, 0.55)";
          ctx.fillRect(x, y, windowW, windowH);
        }
      }

      ctx.fillStyle = "#0c131c";
      ctx.fillRect(0, r * cellH, 512, 3);
    }

    tex.update();
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    return tex;
  }

  public dispose(): void {
    this.lowRise.dispose();
    this.midRise.dispose();
    this.highRise.dispose();
    this.material.dispose();
    this.windowTexture.dispose();
  }
}
