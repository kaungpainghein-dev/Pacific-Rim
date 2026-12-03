import type { GipsyDangerRig } from "../rig";

export const RUN_SPEED = 3.90; // ~1.61s full 2-step heavyweight charging stride

/**
 * Evaluates a single leg across one running stride cycle [0, 2*PI):
 *  - [0, PI]: Heavy load absorption -> deep rear push-off extension behind the leaning torso
 *  - (PI, 2*PI]: Crisp knee drive & recovery -> forward plant
 */
function evaluateRunLeg(p: number, pelvisPitch: number, ampScale: number) {
  const angle = ((p % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

  let hipPitch: number;
  let kneePitch: number;
  let footPitch: number;

  if (angle <= Math.PI) {
    // Stance & explosive push-off: sweep thigh from -0.50 (strike) back to +0.44 (rear drive)
    const stFrac = angle / Math.PI;
    const absorb = Math.sin(stFrac * Math.PI);
    const pushExtend = stFrac > 0.65 ? (stFrac - 0.65) / 0.35 : 0;
    const pushEase = pushExtend * pushExtend * (3 - 2 * pushExtend);

    hipPitch = (-0.50 + stFrac * 0.94) * ampScale;
    kneePitch = (0.14 + absorb * 0.22 - pushEase * 0.02) * ampScale;

    // L/R UpLeg rest pose is 180-deg Z-flipped relative to Pelvis, so forward pelvisPitch (-X)
    // enters the leg chain with opposite sign (-pelvisPitch)
    footPitch = -(hipPitch + kneePitch - pelvisPitch) * 0.96 + pushEase * 0.28 * ampScale;
  } else {
    // Swing & forward drive: recover from +0.44 to -0.50 without upright high-knee jogging
    const swingFrac = (angle - Math.PI) / Math.PI;
    const swingLift = Math.sin(swingFrac * Math.PI);
    const sweepEase = swingFrac * swingFrac * (3 - 2 * swingFrac);

    hipPitch = (0.44 - sweepEase * 0.94 - swingLift * 0.18) * ampScale;
    kneePitch = (0.12 + sweepEase * 0.02 + swingLift * 0.78) * ampScale;

    const toeHang = 0.28 * 0.5 * (1 + Math.cos(swingFrac * Math.PI)) * ampScale;
    footPitch = -(hipPitch + kneePitch - pelvisPitch) * 0.96 + toeHang;
  }

  return { hipPitch, kneePitch, footPitch };
}

/**
 * Evaluates Gipsy Danger's forceful marathon/charging run cycle:
 * deep forward pelvis & torso lean, heavy grounded stride, dynamic elbow whip,
 * torso counter-torque, and stabilized Conn-Pod head.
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

  // 1. Low center-of-gravity bounce, forward hip tilt, and lateral weight shift
  const pelvisBounce = (-0.06 - Math.pow(sinPhase, 2) * 0.09) * ampScale;
  rig.setPelvisYOffset(pelvisBounce);

  const pelvisPitch = -0.10 * ampScale;
  const pelvisYaw = -cosPhase * 0.09 * ampScale;
  const pelvisRoll = sinPhase * 0.045 * ampScale;
  rig.rotateBoneAdditive(rig.bones.pelvis, pelvisPitch, pelvisYaw, pelvisRoll);

  // 2. Forward charging torso lean (~20.6 deg total with pelvis), counter-rotation, and stabilized Conn-Pod
  const torsoLean = -0.26 * ampScale;
  const counterYaw = sinPhase * 0.14 * ampScale - pelvisYaw * 0.65;
  rig.rotateBoneAdditive(rig.bones.spine1, torsoLean * 0.45, counterYaw * 0.35, -pelvisRoll * 0.3);
  rig.rotateBoneAdditive(rig.bones.spine2, torsoLean * 0.35, counterYaw * 0.40, -pelvisRoll * 0.3);
  rig.rotateBoneAdditive(rig.bones.spine3, torsoLean * 0.20, counterYaw * 0.25, -pelvisRoll * 0.2);
  rig.rotateBoneAdditive(rig.bones.head, -(pelvisPitch + torsoLean) * 0.78, -counterYaw * 0.35, 0);

  // 3. Heavy leg drive
  const left = evaluateRunLeg(leftLegPhase, pelvisPitch, ampScale);
  const right = evaluateRunLeg(rightLegPhase, pelvisPitch, ampScale);

  rig.rotateBoneAdditive(rig.bones.lUpLeg, left.hipPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lKnee, left.kneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, left.footPitch, 0, 0);

  rig.rotateBoneAdditive(rig.bones.rUpLeg, right.hipPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rKnee, right.kneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, right.footPitch, 0, 0);

  // 4. Forceful opposite-phase arm drive with dynamic elbow extension on backswing
  const rArmFwd = sinPhase;
  const lArmFwd = -sinPhase;
  const shoulderFlare = 0.09 + 0.05 * ampScale;

  // Forward drive (-0.70) reaches cleanly ahead while backswing (+0.38) stays compact behind the hip
  const lArmPitch = (-0.16 - lArmFwd * 0.54) * ampScale;
  const rArmPitch = (-0.16 - rArmFwd * 0.54) * ampScale;
  const lArmYaw = Math.max(0, lArmFwd) * 0.14 * ampScale;
  const rArmYaw = -Math.max(0, rArmFwd) * 0.14 * ampScale;

  const lForeArmPitch = (-0.88 - (0.5 + 0.5 * lArmFwd) * 0.42) * ampScale;
  const rForeArmPitch = (-0.88 - (0.5 + 0.5 * rArmFwd) * 0.42) * ampScale;

  rig.rotateBoneAdditive(rig.bones.lArm, lArmPitch, lArmYaw, -shoulderFlare);
  rig.rotateBoneAdditive(rig.bones.rArm, rArmPitch, rArmYaw, shoulderFlare);
  rig.rotateBoneAdditive(rig.bones.lForeArm, lForeArmPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rForeArm, rForeArmPitch, 0, 0);

  // Keep collar armor locked to the upper chest so the neck coils don't rock with arm swing
  rig.rotateBoneAdditive(rig.bones.lCollar, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rCollar, 0, 0, 0);
  rig.clenchBothFists(0.95 * ampScale);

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
