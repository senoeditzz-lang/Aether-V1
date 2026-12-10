(function () {
  "use strict";

  var cs = new CSInterface();
  var KEY_PREFS = "aether_prefs_v2";
  var KEY_CURVES = "aether_curves_v2";
  var KEY_CURVE_LIBS = "aether_curve_libs_v1";
  var KEY_CURVE_FAVS = "aether_curve_favs_v1";
  var KEY_CURVE_OPTS = "aether_curve_opts_v2";

  // ── Portable runtime memory/ media manager (zero hardcoded paths) ──────────
  function getCepRequire() {
    if (typeof require === "function") return require;
    if (window.cep_node && typeof window.cep_node.require === "function") return window.cep_node.require;
    return null;
  }

  function getAetherExtRoot() {
    var req = getCepRequire();
    var pathMod = null;
    try { if (req) pathMod = req("path"); } catch (eP) {}
    var raw = "";
    try {
      if (cs && typeof cs.getSystemPath === "function" && typeof SystemPath !== "undefined" && SystemPath.EXTENSION) {
        raw = cs.getSystemPath(SystemPath.EXTENSION) || "";
      }
    } catch (eCs) {}
    if (!raw && window.location && window.location.pathname) {
      try {
        var locPath = decodeURIComponent(window.location.pathname);
        if (/^\/[A-Za-z]:/.test(locPath)) locPath = locPath.slice(1);
        raw = locPath.replace(/[\\/]+client[\\/]+index\.html$/i, "");
      } catch (eLoc) {}
    }
    if (!raw) return "";
    if (raw.indexOf("file:///") === 0) {
      raw = decodeURIComponent(raw.slice(8));
      if (!/^[A-Za-z]:/.test(raw) && raw.charAt(0) !== "/") raw = "/" + raw;
    }
    return pathMod ? pathMod.normalize(raw) : raw;
  }

  function mkdirRecursiveSync(fs, dirPath) {
    if (fs.existsSync(dirPath)) return;
    try {
      fs.mkdirSync(dirPath, { recursive: true });
    } catch (eMk) {
      var req = getCepRequire();
      var pathMod = req("path");
      var parent = pathMod.dirname(dirPath);
      if (parent && parent !== dirPath && !fs.existsSync(parent)) {
        mkdirRecursiveSync(fs, parent);
      }
      if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath);
    }
  }

  function ensureMemorySubdir(subName) {
    var req = getCepRequire();
    if (!req) return "";
    try {
      var fs = req("fs");
      var pathMod = req("path");
      var root = getAetherExtRoot();
      if (!root) return "";
      var safeSub = String(subName || "misc").replace(/[^a-zA-Z0-9_-]/g, "") || "misc";
      var subDir = pathMod.join(root, "memory", safeSub);
      mkdirRecursiveSync(fs, subDir);
      return subDir;
    } catch (e) {
      return "";
    }
  }

  function clearMemoryMedia(subName, prevManagedPath) {
    var req = getCepRequire();
    if (!req) return;
    try {
      var fs = req("fs");
      var pathMod = req("path");
      var root = getAetherExtRoot();
      var safeSub = String(subName || "").replace(/[^a-zA-Z0-9_-]/g, "");
      if (root && safeSub) {
        var subDir = pathMod.join(root, "memory", safeSub);
        if (fs.existsSync(subDir)) {
          var entries = fs.readdirSync(subDir);
          for (var i = 0; i < entries.length; i++) {
            var p = pathMod.join(subDir, entries[i]);
            try {
              if (fs.statSync(p).isFile()) fs.unlinkSync(p);
            } catch (eUnlink) {}
          }
        }
      }
      if (prevManagedPath && root) {
        var memBase = pathMod.resolve(pathMod.join(root, "memory"));
        var prevRes = pathMod.resolve(prevManagedPath);
        if (prevRes.indexOf(memBase + pathMod.sep) === 0 && fs.existsSync(prevRes)) {
          try { if (fs.statSync(prevRes).isFile()) fs.unlinkSync(prevRes); } catch (ePrev) {}
        }
      }
    } catch (e) {}
  }

  function readMemoryCacheJson(fileName) {
    var req = getCepRequire();
    if (!req || !fileName) return null;
    try {
      var fs = req("fs"), pathMod = req("path");
      var root = getAetherExtRoot();
      if (!root) return null;
      var fp = pathMod.join(root, "memory", "cache", String(fileName).replace(/[^a-zA-Z0-9._-]/g, "_"));
      if (!fs.existsSync(fp)) return null;
      return JSON.parse(fs.readFileSync(fp, "utf8"));
    } catch (e) {
      return null;
    }
  }

  function writeMemoryCacheJson(fileName, data) {
    var req = getCepRequire();
    if (!req || !fileName) return false;
    try {
      var fs = req("fs"), pathMod = req("path");
      var dir = ensureMemorySubdir("cache");
      if (!dir) return false;
      var fp = pathMod.join(dir, String(fileName).replace(/[^a-zA-Z0-9._-]/g, "_"));
      fs.writeFileSync(fp, JSON.stringify(data), "utf8");
      return true;
    } catch (e) {
      return false;
    }
  }

  window.AetherReadMemoryCache = readMemoryCacheJson;
  window.AetherWriteMemoryCache = writeMemoryCacheJson;

  function toMemoryFileUrl(diskPath) {
    return "file:///" + String(diskPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  }

  function isGifPath(p) {
    return /\.gif(?:$|[?#])/i.test(String(p || ""));
  }

  function isVideoPath(p) {
    return /\.(mp4|webm|mov|m4v)(?:$|[?#])/i.test(String(p || ""));
  }

  function createGifBlobUrl(diskPath) {
    var req = getCepRequire();
    if (!req || !diskPath) return "";
    try {
      var fs = req("fs");
      if (!fs.existsSync(diskPath)) return "";
      return URL.createObjectURL(new Blob([fs.readFileSync(diskPath)], { type: "image/gif" }));
    } catch (e) {
      return "";
    }
  }

  function findAvailableFfmpegExe() {
    var req = getCepRequire();
    if (!req) return "";
    try {
      var fs = req("fs");
      if (window.AetherCore && typeof window.AetherCore.findFfmpegExe === "function") {
        var found = window.AetherCore.findFfmpegExe();
        if (found && fs.existsSync(found)) return found;
      }
    } catch (e) {}
    return "ffmpeg";
  }

  function convertMemoryGifToMp4(subName, gifPath, maxWidth, onDone) {
    var req = getCepRequire();
    if (!req || !gifPath || !isGifPath(gifPath)) {
      if (onDone) onDone("");
      return;
    }
    try {
      var fs = req("fs");
      var pathMod = req("path");
      var cp = req("child_process");
      if (!fs.existsSync(gifPath)) { if (onDone) onDone(""); return; }
      var root = getAetherExtRoot();
      if (!root) { if (onDone) onDone(""); return; }
      var subDir = pathMod.resolve(pathMod.join(root, "memory", String(subName || "").replace(/[^a-zA-Z0-9_-]/g, "")));
      var resolvedGif = pathMod.resolve(gifPath);
      if (resolvedGif.indexOf(subDir + pathMod.sep) !== 0) { if (onDone) onDone(""); return; }

      var ffExe = findAvailableFfmpegExe();
      var base = pathMod.basename(resolvedGif, pathMod.extname(resolvedGif)) || "media";
      var tmpMp4 = pathMod.join(subDir, base + ".tmp-" + Date.now() + ".mp4");
      var finalMp4 = pathMod.join(subDir, base + ".mp4");
      var capW = Math.max(256, Number(maxWidth) || 1280);
      var vf = "scale=trunc(min(" + capW + "\\,iw)/2)*2:-2";

      cp.execFile(
        ffExe,
        ["-y", "-i", resolvedGif, "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-vf", vf, tmpMp4],
        { windowsHide: true, timeout: 45000 },
        function (err) {
          if (err || !fs.existsSync(tmpMp4)) {
            try { if (fs.existsSync(tmpMp4)) fs.unlinkSync(tmpMp4); } catch (eCl) {}
            if (onDone) onDone("");
            return;
          }
          try {
            if (fs.statSync(tmpMp4).size < 256) {
              fs.unlinkSync(tmpMp4);
              if (onDone) onDone("");
              return;
            }
            if (fs.existsSync(finalMp4)) fs.unlinkSync(finalMp4);
            fs.renameSync(tmpMp4, finalMp4);
            if (fs.existsSync(resolvedGif)) fs.unlinkSync(resolvedGif);
            if (onDone) onDone(finalMp4);
          } catch (eMv) {
            try { if (fs.existsSync(tmpMp4)) fs.unlinkSync(tmpMp4); } catch (eCl2) {}
            if (onDone) onDone("");
          }
        }
      );
    } catch (e) {
      if (onDone) onDone("");
    }
  }

  function saveMediaToMemory(subName, srcPath, preferredName) {
    var req = getCepRequire();
    if (!req || !srcPath) return "";
    try {
      var fs = req("fs");
      var pathMod = req("path");
      if (!fs.existsSync(srcPath)) return "";
      var subDir = ensureMemorySubdir(subName);
      if (!subDir) return "";
      var rawName = preferredName || pathMod.basename(srcPath) || "media";
      var safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_") || "media";
      var destPath = pathMod.join(subDir, safeName);
      if (pathMod.resolve(srcPath) === pathMod.resolve(destPath)) return destPath;
      clearMemoryMedia(subName, "");
      if (typeof fs.copyFileSync === "function") {
        fs.copyFileSync(srcPath, destPath);
      } else {
        fs.writeFileSync(destPath, fs.readFileSync(srcPath));
      }
      return destPath;
    } catch (e) {
      return "";
    }
  }

  function saveFileBlobToMemory(subName, fileObj, cb) {
    var req = getCepRequire();
    if (!req || !fileObj || typeof FileReader === "undefined") {
      if (cb) cb("");
      return;
    }
    try {
      var fs = req("fs");
      var pathMod = req("path");
      var subDir = ensureMemorySubdir(subName);
      if (!subDir) { if (cb) cb(""); return; }
      var rawName = (fileObj && fileObj.name) ? fileObj.name : "media";
      var safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_") || "media";
      var destPath = pathMod.join(subDir, safeName);
      var rdr = new FileReader();
      rdr.onload = function () {
        try {
          clearMemoryMedia(subName, "");
          fs.writeFileSync(destPath, Buffer.from(rdr.result));
          if (cb) cb(destPath);
        } catch (eW) {
          if (cb) cb("");
        }
      };
      rdr.onerror = function () { if (cb) cb(""); };
      rdr.readAsArrayBuffer(fileObj);
    } catch (e) {
      if (cb) cb("");
    }
  }

  // Crisp 24x24 Precision Vector SVG Icons (1.85px stroke, geometricPrecision)
  var ICON_SVGS = {
    logo:     '<polygon points="12 2 14.8 9.2 22 12 14.8 14.8 12 22 9.2 14.8 2 12 9.2 9.2" fill="currentColor" fill-opacity="0.22"/><polygon points="12 2 14.8 9.2 22 12 14.8 14.8 12 22 9.2 14.8 2 12 9.2 9.2"/>',
    gear:     '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
    precomp:  '<rect x="4" y="4" width="12" height="12" rx="2" fill="currentColor" fill-opacity="0.16"/><rect x="4" y="4" width="12" height="12" rx="2"/><path d="M9 20h9a2 2 0 0 0 2-2V9"/>',
    decomp:   '<rect x="7.5" y="7.5" width="9" height="9" rx="1.8"/><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
    null:     '<rect x="4" y="4" width="16" height="16" rx="2.5" stroke-dasharray="3 2.5"/><path d="M12 8.5v7M8.5 12h7"/>',
    text:     '<path d="M5 6.5V5h14v1.5M12 5v14M9 19h6"/>',
    solid:    '<rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" fill-opacity="0.28"/><rect x="4" y="4" width="16" height="16" rx="3"/>',
    adjust:   '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor"/>',
    shape:    '<polygon points="12 3 20.5 9.2 17.2 19.5 6.8 19.5 3.5 9.2" fill="currentColor" fill-opacity="0.14"/><polygon points="12 3 20.5 9.2 17.2 19.5 6.8 19.5 3.5 9.2"/>',
    light:    '<circle cx="12" cy="12" r="4" fill="currentColor" fill-opacity="0.2"/><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2.5 12H5M19 12h2.5M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
    camera:   '<rect x="2.5" y="6.5" width="13.5" height="11" rx="2.2"/><path d="M16 10l5.5-2.8v9.6L16 14"/>',
    film:     '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M7.5 4.5v15M16.5 4.5v15M3 9.5h4.5M3 14.5h4.5M16.5 9.5H21M16.5 14.5H21"/>',
    mic:      '<rect x="9" y="2.5" width="6" height="10.5" rx="3" fill="currentColor" fill-opacity="0.16"/><rect x="9" y="2.5" width="6" height="10.5" rx="3"/><path d="M5 10.5a7 7 0 0 0 14 0M12 17.5V21M8.5 21h7"/>',
    trim:     '<path d="M6.5 3v12.5a2 2 0 0 0 2 2H21"/><path d="M17.5 21V8.5a2 2 0 0 0-2-2H3"/>',
    fitcomp:  '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M14.5 8.5H17v2.5M9.5 15.5H7V13M17 8.5l-3.8 3.8M7 15.5l3.8-3.8"/>',
    organize: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M8 12.5h8M8 16h5"/>',
    clean:    '<path d="M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7Z" fill="currentColor" fill-opacity="0.18"/><path d="M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7Z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8Z"/>',
    render:   '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><polygon points="10 8.8 16.2 12 10 15.2" fill="currentColor"/>',
    trash:    '<path d="M4 6.5h16M9 6.5V4.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 6.5l1 12.5a2 2 0 0 0 2 1.8h5a2 2 0 0 0 2-1.8l1-12.5M10.2 10.8v6M13.8 10.8v6"/>',
    purge:    '<polygon points="13.2 2.5 4.5 13.5 11.2 13.5 10.2 21.5 19.5 10.5 12.8 10.5" fill="currentColor" fill-opacity="0.16"/><polygon points="13.2 2.5 4.5 13.5 11.2 13.5 10.2 21.5 19.5 10.5 12.8 10.5"/>',
    folder:   '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" fill="currentColor" fill-opacity="0.14"/><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    audio:    '<path d="M3 12h2.2l2-5.5 3.1 11 3.2-14 3 12.5 2.1-4H21"/>',
    fx:       '<path d="M4 20.5v-6.5M4 10V3.5M12 20.5v-8.5M12 8V3.5M20 20.5v-5M20 11.5v-8M1.5 14h5M9.5 8h5M17.5 15.5h5"/>',
    props:    '<circle cx="9" cy="7.5" r="2"/><path d="M3 7.5h4M11 7.5h10"/><circle cx="15" cy="12" r="2"/><path d="M3 12h10M17 12h4"/><circle cx="9" cy="16.5" r="2"/><path d="M3 16.5h4M11 16.5h10"/>',
    refresh:  '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6"/><polyline points="20.5 3.5 20.5 8.5 15.5 8.5"/>',
    close:    '<path d="M17.5 6.5l-11 11M6.5 6.5l11 11"/>',
    mirror:   '<path d="M12 3.5v17M8.5 8l-4 4 4 4M15.5 8l4 4-4 4"/>',
    target:   '<circle cx="12" cy="12" r="6.8"/><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 2.5v2.8M12 18.7v2.8M2.5 12h2.8M18.7 12h2.8"/>',
    image:    '<rect x="3" y="4.5" width="18" height="15" rx="2.2"/><circle cx="8.5" cy="9.5" r="1.4" fill="currentColor"/><path d="M21 15.5l-4.5-4.5-6 6-3-3L3 18.5"/>',
    clipboard:'<rect x="8" y="3" width="8" height="3.5" rx="1"/><path d="M8 4.8H6a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6.8a2 2 0 0 0-2-2h-2"/>',
    download: '<path d="M12 3.5v12M7.5 11.5L12 16l4.5-4.5M4 19.5h16"/>',
    play:     '<polygon points="7 4.5 19.5 12 7 19.5" fill="currentColor" fill-opacity="0.22"/><polygon points="7 4.5 19.5 12 7 19.5"/>',
    pause:    '<rect x="6.5" y="4.5" width="4" height="15" rx="1" fill="currentColor" fill-opacity="0.22"/><rect x="6.5" y="4.5" width="4" height="15" rx="1"/><rect x="13.5" y="4.5" width="4" height="15" rx="1" fill="currentColor" fill-opacity="0.22"/><rect x="13.5" y="4.5" width="4" height="15" rx="1"/>',
    share:    '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.3 10.7l7.4-3.9M8.3 13.3l7.4 3.9"/>',
    lock:     '<rect x="5" y="11" width="14" height="9" rx="2" fill="currentColor" fill-opacity="0.16"/><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
    shield:   '<path d="M12 3l7 3v5.5c0 4.5-3 8.2-7 9.5-4-1.3-7-5-7-9.5V6Z" fill="currentColor" fill-opacity="0.16"/><path d="M12 3l7 3v5.5c0 4.5-3 8.2-7 9.5-4-1.3-7-5-7-9.5V6Z"/><path d="M12 8.5v4.5M12 15.8h.01"/>',
    copy:     '<rect x="9" y="9" width="11" height="11" rx="2" fill="currentColor" fill-opacity="0.14"/><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1.5 1.5 0 0 1-1.5-1.5V4A1.5 1.5 0 0 1 4 2.5h9.5A1.5 1.5 0 0 1 15 4v1"/>',
    package:  '<path d="M12 2.5L20 7v10l-8 4.5L4 17V7Z" fill="currentColor" fill-opacity="0.14"/><path d="M12 2.5L20 7v10l-8 4.5L4 17V7Z"/><path d="M12 12v9.5M12 12L20 7M12 12L4 7"/>',
    depth:    '<polygon points="12 3 21 7.5 12 12 3 7.5" fill="currentColor" fill-opacity="0.22"/><polygon points="12 3 21 7.5 12 12 3 7.5"/><path d="M3 12l9 4.5 9-4.5M3 16.5l9 4.5 9-4.5"/>',
    normal:   '<circle cx="12" cy="12" r="8" fill="currentColor" fill-opacity="0.14"/><circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="8" ry="3.2"/><path d="M12 12V3.5M9.5 6L12 3.5 14.5 6"/>',
    chevronLeft:  '<path d="M15 18l-6-6 6-6"/>',
    chevronRight: '<path d="M9 18l6-6-6-6"/>',
    chevronDown:  '<path d="M6 6l6 6 6-6"/>',
    send:     '<path d="M19.5 5.5l-7 4.5v4l7-4.5z"/><path d="M5 19.5v-7l7-4.5 7 4.5v7z"/>',
    snowflake: '<path d="M12 2v4M12 18v4M2 12h4M18 12h4M5.86 5.86l2.83 2.83M15.31 15.31l2.83 2.83M5.86 15.31l2.83-2.83M15.31 5.86l2.83-2.83"/>',
    star:     '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>',
    plus:     '<path d="M12 5v14M5 12h14"/>',
    home:     '<path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/>',
    roto:     '<circle cx="12" cy="12" r="8" stroke-dasharray="3.5 2.5"/><path d="M9 12.2l2 2 4.5-4.8" />',
    workspace:'<rect x="3" y="3" width="7.5" height="7.5" rx="1.6"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.6"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.6"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.6"/>',
    sparkles: '<path d="M12 2.5l2.3 6.7 6.7 2.3-6.7 2.3L12 20.5l-2.3-6.7L3 11.5l6.7-2.3Z" fill="currentColor" fill-opacity="0.16"/><path d="M12 2.5l2.3 6.7 6.7 2.3-6.7 2.3L12 20.5l-2.3-6.7L3 11.5l6.7-2.3Z"/>',
    layers:   '<polygon points="12 3 21 7.5 12 12 3 7.5" fill="currentColor" fill-opacity="0.16"/><polygon points="12 3 21 7.5 12 12 3 7.5"/><path d="M3 12l9 4.5 9-4.5M3 16.5l9 4.5 9-4.5"/>',
    curve:    '<path d="M4 19C9.5 19 8.5 5 20 5"/><circle cx="8.5" cy="14" r="1.8" fill="currentColor"/><circle cx="15.5" cy="9" r="1.8" fill="currentColor"/>',
    palette:  '<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="10" r="1.3" fill="currentColor"/><circle cx="14" cy="9" r="1.3" fill="currentColor"/><circle cx="15.5" cy="13.5" r="1.3" fill="currentColor"/><circle cx="10.5" cy="15.2" r="1.3" fill="currentColor"/>',
    captions: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 13h4M13 13h4M7 16h6"/>',
    upload:   '<path d="M12 15.5V4M7.5 8.5L12 4l4.5 4.5M4 19.5h16"/>',
    sequence: '<rect x="3" y="4.5" width="8" height="3.2" rx="1"/><rect x="7.5" y="10.4" width="9" height="3.2" rx="1"/><rect x="12" y="16.3" width="9" height="3.2" rx="1"/>',
    check:    '<polyline points="4.5 12.5 9.5 17.5 19.5 6.5"/>',
    split:    '<path d="M12 4v16M4 7h4.5M4 12h4.5M4 17h4.5M15.5 7H20M15.5 12H20M15.5 17H20"/>',
    scissors: '<path d="M4 4l16 16M4 20l16-16M8 8l4-4m-4 0l-4-4M16 16l4 4m-4 0l-4 4"/>',
    search:   '<circle cx="11" cy="11" r="7"/><path d="M16 16l5 5"/>',
    repeat:   '<path d="M4 12v-1a4 4 0 0 1 4-4h3M20 12v1a4 4 0 0 1-4 4h-3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>'
  };

  // Optional classic 7x7 Dot-Matrix Icon Bitmaps
  var ICON_MAPS = {
    logo:     ["0001000","0010100","0100010","0101010","1000001","1011101","1000001"],
    gear:     ["0010100","0111110","1100011","0101010","1100011","0111110","0010100"],
    precomp:  ["1111100","1000100","1011111","1010001","1110001","0010001","0011111"],
    decomp:   ["1110111","1000001","1011101","0010100","1011101","1000001","1110111"],
    null:     ["1111111","1000001","1000001","1001001","1000001","1000001","1111111"],
    text:     ["1111111","0001000","0001000","0001000","0001000","0001000","0011100"],
    solid:    ["1111111","1111111","1111111","1111111","1111111","1111111","1111111"],
    adjust:   ["0011100","0111010","1111001","1111001","1111001","0111010","0011100"],
    shape:    ["0001000","0010100","0100010","0100010","1000001","1000001","1111111"],
    light:    ["0001000","0101010","0011100","1110111","0011100","0101010","0001000"],
    camera:   ["0000000","1111100","1000101","1010111","1000101","1111100","0000000"],
    film:     ["1111111","1010101","1111111","1000001","1111111","1010101","1111111"],
    mic:      ["0011100","0011100","0011100","1011101","0100010","0011100","0001000"],
    trim:     ["1000001","0100010","0010100","0001000","0110110","1010101","0110110"],
    fitcomp:  ["1111111","1000011","1000101","1001001","1010001","1100001","1111111"],
    organize: ["1110000","1111111","1000001","1011101","1000001","1011101","1111111"],
    clean:    ["1000001","0100010","0010100","0001000","0010100","0100010","1000001"],
    render:   ["0100000","0110000","0111000","0111110","0111000","0110000","0100000"],
    trash:    ["0111110","0100010","1111111","1000001","1001001","1001001","0111110"],
    purge:    ["0011100","0100010","1011101","1000001","1011101","0100010","0011100"],
    folder:   ["1110000","1111111","1000001","1000001","1000001","1000001","1111111"],
    audio:    ["0001000","0101000","0101010","1101011","0101010","0101000","0001000"],
    fx:       ["1110101","1000010","1100010","1000101","1000000","0000000","0000000"],
    props:    ["1101111","1100000","0000011","1111011","0000000","1101111","1100000"],
    refresh:  ["0111110","1000011","1000111","1000000","1000001","1000001","0111110"],
    close:    ["1000001","0100010","0010100","0001000","0010100","0100010","1000001"],
    mirror:   ["0001000","0101010","1001001","1111111","1001001","0101010","0001000"],
    target:   ["0011100","0100010","1001001","1011101","1001001","0100010","0011100"],
    image:    ["1111111","1010001","1000001","1000101","1011111","1111111","1111111"],
    clipboard:["0011100","0100010","1111111","1000001","1000001","1000001","1111111"],
    download: ["0001000","0001000","0001000","1001001","0101010","0011100","1111111"],
    play:     ["0100000","0110000","0111000","0111110","0111000","0110000","0100000"],
    pause:    ["0110110","0110110","0110110","0110110","0110110","0110110","0110110"],
    share:    ["0000011","0001101","0010000","1100000","0010000","0001101","0000011"],
    lock:     ["0011100","0100010","0100010","1111111","1110111","1111111","1111111"],
    shield:   ["1111111","1001001","1001001","1001001","0100010","0011100","0001000"],
    copy:     ["1111100","1000100","1011111","1010001","1110001","0010001","0011111"],
    package:  ["0011100","0100010","1111111","1001001","1001001","0100010","0011100"],
    depth:    ["0001000","0111110","1100011","0111110","1100011","0111110","0001000"],
    normal:   ["0011100","0101010","1001001","1111111","1001001","0100010","0011100"],
    chevronLeft:  ["0000000","0000001","0000011","1111111","0000011","0000001","0000000"],
    chevronRight: ["0000000","1000000","1100000","1111111","1100000","1000000","0000000"],
    chevronDown:  ["0000000","0001000","0011100","1111111","0011100","0001000","0000000"],
    send:     ["0000010","0000110","0001110","1111111","0001110","0000110","0000010"],
    snowflake: ["0010100","0001000","0101010","0011100","0101010","0001000","0010100"],
    star:     ["0001000","0011100","0111110","0011100","0111110","0011100","0001000"],
    plus:     ["0000100","0000100","0000100","1111111","0000100","0000100","0000100"],
    home:     ["0001000","0011100","0111110","0101010","0101010","0001000","0001000"],
    roto:     ["0111110","1000001","1001001","1011101","1001001","1000001","0111110"],
    workspace:["1110111","1110111","1110111","0000000","1110111","1110111","1110111"],
    sparkles: ["0001000","0011100","0101010","1110111","0101010","0011100","0001000"],
    layers:   ["0011100","0100010","1111111","0000000","1111111","0000000","1111111"],
    curve:    ["0000111","0001000","0011100","0001000","0001000","1110000","0000000"],
    palette:  ["0111110","1010101","1000001","1010011","1001001","0111110","0000000"],
    captions: ["1111111","1000001","1000001","1011011","1011101","1000001","1111111"],
    upload:   ["1111111","0011100","0101010","1001001","0001000","0001000","0001000"],
    sequence: ["1111000","0000000","0011110","0000000","0001111","0000000","0000000"],
    check:    ["0000000","0000001","0000010","1000100","0101000","0010000","0000000"],
    split:    ["1101011","0001000","1101011","0001000","1101011","0001000","1101011"],
    scissors: ["1000001","0100010","0010100","0001000","0010100","0100010","1000001"],
    search:   ["0011100","0100010","1000001","1000001","1000011","0100110","0011100"],
    repeat:   ["0001000","0011100","0110010","1011001","1101100","1000010","0100110"],
    settings: ["0011100","0101010","1010101","1010101","1010101","0101010","0011100"]
  };

  function makeIconSVG(name) {
    if (state && state.prefs && state.prefs.iconStyle === "dot") {
      var map = ICON_MAPS[name] || ICON_MAPS.null;
      var circles = "";
      for (var r = 0; r < 7; r++) {
        for (var c = 0; c < 7; c++) {
          if (map[r][c] === "1") {
            circles += '<circle cx="' + (c * 3 + 1.5) + '" cy="' + (r * 3 + 1.5) + '" r="1.15" fill="currentColor"/>';
          }
        }
      }
      return '<svg viewBox="0 0 21 21" aria-hidden="true">' + circles + "</svg>";
    }
    var body = ICON_SVGS[name] || ICON_SVGS.null;
    return (
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" ' +
      'stroke-linecap="round" stroke-linejoin="round" shape-rendering="geometricPrecision" aria-hidden="true">' +
      body +
      "</svg>"
    );
  }

  function makeDotSVG(name) {
    return makeIconSVG(name);
  }

  window.makeIconSVG = makeIconSVG;

  function renderAllIcons() {
    document.querySelectorAll(".dot-icon[data-icon]").forEach(function (el) {
      el.innerHTML = makeIconSVG(el.getAttribute("data-icon"));
    });
  }

  // Base Surface Palettes (Light, OLED Dark, Dark)
  var SURFACE_THEMES = [
    {
      id: "light", name: "Light Theme", swatch: "#E6E6EE",
      bg: "240, 240, 246", s1: "255, 255, 255", s2: "234, 234, 242", s3: "220, 220, 232", well: "228, 228, 236",
      ivory: "#141418", dim: "#50505C", muted: "#787886"
    },
    {
      id: "void", name: "OLED Dark", swatch: "#050506",
      bg: "0, 0, 0", s1: "11, 11, 13", s2: "19, 19, 23", s3: "29, 29, 35", well: "4, 4, 5",
      ivory: "#F7F7F8", dim: "#A2A2AA", muted: "#686870"
    },
    {
      id: "obsidian", name: "Dark Theme", swatch: "#18181D",
      bg: "13, 13, 15", s1: "21, 21, 25", s2: "29, 29, 35", s3: "39, 39, 47", well: "10, 10, 12",
      ivory: "#F5F3EE", dim: "#ABA9A3", muted: "#76746F"
    }
  ];

  // Accent Colors
  var THEMES = [
    { id: "iridescent", name: "Iridescent", accent: "#C7B8FF", mid: "#F5C6EC", end: "#FFD8B8", fg: "#16141C", swatchBg: "linear-gradient(135deg, #C7B8FF 0%, #F5C6EC 52%, #FFD8B8 100%)" },
    { id: "orange", name: "Orange",  accent: "#FF4D2A", mid: "#FF7E5F", end: "#FFB88C", fg: "#0D0D0E" },
    { id: "red",    name: "Crimson", accent: "#C81428", mid: "#E6192E", end: "#FB3B58", fg: "#F5F3EE" },
    { id: "lime",   name: "Lime",    accent: "#A3E635", mid: "#BEF264", end: "#E2F89C", fg: "#0D0D0E" },
    { id: "cobalt", name: "Cobalt",  accent: "#1D4ED8", mid: "#2563EB", end: "#4F46E5", fg: "#F5F3EE" },
    { id: "cyan",   name: "Cyan",    accent: "#06B6D4", mid: "#38BDF8", end: "#A5F3FC", fg: "#0D0D0E" },
    { id: "violet", name: "Violet",  accent: "#6D28D9", mid: "#7C3AED", end: "#9333EA", fg: "#F5F3EE" },
    { id: "sakura", name: "Sakura",  accent: "#BE185D", mid: "#DB2777", end: "#EC4899", fg: "#F5F3EE" },
    { id: "mono",   name: "Mono",    accent: "#F5F3EE", mid: "#E4E4E7", end: "#D4D4D8", fg: "#0D0D0E" }
  ];

  var MAIN_TAB_LABELS = { workspace: "WORKSPACE", ai: "A.I TOOLS", assets: "ASSETS" };
  var TAB_LABELS = {
    layers: "Layers",
    motion: "Motion",
    text: "Text",
    project: "Project",
    export: "Export",
    share: "Share",
    video_ai: "VIDEO AI",
    audio_ai: "AUDIO AI",
    color_ai: "COLOR AI",
    text_ai: "TEXT AI",
    library: "Library",
    assets: "Downloader",
    preview: "Preview"
  };
  var TAB_ICONS = {
    layers: "layers",
    motion: "curve",
    text: "text",
    project: "props",
    export: "play",
    share: "share",
    video_ai: "film",
    audio_ai: "audio",
    color_ai: "palette",
    text_ai: "captions",
    library: "folder",
    assets: "download",
    preview: "play"
  };
  var WORKSPACE_DEFAULT_ORDER = ["layers", "motion", "text", "project", "export", "share"];
  var AI_SUB_ORDER = ["video_ai", "audio_ai", "color_ai", "text_ai"];
  var AI_SUB_CAT = { video_ai: "video", audio_ai: "audio", color_ai: "color", text_ai: "text" };
  var ASSETS_SUB_ORDER = ["assets", "library", "preview"];

  function isAiSubTab(id) {
    return id === "video_ai" || id === "audio_ai" || id === "color_ai" || id === "text_ai";
  }

  function aiCatForSubId(subId) {
    return AI_SUB_CAT[subId] || "video";
  }

  function mainForSubTab(id) {
    if (isAiSubTab(id)) return "ai";
    if (id === "assets" || id === "library" || id === "preview") return "assets";
    return "workspace";
  }

  function resolveLegacyTabId(rawId) {
    if (rawId === "ai" || rawId === "video_ai") return "video_ai";
    if (rawId === "audio" || rawId === "audio_ai") return "audio_ai";
    if (rawId === "color" || rawId === "color_ai") return "color_ai";
    if (rawId === "text_ai") return "text_ai";
    if (rawId === "upscale" || rawId === "upscale_ai") return "video_ai";
    if (rawId === "assets" || rawId === "downloader") return "assets";
    if (TAB_LABELS[rawId]) return rawId;
    return "";
  }

  function defaultPrefs() {
    return {
      theme: "iridescent",
      customAccent: "#C7B8FF",
      surfaceTheme: "vision_warm",
      visionDefaultApplied: true,
      tabOrder: WORKSPACE_DEFAULT_ORDER.slice(),
      startTabMode: "first",
      lastMainTab: "workspace",
      lastTab: "layers",
      lastWorkspaceTab: "layers",
      lastAiTab: "video_ai",
      scale: 1,
      fxCap: 16,
      iconStyle: "vector",
      btnMode: "adaptive",
      compWidget: "time",
      compWidgetMediaPath: "",
      compWidgetMediaName: "",
      corners: "round",
      compact: false,
      glassBlur: true,
      bgPath: "",
      bgName: "",
      bgType: "",
      bgOpacity: 88,
      bgBlur: 6,
      panelAlpha: 64,
      bgDim: 22,
      bgFit: "cover",
      bgPaused: false
    };
  }

  function readStore(key) {
    try {
      if (window.AetherStore && typeof window.AetherStore.get === "function") {
        var v = window.AetherStore.get(key);
        if (v !== null && v !== undefined) return v;
      }
    } catch (e1) {}
    try { return localStorage.getItem(key); } catch (e2) { return null; }
  }

  function writeStore(key, val) {
    try {
      if (window.AetherStore && typeof window.AetherStore.set === "function") {
        window.AetherStore.set(key, val);
        return;
      }
    } catch (e1) {}
    try { localStorage.setItem(key, val); } catch (e2) {}
  }

  function loadPrefs() {
    var def = defaultPrefs();
    try {
      var p = JSON.parse(readStore(KEY_PREFS) || "{}");
      var out = {};
      for (var k in def) {
        out[k] = (p[k] !== undefined && p[k] !== null) ? p[k] : def[k];
      }
      if (!p || p.visionDefaultApplied !== true) {
        out.surfaceTheme = "vision_warm";
        out.theme = "iridescent";
        out.customAccent = "#C7B8FF";
        out.corners = "round";
        out.panelAlpha = 64;
        out.bgOpacity = 88;
        out.bgDim = 22;
        out.glassBlur = true;
        out.visionDefaultApplied = true;
        try { writeStore(KEY_PREFS, JSON.stringify(out)); } catch (eMig) {}
      }
      var cleanOrder = [];
      if (Array.isArray(out.tabOrder)) {
        out.tabOrder.forEach(function (id) {
          if (WORKSPACE_DEFAULT_ORDER.indexOf(id) !== -1 && cleanOrder.indexOf(id) === -1) {
            cleanOrder.push(id);
          }
        });
      }
      WORKSPACE_DEFAULT_ORDER.forEach(function (id) {
        if (cleanOrder.indexOf(id) === -1) cleanOrder.push(id);
      });
      out.tabOrder = cleanOrder;

      var resolvedLast = resolveLegacyTabId(out.lastTab) || cleanOrder[0];
      out.lastTab = resolvedLast;
      out.lastWorkspaceTab = (WORKSPACE_DEFAULT_ORDER.indexOf(out.lastWorkspaceTab) !== -1)
        ? out.lastWorkspaceTab
        : (isAiSubTab(resolvedLast) ? cleanOrder[0] : resolvedLast);
      out.lastAiTab = (AI_SUB_ORDER.indexOf(out.lastAiTab) !== -1)
        ? out.lastAiTab
        : (isAiSubTab(resolvedLast) ? resolvedLast : "video_ai");
      out.lastMainTab = (out.lastMainTab === "ai" || out.lastMainTab === "assets")
        ? out.lastMainTab
        : (isAiSubTab(resolvedLast) ? "ai" : (resolvedLast === "assets" ? "assets" : "workspace"));
      return out;
    } catch (e) { return def; }
  }

  function loadCurves() {
    try {
      var raw = JSON.parse(readStore(KEY_CURVES) || "[]");
      if (!Array.isArray(raw)) return [];
      return raw.map(function (c, idx) {
        return {
          id: c.id || ("custom_" + idx + "_" + String(c.name || "curve").replace(/\W+/g, "_")),
          name: c.name || ("Custom " + (idx + 1)),
          v: Array.isArray(c.v) ? c.v.slice(0, 4).map(Number) : [0.33, 0, 0.67, 1]
        };
      });
    } catch (e) { return []; }
  }

  function loadCurveLibs(legacyCurves) {
    try {
      var raw = JSON.parse(readStore(KEY_CURVE_LIBS) || "null");
      if (Array.isArray(raw)) {
        return raw.map(function (lib, li) {
          var curves = Array.isArray(lib && lib.curves) ? lib.curves : [];
          return {
            id: (lib && lib.id) ? String(lib.id) : ("lib_" + li + "_" + Date.now()),
            name: String((lib && lib.name) || ("Library " + (li + 1))).trim() || ("Library " + (li + 1)),
            collapsed: Boolean(lib && lib.collapsed),
            curves: curves.map(function (c, ci) {
              return {
                id: c.id || ("custom_" + li + "_" + ci + "_" + String(c.name || "curve").replace(/\W+/g, "_")),
                name: c.name || ("Custom " + (ci + 1)),
                v: Array.isArray(c.v) ? c.v.slice(0, 4).map(Number) : [0.33, 0, 0.67, 1]
              };
            })
          };
        });
      }
    } catch (e) {}
    if (Array.isArray(legacyCurves) && legacyCurves.length) {
      return [{
        id: "lib_custom",
        name: "Custom",
        collapsed: false,
        curves: legacyCurves
      }];
    }
    return [];
  }

  function flattenCustomCurves(libs) {
    var out = [];
    (libs || []).forEach(function (lib) {
      (lib.curves || []).forEach(function (c) { out.push(c); });
    });
    return out;
  }

  function loadCurveFavs() {
    try {
      var raw = JSON.parse(readStore(KEY_CURVE_FAVS) || "null");
      if (Array.isArray(raw)) return raw;
    } catch (e) {}
    return ["ease_io", "linear", "bounce", "elastic", "back_in", "back_out"];
  }

  function loadCurveOpts() {
    try {
      var raw = JSON.parse(readStore(KEY_CURVE_OPTS) || "{}");
      var rawGs = Number(raw.gridStep);
      var gs = Math.max(0.05, Math.min(0.50, (isFinite(rawGs) && rawGs > 0) ? rawGs : 0.25));
      return {
        interp: raw.interp || "bezier",
        autoHandle: Boolean(raw.autoHandle),
        lockHandles: Boolean(raw.lockHandles),
        optsCollapsed: Boolean(raw.optsCollapsed),
        commonCollapsed: Boolean(raw.commonCollapsed),
        commonOrder: Array.isArray(raw.commonOrder) ? raw.commonOrder.map(String) : [],
        libOrder: Array.isArray(raw.libOrder) ? raw.libOrder.map(String) : [],
        gridStep: Number((Math.round(gs / 0.05) * 0.05).toFixed(2))
      };
    } catch (e) {
      return { interp: "bezier", autoHandle: false, lockHandles: false, optsCollapsed: false, commonCollapsed: false, commonOrder: [], libOrder: [], gridStep: 0.25 };
    }
  }

  var initialLegacyCurves = loadCurves();
  var initialCurveLibs = loadCurveLibs(initialLegacyCurves);
  var initialOpenLib = initialCurveLibs.find(function (l) { return !l.collapsed; }) || null;
  var initialLastLib = initialOpenLib || initialCurveLibs[0] || null;

  var state = {
    prefs: loadPrefs(),
    activeMainTab: "workspace",
    activeTab: "layers",
    activeSubByMain: { workspace: "layers", ai: "video_ai", assets: "assets" },
    activeAnchorDoor: "anchor",
    shiftHeld: false,
    shiftLocked: false,
    applyMode: "influence",
    favFilter: false,
    openedLibId: null,
    activeLibId: initialOpenLib ? initialOpenLib.id : "",
    lastLibId: initialLastLib ? initialLastLib.id : "",
    curveLibs: initialCurveLibs,
    customCurves: flattenCustomCurves(initialCurveLibs),
    curveFavs: loadCurveFavs(),
    curveOpts: loadCurveOpts(),
    modalMode: "save-curve",
    modalEditIndex: -1,
    modalTargetLibId: "",
    modalEditCurveId: "",
    dfSmallMov: true,
    dfAiMode: false,
    dfSubjectPt: null,  // null | { x, y } normalized 0..1 comp space
    dfSubjectROI: null, // null | { x0, y0, x1, y1 } normalized 0..1 comp space
    dfRunning: false,
    dfAbort: false,
    bgSessionUrl: "" // non-persistent fallback object URL if no disk path
  };
  state.activeSubByMain.workspace = state.prefs.startTabMode === "last"
    ? state.prefs.lastWorkspaceTab
    : state.prefs.tabOrder[0];
  state.activeSubByMain.ai = state.prefs.startTabMode === "last"
    ? state.prefs.lastAiTab
    : AI_SUB_ORDER[0];
  if (state.prefs.startTabMode === "last" && TAB_LABELS[state.prefs.lastTab]) {
    state.activeTab = state.prefs.lastTab;
    state.activeMainTab = mainForSubTab(state.activeTab);
    state.activeSubByMain[state.activeMainTab] = state.activeTab;
  } else {
    state.activeMainTab = "workspace";
    state.activeTab = state.prefs.tabOrder[0];
  }

  function savePrefs() { writeStore(KEY_PREFS, JSON.stringify(state.prefs)); }
  function saveCurves() {
    state.customCurves = flattenCustomCurves(state.curveLibs);
    writeStore(KEY_CURVE_LIBS, JSON.stringify(state.curveLibs));
    writeStore(KEY_CURVES, JSON.stringify(state.customCurves));
  }
  function saveCurveFavs() { writeStore(KEY_CURVE_FAVS, JSON.stringify(state.curveFavs)); }
  function saveCurveOpts() { writeStore(KEY_CURVE_OPTS, JSON.stringify(state.curveOpts)); }

  function contrastFgForHex(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return "#0D0D0E";
    var r = parseInt(m[1].substr(0, 2), 16);
    var g = parseInt(m[1].substr(2, 2), 16);
    var b = parseInt(m[1].substr(4, 2), 16);
    var lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum > 0.62 ? "#0D0D0E" : "#F5F3EE";
  }

  function deriveTriToneFromHex(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return { mid: "#F5C6EC", end: "#FFD8B8" };
    var r = parseInt(m[1].substr(0, 2), 16);
    var g = parseInt(m[1].substr(2, 2), 16);
    var b = parseInt(m[1].substr(4, 2), 16);
    var lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    function mix(tr, tg, tb, t) {
      var nr = Math.round(r + (tr - r) * t);
      var ng = Math.round(g + (tg - g) * t);
      var nb = Math.round(b + (tb - b) * t);
      return "#" + ((1 << 24) + (nr << 16) + (ng << 8) + nb).toString(16).slice(1).toUpperCase();
    }
    if (lum <= 0.62) {
      return {
        mid: mix(56, 30, 96, 0.24),
        end: mix(28, 16, 54, 0.44)
      };
    }
    return {
      mid: mix(245, 198, 236, 0.45),
      end: mix(255, 216, 184, 0.62)
    };
  }

  function syncRangeTrack(el) {
    if (!el || el.type !== "range") return;
    var min = parseFloat(el.min); if (!isFinite(min)) min = 0;
    var max = parseFloat(el.max); if (!isFinite(max) || max <= min) max = 100;
    var val = parseFloat(el.value); if (!isFinite(val)) val = min;
    var pct = Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
    el.style.setProperty("--rng-pct", pct.toFixed(1) + "%");
  }

  function syncAllRangeTracks() {
    document.querySelectorAll('input[type="range"]').forEach(syncRangeTrack);
  }

  document.addEventListener("input", function (e) {
    if (e.target && e.target.type === "range") syncRangeTrack(e.target);
  });

  function toFileUrl(p) {
    var str = String(p || "");
    if (!str) return "";
    if (/^(file:|blob:|data:|https?:)/i.test(str)) return str;
    var norm = str.replace(/\\/g, "/");
    if (norm[0] !== "/") norm = "/" + norm;
    return "file://" + encodeURI(norm).replace(/#/g, "%23").replace(/\?/g, "%3F");
  }

  function syncResponsiveShell(w, h) {
    var sh = document.getElementById("aether-shell");
    if (!sh) return false;
    var cw = w || sh.clientWidth || window.innerWidth || 0;
    var ch = h || sh.clientHeight || window.innerHeight || 0;
    var scaleNow = (state && state.prefs && state.prefs.scale) ? Number(state.prefs.scale) : 1;
    var isSpatial = cw >= 235;
    var isRailXs = isSpatial && cw < 420;
    var isBento2Col = cw >= 580;
    var railReserve = 0;
    var contentW = Math.max(0, cw - railReserve);
    var effW = contentW / (scaleNow > 0 ? scaleNow : 1);
    var prefIconsOnly = Boolean(state && state.prefs && state.prefs.btnMode === "icons");
    var isAdapt = effW < 365;
    var isIconMode = prefIconsOnly || (effW < 290);
    var changed = (sh.classList.contains("is-spatial-rail") !== isSpatial)
      || (sh.classList.contains("is-rail-xs") !== isRailXs)
      || (sh.classList.contains("is-bento-2col") !== isBento2Col)
      || (sh.classList.contains("is-adapt-fluid") !== isAdapt)
      || (sh.classList.contains("is-icon-mode") !== isIconMode)
      || (sh.classList.contains("is-icon-only-pref") !== prefIconsOnly);
    sh.classList.toggle("is-tight", effW < 215);
    sh.classList.toggle("is-narrow", effW < 245);
    sh.classList.toggle("is-adapt-fluid", isAdapt);
    sh.classList.toggle("is-icon-mode", isIconMode);
    sh.classList.toggle("is-icon-only-pref", prefIconsOnly);
    sh.classList.toggle("is-wide", cw >= 460);
    sh.classList.toggle("is-xl", cw >= 660);
    sh.classList.toggle("is-spatial-rail", isSpatial);
    sh.classList.toggle("is-rail-xs", isRailXs);
    sh.classList.toggle("is-bento-2col", isBento2Col);
    sh.classList.toggle("is-short", ch > 0 && ch < 500);
    var autoFit = effW < 285
      ? Math.max(0.84, effW / 285)
      : 1;
    document.documentElement.style.setProperty("--panel-fit", autoFit.toFixed(3));
    return changed;
  }

  // Status Toast
  var statusBar = document.getElementById("status-bar");
  var statusText = document.getElementById("status-text");
  var statusTimer = null;

  function setStatus(msg, type) {
    statusBar.className = "status-bar " + (type || "ok");
    statusText.textContent = msg;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(function () { statusBar.className = "status-bar"; }, 4200);
  }
  window._aetherSetStatus = setStatus;

  var _jsxPath = null;
  var _jsxMtime = 0;
  try { _jsxMtime = sessionStorage.getItem("aether_jsx_sig_v1") || 0; } catch (eJsxS) {}
  function ensureFreshJSX(cb) {
    try {
      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!req || !window.__adobe_cep__ || typeof window.__adobe_cep__.getSystemPath !== "function") {
        return cb();
      }
      if (!_jsxPath) {
        var pathMod = req("path");
        _jsxPath = pathMod.join(window.__adobe_cep__.getSystemPath("extension"), "host", "index.jsx");
      }
      var fsMod = req("fs");
      var st = fsMod.statSync(_jsxPath);
      var sig = (st.mtime ? st.mtime.getTime() : 0) + ":" + (st.size || 0);
      if (sig !== _jsxMtime) {
        _jsxMtime = sig;
        try { sessionStorage.setItem("aether_jsx_sig_v1", sig); } catch (eJsxW) {}
        var normPath = _jsxPath.replace(/\\/g, "/");
        return cs.evalScript('$.evalFile("' + esc(normPath) + '")', function () { cb(); });
      }
    } catch (e) {}
    cb();
  }

  function runJSX(code, onSuccess, onFail, silent) {
    ensureFreshJSX(function () {
      cs.evalScript(code, function (raw) {
        try {
          var res = JSON.parse(raw);
          if (res.ok) {
            if (res.msg && !silent) setStatus(res.msg, "ok");
            if (onSuccess) onSuccess(res.data);
          } else {
            if (!silent) setStatus(res.msg || "Operation failed", "warn");
            if (onFail) onFail(res.msg);
          }
        } catch (e) {
          if (!silent) setStatus("Host error: " + (raw || e.message), "error");
          if (onFail) onFail(raw || e.message);
        }
      });
    });
  }

  function esc(s) {
    return String(s || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  }

  var bgImgEl = document.getElementById("aether-bg-img");
  var bgVideoEl = document.getElementById("aether-bg-video");
  var lastBgAppliedKey = "";
  var perfAiBusyJobs = {};

  function isAnyAiBusy() {
    for (var k in perfAiBusyJobs) {
      if (Object.prototype.hasOwnProperty.call(perfAiBusyJobs, k) && perfAiBusyJobs[k]) return true;
    }
    return false;
  }

  function syncPerfPauseState() {
    var sh = document.getElementById("aether-shell");
    var isHidden = typeof document !== "undefined" && Boolean(document.hidden);
    var shouldPause = isHidden;
    if (sh) sh.classList.toggle("is-perf-paused", shouldPause);
    if (bgVideoEl && state && state.prefs && state.prefs.bgType === "video" && bgVideoEl.getAttribute("src")) {
      if (shouldPause || state.prefs.bgPaused) {
        try { if (!bgVideoEl.paused) bgVideoEl.pause(); } catch (eVp) {}
      } else {
        try {
          var prRes = bgVideoEl.play();
          if (prRes && prRes.catch) prRes.catch(function () {});
        } catch (eVr) {}
      }
    }
  }

  function setPerfAiBusy(jobKey, active) {
    var wasBusy = isAnyAiBusy();
    if (active) perfAiBusyJobs[jobKey] = true;
    else delete perfAiBusyJobs[jobKey];
    syncPerfPauseState();
    if (window.AetherQueue && (jobKey === "df" || jobKey === "roto" || jobKey === "vocal" || jobKey === "text")) {
      var toolNames = {
        df: "DEAD FRAME",
        roto: "SMART ROTO",
        vocal: "AUDIO AI",
        text: "TEXT AI"
      };
      if (active) {
        window.AetherQueue.trackExternalStart(jobKey, toolNames[jobKey] || String(jobKey).toUpperCase(), (toolNames[jobKey] || jobKey) + " Job");
      } else {
        window.AetherQueue.trackExternalDone(jobKey, true, "Finished");
      }
    }
    if (wasBusy && !isAnyAiBusy() && typeof isCompToolsVisible === "function" && isCompToolsVisible()) {
      compWatchIdleMs = 450;
      if (typeof scheduleCompWatch === "function") scheduleCompWatch(120);
    }
  }

  function stopBgVideo() {
    try { bgVideoEl.pause(); } catch (e) {}
    if (bgVideoEl.getAttribute("src")) {
      bgVideoEl.removeAttribute("src");
      try { bgVideoEl.load(); } catch (e2) {}
    }
    bgVideoEl.style.display = "none";
  }

  function applyBackgroundVisuals() {
    var root = document.documentElement.style;
    var sh = document.getElementById("aether-shell");
    var p = state.prefs;
    var activeUrl = p.bgPath ? toFileUrl(p.bgPath) : state.bgSessionUrl;
    var hasBg = Boolean(activeUrl && (p.bgType === "image" || p.bgType === "video"));

    sh.classList.toggle("has-custom-bg", hasBg);
    var alphaVal = Math.max(0.2, Math.min(0.96, (Number(p.panelAlpha) || 64) / 100));
    root.setProperty("--panel-alpha", String(alphaVal));

    var blurPx = Math.max(0, Math.min(32, Number(p.bgBlur) || 0));
    var overscan = blurPx > 0 ? (1 + blurPx * 0.0055).toFixed(3) : "1";
    root.setProperty("--bg-opacity", String(Math.max(0.05, Math.min(1, (Number(p.bgOpacity) || 85) / 100))));
    root.setProperty("--bg-blur", blurPx + "px");
    root.setProperty("--bg-overscan", overscan);
    root.setProperty("--bg-dim", String(Math.max(0, Math.min(0.85, (Number(p.bgDim) || 0) / 100))));
    root.setProperty("--bg-fit", p.bgFit === "contain" ? "contain" : "cover");

    var mediaKey = hasBg ? (p.bgType + "|" + activeUrl) : "";
    var bootKey = (typeof window !== "undefined" && window.__aetherBootBgKey) ? window.__aetherBootBgKey : "";
    if (hasBg && p.bgPath && bootKey === (p.bgType + "|" + p.bgPath)) {
      window.__aetherBootBgKey = "";
      if (window.__aetherBootBgBlobUrl) {
        if (state.bgSessionUrl && state.bgSessionUrl.indexOf("blob:") === 0 && state.bgSessionUrl !== window.__aetherBootBgBlobUrl) {
          try { URL.revokeObjectURL(state.bgSessionUrl); } catch (eRev) {}
        }
        state.bgSessionUrl = window.__aetherBootBgBlobUrl;
        window.__aetherBootBgBlobUrl = "";
      }
      lastBgAppliedKey = mediaKey;
    } else if (mediaKey !== lastBgAppliedKey) {
      lastBgAppliedKey = mediaKey;
      if (!hasBg) {
        bgImgEl.removeAttribute("src");
        bgImgEl.style.display = "none";
        stopBgVideo();
      } else if (p.bgType === "image") {
        stopBgVideo();
        var imgSrcUrl = activeUrl;
        if (p.bgPath && isGifPath(p.bgPath)) {
          var blobGif = createGifBlobUrl(p.bgPath);
          if (blobGif) {
            if (state.bgSessionUrl && state.bgSessionUrl.indexOf("blob:") === 0) {
              try { URL.revokeObjectURL(state.bgSessionUrl); } catch (eRev2) {}
            }
            state.bgSessionUrl = blobGif;
            imgSrcUrl = blobGif;
          }
        }
        bgImgEl.src = imgSrcUrl;
        bgImgEl.style.display = "block";
      } else if (p.bgType === "video") {
        bgImgEl.removeAttribute("src");
        bgImgEl.style.display = "none";
        bgVideoEl.muted = true;
        bgVideoEl.loop = true;
        bgVideoEl.src = activeUrl;
        bgVideoEl.style.display = "block";
        if (!p.bgPaused && !(typeof document !== "undefined" && document.hidden) && !isAnyAiBusy()) {
          var pr = bgVideoEl.play();
          if (pr && pr.catch) pr.catch(function () {});
        }
      }
    } else if (hasBg && p.bgType === "video") {
      syncPerfPauseState();
    }
    syncPerfPauseState();
  }

  bgImgEl.addEventListener("error", function () {
    if (!lastBgAppliedKey) return;
    setStatus("Background image missing or unreadable — reset to solid.", "warn");
    state.prefs.bgPath = "";
    state.prefs.bgName = "";
    state.prefs.bgType = "";
    state.bgSessionUrl = "";
    savePrefs();
    applyBackgroundVisuals();
    if (settingsOverlay && settingsOverlay.classList.contains("open")) renderSettingsUI();
  });

  bgVideoEl.addEventListener("error", function () {
    if (!lastBgAppliedKey) return;
    setStatus("Video codec unsupported by panel — try H.264 .mp4 or .webm.", "warn");
    state.prefs.bgPath = "";
    state.prefs.bgName = "";
    state.prefs.bgType = "";
    state.bgSessionUrl = "";
    savePrefs();
    applyBackgroundVisuals();
    if (settingsOverlay && settingsOverlay.classList.contains("open")) renderSettingsUI();
  });

  // Apply Theme, Surface, Scale, Corners & Background
  var lastRenderedIconStyle = null;
  function isGreenishAccent(themeId, hex) {
    if (themeId === "lime") return true;
    var m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || "");
    if (!m) return false;
    var r = parseInt(m[1], 16), g = parseInt(m[2], 16), b = parseInt(m[3], 16);
    return g >= 110 && g > r * 1.12 && g > b * 1.12;
  }

  function applyPrefs() {
    var root = document.documentElement.style;
    var p = state.prefs;

    var surf = SURFACE_THEMES.filter(function (x) { return x.id === p.surfaceTheme; })[0];
    if (!surf) {
      p.surfaceTheme = "obsidian";
      surf = SURFACE_THEMES[2];
    }
    root.setProperty("--rgb-bg", surf.bg);
    root.setProperty("--rgb-surface", surf.s1);
    root.setProperty("--rgb-surface-2", surf.s2);
    root.setProperty("--rgb-surface-3", surf.s3);
    root.setProperty("--rgb-well", surf.well);
    root.setProperty("--ivory", surf.ivory);
    root.setProperty("--text-dim", surf.dim);
    root.setProperty("--text-muted", surf.muted);

    var activeAccent = "#C7B8FF";
    var accentMid = "#F5C6EC";
    var accentEnd = "#FFD8B8";
    if (p.theme === "custom") {
      activeAccent = p.customAccent || "#C7B8FF";
      var tri = deriveTriToneFromHex(activeAccent);
      accentMid = tri.mid;
      accentEnd = tri.end;
      root.setProperty("--accent", activeAccent);
      root.setProperty("--accent-mid", accentMid);
      root.setProperty("--accent-end", accentEnd);
      root.setProperty("--accent-fg", contrastFgForHex(activeAccent));
    } else {
      var t = THEMES.filter(function (x) { return x.id === p.theme; })[0] || THEMES[0];
      activeAccent = t.accent;
      accentMid = t.mid || t.accent;
      accentEnd = t.end || t.accent;
      root.setProperty("--accent", activeAccent);
      root.setProperty("--accent-mid", accentMid);
      root.setProperty("--accent-end", accentEnd);
      root.setProperty("--accent-fg", t.fg);
    }
    var mHex = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(activeAccent);
    if (mHex) {
      var ar = parseInt(mHex[1], 16), ag = parseInt(mHex[2], 16), ab = parseInt(mHex[3], 16);
      root.setProperty("--accent-rgb", ar + ", " + ag + ", " + ab);
      root.setProperty("--accent-soft", "rgba(" + ar + "," + ag + "," + ab + ",0.22)");
      root.setProperty("--accent-glow", "rgba(" + ar + "," + ag + "," + ab + ",0.36)");
    }
    var mEndHex = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(accentEnd);
    if (mEndHex) {
      root.setProperty("--accent-end-rgb", parseInt(mEndHex[1], 16) + ", " + parseInt(mEndHex[2], 16) + ", " + parseInt(mEndHex[3], 16));
    }

    root.setProperty("--ui-scale", String(p.scale || 1));

    var rMap = { sharp: ["8px", "6px", "6px"], standard: ["16px", "12px", "12px"], round: ["24px", "18px", "16px"] };
    var rad = rMap[p.corners] || rMap.round;
    root.setProperty("--r-card", rad[0]);
    root.setProperty("--r-btn", rad[1]);
    root.setProperty("--r-tile", rad[2]);

    var sh = document.getElementById("aether-shell");
    if (sh) {
      sh.classList.toggle("is-compact", Boolean(p.compact));
      sh.classList.toggle("is-light-theme", surf.id === "light");
      sh.classList.toggle("is-green-theme", isGreenishAccent(p.theme, activeAccent));
      var useGlass = p.glassBlur !== false;
      sh.classList.toggle("cos-glass", useGlass);
      sh.classList.toggle("is-glass-off", !useGlass);
    }

    applyBackgroundVisuals();
    syncAllRangeTracks();
    if (typeof renderCompWidget === "function") renderCompWidget();
    var scaleChangedMode = syncResponsiveShell();
    if (scaleChangedMode) {
      positionTabIndicator(true);
      requestAnimationFrame(function () { positionTabIndicator(true); });
    }

    if (lastRenderedIconStyle !== p.iconStyle) {
      lastRenderedIconStyle = p.iconStyle;
      renderAllIcons();
      if (typeof library !== "undefined" && library && library.renderGrid) library.renderGrid();
    }

    if (typeof bezier !== "undefined" && bezier) {
      if (typeof bezier.invalidateAccent === "function") bezier.invalidateAccent();
      bezier.draw();
    }
    if (typeof audio !== "undefined" && audio) audio.draw();
    if (typeof library !== "undefined" && library && library.redrawWaves) library.redrawWaves();
    if (typeof drawDFPreview === "function") drawDFPreview();
  }

  // Shift Tracking (Live keyboard + clickable sticky toggle)
  function isShiftActive(e) {
    return Boolean((e && e.shiftKey) || state.shiftHeld || state.shiftLocked);
  }

  function syncShiftUI() {
    var active = state.shiftHeld || state.shiftLocked;
    var fixedShift = document.getElementById("shift-indicator-fixed");
    if (fixedShift) fixedShift.classList.toggle("is-active", active);
    var parentStat = document.getElementById("create-parent-status");
    if (parentStat) parentStat.classList.toggle("is-off", active);
    document.getElementById("btn-rename").classList.toggle("is-fx-mode", active);
    var preBtn = document.getElementById("btn-precomp");
    var preSub = document.getElementById("precomp-sub");
    if (preBtn) preBtn.classList.toggle("is-group-mode", active);
    if (preSub) preSub.textContent = active ? "⇧ Group All · Trim" : "Individual · Trim";
    var fitSub = document.getElementById("fit-comp-sub");
    if (fitSub) fitSub.textContent = active ? "⇧ Contain · Uniform" : "Fill comp · Uniform";
    var dupSub = document.getElementById("comp-dup-sub");
    if (dupSub) dupSub.textContent = active ? "⇧ True independent" : "Duplicate precomp";
  }

  window.addEventListener("keydown", function (e) {
    if (e.key === "Shift") { state.shiftHeld = true; syncShiftUI(); }
    if (e.key === "Escape") { closeCurveModal(); closeSettings(); }
  });
  window.addEventListener("keyup", function (e) {
    if (e.key === "Shift") { state.shiftHeld = false; syncShiftUI(); }
  });
  window.addEventListener("blur", function () {
    state.shiftHeld = false; syncShiftUI();
  });

  var fixedShiftBtn = document.getElementById("shift-indicator-fixed");
  if (fixedShiftBtn) {
    fixedShiftBtn.style.pointerEvents = "auto";
    fixedShiftBtn.addEventListener("click", function () {
      state.shiftLocked = !state.shiftLocked;
      syncShiftUI();
    });
  }

  // Dynamic Main Tabs + Sub-Tabs with Living Flow Gliding Pills
  var renderedTabOrderKey = "";

  function positionGlidingPill(navEl, pillEl, activeSelector, instant) {
    if (!navEl || !pillEl) return;
    var activeBtn = navEl.querySelector(activeSelector);
    if (activeBtn && activeBtn.offsetWidth > 0) {
      if (instant) pillEl.style.transition = "none";
      pillEl.style.width = activeBtn.offsetWidth + "px";
      pillEl.style.transform = "translate3d(" + activeBtn.offsetLeft + "px, 0, 0)";
      navEl.classList.add("has-pill");
      if (instant) {
        void pillEl.offsetWidth;
        pillEl.style.transition = "";
      }
    } else {
      navEl.classList.remove("has-pill");
    }
  }

  function positionTabIndicator(instantAll) {
    var snap = Boolean(instantAll);
    positionGlidingPill(
      document.getElementById("main-nav"),
      document.getElementById("main-nav-pill"),
      ".main-tab.active",
      snap
    );
    positionGlidingPill(
      document.getElementById("seg-nav"),
      document.getElementById("seg-nav-pill"),
      ".nav-tab.active",
      snap
    );
    positionGlidingPill(
      document.getElementById("ap-switch-nav"),
      document.getElementById("ap-switch-pill"),
      ".ap-switch-tab.active",
      snap
    );
  }

  function parseCssRgb(colorStr, fallback) {
    var s = String(colorStr || "").trim();
    if (s.charAt(0) === "#") {
      var hex = s.slice(1);
      if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
      if (hex.length === 6) {
        return [
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16)
        ];
      }
    }
    var m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (m) return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
    return fallback;
  }

  function lerpRgbCss(c0, c1, t) {
    var r = Math.round(c0[0] + (c1[0] - c0[0]) * t);
    var g = Math.round(c0[1] + (c1[1] - c0[1]) * t);
    var b = Math.round(c0[2] + (c1[2] - c0[2]) * t);
    return "rgb(" + r + "," + g + "," + b + ")";
  }

  function bindDraggableSlider(opts) {
    var navEl = opts.navEl;
    var pillEl = opts.pillEl;
    if (!navEl || !pillEl || navEl._hasDragSlider) return;
    navEl._hasDragSlider = true;

    navEl.addEventListener("click", function (e) {
      if (navEl._suppressClickUntil && performance.now() < navEl._suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    navEl.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      var btns = Array.prototype.slice.call(navEl.querySelectorAll(opts.itemSelector)).filter(function (b) {
        return b.offsetWidth > 0;
      });
      if (btns.length < 2) return;

      var activeIdx = 0;
      for (var k = 0; k < btns.length; k++) {
        if (btns[k].classList.contains("active")) { activeIdx = k; break; }
      }

      var cs = getComputedStyle(document.documentElement);
      var dimRgb = parseCssRgb(cs.getPropertyValue("--text-dim"), [171, 169, 163]);
      var activeRgb = opts.getActiveRgb ? opts.getActiveRgb(cs) : [245, 243, 238];

      var startX = e.clientX;
      var lastX = startX;
      var lastTime = performance.now();
      var vx = 0;
      var isDragging = false;
      var pillStartLeft = btns[activeIdx].offsetLeft;
      var minLeft = btns[0].offsetLeft;
      var maxLeft = btns[btns.length - 1].offsetLeft;
      var currentLeft = pillStartLeft;
      var currentWidth = btns[activeIdx].offsetWidth;

      function onMove(ev) {
        var dx = ev.clientX - startX;
        if (!isDragging) {
          if (Math.abs(dx) < 4) return;
          isDragging = true;
          navEl.classList.add("is-dragging");
          navEl.classList.add("has-pill");
          if (navEl.setPointerCapture) {
            try { navEl.setPointerCapture(e.pointerId); } catch (_) {}
          }
        }

        var now = performance.now();
        var dt = Math.max(1, now - lastTime);
        vx = (ev.clientX - lastX) / dt;
        lastX = ev.clientX;
        lastTime = now;

        var rawLeft = pillStartLeft + dx;
        var clampedLeft = rawLeft;
        if (rawLeft < minLeft) clampedLeft = minLeft - Math.min(8, (minLeft - rawLeft) * 0.22);
        else if (rawLeft > maxLeft) clampedLeft = maxLeft + Math.min(8, (rawLeft - maxLeft) * 0.22);

        var segIdx = 0;
        for (var i = 0; i < btns.length - 1; i++) {
          if (clampedLeft >= btns[i].offsetLeft || i === 0) segIdx = i;
        }
        var b0 = btns[segIdx];
        var b1 = btns[Math.min(btns.length - 1, segIdx + 1)];
        var span = Math.max(1, b1.offsetLeft - b0.offsetLeft);
        var localT = Math.max(0, Math.min(1, (clampedLeft - b0.offsetLeft) / span));
        var interpWidth = b0.offsetWidth + (b1.offsetWidth - b0.offsetWidth) * localT;
        var stretch = Math.min(6, Math.abs(vx) * 2.5) + Math.sin(localT * Math.PI) * 3;

        currentLeft = clampedLeft;
        currentWidth = interpWidth;
        pillEl.style.width = (interpWidth + stretch).toFixed(2) + "px";
        pillEl.style.transform = "translate3d(" + (clampedLeft - stretch * 0.5).toFixed(2) + "px, 0, 0)";

        var pillCenter = clampedLeft + interpWidth * 0.5;
        var nearestIdx = 0;
        var bestDist = Infinity;
        for (var j = 0; j < btns.length; j++) {
          var c = btns[j].offsetLeft + btns[j].offsetWidth * 0.5;
          var d = Math.abs(pillCenter - c);
          if (d < bestDist) { bestDist = d; nearestIdx = j; }
        }
        for (var m = 0; m < btns.length; m++) {
          var btnCenter = btns[m].offsetLeft + btns[m].offsetWidth * 0.5;
          var dist = Math.abs(pillCenter - btnCenter);
          var prox = Math.max(0, 1 - dist / Math.max(24, span));
          var nudge = Math.max(-2.5, Math.min(2.5, (pillCenter - btnCenter) * 0.035)) * prox;
          btns[m].style.color = lerpRgbCss(dimRgb, activeRgb, prox);
          btns[m].style.transform = "translate3d(" + nudge.toFixed(2) + "px, " + (-prox * 0.6).toFixed(2) + "px, 0) scale(" + (0.975 + prox * 0.065).toFixed(4) + ")";
          btns[m].style.opacity = (0.78 + prox * 0.22).toFixed(3);
        }

        if (opts.onScrub) {
          var overall = Math.max(0, Math.min(1, (segIdx + localT) / (btns.length - 1)));
          opts.onScrub({
            progress: overall,
            segIdx: segIdx,
            localT: localT,
            clampedLeft: clampedLeft,
            minLeft: minLeft,
            maxLeft: maxLeft,
            startLeft: pillStartLeft,
            activeIdx: activeIdx,
            btns: btns
          });
        }
      }

      function onEnd() {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        if (navEl.releasePointerCapture) {
          try { navEl.releasePointerCapture(e.pointerId); } catch (_) {}
        }
        if (!isDragging) return;

        navEl.classList.remove("is-dragging");
        navEl._suppressClickUntil = performance.now() + 90;
        for (var r = 0; r < btns.length; r++) {
          btns[r].style.color = "";
          btns[r].style.transform = "";
          btns[r].style.opacity = "";
        }

        var projectedCenter = currentLeft + currentWidth * 0.5 + vx * 90;
        var targetIdx = 0;
        var bestDist = Infinity;
        for (var j = 0; j < btns.length; j++) {
          var c = btns[j].offsetLeft + btns[j].offsetWidth * 0.5;
          var d = Math.abs(projectedCenter - c);
          if (d < bestDist) { bestDist = d; targetIdx = j; }
        }

        if (opts.onCommit) {
          opts.onCommit(btns[targetIdx], targetIdx, { fromDrag: true });
        } else if (opts.onScrub) {
          opts.onScrub(null);
        }
        if (opts.onScrub && opts.clearAfterCommit !== false && opts.onCommit) {
          opts.onScrub(null);
        }
        positionTabIndicator(false);
      }

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    });
  }

  var _dragPreviews = [];
  var _tabHandoffTimer = 0;
  var _lastScrubInfo = null;

  function clearDragPreviews() {
    for (var i = 0; i < _dragPreviews.length; i++) {
      var el = _dragPreviews[i];
      el.classList.remove("is-drag-preview");
      el.style.transition = "";
      el.style.opacity = "";
      el.style.transform = "";
      el.style.top = "";
      el.style.left = "";
      el.style.right = "";
      el.style.height = "";
      el.style.minHeight = "";
    }
    _dragPreviews = [];
    document.querySelectorAll("#tab-ai .ai-cat-pane").forEach(function (pane) {
      pane.classList.remove("is-drag-preview");
      pane.style.transition = "";
      pane.style.opacity = "";
      pane.style.transform = "";
    });
    var aiTabEl = document.getElementById("tab-ai");
    if (aiTabEl) aiTabEl._aiScrubSynced = false;
    var pb = document.querySelector(".panel-body");
    if (pb) pb.classList.remove("is-scrubbing");
  }

  function syncAiCategoryView(subId) {
    var aiCat = aiCatForSubId(subId);
    document.querySelectorAll("#tab-ai [data-aicat]").forEach(function (mod) {
      mod.style.display = mod.getAttribute("data-aicat") === aiCat ? "" : "none";
    });
  }

  function resolvePanelForSubId(subId) {
    if (!subId) return null;
    if (isAiSubTab(subId)) return document.getElementById("tab-ai");
    return document.getElementById("tab-" + subId);
  }

  function resolveSubIdForMainBtn(btn) {
    var mainId = btn ? (btn.getAttribute("data-main") || "workspace") : "workspace";
    var subIds = getSubTabsForMain(mainId);
    var remembered = state.activeSubByMain[mainId];
    return (subIds.indexOf(remembered) !== -1) ? remembered : subIds[0];
  }

  function syncTabVisuals(subId) {
    if (subId === "motion" && typeof bezier !== "undefined" && bezier) bezier.resize();
    if (subId === "video_ai") {
      if (typeof drawDFPreview === "function") drawDFPreview();
      if (typeof window._drawRotoCanvas === "function") window._drawRotoCanvas();
    }
    if (subId === "audio_ai" && typeof audio !== "undefined" && audio) audio.resize();
    if (subId === "project" && typeof drawCompSubjectPreview === "function") drawCompSubjectPreview();
    if (subId === "text" && typeof window._txRefreshFonts === "function") window._txRefreshFonts(false);
    if (subId === "library" && typeof library !== "undefined" && library && library.onVisible) library.onVisible();
    if (subId === "export" && window.AetherExport) {
      setTimeout(function () {
        if (window.AetherExport.refreshCompInfo) window.AetherExport.refreshCompInfo();
        if (window.AetherExport.syncResumeBanner) window.AetherExport.syncResumeBanner();
      }, 360);
    }
  }

  function scrubPagerPanels(info, getSubIdFromBtn) {
    var activePanel = document.querySelector(".tab-panel.active");
    if (!activePanel) return;
    if (!info) {
      activePanel.style.transition = "";
      activePanel.style.opacity = "";
      activePanel.style.transform = "";
      _lastScrubInfo = null;
      clearDragPreviews();
      return;
    }

    _lastScrubInfo = info;
    activePanel.classList.remove("is-popping");
    var panelBody = activePanel.parentElement;
    if (panelBody) panelBody.classList.add("is-scrubbing");

    var btns = info.btns;
    var segIdx = info.segIdx;
    var t = info.localT;
    var leftSubId = getSubIdFromBtn(btns[segIdx]);
    var rightBtn = btns[Math.min(btns.length - 1, segIdx + 1)];
    var rightSubId = getSubIdFromBtn(rightBtn);

    var edgePx = 0;
    if (info.clampedLeft < info.minLeft) edgePx = (info.minLeft - info.clampedLeft) * 0.25;
    else if (info.clampedLeft > info.maxLeft) edgePx = (info.maxLeft - info.clampedLeft) * 0.25;
    var leftX = (edgePx > 0) ? (edgePx.toFixed(1) + "px") : ((-t * 102).toFixed(2) + "%");
    var rightX = (edgePx < 0) ? (edgePx.toFixed(1) + "px") : (((1 - t) * 102).toFixed(2) + "%");

    var leftPanel = resolvePanelForSubId(leftSubId);
    var rightPanel = (rightSubId !== leftSubId) ? resolvePanelForSubId(rightSubId) : null;
    if (!leftPanel || !rightPanel) {
      clearDragPreviews();
      return;
    }

    // Intra-tab scrubbing inside #tab-ai (Video A.I <-> Audio A.I panes)
    if (leftPanel === rightPanel && leftPanel.id === "tab-ai") {
      if (_dragPreviews.length) clearDragPreviews();
      if (panelBody) panelBody.classList.add("is-scrubbing");
      var lPane = leftPanel.querySelector('.ai-cat-pane[data-aicat="' + aiCatForSubId(leftSubId) + '"]');
      var rPane = leftPanel.querySelector('.ai-cat-pane[data-aicat="' + aiCatForSubId(rightSubId) + '"]');
      if (!lPane || !rPane || lPane === rPane) return;
      var activeCat = aiCatForSubId(state.activeTab);
      lPane.style.display = "";
      rPane.style.display = "";
      if (lPane.getAttribute("data-aicat") !== activeCat) lPane.classList.add("is-drag-preview");
      else lPane.classList.remove("is-drag-preview");
      if (rPane.getAttribute("data-aicat") !== activeCat) rPane.classList.add("is-drag-preview");
      else rPane.classList.remove("is-drag-preview");
      if (!leftPanel._aiScrubSynced) {
        leftPanel._aiScrubSynced = true;
        syncTabVisuals(leftSubId);
        syncTabVisuals(rightSubId);
      }
      lPane.style.transition = "none";
      lPane.style.opacity = (1 - t * 0.25).toFixed(3);
      lPane.style.transform = "translate3d(" + leftX + ", 0, 0)";
      rPane.style.transition = "none";
      rPane.style.opacity = (0.75 + t * 0.25).toFixed(3);
      rPane.style.transform = "translate3d(" + rightX + ", 0, 0)";
      return;
    }

    if (leftPanel === rightPanel) {
      clearDragPreviews();
      return;
    }

    var pbStyle = panelBody ? getComputedStyle(panelBody) : null;
    var pLeft = pbStyle ? pbStyle.paddingLeft : "10px";
    var pRight = pbStyle ? pbStyle.paddingRight : "10px";
    var pTopPx = pbStyle ? (parseFloat(pbStyle.paddingTop) || 10) : 10;
    var pBotPx = pbStyle ? (parseFloat(pbStyle.paddingBottom) || 10) : 10;
    var previewTop = (pTopPx + (panelBody ? panelBody.scrollTop : 0)) + "px";
    var previewMinH = Math.max(0, (panelBody ? panelBody.clientHeight : 0) - pTopPx - pBotPx) + "px";

    var wanted = [];
    if (leftPanel !== activePanel) wanted.push(leftPanel);
    if (rightPanel !== activePanel) wanted.push(rightPanel);

    var sameSet = wanted.length === _dragPreviews.length && wanted.every(function (el, idx) {
      return _dragPreviews[idx] === el;
    });
    if (!sameSet) {
      clearDragPreviews();
      if (panelBody) panelBody.classList.add("is-scrubbing");
      _dragPreviews = wanted;
      for (var w = 0; w < _dragPreviews.length; w++) {
        var pe = _dragPreviews[w];
        pe.classList.add("is-drag-preview");
        pe.style.top = previewTop;
        pe.style.left = pLeft;
        pe.style.right = pRight;
        if (pe.id === "tab-library" || pe.id === "tab-preview") {
          pe.style.height = previewMinH;
          pe.style.minHeight = previewMinH;
        } else if (pe.id === "tab-assets") {
          pe.style.height = "auto";
          pe.style.minHeight = "";
          var minHNum = parseFloat(previewMinH) || 0;
          if (pe.offsetHeight <= minHNum) {
            pe.style.height = previewMinH;
            pe.style.minHeight = previewMinH;
          } else {
            pe.style.height = "";
            pe.style.minHeight = previewMinH;
          }
        } else {
          pe.style.height = "";
          pe.style.minHeight = previewMinH;
        }
      }
      if (leftPanel !== activePanel) {
        if (isAiSubTab(leftSubId)) syncAiCategoryView(leftSubId);
        syncTabVisuals(leftSubId);
      }
      if (rightPanel !== activePanel) {
        if (isAiSubTab(rightSubId)) syncAiCategoryView(rightSubId);
        syncTabVisuals(rightSubId);
      }
    }

    if (activePanel !== leftPanel && activePanel !== rightPanel) {
      activePanel.style.transition = "none";
      activePanel.style.opacity = "0";
      activePanel.style.transform = "";
    }

    leftPanel.style.transition = "none";
    leftPanel.style.opacity = (1 - t * 0.25).toFixed(3);
    leftPanel.style.transform = "translate3d(" + leftX + ", 0, 0)";

    rightPanel.style.transition = "none";
    rightPanel.style.opacity = (0.75 + t * 0.25).toFixed(3);
    rightPanel.style.transform = "translate3d(" + rightX + ", 0, 0)";
  }

  function commitScrubbedTabSwitch(subId) {
    var targetPanel = resolvePanelForSubId(subId);
    var startTransform = targetPanel ? (targetPanel.style.transform || "") : "";
    var startOpacity = targetPanel ? (targetPanel.style.opacity || "") : "";

    var aiPaneTransform = "";
    var aiPaneOpacity = "";
    if (isAiSubTab(subId) && targetPanel && targetPanel.id === "tab-ai") {
      targetPanel._aiScrubSynced = false;
      var pane = targetPanel.querySelector('.ai-cat-pane[data-aicat="' + aiCatForSubId(subId) + '"]');
      if (pane) {
        aiPaneTransform = pane.style.transform || "";
        aiPaneOpacity = pane.style.opacity || "";
      }
    }

    // If user flung quickly back to a tab that was scrolled off-screen (opacity 0, empty transform), supply smooth return glide
    if (targetPanel && !startTransform && startOpacity === "0") {
      var seg = _lastScrubInfo ? _lastScrubInfo.segIdx : 0;
      var act = _lastScrubInfo ? _lastScrubInfo.activeIdx : 0;
      startTransform = (seg >= act) ? "translate3d(-22%, 0, 0)" : "translate3d(22%, 0, 0)";
      startOpacity = "0.55";
    }

    scrubPagerPanels(null);
    switchTab(subId, {
      fromDrag: true,
      dragTransform: startTransform,
      dragOpacity: startOpacity,
      aiPaneTransform: aiPaneTransform,
      aiPaneOpacity: aiPaneOpacity
    });
  }

  bindDraggableSlider({
    navEl: document.getElementById("main-nav"),
    pillEl: document.getElementById("main-nav-pill"),
    itemSelector: ".main-tab",
    clearAfterCommit: false,
    getActiveRgb: function (cs) { return parseCssRgb(cs.getPropertyValue("--accent-fg"), [13, 13, 14]); },
    onScrub: function (info) {
      scrubPagerPanels(info, resolveSubIdForMainBtn);
    },
    onCommit: function (btn) {
      commitScrubbedTabSwitch(resolveSubIdForMainBtn(btn));
    }
  });

  bindDraggableSlider({
    navEl: document.getElementById("seg-nav"),
    pillEl: document.getElementById("seg-nav-pill"),
    itemSelector: ".nav-tab",
    clearAfterCommit: false,
    getActiveRgb: function (cs) { return parseCssRgb(cs.getPropertyValue("--rgb-bg"), [13, 13, 14]); },
    onScrub: function (info) {
      scrubPagerPanels(info, function (b) { return b ? b.getAttribute("data-tabid") : ""; });
    },
    onCommit: function (btn) {
      commitScrubbedTabSwitch(btn.getAttribute("data-tabid"));
    }
  });

  bindDraggableSlider({
    navEl: document.getElementById("ap-switch-nav"),
    pillEl: document.getElementById("ap-switch-pill"),
    itemSelector: ".ap-switch-tab",
    getActiveRgb: function (cs) { return parseCssRgb(cs.getPropertyValue("--ivory"), [245, 243, 238]); },
    onScrub: function (info) {
      var track = document.getElementById("ap-doors-track");
      var anchorPane = document.querySelector('.ap-door-pane[data-appane="anchor"]');
      var pasterPane = document.querySelector('.ap-door-pane[data-appane="paster"]');
      if (!track) return;
      if (!info) {
        track.classList.remove("is-dragging");
        track.style.transform = "";
        if (anchorPane) { anchorPane.style.opacity = ""; anchorPane.style.transform = ""; }
        if (pasterPane) { pasterPane.style.opacity = ""; pasterPane.style.transform = ""; }
        return;
      }
      var p = info.progress;
      track.classList.add("is-dragging");
      track.style.transform = "translate3d(" + (-p * 50).toFixed(3) + "%, 0, 0)";
      if (anchorPane) {
        anchorPane.style.opacity = (1 - p * 0.45).toFixed(3);
        anchorPane.style.transform = "scale(" + (1 - p * 0.03).toFixed(4) + ")";
      }
      if (pasterPane) {
        pasterPane.style.opacity = (0.55 + p * 0.45).toFixed(3);
        pasterPane.style.transform = "scale(" + (0.97 + p * 0.03).toFixed(4) + ")";
      }
    },
    onCommit: function (btn) { setAnchorPasterView(btn.getAttribute("data-apview") || "anchor"); }
  });

  function getSubTabsForMain(mainId) {
    if (mainId === "ai") return AI_SUB_ORDER;
    if (mainId === "assets") return ASSETS_SUB_ORDER;
    return state.prefs.tabOrder;
  }

  function setRailMenuOpen(open) {
    var rail = document.getElementById("left-circular-rail");
    var trigger = document.getElementById("btn-rail-menu");
    var shellEl = document.querySelector(".aether-shell");
    var isOpen = Boolean(open);
    if (rail) rail.classList.toggle("open", isOpen);
    if (trigger) {
      trigger.classList.toggle("open", isOpen);
      trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
    }
    if (shellEl) shellEl.classList.toggle("is-rail-menu-open", isOpen);
  }

  function syncLeftRail() {
    var rail = document.getElementById("left-circular-rail");
    if (!rail) return;
    var ov = document.getElementById("settings-overlay");
    var setOpen = Boolean(ov && ov.classList.contains("open"));
    var activeBtn = null;
    rail.querySelectorAll(".rail-item[data-pillar]").forEach(function (btn) {
      var pil = btn.getAttribute("data-pillar");
      var on = setOpen ? (pil === "settings") : (pil === state.activeMainTab);
      btn.classList.toggle("active", on);
      if (on) activeBtn = btn;
    });
    var trigIcon = document.getElementById("rail-menu-trigger-icon");
    var trigBtn = document.getElementById("btn-rail-menu");
    if (activeBtn && trigIcon) {
      var svg = activeBtn.querySelector(".rail-circle svg");
      if (svg) {
        var clone = svg.cloneNode(true);
        clone.setAttribute("width", "12");
        clone.setAttribute("height", "12");
        trigIcon.innerHTML = "";
        trigIcon.appendChild(clone);
      }
    }
    if (activeBtn && trigBtn) {
      var lbl = activeBtn.getAttribute("title") || "Workspace";
      trigBtn.setAttribute("title", lbl + " (Switch Section)");
    }
  }

  function renderMainTabs() {
    var mainNav = document.getElementById("main-nav");
    if (!mainNav) return;
    mainNav.querySelectorAll(".main-tab").forEach(function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-main") === state.activeMainTab);
    });
    syncLeftRail();
  }

  var railTriggerBtn = document.getElementById("btn-rail-menu");
  if (railTriggerBtn) {
    railTriggerBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      var rail = document.getElementById("left-circular-rail");
      setRailMenuOpen(!(rail && rail.classList.contains("open")));
    });
  }

  document.addEventListener("click", function (e) {
    var wrap = document.getElementById("rail-menu-wrap");
    var rail = document.getElementById("left-circular-rail");
    if (rail && rail.classList.contains("open") && wrap && !wrap.contains(e.target)) {
      setRailMenuOpen(false);
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      var rail = document.getElementById("left-circular-rail");
      if (rail && rail.classList.contains("open")) setRailMenuOpen(false);
    }
  });

  document.querySelectorAll("#left-circular-rail .rail-item[data-pillar]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var pil = btn.getAttribute("data-pillar") || "workspace";
      setRailMenuOpen(false);
      if (pil === "settings") {
        if (settingsOverlay && settingsOverlay.classList.contains("open")) closeSettings();
        else openSettings();
        return;
      }
      if (settingsOverlay && settingsOverlay.classList.contains("open")) closeSettings();
      switchMainTab(pil);
    });
  });

  document.querySelectorAll("#main-nav .main-tab").forEach(function (btn) {
    btn.addEventListener("click", function () {
      switchMainTab(btn.getAttribute("data-main") || "workspace");
    });
  });

  function syncAiHubHeaderBack() {
    var btn = document.getElementById("btn-ai-hub-header-back");
    if (!btn) return;
    var aiActive = state.activeMainTab === "ai";
    var openPane = null;
    if (aiActive) {
      document.querySelectorAll('#tab-ai .ai-cat-pane[data-hub="1"].is-tool-open').forEach(function (p) {
        if (p.style.display !== "none") openPane = p;
      });
    }
    btn.style.display = openPane ? "" : "none";
  }

  var headerBackBtn = document.getElementById("btn-ai-hub-header-back");
  if (headerBackBtn) {
    headerBackBtn.addEventListener("click", function () {
      document.querySelectorAll('#tab-ai .ai-cat-pane[data-hub="1"].is-tool-open').forEach(function (p) {
        if (p.style.display !== "none") closeAiHubTool(p.getAttribute("data-aicat"));
      });
    });
  }

  // Library Grid Size (+/-) stepper persisted in localStorage
  (function initLibGridSizer() {
    var libTab = document.getElementById("tab-library");
    var decBtn = document.getElementById("btn-lib-grid-dec");
    var incBtn = document.getElementById("btn-lib-grid-inc");
    if (!libTab) return;
    var sizePx = parseInt(localStorage.getItem("aether_lib_grid_px") || "136", 10);
    if (isNaN(sizePx)) sizePx = 136;
    function applyLibGridSize(px) {
      sizePx = Math.max(96, Math.min(224, px));
      var thumbH = Math.round(sizePx * 0.68);
      libTab.style.setProperty("--lib-card-min", sizePx + "px");
      libTab.style.setProperty("--lib-thumb-h", thumbH + "px");
      try { localStorage.setItem("aether_lib_grid_px", String(sizePx)); } catch (e) {}
    }
    applyLibGridSize(sizePx);
    if (decBtn) decBtn.addEventListener("click", function () { applyLibGridSize(sizePx - 18); });
    if (incBtn) incBtn.addEventListener("click", function () { applyLibGridSize(sizePx + 18); });
  })();

  function renderTabs() {
    renderMainTabs();
    syncAiHubHeaderBack();
    var nav = document.getElementById("seg-nav");
    var pill = document.getElementById("seg-nav-pill");
    if (!nav) return;
    var subIds = getSubTabsForMain(state.activeMainTab);
    if (subIds.length <= 1) {
      nav.style.display = "none";
      positionTabIndicator(true);
      return;
    }
    nav.style.display = "";
    var orderKey = state.activeMainTab + ":" + subIds.join(",");
    var rebuilt = renderedTabOrderKey !== orderKey || nav.querySelectorAll(".nav-tab").length !== subIds.length;
    if (rebuilt) {
      renderedTabOrderKey = orderKey;
      nav.style.gridTemplateColumns = "repeat(" + subIds.length + ", minmax(0, 1fr))";
      nav.querySelectorAll(".nav-tab").forEach(function (n) { n.remove(); });
      subIds.forEach(function (id) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "nav-tab" + (id === state.activeTab ? " active" : "");
        btn.setAttribute("data-tabid", id);
        btn.title = TAB_LABELS[id] || id;
        var icoName = TAB_ICONS[id] || "layers";
        btn.innerHTML =
          '<span class="dot-icon dot-icon-sm tab-ico" data-icon="' + icoName + '">' + makeIconSVG(icoName) + "</span>" +
          '<span class="tab-lbl">' + TAB_LABELS[id] + "</span>";
        btn.addEventListener("click", function () { switchTab(id); });
        nav.appendChild(btn);
      });
      if (pill && pill.parentNode !== nav) nav.insertBefore(pill, nav.firstChild);
    } else {
      nav.querySelectorAll(".nav-tab").forEach(function (btn) {
        btn.classList.toggle("active", btn.getAttribute("data-tabid") === state.activeTab);
      });
    }
    positionTabIndicator(rebuilt);
  }

  function triggerDirectionalSlide(el, dirSign) {
    if (!el) return;
    var px = dirSign ? (dirSign > 0 ? "24px" : "-24px") : "0px";
    el.style.setProperty("--slide-enter-x", px);
    el.style.setProperty("--tab-enter-x", px);
    el.classList.remove("is-popping");
    void el.offsetWidth;
    el.classList.add("is-popping");
    if (el._slideCleanupTimer) clearTimeout(el._slideCleanupTimer);
    el._slideCleanupTimer = setTimeout(function () {
      el._slideCleanupTimer = 0;
      el.classList.remove("is-popping");
    }, 480);
  }

  function switchMainTab(mainId, opts) {
    var norm = (mainId === "ai" || mainId === "assets") ? mainId : "workspace";
    var subIds = getSubTabsForMain(norm);
    var remembered = state.activeSubByMain[norm];
    var targetSub = (subIds.indexOf(remembered) !== -1) ? remembered : subIds[0];
    switchTab(targetSub, opts);
  }

  function switchTab(id, opts) {
    if (_tabHandoffTimer) {
      clearTimeout(_tabHandoffTimer);
      _tabHandoffTimer = 0;
    }
    clearDragPreviews();

    var prevTab = state.activeTab;
    var prevMain = state.activeMainTab;
    var mainId = mainForSubTab(id);
    state.activeMainTab = mainId;
    state.activeTab = id;
    state.activeSubByMain[mainId] = id;

    var dirtyPrefs = false;
    if (state.prefs.lastTab !== id) { state.prefs.lastTab = id; dirtyPrefs = true; }
    if (state.prefs.lastMainTab !== mainId) { state.prefs.lastMainTab = mainId; dirtyPrefs = true; }
    if (mainId === "ai") {
      if (state.prefs.lastAiTab !== id) { state.prefs.lastAiTab = id; dirtyPrefs = true; }
    } else if (mainId === "workspace" && state.prefs.lastWorkspaceTab !== id) {
      state.prefs.lastWorkspaceTab = id;
      dirtyPrefs = true;
    }
    if (dirtyPrefs) savePrefs();

    renderTabs();

    var aiActive = isAiSubTab(id);
    var targetPanel = null;
    document.querySelectorAll(".tab-panel").forEach(function (p) {
      p.style.transition = "";
      p.style.opacity = "";
      p.style.transform = "";
      p.classList.remove("is-popping");
      var match = aiActive ? (p.id === "tab-ai") : (p.id === "tab-" + id);
      p.classList.toggle("active", match);
      if (match) targetPanel = p;
    });

    if (prevTab !== id && targetPanel && targetPanel.parentElement) {
      targetPanel.parentElement.scrollTop = 0;
    }

    if (aiActive) {
      syncAiCategoryView(id);
      if (!window.__aetherAiBadgesWarmed && typeof refreshAllAiModelCaches === "function") {
        window.__aetherAiBadgesWarmed = true;
        setTimeout(refreshAllAiModelCaches, 40);
      }
    }

    // Measure & draw active canvases immediately on frame 0 (no 20ms delayed snap)
    syncTabVisuals(id);
    if (id !== "motion" && typeof bezier !== "undefined" && bezier && bezier.stopPreview) {
      bezier.stopPreview(true);
    }

    if (targetPanel && opts && opts.fromDrag) {
      if (opts.aiPaneTransform && aiActive) {
        var pane = targetPanel.querySelector('.ai-cat-pane[data-aicat="' + aiCatForSubId(id) + '"]');
        if (pane) {
          pane.style.transition = "none";
          pane.style.transform = opts.aiPaneTransform;
          pane.style.opacity = opts.aiPaneOpacity || "1";
          void pane.offsetWidth;
          pane.style.transition = "transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease";
          pane.style.transform = "translate3d(0, 0, 0)";
          pane.style.opacity = "1";
          _tabHandoffTimer = setTimeout(function () {
            _tabHandoffTimer = 0;
            pane.style.transition = "";
            pane.style.transform = "";
            pane.style.opacity = "";
          }, 280);
        }
      } else if (opts.dragTransform) {
        targetPanel.style.transition = "none";
        targetPanel.style.transform = opts.dragTransform;
        targetPanel.style.opacity = opts.dragOpacity || "1";
        void targetPanel.offsetWidth;
        targetPanel.style.transition = "transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease";
        targetPanel.style.transform = "translate3d(0, 0, 0)";
        targetPanel.style.opacity = "1";
        _tabHandoffTimer = setTimeout(function () {
          _tabHandoffTimer = 0;
          if (!targetPanel) return;
          targetPanel.style.transition = "";
          targetPanel.style.transform = "";
          targetPanel.style.opacity = "";
        }, 280);
      }
    } else if (targetPanel && prevTab !== id) {
      if (prevMain !== mainId) {
        // Switching main sections via the top-right menu: in-place blur-to-focus (no horizontal slide)
        triggerDirectionalSlide(targetPanel, 0);
      } else {
        var subOrder = getSubTabsForMain(mainId);
        var fromIdx = subOrder.indexOf(prevTab);
        var toIdx = subOrder.indexOf(id);
        var dirSign = (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) ? (toIdx > fromIdx ? 1 : -1) : 0;
        if (aiActive) {
          var aiPane = targetPanel.querySelector('.ai-cat-pane[data-aicat="' + aiCatForSubId(id) + '"]');
          if (aiPane) triggerDirectionalSlide(aiPane, dirSign);
          else triggerDirectionalSlide(targetPanel, dirSign);
        } else {
          triggerDirectionalSlide(targetPanel, dirSign);
        }
      }
    }

    if (id === "project") {
      refreshCompInfo(true);
      if (typeof scheduleCompWatch === "function") scheduleCompWatch(350);
    } else if (typeof scheduleCompWatch === "function") {
      scheduleCompWatch();
    }
    if (id !== "library" && typeof library !== "undefined" && library && library.onHidden) {
      library.onHidden();
    }
    if (prevTab === "preview" && id !== "preview") {
      try { if (dlPrevVid) dlPrevVid.pause(); } catch (ePvVid) {}
      try { if (dlPrevAud) dlPrevAud.pause(); } catch (ePvAud) {}
      if (typeof stopPreviewTicker === "function") stopPreviewTicker();
    }
  }

  // Fluid ResizeObserver
  var shell = document.getElementById("aether-shell");
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(function (entries) {
      var rect = entries[0].contentRect;
      var w = rect.width;
      var h = rect.height;
      var needSnap = syncResponsiveShell(w, h);
      positionTabIndicator(true);
      requestAnimationFrame(function () { positionTabIndicator(true); });

      if (state.activeTab === "motion" && bezier) {
        bezier.resize();
        requestAnimationFrame(function () { if (state.activeTab === "motion" && bezier) bezier.resize(); });
      }
      if (state.activeTab === "audio_ai" && audio) audio.resize();
      if (state.activeTab === "video_ai") {
        drawDFPreview();
        if (typeof window._drawRotoCanvas === "function") window._drawRotoCanvas();
      }
      if (state.activeTab === "project" && typeof drawCompSubjectPreview === "function") {
        drawCompSubjectPreview();
      }
    }).observe(shell);
  }

  // ==================== LAYERS TAB ====================
  function setAnchorPasterView(view) {
    var isPaster = view === "paster";
    state.activeAnchorDoor = isPaster ? "paster" : "anchor";
    var track = document.getElementById("ap-doors-track");
    if (track) track.classList.toggle("is-paster", isPaster);
    document.querySelectorAll("#ap-switch-nav .ap-switch-tab").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-apview") === state.activeAnchorDoor);
    });
    document.querySelectorAll(".ap-door-pane").forEach(function (pane) {
      pane.classList.toggle("is-active", pane.getAttribute("data-appane") === state.activeAnchorDoor);
    });
    requestAnimationFrame(function () { positionTabIndicator(false); });
  }

  document.querySelectorAll("#ap-switch-nav .ap-switch-tab").forEach(function (b) {
    b.addEventListener("click", function () {
      setAnchorPasterView(b.getAttribute("data-apview") || "anchor");
    });
  });

  var anchorGridEl = document.getElementById("anchor-grid");
  var anchorReactTimer = null;
  document.querySelectorAll(".anchor-cell").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var ax = parseFloat(btn.getAttribute("data-ax"));
      var ay = parseFloat(btn.getAttribute("data-ay"));
      if (anchorGridEl && anchorGridEl.classList.contains("has-anchor-media")) {
        var dx = ((0.5 - ax) * 10).toFixed(1) + "px";
        var dy = ((0.5 - ay) * 10).toFixed(1) + "px";
        anchorGridEl.style.setProperty("--am-dx", dx);
        anchorGridEl.style.setProperty("--am-dy", dy);
        anchorGridEl.classList.add("is-anchor-reacting");
        document.querySelectorAll(".anchor-cell.is-pressed").forEach(function (c) { c.classList.remove("is-pressed"); });
        btn.classList.add("is-pressed");
        clearTimeout(anchorReactTimer);
        anchorReactTimer = setTimeout(function () {
          anchorGridEl.classList.remove("is-anchor-reacting");
          btn.classList.remove("is-pressed");
        }, 260);
      }
      runJSX("Aether.setAnchorPoint(" + ax + ", " + ay + ")");
    });
  });

  var alignToSel = document.getElementById("align-to-select");
  if (alignToSel) {
    try {
      var savedAlignTo = localStorage.getItem("aether_align_to_v1");
      if (savedAlignTo === "selection" || savedAlignTo === "composition") alignToSel.value = savedAlignTo;
    } catch (eAl) {}
    alignToSel.addEventListener("change", function () {
      try { localStorage.setItem("aether_align_to_v1", alignToSel.value); } catch (eAl2) {}
    });
  }

  document.querySelectorAll("[data-align]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var mode = btn.getAttribute("data-align");
      var target = alignToSel ? alignToSel.value : "composition";
      runJSX('Aether.alignLayers("' + mode + '", "' + target + '")');
    });
  });

  document.querySelectorAll("[data-distribute]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var mode = btn.getAttribute("data-distribute");
      runJSX('Aether.distributeLayers("' + mode + '")');
    });
  });

  document.getElementById("btn-precomp").addEventListener("click", function (e) {
    var groupMode = isShiftActive(e);
    runJSX("Aether.precomposeClosed(" + groupMode + ")");
  });
  document.getElementById("btn-decomp").addEventListener("click", function () {
    runJSX("Aether.decompSelected()");
  });
  document.getElementById("btn-comp-dup").addEventListener("click", function (e) {
    var independentMode = isShiftActive(e);
    runJSX("Aether.duplicatePrecomp(" + independentMode + ")");
  });
  document.getElementById("btn-fit-comp").addEventListener("click", function (e) {
    var containMode = isShiftActive(e);
    var subjArg = (typeof compState !== "undefined" && compState.subjectTargets && compState.subjectTargets.length)
      ? ("\"" + esc(JSON.stringify(compState.subjectTargets)) + "\"")
      : "null";
    runJSX("Aether.fitLayersToComp(" + containMode + ", " + subjArg + ")");
  });

  document.querySelectorAll("[data-create]").forEach(function (btn) {
    btn.addEventListener("click", function (e) {
      var type = btn.getAttribute("data-create");
      var shift = isShiftActive(e);
      var parentMode = (type === "null") ? !shift : shift;
      runJSX('Aether.createLayer("' + type + '", true, ' + parentMode + ")");
    });
  });

  document.getElementById("btn-layer-props").addEventListener("click", function () {
    runJSX("Aether.openLayerProperties()");
  });

  document.getElementById("btn-sequence").addEventListener("click", function () {
    runJSX("Aether.sequenceLayers()");
  });
  document.getElementById("btn-invert").addEventListener("click", function () {
    runJSX("Aether.invertLayerOrder()");
  });
  document.getElementById("btn-copy-fx").addEventListener("click", function () {
    runJSX("Aether.copyEffects()");
  });
  document.getElementById("btn-paste-fx").addEventListener("click", function () {
    runJSX("Aether.pasteEffects()");
  });

  document.getElementById("btn-rename").addEventListener("click", function (e) {
    if (isShiftActive(e)) {
      runJSX("Aether.renameByEffects(" + state.prefs.fxCap + ")");
    } else {
      var prefix = document.getElementById("input-rename").value.trim();
      runJSX('Aether.batchRename("' + esc(prefix) + '")');
    }
  });

  // ==================== 05 DEAD FRAME REMOVER ====================
  var dfSmallBtn = document.getElementById("btn-df-small");
  var dfAiBtn = document.getElementById("btn-df-ai");
  var dfSubjBtn = document.getElementById("btn-df-subject");
  var dfSubjLbl = document.getElementById("df-subj-lbl");
  var dfSubjRefresh = document.getElementById("btn-df-subj-refresh");
  var dfSubjClr = document.getElementById("btn-df-subj-clr");
  var dfRoiWrap = document.getElementById("df-roi-wrap");
  var dfRoiCanvas = document.getElementById("df-roi-canvas");
  var dfRoiHint = document.getElementById("df-roi-hint");
  var dfScanBtn = document.getElementById("btn-df-scan");
  var dfScanLbl = document.getElementById("df-scan-label");
  var dfStatusTxt = document.getElementById("df-status-txt");
  var dfCountTxt = document.getElementById("df-count-txt");
  var dfProgFill = document.getElementById("df-prog-fill");

  var dfPreviewImg = null;
  var dfPreviewAspect = 16 / 9;
  var dfDragStart = null;
  var dfDragCur = null;

  function decodeCapturedPngDataUrl(filePath) {
    if (/^(data:|https?:|blob:)/i.test(filePath)) return filePath;
    var srcUrl = "";
    var nfs = null;
    try {
      if (typeof require === "function") nfs = require("fs");
      else if (window.cep_node && window.cep_node.require) nfs = window.cep_node.require("fs");
      if (nfs) {
        srcUrl = "data:image/png;base64," + nfs.readFileSync(filePath).toString("base64");
      }
    } catch (eFs) {} finally {
      if (nfs) {
        try { nfs.unlinkSync(filePath); } catch (eU) {}
      }
    }
    if (!srcUrl) {
      var norm = filePath.replace(/\\/g, "/");
      if (norm[0] !== "/") norm = "/" + norm;
      srcUrl = "file://" + encodeURI(norm).replace(/#/g, "%23") + "?t=" + Date.now();
    }
    return srcUrl;
  }

  function drawSubjectPreviewCanvas(canvas, wrap, img, aspect, box, showReticle) {
    if (!canvas || !wrap || !img || wrap.style.display === "none") return;
    var w = Math.max(180, wrap.clientWidth || 280);
    var h = Math.round(w / (aspect || (16 / 9)));
    var dpr = Math.max(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.height = h + "px";

    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);

    if (box) {
      var bx = Math.min(box.x0, box.x1) * w;
      var by = Math.min(box.y0, box.y1) * h;
      var bw = Math.abs(box.x1 - box.x0) * w;
      var bh = Math.abs(box.y1 - box.y0) * h;

      ctx.fillStyle = "rgba(10, 10, 11, 0.58)";
      ctx.fillRect(0, 0, w, by);
      ctx.fillRect(0, by + bh, w, h - (by + bh));
      ctx.fillRect(0, by, bx, bh);
      ctx.fillRect(bx + bw, by, w - (bx + bw), bh);

      var accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#FF4D2A";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.strokeRect(bx + 1, by + 1, Math.max(1, bw - 2), Math.max(1, bh - 2));

      if (bw > 16 && bh > 16) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(bx + bw * 0.5, by + bh * 0.5, bw * 0.46, bh * 0.46, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = "#F2EFE9";
      [[bx, by], [bx + bw, by], [bx + bw, by + bh], [bx, by + bh]].forEach(function (pt) {
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], 3, 0, Math.PI * 2);
        ctx.fill();
      });

      if (showReticle) {
        var rcx = bx + bw * 0.5;
        var rcy = by + bh * 0.5;
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(rcx - 7, rcy); ctx.lineTo(rcx + 7, rcy);
        ctx.moveTo(rcx, rcy - 7); ctx.lineTo(rcx, rcy + 7);
        ctx.stroke();
        ctx.fillStyle = "#F2EFE9";
        ctx.beginPath();
        ctx.arc(rcx, rcy, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  function drawDFPreview() {
    drawSubjectPreviewCanvas(dfRoiCanvas, dfRoiWrap, dfPreviewImg, dfPreviewAspect, dfDragCur || state.dfSubjectROI, false);
  }

  function syncSubjectROIUI() {
    var hasBox = Boolean(state.dfSubjectROI);
    var isOpen = dfRoiWrap.style.display !== "none";
    dfSubjBtn.classList.toggle("is-on", hasBox || isOpen);
    dfSubjRefresh.style.display = isOpen ? "" : "none";
    dfSubjClr.style.display = (hasBox || isOpen) ? "" : "none";
    if (hasBox) {
      dfSubjLbl.textContent = "SUBJECT LOCKED (MASK-FREE)";
      dfRoiHint.textContent = "Subject locked · Drag again to adjust · Click ✕ for Full Frame";
    } else if (isOpen) {
      dfSubjLbl.textContent = "CLICK OR DRAG OVER SUBJECT";
      dfRoiHint.textContent = "Click once on subject or drag a box · Click ✕ to cancel";
    } else {
      dfSubjLbl.textContent = "PICK SUBJECT (FULL FRAME)";
    }
  }

  function captureDFSubjectFrame() {
    setStatus("Capturing frame preview...", "ok");
    runJSX("Aether.dfCaptureFrame()", function (data) {
      if (!data || !data.path) return;
      var srcUrl = decodeCapturedPngDataUrl(data.path);
      var img = new Image();
      img.onload = function () {
        dfPreviewImg = img;
        dfPreviewAspect = (data.width && data.height) ? (data.width / data.height) : (img.width / img.height || (16 / 9));
        dfRoiWrap.style.display = "";
        syncSubjectROIUI();
        drawDFPreview();
        requestAnimationFrame(function () {
          try { dfRoiWrap.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (eSc) {}
        });
        setStatus("Click or drag a box over your subject in the preview.", "ok");
      };
      img.onerror = function () {
        setStatus("Failed to decode captured frame preview.", "error");
      };
      img.src = srcUrl;
    });
  }

  function dfCanvasNorm(e) {
    var r = dfRoiCanvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)))
    };
  }

  dfRoiCanvas.addEventListener("pointerdown", function (e) {
    dfDragStart = dfCanvasNorm(e);
    dfDragCur = { x0: dfDragStart.x, y0: dfDragStart.y, x1: dfDragStart.x, y1: dfDragStart.y };
    try {
      if (dfRoiCanvas.setPointerCapture && e.pointerId !== undefined) {
        dfRoiCanvas.setPointerCapture(e.pointerId);
      }
    } catch (eCap) {}
  });

  window.addEventListener("pointermove", function (e) {
    if (!dfDragStart) return;
    var p = dfCanvasNorm(e);
    dfDragCur = { x0: dfDragStart.x, y0: dfDragStart.y, x1: p.x, y1: p.y };
    drawDFPreview();
  });

  /**
   * Auto-detect full visible subject bounding box around a single click on dfPreviewImg.
   * Uses a 320x180 offscreen canvas with 8x8 block sharpness + background palette flood
   * and vertical body completion so full height (head/hat to lower body) is enclosed.
   */
  function detectSubjectBoxFromClick(img, cxNorm, cyNorm) {
    function fallbackBox() {
      var hw = 0.22;
      var hh = 0.42;
      var cx = Math.max(hw, Math.min(1 - hw, cxNorm));
      var cy = Math.max(hh, Math.min(1 - hh, cyNorm));
      return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
    }

    if (!img || !(img.naturalWidth || img.width)) return fallbackBox();

    try {
      var imW = 320;
      var imH = 180;
      var tmp = document.createElement("canvas");
      tmp.width = imW;
      tmp.height = imH;
      var tctx = tmp.getContext("2d");
      tctx.drawImage(img, 0, 0, imW, imH);
      var px = tctx.getImageData(0, 0, imW, imH).data;

      var bs = 8;
      var cw = Math.floor(imW / bs); // 40
      var ch = Math.floor(imH / bs); // 22
      var cells = cw * ch;
      var cmax = new Float32Array(cells);
      var cr = new Float32Array(cells);
      var cg = new Float32Array(cells);
      var cb = new Float32Array(cells);
      var blkArea = bs * bs;

      // Accumulate 8x8 block max 1px gradient and mean RGB directly from RGBA pixels
      for (var y = 0; y < ch * bs; y++) {
        var by = Math.floor(y / bs);
        var rowOff = y * imW * 4;
        for (var x = 0; x < cw * bs; x++) {
          var bx = Math.floor(x / bs);
          var ci = by * cw + bx;
          var p = rowOff + x * 4;
          var r = px[p], g = px[p + 1], b = px[p + 2];
          cr[ci] += r;
          cg[ci] += g;
          cb[ci] += b;

          var g1 = 0;
          if (x + 1 < imW) {
            var pr = p + 4;
            var dxr = Math.abs(r - px[pr]); if (dxr > g1) g1 = dxr;
            var dxg = Math.abs(g - px[pr + 1]); if (dxg > g1) g1 = dxg;
            var dxb = Math.abs(b - px[pr + 2]); if (dxb > g1) g1 = dxb;
          }
          if (x > 0) {
            var pl = p - 4;
            var dxlr = Math.abs(r - px[pl]); if (dxlr > g1) g1 = dxlr;
            var dxlg = Math.abs(g - px[pl + 1]); if (dxlg > g1) g1 = dxlg;
            var dxlb = Math.abs(b - px[pl + 2]); if (dxlb > g1) g1 = dxlb;
          }
          if (y + 1 < imH) {
            var pd = p + imW * 4;
            var dyr = Math.abs(r - px[pd]); if (dyr > g1) g1 = dyr;
            var dyg = Math.abs(g - px[pd + 1]); if (dyg > g1) g1 = dyg;
            var dyb = Math.abs(b - px[pd + 2]); if (dyb > g1) g1 = dyb;
          }
          if (y > 0) {
            var pu = p - imW * 4;
            var dyur = Math.abs(r - px[pu]); if (dyur > g1) g1 = dyur;
            var dyug = Math.abs(g - px[pu + 1]); if (dyug > g1) g1 = dyug;
            var dyub = Math.abs(b - px[pu + 2]); if (dyub > g1) g1 = dyub;
          }
          if (g1 > cmax[ci]) cmax[ci] = g1;
        }
      }

      for (var i = 0; i < cells; i++) {
        cr[i] /= blkArea;
        cg[i] /= blkArea;
        cb[i] /= blkArea;
      }

      // 80th percentile of block edge strength (numpy linear percentile equivalent)
      var sortedCmax = Array.prototype.slice.call(cmax).sort(function (a, b) { return a - b; });
      var pIdx = 0.80 * (sortedCmax.length - 1);
      var lo = Math.floor(pIdx);
      var hi = Math.ceil(pIdx);
      var p80 = sortedCmax[lo] + (sortedCmax[hi] - sortedCmax[lo]) * (pIdx - lo);
      var edgeThr = Math.max(32.0, p80 * 0.92);

      var sharp = new Uint8Array(cells);
      for (var s = 0; s < cells; s++) {
        if (cmax[s] >= edgeThr) sharp[s] = 1;
      }

      // Outer smooth background palette far from click horizontal coordinate
      var bgR = [], bgG = [], bgB = [];
      for (var gy = 0; gy < ch; gy++) {
        for (var gx = 0; gx < cw; gx++) {
          var idx = gy * cw + gx;
          if (cmax[idx] < 22.0 && Math.abs(gx / cw - cxNorm) > 0.35) {
            bgR.push(cr[idx]);
            bgG.push(cg[idx]);
            bgB.push(cb[idx]);
          }
        }
      }

      function isBgLike(idx) {
        if (bgR.length < 4) return false;
        if (cmax[idx] >= edgeThr * 1.15) return false;
        var minD2 = 1e9;
        var r0 = cr[idx], g0 = cg[idx], b0 = cb[idx];
        for (var bi = 0; bi < bgR.length; bi++) {
          var dr = bgR[bi] - r0;
          var dg = bgG[bi] - g0;
          var db = bgB[bi] - b0;
          var d2 = dr * dr + dg * dg + db * db;
          if (d2 < minD2) minD2 = d2;
        }
        return minD2 < 784.0; // sqrt(784) = 28.0
      }

      var scx = Math.max(0, Math.min(cw - 1, Math.floor(cxNorm * cw)));
      var scy = Math.max(0, Math.min(ch - 1, Math.floor(cyNorm * ch)));
      var vis = new Uint8Array(cells);
      var queue = [];
      var qHead = 0;

      for (var oy = -1; oy <= 1; oy++) {
        for (var ox = -1; ox <= 1; ox++) {
          var ny0 = scy + oy;
          var nx0 = scx + ox;
          if (ny0 >= 0 && ny0 < ch && nx0 >= 0 && nx0 < cw) {
            var ni0 = ny0 * cw + nx0;
            if (!vis[ni0]) {
              vis[ni0] = 1;
              queue.push(ni0);
            }
          }
        }
      }

      while (qHead < queue.length) {
        var cur = queue[qHead++];
        var cyCell = Math.floor(cur / cw);
        var cxCell = cur - cyCell * cw;
        var crCur = cr[cur], cgCur = cg[cur], cbCur = cb[cur];

        for (var dy = -1; dy <= 1; dy++) {
          for (var dx = -1; dx <= 1; dx++) {
            if (dy === 0 && dx === 0) continue;
            var ny = cyCell + dy;
            var nx = cxCell + dx;
            if (ny < 0 || ny >= ch || nx < 0 || nx >= cw) continue;
            var ni = ny * cw + nx;
            if (vis[ni] || isBgLike(ni)) continue;

            var cdiff = (Math.abs(cr[ni] - crCur) + Math.abs(cg[ni] - cgCur) + Math.abs(cb[ni] - cbCur)) / 3.0;
            var horzDist = Math.abs(nx / cw - cxNorm);
            if (sharp[ni]) {
              if (cdiff < 48.0 && (horzDist < 0.32 || cdiff < 24.0)) {
                vis[ni] = 1;
                queue.push(ni);
              }
            } else {
              if (cdiff < 26.0 && horzDist < 0.30) {
                vis[ni] = 1;
                queue.push(ni);
              }
            }
          }
        }
      }

      var minX = cw - 1, maxX = 0, minY = ch - 1, maxY = 0;
      for (var ay = 0; ay < ch; ay++) {
        for (var ax = 0; ax < cw; ax++) {
          if (vis[ay * cw + ax]) {
            if (ax < minX) minX = ax;
            if (ax > maxX) maxX = ax;
            if (ay < minY) minY = ay;
            if (ay > maxY) maxY = ay;
          }
        }
      }

      // Morphological vertical completion inside active subject column band (catches rose/hat/hair & collar/torso)
      for (var vy = 0; vy < ch; vy++) {
        var hasSubjRow = false;
        for (var vx = Math.max(0, minX); vx <= Math.min(cw - 1, maxX); vx++) {
          var vIdx = vy * cw + vx;
          if (!isBgLike(vIdx) && (sharp[vIdx] || vis[vIdx])) {
            hasSubjRow = true;
            break;
          }
        }
        if (hasSubjRow) {
          if (vy < minY && Math.abs(vy - minY) <= 3) minY = vy;
          if (vy > maxY && Math.abs(vy - maxY) <= 3) maxY = vy;
        }
      }

      var x0 = Math.max(0.0, minX / cw - 0.03);
      var y0 = Math.max(0.0, minY / ch - 0.06);
      var x1 = Math.min(1.0, (maxX + 1) / cw + 0.03);
      var y1 = Math.min(1.0, (maxY + 1) / ch + 0.04);
      if (y0 < 0.09) y0 = 0.0;
      if (y1 > 0.92) y1 = 1.0;

      // Enforce sensible minimum span if clicked on an untextured empty background spot
      if (x1 - x0 < 0.14) {
        var midX = (x0 + x1) * 0.5;
        x0 = Math.max(0, midX - 0.09);
        x1 = Math.min(1, midX + 0.09);
      }
      if (y1 - y0 < 0.24) {
        var midY = (y0 + y1) * 0.5;
        y0 = Math.max(0, midY - 0.14);
        y1 = Math.min(1, midY + 0.14);
      }

      return { x0: x0, y0: y0, x1: x1, y1: y1 };
    } catch (eDet) {
      return fallbackBox();
    }
  }

  window.addEventListener("pointerup", function () {
    if (!dfDragStart) return;
    var dx = Math.abs(dfDragCur.x1 - dfDragCur.x0);
    var dy = Math.abs(dfDragCur.y1 - dfDragCur.y0);
    if (dx < 0.03 && dy < 0.03) {
      // Single click: auto-detect full visible subject silhouette around click point
      state.dfSubjectPt = { x: dfDragStart.x, y: dfDragStart.y };
      state.dfSubjectROI = detectSubjectBoxFromClick(dfPreviewImg, dfDragStart.x, dfDragStart.y);
    } else {
      state.dfSubjectROI = {
        x0: Math.max(0, Math.min(dfDragCur.x0, dfDragCur.x1)),
        y0: Math.max(0, Math.min(dfDragCur.y0, dfDragCur.y1)),
        x1: Math.min(1, Math.max(dfDragCur.x0, dfDragCur.x1)),
        y1: Math.min(1, Math.max(dfDragCur.y0, dfDragCur.y1))
      };
      state.dfSubjectPt = {
        x: (state.dfSubjectROI.x0 + state.dfSubjectROI.x1) * 0.5,
        y: (state.dfSubjectROI.y0 + state.dfSubjectROI.y1) * 0.5
      };
    }
    dfDragStart = null;
    dfDragCur = null;
    syncSubjectROIUI();
    drawDFPreview();
  });

  function resetDFSubjectPreview() {
    state.dfSubjectROI = null;
    state.dfSubjectPt = null;
    dfDragStart = null;
    dfDragCur = null;
    dfPreviewImg = null;
    dfPreviewAspect = 16 / 9;
    dfRoiWrap.style.display = "none";
    if (dfRoiCanvas && dfRoiCanvas.width) {
      var ctx = dfRoiCanvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, dfRoiCanvas.width, dfRoiCanvas.height);
    }
    syncSubjectROIUI();
  }

  dfRoiCanvas.addEventListener("dblclick", function () {
    state.dfSubjectROI = null;
    state.dfSubjectPt = null;
    syncSubjectROIUI();
    drawDFPreview();
    setStatus("Subject box cleared.", "ok");
  });

  var savedSmall = readStore("aether_df_small_v1");
  state.dfSmallMov = (savedSmall === null || savedSmall === undefined || savedSmall === "") ? true : (savedSmall === "1");
  if (dfSmallBtn) dfSmallBtn.classList.toggle("is-on", state.dfSmallMov);
  dfSmallBtn.addEventListener("click", function () {
    state.dfSmallMov = !state.dfSmallMov;
    dfSmallBtn.classList.toggle("is-on", state.dfSmallMov);
    writeStore("aether_df_small_v1", state.dfSmallMov ? "1" : "0");
  });

  var savedDfAi = readStore("aether_df_ai_v1");
  state.dfAiMode = (savedDfAi === "1");
  if (dfAiBtn) {
    dfAiBtn.classList.toggle("is-on", state.dfAiMode);
    dfAiBtn.addEventListener("click", function () {
      state.dfAiMode = !state.dfAiMode;
      dfAiBtn.classList.toggle("is-on", state.dfAiMode);
      writeStore("aether_df_ai_v1", state.dfAiMode ? "1" : "0");
      setStatus(state.dfAiMode ? "Dead Frame EdgeTAM AI Track enabled." : "Dead Frame structural scan mode.", "ok");
    });
  }

  dfSubjBtn.addEventListener("click", function () {
    if (dfRoiWrap.style.display === "none") {
      prewarmDFWorker();
      captureDFSubjectFrame();
    } else {
      dfRoiWrap.style.display = "none";
      syncSubjectROIUI();
    }
  });

  dfSubjRefresh.addEventListener("click", captureDFSubjectFrame);

  dfSubjClr.addEventListener("click", function () {
    resetDFSubjectPreview();
    setStatus("Reset to Full Frame dead-frame scan.", "ok");
  });

  function findDFPython() {
    try {
      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!req) return null;
      var fs = req("fs"), path = req("path"), os = req("os");
      var pyExe = (window.AetherCore && typeof window.AetherCore.findPythonExe === "function")
        ? window.AetherCore.findPythonExe()
        : null;
      if (!pyExe) {
        var pyCandidates = [];
        if (process.env.LOCALAPPDATA) pyCandidates.push(path.join(process.env.LOCALAPPDATA, "Aether", "venv", "Scripts", "python.exe"));
        if (process.env.ProgramData) pyCandidates.push(path.join(process.env.ProgramData, "Aether", "venv", "Scripts", "python.exe"));
        if (os.homedir) {
          pyCandidates.push(path.join(os.homedir(), "AppData", "Local", "Aether", "venv", "Scripts", "python.exe"));
          pyCandidates.push(path.join(os.homedir(), ".aether", "venv", "bin", "python3"));
        }
        for (var i = 0; i < pyCandidates.length; i++) {
          if (fs.existsSync(pyCandidates[i])) { pyExe = pyCandidates[i]; break; }
        }
      }
      if (!pyExe) return null;

      var scCandidates = [];
      try {
        if (window.__adobe_cep__ && typeof window.__adobe_cep__.getSystemPath === "function") {
          var extRoot = window.__adobe_cep__.getSystemPath("extension");
          if (extRoot) scCandidates.push(path.join(extRoot, "host", "deadframe_ai.py"));
        }
      } catch (e1) {}
      try {
        if (window.location && window.location.pathname) {
          var lp = decodeURIComponent(window.location.pathname).replace(/^\/([A-Za-z]:)/, "$1");
          scCandidates.push(path.resolve(path.dirname(lp), "..", "host", "deadframe_ai.py"));
        }
      } catch (e2) {}
      var scPath = null;
      for (var j = 0; j < scCandidates.length; j++) {
        if (fs.existsSync(scCandidates[j])) { scPath = scCandidates[j]; break; }
      }
      if (!scPath) return null;
      return { pyExe: pyExe, scriptPath: scPath, spawn: req("child_process").spawn };
    } catch (e) { return null; }
  }

  var dfDaemon = {
    proc: null,
    ready: false,
    buf: "",
    pending: null,
    waitReady: []
  };

  var dfIdleTimer = 0;
  function bumpDFIdleTimer() {
    clearTimeout(dfIdleTimer);
    dfIdleTimer = setTimeout(function () {
      if (!state.dfRunning) killDFDaemon();
    }, 120000);
  }

  function killDFDaemon() {
    clearTimeout(dfIdleTimer);
    if (dfDaemon.proc) {
      try { dfDaemon.proc.kill(); } catch (e) {}
    }
    dfDaemon.proc = null;
    dfDaemon.ready = false;
    dfDaemon.buf = "";
    if (dfDaemon.pending) {
      var cb = dfDaemon.pending;
      dfDaemon.pending = null;
      cb(null);
    }
    while (dfDaemon.waitReady.length) {
      var rcb = dfDaemon.waitReady.shift();
      rcb(false);
    }
  }

  window.addEventListener("beforeunload", killDFDaemon);
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && !state.dfRunning) killDFDaemon();
  });

  function startDFDaemon(cbReady) {
    var pyTool = findDFPython();
    if (!pyTool) { if (cbReady) cbReady(false); return; }
    if (dfDaemon.proc && dfDaemon.ready) { if (cbReady) cbReady(true); return; }
    if (dfDaemon.proc) { if (cbReady) dfDaemon.waitReady.push(cbReady); return; }

    if (cbReady) dfDaemon.waitReady.push(cbReady);
    var spawnOpts = { windowsHide: true };
    if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
      spawnOpts.env = window.AetherCore.getSpawnEnv();
    }
    var child = pyTool.spawn(pyTool.pyExe, [pyTool.scriptPath, "--daemon"], spawnOpts);
    dfDaemon.proc = child;
    dfDaemon.ready = false;
    dfDaemon.buf = "";

    child.on("error", function () {
      if (window.AetherDlModal) window.AetherDlModal.hide();
      dfDaemon.proc = null;
      dfDaemon.ready = false;
      while (dfDaemon.waitReady.length) {
        var fnE = dfDaemon.waitReady.shift();
        try { fnE(false); } catch (eW) {}
      }
      if (dfDaemon.pending) {
        var fnP = dfDaemon.pending;
        dfDaemon.pending = null;
        try { fnP({ error: "Daemon spawn failed" }); } catch (eP) {}
      }
    });

    child.stdout.on("data", function (chunk) {
      dfDaemon.buf += chunk.toString();
      var idx;
      var dfLastProg = 0;
      while ((idx = dfDaemon.buf.indexOf("\n")) !== -1) {
        var line = dfDaemon.buf.slice(0, idx).trim();
        dfDaemon.buf = dfDaemon.buf.slice(idx + 1);
        if (!line) continue;
        var dfPm = /^PROGRESS:(\d+):(.+)$/.exec(line);
        if (dfPm) {
          dfLastProg = parseInt(dfPm[1], 10);
          if (window.AetherQueue) window.AetherQueue.trackExternalProgress("df", dfLastProg, dfPm[2], dfPm[2]);
          if (window.AetherDlModal) window.AetherDlModal.handleProgressLine(dfLastProg, dfPm[2], "DOWNLOADING AI TRACK MODEL");
          continue;
        }
        try {
          var obj = JSON.parse(line);
          if (obj.ready && !dfDaemon.ready) {
            if (window.AetherDlModal) window.AetherDlModal.hide();
            dfDaemon.ready = true;
            while (dfDaemon.waitReady.length) {
              var fn = dfDaemon.waitReady.shift();
              fn(true);
            }
          } else if (dfDaemon.pending) {
            var fn2 = dfDaemon.pending;
            dfDaemon.pending = null;
            fn2(obj);
          }
        } catch (eJson) {}
      }
    });

    child.on("close", function () {
      if (window.AetherDlModal) window.AetherDlModal.hide();
      killDFDaemon();
    });
  }

  function prewarmDFWorker() {
    startDFDaemon(null);
  }

  function runDFJobFast(job, onResult) {
    startDFDaemon(function (okReady) {
      if (!okReady || !dfDaemon.proc || !dfDaemon.proc.stdin) {
        onResult(null);
        return;
      }
      dfDaemon.pending = onResult;
      bumpDFIdleTimer();
      try {
        dfDaemon.proc.stdin.write(JSON.stringify(job) + "\n");
      } catch (eW) {
        killDFDaemon();
        onResult(null);
      }
    });
  }

  dfScanBtn.addEventListener("click", function () {
    if (state.dfRunning) {
      state.dfAbort = true;
      killDFDaemon();
      dfStatusTxt.textContent = "STOPPING AFTER CURRENT CLIP...";
      return;
    }

    prewarmDFWorker();

    var roiInit = state.dfSubjectROI;
    var roiArgInit = roiInit
      ? "[" + [roiInit.x0, roiInit.y0, roiInit.x1, roiInit.y1].map(function (n) { return n.toFixed(4); }).join(",") + "]"
      : "null";

    runJSX("Aether.dfGetSelectedClips(" + roiArgInit + ")", function (clips) {
      if (!clips || !clips.length) {
        setStatus("Select one or more video/comp layers.", "warn");
        return;
      }

      var pyTool = findDFPython();
      state.dfRunning = true;
      setPerfAiBusy("df", true);
      state.dfAbort = false;
      dfScanBtn.classList.add("is-stop");
      dfScanLbl.textContent = "STOP";
      var total = clips.length;
      var done = 0;
      var failed = 0;
      var lastErr = "";
      var totalRemoved = 0;

      function updateDF(text, pct) {
        dfStatusTxt.textContent = text;
        dfCountTxt.textContent = done + "/" + total + " · " + Math.round(pct) + "%";
        dfProgFill.style.width = Math.round(pct) + "%";
      }

      function finishClipOk(clipName, res) {
        done++;
        if (res && res.removed) totalRemoved += res.removed;
        updateDF("CLEANED " + clipName.toUpperCase(), (done / total) * 100);
        nextClip();
      }

      function finishClipErr(clipName, err) {
        done++;
        failed++;
        if (err) lastErr = err;
        updateDF("ERROR · " + clipName.toUpperCase(), (done / total) * 100);
        nextClip();
      }

      function runJSXFallback(clip, roiArg) {
        runJSX(
          "Aether.dfProcessClip(" + clip.index + ", " + state.dfSmallMov + ", " + roiArg + ")",
          function (res) { finishClipOk(clip.name, res); },
          function (err) { finishClipErr(clip.name, err); }
        );
      }

      function nextClip() {
        if (state.dfAbort || done >= total) {
          state.dfRunning = false;
          setPerfAiBusy("df", false);
          dfScanBtn.classList.remove("is-stop");
          dfScanLbl.textContent = "SCAN & REMOVE";
          var msg;
          var statusType = "ok";
          if (state.dfAbort) {
            msg = "STOPPED (" + done + "/" + total + " DONE)";
          } else if (failed > 0 && totalRemoved === 0) {
            msg = lastErr || "SCAN FAILED";
            statusType = "error";
          } else if (failed > 0) {
            msg = "DONE (" + failed + " FAILED) · -" + totalRemoved + " DEAD FRAMES";
            statusType = "warn";
          } else {
            msg = "DONE · -" + totalRemoved + " DEAD FRAMES";
          }
          if (!state.dfAbort && (failed === 0 || totalRemoved > 0)) {
            resetDFSubjectPreview();
          }
          updateDF(msg, (done / total) * 100);
          setStatus(msg, statusType);
          return;
        }

        var clip = clips[done];
        updateDF("SCANNING " + clip.name.toUpperCase() + "...", ((done + 0.15) / total) * 100);

        setTimeout(function () {
          var roi = state.dfSubjectROI;
          var roiArg = roi
            ? "[" + [roi.x0, roi.y0, roi.x1, roi.y1].map(function (n) { return n.toFixed(4); }).join(",") + "]"
            : "null";

          if (!clip.usePython || !pyTool) {
            runJSXFallback(clip, roiArg);
            return;
          }

          runJSX(
            "Aether.dfPrepareClip(" + clip.index + ", " + roiArg + ")",
            function (prep) {
              if (!prep || !prep.path || prep.totalFrames < 2) {
                finishClipOk(clip.name, { removed: 0 });
                return;
              }
              var lRoi = (prep.layerRoi && prep.layerRoi.length === 4)
                ? prep.layerRoi.map(function (v) { return Number(v).toFixed(5); }).join(",")
                : "0,0,1,1";
              runDFJobFast(
                {
                  input: prep.path,
                  start: prep.srcStart || 0,
                  frames: prep.totalFrames,
                  fps: prep.compFps || 24,
                  src_w: prep.srcWidth || 0,
                  src_h: prep.srcHeight || 0,
                  roi: lRoi,
                  small: state.dfSmallMov ? 1 : 0,
                  ai: state.dfAiMode ? 1 : 0,
                  subj_pt: (state.dfAiMode && state.dfSubjectPt) ? [state.dfSubjectPt.x, state.dfSubjectPt.y] : null,
                  stretch: prep.stretchFactor || 1
                },
                function (parsed) {
                  if (state.dfAbort) { nextClip(); return; }
                  if (parsed && parsed.ok && parsed.kept && parsed.kept.length) {
                    if (parsed.removed <= 0) {
                      finishClipOk(clip.name, { removed: 0 });
                    } else {
                      runJSX(
                        "Aether.dfApplyKeptFrames(" + clip.index + ", [" + parsed.kept.join(",") + "])",
                        function (res) { finishClipOk(clip.name, res); },
                        function (err) { finishClipErr(clip.name, err); }
                      );
                    }
                  } else {
                    runJSXFallback(clip, roiArg);
                  }
                }
              );
            },
            function () {
              runJSXFallback(clip, roiArg);
            },
            true
          );
        }, 15);
      }

      nextClip();
    });
  });

  document.getElementById("btn-df-rmv").addEventListener("click", function (e) {
    runJSX("Aether.dfRemoveKeyframes(" + isShiftActive(e) + ")");
  });

  // ==================== MOTION TAB (CURVE STUDIO) ====================
  var DEFAULT_CURVE = [0.33, 0.0, 0.67, 1.0];
  var bezierInput = document.getElementById("bezier-input");
  var curveHistory = [DEFAULT_CURVE.slice()];
  var curveHistoryIdx = 0;

  var undoCurveBtn = document.getElementById("btn-curve-undo");
  var redoCurveBtn = document.getElementById("btn-curve-redo");
  var resetCurveBtn = document.getElementById("btn-curve-reset");
  var pasteCurveBtn = document.getElementById("btn-curve-paste");
  var copyCurveBtn = document.getElementById("btn-curve-copy");
  var previewCurveBtn = document.getElementById("btn-curve-preview");
  var exportCurveBtn = document.getElementById("btn-curve-export");
  var importCurveBtn = document.getElementById("btn-curve-import");
  var importCurveInput = document.getElementById("curve-import-input");
  var interpSelectEl = document.getElementById("ce-interp-select");
  var autoHandleChk = document.getElementById("chk-ce-auto");
  var lockHandlesChk = document.getElementById("chk-ce-lock");
  var optsBoxEl = document.getElementById("ce-opts-box");
  var optsToggleBtn = document.getElementById("btn-ce-opts-toggle");

  function curvesMatch(a, b) {
    if (!a || !b || a.length < 4 || b.length < 4) return false;
    return Math.abs(a[0] - b[0]) < 0.004 &&
      Math.abs(a[1] - b[1]) < 0.004 &&
      Math.abs(a[2] - b[2]) < 0.004 &&
      Math.abs(a[3] - b[3]) < 0.004;
  }

  function syncHistoryBtns() {
    if (undoCurveBtn) undoCurveBtn.disabled = curveHistoryIdx <= 0;
    if (redoCurveBtn) redoCurveBtn.disabled = curveHistoryIdx >= curveHistory.length - 1;
  }

  function pushCurveHistory(arr) {
    var snap = [
      Number((Number(arr[0]) || 0).toFixed(2)),
      Number((Number(arr[1]) || 0).toFixed(2)),
      Number((Number(arr[2]) || 0).toFixed(2)),
      Number((Number(arr[3]) || 0).toFixed(2))
    ];
    if (curveHistoryIdx >= 0 && curvesMatch(curveHistory[curveHistoryIdx], snap)) return;
    if (curveHistoryIdx < curveHistory.length - 1) {
      curveHistory = curveHistory.slice(0, curveHistoryIdx + 1);
    }
    curveHistory.push(snap);
    if (curveHistory.length > 60) {
      curveHistory.shift();
    }
    curveHistoryIdx = curveHistory.length - 1;
    syncHistoryBtns();
  }

  function syncActivePresetHighlight(c) {
    document.querySelectorAll(".preset-card").forEach(function (card) {
      var rawV = card.getAttribute("data-v");
      if (!rawV) return;
      var pv = rawV.split(",").map(Number);
      card.classList.toggle("active", curvesMatch(pv, c));
    });
  }

  function fitBezierInputWidth() {
    if (!bezierInput) return;
    var len = (bezierInput.value || "").length;
    bezierInput.style.width = "calc(" + Math.max(8, len) + "ch + 22px)";
  }
  fitBezierInputWidth();

  var bezier = new BezierEditor(
    document.getElementById("bezier-canvas"),
    function (c) {
      bezierInput.value = c.map(function (n) { return n.toFixed(2); }).join(", ");
      fitBezierInputWidth();
      syncActivePresetHighlight(c);
    },
    function (committed) {
      pushCurveHistory(committed);
    }
  );

  // Sync saved Curve Options UI
  function applyCurveOptsToUI() {
    bezier.autoHandle = Boolean(state.curveOpts.autoHandle);
    bezier.lockHandles = Boolean(state.curveOpts.lockHandles);
    bezier.setGridStep(state.curveOpts.gridStep || 0.25);
    if (state.curveOpts.interp === "velocity") state.applyMode = "velocity";
    else state.applyMode = "influence";
    if (interpSelectEl) interpSelectEl.value = state.curveOpts.interp || "bezier";
    if (autoHandleChk) autoHandleChk.checked = bezier.autoHandle;
    if (lockHandlesChk) lockHandlesChk.checked = bezier.lockHandles;
    if (optsBoxEl) optsBoxEl.classList.toggle("is-collapsed", Boolean(state.curveOpts.optsCollapsed));
    if (optsToggleBtn) optsToggleBtn.setAttribute("aria-expanded", String(!state.curveOpts.optsCollapsed));
  }
  applyCurveOptsToUI();
  syncHistoryBtns();

  if (optsToggleBtn) {
    optsToggleBtn.addEventListener("click", function () {
      state.curveOpts.optsCollapsed = !state.curveOpts.optsCollapsed;
      saveCurveOpts();
      applyCurveOptsToUI();
    });
  }
  if (interpSelectEl) {
    interpSelectEl.addEventListener("change", function () {
      state.curveOpts.interp = interpSelectEl.value || "bezier";
      saveCurveOpts();
      applyCurveOptsToUI();
      if (state.curveOpts.interp === "linear") {
        bezier.setCurve([0, 0, 1, 1], false, true);
        pushCurveHistory([0, 0, 1, 1]);
      }
    });
  }
  if (autoHandleChk) {
    autoHandleChk.addEventListener("change", function () {
      state.curveOpts.autoHandle = Boolean(autoHandleChk.checked);
      saveCurveOpts();
      applyCurveOptsToUI();
    });
  }
  if (lockHandlesChk) {
    lockHandlesChk.addEventListener("change", function () {
      state.curveOpts.lockHandles = Boolean(lockHandlesChk.checked);
      saveCurveOpts();
      applyCurveOptsToUI();
    });
  }

  bezierInput.addEventListener("input", fitBezierInputWidth);
  bezierInput.addEventListener("change", function () {
    var nums = bezierInput.value.match(/-?\d*\.?\d+/g);
    if (nums && nums.length >= 4) {
      var parsed = nums.slice(0, 4).map(parseFloat);
      bezier.setCurve(parsed, false, true);
      bezier.fitZoom();
      pushCurveHistory(bezier.curve);
    } else {
      setStatus("Enter 4 numbers: x1, y1, x2, y2", "warn");
    }
  });

  function flashCoordBtn(btn) {
    if (!btn) return;
    btn.classList.add("is-done");
    clearTimeout(btn._flashTimer);
    btn._flashTimer = setTimeout(function () { btn.classList.remove("is-done"); }, 900);
  }

  function applyPastedCurveText(rawTxt) {
    var nums = String(rawTxt || "").match(/-?\d*\.?\d+/g);
    if (!nums || nums.length < 4) {
      setStatus("Clipboard has no valid 4 bezier values.", "warn");
      return;
    }
    var parsed = nums.slice(0, 4).map(parseFloat);
    if (parsed.some(function (n) { return !isFinite(n); })) {
      setStatus("Clipboard has invalid bezier numbers.", "warn");
      return;
    }
    bezier.setCurve(parsed, false, true);
    bezier.fitZoom();
    pushCurveHistory(bezier.curve);
    flashCoordBtn(pasteCurveBtn);
    setStatus("Pasted curve: " + bezier.curve.map(function (n) { return n.toFixed(2); }).join(", "), "ok");
  }

  function copyTextToClipboard(txt, onOk, onFail) {
    function fallbackCopy() {
      try {
        var ta = document.createElement("textarea");
        ta.value = txt;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) { if (onOk) onOk(); return; }
      } catch (e1) {}
      try {
        var nreq = (typeof require === "function") ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
        if (nreq) {
          var cl = nreq("child_process").spawn("clip.exe", [], { windowsHide: true });
          cl.stdin.end(txt);
          if (onOk) onOk();
          return;
        }
      } catch (e2) {}
      if (onFail) onFail();
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(txt).then(function () {
        if (onOk) onOk();
      }).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  if (copyCurveBtn) {
    copyCurveBtn.addEventListener("click", function () {
      var txt = (bezierInput && bezierInput.value ? bezierInput.value.trim() : "") ||
        bezier.curve.map(function (n) { return n.toFixed(2); }).join(", ");
      copyTextToClipboard(
        txt,
        function () {
          flashCoordBtn(copyCurveBtn);
          setStatus("Copied curve: " + txt, "ok");
        },
        function () {
          setStatus("Could not copy curve values.", "warn");
        }
      );
    });
  }

  if (pasteCurveBtn) {
    pasteCurveBtn.addEventListener("click", function () {
      function psPasteFallback() {
        try {
          var nreq = (typeof require === "function") ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
          if (nreq) {
            nreq("child_process").execFile(
              "powershell.exe",
              ["-NoProfile", "-Command", "Get-Clipboard"],
              { encoding: "utf8", windowsHide: true },
              function (err, stdout) {
                if (!err && stdout && stdout.trim()) {
                  applyPastedCurveText(stdout);
                } else {
                  setStatus("Clipboard is empty.", "warn");
                }
              }
            );
            return;
          }
        } catch (e3) {}
        setStatus("Clipboard read unavailable — paste with Ctrl+V.", "warn");
      }
      if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
        navigator.clipboard.readText().then(function (txt) {
          if (txt && txt.trim()) applyPastedCurveText(txt);
          else psPasteFallback();
        }).catch(psPasteFallback);
      } else {
        psPasteFallback();
      }
    });
  }

  document.getElementById("btn-zoom-in").addEventListener("click", function () {
    var next = bezier.setGridStep(Math.min(0.50, bezier.gridStep + 0.05));
    state.curveOpts.gridStep = next;
    saveCurveOpts();
    setStatus("Grid spacing: " + next.toFixed(2), "ok");
  });
  document.getElementById("btn-zoom-out").addEventListener("click", function () {
    var next = bezier.setGridStep(Math.max(0.05, bezier.gridStep - 0.05));
    state.curveOpts.gridStep = next;
    saveCurveOpts();
    setStatus("Grid spacing: " + next.toFixed(2), "ok");
  });
  document.getElementById("btn-zoom-fit").addEventListener("click", function () {
    var next = bezier.setGridStep(0.25);
    state.curveOpts.gridStep = next;
    saveCurveOpts();
    setStatus("Grid spacing reset: 0.25", "ok");
  });
  document.getElementById("btn-mirror").addEventListener("click", function () { bezier.mirror(); });

  function undoCurve() {
    if (curveHistoryIdx <= 0) return;
    curveHistoryIdx--;
    bezier.setCurve(curveHistory[curveHistoryIdx], false, true);
    bezier.fitZoom();
    syncHistoryBtns();
  }

  function redoCurve() {
    if (curveHistoryIdx >= curveHistory.length - 1) return;
    curveHistoryIdx++;
    bezier.setCurve(curveHistory[curveHistoryIdx], false, true);
    bezier.fitZoom();
    syncHistoryBtns();
  }

  function resetCurveToDefault() {
    bezier.stopPreview(false);
    bezier.zoom = 1.0;
    bezier.setCurve(DEFAULT_CURVE.slice(), false, true);
    pushCurveHistory(DEFAULT_CURVE);
    setStatus("Reset curve to default", "ok");
  }

  function syncPreviewBtnUI(active) {
    if (!previewCurveBtn) return;
    previewCurveBtn.classList.toggle("is-playing", Boolean(active));
    var ico = previewCurveBtn.querySelector(".dot-icon");
    if (ico) {
      ico.setAttribute("data-icon", active ? "pause" : "play");
      ico.innerHTML = makeIconSVG(active ? "pause" : "play");
    }
    var lbl = document.getElementById("curve-prev-lbl");
    if (lbl) lbl.textContent = active ? "Stop" : "Preview";
  }

  function toggleCurvePreview() {
    if (bezier.previewing) {
      bezier.stopPreview(false);
    } else {
      bezier.startPreview(syncPreviewBtnUI);
    }
  }

  if (undoCurveBtn) undoCurveBtn.addEventListener("click", undoCurve);
  if (redoCurveBtn) redoCurveBtn.addEventListener("click", redoCurve);
  if (resetCurveBtn) resetCurveBtn.addEventListener("click", resetCurveToDefault);
  if (previewCurveBtn) previewCurveBtn.addEventListener("click", toggleCurvePreview);

  function applyCurrentCurve() {
    var c = bezier.curve;
    if (state.curveOpts.interp === "linear") {
      runJSX("Aether.setLinear()");
      return;
    }
    var mode = state.curveOpts.interp === "velocity" ? "velocity" : "influence";
    runJSX("Aether.applyCubicBezier(" + c[0] + "," + c[1] + "," + c[2] + "," + c[3] + ',"' + mode + '")');
  }

  document.getElementById("btn-apply-curve").addEventListener("click", applyCurrentCurve);

  document.getElementById("btn-read-curve").addEventListener("click", function () {
    runJSX("Aether.sampleCurve()", function (d) {
      if (d && d.length === 4) {
        bezier.setCurve(d, false, true);
        bezier.fitZoom();
        pushCurveHistory(bezier.curve);
      }
    });
  });

  // Graph Library Export & Import (.aethercurves / .flow / .json / CSS cubic-bezier)
  function sanitizeExportFilePart(name) {
    return String(name || "Library").replace(/[<>:"/\\|?*\x00-\x1f]+/g, " ").trim() || "Library";
  }

  function buildCurveExportPayload(selectedLibs) {
    state.customCurves = flattenCustomCurves(state.curveLibs);
    var libs = Array.isArray(selectedLibs) && selectedLibs.length
      ? selectedLibs
      : state.curveLibs;
    var includedIds = {};
    var outLibraries = libs.map(function (lib) {
      var list = (lib.curves || []).map(function (c) {
        if (c && c.id) includedIds[String(c.id)] = true;
        return { id: c.id, name: c.name, v: c.v.slice() };
      });
      return { id: lib.id, name: lib.name, curves: list };
    });
    var customOut = [];
    libs.forEach(function (lib) {
      if (lib.builtin || lib.id === "lib_common") return;
      (lib.curves || []).forEach(function (c) {
        customOut.push({ id: c.id, name: c.name, v: c.v.slice() });
      });
    });
    return {
      format: "aether-curve-library",
      version: 2,
      exportedAt: new Date().toISOString(),
      currentCurve: bezier.curve.slice(),
      libraries: outLibraries,
      customPresets: customOut,
      favorites: state.curveFavs.filter(function (fid) {
        return !Array.isArray(selectedLibs) || Boolean(includedIds[String(fid)]);
      })
    };
  }

  function makeFlowUuid(seed) {
    if (seed && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(seed))) {
      return String(seed).toLowerCase();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (ch) {
      var r = Math.random() * 16 | 0;
      var v = ch === "x" ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  function curvesToFlowArray(curves) {
    return (curves || []).map(function (c) {
      var vec = Array.isArray(c.v) && c.v.length >= 4 ? c.v : bezier.curve;
      return {
        _id: makeFlowUuid(c.id),
        name: String(c.name || "Curve").trim(),
        value: [
          Number((Number(vec[0]) || 0).toFixed(3)),
          Number((Number(vec[1]) || 0).toFixed(3)),
          Number((Number(vec[2]) || 0).toFixed(3)),
          Number((Number(vec[3]) || 0).toFixed(3))
        ]
      };
    });
  }

  function buildFlowExportPayload(selectedLibs) {
    var libs = Array.isArray(selectedLibs) && selectedLibs.length
      ? selectedLibs
      : null;
    if (libs) {
      var merged = [];
      libs.forEach(function (l) {
        merged = merged.concat(l.curves || []);
      });
      return curvesToFlowArray(merged);
    }
    var descriptors = getAllLibraryDescriptors();
    var targetLib = state.openedLibId
      ? descriptors.find(function (l) { return l.id === state.openedLibId; })
      : (state.activeLibId ? descriptors.find(function (l) { return l.id === state.activeLibId; }) : null);
    var curves = targetLib ? (targetLib.curves || []) : flattenCustomCurves(state.curveLibs);
    if (!curves.length) curves = [{ id: "", name: "Custom Curve", v: bezier.curve.slice() }];
    return curvesToFlowArray(curves);
  }

  var _curveExportBusy = false;

  function writeCurveExportTextQuiet(filePath, jsonText) {
    try {
      var nreq = (typeof require === "function") ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (nreq) {
        nreq("fs").writeFileSync(filePath, jsonText, "utf8");
        return true;
      }
    } catch (eFs) {}
    try {
      if (window.cep && window.cep.fs && typeof window.cep.fs.writeFile === "function") {
        var wRes = window.cep.fs.writeFile(filePath, jsonText);
        if (!wRes || wRes.err === 0) return true;
      }
    } catch (eCepW) {}
    return false;
  }

  function writeCurveExportText(filePath, jsonText, okMsg) {
    if (writeCurveExportTextQuiet(filePath, jsonText)) {
      setStatus(okMsg, "ok");
      return true;
    }
    return false;
  }

  function downloadCurveBlobFallback(fileName, jsonText, okMsg) {
    try {
      var blob = new Blob([jsonText], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      setStatus(okMsg, "ok");
    } catch (eDl) {
      setStatus("Export failed: " + (eDl.message || eDl), "error");
    }
  }

  function pickCurveExportTargetWindows(defaultFileName, callback) {
    try {
      var nreq = (typeof require === "function") ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      var nproc = (typeof process !== "undefined" && process) ? process : (window.cep_node && window.cep_node.process ? window.cep_node.process : null);
      if (!nreq || !nproc || nproc.platform !== "win32") {
        callback(null, true);
        return;
      }
      var execFile = nreq("child_process").execFile;
      var safeDef = String(defaultFileName || "aether-curve-library.aethercurves").replace(/'/g, "''");
      var psScript = [
        "Add-Type -AssemblyName System.Windows.Forms | Out-Null",
        "[System.Windows.Forms.Application]::EnableVisualStyles()",
        "$dlg = New-Object System.Windows.Forms.SaveFileDialog",
        "$dlg.Title = 'Export Curve Library'",
        "$dlg.Filter = 'Aether Curve Library (*.aethercurves;*.json)|*.aethercurves;*.json|Flow Presets (*.flow)|*.flow'",
        "$dlg.FilterIndex = 1",
        "$dlg.AddExtension = $true",
        "$dlg.OverwritePrompt = $true",
        "$dlg.AutoUpgradeEnabled = $true",
        "$dlg.FileName = '" + safeDef + "'",
        "$ae = Get-Process -Name AfterFX -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1",
        "$nw = $null",
        "try {",
        "  if ($ae) {",
        "    $nw = New-Object System.Windows.Forms.NativeWindow",
        "    $nw.AssignHandle($ae.MainWindowHandle)",
        "    $res = $dlg.ShowDialog($nw)",
        "  } else {",
        "    $res = $dlg.ShowDialog()",
        "  }",
        "} finally {",
        "  if ($nw) { $nw.ReleaseHandle() }",
        "}",
        "if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {",
        "  Write-Output ('OK|' + $dlg.FilterIndex + '|' + $dlg.FileName)",
        "} else {",
        "  Write-Output 'CANCEL'",
        "}"
      ].join("\n");
      var NBuf = (typeof Buffer !== "undefined") ? Buffer : ((window.cep_node && window.cep_node.Buffer) ? window.cep_node.Buffer : nreq("buffer").Buffer);
      var b64 = NBuf.from(psScript, "utf16le").toString("base64");
      execFile(
        "powershell.exe",
        ["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-EncodedCommand", b64],
        { windowsHide: true },
        function (err, stdout) {
          if (err) {
            callback(null, true);
            return;
          }
          var out = String(stdout || "").trim();
          if (out.indexOf("OK|") === 0) {
            var rest = out.slice(3);
            var bar = rest.indexOf("|");
            var idx = bar >= 0 ? (parseInt(rest.slice(0, bar), 10) || 1) : 1;
            var chosen = bar >= 0 ? rest.slice(bar + 1).trim() : rest.trim();
            callback(chosen ? { path: chosen, filterIndex: idx } : null, false);
            return;
          }
          callback(null, false);
        }
      );
    } catch (eDlg) {
      callback(null, true);
    }
  }

  function joinExportPath(dir, fileName) {
    try {
      var nreq = (typeof require === "function") ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (nreq) return nreq("path").join(dir, fileName);
    } catch (eP) {}
    var sep = dir.indexOf("\\") !== -1 ? "\\" : "/";
    return dir.replace(/[\\/]+$/, "") + sep + fileName;
  }

  function splitExportDirAndBase(filePath) {
    try {
      var nreq = (typeof require === "function") ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (nreq) {
        var np = nreq("path");
        var rawBase = np.basename(filePath).replace(/\.(flow|aethercurves|json)$/i, "").trim() || "aether-curves";
        return { dir: np.dirname(filePath), base: rawBase };
      }
    } catch (eP2) {}
    var slash = Math.max(filePath.lastIndexOf("\\"), filePath.lastIndexOf("/"));
    var dir = slash >= 0 ? filePath.slice(0, slash) : "";
    var fn = slash >= 0 ? filePath.slice(slash + 1) : filePath;
    return {
      dir: dir,
      base: fn.replace(/\.(flow|aethercurves|json)$/i, "").trim() || "aether-curves"
    };
  }

  function finalizeCurveExport(chosenPath, filterIndex, selectedLibs) {
    var targetPath = String(chosenPath || "").trim();
    if (!targetPath) return;

    var libs = Array.isArray(selectedLibs) && selectedLibs.length
      ? selectedLibs
      : state.curveLibs.slice();
    if (!libs.length) {
      setStatus("No libraries selected to export.", "warn");
      return;
    }

    var isFlow = (filterIndex === 2) || /\.flow$/i.test(targetPath);
    if (isFlow) {
      if (libs.length === 1) {
        var singleLib = libs[0];
        var flowArr = curvesToFlowArray(singleLib.curves || []);
        if (!flowArr.length) {
          setStatus(singleLib.name + " has no curves to export.", "warn");
          return;
        }
        if (!/\.flow$/i.test(targetPath)) {
          if (/\.aethercurves$/i.test(targetPath)) {
            targetPath = targetPath.replace(/\.aethercurves$/i, ".flow");
          } else if (!/\.[^\\/.]+$/.test(targetPath)) {
            targetPath += ".flow";
          }
        }
        var singleMsg = "Exported " + singleLib.name + " (" + flowArr.length + " curve" + (flowArr.length === 1 ? "" : "s") + ") (.flow)";
        if (!writeCurveExportText(targetPath, JSON.stringify(flowArr, null, 4), singleMsg)) {
          setStatus("Failed to write .flow export file.", "error");
        }
        return;
      }

      var validLibs = libs.filter(function (l) { return (l.curves || []).length > 0; });
      if (!validLibs.length) {
        setStatus("Selected libraries have no curves to export.", "warn");
        return;
      }
      var parts = splitExportDirAndBase(targetPath);
      var usedNames = {};
      var writtenFiles = 0;
      var totalFlowCurves = 0;
      validLibs.forEach(function (lib) {
        var libLabel = sanitizeExportFilePart(lib.name);
        var stem = parts.base + "_" + libLabel;
        var key = stem.toLowerCase();
        var count = (usedNames[key] || 0) + 1;
        usedNames[key] = count;
        if (count > 1) stem += "_" + count;
        var outPath = joinExportPath(parts.dir, stem + ".flow");
        var arr = curvesToFlowArray(lib.curves);
        if (writeCurveExportTextQuiet(outPath, JSON.stringify(arr, null, 4))) {
          writtenFiles++;
          totalFlowCurves += arr.length;
        }
      });
      if (writtenFiles > 0) {
        setStatus("Exported " + writtenFiles + " .flow file" + (writtenFiles === 1 ? "" : "s") + " (" + totalFlowCurves + " curves)", "ok");
      } else {
        setStatus("Failed to write .flow export files.", "error");
      }
      return;
    }

    var payload = buildCurveExportPayload(libs);
    var totalCurves = 0;
    payload.libraries.forEach(function (l) { totalCurves += (l.curves || []).length; });
    var aetherMsg = "Exported " + payload.libraries.length + (payload.libraries.length === 1 ? " library" : " libraries") +
      " (" + totalCurves + " curves)" + (/\.json$/i.test(targetPath) ? " (.json)" : " (.aethercurves)");
    if (!writeCurveExportText(targetPath, JSON.stringify(payload, null, 2), aetherMsg)) {
      setStatus("Failed to write curve export file.", "error");
    }
  }

  function exportCurveLibrary(selectedLibs) {
    if (_curveExportBusy) return;
    _curveExportBusy = true;

    var libs = Array.isArray(selectedLibs) && selectedLibs.length
      ? selectedLibs
      : state.curveLibs.slice();
    var defaultName = libs.length === 1
      ? (sanitizeExportFilePart(libs[0].name) + ".aethercurves")
      : "aether-curve-library.aethercurves";

    pickCurveExportTargetWindows(defaultName, function (picked, useFallback) {
      _curveExportBusy = false;
      if (!useFallback) {
        if (picked && picked.path) finalizeCurveExport(picked.path, picked.filterIndex, libs);
        return;
      }

      try {
        if (window.cep && window.cep.fs && typeof window.cep.fs.showSaveDialogEx === "function") {
          var res = window.cep.fs.showSaveDialogEx(
            "Export Curve Library",
            "",
            ["aethercurves", "flow", "json"],
            defaultName,
            "Aether Curve Library (*.aethercurves;*.flow;*.json)"
          );
          if (res && res.err === 0 && res.data) {
            finalizeCurveExport(res.data, /\.flow$/i.test(res.data) ? 2 : 1, libs);
            return;
          } else if (res && !res.data) {
            return;
          }
        }
      } catch (eCep) {}

      downloadCurveBlobFallback(
        defaultName,
        JSON.stringify(buildCurveExportPayload(libs), null, 2),
        "Exported Aether curve library (.aethercurves)"
      );
    });
  }

  function parseImportedCurvesText(rawText) {
    var txt = String(rawText || "").trim();
    if (!txt) return { presets: [], favs: [], currentCurve: null };

    var presets = [];
    var favs = [];
    var currentCurve = null;

    function normVec(v) {
      if (!Array.isArray(v) || v.length < 4) return null;
      var nums = v.slice(0, 4).map(Number);
      if (nums.some(function (n) { return !isFinite(n); })) return null;
      return [
        Math.max(0, Math.min(1, Number(nums[0].toFixed(3)))),
        Math.max(-5.0, Math.min(5.0, Number(nums[1].toFixed(3)))),
        Math.max(0, Math.min(1, Number(nums[2].toFixed(3)))),
        Math.max(-5.0, Math.min(5.0, Number(nums[3].toFixed(3))))
      ];
    }

    try {
      var data = JSON.parse(txt);
      if (data && typeof data === "object") {
        if (Array.isArray(data.currentCurve)) currentCurve = normVec(data.currentCurve);
        if (Array.isArray(data.favorites)) {
          favs = data.favorites.filter(function (x) { return typeof x === "string"; });
        }
        var parsedLibs = [];
        if (Array.isArray(data.libraries)) {
          data.libraries.forEach(function (libObj, li) {
            if (!libObj || !Array.isArray(libObj.curves)) return;
            var libCurves = [];
            libObj.curves.forEach(function (entry, idx) {
              var vec = entry && normVec(entry.v || entry.value || entry.values || entry.curve || entry.bezier || entry);
              if (vec) {
                libCurves.push({
                  id: entry.id || entry._id || ("imp_" + Date.now() + "_" + li + "_" + idx),
                  name: String(entry.name || entry.label || ("Imported " + (libCurves.length + 1))).trim(),
                  v: vec
                });
              }
            });
            parsedLibs.push({
              name: String(libObj.name || ("Library " + (li + 1))).trim(),
              curves: libCurves
            });
          });
        }

        var srcList = Array.isArray(data) ? data
          : Array.isArray(data.customPresets) ? data.customPresets
          : Array.isArray(data.presets) ? data.presets
          : Array.isArray(data.curves) ? data.curves
          : Array.isArray(data.graphs) ? data.graphs
          : Array.isArray(data.library) ? data.library : null;

        if (srcList) {
          srcList.forEach(function (entry, idx) {
            if (!entry) return;
            var rawVec = entry.v || entry.value || entry.values || entry.curve || entry.bezier || entry;
            var vec = normVec(rawVec);
            if (!vec && Array.isArray(entry) && entry.length >= 2 && Array.isArray(entry[1])) {
              vec = normVec(entry[1]);
            }
            if (vec) {
              presets.push({
                id: entry.id || entry._id || ("imp_" + Date.now() + "_" + idx),
                name: String(entry.name || entry.label || ("Imported " + (presets.length + 1))).trim(),
                v: vec
              });
            }
          });
        } else if (!Array.isArray(data) && !srcList && !data.format && !parsedLibs.length) {
          // Key-value map: { "Whip In": [0.7, 0, 0.2, 1] }
          Object.keys(data).forEach(function (k, idx) {
            var vec = normVec(data[k]);
            if (vec) presets.push({ id: "imp_" + Date.now() + "_" + idx, name: k, v: vec });
          });
        }
        return { presets: presets, libraries: parsedLibs, favs: favs, currentCurve: currentCurve };
      }
    } catch (eJson) {}

    // Fallback plain-text / CSS cubic-bezier(...) parser
    txt.split(/\r?\n/).forEach(function (line, idx) {
      var nums = line.match(/-?\d*\.?\d+/g);
      if (!nums || nums.length < 4) return;
      var vec = normVec(nums.slice(-4).map(parseFloat));
      if (!vec) return;
      var labelPart = line.split(/[:=(]/)[0].replace(/[^\w\s-]/g, "").trim();
      presets.push({
        id: "imp_" + Date.now() + "_" + idx,
        name: labelPart || ("Imported " + (presets.length + 1)),
        v: vec
      });
    });

    return { presets: presets, libraries: [], favs: favs, currentCurve: currentCurve };
  }

  function findOrCreateLibraryByName(name) {
    var clean = String(name || "").trim() || "Custom";
    var low = clean.toLowerCase();
    for (var i = 0; i < state.curveLibs.length; i++) {
      if (state.curveLibs[i].name.toLowerCase() === low) {
        state.curveLibs[i].collapsed = false;
        return state.curveLibs[i];
      }
    }
    var lib = {
      id: "lib_" + Date.now() + "_" + state.curveLibs.length,
      name: clean,
      collapsed: false,
      curves: []
    };
    state.curveLibs.push(lib);
    ensureLibInOrder(lib.id);
    return lib;
  }

  function importCurveLibraryText(rawText, fileName) {
    var parsed = parseImportedCurvesText(rawText);
    var added = 0;
    var firstImportedCurve = null;

    function addCurvesToLib(targetLib, list) {
      list.forEach(function (imp) {
        var exists = targetLib.curves.some(function (ex) {
          return ex.name === imp.name && curvesMatch(ex.v, imp.v);
        });
        if (!exists) {
          targetLib.curves.push(imp);
          if (!firstImportedCurve) firstImportedCurve = imp.v;
          added++;
        }
      });
    }

    if (parsed.libraries && parsed.libraries.length) {
      var lastImpLib = null;
      parsed.libraries.forEach(function (impLib) {
        var lib = findOrCreateLibraryByName(impLib.name);
        addCurvesToLib(lib, impLib.curves || []);
        lastImpLib = lib;
      });
      if (lastImpLib) focusAccordionLibrary(lastImpLib.id);
    } else if (parsed.presets.length) {
      var openCustom = state.openedLibId && state.openedLibId !== "lib_common"
        ? state.curveLibs.find(function (l) { return l.id === state.openedLibId; })
        : null;
      var libTitle = fileName ? String(fileName).replace(/\.[^/.]+$/, "").trim() : "Custom";
      var targetLib = openCustom || findOrCreateLibraryByName(libTitle || "Custom");
      addCurvesToLib(targetLib, parsed.presets);
      focusAccordionLibrary(targetLib.id);
    }

    var favAdded = 0;
    parsed.favs.forEach(function (fid) {
      if (state.curveFavs.indexOf(fid) === -1) {
        state.curveFavs.push(fid);
        favAdded++;
      }
    });

    if (parsed.currentCurve) {
      bezier.setCurve(parsed.currentCurve, false, true);
      bezier.fitZoom();
      pushCurveHistory(bezier.curve);
    } else if (firstImportedCurve) {
      bezier.setCurve(firstImportedCurve, false, true);
      bezier.fitZoom();
      pushCurveHistory(bezier.curve);
    }

    if (!added && !favAdded && !parsed.currentCurve) {
      setStatus("No valid curves found in file.", "warn");
      return 0;
    }

    if (added > 0) state.favFilter = false;
    saveCurves();
    saveCurveFavs();
    updateFavFilterBtn();
    renderPresets();
    setStatus("Imported " + added + " curve" + (added === 1 ? "" : "s") + (favAdded ? (" · " + favAdded + " favs") : ""), "ok");
    return added;
  }

  window._aetherCurveIO = {
    exportPayload: buildCurveExportPayload,
    exportFlowPayload: buildFlowExportPayload,
    importText: importCurveLibraryText
  };

  var exportLibModal = document.getElementById("curve-export-modal");
  var exportLibListEl = document.getElementById("ce-exp-list");
  var exportLibCountEl = document.getElementById("ce-exp-count");
  var exportLibConfirmBtn = document.getElementById("btn-export-modal-confirm");
  var _exportModalLibs = [];

  function syncExportLibModalCount() {
    if (!exportLibListEl) return;
    var checkedCount = 0;
    var curveSum = 0;
    exportLibListEl.querySelectorAll(".ce-exp-chk").forEach(function (chk) {
      var row = chk.closest(".ce-exp-row");
      if (row) row.classList.toggle("is-checked", chk.checked);
      if (chk.checked) {
        checkedCount++;
        var lib = _exportModalLibs.find(function (l) { return l.id === chk.value; });
        if (lib) curveSum += (lib.curves || []).length;
      }
    });
    if (exportLibCountEl) {
      exportLibCountEl.textContent = checkedCount + " SELECTED · " + curveSum + " CURVES";
    }
    if (exportLibConfirmBtn) {
      exportLibConfirmBtn.disabled = checkedCount === 0;
    }
  }

  function closeExportLibrariesModal() {
    if (!exportLibModal) return;
    exportLibModal.classList.remove("open");
    exportLibModal.setAttribute("aria-hidden", "true");
  }

  function openExportLibrariesModal() {
    if (!exportLibModal || !exportLibListEl) {
      exportCurveLibrary();
      return;
    }
    _exportModalLibs = getAllLibraryDescriptors();
    var defaultSelected = {};
    if (state.openedLibId && _exportModalLibs.some(function (l) { return l.id === state.openedLibId; })) {
      defaultSelected[state.openedLibId] = true;
    } else if (state.activeLibId && _exportModalLibs.some(function (l) { return l.id === state.activeLibId; })) {
      defaultSelected[state.activeLibId] = true;
    } else if (!state.curveOpts.commonCollapsed && _exportModalLibs.slice(1).every(function (l) { return Boolean(l.collapsed); })) {
      defaultSelected["lib_common"] = true;
    } else {
      var anyCustomCurves = false;
      _exportModalLibs.forEach(function (l) {
        if (!l.builtin && (l.curves || []).length > 0) {
          defaultSelected[l.id] = true;
          anyCustomCurves = true;
        }
      });
      if (!anyCustomCurves) defaultSelected["lib_common"] = true;
    }

    exportLibListEl.innerHTML = "";
    _exportModalLibs.forEach(function (lib) {
      var lbl = document.createElement("label");
      lbl.className = "ce-exp-row";

      var left = document.createElement("span");
      left.className = "ce-exp-row-l";

      var chk = document.createElement("input");
      chk.type = "checkbox";
      chk.className = "ce-exp-chk";
      chk.value = lib.id;
      chk.checked = Boolean(defaultSelected[lib.id]);
      chk.addEventListener("change", syncExportLibModalCount);

      var nameSpan = document.createElement("span");
      nameSpan.className = "ce-exp-name";
      nameSpan.textContent = lib.name;

      left.appendChild(chk);
      left.appendChild(nameSpan);
      if (lib.builtin) {
        var tag = document.createElement("span");
        tag.className = "ce-exp-tag";
        tag.textContent = "Built-in";
        left.appendChild(tag);
      }

      var cnt = document.createElement("span");
      cnt.className = "ce-exp-badge";
      cnt.textContent = String((lib.curves || []).length);

      lbl.appendChild(left);
      lbl.appendChild(cnt);
      exportLibListEl.appendChild(lbl);
    });

    syncExportLibModalCount();
    exportLibModal.classList.add("open");
    exportLibModal.setAttribute("aria-hidden", "false");
  }

  if (exportLibModal) {
    var expCloseBtn = document.getElementById("btn-export-modal-close");
    var expCancelBtn = document.getElementById("btn-export-modal-cancel");
    var expAllBtn = document.getElementById("btn-exp-sel-all");
    var expNoneBtn = document.getElementById("btn-exp-sel-none");
    if (expCloseBtn) expCloseBtn.addEventListener("click", closeExportLibrariesModal);
    if (expCancelBtn) expCancelBtn.addEventListener("click", closeExportLibrariesModal);
    exportLibModal.addEventListener("click", function (e) {
      if (e.target === exportLibModal) closeExportLibrariesModal();
    });
    if (expAllBtn) {
      expAllBtn.addEventListener("click", function () {
        if (!exportLibListEl) return;
        exportLibListEl.querySelectorAll(".ce-exp-chk").forEach(function (chk) { chk.checked = true; });
        syncExportLibModalCount();
      });
    }
    if (expNoneBtn) {
      expNoneBtn.addEventListener("click", function () {
        if (!exportLibListEl) return;
        exportLibListEl.querySelectorAll(".ce-exp-chk").forEach(function (chk) { chk.checked = false; });
        syncExportLibModalCount();
      });
    }
    if (exportLibConfirmBtn) {
      exportLibConfirmBtn.addEventListener("click", function () {
        if (!exportLibListEl) return;
        var chosen = [];
        exportLibListEl.querySelectorAll(".ce-exp-chk").forEach(function (chk) {
          if (!chk.checked) return;
          var found = _exportModalLibs.find(function (l) { return l.id === chk.value; });
          if (found) chosen.push(found);
        });
        if (!chosen.length) return;
        closeExportLibrariesModal();
        exportCurveLibrary(chosen);
      });
    }
  }

  if (exportCurveBtn) {
    exportCurveBtn.addEventListener("click", function () {
      openExportLibrariesModal();
    });
  }
  if (importCurveBtn && importCurveInput) {
    importCurveBtn.addEventListener("click", function () {
      importCurveInput.value = "";
      importCurveInput.click();
    });
    importCurveInput.addEventListener("change", function () {
      var f = importCurveInput.files && importCurveInput.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { importCurveLibraryText(String(reader.result || ""), f.name); };
      reader.readAsText(f);
    });
  }

  // Keyboard shortcuts for Undo / Redo / Preview in Motion tab
  window.addEventListener("keydown", function (e) {
    if (exportLibModal && exportLibModal.classList.contains("open")) {
      if (e.key === "Escape") closeExportLibrariesModal();
      return;
    }
    if (state.activeTab !== "motion") return;
    if (curveModal && curveModal.classList.contains("open")) return;
    var tag = document.activeElement ? document.activeElement.tagName : "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    var ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && !e.shiftKey && (e.key === "z" || e.key === "Z")) {
      e.preventDefault();
      undoCurve();
    } else if ((ctrl && (e.key === "y" || e.key === "Y")) || (ctrl && e.shiftKey && (e.key === "z" || e.key === "Z"))) {
      e.preventDefault();
      redoCurve();
    } else if (e.key === " " && !e.repeat) {
      e.preventDefault();
      toggleCurvePreview();
    }
  });

  // Save / Rename Curve & Library Modal
  var curveModal = document.getElementById("curve-modal");
  var curveNameInput = document.getElementById("curve-name-input");
  var modalPreviewRow = document.getElementById("modal-preview-row");
  var curveLibRow = document.getElementById("curve-lib-row");
  var curveLibSelect = document.getElementById("curve-lib-select");
  var addCurveLibBtn = document.getElementById("btn-add-curve-lib");

  function openCurveModal(mode, targetLibId, editCurveId) {
    // Support legacy numeric signature openCurveModal(-1) if ever called directly
    if (typeof mode === "number") {
      mode = mode >= 0 ? "rename-curve" : "save-curve";
    }
    state.modalMode = mode || "save-curve";
    state.modalTargetLibId = targetLibId || "";
    state.modalEditCurveId = editCurveId || "";

    var titleEl = document.getElementById("curve-modal-title");
    var confirmEl = document.getElementById("btn-modal-confirm");

    if (state.modalMode === "new-lib" || state.modalMode === "rename-lib") {
      if (modalPreviewRow) modalPreviewRow.style.display = "none";
      if (curveLibRow) curveLibRow.style.display = "none";
      var curLib = state.modalMode === "rename-lib"
        ? state.curveLibs.find(function (l) { return l.id === state.modalTargetLibId; })
        : null;
      titleEl.textContent = state.modalMode === "rename-lib" ? "RENAME LIBRARY" : "NEW LIBRARY";
      confirmEl.textContent = state.modalMode === "rename-lib" ? "Save Name" : "Create Library";
      curveNameInput.placeholder = "e.g. Anime Twix, Camera Moves...";
      curveNameInput.value = curLib ? curLib.name : ("Library " + (state.curveLibs.length + 1));
    } else if (state.modalMode === "rename-curve") {
      var rLib = state.curveLibs.find(function (l) { return l.id === state.modalTargetLibId; });
      var rCurve = rLib && (rLib.curves || []).find(function (c) { return c.id === state.modalEditCurveId; });
      var rVals = rCurve ? rCurve.v : bezier.curve;
      if (modalPreviewRow) modalPreviewRow.style.display = "flex";
      if (curveLibRow) curveLibRow.style.display = "none";
      titleEl.textContent = "RENAME CURVE";
      confirmEl.textContent = "Save Name";
      curveNameInput.placeholder = "e.g. Smooth 1, Whip In...";
      document.getElementById("modal-curve-svg").innerHTML = BezierEditor.renderMiniSVG(rVals);
      document.getElementById("modal-curve-vals").textContent = rVals.map(function (n) { return n.toFixed(2); }).join(", ");
      curveNameInput.value = rCurve ? rCurve.name : "Custom Curve";
    } else {
      if (modalPreviewRow) modalPreviewRow.style.display = "flex";
      if (curveLibRow && curveLibSelect) {
        curveLibRow.style.display = "flex";
        curveLibSelect.innerHTML = "";
        if (!state.curveLibs.length) {
          var defOpt = document.createElement("option");
          defOpt.value = "__default__";
          defOpt.textContent = "My Curves";
          curveLibSelect.appendChild(defOpt);
        } else {
          state.curveLibs.forEach(function (lib) {
            var opt = document.createElement("option");
            opt.value = lib.id;
            opt.textContent = lib.name;
            curveLibSelect.appendChild(opt);
          });
          var preferLib = (state.openedLibId && state.openedLibId !== "lib_common")
            ? state.openedLibId
            : (state.activeLibId && state.curveLibs.some(function (l) { return l.id === state.activeLibId; }))
              ? state.activeLibId
              : (state.lastLibId && state.curveLibs.some(function (l) { return l.id === state.lastLibId; }))
                ? state.lastLibId
                : state.curveLibs[state.curveLibs.length - 1].id;
          curveLibSelect.value = preferLib;
        }
      }
      var vals = bezier.curve;
      titleEl.textContent = "SAVE CURVE";
      confirmEl.textContent = "Save Preset";
      curveNameInput.placeholder = "e.g. Smooth 1, Whip In...";
      document.getElementById("modal-curve-svg").innerHTML = BezierEditor.renderMiniSVG(vals);
      document.getElementById("modal-curve-vals").textContent = vals.map(function (n) { return n.toFixed(2); }).join(", ");
      curveNameInput.value = "Smooth " + (state.customCurves.length + 1);
    }

    curveModal.classList.add("open");
    setTimeout(function () { curveNameInput.focus(); curveNameInput.select(); }, 30);
  }

  function closeCurveModal() { curveModal.classList.remove("open"); }

  function confirmCurveModal() {
    var name = curveNameInput.value.trim();
    if (!name) { setStatus("Enter a name first.", "warn"); return; }

    if (state.modalMode === "new-lib") {
      var dup = state.curveLibs.some(function (l) { return l.name.toLowerCase() === name.toLowerCase(); });
      if (dup) { setStatus('Library "' + name + '" already exists.', "warn"); return; }
      var newLib = {
        id: "lib_" + Date.now() + "_" + state.curveLibs.length,
        name: name,
        collapsed: false,
        curves: []
      };
      state.curveLibs.push(newLib);
      ensureLibInOrder(newLib.id);
      focusAccordionLibrary(newLib.id);
      state.favFilter = false;
      state.openedLibId = null;
      setStatus('Created & selected "' + name + '"', "ok");
    } else if (state.modalMode === "rename-lib") {
      var rLib = state.curveLibs.find(function (l) { return l.id === state.modalTargetLibId; });
      if (rLib) {
        rLib.name = name;
        setStatus('Renamed library to "' + name + '"', "ok");
      }
    } else if (state.modalMode === "rename-curve") {
      var cLib = state.curveLibs.find(function (l) { return l.id === state.modalTargetLibId; });
      var rCurve = cLib && (cLib.curves || []).find(function (c) { return c.id === state.modalEditCurveId; });
      if (rCurve) {
        rCurve.name = name;
        setStatus('Renamed to "' + name + '"', "ok");
      }
    } else {
      var selId = curveLibSelect ? curveLibSelect.value : "__default__";
      var destLib = (selId && selId !== "__default__")
        ? state.curveLibs.find(function (l) { return l.id === selId; })
        : null;
      if (!destLib) destLib = findOrCreateLibraryByName("My Curves");
      destLib.curves.push({
        id: "custom_" + Date.now() + "_" + destLib.curves.length,
        name: name,
        v: bezier.curve.slice()
      });
      focusAccordionLibrary(destLib.id);
      if (state.openedLibId === "lib_common") state.openedLibId = null;
      state.favFilter = false;
      setStatus('Saved "' + name + '" to ' + destLib.name, "ok");
    }

    saveCurves();
    closeCurveModal();
    updateFavFilterBtn();
    renderPresets();
  }

  document.getElementById("btn-save-curve").addEventListener("click", function () { openCurveModal("save-curve"); });
  if (addCurveLibBtn) {
    addCurveLibBtn.addEventListener("click", function () { openCurveModal("new-lib"); });
  }
  document.getElementById("btn-modal-close").addEventListener("click", closeCurveModal);
  document.getElementById("btn-modal-cancel").addEventListener("click", closeCurveModal);
  document.getElementById("btn-modal-confirm").addEventListener("click", confirmCurveModal);
  curveNameInput.addEventListener("keydown", function (e) { if (e.key === "Enter") confirmCurveModal(); });

  var favFilterBtn = document.getElementById("btn-fav-filter");
  function updateFavFilterBtn() {
    if (!favFilterBtn) return;
    var on = Boolean(state.favFilter);
    favFilterBtn.classList.toggle("is-active", on);
    favFilterBtn.setAttribute("aria-pressed", String(on));
    favFilterBtn.title = on ? "Showing Favorites Only (Click to Show All)" : "Show Favorite Curves Only";
  }

  if (favFilterBtn) {
    favFilterBtn.addEventListener("click", function () {
      state.favFilter = !state.favFilter;
      updateFavFilterBtn();
      renderPresets();
      setStatus(state.favFilter ? "Showing favorite curves only" : "Showing all curves", "ok");
    });
  }

  function isPresetFavorited(preset) {
    return preset && preset.id && state.curveFavs.indexOf(preset.id) !== -1;
  }

  function togglePresetFavorite(preset) {
    if (!preset || !preset.id) return;
    var i = state.curveFavs.indexOf(preset.id);
    if (i === -1) state.curveFavs.push(preset.id);
    else state.curveFavs.splice(i, 1);
    saveCurveFavs();
    renderPresets();
  }

  var _suppressCurveDragClickUntil = 0;

  function closeCurveContextMenu() {
    var menu = document.getElementById("lib-ctx-menu");
    if (!menu || !menu.classList.contains("open")) return;
    menu.classList.remove("open");
    menu.setAttribute("aria-hidden", "true");
  }

  function openCurveContextMenu(clientX, clientY, entries) {
    var menu = document.getElementById("lib-ctx-menu");
    if (!menu) return;
    menu.innerHTML = "";
    entries.forEach(function (ent) {
      if (ent.sep) {
        var sep = document.createElement("div");
        sep.className = "lib-ctx-sep";
        menu.appendChild(sep);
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
        closeCurveContextMenu();
        if (ent.onClick) ent.onClick();
      });
      menu.appendChild(btn);
    });

    menu.style.left = "0px";
    menu.style.top = "0px";
    menu.classList.add("open");
    menu.setAttribute("aria-hidden", "false");
    var mw = menu.offsetWidth || 174;
    var mh = menu.offsetHeight || 120;
    var left = Math.max(8, Math.min(window.innerWidth - mw - 8, clientX));
    var top = Math.max(8, Math.min(window.innerHeight - mh - 8, clientY));
    menu.style.left = Math.round(left) + "px";
    menu.style.top = Math.round(top) + "px";
  }

  // Disable browser default right-click menu panel-wide (allow normal cut/copy/paste in text fields)
  window.addEventListener("contextmenu", function (e) {
    if (e.target && e.target.closest("input, textarea")) return;
    e.preventDefault();
    if (!e.target || !e.target.closest(".preset-card, .ce-lib-head, .ce-lib-opened-bar, .lib-stage, .lib-grid, .lib-tree-wrap")) {
      closeCurveContextMenu();
    }
  });
  window.addEventListener("pointerdown", function (e) {
    var menu = document.getElementById("lib-ctx-menu");
    if (menu && menu.classList.contains("open") && !menu.contains(e.target)) {
      closeCurveContextMenu();
    }
  });
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeCurveContextMenu();
  });
  window.addEventListener("blur", closeCurveContextMenu);

  function deleteUserPreset(p, ownerLib) {
    if (!p || !ownerLib || ownerLib.builtin) return;
    var idx = (ownerLib.curves || []).indexOf(p);
    if (idx === -1) return;
    var rm = ownerLib.curves.splice(idx, 1)[0];
    if (rm && rm.id) {
      var fi = state.curveFavs.indexOf(rm.id);
      if (fi !== -1) { state.curveFavs.splice(fi, 1); saveCurveFavs(); }
    }
    saveCurves();
    renderPresets();
    setStatus('Deleted "' + p.name + '"', "ok");
  }

  function openPresetContextMenu(e, p, ownerLib) {
    e.preventDefault();
    e.stopPropagation();
    var isCustom = Boolean(ownerLib && !ownerLib.builtin);
    var valsStr = (p.v || [0.33, 0, 0.67, 1]).map(function (n) { return Number(n).toFixed(2); }).join(", ");
    openCurveContextMenu(e.clientX, e.clientY, [
      {
        label: "Apply",
        onClick: function () {
          bezier.setCurve(p.v, false, true);
          bezier.fitZoom();
          pushCurveHistory(bezier.curve);
          applyCurrentCurve();
        }
      },
      {
        label: "Rename",
        disabled: !isCustom,
        key: isCustom ? "" : "Built-in",
        onClick: function () { openCurveModal("rename-curve", ownerLib.id, p.id); }
      },
      {
        label: "Copy Values",
        onClick: function () {
          copyTextToClipboard(
            valsStr,
            function () { setStatus("Copied values: " + valsStr, "ok"); },
            function () { setStatus("Could not copy values.", "warn"); }
          );
        }
      },
      { sep: true },
      {
        label: "Delete",
        danger: true,
        disabled: !isCustom,
        key: isCustom ? "" : "Built-in",
        onClick: function () { deleteUserPreset(p, ownerLib); }
      }
    ]);
  }

  function openLibraryContextMenu(e, lib) {
    e.preventDefault();
    e.stopPropagation();
    if (!lib) return;
    var isBuiltin = Boolean(lib.builtin);
    openCurveContextMenu(e.clientX, e.clientY, [
      {
        label: "Rename",
        disabled: isBuiltin,
        key: isBuiltin ? "Built-in" : "",
        onClick: function () { openCurveModal("rename-lib", lib.id); }
      },
      {
        label: "Export",
        onClick: function () { exportCurveLibrary([lib]); }
      },
      { sep: true },
      {
        label: "Delete",
        danger: true,
        disabled: isBuiltin,
        key: isBuiltin ? "Built-in" : "",
        onClick: function () { deleteUserLibrary(lib); }
      }
    ]);
  }

  function createPresetCardElement(p, ownerLib) {
    var fav = isPresetFavorited(p);
    var isCustom = Boolean(ownerLib && !ownerLib.builtin);
    var card = document.createElement("div");
    card.className = "preset-card" + (curvesMatch(p.v, bezier.curve) ? " active" : "");
    card.setAttribute("data-v", p.v.join(","));
    card.setAttribute("data-libid", ownerLib.id);
    card.setAttribute("data-presetid", p.id || "");

    card.innerHTML =
      BezierEditor.renderMiniSVG(p.v) +
      '<span class="preset-name">' + escHtml(p.name) + "</span>" +
      '<button type="button" class="preset-fav' + (fav ? " is-fav" : "") + '" title="' + (fav ? "Remove from Favorites" : "Add to Favorites") + '">' + (fav ? "♥" : "♡") + "</button>";

    card.querySelector(".preset-fav").addEventListener("click", function (e) {
      e.stopPropagation();
      togglePresetFavorite(p);
    });

    card.addEventListener("contextmenu", function (e) {
      openPresetContextMenu(e, p, ownerLib);
    });

    card.addEventListener("pointerdown", function (e) {
      if (e.button !== 0) return;
      if (e.target.closest(".preset-fav")) return;
      beginCurveDrag({
        kind: "preset",
        srcLibId: ownerLib.id,
        srcPresetId: p.id,
        label: p.name,
        svgHtml: BezierEditor.renderMiniSVG(p.v),
        srcEl: card
      }, e);
    });

    card.addEventListener("click", function (e) {
      if (Date.now() < _suppressCurveDragClickUntil) return;
      if (e.target.classList.contains("preset-fav")) return;
      bezier.setCurve(p.v, false, true);
      bezier.fitZoom();
      pushCurveHistory(bezier.curve);
    });

    card.addEventListener("dblclick", function (e) {
      if (e.target.classList.contains("preset-fav")) return;
      bezier.setCurve(p.v, false, true);
      applyCurrentCurve();
    });

    return card;
  }

  function getOrderedCommonPresets() {
    var base = BezierEditor.COMMON_PRESETS || [];
    var order = Array.isArray(state.curveOpts.commonOrder) ? state.curveOpts.commonOrder : [];
    if (!order.length) return base.slice();
    var byId = {};
    base.forEach(function (p) { byId[p.id] = p; });
    var out = [];
    var seen = {};
    order.forEach(function (id) {
      if (byId[id] && !seen[id]) {
        out.push(byId[id]);
        seen[id] = true;
      }
    });
    base.forEach(function (p) {
      if (!seen[p.id]) out.push(p);
    });
    return out;
  }

  function ensureLibInOrder(libId) {
    if (!libId) return;
    if (!Array.isArray(state.curveOpts.libOrder)) state.curveOpts.libOrder = [];
    if (!state.curveOpts.libOrder.length) {
      state.curveOpts.libOrder = ["lib_common"].concat(state.curveLibs.map(function (l) { return l.id; }));
    }
    if (state.curveOpts.libOrder.indexOf(libId) === -1) {
      state.curveOpts.libOrder.push(libId);
    }
    saveCurveOpts();
  }

  function removeLibFromOrder(libId) {
    if (!Array.isArray(state.curveOpts.libOrder)) return;
    state.curveOpts.libOrder = state.curveOpts.libOrder.filter(function (id) { return id !== libId; });
    saveCurveOpts();
  }

  function getAllLibraryDescriptors() {
    var byId = {
      lib_common: {
        id: "lib_common",
        name: "Common",
        builtin: true,
        collapsed: Boolean(state.curveOpts.commonCollapsed),
        curves: getOrderedCommonPresets()
      }
    };
    state.curveLibs.forEach(function (lib) {
      byId[lib.id] = {
        id: lib.id,
        name: lib.name,
        builtin: false,
        collapsed: Boolean(lib.collapsed),
        curves: lib.curves || [],
        ref: lib
      };
    });

    var order = Array.isArray(state.curveOpts.libOrder) ? state.curveOpts.libOrder : [];
    var list = [];
    var seen = {};
    order.forEach(function (id) {
      if (byId[id] && !seen[id]) {
        list.push(byId[id]);
        seen[id] = true;
      }
    });
    if (!seen["lib_common"]) {
      list.unshift(byId["lib_common"]);
      seen["lib_common"] = true;
    }
    state.curveLibs.forEach(function (lib) {
      if (!seen[lib.id]) {
        list.push(byId[lib.id]);
        seen[lib.id] = true;
      }
    });
    return list;
  }

  function commitPresetDragDrop(drag, dropTarget) {
    if (!dropTarget || dropTarget.blocked) {
      if (drag.srcLibId === "lib_common") {
        setStatus("Common presets can only be reordered inside Common.", "warn");
      } else {
        setStatus("Custom presets cannot be moved into Common.", "warn");
      }
      return;
    }
    var destLibId = dropTarget.destLibId;
    var targetPresetId = dropTarget.targetPresetId || "";
    var pos = dropTarget.pos || "after";
    if (!destLibId) return;

    if (drag.srcLibId === "lib_common") {
      if (destLibId !== "lib_common" || !targetPresetId || targetPresetId === drag.srcPresetId) return;
      var order = getOrderedCommonPresets().map(function (p) { return p.id; });
      var sIdx = order.indexOf(drag.srcPresetId);
      if (sIdx === -1) return;
      order.splice(sIdx, 1);
      var tIdx = order.indexOf(targetPresetId);
      var ins = tIdx !== -1 ? (pos === "before" ? tIdx : tIdx + 1) : order.length;
      order.splice(ins, 0, drag.srcPresetId);
      state.curveOpts.commonOrder = order;
      saveCurveOpts();
      renderPresets();
      return;
    }

    if (destLibId === "lib_common") return;
    var srcLib = state.curveLibs.find(function (l) { return l.id === drag.srcLibId; });
    var destLib = state.curveLibs.find(function (l) { return l.id === destLibId; });
    if (!srcLib || !destLib) return;
    var curIdx = (srcLib.curves || []).findIndex(function (c) { return c.id === drag.srcPresetId; });
    if (curIdx === -1) return;
    if (srcLib === destLib && targetPresetId === drag.srcPresetId) return;
    if (srcLib === destLib && !targetPresetId && dropTarget.onHead) return;

    var moved = srcLib.curves.splice(curIdx, 1)[0];
    if (targetPresetId) {
      var dstIdx = (destLib.curves || []).findIndex(function (c) { return c.id === targetPresetId; });
      var insertAt = dstIdx !== -1 ? (pos === "before" ? dstIdx : dstIdx + 1) : destLib.curves.length;
      destLib.curves.splice(insertAt, 0, moved);
    } else {
      destLib.curves.push(moved);
    }
    saveCurves();
    renderPresets();
    if (srcLib !== destLib) {
      setStatus('Moved "' + moved.name + '" to ' + destLib.name, "ok");
    }
  }

  function commitLibraryDragDrop(drag, dropTarget) {
    if (!dropTarget || !dropTarget.targetLibId || dropTarget.targetLibId === drag.srcLibId) return;
    var order = getAllLibraryDescriptors().map(function (l) { return l.id; });
    var sIdx = order.indexOf(drag.srcLibId);
    if (sIdx === -1) return;
    order.splice(sIdx, 1);
    var tIdx = order.indexOf(dropTarget.targetLibId);
    if (tIdx === -1) return;
    order.splice(dropTarget.pos === "before" ? tIdx : tIdx + 1, 0, drag.srcLibId);

    state.curveOpts.libOrder = order;
    saveCurveOpts();

    // Sync underlying custom library array order to match unified order
    var libMap = {};
    state.curveLibs.forEach(function (l) { libMap[l.id] = l; });
    var reorderedCustom = [];
    order.forEach(function (id) {
      if (id !== "lib_common" && libMap[id]) reorderedCustom.push(libMap[id]);
    });
    state.curveLibs = reorderedCustom;
    saveCurves();
    renderPresets();
  }

  var _activeCurveDrag = null;

  function clearCurveDragClasses(includeSource) {
    var sel = ".is-drop-before, .is-drop-after, .is-drop-lib, .is-drop-blocked, .is-lib-drop-before, .is-lib-drop-after" +
      (includeSource ? ", .is-drag-src" : "");
    document.querySelectorAll(sel).forEach(function (el) {
      el.classList.remove("is-drop-before", "is-drop-after", "is-drop-lib", "is-drop-blocked", "is-lib-drop-before", "is-lib-drop-after");
      if (includeSource) el.classList.remove("is-drag-src");
    });
  }

  function findNearestCardInGrid(cardsGrid, clientX, clientY) {
    var allCards = Array.prototype.slice.call(cardsGrid.querySelectorAll(".preset-card"));
    if (!allCards.length) return null;
    var bestRowCard = null;
    var bestRowDist = Infinity;
    var bestAnyCard = null;
    var bestAnyDist = Infinity;

    allCards.forEach(function (c) {
      var r = c.getBoundingClientRect();
      var cx = r.left + r.width * 0.5;
      var cy = r.top + r.height * 0.5;
      var dy = Math.abs(clientY - cy);
      var dx = Math.abs(clientX - cx);
      if (dy <= r.height * 0.65 && dx < bestRowDist) {
        bestRowDist = dx;
        bestRowCard = c;
      }
      var d2 = dx * dx + dy * dy;
      if (d2 < bestAnyDist) {
        bestAnyDist = d2;
        bestAnyCard = c;
      }
    });

    var chosen = bestRowCard || bestAnyCard;
    if (!chosen) return null;
    var cr = chosen.getBoundingClientRect();
    var pos = (clientX < cr.left + cr.width * 0.5) ? "before" : "after";
    return { card: chosen, pos: pos };
  }

  function resolveCurveDragTarget(drag, clientX, clientY) {
    var grid = document.getElementById("preset-grid");
    var gr = grid ? grid.getBoundingClientRect() : null;

    if (drag.kind === "library") {
      if (!grid || !gr) return null;
      if (clientX < gr.left - 36 || clientX > gr.right + 36 || clientY < gr.top - 32) return null;
      var sections = Array.prototype.slice.call(grid.querySelectorAll(".ce-lib-section"));
      if (!sections.length) return null;

      var pickedSec = null;
      var pickedPos = "after";

      // Check direct hit on a section or nearest vertical section (covers gaps and empty bottom area)
      var bestDist = Infinity;
      sections.forEach(function (sec) {
        var r = sec.getBoundingClientRect();
        var dist = (clientY < r.top) ? (r.top - clientY) : (clientY > r.bottom ? (clientY - r.bottom) : 0);
        if (dist < bestDist) {
          bestDist = dist;
          pickedSec = sec;
          pickedPos = clientY < (r.top + r.height * 0.5) ? "before" : "after";
        }
      });

      if (!pickedSec) return null;
      var srcIdx = sections.indexOf(drag.srcEl);
      var dstIdx = sections.indexOf(pickedSec);
      var tLibId = pickedSec.getAttribute("data-libid");
      if (!tLibId || tLibId === drag.srcLibId) return null;
      // Dropping immediately above next sibling or immediately below prev sibling is a no-op
      if (srcIdx !== -1 && ((dstIdx === srcIdx + 1 && pickedPos === "before") || (dstIdx === srcIdx - 1 && pickedPos === "after"))) {
        return null;
      }
      pickedSec.classList.add(pickedPos === "before" ? "is-lib-drop-before" : "is-lib-drop-after");
      return { targetLibId: tLibId, pos: pickedPos };
    }

    // Preset drag target resolution
    var el = document.elementFromPoint(clientX, clientY);
    if (!el) return null;

    var card = el.closest(".preset-card");
    if (card) {
      var cLibId = card.getAttribute("data-libid");
      var cPresetId = card.getAttribute("data-presetid") || "";
      if (drag.srcLibId === "lib_common" && cLibId !== "lib_common") {
        card.classList.add("is-drop-blocked");
        return { blocked: true };
      }
      if (drag.srcLibId !== "lib_common" && cLibId === "lib_common") {
        card.classList.add("is-drop-blocked");
        return { blocked: true };
      }
      if (cPresetId === drag.srcPresetId && cLibId === drag.srcLibId) return null;
      var cr = card.getBoundingClientRect();
      var cPos = clientX < (cr.left + cr.width * 0.5) ? "before" : "after";
      card.classList.add(cPos === "before" ? "is-drop-before" : "is-drop-after");
      return { destLibId: cLibId, targetPresetId: cPresetId, pos: cPos };
    }

    // Check gaps or trailing empty slots inside an expanded preset cards grid (for BOTH Common and Custom)
    var cardsGrid = el.closest(".ce-lib-cards-grid");
    if (cardsGrid) {
      var gLibId = cardsGrid.getAttribute("data-libid");
      if (!gLibId) return null;
      if (drag.srcLibId === "lib_common" && gLibId !== "lib_common") {
        var gSecBlk = cardsGrid.closest(".ce-lib-section");
        var gHeadBlk = gSecBlk ? gSecBlk.querySelector(".ce-lib-head") : null;
        if (gHeadBlk) gHeadBlk.classList.add("is-drop-blocked");
        return { blocked: true };
      }
      if (drag.srcLibId !== "lib_common" && gLibId === "lib_common") {
        var cSecBlk = cardsGrid.closest(".ce-lib-section");
        var cHeadBlk = cSecBlk ? cSecBlk.querySelector(".ce-lib-head") : null;
        if (cHeadBlk) cHeadBlk.classList.add("is-drop-blocked");
        return { blocked: true };
      }
      var near = findNearestCardInGrid(cardsGrid, clientX, clientY);
      if (near && near.card) {
        var nPresetId = near.card.getAttribute("data-presetid") || "";
        if (nPresetId && !(nPresetId === drag.srcPresetId && gLibId === drag.srcLibId)) {
          near.card.classList.add(near.pos === "before" ? "is-drop-before" : "is-drop-after");
          return { destLibId: gLibId, targetPresetId: nPresetId, pos: near.pos };
        }
      }
      if (gLibId !== drag.srcLibId && drag.srcLibId !== "lib_common") {
        var gSec = cardsGrid.closest(".ce-lib-section");
        var gHead = gSec ? gSec.querySelector(".ce-lib-head") : null;
        if (gHead) gHead.classList.add("is-drop-lib");
        return { destLibId: gLibId, targetPresetId: "", pos: "after", onHead: false };
      }
      return null;
    }

    // Check library header or empty library area for cross-library moves
    var hostSec = el.closest(".ce-lib-section");
    if (hostSec) {
      var hLibId = hostSec.getAttribute("data-libid");
      if (!hLibId) return null;
      if (drag.srcLibId === "lib_common") {
        if (hLibId !== "lib_common") {
          var hHeadBlk = hostSec.querySelector(".ce-lib-head");
          if (hHeadBlk) hHeadBlk.classList.add("is-drop-blocked");
          return { blocked: true };
        }
        return null;
      }
      if (hLibId === "lib_common") {
        var cHeadBlk2 = hostSec.querySelector(".ce-lib-head");
        if (cHeadBlk2) cHeadBlk2.classList.add("is-drop-blocked");
        return { blocked: true };
      }
      var overHead = Boolean(el.closest(".ce-lib-head"));
      var overEmpty = el.closest(".ce-lib-empty-mini");
      var overHeadEl = hostSec.querySelector(".ce-lib-head");
      if (hLibId !== drag.srcLibId && overHeadEl) overHeadEl.classList.add("is-drop-lib");
      if (overEmpty) overEmpty.classList.add("is-drop-lib");
      return { destLibId: hLibId, targetPresetId: "", pos: "after", onHead: overHead };
    }

    return null;
  }

  function beginCurveDrag(desc, downEvent) {
    if (_activeCurveDrag) return;
    _activeCurveDrag = {
      kind: desc.kind,
      srcLibId: desc.srcLibId,
      srcPresetId: desc.srcPresetId || "",
      label: desc.label || "Item",
      svgHtml: desc.svgHtml || "",
      srcEl: desc.srcEl || null,
      onActivate: desc.onActivate || null,
      startX: downEvent.clientX,
      startY: downEvent.clientY,
      active: false,
      ghost: null,
      lastTarget: null
    };
  }

  window.addEventListener("pointermove", function (e) {
    var drag = _activeCurveDrag;
    if (!drag) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) return;
      drag.active = true;
      if (typeof drag.onActivate === "function") drag.onActivate();
      document.body.classList.add("ce-dragging");
      if (drag.srcEl) drag.srcEl.classList.add("is-drag-src");

      var ghost = document.createElement("div");
      ghost.className = "ce-drag-ghost";
      ghost.innerHTML = (drag.svgHtml || "") + "<span>" + escHtml(drag.label) + "</span>";
      document.body.appendChild(ghost);
      drag.ghost = ghost;
    }

    if (drag.ghost) {
      drag.ghost.style.left = e.clientX + "px";
      drag.ghost.style.top = (e.clientY - 12) + "px";
    }

    // Gentle auto-scroll when dragging near top/bottom edge of preset grid
    var grid = document.getElementById("preset-grid");
    if (grid) {
      var gr = grid.getBoundingClientRect();
      if (e.clientX >= gr.left - 24 && e.clientX <= gr.right + 24) {
        if (e.clientY < gr.top + 28) grid.scrollTop -= 10;
        else if (e.clientY > gr.bottom - 28) grid.scrollTop += 10;
      }
    }

    clearCurveDragClasses(false);
    var resolved = resolveCurveDragTarget(drag, e.clientX, e.clientY);
    drag.lastTarget = resolved;
    if (drag.ghost) {
      drag.ghost.classList.toggle("is-blocked", Boolean(resolved && resolved.blocked));
    }
  });

  function finishCurveDrag(commit) {
    var drag = _activeCurveDrag;
    if (!drag) return;
    _activeCurveDrag = null;

    if (drag.active) {
      _suppressCurveDragClickUntil = Date.now() + 260;
      document.body.classList.remove("ce-dragging");
      clearCurveDragClasses(true);
      if (drag.ghost && drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
      if (commit && drag.lastTarget) {
        if (drag.kind === "library") commitLibraryDragDrop(drag, drag.lastTarget);
        else commitPresetDragDrop(drag, drag.lastTarget);
      }
    }
  }

  window.addEventListener("pointerup", function () { finishCurveDrag(true); });
  window.addEventListener("pointercancel", function () { finishCurveDrag(false); });

  function isLibDescCollapsed(libDesc) {
    if (libDesc.builtin) return Boolean(state.curveOpts.commonCollapsed);
    return libDesc.ref ? Boolean(libDesc.ref.collapsed) : true;
  }

  function focusAccordionLibrary(libId) {
    state.curveOpts.commonCollapsed = (libId !== "lib_common");
    state.curveLibs.forEach(function (l) {
      l.collapsed = (l.id !== libId);
    });
    if (libId && libId !== "lib_common") {
      state.activeLibId = libId;
      state.lastLibId = libId;
    } else {
      state.activeLibId = "";
    }
    saveCurveOpts();
  }

  function syncAccordionDOM() {
    var grid = document.getElementById("preset-grid");
    if (!grid) return;
    grid.querySelectorAll(".ce-lib-section").forEach(function (sec) {
      var id = sec.getAttribute("data-libid");
      var isCollapsed = (id === "lib_common")
        ? Boolean(state.curveOpts.commonCollapsed)
        : Boolean((state.curveLibs.find(function (l) { return l.id === id; }) || {}).collapsed);
      sec.classList.toggle("is-collapsed", isCollapsed);
      var headEl = sec.querySelector(".ce-lib-head");
      if (headEl) headEl.classList.toggle("is-active", id !== "lib_common" && id === state.activeLibId);
    });
  }

  function toggleLibraryCollapsed(libDesc) {
    var currentlyCollapsed = isLibDescCollapsed(libDesc);
    if (currentlyCollapsed) {
      focusAccordionLibrary(libDesc.id);
      if (!libDesc.builtin) saveCurves();
    } else {
      if (libDesc.builtin) {
        state.curveOpts.commonCollapsed = true;
        saveCurveOpts();
      } else if (libDesc.ref) {
        libDesc.ref.collapsed = true;
        if (state.activeLibId === libDesc.id) state.activeLibId = "";
        saveCurves();
      }
    }
    syncAccordionDOM();
  }

  function deleteUserLibrary(libDesc) {
    if (!libDesc || libDesc.builtin || !libDesc.ref) return;
    var idx = state.curveLibs.indexOf(libDesc.ref);
    if (idx === -1) return;
    var removed = state.curveLibs.splice(idx, 1)[0];
    (removed.curves || []).forEach(function (c) {
      if (c && c.id) {
        var fi = state.curveFavs.indexOf(c.id);
        if (fi !== -1) state.curveFavs.splice(fi, 1);
      }
    });
    if (state.openedLibId === removed.id) state.openedLibId = null;
    if (state.activeLibId === removed.id) state.activeLibId = "";
    if (state.lastLibId === removed.id) {
      state.lastLibId = state.curveLibs.length ? state.curveLibs[Math.max(0, idx - 1)].id : "";
    }
    removeLibFromOrder(removed.id);
    saveCurves();
    saveCurveFavs();
    renderPresets();
    setStatus('Deleted library "' + removed.name + '"', "ok");
  }

  function renderPresets() {
    var grid = document.getElementById("preset-grid");
    if (!grid) return;
    updateFavFilterBtn();
    var prevScroll = grid.scrollTop;
    grid.innerHTML = "";
    grid.classList.add("is-libs-view");

    var libs = getAllLibraryDescriptors();
    var onlyFavs = Boolean(state.favFilter);

    // Folder Opened Mode (via Double-Click on Library Header)
    if (state.openedLibId) {
      var opened = libs.find(function (l) { return l.id === state.openedLibId; });
      if (!opened) {
        state.openedLibId = null;
      } else {
        var openedCurves = onlyFavs ? opened.curves.filter(isPresetFavorited) : opened.curves;
        var bar = document.createElement("div");
        bar.className = "ce-lib-opened-bar";

        var left = document.createElement("div");
        left.className = "ce-lib-head-left";

        var backBtn = document.createElement("button");
        backBtn.type = "button";
        backBtn.className = "ce-lib-back-btn";
        backBtn.title = "Back to all libraries";
        backBtn.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 3.5L6 8l4.5 4.5"/><path d="M6.5 8H13"/></svg>';
        backBtn.addEventListener("click", function () {
          state.openedLibId = null;
          renderPresets();
        });

        var titleSpan = document.createElement("span");
        titleSpan.className = "ce-lib-name";
        titleSpan.textContent = opened.name;

        left.appendChild(backBtn);
        left.appendChild(titleSpan);

        var right = document.createElement("div");
        right.className = "ce-lib-head-right";

        var cntSpan = document.createElement("span");
        cntSpan.className = "ce-lib-count";
        cntSpan.textContent = String(openedCurves.length);
        right.appendChild(cntSpan);

        bar.appendChild(left);
        bar.appendChild(right);
        bar.addEventListener("contextmenu", function (e) {
          openLibraryContextMenu(e, opened);
        });
        grid.appendChild(bar);

        if (!openedCurves.length) {
          var emptyOpen = document.createElement("div");
          emptyOpen.className = "ce-lib-empty-mini";
          emptyOpen.textContent = onlyFavs
            ? "No favorite curves in this library."
            : "Empty library. Click SAVE or Import to add curves.";
          grid.appendChild(emptyOpen);
        } else {
          var cardsGrid = document.createElement("div");
          cardsGrid.className = "ce-lib-cards-grid";
          cardsGrid.setAttribute("data-libid", opened.id);
          openedCurves.forEach(function (p) {
            cardsGrid.appendChild(createPresetCardElement(p, opened));
          });
          grid.appendChild(cardsGrid);
        }
        return;
      }
    }

    // Root Collapsible Libraries View
    var shownLibs = 0;
    libs.forEach(function (lib) {
      var libCurves = onlyFavs ? lib.curves.filter(isPresetFavorited) : lib.curves;
      if (onlyFavs && !libCurves.length) return;
      shownLibs++;

      var section = document.createElement("div");
      section.className = "ce-lib-section" + (lib.collapsed ? " is-collapsed" : "");
      section.setAttribute("data-libid", lib.id);

      var head = document.createElement("div");
      head.className = "ce-lib-head" + (!lib.builtin && lib.id === state.activeLibId ? " is-active" : "");
      head.title = "Click to open & select · Double-click to open folder";

      var left = document.createElement("div");
      left.className = "ce-lib-head-left";

      var arrowBtn = document.createElement("span");
      arrowBtn.className = "ce-lib-arrow-btn";
      arrowBtn.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><polygon points="4,2.5 9.5,6 4,9.5" fill="currentColor"/></svg>';

      var nameEl = document.createElement("span");
      nameEl.className = "ce-lib-name";
      nameEl.textContent = lib.name;

      left.appendChild(arrowBtn);
      left.appendChild(nameEl);

      var right = document.createElement("div");
      right.className = "ce-lib-head-right";

      var countEl = document.createElement("span");
      countEl.className = "ce-lib-count";
      countEl.textContent = String(libCurves.length);
      right.appendChild(countEl);

      head.appendChild(left);
      head.appendChild(right);

      // Instant accordion toggle on arrow click; single-vs-double-click + drag reorder + right-click menu on row
      var clickTimer = null;
      arrowBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
        toggleLibraryCollapsed(lib);
      });
      head.addEventListener("contextmenu", function (e) {
        openLibraryContextMenu(e, lib);
      });
      head.addEventListener("pointerdown", function (e) {
        if (e.button !== 0) return;
        if (e.target.closest(".ce-lib-arrow-btn")) return;
        beginCurveDrag({
          kind: "library",
          srcLibId: lib.id,
          label: lib.name,
          srcEl: section,
          onActivate: function () {
            if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
          }
        }, e);
      });
      head.addEventListener("click", function (e) {
        if (Date.now() < _suppressCurveDragClickUntil) return;
        if (clickTimer) clearTimeout(clickTimer);
        clickTimer = setTimeout(function () {
          clickTimer = null;
          toggleLibraryCollapsed(lib);
        }, 185);
      });
      head.addEventListener("dblclick", function (e) {
        if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
        focusAccordionLibrary(lib.id);
        if (!lib.builtin) saveCurves();
        state.openedLibId = lib.id;
        renderPresets();
      });

      section.appendChild(head);

      if (!libCurves.length) {
        var emptyMini = document.createElement("div");
        emptyMini.className = "ce-lib-empty-mini";
        emptyMini.setAttribute("data-libid", lib.id);
        emptyMini.textContent = "Empty library — click SAVE or Import.";
        section.appendChild(emptyMini);
      } else {
        var cards = document.createElement("div");
        cards.className = "ce-lib-cards-grid";
        cards.setAttribute("data-libid", lib.id);
        libCurves.forEach(function (p) {
          cards.appendChild(createPresetCardElement(p, lib));
        });
        section.appendChild(cards);
      }

      grid.appendChild(section);
    });

    if (onlyFavs && !shownLibs) {
      var noFavs = document.createElement("div");
      noFavs.className = "ce-lib-empty-mini";
      noFavs.textContent = "No favorite curves yet — hover any curve and click ♥.";
      grid.appendChild(noFavs);
    }

    grid.scrollTop = prevScroll;
  }

  // ==================== 03 AI INTERPOLATION (RIFE PRO) ====================
  var interp = new AetherInterp({ runJSX: runJSX, setStatus: setStatus });
  var interpRunBtn = document.getElementById("btn-interp-run");
  var interpRunLbl = document.getElementById("interp-run-lbl");
  var interpStatusTxt = document.getElementById("interp-status-txt");
  var interpPctTxt = document.getElementById("interp-pct-txt");
  var interpProgFill = document.getElementById("interp-prog-fill");

  function setInterpProgress(pct, txt) {
    interpStatusTxt.textContent = txt;
    interpPctTxt.textContent = Math.round(pct) + "%";
    interpProgFill.style.width = Math.round(pct) + "%";
  }

  function setInterpRunning(active) {
    setPerfAiBusy("interp", active);
    interpRunBtn.classList.toggle("is-stop", active);
    interpRunLbl.textContent = active ? "STOP INTERPOLATION" : "INTERPOLATE CLIP";
  }

  function bindSeg(selector, onPick) {
    document.querySelectorAll(selector).forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (interp.running) return;
        document.querySelectorAll(selector).forEach(function (b) { b.classList.toggle("active", b === btn); });
        onPick(btn);
      });
    });
  }

  bindSeg("[data-imult]", function (b) {
    var mVal = parseInt(b.getAttribute("data-imult"), 10) || 4;
    interp.mult = mVal;
    writeStore("aether_rife_mult_v1", String(mVal));
  });
  var savedMult = parseInt(readStore("aether_rife_mult_v1"), 10);
  if ([2, 4, 8, 16].indexOf(savedMult) !== -1) {
    interp.mult = savedMult;
    document.querySelectorAll("[data-imult]").forEach(function (b) {
      b.classList.toggle("active", parseInt(b.getAttribute("data-imult"), 10) === savedMult);
    });
  }
  var slowmoBtn = document.getElementById("btn-interp-slowmo");
  if (slowmoBtn) {
    var savedSlowmo = readStore("aether_rife_slowmo_v1") === "1";
    interp.slowmo = savedSlowmo;
    slowmoBtn.classList.toggle("active", savedSlowmo);
    slowmoBtn.setAttribute("aria-pressed", savedSlowmo ? "true" : "false");
    slowmoBtn.addEventListener("click", function () {
      interp.slowmo = !interp.slowmo;
      slowmoBtn.classList.toggle("active", interp.slowmo);
      slowmoBtn.setAttribute("aria-pressed", interp.slowmo ? "true" : "false");
      writeStore("aether_rife_slowmo_v1", interp.slowmo ? "1" : "0");
    });
  }

  // Video AI: Depth Map & Normal Map UI State (controls ready for processing backend)
  var depthUiState = { model: "vda_base", format: "16bit", resDiv: 1, invert: false, autoComp: true, smooth: true };
  var normalUiState = { model: "normalcrafter_768", strength: "medium", resDiv: 1, flipY: false, autoComp: true };

  function bindStaticSeg(selector, onPick) {
    var els = document.querySelectorAll(selector);
    els.forEach(function (btn) {
      btn.addEventListener("click", function () {
        els.forEach(function (b) { b.classList.toggle("active", b === btn); });
        if (onPick) onPick(btn);
      });
    });
  }

  function bindChipToggle(id, initial, onChange) {
    var btn = document.getElementById(id);
    if (!btn) return;
    btn.classList.toggle("is-on", Boolean(initial));
    btn.addEventListener("click", function () {
      var next = !btn.classList.contains("is-on");
      btn.classList.toggle("is-on", next);
      if (onChange) onChange(next);
    });
  }

  var DEPTH_MODEL_GROUPS = [
    {
      tier: "small",
      badge: "SMALL",
      label: "Small · Fast / Low VRAM",
      items: [
        { id: "da_v2_small", engine: "onnx", name: "Depth Anything V2 Small", desc: "Fastest · Sharp 1080p · Works great on 4 GB VRAM" },
        { id: "da3_small_onnx", engine: "onnx", name: "Depth Anything 3 Small", desc: "Steady 3D depth · Fast ONNX · 4 GB VRAM safe" },
        { id: "metric3d_small", engine: "onnx", name: "Metric3D ViT-Small", desc: "True 3D distance · Fast · 4 GB VRAM safe" },
        { id: "vda_small_onnx", engine: "onnx", name: "Video Depth Anything Small", desc: "Smooth video depth · Low flicker · 4 GB VRAM safe" },
        { id: "ovda_small", engine: "torch", name: "Online Video Depth Anything (oVDA)", desc: "Streaming anime video depth · Low flicker" },
        { id: "vda_small", engine: "torch", name: "Video Depth Anything Small", desc: "Smooth video depth · Original PyTorch build" },
        { id: "da3_small", engine: "torch", name: "Depth Anything 3 Small", desc: "Steady 3D depth · Original PyTorch build" }
      ]
    },
    {
      tier: "med",
      badge: "MED",
      label: "Medium · Balanced / Daily Driver",
      items: [
        { id: "da_v2_base", engine: "onnx", name: "Depth Anything V2 Base", desc: "Best everyday balance · Sharp 1080p edges & hair" },
        { id: "da3_base_onnx", engine: "onnx", name: "Depth Anything 3 Base", desc: "Sharp 3D depth & silhouettes · Fast ONNX" },
        { id: "moge2_base_onnx", engine: "onnx", name: "MoGe-2 Base", desc: "Sharpest lineart & hair · Fast ONNX" },
        { id: "vda_base", engine: "torch", name: "Video Depth Anything Base", desc: "Smooth video · Great detail · Needs ~6 GB+ VRAM" },
        { id: "da3_base", engine: "torch", name: "Depth Anything 3 Base", desc: "Sharp 3D depth · Original PyTorch build" },
        { id: "moge2_base", engine: "torch", name: "MoGe-2 Base", desc: "Very sharp detail · Original PyTorch build" }
      ]
    },
    {
      tier: "big",
      badge: "BIG",
      label: "Big · Max Sharpness / Heavy",
      items: [
        { id: "da_v2_large", engine: "onnx", name: "Depth Anything V2 Large", desc: "Maximum detail & sharp hair · Fast ONNX" },
        { id: "da3mono_large_onnx", engine: "onnx", name: "Depth Anything 3 Mono-Large", desc: "Max 3D silhouette detail · ONNX" },
        { id: "metric3d_large", engine: "onnx", name: "Metric3D ViT-Large", desc: "High-precision 3D depth · ONNX" },
        { id: "vda_large", engine: "torch", name: "Video Depth Anything Large", desc: "Best PyTorch video smoothness · Heavy VRAM" },
        { id: "depth_pro", engine: "torch", name: "Apple Depth Pro", desc: "Ultra-sharp hair & fine edges · Heavy VRAM" },
        { id: "moge3_large", engine: "torch", name: "MoGe-3 Large", desc: "Maximum fine surface detail · Heavy VRAM" },
        { id: "depthcrafter", engine: "torch", name: "DepthCrafter", desc: "Cinematic smooth video · Highest VRAM" }
      ]
    }
  ];

  var NORMAL_MODEL_GROUPS = [
    {
      tier: "small",
      badge: "SMALL",
      label: "Small · Fast / Low VRAM",
      items: [
        { id: "da_v2_small_nrm", engine: "onnx", name: "Depth-to-Normal (DA-V2 Small)", desc: "Fastest (~1s load) · Crisp 1080p · 4 GB safe" },
        { id: "metric3d_small_nrm", engine: "onnx", name: "Metric3D ViT-Small (Normals)", desc: "True 3D surface angles · Fast · 4 GB safe" },
        { id: "dsine", engine: "torch", name: "DSINE", desc: "Clean per-frame surface angles" },
        { id: "marigold_normals_lcm", engine: "torch", name: "Marigold Normals LCM", desc: "Great 2D anime face & hair volume · ~4 GB VRAM" },
        { id: "stablenormal_turbo", engine: "torch", name: "StableNormal Turbo", desc: "Fast AI surface shading" },
        { id: "normalcrafter_512", engine: "torch", name: "NormalCrafter (512p)", desc: "Smooth video normals · ~6 GB VRAM" }
      ]
    },
    {
      tier: "med",
      badge: "MED",
      label: "Medium · Balanced / Daily Driver",
      items: [
        { id: "da_v2_base_nrm", engine: "onnx", name: "Depth-to-Normal (DA-V2 Base)", desc: "Best everyday balance · Sharp 1080p bevels" },
        { id: "moge2_base_onnx_nrm", engine: "onnx", name: "MoGe-2 Base (Normals)", desc: "Sharpest 3D anime lineart normals · Fast ONNX" },
        { id: "moge2_base", engine: "torch", name: "MoGe-2 Base", desc: "Crisp surface normals · Original PyTorch build" },
        { id: "lotus", engine: "torch", name: "Lotus (Discriminative)", desc: "Fine surface texture · ~6 GB VRAM" },
        { id: "normalcrafter_768", engine: "torch", name: "NormalCrafter (768p Offload)", desc: "Smooth HD video normals · Slow load" }
      ]
    },
    {
      tier: "big",
      badge: "BIG",
      label: "Big · Max Sharpness / Heavy",
      items: [
        { id: "da_v2_large_nrm", engine: "onnx", name: "Depth-to-Normal (DA-V2 Large)", desc: "Sharpest edges & bevels · Fast ONNX" },
        { id: "metric3d_large_nrm", engine: "onnx", name: "Metric3D ViT-Large (Normals)", desc: "High-detail true 3D surface angles · ONNX" },
        { id: "moge3_large", engine: "torch", name: "MoGe-3 Large", desc: "Razor-sharp surfaces · Heavy VRAM" },
        { id: "normalcrafter_1024", engine: "torch", name: "NormalCrafter (1024p)", desc: "Best video smoothness · Heavy VRAM" },
        { id: "stablenormal_full", engine: "torch", name: "StableNormal (Full)", desc: "Maximum AI surface detail · Slowest" }
      ]
    }
  ];

  var openAiDropdowns = [];
  var refreshAiCacheFns = [];
  var _aiBadgesCache = null;
  var _aiBadgesDirty = false;
  function refreshAllAiModelCaches() {
    _aiBadgesCache = {};
    _aiBadgesDirty = false;
    refreshAiCacheFns.forEach(function (fn) { try { fn(); } catch (e) {} });
    if (_aiBadgesDirty) {
      writeMemoryCacheJson("ai_badges.json", _aiBadgesCache);
      _aiBadgesDirty = false;
    }
  }

  function isAiModelCached(task, modelId) {
    if (!window.AetherCore) return false;
    var ck = task + ":" + modelId;
    if (_aiBadgesCache === null) {
      _aiBadgesCache = readMemoryCacheJson("ai_badges.json") || {};
    }
    if (Object.prototype.hasOwnProperty.call(_aiBadgesCache, ck)) {
      return Boolean(_aiBadgesCache[ck]);
    }
    try {
      var found = window.AetherCore.resolveCoreFile(["models", task, modelId, ".ready.json"]);
      if (!found) {
        _aiBadgesCache[ck] = false;
        _aiBadgesDirty = true;
        return false;
      }
      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!req) return true;
      var fs = req("fs"), path = req("path");
      var dir = path.dirname(found);
      var hasWeight = false;
      var scan = function (d) {
        if (hasWeight) return;
        var ents = fs.readdirSync(d, { withFileTypes: true });
        for (var i = 0; i < ents.length; i++) {
          var fp = path.join(d, ents[i].name);
          if (ents[i].isDirectory()) scan(fp);
          else if (ents[i].isFile() && /\.(onnx|safetensors|bin|pth|pt)$/i.test(ents[i].name) && fs.statSync(fp).size > 10000) {
            hasWeight = true;
            return;
          }
        }
      };
      scan(dir);
      _aiBadgesCache[ck] = hasWeight;
      _aiBadgesDirty = true;
      return hasWeight;
    } catch (e) { return false; }
  }

  function getCachedAiModelMb(task, modelId) {
    if (!window.AetherCore) return null;
    try {
      var readyFile = window.AetherCore.resolveCoreFile(["models", task, modelId, ".ready.json"]);
      if (!readyFile) return null;
      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!req) return null;
      var fs = req("fs");
      var path = req("path");
      var dir = path.dirname(readyFile);
      var total = 0;
      var walk = function (d) {
        var entries = fs.readdirSync(d, { withFileTypes: true });
        for (var i = 0; i < entries.length; i++) {
          var p = path.join(d, entries[i].name);
          if (entries[i].isDirectory()) walk(p);
          else if (entries[i].isFile()) total += fs.statSync(p).size;
        }
      };
      walk(dir);
      return total > 0 ? Math.round((total / (1024 * 1024)) * 10) / 10 : 0;
    } catch (e) { return null; }
  }

  function closeAllAiDropdowns() {
    var modal = document.getElementById("ai-model-modal");
    if (modal) modal.classList.remove("open");
  }

  (function initAiModelModalEvents() {
    var modal = document.getElementById("ai-model-modal");
    var closeBtn = document.getElementById("btn-ai-model-close");
    if (closeBtn) closeBtn.addEventListener("click", closeAllAiDropdowns);
    if (modal) {
      modal.addEventListener("click", function (e) {
        if (e.target === modal) closeAllAiDropdowns();
      });
    }
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeAllAiDropdowns();
    });
  })();

  function deleteCachedAiModel(taskName, modelId, onDone, onError) {
    if (!window.AetherCore) {
      if (typeof setStatus === "function") setStatus("Cannot delete model: Aether Core unavailable.", "error");
      if (onError) onError();
      return;
    }
    var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    var cp = req ? req("child_process") : null;
    var pyExe = window.AetherCore.findPythonExe();
    var mmScript = window.AetherCore.findHostScript("model_manager.py");
    if (!cp || !pyExe || !mmScript) {
      if (typeof setStatus === "function") setStatus("Cannot delete model: Python helper not found.", "error");
      if (onError) onError();
      return;
    }
    var spawnOpts = { windowsHide: true, timeout: 10000 };
    if (typeof window.AetherCore.getSpawnEnv === "function") {
      spawnOpts.env = window.AetherCore.getSpawnEnv();
    }
    cp.execFile(pyExe, [mmScript, "delete", taskName, modelId], spawnOpts, function (err, stdout) {
      if (err) {
        if (typeof setStatus === "function") setStatus("Failed to delete model: " + (err.message || modelId), "error");
        if (onError) onError();
        return;
      }
      refreshAllAiModelCaches();
      var cacheEl = document.getElementById("core-cache-val");
      if (cacheEl && stdout) {
        try {
          var st = JSON.parse(String(stdout).trim());
          cacheEl.textContent = (st.mb || 0) + " MB (" + (st.count || 0) + ")";
        } catch (eP) {}
      }
      if (typeof setStatus === "function") setStatus("Deleted cached model: " + modelId, "ok");
      if (onDone) onDone();
    });
  }

  function downloadRotoModel(modelId, onDone, onError) {
    if (!window.AetherCore) {
      if (typeof setStatus === "function") setStatus("Cannot download model: Aether Core unavailable.", "error");
      if (onError) onError();
      return;
    }
    var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    var cp = req ? req("child_process") : null;
    var pyExe = window.AetherCore.findPythonExe();
    var rotoScript = window.AetherCore.findHostScript("roto_ai.py");
    if (!cp || !pyExe || !rotoScript) {
      if (typeof setStatus === "function") setStatus("Cannot download model: Python / roto_ai.py not found.", "error");
      if (onError) onError();
      return;
    }

    if (window.AetherDlModal) window.AetherDlModal.reset();

    var spawnOpts = { windowsHide: true };
    if (typeof window.AetherCore.getSpawnEnv === "function") {
      spawnOpts.env = window.AetherCore.getSpawnEnv();
    }
    var proc = cp.spawn(pyExe, [rotoScript, "--op", "download", "--model", modelId], spawnOpts);
    var buf = "", errLog = "";
    proc.stdout.on("data", function (chunk) {
      buf += chunk.toString("utf8");
      var lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (var i = 0; i < lines.length; i++) {
        var m = /^PROGRESS:(\d+):(.+)$/.exec(lines[i].trim());
        if (m) {
          var pDl = parseInt(m[1], 10);
          if (window.AetherDlModal) window.AetherDlModal.showProgress(pDl, m[2], "DOWNLOADING ROTO MODEL", modelId);
        }
      }
    });
    proc.stderr.on("data", function (chunk) { errLog += chunk.toString("utf8"); });
    proc.on("close", function (code) {
      if (code === 0) {
        if (window.AetherDlModal) window.AetherDlModal.hide();
        refreshAllAiModelCaches();
        if (typeof setStatus === "function") setStatus("Downloaded Smart Roto model: " + modelId, "ok");
        if (onDone) onDone();
      } else {
        var lastErr = (errLog || "").trim().split(/\r?\n/).slice(-1)[0] || ("Download failed (exit " + code + ")");
        if (window.AetherDlModal) {
          window.AetherDlModal.showError("ROTO MODEL DOWNLOAD FAILED", lastErr, function () {
            downloadRotoModel(modelId, onDone, onError);
          });
        }
        if (typeof setStatus === "function") setStatus(lastErr, "error");
        if (onError) onError(lastErr);
      }
    });
  }

  function bindModelDropdown(ddId, taskName, groups, statusId, storeKey, stateObj, defaultId, onSelect) {
    var root = document.getElementById(ddId);
    var statEl = document.getElementById(statusId);
    if (!root) return;

    var byId = {};
    groups.forEach(function (g) {
      g.items.forEach(function (it) {
        byId[it.id] = { id: it.id, name: it.name, desc: it.desc, tier: g.tier, badge: g.badge };
      });
    });

    var saved = readStore(storeKey);
    var currentId = (saved && byId[saved]) ? saved : defaultId;
    if (!byId[currentId]) currentId = groups[0].items[0].id;

    root.innerHTML = "";

    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ai-dd-btn";
    btn.setAttribute("aria-haspopup", "dialog");

    var topRow = document.createElement("span");
    topRow.className = "ai-dd-top";
    var tierEl = document.createElement("span");
    tierEl.className = "ai-dd-tier";
    var nameEl = document.createElement("span");
    nameEl.className = "ai-dd-name";
    var topCacheEl = document.createElement("span");
    topCacheEl.className = "ai-dd-cached";
    topCacheEl.textContent = "CACHED";
    topCacheEl.style.display = "none";
    var chevEl = document.createElement("span");
    chevEl.className = "ai-dd-chev";
    chevEl.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
    topRow.appendChild(tierEl);
    topRow.appendChild(nameEl);
    topRow.appendChild(topCacheEl);
    topRow.appendChild(chevEl);

    var subEl = document.createElement("span");
    subEl.className = "ai-dd-sub";

    btn.appendChild(topRow);
    btn.appendChild(subEl);
    root.appendChild(btn);

    function syncCachedBadges() {
      var curCached = isAiModelCached(taskName, stateObj.model);
      topCacheEl.style.display = curCached ? "" : "none";
    }
    refreshAiCacheFns.push(syncCachedBadges);

    function selectModel(id, persist) {
      var info = byId[id] || byId[defaultId];
      if (!info) return;
      stateObj.model = info.id;
      tierEl.textContent = info.badge;
      tierEl.className = "ai-dd-tier is-" + info.tier;
      nameEl.textContent = info.name;
      subEl.textContent = info.desc;
      if (statEl) statEl.textContent = "READY · " + info.name.toUpperCase();
      if (persist) syncCachedBadges();
      if (persist) writeStore(storeKey, info.id);
      if (onSelect) onSelect(info, persist);
    }

    function renderModalList() {
      var modal = document.getElementById("ai-model-modal");
      var titleEl = document.getElementById("ai-model-modal-title");
      var listEl = document.getElementById("ai-model-list");
      if (!modal || !listEl) return;

      var taskTitle = taskName === "rife" ? "INTERPOLATION" : (taskName === "normal" ? "NORMAL MAP" : (taskName === "roto" ? "SMART ROTO" : (taskName === "whisper" ? "WHISPER" : (taskName === "upscale" ? "UPSCALE" : "DEPTH MAP"))));
      if (titleEl) titleEl.textContent = "SELECT " + taskTitle + " MODEL";
      listEl.innerHTML = "";

      groups.forEach(function (g) {
        if (!g.items.length) return;

        var gh = document.createElement("div");
        gh.className = "ai-dd-group";
        gh.textContent = g.label;
        listEl.appendChild(gh);

        g.items.forEach(function (it) {
          var isSel = it.id === stateObj.model;
          var isCached = isAiModelCached(taskName, it.id);
          var opt = document.createElement("div");
          opt.className = "ai-dd-opt" + (isSel ? " is-selected" : "");
          opt.setAttribute("role", "option");
          opt.setAttribute("aria-selected", isSel ? "true" : "false");
          opt.tabIndex = 0;

          var row = document.createElement("span");
          row.className = "ai-dd-opt-row";
          var title = document.createElement("span");
          title.className = "ai-dd-opt-title";
          title.textContent = it.name;

          var engType = it.engine || "onnx";
          var engBadge = document.createElement("span");
          engBadge.className = "ai-dd-eng " + (engType === "torch" ? "is-torch" : "is-onnx");
          engBadge.textContent = it.engineLabel || (engType === "torch" ? "PyTorch" : (engType === "ct2" ? "CT2 INT8" : "ONNX"));

          row.appendChild(title);
          row.appendChild(engBadge);

          var metaRow = null;
          if (isCached || isSel) {
            metaRow = document.createElement("span");
            metaRow.className = "ai-dd-opt-meta";
            if (isCached) {
              var cachedMb = getCachedAiModelMb(taskName, it.id);
              var cBadge = document.createElement("span");
              cBadge.className = "ai-dd-cached";
              cBadge.textContent = (cachedMb !== null && cachedMb > 0) ? ("CACHED · " + cachedMb + " MB") : "CACHED";
              metaRow.appendChild(cBadge);
            }
            if (isSel) {
              var chk = document.createElement("span");
              chk.className = "ai-dd-opt-check";
              chk.textContent = "ACTIVE";
              metaRow.appendChild(chk);
            }
            if (isCached) {
              var trashSvg = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
              var delBtn = document.createElement("button");
              delBtn.type = "button";
              delBtn.className = "ai-dd-del";
              delBtn.title = "Delete cached " + it.name + " from disk";
              delBtn.innerHTML = trashSvg;
              var confirmTimer = null;
              var resetDelBtn = function () {
                if (confirmTimer) { clearTimeout(confirmTimer); confirmTimer = null; }
                delBtn.disabled = false;
                delBtn.classList.remove("is-confirm", "is-busy");
                delBtn.innerHTML = trashSvg;
                delBtn.title = "Delete cached " + it.name + " from disk";
              };
              delBtn.addEventListener("click", function (ev) {
                ev.stopPropagation();
                if (delBtn.classList.contains("is-busy")) return;
                if (!delBtn.classList.contains("is-confirm")) {
                  delBtn.classList.add("is-confirm");
                  delBtn.textContent = "Confirm?";
                  delBtn.title = "Click again to delete " + it.name;
                  confirmTimer = setTimeout(resetDelBtn, 3000);
                  return;
                }
                if (confirmTimer) { clearTimeout(confirmTimer); confirmTimer = null; }
                delBtn.disabled = true;
                delBtn.classList.remove("is-confirm");
                delBtn.classList.add("is-busy");
                delBtn.textContent = "...";
                deleteCachedAiModel(taskName, it.id, function () {
                  renderModalList();
                }, resetDelBtn);
              });
              metaRow.appendChild(delBtn);
            }
          }

          var dsc = document.createElement("span");
          dsc.className = "ai-dd-opt-desc";
          dsc.textContent = it.desc;

          opt.appendChild(row);
          if (metaRow) opt.appendChild(metaRow);
          opt.appendChild(dsc);
          var pickOpt = function () {
            selectModel(it.id, true);
            closeAllAiDropdowns();
          };
          opt.addEventListener("click", pickOpt);
          opt.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              pickOpt();
            }
          });
          listEl.appendChild(opt);
        });
      });
    }

    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      var modal = document.getElementById("ai-model-modal");
      if (!modal) return;
      renderModalList();
      modal.classList.add("open");
      var listEl = document.getElementById("ai-model-list");
      if (listEl) {
        var selOpt = listEl.querySelector(".ai-dd-opt.is-selected");
        if (selOpt) {
          try { selOpt.scrollIntoView({ block: "nearest" }); } catch (eScr) {}
        }
      }
    });

    selectModel(currentId, false);
  }

  var RIFE_MODEL_GROUPS = [
    {
      tier: "big",
      badge: "HQ",
      label: "High Quality · Universal (ONNX DirectML)",
      items: [
        { id: "rife_425_heavy", name: "RIFE 4.25 Heavy", desc: "Universal · Highest quality, sharpest edges" },
        { id: "rife_425", name: "RIFE 4.25", desc: "Universal · Balanced full-quality default" },
        { id: "rife_48_ens", name: "RIFE 4.8 Ensemble", desc: "Universal · Clean & reliable motion" },
        { id: "rife_422", name: "RIFE 4.22", desc: "Universal · Clean & reliable motion" }
      ]
    },
    {
      tier: "med",
      badge: "ANIME",
      label: "Anime & Big Motion (ONNX DirectML)",
      items: [
        { id: "rife_47_elexor", name: "RIFE 4.7 Elexor", desc: "Anime · RIFE fine-tune for big motion" },
        { id: "distil_drba", name: "Distil DRBA", desc: "Anime · Large jumps & camera panning" },
        { id: "distil_drba_lite", name: "Distil DRBA Lite", desc: "Anime · Large jumps & panning, faster" }
      ]
    },
    {
      tier: "small",
      badge: "FAST",
      label: "Fast · Low VRAM (ONNX DirectML)",
      items: [
        { id: "rife_425_lite", name: "RIFE 4.25 Lite", desc: "Universal · Faster, lighter detail" },
        { id: "rife_46", name: "RIFE 4.6", desc: "Universal · Legacy ultra-light build" }
      ]
    }
  ];

  var _rifeAliasMap = {
    pro: "rife_425",
    flash: "rife_425_lite"
  };
  var _storedRife = readStore("aether_rife_model_v1");
  if (_storedRife && _rifeAliasMap[_storedRife]) {
    writeStore("aether_rife_model_v1", _rifeAliasMap[_storedRife]);
  }
  bindModelDropdown("interp-model-dd", "rife", RIFE_MODEL_GROUPS, "interp-status-txt", "aether_rife_model_v1", interp, "rife_425");

  bindModelDropdown("depth-model-dd", "depth", DEPTH_MODEL_GROUPS, "depth-status-txt", "aether_depth_model_v1", depthUiState, "da_v2_base");
  bindStaticSeg("[data-dres]", function (b) {
    var v = parseInt(b.getAttribute("data-dres"), 10) || 1;
    depthUiState.resDiv = v;
    writeStore("aether_depth_res_v1", String(v));
  });
  var savedDRes = parseInt(readStore("aether_depth_res_v1"), 10);
  if ([1, 2, 3, 4].indexOf(savedDRes) !== -1) {
    depthUiState.resDiv = savedDRes;
    document.querySelectorAll("[data-dres]").forEach(function (b) {
      b.classList.toggle("active", parseInt(b.getAttribute("data-dres"), 10) === savedDRes);
    });
  }
  bindStaticSeg("[data-dfmt]", function (b) {
    var fmt = b.getAttribute("data-dfmt") === "8bit" ? "8bit" : "16bit";
    depthUiState.format = fmt;
    writeStore("aether_depth_fmt_v1", fmt);
  });
  var savedDFmt = readStore("aether_depth_fmt_v1");
  if (savedDFmt === "8bit" || savedDFmt === "16bit") {
    depthUiState.format = savedDFmt;
    document.querySelectorAll("[data-dfmt]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-dfmt") === savedDFmt);
    });
  }
  var savedDInv = readStore("aether_depth_invert_v1") === "1";
  depthUiState.invert = savedDInv;
  bindChipToggle("btn-depth-invert", savedDInv, function (on) {
    depthUiState.invert = on;
    writeStore("aether_depth_invert_v1", on ? "1" : "0");
  });
  var savedDSmooth = readStore("aether_depth_smooth_v1");
  depthUiState.smooth = (savedDSmooth === null || savedDSmooth === undefined || savedDSmooth === "") ? true : (savedDSmooth === "1");
  bindChipToggle("btn-depth-smooth", depthUiState.smooth, function (on) {
    depthUiState.smooth = on;
    writeStore("aether_depth_smooth_v1", on ? "1" : "0");
  });
  var savedDComp = readStore("aether_depth_autocomp_v1");
  depthUiState.autoComp = (savedDComp === null || savedDComp === undefined || savedDComp === "") ? true : (savedDComp === "1");
  bindChipToggle("btn-depth-autocomp", depthUiState.autoComp, function (on) {
    depthUiState.autoComp = on;
    writeStore("aether_depth_autocomp_v1", on ? "1" : "0");
  });

  bindModelDropdown("normal-model-dd", "normal", NORMAL_MODEL_GROUPS, "normal-status-txt", "aether_normal_model_v1", normalUiState, "da_v2_base_nrm");
  bindStaticSeg("[data-nres]", function (b) {
    var v = parseInt(b.getAttribute("data-nres"), 10) || 1;
    normalUiState.resDiv = v;
    writeStore("aether_normal_res_v1", String(v));
  });
  var savedNRes = parseInt(readStore("aether_normal_res_v1"), 10);
  if ([1, 2, 3, 4].indexOf(savedNRes) !== -1) {
    normalUiState.resDiv = savedNRes;
    document.querySelectorAll("[data-nres]").forEach(function (b) {
      b.classList.toggle("active", parseInt(b.getAttribute("data-nres"), 10) === savedNRes);
    });
  }
  bindStaticSeg("[data-nstr]", function (b) {
    var s = b.getAttribute("data-nstr") || "medium";
    normalUiState.strength = s;
    writeStore("aether_normal_str_v1", s);
  });
  var savedNStr = readStore("aether_normal_str_v1");
  if (savedNStr === "soft" || savedNStr === "medium" || savedNStr === "sharp") {
    normalUiState.strength = savedNStr;
    document.querySelectorAll("[data-nstr]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-nstr") === savedNStr);
    });
  }
  var savedNFlip = readStore("aether_normal_flipy_v1") === "1";
  normalUiState.flipY = savedNFlip;
  bindChipToggle("btn-normal-flipy", savedNFlip, function (on) {
    normalUiState.flipY = on;
    writeStore("aether_normal_flipy_v1", on ? "1" : "0");
  });
  var savedNComp = readStore("aether_normal_autocomp_v1");
  normalUiState.autoComp = (savedNComp === null || savedNComp === undefined || savedNComp === "") ? true : (savedNComp === "1");
  bindChipToggle("btn-normal-autocomp", normalUiState.autoComp, function (on) {
    normalUiState.autoComp = on;
    writeStore("aether_normal_autocomp_v1", on ? "1" : "0");
  });

  function createAiMapRunner(cfg) {
    var btn = document.getElementById(cfg.btnId);
    var lbl = document.getElementById(cfg.lblId);
    var statEl = document.getElementById(cfg.statusId);
    var pctEl = document.getElementById(cfg.pctId);
    var fillEl = document.getElementById(cfg.fillId);
    if (!btn) return;

    var job = { running: false, aborted: false, proc: null, activeQid: 0 };

    function setProg(pct, msg) {
      var p = Math.max(0, Math.min(100, Math.round(pct || 0)));
      if (fillEl) fillEl.style.width = p + "%";
      if (pctEl) pctEl.textContent = p + "%";
      if (statEl && msg) statEl.textContent = msg;
      if (job.activeQid && window.AetherQueue) {
        window.AetherQueue.setProgress(job.activeQid, p, msg || "");
        if (msg) window.AetherQueue.addLog(job.activeQid, msg);
      }
    }

    function setRunning(active) {
      job.running = active;
      setPerfAiBusy(cfg.task || "aimap", active);
      btn.classList.toggle("is-stop", active);
      if (lbl) lbl.textContent = active ? ("STOP " + cfg.passLabel.toUpperCase()) : cfg.defaultLabel;
    }

    btn.addEventListener("click", function () {
      if (job.running) {
        job.aborted = true;
        if (job.proc) { try { job.proc.kill(); } catch (eK) {} }
        setProg(0, "STOPPING " + cfg.passLabel.toUpperCase() + "...");
        return;
      }

      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!req) { setStatus("CEP Node.js is required.", "error"); return; }
      var fs = req("fs"), path = req("path"), os = req("os"), cp = req("child_process");

      var pyExe = window.AetherCore ? window.AetherCore.findPythonExe() : "";
      var scriptPath = window.AetherCore ? window.AetherCore.findHostScript("depth_normal_ai.py") : "";
      if (!pyExe || !scriptPath) {
        setStatus("Aether Core Python not found — install Core in Settings -> Core.", "error");
        return;
      }

      function preRenderMapClip(info) {
        return new Promise(function (resolve, reject) {
          var baseProjDir = info.projectDir || (info.path ? path.dirname(info.path) : os.tmpdir());
          var outDirs = (window.AetherCore && typeof window.AetherCore.ensureProjectOutputDirs === "function")
            ? window.AetherCore.ensureProjectOutputDirs(baseProjDir, os.tmpdir())
            : null;
          var preDir = (outDirs && outDirs.preRendersDir) || os.tmpdir();
          try { if (!fs.existsSync(preDir)) fs.mkdirSync(preDir, { recursive: true }); } catch (eMk) {}
          var escPreDir = preDir.replace(/\\/g, "/").replace(/"/g, '\\"');
          var safeHint = String(info.name || cfg.passLabel).replace(/[^a-zA-Z0-9._-]+/g, "_");
          if (!job.running) setProg(6, "PRE-RENDERING " + (info.name || "CLIP") + " IN AE...");
          runJSX(
            'Aether.preRenderLayer("' + escPreDir + '", ' + info.layerIndex + ', "' + cfg.passLabel + "_" + safeHint + '")',
            function (preRes) {
              if (!preRes || !preRes.path) {
                reject(new Error("AE PRE-RENDER FAILED"));
                return;
              }
              resolve({ preRes: preRes, outDirs: outDirs });
            },
            function (errPre) { reject(new Error(errPre || "PRE-RENDER FAILED")); },
            true
          );
        });
      }

      function runMapForInfo(info, qid, preData) {
        return new Promise(function (resolve, reject) {
          job.activeQid = qid || 0;
          job.aborted = false;
          job.proc = null;
          setRunning(true);

          var st = cfg.getState();
          var encCodec = (window.AetherCore && typeof window.AetherCore.getEncodeCodec === "function")
            ? String(window.AetherCore.getEncodeCodec() || "x264").toLowerCase()
            : "prores";
          var ext = (encCodec === "prores") ? ".mov" : ".mp4";
          var baseName = String(info.name || "Clip").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "_");
          var fileName = baseName + "_" + cfg.passLabel + "_" + Date.now() + ext;
          var baseProjDir = info.projectDir || (info.path ? path.dirname(info.path) : os.tmpdir());
          var outDirs = (preData && preData.outDirs) || ((window.AetherCore && typeof window.AetherCore.ensureProjectOutputDirs === "function")
            ? window.AetherCore.ensureProjectOutputDirs(baseProjDir, os.tmpdir())
            : null);
          var outDir = outDirs
            ? (cfg.task === "depth" ? outDirs.depthDir : outDirs.normalDir)
            : (info.path ? path.dirname(info.path) : path.join(os.tmpdir(), "Aether_AI"));
          try { if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true }); } catch (eM) {
            outDir = path.join(os.tmpdir(), "Aether_AI");
            if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
          }
          var outPath = path.join(outDir, fileName);
          if (job.activeQid && window.AetherQueue) window.AetherQueue.setOutputPath(job.activeQid, outPath);
          var preRenderPath = (preData && preData.preRes && preData.preRes.path) ? preData.preRes.path : "";

          function cleanupPreRender() {
            if (!preRenderPath) return;
            try { if (fs.existsSync(preRenderPath)) fs.unlinkSync(preRenderPath); } catch (eRm) {}
          }

          function finishErr(errMsg) {
            setRunning(false);
            job.activeQid = 0;
            reject(new Error(errMsg || (cfg.passLabel + " failed")));
          }

          function launchPython(preRes) {
            if (job.aborted) {
              cleanupPreRender();
              setRunning(false);
              setProg(0, "STOPPED");
              job.activeQid = 0;
              reject(new Error("STOPPED"));
              return;
            }
            var args = [
              scriptPath,
              "--task", cfg.task,
              "--model", st.model,
              "--output", outPath,
              "--src-fps", String((preRes && preRes.fps) || info.compFps || info.srcFps),
              "--width", String((preRes && preRes.width) || info.width),
              "--height", String((preRes && preRes.height) || info.height),
              "--bit-depth", st.format || "16bit",
              "--strength", st.strength || "medium",
              "--res-div", String(st.resDiv || 1),
              "--invert", st.invert ? "1" : "0",
              "--smooth", st.smooth === false ? "0" : "1",
              "--flip-y", st.flipY ? "1" : "0",
              "--input", preRenderPath,
              "--start", "0",
              "--dur", String((preRes && preRes.dur) || info.srcDur)
            ];

            var spawnOpts = { windowsHide: true };
            if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
              spawnOpts.env = window.AetherCore.getSpawnEnv(
                cfg.task === "normal" ? { AETHER_NORMAL_STRENGTH: st.strength || "medium" } : undefined
              );
            }
            if (window.AetherDlModal) window.AetherDlModal.reset();
            var child = cp.spawn(pyExe, args, spawnOpts);
            job.proc = child;
            var buf = "", errLog = "";

            child.stdout.on("data", function (chunk) {
              buf += chunk.toString("utf8");
              var lines = buf.split(/\r?\n/);
              buf = lines.pop();
              for (var i = 0; i < lines.length; i++) {
                var m = /^PROGRESS:(\d+):(.+)$/.exec(lines[i].trim());
                if (m) {
                  var p = parseInt(m[1], 10);
                  var uiP = Math.round(18 + p * 0.79);
                  setProg(Math.min(97, uiP), m[2]);
                  if (window.AetherDlModal) {
                    var dlTitle = cfg.task === "normal" ? "DOWNLOADING NORMAL MODEL" : "DOWNLOADING DEPTH MODEL";
                    window.AetherDlModal.handleProgressLine(p, m[2], dlTitle);
                  }
                }
              }
            });
            child.stderr.on("data", function (chunk) { errLog += chunk.toString("utf8"); });
            child.on("error", function (err) {
              if (window.AetherDlModal) window.AetherDlModal.hide();
              job.proc = null;
              cleanupPreRender();
              setProg(0, "SPAWN FAILED");
              setStatus((err && err.message) || "AI spawn failed", "error");
              finishErr((err && err.message) || "Spawn failed");
            });
            child.on("close", function (code) {
              if (window.AetherDlModal) window.AetherDlModal.hide();
              job.proc = null;
              cleanupPreRender();
              refreshAllAiModelCaches();

              if (job.aborted) {
                try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch (eRm) {}
                setRunning(false);
                setProg(0, "STOPPED");
                job.activeQid = 0;
                reject(new Error("STOPPED"));
                return;
              }
              if (code !== 0 || !fs.existsSync(outPath)) {
                var lines = errLog.trim().split(/\r?\n/).filter(function (l) { return l.trim(); });
                var rawMsg = lines.slice(-1)[0] || (cfg.passLabel + " failed (exit " + code + ")");
                var cleanMsg = rawMsg;
                if (/887A0006|887A0005|DEVICE_HUNG|DEVICE_REMOVED/i.test(rawMsg)) {
                  cleanMsg = "GPU VRAM/TDR limit reached — try 1/2 Res or switch Depth model";
                } else if (/ONNXRuntimeError/i.test(rawMsg)) {
                  cleanMsg = rawMsg.replace(/ERROR:\s*/i, "").replace(/[A-Za-z]:\\[^\s]+?\.(?:cpp|cc|h|pyd)[^\s]*\s*/g, "").trim();
                }
                setProg(0, cleanMsg.slice(0, 72));
                setStatus(cleanMsg, "error");
                finishErr(cleanMsg);
                return;
              }

              setProg(98, "IMPORTING TO TIMELINE...");
              var escPath = outPath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
              runJSX(
                'Aether.importPassClip("' + escPath + '", ' + info.layerIndex + ', "' + cfg.passLabel + '", ' + Boolean(st.autoComp) + ', ' + (info.layerId || 0) + ')',
                function () {
                  setProg(100, cfg.passLabel.toUpperCase() + " PASS ADDED");
                  setRunning(false);
                  job.activeQid = 0;
                  resolve(outPath);
                },
                function (errImp) {
                  setProg(0, errImp || "IMPORT FAILED");
                  finishErr(errImp || "IMPORT FAILED");
                }
              );
            });
          }

          if (preData && preData.preRes && preData.preRes.path) {
            setProg(18, "PRE-RENDER READY · STARTING AI...");
            launchPython(preData.preRes);
          } else {
            preRenderMapClip(info).then(function (pr) {
              preRenderPath = pr.preRes.path;
              setProg(18, "PRE-RENDER READY · STARTING AI...");
              launchPython(pr.preRes);
            }).catch(function (errPre) {
              cleanupPreRender();
              setProg(0, (errPre && errPre.message) || "PRE-RENDER FAILED");
              finishErr((errPre && errPre.message) || "PRE-RENDER FAILED");
            });
          }
        });
      }

      runJSX("Aether.interpGetTargetLayers()", async function (res) {
        var layers = (res && Array.isArray(res.layers)) ? res.layers : [];
        if (!layers.length) {
          setProg(0, "READY · SELECT VIDEO CLIPS");
          return;
        }
        var stSnap = cfg.getState();
        var toolTitle = cfg.task === "normal" ? "NORMAL MAP" : "DEPTH MAP";
        for (var li = 0; li < layers.length; li++) {
          var clipInfo = layers[li];
          try {
            if (!job.running) setProg(Math.round(((li + 0.5) / layers.length) * 15), "PRE-RENDERING " + (li + 1) + "/" + layers.length + " IN AE...");
            var preData = await preRenderMapClip(clipInfo);
            if (window.AetherQueue) {
              (function (cInfo, pData) {
                window.AetherQueue.enqueue({
                  tool: toolTitle,
                  label: (cInfo.name || "Clip") + " (" + stSnap.model + ")",
                  run: function (qid) { return runMapForInfo(cInfo, qid, pData); },
                  cancel: function () {
                    job.aborted = true;
                    if (job.proc) { try { job.proc.kill(); } catch (eK) {} }
                    try { if (pData && pData.preRes && pData.preRes.path && fs.existsSync(pData.preRes.path)) fs.unlinkSync(pData.preRes.path); } catch (eCl) {}
                  }
                });
              })(clipInfo, preData);
            } else {
              await runMapForInfo(clipInfo, 0, preData);
            }
          } catch (ePre) {
            setStatus("Pre-render failed for " + (clipInfo.name || "clip") + ": " + ((ePre && ePre.message) || ePre), "warn");
          }
        }
      }, function (errMsg) {
        setProg(0, errMsg || "SELECT A VIDEO OR PRECOMP LAYER");
      });
    });
  }

  createAiMapRunner({
    task: "depth",
    btnId: "btn-depth-run",
    lblId: "depth-run-lbl",
    statusId: "depth-status-txt",
    pctId: "depth-pct-txt",
    fillId: "depth-prog-fill",
    defaultLabel: "GENERATE DEPTH MAP",
    passLabel: "Depth",
    getState: function () { return depthUiState; }
  });

  createAiMapRunner({
    task: "normal",
    btnId: "btn-normal-run",
    lblId: "normal-run-lbl",
    statusId: "normal-status-txt",
    pctId: "normal-pct-txt",
    fillId: "normal-prog-fill",
    defaultLabel: "GENERATE NORMAL MAP",
    passLabel: "Normal",
    getState: function () { return normalUiState; }
  });

  // ==================== 05 SMART ROTO (HYBRID RVM + EDGETAM / GPU-BASELINE) ====================
  var ROTO_MODEL_GROUPS = [
    {
      tier: "med",
      badge: "ANIME",
      label: "Anime & Sharp Hair (1024px ONNX)",
      items: [
        { id: "isnet_anime", name: "ISNet-Anime 1024P", desc: "EdgeTAM tracks character + 1024p anime hair precision" }
      ]
    },
    {
      tier: "fast",
      badge: "FAST",
      label: "Fast Interactive (EdgeTAM ONNX)",
      items: [
        { id: "edgetam_dml", name: "EdgeTAM (Fast)", desc: "Fast rough mask & quick subject tracking" }
      ]
    }
  ];

  (function initSmartRoto() {
    var rotoDevSeg = document.getElementById("roto-dev-seg");
    var rotoFmtSeg = document.getElementById("roto-fmt-seg");
    var rotoPolSeg = document.getElementById("roto-pol-seg");
    var rotoBrushPanel = document.getElementById("roto-brush-panel");
    var rotoTmBtn = document.getElementById("btn-roto-trackmatte");
    var rotoCapBtn = document.getElementById("btn-roto-capture");
    var rotoCapLbl = document.getElementById("roto-cap-lbl");
    var rotoRefBtn = document.getElementById("btn-roto-refresh");
    var rotoClrBtn = document.getElementById("btn-roto-clear");
    var rotoUndoBtn = document.getElementById("btn-roto-undo");
    var rotoPropBtn = document.getElementById("btn-roto-prop");
    var rotoViewBtn = document.getElementById("btn-roto-view");
    var rotoLiveBtn = document.getElementById("btn-roto-live");
    var rotoCanvasWrap = document.getElementById("roto-canvas-wrap");
    var rotoCanvas = document.getElementById("roto-canvas");
    var rotoTlBox = document.getElementById("roto-tl-box");
    var rotoTlPrevBtn = document.getElementById("btn-roto-prevf");
    var rotoTlNextBtn = document.getElementById("btn-roto-nextf");
    var rotoTlTime = document.getElementById("roto-tl-time");
    var rotoTlKfCnt = document.getElementById("roto-tl-kfcnt");
    var rotoTlTrack = document.getElementById("roto-tl-track");
    var rotoTlFill = document.getElementById("roto-tl-fill");
    var rotoTlKfs = document.getElementById("roto-tl-kfs");
    var rotoTlPlayhead = document.getElementById("roto-tl-playhead");
    var rotoRunBtn = document.getElementById("btn-roto-run");
    var rotoRunLbl = document.getElementById("roto-run-lbl");
    var rotoStatusTxt = document.getElementById("roto-status-txt");
    var rotoPctTxt = document.getElementById("roto-pct-txt");
    var rotoProgFill = document.getElementById("roto-prog-fill");
    if (!rotoRunBtn) return;

    var savedDev = readStore("aether_roto_dev_v1");
    var savedRotoModel = readStore("aether_roto_model_v1") || "isnet_anime";
    var rotoState = {
      mode: "brush",
      model: savedRotoModel,
      precision: (savedRotoModel === "isnet_anime") ? "anime" : "fast",
      device: (savedDev === "cpu") ? "cpu" : "gpu",
      format: "rgba",     // rgba | luma
      autoTrackMatte: true,
      polarity: 1,        // 1 = Keep (+), 0 = Remove (-)
      livePreview: true,
      cutoutView: false,  // false = dimmed background + bright cutout overlay; true = isolated cutout on black
      keyframes: {},      // { [frameIdx]: [{ x, y, label, strokeId }] }
      masksByFrame: {},   // { [frameIdx]: Image }
      hasActiveLayer: false,
      strokeSeq: 0,
      previewImg: null,
      maskImg: null,
      previewAspect: 16 / 9,
      frameTmpPath: "",
      refFrame: 0,
      totalFrames: 1,
      compFps: 24,
      seekTimer: 0,
      scrubbing: false,
      painting: false,
      curPol: 1,
      curStrokeId: 0,
      previewTimer: 0,
      previewProc: null,
      srvProc: null,
      srvReady: false,
      srvQueue: [],
      srvCallbacks: {},
      srvReqSeq: 0,
      propagating: false,
      propTimer: 0,
      running: false,
      aborted: false,
      proc: null
    };

    function getCurrentStrokes() {
      var list = rotoState.keyframes[rotoState.refFrame];
      return Array.isArray(list) ? list : [];
    }

    function setCurrentStrokes(arr) {
      if (arr && arr.length) rotoState.keyframes[rotoState.refFrame] = arr;
      else delete rotoState.keyframes[rotoState.refFrame];
    }

    function getAllKeyframeCount() {
      return Object.keys(rotoState.keyframes).filter(function (k) {
        return Array.isArray(rotoState.keyframes[k]) && rotoState.keyframes[k].length > 0;
      }).length;
    }

    function getTotalPointsCount() {
      var n = 0;
      Object.keys(rotoState.keyframes).forEach(function (k) {
        if (Array.isArray(rotoState.keyframes[k])) n += rotoState.keyframes[k].length;
      });
      return n;
    }

    function setRotoProg(pct, msg) {
      var p = Math.max(0, Math.min(100, Math.round(pct || 0)));
      if (rotoProgFill) rotoProgFill.style.width = p + "%";
      if (rotoPctTxt) rotoPctTxt.textContent = p + "%";
      if (rotoStatusTxt && msg) rotoStatusTxt.textContent = msg;
    }

    function getEffectivePreviewStrokes(frameIdx) {
      var direct = rotoState.keyframes[frameIdx];
      var hasPos = Array.isArray(direct) && direct.some(function (s) { return s.label === 1; });
      if (hasPos) return direct;
      // Find nearest keyframe to seed + Keep points so scrubbing or single - Remove clicks stay locked!
      var keys = Object.keys(rotoState.keyframes).filter(function (k) {
        return Array.isArray(rotoState.keyframes[k]) && rotoState.keyframes[k].length > 0;
      });
      if (!keys.length) return [];
      var bestKey = keys[0];
      var bestDist = Math.abs(parseInt(bestKey, 10) - frameIdx);
      for (var i = 1; i < keys.length; i++) {
        var d = Math.abs(parseInt(keys[i], 10) - frameIdx);
        if (d < bestDist) { bestDist = d; bestKey = keys[i]; }
      }
      var base = rotoState.keyframes[bestKey] || [];
      if (Array.isArray(direct) && direct.length) {
        return direct.concat(base.filter(function (s) { return s.label === 1; }).slice(0, 12));
      }
      return base;
    }

    var rotoDlModal = document.getElementById("roto-dl-modal");
    var rotoDlTitle = document.getElementById("roto-dl-title");
    var rotoDlItem = document.getElementById("roto-dl-item");
    var rotoDlSize = document.getElementById("roto-dl-size");
    var rotoDlSpeed = document.getElementById("roto-dl-speed");
    var rotoDlStatus = document.getElementById("roto-dl-status");
    var rotoDlPct = document.getElementById("roto-dl-pct");
    var rotoDlFill = document.getElementById("roto-dl-fill");
    var rotoDlActions = document.getElementById("roto-dl-actions");
    var rotoDlClose = document.getElementById("btn-roto-dl-close");
    var rotoDlHide = document.getElementById("btn-roto-dl-hide");
    var rotoDlRetry = document.getElementById("btn-roto-dl-retry");
    var rotoDlDismissed = false;
    var rotoDlLastRetry = null;

    function parseDownloadMeta(rawMsg, fallbackItem) {
      var text = String(rawMsg || "").trim();
      var item = fallbackItem || "";
      var sizeText = "—";
      var speedText = "—";
      var computedPct = null;

      function unitToMb(val, unit) {
        var u = String(unit || "MB").toUpperCase();
        if (u === "GB") return val * 1024;
        if (u === "KB") return val / 1024;
        return val;
      }

      var mPair = /(\d+(?:\.\d+)?)\s*(KB|MB|GB)?\s*\/\s*(\d+(?:\.\d+)?)\s*(KB|MB|GB)(?:\s*[·|]\s*(\d+(?:\.\d+)?)\s*(KB\/s|MB\/s|GB\/s))?/i.exec(text);
      if (mPair) {
        var rightUnit = mPair[4].toUpperCase();
        var leftUnit = mPair[2] ? mPair[2].toUpperCase() : rightUnit;
        var doneVal = unitToMb(parseFloat(mPair[1]), leftUnit);
        var totVal = unitToMb(parseFloat(mPair[3]), rightUnit);
        sizeText = mPair[2] ? (mPair[1] + " " + leftUnit + " / " + mPair[3] + " " + rightUnit) : (mPair[1] + " / " + mPair[3] + " " + rightUnit);
        if (totVal > 0 && !isNaN(doneVal)) {
          computedPct = Math.max(0, Math.min(100, Math.round((doneVal / totVal) * 100)));
        }
        if (mPair[5]) speedText = mPair[5] + " " + mPair[6];
      } else {
        var mSingle = /(\d+(?:\.\d+)?)\s*(KB|MB|GB)(?:\s*[·|]\s*(\d+(?:\.\d+)?)\s*(KB\/s|MB\/s|GB\/s))?/i.exec(text);
        if (mSingle) {
          sizeText = mSingle[1] + " " + mSingle[2].toUpperCase() + " / —";
          if (mSingle[3]) speedText = mSingle[3] + " " + mSingle[4];
        } else {
          sizeText = "0.0 / — MB";
        }
      }

      var mName = /^(?:DOWNLOADING|FETCHING|INSTALLING)\s+([^(\n·]+?)(?:\s*\(|\s*\.{3}|$)/i.exec(text);
      if (mName && mName[1].trim()) item = mName[1].trim();
      else if (!item) item = text.replace(/\s*\([^)]*\)\s*/g, "").replace(/\.{3}$/, "").trim() || "Downloading...";

      return { item: item, sizeText: sizeText, speedText: speedText, computedPct: computedPct };
    }

    var globalDlModal = {
      active: false,
      reset: function () {
        rotoDlDismissed = false;
        globalDlModal.active = false;
      },
      showProgress: function (pct, msg, defaultTitle, fallbackItem) {
        if (!rotoDlModal || rotoDlDismissed) return;
        var parsed = parseDownloadMeta(msg, fallbackItem);
        var p = parsed.computedPct !== null ? parsed.computedPct : Math.max(0, Math.min(100, Math.round(pct || 0)));
        if (rotoDlTitle) rotoDlTitle.textContent = String(defaultTitle || "DOWNLOADING").toUpperCase();
        if (rotoDlActions) rotoDlActions.style.display = "none";
        if (rotoDlItem) rotoDlItem.textContent = parsed.item;
        if (rotoDlSize) rotoDlSize.textContent = parsed.sizeText;
        if (rotoDlSpeed) rotoDlSpeed.textContent = parsed.speedText;
        if (rotoDlStatus) rotoDlStatus.textContent = String(msg || "DOWNLOADING...").toUpperCase();
        if (rotoDlPct) rotoDlPct.textContent = p + "%";
        if (rotoDlFill) rotoDlFill.style.width = p + "%";
        globalDlModal.active = true;
        rotoDlModal.classList.add("open");
      },
      handleProgressLine: function (pct, msg, defaultTitle) {
        var s = String(msg || "");
        var isDl = /^(?:DOWNLOADING|FETCHING)\b/i.test(s) || (/^INSTALLING\b/i.test(s) && /PACKAGES|WHISPER|ENGINE|DEPENDENCIES/i.test(s));
        if (isDl) {
          globalDlModal.showProgress(pct, s, defaultTitle || "DOWNLOADING MODEL");
        } else if (globalDlModal.active) {
          globalDlModal.hide();
        }
      },
      handleCoreStep: function (pct, label, detail) {
        var lbl = String(label || "");
        var det = String(detail || "");
        var combined = (lbl + " " + det).trim();
        var isDl = /DOWNLOAD|FETCH|MB\/s|KB\/s|\d+(?:\.\d+)?\s*(?:KB|MB|GB)/i.test(combined);
        if (isDl) {
          var cleanLbl = lbl.replace(/^DOWNLOADING\s+/i, "").trim();
          var msg = det ? (lbl.toUpperCase() + " (" + det + ")") : lbl.toUpperCase();
          globalDlModal.showProgress(pct, msg, "DOWNLOADING AETHER CORE", cleanLbl || "Core Component");
        } else if (globalDlModal.active) {
          globalDlModal.hide();
        }
      },
      hide: function () {
        globalDlModal.active = false;
        if (rotoDlModal) rotoDlModal.classList.remove("open");
      },
      showError: function (title, errMsg, retryFn) {
        if (!rotoDlModal) return;
        rotoDlDismissed = false;
        rotoDlLastRetry = retryFn || null;
        globalDlModal.active = true;
        if (rotoDlTitle) rotoDlTitle.textContent = String(title || "DOWNLOAD FAILED").toUpperCase();
        if (rotoDlItem) rotoDlItem.textContent = "Error";
        if (rotoDlSize) rotoDlSize.textContent = "—";
        if (rotoDlSpeed) rotoDlSpeed.textContent = "—";
        if (rotoDlStatus) rotoDlStatus.textContent = String(errMsg || "Download failed").slice(0, 110);
        if (rotoDlPct) rotoDlPct.textContent = "ERR";
        if (rotoDlActions) rotoDlActions.style.display = "flex";
        rotoDlModal.classList.add("open");
      }
    };
    window.AetherDlModal = globalDlModal;

    function showRotoDlProgress(pct, msg) {
      globalDlModal.showProgress(pct, msg, "DOWNLOADING ROTO MODEL");
    }

    function hideRotoDlModal() {
      globalDlModal.hide();
    }

    function showRotoDlError(errMsg, retryFn) {
      globalDlModal.showError("ROTO MODEL DOWNLOAD FAILED", errMsg, retryFn);
    }

    if (rotoDlClose) rotoDlClose.addEventListener("click", function () { rotoDlDismissed = true; hideRotoDlModal(); });
    if (rotoDlHide) rotoDlHide.addEventListener("click", function () { rotoDlDismissed = true; hideRotoDlModal(); });
    if (rotoDlRetry) {
      rotoDlRetry.addEventListener("click", function () {
        hideRotoDlModal();
        rotoDlDismissed = false;
        if (typeof rotoDlLastRetry === "function") rotoDlLastRetry();
      });
    }
    window.AetherGlobalDlModal = globalDlModal;
    window.AetherBindModelDropdown = bindModelDropdown;

    function setRotoRunning(active) {
      rotoState.running = active;
      setPerfAiBusy("roto", active);
      rotoRunBtn.classList.toggle("is-stop", active);
      if (rotoRunLbl) {
        rotoRunLbl.textContent = active ? "STOP SMART ROTO" : "ROTO CLIP · SMART BRUSH";
      }
    }

    function syncRotoDeviceSeg() {
      if (!rotoDevSeg) return;
      rotoDevSeg.querySelectorAll(".band-btn").forEach(function (b) {
        b.classList.toggle("active", b.getAttribute("data-rdev") === rotoState.device);
      });
    }

    function syncRotoModeUI() {
      if (rotoBrushPanel) rotoBrushPanel.hidden = false;
      if (!rotoState.running) {
        setRotoRunning(false);
        var mName = rotoState.precision === "anime" ? "ISNET-ANIME 1024P" : "EDGETAM (FAST)";
        var devTag = rotoState.device === "cpu" ? "CPU" : "GPU";
        setRotoProg(0, "READY · " + mName + " " + devTag);
      }
      drawRotoCanvas();
    }

    function renderRotoTimeline() {
      var total = Math.max(1, rotoState.totalFrames || 1);
      var f = Math.max(0, Math.min(total - 1, rotoState.refFrame || 0));
      var pct = total > 1 ? (f / (total - 1)) * 100 : 0;
      if (rotoTlFill) rotoTlFill.style.width = pct.toFixed(2) + "%";
      if (rotoTlPlayhead) rotoTlPlayhead.style.left = pct.toFixed(2) + "%";
      if (rotoTlTime) {
        var sec = f / Math.max(1, rotoState.compFps || 24);
        rotoTlTime.textContent = "F " + f + " / " + (total - 1) + " · " + sec.toFixed(1) + "s";
      }
      var kfCount = getAllKeyframeCount();
      if (rotoTlKfCnt) rotoTlKfCnt.textContent = kfCount + " KF";
      if (rotoTlKfs) {
        rotoTlKfs.innerHTML = Object.keys(rotoState.keyframes).map(function (k) {
          var arr = rotoState.keyframes[k];
          if (!arr || !arr.length) return "";
          var kf = parseInt(k, 10);
          var kp = total > 1 ? Math.max(0, Math.min(100, (kf / (total - 1)) * 100)) : 0;
          return '<span class="roto-tl-kfdot" style="left:' + kp.toFixed(2) + '%"></span>';
        }).join("");
      }
    }

    function drawRotoCanvas() {
      if (!rotoCanvas || !rotoCanvasWrap || rotoCanvasWrap.style.display === "none" || !rotoState.previewImg) return;
      var w = Math.max(180, rotoCanvasWrap.clientWidth || 280);
      var h = Math.round(w / (rotoState.previewAspect || (16 / 9)));
      var dpr = Math.max(window.devicePixelRatio || 1, 2);
      rotoCanvas.width = Math.round(w * dpr);
      rotoCanvas.height = Math.round(h * dpr);
      rotoCanvas.style.height = h + "px";

      var ctx = rotoCanvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;

      var mImg = rotoState.masksByFrame[rotoState.refFrame] || rotoState.maskImg;
      if (mImg && rotoState.cutoutView) {
        ctx.fillStyle = "#08080a";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(mImg, 0, 0, w, h);
      } else if (mImg) {
        // Dim background subtly and composite crisp cutout bright so exact edge boundaries stand out clearly
        ctx.drawImage(rotoState.previewImg, 0, 0, w, h);
        ctx.save();
        ctx.fillStyle = "rgba(18, 6, 8, 0.56)";
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
        ctx.drawImage(mImg, 0, 0, w, h);
      } else {
        ctx.drawImage(rotoState.previewImg, 0, 0, w, h);
      }

      var cur = getCurrentStrokes();
      for (var i = 0; i < cur.length; i++) {
        var pt = cur[i];
        var px = pt.x * w;
        var py = pt.y * h;
        ctx.save();
        ctx.fillStyle = pt.label === 1 ? "rgba(52, 211, 153, 0.92)" : "rgba(248, 113, 113, 0.92)";
        ctx.strokeStyle = "#0D0D0E";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(px, py, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }
    window._drawRotoCanvas = drawRotoCanvas;

    function syncBrushFrameUI() {
      var hasImg = Boolean(rotoState.previewImg);
      if (rotoCanvasWrap) rotoCanvasWrap.style.display = hasImg ? "" : "none";
      if (rotoTlBox) rotoTlBox.style.display = hasImg ? "" : "none";
      if (rotoRefBtn) rotoRefBtn.style.display = hasImg ? "" : "none";
      if (rotoClrBtn) rotoClrBtn.style.display = hasImg ? "" : "none";
      if (rotoCapBtn) rotoCapBtn.classList.toggle("is-on", hasImg);
      if (rotoCapLbl) {
        var curLen = getCurrentStrokes().length;
        rotoCapLbl.textContent = hasImg
          ? ("FRAME " + rotoState.refFrame + " · " + curLen + " PTS")
          : "CAPTURE AE FRAME";
      }
      renderRotoTimeline();
    }

    function cleanupTempPreviewFiles() {
      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!req) return;
      var fs = req("fs");
      if (rotoState.frameTmpPath) {
        try { if (fs.existsSync(rotoState.frameTmpPath)) fs.unlinkSync(rotoState.frameTmpPath); } catch (e) {}
      }
      rotoState.frameTmpPath = "";
    }

    function stopPreviewServer() {
      rotoState.propagating = false;
      clearTimeout(rotoState.propTimer);
      if (rotoPropBtn) {
        rotoPropBtn.classList.remove("is-on");
        rotoPropBtn.textContent = "▶ TRACK";
      }
      if (rotoState.previewProc) {
        try { rotoState.previewProc.kill(); } catch (e0) {}
        rotoState.previewProc = null;
      }
      if (rotoState.srvProc) {
        try { rotoState.srvProc.stdin.write('{"cmd":"quit"}\n'); } catch (e1) {}
        try { rotoState.srvProc.kill(); } catch (e2) {}
        rotoState.srvProc = null;
      }
      rotoState.srvReady = false;
      rotoState.srvQueue = [];
      rotoState.srvCallbacks = {};
    }

    function ensurePreviewServer() {
      if (rotoState.srvProc) return true;
      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!req || !window.AetherCore) return false;
      var cp = req("child_process");
      var pyExe = window.AetherCore.findPythonExe();
      var scriptPath = window.AetherCore.findHostScript("roto_ai.py");
      if (!pyExe || !scriptPath) return false;

      var spawnOpts = { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] };
      if (window.AetherCore.getSpawnEnv) spawnOpts.env = window.AetherCore.getSpawnEnv();
      var proc = cp.spawn(pyExe, [scriptPath, "--op", "server", "--device", rotoState.device], spawnOpts);
      rotoState.srvProc = proc;
      rotoState.srvReady = false;

      var buf = "", srvErr = "";
      proc.stdout.on("data", function (chunk) {
        buf += chunk.toString("utf8");
        var lines = buf.split(/\r?\n/);
        buf = lines.pop();
        for (var i = 0; i < lines.length; i++) {
          var ln = lines[i].trim();
          if (!ln) continue;
          var pm = /^PROGRESS:(\d+):(.+)$/.exec(ln);
          if (pm) {
            var pVal = parseInt(pm[1], 10);
            var pMsg = pm[2];
            setRotoProg(pVal, pMsg);
            if (/DOWNLOADING/i.test(pMsg)) {
              showRotoDlProgress(pVal, pMsg);
            }
            continue;
          }
          try {
            var ev = JSON.parse(ln);
            if (ev.event === "ready") {
              rotoState.srvReady = true;
              hideRotoDlModal();
              refreshAllAiModelCaches();
              while (rotoState.srvQueue.length) {
                var q = rotoState.srvQueue.shift();
                try { proc.stdin.write(JSON.stringify(q) + "\n"); } catch (eQ) {}
              }
            } else if (ev.event === "result" && typeof ev.reqId === "number") {
              hideRotoDlModal();
              refreshAllAiModelCaches();
              var cb = rotoState.srvCallbacks[ev.reqId];
              delete rotoState.srvCallbacks[ev.reqId];
              if (cb) cb(ev);
            }
          } catch (eP) {}
        }
      });
      proc.stderr.on("data", function (chunk) { srvErr += chunk.toString("utf8"); });
      proc.on("close", function (code) {
        if (rotoState.srvProc === proc) {
          rotoState.srvProc = null;
          rotoState.srvReady = false;
        }
        if (code && code !== 0 && srvErr.trim()) {
          var lastLine = srvErr.trim().split(/\r?\n/).slice(-1)[0];
          setStatus("Smart Roto error: " + lastLine, "error");
          showRotoDlError(lastLine, function () { runBrushMaskPreview(); });
        }
      });
      return true;
    }

    var rotoIdleTimer = 0;
    function bumpRotoIdleTimer() {
      clearTimeout(rotoIdleTimer);
      rotoIdleTimer = setTimeout(function () {
        if (!rotoState.running && !rotoState.propagating) stopPreviewServer();
      }, 60000);
    }

    document.querySelectorAll(".main-tab").forEach(function (tabBtn) {
      tabBtn.addEventListener("click", function () {
        if (tabBtn.getAttribute("data-main") !== "ai" && !rotoState.running) {
          stopPreviewServer();
        }
      });
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden && !rotoState.running) stopPreviewServer();
    });

    function sendServerCmd(obj, onResult) {
      if (!ensurePreviewServer()) return false;
      bumpRotoIdleTimer();
      if (onResult) {
        var reqId = ++rotoState.srvReqSeq;
        obj.reqId = reqId;
        rotoState.srvCallbacks[reqId] = onResult;
      }
      if (!rotoState.srvReady || !rotoState.srvProc || !rotoState.srvProc.stdin) {
        rotoState.srvQueue.push(obj);
      } else {
        try { rotoState.srvProc.stdin.write(JSON.stringify(obj) + "\n"); } catch (eW) {}
      }
      return true;
    }

    function scheduleBrushPreview(onDone) {
      var hasAnyPts = getTotalPointsCount() > 0;
      if (!rotoState.livePreview || !rotoState.frameTmpPath || !hasAnyPts) {
        if (onDone) onDone();
        return;
      }
      clearTimeout(rotoState.previewTimer);
      rotoState.previewTimer = setTimeout(function () { runBrushMaskPreview(onDone); }, 55);
    }

    function runBrushMaskPreview(onDone) {
      var hasAnyPts = getTotalPointsCount() > 0;
      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!req || !window.AetherCore || !hasAnyPts) { if (onDone) onDone(); return; }
      var fs = req("fs"), path = req("path"), os = req("os");
      if (!rotoState.frameTmpPath || !fs.existsSync(rotoState.frameTmpPath)) { if (onDone) onDone(); return; }

      var needEdgeTam = !isAiModelCached("roto", "edgetam_dml");
      var needIsnet = (rotoState.precision === "anime") && !isAiModelCached("roto", "isnet_anime");
      if (needEdgeTam || needIsnet) {
        downloadRotoModel(rotoState.model, function () {
          runBrushMaskPreview(onDone);
        }, function () {
          if (onDone) onDone();
        });
        return;
      }

      var frameAtRun = rotoState.refFrame;
      var direct = getCurrentStrokes();
      var maskOut = path.join(os.tmpdir(), "aether_roto_mask_" + Date.now() + "_" + frameAtRun + ".png");

      var sent = sendServerCmd({
        cmd: "frame",
        frameIdx: frameAtRun,
        framePng: rotoState.frameTmpPath,
        maskOut: maskOut,
        precision: rotoState.precision,
        userPts: direct.map(function (s) { return { x: s.x, y: s.y, label: s.label }; })
      }, function (res) {
        if (!res || !res.ok || !fs.existsSync(maskOut)) {
          if (res && res.error) {
            setStatus("Smart Roto: " + res.error, "error");
            setRotoProg(0, String(res.error).slice(0, 60).toUpperCase());
            if (/download|model|http|url|onnx/i.test(res.error)) {
              showRotoDlError(res.error, function () { runBrushMaskPreview(); });
            }
          }
          if (onDone) onDone();
          return;
        }
        try {
          var b64 = fs.readFileSync(maskOut).toString("base64");
          try { fs.unlinkSync(maskOut); } catch (eU) {}
          var mImg = new Image();
          mImg.onload = function () {
            rotoState.masksByFrame[frameAtRun] = mImg;
            var mKeys = Object.keys(rotoState.masksByFrame);
            if (mKeys.length > 15) {
              for (var kIdx = 0; kIdx < mKeys.length - 15; kIdx++) {
                if (Number(mKeys[kIdx]) !== rotoState.refFrame) {
                  delete rotoState.masksByFrame[mKeys[kIdx]];
                }
              }
            }
            if (frameAtRun === rotoState.refFrame) {
              rotoState.maskImg = mImg;
              drawRotoCanvas();
            }
            if (onDone) onDone();
          };
          mImg.onerror = function () { if (onDone) onDone(); };
          mImg.src = "data:image/png;base64," + b64;
        } catch (eR) {
          if (onDone) onDone();
        }
      });

      if (!sent && onDone) onDone();
    }

    function captureRotoFrame(targetFrameIdx, keepKeyframes, onPreviewReady) {
      var hasIdx = (typeof targetFrameIdx === "number" && isFinite(targetFrameIdx) && targetFrameIdx >= 0);
      var jsxCall = hasIdx ? ("Aether.rotoCaptureFrame(" + Math.round(targetFrameIdx) + ")") : "Aether.rotoCaptureFrame(-1)";
      if (!hasIdx) setStatus("Capturing AE frame for Smart Brush...", "ok");

      runJSX(jsxCall, function (data) {
        if (!data || !data.path) { if (onPreviewReady) onPreviewReady(false); return; }
        var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
        var b64Url = "";
        if (req) {
          try {
            var fs = req("fs"), path = req("path"), os = req("os");
            var buf = fs.readFileSync(data.path);
            b64Url = "data:image/png;base64," + buf.toString("base64");
            cleanupTempPreviewFiles();
            var keepPng = path.join(os.tmpdir(), "aether_roto_ref_" + Date.now() + ".png");
            fs.writeFileSync(keepPng, buf);
            rotoState.frameTmpPath = keepPng;
            try { fs.unlinkSync(data.path); } catch (eU) {}
          } catch (eFs) {}
        }
        if (!b64Url) b64Url = decodeCapturedPngDataUrl(data.path);

        var img = new Image();
        img.onload = function () {
          rotoState.previewImg = img;
          if (!keepKeyframes) {
            rotoState.keyframes = {};
            rotoState.masksByFrame = {};
            rotoState.hasActiveLayer = false;
            sendServerCmd({ cmd: "reset" });
            syncRotoModeUI();
          }
          rotoState.refFrame = data.frameOffset || 0;
          rotoState.totalFrames = Math.max(1, data.totalFrames || 1);
          rotoState.compFps = data.compFps || 24;
          rotoState.maskImg = rotoState.masksByFrame[rotoState.refFrame] || null;
          rotoState.previewAspect = (data.width && data.height) ? (data.width / data.height) : (img.width / img.height || (16 / 9));
          syncBrushFrameUI();
          drawRotoCanvas();
          if (isAiModelCached("roto", "edgetam_dml") && (rotoState.precision !== "anime" || isAiModelCached("roto", "isnet_anime"))) {
            ensurePreviewServer();
          }
          if (getTotalPointsCount() > 0 && !rotoState.masksByFrame[rotoState.refFrame]) {
            runBrushMaskPreview(function () { if (onPreviewReady) onPreviewReady(true); });
          } else {
            if (onPreviewReady) onPreviewReady(true);
          }
          if (!hasIdx) setStatus("Scrub timeline & paint + Keep / - Remove strokes.", "ok");
        };
        img.onerror = function () {
          setStatus("Failed to load captured frame.", "error");
          if (onPreviewReady) onPreviewReady(false);
        };
        img.src = b64Url;
      }, function () { if (onPreviewReady) onPreviewReady(false); }, hasIdx);
    }

    function stepPropagateNext() {
      if (!rotoState.propagating) return;
      var total = Math.max(1, rotoState.totalFrames || 1);
      var nextIdx = rotoState.refFrame + 1;
      if (nextIdx >= total) {
        rotoState.propagating = false;
        if (rotoPropBtn) {
          rotoPropBtn.classList.remove("is-on");
          rotoPropBtn.textContent = "▶ TRACK";
        }
        setRotoProg(100, "TRACKED TO END OF LAYER (" + total + " FRAMES)");
        return;
      }
      setRotoProg((nextIdx / Math.max(1, total - 1)) * 100, "TRACKING FRAME " + nextIdx + " / " + (total - 1) + "...");
      captureRotoFrame(nextIdx, true, function (okCap) {
        if (!rotoState.propagating || !okCap) {
          rotoState.propagating = false;
          if (rotoPropBtn) {
            rotoPropBtn.classList.remove("is-on");
            rotoPropBtn.textContent = "▶ TRACK";
          }
          return;
        }
        rotoState.propTimer = setTimeout(stepPropagateNext, 25);
      });
    }

    function togglePropagate() {
      if (!rotoState.previewImg || getTotalPointsCount() < 1) {
        setStatus("Capture a frame and mark subject (+ Keep) first.", "warn");
        return;
      }
      rotoState.propagating = !rotoState.propagating;
      if (rotoPropBtn) {
        rotoPropBtn.classList.toggle("is-on", rotoState.propagating);
        rotoPropBtn.textContent = rotoState.propagating ? "⏸ PAUSE" : "▶ TRACK";
      }
      if (rotoState.propagating) stepPropagateNext();
      else clearTimeout(rotoState.propTimer);
    }

    function seekRotoFrame(nextIdx) {
      var total = Math.max(1, rotoState.totalFrames || 1);
      var clamped = Math.max(0, Math.min(total - 1, Math.round(nextIdx)));
      rotoState.refFrame = clamped;
      rotoState.maskImg = rotoState.masksByFrame[clamped] || null;
      syncBrushFrameUI();
      drawRotoCanvas();
      clearTimeout(rotoState.seekTimer);
      rotoState.seekTimer = setTimeout(function () {
        captureRotoFrame(clamped, true);
      }, 75);
    }

    bindModelDropdown(
      "roto-model-dd",
      "roto",
      ROTO_MODEL_GROUPS,
      "roto-status-txt",
      "aether_roto_model_v1",
      rotoState,
      "isnet_anime",
      function (info, persist) {
        rotoState.precision = (info.id === "isnet_anime") ? "anime" : "fast";
        if (persist) {
          rotoState.masksByFrame = {};
          rotoState.maskImg = null;
          drawRotoCanvas();
          if (rotoState.frameTmpPath && getTotalPointsCount() > 0) {
            runBrushMaskPreview();
          }
        }
      }
    );

    function resetRotoPreview() {
      clearTimeout(rotoState.propTimer);
      clearTimeout(rotoState.seekTimer);
      clearTimeout(rotoState.previewTimer);
      rotoState.propagating = false;
      if (rotoPropBtn) {
        rotoPropBtn.classList.remove("is-on");
        rotoPropBtn.textContent = "▶ TRACK";
      }
      rotoState.keyframes = {};
      rotoState.masksByFrame = {};
      rotoState.previewImg = null;
      rotoState.maskImg = null;
      rotoState.hasActiveLayer = false;
      stopPreviewServer();
      cleanupTempPreviewFiles();
      syncBrushFrameUI();
      drawRotoCanvas();
    }

    if (rotoDevSeg) {
      syncRotoDeviceSeg();
      rotoDevSeg.querySelectorAll(".band-btn").forEach(function (b) {
        b.addEventListener("click", function () {
          if (rotoState.running) return;
          var nextDev = (b.getAttribute("data-rdev") === "cpu") ? "cpu" : "gpu";
          if (nextDev !== rotoState.device) {
            rotoState.device = nextDev;
            writeStore("aether_roto_dev_v1", rotoState.device);
            stopPreviewServer();
          }
          syncRotoDeviceSeg();
          syncRotoModeUI();
        });
      });
    }

    if (rotoFmtSeg) {
      rotoFmtSeg.querySelectorAll(".band-btn").forEach(function (b) {
        b.addEventListener("click", function () {
          if (rotoState.running) return;
          rotoState.format = b.getAttribute("data-rfmt") || "rgba";
          rotoFmtSeg.querySelectorAll(".band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
        });
      });
    }

    if (rotoPolSeg) {
      rotoPolSeg.querySelectorAll(".band-btn").forEach(function (b) {
        b.addEventListener("click", function () {
          rotoState.polarity = parseInt(b.getAttribute("data-rpol"), 10) === 0 ? 0 : 1;
          rotoPolSeg.querySelectorAll(".band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
        });
      });
    }

    if (rotoTmBtn) {
      rotoTmBtn.addEventListener("click", function () {
        if (rotoState.running) return;
        rotoState.autoTrackMatte = !rotoState.autoTrackMatte;
        rotoTmBtn.classList.toggle("is-on", rotoState.autoTrackMatte);
      });
    }

    if (rotoPropBtn) rotoPropBtn.addEventListener("click", togglePropagate);

    if (rotoViewBtn) {
      rotoViewBtn.addEventListener("click", function () {
        rotoState.cutoutView = !rotoState.cutoutView;
        rotoViewBtn.classList.toggle("is-on", rotoState.cutoutView);
        drawRotoCanvas();
      });
    }

    if (rotoLiveBtn) {
      rotoLiveBtn.addEventListener("click", function () {
        rotoState.livePreview = !rotoState.livePreview;
        rotoLiveBtn.classList.toggle("is-on", rotoState.livePreview);
        if (rotoState.livePreview && getTotalPointsCount() > 0) scheduleBrushPreview();
      });
    }

    if (rotoCapBtn) rotoCapBtn.addEventListener("click", function () {
      captureRotoFrame(-1, false);
    });
    if (rotoRefBtn) rotoRefBtn.addEventListener("click", function () { captureRotoFrame(-1, true); });

    if (rotoClrBtn) {
      rotoClrBtn.title = "Reset preview & free GPU memory";
      rotoClrBtn.addEventListener("click", function () {
        resetRotoPreview();
        syncRotoModeUI();
      });
    }

    if (rotoUndoBtn) {
      rotoUndoBtn.addEventListener("click", function () {
        var cur = getCurrentStrokes();
        if (!cur.length) return;
        var lastSid = cur[cur.length - 1].strokeId;
        var next = cur.filter(function (s) { return s.strokeId !== lastSid; });
        setCurrentStrokes(next);
        if (!next.length) {
          delete rotoState.masksByFrame[rotoState.refFrame];
          rotoState.maskImg = null;
        }
        syncBrushFrameUI();
        drawRotoCanvas();
        if (next.length) scheduleBrushPreview();
      });
    }

    if (rotoTlPrevBtn) {
      rotoTlPrevBtn.addEventListener("click", function () { seekRotoFrame(rotoState.refFrame - 1); });
    }
    if (rotoTlNextBtn) {
      rotoTlNextBtn.addEventListener("click", function () { seekRotoFrame(rotoState.refFrame + 1); });
    }
    if (rotoTlTrack) {
      function frameFromScrubEvent(ev) {
        var r = rotoTlTrack.getBoundingClientRect();
        var frac = Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width)));
        return Math.round(frac * Math.max(0, (rotoState.totalFrames || 1) - 1));
      }
      rotoTlTrack.addEventListener("pointerdown", function (e) {
        rotoState.scrubbing = true;
        if (rotoTlTrack.setPointerCapture && e.pointerId !== undefined) {
          try { rotoTlTrack.setPointerCapture(e.pointerId); } catch (eC) {}
        }
        seekRotoFrame(frameFromScrubEvent(e));
      });
      window.addEventListener("pointermove", function (e) {
        if (!rotoState.scrubbing) return;
        seekRotoFrame(frameFromScrubEvent(e));
      });
      window.addEventListener("pointerup", function () {
        rotoState.scrubbing = false;
      });
      rotoTlTrack.addEventListener("keydown", function (e) {
        if (e.key === "ArrowLeft") { e.preventDefault(); seekRotoFrame(rotoState.refFrame - (e.shiftKey ? 5 : 1)); }
        else if (e.key === "ArrowRight") { e.preventDefault(); seekRotoFrame(rotoState.refFrame + (e.shiftKey ? 5 : 1)); }
        else if (e.key === " ") { e.preventDefault(); togglePropagate(); }
      });
    }

    if (rotoCanvas) {
      function rotoNormPt(ev) {
        var r = rotoCanvas.getBoundingClientRect();
        return {
          x: Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width))),
          y: Math.max(0, Math.min(1, (ev.clientY - r.top) / Math.max(1, r.height)))
        };
      }

      rotoCanvas.addEventListener("contextmenu", function (e) { e.preventDefault(); });
      rotoCanvas.addEventListener("pointerdown", function (e) {
        if (!rotoState.previewImg) return;
        if (rotoState.propagating) togglePropagate();
        rotoState.painting = true;
        rotoState.curPol = (e.button === 2) ? 0 : rotoState.polarity;
        rotoState.curStrokeId = ++rotoState.strokeSeq;
        var pt = rotoNormPt(e);
        var cur = getCurrentStrokes().slice();
        cur.push({ x: pt.x, y: pt.y, label: rotoState.curPol, strokeId: rotoState.curStrokeId });
        setCurrentStrokes(cur);
        syncBrushFrameUI();
        drawRotoCanvas();
      });

      window.addEventListener("pointermove", function (e) {
        if (!rotoState.painting) return;
        var pt = rotoNormPt(e);
        var cur = getCurrentStrokes().slice();
        var last = cur[cur.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.022) {
          cur.push({ x: pt.x, y: pt.y, label: rotoState.curPol, strokeId: rotoState.curStrokeId });
          setCurrentStrokes(cur);
          syncBrushFrameUI();
          drawRotoCanvas();
        }
      });

      window.addEventListener("pointerup", function () {
        if (!rotoState.painting) return;
        rotoState.painting = false;
        scheduleBrushPreview();
      });
    }

    rotoRunBtn.addEventListener("click", function () {
      if (rotoState.running) {
        rotoState.aborted = true;
        if (rotoState.proc) { try { rotoState.proc.kill(); } catch (eK) {} }
        setRotoProg(0, "STOPPING SMART ROTO...");
        return;
      }

      if (rotoState.mode === "brush" && getTotalPointsCount() < 1) {
        setStatus("Capture an AE frame and paint at least one + Keep stroke first.", "warn");
        return;
      }

      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!req) { setStatus("CEP Node.js is required.", "error"); return; }
      var fs = req("fs"), path = req("path"), os = req("os"), cp = req("child_process");

      var pyExe = window.AetherCore ? window.AetherCore.findPythonExe() : "";
      var scriptPath = window.AetherCore ? window.AetherCore.findHostScript("roto_ai.py") : "";
      if (!pyExe || !scriptPath) {
        setStatus("Aether Core Python / roto_ai.py not found.", "error");
        return;
      }

      rotoState.aborted = false;
      rotoState.proc = null;
      stopPreviewServer();
      setRotoRunning(true);
      setRotoProg(2, "INSPECTING SELECTED CLIP...");

      runJSX("Aether.interpGetTargetLayer()", function (info) {
        if (!info || rotoState.aborted) {
          setRotoRunning(false);
          setRotoProg(0, rotoState.aborted ? "STOPPED" : "READY · SELECT VIDEO CLIPS");
          return;
        }

        var baseName = String(info.name || "Clip").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "_");
        var suffix = rotoState.format === "luma" ? "_RotoMatte_" : "_RotoRGBA_";
        var fileName = baseName + suffix + Date.now() + ".mov";
        var baseProjDir = info.projectDir || (info.path ? path.dirname(info.path) : os.tmpdir());
        var outDirs = (window.AetherCore && typeof window.AetherCore.ensureProjectOutputDirs === "function")
          ? window.AetherCore.ensureProjectOutputDirs(baseProjDir, os.tmpdir())
          : null;
        var outDir = (outDirs && outDirs.rotoDir) || (info.path ? path.dirname(info.path) : path.join(os.tmpdir(), "Aether_Roto"));
        try { if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true }); } catch (eM) {
          outDir = path.join(os.tmpdir(), "Aether_Roto");
          if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
        }
        var outPath = path.join(outDir, fileName);
        var preRenderPath = "";

        function cleanupPre() {
          if (!preRenderPath) return;
          try { if (fs.existsSync(preRenderPath)) fs.unlinkSync(preRenderPath); } catch (eRm) {}
        }

        function launchRotoWorker(preRes) {
          if (rotoState.aborted) {
            cleanupPre();
            setRotoRunning(false);
            setRotoProg(0, "STOPPED");
            return;
          }
          var cleanKfs = {};
          Object.keys(rotoState.keyframes).forEach(function (k) {
            var arr = rotoState.keyframes[k];
            if (Array.isArray(arr) && arr.length) {
              cleanKfs[k] = arr.map(function (s) { return { x: s.x, y: s.y, label: s.label }; });
            }
          });
          var args = [
            scriptPath,
            "--op", "video",
            "--mode", rotoState.mode,
            "--precision", rotoState.precision,
            "--format", rotoState.format,
            "--device", rotoState.device,
            "--input", preRenderPath,
            "--output", outPath,
            "--src-fps", String((preRes && preRes.fps) || info.compFps || info.srcFps),
            "--width", String((preRes && preRes.width) || info.width),
            "--height", String((preRes && preRes.height) || info.height),
            "--ref-frame", String(rotoState.refFrame || 0),
            "--keyframes-json", JSON.stringify(cleanKfs),
            "--start", "0",
            "--dur", String((preRes && preRes.dur) || info.srcDur)
          ];

          var spawnOpts = { windowsHide: true };
          if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
            spawnOpts.env = window.AetherCore.getSpawnEnv();
          }
          var child = cp.spawn(pyExe, args, spawnOpts);
          rotoState.proc = child;
          var buf = "", errLog = "";

          child.stdout.on("data", function (chunk) {
            buf += chunk.toString("utf8");
            var lines = buf.split(/\r?\n/);
            buf = lines.pop();
            for (var i = 0; i < lines.length; i++) {
              var m = /^PROGRESS:(\d+):(.+)$/.exec(lines[i].trim());
              if (m) {
                var p = parseInt(m[1], 10);
                var uiRotoP = Math.min(97, Math.round(18 + p * 0.79));
                setRotoProg(uiRotoP, m[2]);
                if (window.AetherQueue) window.AetherQueue.trackExternalProgress("roto", uiRotoP, m[2], m[2]);
                if (/DOWNLOADING/i.test(m[2])) {
                  showRotoDlProgress(p, m[2]);
                } else {
                  hideRotoDlModal();
                }
              }
            }
          });
          child.stderr.on("data", function (chunk) { errLog += chunk.toString("utf8"); });
          child.on("error", function (err) {
            rotoState.proc = null;
            cleanupPre();
            setRotoRunning(false);
            setRotoProg(0, "SPAWN FAILED");
            setStatus("Smart Roto spawn failed: " + (err && err.message ? err.message : err), "error");
          });
          child.on("close", function (code) {
            rotoState.proc = null;
            cleanupPre();
            refreshAllAiModelCaches();
            if (rotoState.aborted) {
              try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch (eRm) {}
              setRotoRunning(false);
              setRotoProg(0, "STOPPED");
              return;
            }
            if (code !== 0 || !fs.existsSync(outPath)) {
              var lines = errLog.trim().split(/\r?\n/).filter(function (l) { return l.trim(); });
              var msg = lines.slice(-1)[0] || ("Smart Roto failed (exit " + code + ")");
              setRotoRunning(false);
              setRotoProg(0, msg.slice(0, 72));
              setStatus(msg, "error");
              return;
            }

            setRotoProg(98, "LOADING ROTO LAYER ONTO TIMELINE...");
            var escPath = outPath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
            runJSX(
              'Aether.importRotoClip("' + escPath + '", ' + info.layerIndex + ', "' + rotoState.format + '", ' + rotoState.autoTrackMatte + ')',
              function (impRes) {
                resetRotoPreview();
                setRotoRunning(false);
                var updated = Boolean(impRes && impRes.updated);
                setRotoProg(100, updated
                  ? "TIMELINE ROTO LAYER UPDATED IN-PLACE"
                  : (rotoState.autoTrackMatte ? "ROTO LAYER + TRACK MATTE ADDED" : "ROTO LAYER ADDED ABOVE SOURCE"));
              },
              function (errImp) {
                setRotoRunning(false);
                setRotoProg(0, errImp || "IMPORT FAILED");
              }
            );
          });
        }

        var preDir = (outDirs && outDirs.preRendersDir) || os.tmpdir();
        try { if (!fs.existsSync(preDir)) fs.mkdirSync(preDir, { recursive: true }); } catch (eMk) {}
        var escPreDir = preDir.replace(/\\/g, "/").replace(/"/g, '\\"');
        var safeHint = String(info.name || "Roto").replace(/[^a-zA-Z0-9._-]+/g, "_");
        setRotoProg(6, "PRE-RENDERING LAYER IN AE...");
        runJSX(
          'Aether.preRenderLayer("' + escPreDir + '", ' + info.layerIndex + ', "Roto_' + safeHint + '")',
          function (preRes) {
            if (!preRes || !preRes.path || rotoState.aborted) {
              if (preRes && preRes.path) { preRenderPath = preRes.path; cleanupPre(); }
              setRotoRunning(false);
              setRotoProg(0, rotoState.aborted ? "STOPPED" : "AE PRE-RENDER FAILED");
              return;
            }
            preRenderPath = preRes.path;
            setRotoProg(18, "PRE-RENDER READY · STARTING SMART ROTO...");
            launchRotoWorker(preRes);
          },
          function (errPre) {
            cleanupPre();
            setRotoRunning(false);
            setRotoProg(0, errPre || "PRE-RENDER FAILED");
          },
          true
        );
      }, function (errMsg) {
        setRotoRunning(false);
        setRotoProg(0, errMsg || "SELECT A VIDEO OR PRECOMP LAYER");
      });
    });

    window.addEventListener("beforeunload", function () {
      stopPreviewServer();
      cleanupTempPreviewFiles();
    });
    syncRotoModeUI();
  })();

  interpRunBtn.addEventListener("click", function () {
    if (interp.running) {
      interp.abort();
      setInterpProgress(0, "STOPPING RIFE ENGINE...");
      return;
    }
    setInterpProgress(2, "INSPECTING SELECTED CLIP(S)...");
    var reqR = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    var fsR = reqR ? reqR("fs") : null;
    var osR = reqR ? reqR("os") : null;

    function preRenderInterpClip(clipInfo) {
      return new Promise(function (resolve, reject) {
        var outDirs = interp._resolveOutputDirs(clipInfo);
        var preDir = (outDirs && outDirs.preRendersDir) || (osR ? osR.tmpdir() : "");
        try { if (fsR && preDir && !fsR.existsSync(preDir)) fsR.mkdirSync(preDir, { recursive: true }); } catch (eMk) {}
        var escPreDir = String(preDir).replace(/\\/g, "/").replace(/"/g, '\\"');
        var safeHint = String(clipInfo.name || "RIFE").replace(/[^a-zA-Z0-9._-]+/g, "_");
        runJSX(
          'Aether.preRenderLayer("' + escPreDir + '", ' + clipInfo.layerIndex + ', "RIFE_' + safeHint + '")',
          function (preRes) {
            if (!preRes || !preRes.path) reject(new Error("AE pre-render failed"));
            else resolve(preRes);
          },
          function (preErr) { reject(new Error(preErr || "Pre-render failed")); },
          true
        );
      });
    }

    runJSX("Aether.interpGetTargetLayers()", async function (res) {
      var layers = (res && Array.isArray(res.layers)) ? res.layers : [];
      if (!layers.length) {
        setInterpProgress(0, "SELECT A VIDEO OR PRECOMP LAYER");
        return;
      }
      for (var li = 0; li < layers.length; li++) {
        var clipInfo = layers[li];
        try {
          if (!interp.running) setInterpProgress(Math.round(((li + 0.5) / layers.length) * 15), "PRE-RENDERING " + (li + 1) + "/" + layers.length + " IN AE...");
          var preRes = await preRenderInterpClip(clipInfo);
          var runOneInterp = (function (cInfo, pRes) {
            return function (qid) {
              return new Promise(function (resolve, reject) {
                setInterpRunning(true);
                interp.start(
                  function (pct, txt) {
                    setInterpProgress(pct, txt);
                    if (qid && window.AetherQueue) {
                      window.AetherQueue.setProgress(qid, pct, txt);
                      if (txt) window.AetherQueue.addLog(qid, txt);
                    }
                  },
                  function (outPath, data) {
                    setInterpRunning(false);
                    if (qid && window.AetherQueue && outPath) window.AetherQueue.setOutputPath(qid, outPath);
                    setStatus("Interpolated " + interp.mult + "X (" + (data && data.fps ? data.fps + " fps" : interp.format.toUpperCase()) + ") added.", "ok");
                    resolve(outPath);
                  },
                  function (errMsg) {
                    setInterpRunning(false);
                    setInterpProgress(0, errMsg === "STOPPED" ? "STOPPED BY USER" : ("ERROR · " + (errMsg || "FAILED").toUpperCase()));
                    setStatus(errMsg === "STOPPED" ? "Interpolation stopped." : (errMsg || "Interpolation failed."), errMsg === "STOPPED" ? "warn" : "error");
                    reject(new Error(errMsg || "Interpolation failed"));
                  },
                  cInfo,
                  pRes
                );
              });
            };
          })(clipInfo, preRes);

          if (window.AetherQueue) {
            (function (pRes) {
              window.AetherQueue.enqueue({
                tool: "INTERPOLATION",
                label: (clipInfo.name || "Clip") + " (" + interp.mult + "x)",
                run: runOneInterp,
                cancel: function () {
                  interp.abort();
                  try { if (fsR && pRes && pRes.path && fsR.existsSync(pRes.path)) fsR.unlinkSync(pRes.path); } catch (eCl) {}
                }
              });
            })(preRes);
          } else {
            await runOneInterp(0);
          }
        } catch (ePre) {
          setStatus("Pre-render failed for " + (clipInfo.name || "clip") + ": " + ((ePre && ePre.message) || ePre), "warn");
        }
      }
    }, function (errMsg) {
      setInterpProgress(0, errMsg || "SELECT A VIDEO OR PRECOMP LAYER");
    });
  });

  // ==================== A.I TOOLS (BEAT MARKERS, VOICE ISOLATION, INTERP, DEAD FRAME) ====================
  var audio = new AetherAudio(document.getElementById("audio-wave-canvas"), {
    onPlayState: function (playing) {
      document.getElementById("btn-aud-play").textContent = playing ? "■" : "▶";
    }
  });
  var vocalWaveCanvas = document.getElementById("vocal-wave-canvas");
  if (vocalWaveCanvas && audio.addCanvas) audio.addCanvas(vocalWaveCanvas);

  function refreshBeatBadge() {
    document.getElementById("beat-count-badge").textContent = audio.beats.length + " BEATS";
    if (audio.origBuffer && audio.beats.length > 1) {
      var bpm = Math.round((audio.beats.length / audio.origBuffer.duration) * 60);
      document.getElementById("audio-bpm-readout").textContent = "~" + bpm + " BPM";
    }
  }

  document.getElementById("btn-audio-load").addEventListener("click", function () {
    runJSX("Aether.getSelectedAudioInfo()", function (info) {
      if (!info) return;
      document.getElementById("audio-track-name").textContent = info.name;
      var vocalTrackEl = document.getElementById("vocal-track-name");
      if (vocalTrackEl) vocalTrackEl.textContent = info.name;
      audio.loadFromFile(
        info,
        function (beatCount) {
          refreshBeatBadge();
          setStatus("Loaded " + info.name + " (" + beatCount + " beats)", "ok");
        },
        function (msg) {
          setStatus(msg, "warn");
        }
      );
    });
  });

  document.getElementById("beat-sens").addEventListener("input", function (e) {
    audio.sensitivity = parseInt(e.target.value, 10);
    document.getElementById("beat-sens-val").textContent = audio.sensitivity + "%";
    if (audio.origBuffer) {
      audio.detectBeats();
      refreshBeatBadge();
    }
  });

  document.querySelectorAll("[data-band]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      audio.band = btn.getAttribute("data-band");
      document.querySelectorAll("[data-band]").forEach(function (b) { b.classList.toggle("active", b === btn); });
      if (audio.origBuffer) {
        audio.detectBeats();
        refreshBeatBadge();
      }
    });
  });

  document.getElementById("btn-add-beats").addEventListener("click", function () {
    setStatus("Analyzing audio transients via After Effects...", "ok");
    runJSX("Aether.addBeatMarkersNative(" + audio.sensitivity + ")", function (data) {
      if (!data) return;
      if (data.layerName) document.getElementById("audio-track-name").textContent = data.layerName;
      if (data.beats && data.beats.length) {
        audio.beats = data.beats;
        if (!audio.origBuffer && data.duration > 0) {
          audio.nativeDuration = data.duration;
        }
        audio.draw();
        document.getElementById("beat-count-badge").textContent = data.beats.length + " BEATS";
        var dur = audio.origBuffer ? audio.origBuffer.duration : data.duration;
        if (dur > 0 && data.beats.length > 1) {
          var bpm = Math.round((data.beats.length / dur) * 60);
          document.getElementById("audio-bpm-readout").textContent = "~" + bpm + " BPM";
        }
      } else {
        document.getElementById("beat-count-badge").textContent = "0 BEATS";
      }
    });
  });

  document.getElementById("btn-snap-beats").addEventListener("click", function () {
    runJSX("Aether.snapLayersToBeats()");
  });

  document.getElementById("btn-seq-beats").addEventListener("click", function () {
    runJSX("Aether.sequenceLayersToBeats()");
  });

  document.querySelectorAll("[data-vmode]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      audio.vocalMode = btn.getAttribute("data-vmode");
      document.querySelectorAll("[data-vmode]").forEach(function (b) { b.classList.toggle("active", b === btn); });
    });
  });

  document.getElementById("btn-aud-orig").addEventListener("click", function () {
    audio.auditionMode = "orig";
    document.getElementById("btn-aud-orig").classList.add("active");
    document.getElementById("btn-aud-vocal").classList.remove("active");
    var vr = document.getElementById("vocal-mode-readout");
    if (vr) vr.textContent = "ORIG";
  });
  document.getElementById("btn-aud-vocal").addEventListener("click", function () {
    audio.auditionMode = "vocal";
    document.getElementById("btn-aud-vocal").classList.add("active");
    document.getElementById("btn-aud-orig").classList.remove("active");
    var vr = document.getElementById("vocal-mode-readout");
    if (vr) vr.textContent = "VOCAL";
  });
  document.getElementById("btn-aud-play").addEventListener("click", function () {
    var playing = audio.togglePreview();
    document.getElementById("btn-aud-play").textContent = playing ? "■" : "▶";
  });

  var vocalRunning = false;
  document.getElementById("btn-isolate-vocals").addEventListener("click", function () {
    if (vocalRunning) return;
    var vStatus = document.getElementById("vocal-status-txt");
    var vPct = document.getElementById("vocal-pct-txt");
    var vFill = document.getElementById("vocal-prog-fill");
    var vBtnLbl = document.getElementById("vocal-btn-lbl");

    function setVP(pct, txt) {
      vStatus.textContent = txt;
      vPct.textContent = pct + "%";
      vFill.style.width = pct + "%";
    }

    function runIsolation() {
      vocalRunning = true;
      setPerfAiBusy("vocal", true);
      vBtnLbl.textContent = "ISOLATING...";
      audio.isolateVocals(
        setVP,
        function (wavPath) {
          vocalRunning = false;
          setPerfAiBusy("vocal", false);
          vBtnLbl.textContent = "ISOLATE VOCALS";
          var lyrIdx = audio.sourceInfo ? audio.sourceInfo.layerIndex : 0;
          runJSX('Aether.importIsolatedAudio("' + esc(wavPath) + '", ' + lyrIdx + ")");
        },
        function (err) {
          vocalRunning = false;
          setPerfAiBusy("vocal", false);
          vBtnLbl.textContent = "ISOLATE VOCALS";
          setVP(0, "ERROR");
          setStatus(err, "warn");
        }
      );
    }

    if (!audio.origBuffer) {
      runJSX("Aether.getSelectedAudioInfo()", function (info) {
        if (!info) return;
        document.getElementById("audio-track-name").textContent = info.name;
        audio.loadFromFile(info, function () { refreshBeatBadge(); runIsolation(); }, function (m) { setStatus(m, "warn"); });
      });
    } else {
      runIsolation();
    }
  });

  // ==================== PROJECT TAB ====================
  function parseTimecodeSec(val) {
    if (val === null || val === undefined) return null;
    var s = String(val).trim().replace(/(?:sec|s)$/i, "").trim();
    if (!s || /^(full|none|null|end)$/i.test(s)) return null;
    if (s.indexOf(":") !== -1) {
      var parts = s.split(":");
      var nums = [];
      for (var i = 0; i < parts.length; i++) {
        var n = Number(parts[i]);
        if (!isFinite(n)) return null;
        nums.push(n);
      }
      if (nums.length === 2) return nums[0] * 60 + nums[1];
      if (nums.length === 3) return nums[0] * 3600 + nums[1] * 60 + nums[2];
      return null;
    }
    var single = Number(s);
    return isFinite(single) ? single : null;
  }

  var compState = {
    loaded: false,
    id: 0,
    layers: 0,
    projLayers: null,
    name: "",
    width: 0,
    height: 0,
    fps: 0,
    duration: 0,
    fxDisabled: false,
    motionBlur: false,
    bgColor: "#000000",
    subjectROI: null,
    subjectTargets: null
  };
  var compWatchTimer = null;
  var compWatchInFlight = false;
  var compWatchPendingKick = false;

  var compNameIn = document.getElementById("comp-name");
  var compWIn = document.getElementById("comp-w-in");
  var compHIn = document.getElementById("comp-h-in");
  var compFpsIn = document.getElementById("comp-fps-in");
  var compDurIn = document.getElementById("comp-dur-in");
  var compLyrBadge = document.getElementById("comp-lyr");
  var compProjLyrBadge = document.getElementById("comp-proj-lyr");
  var compBgIn = document.getElementById("comp-bg-in");
  var compMbBtn = document.getElementById("btn-comp-mb");
  var compToggleFxBtn = document.getElementById("btn-toggle-fx");
  var compToggleFxLbl = document.getElementById("btn-toggle-fx-lbl");
  var compSubjBtn = document.getElementById("btn-comp-subject");
  var compSubjLbl = document.getElementById("comp-subj-lbl");
  var compSubjRefresh = document.getElementById("btn-comp-subj-refresh");
  var compSubjClr = document.getElementById("btn-comp-subj-clr");
  var compRoiWrap = document.getElementById("comp-roi-wrap");
  var compRoiCanvas = document.getElementById("comp-roi-canvas");
  var compRoiHint = document.getElementById("comp-roi-hint");

  var compPreviewImg = null;
  var compPreviewAspect = 16 / 9;
  var compSnapMeta = null;
  var compDragStart = null;
  var compDragCur = null;

  function drawCompSubjectPreview() {
    drawSubjectPreviewCanvas(compRoiCanvas, compRoiWrap, compPreviewImg, compPreviewAspect, compDragCur || compState.subjectROI, true);
  }

  function syncCompSubjectUI() {
    if (!compSubjBtn) return;
    var locked = Boolean(compState.subjectTargets && compState.subjectTargets.length);
    var isOpen = compRoiWrap && compRoiWrap.style.display !== "none";
    compSubjBtn.classList.toggle("is-on", locked || isOpen);
    if (compSubjRefresh) compSubjRefresh.style.display = isOpen ? "" : "none";
    if (compSubjClr) compSubjClr.style.display = (locked || isOpen) ? "" : "none";
    if (locked) {
      if (compSubjLbl) compSubjLbl.textContent = "SUBJECT CENTER LOCKED";
      if (compRoiHint) compRoiHint.textContent = "Subject locked & centered · Re-drag to adjust · ✕ to unlock";
    } else if (isOpen) {
      if (compSubjLbl) compSubjLbl.textContent = "CLICK OR DRAG SUBJECT";
      if (compRoiHint) compRoiHint.textContent = "Click subject or drag box to lock center · ✕ to cancel";
    } else {
      if (compSubjLbl) compSubjLbl.textContent = "LOCK SUBJECT (COMP CENTER)";
    }
  }

  function computeCompSubjectTargets(box) {
    if (!compSnapMeta || !compSnapMeta.snapLayers || !compSnapMeta.snapLayers.length) return [];
    var cx = ((box.x0 + box.x1) * 0.5) * (compSnapMeta.width || 1920);
    var cy = ((box.y0 + box.y1) * 0.5) * (compSnapMeta.height || 1080);
    var out = [];
    for (var i = 0; i < compSnapMeta.snapLayers.length; i++) {
      var L = compSnapMeta.snapLayers[i];
      var det = L.ax * L.by - L.bx * L.ay;
      if (Math.abs(det) < 1e-8 || !L.w || !L.h) continue;
      var dx = cx - L.p0x;
      var dy = cy - L.p0y;
      var lx = (L.by * dx - L.bx * dy) / det;
      var ly = (-L.ay * dx + L.ax * dy) / det;
      out.push({
        index: L.index,
        name: L.name,
        u: (lx - L.left) / L.w,
        v: (ly - L.top) / L.h
      });
    }
    return out;
  }

  function captureCompSubjectFrame() {
    setStatus("Capturing composition preview...", "ok");
    runJSX("Aether.compCaptureFrame()", function (data) {
      if (!data || !data.path) return;
      var srcUrl = decodeCapturedPngDataUrl(data.path);
      var img = new Image();
      img.onload = function () {
        compPreviewImg = img;
        compPreviewAspect = (data.width && data.height) ? (data.width / data.height) : (img.width / img.height || (16 / 9));
        compSnapMeta = {
          width: Number(data.width) || 1920,
          height: Number(data.height) || 1080,
          snapLayers: data.snapLayers || []
        };
        if (compRoiWrap) compRoiWrap.style.display = "";
        syncCompSubjectUI();
        drawCompSubjectPreview();
        setStatus("Click or drag a box over your subject to lock comp center.", "ok");
      };
      img.onerror = function () {
        setStatus("Failed to decode captured comp frame.", "error");
      };
      img.src = srcUrl;
    });
  }

  function compCanvasNorm(e) {
    var r = compRoiCanvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)))
    };
  }

  if (compRoiCanvas) {
    compRoiCanvas.addEventListener("pointerdown", function (e) {
      compDragStart = compCanvasNorm(e);
      compDragCur = { x0: compDragStart.x, y0: compDragStart.y, x1: compDragStart.x, y1: compDragStart.y };
      try {
        if (compRoiCanvas.setPointerCapture && e.pointerId !== undefined) {
          compRoiCanvas.setPointerCapture(e.pointerId);
        }
      } catch (eCap) {}
    });

    window.addEventListener("pointermove", function (e) {
      if (!compDragStart) return;
      var p = compCanvasNorm(e);
      compDragCur = { x0: compDragStart.x, y0: compDragStart.y, x1: p.x, y1: p.y };
      drawCompSubjectPreview();
    });

    window.addEventListener("pointerup", function () {
      if (!compDragStart) return;
      var dx = Math.abs(compDragCur.x1 - compDragCur.x0);
      var dy = Math.abs(compDragCur.y1 - compDragCur.y0);
      var box = (dx < 0.03 && dy < 0.03)
        ? detectSubjectBoxFromClick(compPreviewImg, compDragStart.x, compDragStart.y)
        : {
            x0: Math.max(0, Math.min(compDragCur.x0, compDragCur.x1)),
            y0: Math.max(0, Math.min(compDragCur.y0, compDragCur.y1)),
            x1: Math.min(1, Math.max(compDragCur.x0, compDragCur.x1)),
            y1: Math.min(1, Math.max(compDragCur.y0, compDragCur.y1))
          };
      compDragStart = null;
      compDragCur = null;
      compState.subjectROI = box;
      compState.subjectTargets = computeCompSubjectTargets(box);
      syncCompSubjectUI();
      drawCompSubjectPreview();
      if (compState.subjectTargets && compState.subjectTargets.length) {
        runJSX('Aether.centerCompSubject("' + esc(JSON.stringify(compState.subjectTargets)) + '")', function (d) {
          if (d) renderCompInfo(d);
        });
      }
    });

    compRoiCanvas.addEventListener("dblclick", function () {
      compState.subjectROI = null;
      compState.subjectTargets = null;
      syncCompSubjectUI();
      drawCompSubjectPreview();
      setStatus("Subject center unlocked.", "ok");
    });
  }

  if (compSubjBtn) {
    compSubjBtn.addEventListener("click", function () {
      if (!compRoiWrap || compRoiWrap.style.display === "none") {
        captureCompSubjectFrame();
      } else {
        compRoiWrap.style.display = "none";
        syncCompSubjectUI();
      }
    });
  }
  if (compSubjRefresh) {
    compSubjRefresh.addEventListener("click", function () { captureCompSubjectFrame(); });
  }
  if (compSubjClr) {
    compSubjClr.addEventListener("click", function () {
      compState.subjectROI = null;
      compState.subjectTargets = null;
      compDragStart = null;
      compDragCur = null;
      compPreviewImg = null;
      compSnapMeta = null;
      if (compRoiWrap) compRoiWrap.style.display = "none";
      if (compRoiCanvas && compRoiCanvas.width) {
        var ctx = compRoiCanvas.getContext("2d");
        if (ctx) ctx.clearRect(0, 0, compRoiCanvas.width, compRoiCanvas.height);
      }
      syncCompSubjectUI();
      setStatus("Subject center unlocked.", "ok");
    });
  }

  function syncToggleFxBtn() {
    if (!compToggleFxBtn) return;
    var dis = Boolean(compState.fxDisabled);
    compToggleFxBtn.classList.toggle("is-disabled-fx", dis);
    if (compToggleFxLbl) compToggleFxLbl.textContent = dis ? "Enable FX" : "Disable FX";
  }

  function setInputIfIdle(inputEl, valueStr, force) {
    if (!inputEl) return;
    if (force || document.activeElement !== inputEl) {
      if (inputEl.value !== valueStr) inputEl.value = valueStr;
    }
  }

  function syncLyrBadges() {
    var activeTxt = compState.loaded ? (compState.layers + "L") : "NO COMP";
    if (compLyrBadge && compLyrBadge.textContent !== activeTxt) {
      compLyrBadge.textContent = activeTxt;
    }
    if (compLyrBadge) {
      compLyrBadge.title = compState.loaded
        ? (compState.layers + " layer(s) in active composition")
        : "No active composition selected";
    }
    var hasProj = compState.projLayers !== null && compState.projLayers !== undefined;
    var projTxt = hasProj ? (compState.projLayers + "T") : "—T";
    if (compProjLyrBadge && compProjLyrBadge.textContent !== projTxt) {
      compProjLyrBadge.textContent = projTxt;
    }
    if (compProjLyrBadge) {
      compProjLyrBadge.title = hasProj
        ? (compState.projLayers + " total layer(s) across all compositions in project")
        : "Total layers across all compositions in project";
    }
  }

  function renderCompInfo(d, forceInputs) {
    if (!d) {
      compState.loaded = false;
      compState.id = 0;
      compState.layers = 0;
      compState.fxDisabled = false;
      syncLyrBadges();
      setInputIfIdle(compNameIn, "", true);
      setInputIfIdle(compWIn, "", true);
      setInputIfIdle(compHIn, "", true);
      setInputIfIdle(compFpsIn, "", true);
      setInputIfIdle(compDurIn, "", true);
      syncToggleFxBtn();
      return;
    }
    compState.loaded = true;
    compState.id = Number(d.id) || 0;
    compState.layers = d.layers !== undefined ? (Number(d.layers) || 0) : compState.layers;
    if (d.projLayers !== undefined) compState.projLayers = Number(d.projLayers) || 0;
    compState.name = String(d.name || "");
    compState.width = Number(d.width) || 1920;
    compState.height = Number(d.height) || 1080;
    compState.fps = Number(d.fps) || 30;
    compState.duration = parseFloat(d.duration) || 10;
    if (d.fxDisabled !== undefined) compState.fxDisabled = Boolean(d.fxDisabled);
    compState.motionBlur = Boolean(d.motionBlur);
    compState.bgColor = d.bgColor || "#000000";

    setInputIfIdle(compNameIn, compState.name, forceInputs);
    setInputIfIdle(compWIn, String(compState.width), forceInputs);
    setInputIfIdle(compHIn, String(compState.height), forceInputs);
    setInputIfIdle(compFpsIn, String(compState.fps), forceInputs);
    setInputIfIdle(compDurIn, compState.duration.toFixed(2) + "s", forceInputs);
    syncLyrBadges();
    if (document.activeElement !== compBgIn && compBgIn.value !== compState.bgColor) {
      compBgIn.value = compState.bgColor;
    }
    compMbBtn.classList.toggle("is-on", compState.motionBlur);
    syncToggleFxBtn();

    document.querySelectorAll("#comp-res-presets .band-btn").forEach(function (b) {
      var cw = Number(b.getAttribute("data-cw"));
      var ch = Number(b.getAttribute("data-ch"));
      b.classList.toggle("active", cw === compState.width && ch === compState.height);
    });
    document.querySelectorAll("#comp-fps-presets .comp-mini-btn").forEach(function (b) {
      var fp = parseFloat(b.getAttribute("data-fps"));
      b.classList.toggle("active", Math.abs(fp - compState.fps) < 0.05);
    });
  }

  function refreshCompInfo(silent) {
    runJSX("Aether.getCompInfo()", function (d) {
      if (d) renderCompInfo(d);
    }, function (msg) {
      if (!silent || msg === "No active composition.") renderCompInfo(null);
    }, Boolean(silent));
  }

  var compWatchIdleMs = 450;

  function isCompToolsVisible() {
    if (typeof document !== "undefined" && document.hidden) return false;
    if (isAnyAiBusy()) return false;
    var toolsEl = document.getElementById("proj-view-tools");
    return state.activeTab === "project" && Boolean(toolsEl && toolsEl.classList.contains("active"));
  }

  function scheduleCompWatch(delayMs) {
    if (compWatchTimer) {
      clearTimeout(compWatchTimer);
      compWatchTimer = null;
    }
    if (!isCompToolsVisible()) return;
    compWatchTimer = setTimeout(pollCompWatch, delayMs !== undefined ? delayMs : compWatchIdleMs);
  }

  function pollCompWatch() {
    compWatchTimer = null;
    if (!isCompToolsVisible()) return;
    if (compWatchInFlight) {
      compWatchPendingKick = true;
      return;
    }
    compWatchInFlight = true;
    runJSX("Aether.getCompWatch()", function (d) {
      compWatchInFlight = false;
      var anyChange = false;
      if (!d || !d.active) {
        if (d && d.projLayers !== undefined) {
          var prevPL = compState.projLayers;
          compState.projLayers = Number(d.projLayers) || 0;
          if (compState.projLayers !== prevPL) anyChange = true;
        }
        if (compState.loaded) {
          anyChange = true;
          renderCompInfo(null);
        } else syncLyrBadges();
      } else {
        var nextLayers = Number(d.layers) || 0;
        var nextProjLayers = d.projLayers !== undefined ? (Number(d.projLayers) || 0) : compState.projLayers;
        var nextId = Number(d.id) || 0;
        var layerCountChanged = !compState.loaded || nextLayers !== compState.layers;
        var projCountChanged = d.projLayers !== undefined && nextProjLayers !== compState.projLayers;
        var compIdentityChanged = !compState.loaded || nextId !== compState.id || String(d.name || "") !== compState.name;
        var propsChanged = Number(d.width) !== compState.width ||
          Number(d.height) !== compState.height ||
          Math.abs((Number(d.fps) || 0) - compState.fps) >= 0.05 ||
          Math.abs((parseFloat(d.duration) || 0) - compState.duration) >= 0.01 ||
          Boolean(d.motionBlur) !== compState.motionBlur ||
          (d.bgColor && d.bgColor !== compState.bgColor);

        if (layerCountChanged || projCountChanged) {
          anyChange = true;
          compState.layers = nextLayers;
          compState.projLayers = nextProjLayers;
          syncLyrBadges();
        }
        if (compIdentityChanged || propsChanged || layerCountChanged) {
          anyChange = true;
          refreshCompInfo(true);
        }
      }
      if (compWatchPendingKick) {
        compWatchPendingKick = false;
        compWatchIdleMs = 450;
        scheduleCompWatch(60);
      } else {
        compWatchIdleMs = anyChange ? 450 : Math.min(1200, Math.round(compWatchIdleMs * 1.35));
        scheduleCompWatch(compWatchIdleMs);
      }
    }, function () {
      compWatchInFlight = false;
      compWatchPendingKick = false;
      compWatchIdleMs = 900;
      scheduleCompWatch(900);
    }, true);
  }

  window.addEventListener("focus", function () {
    compWatchIdleMs = 450;
    syncPerfPauseState();
    if (isCompToolsVisible()) pollCompWatch();
  });
  document.addEventListener("visibilitychange", function () {
    syncPerfPauseState();
    if (isCompToolsVisible()) {
      compWatchIdleMs = 450;
      pollCompWatch();
    } else if (compWatchTimer) {
      clearTimeout(compWatchTimer);
      compWatchTimer = null;
    }
  });
  window.addEventListener("beforeunload", function () {
    if (compWatchTimer) {
      clearTimeout(compWatchTimer);
      compWatchTimer = null;
    }
  });

  function applyCompUpdate(patch) {
    var subjArg = (compState.subjectTargets && compState.subjectTargets.length)
      ? ('"' + esc(JSON.stringify(compState.subjectTargets)) + '"')
      : "null";
    var code = "Aether.updateCompSettings(" +
      (patch.name !== undefined ? ('"' + esc(patch.name) + '"') : "null") + ", " +
      (patch.width !== undefined ? Number(patch.width) : "null") + ", " +
      (patch.height !== undefined ? Number(patch.height) : "null") + ", " +
      (patch.fps !== undefined ? Number(patch.fps) : "null") + ", " +
      (patch.duration !== undefined ? Number(patch.duration) : "null") + ", " +
      "null, " +
      (patch.motionBlur !== undefined ? Boolean(patch.motionBlur) : "null") + ", " +
      (patch.bgColor !== undefined ? ('"' + esc(patch.bgColor) + '"') : "null") + ", " +
      (patch.fitFootage ? "true" : "false") + ", " +
      subjArg +
      ")";
    runJSX(code, function (d) {
      if (d) renderCompInfo(d, true);
    }, function () {
      if (compState.loaded) renderCompInfo(compState, true);
    }, false);
  }

  function bindCompField(inputEl, commitFn) {
    inputEl.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        inputEl.blur();
      } else if (e.key === "Escape" && compState.loaded) {
        inputEl.blur();
        renderCompInfo(compState, true);
      }
    });
    inputEl.addEventListener("change", commitFn);
  }

  bindCompField(compNameIn, function () {
    var nv = compNameIn.value.trim();
    if (!nv) { if (compState.loaded) renderCompInfo(compState, true); return; }
    if (!compState.loaded || nv !== compState.name) applyCompUpdate({ name: nv });
  });

  bindCompField(compWIn, function () {
    var w = Math.round(Number(compWIn.value));
    if (!isFinite(w) || w < 4) { if (compState.loaded) renderCompInfo(compState, true); return; }
    if (!compState.loaded || w !== compState.width) applyCompUpdate({ width: w });
  });

  bindCompField(compHIn, function () {
    var h = Math.round(Number(compHIn.value));
    if (!isFinite(h) || h < 4) { if (compState.loaded) renderCompInfo(compState, true); return; }
    if (!compState.loaded || h !== compState.height) applyCompUpdate({ height: h });
  });

  bindCompField(compFpsIn, function () {
    var f = Number(compFpsIn.value);
    if (!isFinite(f) || f < 1 || f > 999) { if (compState.loaded) renderCompInfo(compState, true); return; }
    if (!compState.loaded || Math.abs(f - compState.fps) >= 0.001) applyCompUpdate({ fps: f });
  });

  bindCompField(compDurIn, function () {
    var d = parseTimecodeSec(compDurIn.value);
    if (d === null || !isFinite(d) || d <= 0) { if (compState.loaded) renderCompInfo(compState, true); return; }
    if (!compState.loaded || Math.abs(d - compState.duration) >= 0.01) applyCompUpdate({ duration: d });
  });

  document.getElementById("btn-comp-swap").addEventListener("click", function () {
    var cw = Math.round(Number(compWIn.value)) || compState.width || 1920;
    var ch = Math.round(Number(compHIn.value)) || compState.height || 1080;
    applyCompUpdate({ width: ch, height: cw, fitFootage: true });
  });

  document.querySelectorAll("#comp-res-presets .band-btn").forEach(function (b) {
    b.addEventListener("click", function () {
      applyCompUpdate({
        width: Number(b.getAttribute("data-cw")),
        height: Number(b.getAttribute("data-ch")),
        fitFootage: true
      });
    });
  });

  if (compToggleFxBtn) {
    compToggleFxBtn.addEventListener("click", function () {
      var enableNext = Boolean(compState.fxDisabled);
      runJSX("Aether.toggleCompEffects(" + enableNext + ")", function (d) {
        if (d) renderCompInfo(d);
        else {
          compState.fxDisabled = !compState.fxDisabled;
          syncToggleFxBtn();
        }
      });
    });
  }

  document.querySelectorAll("#comp-fps-presets .comp-mini-btn").forEach(function (b) {
    b.addEventListener("click", function () {
      applyCompUpdate({ fps: parseFloat(b.getAttribute("data-fps")) });
    });
  });

  compMbBtn.addEventListener("click", function () {
    applyCompUpdate({ motionBlur: !compState.motionBlur });
  });

  compBgIn.addEventListener("change", function () {
    if (compBgIn.value) applyCompUpdate({ bgColor: compBgIn.value });
  });

  document.getElementById("btn-comp-fit").addEventListener("click", function () {
    runJSX("Aether.trimCompToLayers()", function () {
      refreshCompInfo(true);
      if (compState.subjectTargets && compState.subjectTargets.length) {
        runJSX('Aether.centerCompSubject("' + esc(JSON.stringify(compState.subjectTargets)) + '")');
      }
    });
  });

  document.getElementById("btn-trim-comp").addEventListener("click", function () {
    runJSX("Aether.trimCompToLayers()", function () { refreshCompInfo(true); });
  });
  document.getElementById("btn-refresh-comp").addEventListener("click", function () { refreshCompInfo(false); });
  document.getElementById("btn-organize").addEventListener("click", function () { runJSX("Aether.organizeProject()"); });
  document.getElementById("btn-clean").addEventListener("click", function () { runJSX("Aether.removeUnusedFootage()"); });
  document.getElementById("btn-render").addEventListener("click", function () { runJSX("Aether.sendToRenderQueue()"); });

  // ---- Remove Junk (Two-step full-project cleanup: Project "Aether Outputs" + %TEMP% + Roto cache) ----
  (function initRemoveJunk() {
    var junkBtn = document.getElementById("btn-remove-junk");
    var modal = document.getElementById("junk-confirm-modal");
    var summaryEl = document.getElementById("junk-summary-card");
    var noteEl = document.getElementById("junk-warn-note");
    var btnClose = document.getElementById("btn-junk-modal-close");
    var btnCancel = document.getElementById("btn-junk-modal-cancel");
    var btnConfirm = document.getElementById("btn-junk-modal-confirm");
    if (!junkBtn) return;

    var pendingPlan = null;

    function getNodeMods() {
      try {
        var r = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
        if (!r) return null;
        return { fs: r("fs"), path: r("path"), os: r("os") };
      } catch (e) { return null; }
    }

    function fmtBytes(bytes) {
      if (!bytes || bytes <= 0) return "0 B";
      if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
      if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
      if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
      return bytes + " B";
    }

    function statTargetTree(nfs, npath, targetPath) {
      var stats = { files: 0, bytes: 0 };
      function walk(p) {
        try {
          var st = nfs.statSync(p);
          if (!st) return;
          if (st.isDirectory()) {
            var list = nfs.readdirSync(p);
            for (var i = 0; i < list.length; i++) walk(npath.join(p, list[i]));
          } else {
            stats.files++;
            stats.bytes += Number(st.size) || 0;
          }
        } catch (eW) {}
      }
      walk(targetPath);
      return stats;
    }

    function deleteTargetTree(nfs, npath, targetPath) {
      var res = { deletedFiles: 0, freedBytes: 0, locked: 0 };
      function rm(p) {
        try {
          var st = nfs.statSync(p);
          if (!st) return;
          if (st.isDirectory()) {
            var entries = nfs.readdirSync(p);
            for (var i = 0; i < entries.length; i++) rm(npath.join(p, entries[i]));
            try { nfs.rmdirSync(p); } catch (eRd) { res.locked++; }
          } else {
            var sz = Number(st.size) || 0;
            try {
              nfs.unlinkSync(p);
              res.deletedFiles++;
              res.freedBytes += sz;
            } catch (eUl) { res.locked++; }
          }
        } catch (eS) { res.locked++; }
      }
      rm(targetPath);
      return res;
    }

    function buildCleanupPlan(mods, projectDir) {
      var nfs = mods.fs, npath = mods.path, nos = mods.os;
      var targets = [];
      var seen = {};
      function addTarget(fullPath, group) {
        if (!fullPath || !nfs.existsSync(fullPath)) return;
        var key = npath.normalize(fullPath).toLowerCase();
        if (seen[key]) return;
        seen[key] = true;
        var st = statTargetTree(nfs, npath, fullPath);
        if (st.files > 0 || nfs.statSync(fullPath).isDirectory()) {
          targets.push({ path: fullPath, group: group, files: st.files, bytes: st.bytes });
        }
      }

      // 1. Active AE Project generated outputs ("Aether Outputs": RIFE, Depth Map, Normal Map, Smart Roto, Pre Renders)
      if (projectDir) {
        addTarget(npath.join(projectDir, "Aether Outputs"), "project");
        addTarget(npath.join(projectDir, "Aether_AI"), "project");
      }

      // 2. Fallback temp outputs + Aether scratch temp files/dirs in %TEMP%
      var tmpDir = nos.tmpdir();
      var tempPatterns = [
        /^aether_ae_frames_/i,
        /^aether_df_preview_/i,
        /^aether_roto_/i,
        /^aether_audio_dec_/i,
        /^aether_text_/i,
        /^aether_in_/i,
        /^aether_out_/i,
        /^aether_demucs_/i,
        /^aether_ai_/i,
        /^Aether_RIFE$/i,
        /^Aether_AI$/i,
        /^Aether Outputs$/i,
        /^\.aether_rife_tmp_/i
      ];
      try {
        var tmpItems = nfs.readdirSync(tmpDir);
        for (var i = 0; i < tmpItems.length; i++) {
          var name = tmpItems[i];
          for (var p = 0; p < tempPatterns.length; p++) {
            if (tempPatterns[p].test(name)) {
              addTarget(npath.join(tmpDir, name), "temp");
              break;
            }
          }
        }
      } catch (eT) {}

      // 3. Per-clip EdgeTAM GPU embedding cache inside Core (<Core>\cache\roto\edgetam_dml_*.npz)
      try {
        var coreDir = window.AetherCore && typeof window.AetherCore.getWritableCoreDir === "function"
          ? window.AetherCore.getWritableCoreDir()
          : "";
        if (coreDir) {
          var rotoCacheDir = npath.join(coreDir, "cache", "roto");
          if (nfs.existsSync(rotoCacheDir)) {
            var rcFiles = nfs.readdirSync(rotoCacheDir);
            for (var r = 0; r < rcFiles.length; r++) {
              if (/^edgetam_dml_.*\.npz$/i.test(rcFiles[r])) {
                addTarget(npath.join(rotoCacheDir, rcFiles[r]), "cache");
              }
            }
          }
        }
      } catch (eC) {}

      var groups = {
        project: { files: 0, bytes: 0 },
        temp: { files: 0, bytes: 0 },
        cache: { files: 0, bytes: 0 }
      };
      var totalFiles = 0, totalBytes = 0;
      for (var t = 0; t < targets.length; t++) {
        var tgt = targets[t];
        groups[tgt.group].files += tgt.files;
        groups[tgt.group].bytes += tgt.bytes;
        totalFiles += tgt.files;
        totalBytes += tgt.bytes;
      }
      return {
        projectDir: projectDir || "",
        targets: targets,
        groups: groups,
        totalFiles: totalFiles,
        totalBytes: totalBytes
      };
    }

    function closeJunkModal() {
      pendingPlan = null;
      if (modal) {
        modal.classList.remove("open");
        modal.setAttribute("aria-hidden", "true");
      }
    }

    function openJunkModal(plan) {
      pendingPlan = plan;
      if (!modal || !summaryEl) return;
      if (noteEl) {
        noteEl.textContent = plan.projectDir
          ? "Delete all generated Aether outputs and temp caches for this project? (Safe once you're done exporting.)"
          : "Project is unsaved — delete Aether temp outputs & caches? Save .aep first if you also want to scan a project folder.";
      }
      var rowsHtml = "";
      if (plan.projectDir) {
        rowsHtml += '<div class="junk-row-path" title="' + esc(plan.projectDir) + '">' + esc(plan.projectDir) + "</div>";
      }
      if (plan.groups.project.files > 0) {
        rowsHtml += '<div class="junk-row"><span>Project Aether Outputs</span><span class="mono-accent">' + plan.groups.project.files + " files · " + fmtBytes(plan.groups.project.bytes) + "</span></div>";
      }
      if (plan.groups.temp.files > 0) {
        rowsHtml += '<div class="junk-row"><span>Temp Outputs & Scratch</span><span class="mono-accent">' + plan.groups.temp.files + " files · " + fmtBytes(plan.groups.temp.bytes) + "</span></div>";
      }
      if (plan.groups.cache.files > 0) {
        rowsHtml += '<div class="junk-row"><span>Roto Embedding Cache</span><span class="mono-accent">' + plan.groups.cache.files + " files · " + fmtBytes(plan.groups.cache.bytes) + "</span></div>";
      }
      rowsHtml += '<div class="junk-row junk-row-total"><span>Total to Remove</span><span>' + (plan.totalFiles > 0 ? (plan.totalFiles + " files · " + fmtBytes(plan.totalBytes)) : (plan.targets.length + " empty folder(s)")) + "</span></div>";
      summaryEl.innerHTML = rowsHtml;

      modal.classList.add("open");
      modal.setAttribute("aria-hidden", "false");
    }

    if (btnClose) btnClose.addEventListener("click", closeJunkModal);
    if (btnCancel) btnCancel.addEventListener("click", closeJunkModal);
    if (modal) {
      modal.addEventListener("click", function (e) {
        if (e.target === modal) closeJunkModal();
      });
    }

    if (btnConfirm) {
      btnConfirm.addEventListener("click", function () {
        var mods = getNodeMods();
        var plan = pendingPlan;
        closeJunkModal();
        if (!mods || !plan) return;
        var deletedFiles = 0, freedBytes = 0, locked = 0, removedRoots = 0;
        for (var i = 0; i < plan.targets.length; i++) {
          var tgt = plan.targets[i];
          var r = deleteTargetTree(mods.fs, mods.path, tgt.path);
          deletedFiles += r.deletedFiles;
          freedBytes += r.freedBytes;
          locked += r.locked;
          if (r.locked === 0) removedRoots++;
        }
        if (locked > 0) {
          setStatus("Removed " + deletedFiles + " file(s) (" + fmtBytes(freedBytes) + "). " + locked + " locked by AE — close project or offline layers to purge.", "warn");
        } else {
          var freedTxt = freedBytes > 0 ? (" · Freed " + fmtBytes(freedBytes)) : "";
          setStatus("Removed " + (deletedFiles || removedRoots) + " project junk item(s)" + freedTxt + ".", "ok");
        }
      });
    }

    junkBtn.addEventListener("click", function () {
      var mods = getNodeMods();
      if (!mods) {
        setStatus("Node.js not available – cannot remove junk.", "error");
        return;
      }
      setStatus("Scanning project outputs & temp junk…", "ok");
      runJSX("Aether.getProjectBaseDir()", function (res) {
        var projDir = (res && res.dir) ? String(res.dir) : "";
        var plan = buildCleanupPlan(mods, projDir);
        if (!plan.targets.length) {
          setStatus("No Aether project outputs or junk found – already clean!", "ok");
          return;
        }
        openJunkModal(plan);
      }, function () {
        var plan = buildCleanupPlan(mods, "");
        if (!plan.targets.length) {
          setStatus("No Aether temp junk found – already clean!", "ok");
          return;
        }
        openJunkModal(plan);
      }, true);
    });
  })();

  // ---- Clear AE Cache (fire-and-forget: executeCommand(10200) is a blocking modal,
  //      so we use cs.evalScript directly with no JSON-parse callback) ----
  document.getElementById("btn-clear-ae-cache").addEventListener("click", function () {
    setStatus("Opening AE cache purge dialog…", "ok");
    cs.evalScript("app.executeCommand(10200);");
    // Status update after a short delay – modal may block the callback
    setTimeout(function () {
      setStatus("AE cache cleared (or cancelled in dialog).", "ok");
    }, 800);
  });

  // ==================== 03 IMAGE PASTER & 04 MEDIA DOWNLOADER ====================
  function findProjectPythonTool(scriptName) {
    try {
      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!req) return null;
      var fs = req("fs"), path = req("path"), os = req("os"), cp = req("child_process");
      var pyExe = (window.AetherCore && typeof window.AetherCore.findPythonExe === "function")
        ? window.AetherCore.findPythonExe()
        : null;
      if (!pyExe) {
        var pyCands = [];
        if (process.env.LOCALAPPDATA) pyCands.push(path.join(process.env.LOCALAPPDATA, "Aether", "venv", "Scripts", "python.exe"));
        if (process.env.ProgramData) pyCands.push(path.join(process.env.ProgramData, "Aether", "venv", "Scripts", "python.exe"));
        if (os.homedir) {
          pyCands.push(path.join(os.homedir(), "AppData", "Local", "Aether", "venv", "Scripts", "python.exe"));
          pyCands.push(path.join(os.homedir(), ".aether", "venv", "bin", "python3"));
        }
        for (var i = 0; i < pyCands.length; i++) {
          if (fs.existsSync(pyCands[i])) { pyExe = pyCands[i]; break; }
        }
      }
      if (!pyExe) return null;

      var scCands = [];
      try {
        if (window.__adobe_cep__ && typeof window.__adobe_cep__.getSystemPath === "function") {
          var extRoot = window.__adobe_cep__.getSystemPath("extension");
          if (extRoot) scCands.push(path.join(extRoot, "host", scriptName));
        }
      } catch (e1) {}
      try {
        if (window.location && window.location.pathname) {
          var lp = decodeURIComponent(window.location.pathname).replace(/^\/([A-Za-z]:)/, "$1");
          scCands.push(path.resolve(path.dirname(lp), "..", "host", scriptName));
        }
      } catch (e2) {}
      var scPath = null;
      for (var j = 0; j < scCands.length; j++) {
        if (fs.existsSync(scCands[j])) { scPath = scCands[j]; break; }
      }
      if (!scPath) return null;
      return { pyExe: pyExe, scriptPath: scPath, spawn: cp.spawn, path: path, os: os, fs: fs };
    } catch (e) { return null; }
  }

  function resolveProjMediaDir(kindFolder, customOverride, cb) {
    var pt = findProjectPythonTool("media_tools.py");
    if (!pt) { cb(""); return; }
    if (customOverride && pt.fs.existsSync(customOverride)) {
      cb(customOverride);
      return;
    }
    runJSX("Aether.getProjectBaseDir()", function (d) {
      if (d && d.dir) {
        cb(pt.path.join(d.dir, kindFolder));
      } else if (kindFolder === "Aether_Downloads") {
        cb(pt.path.join(pt.os.homedir(), "Downloads", "Aether_Downloads"));
      } else {
        cb((window.AetherCore && window.AetherCore.getWritableSubdir("Pasted"))
          || pt.path.join(process.env.LOCALAPPDATA || pt.os.homedir(), "Aether", "Pasted"));
      }
    }, function () {
      cb((window.AetherCore && window.AetherCore.getWritableSubdir(kindFolder))
        || pt.path.join(process.env.LOCALAPPDATA || pt.os.homedir(), "Aether", kindFolder));
    }, true);
  }

  // ---- 03 IMAGE PASTER ----
  var pasteToComp = true;
  var pasteRunning = false;
  var pasteZone = document.getElementById("img-paste-zone");
  var pasteBtn = document.getElementById("btn-paste-img");
  var pasteBtnLbl = document.getElementById("paste-btn-lbl");
  var pastePrevImg = document.getElementById("img-paste-preview");
  var pasteEmpty = document.getElementById("img-paste-empty");
  var pasteMeta = document.getElementById("img-paste-meta");
  var pasteDims = document.getElementById("img-paste-dims");
  var pasteStat = document.getElementById("img-paste-stat");

  document.querySelectorAll("#paste-dest-seg .mode-opt").forEach(function (b) {
    b.addEventListener("click", function () {
      pasteToComp = b.getAttribute("data-pdest") === "comp";
      document.querySelectorAll("#paste-dest-seg .mode-opt").forEach(function (x) { x.classList.toggle("active", x === b); });
    });
  });

  function resetImagePasterUI() {
    pastePrevImg.style.display = "none";
    pastePrevImg.removeAttribute("src");
    pasteEmpty.style.display = "";
    pasteMeta.style.display = "none";
    pasteDims.textContent = "—";
    pasteStat.textContent = "";
  }

  function runImagePaste(opts) {
    if (pasteRunning) return;
    var pt = findProjectPythonTool("media_tools.py");
    if (!pt) { setStatus("Python media engine not found.", "error"); return; }

    resetImagePasterUI();
    pasteRunning = true;
    pasteBtnLbl.textContent = "GRABBING IMAGE...";
    setStatus("Reading high-resolution image...", "ok");

    resolveProjMediaDir("Aether_Pasted", "", function (outDir) {
      var args = [pt.scriptPath, "--mode", "paste", "--out-dir", outDir];
      if (opts && opts.url) args.push("--url", opts.url);
      if (opts && opts.file) args.push("--file", opts.file);

      var spawnOpts = { windowsHide: true };
      if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
        spawnOpts.env = window.AetherCore.getSpawnEnv();
      }
      var child = pt.spawn(pt.pyExe, args, spawnOpts);
      var outBuf = "";
      child.stdout.on("data", function (d) { outBuf += d.toString(); });
      child.on("close", function () {
        var lines = outBuf.trim().split(/\r?\n/);
        var parsed = null;
        for (var k = lines.length - 1; k >= 0; k--) {
          if (lines[k].indexOf("DONE_JSON:") === 0) {
            try { parsed = JSON.parse(lines[k].slice(10)); } catch (eJ) {}
            break;
          }
        }
        if (!parsed || !parsed.ok || !parsed.path) {
          pasteRunning = false;
          pasteBtnLbl.textContent = "PASTE FROM CLIPBOARD";
          setStatus((parsed && parsed.msg) || "Clipboard does not contain an image or URL.", "warn");
          return;
        }

        var dimsTxt = (parsed.width || "?") + "×" + (parsed.height || "?") + " · " + (parsed.format || "PNG");
        pasteBtnLbl.textContent = pasteToComp ? "IMPORTING TO COMP..." : "IMPORTING TO PROJ...";

        runJSX('Aether.importAsset("' + esc(parsed.path) + '", ' + pasteToComp + ', "Copy Paste")', function () {
          pasteRunning = false;
          pasteBtnLbl.textContent = "PASTE FROM CLIPBOARD";
          resetImagePasterUI();
          setStatus("Imported " + dimsTxt + " into " + (pasteToComp ? "comp" : "project") + " — ready for next.", "ok");
        }, function (err) {
          pasteRunning = false;
          pasteBtnLbl.textContent = "PASTE FROM CLIPBOARD";
          pastePrevImg.src = toFileUrl(parsed.path) + "?t=" + Date.now();
          pastePrevImg.style.display = "block";
          pasteEmpty.style.display = "none";
          pasteMeta.style.display = "flex";
          pasteDims.textContent = dimsTxt;
          pasteStat.textContent = "SAVED ONLY";
          setStatus(err || "Saved image but could not import to AE.", "warn");
        }, true);
      });
    });
  }

  pasteBtn.addEventListener("click", function () { runImagePaste({}); });
  pasteZone.addEventListener("dblclick", function () { runImagePaste({}); });
  pasteZone.addEventListener("keydown", function (e) {
    if (e.key === "Escape" || e.key === "Delete" || e.key === "Backspace") {
      resetImagePasterUI();
    }
  });

  pasteZone.addEventListener("dragover", function (e) {
    e.preventDefault();
    pasteZone.classList.add("is-drag");
  });
  pasteZone.addEventListener("dragleave", function () {
    pasteZone.classList.remove("is-drag");
  });
  pasteZone.addEventListener("drop", function (e) {
    e.preventDefault();
    pasteZone.classList.remove("is-drag");
    if (!e.dataTransfer) return;
    if (e.dataTransfer.files && e.dataTransfer.files[0] && e.dataTransfer.files[0].path) {
      runImagePaste({ file: e.dataTransfer.files[0].path });
      return;
    }
    var htmlStr = e.dataTransfer.getData("text/html") || "";
    var uriStr = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "";
    var mImg = /<img[^>]+src=["']([^"']+)["']/i.exec(htmlStr);
    var url = mImg ? mImg[1].replace(/&amp;/g, "&") : uriStr.split(/\r?\n/)[0].trim();
    if (/^(https?:|data:image\/)/i.test(url)) {
      runImagePaste({ url: url });
    } else {
      setStatus("Drop a web image, URL, or local image file.", "warn");
    }
  });

  window.addEventListener("paste", function (e) {
    if (state.activeTab !== "layers") return;
    if (document.getElementById("settings-overlay").classList.contains("open")) return;
    var activeEl = document.activeElement;
    var inTextInput = activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA") && activeEl !== pasteZone;
    var hasBinImg = false;
    var items = e.clipboardData && e.clipboardData.items;
    if (items) {
      for (var i = 0; i < items.length; i++) {
        if (items[i].type.indexOf("image/") === 0 || items[i].kind === "file") {
          hasBinImg = true;
          break;
        }
      }
    }
    if (inTextInput && !hasBinImg) return;
    if (activeEl === pasteZone || hasBinImg || (!inTextInput && state.activeAnchorDoor === "paster")) {
      e.preventDefault();
      if (state.activeAnchorDoor !== "paster") setAnchorPasterView("paster");
      runImagePaste({});
    }
  });

  // ---- 04 MEDIA DOWNLOADER + LIVE PREVIEW TRIMMER ----
  var DL_READY_MSG = "READY · YT, SOCIAL, MP4, M3U8 SUPPORTED";
  var dlState = {
    kind: "video",     // video | video_noaudio | audio
    quality: "best",   // best | 1080 | 720 | 480
    audioFmt: "wav",   // wav | mp3 | m4a
    autoImport: true,
    customDir: localStorage.getItem("aether_dl_dir") || "",
    running: false,
    proc: null,
    probeProc: null,
    probeSeq: 0,
    duration: 0,
    inTime: 0,
    outTime: 0,
    curTime: 0,
    loop: true,
    hasAudio: true,
    hasSeparateAudio: false,
    isAudioOnly: false,
    previewHlsLong: false,
    localPreview: false,
    localFilePath: "",
    localPreviewSrc: "",
    localPreviewConverted: false,
    localTranscodeProc: null,
    previewSlots: [],
    activePreviewId: "",
    previewSlotSeq: 0,
    hlsBaseOffset: 0,
    hlsSid: "",
    sources: [],
    selectedSourceIdx: 0,
    activeSourceUrl: "",
    activeHeaders: null,
    scrubbing: false,
    seekTimer: 0,
    lastSeekAt: 0,
    lastDragSeekSec: null,
    rafId: 0
  };

  var dlUrlIn = document.getElementById("dl-url-input");
  var dlInfoBar = document.getElementById("dl-info-bar");
  var dlInfoTitle = document.getElementById("dl-info-title");
  var dlInfoDur = document.getElementById("dl-info-dur");
  var dlSourceRow = document.getElementById("dl-source-row");
  var dlSourceSel = document.getElementById("dl-source-select");
  var dlPreviewWrap = document.getElementById("dl-preview-wrap");
  var pvEmpty = document.getElementById("pv-empty");
  var pvSessionRow = document.getElementById("pv-session-row");
  var pvRemoveBtn = document.getElementById("btn-pv-remove");
  var dlVideoStage = document.getElementById("dl-video-stage");
  var dlPrevVid = document.getElementById("dl-prev-vid");
  var dlPrevAud = document.getElementById("dl-prev-aud");
  var dlPrevAudOnly = document.getElementById("dl-prev-audonly");
  var dlPrevLoading = document.getElementById("dl-prev-loading");
  var dlPrevLoadTxt = document.getElementById("dl-prev-load-txt");
  var dlPrevModeTag = document.getElementById("dl-prev-mode-tag");
  var dlPlayBtn = document.getElementById("btn-dl-play");
  var dlPlayIcon = document.getElementById("dl-play-icon");
  var dlTlTime = document.getElementById("dl-tl-time");
  var dlTlSpan = document.getElementById("dl-tl-span");
  var dlSetInBtn = document.getElementById("btn-dl-setin");
  var dlSetOutBtn = document.getElementById("btn-dl-setout");
  var dlLoopBtn = document.getElementById("btn-dl-loop");
  var dlTlTrack = document.getElementById("dl-tl-track");
  var dlTlShadeL = document.getElementById("dl-tl-shade-l");
  var dlTlShadeR = document.getElementById("dl-tl-shade-r");
  var dlTlSel = document.getElementById("dl-tl-sel");
  var dlTlIn = document.getElementById("dl-tl-in");
  var dlTlOut = document.getElementById("dl-tl-out");
  var dlTlPlayhead = document.getElementById("dl-tl-playhead");
  var dlInlineTlBox = document.getElementById("dl-inline-tl-box");
  var dlInlineTlTime = document.getElementById("dl-inline-tl-time");
  var dlInlineTlSpan = document.getElementById("dl-inline-tl-span");
  var dlInlineTlTrack = document.getElementById("dl-inline-tl-track");
  var dlInlineTlShadeL = document.getElementById("dl-inline-tl-shade-l");
  var dlInlineTlShadeR = document.getElementById("dl-inline-tl-shade-r");
  var dlInlineTlSel = document.getElementById("dl-inline-tl-sel");
  var dlInlineTlIn = document.getElementById("dl-inline-tl-in");
  var dlInlineTlOut = document.getElementById("dl-inline-tl-out");
  var dlInlineTlPlayhead = document.getElementById("dl-inline-tl-playhead");
  var tabPreview = document.getElementById("tab-preview");
  var tlTrackWidth = 0;
  var tlRenderRaf = 0;
  var tlTickCount = 0;
  var dlQualRow = document.getElementById("dl-qual-row");
  var dlAfmtRow = document.getElementById("dl-afmt-row");
  var dlStartIn = document.getElementById("dl-start-input");
  var dlEndIn = document.getElementById("dl-end-input");
  var dlAutoImpBtn = document.getElementById("btn-dl-autoimp");
  var dlRunBtn = document.getElementById("btn-dl-run");
  var dlRunLbl = document.getElementById("dl-run-lbl");
  var dlStatusTxt = document.getElementById("dl-status-txt");
  var dlPctTxt = document.getElementById("dl-pct-txt");
  var dlProgFill = document.getElementById("dl-prog-fill");

  function clampNum(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function formatDur(sec) {
    var s = Math.max(0, Math.round(Number(sec) || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var rem = s % 60;
    var pad = function (n) { return n < 10 ? "0" + n : String(n); };
    return h > 0 ? (h + ":" + pad(m) + ":" + pad(rem)) : (m + ":" + pad(rem));
  }

  function formatTrimTime(sec) {
    var total = Math.max(0, Number(sec) || 0);
    var tenths = Math.round(total * 10);
    var h = Math.floor(tenths / 36000);
    var m = Math.floor((tenths % 36000) / 600);
    var sTenths = tenths % 600;
    var sWhole = Math.floor(sTenths / 10);
    var d = sTenths % 10;
    var sPad = (sWhole < 10 ? "0" : "") + sWhole + "." + d;
    if (h > 0) {
      return h + ":" + (m < 10 ? "0" : "") + m + ":" + sPad;
    }
    return m + ":" + sPad;
  }

  function parseTrimInput(val) {
    return parseTimecodeSec(val);
  }

  // ---- Local Node HTTP Byte-Range + HLS Preview Proxy ----
  var previewProxy = { server: null, port: 0, seq: 0, session: null, httpAgent: null, httpsAgent: null };

  function cleanupPreviewSession() {
    var sess = previewProxy.session;
    previewProxy.session = null;
    if (!sess) return;
    if (sess.liveProcs) {
      sess.liveProcs.forEach(function (p) { try { p.kill(); } catch (e1) {} });
      sess.liveProcs.clear();
    }
  }

  function proxyHttpRangeRequest(reqModHttp, reqModHttps, targetUrl, baseHeaders, clientReq, clientRes, redirectsLeft) {
    if (redirectsLeft <= 0) {
      clientRes.writeHead(502);
      clientRes.end();
      return;
    }
    var u;
    try { u = new URL(targetUrl); } catch (eU) {
      clientRes.writeHead(400);
      clientRes.end();
      return;
    }
    var mod = u.protocol === "https:" ? reqModHttps : reqModHttp;
    var fwdHdrs = {};
    if (baseHeaders) {
      Object.keys(baseHeaders).forEach(function (k) {
        if (k.toLowerCase() !== "host") fwdHdrs[k] = baseHeaders[k];
      });
    }
    if (!fwdHdrs["User-Agent"] && !fwdHdrs["user-agent"]) {
      fwdHdrs["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36";
    }
    if (clientReq.headers.range) fwdHdrs.Range = clientReq.headers.range;

    var closed = false;
    var reqAgent = u.protocol === "https:" ? previewProxy.httpsAgent : previewProxy.httpAgent;
    var upReq = mod.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname + u.search,
      method: clientReq.method === "HEAD" ? "HEAD" : "GET",
      headers: fwdHdrs,
      agent: reqAgent || undefined
    }, function (upRes) {
      if ([301, 302, 303, 307, 308].indexOf(upRes.statusCode) !== -1 && upRes.headers.location) {
        upRes.resume();
        var nextUrl = new URL(upRes.headers.location, targetUrl).toString();
        proxyHttpRangeRequest(reqModHttp, reqModHttps, nextUrl, baseHeaders, clientReq, clientRes, redirectsLeft - 1);
        return;
      }
      var respHdrs = {
        "Access-Control-Allow-Origin": "*",
        "Accept-Ranges": upRes.headers["accept-ranges"] || "bytes",
        "Cache-Control": "no-store"
      };
      var ctype = upRes.headers["content-type"] || "application/octet-stream";
      if (ctype === "application/octet-stream" || ctype === "binary/octet-stream") {
        ctype = (clientReq.url || "").indexOf("kind=a") !== -1 ? "audio/mp4" : "video/mp4";
      }
      respHdrs["Content-Type"] = ctype;
      if (upRes.headers["content-length"]) respHdrs["Content-Length"] = upRes.headers["content-length"];
      if (upRes.headers["content-range"]) respHdrs["Content-Range"] = upRes.headers["content-range"];

      clientRes.writeHead(upRes.statusCode || 200, respHdrs);
      if (clientReq.method === "HEAD") {
        upRes.resume();
        clientRes.end();
        return;
      }
      upRes.pipe(clientRes);
    });

    upReq.setTimeout(15000, function () {
      try { upReq.destroy(new Error("Upstream preview timeout")); } catch (eT) {}
    });
    upReq.on("error", function () {
      if (!closed && !clientRes.headersSent) {
        clientRes.writeHead(502);
        clientRes.end();
      }
    });
    clientRes.on("close", function () {
      closed = true;
      try { upReq.destroy(); } catch (eD) {}
    });
    upReq.end();
  }

  function buildFfmpegInputArgs(headers, url, extraArgs, isHls) {
    var args = [];
    var isNonHlsExt = url && /\.(?:mp4|m4a|mp3|webm|aac|ogg|mov)(?:$|[?#])/i.test(url);
    var forceHls = (url && url.toLowerCase().indexOf(".m3u8") !== -1) || (isHls && !isNonHlsExt);
    if (url && (url.indexOf("http") === 0 || forceHls)) {
      args.push("-allowed_extensions", "ALL", "-extension_picky", "0");
    }
    if (headers && url && url.indexOf("http") === 0) {
      var ua = "";
      var hdrLines = [];
      Object.keys(headers).forEach(function (k) {
        var kl = k.toLowerCase();
        var v = headers[k];
        if (!v) return;
        if (kl === "user-agent") ua = String(v);
        else if (kl === "referer" || kl === "origin" || kl === "cookie" || kl === "sec-fetch-mode" || kl === "accept-language") {
          hdrLines.push(k + ": " + String(v));
        }
      });
      if (ua) args.push("-user_agent", ua);
      if (hdrLines.length) args.push("-headers", hdrLines.join("\r\n") + "\r\n");
    }
    if (forceHls) args.push("-f", "hls");
    if (extraArgs && extraArgs.length) args = args.concat(extraArgs);
    args.push("-i", url);
    return args;
  }

  function ensurePreviewServer(cb) {
    if (previewProxy.server && previewProxy.port) {
      cb(previewProxy.port);
      return;
    }
    var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    if (!req) { cb(0); return; }
    var httpMod = req("http");
    var httpsMod = req("https");
    var fsMod = req("fs");
    if (!previewProxy.httpAgent) previewProxy.httpAgent = new httpMod.Agent({ keepAlive: true, maxSockets: 16 });
    if (!previewProxy.httpsAgent) previewProxy.httpsAgent = new httpsMod.Agent({ keepAlive: true, maxSockets: 16 });

    var srv = httpMod.createServer(function (clientReq, clientRes) {
      var u;
      try { u = new URL(clientReq.url, "http://127.0.0.1"); } catch (eU) {
        clientRes.writeHead(400); clientRes.end(); return;
      }
      var sid = u.searchParams.get("id");
      var sess = previewProxy.session;
      if (!sess || sess.id !== sid) {
        clientRes.writeHead(404); clientRes.end(); return;
      }
      if (u.pathname === "/stream") {
        var target = u.searchParams.get("kind") === "a" ? sess.aUrl : sess.vUrl;
        if (!target) { clientRes.writeHead(404); clientRes.end(); return; }
        proxyHttpRangeRequest(httpMod, httpsMod, target, sess.headers, clientReq, clientRes, 5);
        return;
      }
      if (u.pathname === "/hls-live") {
        if (!sess.ffExe || !fsMod.existsSync(sess.ffExe)) { clientRes.writeHead(500); clientRes.end(); return; }
        if (clientReq.method === "HEAD") {
          clientRes.writeHead(200, { "Content-Type": "video/mp4", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
          clientRes.end();
          return;
        }
        // Cancel any superseded live stream from earlier seeks on this session
        sess.liveProcs.forEach(function (oldP) {
          try { oldP.kill(); } catch (eOld) {}
        });
        sess.liveProcs.clear();

        var ss = Math.max(0, parseFloat(u.searchParams.get("ss") || "0") || 0);
        var ssArg = ss > 0 ? ["-ss", ss.toFixed(3)] : [];
        var fastIn = ["-probesize", "262144", "-analyzeduration", "500000", "-fflags", "+nobuffer+genpts"].concat(ssArg);
        var closed = false;
        var activeProc = null;
        var preferCopy = !sess.vCodec || /h264|avc/i.test(sess.vCodec);

        var spawnHlsLive = function (useCopy) {
          if (closed || previewProxy.session !== sess) return;
          var args = ["-hide_banner", "-loglevel", "error"]
            .concat(buildFfmpegInputArgs(sess.headers, sess.vUrl, fastIn, true));
          if (sess.aUrl) {
            args = args.concat(buildFfmpegInputArgs(sess.headers, sess.aUrl, fastIn, true), ["-map", "0:v:0", "-map", "1:a:0"]);
          }
          if (useCopy) {
            args.push("-c:v", "copy");
          } else {
            args.push("-vf", "scale=-2:min(480\\,ih)", "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-crf", "28", "-g", "30", "-threads", "2");
          }
          args.push("-c:a", "aac", "-b:a", "128k", "-flush_packets", "1", "-frag_duration", "1000000", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "pipe:1");

          var lp = sess.cp.spawn(sess.ffExe, args, { windowsHide: true });
          activeProc = lp;
          sess.liveProcs.add(lp);
          var wroteAny = false;

          lp.stdout.on("data", function (chunk) {
            if (closed) return;
            if (!wroteAny) {
              wroteAny = true;
              clientRes.writeHead(200, { "Content-Type": "video/mp4", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
            }
            if (!clientRes.writableEnded) clientRes.write(chunk);
          });
          lp.on("close", function (code) {
            sess.liveProcs.delete(lp);
            if (closed) return;
            if (!wroteAny && useCopy && code !== 0 && previewProxy.session === sess) {
              spawnHlsLive(false);
              return;
            }
            if (!clientRes.headersSent) {
              clientRes.writeHead(502);
            }
            if (!clientRes.writableEnded) {
              try { clientRes.end(); } catch (eE) {}
            }
          });
        };

        clientRes.on("close", function () {
          closed = true;
          if (activeProc) {
            sess.liveProcs.delete(activeProc);
            try { activeProc.kill(); } catch (eK) {}
          }
        });
        spawnHlsLive(preferCopy);
        return;
      }
      clientRes.writeHead(404); clientRes.end();
    });

    srv.listen(0, "127.0.0.1", function () {
      previewProxy.server = srv;
      previewProxy.port = srv.address().port;
      cb(previewProxy.port);
    });
    srv.on("error", function () { cb(0); });
  }

  setTimeout(function () {
    if (dlUrlIn) ensurePreviewServer(function () {});
  }, 200);

  // ---- Timeline & Synced A/V Preview Engine ----
  function getActiveMediaEl() {
    return dlState.isAudioOnly ? dlPrevAud : dlPrevVid;
  }

  function updatePlayButtonIcon(playing) {
    if (dlPlayIcon) dlPlayIcon.innerHTML = makeIconSVG(playing ? "pause" : "play");
  }

  function updatePreviewModeVisuals() {
    var muteAll = (dlState.kind === "video_noaudio");
    dlPrevAud.muted = muteAll;
    dlPrevVid.muted = muteAll || dlState.hasSeparateAudio;
    dlPrevAudOnly.style.display = dlState.isAudioOnly ? "flex" : "none";
    dlPrevVid.style.display = dlState.isAudioOnly ? "none" : "block";
    if (dlState.kind === "video_noaudio") {
      dlPrevModeTag.textContent = "MUTED · VIDEO ONLY";
      dlPrevModeTag.style.display = "";
    } else if (dlState.kind === "audio") {
      dlPrevModeTag.textContent = "MUSIC EXTRACT · CUT RANGE";
      dlPrevModeTag.style.display = "";
    } else {
      dlPrevModeTag.style.display = "none";
    }
  }

  function setTlStyle(el, prop, value) {
    if (!el) return;
    var key = "__aetherTl_" + prop;
    if (el[key] === value) return;
    el[key] = value;
    el.style[prop] = value;
  }

  function setTlText(el, value) {
    if (!el || el.textContent === value) return;
    el.textContent = value;
  }

  function scheduleTimelineRender() {
    if (tlRenderRaf) return;
    tlRenderRaf = requestAnimationFrame(function () {
      tlRenderRaf = 0;
      renderTimelineUI();
    });
  }

  function measureTlTrack() {
    if (!dlTlTrack) return;
    var rect = dlTlTrack.getBoundingClientRect();
    tlTrackWidth = rect.width || tlTrackWidth || 0;
    renderTimelineUI();
  }

  function renderTimelineUI() {
    var dur = dlState.duration;
    var inP = 0;
    var outP = 100;
    var curP = 0;

    if (dur > 0) {
      inP = clampNum((dlState.inTime / dur) * 100, 0, 100);
      outP = clampNum((dlState.outTime / dur) * 100, 0, 100);
      curP = clampNum((dlState.curTime / dur) * 100, 0, 100);
    }

    setTlStyle(dlTlShadeL, "width", inP.toFixed(2) + "%");
    setTlStyle(dlTlShadeR, "width", Math.max(0, 100 - outP).toFixed(2) + "%");
    setTlStyle(dlTlSel, "left", inP.toFixed(2) + "%");
    setTlStyle(dlTlSel, "width", Math.max(0.4, outP - inP).toFixed(2) + "%");
    var headX = tlTrackWidth > 0 ? (curP / 100) * tlTrackWidth : 0;
    setTlStyle(dlTlPlayhead, "transform", "translate3d(" + headX.toFixed(2) + "px, 0, 0)");

    setTlText(dlTlTime, formatTrimTime(dlState.curTime) + " / " + formatTrimTime(dur));
    var isTrimmed = dur > 0 && ((dlState.inTime > 0.05) || (dlState.outTime < dur - 0.05));
    setTlText(dlTlSpan, isTrimmed ? ("CUT " + formatTrimTime(Math.max(0, dlState.outTime - dlState.inTime))) : "FULL");

    setTlStyle(dlInlineTlShadeL, "width", inP.toFixed(2) + "%");
    setTlStyle(dlInlineTlShadeR, "width", Math.max(0, 100 - outP).toFixed(2) + "%");
    setTlStyle(dlInlineTlSel, "left", inP.toFixed(2) + "%");
    setTlStyle(dlInlineTlSel, "width", Math.max(0.4, outP - inP).toFixed(2) + "%");
    var inlineW = dlInlineTlTrack ? (dlInlineTlTrack.clientWidth || tlTrackWidth) : tlTrackWidth;
    var inlineHeadX = inlineW > 0 ? (curP / 100) * inlineW : 0;
    setTlStyle(dlInlineTlPlayhead, "transform", "translate3d(" + inlineHeadX.toFixed(2) + "px, 0, 0)");
    setTlText(dlInlineTlTime, formatTrimTime(dlState.curTime) + " / " + formatTrimTime(dur));
    if (dlInlineTlBox) dlInlineTlBox.classList.toggle("is-disabled", !(dur > 0));
    setTlText(dlInlineTlSpan, !(dur > 0) ? "NO MEDIA" : (isTrimmed ? ("CUT " + formatTrimTime(Math.max(0, dlState.outTime - dlState.inTime))) : "FULL"));
  }

  function syncInputsFromTimeline() {
    var dur = dlState.duration;
    if (!dur || dur <= 0) return;
    var inTxt = dlState.inTime > 0.05 ? formatTrimTime(dlState.inTime) : "";
    var outTxt = dlState.outTime < dur - 0.05 ? formatTrimTime(dlState.outTime) : "";
    if (dlStartIn.value !== inTxt) dlStartIn.value = inTxt;
    if (dlEndIn.value !== outTxt) dlEndIn.value = outTxt;
  }

  function applyNetworkSeek(t, keepPlaying) {
    if (dlState.previewHlsLong && previewProxy.port && dlState.hlsSid) {
      dlState.hlsBaseOffset = t;
      dlPrevLoading.style.display = "flex";
      dlPrevLoadTxt.textContent = "SEEKING STREAM...";
      dlPrevVid.src = "http://127.0.0.1:" + previewProxy.port + "/hls-live?id=" + dlState.hlsSid + "&ss=" + t.toFixed(3);
      if (keepPlaying) dlPrevVid.play().catch(function () {});
      return;
    }

    var master = getActiveMediaEl();
    if (master && master.getAttribute("src")) {
      try {
        if (Math.abs((master.currentTime || 0) - t) > 0.04) {
          if (dlState.scrubbing && typeof master.fastSeek === "function" && dlState.duration > 30) {
            master.fastSeek(t);
          } else {
            master.currentTime = t;
          }
        }
      } catch (eS1) {}
    }
    if (dlState.hasSeparateAudio && dlPrevAud.getAttribute("src")) {
      try {
        if (Math.abs((dlPrevAud.currentTime || 0) - t) > 0.04) {
          if (dlState.scrubbing && typeof dlPrevAud.fastSeek === "function" && dlState.duration > 30) {
            dlPrevAud.fastSeek(t);
          } else {
            dlPrevAud.currentTime = t;
          }
        }
      } catch (eS2) {}
    }
  }

  function seekPreviewTo(sec, keepPlaying) {
    var dur = dlState.duration;
    var t = dur > 0 ? clampNum(sec, 0, dur) : Math.max(0, sec);
    dlState.curTime = t;
    dlState.lastDragSeekSec = t;
    scheduleTimelineRender();

    if (!dlState.scrubbing && dlState.seekTimer) {
      clearTimeout(dlState.seekTimer);
      dlState.seekTimer = 0;
    }

    if (dlState.scrubbing) {
      if (dlState.previewHlsLong) {
        if (!dlState.seekTimer) {
          dlState.seekTimer = setTimeout(function () {
            dlState.seekTimer = 0;
            applyNetworkSeek(dlState.lastDragSeekSec != null ? dlState.lastDragSeekSec : t, keepPlaying);
          }, 140);
        }
        return;
      }
      var now = Date.now();
      if (now - dlState.lastSeekAt < 80) {
        if (!dlState.seekTimer) {
          dlState.seekTimer = setTimeout(function () {
            dlState.seekTimer = 0;
            dlState.lastSeekAt = Date.now();
            applyNetworkSeek(dlState.lastDragSeekSec != null ? dlState.lastDragSeekSec : t, keepPlaying);
          }, 80);
        }
        return;
      }
      dlState.lastSeekAt = now;
    }

    if (dlState.seekTimer) {
      clearTimeout(dlState.seekTimer);
      dlState.seekTimer = 0;
    }
    applyNetworkSeek(t, keepPlaying);
  }

  function syncTimelineFromInputs(seekToChanged) {
    var dur = dlState.duration;
    if (!dur || dur <= 0) return;
    var minSpan = Math.min(0.25, dur * 0.05);
    var parsedIn = parseTrimInput(dlStartIn.value);
    var parsedOut = parseTrimInput(dlEndIn.value);
    var nextIn = parsedIn !== null ? clampNum(parsedIn, 0, Math.max(0, dur - minSpan)) : 0;
    var nextOut = parsedOut !== null ? clampNum(parsedOut, nextIn + minSpan, dur) : dur;
    dlState.inTime = nextIn;
    dlState.outTime = nextOut;
    renderTimelineUI();
    if (seekToChanged === "in") seekPreviewTo(nextIn);
    else if (seekToChanged === "out") seekPreviewTo(nextOut);
  }

  function stopPreviewTicker() {
    if (dlState.rafId) {
      cancelAnimationFrame(dlState.rafId);
      dlState.rafId = 0;
    }
  }

  function startPreviewTicker() {
    stopPreviewTicker();
    tlTickCount = 0;
    var tick = function () {
      var master = getActiveMediaEl();
      if (!master || master.paused) {
        dlState.rafId = 0;
        return;
      }
      var t = (dlState.previewHlsLong ? dlState.hlsBaseOffset : 0) + (master.currentTime || 0);
      dlState.curTime = dlState.duration > 0 ? clampNum(t, 0, dlState.duration) : t;
      tlTickCount++;
      if ((tlTickCount & 3) === 0 && dlState.hasSeparateAudio && !dlPrevAud.paused && Math.abs((dlPrevAud.currentTime || 0) - (dlPrevVid.currentTime || 0)) > 0.22) {
        try { dlPrevAud.currentTime = dlPrevVid.currentTime; } catch (eA) {}
      }
      if (!tabPreview || tabPreview.classList.contains("active")) renderTimelineUI();

      var hasTrim = dlState.duration > 0 && (dlState.inTime > 0.05 || dlState.outTime < dlState.duration - 0.05);
      if (dlState.loop && hasTrim && dlState.curTime >= dlState.outTime - 0.04) {
        seekPreviewTo(dlState.inTime, true);
      }
      dlState.rafId = requestAnimationFrame(tick);
    };
    dlState.rafId = requestAnimationFrame(tick);
  }

  function togglePreviewPlay() {
    var master = getActiveMediaEl();
    if (!master || !master.getAttribute("src")) return;
    if (master.paused) {
      var hasTrim = dlState.duration > 0 && (dlState.inTime > 0.05 || dlState.outTime < dlState.duration - 0.05);
      if (dlState.loop && hasTrim && (dlState.curTime < dlState.inTime - 0.05 || dlState.curTime >= dlState.outTime - 0.05)) {
        seekPreviewTo(dlState.inTime, true);
      }
      master.play().catch(function () {});
    } else {
      master.pause();
    }
  }

  function stopAndClearPreview() {
    captureActivePreviewSlot();
    stopPreviewTicker();
    if (dlState.seekTimer) { clearTimeout(dlState.seekTimer); dlState.seekTimer = 0; }
    dlState.lastDragSeekSec = null;
    try { dlPrevVid.pause(); } catch (e1) {}
    try { dlPrevAud.pause(); } catch (e2) {}
    if (dlState.localTranscodeProc) {
      try { dlState.localTranscodeProc.kill(); } catch (eTr) {}
      dlState.localTranscodeProc = null;
    }
    dlPrevVid.onerror = null;
    dlPrevAud.onerror = null;
    if (dlPrevVid.getAttribute("src")) {
      dlPrevVid.removeAttribute("src");
      try { dlPrevVid.load(); } catch (e3) {}
    }
    dlPrevVid.removeAttribute("poster");
    if (dlPrevAud.getAttribute("src")) {
      dlPrevAud.removeAttribute("src");
      try { dlPrevAud.load(); } catch (e4) {}
    }
    dlState.duration = 0;
    dlState.inTime = 0;
    dlState.outTime = 0;
    dlState.curTime = 0;
    dlState.hasSeparateAudio = false;
    dlState.isAudioOnly = false;
    dlState.previewHlsLong = false;
    dlState.localPreview = false;
    dlState.localFilePath = "";
    dlState.localPreviewSrc = "";
    dlState.localPreviewConverted = false;
    dlState.activePreviewId = "";
    dlState.hlsBaseOffset = 0;
    dlState.hlsSid = "";
    renderPreviewSessions();
    updatePlayButtonIcon(false);
    dlPrevLoading.style.display = "none";
    dlPrevAudOnly.style.display = "none";
    dlPrevModeTag.style.display = "none";
    dlPreviewWrap.style.display = "none";
    if (pvEmpty) pvEmpty.style.display = "flex";
    renderTimelineUI();
    cleanupPreviewSession();
    updatePreviewRemoveButton();
  }

  function loadPreviewMedia(parsed) {
    stopAndClearPreview();
    if (!parsed || (!parsed.previewVideoUrl && !parsed.previewAudioUrl)) return;

    var dur = floatOrZero(parsed.duration);
    dlState.duration = dur;
    dlState.inTime = 0;
    dlState.outTime = dur;
    dlState.curTime = 0;
    dlState.hasAudio = Boolean(parsed.hasAudio);
    dlState.isAudioOnly = !parsed.previewVideoUrl && Boolean(parsed.previewAudioUrl);
    dlState.hasSeparateAudio = Boolean(!parsed.previewIsHls && parsed.previewVideoUrl && parsed.previewAudioUrl);
    dlState.previewHlsLong = Boolean(parsed.previewIsHls);
    dlState.hlsBaseOffset = 0;

    if (dlStartIn.value.trim() || dlEndIn.value.trim()) {
      syncTimelineFromInputs(null);
    }

    dlPreviewWrap.style.display = "flex";
    if (pvEmpty) pvEmpty.style.display = "none";
    dlPrevLoading.style.display = "flex";
    dlPrevLoadTxt.textContent = parsed.previewIsHls ? "BUFFERING STREAM..." : "LOADING PREVIEW...";
    if (parsed.thumbnail) dlPrevVid.poster = parsed.thumbnail;
    updatePreviewModeVisuals();
    renderTimelineUI();

    ensurePreviewServer(function (port) {
      if (!port) {
        dlPrevLoading.style.display = "none";
        return;
      }
      var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      var sid = String(++previewProxy.seq);
      dlState.hlsSid = sid;
      previewProxy.session = {
        id: sid,
        vUrl: parsed.previewVideoUrl || "",
        aUrl: parsed.previewAudioUrl || "",
        headers: parsed.previewHeaders || {},
        isHls: Boolean(parsed.previewIsHls),
        vCodec: parsed.previewVCodec || "",
        aCodec: parsed.previewACodec || "",
        fs: req("fs"),
        path: req("path"),
        os: req("os"),
        cp: req("child_process"),
        ffExe: (window.AetherCore && window.AetherCore.findFfmpegExe())
          || req("path").join(process.env.LOCALAPPDATA || req("os").homedir(), "Aether", "bin", "ffmpeg.exe"),
        liveProcs: new Set()
      };
      if (!previewProxy.session.fs.existsSync(previewProxy.session.ffExe)) {
        previewProxy.session.ffExe = "ffmpeg";
      }

      var base = "http://127.0.0.1:" + port;
      if (dlState.isAudioOnly) {
        dlPrevAud.src = base + "/stream?id=" + sid + "&kind=a";
      } else if (parsed.previewIsHls) {
        dlPrevVid.src = base + "/hls-live?id=" + sid + "&ss=0";
      } else {
        dlPrevVid.src = base + "/stream?id=" + sid + "&kind=v";
        if (dlState.hasSeparateAudio) {
          dlPrevAud.src = base + "/stream?id=" + sid + "&kind=a";
        }
      }
    });
  }

  function findPreviewSlot(id) {
    var slots = dlState.previewSlots || [];
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].id === id) return slots[i];
    }
    return null;
  }

  function findPreviewSlotByPath(filePath) {
    var key = String(filePath || "").toLowerCase();
    var slots = dlState.previewSlots || [];
    for (var i = 0; i < slots.length; i++) {
      if (String(slots[i].filePath || "").toLowerCase() === key) return slots[i];
    }
    return null;
  }

  function captureActivePreviewSlot() {
    if (!dlState.localPreview || !dlState.activePreviewId) return;
    var slot = findPreviewSlot(dlState.activePreviewId);
    if (!slot) return;
    var master = getActiveMediaEl();
    slot.label = dlInfoTitle.textContent || slot.label;
    slot.isAudio = Boolean(dlState.isAudioOnly);
    slot.filePath = dlState.localFilePath || slot.filePath;
    slot.src = dlState.localPreviewSrc || slot.src;
    if (dlState.localPreviewConverted) slot.convertedSrc = dlState.localPreviewSrc;
    slot.duration = dlState.duration;
    slot.inTime = dlState.inTime;
    slot.outTime = dlState.outTime;
    slot.curTime = master && isFinite(master.currentTime) ? master.currentTime : dlState.curTime;
    slot.startIn = dlStartIn.value;
    slot.endIn = dlEndIn.value;
  }

  function updatePreviewRemoveButton() {
    if (!pvRemoveBtn) return;
    var visible = (dlPreviewWrap && dlPreviewWrap.style.display === "flex") || Boolean(dlState.activePreviewId);
    pvRemoveBtn.style.display = visible ? "inline-flex" : "none";
  }

  function renderPreviewSessions() {
    if (!pvSessionRow) return;
    pvSessionRow.innerHTML = "";
    var slots = dlState.previewSlots || [];
    if (!slots.length) {
      pvSessionRow.style.display = "none";
      return;
    }
    pvSessionRow.style.display = "flex";
    slots.forEach(function (slot) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "pv-session-chip" + (slot.id === dlState.activePreviewId ? " is-active" : "");
      chip.title = slot.label + " — click to preview";

      var name = document.createElement("span");
      name.className = "pv-session-name";
      name.textContent = (slot.isAudio ? "♫ " : "▶ ") + slot.label;

      var close = document.createElement("span");
      close.className = "pv-session-close";
      close.textContent = "×";
      close.title = "Remove " + slot.label;
      close.addEventListener("click", function (e) {
        e.stopPropagation();
        removePreviewSlot(slot.id, true);
      });

      chip.addEventListener("click", function () { activatePreviewSlot(slot.id); });
      chip.appendChild(name);
      chip.appendChild(close);
      pvSessionRow.appendChild(chip);
    });
  }

  function removePreviewSlot(id, activateNext) {
    var slots = dlState.previewSlots || [];
    var idx = -1;
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].id === id) { idx = i; break; }
    }
    if (idx === -1) return;

    var wasActive = dlState.activePreviewId === id;
    slots.splice(idx, 1);
    if (wasActive) {
      stopAndClearPreview();
      dlState.activePreviewId = "";
      clearDlInfoBar();
      setDlProgress(0, DL_READY_MSG);
      if (activateNext !== false && slots.length) {
        var next = slots[Math.min(idx, slots.length - 1)];
        activatePreviewSlot(next.id, true);
        return;
      }
    }
    setStatus("Preview removed.", "ok");
    renderPreviewSessions();
    updatePreviewRemoveButton();
  }

  function activatePreviewSlot(id) {
    var slot = findPreviewSlot(id);
    if (!slot) return;
    captureActivePreviewSlot();
    var preferred = slot.convertedSrc || slot.src || slot.filePath;
    var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    if (req && preferred !== slot.filePath) {
      try { if (!req("fs").existsSync(preferred)) preferred = slot.filePath; } catch (ePreferred) { preferred = slot.filePath; }
    }
    loadLocalPreviewFile(slot.filePath, slot.label, slot.isAudio, { restore: slot, src: preferred });
  }

  function previewLocalUnsupportedMsg() {
    setStatus("Preview unavailable — this codec is not supported in the panel.", "warn");
  }

  function attachLocalPreviewSource(srcPath, label, isAudio, converted, seq) {
    if (seq !== dlState.probeSeq) return;
    dlState.localPreviewSrc = srcPath;
    dlState.localPreviewConverted = Boolean(converted);
    var activeSlot = findPreviewSlot(dlState.activePreviewId);
    if (activeSlot) {
      activeSlot.src = srcPath;
      if (converted) activeSlot.convertedSrc = srcPath;
      renderPreviewSessions();
    }
    dlPreviewWrap.style.display = "flex";
    if (pvEmpty) pvEmpty.style.display = "none";
    dlPrevLoading.style.display = "flex";
    dlPrevLoadTxt.textContent = converted ? "LOADING CONVERTED PREVIEW..." : "LOADING LOCAL MEDIA...";

    var onPreviewError = function () {
      if (seq !== dlState.probeSeq) return;
      if (converted) {
        dlPrevLoading.style.display = "none";
        previewLocalUnsupportedMsg();
        return;
      }
      if (dlState.localTranscodeProc) return;
      transcodeLocalPreview(dlState.localFilePath, label, isAudio, seq);
    };

    var src = toFileUrl(srcPath);
    if (isAudio) {
      dlPrevAud.onerror = onPreviewError;
      dlPrevAud.src = src;
    } else {
      dlPrevVid.onerror = onPreviewError;
      dlPrevVid.src = src;
    }
    updatePreviewModeVisuals();
    updatePreviewRemoveButton();
    measureTlTrack();
  }

  function transcodeLocalPreview(sourcePath, label, isAudio, seq) {
    if (seq !== dlState.probeSeq || !sourcePath) { previewLocalUnsupportedMsg(); return; }
    var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    if (!req) {
      dlPrevLoading.style.display = "none";
      previewLocalUnsupportedMsg();
      return;
    }
    var fs = req("fs"), path = req("path"), os = req("os"), cp = req("child_process"), crypto = req("crypto");
    var ffExe = (window.AetherCore && window.AetherCore.findFfmpegExe())
      || path.join(process.env.LOCALAPPDATA || os.homedir(), "Aether", "bin", "ffmpeg.exe");
    if (!fs.existsSync(ffExe)) ffExe = "ffmpeg";

    var cacheDir = (window.AetherCore && typeof window.AetherCore.getWritableSubdir === "function"
      && window.AetherCore.getWritableSubdir("PreviewCache"))
      || path.join(process.env.LOCALAPPDATA || os.homedir(), "Aether", "PreviewCache");
    try { fs.mkdirSync(cacheDir, { recursive: true }); } catch (eMk) {}

    var hash = "local";
    try {
      var st = fs.statSync(sourcePath);
      var seed = sourcePath.toLowerCase() + "|" + st.size + "|" + st.mtimeMs;
      hash = crypto && crypto.createHash
        ? crypto.createHash("sha1").update(seed).digest("hex").slice(0, 20)
        : (seed.replace(/[^a-z0-9]/gi, "").slice(-20) || "local");
    } catch (eHash) {
      hash = (sourcePath.toLowerCase().replace(/[^a-z0-9]/gi, "").slice(-20) || "local");
    }
    var outPath = path.join(cacheDir, hash + ".mp4");
    var partPath = outPath + ".part";

    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
      dlPrevLoadTxt.textContent = "LOADING CACHED PREVIEW...";
      attachLocalPreviewSource(outPath, label, isAudio, true, seq);
      return;
    }
    try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch (eDel) {}

    var args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", sourcePath];
    if (isAudio) {
      args.push("-vn", "-c:a", "aac", "-b:a", "160k");
    } else {
      args.push(
        "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", "scale='min(1280,iw)':-2:flags=fast_bilinear",
        "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2", "-crf", "23",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k"
      );
    }
    args.push("-sn", "-dn", "-movflags", "+faststart", "-f", "mp4", partPath);

    dlPrevLoadTxt.textContent = "CONVERTING FOR PREVIEW...";
    setDlProgress(6, "CONVERTING FOR PREVIEW...");
    setStatus("Converting " + label + " for Preview…", "ok");

    var fail = function () {
      try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch (eDel2) {}
      if (seq !== dlState.probeSeq) return;
      dlPrevLoading.style.display = "none";
      setDlProgress(0, "PREVIEW UNAVAILABLE");
      previewLocalUnsupportedMsg();
    };
    var child = cp.spawn(ffExe, args, { windowsHide: true });
    dlState.localTranscodeProc = child;
    if (child.stderr) child.stderr.on("data", function () {});
    child.on("error", fail);
    child.on("close", function (code) {
      if (dlState.localTranscodeProc === child) dlState.localTranscodeProc = null;
      if (seq !== dlState.probeSeq) return;
      var ok = false;
      try {
        ok = code === 0 && fs.existsSync(partPath) && fs.statSync(partPath).size > 1024;
        if (ok) {
          if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
          fs.renameSync(partPath, outPath);
        }
      } catch (eFinal) { ok = false; }
      if (!ok) { fail(); return; }

      // Keep the preview cache small — only the 12 most recent conversions.
      try {
        var cached = fs.readdirSync(cacheDir).filter(function (n) { return /^[a-f0-9]{20}\.mp4$/i.test(n); })
          .map(function (n) {
            var p = path.join(cacheDir, n);
            return { p: p, t: fs.statSync(p).mtimeMs };
          })
          .sort(function (a, b) { return b.t - a.t; });
        for (var i = 12; i < cached.length; i++) {
          try { fs.unlinkSync(cached[i].p); } catch (ePrune) {}
        }
      } catch (eCache) {}

      setDlProgress(0, "LOCAL PREVIEW · SCRUB & CUT RANGE");
      attachLocalPreviewSource(outPath, label, isAudio, true, seq);
    });
  }

  function loadLocalPreviewFile(filePath, displayName, isAudio, opts) {
    opts = opts || {};
    var cleanPath = String(filePath || "").trim();
    if (!cleanPath) { setStatus("No local media selected.", "warn"); return; }

    var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    if (req) {
      try {
        if (!req("fs").existsSync(cleanPath)) {
          setStatus("Could not find " + (displayName || "that file") + ".", "error");
          return;
        }
      } catch (eFs) {}
    }

    dlState.probeSeq++;
    if (dlState.probeProc) { try { dlState.probeProc.kill(); } catch (eProbe) {} dlState.probeProc = null; }
    stopAndClearPreview();
    clearDlSources();

    var label = displayName || cleanPath.split(/[\\/]/).pop() || "Local Media";
    var seq = dlState.probeSeq;
    var slot = opts.restore ? findPreviewSlot(opts.restore.id) : null;
    if (!slot) slot = findPreviewSlotByPath(cleanPath);
    if (!slot) {
      slot = {
        id: "pv" + (++dlState.previewSlotSeq),
        filePath: cleanPath,
        label: label,
        isAudio: Boolean(isAudio),
        src: cleanPath,
        convertedSrc: "",
        duration: 0,
        inTime: 0,
        outTime: 0,
        curTime: 0,
        startIn: "",
        endIn: ""
      };
      dlState.previewSlots.push(slot);
    }
    slot.label = label;
    slot.isAudio = Boolean(isAudio);
    slot.filePath = cleanPath;
    dlState.activePreviewId = slot.id;

    if (opts.restore) {
      dlState.duration = floatOrZero(slot.duration);
      dlState.inTime = floatOrZero(slot.inTime);
      dlState.outTime = floatOrZero(slot.outTime) || dlState.duration;
      dlState.curTime = floatOrZero(slot.curTime);
      dlStartIn.value = slot.startIn || "";
      dlEndIn.value = slot.endIn || "";
    }

    dlState.localFilePath = cleanPath;
    dlState.localPreviewSrc = "";
    dlState.localPreviewConverted = false;
    dlState.localPreview = true;
    dlState.isAudioOnly = Boolean(isAudio);
    dlState.hasSeparateAudio = false;
    dlState.previewHlsLong = false;
    dlState.hasAudio = true;
    dlState.kind = isAudio ? "audio" : "video";

    dlInfoBar.style.display = "flex";
    dlInfoTitle.textContent = label;
    dlInfoDur.textContent = dlState.duration > 0 ? formatDur(dlState.duration) : "LOCAL";
    setDlProgress(0, "LOCAL PREVIEW · SCRUB & CUT RANGE");
    renderTimelineUI();
    renderPreviewSessions();
    updatePreviewRemoveButton();
    switchTab("preview");

    var preferred = opts.src || slot.convertedSrc || slot.src || cleanPath;
    if (req && preferred !== cleanPath) {
      try { if (!req("fs").existsSync(preferred)) preferred = cleanPath; } catch (ePref) { preferred = cleanPath; }
    }
    var restoredCur = dlState.curTime;
    if (restoredCur > 0) {
      var didSeek = false;
      var seekRestored = function () {
        if (didSeek) return;
        didSeek = true;
        dlPrevVid.removeEventListener("loadedmetadata", seekRestored);
        dlPrevAud.removeEventListener("loadedmetadata", seekRestored);
        try {
          var m = getActiveMediaEl();
          if (m) m.currentTime = restoredCur;
        } catch (eSeek) {}
      };
      dlPrevVid.addEventListener("loadedmetadata", seekRestored);
      dlPrevAud.addEventListener("loadedmetadata", seekRestored);
    }

    attachLocalPreviewSource(preferred, label, isAudio, Boolean(preferred !== cleanPath), seq);
    setStatus("Previewing " + label, "ok");
  }

  window.AetherPreview = {
    loadLocalFile: function (filePath, displayName, isAudio) {
      loadLocalPreviewFile(filePath, displayName, isAudio);
    }
  };

  function floatOrZero(v) {
    var n = parseFloat(v);
    return isFinite(n) && n > 0 ? n : 0;
  }

  // Video & Audio element sync handlers
  function onMasterLoadedMeta() {
    dlPrevLoading.style.display = "none";
    var master = getActiveMediaEl();
    if (!dlState.previewHlsLong && master && isFinite(master.duration) && master.duration > 0 && dlState.duration <= 0) {
      dlState.duration = master.duration;
      dlState.outTime = master.duration;
      if (dlStartIn.value.trim() || dlEndIn.value.trim()) {
        syncTimelineFromInputs(null);
      }
      var parsedDurTxt = formatDur(dlState.duration);
      if (dlState.localPreview) {
        dlInfoDur.textContent = parsedDurTxt;
      } else if (dlInfoDur.textContent.indexOf("LIVE") === 0) {
        dlInfoDur.textContent = parsedDurTxt + dlInfoDur.textContent.replace("LIVE/STREAM", "");
      }
      renderTimelineUI();
    }
  }
  dlPrevVid.addEventListener("loadedmetadata", onMasterLoadedMeta);
  dlPrevAud.addEventListener("loadedmetadata", onMasterLoadedMeta);

  dlPrevVid.addEventListener("canplay", function () { dlPrevLoading.style.display = "none"; });
  dlPrevAud.addEventListener("canplay", function () { if (dlState.isAudioOnly) dlPrevLoading.style.display = "none"; });
  dlPrevVid.addEventListener("waiting", function () {
    if (!dlState.scrubbing) dlPrevLoading.style.display = "flex";
    if (dlState.hasSeparateAudio) dlPrevAud.pause();
  });
  dlPrevVid.addEventListener("playing", function () {
    dlPrevLoading.style.display = "none";
    if (dlState.hasSeparateAudio && !dlState.scrubbing && dlState.kind !== "video_noaudio") {
      try { dlPrevAud.currentTime = dlPrevVid.currentTime; } catch (e) {}
      dlPrevAud.play().catch(function () {});
    }
  });
  dlPrevVid.addEventListener("play", function () {
    if (dlState.isAudioOnly) return;
    updatePlayButtonIcon(true);
    if (dlState.hasSeparateAudio && !dlState.scrubbing && dlState.kind !== "video_noaudio") {
      try { dlPrevAud.currentTime = dlPrevVid.currentTime; } catch (e) {}
      dlPrevAud.play().catch(function () {});
    }
    startPreviewTicker();
  });
  dlPrevVid.addEventListener("pause", function () {
    if (dlState.isAudioOnly) return;
    updatePlayButtonIcon(false);
    if (dlState.hasSeparateAudio) dlPrevAud.pause();
    stopPreviewTicker();
  });
  dlPrevAud.addEventListener("play", function () {
    if (!dlState.isAudioOnly) return;
    updatePlayButtonIcon(true);
    startPreviewTicker();
  });
  dlPrevAud.addEventListener("pause", function () {
    if (!dlState.isAudioOnly) return;
    updatePlayButtonIcon(false);
    stopPreviewTicker();
  });
  dlPrevVid.addEventListener("ended", function () {
    if (dlState.loop && dlState.duration > 0) {
      seekPreviewTo(dlState.inTime, true);
    }
  });
  dlPrevAud.addEventListener("ended", function () {
    if (dlState.isAudioOnly && dlState.loop && dlState.duration > 0) {
      seekPreviewTo(dlState.inTime, true);
    }
  });

  dlVideoStage.addEventListener("click", function () { togglePreviewPlay(); });
  dlPlayBtn.addEventListener("click", function () { togglePreviewPlay(); });
  document.getElementById("btn-dl-goto-in").addEventListener("click", function () {
    if (dlState.duration > 0) seekPreviewTo(dlState.inTime, false);
  });

  dlLoopBtn.addEventListener("click", function () {
    dlState.loop = !dlState.loop;
    dlLoopBtn.classList.toggle("is-on", dlState.loop);
  });

  dlSetInBtn.addEventListener("click", function () {
    if (!dlState.duration) return;
    var minSpan = Math.min(0.25, dlState.duration * 0.05);
    dlState.inTime = clampNum(dlState.curTime, 0, Math.max(0, dlState.outTime - minSpan));
    syncInputsFromTimeline();
    renderTimelineUI();
  });

  dlSetOutBtn.addEventListener("click", function () {
    if (!dlState.duration) return;
    var minSpan = Math.min(0.25, dlState.duration * 0.05);
    dlState.outTime = clampNum(dlState.curTime, Math.min(dlState.duration, dlState.inTime + minSpan), dlState.duration);
    syncInputsFromTimeline();
    renderTimelineUI();
  });

  // Timeline drag engine (IN handle, OUT handle, selection slide, playhead scrub)
  var tlDrag = { active: false, mode: "", startX: 0, startIn: 0, startOut: 0, rect: null, moved: false, wasPlaying: false };

  function timeFromClientX(clientX, rect) {
    if (!rect || !rect.width || !dlState.duration) return 0;
    return clampNum((clientX - rect.left) / rect.width, 0, 1) * dlState.duration;
  }

  var dlInlineInBtn = document.getElementById("btn-dl-inline-in");
  var dlInlineOutBtn = document.getElementById("btn-dl-inline-out");
  if (dlInlineInBtn) dlInlineInBtn.addEventListener("click", function () { if (dlSetInBtn) dlSetInBtn.click(); });
  if (dlInlineOutBtn) dlInlineOutBtn.addEventListener("click", function () { if (dlSetOutBtn) dlSetOutBtn.click(); });
  renderTimelineUI();

  function bindDlTimelineTrack(trackEl, inHandleEl, outHandleEl, selEl, inSel, outSel, selCss) {
    if (!trackEl) return;
    trackEl.addEventListener("mousedown", function (e) {
      if (!dlState.duration || dlState.duration <= 0) return;
      e.preventDefault();
      trackEl.focus();
      var rect = trackEl.getBoundingClientRect();
      tlTrackWidth = rect.width || tlTrackWidth;
      var target = e.target;
      var mode = "scrub";
      if (target === inHandleEl || (target.closest && target.closest(inSel))) mode = "in";
      else if (target === outHandleEl || (target.closest && target.closest(outSel))) mode = "out";
      else if ((target === selEl || (target.closest && target.closest(selCss))) && (dlState.inTime > 0.05 || dlState.outTime < dlState.duration - 0.05)) mode = "pending_move";

      var master = getActiveMediaEl();
      var wasPlaying = Boolean(master && !master.paused);
      if (wasPlaying) master.pause();
      dlState.scrubbing = true;
      tlDrag = { active: true, mode: mode, startX: e.clientX, startIn: dlState.inTime, startOut: dlState.outTime, rect: rect, moved: false, wasPlaying: wasPlaying };

      if (mode === "scrub") {
        seekPreviewTo(timeFromClientX(e.clientX, rect));
      }
    });
  }

  bindDlTimelineTrack(dlTlTrack, dlTlIn, dlTlOut, dlTlSel, "#dl-tl-in", "#dl-tl-out", "#dl-tl-sel");
  bindDlTimelineTrack(dlInlineTlTrack, dlInlineTlIn, dlInlineTlOut, dlInlineTlSel, "#dl-inline-tl-in", "#dl-inline-tl-out", "#dl-inline-tl-sel");

  window.addEventListener("mousemove", function (e) {
    if (!tlDrag.active || !dlState.duration) return;
    var dur = dlState.duration;
    var minSpan = Math.min(0.25, dur * 0.05);
    if (Math.abs(e.clientX - tlDrag.startX) > 3) tlDrag.moved = true;

    if (tlDrag.mode === "pending_move") {
      if (!tlDrag.moved) return;
      tlDrag.mode = "move";
    }

    if (tlDrag.mode === "in") {
      var tIn = clampNum(timeFromClientX(e.clientX, tlDrag.rect), 0, Math.max(0, dlState.outTime - minSpan));
      dlState.inTime = tIn;
      syncInputsFromTimeline();
      seekPreviewTo(tIn);
    } else if (tlDrag.mode === "out") {
      var tOut = clampNum(timeFromClientX(e.clientX, tlDrag.rect), Math.min(dur, dlState.inTime + minSpan), dur);
      dlState.outTime = tOut;
      syncInputsFromTimeline();
      seekPreviewTo(tOut);
    } else if (tlDrag.mode === "move") {
      var dx = e.clientX - tlDrag.startX;
      var dt = tlDrag.rect && tlDrag.rect.width ? (dx / tlDrag.rect.width) * dur : 0;
      var span = tlDrag.startOut - tlDrag.startIn;
      var newIn = clampNum(tlDrag.startIn + dt, 0, Math.max(0, dur - span));
      dlState.inTime = newIn;
      dlState.outTime = newIn + span;
      syncInputsFromTimeline();
      seekPreviewTo(newIn);
    } else {
      seekPreviewTo(timeFromClientX(e.clientX, tlDrag.rect));
    }
  });

  window.addEventListener("mouseup", function (e) {
    if (!tlDrag.active) return;
    if (dlState.seekTimer) { clearTimeout(dlState.seekTimer); dlState.seekTimer = 0; }
    var targetSec = dlState.lastDragSeekSec;
    if (tlDrag.mode === "pending_move" && !tlDrag.moved) {
      targetSec = timeFromClientX(e.clientX, tlDrag.rect);
    }
    var resume = tlDrag.wasPlaying;
    tlDrag.active = false;
    dlState.scrubbing = false;
    dlState.lastDragSeekSec = null;
    if (targetSec !== null && targetSec !== undefined) {
      seekPreviewTo(targetSec, resume);
    } else if (resume) {
      var master = getActiveMediaEl();
      if (master) master.play().catch(function () {});
    }
  });

  dlTlTrack.addEventListener("keydown", function (e) {
    if (!dlState.duration) return;
    if (e.key === " ") {
      e.preventDefault();
      togglePreviewPlay();
    } else if (e.key === "i" || e.key === "I") {
      e.preventDefault();
      dlSetInBtn.click();
    } else if (e.key === "o" || e.key === "O") {
      e.preventDefault();
      dlSetOutBtn.click();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      var step = e.shiftKey ? 0.1 : 0.5;
      seekPreviewTo(dlState.curTime + (e.key === "ArrowRight" ? step : -step));
    }
  });

  dlStartIn.addEventListener("change", function () { syncTimelineFromInputs("in"); });
  dlEndIn.addEventListener("change", function () { syncTimelineFromInputs("out"); });

  function clearDlInfoBar() {
    dlInfoBar.style.display = "none";
    dlInfoTitle.textContent = "—";
    dlInfoDur.textContent = "—";
  }

  function clearDlSources() {
    dlState.sources = [];
    dlState.selectedSourceIdx = 0;
    dlState.activeSourceUrl = "";
    dlState.activeHeaders = null;
    if (dlSourceSel) dlSourceSel.innerHTML = "";
    if (dlSourceRow) dlSourceRow.style.display = "none";
  }

  function populateDlSources(sources, selectedIdx) {
    if (!dlSourceRow || !dlSourceSel || !Array.isArray(sources) || !sources.length) {
      clearDlSources();
      return;
    }
    dlState.sources = sources;
    dlState.selectedSourceIdx = (selectedIdx >= 0 && selectedIdx < sources.length) ? selectedIdx : 0;
    dlSourceSel.innerHTML = "";
    sources.forEach(function (src, idx) {
      var opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = (idx + 1) + ". " + (src.label || ("Source " + (idx + 1)));
      dlSourceSel.appendChild(opt);
    });
    dlSourceSel.value = String(dlState.selectedSourceIdx);
    dlSourceRow.style.display = sources.length > 1 ? "flex" : "none";
  }

  function setDlProgress(pct, txt) {
    var p = Math.max(0, Math.min(100, Math.round(pct)));
    dlStatusTxt.textContent = txt;
    dlPctTxt.textContent = p + "%";
    dlProgFill.style.width = p + "%";
  }

  function resetMediaDownloaderUI() {
    dlState.probeSeq++;
    if (dlState.probeProc) { try { dlState.probeProc.kill(); } catch (eP) {} dlState.probeProc = null; }
    stopAndClearPreview();
    dlUrlIn.value = "";
    clearDlInfoBar();
    clearDlSources();
    dlStartIn.value = "";
    dlEndIn.value = "";
    setDlProgress(0, DL_READY_MSG);
  }

  function setDlRunning(running) {
    dlState.running = running;
    dlRunBtn.classList.toggle("is-stop", running);
    dlRunLbl.textContent = running ? "STOP DOWNLOAD" : "DOWNLOAD MEDIA";
  }

  function runDlProbe(url, explicitSourceObj, explicitIdx, withPreview) {
    var cleanUrl = (url || "").trim();
    if (!cleanUrl) { setStatus("Enter or paste a video URL first.", "warn"); return; }
    var pt = findProjectPythonTool("media_tools.py");
    if (!pt) { setStatus("Python media engine not found.", "error"); return; }
    var openPreview = withPreview !== false;

    var mySeq = ++dlState.probeSeq;
    if (dlState.probeProc) { try { dlState.probeProc.kill(); } catch (eKill) {} dlState.probeProc = null; }
    stopAndClearPreview();
    if (!explicitSourceObj) clearDlSources();
    setDlProgress(18, explicitSourceObj ? "SWITCHING SOURCE..." : (openPreview ? "LOADING LIVE PREVIEW..." : "FETCHING MEDIA DETAILS..."));

    var probeArgs = [pt.scriptPath, "--mode", "probe", "--url", cleanUrl];
    if (explicitSourceObj && explicitSourceObj.url) {
      probeArgs.push("--source-url", explicitSourceObj.url, "--skip-page-meta");
      if (explicitSourceObj.headers) {
        probeArgs.push("--headers-json", JSON.stringify(explicitSourceObj.headers));
      }
    }

    var savedTitle = explicitSourceObj ? (dlInfoTitle.textContent || "") : "";
    var savedThumb = (explicitSourceObj && dlPrevVid.getAttribute("poster")) || "";
    var spawnOptsP = { windowsHide: true };
    if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
      spawnOptsP.env = window.AetherCore.getSpawnEnv();
    }
    var child = pt.spawn(pt.pyExe, probeArgs, spawnOptsP);
    dlState.probeProc = child;
    var outBuf = "";
    child.stdout.on("data", function (d) { outBuf += d.toString(); });
    child.on("close", function () {
      if (dlState.probeProc === child) dlState.probeProc = null;
      if (mySeq !== dlState.probeSeq) return;
      var lines = outBuf.trim().split(/\r?\n/);
      var parsed = null;
      for (var k = lines.length - 1; k >= 0; k--) {
        if (lines[k].indexOf("DONE_JSON:") === 0) {
          try { parsed = JSON.parse(lines[k].slice(10)); } catch (eJ) {}
          break;
        }
      }
      if (!parsed || !parsed.ok) {
        setDlProgress(0, openPreview ? "PREVIEW UNAVAILABLE" : "DETAILS UNAVAILABLE");
        setStatus((parsed && parsed.msg) || "Could not extract stream — site may block automation or lack direct media.", "warn");
        return;
      }
      if (savedTitle && savedTitle !== "—" && (!parsed.title || parsed.title === "Untitled Media" || parsed.title === "Media Stream")) {
        parsed.title = savedTitle;
      }
      if (savedThumb && !parsed.thumbnail) parsed.thumbnail = savedThumb;
      dlInfoBar.style.display = "flex";
      dlInfoTitle.textContent = parsed.title || "Media Ready";
      var durTxt = parsed.duration > 0 ? formatDur(parsed.duration) : "LIVE/STREAM";
      var maxH = (parsed.heights && parsed.heights.length) ? (" · " + parsed.heights[0] + "p") : "";
      dlInfoDur.textContent = durTxt + maxH;
      dlState.activeSourceUrl = parsed.activeSourceUrl || (explicitSourceObj ? explicitSourceObj.url : "");
      dlState.activeHeaders = parsed.activeHeaders || (explicitSourceObj ? explicitSourceObj.headers : null);
      if (Array.isArray(parsed.sources) && parsed.sources.length) {
        populateDlSources(parsed.sources, parsed.selectedSourceIndex || 0);
      } else if (explicitSourceObj && dlState.sources.length && explicitIdx !== undefined) {
        dlState.selectedSourceIdx = explicitIdx;
      }
      setDlProgress(0, openPreview ? "PREVIEW READY · SCRUB & CUT RANGE" : "DETAILS READY · LOAD TO PREVIEW OR DOWNLOAD");
      if (openPreview) {
        loadPreviewMedia(parsed);
        if (!explicitSourceObj) {
          switchTab("preview");
          measureTlTrack();
        }
      }
    });
  }

  if (dlSourceSel) {
    dlSourceSel.addEventListener("change", function () {
      if (dlState.running) return;
      var idx = parseInt(dlSourceSel.value, 10);
      var src = (dlState.sources && dlState.sources[idx]) ? dlState.sources[idx] : null;
      if (!src) return;
      dlState.selectedSourceIdx = idx;
      dlState.activeSourceUrl = src.url || "";
      dlState.activeHeaders = src.headers || null;
      runDlProbe(dlUrlIn.value, src, idx);
    });
  }

  dlUrlIn.addEventListener("input", function () {
    if (!dlState.running) {
      dlState.probeSeq++;
      if (dlState.probeProc) { try { dlState.probeProc.kill(); } catch (e) {} dlState.probeProc = null; }
      clearDlInfoBar();
      clearDlSources();
      stopAndClearPreview();
      if (!dlUrlIn.value.trim()) setDlProgress(0, DL_READY_MSG);
    }
  });

  dlUrlIn.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !dlState.running) {
      e.preventDefault();
      runDlProbe(dlUrlIn.value);
    }
  });

  dlUrlIn.addEventListener("paste", function () {
    if (dlState.running) return;
    setTimeout(function () {
      var v = dlUrlIn.value.trim();
      if (/^https?:\/\//i.test(v)) runDlProbe(v, null, undefined, false);
    }, 30);
  });

  window.AetherDownloader = {
    sendUrl: function (url, autoProbe) {
      var clean = String(url || "").trim();
      if (!clean) return false;
      switchTab("assets");
      if (dlUrlIn) {
        dlUrlIn.value = clean;
        clearDlInfoBar();
        clearDlSources();
        stopAndClearPreview();
      }
      if (autoProbe !== false && /^https?:\/\//i.test(clean) && !dlState.running) {
        runDlProbe(clean, null, undefined, false);
      }
      setStatus("URL loaded into Media Downloader.", "ok");
      return true;
    }
  };

  window.addEventListener("resize", measureTlTrack);

  window.addEventListener("beforeunload", function () {
    if (dlState.proc) { try { dlState.proc.kill(); } catch (e) {} dlState.proc = null; }
    if (dlState.probeProc) { try { dlState.probeProc.kill(); } catch (e2) {} dlState.probeProc = null; }
    cleanupPreviewSession();
    if (previewProxy.server) { try { previewProxy.server.close(); } catch (e3) {} previewProxy.server = null; }
  });

  document.getElementById("btn-dl-paste").addEventListener("click", function () {
    var pt = findProjectPythonTool("media_tools.py");
    var applyUrl = function (val) {
      dlUrlIn.value = val;
      clearDlInfoBar();
      if (/^https?:\/\//i.test(val)) {
        runDlProbe(val, null, undefined, false);
      } else {
        stopAndClearPreview();
        setDlProgress(0, DL_READY_MSG);
      }
    };
    var readViaPowerShell = function () {
      if (!pt) return;
      var ps = pt.spawn("powershell.exe", ["-NoProfile", "-sta", "-Command", "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::GetText()"], { windowsHide: true });
      var b = "";
      ps.stdout.on("data", function (d) { b += d.toString(); });
      ps.on("close", function () { if (b.trim()) applyUrl(b.trim()); });
    };
    if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
      navigator.clipboard.readText().then(function (txt) {
        if (txt && txt.trim()) {
          applyUrl(txt.trim());
          return;
        }
        throw new Error("empty");
      }).catch(readViaPowerShell);
    } else {
      readViaPowerShell();
    }
  });

  document.querySelectorAll("#dl-kind-seg .band-btn").forEach(function (b) {
    b.addEventListener("click", function () {
      if (dlState.running) return;
      dlState.kind = b.getAttribute("data-dkind");
      document.querySelectorAll("#dl-kind-seg .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
      var isAudio = dlState.kind === "audio";
      if (dlQualRow) dlQualRow.style.display = isAudio ? "none" : "";
      if (dlAfmtRow) dlAfmtRow.style.display = isAudio ? "" : "none";
      updatePreviewModeVisuals();
    });
  });

  document.querySelectorAll("#dl-qual-seg .band-btn").forEach(function (b) {
    b.addEventListener("click", function () {
      if (dlState.running) return;
      dlState.quality = b.getAttribute("data-dqual");
      document.querySelectorAll("#dl-qual-seg .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
    });
  });

  document.querySelectorAll("#dl-afmt-seg .band-btn").forEach(function (b) {
    b.addEventListener("click", function () {
      if (dlState.running) return;
      dlState.audioFmt = b.getAttribute("data-dafmt");
      document.querySelectorAll("#dl-afmt-seg .band-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
    });
  });

  dlAutoImpBtn.addEventListener("click", function () {
    dlState.autoImport = !dlState.autoImport;
    dlAutoImpBtn.classList.toggle("is-on", dlState.autoImport);
  });

  function resetDlTrimRange() {
    dlStartIn.value = "";
    dlEndIn.value = "";
    if (dlState.duration > 0) {
      dlState.inTime = 0;
      dlState.outTime = dlState.duration;
      renderTimelineUI();
    }
  }
  document.getElementById("btn-dl-clrtrim").addEventListener("click", resetDlTrimRange);
  document.getElementById("btn-dl-reset").addEventListener("click", resetDlTrimRange);

  if (pvRemoveBtn) {
    pvRemoveBtn.addEventListener("click", function () {
      if (dlState.activePreviewId && findPreviewSlot(dlState.activePreviewId)) {
        removePreviewSlot(dlState.activePreviewId, true);
        return;
      }
      stopAndClearPreview();
      dlState.activePreviewId = "";
      clearDlInfoBar();
      setDlProgress(0, DL_READY_MSG);
      renderPreviewSessions();
      setStatus("Preview removed.", "ok");
    });
  }

  document.getElementById("btn-dl-folder").addEventListener("click", function () {
    runJSX("Aether.pickFolder()", function (d) {
      if (d && d.path) {
        dlState.customDir = d.path;
        localStorage.setItem("aether_dl_dir", d.path);
        setStatus("Downloads folder set to " + d.path, "ok");
      }
    });
  });

  document.getElementById("btn-dl-probe").addEventListener("click", function () {
    runDlProbe(dlUrlIn.value);
  });

  dlRunBtn.addEventListener("click", function () {
    if (dlState.running) {
      if (dlState.proc) { try { dlState.proc.kill(); } catch (eK) {} dlState.proc = null; }
      setDlRunning(false);
      setDlProgress(0, "DOWNLOAD STOPPED BY USER");
      setStatus("Download cancelled.", "warn");
      return;
    }

    var url = dlUrlIn.value.trim();
    if (!url) { setStatus("Paste a video/audio/m3u8 URL first.", "warn"); return; }
    var pt = findProjectPythonTool("media_tools.py");
    if (!pt) { setStatus("Python media engine not found.", "error"); return; }

    var activeMedia = getActiveMediaEl();
    if (activeMedia && !activeMedia.paused) activeMedia.pause();

    setDlRunning(true);
    setDlProgress(3, "PREPARING DOWNLOAD...");

    resolveProjMediaDir("Aether_Downloads", dlState.customDir, function (outDir) {
      if (!dlState.running) return;
      var args = [
        pt.scriptPath,
        "--mode", "download",
        "--url", url,
        "--out-dir", outDir,
        "--kind", dlState.kind,
        "--quality", dlState.quality,
        "--audio-fmt", dlState.audioFmt,
        "--start", dlStartIn.value.trim(),
        "--end", dlEndIn.value.trim()
      ];
      if (dlState.activeSourceUrl) {
        args.push("--source-url", dlState.activeSourceUrl);
        if (dlState.activeHeaders) {
          args.push("--headers-json", JSON.stringify(dlState.activeHeaders));
        }
      }

      var spawnOpts = { windowsHide: true };
      if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
        spawnOpts.env = window.AetherCore.getSpawnEnv();
      }
      var child = pt.spawn(pt.pyExe, args, spawnOpts);
      dlState.proc = child;
      var lineBuf = "";
      var finalRes = null;

      child.stdout.on("data", function (chunk) {
        lineBuf += chunk.toString();
        var nl;
        while ((nl = lineBuf.indexOf("\n")) !== -1) {
          var ln = lineBuf.slice(0, nl).trim();
          lineBuf = lineBuf.slice(nl + 1);
          if (ln.indexOf("PROGRESS:") === 0) {
            var parts = ln.split(":");
            var pct = parseFloat(parts[1]) || 0;
            var msg = parts.slice(2).join(":");
            setDlProgress(pct, msg);
          } else if (ln.indexOf("DONE_JSON:") === 0) {
            try { finalRes = JSON.parse(ln.slice(10)); } catch (eJ) {}
          }
        }
      });

      child.on("close", function () {
        if (!dlState.running) return; // User stopped manually
        dlState.proc = null;
        setDlRunning(false);

        if (lineBuf.trim().indexOf("DONE_JSON:") === 0) {
          try { finalRes = JSON.parse(lineBuf.trim().slice(10)); } catch (eJ2) {}
        }

        if (!finalRes || !finalRes.ok || !finalRes.path) {
          var errMsg = (finalRes && finalRes.msg) || "Download failed — check URL or format.";
          setDlProgress(0, "DOWNLOAD FAILED");
          setStatus(errMsg, "error");
          return;
        }

        if (dlState.autoImport) {
          setDlProgress(98, "IMPORTING TO AFTER EFFECTS...");
          runJSX('Aether.importAsset("' + esc(finalRes.path) + '", true)', function () {
            resetMediaDownloaderUI();
            setStatus("Downloaded & added to comp: " + (finalRes.title || "Media") + " — ready for next.", "ok");
          }, function (err) {
            if (finalRes.title) {
              dlInfoBar.style.display = "flex";
              dlInfoTitle.textContent = finalRes.title;
              dlInfoDur.textContent = finalRes.ext || "DONE";
            }
            setDlProgress(100, "SAVED · " + (finalRes.ext || "MEDIA"));
            setStatus("Saved to: " + finalRes.path + (err ? (" (" + err + ")") : ""), "warn");
          }, true);
        } else {
          resetMediaDownloaderUI();
          setStatus("Saved to: " + finalRes.path + " — ready for next.", "ok");
        }
      });
    });
  });

  // ==================== TEXT TAB: CHARACTER & PARAGRAPH ====================
  (function initTextPanel() {
    var txIds = [
      "btn-tx-read", "tx-layer-tag", "btn-tx-new", "btn-tx-front", "btn-tx-apply",
      "tx-font", "tx-font-wrap", "tx-font-count", "btn-tx-font-refresh", "btn-tx-font-import",
      "btn-tx-font-export", "tx-font-file-in", "tx-font-combo", "btn-tx-font-dd",
      "tx-font-menu", "tx-font-exp-bar", "btn-tx-exp-comp", "btn-tx-exp-vis",
      "btn-tx-exp-clr", "btn-tx-exp-go", "tx-font-list",
      "tx-size", "tx-leading", "tx-tracking", "tx-kerning", "tx-baseline",
      "tx-hscale", "tx-vscale", "tx-stroke-width", "tx-fill-color", "tx-fill-hex", "tx-fill-on",
      "tx-stroke-color", "tx-stroke-hex", "tx-stroke-on", "tx-caps-all", "tx-caps-small", "tx-super",
      "tx-sub", "tx-underline", "tx-strike", "tx-faux-bold", "tx-faux-italic",
      "tx-align-seg", "tx-indent-left", "tx-indent-first", "tx-indent-right",
      "tx-space-before", "tx-space-after", "tx-hyphenate", "tx-wordwrap",
      "tx-preview-box", "tx-preview-text"
    ];
    var txEl = {};
    for (var ti = 0; ti < txIds.length; ti++) {
      txEl[txIds[ti]] = document.getElementById(txIds[ti]);
    }
    if (!txEl["btn-tx-apply"]) return;

    var txAlign = 0;
    var txFonts = [];
    var txFontMap = {};
    var txImportedFonts = [];
    var txFontsLoaded = false;
    var txFontsLoading = false;
    var txMenuOpen = false;
    var txExportMode = false;
    var txSelectedExport = {};
    var txActiveIdx = -1;
    var txVisibleItems = [];
    var txWinFontMap = null;

    var TX_FALLBACK_FONTS = [
      { ps: "ArialMT", fam: "Arial", sty: "Regular", loc: "" },
      { ps: "Arial-BoldMT", fam: "Arial", sty: "Bold", loc: "" },
      { ps: "Arial-ItalicMT", fam: "Arial", sty: "Italic", loc: "" },
      { ps: "Arial-BoldItalicMT", fam: "Arial", sty: "Bold Italic", loc: "" },
      { ps: "Calibri", fam: "Calibri", sty: "Regular", loc: "" },
      { ps: "Calibri-Bold", fam: "Calibri", sty: "Bold", loc: "" },
      { ps: "Consolas", fam: "Consolas", sty: "Regular", loc: "" },
      { ps: "CourierNewPSMT", fam: "Courier New", sty: "Regular", loc: "" },
      { ps: "Georgia", fam: "Georgia", sty: "Regular", loc: "" },
      { ps: "Helvetica", fam: "Helvetica", sty: "Regular", loc: "" },
      { ps: "Helvetica-Bold", fam: "Helvetica", sty: "Bold", loc: "" },
      { ps: "Impact", fam: "Impact", sty: "Regular", loc: "" },
      { ps: "Montserrat-Regular", fam: "Montserrat", sty: "Regular", loc: "" },
      { ps: "Montserrat-Bold", fam: "Montserrat", sty: "Bold", loc: "" },
      { ps: "Poppins-Regular", fam: "Poppins", sty: "Regular", loc: "" },
      { ps: "Poppins-Bold", fam: "Poppins", sty: "Bold", loc: "" },
      { ps: "Roboto-Regular", fam: "Roboto", sty: "Regular", loc: "" },
      { ps: "Roboto-Bold", fam: "Roboto", sty: "Bold", loc: "" },
      { ps: "SegoeUI", fam: "Segoe UI", sty: "Regular", loc: "" },
      { ps: "SegoeUI-Bold", fam: "Segoe UI", sty: "Bold", loc: "" },
      { ps: "Tahoma", fam: "Tahoma", sty: "Regular", loc: "" },
      { ps: "TimesNewRomanPSMT", fam: "Times New Roman", sty: "Regular", loc: "" },
      { ps: "TrebuchetMS", fam: "Trebuchet MS", sty: "Regular", loc: "" },
      { ps: "Verdana", fam: "Verdana", sty: "Regular", loc: "" }
    ];

    function txNum(id) {
      var el = txEl[id];
      var v = parseFloat(el && el.value);
      return isFinite(v) ? v : 0;
    }
    function txCheck(id) {
      return !!(txEl[id] && txEl[id].checked);
    }
    function txVal(id) {
      return txEl[id] ? String(txEl[id].value || "") : "";
    }

    function txNodeMods() {
      if (typeof require !== "function") return null;
      try {
        return {
          fs: require("fs"),
          path: require("path"),
          os: require("os"),
          cp: require("child_process")
        };
      } catch (e) {
        return null;
      }
    }

    function txNormKey(s) {
      return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    }

    function txExtendPathToFs(p) {
      var s = String(p || "").trim();
      if (!s) return "";
      if (/^\/[a-zA-Z]\//.test(s)) {
        s = s.charAt(1).toUpperCase() + ":" + s.slice(2);
      }
      return s.replace(/\//g, "\\");
    }

    function txMakeFontEntry(raw) {
      var ps = String((raw && (raw.ps || raw.postScriptName || raw.name)) || "").trim();
      if (!ps) return null;
      var fam = String((raw && (raw.fam || raw.familyName)) || "").trim();
      var sty = String((raw && (raw.sty || raw.styleName)) || "").trim();
      var loc = String((raw && (raw.loc || raw.location)) || "").trim();
      var displayName = fam ? (sty && sty.toLowerCase() !== "regular" ? (fam + " " + sty) : fam) : ps;
      return {
        ps: ps,
        fam: fam || ps.replace(/[-_]/g, " "),
        sty: sty || "",
        loc: loc,
        cssFam: String((raw && raw.cssFam) || "").trim(),
        imported: !!(raw && raw.imported),
        comp: !!(raw && raw.comp),
        display: displayName,
        search: (ps + " " + fam + " " + sty + " " + displayName).toLowerCase()
      };
    }

    function txSetFontsCatalog(list) {
      var merged = {};
      var out = [];
      function pushItem(raw) {
        var entry = txMakeFontEntry(raw);
        if (!entry) return;
        if (merged[entry.ps]) {
          if (entry.imported) merged[entry.ps].imported = true;
          if (entry.cssFam) merged[entry.ps].cssFam = entry.cssFam;
          if (entry.loc && !merged[entry.ps].loc) merged[entry.ps].loc = entry.loc;
          return;
        }
        merged[entry.ps] = entry;
        out.push(entry);
      }
      for (var k = 0; k < txImportedFonts.length; k++) pushItem(txImportedFonts[k]);
      for (var i = 0; i < list.length; i++) pushItem(list[i]);
      out.sort(function (a, b) {
        if (a.imported !== b.imported) return a.imported ? -1 : 1;
        return a.display.localeCompare(b.display) || a.ps.localeCompare(b.ps);
      });
      txFonts = out;
      txFontMap = merged;
      txUpdateFontCount();
      if (txMenuOpen) txRenderFontList();
      txUpdatePreview();
    }

    function txUpdateFontCount(matchedCount) {
      var el = txEl["tx-font-count"];
      if (!el) return;
      if (txFontsLoading) {
        el.textContent = "(loading...)";
        return;
      }
      if (!txFonts.length) {
        el.textContent = "";
        return;
      }
      if (typeof matchedCount === "number" && matchedCount !== txFonts.length) {
        el.textContent = "(" + matchedCount + "/" + txFonts.length + ")";
      } else {
        el.textContent = "(" + txFonts.length + ")";
      }
    }

    function txScanWinFonts(cb) {
      if (txWinFontMap) {
        if (cb) cb(txWinFontMap);
        return;
      }
      var n = txNodeMods();
      if (!n) {
        txWinFontMap = { byKey: {}, fileKeys: {}, dirs: [] };
        if (cb) cb(txWinFontMap);
        return;
      }
      var winDir = process.env.WINDIR || "C:\\Windows";
      var localFontsDir = n.path.join(
        process.env.LOCALAPPDATA || n.path.join(n.os.homedir(), "AppData", "Local"),
        "Microsoft", "Windows", "Fonts"
      );
      var sysFontsDir = n.path.join(winDir, "Fonts");
      var map = { byKey: {}, fileKeys: {}, dirs: [localFontsDir, sysFontsDir] };

      function addFileEntry(fullPath) {
        var ext = n.path.extname(fullPath).toLowerCase();
        if (!/^\.(ttf|otf|ttc|woff|woff2)$/.test(ext)) return;
        var stem = txNormKey(n.path.basename(fullPath, ext));
        if (stem && !map.fileKeys[stem]) map.fileKeys[stem] = fullPath;
      }

      map.dirs.forEach(function (dir) {
        try {
          if (!n.fs.existsSync(dir)) return;
          var entries = n.fs.readdirSync(dir);
          for (var i = 0; i < entries.length; i++) {
            addFileEntry(n.path.join(dir, entries[i]));
          }
        } catch (eDir) {}
      });

      function parseRegOutput(stdout, defaultDir) {
        var lines = String(stdout || "").split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
          var m = lines[i].match(/^\s*(.+?)\s+REG_SZ\s+(.+?)\s*$/);
          if (!m) continue;
          var regName = m[1].replace(/\s*\((TrueType|OpenType|All Res|TTC)\)\s*$/i, "").trim();
          var valPath = m[2].trim();
          var resolved = n.path.isAbsolute(valPath) ? valPath : n.path.join(defaultDir, valPath);
          if (!n.fs.existsSync(resolved)) {
            var alt = n.path.join(localFontsDir, n.path.basename(valPath));
            if (n.fs.existsSync(alt)) resolved = alt;
            else {
              var altSys = n.path.join(sysFontsDir, n.path.basename(valPath));
              if (n.fs.existsSync(altSys)) resolved = altSys;
            }
          }
          if (n.fs.existsSync(resolved)) {
            var key = txNormKey(regName);
            if (key && !map.byKey[key]) map.byKey[key] = resolved;
            addFileEntry(resolved);
          }
        }
      }

      n.cp.exec('reg query "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts"', { maxBuffer: 4 * 1024 * 1024 }, function (_e1, out1) {
        parseRegOutput(out1, sysFontsDir);
        n.cp.exec('reg query "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts"', { maxBuffer: 2 * 1024 * 1024 }, function (_e2, out2) {
          parseRegOutput(out2, localFontsDir);
          txWinFontMap = map;
          if (cb) cb(map);
        });
      });
    }

    function txResolveDiskFile(entry, map) {
      var n = txNodeMods();
      if (!n || !entry) return "";
      var candLoc = txExtendPathToFs(entry.loc);
      if (candLoc) {
        try { if (n.fs.existsSync(candLoc) && n.fs.statSync(candLoc).isFile()) return candLoc; } catch (e1) {}
      }
      if (!map) return "";
      var keys = [
        txNormKey(entry.fam + entry.sty),
        txNormKey(entry.ps),
        txNormKey(entry.fam + (entry.sty === "Regular" ? "" : entry.sty)),
        txNormKey(entry.fam),
        txNormKey(entry.ps.replace(/mt$/i, ""))
      ];
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (!k) continue;
        if (map.byKey[k]) return map.byKey[k];
        if (map.fileKeys[k]) return map.fileKeys[k];
      }
      return "";
    }

    function txRegisterBrowserFontFace(fontName, dataOrPath, cb) {
      if (typeof FontFace !== "function" || !document.fonts) {
        if (cb) cb(false);
        return;
      }
      try {
        var src = dataOrPath;
        if (typeof src === "string") {
          src = 'url("' + toFileUrl(src).replace(/"/g, '\\"') + '")';
        }
        var face = new FontFace(fontName, src);
        face.load().then(function (loaded) {
          document.fonts.add(loaded);
          if (cb) cb(true);
        }).catch(function () {
          if (cb) cb(false);
        });
      } catch (e) {
        if (cb) cb(false);
      }
    }

    function txLoadFonts(force) {
      if (txFontsLoading) return;
      if (txFontsLoaded && !force && txFonts.length) return;
      if (!force) {
        var cachedF = readMemoryCacheJson("fonts.json");
        if (cachedF && Array.isArray(cachedF.fonts) && cachedF.fonts.length) {
          txFontsLoaded = true;
          txSetFontsCatalog(cachedF.fonts);
          txScanWinFonts();
          return;
        }
      }
      txFontsLoading = true;
      txUpdateFontCount();

      function finishWith(list) {
        txFontsLoading = false;
        txFontsLoaded = true;
        txSetFontsCatalog(list);
        txScanWinFonts();
      }

      runJSX("Aether.textGetFonts()", function (d) {
        var hasAeFonts = Boolean(d && Array.isArray(d.fonts) && d.fonts.length);
        var arr = hasAeFonts ? d.fonts : TX_FALLBACK_FONTS;
        if (hasAeFonts) writeMemoryCacheJson("fonts.json", { fonts: arr });
        finishWith(arr);
      }, function () {
        txScanWinFonts(function (map) {
          var nodeList = [];
          var seen = {};
          var keys = Object.keys(map.fileKeys || {});
          for (var i = 0; i < keys.length; i++) {
            var p = map.fileKeys[keys[i]];
            var n = txNodeMods();
            var base = n ? n.path.basename(p, n.path.extname(p)) : keys[i];
            if (!seen[base]) {
              seen[base] = true;
              nodeList.push({ ps: base, fam: base.replace(/[-_]/g, " "), sty: "", loc: p });
            }
          }
          finishWith(nodeList.length ? nodeList : TX_FALLBACK_FONTS);
        });
      }, true);
    }

    function txUpdateExportBtn() {
      var btn = txEl["btn-tx-exp-go"];
      if (!btn) return;
      var count = Object.keys(txSelectedExport).length;
      btn.textContent = "Export (" + count + ")";
    }

    function txSetMenuOpen(open) {
      txMenuOpen = !!open;
      if (txEl["tx-font-menu"]) txEl["tx-font-menu"].classList.toggle("hidden", !txMenuOpen);
      if (txEl["btn-tx-font-dd"]) txEl["btn-tx-font-dd"].classList.toggle("active", txMenuOpen);
      if (txMenuOpen) {
        if (!txFontsLoaded && !txFontsLoading) txLoadFonts(false);
        txRenderFontList();
      } else {
        txActiveIdx = -1;
      }
    }

    function txSetExportMode(on) {
      txExportMode = !!on;
      if (txEl["btn-tx-font-export"]) txEl["btn-tx-font-export"].classList.toggle("active", txExportMode);
      if (txEl["tx-font-exp-bar"]) txEl["tx-font-exp-bar"].classList.toggle("hidden", !txExportMode);
      if (txExportMode) {
        txSetMenuOpen(true);
      } else {
        txRenderFontList();
      }
      txUpdateExportBtn();
    }

    function txFilterFonts(query) {
      var q = String(query || "").trim().toLowerCase();
      if (!q) return txFonts;
      var tokens = q.split(/\s+/).filter(Boolean);
      var out = [];
      for (var i = 0; i < txFonts.length; i++) {
        var hay = txFonts[i].search;
        var hit = true;
        for (var t = 0; t < tokens.length; t++) {
          if (hay.indexOf(tokens[t]) === -1) {
            hit = false;
            break;
          }
        }
        if (hit) out.push(txFonts[i]);
      }
      return out;
    }

    function txSelectFontItem(entry) {
      if (!entry) return;
      if (txEl["tx-font"]) txEl["tx-font"].value = entry.ps;
      txUpdatePreview();
      if (!txExportMode) txSetMenuOpen(false);
    }

    function txRenderFontList() {
      var listEl = txEl["tx-font-list"];
      if (!listEl) return;
      var query = txVal("tx-font");
      var curVal = query.trim();
      var matches = txFilterFonts(query);
      txUpdateFontCount(matches.length);

      var MAX_ROWS = 180;
      var slice = matches.slice(0, MAX_ROWS);
      txVisibleItems = slice;
      if (txActiveIdx >= slice.length) txActiveIdx = slice.length - 1;

      listEl.innerHTML = "";
      if (!slice.length) {
        var empty = document.createElement("div");
        empty.className = "tx-font-note";
        empty.textContent = txFontsLoading ? "Scanning After Effects fonts..." : "No matching fonts. Press APPLY to use typed name directly.";
        listEl.appendChild(empty);
        return;
      }

      var frag = document.createDocumentFragment();
      slice.forEach(function (entry, idx) {
        var row = document.createElement("div");
        row.className = "tx-font-item" + (entry.ps === curVal ? " is-sel" : "") + (idx === txActiveIdx ? " is-hi" : "");
        row.setAttribute("data-idx", String(idx));

        var left = document.createElement("div");
        left.className = "tx-font-item-left";

        if (txExportMode) {
          var chk = document.createElement("input");
          chk.type = "checkbox";
          chk.className = "tx-font-chk";
          chk.checked = !!txSelectedExport[entry.ps];
          chk.addEventListener("click", function (ev) {
            ev.stopPropagation();
            if (chk.checked) txSelectedExport[entry.ps] = true;
            else delete txSelectedExport[entry.ps];
            txUpdateExportBtn();
          });
          left.appendChild(chk);
        }

        var nameSpan = document.createElement("span");
        nameSpan.className = "tx-font-name";
        nameSpan.textContent = entry.display;
        var cssName = entry.cssFam || entry.fam;
        if (cssName) nameSpan.style.fontFamily = '"' + cssName.replace(/"/g, "") + '", Arial, sans-serif';
        left.appendChild(nameSpan);

        if (entry.imported) {
          var bImp = document.createElement("span");
          bImp.className = "tx-font-badge";
          bImp.textContent = "NEW";
          left.appendChild(bImp);
        } else if (entry.comp) {
          var bComp = document.createElement("span");
          bComp.className = "tx-font-badge";
          bComp.textContent = "COMP";
          left.appendChild(bComp);
        }

        var psSpan = document.createElement("span");
        psSpan.className = "tx-font-ps";
        psSpan.textContent = entry.ps;

        row.appendChild(left);
        row.appendChild(psSpan);

        row.addEventListener("click", function () {
          if (txExportMode) {
            if (txSelectedExport[entry.ps]) delete txSelectedExport[entry.ps];
            else txSelectedExport[entry.ps] = true;
            var box = row.querySelector(".tx-font-chk");
            if (box) box.checked = !!txSelectedExport[entry.ps];
            txUpdateExportBtn();
          } else {
            txSelectFontItem(entry);
          }
        });
        frag.appendChild(row);
      });

      if (matches.length > MAX_ROWS) {
        var note = document.createElement("div");
        note.className = "tx-font-note";
        note.textContent = "Showing " + MAX_ROWS + " of " + matches.length + " — type to narrow results";
        frag.appendChild(note);
      }
      listEl.appendChild(frag);
    }

    function txBatchImportFiles(fileList) {
      if (!fileList || !fileList.length) return;
      var files = [];
      for (var i = 0; i < fileList.length; i++) {
        var f = fileList[i];
        if (!f) continue;
        var fname = String(f.name || f.path || "");
        if (/\.(ttf|otf|ttc|woff|woff2)$/i.test(fname)) files.push(f);
      }
      if (!files.length) {
        setStatus("Select .ttf, .otf, .ttc, .woff, or .woff2 font files.", "warn");
        return;
      }

      var n = txNodeMods();
      if (!n) {
        var pending = files.length;
        var addedFallback = [];
        files.forEach(function (f) {
          var stem = String(f.name || "ImportedFont").replace(/\.[^.]+$/, "");
          var cssName = "AetherImp_" + txNormKey(stem);
          function pushFallback() {
            var entry = { ps: stem, fam: stem.replace(/[-_]/g, " "), sty: "", loc: "", imported: true, cssFam: cssName };
            txImportedFonts.push(entry);
            addedFallback.push(entry);
            pending -= 1;
            if (pending === 0) {
              txSetFontsCatalog(txFonts);
              if (addedFallback[0] && txEl["tx-font"]) {
                txEl["tx-font"].value = addedFallback[0].ps;
                txUpdatePreview();
              }
              setStatus("Loaded " + addedFallback.length + " font(s) for preview.", "ok");
            }
          }
          if (typeof f.arrayBuffer === "function") {
            f.arrayBuffer().then(function (buf) {
              txRegisterBrowserFontFace(cssName, buf, pushFallback);
            }).catch(pushFallback);
          } else {
            pushFallback();
          }
        });
        return;
      }

      var destDir = n.path.join(
        process.env.LOCALAPPDATA || n.path.join(n.os.homedir(), "AppData", "Local"),
        "Microsoft", "Windows", "Fonts"
      );
      try {
        if (!n.fs.existsSync(destDir)) n.fs.mkdirSync(destDir, { recursive: true });
      } catch (eMk) {
        setStatus("Cannot access Windows user Fonts directory: " + eMk.message, "error");
        return;
      }

      var installed = [];
      var regCmds = [];
      var notifyPaths = [];

      function finishNodeImport() {
        if (!installed.length) {
          setStatus("No fonts were imported.", "warn");
          return;
        }
        txWinFontMap = null;
        for (var j = 0; j < installed.length; j++) {
          txImportedFonts.push(installed[j]);
        }
        txSetFontsCatalog(txFonts);
        if (txEl["tx-font"]) {
          txEl["tx-font"].value = installed[0].ps;
          txUpdatePreview();
        }
        txSetMenuOpen(true);

        if (notifyPaths.length) {
          var b64Paths = Buffer.from(JSON.stringify(notifyPaths), "utf8").toString("base64");
          var psScript = [
            '$sig = \'[DllImport("gdi32.dll", CharSet=CharSet.Unicode)] public static extern int AddFontResourceW(string lpszFilename); [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);\';',
            '$t = Add-Type -MemberDefinition $sig -Name "WinFontApi" -Namespace "Aether" -PassThru;',
            '$paths = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("' + b64Paths + '")) | ConvertFrom-Json;',
            'foreach ($p in $paths) { $null = $t::AddFontResourceW($p) }',
            '$res = [IntPtr]::Zero; $null = $t::SendMessageTimeout([IntPtr]0xffff, 0x001D, [IntPtr]0, [IntPtr]0, 2, 1000, [ref]$res);'
          ].join(" ");
          var encCmd = Buffer.from(psScript, "utf16le").toString("base64");
          n.cp.exec('powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ' + encCmd, function () {});
        }

        if (regCmds.length) {
          var regChain = regCmds.join(" & ");
          n.cp.exec(regChain, function () {});
        }

        setStatus("Batch imported " + installed.length + " font(s) to Windows user Fonts.", "ok");
      }

      var remaining = files.length;
      files.forEach(function (f) {
        var baseName = n.path.basename(f.name || f.path || ("font_" + Date.now() + ".ttf"));
        var ext = n.path.extname(baseName).toLowerCase();
        var stem = baseName.slice(0, baseName.length - ext.length);
        var destPath = n.path.join(destDir, baseName);
        var cssFam = "AetherImp_" + txNormKey(stem);

        function afterWrite(okWrite) {
          if (okWrite) {
            if (/^\.(ttf|otf|ttc)$/.test(ext)) {
              var regLabel = stem.replace(/"/g, "") + (ext === ".otf" ? " (OpenType)" : " (TrueType)");
              regCmds.push('reg add "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts" /v "' + regLabel + '" /t REG_SZ /d "' + destPath.replace(/"/g, "") + '" /f >nul 2>nul');
              notifyPaths.push(destPath);
            }
            var entry = { ps: stem, fam: stem.replace(/[-_]/g, " "), sty: "", loc: destPath, imported: true, cssFam: cssFam };
            installed.push(entry);
            txRegisterBrowserFontFace(cssFam, destPath, function () {
              txUpdatePreview();
            });
          }
          remaining -= 1;
          if (remaining === 0) finishNodeImport();
        }

        if (f.path && n.fs.existsSync(f.path)) {
          try {
            if (n.path.resolve(f.path).toLowerCase() !== n.path.resolve(destPath).toLowerCase()) {
              n.fs.copyFileSync(f.path, destPath);
            }
            afterWrite(true);
          } catch (eCopy) {
            afterWrite(false);
          }
        } else if (typeof f.arrayBuffer === "function") {
          f.arrayBuffer().then(function (buf) {
            n.fs.writeFileSync(destPath, Buffer.from(buf));
            afterWrite(true);
          }).catch(function () {
            afterWrite(false);
          });
        } else {
          afterWrite(false);
        }
      });
    }

    function txPickExportFolder(cb) {
      runJSX('Aether.pickShareDestFolder("Select destination folder for exported fonts")', function (d) {
        if (d && d.path) cb(d.path);
        else cb("");
      }, function () {
        var n = txNodeMods();
        if (!n) { cb(""); return; }
        var ps = 'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = "Select folder for exported fonts"; if ($d.ShowDialog() -eq "OK") { Write-Output $d.SelectedPath }';
        var enc = Buffer.from(ps, "utf16le").toString("base64");
        n.cp.exec("powershell -NoProfile -STA -EncodedCommand " + enc, function (_err, stdout) {
          cb(String(stdout || "").trim());
        });
      }, true);
    }

    function txRunBatchExport() {
      var selectedPs = Object.keys(txSelectedExport).filter(function (k) { return !!txSelectedExport[k]; });
      if (!selectedPs.length) {
        setStatus("Check one or more fonts to batch export.", "warn");
        return;
      }
      var n = txNodeMods();
      if (!n) {
        setStatus("Batch export requires Node.js filesystem access inside CEP.", "warn");
        return;
      }
      setStatus("Choose destination folder for " + selectedPs.length + " font(s)...", "info");
      txPickExportFolder(function (destDir) {
        if (!destDir) return;
        txScanWinFonts(function (map) {
          try {
            if (!n.fs.existsSync(destDir)) n.fs.mkdirSync(destDir, { recursive: true });
          } catch (eMk) {
            setStatus("Cannot write destination folder: " + eMk.message, "error");
            return;
          }
          var exported = [];
          var copiedFiles = {};
          var unresolved = [];
          for (var i = 0; i < selectedPs.length; i++) {
            var ps = selectedPs[i];
            var entry = txFontMap[ps] || { ps: ps, fam: ps, sty: "", loc: "" };
            var srcFile = txResolveDiskFile(entry, map);
            if (!srcFile) {
              unresolved.push(ps);
              continue;
            }
            var targetFile = n.path.join(destDir, n.path.basename(srcFile));
            if (!copiedFiles[srcFile.toLowerCase()]) {
              try {
                n.fs.copyFileSync(srcFile, targetFile);
                copiedFiles[srcFile.toLowerCase()] = targetFile;
              } catch (eCp) {
                unresolved.push(ps + " (" + eCp.message + ")");
                continue;
              }
            }
            exported.push(ps + " -> " + n.path.basename(srcFile));
          }

          try {
            var manifest = [
              "Aether Batch Font Export",
              "Date: " + new Date().toISOString(),
              "",
              "Exported (" + exported.length + "):",
              exported.join("\n") || "(none)",
              "",
              "Unresolved / Cloud Fonts (" + unresolved.length + "):",
              unresolved.join("\n") || "(none)"
            ].join("\n");
            n.fs.writeFileSync(n.path.join(destDir, "aether_exported_fonts.txt"), manifest, "utf8");
          } catch (eMan) {}

          var fileCount = Object.keys(copiedFiles).length;
          if (fileCount > 0 && !unresolved.length) {
            setStatus("Exported " + fileCount + " font file(s) to " + n.path.basename(destDir) + ".", "ok");
          } else if (fileCount > 0) {
            setStatus("Exported " + fileCount + " font file(s); " + unresolved.length + " cloud/protected skipped.", "warn");
          } else {
            setStatus("Could not resolve local font files (Adobe Cloud fonts are protected).", "warn");
          }
        });
      });
    }

    function txUpdatePreview() {
      var box = txEl["tx-preview-text"];
      var wrap = txEl["tx-preview-box"];
      if (!box || !wrap) return;
      var font = txVal("tx-font") || "ArialMT";
      var matched = txFontMap[font];
      var previewFam = matched ? (matched.cssFam || matched.fam) : font.replace(/[-_]/g, " ");
      var size = Math.max(10, Math.min(20, (txNum("tx-size") || 50) * 0.35));
      var h = Math.max(10, Math.min(400, txNum("tx-hscale") || 100));
      var v = Math.max(10, Math.min(400, txNum("tx-vscale") || 100));
      var fill = txVal("tx-fill-hex") || "#FFFFFF";
      var stroke = txVal("tx-stroke-hex") || "#000000";
      var sw = txNum("tx-stroke-width") || 0;
      var fillOn = txCheck("tx-fill-on");
      var strokeOn = txCheck("tx-stroke-on");
      var tr = Math.max(-100, Math.min(100, txNum("tx-tracking") || 0)) / 20;
      box.style.fontFamily = '"' + String(previewFam).replace(/"/g, "") + '", Arial, sans-serif';
      box.style.fontSize = size + "px";
      box.style.transform = "scaleX(" + (h / 100) + ") scaleY(" + (v / 100) + ")";
      box.style.transformOrigin = "left center";
      box.style.color = fillOn ? fill : "transparent";
      box.style.letterSpacing = tr + "px";
      box.style.textTransform = txCheck("tx-caps-all") ? "uppercase" : "none";
      box.style.fontWeight = txCheck("tx-faux-bold") ? "700" : "400";
      box.style.fontStyle = txCheck("tx-faux-italic") ? "italic" : "normal";
      box.style.textDecoration = (txCheck("tx-underline") ? "underline" : "") + (txCheck("tx-strike") ? " line-through" : "");
      if (strokeOn && sw > 0) {
        box.style.textShadow = "-1px 0 " + stroke + ", 1px 0 " + stroke + ", 0 -1px " + stroke + ", 0 1px " + stroke;
      } else {
        box.style.textShadow = "";
      }
      var aligns = ["left", "center", "right", "left", "center", "right", "justify"];
      box.style.textAlign = aligns[txAlign] || "left";
      var ol = Math.max(0, Math.min(200, txNum("tx-indent-left")));
      var orr = Math.max(0, Math.min(200, txNum("tx-indent-right")));
      var of = Math.max(-200, Math.min(200, txNum("tx-indent-first")));
      box.style.paddingLeft = ol + "px";
      box.style.paddingRight = orr + "px";
      box.style.textIndent = of + "px";
      wrap.style.whiteSpace = txCheck("tx-wordwrap") ? "normal" : "nowrap";
    }

    function txSetAlign(v) {
      txAlign = Math.max(0, Math.min(6, v));
      var seg = txEl["tx-align-seg"];
      if (seg) {
        seg.querySelectorAll(".mode-opt").forEach(function (b) {
          b.classList.toggle("active", parseInt(b.getAttribute("data-align"), 10) === txAlign);
        });
      }
      txUpdatePreview();
    }

    function txSyncHex(colorId, hexId) {
      var c = txEl[colorId];
      var h = txEl[hexId];
      if (!c || !h) return;
      c.addEventListener("input", function () { h.value = c.value.toUpperCase(); txUpdatePreview(); });
      h.addEventListener("change", function () {
        var v = String(h.value || "").trim();
        if (/^#[0-9a-fA-F]{6}$/.test(v)) { c.value = v; h.value = v.toUpperCase(); }
        txUpdatePreview();
      });
    }
    txSyncHex("tx-fill-color", "tx-fill-hex");
    txSyncHex("tx-stroke-color", "tx-stroke-hex");

    if (txEl["tx-align-seg"]) {
      txEl["tx-align-seg"].querySelectorAll(".mode-opt").forEach(function (b) {
        b.addEventListener("click", function () {
          txSetAlign(parseInt(b.getAttribute("data-align"), 10) || 0);
        });
      });
    }

    txIds.forEach(function (id) {
      var el = txEl[id];
      if (!el) return;
      if (el.tagName === "INPUT") {
        el.addEventListener("input", txUpdatePreview);
        el.addEventListener("change", txUpdatePreview);
      }
    });

    if (txEl["btn-tx-read"]) {
      txEl["btn-tx-read"].addEventListener("click", function () {
        runJSX("Aether.textGetDoc()", function (d) {
          if (!d) return;
          txEl["tx-layer-tag"].textContent = d.layerName || "TEXT LAYER";
          txEl["tx-font"].value = d.font || "";
          txEl["tx-size"].value = d.fontSize || 50;
          txEl["tx-leading"].value = d.leading || 0;
          txEl["tx-tracking"].value = d.tracking || 0;
          txEl["tx-kerning"].value = d.kerning || 0;
          txEl["tx-baseline"].value = d.baselineShift || 0;
          txEl["tx-hscale"].value = d.horizontalScale || 100;
          txEl["tx-vscale"].value = d.verticalScale || 100;
          txEl["tx-stroke-width"].value = d.strokeWidth || 0;
          var fh = d.fillColor || "#FFFFFF";
          txEl["tx-fill-color"].value = fh;
          txEl["tx-fill-hex"].value = String(fh).toUpperCase();
          txEl["tx-fill-on"].checked = d.applyFill !== false;
          var sh = d.strokeColor || "#000000";
          txEl["tx-stroke-color"].value = sh;
          txEl["tx-stroke-hex"].value = String(sh).toUpperCase();
          txEl["tx-stroke-on"].checked = !!d.applyStroke;
          txEl["tx-caps-all"].checked = !!d.allCaps;
          txEl["tx-caps-small"].checked = !!d.smallCaps;
          txEl["tx-super"].checked = !!d.superscript;
          txEl["tx-sub"].checked = !!d.subscript;
          txEl["tx-underline"].checked = !!d.underline;
          txEl["tx-strike"].checked = !!d.strikeThrough;
          txEl["tx-faux-bold"].checked = !!d.fauxBold;
          txEl["tx-faux-italic"].checked = !!d.fauxItalic;
          txEl["tx-hyphenate"].checked = !!d.hyphenate;
          txEl["tx-wordwrap"].checked = d.wordWrap !== false;
          txEl["tx-indent-left"].value = d.leftIndent || 0;
          txEl["tx-indent-first"].value = d.firstLineIndent || 0;
          txEl["tx-indent-right"].value = d.rightIndent || 0;
          txEl["tx-space-before"].value = d.spaceBefore || 0;
          txEl["tx-space-after"].value = d.spaceAfter || 0;
          txSetAlign(d.justification || 0);
          txUpdatePreview();
        });
      });
    }

    if (txEl["btn-tx-apply"]) {
      txEl["btn-tx-apply"].addEventListener("click", function () {
        var spec = {
          font: txVal("tx-font"),
          fontSize: txNum("tx-size"),
          leading: txNum("tx-leading"),
          tracking: txNum("tx-tracking"),
          kerning: txNum("tx-kerning"),
          baselineShift: txNum("tx-baseline"),
          horizontalScale: txNum("tx-hscale") || 100,
          verticalScale: txNum("tx-vscale") || 100,
          fillColor: txVal("tx-fill-hex") || "#FFFFFF",
          applyFill: txCheck("tx-fill-on"),
          strokeColor: txVal("tx-stroke-hex") || "#000000",
          applyStroke: txCheck("tx-stroke-on"),
          strokeWidth: txNum("tx-stroke-width"),
          allCaps: txCheck("tx-caps-all"),
          smallCaps: txCheck("tx-caps-small"),
          superscript: txCheck("tx-super"),
          subscript: txCheck("tx-sub"),
          underline: txCheck("tx-underline"),
          strikeThrough: txCheck("tx-strike"),
          fauxBold: txCheck("tx-faux-bold"),
          fauxItalic: txCheck("tx-faux-italic"),
          justification: txAlign,
          leftIndent: txNum("tx-indent-left"),
          firstLineIndent: txNum("tx-indent-first"),
          rightIndent: txNum("tx-indent-right"),
          spaceBefore: txNum("tx-space-before"),
          spaceAfter: txNum("tx-space-after"),
          hyphenate: txCheck("tx-hyphenate"),
          wordWrap: txCheck("tx-wordwrap")
        };
        runJSX("Aether.textApply('" + esc(JSON.stringify(spec)) + "')");
      });
    }

    if (txEl["btn-tx-new"]) {
      txEl["btn-tx-new"].addEventListener("click", function () {
        runJSX("Aether.textCreateLayer()", function (d) {
          if (d && d.layerName) {
            txEl["tx-layer-tag"].textContent = d.layerName;
          }
        });
      });
    }

    if (txEl["btn-tx-front"]) {
      txEl["btn-tx-front"].addEventListener("click", function () {
        runJSX("Aether.textToFront()");
      });
    }

    if (txEl["btn-tx-font-dd"]) {
      txEl["btn-tx-font-dd"].addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (txMenuOpen && txExportMode) txSetExportMode(false);
        txSetMenuOpen(!txMenuOpen);
        if (txMenuOpen && txEl["tx-font"]) txEl["tx-font"].focus();
      });
    }

    if (txEl["btn-tx-font-refresh"]) {
      txEl["btn-tx-font-refresh"].addEventListener("click", function () {
        txWinFontMap = null;
        txFontsLoaded = false;
        txLoadFonts(true);
      });
    }

    if (txEl["btn-tx-font-import"] && txEl["tx-font-file-in"]) {
      txEl["btn-tx-font-import"].addEventListener("click", function () {
        txEl["tx-font-file-in"].value = "";
        txEl["tx-font-file-in"].click();
      });
      txEl["tx-font-file-in"].addEventListener("change", function () {
        if (this.files && this.files.length) txBatchImportFiles(this.files);
      });
    }

    if (txEl["btn-tx-font-export"]) {
      txEl["btn-tx-font-export"].addEventListener("click", function (ev) {
        ev.stopPropagation();
        txSetExportMode(!txExportMode);
      });
    }

    if (txEl["btn-tx-exp-comp"]) {
      txEl["btn-tx-exp-comp"].addEventListener("click", function () {
        runJSX("Aether.textGetCompFonts()", function (d) {
          var arr = (d && Array.isArray(d.fonts)) ? d.fonts : [];
          if (!arr.length) {
            setStatus("No text layers found in active composition.", "warn");
            return;
          }
          for (var i = 0; i < arr.length; i++) {
            var ps = String(arr[i] || "");
            if (!ps) continue;
            txSelectedExport[ps] = true;
            if (txFontMap[ps]) txFontMap[ps].comp = true;
            else txSetFontsCatalog(txFonts.concat([{ ps: ps, fam: ps, sty: "", loc: "", comp: true }]));
          }
          txUpdateExportBtn();
          txRenderFontList();
          setStatus("Selected " + arr.length + " font(s) from active comp.", "ok");
        });
      });
    }

    if (txEl["btn-tx-exp-vis"]) {
      txEl["btn-tx-exp-vis"].addEventListener("click", function () {
        for (var i = 0; i < txVisibleItems.length; i++) {
          txSelectedExport[txVisibleItems[i].ps] = true;
        }
        txUpdateExportBtn();
        txRenderFontList();
      });
    }

    if (txEl["btn-tx-exp-clr"]) {
      txEl["btn-tx-exp-clr"].addEventListener("click", function () {
        txSelectedExport = {};
        txUpdateExportBtn();
        txRenderFontList();
      });
    }

    if (txEl["btn-tx-exp-go"]) {
      txEl["btn-tx-exp-go"].addEventListener("click", function () {
        txRunBatchExport();
      });
    }

    if (txEl["tx-font"]) {
      txEl["tx-font"].addEventListener("focus", function () {
        if (!txFontsLoaded && !txFontsLoading) txLoadFonts(false);
      });
      txEl["tx-font"].addEventListener("input", function () {
        txActiveIdx = -1;
        if (!txMenuOpen) txSetMenuOpen(true);
        else txRenderFontList();
      });
      txEl["tx-font"].addEventListener("keydown", function (ev) {
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          if (!txMenuOpen) txSetMenuOpen(true);
          if (txVisibleItems.length) {
            txActiveIdx = Math.min(txVisibleItems.length - 1, txActiveIdx + 1);
            txRenderFontList();
            var cur = txEl["tx-font-list"] && txEl["tx-font-list"].querySelector('[data-idx="' + txActiveIdx + '"]');
            if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest" });
          }
        } else if (ev.key === "ArrowUp") {
          ev.preventDefault();
          if (txMenuOpen && txVisibleItems.length) {
            txActiveIdx = Math.max(0, txActiveIdx - 1);
            txRenderFontList();
            var prev = txEl["tx-font-list"] && txEl["tx-font-list"].querySelector('[data-idx="' + txActiveIdx + '"]');
            if (prev && prev.scrollIntoView) prev.scrollIntoView({ block: "nearest" });
          }
        } else if (ev.key === "Enter" && txMenuOpen && txActiveIdx >= 0 && txVisibleItems[txActiveIdx]) {
          ev.preventDefault();
          txSelectFontItem(txVisibleItems[txActiveIdx]);
        } else if (ev.key === "Escape" && txMenuOpen) {
          ev.preventDefault();
          if (txExportMode) txSetExportMode(false);
          txSetMenuOpen(false);
        }
      });
    }

    if (txEl["tx-font-combo"]) {
      txEl["tx-font-combo"].addEventListener("dragover", function (ev) {
        ev.preventDefault();
        this.classList.add("drag-over");
      });
      txEl["tx-font-combo"].addEventListener("dragleave", function () {
        this.classList.remove("drag-over");
      });
      txEl["tx-font-combo"].addEventListener("drop", function (ev) {
        ev.preventDefault();
        this.classList.remove("drag-over");
        if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) {
          txBatchImportFiles(ev.dataTransfer.files);
        }
      });
    }

    document.addEventListener("click", function (ev) {
      if (!txMenuOpen) return;
      var wrap = txEl["tx-font-wrap"];
      if (wrap && wrap.contains(ev.target)) return;
      if (txExportMode) txSetExportMode(false);
      txSetMenuOpen(false);
    });

    window._txRefreshFonts = function (force) {
      if (force || (!txFontsLoaded && !txFontsLoading)) txLoadFonts(!!force);
    };

    var textPanelEl = document.getElementById("tab-text");
    if (textPanelEl && textPanelEl.classList.contains("active")) {
      txLoadFonts(false);
    }

    txUpdatePreview();
  })();

  var library = new AetherLibrary({
    runJSX: runJSX,
    setStatus: setStatus,
    dotIcon: makeDotSVG
  });

  // ==================== SETTINGS OVERLAY ====================
  var settingsOverlay = document.getElementById("settings-overlay");
  var bgFileInput = document.getElementById("bg-file-input");
  var bgDropZone = document.getElementById("bg-drop-zone");

  // Shared Media Crop / Resize / Pan Modal (Anchor 9-Pin & Curve Editor)
  var openMediaCropModal = (function () {
    var modal = document.getElementById("media-crop-modal");
    var titleEl = document.getElementById("mcrop-title");
    var stage = document.getElementById("mcrop-stage");
    var imgEl = document.getElementById("mcrop-img");
    var vidEl = document.getElementById("mcrop-vid");
    var overlayEl = document.getElementById("mcrop-grid-overlay");
    var zoomIn = document.getElementById("mcrop-zoom");
    var zoomVal = document.getElementById("mcrop-zoom-val");
    var resetBtn = document.getElementById("btn-mcrop-reset");
    var cancelBtn = document.getElementById("btn-mcrop-cancel");
    var closeBtn = document.getElementById("btn-mcrop-close");
    var applyBtn = document.getElementById("btn-mcrop-apply");

    var curCrop = { zoom: 1, panX: 0, panY: 0 };
    var activeCb = null;
    var dragging = false;
    var dragStartX = 0, dragStartY = 0, startPanX = 0, startPanY = 0;

    function clampCrop() {
      var maxPan = Math.max(0, (curCrop.zoom - 1) * 50);
      curCrop.panX = Math.max(-maxPan, Math.min(maxPan, curCrop.panX));
      curCrop.panY = Math.max(-maxPan, Math.min(maxPan, curCrop.panY));
    }

    function renderStage() {
      clampCrop();
      var tf = "translate(" + curCrop.panX.toFixed(2) + "%, " + curCrop.panY.toFixed(2) + "%) scale(" + curCrop.zoom.toFixed(3) + ")";
      if (imgEl) imgEl.style.transform = tf;
      if (vidEl) vidEl.style.transform = tf;
      if (zoomIn) zoomIn.value = String(curCrop.zoom);
      if (zoomVal) zoomVal.textContent = curCrop.zoom.toFixed(2) + "×";
    }

    function closeModal() {
      if (!modal) return;
      modal.classList.remove("open");
      modal.setAttribute("aria-hidden", "true");
      try { if (vidEl) vidEl.pause(); } catch (e) {}
      if (imgEl) imgEl.removeAttribute("src");
      if (vidEl) vidEl.removeAttribute("src");
      activeCb = null;
    }

    if (zoomIn) {
      zoomIn.addEventListener("input", function () {
        curCrop.zoom = parseFloat(zoomIn.value) || 1;
        renderStage();
      });
    }
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        curCrop = { zoom: 1, panX: 0, panY: 0 };
        renderStage();
      });
    }
    if (cancelBtn) cancelBtn.addEventListener("click", closeModal);
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    if (applyBtn) {
      applyBtn.addEventListener("click", function () {
        var cb = activeCb;
        var out = { zoom: curCrop.zoom, panX: curCrop.panX, panY: curCrop.panY };
        closeModal();
        if (cb) cb(out);
      });
    }
    if (stage) {
      stage.addEventListener("mousedown", function (e) {
        e.preventDefault();
        dragging = true;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        startPanX = curCrop.panX;
        startPanY = curCrop.panY;
        stage.classList.add("is-dragging");
      });
      window.addEventListener("mousemove", function (e) {
        if (!dragging || !stage) return;
        var r = stage.getBoundingClientRect();
        var w = r.width || 240;
        var h = r.height || 240;
        curCrop.panX = startPanX + ((e.clientX - dragStartX) / w) * 100;
        curCrop.panY = startPanY + ((e.clientY - dragStartY) / h) * 100;
        renderStage();
      });
      window.addEventListener("mouseup", function () {
        if (!dragging) return;
        dragging = false;
        if (stage) stage.classList.remove("is-dragging");
      });
    }

    return function (opts) {
      if (!modal) {
        if (opts && opts.onApply) opts.onApply({ zoom: 1, panX: 0, panY: 0 });
        return;
      }
      curCrop = {
        zoom: (opts.initialCrop && opts.initialCrop.zoom) || 1,
        panX: (opts.initialCrop && opts.initialCrop.panX) || 0,
        panY: (opts.initialCrop && opts.initialCrop.panY) || 0
      };
      activeCb = opts.onApply || null;
      if (titleEl) titleEl.textContent = opts.title || "CROP & POSITION MEDIA";
      if (stage) stage.style.aspectRatio = String(opts.aspect || 1);
      if (overlayEl) {
        overlayEl.className = "mcrop-grid-overlay " + (opts.mode === "3x3" ? "is-3x3" : "is-curve");
      }
      if (opts.kind === "video") {
        if (imgEl) { imgEl.style.display = "none"; imgEl.removeAttribute("src"); }
        if (vidEl) { vidEl.style.display = "block"; vidEl.src = opts.srcUrl; vidEl.play().catch(function () {}); }
      } else {
        if (vidEl) { try { vidEl.pause(); } catch (e) {} vidEl.style.display = "none"; vidEl.removeAttribute("src"); }
        if (imgEl) { imgEl.style.display = "block"; imgEl.src = opts.srcUrl; }
      }
      renderStage();
      modal.classList.add("open");
      modal.setAttribute("aria-hidden", "false");
    };
  })();

  // Anchor 9-Pin Media (Image / Video sliced strictly inside the 9 anchor boxes)
  (function initAnchorGridMedia() {
    var gridEl = document.getElementById("anchor-grid");
    var imgEl = document.getElementById("anchor-media-img");
    var vidEl = document.getElementById("anchor-media-vid");
    var inEl = document.getElementById("anchor-media-input");
    var pickBtn = document.getElementById("btn-pick-anchor-media");
    var clrBtn = document.getElementById("btn-clear-anchor-media");
    var nameLbl = document.getElementById("anchor-media-name");
    var sessionUrl = "";
    var activeKind = "";
    var activeCrop = { zoom: 1, panX: 0, panY: 0 };
    try {
      var sc = JSON.parse(localStorage.getItem("aether_anchor_crop_v1") || "null");
      if (sc && typeof sc.zoom === "number") activeCrop = sc;
    } catch (eC0) {}
    var rafId = 0;

    var cellEntries = [];
    if (gridEl) {
      gridEl.querySelectorAll(".anchor-cell").forEach(function (cell) {
        var c = document.createElement("canvas");
        c.className = "anchor-cell-canvas";
        cell.insertBefore(c, cell.firstChild);
        var col = Math.round((parseFloat(cell.getAttribute("data-ax")) || 0) * 2);
        var row = Math.round((parseFloat(cell.getAttribute("data-ay")) || 0) * 2);
        cellEntries.push({ cell: cell, canvas: c, col: col, row: row });
      });
    }

    function stopVideoLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    function getCellTargetAspect() {
      if (!cellEntries.length) return 1;
      var cw = cellEntries[0].cell.clientWidth || 64;
      var ch = cellEntries[0].cell.clientHeight || 48;
      return cw / Math.max(1, ch);
    }

    function drawAllCells(sourceEl, srcW, srcH) {
      if (!gridEl || !srcW || !srcH || !cellEntries.length) return;
      var cw0 = Math.max(24, cellEntries[0].cell.clientWidth || 64);
      var ch0 = Math.max(24, cellEntries[0].cell.clientHeight || 48);
      // Match the exact aspect ratio of 3x3 cells so image is never stretched or distorted
      var gridAspect = (3 * cw0) / (3 * ch0);
      var srcAspect = srcW / srcH;
      var baseW = srcW, baseH = srcH;
      if (srcAspect > gridAspect) {
        baseW = srcH * gridAspect;
      } else if (srcAspect < gridAspect) {
        baseH = srcW / gridAspect;
      }
      var zoom = Math.max(1, activeCrop.zoom || 1);
      var cropW = baseW / zoom;
      var cropH = baseH / zoom;
      var centerX = srcW * 0.5 - (activeCrop.panX / 100) * cropW;
      var centerY = srcH * 0.5 - (activeCrop.panY / 100) * cropH;
      var cropX = Math.max(0, Math.min(srcW - cropW, centerX - cropW * 0.5));
      var cropY = Math.max(0, Math.min(srcH - cropH, centerY - cropH * 0.5));
      var sliceW = cropW / 3;
      var sliceH = cropH / 3;
      var dpr = Math.max(2, window.devicePixelRatio || 1);

      for (var i = 0; i < cellEntries.length; i++) {
        var e = cellEntries[i];
        var cw = Math.max(24, e.cell.clientWidth || cw0);
        var ch = Math.max(24, e.cell.clientHeight || ch0);
        var tw = Math.round(cw * dpr);
        var th = Math.round(ch * dpr);
        if (e.canvas.width !== tw || e.canvas.height !== th) {
          e.canvas.width = tw;
          e.canvas.height = th;
        }
        var ctx = e.canvas.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.clearRect(0, 0, cw, ch);
        ctx.drawImage(
          sourceEl,
          cropX + e.col * sliceW,
          cropY + e.row * sliceH,
          sliceW,
          sliceH,
          0,
          0,
          cw,
          ch
        );
      }
    }

    function startVideoLoop() {
      stopVideoLoop();
      function tick() {
        if (activeKind !== "video" || !vidEl || vidEl.paused) {
          rafId = 0;
          return;
        }
        if (vidEl.readyState >= 2 && vidEl.videoWidth > 0) {
          drawAllCells(vidEl, vidEl.videoWidth, vidEl.videoHeight);
        }
        rafId = requestAnimationFrame(tick);
      }
      rafId = requestAnimationFrame(tick);
    }

    if (typeof ResizeObserver !== "undefined" && gridEl) {
      var ro = new ResizeObserver(function () {
        if (activeKind === "image" && imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
          drawAllCells(imgEl, imgEl.naturalWidth, imgEl.naturalHeight);
        } else if (activeKind === "video" && vidEl && vidEl.videoWidth > 0) {
          drawAllCells(vidEl, vidEl.videoWidth, vidEl.videoHeight);
        }
      });
      ro.observe(gridEl);
    }

    function applyAnchorMedia(srcUrl, kind, label) {
      if (!gridEl || !imgEl || !vidEl) return;
      stopVideoLoop();
      activeKind = kind || "";
      if (!srcUrl || !kind) {
        gridEl.classList.remove("has-anchor-media");
        imgEl.removeAttribute("src");
        try { vidEl.pause(); } catch (eP) {}
        vidEl.removeAttribute("src");
        for (var i = 0; i < cellEntries.length; i++) {
          var c = cellEntries[i].canvas;
          c.getContext("2d").clearRect(0, 0, c.width, c.height);
        }
        if (nameLbl) nameLbl.textContent = "None · Pick Media";
        return;
      }
      gridEl.classList.add("has-anchor-media");
      if (kind === "video") {
        imgEl.removeAttribute("src");
        vidEl.onloadeddata = function () {
          drawAllCells(vidEl, vidEl.videoWidth, vidEl.videoHeight);
          startVideoLoop();
        };
        vidEl.src = srcUrl;
        vidEl.play().then(startVideoLoop).catch(function () {});
      } else {
        try { vidEl.pause(); } catch (eP2) {}
        vidEl.removeAttribute("src");
        imgEl.onload = function () {
          drawAllCells(imgEl, imgEl.naturalWidth, imgEl.naturalHeight);
        };
        imgEl.src = srcUrl;
      }
      if (nameLbl) nameLbl.textContent = label || "Custom Media";
    }

    try {
      var savedPath = localStorage.getItem("aether_anchor_media_v1") || "";
      if (savedPath) {
        var savedKind = classifyBgMedia(savedPath, "");
        if (savedKind) {
          var cleanUrl = savedPath.indexOf("file://") === 0 ? savedPath : ("file:///" + savedPath.replace(/\\/g, "/").replace(/^\/+/, ""));
          if (savedKind === "image" && isGifPath(savedPath)) {
            var aBlob = createGifBlobUrl(savedPath);
            if (aBlob) { sessionUrl = aBlob; cleanUrl = aBlob; }
          }
          var baseName = savedPath.split(/[\\/]/).pop() || savedPath;
          applyAnchorMedia(cleanUrl, savedKind, baseName);
        }
      }
    } catch (eInit) {}

    if (pickBtn && inEl) {
      pickBtn.addEventListener("click", function () { inEl.click(); });
    }
    if (inEl) {
      inEl.addEventListener("change", function () {
        var file = inEl.files && inEl.files[0];
        if (!file) return;
        var kind = classifyBgMedia(file.path || file.name, file.type);
        if (!kind) {
          setStatus("Unsupported anchor media. Choose an image or video.", "warn");
          return;
        }
        var diskPath = file.path || "";
        var srcUrl = diskPath
          ? ("file:///" + diskPath.replace(/\\/g, "/").replace(/^\/+/, ""))
          : URL.createObjectURL(file);
        var label = file.name || (diskPath ? diskPath.split(/[\\/]/).pop() : "Custom Media");
        inEl.value = "";
        openMediaCropModal({
          title: "CROP ANCHOR 9-PIN MEDIA",
          srcUrl: srcUrl,
          kind: kind,
          mode: "3x3",
          aspect: getCellTargetAspect(),
          initialCrop: { zoom: 1, panX: 0, panY: 0 },
          onApply: function (crop) {
            activeCrop = crop;
            try { localStorage.setItem("aether_anchor_crop_v1", JSON.stringify(crop)); } catch (eSc) {}
            if (diskPath) {
              var managedA = saveMediaToMemory("anchor", diskPath, label) || diskPath;
              var managedAUrl = (kind === "image" && isGifPath(managedA)) ? (createGifBlobUrl(managedA) || toMemoryFileUrl(managedA)) : toMemoryFileUrl(managedA);
              if (managedAUrl.indexOf("blob:") === 0) {
                if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eRa) {} }
                sessionUrl = managedAUrl;
              }
              try { localStorage.setItem("aether_anchor_media_v1", managedA); } catch (eS) {}
              applyAnchorMedia(managedAUrl, kind, label);
              if (kind === "image" && isGifPath(managedA)) {
                convertMemoryGifToMp4("anchor", managedA, 480, function (mp4A) {
                  if (!mp4A) return;
                  try {
                    if (localStorage.getItem("aether_anchor_media_v1") !== managedA) return;
                    localStorage.setItem("aether_anchor_media_v1", mp4A);
                  } catch (eSa) { return; }
                  if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eRa2) {} sessionUrl = ""; }
                  applyAnchorMedia(toMemoryFileUrl(mp4A), "video", label);
                });
              }
            } else {
              saveFileBlobToMemory("anchor", file, function (managedA) {
                if (managedA) {
                  var managedAUrl = (kind === "image" && isGifPath(managedA)) ? (createGifBlobUrl(managedA) || toMemoryFileUrl(managedA)) : toMemoryFileUrl(managedA);
                  if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eR) {} sessionUrl = ""; }
                  if (managedAUrl.indexOf("blob:") === 0) sessionUrl = managedAUrl;
                  try { localStorage.setItem("aether_anchor_media_v1", managedA); } catch (eS2) {}
                  applyAnchorMedia(managedAUrl, kind, label);
                  if (kind === "image" && isGifPath(managedA)) {
                    convertMemoryGifToMp4("anchor", managedA, 480, function (mp4A) {
                      if (!mp4A) return;
                      try {
                        if (localStorage.getItem("aether_anchor_media_v1") !== managedA) return;
                        localStorage.setItem("aether_anchor_media_v1", mp4A);
                      } catch (eSa2) { return; }
                      if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eRa3) {} sessionUrl = ""; }
                      applyAnchorMedia(toMemoryFileUrl(mp4A), "video", label);
                    });
                  }
                } else {
                  if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eR3) {} }
                  sessionUrl = srcUrl;
                  applyAnchorMedia(srcUrl, kind, label);
                }
              });
            }
          }
        });
      });
    }
    if (clrBtn) {
      clrBtn.addEventListener("click", function () {
        var prevA = "";
        try { prevA = localStorage.getItem("aether_anchor_media_v1") || ""; } catch (eG) {}
        clearMemoryMedia("anchor", prevA);
        try {
          localStorage.removeItem("aether_anchor_media_v1");
          localStorage.removeItem("aether_anchor_crop_v1");
        } catch (eC) {}
        activeCrop = { zoom: 1, panX: 0, panY: 0 };
        if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eR2) {} sessionUrl = ""; }
        applyAnchorMedia("", "", "");
      });
    }
  })();

  // Curve Editor Background Media (Image / Video behind grid & curve)
  (function initCurveEditorMedia() {
    var wellEl = document.getElementById("ce-canvas-well");
    var imgEl = document.getElementById("ce-media-img");
    var vidEl = document.getElementById("ce-media-vid");
    var inEl = document.getElementById("ce-media-input");
    var pickBtn = document.getElementById("btn-pick-ce-media");
    var clrBtn = document.getElementById("btn-clear-ce-media");
    var nameLbl = document.getElementById("ce-media-name");
    var sessionUrl = "";
    var activeCrop = { zoom: 1, panX: 0, panY: 0 };
    try {
      var sc = JSON.parse(localStorage.getItem("aether_ce_crop_v1") || "null");
      if (sc && typeof sc.zoom === "number") activeCrop = sc;
    } catch (eC0) {}

    function applyCeMedia(srcUrl, kind, label) {
      if (!wellEl || !imgEl || !vidEl) return;
      if (!srcUrl || !kind) {
        wellEl.classList.remove("has-ce-media");
        imgEl.style.display = "none";
        imgEl.removeAttribute("src");
        try { vidEl.pause(); } catch (eP) {}
        vidEl.style.display = "none";
        vidEl.removeAttribute("src");
        if (nameLbl) nameLbl.textContent = "None · Pick Media";
        return;
      }
      var tf = "translate(" + (activeCrop.panX || 0).toFixed(2) + "%, " + (activeCrop.panY || 0).toFixed(2) + "%) scale(" + (activeCrop.zoom || 1).toFixed(3) + ")";
      imgEl.style.transform = tf;
      vidEl.style.transform = tf;
      wellEl.classList.add("has-ce-media");
      if (kind === "video") {
        imgEl.style.display = "none";
        imgEl.removeAttribute("src");
        vidEl.style.display = "block";
        vidEl.src = srcUrl;
        vidEl.play().catch(function () {});
      } else {
        try { vidEl.pause(); } catch (eP2) {}
        vidEl.style.display = "none";
        vidEl.removeAttribute("src");
        imgEl.style.display = "block";
        imgEl.src = srcUrl;
      }
      if (nameLbl) nameLbl.textContent = label || "Custom Media";
    }

    try {
      var savedPath = localStorage.getItem("aether_ce_media_v1") || "";
      if (savedPath) {
        var savedKind = classifyBgMedia(savedPath, "");
        if (savedKind) {
          var cleanUrl = savedPath.indexOf("file://") === 0 ? savedPath : ("file:///" + savedPath.replace(/\\/g, "/").replace(/^\/+/, ""));
          if (savedKind === "image" && isGifPath(savedPath)) {
            var cBlob = createGifBlobUrl(savedPath);
            if (cBlob) { sessionUrl = cBlob; cleanUrl = cBlob; }
          }
          applyCeMedia(cleanUrl, savedKind, savedPath.split(/[\\/]/).pop() || savedPath);
        }
      }
    } catch (eInit) {}

    if (pickBtn && inEl) pickBtn.addEventListener("click", function () { inEl.click(); });
    if (inEl) {
      inEl.addEventListener("change", function () {
        var file = inEl.files && inEl.files[0];
        if (!file) return;
        var kind = classifyBgMedia(file.path || file.name, file.type);
        if (!kind) {
          setStatus("Unsupported Curve Editor media. Choose an image or video.", "warn");
          return;
        }
        var diskPath = file.path || "";
        var srcUrl = diskPath
          ? ("file:///" + diskPath.replace(/\\/g, "/").replace(/^\/+/, ""))
          : URL.createObjectURL(file);
        var label = file.name || (diskPath ? diskPath.split(/[\\/]/).pop() : "Custom Media");
        inEl.value = "";
        var wellAspect = wellEl && wellEl.clientHeight > 0 ? (wellEl.clientWidth / wellEl.clientHeight) : 1;
        openMediaCropModal({
          title: "CROP CURVE EDITOR MEDIA",
          srcUrl: srcUrl,
          kind: kind,
          mode: "curve",
          aspect: wellAspect,
          initialCrop: { zoom: 1, panX: 0, panY: 0 },
          onApply: function (crop) {
            activeCrop = crop;
            try { localStorage.setItem("aether_ce_crop_v1", JSON.stringify(crop)); } catch (eSc) {}
            if (diskPath) {
              var managedC = saveMediaToMemory("curve", diskPath, label) || diskPath;
              var managedCUrl = (kind === "image" && isGifPath(managedC)) ? (createGifBlobUrl(managedC) || toMemoryFileUrl(managedC)) : toMemoryFileUrl(managedC);
              if (managedCUrl.indexOf("blob:") === 0) {
                if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eRc) {} }
                sessionUrl = managedCUrl;
              }
              try { localStorage.setItem("aether_ce_media_v1", managedC); } catch (eS) {}
              applyCeMedia(managedCUrl, kind, label);
              if (kind === "image" && isGifPath(managedC)) {
                convertMemoryGifToMp4("curve", managedC, 480, function (mp4C) {
                  if (!mp4C) return;
                  try {
                    if (localStorage.getItem("aether_ce_media_v1") !== managedC) return;
                    localStorage.setItem("aether_ce_media_v1", mp4C);
                  } catch (eSc2) { return; }
                  if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eRc2) {} sessionUrl = ""; }
                  applyCeMedia(toMemoryFileUrl(mp4C), "video", label);
                });
              }
            } else {
              saveFileBlobToMemory("curve", file, function (managedC) {
                if (managedC) {
                  var managedCUrl = (kind === "image" && isGifPath(managedC)) ? (createGifBlobUrl(managedC) || toMemoryFileUrl(managedC)) : toMemoryFileUrl(managedC);
                  if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eR) {} sessionUrl = ""; }
                  if (managedCUrl.indexOf("blob:") === 0) sessionUrl = managedCUrl;
                  try { localStorage.setItem("aether_ce_media_v1", managedC); } catch (eS2) {}
                  applyCeMedia(managedCUrl, kind, label);
                  if (kind === "image" && isGifPath(managedC)) {
                    convertMemoryGifToMp4("curve", managedC, 480, function (mp4C) {
                      if (!mp4C) return;
                      try {
                        if (localStorage.getItem("aether_ce_media_v1") !== managedC) return;
                        localStorage.setItem("aether_ce_media_v1", mp4C);
                      } catch (eSc3) { return; }
                      if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eRc3) {} sessionUrl = ""; }
                      applyCeMedia(toMemoryFileUrl(mp4C), "video", label);
                    });
                  }
                } else {
                  if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eR3) {} }
                  sessionUrl = srcUrl;
                  applyCeMedia(srcUrl, kind, label);
                }
              });
            }
          }
        });
      });
    }
    if (clrBtn) {
      clrBtn.addEventListener("click", function () {
        var prevC = "";
        try { prevC = localStorage.getItem("aether_ce_media_v1") || ""; } catch (eG) {}
        clearMemoryMedia("curve", prevC);
        try {
          localStorage.removeItem("aether_ce_media_v1");
          localStorage.removeItem("aether_ce_crop_v1");
        } catch (eC) {}
        activeCrop = { zoom: 1, panX: 0, panY: 0 };
        if (sessionUrl) { try { URL.revokeObjectURL(sessionUrl); } catch (eR2) {} sessionUrl = ""; }
        applyCeMedia("", "", "");
      });
    }
  })();
  var accentPicker = document.getElementById("accent-color-picker");
  var accentHexLbl = document.getElementById("accent-hex-lbl");
  var activeSettingsTab = "ui";
  var refreshCoreSettingsUI = function () {};

  function switchSettingsTab(tabName) {
    var prevSetTab = activeSettingsTab;
    activeSettingsTab = tabName === "core" ? "core" : "ui";
    var dirSign = prevSetTab === activeSettingsTab ? 0 : (activeSettingsTab === "core" ? 1 : -1);
    document.querySelectorAll("#settings-tab-seg .sub-pill").forEach(function (btn) {
      var on = btn.getAttribute("data-settab") === activeSettingsTab;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".settings-pane").forEach(function (pane) {
      var on = pane.getAttribute("data-setpane") === activeSettingsTab;
      pane.classList.toggle("active", on);
      if (on && dirSign !== 0) triggerDirectionalSlide(pane, dirSign);
    });
    var ob = settingsOverlay ? settingsOverlay.querySelector(".overlay-body") : null;
    if (ob) ob.scrollTop = 0;
    if (activeSettingsTab === "core") refreshCoreSettingsUI(true);
  }

  document.querySelectorAll("#settings-tab-seg .sub-pill").forEach(function (btn) {
    btn.addEventListener("click", function () {
      switchSettingsTab(btn.getAttribute("data-settab"));
    });
  });

  function openSettings() {
    closeUiSettingsSection(true);
    renderSettingsUI();
    refreshCoreSettingsUI(true);
    settingsOverlay.classList.add("open");
    settingsOverlay.setAttribute("aria-hidden", "false");
    if (shell) shell.classList.add("settings-open");
    syncLeftRail();
    syncAllRangeTracks();
  }
  function closeSettings() {
    settingsOverlay.classList.remove("open");
    settingsOverlay.setAttribute("aria-hidden", "true");
    if (shell) shell.classList.remove("settings-open");
    syncLeftRail();
  }

  document.getElementById("btn-open-settings").addEventListener("click", openSettings);
  document.getElementById("btn-gear-settings").addEventListener("click", openSettings);
  document.getElementById("btn-close-settings").addEventListener("click", closeSettings);

  function classifyBgMedia(nameOrPath, mime) {
    var m = String(mime || "").toLowerCase();
    if (m.indexOf("video/") === 0) return "video";
    if (m.indexOf("image/") === 0) return "image";
    var ext = String(nameOrPath || "").toLowerCase();
    if (/\.(mp4|webm|mov|m4v|mkv|ogv)$/.test(ext)) return "video";
    if (/\.(png|jpe?g|webp|gif|bmp|svg|avif)$/.test(ext)) return "image";
    return "";
  }

  function maybeOptimizeBgGifToMp4(expectedPath) {
    if (!expectedPath || !isGifPath(expectedPath)) return;
    convertMemoryGifToMp4("backgrounds", expectedPath, 1280, function (mp4Path) {
      if (!mp4Path || state.prefs.bgPath !== expectedPath) return;
      if (state.bgSessionUrl && state.bgSessionUrl.indexOf("blob:") === 0) {
        try { URL.revokeObjectURL(state.bgSessionUrl); } catch (eR) {}
      }
      state.bgSessionUrl = "";
      state.prefs.bgPath = mp4Path;
      state.prefs.bgType = "video";
      lastBgAppliedKey = "";
      savePrefs();
      applyPrefs();
      renderSettingsUI();
    });
  }

  function applySelectedBgFile(file) {
    if (!file) return;
    var kind = classifyBgMedia(file.path || file.name, file.type);
    if (!kind) {
      setStatus("Unsupported file. Choose an image (PNG/JPG/WEBP/GIF) or video (MP4/WEBM).", "warn");
      return;
    }
    var diskPath = file.path || "";
    var fileName = file.name || diskPath.split(/[\\/]/).pop();
    if (diskPath) {
      state.prefs.bgPath = saveMediaToMemory("backgrounds", diskPath, fileName) || diskPath;
      state.bgSessionUrl = "";
      state.prefs.bgName = fileName;
      state.prefs.bgType = kind;
      state.prefs.bgPaused = false;
      lastBgAppliedKey = ""; // Force reload media element even if same filename
      savePrefs();
      applyPrefs();
      renderSettingsUI();
      setStatus("Applied custom " + kind + " background: " + state.prefs.bgName, "ok");
      if (kind === "image" && isGifPath(state.prefs.bgPath)) maybeOptimizeBgGifToMp4(state.prefs.bgPath);
    } else {
      saveFileBlobToMemory("backgrounds", file, function (managedBg) {
        if (state.bgSessionUrl && state.bgSessionUrl.indexOf("blob:") === 0) {
          try { URL.revokeObjectURL(state.bgSessionUrl); } catch (e) {}
        }
        if (managedBg) {
          state.prefs.bgPath = managedBg;
          state.bgSessionUrl = "";
        } else {
          state.prefs.bgPath = "";
          state.bgSessionUrl = URL.createObjectURL(file);
        }
        state.prefs.bgName = fileName;
        state.prefs.bgType = kind;
        state.prefs.bgPaused = false;
        lastBgAppliedKey = ""; // Force reload media element even if same filename
        savePrefs();
        applyPrefs();
        renderSettingsUI();
        setStatus("Applied custom " + kind + " background: " + state.prefs.bgName, "ok");
        if (kind === "image" && state.prefs.bgPath && isGifPath(state.prefs.bgPath)) maybeOptimizeBgGifToMp4(state.prefs.bgPath);
      });
    }
  }

  document.getElementById("btn-pick-bg").addEventListener("click", function () {
    // Prefer native CEP file dialog if available so full OS paths always persist cleanly
    if (window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialog === "function") {
      try {
        var res = window.cep.fs.showOpenDialog(
          false, false, "Select Background Image or Video", "",
          ["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "mp4", "webm", "mov", "m4v"]
        );
        if (res && res.err === 0 && res.data && res.data.length) {
          var chosen = res.data[0];
          var k = classifyBgMedia(chosen, "");
          if (k) {
            var bgFileName = chosen.split(/[\\/]/).pop();
            state.prefs.bgPath = saveMediaToMemory("backgrounds", chosen, bgFileName) || chosen;
            state.prefs.bgName = bgFileName;
            state.prefs.bgType = k;
            state.prefs.bgPaused = false;
            state.bgSessionUrl = "";
            lastBgAppliedKey = "";
            savePrefs();
            applyPrefs();
            renderSettingsUI();
            setStatus("Applied custom " + k + " background.", "ok");
            if (k === "image" && isGifPath(state.prefs.bgPath)) maybeOptimizeBgGifToMp4(state.prefs.bgPath);
            return;
          }
        }
        if (res && res.err === 0) return; // User cancelled native dialog
      } catch (eCep) {}
    }
    bgFileInput.value = "";
    bgFileInput.click();
  });

  bgFileInput.addEventListener("change", function () {
    if (bgFileInput.files && bgFileInput.files[0]) {
      applySelectedBgFile(bgFileInput.files[0]);
    }
  });

  if (bgDropZone) {
    bgDropZone.addEventListener("dragover", function (e) {
      e.preventDefault();
      bgDropZone.classList.add("is-drag");
    });
    bgDropZone.addEventListener("dragleave", function () {
      bgDropZone.classList.remove("is-drag");
    });
    bgDropZone.addEventListener("drop", function (e) {
      e.preventDefault();
      bgDropZone.classList.remove("is-drag");
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        applySelectedBgFile(e.dataTransfer.files[0]);
      }
    });
  }

  document.getElementById("btn-clear-bg").addEventListener("click", function () {
    clearMemoryMedia("backgrounds", state.prefs.bgPath);
    if (state.bgSessionUrl && state.bgSessionUrl.indexOf("blob:") === 0) {
      try { URL.revokeObjectURL(state.bgSessionUrl); } catch (e) {}
    }
    state.prefs.bgPath = "";
    state.prefs.bgName = "";
    state.prefs.bgType = "";
    state.prefs.bgPaused = false;
    state.bgSessionUrl = "";
    savePrefs();
    applyPrefs();
    renderSettingsUI();
    setStatus("Cleared custom background — restored solid theme.", "ok");
  });

  document.getElementById("btn-toggle-bg-vid").addEventListener("click", function () {
    state.prefs.bgPaused = !state.prefs.bgPaused;
    savePrefs();
    applyBackgroundVisuals();
    renderSettingsUI();
  });

  function bindBgSlider(id, valId, prefKey, unit, needsMediaUpdate) {
    var el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", function () {
      var v = parseInt(el.value, 10);
      state.prefs[prefKey] = v;
      document.getElementById(valId).textContent = v + unit;
      if (needsMediaUpdate) applyBackgroundVisuals();
      savePrefs();
    });
  }
  bindBgSlider("bg-opacity-range", "bg-opacity-val", "bgOpacity", "%", true);
  bindBgSlider("bg-blur-range", "bg-blur-val", "bgBlur", "px", true);
  bindBgSlider("bg-glass-range", "bg-glass-val", "panelAlpha", "%", true);
  bindBgSlider("bg-dim-range", "bg-dim-val", "bgDim", "%", true);

  document.querySelectorAll("#bg-fit-seg .mode-opt").forEach(function (b) {
    b.addEventListener("click", function () {
      state.prefs.bgFit = b.getAttribute("data-bgfit");
      savePrefs();
      applyBackgroundVisuals();
      renderSettingsUI();
    });
  });

  accentPicker.addEventListener("input", function () {
    state.prefs.theme = "custom";
    state.prefs.customAccent = accentPicker.value.toUpperCase();
    accentHexLbl.textContent = state.prefs.customAccent;
    savePrefs();
    applyPrefs();
    renderSettingsUI();
  });

  function renderSettingsUI() {
    var p = state.prefs;

    // Base Surface Palettes
    var sWrap = document.getElementById("surface-list");
    sWrap.innerHTML = "";
    SURFACE_THEMES.forEach(function (s) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "surface-pill" + (p.surfaceTheme === s.id ? " active" : "");
      btn.innerHTML = '<span class="surface-dot" style="background:' + s.swatch + '"></span><span>' + s.name + "</span>";
      btn.addEventListener("click", function () {
        p.surfaceTheme = s.id;
        savePrefs();
        applyPrefs();
        renderSettingsUI();
      });
      sWrap.appendChild(btn);
    });

    // Accent Swatches
    var tWrap = document.getElementById("theme-list");
    tWrap.innerHTML = "";
    THEMES.forEach(function (t) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch-pill" + (p.theme === t.id ? " active" : "");
      btn.innerHTML = '<span class="theme-swatch" style="background:' + (t.swatchBg || t.accent) + '"></span><span>' + t.name + "</span>";
      btn.addEventListener("click", function () {
        p.theme = t.id;
        p.customAccent = t.accent;
        savePrefs();
        applyPrefs();
        renderSettingsUI();
      });
      tWrap.appendChild(btn);
    });

    var activeAccent = p.theme === "custom"
      ? (p.customAccent || "#FF4D2A")
      : ((THEMES.filter(function (x) { return x.id === p.theme; })[0] || THEMES[0]).accent);
    accentPicker.value = activeAccent;
    accentHexLbl.textContent = activeAccent.toUpperCase();

    // Custom Background UI state
    var activeBgUrl = p.bgPath ? toFileUrl(p.bgPath) : state.bgSessionUrl;
    var hasBg = Boolean(activeBgUrl && (p.bgType === "image" || p.bgType === "video"));
    document.getElementById("bg-type-badge").textContent = hasBg ? p.bgType.toUpperCase() : "SOLID";
    document.getElementById("bg-type-badge").classList.toggle("badge-accent", hasBg);
    document.getElementById("bg-file-name").textContent = hasBg ? (p.bgName || "Custom " + p.bgType) : "None — Solid Surface";
    var vidBtn = document.getElementById("btn-toggle-bg-vid");
    vidBtn.style.display = (hasBg && p.bgType === "video") ? "" : "none";
    vidBtn.textContent = p.bgPaused ? "Play" : "Pause";

    document.getElementById("bg-opacity-range").value = p.bgOpacity;
    document.getElementById("bg-opacity-val").textContent = p.bgOpacity + "%";
    document.getElementById("bg-blur-range").value = p.bgBlur;
    document.getElementById("bg-blur-val").textContent = p.bgBlur + "px";
    document.getElementById("bg-glass-range").value = p.panelAlpha;
    document.getElementById("bg-glass-val").textContent = p.panelAlpha + "%";
    document.getElementById("bg-dim-range").value = p.bgDim;
    document.getElementById("bg-dim-val").textContent = p.bgDim + "%";

    document.querySelectorAll("#bg-fit-seg .mode-opt").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-bgfit") === p.bgFit);
    });
    syncAllRangeTracks();

    // Appearance Segments & Glass Toggle
    var glassBtn = document.getElementById("btn-toggle-glass");
    if (glassBtn) {
      var glassOn = p.glassBlur !== false;
      glassBtn.classList.toggle("is-on", glassOn);
      glassBtn.textContent = glassOn ? "ON · FROSTED" : "OFF · SOLID";
    }

    document.querySelectorAll("#iconstyle-seg .mode-opt").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-iconstyle") === p.iconStyle);
    });
    document.querySelectorAll("#btnmode-seg .mode-opt").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-btnmode") === (p.btnMode || "adaptive"));
    });
    var cwMode = p.compWidget || "time";
    document.querySelectorAll("#compwidget-seg .mode-opt").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-compwidget") === cwMode);
    });
    var cwMediaRow = document.getElementById("comp-widget-media-row");
    if (cwMediaRow) cwMediaRow.style.display = cwMode === "media" ? "" : "none";
    var cwMediaName = document.getElementById("widget-media-name");
    if (cwMediaName) cwMediaName.textContent = p.compWidgetMediaName || "No Image / GIF";
    document.querySelectorAll("#scale-seg .mode-opt").forEach(function (b) {
      b.classList.toggle("active", Number(b.getAttribute("data-scale")) === Number(p.scale));
    });
    document.querySelectorAll("#corners-seg .mode-opt").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-corners") === p.corners);
    });
    document.querySelectorAll("#compact-seg .mode-opt").forEach(function (b) {
      b.classList.toggle("active", (b.getAttribute("data-compact") === "1") === Boolean(p.compact));
    });
    document.querySelectorAll("#fxcap-seg .mode-opt").forEach(function (b) {
      b.classList.toggle("active", Number(b.getAttribute("data-fxcap")) === Number(p.fxCap));
    });
    document.querySelectorAll("#starttab-seg .mode-opt").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-starttab") === p.startTabMode);
    });

    // Tab Order
    var oWrap = document.getElementById("tab-order-list");
    oWrap.innerHTML = "";
    p.tabOrder.forEach(function (id, idx) {
      var row = document.createElement("div");
      row.className = "tab-ord-row";
      row.innerHTML =
        "<span>" + (idx + 1) + ". " + TAB_LABELS[id] + "</span>" +
        '<div class="head-chips">' +
        '<button type="button" class="icon-sq" data-mv="-1">↑</button>' +
        '<button type="button" class="icon-sq" data-mv="1">↓</button>' +
        "</div>";
      row.querySelectorAll("[data-mv]").forEach(function (b) {
        b.addEventListener("click", function () {
          var dir = parseInt(b.getAttribute("data-mv"), 10);
          var ni = idx + dir;
          if (ni < 0 || ni >= p.tabOrder.length) return;
          var arr = p.tabOrder;
          var tmp = arr[idx]; arr[idx] = arr[ni]; arr[ni] = tmp;
          savePrefs();
          renderTabs();
          renderSettingsUI();
        });
      });
      oWrap.appendChild(row);
    });
  }

  document.getElementById("btn-toggle-glass").addEventListener("click", function () {
    state.prefs.glassBlur = state.prefs.glassBlur === false ? true : false;
    savePrefs();
    applyPrefs();
    renderSettingsUI();
  });

  document.querySelectorAll("#iconstyle-seg .mode-opt").forEach(function (b) {
    b.addEventListener("click", function () {
      state.prefs.iconStyle = b.getAttribute("data-iconstyle");
      savePrefs();
      applyPrefs();
      renderSettingsUI();
    });
  });

  document.querySelectorAll("#btnmode-seg .mode-opt").forEach(function (b) {
    b.addEventListener("click", function () {
      state.prefs.btnMode = b.getAttribute("data-btnmode") || "adaptive";
      savePrefs();
      applyPrefs();
      renderSettingsUI();
    });
  });

  // --- 02 COMP SMART WIDGET (Time / Comp Specs / Cache / Image or GIF) ---
  var _widgetClockTimer = null;
  var _widget24h = false;

  function renderCompWidget() {
    var slot = document.getElementById("comp-widget-slot");
    if (!slot) return;
    var p = state.prefs || {};
    var mode = p.compWidget || "time";
    if (mode === "off") {
      slot.classList.add("is-hidden");
      slot.innerHTML = "";
      if (_widgetClockTimer) { clearInterval(_widgetClockTimer); _widgetClockTimer = null; }
      return;
    }
    slot.classList.remove("is-hidden");
    if (mode !== "time" && _widgetClockTimer) {
      clearInterval(_widgetClockTimer);
      _widgetClockTimer = null;
    }

    if (mode === "time") {
      var now = new Date();
      var hh = now.getHours();
      var mm = String(now.getMinutes()).padStart(2, "0");
      var suf = "";
      if (!_widget24h) {
        suf = hh >= 12 ? " PM" : " AM";
        hh = hh % 12 || 12;
      } else {
        hh = String(hh).padStart(2, "0");
      }
      var days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      var mons = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      var dateStr = days[now.getDay()] + " · " + mons[now.getMonth()] + " " + String(now.getDate()).padStart(2, "0");
      slot.innerHTML =
        '<div class="comp-widget-card" id="comp-widget-card" title="Click to toggle 12h / 24h">' +
        '<div class="comp-widget-kicker"><span>LOCAL TIME</span><span>' + (_widget24h ? "24H" : "12H") + '</span></div>' +
        '<div class="comp-widget-main">' + hh + ":" + mm + suf + '</div>' +
        '<div class="comp-widget-sub">' + dateStr + '</div>' +
        '</div>';
      var cardT = document.getElementById("comp-widget-card");
      if (cardT) cardT.addEventListener("click", function () { _widget24h = !_widget24h; renderCompWidget(); });
      if (!_widgetClockTimer) {
        _widgetClockTimer = setInterval(function () {
          if ((state.prefs.compWidget || "time") === "time") renderCompWidget();
        }, 15000);
      }
    } else if (mode === "comp") {
      var loaded = typeof compState !== "undefined" && compState && compState.loaded;
      var resTxt = loaded ? (compState.width + "×" + compState.height + " · " + (Math.round(compState.fps * 100) / 100) + " fps") : "No Active Comp";
      var subTxt = loaded ? ((compState.name || "Comp") + " · " + (compState.duration ? compState.duration.toFixed(1) + "s" : "")) : "Click to sync AE comp";
      slot.innerHTML =
        '<div class="comp-widget-card" id="comp-widget-card" title="Click to refresh active composition info">' +
        '<div class="comp-widget-kicker"><span>COMP SPECS</span><span>' + (loaded ? (compState.layers + " LYR") : "SYNC") + '</span></div>' +
        '<div class="comp-widget-main">' + resTxt + '</div>' +
        '<div class="comp-widget-sub">' + subTxt + '</div>' +
        '</div>';
      var cardC = document.getElementById("comp-widget-card");
      if (cardC) cardC.addEventListener("click", function () {
        if (typeof refreshCompInfo === "function") refreshCompInfo(true);
        setTimeout(renderCompWidget, 250);
      });
    } else if (mode === "cache") {
      var cacheEl = document.getElementById("core-cache-val");
      var cacheTxt = (cacheEl && cacheEl.textContent && cacheEl.textContent.trim()) ? cacheEl.textContent.trim() : "0 MB";
      slot.innerHTML =
        '<div class="comp-widget-card" id="comp-widget-card" title="Click to refresh Aether model & cache size">' +
        '<div class="comp-widget-kicker"><span>AETHER CACHE</span><span>DISK</span></div>' +
        '<div class="comp-widget-main">' + cacheTxt + '</div>' +
        '<div class="comp-widget-sub">AI Models &amp; Workspace</div>' +
        '</div>';
      var cardK = document.getElementById("comp-widget-card");
      if (cardK) cardK.addEventListener("click", function () {
        if (typeof refreshCoreSettingsUI === "function") refreshCoreSettingsUI(true);
        setTimeout(renderCompWidget, 300);
      });
    } else if (mode === "media") {
      var mediaPath = p.compWidgetMediaPath || "";
      var isVidWidget = mediaPath && isVideoPath(mediaPath);
      var mediaUrl = "";
      if (mediaPath) {
        if (!isVidWidget && isGifPath(mediaPath)) {
          if (state.widgetSessionUrl && state.widgetSessionUrl.indexOf("blob:") === 0 && state.widgetBlobForPath === mediaPath) {
            mediaUrl = state.widgetSessionUrl;
          } else {
            if (state.widgetSessionUrl && state.widgetSessionUrl.indexOf("blob:") === 0) {
              try { URL.revokeObjectURL(state.widgetSessionUrl); } catch (eWr) {}
            }
            mediaUrl = createGifBlobUrl(mediaPath) || toFileUrl(mediaPath);
            if (mediaUrl.indexOf("blob:") === 0) {
              state.widgetSessionUrl = mediaUrl;
              state.widgetBlobForPath = mediaPath;
            }
          }
        } else {
          mediaUrl = toFileUrl(mediaPath);
        }
      } else {
        mediaUrl = state.widgetSessionUrl || "";
      }
      if (mediaUrl) {
        var safeMediaSrc = mediaUrl.replace(/"/g, "&quot;");
        slot.innerHTML =
          '<div class="comp-widget-card is-media" id="comp-widget-card" title="Click to change Image / GIF in Settings">' +
          (isVidWidget
            ? ('<video class="comp-widget-media" src="' + safeMediaSrc + '" autoplay loop muted playsinline></video>')
            : ('<img class="comp-widget-media" src="' + safeMediaSrc + '" alt="" />')) +
          '</div>';
      } else {
        slot.innerHTML =
          '<div class="comp-widget-card" id="comp-widget-card" title="Open Settings to choose an Image or GIF">' +
          '<div class="comp-widget-kicker"><span>WIDGET MEDIA</span><span>GIF / IMG</span></div>' +
          '<div class="comp-widget-sub comp-widget-media-empty">Pick an image or GIF in Settings</div>' +
          '</div>';
      }
      var cardM = document.getElementById("comp-widget-card");
      if (cardM) cardM.addEventListener("click", function () { openSettings(); });
    }
  }

  document.querySelectorAll("#compwidget-seg .mode-opt").forEach(function (b) {
    b.addEventListener("click", function () {
      state.prefs.compWidget = b.getAttribute("data-compwidget") || "time";
      savePrefs();
      applyPrefs();
      renderSettingsUI();
    });
  });

  var widgetFileIn = document.getElementById("widget-media-file-input");
  var widgetPickBtn = document.getElementById("btn-pick-widget-media");
  var widgetClearBtn = document.getElementById("btn-clear-widget-media");
  if (widgetPickBtn && widgetFileIn) {
    widgetPickBtn.addEventListener("click", function () { widgetFileIn.click(); });
    widgetFileIn.addEventListener("change", function () {
      var f = widgetFileIn.files && widgetFileIn.files[0];
      if (!f) return;
      state.prefs.compWidget = "media";
      state.prefs.compWidgetMediaName = f.name || "Widget Media";
      function maybeOptimizeWidgetGifToMp4(expectedPath) {
        if (!expectedPath || !isGifPath(expectedPath)) return;
        convertMemoryGifToMp4("widget", expectedPath, 480, function (mp4W) {
          if (!mp4W || state.prefs.compWidgetMediaPath !== expectedPath) return;
          if (state.widgetSessionUrl && state.widgetSessionUrl.indexOf("blob:") === 0) {
            try { URL.revokeObjectURL(state.widgetSessionUrl); } catch (eWr2) {}
          }
          state.widgetSessionUrl = "";
          state.widgetBlobForPath = "";
          state.prefs.compWidgetMediaPath = mp4W;
          savePrefs();
          applyPrefs();
          renderSettingsUI();
        });
      }
      if (f.path) {
        state.prefs.compWidgetMediaPath = saveMediaToMemory("widget", f.path, f.name) || f.path;
        if (state.widgetSessionUrl && state.widgetSessionUrl.indexOf("blob:") === 0) {
          try { URL.revokeObjectURL(state.widgetSessionUrl); } catch (eWr3) {}
        }
        state.widgetSessionUrl = "";
        state.widgetBlobForPath = "";
        savePrefs();
        applyPrefs();
        renderSettingsUI();
        maybeOptimizeWidgetGifToMp4(state.prefs.compWidgetMediaPath);
      } else {
        saveFileBlobToMemory("widget", f, function (managedW) {
          if (managedW) {
            if (state.widgetSessionUrl && state.widgetSessionUrl.indexOf("blob:") === 0) {
              try { URL.revokeObjectURL(state.widgetSessionUrl); } catch (eWr4) {}
            }
            state.prefs.compWidgetMediaPath = managedW;
            state.widgetSessionUrl = "";
            state.widgetBlobForPath = "";
            savePrefs();
            applyPrefs();
            renderSettingsUI();
            maybeOptimizeWidgetGifToMp4(managedW);
          } else {
            var rdr = new FileReader();
            rdr.onload = function () {
              state.widgetSessionUrl = String(rdr.result || "");
              state.prefs.compWidgetMediaPath = "";
              savePrefs();
              applyPrefs();
              renderSettingsUI();
            };
            rdr.readAsDataURL(f);
          }
        });
      }
      widgetFileIn.value = "";
    });
  }
  if (widgetClearBtn) {
    widgetClearBtn.addEventListener("click", function () {
      clearMemoryMedia("widget", state.prefs.compWidgetMediaPath);
      state.prefs.compWidgetMediaPath = "";
      state.prefs.compWidgetMediaName = "";
      state.widgetSessionUrl = "";
      savePrefs();
      applyPrefs();
      renderSettingsUI();
    });
  }
  renderCompWidget();

  document.querySelectorAll("#scale-seg .mode-opt").forEach(function (b) {
    b.addEventListener("click", function () {
      state.prefs.scale = parseFloat(b.getAttribute("data-scale"));
      savePrefs();
      applyPrefs();
      renderSettingsUI();
      setTimeout(function () {
        if (bezier) bezier.resize();
        if (audio) audio.resize();
      }, 30);
    });
  });

  document.querySelectorAll("#corners-seg .mode-opt").forEach(function (b) {
    b.addEventListener("click", function () {
      state.prefs.corners = b.getAttribute("data-corners");
      savePrefs();
      applyPrefs();
      renderSettingsUI();
    });
  });

  document.querySelectorAll("#compact-seg .mode-opt").forEach(function (b) {
    b.addEventListener("click", function () {
      state.prefs.compact = b.getAttribute("data-compact") === "1";
      savePrefs();
      applyPrefs();
      renderSettingsUI();
      setTimeout(function () {
        if (bezier) bezier.resize();
        if (audio) audio.resize();
      }, 30);
    });
  });

  document.querySelectorAll("#fxcap-seg .mode-opt").forEach(function (b) {
    b.addEventListener("click", function () {
      state.prefs.fxCap = parseInt(b.getAttribute("data-fxcap"), 10);
      savePrefs();
      renderSettingsUI();
    });
  });

  document.querySelectorAll("#starttab-seg .mode-opt").forEach(function (b) {
    b.addEventListener("click", function () {
      state.prefs.startTabMode = b.getAttribute("data-starttab");
      savePrefs();
      renderSettingsUI();
    });
  });

  document.getElementById("btn-reset-prefs").addEventListener("click", function () {
    state.prefs = defaultPrefs();
    state.bgSessionUrl = "";
    lastBgAppliedKey = "";
    savePrefs();
    applyPrefs();
    switchTab(state.prefs.tabOrder[0]);
    renderSettingsUI();
    setStatus("Restored default Aether settings.", "ok");
  });

  // ==================== CORE SETTINGS & MAINTENANCE ====================
  (function initCoreSettings() {
    var pathInput = document.getElementById("core-path-input");
    var installRow = document.getElementById("core-action-row");
    var installBtn = document.getElementById("btn-core-install");
    var installLbl = document.getElementById("core-install-lbl");
    var badgeEl = document.getElementById("core-status-badge");
    var pyValEl = document.getElementById("core-py-val");
    var progStatusEl = document.getElementById("core-prog-status");
    var progPctEl = document.getElementById("core-prog-pct");
    var progFillEl = document.getElementById("core-prog-fill");
    var logBoxEl = document.getElementById("core-log-box");
    var openBtn = document.getElementById("btn-core-open");
    var updateBtn = document.getElementById("btn-core-update");
    var updateBadge = document.getElementById("core-update-badge");
    var relocateBtn = document.getElementById("btn-core-relocate");
    var reinstallBtn = document.getElementById("btn-core-reinstall");
    var confirmBar = document.getElementById("core-reinstall-confirm");
    var confirmMsg = document.getElementById("core-confirm-msg");
    var confirmCancel = document.getElementById("btn-core-reinstall-cancel");
    var confirmGo = document.getElementById("btn-core-reinstall-go");
    var infoBtn = document.getElementById("btn-core-info");
    var infoNote = document.getElementById("core-info-note");

    if (!pathInput || !openBtn || !reinstallBtn) return;

    var req = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    var fs = req ? req("fs") : null;
    var path = req ? req("path") : null;
    var cp = req ? req("child_process") : null;

    var coreState = {
      selectedDir: "",
      running: false,
      proc: null,
      logs: [],
      pendingAction: "install", // "install" | "switch"
      pendingConfirm: null      // { mode, target, prevDir, deletePrev }
    };

    function normalizePickedDir(raw) {
      var val = String(raw || "").trim().replace(/^"+|"+$/g, "");
      if (!val) return "";
      if (path) {
        val = path.normalize(val);
        if (val.length > 3) val = val.replace(/[\\\/]+$/, "");
      }
      // Prevent accidental selection of bare drive root as Core container
      if (/^[A-Za-z]:\\?$/.test(val)) {
        val = (path ? path.join(val.slice(0, 2) + "\\", "AetherCore") : (val.slice(0, 2) + "\\AetherCore"));
      }
      return val;
    }

    function appendLog(line) {
      if (!logBoxEl || !line) return;
      coreState.logs.push(String(line));
      if (coreState.logs.length > 90) coreState.logs = coreState.logs.slice(-90);
      logBoxEl.style.display = "block";
      logBoxEl.textContent = coreState.logs.join("\n");
      logBoxEl.scrollTop = logBoxEl.scrollHeight;
    }

    function setPill(id, ok, text) {
      var el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle("is-ok", Boolean(ok));
      el.classList.toggle("is-miss", !ok);
      if (text) el.textContent = text;
    }

    function setCoreProg(pct, msg) {
      var p = Math.max(0, Math.min(100, Math.round(pct)));
      if (progFillEl) progFillEl.style.width = p + "%";
      if (progPctEl) progPctEl.textContent = p + "%";
      if (progStatusEl && msg) progStatusEl.textContent = msg;
    }

    function getInstalledSourceDir() {
      if (!window.AetherCore) return "";
      var active = window.AetherCore.getConfiguredCoreDir();
      if (active && window.AetherCore.inspectCoreState(active).isInstalled) return active;
      var cands = window.AetherCore.getCoreCandidates();
      for (var i = 0; i < cands.length; i++) {
        if (window.AetherCore.inspectCoreState(cands[i]).isInstalled) return cands[i];
      }
      return "";
    }

    function pickCoreFolderDialog(promptText, onPicked) {
      var initialDir = getTargetOrActiveOpenDir() || (pathInput.value || "").trim();

      // 1. Try native modern Windows Explorer COM dialog (IFileOpenDialog FOS_PICKFOLDERS)
      var pickScript = window.AetherCore ? window.AetherCore.findHostScript("pick_folder.ps1") : "";
      if (cp && pickScript) {
        var psArgs = [
          "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass",
          "-File", pickScript,
          "-Title", promptText || "Select Aether Core Folder"
        ];
        if (initialDir && fs && fs.existsSync(initialDir)) {
          psArgs.push("-InitialDir", initialDir);
        }
        var child = cp.spawn("powershell.exe", psArgs, { windowsHide: true });
        var out = "";
        child.stdout.on("data", function (d) { out += d.toString("utf8"); });
        child.on("close", function (code) {
          var m = out.match(/^PICKED:([^\r\n]+)/m);
          if (m && m[1]) {
            onPicked(normalizePickedDir(m[1]));
            return;
          }
          if (code === 0) return; // User cancelled modern dialog
          // Fallback to CEP native dialog if PowerShell picker failed
          if (window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialog === "function") {
            try {
              var res = window.cep.fs.showOpenDialog(false, true, promptText || "Select Aether Core Folder", initialDir);
              if (res && res.err === 0 && res.data && res.data.length) {
                onPicked(normalizePickedDir(res.data[0]));
              }
            } catch (eCep) {}
          }
        });
        return;
      }

      // 2. Fallback to CEP native dialog (modern Explorer file/folder dialog)
      if (window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialog === "function") {
        try {
          var res2 = window.cep.fs.showOpenDialog(false, true, promptText || "Select Aether Core Folder", initialDir);
          if (res2 && res2.err === 0 && res2.data && res2.data.length) {
            onPicked(normalizePickedDir(res2.data[0]));
          }
        } catch (eCep2) {}
      }
    }

    function syncBusyState() {
      var busy = coreState.running;
      pathInput.disabled = busy;
      if (installBtn) installBtn.disabled = busy;
      openBtn.disabled = busy;
      if (relocateBtn) relocateBtn.disabled = busy || !getInstalledSourceDir();
      reinstallBtn.disabled = busy;
      if (busy && confirmBar) confirmBar.style.display = "none";
    }

    function getTargetOrActiveOpenDir() {
      var target = normalizePickedDir(coreState.selectedDir || pathInput.value);
      if (target && fs && fs.existsSync(target)) return target;
      var active = window.AetherCore ? window.AetherCore.getConfiguredCoreDir() : "";
      if (active && fs && fs.existsSync(active)) return active;
      return "";
    }

    function refresh(resetInputFromActive) {
      if (!window.AetherCore) return;
      var activeDir = window.AetherCore.getConfiguredCoreDir();
      if (resetInputFromActive || !coreState.selectedDir) {
        coreState.selectedDir = activeDir;
        pathInput.value = activeDir;
      }
      var targetDir = normalizePickedDir(coreState.selectedDir || pathInput.value || activeDir);
      coreState.selectedDir = targetDir;

      var info = window.AetherCore.inspectCoreState(targetDir);
      var isSameAsActive = activeDir && targetDir && (activeDir.toLowerCase() === targetDir.toLowerCase());
      var complete = Boolean(info.isInstalled && info.hasVenv && info.hasFfmpeg && info.models.rifePro && info.models.rifeLite);

      if (coreState.running) {
        badgeEl.textContent = "INSTALLING";
        badgeEl.className = "badge-tag badge-accent";
      } else if (info.isInstalled) {
        badgeEl.textContent = isSameAsActive ? "ACTIVE · READY" : "FOUND · READY";
        badgeEl.className = "badge-tag badge-accent";
      } else {
        badgeEl.textContent = "NOT INSTALLED";
        badgeEl.className = "badge-tag";
      }

      if (info.isInstalled) {
        var ver = info.pythonVersion ? ("Python " + info.pythonVersion) : "Standalone Python";
        pyValEl.textContent = ver + " (Isolated venv)";
      } else if (info.hasPython) {
        pyValEl.textContent = "Python Found · Needs venv Setup";
      } else {
        pyValEl.textContent = "Self-Contained Python (Not Installed)";
      }

      var hasRife = Boolean(info.models.rifePro && info.models.rifeLite);
      var hasVocal = Boolean(info.models.kimVocal && info.models.nsnet2);
      setPill("core-pill-venv", info.hasVenv, info.hasVenv ? "venv ✓" : "venv ✕");
      setPill("core-pill-ffmpeg", info.hasFfmpeg, info.hasFfmpeg ? "FFmpeg ✓" : "FFmpeg ✕");
      setPill("core-pill-rife", hasRife, hasRife ? "RIFE AI ✓" : "RIFE AI ✕");
      setPill("core-pill-vocal", hasVocal, hasVocal ? "Audio AI ✓" : "Audio AI ✕");
      setPill("core-pill-tunnel", info.hasCloudflared, info.hasCloudflared ? "Tunnel ✓" : "Tunnel ✕");

      var missingItems = [];
      if (!info.hasVenv) missingItems.push("venv");
      if (!info.hasFfmpeg) missingItems.push("FFmpeg");
      if (!hasRife) missingItems.push("RIFE AI");
      if (!hasVocal) missingItems.push("Audio AI");
      if (!info.hasCloudflared) missingItems.push("Tunnel");

      if (!coreState.running) {
        if (!isSameAsActive && info.isInstalled) {
          coreState.pendingAction = "switch";
          if (installRow) installRow.style.display = "flex";
          if (installLbl) installLbl.textContent = "Use Existing Core Here";
          setCoreProg(100, "CORE DETECTED AT SELECTED FOLDER");
        } else if (!complete) {
          coreState.pendingAction = "install";
          if (installRow) installRow.style.display = "flex";
          if (installLbl) installLbl.textContent = isSameAsActive ? "Install Missing Core Components" : "Install Core Here";
          var missMsg = missingItems.length ? ("MISSING: " + missingItems.join(", ").toUpperCase()) : "MISSING CORE COMPONENTS DETECTED";
          setCoreProg(info.isInstalled ? 55 : 0, info.isInstalled ? missMsg : "READY TO INSTALL STANDALONE CORE");
        } else {
          coreState.pendingAction = "install";
          if (installRow) installRow.style.display = "none";
          setCoreProg(100, "READY · ISOLATED PYTHON RUNTIME");
        }
      }

      syncBusyState();
    }

    refreshCoreSettingsUI = refresh;

    function runInstaller(mode, targetDir, opts) {
      if (coreState.running) return;
      if (!cp || !window.AetherCore) {
        setStatus("Node child_process is required to manage Core.", "error");
        return;
      }

      var cleanTarget = normalizePickedDir(targetDir);
      if (!cleanTarget) {
        setStatus("Select a valid Core folder path.", "warn");
        return;
      }
      coreState.selectedDir = cleanTarget;
      pathInput.value = cleanTarget;

      var scriptPath = window.AetherCore.findHostScript("install_core.ps1");
      var extRoot = window.AetherCore.getExtensionRoot();
      if (!scriptPath || !extRoot) {
        setStatus("Missing host/install_core.ps1 inside extension.", "error");
        return;
      }

      // Stop background Dead Frame daemon if running so Core files aren't locked
      if (typeof killDFDaemon === "function") killDFDaemon();

      var prevDir = (opts && opts.prevDir) || window.AetherCore.getConfiguredCoreDir();
      coreState.running = true;
      coreState.logs = [];
      if (logBoxEl) {
        logBoxEl.style.display = "block";
        logBoxEl.textContent = "";
      }
      if (confirmBar) confirmBar.style.display = "none";
      if (installRow) installRow.style.display = "none";
      setCoreProg(2, mode === "Relocate" ? "RELOCATING CORE..." : (mode === "Reinstall" ? "REINSTALLING CORE..." : (mode === "Update" ? "UPDATING CORE..." : "STARTING CORE INSTALL...")));
      refresh(false);

      var args = [
        "-NoProfile",
        "-ExecutionPolicy", "Bypass",
        "-File", scriptPath,
        "-TargetDir", cleanTarget,
        "-ExtDir", extRoot,
        "-Mode", mode
      ];
      if (prevDir && prevDir.toLowerCase() !== cleanTarget.toLowerCase()) {
        args.push("-PreviousCoreDir", prevDir);
        if (opts && opts.deletePrev) {
          args.push("-DeletePrevious");
        }
      }

      appendLog("> " + mode + " Aether Core -> " + cleanTarget);
      if (window.AetherDlModal) window.AetherDlModal.reset();
      var child = cp.spawn("powershell.exe", args, { windowsHide: true });
      coreState.proc = child;
      var buf = "";
      var doneObj = null;

      function handleLine(line) {
        if (!line) return;
        if (line.indexOf("STEP:") === 0) {
          var rest = line.slice(5);
          var i1 = rest.indexOf(":");
          if (i1 !== -1) {
            var pct = parseFloat(rest.slice(0, i1));
            var tail = rest.slice(i1 + 1);
            var i2 = tail.indexOf(":");
            var label = i2 !== -1 ? tail.slice(0, i2) : tail;
            var detail = i2 !== -1 ? tail.slice(i2 + 1) : "";
            var txt = detail ? (label.toUpperCase() + " · " + detail) : label.toUpperCase();
            var pVal = isNaN(pct) ? 0 : pct;
            setCoreProg(pVal, txt);
            if (window.AetherDlModal) window.AetherDlModal.handleCoreStep(pVal, label, detail);
            if (opts && typeof opts.onStep === "function") opts.onStep(pVal, txt);
            return;
          }
        }
        if (line.indexOf("LOG:") === 0) {
          appendLog(line.slice(4));
          return;
        }
        if (line.indexOf("DONE_CORE:") === 0) {
          try { doneObj = JSON.parse(line.slice(10)); } catch (eD) {}
          return;
        }
        appendLog(line);
      }

      child.stdout.on("data", function (chunk) {
        buf += chunk.toString("utf8");
        var nl;
        while ((nl = buf.indexOf("\n")) !== -1) {
          var line = buf.slice(0, nl).replace(/\r$/, "");
          buf = buf.slice(nl + 1);
          handleLine(line);
        }
      });

      child.stderr.on("data", function (chunk) {
        var s = chunk.toString("utf8").trim();
        if (s) appendLog("[ERR] " + s);
      });

      child.on("close", function (code) {
        if (buf.trim()) handleLine(buf.trim());
        if (window.AetherDlModal) window.AetherDlModal.hide();
        coreState.running = false;
        coreState.proc = null;

        if (code === 0 && (!doneObj || doneObj.ok !== false)) {
          window.AetherCore.writeCoreLocation(cleanTarget);
          setCoreProg(100, "CORE READY · STANDALONE PYTHON " + ((doneObj && doneObj.python) || ""));
          refresh(true);
          setStatus("Aether Core ready at " + cleanTarget, "ok");
          if (opts && typeof opts.onComplete === "function") opts.onComplete(true);
        } else {
          setCoreProg(0, "CORE INSTALL FAILED (EXIT " + code + ")");
          refresh(false);
          setStatus("Core setup failed. Check log details in Settings -> Core.", "error");
          if (opts && typeof opts.onComplete === "function") opts.onComplete(false);
        }
      });
    }

    pathInput.addEventListener("change", function () {
      if (coreState.running) return;
      coreState.selectedDir = normalizePickedDir(pathInput.value);
      pathInput.value = coreState.selectedDir;
      refresh(false);
    });

    pathInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        pathInput.blur();
      }
    });

    if (installBtn) {
      installBtn.addEventListener("click", function () {
        if (coreState.running) return;
        var target = normalizePickedDir(pathInput.value || coreState.selectedDir);
        if (!target) {
          setStatus("Select a Core folder first.", "warn");
          return;
        }
        coreState.selectedDir = target;
        pathInput.value = target;
        if (coreState.pendingAction === "switch") {
          if (typeof killDFDaemon === "function") killDFDaemon();
          window.AetherCore.writeCoreLocation(target);
          refresh(true);
          setStatus("Switched active Aether Core to " + target, "ok");
          return;
        }
        runInstaller("Install", target);
      });
    }

    openBtn.addEventListener("click", function () {
      var dirToOpen = getTargetOrActiveOpenDir();
      if (!dirToOpen || !cp) {
        setStatus("Core folder does not exist yet — click Reinstall Core to install.", "warn");
        return;
      }
      try {
        var safeDir = dirToOpen.replace(/"/g, "");
        cp.exec('start "" "' + safeDir + '"', { windowsHide: true }, function (err) {
          if (err) {
            try {
              cp.spawn("explorer.exe", [dirToOpen], { detached: true }).unref();
            } catch (eFallback) {
              setStatus("Failed to open Core folder: " + (eFallback && eFallback.message ? eFallback.message : err.message), "error");
            }
          }
        });
      } catch (eOp) {
        setStatus("Failed to open Core folder: " + (eOp && eOp.message ? eOp.message : eOp), "error");
      }
    });

    if (updateBtn) {
      updateBtn.addEventListener("click", function () {
        if (coreState.running) return;
        var srcDir = getInstalledSourceDir();
        if (!srcDir) {
          setStatus("No installed Core found to update. Install Core first.", "warn");
          return;
        }
        runInstaller("Update", srcDir);
      });
    }

    function checkCoreReleaseManifest() {
      if (!updateBadge || typeof fetch !== "function") return;
      var localVer = "";
      try {
        var srcDir = getInstalledSourceDir();
        if (srcDir && fs && path) {
          var markerFile = path.join(srcDir, ".aether_core.json");
          if (fs.existsSync(markerFile)) {
            var marker = JSON.parse(fs.readFileSync(markerFile, "utf8"));
            if (marker && marker.version) localVer = String(marker.version).trim();
          }
        }
      } catch (eVer) {}

      fetch("https://github.com/senoeditzz-lang/Aether-V1/releases/latest/download/core-manifest.json", { cache: "no-store" })
        .then(function (resp) { return resp && resp.ok ? resp.json() : null; })
        .then(function (manifest) {
          if (!manifest || !manifest.version) {
            if (localVer) {
              updateBadge.textContent = "v" + localVer.replace(/^v/i, "");
              updateBadge.className = "badge-tag";
              updateBadge.style.display = "inline-flex";
            }
            return;
          }
          var remoteVer = String(manifest.version).trim().replace(/^v/i, "");
          var curVer = localVer.replace(/^v/i, "");
          if (curVer && remoteVer && curVer !== remoteVer) {
            updateBadge.textContent = "UPDATE v" + remoteVer;
            updateBadge.className = "badge-tag badge-accent";
            updateBadge.style.display = "inline-flex";
          } else {
            updateBadge.textContent = "v" + (remoteVer || curVer);
            updateBadge.className = "badge-tag";
            updateBadge.style.display = "inline-flex";
          }
        })
        .catch(function () {
          if (localVer) {
            updateBadge.textContent = "v" + localVer.replace(/^v/i, "");
            updateBadge.className = "badge-tag";
            updateBadge.style.display = "inline-flex";
          }
        });
    }

    checkCoreReleaseManifest();

    if (relocateBtn) {
      relocateBtn.addEventListener("click", function () {
        if (coreState.running) return;
        var srcDir = getInstalledSourceDir();
        if (!srcDir) {
          setStatus("No installed Core found to relocate. Use Reinstall Core first.", "warn");
          return;
        }
        pickCoreFolderDialog("Select Destination Folder to Relocate Aether Core", function (chosenDir) {
          if (!chosenDir) return;
          var srcLow = srcDir.toLowerCase();
          var dstLow = chosenDir.toLowerCase();
          if (srcLow === dstLow) {
            setStatus("Chosen destination is already the active Core folder.", "warn");
            return;
          }
          if (dstLow.indexOf(srcLow + "\\") === 0 || srcLow.indexOf(dstLow + "\\") === 0) {
            setStatus("Cannot relocate Core inside itself. Choose a separate folder.", "warn");
            return;
          }
          coreState.selectedDir = chosenDir;
          pathInput.value = chosenDir;
          coreState.pendingConfirm = {
            mode: "Relocate",
            target: chosenDir,
            prevDir: srcDir,
            deletePrev: true
          };
          if (confirmMsg) {
            confirmMsg.textContent = 'Relocate Core from "' + srcDir + '" to "' + chosenDir + '"?';
          }
          if (confirmBar) confirmBar.style.display = "flex";
          refresh(false);
        });
      });
    }

    reinstallBtn.addEventListener("click", function () {
      if (coreState.running) return;
      pickCoreFolderDialog("Select Folder to Install / Reinstall Aether Core", function (chosenDir) {
        if (!chosenDir) return;
        var prevDir = getInstalledSourceDir() || (window.AetherCore && window.AetherCore.getConfiguredCoreDir()) || "";
        coreState.selectedDir = chosenDir;
        pathInput.value = chosenDir;
        var isNewLoc = prevDir && (prevDir.toLowerCase() !== chosenDir.toLowerCase());
        coreState.pendingConfirm = {
          mode: "Reinstall",
          target: chosenDir,
          prevDir: prevDir,
          deletePrev: Boolean(isNewLoc)
        };
        if (confirmMsg) {
          confirmMsg.textContent = isNewLoc
            ? 'Delete existing Core at "' + prevDir + '" and install fresh in "' + chosenDir + '"?'
            : 'Delete existing Core and reinstall fresh in "' + chosenDir + '"?';
        }
        if (confirmBar) confirmBar.style.display = "flex";
        refresh(false);
      });
    });

    if (confirmCancel) {
      confirmCancel.addEventListener("click", function () {
        coreState.pendingConfirm = null;
        if (confirmBar) confirmBar.style.display = "none";
      });
    }

    if (confirmGo) {
      confirmGo.addEventListener("click", function () {
        var pending = coreState.pendingConfirm;
        coreState.pendingConfirm = null;
        if (pending && pending.target) {
          runInstaller(pending.mode, pending.target, {
            prevDir: pending.prevDir,
            deletePrev: pending.deletePrev
          });
          return;
        }
        var target = normalizePickedDir(pathInput.value || coreState.selectedDir || (window.AetherCore && window.AetherCore.getConfiguredCoreDir()));
        runInstaller("Reinstall", target);
      });
    }

    if (infoBtn && infoNote) {
      infoBtn.addEventListener("click", function () {
        infoNote.style.display = infoNote.style.display === "none" ? "block" : "none";
      });
    }

    var vramBtns = document.querySelectorAll("#core-vram-seg .mode-opt");
    function syncVramSegUI() {
      var curVram = (window.AetherCore && typeof window.AetherCore.getVramLimitGb === "function")
        ? String(window.AetherCore.getVramLimitGb())
        : (readStore("aether_vram_limit_gb") || "8");
      vramBtns.forEach(function (b) {
        b.classList.toggle("active", b.getAttribute("data-vram") === curVram);
      });
    }
    vramBtns.forEach(function (b) {
      b.addEventListener("click", function () {
        var val = b.getAttribute("data-vram") || "8";
        writeStore("aether_vram_limit_gb", val);
        syncVramSegUI();
        setStatus(val === "0" ? "VRAM Limit set to No Limit." : ("VRAM Limit set to " + val + " GB."), "ok");
      });
    });
    syncVramSegUI();

    var precBtns = document.querySelectorAll("#core-prec-seg .mode-opt");
    function syncPrecSegUI() {
      var cur = readStore("aether_ai_precision") || "fp16";
      precBtns.forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-prec") === cur); });
    }
    precBtns.forEach(function (b) {
      b.addEventListener("click", function () {
        var val = b.getAttribute("data-prec") || "fp16";
        writeStore("aether_ai_precision", val);
        syncPrecSegUI();
        setStatus("AI Precision set to " + val.toUpperCase() + ".", "ok");
      });
    });
    syncPrecSegUI();

    var bitBtns = document.querySelectorAll("#core-bitdepth-seg .mode-opt");
    function syncBitSegUI() {
      var cur = readStore("aether_bit_depth") || "10";
      bitBtns.forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-bpc") === cur); });
    }
    bitBtns.forEach(function (b) {
      b.addEventListener("click", function () {
        var val = b.getAttribute("data-bpc") || "10";
        writeStore("aether_bit_depth", val);
        syncBitSegUI();
        setStatus("Bit Depth set to " + val + "-bit.", "ok");
      });
    });
    syncBitSegUI();

    var decodeBtns = document.querySelectorAll("#core-decode-seg .mode-opt");
    function syncDecodeSegUI() {
      var cur = readStore("aether_decode_method") || "cpu";
      decodeBtns.forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-decode") === cur); });
    }
    decodeBtns.forEach(function (b) {
      b.addEventListener("click", function () {
        if (b.disabled || b.classList.contains("is-unsupported")) return;
        var val = b.getAttribute("data-decode") || "cpu";
        writeStore("aether_decode_method", val);
        syncDecodeSegUI();
        setStatus("Decode Method set to " + val.toUpperCase() + ".", "ok");
      });
    });
    syncDecodeSegUI();

    var codecSel = document.getElementById("core-codec-select");
    function syncCodecSegUI() {
      var cur = readStore("aether_encode_codec") || "x264";
      if (codecSel) codecSel.value = cur;
    }
    if (codecSel) {
      codecSel.addEventListener("change", function () {
        var opt = codecSel.options[codecSel.selectedIndex];
        if (!opt || opt.disabled) return;
        var val = codecSel.value || "x264";
        writeStore("aether_encode_codec", val);
        setStatus("Encoding Codec set to " + opt.textContent + ".", "ok");
      });
    }
    syncCodecSegUI();

    function probeHardwareCapabilities() {
      if (!cp || !window.AetherCore) return;
      var pyExe = window.AetherCore.findPythonExe();
      var probeScript = window.AetherCore.findHostScript("hw_probe.py");
      if (!pyExe || !probeScript) return;
      try {
        cp.execFile(pyExe, [probeScript], { windowsHide: true, timeout: 15000 }, function (err, stdout) {
          if (err || !stdout) return;
          try {
            var hw = JSON.parse(String(stdout).trim());
            // Auto-set recommended VRAM limit on first run if user hasn't explicitly chosen one
            var savedVram = readStore("aether_vram_limit_gb");
            if ((savedVram === null || savedVram === undefined || savedVram === "") && hw.recommendedVramLimitGb !== undefined) {
              writeStore("aether_vram_limit_gb", String(hw.recommendedVramLimitGb));
              syncVramSegUI();
            }
            if (hw.decode) {
              decodeBtns.forEach(function (b) {
                var key = b.getAttribute("data-decode");
                var ok = Boolean(hw.decode[key]);
                b.disabled = !ok;
                b.classList.toggle("is-unsupported", !ok);
                b.title = ok ? ("Decode with " + b.textContent) : "GPU not supported";
              });
              var curDec = readStore("aether_decode_method") || "cpu";
              if (!hw.decode[curDec]) {
                writeStore("aether_decode_method", "cpu");
                syncDecodeSegUI();
              }
            }
            if (hw.encode && codecSel) {
              Array.prototype.forEach.call(codecSel.options, function (opt) {
                var key = opt.value;
                var ok = Boolean(hw.encode[key]);
                opt.disabled = !ok;
                var baseLbl = opt.getAttribute("data-label") || opt.textContent.replace(/ \(Unsupported\)$/, "");
                opt.setAttribute("data-label", baseLbl);
                opt.textContent = ok ? baseLbl : (baseLbl + " (Unsupported)");
              });
              var curCod = readStore("aether_encode_codec") || "x264";
              if (!hw.encode[curCod]) {
                writeStore("aether_encode_codec", "x264");
                syncCodecSegUI();
              }
            }
          } catch (eParse) {}
        });
      } catch (ePr) {}
    }
    probeHardwareCapabilities();

    var cacheValEl = document.getElementById("core-cache-val");
    var clearCacheBtn = document.getElementById("btn-core-clear-cache");
    function refreshModelCacheStats() {
      if (!cacheValEl || !cp || !window.AetherCore) return;
      var pyExe = window.AetherCore.findPythonExe();
      var mmScript = window.AetherCore.findHostScript("model_manager.py");
      if (!pyExe || !mmScript) return;
      try {
        var stOpts = { windowsHide: true, timeout: 8000 };
        if (typeof window.AetherCore.getSpawnEnv === "function") stOpts.env = window.AetherCore.getSpawnEnv();
        cp.execFile(pyExe, [mmScript, "stats"], stOpts, function (err, stdout) {
          if (err || !stdout) return;
          try {
            var st = JSON.parse(String(stdout).trim());
            cacheValEl.textContent = (st.mb || 0) + " MB (" + (st.count || 0) + ")";
          } catch (eSt) {}
        });
      } catch (eC) {}
    }
    if (clearCacheBtn) {
      clearCacheBtn.addEventListener("click", function () {
        if (!cp || !window.AetherCore) return;
        var pyExe = window.AetherCore.findPythonExe();
        var mmScript = window.AetherCore.findHostScript("model_manager.py");
        if (!pyExe || !mmScript) return;
        var clOpts = { windowsHide: true, timeout: 10000 };
        if (typeof window.AetherCore.getSpawnEnv === "function") clOpts.env = window.AetherCore.getSpawnEnv();
        cp.execFile(pyExe, [mmScript, "clear"], clOpts, function (err) {
          if (!err) {
            refreshModelCacheStats();
            refreshAllAiModelCaches();
            refresh(false);
            setStatus("Cleared cached AI models.", "ok");
          }
        });
      });
    }
    refreshModelCacheStats();

    refresh(true);

    // First-run Core Setup Popup when no installed Core exists on the machine
    (function initFirstRunCorePopup() {
      var modal = document.getElementById("core-setup-modal");
      var closeBtn = document.getElementById("btn-core-setup-close");
      var changeBtn = document.getElementById("btn-cs-change");
      var csPathIn = document.getElementById("cs-path-input");
      var driveLbl = document.getElementById("cs-drive-lbl");
      var driveVal = document.getElementById("cs-drive-val");
      var driveFill = document.getElementById("cs-drive-fill");
      var progWrap = document.getElementById("cs-prog-wrap");
      var progStat = document.getElementById("cs-prog-status");
      var progPct = document.getElementById("cs-prog-pct");
      var progFill = document.getElementById("cs-prog-fill");
      var laterBtn = document.getElementById("btn-cs-later");
      var goBtn = document.getElementById("btn-cs-install");
      if (!modal || !csPathIn || !goBtn) return;

      function formatGb(bytes) {
        var gb = bytes / (1024 * 1024 * 1024);
        return gb >= 100 ? gb.toFixed(0) : (gb >= 10 ? gb.toFixed(1) : gb.toFixed(2));
      }

      function updateDriveSpace(dirPath) {
        var m = /^([A-Za-z]):/.exec(String(dirPath || "").trim());
        var drv = m ? m[1].toUpperCase() : "C";
        if (driveLbl) driveLbl.textContent = "DRIVE " + drv + ": SPACE";
        if (!cp) return;
        if (driveVal) driveVal.textContent = "Checking...";
        cp.execFile(
          "powershell.exe",
          [
            "-NoProfile", "-Command",
            "$d=[System.IO.DriveInfo]::new('" + drv + "'); if($d.IsReady){ Write-Output ($d.TotalFreeSpace.ToString() + '|' + $d.TotalSize.ToString()) }"
          ],
          { windowsHide: true },
          function (err, stdout) {
            if (err || !stdout) {
              if (driveVal) driveVal.textContent = "Unavailable";
              return;
            }
            var parts = String(stdout).trim().split("|");
            var freeB = parseFloat(parts[0]);
            var totalB = parseFloat(parts[1]);
            if (isFinite(freeB) && isFinite(totalB) && totalB > 0) {
              var usedPct = Math.max(0, Math.min(100, ((totalB - freeB) / totalB) * 100));
              if (driveVal) driveVal.textContent = formatGb(freeB) + " GB free of " + formatGb(totalB) + " GB";
              if (driveFill) driveFill.style.width = usedPct.toFixed(1) + "%";
            }
          }
        );
      }

      function openSetupModal() {
        var defDir = (window.AetherCore && (window.AetherCore.getConfiguredCoreDir() || window.AetherCore.getDefaultCoreDir())) || "";
        csPathIn.value = defDir;
        updateDriveSpace(defDir);
        if (progWrap) progWrap.style.display = "none";
        goBtn.disabled = false;
        goBtn.textContent = "Install";
        if (laterBtn) laterBtn.disabled = false;
        if (changeBtn) changeBtn.disabled = false;
        modal.classList.add("open");
        modal.setAttribute("aria-hidden", "false");
      }

      function closeSetupModal() {
        if (coreState.running) return;
        modal.classList.remove("open");
        modal.setAttribute("aria-hidden", "true");
      }

      if (closeBtn) closeBtn.addEventListener("click", closeSetupModal);
      if (laterBtn) laterBtn.addEventListener("click", closeSetupModal);
      modal.addEventListener("click", function (e) {
        if (e.target === modal) closeSetupModal();
      });

      csPathIn.addEventListener("change", function () {
        var norm = normalizePickedDir(csPathIn.value);
        if (norm) csPathIn.value = norm;
        updateDriveSpace(csPathIn.value);
      });

      if (changeBtn) {
        changeBtn.addEventListener("click", function () {
          if (coreState.running) return;
          pickCoreFolderDialog("Select Install Location for Aether Core", function (chosenDir) {
            if (!chosenDir) return;
            csPathIn.value = chosenDir;
            updateDriveSpace(chosenDir);
          });
        });
      }

      goBtn.addEventListener("click", function () {
        if (coreState.running) return;
        var target = normalizePickedDir(csPathIn.value);
        if (!target) {
          setStatus("Choose a valid install folder first.", "warn");
          return;
        }
        csPathIn.value = target;
        if (progWrap) progWrap.style.display = "flex";
        if (progStat) progStat.textContent = "STARTING CORE INSTALL...";
        if (progPct) progPct.textContent = "2%";
        if (progFill) progFill.style.width = "2%";
        goBtn.disabled = true;
        goBtn.textContent = "Installing...";
        if (laterBtn) laterBtn.disabled = true;
        if (changeBtn) changeBtn.disabled = true;
        csPathIn.disabled = true;

        runInstaller("Install", target, {
          onStep: function (pct, txt) {
            if (progFill) progFill.style.width = Math.max(0, Math.min(100, Math.round(pct))) + "%";
            if (progPct) progPct.textContent = Math.round(pct) + "%";
            if (progStat && txt) progStat.textContent = txt;
          },
          onComplete: function (ok) {
            goBtn.disabled = false;
            goBtn.textContent = ok ? "Installed" : "Retry Install";
            if (laterBtn) laterBtn.disabled = false;
            if (changeBtn) changeBtn.disabled = false;
            csPathIn.disabled = false;
            if (ok) {
              if (progFill) progFill.style.width = "100%";
              if (progPct) progPct.textContent = "100%";
              if (progStat) progStat.textContent = "AETHER CORE READY";
              updateDriveSpace(target);
              setTimeout(function () {
                modal.classList.remove("open");
                modal.setAttribute("aria-hidden", "true");
              }, 650);
            }
          }
        });
      });

      if (!getInstalledSourceDir()) {
        setTimeout(openSetupModal, 220);
      }
    })();
  })();

  // ---------------------------------------------------------
  // TAB 5: SHARE (ENCRYPTED 1-TO-1 TOKEN P2P ENGINE)
  // ---------------------------------------------------------
  function escHtml(s) {
    return String(s || "").replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function initShareTab() {
    if (typeof window.AetherShare !== "function") return null;

    function normExtPath(rawP) {
      if (!rawP) return "";
      var s = String(rawP).replace(/^file:\/+/i, "");
      try { s = decodeURIComponent(s); } catch (e) {}
      if (/^\/[A-Za-z]:/.test(s)) s = s.slice(1);
      return s;
    }

    var nreq = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    var nfs = nreq ? nreq("fs") : null;
    var npath = nreq ? nreq("path") : null;
    var ncp = nreq ? nreq("child_process") : null;

    var extRoot = "";
    var extCands = [];
    try { extCands.push(normExtPath(cs.getSystemPath(SystemPath.EXTENSION))); } catch (e0) {}
    try {
      if (window.__adobe_cep__ && typeof window.__adobe_cep__.getSystemPath === "function") {
        extCands.push(normExtPath(window.__adobe_cep__.getSystemPath("extension")));
      }
    } catch (e1) {}
    try {
      if (npath && window.location && window.location.pathname) {
        extCands.push(npath.resolve(npath.dirname(normExtPath(window.location.pathname)), ".."));
      }
    } catch (e2) {}
    for (var ci = 0; ci < extCands.length; ci++) {
      if (extCands[ci] && (!nfs || nfs.existsSync(extCands[ci]))) {
        extRoot = extCands[ci];
        break;
      }
    }
    if (!extRoot && extCands.length) extRoot = extCands[0];

    var share = new window.AetherShare({
      extRoot: extRoot,
      resolvePythonTool: findProjectPythonTool,
      resolvePython: function (cb) {
        var pt = findProjectPythonTool("share_tools.py");
        cb(pt ? pt.pyExe : "");
      },
      runJSX: function (code, cb) {
        ensureFreshJSX(function () {
          cs.evalScript(code, cb);
        });
      },
      setStatus: setStatus,
      onChange: function (snap) {
        renderShareUI(snap);
      }
    });

    // Sub-view switching: Send (Host) vs Receive (Join)
    document.querySelectorAll("#share-role-nav .sub-tab-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var target = btn.getAttribute("data-shview");
        document.querySelectorAll("#share-role-nav .sub-tab-btn").forEach(function (b) {
          b.classList.toggle("active", b.getAttribute("data-shview") === target);
        });
        var sView = document.getElementById("share-view-send");
        var rView = document.getElementById("share-view-receive");
        if (sView) sView.classList.toggle("active", target === "send");
        if (rView) rView.classList.toggle("active", target === "receive");
      });
    });

    // Transport mode switching (Tunnel vs LAN)
    document.querySelectorAll("#share-mode-seg .mode-opt").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var mode = btn.getAttribute("data-shmode");
        share.hostMode = mode === "lan" ? "lan" : "tunnel";
        document.querySelectorAll("#share-mode-seg .mode-opt").forEach(function (b) {
          b.classList.toggle("active", b.getAttribute("data-shmode") === share.hostMode);
        });
        if (share.hostState === "waiting" || share.hostState === "locked") {
          share.startSession(share.hostMode).catch(function () {});
        }
      });
    });

    // Generate / Stop / Copy / Kick
    var genBtn = document.getElementById("btn-share-gen");
    var stopBtn = document.getElementById("btn-share-stop");
    var copyBtn = document.getElementById("btn-share-copy");
    var kickBtn = document.getElementById("btn-share-kick");
    var tokOut = document.getElementById("share-token-out");

    if (genBtn) {
      genBtn.addEventListener("click", function () {
        genBtn.disabled = true;
        share.startSession(share.hostMode).catch(function () {}).then(function () {
          genBtn.disabled = false;
        });
      });
    }
    if (stopBtn) {
      stopBtn.addEventListener("click", function () {
        share.stopSession(false);
      });
    }
    if (copyBtn && tokOut) {
      copyBtn.addEventListener("click", function () {
        var txt = tokOut.value || "";
        if (!txt) return;
        var lbl = document.getElementById("share-copy-lbl");
        function okCopy() {
          setStatus("Copied encrypted Share Token to clipboard.", "ok");
          if (lbl) {
            lbl.textContent = "Copied";
            setTimeout(function () { lbl.textContent = "Copy"; }, 1400);
          }
        }
        function fallbackCopy() {
          try {
            tokOut.focus();
            tokOut.select();
            if (document.execCommand("copy")) return okCopy();
          } catch (e1) {}
          if (ncp) {
            try {
              var cl = ncp.spawn("clip.exe", [], { windowsHide: true });
              cl.stdin.end(txt);
              okCopy();
              return;
            } catch (e2) {}
          }
          setStatus("Select token text & press Ctrl+C.", "warn");
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(okCopy).catch(fallbackCopy);
        } else {
          fallbackCopy();
        }
      });
    }
    if (kickBtn) {
      kickBtn.addEventListener("click", function () {
        share.kickActivePeer();
      });
    }

    // Queue actions (Whole AE Project / Selected Layer / Pick File / Dropzone)
    var projBtn = document.getElementById("btn-share-proj");
    var layerBtn = document.getElementById("btn-share-layer");
    var pickBtn = document.getElementById("btn-share-pick");
    var dropZone = document.getElementById("share-dropzone");

    if (projBtn) {
      projBtn.addEventListener("click", function () {
        projBtn.disabled = true;
        share.queueWholeProject().catch(function () {}).then(function () {
          projBtn.disabled = false;
        });
      });
    }
    if (layerBtn) {
      layerBtn.addEventListener("click", function () {
        share.queueSelectedLayerFiles().catch(function () {});
      });
    }
    if (pickBtn) {
      pickBtn.addEventListener("click", function () {
        share.pickAndQueueFiles().catch(function () {});
      });
    }
    if (dropZone) {
      ["dragenter", "dragover"].forEach(function (ev) {
        dropZone.addEventListener(ev, function (e) {
          e.preventDefault();
          e.stopPropagation();
          dropZone.classList.add("is-dragover");
        });
      });
      ["dragleave", "drop"].forEach(function (ev) {
        dropZone.addEventListener(ev, function (e) {
          e.preventDefault();
          e.stopPropagation();
          dropZone.classList.remove("is-dragover");
        });
      });
      dropZone.addEventListener("drop", function (e) {
        var files = e.dataTransfer && e.dataTransfer.files;
        if (!files || !files.length) return;
        var items = [];
        for (var i = 0; i < files.length; i++) {
          if (files[i].path) items.push({ path: files[i].path, name: files[i].name });
        }
        if (items.length) share.queueFiles(items).catch(function () {});
        else setStatus("Could not resolve dropped file path.", "warn");
      });
    }

    // Receiver actions
    var tokIn = document.getElementById("share-token-in");
    var pasteBtn = document.getElementById("btn-share-paste");
    var connBtn = document.getElementById("btn-share-conn");
    var autoAeBtn = document.getElementById("btn-share-autoae");
    var destBtn = document.getElementById("btn-share-dest");
    var sendBackBtn = document.getElementById("btn-share-sendback-pick");

    if (pasteBtn && tokIn) {
      pasteBtn.addEventListener("click", function () {
        function psPasteFallback() {
          if (ncp) {
            try {
              var out = ncp.execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-Clipboard"], { encoding: "utf8", windowsHide: true });
              if (out && out.trim()) {
                tokIn.value = out.trim();
                setStatus("Pasted Share Token.", "ok");
                return;
              }
            } catch (e3) {}
          }
          setStatus("Press Ctrl+V inside the token field to paste.", "warn");
          tokIn.focus();
        }
        if (navigator.clipboard && navigator.clipboard.readText) {
          navigator.clipboard.readText().then(function (txt) {
            if (txt) {
              tokIn.value = txt.trim();
              setStatus("Pasted Share Token.", "ok");
            } else {
              psPasteFallback();
            }
          }).catch(psPasteFallback);
        } else {
          psPasteFallback();
        }
      });
    }

    if (connBtn && tokIn) {
      connBtn.addEventListener("click", function () {
        if (share.clientState === "connected") {
          share.disconnectClient(false);
          return;
        }
        var raw = (tokIn.value || "").trim();
        share.connectWithToken(raw).catch(function () {});
      });
    }

    if (autoAeBtn) {
      autoAeBtn.addEventListener("click", function () {
        share.autoAE = !share.autoAE;
        autoAeBtn.classList.toggle("active", share.autoAE);
      });
    }

    if (destBtn) {
      destBtn.addEventListener("click", function () {
        runJSX("Aether.pickShareDestFolder()", function (data) {
          if (data && data.path) {
            share.destDir = data.path;
            renderShareUI(share.getSnapshot());
          }
        });
      });
    }

    if (sendBackBtn) {
      sendBackBtn.addEventListener("click", function () {
        share.pickAndSendFileBack().catch(function () {});
      });
    }

    function renderShareUI(snap) {
      var fmt = window.AetherShare.formatBytes;

      // Host badge & token area
      var hBadge = document.getElementById("share-host-badge");
      var gLbl = document.getElementById("share-gen-lbl");
      var tBox = document.getElementById("share-token-box");
      var tOut = document.getElementById("share-token-out");
      var pBar = document.getElementById("share-peer-bar");
      var pTxt = document.getElementById("share-peer-txt");
      var bAlert = document.getElementById("share-block-alert");
      var bTxt = document.getElementById("share-block-txt");

      if (hBadge) {
        hBadge.textContent = snap.hostState.toUpperCase();
        hBadge.classList.toggle("is-locked", snap.hostState === "locked");
        hBadge.classList.toggle("is-blocked", snap.hostState === "error");
      }
      if (gLbl) {
        gLbl.textContent = (snap.hostState === "waiting" || snap.hostState === "locked")
          ? "ROTATE NEW TOKEN"
          : (snap.hostState === "starting" ? "GENERATING..." : "GENERATE SHARE TOKEN");
      }
      if (stopBtn) stopBtn.style.display = (snap.hostState === "waiting" || snap.hostState === "locked" || snap.hostState === "starting") ? "" : "none";
      if (tBox && tOut) {
        tBox.style.display = snap.hostToken ? "flex" : "none";
        if (snap.hostToken && tOut.value !== snap.hostToken) tOut.value = snap.hostToken;
      }
      if (pBar && pTxt) {
        pBar.classList.toggle("is-waiting", snap.hostState === "waiting");
        pBar.classList.toggle("is-locked", snap.hostState === "locked" && !!snap.activeLease);
        if (snap.activeLease) {
          pTxt.textContent = "LOCKED 1-TO-1 · " + snap.activeLease.peerName;
        } else if (snap.hostState === "waiting") {
          pTxt.textContent = "Token ready · Waiting for 1 peer to pair";
        } else if (snap.hostState === "starting") {
          pTxt.textContent = "Opening secure P2P endpoint...";
        } else {
          pTxt.textContent = "Generate a token to accept 1-to-1 peer";
        }
      }
      if (kickBtn) kickBtn.style.display = snap.activeLease ? "" : "none";
      if (bAlert && bTxt) {
        if (snap.blockedAttempts > 0 && snap.lastBlockedMsg) {
          bAlert.style.display = "flex";
          bTxt.textContent = "SHIELD (" + snap.blockedAttempts + "): " + snap.lastBlockedMsg;
        } else {
          bAlert.style.display = "none";
        }
      }

      // Sender outbox
      var oCnt = document.getElementById("share-outbox-count");
      var oList = document.getElementById("share-outbox-list");
      if (oCnt) oCnt.textContent = snap.outbox.length + (snap.outbox.length === 1 ? " ITEM" : " ITEMS");
      if (oList) {
        if (!snap.outbox.length) {
          oList.innerHTML = '<div class="share-empty">Add Whole AE Project or pick files to share</div>';
        } else {
          oList.innerHTML = snap.outbox.map(function (it) {
            var isProj = it.kind === "project";
            var sub = fmt(it.size) + (isProj ? (" · " + (it.assetCount || 0) + " assets") : (" · " + (it.category || "File")));
            return '<div class="share-item">' +
              '<span class="share-item-badge' + (isProj ? ' is-proj' : '') + '">' + (isProj ? 'PROJ' : 'FILE') + '</span>' +
              '<div class="share-item-meta">' +
                '<div class="share-item-name" title="' + escHtml(it.name) + '">' + escHtml(it.name) + '</div>' +
                '<div class="share-item-sub">' + escHtml(sub) + '</div>' +
              '</div>' +
              '<button type="button" class="icon-sq share-rm-out" data-outid="' + escHtml(it.id) + '" title="Remove from queue">&times;</button>' +
            '</div>';
          }).join("");
          oList.querySelectorAll(".share-rm-out").forEach(function (b) {
            b.addEventListener("click", function () {
              share.removeOutboxItem(b.getAttribute("data-outid"));
            });
          });
        }
      }

      // Receiver status & banner
      var rxBadge = document.getElementById("share-rx-badge");
      var rxAlert = document.getElementById("share-rx-alert");
      var rxAlertTxt = document.getElementById("share-rx-alert-txt");
      var dLbl = document.getElementById("share-dest-lbl");
      var sbRow = document.getElementById("share-sendback-row");
      var rCnt = document.getElementById("share-remote-count");
      var rList = document.getElementById("share-remote-list");
      var hHead = document.getElementById("share-hist-head");
      var hList = document.getElementById("share-history-list");

      if (rxBadge) {
        var bText = snap.clientState === "connected" ? "PAIRED 1-TO-1"
          : (snap.clientState === "blocked" ? "BLOCKED (BUSY)"
          : snap.clientState.toUpperCase());
        rxBadge.textContent = bText;
        rxBadge.classList.toggle("is-locked", snap.clientState === "connected");
        rxBadge.classList.toggle("is-blocked", snap.clientState === "blocked" || snap.clientState === "error");
      }
      if (connBtn) {
        connBtn.textContent = snap.clientState === "connected" ? "Disconnect"
          : (snap.clientState === "connecting" ? "Pairing..." : "Connect");
        connBtn.disabled = snap.clientState === "connecting";
      }
      if (rxAlert && rxAlertTxt) {
        if ((snap.clientState === "blocked" || snap.clientState === "error") && snap.clientError) {
          rxAlert.style.display = "flex";
          rxAlertTxt.textContent = snap.clientError;
        } else {
          rxAlert.style.display = "none";
        }
      }
      if (dLbl) dLbl.textContent = snap.destDir || "Downloads/Aether_Shared";
      if (sbRow) sbRow.style.display = snap.clientState === "connected" ? "flex" : "none";

      if (rCnt) rCnt.textContent = snap.remoteOutbox.length + " READY";
      if (rList) {
        if (snap.clientState !== "connected") {
          rList.innerHTML = '<div class="share-empty">Pair using Sender\'s token to view shared files</div>';
        } else if (!snap.remoteOutbox.length) {
          rList.innerHTML = '<div class="share-empty">Connected 1-to-1 with ' + escHtml(snap.connInfo.senderName) + ' · Waiting for items</div>';
        } else {
          rList.innerHTML = snap.remoteOutbox.map(function (it) {
            var isProj = it.kind === "project";
            var sub = fmt(it.size) + (isProj ? (" · " + (it.assetCount || 0) + " assets") : "");
            return '<div class="share-item">' +
              '<span class="share-item-badge' + (isProj ? ' is-proj' : '') + '">' + (isProj ? 'PROJ' : 'FILE') + '</span>' +
              '<div class="share-item-meta">' +
                '<div class="share-item-name" title="' + escHtml(it.name) + '">' + escHtml(it.name) + '</div>' +
                '<div class="share-item-sub">' + escHtml(sub) + '</div>' +
              '</div>' +
              '<button type="button" class="btn-accent share-item-act share-dl-btn" data-rxid="' + escHtml(it.id) + '">' + (isProj ? 'Get Project' : 'Receive') + '</button>' +
            '</div>';
          }).join("");
          rList.querySelectorAll(".share-dl-btn").forEach(function (b) {
            b.addEventListener("click", function () {
              b.disabled = true;
              share.downloadRemoteItem(b.getAttribute("data-rxid")).catch(function () {}).then(function () {
                b.disabled = false;
              });
            });
          });
        }
      }

      if (hHead && hList) {
        if (!snap.receivedItems.length) {
          hHead.style.display = "none";
          hList.innerHTML = "";
        } else {
          hHead.style.display = "block";
          hList.innerHTML = snap.receivedItems.map(function (it) {
            var isProj = it.kind === "project";
            return '<div class="share-item">' +
              '<span class="share-item-badge' + (isProj ? ' is-proj' : '') + '">' + (isProj ? 'AEP' : 'SAVED') + '</span>' +
              '<div class="share-item-meta">' +
                '<div class="share-item-name" title="' + escHtml(it.localPath) + '">' + escHtml(it.aepName || it.filename || it.name) + '</div>' +
                '<div class="share-item-sub">' + escHtml(fmt(it.size) + (it.relinked ? " · Relinked" : "")) + '</div>' +
              '</div>' +
              '<button type="button" class="btn-dark share-item-act share-ae-act" data-histid="' + escHtml(it.id) + '">' + (isProj ? 'Open AE' : 'Import AE') + '</button>' +
            '</div>';
          }).join("");
          hList.querySelectorAll(".share-ae-act").forEach(function (b) {
            b.addEventListener("click", function () {
              var id = b.getAttribute("data-histid");
              var item = snap.receivedItems.find(function (x) { return x.id === id; });
              if (!item) return;
              if (item.kind === "project") share.openAndRelinkReceived(id);
              else if (item.localPath) runJSX('Aether.importAsset("' + esc(item.localPath) + '", true)');
            });
          });
        }
      }

      // Progress bars (Send + Receive views kept in sync)
      var pPct = (snap.progress ? snap.progress.pct : 0);
      var pLbl = (snap.progress ? snap.progress.label : "");
      ["share-prog", "share-rx-prog"].forEach(function (prefix) {
        var tEl = document.getElementById(prefix + "-txt");
        var pEl = document.getElementById(prefix + "-pct");
        var fEl = document.getElementById(prefix + "-fill");
        if (tEl && pLbl) tEl.textContent = pLbl;
        if (pEl) pEl.textContent = pPct + "%";
        if (fEl) fEl.style.width = pPct + "%";
      });
    }

    renderShareUI(share.getSnapshot());
    window.addEventListener("beforeunload", function () {
      share.dispose();
    });
    return share;
  }

  var aetherShare = initShareTab();

  function initFlyoutMenu() {
    if (typeof cs.setPanelFlyoutMenu !== "function") return;
    var menuXML =
      "<Menu>" +
        '<MenuItem Id="aether_refresh" Label="Refresh Aether v2.0.0" Enabled="true" Checked="false"/>' +
      "</Menu>";
    try {
      cs.setPanelFlyoutMenu(menuXML);
      cs.addEventListener("com.adobe.csxs.events.flyoutMenuClicked", function (evt) {
        var data = evt && evt.data ? evt.data : null;
        if (typeof data === "string") {
          try { data = JSON.parse(data); } catch (e) {}
        }
        if (data && data.menuId === "aether_refresh") {
          var extRoot = (window.AetherCore && typeof window.AetherCore.getExtensionRoot === "function")
            ? window.AetherCore.getExtensionRoot()
            : "";
          if (extRoot) {
            var jsxPath = extRoot.replace(/\\/g, "/") + "/host/index.jsx";
            try {
              var reqRf = getCepRequire();
              if (reqRf) {
                var stRf = reqRf("fs").statSync(jsxPath);
                sessionStorage.setItem("aether_jsx_sig_v1", (stRf.mtime ? stRf.mtime.getTime() : 0) + ":" + (stRf.size || 0));
              }
            } catch (eRfS) {}
            cs.evalScript('try { $.evalFile("' + jsxPath.replace(/"/g, '\\"') + '"); } catch (e) {}', function () {
              window.location.reload();
            });
          } else {
            window.location.reload();
          }
        }
      });
    } catch (eFly) {}
  }

  // Boot
  initFlyoutMenu();
  if (typeof window.initColorAI === "function") {
    window.initColorAI({
      runJSX: runJSX,
      setStatus: setStatus,
      copyText: copyTextToClipboard,
      readStore: readStore,
      writeStore: writeStore,
      decodePngDataUrl: decodeCapturedPngDataUrl,
      esc: esc
    });
  }
  if (typeof window.initTextAI === "function") {
    window.initTextAI({
      runJSX: runJSX,
      setStatus: setStatus,
      readStore: readStore,
      writeStore: writeStore,
      esc: esc,
      setPerfAiBusy: setPerfAiBusy,
      bindModelDropdown: bindModelDropdown,
      refreshAllAiModelCaches: refreshAllAiModelCaches,
      getActiveBezier: function () {
        var inp = document.getElementById("bezier-input");
        var raw = inp ? String(inp.value || "").split(",") : [];
        if (raw.length >= 4) {
          var nums = raw.slice(0, 4).map(function (v) { return parseFloat(String(v).trim()); });
          if (nums.every(function (n) { return !isNaN(n) && isFinite(n); })) return nums;
        }
        return [0.16, 1.0, 0.3, 1.0];
      }
    });
  }
  var AI_HUB_CONFIG = {
    video: {
      crumb: "VIDEO AI",
      tools: [
        { key: "deadframe", title: "Dead Frame Remover", icon: "film", desc: "Scan & remove duplicate frames with optional AI subject tracking." },
        { key: "interp", title: "AI Interpolation", icon: "sparkles", desc: "2X–16X RIFE GPU frame interpolation & smooth slow-motion." },
        { key: "depth", title: "Depth Map", icon: "depth", desc: "Generate 16-bit or 8-bit AI depth passes frame-by-frame." },
        { key: "normal", title: "Normal Map", icon: "normal", desc: "Generate surface normal passes for 3D relighting in AE." },
        { key: "roto", title: "Smart Roto", icon: "roto", desc: "AI subject matting, EdgeTAM brush & automatic track mattes." },
        { key: "upscale", title: "Upscale", icon: "fitcomp", desc: "3-tier GPU image & video upscaling (SPAN, Real-ESRGAN, HAT, BasicVSR++)." }
      ]
    },
    audio: {
      crumb: "AUDIO AI",
      tools: [
        { key: "beats", title: "Beat Markers", icon: "audio", desc: "Detect kicks, snares & tempo peaks and snap or sequence layers." },
        { key: "vocal", title: "Voice Isolation", icon: "mic", desc: "Separate clean vocals from music or noisy scenes locally." }
      ]
    },
    text: {
      crumb: "TEXT AI",
      tools: [
        { key: "sep", title: "Text Separator", icon: "split", desc: "Kerning-safe split into characters, words, or lines with null ctrl." },
        { key: "captions", title: "Auto Captions & SRT", icon: "captions", desc: "Whisper local speech-to-text, karaoke & .SRT builder." },
        { key: "anim", title: "Text Animator Engine", icon: "text", desc: "Curve-driven kinetic text presets & per-character stagger." }
      ]
    }
  };

  function openAiHubTool(cat, toolKey) {
    var pane = document.querySelector('#tab-ai .ai-cat-pane[data-aicat="' + cat + '"]');
    if (!pane || pane.getAttribute("data-hub") !== "1") return;
    var cfg = AI_HUB_CONFIG[cat];
    var matched = null;
    pane.querySelectorAll(":scope > .module[data-hub-tool]").forEach(function (mod) {
      var on = mod.getAttribute("data-hub-tool") === toolKey;
      mod.classList.toggle("is-hub-active", on);
      if (on) matched = mod;
    });
    if (!matched) return;
    pane.classList.add("is-tool-open");
    triggerDirectionalSlide(matched, 1);
    syncAiHubHeaderBack();
    var crumbEl = pane.querySelector(".ai-hub-crumb");
    if (crumbEl && cfg) {
      var tMeta = cfg.tools.filter(function (t) { return t.key === toolKey; })[0];
      crumbEl.textContent = cfg.crumb + (tMeta ? " · " + tMeta.title : "");
    }
    var panelBody = document.querySelector(".panel-body");
    if (panelBody) panelBody.scrollTop = 0;
    requestAnimationFrame(function () {
      syncTabVisuals(state.activeTab);
      if (toolKey === "upscale" && window.AetherUpscaleAI && window.AetherUpscaleAI.onOpened) {
        setTimeout(function () {
          window.AetherUpscaleAI.onOpened();
        }, 360);
      }
    });
  }

  function closeAiHubTool(cat) {
    var pane = document.querySelector('#tab-ai .ai-cat-pane[data-aicat="' + cat + '"]');
    if (!pane) return;
    pane.classList.remove("is-tool-open");
    var hubGrid = pane.querySelector(".ai-hub-grid");
    if (hubGrid) triggerDirectionalSlide(hubGrid, -1);
    syncAiHubHeaderBack();
    pane.querySelectorAll(":scope > .module.is-hub-active").forEach(function (mod) {
      mod.classList.remove("is-hub-active");
    });
    var panelBody = document.querySelector(".panel-body");
    if (panelBody) panelBody.scrollTop = 0;
  }

  function initAiFeatureHubs() {
    Object.keys(AI_HUB_CONFIG).forEach(function (cat) {
      var cfg = AI_HUB_CONFIG[cat];
      var pane = document.querySelector('#tab-ai .ai-cat-pane[data-aicat="' + cat + '"]');
      if (!pane || pane.getAttribute("data-hub") === "1") return;
      var mods = Array.prototype.slice.call(pane.children).filter(function (el) {
        return el.classList && el.classList.contains("module");
      });
      if (mods.length < 2 || mods.length !== cfg.tools.length) return;

      pane.setAttribute("data-hub", "1");
      mods.forEach(function (mod, idx) {
        mod.setAttribute("data-hub-tool", cfg.tools[idx].key);
      });

      var backbar = document.createElement("div");
      backbar.className = "ai-hub-backbar";
      backbar.innerHTML =
        '<button type="button" class="ai-hub-back-btn"><span class="dot-icon dot-icon-sm" data-icon="chevronLeft">' + makeIconSVG("chevronLeft") + '</span><span>Back</span></button>' +
        '<span class="ai-hub-crumb">' + cfg.crumb + "</span>";
      backbar.querySelector(".ai-hub-back-btn").addEventListener("click", function () {
        closeAiHubTool(cat);
      });

      var hubGrid = document.createElement("div");
      hubGrid.className = "ai-hub-grid";
      cfg.tools.forEach(function (tool) {
        var card = document.createElement("button");
        card.type = "button";
        card.className = "ai-hub-card";
        card.setAttribute("data-hub-open", tool.key);
        card.innerHTML =
          '<div class="ai-hub-card-top">' +
            '<span class="ai-hub-ico"><span class="dot-icon" data-icon="' + tool.icon + '">' + makeIconSVG(tool.icon) + "</span></span>" +
            '<span class="dot-icon dot-icon-sm ai-hub-arrow" data-icon="chevronRight">' + makeIconSVG("chevronRight") + "</span>" +
          "</div>" +
          '<div class="ai-hub-body">' +
            '<div class="ai-hub-title">' + tool.title + "</div>" +
            '<div class="ai-hub-desc">' + tool.desc + "</div>" +
          "</div>";
        card.addEventListener("click", function () {
          openAiHubTool(cat, tool.key);
        });
        hubGrid.appendChild(card);
      });

      pane.insertBefore(hubGrid, pane.firstChild);
      pane.insertBefore(backbar, hubGrid);
    });
  }

  var UI_HUB_CONFIG = {
    crumb: "Theme & UI",
    tools: [
      { key: "theme",   title: "Theme & Accent",    desc: "Base surface presets, accent colors & custom color picker.", icon: "color" },
      { key: "bg",      title: "Custom Background", desc: "Panel wallpaper, blur, glass opacity, anchor & curve media.", icon: "image" },
      { key: "display", title: "Display & Style",   desc: "UI blur glass, icon style, labels, comp widget, scale & density.", icon: "sparkles" },
      { key: "tabs",    title: "Tabs & Reset",      desc: "Startup tab preference, tab ordering & reset to defaults.", icon: "layers" },
      { key: "labels",  title: "Layer Labels",      desc: "Custom After Effects layer label colors & randomizer presets.", icon: "palette" }
    ]
  };

  function openUiSettingsSection(toolKey) {
    var pane = document.getElementById("settings-pane-ui");
    if (!pane || pane.getAttribute("data-hub") !== "1") return;
    var matched = null;
    pane.querySelectorAll(":scope > .module[data-hub-tool]").forEach(function (mod) {
      var on = mod.getAttribute("data-hub-tool") === toolKey;
      mod.classList.toggle("is-hub-active", on);
      if (on) matched = mod;
    });
    if (!matched) return;
    pane.classList.add("is-tool-open");
    triggerDirectionalSlide(matched, 1);
    var crumbEl = pane.querySelector(".ai-hub-crumb");
    if (crumbEl) {
      var tMeta = UI_HUB_CONFIG.tools.filter(function (t) { return t.key === toolKey; })[0];
      crumbEl.textContent = UI_HUB_CONFIG.crumb + (tMeta ? " · " + tMeta.title : "");
    }
    var ob = settingsOverlay ? settingsOverlay.querySelector(".overlay-body") : null;
    if (ob) ob.scrollTop = 0;
    syncAllRangeTracks();
  }

  function closeUiSettingsSection(silent) {
    var pane = document.getElementById("settings-pane-ui");
    if (!pane) return;
    var wasOpen = pane.classList.contains("is-tool-open");
    pane.classList.remove("is-tool-open");
    if (!silent && wasOpen) {
      var hubGrid = pane.querySelector(".ai-hub-grid");
      if (hubGrid) triggerDirectionalSlide(hubGrid, -1);
    }
    pane.querySelectorAll(":scope > .module.is-hub-active").forEach(function (mod) {
      mod.classList.remove("is-hub-active");
    });
    var ob = settingsOverlay ? settingsOverlay.querySelector(".overlay-body") : null;
    if (ob) ob.scrollTop = 0;
  }

  function initUiSettingsHub() {
    var pane = document.getElementById("settings-pane-ui");
    if (!pane || pane.getAttribute("data-hub") === "1") return;
    var mods = Array.prototype.slice.call(pane.children).filter(function (el) {
      return el.classList && el.classList.contains("module");
    });
    if (mods.length !== UI_HUB_CONFIG.tools.length) return;

    pane.setAttribute("data-hub", "1");
    mods.forEach(function (mod, idx) {
      mod.setAttribute("data-hub-tool", UI_HUB_CONFIG.tools[idx].key);
    });

    var backbar = document.createElement("div");
    backbar.className = "ai-hub-backbar";
    backbar.innerHTML =
      '<button type="button" class="ai-hub-back-btn"><span class="dot-icon dot-icon-sm" data-icon="chevronLeft">' + makeIconSVG("chevronLeft") + '</span><span>Back</span></button>' +
      '<span class="ai-hub-crumb">' + UI_HUB_CONFIG.crumb + "</span>";
    backbar.querySelector(".ai-hub-back-btn").addEventListener("click", function () {
      closeUiSettingsSection(false);
    });

    var hubGrid = document.createElement("div");
    hubGrid.className = "ai-hub-grid";
    UI_HUB_CONFIG.tools.forEach(function (tool) {
      var card = document.createElement("button");
      card.type = "button";
      card.className = "ai-hub-card";
      card.setAttribute("data-hub-open", tool.key);
      card.innerHTML =
        '<div class="ai-hub-card-top">' +
          '<span class="ai-hub-ico"><span class="dot-icon" data-icon="' + tool.icon + '">' + makeIconSVG(tool.icon) + "</span></span>" +
          '<span class="dot-icon dot-icon-sm ai-hub-arrow" data-icon="chevronRight">' + makeIconSVG("chevronRight") + "</span>" +
        "</div>" +
        '<div class="ai-hub-body">' +
          '<div class="ai-hub-title">' + tool.title + "</div>" +
          '<div class="ai-hub-desc">' + tool.desc + "</div>" +
        "</div>";
      card.addEventListener("click", function () {
        openUiSettingsSection(tool.key);
      });
      hubGrid.appendChild(card);
    });

    pane.insertBefore(hubGrid, pane.firstChild);
    pane.insertBefore(backbar, hubGrid);
  }

  function initUniversalSearch() {
    var triggerBtns = [
      document.getElementById("btn-universal-search"),
      document.getElementById("btn-universal-search-top")
    ].filter(Boolean);
    var overlay = document.getElementById("universal-search-overlay");
    var pop = document.getElementById("universal-search-pop");
    var input = document.getElementById("us-input");
    var clearBtn = document.getElementById("us-clear-btn");
    var escBtn = document.getElementById("us-esc-btn");
    var resultsEl = document.getElementById("us-results");
    if (!triggerBtns.length || !overlay || !pop || !input || !resultsEl) return;

    var SEARCH_ENTRIES = [
      { title: "Precompose", path: "Workspace · Layers", tab: "layers", selector: "#btn-precomp", icon: "precomp", aliases: "precomp nest comp" },
      { title: "Decompose (Extract)", path: "Workspace · Layers", tab: "layers", selector: "#btn-decomp", icon: "decomp", aliases: "decomp unprecomp extract" },
      { title: "Comp Duplicate", path: "Workspace · Layers", tab: "layers", selector: "#btn-dup-comp", icon: "copy", aliases: "duplicate comp clone" },
      { title: "Trim Comp to Layers", path: "Workspace · Layers", tab: "layers", selector: "#btn-trim-comp", icon: "trim", aliases: "trim work area" },
      { title: "Fit Comp", path: "Workspace · Layers", tab: "layers", selector: "#btn-fit-comp", icon: "fitcomp", aliases: "fit scale layers" },
      { title: "Anchor Point Grid", path: "Workspace · Layers", tab: "layers", selector: "#ap-view-anchor", icon: "target", aliases: "anchor center pivot", onOpen: function () { setAnchorPasterView("anchor"); } },
      { title: "Image Paster (Clipboard)", path: "Workspace · Layers", tab: "layers", selector: "#ap-view-paster", icon: "clipboard", aliases: "paste clipboard image url", onOpen: function () { setAnchorPasterView("paster"); } },
      { title: "Create Layer (Null / Text / Solid)", path: "Workspace · Layers", tab: "layers", selector: "#tab-layers .create-grid", icon: "plus", aliases: "null text solid adjustment shape light camera" },
      { title: "Align & Distribute", path: "Workspace · Layers", tab: "layers", selector: "#tab-layers .align-mod", icon: "layers", aliases: "align center left right top bottom" },
      { title: "Curve Engine (Bezier)", path: "Workspace · Motion", tab: "motion", selector: "#tab-motion .module", icon: "curve", aliases: "bezier graph ease speed curve snap" },
      { title: "Text & Typography", path: "Workspace · Text", tab: "text", selector: "#tab-text .module", icon: "text", aliases: "font tracking leading paragraph" },
      { title: "Active Comp & Project Utilities", path: "Workspace · Project", tab: "project", selector: "#tab-project .module", icon: "props", aliases: "comp settings fps resolution clean organize purge" },
      { title: "Clean Unused Footage", path: "Workspace · Project", tab: "project", selector: "#btn-clean", icon: "clean", aliases: "remove unused project clean" },
      { title: "Share & Collect Project", path: "Workspace · Share", tab: "share", selector: "#tab-share .module", icon: "share", aliases: "collect package export share" },
      { title: "Turbo Export (Headless Render)", path: "Workspace · Export", tab: "export", selector: "#btn-exp-run", icon: "play", aliases: "export render aerender ffmpeg mp4 prores webm crash resume" },
      { title: "Dead Frame Detection / Remover", path: "A.I Tools · Video AI", tab: "video_ai", hubCat: "video", hubTool: "deadframe", selector: "#btn-df-scan", icon: "film", aliases: "dead frame remover detection duplicate frames" },
      { title: "AI Interpolation (RIFE)", path: "A.I Tools · Video AI", tab: "video_ai", hubCat: "video", hubTool: "interp", selector: "#btn-interp-run", icon: "sparkles", aliases: "rife slowmo fps interpolation 2x 4x 8x 16x" },
      { title: "Upscale AI (Image & Video)", path: "A.I Tools · Video AI", tab: "video_ai", hubCat: "video", hubTool: "upscale", selector: "#btn-up-run", icon: "fitcomp", aliases: "upscale super resolution span realesrgan hat swinir basicvsr 2x 4x denoise" },
      { title: "Depth Map", path: "A.I Tools · Video AI", tab: "video_ai", hubCat: "video", hubTool: "depth", selector: "#btn-depth-run", icon: "depth", aliases: "depth anything vda zdepth 16-bit" },
      { title: "Normal Map", path: "A.I Tools · Video AI", tab: "video_ai", hubCat: "video", hubTool: "normal", selector: "#btn-normal-run", icon: "normal", aliases: "normal relight 3d normalcrafter" },
      { title: "Smart Roto", path: "A.I Tools · Video AI", tab: "video_ai", hubCat: "video", hubTool: "roto", selector: "#btn-roto-run", icon: "roto", aliases: "roto matte edgetam rvm isnet mask" },
      { title: "Beat Markers", path: "A.I Tools · Audio AI", tab: "audio_ai", hubCat: "audio", hubTool: "beats", selector: "#btn-add-beats", icon: "audio", aliases: "beats bpm kick snare snap sequence" },
      { title: "Voice Isolation", path: "A.I Tools · Audio AI", tab: "audio_ai", hubCat: "audio", hubTool: "vocal", selector: "#btn-isolate-vocals", icon: "mic", aliases: "vocal isolation demucs stem" },
      { title: "Color AI Studio", path: "A.I Tools · Color AI", tab: "color_ai", selector: "#color-ai-root .module", icon: "palette", aliases: "palette gradient swatch color" },
      { title: "Text Separator", path: "A.I Tools · Text AI", tab: "text_ai", hubCat: "text", hubTool: "sep", selector: "#btn-txt-separate", icon: "split", aliases: "split text letters words lines kerning" },
      { title: "Auto Captions & SRT", path: "A.I Tools · Text AI", tab: "text_ai", hubCat: "text", hubTool: "captions", selector: "#btn-txt-cap-run", icon: "captions", aliases: "whisper captions subtitles srt karaoke" },
      { title: "Text Animator Engine", path: "A.I Tools · Text AI", tab: "text_ai", hubCat: "text", hubTool: "anim", selector: '#text-ai-root .module[data-hub-tool="anim"]', icon: "text", aliases: "text animator preset stagger" },
      { title: "Media Downloader", path: "Assets · Downloader", tab: "assets", selector: "#tab-assets .module", icon: "download", aliases: "youtube download ytdlp video audio" },
      { title: "Asset Library", path: "Assets · Library", tab: "library", selector: "#tab-library .module", icon: "folder", aliases: "library folder ffx presets" },
      { title: "Media Preview", path: "Assets · Preview", tab: "preview", selector: "#tab-preview .module", icon: "play", aliases: "preview player video audio" }
    ];

    // Also auto-index labeled buttons that aren't already covered
    var seenSelectors = {};
    SEARCH_ENTRIES.forEach(function (e) { seenSelectors[e.selector] = true; });
    document.querySelectorAll(".tab-panel button[id]").forEach(function (btn) {
      var sel = "#" + btn.id;
      if (seenSelectors[sel]) return;
      var lbl = btn.querySelector(".btn-lbl, .tile-title, .proj-tile-title, span:not(.dot-icon)");
      var txt = (lbl ? lbl.textContent : btn.textContent || "").replace(/\s+/g, " ").trim();
      if (!txt || txt.length < 2 || txt.length > 38) return;
      var panel = btn.closest(".tab-panel");
      if (!panel) return;
      var tab = panel.id.replace(/^tab-/, "");
      var hubCat = null, hubTool = null;
      if (tab === "ai") {
        var pane = btn.closest(".ai-cat-pane");
        var cat = pane ? pane.getAttribute("data-aicat") : "video";
        tab = cat + "_ai";
        var hubMod = btn.closest('.module[data-hub-tool]');
        if (hubMod && pane && pane.getAttribute("data-hub") === "1") {
          hubCat = cat;
          hubTool = hubMod.getAttribute("data-hub-tool");
        }
      }
      seenSelectors[sel] = true;
      SEARCH_ENTRIES.push({
        title: txt,
        path: (TAB_LABELS[tab] || tab),
        tab: tab,
        hubCat: hubCat,
        hubTool: hubTool,
        selector: sel,
        icon: "search",
        aliases: btn.title || ""
      });
    });

    var activeIdx = 0;
    var currentMatches = [];
    var glowTimer = 0;

    function syncSearchOrigin(originBtn) {
      if (!pop) return;
      var src = originBtn;
      if (!src || !src.offsetWidth) {
        for (var i = 0; i < triggerBtns.length; i++) {
          if (triggerBtns[i] && triggerBtns[i].offsetWidth) {
            src = triggerBtns[i];
            break;
          }
        }
      }
      if (!src || !src.offsetWidth) return;
      var btnRect = src.getBoundingClientRect();
      var popCx = pop.offsetLeft + (pop.offsetWidth / 2);
      var popCy = pop.offsetTop + (pop.offsetHeight / 2);
      var dx = (btnRect.left + btnRect.width / 2) - popCx;
      var dy = (btnRect.top + btnRect.height / 2) - popCy;
      pop.style.setProperty("--us-origin-x", dx.toFixed(1) + "px");
      pop.style.setProperty("--us-origin-y", dy.toFixed(1) + "px");
    }

    function closeSearch() {
      syncSearchOrigin();
      overlay.classList.remove("open");
      overlay.setAttribute("aria-hidden", "true");
      triggerBtns.forEach(function (b) { b.classList.remove("is-open"); });
    }

    function openSearch(originBtn) {
      renderResults(input.value);
      syncSearchOrigin(originBtn);
      void pop.offsetWidth;
      overlay.classList.add("open");
      overlay.setAttribute("aria-hidden", "false");
      triggerBtns.forEach(function (b) { b.classList.add("is-open"); });
      setTimeout(function () { input.focus(); input.select(); }, 30);
    }

    function jumpToEntry(entry) {
      if (!entry) return;
      closeSearch();
      switchTab(entry.tab);
      if (entry.hubCat && entry.hubTool) {
        openAiHubTool(entry.hubCat, entry.hubTool);
      }
      if (typeof entry.onOpen === "function") {
        entry.onOpen();
      }
      requestAnimationFrame(function () {
        var target = document.querySelector(entry.selector);
        if (!target) return;
        try {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
        } catch (eSc) {
          target.scrollIntoView(true);
        }
        document.querySelectorAll(".us-highlight-glow").forEach(function (el) {
          el.classList.remove("us-highlight-glow");
        });
        void target.offsetWidth;
        target.classList.add("us-highlight-glow");
        if (glowTimer) clearTimeout(glowTimer);
        glowTimer = setTimeout(function () {
          target.classList.remove("us-highlight-glow");
        }, 1600);
      });
    }

    function renderResults(rawQ) {
      var q = String(rawQ || "").trim().toLowerCase();
      if (clearBtn) clearBtn.style.display = q ? "inline-flex" : "none";
      var terms = q ? q.split(/\s+/) : [];
      currentMatches = SEARCH_ENTRIES.filter(function (entry) {
        if (!terms.length) return true;
        var hay = (entry.title + " " + entry.path + " " + (entry.aliases || "")).toLowerCase();
        return terms.every(function (t) { return hay.indexOf(t) !== -1; });
      }).slice(0, 10);

      activeIdx = 0;
      resultsEl.innerHTML = "";
      if (!currentMatches.length) {
        resultsEl.innerHTML = '<div class="us-empty">No matching tools found.</div>';
        return;
      }
      currentMatches.forEach(function (entry, idx) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "us-item" + (idx === 0 ? " active" : "");
        btn.innerHTML =
          '<span class="us-item-left">' +
            '<span class="dot-icon dot-icon-sm" data-icon="' + entry.icon + '">' + makeIconSVG(entry.icon) + "</span>" +
            '<span class="us-item-title">' + entry.title + "</span>" +
          "</span>" +
          '<span class="us-item-path">' + entry.path + "</span>";
        btn.addEventListener("click", function () { jumpToEntry(entry); });
        resultsEl.appendChild(btn);
      });
    }

    triggerBtns.forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        if (overlay.classList.contains("open")) closeSearch();
        else openSearch(btn);
      });
    });

    if (escBtn) {
      escBtn.addEventListener("click", function () {
        closeSearch();
      });
    }

    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) closeSearch();
    });

    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        input.value = "";
        renderResults("");
        input.focus();
      });
    }

    input.addEventListener("input", function () {
      renderResults(input.value);
    });

    input.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSearch();
        return;
      }
      if (!currentMatches.length) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        activeIdx = (activeIdx + (e.key === "ArrowDown" ? 1 : currentMatches.length - 1)) % currentMatches.length;
        resultsEl.querySelectorAll(".us-item").forEach(function (el, i) {
          el.classList.toggle("active", i === activeIdx);
        });
        var act = resultsEl.querySelector(".us-item.active");
        if (act && act.scrollIntoView) act.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        e.preventDefault();
        jumpToEntry(currentMatches[activeIdx] || currentMatches[0]);
      }
    });

    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && String(e.key || "").toLowerCase() === "k") {
        e.preventDefault();
        if (overlay.classList.contains("open")) closeSearch();
        else openSearch();
      } else if (e.key === "Escape" && overlay.classList.contains("open")) {
        e.preventDefault();
        closeSearch();
      }
    });
  }

  function initPanelScrollEdges() {
    var shellWrap = document.getElementById("spatial-main-shell");
    var body = shellWrap ? shellWrap.querySelector(":scope > .panel-body") : null;
    if (!shellWrap || !body) return;
    var rafId = 0;
    function sync() {
      rafId = 0;
      var canUp = body.scrollTop > 2;
      var canDown = (body.scrollTop + body.clientHeight) < (body.scrollHeight - 2);
      shellWrap.classList.toggle("can-scroll-up", canUp);
      shellWrap.classList.toggle("can-scroll-down", canDown);
    }
    function schedule() {
      if (!rafId) rafId = window.requestAnimationFrame(sync);
    }
    body.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    if (typeof ResizeObserver === "function") {
      var ro = new ResizeObserver(schedule);
      ro.observe(body);
    }
    if (typeof MutationObserver === "function") {
      var mo = new MutationObserver(schedule);
      mo.observe(body, { childList: true });
    }
    sync();
  }

  var AE_LABEL_COLORS = [
    { idx: 0,  name: "None",       hex: "#71717A" },
    { idx: 1,  name: "Red",        hex: "#B53838" },
    { idx: 2,  name: "Yellow",     hex: "#E4D84C" },
    { idx: 3,  name: "Aqua",       hex: "#A9CBC7" },
    { idx: 4,  name: "Pink",       hex: "#E5BCC9" },
    { idx: 5,  name: "Lavender",   hex: "#A9A9CA" },
    { idx: 6,  name: "Peach",      hex: "#E7C19E" },
    { idx: 7,  name: "Sea Foam",   hex: "#B3C7B3" },
    { idx: 8,  name: "Blue",       hex: "#677DE0" },
    { idx: 9,  name: "Green",      hex: "#4AA44C" },
    { idx: 10, name: "Purple",     hex: "#8E2C9A" },
    { idx: 11, name: "Orange",     hex: "#E8920D" },
    { idx: 12, name: "Brown",      hex: "#7F452A" },
    { idx: 13, name: "Fuchsia",    hex: "#F46DD6" },
    { idx: 14, name: "Cyan",       hex: "#3DA2A5" },
    { idx: 15, name: "Sandstone",  hex: "#A89677" },
    { idx: 16, name: "Dark Green", hex: "#1E401E" }
  ];

  var LAYER_LABEL_ROWS = [
    { key: "null",       label: "Null",       def: 1 },
    { key: "text",       label: "Text",       def: 14 },
    { key: "solid",      label: "Solid",      def: 1 },
    { key: "adjustment", label: "Adjustment", def: 7 },
    { key: "shape",      label: "Shape",      def: 8 },
    { key: "light",      label: "Light",      def: 6 },
    { key: "camera",     label: "Camera",     def: 1 },
    { key: "footage",    label: "Footage",    def: 3 },
    { key: "precomp",    label: "Precomp",    def: 5 }
  ];

  function loadLabelTheme() {
    var out = {};
    LAYER_LABEL_ROWS.forEach(function (r) { out[r.key] = r.def; });
    try {
      var raw = localStorage.getItem("aether_label_theme");
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          LAYER_LABEL_ROWS.forEach(function (r) {
            if (parsed[r.key] !== undefined) out[r.key] = Number(parsed[r.key]);
          });
        }
      }
    } catch (e) {}
    return out;
  }

  var activeLabelTheme = loadLabelTheme();

  function syncLabelThemeToHost(applyToComp) {
    var jsonStr = JSON.stringify(activeLabelTheme).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    var fn = applyToComp ? "applyLayerLabelThemeToComp" : "setLayerLabelTheme";
    runJSX("Aether." + fn + '("' + jsonStr + '")', function (res) {
      if (applyToComp && res && res.ok) setStatus(res.msg || "Label theme applied.", "ok");
      else if (applyToComp && res && res.error) setStatus(res.error, "warn");
    }, undefined, !applyToComp);
  }

  function saveLabelTheme() {
    try { localStorage.setItem("aether_label_theme", JSON.stringify(activeLabelTheme)); } catch (e) {}
    syncLabelThemeToHost(false);
  }

  function renderLabelThemeUI() {
    var list = document.getElementById("lbl-theme-list");
    if (!list) return;
    list.innerHTML = "";
    LAYER_LABEL_ROWS.forEach(function (row) {
      var curIdx = activeLabelTheme[row.key] !== undefined ? activeLabelTheme[row.key] : row.def;
      var curColor = AE_LABEL_COLORS[curIdx] || AE_LABEL_COLORS[0];

      var wrap = document.createElement("div");
      wrap.className = "lbl-theme-row";

      var left = document.createElement("span");
      left.className = "lbl-name-wrap";
      var dot = document.createElement("span");
      dot.className = "lbl-dot";
      dot.style.background = curColor.hex;
      var nameEl = document.createElement("span");
      nameEl.className = "lbl-name";
      nameEl.textContent = row.label;
      left.appendChild(dot);
      left.appendChild(nameEl);

      var sel = document.createElement("select");
      sel.className = "cai-select lbl-color-sel";
      AE_LABEL_COLORS.forEach(function (c) {
        var opt = document.createElement("option");
        opt.value = String(c.idx);
        opt.textContent = c.name;
        sel.appendChild(opt);
      });
      sel.value = String(curIdx);
      sel.addEventListener("change", function () {
        var v = parseInt(sel.value, 10);
        activeLabelTheme[row.key] = v;
        var picked = AE_LABEL_COLORS[v] || AE_LABEL_COLORS[0];
        dot.style.background = picked.hex;
        saveLabelTheme();
      });

      wrap.appendChild(left);
      wrap.appendChild(sel);
      list.appendChild(wrap);
    });
  }

  function initLayerLabelTheme() {
    renderLabelThemeUI();
    try {
      if (localStorage.getItem("aether_label_theme")) {
        setTimeout(function () { syncLabelThemeToHost(false); }, 1500);
      }
    } catch (eLbl) {}

    var randBtn = document.getElementById("btn-lbl-randomize");
    if (randBtn) {
      randBtn.addEventListener("click", function () {
        var pool = AE_LABEL_COLORS.slice(1).map(function (c) { return c.idx; });
        for (var i = pool.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
        }
        LAYER_LABEL_ROWS.forEach(function (row, idx) {
          activeLabelTheme[row.key] = pool[idx % pool.length];
        });
        renderLabelThemeUI();
        saveLabelTheme();
        syncLabelThemeToHost(true);
      });
    }

    var applyBtn = document.getElementById("btn-lbl-apply");
    if (applyBtn) {
      applyBtn.addEventListener("click", function () {
        saveLabelTheme();
        syncLabelThemeToHost(true);
      });
    }
  }

  initAiFeatureHubs();
  initUiSettingsHub();
  initPanelScrollEdges();
  syncResponsiveShell();
  applyPrefs();
  renderTabs();
  switchTab(state.activeTab);
  syncLeftRail();
  syncAllRangeTracks();
  updateFavFilterBtn();
  renderPresets();
  syncShiftUI();

  function runDeferredPostBoot() {
    setTimeout(function () { try { initLayerLabelTheme(); } catch (eL) {} }, 10);
    setTimeout(function () { try { initUniversalSearch(); } catch (eS) {} }, 160);
  }

  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(function () {
      var sh = document.getElementById("aether-shell");
      if (sh) sh.classList.remove("is-booting");
      if (typeof positionTabIndicator === "function") positionTabIndicator(true);
      setTimeout(runDeferredPostBoot, 50);
    });
  } else {
    var shFallback = document.getElementById("aether-shell");
    if (shFallback) shFallback.classList.remove("is-booting");
    setTimeout(runDeferredPostBoot, 50);
  }

  // Deferred startup cleanup: remove orphaned Aether temp dirs/files > 6h old without slowing panel boot
  setTimeout(function () {
    try {
      var reqTmp = typeof require === "function" ? require : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
      if (!reqTmp) return;
      var fsTmp = reqTmp("fs"), pathTmp = reqTmp("path"), osTmp = reqTmp("os");
      var tmpRoot = osTmp.tmpdir();
      var cutoffMs = Date.now() - (6 * 3600 * 1000);
      var prefixes = ["aether_roto_", "aether_audio_dec_", "aether_df_preview_", "aether_ai_"];
      fsTmp.readdir(tmpRoot, function (err, entries) {
        if (err || !entries) return;
        for (var i = 0; i < entries.length; i++) {
          var name = entries[i];
          var matched = false;
          for (var p = 0; p < prefixes.length; p++) {
            if (name.indexOf(prefixes[p]) === 0) { matched = true; break; }
          }
          if (!matched) continue;
          var full = pathTmp.join(tmpRoot, name);
          try {
            var st = fsTmp.statSync(full);
            if (st && st.mtimeMs < cutoffMs) {
              if (fsTmp.rmSync) fsTmp.rmSync(full, { recursive: true, force: true });
              else if (st.isDirectory()) {
                var sub = fsTmp.readdirSync(full);
                for (var s = 0; s < sub.length; s++) {
                  try { fsTmp.unlinkSync(pathTmp.join(full, sub[s])); } catch (eS) {}
                }
                fsTmp.rmdirSync(full);
              } else {
                fsTmp.unlinkSync(full);
              }
            }
          } catch (eOne) {}
        }
      });
    } catch (eClean) {}
    // Deferred auto-upgrade: if user installed FFmpeg later, optimize any remaining memory/*.gif once
    try {
      if (state.prefs.bgPath && isGifPath(state.prefs.bgPath)) {
        maybeOptimizeBgGifToMp4(state.prefs.bgPath);
      }
      if (state.prefs.compWidgetMediaPath && isGifPath(state.prefs.compWidgetMediaPath)) {
        convertMemoryGifToMp4("widget", state.prefs.compWidgetMediaPath, 480, function (mp4W) {
          if (!mp4W || state.prefs.compWidgetMediaPath === mp4W) return;
          if (state.widgetSessionUrl && state.widgetSessionUrl.indexOf("blob:") === 0) {
            try { URL.revokeObjectURL(state.widgetSessionUrl); } catch (eWr5) {}
          }
          state.widgetSessionUrl = "";
          state.widgetBlobForPath = "";
          state.prefs.compWidgetMediaPath = mp4W;
          savePrefs();
          applyPrefs();
        });
      }
    } catch (eOpt) {}
  }, 4000);
})();
