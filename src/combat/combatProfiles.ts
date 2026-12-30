import type { CharacterId } from "../characters/characterManager";
import type { ICharacterCombatProfile } from "./types";

export const COMBAT_PROFILES: Record<CharacterId, ICharacterCombatProfile> = {
  gipsy: {
    maxHp: 1000,
    bodyRadius: 14.0,
    hitRadius: 15.0,
    bodyHeight: 86.0,
    headHudHeight: 88.0,
    meleeDamage: 160,
    meleeRange: 30.0,
    meleeGuardFactor: 0.35,
    rangedDamage: 210,
    rangedBlockedDamage: 180,
    rangedRadius: 3.5,
    rangedManaCost: 45,
  },
  obsidian: {
    maxHp: 1000,
    bodyRadius: 14.0,
    hitRadius: 16.0,
    bodyHeight: 92.0,
    headHudHeight: 96.0,
    // 2-hit Fire-Saw combo deals 70 x 2 = 140 unguarded; guard reduces melee by 65% (35% taken)
    meleeDamage: 70,
    meleeRange: 32.0,
    meleeGuardFactor: 0.35,
    // 4-missile shoulder salvo deals 40 x 4 = 160 total unguarded
    rangedDamage: 40,
    rangedBlockedDamage: 25,
    rangedRadius: 4.5,
    rangedManaCost: 30,
  },
};

export function getCombatProfile(id: CharacterId): ICharacterCombatProfile {
  return COMBAT_PROFILES[id];
}
