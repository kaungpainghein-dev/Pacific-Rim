import type { GipsyDangerRig } from "../rig";

export function evaluateGuard(rig: GipsyDangerRig, weight: number): void {
  // Raise both arms in front of the chest to form a defensive shell
  rig.rotateBoneAdditive(rig.bones.lArm, -0.7 * weight, 0.4 * weight, 0.3 * weight);
  rig.rotateBoneAdditive(rig.bones.rArm, -0.7 * weight, -0.4 * weight, -0.3 * weight);
  rig.rotateBoneAdditive(rig.bones.lForeArm, -0.9 * weight, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rForeArm, -0.9 * weight, 0, 0);
}
