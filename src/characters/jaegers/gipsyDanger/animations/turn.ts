import type { GipsyDangerRig } from "../rig";

export const TURN_LEAD_IN = 0.16;
export const TURN_CADENCE = 2.6;

/**
 * Returns [0..1] root yaw multiplier synced to foot contact so the body waits
 * for the lead leg to lift and rotate outward before pivoting into the plant.
 */
export function getTurnRootFactor(elapsedTime: number): number {
  const legTime = Math.max(0, elapsedTime - TURN_LEAD_IN);
  const phase = legTime * TURN_CADENCE;

  // Hold root yaw still during initial torso anticipation and lead-leg rise (0 -> 0.65*PI)
  const plantGateStart = Math.PI * 0.65;
  const plantGateEnd = Math.PI * 0.95;
  if (phase <= plantGateStart) return 0;

  const gateT = Math.min(1.0, (phase - plantGateStart) / (plantGateEnd - plantGateStart));
  const gate = gateT * gateT * (3 - 2 * gateT);

  // Peak turn authority as each foot plants (cos^2 = 1 at PI, 2*PI), slower mid-air
  const cosP = Math.cos(phase);
  return gate * (0.25 + 0.75 * cosP * cosP);
}

/**
 * Continuous Hold-to-Turn Pivot March (Section 3C)
 *
 * Stateless, time-driven bipedal pivot march for Gipsy Danger:
 * - Cadence: ω = 2.6 rad/s (~1.2s per stomp, alternating Left/Right).
 * - Smoothstep upper-body anticipation into turn direction before/during lift.
 * - Outward abduction flare and toe yaw on airborne leg matching verified rig axes.
 *
 * @param rig GipsyDanger procedural joint rig
 * @param elapsedTime Continuous elapsed time while turning in seconds
 * @param turnDir Direction: +1 for Right (CW), -1 for Left (CCW)
 */
export function evaluateTurn(
  rig: GipsyDangerRig,
  elapsedTime: number,
  turnDir: number
): void {
  // 1. Smooth Upper-Body Anticipation (~0.42s smoothstep into the turn)
  const upperT = Math.min(1.0, elapsedTime / 0.42);
  const upperBodyEase = upperT * upperT * (3 - 2 * upperT);

  // 2. Lower Body Cadence (ω = 2.6 rad/s, stomping begins after upper body starts easing)
  const legTime = Math.max(0, elapsedTime - TURN_LEAD_IN);
  const phase = legTime * TURN_CADENCE;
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

  // Outward Abduction Flare & Stance Rails during Lift
  const rUpLegRoll = 0.10 + liftRight * 0.16;
  const rFootRoll = -rUpLegRoll;
  const lUpLegRoll = -0.10 - liftLeft * 0.16;
  const lFootRoll = -lUpLegRoll;

  // Outward Toe & Hip Yaw on Airborne Leg (rig-verified: + yaw rotates Right outward, - yaw rotates Left outward)
  const rUpLegYaw = liftRight * 0.18;
  const lUpLegYaw = -liftLeft * 0.18;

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
  rig.rotateBoneAdditive(rig.bones.pelvis, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lCollar, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rCollar, 0, 0, 0);

  // Upper Body Leads: Smooth Torso Twist and Bank into Turn (rig-verified: -Yaw/+Roll = Right, +Yaw/-Roll = Left)
  const spine1Yaw = (isRightTurn ? -0.06 : 0.06) * upperBodyEase;
  const spine2Yaw = (isRightTurn ? -0.14 : 0.14) * upperBodyEase;
  const spine3Yaw = (isRightTurn ? -0.08 : 0.08) * upperBodyEase;
  const bankRoll  = (isRightTurn ? 0.05 : -0.05) * upperBodyEase;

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
