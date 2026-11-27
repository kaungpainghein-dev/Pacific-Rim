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
import type { ICharacter } from "../characters/common/types";
import { JaegerBotController } from "../ai/jaegerBot";
import { CombatSystem } from "../combat/combatSystem";
import type { CombatSide, MatchResult } from "../combat/types";
import { HarborWorld } from "../world/harborWorld";
import { getGroundElevation } from "../world/cityGrid";
import { WATER_SURFACE_Y } from "../world/types";
import { createFpsDetector, type IGameScreen, type ScreenId } from "./types";

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

// Delay (seconds) after shoulder-aim weapon opens before shifting camera to right shoulder
const AIM_CAMERA_DELAY = 0.15;
// 3rd-person upper-back pivot (shoulder-blade height & subtle right offset like The 3rd Birthday)
const BACK_PIVOT_UP = 64.0;
const BACK_OFFSET_RIGHT = 12.0;
const DEFAULT_TPS_RADIUS = 118;
const DEFAULT_TPS_BETA = Math.PI / 2.25;

export class GameArenaScreen implements IGameScreen {
  public readonly id: ScreenId = "game";
  public readonly scene: Scene;

  private engine: Engine;
  private canvas: HTMLCanvasElement;
  private readonly onExit?: () => void;
  private camera!: ArcRotateCamera;
  private readonly characterManager: CharacterManager;
  private enemyBot: JaegerBotController | null = null;
  private world: HarborWorld | null = null;
  private combat: CombatSystem | null = null;
  private isResetting: boolean = false;

  // Camera trauma shake & delayed over-the-shoulder aim camera state
  private cameraTrauma: number = 0;
  private readonly baseCameraTarget: Vector3 = new Vector3(0, BACK_PIVOT_UP, 0);
  private aimDelayTimer: number = 0;
  private aimCameraBlend: number = 0;
  private aimCameraEngaged: boolean = false;
  private cameraTransitionTimer: number = 0;
  private savedRadiusBeforeAim: number = DEFAULT_TPS_RADIUS;
  private savedBetaBeforeAim: number = DEFAULT_TPS_BETA;
  private preferredRadius: number = DEFAULT_TPS_RADIUS;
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
  private glowLayer: GlowLayer | null = null;
  private resizeObserver: Observer<AbstractEngine> | null = null;
  private beamImpactLocked: boolean = false;
  private botBeamImpactLocked: boolean = false;
  private readonly updateFps: (deltaTime: number) => void;

  // Cached combat HUD DOM elements & last rendered state to avoid per-frame DOM repaints
  private playerHpHud: HTMLElement | null = null;
  private playerHpName: HTMLElement | null = null;
  private playerHpText: HTMLElement | null = null;
  private playerHpFill: HTMLElement | null = null;
  private playerWeaponStatus: HTMLElement | null = null;
  private enemyHpHud: HTMLElement | null = null;
  private enemyHpName: HTMLElement | null = null;
  private enemyHpFill: HTMLElement | null = null;
  private matchModal: HTMLElement | null = null;
  private matchTitle: HTMLElement | null = null;
  private matchSub: HTMLElement | null = null;
  private lastPlayerHp: number = -1;
  private lastBotHp: number = -1;
  private lastMatchResult: MatchResult | "" = "";
  private lastWeaponLabel: string = "";

  constructor(engine: Engine, canvas: HTMLCanvasElement, onExit?: () => void) {
    this.engine = engine;
    this.canvas = canvas;
    this.onExit = onExit;
    this.updateFps = createFpsDetector(this.engine);
    this.scene = new Scene(this.engine);
    this.scene.skipPointerMovePicking = true;
    this.scene.doNotHandleCursors = true;
    this.reticleEl = document.getElementById("plasma-reticle");
    this.cacheHudElements();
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
    this.registerWorldGlow(true);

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
      const matchActive = this.combat?.matchResult === "playing";
      const hasMoveInput = matchActive
        ? this.characterManager.handleMovement(deltaTime, camForward, camRight, {
            lockFacingYaw: this.aimCameraBlend > 0.05 ? camFacingYaw : undefined,
          })
        : false;

      if (matchActive && this.aimCameraBlend > 0.05 && (!hasMoveInput || player.isAttacking)) {
        const rootYaw = player.rotation.y;
        const yawDiff = Math.atan2(Math.sin(camFacingYaw - rootYaw), Math.cos(camFacingYaw - rootYaw));
        player.rotation.y += yawDiff * Math.min(1, deltaTime * 10.0);
      }

      const shoulderRight =
        BACK_OFFSET_RIGHT + ((aimState?.shoulderOffsetRight ?? 30.0) - BACK_OFFSET_RIGHT) * this.aimCameraBlend;
      const shoulderUp =
        BACK_PIVOT_UP + ((aimState?.shoulderOffsetUp ?? 78.0) - BACK_PIVOT_UP) * this.aimCameraBlend;
      this.baseCameraTarget.set(
        player.position.x + camRight.x * shoulderRight,
        player.position.y + shoulderUp,
        player.position.z + camRight.z * shoulderRight
      );

      this.camera.getDirectionToRef(this.forwardUnit, this.tmpAimDir);
      if (matchActive && this.aimCameraBlend > 0.05 && aimState && player.setAimAngles) {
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
      const botChar = this.enemyBot?.bot;

      if (matchActive) {
        if (!this.beamImpactLocked && player.getActiveBeamRay?.(this.tmpMuzzlePos, this.tmpMuzzleDir)) {
          const hit = this.resolveBeamAgainstWorld("player", player, botChar, this.tmpMuzzlePos, this.tmpMuzzleDir);
          if (hit.hitDist !== null) {
            this.beamImpactLocked = true;
            if (hit.collapsed || hit.hitEnemy) {
              this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 0.55);
            }
          }
        }

        if (this.enemyBot) {
          this.enemyBot.update(deltaTime, player);
          if (!this.botBeamImpactLocked && botChar?.getActiveBeamRay?.(this.tmpMuzzlePos, this.tmpMuzzleDir)) {
            const hit = this.resolveBeamAgainstWorld("bot", botChar, player, this.tmpMuzzlePos, this.tmpMuzzleDir);
            if (hit.hitDist !== null) {
              this.botBeamImpactLocked = true;
              if (hit.hitEnemy) {
                this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 0.75);
              }
            }
          }
          if (botChar) {
            this.combat?.resolveJaegerCollision(player, botChar, getGroundElevation);
          }
        }
      } else if (botChar) {
        botChar.update(deltaTime);
      }

      this.syncCombatHud();
      this.updateEnemyOverheadHud(botChar);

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
    this.camera = new ArcRotateCamera(
      "arenaCamera",
      Math.PI / 2,
      DEFAULT_TPS_BETA,
      DEFAULT_TPS_RADIUS,
      new Vector3(0, BACK_PIVOT_UP, 0),
      this.scene
    );
    this.camera.attachControl(this.canvas, true);
    this.camera.inputs.removeByType("ArcRotateCameraKeyboardMoveInput");
    this.camera.lowerRadiusLimit = 24;
    this.camera.upperRadiusLimit = 400;
    this.camera.minZ = 4.0;
    this.camera.maxZ = 2200;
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
      mainTextureFixedSize: 256,
      blurKernelSize: 14,
    });
    glow.intensity = 1.15;
    glow.setExcludedByDefault(true);
    this.glowLayer = glow;
    this.characterManager.setGlowLayer(glow);
  }

  private registerWorldGlow(include: boolean): void {
    if (!this.glowLayer || !this.world) return;
    for (const mesh of this.world.getBuildingMeshes()) {
      if (include) {
        this.glowLayer.addIncludedOnlyMesh(mesh);
      } else {
        this.glowLayer.removeIncludedOnlyMesh(mesh);
      }
    }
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

      const botId: CharacterId = charId === "gipsy" ? "obsidian" : "gipsy";
      const botLabel = botId === "obsidian" ? "Obsidian Fury" : "Gipsy Danger";
      this.combat = new CombatSystem(charId, botId);
      this.lastPlayerHp = -1;
      this.lastBotHp = -1;
      this.lastMatchResult = "";
      this.lastWeaponLabel = "__dirty__";
      this.beamImpactLocked = false;
      this.botBeamImpactLocked = false;
      if (this.playerHpName) this.playerHpName.textContent = defLabel;
      if (this.enemyHpName) this.enemyHpName.textContent = botLabel;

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
            const botTarget = this.enemyBot?.bot;
            const dmg = botTarget ? (this.combat?.applyMeleeHit("player", shockwavePos, botTarget) ?? 0) : 0;
            const collapsed = this.world?.applyMeleeDamage(shockwavePos, strength) ?? 0;
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 1.1 + collapsed * 0.55 + (dmg > 0 ? 0.35 : 0));
          },
          onRangedFire: (muzzlePos, aimDir) => {
            this.beamImpactLocked = false;
            let collapsed = false;
            let clampedDist: number | null = null;
            if (muzzlePos && aimDir && this.characterManager.player) {
              const hit = this.resolveBeamAgainstWorld(
                "player",
                this.characterManager.player,
                this.enemyBot?.bot,
                muzzlePos,
                aimDir
              );
              if (hit.hitDist !== null) {
                this.beamImpactLocked = true;
                clampedDist = hit.hitDist;
                collapsed = hit.collapsed;
              }
              if (aimDir.y < -0.02 && muzzlePos.y > 0) {
                const hitDist = Math.min(clampedDist ?? 620, muzzlePos.y / -aimDir.y);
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
        (player as { onMissileHitCheck?: (prev: Vector3, curr: Vector3, outHit: Vector3) => boolean }).onMissileHitCheck = (
          prev,
          curr,
          outHit
        ) => this.resolveMissileImpact("player", this.enemyBot?.bot, prev, curr, outHit);
      }
      player.position.set(0, 0, 12);
      player.rotation.y = 0;
      await yieldFrame();

      // Spawn opposing AI Jaeger bot on a verified open road cell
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
          const p = this.characterManager.player;
          const dmg = p ? (this.combat?.applyMeleeHit("bot", shockwavePos, p) ?? 0) : 0;
          const collapsed = this.world?.applyMeleeDamage(shockwavePos, strength) ?? 0;
          if (p && (dmg > 0 || collapsed > 0 || Vector3.DistanceSquared(shockwavePos, p.position) < 150 * 150)) {
            const hitTrauma = dmg > 0 ? (p.isGuarding ? 0.18 : 0.55) : 0;
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 0.55 + collapsed * 0.45 + hitTrauma);
          }
        },
        onRangedFire: (muzzlePos, aimDir) => {
          this.botBeamImpactLocked = false;
          const p = this.characterManager.player;
          if (muzzlePos && aimDir && this.enemyBot?.bot) {
            const hit = this.resolveBeamAgainstWorld("bot", this.enemyBot.bot, p ?? undefined, muzzlePos, aimDir);
            if (hit.hitDist !== null) {
              this.botBeamImpactLocked = true;
              if (hit.hitEnemy) this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 0.90);
            }
          }
        },
      });
      if ("onMissileHitCheck" in botChar) {
        (botChar as { onMissileHitCheck?: (prev: Vector3, curr: Vector3, outHit: Vector3) => boolean }).onMissileHitCheck = (
          prev,
          curr,
          outHit
        ) => this.resolveMissileImpact("bot", this.characterManager.player ?? undefined, prev, curr, outHit);
      }
      const botSpawn = this.world?.getRecommendedBotSpawn() ?? { x: 0, y: 14, z: -220 };
      botChar.position.set(botSpawn.x, botSpawn.y, botSpawn.z);
      botChar.rotation.y = Math.PI;
      this.enemyBot = new JaegerBotController(botChar);

      this.preferredRadius = DEFAULT_TPS_RADIUS;
      this.baseCameraTarget.set(player.position.x + BACK_OFFSET_RIGHT, player.position.y + BACK_PIVOT_UP, player.position.z);
      this.camera.setTarget(this.baseCameraTarget.clone());
      this.camera.alpha = Math.PI / 2;
      this.camera.beta = DEFAULT_TPS_BETA;
      this.camera.radius = DEFAULT_TPS_RADIUS;
      this.syncCombatHud();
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
    if (btnPunch) btnPunch.onclick = () => {
      if (this.combat?.matchResult === "playing") this.characterManager.triggerAction("attack");
    };
    const btnNextFight = document.getElementById("btn-next-fight");
    const btnExitArena = document.getElementById("btn-exit-arena");
    if (btnNextFight) btnNextFight.onclick = () => void this.resetFight();
    if (btnExitArena) btnExitArena.onclick = () => this.onExit?.();

    this.characterManager.attachInput({
      getCameraRight: () => this.getCameraRight(),
      canAct: () => this.combat?.matchResult === "playing",
      onStateChange: () => this.syncWeaponStatusHud(),
      onExtraKeyDown: (ev) => {
        if (this.combat?.matchResult !== "playing") return;
        if (ev.key === "1") setMode("idle");
        if (ev.key === "2") setMode("walk");
        if (ev.key === "3") setMode("turn");
        if ((ev.code.toLowerCase() === "keyq" || ev.key.toLowerCase() === "q") && !ev.repeat) {
          const running = this.characterManager.player?.toggleRunMode?.();
          if (running !== undefined) {
            const badge = document.getElementById("status-badge");
            if (badge) badge.textContent = running ? "SPRINT MODE (Q)" : "COMBAT READY";
            this.characterManager.syncInputUi();
          }
        }
      },
    });
  }

  private cacheHudElements(): void {
    this.playerHpHud = document.getElementById("player-hp-hud");
    this.playerHpName = document.getElementById("player-hp-name");
    this.playerHpText = document.getElementById("player-hp-text");
    this.playerHpFill = document.getElementById("player-hp-fill");
    this.playerWeaponStatus = document.getElementById("player-weapon-status");
    this.enemyHpHud = document.getElementById("enemy-hp-hud");
    this.enemyHpName = document.getElementById("enemy-hp-name");
    this.enemyHpFill = document.getElementById("enemy-hp-fill");
    this.matchModal = document.getElementById("match-result-modal");
    this.matchTitle = document.getElementById("match-result-title");
    this.matchSub = document.getElementById("match-result-sub");
  }

  private resolveMissileImpact(
    attackerSide: CombatSide,
    target: ICharacter | undefined,
    prevPos: Vector3,
    currPos: Vector3,
    outHitPos: Vector3
  ): boolean {
    const jaegerT =
      target && this.combat ? this.combat.findMissileHitT(attackerSide, prevPos, currPos, target) : null;
    const worldHit = this.world?.findMissileWorldHit(prevPos, currPos) ?? null;

    if (jaegerT !== null && (worldHit === null || jaegerT <= worldHit.hitT)) {
      Vector3.LerpToRef(prevPos, currPos, jaegerT, outHitPos);
      if (target && this.combat) {
        const dmg = this.combat.commitMissileHit(attackerSide, target);
        if (dmg > 0) this.cameraTrauma = Math.min(1.9, this.cameraTrauma + 0.55);
      }
      return true;
    }

    if (worldHit !== null) {
      outHitPos.copyFrom(worldHit.hitPos);
      if (worldHit.kind === "building" && worldHit.building) {
        const collapsed = this.world?.damageMissileBuilding(worldHit.building, 95) ?? false;
        this.cameraTrauma = Math.min(1.9, this.cameraTrauma + (collapsed ? 0.70 : 0.25));
      } else if (worldHit.kind === "water") {
        this.world?.triggerWaterRipple(outHitPos, 1.4);
      }
      return true;
    }

    return false;
  }

  private resolveBeamAgainstWorld(
    attackerSide: CombatSide,
    attacker: ICharacter,
    target: ICharacter | undefined,
    muzzlePos: Vector3,
    aimDir: Vector3
  ): { hitDist: number | null; hitEnemy: boolean; collapsed: boolean } {
    const buildingDist = this.world?.getNearestBeamBuildingDist(muzzlePos, aimDir) ?? 620;
    if (target && this.combat) {
      const enemyHit = this.combat.applyBeamHit(attackerSide, muzzlePos, aimDir, target, buildingDist);
      if (enemyHit.hitDist !== null) {
        attacker.setActiveBeamLength?.(enemyHit.hitDist);
        return { hitDist: enemyHit.hitDist, hitEnemy: true, collapsed: false };
      }
    }
    if (buildingDist < 620) {
      const res = this.world?.applyBeamDamage(muzzlePos, aimDir, 260);
      const dist = res?.hitDist ?? buildingDist;
      attacker.setActiveBeamLength?.(dist);
      return { hitDist: dist, hitEnemy: false, collapsed: res?.collapsed ?? false };
    }
    return { hitDist: null, hitEnemy: false, collapsed: false };
  }

  private syncWeaponStatusHud(): void {
    const el = this.playerWeaponStatus;
    if (!el) return;
    const player = this.characterManager.player;
    let label = "";
    let cls = "";
    if (player?.isPlasmaMode) {
      label = "PLASMA ACTIVE";
      cls = "weapon-plasma";
    } else if (player?.isMissileMode) {
      label = "PODS ACTIVE";
      cls = "weapon-pods";
    }
    if (label !== this.lastWeaponLabel) {
      this.lastWeaponLabel = label;
      el.textContent = label;
      el.className = cls;
      el.style.display = label ? "inline-block" : "none";
    }
  }

  private syncCombatHud(): void {
    if (!this.combat) return;
    if (this.playerHpHud && this.playerHpHud.style.display !== "block") {
      this.playerHpHud.style.display = "block";
    }
    this.syncWeaponStatusHud();

    const snap = this.combat.getSnapshot();
    if (snap.playerHp !== this.lastPlayerHp) {
      this.lastPlayerHp = snap.playerHp;
      const pct = Math.max(0, Math.min(1, snap.playerHp / snap.playerMaxHp));
      if (this.playerHpText) this.playerHpText.textContent = `${Math.ceil(snap.playerHp)} / ${snap.playerMaxHp}`;
      if (this.playerHpFill) this.playerHpFill.style.transform = `scaleX(${pct.toFixed(4)})`;
      this.playerHpHud?.classList.toggle("low-hp", snap.playerHp < 300);
    }

    if (snap.botHp !== this.lastBotHp) {
      this.lastBotHp = snap.botHp;
      const pct = Math.max(0, Math.min(1, snap.botHp / snap.botMaxHp));
      if (this.enemyHpFill) this.enemyHpFill.style.transform = `scaleX(${pct.toFixed(4)})`;
    }

    if (snap.matchResult !== this.lastMatchResult) {
      this.lastMatchResult = snap.matchResult;
      if (snap.matchResult === "playing") {
        if (this.matchModal) this.matchModal.style.display = "none";
      } else {
        const won = snap.matchResult === "victory";
        if (this.matchTitle) {
          this.matchTitle.textContent = won ? "VICTORY" : "DEFEATED";
          this.matchTitle.style.color = won ? "#38bdf8" : "#ef4444";
        }
        if (this.matchSub) {
          this.matchSub.textContent = won
            ? "Enemy Jaeger neutralized in Hong Kong Harbor."
            : "Your Jaeger has fallen. Ready to redeploy?";
        }
        if (this.matchModal) {
          this.matchModal.style.borderColor = won ? "#38bdf8" : "#ef4444";
          this.matchModal.style.display = "block";
        }
      }
    }
  }

  private updateEnemyOverheadHud(botChar: ICharacter | undefined): void {
    const hud = this.enemyHpHud;
    if (!hud) return;
    if (!botChar || !this.combat || this.combat.botHp <= 0) {
      if (hud.style.display !== "none") hud.style.display = "none";
      return;
    }

    const headY = botChar.position.y + this.combat.getHeadHudHeight("bot");
    this.tmpMuzzleTarget.set(botChar.position.x, headY, botChar.position.z);
    Vector3.ProjectToRef(
      this.tmpMuzzleTarget,
      Matrix.IdentityReadOnly,
      this.scene.getTransformMatrix(),
      this.tmpViewport,
      this.tmpProjected
    );
    if (this.tmpProjected.z >= 0 && this.tmpProjected.z <= 1) {
      hud.style.transform = `translate3d(${this.tmpProjected.x.toFixed(1)}px, ${this.tmpProjected.y.toFixed(1)}px, 0)`;
      if (hud.style.display !== "block") hud.style.display = "block";
    } else if (hud.style.display !== "none") {
      hud.style.display = "none";
    }
  }

  private async resetFight(): Promise<void> {
    if (this.isResetting || !this.combat) return;
    this.isResetting = true;
    try {
      this.registerWorldGlow(false);
      this.world?.dispose();
      this.world = await HarborWorld.createAsync(this.scene);
      this.registerWorldGlow(true);

      const player = this.characterManager.player;
      if (player) {
        player.setGuard?.(false);
        if (player.isPlasmaMode) player.togglePlasmaMode?.();
        if (player.isMissileMode) player.toggleMissileMode?.();
        if (player.isRunMode) player.toggleRunMode?.();
        player.setAimAngles?.(0, 0, 0);
        player.setMode?.("idle");
        player.position.set(0, 0, 12);
        player.rotation.y = 0;
      }

      const botChar = this.enemyBot?.bot;
      if (botChar) {
        botChar.setGuard?.(false);
        if (botChar.isPlasmaMode) botChar.togglePlasmaMode?.();
        if (botChar.isMissileMode) botChar.toggleMissileMode?.();
        if (botChar.isRunMode) botChar.toggleRunMode?.();
        botChar.setAimAngles?.(0, 0, 0);
        botChar.setMode?.("idle");
        const botSpawn = this.world.getRecommendedBotSpawn();
        botChar.position.set(botSpawn.x, botSpawn.y, botSpawn.z);
        botChar.rotation.y = Math.PI;
        this.enemyBot = new JaegerBotController(botChar);
      }

      this.combat.reset();
      this.lastPlayerHp = -1;
      this.lastBotHp = -1;
      this.lastMatchResult = "";
      this.lastWeaponLabel = "__dirty__";
      this.beamImpactLocked = false;
      this.botBeamImpactLocked = false;
      this.aimDelayTimer = 0;
      this.aimCameraBlend = 0;
      this.aimCameraEngaged = false;
      this.cameraTransitionTimer = 0;
      this.savedRadiusBeforeAim = DEFAULT_TPS_RADIUS;
      this.savedBetaBeforeAim = DEFAULT_TPS_BETA;
      this.preferredRadius = DEFAULT_TPS_RADIUS;
      this.cameraOccluded = false;
      this.springBlocked = false;
      this.cameraTrauma = 0;

      const badge = document.getElementById("status-badge");
      if (badge) {
        badge.textContent = "COMBAT READY";
        badge.style.background = "rgba(14, 165, 233, 0.2)";
        badge.style.color = "#38bdf8";
      }
      document.getElementById("btn-idle")?.classList.add("active");
      document.getElementById("btn-walk")?.classList.remove("active");
      document.getElementById("btn-turn")?.classList.remove("active");
      if (this.reticleEl) this.reticleEl.style.display = "none";

      this.camera.lowerBetaLimit = 0.05;
      this.camera.upperBetaLimit = Math.PI - 0.05;
      this.camera.inertialAlphaOffset = 0;
      this.camera.inertialBetaOffset = 0;
      this.camera.inertialRadiusOffset = 0;
      if (player) {
        this.baseCameraTarget.set(player.position.x + BACK_OFFSET_RIGHT, player.position.y + BACK_PIVOT_UP, player.position.z);
        this.camera.setTarget(this.baseCameraTarget.clone());
      }
      this.camera.alpha = Math.PI / 2;
      this.camera.beta = DEFAULT_TPS_BETA;
      this.camera.radius = DEFAULT_TPS_RADIUS;
      this.characterManager.syncInputUi();
      this.syncCombatHud();
    } finally {
      this.isResetting = false;
    }
  }

  public dispose(): void {
    if (this.playerHpHud) this.playerHpHud.style.display = "none";
    if (this.playerWeaponStatus) this.playerWeaponStatus.style.display = "none";
    if (this.enemyHpHud) this.enemyHpHud.style.display = "none";
    if (this.matchModal) this.matchModal.style.display = "none";
    if (this.resizeObserver) {
      this.engine.onResizeObservable.remove(this.resizeObserver);
      this.resizeObserver = null;
    }
    const reticle = this.reticleEl ?? document.getElementById("plasma-reticle");
    if (reticle) reticle.style.display = "none";
    for (const id of [
      "btn-char-gipsy",
      "btn-char-obsidian",
      "btn-idle",
      "btn-walk",
      "btn-turn",
      "btn-punch",
      "btn-next-fight",
      "btn-exit-arena",
    ]) {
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
