(function (window) {
  "use strict";

  var nodeFs = null;
  var nodePath = null;
  var nodeOs = null;
  var nodeCp = null;
  try {
    var reqFn = typeof require === "function" ? require : (window.cep_node && typeof window.cep_node.require === "function" ? window.cep_node.require : null);
    if (reqFn) {
      nodeFs = reqFn("fs");
      nodePath = reqFn("path");
      nodeOs = reqFn("os");
      nodeCp = reqFn("child_process");
    }
  } catch (e) {}

  // Precomputed STFT tables (N = 2048, 75% overlap hop = 512)
  var FFT_N = 2048;
  var FFT_HALF = FFT_N >> 1;
  var STFT_HOP = 512;
  var FFT_REV = null;
  var FFT_COS = null;
  var FFT_SIN = null;
  var HANN_WIN = null;

  function ensureFFTTables() {
    if (FFT_REV) return;
    FFT_REV = new Uint16Array(FFT_N);
    FFT_COS = new Float64Array(FFT_HALF);
    FFT_SIN = new Float64Array(FFT_HALF);
    HANN_WIN = new Float32Array(FFT_N);

    var bits = 11; // log2(2048)
    for (var i = 0; i < FFT_N; i++) {
      var r = 0;
      for (var b = 0; b < bits; b++) {
        if ((i >> b) & 1) r |= 1 << (bits - 1 - b);
      }
      FFT_REV[i] = r;
      HANN_WIN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / FFT_N));
    }
    for (var k = 0; k < FFT_HALF; k++) {
      var ang = (2 * Math.PI * k) / FFT_N;
      FFT_COS[k] = Math.cos(ang);
      FFT_SIN[k] = Math.sin(ang);
    }
  }

  function fft(re, im, inverse) {
    ensureFFTTables();
    for (var i = 0; i < FFT_N; i++) {
      var j = FFT_REV[i];
      if (i < j) {
        var tr = re[i]; re[i] = re[j]; re[j] = tr;
        var ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (var size = 2; size <= FFT_N; size <<= 1) {
      var half = size >> 1;
      var step = FFT_N / size;
      for (var start = 0; start < FFT_N; start += size) {
        for (var k = 0; k < half; k++) {
          var tIdx = k * step;
          var wr = FFT_COS[tIdx];
          var wi = inverse ? FFT_SIN[tIdx] : -FFT_SIN[tIdx];
          var eIdx = start + k;
          var oIdx = eIdx + half;
          var pr = wr * re[oIdx] - wi * im[oIdx];
          var pi = wr * im[oIdx] + wi * re[oIdx];
          re[oIdx] = re[eIdx] - pr;
          im[oIdx] = im[eIdx] - pi;
          re[eIdx] += pr;
          im[eIdx] += pi;
        }
      }
    }
    if (inverse) {
      var invN = 1 / FFT_N;
      for (var m = 0; m < FFT_N; m++) {
        re[m] *= invN;
        im[m] *= invN;
      }
    }
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function AetherAudio(canvas, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.extraCanvases = [];
    this.cb = callbacks || {};
    this.audioCtx = null;
    this.origBuffer = null;
    this.vocalBuffer = null;
    this.sourceInfo = null; // { name, path, layerIndex, inPoint, outPoint, startTime }
    this.nativeDuration = 0;
    this.peaks = [];
    this.beats = [];
    this.sensitivity = 65;
    this.band = "all"; // all | kick | snare
    this.vocalMode = "music"; // music | noise
    this.auditionMode = "orig"; // orig | vocal
    this.playNode = null;
    this.isPlaying = false;
    this.playhead = 0;

    this._bindCanvas();
    this.resize();
  }

  AetherAudio.prototype._ensureCtx = function () {
    if (!this.audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AC();
    }
    if (this.audioCtx.state === "suspended") this.audioCtx.resume();
    return this.audioCtx;
  };

  AetherAudio.prototype._sizeCanvas = function (canvas, ctx) {
    if (!canvas || !canvas.parentElement) return null;
    var r = canvas.parentElement.getBoundingClientRect();
    var dpr = Math.max(window.devicePixelRatio || 1, 2);
    var w = Math.max(r.width, 180);
    var h = Math.max(r.height, 90);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w: w, h: h };
  };

  AetherAudio.prototype.addCanvas = function (canvas) {
    if (!canvas) return;
    var ctx = canvas.getContext("2d");
    var entry = { canvas: canvas, ctx: ctx, w: 180, h: 90 };
    this.extraCanvases.push(entry);
    var self = this;
    canvas.addEventListener("click", function (e) {
      var r = canvas.getBoundingClientRect();
      self.playhead = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      self.draw();
    });
    if (typeof ResizeObserver !== "undefined" && canvas.parentElement) {
      var ro = new ResizeObserver(function () {
        var sz = self._sizeCanvas(canvas, ctx);
        if (sz) {
          entry.w = sz.w;
          entry.h = sz.h;
          self.draw();
        }
      });
      ro.observe(canvas.parentElement);
    }
    this.resize();
  };

  AetherAudio.prototype.resize = function () {
    var sz = this._sizeCanvas(this.canvas, this.ctx);
    if (sz) {
      this.width = sz.w;
      this.height = sz.h;
    }
    for (var i = 0; i < this.extraCanvases.length; i++) {
      var item = this.extraCanvases[i];
      var esz = this._sizeCanvas(item.canvas, item.ctx);
      if (esz) {
        item.w = esz.w;
        item.h = esz.h;
      }
    }
    this.draw();
  };

  AetherAudio.prototype._bindCanvas = function () {
    var self = this;
    this.canvas.addEventListener("click", function (e) {
      var r = self.canvas.getBoundingClientRect();
      self.playhead = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      self.draw();
    });
  };

  AetherAudio.prototype.loadFromFile = function (info, onDone, onError) {
    var self = this;
    this.stopPreview();
    this.sourceInfo = info;
    this.vocalBuffer = null;
    this.nativeDuration = info && info.outPoint > info.inPoint ? (info.outPoint - info.inPoint) : 0;

    if (!nodeFs || !info.path || !nodeFs.existsSync(info.path)) {
      if (onError) onError("Direct audio decode unavailable — using AE native beat markers.");
      return;
    }

    function decodeBufferBytes(buf, cleanupPath) {
      try {
        var ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        var ctx = self._ensureCtx();
        ctx.decodeAudioData(ab, function (decoded) {
          if (cleanupPath) { try { nodeFs.unlinkSync(cleanupPath); } catch (eCl) {} }
          self.origBuffer = decoded;
          self._computePeaks();
          self.detectBeats();
          self.draw();
          if (onDone) onDone(self.beats.length, decoded.duration);
        }, function () {
          if (cleanupPath) { try { nodeFs.unlinkSync(cleanupPath); } catch (eCl2) {} }
          if (onError) onError("Codec unsupported by WebAudio — use ADD MARKERS (AE native).");
        });
      } catch (errDec) {
        if (cleanupPath) { try { nodeFs.unlinkSync(cleanupPath); } catch (eCl3) {} }
        if (onError) onError("Decode error: " + errDec.message);
      }
    }

    try {
      var st = nodeFs.statSync(info.path);
      var ext = nodePath ? nodePath.extname(info.path).toLowerCase() : "";
      var isHeavyOrVideo = (st.size > 48 * 1024 * 1024) || /\.(mp4|mov|mkv|avi|webm|m4v|mxf|mts|ts|flv|wmv)$/i.test(ext);
      var ffExe = (window.AetherCore && typeof window.AetherCore.findFfmpegExe === "function")
        ? window.AetherCore.findFfmpegExe()
        : "";

      if (isHeavyOrVideo && nodeCp && ffExe && nodeOs && nodePath) {
        var tmpWav = nodePath.join(nodeOs.tmpdir(), "aether_audio_dec_" + Date.now() + ".wav");
        nodeCp.execFile(
          ffExe,
          ["-y", "-hide_banner", "-loglevel", "error", "-i", info.path, "-vn", "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", tmpWav],
          { windowsHide: true, timeout: 120000 },
          function (ffErr) {
            if (!ffErr && nodeFs.existsSync(tmpWav)) {
              try {
                decodeBufferBytes(nodeFs.readFileSync(tmpWav), tmpWav);
                return;
              } catch (eReadWav) {
                try { nodeFs.unlinkSync(tmpWav); } catch (eRm) {}
              }
            }
            if (st.size <= 256 * 1024 * 1024) {
              decodeBufferBytes(nodeFs.readFileSync(info.path), "");
            } else if (onError) {
              onError("File too large to decode directly in RAM — use ADD MARKERS (AE native).");
            }
          }
        );
        return;
      }

      var buf = nodeFs.readFileSync(info.path);
      decodeBufferBytes(buf, "");
    } catch (err) {
      if (onError) onError("Read error: " + err.message);
    }
  };

  AetherAudio.prototype._computePeaks = function () {
    if (!this.origBuffer) { this.peaks = []; return; }
    var data = this.origBuffer.getChannelData(0);
    var cols = 48;
    var step = Math.max(1, Math.floor(data.length / cols));
    var peaks = [];
    for (var i = 0; i < cols; i++) {
      var max = 0;
      var start = i * step;
      for (var j = 0; j < step && (start + j) < data.length; j += 8) {
        var v = Math.abs(data[start + j]);
        if (v > max) max = v;
      }
      peaks.push(max);
    }
    this.peaks = peaks;
  };

  AetherAudio.prototype.detectBeats = function () {
    if (!this.origBuffer) { this.beats = []; return []; }
    var sr = this.origBuffer.sampleRate;
    var ch0 = this.origBuffer.getChannelData(0);
    var hop = Math.floor(sr * 0.02); // 20ms frames
    var energies = [];

    var lp = 0;
    var alphaLow = 0.08;
    var alphaMid = 0.35;
    var prevLp = 0;

    for (var i = 0; i + hop < ch0.length; i += hop) {
      var sum = 0;
      for (var j = 0; j < hop; j += 2) {
        var s = ch0[i + j];
        if (this.band === "kick") {
          lp += alphaLow * (s - lp);
          sum += lp * lp;
        } else if (this.band === "snare") {
          lp += alphaMid * (s - lp);
          prevLp += alphaLow * (s - prevLp);
          var bp = lp - prevLp;
          sum += bp * bp;
        } else {
          sum += s * s;
        }
      }
      energies.push(Math.sqrt(sum / (hop / 2)));
    }

    var win = 20;
    var mult = 2.1 - (this.sensitivity / 100) * 0.95;
    var minGapFrames = 9;
    var beats = [];
    var lastIdx = -minGapFrames;

    for (var k = 1; k < energies.length - 1; k++) {
      var s0 = Math.max(0, k - win);
      var s1 = Math.min(energies.length, k + win);
      var avg = 0;
      for (var m = s0; m < s1; m++) avg += energies[m];
      avg /= (s1 - s0);

      if (
        energies[k] > avg * mult &&
        energies[k] > 0.035 &&
        energies[k] >= energies[k - 1] &&
        energies[k] >= energies[k + 1] &&
        (k - lastIdx) >= minGapFrames
      ) {
        beats.push(Number(((k * hop) / sr).toFixed(3)));
        lastIdx = k;
      }
    }

    this.beats = beats;
    this.draw();
    return beats;
  };

  AetherAudio.prototype._drawTo = function (ctx, w, h, accent) {
    ctx.clearRect(0, 0, w, h);

    var cols = 48;
    var padX = 10;
    var usableW = w - padX * 2;
    var colW = usableW / cols;
    var baseY = h * 0.62;
    var maxDots = 6;
    var dotStep = 6.5;

    for (var i = 0; i < cols; i++) {
      var val = this.peaks.length ? this.peaks[i] : (0.15 + 0.12 * Math.sin(i * 0.6));
      var nDots = Math.max(1, Math.round(val * maxDots));
      var cx = padX + i * colW + colW * 0.5;
      var played = (i / cols) <= this.playhead;

      for (var d = 0; d < nDots; d++) {
        ctx.fillStyle = played ? "#F2EFE9" : "#3E3E46";
        ctx.beginPath();
        ctx.arc(cx, baseY - d * dotStep, 1.9, 0, Math.PI * 2);
        ctx.fill();
        if (d > 0 && d < 3) {
          ctx.fillStyle = "#26262C";
          ctx.beginPath();
          ctx.arc(cx, baseY + d * dotStep, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    var dur = this.origBuffer ? this.origBuffer.duration : this.nativeDuration;
    if (dur > 0 && this.beats.length) {
      ctx.fillStyle = accent;
      for (var b = 0; b < this.beats.length; b++) {
        var bx = padX + clamp(this.beats[b] / dur, 0, 1) * usableW;
        ctx.fillRect(bx - 0.75, 22, 1.5, h - 30);
        ctx.beginPath();
        ctx.arc(bx, 22, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    var px = padX + this.playhead * usableW;
    ctx.fillStyle = "#F2EFE9";
    ctx.fillRect(px - 0.5, 18, 1, h - 22);
  };

  AetherAudio.prototype.draw = function () {
    var accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#FF4D2A";
    if (this.ctx && this.width && this.height) {
      this._drawTo(this.ctx, this.width, this.height, accent);
    }
    for (var i = 0; i < this.extraCanvases.length; i++) {
      var item = this.extraCanvases[i];
      if (item.ctx && item.w && item.h) {
        this._drawTo(item.ctx, item.w, item.h, accent);
      }
    }
  };

  AetherAudio.prototype.togglePreview = function () {
    if (this.isPlaying) {
      this.stopPreview();
      return false;
    }
    var buf = (this.auditionMode === "vocal" && this.vocalBuffer) ? this.vocalBuffer : this.origBuffer;
    if (!buf) return false;

    var ctx = this._ensureCtx();
    var src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    var offset = this.playhead * buf.duration;
    src.start(0, offset);
    this.playNode = src;
    this.isPlaying = true;
    var self = this;
    src.onended = function () {
      self.isPlaying = false;
      if (self.cb.onPlayState) self.cb.onPlayState(false);
    };
    return true;
  };

  AetherAudio.prototype.stopPreview = function () {
    if (this.playNode) {
      try { this.playNode.stop(); } catch (e) {}
      this.playNode = null;
    }
    this.isPlaying = false;
  };

  AetherAudio.prototype._getOutPath = function () {
    var dir = this.sourceInfo && this.sourceInfo.path ? nodePath.dirname(this.sourceInfo.path) : nodeOs.tmpdir();
    var base = this.sourceInfo ? this.sourceInfo.name.replace(/\.[^.]+$/, "") : "Audio";
    return nodePath.join(dir, base + "_Vocals.wav");
  };

  AetherAudio.prototype._findAetherPython = function () {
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
      try {
        if (nodeFs.existsSync(candidates[i])) return candidates[i];
      } catch (e) {}
    }
    return null;
  };

  AetherAudio.prototype._findVocalScript = function () {
    if (window.AetherCore && typeof window.AetherCore.findHostScript === "function") {
      var hs = window.AetherCore.findHostScript("vocal_ai.py");
      if (hs) return hs;
    }
    if (!nodeFs || !nodePath) return null;
    var candidates = [];
    try {
      if (window.__adobe_cep__ && typeof window.__adobe_cep__.getSystemPath === "function") {
        var extRoot = window.__adobe_cep__.getSystemPath("extension");
        if (extRoot) candidates.push(nodePath.join(extRoot, "host", "vocal_ai.py"));
      }
    } catch (eCep) {}
    try {
      if (window.location && window.location.pathname) {
        var p = decodeURIComponent(window.location.pathname).replace(/^\/([A-Za-z]:)/, "$1");
        candidates.push(nodePath.resolve(nodePath.dirname(p), "..", "host", "vocal_ai.py"));
      }
    } catch (eLoc) {}
    if (typeof __dirname === "string") {
      candidates.push(nodePath.resolve(__dirname, "..", "host", "vocal_ai.py"));
    }
    candidates.push(nodePath.resolve(process.cwd(), "host", "vocal_ai.py"));

    for (var i = 0; i < candidates.length; i++) {
      try {
        if (nodeFs.existsSync(candidates[i])) return candidates[i];
      } catch (e) {}
    }
    return null;
  };

  AetherAudio.prototype._runLocalNeuralEngine = function (onProgress, onComplete, onFallback) {
    var pyExe = this._findAetherPython();
    var scriptPath = this._findVocalScript();
    if (!pyExe || !scriptPath || !nodeCp || !nodeFs || !nodePath || !nodeOs) {
      onFallback();
      return;
    }

    var self = this;
    var tmpIn = nodePath.join(nodeOs.tmpdir(), "aether_in_" + Date.now() + ".wav");
    var outPath = this._getOutPath();

    try {
      onProgress(4, "PREPARING AUDIO FOR NEURAL AI...");
      var inBytes = encodeStereoWAV(this.origBuffer);
      nodeFs.writeFileSync(tmpIn, Buffer.from(inBytes));
    } catch (eWrite) {
      onFallback();
      return;
    }

    // Ensure output directory is writable & unlocked; otherwise use unique tmpdir path
    var finalOut = outPath;
    try {
      var testHandle = nodeFs.openSync(finalOut, "w");
      nodeFs.closeSync(testHandle);
    } catch (eDir) {
      var baseName = nodePath.basename(outPath, ".wav");
      finalOut = nodePath.join(nodeOs.tmpdir(), baseName + "_" + Date.now() + ".wav");
    }

    var spawnOpts = { windowsHide: true };
    if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
      spawnOpts.env = window.AetherCore.getSpawnEnv();
    }
    if (window.AetherDlModal) window.AetherDlModal.reset();
    var child = nodeCp.spawn(pyExe, [scriptPath, tmpIn, finalOut, "--mode", this.vocalMode], spawnOpts);

    var bufOut = "";
    var errOut = "";
    child.stdout.on("data", function (chunk) {
      bufOut += chunk.toString();
      var lines = bufOut.split(/\r?\n/);
      bufOut = lines.pop();
      for (var i = 0; i < lines.length; i++) {
        var m = /^PROGRESS:(\d+):(.+)$/.exec(lines[i].trim());
        if (m) {
          var vp = parseInt(m[1], 10);
          onProgress(vp, m[2]);
          if (window.AetherDlModal) window.AetherDlModal.handleProgressLine(vp, m[2], "DOWNLOADING VOCAL AI MODEL");
        }
      }
    });
    child.stderr.on("data", function (chunk) {
      errOut += chunk.toString();
    });

    child.on("error", function (spawnErr) {
      if (window.AetherDlModal) window.AetherDlModal.hide();
      try { nodeFs.unlinkSync(tmpIn); } catch (e) {}
      onFallback(spawnErr ? spawnErr.message : "Failed launching Python vocal engine.");
    });

    child.on("close", function (code) {
      if (window.AetherDlModal) window.AetherDlModal.hide();
      try { nodeFs.unlinkSync(tmpIn); } catch (e) {}
      if (code !== 0 || !nodeFs.existsSync(finalOut)) {
        var tailErr = (errOut || "").trim().split(/\r?\n/).filter(function (l) { return l.trim(); }).slice(-1)[0] || ("Python vocal engine exited with code " + code);
        onFallback(tailErr);
        return;
      }
      try {
        var bytes = nodeFs.readFileSync(finalOut);
        var ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        self._ensureCtx().decodeAudioData(ab, function (decoded) {
          self.vocalBuffer = decoded;
          onProgress(100, "VOCALS ISOLATED (AI)");
          if (onComplete) onComplete(finalOut);
        }, function () {
          onProgress(100, "VOCALS ISOLATED (AI)");
          if (onComplete) onComplete(finalOut);
        });
      } catch (eDec) {
        onFallback(eDec ? eDec.message : "Failed decoding neural vocal output.");
      }
    });
  };

  AetherAudio.prototype._tryExternalCLI = function (onFound, onMissing) {
    if (!nodeCp || !nodeFs || !this.sourceInfo || !this.sourceInfo.path || this.vocalMode !== "music") {
      onMissing();
      return;
    }
    var probeCmd = process.platform === "win32" ? "where" : "which";

    nodeCp.execFile(probeCmd, ["audio-separator"], { timeout: 1500 }, function (err, stdout) {
      if (!err && stdout && stdout.trim()) {
        onFound("audio-separator", stdout.trim().split(/\r?\n/)[0]);
        return;
      }
      nodeCp.execFile(probeCmd, ["demucs"], { timeout: 1500 }, function (err2, stdout2) {
        if (!err2 && stdout2 && stdout2.trim()) {
          onFound("demucs", stdout2.trim().split(/\r?\n/)[0]);
          return;
        }
        onMissing();
      });
    });
  };

  AetherAudio.prototype._runExternalCLI = function (toolName, onProgress, onComplete, onFallback) {
    var self = this;
    var tmpOut = nodePath.join(nodeOs.tmpdir(), "aether_stems_" + Date.now());
    try { nodeFs.mkdirSync(tmpOut, { recursive: true }); } catch (e) {}

    onProgress(18, "RUNNING AI STEM MODEL (" + toolName.toUpperCase() + ")...");
    var args = toolName === "demucs"
      ? ["--two-stems=vocals", "-o", tmpOut, this.sourceInfo.path]
      : [this.sourceInfo.path, "--single_stem=Vocals", "--output_dir=" + tmpOut, "--output_format=WAV"];

    nodeCp.execFile(toolName, args, { timeout: 300000 }, function (err) {
      function cleanTmp() {
        try { if (nodeFs.rmSync) nodeFs.rmSync(tmpOut, { recursive: true, force: true }); } catch (eRm) {}
      }
      if (err) {
        cleanTmp();
        onFallback();
        return;
      }
      var foundWav = findFirstWav(tmpOut);
      if (!foundWav) {
        cleanTmp();
        onFallback();
        return;
      }
      try {
        var bytes = nodeFs.readFileSync(foundWav);
        cleanTmp();
        var outPath = self._getOutPath();
        try {
          nodeFs.writeFileSync(outPath, bytes);
        } catch (eWr) {
          outPath = nodePath.join(nodeOs.tmpdir(), nodePath.basename(outPath));
          nodeFs.writeFileSync(outPath, bytes);
        }
        var ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        self._ensureCtx().decodeAudioData(ab, function (decoded) {
          self.vocalBuffer = decoded;
          onProgress(100, "VOCALS ISOLATED (AI)");
          if (onComplete) onComplete(outPath);
        }, function () {
          onProgress(100, "VOCALS ISOLATED (AI)");
          if (onComplete) onComplete(outPath);
        });
      } catch (eRead) {
        onFallback();
      }
    });
  };

  function findFirstWav(dir) {
    try {
      var list = nodeFs.readdirSync(dir);
      for (var i = 0; i < list.length; i++) {
        var full = nodePath.join(dir, list[i]);
        var st = nodeFs.statSync(full);
        if (st.isDirectory()) {
          var sub = findFirstWav(full);
          if (sub) return sub;
        } else if (/vocal.*\.wav$/i.test(list[i]) || /\.wav$/i.test(list[i])) {
          return full;
        }
      }
    } catch (e) {}
    return null;
  }

  /**
   * Full-Bandwidth STFT Vocal Isolation Engine:
   * - MUSIC mode: Stereo Mid-Side Spectral Azimuth Subtraction + Inter-Channel Coherence
   *   + 9-frame Temporal Harmonic-Percussive Separation (HPSS) + Full-Bandwidth Air Gate
   * - NOISY SCENE mode: 2-Pass Minimum-Statistics Noise PSD + Decision-Directed Wiener Filter
   * (Also auto-uses local audio-separator / demucs CLI if installed on PATH.)
   */
  AetherAudio.prototype.isolateVocals = function (onProgress, onComplete, onError) {
    var self = this;
    if (!this.origBuffer) {
      if (onError) onError("Load an audio layer first (click LOAD).");
      return;
    }
    if (!nodeFs || !nodePath) {
      if (onError) onError("Node.js fs required for WAV export.");
      return;
    }

    onProgress(5, "INITIALIZING NEURAL ENGINE...");

    this._runLocalNeuralEngine(onProgress, onComplete, function (neuralReason) {
      var notifyFallback = function () {
        if (neuralReason) {
          onProgress(8, "AI FALLBACK (" + String(neuralReason).slice(0, 42).toUpperCase() + ")...");
        }
        self._runSTFTVocalIsolation(onProgress, onComplete, onError);
      };
      self._tryExternalCLI(
        function (toolName) {
          self._runExternalCLI(toolName, onProgress, onComplete, notifyFallback);
        },
        notifyFallback
      );
    });
  };

  AetherAudio.prototype._runSTFTVocalIsolation = function (onProgress, onComplete, onError) {
    var self = this;
    try {
      ensureFFTTables();
      var buf = this.origBuffer;
      var sr = buf.sampleRate;
      var len = buf.length;
      var isStereo = buf.numberOfChannels > 1;
      var L = buf.getChannelData(0);
      var R = isStereo ? buf.getChannelData(1) : L;
      var mode = this.vocalMode; // "music" | "noise"

      var binFreq = new Float32Array(FFT_HALF + 1);
      for (var k = 0; k <= FFT_HALF; k++) {
        binFreq[k] = (k * sr) / FFT_N;
      }

      var totalFrames = Math.max(1, Math.ceil((len + FFT_N) / STFT_HOP));
      var outSamples = new Float32Array(len);
      var normAcc = new Float32Array(len);

      if (mode === "noise") {
        this._processNoisySceneSTFT(L, R, isStereo, sr, len, totalFrames, binFreq, outSamples, normAcc, onProgress, function () {
          self._finalizeVocalExport(outSamples, normAcc, sr, len, onProgress, onComplete, onError);
        });
      } else {
        this._processMusicSTFT(L, R, isStereo, sr, len, totalFrames, binFreq, outSamples, normAcc, onProgress, function () {
          self._finalizeVocalExport(outSamples, normAcc, sr, len, onProgress, onComplete, onError);
        });
      }
    } catch (err) {
      if (onError) onError("Vocal DSP failed: " + err.message);
    }
  };

  AetherAudio.prototype._processMusicSTFT = function (L, R, isStereo, sr, len, totalFrames, binFreq, outSamples, normAcc, onProgress, onDone) {
    var RING = 9;
    var HALF_RING = 4;
    var ring = [];
    for (var r = 0; r < RING; r++) {
      ring.push({
        mr: new Float32Array(FFT_HALF + 1),
        mi: new Float32Array(FFT_HALF + 1),
        magM: new Float32Array(FFT_HALF + 1),
        magS: new Float32Array(FFT_HALF + 1),
        coh: new Float32Array(FFT_HALF + 1),
        voicePresence: 0
      });
    }

    var reL = new Float64Array(FFT_N);
    var imL = new Float64Array(FFT_N);
    var reR = new Float64Array(FFT_N);
    var imR = new Float64Array(FFT_N);
    var outRe = new Float64Array(FFT_N);
    var outIm = new Float64Array(FFT_N);
    var rawGain = new Float32Array(FFT_HALF + 1);
    var smoothGain = new Float32Array(FFT_HALF + 1);
    var prevGain = new Float32Array(FFT_HALF + 1);
    for (var p = 0; p <= FFT_HALF; p++) prevGain[p] = 0.5;

    // Bin indices for vocal core (220Hz..3800Hz) and sub-bass kick taper (< 75Hz..120Hz)
    var kLowVoice = Math.max(1, Math.round((220 * FFT_N) / sr));
    var kHighVoice = Math.min(FFT_HALF, Math.round((3800 * FFT_N) / sr));
    var subTaper = new Float32Array(FFT_HALF + 1);
    for (var bf = 0; bf <= FFT_HALF; bf++) {
      var f = binFreq[bf];
      if (f < 75) subTaper[bf] = 0.01;
      else if (f < 120) subTaper[bf] = 0.01 + 0.99 * 0.5 * (1 - Math.cos(Math.PI * ((f - 75) / 45)));
      else subTaper[bf] = 1.0;
    }

    var frameIdx = 0;
    var emitted = 0;
    var CHUNK = 180;

    function emitCenterFrame(cfIdx) {
      var cSlot = ring[cfIdx % RING];
      var centerOffset = cfIdx * STFT_HOP - (FFT_N >> 1);
      var vp = cSlot.voicePresence;

      for (var k = 0; k <= FFT_HALF; k++) {
        var f = binFreq[k];
        var mMag = cSlot.magM[k];
        var sMag = cSlot.magS[k];

        // 1. Stereo Mid-Side Spectral Azimuth Mask
        var mAz = 1.0;
        if (isStereo) {
          var sub = Math.max(0, mMag - 1.35 * sMag) / (mMag + 1e-12);
          var cohGate = clamp((cSlot.coh[k] + 0.15) / 1.15, 0, 1);
          mAz = Math.pow(sub * cohGate, 1.35);
        }

        // 2. 9-Frame Temporal Mean + Local Spectral Floor (HPSS)
        var tMean = 0;
        for (var t = -HALF_RING; t <= HALF_RING; t++) {
          var idx = cfIdx + t;
          if (idx < 0) idx = 0;
          if (idx >= totalFrames) idx = totalFrames - 1;
          tMean += ring[idx % RING].magM[k];
        }
        tMean /= RING;

        var fSum = 0;
        var fCnt = 0;
        for (var fk = Math.max(1, k - 6); fk <= Math.min(FFT_HALF, k + 6); fk++) {
          if (Math.abs(fk - k) <= 1) continue;
          fSum += cSlot.magM[fk];
          fCnt++;
        }
        var fFloor = fCnt > 0 ? (fSum / fCnt) : mMag;
        var prom = mMag / (fFloor + 1e-12);

        var mHarm = 1.0;
        if (!isStereo) {
          // Mono fallback: extract tonal vocal harmonics & suppress broadband accompaniment
          var monoProm = clamp((prom - 1.05) * 0.85, 0.08, 1.0);
          var monoPersist = clamp(tMean / (mMag + 1e-12), 0.35, 1.0);
          mHarm = monoProm * (0.45 + 0.55 * monoPersist);
        } else if (mMag > tMean * 2.1 && prom < 1.45) {
          // Broadband percussive transient (snare crack / rim / hi-hat transient)
          mHarm = 0.28;
        } else if (prom > 1.35) {
          // Strong harmonic peak (vocal formant)
          mHarm = clamp(0.8 + (prom - 1.35) * 0.2, 0.8, 1.0);
        }

        // 3. Full-Bandwidth Frequency Contour (NO 4.4kHz low-pass cutoff!)
        var wAir = (f > 5200) ? (0.18 + 0.82 * vp) : 1.0;
        rawGain[k] = clamp(mAz * mHarm * wAir, 0.015, 1.0);
      }

      // Spectral bin smoothing + light temporal EMA + clean sub-bass kick taper
      smoothGain[0] = rawGain[0] * subTaper[0];
      smoothGain[FFT_HALF] = rawGain[FFT_HALF] * subTaper[FFT_HALF];
      for (var sk = 1; sk < FFT_HALF; sk++) {
        var sg = (0.15 * rawGain[sk - 1] + 0.70 * rawGain[sk] + 0.15 * rawGain[sk + 1]) * subTaper[sk];
        prevGain[sk] = 0.22 * prevGain[sk] + 0.78 * sg;
        smoothGain[sk] = prevGain[sk];
      }

      outRe[0] = cSlot.mr[0] * smoothGain[0];
      outIm[0] = 0;
      outRe[FFT_HALF] = cSlot.mr[FFT_HALF] * smoothGain[FFT_HALF];
      outIm[FFT_HALF] = 0;
      for (var rk = 1; rk < FFT_HALF; rk++) {
        var g = smoothGain[rk];
        var vr = cSlot.mr[rk] * g;
        var vi = cSlot.mi[rk] * g;
        outRe[rk] = vr;
        outIm[rk] = vi;
        outRe[FFT_N - rk] = vr;
        outIm[FFT_N - rk] = -vi;
      }

      fft(outRe, outIm, true);

      for (var n = 0; n < FFT_N; n++) {
        var sampleIdx = centerOffset + n;
        if (sampleIdx >= 0 && sampleIdx < len) {
          var w = HANN_WIN[n];
          outSamples[sampleIdx] += outRe[n] * w;
          normAcc[sampleIdx] += w * w;
        }
      }
      emitted++;
    }

    function step() {
      var endFrame = Math.min(totalFrames, frameIdx + CHUNK);
      for (; frameIdx < endFrame; frameIdx++) {
        var offset = frameIdx * STFT_HOP - (FFT_N >> 1);
        for (var n = 0; n < FFT_N; n++) {
          var sIdx = offset + n;
          var w = HANN_WIN[n];
          var lv = (sIdx >= 0 && sIdx < len) ? L[sIdx] : 0;
          reL[n] = lv * w;
          imL[n] = 0;
          if (isStereo) {
            var rv = (sIdx >= 0 && sIdx < len) ? R[sIdx] : 0;
            reR[n] = rv * w;
            imR[n] = 0;
          }
        }

        fft(reL, imL, false);
        if (isStereo) fft(reR, imR, false);

        var slot = ring[frameIdx % RING];
        var centerVoiceE = 0;
        var sideVoiceE = 0;

        for (var k = 0; k <= FFT_HALF; k++) {
          var lr = reL[k];
          var li = imL[k];
          var rr = isStereo ? reR[k] : lr;
          var ri = isStereo ? imR[k] : li;

          var mr = 0.5 * (lr + rr);
          var mi = 0.5 * (li + ri);
          var sr_r = 0.5 * (lr - rr);
          var sr_i = 0.5 * (li - ri);

          var magM = Math.sqrt(mr * mr + mi * mi);
          var magS = isStereo ? Math.sqrt(sr_r * sr_r + sr_i * sr_i) : 0;
          var coh = 1.0;
          if (isStereo) {
            var magLR = Math.sqrt((lr * lr + li * li) * (rr * rr + ri * ri)) + 1e-12;
            coh = clamp((lr * rr + li * ri) / magLR, -1, 1);
          }

          slot.mr[k] = mr;
          slot.mi[k] = mi;
          slot.magM[k] = magM;
          slot.magS[k] = magS;
          slot.coh[k] = coh;

          if (k >= kLowVoice && k <= kHighVoice) {
            centerVoiceE += Math.max(0, magM - 1.2 * magS);
            sideVoiceE += magS;
          }
        }

        slot.voicePresence = isStereo
          ? clamp(centerVoiceE / (centerVoiceE + sideVoiceE * 1.15 + 1e-9), 0, 1)
          : 0.85;

        if (frameIdx >= HALF_RING) {
          emitCenterFrame(frameIdx - HALF_RING);
        }
      }

      if (frameIdx < totalFrames) {
        var pct = 12 + Math.round((frameIdx / totalFrames) * 73);
        onProgress(pct, "SEPARATING VOCAL SPECTRUM...");
        setTimeout(step, 0);
      } else {
        while (emitted < totalFrames) {
          emitCenterFrame(emitted);
        }
        onDone();
      }
    }

    setTimeout(step, 0);
  };

  AetherAudio.prototype._processNoisySceneSTFT = function (L, R, isStereo, sr, len, totalFrames, binFreq, outSamples, normAcc, onProgress, onDone) {
    // Pass 1: Block-minimum noise PSD estimation (~0.8s blocks)
    var re = new Float64Array(FFT_N);
    var im = new Float64Array(FFT_N);
    var noisePSD = new Float32Array(FFT_HALF + 1);
    for (var i = 0; i <= FFT_HALF; i++) noisePSD[i] = 1e9;

    var blockPSD = new Float32Array(FFT_HALF + 1);
    var blockFrames = Math.max(4, Math.round((0.8 * sr) / STFT_HOP));
    var blockCount = 0;
    var scanIdx = 0;
    var SCAN_STEP = 2; // Sample every 2nd frame for fast noise profiling

    function pass1Step() {
      var end = Math.min(totalFrames, scanIdx + 280);
      for (; scanIdx < end; scanIdx += SCAN_STEP) {
        var offset = scanIdx * STFT_HOP - (FFT_N >> 1);
        for (var n = 0; n < FFT_N; n++) {
          var sIdx = offset + n;
          var s = (sIdx >= 0 && sIdx < len) ? (isStereo ? 0.5 * (L[sIdx] + R[sIdx]) : L[sIdx]) : 0;
          re[n] = s * HANN_WIN[n];
          im[n] = 0;
        }
        fft(re, im, false);
        for (var k = 0; k <= FFT_HALF; k++) {
          blockPSD[k] += re[k] * re[k] + im[k] * im[k];
        }
        blockCount++;
        if (blockCount >= blockFrames / SCAN_STEP) {
          for (var bk = 0; bk <= FFT_HALF; bk++) {
            var meanP = blockPSD[bk] / blockCount;
            if (meanP > 1e-12 && meanP < noisePSD[bk]) noisePSD[bk] = meanP;
            blockPSD[bk] = 0;
          }
          blockCount = 0;
        }
      }

      if (scanIdx < totalFrames) {
        var pct1 = 10 + Math.round((scanIdx / totalFrames) * 20);
        onProgress(pct1, "PROFILING SCENE NOISE FLOOR...");
        setTimeout(pass1Step, 0);
      } else {
        if (blockCount > 0) {
          for (var rk = 0; rk <= FFT_HALF; rk++) {
            var mp = blockPSD[rk] / blockCount;
            if (mp > 1e-12 && mp < noisePSD[rk]) noisePSD[rk] = mp;
            if (noisePSD[rk] >= 1e8) noisePSD[rk] = 1e-9;
          }
        }
        startPass2();
      }
    }

    function startPass2() {
      var prevPostGain2 = new Float32Array(FFT_HALF + 1);
      var rawGain = new Float32Array(FFT_HALF + 1);
      var smoothGain = new Float32Array(FFT_HALF + 1);
      for (var p = 0; p <= FFT_HALF; p++) prevPostGain2[p] = 1.0;

      var subTaper = new Float32Array(FFT_HALF + 1);
      for (var bf = 0; bf <= FFT_HALF; bf++) {
        var f = binFreq[bf];
        if (f < 55) subTaper[bf] = 0.03;
        else if (f < 95) subTaper[bf] = 0.03 + 0.97 * 0.5 * (1 - Math.cos(Math.PI * ((f - 55) / 40)));
        else subTaper[bf] = 1.0;
      }

      var frameIdx = 0;
      var CHUNK = 220;

      function pass2Step() {
        var endF = Math.min(totalFrames, frameIdx + CHUNK);
        for (; frameIdx < endF; frameIdx++) {
          var offset = frameIdx * STFT_HOP - (FFT_N >> 1);
          for (var n = 0; n < FFT_N; n++) {
            var sIdx = offset + n;
            var s = (sIdx >= 0 && sIdx < len) ? (isStereo ? 0.5 * (L[sIdx] + R[sIdx]) : L[sIdx]) : 0;
            re[n] = s * HANN_WIN[n];
            im[n] = 0;
          }
          fft(re, im, false);

          for (var k = 0; k <= FFT_HALF; k++) {
            var pwr = re[k] * re[k] + im[k] * im[k];
            var nEst = noisePSD[k] * 2.1 + 1e-12;
            var postSNR = pwr / nEst;
            var priorSNR = 0.86 * prevPostGain2[k] + 0.14 * Math.max(0, postSNR - 1.0);
            var wGain = clamp((priorSNR / (1.0 + priorSNR)) * subTaper[k], 0.03, 1.0);
            rawGain[k] = wGain;
            prevPostGain2[k] = wGain * wGain * postSNR;
          }

          smoothGain[0] = rawGain[0];
          smoothGain[FFT_HALF] = rawGain[FFT_HALF];
          for (var sk = 1; sk < FFT_HALF; sk++) {
            smoothGain[sk] = 0.15 * rawGain[sk - 1] + 0.70 * rawGain[sk] + 0.15 * rawGain[sk + 1];
          }

          re[0] *= smoothGain[0];
          im[0] = 0;
          re[FFT_HALF] *= smoothGain[FFT_HALF];
          im[FFT_HALF] = 0;
          for (var rk = 1; rk < FFT_HALF; rk++) {
            var g = smoothGain[rk];
            re[rk] *= g;
            im[rk] *= g;
            re[FFT_N - rk] = re[rk];
            im[FFT_N - rk] = -im[rk];
          }

          fft(re, im, true);

          for (var m = 0; m < FFT_N; m++) {
            var outIdx = offset + m;
            if (outIdx >= 0 && outIdx < len) {
              var w = HANN_WIN[m];
              outSamples[outIdx] += re[m] * w;
              normAcc[outIdx] += w * w;
            }
          }
        }

        if (frameIdx < totalFrames) {
          var pct2 = 30 + Math.round((frameIdx / totalFrames) * 55);
          onProgress(pct2, "DENOISING DIALOGUE SPECTRUM...");
          setTimeout(pass2Step, 0);
        } else {
          onDone();
        }
      }

      setTimeout(pass2Step, 0);
    }

    setTimeout(pass1Step, 0);
  };

  AetherAudio.prototype._finalizeVocalExport = function (outSamples, normAcc, sr, len, onProgress, onComplete, onError) {
    try {
      var peak = 0;
      for (var i = 0; i < len; i++) {
        var v = outSamples[i] / Math.max(normAcc[i], 1e-6);
        outSamples[i] = v;
        var a = Math.abs(v);
        if (a > peak) peak = a;
      }

      var normGain = 1.0;
      if (peak > 0.94) {
        normGain = 0.94 / peak;
      } else if (peak > 0.02 && peak < 0.55) {
        normGain = Math.min(3.5, 0.85 / peak);
      }
      if (normGain !== 1.0) {
        for (var j = 0; j < len; j++) {
          outSamples[j] = clamp(outSamples[j] * normGain, -0.98, 0.98);
        }
      }

      var ctx = this._ensureCtx();
      var rendered = ctx.createBuffer(1, len, sr);
      rendered.getChannelData(0).set(outSamples);
      this.vocalBuffer = rendered;

      onProgress(90, "WRITING WAV & IMPORTING TO AE...");
      var wavBytes = encodeWAV(rendered);
      var outPath = this._getOutPath();

      try {
        nodeFs.writeFileSync(outPath, Buffer.from(wavBytes));
      } catch (e) {
        outPath = nodePath.join(nodeOs.tmpdir(), nodePath.basename(outPath));
        nodeFs.writeFileSync(outPath, Buffer.from(wavBytes));
      }

      onProgress(100, "VOCALS ISOLATED");
    } catch (err) {
      if (onError) onError("WAV export failed: " + err.message);
      return;
    }
    if (onComplete) onComplete(outPath);
  };

  function encodeStereoWAV(audioBuffer) {
    var ch0 = audioBuffer.getChannelData(0);
    var ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : ch0;
    var len = ch0.length;
    var sampleRate = audioBuffer.sampleRate;
    var buffer = new ArrayBuffer(44 + len * 4);
    var view = new DataView(buffer);

    function writeStr(off, str) {
      for (var i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
    }

    writeStr(0, "RIFF");
    view.setUint32(4, 36 + len * 4, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 2, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 4, true);
    view.setUint16(32, 4, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, len * 4, true);

    var offset = 44;
    for (var i = 0; i < len; i++, offset += 4) {
      var l = Math.max(-1, Math.min(1, ch0[i]));
      var r = Math.max(-1, Math.min(1, ch1[i]));
      view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7FFF, true);
      view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7FFF, true);
    }
    return new Uint8Array(buffer);
  }

  function encodeWAV(audioBuffer) {
    var samples = audioBuffer.getChannelData(0);
    var sampleRate = audioBuffer.sampleRate;
    var buffer = new ArrayBuffer(44 + samples.length * 2);
    var view = new DataView(buffer);

    function writeStr(off, str) {
      for (var i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
    }

    writeStr(0, "RIFF");
    view.setUint32(4, 36 + samples.length * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, samples.length * 2, true);

    var offset = 44;
    for (var i = 0; i < samples.length; i++, offset += 2) {
      var s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
    return new Uint8Array(buffer);
  }

  window.AetherAudio = AetherAudio;
})(window);
