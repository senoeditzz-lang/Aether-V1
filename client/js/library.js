(function (window) {
  "use strict";

  var STORAGE_FOLDERS = "aether_lib_folders_v2";
  var STORAGE_PREFS = "aether_lib_explorer_prefs_v1";

  function nodeReq(name) {
    try {
      if (typeof window !== "undefined" && window.cep_node && typeof window.cep_node.require === "function") {
        return window.cep_node.require(name);
      }
      if (typeof require === "function") {
        return require(name);
      }
    } catch (e) {}
    return null;
  }

  var nodeFs = nodeReq("fs");
  var nodePath = nodeReq("path");
  var nodeOs = nodeReq("os");
  var nodeCp = nodeReq("child_process");
  var nodeCrypto = nodeReq("crypto");

  var EXT_MAP = {
    video: [".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v", ".mxf", ".wmv", ".flv", ".ts", ".mts", ".mpg", ".mpeg"],
    audio: [".wav", ".mp3", ".aac", ".m4a", ".ogg", ".flac", ".aif", ".aiff", ".wma", ".opus"],
    image: [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg", ".psd", ".ai", ".eps", ".tif", ".tiff", ".exr", ".tga", ".hdr", ".ico", ".raw", ".dng"],
    fx:    [".ffx"]
  };

  var AE_IMPORTABLE_OTHER = { ".aep": 1, ".aepx": 1 };
  var BROWSER_IMG_EXTS = { ".png": 1, ".jpg": 1, ".jpeg": 1, ".webp": 1, ".gif": 1, ".bmp": 1, ".svg": 1 };

  var EXT_DESCRIPTIONS = {
    ".mp4": "MP4 Video", ".mov": "QuickTime Movie", ".avi": "AVI Video", ".mkv": "Matroska Video",
    ".webm": "WebM Video", ".m4v": "M4V Video", ".mxf": "MXF Media", ".wmv": "Windows Media Video",
    ".flv": "Flash Video", ".ts": "MPEG-TS Video", ".mts": "AVCHD Video", ".mpg": "MPEG Video", ".mpeg": "MPEG Video",
    ".wav": "WAV Audio", ".mp3": "MP3 Audio", ".aac": "AAC Audio", ".m4a": "MPEG-4 Audio",
    ".ogg": "Ogg Vorbis Audio", ".flac": "FLAC Audio", ".aif": "AIFF Audio", ".aiff": "AIFF Audio", ".opus": "Opus Audio",
    ".png": "PNG Image", ".jpg": "JPEG Image", ".jpeg": "JPEG Image", ".webp": "WebP Image",
    ".gif": "GIF Animation", ".bmp": "Bitmap Image", ".svg": "SVG Vector", ".psd": "Photoshop Doc",
    ".ai": "Illustrator File", ".eps": "EPS Vector", ".tif": "TIFF Image", ".tiff": "TIFF Image",
    ".exr": "OpenEXR HDR", ".tga": "Targa Image", ".hdr": "Radiance HDR", ".ico": "Windows Icon",
    ".ffx": "AE Effect Preset", ".aep": "After Effects Project", ".aepx": "AE XML Project",
    ".mogrt": "Motion Graphics Template", ".prproj": "Premiere Project",
    ".cube": "3D Color LUT", ".3dl": "3D LUT File", ".look": "SpeedGrade Look",
    ".jsx": "ExtendScript JSX", ".jsxbin": "Compiled JSXBIN", ".js": "JavaScript File",
    ".json": "JSON Data", ".xml": "XML Document", ".csv": "CSV Table",
    ".txt": "Text Document", ".md": "Markdown Note", ".srt": "SRT Subtitles", ".ass": "ASS Subtitles",
    ".pdf": "PDF Document", ".zip": "ZIP Archive", ".rar": "RAR Archive", ".7z": "7-Zip Archive",
    ".ttf": "TrueType Font", ".otf": "OpenType Font", ".woff": "WOFF Font", ".woff2": "WOFF2 Font",
    ".obj": "3D OBJ Model", ".fbx": "FBX 3D Model", ".glb": "glTF Binary", ".gltf": "glTF Scene", ".c4d": "Cinema 4D Scene"
  };

  var PAGE_BATCH_SIZE = 180;
  var THUMB_CONCURRENCY = 2;
  var THUMB_DISK_LIMIT = 360;
  var IS_WINDOWS = (nodePath && nodePath.sep === "\\") || (typeof process !== "undefined" && process.platform === "win32");

  var WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  var WIN_ILLEGAL_RE = /[<>:"/\\|?*\x00-\x1f]/;

  function classifyExt(ext) {
    ext = (ext || "").toLowerCase();
    for (var k in EXT_MAP) {
      if (EXT_MAP[k].indexOf(ext) !== -1) return k;
    }
    return "other";
  }

  function describeFileType(ext, isDir) {
    if (isDir) return "File Folder";
    var low = (ext || "").toLowerCase();
    if (EXT_DESCRIPTIONS[low]) return EXT_DESCRIPTIONS[low];
    if (low && low.length > 1) return low.slice(1).toUpperCase() + " File";
    return "File";
  }

  function isAeImportable(type, ext) {
    if (type === "video" || type === "audio" || type === "image" || type === "fx") return true;
    return Boolean(AE_IMPORTABLE_OTHER[(ext || "").toLowerCase()]);
  }

  function formatSize(bytes) {
    if (bytes === null || bytes === undefined || !isFinite(bytes) || bytes < 0) return "";
    if (bytes < 1024) return bytes + " B";
    var kb = bytes / 1024;
    if (kb < 1024) return kb.toFixed(kb >= 100 ? 0 : 1) + " KB";
    var mb = kb / 1024;
    if (mb < 1024) return mb.toFixed(mb >= 100 ? 0 : 1) + " MB";
    var gb = mb / 1024;
    return gb.toFixed(2) + " GB";
  }

  function formatDateShort(ms) {
    if (!ms || !isFinite(ms)) return "";
    var d = new Date(ms);
    var mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
    var hh = ("0" + d.getHours()).slice(-2);
    var mm = ("0" + d.getMinutes()).slice(-2);
    return d.getDate() + " " + mon + " " + hh + ":" + mm;
  }

  function formatDateFull(ms) {
    if (!ms || !isFinite(ms)) return "-";
    try { return new Date(ms).toLocaleString(); } catch (e) { return formatDateShort(ms); }
  }

  function normPath(p) {
    if (!p) return "";
    var out = nodePath ? nodePath.resolve(String(p)) : String(p);
    if (out.length > 3 && (out[out.length - 1] === "\\" || out[out.length - 1] === "/")) {
      out = out.slice(0, -1);
    }
    return IS_WINDOWS ? out.toLowerCase() : out;
  }

  function pathsEqual(a, b) {
    return Boolean(a && b) && normPath(a) === normPath(b);
  }

  function isSameOrDescendant(destDir, srcPath) {
    var d = normPath(destDir);
    var s = normPath(srcPath);
    if (!d || !s) return false;
    if (d === s) return true;
    var sep = IS_WINDOWS ? "\\" : "/";
    return d.indexOf(s + sep) === 0;
  }

  function validateWinName(raw) {
    var name = String(raw || "").trim();
    if (!name) return { ok: false, error: "Name cannot be empty." };
    if (name === "." || name === "..") return { ok: false, error: "Invalid folder or file name." };
    if (WIN_ILLEGAL_RE.test(name)) return { ok: false, error: 'Name cannot contain < > : " / \\ | ? *' };
    if (/[. ]$/.test(name)) return { ok: false, error: "Name cannot end with a dot or space." };
    var stem = name.replace(/\.[^.]*$/, "");
    if (WIN_RESERVED_RE.test(stem)) return { ok: false, error: '"' + stem + '" is a reserved Windows name.' };
    return { ok: true, name: name };
  }

  function uniqueTargetName(destDir, desiredName, isDir) {
    if (!nodeFs || !nodePath) return desiredName;
    if (!nodeFs.existsSync(nodePath.join(destDir, desiredName))) return desiredName;
    var ext = isDir ? "" : nodePath.extname(desiredName);
    var stem = isDir ? desiredName : (ext ? desiredName.slice(0, -ext.length) : desiredName);
    var copyBase = stem + " - Copy" + ext;
    if (!nodeFs.existsSync(nodePath.join(destDir, copyBase))) return copyBase;
    for (var n = 2; n < 500; n++) {
      var cand = stem + " - Copy (" + n + ")" + ext;
      if (!nodeFs.existsSync(nodePath.join(destDir, cand))) return cand;
    }
    return stem + "_" + Date.now() + ext;
  }

  function uniqueNewFolderName(parentDir, baseName) {
    baseName = baseName || "New Folder";
    if (!nodeFs || !nodePath) return baseName;
    if (!nodeFs.existsSync(nodePath.join(parentDir, baseName))) return baseName;
    for (var n = 2; n < 500; n++) {
      var cand = baseName + " (" + n + ")";
      if (!nodeFs.existsSync(nodePath.join(parentDir, cand))) return cand;
    }
    return baseName + " " + Date.now();
  }

  function fileUrl(p) {
    var norm = String(p || "").replace(/\\/g, "/");
    if (norm[0] !== "/") norm = "/" + norm;
    return "file://" + encodeURI(norm).replace(/#/g, "%23");
  }

  function ensureDirSync(dirPath) {
    if (!nodeFs || !nodePath || !dirPath) return;
    if (nodeFs.existsSync(dirPath)) return;
    var parent = nodePath.dirname(dirPath);
    if (parent && parent !== dirPath) ensureDirSync(parent);
    try { nodeFs.mkdirSync(dirPath); } catch (e) { if (e.code !== "EEXIST") throw e; }
  }

  function copyFileCompat(src, dest, cb) {
    if (!nodeFs) { cb(new Error("fs missing")); return; }
    if (typeof nodeFs.copyFile === "function") {
      nodeFs.copyFile(src, dest, cb);
      return;
    }
    try {
      var done = false;
      var finish = function (err) {
        if (done) return;
        done = true;
        cb(err || null);
      };
      var rs = nodeFs.createReadStream(src);
      var ws = nodeFs.createWriteStream(dest);
      rs.on("error", finish);
      ws.on("error", finish);
      ws.on("finish", function () { finish(null); });
      rs.pipe(ws);
    } catch (e) {
      cb(e);
    }
  }

  function copyEntryRecursive(src, dest, cb) {
    if (!nodeFs || !nodePath) { cb(new Error("fs missing")); return; }
    nodeFs.lstat(src, function (err, st) {
      if (err) { cb(err); return; }
      if (!st.isDirectory()) {
        copyFileCompat(src, dest, cb);
        return;
      }
      nodeFs.mkdir(dest, function (mkErr) {
        if (mkErr && mkErr.code !== "EEXIST") { cb(mkErr); return; }
        nodeFs.readdir(src, function (rdErr, items) {
          if (rdErr) { cb(rdErr); return; }
          var idx = 0;
          function next() {
            if (idx >= items.length) { cb(null); return; }
            var name = items[idx++];
            copyEntryRecursive(nodePath.join(src, name), nodePath.join(dest, name), function (cErr) {
              if (cErr) { cb(cErr); return; }
              next();
            });
          }
          next();
        });
      });
    });
  }

  function removeEntryRecursive(target, cb) {
    if (!nodeFs || !nodePath) { cb(new Error("fs missing")); return; }
    if (typeof nodeFs.rm === "function") {
      nodeFs.rm(target, { recursive: true, force: true }, cb);
      return;
    }
    nodeFs.lstat(target, function (err, st) {
      if (err) { cb(err.code === "ENOENT" ? null : err); return; }
      if (!st.isDirectory()) {
        nodeFs.unlink(target, cb);
        return;
      }
      nodeFs.readdir(target, function (rdErr, items) {
        if (rdErr) { cb(rdErr); return; }
        var idx = 0;
        function next() {
          if (idx >= items.length) {
            nodeFs.rmdir(target, cb);
            return;
          }
          removeEntryRecursive(nodePath.join(target, items[idx++]), function (rErr) {
            if (rErr) { cb(rErr); return; }
            next();
          });
        }
        next();
      });
    });
  }

  function moveEntryCompat(src, dest, cb) {
    if (!nodeFs) { cb(new Error("fs missing")); return; }
    nodeFs.rename(src, dest, function (err) {
      if (!err) { cb(null); return; }
      if (err.code !== "EXDEV" && err.code !== "EPERM") {
        cb(err);
        return;
      }
      // Fallback across drives/volumes: copy then remove source
      copyEntryRecursive(src, dest, function (cErr) {
        if (cErr) { cb(cErr); return; }
        removeEntryRecursive(src, cb);
      });
    });
  }

  function sendToRecycleBin(paths, cb) {
    if (!IS_WINDOWS || !nodeCp || typeof Buffer === "undefined") {
      cb(new Error("Recycle Bin unavailable"));
      return;
    }
    var b64Items = [];
    for (var i = 0; i < paths.length; i++) {
      var b64 = Buffer.from(String(paths[i]), "utf8").toString("base64");
      b64Items.push("'" + b64 + "'");
    }
    var psScript =
      "Add-Type -AssemblyName Microsoft.VisualBasic;" +
      "$items=@(" + b64Items.join(",") + ");" +
      "foreach($b in $items){" +
      "$p=[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b));" +
      "if(Test-Path -LiteralPath $p -PathType Container){" +
      "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p,'OnlyErrorDialogs','SendToRecycleBin')" +
      "}elseif(Test-Path -LiteralPath $p -PathType Leaf){" +
      "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p,'OnlyErrorDialogs','SendToRecycleBin')" +
      "}" +
      "}";
    var encoded = Buffer.from(psScript, "utf16le").toString("base64");
    var child = nodeCp.spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
      { windowsHide: true }
    );
    var errText = "";
    if (child.stderr) {
      child.stderr.on("data", function (d) { errText += String(d || ""); });
    }
    child.on("close", function (code) {
      if (code === 0) cb(null);
      else cb(new Error(errText.trim() || ("Recycle exited with code " + code)));
    });
    child.on("error", function (e) { cb(e); });
  }

  function hashKey(str) {
    if (nodeCrypto) {
      try {
        return nodeCrypto.createHash("sha1").update(String(str)).digest("hex").slice(0, 16);
      } catch (e) {}
    }
    var h = 2166136261;
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
  }

  function seededPeaks(seedStr, cols) {
    var h = 2166136261;
    for (var i = 0; i < seedStr.length; i++) {
      h ^= seedStr.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    var peaks = [];
    for (var c = 0; c < cols; c++) {
      h ^= h << 13;
      h ^= h >>> 17;
      h ^= h << 5;
      var norm = ((h >>> 0) % 1000) / 1000;
      var env = 0.6 + 0.4 * Math.sin((c / (cols - 1)) * Math.PI);
      peaks.push(0.22 + norm * 0.78 * env);
    }
    return peaks;
  }

  function readAccentColor() {
    try {
      var v = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
      return v || "#FF4D2A";
    } catch (e) {
      return "#FF4D2A";
    }
  }

  function resolveThumbCacheDir() {
    if (window.AetherCore && typeof window.AetherCore.getWritableSubdir === "function") {
      var wd = window.AetherCore.getWritableSubdir("lib_thumbs");
      if (wd) return wd;
    }
    if (!nodePath || !nodeOs) return "";
    var base = (typeof process !== "undefined" && process.env && process.env.LOCALAPPDATA)
      ? process.env.LOCALAPPDATA
      : nodeOs.tmpdir();
    return nodePath.join(base, "Aether", "lib_thumbs");
  }

  function findFfmpegExe() {
    if (window.AetherCore && typeof window.AetherCore.findFfmpegExe === "function") {
      var found = window.AetherCore.findFfmpegExe();
      if (found) return found;
    }
    if (!nodeFs || !nodePath) return "";
    var localApp = (typeof process !== "undefined" && process.env && process.env.LOCALAPPDATA) || "";
    var progData = (typeof process !== "undefined" && process.env && process.env.ProgramData) || "C:\\ProgramData";
    var homeDir = nodeOs && typeof nodeOs.homedir === "function" ? nodeOs.homedir() : "";
    var cands = [];
    if (localApp) cands.push(nodePath.join(localApp, "Aether", "bin", "ffmpeg.exe"));
    if (progData) cands.push(nodePath.join(progData, "Aether", "bin", "ffmpeg.exe"));
    if (homeDir) cands.push(nodePath.join(homeDir, "AppData", "Local", "Aether", "bin", "ffmpeg.exe"));
    for (var i = 0; i < cands.length; i++) {
      try { if (nodeFs.existsSync(cands[i])) return cands[i]; } catch (e1) {}
    }

    var venvBinDirs = [];
    if (localApp) venvBinDirs.push(nodePath.join(localApp, "Aether", "venv", "Lib", "site-packages", "imageio_ffmpeg", "binaries"));
    if (progData) venvBinDirs.push(nodePath.join(progData, "Aether", "venv", "Lib", "site-packages", "imageio_ffmpeg", "binaries"));
    if (homeDir) venvBinDirs.push(nodePath.join(homeDir, "AppData", "Local", "Aether", "venv", "Lib", "site-packages", "imageio_ffmpeg", "binaries"));
    for (var j = 0; j < venvBinDirs.length; j++) {
      try {
        if (nodeFs.existsSync(venvBinDirs[j])) {
          var files = nodeFs.readdirSync(venvBinDirs[j]);
          for (var f = 0; f < files.length; f++) {
            if (/^ffmpeg.*\.exe$/i.test(files[f])) {
              return nodePath.join(venvBinDirs[j], files[f]);
            }
          }
        }
      } catch (e2) {}
    }
    return "";
  }

  function explorerIconSvg(name) {
    var map = {
      doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><polyline points="14 3 14 8 19 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/>',
      archive: '<rect x="4" y="4" width="16" height="16" rx="2"/><line x1="12" y1="4" x2="12" y2="20"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="9" y1="12" x2="15" y2="12"/>',
      code: '<polyline points="9 8 4 12 9 16"/><polyline points="15 8 20 12 15 16"/><line x1="13" y1="6" x2="11" y2="18"/>',
      lut: '<circle cx="9.5" cy="10" r="4.5"/><circle cx="14.5" cy="14" r="4.5"/>',
      font: '<polyline points="5 7 5 5 19 5 19 7"/><line x1="12" y1="5" x2="12" y2="19"/><line x1="8.5" y1="19" x2="15.5" y2="19"/>',
      cube: '<path d="M12 2.5 20 7v10l-8 4.5L4 17V7Z"/><polyline points="12 12 20 7"/><polyline points="12 12 4 7"/><line x1="12" y1="12" x2="12" y2="21.5"/>'
    };
    var body = map[name] || map.doc;
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  }

  function AetherLibrary(opts) {
    this.runJSX = opts.runJSX;
    this.setStatus = opts.setStatus;
    this.dotIcon = opts.dotIcon;
    this.folders = this._loadFolders();
    this._prefs = this._loadPrefs();

    this.activeRoot = this.folders.length ? this.folders[0].path : "";
    this.currentDir = this.activeRoot;
    this.filter = "all";
    this.importMode = "comp";
    this.viewMode = this._prefs.viewMode || "grid";
    this.sortBy = this._prefs.sortBy || "name";
    this.sortDir = this._prefs.sortDir === -1 ? -1 : 1;
    this.showHidden = Boolean(this._prefs.showHidden);
    this.search = "";

    // Explorer navigation, selection, clipboard & inline rename state
    this._navBack = [];
    this._navFwd = [];
    this._selectedPaths = {};
    this._lastAnchorPath = "";
    this._currentItems = [];
    this._itemByPath = {};
    this._domByPath = {};
    this._clipboard = { mode: "", paths: [] };
    this._dragPaths = [];
    this._renamingPath = "";
    this._renderLimit = PAGE_BATCH_SIZE;
    this._ctxOpen = false;
    this._modalEscHandler = null;

    // Pooled single audio preview player
    this.previewAudio = new Audio();
    this.previewAudio.preload = "auto";
    this.playingUrl = "";
    this.playingEntry = null;
    this._playSeq = 0;
    this._switchingAudio = false;

    // Pooled single reusable video preview player
    this._hoverVideo = document.createElement("video");
    this._hoverVideo.className = "lib-hover-vid";
    this._hoverVideo.muted = true;
    this._hoverVideo.loop = true;
    this._hoverVideo.playsInline = true;
    this._hoverVideo.preload = "auto";
    this._activeVideoCard = null;
    this._activeVideoBar = null;
    this._activeVideoItem = null;
    this._activeVideoPinned = false;
    this._hoverInTimer = 0;
    this._hoverOutTimer = 0;
    this._scrubResumeTimer = 0;
    this._pendingSeek = null;
    this._lastSeekTs = 0;
    this._videoSeq = 0;

    // Caching & async thumbnail worker state
    this._waveEntries = [];
    this._rafId = 0;
    this._accentColor = readAccentColor();
    this._dirCache = {};
    this._dirCacheOrder = [];
    this._memThumbCache = {};
    this._memThumbOrder = [];
    var _ramGb = 16;
    var _cpus = 4;
    try {
      if (nodeOs && typeof nodeOs.totalmem === "function") _ramGb = nodeOs.totalmem() / (1024 * 1024 * 1024);
      if (nodeOs && typeof nodeOs.cpus === "function") _cpus = (nodeOs.cpus() || []).length || 4;
    } catch (eHw) {}
    this._memThumbCap = _ramGb > 18 ? 480 : 220;
    this._proxyThreads = Math.max(2, Math.min(4, Math.floor(_cpus / 2) || 2));
    this._hoverUnloadTimer = 0;
    this._proxyCache = {};
    this._proxyInFlight = {};
    this._badVideoCache = {};
    this._thumbQueue = [];
    this._thumbQueuedSet = {};
    this._thumbActiveCount = 0;
    this._renderGen = 0;
    this._thumbDir = resolveThumbCacheDir();
    this._ffmpegExe = findFfmpegExe();
    this._observer = null;
    this._searchDebounce = 0;
    this._needsRefreshOnShow = false;
    this._prunedOnce = false;

    this._initAudioEvents();
    this._initVideoEvents();
    this._bindUI();
    this._syncPreferenceUI();
    this.renderFolders();
    if (this._isLibraryVisible()) {
      this.renderGrid();
    } else {
      this._needsRefreshOnShow = true;
    }
  }

  AetherLibrary.prototype._isLibraryVisible = function () {
    var tab = document.getElementById("tab-library");
    var view = document.getElementById("assets-view-library");
    return Boolean(tab && view && tab.classList.contains("active") && view.classList.contains("active"));
  };

  AetherLibrary.prototype.onVisible = function () {
    this._accentColor = readAccentColor();
    if (!this.currentDir && !this._renderedOnce) {
      this.renderGrid();
      return;
    }
    var self = this;
    if (this._needsRefreshOnShow || !this._renderedOnce) {
      this._needsRefreshOnShow = false;
      this.renderGrid();
      return;
    }
    if (nodeFs && this.currentDir) {
      nodeFs.stat(this.currentDir, function (err, st) {
        if (err || !st) return;
        var cached = self._dirCache[self.currentDir];
        if (!cached || cached.dirMtime !== st.mtimeMs) {
          delete self._dirCache[self.currentDir];
          self.renderGrid();
        } else {
          self.redrawWaves();
        }
      });
    } else {
      this.redrawWaves();
    }
  };

  AetherLibrary.prototype.onHidden = function () {
    this._closeCtxMenu();
    this._closeModal();
    this._clearHoverTimers();
    this._detachHoverVideo(true);
    this._cancelPendingThumbQueue();
    if (this._rafId) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
  };

  AetherLibrary.prototype._loadPrefs = function () {
    try { return JSON.parse(localStorage.getItem(STORAGE_PREFS) || "{}") || {}; }
    catch (e) { return {}; }
  };

  AetherLibrary.prototype._savePrefs = function () {
    try {
      localStorage.setItem(STORAGE_PREFS, JSON.stringify({
        viewMode: this.viewMode,
        sortBy: this.sortBy,
        sortDir: this.sortDir,
        showHidden: this.showHidden
      }));
    } catch (e) {}
  };

  AetherLibrary.prototype._syncPreferenceUI = function () {
    var self = this;
    document.querySelectorAll("[data-lview]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-lview") === self.viewMode);
    });
    var sortSel = document.getElementById("lib-sort-by");
    if (sortSel) sortSel.value = this.sortBy;
    var dirBtn = document.getElementById("btn-lib-sortdir");
    if (dirBtn) dirBtn.textContent = this.sortDir === 1 ? "↑" : "↓";
    var hidBtn = document.getElementById("btn-lib-hidden");
    if (hidBtn) hidBtn.classList.toggle("active", this.showHidden);
  };

  AetherLibrary.prototype._initAudioEvents = function () {
    var self = this;
    this.previewAudio.addEventListener("ended", function () {
      if (!self._switchingAudio) self._clearPlaying();
    });
    this.previewAudio.addEventListener("pause", function () {
      if (self._switchingAudio) return;
      if (self.playingEntry && self.previewAudio.paused) {
        self._clearPlaying();
      }
    });
    this.previewAudio.addEventListener("error", function () {
      if (self._switchingAudio) return;
      if (self.playingEntry) {
        var name = self.playingEntry.name || "audio";
        self._clearPlaying();
        self.setStatus("Could not preview " + name + " (codec unsupported in panel).", "warn");
      }
    });
  };

  AetherLibrary.prototype._initVideoEvents = function () {
    var self = this;
    var vid = this._hoverVideo;

    vid.addEventListener("loadeddata", function () {
      if (self._activeVideoCard) vid.classList.add("is-ready");
    });
    vid.addEventListener("canplay", function () {
      if (self._activeVideoCard) vid.classList.add("is-ready");
    });
    vid.addEventListener("seeked", function () {
      if (self._pendingSeek !== null) {
        var nextT = self._pendingSeek;
        self._pendingSeek = null;
        self._applySeekImmediate(nextT);
      }
    });
    vid.addEventListener("timeupdate", function () {
      if (!self._activeVideoBar || !vid.duration || !isFinite(vid.duration) || self._pendingSeek !== null) return;
      var pct = Math.max(0, Math.min(1, vid.currentTime / vid.duration));
      self._activeVideoBar.style.width = (pct * 100).toFixed(1) + "%";
    });
    vid.addEventListener("error", function () {
      var item = self._activeVideoItem;
      var card = self._activeVideoCard;
      if (!item || !card) return;
      var thumb = card.querySelector(".lib-thumb");
      self._ensureVideoProxy(item, thumb, function (proxyUrl) {
        if (self._activeVideoItem === item && self._activeVideoCard === card && proxyUrl) {
          vid.classList.remove("is-ready");
          vid.src = proxyUrl;
          vid.play().catch(function () {});
        }
      });
    });
  };

  AetherLibrary.prototype._clearPlaying = function () {
    if (this.playingEntry) {
      this.playingEntry.playing = false;
      this.playingEntry.card.classList.remove("is-playing");
      this._drawAudioWave(this.playingEntry, 0);
      this.playingEntry = null;
    }
    this.playingUrl = "";
    this._syncAnimLoop();
  };

  AetherLibrary.prototype._stopAllPreviews = function () {
    this._playSeq++;
    this._switchingAudio = true;
    try { this.previewAudio.pause(); } catch (eP) {}
    this._switchingAudio = false;
    this._clearPlaying();
    this._detachHoverVideo(true);
  };

  AetherLibrary.prototype._syncAnimLoop = function () {
    var needsAnim = this._waveEntries.some(function (w) { return w.hovered || w.playing; });
    if (needsAnim && !this._rafId) {
      var self = this;
      var tick = function (ts) {
        var anyActive = false;
        for (var i = 0; i < self._waveEntries.length; i++) {
          var w = self._waveEntries[i];
          if (w.hovered || w.playing) {
            self._drawAudioWave(w, ts * 0.001);
            anyActive = true;
          }
        }
        if (anyActive) {
          self._rafId = window.requestAnimationFrame(tick);
        } else {
          self._rafId = 0;
        }
      };
      this._rafId = window.requestAnimationFrame(tick);
    } else if (!needsAnim && this._rafId) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
  };

  AetherLibrary.prototype._drawAudioWave = function (entry, phase) {
    var canvas = entry.canvas;
    var parent = canvas.parentElement;
    if (!parent) return;
    var w = parent.clientWidth || 120;
    var h = parent.clientHeight || 66;
    if (w <= 0 || h <= 0) return;

    var dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    var targetW = Math.round(w * dpr);
    var targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var accent = this._accentColor || "#FF4D2A";
    var cols = Math.max(48, entry.peaks.length * 2);
    var padX = 8;
    var usableW = Math.max(32, w - padX * 2);
    var stepX = usableW / (cols - 1);
    var centerY = h * 0.52;
    var maxAmp = Math.max(12, h * 0.36);

    var progress = 0;
    if (entry.playing && this.previewAudio.duration > 0 && isFinite(this.previewAudio.duration)) {
      progress = this.previewAudio.currentTime / this.previewAudio.duration;
    }

    // Subtle horizontal center baseline
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, centerY);
    ctx.lineTo(padX + usableW, centerY);
    ctx.stroke();

    // Horizontal neon gradient matching glowing oscilloscope look
    var grad = ctx.createLinearGradient(padX, 0, padX + usableW, 0);
    grad.addColorStop(0, accent);
    grad.addColorStop(0.5, "#FFB36B");
    grad.addColorStop(1, accent);

    ctx.save();
    ctx.strokeStyle = grad;
    ctx.lineWidth = entry.playing ? 1.85 : (entry.hovered ? 1.7 : 1.4);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.shadowColor = accent;
    ctx.shadowBlur = entry.playing ? 12 : (entry.hovered ? 8 : 3);

    ctx.beginPath();
    for (var i = 0; i < cols; i++) {
      var peakIdx = Math.min(entry.peaks.length - 1, Math.floor((i / cols) * entry.peaks.length));
      var basePeak = entry.peaks[peakIdx] || 0.3;
      var env = Math.sin((i / (cols - 1)) * Math.PI); // taper ends cleanly
      var osc = Math.sin(i * 1.65 + phase * (entry.playing ? 9.5 : (entry.hovered ? 5.2 : 0)));
      var harmonic = 0.6 + 0.4 * Math.cos(i * 0.55 - phase * (entry.playing ? 4.8 : 2.2));
      var liveBoost = entry.playing ? 1.05 : (entry.hovered ? 0.92 : 0.68);
      var y = centerY + osc * basePeak * harmonic * maxAmp * env * liveBoost;
      var x = padX + i * stepX;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    if (entry.playing && progress > 0) {
      var px = padX + progress * usableW;
      ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
      ctx.fillRect(px - 0.75, 10, 1.5, h - 20);
    }
  };

  AetherLibrary.prototype.redrawWaves = function () {
    this._accentColor = readAccentColor();
    for (var i = 0; i < this._waveEntries.length; i++) {
      this._drawAudioWave(this._waveEntries[i], 0);
    }
  };

  AetherLibrary.prototype._loadFolders = function () {
    try { return JSON.parse(localStorage.getItem(STORAGE_FOLDERS) || "[]"); }
    catch (e) { return []; }
  };

  AetherLibrary.prototype._saveFolders = function () {
    localStorage.setItem(STORAGE_FOLDERS, JSON.stringify(this.folders));
  };

  AetherLibrary.prototype._invalidateDirs = function (dirs) {
    for (var i = 0; i < dirs.length; i++) {
      if (dirs[i]) delete this._dirCache[dirs[i]];
    }
    if (this._memThumbCache) {
      for (var k in this._memThumbCache) {
        if (!Object.prototype.hasOwnProperty.call(this._memThumbCache, k)) continue;
        var p = nodePath ? nodePath.dirname(k) : "";
        for (var j = 0; j < dirs.length; j++) {
          if (dirs[j] && pathsEqual(p, dirs[j])) {
            delete this._memThumbCache[k];
            break;
          }
        }
      }
    }
  };

  AetherLibrary.prototype.navigateTo = function (dirPath, opts) {
    opts = opts || {};
    if (!dirPath) return;
    if (nodeFs && !nodeFs.existsSync(dirPath)) {
      this.setStatus("Folder not found: " + dirPath, "warn");
      return;
    }
    this._stopAllPreviews();
    this._closeCtxMenu();
    if (!opts.fromHistory && this.currentDir && !pathsEqual(this.currentDir, dirPath)) {
      this._navBack.push(this.currentDir);
      if (this._navBack.length > 40) this._navBack.shift();
      this._navFwd = [];
    }
    this.currentDir = dirPath;
    this._selectedPaths = {};
    this._lastAnchorPath = "";
    this._renderLimit = PAGE_BATCH_SIZE;
    this.renderGrid();
  };

  AetherLibrary.prototype.goBack = function () {
    if (this._navBack.length) {
      var prev = this._navBack.pop();
      if (this.currentDir) this._navFwd.push(this.currentDir);
      this.navigateTo(prev, { fromHistory: true });
      return;
    }
    this.goUp();
  };

  AetherLibrary.prototype.goForward = function () {
    if (!this._navFwd.length) return;
    var next = this._navFwd.pop();
    if (this.currentDir) this._navBack.push(this.currentDir);
    this.navigateTo(next, { fromHistory: true });
  };

  AetherLibrary.prototype.goUp = function () {
    if (!nodePath || !this.currentDir) return;
    var parent = nodePath.dirname(this.currentDir);
    if (!parent || pathsEqual(parent, this.currentDir)) return;
    this.navigateTo(parent);
  };

  AetherLibrary.prototype._getSelectedItems = function () {
    var out = [];
    for (var i = 0; i < this._currentItems.length; i++) {
      var it = this._currentItems[i];
      if (this._selectedPaths[it.path]) out.push(it);
    }
    return out;
  };

  AetherLibrary.prototype._setSelection = function (paths, anchorPath) {
    var next = {};
    for (var i = 0; i < paths.length; i++) {
      if (paths[i]) next[paths[i]] = 1;
    }
    this._selectedPaths = next;
    if (anchorPath !== undefined) this._lastAnchorPath = anchorPath;
    this._syncSelectionDOM();
  };

  AetherLibrary.prototype._handleItemClick = function (item, e) {
    if (e && (e.ctrlKey || e.metaKey)) {
      if (this._selectedPaths[item.path]) delete this._selectedPaths[item.path];
      else this._selectedPaths[item.path] = 1;
      this._lastAnchorPath = item.path;
      this._syncSelectionDOM();
      return true;
    }
    if (e && e.shiftKey && this._lastAnchorPath) {
      var startIdx = -1;
      var endIdx = -1;
      for (var i = 0; i < this._currentItems.length; i++) {
        if (this._currentItems[i].path === this._lastAnchorPath) startIdx = i;
        if (this._currentItems[i].path === item.path) endIdx = i;
      }
      if (startIdx !== -1 && endIdx !== -1) {
        var lo = Math.min(startIdx, endIdx);
        var hi = Math.max(startIdx, endIdx);
        var rangePaths = [];
        for (var r = lo; r <= hi; r++) rangePaths.push(this._currentItems[r].path);
        this._setSelection(rangePaths, this._lastAnchorPath);
        return true;
      }
    }
    this._setSelection([item.path], item.path);
    return false;
  };

  AetherLibrary.prototype._syncSelectionDOM = function () {
    for (var p in this._domByPath) {
      if (!Object.prototype.hasOwnProperty.call(this._domByPath, p)) continue;
      var el = this._domByPath[p];
      if (el) el.classList.toggle("is-selected", Boolean(this._selectedPaths[p]));
    }
    this._syncCommandBar();
    this._updateFooter();
  };

  AetherLibrary.prototype._syncCutDOM = function () {
    var isCut = this._clipboard.mode === "cut";
    var cutMap = {};
    if (isCut) {
      for (var i = 0; i < this._clipboard.paths.length; i++) cutMap[this._clipboard.paths[i]] = 1;
    }
    for (var p in this._domByPath) {
      if (!Object.prototype.hasOwnProperty.call(this._domByPath, p)) continue;
      var el = this._domByPath[p];
      if (el) el.classList.toggle("is-cut", Boolean(cutMap[p]));
    }
  };

  AetherLibrary.prototype._syncCommandBar = function () {
    var sel = this._getSelectedItems();
    var hasCur = Boolean(this.currentDir);
    var hasClip = this._clipboard.paths && this._clipboard.paths.length > 0;

    var bNew = document.getElementById("btn-lib-newfolder");
    var bRen = document.getElementById("btn-lib-rename");
    var bMov = document.getElementById("btn-lib-move");
    var bCut = document.getElementById("btn-lib-cut");
    var bCop = document.getElementById("btn-lib-copy");
    var bPas = document.getElementById("btn-lib-paste");
    var bDel = document.getElementById("btn-lib-delete");
    var bInf = document.getElementById("btn-lib-props");
    var bExp = document.getElementById("btn-lib-explorer");
    var bRef = document.getElementById("btn-lib-refresh");
    var bBack = document.getElementById("btn-lib-back");
    var bFwd = document.getElementById("btn-lib-fwd");
    var bUp = document.getElementById("btn-lib-up");

    if (bNew) bNew.disabled = !hasCur;
    if (bRen) bRen.disabled = sel.length !== 1;
    if (bMov) bMov.disabled = sel.length === 0;
    if (bCut) bCut.disabled = sel.length === 0;
    if (bCop) bCop.disabled = sel.length === 0;
    if (bPas) {
      bPas.disabled = !hasCur || !hasClip;
      bPas.classList.toggle("has-clip", hasCur && hasClip);
      bPas.textContent = hasClip ? ("Paste (" + this._clipboard.paths.length + ")") : "Paste";
    }
    if (bDel) bDel.disabled = sel.length === 0;
    if (bInf) bInf.disabled = !(hasCur && sel.length <= 1);
    if (bExp) bExp.disabled = !hasCur;
    if (bRef) bRef.disabled = !hasCur;

    var hasParent = Boolean(this.currentDir && nodePath && !pathsEqual(nodePath.dirname(this.currentDir), this.currentDir));
    if (bBack) bBack.disabled = !(this._navBack.length > 0 || (this.currentDir && this.activeRoot && !pathsEqual(this.currentDir, this.activeRoot)));
    if (bFwd) bFwd.disabled = this._navFwd.length === 0;
    if (bUp) bUp.disabled = !hasParent;
  };

  AetherLibrary.prototype._updateFooter = function () {
    var infoEl = document.getElementById("lib-footer-info");
    var clipEl = document.getElementById("lib-footer-clip");
    if (infoEl) {
      if (!this.currentDir) {
        infoEl.textContent = "Pin a folder to browse files";
      } else {
        var sel = this._getSelectedItems();
        var total = this._currentItems.length;
        if (sel.length > 0) {
          var selBytes = 0;
          var selHasSize = false;
          for (var i = 0; i < sel.length; i++) {
            if (!sel[i].isDir && isFinite(sel[i].size)) { selBytes += sel[i].size; selHasSize = true; }
          }
          if (sel.length === 1) {
            var one = sel[0];
            infoEl.textContent = "1 selected · " + one.typeDesc + (one.isDir ? "" : (" · " + formatSize(one.size)));
          } else {
            infoEl.textContent = sel.length + " selected" + (selHasSize ? (" · " + formatSize(selBytes)) : "");
          }
        } else {
          var dirs = 0;
          var fileBytes = 0;
          for (var j = 0; j < total; j++) {
            if (this._currentItems[j].isDir) dirs++;
            else if (isFinite(this._currentItems[j].size)) fileBytes += this._currentItems[j].size;
          }
          infoEl.textContent = total + (total === 1 ? " item" : " items") +
            (dirs ? (" (" + dirs + (dirs === 1 ? " folder" : " folders") + ")") : "") +
            (fileBytes > 0 ? (" · " + formatSize(fileBytes)) : "");
        }
      }
    }
    if (clipEl) {
      if (this._clipboard.paths && this._clipboard.paths.length > 0) {
        clipEl.style.display = "inline-block";
        clipEl.textContent = (this._clipboard.mode === "cut" ? "✂ Cut " : "📋 Copied ") + this._clipboard.paths.length + " · Click to paste";
        clipEl.title = "Click to paste into current folder (Right-click to clear clipboard)";
      } else {
        clipEl.style.display = "none";
      }
    }
  };

  AetherLibrary.prototype._bindUI = function () {
    var self = this;

    document.getElementById("btn-add-folder").addEventListener("click", function () {
      self.runJSX("Aether.pickFolder()", function (data) {
        if (!data || !data.path) return;
        var exists = self.folders.some(function (f) { return pathsEqual(f.path, data.path); });
        if (!exists) {
          self.folders.push({ name: data.name, path: data.path });
          self._saveFolders();
        }
        delete self._dirCache[data.path];
        self.activeRoot = data.path;
        self._navBack = [];
        self._navFwd = [];
        self.navigateTo(data.path, { fromHistory: true });
        self.renderFolders();
      });
    });

    document.getElementById("lib-search").addEventListener("input", function (e) {
      self.search = e.target.value.trim().toLowerCase();
      self._renderLimit = PAGE_BATCH_SIZE;
      if (self._searchDebounce) clearTimeout(self._searchDebounce);
      self._searchDebounce = setTimeout(function () {
        self._searchDebounce = 0;
        self.renderGrid();
      }, 35);
    });

    document.querySelectorAll("#lib-filters .filter-chip").forEach(function (btn) {
      btn.addEventListener("click", function () {
        self.filter = btn.getAttribute("data-ftype");
        self._renderLimit = PAGE_BATCH_SIZE;
        document.querySelectorAll("#lib-filters .filter-chip").forEach(function (b) {
          b.classList.toggle("active", b === btn);
        });
        self.renderGrid();
      });
    });

    document.querySelectorAll("[data-impmode]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        self.importMode = btn.getAttribute("data-impmode");
        document.querySelectorAll("[data-impmode]").forEach(function (b) {
          b.classList.toggle("active", b === btn);
        });
      });
    });

    document.querySelectorAll("[data-lview]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        self.viewMode = btn.getAttribute("data-lview") || "grid";
        self._savePrefs();
        self._syncPreferenceUI();
        self.renderGrid();
      });
    });

    var sortSel = document.getElementById("lib-sort-by");
    if (sortSel) {
      sortSel.addEventListener("change", function () {
        self.sortBy = sortSel.value || "name";
        self._savePrefs();
        self.renderGrid();
      });
    }

    var sortDirBtn = document.getElementById("btn-lib-sortdir");
    if (sortDirBtn) {
      sortDirBtn.addEventListener("click", function () {
        self.sortDir = self.sortDir === 1 ? -1 : 1;
        self._savePrefs();
        self._syncPreferenceUI();
        self.renderGrid();
      });
    }

    var hiddenBtn = document.getElementById("btn-lib-hidden");
    if (hiddenBtn) {
      hiddenBtn.addEventListener("click", function () {
        self.showHidden = !self.showHidden;
        self._savePrefs();
        self._syncPreferenceUI();
        self.renderGrid();
      });
    }

    var backBtn = document.getElementById("btn-lib-back");
    if (backBtn) {
      backBtn.addEventListener("click", function () { self.goBack(); });
      this._bindDropTarget(backBtn, function () {
        if (self._navBack.length) return self._navBack[self._navBack.length - 1];
        if (self.currentDir && nodePath) {
          var p = nodePath.dirname(self.currentDir);
          return (p && !pathsEqual(p, self.currentDir)) ? p : "";
        }
        return "";
      });
    }

    var fwdBtn = document.getElementById("btn-lib-fwd");
    if (fwdBtn) fwdBtn.addEventListener("click", function () { self.goForward(); });

    var upBtn = document.getElementById("btn-lib-up");
    if (upBtn) {
      upBtn.addEventListener("click", function () { self.goUp(); });
      this._bindDropTarget(upBtn, function () {
        if (!self.currentDir || !nodePath) return "";
        var p = nodePath.dirname(self.currentDir);
        return (p && !pathsEqual(p, self.currentDir)) ? p : "";
      });
    }

    var refBtn = document.getElementById("btn-lib-refresh");
    if (refBtn) {
      refBtn.addEventListener("click", function () { self.refreshCurrent(true); });
    }

    document.getElementById("btn-lib-newfolder").addEventListener("click", function () {
      self.promptNewFolder(self.currentDir);
    });
    document.getElementById("btn-lib-rename").addEventListener("click", function () {
      var sel = self._getSelectedItems();
      if (sel.length === 1) self.startInlineRename(sel[0]);
    });
    document.getElementById("btn-lib-move").addEventListener("click", function () {
      var sel = self._getSelectedItems();
      if (sel.length) self.openMoveModal(sel.map(function (i) { return i.path; }), false);
    });
    document.getElementById("btn-lib-cut").addEventListener("click", function () { self.cutSelected(); });
    document.getElementById("btn-lib-copy").addEventListener("click", function () { self.copySelected(); });
    document.getElementById("btn-lib-paste").addEventListener("click", function () { self.pasteTo(self.currentDir); });
    document.getElementById("btn-lib-delete").addEventListener("click", function (e) {
      self.confirmDeleteSelected(Boolean(e && e.shiftKey));
    });
    document.getElementById("btn-lib-props").addEventListener("click", function () {
      var sel = self._getSelectedItems();
      if (sel.length === 1) self.openPropertiesModal(sel[0]);
      else if (sel.length === 0 && self.currentDir) self.openPropertiesModal(self._makeCurrentDirItem());
    });
    document.getElementById("btn-lib-explorer").addEventListener("click", function () {
      var sel = self._getSelectedItems();
      self.revealInExplorer(sel.length === 1 ? sel[0].path : self.currentDir);
    });

    var footerClip = document.getElementById("lib-footer-clip");
    if (footerClip) {
      footerClip.addEventListener("click", function () { self.pasteTo(self.currentDir); });
      footerClip.addEventListener("contextmenu", function (e) {
        e.preventDefault();
        self._clipboard = { mode: "", paths: [] };
        self._syncCutDOM();
        self._syncCommandBar();
        self._updateFooter();
        self.setStatus("Cleared clipboard", "ok");
      });
    }

    // Background click / context menu / external OS drop on grid
    var grid = document.getElementById("lib-grid");
    grid.addEventListener("click", function (e) {
      if (e.target === grid) {
        self._setSelection([], "");
      }
      self._closeCtxMenu();
    });

    grid.addEventListener("contextmenu", function (e) {
      if (e.target !== grid && !e.target.classList.contains("lib-empty") && !e.target.classList.contains("lib-list-head")) {
        return;
      }
      e.preventDefault();
      self._openContextMenu(e.clientX, e.clientY, null);
    });

    grid.addEventListener("dragover", function (e) {
      if (!self.currentDir) return;
      if (self._hasExternalFiles(e) && !self._dragPaths.length) {
        e.preventDefault();
        e.dataTransfer.dropEffect = e.shiftKey ? "move" : "copy";
        grid.classList.add("is-ext-drop");
      }
    });
    grid.addEventListener("dragleave", function (e) {
      if (e.target === grid || !grid.contains(e.relatedTarget)) {
        grid.classList.remove("is-ext-drop");
      }
    });
    grid.addEventListener("drop", function (e) {
      grid.classList.remove("is-ext-drop");
      if (!self.currentDir) return;
      if (e.target.closest && (e.target.closest(".lib-card.is-dir") || e.target.closest(".lib-row.is-dir"))) return;
      var extPaths = self._extractExternalPaths(e);
      if (extPaths.length && !self._dragPaths.length) {
        e.preventDefault();
        e.stopPropagation();
        self.moveOrCopyPaths(extPaths, self.currentDir, !e.shiftKey);
      }
    });

    // Global dismiss for context menu & modal close button
    document.addEventListener("mousedown", function (e) {
      if (self._ctxOpen) {
        var menu = document.getElementById("lib-ctx-menu");
        if (menu && !menu.contains(e.target)) self._closeCtxMenu();
      }
    });

    var closeModalBtn = document.getElementById("btn-lib-modal-close");
    if (closeModalBtn) closeModalBtn.addEventListener("click", function () { self._closeModal(); });
    var libModal = document.getElementById("lib-modal");
    if (libModal) {
      libModal.addEventListener("click", function (e) {
        if (e.target === libModal) self._closeModal();
      });
    }

    // Windows Explorer keyboard shortcuts scoped cleanly to Asset Library
    window.addEventListener("keydown", function (e) {
      if (!self._isLibraryVisible()) return;
      var modal = document.getElementById("lib-modal");
      if (modal && modal.classList.contains("open")) {
        if (e.key === "Escape") { e.preventDefault(); self._closeModal(); }
        return;
      }
      var tag = document.activeElement ? document.activeElement.tagName : "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (self._renamingPath) return;

      var ctrl = e.ctrlKey || e.metaKey;
      if (e.key === "F2") {
        var s = self._getSelectedItems();
        if (s.length === 1) { e.preventDefault(); self.startInlineRename(s[0]); }
      } else if (e.key === "F5") {
        e.preventDefault();
        self.refreshCurrent(true);
      } else if (e.key === "Delete") {
        if (self._getSelectedItems().length) {
          e.preventDefault();
          self.confirmDeleteSelected(e.shiftKey);
        }
      } else if (ctrl && e.shiftKey && (e.key === "N" || e.key === "n")) {
        e.preventDefault();
        self.promptNewFolder(self.currentDir);
      } else if (ctrl && (e.key === "c" || e.key === "C")) {
        if (self._getSelectedItems().length) { e.preventDefault(); self.copySelected(); }
      } else if (ctrl && (e.key === "x" || e.key === "X")) {
        if (self._getSelectedItems().length) { e.preventDefault(); self.cutSelected(); }
      } else if (ctrl && (e.key === "v" || e.key === "V")) {
        if (self._clipboard.paths.length && self.currentDir) { e.preventDefault(); self.pasteTo(self.currentDir); }
      } else if (ctrl && (e.key === "d" || e.key === "D")) {
        if (self._getSelectedItems().length) { e.preventDefault(); self.duplicateSelected(); }
      } else if (ctrl && (e.key === "a" || e.key === "A")) {
        e.preventDefault();
        self._setSelection(self._currentItems.map(function (it) { return it.path; }), self._currentItems[0] ? self._currentItems[0].path : "");
      } else if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        self.goBack();
      } else if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        self.goForward();
      } else if (e.key === "Backspace") {
        e.preventDefault();
        self.goUp();
      } else if (e.altKey && e.key === "Enter") {
        e.preventDefault();
        var sp = self._getSelectedItems();
        if (sp.length === 1) self.openPropertiesModal(sp[0]);
        else if (self.currentDir) self.openPropertiesModal(self._makeCurrentDirItem());
      } else if (e.key === "Enter") {
        var selEnter = self._getSelectedItems();
        if (selEnter.length === 1 && selEnter[0].isDir) {
          e.preventDefault();
          self.navigateTo(selEnter[0].path);
        } else if (selEnter.length > 0) {
          e.preventDefault();
          self.importSelection(selEnter);
        }
      } else if (e.key === "Escape") {
        if (self._ctxOpen) {
          self._closeCtxMenu();
        } else if (Object.keys(self._selectedPaths).length > 0) {
          self._setSelection([], "");
        } else if (self._clipboard.mode === "cut") {
          self._clipboard = { mode: "", paths: [] };
          self._syncCutDOM();
          self._syncCommandBar();
          self._updateFooter();
        }
      }
    });
  };

  AetherLibrary.prototype.refreshCurrent = function (showMsg) {
    if (!this.currentDir) return;
    delete this._dirCache[this.currentDir];
    this.renderGrid();
    if (showMsg) this.setStatus("Refreshed folder", "ok");
  };

  AetherLibrary.prototype.renderFolders = function () {
    var self = this;
    var wrap = document.getElementById("folder-chips");
    wrap.innerHTML = "";
    if (!this.folders.length) {
      wrap.innerHTML = '<span style="font-size:10px;color:var(--text-muted);padding:4px 2px;">Pin a local folder →</span>';
      return;
    }
    this.folders.forEach(function (f, idx) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "folder-chip" + (pathsEqual(f.path, self.activeRoot) ? " active" : "");
      var span = document.createElement("span");
      span.textContent = f.name;
      chip.appendChild(span);
      chip.title = f.path + " (Drop files here to move · Right-click to unpin)";
      chip.addEventListener("click", function () {
        delete self._dirCache[f.path];
        self.activeRoot = f.path;
        self.navigateTo(f.path);
        self.renderFolders();
      });
      chip.addEventListener("contextmenu", function (e) {
        e.preventDefault();
        self.folders.splice(idx, 1);
        self._saveFolders();
        self.activeRoot = self.folders.length ? self.folders[0].path : "";
        self._navBack = [];
        self._navFwd = [];
        self.currentDir = self.activeRoot;
        self._selectedPaths = {};
        self.renderFolders();
        self.renderGrid();
        self.setStatus("Unpinned folder", "ok");
      });
      self._bindDropTarget(chip, function () { return f.path; });
      wrap.appendChild(chip);
    });
  };

  /* ---------------- EXPLORER FILESYSTEM OPERATIONS ---------------- */

  AetherLibrary.prototype._makeCurrentDirItem = function () {
    var st = null;
    try { if (nodeFs && this.currentDir) st = nodeFs.statSync(this.currentDir); } catch (e) {}
    return {
      isDir: true,
      name: nodePath ? (nodePath.basename(this.currentDir) || this.currentDir) : this.currentDir,
      path: this.currentDir,
      type: "folder",
      ext: "DIR",
      typeDesc: "File Folder",
      size: 0,
      mtimeMs: st ? st.mtimeMs : 0,
      birthtimeMs: st ? st.birthtimeMs : 0
    };
  };

  AetherLibrary.prototype.promptNewFolder = function (parentDir) {
    var self = this;
    if (!parentDir || !nodeFs || !nodePath) {
      this.setStatus("Pin or open a folder first.", "warn");
      return;
    }
    var suggested = uniqueNewFolderName(parentDir, "New Folder");
    var body = document.createElement("div");
    body.className = "lib-modal-body";
    var lbl = document.createElement("div");
    lbl.textContent = "Create inside: " + (nodePath.basename(parentDir) || parentDir);
    var input = document.createElement("input");
    input.type = "text";
    input.className = "field-input";
    input.value = suggested;
    input.maxLength = 120;
    var errEl = document.createElement("div");
    errEl.style.cssText = "color:var(--err);font-size:10px;display:none;";
    body.appendChild(lbl);
    body.appendChild(input);
    body.appendChild(errEl);

    function submit() {
      var v = validateWinName(input.value);
      if (!v.ok) {
        errEl.textContent = v.error;
        errEl.style.display = "block";
        input.focus();
        return;
      }
      var target = nodePath.join(parentDir, v.name);
      if (nodeFs.existsSync(target)) {
        errEl.textContent = "A file or folder with that name already exists.";
        errEl.style.display = "block";
        input.focus();
        return;
      }
      try {
        nodeFs.mkdirSync(target);
        self._invalidateDirs([parentDir]);
        self._closeModal();
        self._setSelection([target], target);
        self.renderGrid();
        self.setStatus("Created folder: " + v.name, "ok");
      } catch (e) {
        errEl.textContent = "Failed: " + (e.message || e);
        errEl.style.display = "block";
      }
    }

    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); submit(); }
    });

    this._openModal("NEW FOLDER", body, [
      { label: "Cancel", cls: "btn-dark flex-1", onClick: function () { self._closeModal(); } },
      { label: "Create", cls: "btn-accent flex-1", onClick: submit }
    ]);
    setTimeout(function () { input.focus(); input.select(); }, 20);
  };

  AetherLibrary.prototype.startInlineRename = function (item) {
    var self = this;
    if (!item || !nodeFs || !nodePath) return;
    var hostEl = this._domByPath[item.path];
    if (!hostEl) return;

    var labelEl = hostEl.querySelector(".lib-dir-name, .lib-meta-name, .lib-row-name");
    if (!labelEl) return;

    this._closeCtxMenu();
    this._stopAllPreviews();
    this._renamingPath = item.path;

    var origName = item.name;
    var input = document.createElement("input");
    input.type = "text";
    input.className = "lib-rename-in";
    input.value = origName;
    input.draggable = false;

    var finished = false;
    function finish(commit) {
      if (finished) return;
      finished = true;
      self._renamingPath = "";
      if (!commit) {
        labelEl.textContent = origName;
        return;
      }
      var res = validateWinName(input.value);
      if (!res.ok) {
        labelEl.textContent = origName;
        self.setStatus(res.error, "warn");
        return;
      }
      if (res.name === origName) {
        labelEl.textContent = origName;
        return;
      }
      var dir = nodePath.dirname(item.path);
      var newPath = nodePath.join(dir, res.name);
      if (nodeFs.existsSync(newPath) && !pathsEqual(item.path, newPath)) {
        labelEl.textContent = origName;
        self.setStatus('"' + res.name + '" already exists.', "warn");
        return;
      }
      nodeFs.rename(item.path, newPath, function (err) {
        if (err) {
          labelEl.textContent = origName;
          self.setStatus("Rename failed: " + (err.code || err.message), "err");
          return;
        }
        // Keep pinned folder reference synchronized if user renamed an entry matching a child/root
        var foldersChanged = false;
        self.folders.forEach(function (f) {
          if (pathsEqual(f.path, item.path)) {
            f.path = newPath;
            f.name = res.name;
            foldersChanged = true;
          }
        });
        if (foldersChanged) {
          self._saveFolders();
          self.renderFolders();
        }
        self._invalidateDirs([dir]);
        self._selectedPaths = {};
        self._selectedPaths[newPath] = 1;
        self._lastAnchorPath = newPath;
        self.renderGrid();
        self.setStatus("Renamed to " + res.name, "ok");
      });
    }

    input.addEventListener("click", function (e) { e.stopPropagation(); });
    input.addEventListener("dblclick", function (e) { e.stopPropagation(); });
    input.addEventListener("mousedown", function (e) { e.stopPropagation(); });
    input.addEventListener("keydown", function (e) {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", function () { finish(true); });

    labelEl.textContent = "";
    labelEl.appendChild(input);
    input.focus();
    if (!item.isDir) {
      var dotIdx = origName.lastIndexOf(".");
      if (dotIdx > 0) input.setSelectionRange(0, dotIdx);
      else input.select();
    } else {
      input.select();
    }
  };

  AetherLibrary.prototype.cutSelected = function () {
    var sel = this._getSelectedItems();
    if (!sel.length) return;
    this._clipboard = { mode: "cut", paths: sel.map(function (i) { return i.path; }) };
    this._syncCutDOM();
    this._syncCommandBar();
    this._updateFooter();
    this.setStatus("Cut " + sel.length + " item(s)", "ok");
  };

  AetherLibrary.prototype.copySelected = function () {
    var sel = this._getSelectedItems();
    if (!sel.length) return;
    this._clipboard = { mode: "copy", paths: sel.map(function (i) { return i.path; }) };
    this._syncCutDOM();
    this._syncCommandBar();
    this._updateFooter();
    this.setStatus("Copied " + sel.length + " item(s)", "ok");
  };

  AetherLibrary.prototype.pasteTo = function (destDir) {
    if (!destDir || !this._clipboard.paths.length) return;
    var isCopy = this._clipboard.mode !== "cut";
    var paths = this._clipboard.paths.slice();
    this.moveOrCopyPaths(paths, destDir, isCopy);
    if (!isCopy) {
      this._clipboard = { mode: "", paths: [] };
      this._syncCutDOM();
    }
    this._syncCommandBar();
    this._updateFooter();
  };

  AetherLibrary.prototype.duplicateSelected = function () {
    var sel = this._getSelectedItems();
    if (!sel.length || !this.currentDir) return;
    this.moveOrCopyPaths(sel.map(function (i) { return i.path; }), this.currentDir, true);
  };

  AetherLibrary.prototype.moveOrCopyPaths = function (srcPaths, destDir, isCopy, conflictMode) {
    var self = this;
    if (!nodeFs || !nodePath || !srcPaths || !srcPaths.length || !destDir) return;
    if (!nodeFs.existsSync(destDir)) {
      this.setStatus("Target folder does not exist.", "err");
      return;
    }

    var jobs = [];
    var conflicts = [];
    var invalidSelf = 0;
    var sameDirNoop = 0;

    for (var i = 0; i < srcPaths.length; i++) {
      var src = srcPaths[i];
      if (!src || !nodeFs.existsSync(src)) continue;
      var st = null;
      try { st = nodeFs.lstatSync(src); } catch (eS) { continue; }
      var isDir = st.isDirectory();
      var base = nodePath.basename(src);
      var srcParent = nodePath.dirname(src);

      if (isDir && isSameOrDescendant(destDir, src)) {
        invalidSelf++;
        continue;
      }
      if (!isCopy && pathsEqual(srcParent, destDir)) {
        sameDirNoop++;
        continue;
      }

      var targetName = base;
      var dest = nodePath.join(destDir, targetName);
      if (isCopy) {
        if (nodeFs.existsSync(dest)) {
          targetName = uniqueTargetName(destDir, base, isDir);
          dest = nodePath.join(destDir, targetName);
        }
      } else if (nodeFs.existsSync(dest)) {
        if (conflictMode === "rename") {
          targetName = uniqueTargetName(destDir, base, isDir);
          dest = nodePath.join(destDir, targetName);
        } else if (conflictMode === "skip") {
          continue;
        } else if (conflictMode !== "replace") {
          conflicts.push({ src: src, dest: dest, name: base, isDir: isDir });
        }
      }
      jobs.push({ src: src, dest: dest, parent: srcParent, isDir: isDir });
    }

    if (invalidSelf > 0) {
      this.setStatus("Cannot " + (isCopy ? "copy" : "move") + " a folder into itself or a subfolder.", "warn");
      if (!jobs.length) return;
    }
    if (!jobs.length) {
      if (sameDirNoop > 0) this.setStatus("Items are already in this folder.", "ok");
      return;
    }

    if (!isCopy && conflicts.length > 0 && !conflictMode) {
      var body = document.createElement("div");
      body.className = "lib-modal-body";
      var msg = document.createElement("div");
      msg.textContent = conflicts.length + (conflicts.length === 1 ? ' item already exists ("' + conflicts[0].name + '")' : " items already exist") + " in the destination folder.";
      body.appendChild(msg);
      this._openModal("FILE CONFLICT", body, [
        { label: "Cancel", cls: "btn-dark", onClick: function () { self._closeModal(); } },
        { label: "Keep Both", cls: "btn-dark flex-1", onClick: function () { self._closeModal(); self.moveOrCopyPaths(srcPaths, destDir, false, "rename"); } },
        { label: "Replace", cls: "btn-accent flex-1", onClick: function () { self._closeModal(); self.moveOrCopyPaths(srcPaths, destDir, false, "replace"); } }
      ]);
      return;
    }

    var touchedDirs = [destDir];
    var doneCount = 0;
    var errCount = 0;
    var movedDestPaths = [];
    var idx = 0;

    function runNext() {
      if (idx >= jobs.length) {
        self._invalidateDirs(touchedDirs);
        if (!isCopy && self._activeVideoItem) {
          for (var m = 0; m < jobs.length; m++) {
            if (pathsEqual(self._activeVideoItem.path, jobs[m].src)) {
              self._detachHoverVideo(true);
              break;
            }
          }
        }
        if (movedDestPaths.length && pathsEqual(destDir, self.currentDir)) {
          self._selectedPaths = {};
          movedDestPaths.forEach(function (dp) { self._selectedPaths[dp] = 1; });
          self._lastAnchorPath = movedDestPaths[0];
        } else if (!isCopy && !pathsEqual(destDir, self.currentDir)) {
          self._selectedPaths = {};
        }
        self.renderGrid();
        var verb = isCopy ? "Copied " : "Moved ";
        var msgTxt = verb + doneCount + (doneCount === 1 ? " item" : " items") + " to " + (nodePath.basename(destDir) || destDir);
        if (errCount > 0) msgTxt += " (" + errCount + " failed)";
        self.setStatus(msgTxt, errCount > 0 ? "warn" : "ok");
        return;
      }

      var job = jobs[idx++];
      if (touchedDirs.indexOf(job.parent) === -1) touchedDirs.push(job.parent);

      var finishOne = function (err) {
        if (err) {
          errCount++;
        } else {
          doneCount++;
          movedDestPaths.push(job.dest);
        }
        runNext();
      };

      if (isCopy) {
        copyEntryRecursive(job.src, job.dest, finishOne);
      } else if (conflictMode === "replace" && nodeFs.existsSync(job.dest)) {
        removeEntryRecursive(job.dest, function (rErr) {
          if (rErr) { finishOne(rErr); return; }
          moveEntryCompat(job.src, job.dest, finishOne);
        });
      } else {
        moveEntryCompat(job.src, job.dest, finishOne);
      }
    }

    runNext();
  };

  AetherLibrary.prototype.confirmDeleteSelected = function (forcePermanent) {
    var self = this;
    var sel = this._getSelectedItems();
    if (!sel.length || !nodeFs) return;

    var namesPreview = sel.slice(0, 4).map(function (it) { return it.name; }).join(", ") +
      (sel.length > 4 ? (" and " + (sel.length - 4) + " more") : "");

    var body = document.createElement("div");
    body.className = "lib-modal-body";
    var msg = document.createElement("div");
    msg.textContent = (forcePermanent ? "Permanently delete " : "Delete ") + sel.length + (sel.length === 1 ? " item: " : " items: ") + namesPreview + "?";
    body.appendChild(msg);

    function execDelete(permanent) {
      self._closeModal();
      self._stopAllPreviews();
      var paths = sel.map(function (it) { return it.path; });
      var parent = self.currentDir;

      function afterDone(deletedOk, failErr) {
        self._invalidateDirs([parent]);
        self._selectedPaths = {};
        self.renderGrid();
        if (failErr) {
          self.setStatus("Delete failed: " + (failErr.message || failErr), "err");
        } else {
          self.setStatus((permanent ? "Deleted permanently: " : "Sent to Recycle Bin: ") + deletedOk + " item(s)", "ok");
        }
      }

      if (!permanent && IS_WINDOWS) {
        self.setStatus("Sending to Recycle Bin...", "ok");
        sendToRecycleBin(paths, function (recErr) {
          if (!recErr) {
            afterDone(paths.length, null);
          } else {
            self.setStatus("Recycle Bin unavailable: " + recErr.message, "warn");
          }
        });
        return;
      }

      var i = 0;
      var okCount = 0;
      var lastErr = null;
      function rmNext() {
        if (i >= paths.length) {
          afterDone(okCount, okCount === 0 ? lastErr : null);
          return;
        }
        removeEntryRecursive(paths[i++], function (err) {
          if (err) lastErr = err;
          else okCount++;
          rmNext();
        });
      }
      rmNext();
    }

    var btns = [{ label: "Cancel", cls: "btn-dark", onClick: function () { self._closeModal(); } }];
    if (IS_WINDOWS && !forcePermanent) {
      btns.push({ label: "Delete Permanently", cls: "btn-dark", onClick: function () { execDelete(true); } });
      btns.push({ label: "Recycle Bin", cls: "btn-accent flex-1", onClick: function () { execDelete(false); } });
    } else {
      btns.push({ label: "Delete Permanently", cls: "btn-accent flex-1", onClick: function () { execDelete(true); } });
    }

    this._openModal(forcePermanent ? "PERMANENT DELETE" : "DELETE ITEMS", body, btns);
  };

  AetherLibrary.prototype.openMoveModal = function (srcPaths, isCopy) {
    var self = this;
    if (!nodeFs || !nodePath || !srcPaths || !srcPaths.length) return;

    var browseDir = this.currentDir || (this.folders[0] ? this.folders[0].path : "");
    if (!browseDir) {
      this.setStatus("No destination folder available.", "warn");
      return;
    }

    var body = document.createElement("div");
    body.className = "lib-modal-body";
    var summary = document.createElement("div");
    summary.textContent = (isCopy ? "Copy " : "Move ") + srcPaths.length + (srcPaths.length === 1 ? " item" : " items") + " into:";
    var pathBar = document.createElement("div");
    pathBar.style.cssText = "font-family:var(--font-mono);font-size:10px;color:var(--ivory);padding:4px 7px;border-radius:6px;background:var(--well);border:1px solid var(--border);word-break:break-all;";
    var treeList = document.createElement("div");
    treeList.className = "lib-tree-list";

    var inlineNewRow = document.createElement("div");
    inlineNewRow.style.cssText = "display:flex;gap:5px;";
    var newIn = document.createElement("input");
    newIn.type = "text";
    newIn.className = "field-input";
    newIn.placeholder = "Create subfolder here...";
    var mkBtn = document.createElement("button");
    mkBtn.type = "button";
    mkBtn.className = "btn-dark";
    mkBtn.textContent = "+ New";
    inlineNewRow.appendChild(newIn);
    inlineNewRow.appendChild(mkBtn);

    body.appendChild(summary);
    body.appendChild(pathBar);
    body.appendChild(treeList);
    body.appendChild(inlineNewRow);

    function renderTree() {
      pathBar.textContent = browseDir;
      treeList.innerHTML = "";

      // Up parent option
      var parent = nodePath.dirname(browseDir);
      if (parent && !pathsEqual(parent, browseDir)) {
        var upRow = document.createElement("button");
        upRow.type = "button";
        upRow.className = "lib-tree-row";
        upRow.innerHTML = '<span>↑ .. (' + (nodePath.basename(parent) || parent) + ')</span><span class="lib-dir-tag">UP</span>';
        upRow.addEventListener("click", function () { browseDir = parent; renderTree(); });
        treeList.appendChild(upRow);
      }

      // Quick jump to pinned roots
      self.folders.forEach(function (f) {
        if (pathsEqual(f.path, browseDir)) return;
        var rRow = document.createElement("button");
        rRow.type = "button";
        rRow.className = "lib-tree-row";
        rRow.innerHTML = '<span>★ ' + f.name + '</span><span class="lib-dir-tag">ROOT</span>';
        rRow.addEventListener("click", function () { browseDir = f.path; renderTree(); });
        treeList.appendChild(rRow);
      });

      // Subfolders inside browseDir
      try {
        var entries = nodeFs.readdirSync(browseDir);
        entries.sort(function (a, b) { return a.localeCompare(b); });
        entries.forEach(function (name) {
          if (name[0] === "." && !self.showHidden) return;
          var full = nodePath.join(browseDir, name);
          try {
            if (!nodeFs.statSync(full).isDirectory()) return;
          } catch (eSt) { return; }
          var sRow = document.createElement("button");
          sRow.type = "button";
          sRow.className = "lib-tree-row";
          var left = document.createElement("span");
          left.textContent = "📁 " + name;
          var right = document.createElement("span");
          right.className = "lib-dir-tag";
          right.textContent = "OPEN";
          sRow.appendChild(left);
          sRow.appendChild(right);
          sRow.addEventListener("click", function () { browseDir = full; renderTree(); });
          treeList.appendChild(sRow);
        });
      } catch (eRd) {}
    }

    mkBtn.addEventListener("click", function () {
      var v = validateWinName(newIn.value || uniqueNewFolderName(browseDir, "New Folder"));
      if (!v.ok) { self.setStatus(v.error, "warn"); return; }
      var created = nodePath.join(browseDir, v.name);
      try {
        ensureDirSync(created);
        self._invalidateDirs([browseDir]);
        newIn.value = "";
        browseDir = created;
        renderTree();
      } catch (eMk) {
        self.setStatus("Could not create folder: " + eMk.message, "err");
      }
    });

    renderTree();

    this._openModal(isCopy ? "COPY TO FOLDER" : "MOVE TO FOLDER", body, [
      { label: "Cancel", cls: "btn-dark flex-1", onClick: function () { self._closeModal(); } },
      {
        label: isCopy ? "Copy Here" : "Move Here",
        cls: "btn-accent flex-1",
        onClick: function () {
          var dest = browseDir;
          self._closeModal();
          self.moveOrCopyPaths(srcPaths, dest, isCopy);
        }
      }
    ]);
  };

  AetherLibrary.prototype.openPropertiesModal = function (item) {
    var self = this;
    if (!item) return;
    var st = null;
    try { if (nodeFs) st = nodeFs.statSync(item.path); } catch (e) {}

    var body = document.createElement("div");
    body.className = "lib-modal-body";
    var grid = document.createElement("div");
    grid.className = "lib-props-grid";

    function addRow(k, v) {
      var ke = document.createElement("div");
      ke.className = "lib-props-k";
      ke.textContent = k;
      var ve = document.createElement("div");
      ve.className = "lib-props-v";
      ve.textContent = v;
      grid.appendChild(ke);
      grid.appendChild(ve);
      return ve;
    }

    addRow("NAME", item.name);
    addRow("TYPE", item.typeDesc || describeFileType(item.ext ? ("." + item.ext.toLowerCase()) : "", item.isDir));
    addRow("CATEGORY", item.isDir ? "Folder" : item.type.toUpperCase() + (item.ext ? (" (." + item.ext.toLowerCase() + ")") : ""));
    var sizeValEl = addRow("SIZE", item.isDir ? "Calculating..." : (formatSize(st ? st.size : item.size) + " (" + (st ? st.size : item.size || 0) + " bytes)"));
    var containsEl = item.isDir ? addRow("CONTAINS", "Scanning...") : null;
    addRow("MODIFIED", formatDateFull(st ? st.mtimeMs : item.mtimeMs));
    addRow("CREATED", formatDateFull(st ? st.birthtimeMs : item.birthtimeMs));
    addRow("LOCATION", nodePath ? nodePath.dirname(item.path) : "");

    body.appendChild(grid);

    if (item.isDir && nodeFs && nodePath) {
      setTimeout(function () {
        var totalSize = 0;
        var fileCount = 0;
        var dirCount = 0;
        var queue = [item.path];
        var guard = 0;
        while (queue.length && guard < 2500) {
          var d = queue.pop();
          guard++;
          try {
            var entries = nodeFs.readdirSync(d);
            for (var i = 0; i < entries.length; i++) {
              var full = nodePath.join(d, entries[i]);
              try {
                var fst = nodeFs.lstatSync(full);
                if (fst.isDirectory()) { dirCount++; queue.push(full); }
                else { fileCount++; totalSize += fst.size; }
              } catch (eSub) {}
            }
          } catch (eRd) {}
        }
        if (sizeValEl.isConnected !== false) {
          sizeValEl.textContent = formatSize(totalSize) + (guard >= 2500 ? "+" : "") + " (" + totalSize + " bytes)";
          if (containsEl) containsEl.textContent = fileCount + " files, " + dirCount + " folders";
        }
      }, 15);
    }

    this._openModal("PROPERTIES", body, [
      {
        label: "Copy Path",
        cls: "btn-dark",
        onClick: function () {
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(item.path);
          } catch (eCp) {}
          self.setStatus("Copied path to clipboard", "ok");
        }
      },
      {
        label: "Explorer",
        cls: "btn-dark",
        onClick: function () { self.revealInExplorer(item.path); }
      },
      { label: "Close", cls: "btn-accent flex-1", onClick: function () { self._closeModal(); } }
    ]);
  };

  AetherLibrary.prototype.revealInExplorer = function (targetPath) {
    if (!targetPath || !nodeCp || !nodeFs) return;
    try {
      var st = nodeFs.statSync(targetPath);
      if (IS_WINDOWS) {
        if (st.isDirectory()) {
          nodeCp.spawn("explorer.exe", [targetPath], { detached: true, windowsHide: true }).unref();
        } else {
          nodeCp.spawn("explorer.exe", ["/select," + targetPath], { detached: true, windowsHide: true }).unref();
        }
      } else {
        nodeCp.spawn("open", [st.isDirectory() ? targetPath : "-R", targetPath], { detached: true }).unref();
      }
      this.setStatus("Opened in Explorer", "ok");
    } catch (e) {
      this.setStatus("Could not open Explorer: " + e.message, "warn");
    }
  };

  AetherLibrary.prototype.openWithOS = function (item) {
    if (!item || !nodeCp) return;
    if (IS_WINDOWS) {
      var child = nodeCp.spawn("cmd.exe", ["/c", "start", "", item.path], { detached: true, windowsHide: true });
      child.unref();
      this.setStatus("Opened " + item.name, "ok");
    } else {
      nodeCp.spawn("open", [item.path], { detached: true }).unref();
    }
  };

  AetherLibrary.prototype._openModal = function (title, bodyEl, buttons) {
    var modal = document.getElementById("lib-modal");
    var titleEl = document.getElementById("lib-modal-title");
    var bodyHost = document.getElementById("lib-modal-body");
    var actionsHost = document.getElementById("lib-modal-actions");
    if (!modal || !bodyHost || !actionsHost) return;

    this._closeCtxMenu();
    if (titleEl) titleEl.textContent = title || "EXPLORER";
    bodyHost.innerHTML = "";
    bodyHost.appendChild(bodyEl);
    actionsHost.innerHTML = "";

    (buttons || []).forEach(function (cfg) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = cfg.cls || "btn-dark";
      b.textContent = cfg.label || "OK";
      b.addEventListener("click", cfg.onClick);
      actionsHost.appendChild(b);
    });

    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
  };

  AetherLibrary.prototype._closeModal = function () {
    var modal = document.getElementById("lib-modal");
    if (!modal) return;
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
  };

  AetherLibrary.prototype.previewInAssets = function (item) {
    var items = Array.isArray(item) ? item : [item];
    items = items.filter(function (i) {
      return i && !i.isDir && (i.type === "video" || i.type === "audio");
    });
    if (!items.length) return;
    this._stopAllPreviews();
    var api = window.AetherPreview;
    if (api && typeof api.loadLocalFile === "function") {
      items.forEach(function (media) {
        api.loadLocalFile(media.path, media.name, media.type === "audio");
      });
    } else {
      this.setStatus("Preview engine is still loading — try again.", "warn");
    }
  };

  /* ---------------- CONTEXT MENU ---------------- */

  AetherLibrary.prototype._openContextMenu = function (clientX, clientY, item) {
    var self = this;
    var menu = document.getElementById("lib-ctx-menu");
    if (!menu) return;
    menu.innerHTML = "";

    var sel = this._getSelectedItems();
    var hasClip = this._clipboard.paths && this._clipboard.paths.length > 0;
    var entries = [];

    if (!item) {
      entries.push({ label: "New Folder", key: "Ctrl+Shift+N", disabled: !this.currentDir, onClick: function () { self.promptNewFolder(self.currentDir); } });
      entries.push({ label: "Paste" + (hasClip ? (" (" + this._clipboard.paths.length + ")") : ""), key: "Ctrl+V", disabled: !hasClip || !this.currentDir, onClick: function () { self.pasteTo(self.currentDir); } });
      entries.push({ sep: true });
      entries.push({ label: this.viewMode === "grid" ? "View: Switch to Details List" : "View: Switch to Grid", onClick: function () {
        self.viewMode = self.viewMode === "grid" ? "list" : "grid";
        self._savePrefs();
        self._syncPreferenceUI();
        self.renderGrid();
      } });
      entries.push({ label: (this.showHidden ? "✓ " : "") + "Show Hidden Files", onClick: function () {
        self.showHidden = !self.showHidden;
        self._savePrefs();
        self._syncPreferenceUI();
        self.renderGrid();
      } });
      entries.push({ label: "Refresh", key: "F5", onClick: function () { self.refreshCurrent(true); } });
      entries.push({ sep: true });
      entries.push({ label: "Open in Windows Explorer", disabled: !this.currentDir, onClick: function () { self.revealInExplorer(self.currentDir); } });
      entries.push({ label: "Properties", key: "Alt+Enter", disabled: !this.currentDir, onClick: function () { self.openPropertiesModal(self._makeCurrentDirItem()); } });
    } else if (item.isDir && sel.length <= 1) {
      entries.push({ label: "Open Folder", key: "Enter", onClick: function () { self.navigateTo(item.path); } });
      entries.push({ label: "Paste Into Folder" + (hasClip ? (" (" + this._clipboard.paths.length + ")") : ""), disabled: !hasClip, onClick: function () { self.pasteTo(item.path); } });
      entries.push({ sep: true });
      entries.push({ label: "Rename", key: "F2", onClick: function () { self.startInlineRename(item); } });
      entries.push({ label: "Cut", key: "Ctrl+X", onClick: function () { self.cutSelected(); } });
      entries.push({ label: "Copy", key: "Ctrl+C", onClick: function () { self.copySelected(); } });
      entries.push({ label: "Move to Folder...", onClick: function () { self.openMoveModal([item.path], false); } });
      entries.push({ label: "Copy to Folder...", onClick: function () { self.openMoveModal([item.path], true); } });
      entries.push({ sep: true });
      entries.push({ label: "Delete", key: "Del", danger: true, onClick: function () { self.confirmDeleteSelected(false); } });
      entries.push({ sep: true });
      entries.push({ label: "Open in Windows Explorer", onClick: function () { self.revealInExplorer(item.path); } });
      entries.push({ label: "Properties", key: "Alt+Enter", onClick: function () { self.openPropertiesModal(item); } });
    } else {
      var multi = sel.length > 1;
      var targetPaths = multi ? sel.map(function (i) { return i.path; }) : [item.path];
      var mediaItems = sel.filter(function (i) { return !i.isDir && (i.type === "video" || i.type === "audio"); });
      var previewItem = (!item.isDir && (item.type === "video" || item.type === "audio"))
        ? item
        : (multi ? mediaItems[0] : null);
      if (previewItem) {
        entries.push({ label: "Preview", onClick: function () { self.previewInAssets(previewItem); } });
        if (mediaItems.length > 1) {
          var orderedMedia = mediaItems.slice();
          var clickedIdx = orderedMedia.indexOf(previewItem);
          if (clickedIdx > 0) orderedMedia = [previewItem].concat(orderedMedia.filter(function (i) { return i !== previewItem; }));
          entries.push({ label: "Preview All Selected (" + orderedMedia.length + ")", onClick: function () { self.previewInAssets(orderedMedia); } });
        }
        entries.push({ sep: true });
      }
      if (!multi && item.importable) {
        entries.push({ label: item.type === "fx" ? "Apply .ffx Preset" : ("Import to " + (this.importMode === "comp" ? "Comp" : "Project")), key: "DblClick", onClick: function () { self.importItem(item); } });
      } else if (multi) {
        entries.push({ label: "Import Selected Assets (" + sel.length + ")", key: "Enter", onClick: function () { self.importSelection(sel); } });
      }
      if (!multi) {
        entries.push({ label: "Open with Default App", onClick: function () { self.openWithOS(item); } });
      }
      entries.push({ sep: true });
      if (!multi) {
        entries.push({ label: "Rename", key: "F2", onClick: function () { self.startInlineRename(item); } });
      }
      entries.push({ label: "Cut", key: "Ctrl+X", onClick: function () { self.cutSelected(); } });
      entries.push({ label: "Copy", key: "Ctrl+C", onClick: function () { self.copySelected(); } });
      entries.push({ label: "Duplicate", key: "Ctrl+D", onClick: function () { self.duplicateSelected(); } });
      entries.push({ label: "Move to Folder...", onClick: function () { self.openMoveModal(targetPaths, false); } });
      entries.push({ label: "Copy to Folder...", onClick: function () { self.openMoveModal(targetPaths, true); } });
      entries.push({ sep: true });
      entries.push({ label: "Delete" + (multi ? (" (" + sel.length + ")") : ""), key: "Del", danger: true, onClick: function () { self.confirmDeleteSelected(false); } });
      entries.push({ sep: true });
      if (!multi) {
        entries.push({ label: "Reveal in Windows Explorer", onClick: function () { self.revealInExplorer(item.path); } });
        entries.push({ label: "Properties", key: "Alt+Enter", onClick: function () { self.openPropertiesModal(item); } });
      }
    }

    entries.forEach(function (ent) {
      if (ent.sep) {
        var s = document.createElement("div");
        s.className = "lib-ctx-sep";
        menu.appendChild(s);
        return;
      }
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lib-ctx-item" + (ent.danger ? " is-danger" : "");
      if (ent.disabled) btn.disabled = true;
      var sp = document.createElement("span");
      sp.textContent = ent.label;
      btn.appendChild(sp);
      if (ent.key) {
        var ke = document.createElement("span");
        ke.className = "lib-ctx-k";
        ke.textContent = ent.key;
        btn.appendChild(ke);
      }
      btn.addEventListener("click", function () {
        self._closeCtxMenu();
        if (ent.onClick) ent.onClick();
      });
      menu.appendChild(btn);
    });

    menu.classList.add("open");
    menu.setAttribute("aria-hidden", "false");
    this._ctxOpen = true;

    // Position and clamp inside viewport bounds so small CEP panels never clip the menu
    menu.style.left = "0px";
    menu.style.top = "0px";
    var mw = menu.offsetWidth || 180;
    var mh = menu.offsetHeight || 200;
    var vw = window.innerWidth || document.documentElement.clientWidth || 360;
    var vh = window.innerHeight || document.documentElement.clientHeight || 600;
    var left = Math.max(6, Math.min(clientX, vw - mw - 6));
    var top = Math.max(6, Math.min(clientY, vh - mh - 6));
    menu.style.left = left + "px";
    menu.style.top = top + "px";
  };

  AetherLibrary.prototype._closeCtxMenu = function () {
    var menu = document.getElementById("lib-ctx-menu");
    if (menu) {
      menu.classList.remove("open");
      menu.setAttribute("aria-hidden", "true");
    }
    this._ctxOpen = false;
  };

  /* ---------------- DRAG & DROP HELPERS ---------------- */

  AetherLibrary.prototype._hasExternalFiles = function (e) {
    if (!e || !e.dataTransfer) return false;
    var types = e.dataTransfer.types;
    if (!types) return false;
    for (var i = 0; i < types.length; i++) {
      if (types[i] === "Files") return true;
    }
    return false;
  };

  AetherLibrary.prototype._extractExternalPaths = function (e) {
    var out = [];
    if (!e || !e.dataTransfer || !e.dataTransfer.files) return out;
    var files = e.dataTransfer.files;
    for (var i = 0; i < files.length; i++) {
      if (files[i] && files[i].path) out.push(files[i].path);
    }
    return out;
  };

  AetherLibrary.prototype._bindDragSource = function (el, item) {
    var self = this;
    el.draggable = true;
    el.addEventListener("dragstart", function (e) {
      if (self._renamingPath) { e.preventDefault(); return; }
      self._clearHoverTimers();
      self._detachHoverVideo(false);

      var dragPaths;
      if (self._selectedPaths[item.path]) {
        dragPaths = Object.keys(self._selectedPaths);
      } else {
        self._setSelection([item.path], item.path);
        dragPaths = [item.path];
      }
      self._dragPaths = dragPaths;
      el.classList.add("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copyMove";
        try { e.dataTransfer.setData("text/plain", dragPaths.join("\n")); } catch (eDt) {}
      }
    });
    el.addEventListener("dragend", function () {
      self._dragPaths = [];
      el.classList.remove("is-dragging");
      document.querySelectorAll(".is-drop-target").forEach(function (d) {
        d.classList.remove("is-drop-target");
      });
    });
  };

  AetherLibrary.prototype._bindDropTarget = function (el, resolveDestFn) {
    var self = this;
    el.addEventListener("dragover", function (e) {
      var dest = resolveDestFn();
      if (!dest) return;
      var hasInternal = self._dragPaths.length > 0;
      var hasExternal = !hasInternal && self._hasExternalFiles(e);
      if (!hasInternal && !hasExternal) return;

      if (hasInternal) {
        for (var i = 0; i < self._dragPaths.length; i++) {
          if (isSameOrDescendant(dest, self._dragPaths[i]) || pathsEqual(dest, self._dragPaths[i])) {
            return;
          }
        }
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        var isCopy = hasExternal ? !e.shiftKey : e.ctrlKey;
        e.dataTransfer.dropEffect = isCopy ? "copy" : "move";
      }
      el.classList.add("is-drop-target");
    });
    el.addEventListener("dragleave", function (e) {
      if (!el.contains(e.relatedTarget)) el.classList.remove("is-drop-target");
    });
    el.addEventListener("drop", function (e) {
      el.classList.remove("is-drop-target");
      var dest = resolveDestFn();
      if (!dest) return;
      var hasInternal = self._dragPaths.length > 0;
      if (hasInternal) {
        e.preventDefault();
        e.stopPropagation();
        var paths = self._dragPaths.slice();
        self._dragPaths = [];
        self.moveOrCopyPaths(paths, dest, Boolean(e.ctrlKey));
        return;
      }
      var extPaths = self._extractExternalPaths(e);
      if (extPaths.length) {
        e.preventDefault();
        e.stopPropagation();
        self.moveOrCopyPaths(extPaths, dest, !e.shiftKey);
      }
    });
  };

  /* ---------------- VIDEO PREVIEW POOL & THUMBNAIL ENGINE ---------------- */

  AetherLibrary.prototype._clearHoverTimers = function () {
    if (this._hoverInTimer) { clearTimeout(this._hoverInTimer); this._hoverInTimer = 0; }
    if (this._hoverOutTimer) { clearTimeout(this._hoverOutTimer); this._hoverOutTimer = 0; }
    if (this._scrubResumeTimer) { clearTimeout(this._scrubResumeTimer); this._scrubResumeTimer = 0; }
    if (this._hoverUnloadTimer) { clearTimeout(this._hoverUnloadTimer); this._hoverUnloadTimer = 0; }
  };

  AetherLibrary.prototype._detachHoverVideo = function (unloadSrc) {
    var self = this;
    var vid = this._hoverVideo;
    this._videoSeq++;
    this._pendingSeek = null;
    if (this._hoverUnloadTimer) {
      clearTimeout(this._hoverUnloadTimer);
      this._hoverUnloadTimer = 0;
    }
    try { vid.pause(); } catch (e) {}
    vid.classList.remove("is-ready");
    if (this._activeVideoBar) {
      this._activeVideoBar.style.width = "0%";
      this._activeVideoBar = null;
    }
    if (this._activeVideoCard) {
      this._activeVideoCard.classList.remove("is-playing", "is-scrubbing");
      this._activeVideoCard = null;
    }
    this._activeVideoItem = null;
    this._activeVideoPinned = false;
    if (vid.parentNode) {
      try { vid.parentNode.removeChild(vid); } catch (eRm) {}
    }
    if (unloadSrc) {
      vid.removeAttribute("src");
      try { vid.load(); } catch (eLd) {}
    } else if (vid.getAttribute("src")) {
      // Release idle Chromium hardware video decoder slot after hover inactivity
      this._hoverUnloadTimer = setTimeout(function () {
        self._hoverUnloadTimer = 0;
        if (!self._activeVideoCard && !self._activeVideoPinned && vid.getAttribute("src")) {
          vid.removeAttribute("src");
          try { vid.load(); } catch (eLd2) {}
        }
      }, 2500);
    }
  };

  AetherLibrary.prototype._applySeekImmediate = function (targetTime) {
    var vid = this._hoverVideo;
    if (!vid.duration || !isFinite(vid.duration)) return;
    var clamped = Math.max(0, Math.min(vid.duration - 0.03, targetTime));
    this._lastSeekTs = Date.now();
    try { vid.currentTime = clamped; } catch (eS) {}
  };

  AetherLibrary.prototype._requestVideoSeek = function (targetTime) {
    var vid = this._hoverVideo;
    if (!vid.duration || !isFinite(vid.duration) || vid.readyState < 1) return;
    var now = Date.now();
    if (vid.seeking || (now - this._lastSeekTs < 42)) {
      this._pendingSeek = targetTime;
      return;
    }
    this._pendingSeek = null;
    this._applySeekImmediate(targetTime);
  };

  AetherLibrary.prototype._activateVideoPreview = function (card, thumb, item, bar, pinned) {
    var self = this;
    var vid = this._hoverVideo;
    if (this._activeVideoCard === card && this._activeVideoItem === item) {
      this._activeVideoPinned = Boolean(pinned);
      card.classList.toggle("is-playing", this._activeVideoPinned);
      vid.muted = !this._activeVideoPinned;
      if (vid.paused) vid.play().catch(function () {});
      return;
    }

    this._detachHoverVideo(false);
    var seq = ++this._videoSeq;
    this._activeVideoCard = card;
    this._activeVideoBar = bar;
    this._activeVideoItem = item;
    this._activeVideoPinned = Boolean(pinned);
    if (pinned) card.classList.add("is-playing");

    vid.muted = !pinned;
    vid.loop = true;

    var key = item._cacheKey || hashKey(item.path + "|" + item.mtimeMs + "|" + item.size);
    var directUrl = fileUrl(item.path);
    var resolvedUrl = this._proxyCache[key] || (this._badVideoCache[key] ? "" : directUrl);

    thumb.insertBefore(vid, bar);
    if (resolvedUrl) {
      vid.src = resolvedUrl;
      vid.play().catch(function () {});
    } else {
      this._ensureVideoProxy(item, thumb, function (proxyUrl) {
        if (seq !== self._videoSeq || !proxyUrl) return;
        vid.src = proxyUrl;
        vid.play().catch(function () {});
      });
    }
  };

  AetherLibrary.prototype._ensureVideoProxy = function (item, thumb, cb) {
    var self = this;
    var key = item._cacheKey || hashKey(item.path + "|" + item.mtimeMs + "|" + item.size);
    this._badVideoCache[key] = 1;
    if (this._proxyCache[key]) {
      cb(this._proxyCache[key]);
      return;
    }
    if (!this._ffmpegExe || !nodeCp || !this._thumbDir) {
      cb("");
      return;
    }
    ensureDirSync(this._thumbDir);
    var proxyPath = nodePath.join(this._thumbDir, "proxy_" + key + ".mp4");
    if (nodeFs.existsSync(proxyPath)) {
      var cachedUrl = fileUrl(proxyPath);
      this._proxyCache[key] = cachedUrl;
      cb(cachedUrl);
      return;
    }
    if (!this._proxyInFlight[key]) {
      this._proxyInFlight[key] = [];
      if (thumb) thumb.classList.add("is-loading-proxy");
      var partPath = proxyPath.replace(/\.mp4$/i, ".part.mp4");
      var args = [
        "-hide_banner", "-loglevel", "error", "-y",
        "-threads", String(this._proxyThreads || 2),
        "-i", item.path,
        "-t", "14",
        "-vf", "scale='min(480,iw)':-2:flags=fast_bilinear",
        "-c:v", "libx264", "-preset", "ultrafast", "-threads", String(this._proxyThreads || 2), "-crf", "26",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an",
        "-f", "mp4",
        partPath
      ];
      var child = nodeCp.spawn(this._ffmpegExe, args, { windowsHide: true });
      child.on("close", function (code) {
        if (thumb) thumb.classList.remove("is-loading-proxy");
        var outUrl = "";
        try {
          if (code === 0 && nodeFs.existsSync(partPath) && nodeFs.statSync(partPath).size > 512) {
            if (nodeFs.existsSync(proxyPath)) nodeFs.unlinkSync(proxyPath);
            nodeFs.renameSync(partPath, proxyPath);
            outUrl = fileUrl(proxyPath);
            self._proxyCache[key] = outUrl;
          } else if (nodeFs.existsSync(partPath)) {
            nodeFs.unlinkSync(partPath);
          }
        } catch (eR) {}
        var waiters = self._proxyInFlight[key] || [];
        delete self._proxyInFlight[key];
        for (var i = 0; i < waiters.length; i++) waiters[i](outUrl);
      });
      child.on("error", function () {
        if (thumb) thumb.classList.remove("is-loading-proxy");
        var waiters = self._proxyInFlight[key] || [];
        delete self._proxyInFlight[key];
        for (var i = 0; i < waiters.length; i++) waiters[i]("");
      });
    }
    this._proxyInFlight[key].push(cb);
  };

  AetherLibrary.prototype._cancelPendingThumbQueue = function () {
    this._thumbQueue = [];
    this._thumbQueuedSet = {};
  };

  AetherLibrary.prototype._pruneThumbCacheLazy = function () {
    if (this._prunedOnce || !nodeFs || !nodePath || !this._thumbDir) return;
    this._prunedOnce = true;
    var dir = this._thumbDir;
    setTimeout(function () {
      try {
        if (!nodeFs.existsSync(dir)) return;
        var names = nodeFs.readdirSync(dir);
        if (names.length <= THUMB_DISK_LIMIT) return;
        var list = [];
        for (var i = 0; i < names.length; i++) {
          var full = nodePath.join(dir, names[i]);
          try {
            var st = nodeFs.statSync(full);
            if (st.isFile()) list.push({ path: full, mt: st.mtimeMs });
          } catch (eS) {}
        }
        if (list.length <= THUMB_DISK_LIMIT) return;
        list.sort(function (a, b) { return a.mt - b.mt; });
        var removeCount = list.length - (THUMB_DISK_LIMIT - 80);
        for (var r = 0; r < removeCount; r++) {
          try { nodeFs.unlinkSync(list[r].path); } catch (eU) {}
        }
      } catch (ePr) {}
    }, 3500);
  };

  AetherLibrary.prototype._enqueueThumb = function (task) {
    var key = task.item.path;
    if (this._thumbQueuedSet[key]) return;
    this._thumbQueuedSet[key] = 1;
    this._thumbQueue.push(task);
    this._pumpThumbQueue();
  };

  AetherLibrary.prototype._pumpThumbQueue = function () {
    while (this._thumbActiveCount < THUMB_CONCURRENCY && this._thumbQueue.length > 0) {
      var task = this._thumbQueue.shift();
      this._processThumbTask(task);
    }
    if (this._thumbActiveCount === 0 && !this._prunedOnce && this._thumbDir) {
      this._pruneThumbCacheLazy();
    }
  };

  AetherLibrary.prototype._processThumbTask = function (task) {
    var self = this;
    var item = task.item;
    var gen = task.gen;
    if (gen !== this._renderGen) {
      delete this._thumbQueuedSet[item.path];
      return;
    }

    this._thumbActiveCount++;
    function finish(thumbUrl) {
      delete self._thumbQueuedSet[item.path];
      self._thumbActiveCount = Math.max(0, self._thumbActiveCount - 1);
      if (thumbUrl) {
        self._memThumbCache[item.path] = { url: thumbUrl, sig: (item.mtimeMs || 0) + "|" + (item.size || 0) };
        var idxExist = self._memThumbOrder.indexOf(item.path);
        if (idxExist !== -1) self._memThumbOrder.splice(idxExist, 1);
        self._memThumbOrder.push(item.path);
        while (self._memThumbOrder.length > self._memThumbCap) {
          var evictPath = self._memThumbOrder.shift();
          if (evictPath && evictPath !== item.path) delete self._memThumbCache[evictPath];
        }
        if (gen === self._renderGen && task.imgEl && task.imgEl.isConnected !== false) {
          task.imgEl.src = thumbUrl;
        }
      } else if (gen === self._renderGen && task.thumb && task.thumb.isConnected !== false && !task.thumb.querySelector(".lib-fallback-ico")) {
        var ico = document.createElement("span");
        ico.className = "dot-icon dot-icon-lg lib-fallback-ico";
        ico.innerHTML = self.dotIcon(item.type === "video" ? "film" : "image");
        task.thumb.insertBefore(ico, task.thumb.firstChild);
      }
      self._pumpThumbQueue();
    }

    function snapshotVideoWithBrowser(url, cb) {
      try {
        var sv = document.createElement("video");
        sv.muted = true;
        sv.playsInline = true;
        sv.preload = "auto";
        var done = false;
        var timer = setTimeout(function () {
          if (done) return;
          done = true;
          sv.removeAttribute("src");
          try { sv.load(); } catch (e) {}
          cb("");
        }, 2500);
        sv.addEventListener("loadeddata", function () {
          if (sv.duration && isFinite(sv.duration) && sv.duration > 0.25) {
            try { sv.currentTime = Math.min(0.15, sv.duration * 0.1); return; } catch (eS) {}
          }
          capture();
        }, { once: true });
        sv.addEventListener("seeked", capture, { once: true });
        sv.addEventListener("error", function () {
          if (done) return;
          done = true;
          clearTimeout(timer);
          cb("");
        }, { once: true });
        function capture() {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try {
            var vw = sv.videoWidth || 320;
            var vh = sv.videoHeight || 180;
            var tw = Math.min(320, vw);
            var th = Math.max(2, Math.round(tw * (vh / Math.max(1, vw))));
            var cv = document.createElement("canvas");
            cv.width = tw;
            cv.height = th;
            cv.getContext("2d").drawImage(sv, 0, 0, tw, th);
            var dataUrl = cv.toDataURL("image/jpeg", 0.82);
            sv.removeAttribute("src");
            try { sv.load(); } catch (eL) {}
            cb(dataUrl);
          } catch (eC) {
            cb("");
          }
        }
        sv.src = url;
      } catch (eV) {
        cb("");
      }
    }

    if (!nodeFs || !nodePath) {
      if (item.type === "image") finish(fileUrl(item.path));
      else if (item.type === "video") snapshotVideoWithBrowser(fileUrl(item.path), finish);
      else finish("");
      return;
    }

    nodeFs.stat(item.path, function (err, st) {
      if (err || !st || gen !== self._renderGen) {
        finish("");
        return;
      }

      var cKey = hashKey(item.path + "|" + st.mtimeMs + "|" + st.size);
      item._cacheKey = cKey;
      var extLow = nodePath.extname(item.name).toLowerCase();

      if (item.type === "image" && BROWSER_IMG_EXTS[extLow] && st.size <= 450 * 1024) {
        finish(fileUrl(item.path));
        return;
      }

      if (!self._ffmpegExe || !nodeCp || !self._thumbDir) {
        if (item.type === "image" && BROWSER_IMG_EXTS[extLow]) finish(fileUrl(item.path));
        else if (item.type === "video") snapshotVideoWithBrowser(fileUrl(item.path), finish);
        else finish("");
        return;
      }

      ensureDirSync(self._thumbDir);
      var outExt = (item.type === "image" && extLow === ".png") ? ".png" : ".jpg";
      var outThumb = nodePath.join(self._thumbDir, "th_" + cKey + outExt);
      if (nodeFs.existsSync(outThumb)) {
        finish(fileUrl(outThumb));
        return;
      }

      var runFfmpegThumb = function (seekSec, allowRetryZero) {
        var args = ["-hide_banner", "-loglevel", "error", "-y"];
        if (item.type === "video" && seekSec > 0) args.push("-ss", String(seekSec));
        args.push("-i", item.path, "-frames:v", "1", "-vf", "scale='min(320,iw)':-2");
        if (outExt === ".jpg") args.push("-q:v", "4");
        args.push(outThumb);

        var p = nodeCp.spawn(self._ffmpegExe, args, { windowsHide: true });
        p.on("close", function (code) {
          var ok = false;
          try { ok = (code === 0 && nodeFs.existsSync(outThumb) && nodeFs.statSync(outThumb).size > 64); } catch (eC) {}
          if (ok) {
            finish(fileUrl(outThumb));
          } else if (item.type === "video" && allowRetryZero) {
            runFfmpegThumb(0, false);
          } else if (item.type === "video") {
            snapshotVideoWithBrowser(fileUrl(item.path), finish);
          } else {
            finish(item.type === "image" && BROWSER_IMG_EXTS[extLow] ? fileUrl(item.path) : "");
          }
        });
        p.on("error", function () {
          if (item.type === "video") snapshotVideoWithBrowser(fileUrl(item.path), finish);
          else finish(item.type === "image" && BROWSER_IMG_EXTS[extLow] ? fileUrl(item.path) : "");
        });
      };

      runFfmpegThumb(item.type === "video" ? 0.12 : 0, true);
    });
  };

  /* ---------------- ASYNC CACHED DIRECTORY SCAN & SORTING ---------------- */

  AetherLibrary.prototype._scanDirectory = function (dirPath, cb) {
    var self = this;
    if (!nodeFs || !nodePath) {
      cb(new Error("Node.js missing"), []);
      return;
    }
    nodeFs.stat(dirPath, function (stErr, dirStat) {
      if (stErr || !dirStat) {
        cb(stErr || new Error("Folder missing"), []);
        return;
      }
      var cached = self._dirCache[dirPath];
      if (cached && cached.dirMtime === dirStat.mtimeMs) {
        cb(null, cached.entries);
        return;
      }

      function buildItem(name, full, isDir, st) {
        var hidden = name[0] === ".";
        if (isDir) {
          return {
            isDir: true, hidden: hidden, name: name, path: full,
            type: "folder", ext: "DIR", extLow: "", typeDesc: "File Folder",
            importable: false, size: 0,
            mtimeMs: st ? st.mtimeMs : 0, birthtimeMs: st ? st.birthtimeMs : 0
          };
        }
        var ext = nodePath.extname(name);
        var extLow = ext.toLowerCase();
        var type = classifyExt(extLow);
        return {
          isDir: false, hidden: hidden, name: name, path: full,
          type: type, ext: ext ? ext.slice(1).toUpperCase() : "FILE", extLow: extLow,
          typeDesc: describeFileType(extLow, false),
          importable: isAeImportable(type, extLow),
          size: st ? st.size : 0,
          mtimeMs: st ? st.mtimeMs : 0,
          birthtimeMs: st ? st.birthtimeMs : 0
        };
      }

      function finishScan(entries) {
        self._dirCache[dirPath] = { dirMtime: dirStat.mtimeMs, entries: entries };
        self._dirCacheOrder.push(dirPath);
        if (self._dirCacheOrder.length > 24) {
          var oldKey = self._dirCacheOrder.shift();
          if (oldKey && oldKey !== dirPath) delete self._dirCache[oldKey];
        }
        cb(null, entries);
      }

      nodeFs.readdir(dirPath, function (rdErr, names) {
        if (rdErr || !names) {
          cb(rdErr || new Error("Read failed"), []);
          return;
        }
        if (!names.length) { finishScan([]); return; }

        var entries = [];
        var idx = 0;
        var active = 0;
        var CONC = 32;

        function pump() {
          if (idx >= names.length && active === 0) {
            finishScan(entries);
            return;
          }
          while (active < CONC && idx < names.length) {
            (function (name) {
              active++;
              var full = nodePath.join(dirPath, name);
              nodeFs.stat(full, function (err, st) {
                active--;
                if (!err && st) {
                  entries.push(buildItem(name, full, st.isDirectory(), st));
                }
                pump();
              });
            })(names[idx++]);
          }
        }
        pump();
      });
    });
  };

  AetherLibrary.prototype._sortItems = function (list) {
    var by = this.sortBy || "name";
    var dir = this.sortDir === -1 ? -1 : 1;
    list.sort(function (a, b) {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      var cmp = 0;
      if (by === "size") cmp = (a.size || 0) - (b.size || 0);
      else if (by === "date") cmp = (a.mtimeMs || 0) - (b.mtimeMs || 0);
      else if (by === "type") cmp = (a.ext || "").localeCompare(b.ext || "");
      if (cmp === 0) cmp = a.name.localeCompare(b.name);
      return cmp * dir;
    });
  };

  AetherLibrary.prototype._renderBreadcrumb = function () {
    var self = this;
    var crumb = document.getElementById("lib-crumb");
    var trail = document.getElementById("lib-crumb-path");
    if (!crumb || !trail) return;

    if (!this.currentDir || !nodePath) {
      crumb.style.display = "none";
      return;
    }

    crumb.style.display = "flex";
    trail.innerHTML = "";

    var rootNorm = normPath(this.activeRoot);
    var curNorm = normPath(this.currentDir);
    var sep = IS_WINDOWS ? "\\" : "/";
    var segs = [];

    if (this.activeRoot && (curNorm === rootNorm || curNorm.indexOf(rootNorm + sep) === 0)) {
      segs.push({ label: nodePath.basename(this.activeRoot) || this.activeRoot, path: this.activeRoot });
      if (curNorm !== rootNorm) {
        var rel = this.currentDir.slice(this.activeRoot.length).replace(/^[\\/]+/, "");
        var parts = rel.split(/[\\/]+/).filter(Boolean);
        var acc = this.activeRoot;
        for (var i = 0; i < parts.length; i++) {
          acc = nodePath.join(acc, parts[i]);
          segs.push({ label: parts[i], path: acc });
        }
      }
    } else {
      var parsed = nodePath.parse ? nodePath.parse(this.currentDir) : null;
      var rootSeg = parsed && parsed.root ? parsed.root : (this.currentDir.split(/[\\/]+/)[0] || "/");
      var rest = this.currentDir.slice(rootSeg.length).split(/[\\/]+/).filter(Boolean);
      segs.push({ label: rootSeg.replace(/[\\/]$/, "") || "/", path: rootSeg });
      var runAcc = rootSeg;
      for (var j = 0; j < rest.length; j++) {
        runAcc = nodePath.join(runAcc, rest[j]);
        segs.push({ label: rest[j], path: runAcc });
      }
    }

    segs.forEach(function (seg, idx) {
      if (idx > 0) {
        var sepEl = document.createElement("span");
        sepEl.className = "lib-crumb-sep";
        sepEl.textContent = "›";
        trail.appendChild(sepEl);
      }
      var btn = document.createElement("button");
      btn.type = "button";
      var isLast = idx === segs.length - 1;
      btn.className = "lib-crumb-seg" + (isLast ? " is-current" : "");
      btn.textContent = seg.label;
      btn.title = seg.path;
      if (!isLast) {
        btn.addEventListener("click", function () { self.navigateTo(seg.path); });
        self._bindDropTarget(btn, function () { return seg.path; });
      }
      trail.appendChild(btn);
    });
    trail.scrollLeft = trail.scrollWidth;
  };

  /* ---------------- RENDER GRID & WINDOWS DETAILS LIST ---------------- */

  AetherLibrary.prototype.renderGrid = function () {
    var self = this;
    var grid = document.getElementById("lib-grid");
    if (!grid) return;

    this._renderedOnce = true;
    var gen = ++this._renderGen;
    this._clearHoverTimers();
    this._detachHoverVideo(false);
    this._cancelPendingThumbQueue();
    this._accentColor = readAccentColor();

    if (this._observer) {
      try { this._observer.disconnect(); } catch (eObs) {}
      this._observer = null;
    }
    if (this._rafId) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    this._waveEntries = [];
    this.playingEntry = null;
    this._domByPath = {};

    this._renderBreadcrumb();

    if (!this.currentDir) {
      grid.classList.remove("is-list");
      grid.innerHTML = '<div class="lib-empty">Click <b>+ Folder</b> to pin a local folder and browse clips, SFX, images &amp; files.</div>';
      this._currentItems = [];
      this._itemByPath = {};
      this._syncCommandBar();
      this._updateFooter();
      return;
    }

    if (!nodeFs || !nodePath) {
      grid.innerHTML = '<div class="lib-empty">Enable CEP Node.js (--enable-nodejs) to browse local folders.</div>';
      return;
    }

    var targetDir = this.currentDir;
    this._scanDirectory(targetDir, function (err, allEntries) {
      if (gen !== self._renderGen) return;
      grid.innerHTML = "";
      if (err) {
        self._currentItems = [];
        self._itemByPath = {};
        self._syncCommandBar();
        self._updateFooter();
        grid.innerHTML = '<div class="lib-empty">Could not read folder.</div>';
        return;
      }

      var filtered = [];
      for (var i = 0; i < allEntries.length; i++) {
        var it = allEntries[i];
        if (!self.showHidden && it.hidden) continue;
        if (self.search) {
          var hit = it.name.toLowerCase().indexOf(self.search) !== -1 ||
            (it.typeDesc && it.typeDesc.toLowerCase().indexOf(self.search) !== -1);
          if (!hit) continue;
        }
        if (self.filter !== "all" && !it.isDir && it.type !== self.filter) continue;
        filtered.push(it);
      }

      self._sortItems(filtered);
      self._currentItems = filtered;
      self._itemByPath = {};
      for (var m = 0; m < filtered.length; m++) self._itemByPath[filtered[m].path] = filtered[m];

      // Prune stale selections that are no longer visible
      for (var sp in self._selectedPaths) {
        if (Object.prototype.hasOwnProperty.call(self._selectedPaths, sp) && !self._itemByPath[sp]) {
          delete self._selectedPaths[sp];
        }
      }

      var isList = self.viewMode === "list";
      grid.classList.toggle("is-list", isList);

      if (!filtered.length) {
        grid.innerHTML = '<div class="lib-empty">No matching items in this folder. Right-click or click <b>+ New Folder</b> to organize files.</div>';
        self._syncCommandBar();
        self._updateFooter();
        return;
      }

      var cutMap = {};
      if (self._clipboard.mode === "cut") {
        for (var ci = 0; ci < self._clipboard.paths.length; ci++) cutMap[self._clipboard.paths[ci]] = 1;
      }

      var slice = filtered.slice(0, self._renderLimit);
      var lazyTargets = [];
      var frag = document.createDocumentFragment();

      if (isList) {
        var head = document.createElement("div");
        head.className = "lib-list-head";
        var cols = [
          { key: "name", label: "NAME" },
          { key: "type", label: "TYPE" },
          { key: "size", label: "SIZE" },
          { key: "", label: "ACT" }
        ];
        cols.forEach(function (c) {
          var s = document.createElement("span");
          s.textContent = c.label + (self.sortBy === c.key ? (self.sortDir === 1 ? " ↑" : " ↓") : "");
          if (c.key) {
            s.setAttribute("data-lsort", c.key);
            s.addEventListener("click", function () {
              if (self.sortBy === c.key) self.sortDir = -self.sortDir;
              else { self.sortBy = c.key; self.sortDir = 1; }
              self._savePrefs();
              self._syncPreferenceUI();
              self.renderGrid();
            });
          }
          head.appendChild(s);
        });
        frag.appendChild(head);
      }

      var sawDir = false;
      var addedGridBreak = false;
      slice.forEach(function (item) {
        var isSel = Boolean(self._selectedPaths[item.path]);
        var isCut = Boolean(cutMap[item.path]);

        if (isList) {
          var row = document.createElement("div");
          row.className = "lib-row" + (item.isDir ? " is-dir" : "") + (isSel ? " is-selected" : "") + (isCut ? " is-cut" : "");
          row.title = item.name + " · " + item.typeDesc + (item.isDir ? "" : (" · " + formatSize(item.size))) + " · " + formatDateFull(item.mtimeMs);
          self._domByPath[item.path] = row;

          var mainCell = document.createElement("div");
          mainCell.className = "lib-row-main";
          var icoWrap = document.createElement("span");
          icoWrap.className = "lib-row-ico";
          var cachedRowThumb = self._memThumbCache[item.path];
          var rowSig = (item.mtimeMs || 0) + "|" + (item.size || 0);
          if (!item.isDir && (item.type === "video" || item.type === "image") && cachedRowThumb && cachedRowThumb.sig === rowSig) {
            var miniImg = document.createElement("img");
            miniImg.src = cachedRowThumb.url;
            miniImg.draggable = false;
            icoWrap.appendChild(miniImg);
          } else {
            icoWrap.innerHTML = item.isDir ? self.dotIcon("folder")
              : item.type === "video" ? self.dotIcon("film")
              : item.type === "audio" ? self.dotIcon("audio")
              : item.type === "image" ? self.dotIcon("image")
              : item.type === "fx" ? self.dotIcon("fx")
              : explorerIconSvg(self._otherIconKey(item.extLow));
          }
          var nameSpan = document.createElement("span");
          nameSpan.className = "lib-row-name";
          nameSpan.textContent = item.name;
          mainCell.appendChild(icoWrap);
          mainCell.appendChild(nameSpan);

          var typeCell = document.createElement("span");
          typeCell.className = "lib-row-type";
          typeCell.textContent = item.isDir ? "Folder" : (item.ext || "FILE");

          var sizeCell = document.createElement("span");
          sizeCell.className = "lib-row-size";
          sizeCell.textContent = item.isDir ? "—" : formatSize(item.size);

          var actCell = document.createElement("div");
          actCell.className = "lib-row-act";
          if (item.isDir) {
            var openBtn = document.createElement("button");
            openBtn.type = "button";
            openBtn.className = "lib-row-btn";
            openBtn.textContent = "Open";
            openBtn.addEventListener("click", function (e) { e.stopPropagation(); self.navigateTo(item.path); });
            actCell.appendChild(openBtn);
          } else if (item.importable) {
            var impBtn = document.createElement("button");
            impBtn.type = "button";
            impBtn.className = "lib-row-btn";
            impBtn.textContent = "+";
            impBtn.title = item.type === "fx" ? "Apply .ffx preset" : "Import";
            impBtn.addEventListener("click", function (e) { e.stopPropagation(); self.importItem(item); });
            actCell.appendChild(impBtn);
          } else {
            var osBtn = document.createElement("button");
            osBtn.type = "button";
            osBtn.className = "lib-row-btn";
            osBtn.textContent = "↗";
            osBtn.title = "Open with default app";
            osBtn.addEventListener("click", function (e) { e.stopPropagation(); self.openWithOS(item); });
            actCell.appendChild(osBtn);
          }

          row.appendChild(mainCell);
          row.appendChild(typeCell);
          row.appendChild(sizeCell);
          row.appendChild(actCell);

          row.addEventListener("click", function (e) {
            if (self._renamingPath) return;
            self._handleItemClick(item, e);
          });
          row.addEventListener("dblclick", function (e) {
            e.stopPropagation();
            if (item.isDir) self.navigateTo(item.path);
            else if (item.importable) { self._stopAllPreviews(); self.importItem(item); }
            else self.openWithOS(item);
          });
          row.addEventListener("contextmenu", function (e) {
            e.preventDefault();
            e.stopPropagation();
            if (!self._selectedPaths[item.path]) self._setSelection([item.path], item.path);
            self._openContextMenu(e.clientX, e.clientY, item);
          });

          self._bindDragSource(row, item);
          if (item.isDir) self._bindDropTarget(row, function () { return item.path; });

          frag.appendChild(row);
          return;
        }

        /* -------- GRID CARD MODE -------- */
        if (item.isDir) {
          sawDir = true;
        } else if (sawDir && !addedGridBreak) {
          addedGridBreak = true;
          var brk = document.createElement("div");
          brk.className = "lib-grid-break";
          brk.setAttribute("aria-hidden", "true");
          frag.appendChild(brk);
        }
        var card = document.createElement("div");
        card.className = "lib-card" + (item.isDir ? " is-dir" : "") + (isSel ? " is-selected" : "") + (isCut ? " is-cut" : "");
        card.setAttribute("data-ftype", item.type || "other");
        if (item.extLow) card.setAttribute("data-ext", item.extLow);
        self._domByPath[item.path] = card;

        if (item.isDir) {
          var left = document.createElement("div");
          left.className = "lib-dir-left";
          var iconSpan = document.createElement("span");
          iconSpan.className = "dot-icon";
          iconSpan.innerHTML = self.dotIcon("folder");
          var dirName = document.createElement("span");
          dirName.className = "lib-dir-name";
          dirName.textContent = item.name;
          dirName.title = item.name + " (Double-click to open · Drop files to move here)";
          left.appendChild(iconSpan);
          left.appendChild(dirName);

          card.appendChild(left);
          card.addEventListener("click", function (e) {
            if (self._renamingPath) return;
            self._handleItemClick(item, e);
          });
          card.addEventListener("dblclick", function (e) {
            e.stopPropagation();
            self.navigateTo(item.path);
          });
          card.addEventListener("contextmenu", function (e) {
            e.preventDefault();
            e.stopPropagation();
            if (!self._selectedPaths[item.path]) self._setSelection([item.path], item.path);
            self._openContextMenu(e.clientX, e.clientY, item);
          });

          self._bindDragSource(card, item);
          self._bindDropTarget(card, function () { return item.path; });

          frag.appendChild(card);
          return;
        }

        var thumb = document.createElement("div");
        thumb.className = "lib-thumb";

        if (item.type === "video") {
          var posterImg = document.createElement("img");
          posterImg.className = "lib-poster";
          posterImg.decoding = "async";
          posterImg.draggable = false;
          posterImg.alt = "";
          posterImg.addEventListener("load", function () { posterImg.classList.add("is-ready"); });
          var cachedVidThumb = self._memThumbCache[item.path];
          var vidSig = (item.mtimeMs || 0) + "|" + (item.size || 0);
          if (cachedVidThumb && cachedVidThumb.sig === vidSig) {
            posterImg.src = cachedVidThumb.url;
            if (posterImg.complete && posterImg.naturalWidth > 0) posterImg.classList.add("is-ready");
          } else {
            lazyTargets.push({ item: item, imgEl: posterImg, thumb: thumb });
          }
          thumb.appendChild(posterImg);

          var bar = document.createElement("div");
          bar.className = "lib-scrub-bar";
          thumb.appendChild(bar);

          var cachedRect = null;
          var lastScrubX = -999;

          thumb.addEventListener("mouseenter", function () {
            if (self._dragPaths.length) return;
            if (self._hoverOutTimer) { clearTimeout(self._hoverOutTimer); self._hoverOutTimer = 0; }
            if (self._activeVideoPinned && self._activeVideoCard !== card) return;
            cachedRect = thumb.getBoundingClientRect();
            lastScrubX = -999;
            if (self._hoverInTimer) clearTimeout(self._hoverInTimer);
            self._hoverInTimer = setTimeout(function () {
              self._hoverInTimer = 0;
              self._activateVideoPreview(card, thumb, item, bar, self._activeVideoPinned && self._activeVideoCard === card);
            }, 45);
          });

          thumb.addEventListener("mousemove", function (e) {
            if (self._dragPaths.length || self._activeVideoCard !== card) return;
            if (!cachedRect || cachedRect.width <= 0) cachedRect = thumb.getBoundingClientRect();
            if (Math.abs(e.clientX - lastScrubX) < 2) return;
            lastScrubX = e.clientX;
            var pct = Math.max(0, Math.min(1, (e.clientX - cachedRect.left) / cachedRect.width));
            bar.style.width = (pct * 100).toFixed(1) + "%";
            if (self._hoverVideo.duration && isFinite(self._hoverVideo.duration)) {
              if (!self._hoverVideo.paused) {
                try { self._hoverVideo.pause(); } catch (ePs) {}
              }
              self._requestVideoSeek(pct * self._hoverVideo.duration);
              if (self._scrubResumeTimer) clearTimeout(self._scrubResumeTimer);
              self._scrubResumeTimer = setTimeout(function () {
                self._scrubResumeTimer = 0;
                if (self._activeVideoCard === card) {
                  self._hoverVideo.play().catch(function () {});
                }
              }, 160);
            }
          });

          thumb.addEventListener("mouseleave", function () {
            if (self._hoverInTimer) { clearTimeout(self._hoverInTimer); self._hoverInTimer = 0; }
            if (self._scrubResumeTimer) { clearTimeout(self._scrubResumeTimer); self._scrubResumeTimer = 0; }
            cachedRect = null;
            if (self._activeVideoPinned && self._activeVideoCard === card) return;
            if (self._hoverOutTimer) clearTimeout(self._hoverOutTimer);
            self._hoverOutTimer = setTimeout(function () {
              self._hoverOutTimer = 0;
              if (!self._activeVideoPinned && self._activeVideoCard === card) {
                self._detachHoverVideo(false);
              }
            }, 40);
          });

          thumb.addEventListener("click", function (e) {
            e.stopPropagation();
            if (self._handleItemClick(item, e)) return;
            if (self._hoverInTimer) { clearTimeout(self._hoverInTimer); self._hoverInTimer = 0; }
            if (self._activeVideoPinned && self._activeVideoCard === card) {
              self._detachHoverVideo(false);
              self.setStatus("Stopped preview", "ok");
            } else {
              if (self.playingEntry) {
                self._playSeq++;
                self._switchingAudio = true;
                try { self.previewAudio.pause(); } catch (eA) {}
                self._switchingAudio = false;
                self._clearPlaying();
              }
              self._activateVideoPreview(card, thumb, item, bar, true);
              self.setStatus("Playing " + item.name, "ok");
            }
          });
        } else if (item.type === "image") {
          var img = document.createElement("img");
          img.className = "lib-poster";
          img.decoding = "async";
          img.draggable = false;
          img.alt = "";
          img.addEventListener("load", function () { img.classList.add("is-ready"); });
          img.addEventListener("error", function () {
            if (!thumb.querySelector(".dot-icon")) {
              img.style.display = "none";
              var fallback = document.createElement("span");
              fallback.className = "dot-icon dot-icon-lg lib-fallback-ico";
              fallback.innerHTML = self.dotIcon("image");
              thumb.insertBefore(fallback, thumb.firstChild);
            }
          });
          var cachedImgThumb = self._memThumbCache[item.path];
          var imgSig = (item.mtimeMs || 0) + "|" + (item.size || 0);
          if (cachedImgThumb && cachedImgThumb.sig === imgSig) {
            img.src = cachedImgThumb.url;
            if (img.complete && img.naturalWidth > 0) img.classList.add("is-ready");
          } else {
            lazyTargets.push({ item: item, imgEl: img, thumb: thumb });
          }
          thumb.appendChild(img);
        } else if (item.type === "audio") {
          var waveCanvas = document.createElement("canvas");
          waveCanvas.className = "lib-audio-wave";
          thumb.appendChild(waveCanvas);

          var url = fileUrl(item.path);
          var isCurrentlyPlaying = !self.previewAudio.paused && self.playingUrl === url;
          var waveEntry = {
            name: item.name,
            card: card,
            canvas: waveCanvas,
            peaks: seededPeaks(item.name, 22),
            hovered: false,
            playing: isCurrentlyPlaying
          };
          if (isCurrentlyPlaying) {
            card.classList.add("is-playing");
            self.playingEntry = waveEntry;
          }
          self._waveEntries.push(waveEntry);

          card.addEventListener("mouseenter", function () {
            waveEntry.hovered = true;
            self._syncAnimLoop();
          });
          card.addEventListener("mouseleave", function () {
            waveEntry.hovered = false;
            self._syncAnimLoop();
            if (!waveEntry.playing) self._drawAudioWave(waveEntry, 0);
          });

          thumb.addEventListener("click", function (e) {
            e.stopPropagation();
            if (self._handleItemClick(item, e)) return;
            if (self.playingUrl === url && !self.previewAudio.paused) {
              self._playSeq++;
              self._switchingAudio = true;
              try { self.previewAudio.pause(); } catch (ePa) {}
              self._switchingAudio = false;
              self._clearPlaying();
              self.setStatus("Stopped preview", "ok");
            } else {
              self._detachHoverVideo(false);
              var mySeq = ++self._playSeq;
              self._switchingAudio = true;
              try { self.previewAudio.pause(); } catch (ePa2) {}
              self._clearPlaying();
              self.playingUrl = url;
              self.playingEntry = waveEntry;
              waveEntry.playing = true;
              card.classList.add("is-playing");
              self.previewAudio.src = url;
              self.previewAudio.currentTime = 0;
              self._switchingAudio = false;
              var pr = self.previewAudio.play();
              if (pr && typeof pr.then === "function") {
                pr.catch(function (playErr) {
                  if (mySeq !== self._playSeq) return;
                  if (playErr && playErr.name === "AbortError") return;
                  self._clearPlaying();
                });
              }
              self._syncAnimLoop();
              self.setStatus("Playing " + item.name, "ok");
            }
          });
        } else if (item.type === "fx") {
          thumb.innerHTML = '<div class="lib-type-center"><span class="dot-icon dot-icon-lg">' + self.dotIcon("fx") + '</span><span class="lib-type-sub">AE PRESET</span></div>';
        } else {
          thumb.innerHTML = '<div class="lib-type-center"><span class="dot-icon dot-icon-lg">' + explorerIconSvg(self._otherIconKey(item.extLow)) + '</span><span class="lib-type-sub">' + item.typeDesc + "</span></div>";
        }

        var extBadge = document.createElement("span");
        extBadge.className = "lib-ext";
        extBadge.textContent = item.ext;
        thumb.appendChild(extBadge);

        if (item.importable) {
          var addBtn = document.createElement("button");
          addBtn.type = "button";
          addBtn.className = "lib-add-btn";
          addBtn.textContent = "+";
          addBtn.title = item.type === "fx" ? "Apply .ffx preset" : "Import asset";
          addBtn.addEventListener("click", function (e) {
            e.stopPropagation();
            self.importItem(item);
          });
          thumb.appendChild(addBtn);
        }

        card.addEventListener("click", function (e) {
          if (self._renamingPath) return;
          self._handleItemClick(item, e);
        });
        card.addEventListener("dblclick", function () {
          self._stopAllPreviews();
          if (item.importable) self.importItem(item);
          else self.openWithOS(item);
        });
        card.addEventListener("contextmenu", function (e) {
          e.preventDefault();
          e.stopPropagation();
          if (!self._selectedPaths[item.path]) self._setSelection([item.path], item.path);
          self._openContextMenu(e.clientX, e.clientY, item);
        });

        self._bindDragSource(card, item);

        var meta = document.createElement("div");
        meta.className = "lib-meta";
        var metaName = document.createElement("div");
        metaName.className = "lib-meta-name";
        metaName.textContent = item.name;
        metaName.title = item.name;
        var metaInfo = document.createElement("div");
        metaInfo.className = "lib-meta-info";
        metaInfo.textContent = item.typeDesc + " · " + formatSize(item.size);
        meta.appendChild(metaName);
        meta.appendChild(metaInfo);

        card.appendChild(thumb);
        card.appendChild(meta);
        frag.appendChild(card);
      });

      if (filtered.length > slice.length) {
        var moreBtn = document.createElement("button");
        moreBtn.type = "button";
        moreBtn.className = "lib-more-btn";
        moreBtn.textContent = "Showing " + slice.length + " of " + filtered.length + " items — Show More";
        moreBtn.addEventListener("click", function () {
          self._renderLimit += PAGE_BATCH_SIZE;
          self.renderGrid();
        });
        frag.appendChild(moreBtn);
      }

      grid.appendChild(frag);

      if (lazyTargets.length) {
        if (typeof window.IntersectionObserver === "function") {
          var targetMap = new Map();
          lazyTargets.forEach(function (t) { targetMap.set(t.thumb, t); });
          self._observer = new window.IntersectionObserver(function (obsEntries) {
            if (gen !== self._renderGen) return;
            for (var oi = 0; oi < obsEntries.length; oi++) {
              if (!obsEntries[oi].isIntersecting) continue;
              var tObj = targetMap.get(obsEntries[oi].target);
              if (tObj) {
                self._observer.unobserve(obsEntries[oi].target);
                targetMap.delete(obsEntries[oi].target);
                self._enqueueThumb({ item: tObj.item, imgEl: tObj.imgEl, thumb: tObj.thumb, gen: gen });
              }
            }
          }, { root: grid, rootMargin: "180px" });
          lazyTargets.forEach(function (t) { self._observer.observe(t.thumb); });
        } else {
          lazyTargets.forEach(function (t) {
            self._enqueueThumb({ item: t.item, imgEl: t.imgEl, thumb: t.thumb, gen: gen });
          });
        }
      }

      if (self._waveEntries.length) {
        window.requestAnimationFrame(function () {
          if (gen !== self._renderGen) return;
          self.redrawWaves();
          self._syncAnimLoop();
        });
      }

      self._syncCommandBar();
      self._updateFooter();
    });
  };

  AetherLibrary.prototype._otherIconKey = function (extLow) {
    if (!extLow) return "doc";
    if (extLow === ".zip" || extLow === ".rar" || extLow === ".7z") return "archive";
    if (extLow === ".cube" || extLow === ".3dl" || extLow === ".look") return "lut";
    if (extLow === ".ttf" || extLow === ".otf" || extLow === ".woff" || extLow === ".woff2") return "font";
    if (extLow === ".obj" || extLow === ".fbx" || extLow === ".glb" || extLow === ".gltf" || extLow === ".c4d") return "cube";
    if (extLow === ".jsx" || extLow === ".jsxbin" || extLow === ".js" || extLow === ".json" || extLow === ".xml") return "code";
    return "doc";
  };

  AetherLibrary.prototype.importItem = function (item, onDone) {
    if (!item || item.isDir) {
      if (onDone) onDone();
      return;
    }
    if (!item.importable) {
      this.openWithOS(item);
      if (onDone) onDone();
      return;
    }
    var safePath = item.path.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    if (item.type === "fx") {
      this.runJSX('Aether.applyFFXPreset("' + safePath + '")', onDone, onDone);
    } else {
      var toComp = this.importMode === "comp";
      this.runJSX('Aether.importAsset("' + safePath + '", ' + toComp + ")", onDone, onDone);
    }
  };

  AetherLibrary.prototype.importSelection = function (items) {
    var self = this;
    var queue = (items || []).filter(function (it) { return it && !it.isDir && it.importable; });
    if (!queue.length) return;
    var idx = 0;
    function stepNext() {
      if (idx >= queue.length) {
        if (queue.length > 1) self.setStatus("Imported " + queue.length + " selected items", "ok");
        return;
      }
      self.importItem(queue[idx++], stepNext);
    }
    stepNext();
  };

  window.AetherLibrary = AetherLibrary;
})(window);
