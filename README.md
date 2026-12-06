# Aether

**Aether (`v2.0.0`)** is a modern **Adobe After Effects CEP extension** (`com.aether.panel`) built to speed up motion design, AMV/editing workflows, curve easing, AI frame interpolation, audio beat workflows, asset management, and encrypted project sharing inside one responsive panel.

---

## Features

### `WORKSPACE`

#### Layers
* **9-Point Anchor Point:** Reposition anchor points cleanly across shapes, text, solids, and footage without shifting layer position.
* **Comp Tools:** Individual or Group (`Shift`) **Precompose**, **Decomp** (preserving layer order, timing, stretch, parenting, and track mattes), **Trim** comp to layers, and proportional **Fit to Comp** (Fill / Contain).
* **Create Layer:** One-click duration- & transform-matched **Null**, **Text**, **Solid**, **Adjustment**, **Shape**, **Light**, and **Camera** layers (click = parented to selected source, `Shift+Click` = unparented), plus **Properties** to open native Layer/Light/Camera Settings dialogs.
* **Timeline Utils:** **Sequence**, **Invert Order**, **Copy / Paste FX**, and **Batch Rename** (or `Shift` Rename by Effects).
* **Align & Distribute:** 6-way align (to **Composition** or **Selection**) and 6-way distribute with true comp-space bounds across parented chains.

#### Motion — Curve Engine
* **Interactive Bezier Editor:** Real-time auto-fit viewport for overshoot/bounce curves, centered adjustable grid (`0.05`–`0.50`, reset to `0.25` via `FIT`), proximity **Grid Snapping**, **Lock Handles**, **Mirror**, **Undo / Redo**, **Read** from keyframes, and live **Motion Preview**.
* **Preset Libraries & Favorites:** Unified **Presets** & **Favorites** tabs with **+ Library** creation, accordion expand/collapse, double-click folder view, active library save targeting, and 14 built-in curves (`Ease In`, `Ease Out`, `Ease In Out`, `Linear`, `Bounce`, `Elastic`, `Back In`, `Back Out`, `Smooth`, `Silk`, `Expo In`, `Expo Out`, `Punch`, `Overshoot`).
* **Flow & Library Import/Export:** Import **Flow (`.flow`)**, **`.aethercurves`**, **`.json`**, and CSS `cubic-bezier(...)` presets directly into organized libraries, and export `.aethercurves` libraries.
* **Interpolation Modes:** Apply curves as **Bezier**, **Influence**, **Velocity**, or **Linear**.

#### Text
* **Character & Paragraph Studio:** Edit font family/style, size, leading, tracking, kerning, fill/stroke, caps, faux bold/italic, alignment, indents, and spacing with live browser preview.
* **Font Management:** Scans After Effects + Windows fonts, supports drag-and-drop batch `.ttf`/`.otf`/`.ttc`/`.woff` installation into Windows User Fonts, and batch font export.

#### Project, Downloader, Preview & Asset Library
* **Comp & Tools:** Live active-comp & project layer counters (`L` / `T`), resolution presets (`1080p`, `4K`, `9:16`, `1:1`), **Disable / Enable FX** toggle, **Lock Subject (Comp Center)** proportional ROI centering, **Organize**, **Clean Unused**, **Purge Cache**, **Junk Cleaner**, and **Render Queue** actions.
* **Image Paster & Media Downloader + Preview:** Clipboard image paste directly into AE, URL media/audio downloader (`yt-dlp` / HLS / direct streams) with multi-slot **Preview** trimmer, In/Out loop playback, and auto-import.
* **Asset Library:** Built-in local file browser with `Grid` / `List` views, hover video scrubbing, audio waveform previews, folder history navigation, file operations, and direct AE footage / `.ffx` preset import.

#### Share
* **1-to-1 P2P Transfer:** Encrypted token pairing (Cloudflare Tunnel / LAN) to send media, presets, or full relinked `.aep` project bundles between editors.

---

### `A.I TOOLS`

#### Video AI
* **Dead Frame Remover:** Duplicate/static frame cleanup with Time Remap keyframing, pan compensation, interactive **Subject ROI**, and optional **EdgeTAM AI Track**.
* **AI Interpolation:** Local **RIFE** GPU (ONNX DirectML) frame interpolation (`2X`–`16X`, `DEDUP`, `SCENE`, `SLOWMO`, ProRes 422 / MP4).
* **Depth & Normal Maps:** Streaming AI Depth Map (`16-bit`/`8-bit`, Invert, Temporal Smooth) and Normal Map (`Soft`/`Med`/`Sharp`, Flip Y) generation via ONNX and PyTorch backends.
* **Smart Roto:** Interactive `+ Keep` / `− Remove` subject matting and tracking using **EdgeTAM ONNX** and **ISNet-Anime 1024P** with ProRes 4444 RGBA or Luma Matte Auto Track Matte import.

#### Audio AI
* **Beat Markers:** Audio waveform analyzer with `ALL` / `KICK` / `SNR` sensitivity filtering, native beat marker placement, **Snap**, and **Seq Beats**.
* **Voice Isolation:** `MUSIC` (Kim Vocal 2 MDX-Net) / `NOISY SCENE` (NSNet2) stem separation with `ORIG` / `VOCAL` preview playback and direct AE import.

#### Color AI Studio
* **Palettes, Harmonies & Extractors:** 24+ curated palettes, gradients, brand & solid swatches, HCL smart generator, K-means image/comp color extractor, WCAG contrast checker, Viénot color-blindness simulator, and direct AE Fill/Gradient/Palette Null application.

---

### Customization
* **Themes & Glass:** 6 surface themes (`Obsidian`, `Midnight`, `OLED Void`, `Graphite`, `Night Plum`, `Deep Pine`), 8 accent colors, toggleable frosted glass, custom image/video backgrounds, and vector or dot-matrix icon styles.
* **Quick Reload:** Built-in **`Refresh Aether v2.0.0`** entry in After Effects' panel menu (`≡`).

---

## Requirements & Compatibility

* **Host:** Adobe After Effects 2020 (`17.0`) or newer (`CSXS 9.0+`, Node.js enabled)
* **Core Runtime (for AI & Media Tools):** Installed via the Aether installer (`core_location.json` pointing to `%LOCALAPPDATA%\Aether` or `C:\ProgramData\Aether` with Python, FFmpeg, and ONNX models).
