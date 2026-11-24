# Agent Operating Constraints & Engineering Protocols

This document establishes strict, non-negotiable operational boundaries and technical rules for any agent working on the Pacific Rim project.

---

## 1. Absolute Ban on Inspecting `node_modules`
- **Zero Directory Traversals:** Never execute searches (`grep`, `Select-String`, `find`, `findstr`), file listings, or recursive file system lookups that touch, traverse, or include `node_modules/`.
- **Context Protection:** Reading or searching `node_modules` floods the context window with thousands of lines of third-party bundle code, wasting tokens and polluting memory.
- **API Resolution:** Derive all framework APIs, types, and signatures from project source files (`src/`), standard engine documentation, or minimal top-level imports. Never attempt to read internal library implementations.

---

## 2. Trust the 3D Model: Zero Modification & Zero Binary Inspection of `.glb` Files
- **Asset Integrity is Sacred:** Never attempt to read, hex-dump, slice, decode, or edit `.glb` or any 3D binary asset files directly via scripts, shell commands, or hex editors.
- **Model Trust Assumption:** The 3D model (`gipsy_danger.glb` and any future assets) is verified, valid, and fully functional in standard 3D authoring tools and viewers (Blender, glTF Viewer, Sketchfab).
- **Sole Responsibility:** Your task is strictly limited to importing the asset using standard Babylon.js loading APIs (`SceneLoader.ImportMeshAsync` / `SceneLoader.AppendAsync`) and controlling it via high-level engine constructs.
- **No Asset Blame:** If a model does not render, does not skin properly, or disappears, the defect lies entirely within the engine configuration, camera setup, shader settings, or procedural bone manipulation code—**never** in the model binary. Do not modify the asset file under any circumstances.

---

## 3. Strict Ban on Git Commands
- **No Git Usage:** Git is not used or managed by the agent in this repository.
- **Forbidden Commands:** Never run `git status`, `git diff`, `git commit`, `git checkout`, `git branch`, `git add`, or any git-related CLI tooling.
- **File Tracking:** Rely solely on direct file reads/writes in the workspace root and `src/`.

---

## 4. Syntax & Type Checking: Use `npm run lint`, Never `build`
- **No Build For Syntax Checks:** Never run `npm run build` or `vite build` to verify syntax or check for compilation errors. Full production bundling is slow, heavy, and wasteful for iteration.
- **Use Linting:** Always use `npm run lint` (or targeted TypeScript compiler checks like `tsc --noEmit`) to validate types and syntax.
- **Speed & Economy:** Keep checks lightweight, instant, and scoped directly to TypeScript verification.

---

## 5. Environment & Dependency Management Rules
- **Use Standard NPM Commands to Query Dependencies:** If you need to check installed packages or versions, run the native CLI command directly (e.g., `npm list --depth=0` or `npm list <package>`). Never use `findstr`, `grep`, or file scans to search for packages or modules—it kills time, degrades performance, and floods the terminal.
- **No Manual Edits to Package Dependencies:** Never inject or alter dependencies or version numbers by manually rewriting `package.json`. All dependency installations or removals must be executed exclusively through standard `npm` command-line invocations.
- **Pristine Vite & Build Config:** Do not overwrite or inject custom bundler plugins or server overrides unless explicitly instructed by the user.

---

## 6. Model Loading & Skeleton Hygiene (Babylon.js Specifics)
- **Do Not Force Experimental Skinning Flags:** Do not enable `skeleton.useTextureToStoreBoneMatrices = true` unless verified compatible; forcing float texture bone matrix storage causes vertex shader collapse and renders skinned meshes invisible in standard WebGL contexts.
- **Maintain Natural glTF Node Hierarchy:** Do not unparent root nodes (`__root__`, `Object_4`) or invert coordinate spaces manually. Let Babylon's glTF loader maintain its internal scene graph.
- **Verify Static Rest Pose Before Procedural Animation:** Always ensure the imported model renders visibly and cleanly in its base rest pose before activating frame-by-frame procedural bone rotations.
