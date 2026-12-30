import type { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Light } from "@babylonjs/core/Lights/light";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Color3, Vector3 } from "@babylonjs/core/Maths/math";
import { Scalar } from "@babylonjs/core/Maths/math.scalar";

import type { ICharacter } from "../../characters/common/types";
import { SEABED_Y } from "../../world/types";

const APPROACH_DURATION = 4.5;
const HOVER_HOLD_DURATION = 2.5;
const LAND_DURATION = 2.8;
const APPROACH_START_Y = 175.0;
const APPROACH_START_Z = 260.0;
const DROP_RELEASE_Y = 145.0;
const DROP_Z = 70.0;
const LOW_CAM_POS = new Vector3(-64, 34, 16);

/**
 * Orchestrates the Chinook helicopter approach, 2.5s drop-zone hover hold, cable release,
 * static low-left freefall shot, seabed impact crouch, and pull-back recovery.
 */
export class AerialDropSequence {
  private readonly scene: Scene;
  private readonly rootNodes: TransformNode[] = [];
  private readonly rotorNodes: { node: TransformNode; dir: number }[] = [];
  private readonly cables: Mesh[] = [];
  private readonly chopperLights: SpotLight[] = [];
  private cableMat: StandardMaterial | null = null;
  private stage: "approach" | "hold" | "air" | "land" | "done" = "approach";
  private elapsed = 0;
  private holdElapsed = 0;
  private airVel = 0;
  private landElapsed = 0;
  private snappedLowAngle = false;
  private landStartAlpha = -Math.PI * 0.72;
  private landStartBeta = Math.PI * 0.62;
  private landStartRadius = 88;
  private readonly onImpact: () => void;
  private readonly landingY: number;

  private constructor(scene: Scene, onImpact: () => void, landingY: number) {
    this.scene = scene;
    this.onImpact = onImpact;
    this.landingY = landingY;
  }

  public static async createAsync(
    scene: Scene,
    onImpact: () => void,
    landingY: number = SEABED_Y
  ): Promise<AerialDropSequence> {
    const seq = new AerialDropSequence(scene, onImpact, landingY);
    await seq.loadHelicopters();
    return seq;
  }

  private async loadHelicopters(): Promise<void> {
    const cableMat = new StandardMaterial("dropCableMat", this.scene);
    cableMat.diffuseColor = new Color3(0.22, 0.25, 0.30);
    cableMat.specularColor = Color3.Black();
    this.cableMat = cableMat;

    try {
      const res = await SceneLoader.ImportMeshAsync("", "/assets/", "helicopter_low_poly.glb", this.scene);
      const firstRoot = new TransformNode("chinookRig_0", this.scene);
      res.meshes.forEach((m) => {
        if (!m.parent) m.parent = firstRoot;
        m.isPickable = false;
      });

      // Normalize GLB to ~28m Chinook length
      let min = new Vector3(Infinity, Infinity, Infinity);
      let max = new Vector3(-Infinity, -Infinity, -Infinity);
      firstRoot.computeWorldMatrix(true);
      for (const m of res.meshes) {
        m.refreshBoundingInfo({});
        const bi = m.getBoundingInfo();
        min = Vector3.Minimize(min, bi.boundingBox.minimumWorld);
        max = Vector3.Maximize(max, bi.boundingBox.maximumWorld);
      }
      const extent = Math.max(0.01, max.x - min.x, max.y - min.y, max.z - min.z);
      const scale = 28.0 / extent;
      const center = min.add(max).scale(0.5);
      const pivotNode = new TransformNode("chinookCenterPivot", this.scene);
      pivotNode.parent = firstRoot;
      res.meshes.forEach((m) => {
        if (m.parent === firstRoot) m.parent = pivotNode;
      });
      pivotNode.position.set(-center.x, -center.y, -center.z);
      firstRoot.scaling.setAll(scale);

      const secondRoot = firstRoot.clone("chinookRig_1", null) as TransformNode;
      this.rootNodes.push(firstRoot, secondRoot);

      for (const root of this.rootNodes) {
        for (const m of root.getChildMeshes(false)) {
          m.isPickable = false;
          if (/Plane\.00[23]_0$/i.test(m.name) || /rotor|blade|prop/i.test(m.name)) {
            m.refreshBoundingInfo({});
            m.setPivotPoint(m.getBoundingInfo().boundingBox.center);
            const dir = /003/i.test(m.name) ? -1 : 1;
            this.rotorNodes.push({ node: m, dir });
          }
        }
      }
    } catch (err) {
      console.warn("[AerialDrop] Fallback carrier box used:", err);
      for (const idx of [0, 1]) {
        const node = new TransformNode(`chinookFallback_${idx}`, this.scene);
        const hull = MeshBuilder.CreateBox(`chinookHull_${idx}`, { width: 6, height: 5, depth: 24 }, this.scene);
        hull.parent = node;
        hull.material = cableMat;
        hull.isPickable = false;
        this.rootNodes.push(node);
      }
    }

    // Twin diagonal tether cables from each chopper's belly (±26, +93) to top of Jaeger shoulders (±13, +69)
    const cableLen = Math.hypot(13, 24);
    const cableTilt = Math.atan2(13, 24);
    for (const side of [-1, 1]) {
      const cable = MeshBuilder.CreateCylinder(`dropCable_${side}`, { diameter: 0.45, height: cableLen }, this.scene);
      cable.material = cableMat;
      cable.isPickable = false;
      cable.position.set(side * 19.5, APPROACH_START_Y + 81, APPROACH_START_Z);
      cable.rotation.z = -side * cableTilt;
      this.cables.push(cable);
    }

    this.rootNodes[0].position.set(-26, APPROACH_START_Y + 94, APPROACH_START_Z);
    this.rootNodes[1].position.set(26, APPROACH_START_Y + 94, APPROACH_START_Z);

    // Downward chopper searchlights illuminating the Jaeger (no oversized lamp spheres inside scaled root)
    this.rootNodes.forEach((root, idx) => {
      const spot = new SpotLight(
        `chopperSpot_${idx}`,
        new Vector3(0, -0.5, 0),
        new Vector3(idx === 0 ? 0.25 : -0.25, -1, 0).normalize(),
        Math.PI / 2.2,
        1.5,
        this.scene
      );
      spot.parent = root;
      spot.falloffType = Light.FALLOFF_STANDARD;
      spot.diffuse = new Color3(0.92, 0.96, 1.0);
      spot.range = 220;
      spot.intensity = 2.2;
      this.chopperLights.push(spot);
    });
  }

  public get isFinished(): boolean {
    return this.stage === "done";
  }

  public initPlayerPose(player: ICharacter): void {
    player.position.set(0, APPROACH_START_Y, APPROACH_START_Z);
    player.rotation.y = 0;
    player.setMode?.("fall");
    player.animator.setFallState?.("hover", 0, 0);
    // Restrict chopper searchlights to the Jaeger only so frozen city materials never rebind lights
    for (const spot of this.chopperLights) {
      spot.includedOnlyMeshes = [...player.meshes];
    }
  }

  public update(deltaTime: number, player: ICharacter, camera: ArcRotateCamera): boolean {
    if (this.stage === "done") return false;
    this.elapsed += deltaTime;

    for (const r of this.rotorNodes) {
      r.node.rotate(Vector3.Up(), deltaTime * 28.0 * r.dir);
    }

    if (this.stage === "approach") {
      const t = Math.min(1, this.elapsed / APPROACH_DURATION);
      const ease = t * t * (3 - 2 * t);
      const bob = Math.sin(this.elapsed * 2.0) * 1.1;
      const curY = Scalar.Lerp(APPROACH_START_Y, DROP_RELEASE_Y, ease) + bob;
      const curZ = Scalar.Lerp(APPROACH_START_Z, DROP_Z, ease);

      player.position.set(0, curY, curZ);
      player.setMode?.("fall");
      player.animator.setFallState?.("hover", t, 0);

      this.rootNodes.forEach((root, idx) => {
        const sign = idx === 0 ? -1 : 1;
        root.position.set(sign * 26, curY + 94, curZ);
      });
      this.cables.forEach((c, idx) => {
        const sign = idx === 0 ? -1 : 1;
        c.position.set(sign * 19.5, curY + 81, curZ);
      });

      // Straight face-to-face eye-level angle framing full 79m Jaeger + twin Chinooks (no zoom)
      camera.target.set(0, curY + 65, curZ);
      camera.alpha = -Math.PI / 2;
      camera.beta = Math.PI / 2;
      camera.radius = 160;

      if (this.elapsed >= APPROACH_DURATION) {
        this.stage = "hold";
        this.holdElapsed = 0;
      }
      return true;
    }

    if (this.stage === "hold") {
      this.holdElapsed += deltaTime;
      const t = Math.min(1, this.holdElapsed / HOVER_HOLD_DURATION);
      const ease = t * t * (3 - 2 * t);
      const bob = Math.sin((this.elapsed + this.holdElapsed) * 2.2) * 0.9;
      const curY = DROP_RELEASE_Y + bob;

      player.position.set(0, curY, DROP_Z);
      player.setMode?.("fall");
      player.animator.setFallState?.("hover", t, 0);

      this.rootNodes.forEach((root, idx) => {
        const sign = idx === 0 ? -1 : 1;
        root.position.set(sign * 26, curY + 94, DROP_Z);
      });
      this.cables.forEach((c, idx) => {
        const sign = idx === 0 ? -1 : 1;
        c.position.set(sign * 19.5, curY + 81, DROP_Z);
      });

      camera.target.set(0, curY + 65, DROP_Z);
      camera.alpha = -Math.PI / 2;
      camera.beta = Math.PI / 2;
      camera.radius = 160;

      if (this.holdElapsed >= HOVER_HOLD_DURATION) {
        this.stage = "air";
        this.airVel = 10.0;
        for (const c of this.cables) c.setEnabled(false);
      }
      return true;
    }

    if (this.stage === "air") {
      // Peel choppers upward & away after release
      this.rootNodes.forEach((root, idx) => {
        const sign = idx === 0 ? -1 : 1;
        root.position.x += sign * 18.0 * deltaTime;
        root.position.y += 24.0 * deltaTime;
        root.position.z -= 14.0 * deltaTime;
      });

      this.airVel += 125.0 * deltaTime;
      player.position.y = Math.max(this.landingY, player.position.y - this.airVel * deltaTime);
      player.setMode?.("fall");
      player.animator.setFallState?.("air", 0, this.airVel);

      // Fixed low-left camera above ground/water: point at head/neck so upper body is framed immediately on release
      const headNeckY = Math.max(this.landingY + 59, player.position.y + 68);
      const lowCam = new Vector3(LOW_CAM_POS.x, Math.max(LOW_CAM_POS.y, this.landingY + 28), LOW_CAM_POS.z);
      if (!this.snappedLowAngle) {
        this.snappedLowAngle = true;
        camera.setTarget(new Vector3(0, headNeckY, DROP_Z));
        camera.setPosition(lowCam);
      } else {
        camera.setPosition(lowCam);
        camera.setTarget(new Vector3(0, headNeckY, DROP_Z));
      }

      if (player.position.y <= this.landingY) {
        player.position.y = this.landingY;
        this.stage = "land";
        this.landElapsed = 0;
        this.landStartAlpha = camera.alpha;
        this.landStartBeta = camera.beta;
        this.landStartRadius = camera.radius;
        this.onImpact();
      }
      return true;
    }

    // stage === "land": pull back first so full knee-bend + uprise are visible, then sweep to combat rear
    this.landElapsed += deltaTime;
    const landT = Math.min(1, this.landElapsed / LAND_DURATION);
    player.setMode?.("fall");
    player.animator.setFallState?.("land", landT, 0);

    const pullT = Math.min(1, landT / 0.35);
    const pullEase = pullT * pullT * (3 - 2 * pullT);
    const sweepT = Math.max(0, (landT - 0.62) / 0.38);
    const sweepEase = sweepT * sweepT * (3 - 2 * sweepT);

    // Stay near ocean level (~y=22, safely above WATER_SURFACE_Y=13) during recovery, then rise to combat cam
    const oceanBeta = 1.80;
    const targetAlpha = this.landStartAlpha < 0 ? -Math.PI * 1.5 : Math.PI / 2;
    camera.target.set(
      Scalar.Lerp(0, -12.0, sweepEase),
      Scalar.Lerp(54, 64.0, sweepEase),
      DROP_Z
    );
    camera.alpha = Scalar.Lerp(this.landStartAlpha, targetAlpha, sweepEase);
    camera.beta =
      landT < 0.62
        ? Scalar.Lerp(this.landStartBeta, oceanBeta, pullEase)
        : Scalar.Lerp(oceanBeta, Math.PI / 2.25, sweepEase);
    camera.radius =
      landT < 0.62
        ? Scalar.Lerp(this.landStartRadius, 138, pullEase)
        : Scalar.Lerp(138, 118, sweepEase);

    if (landT >= 1) {
      this.stage = "done";
      camera.alpha = Math.PI / 2;
      player.setMode?.("idle");
      for (const spot of this.chopperLights) {
        spot.intensity = 0;
        spot.setEnabled(false);
      }
      for (const root of this.rootNodes) root.setEnabled(false);
      return false;
    }
    return true;
  }

  public skip(player: ICharacter): void {
    this.stage = "done";
    player.position.set(0, SEABED_Y, DROP_Z);
    player.rotation.y = 0;
    player.setMode?.("idle");
    for (const c of this.cables) c.setEnabled(false);
    for (const spot of this.chopperLights) {
      spot.intensity = 0;
      spot.setEnabled(false);
    }
    for (const root of this.rootNodes) root.setEnabled(false);
  }

  public dispose(): void {
    for (const l of this.chopperLights) l.dispose();
    this.chopperLights.length = 0;
    for (const c of this.cables) c.dispose();
    this.cables.length = 0;
    for (const root of this.rootNodes) root.dispose();
    this.rootNodes.length = 0;
    this.rotorNodes.length = 0;
    this.cableMat?.dispose();
    this.cableMat = null;
  }
}
