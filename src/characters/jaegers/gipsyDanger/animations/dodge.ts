import type { GipsyDangerRig } from "../rig";

// ── Dodge Tuning Constants ───────────────────────────────────────────────────
export const DODGE_DURATION = 0.95;          // Total dodge cycle duration (seconds)
const DODGE_PLANT_AT = 0.36;                 // Normalized time when lead foot plants & lateral surge begins
const DODGE_TRAVEL_END = 0.82;               // Normalized time when lateral surge stops & trail foot lands
const DODGE_SURGE_WINDOW = DODGE_TRAVEL_END - DODGE_PLANT_AT;
const DODGE_PEAK_SPEED = 65.0;               // Peak lateral speed (m/s) -> ~18.1m total dodge distance

const DODGE_SLIP_HOLD_START = 0.30;          // Upper-body twist fully reached
const DODGE_SLIP_HOLD_END = 0.72;            // Upper-body twist begins squaring back
const DODGE_PELVIS_DIP = -0.18;              // Hip vertical drop matched to athletic stance knee bend
const DODGE_TORSO_LEAN_ROLL = 0.09;          // Subtle lateral body lean into the sidestep
const DODGE_HEAD_COUNTER_ROLL = 0.52;        // Conn-Pod counter-roll keeping head locked forward

const DODGE_LEAD_FLARE = 0.34;               // Outward leg reach (rad, ~19.5 deg) keeping planted boot grounded
const DODGE_STEP_HIP_LIFT = 0.24;            // Thigh swing lift during Beat 1 & Beat 2 steps
const DODGE_STEP_KNEE_FLEX = 0.44;           // Knee bend clearance during Beat 1 & Beat 2 steps
const DODGE_BASE_STANCE_HIP = -0.26;         // Athletic hip flex absorbing DODGE_PELVIS_DIP without sinking boots
const DODGE_BASE_STANCE_KNEE = 0.51;         // Matching knee flex keeping planted soles flush on deck
const DODGE_STANCE_RAIL_ROLL = 0.06;         // Minimum hip abduction keeping boots apart

const smoothstep = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/**
 * Waits until the lead foot plants at DODGE_PLANT_AT, then pulls the pelvis over
 * the planted lead leg during [DODGE_PLANT_AT..DODGE_TRAVEL_END] (~18.2m) while trailing leg is airborne.
 */
export function getDodgeLateralSpeed(progress: number): number {
  if (progress <= DODGE_PLANT_AT || progress >= DODGE_TRAVEL_END) return 0;
  const surgeP = (progress - DODGE_PLANT_AT) / DODGE_SURGE_WINDOW;
  return Math.sin(surgeP * Math.PI) * DODGE_PEAK_SPEED;
}

/**
 * Boss Samurai / Bullet-Slip Lateral Dodge (Phase 2 — F + A / F + D):
 * - Beat 1 [0..DODGE_PLANT_AT]: Root anchored (0 m/s); lead leg steps wide (~18m) and plants.
 * - Beat 2 [DODGE_PLANT_AT..DODGE_TRAVEL_END]: Lead leg un-flares in lockstep with root travel
 *   so the planted foot stays pinned while trailing leg lifts cleanly to close stance.
 * - Beat 3 [DODGE_TRAVEL_END..1.0]: Both feet grounded; torso settles back square.
 *
 * @param rig GipsyDanger procedural joint rig
 * @param progress Normalized dodge progress [0..1]
 * @param dodgeDir -1 = Gipsy's Left side, +1 = Gipsy's Right side
 * @param stompFired Whether the lead foot plant impact has fired
 * @param onFootstepImpact Callback for ground tremor and water ripple on plant
 */
export function evaluateDodge(
  rig: GipsyDangerRig,
  progress: number,
  dodgeDir: -1 | 1,
  stompFired: boolean,
  onFootstepImpact?: (foot: "left" | "right") => void
): boolean {
  let fired = stompFired;
  const isRight = dodgeDir > 0;

  // Plateau slip envelope: ease in, hold edge-slip, square up
  const slipCurve =
    progress < DODGE_SLIP_HOLD_START
      ? smoothstep(progress / DODGE_SLIP_HOLD_START)
      : progress < DODGE_SLIP_HOLD_END
        ? 1.0
        : 1.0 - smoothstep((progress - DODGE_SLIP_HOLD_END) / (1.0 - DODGE_SLIP_HOLD_END));

  // Trigger heavy plant tremor right as the lead step lands at DODGE_PLANT_AT
  if (!fired && progress >= DODGE_PLANT_AT) {
    fired = true;
    if (onFootstepImpact) onFootstepImpact(isRight ? "right" : "left");
  }

  // 1. Upper-Body Edge-Slip: Turn chest toward passing line (+yaw = A/Left on F+D, -yaw = D/Right on F+A)
  const pelvisDip = DODGE_PELVIS_DIP * slipCurve;
  const leanRoll = dodgeDir * DODGE_TORSO_LEAN_ROLL * slipCurve;
  const spineTwist = dodgeDir * slipCurve;

  rig.setPelvisYOffset(pelvisDip);
  rig.rotateBoneAdditive(rig.bones.pelvis, 0, spineTwist * 0.14, leanRoll * 0.4);

  rig.rotateBoneAdditive(rig.bones.spine1, -0.04 * slipCurve, spineTwist * 0.14, leanRoll * 0.4);
  rig.rotateBoneAdditive(rig.bones.spine2, -0.02 * slipCurve, spineTwist * 0.24, leanRoll * 0.35);
  rig.rotateBoneAdditive(rig.bones.spine3, 0, spineTwist * 0.18, leanRoll * 0.25);

  // Head_08 counter-rolls in opposite direction to keep Conn-Pod locked straight forward
  rig.rotateBoneAdditive(rig.bones.head, 0.03 * slipCurve, 0, -dodgeDir * DODGE_HEAD_COUNTER_ROLL * slipCurve);

  // 2. Zero-Skate 2-Beat Step Legs
  const leadLift = progress < DODGE_PLANT_AT ? Math.sin((progress / DODGE_PLANT_AT) * Math.PI) : 0;
  const leadFlare =
    progress < DODGE_PLANT_AT
      ? smoothstep(progress / DODGE_PLANT_AT) * DODGE_LEAD_FLARE
      : progress < DODGE_TRAVEL_END
        ? (1 - smoothstep((progress - DODGE_PLANT_AT) / DODGE_SURGE_WINDOW)) * DODGE_LEAD_FLARE
        : 0;

  const trailLift =
    progress >= DODGE_PLANT_AT && progress <= DODGE_TRAVEL_END
      ? Math.sin(((progress - DODGE_PLANT_AT) / DODGE_SURGE_WINDOW) * Math.PI)
      : 0;

  const lLift = !isRight ? leadLift : trailLift;
  const rLift = isRight ? leadLift : trailLift;

  const lOutFlare = !isRight ? leadFlare : 0;
  const rOutFlare = isRight ? leadFlare : 0;

  // Quadratic flare relief straightens the abducted lead leg to meet the deck, then bends smoothly as stance closes
  const lFlareFrac = lOutFlare / DODGE_LEAD_FLARE;
  const rFlareFrac = rOutFlare / DODGE_LEAD_FLARE;
  const lStanceScale = slipCurve * (1 - 0.82 * lFlareFrac * lFlareFrac);
  const rStanceScale = slipCurve * (1 - 0.82 * rFlareFrac * rFlareFrac);

  const lUpPitch = -lLift * DODGE_STEP_HIP_LIFT + DODGE_BASE_STANCE_HIP * lStanceScale;
  const lKneePitch = lLift * DODGE_STEP_KNEE_FLEX + DODGE_BASE_STANCE_KNEE * lStanceScale;
  const lFootPitch = -(lUpPitch + lKneePitch) * 0.94;

  const rUpPitch = -rLift * DODGE_STEP_HIP_LIFT + DODGE_BASE_STANCE_HIP * rStanceScale;
  const rKneePitch = rLift * DODGE_STEP_KNEE_FLEX + DODGE_BASE_STANCE_KNEE * rStanceScale;
  const rFootPitch = -(rUpPitch + rKneePitch) * 0.94;

  rig.rotateBoneAdditive(rig.bones.lUpLeg, lUpPitch, -lLift * 0.14, -DODGE_STANCE_RAIL_ROLL - lOutFlare);
  rig.rotateBoneAdditive(rig.bones.lKnee, lKneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, lFootPitch, 0, DODGE_STANCE_RAIL_ROLL + lOutFlare);

  rig.rotateBoneAdditive(rig.bones.rUpLeg, rUpPitch, rLift * 0.14, DODGE_STANCE_RAIL_ROLL + rOutFlare);
  rig.rotateBoneAdditive(rig.bones.rKnee, rKneePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, rFootPitch, 0, -DODGE_STANCE_RAIL_ROLL - rOutFlare);

  // 3. Composed Samurai Arms: Lead arm relaxed low ready to counter, trailing arm tucked tight
  const leadArmPitch = 0.08 * slipCurve;
  const leadForePitch = -0.32 * slipCurve - 0.15;
  const trailArmPitch = -0.22 * slipCurve;
  const trailForePitch = -0.68 * slipCurve - 0.15;

  rig.rotateBoneAdditive(rig.bones.lCollar, 0, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rCollar, 0, 0, 0);

  rig.rotateBoneAdditive(
    rig.bones.lArm,
    !isRight ? leadArmPitch : trailArmPitch,
    !isRight ? 0 : -0.18 * slipCurve,
    !isRight ? -0.14 * slipCurve - 0.05 : -0.06 * slipCurve - 0.05
  );
  rig.rotateBoneAdditive(
    rig.bones.rArm,
    isRight ? leadArmPitch : trailArmPitch,
    isRight ? 0 : 0.18 * slipCurve,
    isRight ? 0.14 * slipCurve + 0.05 : 0.06 * slipCurve + 0.05
  );
  rig.rotateBoneAdditive(rig.bones.lForeArm, !isRight ? leadForePitch : trailForePitch, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rForeArm, isRight ? leadForePitch : trailForePitch, 0, 0);
  rig.clenchBothFists(0.50 * slipCurve);

  return fired;
}
