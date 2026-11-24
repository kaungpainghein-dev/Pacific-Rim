import type { GipsyDangerRig } from "../rig";
import { Scalar } from "@babylonjs/core/Maths/math.scalar";

export function evaluatePunch(
  rig: GipsyDangerRig,
  progress: number,
  punchImpactTriggered: boolean,
  onPunchImpact?: () => void,
  onFootstepImpact?: (foot: "left" | "right") => void
): boolean {
  let impactFired = punchImpactTriggered;

  let spine1Roll = 0, spine1Yaw = 0;
  let spine2Roll = 0, spine2Yaw = 0;
  let spine3Roll = 0, spine3Yaw = 0, spine3Pitch = 0;
  let headPitch = 0; // Rigid Conn-Pod: pure X pitch only (zero yaw, zero roll)
  let rCollarPitch = 0, rCollarYaw = 0, rCollarRoll = 0;
  let rShoulderPitch = 0, rShoulderYaw = 0;
  let rArmPitch = 0, rArmYaw = 0, rArmRoll = 0;
  let rForeArmExtend = 0;
  let rWristPitch = 0, rWristYaw = 0;
  let lArmPitch = 0, lForeArmPitch = 0;

  // Braced Combat Stance: Step -> Lock -> Reset
  let lUpLegPitch = 0;
  let lKneePitch = 0;
  let lFootPitch = 0;

  let rUpLegPitch = 0;
  let rUpLegYaw = 0;
  let rFootPitch = 0;

  if (progress < 0.52) {
    // ─────────────────────────────────────────────────────────────
    // Phase 1: Hydraulic Load & Coil (~1.3s)
    // Legs step once into combat stance: lead foot steps, rear foot anchors
    // ─────────────────────────────────────────────────────────────
    const p = progress / 0.52;
    const ease = p * p; // Smooth acceleration into step & plant

    rig.clenchRightFist(p);

    // Left leg: lead step forward (-0.06 pitch) with transit knee clearance
    lUpLegPitch = -0.06 * ease;
    lKneePitch = Math.sin(p * Math.PI) * 0.08; // subtle lift during transit, snaps to 0 at 0.52
    lFootPitch = -(lUpLegPitch + lKneePitch);   // sole stays parallel/flush

    // Right leg: rotates outward (+0.22 yaw) and anchors slightly back (+0.06 pitch)
    rUpLegYaw = 0.22 * ease;
    rUpLegPitch = 0.06 * ease;
    rFootPitch = -rUpLegPitch; // sole stays flat on platform

    // Torso yaw & roll coiling right
    spine1Roll = 0.06 * ease;
    spine1Yaw = -0.16 * ease;

    spine2Roll = 0.10 * ease;
    spine2Yaw = -0.32 * ease;

    spine3Roll = 0.08 * ease;
    spine3Yaw = -0.22 * ease;
    spine3Pitch = 0.04 * ease;

    // Head: rigid Conn-Pod chin tuck
    headPitch = -0.05 * ease;

    // Right shoulder shrugs UP & arm chambers with elbow flared OUT and UP
    rCollarPitch = -0.15 * ease;
    rCollarYaw = -0.18 * ease;
    rCollarRoll = 0.25 * ease;

    rShoulderPitch = 0.20 * ease;
    rShoulderYaw = -0.20 * ease;

    rArmPitch = 0.45 * ease; // Chambered high
    rArmYaw = -0.15 * ease;
    rArmRoll = 0.55 * ease;  // Flared elbow outward & up away from ribs
    rForeArmExtend = -1.40 * ease; // Deep ~80° elbow chamber
    rWristPitch = -0.15 * ease;
    rWristYaw = 0.0; // Wrist held vertical during chamber

    // Left arm rises into high defensive guard
    lArmPitch = -0.35 * ease;
    lForeArmPitch = -1.45 * ease;

  } else if (progress < 0.65) {
    // ─────────────────────────────────────────────────────────────
    // Phase 2: Explosive Cross Strike (~0.32s)
    // LEGS ARE 100% FROZEN in braced stance; zero foot movement while punch snaps
    // ─────────────────────────────────────────────────────────────
    const p = (progress - 0.52) / 0.13;
    const ease = Math.pow(p, 1.8);

    rig.clenchRightFist(1.0);

    // Both legs remain completely locked in braced stance
    lUpLegPitch = -0.06;
    lKneePitch = 0.0;
    lFootPitch = 0.06;

    rUpLegYaw = 0.22;
    rUpLegPitch = 0.06;
    rFootPitch = -0.06;

    // Torso snaps through
    spine1Roll = Scalar.Lerp(0.06, -0.03, ease);
    spine1Yaw = Scalar.Lerp(-0.16, 0.22, ease);

    spine2Roll = Scalar.Lerp(0.10, -0.05, ease);
    spine2Yaw = Scalar.Lerp(-0.32, 0.42, ease);

    spine3Roll = Scalar.Lerp(0.08, -0.04, ease);
    spine3Yaw = Scalar.Lerp(-0.22, 0.35, ease);
    spine3Pitch = Scalar.Lerp(0.04, -0.05, ease);

    headPitch = Scalar.Lerp(-0.05, -0.08, ease);

    // Elevated shoulder line & overhand arm extension
    rCollarPitch = Scalar.Lerp(-0.15, 0.35, ease);
    rCollarYaw = Scalar.Lerp(-0.18, 0.20, ease);
    rCollarRoll = Scalar.Lerp(0.25, 0.30, ease);

    rShoulderPitch = Scalar.Lerp(0.20, 0.25, ease);
    rShoulderYaw = Scalar.Lerp(-0.20, -0.15, ease);

    rArmPitch = Scalar.Lerp(0.45, -1.68, ease);
    rArmYaw = Scalar.Lerp(-0.15, 0.15, ease);
    rArmRoll = Scalar.Lerp(0.55, 0.45, ease);
    rForeArmExtend = Scalar.Lerp(-1.40, 0.0, ease);
    rWristPitch = Scalar.Lerp(-0.15, 0.0, ease);

    // Late-snap wrist corkscrew: triggers in the back half (0.58 -> 0.65) for sharp impact snap
    if (progress < 0.58) {
      rWristYaw = 0.0;
    } else {
      const snapP = (progress - 0.58) / 0.07;
      rWristYaw = Scalar.Lerp(0.0, -1.45, Math.pow(snapP, 1.5));
    }

    // Left arm counter-guard: pulls tight into ribs
    lArmPitch = Scalar.Lerp(-0.35, 0.30, ease);
    lForeArmPitch = Scalar.Lerp(-1.45, -1.70, ease);

  } else {
    // ─────────────────────────────────────────────────────────────
    // Phase 3: Hydraulic Recoil & Reset (~0.88s)
    // Both legs smoothly reverse back to neutral together as arm retracts
    // ─────────────────────────────────────────────────────────────
    if (!impactFired) {
      impactFired = true;
      if (onPunchImpact) onPunchImpact();
      if (onFootstepImpact) onFootstepImpact("right");
    }

    const p = (progress - 0.65) / 0.35;
    const ease = 1 - Math.cos((p * Math.PI) / 2); // Smooth cosine deceleration back to neutral

    rig.clenchRightFist(1.0 - ease);

    // Legs smoothly reset back to neutral (0.0)
    lUpLegPitch = Scalar.Lerp(-0.06, 0.0, ease);
    lKneePitch = 0.0;
    lFootPitch = Scalar.Lerp(0.06, 0.0, ease);

    rUpLegYaw = Scalar.Lerp(0.22, 0.0, ease);
    rUpLegPitch = Scalar.Lerp(0.06, 0.0, ease);
    rFootPitch = Scalar.Lerp(-0.06, 0.0, ease);

    spine1Roll = Scalar.Lerp(-0.03, 0.0, ease);
    spine1Yaw = Scalar.Lerp(0.22, 0.0, ease);

    spine2Roll = Scalar.Lerp(-0.05, 0.0, ease);
    spine2Yaw = Scalar.Lerp(0.42, 0.0, ease);

    spine3Roll = Scalar.Lerp(-0.04, 0.0, ease);
    spine3Yaw = Scalar.Lerp(0.35, 0.0, ease);
    spine3Pitch = Scalar.Lerp(-0.05, 0.0, ease);

    headPitch = Scalar.Lerp(-0.08, 0.0, ease);

    rCollarPitch = Scalar.Lerp(0.35, 0.0, ease);
    rCollarYaw = Scalar.Lerp(0.20, 0.0, ease);
    rCollarRoll = Scalar.Lerp(0.30, 0.0, ease);

    rShoulderPitch = Scalar.Lerp(0.25, 0.0, ease);
    rShoulderYaw = Scalar.Lerp(-0.15, 0.0, ease);

    rArmPitch = Scalar.Lerp(-1.68, 0.0, ease);
    rArmYaw = Scalar.Lerp(0.15, 0.0, ease);
    rArmRoll = Scalar.Lerp(0.45, 0.0, ease);
    rForeArmExtend = Scalar.Lerp(0.0, 0.0, ease);
    rWristPitch = Scalar.Lerp(0.0, 0.0, ease);
    rWristYaw = Scalar.Lerp(-1.45, 0.0, ease);

    lArmPitch = Scalar.Lerp(0.30, 0.0, ease);
    lForeArmPitch = Scalar.Lerp(-1.70, 0.0, ease);
  }

  // Lower body: Planted Stance (Step -> Lock -> Reset)
  rig.setPelvisYOffset(0);
  rig.rotateBoneAdditive(rig.bones.pelvis, 0, 0, 0);

  rig.rotateBoneAdditive(rig.bones.lUpLeg, lUpLegPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lKnee, lKneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, lFootPitch, 0, 0);

  rig.rotateBoneAdditive(rig.bones.rUpLeg, rUpLegPitch, rUpLegYaw, 0);
  rig.rotateBoneAdditive(rig.bones.rKnee, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, rFootPitch, 0, 0);

  // Torso & Conn-Pod
  rig.rotateBoneAdditive(rig.bones.spine1, 0, spine1Yaw, spine1Roll);
  rig.rotateBoneAdditive(rig.bones.spine2, 0, spine2Yaw, spine2Roll);
  rig.rotateBoneAdditive(rig.bones.spine3, spine3Pitch, spine3Yaw, spine3Roll);
  rig.rotateBoneAdditive(rig.bones.head, headPitch, 0, 0); // Rigid Conn-Pod: pure X pitch only!

  // Right Arm Strike
  rig.rotateBoneAdditive(rig.bones.rCollar, rCollarPitch, rCollarYaw, rCollarRoll);
  rig.rotateBoneAdditive(rig.bones.rShoulder, rShoulderPitch, rShoulderYaw, 0);
  rig.rotateBoneAdditive(rig.bones.rArm, rArmPitch, rArmYaw, rArmRoll);
  rig.rotateBoneAdditive(rig.bones.rForeArm, rForeArmExtend, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rWrist, rWristPitch, rWristYaw, 0);

  // Left Arm Counter-Guard
  rig.rotateBoneAdditive(rig.bones.lArm, lArmPitch, 0, -0.05);
  rig.rotateBoneAdditive(rig.bones.lForeArm, lForeArmPitch, 0, 0);

  return impactFired;
}
