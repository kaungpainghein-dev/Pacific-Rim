import type { ObsidianFuryRig } from "../rig";

export const RUN_SPEED = 4.20; // ~1.50s full 2-step heavy sprint stride matching 48 m/s dash

/**
 * Evaluates a single Obsidian Fury leg across one sprint cycle [0, 2*PI):
 *  - [0, PI]: Impact cushion -> mid-stance drive -> explosive toe push-off
 *  - (PI, 2*PI]: High knee drive with deep backward calf tuck -> extension into heel-strike
 */
function evaluateRunLeg(p: number, ampScale: number) {
  const angle = ((p % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

  let hipPitch: number;
  let kneePitch: number;
  let footPitch: number;

  if (angle <= Math.PI) {
    // Stance & push-off: thigh sweeps from +0.48 (heel-strike forward) to -0.44 (toe-off back)
    const stFrac = angle / Math.PI;
    const absorb = Math.sin(stFrac * Math.PI);
    hipPitch = (0.48 - stFrac * 0.92) * ampScale;
    kneePitch = (-0.16 - absorb * 0.16) * ampScale;

    footPitch = -(hipPitch + kneePitch) * 0.88;
    if (stFrac > 0.65) {
      const pushT = (stFrac - 0.65) / 0.35;
      const pushEase = pushT * pushT * (3 - 2 * pushT);
      footPitch -= pushEase * 0.32 * ampScale;
    }
  } else {
    // Swing & high knee drive: rapid recovery from -0.44 back to +0.48 with tucked calf
    const swingFrac = (angle - Math.PI) / Math.PI;
    const swingLift = Math.sin(swingFrac * Math.PI);
    const sweepEase = swingFrac * swingFrac * (3 - 2 * swingFrac);

    hipPitch = (-0.44 + sweepEase * 0.92 + swingLift * 0.30) * ampScale;
    kneePitch = (-0.18 - swingLift * 0.94) * ampScale;

    const toeHang = -0.26 * 0.5 * (1 + Math.cos(swingFrac * Math.PI)) * ampScale;
    footPitch = -(hipPitch + kneePitch) * 0.88 + toeHang;
  }

  return { hipPitch, kneePitch, footPitch };
}

/**
 * Evaluates Obsidian Fury's aggressive predator sprint cycle:
 * hunched forward torso, stabilized visor, straight-lane leg adduction,
 * deep knee drive, opposite-phase arm swing with tucked Fire-Saws, and clenched fists.
 */
export function evaluateRun(
  rig: ObsidianFuryRig,
  t: number,
  lastStepPhase: number,
  onFootstepImpact?: (foot: "left" | "right") => void,
  ampScale: number = 1
): number {
  const phase = t * RUN_SPEED;
  const sinPhase = Math.sin(phase);
  const cosPhase = Math.cos(phase);

  // Heel-strikes occur at phase = PI/2 (left, norm 0.25) and 3*PI/2 (right, norm 0.75)
  const leftLegPhase = phase - Math.PI * 0.5;
  const rightLegPhase = phase + Math.PI * 0.5;

  // 1. Pelvis bounce, hip twist, and lateral weight shift
  const pelvisBounce = (-0.05 - Math.pow(sinPhase, 2) * 0.13) * ampScale;
  rig.setPelvisYOffset(pelvisBounce);

  const pelvisYaw = -cosPhase * 0.08 * ampScale;
  const pelvisRoll = sinPhase * 0.04 * ampScale;
  rig.rotateCore(rig.bones.pelvis, 0, pelvisYaw, pelvisRoll);

  // 2. Predator forward hunch, upper-chest counter-twist, and steady visor lock
  const forwardLean = 0.20 * ampScale;
  const counterYaw = sinPhase * 0.12 * ampScale - pelvisYaw * 0.70;
  rig.rotateCore(rig.bones.spine1, forwardLean * 0.55, counterYaw * 0.40, -pelvisRoll * 0.45);
  rig.rotateCore(rig.bones.spine2, forwardLean * 0.45, counterYaw * 0.60, -pelvisRoll * 0.45);
  rig.rotateCore(rig.bones.head, -0.11 * ampScale, -counterYaw * 0.35, 0);

  // 3. Leg swing & knee drive (counter-adduct thighs to keep sprint stride tracking straight)
  const left = evaluateRunLeg(leftLegPhase, ampScale);
  const right = evaluateRunLeg(rightLegPhase, ampScale);

  const lInRoll = (-0.075 - left.hipPitch * 0.06) * ampScale;
  const rInRoll = (-0.075 - right.hipPitch * 0.06) * ampScale;
  const straightYaw = -0.05 * ampScale;

  rig.rotateLeg("left", "thigh", left.hipPitch, straightYaw, lInRoll);
  rig.rotateLeg("left", "calf", left.kneePitch, 0, 0);
  rig.rotateLeg("left", "foot", left.footPitch, 0, -lInRoll);

  rig.rotateLeg("right", "thigh", right.hipPitch, straightYaw, rInRoll);
  rig.rotateLeg("right", "calf", right.kneePitch, 0, 0);
  rig.rotateLeg("right", "foot", right.footPitch, 0, -rInRoll);

  // 4. Opposite-phase athletic arm swing (sinPhase = +1 at left heel-strike -> right arm forward)
  const rArmFwd = sinPhase;
  const lArmFwd = -sinPhase;
  const shoulderFlare = 0.16 + 0.04 * ampScale;

  const lArmLift = (lArmFwd * 0.80 + 0.12) * ampScale;
  const rArmLift = (rArmFwd * 0.80 + 0.12) * ampScale;
  const lArmYaw = -Math.max(0, lArmFwd) * 0.16 * ampScale;
  const rArmYaw = -Math.max(0, rArmFwd) * 0.16 * ampScale;

  // Bent athletic elbows keep forearm Fire-Saws tucked tightly during forward pump
  const lForearmLift = (1.05 + Math.max(0, lArmFwd) * 0.35) * ampScale;
  const rForearmLift = (1.05 + Math.max(0, rArmFwd) * 0.35) * ampScale;

  const lClavUp = (0.10 + lArmFwd * 0.14) * ampScale;
  const rClavUp = -(0.10 + rArmFwd * 0.14) * ampScale;
  const lClavFwd = (0.06 + lArmFwd * 0.14) * ampScale;
  const rClavFwd = (0.06 + rArmFwd * 0.14) * ampScale;
  rig.rotateBoneAdditive(rig.bones.lClavicle, 0, lClavUp, lClavFwd);
  rig.rotateBoneAdditive(rig.bones.rClavicle, 0, rClavUp, rClavFwd);

  rig.rotateArm("left", "upArm", lArmLift, lArmYaw, shoulderFlare);
  rig.rotateArm("right", "upArm", rArmLift, rArmYaw, shoulderFlare);
  rig.rotateArm("left", "forearm", lForearmLift, 0, 0);
  rig.rotateArm("right", "forearm", rForearmLift, 0, 0);
  rig.setHandFist("both", 0.85 * ampScale);

  // 5. Heel-strike footstep callbacks
  const normPhase = ((phase / (Math.PI * 2)) % 1 + 1) % 1;
  if (onFootstepImpact && ampScale > 0.3) {
    if (lastStepPhase < 0.25 && normPhase >= 0.25) {
      onFootstepImpact("left");
    } else if (lastStepPhase < 0.75 && normPhase >= 0.75) {
      onFootstepImpact("right");
    }
  }

  return normPhase;
}
