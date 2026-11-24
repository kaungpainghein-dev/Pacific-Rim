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
  const phase = elapsedTime * 2.6;
  const sinPhase = Math.sin(phase);

  // Pure Sagittal Alternating Lifts (Zero Overlap / Folding)
  const liftLeft = Math.max(0, sinPhase);
  const liftRight = Math.max(0, -sinPhase);

  // Left Leg Kinematics (High-Clearing Stomp Lift: ~22° Thigh, ~37° Knee)
  const lUpLegPitch = -liftLeft * 0.38;
  const lKneePitch = liftLeft * 0.65;
  const lFootPitch = -liftLeft * 0.27; // Keeps boot sole level with deck

  // Right Leg Kinematics (High-Clearing Stomp Lift: ~22° Thigh, ~37° Knee)
  const rUpLegPitch = -liftRight * 0.38;
  const rKneePitch = liftRight * 0.65;
  const rFootPitch = -liftRight * 0.27; // Keeps boot sole level with deck

  // Constant Frontal-Plane Abduction (1.88m stance separation)
  // Right Leg: +0.10 roll (abduct outward), -0.10 foot counter-roll
  // Left Leg:  -0.10 roll (abduct outward), +0.10 foot counter-roll
  const rUpLegRoll = 0.10;
  const rFootRoll = -0.10;
  const lUpLegRoll = -0.10;
  const lFootRoll = 0.10;

  // Directional Hip Yaw into Turn on Airborne Leg (~4.6°)
  const lUpLegYaw = liftLeft * turnDir * 0.08;
  const rUpLegYaw = liftRight * turnDir * 0.08;

  // Apply Leg Rotations
  rig.rotateBoneAdditive(rig.bones.lUpLeg, lUpLegPitch, lUpLegYaw, lUpLegRoll);
  rig.rotateBoneAdditive(rig.bones.lKnee, lKneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, lFootPitch, 0, lFootRoll);

  rig.rotateBoneAdditive(rig.bones.rUpLeg, rUpLegPitch, rUpLegYaw, rUpLegRoll);
  rig.rotateBoneAdditive(rig.bones.rKnee, rKneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, rFootPitch, 0, rFootRoll);

  // Hydraulic Pelvis Compression on Each Stomp
  const pelvisY = -Math.abs(sinPhase) * 0.08;
  rig.setPelvisYOffset(pelvisY);

  // Head Lookahead & Torso Bank into the Turn
  // Babylon.js: +Y = Left, -Y = Right
  const headYaw = turnDir * 0.26;        // ~15° lookahead into turn
  const spineYaw = turnDir * 0.16;       // chest leads the hips
  const bankRoll = -turnDir * 0.05;      // 7,080-ton lateral bank

  rig.rotateBoneAdditive(rig.bones.head, 0, headYaw, 0);
  rig.rotateBoneAdditive(rig.bones.spine1, 0, spineYaw * 0.35, bankRoll * 0.35);
  rig.rotateBoneAdditive(rig.bones.spine2, 0, spineYaw * 0.40, bankRoll * 0.40);
  rig.rotateBoneAdditive(rig.bones.spine3, 0, spineYaw * 0.25, bankRoll * 0.25);

  // Weighted Arm Counter-Swing during March
  const armSwing = Math.cos(phase) * 0.10;
  rig.rotateBoneAdditive(rig.bones.lArm, 0.05 + armSwing, 0, -0.08);
  rig.rotateBoneAdditive(rig.bones.rArm, 0.05 - armSwing, 0, 0.08);
  rig.rotateBoneAdditive(rig.bones.lForeArm, -0.20, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rForeArm, -0.20, 0, 0);
}
