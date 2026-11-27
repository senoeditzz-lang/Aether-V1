(function (window) {
  "use strict";

  var nodeFs = null;
  var nodePath = null;
  var nodeOs = null;
  try {
    var req = typeof require === "function"
      ? require
      : (window.cep_node && window.cep_node.require ? window.cep_node.require : null);
    if (req) {
      nodeFs = req("fs");
      nodePath = req("path");
      nodeOs = req("os");
    }
  } catch (e) {}

  function getExtensionRoot() {
    if (!nodeFs || !nodePath) return "";
    var cands = [];
    try {
      if (window.__adobe_cep__ && typeof window.__adobe_cep__.getSystemPath === "function") {
        var ext = window.__adobe_cep__.getSystemPath("extension");
        if (ext) cands.push(ext);
      }
    } catch (e1) {}
    try {
      if (window.location && window.location.pathname) {
        var p = decodeURIComponent(window.location.pathname).replace(/^\/([A-Za-z]:)/, "$1");
        cands.push(nodePath.resolve(nodePath.dirname(p), ".."));
      }
    } catch (e2) {}
    if (typeof __dirname === "string") {
      cands.push(nodePath.resolve(__dirname, "..", ".."));
    }
    cands.push(process.cwd());
    for (var i = 0; i < cands.length; i++) {
      try {
        if (cands[i] && nodeFs.existsSync(nodePath.join(cands[i], "CSXS", "manifest.xml"))) {
          return cands[i];
        }
      } catch (e3) {}
    }
    return cands[0] || "";
  }

  function readInstallConfig() {
    if (!nodeFs || !nodePath) return null;
    var root = getExtensionRoot();
    if (!root) return null;
    var cfgPath = nodePath.join(root, "core_location.json");
    try {
      if (nodeFs.existsSync(cfgPath)) {
        return JSON.parse(nodeFs.readFileSync(cfgPath, "utf8"));
      }
    } catch (e) {}
    return null;
  }

  function pushUnique(list, p) {
    if (!p || !nodePath) return;
    var norm = nodePath.normalize(String(p));
    var low = norm.toLowerCase();
    for (var i = 0; i < list.length; i++) {
      if (list[i].toLowerCase() === low) return;
    }
    list.push(norm);
  }

  function getCoreCandidates() {
    var list = [];
    if (!nodePath || !nodeOs) return list;
    if (typeof process !== "undefined" && process.env && process.env.AETHER_CORE_DIR) {
      pushUnique(list, process.env.AETHER_CORE_DIR);
    }
    var cfg = readInstallConfig();
    if (cfg && cfg.coreDir) {
      pushUnique(list, cfg.coreDir);
    }
    if (typeof process !== "undefined" && process.env) {
      if (process.env.LOCALAPPDATA) pushUnique(list, nodePath.join(process.env.LOCALAPPDATA, "Aether"));
      if (process.env.ProgramData) pushUnique(list, nodePath.join(process.env.ProgramData, "Aether"));
      if (process.env.ALLUSERSPROFILE) pushUnique(list, nodePath.join(process.env.ALLUSERSPROFILE, "Aether"));
    }
    var home = typeof nodeOs.homedir === "function" ? nodeOs.homedir() : "";
    if (home) {
      pushUnique(list, nodePath.join(home, "AppData", "Local", "Aether"));
      pushUnique(list, nodePath.join(home, ".aether"));
    }
    pushUnique(list, "C:\\ProgramData\\Aether");
    return list;
  }

  function resolveCoreFile(relParts) {
    if (!nodeFs || !nodePath) return "";
    var roots = getCoreCandidates();
    for (var i = 0; i < roots.length; i++) {
      var cand = nodePath.join.apply(nodePath, [roots[i]].concat(relParts));
      try {
        if (nodeFs.existsSync(cand)) return cand;
      } catch (e) {}
    }
    return "";
  }

  function findPythonExe() {
    var rels = [
      ["venv", "Scripts", "python.exe"],
      ["python", "python.exe"],
      ["venv", "bin", "python3"]
    ];
    for (var i = 0; i < rels.length; i++) {
      var found = resolveCoreFile(rels[i]);
      if (found) return found;
    }
    return "";
  }

  function findFfmpegExe() {
    if (!nodeFs || !nodePath) return "";
    var direct = resolveCoreFile(["bin", "ffmpeg.exe"]);
    if (direct) return direct;
    var roots = getCoreCandidates();
    for (var i = 0; i < roots.length; i++) {
      var imgDir = nodePath.join(roots[i], "venv", "Lib", "site-packages", "imageio_ffmpeg", "binaries");
      try {
        if (nodeFs.existsSync(imgDir)) {
          var files = nodeFs.readdirSync(imgDir);
          for (var f = 0; f < files.length; f++) {
            if (/^ffmpeg.*\.exe$/i.test(files[f])) {
              return nodePath.join(imgDir, files[f]);
            }
          }
        }
      } catch (e) {}
    }
    return "";
  }

  function findHostScript(name) {
    if (!nodeFs || !nodePath) return "";
    var root = getExtensionRoot();
    if (!root) return "";
    var p = nodePath.join(root, "host", name);
    try {
      if (nodeFs.existsSync(p)) return p;
    } catch (e) {}
    return "";
  }

  function isDirWritable(dirPath) {
    if (!nodeFs || !nodePath || !dirPath) return false;
    try {
      if (!nodeFs.existsSync(dirPath)) nodeFs.mkdirSync(dirPath, { recursive: true });
      var probe = nodePath.join(dirPath, ".aether_write_test_" + process.pid);
      nodeFs.writeFileSync(probe, "1");
      nodeFs.unlinkSync(probe);
      return true;
    } catch (e) {
      return false;
    }
  }

  function getWritableCoreDir() {
    if (!nodePath || !nodeOs) return "";
    var cfg = readInstallConfig();
    if (cfg && cfg.coreDir && cfg.scope === "user" && isDirWritable(cfg.coreDir)) {
      return cfg.coreDir;
    }
    if (typeof process !== "undefined" && process.env && process.env.LOCALAPPDATA) {
      return nodePath.join(process.env.LOCALAPPDATA, "Aether");
    }
    var home = typeof nodeOs.homedir === "function" ? nodeOs.homedir() : "";
    if (home) return nodePath.join(home, "AppData", "Local", "Aether");
    return nodePath.join(nodeOs.tmpdir(), "Aether");
  }

  function getWritableSubdir(sub) {
    if (!nodePath) return "";
    var base = getWritableCoreDir();
    return base ? nodePath.join(base, sub) : "";
  }

  window.AetherCore = {
    getExtensionRoot: getExtensionRoot,
    readInstallConfig: readInstallConfig,
    getCoreCandidates: getCoreCandidates,
    resolveCoreFile: resolveCoreFile,
    findPythonExe: findPythonExe,
    findFfmpegExe: findFfmpegExe,
    findHostScript: findHostScript,
    getWritableCoreDir: getWritableCoreDir,
    getWritableSubdir: getWritableSubdir
  };
})(window);
