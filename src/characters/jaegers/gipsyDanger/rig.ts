import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

export interface IGipsyDangerBones {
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
  rHandPlate1: Bone | null;
  rHandPlate2: Bone | null;
  rHandPlate3: Bone | null;
  rBracer1: Bone | null;
  rBracer2: Bone | null;
  rBracer3: Bone | null;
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
  public bones: IGipsyDangerBones;
  public rightFingerBones: Bone[] = [];
  public rightThumb1: Bone | null = null;
  public rightThumb2: Bone | null = null;
  public rightThumb3: Bone | null = null;
  public leftFingerBones: Bone[] = [];
  public leftThumb1: Bone | null = null;
  public leftThumb2: Bone | null = null;
  public leftThumb3: Bone | null = null;
  public pelvisRestPos: Vector3 | null = null;
  public rPlasmaCasterRestPos: Vector3 | null = null;
  public rHandRestPos: Vector3 | null = null;
  
  // Cache rest-pose local rotations and plasma claw knuckle positions
  private restRotations: Map<Bone, Quaternion> = new Map();
  private clawRestPositions: Map<Bone, Vector3> = new Map();
  private snapshotRotations: Map<Bone, Quaternion> = new Map();
  private snapshotPelvisY: number = 0;
  private blendTempQuat: Quaternion = new Quaternion();
  private readonly tmpDeltaQuat: Quaternion = new Quaternion();
  private readonly tmpFinalQuat: Quaternion = new Quaternion();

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
    if (this.bones.rPlasmaCaster) {
      const casterNode = this.getNode(this.bones.rPlasmaCaster);
      if (casterNode) {
        this.rPlasmaCasterRestPos = casterNode.position.clone();
      }
    }
    if (this.bones.rHand) {
      const handNode = this.getNode(this.bones.rHand);
      if (handNode) {
        this.rHandRestPos = handNode.position.clone();
      }
    }
    for (const bone of [...this.rightFingerBones, this.rightThumb1].filter((b): b is Bone => Boolean(b && /(1_|Thumb1)/i.test(b.name)))) {
      const node = this.getNode(bone);
      if (node) this.clawRestPositions.set(bone, node.position.clone());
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

  private mapBones(): IGipsyDangerBones {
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
      rHandPlate1: this.findBone("R HandPlate1_042"),
      rHandPlate2: this.findBone("R HandPlate2_031"),
      rHandPlate3: this.findBone("R HandPlate3_038"),
      rBracer1: this.findBone("R Bracer1_051"),
      rBracer2: this.findBone("R Bracer2_050"),
      rBracer3: this.findBone("R Bracer3_052"),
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

    Quaternion.FromEulerAnglesToRef(deltaPitch, deltaYaw, deltaRoll, this.tmpDeltaQuat);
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
   * Smoothly slerps a bone's current local rotation toward a target additive Euler pose.
   */
  public blendBoneAdditive(
    bone: Bone | null,
    deltaPitch: number,
    deltaYaw: number,
    deltaRoll: number,
    weight: number
  ): void {
    if (!bone || weight <= 0) return;
    const restRot = this.restRotations.get(bone);
    if (!restRot) return;

    Quaternion.FromEulerAnglesToRef(deltaPitch, deltaYaw, deltaRoll, this.tmpDeltaQuat);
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
   * Positions the right forearm Plasmacaster housing along forearm-local XYZ axes
   * so the barrel slides smoothly forward into the center of the open palm.
   */
  public setPlasmaCasterOffset(deltaX: number, deltaY: number, deltaZ: number): void {
    if (!this.bones.rPlasmaCaster || !this.rPlasmaCasterRestPos) return;
    const node = this.getNode(this.bones.rPlasmaCaster);
    if (node) {
      node.position.x = this.rPlasmaCasterRestPos.x + deltaX;
      node.position.y = this.rPlasmaCasterRestPos.y + deltaY;
      node.position.z = this.rPlasmaCasterRestPos.z + deltaZ;
    }
  }

  /**
   * Translates R Hand_030 along its wrist-axis (+Y / -Y) so the hand retracts back while spinning.
   */
  public setRightHandOffset(deltaY: number): void {
    if (!this.bones.rHand || !this.rHandRestPos) return;
    const node = this.getNode(this.bones.rHand);
    if (node) {
      node.position.y = this.rHandRestPos.y + deltaY;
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

  private setClawPosOffset(bone: Bone | null, dx: number, dy: number, dz: number): void {
    if (!bone) return;
    const restPos = this.clawRestPositions.get(bone);
    const node = this.getNode(bone);
    if (!restPos || !node) return;
    node.position.x = restPos.x + dx;
    node.position.y = restPos.y + dy;
    node.position.z = restPos.z + dz;
  }

  public resetRightPlasmaClawPositions(): void {
    for (const bone of this.clawRestPositions.keys()) {
      this.setClawPosOffset(bone, 0, 0, 0);
    }
  }

  /**
   * Slides proximal knuckles together and L-bends all digits into an equilateral 2-2-1 triangle
   * (-117 deg Point+Mid, +111 deg Ring+Pinky, ~0 deg Thumb) framing the centered barrel.
   */
  public curlRightPlasmaClaws(weight: number): void {
    const w = Math.max(0, Math.min(1, weight));
    for (const fingerBone of this.rightFingerBones) {
      const n = fingerBone.name;
      if (/1_/.test(n)) {
        const isPoint = /Point1/i.test(n);
        const isMid = /Mid1/i.test(n);
        const isRing = /Ring1/i.test(n);
        const pitch = (isPoint || isRing) ? 0.05 : -0.05;
        const yaw = isPoint ? -0.55 : isMid ? -0.68 : isRing ? 0.68 : 0.55;
        this.rotateBoneAdditive(fingerBone, pitch * w, yaw * w, 0.85 * w);

        const dx = (isMid || isRing) ? -0.01 : -0.03;
        const dy = (isMid || isRing) ? -0.04 : -0.02;
        const dz = isPoint ? 0.04 : isMid ? -0.09 : isRing ? 0.09 : -0.04;
        this.setClawPosOffset(fingerBone, dx * w, dy * w, dz * w);
      } else {
        const roll = /2_/.test(n) ? -0.60 : -0.25;
        this.rotateBoneAdditive(fingerBone, 0, 0, roll * w);
      }
    }
    // Keep Thumb1 seated inside palm mesh edge (X<=0.158, Y<=0.381) at 3 o'clock, squared inward (-X) & pointing +Y
    if (this.rightThumb1) {
      this.rotateBoneAdditive(this.rightThumb1, 0, -1.2 * w, -0.8 * w);
      this.setClawPosOffset(this.rightThumb1, 0.18 * w, 0.10 * w, 0.04 * w);
    }
    if (this.rightThumb2) this.rotateBoneAdditive(this.rightThumb2, 0.65 * w, 0, 0);
    if (this.rightThumb3) this.rotateBoneAdditive(this.rightThumb3, 0.26 * w, 0, 0);
  }

  /**
   * Curls the left fingers and thumb independently (e.g. Left-Arm-Only Plasma Guard).
   */
  public clenchLeftFist(curlWeight: number): void {
    this.clenchHand(this.leftFingerBones, this.leftThumb1, this.leftThumb2, this.leftThumb3, -1, curlWeight);
  }

  /**
   * Curls both fists symmetrically for heavy defensive braces.
   */
  public clenchBothFists(curlWeight: number): void {
    this.clenchRightFist(curlWeight);
    this.clenchLeftFist(curlWeight);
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
