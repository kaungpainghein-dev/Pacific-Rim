import type { GipsyDangerRig } from "../rig";
import { evaluateGuard } from "./guard";

export const PLASMA_TRANSFORM_DURATION = 0.55; // Seconds for 360 hand spin, retraction, & barrel lock
export const PLASMA_SHOT_DURATION = 1.15;      // Seconds for charge aim, beam burst recoil, & relaxed settle
export const PLASMA_BEAM_FIRE_PROGRESS = 0.42; // Normalized shot progress when Plasma Beam releases

// Aligns R PlasmaCaster_056 (parented to R ForeArm_028) coaxially with R Hand_030 palm center.
// With HAND_RETRACT_OFFSET (-0.08), y=0.64 places Object_11's 0.18 emitter at Y_hand=+0.36..+0.54,
// emerging flush out past the solid +0.381 palm mesh with zero floating rear gap.
const CASTER_ROT_ALIGN = { pitch: -0.072, yaw: 0, roll: -0.178 } as const;
const CASTER_PALM_OFFSET = { x: 0.05, y: 0.64, z: 0.008 } as const;
const HAND_RETRACT_OFFSET = -0.08; // Retracts palm slightly backward (-Y) while spinning so back plates shroud the barrel

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Evaluates the mechanical transformation of Gipsy Danger's right gauntlet into the
 * I-19 Plasmacaster matching the Pacific Rim silhouette:
 *  - Leaves R Wrist_029 stationary while retracting & spinning R Hand_030 360 deg
 *  - Advances only the emitter ring forward so rear barrel stays covered by back-of-hand plates
 *  - Keeps bracer/back-of-hand plates in a tight rectangular shroud rather than flared wide petals
 *  - Groups fingers into Vulcan-style 2-2-1 claws (Point+Mid, Ring+Pinky, solo Thumb) around muzzle rim
 */
export function evaluatePlasmaTransform(
  rig: GipsyDangerRig,
  plasmaWeight: number,
  armPoseWeight: number,
  aimBlend: number = 0,
  aimPitchOffset: number = 0,
  aimYawOffset: number = 0
): void {
  const w = Math.max(0, Math.min(1, plasmaWeight));

  // Moderate barrel advance so only the emitter ring protrudes past the rectangular armor shroud
  rig.setPlasmaCasterOffset(
    CASTER_PALM_OFFSET.x * w,
    CASTER_PALM_OFFSET.y * w,
    CASTER_PALM_OFFSET.z * w
  );
  rig.rotateBoneAdditive(
    rig.bones.rPlasmaCaster,
    CASTER_ROT_ALIGN.pitch * w,
    CASTER_ROT_ALIGN.yaw * w,
    CASTER_ROT_ALIGN.roll * w
  );

  // Keep R Wrist_029 stationary while retracting & spinning R Hand_030 1 full circle
  rig.setRightHandOffset(HAND_RETRACT_OFFSET * w);
  rig.rotateBoneAdditive(rig.bones.rHand, 0, Math.PI * 2 * w, 0);

  // Tight forearm bracer collar & compact rectangular back-of-hand cover shrouding rear barrel
  rig.rotateBoneAdditive(rig.bones.rBracer1, 0, 0, -0.21 * w);
  rig.rotateBoneAdditive(rig.bones.rBracer2, 0.21 * w, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rBracer3, -0.21 * w, 0, 0);

  rig.rotateBoneAdditive(rig.bones.rHandPlate1, 0, 0, 0.20 * w);
  rig.rotateBoneAdditive(rig.bones.rHandPlate2, 0, 0, 0.22 * w);
  rig.rotateBoneAdditive(rig.bones.rHandPlate3, 0, 0, 0.20 * w);

  // Vulcan 2-2-1 claws (Point+Mid, Ring+Pinky, solo Thumb) hugging emitter rim
  if (w > 0) {
    rig.curlRightPlasmaClaws(w);
  } else {
    rig.resetRightPlasmaClawPositions();
  }

  // Relaxed bent-up hold during initialization -> smoothly raises into active aim pose tracking dot
  if (armPoseWeight > 0.001) {
    const ab = Math.max(0, Math.min(1, aimBlend));
    const clampedPitch = Math.max(-0.65, Math.min(0.65, aimPitchOffset));
    const clampedYaw = Math.max(-0.35, Math.min(0.35, aimYawOffset));
    const armPitch = -0.22 + (-1.10 + clampedPitch) * ab;
    const armYaw = -0.06 + 0.10 * ab;
    const armRoll = 0.04 + (-0.02 + clampedYaw) * ab;
    const foreArmPitch = -0.52 + 0.38 * ab;

    rig.blendBoneAdditive(rig.bones.rArm, armPitch, armYaw, armRoll, armPoseWeight);
    rig.blendBoneAdditive(rig.bones.rForeArm, foreArmPitch, 0, 0, armPoseWeight);
  }
}

export interface IPlasmaShotResult {
  fireTriggered: boolean;
  chargeLevel: number;
}

/**
 * Evaluates the Phase 2 Plasma Beam firing sequence over normalized progress (0 -> 1):
 *  - 0.00 -> 0.42: Aim & charge up (emissive glow + sparks intensify to 1.0)
 *  - 0.42 -> 0.72: Fire beam + hydraulic recoil kicking shoulder/arm up & back, bent elbow relaxed
 *  - 0.72 -> 1.00: Relaxed settle back toward Plasma Ready posture
 */
export function evaluatePlasmaShot(
  rig: GipsyDangerRig,
  progress: number,
  isGuarding: boolean,
  fireTriggered: boolean,
  onPlasmaFire?: () => void,
  aimPitchOffset: number = 0,
  aimYawOffset: number = 0,
  aimBlend: number = 0
): IPlasmaShotResult {
  let triggered = fireTriggered;
  if (!triggered && progress >= PLASMA_BEAM_FIRE_PROGRESS) {
    triggered = true;
    onPlasmaFire?.();
  }

  // Charge curve: 0.18 standby -> 1.0 full charge -> sustained during beam -> 0.18 cooldown
  let chargeLevel = 0.18;
  if (progress < PLASMA_BEAM_FIRE_PROGRESS) {
    const t = smoothstep(progress / PLASMA_BEAM_FIRE_PROGRESS);
    chargeLevel = 0.18 + t * 0.82;
  } else if (progress < 0.72) {
    const t = (progress - PLASMA_BEAM_FIRE_PROGRESS) / (0.72 - PLASMA_BEAM_FIRE_PROGRESS);
    chargeLevel = 1.0 - smoothstep(t) * 0.15;
  } else {
    const t = smoothstep((progress - 0.72) / 0.28);
    chargeLevel = 0.85 * (1 - t) + 0.18 * t;
  }

  // Braced hold during continuous beam output (subtle hydraulic tension, no arm kickback overlap)
  const aimIn = smoothstep(Math.min(1, progress / 0.28));
  const firing = progress >= PLASMA_BEAM_FIRE_PROGRESS && progress < 0.74;
  const beamTremor = firing ? Math.sin(progress * 95) * 0.008 : 0;
  const settleOut = progress > 0.72 ? smoothstep((progress - 0.72) / 0.28) : 0;

  const clampedPitch = Math.max(-0.65, Math.min(0.65, aimPitchOffset));
  const clampedYaw = Math.max(-0.35, Math.min(0.35, aimYawOffset));
  const ab = Math.max(0, Math.min(1, aimBlend));

  if (isGuarding) {
    // Keep right cannon locked steady in Guard stance (no arm aim movement, matches guard.ts pose)
    evaluateGuard(rig, true);
    rig.rotateBoneAdditive(rig.bones.rArm, -1.32 + beamTremor, 0.04, -0.46);
    rig.rotateBoneAdditive(rig.bones.rForeArm, -0.14 + beamTremor * 0.5, 0, 0);
    return { fireTriggered: triggered, chargeLevel };
  }

  // Grounded hydraulic brace while firing beam -> settle back to aimed hold (if aiming) or low ready
  const hold = 1 - settleOut;
  const lean = aimIn * hold;
  const beamBrace = firing ? 1 : 0;
  rig.setPelvisYOffset(-0.08 * lean - 0.03 * beamBrace);
  rig.rotateBoneAdditive(rig.bones.pelvis, 0, 0, 0);

  // Subtle braced stance on legs
  rig.rotateBoneAdditive(rig.bones.lUpLeg, -0.08 * lean, -0.06 * lean, -0.06 * lean);
  rig.rotateBoneAdditive(rig.bones.lKnee, 0.18 * lean, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, -0.10 * lean, 0, 0.06 * lean);
  rig.rotateBoneAdditive(rig.bones.rUpLeg, 0.08 * lean, 0.08 * lean, 0.06 * lean);
  rig.rotateBoneAdditive(rig.bones.rKnee, 0.14 * lean, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, -0.22 * lean, 0, -0.06 * lean);

  // Torso stays squared forward toward aim target (no rightward yaw twist)
  const torsoPitch = -0.04 * lean + 0.03 * beamBrace;
  rig.rotateBoneAdditive(rig.bones.spine1, torsoPitch * 0.4, 0, 0);
  rig.rotateBoneAdditive(rig.bones.spine2, torsoPitch * 0.35, 0, 0);
  rig.rotateBoneAdditive(rig.bones.spine3, torsoPitch * 0.25, 0, 0);
  rig.rotateBoneAdditive(rig.bones.head, 0.04 * lean, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lCollar, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rCollar, 0, 0, 0);

  // Left arm stays poised at side for balance
  rig.rotateBoneAdditive(rig.bones.lArm, 0.12 * lean, 0, -0.14 * lean);
  rig.rotateBoneAdditive(rig.bones.lForeArm, -0.35 * lean, 0, 0);

  // Right cannon arm: if already raised in Aim Mode, keep raised right into shot & settle back to aimed pose
  const raiseWeight = Math.max(ab, aimIn) * (1 - settleOut) + ab * settleOut;
  const targetArmPitch = -0.22 + (-1.10 + clampedPitch) * raiseWeight + beamTremor;
  const targetForeArm = -0.52 + 0.38 * raiseWeight + beamTremor * 0.5;
  const targetArmYaw = -0.06 + 0.10 * raiseWeight;
  const targetArmRoll = 0.04 + (-0.02 + clampedYaw) * raiseWeight;

  rig.rotateBoneAdditive(rig.bones.rArm, targetArmPitch, targetArmYaw, targetArmRoll);
  rig.rotateBoneAdditive(rig.bones.rForeArm, targetForeArm, 0, 0);

  return { fireTriggered: triggered, chargeLevel };
}
