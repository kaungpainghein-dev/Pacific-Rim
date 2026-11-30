import type { GipsyDangerRig } from "../rig";

export type FallPhase = "hover" | "air" | "land";

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Evaluates aerial cable-hover, heavy 700-ton braced freefall, and athletic combat landing + hydraulic uprise.
 */
export function evaluateFall(
  rig: GipsyDangerRig,
  t: number,
  phase: FallPhase,
  progress: number,
  airVelocity: number = 0
): void {
  if (phase === "hover") {
    const sway = Math.sin(t * 1.8);
    rig.setPelvisYOffset(0);
    rig.rotateBoneAdditive(rig.bones.pelvis, -0.02, 0, 0);
    rig.rotateBoneAdditive(rig.bones.spine1, -0.02, 0, 0);
    rig.rotateBoneAdditive(rig.bones.spine2, -0.02, 0, 0);
    rig.rotateBoneAdditive(rig.bones.spine3, -0.02, 0, 0);
    rig.rotateBoneAdditive(rig.bones.head, 0.04, 0, 0);

    rig.rotateBoneAdditive(rig.bones.lCollar, 0, 0, 0);
    rig.rotateBoneAdditive(rig.bones.rCollar, 0, 0, 0);
    rig.rotateBoneAdditive(rig.bones.lArm, -0.06 + sway * 0.025, 0, -0.05);
    rig.rotateBoneAdditive(rig.bones.rArm, -0.06 - sway * 0.025, 0, 0.05);
    rig.rotateBoneAdditive(rig.bones.lForeArm, -0.15, 0, 0);
    rig.rotateBoneAdditive(rig.bones.rForeArm, -0.15, 0, 0);

    rig.rotateBoneAdditive(rig.bones.lUpLeg, -0.08, 0, -0.05);
    rig.rotateBoneAdditive(rig.bones.rUpLeg, -0.06, 0, 0.05);
    rig.rotateBoneAdditive(rig.bones.lKnee, 0.14, 0, 0);
    rig.rotateBoneAdditive(rig.bones.rKnee, 0.12, 0, 0);
    rig.rotateBoneAdditive(rig.bones.lFoot, -0.06, 0, 0);
    rig.rotateBoneAdditive(rig.bones.rFoot, -0.06, 0, 0);
    return;
  }

  if (phase === "air") {
    // 700-ton braced drop: heavy torso stays upright/slightly tucked, arms lag up/out with slow inertia
    const drag = Math.min(1, airVelocity / 110);
    const heavySway = Math.sin(t * 3.2) * 0.025 * drag;

    rig.setPelvisYOffset(0);
    rig.rotateBoneAdditive(rig.bones.pelvis, -0.05 * drag, 0, 0);
    rig.rotateBoneAdditive(rig.bones.spine1, -0.06 * drag, 0, 0);
    rig.rotateBoneAdditive(rig.bones.spine2, -0.06 * drag, 0, 0);
    rig.rotateBoneAdditive(rig.bones.spine3, -0.05 * drag, 0, 0);
    rig.rotateBoneAdditive(rig.bones.head, 0.08 * drag, 0, 0);

    rig.rotateBoneAdditive(rig.bones.lCollar, 0, 0, -0.14 * drag);
    rig.rotateBoneAdditive(rig.bones.rCollar, 0, 0, 0.14 * drag);
    rig.rotateBoneAdditive(rig.bones.lArm, -0.16 - drag * 0.42 + heavySway, 0, -0.20 - drag * 0.28);
    rig.rotateBoneAdditive(rig.bones.rArm, -0.16 - drag * 0.42 - heavySway, 0, 0.20 + drag * 0.28);
    rig.rotateBoneAdditive(rig.bones.lForeArm, -0.28 - drag * 0.22, 0, 0);
    rig.rotateBoneAdditive(rig.bones.rForeArm, -0.28 - drag * 0.22, 0, 0);

    // Pre-loaded shock-absorber legs underneath center of mass
    rig.rotateBoneAdditive(rig.bones.lUpLeg, -0.15 * drag, 0, -0.08);
    rig.rotateBoneAdditive(rig.bones.rUpLeg, -0.12 * drag, 0, 0.08);
    rig.rotateBoneAdditive(rig.bones.lKnee, 0.28 * drag, 0, 0);
    rig.rotateBoneAdditive(rig.bones.rKnee, 0.24 * drag, 0, 0);
    rig.rotateBoneAdditive(rig.bones.lFoot, -0.13 * drag, 0, 0);
    rig.rotateBoneAdditive(rig.bones.rFoot, -0.12 * drag, 0, 0);
    return;
  }

  // phase === "land": instant impact crunch (0 -> 0.06), brief heavy hold, then staggered stand-up
  const legCurve =
    progress < 0.06
      ? 0.45 + 0.55 * smoothstep(progress / 0.06)
      : progress < 0.28
      ? 1
      : 1 - smoothstep((progress - 0.28) / 0.62);

  const torsoCurve =
    progress < 0.08
      ? 0.30 + 0.70 * smoothstep(progress / 0.08)
      : progress < 0.38
      ? 1
      : 1 - smoothstep((progress - 0.38) / 0.62);

  rig.setPelvisYOffset(-0.34 * legCurve);
  rig.rotateBoneAdditive(rig.bones.pelvis, -0.10 * torsoCurve, 0, 0);
  rig.rotateBoneAdditive(rig.bones.spine1, -0.18 * torsoCurve, 0, 0);
  rig.rotateBoneAdditive(rig.bones.spine2, -0.22 * torsoCurve, 0, 0);
  rig.rotateBoneAdditive(rig.bones.spine3, -0.18 * torsoCurve, 0, 0);
  rig.rotateBoneAdditive(rig.bones.head, 0.32 * torsoCurve, 0, 0);

  rig.rotateBoneAdditive(rig.bones.lCollar, 0, 0, -0.06 * torsoCurve);
  rig.rotateBoneAdditive(rig.bones.rCollar, 0, 0, 0.06 * torsoCurve);
  rig.rotateBoneAdditive(rig.bones.lArm, -0.24 * torsoCurve, 0, -0.24 * torsoCurve - 0.05);
  rig.rotateBoneAdditive(rig.bones.rArm, -0.24 * torsoCurve, 0, 0.24 * torsoCurve + 0.05);
  rig.rotateBoneAdditive(rig.bones.lForeArm, -0.45 * torsoCurve - 0.15, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rForeArm, -0.45 * torsoCurve - 0.15, 0, 0);

  // Wide athletic brace rather than narrow chair-sitting knees
  const hipFlex = -0.40 * legCurve;
  const kneeFlex = 0.76 * legCurve;
  rig.rotateBoneAdditive(rig.bones.lUpLeg, hipFlex, 0, -0.10 * legCurve);
  rig.rotateBoneAdditive(rig.bones.rUpLeg, hipFlex, 0, 0.10 * legCurve);
  rig.rotateBoneAdditive(rig.bones.lKnee, kneeFlex, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rKnee, kneeFlex, 0, 0);
  rig.rotateBoneAdditive(rig.bones.lFoot, -(hipFlex + kneeFlex) * 0.92, 0, 0);
  rig.rotateBoneAdditive(rig.bones.rFoot, -(hipFlex + kneeFlex) * 0.92, 0, 0);
}
