import type { GipsyDangerRig } from "../rig";

export function evaluateIdle(rig: GipsyDangerRig, t: number): void {
  // Breathing cycle: ~3.5 seconds per breath
  const breath = Math.sin(t * 1.8);
  const microShift = Math.sin(t * 0.9);

  // Spine & chest hydraulic rise
  rig.rotateBoneAdditive(rig.bones.spine1, breath * 0.02, 0, 0);
  rig.rotateBoneAdditive(rig.bones.spine2, breath * 0.025, 0, 0);
  rig.rotateBoneAdditive(rig.bones.spine3, breath * 0.03, 0, 0);

  // Head micro-look
  rig.rotateBoneAdditive(rig.bones.head, breath * 0.01, microShift * 0.03, 0);

  // Arms relaxed resting posture with breathing sway
  rig.rotateBoneAdditive(rig.bones.lCollar, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rCollar, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lArm, breath * 0.03, 0, -0.05);
  rig.rotateBoneAdditive(rig.bones.rArm, breath * 0.03, 0, 0.05);
  rig.rotateBoneAdditive(rig.bones.lForeArm, -0.15 + breath * 0.02, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rForeArm, -0.15 + breath * 0.02, 0, 0);

  // Legs solid stance
  rig.setPelvisYOffset(0);
  rig.rotateBoneAdditive(rig.bones.pelvis, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lUpLeg, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rUpLeg, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lKnee, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rKnee, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, 0, 0, 0);
}
