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

  function parseJsonFile(filePath) {
    if (!nodeFs || !filePath) return null;
    try {
      if (nodeFs.existsSync(filePath)) {
        var parsed = JSON.parse(nodeFs.readFileSync(filePath, "utf8"));
        if (parsed && typeof parsed === "object") return parsed;
      }
    } catch (e) {}
    return null;
  }

  function getDefaultCoreDir() {
    if (!nodePath || !nodeOs) return "";
    if (typeof process !== "undefined" && process.env && process.env.LOCALAPPDATA) {
      return nodePath.normalize(nodePath.join(process.env.LOCALAPPDATA, "Aether"));
    }
    var home = typeof nodeOs.homedir === "function" ? nodeOs.homedir() : "";
    if (home) return nodePath.normalize(nodePath.join(home, "AppData", "Local", "Aether"));
    return nodePath.normalize(nodePath.join(nodeOs.tmpdir(), "Aether"));
  }

  function getUserPointerConfigPath() {
    var base = getDefaultCoreDir();
    return base && nodePath ? nodePath.join(base, "core_location.json") : "";
  }

  function readInstallConfig() {
    if (!nodeFs || !nodePath) return null;
    var root = getExtensionRoot();
    var extCfg = root ? parseJsonFile(nodePath.join(root, "core_location.json")) : null;
    var userCfg = parseJsonFile(getUserPointerConfigPath());
    if (extCfg && extCfg.coreDir && userCfg && userCfg.coreDir) {
      var extTs = String(extCfg.installedAt || "");
      var usrTs = String(userCfg.installedAt || "");
      return usrTs > extTs ? userCfg : extCfg;
    }
    if (extCfg && extCfg.coreDir) return extCfg;
    if (userCfg && userCfg.coreDir) return userCfg;
    return extCfg || userCfg || null;
  }

  function writeCoreLocation(coreDir) {
    if (!nodeFs || !nodePath || !coreDir) return { ok: false, error: "File system unavailable" };
    var normDir = nodePath.normalize(String(coreDir).trim()).replace(/[\\\/]+$/, "");
    if (/^[A-Za-z]:$/.test(normDir)) normDir += "\\";
    var root = getExtensionRoot();
    var userInfo = "";
    try {
      if (nodeOs && typeof nodeOs.userInfo === "function") {
        userInfo = nodeOs.userInfo().username || "";
      }
    } catch (eU) {}
    var hostName = "";
    try {
      if (nodeOs && typeof nodeOs.hostname === "function") hostName = nodeOs.hostname() || "";
    } catch (eH) {}

    var payload = {
      scope: "user",
      owner: (hostName && userInfo) ? (hostName + "\\" + userInfo) : (userInfo || "user"),
      machine: hostName || "",
      coreDir: normDir,
      extDir: root || "",
      installedAt: new Date().toISOString()
    };
    var jsonText = JSON.stringify(payload, null, 2) + "\n";

    var wrote = false;
    var writtenPaths = [];
    if (root) {
      try {
        var extCfgPath = nodePath.join(root, "core_location.json");
        nodeFs.writeFileSync(extCfgPath, jsonText, "utf8");
        wrote = true;
        writtenPaths.push(extCfgPath);
      } catch (eW1) {}
    }

    // Write fallback pointer in %LOCALAPPDATA%\Aether\core_location.json when extension root is read-only
    // or if an older fallback pointer already exists there so both stay in sync.
    var userPtr = getUserPointerConfigPath();
    if (userPtr && (!wrote || nodeFs.existsSync(userPtr))) {
      try {
        nodeFs.mkdirSync(nodePath.dirname(userPtr), { recursive: true });
        nodeFs.writeFileSync(userPtr, jsonText, "utf8");
        wrote = true;
        writtenPaths.push(userPtr);
      } catch (eW2) {}
    }

    try {
      if (window.localStorage) window.localStorage.setItem("aether_core_dir_v1", normDir);
    } catch (eLs) {}

    return wrote
      ? { ok: true, coreDir: normDir, configPaths: writtenPaths }
      : { ok: false, error: "Could not write core_location.json" };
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
    try {
      var stored = window.localStorage && window.localStorage.getItem("aether_core_dir_v1");
      if (stored) pushUnique(list, stored);
    } catch (eLs) {}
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

  function getConfiguredCoreDir() {
    if (typeof process !== "undefined" && process.env && process.env.AETHER_CORE_DIR) {
      return nodePath ? nodePath.normalize(process.env.AETHER_CORE_DIR) : process.env.AETHER_CORE_DIR;
    }
    var cfg = readInstallConfig();
    if (cfg && cfg.coreDir && nodePath) {
      return nodePath.normalize(cfg.coreDir);
    }
    try {
      var stored = window.localStorage && window.localStorage.getItem("aether_core_dir_v1");
      if (stored && nodePath) return nodePath.normalize(stored);
    } catch (eLs) {}
    var cands = getCoreCandidates();
    for (var i = 0; i < cands.length; i++) {
      if (inspectCoreState(cands[i]).isInstalled) return cands[i];
    }
    return getDefaultCoreDir();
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

  function fileExistsMin(p, minSize) {
    if (!nodeFs || !p) return false;
    try {
      if (!nodeFs.existsSync(p)) return false;
      if (minSize && nodeFs.statSync(p).size < minSize) return false;
      return true;
    } catch (e) {
      return false;
    }
  }

  function inspectCoreState(targetDir) {
    var dir = targetDir && nodePath ? nodePath.normalize(String(targetDir)) : getConfiguredCoreDir();
    var info = {
      coreDir: dir,
      exists: false,
      isInstalled: false,
      hasPython: false,
      hasVenv: false,
      pythonExe: "",
      pythonVersion: "",
      ffmpegExe: "",
      hasFfmpeg: false,
      hasCloudflared: false,
      models: {
        rifePro: false,
        rifeLite: false,
        kimVocal: false,
        nsnet2: false
      },
      marker: null
    };
    if (!nodeFs || !nodePath || !dir) return info;

    try { info.exists = nodeFs.existsSync(dir); } catch (e0) {}
    if (!info.exists) return info;

    var venvPy = nodePath.join(dir, "venv", "Scripts", "python.exe");
    var nixPy = nodePath.join(dir, "venv", "bin", "python3");
    var embPy = nodePath.join(dir, "python", "python.exe");

    info.hasVenv = fileExistsMin(venvPy, 1024) || fileExistsMin(nixPy, 1024);
    info.hasPython = fileExistsMin(embPy, 1024);
    info.pythonExe = fileExistsMin(venvPy, 1024) ? venvPy : (fileExistsMin(nixPy, 1024) ? nixPy : (info.hasPython ? embPy : ""));
    info.isInstalled = Boolean(info.hasVenv);

    try {
      var cfgPath = nodePath.join(dir, "venv", "pyvenv.cfg");
      if (nodeFs.existsSync(cfgPath)) {
        var cfgTxt = nodeFs.readFileSync(cfgPath, "utf8");
        var mVer = cfgTxt.match(/^\s*version\s*=\s*([^\r\n]+)/mi);
        if (mVer) info.pythonVersion = mVer[1].trim();
      }
    } catch (eCfg) {}

    info.marker = parseJsonFile(nodePath.join(dir, ".aether_core.json"));
    if (!info.pythonVersion && info.marker && info.marker.python) {
      info.pythonVersion = String(info.marker.python);
    }

    var binFf = nodePath.join(dir, "bin", "ffmpeg.exe");
    if (fileExistsMin(binFf, 1000000)) {
      info.ffmpegExe = binFf;
      info.hasFfmpeg = true;
    } else {
      try {
        var imgDir = nodePath.join(dir, "venv", "Lib", "site-packages", "imageio_ffmpeg", "binaries");
        if (nodeFs.existsSync(imgDir)) {
          var files = nodeFs.readdirSync(imgDir);
          for (var f = 0; f < files.length; f++) {
            if (/^ffmpeg.*\.exe$/i.test(files[f])) {
              info.ffmpegExe = nodePath.join(imgDir, files[f]);
              info.hasFfmpeg = true;
              break;
            }
          }
        }
      } catch (eFf) {}
    }

    info.hasCloudflared = fileExistsMin(nodePath.join(dir, "bin", "cloudflared.exe"), 1000000);
    info.models.rifePro = fileExistsMin(nodePath.join(dir, "models", "rife49_ens.onnx"), 100000);
    info.models.rifeLite = fileExistsMin(nodePath.join(dir, "models", "rife_v425lite.onnx"), 100000);
    info.models.kimVocal = fileExistsMin(nodePath.join(dir, "models", "Kim_Vocal_2.onnx"), 100000);
    info.models.nsnet2 = fileExistsMin(nodePath.join(dir, "models", "nsnet2-20ms-48k-baseline.onnx"), 100000);
    return info;
  }

  function getSpawnEnv(extraEnv) {
    var base = {};
    if (typeof process !== "undefined" && process.env) {
      base = Object.assign({}, process.env);
    }
    var activeDir = getConfiguredCoreDir();
    if (activeDir) base.AETHER_CORE_DIR = activeDir;
    if (extraEnv && typeof extraEnv === "object") {
      Object.assign(base, extraEnv);
    }
    return base;
  }

  function getWritableCoreDir() {
    if (!nodePath || !nodeOs) return "";
    var configured = getConfiguredCoreDir();
    if (configured && isDirWritable(configured)) {
      return configured;
    }
    return getDefaultCoreDir();
  }

  function getWritableSubdir(sub) {
    if (!nodePath) return "";
    var base = getWritableCoreDir();
    return base ? nodePath.join(base, sub) : "";
  }

  window.AetherCore = {
    getExtensionRoot: getExtensionRoot,
    getDefaultCoreDir: getDefaultCoreDir,
    readInstallConfig: readInstallConfig,
    writeCoreLocation: writeCoreLocation,
    getCoreCandidates: getCoreCandidates,
    getConfiguredCoreDir: getConfiguredCoreDir,
    resolveCoreFile: resolveCoreFile,
    findPythonExe: findPythonExe,
    findFfmpegExe: findFfmpegExe,
    findHostScript: findHostScript,
    getWritableCoreDir: getWritableCoreDir,
    getWritableSubdir: getWritableSubdir,
    inspectCoreState: inspectCoreState,
    getSpawnEnv: getSpawnEnv
  };
})(window);
