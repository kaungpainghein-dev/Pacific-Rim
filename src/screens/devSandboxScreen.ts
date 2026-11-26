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

import { GipsyDanger } from "../characters/jaegers/gipsyDanger/model";
import { createFpsDetector, type IGameScreen, type ScreenId } from "./types";

export class DevSandboxScreen implements IGameScreen {
  public readonly id: ScreenId = "dev";
  public readonly scene: Scene;

  private engine: Engine;
  private canvas: HTMLCanvasElement;
  private camera!: ArcRotateCamera;
  private player: GipsyDanger | null = null;
  private cameraTrauma: number = 0;
  private readonly baseCameraTarget: Vector3 = new Vector3(0, 44, 0);
  private readonly updateFps: (deltaTime: number) => void;

  // Clean listener cleanup on dispose
  private keysDown: Set<string> = new Set();
  private keydownHandler?: (ev: KeyboardEvent) => void;
  private keyupHandler?: (ev: KeyboardEvent) => void;

  constructor(engine: Engine, canvas: HTMLCanvasElement) {
    this.engine = engine;
    this.canvas = canvas;
    this.updateFps = createFpsDetector(this.engine);
    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.05, 0.07, 0.12, 1.0);
  }

  public async init(): Promise<void> {
    this.initCamera();
    this.initLighting();
    this.initEnvironment();
    await this.loadModel();
    this.initInputs();
  }

  public update(deltaTime: number): void {
    this.updateFps(deltaTime);
    if (this.player) {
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

  private initCamera(): void {
    // 360-degree orbital inspection camera framed on Gipsy Danger center (~44m)
    this.camera = new ArcRotateCamera("camera", -Math.PI / 2, Math.PI / 2.3, 130, new Vector3(0, 44, 0), this.scene);
    this.camera.attachControl(this.canvas, true);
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

    // Optical HDR bloom for Plasma Cannon core, concentric rings, and beam
    const glow = new GlowLayer("plasmaGlow", this.scene, {
      mainTextureFixedSize: 256,
      blurKernelSize: 20,
    });
    glow.intensity = 1.45;
  }

  private initEnvironment(): void {
    // Hangar tarmac ground floor
    const ground = MeshBuilder.CreateGround("ground", { width: 400, height: 400, subdivisions: 2 }, this.scene);
    const groundMat = new StandardMaterial("groundMat", this.scene);
    groundMat.diffuseColor = new Color3(0.12, 0.16, 0.22);
    groundMat.specularColor = new Color3(0.06, 0.06, 0.08);
    groundMat.roughness = 0.85;
    ground.material = groundMat;

    // Center circular launch silo platform
    const platform = MeshBuilder.CreateCylinder("siloPlatform", { diameter: 100, height: 0.4, tessellation: 64 }, this.scene);
    platform.position.y = 0.2;
    const platformMat = new StandardMaterial("platformMat", this.scene);
    platformMat.diffuseColor = new Color3(0.08, 0.12, 0.18);
    platformMat.emissiveColor = new Color3(0.1, 0.35, 0.7);
    platformMat.wireframe = true;
    platform.material = platformMat;
  }

  private async loadModel(): Promise<void> {
    const badge = document.getElementById("status-badge");
    const stats = document.getElementById("model-stats");

    if (badge) badge.textContent = "Loading Gipsy Danger...";

    try {
      this.player = await GipsyDanger.load(this.scene, {
        onProgress: (pct) => {
          if (badge) badge.textContent = `Downloading ${pct}%`;
        },
      });

      this.camera.zoomOn(this.player.meshes, true);
      this.camera.radius = 130;

      this.player.animator.onFootstepImpact = () => {
        this.cameraTrauma = Math.min(1.5, this.cameraTrauma + 0.68);
      };
      this.player.animator.onPunchImpact = () => {
        this.cameraTrauma = Math.min(2.0, this.cameraTrauma + 1.1);
      };
      this.player.onPlasmaBeamFire = () => {
        this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 1.35);
      };

      if (badge) {
        badge.textContent = "ONLINE // READY";
        badge.style.background = "rgba(34, 197, 94, 0.2)";
        badge.style.color = "#4ade80";
      }
      if (stats) {
        stats.innerHTML = `
          Height: <b>88.0m</b> | Width: <b>45.0m</b><br/>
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
    }
  }

  private initInputs(): void {
    const btnIdle = document.getElementById("btn-idle");
    const btnWalk = document.getElementById("btn-walk");
    const btnTurn = document.getElementById("btn-turn");
    const btnPunch = document.getElementById("btn-punch");
    const btnInspector = document.getElementById("btn-inspector");

    let devTurnDir = 1;
    const setMode = (mode: "idle" | "walk" | "turn") => {
      if (this.player) {
        if (mode === "turn") {
          if (this.player.mode === "turn") {
            devTurnDir = -devTurnDir;
          }
          this.player.setMode(mode);
          this.player.animator.setTurnDirection(devTurnDir);
          if (btnTurn) btnTurn.textContent = devTurnDir > 0 ? "Turn Right (3)" : "Turn Left (3)";
        } else {
          this.player.setMode(mode);
          if (btnTurn) btnTurn.textContent = "Turn (3)";
        }
      }
      btnIdle?.classList.toggle("active", mode === "idle");
      btnWalk?.classList.toggle("active", mode === "walk");
      btnTurn?.classList.toggle("active", mode === "turn");
    };

    if (btnIdle) btnIdle.onclick = () => setMode("idle");
    if (btnWalk) btnWalk.onclick = () => setMode("walk");
    if (btnTurn) btnTurn.onclick = () => setMode("turn");
    if (btnPunch) btnPunch.onclick = () => this.player?.triggerAttack();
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

      if (ev.key === "1") setMode("idle");
      if (ev.key === "2") setMode("walk");
      if (ev.key === "3") setMode("turn");
      if (ev.code === "Space") {
        ev.preventDefault();
        this.player?.triggerAttack();
      }
      if (!ev.repeat) {
        if (code === "keye" || key === "e") {
          this.player?.togglePlasmaMode();
        }
        const fHeld = this.keysDown.has("keyf") || this.keysDown.has("f");
        const aHeld = this.keysDown.has("keya") || this.keysDown.has("a");
        const dHeld = this.keysDown.has("keyd") || this.keysDown.has("d");
        if (fHeld && (code === "keya" || key === "a")) {
          this.player?.triggerDodge(-1);
        } else if (fHeld && (code === "keyd" || key === "d")) {
          this.player?.triggerDodge(1);
        } else if ((code === "keyf" || key === "f") && aHeld !== dHeld) {
          this.player?.triggerDodge(aHeld ? -1 : 1);
        }
      }
      if (key === "g") {
        this.player?.setGuard(true);
      }
    };

    this.keyupHandler = (ev: KeyboardEvent) => {
      const code = ev.code.toLowerCase();
      const key = ev.key.toLowerCase();
      this.keysDown.delete(code);
      this.keysDown.delete(key);
      if (key === "g") {
        this.player?.setGuard(false);
      }
    };

    window.addEventListener("keydown", this.keydownHandler);
    window.addEventListener("keyup", this.keyupHandler);
  }

  public dispose(): void {
    if (this.keydownHandler) window.removeEventListener("keydown", this.keydownHandler);
    if (this.keyupHandler) window.removeEventListener("keyup", this.keyupHandler);
    if (Inspector.IsVisible) Inspector.Hide();
    const btnInspector = document.getElementById("btn-inspector");
    if (btnInspector) {
      btnInspector.onclick = null;
      btnInspector.classList.remove("active");
    }
    this.scene.dispose();
  }
}
