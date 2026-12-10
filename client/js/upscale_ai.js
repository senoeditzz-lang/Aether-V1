/* ==========================================================================
   AETHER — UPSCALE AI STUDIO (Image & Video Upscaling)
   Pure Node.js + ExtendScript + ncnn-vulkan / ONNX Runtime (No Python/PyTorch)
   ========================================================================== */
(function (window, document) {
  "use strict";

  var csInterface = null;
  try { csInterface = new CSInterface(); } catch (e) {}

  var req = null;
  try {
    req = typeof require === "function"
      ? require
      : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
  } catch (e) {}

  var fs = req ? req("fs") : null;
  var path = req ? req("path") : null;
  var os = req ? req("os") : null;
  var cp = req ? req("child_process") : null;
  var crypto = req ? req("crypto") : null;
  var https = req ? req("https") : null;
  var http = req ? req("http") : null;

  // ==================== DIRECTORIES & PATHS ====================
  function getAppDataBase() {
    if (!path || !os) return "";
    if (process && process.env && process.env.APPDATA) {
      return path.join(process.env.APPDATA, "Aether");
    }
    if (process && process.platform === "darwin") {
      return path.join(os.homedir(), "Library", "Application Support", "Aether");
    }
    return path.join(os.homedir(), ".aether");
  }

  function getModelsDir() {
    var base = getAppDataBase();
    return base && path ? path.join(base, "models") : "";
  }

  function getBinDir() {
    var base = getAppDataBase();
    return base && path ? path.join(base, "bin") : "";
  }

  function ensureDir(dirPath) {
    if (!fs || !dirPath) return;
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
  }

  function findFfmpeg() {
    if (window.AetherCore && typeof window.AetherCore.findFfmpegExe === "function") {
      var found = window.AetherCore.findFfmpegExe();
      if (found) return found;
    }
    return "ffmpeg";
  }

  function getSpawnEnv() {
    if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
      return window.AetherCore.getSpawnEnv();
    }
    return process ? process.env : {};
  }

  function getExtensionRoot() {
    if (window.AetherCore && typeof window.AetherCore.getExtensionRoot === "function") {
      return window.AetherCore.getExtensionRoot();
    }
    return "";
  }

  // ==================== THREE-TIER MODEL MATRIX ====================
  var TIER_INFO = {
    low:  { label: "Tier 1 · Low (2-4GB)",  tile: 128, tileLabel: "Tile 128px · FP16" },
    mid:  { label: "Tier 2 · Mid (6-8GB)",  tile: 256, tileLabel: "Tile 256px · FP16" },
    high: { label: "Tier 3 · High (12GB+)", tile: 512, tileLabel: "Tile 512px · TensorRT FP16" }
  };

  var MODEL_MATRIX = [
    // --- TIER 1: LOW-END (iGPUs / 2-4 GB VRAM · Tile 128px · FP16) ---
    {
      id: "span-x2",
      name: "SPAN-x2 (Default · ~1.6 MB)",
      tier: "low",
      media: "both",
      contents: ["live", "anime"],
      scales: [2, 1],
      runtime: "ncnn-vulkan",
      bundled: true,
      sizeLabel: "1.6 MB (Bundled)",
      files: ["span-x2.param", "span-x2.bin"],
      fallbackFiles: ["realesr-animevideov3-x2.param", "realesr-animevideov3-x2.bin"],
      fallbackNcnnName: "realesr-animevideov3-x2",
      sha256: "",
      url: "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip"
    },
    {
      id: "span-x4",
      name: "SPAN-x4 (~1.6 MB)",
      tier: "low",
      media: "image",
      contents: ["live", "anime"],
      scales: [4],
      runtime: "ncnn-vulkan",
      bundled: false,
      sizeLabel: "1.6 MB",
      files: ["span-x4.param", "span-x4.bin"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/span-x4.zip"
    },
    {
      id: "plksr-tiny",
      name: "PLKSR-Tiny (~2.8 MB)",
      tier: "low",
      media: "image",
      contents: ["live", "anime"],
      scales: [2, 4],
      runtime: "ncnn-vulkan",
      bundled: false,
      sizeLabel: "2.8 MB",
      files: ["plksr-tiny.param", "plksr-tiny.bin"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/plksr-tiny.zip"
    },
    {
      id: "realesr-animevideov3",
      name: "RealESR-AnimeVideo v3 (2x/3x)",
      tier: "low",
      media: "video",
      contents: ["anime", "live"],
      scales: [2, 3, 4],
      runtime: "ncnn-vulkan",
      bundled: false,
      sizeLabel: "2.5 MB",
      files: ["realesr-animevideov3-x2.param", "realesr-animevideov3-x2.bin"],
      sha256: "",
      url: "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip"
    },
    {
      id: "anime4k",
      name: "Anime4K (Vulkan/GLSL 2D Line-Art)",
      tier: "low",
      media: "video",
      contents: ["anime"],
      scales: [2, 4, 1],
      runtime: "ncnn-vulkan",
      bundled: false,
      sizeLabel: "0.8 MB",
      files: ["anime4k.param", "anime4k.bin"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/anime4k.zip"
    },

    // --- TIER 2: MID-RANGE (6-8 GB VRAM · Tile 256px · FP16) ---
    {
      id: "plksr-full",
      name: "PLKSR Full (~14 MB)",
      tier: "mid",
      media: "image",
      contents: ["live", "anime"],
      scales: [2, 4],
      runtime: "onnxruntime",
      bundled: false,
      sizeLabel: "14 MB",
      files: ["plksr-full.onnx"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/plksr-full.onnx"
    },
    {
      id: "realesrgan-x4plus",
      name: "Real-ESRGAN x4plus",
      tier: "mid",
      media: "both",
      contents: ["live"],
      scales: [4, 2],
      runtime: "ncnn-vulkan",
      bundled: false,
      sizeLabel: "64 MB",
      files: ["realesrgan-x4plus.param", "realesrgan-x4plus.bin"],
      sha256: "",
      url: "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip"
    },
    {
      id: "real-cugan",
      name: "Real-CUGAN (Denoise 0-3)",
      tier: "mid",
      media: "both",
      contents: ["anime", "live"],
      scales: [2, 4, 1],
      runtime: "ncnn-vulkan",
      hasDenoise: true,
      bundled: false,
      sizeLabel: "35 MB",
      files: ["realcugan-se.param", "realcugan-se.bin"],
      sha256: "",
      url: "https://github.com/nihui/realcugan-ncnn-vulkan/releases/download/20220728/realcugan-ncnn-vulkan-20220728-windows.zip"
    },
    {
      id: "4x-ultrasharp",
      name: "4x-UltraSharp",
      tier: "mid",
      media: "image",
      contents: ["live", "anime"],
      scales: [4],
      runtime: "ncnn-vulkan",
      bundled: false,
      sizeLabel: "67 MB",
      files: ["4x-UltraSharp.param", "4x-UltraSharp.bin"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/4x-UltraSharp.zip"
    },
    {
      id: "realesr-animevideov3-4x",
      name: "RealESR-AnimeVideo v3 (4x)",
      tier: "mid",
      media: "video",
      contents: ["anime"],
      scales: [4, 2],
      runtime: "ncnn-vulkan",
      bundled: false,
      sizeLabel: "2.5 MB",
      files: ["realesr-animevideov3-x4.param", "realesr-animevideov3-x4.bin"],
      sha256: "",
      url: "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip"
    },
    {
      id: "compact-esrgan-x2plus",
      name: "Compact-ESRGAN x2plus (Temporal Blend)",
      tier: "mid",
      media: "video",
      contents: ["live"],
      scales: [2, 1],
      runtime: "ncnn-vulkan",
      temporalBlend: true,
      bundled: false,
      sizeLabel: "8 MB",
      files: ["compact-esrgan-x2plus.param", "compact-esrgan-x2plus.bin"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/compact-esrgan-x2plus.zip"
    },
    {
      id: "apisr",
      name: "APISR (H.264 / YouTube Restoration)",
      tier: "mid",
      media: "video",
      contents: ["live", "anime"],
      scales: [2, 4, 1],
      runtime: "onnxruntime",
      bundled: false,
      sizeLabel: "18 MB",
      files: ["apisr-2x.onnx"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/apisr-2x.onnx"
    },

    // --- TIER 3: HIGH-END (12-24+ GB VRAM · Tile 512px / Untiled · TensorRT FP16) ---
    {
      id: "hat-l",
      name: "HAT-L (Hybrid Attention Transformer)",
      tier: "high",
      media: "image",
      contents: ["live", "anime"],
      scales: [2, 4],
      runtime: "onnxruntime",
      bundled: false,
      sizeLabel: "160 MB",
      files: ["hat-l.onnx"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/hat-l.onnx"
    },
    {
      id: "swinir-large",
      name: "SwinIR-Large",
      tier: "high",
      media: "image",
      contents: ["live", "anime"],
      scales: [2, 4, 1],
      runtime: "onnxruntime",
      bundled: false,
      sizeLabel: "140 MB",
      files: ["swinir-large.onnx"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/swinir-large.onnx"
    },
    {
      id: "dat",
      name: "DAT (Dual Aggregation Transformer)",
      tier: "high",
      media: "image",
      contents: ["live"],
      scales: [2, 4],
      runtime: "onnxruntime",
      bundled: false,
      sizeLabel: "115 MB",
      files: ["dat-x4.onnx"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/dat-x4.onnx"
    },
    {
      id: "basicvsr-pp",
      name: "BasicVSR++ (t-2..t+2 Temporal VSR)",
      tier: "high",
      media: "video",
      contents: ["live"],
      scales: [4, 2],
      runtime: "onnxruntime",
      temporalWindow: 2,
      bundled: false,
      sizeLabel: "58 MB",
      files: ["basicvsr-pp.onnx"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/basicvsr-pp.onnx"
    },
    {
      id: "realbasicvsr",
      name: "RealBasicVSR (t-2..t+2 Restoration)",
      tier: "high",
      media: "video",
      contents: ["live", "anime"],
      scales: [4, 2, 1],
      runtime: "onnxruntime",
      temporalWindow: 2,
      bundled: false,
      sizeLabel: "68 MB",
      files: ["realbasicvsr.onnx"],
      sha256: "",
      url: "https://huggingface.co/spaces/aether-upscale/models/resolve/main/realbasicvsr.onnx"
    }
  ];

  // ==================== STATE ====================
  var state = {
    tierMode: "auto",
    device: "gpu",
    detectedGpu: "Detecting GPU...",
    detectedVramGb: 4,
    detectedTier: "low",
    content: "live",
    modelId: "span-x2",
    scale: 2,
    denoise: 0,
    targetMode: "layer",
    codec: "prores",
    layerInfo: null,
    externalFile: "",
    externalIsStill: false,
    running: false,
    paused: false,
    cancelled: false,
    downloading: false,
    activeChild: null,
    gpuProbed: false,
    gpuProbing: false,
    lastDdKey: "",
    pathCache: {}
  };

  function getActiveTier() {
    return state.tierMode === "auto" ? state.detectedTier : state.tierMode;
  }

  function getSelectedModel() {
    for (var i = 0; i < MODEL_MATRIX.length; i++) {
      if (MODEL_MATRIX[i].id === state.modelId) return MODEL_MATRIX[i];
    }
    return MODEL_MATRIX[0];
  }

  function isCurrentMediaVideo() {
    if (state.targetMode === "file") {
      return state.externalFile ? !state.externalIsStill : true;
    }
    return state.layerInfo ? !state.layerInfo.isStill : true;
  }

  function getFilteredModels() {
    var tier = getActiveTier();
    var tierOrder = tier === "high" ? ["high", "mid", "low"] : (tier === "mid" ? ["mid", "low"] : ["low"]);
    var out = MODEL_MATRIX.filter(function (m) {
      return m.tier === tier && m.contents.indexOf(state.content) !== -1;
    });
    if (!out.length) {
      out = MODEL_MATRIX.filter(function (m) {
        return tierOrder.indexOf(m.tier) !== -1 && m.contents.indexOf(state.content) !== -1;
      });
    }
    if (!out.length) {
      out = MODEL_MATRIX.filter(function (m) { return m.tier === tier; });
    }
    return out;
  }

  // ==================== MODEL & RUNTIME RESOLUTION ====================
  function isValidModelFile(filePath) {
    if (!fs || !fs.existsSync(filePath)) return false;
    try {
      var st = fs.statSync(filePath);
      if (!st || st.size < 16) return false;
      if (/\.param$/i.test(filePath)) {
        var fd = fs.openSync(filePath, "r");
        var head = Buffer.alloc(2);
        fs.readSync(fd, head, 0, 2, 0);
        fs.closeSync(fd);
        if (head[0] === 0x50 && head[1] === 0x4B) {
          try { fs.unlinkSync(filePath); } catch (eRm) {}
          return false;
        }
      }
      return true;
    } catch (e) { return false; }
  }

  function resolveModelPath(model) {
    if (!fs || !path || !model) return null;
    var ck = "m:" + model.id;
    if (Object.prototype.hasOwnProperty.call(state.pathCache, ck)) return state.pathCache[ck];
    var roots = [];
    var extRoot = getExtensionRoot();
    if (extRoot) roots.push(path.join(extRoot, "models"));
    var appModels = getModelsDir();
    if (appModels) roots.push(appModels);

    var found = null;
    for (var r = 0; r < roots.length; r++) {
      var dir = roots[r];
      if (!dir || !fs.existsSync(dir)) continue;
      var allPresent = model.files.every(function (fn) {
        return isValidModelFile(path.join(dir, fn));
      });
      if (allPresent) { found = dir; break; }
      if (model.fallbackFiles) {
        var allFallback = model.fallbackFiles.every(function (fn) {
          return isValidModelFile(path.join(dir, fn));
        });
        if (allFallback) { found = dir; break; }
      }
    }
    state.pathCache[ck] = found;
    return found;
  }

  function resolveRuntimeBinary(runtimeName) {
    if (!fs || !path) return "";
    var ck = "b:" + runtimeName;
    if (Object.prototype.hasOwnProperty.call(state.pathCache, ck)) return state.pathCache[ck];
    var binDir = getBinDir();
    var extRoot = getExtensionRoot();
    var isWin = process && process.platform === "win32";
    var candidates = [];
    if (runtimeName === "onnxruntime") {
      var ortName = isWin ? "aether-ort-upscale.exe" : "aether-ort-upscale";
      if (binDir) candidates.push(path.join(binDir, "onnx", ortName));
      if (extRoot) candidates.push(path.join(extRoot, "bin", "onnx", ortName));
    } else {
      var ncnnName = isWin ? "realesrgan-ncnn-vulkan.exe" : "realesrgan-ncnn-vulkan";
      if (binDir) candidates.push(path.join(binDir, "ncnn", ncnnName));
      if (extRoot) candidates.push(path.join(extRoot, "bin", "ncnn", ncnnName));
    }
    var found = "";
    for (var i = 0; i < candidates.length; i++) {
      if (fs.existsSync(candidates[i])) { found = candidates[i]; break; }
    }
    state.pathCache[ck] = found;
    return found;
  }

  // ==================== GPU / VRAM DETECTION ====================
  function detectGpuProfile() {
    if (state.gpuProbed || state.gpuProbing) return;
    if (typeof window.AetherReadMemoryCache === "function") {
      var cachedGpu = window.AetherReadMemoryCache("gpu.json");
      if (cachedGpu && cachedGpu.gpu && cachedGpu.vramGb) {
        applyDetectedGpu(cachedGpu.gpu, cachedGpu.vramGb, true);
        return;
      }
    }
    if (!cp) {
      applyDetectedGpu("CPU", 4, true);
      return;
    }
    state.gpuProbing = true;
    if (process && process.platform === "win32") {
      // Try nvidia-smi first for exact VRAM > 4GB, fallback to WMI/CIM Win32_VideoController
      cp.execFile("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], { timeout: 3000, windowsHide: true }, function (err, stdout) {
        if (!err && stdout && stdout.trim()) {
          var line = stdout.trim().split(/\r?\n/)[0];
          var parts = line.split(",");
          var gpuName = (parts[0] || "NVIDIA GPU").replace(/^NVIDIA\s+GeForce\s+/i, "").trim();
          var vramMb = parseFloat(parts[1]) || 4096;
          var vramGb = Math.max(1, Math.round(vramMb / 1024));
          applyDetectedGpu(gpuName, vramGb);
          return;
        }
        var psCmd = "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress";
        cp.execFile("powershell.exe", ["-NoProfile", "-Command", psCmd], { timeout: 4500, windowsHide: true }, function (psErr, psOut) {
          if (!psErr && psOut && psOut.trim()) {
            try {
              var raw = JSON.parse(psOut.trim());
              var list = Array.isArray(raw) ? raw : [raw];
              var best = list[0];
              for (var i = 0; i < list.length; i++) {
                if ((list[i].AdapterRAM || 0) > (best.AdapterRAM || 0)) best = list[i];
              }
              var name = String((best && best.Name) || "GPU").replace(/^(NVIDIA\s+GeForce|AMD\s+Radeon|Intel\(R\))\s+/i, "").trim();
              var gb = Math.max(2, Math.round(((best && best.AdapterRAM) || (4 * 1024 * 1024 * 1024)) / (1024 * 1024 * 1024)));
              applyDetectedGpu(name, gb);
              return;
            } catch (eJson) {}
          }
          applyDetectedGpu("GPU", 4);
        });
      });
    } else {
      cp.execFile("system_profiler", ["SPDisplaysDataType", "-json"], { timeout: 4500 }, function (err, stdout) {
        if (!err && stdout) {
          try {
            var d = JSON.parse(stdout);
            var gpus = (d && d.SPDisplaysDataType) || [];
            var first = gpus[0] || {};
            var name = first.sppci_model || "Apple GPU";
            var vramStr = String(first.spdisplays_vram || "");
            var gb = 8;
            var m = vramStr.match(/(\d+)\s*GB/i);
            if (m) gb = parseInt(m[1], 10);
            applyDetectedGpu(name, gb);
            return;
          } catch (eMac) {}
        }
        applyDetectedGpu("Apple Silicon", 8);
      });
    }
  }

  function applyDetectedGpu(name, vramGb, fromCache) {
    state.gpuProbed = true;
    state.gpuProbing = false;
    state.detectedGpu = name;
    state.detectedVramGb = vramGb;
    state.detectedTier = vramGb >= 12 ? "high" : (vramGb >= 6 ? "mid" : "low");
    if (!fromCache && typeof window.AetherWriteMemoryCache === "function") {
      window.AetherWriteMemoryCache("gpu.json", { gpu: name, vramGb: vramGb });
    }
    syncTierAndModelUI();
  }

  // ==================== EXTENDSCRIPT BRIDGE ====================
  function evalAether(fnCall, cb) {
    if (!csInterface) {
      if (cb) cb({ ok: false, error: "CSInterface unavailable" });
      return;
    }
    csInterface.evalScript("Aether." + fnCall, function (res) {
      try {
        var parsed = JSON.parse(res || "{}");
        if (cb) cb(parsed);
      } catch (e) {
        if (cb) cb({ ok: false, error: res || "Invalid host response" });
      }
    });
  }

  function refreshSelectedLayer(cb) {
    evalAether("upscaleGetTargetLayer()", function (res) {
      if (res && res.ok && res.data) {
        state.layerInfo = res.data;
      } else {
        state.layerInfo = null;
      }
      syncSourceUI();
      if (cb) cb(state.layerInfo, res);
    });
  }

  // ==================== SHA-256 DOWNLOADER ====================
  function verifyFileSha256(filePath, expectedHash) {
    if (!fs || !crypto) return true;
    var buf = fs.readFileSync(filePath);
    var digest = crypto.createHash("sha256").update(buf).digest("hex").toLowerCase();
    if (!expectedHash) return digest.length === 64;
    return digest === String(expectedHash).toLowerCase();
  }

  function downloadWithProgress(url, destPath, onProgress, cb) {
    if (!https || !http || !fs) {
      cb(new Error("Node networking unavailable"));
      return;
    }
    var partPath = destPath + ".part";
    function fetchUrl(targetUrl, redirects) {
      if (redirects > 5) {
        cb(new Error("Too many redirects"));
        return;
      }
      var client = targetUrl.indexOf("https://") === 0 ? https : http;
      var reqObj = client.get(targetUrl, { headers: { "User-Agent": "Aether-UpscaleAI/1.0" } }, function (res) {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          fetchUrl(res.headers.location, redirects + 1);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          cb(new Error("HTTP " + res.statusCode));
          return;
        }
        var total = parseInt(res.headers["content-length"] || "0", 10) || 0;
        var received = 0;
        var out = fs.createWriteStream(partPath);
        var settled = false;
        function failDl(err) {
          if (settled) return;
          settled = true;
          try { out.destroy(); } catch (eD) {}
          try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch (eU) {}
          cb(err);
        }
        res.on("data", function (chunk) {
          received += chunk.length;
          if (onProgress) onProgress(received, total);
        });
        res.on("error", failDl);
        res.pipe(out);
        out.on("finish", function () {
          out.close(function () {
            if (settled) return;
            settled = true;
            try {
              if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
              fs.renameSync(partPath, destPath);
              cb(null, destPath);
            } catch (eRn) { cb(eRn); }
          });
        });
        out.on("error", failDl);
      });
      reqObj.on("error", function (err) {
        try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch (eU2) {}
        cb(err);
      });
    }
    fetchUrl(url, 0);
  }

  function collectFilesRecursive(dirPath, outList) {
    if (!fs || !path || !fs.existsSync(dirPath)) return;
    var entries = fs.readdirSync(dirPath);
    for (var i = 0; i < entries.length; i++) {
      var full = path.join(dirPath, entries[i]);
      try {
        if (fs.statSync(full).isDirectory()) collectFilesRecursive(full, outList);
        else outList.push(full);
      } catch (e) {}
    }
  }

  function extractZipPackage(zipPath, modelsDir, binSubDir) {
    return new Promise(function (resolve, reject) {
      if (!cp || !fs || !path || !os) return reject(new Error("Node fs/cp unavailable"));
      var extractDir = path.join(os.tmpdir(), "aether_up_ext_" + Date.now());
      ensureDir(extractDir);
      var cmd = (process && process.platform === "win32") ? "powershell.exe" : "unzip";
      var args = (process && process.platform === "win32")
        ? ["-NoProfile", "-Command", "Expand-Archive -LiteralPath '" + zipPath.replace(/'/g, "''") + "' -DestinationPath '" + extractDir.replace(/'/g, "''") + "' -Force"]
        : ["-o", zipPath, "-d", extractDir];

      cp.execFile(cmd, args, { timeout: 60000, windowsHide: true }, function (err) {
        if (err) {
          cleanDirSafe(extractDir);
          return reject(err);
        }
        try {
          var files = [];
          collectFilesRecursive(extractDir, files);
          ensureDir(modelsDir);
          ensureDir(binSubDir);
          for (var i = 0; i < files.length; i++) {
            var src = files[i];
            var base = path.basename(src);
            if (/\.(param|bin|onnx)$/i.test(base)) {
              fs.copyFileSync(src, path.join(modelsDir, base));
            } else if (/\.(exe|dll|so|dylib)$/i.test(base) || /ncnn-vulkan$/i.test(base) || /ort-upscale$/i.test(base)) {
              var dstBin = path.join(binSubDir, base);
              fs.copyFileSync(src, dstBin);
              try { if (process && process.platform !== "win32") fs.chmodSync(dstBin, 493); } catch (eCh) {}
            }
          }
          cleanDirSafe(extractDir);
          resolve();
        } catch (eCopy) {
          cleanDirSafe(extractDir);
          reject(eCopy);
        }
      });
    });
  }

  function handleDownloadSelectedModel(onDone) {
    if (state.downloading) return;
    var model = getSelectedModel();
    var modelsDir = getModelsDir();
    var binDir = getBinDir();
    if (!modelsDir || !fs || !path || !os) return;
    ensureDir(modelsDir);

    state.downloading = true;
    var dlBtn = document.getElementById("btn-up-download");
    if (dlBtn) dlBtn.disabled = true;

    var dlModal = window.AetherGlobalDlModal;
    var startTs = Date.now();
    if (dlModal) {
      dlModal.reset();
      dlModal.showProgress(0, "DOWNLOADING " + model.name.toUpperCase() + " (0.0 / " + model.sizeLabel + ")", "DOWNLOADING UPSCALE MODEL", model.name);
    }

    var isZip = /\.zip(\?.*)?$/i.test(model.url);
    var targetFile = isZip
      ? path.join(os.tmpdir(), "aether_dl_" + model.id + "_" + Date.now() + ".zip")
      : path.join(modelsDir, model.files[0]);

    downloadWithProgress(model.url, targetFile, function (got, total) {
      var pct = total > 0 ? Math.min(95, Math.round((got / total) * 100)) : 50;
      var elapsed = Math.max(0.1, (Date.now() - startTs) / 1000);
      var spdMb = (got / (1024 * 1024)) / elapsed;
      var gotMb = (got / (1024 * 1024)).toFixed(1);
      var totMb = total > 0 ? (total / (1024 * 1024)).toFixed(1) : "—";
      var msg = "DOWNLOADING " + model.id.toUpperCase() + " (" + gotMb + " / " + totMb + " MB · " + spdMb.toFixed(1) + " MB/s)";
      if (dlModal) {
        dlModal.showProgress(pct, msg, "DOWNLOADING UPSCALE MODEL", model.name);
      }
      var st = document.getElementById("up-status-txt");
      var pt = document.getElementById("up-pct-txt");
      var fl = document.getElementById("up-prog-fill");
      if (st) st.textContent = msg;
      if (pt) pt.textContent = pct + "%";
      if (fl) fl.style.width = pct + "%";
    }, function (err) {
      function finishFail(msgText) {
        state.downloading = false;
        if (dlBtn) dlBtn.disabled = false;
        if (dlModal) dlModal.showError("DOWNLOAD FAILED", msgText, function () { handleDownloadSelectedModel(onDone); });
        updateProgressUI(0, 0, Date.now(), msgText);
        if (typeof onDone === "function") onDone(false);
      }
      if (err) return finishFail(err.message);
      if (!verifyFileSha256(targetFile, model.sha256)) {
        try { fs.unlinkSync(targetFile); } catch (eRm) {}
        return finishFail("SHA-256 verification failed");
      }

      var finalize = isZip
        ? (function () {
            if (dlModal) dlModal.showProgress(97, "EXTRACTING " + model.id.toUpperCase() + " (UNPACKING)...", "EXTRACTING UPSCALE MODEL", model.name);
            var binSub = path.join(binDir || modelsDir, model.runtime === "onnxruntime" ? "onnx" : "ncnn");
            return extractZipPackage(targetFile, modelsDir, binSub).then(function () {
              try { fs.unlinkSync(targetFile); } catch (eRmZ) {}
            });
          })()
        : Promise.resolve();

      finalize.then(function () {
        state.downloading = false;
        if (dlBtn) dlBtn.disabled = false;
        if (dlModal) dlModal.hide();
        state.pathCache = {};
        syncDownloadRowUI();
        updateProgressUI(0, 0, Date.now(), "READY · " + model.id.toUpperCase() + " VERIFIED");
        if (typeof onDone === "function") onDone(true);
      }).catch(function (extErr) {
        try { if (isZip) fs.unlinkSync(targetFile); } catch (eRmZ2) {}
        finishFail("Extract failed: " + ((extErr && extErr.message) || extErr));
      });
    });
  }

  // ==================== INFERENCE & RING-BUFFER PIPELINES ====================
  function runProc(exe, args, onErrOut) {
    return new Promise(function (resolve, reject) {
      if (!cp) return reject(new Error("child_process unavailable"));
      var child = cp.spawn(exe, args, { env: getSpawnEnv(), windowsHide: true });
      state.activeChild = child;
      var stderr = "";
      child.stderr.on("data", function (d) {
        stderr += d.toString();
        if (onErrOut) onErrOut(d.toString());
      });
      child.on("error", function (err) {
        if (state.activeChild === child) state.activeChild = null;
        reject(err);
      });
      child.on("close", function (code) {
        if (state.activeChild === child) state.activeChild = null;
        if (code === 0) resolve();
        else reject(new Error(exe + " exited with code " + code + (stderr ? ": " + stderr.slice(-180) : "")));
      });
    });
  }

  function waitIfPaused() {
    if (!state.paused) return Promise.resolve();
    return new Promise(function (resolve) {
      var iv = setInterval(function () {
        if (!state.paused || state.cancelled) {
          clearInterval(iv);
          resolve();
        }
      }, 120);
    });
  }

  function runInferenceBatch(inputTarget, outputTarget, isDir, model, modelDir, tileSize) {
    var runtimeExe = resolveRuntimeBinary(model.runtime);
    if (!runtimeExe) {
      return Promise.reject(new Error(model.runtime + " binary not found in %APPDATA%\\Aether\\bin"));
    }
    var args = [];
    if (model.runtime === "onnxruntime") {
      var ep = state.device === "cpu"
        ? "cpu"
        : ((process && process.platform === "darwin") ? "coreml" : (getActiveTier() === "high" ? "tensorrt-fp16" : "directml"));
      args = [
        "--model", path.join(modelDir, model.files[0]),
        "--input", inputTarget,
        "--output", outputTarget,
        "--scale", String(state.scale),
        "--tile", String(tileSize),
        "--ep", ep
      ];
      if (model.temporalWindow) args.push("--temporal-window", String(model.temporalWindow));
    } else {
      var ncnnModelName = model.id;
      if (!isValidModelFile(path.join(modelDir, model.files[0])) && model.fallbackNcnnName) {
        ncnnModelName = model.fallbackNcnnName;
      }
      args = [
        "-i", inputTarget,
        "-o", outputTarget,
        "-s", String(state.scale === 1 ? 2 : state.scale),
        "-t", String(tileSize),
        "-m", modelDir,
        "-n", ncnnModelName,
        "-f", "png"
      ];
      if (state.device === "cpu") args.push("-g", "-1");
      if (model.hasDenoise) args.push("-d", String(state.denoise));
      if (isDir) args.push("-j", getActiveTier() === "low" ? "2:4:2" : "4:4:4");
    }
    return runProc(runtimeExe, args);
  }

  var activeQueueId = 0;
  var lastQueuedLogMsg = "";

  function updateProgressUI(doneFrames, totalFrames, startMs, statusNote) {
    var fill = document.getElementById("up-prog-fill");
    var pctEl = document.getElementById("up-pct-txt");
    var statusEl = document.getElementById("up-status-txt");
    var pct = totalFrames > 0 ? Math.min(100, Math.round((doneFrames / totalFrames) * 100)) : 0;
    if (fill) fill.style.width = pct + "%";
    if (pctEl) pctEl.textContent = pct + "%";
    var dispText = statusNote ? String(statusNote) : "";
    if (statusEl) {
      var elapsedSec = Math.max(0.1, (Date.now() - startMs) / 1000);
      var fps = doneFrames > 0 ? (doneFrames / elapsedSec) : 0;
      if (totalFrames > 1 && doneFrames > 0) {
        var rem = fps > 0 && doneFrames < totalFrames ? Math.round((totalFrames - doneFrames) / fps) : 0;
        var etaStr = rem >= 60 ? Math.floor(rem / 60) + "m" + (rem % 60) + "s" : rem + "s";
        dispText = (statusNote ? statusNote + " · " : "") + doneFrames + "/" + totalFrames + "f · " + fps.toFixed(1) + " FPS · ETA " + etaStr;
        statusEl.textContent = dispText;
      } else {
        dispText = String(statusNote || ("READY · " + getSelectedModel().id.toUpperCase())).toUpperCase();
        statusEl.textContent = dispText;
      }
    }
    if (activeQueueId && window.AetherQueue) {
      window.AetherQueue.setProgress(activeQueueId, pct, dispText);
      if (statusNote && statusNote !== lastQueuedLogMsg) {
        lastQueuedLogMsg = statusNote;
        window.AetherQueue.addLog(activeQueueId, statusNote);
      }
    }
  }

  function cleanDirSafe(dirPath) {
    if (!fs || !path || !dirPath || !fs.existsSync(dirPath)) return;
    try {
      var entries = fs.readdirSync(dirPath);
      for (var i = 0; i < entries.length; i++) {
        var full = path.join(dirPath, entries[i]);
        try {
          if (fs.statSync(full).isDirectory()) cleanDirSafe(full);
          else fs.unlinkSync(full);
        } catch (e) {}
      }
      fs.rmdirSync(dirPath);
    } catch (e2) {}
  }

  function clearFilesInDir(dirPath) {
    if (!fs || !path || !dirPath || !fs.existsSync(dirPath)) return;
    var entries = fs.readdirSync(dirPath);
    for (var i = 0; i < entries.length; i++) {
      try { fs.unlinkSync(path.join(dirPath, entries[i])); } catch (e) {}
    }
  }

  async function executeImagePipeline(srcPath, isProceduralTemp, layerIndex, model, modelDir, tileSize) {
    var outDir = path.dirname(srcPath);
    var base = path.basename(srcPath, path.extname(srcPath));
    var outPng = path.join(isProceduralTemp ? os.tmpdir() : outDir, base + "_upscale_" + state.scale + "x_" + Date.now() + ".png");
    var startMs = Date.now();
    updateProgressUI(0, 1, startMs, state.device.toUpperCase() + " Inference (" + TIER_INFO[getActiveTier()].tileLabel + ")");

    try {
      await runInferenceBatch(srcPath, outPng, false, model, modelDir, tileSize);
      updateProgressUI(1, 1, startMs, "Importing to AE...");
      var replaceBtn = document.getElementById("btn-up-replace-scale");
      var replaceOn = Boolean(replaceBtn && replaceBtn.classList.contains("is-on"));
      await new Promise(function (resolve, reject) {
        var escaped = outPng.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        var call = 'upscaleApplyResult("' + escaped + '", ' + (layerIndex || 0) + ', ' + state.scale + ', ' + (replaceOn ? "true" : "false") + ', true, ' + (state._activeLayerId || 0) + ')';
        evalAether(call, function (res) {
          if (res && res.ok) resolve(res);
          else reject(new Error((res && res.error) || "Failed to apply upscaled image"));
        });
      });
      updateProgressUI(1, 1, startMs, "Complete");
    } finally {
      if (isProceduralTemp) { try { fs.unlinkSync(srcPath); } catch (e) {} }
    }
  }

  async function executeVideoRingPipeline(srcPath, layerIndex, fps, trimStart, trimEnd, hasAudio, model, modelDir, tileSize, aeChunkSource) {
    var ffmpegExe = findFfmpeg();
    var isAeChunked = !srcPath && Boolean(aeChunkSource);
    var dur = Math.max(1 / Math.max(1, fps), trimEnd - trimStart);
    var totalFrames = Math.max(1, Math.round(dur * fps));
    var ringRoot = path.join(os.tmpdir(), "aether_up_ring_" + Date.now());
    var batchIn = path.join(ringRoot, "in");
    var batchOut = path.join(ringRoot, "out");
    ensureDir(batchIn);
    ensureDir(batchOut);

    var outExt = state.codec === "prores" ? ".mov" : ".mp4";
    var outBaseDir = "";
    var outBaseName = "upscale";
    if (srcPath) {
      outBaseDir = path.dirname(srcPath);
      outBaseName = path.basename(srcPath, path.extname(srcPath));
    } else {
      var projDir = (aeChunkSource && aeChunkSource.projectDir) || "";
      var dirs = (window.AetherCore && window.AetherCore.ensureProjectOutputDirs)
        ? window.AetherCore.ensureProjectOutputDirs(projDir, os.tmpdir())
        : null;
      outBaseDir = dirs && dirs.root ? path.join(dirs.root, "Upscaled") : os.tmpdir();
      ensureDir(outBaseDir);
      outBaseName = String((aeChunkSource && aeChunkSource.layerName) || "precomp").replace(/[^\w\-]+/g, "_");
    }
    var outFile = path.join(outBaseDir, outBaseName + "_upscale_" + state.scale + "x_" + Date.now() + outExt);

    // Spawn persistent FFmpeg encoder reading PNG frames from stdin + copying original audio
    var encArgs = [
      "-y",
      "-f", "image2pipe",
      "-vcodec", "png",
      "-framerate", String(fps),
      "-i", "pipe:0"
    ];
    if (hasAudio && srcPath) {
      encArgs.push("-ss", trimStart.toFixed(4), "-t", dur.toFixed(4), "-i", srcPath, "-map", "0:v:0", "-map", "1:a?", "-c:a", "copy");
    }
    if (state.codec === "prores") {
      encArgs.push("-c:v", "prores_ks", "-profile:v", "1", "-pix_fmt", "yuv422p10le");
    } else {
      encArgs.push("-c:v", "libx264", "-preset", "fast", "-crf", "15", "-pix_fmt", "yuv420p");
    }
    encArgs.push(outFile);

    var encoder = cp.spawn(ffmpegExe, encArgs, { env: getSpawnEnv(), windowsHide: true });
    var encoderDone = new Promise(function (resolve, reject) {
      var errTxt = "";
      encoder.stderr.on("data", function (d) { errTxt += d.toString(); });
      encoder.on("error", reject);
      encoder.on("close", function (code) {
        if (code === 0) resolve();
        else reject(new Error("FFmpeg encode failed (" + code + "): " + errTxt.slice(-180)));
      });
    });

    var startMs = Date.now();
    var RING_SIZE = 32;
    updateProgressUI(0, totalFrames, startMs, (isAeChunked ? "PRECOMP " : "") + "RING 32F · " + TIER_INFO[getActiveTier()].tileLabel);

    try {
      for (var batchStart = 0; batchStart < totalFrames; batchStart += RING_SIZE) {
        if (state.cancelled) throw new Error("Cancelled by user");
        await waitIfPaused();
        if (state.cancelled) throw new Error("Cancelled by user");

        var count = Math.min(RING_SIZE, totalFrames - batchStart);
        var batchTime = trimStart + (batchStart / fps);
        clearFilesInDir(batchIn);
        clearFilesInDir(batchOut);

        // 1. Decode this 32-frame ring window (FFmpeg keyframe seek or AE precomp capture)
        if (isAeChunked) {
          await new Promise(function (resolve, reject) {
            var escapedIn = batchIn.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
            var call = 'upscaleRenderFrameChunk(' + aeChunkSource.layerIndex + ', ' + batchTime.toFixed(5) + ', ' + fps + ', ' + count + ', "' + escapedIn + '")';
            evalAether(call, function (res) {
              if (res && res.ok) resolve(res);
              else reject(new Error((res && res.error) || "Precomp frame capture failed"));
            });
          });
        } else {
          var decArgs = [
            "-y",
            "-ss", batchTime.toFixed(4),
            "-i", srcPath,
            "-frames:v", String(count),
            "-compression_level", "1",
            path.join(batchIn, "f_%03d.png")
          ];
          await runProc(ffmpegExe, decArgs);
        }

        // 2. Run GPU batch inference
        await runInferenceBatch(batchIn, batchOut, true, model, modelDir, tileSize);

        // 3. Pipe upscaled frames into FFmpeg encoder & immediately unlink temp frames
        var outFiles = fs.readdirSync(batchOut).filter(function (f) { return /\.png$/i.test(f); }).sort();
        for (var j = 0; j < outFiles.length; j++) {
          var fPath = path.join(batchOut, outFiles[j]);
          var frameBuf = fs.readFileSync(fPath);
          if (!encoder.stdin.write(frameBuf)) {
            await new Promise(function (resDrain) { encoder.stdin.once("drain", resDrain); });
          }
          try { fs.unlinkSync(fPath); } catch (eU) {}
          updateProgressUI(Math.min(totalFrames, batchStart + j + 1), totalFrames, startMs, state.device.toUpperCase() + " · " + TIER_INFO[getActiveTier()].tile + "px");
        }
        clearFilesInDir(batchIn);
      }

      encoder.stdin.end();
      await encoderDone;

      updateProgressUI(totalFrames, totalFrames, startMs, "Importing to AE...");
      var replaceBtn = document.getElementById("btn-up-replace-scale");
      var replaceOn = Boolean(replaceBtn && replaceBtn.classList.contains("is-on"));
      await new Promise(function (resolve, reject) {
        var escaped = outFile.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        var call = 'upscaleApplyResult("' + escaped + '", ' + (layerIndex || 0) + ', ' + state.scale + ', ' + (replaceOn ? "true" : "false") + ', false, ' + (state._activeLayerId || 0) + ')';
        evalAether(call, function (res) {
          if (res && res.ok) resolve(res);
          else reject(new Error((res && res.error) || "Failed to apply upscaled video"));
        });
      });
      updateProgressUI(totalFrames, totalFrames, startMs, "Complete");
    } finally {
      try { if (encoder && encoder.stdin && !encoder.stdin.destroyed) encoder.stdin.end(); } catch (eSt) {}
      cleanDirSafe(ringRoot);
    }
  }

  async function startUpscaleJob() {
    if (state.running) {
      // Toggle Pause / Resume
      state.paused = !state.paused;
      syncRunButtonsUI();
      updateProgressUI(0, 0, Date.now(), state.paused ? "PAUSED" : "RESUMING...");
      return;
    }

    var model = getSelectedModel();
    var modelDir = resolveModelPath(model);
    var runtimeExe = resolveRuntimeBinary(model.runtime);
    if (!modelDir || !runtimeExe) {
      handleDownloadSelectedModel(function (ok) {
        if (ok) startUpscaleJob();
      });
      return;
    }

    var tier = getActiveTier();
    var tileSize = TIER_INFO[tier].tile;
    var jobLabel = model.name + " (" + state.scale + "x)";

    var runBody = async function (qid, layerOverride) {
      activeQueueId = qid || 0;
      lastQueuedLogMsg = "";
      state.running = true;
      state.paused = false;
      state.cancelled = false;
      syncRunButtonsUI();
      try {
        if (state.targetMode === "file") {
          if (!state.externalFile || !fs.existsSync(state.externalFile)) {
            throw new Error("Pick an external image or video file first.");
          }
          if (activeQueueId && window.AetherQueue) window.AetherQueue.setOutputPath(activeQueueId, state.externalFile);
          if (state.externalIsStill) {
            await executeImagePipeline(state.externalFile, false, 0, model, modelDir, tileSize);
          } else {
            var extFps = 24, extDur = 10;
            try {
              var probeRes = await new Promise(function (resolve) {
                cp.execFile(findFfmpeg(), ["-hide_banner", "-i", state.externalFile], { env: getSpawnEnv(), timeout: 5000, windowsHide: true }, function (_e, _so, se) {
                  resolve(se || "");
                });
              });
              var mFps = /(\d+(?:\.\d+)?)\s*fps/.exec(probeRes);
              var mDur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(probeRes);
              if (mFps) extFps = parseFloat(mFps[1]) || 24;
              if (mDur) extDur = Math.max(0.1, parseInt(mDur[1], 10) * 3600 + parseInt(mDur[2], 10) * 60 + parseFloat(mDur[3]));
            } catch (ePr) {}
            await executeVideoRingPipeline(state.externalFile, 0, extFps, 0, extDur, true, model, modelDir, tileSize);
          }
        } else {
          var info = layerOverride || state.layerInfo;
          if (!info) {
            await new Promise(function (resolve) { refreshSelectedLayer(function (d) { info = d; resolve(); }); });
          }
          if (!info) throw new Error("Select a valid image, video, or visual layer in After Effects.");
          state._activeLayerId = info.layerId || 0;
          if (info.filePath && activeQueueId && window.AetherQueue) {
            window.AetherQueue.setOutputPath(activeQueueId, info.filePath);
          } else if (info.projectDir && activeQueueId && window.AetherQueue) {
            window.AetherQueue.setOutputPath(activeQueueId, info.projectDir);
          }

          if (info.isStill) {
            var imgPath = info.preCapturedPath || info.filePath;
            var isTemp = Boolean(info.preCapturedPath);
            if (!imgPath) {
              var cap = await new Promise(function (resolve, reject) {
                evalAether("upscaleCaptureSingleFrame(" + info.layerIndex + ", " + info.compTime + ")", function (r) {
                  if (r && r.ok && r.data && r.data.path) resolve(r.data);
                  else reject(new Error((r && r.error) || "Could not capture frame"));
                });
              });
              imgPath = cap.path;
              isTemp = true;
            }
            await executeImagePipeline(imgPath, isTemp, info.layerIndex, model, modelDir, tileSize);
          } else {
            var trimBtn = document.getElementById("btn-up-trim");
            var useTrim = Boolean(trimBtn && trimBtn.classList.contains("is-on"));
            if (info.preRenderedPath) {
              try {
                await executeVideoRingPipeline(info.preRenderedPath, info.layerIndex, info.compFps || info.fps || 24, 0, Math.max(0.05, info.preRenderedDur || (info.layerOut - info.layerIn)), false, model, modelDir, tileSize, null);
              } finally {
                try { if (fs && fs.existsSync(info.preRenderedPath)) fs.unlinkSync(info.preRenderedPath); } catch (eUpCl) {}
              }
            } else if (!info.filePath) {
              var compT0 = useTrim ? info.trimIn : info.layerIn;
              var compT1 = useTrim ? info.trimOut : info.layerOut;
              await executeVideoRingPipeline("", info.layerIndex, info.compFps || info.fps || 24, compT0, compT1, false, model, modelDir, tileSize, {
                layerIndex: info.layerIndex,
                projectDir: info.projectDir || "",
                layerName: info.layerName || "precomp"
              });
            } else {
              var t0 = useTrim ? info.srcTrimIn : 0;
              var t1 = useTrim ? info.srcTrimOut : Math.max(info.srcTrimOut, info.layerOut - info.layerIn);
              await executeVideoRingPipeline(info.filePath, info.layerIndex, info.fps || 24, t0, t1, info.hasAudio, model, modelDir, tileSize, null);
            }
          }
        }
      } catch (err) {
        updateProgressUI(0, 0, Date.now(), (err && err.message) ? err.message : "Error");
        throw err;
      } finally {
        state.running = false;
        state.paused = false;
        state.cancelled = false;
        state._activeLayerId = 0;
        activeQueueId = 0;
        syncRunButtonsUI();
      }
    };

    if (window.AetherQueue) {
      if (state.targetMode === "layer") {
        var multiRes = await new Promise(function (resolve) {
          evalAether("upscaleGetTargetLayers()", function (r) { resolve(r); });
        });
        var layersList = (multiRes && multiRes.ok && multiRes.data && Array.isArray(multiRes.data.layers))
          ? multiRes.data.layers
          : (state.layerInfo ? [state.layerInfo] : []);
        if (!layersList.length) {
          updateProgressUI(0, 0, Date.now(), "Select an image, video, or visual layer in After Effects.");
          return;
        }
        for (var ui = 0; ui < layersList.length; ui++) {
          var lyrInfo = layersList[ui];
          try {
            if (!lyrInfo.filePath) {
              if (lyrInfo.isStill) {
                var capPre = await new Promise(function (resolve, reject) {
                  evalAether("upscaleCaptureSingleFrame(" + lyrInfo.layerIndex + ", " + lyrInfo.compTime + ")", function (r) {
                    if (r && r.ok && r.data && r.data.path) resolve(r.data);
                    else reject(new Error((r && r.error) || "Could not capture frame"));
                  });
                });
                lyrInfo.preCapturedPath = capPre.path;
              } else {
                var preDirU = path.join(os.tmpdir(), "Aether_Upscale_Pre");
                ensureDir(preDirU);
                var escPreU = preDirU.replace(/\\/g, "/").replace(/"/g, '\\"');
                var safeHintU = String(lyrInfo.layerName || "precomp").replace(/[^a-zA-Z0-9._-]+/g, "_");
                var preResU = await new Promise(function (resolve, reject) {
                  evalAether('preRenderLayer("' + escPreU + '", ' + lyrInfo.layerIndex + ', "UPSCALE_' + safeHintU + '")', function (r) {
                    if (r && r.ok && r.data && r.data.path) resolve(r.data);
                    else reject(new Error((r && r.error) || "Precomp pre-render failed"));
                  });
                });
                lyrInfo.preRenderedPath = preResU.path;
                lyrInfo.preRenderedDur = preResU.dur || (lyrInfo.layerOut - lyrInfo.layerIn);
              }
            }
            (function (oneLayer) {
              var lLbl = (oneLayer.layerName ? (oneLayer.layerName + " · ") : "") + jobLabel;
              window.AetherQueue.enqueue({
                tool: "UPSCALE",
                label: lLbl,
                outputPath: oneLayer.filePath || oneLayer.projectDir || "",
                run: function (qid) { return runBody(qid, oneLayer); },
                cancel: function () {
                  state.cancelled = true;
                  state.paused = false;
                  if (state.activeChild) { try { state.activeChild.kill(); } catch (eK) {} }
                  try { if (oneLayer.preRenderedPath && fs.existsSync(oneLayer.preRenderedPath)) fs.unlinkSync(oneLayer.preRenderedPath); } catch (eCl1) {}
                  try { if (oneLayer.preCapturedPath && fs.existsSync(oneLayer.preCapturedPath)) fs.unlinkSync(oneLayer.preCapturedPath); } catch (eCl2) {}
                }
              });
            })(lyrInfo);
          } catch (eLyr) {
            updateProgressUI(0, 0, Date.now(), (eLyr && eLyr.message) ? eLyr.message : "Layer pre-render failed");
          }
        }
      } else {
        window.AetherQueue.enqueue({
          tool: "UPSCALE",
          label: jobLabel,
          run: function (qid) { return runBody(qid, null); },
          cancel: function () {
            state.cancelled = true;
            state.paused = false;
            if (state.activeChild) { try { state.activeChild.kill(); } catch (eK) {} }
          }
        });
      }
    } else {
      try { await runBody(0, null); } catch (eRun) {}
    }
  }

  // ==================== UI SYNC ====================
  function syncTierAndModelUI() {
    var tier = getActiveTier();
    var tMeta = TIER_INFO[tier];
    var gpuBadge = document.getElementById("up-gpu-badge");
    if (gpuBadge) gpuBadge.textContent = state.detectedGpu + " · " + state.detectedVramGb + "GB · " + tMeta.tile + "px";

    var models = getFilteredModels();
    var foundPrev = models.some(function (m) { return m.id === state.modelId; });
    if (!foundPrev && models.length) state.modelId = models[0].id;

    var ddKey = tier + "|" + state.content;
    if (ddKey !== state.lastDdKey && typeof window.AetherBindModelDropdown === "function") {
      state.lastDdKey = ddKey;
      var groups = [{
        tier: tier,
        label: tMeta.label,
        badge: tMeta.tile + "px",
        items: models.map(function (m) {
          return {
            id: m.id,
            name: m.name,
            desc: m.runtime + " · " + m.sizeLabel
          };
        })
      }];
      window.AetherBindModelDropdown(
        "upscale-model-dd",
        "upscale",
        groups,
        "up-status-txt",
        "aether_upscale_model",
        state,
        state.modelId,
        function (pickedInfo, persist) {
          var pickedId = (pickedInfo && typeof pickedInfo === "object") ? (pickedInfo.id || "") : String(pickedInfo || "");
          if (!pickedId) return;
          state.modelId = pickedId;
          if (persist) syncTierAndModelUI();
        }
      );
    }

    var activeModel = getSelectedModel();
    var denoiseRow = document.getElementById("up-denoise-row");
    if (denoiseRow) denoiseRow.style.display = (activeModel && activeModel.hasDenoise) ? "flex" : "none";

    var scaleSeg = document.getElementById("up-scale-seg");
    if (scaleSeg && activeModel) {
      if (activeModel.scales.indexOf(state.scale) === -1) state.scale = activeModel.scales[0];
      scaleSeg.querySelectorAll(".band-btn[data-scale]").forEach(function (b) {
        var s = parseInt(b.getAttribute("data-scale"), 10);
        var supported = activeModel.scales.indexOf(s) !== -1 || s === 1;
        b.style.display = supported ? "" : "none";
        b.classList.toggle("active", s === state.scale);
      });
    }

    syncDownloadRowUI();
  }

  function syncDownloadRowUI() {
    var model = getSelectedModel();
    var dlBtn = document.getElementById("btn-up-download");
    var dlLbl = document.getElementById("up-dl-btn-lbl");
    if (!dlBtn || !model) return;
    var hasWeights = Boolean(resolveModelPath(model));
    var hasRuntime = Boolean(resolveRuntimeBinary(model.runtime));
    if (hasWeights && hasRuntime) {
      dlBtn.style.display = "none";
      if (!state.running) updateProgressUI(0, 0, Date.now(), "READY · " + model.id.toUpperCase() + " · " + state.device.toUpperCase() + " · TILE " + TIER_INFO[getActiveTier()].tile + "PX");
      return;
    }
    dlBtn.style.display = "inline-flex";
    if (!hasWeights) {
      if (dlLbl) dlLbl.textContent = "GET (" + model.sizeLabel + ")";
    } else {
      if (dlLbl) dlLbl.textContent = "NO " + model.runtime.toUpperCase();
    }
  }

  function syncSourceUI() {
    var lbl = document.getElementById("up-source-lbl");
    var codecSeg = document.getElementById("up-codec-seg");
    var trimBtn = document.getElementById("btn-up-trim");
    var isVideo = isCurrentMediaVideo();
    if (codecSeg) codecSeg.style.display = isVideo ? "" : "none";
    if (trimBtn) trimBtn.style.display = isVideo ? "" : "none";

    if (state.targetMode === "file") {
      if (lbl) lbl.textContent = state.externalFile ? path.basename(state.externalFile) : "Pick external image or video file";
      return;
    }

    if (!state.layerInfo) {
      if (lbl) lbl.textContent = "Select a layer & refresh";
      return;
    }
    var info = state.layerInfo;
    if (lbl) lbl.textContent = info.layerName + " (" + info.width + "×" + info.height + (info.isStill ? " · IMG)" : " · " + info.fps + "fps)");
  }

  function syncRunButtonsUI() {
    var runLbl = document.getElementById("up-run-lbl");
    var stopBtn = document.getElementById("btn-up-stop");
    if (runLbl) {
      if (!state.running) runLbl.textContent = "UPSCALE LAYER";
      else runLbl.textContent = state.paused ? "RESUME" : "PAUSE";
    }
    if (stopBtn) stopBtn.style.display = state.running ? "inline-flex" : "none";
  }

  // ==================== INIT ====================
  function init() {
    var root = document.getElementById("upscale-ai-root");
    if (!root) return;

    document.querySelectorAll("#up-tier-seg .band-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        state.tierMode = b.getAttribute("data-tier") || "auto";
        document.querySelectorAll("#up-tier-seg .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
        syncTierAndModelUI();
      });
    });

    document.querySelectorAll("#up-content-seg .band-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        state.content = b.getAttribute("data-content") || "live";
        document.querySelectorAll("#up-content-seg .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
        syncTierAndModelUI();
      });
    });

    document.querySelectorAll("#up-device-seg .band-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        state.device = b.getAttribute("data-device") === "cpu" ? "cpu" : "gpu";
        document.querySelectorAll("#up-device-seg .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
        syncDownloadRowUI();
      });
    });

    var trimBtn = document.getElementById("btn-up-trim");
    if (trimBtn) trimBtn.addEventListener("click", function () { trimBtn.classList.toggle("is-on"); });

    var repBtn = document.getElementById("btn-up-replace-scale");
    if (repBtn) repBtn.addEventListener("click", function () { repBtn.classList.toggle("is-on"); });

    document.querySelectorAll("#up-scale-seg .band-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        state.scale = parseInt(b.getAttribute("data-scale") || "2", 10);
        document.querySelectorAll("#up-scale-seg .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
      });
    });

    document.querySelectorAll("#up-denoise-seg .band-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        state.denoise = parseInt(b.getAttribute("data-denoise") || "0", 10);
        document.querySelectorAll("#up-denoise-seg .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
      });
    });

    var dlBtn = document.getElementById("btn-up-download");
    if (dlBtn) dlBtn.addEventListener("click", function () { handleDownloadSelectedModel(); });

    document.querySelectorAll("#up-target-seg .band-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        state.targetMode = b.getAttribute("data-target") || "layer";
        document.querySelectorAll("#up-target-seg .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
        var refBtn = document.getElementById("btn-up-refresh-layer");
        var pickBtn = document.getElementById("btn-up-pick-file");
        if (refBtn) refBtn.style.display = state.targetMode === "layer" ? "inline-flex" : "none";
        if (pickBtn) pickBtn.style.display = state.targetMode === "file" ? "inline-flex" : "none";
        syncSourceUI();
      });
    });

    var refBtn = document.getElementById("btn-up-refresh-layer");
    if (refBtn) refBtn.addEventListener("click", function () { refreshSelectedLayer(); });

    var pickBtn = document.getElementById("btn-up-pick-file");
    var fileIn = document.getElementById("up-ext-file-input");
    if (pickBtn && fileIn) {
      pickBtn.addEventListener("click", function () { fileIn.click(); });
      fileIn.addEventListener("change", function () {
        var f = fileIn.files && fileIn.files[0];
        if (!f || !f.path) return;
        state.externalFile = f.path;
        state.externalIsStill = /\.(png|jpe?g|webp|bmp|tiff?|psd|exr)$/i.test(f.path);
        syncSourceUI();
      });
    }

    document.querySelectorAll("#up-codec-seg .band-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        state.codec = b.getAttribute("data-codec") || "prores";
        document.querySelectorAll("#up-codec-seg .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
      });
    });

    var runBtn = document.getElementById("btn-up-run");
    if (runBtn) runBtn.addEventListener("click", startUpscaleJob);

    var stopBtn = document.getElementById("btn-up-stop");
    if (stopBtn) {
      stopBtn.addEventListener("click", function () {
        state.cancelled = true;
        state.paused = false;
        if (state.activeChild) {
          try { state.activeChild.kill(); } catch (e) {}
        }
      });
    }

    var _bootSynced = false;
    window._upBootSync = function () {
      if (_bootSynced) return;
      _bootSynced = true;
      syncTierAndModelUI();
      syncSourceUI();
    };
  }

  function onOpened() {
    if (typeof window._upBootSync === "function") window._upBootSync();
    detectGpuProfile();
    refreshSelectedLayer();
  }

  window.AetherUpscaleAI = {
    init: init,
    refreshLayer: refreshSelectedLayer,
    onOpened: onOpened
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window, document);
