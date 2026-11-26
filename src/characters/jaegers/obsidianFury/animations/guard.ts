import type { ObsidianFuryRig } from "../rig";

/**
 * Full-body armored guard stance matching Gipsy Danger's defensive stability:
 * wide planted stance, lowered center of gravity, crouched torso, and dual Fire-Saw forearm wall.
 */
export function evaluateGuard(rig: ObsidianFuryRig): void {
  // 1. Wide planted stance & lowered pelvis
  rig.setPelvisYOffset(-0.20);
  rig.rotateCore(rig.bones.pelvis, 0, -0.22, 0);

  // Lead left leg braced forward with bent knee
  rig.rotateLeg("left", "thigh", 0.16, -0.14, 0.14);
  rig.rotateLeg("left", "calf", -0.36, 0, 0);
  rig.rotateLeg("left", "foot", 0.20, 0, -0.14);

  // Rear right leg anchored back
  rig.rotateLeg("right", "thigh", -0.16, -0.18, 0.14);
  rig.rotateLeg("right", "calf", -0.26, 0, 0);
  rig.rotateLeg("right", "foot", 0.42, 0, -0.14);

  // 2. Torso crouch & head locked straight ahead against pelvis twist
  rig.rotateCore(rig.bones.spine1, 0.08, -0.10, 0);
  rig.rotateCore(rig.bones.spine2, 0.06, -0.14, 0);
  rig.rotateCore(rig.bones.head, -0.08, 0.46, 0);

  // 3. Dual forearm & Fire-Saw shield wall (angled across front, wide elbows to avoid self-clipping)
  rig.rotateBoneAdditive(rig.bones.lClavicle, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rClavicle, 0, 0, 0);

  rig.rotateArm("left", "upArm", 0.92, -0.50, 0.22);
  rig.rotateArm("left", "forearm", 0.95, 0, 0);

  rig.rotateArm("right", "upArm", 0.72, -0.44, 0.26);
  rig.rotateArm("right", "forearm", 1.05, 0, 0);

  rig.setHandFist("both", 1.0);
}
