/* ==========================================================================
   AETHER — TEXT AI ENGINE
   01 Smart Text Separator (Letters / Words / Lines with kerning preservation)
   02 Auto Captions (faster-whisper + .srt/.vtt import/export + live cue editor)
   03 Native AE Text Animator Engine (Presets + Aether Bezier Curve + Beat Sync)
   ========================================================================== */
(function () {
  "use strict";

  window.initTextAI = function (ctx) {
    if (!document.getElementById("text-ai-root")) return;

    var runJSX = ctx.runJSX;
    var setStatus = ctx.setStatus;
    var readStore = ctx.readStore;
    var writeStore = ctx.writeStore;
    var setPerfAiBusy = ctx.setPerfAiBusy || function () {};
    var getActiveBezier = ctx.getActiveBezier || function () { return [0.16, 1.0, 0.3, 1.0]; };
    var bindModelDropdown = ctx.bindModelDropdown;
    var refreshAllAiModelCaches = ctx.refreshAllAiModelCaches || function () {};

    function reqNode(name) {
      try {
        if (typeof require === "function") return require(name);
        if (window.cep_node && window.cep_node.require) return window.cep_node.require(name);
      } catch (e) {}
      return null;
    }

    function escJsxStr(str) {
      return String(str || "")
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\r/g, "\\r")
        .replace(/\n/g, "\\n");
    }

    function escHtml(s) {
      return String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function fmtTimecode(sec) {
      var s = Math.max(0, Number(sec) || 0);
      var mins = Math.floor(s / 60);
      var rem = s - mins * 60;
      var whole = Math.floor(rem);
      var ms = Math.round((rem - whole) * 100);
      if (ms >= 100) { whole++; ms = 0; }
      return (mins < 10 ? "0" : "") + mins + ":" + (whole < 10 ? "0" : "") + whole + "." + (ms < 10 ? "0" : "") + ms;
    }

    function fmtSrtTime(sec) {
      var totalMs = Math.max(0, Math.round((Number(sec) || 0) * 1000));
      var h = Math.floor(totalMs / 3600000);
      var m = Math.floor((totalMs % 3600000) / 60000);
      var s = Math.floor((totalMs % 60000) / 1000);
      var ms = totalMs % 1000;
      function pad2(n) { return (n < 10 ? "0" : "") + n; }
      function pad3(n) { return (n < 10 ? "00" : (n < 100 ? "0" : "")) + n; }
      return pad2(h) + ":" + pad2(m) + ":" + pad2(s) + "," + pad3(ms);
    }

    // ---- Shared State ----
    var state = {
      sepMode: readStore("aether_txt_sep_mode") || "chars",
      sepCenter: readStore("aether_txt_sep_center") !== "0",
      sepNull: readStore("aether_txt_sep_null") !== "0",
      sepOrig: readStore("aether_txt_sep_orig") || "hide",
      sepStagger: parseInt(readStore("aether_txt_sep_stagger") || "0", 10) || 0,

      capModel: readStore("aether_txt_cap_model") || "base",
      capLang: readStore("aether_txt_cap_lang") || "auto",
      capVad: readStore("aether_txt_cap_vad") !== "0",
      capChunkMode: readStore("aether_txt_cap_chunk") || "2w", // 1w | 2w | phrase
      capCase: readStore("aether_txt_cap_case") || "keep",     // keep | upper | title
      capCleanPunct: readStore("aether_txt_cap_punct") === "1",
      capKaraoke: readStore("aether_txt_cap_karaoke") === "1",
      capBox: readStore("aether_txt_cap_box") === "1",
      capSnapBeats: readStore("aether_txt_cap_beats") === "1",
      capAutoAnim: readStore("aether_txt_cap_autoanim") === "1",
      capRunning: false,
      capProc: null,
      capAborted: false,
      capCustomFile: "",
      capBaseOffset: 0,
      rawSegments: [],
      chunks: [],

      animPreset: (function (rawP) {
        if (rawP === "slide_left") return "whip_slide";
        if (rawP === "tracking_reveal" || rawP === "fade_up") return "cinematic_fade";
        if (!rawP || rawP === "none") return "pop_bounce";
        return rawP;
      })(readStore("aether_txt_anim_preset") || "pop_bounce"),
      animScope: readStore("aether_txt_anim_scope") || "chars",
      animDir: readStore("aether_txt_anim_dir") || "forward",
      animIntensity: parseFloat(readStore("aether_txt_anim_intensity") || "1.0") || 1.0,
      animSpeed: parseFloat(readStore("aether_txt_anim_speed") || "0.42") || 0.42,
      animOut: readStore("aether_txt_anim_out") === "1",
      animBezier: readStore("aether_txt_anim_bezier") === "1"
    };

    // =========================================================
    // 01 SMART TEXT SEPARATOR
    // =========================================================
    var sepRunBtn = document.getElementById("btn-txt-separate");
    var sepStaggerSel = document.getElementById("sel-txt-sep-stagger");

    function bindSegBtns(containerSel, attr, curVal, onPick) {
      var btns = document.querySelectorAll(containerSel);
      btns.forEach(function (b) {
        b.classList.toggle("active", b.getAttribute(attr) === String(curVal));
        b.addEventListener("click", function () {
          btns.forEach(function (x) { x.classList.toggle("active", x === b); });
          onPick(b.getAttribute(attr));
        });
      });
    }

    function bindToggleChip(id, initialOn, onToggle) {
      var el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle("active", !!initialOn);
      el.addEventListener("click", function () {
        var next = !el.classList.contains("active");
        el.classList.toggle("active", next);
        onToggle(next);
      });
    }

    bindSegBtns("#txt-sep-mode-seg .band-btn", "data-sepmode", state.sepMode, function (val) {
      state.sepMode = val;
      writeStore("aether_txt_sep_mode", val);
    });
    bindToggleChip("btn-txt-sep-center", state.sepCenter, function (on) {
      state.sepCenter = on;
      writeStore("aether_txt_sep_center", on ? "1" : "0");
    });
    bindToggleChip("btn-txt-sep-null", state.sepNull, function (on) {
      state.sepNull = on;
      writeStore("aether_txt_sep_null", on ? "1" : "0");
    });
    bindToggleChip("btn-txt-sep-hide", state.sepOrig === "hide", function (on) {
      state.sepOrig = on ? "hide" : "keep";
      writeStore("aether_txt_sep_orig", state.sepOrig);
    });
    if (sepStaggerSel) {
      sepStaggerSel.value = String(state.sepStagger);
      sepStaggerSel.addEventListener("change", function () {
        state.sepStagger = parseInt(sepStaggerSel.value, 10) || 0;
        writeStore("aether_txt_sep_stagger", String(state.sepStagger));
      });
    }

    if (sepRunBtn) {
      sepRunBtn.addEventListener("click", function () {
        var spec = {
          mode: state.sepMode,
          centerAnchor: state.sepCenter,
          createNull: state.sepNull,
          originalMode: state.sepOrig,
          staggerFrames: state.sepStagger
        };
        setStatus("Separating text layer (" + state.sepMode + ")...", "ok");
        runJSX('Aether.textSeparateLayer("' + escJsxStr(JSON.stringify(spec)) + '")');
      });
    }

    // =========================================================
    // 02 AUTO CAPTIONS & .SRT/.VTT ENGINE
    // =========================================================
    var langSel = document.getElementById("sel-txt-cap-lang");
    var capBtn = document.getElementById("btn-txt-cap-run");
    var capLbl = document.getElementById("txt-cap-run-lbl");
    var capStatEl = document.getElementById("txt-cap-status");
    var capPctEl = document.getElementById("txt-cap-pct");
    var capFillEl = document.getElementById("txt-cap-fill");
    var capListEl = document.getElementById("txt-cap-list");
    var capCountBadge = document.getElementById("txt-cap-count-badge");
    var buildCapsBtn = document.getElementById("btn-txt-cap-build");
    var pickFileBtn = document.getElementById("btn-txt-cap-file");
    var fileInEl = document.getElementById("txt-cap-file-in");
    var importSrtBtn = document.getElementById("btn-txt-srt-import");
    var srtInEl = document.getElementById("txt-srt-file-in");
    var exportSrtBtn = document.getElementById("btn-txt-srt-export");

    var WHISPER_MODEL_GROUPS = [
      {
        tier: "small",
        badge: "FAST",
        label: "Fast & Lightweight · CPU INT8 / Low RAM",
        items: [
          { id: "tiny", name: "Whisper Tiny (~75 MB)", desc: "Instant English drafts · ~250 MB RAM · 4 GB safe", engine: "ct2", engineLabel: "CT2 INT8" },
          { id: "base", name: "Whisper Base (~145 MB)", desc: "Recommended baseline (i3/4c) · Fast & accurate timing", engine: "ct2", engineLabel: "CT2 INT8" }
        ]
      },
      {
        tier: "med",
        badge: "BAL",
        label: "Balanced · Multi-Language & Lyrics",
        items: [
          { id: "small", name: "Whisper Small (~465 MB)", desc: "Stronger accuracy on anime, accents & music · ~800 MB RAM", engine: "ct2", engineLabel: "CT2 INT8" }
        ]
      },
      {
        tier: "big",
        badge: "PRO",
        label: "High Accuracy · Studio / High-End PCs",
        items: [
          { id: "medium", name: "Whisper Medium (~1.5 GB)", desc: "Heavy accuracy for noisy tracks · 16 GB+ RAM rec", engine: "ct2", engineLabel: "CT2 INT8" },
          { id: "large-v3-turbo", name: "Whisper Large-V3 Turbo (~1.6 GB)", desc: "99-language studio tier · 4-6x faster than Large-V3", engine: "ct2", engineLabel: "CT2 INT8" }
        ]
      }
    ];
    var whisperModelState = { model: state.capModel };
    if (typeof bindModelDropdown === "function") {
      bindModelDropdown(
        "whisper-model-dd",
        "whisper",
        WHISPER_MODEL_GROUPS,
        "",
        "aether_txt_cap_model",
        whisperModelState,
        "base",
        function (info, persist) {
          state.capModel = info.id;
          if (persist && capStatEl) capStatEl.textContent = "READY · " + info.name.toUpperCase();
        }
      );
    }
    if (langSel) {
      langSel.value = state.capLang;
      langSel.addEventListener("change", function () {
        state.capLang = langSel.value;
        writeStore("aether_txt_cap_lang", state.capLang);
      });
    }

    bindToggleChip("btn-txt-cap-vad", state.capVad, function (on) {
      state.capVad = on;
      writeStore("aether_txt_cap_vad", on ? "1" : "0");
    });
    bindSegBtns("#txt-cap-chunk-seg .band-btn", "data-capchunk", state.capChunkMode, function (val) {
      state.capChunkMode = val;
      writeStore("aether_txt_cap_chunk", val);
      recomputeChunksFromRaw();
    });
    bindSegBtns("#txt-cap-case-seg .band-btn", "data-capcase", state.capCase, function (val) {
      state.capCase = val;
      writeStore("aether_txt_cap_case", val);
      recomputeChunksFromRaw();
    });
    bindToggleChip("btn-txt-cap-punct", state.capCleanPunct, function (on) {
      state.capCleanPunct = on;
      writeStore("aether_txt_cap_punct", on ? "1" : "0");
      recomputeChunksFromRaw();
    });
    bindToggleChip("btn-txt-cap-karaoke", state.capKaraoke, function (on) {
      state.capKaraoke = on;
      writeStore("aether_txt_cap_karaoke", on ? "1" : "0");
    });
    bindToggleChip("btn-txt-cap-box", state.capBox, function (on) {
      state.capBox = on;
      writeStore("aether_txt_cap_box", on ? "1" : "0");
    });
    bindToggleChip("btn-txt-cap-beats", state.capSnapBeats, function (on) {
      state.capSnapBeats = on;
      writeStore("aether_txt_cap_beats", on ? "1" : "0");
    });
    bindToggleChip("btn-txt-cap-autoanim", state.capAutoAnim, function (on) {
      state.capAutoAnim = on;
      writeStore("aether_txt_cap_autoanim", on ? "1" : "0");
    });

    function transformCaptionText(raw) {
      var s = String(raw || "").replace(/\s+/g, " ").trim();
      if (state.capCleanPunct) {
        s = s.replace(/[.,!?;:"“”]+/g, "").replace(/\s{2,}/g, " ").trim();
      }
      if (state.capCase === "upper") s = s.toUpperCase();
      else if (state.capCase === "title") {
        s = s.replace(/\w\S*/g, function (w) {
          return w.charAt(0).toUpperCase() + w.substr(1).toLowerCase();
        });
      }
      return s;
    }

    function recomputeChunksFromRaw() {
      if (!state.rawSegments || !state.rawSegments.length) {
        state.chunks = [];
        renderCaptionList();
        return;
      }
      var maxWords = state.capChunkMode === "1w" ? 1 : (state.capChunkMode === "2w" ? 3 : 999);
      var out = [];

      for (var i = 0; i < state.rawSegments.length; i++) {
        var seg = state.rawSegments[i];
        var words = (seg.words && seg.words.length) ? seg.words : null;
        if (!words || state.capChunkMode === "phrase") {
          var txt = transformCaptionText(seg.text);
          if (txt) {
            out.push({
              text: txt,
              start: Number(seg.start) || 0,
              end: Math.max((Number(seg.start) || 0) + 0.08, Number(seg.end) || 0),
              words: words ? words.map(function (w) {
                return { word: transformCaptionText(w.word), start: w.start, end: w.end };
              }) : []
            });
          }
          continue;
        }

        // Regroup word-level timestamps cleanly into 1-word or 2-3 word punch captions
        var curWords = [];
        for (var wIdx = 0; wIdx < words.length; wIdx++) {
          var wObj = words[wIdx];
          var wt = transformCaptionText(wObj.word);
          if (!wt) continue;
          curWords.push({
            word: wt,
            start: Number(wObj.start) || 0,
            end: Math.max((Number(wObj.start) || 0) + 0.06, Number(wObj.end) || 0)
          });
          var charLen = curWords.map(function (x) { return x.word; }).join(" ").length;
          var hitCap = curWords.length >= maxWords || (maxWords > 1 && charLen >= 18);
          var endsPhrase = /[.,!?]$/.test(String(wObj.word || "").trim());
          if (hitCap || (maxWords > 1 && endsPhrase && curWords.length >= 2) || wIdx === words.length - 1) {
            if (curWords.length) {
              out.push({
                text: curWords.map(function (x) { return x.word; }).join(" "),
                start: curWords[0].start,
                end: curWords[curWords.length - 1].end,
                words: curWords.slice()
              });
              curWords = [];
            }
          }
        }
      }

      state.chunks = out;
      renderCaptionList();
    }

    function renderCaptionList() {
      if (capCountBadge) capCountBadge.textContent = state.chunks.length + " CUES";
      if (!capListEl) return;
      if (!state.chunks.length) {
        capListEl.innerHTML = '<div class="txt-cap-empty">Transcribe an AE audio layer or import an .SRT / .VTT file to preview and edit cues here.</div>';
        return;
      }

      var html = "";
      for (var i = 0; i < state.chunks.length; i++) {
        var c = state.chunks[i];
        html +=
          '<div class="txt-cap-row" data-cidx="' + i + '">' +
            '<span class="txt-cap-time mono-accent">' + fmtTimecode(c.start) + '</span>' +
            '<input type="text" class="txt-cap-edit" data-cidx="' + i + '" value="' + escHtml(c.text) + '" />' +
            '<button type="button" class="txt-cap-del" data-cidx="' + i + '" title="Remove cue">&times;</button>' +
          '</div>';
      }
      capListEl.innerHTML = html;

      capListEl.querySelectorAll(".txt-cap-edit").forEach(function (inp) {
        inp.addEventListener("input", function () {
          var idx = parseInt(inp.getAttribute("data-cidx"), 10);
          if (state.chunks[idx]) state.chunks[idx].text = inp.value;
        });
      });
      capListEl.querySelectorAll(".txt-cap-del").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var idx = parseInt(btn.getAttribute("data-cidx"), 10);
          if (!isNaN(idx) && state.chunks[idx]) {
            state.chunks.splice(idx, 1);
            renderCaptionList();
          }
        });
      });
    }

    function setCapProg(pct, msg) {
      var p = Math.max(0, Math.min(100, Math.round(pct || 0)));
      if (capPctEl) capPctEl.textContent = p + "%";
      if (capFillEl) capFillEl.style.width = p + "%";
      if (capStatEl && msg) capStatEl.textContent = msg;
    }

    function setCapRunning(active) {
      state.capRunning = active;
      setPerfAiBusy("text", active);
      if (capBtn) capBtn.classList.toggle("is-stop", active);
      if (capLbl) capLbl.textContent = active ? "STOP TRANSCRIPTION" : "TRANSCRIBE AUTO CAPTIONS";
    }

    function runWhisperOnFile(srcPath, startSec, durSec, baseCompOffset) {
      var fs = reqNode("fs"), path = reqNode("path"), os = reqNode("os"), cp = reqNode("child_process");
      if (!fs || !path || !os || !cp) {
        setStatus("CEP Node.js is required for Whisper AI.", "error");
        return;
      }
      var pyExe = window.AetherCore ? window.AetherCore.findPythonExe() : "";
      var scriptPath = window.AetherCore ? window.AetherCore.findHostScript("text_ai.py") : "";
      if (!pyExe || !scriptPath) {
        setStatus("Aether Core Python not found — install Core in Settings -> Core.", "error");
        return;
      }

      var outJson = path.join(os.tmpdir(), "aether_text_tr_" + Date.now() + ".json");
      var args = [
        scriptPath,
        "--input", srcPath,
        "--output", outJson,
        "--model", state.capModel,
        "--lang", state.capLang,
        "--start", String(Math.max(0, startSec || 0)),
        "--dur", String(Math.max(0, durSec || 0)),
        "--vad", state.capVad ? "1" : "0"
      ];

      state.capAborted = false;
      state.capBaseOffset = Number(baseCompOffset) || 0;
      setCapRunning(true);
      setCapProg(3, "STARTING WHISPER (" + state.capModel.toUpperCase() + ")...");

      var spawnOpts = { windowsHide: true };
      if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
        spawnOpts.env = window.AetherCore.getSpawnEnv();
      }
      if (window.AetherDlModal) window.AetherDlModal.reset();
      var child = cp.spawn(pyExe, args, spawnOpts);
      state.capProc = child;
      var buf = "", errLog = "";

      child.stdout.on("data", function (chunk) {
        buf += chunk.toString("utf8");
        var lines = buf.split(/\r?\n/);
        buf = lines.pop();
        for (var i = 0; i < lines.length; i++) {
          var m = /^PROGRESS:(\d+):(.+)$/.exec(lines[i].trim());
          if (m) {
            var wp = parseInt(m[1], 10);
            setCapProg(wp, m[2]);
            if (window.AetherDlModal) window.AetherDlModal.handleProgressLine(wp, m[2], "DOWNLOADING WHISPER MODEL");
          }
        }
      });
      child.stderr.on("data", function (chunk) { errLog += chunk.toString("utf8"); });
      child.on("error", function (err) {
        if (window.AetherDlModal) window.AetherDlModal.hide();
        state.capProc = null;
        setCapRunning(false);
        setCapProg(0, "SPAWN FAILED");
        setStatus("Whisper spawn failed: " + (err && err.message ? err.message : err), "error");
      });
      child.on("close", function (code) {
        if (window.AetherDlModal) window.AetherDlModal.hide();
        state.capProc = null;
        setCapRunning(false);
        refreshAllAiModelCaches();

        if (state.capAborted) {
          try { if (fs.existsSync(outJson)) fs.unlinkSync(outJson); } catch (eRm) {}
          setCapProg(0, "STOPPED");
          return;
        }
        if (code !== 0 || !fs.existsSync(outJson)) {
          try { if (fs.existsSync(outJson)) fs.unlinkSync(outJson); } catch (eRm2) {}
          var errLine = errLog.trim().split(/\r?\n/).filter(function (l) { return l.trim(); }).slice(-1)[0] || ("Transcription failed (exit " + code + ")");
          setCapProg(0, errLine.slice(0, 72));
          setStatus(errLine, "error");
          return;
        }

        try {
          var parsed = JSON.parse(fs.readFileSync(outJson, "utf8"));
          try { fs.unlinkSync(outJson); } catch (eDel) {}
          state.rawSegments = Array.isArray(parsed.segments) ? parsed.segments : [];
          recomputeChunksFromRaw();
          setCapProg(100, "READY · " + state.chunks.length + " CUES (" + String(parsed.language || "auto").toUpperCase() + ")");
          setStatus("Transcribed " + state.chunks.length + " caption cues via " + (parsed.device || "cpu").toUpperCase() + ".", "ok");
        } catch (eRd) {
          setCapProg(0, "FAILED PARSING TRANSCRIPT");
          setStatus("Transcript read error: " + eRd.message, "error");
        }
      });
    }

    if (capBtn) {
      capBtn.addEventListener("click", function () {
        if (state.capRunning) {
          state.capAborted = true;
          if (state.capProc) { try { state.capProc.kill(); } catch (eK) {} }
          setCapProg(0, "STOPPING...");
          return;
        }
        runJSX("Aether.getSelectedAudioInfo()", function (info) {
          if (!info || !info.path) {
            setStatus("Select an audio/video layer in AE or click FILE to pick audio.", "warn");
            return;
          }
          var inRel = Math.max(0, (Number(info.inPoint) || 0) - (Number(info.startTime) || 0));
          var dur = Math.max(0, (Number(info.outPoint) || 0) - (Number(info.inPoint) || 0));
          runWhisperOnFile(info.path, inRel, dur, Number(info.inPoint) || 0);
        });
      });
    }

    if (pickFileBtn && fileInEl) {
      pickFileBtn.addEventListener("click", function () { fileInEl.click(); });
      fileInEl.addEventListener("change", function () {
        var f = fileInEl.files && fileInEl.files[0];
        if (!f || !f.path) return;
        setCapProg(0, "FILE: " + f.name);
        runWhisperOnFile(f.path, 0, 0, 0);
        fileInEl.value = "";
      });
    }

    function parseSrtOrVtt(text) {
      var norm = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/^WEBVTT[^\n]*\n*/i, "");
      var blocks = norm.split(/\n{2,}/);
      var segs = [];
      function tsToSec(ts) {
        var clean = ts.trim().replace(",", ".");
        var parts = clean.split(":");
        if (parts.length === 3) return (Number(parts[0]) * 3600) + (Number(parts[1]) * 60) + Number(parts[2]);
        if (parts.length === 2) return (Number(parts[0]) * 60) + Number(parts[1]);
        return Number(clean) || 0;
      }
      for (var i = 0; i < blocks.length; i++) {
        var lines = blocks[i].split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
        if (!lines.length) continue;
        var tsIdx = -1;
        for (var k = 0; k < Math.min(2, lines.length); k++) {
          if (lines[k].indexOf("-->") !== -1) { tsIdx = k; break; }
        }
        if (tsIdx === -1) continue;
        var span = lines[tsIdx].split("-->");
        var st = tsToSec(span[0]);
        var en = tsToSec((span[1] || "").split(/\s+/)[0]);
        var txt = lines.slice(tsIdx + 1).join(" ").replace(/<[^>]+>/g, "").trim();
        if (txt) {
          segs.push({ start: st, end: Math.max(st + 0.1, en), text: txt, words: [] });
        }
      }
      return segs;
    }

    if (importSrtBtn && srtInEl) {
      importSrtBtn.addEventListener("click", function () { srtInEl.click(); });
      srtInEl.addEventListener("change", function () {
        var f = srtInEl.files && srtInEl.files[0];
        if (!f) return;
        var fs = reqNode("fs");
        try {
          var content = fs && f.path ? fs.readFileSync(f.path, "utf8") : "";
          if (content) {
            state.rawSegments = parseSrtOrVtt(content);
            state.capBaseOffset = 0;
            recomputeChunksFromRaw();
            setCapProg(100, "LOADED " + state.chunks.length + " CUES FROM " + f.name.toUpperCase());
            setStatus("Imported " + state.chunks.length + " cues from " + f.name + ".", "ok");
          }
        } catch (eSrt) {
          setStatus("SRT import failed: " + eSrt.message, "error");
        }
        srtInEl.value = "";
      });
    }

    if (exportSrtBtn) {
      exportSrtBtn.addEventListener("click", function () {
        if (!state.chunks.length) {
          setStatus("No caption cues to export.", "warn");
          return;
        }
        var lines = [];
        for (var i = 0; i < state.chunks.length; i++) {
          var c = state.chunks[i];
          lines.push(String(i + 1));
          lines.push(fmtSrtTime(c.start) + " --> " + fmtSrtTime(c.end));
          lines.push(String(c.text || ""));
          lines.push("");
        }
        var blob = new Blob([lines.join("\r\n")], { type: "text/plain;charset=utf-8" });
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = "aether_captions_" + Date.now() + ".srt";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        setStatus("Exported .SRT (" + state.chunks.length + " cues).", "ok");
      });
    }

    function buildAnimSpec() {
      return {
        preset: state.animPreset,
        scope: state.animScope,
        direction: state.animDir,
        intensity: state.animIntensity,
        durationSec: state.animSpeed,
        animateOut: state.animOut,
        outDurationSec: Math.max(0.18, state.animSpeed * 0.72),
        useBezier: state.animBezier,
        curve: state.animBezier ? getActiveBezier() : null,
        removeExisting: true
      };
    }

    if (buildCapsBtn) {
      buildCapsBtn.addEventListener("click", function () {
        if (!state.chunks.length) {
          setStatus("Transcribe audio or import an .SRT first.", "warn");
          return;
        }
        var accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#FF4D2A";
        var spec = {
          chunks: state.chunks,
          baseOffset: state.capBaseOffset || 0,
          createBox: state.capBox,
          karaokeHighlight: state.capKaraoke,
          accentColor: accent,
          snapBeats: state.capSnapBeats,
          animSpec: state.capAutoAnim ? buildAnimSpec() : null,
          styleSpec: {
            fillColor: "#FFFFFF",
            strokeColor: "#000000",
            strokeWidth: 4
          }
        };
        setStatus("Generating " + state.chunks.length + " caption layers in After Effects...", "ok");
        runJSX('Aether.textBuildCaptions("' + escJsxStr(JSON.stringify(spec)) + '")');
      });
    }

    // =========================================================
    // 03 NATIVE AE TEXT ANIMATOR ENGINE
    // =========================================================
    var animRunBtn = document.getElementById("btn-txt-anim-apply");
    var animClrBtn = document.getElementById("btn-txt-anim-clear");

    bindSegBtns("#txt-anim-presets .txt-preset-btn", "data-tpreset", state.animPreset, function (val) {
      state.animPreset = val;
      writeStore("aether_txt_anim_preset", val);
    });
    bindSegBtns("#txt-anim-scope-seg .band-btn", "data-tscope", state.animScope, function (val) {
      state.animScope = val;
      writeStore("aether_txt_anim_scope", val);
    });
    bindSegBtns("#txt-anim-dir-seg .band-btn", "data-tdir", state.animDir, function (val) {
      state.animDir = val;
      writeStore("aether_txt_anim_dir", val);
    });
    bindSegBtns("#txt-anim-int-seg .band-btn", "data-tint", state.animIntensity, function (val) {
      state.animIntensity = parseFloat(val) || 1.0;
      writeStore("aether_txt_anim_intensity", String(state.animIntensity));
    });
    bindSegBtns("#txt-anim-spd-seg .band-btn", "data-tspd", state.animSpeed, function (val) {
      state.animSpeed = parseFloat(val) || 0.42;
      writeStore("aether_txt_anim_speed", String(state.animSpeed));
    });
    bindToggleChip("btn-txt-anim-out", state.animOut, function (on) {
      state.animOut = on;
      writeStore("aether_txt_anim_out", on ? "1" : "0");
    });
    bindToggleChip("btn-txt-anim-bezier", state.animBezier, function (on) {
      state.animBezier = on;
      writeStore("aether_txt_anim_bezier", on ? "1" : "0");
    });

    if (animRunBtn) {
      animRunBtn.addEventListener("click", function () {
        var spec = buildAnimSpec();
        if (spec.preset === "none") {
          setStatus("Pick a text animation preset first.", "warn");
          return;
        }
        runJSX('Aether.textApplyAnimation("' + escJsxStr(JSON.stringify(spec)) + '")');
      });
    }
    if (animClrBtn) {
      animClrBtn.addEventListener("click", function () {
        runJSX("Aether.textRemoveAnimation()");
      });
    }

    renderCaptionList();
  };
})();
