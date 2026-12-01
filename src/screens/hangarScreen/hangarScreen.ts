import { Scene } from "@babylonjs/core/scene";
import type { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3, Color3, Color4 } from "@babylonjs/core/Maths/math";
import { Space } from "@babylonjs/core/Maths/math.axis";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import type { Material } from "@babylonjs/core/Materials/material";

import { CharacterManager, type CharacterId } from "../../characters/characterManager";
import { mountScreenSlots, unmountScreenSlots } from "../../ui/sharedUi";
import { createFpsDetector, type IGameScreen, type ScreenId } from "../types";
import { HangarBay } from "./hangarBay";
import "./hangarScreen.css";
import hangarHudHtml from "./hangarScreen.html?raw";
import sectorsJson from "./sectors.json";

const HANGAR_JAEGERS: readonly CharacterId[] = ["gipsy", "obsidian"];
const IGNITION_DURATION = 5.4;

export interface ISectorData {
  id: string;
  label: string;
  city: string;
  threat: string;
  kaiju: string;
  zone: string;
  note: string;
  xPct: number;
  yPct: number;
}

const SECTORS: readonly ISectorData[] = sectorsJson;

export class HangarScreen implements IGameScreen {
  public readonly id: ScreenId = "hangar";
  public readonly scene: Scene;

  private readonly engine: Engine;
  private readonly onDeploy: (charId: CharacterId, sectorId: string) => void;
  private readonly onBackToDev: () => void;
  private readonly characterManager: CharacterManager;
  private readonly updateFps: (deltaTime: number) => void;
  private camera!: ArcRotateCamera;
  private bay!: HangarBay;
  private glowLayer: GlowLayer | null = null;
  private ambientLight!: HemisphericLight;
  private faceKeyLight!: DirectionalLight;
  private baseEmissives = new Map<Material, Color3>();
  private fanNode: TransformNode | null = null;
  private activeCharId: CharacterId = "gipsy";
  private selectedSectorId: string = "hong-kong";
  private isMapOpen = false;
  private isIgniting = false;
  private ignitionElapsed = 0;
  private keyHandler: ((ev: KeyboardEvent) => void) | null = null;

  constructor(
    engine: Engine,
    _canvas: HTMLCanvasElement,
    onDeploy: (charId: CharacterId, sectorId: string) => void,
    onBackToDev: () => void
  ) {
    this.engine = engine;
    this.onDeploy = onDeploy;
    this.onBackToDev = onBackToDev;
    this.updateFps = createFpsDetector(this.engine);

    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.010, 0.014, 0.022, 1.0);
    this.scene.imageProcessingConfiguration.toneMappingEnabled = false;
    this.scene.imageProcessingConfiguration.contrast = 1.15;
    this.scene.imageProcessingConfiguration.exposure = 1.0;

    this.characterManager = new CharacterManager(this.scene);
  }

  public async init(): Promise<void> {
    mountScreenSlots("", hangarHudHtml);
    this.initCamera();
    this.initLighting();
    this.bay = new HangarBay(this.scene);
    this.initInputs();

    const charParam = new URLSearchParams(window.location.search).get("char");
    const initial: CharacterId = charParam === "obsidian" ? "obsidian" : "gipsy";
    await this.loadJaeger(initial);
  }

  public update(deltaTime: number): void {
    this.updateFps(deltaTime);

    let progress = 0;
    if (this.isIgniting) {
      this.ignitionElapsed += deltaTime;
      progress = Math.min(1, this.ignitionElapsed / IGNITION_DURATION);

      // Slow ease-in power-up (0.10 -> 0.54): reactor & visor ignite gradually, then hold at full power
      const rawPower = Math.max(0, Math.min(1, (progress - 0.10) / 0.44));
      const powerEase = rawPower * rawPower * (3 - 2 * rawPower);
      this.applyPowerLevel(0.04 + powerEase * 1.25);

      // Slow cubic ease-in for chest turbine RPM so heavy blades wind up gradually
      const rawSpin = Math.max(0, Math.min(1, (progress - 0.06) / 0.48));
      const spinEase = rawSpin * rawSpin * rawSpin;
      if (this.fanNode && spinEase > 0) {
        this.fanNode.rotate(Vector3.Up(), spinEase * 14.0 * deltaTime, Space.LOCAL);
      }

      // Fade smoothly to black via persistent #screen-fade so transition to Arena never flashes
      const fadeEl = document.getElementById("screen-fade");
      if (fadeEl) {
        fadeEl.style.transition = "none";
        const fade = Math.max(0, Math.min(1, (progress - 0.86) / 0.14));
        fadeEl.style.opacity = fade.toFixed(3);
      }

      if (progress >= 1) {
        this.isIgniting = false;
        const charId = this.activeCharId;
        const sectorId = this.selectedSectorId;
        // Defer screen switch out of renderLoop update() so current scene isn't disposed mid-frame
        queueMicrotask(() => this.onDeploy(charId, sectorId));
        return;
      }
    }

    this.bay.update(progress);
  }

  private initCamera(): void {
    // Fixed front-facing framing: full head + visor + upper chest/reactor, no user orbit
    this.camera = new ArcRotateCamera(
      "hangarCamera",
      -Math.PI / 2,
      Math.PI / 2.05,
      44,
      new Vector3(0, 71.5, 0),
      this.scene
    );
    this.camera.minZ = 1.0;
    this.resetCamera();
  }

  private resetCamera(): void {
    this.camera.alpha = -Math.PI / 2;
    this.camera.beta = Math.PI / 2.05;
    this.camera.radius = 44;
    this.camera.setTarget(new Vector3(0, 71.5, 0));
  }

  private initLighting(): void {
    this.scene.createDefaultEnvironment({ createSkybox: false, createGround: false });
    this.scene.environmentIntensity = 0.45;

    this.ambientLight = new HemisphericLight("hangarAmbient", new Vector3(0, 1, 0), this.scene);
    this.ambientLight.intensity = 0.55;
    this.ambientLight.diffuse = new Color3(0.68, 0.70, 0.73);
    this.ambientLight.groundColor = new Color3(0.12, 0.12, 0.13);

    // Front face/chest key light scoped exclusively to Jaeger meshes (4 active lights total in Standby)
    this.faceKeyLight = new DirectionalLight("hangarFaceKey", new Vector3(0, -0.28, 1.0).normalize(), this.scene);
    this.faceKeyLight.intensity = 1.45;
    this.faceKeyLight.diffuse = new Color3(0.96, 0.96, 0.95);
    this.faceKeyLight.setEnabled(false);

    this.glowLayer = new GlowLayer("hangarGlow", this.scene, {
      mainTextureFixedSize: 128,
      blurKernelSize: 12,
    });
    this.glowLayer.intensity = 0;
    this.glowLayer.isEnabled = false;
    this.glowLayer.setExcludedByDefault(true);
    this.characterManager.setGlowLayer(this.glowLayer);
  }

  private initInputs(): void {
    const btnPrev = document.getElementById("btn-hangar-prev");
    const btnNext = document.getElementById("btn-hangar-next");
    const btnDeploy = document.getElementById("btn-hangar-deploy");
    const btnDev = document.getElementById("btn-hangar-dev");
    const btnMapClose = document.getElementById("btn-map-close");
    const btnMapDeploy = document.getElementById("btn-map-deploy");

    if (btnPrev) btnPrev.onclick = () => void this.cycleJaeger(-1);
    if (btnNext) btnNext.onclick = () => void this.cycleJaeger(1);
    if (btnDeploy) btnDeploy.onclick = () => this.openTacticalMap();
    if (btnDev) btnDev.onclick = () => { if (!this.isIgniting) this.onBackToDev(); };
    if (btnMapClose) btnMapClose.onclick = () => this.closeTacticalMap();
    if (btnMapDeploy) btnMapDeploy.onclick = () => {
      this.closeTacticalMap();
      this.startIgnition();
    };

    this.renderSectorPins();

    this.keyHandler = (ev: KeyboardEvent) => {
      if (this.isIgniting) return;
      if (ev.key === "Escape" && this.isMapOpen) {
        this.closeTacticalMap();
        return;
      }
      if (this.isMapOpen) return;
      if (ev.key === "ArrowLeft") void this.cycleJaeger(-1);
      if (ev.key === "ArrowRight") void this.cycleJaeger(1);
    };
    window.addEventListener("keydown", this.keyHandler);
    this.selectSector(this.selectedSectorId);
  }

  private openTacticalMap(): void {
    if (this.isIgniting || this.characterManager.isLoading) return;
    this.isMapOpen = true;
    const backdrop = document.getElementById("hangar-map-backdrop");
    if (backdrop) backdrop.hidden = false;
    document.getElementById("hangar-hud")?.classList.add("is-map-open");
    this.selectSector(this.selectedSectorId);
  }

  private closeTacticalMap(): void {
    this.isMapOpen = false;
    const backdrop = document.getElementById("hangar-map-backdrop");
    if (backdrop) backdrop.hidden = true;
    document.getElementById("hangar-hud")?.classList.remove("is-map-open");
  }

  private renderSectorPins(): void {
    const layer = document.getElementById("sector-pins-layer");
    if (!layer) return;
    layer.innerHTML = "";
    for (const sector of SECTORS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sector-pin";
      btn.dataset.sector = sector.id;
      btn.style.left = `${sector.xPct}%`;
      btn.style.top = `${sector.yPct}%`;
      btn.innerHTML = `<span class="sector-marker"><span class="sector-ping"></span><span class="sector-dot"></span></span><span class="sector-label">${sector.label}</span>`;
      btn.onclick = () => this.selectSector(sector.id);
      layer.appendChild(btn);
    }
  }

  private selectSector(sectorId: string): void {
    const sector = SECTORS.find((s) => s.id === sectorId) ?? SECTORS[0];
    if (!sector) return;
    this.selectedSectorId = sector.id;
    document.querySelectorAll<HTMLButtonElement>(".sector-pin").forEach((pin) => {
      pin.classList.toggle("active", pin.dataset.sector === sector.id);
    });
    const setText = (id: string, val: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setText("briefing-threat", sector.threat);
    setText("briefing-city", sector.city);
    setText("briefing-kaiju", sector.kaiju);
    setText("briefing-zone", sector.zone);
    setText("briefing-jaeger", this.characterManager.activeDefinition.displayName.toUpperCase());
    setText("briefing-note", sector.note);
  }

  private startIgnition(): void {
    if (this.isIgniting || this.characterManager.isLoading) return;
    this.isIgniting = true;
    this.ignitionElapsed = 0;
    if (this.glowLayer) this.glowLayer.isEnabled = true;
    document.getElementById("hangar-hud")?.classList.add("is-igniting");
  }

  private async cycleJaeger(delta: -1 | 1): Promise<void> {
    if (this.isIgniting || this.characterManager.isLoading) return;
    const idx = HANGAR_JAEGERS.indexOf(this.activeCharId);
    const nextIdx = (idx + delta + HANGAR_JAEGERS.length) % HANGAR_JAEGERS.length;
    await this.loadJaeger(HANGAR_JAEGERS[nextIdx]);
  }

  private async loadJaeger(charId: CharacterId): Promise<void> {
    if (this.characterManager.isLoading) return;
    const statusEl = document.getElementById("hangar-status");
    const nameEl = document.getElementById("hangar-jaeger-name");
    const subEl = document.getElementById("hangar-jaeger-sub");
    if (statusEl) statusEl.textContent = "POWERING BAY GANTRY...";

    const hiddenMeshes: AbstractMesh[] = [];
    const meshObserver = this.scene.onNewMeshAddedObservable.add((m) => {
      if (m.isVisible) {
        m.isVisible = false;
        hiddenMeshes.push(m);
      }
    });

    // Disable faceKeyLight while swapping so an empty includedOnlyMeshes list never lights the whole hangar bay
    this.faceKeyLight.setEnabled(false);
    this.faceKeyLight.includedOnlyMeshes = [];

    try {
      this.baseEmissives.clear();
      this.fanNode = null;
      const player = await this.characterManager.loadCharacter(charId);
      this.activeCharId = charId;
      player.position.set(0, 0, 0);
      player.rotation.y = 0;
      player.update(0);
      this.fanNode = this.scene.getTransformNodeByName("Fan_05") ?? this.scene.getBoneByName("Fan_05")?.getTransformNode() ?? null;
      this.faceKeyLight.includedOnlyMeshes = [...player.meshes];
      this.faceKeyLight.setEnabled(player.meshes.length > 0);
      this.resetCamera();

      // Snapshot original emissives so Standby dims the Jaeger dark and Ignition blazes back on
      for (const m of player.meshes) {
        const mat = m.material as (Material & { emissiveColor?: Color3; maxSimultaneousLights?: number }) | null;
        if (mat) {
          if ("maxSimultaneousLights" in mat) mat.maxSimultaneousLights = 4;
          if (!this.baseEmissives.has(mat) && mat.emissiveColor) {
            this.baseEmissives.set(mat, mat.emissiveColor.clone());
          }
        }
      }
      this.applyPowerLevel(0.04);

      const def = this.characterManager.activeDefinition;
      if (nameEl) nameEl.textContent = def.displayName;
      if (subEl) subEl.textContent = `${def.subtitle} // ${def.heightM}M`;
      if (statusEl) statusEl.textContent = "SHATTERDOME // STANDBY";
    } catch (err) {
      console.error("[Hangar] Load error:", err);
      if (statusEl) statusEl.textContent = "BAY TELEMETRY ERROR";
    } finally {
      this.scene.onNewMeshAddedObservable.remove(meshObserver);
      for (const m of hiddenMeshes) m.isVisible = true;
    }
  }

  private applyPowerLevel(level: number): void {
    for (const [mat, base] of this.baseEmissives) {
      const m = mat as Material & { emissiveColor?: Color3 };
      if (m.emissiveColor) {
        m.emissiveColor.set(base.r * level, base.g * level, base.b * level);
      }
    }
    if (this.glowLayer) {
      this.glowLayer.intensity = Math.max(0, (level - 0.04) * 0.95);
    }
    const lit = Math.min(1, level);
    this.ambientLight.intensity = 0.55 + lit * 0.14;
  }

  public dispose(): void {
    if (this.keyHandler) {
      window.removeEventListener("keydown", this.keyHandler);
      this.keyHandler = null;
    }
    for (const id of [
      "btn-hangar-prev",
      "btn-hangar-next",
      "btn-hangar-deploy",
      "btn-hangar-dev",
      "btn-map-close",
      "btn-map-deploy",
    ]) {
      const el = document.getElementById(id);
      if (el) el.onclick = null;
    }
    unmountScreenSlots();
    this.bay.dispose();
    this.baseEmissives.clear();
    this.fanNode = null;
    this.characterManager.dispose();
    this.scene.dispose();
  }
}
