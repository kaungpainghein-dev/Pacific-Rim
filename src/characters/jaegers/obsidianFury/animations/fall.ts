import type { ObsidianFuryRig } from "../rig";

export type FallPhase = "hover" | "air" | "land";

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Evaluates aerial cable-hover, heavy 700-ton braced freefall, and athletic combat landing + hydraulic uprise.
 */
export function evaluateFall(
  rig: ObsidianFuryRig,
  t: number,
  phase: FallPhase,
  progress: number,
  airVelocity: number = 0
): void {
  if (phase === "hover") {
    const sway = Math.sin(t * 1.8);
    rig.setPelvisYOffset(0);
    rig.rotateCore(rig.bones.pelvis, 0.02, 0, 0);
    rig.rotateCore(rig.bones.spine1, 0.02, 0, 0);
    rig.rotateCore(rig.bones.spine2, 0.02, 0, 0);
    rig.rotateCore(rig.bones.head, -0.04, 0, 0);

    rig.rotateBoneAdditive(rig.bones.lClavicle, 0, 0, 0);
    rig.rotateBoneAdditive(rig.bones.rClavicle, 0, 0, 0);
    rig.rotateArm("left", "upArm", 0.06 + sway * 0.025, 0, 0.07);
    rig.rotateArm("right", "upArm", 0.06 - sway * 0.025, 0, 0.07);
    rig.rotateArm("left", "forearm", 0.10, 0, 0);
    rig.rotateArm("right", "forearm", 0.10, 0, 0);

    rig.rotateLeg("left", "thigh", 0.08, 0, 0.05);
    rig.rotateLeg("right", "thigh", 0.06, 0, 0.05);
    rig.rotateLeg("left", "calf", -0.14, 0, 0);
    rig.rotateLeg("right", "calf", -0.12, 0, 0);
    rig.rotateLeg("left", "foot", 0.06, 0, 0);
    rig.rotateLeg("right", "foot", 0.06, 0, 0);
    return;
  }

  if (phase === "air") {
    const drag = Math.min(1, airVelocity / 110);
    const heavySway = Math.sin(t * 3.2) * 0.025 * drag;

    rig.setPelvisYOffset(0);
    rig.rotateCore(rig.bones.pelvis, 0.06 * drag, 0, 0);
    rig.rotateCore(rig.bones.spine1, 0.07 * drag, 0, 0);
    rig.rotateCore(rig.bones.spine2, 0.07 * drag, 0, 0);
    rig.rotateCore(rig.bones.head, -0.10 * drag, 0, 0);

    rig.rotateBoneAdditive(rig.bones.lClavicle, 0, 0, 0.14 * drag);
    rig.rotateBoneAdditive(rig.bones.rClavicle, 0, 0, 0.14 * drag);
    rig.rotateArm("left", "upArm", 0.16 + drag * 0.42 + heavySway, 0, 0.20 + drag * 0.28);
    rig.rotateArm("right", "upArm", 0.16 + drag * 0.42 - heavySway, 0, 0.20 + drag * 0.28);
    rig.rotateArm("left", "forearm", 0.24 + drag * 0.22, 0, 0);
    rig.rotateArm("right", "forearm", 0.24 + drag * 0.22, 0, 0);

    rig.rotateLeg("left", "thigh", 0.15 * drag, 0, 0.08);
    rig.rotateLeg("right", "thigh", 0.12 * drag, 0, 0.08);
    rig.rotateLeg("left", "calf", -0.28 * drag, 0, 0);
    rig.rotateLeg("right", "calf", -0.24 * drag, 0, 0);
    rig.rotateLeg("left", "foot", 0.13 * drag, 0, 0);
    rig.rotateLeg("right", "foot", 0.12 * drag, 0, 0);
    return;
  }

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
  rig.rotateCore(rig.bones.pelvis, 0.10 * torsoCurve, 0, 0);
  rig.rotateCore(rig.bones.spine1, 0.20 * torsoCurve, 0, 0);
  rig.rotateCore(rig.bones.spine2, 0.24 * torsoCurve, 0, 0);
  rig.rotateCore(rig.bones.head, -0.32 * torsoCurve, 0, 0);

  rig.rotateBoneAdditive(rig.bones.lClavicle, 0, 0, 0.06 * torsoCurve);
  rig.rotateBoneAdditive(rig.bones.rClavicle, 0, 0, 0.06 * torsoCurve);
  rig.rotateArm("left", "upArm", 0.24 * torsoCurve, 0, 0.24 * torsoCurve + 0.08);
  rig.rotateArm("right", "upArm", 0.24 * torsoCurve, 0, 0.24 * torsoCurve + 0.08);
  rig.rotateArm("left", "forearm", 0.45 * torsoCurve + 0.08, 0, 0);
  rig.rotateArm("right", "forearm", 0.45 * torsoCurve + 0.08, 0, 0);

  const hipFlex = 0.40 * legCurve;
  const kneeFlex = -0.76 * legCurve;
  rig.rotateLeg("left", "thigh", hipFlex, 0, 0.10 * legCurve);
  rig.rotateLeg("right", "thigh", hipFlex, 0, 0.10 * legCurve);
  rig.rotateLeg("left", "calf", kneeFlex, 0, 0);
  rig.rotateLeg("right", "calf", kneeFlex, 0, 0);
  rig.rotateLeg("left", "foot", -(hipFlex + kneeFlex) * 0.92, 0, 0);
  rig.rotateLeg("right", "foot", -(hipFlex + kneeFlex) * 0.92, 0, 0);
}
