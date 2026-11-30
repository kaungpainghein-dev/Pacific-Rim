import type { ObsidianFuryRig } from "../rig";

export const TURN_LEAD_IN = 0.08;
export const TURN_CADENCE = 3.1;

/**
 * Returns [0.20..1] root yaw multiplier synced to foot plant (matches Gipsy Danger).
 */
export function getTurnRootFactor(elapsedTime: number): number {
  const legTime = Math.max(0, elapsedTime - TURN_LEAD_IN);
  const phase = legTime * TURN_CADENCE;

  const plantGateStart = Math.PI * 0.25;
  const plantGateEnd = Math.PI * 0.55;
  if (phase <= plantGateStart) return 0.20;

  const gateT = Math.min(1.0, (phase - plantGateStart) / (plantGateEnd - plantGateStart));
  const gate = gateT * gateT * (3 - 2 * gateT);

  const cosP = Math.cos(phase);
  return 0.20 + 0.80 * gate * (0.25 + 0.75 * cosP * cosP);
}

/**
 * Continuous Hold-to-Turn pivot march matching Gipsy Danger cadence and smart leg lead.
 * @param turnDir +1 = Right (CW), -1 = Left (CCW)
 */
export function evaluateTurn(
  rig: ObsidianFuryRig,
  elapsedTime: number,
  turnDir: number
): void {
  const upperT = Math.min(1.0, elapsedTime / 0.42);
  const upperBodyEase = upperT * upperT * (3 - 2 * upperT);

  const legTime = Math.max(0, elapsedTime - TURN_LEAD_IN);
  const phase = legTime * TURN_CADENCE;
  const sinPhase = legTime > 0 ? Math.sin(phase) : 0;

  const liftLead = Math.max(0, sinPhase);
  const liftTrail = Math.max(0, -sinPhase);

  const isRightTurn = turnDir > 0;
  const liftRight = isRightTurn ? liftLead : liftTrail;
  const liftLeft = !isRightTurn ? liftLead : liftTrail;

  const lHip = liftLeft * 0.38;
  const lKnee = -liftLeft * 0.65;
  const lFoot = liftLeft * 0.27;

  const rHip = liftRight * 0.38;
  const rKnee = -liftRight * 0.65;
  const rFoot = liftRight * 0.27;

  // Rest stance is already wide; counter-adduct slightly so turning steps stay grounded under hips
  const lOut = -0.06 + liftLeft * 0.02;
  const rOut = -0.06 + liftRight * 0.02;

  rig.rotateLeg("left", "thigh", lHip, liftLeft * 0.10, lOut);
  rig.rotateLeg("left", "calf", lKnee, 0, 0);
  rig.rotateLeg("left", "foot", lFoot, 0, -lOut);

  rig.rotateLeg("right", "thigh", rHip, liftRight * 0.10, rOut);
  rig.rotateLeg("right", "calf", rKnee, 0, 0);
  rig.rotateLeg("right", "foot", rFoot, 0, -rOut);

  const pelvisY = legTime > 0 ? -Math.abs(sinPhase) * 0.08 : 0;
  rig.setPelvisYOffset(pelvisY);
  rig.rotateCore(rig.bones.pelvis, 0, 0, 0);

  // Upper body leads into turn (+yaw = Left, -yaw = Right; +roll = Right bank)
  const spine1Yaw = (isRightTurn ? -0.09 : 0.09) * upperBodyEase;
  const spine2Yaw = (isRightTurn ? -0.18 : 0.18) * upperBodyEase;
  const bankRoll = (isRightTurn ? 0.05 : -0.05) * upperBodyEase;

  rig.rotateCore(rig.bones.head, 0, 0, 0);
  rig.rotateCore(rig.bones.spine1, 0, spine1Yaw, bankRoll * 0.45);
  rig.rotateCore(rig.bones.spine2, 0, spine2Yaw, bankRoll * 0.55);

  rig.rotateBoneAdditive(rig.bones.lClavicle, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rClavicle, 0, 0, 0);

  const armSwing = legTime > 0 ? Math.cos(phase) * 0.10 : 0;
  const armTorque = (isRightTurn ? 0.10 : -0.10) * upperBodyEase;
  rig.rotateArm("left", "upArm", -0.05 - armSwing + armTorque, 0, 0.10);
  rig.rotateArm("right", "upArm", -0.05 + armSwing - armTorque, 0, 0.10);
  rig.rotateArm("left", "forearm", 0.15, 0, 0);
  rig.rotateArm("right", "forearm", 0.15, 0, 0);
}
