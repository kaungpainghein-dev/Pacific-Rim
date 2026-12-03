import type { GipsyDangerRig } from "../rig";

export const WALK_SPEED = 2.25; // ~1.40s per step matching 27.0 m/s stride

/**
 * Calculates joint angles for a single leg during a colossal bipedal walk cycle.
 * @param p Normalized phase for this leg in radians [0, 2*PI)
 * @param stairFactor Slope climbing factor (0 = flat seabed/deck, 1 = stair terraces)
 * @param ampScale Smooth ramp-in multiplier [0..1] when accelerating from a stop
 */
function evaluateLeg(p: number, stairFactor: number, ampScale: number) {
  // Wrap phase into [0, 2*PI)
  const angle = ((p % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

  // Hip pitch: negative reaches forward, positive drives backward
  const hipAmp = (0.24 + stairFactor * 0.10) * ampScale;
  let hipPitch = -Math.cos(angle) * hipAmp;

  const kneeBase = 0.08 * ampScale;
  let kneePitch = kneeBase;
  let footPitch = 0.0;

  if (angle <= Math.PI) {
    // ── STANCE PHASE (0 to PI): Foot planted on seabed/deck, carrying 7,000 tons ──
    kneePitch = kneeBase + Math.sin(angle) * 0.06 * ampScale;
    footPitch = -(hipPitch + kneePitch) * 0.90;

    // Smooth push-off heel lift (126° -> 180°): +footPitch lifts heel UP while toes stay planted
    if (angle > Math.PI * 0.70) {
      const pushT = (angle - Math.PI * 0.70) / (Math.PI * 0.30);
      const pushEase = pushT * pushT * (3 - 2 * pushT);
      footPitch += pushEase * 0.14 * ampScale;
    }
  } else {
    // ── SWING PHASE (PI to 2*PI): Foot lifts off and drives forward ──
    const swingFrac = (angle - Math.PI) / Math.PI; // 0 to 1
    const swingLift = Math.sin(swingFrac * Math.PI);

    // Extra mid-swing thigh lift + deeper knee bend so hanging toes clear the deck
    hipPitch -= swingLift * (0.20 + stairFactor * 0.06) * ampScale;
    kneePitch = kneeBase + swingLift * (0.54 + stairFactor * 0.35) * ampScale;

    // Carry push-off toe hang smoothly through mid-swing, leveling cleanly before heel-strike
    const toeHang = 0.14 * 0.5 * (1 + Math.cos(swingFrac * Math.PI)) * ampScale;
    footPitch = -(hipPitch + kneePitch) * 0.90 + toeHang;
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
  stairFactor: number = 0,
  ampScale: number = 1
): number {
  // 1. Cadence: ~2.25 rad/s (~1.40s per step) synced to 27.0 m/s forward stride
  const walkSpeed = WALK_SPEED - stairFactor * 0.35;
  const phase = t * walkSpeed;

  // Stride phases: left foot strikes at phase = PI/2 (norm = 0.25), right at 3*PI/2 (norm = 0.75)
  const leftLegPhase = phase - Math.PI * 0.5;
  const rightLegPhase = phase + Math.PI * 0.5;

  // 2. Pelvis Weight Shift (Hydraulic compression & lateral balance, ZERO rocking horse pitch)
  // Dip hips down by up to 7cm during foot plant weight transfer so swing boots keep deck clearance
  const pelvisDip = -Math.pow(Math.sin(phase), 2) * 0.07 * ampScale;
  rig.setPelvisYOffset(pelvisDip);

  // Lateral roll and yaw shift center of mass over the planted leg
  const pelvisRoll = Math.sin(phase) * 0.035 * ampScale;
  const pelvisYaw = -Math.cos(phase) * 0.035 * ampScale;
  rig.rotateBoneAdditive(rig.bones.pelvis, 0, pelvisYaw, pelvisRoll);

  // 3. Torso Forward Momentum & Spine Counter-Torque
  // Constant forward power lean driving through water/air
  const forwardLean = (-0.06 - stairFactor * 0.08) * ampScale;
  rig.rotateBoneAdditive(rig.bones.spine1, forwardLean, 0, 0);

  // Chest counter-twists against pelvis to keep cockpit Conn-Pod tracking straight
  rig.rotateBoneAdditive(rig.bones.spine2, 0, -pelvisYaw * 0.9, -pelvisRoll * 0.5);
  rig.rotateBoneAdditive(rig.bones.head, -forwardLean * 0.4, 0, 0);

  // 4. Leg Kinematics (Plant & Swing)
  const left = evaluateLeg(leftLegPhase, stairFactor, ampScale);
  const right = evaluateLeg(rightLegPhase, stairFactor, ampScale);

  rig.rotateBoneAdditive(rig.bones.lUpLeg, left.hipPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lKnee, left.kneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, left.footPitch, 0, 0);

  rig.rotateBoneAdditive(rig.bones.rUpLeg, right.hipPitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rKnee, right.kneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, right.footPitch, 0, 0);

  // 5. Coordinated Arm Swings with Higher Forward Carry & Elbow Pump
  // Counterbalance legs (sin(phase) = +1 -> left leg forward, right arm forward)
  const sinPhase = Math.sin(phase);
  const lArmFwd = -sinPhase;
  const rArmFwd = sinPhase;
  const armAmp = 0.42 * ampScale;
  const armForwardBias = -0.06 * ampScale;
  const lArmPitch = -lArmFwd * armAmp + armForwardBias;
  const rArmPitch = -rArmFwd * armAmp + armForwardBias;

  // Elbows stay naturally bent and lift higher on the forward swing instead of dangling stiffly
  const lForeArm = (-0.36 - Math.max(0, lArmFwd) * 0.34) * ampScale;
  const rForeArm = (-0.36 - Math.max(0, rArmFwd) * 0.34) * ampScale;

  // Broad Mark-3 shoulders flare outward slightly from idle (-0.05 -> -0.09) to clear the hips
  const shoulderFlare = 0.05 + 0.04 * ampScale;
  rig.rotateBoneAdditive(rig.bones.lArm, lArmPitch, 0, -shoulderFlare);
  rig.rotateBoneAdditive(rig.bones.rArm, rArmPitch, 0, shoulderFlare);
  rig.rotateBoneAdditive(rig.bones.lForeArm, lForeArm, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rForeArm, rForeArm, 0, 0);

  // Subtle collar hydraulic shrug with arm swing
  rig.rotateBoneAdditive(rig.bones.lCollar, lArmPitch * 0.10, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rCollar, rArmPitch * 0.10, 0, 0);

  // 6. Synchronized Footstep Impact Triggers (Exact Heel Strike)
  const currentPhaseNorm = ((phase / (Math.PI * 2)) % 1 + 1) % 1;
  if (lastStepPhase < 0.25 && currentPhaseNorm >= 0.25) {
    if (onFootstepImpact) onFootstepImpact("left");
  } else if (lastStepPhase < 0.75 && currentPhaseNorm >= 0.75) {
    if (onFootstepImpact) onFootstepImpact("right");
  }

  return currentPhaseNorm;
}
