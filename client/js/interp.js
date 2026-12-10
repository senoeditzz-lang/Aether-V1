(function (window) {
  "use strict";

  var nodeFs = null;
  var nodePath = null;
  var nodeOs = null;
  var nodeCp = null;
  try {
    var req = typeof require === "function"
      ? require
      : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    if (req) {
      nodeFs = req("fs");
      nodePath = req("path");
      nodeOs = req("os");
      nodeCp = req("child_process");
    }
  } catch (e) {}

  function AetherInterp(opts) {
    this.runJSX = opts.runJSX;
    this.setStatus = opts.setStatus;
    this.mult = 4;
    this.model = "rife_425";
    this.dedup = false;
    this.sceneCut = true;
    this.autoTR = false;
    this.slowmo = false;
    this.format = "prores"; // prores | mp4
    this.running = false;
    this.aborted = false;
    this.childProc = null;
  }

  AetherInterp.prototype._findPython = function () {
    if (window.AetherCore && typeof window.AetherCore.findPythonExe === "function") {
      var found = window.AetherCore.findPythonExe();
      if (found) return found;
    }
    if (!nodeFs || !nodePath) return null;
    var candidates = [];
    if (process.env.LOCALAPPDATA) {
      candidates.push(nodePath.join(process.env.LOCALAPPDATA, "Aether", "venv", "Scripts", "python.exe"));
    }
    if (process.env.ProgramData) {
      candidates.push(nodePath.join(process.env.ProgramData, "Aether", "venv", "Scripts", "python.exe"));
    }
    if (nodeOs && nodeOs.homedir) {
      candidates.push(nodePath.join(nodeOs.homedir(), "AppData", "Local", "Aether", "venv", "Scripts", "python.exe"));
      candidates.push(nodePath.join(nodeOs.homedir(), ".aether", "venv", "bin", "python3"));
    }
    for (var i = 0; i < candidates.length; i++) {
      try { if (nodeFs.existsSync(candidates[i])) return candidates[i]; } catch (e) {}
    }
    return null;
  };

  AetherInterp.prototype._findScript = function () {
    if (window.AetherCore && typeof window.AetherCore.findHostScript === "function") {
      var hs = window.AetherCore.findHostScript("interp_ai.py");
      if (hs) return hs;
    }
    if (!nodeFs || !nodePath) return null;
    var candidates = [];
    try {
      if (window.__adobe_cep__ && typeof window.__adobe_cep__.getSystemPath === "function") {
        var extRoot = window.__adobe_cep__.getSystemPath("extension");
        if (extRoot) candidates.push(nodePath.join(extRoot, "host", "interp_ai.py"));
      }
    } catch (e) {}
    try {
      if (window.location && window.location.pathname) {
        var p = decodeURIComponent(window.location.pathname).replace(/^\/([A-Za-z]:)/, "$1");
        candidates.push(nodePath.resolve(nodePath.dirname(p), "..", "host", "interp_ai.py"));
      }
    } catch (e) {}
    if (typeof __dirname === "string") {
      candidates.push(nodePath.resolve(__dirname, "..", "host", "interp_ai.py"));
    }
    candidates.push(nodePath.resolve(process.cwd(), "host", "interp_ai.py"));
    for (var i = 0; i < candidates.length; i++) {
      try { if (nodeFs.existsSync(candidates[i])) return candidates[i]; } catch (e) {}
    }
    return null;
  };

  AetherInterp.prototype._resolveOutputDirs = function (info) {
    var base = (info && info.projectDir) || (info && info.path ? nodePath.dirname(info.path) : nodeOs.tmpdir());
    if (window.AetherCore && typeof window.AetherCore.ensureProjectOutputDirs === "function") {
      var dirs = window.AetherCore.ensureProjectOutputDirs(base, nodeOs.tmpdir());
      if (dirs) return dirs;
    }
    var root = nodePath.join(base, "Aether Outputs");
    var rifeDir = nodePath.join(root, "RIFE");
    var preRendersDir = nodePath.join(root, "Pre Renders");
    return { root: root, rifeDir: rifeDir, preRendersDir: preRendersDir };
  };

  AetherInterp.prototype._getFormat = function () {
    var codec = (window.AetherCore && typeof window.AetherCore.getEncodeCodec === "function")
      ? String(window.AetherCore.getEncodeCodec() || "x264").toLowerCase()
      : this.format;
    return codec === "prores" ? "prores" : "mp4";
  };

  AetherInterp.prototype._resolveOutputPath = function (info, dirs) {
    var ext = this._getFormat() === "prores" ? ".mov" : ".mp4";
    var base = String(info.name || "Clip").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "_");
    var fileName = base + "_RIFE" + this.mult + "X_" + Date.now() + ext;
    var dir = (dirs && dirs.rifeDir) || (info.path ? nodePath.dirname(info.path) : nodePath.join(nodeOs.tmpdir(), "Aether_RIFE"));
    try {
      if (!nodeFs.existsSync(dir)) nodeFs.mkdirSync(dir, { recursive: true });
      var candidate = nodePath.join(dir, fileName);
      var fd = nodeFs.openSync(candidate, "w");
      nodeFs.closeSync(fd);
      nodeFs.unlinkSync(candidate);
      return candidate;
    } catch (e) {
      var fallbackDir = nodePath.join(nodeOs.tmpdir(), "Aether_RIFE");
      if (!nodeFs.existsSync(fallbackDir)) nodeFs.mkdirSync(fallbackDir, { recursive: true });
      return nodePath.join(fallbackDir, fileName);
    }
  };

  AetherInterp.prototype._cleanupDir = function (dirPath) {
    if (!dirPath || !nodeFs) return;
    try {
      if (nodeFs.existsSync(dirPath)) {
        var files = nodeFs.readdirSync(dirPath);
        for (var i = 0; i < files.length; i++) {
          try { nodeFs.unlinkSync(nodePath.join(dirPath, files[i])); } catch (eF) {}
        }
        nodeFs.rmdirSync(dirPath);
      }
    } catch (e) {}
  };

  AetherInterp.prototype.abort = function () {
    this.aborted = true;
    if (this.childProc) {
      try { this.childProc.kill(); } catch (e) {}
    }
  };

  AetherInterp.prototype.start = function (onProgress, onDone, onError, preInfo, preRenderedRes) {
    if (!nodeFs || !nodePath || !nodeCp || !nodeOs) {
      onError("CEP Node.js (--enable-nodejs) is required for AI interpolation.");
      return;
    }
    var pyExe = this._findPython();
    var scriptPath = this._findScript();
    if (!pyExe || !scriptPath) {
      onError("Aether RIFE engine not found (checked %LOCALAPPDATA%\\Aether and %ProgramData%\\Aether).");
      return;
    }

    var self = this;
    self.running = true;
    self.aborted = false;
    self.childProc = null;

    function failOut(msg) {
      self.running = false;
      self.childProc = null;
      if (onError) onError(msg);
    }

    function handleLayerInfo(info) {
      if (!info) { failOut("Select a video or precomp layer."); return; }
      if (self.aborted) { failOut("STOPPED"); return; }

      var outDirs = self._resolveOutputDirs(info);
      var outPath = self._resolveOutputPath(info, outDirs);
      var preRenderPath = "";

      function cleanupPreRender() {
        if (!preRenderPath || !nodeFs) return;
        try { if (nodeFs.existsSync(preRenderPath)) nodeFs.unlinkSync(preRenderPath); } catch (eP) {}
      }

      function launchRifeWorker(srcInfo) {
        if (self.aborted) {
          cleanupPreRender();
          failOut("STOPPED");
          return;
        }
        var args = [
          scriptPath,
          "--output", outPath,
          "--mult", String(self.mult),
          "--model", self.model,
          "--src-fps", String((srcInfo && srcInfo.fps) || info.compFps || info.srcFps),
          "--width", String((srcInfo && srcInfo.width) || info.width),
          "--height", String((srcInfo && srcInfo.height) || info.height),
          "--dedup", self.dedup ? "1" : "0",
          "--scene", self.sceneCut ? "0.28" : "0",
          "--format", self._getFormat(),
          "--slowmo", self.slowmo ? "1" : "0",
          "--input", preRenderPath,
          "--start", "0",
          "--dur", String((srcInfo && srcInfo.dur) || info.srcDur)
        ];

        var spawnOpts = { windowsHide: true };
        if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
          spawnOpts.env = window.AetherCore.getSpawnEnv();
        }
        if (window.AetherDlModal) window.AetherDlModal.reset();
        var child = nodeCp.spawn(pyExe, args, spawnOpts);
        self.childProc = child;

        var buf = "";
        var errLog = "";
        child.stdout.on("data", function (chunk) {
          buf += chunk.toString();
          var lines = buf.split(/\r?\n/);
          buf = lines.pop();
          for (var i = 0; i < lines.length; i++) {
            var m = /^PROGRESS:(\d+):(.+)$/.exec(lines[i].trim());
            if (m) {
              var rawPct = parseInt(m[1], 10);
              var uiPct = Math.round(18 + rawPct * 0.79);
              onProgress(Math.min(97, uiPct), m[2]);
              if (window.AetherDlModal) window.AetherDlModal.handleProgressLine(rawPct, m[2], "DOWNLOADING RIFE MODEL");
            }
          }
        });
        child.stderr.on("data", function (chunk) { errLog += chunk.toString(); });
        child.on("error", function (err) {
          if (window.AetherDlModal) window.AetherDlModal.hide();
          cleanupPreRender();
          failOut("Spawn failed: " + err.message);
        });
        child.on("close", function (code) {
          if (window.AetherDlModal) window.AetherDlModal.hide();
          self.childProc = null;
          cleanupPreRender();
          if (self.aborted) {
            try { if (nodeFs.existsSync(outPath)) nodeFs.unlinkSync(outPath); } catch (e) {}
            failOut("STOPPED");
            return;
          }
          if (code !== 0 || !nodeFs.existsSync(outPath)) {
            var errLines = errLog.trim().split(/\r?\n/).filter(function (ln) {
              return ln.trim() && !/^[\s~^]+$/.test(ln);
            });
            var cleanErr = errLines.slice(-2).join(" ") || "RIFE engine exited with code " + code;
            failOut(cleanErr.slice(0, 140));
            return;
          }
          onProgress(98, "IMPORTING TO TIMELINE...");
          var escPath = outPath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
          self.runJSX(
            'Aether.importInterpolatedClip("' + escPath + '", ' + info.layerIndex + ", " + self.mult + ", " + self.autoTR + ", true, " + Boolean(self.slowmo) + ", " + (info.layerId || 0) + ")",
            function (impData) {
              self.running = false;
              onProgress(100, "DONE · " + self.mult + "X " + (impData && impData.fps ? impData.fps + " FPS" : "READY"));
              if (onDone) onDone(outPath, impData);
            },
            function (impErr) { failOut(impErr || "Import failed"); }
          );
        });
      }

      if (preRenderedRes && preRenderedRes.path) {
        preRenderPath = preRenderedRes.path;
        onProgress(18, "PRE-RENDER READY · STARTING RIFE GPU...");
        launchRifeWorker(preRenderedRes);
        return;
      }

      var preDir = (outDirs && outDirs.preRendersDir) || nodeOs.tmpdir();
      try { if (!nodeFs.existsSync(preDir)) nodeFs.mkdirSync(preDir, { recursive: true }); } catch (eMk) {}
      var escPreDir = preDir.replace(/\\/g, "/").replace(/"/g, '\\"');
      var safeHint = String(info.name || "RIFE").replace(/[^a-zA-Z0-9._-]+/g, "_");
      onProgress(6, "PRE-RENDERING LAYER IN AE...");
      self.runJSX(
        'Aether.preRenderLayer("' + escPreDir + '", ' + info.layerIndex + ', "RIFE_' + safeHint + '")',
        function (preRes) {
          if (!preRes || !preRes.path || self.aborted) {
            if (preRes && preRes.path) { preRenderPath = preRes.path; cleanupPreRender(); }
            failOut(self.aborted ? "STOPPED" : "AE pre-render failed.");
            return;
          }
          preRenderPath = preRes.path;
          onProgress(18, "PRE-RENDER READY · STARTING RIFE GPU...");
          launchRifeWorker(preRes);
        },
        function (preErr) {
          cleanupPreRender();
          failOut(preErr || "Pre-render failed");
        },
        true
      );
    }

    if (preInfo) {
      handleLayerInfo(preInfo);
    } else {
      onProgress(2, "INSPECTING SELECTED CLIP...");
      self.runJSX("Aether.interpGetTargetLayer()", handleLayerInfo, failOut, true);
    }
  };

  window.AetherInterp = AetherInterp;
})(window);
