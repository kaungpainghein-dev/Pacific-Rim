import { Scene } from "@babylonjs/core/scene";
import type { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3, Color3, Color4 } from "@babylonjs/core/Maths/math";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Inspector } from "@babylonjs/inspector";

import type { GroundElevationResolver, ICharacter } from "../characters/common/types";
import { GipsyDanger } from "../characters/jaegers/gipsyDanger/model";
import { ObsidianFury } from "../characters/jaegers/obsidianFury/model";
import {
  OBSIDIAN_ESTIMATED_WIDTH_M,
  OBSIDIAN_TARGET_HEIGHT_M,
} from "../characters/jaegers/obsidianFury/modelMetaData";
import { createFpsDetector, type IGameScreen, type ScreenId } from "./types";

export type SandboxCharacterId = "gipsy" | "obsidian";

const SANDBOX_FLAT_GROUND: GroundElevationResolver = () => ({
  y: 0,
  stairFactor: 0,
  isBlocked: false,
});

export class DevSandboxScreen implements IGameScreen {
  public readonly id: ScreenId = "dev";
  public readonly scene: Scene;

  private engine: Engine;
  private canvas: HTMLCanvasElement;
  private camera!: ArcRotateCamera;
  private player: ICharacter | null = null;
  private activeCharId: SandboxCharacterId = "gipsy";
  private isLoadingModel: boolean = false;
  private cameraTrauma: number = 0;
  private readonly baseCameraTarget: Vector3 = new Vector3(0, 44, 0);
  private readonly updateFps: (deltaTime: number) => void;

  // Sandbox animation test & WASD control state
  private manualLoopMode: "none" | "walk" | "turn" | "sidewalk" = "none";
  private devTurnDir: number = 1;
  private devSideWalkDir: -1 | 1 = 1;
  private guardToggled: boolean = false;
  private wasdStrafeMode: boolean = false;
  private wasdWasActive: boolean = false;

  private keysDown: Set<string> = new Set();
  private keydownHandler?: (ev: KeyboardEvent) => void;
  private keyupHandler?: (ev: KeyboardEvent) => void;
  private blurHandler?: () => void;

  constructor(engine: Engine, canvas: HTMLCanvasElement) {
    this.engine = engine;
    this.canvas = canvas;
    this.updateFps = createFpsDetector(this.engine);
    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.05, 0.07, 0.12, 1.0);
  }

  public async init(): Promise<void> {
    this.setDevUiVisible(true);
    this.initCamera();
    this.initLighting();
    this.initEnvironment();
    this.initInputs();
    await this.loadCharacter("gipsy");
  }

  public update(deltaTime: number): void {
    this.updateFps(deltaTime);
    if (this.player) {
      this.updateWasdLocomotion(deltaTime);
      this.player.update(deltaTime);
      this.baseCameraTarget.set(
        this.player.position.x,
        this.player.position.y + 44,
        this.player.position.z
      );
    }

    if (this.cameraTrauma > 0.005) {
      const shake = this.cameraTrauma * this.cameraTrauma;
      this.camera.target.copyFromFloats(
        this.baseCameraTarget.x + (Math.random() - 0.5) * shake * 1.8,
        this.baseCameraTarget.y + (Math.random() - 0.5) * shake * 2.2,
        this.baseCameraTarget.z + (Math.random() - 0.5) * shake * 1.8
      );
      this.cameraTrauma = Math.max(0, this.cameraTrauma - deltaTime * 3.5);
    } else {
      this.camera.target.copyFrom(this.baseCameraTarget);
    }
  }

  private getCameraRight(): Vector3 {
    const camForward = this.camera.target.subtract(this.camera.position);
    camForward.y = 0;
    if (camForward.lengthSquared() < 0.0001) {
      camForward.set(0, 0, 1);
    } else {
      camForward.normalize();
    }
    return new Vector3(camForward.z, 0, -camForward.x);
  }

  private updateWasdLocomotion(deltaTime: number): void {
    if (!this.player) return;

    const camRight = this.getCameraRight();
    const camForward = new Vector3(-camRight.z, 0, camRight.x);

    const moveDir = new Vector3(0, 0, 0);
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

    const hasWasdInput = moveDir.lengthSquared() >= 0.001;
    if (hasWasdInput) {
      if (this.manualLoopMode !== "none") {
        this.manualLoopMode = "none";
        this.syncModeButtons("idle");
      }
      this.wasdWasActive = true;
      const lockFacingYaw = this.wasdStrafeMode ? this.player.rotation.y : undefined;
      this.player.move(moveDir, deltaTime, lockFacingYaw, SANDBOX_FLAT_GROUND);
      return;
    }

    if (this.wasdWasActive) {
      this.wasdWasActive = false;
      this.player.move(Vector3.Zero(), deltaTime, undefined, SANDBOX_FLAT_GROUND);
      return;
    }

    // Drive looped animation tests when idle from WASD
    if (this.manualLoopMode === "walk" && !this.player.isGuarding && !this.player.isAttacking) {
      this.player.animator.setStrafeDirection?.(0);
      if (this.player.mode !== "walk") this.player.setMode?.("walk");
    } else if (this.manualLoopMode === "sidewalk" && !this.player.isGuarding && !this.player.isAttacking) {
      // Drive real lateral move() during SideWalk button preview so Phase 2 pelvis shift matches Gipsy
      const yaw = this.player.rotation.y;
      const rightX = -Math.cos(yaw) * this.devSideWalkDir;
      const rightZ = Math.sin(yaw) * this.devSideWalkDir;
      this.player.move(new Vector3(rightX, 0, rightZ), deltaTime, yaw, SANDBOX_FLAT_GROUND);
    } else if (this.manualLoopMode === "turn" && !this.player.isGuarding && !this.player.isAttacking) {
      this.player.animator.setStrafeDirection?.(0);
      this.player.animator.setTurnDirection?.(this.devTurnDir);
      if (this.player.mode !== "turn") this.player.setMode?.("turn");
    }
  }

  private initCamera(): void {
    // 360-degree orbital inspection camera framed on Jaeger center (~44m)
    this.camera = new ArcRotateCamera("camera", -Math.PI / 2, Math.PI / 2.3, 130, new Vector3(0, 44, 0), this.scene);
    this.camera.attachControl(this.canvas, true);
    this.camera.inputs.removeByType("ArcRotateCameraKeyboardMoveInput");
    this.camera.wheelPrecision = 15;
    this.camera.minZ = 0.5;
    this.camera.maxZ = 3000;
  }

  private initLighting(): void {
    this.scene.createDefaultEnvironment({
      createSkybox: false,
      createGround: false,
    });

    const ambientLight = new HemisphericLight("ambient", new Vector3(0, 1, 0), this.scene);
    ambientLight.intensity = 0.9;
    ambientLight.diffuse = new Color3(0.7, 0.82, 0.95);
    ambientLight.groundColor = new Color3(0.12, 0.15, 0.2);

    const frontLight = new DirectionalLight("frontKey", new Vector3(0, -0.3, 1).normalize(), this.scene);
    frontLight.position = new Vector3(0, 50, -100);
    frontLight.intensity = 2.5;
    frontLight.diffuse = new Color3(1.0, 1.0, 1.0);

    const sunLight = new DirectionalLight("sun", new Vector3(-1, -2, -1.2).normalize(), this.scene);
    sunLight.position = new Vector3(80, 160, 80);
    sunLight.intensity = 2.0;

    const rimLight = new DirectionalLight("rim", new Vector3(1, -0.5, 1.5).normalize(), this.scene);
    rimLight.position = new Vector3(-80, 60, -80);
    rimLight.intensity = 1.5;
    rimLight.diffuse = new Color3(0.3, 0.6, 1.0);

    // Optical HDR bloom for Plasma Cannon & Obsidian Fire-Saw / Shoulder Missiles
    const glow = new GlowLayer("plasmaGlow", this.scene, {
      mainTextureFixedSize: 256,
      blurKernelSize: 20,
    });
    glow.intensity = 1.45;
  }

  private initEnvironment(): void {
    const ground = MeshBuilder.CreateGround("ground", { width: 400, height: 400, subdivisions: 2 }, this.scene);
    const groundMat = new StandardMaterial("groundMat", this.scene);
    groundMat.diffuseColor = new Color3(0.12, 0.16, 0.22);
    groundMat.specularColor = new Color3(0.06, 0.06, 0.08);
    groundMat.roughness = 0.85;
    ground.material = groundMat;

    const platform = MeshBuilder.CreateCylinder("siloPlatform", { diameter: 100, height: 0.4, tessellation: 64 }, this.scene);
    platform.position.y = 0.2;
    const platformMat = new StandardMaterial("platformMat", this.scene);
    platformMat.diffuseColor = new Color3(0.08, 0.12, 0.18);
    platformMat.emissiveColor = new Color3(0.1, 0.35, 0.7);
    platformMat.wireframe = true;
    platform.material = platformMat;
  }

  private async loadCharacter(charId: SandboxCharacterId): Promise<void> {
    if (this.isLoadingModel) return;
    this.isLoadingModel = true;

    const badge = document.getElementById("status-badge");
    const stats = document.getElementById("model-stats");

    if (this.player) {
      this.player.dispose?.();
      this.player = null;
    }

    this.activeCharId = charId;
    this.manualLoopMode = "none";
    this.guardToggled = false;
    this.wasdWasActive = false;
    this.syncCharacterUi();
    this.syncModeButtons("idle");

    const label = charId === "obsidian" ? "Obsidian Fury" : "Gipsy Danger";
    if (badge) {
      badge.textContent = `Loading ${label}...`;
      badge.style.background = "rgba(56, 189, 248, 0.15)";
      badge.style.color = "#38bdf8";
    }

    try {
      if (charId === "obsidian") {
        const obsidian = await ObsidianFury.load(this.scene, {
          onProgress: (pct) => {
            if (badge) badge.textContent = `Downloading ${pct}%`;
          },
        });
        obsidian.animator.onFootstepImpact = () => {
          this.cameraTrauma = Math.min(1.0, this.cameraTrauma + 0.28);
        };
        obsidian.animator.onMeleeImpact = (hitIndex) => {
          const impulse = hitIndex === 2 ? 1.35 : 0.85;
          this.cameraTrauma = Math.min(2.2, this.cameraTrauma + impulse);
        };
        obsidian.onShoulderMissileFire = () => {
          this.cameraTrauma = Math.min(2.0, this.cameraTrauma + 1.05);
        };
        this.player = obsidian;
      } else {
        const gipsy = await GipsyDanger.load(this.scene, {
          onProgress: (pct) => {
            if (badge) badge.textContent = `Downloading ${pct}%`;
          },
        });
        gipsy.animator.onFootstepImpact = () => {
          this.cameraTrauma = Math.min(1.5, this.cameraTrauma + 0.68);
        };
        gipsy.animator.onPunchImpact = () => {
          this.cameraTrauma = Math.min(2.0, this.cameraTrauma + 1.1);
        };
        gipsy.onPlasmaBeamFire = () => {
          this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 1.35);
        };
        this.player = gipsy;
      }

      this.baseCameraTarget.set(0, 44, 0);
      this.camera.target.copyFrom(this.baseCameraTarget);
      this.camera.radius = 130;

      if (badge) {
        badge.textContent = "ONLINE // READY";
        badge.style.background = "rgba(34, 197, 94, 0.2)";
        badge.style.color = "#4ade80";
      }
      if (stats && this.player) {
        const h = charId === "obsidian" ? OBSIDIAN_TARGET_HEIGHT_M.toFixed(1) : "88.0";
        const w = charId === "obsidian" ? OBSIDIAN_ESTIMATED_WIDTH_M.toFixed(1) : "45.0";
        stats.innerHTML = `
          Height: <b>${h}m</b> | Width: <b>${w}m</b><br/>
          Meshes: <b>${this.player.meshes.length}</b> | Bones: <b>${this.player.skeleton.bones.length}</b><br/>
          Procedural Animation: <b style="color: #38bdf8;">Active</b>
        `;
      }
    } catch (err: any) {
      console.error("[DevSandbox] Model load error:", err);
      if (badge) {
        badge.textContent = "LOAD ERROR";
        badge.style.background = "rgba(239, 68, 68, 0.2)";
        badge.style.color = "#f87171";
      }
      if (stats) {
        stats.innerHTML = `<span style="color: #f87171; font-weight: bold;">Error: ${err?.message || JSON.stringify(err)}</span>`;
      }
    } finally {
      this.isLoadingModel = false;
    }
  }

  private toggleRangedSystem(): void {
    if (!this.player) return;
    if (this.activeCharId === "obsidian") {
      this.player.toggleMissileMode?.();
    } else {
      this.player.togglePlasmaMode?.();
    }
    this.syncCharacterUi();
  }

  private triggerRangedAction(): void {
    if (!this.player) return;
    if (this.activeCharId === "obsidian") {
      if (this.player.isMissileMode) {
        this.player.triggerRangedAttack?.();
      }
    } else if (this.player.isPlasmaMode) {
      this.player.triggerAttack();
    }
  }

  private setAnimationTestMode(mode: "idle" | "walk" | "turn" | "sidewalk"): void {
    if (!this.player) return;
    this.guardToggled = false;
    this.player.setGuard?.(false);

    if (mode === "turn") {
      if (this.manualLoopMode === "turn") this.devTurnDir = -this.devTurnDir;
      this.manualLoopMode = "turn";
      this.player.animator.setStrafeDirection?.(0);
      this.player.animator.setTurnDirection?.(this.devTurnDir);
      this.player.setMode?.("turn");
    } else if (mode === "sidewalk") {
      if (this.manualLoopMode === "sidewalk") this.devSideWalkDir = this.devSideWalkDir === 1 ? -1 : 1;
      this.manualLoopMode = "sidewalk";
      this.player.animator.setStrafeDirection?.(this.devSideWalkDir);
      this.player.setMode?.("walk");
    } else if (mode === "walk") {
      this.manualLoopMode = "walk";
      this.player.animator.setStrafeDirection?.(0);
      this.player.setMode?.("walk");
    } else {
      this.manualLoopMode = "none";
      this.player.animator.setStrafeDirection?.(0);
      this.player.setMode?.("idle");
    }

    this.syncModeButtons(mode);
  }

  private syncCharacterUi(): void {
    const isObsidian = this.activeCharId === "obsidian";
    document.getElementById("btn-char-gipsy")?.classList.toggle("active", !isObsidian);
    document.getElementById("btn-char-obsidian")?.classList.toggle("active", isObsidian);

    const title = document.getElementById("jaeger-title");
    if (title) {
      title.innerHTML = isObsidian
        ? `<span>🔥</span> Obsidian Fury // Drone Jaeger`
        : `<span>⚡</span> Gipsy Danger // Mark-3`;
    }

    const btnPunch = document.getElementById("btn-punch");
    if (btnPunch) {
      btnPunch.textContent = isObsidian ? "Sword Combo (Space)" : "Punch (Space)";
    }

    const btnRangedArm = document.getElementById("btn-ranged-arm");
    if (btnRangedArm) {
      const armed = isObsidian ? Boolean(this.player?.isMissileMode) : Boolean(this.player?.isPlasmaMode);
      btnRangedArm.textContent = isObsidian
        ? (armed ? "Pods: Open (E)" : "Pods: Closed (E)")
        : (armed ? "Plasma: Armed (E)" : "Plasma: Off (E)");
      btnRangedArm.classList.toggle("active", armed);
    }

    const btnRanged = document.getElementById("btn-ranged");
    if (btnRanged) {
      btnRanged.textContent = isObsidian ? "Fire Missiles (R)" : "Fire Plasma (R)";
    }
  }

  private syncModeButtons(active: "idle" | "walk" | "turn" | "sidewalk"): void {
    const btnIdle = document.getElementById("btn-idle");
    const btnWalk = document.getElementById("btn-walk");
    const btnTurn = document.getElementById("btn-turn");
    const btnSideWalk = document.getElementById("btn-sidewalk");
    const btnGuard = document.getElementById("btn-guard");

    btnIdle?.classList.toggle("active", active === "idle" && !this.guardToggled);
    btnWalk?.classList.toggle("active", active === "walk" && !this.guardToggled);
    btnTurn?.classList.toggle("active", active === "turn" && !this.guardToggled);
    btnSideWalk?.classList.toggle("active", active === "sidewalk" && !this.guardToggled);
    btnGuard?.classList.toggle("active", this.guardToggled);

    if (btnTurn) {
      btnTurn.textContent =
        active === "turn" ? (this.devTurnDir > 0 ? "Turn Right (3)" : "Turn Left (3)") : "Turn (3)";
    }
    if (btnSideWalk) {
      btnSideWalk.textContent =
        active === "sidewalk" ? (this.devSideWalkDir > 0 ? "SideWalk R (4)" : "SideWalk L (4)") : "SideWalk (4)";
    }
  }

  private setDevUiVisible(visible: boolean): void {
    const charBar = document.getElementById("dev-char-bar");
    if (charBar) charBar.style.display = visible ? "flex" : "none";
    document.querySelectorAll<HTMLElement>(".dev-only").forEach((el) => {
      el.style.display = visible ? "" : "none";
    });
  }

  private initInputs(): void {
    const btnGipsy = document.getElementById("btn-char-gipsy");
    const btnObsidian = document.getElementById("btn-char-obsidian");
    const btnIdle = document.getElementById("btn-idle");
    const btnWalk = document.getElementById("btn-walk");
    const btnTurn = document.getElementById("btn-turn");
    const btnSideWalk = document.getElementById("btn-sidewalk");
    const btnGuard = document.getElementById("btn-guard");
    const btnPunch = document.getElementById("btn-punch");
    const btnRangedArm = document.getElementById("btn-ranged-arm");
    const btnRanged = document.getElementById("btn-ranged");
    const btnStrafeLock = document.getElementById("btn-strafe-lock");
    const btnInspector = document.getElementById("btn-inspector");

    if (btnGipsy) btnGipsy.onclick = () => void this.loadCharacter("gipsy");
    if (btnObsidian) btnObsidian.onclick = () => void this.loadCharacter("obsidian");
    if (btnIdle) btnIdle.onclick = () => this.setAnimationTestMode("idle");
    if (btnWalk) btnWalk.onclick = () => this.setAnimationTestMode("walk");
    if (btnTurn) btnTurn.onclick = () => this.setAnimationTestMode("turn");
    if (btnSideWalk) btnSideWalk.onclick = () => this.setAnimationTestMode("sidewalk");

    if (btnGuard) {
      btnGuard.onclick = () => {
        this.guardToggled = !this.guardToggled;
        this.player?.setGuard?.(this.guardToggled);
        this.syncModeButtons(this.manualLoopMode === "none" ? "idle" : this.manualLoopMode);
      };
    }

    if (btnPunch) btnPunch.onclick = () => this.player?.triggerAttack();
    if (btnRangedArm) btnRangedArm.onclick = () => this.toggleRangedSystem();
    if (btnRanged) btnRanged.onclick = () => this.triggerRangedAction();

    if (btnStrafeLock) {
      btnStrafeLock.textContent = this.wasdStrafeMode ? "WASD: Strafe" : "WASD: Free";
      btnStrafeLock.classList.toggle("active", this.wasdStrafeMode);
      btnStrafeLock.onclick = () => {
        this.wasdStrafeMode = !this.wasdStrafeMode;
        btnStrafeLock.textContent = this.wasdStrafeMode ? "WASD: Strafe" : "WASD: Free";
        btnStrafeLock.classList.toggle("active", this.wasdStrafeMode);
      };
    }

    if (btnInspector) {
      btnInspector.style.display = "";
      btnInspector.classList.remove("active");
      btnInspector.onclick = () => {
        if (Inspector.IsVisible) {
          Inspector.Hide();
          btnInspector.classList.remove("active");
        } else {
          Inspector.Show(this.scene, { embedMode: true });
          btnInspector.classList.add("active");
        }
      };
    }

    this.keydownHandler = (ev: KeyboardEvent) => {
      const code = ev.code.toLowerCase();
      const key = ev.key.toLowerCase();
      this.keysDown.add(code);
      this.keysDown.add(key);

      if (ev.key === "1") this.setAnimationTestMode("idle");
      if (ev.key === "2") this.setAnimationTestMode("walk");
      if (ev.key === "3") this.setAnimationTestMode("turn");
      if (ev.key === "4") this.setAnimationTestMode("sidewalk");
      if (ev.code === "Space") {
        ev.preventDefault();
        this.player?.triggerAttack();
      }
      if (!ev.repeat) {
        if (code === "keyr" || key === "r") {
          this.triggerRangedAction();
        }
        if (code === "keye" || key === "e") {
          this.toggleRangedSystem();
        }
        const fHeld = this.keysDown.has("keyf") || this.keysDown.has("f");
        const aHeld = this.keysDown.has("keya") || this.keysDown.has("a");
        const dHeld = this.keysDown.has("keyd") || this.keysDown.has("d");
        if (fHeld && (code === "keya" || key === "a")) {
          this.player?.triggerDodge?.(-1);
        } else if (fHeld && (code === "keyd" || key === "d")) {
          this.player?.triggerDodge?.(1);
        } else if ((code === "keyf" || key === "f") && aHeld !== dHeld) {
          this.player?.triggerDodge?.(aHeld ? -1 : 1);
        }
      }
      if (key === "g") {
        this.guardToggled = true;
        this.player?.setGuard?.(true);
        btnGuard?.classList.add("active");
      }
    };

    this.keyupHandler = (ev: KeyboardEvent) => {
      const code = ev.code.toLowerCase();
      const key = ev.key.toLowerCase();
      this.keysDown.delete(code);
      this.keysDown.delete(key);
      if (key === "g") {
        this.guardToggled = false;
        this.player?.setGuard?.(false);
        btnGuard?.classList.remove("active");
      }
    };

    this.blurHandler = () => {
      this.keysDown.clear();
      this.guardToggled = false;
      this.player?.setGuard?.(false);
      document.getElementById("btn-guard")?.classList.remove("active");
    };

    window.addEventListener("keydown", this.keydownHandler);
    window.addEventListener("keyup", this.keyupHandler);
    window.addEventListener("blur", this.blurHandler);
  }

  public dispose(): void {
    if (this.keydownHandler) window.removeEventListener("keydown", this.keydownHandler);
    if (this.keyupHandler) window.removeEventListener("keyup", this.keyupHandler);
    if (this.blurHandler) window.removeEventListener("blur", this.blurHandler);
    if (Inspector.IsVisible) Inspector.Hide();

    this.setDevUiVisible(false);
    const title = document.getElementById("jaeger-title");
    if (title) title.innerHTML = `<span>⚡</span> Gipsy Danger // Mark-3`;
    const btnPunch = document.getElementById("btn-punch");
    if (btnPunch) btnPunch.textContent = "Punch (Space)";

    const cleanupIds = [
      "btn-char-gipsy",
      "btn-char-obsidian",
      "btn-idle",
      "btn-walk",
      "btn-turn",
      "btn-sidewalk",
      "btn-guard",
      "btn-punch",
      "btn-ranged-arm",
      "btn-ranged",
      "btn-strafe-lock",
      "btn-inspector",
    ];
    for (const id of cleanupIds) {
      const el = document.getElementById(id);
      if (el) el.onclick = null;
    }
    document.getElementById("btn-inspector")?.classList.remove("active");
    this.player?.dispose?.();
    this.player = null;
    this.scene.dispose();
  }
}
