import type { ObsidianFuryRig } from "../rig";

export const WALK_SPEED = 2.25;

function evaluateLeg(p: number, stairFactor: number, ampScale: number) {
  const angle = ((p % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

  // Hip pitch: positive swings thigh forward, negative drives backward
  const hipAmp = (0.28 + stairFactor * 0.10) * ampScale;
  let hipPitch = Math.cos(angle) * hipAmp;

  const kneeBase = -0.10 * ampScale; // Athletic knee bend for heavy stalk
  let kneePitch = kneeBase;
  let footPitch = 0;

  if (angle <= Math.PI) {
    // Stance phase (0 -> PI): foot planted under heavy weight
    kneePitch = kneeBase - Math.sin(angle) * 0.08 * ampScale;
    footPitch = -(hipPitch + kneePitch) * 0.90;

    // Push-off heel lift (126° -> 180°): negative footPitch points toe down / lifts heel
    if (angle > Math.PI * 0.70) {
      const pushT = (angle - Math.PI * 0.70) / (Math.PI * 0.30);
      const pushEase = pushT * pushT * (3 - 2 * pushT);
      footPitch -= pushEase * 0.16 * ampScale;
    }
  } else {
    // Swing phase (PI -> 2*PI): high boot lift and forward drive
    const swingFrac = (angle - Math.PI) / Math.PI;
    const swingLift = Math.sin(swingFrac * Math.PI);

    hipPitch += swingLift * (0.28 + stairFactor * 0.06) * ampScale;
    kneePitch = kneeBase - swingLift * (0.68 + stairFactor * 0.35) * ampScale;

    const toeHang = -0.15 * 0.5 * (1 + Math.cos(swingFrac * Math.PI)) * ampScale;
    footPitch = -(hipPitch + kneePitch) * 0.90 + toeHang;
  }

  return { hipPitch, kneePitch, footPitch };
}

/**
 * Heavyweight predator walk cycle for Obsidian Fury (matches Gipsy 1.65 rad/s cadence):
 * hunched aggressive torso, lifted shoulder armor pods, straight-lane heavy strides, and steady head.
 */
export function evaluateWalk(
  rig: ObsidianFuryRig,
  t: number,
  lastStepPhase: number,
  onFootstepImpact?: (foot: "left" | "right") => void,
  stairFactor: number = 0,
  ampScale: number = 1
): number {
  const walkSpeed = WALK_SPEED - stairFactor * 0.35;
  const phase = t * walkSpeed;
  const sinPhase = Math.sin(phase);

  const leftLegPhase = phase - Math.PI * 0.5;
  const rightLegPhase = phase + Math.PI * 0.5;

  // Smooth pelvis drop & controlled weight shift (stabilized by spine2 to stop upper-body shake)
  const pelvisDip = -Math.pow(sinPhase, 2) * 0.08 * ampScale;
  rig.setPelvisYOffset(pelvisDip);

  const pelvisRoll = sinPhase * 0.025 * ampScale;
  const pelvisYaw = -Math.cos(phase) * 0.03 * ampScale;
  rig.rotateCore(rig.bones.pelvis, 0, pelvisYaw, pelvisRoll);

  // Aggressive forward hunch + visor chin tuck + strong chest stabilization
  const forwardLean = (0.12 + stairFactor * 0.08) * ampScale;
  rig.rotateCore(rig.bones.spine1, forwardLean * 0.55, 0, 0);
  rig.rotateCore(rig.bones.spine2, forwardLean * 0.45, -pelvisYaw * 0.90, -pelvisRoll * 0.85);
  rig.rotateCore(rig.bones.head, 0.05 * ampScale, 0, 0);

  // Counter-adduct thighs inward to cancel the GLB thigh cone splay so legs track straight forward (no V-shape)
  const left = evaluateLeg(leftLegPhase, stairFactor, ampScale);
  const right = evaluateLeg(rightLegPhase, stairFactor, ampScale);

  const lInRoll = (-0.085 - left.hipPitch * 0.08) * ampScale;
  const rInRoll = (-0.085 - right.hipPitch * 0.08) * ampScale;
  const straightYaw = -0.05 * ampScale;

  rig.rotateLeg("left", "thigh", left.hipPitch, straightYaw, lInRoll);
  rig.rotateLeg("left", "calf", left.kneePitch, 0, 0);
  rig.rotateLeg("left", "foot", left.footPitch, 0, -lInRoll);

  rig.rotateLeg("right", "thigh", right.hipPitch, straightYaw, rInRoll);
  rig.rotateLeg("right", "calf", right.kneePitch, 0, 0);
  rig.rotateLeg("right", "foot", right.footPitch, 0, -rInRoll);

  // Synced opposite arm-leg counterbalance (+sinPhase = Left leg forward -> Right arm forward)
  const armAmp = 0.44 * ampScale;
  const lArmForward = -sinPhase * armAmp;
  const rArmForward = sinPhase * armAmp;

  const lForearm = (0.24 + Math.max(0, lArmForward) * 0.70) * ampScale;
  const rForearm = (0.24 + Math.max(0, rArmForward) * 0.70) * ampScale;

  // Smooth shoulder armor lift & heave (no rectified snap)
  const lClavUp = (0.11 + lArmForward * 0.14) * ampScale;
  const rClavUp = -(0.11 + rArmForward * 0.14) * ampScale;
  const lClavFwd = (0.06 + lArmForward * 0.12) * ampScale;
  const rClavFwd = (0.06 + rArmForward * 0.12) * ampScale;
  rig.rotateBoneAdditive(rig.bones.lClavicle, 0, lClavUp, lClavFwd);
  rig.rotateBoneAdditive(rig.bones.rClavicle, 0, rClavUp, rClavFwd);

  const shoulderFlare = 0.08 + 0.08 * ampScale;
  rig.rotateArm("left", "upArm", lArmForward, 0, shoulderFlare);
  rig.rotateArm("right", "upArm", rArmForward, 0, shoulderFlare);
  rig.rotateArm("left", "forearm", lForearm, 0, 0);
  rig.rotateArm("right", "forearm", rForearm, 0, 0);

  // Footstep impact callbacks at 0.25 (left) and 0.75 (right)
  const normPhase = ((phase % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / (Math.PI * 2);
  if (onFootstepImpact && ampScale > 0.3) {
    if (lastStepPhase < 0.25 && normPhase >= 0.25) {
      onFootstepImpact("left");
    } else if (lastStepPhase < 0.75 && normPhase >= 0.75) {
      onFootstepImpact("right");
    }
  }

  return normPhase;
}
