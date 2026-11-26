import type { ObsidianFuryRig } from "../rig";

export const SIDEWALK_CYCLE_HZ = 0.72; // ~1.39s per full Lead-step + Pelvis/Follow-land cycle

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Syncs lateral root translation to the 2-phase sidestep:
 *  - Phase 1 (0.0 -> 0.5): 0 while follow leg holds weight and lead leg steps out & lands.
 *  - Phase 2 (0.5 -> 1.0): Pulses pelvis across over planted lead leg while follow leg recovers.
 */
export function getSideWalkRootFactor(elapsedTime: number): number {
  const u = ((elapsedTime * SIDEWALK_CYCLE_HZ) % 1 + 1) % 1;
  if (u < 0.5) return 0;
  const p2 = (u - 0.5) / 0.5;
  const s = Math.sin(p2 * Math.PI);
  return 2.4 * s * s;
}

/**
 * Two-phase lateral sidestep matching Gipsy Danger's timing with upper-body weight reaction.
 */
export function evaluateSideWalk(
  rig: ObsidianFuryRig,
  t: number,
  strafeDir: number,
  lastStepPhase: number,
  onFootstepImpact?: (foot: "left" | "right") => void,
  ampScale: number = 1
): number {
  const dir = strafeDir >= 0 ? 1 : -1;
  const u = ((t * SIDEWALK_CYCLE_HZ) % 1 + 1) % 1;

  // Neutralize Obsidian's wide rest A-stance (-0.06 base) so step stays compact
  const baseOut = -0.06;
  let leadLift = 0;
  let leadOut = baseOut;
  let followLift = 0;
  let followOut = baseOut;
  let pelvisRoll = 0;
  let pelvisDip = 0;
  let stepImpactBounce = 0;

  if (u < 0.5) {
    // Phase 1: Follow leg 100% planted; Lead leg lifts -> steps out -> lands at u = 0.5
    const p1 = u / 0.5;
    leadLift = Math.sin(p1 * Math.PI);
    leadOut = baseOut + smoothstep(p1) * 0.16;
    pelvisRoll = -dir * 0.045 * smoothstep(Math.min(1, p1 * 1.4));
    pelvisDip = -0.025 - leadLift * 0.035;
  } else {
    // Phase 2: Lead leg 100% planted; pelvis shifts across & drops; follow leg lifts AFTER lead lands
    const p2 = (u - 0.5) / 0.5;
    leadOut = baseOut + 0.16 - smoothstep(p2) * 0.16;

    const liftT = Math.max(0, Math.min(1, (p2 - 0.16) / 0.80));
    followLift = Math.sin(liftT * Math.PI);
    followOut = baseOut + followLift * 0.06;

    pelvisRoll = dir * (-0.045 + smoothstep(p2) * 0.085) * (1 - p2 * 0.3);
    pelvisDip = -0.025 - Math.sin(p2 * Math.PI) * 0.06;
    stepImpactBounce = Math.sin(Math.min(1, p2 / 0.45) * Math.PI);
  }

  const rLift = (dir > 0 ? leadLift : followLift) * ampScale;
  const rOut = (dir > 0 ? leadOut : followOut) * ampScale;
  const lLift = (dir < 0 ? leadLift : followLift) * ampScale;
  const lOut = (dir < 0 ? leadOut : followOut) * ampScale;

  const rHip = rLift * 0.24;
  const rKnee = -0.08 * ampScale - rLift * 0.36;
  const rFoot = -(rHip + rKnee) * 0.85;

  const lHip = lLift * 0.24;
  const lKnee = -0.08 * ampScale - lLift * 0.36;
  const lFoot = -(lHip + lKnee) * 0.85;

  rig.rotateLeg("left", "thigh", lHip, -0.05 * ampScale, lOut);
  rig.rotateLeg("left", "calf", lKnee, 0, 0);
  rig.rotateLeg("left", "foot", lFoot, 0, -lOut);

  rig.rotateLeg("right", "thigh", rHip, -0.05 * ampScale, rOut);
  rig.rotateLeg("right", "calf", rKnee, 0, 0);
  rig.rotateLeg("right", "foot", rFoot, 0, -rOut);

  rig.setPelvisYOffset(pelvisDip * ampScale);
  rig.rotateCore(rig.bones.pelvis, 0, 0, pelvisRoll * ampScale);

  // Upper-body absorbs stomp bounce & counter-leans into lateral transfer
  const chestBounce = (0.06 + stepImpactBounce * 0.04) * ampScale;
  rig.rotateCore(rig.bones.spine1, chestBounce * 0.5, 0, -pelvisRoll * 0.35 * ampScale);
  rig.rotateCore(rig.bones.spine2, chestBounce * 0.5, 0, -pelvisRoll * 0.45 * ampScale);
  rig.rotateCore(rig.bones.head, (0.04 + stepImpactBounce * 0.03) * ampScale, 0, -pelvisRoll * 0.20 * ampScale);

  // Shoulders & arms hold steady combat brace without vertical bounce
  rig.rotateBoneAdditive(rig.bones.lClavicle, 0, 0.08 * ampScale, 0.04 * ampScale);
  rig.rotateBoneAdditive(rig.bones.rClavicle, 0, -0.08 * ampScale, 0.04 * ampScale);
  rig.rotateArm("left", "upArm", 0.20 * ampScale, -0.10 * ampScale, 0.14 * ampScale);
  rig.rotateArm("left", "forearm", 0.42 * ampScale, 0, 0);
  rig.rotateArm("right", "upArm", 0.20 * ampScale, -0.10 * ampScale, 0.14 * ampScale);
  rig.rotateArm("right", "forearm", 0.42 * ampScale, 0, 0);

  if (onFootstepImpact && ampScale > 0.3) {
    if (lastStepPhase < 0.5 && u >= 0.5) {
      onFootstepImpact(dir > 0 ? "right" : "left"); // Lead foot lands
    } else if (lastStepPhase > 0.5 && u < 0.5) {
      onFootstepImpact(dir > 0 ? "left" : "right"); // Follow foot lands
    }
  }
  return u;
}
