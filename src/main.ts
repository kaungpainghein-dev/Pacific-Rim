import { Engine } from "@babylonjs/core/Engines/engine";
import "@babylonjs/loaders/glTF";

import type { IGameLaunchOptions, IGameScreen, ScreenId } from "./screens/types";
import { DevSandboxScreen } from "./screens/devScreen/devScreen";
import { GameArenaScreen } from "./screens/gameScreen/gameScreen";
import { HangarScreen } from "./screens/hangarScreen/hangarScreen";
import {
  ArrowShrinkIcon,
  FullScreenIcon,
  PauseIcon,
  SidebarLeftIcon,
} from "@hugeicons/core-free-icons";
import { getGraphicsPreset, hideLoadingScreen, mountSharedUi, renderHugeIcon, setLoadingProgress, showLoadingScreen } from "./ui/sharedUi";
import { getCityMapConfig } from "./world/maps/cityMaps";

class PacificRimApp {
  private canvas: HTMLCanvasElement;
  private engine: Engine;
  private currentScreen: IGameScreen | null = null;
  private isSwitching: boolean = false;

  constructor() {
    mountSharedUi();
    this.canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    this.engine = new Engine(this.canvas, false, {
      alpha: false,
      preserveDrawingBuffer: false,
      stencil: false,
      powerPreference: "high-performance",
    });

    this.initUI();
    this.initHotkeys();

    // Default screen from URL query param ?mode=dev, ?mode=game, or ?mode=hangar (defaults to hangar)
    const urlParams = new URLSearchParams(window.location.search);
    const modeParam = urlParams.get("mode");
    const initialMode: ScreenId =
      modeParam === "game" ? "game" : modeParam === "dev" ? "dev" : "hangar";
    this.switchScreen(initialMode);

    this.engine.runRenderLoop(() => {
      const screen = this.currentScreen;
      if (!screen || screen.scene.isDisposed) return;
      // Cap deltaTime so first-time shader compilation or tab switches never skip animations
      const dt = Math.min(0.05, this.engine.getDeltaTime() / 1000.0);
      screen.update(dt);
      if (!screen.scene.isDisposed && screen.scene.activeCamera) {
        screen.scene.render();
      }
    });

    window.addEventListener("resize", () => {
      this.engine.resize();
    });
    window.visualViewport?.addEventListener("resize", () => {
      this.engine.resize();
    });
  }

  public async switchScreen(screenId: ScreenId, options?: IGameLaunchOptions): Promise<void> {
    if (this.isSwitching) return;
    if (this.currentScreen?.id === screenId && !options) return;

    this.isSwitching = true;
    const isInitialLoad = this.currentScreen === null;
    if (isInitialLoad || screenId === "game") {
      const targetName = getCityMapConfig(options?.sectorId).name;
      showLoadingScreen(screenId === "game" ? `Deploying to ${targetName}...` : "Initializing Hangar...");
    }

    try {
      // 1. Dispose previous active screen and free WebGL resources
      if (this.currentScreen) {
        this.currentScreen.dispose();
        this.currentScreen = null;
      }

      // 2. Instantiate and initialize target screen
      let nextScreen: IGameScreen;
      if (screenId === "hangar") {
        nextScreen = new HangarScreen(
          this.engine,
          this.canvas,
          (charId, sectorId) => void this.switchScreen("game", { charId, sectorId, deployIntro: true }),
          () => void this.switchScreen("dev")
        );
      } else if (screenId === "game") {
        nextScreen = new GameArenaScreen(
          this.engine,
          this.canvas,
          () => void this.switchScreen("hangar"),
          options?.charId,
          options?.deployIntro,
          options?.sectorId
        );
      } else {
        nextScreen = new DevSandboxScreen(this.engine, this.canvas);
      }

      await nextScreen.init();
      this.currentScreen = nextScreen;
      this.updateUI(screenId);
      setLoadingProgress(100, "Ready");
    } finally {
      this.isSwitching = false;
      hideLoadingScreen();
      // Fade back in once the newly initialized screen is active
      const fadeEl = document.getElementById("screen-fade");
      if (fadeEl && fadeEl.style.opacity !== "0") {
        requestAnimationFrame(() => {
          fadeEl.style.transition = "opacity 0.45s ease";
          fadeEl.style.opacity = "0";
        });
      }
    }
  }

  private initUI(): void {
    const btnHangar = document.getElementById("btn-screen-hangar");
    const btnDev = document.getElementById("btn-screen-dev");
    const btnToggleSidebar = document.getElementById("btn-toggle-sidebar");
    const btnFullscreen = document.getElementById("btn-fullscreen");
    const uiOverlay = document.getElementById("ui-overlay");
    const mobileMq = window.matchMedia("(max-width: 746px), ((hover: none) and (pointer: coarse) and (max-width: 1024px))");
    let lockedMobileForFs = false;

    const isMobileLayout = () => mobileMq.matches || lockedMobileForFs;

    const syncToggleLabel = () => {
      if (!uiOverlay || !btnToggleSidebar) return;
      document.body.classList.toggle("mobile-layout", isMobileLayout());
      this.engine.setHardwareScalingLevel(getGraphicsPreset() === "low" ? 1.25 : 1);
      const isVisible = isMobileLayout()
        ? uiOverlay.classList.contains("mobile-open")
        : !uiOverlay.classList.contains("collapsed");
      const label = isVisible ? "Hide Panel" : "Show Panel";
      btnToggleSidebar.innerHTML = `${renderHugeIcon(SidebarLeftIcon, 14, "ui-btn-icon")}<span>${label}</span>`;
    };
    const btnPauseArena = document.getElementById("btn-pause-arena");
    if (btnPauseArena) {
      btnPauseArena.innerHTML = `${renderHugeIcon(PauseIcon, 14, "ui-btn-icon")}<span>Pause</span>`;
    }

    btnHangar?.addEventListener("click", () => this.switchScreen("hangar"));
    btnDev?.addEventListener("click", () => this.switchScreen("dev"));
    btnToggleSidebar?.addEventListener("click", () => {
      if (!uiOverlay) return;
      if (isMobileLayout()) {
        uiOverlay.classList.toggle("mobile-open");
      } else {
        uiOverlay.classList.toggle("collapsed");
      }
      syncToggleLabel();
      this.engine.resize();
    });
    mobileMq.addEventListener("change", () => {
      uiOverlay?.classList.remove("mobile-open");
      syncToggleLabel();
      this.engine.resize();
    });
    syncToggleLabel();

    if (btnFullscreen) {
      const root = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const canFs = Boolean(root.requestFullscreen || root.webkitRequestFullscreen);
      if (!canFs) {
        btnFullscreen.style.display = "none";
      } else {
        const syncFsUi = () => {
          const isFs = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
          if (!isFs) lockedMobileForFs = false;
          btnFullscreen.classList.toggle("active", isFs);
          btnFullscreen.innerHTML = renderHugeIcon(isFs ? ArrowShrinkIcon : FullScreenIcon, 15, "ui-btn-icon");
          btnFullscreen.title = isFs ? "Exit Fullscreen" : "Enter Fullscreen";
          btnFullscreen.setAttribute("aria-label", isFs ? "Exit Fullscreen" : "Enter Fullscreen");
          syncToggleLabel();
          this.engine.resize();
        };
        btnFullscreen.innerHTML = renderHugeIcon(FullScreenIcon, 15, "ui-btn-icon");
        btnFullscreen.addEventListener("click", () => {
          const isFs = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
          if (isFs) {
            void (document.exitFullscreen ? document.exitFullscreen() : doc.webkitExitFullscreen?.());
          } else {
            // Preserve mobile controls if fullscreen is triggered while in mobile view (portrait->landscape or DevTools)
            lockedMobileForFs = mobileMq.matches;
            const req = root.requestFullscreen ? root.requestFullscreen() : root.webkitRequestFullscreen?.();
            void Promise.resolve(req).catch(() => {
              lockedMobileForFs = false;
            });
          }
        });
        document.addEventListener("fullscreenchange", syncFsUi);
        document.addEventListener("webkitfullscreenchange", syncFsUi);
      }
    }
  }

  private updateUI(activeId: ScreenId): void {
    const btnHangar = document.getElementById("btn-screen-hangar");
    const btnDev = document.getElementById("btn-screen-dev");
    const uiOverlay = document.getElementById("ui-overlay");
    const btnToggleSidebar = document.getElementById("btn-toggle-sidebar");

    document.body.classList.toggle("hangar-mode", activeId === "hangar");
    document.body.classList.toggle("game-mode", activeId === "game");
    btnHangar?.classList.toggle("active", activeId === "hangar");
    btnDev?.classList.toggle("active", activeId === "dev");
    this.engine.resize();
    if (uiOverlay?.classList.contains("mobile-open")) {
      uiOverlay.classList.remove("mobile-open");
      if (btnToggleSidebar && document.body.classList.contains("mobile-layout")) {
        btnToggleSidebar.textContent = "Show Panel";
      }
    }
  }

  private initHotkeys(): void {
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "F1") {
        ev.preventDefault();
        const nextId: ScreenId = this.currentScreen?.id === "dev" ? "hangar" : "dev";
        this.switchScreen(nextId);
      }
    });
  }
}

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", () => {
    new PacificRimApp();
  });
} else {
  new PacificRimApp();
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}
