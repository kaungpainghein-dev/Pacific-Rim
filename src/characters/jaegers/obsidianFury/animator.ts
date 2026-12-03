import type { CharacterMode, ICharacterAnimator } from "../../common/types";
import { ObsidianFuryRig } from "./rig";
import { evaluateIdle } from "./animations/idle";
import { evaluateWalk, WALK_SPEED } from "./animations/walk";
import { evaluateRun, RUN_SPEED } from "./animations/run";
import { evaluateSideWalk, getSideWalkRootFactor } from "./animations/sideWalk";
import { evaluateTurn, TURN_CADENCE, TURN_LEAD_IN } from "./animations/turn";
import { evaluateGuard } from "./animations/guard";
import { DODGE_DURATION, evaluateDodge, getDodgeLateralSpeed } from "./animations/dodge";
import { evaluateSwordCombo, SWORD_COMBO_DURATION } from "./animations/swordCombo";
import { evaluateShoulderMissile, SHOULDER_MISSILE_DURATION } from "./animations/shoulderMissile";
import { evaluateFall, type FallPhase } from "./animations/fall";

const MISSILE_TRANSFORM_DURATION = 0.38;

/**
 * Procedural animator for Obsidian Fury.
 * Supports shared Jaeger locomotion, guard, F+A/D dodge, dual Fire-Saw 2-hit combo, and E-armed shoulder missiles.
 */
export class ObsidianFuryAnimator implements ICharacterAnimator {
  private readonly rig: ObsidianFuryRig;
  private _mode: CharacterMode = "idle";
  private time: number = 0;

  public walkDirection: 1 | -1 = 1;
  public turnTime: number = 0;
  public turnDir: number = 1;
  public stairFactor: number = 0;
  public isGuarding: boolean = false;
  public isRunMode: boolean = false;
  public bladeHeatLevel: number = 0.25;

  public onFootstepImpact?: (foot: "left" | "right") => void;
  public onMeleeImpact?: (hitIndex: 1 | 2) => void;
  public onMissileFire?: () => void;

  private _strafeDirection: -1 | 0 | 1 = 0;
  private fallPhase: FallPhase = "hover";
  private fallProgress = 0;
  private fallAirVel = 0;

  public setFallState(phase: FallPhase, progress: number, airVelocity: number = 0): void {
    this.fallPhase = phase;
    this.fallProgress = progress;
    this.fallAirVel = airVelocity;
  }
  private lastFootStepPhase: number = 0;
  private walkTime: number = 0;
  private walkRampTime: number = 0;
  private prevTurnSin: number = 0;

  // Dodge state (F + A / F + D)
  private isDodgingState: boolean = false;
  private dodgeProgress: number = 0;
  private dodgeStompFired: boolean = false;
  public dodgeDir: -1 | 1 = 1;

  // Dual Fire-Saw 2-hit combo state
  private isMeleeCombo: boolean = false;
  private comboProgress: number = 0;
  private comboHit1Triggered: boolean = false;
  private comboHit2Triggered: boolean = false;

  // Shoulder missile ranged attack state (closed by default; E opens pods, R fires only when active)
  private _isMissileMode: boolean = false;
  public missilePodWeight: number = 0;
  private isFiringMissiles: boolean = false;
  private missileProgress: number = 0;
  private missileFireTriggered: boolean = false;

  public get isMissileMode(): boolean {
    return this._isMissileMode;
  }

  private transitionTime: number = 1;
  private transitionDuration: number = 0.22;

  constructor(rig: ObsidianFuryRig) {
    this.rig = rig;
  }

  public get mode(): CharacterMode {
    return this._mode;
  }

  public set mode(newMode: CharacterMode) {
    if (this.isAttacking || this.isDodgingState) return;
    if (this._mode === newMode) return;
    const prevMode = this._mode;
    const settledIdleToWalk =
      prevMode === "idle" &&
      newMode === "walk" &&
      this._strafeDirection === 0 &&
      this.transitionTime >= this.transitionDuration;

    if (settledIdleToWalk) {
      this.transitionTime = this.transitionDuration;
    } else {
      this.beginTransition(newMode === "idle" ? 0.24 : 0.22);
    }

    if (newMode === "walk") {
      const walkSpeed = WALK_SPEED - this.stairFactor * 0.35;
      if (this._strafeDirection !== 0) {
        this.walkTime = 0;
        this.lastFootStepPhase = 0;
        this.walkRampTime = 1;
      } else if (prevMode === "run") {
        // Preserve stride phase across run -> walk so legs never snap mid-step
        this.walkTime = (this.walkTime * RUN_SPEED) / walkSpeed;
        this.walkRampTime = 1;
      } else if (settledIdleToWalk) {
        this.walkTime = (Math.PI * 0.5) / walkSpeed;
        this.lastFootStepPhase = 0.25;
        this.walkRampTime = 0;
      } else {
        this.walkTime = (Math.PI * 0.5) / walkSpeed;
        this.lastFootStepPhase = 0.25;
        // Let beginTransition handle the blend alone without double-stacking walkRampTime
        this.walkRampTime = 1;
      }
    } else if (newMode === "run") {
      if (prevMode === "walk" && this._strafeDirection === 0) {
        const walkSpeed = WALK_SPEED - this.stairFactor * 0.35;
        this.walkTime = (this.walkTime * walkSpeed) / RUN_SPEED;
      } else {
        this.walkTime = (Math.PI * 0.5) / RUN_SPEED;
        this.lastFootStepPhase = 0.25;
      }
      this.walkRampTime = 1;
    }

    if (newMode !== "turn") {
      this.turnTime = 0;
      this.prevTurnSin = 0;
    }

    this._mode = newMode;
  }

  public get isAttacking(): boolean {
    return this.isMeleeCombo || this.isFiringMissiles;
  }

  public get isDodging(): boolean {
    return this.isDodgingState;
  }

  public get isDodgeInvulnerable(): boolean {
    return this.isDodgingState && this.dodgeProgress >= 0.10 && this.dodgeProgress <= 0.80;
  }

  public get dodgeVelocity(): number {
    return this.isDodgingState ? getDodgeLateralSpeed(this.dodgeProgress) : 0;
  }

  private beginTransition(duration: number): void {
    this.rig.capturePoseSnapshot();
    this.transitionTime = 0;
    this.transitionDuration = duration;
  }

  public setTurnDirection(dir: number): void {
    this.turnDir = dir;
  }

  public setStrafeDirection(dir: -1 | 0 | 1): void {
    if (this._strafeDirection !== dir) {
      if (this._mode === "walk") this.beginTransition(0.18);
      if (dir !== 0) {
        this.walkTime = 0;
        this.lastFootStepPhase = 0;
        this.walkRampTime = this._mode === "walk" ? 1 : 0;
      } else if (this._mode === "walk") {
        const walkSpeed = WALK_SPEED - this.stairFactor * 0.35;
        this.walkTime = (Math.PI * 0.5) / walkSpeed;
        this.lastFootStepPhase = 0.25;
        this.walkRampTime = 1;
      }
      this._strafeDirection = dir;
    }
  }

  public getSideWalkMoveFactor(): number {
    return this._strafeDirection !== 0 ? getSideWalkRootFactor(this.walkTime) : 1;
  }

  public triggerAttack(): void {
    if (!this.isAttacking && (!this.isDodgingState || this.dodgeProgress >= 0.80)) {
      this.beginTransition(this.isGuarding && !this.isDodgingState ? 0.22 : 0.16);
      this.isDodgingState = false;
      this.dodgeProgress = 0;
      this.isMeleeCombo = true;
      this.comboProgress = 0;
      this.comboHit1Triggered = false;
      this.comboHit2Triggered = false;
      this.turnTime = 0;
      this.prevTurnSin = 0;
    }
  }

  public toggleMissileMode(): boolean {
    if (this.isAttacking || this.isDodgingState) return this._isMissileMode;
    this._isMissileMode = !this._isMissileMode;
    return this._isMissileMode;
  }

  public triggerRangedAttack(): void {
    // Only shoot shoulder missiles when pods are armed via E and hatches are open
    if (!this._isMissileMode || this.missilePodWeight < 0.85) return;
    if (!this.isAttacking && (!this.isDodgingState || this.dodgeProgress >= 0.80)) {
      this.beginTransition(this.isGuarding && !this.isDodgingState ? 0.18 : 0.15);
      this.isDodgingState = false;
      this.dodgeProgress = 0;
      this.isFiringMissiles = true;
      this.missileProgress = 0;
      this.missileFireTriggered = false;
      this.turnTime = 0;
      this.prevTurnSin = 0;
    }
  }

  public setGuard(guarding: boolean): void {
    if (this.isGuarding === guarding) return;
    this.isGuarding = guarding;
    if (!this.isAttacking && !this.isDodgingState) {
      this.beginTransition(guarding ? 0.28 : 0.28);
      if (guarding) this._mode = "idle";
    }
  }

  public toggleRunMode(): boolean {
    this.isRunMode = !this.isRunMode;
    if (!this.isAttacking && !this.isDodgingState && !this.isGuarding) {
      if (this._mode === "walk" && this.isRunMode) {
        this.mode = "run";
      } else if (this._mode === "run" && !this.isRunMode) {
        this.mode = "walk";
      }
    }
    return this.isRunMode;
  }

  public triggerDodge(dir: -1 | 1): void {
    if (!this.isAttacking && !this.isDodgingState) {
      this.beginTransition(0.10);
      this.isDodgingState = true;
      this.dodgeProgress = 0;
      this.dodgeDir = dir;
      this.dodgeStompFired = false;
      this.turnTime = 0;
      this.prevTurnSin = 0;
    }
  }

  public update(deltaTime: number): void {
    this.time += deltaTime;

    const podTarget = this._isMissileMode ? 1 : 0;
    if (this.missilePodWeight !== podTarget) {
      const step = deltaTime / MISSILE_TRANSFORM_DURATION;
      this.missilePodWeight = this.missilePodWeight < podTarget
        ? Math.min(1, this.missilePodWeight + step)
        : Math.max(0, this.missilePodWeight - step);
    }

    if (this.isMeleeCombo) {
      this.comboProgress += deltaTime / SWORD_COMBO_DURATION;
      if (this.comboProgress >= 1) {
        this.beginTransition(this.isGuarding ? 0.24 : 0.20);
        this.comboProgress = 0;
        this.isMeleeCombo = false;
      }
    }

    if (this.isFiringMissiles) {
      this.missileProgress += deltaTime / SHOULDER_MISSILE_DURATION;
      if (this.missileProgress >= 1) {
        this.beginTransition(this.isGuarding ? 0.22 : 0.18);
        this.missileProgress = 0;
        this.isFiringMissiles = false;
      }
    }

    if (this.isDodgingState) {
      this.dodgeProgress += deltaTime / DODGE_DURATION;
      if (this.dodgeProgress >= 1) {
        this.beginTransition(0.18);
        this.dodgeProgress = 0;
        this.isDodgingState = false;
      }
    }

    let nextHeat = 0.25;
    if (this.isMeleeCombo) {
      const res = evaluateSwordCombo(
        this.rig,
        this.comboProgress,
        this.comboHit1Triggered,
        this.comboHit2Triggered,
        this.onMeleeImpact,
        this.onFootstepImpact
      );
      this.comboHit1Triggered = res.hit1Triggered;
      this.comboHit2Triggered = res.hit2Triggered;
      nextHeat = res.bladeHeat;
    } else if (this.isFiringMissiles) {
      const res = evaluateShoulderMissile(
        this.rig,
        this.missileProgress,
        this.missileFireTriggered,
        this.onMissileFire
      );
      this.missileFireTriggered = res.fireTriggered;
      nextHeat = 0.40;
    } else if (this.isDodgingState) {
      this.rig.setHandFist("both", 0);
      this.dodgeStompFired = evaluateDodge(
        this.rig,
        this.dodgeProgress,
        this.dodgeDir,
        this.dodgeStompFired,
        this.onFootstepImpact
      );
      nextHeat = 0.30;
    } else if (this.isGuarding) {
      evaluateGuard(this.rig);
      nextHeat = 0.38;
    } else {
      this.rig.setHandFist("both", 0);
      switch (this._mode) {
        case "walk": {
          if (this._strafeDirection !== 0) {
            this.walkTime += deltaTime;
            this.walkRampTime = Math.min(0.28, this.walkRampTime + deltaTime);
            const strafeAmp = Math.sin((this.walkRampTime / 0.28) * Math.PI * 0.5);
            this.lastFootStepPhase = evaluateSideWalk(
              this.rig,
              this.walkTime,
              this._strafeDirection,
              this.lastFootStepPhase,
              this.onFootstepImpact,
              strafeAmp
            );
            break;
          }
          this.walkTime += deltaTime * this.walkDirection;
          this.walkRampTime = Math.min(0.45, this.walkRampTime + deltaTime);
          const rampP = this.walkRampTime / 0.45;
          const walkAmp = Math.sin(rampP * Math.PI * 0.5);
          this.lastFootStepPhase = evaluateWalk(
            this.rig,
            this.walkTime,
            this.lastFootStepPhase,
            this.onFootstepImpact,
            this.stairFactor,
            walkAmp
          );
          break;
        }
        case "run": {
          this.walkTime += deltaTime;
          this.walkRampTime = Math.min(0.28, this.walkRampTime + deltaTime);
          const runAmp = Math.sin((this.walkRampTime / 0.28) * Math.PI * 0.5);
          this.lastFootStepPhase = evaluateRun(
            this.rig,
            this.walkTime,
            this.lastFootStepPhase,
            this.onFootstepImpact,
            runAmp
          );
          break;
        }
        case "turn": {
          this.turnTime += deltaTime;
          evaluateTurn(this.rig, this.turnTime, this.turnDir);
          const legTime = Math.max(0, this.turnTime - TURN_LEAD_IN);
          const currTurnSin = legTime > 0 ? Math.sin(legTime * TURN_CADENCE) : 0;
          if (this.onFootstepImpact && legTime > 0) {
            const firstFoot: "left" | "right" = this.turnDir > 0 ? "right" : "left";
            const secondFoot: "left" | "right" = this.turnDir > 0 ? "left" : "right";
            if (this.prevTurnSin > 0 && currTurnSin <= 0) {
              this.onFootstepImpact(firstFoot);
            } else if (this.prevTurnSin < 0 && currTurnSin >= 0) {
              this.onFootstepImpact(secondFoot);
            }
          }
          this.prevTurnSin = currTurnSin;
          break;
        }
        case "fall":
          evaluateFall(this.rig, this.time, this.fallPhase, this.fallProgress, this.fallAirVel);
          break;
        case "idle":
        default:
          evaluateIdle(this.rig, this.time);
          break;
      }
    }

    this.bladeHeatLevel = nextHeat;

    if (this.transitionTime < this.transitionDuration) {
      this.transitionTime = Math.min(this.transitionDuration, this.transitionTime + deltaTime);
      const p = this.transitionTime / this.transitionDuration;
      const smoothAlpha = p * p * (3 - 2 * p);
      this.rig.blendFromSnapshot(smoothAlpha);
    }
  }
}
