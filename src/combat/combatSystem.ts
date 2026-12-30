import type { Vector3 } from "@babylonjs/core/Maths/math";
import type { CharacterId } from "../characters/characterManager";
import type { GroundElevationResolver, ICharacter } from "../characters/common/types";
import { getCombatProfile } from "./combatProfiles";
import type { CombatSide, ICombatSnapshot, MatchResult } from "./types";

interface IRayCylinderHit {
  hitDist: number;
}

/**
 * Ray-vs-vertical cylinder (XZ circle + Y span) intersection for beam vs Jaeger hit checks.
 */
export function rayHitsVerticalCylinder(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  cx: number,
  baseY: number,
  cz: number,
  radius: number,
  height: number
): IRayCylinderHit | null {
  const rx = ox - cx;
  const rz = oz - cz;
  const a = dx * dx + dz * dz;

  let tEnterXZ = 0;
  let tExitXZ = maxDist;

  if (a < 1e-6) {
    if (rx * rx + rz * rz > radius * radius) return null;
  } else {
    const b = 2 * (rx * dx + rz * dz);
    const c = rx * rx + rz * rz - radius * radius;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const sqrtD = Math.sqrt(disc);
    const t1 = (-b - sqrtD) / (2 * a);
    const t2 = (-b + sqrtD) / (2 * a);
    tEnterXZ = Math.max(0, t1);
    tExitXZ = Math.min(maxDist, t2);
    if (tEnterXZ > tExitXZ) return null;
  }

  let tEnterY = 0;
  let tExitY = maxDist;
  const minY = baseY;
  const maxY = baseY + height;
  if (Math.abs(dy) < 1e-6) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const invDy = 1 / dy;
    let ty1 = (minY - oy) * invDy;
    let ty2 = (maxY - oy) * invDy;
    if (ty1 > ty2) {
      const tmp = ty1;
      ty1 = ty2;
      ty2 = tmp;
    }
    tEnterY = Math.max(0, ty1);
    tExitY = Math.min(maxDist, ty2);
    if (tEnterY > tExitY) return null;
  }

  const tMin = Math.max(tEnterXZ, tEnterY);
  const tMax = Math.min(tExitXZ, tExitY);
  if (tMin > tMax || tMin > maxDist) return null;
  return { hitDist: tMin };
}

/**
 * Reusable combat & Jaeger-vs-Jaeger collision subsystem driven by per-character profiles.
 */
const MAX_MANA = 100;
const MANA_REGEN_PER_SEC = 10;

export class CombatSystem {
  public playerId: CharacterId;
  public botId: CharacterId;
  public playerHp: number;
  public playerMaxHp: number;
  public playerMana: number = MAX_MANA;
  public playerMaxMana: number = MAX_MANA;
  public botHp: number;
  public botMaxHp: number;
  public botMana: number = MAX_MANA;
  public botMaxMana: number = MAX_MANA;
  public matchResult: MatchResult = "playing";

  constructor(playerId: CharacterId, botId: CharacterId) {
    this.playerId = playerId;
    this.botId = botId;
    const pProf = getCombatProfile(playerId);
    const bProf = getCombatProfile(botId);
    this.playerMaxHp = pProf.maxHp;
    this.playerHp = pProf.maxHp;
    this.botMaxHp = bProf.maxHp;
    this.botHp = bProf.maxHp;
  }

  public reset(playerId: CharacterId = this.playerId, botId: CharacterId = this.botId): void {
    this.playerId = playerId;
    this.botId = botId;
    const pProf = getCombatProfile(playerId);
    const bProf = getCombatProfile(botId);
    this.playerMaxHp = pProf.maxHp;
    this.playerHp = pProf.maxHp;
    this.playerMana = MAX_MANA;
    this.playerMaxMana = MAX_MANA;
    this.botMaxHp = bProf.maxHp;
    this.botHp = bProf.maxHp;
    this.botMana = MAX_MANA;
    this.botMaxMana = MAX_MANA;
    this.matchResult = "playing";
  }

  public update(deltaTime: number): void {
    if (this.matchResult !== "playing") return;
    this.playerMana = Math.min(this.playerMaxMana, this.playerMana + MANA_REGEN_PER_SEC * deltaTime);
    this.botMana = Math.min(this.botMaxMana, this.botMana + MANA_REGEN_PER_SEC * deltaTime);
  }

  public canUseRanged(side: CombatSide): boolean {
    const prof = getCombatProfile(side === "player" ? this.playerId : this.botId);
    const mana = side === "player" ? this.playerMana : this.botMana;
    return mana >= prof.rangedManaCost;
  }

  public consumeRangedMana(side: CombatSide): boolean {
    const prof = getCombatProfile(side === "player" ? this.playerId : this.botId);
    if (side === "player") {
      if (this.playerMana < prof.rangedManaCost) return false;
      this.playerMana = Math.max(0, this.playerMana - prof.rangedManaCost);
      return true;
    }
    if (this.botMana < prof.rangedManaCost) return false;
    this.botMana = Math.max(0, this.botMana - prof.rangedManaCost);
    return true;
  }

  public getSnapshot(): ICombatSnapshot {
    return {
      playerHp: this.playerHp,
      playerMaxHp: this.playerMaxHp,
      playerMana: this.playerMana,
      playerMaxMana: this.playerMaxMana,
      playerManaReady: this.canUseRanged("player"),
      botHp: this.botHp,
      botMaxHp: this.botMaxHp,
      matchResult: this.matchResult,
    };
  }

  public getHeadHudHeight(side: CombatSide): number {
    return getCombatProfile(side === "player" ? this.playerId : this.botId).headHudHeight;
  }

  private applyDamage(targetSide: CombatSide, amount: number): number {
    if (this.matchResult !== "playing" || amount <= 0) return 0;
    if (targetSide === "player") {
      const next = Math.max(0, this.playerHp - amount);
      const dealt = this.playerHp - next;
      this.playerHp = next;
      if (next <= 0) this.matchResult = "defeat";
      return dealt;
    } else {
      const next = Math.max(0, this.botHp - amount);
      const dealt = this.botHp - next;
      this.botHp = next;
      if (next <= 0) this.matchResult = "victory";
      return dealt;
    }
  }

  public applyMeleeHit(
    attackerSide: CombatSide,
    shockwavePos: Vector3,
    target: ICharacter
  ): number {
    if (this.matchResult !== "playing") return 0;
    if (target.isDodgeInvulnerable) return 0;

    const attackerId = attackerSide === "player" ? this.playerId : this.botId;
    const targetSide: CombatSide = attackerSide === "player" ? "bot" : "player";
    const targetId = targetSide === "player" ? this.playerId : this.botId;

    const aProf = getCombatProfile(attackerId);
    const tProf = getCombatProfile(targetId);
    const reach = aProf.meleeRange + tProf.hitRadius;

    const dx = target.position.x - shockwavePos.x;
    const dz = target.position.z - shockwavePos.z;
    if (dx * dx + dz * dz > reach * reach) return 0;
    if (Math.abs(target.position.y - shockwavePos.y) > 60) return 0;

    let dmg = aProf.meleeDamage;
    if (target.isGuarding) {
      dmg = Math.round(dmg * aProf.meleeGuardFactor);
    }
    return this.applyDamage(targetSide, dmg);
  }

  /**
   * Tests a ranged beam ray against the opposing Jaeger before `maxBeamDist` (e.g. nearest building hit).
   */
  public applyBeamHit(
    attackerSide: CombatSide,
    muzzlePos: Vector3,
    aimDir: Vector3,
    target: ICharacter,
    maxBeamDist: number
  ): { hitDist: number | null; damageDealt: number } {
    if (this.matchResult !== "playing") return { hitDist: null, damageDealt: 0 };

    const attackerId = attackerSide === "player" ? this.playerId : this.botId;
    const targetSide: CombatSide = attackerSide === "player" ? "bot" : "player";
    const targetId = targetSide === "player" ? this.playerId : this.botId;

    const aProf = getCombatProfile(attackerId);
    const tProf = getCombatProfile(targetId);

    const hit = rayHitsVerticalCylinder(
      muzzlePos.x,
      muzzlePos.y,
      muzzlePos.z,
      aimDir.x,
      aimDir.y,
      aimDir.z,
      maxBeamDist,
      target.position.x,
      target.position.y,
      target.position.z,
      tProf.hitRadius + aProf.rangedRadius,
      tProf.bodyHeight
    );
    if (!hit) return { hitDist: null, damageDealt: 0 };
    if (target.isDodgeInvulnerable) return { hitDist: null, damageDealt: 0 };

    const dmg = target.isGuarding ? aProf.rangedBlockedDamage : aProf.rangedDamage;
    const dealt = this.applyDamage(targetSide, dmg);
    return { hitDist: hit.hitDist, damageDealt: dealt };
  }

  /**
   * Swept 3D segment test for a missile against the opposing Jaeger cylinder.
   * Returns normalized segment fraction hitT in [0..1], or null if missed.
   */
  public findMissileHitT(
    attackerSide: CombatSide,
    prevPos: { x: number; y: number; z: number },
    currPos: { x: number; y: number; z: number },
    target: ICharacter
  ): number | null {
    if (this.matchResult !== "playing") return null;

    const attackerId = attackerSide === "player" ? this.playerId : this.botId;
    const targetSide: CombatSide = attackerSide === "player" ? "bot" : "player";
    const targetId = targetSide === "player" ? this.playerId : this.botId;

    const aProf = getCombatProfile(attackerId);
    const tProf = getCombatProfile(targetId);
    const hitR = tProf.hitRadius + aProf.rangedRadius;

    const sdx = currPos.x - prevPos.x;
    const sdy = currPos.y - prevPos.y;
    const sdz = currPos.z - prevPos.z;
    const segLen = Math.hypot(sdx, sdy, sdz);

    if (segLen < 1e-5) {
      const dx = currPos.x - target.position.x;
      const dz = currPos.z - target.position.z;
      if (dx * dx + dz * dz <= hitR * hitR && currPos.y >= target.position.y && currPos.y <= target.position.y + tProf.bodyHeight) {
        return 0;
      }
      return null;
    }

    const hit = rayHitsVerticalCylinder(
      prevPos.x,
      prevPos.y,
      prevPos.z,
      sdx / segLen,
      sdy / segLen,
      sdz / segLen,
      segLen,
      target.position.x,
      target.position.y,
      target.position.z,
      hitR,
      tProf.bodyHeight
    );
    return hit ? hit.hitDist / segLen : null;
  }

  public commitMissileHit(attackerSide: CombatSide, target: ICharacter): number {
    if (this.matchResult !== "playing") return 0;
    if (target.isDodgeInvulnerable) return 0;

    const attackerId = attackerSide === "player" ? this.playerId : this.botId;
    const targetSide: CombatSide = attackerSide === "player" ? "bot" : "player";
    const aProf = getCombatProfile(attackerId);
    const dmg = target.isGuarding ? aProf.rangedBlockedDamage : aProf.rangedDamage;
    return this.applyDamage(targetSide, dmg);
  }

  public applyMissileImpact(
    attackerSide: CombatSide,
    missilePos: Vector3,
    target: ICharacter
  ): { hit: boolean; damageDealt: number } {
    const hitT = this.findMissileHitT(attackerSide, missilePos, missilePos, target);
    if (hitT === null) return { hit: false, damageDealt: 0 };
    return { hit: true, damageDealt: this.commitMissileHit(attackerSide, target) };
  }

  /**
   * Symmetric circle-vs-circle separation between player and bot, re-clamping against world buildings & slope.
   */
  public resolveJaegerCollision(
    player: ICharacter,
    bot: ICharacter,
    getElevation: GroundElevationResolver
  ): void {
    const pRadius = getCombatProfile(this.playerId).bodyRadius;
    const bRadius = getCombatProfile(this.botId).bodyRadius;
    const minSep = pRadius + bRadius;

    if (Math.abs(player.position.y - bot.position.y) > 65) return;

    let dx = bot.position.x - player.position.x;
    let dz = bot.position.z - player.position.z;
    let distSq = dx * dx + dz * dz;
    if (distSq >= minSep * minSep) return;

    let nx: number;
    let nz: number;
    let dist: number;
    if (distSq < 1e-4) {
      nx = -Math.sin(player.rotation.y);
      nz = -Math.cos(player.rotation.y);
      dist = 0;
    } else {
      dist = Math.sqrt(distSq);
      nx = dx / dist;
      nz = dz / dist;
    }

    const push = (minSep - dist) * 0.5;
    const px = player.position.x - nx * push;
    const pz = player.position.z - nz * push;
    const bx = bot.position.x + nx * push;
    const bz = bot.position.z + nz * push;

    // Re-clamp against city buildings and harbor ramp so neither Jaeger is squeezed into a wall
    const pElev = getElevation(px, pz, player.position.y);
    if (!pElev.isBlocked) {
      player.position.x = pElev.resolvedX ?? px;
      player.position.z = pElev.resolvedZ ?? pz;
      player.position.y = pElev.y;
    }

    const bElev = getElevation(bx, bz, bot.position.y);
    if (!bElev.isBlocked) {
      bot.position.x = bElev.resolvedX ?? bx;
      bot.position.z = bElev.resolvedZ ?? bz;
      bot.position.y = bElev.y;
    }
  }
}
