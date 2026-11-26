import type { ObsidianFuryRig } from "../rig";

export function evaluateIdle(rig: ObsidianFuryRig, t: number): void {
  // Breathing cycle matching Gipsy Danger (~3.5s per breath)
  const breath = Math.sin(t * 1.8);
  const microShift = Math.sin(t * 0.9);

  // Spine & upper chest hydraulic rise (2-bone spine)
  rig.rotateCore(rig.bones.spine1, -breath * 0.02, 0, 0);
  rig.rotateCore(rig.bones.spine2, -breath * 0.03, 0, 0);
  rig.rotateCore(rig.bones.head, -breath * 0.01, microShift * 0.03, 0);

  // Clavicles neutral; arms flared slightly wider so forearm Fire-Saws clear the hips
  rig.rotateBoneAdditive(rig.bones.lClavicle, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rClavicle, 0, 0, 0);
  rig.rotateArm("left", "upArm", -breath * 0.03, 0, 0.08);
  rig.rotateArm("right", "upArm", -breath * 0.03, 0, 0.08);
  rig.rotateArm("left", "forearm", 0.08 - breath * 0.02, 0, 0);
  rig.rotateArm("right", "forearm", 0.08 - breath * 0.02, 0, 0);

  // Grounded solid stance
  rig.setPelvisYOffset(0);
  rig.rotateCore(rig.bones.pelvis, 0, 0, 0);
  rig.rotateLeg("left", "thigh", 0, 0, 0);
  rig.rotateLeg("right", "thigh", 0, 0, 0);
  rig.rotateLeg("left", "calf", 0, 0, 0);
  rig.rotateLeg("right", "calf", 0, 0, 0);
  rig.rotateLeg("left", "foot", 0, 0, 0);
  rig.rotateLeg("right", "foot", 0, 0, 0);
}
