import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3, Color4, Vector3 } from "@babylonjs/core/Maths/math";
import { getGraphicsPreset } from "../ui/sharedUi";

/**
 * Procedural night skybox: 2K starry sky dome, cratered Moon + halo, and drifting storm clouds.
 */
export class StormSky {
  private readonly dome: Mesh;
  private readonly moonHalo: Mesh;
  private readonly moonDisc: Mesh;
  private readonly cloudDeck: Mesh;
  private readonly cloudMat: StandardMaterial;
  private readonly mistLayers: Mesh[] = [];
  private readonly materials: StandardMaterial[] = [];
  private readonly textures: DynamicTexture[] = [];
  private readonly cloudTex: DynamicTexture;
  private readonly mistTex: DynamicTexture;
  private readonly rainEmitterPos: Vector3 = new Vector3(0, 60, 0);
  private readonly rainSystem: ParticleSystem;
  private readonly scene: Scene;
  private lightningCooldown: number = 11.0;
  private lightningTimer: number = 0;

  constructor(scene: Scene) {
    this.scene = scene;
    const skyTex = this.createStarryDomeTexture(scene);
    const dome = MeshBuilder.CreateSphere(
      "stormSkyDome",
      { diameter: 2400, segments: 20, sideOrientation: Mesh.BACKSIDE },
      scene
    );
    const domeMat = new StandardMaterial("stormSkyDomeMat", scene);
    domeMat.disableLighting = true;
    domeMat.emissiveTexture = skyTex;
    domeMat.diffuseColor = Color3.Black();
    domeMat.specularColor = Color3.Black();
    dome.material = domeMat;
    dome.applyFog = false;
    dome.isPickable = false;
    dome.freezeWorldMatrix();
    this.dome = dome;
    this.materials.push(domeMat);

    // Moon positioned high over the city horizon between cloud dome (r=1020) and star dome (r=1200)
    const moonX = 290;
    const moonY = 430;
    const moonZ = -985;

    const haloTex = this.createMoonHaloTexture(scene);
    const haloMat = new StandardMaterial("moonHaloMat", scene);
    haloMat.disableLighting = true;
    haloMat.diffuseColor = Color3.Black();
    haloMat.specularColor = Color3.Black();
    haloMat.emissiveTexture = haloTex;
    haloMat.opacityTexture = haloTex;
    haloMat.alpha = 0.72;
    haloMat.alphaMode = Constants.ALPHA_ADD;
    const moonHalo = MeshBuilder.CreatePlane("stormMoonHalo", { size: 220 }, scene);
    moonHalo.position.set(moonX, moonY, moonZ);
    moonHalo.billboardMode = Mesh.BILLBOARDMODE_ALL;
    moonHalo.material = haloMat;
    moonHalo.applyFog = false;
    moonHalo.isPickable = false;
    this.moonHalo = moonHalo;
    this.materials.push(haloMat);

    const moonTex = this.createMoonDiscTexture(scene);
    const moonMat = new StandardMaterial("stormMoonMat", scene);
    moonMat.disableLighting = true;
    moonMat.diffuseColor = Color3.Black();
    moonMat.specularColor = Color3.Black();
    moonMat.emissiveTexture = moonTex;
    moonMat.opacityTexture = moonTex;
    moonMat.alphaMode = Constants.ALPHA_COMBINE;
    const moonDisc = MeshBuilder.CreatePlane("stormMoonDisc", { size: 78 }, scene);
    moonDisc.position.set(moonX, moonY, moonZ + 2);
    moonDisc.billboardMode = Mesh.BILLBOARDMODE_ALL;
    moonDisc.material = moonMat;
    moonDisc.applyFog = false;
    moonDisc.isPickable = false;
    this.moonDisc = moonDisc;
    this.materials.push(moonMat);

    this.cloudTex = this.createCloudDeckTexture(scene);
    const cloudMat = new StandardMaterial("stormCloudMat", scene);
    cloudMat.disableLighting = true;
    cloudMat.diffuseColor = Color3.Black();
    cloudMat.specularColor = Color3.Black();
    cloudMat.emissiveTexture = this.cloudTex;
    cloudMat.opacityTexture = this.cloudTex;
    cloudMat.backFaceCulling = false;
    cloudMat.alpha = 0.55;
    cloudMat.emissiveColor = new Color3(0.26, 0.34, 0.46);
    cloudMat.alphaMode = Constants.ALPHA_COMBINE;

    // Flat overhead cloud plane eliminates equirectangular sphere pole pinching; fog dissolves its outer edge seamlessly
    const cloudDeck = MeshBuilder.CreateGround(
      "stormCloudDeck",
      { width: 3200, height: 3200, subdivisions: 1 },
      scene
    );
    cloudDeck.position.set(0, 560, -180);
    cloudDeck.material = cloudMat;
    cloudDeck.applyFog = true;
    cloudDeck.isPickable = false;
    cloudDeck.freezeWorldMatrix();
    this.cloudDeck = cloudDeck;
    this.cloudMat = cloudMat;
    this.materials.push(cloudMat);

    const isLow = getGraphicsPreset() === "low";

    // Soft low-lying sea & mid-tower mist veils drifting past Jaeger legs and skyscraper silhouettes
    this.mistTex = this.createMistVeilTexture(scene);
    const allMistSpecs = [
      { y: 17.5, z: -150, w: 980, d: 680, alpha: 0.22 },
      { y: 34.0, z: -260, w: 1050, d: 720, alpha: 0.14 },
      { y: 74.0, z: -320, w: 1180, d: 820, alpha: 0.08 },
    ];
    const mistSpecs = isLow ? allMistSpecs.slice(0, 1) : allMistSpecs;
    mistSpecs.forEach((spec, idx) => {
      const mistMat = new StandardMaterial(`harborMistMat_${idx}`, scene);
      mistMat.disableLighting = true;
      mistMat.diffuseColor = Color3.Black();
      mistMat.specularColor = Color3.Black();
      mistMat.emissiveTexture = this.mistTex;
      mistMat.opacityTexture = this.mistTex;
      mistMat.backFaceCulling = false;
      mistMat.alpha = spec.alpha;
      mistMat.alphaMode = Constants.ALPHA_COMBINE;

      const mist = MeshBuilder.CreateGround(
        `harborMistVeil_${idx}`,
        { width: spec.w, height: spec.d, subdivisions: 1 },
        scene
      );
      mist.position.set(0, spec.y, spec.z);
      mist.material = mistMat;
      mist.isPickable = false;
      mist.freezeWorldMatrix();
      this.mistLayers.push(mist);
      this.materials.push(mistMat);
    });

    // Camera-following rain volume (single draw call, angled streaks matching storm drift)
    const rainTex = this.createRainStreakTexture(scene);
    const rain = new ParticleSystem("harborRain", isLow ? 240 : 800, scene);
    rain.particleTexture = rainTex;
    rain.emitter = this.rainEmitterPos;
    rain.minEmitBox = new Vector3(-120, 48, -120);
    rain.maxEmitBox = new Vector3(120, 68, 120);
    rain.color1 = new Color4(0.68, 0.80, 0.96, 0.30);
    rain.color2 = new Color4(0.54, 0.68, 0.88, 0.22);
    rain.colorDead = new Color4(0.45, 0.58, 0.78, 0.0);
    rain.minSize = 2.6;
    rain.maxSize = 4.8;
    rain.minScaleX = 0.05;
    rain.maxScaleX = 0.09;
    rain.minScaleY = 1.0;
    rain.maxScaleY = 1.7;
    rain.minLifeTime = 0.55;
    rain.maxLifeTime = 0.95;
    rain.emitRate = isLow ? 200 : 720;
    rain.direction1 = new Vector3(18, -145, -10);
    rain.direction2 = new Vector3(26, -175, 10);
    rain.minEmitPower = 1.0;
    rain.maxEmitPower = 1.35;
    rain.updateSpeed = 0.016;
    rain.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
    rain.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    rain.start();
    this.rainSystem = rain;
  }

  public update(deltaTime: number): number {
    this.cloudTex.uOffset = (this.cloudTex.uOffset + deltaTime * 0.004) % 1;
    this.mistTex.uOffset = (this.mistTex.uOffset + deltaTime * 0.014) % 1;

    const cam = this.scene.activeCamera;
    if (cam) {
      this.rainEmitterPos.set(cam.position.x, Math.max(20, cam.position.y), cam.position.z);
    }

    // Occasional distant storm lightning flash across cloud deck & moonlight
    this.lightningCooldown -= deltaTime;
    if (this.lightningCooldown <= 0) {
      this.lightningTimer = 0.36;
      this.lightningCooldown = 14.0 + Math.random() * 10.0;
    }
    let flash = 0;
    if (this.lightningTimer > 0) {
      this.lightningTimer = Math.max(0, this.lightningTimer - deltaTime);
      const t = this.lightningTimer / 0.36;
      flash = t > 0.65 ? (t - 0.65) / 0.35 : t > 0.28 && t < 0.48 ? 0.65 : t * 0.3;
    }
    this.cloudMat.emissiveColor.set(
      0.26 + flash * 0.42,
      0.34 + flash * 0.48,
      0.46 + flash * 0.58
    );
    return flash;
  }

  private createRainStreakTexture(scene: Scene): DynamicTexture {
    const tex = new DynamicTexture("harborRainStreakTex", { width: 8, height: 64 }, scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, 8, 64);
    const grad = ctx.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0.0, "rgba(210, 228, 255, 0.0)");
    grad.addColorStop(0.25, "rgba(215, 232, 255, 0.75)");
    grad.addColorStop(0.85, "rgba(235, 244, 255, 0.95)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(2, 0, 4, 64);
    tex.update();
    tex.hasAlpha = true;
    this.textures.push(tex);
    return tex;
  }

  private createStarryDomeTexture(scene: Scene): DynamicTexture {
    const w = 2048;
    const h = 1024;
    const tex = new DynamicTexture("stormSkyDomeTex", { width: w, height: h }, scene, false);
    const ctx = tex.getContext();

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, "#02050d");
    grad.addColorStop(0.32, "#061020");
    grad.addColorStop(0.50, "#0b1a33");
    grad.addColorStop(0.60, "#0d1f3a");
    grad.addColorStop(1.0, "#050b16");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Seeded crisp stars in upper hemisphere fading near horizon haze
    let seed = 7731;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    for (let i = 0; i < 650; i++) {
      const x = rnd() * w;
      // Cover full upper hemisphere including zenith so there is no empty bald spot overhead
      const uLat = Math.acos(1 - rnd() * 0.96) / Math.PI;
      const y = uLat * h;
      const sinTheta = Math.max(0.22, Math.sin(uLat * Math.PI));
      const horizonFade = 1 - Math.max(0, (y - h * 0.30) / (h * 0.16));
      const radius = 0.6 + rnd() * 1.1;
      const alpha = (0.35 + rnd() * 0.65) * horizonFade;
      const cool = rnd() > 0.45;
      ctx.fillStyle = cool
        ? `rgba(210, 228, 255, ${alpha.toFixed(2)})`
        : `rgba(255, 248, 232, ${alpha.toFixed(2)})`;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1 / sinTheta, 1);
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // CreateSphere uses v=0 at +Y zenith when useOpenGLOrientationForUV is false, so keep invertY=false
    tex.update(false);
    tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.textures.push(tex);
    return tex;
  }

  private createMoonHaloTexture(scene: Scene): DynamicTexture {
    const tex = new DynamicTexture("moonHaloTex", 128, scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, 128, 128);
    const grad = ctx.createRadialGradient(64, 64, 12, 64, 64, 62);
    grad.addColorStop(0.0, "rgba(215, 232, 255, 0.85)");
    grad.addColorStop(0.35, "rgba(130, 175, 230, 0.36)");
    grad.addColorStop(1.0, "rgba(20, 45, 85, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    tex.update();
    tex.hasAlpha = true;
    this.textures.push(tex);
    return tex;
  }

  private createMoonDiscTexture(scene: Scene): DynamicTexture {
    const size = 256;
    const tex = new DynamicTexture("moonDiscTex", size, scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, size, size);

    const cx = size * 0.5;
    const cy = size * 0.5;
    const r = size * 0.44;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    // Base lunar surface gradient + subtle crescent shadow falloff
    const surfGrad = ctx.createRadialGradient(cx - r * 0.22, cy - r * 0.18, r * 0.1, cx, cy, r * 1.15);
    surfGrad.addColorStop(0.0, "#f5f8ff");
    surfGrad.addColorStop(0.65, "#d8e2f0");
    surfGrad.addColorStop(1.0, "#8fa2bd");
    ctx.fillStyle = surfGrad;
    ctx.fillRect(0, 0, size, size);

    // Deterministic lunar maria patches & craters
    let seed = 1945;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    for (let i = 0; i < 26; i++) {
      const mx = cx + (rnd() - 0.5) * r * 1.4;
      const my = cy + (rnd() - 0.5) * r * 1.4;
      const mr = 8 + rnd() * 26;
      const mGrad = ctx.createRadialGradient(mx, my, 2, mx, my, mr);
      const dark = rnd() > 0.35 ? "115, 132, 158" : "240, 246, 255";
      mGrad.addColorStop(0, `rgba(${dark}, 0.28)`);
      mGrad.addColorStop(1, `rgba(${dark}, 0.0)`);
      ctx.fillStyle = mGrad;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    tex.update();
    tex.hasAlpha = true;
    this.textures.push(tex);
    return tex;
  }

  private createCloudDeckTexture(scene: Scene): DynamicTexture {
    const w = 1024;
    const h = 512;
    const tex = new DynamicTexture("stormCloudDeckTex", { width: w, height: h }, scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, w, h);

    // Tileable storm cloud clusters wrapping both horizontally and vertically for the flat overhead plane
    let seed = 6104;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    for (let i = 0; i < 120; i++) {
      const cx = rnd() * w;
      const cy = rnd() * h;
      const rx = 55 + rnd() * 110;
      const ry = 35 + rnd() * 75;
      const rim = rnd() > 0.62;
      const innerColor = rim ? "42, 64, 96" : "18, 28, 48";
      const alpha = 0.24 + rnd() * 0.28;

      for (const ox of [-w, 0, w]) {
        const px = cx + ox;
        if (px + rx < 0 || px - rx > w) continue;
        for (const oy of [-h, 0, h]) {
          const py = cy + oy;
          if (py + ry < 0 || py - ry > h) continue;
          ctx.save();
          ctx.translate(px, py);
          ctx.scale(1, ry / rx);
          const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, rx);
          grad.addColorStop(0, `rgba(${innerColor}, ${alpha.toFixed(2)})`);
          grad.addColorStop(0.55, `rgba(14, 24, 44, ${(alpha * 0.62).toFixed(2)})`);
          grad.addColorStop(1, "rgba(8, 16, 30, 0.0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(0, 0, rx, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    tex.update(false);
    tex.hasAlpha = true;
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = 2;
    tex.vScale = 2;
    this.textures.push(tex);
    return tex;
  }

  private createMistVeilTexture(scene: Scene): DynamicTexture {
    const size = 256;
    const tex = new DynamicTexture("harborMistTex", size, scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, size, size);

    // Feathered storm mist puffs vanishing cleanly near edges so sheets never show hard borders
    let seed = 8842;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    const center = size * 0.5;
    for (let i = 0; i < 40; i++) {
      const cx = 42 + rnd() * (size - 84);
      const cy = 42 + rnd() * (size - 84);
      const r = 24 + rnd() * 34;
      const distEdge = Math.hypot(cx - center, cy - center) / (size * 0.45);
      if (distEdge > 0.95) continue;
      const alpha = (0.14 + rnd() * 0.18) * (1 - distEdge * 0.75);
      const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
      grad.addColorStop(0.0, `rgba(115, 148, 192, ${alpha.toFixed(2)})`);
      grad.addColorStop(0.6, `rgba(55, 86, 130, ${(alpha * 0.5).toFixed(2)})`);
      grad.addColorStop(1.0, "rgba(18, 36, 68, 0.0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    tex.update();
    tex.hasAlpha = true;
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.textures.push(tex);
    return tex;
  }

  public dispose(): void {
    this.rainSystem.stop();
    this.rainSystem.dispose(false);
    this.dome.dispose();
    this.moonHalo.dispose();
    this.moonDisc.dispose();
    this.cloudDeck.dispose();
    this.mistLayers.forEach((m) => m.dispose());
    this.materials.forEach((m) => m.dispose());
    this.textures.forEach((t) => t.dispose());
  }
}
