import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3, Color3 } from "@babylonjs/core/Maths/math";
import { WATER_SURFACE_Y } from "./types";

interface IActiveRipple {
  mesh: Mesh;
  active: boolean;
  x: number;
  z: number;
  radius: number;
  maxRadius: number;
  speed: number;
  initialAlpha: number;
}

export class WaterRippleManager {
  private ripplePool: IActiveRipple[] = [];
  private nextRippleIndex: number = 0;
  private material: StandardMaterial;

  constructor(scene: Scene) {
    this.material = new StandardMaterial("rippleRingMat", scene);
    this.material.diffuseColor = new Color3(0.55, 0.80, 1.0);
    this.material.emissiveColor = new Color3(0.15, 0.40, 0.65);
    this.material.specularColor = new Color3(0.8, 0.9, 1.0);
    this.material.alpha = 0.0;

    for (let i = 0; i < 6; i++) {
      const ring = MeshBuilder.CreateTorus(
        `waterRipple_${i}`,
        { diameter: 1.0, thickness: 0.06, tessellation: 24 },
        scene
      );
      ring.position.set(0, WATER_SURFACE_Y + 0.05, 0);
      ring.material = this.material;
      ring.isPickable = false;
      ring.setEnabled(false);

      this.ripplePool.push({
        mesh: ring,
        active: false,
        x: 0,
        z: 0,
        radius: 1,
        maxRadius: 40,
        speed: 36,
        initialAlpha: 0.85,
      });
    }
  }

  public trigger(worldPos: Vector3, intensity: number = 1.0): void {
    const ripple = this.ripplePool[this.nextRippleIndex];
    this.nextRippleIndex = (this.nextRippleIndex + 1) % this.ripplePool.length;

    ripple.active = true;
    ripple.x = worldPos.x;
    ripple.z = worldPos.z;
    ripple.radius = 2.0 * intensity;
    ripple.maxRadius = Math.min(65.0, 32.0 * intensity);
    ripple.speed = 32.0 + intensity * 6.0;
    ripple.initialAlpha = Math.min(1.0, 0.75 + intensity * 0.15);

    ripple.mesh.position.set(ripple.x, WATER_SURFACE_Y + 0.05, ripple.z);
    ripple.mesh.scaling.set(ripple.radius, 1, ripple.radius);
    ripple.mesh.visibility = ripple.initialAlpha;
    ripple.mesh.setEnabled(true);
  }

  public update(deltaTime: number): void {
    for (const ripple of this.ripplePool) {
      if (!ripple.active) continue;

      ripple.radius += ripple.speed * deltaTime;
      const progress = ripple.radius / ripple.maxRadius;

      if (progress >= 1.0) {
        ripple.active = false;
        ripple.mesh.setEnabled(false);
      } else {
        ripple.mesh.scaling.set(ripple.radius, 1, ripple.radius);
        ripple.mesh.visibility = ripple.initialAlpha * (1.0 - progress);
      }
    }
  }

  public dispose(): void {
    this.ripplePool.forEach((r) => r.mesh.dispose());
    this.ripplePool = [];
    this.material.dispose();
  }
}
