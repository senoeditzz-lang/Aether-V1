# Aether V1

**Adobe After Effects CEP Panel** (`com.aether.panel`) for animation workflow automation, curve editing, RIFE GPU frame interpolation, dead-frame removal, audio beat detection/voice isolation, project/composition tools, media downloading, asset browsing, and encrypted 1-to-1 project sharing.

## Compatibility

- **Host:** Adobe After Effects 2020 (`17.0`) and newer (`AEFT [17.0,99.9]`)
- **CEP Runtime:** CSXS `9.0+` (Node.js & mixed-context enabled)

## Panel Architecture

### Top-Level Main Tabs
- **WORKSPACE**
  - **Layers:** 9-point Anchor Point mover, Precompose / Decomp / Trim / Fit-to-Comp, parent-aware Create Layer tools (`Null`, `Text`, `Solid`, `Adjust`, `Shape`, `Light`, `Camera`, `Properties`), Timeline Utils (`Sequence`, `Invert`, `Copy FX`, `Paste FX`, batch & FX-based `Rename`), and After Effects Align & Distribute (`Composition` / `Selection`).
  - **Motion:** Interactive **Curve Engine** (`Cubic-Bezier` graph editor, Read/Save/Import/Export presets, Common/Custom/Favorites libraries, Undo/Redo, Live Preview dot, Bezier / Influence / Velocity / Linear application).
  - **Project:**
    - *Comp & Tools:* Live **01 Active Comp** monitor (auto-syncing compact active comp `L` and project total `T` layer counters), presets (`1080p`, `4K`, `9:16`, `1:1`), `Disable FX` / `Enable FX` toggle, proportional subject-locked **Lock Subject (Comp Center)**, Organize/Clean/Render utilities, Image Paster, and Media Downloader (YT / HLS / direct video/audio trim & auto-import).
    - *Asset Library:* Local file browser with grid/list views, filtering (`Video`, `Audio`, `Image`, `FX`, `Other`), drag & drop, file ops, and direct AE comp/project import.
  - **Share:** Encrypted 1-to-1 token pairing (`Tunnel` or `LAN`), whole-project collection/relinking, clip & `.ffx`/media transfer.
- **A.I TOOLS**
  - **VIDEO AI:**
    - `01 AI INTERPOLATION`: RIFE Pro 4.9 ONNX GPU interpolation (`2X`–`16X`, `DEDUP`, `SCENE`, `AUTO TR`, ProRes / MP4).
    - `02 DEAD FRAME REMOVER`: Duplicate-frame detection & Time Remap keyframing with optional interactive Subject ROI selection.
  - **AUDIO AI:**
    - `01 BEAT MARKERS`: Waveform preview, sensitivity & band filtering (`ALL`, `KICK`, `SNR`), timeline markers, Snap & Seq Beats.
    - `02 VOICE ISOLATION`: Music / Noisy Scene stem separation & audio preview.

## Directory Structure

```text
com.aether.panel/
├── CSXS/manifest.xml        # CEP extension manifest
├── client/
│   ├── index.html           # Panel UI markup
│   ├── css/styles.css       # Panel styles, ColorOS glass & themes
│   └── js/                  # Panel controller, bezier, audio, interp, library, share, CSInterface
└── host/
    ├── index.jsx            # After Effects ExtendScript (ES3) host API
    ├── aether_paths.py      # Dynamic core runtime path resolution
    ├── interp_ai.py         # RIFE ONNX video interpolation backend
    ├── deadframe_ai.py      # Dead-frame detection backend
    ├── vocal_ai.py          # Voice isolation backend
    ├── media_tools.py       # Media probe / download / trim helpers
    ├── share_tools.py       # P2P share helper
    └── requirements.txt     # Python dependencies (imageio-ffmpeg, numpy, onnxruntime-directml, Pillow, yt-dlp)
```

## Development Setup

1. Clone or place `com.aether.panel` inside your After Effects CEP extensions folder:
   - Per-user: `%APPDATA%\Adobe\CEP\extensions\com.aether.panel`
   - System-wide: `C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\com.aether.panel`
2. Enable `PlayerDebugMode = "1"` under `HKEY_CURRENT_USER\Software\Adobe\CSXS.<ver>` (for unsigned CEP extensions).
3. Install Python dependencies from `host/requirements.txt` and ensure `ffmpeg.exe` + RIFE ONNX model files are available via the Aether core runtime directory (`core_location.json` / `%LOCALAPPDATA%\Aether` or `C:\ProgramData\Aether`).
