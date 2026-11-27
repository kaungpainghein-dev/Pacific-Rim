import type { GipsyDangerRig } from "../rig";

const RUN_SPEED = 3.55; // ~1.77s full 2-step heavy sprint stride

/**
 * Evaluates a single leg across one running stride cycle [0, 2*PI):
 *  - [0, PI]: Impact cushion -> mid-stance load absorption -> explosive toe push-off
 *  - (PI, 2*PI): High forward knee drive & heel tuck -> extension into heel-strike
 */
function evaluateRunLeg(p: number, ampScale: number) {
  const angle = ((p % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

  let hipPitch: number;
  let kneePitch: number;
  let footPitch: number;

  if (angle <= Math.PI) {
    // Stance & push-off phase: sweep thigh from -0.48 (heel-strike) to +0.44 (toe-off)
    const stFrac = angle / Math.PI;
    const absorb = Math.sin(stFrac * Math.PI);
    hipPitch = (-0.48 + stFrac * 0.92) * ampScale;
    kneePitch = (0.14 + absorb * 0.16) * ampScale;

    // Keep sole grounded early, then roll into heavy toe push-off from 65%..100% stance
    footPitch = -(hipPitch + kneePitch) * 0.88;
    if (stFrac > 0.65) {
      const pushT = (stFrac - 0.65) / 0.35;
      const pushEase = pushT * pushT * (3 - 2 * pushT);
      footPitch += pushEase * 0.34 * ampScale;
    }
  } else {
    // Swing & knee-drive phase: rapid recovery from +0.44 back to -0.48 with deep knee tuck
    const swingFrac = (angle - Math.PI) / Math.PI;
    const swingLift = Math.sin(swingFrac * Math.PI);
    const sweepEase = swingFrac * swingFrac * (3 - 2 * swingFrac);

    hipPitch = (0.44 - sweepEase * 0.92 - swingLift * 0.28) * ampScale;
    kneePitch = (0.16 + swingLift * 0.92) * ampScale;

    const toeHang = 0.28 * 0.5 * (1 + Math.cos(swingFrac * Math.PI)) * ampScale;
    footPitch = -(hipPitch + kneePitch) * 0.88 + toeHang;
  }

  return { hipPitch, kneePitch, footPitch };
}

/**
 * Evaluates Gipsy Danger's heavyweight charging run cycle with full leg drive,
 * deep knee tuck, opposite-phase athletic arm pump, forward torso lean, and head stabilization.
 */
export function evaluateRun(
  rig: GipsyDangerRig,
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
  const pelvisBounce = (-0.04 - Math.pow(sinPhase, 2) * 0.13) * ampScale;
  rig.setPelvisYOffset(pelvisBounce);

  const pelvisYaw = -cosPhase * 0.08 * ampScale;
  const pelvisRoll = sinPhase * 0.045 * ampScale;
  rig.rotateBoneAdditive(rig.bones.pelvis, 0, pelvisYaw, pelvisRoll);

  // 2. Forward sprint torso lean, counter-rotation, and stabilized Conn-Pod head
  const torsoLean = -0.15 * ampScale;
  const counterYaw = sinPhase * 0.11 * ampScale - pelvisYaw * 0.65;
  rig.rotateBoneAdditive(rig.bones.spine1, torsoLean * 0.55, counterYaw * 0.35, -pelvisRoll * 0.3);
  rig.rotateBoneAdditive(rig.bones.spine2, torsoLean * 0.30, counterYaw * 0.40, -pelvisRoll * 0.3);
  rig.rotateBoneAdditive(rig.bones.spine3, torsoLean * 0.15, counterYaw * 0.25, -pelvisRoll * 0.2);
  rig.rotateBoneAdditive(rig.bones.head, -torsoLean * 0.95, -counterYaw * 0.35, 0);

  // 3. Leg swing & knee drive
  const left = evaluateRunLeg(leftLegPhase, ampScale);
  const right = evaluateRunLeg(rightLegPhase, ampScale);

  rig.rotateBoneAdditive(rig.bones.lUpLeg, left.hipPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lKnee, left.kneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, left.footPitch, 0, 0);

  rig.rotateBoneAdditive(rig.bones.rUpLeg, right.hipPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rKnee, right.kneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, right.footPitch, 0, 0);

  // 4. Opposite-phase athletic arm swing (sinPhase = +1 at left heel-strike -> right arm forward)
  const rArmFwd = sinPhase;
  const lArmFwd = -sinPhase;
  const shoulderFlare = 0.08 + 0.04 * ampScale;

  // Forward drive (-pitch) reaches slightly higher than backswing (+pitch); elbows stay bent (~65-88 deg)
  const lArmPitch = (-lArmFwd * 0.78 - 0.08) * ampScale;
  const rArmPitch = (-rArmFwd * 0.78 - 0.08) * ampScale;
  const lArmYaw = Math.max(0, lArmFwd) * 0.16 * ampScale;
  const rArmYaw = -Math.max(0, rArmFwd) * 0.16 * ampScale;

  const lForeArmPitch = (-1.12 - Math.max(0, lArmFwd) * 0.38) * ampScale;
  const rForeArmPitch = (-1.12 - Math.max(0, rArmFwd) * 0.38) * ampScale;

  rig.rotateBoneAdditive(rig.bones.lArm, lArmPitch, lArmYaw, -shoulderFlare);
  rig.rotateBoneAdditive(rig.bones.rArm, rArmPitch, rArmYaw, shoulderFlare);
  rig.rotateBoneAdditive(rig.bones.lForeArm, lForeArmPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rForeArm, rForeArmPitch, 0, 0);

  // Keep collar armor locked to the upper chest so the neck coils don't rock with arm swing
  rig.rotateBoneAdditive(rig.bones.lCollar, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rCollar, 0, 0, 0);
  rig.clenchBothFists(0.85 * ampScale);

  // 5. Footstep impacts synced to heel-strike
  const currentPhaseNorm = ((phase / (Math.PI * 2)) % 1 + 1) % 1;
  if (onFootstepImpact && ampScale > 0.3) {
    if (lastStepPhase < 0.25 && currentPhaseNorm >= 0.25) {
      onFootstepImpact("left");
    } else if (lastStepPhase < 0.75 && currentPhaseNorm >= 0.75) {
      onFootstepImpact("right");
    }
  }

  return currentPhaseNorm;
}
