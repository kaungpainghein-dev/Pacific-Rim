import type { GipsyDangerRig } from "../rig";

/**
 * Full-Body Armored Forearm Block (Phase 1):
 * Wide planted stance with lowered center of gravity, hunched shoulders,
 * tucked Conn-Pod, clenched fists, and flared steel forearm shield wall.
 * In Plasma Mode, protects the cannon by blocking with the left forearm only
 * while aiming the right Plasmacaster forward toward the enemy.
 */
export function evaluateGuard(rig: GipsyDangerRig, isPlasmaMode: boolean = false): void {
  // 1. Wide Planted Stance & Lowered Center of Gravity
  rig.setPelvisYOffset(-0.20);
  rig.rotateBoneAdditive(rig.bones.pelvis, 0, -0.22, 0); // Angle hips slightly sideways

  // Lead Left Leg braced forward with bent knee and flat sole
  rig.rotateBoneAdditive(rig.bones.lUpLeg, -0.16, -0.14, -0.14);
  rig.rotateBoneAdditive(rig.bones.lKnee, 0.36, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, -0.20, 0, 0.14);

  // Rear Right Leg anchored back with angled foot for impact stability
  rig.rotateBoneAdditive(rig.bones.rUpLeg, 0.16, 0.18, 0.14);
  rig.rotateBoneAdditive(rig.bones.rKnee, 0.26, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, -0.42, 0, -0.14);

  // 2. Torso Crouch, Shoulder Hunch & Tucked Conn-Pod
  rig.rotateBoneAdditive(rig.bones.spine1, -0.08, -0.08, 0);
  rig.rotateBoneAdditive(rig.bones.spine2, -0.06, -0.10, 0);
  rig.rotateBoneAdditive(rig.bones.spine3, 0, -0.06, 0);
  // Head_08 counter-rolls +0.43 to cancel pelvis/spine twist and keep Conn-Pod locked straight ahead
  rig.rotateBoneAdditive(rig.bones.head, 0.08, 0, 0.43);

  // Keep rigid neck-column cowling frames (L/R Collar) bolted flush to chest
  rig.rotateBoneAdditive(rig.bones.lCollar, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rCollar, 0, 0, 0);

  // 3. Flared Armored Forearm Gauntlet Shield (outward roll keeps elbows wide, not pinched)
  rig.rotateBoneAdditive(rig.bones.lArm, -0.95, 0.55, -0.46);
  rig.rotateBoneAdditive(rig.bones.lForeArm, -1.35, 0, 0);

  if (isPlasmaMode) {
    // Lock right cannon straight ahead (-0.46 roll swings inward to cancel -0.46 pelvis/spine right twist)
    rig.rotateBoneAdditive(rig.bones.rArm, -1.32, 0.04, -0.46);
    rig.rotateBoneAdditive(rig.bones.rForeArm, -0.14, 0, 0);
    rig.clenchLeftFist(1.0);
  } else {
    rig.rotateBoneAdditive(rig.bones.rArm, -0.68, -0.42, 0.38);
    rig.rotateBoneAdditive(rig.bones.rForeArm, -1.45, 0, 0);
    // 4. Clench both fists tightly
    rig.clenchBothFists(1.0);
  }
}
