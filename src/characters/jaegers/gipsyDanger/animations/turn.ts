import type { GipsyDangerRig } from "../rig";

/**
 * Continuous Hold-to-Turn Pivot March (Section 3C)
 *
 * Stateless, time-driven bipedal pivot march for Gipsy Danger:
 * - Cadence: ω = 2.6 rad/s (~1.2s per stomp, alternating Left/Right).
 * - Pure sagittal leg pitch lifts: exactly one foot lifts while the other is planted flat.
 * - Constant frontal-plane abduction (±0.10 rad) preserves 1.88m wide stance (zero overlap).
 * - Boot sole leveling counters thigh pitch and knee flex.
 * - Heavy upper-body banking, head lookahead into turn, and hydraulic pelvis compression.
 *
 * @param rig GipsyDanger procedural joint rig
 * @param elapsedTime Continuous elapsed time while turning in seconds
 * @param turnDir Direction: +1 for Left (CCW), -1 for Right (CW)
 */
export function evaluateTurn(
  rig: GipsyDangerRig,
  elapsedTime: number,
  turnDir: number
): void {
  // 1. Kinetic Sequencing: Upper body initiates subtle turn first (~0.18s lead-in)
  const leadInDuration = 0.18;
  const upperBodyEase = Math.min(1.0, elapsedTime / leadInDuration);

  // 2. Lower Body Cadence (ω = 2.6 rad/s, stomping begins after upper body initiates)
  const legTime = Math.max(0, elapsedTime - leadInDuration);
  const phase = legTime * 2.6;
  const sinPhase = legTime > 0 ? Math.sin(phase) : 0;

  // Leading leg lifts during [0, PI], Trailing leg lifts during [PI, 2*PI]
  const liftLead = Math.max(0, sinPhase);
  const liftTrail = Math.max(0, -sinPhase);

  // Smart First-Leg Selection:
  // - turnDir > 0 (D or S / Right / Clockwise): Right leg leads (lifts first)
  // - turnDir < 0 (A / Left / Counter-Clockwise): Left leg leads (lifts first)
  const isRightTurn = turnDir > 0;
  const liftRight = isRightTurn ? liftLead : liftTrail;
  const liftLeft = !isRightTurn ? liftLead : liftTrail;

  // Left Leg Kinematics (High-Clearing Stomp Lift: ~22° Thigh, ~37° Knee)
  const lUpLegPitch = -liftLeft * 0.38;
  const lKneePitch = liftLeft * 0.65;
  const lFootPitch = -liftLeft * 0.27; // Keeps boot sole level with deck

  // Right Leg Kinematics (High-Clearing Stomp Lift: ~22° Thigh, ~37° Knee)
  const rUpLegPitch = -liftRight * 0.38;
  const rKneePitch = liftRight * 0.65;
  const rFootPitch = -liftRight * 0.27; // Keeps boot sole level with deck

  // Outward Abduction Flare & Stance Rails during Lift:
  // Leg swings visibly outward away from the midline during its lift, then plants back onto 1.88m rail
  const rUpLegRoll = 0.10 + liftRight * 0.16;
  const rFootRoll = -rUpLegRoll;
  const lUpLegRoll = -0.10 - liftLeft * 0.16;
  const lFootRoll = -lUpLegRoll;

  // Outward Toe & Hip Rotation on Airborne Leg:
  // Right leg rotates outward to the right (-0.16 rad), Left leg rotates outward to the left (+0.16 rad)
  const rUpLegYaw = -liftRight * 0.16;
  const lUpLegYaw = liftLeft * 0.16;

  // Apply Leg Rotations
  rig.rotateBoneAdditive(rig.bones.lUpLeg, lUpLegPitch, lUpLegYaw, lUpLegRoll);
  rig.rotateBoneAdditive(rig.bones.lKnee, lKneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, lFootPitch, 0, lFootRoll);

  rig.rotateBoneAdditive(rig.bones.rUpLeg, rUpLegPitch, rUpLegYaw, rUpLegRoll);
  rig.rotateBoneAdditive(rig.bones.rKnee, rKneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, rFootPitch, 0, rFootRoll);

  // Hydraulic Pelvis Compression on Each Stomp
  const pelvisY = legTime > 0 ? -Math.abs(sinPhase) * 0.08 : 0;
  rig.setPelvisYOffset(pelvisY);

  // Upper Body Leads: Visible Torso Twist and Bank (Head has 0 independent yaw)
  // Total ~16° torso twist distributed across spine chain so chest visibly turns into the step
  const spine1Yaw = (isRightTurn ? 0.06 : -0.06) * upperBodyEase;
  const spine2Yaw = (isRightTurn ? 0.14 : -0.14) * upperBodyEase;
  const spine3Yaw = (isRightTurn ? 0.08 : -0.08) * upperBodyEase;
  const bankRoll  = (isRightTurn ? -0.05 : 0.05) * upperBodyEase;

  rig.rotateBoneAdditive(rig.bones.head, 0, 0, 0); // Head does not turn independently
  rig.rotateBoneAdditive(rig.bones.spine1, 0, spine1Yaw, bankRoll * 0.35);
  rig.rotateBoneAdditive(rig.bones.spine2, 0, spine2Yaw, bankRoll * 0.40);
  rig.rotateBoneAdditive(rig.bones.spine3, 0, spine3Yaw, bankRoll * 0.25);

  // Weighted Arm Counter-Swing during March with Initial Bracing Torque
  const armSwing = legTime > 0 ? Math.cos(phase) * 0.10 : 0;
  const armTorque = (isRightTurn ? 0.10 : -0.10) * upperBodyEase;
  rig.rotateBoneAdditive(rig.bones.lArm, 0.05 + armSwing - armTorque, 0, -0.08);
  rig.rotateBoneAdditive(rig.bones.rArm, 0.05 - armSwing + armTorque, 0, 0.08);
  rig.rotateBoneAdditive(rig.bones.lForeArm, -0.20, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rForeArm, -0.20, 0, 0);
}
