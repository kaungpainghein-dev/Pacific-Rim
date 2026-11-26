import { Scene } from "@babylonjs/core/scene";
import type { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3, Color3, Color4, Matrix } from "@babylonjs/core/Maths/math";
import { Scalar } from "@babylonjs/core/Maths/math.scalar";
import { Ray } from "@babylonjs/core/Culling/ray";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";

import { CharacterManager, type CharacterId } from "../characters/characterManager";
import { createHarborWorld, HarborWorld } from "../world/harborWorld";
import { createFpsDetector, type IGameScreen, type ScreenId } from "./types";

// Delay (seconds) after shoulder-aim weapon opens before shifting camera to right shoulder
const AIM_CAMERA_DELAY = 0.15;

export class GameArenaScreen implements IGameScreen {
  public readonly id: ScreenId = "game";
  public readonly scene: Scene;

  private engine: Engine;
  private canvas: HTMLCanvasElement;
  private camera!: ArcRotateCamera;
  private readonly characterManager: CharacterManager;
  private world: HarborWorld | null = null;

  // Camera trauma shake & delayed over-the-shoulder aim camera state
  private cameraTrauma: number = 0;
  private readonly baseCameraTarget: Vector3 = new Vector3(0, 42, 0);
  private aimDelayTimer: number = 0;
  private aimCameraBlend: number = 0;
  private aimCameraEngaged: boolean = false;
  private cameraTransitionTimer: number = 0;
  private savedRadiusBeforeAim: number = 140;
  private savedBetaBeforeAim: number = Math.PI / 2.5;
  private preferredRadius: number = 140;
  private cameraOccluded: boolean = false;
  private readonly springRay: Ray = new Ray(Vector3.Zero(), Vector3.Forward(), 200);
  private readonly tmpMuzzlePos: Vector3 = new Vector3();
  private readonly tmpMuzzleDir: Vector3 = new Vector3();
  private readonly tmpMuzzleTarget: Vector3 = new Vector3();
  private readonly updateFps: (deltaTime: number) => void;

  constructor(engine: Engine, canvas: HTMLCanvasElement) {
    this.engine = engine;
    this.canvas = canvas;
    this.updateFps = createFpsDetector(this.engine);
    this.scene = new Scene(this.engine);
    this.characterManager = new CharacterManager(this.scene);

    // Dark Pacific storm night palette
    this.scene.clearColor = new Color4(0.015, 0.03, 0.065, 1.0);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogDensity = 0.0012;
    this.scene.fogColor = new Color3(0.025, 0.05, 0.10);
    this.scene.imageProcessingConfiguration.contrast = 1.18;
    this.scene.imageProcessingConfiguration.exposure = 1.05;
  }

  public async init(): Promise<void> {
    this.initCamera();
    this.initLighting();
    this.world = createHarborWorld(this.scene);

    const charParam = new URLSearchParams(window.location.search).get("char");
    const initialChar: CharacterId = charParam === "obsidian" ? "obsidian" : "gipsy";
    await this.loadPlayer(initialChar);
    this.initInputs();
  }

  public update(deltaTime: number): void {
    this.updateFps(deltaTime);
    if (this.world) {
      this.world.update(deltaTime);
    }

    const player = this.characterManager.player;
    if (player) {
      const camRight = this.getCameraRight();
      const camForward = new Vector3(-camRight.z, 0, camRight.x);

      // Over-the-shoulder aim camera activates only if active character provides precision aim
      const aimState = player.getAimCameraState?.();
      const initDone = Boolean(aimState?.active);
      this.aimDelayTimer = initDone ? this.aimDelayTimer + deltaTime : 0;
      const wantShoulder = initDone && this.aimDelayTimer >= AIM_CAMERA_DELAY;
      this.aimCameraBlend = Scalar.Lerp(this.aimCameraBlend, wantShoulder ? 1 : 0, Math.min(1, deltaTime * 5.0));

      if (wantShoulder && !this.aimCameraEngaged) {
        this.aimCameraEngaged = true;
        this.savedRadiusBeforeAim = this.preferredRadius;
        this.savedBetaBeforeAim = this.camera.beta;
        this.cameraTransitionTimer = 0.40;
        this.camera.lowerBetaLimit = 0.85;
        this.camera.upperBetaLimit = 2.05;
      } else if (!wantShoulder && this.aimCameraEngaged) {
        this.aimCameraEngaged = false;
        this.cameraTransitionTimer = 0.40;
        this.camera.lowerBetaLimit = 0.05;
        this.camera.upperBetaLimit = Math.PI - 0.05;
      }

      if (this.cameraTransitionTimer > 0) {
        this.cameraTransitionTimer = Math.max(0, this.cameraTransitionTimer - deltaTime);
        const step = Math.min(1, deltaTime * 8.0);
        const goalBeta = wantShoulder ? Math.PI / 2 + 0.02 : this.savedBetaBeforeAim;
        const goalRadius = wantShoulder
          ? Math.min(this.savedRadiusBeforeAim, aimState?.radiusLimit ?? 96)
          : this.savedRadiusBeforeAim;
        this.camera.beta = Scalar.Lerp(this.camera.beta, goalBeta, step);
        this.preferredRadius = Scalar.Lerp(this.preferredRadius, goalRadius, step);
        if (!this.cameraOccluded) this.camera.radius = this.preferredRadius;
      } else if (!this.cameraOccluded) {
        this.preferredRadius = this.camera.radius;
      }

      const camFacingYaw = Math.atan2(-camForward.x, -camForward.z);
      const hasMoveInput = this.characterManager.handleMovement(deltaTime, camForward, camRight, {
        lockFacingYaw: this.aimCameraBlend > 0.05 ? camFacingYaw : undefined,
      });

      if (this.aimCameraBlend > 0.05 && (!hasMoveInput || player.isAttacking)) {
        const rootYaw = player.rotation.y;
        const yawDiff = Math.atan2(Math.sin(camFacingYaw - rootYaw), Math.cos(camFacingYaw - rootYaw));
        player.rotation.y += yawDiff * Math.min(1, deltaTime * 10.0);
      }

      const shoulderRight = (aimState?.shoulderOffsetRight ?? 30.0) * this.aimCameraBlend;
      const shoulderUp = 42.0 + ((aimState?.shoulderOffsetUp ?? 78.0) - 42.0) * this.aimCameraBlend;
      this.baseCameraTarget.set(
        player.position.x + camRight.x * shoulderRight,
        player.position.y + shoulderUp,
        player.position.z + camRight.z * shoulderRight
      );

      const aimDir = this.camera.getDirection(Vector3.Forward());
      if (this.aimCameraBlend > 0.05 && aimState && player.setAimAngles) {
        const aimTarget = this.baseCameraTarget.add(aimDir.scale(220));
        const charYaw = player.rotation.y;
        const jointRight = aimState.shoulderJointRight ?? 14;
        const jointUp = aimState.shoulderJointUp ?? 62;
        const dx = aimTarget.x - (player.position.x + -Math.cos(charYaw) * jointRight);
        const dy = aimTarget.y - (player.position.y + jointUp);
        const dz = aimTarget.z - (player.position.z + Math.sin(charYaw) * jointRight);
        const aimPitch = -Math.atan2(dy, Math.max(1, Math.hypot(dx, dz)));
        const targetFlatYaw = Math.atan2(-dx, -dz);
        const yawError = Math.atan2(Math.sin(targetFlatYaw - charYaw), Math.cos(targetFlatYaw - charYaw));
        player.setAimAngles(this.aimCameraBlend, aimPitch, yawError);
      } else {
        player.setAimAngles?.(0, 0, 0);
      }

      this.characterManager.update(deltaTime);

      // Screen-space reticle tracks muzzle aim ray while over-the-shoulder aim is engaged
      const reticle = document.getElementById("plasma-reticle");
      if (reticle) {
        if (this.aimCameraBlend > 0.7 && player.getRangedMuzzleRay?.(this.tmpMuzzlePos, this.tmpMuzzleDir)) {
          this.tmpMuzzleTarget.copyFrom(this.tmpMuzzlePos).addInPlace(this.tmpMuzzleDir.scale(220));
          const viewport = this.camera.viewport.toGlobal(this.canvas.clientWidth, this.canvas.clientHeight);
          const projected = Vector3.Project(
            this.tmpMuzzleTarget,
            Matrix.IdentityReadOnly,
            this.scene.getTransformMatrix(),
            viewport
          );
          if (projected.z >= 0 && projected.z <= 1) {
            reticle.style.left = `${projected.x}px`;
            reticle.style.top = `${projected.y}px`;
            reticle.style.display = "block";
          } else {
            reticle.style.display = "none";
          }
        } else {
          reticle.style.display = "none";
        }
      }

      // Spring-arm check: pull camera in front of any skyscraper blocking the view
      const buildingMeshes = this.world?.getBuildingMeshes();
      if (buildingMeshes && buildingMeshes.length > 0) {
        this.springRay.origin.copyFrom(this.baseCameraTarget);
        this.springRay.direction.copyFrom(aimDir).scaleInPlace(-1);
        this.springRay.length = this.preferredRadius + 3;
        const hit = this.scene.pickWithRay(this.springRay, (m) => buildingMeshes.includes(m as any));
        if (hit?.hit && hit.distance < this.preferredRadius) {
          this.camera.radius = Math.max(this.camera.lowerRadiusLimit ?? 24, hit.distance - 3);
          this.cameraOccluded = true;
        } else if (this.cameraOccluded) {
          this.camera.radius = Scalar.Lerp(this.camera.radius, this.preferredRadius, Math.min(1, deltaTime * 8.0));
          if (Math.abs(this.camera.radius - this.preferredRadius) < 0.5) {
            this.camera.radius = this.preferredRadius;
            this.cameraOccluded = false;
          }
        }
      }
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
    this.camera = new ArcRotateCamera("arenaCamera", -Math.PI / 2, Math.PI / 2.5, 140, new Vector3(0, 38, 0), this.scene);
    this.camera.attachControl(this.canvas, true);
    this.camera.inputs.removeByType("ArcRotateCameraKeyboardMoveInput");
    this.camera.lowerRadiusLimit = 24;
    this.camera.upperRadiusLimit = 400;
    this.camera.minZ = 1.0;
    this.camera.maxZ = 5000;
  }

  private initLighting(): void {
    this.scene.createDefaultEnvironment({ createSkybox: false, createGround: false });
    this.scene.environmentIntensity = 0.45;

    const ambientLight = new HemisphericLight("arenaAmbient", new Vector3(0, 1, 0), this.scene);
    ambientLight.intensity = 0.35;
    ambientLight.diffuse = new Color3(0.28, 0.45, 0.75);
    ambientLight.groundColor = new Color3(0.03, 0.05, 0.10);

    const harborFill = new DirectionalLight("harborFill", new Vector3(0.4, 0.2, -0.6).normalize(), this.scene);
    harborFill.position = new Vector3(-100, 20, 100);
    harborFill.intensity = 0.55;
    harborFill.diffuse = new Color3(0.25, 0.45, 0.70);

    const moonLight = new DirectionalLight("moonLight", new Vector3(-0.5, -1, 0.7).normalize(), this.scene);
    moonLight.position = new Vector3(100, 200, -100);
    moonLight.intensity = 1.25;
    moonLight.diffuse = new Color3(0.60, 0.78, 0.98);

    const glow = new GlowLayer("plasmaGlow", this.scene, {
      mainTextureFixedSize: 256,
      blurKernelSize: 20,
    });
    glow.intensity = 1.15;
  }

  public async loadPlayer(charId: CharacterId = "gipsy"): Promise<void> {
    if (this.characterManager.isLoading) return;

    const badge = document.getElementById("status-badge");
    const stats = document.getElementById("model-stats");
    const defLabel = charId === "obsidian" ? "Obsidian Fury" : "Gipsy Danger";

    document.getElementById("btn-char-gipsy")?.classList.toggle("active", charId === "gipsy");
    document.getElementById("btn-char-obsidian")?.classList.toggle("active", charId === "obsidian");

    // Reset shoulder-aim camera state when switching characters
    this.aimDelayTimer = 0;
    this.aimCameraBlend = 0;
    this.aimCameraEngaged = false;
    this.camera.lowerBetaLimit = 0.05;
    this.camera.upperBetaLimit = Math.PI - 0.05;
    const reticle = document.getElementById("plasma-reticle");
    if (reticle) reticle.style.display = "none";

    if (badge) badge.textContent = `Deploying ${defLabel}...`;

    try {
      await this.characterManager.loadCharacter(
        charId,
        {
          onFootstep: (footPos) => {
            this.world?.triggerWaterRipple(footPos, 1.0);
            this.cameraTrauma = Math.min(1.5, this.cameraTrauma + 0.68);
          },
          onMeleeImpact: (shockwavePos, strength) => {
            this.world?.triggerWaterRipple(shockwavePos, strength);
            this.cameraTrauma = Math.min(2.0, this.cameraTrauma + 1.1);
          },
          onRangedFire: (muzzlePos, aimDir) => {
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 1.35);
            if (muzzlePos && aimDir && aimDir.y < -0.02 && muzzlePos.y > 0) {
              const hitDist = Math.min(240, muzzlePos.y / -aimDir.y);
              this.world?.triggerWaterRipple(muzzlePos.add(aimDir.scale(hitDist)), 3.0);
            }
          },
        },
        (pct) => {
          if (badge) badge.textContent = `Deploying ${pct}%`;
        }
      );

      this.camera.setTarget(this.baseCameraTarget.clone());
      const def = this.characterManager.activeDefinition;

      const title = document.getElementById("jaeger-title");
      if (title) title.innerHTML = `<span>${def.badgeIcon}</span> ${def.displayName} // ${def.subtitle}`;
      const btnPunch = document.getElementById("btn-punch");
      if (btnPunch) btnPunch.textContent = def.controls.attackLabel;

      if (badge) {
        badge.textContent = "COMBAT READY";
        badge.style.background = "rgba(14, 165, 233, 0.2)";
        badge.style.color = "#38bdf8";
      }
      if (stats) {
        stats.innerHTML = `
          Mode: <b style="color: #38bdf8;">Battle Arena</b> | Zone: <b>Hong Kong Harbor</b><br/>
          Combatant: <b>${def.displayName}</b> (${def.subtitle})<br/>
          Status: <b>${def.arenaStatus}</b>
        `;
      }
    } catch (err: any) {
      console.error("[GameArena] Model load error:", err);
      if (badge) {
        badge.textContent = "DEPLOY ERROR";
        badge.style.background = "rgba(239, 68, 68, 0.2)";
        badge.style.color = "#f87171";
      }
    }
  }

  private initInputs(): void {
    const btnGipsy = document.getElementById("btn-char-gipsy");
    const btnObsidian = document.getElementById("btn-char-obsidian");
    const btnIdle = document.getElementById("btn-idle");
    const btnWalk = document.getElementById("btn-walk");
    const btnTurn = document.getElementById("btn-turn");
    const btnPunch = document.getElementById("btn-punch");
    const btnInspector = document.getElementById("btn-inspector");
    if (btnInspector) btnInspector.style.display = "none";

    const setMode = (mode: "idle" | "walk" | "turn") => {
      const player = this.characterManager.player;
      if (player && !player.isAttacking) {
        player.setMode?.(mode);
        if (mode === "turn") player.animator.setTurnDirection?.(1);
        btnIdle?.classList.toggle("active", mode === "idle");
        btnWalk?.classList.toggle("active", mode === "walk");
        btnTurn?.classList.toggle("active", mode === "turn");
      }
    };

    if (btnGipsy) btnGipsy.onclick = () => void this.loadPlayer("gipsy");
    if (btnObsidian) btnObsidian.onclick = () => void this.loadPlayer("obsidian");
    if (btnIdle) btnIdle.onclick = () => setMode("idle");
    if (btnWalk) btnWalk.onclick = () => setMode("walk");
    if (btnTurn) btnTurn.onclick = () => setMode("turn");
    if (btnPunch) btnPunch.onclick = () => this.characterManager.triggerAction("attack");

    this.characterManager.attachInput({
      getCameraRight: () => this.getCameraRight(),
      onExtraKeyDown: (ev) => {
        if (ev.key === "1") setMode("idle");
        if (ev.key === "2") setMode("walk");
        if (ev.key === "3") setMode("turn");
      },
    });
  }

  public dispose(): void {
    const reticle = document.getElementById("plasma-reticle");
    if (reticle) reticle.style.display = "none";
    for (const id of ["btn-char-gipsy", "btn-char-obsidian", "btn-idle", "btn-walk", "btn-turn", "btn-punch"]) {
      const el = document.getElementById(id);
      if (el) el.onclick = null;
    }
    this.characterManager.dispose();
    if (this.world) {
      this.world.dispose();
      this.world = null;
    }
    this.scene.dispose();
  }
}
