import { GipsyDangerRig } from "./rig";
import type { ICharacterAnimator, CharacterMode } from "../../common/types";

import { evaluateIdle } from "./animations/idle";
import { evaluateWalk, WALK_SPEED } from "./animations/walk";
import { evaluateRun, RUN_SPEED } from "./animations/run";
import { evaluateSideWalk, getSideWalkRootFactor } from "./animations/sideWalk";
import { evaluatePunch } from "./animations/punch";
import { evaluateGuard } from "./animations/guard";
import { DODGE_DURATION, evaluateDodge, getDodgeLateralSpeed } from "./animations/dodge";
import { evaluateTurn, TURN_CADENCE, TURN_LEAD_IN } from "./animations/turn";
import { evaluateFall, type FallPhase } from "./animations/fall";
import {
  evaluatePlasmaShot,
  evaluatePlasmaTransform,
  PLASMA_SHOT_DURATION,
  PLASMA_TRANSFORM_DURATION,
} from "./animations/plasma";

export class GipsyDangerAnimator implements ICharacterAnimator {
  private rig: GipsyDangerRig;
  private _mode: CharacterMode = "idle";
  
  public get mode(): CharacterMode {
    return this._mode;
  }

  public set mode(newMode: CharacterMode) {
    if (this.isPunching || this.isDodging) return; // Lock locomotion switches during attack/dodge
    if (this._mode !== newMode) {
      // Settled idle->walk uses walkAmp alone so two smoothsteps don't stack into a burst
      if (this._mode === "idle" && newMode === "walk" && this.transitionTime >= this.transitionDuration) {
        this.transitionTime = this.transitionDuration;
      } else {
        this.beginTransition(newMode === "idle" ? 0.24 : 0.22);
      }
      if (newMode === "walk") {
        if (this._strafeDirection !== 0) {
          this.walkTime = 0;
          this.lastFootStepPhase = 0;
        } else {
          // Start from grounded stride phase (norm 0.25: left planted, right at lift-off) and ramp in
          const walkSpeed = WALK_SPEED - this.stairFactor * 0.35;
          this.walkTime = (Math.PI * 0.5) / walkSpeed;
          this.lastFootStepPhase = 0.25;
        }
        this.walkRampTime = 0;
      } else if (newMode === "run") {
        // Start from grounded heel-strike phase (norm 0.25) and ramp stride amplitude smoothly
        this.walkTime = (Math.PI * 0.5) / RUN_SPEED;
        this.lastFootStepPhase = 0.25;
        this.walkRampTime = 0;
      }
      if (newMode !== "turn") {
        this.turnTime = 0;
        this.prevTurnSin = 0;
      }
      this._mode = newMode;
    }
  }
  
  private time: number = 0;
  private turbineRotation: number = 0;

  // Punch animation state
  private punchProgress: number = 0; // 0 to 1
  private isPunching: boolean = false;
  private isPunchFromGuard: boolean = false;
  private punchImpactTriggered: boolean = false;
  public plasmaAimBlend: number = 0;
  public plasmaAimPitch: number = 0;
  public plasmaAimYaw: number = 0;
  public walkDirection: 1 | -1 = 1;
  private _strafeDirection: -1 | 0 | 1 = 0;
  private fallPhase: FallPhase = "hover";
  private fallProgress = 0;
  private fallAirVel = 0;

  public setFallState(phase: FallPhase, progress: number, airVelocity: number = 0): void {
    this.fallPhase = phase;
    this.fallProgress = progress;
    this.fallAirVel = airVelocity;
  }

  public setStrafeDirection(dir: -1 | 0 | 1): void {
    if (this._strafeDirection !== dir) {
      if (this._mode === "walk") this.beginTransition(0.16);
      if (dir !== 0) {
        this.walkTime = 0;
        this.lastFootStepPhase = 0;
        this.walkRampTime = 0;
      }
      this._strafeDirection = dir;
    }
  }

  public getSideWalkMoveFactor(): number {
    return this._strafeDirection !== 0 ? getSideWalkRootFactor(this.walkTime) : 1;
  }

  public get isAttacking(): boolean {
    return this.isPunching || this.isFiringPlasma;
  }

  // Continuous Hold-to-Turn pivot march state
  public turnTime: number = 0;
  public turnDir: number = 1; // +1 = Left (CCW), -1 = Right (CW)
  private prevTurnSin: number = 0;

  // Stair climb slope factor (0 = flat, 1 = climbing ocean-to-land stairs)
  public stairFactor: number = 0;

  // Guard & Dodge states
  public isGuarding: boolean = false;
  private isDodgingState: boolean = false;
  private dodgeProgress: number = 0;
  private dodgeStompFired: boolean = false;
  public dodgeDir: -1 | 1 = 1;

  // Combat Mode switch: false = Fist Mode, true = Plasma Cannon Mode
  private _isPlasmaMode: boolean = false;
  public isRunMode: boolean = false;
  public plasmaWeight: number = 0;
  public plasmaChargeLevel: number = 0;
  private isFiringPlasma: boolean = false;
  private plasmaShotProgress: number = 0;
  private plasmaFireTriggered: boolean = false;

  public get isPlasmaMode(): boolean {
    return this._isPlasmaMode;
  }

  public get isDodging(): boolean {
    return this.isDodgingState;
  }

  public get isDodgeInvulnerable(): boolean {
    return this.isDodgingState && this.dodgeProgress >= 0.10 && this.dodgeProgress <= 0.82;
  }

  public get dodgeVelocity(): number {
    return this.isDodgingState ? getDodgeLateralSpeed(this.dodgeProgress) : 0;
  }

  // Impact callbacks for camera and world VFX
  public onFootstepImpact?: (foot: "left" | "right") => void;
  public onPunchImpact?: () => void;
  public onPlasmaFire?: () => void;
  private lastFootStepPhase: number = 0;
  private walkTime: number = 0;
  private walkRampTime: number = 0;

  // Smooth state cross-fade state
  private transitionTime: number = 1;
  private transitionDuration: number = 0.22;

  constructor(rig: GipsyDangerRig) {
    this.rig = rig;
  }

  private beginTransition(duration: number): void {
    this.rig.capturePoseSnapshot();
    this.transitionTime = 0;
    this.transitionDuration = duration;
  }

  public setTurnDirection(dir: number): void {
    this.turnDir = dir;
  }

  public triggerAttack(): void {
    if (this._isPlasmaMode) {
      if (
        !this.isFiringPlasma &&
        !this.isPunching &&
        this.plasmaWeight >= 0.75 &&
        (!this.isDodgingState || this.dodgeProgress >= 0.80)
      ) {
        const fromGuard = this.isGuarding && !this.isDodgingState;
        this.beginTransition(fromGuard ? 0.14 : this.isDodgingState ? 0.18 : 0.16);
        this.isDodgingState = false;
        this.dodgeProgress = 0;
        this.isFiringPlasma = true;
        this.plasmaShotProgress = 0;
        this.plasmaFireTriggered = false;
        this.turnTime = 0;
        this.prevTurnSin = 0;
      }
      return;
    }

    // Allow counter-punch cancel during the final dodge recovery settle (>= 0.80)
    if (!this.isPunching && (!this.isDodgingState || this.dodgeProgress >= 0.80)) {
      const fromGuard = this.isGuarding && !this.isDodgingState;
      this.beginTransition(fromGuard ? 0.28 : this.isDodgingState ? 0.18 : 0.16);
      this.isDodgingState = false;
      this.dodgeProgress = 0;
      this.isPunching = true;
      this.isPunchFromGuard = fromGuard;
      // Start partway into wind-up from guard so arms coil directly instead of dropping to idle first
      this.punchProgress = fromGuard ? 0.22 : 0;
      this.punchImpactTriggered = false;
      this.turnTime = 0;
      this.prevTurnSin = 0;
    }
  }

  public togglePlasmaMode(): boolean {
    if (this.isPunching || this.isFiringPlasma || this.isDodgingState) return this._isPlasmaMode;
    this._isPlasmaMode = !this._isPlasmaMode;
    if (this.isGuarding) {
      this.beginTransition(0.24);
    }
    return this._isPlasmaMode;
  }

  public toggleRunMode(): boolean {
    this.isRunMode = !this.isRunMode;
    if (!this.isPunching && !this.isFiringPlasma && !this.isDodgingState && !this.isGuarding) {
      if (this._mode === "walk" && this.isRunMode) {
        this.mode = "run";
      } else if (this._mode === "run" && !this.isRunMode) {
        this.mode = "walk";
      }
    }
    return this.isRunMode;
  }

  public triggerDodge(dir: -1 | 1): void {
    if (!this.isPunching && !this.isFiringPlasma && !this.isDodgingState) {
      this.beginTransition(0.10);
      this.isDodgingState = true;
      this.dodgeProgress = 0;
      this.dodgeDir = dir;
      this.dodgeStompFired = false;
      this.turnTime = 0;
      this.prevTurnSin = 0;
    }
  }

  public setGuard(guarding: boolean): void {
    if (this.isGuarding === guarding) return;
    this.isGuarding = guarding;
    if (!this.isPunching && !this.isDodgingState) {
      this.beginTransition(guarding ? 0.28 : 0.28);
      if (guarding) this._mode = "idle";
    }
  }

  public update(deltaTime: number): void {
    this.time += deltaTime;

    // 1. Turbine spin (continuous hydraulic cooling along local spindle Y axis, wrapped 0..2PI)
    this.turbineRotation = (this.turbineRotation + deltaTime * 12.0) % (Math.PI * 2);
    this.rig.rotateBoneAdditive(this.rig.bones.turbine, 0, this.turbineRotation, 0);

    // 1b. Plasma Cannon mechanical transform weight (0 = Fist Mode, 1 = Cannon Deployed)
    const plasmaTarget = this._isPlasmaMode ? 1 : 0;
    if (this.plasmaWeight !== plasmaTarget) {
      const step = deltaTime / PLASMA_TRANSFORM_DURATION;
      this.plasmaWeight = this.plasmaWeight < plasmaTarget
        ? Math.min(1, this.plasmaWeight + step)
        : Math.max(0, this.plasmaWeight - step);
    }

    // 2. Active action progress (Attack & Dodge)
    if (this.isPunching) {
      const punchRate = this.isPunchFromGuard ? 0.52 : 0.62;
      this.punchProgress += deltaTime * punchRate;
      if (this.punchProgress >= 1) {
        this.beginTransition(this.isGuarding ? 0.26 : 0.18);
        this.punchProgress = 0;
        this.isPunching = false;
        this.rig.clenchBothFists(0);
      }
    }

    if (this.isFiringPlasma) {
      this.plasmaShotProgress += deltaTime / PLASMA_SHOT_DURATION;
      if (this.plasmaShotProgress >= 1) {
        this.beginTransition(this.isGuarding ? 0.18 : 0.18);
        this.plasmaShotProgress = 0;
        this.isFiringPlasma = false;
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

    // 3. Evaluate base pose based on priority: Attack / Plasma Shot > Dodge > Block > Locomotion
    let shotChargeLevel = 0;
    if (this.isPunching) {
      evaluateIdle(this.rig, this.time);
      this.punchImpactTriggered = evaluatePunch(
        this.rig,
        this.punchProgress,
        this.punchImpactTriggered,
        this.onPunchImpact,
        this.onFootstepImpact
      );
    } else if (this.isFiringPlasma) {
      evaluateIdle(this.rig, this.time);
      const shotResult = evaluatePlasmaShot(
        this.rig,
        this.plasmaShotProgress,
        this.isGuarding,
        this.plasmaFireTriggered,
        this.onPlasmaFire,
        this.plasmaAimPitch,
        this.plasmaAimYaw,
        this.plasmaAimBlend
      );
      this.plasmaFireTriggered = shotResult.fireTriggered;
      shotChargeLevel = shotResult.chargeLevel;
    } else if (this.isDodgingState) {
      this.dodgeStompFired = evaluateDodge(
        this.rig,
        this.dodgeProgress,
        this.dodgeDir,
        this.dodgeStompFired,
        this.onFootstepImpact
      );
    } else if (this.isGuarding) {
      evaluateGuard(this.rig, this._isPlasmaMode);
    } else {
      this.rig.clenchBothFists(0);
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
        case "turn":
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
        case "fall":
          evaluateFall(this.rig, this.time, this.fallPhase, this.fallProgress, this.fallAirVel);
          break;
        case "idle":
        default:
          evaluateIdle(this.rig, this.time);
          break;
      }
    }

    // 3b. Apply Plasma Cannon mechanical plate split, barrel extension, & ready hold over active base pose
    const smoothPlasma = this.plasmaWeight * this.plasmaWeight * (3 - 2 * this.plasmaWeight);
    const canHoldCannonArm = !this.isGuarding && !this.isPunching && !this.isFiringPlasma && !this.isDodgingState;
    const armWeight = canHoldCannonArm
      ? (this._mode === "walk" ? smoothPlasma * 0.85 : smoothPlasma)
      : 0;
    evaluatePlasmaTransform(
      this.rig,
      smoothPlasma,
      armWeight,
      this.plasmaAimBlend,
      this.plasmaAimPitch,
      this.plasmaAimYaw
    );
    this.plasmaChargeLevel = this.isFiringPlasma ? shotChargeLevel : smoothPlasma * 0.18;

    // 4. Smooth pose cross-fade across mode changes (walk <-> idle <-> turn <-> guard <-> punch)
    if (this.transitionTime < this.transitionDuration) {
      this.transitionTime = Math.min(this.transitionDuration, this.transitionTime + deltaTime);
      const p = this.transitionTime / this.transitionDuration;
      const smoothAlpha = p * p * (3 - 2 * p);
      this.rig.blendFromSnapshot(smoothAlpha);
    }
  }
}
