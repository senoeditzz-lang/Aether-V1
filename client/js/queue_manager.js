/* ============================================================================
   AETHER QUEUE SYSTEM & QUEUE MANAGER UI
   Sequential GPU/AE job queue with circular progress trigger & frosted modal
   ============================================================================ */
(function (window, document) {
  "use strict";

  var ISSUE_URL = "https://github.com/senoeditzz-lang/Aether-V1/issues/new";
  var req = typeof require === "function" ? require : (window.cep_node && typeof window.cep_node.require === "function" ? window.cep_node.require : null);
  var fs = null, path = null, cp = null;
  try { if (req) { fs = req("fs"); path = req("path"); cp = req("child_process"); } } catch (eReq) {}

  var jobs = []; // { id, tool, label, status, pct, statusText, outputPath, logs:[], createdAt, startedAt, endedAt, cancel, expanded, _run }
  var nextId = 1;
  var activeJobId = 0;
  var isProcessing = false;
  var modalOpen = false;

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatElapsed(job) {
    if (!job || !job.startedAt) return "0s";
    var end = job.endedAt || Date.now();
    var sec = Math.max(0, Math.round((end - job.startedAt) / 1000));
    if (sec < 60) return sec + "s";
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + "m " + (s < 10 ? "0" : "") + s + "s";
  }

  function formatTimestamp() {
    var d = new Date();
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }

  function copyText(text) {
    var str = String(text || "");
    if (!str) return;
    if (cp && process && process.platform === "win32") {
      try {
        var cl = cp.spawn("clip.exe", [], { windowsHide: true });
        cl.stdin.end(str, "utf16le");
        return;
      } catch (eWin) {}
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(str);
        return;
      }
    } catch (eNav) {}
    try {
      var ta = document.createElement("textarea");
      ta.value = str;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    } catch (eTa) {}
  }

  function openExternalUrl(url) {
    try {
      if (typeof CSInterface !== "undefined") {
        var cs = new CSInterface();
        if (cs && typeof cs.openURLInDefaultBrowser === "function") {
          cs.openURLInDefaultBrowser(url);
          return;
        }
      }
    } catch (eCs) {}
    try { window.open(url, "_blank"); } catch (eW) {}
  }

  function openFolderForPath(targetPath) {
    if (!targetPath || !cp) return;
    try {
      var dir = targetPath;
      if (fs && path) {
        if (fs.existsSync(targetPath) && fs.statSync(targetPath).isFile()) {
          dir = path.dirname(targetPath);
        } else if (!fs.existsSync(targetPath)) {
          dir = path.dirname(targetPath);
        }
      }
      if (!dir) return;
      if (process && process.platform === "win32") {
        cp.spawn("explorer.exe", [dir], { detached: true, windowsHide: true }).unref();
      } else if (process && process.platform === "darwin") {
        cp.spawn("open", [dir], { detached: true }).unref();
      } else {
        cp.spawn("xdg-open", [dir], { detached: true }).unref();
      }
    } catch (eOp) {}
  }

  function getJob(id) {
    for (var i = 0; i < jobs.length; i++) {
      if (jobs[i].id === id) return jobs[i];
    }
    return null;
  }

  function syncTriggerButton() {
    var btn = document.getElementById("btn-queue-manager");
    if (!btn) return;
    var ring = document.getElementById("qm-ring-progress");
    var countEl = document.getElementById("qm-btn-count");

    var pendingCount = 0;
    var activeJob = null;
    for (var i = 0; i < jobs.length; i++) {
      var j = jobs[i];
      if (j.status === "running") {
        activeJob = j;
        pendingCount++;
      } else if (j.status === "queued") {
        pendingCount++;
      }
    }

    var isActive = pendingCount > 0;
    btn.classList.toggle("is-active", isActive);

    if (countEl) {
      countEl.textContent = isActive ? String(pendingCount) : "";
    }

    if (ring) {
      var r = 10.5;
      var circ = 2 * Math.PI * r;
      ring.style.strokeDasharray = circ.toFixed(2);
      var pct = activeJob ? Math.max(2, Math.min(100, Number(activeJob.pct) || 0)) : 0;
      var offset = isActive ? (circ * (1 - pct / 100)) : circ;
      ring.style.strokeDashoffset = offset.toFixed(2);
    }

    if (isActive && activeJob) {
      btn.title = "Queue Manager (" + pendingCount + " active · " + Math.round(activeJob.pct || 0) + "%)";
    } else if (jobs.length) {
      btn.title = "Queue Manager (" + jobs.length + " recent)";
    } else {
      btn.title = "Queue Manager";
    }
  }

  function renderModal() {
    if (!modalOpen) return;
    var listEl = document.getElementById("qm-job-list");
    var sumEl = document.getElementById("qm-summary-pill");
    if (!listEl) return;

    var runningN = 0, queuedN = 0, doneN = 0;
    for (var i = 0; i < jobs.length; i++) {
      if (jobs[i].status === "running") runningN++;
      else if (jobs[i].status === "queued") queuedN++;
      else if (jobs[i].status === "completed") doneN++;
    }

    if (sumEl) {
      if (runningN || queuedN) {
        sumEl.textContent = (runningN ? runningN + " running" : "") + (runningN && queuedN ? " · " : "") + (queuedN ? queuedN + " queued" : "");
      } else if (jobs.length) {
        sumEl.textContent = doneN + "/" + jobs.length + " done";
      } else {
        sumEl.textContent = "Idle";
      }
    }

    if (!jobs.length) {
      listEl.innerHTML =
        '<div class="qm-empty">' +
          '<div class="qm-empty-title">Queue is empty</div>' +
          '<div class="qm-empty-sub">Run any AI tool or Turbo Export and it will appear here automatically.</div>' +
        '</div>';
      return;
    }

    var html = "";
    for (var k = jobs.length - 1; k >= 0; k--) {
      var j = jobs[k];
      var pct = Math.max(0, Math.min(100, Math.round(j.pct || 0)));
      var isLive = j.status === "running" || j.status === "queued";
      var statusCls = "is-" + j.status;
      var statusLbl = j.status === "running" ? (pct + "%") : (j.status.charAt(0).toUpperCase() + j.status.slice(1));
      var logsCount = j.logs.length;
      var logsText = j.logs.slice(-120).join("\n");

      html +=
        '<div class="qm-job-card ' + statusCls + '" data-qmid="' + j.id + '">' +
          '<div class="qm-job-top">' +
            '<div class="qm-job-meta">' +
              '<span class="qm-tool-badge">' + escHtml(j.tool || "JOB") + '</span>' +
              '<span class="qm-job-title" title="' + escHtml(j.label) + '">' + escHtml(j.label || "Untitled Task") + '</span>' +
            '</div>' +
            '<div class="qm-job-right">' +
              '<span class="qm-elapsed">' + escHtml(formatElapsed(j)) + '</span>' +
              '<span class="qm-status-pill ' + statusCls + '">' + escHtml(statusLbl) + '</span>' +
            '</div>' +
          '</div>' +
          (j.statusText ? '<div class="qm-job-sub">' + escHtml(j.statusText) + '</div>' : '') +
          '<div class="qm-prog-track"><div class="qm-prog-fill ' + statusCls + '" style="width:' + (j.status === "completed" ? 100 : pct) + '%"></div></div>' +
          '<div class="qm-job-actions">' +
            '<button type="button" class="qm-log-toggle" data-qm-act="toggle-log" data-qmid="' + j.id + '">' +
              (j.expanded ? "▾" : "▸") + ' Logs (' + logsCount + ')' +
            '</button>' +
            '<div class="qm-act-btns">' +
              (isLive
                ? '<button type="button" class="qm-ico-btn is-danger" data-qm-act="stop" data-qmid="' + j.id + '" title="Stop / Cancel Job">' +
                    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>' +
                  '</button>'
                : '') +
              (j.outputPath
                ? '<button type="button" class="qm-ico-btn" data-qm-act="folder" data-qmid="' + j.id + '" title="Open Output Folder">' +
                    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>' +
                  '</button>'
                : '') +
              '<button type="button" class="qm-ico-btn" data-qm-act="copy" data-qmid="' + j.id + '" title="Copy Logs">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1.5 1.5 0 0 1-1.5-1.5V4A1.5 1.5 0 0 1 4 2.5h9.5A1.5 1.5 0 0 1 15 4v1"/></svg>' +
              '</button>' +
              '<button type="button" class="qm-ico-btn" data-qm-act="issue" data-qmid="' + j.id + '" title="Copy logs &amp; open issue tracker">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>' +
              '</button>' +
              (!isLive
                ? '<button type="button" class="qm-ico-btn" data-qm-act="remove" data-qmid="' + j.id + '" title="Remove from Queue">' +
                    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6.5h16M9 6.5V4.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 6.5l1 12.5a2 2 0 0 0 2 1.8h5a2 2 0 0 0 2-1.8l1-12.5"/></svg>' +
                  '</button>'
                : '') +
            '</div>' +
          '</div>' +
          (j.expanded
            ? '<pre class="qm-log-well">' + escHtml(logsText || "No log output yet.") + '</pre>'
            : '') +
        '</div>';
    }
    listEl.innerHTML = html;
  }

  var renderRaf = 0;
  function scheduleUiSync() {
    syncTriggerButton();
    if (!modalOpen || renderRaf) return;
    renderRaf = window.requestAnimationFrame(function () {
      renderRaf = 0;
      renderModal();
    });
  }

  function processNext() {
    if (isProcessing) return;
    var next = null;
    for (var i = 0; i < jobs.length; i++) {
      if (jobs[i].status === "queued") {
        next = jobs[i];
        break;
      }
    }
    if (!next) {
      activeJobId = 0;
      syncTriggerButton();
      return;
    }

    isProcessing = true;
    activeJobId = next.id;
    next.status = "running";
    next.startedAt = Date.now();
    addLog(next.id, "Started " + (next.tool || "Job") + ": " + (next.label || ""));
    scheduleUiSync();

    Promise.resolve()
      .then(function () {
        if (typeof next._run === "function") return next._run(next.id);
      })
      .then(function () {
        if (next.status === "running") {
          next.status = "completed";
          next.pct = 100;
          next.endedAt = Date.now();
          addLog(next.id, "Completed in " + formatElapsed(next) + ".");
        }
      })
      .catch(function (err) {
        if (next.status === "stopped") {
          next.endedAt = next.endedAt || Date.now();
          addLog(next.id, "Stopped by user.");
        } else {
          next.status = "failed";
          next.endedAt = Date.now();
          var msg = (err && err.message) ? err.message : String(err || "Failed");
          next.statusText = msg;
          addLog(next.id, "[ERROR] " + msg);
        }
      })
      .then(function () {
        isProcessing = false;
        activeJobId = 0;
        scheduleUiSync();
        processNext();
      });
  }

  function enqueue(opts) {
    opts = opts || {};
    var id = nextId++;
    var job = {
      id: id,
      tool: String(opts.tool || "AI").toUpperCase(),
      label: String(opts.label || "Task #" + id),
      status: "queued",
      pct: 0,
      statusText: "Queued...",
      outputPath: opts.outputPath || "",
      logs: [],
      createdAt: Date.now(),
      startedAt: 0,
      endedAt: 0,
      expanded: false,
      cancel: typeof opts.cancel === "function" ? opts.cancel : null,
      _run: typeof opts.run === "function" ? opts.run : null
    };
    jobs.push(job);
    if (jobs.length > 40) {
      for (var i = 0; i < jobs.length; i++) {
        if (jobs[i].status !== "running" && jobs[i].status !== "queued") {
          jobs.splice(i, 1);
          break;
        }
      }
    }
    addLog(id, "Queued " + job.tool + " (" + job.label + ")");
    scheduleUiSync();
    processNext();
    return id;
  }

  function addLog(id, line) {
    var j = getJob(id);
    if (!j || !line) return;
    j.logs.push("[" + formatTimestamp() + "] " + String(line).trim());
    if (j.logs.length > 300) j.logs = j.logs.slice(-240);
    if (modalOpen && j.expanded) scheduleUiSync();
  }

  function setProgress(id, pct, statusText) {
    var j = getJob(id);
    if (!j) return;
    if (typeof pct === "number" && isFinite(pct)) j.pct = Math.max(0, Math.min(100, pct));
    if (statusText !== undefined && statusText !== null) j.statusText = String(statusText);
    scheduleUiSync();
  }

  function setOutputPath(id, outPath) {
    var j = getJob(id);
    if (!j) return;
    j.outputPath = String(outPath || "");
    scheduleUiSync();
  }

  function setCancelHandler(id, fn) {
    var j = getJob(id);
    if (!j) return;
    j.cancel = typeof fn === "function" ? fn : null;
  }

  function markDone(id, ok, msg) {
    var j = getJob(id);
    if (!j || j.status === "stopped") return;
    j.status = ok ? "completed" : "failed";
    if (ok) j.pct = 100;
    if (msg) j.statusText = String(msg);
    j.endedAt = Date.now();
    addLog(id, ok ? ("Completed: " + (msg || "OK")) : ("[ERROR] " + (msg || "Failed")));
    scheduleUiSync();
  }

  function stopJob(id) {
    var j = getJob(id);
    if (!j) return;
    if (j.status === "queued") {
      j.status = "stopped";
      j.statusText = "Cancelled from queue";
      j.endedAt = Date.now();
      addLog(id, "Cancelled before start.");
      if (typeof j.cancel === "function") {
        try { j.cancel(); } catch (eCq) {}
      }
      scheduleUiSync();
      return;
    }
    if (j.status === "running") {
      j.status = "stopped";
      j.statusText = "Stopping...";
      j.endedAt = Date.now();
      addLog(id, "Stop requested by user.");
      if (typeof j.cancel === "function") {
        try { j.cancel(); } catch (eC) {}
      }
      scheduleUiSync();
    }
  }

  function removeJob(id) {
    for (var i = 0; i < jobs.length; i++) {
      if (jobs[i].id === id && jobs[i].status !== "running" && jobs[i].status !== "queued") {
        jobs.splice(i, 1);
        scheduleUiSync();
        return;
      }
    }
  }

  function clearCompleted() {
    jobs = jobs.filter(function (j) {
      return j.status === "running" || j.status === "queued";
    });
    scheduleUiSync();
  }

  function clearAll() {
    var activeRef = null;
    for (var i = 0; i < jobs.length; i++) {
      if (jobs[i].status === "running") activeRef = jobs[i];
      if (jobs[i].status === "running" || jobs[i].status === "queued") {
        stopJob(jobs[i].id);
      }
    }
    externalJobsByKey = {};
    jobs = activeRef ? [activeRef] : [];
    scheduleUiSync();
  }

  function markPaused(id, msg) {
    var j = getJob(id);
    if (!j) return;
    j.status = "paused";
    j.statusText = msg || "Paused";
    j.endedAt = Date.now();
    addLog(id, msg || "Paused by user.");
    scheduleUiSync();
  }

  function openModal() {
    var ov = document.getElementById("queue-manager-modal");
    if (!ov) return;
    modalOpen = true;
    ov.classList.add("open");
    ov.setAttribute("aria-hidden", "false");
    renderModal();
  }

  function closeModal() {
    var ov = document.getElementById("queue-manager-modal");
    if (!ov) return;
    modalOpen = false;
    ov.classList.remove("open");
    ov.setAttribute("aria-hidden", "true");
  }

  function init() {
    var trigger = document.getElementById("btn-queue-manager");
    var ov = document.getElementById("queue-manager-modal");
    var closeBtn = document.getElementById("btn-qm-close");
    var clearDoneBtn = document.getElementById("btn-qm-clear-done");
    var clearAllBtn = document.getElementById("btn-qm-clear-all");
    var listEl = document.getElementById("qm-job-list");

    if (trigger) trigger.addEventListener("click", openModal);
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    if (ov) {
      ov.addEventListener("click", function (e) {
        if (e.target === ov) closeModal();
      });
    }
    if (clearDoneBtn) clearDoneBtn.addEventListener("click", clearCompleted);
    if (clearAllBtn) clearAllBtn.addEventListener("click", clearAll);

    if (listEl) {
      listEl.addEventListener("click", function (e) {
        var btn = e.target && e.target.closest ? e.target.closest("[data-qm-act]") : null;
        if (!btn) return;
        var act = btn.getAttribute("data-qm-act");
        var id = parseInt(btn.getAttribute("data-qmid"), 10);
        var j = getJob(id);
        if (!j) return;

        if (act === "toggle-log") {
          j.expanded = !j.expanded;
          renderModal();
        } else if (act === "stop") {
          stopJob(id);
        } else if (act === "folder") {
          openFolderForPath(j.outputPath);
        } else if (act === "copy") {
          copyText(j.logs.join("\n"));
          btn.classList.add("is-copied");
          setTimeout(function () { btn.classList.remove("is-copied"); }, 900);
        } else if (act === "issue") {
          var report = "Aether Queue Issue Report\nTool: " + j.tool + "\nTask: " + j.label + "\nStatus: " + j.status + "\nOS: " + (process ? process.platform : "unknown") + "\n\n--- Logs ---\n" + j.logs.slice(-120).join("\n");
          copyText(report);
          openExternalUrl(ISSUE_URL);
        } else if (act === "remove") {
          removeJob(id);
        }
      });
    }

    syncTriggerButton();
  }

  var externalJobsByKey = {};

  function trackExternalStart(key, tool, label, cancelFn) {
    if (!key) return 0;
    if (externalJobsByKey[key]) return externalJobsByKey[key];
    var id = nextId++;
    var job = {
      id: id,
      tool: String(tool || key || "AI").toUpperCase(),
      label: String(label || (String(tool || key).toUpperCase() + " Task")),
      status: "running",
      pct: 5,
      statusText: "Processing...",
      outputPath: "",
      logs: [],
      createdAt: Date.now(),
      startedAt: Date.now(),
      endedAt: 0,
      expanded: false,
      cancel: typeof cancelFn === "function" ? cancelFn : null,
      _run: null
    };
    jobs.push(job);
    if (jobs.length > 40) {
      for (var pi = 0; pi < jobs.length; pi++) {
        if (jobs[pi].status !== "running" && jobs[pi].status !== "queued") {
          jobs.splice(pi, 1);
          break;
        }
      }
    }
    externalJobsByKey[key] = id;
    addLog(id, "Started " + job.tool + ": " + job.label);
    scheduleUiSync();
    return id;
  }

  function trackExternalProgress(key, pct, statusText, logLine) {
    var id = externalJobsByKey[key];
    if (!id) return;
    setProgress(id, pct, statusText);
    if (logLine) addLog(id, logLine);
  }

  function trackExternalDone(key, ok, msg, outPath) {
    var id = externalJobsByKey[key];
    if (!id) return;
    delete externalJobsByKey[key];
    if (outPath) setOutputPath(id, outPath);
    markDone(id, ok !== false, msg || (ok === false ? "Failed" : "Completed"));
  }

  window.AetherQueue = {
    enqueue: enqueue,
    addLog: addLog,
    setProgress: setProgress,
    setOutputPath: setOutputPath,
    setCancelHandler: setCancelHandler,
    markDone: markDone,
    markPaused: markPaused,
    stopJob: stopJob,
    removeJob: removeJob,
    clearCompleted: clearCompleted,
    clearAll: clearAll,
    open: openModal,
    close: closeModal,
    trackExternalStart: trackExternalStart,
    trackExternalProgress: trackExternalProgress,
    trackExternalDone: trackExternalDone
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window, document);
