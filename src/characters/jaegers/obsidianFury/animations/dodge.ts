import type { ObsidianFuryRig } from "../rig";

export const DODGE_DURATION = 1.15;
const DODGE_PLANT_AT = 0.20;
const DODGE_TRAVEL_END = 0.80;
const DODGE_SURGE_WINDOW = DODGE_TRAVEL_END - DODGE_PLANT_AT;
const DODGE_PEAK_SPEED = 64.0;

const DODGE_SLIP_HOLD_START = 0.20;
const DODGE_SLIP_HOLD_END = 0.74;
const DODGE_PELVIS_DIP = -0.28;
const DODGE_TORSO_LEAN_ROLL = 0.11;
const DODGE_HEAD_COUNTER_YAW = 0.42;

const DODGE_LEAD_FLARE = 0.60;
const DODGE_STEP_HIP_LIFT = 0.28;
const DODGE_STEP_KNEE_FLEX = 0.52;
const DODGE_BASE_STANCE_HIP = 0.08;
const DODGE_BASE_STANCE_KNEE = -0.20;
const DODGE_BASE_ADDUCTION = -0.02;

const smoothstep = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/**
 * Waits until lead foot lands at DODGE_PLANT_AT, then surges root laterally over it.
 */
export function getDodgeLateralSpeed(progress: number): number {
  if (progress <= DODGE_PLANT_AT || progress >= DODGE_TRAVEL_END) return 0;
  const surgeP = (progress - DODGE_PLANT_AT) / DODGE_SURGE_WINDOW;
  return Math.sin(surgeP * Math.PI) * DODGE_PEAK_SPEED;
}

/**
 * Two-beat lateral sidestep dodge (F + A / F + D) matching Gipsy Danger's timing & slip feel.
 */
export function evaluateDodge(
  rig: ObsidianFuryRig,
  progress: number,
  dodgeDir: -1 | 1,
  stompFired: boolean,
  onFootstepImpact?: (foot: "left" | "right") => void
): boolean {
  let fired = stompFired;
  const isRight = dodgeDir > 0;

  const slipCurve =
    progress < DODGE_SLIP_HOLD_START
      ? smoothstep(progress / DODGE_SLIP_HOLD_START)
      : progress < DODGE_SLIP_HOLD_END
        ? 1.0
        : 1.0 - smoothstep((progress - DODGE_SLIP_HOLD_END) / (1.0 - DODGE_SLIP_HOLD_END));

  if (!fired && progress >= DODGE_PLANT_AT) {
    fired = true;
    onFootstepImpact?.(isRight ? "right" : "left");
  }

  const pelvisDip = DODGE_PELVIS_DIP * slipCurve;
  const leanRoll = dodgeDir * DODGE_TORSO_LEAN_ROLL * slipCurve;
  const spineTwist = dodgeDir * slipCurve;

  rig.setPelvisYOffset(pelvisDip);
  rig.rotateCore(rig.bones.pelvis, 0, spineTwist * 0.14, leanRoll * 0.4);
  rig.rotateCore(rig.bones.spine1, 0.05 * slipCurve, spineTwist * 0.18, leanRoll * 0.4);
  rig.rotateCore(rig.bones.spine2, 0.04 * slipCurve, spineTwist * 0.26, leanRoll * 0.35);
  rig.rotateCore(rig.bones.head, 0.03 * slipCurve, -dodgeDir * DODGE_HEAD_COUNTER_YAW * slipCurve, 0);

  const leadLift = progress < DODGE_PLANT_AT ? Math.sin((progress / DODGE_PLANT_AT) * Math.PI) : 0;
  const leadFlare =
    progress < DODGE_PLANT_AT
      ? smoothstep(progress / DODGE_PLANT_AT) * DODGE_LEAD_FLARE
      : progress < DODGE_TRAVEL_END
        ? (1 - smoothstep((progress - DODGE_PLANT_AT) / DODGE_SURGE_WINDOW)) * DODGE_LEAD_FLARE
        : 0;

  const trailLift =
    progress >= DODGE_PLANT_AT && progress <= DODGE_TRAVEL_END
      ? Math.sin(((progress - DODGE_PLANT_AT) / DODGE_SURGE_WINDOW) * Math.PI)
      : 0;

  const lLift = !isRight ? leadLift : trailLift;
  const rLift = isRight ? leadLift : trailLift;

  const lOut = DODGE_BASE_ADDUCTION + slipCurve * 0.08 + (!isRight ? leadFlare : 0);
  const rOut = DODGE_BASE_ADDUCTION + slipCurve * 0.08 + (isRight ? leadFlare : 0);

  const lHip = lLift * DODGE_STEP_HIP_LIFT + DODGE_BASE_STANCE_HIP * slipCurve;
  const lKnee = -lLift * DODGE_STEP_KNEE_FLEX + DODGE_BASE_STANCE_KNEE * slipCurve;
  const lFoot = -(lHip + lKnee) * 0.90;

  const rHip = rLift * DODGE_STEP_HIP_LIFT + DODGE_BASE_STANCE_HIP * slipCurve;
  const rKnee = -rLift * DODGE_STEP_KNEE_FLEX + DODGE_BASE_STANCE_KNEE * slipCurve;
  const rFoot = -(rHip + rKnee) * 0.90;

  rig.rotateLeg("left", "thigh", lHip, -0.05 + lLift * 0.08, lOut);
  rig.rotateLeg("left", "calf", lKnee, 0, 0);
  rig.rotateLeg("left", "foot", lFoot, 0, -lOut);

  rig.rotateLeg("right", "thigh", rHip, -0.05 + rLift * 0.08, rOut);
  rig.rotateLeg("right", "calf", rKnee, 0, 0);
  rig.rotateLeg("right", "foot", rFoot, 0, -rOut);

  rig.rotateBoneAdditive(rig.bones.lClavicle, 0, 0.06 * slipCurve, 0);
  rig.rotateBoneAdditive(rig.bones.rClavicle, 0, -0.06 * slipCurve, 0);
  rig.rotateArm("left", "upArm", 0.25 * slipCurve, -0.15 * slipCurve, 0.14);
  rig.rotateArm("left", "forearm", 0.55 * slipCurve + 0.10, 0, 0);
  rig.rotateArm("right", "upArm", 0.25 * slipCurve, -0.15 * slipCurve, 0.14);
  rig.rotateArm("right", "forearm", 0.55 * slipCurve + 0.10, 0, 0);

  return fired;
}
