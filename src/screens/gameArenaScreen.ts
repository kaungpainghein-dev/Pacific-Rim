import { Scene } from "@babylonjs/core/scene";
import type { Engine } from "@babylonjs/core/Engines/engine";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Vector3, Color3, Color4, Matrix, Viewport } from "@babylonjs/core/Maths/math";
import { Scalar } from "@babylonjs/core/Maths/math.scalar";
import type { Observer } from "@babylonjs/core/Misc/observable";
import { Ray } from "@babylonjs/core/Culling/ray";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";

import { CharacterManager, type CharacterId } from "../characters/characterManager";
import { JaegerBotController } from "../ai/jaegerBot";
import { HarborWorld } from "../world/harborWorld";
import { WATER_SURFACE_Y } from "../world/types";
import { createFpsDetector, type IGameScreen, type ScreenId } from "./types";

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

// Delay (seconds) after shoulder-aim weapon opens before shifting camera to right shoulder
const AIM_CAMERA_DELAY = 0.15;

export class GameArenaScreen implements IGameScreen {
  public readonly id: ScreenId = "game";
  public readonly scene: Scene;

  private engine: Engine;
  private canvas: HTMLCanvasElement;
  private camera!: ArcRotateCamera;
  private readonly characterManager: CharacterManager;
  private enemyBot: JaegerBotController | null = null;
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
  private springBlocked: boolean = false;
  private springRayTimer: number = 0;
  private readonly springRay: Ray = new Ray(Vector3.Zero(), Vector3.Forward(), 200);
  private readonly tmpMuzzlePos: Vector3 = new Vector3();
  private readonly tmpMuzzleDir: Vector3 = new Vector3();
  private readonly tmpMuzzleTarget: Vector3 = new Vector3();
  private readonly tmpCamRight: Vector3 = new Vector3();
  private readonly tmpCamForward: Vector3 = new Vector3();
  private readonly tmpAimDir: Vector3 = new Vector3();
  private readonly tmpAimTarget: Vector3 = new Vector3();
  private readonly tmpProjected: Vector3 = new Vector3();
  private readonly tmpViewport: Viewport = new Viewport(0, 0, 1, 1);
  private readonly forwardUnit: Vector3 = new Vector3(0, 0, 1);
  private reticleEl: HTMLElement | null = null;
  private resizeObserver: Observer<AbstractEngine> | null = null;
  private beamImpactLocked: boolean = false;
  private readonly updateFps: (deltaTime: number) => void;

  constructor(engine: Engine, canvas: HTMLCanvasElement) {
    this.engine = engine;
    this.canvas = canvas;
    this.updateFps = createFpsDetector(this.engine);
    this.scene = new Scene(this.engine);
    this.scene.skipPointerMovePicking = true;
    this.scene.doNotHandleCursors = true;
    this.reticleEl = document.getElementById("plasma-reticle");
    this.syncViewportSize();
    this.resizeObserver = this.engine.onResizeObservable.add(() => this.syncViewportSize());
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
    await yieldFrame();

    const badge = document.getElementById("status-badge");
    this.world = await HarborWorld.createAsync(this.scene, (stage) => {
      if (badge) badge.textContent = `Deploying ${stage}...`;
    });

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
      const camForward = this.tmpCamForward.set(-camRight.z, 0, camRight.x);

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

      this.camera.getDirectionToRef(this.forwardUnit, this.tmpAimDir);
      if (this.aimCameraBlend > 0.05 && aimState && player.setAimAngles) {
        this.tmpAimTarget.copyFrom(this.baseCameraTarget).addInPlaceFromFloats(
          this.tmpAimDir.x * 220,
          this.tmpAimDir.y * 220,
          this.tmpAimDir.z * 220
        );
        const charYaw = player.rotation.y;
        const jointRight = aimState.shoulderJointRight ?? 14;
        const jointUp = aimState.shoulderJointUp ?? 62;
        const dx = this.tmpAimTarget.x - (player.position.x + -Math.cos(charYaw) * jointRight);
        const dy = this.tmpAimTarget.y - (player.position.y + jointUp);
        const dz = this.tmpAimTarget.z - (player.position.z + Math.sin(charYaw) * jointRight);
        const aimPitch = -Math.atan2(dy, Math.max(1, Math.hypot(dx, dz)));
        const targetFlatYaw = Math.atan2(-dx, -dz);
        const yawError = Math.atan2(Math.sin(targetFlatYaw - charYaw), Math.cos(targetFlatYaw - charYaw));
        player.setAimAngles(this.aimCameraBlend, aimPitch, yawError);
      } else {
        player.setAimAngles?.(0, 0, 0);
      }

      this.characterManager.update(deltaTime);
      if (!this.beamImpactLocked && player.getActiveBeamRay?.(this.tmpMuzzlePos, this.tmpMuzzleDir)) {
        const res = this.world?.applyBeamDamage(this.tmpMuzzlePos, this.tmpMuzzleDir, 260);
        if (res && res.hitDist !== null) {
          this.beamImpactLocked = true;
          player.setActiveBeamLength?.(res.hitDist);
          if (res.collapsed) {
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 0.55);
          }
        }
      }
      this.enemyBot?.update(deltaTime, player);

      // Screen-space reticle tracks muzzle aim ray while over-the-shoulder aim is engaged
      const reticle = this.reticleEl;
      if (reticle) {
        if (this.aimCameraBlend > 0.7 && player.getRangedMuzzleRay?.(this.tmpMuzzlePos, this.tmpMuzzleDir)) {
          this.tmpMuzzleTarget.copyFrom(this.tmpMuzzlePos).addInPlaceFromFloats(
            this.tmpMuzzleDir.x * 220,
            this.tmpMuzzleDir.y * 220,
            this.tmpMuzzleDir.z * 220
          );
          Vector3.ProjectToRef(
            this.tmpMuzzleTarget,
            Matrix.IdentityReadOnly,
            this.scene.getTransformMatrix(),
            this.tmpViewport,
            this.tmpProjected
          );
          if (this.tmpProjected.z >= 0 && this.tmpProjected.z <= 1) {
            reticle.style.transform = `translate3d(${this.tmpProjected.x.toFixed(1)}px, ${this.tmpProjected.y.toFixed(1)}px, 0)`;
            if (reticle.style.display !== "block") reticle.style.display = "block";
          } else if (reticle.style.display !== "none") {
            reticle.style.display = "none";
          }
        } else if (reticle.style.display !== "none") {
          reticle.style.display = "none";
        }
      }

      // Throttled spring-arm check (~16 Hz) against skyscraper meshes
      this.springRayTimer -= deltaTime;
      const buildingMeshes = this.world?.getBuildingMeshes();
      if (this.springRayTimer <= 0 && buildingMeshes && buildingMeshes.length > 0) {
        this.springRayTimer = 0.06;
        this.springRay.origin.copyFrom(this.baseCameraTarget);
        this.springRay.direction.copyFrom(this.tmpAimDir).scaleInPlace(-1);
        this.springRay.length = this.preferredRadius + 3;
        const hit = this.scene.pickWithRay(
          this.springRay,
          (m) => m === buildingMeshes[0] || m === buildingMeshes[1] || m === buildingMeshes[2]
        );
        if (hit?.hit && hit.distance < this.preferredRadius) {
          this.camera.radius = Math.max(this.camera.lowerRadiusLimit ?? 24, hit.distance - 3);
          this.cameraOccluded = true;
          this.springBlocked = true;
        } else {
          this.springBlocked = false;
        }
      }
      if (this.cameraOccluded && !this.springBlocked) {
        this.camera.radius = Scalar.Lerp(this.camera.radius, this.preferredRadius, Math.min(1, deltaTime * 8.0));
        if (Math.abs(this.camera.radius - this.preferredRadius) < 0.5) {
          this.camera.radius = this.preferredRadius;
          this.cameraOccluded = false;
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

  private syncViewportSize(): void {
    this.tmpViewport.width = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    this.tmpViewport.height = Math.max(1, this.canvas.clientHeight || window.innerHeight);
  }

  private getCameraRight(): Vector3 {
    this.camera.target.subtractToRef(this.camera.position, this.tmpCamForward);
    this.tmpCamForward.y = 0;
    if (this.tmpCamForward.lengthSquared() < 0.0001) {
      this.tmpCamForward.set(0, 0, 1);
    } else {
      this.tmpCamForward.normalize();
    }
    return this.tmpCamRight.set(this.tmpCamForward.z, 0, -this.tmpCamForward.x);
  }

  private initCamera(): void {
    // alpha = +PI/2 places camera on ocean side (+Z) looking toward the city (-Z) behind the player
    this.camera = new ArcRotateCamera("arenaCamera", Math.PI / 2, Math.PI / 2.5, 140, new Vector3(0, 38, 0), this.scene);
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
    ambientLight.intensity = 0.55;
    ambientLight.diffuse = new Color3(0.32, 0.50, 0.78);
    ambientLight.groundColor = new Color3(0.08, 0.13, 0.22);

    const moonLight = new DirectionalLight("moonLight", new Vector3(-0.5, -1, 0.7).normalize(), this.scene);
    moonLight.position = new Vector3(100, 200, -100);
    moonLight.intensity = 1.25;
    moonLight.diffuse = new Color3(0.60, 0.78, 0.98);

    const glow = new GlowLayer("plasmaGlow", this.scene, {
      mainTextureFixedSize: 128,
      blurKernelSize: 12,
    });
    glow.intensity = 1.15;
    glow.setExcludedByDefault(true);
    this.characterManager.setGlowLayer(glow);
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
      if (this.enemyBot) {
        this.enemyBot.bot.dispose?.();
        this.enemyBot = null;
      }

      const player = await this.characterManager.loadCharacter(
        charId,
        {
          onFootstep: (footPos) => {
            if (footPos.y < WATER_SURFACE_Y) {
              this.world?.triggerWaterRipple(footPos, 1.0);
            }
            this.cameraTrauma = Math.min(1.5, this.cameraTrauma + 0.68);
          },
          onMeleeImpact: (shockwavePos, strength) => {
            if (shockwavePos.y < WATER_SURFACE_Y) {
              this.world?.triggerWaterRipple(shockwavePos, strength);
            }
            const collapsed = this.world?.applyMeleeDamage(shockwavePos, strength) ?? 0;
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 1.1 + collapsed * 0.55);
          },
          onRangedFire: (muzzlePos, aimDir) => {
            this.beamImpactLocked = false;
            let collapsed = false;
            if (muzzlePos && aimDir) {
              const res = this.world?.applyBeamDamage(muzzlePos, aimDir, 260);
              if (res && res.hitDist !== null) {
                this.beamImpactLocked = true;
                this.characterManager.player?.setActiveBeamLength?.(res.hitDist);
                collapsed = res.collapsed;
              }
              if (aimDir.y < -0.02 && muzzlePos.y > 0) {
                const hitDist = Math.min(res?.hitDist ?? 550, muzzlePos.y / -aimDir.y);
                const splash = muzzlePos.add(aimDir.scale(hitDist));
                if (splash.z > -45) this.world?.triggerWaterRipple(splash, 3.0);
              }
            }
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 1.35 + (collapsed ? 0.55 : 0));
          },
        },
        (pct) => {
          if (badge) badge.textContent = `Deploying ${defLabel} ${pct}%`;
        }
      );
      if ("onMissileHitCheck" in player) {
        (player as { onMissileHitCheck?: (pos: Vector3) => boolean }).onMissileHitCheck = (pos) => {
          const hit = this.world?.checkMissileHit(pos) ?? false;
          if (hit) this.cameraTrauma = Math.min(1.9, this.cameraTrauma + 0.65);
          return hit;
        };
      }
      player.position.set(0, 0, 12);
      player.rotation.y = 0;
      await yieldFrame();

      // Spawn opposing AI Jaeger bot on a verified open road cell
      const botId: CharacterId = charId === "gipsy" ? "obsidian" : "gipsy";
      const botLabel = botId === "obsidian" ? "Obsidian Fury" : "Gipsy Danger";
      if (badge) badge.textContent = `Deploying ${botLabel}...`;
      const botChar = await this.characterManager.spawnNpc(botId, {
        onFootstep: (footPos) => {
          if (footPos.y < WATER_SURFACE_Y) {
            this.world?.triggerWaterRipple(footPos, 0.85);
          }
          const p = this.characterManager.player;
          if (p && Vector3.DistanceSquared(footPos, p.position) < 140 * 140) {
            this.cameraTrauma = Math.min(1.2, this.cameraTrauma + 0.45);
          }
        },
        onMeleeImpact: (shockwavePos, strength) => {
          if (shockwavePos.y < WATER_SURFACE_Y) {
            this.world?.triggerWaterRipple(shockwavePos, strength * 0.8);
          }
          const collapsed = this.world?.applyMeleeDamage(shockwavePos, strength) ?? 0;
          const p = this.characterManager.player;
          if (p && (collapsed > 0 || Vector3.DistanceSquared(shockwavePos, p.position) < 150 * 150)) {
            this.cameraTrauma = Math.min(2.0, this.cameraTrauma + 0.55 + collapsed * 0.45);
          }
        },
      });
      if ("onMissileHitCheck" in botChar) {
        (botChar as { onMissileHitCheck?: (pos: Vector3) => boolean }).onMissileHitCheck = (pos) =>
          this.world?.checkMissileHit(pos) ?? false;
      }
      const botSpawn = this.world?.getRecommendedBotSpawn() ?? { x: 0, y: 14, z: -220 };
      botChar.position.set(botSpawn.x, botSpawn.y, botSpawn.z);
      botChar.rotation.y = Math.PI;
      this.enemyBot = new JaegerBotController(botChar);

      this.camera.alpha = Math.PI / 2;
      this.camera.beta = Math.PI / 2.5;
      this.camera.setTarget(this.baseCameraTarget.clone());
      if (badge) badge.textContent = "Compiling shaders...";
      await yieldFrame();
      await this.scene.whenReadyAsync();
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
          Player: <b>${def.displayName}</b> vs Bot: <b style="color: #f97316;">${botLabel}</b><br/>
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
        if ((ev.code.toLowerCase() === "keyq" || ev.key.toLowerCase() === "q") && !ev.repeat) {
          const running = this.characterManager.player?.toggleRunMode?.();
          if (running !== undefined) {
            const badge = document.getElementById("status-badge");
            if (badge) badge.textContent = running ? "SPRINT MODE (Q)" : "COMBAT READY";
          }
        }
      },
    });
  }

  public dispose(): void {
    if (this.resizeObserver) {
      this.engine.onResizeObservable.remove(this.resizeObserver);
      this.resizeObserver = null;
    }
    const reticle = this.reticleEl ?? document.getElementById("plasma-reticle");
    if (reticle) reticle.style.display = "none";
    for (const id of ["btn-char-gipsy", "btn-char-obsidian", "btn-idle", "btn-walk", "btn-turn", "btn-punch"]) {
      const el = document.getElementById(id);
      if (el) el.onclick = null;
    }
    if (this.enemyBot) {
      this.enemyBot.bot.dispose?.();
      this.enemyBot = null;
    }
    this.characterManager.dispose();
    if (this.world) {
      this.world.dispose();
      this.world = null;
    }
    this.scene.dispose();
  }
}
