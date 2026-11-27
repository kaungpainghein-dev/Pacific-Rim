# Pacific Rim 3D — System Architecture & Design Specifications

## 1. Executive Summary

This project is a 3D Pacific Rim web combat experience built with **Babylon.js (v9)**, **vanilla TypeScript**, and **Vite**.

The core engineering focus is delivering heavyweight **~80–88 meter bipedal Jaeger combat** through **100% procedural skeletal animation** (zero baked animation tracks), paired with a decoupled **character registry**, **destructible Hong Kong Harbor city arena**, **A\* street-grid AI**, and a **profile-driven combat & collision subsystem**.

---

## 2. High-Level Architectural Diagram

```mermaid
graph TD
    App["src/main.ts (PacificRimApp)<br/>Engine Host, Screen Router & Sidebar Toggle"]

    subgraph ScreenLayer ["Screen Layer (src/screens/)"]
        IScreen["IGameScreen Interface"]
        DevScreen["DevSandboxScreen<br/>Animation & VFX Inspection Hangar"]
        GameScreen["GameArenaScreen<br/>Hong Kong Harbor Battle Arena"]
    end

    subgraph CharacterLayer ["Character Registry & Entities (src/characters/)"]
        CharMgr["CharacterManager<br/>Input, Registry & GlowLayer Wiring"]
        IChar["ICharacter & ICharacterAnimator"]
        Gipsy["GipsyDanger (model, rig, animator, animations, plasmaVfx)"]
        Obsidian["ObsidianFury (model, rig, animator, animations, obsidianVfx)"]
    end

    subgraph CombatLayer ["Combat & Collision (src/combat/)"]
        CombatSys["CombatSystem<br/>HP, Melee/Beam/Missile Hits & Separation"]
        Profiles["COMBAT_PROFILES<br/>Per-Character Stats & Damage Table"]
    end

    subgraph WorldLayer ["Harbor & Destructible City (src/world/)"]
        Harbor["HarborWorld<br/>Staged Loader & Damage Host"]
        Layout["CityLayout (0=Building, 1=Road, 2=Plaza)"]
        Grid["CityGridManager<br/>Full-Width Ramp, Roads & Sidewalks"]
        Skyline["SkylineManager<br/>thinInstance Towers & Collapse Pool"]
        Traffic["TrafficManager & WaterRippleManager"]
    end

    subgraph AILayer ["AI Navigation & Tactics (src/ai/)"]
        Bot["JaegerBotController<br/>Radar, Patrol, Chase & Guard/Dodge"]
        Nav["cityNav.ts<br/>Live Grid A* & Building LOS"]
    end

    App --> IScreen
    IScreen --> DevScreen
    IScreen --> GameScreen

    DevScreen --> CharMgr
    GameScreen --> CharMgr
    GameScreen --> CombatSys
    GameScreen --> Harbor
    GameScreen --> Bot

    CharMgr --> IChar
    IChar --> Gipsy
    IChar --> Obsidian

    CombatSys --> Profiles
    Harbor --> Layout
    Harbor --> Grid
    Harbor --> Skyline
    Harbor --> Traffic
    Bot --> Nav
    Nav --> Layout
```

---

## 3. Directory & Folder Structure

```
PacificRimProject/
├── public/
│   ├── gipsy_danger.glb
│   └── assets/
│       ├── gipsy_danger.glb                # Gipsy Danger glTF asset
│       └── obsidian_fury_cinematic.glb     # Obsidian Fury glTF asset (87 bones)
├── src/
│   ├── main.ts                             # Engine host, screen router, sidebar collapse
│   ├── screens/
│   │   ├── types.ts                        # IGameScreen interface & FPS detector
│   │   ├── devSandboxScreen.ts             # Orbital animation/VFX inspection sandbox
│   │   └── gameArenaScreen.ts              # Harbor Battle Arena, TPS cam, combat HUD
│   ├── characters/
│   │   ├── common/types.ts                 # Shared ICharacter & ICharacterAnimator contracts
│   │   ├── characterManager.ts             # Central CHARACTER_REGISTRY, input & GlowLayer hook
│   │   └── jaegers/
│   │       ├── gipsyDanger/
│   │       │   ├── model.ts                # GipsyDanger loader, locomotion & plasma hooks
│   │       │   ├── modelMetaData.ts        # GLB mesh names & weapon IDs
│   │       │   ├── meshMerger.ts           # Static/rigged mesh batching on load
│   │       │   ├── rig.ts                  # Bone mapping & TransformNode rest-pose cache
│   │       │   ├── animator.ts             # State machine & snapshot cross-fader
│   │       │   ├── vfx/plasmaVfx.ts        # I-19 Plasmacaster arcs, vents & dynamic beam
│   │       │   └── animations/             # Pure kinematic modules (idle, walk, run,
│   │       │                               # sideWalk, turn, punch, guard, dodge, plasma)
│   │       └── obsidianFury/
│   │           ├── model.ts                # ObsidianFury loader, orange vent emissive mask
│   │           ├── modelMetaData.ts        # Bone names & finger curl specs
│   │           ├── rig.ts                  # Puppet skeleton mapping & leg/arm helpers
│   │           ├── animator.ts             # State machine & phase-preserving transitions
│   │           ├── vfx/obsidianVfx.ts      # Barrel glows, pooled missiles & smoke/fire bursts
│   │           └── animations/             # Pure kinematic modules (idle, walk, run,
│   │                                       # sideWalk, turn, guard, dodge, swordCombo, shoulderMissile)
│   ├── combat/
│   │   ├── types.ts                        # ICharacterCombatProfile & ICombatSnapshot
│   │   ├── combatProfiles.ts               # Per-character HP, radii, & damage balance
│   │   └── combatSystem.ts                 # Damage, guard/i-frames, beam/missile & body collision
│   ├── world/
│   │   ├── types.ts                        # Harbor elevation, grid cell size & world contract
│   │   ├── cityLayout.ts                   # Uniform 13x10 grid generator & 3D collision queries
│   │   ├── cityGrid.ts                     # Full-width harbor slope, sidewalks, roads & beacons
│   │   ├── skyline.ts                      # thinInstance towers, rubble & pooled collapse FX
│   │   ├── traffic.ts                      # Grid-aligned parked Hong Kong taxis & sedans
│   │   ├── waterRipples.ts                 # Pooled expanding water shockwave rings
│   │   └── harborWorld.ts                  # Async staged world builder & destruction host
│   └── ai/
│       ├── cityNav.ts                      # Live grid A*, line-of-sight & dodge side checks
│       └── jaegerBot.ts                    # Enemy Jaeger AI (patrol, chase, guard, dodge, attack)
├── index.html                              # Side-dock layout, player/enemy HP HUD, KO modal
├── package.json                            # Babylon.js v9, TypeScript, Vite
├── tsconfig.json                           # Strict TypeScript options
└── vite.config.ts                          # Vite config
```

---

## 4. Key Architectural Choices & Rationale

### 1. Screen Management (`src/screens/`) & Side-Dock Layout
- `DevSandboxScreen` and `GameArenaScreen` isolate scene setup, lighting, cameras, and disposal behind `IGameScreen`.
- `index.html` places `#ui-overlay` in a collapsible left sidebar (`Hide Panel` / `Show Panel`) beside `#viewport-wrap` so DOM panels avoid overlapping the WebGL canvas unless floating HUD overlays (`#player-hp-hud`, `#enemy-hp-hud`, `#plasma-reticle`) are active.

### 2. Central Character Registry (`src/characters/characterManager.ts`)
- `CHARACTER_REGISTRY` encapsulates asset loading, combat event hooks (`onFootstep`, `onMeleeImpact`, `onRangedFire`), and character-specific control bindings behind `ICharacter`.
- Both `DevSandboxScreen` and `GameArenaScreen` (player + AI bot) instantiate Jaegers through `CharacterManager` without character-specific boilerplate.

### 3. Direct `TransformNode` Quaternion Kinematics (`rig.ts`, `animations/*.ts`)
- For glTF skeletons, Babylon evaluates `TransformNode` transforms into `Bone` matrices every frame. Both `GipsyDangerRig` and `ObsidianFuryRig` drive `node.rotationQuaternion` additively against cached rest quaternions:
  $$\mathbf{Q}_{\text{final}} = \mathbf{Q}_{\text{rest}} \times \mathbf{Q}_{\text{delta}}$$
- Each animation (`idle`, `walk`, `run`, `sideWalk`, `turn`, `guard`, `dodge`, `punch` / `swordCombo`, `plasma` / `shoulderMissile`) is an isolated pure evaluator function. Animators capture bone snapshots (`capturePoseSnapshot` / `blendFromSnapshot`) on state changes and preserve stride phase across `walk <-> run`.

### 4. Full-Width Harbor Slope, Uniform City Grid & Destructible Skyline (`src/world/`)
- **Full-width harbor ramp (`cityGrid.ts`):** A continuous `1200 m` concrete ramp rises from `SEABED_Y = 0` (`Z = -10 m`) to `SEAWALL_DECK_Y = 14 m` (`Z = -45 m`), letting Jaegers climb ashore anywhere along `X`.
- **Uniform 2D city grid (`cityLayout.ts`):** Uses a `13×10` grid (`GRID_CELL_SIZE = 56.0 m`) where `1` = uniform avenue (`row % 3 === 0 || col % 3 === 0`), `0` = building cell, and `2` = open walkable plaza lot when a `2×2` block spawns `1` or `2` towers instead of `4`.
- **Smooth sliding & destruction (`skyline.ts`, `harborWorld.ts`):** Movement resolves circle-vs-AABB push-out against intact `0` buildings; melee shockwaves, Gipsy's first-impact-clamped plasma beam (`620 m`), and swept missile impacts damage and collapse towers via `thinInstanceBufferUpdated("matrix")`, pooled collapse proxies, and thin-instanced rubble slabs.

### 5. Profile-Driven Combat & Closest-Hit Collision (`src/combat/`)
- `COMBAT_PROFILES` stores per-character `maxHp`, body/hit radii, heights, melee/ranged damages, and `meleeGuardFactor` (`0.35`, reducing guarded melee hits by 65%).
- Ranged beams and swept missile segments (`prevPos -> currPos`) evaluate opposing Jaegers, buildings, and sloped/water terrain by smallest hit distance so cover shields Jaegers and explosions spawn cleanly at the exact 3D impact point.
- `resolveJaegerCollision` applies symmetric horizontal separation between player and bot, then re-clamps both positions against buildings and harbor slope via `getGroundElevation`.

### 6. Targeted `GlowLayer` & Pooled VFX
- `GlowLayer` uses `setExcludedByDefault(true)` with `mainTextureFixedSize: 128` and `blurKernelSize: 12`. Both `GipsyDanger.getGlowMeshes()` and `ObsidianFury.getGlowMeshes()` register VFX meshes **and** armor meshes (so armor writes depth into `GlowLayer`, preventing enemy glow from bleeding through silhouettes while blooming Gipsy's plasma/lights and Obsidian's orange vent mask).
- Smoke/fireball missile explosions, dust collapse clouds, and water ripples use fixed preallocated mesh pools with zero per-frame allocations.

---

## 5. Controls & Interaction Matrix

| Action | Keyboard | UI Button | Screen Context |
|---|---|---|---|
| **Switch Screen** | **`F1`** | `DEV SANDBOX` / `BATTLE ARENA` | Global |
| **Toggle Side Panel** | — | `Hide Panel` / `Show Panel` | Global |
| **Move & Turn** | **`W, A, S, D` / Arrows** | — | Both screens |
| **Toggle Walk / Run** | **`Q`** | `Run (5)` (Dev only) | Both screens |
| **Sidestep Dodge** | **`F + A / D`** | — | Both screens |
| **Guard (65% Melee Block)** | **`Hold G`** | `Guard (G)` (Dev only) | Both screens |
| **Melee Attack** | **`Space`** | `Punch` / `Sword Combo` | Both screens |
| **Arm / Disarm Ranged** | **`E`** | `Plasma` / `Pods` (Dev only) | Both screens |
| **Fire Ranged** | **`R`** (or **`Space`** if armed) | `Fire` (Dev only) | Both screens |
| **Pose Loops** | **`1` Idle, `2` Walk, `3` Turn, `4` Strafe, `5` Run** | Mode buttons | Dev Sandbox (`1–3` also in Arena) |
| **Orbit / Zoom Camera** | **`L-Click + Drag`** / **Scroll** | — | Both screens |
| **Rematch / Exit on KO** | — | `Next fight` / `Exit` | Battle Arena KO modal |
