import type { GipsyDangerRig } from "../rig";

export const SIDEWALK_CYCLE_HZ = 0.72; // ~1.39s per full Lead-step + Pelvis/Follow-land cycle

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Syncs lateral root translation to the 2-phase sidestep:
 *  - Phase 1 (0.0 -> 0.5): 0 while the follow foot is planted and the lead leg steps out & lands.
 *  - Phase 2 (0.5 -> 1.0): Smoothly pulses pelvis across while the lead foot is planted and follow leg recovers.
 */
export function getSideWalkRootFactor(elapsedTime: number): number {
  const u = ((elapsedTime * SIDEWALK_CYCLE_HZ) % 1 + 1) % 1;
  if (u < 0.5) return 0;
  const p2 = (u - 0.5) / 0.5;
  const s = Math.sin(p2 * Math.PI);
  return 2.4 * s * s;
}

/**
 * Two-phase lower-body sidestep for Gipsy Danger (A / D in Aim Mode):
 *  1) Lead leg lifts, steps outward, and lands while follow leg holds weight.
 *  2) Pelvis translates across over planted lead leg while follow leg lifts, follows, and lands.
 */
export function evaluateSideWalk(
  rig: GipsyDangerRig,
  t: number,
  strafeDir: number,
  lastStepPhase: number,
  onFootstepImpact?: (foot: "left" | "right") => void,
  ampScale: number = 1
): number {
  const dir = strafeDir >= 0 ? 1 : -1;
  const u = ((t * SIDEWALK_CYCLE_HZ) % 1 + 1) % 1;

  let leadLift = 0;
  let leadOut = 0.14;
  let followLift = 0;
  let followOut = 0.14;
  let pelvisRoll = 0;
  let pelvisDip = 0;

  if (u < 0.5) {
    // Phase 1: Follow leg planted, Lead leg lifts -> abducts wide -> lands at u = 0.5
    const p1 = u / 0.5;
    leadLift = Math.sin(p1 * Math.PI);
    leadOut = 0.14 + smoothstep(p1) * 0.18;
    pelvisRoll = -dir * 0.04 * smoothstep(Math.min(1, p1 * 1.4));
    pelvisDip = -leadLift * 0.03;
  } else {
    // Phase 2: Lead leg planted (eases wide -> stance as pelvis shifts over it); Follow leg lifts, follows, & lands
    const p2 = (u - 0.5) / 0.5;
    leadOut = 0.32 - smoothstep(p2) * 0.18;

    const liftT = Math.max(0, Math.min(1, (p2 - 0.06) / 0.88));
    followLift = Math.sin(liftT * Math.PI);
    followOut = 0.14 + Math.sin(p2 * Math.PI) * 0.09;

    pelvisRoll = dir * (-0.04 + smoothstep(p2) * 0.07) * (1 - p2 * 0.3);
    pelvisDip = -Math.sin(p2 * Math.PI) * 0.05;
  }

  const rLift = (dir > 0 ? leadLift : followLift) * ampScale;
  const rRoll = (dir > 0 ? leadOut : followOut) * ampScale;
  const lLift = (dir < 0 ? leadLift : followLift) * ampScale;
  const lRoll = -(dir < 0 ? leadOut : followOut) * ampScale;

  const rPitch = -rLift * 0.22;
  const rKnee = 0.06 * ampScale + rLift * 0.32;
  const rFootPitch = -(rPitch + rKnee) * 0.85;

  const lPitch = -lLift * 0.22;
  const lKnee = 0.06 * ampScale + lLift * 0.32;
  const lFootPitch = -(lPitch + lKnee) * 0.85;

  rig.rotateBoneAdditive(rig.bones.lUpLeg, lPitch, 0, lRoll);
  rig.rotateBoneAdditive(rig.bones.lKnee, lKnee, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, lFootPitch, 0, -lRoll);

  rig.rotateBoneAdditive(rig.bones.rUpLeg, rPitch, 0, rRoll);
  rig.rotateBoneAdditive(rig.bones.rKnee, rKnee, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, rFootPitch, 0, -rRoll);

  rig.setPelvisYOffset(pelvisDip * ampScale);
  rig.rotateBoneAdditive(rig.bones.pelvis, 0, 0, pelvisRoll * ampScale);

  rig.rotateBoneAdditive(rig.bones.spine1, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.spine2, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.spine3, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.head, 0, 0, 0);

  rig.rotateBoneAdditive(rig.bones.lArm, 0.05, 0, -0.08);
  rig.rotateBoneAdditive(rig.bones.lForeArm, -0.20, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rArm, 0.05, 0, 0.08);
  rig.rotateBoneAdditive(rig.bones.rForeArm, -0.20, 0, 0);

  if (onFootstepImpact && ampScale > 0.3) {
    if (lastStepPhase < 0.5 && u >= 0.5) {
      onFootstepImpact(dir > 0 ? "right" : "left"); // Lead foot lands
    } else if (lastStepPhase > 0.5 && u < 0.5) {
      onFootstepImpact(dir > 0 ? "left" : "right"); // Follow foot lands
    }
  }
  return u;
}
