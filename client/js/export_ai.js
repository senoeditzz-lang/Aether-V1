/* ==========================================================================
   AETHER TURBO EXPORT — Crash-Resilient Headless aerender + FFmpeg Supervisor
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

  var PRESET_META = {
    h264:       { label: "MP4 (H.264)",         ext: ".mp4" },
    hevc10:     { label: "MP4 (HEVC 10-bit)",   ext: ".mp4" },
    prores422:  { label: "ProRes 422",          ext: ".mov" },
    prores4444: { label: "ProRes 4444 (Alpha)", ext: ".mov" },
    vp9:        { label: "WebM (VP9)",          ext: ".webm" },
    png:        { label: "PNG Sequence",        ext: "" }
  };

  var state = {
    range: "work",
    preset: "h264",
    qual: "high",
    enc: "gpu",
    workers: 1,
    memCap: 65,
    compInfo: null,
    running: false,
    paused: false,
    aborted: false,
    activeChildren: [],
    hwEncodersCache: null,
    logOpen: false
  };

  // ==================== PATHS & PERSISTENCE ====================
  function getAetherHomeDir() {
    if (!path || !os) return "";
    return path.join(os.homedir(), ".aether");
  }

  function getJobFilePath() {
    var dir = getAetherHomeDir();
    return dir && path ? path.join(dir, "render_job.json") : "";
  }

  function ensureDir(dirPath) {
    if (!fs || !dirPath) return;
    if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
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

  function writeJobMetadata(job) {
    var jp = getJobFilePath();
    if (!fs || !jp) return;
    try {
      ensureDir(path.dirname(jp));
      fs.writeFileSync(jp, JSON.stringify(job, null, 2), "utf8");
    } catch (e) {}
  }

  function readJobMetadata() {
    var jp = getJobFilePath();
    if (!fs || !jp || !fs.existsSync(jp)) return null;
    try {
      var parsed = JSON.parse(fs.readFileSync(jp, "utf8"));
      if (parsed && parsed.status !== "done" && parsed.tempDir && fs.existsSync(parsed.tempDir)) {
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  function removeJobMetadata() {
    var jp = getJobFilePath();
    if (fs && jp && fs.existsSync(jp)) {
      try { fs.unlinkSync(jp); } catch (e) {}
    }
  }

  // ==================== LOGGING & UI HELPERS ====================
  var activeQueueId = 0;

  function appendLog(line) {
    var box = document.getElementById("exp-log-box");
    if (box) {
      var ts = new Date().toTimeString().slice(0, 8);
      box.textContent += "[" + ts + "] " + line + "\n";
      if (box.textContent.length > 12000) {
        box.textContent = box.textContent.slice(-9000);
      }
      box.scrollTop = box.scrollHeight;
    }
    if (activeQueueId && window.AetherQueue) {
      window.AetherQueue.addLog(activeQueueId, line);
    }
  }

  function setStage(stageText) {
    var badge = document.getElementById("exp-stage-badge");
    if (badge) badge.textContent = stageText;
  }

  function setFooterStatus(msg, type) {
    if (typeof window._aetherSetStatus === "function") {
      window._aetherSetStatus(msg, type || "ok");
    }
  }

  function formatDuration(sec) {
    var s = Math.max(0, Math.round(sec));
    if (s < 60) return s + "s";
    var m = Math.floor(s / 60);
    var r = s % 60;
    if (m < 60) return m + "m " + r + "s";
    var h = Math.floor(m / 60);
    return h + "h " + (m % 60) + "m";
  }

  function updateProgress(doneFrames, totalFrames, startMs, msg) {
    var fill = document.getElementById("exp-prog-fill");
    var pctEl = document.getElementById("exp-prog-pct");
    var msgEl = document.getElementById("exp-prog-msg");
    var fEl = document.getElementById("exp-stat-frame");
    var fpsEl = document.getElementById("exp-stat-fps");
    var elapEl = document.getElementById("exp-stat-elapsed");
    var etaEl = document.getElementById("exp-stat-eta");

    var pct = totalFrames > 0 ? Math.min(100, Math.round((doneFrames / totalFrames) * 100)) : 0;
    if (fill) fill.style.width = pct + "%";
    if (pctEl) pctEl.textContent = pct + "%";
    if (msgEl && msg) msgEl.textContent = String(msg).toUpperCase();
    if (activeQueueId && window.AetherQueue) {
      window.AetherQueue.setProgress(activeQueueId, pct, msg || "");
    }
    if (fEl) fEl.textContent = doneFrames + " / " + totalFrames;

    var elapsed = Math.max(0.1, (Date.now() - startMs) / 1000);
    if (elapEl) elapEl.textContent = formatDuration(elapsed);
    var fps = doneFrames > 0 ? (doneFrames / elapsed) : 0;
    if (fpsEl) fpsEl.textContent = fps > 0 ? fps.toFixed(1) + " FPS" : "— FPS";
    if (etaEl) {
      if (fps > 0 && doneFrames < totalFrames) {
        etaEl.textContent = formatDuration((totalFrames - doneFrames) / fps);
      } else if (totalFrames > 0 && doneFrames >= totalFrames) {
        etaEl.textContent = "0s";
      } else {
        etaEl.textContent = "—";
      }
    }
  }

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

  // ==================== COMP INFO & RESUME BANNER ====================
  function buildDefaultOutPath(info) {
    if (!path || !os) return "";
    var baseDir = (info && info.projectDir) || path.join(os.homedir(), "Desktop");
    var safeName = String((info && info.compName) || "Comp").replace(/[^\w\-]+/g, "_");
    var meta = PRESET_META[state.preset] || PRESET_META.h264;
    if (state.preset === "png") {
      return path.join(baseDir, safeName + "_PNG_Seq");
    }
    return path.join(baseDir, safeName + "_Turbo" + meta.ext);
  }

  function refreshCompInfo(cb) {
    evalAether("exportGetCompInfo()", function (res) {
      var pill = document.getElementById("exp-comp-pill");
      var outIn = document.getElementById("exp-out-path");
      if (res && res.ok && res.data) {
        state.compInfo = res.data;
        if (pill) pill.textContent = res.data.compName + " · " + res.data.width + "×" + res.data.height + " · " + res.data.fps + "fps";
        if (outIn && (!outIn.value || !outIn.dataset.userEdited)) {
          outIn.value = buildDefaultOutPath(res.data);
        }
      } else {
        state.compInfo = null;
        if (pill) pill.textContent = "No Comp";
      }
      if (cb) cb(state.compInfo, res);
    });
  }

  function syncResumeBanner() {
    var banner = document.getElementById("exp-resume-banner");
    var txt = document.getElementById("exp-resume-txt");
    if (!banner) return;
    var job = readJobMetadata();
    if (!job || state.running) {
      banner.style.display = "none";
      return;
    }
    var lastF = findHighestValidFrame(job.tempDir, job.startFrame, job.endFrame);
    var done = Math.max(0, lastF - job.startFrame + 1);
    var total = Math.max(1, job.endFrame - job.startFrame + 1);
    if (txt) txt.textContent = "Interrupted Job: " + job.compName + " (" + done + " / " + total + " frames rendered)";
    banner.style.display = "flex";
  }

  // ==================== FRAME SCAN & CLEANUP ====================
  function frameFilePath(tempDir, frameNum) {
    var s = String(frameNum);
    while (s.length < 5) s = "0" + s;
    return path.join(tempDir, "frame_" + s + ".png");
  }

  function findLowestValidFrame(dirPath, minFrame, maxFrame) {
    if (!fs || !path || !dirPath || !fs.existsSync(dirPath)) return -1;
    var best = Infinity;
    try {
      var files = fs.readdirSync(dirPath);
      for (var i = 0; i < files.length; i++) {
        var m = /^frame_(\d+)\.png$/i.exec(files[i]);
        if (!m) continue;
        var num = parseInt(m[1], 10);
        if (num < minFrame || num > maxFrame) continue;
        try {
          if (fs.statSync(path.join(dirPath, files[i])).size > 0 && num < best) best = num;
        } catch (eSt) {}
      }
    } catch (eRd) {}
    return best === Infinity ? -1 : best;
  }

  function findHighestValidFrame(dirPath, minFrame, maxFrame) {
    if (!fs || !path || !dirPath || !fs.existsSync(dirPath)) return minFrame - 1;
    var best = minFrame - 1;
    try {
      var files = fs.readdirSync(dirPath);
      for (var i = 0; i < files.length; i++) {
        var m = /^frame_(\d+)\.png$/i.exec(files[i]);
        if (!m) continue;
        var num = parseInt(m[1], 10);
        if (num < minFrame || num > maxFrame) continue;
        try {
          var st = fs.statSync(path.join(dirPath, files[i]));
          if (st && st.size > 0 && num > best) best = num;
        } catch (eSt) {}
      }
    } catch (eRd) {}
    return best;
  }

  function countValidFramesInDir(dirPath, minFrame, maxFrame) {
    if (!fs || !path || !dirPath || !fs.existsSync(dirPath)) return 0;
    var count = 0;
    try {
      var files = fs.readdirSync(dirPath);
      for (var i = 0; i < files.length; i++) {
        var m = /^frame_(\d+)\.png$/i.exec(files[i]);
        if (!m) continue;
        var num = parseInt(m[1], 10);
        if (num < minFrame || num > maxFrame) continue;
        try {
          if (fs.statSync(path.join(dirPath, files[i])).size > 0) count++;
        } catch (e) {}
      }
    } catch (e2) {}
    return count;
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

  // ==================== AERENDER SEGMENT RUNNER (WITH WATCHDOG & RETRIES) ====================
  function runAerenderSegment(job, segStart, segEnd, onFrameTick) {
    return new Promise(function (resolve, reject) {
      if (!cp || !fs || !path) return reject(new Error("Node child_process/fs unavailable"));
      var maxRetries = job.autoResume ? 3 : 0;
      var attempt = 0;
      var curStart = segStart;

      function launch() {
        if (state.aborted) return reject(new Error("Aborted by user"));
        if (state.paused) return reject(new Error("PAUSED"));

        var highest = findHighestValidFrame(job.tempDir, segStart, segEnd);
        if (highest >= segEnd) return resolve();
        if (highest >= curStart) curStart = highest + 1;

        var outPattern = path.join(job.tempDir, "frame_[#####].png");
        var args = [
          "-project", job.tempAepPath,
          "-comp", job.compName,
          "-s", String(curStart),
          "-e", String(segEnd),
          "-output", outPattern,
          "-mem_usage", "40", String(job.memCap || 65),
          "-v", "ERRORS_AND_PROGRESS"
        ];

        appendLog("aerender [" + curStart + ".." + segEnd + "] (try " + (attempt + 1) + ")");
        var child = cp.spawn(job.aerenderPath, args, { env: getSpawnEnv(), windowsHide: true });
        state.activeChildren.push(child);

        var lastProgressTs = Date.now();
        var lastSeenHighest = highest;
        var finished = false;
        var watchdog = setInterval(function () {
          if (finished) return;
          var nowHighest = findHighestValidFrame(job.tempDir, segStart, segEnd);
          if (nowHighest > lastSeenHighest) {
            lastSeenHighest = nowHighest;
            lastProgressTs = Date.now();
            if (onFrameTick) onFrameTick();
          } else if (Date.now() - lastProgressTs > 90000) {
            appendLog("Watchdog: 90s stall detected at frame " + lastSeenHighest + ". Terminating aerender...");
            try { child.kill("SIGKILL"); } catch (eK) { try { child.kill(); } catch (eK2) {} }
          }
        }, 2500);

        function removeChildRef() {
          var idx = state.activeChildren.indexOf(child);
          if (idx !== -1) state.activeChildren.splice(idx, 1);
        }

        var lastFrameTickMs = 0;
        function throttledFrameTick() {
          var now = Date.now();
          if (now - lastFrameTickMs < 250) return;
          lastFrameTickMs = now;
          if (onFrameTick) onFrameTick();
        }
        child.stdout.on("data", function (chunk) {
          var lines = chunk.toString().split(/\r?\n/);
          for (var i = 0; i < lines.length; i++) {
            var ln = lines[i].trim();
            if (!ln) continue;
            if (ln.indexOf("PROGRESS:") !== -1) {
              lastProgressTs = Date.now();
              throttledFrameTick();
            } else if (/ERROR/i.test(ln)) {
              appendLog(ln);
            }
          }
        });

        child.stderr.on("data", function (chunk) {
          var s = chunk.toString().trim();
          if (s) appendLog("stderr: " + s.slice(-200));
        });

        child.on("error", function (err) {
          if (finished) return;
          finished = true;
          clearInterval(watchdog);
          removeChildRef();
          reject(err);
        });

        child.on("close", function (code) {
          if (finished) return;
          finished = true;
          clearInterval(watchdog);
          removeChildRef();
          if (onFrameTick) onFrameTick();

          if (state.aborted) return reject(new Error("Aborted by user"));
          if (state.paused) return reject(new Error("PAUSED"));

          var doneHighest = findHighestValidFrame(job.tempDir, segStart, segEnd);
          if (doneHighest >= segEnd || (code === 0 && doneHighest >= segStart)) {
            return resolve();
          }

          if (attempt < maxRetries) {
            attempt++;
            curStart = Math.max(segStart, doneHighest + 1);
            appendLog("Crash/exit (" + code + ", last frame " + doneHighest + "). Auto-resuming from frame " + curStart + " (retry " + attempt + "/" + maxRetries + ")");
            setTimeout(launch, 600);
          } else {
            reject(new Error("aerender rendered 0 or incomplete frames (exit " + code + ") at frame " + (doneHighest + 1)));
          }
        });
      }

      launch();
    });
  }

  // ==================== FFMPEG HARDWARE DETECTION & MUXING ====================
  function detectHardwareEncoders(ffmpegExe) {
    if (state.hwEncodersCache) return Promise.resolve(state.hwEncodersCache);
    return new Promise(function (resolve) {
      if (!cp) return resolve({});
      cp.execFile(ffmpegExe, ["-hide_banner", "-encoders"], { timeout: 5000, windowsHide: true }, function (err, stdout) {
        var txt = (stdout || "");
        var map = {
          h264_nvenc: /h264_nvenc\b/.test(txt),
          hevc_nvenc: /hevc_nvenc\b/.test(txt),
          h264_amf: /h264_amf\b/.test(txt),
          hevc_amf: /hevc_amf\b/.test(txt),
          h264_videotoolbox: /h264_videotoolbox\b/.test(txt),
          hevc_videotoolbox: /hevc_videotoolbox\b/.test(txt)
        };
        state.hwEncodersCache = map;
        resolve(map);
      });
    });
  }

  function runProc(exe, args, onStderr) {
    return new Promise(function (resolve, reject) {
      var child = cp.spawn(exe, args, { env: getSpawnEnv(), windowsHide: true });
      state.activeChildren.push(child);
      var errTail = "";
      child.stderr.on("data", function (d) {
        var s = d.toString();
        errTail += s;
        if (errTail.length > 2000) errTail = errTail.slice(-1500);
        if (onStderr) onStderr(s);
      });
      child.on("error", function (err) {
        var idx = state.activeChildren.indexOf(child);
        if (idx !== -1) state.activeChildren.splice(idx, 1);
        reject(err);
      });
      child.on("close", function (code) {
        var idx = state.activeChildren.indexOf(child);
        if (idx !== -1) state.activeChildren.splice(idx, 1);
        if (code === 0) resolve();
        else reject(new Error(exe + " exited (" + code + "): " + errTail.slice(-220)));
      });
    });
  }

  async function encodeOutputWithFfmpeg(job) {
    if (job.preset === "png") {
      ensureDir(job.outputPath);
      var files = fs.readdirSync(job.tempDir).filter(function (f) { return /^frame_\d+\.png$/i.test(f); });
      for (var i = 0; i < files.length; i++) {
        fs.copyFileSync(path.join(job.tempDir, files[i]), path.join(job.outputPath, files[i]));
      }
      return;
    }

    var firstValid = findLowestValidFrame(job.tempDir, job.startFrame, job.endFrame);
    if (firstValid < 0) {
      throw new Error("No PNG frames were rendered by aerender in " + job.tempDir);
    }

    var ffmpegExe = findFfmpeg();
    var hw = job.enc === "gpu" ? await detectHardwareEncoders(ffmpegExe) : {};
    var crfMap = { draft: "24", high: "18", master: "14" };
    var crf = crfMap[job.qual] || "18";

    var args = [
      "-y",
      "-framerate", String(job.fps),
      "-start_number", String(firstValid),
      "-i", path.join(job.tempDir, "frame_%05d.png")
    ];
    var hasWav = Boolean(job.audioExported && job.wavPath && fs.existsSync(job.wavPath));
    if (hasWav) {
      args.push("-i", job.wavPath, "-map", "0:v:0", "-map", "1:a:0", "-shortest");
    }

    if (job.preset === "h264" || job.preset === "hevc10" || job.preset === "vp9") {
      args.push("-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2");
    }

    if (job.preset === "h264") {
      if (job.enc === "gpu" && hw.h264_nvenc) {
        args.push("-c:v", "h264_nvenc", "-preset", "p5", "-cq", crf, "-pix_fmt", "yuv420p");
      } else if (job.enc === "gpu" && hw.h264_amf) {
        args.push("-c:v", "h264_amf", "-rc", "cqp", "-qp_i", crf, "-qp_p", crf, "-pix_fmt", "yuv420p");
      } else if (job.enc === "gpu" && hw.h264_videotoolbox) {
        args.push("-c:v", "h264_videotoolbox", "-q:v", job.qual === "master" ? "80" : "65", "-pix_fmt", "yuv420p");
      } else {
        args.push("-c:v", "libx264", "-preset", job.qual === "draft" ? "veryfast" : "medium", "-crf", crf, "-pix_fmt", "yuv420p");
      }
      if (hasWav) args.push("-c:a", "aac", "-b:a", "320k");
      args.push("-movflags", "+faststart");
    } else if (job.preset === "hevc10") {
      if (job.enc === "gpu" && hw.hevc_nvenc) {
        args.push("-c:v", "hevc_nvenc", "-preset", "p5", "-cq", crf, "-pix_fmt", "p010le");
      } else if (job.enc === "gpu" && hw.hevc_amf) {
        args.push("-c:v", "hevc_amf", "-pix_fmt", "yuv420p10le");
      } else if (job.enc === "gpu" && hw.hevc_videotoolbox) {
        args.push("-c:v", "hevc_videotoolbox", "-pix_fmt", "p010le");
      } else {
        args.push("-c:v", "libx265", "-preset", "medium", "-crf", crf, "-pix_fmt", "yuv420p10le");
      }
      if (hasWav) args.push("-c:a", "aac", "-b:a", "320k");
      args.push("-movflags", "+faststart");
    } else if (job.preset === "prores422") {
      args.push("-c:v", "prores_ks", "-profile:v", "2", "-pix_fmt", "yuv422p10le");
      if (hasWav) args.push("-c:a", "pcm_s16le");
    } else if (job.preset === "prores4444") {
      args.push("-c:v", "prores_ks", "-profile:v", "4", "-pix_fmt", "yuva444p10le");
      if (hasWav) args.push("-c:a", "pcm_s16le");
    } else if (job.preset === "vp9") {
      args.push("-c:v", "libvpx-vp9", "-crf", crf, "-b:v", "0", "-pix_fmt", "yuv420p");
      if (hasWav) args.push("-c:a", "libopus", "-b:a", "192k");
    }

    // Accurate Rec.709 color tags
    args.push("-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709");
    args.push(job.outputPath);

    appendLog("FFmpeg mux: " + path.basename(job.outputPath));
    await runProc(ffmpegExe, args);
  }

  // ==================== MAIN EXPORT ORCHESTRATOR ====================
  async function executeExportJob(existingJob, qid) {
    activeQueueId = qid || 0;
    state.running = true;
    state.paused = false;
    state.aborted = false;
    syncRunUI();
    document.getElementById("exp-resume-banner").style.display = "none";

    var startMs = Date.now();
    var job = existingJob || null;
    if (job && job.outputPath && activeQueueId && window.AetherQueue) {
      window.AetherQueue.setOutputPath(activeQueueId, job.outputPath);
    }

    try {
      if (!job) {
        setStage("Snapshotting");
        updateProgress(0, 1, startMs, "Creating project snapshot & audio WAV...");

        var info = await new Promise(function (resolve) { refreshCompInfo(resolve); });
        if (!info || !info.compName) throw new Error("Open an After Effects composition first.");
        if (!info.aerenderPath || !fs.existsSync(info.aerenderPath)) {
          throw new Error("aerender binary not found at: " + (info.aerenderPath || "AE install folder"));
        }
        var ffProbe = findFfmpeg();
        await new Promise(function (resolve, reject) {
          cp.execFile(ffProbe, ["-version"], { env: getSpawnEnv(), timeout: 5000, windowsHide: true }, function (err) {
            if (err) reject(new Error("FFmpeg not found. Install Aether Core or add ffmpeg to PATH before exporting."));
            else resolve();
          });
        });

        var tempDir = path.join(os.tmpdir(), "aether_export_" + Date.now());
        ensureDir(tempDir);
        var tempAepPath = path.join(tempDir, "_aether_export.aep");
        var wavPath = path.join(tempDir, "_aether_audio.wav");

        var startFrame = state.range === "work" ? info.workStartFrame : info.fullStartFrame;
        var endFrame = state.range === "work" ? info.workEndFrame : info.fullEndFrame;
        var startSec = state.range === "work" ? info.workStartSec : 0;
        var durSec = state.range === "work" ? info.workDurSec : info.duration;
        var incAudio = Boolean(document.getElementById("btn-exp-audio") && document.getElementById("btn-exp-audio").classList.contains("is-on"));

        var snapRes = await new Promise(function (resolve, reject) {
          var escAep = tempAepPath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
          var escWav = wavPath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
          var escPng = path.join(tempDir, "frame_[#####].png").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
          var call = 'exportPrepareSnapshot("' + escAep + '", "' + escWav + '", "' + escPng + '", ' + startSec + ', ' + durSec + ', ' + (incAudio && state.preset !== "png" ? "true" : "false") + ')';
          evalAether(call, function (r) {
            if (r && r.ok && r.data) resolve(r.data);
            else reject(new Error((r && r.error) || "Snapshot failed"));
          });
        });

        var outInput = document.getElementById("exp-out-path");
        var outPath = (outInput && outInput.value.trim()) ? outInput.value.trim() : buildDefaultOutPath(info);
        ensureDir(path.dirname(outPath));

        job = {
          status: "rendering",
          compName: info.compName,
          fps: info.fps || 24,
          startFrame: startFrame,
          endFrame: endFrame,
          tempDir: tempDir,
          tempAepPath: snapRes.tempAepPath || tempAepPath,
          wavPath: snapRes.audioPath || wavPath,
          audioExported: Boolean(snapRes.audioExported),
          aerenderPath: snapRes.aerenderPath || info.aerenderPath,
          outputPath: outPath,
          preset: state.preset,
          qual: state.qual,
          enc: state.enc,
          workers: state.workers,
          memCap: state.memCap,
          autoResume: Boolean(document.getElementById("btn-exp-autoresume") && document.getElementById("btn-exp-autoresume").classList.contains("is-on"))
        };
        writeJobMetadata(job);
      }

      var totalFrames = Math.max(1, job.endFrame - job.startFrame + 1);
      setStage("Rendering Frames");
      appendLog("Starting Turbo Export: " + job.compName + " (" + job.startFrame + ".." + job.endFrame + ")");

      function tickFrames() {
        var done = countValidFramesInDir(job.tempDir, job.startFrame, job.endFrame);
        updateProgress(done, totalFrames, startMs, "Rendering Frames (" + job.workers + " worker" + (job.workers > 1 ? "s" : "") + ")");
      }
      tickFrames();

      if (job.workers === 2 && totalFrames >= 12) {
        var mid = job.startFrame + Math.floor(totalFrames / 2) - 1;
        await Promise.all([
          runAerenderSegment(job, job.startFrame, mid, tickFrames),
          runAerenderSegment(job, mid + 1, job.endFrame, tickFrames)
        ]);
      } else {
        await runAerenderSegment(job, job.startFrame, job.endFrame, tickFrames);
      }

      setStage("Encoding Video");
      updateProgress(totalFrames, totalFrames, startMs, "Muxing & Encoding (" + (PRESET_META[job.preset] ? PRESET_META[job.preset].label : job.preset) + ")...");
      await encodeOutputWithFfmpeg(job);

      // Verify output non-empty
      if (job.preset !== "png") {
        if (!fs.existsSync(job.outputPath) || fs.statSync(job.outputPath).size <= 0) {
          throw new Error("Final output file missing or empty.");
        }
      }

      // Cleanup temp PNGs, WAV, _aether_export.aep, and render_job.json
      cleanDirSafe(job.tempDir);
      removeJobMetadata();

      setStage("Done");
      updateProgress(totalFrames, totalFrames, startMs, "Export Complete!");
      setFooterStatus("Turbo Export complete: " + path.basename(job.outputPath), "ok");
      appendLog("Completed: " + job.outputPath);

      var openChk = document.getElementById("chk-exp-open-folder");
      if (openChk && openChk.checked && cp) {
        var openTarget = job.preset === "png" ? job.outputPath : path.dirname(job.outputPath);
        if (process && process.platform === "win32") {
          cp.spawn("explorer.exe", [openTarget], { detached: true, stdio: "ignore" }).unref();
        } else if (process && process.platform === "darwin") {
          cp.spawn("open", [openTarget], { detached: true, stdio: "ignore" }).unref();
        }
      }
    } catch (err) {
      if (err && err.message === "PAUSED") {
        appendLog("Render paused cleanly. Progress saved to render_job.json.");
        setFooterStatus("Turbo Export paused.", "warn");
        if (activeQueueId && window.AetherQueue && window.AetherQueue.markPaused) {
          window.AetherQueue.markPaused(activeQueueId, "Paused cleanly");
        }
      } else {
        var errMsg = (err && err.message) ? err.message : "Export failed";
        setStage("Error");
        updateProgress(0, 1, startMs, errMsg);
        setFooterStatus(errMsg, "error");
        appendLog("ERROR: " + errMsg);
        if (state.aborted && job && job.tempDir) {
          cleanDirSafe(job.tempDir);
          removeJobMetadata();
        }
        throw err;
      }
    } finally {
      state.running = false;
      state.paused = false;
      state.aborted = false;
      state.activeChildren = [];
      activeQueueId = 0;
      syncRunUI();
      setTimeout(syncResumeBanner, 120);
    }
  }

  async function runExportJob(existingJob) {
    if (state.running) {
      // Pause active render
      state.paused = true;
      state.activeChildren.forEach(function (c) { try { c.kill(); } catch (e) {} });
      setStage("Paused");
      syncRunUI();
      setTimeout(syncResumeBanner, 120);
      return;
    }
    var lbl = (existingJob && existingJob.compName) ? existingJob.compName : ((state.compInfo && state.compInfo.compName) || "Turbo Export");
    if (window.AetherQueue) {
      window.AetherQueue.enqueue({
        tool: "EXPORT",
        label: lbl,
        outputPath: (existingJob && existingJob.outputPath) || "",
        run: function (qid) { return executeExportJob(existingJob, qid); },
        cancel: function () {
          state.aborted = true;
          state.paused = false;
          state.activeChildren.forEach(function (c) { try { c.kill(); } catch (eK) {} });
        }
      });
    } else {
      try { await executeExportJob(existingJob, 0); } catch (eEx) {}
    }
  }

  function syncRunUI() {
    var runLbl = document.getElementById("exp-run-lbl");
    var abortBtn = document.getElementById("btn-exp-abort");
    if (runLbl) runLbl.textContent = state.running ? "PAUSE" : "START TURBO EXPORT";
    if (abortBtn) abortBtn.style.display = state.running ? "inline-flex" : "none";
  }

  // ==================== INIT ====================
  function init() {
    var tab = document.getElementById("tab-export");
    if (!tab) return;

    function bindSeg(segId, attr, cb) {
      document.querySelectorAll("#" + segId + " .band-btn").forEach(function (b) {
        b.addEventListener("click", function () {
          document.querySelectorAll("#" + segId + " .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
          cb(b.getAttribute(attr));
        });
      });
    }

    bindSeg("exp-range-seg", "data-range", function (v) { state.range = v || "work"; });
    bindSeg("exp-preset-seg", "data-preset", function (v) {
      state.preset = v || "h264";
      var outIn = document.getElementById("exp-out-path");
      if (outIn && !outIn.dataset.userEdited && state.compInfo) {
        outIn.value = buildDefaultOutPath(state.compInfo);
      }
    });
    bindSeg("exp-qual-seg", "data-qual", function (v) { state.qual = v || "high"; });
    bindSeg("exp-enc-seg", "data-enc", function (v) { state.enc = v || "gpu"; });
    bindSeg("exp-worker-seg", "data-workers", function (v) { state.workers = parseInt(v || "1", 10); });
    bindSeg("exp-mem-seg", "data-mem", function (v) { state.memCap = parseInt(v || "65", 10); });

    ["btn-exp-audio", "btn-exp-autoresume"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener("click", function () { el.classList.toggle("is-on"); });
    });

    var outIn = document.getElementById("exp-out-path");
    if (outIn) {
      outIn.addEventListener("input", function () { outIn.dataset.userEdited = "1"; });
    }

    var browseBtn = document.getElementById("btn-exp-browse");
    if (browseBtn) {
      browseBtn.addEventListener("click", function () {
        evalAether('pickFolder("Select Turbo Export Output Folder")', function (res) {
          if (res && res.ok && res.data && res.data.path && outIn) {
            var safeName = String((state.compInfo && state.compInfo.compName) || "Comp").replace(/[^\w\-]+/g, "_");
            var meta = PRESET_META[state.preset] || PRESET_META.h264;
            outIn.value = state.preset === "png"
              ? path.join(res.data.path, safeName + "_PNG_Seq")
              : path.join(res.data.path, safeName + "_Turbo" + meta.ext);
            outIn.dataset.userEdited = "1";
          }
        });
      });
    }

    var refBtn = document.getElementById("btn-exp-refresh");
    if (refBtn) refBtn.addEventListener("click", function () { refreshCompInfo(); });

    var runBtn = document.getElementById("btn-exp-run");
    if (runBtn) runBtn.addEventListener("click", function () { runExportJob(null); });

    var abortBtn = document.getElementById("btn-exp-abort");
    if (abortBtn) {
      abortBtn.addEventListener("click", function () {
        state.aborted = true;
        state.paused = false;
        state.activeChildren.forEach(function (c) { try { c.kill("SIGKILL"); } catch (e) { try { c.kill(); } catch (e2) {} } });
      });
    }

    var resBtn = document.getElementById("btn-exp-resume-job");
    if (resBtn) {
      resBtn.addEventListener("click", function () {
        var saved = readJobMetadata();
        if (saved) runExportJob(saved);
      });
    }

    var discBtn = document.getElementById("btn-exp-discard-job");
    if (discBtn) {
      discBtn.addEventListener("click", function () {
        var saved = readJobMetadata();
        if (saved && saved.tempDir) cleanDirSafe(saved.tempDir);
        removeJobMetadata();
        setTimeout(syncResumeBanner, 120);
      });
    }

    var logTog = document.getElementById("exp-log-toggle");
    var logBox = document.getElementById("exp-log-box");
    if (logTog && logBox) {
      logTog.addEventListener("click", function () {
        state.logOpen = !state.logOpen;
        logBox.style.display = state.logOpen ? "block" : "none";
        logTog.textContent = (state.logOpen ? "▾" : "▸") + " Render Log";
      });
    }

    setTimeout(syncResumeBanner, 120);
  }

  window.AetherExport = {
    init: init,
    refreshCompInfo: refreshCompInfo,
    syncResumeBanner: syncResumeBanner
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window, document);
