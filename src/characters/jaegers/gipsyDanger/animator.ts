import { GipsyDangerRig } from "./rig";
import type { ICharacterAnimator, CharacterMode } from "../../common/types";

import { evaluateIdle } from "./animations/idle";
import { evaluateWalk } from "./animations/walk";
import { evaluatePunch } from "./animations/punch";
import { evaluateGuard } from "./animations/guard";
import { DODGE_DURATION, evaluateDodge, getDodgeLateralSpeed } from "./animations/dodge";
import { evaluateTurn, TURN_CADENCE, TURN_LEAD_IN } from "./animations/turn";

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
        this.beginTransition(newMode === "idle" ? 0.38 : 0.35);
      }
      if (newMode === "walk") {
        // Start from grounded stride phase (norm 0.25: left planted, right at lift-off) and ramp in
        const walkSpeed = 1.65 - this.stairFactor * 0.30;
        this.walkTime = (Math.PI * 0.5) / walkSpeed;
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
  private punchImpactTriggered: boolean = false;

  public get isAttacking(): boolean {
    return this.isPunching;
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
  private lastFootStepPhase: number = 0;
  private walkTime: number = 0;
  private walkRampTime: number = 0;

  // Smooth state cross-fade state
  private transitionTime: number = 1;
  private transitionDuration: number = 0.35;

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
    // Allow counter-punch cancel during the final dodge recovery settle (>= 0.80)
    if (!this.isPunching && (!this.isDodgingState || this.dodgeProgress >= 0.80)) {
      const fromGuard = this.isGuarding && !this.isDodgingState;
      this.beginTransition(fromGuard ? 0.55 : this.isDodgingState ? 0.28 : 0.20);
      this.isDodgingState = false;
      this.dodgeProgress = 0;
      this.isPunching = true;
      // Start partway into wind-up from guard so arms coil directly instead of dropping to idle first
      this.punchProgress = fromGuard ? 0.22 : 0;
      this.punchImpactTriggered = false;
      this.turnTime = 0;
      this.prevTurnSin = 0;
    }
  }

  public triggerDodge(dir: -1 | 1): void {
    if (!this.isPunching && !this.isDodgingState) {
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
      this.beginTransition(guarding ? 0.48 : 0.52);
      if (guarding) this._mode = "idle";
    }
  }

  public update(deltaTime: number): void {
    this.time += deltaTime;

    // 1. Turbine spin (continuous hydraulic cooling along local spindle Y axis, wrapped 0..2PI)
    this.turbineRotation = (this.turbineRotation + deltaTime * 12.0) % (Math.PI * 2);
    this.rig.rotateBoneAdditive(this.rig.bones.turbine, 0, this.turbineRotation, 0);

    // 2. Active action progress (Attack & Dodge)
    if (this.isPunching) {
      this.punchProgress += deltaTime * 0.40;
      if (this.punchProgress >= 1) {
        this.beginTransition(this.isGuarding ? 0.50 : 0.25);
        this.punchProgress = 0;
        this.isPunching = false;
        this.rig.clenchBothFists(0);
      }
    }

    if (this.isDodgingState) {
      this.dodgeProgress += deltaTime / DODGE_DURATION;
      if (this.dodgeProgress >= 1) {
        this.beginTransition(0.22);
        this.dodgeProgress = 0;
        this.isDodgingState = false;
      }
    }

    // 3. Evaluate base pose based on priority: Attack > Dodge > Armored Forearm Block > Locomotion
    if (this.isPunching) {
      evaluateIdle(this.rig, this.time);
      this.punchImpactTriggered = evaluatePunch(
        this.rig,
        this.punchProgress,
        this.punchImpactTriggered,
        this.onPunchImpact,
        this.onFootstepImpact
      );
    } else if (this.isDodgingState) {
      this.dodgeStompFired = evaluateDodge(
        this.rig,
        this.dodgeProgress,
        this.dodgeDir,
        this.dodgeStompFired,
        this.onFootstepImpact
      );
    } else if (this.isGuarding) {
      evaluateGuard(this.rig);
    } else {
      this.rig.clenchBothFists(0);
      switch (this._mode) {
        case "walk": {
          this.walkTime += deltaTime;
          this.walkRampTime = Math.min(0.90, this.walkRampTime + deltaTime);
          const rampP = this.walkRampTime / 0.90;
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
        case "idle":
        default:
          evaluateIdle(this.rig, this.time);
          break;
      }
    }

    // 4. Smooth pose cross-fade across mode changes (walk <-> idle <-> turn <-> guard <-> punch)
    if (this.transitionTime < this.transitionDuration) {
      this.transitionTime = Math.min(this.transitionDuration, this.transitionTime + deltaTime);
      const p = this.transitionTime / this.transitionDuration;
      const smoothAlpha = p * p * (3 - 2 * p);
      this.rig.blendFromSnapshot(smoothAlpha);
    }
  }
}
