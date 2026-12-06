/**
 * Aether Share v1.1 — Zero-DB Encrypted Token P2P File & AE Project Sharing Engine
 * - Compatible with all Adobe CEP Node versions (strict single-options http/https.request)
 * - Pure Node cloudflared downloader + DoH (*.trycloudflare.com) & retry resilience (Zero Python required for Token/Tunnel/Files)
 * - Strict 1-to-1 session lease (HTTP 423 Locked blocks any 3rd user trying to connect)
 * - Streams AE whole project bundles (.aep + footage + Aether temp + relink) with Python -> PowerShell .NET Zip fallback
 */
(function (global) {
  "use strict";

  function nodeReq(name) {
    if (typeof global !== "undefined" && global.cep_node && typeof global.cep_node.require === "function") {
      return global.cep_node.require(name);
    }
    if (typeof require === "function") {
      return require(name);
    }
    return null;
  }

  var http = nodeReq("http");
  var https = nodeReq("https");
  var urlMod = nodeReq("url");
  var crypto = nodeReq("crypto");
  var fs = nodeReq("fs");
  var path = nodeReq("path");
  var os = nodeReq("os");
  var cp = nodeReq("child_process");

  var LEASE_TIMEOUT_MS = 45000;
  var HEARTBEAT_MS = 3500;
  var CLOUDFLARED_WIN_URL =
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe";

  function safeTokenEqual(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
    var ba = Buffer.from(a, "utf8");
    var bb = Buffer.from(b, "utf8");
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  }

  function toB64Url(str) {
    return Buffer.from(str, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function fromB64Url(str) {
    var s = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return Buffer.from(s, "base64").toString("utf8");
  }

  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
    return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  }

  function sanitizeFilename(name, fallback) {
    var clean = path ? path.basename(String(name || fallback || "shared_file")) : String(name || fallback || "shared_file");
    clean = clean.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
    return clean || "shared_file";
  }

  function ensureDirSync(dirPath) {
    if (!fs || !path || !dirPath) return;
    if (fs.existsSync(dirPath)) return;
    var parent = path.dirname(dirPath);
    if (parent && parent !== dirPath) ensureDirSync(parent);
    try { fs.mkdirSync(dirPath); } catch (e) { if (e.code !== "EEXIST") throw e; }
  }

  function parseJSXResult(raw) {
    if (raw && typeof raw === "object") return raw;
    try { return JSON.parse(raw); } catch (e) { return { ok: false, msg: raw || "AE response error" }; }
  }

  function buildFullUrl(baseUrl, route) {
    var base = String(baseUrl || "").replace(/\/+$/, "");
    var r = String(route || "");
    if (!r) return base;
    if (r.charAt(0) !== "/") r = "/" + r;
    return base + r;
  }

  // Single-object request builder compatible with Node v6 .. Node v26
  function makeRequestOptions(fullUrl, method, headers, resolvedIp) {
    var u = urlMod.parse(fullUrl);
    var isHttps = u.protocol === "https:";
    var host = u.hostname || "127.0.0.1";
    var hdrs = Object.assign({}, headers || {});
    if (resolvedIp && !hdrs.Host) hdrs.Host = host;
    var opts = {
      protocol: u.protocol,
      hostname: resolvedIp || host,
      port: u.port ? parseInt(u.port, 10) : (isHttps ? 443 : 80),
      path: u.path || "/",
      method: method || "GET",
      headers: hdrs
    };
    if (isHttps && resolvedIp) {
      opts.servername = host;
    }
    return { mod: isHttps ? https : http, opts: opts, origHost: host };
  }

  function resolveViaDoh(hostname) {
    return new Promise(function (resolve, reject) {
      if (!https) return reject(new Error("HTTPS unavailable"));
      var req = https.request({
        protocol: "https:",
        hostname: "1.1.1.1",
        port: 443,
        path: "/dns-query?name=" + encodeURIComponent(hostname) + "&type=A",
        method: "GET",
        headers: { "Accept": "application/dns-json", "User-Agent": "AetherShare/1.1" }
      }, function (res) {
        var chunks = [];
        res.on("data", function (c) { chunks.push(c); });
        res.on("end", function () {
          try {
            var json = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
            var ans = (json.Answer || []).find(function (a) { return a && a.type === 1 && a.data; });
            if (ans && ans.data) return resolve(ans.data);
          } catch (e) {}
          reject(new Error("DNS lookup failed for " + hostname));
        });
      });
      req.setTimeout(5000, function () { req.destroy(new Error("DoH timeout")); });
      req.on("error", reject);
      req.end();
    });
  }

  function downloadBinaryFollowRedirects(urlStr, destPartPath, onProgress, hopsLeft) {
    var hops = typeof hopsLeft === "number" ? hopsLeft : 6;
    if (hops <= 0) return Promise.reject(new Error("Too many redirects downloading cloudflared"));
    return new Promise(function (resolve, reject) {
      var reqMeta = makeRequestOptions(urlStr, "GET", { "User-Agent": "AetherShare/1.1" });
      var req = reqMeta.mod.request(reqMeta.opts, function (res) {
        if ([301, 302, 303, 307, 308].indexOf(res.statusCode) !== -1 && res.headers.location) {
          res.resume();
          var nextUrl = urlMod.resolve(urlStr, res.headers.location);
          return downloadBinaryFollowRedirects(nextUrl, destPartPath, onProgress, hops - 1).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error("Tunnel binary download failed (HTTP " + res.statusCode + ")"));
        }
        var total = parseInt(res.headers["content-length"] || "0", 10);
        var got = 0;
        var tStart = Date.now();
        var tLast = tStart;
        var bytesLast = 0;
        var spdMbps = 0;
        var ws = fs.createWriteStream(destPartPath);
        res.on("data", function (chunk) {
          got += chunk.length;
          var now = Date.now();
          var dt = (now - tLast) / 1000;
          if (dt >= 0.35 || (total > 0 && got >= total)) {
            if (dt > 0.05) {
              var inst = ((got - bytesLast) / 1048576) / dt;
              spdMbps = spdMbps <= 0 ? inst : (0.65 * spdMbps + 0.35 * inst);
              tLast = now;
              bytesLast = got;
            } else if ((now - tStart) / 1000 > 0.05) {
              spdMbps = (got / 1048576) / ((now - tStart) / 1000);
            }
            var doneMb = (got / 1048576).toFixed(1);
            if (onProgress) {
              if (total > 0) {
                var totMb = Math.max(0.1, total / 1048576).toFixed(1);
                var pct = Math.min(96, Math.round(5 + (got / total) * 90));
                onProgress(pct, "DOWNLOADING CLOUDFLARED TUNNEL (" + doneMb + " / " + totMb + " MB · " + spdMbps.toFixed(1) + " MB/s)...");
              } else {
                onProgress(25, "DOWNLOADING CLOUDFLARED TUNNEL (" + doneMb + " MB · " + spdMbps.toFixed(1) + " MB/s)...");
              }
            }
          }
        });
        res.on("error", reject);
        ws.on("error", reject);
        res.pipe(ws);
        ws.on("finish", function () { resolve(destPartPath); });
      });
      req.setTimeout(45000, function () { req.destroy(new Error("Tunnel binary download timed out")); });
      req.on("error", reject);
      req.end();
    });
  }

  function pickBestLanIp() {
    if (!os || typeof os.networkInterfaces !== "function") return "127.0.0.1";
    var ifaces = os.networkInterfaces();
    var candidates = [];
    Object.keys(ifaces).forEach(function (iface) {
      var list = ifaces[iface] || [];
      list.forEach(function (info) {
        if (!info || info.family !== "IPv4" || info.internal) return;
        var addr = info.address;
        var low = iface.toLowerCase();
        var score = 10;
        if (/wi-?fi|ethernet|wlan|eth|en0|en1/.test(low)) score += 30;
        if (/vethernet|hyper-v|vmware|virtualbox|vbox|wsl|loopback|docker/.test(low)) score -= 40;
        if (/tailscale/.test(low) || /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(addr)) score += 20;
        if (/^192\.168\.|^10\./.test(addr)) score += 10;
        candidates.push({ addr: addr, score: score });
      });
    });
    candidates.sort(function (a, b) { return b.score - a.score; });
    return candidates.length ? candidates[0].addr : "127.0.0.1";
  }

  function computeFileSha256(filePath) {
    return new Promise(function (resolve, reject) {
      var h = crypto.createHash("sha256");
      var rs = fs.createReadStream(filePath);
      rs.on("data", function (chunk) { h.update(chunk); });
      rs.on("error", reject);
      rs.on("end", function () { resolve(h.digest("hex")); });
    });
  }

  function uniqueDestFile(dir, baseName) {
    var clean = sanitizeFilename(baseName, "file");
    var full = path.join(dir, clean);
    if (!fs.existsSync(full)) return full;
    var parsed = path.parse(clean);
    var n = 2;
    while (fs.existsSync(path.join(dir, parsed.name + "_" + n + parsed.ext))) n++;
    return path.join(dir, parsed.name + "_" + n + parsed.ext);
  }

  function encodeShareToken(opts) {
    var payload = {
      v: 1,
      m: opts.mode === "tunnel" ? "t" : "l",
      h: opts.host,
      k: opts.secret,
      n: String(opts.senderName || "Aether User").slice(0, 28)
    };
    if (opts.port) payload.p = opts.port;
    var prefix = opts.mode === "tunnel" ? "AE-T-" : "AE-L-";
    return prefix + toB64Url(JSON.stringify(payload));
  }

  function decodeShareToken(rawToken) {
    var t = String(rawToken || "").trim();
    if (!t) throw new Error("Paste a Share Token first.");
    var match = /^AE-(T|L)-([A-Za-z0-9_-]+)$/.exec(t);
    if (!match) throw new Error("Invalid Aether Share Token format.");
    var data = JSON.parse(fromB64Url(match[2]));
    if (!data || !data.h || !data.k) throw new Error("Incomplete Aether Share Token.");
    var isTunnel = match[1] === "T" || data.m === "t";
    var baseUrl = "";
    if (isTunnel) {
      if (/^https?:\/\//i.test(data.h)) baseUrl = data.h.replace(/\/+$/, "");
      else if (data.h.indexOf(".") !== -1) baseUrl = "https://" + data.h;
      else baseUrl = "https://" + data.h + ".trycloudflare.com";
    } else {
      var proto = (data.p === 443) ? "https" : "http";
      baseUrl = proto + "://" + data.h + ":" + (data.p || 80);
    }
    return {
      mode: isTunnel ? "tunnel" : "lan",
      baseUrl: baseUrl,
      secret: String(data.k),
      senderName: String(data.n || "Aether Peer")
    };
  }

  function AetherShare(deps) {
    deps = deps || {};
    this.extRoot = deps.extRoot || "";
    this.resolvePython = deps.resolvePython || function (cb) { cb("python"); };
    this.resolvePythonTool = deps.resolvePythonTool || null;
    this.runJSX = deps.runJSX || function (_code, cb) { if (cb) cb('{"ok":false,"msg":"ExtendScript unavailable"}'); };
    this.setStatus = deps.setStatus || function () {};
    this.onChange = deps.onChange || function () {};
    this.peerName = deps.peerName || (os ? os.hostname() : "Aether Editor");
    this.localPeerId = crypto ? crypto.randomBytes(12).toString("hex") : String(Date.now());

    // Host (Sender) state
    this.hostMode = "tunnel"; // "tunnel" | "lan"
    this.hostServer = null;
    this.hostPort = 0;
    this.tunnelProc = null;
    this.hostState = "idle"; // "idle" | "starting" | "waiting" | "locked" | "error"
    this.hostSecret = "";
    this.hostToken = "";
    this.hostBaseUrl = "";
    this.activeLease = null; // { peerId, peerName, grantToken, connectedAt, lastSeen }
    this.blockedAttempts = 0;
    this.lastBlockedMsg = "";
    this.outbox = [];

    // Client (Receiver) state
    this.clientState = "disconnected"; // "disconnected" | "connecting" | "connected" | "blocked" | "error"
    this.clientError = "";
    this.connInfo = null;
    this.remoteOutbox = [];
    this.receivedItems = [];
    this.hbTimer = null;

    this.autoAE = true;
    this.destDir = deps.defaultDestDir || (os ? path.join(os.homedir(), "Downloads", "Aether_Shared") : "");
    this.progress = { active: false, pct: 0, label: "READY · TOKEN P2P 1-TO-1" };
    this._leaseCheckTimer = null;
    this._dohCache = {};
    this._workDir = os ? path.join(os.tmpdir(), "aether_share_stage_" + (process ? process.pid : "1")) : "";
  }

  AetherShare.encodeToken = encodeShareToken;
  AetherShare.decodeToken = decodeShareToken;
  AetherShare.formatBytes = formatBytes;

  AetherShare.prototype.emit = function () {
    if (typeof this.onChange === "function") this.onChange(this.getSnapshot());
  };

  AetherShare.prototype.setProgress = function (pct, label, active) {
    this.progress = {
      active: active !== undefined ? !!active : (pct > 0 && pct < 100),
      pct: Math.max(0, Math.min(100, Math.round(pct || 0))),
      label: String(label || "")
    };
    this.emit();
  };

  AetherShare.prototype.getSnapshot = function () {
    return {
      hostMode: this.hostMode,
      hostState: this.hostState,
      hostToken: this.hostToken,
      activeLease: this.activeLease ? {
        peerName: this.activeLease.peerName,
        connectedAt: this.activeLease.connectedAt
      } : null,
      blockedAttempts: this.blockedAttempts,
      lastBlockedMsg: this.lastBlockedMsg,
      outbox: this.outbox.slice(),
      clientState: this.clientState,
      clientError: this.clientError,
      connInfo: this.connInfo ? {
        senderName: this.connInfo.senderName,
        mode: this.connInfo.mode
      } : null,
      remoteOutbox: this.remoteOutbox.slice(),
      receivedItems: this.receivedItems.slice(),
      autoAE: this.autoAE,
      destDir: this.destDir,
      progress: Object.assign({}, this.progress)
    };
  };

  AetherShare.prototype._resolvePythonExec = function (cb) {
    if (typeof this.resolvePythonTool === "function") {
      var pt = this.resolvePythonTool("share_tools.py");
      if (pt && pt.pyExe && pt.scriptPath && fs.existsSync(pt.scriptPath)) {
        return cb(pt.pyExe, pt.scriptPath);
      }
    }
    var scriptPath = this.extRoot ? path.join(this.extRoot, "host", "share_tools.py") : "";
    if (!scriptPath || !fs.existsSync(scriptPath)) {
      return cb(null, null);
    }
    this.resolvePython(function (pyExe) {
      cb(pyExe || null, scriptPath);
    });
  };

  // PowerShell .NET Zip fallback when Python/share_tools.py is absent on a friend's PC
  AetherShare.prototype._bundleFallbackPs = function (specPath, onProgress) {
    var psFile = path.join(this._workDir || os.tmpdir(), "aether_bundle_" + Date.now() + ".ps1");
    var script = [
      'param([string]$SpecPath)',
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.IO.Compression',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '$spec = Get-Content -Raw -Encoding UTF8 $SpecPath | ConvertFrom-Json',
      '$outZip = [System.IO.Path]::GetFullPath($spec.out_zip)',
      '$outDir = [System.IO.Path]::GetDirectoryName($outZip)',
      'New-Item -ItemType Directory -Force -Path $outDir | Out-Null',
      '$tmpZip = "$outZip.part"',
      'if (Test-Path $tmpZip) { Remove-Item $tmpZip -Force }',
      '$used = New-Object "System.Collections.Generic.HashSet[string]" ([StringComparer]::OrdinalIgnoreCase)',
      '$srcToArc = @{}',
      '$entries = @()',
      '$manifestItems = @()',
      '$used.Add("manifest.json") | Out-Null',
      'function SafeSeg($s, $fb) { $c = ($s -replace "[^a-zA-Z0-9._ -]", "_").Trim(" ."); if ($c) { return $c } return $fb }',
      'function UniqueArc($d) { $n = ($d -replace "\\\\", "/").TrimStart("/"); if ($used.Add($n)) { return $n }; $r = [IO.Path]::GetFileNameWithoutExtension($n); $dir = [IO.Path]::GetDirectoryName($n) -replace "\\\\", "/"; $ext = [IO.Path]::GetExtension($n); $i = 2; while ($true) { $cand = if ($dir) { "$dir/${r}_$i$ext" } else { "${r}_$i$ext" }; if ($used.Add($cand)) { return $cand }; $i++ } }',
      '$aepArc = ""',
      '$aepName = if ($spec.aep_name) { $spec.aep_name } else { "SharedProject.aep" }',
      'if ($spec.aep_path -and (Test-Path $spec.aep_path)) {',
      '  $ca = [IO.Path]::GetFullPath($spec.aep_path)',
      '  $aepArc = UniqueArc ("project/" + (SafeSeg $aepName "project.aep"))',
      '  $srcToArc[$ca.ToLower()] = $aepArc',
      '  $entries += @{ src = $ca; arc = $aepArc; size = (Get-Item $ca).Length }',
      '}',
      'foreach ($it in ($spec.items)) {',
      '  $p = $it.absPath; if (-not $p -or -not (Test-Path $p)) { continue }',
      '  $cat = SafeSeg $it.category "Footage"',
      '  if ([bool]$it.isSeq -and ($it.seqDir -or (Split-Path -Parent $p))) {',
      '    $seqDir = if ($it.seqDir) { $it.seqDir } else { Split-Path -Parent $p }',
      '    if (Test-Path $seqDir) {',
      '      $seqFolder = SafeSeg (Split-Path -Leaf $seqDir) "Sequence"',
      '      $firstName = [IO.Path]::GetFileName($p)',
      '      $firstArc = ""; $seqArcs = @()',
      '      $filesInSeq = Get-ChildItem -LiteralPath $seqDir -File -ErrorAction SilentlyContinue | Sort-Object Name',
      '      foreach ($sf in $filesInSeq) {',
      '        if ($sf.Extension -notmatch "^\\.(png|jpe?g|tga|tif|tiff|exr|dpx|bmp|cin|sgi|iff)$") { continue }',
      '        $cp = [IO.Path]::GetFullPath($sf.FullName); $k = $cp.ToLower()',
      '        $arc = if ($srcToArc.ContainsKey($k)) { $srcToArc[$k] } else { $na = UniqueArc ("footage/$cat/$seqFolder/" + (SafeSeg $sf.Name "frame")); $srcToArc[$k] = $na; $entries += @{ src = $cp; arc = $na; size = $sf.Length }; $na }',
      '        $seqArcs += $arc',
      '        if (-not $firstArc -and $sf.Name.ToLower() -eq $firstName.ToLower()) { $firstArc = $arc }',
      '      }',
      '      if (-not $firstArc -and $seqArcs.Count -gt 0) { $firstArc = $seqArcs[0] }',
      '      if ($firstArc) {',
      '        $manifestItems += [PSCustomObject]@{ id = $it.id; name = $it.name; category = $cat; isSeq = $true; relZipPath = $firstArc; seqPaths = $seqArcs; srcBasename = $firstName; sha256 = ""; size = ($filesInSeq | Measure-Object -Property Length -Sum).Sum }',
      '        continue',
      '      }',
      '    }',
      '  }',
      '  $cp = [IO.Path]::GetFullPath($p); $k = $cp.ToLower()',
      '  $arc = if ($srcToArc.ContainsKey($k)) { $srcToArc[$k] } else { $na = UniqueArc ("footage/$cat/" + (SafeSeg ([IO.Path]::GetFileName($cp)) "asset")); $srcToArc[$k] = $na; $entries += @{ src = $cp; arc = $na; size = (Get-Item $cp).Length }; $na }',
      '  $manifestItems += [PSCustomObject]@{ id = $it.id; name = $it.name; category = $cat; isSeq = [bool]$it.isSeq; relZipPath = $arc; srcBasename = [IO.Path]::GetFileName($cp); sha256 = ""; size = (Get-Item $cp).Length }',
      '}',
      '$zf = [System.IO.Compression.ZipFile]::Open($tmpZip, [System.IO.Compression.ZipArchiveMode]::Create)',
      '$hashes = @{}',
      '$idx = 0; $cnt = [Math]::Max(1, $entries.Count)',
      'try {',
      '  foreach ($e in $entries) {',
      '    $idx++',
      '    $ext = [IO.Path]::GetExtension($e.src).ToLower()',
      '    $lvl = if (@(".aep",".aepx",".json",".txt",".ffx",".jsx") -contains $ext) { [IO.Compression.CompressionLevel]::Optimal } else { [IO.Compression.CompressionLevel]::NoCompression }',
      '    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zf, $e.src, $e.arc, $lvl) | Out-Null',
      '    $sha = (Get-FileHash -Algorithm SHA256 $e.src).Hash.ToLower()',
      '    $hashes[$e.arc] = @{ sha256 = $sha; size = $e.size }',
      '    $pct = [int](10 + ($idx / $cnt) * 85)',
      '    Write-Output "PROGRESS $pct Packing $idx/$cnt"',
      '  }',
      '  foreach ($mi in $manifestItems) { if ($hashes.ContainsKey($mi.relZipPath)) { $mi.sha256 = $hashes[$mi.relZipPath].sha256 } }',
      '  $manifest = @{ version = 1; kind = "ae_project_bundle"; sender = $spec.sender_name; aepEntry = $aepArc; aepName = $aepName; assetCount = $manifestItems.Count; fileCount = $entries.Count; files = $hashes; items = $manifestItems }',
      '  $me = $zf.CreateEntry("manifest.json")',
      '  $sw = New-Object IO.StreamWriter($me.Open(), [Text.Encoding]::UTF8)',
      '  $sw.Write(($manifest | ConvertTo-Json -Depth 8))',
      '  $sw.Dispose()',
      '} finally { $zf.Dispose() }',
      'Move-Item -Force $tmpZip $outZip',
      '$zSha = (Get-FileHash -Algorithm SHA256 $outZip).Hash.ToLower()',
      '$zSz = (Get-Item $outZip).Length',
      '$out = @{ ok = $true; zipPath = $outZip; zipSize = $zSz; zipSha256 = $zSha; aepName = $aepName; assetCount = $manifestItems.Count; fileCount = $entries.Count } | ConvertTo-Json -Compress',
      'Write-Output ("DONE_JSON:" + $out)'
    ].join("\r\n");

    ensureDirSync(path.dirname(psFile));
    fs.writeFileSync(psFile, script, "utf8");
    return this._spawnLineTool("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psFile, "-SpecPath", specPath], onProgress)
      .then(function (r) { try { fs.unlinkSync(psFile); } catch (e) {} return r; }, function (err) { try { fs.unlinkSync(psFile); } catch (e) {} throw err; });
  };

  AetherShare.prototype._extractFallbackPs = function (zipPath, destDir, onProgress) {
    var psFile = path.join(this._workDir || os.tmpdir(), "aether_extract_" + Date.now() + ".ps1");
    var script = [
      'param([string]$ZipPath, [string]$DestDir)',
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.IO.Compression',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '$destFull = [IO.Path]::GetFullPath($DestDir).TrimEnd("\\") + "\\"',
      'New-Item -ItemType Directory -Force -Path $DestDir | Out-Null',
      '$zf = [IO.Compression.ZipFile]::OpenRead($ZipPath)',
      'try {',
      '  $me = $zf.GetEntry("manifest.json"); if (-not $me) { throw "Invalid Aether bundle: manifest.json missing" }',
      '  $sr = New-Object IO.StreamReader($me.Open(), [Text.Encoding]::UTF8)',
      '  $manifest = $sr.ReadToEnd() | ConvertFrom-Json',
      '  $sr.Dispose()',
      '  $tot = [Math]::Max(1, $zf.Entries.Count); $i = 0',
      '  foreach ($e in $zf.Entries) {',
      '    $i++',
      '    if ($e.FullName -eq "manifest.json" -or $e.FullName.EndsWith("/")) { continue }',
      '    $target = [IO.Path]::GetFullPath((Join-Path $DestDir $e.FullName))',
      '    if (-not $target.StartsWith($destFull, [StringComparison]::OrdinalIgnoreCase)) { throw ("Blocked unsafe zip path: " + $e.FullName) }',
      '    $pdir = [IO.Path]::GetDirectoryName($target); if ($pdir) { New-Item -ItemType Directory -Force -Path $pdir | Out-Null }',
      '    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $target, $true)',
      '    $pct = [int](10 + ($i / $tot) * 85); Write-Output "PROGRESS $pct Extracted $i/$tot"',
      '  }',
      '  $aepLocal = if ($manifest.aepEntry) { [IO.Path]::GetFullPath((Join-Path $DestDir $manifest.aepEntry)) } else { "" }',
      '  $relink = @()',
      '  foreach ($mi in ($manifest.items)) {',
      '    $lp = if ($mi.relZipPath) { [IO.Path]::GetFullPath((Join-Path $DestDir $mi.relZipPath)) } else { "" }',
      '    if ($lp -and (Test-Path $lp)) {',
      '      $relink += @{ id = $mi.id; name = $mi.name; srcBasename = $mi.srcBasename; category = $mi.category; isSeq = [bool]$mi.isSeq; localPath = $lp }',
      '    }',
      '  }',
      '  $out = @{ ok = $true; destDir = $DestDir; aepPath = $aepLocal; aepName = $manifest.aepName; assetCount = $relink.Count; relinkItems = $relink } | ConvertTo-Json -Depth 6 -Compress',
      '  Write-Output ("DONE_JSON:" + $out)',
      '} finally { $zf.Dispose() }'
    ].join("\r\n");

    ensureDirSync(path.dirname(psFile));
    fs.writeFileSync(psFile, script, "utf8");
    return this._spawnLineTool("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psFile, "-ZipPath", zipPath, "-DestDir", destDir], onProgress)
      .then(function (r) { try { fs.unlinkSync(psFile); } catch (e) {} return r; }, function (err) { try { fs.unlinkSync(psFile); } catch (e) {} throw err; });
  };

  AetherShare.prototype._spawnLineTool = function (exe, args, onProgress) {
    return new Promise(function (resolve, reject) {
      var spawnOpts = { windowsHide: true };
      if (window.AetherCore && typeof window.AetherCore.getSpawnEnv === "function") {
        spawnOpts.env = window.AetherCore.getSpawnEnv();
      }
      var child = cp.spawn(exe, args, spawnOpts);
      var buf = "";
      var doneData = null;
      var errLog = "";

      child.stdout.on("data", function (chunk) {
        buf += chunk.toString("utf8");
        var lines = buf.split(/\r?\n/);
        buf = lines.pop();
        lines.forEach(function (line) {
          line = line.trim();
          if (!line) return;
          if (line.indexOf("PROGRESS ") === 0) {
            var m = /^PROGRESS\s+(\d+)\s*(.*)$/.exec(line);
            if (m && onProgress) onProgress(parseInt(m[1], 10), m[2]);
          } else if (line.indexOf("DONE_JSON:") === 0) {
            try { doneData = JSON.parse(line.slice(10)); } catch (e) {}
          }
        });
      });

      child.stderr.on("data", function (d) { errLog += d.toString("utf8"); });
      child.on("error", reject);
      child.on("close", function (code) {
        if (buf.trim().indexOf("DONE_JSON:") === 0) {
          try { doneData = JSON.parse(buf.trim().slice(10)); } catch (e) {}
        }
        if (doneData && doneData.ok) return resolve(doneData);
        if (doneData && !doneData.ok) return reject(new Error(doneData.msg || "Helper failed"));
        if (code !== 0) return reject(new Error(errLog.trim() || "Helper exited with code " + code));
        resolve(doneData || { ok: true });
      });
    });
  };

  AetherShare.prototype._runShareTool = function (mode, opts, onProgress) {
    var self = this;
    var args = ["--mode", mode];
    if (opts.spec) args.push("--spec", opts.spec);
    if (opts.zip) args.push("--zip", opts.zip);
    if (opts.dest) args.push("--dest", opts.dest);

    return new Promise(function (resolve, reject) {
      self._resolvePythonExec(function (pyExe, scriptPath) {
        function runPsFallback() {
          if (mode === "bundle") return self._bundleFallbackPs(opts.spec, onProgress).then(resolve, reject);
          if (mode === "extract") return self._extractFallbackPs(opts.zip, opts.dest, onProgress).then(resolve, reject);
          reject(new Error("Unsupported share tool mode: " + mode));
        }

        if (!pyExe || !scriptPath || !fs.existsSync(scriptPath)) {
          return runPsFallback();
        }
        self._spawnLineTool(pyExe, [scriptPath].concat(args), onProgress).then(resolve, function () {
          runPsFallback();
        });
      });
    });
  };

  // Pure Node.js tunnel downloader — ZERO Python or external extension script dependency!
  AetherShare.prototype._ensureTunnelBinary = function () {
    var self = this;
    function isValidTunnelExe(p) {
      try {
        if (p && fs.existsSync(p) && fs.statSync(p).size > 1024 * 1024) {
          var fd = fs.openSync(p, "r");
          var hdr = Buffer.alloc(2);
          fs.readSync(fd, hdr, 0, 2, 0);
          fs.closeSync(fd);
          return hdr.toString("ascii") === "MZ";
        }
      } catch (e) {}
      return false;
    }

    if (window.AetherCore && typeof window.AetherCore.resolveCoreFile === "function") {
      var sharedExe = window.AetherCore.resolveCoreFile(["bin", "cloudflared.exe"]);
      if (isValidTunnelExe(sharedExe)) return Promise.resolve(sharedExe);
    }

    var binDir = (window.AetherCore && typeof window.AetherCore.getWritableSubdir === "function"
      && window.AetherCore.getWritableSubdir("bin"))
      || path.join(process.env.LOCALAPPDATA || os.tmpdir(), "Aether", "bin");
    var exePath = path.join(binDir, "cloudflared.exe");
    if (isValidTunnelExe(exePath)) return Promise.resolve(exePath);

    ensureDirSync(binDir);
    var partPath = exePath + ".part";
    if (window.AetherDlModal) window.AetherDlModal.reset();
    self.setProgress(5, "Downloading Cloudflare Quick Tunnel...", true);
    return downloadBinaryFollowRedirects(CLOUDFLARED_WIN_URL, partPath, function (pct, lbl) {
      self.setProgress(pct, lbl, true);
      if (window.AetherDlModal) window.AetherDlModal.handleProgressLine(pct, lbl, "DOWNLOADING TUNNEL BINARY");
    }).then(function () {
      if (window.AetherDlModal) window.AetherDlModal.hide();
      if (!fs.existsSync(partPath) || fs.statSync(partPath).size < 1024 * 1024) {
        throw new Error("Downloaded cloudflared.exe looks incomplete.");
      }
      var fd2 = fs.openSync(partPath, "r");
      var hdr2 = Buffer.alloc(2);
      fs.readSync(fd2, hdr2, 0, 2, 0);
      fs.closeSync(fd2);
      if (hdr2.toString("ascii") !== "MZ") {
        throw new Error("Downloaded cloudflared.exe is not a valid Windows executable.");
      }
      if (fs.existsSync(exePath)) fs.unlinkSync(exePath);
      fs.renameSync(partPath, exePath);
      return exePath;
    }, function (err) {
      if (window.AetherDlModal) window.AetherDlModal.hide();
      throw err;
    });
  };

  AetherShare.prototype._spawnQuickTunnel = function (localPort) {
    var self = this;
    return self._ensureTunnelBinary().then(function (exePath) {
      return new Promise(function (resolve, reject) {
        self.setProgress(70, "Opening encrypted P2P tunnel...", true);
        var proc = cp.spawn(exePath, [
          "tunnel",
          "--url", "http://127.0.0.1:" + localPort,
          "--no-autoupdate"
        ], { windowsHide: true });
        self.tunnelProc = proc;

        var settled = false;
        var foundTun = null;
        var registered = false;
        var settleTimer = null;
        var logs = "";

        var hardTimer = setTimeout(function () {
          if (!settled) {
            settled = true;
            if (foundTun) resolve(foundTun);
            else reject(new Error("Timed out waiting for Cloudflare Quick Tunnel URL."));
          }
        }, 32000);

        function finishWithTunnel() {
          if (settled || !foundTun) return;
          settled = true;
          clearTimeout(hardTimer);
          if (settleTimer) clearTimeout(settleTimer);
          resolve(foundTun);
        }

        function inspectOutput(chunk) {
          var txt = chunk.toString("utf8");
          logs += txt;
          if (logs.length > 8192) logs = logs.slice(-8192);
          var m = /https:\/\/([a-z0-9-]+)\.trycloudflare\.com/i.exec(txt);
          if (m && !foundTun) {
            foundTun = { fullUrl: m[0], slug: m[1] };
            self.setProgress(88, "Registering tunnel on Cloudflare edge...", true);
            // Allow edge connection registration (or 6s max) so Receiver connects immediately
            settleTimer = setTimeout(finishWithTunnel, 6000);
          }
          if (/Registered tunnel connection/i.test(txt)) {
            registered = true;
            if (foundTun) {
              setTimeout(finishWithTunnel, 900);
            }
          }
        }

        proc.stdout.on("data", inspectOutput);
        proc.stderr.on("data", inspectOutput);
        proc.on("error", function (err) {
          if (!settled) {
            settled = true;
            clearTimeout(hardTimer);
            if (settleTimer) clearTimeout(settleTimer);
            reject(err);
          }
        });
        proc.on("exit", function (code) {
          if (self.tunnelProc === proc) self.tunnelProc = null;
          if (!settled) {
            settled = true;
            clearTimeout(hardTimer);
            if (settleTimer) clearTimeout(settleTimer);
            reject(new Error("Tunnel process exited (" + code + "). Check internet or switch to LAN Mode."));
          }
        });
      });
    });
  };

  AetherShare.prototype._authorizeLockedPeer = function (req, res, requireGrant) {
    var sec = req.headers["x-aether-secret"] || "";
    if (!safeTokenEqual(String(sec), this.hostSecret)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, msg: "Invalid or expired Share Token." }));
      return false;
    }
    if (!requireGrant) return true;

    if (!this.activeLease) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, msg: "Pair handshake required first." }));
      return false;
    }
    var grant = req.headers["x-aether-grant"] || "";
    if (!safeTokenEqual(String(grant), this.activeLease.grantToken)) {
      this.blockedAttempts++;
      this.lastBlockedMsg = "Blocked unauthorized request while 1-to-1 locked with " + this.activeLease.peerName;
      this.emit();
      res.writeHead(423, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        ok: false,
        blocked: true,
        msg: "Session is locked 1-to-1 with " + this.activeLease.peerName + ". Only one peer may connect at a time."
      }));
      return false;
    }
    this.activeLease.lastSeen = Date.now();
    return true;
  };

  AetherShare.prototype._publicManifest = function () {
    return this.outbox.map(function (it) {
      return {
        id: it.id,
        kind: it.kind,
        name: it.name,
        filename: it.filename,
        size: it.size,
        sha256: it.sha256,
        category: it.category || "File",
        aepName: it.aepName || "",
        assetCount: it.assetCount || 0
      };
    });
  };

  AetherShare.prototype._handleHttpRequest = function (req, res) {
    var self = this;
    var parsedUrl = urlMod.parse(req.url, true);
    var pathname = parsedUrl.pathname;

    if (req.method === "GET" && pathname === "/share/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, locked: !!self.activeLease }));
      return;
    }

    if (req.method === "POST" && pathname === "/share/pair") {
      var body = [];
      var size = 0;
      req.on("data", function (ch) {
        size += ch.length;
        if (size <= 16384) body.push(ch);
      });
      req.on("end", function () {
        if (!self._authorizeLockedPeer(req, res, false)) return;
        var info = {};
        try { info = JSON.parse(Buffer.concat(body).toString("utf8") || "{}"); } catch (e) {}
        var reqPeerId = String(info.peerId || "").trim();
        var reqPeerName = String(info.peerName || "Aether User").slice(0, 32);
        if (!reqPeerId) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, msg: "Missing peer identifier." }));
          return;
        }

        var now = Date.now();
        if (self.activeLease && (now - self.activeLease.lastSeen > LEASE_TIMEOUT_MS)) {
          self.activeLease = null;
        }

        if (self.activeLease && self.activeLease.peerId !== reqPeerId) {
          self.blockedAttempts++;
          self.lastBlockedMsg = "Blocked 3rd user (" + reqPeerName + ") — locked 1-to-1 with " + self.activeLease.peerName;
          self.setStatus("Blocked 3rd connection from " + reqPeerName + " (1-to-1 locked).", "warn");
          self.emit();
          res.writeHead(423, { "Content-Type": "application/json" });
          res.end(JSON.stringify({
            ok: false,
            blocked: true,
            msg: "Session busy: Sender is locked 1-to-1 with " + self.activeLease.peerName + ". Try again after they disconnect."
          }));
          return;
        }

        var grant = crypto.randomBytes(24).toString("hex");
        self.activeLease = {
          peerId: reqPeerId,
          peerName: reqPeerName,
          grantToken: grant,
          connectedAt: self.activeLease ? self.activeLease.connectedAt : now,
          lastSeen: now
        };
        self.hostState = "locked";
        self.setStatus("Connected 1-to-1 with " + reqPeerName + ".", "ok");
        self.setProgress(100, "1-TO-1 LOCKED WITH " + reqPeerName.toUpperCase(), false);
        self.emit();

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          grantToken: grant,
          senderName: self.peerName,
          peerName: reqPeerName,
          items: self._publicManifest()
        }));
      });
      return;
    }

    if (req.method === "POST" && pathname === "/share/heartbeat") {
      if (!self._authorizeLockedPeer(req, res, true)) return;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        ok: true,
        senderName: self.peerName,
        items: self._publicManifest()
      }));
      return;
    }

    if (req.method === "POST" && pathname === "/share/unpair") {
      if (!self._authorizeLockedPeer(req, res, true)) return;
      var leftName = self.activeLease ? self.activeLease.peerName : "Peer";
      self.activeLease = null;
      self.hostState = "waiting";
      self.setStatus(leftName + " disconnected. Ready for next 1-to-1 user.", "ok");
      self.setProgress(0, "WAITING FOR NEXT 1-TO-1 PEER", false);
      self.emit();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method === "GET" && pathname === "/share/manifest") {
      if (!self._authorizeLockedPeer(req, res, true)) return;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        ok: true,
        senderName: self.peerName,
        items: self._publicManifest()
      }));
      return;
    }

    if (req.method === "GET" && pathname === "/share/download") {
      if (!self._authorizeLockedPeer(req, res, true)) return;
      var id = (parsedUrl.query && parsedUrl.query.id) || "";
      var item = self.outbox.find(function (x) { return x.id === id; });
      if (!item || !item.filePath || !fs.existsSync(item.filePath)) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, msg: "Shared file no longer exists on sender." }));
        return;
      }
      var stat = fs.statSync(item.filePath);
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": stat.size,
        "Content-Disposition": 'attachment; filename="' + sanitizeFilename(item.filename) + '"',
        "X-Aether-Sha256": item.sha256 || "",
        "X-Aether-Kind": item.kind || "file"
      });
      var rs = fs.createReadStream(item.filePath);
      rs.on("error", function () { try { res.end(); } catch (e) {} });
      rs.pipe(res);
      return;
    }

    if (req.method === "POST" && pathname === "/share/upload") {
      if (!self._authorizeLockedPeer(req, res, true)) return;
      var rawName = sanitizeFilename((parsedUrl.query && parsedUrl.query.filename) || "shared_upload.bin");
      var kind = (parsedUrl.query && parsedUrl.query.kind === "project") ? "project" : "file";
      if (self.destDir) ensureDirSync(self.destDir);
      var outPath = uniqueDestFile(self.destDir || self._workDir, rawName);
      var ws = fs.createWriteStream(outPath);
      var hash = crypto.createHash("sha256");
      var written = 0;

      req.on("data", function (ch) {
        written += ch.length;
        hash.update(ch);
      });
      req.pipe(ws);
      ws.on("finish", function () {
        var sha = hash.digest("hex");
        var rec = {
          id: "in_" + crypto.randomBytes(4).toString("hex"),
          kind: kind,
          name: rawName,
          localPath: outPath,
          size: written,
          sha256: sha,
          fromPeer: self.activeLease ? self.activeLease.peerName : "Peer"
        };
        if (kind === "project") {
          self._extractAndRelinkProject(outPath, rawName, rec).then(function () {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, filename: path.basename(outPath), size: written, sha256: sha }));
          }, function (errExt) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, msg: errExt ? errExt.message : "Failed extracting project bundle" }));
          });
        } else {
          self.receivedItems.unshift(rec);
          if (self.autoAE) self._autoImportFile(rec);
          self.setStatus("Received " + rawName + " (" + formatBytes(written) + ") from peer.", "ok");
          self.emit();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, filename: path.basename(outPath), size: written, sha256: sha }));
        }
      });
      ws.on("error", function (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, msg: err.message }));
      });
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, msg: "Not found" }));
  };

  AetherShare.prototype.startSession = function (modeOverride) {
    var self = this;
    if (!http || !crypto) {
      self.setStatus("Node runtime missing. Enable CEP --enable-nodejs.", "error");
      return Promise.reject(new Error("Node unavailable"));
    }
    var mode = modeOverride || self.hostMode || "tunnel";
    self.hostMode = mode;

    return self.stopSession(true).then(function () {
      self.hostState = "starting";
      self.hostSecret = crypto.randomBytes(16).toString("hex");
      self.activeLease = null;
      self.blockedAttempts = 0;
      self.lastBlockedMsg = "";
      self.setProgress(15, "Starting secure token endpoint...", true);
      self.emit();

      return new Promise(function (resolve, reject) {
        var srv = http.createServer(function (req, res) {
          self._handleHttpRequest(req, res);
        });
        self.hostServer = srv;
        srv.on("error", function (err) {
          self.hostState = "error";
          self.setProgress(0, "SERVER ERROR: " + err.message, false);
          reject(err);
        });

        var bindHost = (mode === "lan") ? "0.0.0.0" : "127.0.0.1";
        srv.listen(0, bindHost, function () {
          self.hostPort = srv.address().port;

          if (self._leaseCheckTimer) clearInterval(self._leaseCheckTimer);
          self._leaseCheckTimer = setInterval(function () {
            if (self.activeLease && (Date.now() - self.activeLease.lastSeen > LEASE_TIMEOUT_MS)) {
              var lost = self.activeLease.peerName;
              self.activeLease = null;
              self.hostState = "waiting";
              self.setProgress(0, "PEER TIMED OUT · READY FOR NEXT", false);
              self.setStatus(lost + " connection timed out. Ready for next 1-to-1 user.", "warn");
            }
          }, 5000);

          if (mode === "lan") {
            var ip = pickBestLanIp();
            self.hostBaseUrl = "http://" + ip + ":" + self.hostPort;
            self.hostToken = encodeShareToken({
              mode: "lan",
              host: ip,
              port: self.hostPort,
              secret: self.hostSecret,
              senderName: self.peerName
            });
            self.hostState = "waiting";
            self.setProgress(100, "LAN TOKEN READY · WAITING FOR 1 PEER", false);
            self.setStatus("Share LAN token generated (" + ip + ").", "ok");
            self.emit();
            return resolve(self.hostToken);
          }

          self._spawnQuickTunnel(self.hostPort).then(function (tun) {
            self.hostBaseUrl = tun.fullUrl;
            self.hostToken = encodeShareToken({
              mode: "tunnel",
              host: tun.slug,
              secret: self.hostSecret,
              senderName: self.peerName
            });
            self.hostState = "waiting";
            self.setProgress(100, "INTERNET TOKEN READY · WAITING FOR 1 PEER", false);
            self.setStatus("Encrypted Internet Share Token ready.", "ok");
            self.emit();
            resolve(self.hostToken);
          }).catch(function (err) {
            self.stopSession(true).then(function () {}, function () {}).then(function () {
              self.hostState = "error";
              self.setProgress(0, "TUNNEL FAILED · TRY LAN MODE", false);
              self.setStatus("Tunnel error: " + err.message, "error");
              self.emit();
              reject(err);
            });
          });
        });
      });
    });
  };

  AetherShare.prototype.kickActivePeer = function () {
    if (!this.activeLease) return;
    var who = this.activeLease.peerName;
    this.activeLease = null;
    this.hostState = this.hostServer ? "waiting" : "idle";
    this.setProgress(0, "DISCONNECTED · READY FOR NEXT PEER", false);
    this.setStatus("Disconnected " + who + ". Ready for next 1-to-1 peer.", "ok");
    this.emit();
  };

  AetherShare.prototype.stopSession = function (silent) {
    var self = this;
    if (self._leaseCheckTimer) {
      clearInterval(self._leaseCheckTimer);
      self._leaseCheckTimer = null;
    }
    if (self.tunnelProc) {
      try { self.tunnelProc.kill(); } catch (e) {}
      self.tunnelProc = null;
    }
    self.activeLease = null;
    self.hostToken = "";
    self.hostSecret = "";
    self.hostBaseUrl = "";
    self.hostState = "idle";

    return new Promise(function (resolve) {
      if (!self.hostServer) {
        if (!silent) {
          self.setProgress(0, "SESSION STOPPED · TOKEN REVOKED", false);
          self.setStatus("Share session stopped and token revoked.", "ok");
        }
        self.emit();
        return resolve();
      }
      var srv = self.hostServer;
      self.hostServer = null;
      srv.close(function () {
        if (!silent) {
          self.setProgress(0, "SESSION STOPPED · TOKEN REVOKED", false);
          self.setStatus("Share session stopped and token revoked.", "ok");
        }
        self.emit();
        resolve();
      });
    });
  };

  AetherShare.prototype._requestJson = function (baseUrl, route, headers, bodyObj, method) {
    var self = this;
    var fullUrl = buildFullUrl(baseUrl, route);
    var parsedHost = (urlMod.parse(fullUrl).hostname || "");
    var cachedIp = self._dohCache[parsedHost] || "";

    function execOnce(ipOverride) {
      return new Promise(function (resolve, reject) {
        var reqMeta = makeRequestOptions(fullUrl, method || "POST", headers, ipOverride);
        var payload = bodyObj ? JSON.stringify(bodyObj) : "";
        if (payload) {
          reqMeta.opts.headers["Content-Type"] = "application/json";
          reqMeta.opts.headers["Content-Length"] = Buffer.byteLength(payload);
        }

        var req = reqMeta.mod.request(reqMeta.opts, function (res) {
          var chunks = [];
          res.on("data", function (c) { chunks.push(c); });
          res.on("end", function () {
            var raw = Buffer.concat(chunks).toString("utf8");
            var json = {};
            try { json = JSON.parse(raw || "{}"); } catch (e) { json = { ok: false, msg: raw }; }
            resolve({ status: res.statusCode, data: json });
          });
        });
        req.setTimeout(15000, function () { req.destroy(new Error("Connection timed out")); });
        req.on("error", reject);
        if (payload) req.write(payload);
        req.end();
      });
    }

    return execOnce(cachedIp).catch(function (err) {
      if (!cachedIp && /\.trycloudflare\.com$/i.test(parsedHost) && (err.code === "ENOTFOUND" || err.code === "EAI_AGAIN" || /ENOTFOUND/i.test(err.message))) {
        return resolveViaDoh(parsedHost).then(function (ip) {
          self._dohCache[parsedHost] = ip;
          return execOnce(ip);
        });
      }
      throw err;
    });
  };

  AetherShare.prototype.connectWithToken = function (rawToken) {
    var self = this;
    var parsed;
    try {
      parsed = decodeShareToken(rawToken);
    } catch (e) {
      self.clientState = "error";
      self.clientError = e.message;
      self.setStatus(e.message, "error");
      self.emit();
      return Promise.reject(e);
    }

    self.disconnectClient(true);
    self.clientState = "connecting";
    self.clientError = "";
    self.setProgress(35, "Verifying Share Token & 1-to-1 lock...", true);
    self.emit();

    function attemptPair(attempt) {
      return self._requestJson(parsed.baseUrl, "/share/pair", {
        "x-aether-secret": parsed.secret
      }, {
        peerId: self.localPeerId,
        peerName: self.peerName
      }, "POST").then(function (resp) {
        if ((resp.status === 502 || resp.status === 503 || resp.status === 530) && attempt < 4) {
          self.setProgress(45 + attempt * 10, "Waiting for tunnel edge (" + attempt + "/4)...", true);
          return new Promise(function (r) { setTimeout(r, 1400); }).then(function () {
            return attemptPair(attempt + 1);
          });
        }
        return resp;
      }, function (err) {
        if (attempt < 3 && (err.code === "ENOTFOUND" || err.code === "ECONNRESET" || /timed out|EAI_AGAIN/i.test(err.message))) {
          self.setProgress(45 + attempt * 10, "Retrying tunnel connection (" + attempt + "/3)...", true);
          return new Promise(function (r) { setTimeout(r, 1200); }).then(function () {
            return attemptPair(attempt + 1);
          });
        }
        throw err;
      });
    }

    return attemptPair(1).then(function (resp) {
      if (resp.status === 423 || (resp.data && resp.data.blocked)) {
        self.clientState = "blocked";
        self.clientError = resp.data.msg || "Session busy: already connected 1-to-1 to another user.";
        self.setProgress(0, "BLOCKED · 1-TO-1 SESSION BUSY", false);
        self.setStatus(self.clientError, "warn");
        self.emit();
        return Promise.reject(new Error(self.clientError));
      }
      if (resp.status !== 200 || !resp.data.ok) {
        var errMsg = (resp.data && resp.data.msg) || ("Pair failed (HTTP " + resp.status + ")");
        self.clientState = "error";
        self.clientError = errMsg;
        self.setProgress(0, "CONNECTION FAILED", false);
        self.setStatus(errMsg, "error");
        self.emit();
        return Promise.reject(new Error(errMsg));
      }

      self.connInfo = {
        baseUrl: parsed.baseUrl,
        secret: parsed.secret,
        grantToken: resp.data.grantToken,
        senderName: resp.data.senderName || parsed.senderName,
        mode: parsed.mode
      };
      self.remoteOutbox = Array.isArray(resp.data.items) ? resp.data.items : [];
      self.clientState = "connected";
      self.clientError = "";
      self.setProgress(100, "PAIRED 1-TO-1 WITH " + self.connInfo.senderName.toUpperCase(), false);
      self.setStatus("Connected 1-to-1 to " + self.connInfo.senderName + ".", "ok");
      self._startHeartbeat();
      self.emit();
      return self.connInfo;
    }).catch(function (err) {
      if (self.clientState === "connecting") {
        self.clientState = "error";
        self.clientError = err.message;
        self.setProgress(0, "UNREACHABLE · CHECK TOKEN", false);
        self.setStatus("Cannot reach sender: " + err.message, "error");
        self.emit();
      }
      throw err;
    });
  };

  AetherShare.prototype._startHeartbeat = function () {
    var self = this;
    if (self.hbTimer) clearInterval(self.hbTimer);
    self.hbTimer = setInterval(function () {
      if (!self.connInfo || self.clientState !== "connected") return;
      self._requestJson(self.connInfo.baseUrl, "/share/heartbeat", {
        "x-aether-secret": self.connInfo.secret,
        "x-aether-grant": self.connInfo.grantToken
      }, {}, "POST").then(function (resp) {
        if (resp.status === 200 && resp.data && resp.data.ok) {
          var list = resp.data.items || [];
          var prevKey = self.remoteOutbox.map(function (i) { return i.id; }).join(",");
          var nextKey = list.map(function (i) { return i.id; }).join(",");
          self.remoteOutbox = list;
          if (prevKey !== nextKey) self.emit();
        } else if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
          self.disconnectClient(true);
          self.clientState = "error";
          self.clientError = (resp.data && resp.data.msg) || "Sender closed session.";
          self.setStatus(self.clientError, "warn");
          self.emit();
        }
      }).catch(function () {});
    }, HEARTBEAT_MS);
  };

  AetherShare.prototype.disconnectClient = function (silent) {
    var self = this;
    if (self.hbTimer) {
      clearInterval(self.hbTimer);
      self.hbTimer = null;
    }
    var oldConn = self.connInfo;
    self.connInfo = null;
    self.remoteOutbox = [];
    self.clientState = "disconnected";
    self.clientError = "";
    if (!silent) {
      self.setProgress(0, "DISCONNECTED FROM SENDER", false);
      self.setStatus("Disconnected cleanly.", "ok");
    }
    self.emit();

    if (oldConn) {
      return self._requestJson(oldConn.baseUrl, "/share/unpair", {
        "x-aether-secret": oldConn.secret,
        "x-aether-grant": oldConn.grantToken
      }, {}, "POST").catch(function () {});
    }
    return Promise.resolve();
  };

  AetherShare.prototype.queueFiles = function (fileItems) {
    var self = this;
    var list = (fileItems || []).filter(function (f) { return f && f.path && fs.existsSync(f.path); });
    if (!list.length) return Promise.resolve([]);

    return Promise.all(list.map(function (f) {
      var stat = fs.statSync(f.path);
      return computeFileSha256(f.path).then(function (sha) {
        var existing = self.outbox.find(function (x) {
          return x.filePath && x.filePath.toLowerCase() === f.path.toLowerCase();
        });
        var item = {
          id: existing ? existing.id : ("sh_" + crypto.randomBytes(4).toString("hex")),
          kind: "file",
          name: f.name || path.basename(f.path),
          filename: path.basename(f.path),
          filePath: f.path,
          size: stat.size,
          sha256: sha,
          category: f.category || "File"
        };
        if (existing) Object.assign(existing, item);
        else self.outbox.unshift(item);
        return item;
      });
    })).then(function (added) {
      self.setStatus("Added " + added.length + " file(s) to Share queue.", "ok");
      self.emit();
      return added;
    });
  };

  AetherShare.prototype.removeOutboxItem = function (id) {
    this.outbox = this.outbox.filter(function (x) { return x.id !== id; });
    this.emit();
  };

  AetherShare.prototype.queueWholeProject = function () {
    var self = this;
    ensureDirSync(self._workDir);
    var aepStageDir = path.join(self._workDir, "collect_" + Date.now());
    self.setProgress(5, "Collecting AE project & dependencies...", true);

    return new Promise(function (resolve, reject) {
      self.runJSX('Aether.collectProjectForShare("' + String(aepStageDir).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '")', function (raw) {
        var res = parseJSXResult(raw);
        if (!res.ok || !res.data) {
          self.setProgress(0, "PROJECT COLLECT FAILED", false);
          self.setStatus(res.msg || "Could not collect AE project.", "error");
          return reject(new Error(res.msg || "Collect failed"));
        }

        var d = res.data;
        var baseName = path.basename(d.aepName || "Project", path.extname(d.aepName || ".aep"));
        var outZip = path.join(self._workDir, sanitizeFilename(baseName, "Project") + "_AetherShare.zip");
        var specPath = path.join(aepStageDir, "bundle_spec.json");
        ensureDirSync(aepStageDir);
        fs.writeFileSync(specPath, JSON.stringify({
          out_zip: outZip,
          aep_path: d.aepPath,
          aep_name: d.aepName,
          sender_name: self.peerName,
          items: d.items || []
        }, null, 2), "utf8");

        self._runShareTool("bundle", { spec: specPath }, function (pct, lbl) {
          self.setProgress(pct, lbl, true);
        }).then(function (bRes) {
          self.outbox = self.outbox.filter(function (x) { return x.kind !== "project"; });
          var projItem = {
            id: "proj_" + crypto.randomBytes(4).toString("hex"),
            kind: "project",
            name: d.aepName + " (Whole Project + " + bRes.assetCount + " assets)",
            filename: path.basename(bRes.zipPath),
            filePath: bRes.zipPath,
            size: bRes.zipSize,
            sha256: bRes.zipSha256,
            category: "AE Project",
            aepName: d.aepName,
            assetCount: bRes.assetCount
          };
          self.outbox.unshift(projItem);
          self.setProgress(100, "WHOLE PROJECT READY · " + formatBytes(bRes.zipSize), false);
          self.setStatus("Packed " + d.aepName + " + " + bRes.assetCount + " assets (" + formatBytes(bRes.zipSize) + ").", "ok");
          self.emit();
          resolve(projItem);
        }).catch(function (err) {
          self.setProgress(0, "BUNDLE ERROR", false);
          self.setStatus("Bundle failed: " + err.message, "error");
          reject(err);
        });
      });
    });
  };

  AetherShare.prototype.queueSelectedLayerFiles = function () {
    var self = this;
    return new Promise(function (resolve, reject) {
      self.runJSX("Aether.getSelectedShareAssets()", function (raw) {
        var res = parseJSXResult(raw);
        if (!res.ok || !res.data || !res.data.items) {
          self.setStatus(res.msg || "Select a footage or audio layer first.", "warn");
          return reject(new Error(res.msg || "No selected assets"));
        }
        self.queueFiles(res.data.items).then(resolve, reject);
      });
    });
  };

  AetherShare.prototype.pickAndQueueFiles = function () {
    var self = this;
    return new Promise(function (resolve, reject) {
      self.runJSX("Aether.pickShareFiles()", function (raw) {
        var res = parseJSXResult(raw);
        if (!res.ok || !res.data || !res.data.items) return resolve([]);
        self.queueFiles(res.data.items).then(resolve, reject);
      });
    });
  };

  AetherShare.prototype.pickAndSendFileBack = function () {
    var self = this;
    return new Promise(function (resolve, reject) {
      self.runJSX("Aether.pickShareFiles()", function (raw) {
        var res = parseJSXResult(raw);
        if (!res.ok || !res.data || !res.data.items || !res.data.items.length) return resolve(null);
        var first = res.data.items[0];
        self.sendFileToConnectedSender(first.path, first.name).then(resolve, reject);
      });
    });
  };

  AetherShare.prototype.sendFileToConnectedSender = function (filePath, nameOverride) {
    var self = this;
    if (!self.connInfo || self.clientState !== "connected") {
      return Promise.reject(new Error("Connect with a Share Token first."));
    }
    if (!fs.existsSync(filePath)) return Promise.reject(new Error("File not found."));
    var stat = fs.statSync(filePath);
    var fname = sanitizeFilename(nameOverride || path.basename(filePath));
    var fullUrl = buildFullUrl(self.connInfo.baseUrl, "/share/upload?filename=" + encodeURIComponent(fname) + "&kind=file");
    var parsedHost = urlMod.parse(fullUrl).hostname || "";
    var cachedIp = self._dohCache[parsedHost] || "";

    var reqMeta = makeRequestOptions(fullUrl, "POST", {
      "x-aether-secret": self.connInfo.secret,
      "x-aether-grant": self.connInfo.grantToken,
      "Content-Length": stat.size
    }, cachedIp);

    return new Promise(function (resolve, reject) {
      var req = reqMeta.mod.request(reqMeta.opts, function (res) {
        var chunks = [];
        res.on("data", function (c) { chunks.push(c); });
        res.on("end", function () {
          var data = {};
          try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (e) {}
          if (res.statusCode === 200 && data.ok) {
            self.setProgress(100, "SENT " + fname.toUpperCase(), false);
            self.setStatus("Sent " + fname + " to " + self.connInfo.senderName + ".", "ok");
            resolve(data);
          } else {
            var msg = data.msg || ("Upload failed (" + res.statusCode + ")");
            self.setStatus(msg, "error");
            reject(new Error(msg));
          }
        });
      });

      req.on("error", reject);
      var sent = 0;
      var rs = fs.createReadStream(filePath);
      rs.on("data", function (chunk) {
        sent += chunk.length;
        var pct = stat.size ? (sent / stat.size) * 100 : 100;
        self.setProgress(pct, "Sending " + fname + " (" + Math.round(pct) + "%)", true);
      });
      rs.pipe(req);
    });
  };

  AetherShare.prototype.downloadRemoteItem = function (itemId) {
    var self = this;
    if (!self.connInfo || self.clientState !== "connected") {
      return Promise.reject(new Error("Not connected to a sender."));
    }
    var meta = self.remoteOutbox.find(function (x) { return x.id === itemId; });
    if (!meta) return Promise.reject(new Error("Item no longer available."));

    ensureDirSync(self.destDir);
    var targetPath = uniqueDestFile(self.destDir, meta.filename || meta.name);
    var partPath = targetPath + ".part";
    var fullUrl = buildFullUrl(self.connInfo.baseUrl, "/share/download?id=" + encodeURIComponent(itemId));
    var parsedHost = urlMod.parse(fullUrl).hostname || "";
    var cachedIp = self._dohCache[parsedHost] || "";

    self.setProgress(2, "Downloading " + meta.filename + "...", true);

    var reqMeta = makeRequestOptions(fullUrl, "GET", {
      "x-aether-secret": self.connInfo.secret,
      "x-aether-grant": self.connInfo.grantToken
    }, cachedIp);

    return new Promise(function (resolve, reject) {
      var req = reqMeta.mod.request(reqMeta.opts, function (res) {
        if (res.statusCode !== 200) {
          var errBuf = [];
          res.on("data", function (c) { errBuf.push(c); });
          res.on("end", function () {
            var msg = "Download failed (HTTP " + res.statusCode + ")";
            try { msg = JSON.parse(Buffer.concat(errBuf).toString("utf8")).msg || msg; } catch (e) {}
            self.setProgress(0, "DOWNLOAD ERROR", false);
            self.setStatus(msg, "error");
            reject(new Error(msg));
          });
          return;
        }

        var expectedSize = Number(res.headers["content-length"] || meta.size || 0);
        var expectedSha = String(res.headers["x-aether-sha256"] || meta.sha256 || "");
        var h = crypto.createHash("sha256");
        var ws = fs.createWriteStream(partPath);
        var got = 0;
        var startMs = Date.now();
        var lastUi = 0;

        res.on("data", function (chunk) {
          got += chunk.length;
          h.update(chunk);
          var now = Date.now();
          if (now - lastUi > 120) {
            lastUi = now;
            var pct = expectedSize > 0 ? Math.min(99, (got / expectedSize) * 100) : 50;
            var mbps = ((got / (1024 * 1024)) / Math.max(0.2, (now - startMs) / 1000)).toFixed(1);
            self.setProgress(pct, "Receiving " + meta.filename + " · " + mbps + " MB/s", true);
          }
        });

        res.pipe(ws);
        ws.on("finish", function () {
          var digest = h.digest("hex");
          if (expectedSha && digest.toLowerCase() !== expectedSha.toLowerCase()) {
            try { fs.unlinkSync(partPath); } catch (e) {}
            self.setProgress(0, "CHECKSUM MISMATCH", false);
            return reject(new Error("File integrity check (SHA-256) failed."));
          }
          fs.renameSync(partPath, targetPath);

          var rec = {
            id: "rx_" + crypto.randomBytes(4).toString("hex"),
            kind: meta.kind,
            name: meta.name,
            filename: path.basename(targetPath),
            localPath: targetPath,
            size: got,
            sha256: digest,
            fromPeer: self.connInfo ? self.connInfo.senderName : "Sender"
          };

          if (meta.kind === "project") {
            self._extractAndRelinkProject(targetPath, meta.aepName || meta.name, rec).then(resolve, reject);
          } else {
            self.receivedItems.unshift(rec);
            self.setProgress(100, "RECEIVED " + rec.filename.toUpperCase(), false);
            self.setStatus("Saved " + rec.filename + " (" + formatBytes(got) + ").", "ok");
            if (self.autoAE) self._autoImportFile(rec);
            self.emit();
            resolve(rec);
          }
        });
        ws.on("error", reject);
      });
      req.on("error", reject);
      req.end();
    });
  };

  AetherShare.prototype._extractAndRelinkProject = function (zipPath, displayName, rec) {
    var self = this;
    var baseDir = path.basename(zipPath, path.extname(zipPath)).replace(/_AetherShare$/i, "");
    var extractDir = path.join(path.dirname(zipPath), baseDir + "_Extracted");
    return self._runShareTool("extract", { zip: zipPath, dest: extractDir }, function (pct, lbl) {
      self.setProgress(pct, lbl, true);
    }).then(function (ex) {
      rec.extractDir = ex.destDir;
      rec.aepPath = ex.aepPath;
      rec.aepName = ex.aepName || displayName;
      rec.relinkItems = ex.relinkItems || [];
      self.receivedItems.unshift(rec);
      self.setProgress(100, "PROJECT READY · " + (ex.assetCount || 0) + " ASSETS", false);
      self.emit();
      if (self.autoAE && rec.aepPath) {
        return self.openAndRelinkReceived(rec.id).then(function () { return rec; });
      }
      self.setStatus("Extracted " + rec.aepName + " (" + ex.assetCount + " assets).", "ok");
      return rec;
    });
  };

  AetherShare.prototype.openAndRelinkReceived = function (recId) {
    var self = this;
    var rec = self.receivedItems.find(function (x) { return x.id === recId; });
    if (!rec || !rec.aepPath) return Promise.reject(new Error("Project .aep not found."));

    return new Promise(function (resolve) {
      var aepEsc = String(rec.aepPath).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      var itemsJson = JSON.stringify(rec.relinkItems || []);
      self.runJSX('Aether.relinkSharedProject("' + aepEsc + '", ' + itemsJson + ")", function (raw) {
        var res = parseJSXResult(raw);
        if (res.ok) {
          rec.relinked = true;
          self.setStatus(res.msg || "Opened & relinked project.", "ok");
        } else {
          self.setStatus(res.msg || "Relink warning.", "warn");
        }
        self.emit();
        resolve(res);
      });
    });
  };

  AetherShare.prototype._autoImportFile = function (rec) {
    var self = this;
    if (!rec || !rec.localPath) return;
    var ext = path.extname(rec.localPath).toLowerCase();
    if (!/\.(mp4|mov|mkv|avi|webm|wav|mp3|m4a|aac|flac|png|jpg|jpeg|psd|aep|tiff?|tga|exr)$/.test(ext)) return;
    var pEsc = String(rec.localPath).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    self.runJSX('Aether.importAsset("' + pEsc + '", true)', function (raw) {
      var res = parseJSXResult(raw);
      if (res.ok) self.setStatus("Imported " + rec.filename + " into AE.", "ok");
    });
  };

  AetherShare.prototype.dispose = function () {
    this.disconnectClient(true);
    this.stopSession(true);
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = AetherShare;
  }
  if (global) {
    global.AetherShare = AetherShare;
  }
})(typeof window !== "undefined" ? window : globalThis);
