import "./shared.css";
import sharedSidebarHtml from "./sharedSidebar.html?raw";
import topRightHudHtml from "./topRightHud.html?raw";
import mobileControlsHtml from "./mobileControls.html?raw";
import type { CharacterId, ICharacterDefinition } from "../characters/characterManager";

export type GraphicsPreset = "high" | "low";

const GRAPHICS_PRESET_KEY = "prnb_graphics_preset";

export function getGraphicsPreset(): GraphicsPreset {
  try {
    const saved = localStorage.getItem(GRAPHICS_PRESET_KEY);
    if (saved === "high" || saved === "low") return saved;
  } catch {
    // Ignore storage access errors in restricted webviews
  }
  return document.body.classList.contains("mobile-layout") ? "low" : "high";
}

export function setGraphicsPreset(preset: GraphicsPreset): void {
  try {
    localStorage.setItem(GRAPHICS_PRESET_KEY, preset);
  } catch {
    // Ignore storage access errors in restricted webviews
  }
}

export const JAEGER_CONTROL_SPECS: Record<
  CharacterId,
  {
    armSub: string;
    fireSub: string | null;
    meleeSub: string;
    rows: readonly { key: string; action: string }[];
  }
> = {
  gipsy: {
    armSub: "Plasma",
    fireSub: "Fire",
    meleeSub: "Punch",
    rows: [
      { key: "WASD · Arrows", action: "Move" },
      { key: "Q", action: "Toggle Sprint" },
      { key: "F + Move", action: "Lateral Dodge" },
      { key: "G (Hold)", action: "Armored Guard" },
      { key: "Space", action: "Power Punch" },
      { key: "E", action: "Arm Plasma" },
      { key: "R", action: "Fire Plasma" },
      { key: "Esc", action: "Pause" },
    ],
  },
  obsidian: {
    armSub: "Missiles",
    fireSub: "Fire",
    meleeSub: "Slash",
    rows: [
      { key: "WASD · Arrows", action: "Move" },
      { key: "Q", action: "Toggle Sprint" },
      { key: "F + Move", action: "Lateral Dodge" },
      { key: "G (Hold)", action: "Dual-Blade Guard" },
      { key: "Space", action: "2-Hit Sword Combo" },
      { key: "E", action: "Open Missile Pods" },
      { key: "R", action: "Fire Missiles" },
      { key: "Esc", action: "Pause" },
    ],
  },
};

/**
 * Mounts persistent shared chrome (sidebar frame, top-right HUD, mobile controls) once without touching #renderCanvas.
 */
export function mountSharedUi(): void {
  const overlay = document.getElementById("ui-overlay");
  if (overlay && overlay.childElementCount === 0) {
    overlay.innerHTML = sharedSidebarHtml;
  }

  const viewport = document.getElementById("viewport-wrap");
  if (viewport) {
    if (!document.getElementById("top-right-hud")) {
      viewport.insertAdjacentHTML("beforeend", topRightHudHtml);
    }
    if (!document.getElementById("mobile-controls")) {
      viewport.insertAdjacentHTML("beforeend", mobileControlsHtml);
    }
    if (!document.getElementById("screen-fade")) {
      viewport.insertAdjacentHTML("beforeend", '<div id="screen-fade"></div>');
    }
  }
  if (!document.getElementById("app-loading-screen")) {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="app-loading-screen" class="is-visible" aria-live="polite">
        <div class="loading-scrim"></div>
        <div class="loading-content">
          <h1 class="loading-title">PACIFIC RIM: NEON BREACH</h1>
          <div class="loading-status-row">
            <span id="loading-label">Initializing engine...</span>
            <span id="loading-pct">0%</span>
          </div>
          <div class="loading-track"><div id="loading-fill"></div></div>
        </div>
      </div>`
    );
  }
}

export function showLoadingScreen(label: string = "Loading..."): void {
  const el = document.getElementById("app-loading-screen");
  if (!el) return;
  el.classList.add("is-visible");
  setLoadingProgress(0, label);
}

export function setLoadingProgress(pct: number, label?: string): void {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const fill = document.getElementById("loading-fill");
  const pctEl = document.getElementById("loading-pct");
  const labelEl = document.getElementById("loading-label");
  if (fill) fill.style.transform = `scaleX(${(clamped / 100).toFixed(4)})`;
  if (pctEl) pctEl.textContent = `${clamped}%`;
  if (label !== undefined && labelEl) labelEl.textContent = label;
}

export function hideLoadingScreen(): void {
  document.getElementById("app-loading-screen")?.classList.remove("is-visible");
}

export function mountScreenSlots(sidebarHtml: string, hudHtml: string = ""): void {
  const sidebarSlot = document.getElementById("screen-sidebar-slot");
  if (sidebarSlot) sidebarSlot.innerHTML = sidebarHtml;

  const hudSlot = document.getElementById("screen-hud-slot");
  if (hudSlot) hudSlot.innerHTML = hudHtml;
}

export function unmountScreenSlots(): void {
  const sidebarSlot = document.getElementById("screen-sidebar-slot");
  if (sidebarSlot) sidebarSlot.innerHTML = "";

  const hudSlot = document.getElementById("screen-hud-slot");
  if (hudSlot) hudSlot.innerHTML = "";
}

export function setCharActive(charId: CharacterId): void {
  document.getElementById("btn-char-gipsy")?.classList.toggle("active", charId === "gipsy");
  document.getElementById("btn-char-obsidian")?.classList.toggle("active", charId === "obsidian");
}

export function setJaegerHeader(def: Pick<ICharacterDefinition, "badgeIcon" | "displayName" | "subtitle">): void {
  const title = document.getElementById("jaeger-title");
  if (title) title.innerHTML = `<span>${def.badgeIcon}</span> ${def.displayName} // ${def.subtitle}`;
}

export function setStatusBadge(
  text: string,
  tone: "loading" | "ready" | "error" | "arena" = "loading"
): void {
  const badge = document.getElementById("status-badge");
  if (!badge) return;
  badge.textContent = text;
  if (tone === "ready") {
    badge.style.background = "rgba(34, 197, 94, 0.2)";
    badge.style.color = "#4ade80";
  } else if (tone === "error") {
    badge.style.background = "rgba(239, 68, 68, 0.2)";
    badge.style.color = "#f87171";
  } else if (tone === "arena") {
    badge.style.background = "rgba(14, 165, 233, 0.2)";
    badge.style.color = "#38bdf8";
  } else {
    badge.style.background = "rgba(56, 189, 248, 0.15)";
    badge.style.color = "#38bdf8";
  }
}

export type HugeIconData = ReadonlyArray<readonly [string, Record<string, string | number | undefined>]>;

export function renderHugeIcon(icon: HugeIconData, size: number = 14, className: string = ""): string {
  const body = icon
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .filter(([k, v]) => k !== "key" && v !== undefined)
        .map(([k, v]) => `${k.replace(/([A-Z])/g, "-$1").toLowerCase()}="${String(v)}"`)
        .join(" ");
      return `<${tag} ${a} />`;
    })
    .join("");
  const cls = className ? ` class="${className}"` : "";
  return `<svg${cls} viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export function setModelStats(html: string): void {
  const stats = document.getElementById("model-stats");
  if (stats) stats.innerHTML = html;
}
