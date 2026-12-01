import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Light } from "@babylonjs/core/Lights/light";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { Color3, Vector3 } from "@babylonjs/core/Maths/math";

/**
 * Procedural Shatterdome bay: dark steel backdrop, drifting overhead cranes,
 * retracting shoulder gantry arms, and flashing red klaxon beacons.
 */
export class HangarBay {
  private readonly meshes: Mesh[] = [];
  private readonly materials: StandardMaterial[] = [];
  private readonly gantryLeft: Mesh;
  private readonly gantryRight: Mesh;
  private readonly bayLights: (PointLight | SpotLight)[] = [];
  private readonly klaxonLights: PointLight[] = [];
  private readonly klaxonMat: StandardMaterial;
  private readonly reactorLight: PointLight;

  constructor(scene: Scene) {
    const steelMat = new StandardMaterial("hangarSteelMat", scene);
    steelMat.diffuseColor = new Color3(0.15, 0.155, 0.16);
    steelMat.specularColor = new Color3(0.28, 0.28, 0.29);
    steelMat.specularPower = 36;
    steelMat.maxSimultaneousLights = 4;
    this.materials.push(steelMat);

    const trimMat = new StandardMaterial("hangarTrimMat", scene);
    trimMat.diffuseColor = new Color3(0.28, 0.29, 0.30);
    trimMat.specularColor = new Color3(0.42, 0.42, 0.44);
    trimMat.maxSimultaneousLights = 4;
    this.materials.push(trimMat);

    const klaxonMat = new StandardMaterial("hangarKlaxonMat", scene);
    klaxonMat.diffuseColor = new Color3(0.25, 0.04, 0.04);
    klaxonMat.emissiveColor = new Color3(0.12, 0.01, 0.01);
    this.klaxonMat = klaxonMat;
    this.materials.push(klaxonMat);

    const bulbMat = new StandardMaterial("hangarBulbMat", scene);
    bulbMat.diffuseColor = new Color3(0.95, 0.95, 0.94);
    bulbMat.emissiveColor = new Color3(0.96, 0.95, 0.92);
    this.materials.push(bulbMat);

    // Back bulkhead behind the Jaeger (+Z) and side structural ribs
    const backWall = MeshBuilder.CreateBox("hangarBackWall", { width: 140, height: 110, depth: 4 }, scene);
    backWall.position.set(0, 55, 36);
    backWall.material = steelMat;
    this.meshes.push(backWall);

    for (const x of [-42, -26, 26, 42]) {
      const pillar = MeshBuilder.CreateBox("hangarPillar", { width: 4.5, height: 105, depth: 8 }, scene);
      pillar.position.set(x, 52, 24);
      pillar.material = trimMat;
      this.meshes.push(pillar);
    }

    // Overhead ceiling beams & angled Shatterdome floodlights aimed at the Jaeger
    for (const z of [-20, -12, 6, 18, 28]) {
      const beam = MeshBuilder.CreateBox("hangarCeilingBeam", { width: 120, height: 2.6, depth: 2.8 }, scene);
      beam.position.set(0, 91, z);
      beam.material = trimMat;
      this.meshes.push(beam);
    }

    // 4 visible bay floodlight fixtures (2 upper roof lights forward of face at z=-12 + 2 flanking bay fixtures)
    const fixtureSpecs = [
      { pos: new Vector3(-12, 86, -12), target: new Vector3(0, 72, -2), hasSpot: true, intensity: 3.2, angle: Math.PI / 2.2 },
      { pos: new Vector3(12, 86, -12), target: new Vector3(0, 72, -2), hasSpot: true, intensity: 3.2, angle: Math.PI / 2.2 },
      { pos: new Vector3(-26, 72, -24), target: new Vector3(0, 71, 0), hasSpot: false, intensity: 0, angle: Math.PI / 2 },
      { pos: new Vector3(26, 72, -24), target: new Vector3(0, 71, 0), hasSpot: false, intensity: 0, angle: Math.PI / 2 },
    ];
    fixtureSpecs.forEach((spec, idx) => {
      const dir = spec.target.subtract(spec.pos).normalize();

      const housing = MeshBuilder.CreateCylinder(`hangarLampHousing_${idx}`, { diameter: 2.8, height: 3.4 }, scene);
      housing.position.copyFrom(spec.pos);
      housing.lookAt(spec.target);
      housing.rotate(Vector3.Right(), Math.PI / 2);
      housing.material = steelMat;
      this.meshes.push(housing);

      const bulb = MeshBuilder.CreateCylinder(`hangarLampBulb_${idx}`, { diameter: 2.3, height: 0.35 }, scene);
      bulb.parent = housing;
      bulb.position.set(0, 1.65, 0);
      bulb.material = bulbMat;
      this.meshes.push(bulb);

      if (spec.hasSpot) {
        const spot = new SpotLight(
          `hangarSpotLight_${idx}`,
          spec.pos.add(dir.scale(2)),
          dir,
          spec.angle,
          1.5,
          scene
        );
        spot.falloffType = Light.FALLOFF_STANDARD;
        spot.diffuse = new Color3(0.98, 0.96, 0.92);
        spot.range = 140;
        spot.intensity = spec.intensity;
        this.bayLights.push(spot);
      }
    });

    // Retractable shoulder-level gantry bridges flanking the Jaeger
    const makeGantry = (name: string, x: number, sign: number): Mesh => {
      const arm = MeshBuilder.CreateBox(name, { width: 16, height: 2.4, depth: 5.5 }, scene);
      arm.position.set(x, 60, -3);
      arm.material = trimMat;
      this.meshes.push(arm);

      const rail = MeshBuilder.CreateBox(`${name}_rail`, { width: 15.5, height: 1.4, depth: 0.35 }, scene);
      rail.parent = arm;
      rail.position.set(0, 1.9, -2.5);
      rail.material = steelMat;
      this.meshes.push(rail);

      const beacon = MeshBuilder.CreateCylinder(`${name}_beacon`, { diameter: 1.1, height: 1.4 }, scene);
      beacon.parent = arm;
      beacon.position.set(-sign * 6.5, 2.0, -2.2);
      beacon.material = klaxonMat;
      this.meshes.push(beacon);

      const klaxon = new PointLight(`${name}_klaxonLight`, new Vector3(x - sign * 6.5, 62.5, -6), scene);
      klaxon.falloffType = Light.FALLOFF_STANDARD;
      klaxon.diffuse = new Color3(1.0, 0.14, 0.08);
      klaxon.range = 65;
      klaxon.intensity = 0;
      klaxon.setEnabled(false);
      this.klaxonLights.push(klaxon);

      return arm;
    };

    this.gantryLeft = makeGantry("hangarGantryLeft", -19, -1);
    this.gantryRight = makeGantry("hangarGantryRight", 19, 1);

    // Reactor ignition warm orange point light just in front of chest turbine (disabled until Ignition)
    const reactorLight = new PointLight("hangarReactorLight", new Vector3(0, 62, -14), scene);
    reactorLight.falloffType = Light.FALLOFF_STANDARD;
    reactorLight.diffuse = new Color3(1.0, 0.52, 0.14);
    reactorLight.range = 65;
    reactorLight.intensity = 0;
    reactorLight.setEnabled(false);
    this.reactorLight = reactorLight;

    for (const m of this.meshes) {
      m.isPickable = false;
    }
  }

  public update(ignitionProgress: number): void {
    if (ignitionProgress <= 0) {
      this.gantryLeft.position.x = -19;
      this.gantryRight.position.x = 19;
      this.klaxonMat.emissiveColor.set(0.12, 0.01, 0.01);
      for (const l of this.klaxonLights) {
        l.intensity = 0;
        if (l.isEnabled()) l.setEnabled(false);
      }
      this.reactorLight.intensity = 0;
      if (this.reactorLight.isEnabled()) this.reactorLight.setEnabled(false);
      return;
    }

    for (const l of this.klaxonLights) {
      if (!l.isEnabled()) l.setEnabled(true);
    }
    if (!this.reactorLight.isEnabled()) this.reactorLight.setEnabled(true);

    // Retract gantry bridges smoothly between t=0.06 and t=0.34
    const retractT = Math.max(0, Math.min(1, (ignitionProgress - 0.06) / 0.28));
    const ease = retractT * retractT * (3 - 2 * retractT);
    const xOffset = 19 + ease * 13;
    this.gantryLeft.position.x = -xOffset;
    this.gantryRight.position.x = xOffset;
    this.klaxonLights[0].position.x = -xOffset + 6.5;
    this.klaxonLights[1].position.x = xOffset - 6.5;

    // Flash red klaxons across ignition
    const pulse = 0.5 + 0.5 * Math.sin(ignitionProgress * Math.PI * 14);
    this.klaxonMat.emissiveColor.set(0.15 + pulse * 0.85, 0.02, 0.02);
    for (const l of this.klaxonLights) l.intensity = pulse * 2.2;

    // Slow cubic ease-in chest reactor blaze ramp from t=0.10 to t=0.54, then hold
    const blaze = Math.max(0, Math.min(1, (ignitionProgress - 0.10) / 0.44));
    this.reactorLight.intensity = blaze * blaze * blaze * 3.0;
  }

  public dispose(): void {
    for (const l of this.bayLights) l.dispose();
    for (const l of this.klaxonLights) l.dispose();
    this.reactorLight.dispose();
    for (const m of this.meshes) m.dispose();
    for (const mat of this.materials) mat.dispose();
  }
}
