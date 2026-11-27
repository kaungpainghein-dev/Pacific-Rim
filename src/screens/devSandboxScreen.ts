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

import type { GroundElevationResolver } from "../characters/common/types";
import { CharacterManager, type CharacterId } from "../characters/characterManager";
import { createFpsDetector, type IGameScreen, type ScreenId } from "./types";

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
  private readonly characterManager: CharacterManager;
  private cameraTrauma: number = 0;
  private readonly baseCameraTarget: Vector3 = new Vector3(0, 44, 0);
  private readonly updateFps: (deltaTime: number) => void;

  // Sandbox animation test & WASD control state
  private manualLoopMode: "none" | "walk" | "run" | "turn" | "sidewalk" = "none";
  private devTurnDir: number = 1;
  private devSideWalkDir: -1 | 1 = 1;
  private guardToggled: boolean = false;
  private wasdStrafeMode: boolean = false;

  constructor(engine: Engine, canvas: HTMLCanvasElement) {
    this.engine = engine;
    this.canvas = canvas;
    this.updateFps = createFpsDetector(this.engine);
    this.scene = new Scene(this.engine);
    this.scene.skipPointerMovePicking = true;
    this.scene.doNotHandleCursors = true;
    this.characterManager = new CharacterManager(this.scene);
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
    const player = this.characterManager.player;
    if (player) {
      const camRight = this.getCameraRight();
      const camForward = new Vector3(-camRight.z, 0, camRight.x);

      const hasWasdInput = this.characterManager.handleMovement(deltaTime, camForward, camRight, {
        lockFacingYaw: this.wasdStrafeMode ? player.rotation.y : undefined,
        getElevation: SANDBOX_FLAT_GROUND,
        deferIdleWhenEmpty: true,
      });

      if (hasWasdInput) {
        if (this.manualLoopMode !== "none") {
          this.manualLoopMode = "none";
          this.syncModeButtons("idle");
        }
      } else if (this.manualLoopMode !== "none" && !player.isGuarding && !player.isAttacking) {
        if (this.manualLoopMode === "walk") {
          player.animator.setStrafeDirection?.(0);
          if (player.mode !== "walk") player.setMode?.("walk");
        } else if (this.manualLoopMode === "run") {
          player.animator.setStrafeDirection?.(0);
          if (player.mode !== "run") player.setMode?.("run");
        } else if (this.manualLoopMode === "sidewalk") {
          const yaw = player.rotation.y;
          const rightX = -Math.cos(yaw) * this.devSideWalkDir;
          const rightZ = Math.sin(yaw) * this.devSideWalkDir;
          player.move(new Vector3(rightX, 0, rightZ), deltaTime, yaw, SANDBOX_FLAT_GROUND);
        } else if (this.manualLoopMode === "turn") {
          player.animator.setStrafeDirection?.(0);
          player.animator.setTurnDirection?.(this.devTurnDir);
          if (player.mode !== "turn") player.setMode?.("turn");
        }
      }

      this.characterManager.update(deltaTime);
      this.baseCameraTarget.set(player.position.x, player.position.y + 44, player.position.z);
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

  private initCamera(): void {
    this.camera = new ArcRotateCamera("camera", -Math.PI / 2, Math.PI / 2.3, 130, new Vector3(0, 44, 0), this.scene);
    this.camera.attachControl(this.canvas, true);
    this.camera.inputs.removeByType("ArcRotateCameraKeyboardMoveInput");
    this.camera.wheelPrecision = 15;
    this.camera.minZ = 0.5;
    this.camera.maxZ = 3000;
  }

  private initLighting(): void {
    this.scene.createDefaultEnvironment({ createSkybox: false, createGround: false });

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

    const glow = new GlowLayer("plasmaGlow", this.scene, {
      mainTextureFixedSize: 128,
      blurKernelSize: 12,
    });
    glow.intensity = 1.45;
    glow.setExcludedByDefault(true);
    this.characterManager.setGlowLayer(glow);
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

  private async loadCharacter(charId: CharacterId): Promise<void> {
    if (this.characterManager.isLoading) return;

    const badge = document.getElementById("status-badge");
    const stats = document.getElementById("model-stats");

    this.manualLoopMode = "none";
    this.guardToggled = false;
    this.syncCharacterUi(charId);
    this.syncModeButtons("idle");

    const label = charId === "obsidian" ? "Obsidian Fury" : "Gipsy Danger";
    if (badge) {
      badge.textContent = `Loading ${label}...`;
      badge.style.background = "rgba(56, 189, 248, 0.15)";
      badge.style.color = "#38bdf8";
    }

    try {
      const player = await this.characterManager.loadCharacter(
        charId,
        {
          onFootstep: () => {
            this.cameraTrauma = Math.min(1.5, this.cameraTrauma + 0.68);
          },
          onMeleeImpact: (_pos, strength) => {
            const impulse = strength > 2.6 ? 1.35 : strength > 2.0 ? 1.1 : 0.85;
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + impulse);
          },
          onRangedFire: () => {
            const impulse = charId === "obsidian" ? 1.05 : 1.35;
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + impulse);
          },
        },
        (pct) => {
          if (badge) badge.textContent = `Downloading ${pct}%`;
        }
      );

      if ("onMissileHitCheck" in player) {
        (player as { onMissileHitCheck?: (prev: Vector3, curr: Vector3, outHit: Vector3) => boolean }).onMissileHitCheck = (
          prev,
          curr,
          outHit
        ) => {
          if (curr.y <= 0.5) {
            const denom = prev.y - curr.y;
            const t = Math.abs(denom) > 1e-4 ? Math.max(0, Math.min(1, (prev.y - 0.5) / denom)) : 1;
            Vector3.LerpToRef(prev, curr, t, outHit);
            return true;
          }
          return false;
        };
      }

      this.syncCharacterUi();
      this.baseCameraTarget.set(0, 44, 0);
      this.camera.target.copyFrom(this.baseCameraTarget);
      this.camera.radius = 130;

      if (badge) {
        badge.textContent = "ONLINE // READY";
        badge.style.background = "rgba(34, 197, 94, 0.2)";
        badge.style.color = "#4ade80";
      }
      if (stats) {
        const def = this.characterManager.activeDefinition;
        stats.innerHTML = `
          Height: <b>${def.heightM}m</b> | Width: <b>${def.widthM}m</b><br/>
          Meshes: <b>${player.meshes.length}</b> | Bones: <b>${player.skeleton.bones.length}</b><br/>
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
    }
  }

  private setAnimationTestMode(mode: "idle" | "walk" | "run" | "turn" | "sidewalk"): void {
    const player = this.characterManager.player;
    if (!player) return;
    this.guardToggled = false;
    player.setGuard?.(false);

    if (mode === "turn") {
      if (this.manualLoopMode === "turn") this.devTurnDir = -this.devTurnDir;
      this.manualLoopMode = "turn";
      player.animator.setStrafeDirection?.(0);
      player.animator.setTurnDirection?.(this.devTurnDir);
      player.setMode?.("turn");
    } else if (mode === "sidewalk") {
      if (this.manualLoopMode === "sidewalk") this.devSideWalkDir = this.devSideWalkDir === 1 ? -1 : 1;
      this.manualLoopMode = "sidewalk";
      player.animator.setStrafeDirection?.(this.devSideWalkDir);
      player.setMode?.("walk");
    } else if (mode === "run") {
      this.manualLoopMode = "run";
      player.animator.setStrafeDirection?.(0);
      player.setMode?.("run");
    } else if (mode === "walk") {
      this.manualLoopMode = "walk";
      player.animator.setStrafeDirection?.(0);
      player.setMode?.("walk");
    } else {
      this.manualLoopMode = "none";
      player.animator.setStrafeDirection?.(0);
      player.setMode?.("idle");
    }

    this.syncModeButtons(mode);
  }

  private syncCharacterUi(charId: CharacterId = this.characterManager.activeId): void {
    const def = this.characterManager.activeDefinition;
    document.getElementById("btn-char-gipsy")?.classList.toggle("active", charId === "gipsy");
    document.getElementById("btn-char-obsidian")?.classList.toggle("active", charId === "obsidian");

    const title = document.getElementById("jaeger-title");
    if (title) {
      title.innerHTML = `<span>${def.badgeIcon}</span> ${def.displayName} // ${def.subtitle}`;
    }

    const btnPunch = document.getElementById("btn-punch");
    if (btnPunch) btnPunch.textContent = def.controls.attackLabel;

    const btnRangedArm = document.getElementById("btn-ranged-arm");
    if (btnRangedArm) {
      const arm = def.controls.getArmStatus(this.characterManager.player);
      btnRangedArm.textContent = arm.label;
      btnRangedArm.classList.toggle("active", arm.active);
    }

    const btnRanged = document.getElementById("btn-ranged");
    if (btnRanged) btnRanged.textContent = def.controls.fireLabel;
  }

  private syncModeButtons(active: "idle" | "walk" | "run" | "turn" | "sidewalk"): void {
    const btnIdle = document.getElementById("btn-idle");
    const btnWalk = document.getElementById("btn-walk");
    const btnRun = document.getElementById("btn-run");
    const btnTurn = document.getElementById("btn-turn");
    const btnSideWalk = document.getElementById("btn-sidewalk");
    const btnGuard = document.getElementById("btn-guard");

    btnIdle?.classList.toggle("active", active === "idle" && !this.guardToggled);
    btnWalk?.classList.toggle("active", active === "walk" && !this.guardToggled);
    btnRun?.classList.toggle("active", active === "run" && !this.guardToggled);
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
    document.querySelectorAll<HTMLElement>(".dev-only").forEach((el) => {
      el.style.display = visible ? "" : "none";
    });
  }

  private initInputs(): void {
    const btnGipsy = document.getElementById("btn-char-gipsy");
    const btnObsidian = document.getElementById("btn-char-obsidian");
    const btnIdle = document.getElementById("btn-idle");
    const btnWalk = document.getElementById("btn-walk");
    const btnRun = document.getElementById("btn-run");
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
    if (btnRun) btnRun.onclick = () => this.setAnimationTestMode("run");
    if (btnTurn) btnTurn.onclick = () => this.setAnimationTestMode("turn");
    if (btnSideWalk) btnSideWalk.onclick = () => this.setAnimationTestMode("sidewalk");

    if (btnGuard) {
      btnGuard.onclick = () => {
        this.guardToggled = !this.guardToggled;
        this.characterManager.triggerAction(this.guardToggled ? "guardStart" : "guardEnd");
        this.syncModeButtons(this.manualLoopMode === "none" ? "idle" : this.manualLoopMode);
      };
    }

    if (btnPunch) btnPunch.onclick = () => this.characterManager.triggerAction("attack");
    if (btnRangedArm) btnRangedArm.onclick = () => this.characterManager.triggerAction("armSpecial");
    if (btnRanged) btnRanged.onclick = () => this.characterManager.triggerAction("fireRanged");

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

    this.characterManager.attachInput({
      getCameraRight: () => this.getCameraRight(),
      onStateChange: () => this.syncCharacterUi(),
      onGuardChange: (guarding) => {
        this.guardToggled = guarding;
        btnGuard?.classList.toggle("active", guarding);
      },
      onExtraKeyDown: (ev) => {
        if (ev.key === "1") this.setAnimationTestMode("idle");
        if (ev.key === "2") this.setAnimationTestMode("walk");
        if (ev.key === "3") this.setAnimationTestMode("turn");
        if (ev.key === "4") this.setAnimationTestMode("sidewalk");
        if (ev.key === "5") this.setAnimationTestMode("run");
      },
    });
  }

  public dispose(): void {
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
      "btn-run",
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
    this.characterManager.dispose();
    this.scene.dispose();
  }
}
