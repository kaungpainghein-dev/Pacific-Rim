import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { CreateTube } from "@babylonjs/core/Meshes/Builders/tubeBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color3, Quaternion, Vector3 } from "@babylonjs/core/Maths/math";
import type { GipsyDangerRig } from "../rig";

const MUZZLE_BONE_LOCAL_POS = new Vector3(0.010, 0.465, 0.006);
const BEAM_LENGTH = 260;
const BEAM_DURATION = 0.52;
const HAND_BOLT_COUNT = 5;
const HAND_BOLT_POINTS = 8;

// Pacific Rim plasma palette — ALPHA_ADD so GlowLayer blooms them
// Core is white-hot (all channels high = blinding nuclear white at center)
// Rings/lightning are pure electric blue (R=0, high B)
const CORE_HDR = new Color3(2.2, 2.8, 5.0);       // White-hot core (blinding)
const BEAM_CYAN_HDR = new Color3(0.0, 0.30, 4.2); // Electric blue beam corona
const RING_CYAN_HDR = new Color3(0.0, 0.22, 3.8); // Pure electric blue rings
const LIGHTNING_HDR = new Color3(0.0, 0.38, 4.6); // Fierce crackling blue arcs

const boltTaper = (i: number): number => {
  const t = i / (HAND_BOLT_POINTS - 1);
  return 0.025 + 0.06 * Math.sin(t * Math.PI);
};

function markActiveAlways(mesh: Mesh): void {
  mesh.alwaysSelectAsActiveMesh = true;
}

function makeHdrGlowMat(
  name: string,
  scene: Scene,
  emissive: Color3,
  alpha: number = 0.95,
  alphaMode: number = Constants.ALPHA_ADD
): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  mat.diffuseColor = Color3.Black();
  mat.specularColor = Color3.Black();
  // Clone so per-frame emissiveColor.set(CONST * boost) never mutates the shared HDR constant
  mat.emissiveColor = emissive.clone();
  // Keep alpha < 1.0 so Babylon enables blending instead of rendering opaque unblended geometry
  mat.alpha = Math.min(0.98, alpha);
  mat.alphaMode = alphaMode;
  return mat;
}

function buildInitialBoltPath(index: number): Vector3[] {
  const pts: Vector3[] = [];
  const angle = (index / HAND_BOLT_COUNT) * Math.PI * 2;
  for (let s = 0; s < HAND_BOLT_POINTS; s++) {
    const t = s / (HAND_BOLT_POINTS - 1);
    pts.push(new Vector3(Math.cos(angle) * 2.6, -2.0 - t * 3.5, Math.sin(angle) * 2.6));
  }
  return pts;
}

/**
 * Manages Phase 2 I-19 Plasmacaster VFX:
 *  - Bright beam-colored barrel top glow + concentric rim circle right around the barrel top whenever open
 *  - Real 3D HDR electric lightning bolts crackling around the hand, claws, and forearm cuff
 *  - High-energy white-hot + electric cyan Plasma Beam with exterior arc ribbons & shockwave ring
 */
export class PlasmaVfx {
  private readonly rig: GipsyDangerRig;
  private readonly muzzleAnchor: TransformNode;
  private readonly beamAnchor: TransformNode;

  private readonly barrelTopGlow: Mesh;
  private readonly barrelTopMat: StandardMaterial;
  private readonly coreOrb: Mesh;
  private readonly coreMat: StandardMaterial;
  private readonly barrelRimCircle: Mesh;
  private readonly innerRing: Mesh;
  private readonly ringMat: StandardMaterial;
  private readonly muzzleLight: PointLight;
  private readonly armFillLight: PointLight;

  // Forearm plasma vents — blue glow nodes beneath split bracer plates
  private readonly ventMat: StandardMaterial;
  private readonly forearmVents: Mesh[];
  private readonly forearmAnchor: TransformNode;

  private readonly boltMat: StandardMaterial;
  private readonly handBoltPaths: Vector3[][];
  private readonly handBolts: Mesh[];
  private boltRefreshTimer: number = 0;

  private readonly beamCore: Mesh;
  private readonly beamCoreMat: StandardMaterial;
  private readonly beamHalo: Mesh;
  private readonly beamHaloMat: StandardMaterial;
  private readonly beamArcA: Mesh;
  private readonly beamArcB: Mesh;
  private readonly shockRing: Mesh;
  private readonly shockMat: StandardMaterial;

  private beamTimer: number = 0;
  private spinAngle: number = 0;
  private readonly tmpPos: Vector3 = new Vector3();
  private readonly tmpDir: Vector3 = new Vector3();
  private readonly tmpQuat: Quaternion = new Quaternion();

  constructor(scene: Scene, rig: GipsyDangerRig) {
    this.rig = rig;
    this.muzzleAnchor = new TransformNode("plasmaMuzzleAnchor", scene);
    this.beamAnchor = new TransformNode("plasmaBeamAnchor", scene);

    // 1. Barrel-top blue glow cap + bright blue core + blue rim circle flush around the barrel top
    // Use ALPHA_COMBINE on core/barrel/rings/beamCore so lit metal behind them doesn't add RGB into pure white
    this.coreMat = makeHdrGlowMat("plasmaCoreMat", scene, CORE_HDR, 0.94, Constants.ALPHA_ADD);
    this.barrelTopMat = makeHdrGlowMat("plasmaBarrelTopMat", scene, RING_CYAN_HDR, 0.92, Constants.ALPHA_ADD);
    this.barrelTopGlow = MeshBuilder.CreateCylinder(
      "plasmaBarrelTopGlow",
      { height: 0.36, diameter: 2.65, tessellation: 28 },
      scene
    );
    // Sit proud of the emitter face so the barrel top always glows beam-cyan unobstructed
    this.barrelTopGlow.position.y = 0.14;
    this.barrelTopGlow.material = this.barrelTopMat;
    this.barrelTopGlow.parent = this.muzzleAnchor;
    markActiveAlways(this.barrelTopGlow);
    this.barrelTopGlow.setEnabled(false);

    this.coreOrb = MeshBuilder.CreateSphere("plasmaMuzzleCore", { diameter: 1.25, segments: 16 }, scene);
    this.coreOrb.position.y = 0.20;
    this.coreOrb.material = this.coreMat;
    this.coreOrb.parent = this.muzzleAnchor;
    markActiveAlways(this.coreOrb);
    this.coreOrb.setEnabled(false);

    this.ringMat = makeHdrGlowMat("plasmaRingMat", scene, RING_CYAN_HDR, 0.92, Constants.ALPHA_ADD);
    this.barrelRimCircle = MeshBuilder.CreateTorus(
      "plasmaBarrelRimCircle",
      { diameter: 3.8, thickness: 0.28, tessellation: 36 },
      scene
    );
    this.barrelRimCircle.position.y = 0.10; // Flush right around the barrel top
    this.barrelRimCircle.material = this.ringMat;
    this.barrelRimCircle.parent = this.muzzleAnchor;
    markActiveAlways(this.barrelRimCircle);
    this.barrelRimCircle.setEnabled(false);

    this.innerRing = MeshBuilder.CreateTorus(
      "plasmaInnerEmitterRing",
      { diameter: 2.45, thickness: 0.18, tessellation: 32 },
      scene
    );
    this.innerRing.position.y = 0.16;
    this.innerRing.material = this.ringMat;
    this.innerRing.parent = this.muzzleAnchor;
    markActiveAlways(this.innerRing);
    this.innerRing.setEnabled(false);

    this.muzzleLight = new PointLight("plasmaMuzzleLight", Vector3.Zero(), scene);
    this.muzzleLight.parent = this.muzzleAnchor;
    this.muzzleLight.diffuse = new Color3(0.0, 0.08, 1.0);
    // Soft specular & matched electric-blue color so ground/water reflection isn't a harsh candle hotspot
    this.muzzleLight.specular = new Color3(0.0, 0.015, 0.16);
    this.muzzleLight.range = 95;
    this.muzzleLight.intensity = 0;

    // Body-fill light seated on the forearm bone — casts blue on chest/torso/shoulder that muzzle angle misses
    this.forearmAnchor = new TransformNode("plasmaForearmAnchor", scene);
    this.armFillLight = new PointLight("plasmaArmFillLight", Vector3.Zero(), scene);
    this.armFillLight.parent = this.forearmAnchor;
    this.armFillLight.diffuse = new Color3(0.0, 0.07, 1.0);
    this.armFillLight.specular = new Color3(0.0, 0.012, 0.12);
    this.armFillLight.range = 80;
    this.armFillLight.intensity = 0;

    // Forearm plasma vent spots — 4 glowing nodes spaced along the forearm under bracer split gaps
    this.ventMat = makeHdrGlowMat("plasmaVentMat", scene, RING_CYAN_HDR, 0.90, Constants.ALPHA_ADD);
    this.forearmVents = [];
    // Local Y offsets along the forearm bone from wrist (-0.4) toward elbow (-7.0) in model units
    const VENT_Y_OFFSETS = [-0.9, -2.2, -3.6, -5.1];
    for (let v = 0; v < VENT_Y_OFFSETS.length; v++) {
      const vent = MeshBuilder.CreateSphere(`plasmaVent_${v}`, { diameter: 0.55, segments: 8 }, scene);
      vent.position.y = VENT_Y_OFFSETS[v];
      vent.material = this.ventMat;
      vent.parent = this.forearmAnchor;
      markActiveAlways(vent);
      vent.setEnabled(false);
      this.forearmVents.push(vent);
    }

    // 2. Crisp 3D HDR jagged electric-blue lightning bolts crackling AROUND THE HAND & CLAWS
    // ALPHA_COMBINE keeps bolts saturated electric blue instead of adding over lit armor highlights into white
    this.boltMat = makeHdrGlowMat("plasmaHandLightningMat", scene, LIGHTNING_HDR, 0.94, Constants.ALPHA_ADD);
    this.handBoltPaths = [];
    this.handBolts = [];
    for (let i = 0; i < HAND_BOLT_COUNT; i++) {
      const path = buildInitialBoltPath(i);
      this.handBoltPaths.push(path);
      const bolt = CreateTube(
        `plasmaHandBolt_${i}`,
        { path, radius: 0.085, radiusFunction: boltTaper, tessellation: 6, updatable: true },
        scene
      );
      bolt.material = this.boltMat;
      bolt.parent = this.muzzleAnchor;
      markActiveAlways(bolt);
      bolt.setEnabled(false);
      this.handBolts.push(bolt);
    }

    // 3. Concentrated HDR Plasma Beam meshes (beamAnchor +Y aligns with muzzle aim direction)
    this.beamCoreMat = makeHdrGlowMat("plasmaBeamCoreMat", scene, CORE_HDR, 0.94, Constants.ALPHA_ADD);
    this.beamCore = MeshBuilder.CreateCylinder(
      "plasmaBeamCore",
      { height: BEAM_LENGTH, diameterBottom: 1.0, diameterTop: 1.5, tessellation: 16 },
      scene
    );
    this.beamCore.position.y = BEAM_LENGTH * 0.5;
    this.beamCore.material = this.beamCoreMat;
    this.beamCore.parent = this.beamAnchor;
    markActiveAlways(this.beamCore);
    this.beamCore.setEnabled(false);

    this.beamHaloMat = makeHdrGlowMat("plasmaBeamHaloMat", scene, BEAM_CYAN_HDR, 0.65);
    this.beamHalo = MeshBuilder.CreateCylinder(
      "plasmaBeamHalo",
      { height: BEAM_LENGTH, diameterBottom: 1.9, diameterTop: 3.4, tessellation: 16 },
      scene
    );
    this.beamHalo.position.y = BEAM_LENGTH * 0.5;
    this.beamHalo.material = this.beamHaloMat;
    this.beamHalo.parent = this.beamAnchor;
    markActiveAlways(this.beamHalo);
    this.beamHalo.setEnabled(false);

    // Sharp electric ribbons crackling tightly along beam exterior
    this.beamArcA = MeshBuilder.CreateCylinder(
      "plasmaBeamArcA",
      { height: BEAM_LENGTH, diameterBottom: 0.16, diameterTop: 0.34, tessellation: 6 },
      scene
    );
    this.beamArcA.position.set(1.1, BEAM_LENGTH * 0.5, 0.4);
    this.beamArcA.material = this.ringMat;
    this.beamArcA.parent = this.beamAnchor;
    markActiveAlways(this.beamArcA);
    this.beamArcA.setEnabled(false);

    this.beamArcB = MeshBuilder.CreateCylinder(
      "plasmaBeamArcB",
      { height: BEAM_LENGTH, diameterBottom: 0.16, diameterTop: 0.34, tessellation: 6 },
      scene
    );
    this.beamArcB.position.set(-1.1, BEAM_LENGTH * 0.5, -0.4);
    this.beamArcB.material = this.ringMat;
    this.beamArcB.parent = this.beamAnchor;
    markActiveAlways(this.beamArcB);
    this.beamArcB.setEnabled(false);

    this.shockMat = makeHdrGlowMat("plasmaShockMat", scene, BEAM_CYAN_HDR, 0.95);
    this.shockRing = MeshBuilder.CreateTorus("plasmaShockRing", { diameter: 1.0, thickness: 0.14, tessellation: 32 }, scene);
    this.shockRing.material = this.shockMat;
    this.shockRing.parent = this.beamAnchor;
    markActiveAlways(this.shockRing);
    this.shockRing.setEnabled(false);
  }

  /**
   * Computes live world-space muzzle center & forward barrel direction from R PlasmaCaster_056.
   */
  public getMuzzleWorldRay(outPos: Vector3, outDir: Vector3): boolean {
    const casterBone = this.rig.bones.rPlasmaCaster;
    const node = casterBone?.getTransformNode();
    if (!node) return false;
    const wm = node.computeWorldMatrix(true);
    Vector3.TransformCoordinatesToRef(MUZZLE_BONE_LOCAL_POS, wm, outPos);
    Vector3.TransformNormalToRef(Vector3.Up(), wm, outDir);
    if (outDir.lengthSquared() > 1e-6) {
      outDir.normalize();
    } else {
      outDir.set(0, 0, -1);
    }
    return true;
  }

  /**
   * Releases the high-energy Plasma Beam burst from the cannon muzzle.
   */
  public triggerBeam(): void {
    this.beamTimer = BEAM_DURATION;
    this.beamCore.setEnabled(true);
    this.beamHalo.setEnabled(true);
    this.beamArcA.setEnabled(true);
    this.beamArcB.setEnabled(true);
    this.shockRing.setEnabled(true);
  }

  /**
   * Loops jagged 3D lightning bolt paths continuously around the hand, claws, and wrist cuff (-Y)
   * as long as the barrel remains open.
   */
  private regenerateHandLightning(chargeLevel: number): void {
    const activeCount = Math.max(3, Math.round(3 + chargeLevel * (HAND_BOLT_COUNT - 3)));
    const jitter = 0.42 + chargeLevel * 0.38;
    for (let i = 0; i < HAND_BOLT_COUNT; i++) {
      const bolt = this.handBolts[i];
      if (i >= activeCount) {
        bolt.setEnabled(false);
        continue;
      }
      bolt.setEnabled(true);
      const path = this.handBoltPaths[i];
      const theta0 = (i / activeCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.65;
      const thetaSpan = (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.55);
      // Stay cleanly outside the hand/claws/cuff silhouette (r >= 2.6) without clipping inside the mesh
      const y0 = 0.05 - Math.random() * 1.1;
      const y1 = y0 - (2.8 + Math.random() * 2.4);
      const r0 = 2.6 + Math.random() * 0.7;
      const r1 = 3.0 + Math.random() * 1.1;

      for (let s = 0; s < HAND_BOLT_POINTS; s++) {
        const t = s / (HAND_BOLT_POINTS - 1);
        const theta = theta0 + thetaSpan * t;
        const r = r0 + (r1 - r0) * t;
        // Keep y strictly monotonic so Path3D tangents never fold back and pinch CreateTube
        const y = y0 + (y1 - y0) * t;
        const env = s === 0 || s === HAND_BOLT_POINTS - 1 ? 0 : Math.sin(t * Math.PI);
        // Outward-biased radial kink + mild angular wander keeps arcs jagged without pinching inward
        const jr = Math.random() * jitter * env;
        const jTheta = (Math.random() - 0.5) * 0.24 * env;
        path[s].set(
          Math.cos(theta + jTheta) * (r + jr),
          y,
          Math.sin(theta + jTheta) * (r + jr)
        );
      }
      CreateTube(`plasmaHandBolt_${i}`, { path, radius: 0.085, radiusFunction: boltTaper, tessellation: 6, instance: bolt });
      bolt.refreshBoundingInfo(true);
    }
  }

  public update(deltaTime: number, plasmaWeight: number, chargeLevel: number): void {
    if (!this.getMuzzleWorldRay(this.tmpPos, this.tmpDir)) return;

    this.spinAngle = (this.spinAngle + deltaTime * (4.0 + chargeLevel * 20.0)) % (Math.PI * 2);
    Quaternion.FromUnitVectorsToRef(Vector3.Up(), this.tmpDir, this.tmpQuat);

    this.muzzleAnchor.position.copyFrom(this.tmpPos);
    if (!this.muzzleAnchor.rotationQuaternion) {
      this.muzzleAnchor.rotationQuaternion = new Quaternion();
    }
    this.muzzleAnchor.rotationQuaternion.copyFrom(this.tmpQuat);

    // Track forearm bone world position for fill light + vents
    const forearmNode = this.rig.bones.rForeArm?.getTransformNode();
    if (forearmNode) {
      forearmNode.computeWorldMatrix(true);
      this.forearmAnchor.position.copyFrom(forearmNode.getAbsolutePosition());
      if (forearmNode.absoluteRotationQuaternion) {
        if (!this.forearmAnchor.rotationQuaternion) this.forearmAnchor.rotationQuaternion = new Quaternion();
        this.forearmAnchor.rotationQuaternion.copyFrom(forearmNode.absoluteRotationQuaternion);
      }
    }

    // Barrel top & rim circle always glow beam color whenever the barrel is open
    const isOpen = plasmaWeight > 0.05;
    const isBeaming = this.beamTimer > 0;
    this.barrelTopGlow.setEnabled(isOpen);
    this.coreOrb.setEnabled(isOpen);
    this.barrelRimCircle.setEnabled(isOpen);
    this.innerRing.setEnabled(isOpen);

    if (isOpen) {
      const effectiveCharge = Math.max(0.25, chargeLevel) * Math.min(1, plasmaWeight / 0.35);
      const flicker = 0.92 + Math.random() * 0.16;

      const capBoost = (0.95 + effectiveCharge * 0.90 + (isBeaming ? 0.55 : 0)) * flicker;
      this.coreMat.emissiveColor.set(
        CORE_HDR.r * capBoost,
        CORE_HDR.g * capBoost,
        CORE_HDR.b * capBoost
      );
      this.barrelTopMat.emissiveColor.set(
        RING_CYAN_HDR.r * capBoost,
        RING_CYAN_HDR.g * capBoost,
        RING_CYAN_HDR.b * capBoost
      );
      const orbScale = (0.65 + effectiveCharge * 0.65) * flicker;
      this.coreOrb.scaling.set(orbScale, orbScale, orbScale);
      const capScale = Math.min(1, plasmaWeight / 0.25);
      this.barrelTopGlow.scaling.set(capScale, capScale, capScale);

      const rimScale = 0.92 + effectiveCharge * 0.22;
      this.barrelRimCircle.scaling.set(rimScale, rimScale, rimScale);
      this.barrelRimCircle.rotation.y = -this.spinAngle * 0.6;
      const innerScale = 0.84 + effectiveCharge * 0.32;
      this.innerRing.scaling.set(innerScale, innerScale, innerScale);
      this.innerRing.rotation.y = this.spinAngle;

      const ringBoost = 1.0 + effectiveCharge * 0.90 + (isBeaming ? 0.55 : 0);
      this.ringMat.emissiveColor.set(
        RING_CYAN_HDR.r * ringBoost,
        RING_CYAN_HDR.g * ringBoost,
        RING_CYAN_HDR.b * ringBoost
      );
      // Keep alpha < 1.0 so blending stays active even at peak firing charge
      this.ringMat.alpha = Math.min(0.95, 0.86 + effectiveCharge * 0.09);

      // Steady, softer light output so ground/water reflection doesn't flicker like a candle
      this.muzzleLight.intensity = 2.2 + effectiveCharge * 12 + (isBeaming ? 22 : 0);

      // Forearm vents + body fill light — glow proportional to charge
      const ventBoost = (0.80 + effectiveCharge * 0.65) * flicker;
      this.ventMat.emissiveColor.set(
        RING_CYAN_HDR.r * ventBoost,
        RING_CYAN_HDR.g * ventBoost,
        RING_CYAN_HDR.b * ventBoost
      );
      const ventScale = Math.min(1, plasmaWeight / 0.5);
      for (const vent of this.forearmVents) {
        vent.setEnabled(true);
        vent.scaling.setAll(ventScale);
      }
      this.armFillLight.intensity = 5 + effectiveCharge * 8 + (isBeaming ? 12 : 0);

      // Crackle 3D HDR electric-blue lightning bolts around the hand & claws
      const arcSnap = 0.90 + Math.random() * 0.30;
      const boltBoost = (1.0 + effectiveCharge * 0.90 + (isBeaming ? 0.55 : 0)) * arcSnap;
      this.boltMat.emissiveColor.set(
        LIGHTNING_HDR.r * boltBoost,
        LIGHTNING_HDR.g * boltBoost,
        LIGHTNING_HDR.b * boltBoost
      );
      this.boltRefreshTimer -= deltaTime;
      if (this.boltRefreshTimer <= 0) {
        this.boltRefreshTimer = 0.095 - effectiveCharge * 0.045;
        this.regenerateHandLightning(effectiveCharge);
      }
    } else {
      this.muzzleLight.intensity = 0;
      this.armFillLight.intensity = 0;
      for (const bolt of this.handBolts) {
        bolt.setEnabled(false);
      }
      for (const vent of this.forearmVents) vent.setEnabled(false);
    }

    if (this.beamTimer > 0) {
      this.beamTimer = Math.max(0, this.beamTimer - deltaTime);
      const norm = 1.0 - this.beamTimer / BEAM_DURATION;
      const fade = norm < 0.72 ? 1.0 : 1.0 - (norm - 0.72) / 0.28;
      const pulse = (0.90 + Math.random() * 0.22) * fade;

      this.beamAnchor.position.copyFrom(this.tmpPos);
      if (!this.beamAnchor.rotationQuaternion) {
        this.beamAnchor.rotationQuaternion = new Quaternion();
      }
      this.beamAnchor.rotationQuaternion.copyFrom(this.tmpQuat);

      this.beamCore.scaling.set(pulse, 1, pulse);
      this.beamHalo.scaling.set(pulse * 1.05, 1, pulse * 1.05);
      this.beamCoreMat.alpha = Math.min(0.96, fade * 1.1);
      this.beamHaloMat.alpha = fade * 0.65;

      const arcAngle = norm * 32.0;
      this.beamArcA.position.set(Math.cos(arcAngle) * 1.1, BEAM_LENGTH * 0.5, Math.sin(arcAngle) * 1.1);
      this.beamArcB.position.set(-Math.cos(arcAngle * 1.35) * 1.1, BEAM_LENGTH * 0.5, -Math.sin(arcAngle * 1.35) * 1.1);

      const shockRadius = 2.6 + norm * 14.0;
      this.shockRing.position.y = norm * 20.0;
      this.shockRing.scaling.set(shockRadius, 1, shockRadius);
      this.shockMat.alpha = (1.0 - norm) * 0.90;

      if (this.beamTimer <= 0) {
        this.beamCore.setEnabled(false);
        this.beamHalo.setEnabled(false);
        this.beamArcA.setEnabled(false);
        this.beamArcB.setEnabled(false);
        this.shockRing.setEnabled(false);
      }
    }
  }

  public dispose(): void {
    for (const bolt of this.handBolts) {
      bolt.dispose();
    }
    this.boltMat.dispose();
    this.barrelTopGlow.dispose();
    this.coreOrb.dispose();
    this.barrelRimCircle.dispose();
    this.innerRing.dispose();
    this.beamCore.dispose();
    this.beamHalo.dispose();
    this.beamArcA.dispose();
    this.beamArcB.dispose();
    this.shockRing.dispose();
    this.muzzleLight.dispose();
    this.armFillLight.dispose();
    for (const vent of this.forearmVents) vent.dispose();
    this.ventMat.dispose();
    this.forearmAnchor.dispose();
    this.barrelTopMat.dispose();
    this.coreMat.dispose();
    this.ringMat.dispose();
    this.beamCoreMat.dispose();
    this.beamHaloMat.dispose();
    this.shockMat.dispose();
    this.muzzleAnchor.dispose();
    this.beamAnchor.dispose();
  }
}
