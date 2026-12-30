import type { Scene } from "@babylonjs/core/scene";
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { Vector3 } from "@babylonjs/core/Maths/math";
import type { GroundElevationResolver, ICharacter } from "./common/types";
import { GipsyDanger } from "./jaegers/gipsyDanger/model";
import { ObsidianFury } from "./jaegers/obsidianFury/model";
import {
  OBSIDIAN_ESTIMATED_WIDTH_M,
  OBSIDIAN_TARGET_HEIGHT_M,
} from "./jaegers/obsidianFury/modelMetaData";

export type CharacterId = "gipsy" | "obsidian";

export type CharacterAction = "attack" | "armSpecial" | "fireRanged" | "guardStart" | "guardEnd";

export interface ICharacterEventHooks {
  onFootstep?: (footPos: Vector3) => void;
  onMeleeImpact?: (shockwavePos: Vector3, strength: number) => void;
  onRangedFire?: (muzzlePos?: Vector3, aimDir?: Vector3) => void;
}

export interface ICharacterKeyBinding {
  codes: readonly string[];
  allowRepeat?: boolean;
  run: (character: ICharacter) => void;
}

export interface ICharacterControlSpec {
  attackLabel: string;
  fireLabel: string;
  getArmStatus: (character: ICharacter | null) => { label: string; active: boolean };
  onAttack: (character: ICharacter) => void;
  onArmSpecial: (character: ICharacter) => void;
  onFireRanged: (character: ICharacter) => void;
  keyBindings: readonly ICharacterKeyBinding[];
}

export interface ICharacterDefinition {
  id: CharacterId;
  displayName: string;
  subtitle: string;
  badgeIcon: string;
  heightM: string;
  widthM: string;
  arenaStatus: string;
  load: (scene: Scene, onProgress?: (pct: number) => void) => Promise<ICharacter>;
  attachEvents: (character: ICharacter, hooks: ICharacterEventHooks) => void;
  controls: ICharacterControlSpec;
}

export interface ICharacterInputOptions {
  getCameraRight: () => Vector3;
  onExtraKeyDown?: (ev: KeyboardEvent) => void;
  onGuardChange?: (guarding: boolean) => void;
  onStateChange?: () => void;
  canAct?: () => boolean;
  canFireRanged?: () => boolean;
}

function forwardShockwavePos(character: ICharacter, distance: number = 8): Vector3 {
  const yaw = character.rotation.y;
  return new Vector3(
    character.position.x - Math.sin(yaw) * distance,
    0,
    character.position.z - Math.cos(yaw) * distance
  );
}

const CHARACTER_REGISTRY: Record<CharacterId, ICharacterDefinition> = {
  gipsy: {
    id: "gipsy",
    displayName: "Gipsy Danger",
    subtitle: "Mark-3",
    badgeIcon: "⚡",
    heightM: "88.0",
    widthM: "45.0",
    arenaStatus: "Weapons Armed // Ready for Kaiju",
    load: (scene, onProgress) => GipsyDanger.load(scene, { onProgress }),
    attachEvents: (char, hooks) => {
      const gipsy = char as GipsyDanger;
      gipsy.animator.onFootstepImpact = (foot) => {
        const pos = gipsy.getFootWorldPosition(foot) ?? new Vector3(foot === "left" ? -4 : 4, 0, 0);
        hooks.onFootstep?.(pos);
      };
      gipsy.animator.onPunchImpact = () => {
        hooks.onMeleeImpact?.(forwardShockwavePos(gipsy, 8), 2.5);
      };
      gipsy.onPlasmaBeamFire = (muzzlePos, aimDir) => {
        hooks.onRangedFire?.(muzzlePos, aimDir);
      };
    },
    controls: {
      attackLabel: "Punch (Space)",
      fireLabel: "Fire Plasma (R)",
      getArmStatus: (c) => ({
        label: c?.isPlasmaMode ? "Plasma: Armed (E)" : "Plasma: Off (E)",
        active: Boolean(c?.isPlasmaMode),
      }),
      onAttack: (c) => c.triggerAttack(),
      onArmSpecial: (c) => { c.togglePlasmaMode?.(); },
      onFireRanged: (c) => {
        if (c.isPlasmaMode) c.triggerAttack();
      },
      keyBindings: [
        { codes: ["space"], allowRepeat: true, run: (c) => c.triggerAttack() },
        { codes: ["keye"], run: (c) => { c.togglePlasmaMode?.(); } },
        { codes: ["keyr"], run: (c) => { if (c.isPlasmaMode) c.triggerAttack(); } },
      ],
    },
  },

  obsidian: {
    id: "obsidian",
    displayName: "Obsidian Fury",
    subtitle: "Drone Jaeger",
    badgeIcon: "🔥",
    heightM: OBSIDIAN_TARGET_HEIGHT_M.toFixed(1),
    widthM: OBSIDIAN_ESTIMATED_WIDTH_M.toFixed(1),
    arenaStatus: "Dual Fire-Saws & Missiles Armed",
    load: (scene, onProgress) => ObsidianFury.load(scene, { onProgress }),
    attachEvents: (char, hooks) => {
      const obsidian = char as ObsidianFury;
      obsidian.animator.onFootstepImpact = (foot) => {
        const pos = obsidian.getFootWorldPosition(foot) ?? new Vector3(foot === "left" ? -4 : 4, 0, 0);
        hooks.onFootstep?.(pos);
      };
      obsidian.animator.onMeleeImpact = (hitIndex) => {
        hooks.onMeleeImpact?.(forwardShockwavePos(obsidian, 10), hitIndex === 2 ? 2.8 : 1.8);
      };
      obsidian.onShoulderMissileFire = () => {
        hooks.onRangedFire?.();
      };
    },
    controls: {
      attackLabel: "Sword Combo (Space)",
      fireLabel: "Fire Missiles (R)",
      getArmStatus: (c) => ({
        label: c?.isMissileMode ? "Pods: Open (E)" : "Pods: Closed (E)",
        active: Boolean(c?.isMissileMode),
      }),
      onAttack: (c) => c.triggerAttack(),
      onArmSpecial: (c) => { c.toggleMissileMode?.(); },
      onFireRanged: (c) => {
        if (c.isMissileMode) c.triggerRangedAttack?.();
      },
      keyBindings: [
        { codes: ["space"], allowRepeat: true, run: (c) => c.triggerAttack() },
        { codes: ["keye"], run: (c) => { c.toggleMissileMode?.(); } },
        { codes: ["keyr"], run: (c) => { if (c.isMissileMode) c.triggerRangedAttack?.(); } },
      ],
    },
  },
};

/**
 * Manages the active player character model, per-character control mappings,
 * camera-relative WASD/dodge dispatch, and normalized combat event hooks.
 */
export class CharacterManager {
  public readonly scene: Scene;
  public activeId: CharacterId = "gipsy";
  public player: ICharacter | null = null;
  public isLoading: boolean = false;

  private keysDown = new Set<string>();
  private hadMoveInput = false;
  private virtualMoveRight = 0;
  private virtualMoveForward = 0;
  private glowLayer: GlowLayer | null = null;
  private readonly tmpMoveDir = new Vector3();
  private inputOptions?: ICharacterInputOptions;
  private keydownHandler?: (ev: KeyboardEvent) => void;
  private keyupHandler?: (ev: KeyboardEvent) => void;
  private blurHandler?: () => void;
  private mobileAbort?: AbortController;
  private lastUiArmed: boolean | null = null;
  private lastUiRun: boolean | null = null;
  private lastUiGuard: boolean | null = null;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public get activeDefinition(): ICharacterDefinition {
    return CHARACTER_REGISTRY[this.activeId];
  }

  public async loadCharacter(
    id: CharacterId,
    hooks: ICharacterEventHooks = {},
    onProgress?: (pct: number) => void
  ): Promise<ICharacter> {
    this.isLoading = true;
    try {
      if (this.player) {
        this.player.dispose?.();
        this.player = null;
      }
      this.activeId = id;
      const loaded = await this.spawnNpc(id, hooks, onProgress);
      this.player = loaded;
      this.hadMoveInput = false;
      this.inputOptions?.onStateChange?.();
      this.syncInputUi();
      return loaded;
    } finally {
      this.isLoading = false;
    }
  }

  public setGlowLayer(glow: GlowLayer | null): void {
    this.glowLayer = glow;
    if (this.player) this.registerGlowMeshes(this.player);
  }

  private registerGlowMeshes(character: ICharacter): void {
    if (!this.glowLayer || !character.getGlowMeshes) return;
    for (const mesh of character.getGlowMeshes()) {
      this.glowLayer.addIncludedOnlyMesh(mesh);
    }
  }

  /**
   * Loads any registered character via the central registry without replacing the active player.
   */
  public async spawnNpc(
    id: CharacterId,
    hooks: ICharacterEventHooks = {},
    onProgress?: (pct: number) => void
  ): Promise<ICharacter> {
    const def = CHARACTER_REGISTRY[id];
    const loaded = await def.load(this.scene, onProgress);
    await loaded.waitForReady?.();
    def.attachEvents(loaded, hooks);
    this.registerGlowMeshes(loaded);
    return loaded;
  }

  public attachInput(options: ICharacterInputOptions): void {
    this.detachInput();
    this.inputOptions = options;

    this.keydownHandler = (ev: KeyboardEvent) => {
      const code = ev.code.toLowerCase();
      const key = ev.key.toLowerCase();
      this.keysDown.add(code);
      this.keysDown.add(key);

      if (code === "space" || key === " ") {
        ev.preventDefault();
      }

      if (this.player && (this.inputOptions?.canAct?.() ?? true)) {
        const { keyBindings } = this.activeDefinition.controls;
        for (const binding of keyBindings) {
          if ((binding.codes.includes(code) || binding.codes.includes(key)) && (binding.allowRepeat || !ev.repeat)) {
            const isRangedTrigger =
              binding.codes.includes("keyr") || (binding.codes.includes("space") && Boolean(this.player.isPlasmaMode));
            if (isRangedTrigger && !(this.inputOptions?.canFireRanged?.() ?? true)) continue;
            binding.run(this.player);
            this.inputOptions?.onStateChange?.();
            this.syncInputUi();
          }
        }

        if (!ev.repeat) {
          const fHeld = this.keysDown.has("keyf") || this.keysDown.has("f");
          const aHeld = this.keysDown.has("keya") || this.keysDown.has("a") || this.keysDown.has("arrowleft");
          const dHeld = this.keysDown.has("keyd") || this.keysDown.has("d") || this.keysDown.has("arrowright");

          if (fHeld && (code === "keya" || key === "a" || code === "arrowleft")) {
            this.triggerCameraDodge(-1);
          } else if (fHeld && (code === "keyd" || key === "d" || code === "arrowright")) {
            this.triggerCameraDodge(1);
          } else if ((code === "keyf" || key === "f") && aHeld !== dHeld) {
            this.triggerCameraDodge(aHeld ? -1 : 1);
          }
        }

        if (key === "g") {
          this.player.setGuard?.(true);
          this.inputOptions?.onGuardChange?.(true);
          this.syncInputUi();
        }
      }

      this.inputOptions?.onExtraKeyDown?.(ev);
    };

    this.keyupHandler = (ev: KeyboardEvent) => {
      const code = ev.code.toLowerCase();
      const key = ev.key.toLowerCase();
      this.keysDown.delete(code);
      this.keysDown.delete(key);

      if (key === "g" && this.player) {
        this.player.setGuard?.(false);
        this.inputOptions?.onGuardChange?.(false);
        this.syncInputUi();
      }
    };

    this.blurHandler = () => {
      this.keysDown.clear();
      this.virtualMoveRight = 0;
      this.virtualMoveForward = 0;
      if (this.player) {
        this.player.setGuard?.(false);
      }
      this.inputOptions?.onGuardChange?.(false);
      this.syncInputUi();
    };

    window.addEventListener("keydown", this.keydownHandler);
    window.addEventListener("keyup", this.keyupHandler);
    window.addEventListener("blur", this.blurHandler);
    this.attachMobileControls();
    this.syncInputUi();
  }

  public triggerAction(action: CharacterAction): void {
    if (!this.player || !(this.inputOptions?.canAct?.() ?? true)) return;
    const { controls } = this.activeDefinition;
    switch (action) {
      case "attack":
        if (this.player.isPlasmaMode && !(this.inputOptions?.canFireRanged?.() ?? true)) return;
        controls.onAttack(this.player);
        break;
      case "armSpecial":
        controls.onArmSpecial(this.player);
        this.inputOptions?.onStateChange?.();
        break;
      case "fireRanged":
        if (!(this.inputOptions?.canFireRanged?.() ?? true)) return;
        controls.onFireRanged(this.player);
        break;
      case "guardStart":
        this.player.setGuard?.(true);
        this.inputOptions?.onGuardChange?.(true);
        break;
      case "guardEnd":
        this.player.setGuard?.(false);
        this.inputOptions?.onGuardChange?.(false);
        break;
    }
    this.syncInputUi();
  }

  public setVirtualMove(right: number, forward: number): void {
    this.virtualMoveRight = right;
    this.virtualMoveForward = forward;
  }

  public triggerDodge(screenDir: -1 | 1): void {
    if (!(this.inputOptions?.canAct?.() ?? true)) return;
    this.triggerCameraDodge(screenDir);
  }

  public syncInputUi(): void {
    const player = this.player;
    const armed = this.activeDefinition.controls.getArmStatus(player).active;
    const running = Boolean(player?.isRunMode);
    const guarding = Boolean(player?.isGuarding);

    if (armed !== this.lastUiArmed) {
      this.lastUiArmed = armed;
      document.getElementById("btn-mob-arm")?.classList.toggle("active", armed);
      const btnFire = document.getElementById("btn-mob-fire");
      if (btnFire) {
        btnFire.classList.toggle("armed", armed);
        btnFire.classList.toggle("dimmed", !armed);
      }
    }
    if (running !== this.lastUiRun) {
      this.lastUiRun = running;
      document.getElementById("btn-mob-run")?.classList.toggle("active", running);
    }
    if (guarding !== this.lastUiGuard) {
      this.lastUiGuard = guarding;
      document.getElementById("btn-mob-defense")?.classList.toggle("active", guarding);
    }
  }

  private attachMobileControls(): void {
    const ac = new AbortController();
    this.mobileAbort = ac;
    const opts = { signal: ac.signal };

    const bindButton = (id: string, onPress: () => void) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(
        "pointerdown",
        (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          onPress();
        },
        opts
      );
    };

    bindButton("btn-mob-attack", () => this.triggerAction("attack"));
    bindButton("btn-mob-fire", () => this.triggerAction("fireRanged"));
    bindButton("btn-mob-arm", () => this.triggerAction("armSpecial"));
    bindButton("btn-mob-defense", () => {
      if (!this.player) return;
      this.triggerAction(this.player.isGuarding ? "guardEnd" : "guardStart");
    });
    bindButton("btn-mob-run", () => {
      if (!this.player || !(this.inputOptions?.canAct?.() ?? true)) return;
      this.player.toggleRunMode?.();
      this.inputOptions?.onStateChange?.();
      this.syncInputUi();
    });
    bindButton("btn-mob-dodge-l", () => this.triggerDodge(-1));
    bindButton("btn-mob-dodge-r", () => this.triggerDodge(1));

    const stickBase = document.getElementById("touch-stick-base");
    const stickKnob = document.getElementById("touch-stick-knob");
    if (stickBase && stickKnob) {
      let activePointerId: number | null = null;
      const maxRadius = 32;

      const updateStick = (clientX: number, clientY: number) => {
        const rect = stickBase.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        let dx = clientX - cx;
        let dy = clientY - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > maxRadius) {
          const scale = maxRadius / dist;
          dx *= scale;
          dy *= scale;
        }
        stickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
        const normX = dx / maxRadius;
        const normY = -dy / maxRadius; // Screen up -> camera forward
        if (Math.hypot(normX, normY) < 0.15) {
          this.setVirtualMove(0, 0);
        } else {
          this.setVirtualMove(normX, normY);
        }
      };

      const resetStick = () => {
        activePointerId = null;
        this.setVirtualMove(0, 0);
        stickKnob.style.transform = "translate3d(0px, 0px, 0)";
      };

      stickBase.addEventListener(
        "pointerdown",
        (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (activePointerId !== null) return;
          activePointerId = ev.pointerId;
          stickBase.setPointerCapture(ev.pointerId);
          updateStick(ev.clientX, ev.clientY);
        },
        opts
      );
      stickBase.addEventListener(
        "pointermove",
        (ev) => {
          if (ev.pointerId !== activePointerId) return;
          ev.preventDefault();
          ev.stopPropagation();
          updateStick(ev.clientX, ev.clientY);
        },
        opts
      );
      const onEnd = (ev: PointerEvent) => {
        if (ev.pointerId !== activePointerId) return;
        ev.preventDefault();
        ev.stopPropagation();
        resetStick();
      };
      stickBase.addEventListener("pointerup", onEnd, opts);
      stickBase.addEventListener("pointercancel", onEnd, opts);
      stickBase.addEventListener("lostpointercapture", onEnd, opts);
      ac.signal.addEventListener("abort", resetStick);
    }
  }

  public handleMovement(
    deltaTime: number,
    camForward: Vector3,
    camRight: Vector3,
    options?: {
      lockFacingYaw?: number;
      getElevation?: GroundElevationResolver;
      deferIdleWhenEmpty?: boolean;
    }
  ): boolean {
    if (!this.player) return false;

    const moveDir = this.tmpMoveDir.set(0, 0, 0);
    if (this.keysDown.has("keyw") || this.keysDown.has("w") || this.keysDown.has("arrowup")) {
      moveDir.addInPlace(camForward);
    }
    if (this.keysDown.has("keys") || this.keysDown.has("s") || this.keysDown.has("arrowdown")) {
      moveDir.subtractInPlace(camForward);
    }
    if (this.keysDown.has("keya") || this.keysDown.has("a") || this.keysDown.has("arrowleft")) {
      moveDir.subtractInPlace(camRight);
    }
    if (this.keysDown.has("keyd") || this.keysDown.has("d") || this.keysDown.has("arrowright")) {
      moveDir.addInPlace(camRight);
    }
    if (Math.abs(this.virtualMoveForward) > 0.001 || Math.abs(this.virtualMoveRight) > 0.001) {
      moveDir.x += camForward.x * this.virtualMoveForward + camRight.x * this.virtualMoveRight;
      moveDir.z += camForward.z * this.virtualMoveForward + camRight.z * this.virtualMoveRight;
    }

    const hasInput = moveDir.lengthSquared() >= 0.001;
    if (hasInput) {
      this.hadMoveInput = true;
      this.player.move(moveDir, deltaTime, options?.lockFacingYaw, options?.getElevation);
    } else if (!options?.deferIdleWhenEmpty || this.hadMoveInput) {
      this.hadMoveInput = false;
      this.player.move(Vector3.Zero(), deltaTime, options?.lockFacingYaw, options?.getElevation);
    }

    return hasInput;
  }

  public update(deltaTime: number): void {
    this.player?.update(deltaTime);
  }

  public detachInput(): void {
    if (this.keydownHandler) window.removeEventListener("keydown", this.keydownHandler);
    if (this.keyupHandler) window.removeEventListener("keyup", this.keyupHandler);
    if (this.blurHandler) window.removeEventListener("blur", this.blurHandler);
    this.mobileAbort?.abort();
    this.mobileAbort = undefined;
    this.keydownHandler = undefined;
    this.keyupHandler = undefined;
    this.blurHandler = undefined;
    this.keysDown.clear();
    this.virtualMoveRight = 0;
    this.virtualMoveForward = 0;
  }

  public dispose(): void {
    this.detachInput();
    this.player?.dispose?.();
    this.player = null;
  }

  private triggerCameraDodge(screenDir: -1 | 1): void {
    if (!this.player || !this.inputOptions) return;
    const camRight = this.inputOptions.getCameraRight();
    const yaw = this.player.rotation.y;
    const charRightX = -Math.cos(yaw);
    const charRightZ = Math.sin(yaw);
    const sign: -1 | 1 = camRight.x * charRightX + camRight.z * charRightZ >= 0 ? 1 : -1;
    this.player.triggerDodge?.((screenDir * sign) as -1 | 1);
  }
}
