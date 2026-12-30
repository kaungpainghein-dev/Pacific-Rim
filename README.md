<div align="center">

<img src="public/logo/android-chrome-512x512.png" alt="Pacific Rim: Neon Breach Logo" width="128" height="128" />

# Pacific Rim: Neon Breach

A 3D browser-based Jaeger combat game set in a storm-lit Hong Kong Harbor.

<p>
  <img src="https://img.shields.io/badge/Babylon.js-BB464B?style=flat&logo=babylondotjs&logoColor=white" alt="Babylon.js" />
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-646CFF?style=flat&logo=vite&logoColor=white" alt="Vite" />
</p>

<img src="public/loadingScreen.jpeg" alt="Pacific Rim: Neon Breach" width="840" />

</div>

---

## Features

- **Playable Jaegers:** Pilot **Gipsy Danger** (Plasma Cannon & Power Punch) or **Obsidian Fury** (Dual Fire-Saws & Shoulder Missile Pods) against an AI opponent.
- **Shatterdome Hangar & Aerial Drop:** Preview Jaegers in the bay, choose a sector on the tactical map, and drop into battle via twin Chinooks (with a **Skip Intro** button).
- **Destructible Night City:** Battle across a rain-soaked Hong Kong Harbor skyline with scattered lit windows, streetlamps, wet asphalt puddles, lightning, and collapsing skyscrapers.
- **Tactical HUD & Comms:** Live radar, red health bar, regenerating blue mana bar for ranged cooldowns, and an animated **Operator** briefing card.
- **Installable PWA:** Works on desktop and mobile with touch controls and home-screen install support.

## Controls

| Key | Action |
| --- | --- |
| `WASD` / `Arrow Keys` | Move & turn |
| `Q` | Toggle sprint |
| `F` + `A/D` | Lateral dodge |
| `G` (hold) | Armored guard |
| `Space` | Melee attack / combo |
| `E` | Arm / disarm plasma cannon or missile pods |
| `R` | Fire ranged weapon (uses mana) |
| `Esc` | Pause menu |
| `F1` | Toggle Hangar / Dev Sandbox |

## Quick Start

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```

## Architecture

For the technical design — procedural skeletal animation, combat profiles, A\* navigation, and destructible city instancing — see **[Architecture.md](Architecture.md)**.
