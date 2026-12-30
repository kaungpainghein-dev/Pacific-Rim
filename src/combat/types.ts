export type CombatSide = "player" | "bot";
export type MatchResult = "playing" | "victory" | "defeat";

export interface ICharacterCombatProfile {
  readonly maxHp: number;
  readonly bodyRadius: number;
  readonly hitRadius: number;
  readonly bodyHeight: number;
  readonly headHudHeight: number;
  readonly meleeDamage: number;
  readonly meleeRange: number;
  /** Fraction of melee damage taken while guarding (e.g. 0.35 = 65% reduction). */
  readonly meleeGuardFactor: number;
  readonly rangedDamage: number;
  readonly rangedBlockedDamage: number;
  readonly rangedRadius: number;
  readonly rangedManaCost: number;
}

export interface ICombatSnapshot {
  playerHp: number;
  playerMaxHp: number;
  playerMana: number;
  playerMaxMana: number;
  playerManaReady: boolean;
  botHp: number;
  botMaxHp: number;
  matchResult: MatchResult;
}
