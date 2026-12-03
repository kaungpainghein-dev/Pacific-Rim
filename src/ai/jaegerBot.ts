import { Vector3 } from "@babylonjs/core/Maths/math";
import { Scalar } from "@babylonjs/core/Maths/math.scalar";
import type { ICharacter } from "../characters/common/types";
import { getGroundElevation } from "../world/cityGrid";
import {
  computeNextNavWaypoint,
  hasLineOfSight,
  pickRandomPatrolTarget,
  pickSafeDodgeSide,
} from "./cityNav";

type BotState = "patrol" | "chase";
type BotAction = "rocket" | "slash" | "dodge" | "guard";

const DETECT_RANGE = 280;
const DROP_AGGRO_RANGE = 360;
const RADAR_SCAN_INTERVAL = 0.30; // ~3.3 Hz coarse radar/A* refresh

const TOO_CLOSE_DIST = 29;
const SLASH_RANGE = 44;
const ROCKET_MIN_RANGE = 95;
const ROCKET_MAX_RANGE = 200;

const MAX_ENERGY = 100;
const ENERGY_REGEN_PER_SEC = 14;

const ACTION_COST: Record<BotAction, number> = {
  rocket: 45,
  slash: 25,
  dodge: 20,
  guard: 15,
};

const ACTION_COOLDOWN: Record<BotAction, number> = {
  rocket: 7.0,
  slash: 1.8,
  dodge: 2.8,
  guard: 1.8,
};

/**
 * Lightweight enemy Jaeger AI implementing Bot.md:
 *  - Coarse radar scan + weapon-locked precomputed patrol
 *  - Street-grid AABB LOS + A* chase with 3 close-combat spacing bands
 *  - Shot-triggered charge dodge (bot-body relative left/right away from impact) + melee guard
 *  - Action-point budget + cooldown + repeat penalty to prevent spam
 */
export class JaegerBotController {
  public readonly bot: ICharacter;

  private state: BotState = "patrol";
  private radarTimer: number = 0;

  // Patrol state
  private readonly patrolTarget = new Vector3(0, 0, -156);
  private patrolPauseTimer: number = 0;
  private patrolTravelTimer: number = 0;

  // Chase waypoint & close-combat strafe direction
  private readonly navWaypoint = new Vector3();
  private strafeSign: -1 | 1 = 1;
  private strafeSwitchTimer: number = 2.0;

  // Action points & cooldowns
  private energy: number = MAX_ENERGY;
  private lastAction: BotAction | null = null;
  private cooldowns: Record<BotAction, number> = {
    rocket: 2.0,
    slash: 0,
    dodge: 0,
    guard: 0,
  };
  private pendingRocketFire: boolean = false;
  private rocketArmTimer: number = 0;
  private guardHoldTimer: number = 0;
  private closeMixupTimer: number = 0;

  // Shot-triggered ranged threat detection (checks windup + optional mid-charge re-check)
  private prevPlayerAttacking: boolean = false;
  private meleeBlockCheckedForSwing: boolean = false;
  private shotMidCheckTimer: number = -1;
  private pendingDodgeDelay: number = -1;
  private pendingDodgeDir: -1 | 1 = 1;

  private readonly tmpMoveDir = new Vector3();
  private readonly tmpRayOrigin = new Vector3();
  private readonly tmpRayDir = new Vector3();

  constructor(bot: ICharacter) {
    this.bot = bot;
    pickRandomPatrolTarget(bot.position.x, bot.position.z, this.patrolTarget);
    this.navWaypoint.copyFrom(this.patrolTarget);
  }

  public update(deltaTime: number, player: ICharacter | null): void {
    // AI bots are blocked from using run state
    if (this.bot.isRunMode) this.bot.toggleRunMode?.();
    if (this.bot.mode === "run") this.bot.setMode?.("walk");

    // Tick energy & cooldowns
    this.energy = Math.min(MAX_ENERGY, this.energy + ENERGY_REGEN_PER_SEC * deltaTime);
    this.cooldowns.rocket = Math.max(0, this.cooldowns.rocket - deltaTime);
    this.cooldowns.slash = Math.max(0, this.cooldowns.slash - deltaTime);
    this.cooldowns.dodge = Math.max(0, this.cooldowns.dodge - deltaTime);
    this.cooldowns.guard = Math.max(0, this.cooldowns.guard - deltaTime);

    if (this.guardHoldTimer > 0) {
      this.guardHoldTimer = Math.max(0, this.guardHoldTimer - deltaTime);
      if (this.guardHoldTimer === 0) {
        this.bot.setGuard?.(false);
      }
    }

    if (!player) {
      this.bot.move(Vector3.Zero(), deltaTime, undefined, getGroundElevation);
      this.bot.update(deltaTime);
      return;
    }

    const dx = player.position.x - this.bot.position.x;
    const dz = player.position.z - this.bot.position.z;
    const distSq = dx * dx + dz * dz;
    const dist = Math.sqrt(distSq);

    // 1. Coarse-interval radar & pathfinding scan (~3.3 Hz)
    this.radarTimer -= deltaTime;
    if (this.radarTimer <= 0) {
      this.radarTimer = RADAR_SCAN_INTERVAL;
      if (this.state === "patrol" && distSq <= DETECT_RANGE * DETECT_RANGE) {
        this.state = "chase";
      } else if (this.state === "chase" && distSq > DROP_AGGRO_RANGE * DROP_AGGRO_RANGE) {
        this.state = "patrol";
        this.guardHoldTimer = 0;
        this.bot.setGuard?.(false);
        this.disarmRangedIfOpen();
        pickRandomPatrolTarget(this.bot.position.x, this.bot.position.z, this.patrolTarget);
      }

      if (this.state === "chase") {
        computeNextNavWaypoint(
          this.bot.position.x,
          this.bot.position.z,
          player.position.x,
          player.position.z,
          this.navWaypoint
        );
      } else {
        computeNextNavWaypoint(
          this.bot.position.x,
          this.bot.position.z,
          this.patrolTarget.x,
          this.patrolTarget.z,
          this.navWaypoint
        );
      }
    }

    // 2. Event-triggered shot charge dodge & close-melee guard
    this.evaluateDefenseReaction(deltaTime, player, dist);

    // 3. Behavior state execution
    if (this.state === "patrol") {
      this.updatePatrol(deltaTime);
    } else {
      this.updateChaseAndCombat(deltaTime, player, dist, dx, dz);
    }

    this.bot.update(deltaTime);
  }

  private evaluateDefenseReaction(deltaTime: number, player: ICharacter, dist: number): void {
    const isAttackingNow = Boolean(player.isAttacking);
    const attackJustStarted = isAttackingNow && !this.prevPlayerAttacking;
    this.prevPlayerAttacking = isAttackingNow;
    if (!isAttackingNow) {
      this.meleeBlockCheckedForSwing = false;
    }

    const playerRangedArmed = Boolean(player.isPlasmaMode || player.isMissileMode);

    if (attackJustStarted && playerRangedArmed && this.state === "chase") {
      this.checkIncomingRangedShot(player);
      // Optional single mid-charge re-check (~0.20s into charge) to catch late mouse sweeps
      this.shotMidCheckTimer = 0.20;
    }

    // Reactive melee guard: roll once per incoming melee swing as soon as bot can raise guard
    if (
      isAttackingNow &&
      !playerRangedArmed &&
      !this.meleeBlockCheckedForSwing &&
      dist <= 54 &&
      !this.bot.isAttacking &&
      !this.bot.isDodging &&
      !this.bot.isGuarding
    ) {
      this.meleeBlockCheckedForSwing = true;
      if (this.canUseAction("guard", 1.0) && Math.random() < 0.72) {
        this.disarmRangedIfOpen();
        this.spendAction("guard");
        this.guardHoldTimer = 0.90 + Math.random() * 0.25;
        this.bot.setGuard?.(true);
      }
    }

    if (this.shotMidCheckTimer > 0) {
      this.shotMidCheckTimer -= deltaTime;
      if (this.shotMidCheckTimer <= 0) {
        this.shotMidCheckTimer = -1;
        if (isAttackingNow && playerRangedArmed && this.pendingDodgeDelay < 0) {
          this.checkIncomingRangedShot(player);
        }
      }
    }

    if (this.pendingDodgeDelay >= 0) {
      this.pendingDodgeDelay -= deltaTime;
      if (this.pendingDodgeDelay <= 0) {
        this.pendingDodgeDelay = -1;
        if (!this.bot.isAttacking && !this.bot.isDodging && this.canUseAction("dodge", 1.0)) {
          this.spendAction("dodge");
          this.bot.setGuard?.(false);
          this.guardHoldTimer = 0;
          this.bot.triggerDodge?.(this.pendingDodgeDir);
        }
      }
    }
  }

  private checkIncomingRangedShot(player: ICharacter): void {
    if (!this.canUseAction("dodge", 1.0)) return;

    const hasMuzzle = player.getRangedMuzzleRay?.(this.tmpRayOrigin, this.tmpRayDir);
    if (!hasMuzzle) {
      this.tmpRayOrigin.copyFrom(player.position);
      this.tmpRayOrigin.y += 58;
      const yaw = player.rotation.y;
      this.tmpRayDir.set(-Math.sin(yaw), 0, -Math.cos(yaw)).normalize();
    }

    const toBotX = this.bot.position.x - this.tmpRayOrigin.x;
    const toBotZ = this.bot.position.z - this.tmpRayOrigin.z;
    const horizDirLen = Math.hypot(this.tmpRayDir.x, this.tmpRayDir.z);
    if (horizDirLen < 1e-4) return;

    const dirX = this.tmpRayDir.x / horizDirLen;
    const dirZ = this.tmpRayDir.z / horizDirLen;
    const forwardProj = toBotX * dirX + toBotZ * dirZ;
    if (forwardProj < 0 || forwardProj > 320) return;

    // Predicted closest point along incoming shot ray in XZ plane
    const impactX = this.tmpRayOrigin.x + dirX * forwardProj;
    const impactZ = this.tmpRayOrigin.z + dirZ * forwardProj;
    const missDist = Math.hypot(impactX - this.bot.position.x, impactZ - this.bot.position.z);
    if (missDist > 24.0) return;

    // Dodge direction computed relative to bot's own body axes: left impact -> right (+1)
    const botYaw = this.bot.rotation.y;
    const botRightX = -Math.cos(botYaw);
    const botRightZ = Math.sin(botYaw);
    const lateral = (impactX - this.bot.position.x) * botRightX + (impactZ - this.bot.position.z) * botRightZ;
    const preferredSide: -1 | 1 = lateral < 0 ? 1 : -1;

    this.pendingDodgeDir = pickSafeDodgeSide(this.bot.position, botYaw, preferredSide);
    this.pendingDodgeDelay = 0.07;
  }

  private updatePatrol(deltaTime: number): void {
    if (this.patrolPauseTimer > 0) {
      this.patrolPauseTimer = Math.max(0, this.patrolPauseTimer - deltaTime);
      this.bot.move(Vector3.Zero(), deltaTime, undefined, getGroundElevation);
      if (this.patrolPauseTimer === 0) {
        pickRandomPatrolTarget(this.bot.position.x, this.bot.position.z, this.patrolTarget);
        computeNextNavWaypoint(
          this.bot.position.x,
          this.bot.position.z,
          this.patrolTarget.x,
          this.patrolTarget.z,
          this.navWaypoint
        );
      }
      return;
    }

    const distGoal = Math.hypot(this.patrolTarget.x - this.bot.position.x, this.patrolTarget.z - this.bot.position.z);
    this.patrolTravelTimer += deltaTime;
    if (distGoal < 20 || this.patrolTravelTimer > 11.0) {
      this.patrolPauseTimer = 1.0 + Math.random() * 1.0;
      this.patrolTravelTimer = 0;
      this.bot.move(Vector3.Zero(), deltaTime, undefined, getGroundElevation);
      return;
    }

    this.tmpMoveDir.set(this.navWaypoint.x - this.bot.position.x, 0, this.navWaypoint.z - this.bot.position.z);
    this.bot.move(this.tmpMoveDir, deltaTime, undefined, getGroundElevation);
  }

  private updateChaseAndCombat(
    deltaTime: number,
    player: ICharacter,
    dist: number,
    dxToPlayer: number,
    dzToPlayer: number
  ): void {
    const yawToPlayer = Math.atan2(-dxToPlayer, -dzToPlayer);
    const yawErr = Math.abs(
      Math.atan2(Math.sin(yawToPlayer - this.bot.rotation.y), Math.cos(yawToPlayer - this.bot.rotation.y))
    );

    // Complete armed rocket telegraph once pod/caster animation finishes opening
    if (this.pendingRocketFire) {
      this.rocketArmTimer += deltaTime;
      const podReady = this.bot.isMissileMode ? this.rocketArmTimer >= 0.40 : this.bot.isPlasmaMode ? this.rocketArmTimer >= 0.58 : false;
      if (podReady && !this.bot.isAttacking && !this.bot.isDodging) {
        this.pendingRocketFire = false;
        this.rocketArmTimer = 0;
        if (this.bot.triggerRangedAttack) {
          this.bot.triggerRangedAttack();
        } else {
          this.bot.triggerAttack();
        }
        return;
      }
      if (this.rocketArmTimer > 1.6) {
        this.pendingRocketFire = false;
        this.rocketArmTimer = 0;
      }
    }

    if (this.bot.isAttacking || this.bot.isDodging || this.bot.isGuarding) {
      if (this.bot.isAttacking || this.bot.isGuarding) {
        const diff = Math.atan2(
          Math.sin(yawToPlayer - this.bot.rotation.y),
          Math.cos(yawToPlayer - this.bot.rotation.y)
        );
        this.bot.rotation.y += diff * Math.min(1, deltaTime * 3.0);
      }
      this.bot.move(Vector3.Zero(), deltaTime, undefined, getGroundElevation);
      return;
    }

    // Close combat mix-up: randomly alternate blocking and attacking when toe-to-toe
    this.closeMixupTimer = Math.max(0, this.closeMixupTimer - deltaTime);
    if (dist <= SLASH_RANGE && yawErr < 0.45 && this.pendingDodgeDelay < 0) {
      const slashReady = this.canUseAction("slash", this.lastAction === "slash" ? 1.35 : 1.0);
      const guardReady = this.canUseAction("guard", this.lastAction === "guard" ? 1.35 : 1.0);

      if (this.closeMixupTimer <= 0 && (slashReady || guardReady)) {
        const blockChance = slashReady ? 0.35 : 0.60;
        if (guardReady && Math.random() < blockChance) {
          this.disarmRangedIfOpen();
          this.spendAction("guard");
          this.guardHoldTimer = 0.40 + Math.random() * 0.20;
          this.closeMixupTimer = 0.65;
          this.bot.setGuard?.(true);
          this.bot.move(Vector3.Zero(), deltaTime, undefined, getGroundElevation);
          return;
        }
        if (slashReady) {
          this.disarmRangedIfOpen();
          this.spendAction("slash");
          this.closeMixupTimer = 0.40;
          this.bot.triggerAttack();
          this.bot.move(Vector3.Zero(), deltaTime, undefined, getGroundElevation);
          return;
        }
        this.closeMixupTimer = 0.35;
      }
    }

    // Mid-range rocket/ranged salvo (requires clear AABB LOS and armed telegraph)
    if (
      dist >= ROCKET_MIN_RANGE &&
      dist <= ROCKET_MAX_RANGE &&
      !this.pendingRocketFire &&
      this.pendingDodgeDelay < 0 &&
      yawErr < 0.40 &&
      hasLineOfSight(this.bot.position.x, this.bot.position.z, player.position.x, player.position.z) &&
      this.canUseAction("rocket", this.lastAction === "rocket" ? 1.4 : 1.0)
    ) {
      this.spendAction("rocket");
      this.pendingRocketFire = true;
      this.rocketArmTimer = 0;
      if (this.bot.toggleMissileMode && !this.bot.isMissileMode) {
        this.bot.toggleMissileMode();
      } else if (this.bot.togglePlasmaMode && !this.bot.isPlasmaMode) {
        this.bot.togglePlasmaMode();
      }
      this.bot.move(Vector3.Zero(), deltaTime, yawToPlayer, getGroundElevation);
      return;
    }

    // 3 distance bands so exhausted bots never walk blindly into the player's chest
    if (dist < TOO_CLOSE_DIST) {
      this.tmpMoveDir.set(-dxToPlayer, 0, -dzToPlayer);
      this.bot.move(this.tmpMoveDir, deltaTime, yawToPlayer, getGroundElevation);
      return;
    }

    if (dist <= SLASH_RANGE) {
      this.strafeSwitchTimer -= deltaTime;
      if (this.strafeSwitchTimer <= 0) {
        this.strafeSwitchTimer = 1.6 + Math.random() * 1.4;
        this.strafeSign = this.strafeSign === 1 ? -1 : 1;
      }

      if (this.energy < ACTION_COST.slash) {
        // Hold facing player cleanly or circle slightly when safe while recovering attack points
        const rightX = -Math.cos(yawToPlayer) * this.strafeSign;
        const rightZ = Math.sin(yawToPlayer) * this.strafeSign;
        const canCircle = pickSafeDodgeSide(this.bot.position, yawToPlayer, this.strafeSign) === this.strafeSign;
        if (canCircle && this.strafeSwitchTimer > 0.7) {
          this.tmpMoveDir.set(rightX, 0, rightZ);
          this.bot.move(this.tmpMoveDir, deltaTime, yawToPlayer, getGroundElevation);
        } else {
          this.bot.rotation.y +=
            Math.atan2(Math.sin(yawToPlayer - this.bot.rotation.y), Math.cos(yawToPlayer - this.bot.rotation.y)) *
            Math.min(1, deltaTime * 5.0);
          this.bot.move(Vector3.Zero(), deltaTime, undefined, getGroundElevation);
        }
      } else {
        // Turn cleanly toward player if off-angle inside slash band
        this.tmpMoveDir.set(dxToPlayer * 0.25, 0, dzToPlayer * 0.25);
        this.bot.rotation.y +=
          Math.atan2(Math.sin(yawToPlayer - this.bot.rotation.y), Math.cos(yawToPlayer - this.bot.rotation.y)) *
          Math.min(1, deltaTime * 6.0);
        this.bot.move(Vector3.Zero(), deltaTime, undefined, getGroundElevation);
      }
      return;
    }

    // Outside slash range: disarm open pods while sprinting forward along AABB/A* waypoint
    if (dist < 65) {
      this.disarmRangedIfOpen();
    }
    this.tmpMoveDir.set(this.navWaypoint.x - this.bot.position.x, 0, this.navWaypoint.z - this.bot.position.z);
    const lockFace = this.pendingRocketFire ? yawToPlayer : undefined;
    this.bot.move(this.tmpMoveDir, deltaTime, lockFace, getGroundElevation);
  }

  private disarmRangedIfOpen(): void {
    if (this.pendingRocketFire) return;
    if (this.bot.isMissileMode && this.bot.toggleMissileMode) {
      this.bot.toggleMissileMode();
    } else if (this.bot.isPlasmaMode && this.bot.togglePlasmaMode) {
      this.bot.togglePlasmaMode();
    }
  }

  private canUseAction(action: BotAction, costScale: number): boolean {
    return this.cooldowns[action] <= 0 && this.energy >= ACTION_COST[action] * costScale;
  }

  private spendAction(action: BotAction): void {
    this.energy = Scalar.Clamp(this.energy - ACTION_COST[action], 0, MAX_ENERGY);
    this.cooldowns[action] = ACTION_COOLDOWN[action];
    this.lastAction = action;
  }
}
