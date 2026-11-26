import type { Bone } from "@babylonjs/core/Bones/bone";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { OBSIDIAN_BONE_NAMES, OBSIDIAN_FINGER_FIST_SPECS } from "./modelMetaData";

export interface IObsidianFuryBones {
  rootScale: Bone | null;
  pelvis: Bone | null;
  spine1: Bone | null;
  spine2: Bone | null;
  neck: Bone | null;
  head: Bone | null;

  lClavicle: Bone | null;
  lShoulderPlate: Bone | null;
  lUpArm: Bone | null;
  lForearm: Bone | null;
  lHand: Bone | null;
  lFireSawRoot: Bone | null;
  lFireSawTip: Bone | null;

  rClavicle: Bone | null;
  rShoulderPlate: Bone | null;
  rUpArm: Bone | null;
  rForearm: Bone | null;
  rHand: Bone | null;
  rFireSawRoot: Bone | null;
  rFireSawTip: Bone | null;

  lThigh: Bone | null;
  lCalf: Bone | null;
  lFoot: Bone | null;
  lToe: Bone | null;

  rThigh: Bone | null;
  rCalf: Bone | null;
  rFoot: Bone | null;
  rToe: Bone | null;
}

/**
 * Procedural joint rig for Obsidian Fury (Puppet_* FBX->glTF skeleton).
 * Drives glTF TransformNodes directly so procedural poses persist across Babylon skeleton updates.
 */
export class ObsidianFuryRig {
  public readonly skeleton: Skeleton;
  public readonly bones: IObsidianFuryBones;
  public pelvisRestPos: Vector3 | null = null;

  private restRotations: Map<Bone, Quaternion> = new Map();
  private snapshotRotations: Map<Bone, Quaternion> = new Map();
  private snapshotPelvisZ: number = 0;
  private readonly blendTempQuat: Quaternion = new Quaternion();
  private readonly tmpDeltaQuat: Quaternion = new Quaternion();
  private readonly tmpFinalQuat: Quaternion = new Quaternion();
  private readonly tmpLiftQuat: Quaternion = new Quaternion();
  private readonly tmpFlareQuat: Quaternion = new Quaternion();
  private readonly fingerBindings: Record<
    "left" | "right",
    Array<{ bone: Bone; dy: number; dz: number }>
  >;

  constructor(skeleton: Skeleton) {
    this.skeleton = skeleton;
    this.bones = this.mapBones();
    this.fingerBindings = {
      left: OBSIDIAN_FINGER_FIST_SPECS.left.flatMap((spec) => {
        const bone = this.findBoneExact(spec.name);
        return bone ? [{ bone, dy: spec.dy, dz: spec.dz }] : [];
      }),
      right: OBSIDIAN_FINGER_FIST_SPECS.right.flatMap((spec) => {
        const bone = this.findBoneExact(spec.name);
        return bone ? [{ bone, dy: spec.dy, dz: spec.dz }] : [];
      }),
    };
    this.cacheRestRotations();

    if (this.bones.pelvis) {
      const pelvisNode = this.getNode(this.bones.pelvis);
      if (pelvisNode) {
        this.pelvisRestPos = pelvisNode.position.clone();
      }
    }

    const mappedCount = Object.values(this.bones).filter(Boolean).length;
    const totalCount = Object.keys(this.bones).length;
    console.log(`[ObsidianFuryRig] Initialized: ${mappedCount}/${totalCount} joints mapped.`);
  }

  private findBoneExact(name: string): Bone | null {
    for (const bone of this.skeleton.bones) {
      if (bone.name === name) return bone;
    }
    return null;
  }

  private mapBones(): IObsidianFuryBones {
    return {
      rootScale: this.findBoneExact(OBSIDIAN_BONE_NAMES.rootScale),
      pelvis: this.findBoneExact(OBSIDIAN_BONE_NAMES.pelvis),
      spine1: this.findBoneExact(OBSIDIAN_BONE_NAMES.spine1),
      spine2: this.findBoneExact(OBSIDIAN_BONE_NAMES.spine2),
      neck: this.findBoneExact(OBSIDIAN_BONE_NAMES.neck),
      head: this.findBoneExact(OBSIDIAN_BONE_NAMES.head),

      lClavicle: this.findBoneExact(OBSIDIAN_BONE_NAMES.lClavicle),
      lShoulderPlate: this.findBoneExact(OBSIDIAN_BONE_NAMES.lShoulderPlate),
      lUpArm: this.findBoneExact(OBSIDIAN_BONE_NAMES.lUpArm),
      lForearm: this.findBoneExact(OBSIDIAN_BONE_NAMES.lForearm),
      lHand: this.findBoneExact(OBSIDIAN_BONE_NAMES.lHand),
      lFireSawRoot: this.findBoneExact(OBSIDIAN_BONE_NAMES.lFireSawRoot),
      lFireSawTip: this.findBoneExact(OBSIDIAN_BONE_NAMES.lFireSawTip),

      rClavicle: this.findBoneExact(OBSIDIAN_BONE_NAMES.rClavicle),
      rShoulderPlate: this.findBoneExact(OBSIDIAN_BONE_NAMES.rShoulderPlate),
      rUpArm: this.findBoneExact(OBSIDIAN_BONE_NAMES.rUpArm),
      rForearm: this.findBoneExact(OBSIDIAN_BONE_NAMES.rForearm),
      rHand: this.findBoneExact(OBSIDIAN_BONE_NAMES.rHand),
      rFireSawRoot: this.findBoneExact(OBSIDIAN_BONE_NAMES.rFireSawRoot),
      rFireSawTip: this.findBoneExact(OBSIDIAN_BONE_NAMES.rFireSawTip),

      lThigh: this.findBoneExact(OBSIDIAN_BONE_NAMES.lThigh),
      lCalf: this.findBoneExact(OBSIDIAN_BONE_NAMES.lCalf),
      lFoot: this.findBoneExact(OBSIDIAN_BONE_NAMES.lFoot),
      lToe: this.findBoneExact(OBSIDIAN_BONE_NAMES.lToe),

      rThigh: this.findBoneExact(OBSIDIAN_BONE_NAMES.rThigh),
      rCalf: this.findBoneExact(OBSIDIAN_BONE_NAMES.rCalf),
      rFoot: this.findBoneExact(OBSIDIAN_BONE_NAMES.rFoot),
      rToe: this.findBoneExact(OBSIDIAN_BONE_NAMES.rToe),
    };
  }

  public getNode(bone: Bone | null): TransformNode | null {
    return bone ? bone.getTransformNode() : null;
  }

  public getBoneWorldPosition(bone: Bone | null, out?: Vector3): Vector3 | null {
    const node = this.getNode(bone);
    if (!node) return null;
    const pos = node.getAbsolutePosition();
    if (out) {
      out.copyFrom(pos);
      return out;
    }
    return pos.clone();
  }

  private cacheRestRotations(): void {
    for (const bone of this.skeleton.bones) {
      const node = this.getNode(bone);
      if (node) {
        if (!node.rotationQuaternion) {
          node.rotationQuaternion = Quaternion.FromEulerVector(node.rotation);
        }
        this.restRotations.set(bone, node.rotationQuaternion.clone());
      } else {
        this.restRotations.set(bone, bone.getRotationQuaternion());
      }
    }
  }

  /**
   * Applies additive rotation in bone-local Euler radians (X, Y, Z) relative to rest pose.
   */
  public rotateBoneAdditive(bone: Bone | null, deltaX: number, deltaY: number, deltaZ: number): void {
    if (!bone) return;
    const restRot = this.restRotations.get(bone);
    if (!restRot) return;

    Quaternion.FromEulerAnglesToRef(deltaX, deltaY, deltaZ, this.tmpDeltaQuat);
    restRot.multiplyToRef(this.tmpDeltaQuat, this.tmpFinalQuat);

    const node = this.getNode(bone);
    if (node) {
      if (!node.rotationQuaternion) node.rotationQuaternion = new Quaternion();
      node.rotationQuaternion.copyFrom(this.tmpFinalQuat);
    } else {
      bone.setRotationQuaternion(this.tmpFinalQuat);
    }
  }

  /**
   * Core joint helper (Pelvis, Spine1, Spine2, Head) mapping character Pitch/Yaw/Roll to Puppet axes:
   * local X = +Up (Yaw: +Left/-Right), local Y = +Forward (Roll: +RightBank/-LeftBank), local Z = +Left (Pitch: +Forward/-Back).
   */
  public rotateCore(bone: Bone | null, forwardPitch: number, leftYaw: number, rightBankRoll: number): void {
    this.rotateBoneAdditive(bone, leftYaw, rightBankRoll, forwardPitch);
  }

  /**
   * Leg joint helper (2BN Thigh, Calf, Foot) mapping intuitive character motion to Puppet leg axes:
   * forwardPitch (+ swings leg/toes forward/up, - swings backward/knee flex),
   * outYaw (+ rotates toes outward away from midline),
   * outRoll (+ abducts leg outward away from midline).
   */
  public rotateLeg(
    side: "left" | "right",
    part: "thigh" | "calf" | "foot",
    forwardPitch: number,
    outYaw: number = 0,
    outRoll: number = 0
  ): void {
    const bone =
      side === "left"
        ? part === "thigh"
          ? this.bones.lThigh
          : part === "calf"
            ? this.bones.lCalf
            : this.bones.lFoot
        : part === "thigh"
          ? this.bones.rThigh
          : part === "calf"
            ? this.bones.rCalf
            : this.bones.rFoot;
    const xRot = side === "left" ? -outYaw : outYaw;
    const yRot = side === "left" ? outRoll : -outRoll;
    this.rotateBoneAdditive(bone, xRot, yRot, forwardPitch);
  }

  /**
   * Arm joint helper (UpArm, Forearm) mapping intuitive character motion to Puppet arm axes:
   * forwardLift (+ swings/flexes arm forward & up),
   * outYaw (+ twists arm outward, - twists inward across chest — also rolls forearm Fire-Saw flat),
   * outFlare (+ abducts arm outward away from torso).
   */
  public rotateArm(
    side: "left" | "right",
    part: "upArm" | "forearm",
    forwardLift: number,
    outYaw: number = 0,
    outFlare: number = 0
  ): void {
    const bone =
      side === "left"
        ? part === "upArm"
          ? this.bones.lUpArm
          : this.bones.lForearm
        : part === "upArm"
          ? this.bones.rUpArm
          : this.bones.rForearm;
    const xRot = side === "left" ? -outYaw : outYaw;
    const yRot = side === "left" ? -outFlare : outFlare;
    this.rotateBoneAdditive(bone, xRot, yRot, -forwardLift);
  }

  /**
   * Sweeps an upper arm horizontally at a controlled lift height without Euler gimbal flip:
   * applies vertical-axis sweep first, then forward lift, then outward flare.
   */
  public rotateUpperArmSweep(
    side: "left" | "right",
    horizSweepLeft: number,
    forwardLift: number,
    outFlare: number = 0
  ): void {
    const bone = side === "left" ? this.bones.lUpArm : this.bones.rUpArm;
    if (!bone) return;
    const restRot = this.restRotations.get(bone);
    if (!restRot) return;

    const sweepAxisX = side === "left" ? -horizSweepLeft : horizSweepLeft;
    const flareAxisY = side === "left" ? -outFlare : outFlare;
    Quaternion.RotationAxisToRef(Vector3.Right(), sweepAxisX, this.tmpDeltaQuat);
    Quaternion.RotationAxisToRef(Vector3.Forward(), -forwardLift, this.tmpLiftQuat);
    Quaternion.RotationAxisToRef(Vector3.Up(), flareAxisY, this.tmpFlareQuat);
    restRot.multiplyToRef(this.tmpDeltaQuat, this.tmpFinalQuat);
    this.tmpFinalQuat.multiplyToRef(this.tmpLiftQuat, this.tmpFinalQuat);
    this.tmpFinalQuat.multiplyToRef(this.tmpFlareQuat, this.tmpFinalQuat);

    const node = this.getNode(bone);
    if (node) {
      if (!node.rotationQuaternion) node.rotationQuaternion = new Quaternion();
      node.rotationQuaternion.copyFrom(this.tmpFinalQuat);
    } else {
      bone.setRotationQuaternion(this.tmpFinalQuat);
    }
  }

  public blendBoneAdditive(
    bone: Bone | null,
    deltaX: number,
    deltaY: number,
    deltaZ: number,
    weight: number
  ): void {
    if (!bone || weight <= 0) return;
    const restRot = this.restRotations.get(bone);
    if (!restRot) return;

    Quaternion.FromEulerAnglesToRef(deltaX, deltaY, deltaZ, this.tmpDeltaQuat);
    restRot.multiplyToRef(this.tmpDeltaQuat, this.tmpFinalQuat);
    const node = this.getNode(bone);
    const curr = node ? node.rotationQuaternion : bone.getRotationQuaternion();
    if (!curr) return;

    const t = Math.max(0, Math.min(1, weight));
    Quaternion.SlerpToRef(curr, this.tmpFinalQuat, t, this.blendTempQuat);
    if (node) {
      node.rotationQuaternion?.copyFrom(this.blendTempQuat);
    } else {
      bone.setRotationQuaternion(this.blendTempQuat);
    }
  }

  /**
   * Curls fingers and thumb into a closed fist (0 = relaxed rest pose, 1 = tight combat fist).
   */
  public setHandFist(side: "left" | "right" | "both", amount: number): void {
    const t = Math.max(0, Math.min(1, amount));
    const sides: ReadonlyArray<"left" | "right"> = side === "both" ? ["left", "right"] : [side];
    for (const s of sides) {
      for (const f of this.fingerBindings[s]) {
        this.rotateBoneAdditive(f.bone, 0, f.dy * t, f.dz * t);
      }
    }
  }

  /**
   * Translates pelvis vertically in Gipsy-equivalent scale units (~12m per 1.0 unit so -0.05 = -0.60m step bounce).
   * Puppet_00_18 rotates local Z -> world +Y inside 104x net scale.
   */
  public setPelvisYOffset(deltaUnits: number): void {
    if (!this.bones.pelvis || !this.pelvisRestPos) return;
    const node = this.getNode(this.bones.pelvis);
    if (node) {
      node.position.z = this.pelvisRestPos.z + deltaUnits * 0.12;
    }
  }

  public capturePoseSnapshot(): void {
    for (const bone of this.restRotations.keys()) {
      const node = this.getNode(bone);
      const curr = node ? node.rotationQuaternion : bone.getRotationQuaternion();
      if (!curr) continue;
      const existing = this.snapshotRotations.get(bone);
      if (existing) {
        existing.copyFrom(curr);
      } else {
        this.snapshotRotations.set(bone, curr.clone());
      }
    }
    if (this.bones.pelvis && this.pelvisRestPos) {
      const pelvisNode = this.getNode(this.bones.pelvis);
      this.snapshotPelvisZ = pelvisNode ? pelvisNode.position.z : this.pelvisRestPos.z;
    }
  }

  public blendFromSnapshot(alpha: number): void {
    const t = Math.max(0, Math.min(1, alpha));
    for (const [bone, snapQuat] of this.snapshotRotations.entries()) {
      const node = this.getNode(bone);
      const targetQuat = node ? node.rotationQuaternion : bone.getRotationQuaternion();
      if (!targetQuat) continue;
      Quaternion.SlerpToRef(snapQuat, targetQuat, t, this.blendTempQuat);
      if (node) {
        node.rotationQuaternion?.copyFrom(this.blendTempQuat);
      } else {
        bone.setRotationQuaternion(this.blendTempQuat);
      }
    }
    if (this.bones.pelvis && this.pelvisRestPos) {
      const pelvisNode = this.getNode(this.bones.pelvis);
      if (pelvisNode) {
        pelvisNode.position.z = this.snapshotPelvisZ + (pelvisNode.position.z - this.snapshotPelvisZ) * t;
      }
    }
  }

  public resetToRestPose(): void {
    for (const [bone, restRot] of this.restRotations.entries()) {
      const node = this.getNode(bone);
      if (node) {
        node.rotationQuaternion = restRot.clone();
      } else {
        bone.setRotationQuaternion(restRot.clone());
      }
    }
    if (this.bones.pelvis && this.pelvisRestPos) {
      const pelvisNode = this.getNode(this.bones.pelvis);
      if (pelvisNode) {
        pelvisNode.position.copyFrom(this.pelvisRestPos);
      }
    }
  }
}
