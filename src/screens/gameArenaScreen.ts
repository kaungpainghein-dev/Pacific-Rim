import { Scene } from "@babylonjs/core/scene";
import type { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3, Color3, Color4 } from "@babylonjs/core/Maths/math";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";

import { GipsyDanger } from "../characters/jaegers/gipsyDanger/model";
import { createHarborWorld, HarborWorld } from "../world/harborWorld";
import type { IGameScreen, ScreenId } from "./types";

export class GameArenaScreen implements IGameScreen {
  public readonly id: ScreenId = "game";
  public readonly scene: Scene;

  private engine: Engine;
  private canvas: HTMLCanvasElement;
  private camera!: ArcRotateCamera;
  private player: GipsyDanger | null = null;
  private world: HarborWorld | null = null;

  // Camera trauma shake state
  private cameraTrauma: number = 0;
  private readonly baseCameraTarget: Vector3 = new Vector3(0, 42, 0);

  // Active keyboard tracking
  private keysDown: Set<string> = new Set();
  private keydownHandler?: (ev: KeyboardEvent) => void;
  private keyupHandler?: (ev: KeyboardEvent) => void;
  private blurHandler?: () => void;

  constructor(engine: Engine, canvas: HTMLCanvasElement) {
    this.engine = engine;
    this.canvas = canvas;
    this.scene = new Scene(this.engine);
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
    await this.loadPlayer();
    this.initInputs();
  }

  public update(deltaTime: number): void {
    if (this.world) {
      this.world.update(deltaTime);
    }

    if (this.player) {
      const camRight = this.getCameraRight();
      const camForward = new Vector3(-camRight.z, 0, camRight.x);

      const moveDir = new Vector3(0, 0, 0);
      if (this.keysDown.has("keyw") || this.keysDown.has("w") || this.keysDown.has("arrowup")) {
        moveDir.addInPlace(camForward); // Away from camera (into the screen)
      }
      if (this.keysDown.has("keys") || this.keysDown.has("s") || this.keysDown.has("arrowdown")) {
        moveDir.subtractInPlace(camForward); // Toward camera (out of the screen)
      }
      if (this.keysDown.has("keya") || this.keysDown.has("a") || this.keysDown.has("arrowleft")) {
        moveDir.subtractInPlace(camRight); // Camera's left
      }
      if (this.keysDown.has("keyd") || this.keysDown.has("d") || this.keysDown.has("arrowright")) {
        moveDir.addInPlace(camRight); // Camera's right
      }

      this.player.move(moveDir, deltaTime);
      this.player.update(deltaTime);

      // Camera smoothly tracks Gipsy Danger's torso/chest height
      this.baseCameraTarget.set(
        this.player.position.x,
        this.player.position.y + 42,
        this.player.position.z
      );
    }

    // Camera trauma shake decay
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

  private triggerCameraDodge(screenDir: -1 | 1): void {
    if (!this.player) return;
    const camRight = this.getCameraRight();
    const yaw = this.player.meshes[0].rotation.y;
    const gipsyRightX = -Math.cos(yaw);
    const gipsyRightZ = Math.sin(yaw);
    const sign: -1 | 1 = (camRight.x * gipsyRightX + camRight.z * gipsyRightZ) >= 0 ? 1 : -1;
    this.player.triggerDodge((screenDir * sign) as -1 | 1);
  }

  private initCamera(): void {
    // Dynamic Third-Person combat camera trailing Gipsy Danger
    this.camera = new ArcRotateCamera("arenaCamera", -Math.PI / 2, Math.PI / 2.5, 140, new Vector3(0, 38, 0), this.scene);
    this.camera.attachControl(this.canvas, true);
    // Remove default camera keyboard controls so WASD/Arrow keys do not fight mouse orbital drag
    this.camera.inputs.removeByType("ArcRotateCameraKeyboardMoveInput");
    this.camera.lowerRadiusLimit = 50;
    this.camera.upperRadiusLimit = 400;
    this.camera.minZ = 1.0;
    this.camera.maxZ = 5000;
  }

  private initLighting(): void {
    this.scene.createDefaultEnvironment({
      createSkybox: false,
      createGround: false,
    });
    // Cut default IBL wash so metallic armor holds crisp dark contrast
    this.scene.environmentIntensity = 0.45;

    // Dark moody ocean ambient light (low fill so shadows stay deep)
    const ambientLight = new HemisphericLight("arenaAmbient", new Vector3(0, 1, 0), this.scene);
    ambientLight.intensity = 0.35;
    ambientLight.diffuse = new Color3(0.28, 0.45, 0.75);
    ambientLight.groundColor = new Color3(0.03, 0.05, 0.10);

    // City harbor rim fill (cool atmospheric blue, zero yellow glare)
    const harborFill = new DirectionalLight("harborFill", new Vector3(0.4, 0.2, -0.6).normalize(), this.scene);
    harborFill.position = new Vector3(-100, 20, 100);
    harborFill.intensity = 0.55;
    harborFill.diffuse = new Color3(0.25, 0.45, 0.70);

    // Moonlight key — crisp rim/armor highlights without blowing out water
    const moonLight = new DirectionalLight("moonLight", new Vector3(-0.5, -1, 0.7).normalize(), this.scene);
    moonLight.position = new Vector3(100, 200, -100);
    moonLight.intensity = 1.25;
    moonLight.diffuse = new Color3(0.60, 0.78, 0.98);

    // Controlled HDR bloom — tight kernel, restrained intensity
    const glow = new GlowLayer("plasmaGlow", this.scene, {
      mainTextureFixedSize: 512,
      blurKernelSize: 24,
    });
    glow.intensity = 1.15;
  }

  private async loadPlayer(): Promise<void> {
    const badge = document.getElementById("status-badge");
    const stats = document.getElementById("model-stats");

    if (badge) badge.textContent = "Deploying Gipsy Danger...";

    try {
      this.player = await GipsyDanger.load(this.scene, {
        onProgress: (pct) => {
          if (badge) badge.textContent = `Deploying ${pct}%`;
        },
      });

      this.camera.setTarget(this.baseCameraTarget.clone());

      // Footstep water ripples and stride camera tremor
      this.player.animator.onFootstepImpact = (foot: "left" | "right") => {
        const footBone = foot === "left" ? this.player?.rig.bones.lFoot : this.player?.rig.bones.rFoot;
        const footPos = (footBone && this.player?.meshes[0])
          ? footBone.getAbsolutePosition(this.player.meshes[0])
          : new Vector3(foot === "left" ? -4 : 4, 0, 0);

        this.world?.triggerWaterRipple(footPos, 1.0);
        this.cameraTrauma = Math.min(1.5, this.cameraTrauma + 0.68);
      };

      // Heavy punch impact shockwave and camera impulse
      this.player.animator.onPunchImpact = () => {
        const yaw = this.player?.meshes[0].rotation.y ?? 0;
        const forwardX = -Math.sin(yaw);
        const forwardZ = -Math.cos(yaw);
        const shockwavePos = new Vector3(
          (this.player?.position.x ?? 0) + forwardX * 8,
          0,
          (this.player?.position.z ?? 0) + forwardZ * 8
        );
        this.world?.triggerWaterRipple(shockwavePos, 2.5);
        this.cameraTrauma = Math.min(2.0, this.cameraTrauma + 1.1);
      };

      // Plasma Beam discharge recoil shake and harbor water impact ripple
      this.player.onPlasmaBeamFire = (muzzlePos: Vector3, aimDir: Vector3) => {
        this.cameraTrauma = Math.min(2.2, this.cameraTrauma + 1.35);
        if (aimDir.y < -0.02 && muzzlePos.y > 0) {
          const hitDist = Math.min(240, muzzlePos.y / -aimDir.y);
          const impactPos = muzzlePos.add(aimDir.scale(hitDist));
          this.world?.triggerWaterRipple(impactPos, 3.0);
        }
      };

      if (badge) {
        badge.textContent = "COMBAT READY";
        badge.style.background = "rgba(14, 165, 233, 0.2)";
        badge.style.color = "#38bdf8";
      }
      if (stats) {
        stats.innerHTML = `
          Mode: <b style="color: #38bdf8;">Battle Arena</b> | Zone: <b>Hong Kong Harbor</b><br/>
          Combatant: <b>Gipsy Danger</b> (Mark-3)<br/>
          Status: <b>Weapons Armed // Ready for Kaiju</b>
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
    const btnIdle = document.getElementById("btn-idle");
    const btnWalk = document.getElementById("btn-walk");
    const btnTurn = document.getElementById("btn-turn");
    const btnPunch = document.getElementById("btn-punch");

    const setMode = (mode: "idle" | "walk" | "turn") => {
      if (this.player && !this.player.isAttacking) {
        this.player.setMode(mode);
        if (mode === "turn") this.player.animator.setTurnDirection(1);
        btnIdle?.classList.toggle("active", mode === "idle");
        btnWalk?.classList.toggle("active", mode === "walk");
        btnTurn?.classList.toggle("active", mode === "turn");
      }
    };

    if (btnIdle) btnIdle.onclick = () => setMode("idle");
    if (btnWalk) btnWalk.onclick = () => setMode("walk");
    if (btnTurn) btnTurn.onclick = () => setMode("turn");
    if (btnPunch) btnPunch.onclick = () => this.player?.triggerAttack();

    this.keydownHandler = (ev: KeyboardEvent) => {
      const code = ev.code.toLowerCase();
      const key = ev.key.toLowerCase();
      this.keysDown.add(code);
      this.keysDown.add(key);

      if (code === "space" || key === " ") {
        ev.preventDefault();
        this.player?.triggerAttack();
      }
      if (!ev.repeat) {
        if (code === "keye" || key === "e") {
          this.player?.togglePlasmaMode();
        }
        const fHeld = this.keysDown.has("keyf") || this.keysDown.has("f");
        const aHeld = this.keysDown.has("keya") || this.keysDown.has("a") || this.keysDown.has("arrowleft");
        const dHeld = this.keysDown.has("keyd") || this.keysDown.has("d") || this.keysDown.has("arrowright");
        if (fHeld && (code === "keya" || key === "a" || key === "arrowleft")) {
          this.triggerCameraDodge(-1);
        } else if (fHeld && (code === "keyd" || key === "d" || key === "arrowright")) {
          this.triggerCameraDodge(1);
        } else if ((code === "keyf" || key === "f") && aHeld !== dHeld) {
          this.triggerCameraDodge(aHeld ? -1 : 1);
        }
      }
      if (key === "1") setMode("idle");
      if (key === "2") setMode("walk");
      if (key === "3") setMode("turn");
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

    this.blurHandler = () => {
      this.keysDown.clear();
      if (this.player) this.player.setGuard(false);
    };

    window.addEventListener("keydown", this.keydownHandler);
    window.addEventListener("keyup", this.keyupHandler);
    window.addEventListener("blur", this.blurHandler);
  }

  public dispose(): void {
    if (this.keydownHandler) window.removeEventListener("keydown", this.keydownHandler);
    if (this.keyupHandler) window.removeEventListener("keyup", this.keyupHandler);
    if (this.blurHandler) window.removeEventListener("blur", this.blurHandler);
    if (this.world) {
      this.world.dispose();
      this.world = null;
    }
    this.scene.dispose();
  }
}
