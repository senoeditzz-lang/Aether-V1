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
    this.model = "pro";
    this.dedup = true;
    this.sceneCut = true;
    this.autoTR = true;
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

  AetherInterp.prototype._resolveOutputPath = function (info) {
    var ext = this.format === "prores" ? ".mov" : ".mp4";
    var base = String(info.name || "Clip").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "_");
    var fileName = base + "_RIFE" + this.mult + "X_" + Date.now() + ext;
    var dir = info.path ? nodePath.dirname(info.path) : nodePath.join(nodeOs.tmpdir(), "Aether_RIFE");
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

  AetherInterp.prototype.start = function (onProgress, onDone, onError) {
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

    onProgress(2, "INSPECTING SELECTED CLIP...");
    self.runJSX("Aether.interpGetTargetLayer()", function (info) {
      if (!info) { failOut("Select a video or precomp layer."); return; }
      if (self.aborted) { failOut("STOPPED"); return; }

      var outPath = self._resolveOutputPath(info);
      var framesDir = "";

      function launchRifeWorker() {
        if (self.aborted) {
          self._cleanupDir(framesDir);
          failOut("STOPPED");
          return;
        }
        var args = [
          scriptPath,
          "--output", outPath,
          "--mult", String(self.mult),
          "--model", self.model,
          "--src-fps", String(info.useAEFrames ? info.compFps : info.srcFps),
          "--width", String(info.width),
          "--height", String(info.height),
          "--dedup", self.dedup ? "1" : "0",
          "--scene", self.sceneCut ? "0.28" : "0",
          "--format", self.format
        ];
        if (framesDir) {
          args.push("--frames-dir", framesDir);
        } else {
          args.push("--input", info.path);
          args.push("--start", String(info.srcStart));
          args.push("--dur", String(info.srcDur));
        }

        var spawnOpts = { windowsHide: true };
        if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
          spawnOpts.env = window.AetherCore.getSpawnEnv();
        }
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
              var uiPct = framesDir ? Math.round(28 + rawPct * 0.68) : rawPct;
              onProgress(Math.min(97, uiPct), m[2]);
            }
          }
        });
        child.stderr.on("data", function (chunk) { errLog += chunk.toString(); });
        child.on("error", function (err) {
          self._cleanupDir(framesDir);
          failOut("Spawn failed: " + err.message);
        });
        child.on("close", function (code) {
          self.childProc = null;
          self._cleanupDir(framesDir);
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
            'Aether.importInterpolatedClip("' + escPath + '", ' + info.layerIndex + ", " + self.mult + ", " + self.autoTR + ", " + Boolean(framesDir) + ")",
            function (impData) {
              self.running = false;
              onProgress(100, "DONE · " + self.mult + "X " + (impData && impData.fps ? impData.fps + " FPS" : "READY"));
              if (onDone) onDone(outPath, impData);
            },
            function (impErr) { failOut(impErr || "Import failed"); }
          );
        });
      }

      if (!info.useAEFrames) {
        launchRifeWorker();
        return;
      }

      // Layer is a Precomp, Time-Remapped (e.g. post-Dead-Frame), or has Effects -> render PNG frames from AE
      framesDir = nodePath.join(nodeOs.tmpdir(), "aether_ae_frames_" + Date.now());
      nodeFs.mkdirSync(framesDir, { recursive: true });
      var escFramesDir = framesDir.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      var totalF = Math.max(2, info.totalFrames);
      var chunk = 6;
      var curIdx = 0;

      function nextRenderChunk() {
        if (self.aborted) {
          self._cleanupDir(framesDir);
          failOut("STOPPED");
          return;
        }
        if (curIdx >= totalF) {
          onProgress(28, "AE FRAMES READY · STARTING RIFE GPU...");
          launchRifeWorker();
          return;
        }
        var endIdx = Math.min(totalF - 1, curIdx + chunk - 1);
        var pct = 4 + Math.round((curIdx / totalF) * 24);
        onProgress(pct, "CAPTURING AE FRAMES " + (curIdx + 1) + "/" + totalF + "...");
        setTimeout(function () {
          self.runJSX(
            "Aether.interpRenderFrameChunk(" + info.layerIndex + ", " + curIdx + ", " + endIdx + ', "' + escFramesDir + '")',
            function () {
              curIdx = endIdx + 1;
              nextRenderChunk();
            },
            function (rErr) {
              self._cleanupDir(framesDir);
              failOut(rErr || "Frame capture failed");
            },
            true
          );
        }, 20);
      }

      nextRenderChunk();
    }, failOut, true);
  };

  window.AetherInterp = AetherInterp;
})(window);
