/**
 * Asset & Skeleton Metadata for Obsidian Fury (assets/obsidian_fury_cinematic.glb).
 * Extracted from ObsidianFuryDesign.md so runtime code never re-parses the binary GLB.
 */

export const OBSIDIAN_ASSET_FILE = "obsidian_fury_cinematic.glb";

// ObsidianFury.fbx_1 applies a 0.01 matrix scale canceling Puppet_00_18's 100x scale -> raw import height is ~0.8462m
export const OBSIDIAN_TARGET_HEIGHT_M = 88.0;
export const OBSIDIAN_RAW_HEIGHT_M = 0.8462;
export const OBSIDIAN_SCALE_MULTIPLIER = OBSIDIAN_TARGET_HEIGHT_M / OBSIDIAN_RAW_HEIGHT_M; // ~104.0
export const OBSIDIAN_ESTIMATED_WIDTH_M = 0.4785 * OBSIDIAN_SCALE_MULTIPLIER; // ~49.8m

// Rest pose in GLB faces +Z; Gipsy Danger & move() use -Z as forward at yaw = 0
export const OBSIDIAN_FACING_YAW_OFFSET = Math.PI;

export const OBSIDIAN_MESH_IDS = {
  BODY: "Object_0",
  SHOULDER_PODS: "Object_1",
  L_FOREARM_GUARD: "Object_2",
  L_BLADE: "Object_3",
  R_FOREARM_GUARD: "Object_4",
  R_BLADE: "Object_5",
} as const;

export const OBSIDIAN_MATERIALS = {
  ARMOR: "ObsidianFury",
  BLADE: "ObsidianFury_Blade",
} as const;

export const OBSIDIAN_BONE_NAMES = {
  rootScale: "Puppet_00_18",
  pelvis: "Puppet_Pelvis_01_19",
  spine1: "Puppet_Spine1_018_28",
  spine2: "Puppet_Spine2_020_29",
  neck: "Puppet_Neck_048_60",
  head: "Puppet_Head_049_61",

  lClavicle: "Puppet_L_Clavicle_022_30",
  lShoulderPlate: "Puppet_L_ShoulderPlate_023_58",
  lUpArm: "Puppet_L_UpArm_024_31",
  lForearm: "Puppet_L_Forearm_026_32",
  lHand: "Puppet_L_Hand_028_33",
  lFireSawRoot: "FX_Hybrid_OFury_FireSaw_L_042_48",
  lFireSawTip: "Fire Tip_047_53",

  rClavicle: "Puppet_R_Clavicle_051_63",
  rShoulderPlate: "Puppet_R_ShoulderPlate_052_90",
  rUpArm: "Puppet_R_UpArm_053_64",
  rForearm: "Puppet_R_Forearm_055_65",
  rHand: "Puppet_R_Hand_057_66",
  rFireSawRoot: "FX_Hybrid_OFury_FireSaw_R_071_81",
  rFireSawTip: "Fire Tip_075_85",

  // Only 2BN leg bones carry mesh weights; 3BN leg chains have zero vertex weights
  lThigh: "Puppet_L_Thigh_2BN_02_20",
  lCalf: "Puppet_L_Calf_2BN_03_21",
  lFoot: "Puppet_L_Foot_04_22",
  lToe: "Puppet_L_Toe_05_23",

  rThigh: "Puppet_R_Thigh_2BN_010_24",
  rCalf: "Puppet_R_Calf_2BN_011_25",
  rFoot: "Puppet_R_Foot_012_26",
  rToe: "Puppet_R_Toe_013_27",
} as const;

export const OBSIDIAN_FINGER_FIST_SPECS: Record<
  "left" | "right",
  ReadonlyArray<{ name: string; dy: number; dz: number }>
> = {
  left: [
    { name: "Puppet_L_Finger0_1_030_34", dy: -0.35, dz: 0.42 },
    { name: "Puppet_L_Finger0_2_031_35", dy: 0, dz: 0.78 },
    { name: "Puppet_L_Finger0_3_032_36", dy: 0, dz: 0.88 },
    { name: "Puppet_L_Finger1_1_033_37", dy: 0, dz: 1.00 },
    { name: "Puppet_L_Finger1_2_034_38", dy: 0, dz: 1.18 },
    { name: "Puppet_L_Finger2_1_035_39", dy: 0, dz: 1.05 },
    { name: "Puppet_L_Finger2_2_036_40", dy: 0, dz: 1.25 },
    { name: "Puppet_L_Finger3_1_037_41", dy: 0, dz: 1.05 },
    { name: "Puppet_L_Finger3_2_038_42", dy: 0, dz: 1.25 },
    { name: "Puppet_L_Finger4_1_039_43", dy: 0, dz: 1.02 },
    { name: "Puppet_L_Finger4_2_040_44", dy: 0, dz: 1.20 },
  ],
  right: [
    { name: "Puppet_R_Finger0_1_059_67", dy: 0.35, dz: 0.42 },
    { name: "Puppet_R_Finger0_2_060_68", dy: 0, dz: 0.78 },
    { name: "Puppet_R_Finger0_3_061_69", dy: 0, dz: 0.88 },
    { name: "Puppet_R_Finger1_1_062_70", dy: 0, dz: 1.00 },
    { name: "Puppet_R_Finger1_2_063_71", dy: 0, dz: 1.18 },
    { name: "Puppet_R_Finger2_1_064_72", dy: 0, dz: 1.05 },
    { name: "Puppet_R_Finger2_2_065_73", dy: 0, dz: 1.25 },
    { name: "Puppet_R_Finger3_1_066_74", dy: 0, dz: 1.05 },
    { name: "Puppet_R_Finger3_2_067_75", dy: 0, dz: 1.25 },
    { name: "Puppet_R_Finger4_1_068_76", dy: 0, dz: 1.02 },
    { name: "Puppet_R_Finger4_2_069_77", dy: 0, dz: 1.20 },
  ],
};
