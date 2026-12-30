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
import { Light } from "@babylonjs/core/Lights/light";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";

import { CharacterManager, type CharacterId } from "../../characters/characterManager";
import type { ICharacter } from "../../characters/common/types";
import { JaegerBotController } from "../../ai/jaegerBot";
import { CombatSystem } from "../../combat/combatSystem";
import type { CombatSide, MatchResult } from "../../combat/types";
import { HarborWorld } from "../../world/harborWorld";
import { getCityMapConfig, type ICityMapConfig } from "../../world/maps/cityMaps";
import { StormSky } from "../../world/stormSky";
import { getGroundElevation } from "../../world/cityGrid";
import { HARBOR_RAMP_START_Z, SEABED_Y, SEAWALL_DECK_Y, SEAWALL_Z } from "../../world/types";
import { createFpsDetector, type IGameScreen, type ScreenId } from "../types";
import {
  getGraphicsPreset,
  JAEGER_CONTROL_SPECS,
  mountScreenSlots,
  unmountScreenSlots,
  setCharActive,
  setJaegerHeader,
  setLoadingProgress,
  setStatusBadge,
  setModelStats,
} from "../../ui/sharedUi";
import { AerialDropSequence } from "./aerialDrop";
import "./gameScreen.css";
import gameSidebarHtml from "./gameSidebar.html?raw";
import gameHudHtml from "./gameHud.html?raw";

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
const RADAR_CANVAS_SIZE = 512;
const DEFAULT_RADAR_WORLD_CENTER_Z = -220;
const DEFAULT_RADAR_PX_PER_M = 0.5;
const OPERATOR_MISSION_TEXT =
  "An unidentified Kaiju-level virus has infected our Jaeger. To save the city, neutralize the infected Jaeger and come home safely.";

export class GameArenaScreen implements IGameScreen {
  public readonly id: ScreenId = "game";
  public readonly scene: Scene;

  private engine: Engine;
  private canvas: HTMLCanvasElement;
  private readonly onExit?: () => void;
  private readonly initialChar?: CharacterId;
  private readonly cityMap: ICityMapConfig;
  private deployIntro: boolean;
  private aerialDrop: AerialDropSequence | null = null;
  private completedDrop: AerialDropSequence | null = null;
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
  private heroLight: DirectionalLight | null = null;
  private moonLight: DirectionalLight | null = null;
  private searchLights: SpotLight[] = [];
  private glowLayer: GlowLayer | null = null;
  private stormSky: StormSky | null = null;
  private resizeObserver: Observer<AbstractEngine> | null = null;
  private beamImpactLocked: boolean = false;
  private botBeamImpactLocked: boolean = false;
  private readonly updateFps: (deltaTime: number) => void;

  // Cached combat HUD DOM elements & last rendered state to avoid per-frame DOM repaints
  private playerHpHud: HTMLElement | null = null;
  private playerHpName: HTMLElement | null = null;
  private playerHpText: HTMLElement | null = null;
  private playerHpFill: HTMLElement | null = null;
  private playerManaFill: HTMLElement | null = null;
  private playerWeaponStatus: HTMLElement | null = null;
  private enemyHpHud: HTMLElement | null = null;
  private enemyHpName: HTMLElement | null = null;
  private enemyHpFill: HTMLElement | null = null;
  private matchBackdrop: HTMLElement | null = null;
  private matchModal: HTMLElement | null = null;
  private matchTitle: HTMLElement | null = null;
  private matchSub: HTMLElement | null = null;
  private pauseBackdrop: HTMLElement | null = null;
  private pauseModal: HTMLElement | null = null;
  private pauseMainView: HTMLElement | null = null;
  private pauseControlsView: HTMLElement | null = null;
  private pauseControlsList: HTMLElement | null = null;
  private pcControlsHud: HTMLElement | null = null;
  private isPcKeysVisible: boolean = true;
  private radarViewport: HTMLElement | null = null;
  private radarMapCanvas: HTMLCanvasElement | null = null;
  private radarEnemyDot: HTMLElement | null = null;
  private operatorHud: HTMLElement | null = null;
  private operatorTextEl: HTMLElement | null = null;
  private operatorTypeTimer: number | null = null;
  private operatorHideTimer: number | null = null;
  private radarRadiusPx: number = 58;
  private radarWorldCenterZ: number = DEFAULT_RADAR_WORLD_CENTER_Z;
  private radarPxPerM: number = DEFAULT_RADAR_PX_PER_M;
  private isPaused: boolean = false;
  private pauseKeyHandler: ((ev: KeyboardEvent) => void) | null = null;
  private lastPlayerHp: number = -1;
  private lastPlayerMana: number = -1;
  private lastBotHp: number = -1;
  private lastMatchResult: MatchResult | "" = "";
  private lastWeaponLabel: string = "";

  constructor(
    engine: Engine,
    canvas: HTMLCanvasElement,
    onExit?: () => void,
    initialChar?: CharacterId,
    deployIntro: boolean = false,
    sectorId?: string
  ) {
    this.engine = engine;
    this.canvas = canvas;
    this.onExit = onExit;
    this.initialChar = initialChar;
    this.deployIntro = deployIntro;
    this.cityMap = getCityMapConfig(sectorId);
    this.updateFps = createFpsDetector(this.engine);
    this.scene = new Scene(this.engine);
    this.scene.skipPointerMovePicking = true;
    this.scene.doNotHandleCursors = true;
    this.syncViewportSize();
    this.resizeObserver = this.engine.onResizeObservable.add(() => this.syncViewportSize());
    this.characterManager = new CharacterManager(this.scene);

    // Apply city atmosphere from predefined map JSON
    const atm = this.cityMap.atmosphere;
    this.scene.clearColor = new Color4(atm.clearColor[0], atm.clearColor[1], atm.clearColor[2], 1.0);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogDensity = atm.fogDensity;
    this.scene.fogColor = new Color3(atm.fogColor[0], atm.fogColor[1], atm.fogColor[2]);
    this.scene.imageProcessingConfiguration.toneMappingEnabled = true;
    this.scene.imageProcessingConfiguration.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    this.scene.imageProcessingConfiguration.contrast = atm.contrast;
    this.scene.imageProcessingConfiguration.exposure = atm.exposure;
  }

  public async init(): Promise<void> {
    mountScreenSlots(gameSidebarHtml, gameHudHtml);
    this.reticleEl = document.getElementById("plasma-reticle");
    this.cacheHudElements();

    this.initCamera();
    this.initLighting();
    await yieldFrame();

    setStatusBadge("Deploying world...", "loading");
    setLoadingProgress(10, `Building ${this.cityMap.name.toLowerCase()}...`);
    this.world = await HarborWorld.createAsync(this.scene, this.cityMap, (stage) => {
      setStatusBadge(`Deploying ${stage}...`, "loading");
      if (stage === "Skyline buildings") setLoadingProgress(22, "Loading city skyline...");
      else if (stage === "City streets") setLoadingProgress(42, "Populating city streets...");
    });
    setLoadingProgress(45, "City arena ready");
    this.renderRadarMap();

    const charParam = new URLSearchParams(window.location.search).get("char");
    const initialChar: CharacterId = this.initialChar ?? (charParam === "obsidian" ? "obsidian" : "gipsy");
    await this.loadPlayer(initialChar);
    this.initInputs();
  }

  public update(deltaTime: number): void {
    this.updateFps(deltaTime);
    if (this.isPaused) return;
    const lightning = this.stormSky?.update(deltaTime) ?? 0;
    if (this.moonLight && this.cityMap.atmosphere.lightning) {
      this.moonLight.intensity = this.cityMap.atmosphere.keyIntensity + lightning * 1.45;
    }
    if (this.world) {
      this.world.update(deltaTime);
    }

    const player = this.characterManager.player;
    if (player && this.aerialDrop) {
      const stillDropping = this.aerialDrop.update(deltaTime, player, this.camera);
      this.characterManager.update(deltaTime);
      this.enemyBot?.bot.update(deltaTime);
      if (this.cameraTrauma > 0.005) {
        const shake = this.cameraTrauma * this.cameraTrauma;
        this.camera.target.addInPlaceFromFloats(
          (Math.random() - 0.5) * shake * 1.8,
          (Math.random() - 0.5) * shake * 2.2,
          (Math.random() - 0.5) * shake * 1.8
        );
        this.cameraTrauma = Math.max(0, this.cameraTrauma - deltaTime * 3.5);
      }
      if (!stillDropping) {
        this.finishAerialDrop(player);
      }
      return;
    }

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
      this.updateSearchLight(player);
      const botChar = this.enemyBot?.bot;

      if (matchActive) {
        this.combat?.update(deltaTime);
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
      this.updateRadarHud(player, botChar, camRight, camForward);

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
          (m) => buildingMeshes.includes(m as typeof buildingMeshes[number])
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
    this.syncRadarSize();
  }

  private syncRadarSize(): void {
    const w = this.radarViewport?.clientWidth || 128;
    this.radarRadiusPx = Math.max(20, w * 0.5 - 7);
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
    this.camera.maxZ = 3400;
  }

  private initLighting(): void {
    const atm = this.cityMap.atmosphere;
    this.scene.createDefaultEnvironment({ createSkybox: false, createGround: false });
    this.scene.environmentIntensity = atm.environmentIntensity;

    const ambientLight = new HemisphericLight("arenaAmbient", new Vector3(0, 1, 0), this.scene);
    ambientLight.intensity = atm.ambientIntensity;
    ambientLight.diffuse = new Color3(atm.ambientDiffuse[0], atm.ambientDiffuse[1], atm.ambientDiffuse[2]);
    ambientLight.groundColor = new Color3(atm.ambientGround[0], atm.ambientGround[1], atm.ambientGround[2]);

    const moonLight = new DirectionalLight(
      "moonLight",
      new Vector3(atm.keyDirection[0], atm.keyDirection[1], atm.keyDirection[2]).normalize(),
      this.scene
    );
    moonLight.position = new Vector3(80, 180, 100);
    moonLight.intensity = atm.keyIntensity;
    moonLight.diffuse = new Color3(atm.keyColor[0], atm.keyColor[1], atm.keyColor[2]);
    this.moonLight = moonLight;

    const rimLight = new DirectionalLight("stormRim", new Vector3(0.85, -0.45, 0.65).normalize(), this.scene);
    rimLight.position = new Vector3(-120, 100, -110);
    rimLight.intensity = atm.rimIntensity;
    rimLight.diffuse = new Color3(atm.rimColor[0], atm.rimColor[1], atm.rimColor[2]);

    // Twin shoulder-mounted Jaeger spotlights (night maps only; keep disabled in daylight)
    if (atm.searchLights) {
      for (const side of ["left", "right"] as const) {
        const spot = new SpotLight(
          `jaegerSearchLight_${side}`,
          new Vector3(side === "left" ? -9 : 9, 62, 12),
          new Vector3(0, -0.14, -1).normalize(),
          Math.PI / 3.2,
          2.0,
          this.scene
        );
        spot.falloffType = Light.FALLOFF_STANDARD;
        spot.diffuse = new Color3(0.92, 0.96, 1.0);
        spot.specular = new Color3(0.55, 0.62, 0.72);
        spot.range = 420;
        spot.intensity = 2.8;
        this.searchLights.push(spot);
      }
    }

    // Dedicated Jaeger key/fill so PBR armor reveals its true painted color cleanly
    const heroLight = new DirectionalLight(
      "heroKeyFill",
      (atm.isDaylight
        ? new Vector3(-0.32, -0.78, -0.54)
        : new Vector3(-0.30, -0.65, -1.0)
      ).normalize(),
      this.scene
    );
    heroLight.position = new Vector3(60, 140, 140);
    heroLight.intensity = atm.isDaylight ? 2.6 : 1.35;
    heroLight.diffuse = atm.isDaylight
      ? new Color3(1.0, 0.97, 0.92)
      : new Color3(0.80, 0.88, 1.0);
    heroLight.setEnabled(false);
    this.heroLight = heroLight;

    this.stormSky = new StormSky(this.scene, atm);

    const isLow = getGraphicsPreset() === "low";
    this.engine.setHardwareScalingLevel(isLow ? 1.25 : 1);

    const glow = new GlowLayer("plasmaGlow", this.scene, {
      mainTextureFixedSize: isLow ? 64 : 128,
      blurKernelSize: isLow ? 4 : 6,
    });
    glow.intensity = 1.05;
    glow.setExcludedByDefault(true);
    this.glowLayer = glow;
    this.characterManager.setGlowLayer(glow);
  }

  public async loadPlayer(charId: CharacterId = "gipsy"): Promise<void> {
    if (this.characterManager.isLoading) return;

    const defLabel = charId === "obsidian" ? "Obsidian Fury" : "Gipsy Danger";
    setCharActive(charId);
    this.syncControlsHud(charId);

    // Reset shoulder-aim camera state when switching characters
    this.aimDelayTimer = 0;
    this.aimCameraBlend = 0;
    this.aimCameraEngaged = false;
    this.camera.lowerBetaLimit = 0.05;
    this.camera.upperBetaLimit = Math.PI - 0.05;
    const reticle = document.getElementById("plasma-reticle");
    if (reticle) reticle.style.display = "none";

    setStatusBadge(`Deploying ${defLabel}...`, "loading");

    try {
      if (this.heroLight) {
        this.heroLight.includedOnlyMeshes = [];
        this.heroLight.setEnabled(false);
      }
      if (this.enemyBot) {
        this.enemyBot.bot.dispose?.();
        this.enemyBot = null;
      }

      const botId: CharacterId = charId === "gipsy" ? "obsidian" : "gipsy";
      const botLabel = botId === "obsidian" ? "Obsidian Fury" : "Gipsy Danger";
      this.combat = new CombatSystem(charId, botId);
      this.lastPlayerHp = -1;
      this.lastPlayerMana = -1;
      this.lastBotHp = -1;
      this.lastMatchResult = "";
      this.lastWeaponLabel = "__dirty__";
      this.beamImpactLocked = false;
      this.botBeamImpactLocked = false;
      if (this.playerHpName) this.playerHpName.textContent = defLabel;
      const portrait = document.getElementById("player-portrait") as HTMLImageElement | null;
      if (portrait) {
        portrait.src = charId === "obsidian" ? "/assets/obsidianFuryProfile.jpg" : "/assets/jipseyDangerProfile.jpg";
        portrait.alt = defLabel;
      }
      if (this.enemyHpName) this.enemyHpName.textContent = botLabel;

      const player = await this.characterManager.loadCharacter(
        charId,
        {
          onFootstep: () => {
            this.cameraTrauma = Math.min(1.5, this.cameraTrauma + 0.68);
          },
          onMeleeImpact: (shockwavePos, strength) => {
            const botTarget = this.enemyBot?.bot;
            const dmg = botTarget ? (this.combat?.applyMeleeHit("player", shockwavePos, botTarget) ?? 0) : 0;
            const collapsed = this.world?.applyMeleeDamage(shockwavePos, strength) ?? 0;
            if (collapsed > 0) this.renderRadarMap();
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 1.1 + collapsed * 0.55 + (dmg > 0 ? 0.35 : 0));
          },
          onRangedFire: (muzzlePos, aimDir) => {
            this.combat?.consumeRangedMana("player");
            this.beamImpactLocked = false;
            let collapsed = false;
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
                collapsed = hit.collapsed;
              }
            }
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 1.35 + (collapsed ? 0.55 : 0));
          },
        },
        (pct) => {
          setStatusBadge(`Deploying ${defLabel} ${pct}%`, "loading");
          setLoadingProgress(45 + pct * 0.25, `Deploying ${defLabel} ${pct}%`);
        }
      );
      if ("onMissileHitCheck" in player) {
        (player as { onMissileHitCheck?: (prev: Vector3, curr: Vector3, outHit: Vector3) => boolean }).onMissileHitCheck = (
          prev,
          curr,
          outHit
        ) => this.resolveMissileImpact("player", this.enemyBot?.bot, prev, curr, outHit);
      }
      if (this.aerialDrop) {
        this.aerialDrop.dispose();
        this.aerialDrop = null;
      }
      if (this.deployIntro) {
        this.deployIntro = false;
        setLoadingProgress(90, "Preparing aerial drop...");
        const dropLandingY = this.cityMap.terrain?.hasHarbor ?? true ? SEABED_Y : SEAWALL_DECK_Y;
        this.aerialDrop = await AerialDropSequence.createAsync(
          this.scene,
          () => {
            this.cameraTrauma = 2.0;
          },
          dropLandingY
        );
        this.aerialDrop.initPlayerPose(player);
        document.body.classList.add("cinematic-intro");
        for (const m of player.meshes) {
          const mat = m.material as { maxSimultaneousLights?: number } | null;
          if (mat && "maxSimultaneousLights" in mat) mat.maxSimultaneousLights = 4;
        }
      } else {
        player.position.set(0, 0, 12);
        player.rotation.y = 0;
      }
      await yieldFrame();

      // Spawn opposing AI Jaeger bot on a verified open road cell
      setStatusBadge(`Deploying ${botLabel}...`, "loading");
      setLoadingProgress(70, `Deploying ${botLabel}...`);
      const botChar = await this.characterManager.spawnNpc(botId, {
        onFootstep: (footPos) => {
          const p = this.characterManager.player;
          if (p && Vector3.DistanceSquared(footPos, p.position) < 140 * 140) {
            this.cameraTrauma = Math.min(1.2, this.cameraTrauma + 0.45);
          }
        },
        onMeleeImpact: (shockwavePos, strength) => {
          const p = this.characterManager.player;
          const dmg = p ? (this.combat?.applyMeleeHit("bot", shockwavePos, p) ?? 0) : 0;
          const collapsed = this.world?.applyMeleeDamage(shockwavePos, strength) ?? 0;
          if (collapsed > 0) this.renderRadarMap();
          if (p && (dmg > 0 || collapsed > 0 || Vector3.DistanceSquared(shockwavePos, p.position) < 150 * 150)) {
            const hitTrauma = dmg > 0 ? (p.isGuarding ? 0.18 : 0.55) : 0;
            this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 0.55 + collapsed * 0.45 + hitTrauma);
          }
        },
        onRangedFire: (muzzlePos, aimDir) => {
          this.combat?.consumeRangedMana("bot");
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

      if (this.cityMap.atmosphere.isDaylight) {
        // Cap metallic at 0.50 (matches Hangar) so glTF metallic=1.0 armor reveals its true painted color under sun
        const seenMats = new Set<object>();
        for (const m of [...player.meshes, ...botChar.meshes]) {
          const mat = m.material as {
            metallic?: number | null;
            environmentIntensity?: number;
            directIntensity?: number;
          } | null;
          if (!mat || seenMats.has(mat)) continue;
          seenMats.add(mat);
          if ("metallic" in mat && (mat.metallic === null || mat.metallic === undefined || mat.metallic > 0.50)) {
            mat.metallic = 0.50;
          }
          if ("environmentIntensity" in mat) mat.environmentIntensity = 1.55;
          if ("directIntensity" in mat) mat.directIntensity = 1.45;
        }
      }

      if (this.heroLight) {
        this.heroLight.includedOnlyMeshes = [...player.meshes, ...botChar.meshes];
        this.heroLight.setEnabled(true);
      }

      if (this.aerialDrop) {
        this.camera.detachControl();
        this.baseCameraTarget.set(0, player.position.y + 65, player.position.z);
        this.camera.target.copyFrom(this.baseCameraTarget);
        this.camera.alpha = -Math.PI / 2;
        this.camera.beta = Math.PI / 2;
        this.camera.radius = 160;
      } else {
        this.preferredRadius = DEFAULT_TPS_RADIUS;
        this.baseCameraTarget.set(player.position.x + BACK_OFFSET_RIGHT, player.position.y + BACK_PIVOT_UP, player.position.z);
        this.camera.setTarget(this.baseCameraTarget.clone());
        this.camera.alpha = Math.PI / 2;
        this.camera.beta = DEFAULT_TPS_BETA;
        this.camera.radius = DEFAULT_TPS_RADIUS;
        this.syncCombatHud();
      }
      setStatusBadge("Compiling shaders...", "loading");
      setLoadingProgress(95, "Compiling shaders...");
      await yieldFrame();
      await this.scene.whenReadyAsync();
      setLoadingProgress(100, "Combat Ready");
      const def = this.characterManager.activeDefinition;

      setJaegerHeader(def);
      const btnPunch = document.getElementById("btn-punch");
      if (btnPunch) btnPunch.textContent = def.controls.attackLabel;

      setStatusBadge("COMBAT READY", "arena");
      setModelStats(`
          Mode: <b style="color: #38bdf8;">Battle Arena</b> | Zone: <b>Hong Kong Harbor</b><br/>
          Player: <b>${def.displayName}</b> vs Bot: <b style="color: #f97316;">${botLabel}</b><br/>
          Status: <b>${def.arenaStatus}</b>
        `);
    } catch (err: any) {
      console.error("[GameArena] Model load error:", err);
      setStatusBadge("DEPLOY ERROR", "error");
    }
  }

  private initInputs(): void {
    const btnGipsy = document.getElementById("btn-char-gipsy");
    const btnObsidian = document.getElementById("btn-char-obsidian");
    const btnIdle = document.getElementById("btn-idle");
    const btnWalk = document.getElementById("btn-walk");
    const btnTurn = document.getElementById("btn-turn");
    const btnPunch = document.getElementById("btn-punch");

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
    const btnSkipIntro = document.getElementById("btn-skip-intro");
    if (btnSkipIntro) {
      btnSkipIntro.onclick = () => {
        const player = this.characterManager.player;
        if (!this.aerialDrop || !player) return;
        this.aerialDrop.skip(player);
        this.finishAerialDrop(player);
      };
    }

    const btnNextFight = document.getElementById("btn-next-fight");
    const btnExitArena = document.getElementById("btn-exit-arena");
    if (btnNextFight) btnNextFight.onclick = () => void this.resetFight();
    if (btnExitArena) btnExitArena.onclick = () => this.onExit?.();

    const btnPause = document.getElementById("btn-pause-arena");
    const btnPauseContinue = document.getElementById("btn-pause-continue");
    const btnPauseControls = document.getElementById("btn-pause-controls");
    const btnPauseControlsBack = document.getElementById("btn-pause-controls-back");
    const btnPauseHangar = document.getElementById("btn-pause-hangar");
    const btnToggleKeys = document.getElementById("btn-toggle-keys");
    if (btnPause) btnPause.onclick = () => this.setPaused(!this.isPaused);
    if (btnPauseContinue) btnPauseContinue.onclick = () => this.setPaused(false);
    if (btnPauseControls) btnPauseControls.onclick = () => this.showPauseControls(true);
    if (btnPauseControlsBack) btnPauseControlsBack.onclick = () => this.showPauseControls(false);
    if (btnPauseHangar) btnPauseHangar.onclick = () => {
      this.setPaused(false);
      this.onExit?.();
    };
    if (btnToggleKeys) {
      btnToggleKeys.onclick = () => {
        this.isPcKeysVisible = !this.isPcKeysVisible;
        this.pcControlsHud?.classList.toggle("is-hidden", !this.isPcKeysVisible);
        btnToggleKeys.textContent = this.isPcKeysVisible ? "Show Controls: ON" : "Show Controls: OFF";
      };
    }
    this.pauseKeyHandler = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !this.aerialDrop && this.combat?.matchResult === "playing") {
        this.setPaused(!this.isPaused);
      }
    };
    window.addEventListener("keydown", this.pauseKeyHandler);

    this.characterManager.attachInput({
      getCameraRight: () => this.getCameraRight(),
      canAct: () => !this.isPaused && !this.aerialDrop && this.combat?.matchResult === "playing",
      canFireRanged: () => this.combat?.canUseRanged("player") ?? true,
      onStateChange: () => this.syncWeaponStatusHud(),
      onExtraKeyDown: (ev) => {
        if (this.isPaused || this.aerialDrop || this.combat?.matchResult !== "playing") return;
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
    this.playerManaFill = document.getElementById("player-mana-fill");
    this.playerWeaponStatus = document.getElementById("player-weapon-status");
    this.enemyHpHud = document.getElementById("enemy-hp-hud");
    this.enemyHpName = document.getElementById("enemy-hp-name");
    this.enemyHpFill = document.getElementById("enemy-hp-fill");
    this.matchBackdrop = document.getElementById("match-result-backdrop");
    this.matchModal = document.getElementById("match-result-modal");
    this.matchTitle = document.getElementById("match-result-title");
    this.matchSub = document.getElementById("match-result-sub");
    this.pauseBackdrop = document.getElementById("pause-backdrop");
    this.pauseModal = document.getElementById("pause-modal");
    this.pauseMainView = document.getElementById("pause-main-view");
    this.pauseControlsView = document.getElementById("pause-controls-view");
    this.pauseControlsList = document.getElementById("pause-controls-list");
    this.pcControlsHud = document.getElementById("pc-controls-hud");
    this.radarViewport = document.getElementById("radar-viewport");
    this.radarMapCanvas = document.getElementById("radar-map-canvas") as HTMLCanvasElement | null;
    this.radarEnemyDot = document.getElementById("radar-enemy-dot");
    this.operatorHud = document.getElementById("operator-comms-hud");
    this.operatorTextEl = document.getElementById("operator-comms-text");
    if (this.operatorHud) {
      this.operatorHud.onclick = () => this.stopOperatorBriefing();
    }
    this.syncRadarSize();
  }

  private renderRadarMap(): void {
    const canvas = this.radarMapCanvas;
    const layout = this.world?.layout;
    if (!canvas || !layout) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const citySpanX = layout.cols * layout.cellSize;
    const citySpanZ = layout.rows * layout.cellSize;
    const maxSpan = Math.max(citySpanX, citySpanZ);
    this.radarPxPerM = Math.min(DEFAULT_RADAR_PX_PER_M, (RADAR_CANVAS_SIZE * 0.86) / Math.max(1, maxSpan));
    this.radarWorldCenterZ = layout.originZ - (layout.rows - 1) * layout.cellSize * 0.5;

    const half = RADAR_CANVAS_SIZE * 0.5;
    const toX = (wx: number) => half - wx * this.radarPxPerM;
    const toY = (wz: number) => half + (wz - this.radarWorldCenterZ) * this.radarPxPerM;

    if (layout.hasHarbor) {
      ctx.fillStyle = "#071326";
      ctx.fillRect(0, 0, RADAR_CANVAS_SIZE, RADAR_CANVAS_SIZE);

      const seawallY = toY(SEAWALL_Z);
      const rampY = toY(HARBOR_RAMP_START_Z);
      ctx.fillStyle = "#0f233c";
      ctx.fillRect(0, seawallY, RADAR_CANVAS_SIZE, Math.max(1, rampY - seawallY));

      ctx.fillStyle = "#111827";
      ctx.fillRect(0, 0, RADAR_CANVAS_SIZE, seawallY);
    } else {
      ctx.fillStyle = "#16241b";
      ctx.fillRect(0, 0, RADAR_CANVAS_SIZE, RADAR_CANVAS_SIZE);
    }

    ctx.fillStyle = "#283548";
    const cellPx = layout.cellSize * this.radarPxPerM;
    for (let r = 0; r < layout.rows; r++) {
      for (let c = 0; c < layout.cols; c++) {
        if (layout.grid[r][c] !== 1) continue;
        const cx = layout.originX + c * layout.cellSize;
        const cz = layout.originZ - r * layout.cellSize;
        ctx.fillRect(
          toX(cx + layout.cellSize * 0.5),
          toY(cz - layout.cellSize * 0.5),
          cellPx + 0.5,
          cellPx + 0.5
        );
      }
    }

    if (layout.hasHarbor) {
      const seawallY = toY(SEAWALL_Z);
      ctx.fillStyle = "#64748b";
      ctx.fillRect(0, seawallY - 1, RADAR_CANVAS_SIZE, 2);
    }

    ctx.fillStyle = "#475569";
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1;
    for (const b of layout.buildings) {
      if (b.destroyed) continue;
      const rx = toX(b.cx + b.halfW);
      const ry = toY(b.cz - b.halfD);
      const rw = b.width * this.radarPxPerM;
      const rh = b.depth * this.radarPxPerM;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));
    }
  }

  private updateRadarHud(
    player: ICharacter,
    botChar: ICharacter | undefined,
    camRight: Vector3,
    camForward: Vector3
  ): void {
    const mapEl = this.radarMapCanvas;
    if (mapEl) {
      const half = RADAR_CANVAS_SIZE * 0.5;
      const pxc = half - player.position.x * this.radarPxPerM;
      const pyc = half + (player.position.z - this.radarWorldCenterZ) * this.radarPxPerM;
      const theta = Math.atan2(camForward.x, -camForward.z);
      mapEl.style.transform = `rotate(${theta.toFixed(4)}rad) translate3d(${(-pxc).toFixed(1)}px, ${(-pyc).toFixed(1)}px, 0)`;
    }

    const enemyDot = this.radarEnemyDot;
    if (!enemyDot) return;
    if (!botChar || !this.combat || this.combat.botHp <= 0) {
      if (enemyDot.style.display !== "none") enemyDot.style.display = "none";
      return;
    }

    const dx = botChar.position.x - player.position.x;
    const dz = botChar.position.z - player.position.z;
    let sx = (dx * camRight.x + dz * camRight.z) * this.radarPxPerM;
    let sy = -(dx * camForward.x + dz * camForward.z) * this.radarPxPerM;
    const dist = Math.hypot(sx, sy);
    if (dist > this.radarRadiusPx) {
      const clampScale = this.radarRadiusPx / dist;
      sx *= clampScale;
      sy *= clampScale;
    }
    enemyDot.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
    if (enemyDot.style.display !== "block") enemyDot.style.display = "block";
  }

  private updateSearchLight(player: ICharacter): void {
    if (this.searchLights.length === 0) return;

    const yaw = player.rotation.y;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = fz;
    const rz = -fx;

    // Twin left/right shoulder spotlights projecting strictly forward like flashlights
    for (let i = 0; i < this.searchLights.length; i++) {
      const sign = i === 0 ? -1 : 1;
      const spot = this.searchLights[i];
      spot.position.set(
        player.position.x + rx * (9.0 * sign) + fx * 6.0,
        player.position.y + 62.0,
        player.position.z + rz * (9.0 * sign) + fz * 6.0
      );
      spot.direction.set(fx, -0.14, fz).normalize();
    }
  }

  private finishAerialDrop(player: ICharacter): void {
    this.preferredRadius = DEFAULT_TPS_RADIUS;
    this.cameraTrauma = 0;
    this.cameraOccluded = false;
    this.springBlocked = false;
    this.cameraTransitionTimer = 0;
    this.camera.alpha = Math.PI / 2;
    this.camera.beta = DEFAULT_TPS_BETA;
    this.camera.radius = DEFAULT_TPS_RADIUS;
    this.baseCameraTarget.set(player.position.x - BACK_OFFSET_RIGHT, player.position.y + BACK_PIVOT_UP, player.position.z);
    this.camera.target.copyFrom(this.baseCameraTarget);
    // Keep aerialDrop lights/meshes disabled until screen dispose so frozen city materials never rebind
    this.completedDrop = this.aerialDrop;
    this.aerialDrop = null;
    document.body.classList.remove("cinematic-intro");
    this.camera.attachControl(this.canvas, true);
    this.syncCombatHud();
    this.startOperatorBriefing();
  }

  private startOperatorBriefing(): void {
    const hud = this.operatorHud;
    const textEl = this.operatorTextEl;
    if (!hud || !textEl) return;

    this.stopOperatorBriefing();
    textEl.textContent = "";
    hud.classList.add("is-visible", "is-typing");

    let idx = 0;
    const typeNext = (): void => {
      if (!this.operatorHud || !this.operatorTextEl) return;
      idx++;
      this.operatorTextEl.textContent = OPERATOR_MISSION_TEXT.slice(0, idx);
      if (idx >= OPERATOR_MISSION_TEXT.length) {
        this.operatorTypeTimer = null;
        this.operatorHud.classList.remove("is-typing");
        // Keep card visible long enough to read naturally (~5.5s after typing finishes)
        this.operatorHideTimer = window.setTimeout(() => {
          this.stopOperatorBriefing();
        }, 5500);
        return;
      }
      const ch = OPERATOR_MISSION_TEXT[idx - 1];
      const delay = ch === "." ? 260 : ch === "," ? 140 : 28;
      this.operatorTypeTimer = window.setTimeout(typeNext, delay);
    };
    this.operatorTypeTimer = window.setTimeout(typeNext, 260);
  }

  private stopOperatorBriefing(): void {
    if (this.operatorTypeTimer !== null) {
      window.clearTimeout(this.operatorTypeTimer);
      this.operatorTypeTimer = null;
    }
    if (this.operatorHideTimer !== null) {
      window.clearTimeout(this.operatorHideTimer);
      this.operatorHideTimer = null;
    }
    this.operatorHud?.classList.remove("is-visible", "is-typing");
  }

  private setPaused(paused: boolean): void {
    if (this.combat?.matchResult !== "playing" && paused) return;
    this.isPaused = paused;
    if (!paused) this.showPauseControls(false);
    if (this.pauseBackdrop) {
      this.pauseBackdrop.hidden = !paused;
    }
    if (this.pauseModal) {
      this.pauseModal.style.display = paused ? "block" : "none";
    }
    const btnPause = document.getElementById("btn-pause-arena");
    btnPause?.classList.toggle("active", paused);
  }

  private showPauseControls(show: boolean): void {
    this.pauseModal?.classList.toggle("is-controls", show);
    if (this.pauseMainView) this.pauseMainView.hidden = show;
    if (this.pauseControlsView) this.pauseControlsView.hidden = !show;
    if (show) {
      this.renderPauseControls(this.characterManager.activeId);
    }
  }

  private renderPauseControls(charId: CharacterId): void {
    const subEl = document.getElementById("pause-controls-sub");
    if (subEl) subEl.textContent = charId === "obsidian" ? "Obsidian Fury" : "Gipsy Danger";
    if (!this.pauseControlsList) return;
    const spec = JAEGER_CONTROL_SPECS[charId];
    this.pauseControlsList.innerHTML = spec.rows
      .map(
        (r) =>
          `<div class="pause-ctrl-item"><span class="pause-ctrl-key">${r.key}</span><span class="pause-ctrl-action">${r.action}</span></div>`
      )
      .join("");
  }

  private syncControlsHud(charId: CharacterId): void {
    const spec = JAEGER_CONTROL_SPECS[charId];
    const armEl = document.getElementById("pc-key-arm-sub");
    const fireEl = document.getElementById("pc-key-fire-sub");
    const fireBox = document.getElementById("pc-key-fire-box");
    const meleeEl = document.getElementById("pc-key-melee-sub");
    if (armEl) armEl.textContent = spec.armSub;
    if (meleeEl) meleeEl.textContent = spec.meleeSub;
    if (fireBox) fireBox.style.display = spec.fireSub ? "flex" : "none";
    if (fireEl && spec.fireSub) fireEl.textContent = spec.fireSub;
    this.pcControlsHud?.classList.toggle("is-hidden", !this.isPcKeysVisible);
    const btnToggleKeys = document.getElementById("btn-toggle-keys");
    if (btnToggleKeys) {
      btnToggleKeys.textContent = this.isPcKeysVisible ? "Show Controls: ON" : "Show Controls: OFF";
    }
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
        if (collapsed) this.renderRadarMap();
        this.cameraTrauma = Math.min(1.9, this.cameraTrauma + (collapsed ? 0.70 : 0.25));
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
      if (res?.collapsed) this.renderRadarMap();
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

    if (snap.playerMana !== this.lastPlayerMana) {
      this.lastPlayerMana = snap.playerMana;
      const manaPct = Math.max(0, Math.min(1, snap.playerMana / snap.playerMaxMana));
      if (this.playerManaFill) this.playerManaFill.style.transform = `scaleX(${manaPct.toFixed(4)})`;
      this.playerHpHud?.classList.toggle("low-mana", !snap.playerManaReady);
    }

    if (snap.botHp !== this.lastBotHp) {
      this.lastBotHp = snap.botHp;
      const pct = Math.max(0, Math.min(1, snap.botHp / snap.botMaxHp));
      if (this.enemyHpFill) this.enemyHpFill.style.transform = `scaleX(${pct.toFixed(4)})`;
    }

    if (snap.matchResult !== this.lastMatchResult) {
      this.lastMatchResult = snap.matchResult;
      if (snap.matchResult === "playing") {
        if (this.matchBackdrop) this.matchBackdrop.hidden = true;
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
        if (this.matchBackdrop) this.matchBackdrop.hidden = false;
        if (this.matchModal) {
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
      this.stopOperatorBriefing();
      this.world?.dispose();
      this.world = await HarborWorld.createAsync(this.scene, this.cityMap);
      this.renderRadarMap();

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
      this.lastPlayerMana = -1;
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
      this.startOperatorBriefing();
    } finally {
      this.isResetting = false;
    }
  }

  public dispose(): void {
    this.stopOperatorBriefing();
    if (this.operatorHud) this.operatorHud.onclick = null;
    document.body.classList.remove("cinematic-intro");
    if (this.resizeObserver) {
      this.engine.onResizeObservable.remove(this.resizeObserver);
      this.resizeObserver = null;
    }
    if (this.pauseKeyHandler) {
      window.removeEventListener("keydown", this.pauseKeyHandler);
      this.pauseKeyHandler = null;
    }
    for (const id of [
      "btn-char-gipsy",
      "btn-char-obsidian",
      "btn-idle",
      "btn-walk",
      "btn-turn",
      "btn-punch",
      "btn-skip-intro",
      "btn-next-fight",
      "btn-exit-arena",
      "btn-pause-arena",
      "btn-pause-continue",
      "btn-pause-controls",
      "btn-pause-controls-back",
      "btn-pause-hangar",
      "btn-toggle-keys",
    ]) {
      const el = document.getElementById(id);
      if (el) el.onclick = null;
    }
    unmountScreenSlots();
    this.aerialDrop?.dispose();
    this.aerialDrop = null;
    this.completedDrop?.dispose();
    this.completedDrop = null;
    if (this.enemyBot) {
      this.enemyBot.bot.dispose?.();
      this.enemyBot = null;
    }
    this.characterManager.dispose();
    if (this.world) {
      this.world.dispose();
      this.world = null;
    }
    for (const spot of this.searchLights) spot.dispose();
    this.searchLights = [];
    this.heroLight?.dispose();
    this.stormSky?.dispose();
    this.stormSky = null;
    this.scene.dispose();
  }
}
