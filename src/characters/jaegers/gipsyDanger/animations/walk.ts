import type { GipsyDangerRig } from "../rig";

/**
 * Calculates joint angles for a single leg during a colossal bipedal walk cycle.
 * @param p Normalized phase for this leg in radians [0, 2*PI)
 * @param stairFactor Slope climbing factor (0 = flat seabed/deck, 1 = stair terraces)
 */
function evaluateLeg(p: number, stairFactor: number) {
  // Wrap phase into [0, 2*PI)
  const angle = ((p % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

  // Hip pitch: negative reaches forward, positive drives backward
  const hipAmp = 0.24 + stairFactor * 0.10;
  const hipPitch = -Math.cos(angle) * hipAmp;

  let kneePitch = 0.08; // Base hydraulic shock flex
  let footPitch = 0.0;

  if (angle <= Math.PI) {
    // ── STANCE PHASE (0 to PI): Foot planted on seabed/deck, carrying 7,000 tons ──
    // Knee compresses slightly under colossal load
    kneePitch = 0.08 + Math.sin(angle) * 0.06;
    // Ankle counter-rotates to keep sole flat and flush against ground
    footPitch = -(hipPitch + kneePitch) * 0.85;

    // Push-off toe flick as leg reaches rear extension
    if (angle > Math.PI * 0.72) {
      const pushFrac = (angle - Math.PI * 0.72) / (Math.PI * 0.28);
      footPitch -= Math.sin(pushFrac * Math.PI) * 0.12;
    }
  } else {
    // ── SWING PHASE (PI to 2*PI): Foot lifts off and drives forward ──
    const swingFrac = (angle - Math.PI) / Math.PI; // 0 to 1
    const swingLift = Math.sin(swingFrac * Math.PI);

    // Knee flexes to lift colossal foot over water and concrete stair risers
    kneePitch = 0.08 + swingLift * (0.42 + stairFactor * 0.35);

    // Ankle dorsiflexes (toes up) to prevent toe drag through seawater
    footPitch = swingLift * 0.16;
  }

  return { hipPitch, kneePitch, footPitch };
}

/**
 * Evaluates the heavyweight Pacific Rim Mark-3 Jaeger walk cycle:
 * Deliberate cadence, hydraulic compression weight-shifting, continuous forward
 * momentum lean, dynamic ankle compensation, and articulated arm swings.
 */
export function evaluateWalk(
  rig: GipsyDangerRig,
  t: number,
  lastStepPhase: number,
  onFootstepImpact?: (foot: "left" | "right") => void,
  stairFactor: number = 0
): number {
  // 1. Cadence: ~1.65 rad/s (~1.9s per step) reflecting 7,080 metric tons of inertia
  const walkSpeed = 1.65 - stairFactor * 0.30;
  const phase = t * walkSpeed;

  // Stride phases: left foot strikes at phase = PI/2 (norm = 0.25), right at 3*PI/2 (norm = 0.75)
  const leftLegPhase = phase - Math.PI * 0.5;
  const rightLegPhase = phase + Math.PI * 0.5;

  // 2. Pelvis Weight Shift (Hydraulic compression & lateral balance, ZERO rocking horse pitch)
  // Dip hips down by up to 12cm during foot plant weight transfer
  const pelvisDip = -Math.pow(Math.sin(phase), 2) * 0.12;
  rig.setPelvisYOffset(pelvisDip);

  // Lateral roll and yaw shift center of mass over the planted leg
  const pelvisRoll = Math.sin(phase) * 0.035;
  const pelvisYaw = -Math.cos(phase) * 0.035;
  rig.rotateBoneAdditive(rig.bones.pelvis, 0, pelvisYaw, pelvisRoll);

  // 3. Torso Forward Momentum & Spine Counter-Torque
  // Constant forward power lean driving through water/air
  const forwardLean = -0.06 - stairFactor * 0.08;
  rig.rotateBoneAdditive(rig.bones.spine1, forwardLean, 0, 0);

  // Chest counter-twists against pelvis to keep cockpit Conn-Pod tracking straight
  rig.rotateBoneAdditive(rig.bones.spine2, 0, -pelvisYaw * 0.9, -pelvisRoll * 0.5);
  rig.rotateBoneAdditive(rig.bones.head, -forwardLean * 0.4, 0, 0);

  // 4. Leg Kinematics (Plant & Swing)
  const left = evaluateLeg(leftLegPhase, stairFactor);
  const right = evaluateLeg(rightLegPhase, stairFactor);

  rig.rotateBoneAdditive(rig.bones.lUpLeg, left.hipPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lKnee, left.kneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, left.footPitch, 0, 0);

  rig.rotateBoneAdditive(rig.bones.rUpLeg, right.hipPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rKnee, right.kneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, right.footPitch, 0, 0);

  // 5. Coordinated Arm Swings with Elbow Pumping
  // Arms counterbalance legs
  const armAmp = 0.26;
  const lArmPitch = Math.cos(phase) * armAmp;
  const rArmPitch = -Math.cos(phase) * armAmp;

  // Elbows flex on forward pump and open slightly on backswing
  const lForeArm = -0.22 - Math.max(0, lArmPitch) * 0.35;
  const rForeArm = -0.22 - Math.max(0, rArmPitch) * 0.35;

  // Broad Mark-3 shoulders flare outward slightly to clear the hips
  rig.rotateBoneAdditive(rig.bones.lArm, lArmPitch, 0, -0.08);
  rig.rotateBoneAdditive(rig.bones.rArm, rArmPitch, 0, 0.08);
  rig.rotateBoneAdditive(rig.bones.lForeArm, lForeArm, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rForeArm, rForeArm, 0, 0);

  // Subtle collar hydraulic shrug with arm swing
  rig.rotateBoneAdditive(rig.bones.lCollar, lArmPitch * 0.12, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rCollar, rArmPitch * 0.12, 0, 0);

  // 6. Synchronized Footstep Impact Triggers (Exact Heel Strike)
  const currentPhaseNorm = ((phase / (Math.PI * 2)) % 1 + 1) % 1;
  if (lastStepPhase < 0.25 && currentPhaseNorm >= 0.25) {
    if (onFootstepImpact) onFootstepImpact("left");
  } else if (lastStepPhase < 0.75 && currentPhaseNorm >= 0.75) {
    if (onFootstepImpact) onFootstepImpact("right");
  }

  return currentPhaseNorm;
}
