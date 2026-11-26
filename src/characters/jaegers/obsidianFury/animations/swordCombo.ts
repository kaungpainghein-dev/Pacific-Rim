import { Scalar } from "@babylonjs/core/Maths/math.scalar";
import type { ObsidianFuryRig } from "../rig";

export const SWORD_COMBO_DURATION = 3.10; // Heavy 7,000-ton 2-hit combo with full-body charge & relax

export interface ISwordComboResult {
  hit1Triggered: boolean;
  hit2Triggered: boolean;
  bladeHeat: number;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Dual Fire-Saw 2-Hit Combo with full-body weight transfer:
 *  - Beat 1 (0.00 -> 0.27): Slow heavy charge — pelvis, spine, & both shoulders coil right as left arm lifts bent
 *  - Beat 2 (0.27 -> 0.42): Explosive Right -> Left X-axis whip (p^1.9) with shoulders/hips leading late elbow snap
 *  - Beat 3 (0.42 -> 0.67): Slow overhead charge — body arches back & both shoulders lift/coil right arm overhead
 *  - Beat 4 (0.67 -> 0.81): Explosive Y-axis downward slam (p^2.0) with deep hip drop & torso crunch
 *  - Beat 5 (0.81 -> 1.00): Impact hold (0.81 -> 0.86) then full-body & shoulder relax to neutral
 */
export function evaluateSwordCombo(
  rig: ObsidianFuryRig,
  progress: number,
  hit1Triggered: boolean,
  hit2Triggered: boolean,
  onMeleeImpact?: (hitIndex: 1 | 2) => void,
  onFootstepImpact?: (foot: "left" | "right") => void
): ISwordComboResult {
  let hit1 = hit1Triggered;
  let hit2 = hit2Triggered;
  let bladeHeat = 0.25;

  let stanceWeight = 0;
  let extraCrouch = 0;

  let spine1Pitch = 0, spine1Yaw = 0, spine1Roll = 0;
  let spine2Pitch = 0, spine2Yaw = 0, spine2Roll = 0;
  let headPitch = 0, headYaw = 0;

  let lClavUp = 0, lClavFwd = 0;
  let rClavUp = 0, rClavFwd = 0;

  let lSweep = 0, lLift = 0, lFlare = 0.08, lForearmLift = 0.08, lForearmRoll = 0;
  let rArmLift = 0, rArmYaw = 0, rArmFlare = 0.08, rForearmLift = 0.08;

  if (progress < 0.27) {
    // Beat 1: Slow heavy lift & waist-up coil right while lower body stays planted
    const p = progress / 0.27;
    const ease = smoothstep(p);
    const armLiftCurve = p * p; // Left arm lifts slowly, building weight into top of charge
    stanceWeight = ease;
    bladeHeat = 0.25 + 0.45 * ease;

    spine1Pitch = 0.02 * ease;
    spine1Yaw = -0.24 * ease;
    spine1Roll = 0.05 * ease;

    spine2Pitch = 0.03 * ease;
    spine2Yaw = -0.36 * ease;
    spine2Roll = 0.07 * ease;
    headYaw = 0.42 * ease;

    // Both shoulders rotate into coil
    lClavUp = 0.14 * ease;
    lClavFwd = -0.14 * ease;
    rClavUp = -0.06 * ease;
    rClavFwd = 0.12 * ease;

    lSweep = -0.68 * armLiftCurve;
    lLift = 1.15 * armLiftCurve;
    lFlare = Scalar.Lerp(0.08, 0.0, ease);
    lForearmLift = Scalar.Lerp(0.08, 0.75, ease); // Bent coiled elbow (not straight stick)
    lForearmRoll = -1.00 * ease;

    // Right arm counter-coils forward slightly before pulling back during slash
    rArmLift = 0.22 * ease;
    rArmYaw = -0.18 * ease;
    rArmFlare = Scalar.Lerp(0.08, 0.16, ease);
    rForearmLift = Scalar.Lerp(0.08, 0.55, ease);
  } else if (progress < 0.42) {
    // Beat 2: Explosive X-axis attack (Right -> Left) driven from planted hips into waist, chest & shoulders
    const p = (progress - 0.27) / 0.15;
    const snap = Math.pow(p, 1.9);
    const whipSnap = Math.pow(Math.max(0, (p - 0.30) / 0.70), 1.6);
    stanceWeight = 1.0;
    bladeHeat = 0.85;

    if (!hit1 && progress >= 0.39) {
      hit1 = true;
      onMeleeImpact?.(1);
    }

    spine1Pitch = Scalar.Lerp(0.02, 0.10, snap);
    spine1Yaw = Scalar.Lerp(-0.24, 0.28, snap);
    spine1Roll = Scalar.Lerp(0.05, -0.06, snap);

    spine2Pitch = Scalar.Lerp(0.03, 0.12, snap);
    spine2Yaw = Scalar.Lerp(-0.36, 0.46, snap);
    spine2Roll = Scalar.Lerp(0.07, -0.08, snap);
    headYaw = Scalar.Lerp(0.42, -0.44, snap);

    // Left shoulder drives forward; right shoulder & arm snap back as counterweight
    lClavUp = Scalar.Lerp(0.14, 0.08, snap);
    lClavFwd = Scalar.Lerp(-0.14, 0.20, snap);
    rClavUp = Scalar.Lerp(-0.06, 0.06, snap);
    rClavFwd = Scalar.Lerp(0.12, -0.16, snap);

    lSweep = Scalar.Lerp(-0.68, 0.72, snap);
    lLift = 1.15;
    lFlare = 0.0;
    lForearmLift = Scalar.Lerp(0.75, 0.14, whipSnap); // Elbow whips open late into contact
    lForearmRoll = -1.00;

    rArmLift = Scalar.Lerp(0.22, -0.35, snap);
    rArmYaw = Scalar.Lerp(-0.18, 0.05, snap);
    rArmFlare = Scalar.Lerp(0.16, 0.24, snap);
    rForearmLift = Scalar.Lerp(0.55, 0.42, snap);
  } else if (progress < 0.67) {
    // Beat 3: Slow heavy overhead charge — upper torso arches while lower body stays grounded
    const p = (progress - 0.42) / 0.25;
    const ease = smoothstep(p);
    const armLoad = p * p; // Right arm slowly gathers upward to peak overhead
    stanceWeight = 1.0;
    bladeHeat = Scalar.Lerp(0.85, 0.95, ease);

    spine1Pitch = Scalar.Lerp(0.10, -0.09, ease);
    spine1Yaw = Scalar.Lerp(0.28, -0.16, ease);
    spine1Roll = Scalar.Lerp(-0.06, 0.05, ease);

    spine2Pitch = Scalar.Lerp(0.12, -0.16, ease);
    spine2Yaw = Scalar.Lerp(0.46, -0.22, ease);
    spine2Roll = Scalar.Lerp(-0.08, 0.06, ease);
    headPitch = Scalar.Lerp(0.0, -0.10, ease);
    headYaw = Scalar.Lerp(-0.44, 0.24, ease);

    // Left shoulder drops/relaxes back; right shoulder lifts & pulls back into power load
    lClavUp = Scalar.Lerp(0.08, -0.08, ease);
    lClavFwd = Scalar.Lerp(0.20, -0.10, ease);
    rClavUp = Scalar.Lerp(0.06, 0.26, ease);
    rClavFwd = Scalar.Lerp(-0.16, -0.14, ease);

    lSweep = Scalar.Lerp(0.72, 0.0, ease);
    lLift = Scalar.Lerp(1.15, -0.35, ease);
    lFlare = Scalar.Lerp(0.0, 0.24, ease);
    lForearmLift = Scalar.Lerp(0.14, 0.42, ease);
    lForearmRoll = Scalar.Lerp(-1.00, 0.0, ease);

    rArmLift = Scalar.Lerp(-0.35, 2.50, armLoad);
    rArmYaw = Scalar.Lerp(0.05, 0.10, ease);
    rArmFlare = Scalar.Lerp(0.24, 0.18, ease);
    rForearmLift = Scalar.Lerp(0.42, 0.58, ease); // Bent elbow loads heavy overhead arc
  } else if (progress < 0.81) {
    // Beat 4: Explosive Y-axis downward slam (p^2.0) — upper body crunches onto planted legs
    const p = (progress - 0.67) / 0.14;
    const slam = Math.pow(p, 2.0);
    const chopSnap = Math.pow(Math.max(0, (p - 0.25) / 0.75), 1.6);
    stanceWeight = 1.0;
    extraCrouch = slam;
    bladeHeat = 1.0;

    if (!hit2 && progress >= 0.80) {
      hit2 = true;
      onMeleeImpact?.(2);
      onFootstepImpact?.("left");
    }

    spine1Pitch = Scalar.Lerp(-0.09, 0.24, slam);
    spine1Yaw = Scalar.Lerp(-0.16, 0.14, slam);
    spine1Roll = Scalar.Lerp(0.05, -0.03, slam);

    spine2Pitch = Scalar.Lerp(-0.16, 0.32, slam);
    spine2Yaw = Scalar.Lerp(-0.22, 0.20, slam);
    spine2Roll = Scalar.Lerp(0.06, -0.04, slam);
    headPitch = Scalar.Lerp(-0.10, 0.14, slam);
    headYaw = Scalar.Lerp(0.24, -0.18, slam);

    // Right shoulder crashes forward & down; left shoulder & arm drive back
    lClavUp = Scalar.Lerp(-0.08, 0.04, slam);
    lClavFwd = Scalar.Lerp(-0.10, -0.16, slam);
    rClavUp = Scalar.Lerp(0.26, -0.12, slam);
    rClavFwd = Scalar.Lerp(-0.14, 0.22, slam);

    lSweep = 0.0;
    lLift = Scalar.Lerp(-0.35, -0.45, slam);
    lFlare = Scalar.Lerp(0.24, 0.28, slam);
    lForearmLift = Scalar.Lerp(0.42, 0.34, slam);

    rArmLift = Scalar.Lerp(2.50, 0.46, slam);
    rArmYaw = Scalar.Lerp(0.10, -0.12, slam);
    rArmFlare = Scalar.Lerp(0.18, -0.10, slam);
    rForearmLift = Scalar.Lerp(0.58, 0.10, chopSnap);
  } else {
    // Beat 5: Brief heavy impact hold (0.81 -> 0.86), then upper body & both shoulders smoothly relax
    const recT = Math.max(0, (progress - 0.86) / 0.14);
    const ease = 1 - Math.cos((recT * Math.PI) / 2);
    stanceWeight = 1.0 - ease;
    extraCrouch = 1.0 - ease;
    bladeHeat = Scalar.Lerp(1.0, 0.25, ease);

    spine1Pitch = Scalar.Lerp(0.24, 0.0, ease);
    spine1Yaw = Scalar.Lerp(0.14, 0.0, ease);
    spine1Roll = Scalar.Lerp(-0.03, 0.0, ease);

    spine2Pitch = Scalar.Lerp(0.32, 0.0, ease);
    spine2Yaw = Scalar.Lerp(0.20, 0.0, ease);
    spine2Roll = Scalar.Lerp(-0.04, 0.0, ease);
    headPitch = Scalar.Lerp(0.14, 0.0, ease);
    headYaw = Scalar.Lerp(-0.18, 0.0, ease);

    lClavUp = Scalar.Lerp(0.04, 0.0, ease);
    lClavFwd = Scalar.Lerp(-0.16, 0.0, ease);
    rClavUp = Scalar.Lerp(-0.12, 0.0, ease);
    rClavFwd = Scalar.Lerp(0.22, 0.0, ease);

    lSweep = 0.0;
    lLift = Scalar.Lerp(-0.45, 0.0, ease);
    lFlare = Scalar.Lerp(0.28, 0.08, ease);
    lForearmLift = Scalar.Lerp(0.34, 0.08, ease);

    rArmLift = Scalar.Lerp(0.46, 0.0, ease);
    rArmYaw = Scalar.Lerp(-0.12, 0.0, ease);
    rArmFlare = Scalar.Lerp(-0.10, 0.08, ease);
    rForearmLift = Scalar.Lerp(0.10, 0.08, ease);
  }

  // Braced legs + slam squat compression
  const lHip = 0.14 * stanceWeight + 0.08 * extraCrouch;
  const lKnee = -0.28 * stanceWeight - 0.20 * extraCrouch;
  const lFoot = -(lHip + lKnee);

  const rHip = -0.12 * stanceWeight + 0.06 * extraCrouch;
  const rKnee = -0.24 * stanceWeight - 0.18 * extraCrouch;
  const rFoot = -(rHip + rKnee);

  rig.setPelvisYOffset(-0.08 * stanceWeight - 0.14 * extraCrouch);
  // Keep lower-body pelvis & legs grounded without twisting or tilting like a toy
  rig.rotateCore(rig.bones.pelvis, 0, 0, 0);

  rig.rotateLeg("left", "thigh", lHip, 0, 0);
  rig.rotateLeg("left", "calf", lKnee, 0, 0);
  rig.rotateLeg("left", "foot", lFoot, 0, 0);

  rig.rotateLeg("right", "thigh", rHip, 0, 0);
  rig.rotateLeg("right", "calf", rKnee, 0, 0);
  rig.rotateLeg("right", "foot", rFoot, 0, 0);

  // Torso & Head
  rig.rotateCore(rig.bones.spine1, spine1Pitch, spine1Yaw, spine1Roll);
  rig.rotateCore(rig.bones.spine2, spine2Pitch, spine2Yaw, spine2Roll);
  rig.rotateCore(rig.bones.head, headPitch, headYaw, 0);

  // Both Clavicles (L_Clavicle +Y=up, R_Clavicle -Y=up; +Z=forward)
  rig.rotateBoneAdditive(rig.bones.lClavicle, 0, lClavUp, lClavFwd);
  rig.rotateBoneAdditive(rig.bones.rClavicle, 0, -rClavUp, rClavFwd);

  rig.rotateUpperArmSweep("left", lSweep, lLift, lFlare);
  rig.rotateArm("left", "forearm", lForearmLift, lForearmRoll, 0);

  rig.rotateArm("right", "upArm", rArmLift, rArmYaw, rArmFlare);
  rig.rotateArm("right", "forearm", rForearmLift, 0, 0);

  // Clench hands into combat fists throughout swings, relaxing smoothly during follow-through recovery
  const fistWeight =
    progress < 0.14
      ? smoothstep(progress / 0.14)
      : progress >= 0.86
        ? 1 - smoothstep((progress - 0.86) / 0.14)
        : 1;
  rig.setHandFist("both", fistWeight);

  return { hit1Triggered: hit1, hit2Triggered: hit2, bladeHeat };
}
