import { Scalar } from "@babylonjs/core/Maths/math.scalar";
import type { ObsidianFuryRig } from "../rig";

export const SHOULDER_MISSILE_DURATION = 1.45;
export const SHOULDER_MISSILE_FIRE_PROGRESS = 0.38;

export interface IShoulderMissileResult {
  fireTriggered: boolean;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Ranged Shoulder Missile Salvo Stance:
 *  - 0.00 -> 0.38: Braced wide stance, torso leans slightly back & shoulder pods flare upward
 *  - 0.38 -> 0.64: Fires dual shoulder missile pods with sharp hydraulic recoil kick
 *  - 0.64 -> 1.00: Settles smoothly back to idle
 */
export function evaluateShoulderMissile(
  rig: ObsidianFuryRig,
  progress: number,
  fireTriggered: boolean,
  onMissileFire?: () => void
): IShoulderMissileResult {
  let braceWeight = 0;
  let podFlare = 0;
  let recoil = 0;

  if (progress < SHOULDER_MISSILE_FIRE_PROGRESS) {
    const ease = smoothstep(progress / SHOULDER_MISSILE_FIRE_PROGRESS);
    braceWeight = ease;
    podFlare = ease;
  } else if (progress < 0.64) {
    const p = (progress - SHOULDER_MISSILE_FIRE_PROGRESS) / (0.64 - SHOULDER_MISSILE_FIRE_PROGRESS);
    braceWeight = 1.0;
    podFlare = 1.0;
    recoil = Math.sin(p * Math.PI);
  } else {
    const ease = smoothstep((progress - 0.64) / 0.36);
    braceWeight = 1.0 - ease;
    podFlare = 1.0 - ease;
  }

  // Wide planted stance
  const lHip = 0.12 * braceWeight;
  const lKnee = -0.24 * braceWeight;
  const rHip = -0.10 * braceWeight;
  const rKnee = -0.22 * braceWeight;

  rig.setPelvisYOffset(-0.14 * braceWeight - 0.04 * recoil);
  rig.rotateCore(rig.bones.pelvis, 0, 0, 0);

  rig.rotateLeg("left", "thigh", lHip, -0.08 * braceWeight, 0.14 * braceWeight);
  rig.rotateLeg("left", "calf", lKnee, 0, 0);
  rig.rotateLeg("left", "foot", -(lHip + lKnee), 0, -0.14 * braceWeight);

  rig.rotateLeg("right", "thigh", rHip, 0.08 * braceWeight, 0.14 * braceWeight);
  rig.rotateLeg("right", "calf", rKnee, 0, 0);
  rig.rotateLeg("right", "foot", -(rHip + rKnee), 0, -0.14 * braceWeight);

  // Chest pitches slightly up/back to aim shoulder pods forward, then kicks back on launch
  const torsoPitch = -0.10 * podFlare - 0.12 * recoil;
  rig.rotateCore(rig.bones.spine1, torsoPitch * 0.45, 0, 0);
  rig.rotateCore(rig.bones.spine2, torsoPitch * 0.55, 0, 0);
  rig.rotateCore(rig.bones.head, 0.08 * podFlare + 0.06 * recoil, 0, 0);

  // Flare both clavicles/shoulder plates slightly up and back for pod clearance
  rig.rotateBoneAdditive(rig.bones.lClavicle, 0, -0.12 * podFlare, -0.18 * podFlare);
  rig.rotateBoneAdditive(rig.bones.rClavicle, 0, 0.12 * podFlare, 0.18 * podFlare);

  // Keep dual Fire-Saws dropped back & flared clear of shoulder launch trajectory
  const armDrop = Scalar.Lerp(0, -0.26, braceWeight);
  const armOut = Scalar.Lerp(0.08, 0.26, braceWeight);
  rig.rotateArm("left", "upArm", armDrop, 0, armOut);
  rig.rotateArm("right", "upArm", armDrop, 0, armOut);
  rig.rotateArm("left", "forearm", Scalar.Lerp(0.08, 0.35, braceWeight), 0, 0);
  rig.rotateArm("right", "forearm", Scalar.Lerp(0.08, 0.35, braceWeight), 0, 0);

  // Clench both hands into fists for braced rocket launch, relaxing smoothly on recover
  const fistWeight = progress < 0.64 ? smoothstep(progress / 0.16) : braceWeight;
  rig.setHandFist("both", fistWeight);

  // Trigger launch after bone poses update so socket muzzle anchors match the flared shoulder frame
  let triggered = fireTriggered;
  if (!triggered && progress >= SHOULDER_MISSILE_FIRE_PROGRESS) {
    triggered = true;
    onMissileFire?.();
  }

  return { fireTriggered: triggered };
}
