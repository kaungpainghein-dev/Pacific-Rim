import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

export interface GipsyDangerBones {
  // Core
  pelvis: Bone | null;
  spine1: Bone | null;
  spine2: Bone | null;
  spine3: Bone | null;
  turbine: Bone | null;
  neck: Bone | null;
  head: Bone | null;

  // Left Arm
  lCollar: Bone | null;
  lShoulder: Bone | null;
  lArm: Bone | null;
  lForeArm: Bone | null;
  lWrist: Bone | null;
  lHand: Bone | null;

  // Right Arm
  rCollar: Bone | null;
  rShoulder: Bone | null;
  rArm: Bone | null;
  rForeArm: Bone | null;
  rWrist: Bone | null;
  rHand: Bone | null;
  rPlasmaCaster: Bone | null;

  // Left Leg
  lUpLeg: Bone | null;
  lKnee: Bone | null;
  lLeg: Bone | null;
  lFoot: Bone | null;

  // Right Leg
  rUpLeg: Bone | null;
  rKnee: Bone | null;
  rLeg: Bone | null;
  rFoot: Bone | null;
}

export class GipsyDangerRig {
  public skeleton: Skeleton;
  public bones: GipsyDangerBones;
  public rightFingerBones: Bone[] = [];
  public rightThumb1: Bone | null = null;
  public rightThumb2: Bone | null = null;
  public rightThumb3: Bone | null = null;
  public leftFingerBones: Bone[] = [];
  public leftThumb1: Bone | null = null;
  public leftThumb2: Bone | null = null;
  public leftThumb3: Bone | null = null;
  public pelvisRestPos: Vector3 | null = null;
  
  // Cache rest-pose local rotations so procedural math is purely additive
  private restRotations: Map<Bone, Quaternion> = new Map();
  private snapshotRotations: Map<Bone, Quaternion> = new Map();
  private snapshotPelvisY: number = 0;
  private blendTempQuat: Quaternion = new Quaternion();

  constructor(skeleton: Skeleton) {
    this.skeleton = skeleton;
    this.bones = this.mapBones();
    this.rightFingerBones = this.skeleton.bones.filter(b => /^R (Point|Mid|Ring|Pinky)\d/i.test(b.name));
    this.rightThumb1 = this.findBone("R Thumb1_046");
    this.rightThumb2 = this.findBone("R Thumb2_047");
    this.rightThumb3 = this.findBone("R Thumb3_048");
    this.leftFingerBones = this.skeleton.bones.filter(b => /^L (Point|Mid|Ring|Pinky)\d/i.test(b.name));
    this.leftThumb1 = this.findBone("L Thumb1_080");
    this.leftThumb2 = this.findBone("L Thumb2_081");
    this.leftThumb3 = this.findBone("L Thumb3_082");
    this.cacheRestRotations();

    if (this.bones.pelvis) {
      const pelvisNode = this.getNode(this.bones.pelvis);
      if (pelvisNode) {
        this.pelvisRestPos = pelvisNode.position.clone();
      }
    }

    const mappedCount = Object.values(this.bones).filter(Boolean).length;
    console.log(`[GipsyDangerRig] Initialized: ${mappedCount}/26 control joints, ${this.rightFingerBones.length} finger joints, 3 thumb joints mapped.`);
  }

  private findBone(pattern: string | RegExp): Bone | null {
    for (const bone of this.skeleton.bones) {
      if (typeof pattern === "string") {
        if (bone.name.toLowerCase().includes(pattern.toLowerCase())) return bone;
      } else {
        if (pattern.test(bone.name)) return bone;
      }
    }
    return null;
  }

  private mapBones(): GipsyDangerBones {
    return {
      pelvis: this.findBone("Pelvis_01"),
      spine1: this.findBone("Spine1_02"),
      spine2: this.findBone("Spine2_03"),
      spine3: this.findBone("Spine3_04"),
      turbine: this.findBone("Fan_05"),
      neck: this.findBone("Neck_07"),
      head: this.findBone("Head_08"),

      lCollar: this.findBone("L Collar_024"),
      lShoulder: this.findBone("L ArmBase_059"),
      lArm: this.findBone("L Arm_061"),
      lForeArm: this.findBone("L ForeArm_062"),
      lWrist: this.findBone("L Wrist_063"),
      lHand: this.findBone("L Hand_064"),

      rCollar: this.findBone("R Collar_022"),
      rShoulder: this.findBone("R ArmBase_025"),
      rArm: this.findBone("R Arm_027"),
      rForeArm: this.findBone("R ForeArm_028"),
      rWrist: this.findBone("R Wrist_029"),
      rHand: this.findBone("R Hand_030"),
      rPlasmaCaster: this.findBone("R PlasmaCaster_056"),

      lUpLeg: this.findBone("L UpLeg_0104"),
      lKnee: this.findBone("L Knee_0105"),
      lLeg: this.findBone("L Leg_0106"),
      lFoot: this.findBone("L Foot1_0107"),

      rUpLeg: this.findBone("R UpLeg_093"),
      rKnee: this.findBone("R Knee_094"),
      rLeg: this.findBone("R Leg_095"),
      rFoot: this.findBone("R Foot1_096"),
    };
  }

  private getNode(bone: Bone): TransformNode | null {
    return bone.getTransformNode();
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
   * Applies additive rotation in Euler angles (radians) to a joint relative to its initial rest pose.
   * Directly drives glTF TransformNode when present so changes are not overwritten by Babylon's skeleton prep.
   */
  public rotateBoneAdditive(bone: Bone | null, deltaPitch: number, deltaYaw: number, deltaRoll: number): void {
    if (!bone) return;
    const restRot = this.restRotations.get(bone);
    if (!restRot) return;

    const deltaQuat = Quaternion.FromEulerAngles(deltaPitch, deltaYaw, deltaRoll);
    const finalQuat = restRot.multiply(deltaQuat);

    const node = this.getNode(bone);
    if (node) {
      node.rotationQuaternion = finalQuat;
    } else {
      bone.setRotationQuaternion(finalQuat);
    }
  }

  /**
   * Translates the pelvis vertically relative to its rest position to drive squat settles.
   */
  public setPelvisYOffset(deltaY: number): void {
    if (!this.bones.pelvis || !this.pelvisRestPos) return;
    const node = this.getNode(this.bones.pelvis);
    if (node) {
      node.position.y = this.pelvisRestPos.y + deltaY;
    }
  }

  /**
   * Captures current bone rotations & pelvis height so state transitions can slerp smoothly.
   */
  public capturePoseSnapshot(): void {
    for (const bone of this.restRotations.keys()) {
      if (bone === this.bones.turbine) continue;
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
      this.snapshotPelvisY = pelvisNode ? pelvisNode.position.y : this.pelvisRestPos.y;
    }
  }

  /**
   * Blends current evaluated bone poses from the captured snapshot (alpha 0 -> 1).
   */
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
        pelvisNode.position.y = this.snapshotPelvisY + (pelvisNode.position.y - this.snapshotPelvisY) * t;
      }
    }
  }

  private clenchHand(
    fingers: Bone[],
    thumb1: Bone | null,
    thumb2: Bone | null,
    thumb3: Bone | null,
    sideSign: 1 | -1,
    curlWeight: number
  ): void {
    // Four fingers curl along mirrored Z hinge (-Z right, +Z left); thumbs mirror yaw/roll
    for (const fingerBone of fingers) {
      this.rotateBoneAdditive(fingerBone, 0, 0, -0.88 * sideSign * curlWeight);
    }
    if (thumb1) {
      this.rotateBoneAdditive(thumb1, 0, -0.40 * sideSign * curlWeight, -0.52 * sideSign * curlWeight);
    }
    if (thumb2) {
      this.rotateBoneAdditive(thumb2, 0.75 * curlWeight, 0, 0);
    }
    if (thumb3) {
      this.rotateBoneAdditive(thumb3, 0.60 * curlWeight, 0, 0);
    }
  }

  /**
   * Curls the four right fingers on their true mechanical hinge (-Z roll) and wraps the right thumb.
   */
  public clenchRightFist(curlWeight: number): void {
    this.clenchHand(this.rightFingerBones, this.rightThumb1, this.rightThumb2, this.rightThumb3, 1, curlWeight);
  }

  /**
   * Curls both fists symmetrically for heavy defensive braces.
   */
  public clenchBothFists(curlWeight: number): void {
    this.clenchRightFist(curlWeight);
    this.clenchHand(this.leftFingerBones, this.leftThumb1, this.leftThumb2, this.leftThumb3, -1, curlWeight);
  }

  /**
   * Reset all controlled bones back to initial rest pose
   */
  public resetToRestPose(): void {
    for (const [bone, restRot] of this.restRotations.entries()) {
      const node = this.getNode(bone);
      if (node) {
        node.rotationQuaternion = restRot.clone();
      } else {
        bone.setRotationQuaternion(restRot.clone());
      }
    }
  }
}
