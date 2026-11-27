(function (window) {
  "use strict";

  var COMMON_PRESETS = [
    { id: "ease_in",     name: "Ease In",     v: [0.42, 0.00, 1.00, 1.00] },
    { id: "ease_out",    name: "Ease Out",    v: [0.00, 0.00, 0.58, 1.00] },
    { id: "ease_io",     name: "Ease In Out", v: [0.33, 0.00, 0.67, 1.00] },
    { id: "linear",      name: "Linear",      v: [0.00, 0.00, 1.00, 1.00] },
    { id: "bounce",      name: "Bounce",      v: [0.28, 1.56, 0.52, 0.90] },
    { id: "elastic",     name: "Elastic",     v: [0.22, 1.68, 0.36, 0.92] },
    { id: "back_in",     name: "Back In",     v: [0.60, -0.35, 0.74, 0.05] },
    { id: "back_out",    name: "Back Out",    v: [0.34, 1.38, 0.64, 1.00] },
    { id: "smooth",      name: "Smooth",      v: [0.45, 0.00, 0.55, 1.00] },
    { id: "silk",        name: "Silk",        v: [0.22, 1.00, 0.36, 1.00] },
    { id: "expo_in",     name: "Expo In",     v: [0.95, 0.05, 0.79, 0.04] },
    { id: "expo_out",    name: "Expo Out",    v: [0.19, 1.00, 0.22, 1.00] },
    { id: "punch",       name: "Punch",       v: [0.76, 0.00, 0.24, 1.00] },
    { id: "overshoot",   name: "Overshoot",   v: [0.34, 1.45, 0.64, 1.00] }
  ];

  function getAccent() {
    try {
      var v = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
      return v || "#FF4D2A";
    } catch (e) {
      return "#FF4D2A";
    }
  }

  function cubicSample(u, p1, p2) {
    var inv = 1 - u;
    return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u;
  }

  function cubicDeriv(u, p1, p2) {
    var inv = 1 - u;
    return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2);
  }

  // Solve parameter u in [0,1] for normalized time t = B_x(u) -> return { x: t, y: B_y(u) }
  function evaluateCubicAtTime(t, curve) {
    t = Math.max(0, Math.min(1, t));
    if (t <= 0) return { x: 0, y: 0 };
    if (t >= 1) return { x: 1, y: 1 };
    var x1 = curve[0], y1 = curve[1], x2 = curve[2], y2 = curve[3];
    var u = t;
    for (var i = 0; i < 6; i++) {
      var err = cubicSample(u, x1, x2) - t;
      if (Math.abs(err) < 1e-5) break;
      var d = cubicDeriv(u, x1, x2);
      if (Math.abs(d) < 1e-5) break;
      u = Math.max(0, Math.min(1, u - err / d));
    }
    if (Math.abs(cubicSample(u, x1, x2) - t) > 1e-4) {
      var lo = 0, hi = 1;
      for (var j = 0; j < 14; j++) {
        var mid = (lo + hi) * 0.5;
        if (cubicSample(mid, x1, x2) < t) lo = mid;
        else hi = mid;
      }
      u = (lo + hi) * 0.5;
    }
    return { x: cubicSample(u, x1, x2), y: cubicSample(u, y1, y2) };
  }

  function snapVal(v, step) {
    var targets = [0, 0.25, 0.33, 0.5, 0.67, 0.75, 1];
    for (var i = 0; i < targets.length; i++) {
      if (Math.abs(v - targets[i]) <= step) return targets[i];
    }
    return v;
  }

  function BezierEditor(canvas, onChange, onCommit) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onChange = onChange || function () {};
    this.onCommit = onCommit || function () {};
    this.curve = [0.33, 0.0, 0.67, 1.0];
    this.zoom = 1.0;
    this.autoHandle = true;
    this.lockHandles = false;
    this.dragging = null;
    this.hovering = null;
    this._dragStartCurve = null;

    // Motion Preview dot animation state
    this.previewing = false;
    this.previewPos = null; // { x, y } in normalized curve space
    this._previewRaf = 0;
    this._previewStartTs = 0;
    this._previewDuration = 1200;
    this._onPreviewState = null;

    this._bindEvents();
    this.resize();
  }

  BezierEditor.SYSTEM_PRESETS = COMMON_PRESETS;
  BezierEditor.COMMON_PRESETS = COMMON_PRESETS;
  BezierEditor.evaluateCubicAtTime = evaluateCubicAtTime;

  BezierEditor.prototype.resize = function () {
    if (!this.canvas || !this.canvas.parentElement) return;
    var rect = this.canvas.parentElement.getBoundingClientRect();
    var dpr = Math.max(window.devicePixelRatio || 1, 2);
    this.width = Math.max(rect.width, 180);
    this.height = Math.max(rect.height, 150);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = "high";
    this.draw();
  };

  BezierEditor.prototype.getBox = function () {
    var padLeft = 34;
    var padRight = 18;
    var padTop = 18;
    var padBot = 26;
    var availW = Math.max(80, this.width - padLeft - padRight);
    var availH = Math.max(80, this.height - padTop - padBot);
    var size = Math.min(availW, availH) * this.zoom;
    return {
      x: padLeft + (availW - size) / 2,
      y: padTop + (availH - size) / 2,
      size: size
    };
  };

  BezierEditor.prototype.toScreen = function (nx, ny) {
    var b = this.getBox();
    return { x: b.x + nx * b.size, y: b.y + (1 - ny) * b.size };
  };

  BezierEditor.prototype.fromScreen = function (sx, sy) {
    var b = this.getBox();
    return {
      x: Math.max(0, Math.min(1, (sx - b.x) / b.size)),
      y: Math.max(-0.8, Math.min(1.8, 1 - (sy - b.y) / b.size))
    };
  };

  BezierEditor.prototype.setCurve = function (arr, silent) {
    this.curve = [
      Math.max(0, Math.min(1, Number(arr[0]) || 0)),
      Math.max(-0.8, Math.min(1.8, Number(arr[1]) || 0)),
      Math.max(0, Math.min(1, Number(arr[2]) || 0)),
      Math.max(-0.8, Math.min(1.8, Number(arr[3]) || 0))
    ];
    this.draw();
    if (!silent) this.onChange(this.curve.slice());
  };

  BezierEditor.prototype.setZoom = function (z) {
    this.zoom = Math.max(0.55, Math.min(1.25, z));
    this.draw();
  };

  BezierEditor.prototype.fitZoom = function () {
    var minY = Math.min(0, this.curve[1], this.curve[3]);
    var maxY = Math.max(1, this.curve[1], this.curve[3]);
    var span = Math.max(1, maxY - minY);
    this.zoom = span > 1.05 ? Math.max(0.56, 0.90 / span) : 1.0;
    this.draw();
  };

  BezierEditor.prototype.mirror = function () {
    var c = this.curve;
    var next = [1 - c[2], 1 - c[3], 1 - c[0], 1 - c[1]];
    this.setCurve(next);
    this.onCommit(next.slice());
  };

  BezierEditor.prototype.startPreview = function (onStateChange) {
    if (typeof onStateChange === "function") this._onPreviewState = onStateChange;
    this.stopPreview(true);
    this.previewing = true;
    this._previewStartTs = 0;
    this.previewPos = { x: 0, y: 0 };
    if (this._onPreviewState) this._onPreviewState(true);

    var self = this;
    function tick(ts) {
      if (!self.previewing) return;
      if (!self._previewStartTs) self._previewStartTs = ts;
      var elapsed = ts - self._previewStartTs;
      var total = self._previewDuration;
      var t = Math.min(1, elapsed / total);
      self.previewPos = evaluateCubicAtTime(t, self.curve);
      self.draw();
      if (t < 1) {
        self._previewRaf = window.requestAnimationFrame(tick);
      } else {
        setTimeout(function () {
          if (self.previewing) self.stopPreview(false);
        }, 180);
      }
    }
    this._previewRaf = window.requestAnimationFrame(tick);
  };

  BezierEditor.prototype.stopPreview = function (silent) {
    if (this._previewRaf) {
      window.cancelAnimationFrame(this._previewRaf);
      this._previewRaf = 0;
    }
    var was = this.previewing;
    this.previewing = false;
    this.previewPos = null;
    if (was) this.draw();
    if (!silent && this._onPreviewState) this._onPreviewState(false);
  };

  BezierEditor.prototype._pt = function (e) {
    var r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  BezierEditor.prototype._hit = function (pt) {
    var p1 = this.toScreen(this.curve[0], this.curve[1]);
    var p2 = this.toScreen(this.curve[2], this.curve[3]);
    var d1 = Math.hypot(pt.x - p1.x, pt.y - p1.y);
    var d2 = Math.hypot(pt.x - p2.x, pt.y - p2.y);
    if (d1 < 14 && d1 <= d2) return "p1";
    if (d2 < 14) return "p2";
    return null;
  };

  BezierEditor.prototype._bindEvents = function () {
    var self = this;
    this.canvas.addEventListener("pointerdown", function (e) {
      var hit = self._hit(self._pt(e));
      if (hit) {
        self.dragging = hit;
        self._dragStartCurve = self.curve.slice();
        if (self.canvas.setPointerCapture) self.canvas.setPointerCapture(e.pointerId);
        self.draw();
      }
    });

    window.addEventListener("pointermove", function (e) {
      var pt = self._pt(e);
      if (self.dragging) {
        var n = self.fromScreen(pt.x, pt.y);
        var nx = n.x;
        var ny = n.y;
        if (self.autoHandle) {
          nx = snapVal(nx, 0.025);
          ny = snapVal(ny, 0.025);
        }
        nx = Number(nx.toFixed(2));
        ny = Number(ny.toFixed(2));
        if (self.dragging === "p1") {
          self.curve[0] = nx;
          self.curve[1] = ny;
          if (self.lockHandles) {
            self.curve[2] = Number((1 - nx).toFixed(2));
            self.curve[3] = Number(Math.max(-0.8, Math.min(1.8, 1 - ny)).toFixed(2));
          }
        } else {
          self.curve[2] = nx;
          self.curve[3] = ny;
          if (self.lockHandles) {
            self.curve[0] = Number((1 - nx).toFixed(2));
            self.curve[1] = Number(Math.max(-0.8, Math.min(1.8, 1 - ny)).toFixed(2));
          }
        }
        self.draw();
        self.onChange(self.curve.slice());
      } else {
        var hit = self._hit(pt);
        if (hit !== self.hovering) {
          self.hovering = hit;
          self.canvas.style.cursor = hit ? "grab" : "crosshair";
          self.draw();
        }
      }
    });

    window.addEventListener("pointerup", function () {
      if (self.dragging) {
        self.dragging = null;
        self.draw();
        if (self._dragStartCurve) {
          var changed = self._dragStartCurve.some(function (v, idx) { return Math.abs(v - self.curve[idx]) > 0.001; });
          if (changed) self.onCommit(self.curve.slice());
          self._dragStartCurve = null;
        }
      }
    });
  };

  BezierEditor.prototype.draw = function () {
    var ctx = this.ctx;
    var b = this.getBox();
    var accent = getAccent();
    ctx.clearRect(0, 0, this.width, this.height);

    // 5x5 subtle dark studio grid matching modern curve viewport
    ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
    ctx.lineWidth = 1;
    for (var g = 1; g < 5; g++) {
      var gx = Math.round(b.x + (b.size * g) / 5) + 0.5;
      var gy = Math.round(b.y + (b.size * g) / 5) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, b.y);
      ctx.lineTo(gx, b.y + b.size);
      ctx.moveTo(b.x, gy);
      ctx.lineTo(b.x + b.size, gy);
      ctx.stroke();
    }

    // Center 0.5 crosshairs slightly stronger
    ctx.strokeStyle = "rgba(255, 255, 255, 0.075)";
    var cxMid = Math.round(b.x + b.size * 0.5) + 0.5;
    var cyMid = Math.round(b.y + b.size * 0.5) + 0.5;
    ctx.beginPath();
    ctx.moveTo(cxMid, b.y);
    ctx.lineTo(cxMid, b.y + b.size);
    ctx.moveTo(b.x, cyMid);
    ctx.lineTo(b.x + b.size, cyMid);
    ctx.stroke();

    // Outer frame
    ctx.strokeStyle = "rgba(255, 255, 255, 0.11)";
    ctx.strokeRect(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5, Math.round(b.size), Math.round(b.size));

    // Axis 0.0, 0.5, 1.0 labels
    ctx.fillStyle = "rgba(255, 255, 255, 0.48)";
    ctx.font = '600 9.5px "Cascadia Mono", Consolas, monospace';
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    ctx.fillText("1.0", b.x - 6, b.y + 1);
    ctx.fillText("0.5", b.x - 6, b.y + b.size * 0.5);
    ctx.fillText("0.0", b.x - 6, b.y + b.size);

    ctx.textBaseline = "top";
    ctx.textAlign = "center";
    ctx.fillText("0.0", b.x + 2, b.y + b.size + 6);
    ctx.fillText("0.5", b.x + b.size * 0.5, b.y + b.size + 6);
    ctx.fillText("1.0", b.x + b.size - 2, b.y + b.size + 6);

    // Linear diagonal guide
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.11)";
    ctx.beginPath();
    ctx.moveTo(b.x, b.y + b.size);
    ctx.lineTo(b.x + b.size, b.y);
    ctx.stroke();
    ctx.setLineDash([]);

    var p0 = this.toScreen(0, 0);
    var p1 = this.toScreen(this.curve[0], this.curve[1]);
    var p2 = this.toScreen(this.curve[2], this.curve[3]);
    var p3 = this.toScreen(1, 1);

    // Tangent lines
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.moveTo(p3.x, p3.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();

    // Accent Bezier curve with subtle glow
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.shadowColor = accent;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
    ctx.stroke();
    ctx.restore();

    // Handle dots (handle-sized grey/silver circular dots on tangent arms)
    this._drawHandle(p1, "#A8A8B3", "#1A1A1F", this.dragging === "p1" || this.hovering === "p1");
    this._drawHandle(p2, "#A8A8B3", "#1A1A1F", this.dragging === "p2" || this.hovering === "p2");

    // Start & end anchor points (accent circular dot + glowing ringed end dot)
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, 4.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(p3.x, p3.y, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "#F5F3EE";
    ctx.stroke();

    // Motion preview dot sliding directly along the curve during Preview playback
    if (this.previewPos) {
      var pp = this.toScreen(this.previewPos.x, this.previewPos.y);
      ctx.save();
      ctx.setLineDash([2, 2]);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pp.x, b.y);
      ctx.lineTo(pp.x, b.y + b.size);
      ctx.stroke();
      ctx.setLineDash([]);

      // Distinct bright contrast handle-sized circular dot with soft halo
      ctx.shadowColor = "#FFFFFF";
      ctx.shadowBlur = 12;
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(pp.x, pp.y, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = accent;
      ctx.stroke();
      ctx.restore();
    }
  };

  BezierEditor.prototype._drawHandle = function (pt, fill, stroke, active) {
    var ctx = this.ctx;
    ctx.fillStyle = active ? "#F5F3EE" : fill;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, active ? 6 : 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  };

  BezierEditor.renderMiniSVG = function (v) {
    var x1 = (v[0] * 34 + 4).toFixed(1);
    var y1 = ((1 - v[1]) * 20 + 4).toFixed(1);
    var x2 = (v[2] * 34 + 4).toFixed(1);
    var y2 = ((1 - v[3]) * 20 + 4).toFixed(1);
    return (
      '<svg viewBox="0 0 42 28" shape-rendering="geometricPrecision">' +
      '<line x1="4" y1="24" x2="38" y2="4" stroke="rgba(255,255,255,0.12)" stroke-width="1" stroke-dasharray="2 2"/>' +
      '<path d="M 4 24 C ' + x1 + " " + y1 + ", " + x2 + " " + y2 + ', 38 4" ' +
      'fill="none" stroke="var(--ivory)" stroke-width="2" stroke-linecap="round"/>' +
      "</svg>"
    );
  };

  window.BezierEditor = BezierEditor;
})(window);
