# Aether

**Aether (`v2.0.0`)** is a modern **Adobe After Effects CEP extension** (`com.aether.panel`) built to speed up motion design, AMV/editing workflows, curve easing, AI frame interpolation, audio beat workflows, asset management, and encrypted project sharing inside one responsive panel.

---

## Features

### `WORKSPACE`

#### Layers
* **9-Point Anchor Point:** Reposition anchor points cleanly across shapes, text, solids, and footage without shifting layer position.
* **Comp Tools:** Individual or Group (`Shift`) **Precompose**, **Decomp** (preserving layer order, timing, stretch, parenting, and track mattes), **Trim** comp to layers, and proportional **Fit to Comp** (Fill / Contain).
* **Create Layer:** One-click duration- & transform-matched **Null**, **Text**, **Solid**, **Adjustment**, **Shape**, **Light**, and **Camera** layers (click = parented, `Shift+Click` = unparented), plus **Properties** to open native Layer/Light/Camera Settings dialogs.
* **Timeline Utils:** **Sequence**, **Invert Order**, **Copy / Paste FX**, and **Batch Rename** (or `Shift` Rename by Effects).
* **Align & Distribute:** 6-way align (to **Composition** or **Selection**) and 6-way distribute with true comp-space bounds across parented chains.

#### Motion — Curve Engine
* **Interactive Bezier Editor:** Real-time auto-fit viewport for overshoot/bounce curves, centered adjustable grid (`0.05`–`0.50`, reset to `0.25` via `FIT`), proximity **Grid Snapping**, **Lock Handles**, **Mirror**, **Undo / Redo**, **Read** from keyframes, and live **Motion Preview**.
* **Preset Libraries & Favorites:** Unified **Presets** & **Favorites** tabs with **+ Library** creation, accordion expand/collapse, double-click folder view, active library save targeting, and 14 built-in curves (`Ease In`, `Ease Out`, `Ease In Out`, `Linear`, `Bounce`, `Elastic`, `Back In`, `Back Out`, `Smooth`, `Silk`, `Expo In`, `Expo Out`, `Punch`, `Overshoot`).
* **Flow & Library Import/Export:** Import **Flow (`.flow`)**, **`.aethercurves`**, **`.json`**, and CSS `cubic-bezier(...)` presets directly into organized libraries, and export `.aethercurves` libraries.
* **Interpolation Modes:** Apply curves as **Bezier**, **Influence**, **Velocity**, or **Linear**.

#### Project & Asset Library
* **Comp & Tools:** Live active-comp & project layer counters (`L` / `T`), resolution presets (`1080p`, `4K`, `9:16`, `1:1`), **Disable / Enable FX** toggle, **Lock Subject (Comp Center)** proportional ROI centering, **Organize**, **Clean Unused**, **Purge Cache**, and **Render Queue** actions.
* **Image Paster & Media Downloader:** Clipboard image paste directly into AE and URL media/audio downloader with timeline trim and auto-import.
* **Asset Library:** Built-in local file browser with `Grid` / `List` views, hover video scrubbing, audio waveform previews, folder history navigation, file operations, and direct AE footage / `.ffx` preset import.

#### Share
* **1-to-1 P2P Transfer:** Encrypted token pairing (Cloudflare Tunnel / LAN) to send media, presets, or full relinked `.aep` project bundles between editors.

---

### `A.I TOOLS`

#### Video AI
* **AI Interpolation:** Local **RIFE Pro 4.9** GPU (ONNX DirectML) frame interpolation (`2X`–`16X`, `DEDUP`, `SCENE`, `AUTO TR`, ProRes 422 / MP4).
* **Dead Frame Remover:** Duplicate/static frame cleanup with Time Remap keyframing and interactive **Subject ROI** selection.

#### Audio AI
* **Beat Markers:** Audio waveform analyzer with `ALL` / `KICK` / `SNR` sensitivity filtering, native beat marker placement, **Snap**, and **Seq Beats**.
* **Voice Isolation:** `MUSIC` / `NOISY SCENE` stem separation with `ORIG` / `VOCAL` preview playback and direct AE import.

---

### Customization
* **Themes & Glass:** 6 surface themes (`Obsidian`, `Midnight`, `OLED Void`, `Graphite`, `Night Plum`, `Deep Pine`), 8 accent colors, toggleable frosted glass, custom image/video backgrounds, and vector or dot-matrix icon styles.
* **Quick Reload:** Built-in **`Refresh Aether v2.0.0`** entry in After Effects' panel menu (`≡`).

---

## Requirements & Compatibility

* **Host:** Adobe After Effects 2020 (`17.0`) or newer (`CSXS 9.0+`, Node.js enabled)
* **Core Runtime (for AI & Media Tools):** Installed via the Aether installer (`core_location.json` pointing to `%LOCALAPPDATA%\Aether` or `C:\ProgramData\Aether` with Python, FFmpeg, and ONNX models).
