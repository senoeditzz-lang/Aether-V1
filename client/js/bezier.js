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

  function snapToGridNear(v, step, tol) {
    var rawS = Number(step);
    var s = Math.max(0.05, Math.min(0.50, (isFinite(rawS) && rawS > 0) ? rawS : 0.25));
    var nearest = Math.round((v - 0.5) / s) * s + 0.5;
    if (Math.abs(0 - v) < Math.abs(nearest - v)) nearest = 0;
    if (Math.abs(1 - v) < Math.abs(nearest - v)) nearest = 1;
    if (Math.abs(v - nearest) <= tol) {
      return Number(nearest.toFixed(4));
    }
    return v;
  }

  function BezierEditor(canvas, onChange, onCommit) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onChange = onChange || function () {};
    this.onCommit = onCommit || function () {};
    this.curve = [0.33, 0.0, 0.67, 1.0];
    this.renderCurve = this.curve.slice();
    this._morphRaf = 0;
    this.zoom = 1.0;
    this.gridStep = 0.25;
    this.autoHandle = false;
    this.lockHandles = false;
    this.dragging = null;
    this.hovering = null;
    this._dragStartCurve = null;
    this._dragRect = null;

    // Cached static scene + accent (avoid per-frame computed-style and redraw work)
    this._accent = getAccent();
    this._staticCanvas = null;
    this._staticCtx = null;
    this._staticKey = "";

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
    var w = Math.max(rect.width, 180);
    var h = Math.max(rect.height, 150);
    var pw = Math.round(w * dpr);
    var ph = Math.round(h * dpr);
    if (this.width === w && this.height === h && this.canvas.width === pw && this.canvas.height === ph) return;
    this.width = w;
    this.height = h;
    this.canvas.width = pw;
    this.canvas.height = ph;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = "high";
    this._staticKey = "";
    this.draw();
  };

  BezierEditor.prototype.invalidateAccent = function () {
    this._accent = getAccent();
    this._staticKey = "";
  };

  BezierEditor.prototype.getBox = function () {
    var pad = 16;
    var availW = Math.max(80, this.width - pad * 2);
    var availH = Math.max(80, this.height - pad * 2);
    var dc = this.dragging ? this.curve : (this.renderCurve || this.curve);
    var minY = Math.min(0, dc[1], dc[3]);
    var maxY = Math.max(1, dc[1], dc[3]);
    var spanY = Math.max(1, maxY - minY);
    var size = Math.min(availW, availH / spanY) * this.zoom;
    var midY = (minY + maxY) * 0.5;
    return {
      x: pad + (availW - size) * 0.5,
      y: pad + availH * 0.5 - (1 - midY) * size,
      size: size
    };
  };

  BezierEditor.prototype._toScreenInBox = function (nx, ny, b) {
    return { x: b.x + nx * b.size, y: b.y + (1 - ny) * b.size };
  };

  BezierEditor.prototype.toScreen = function (nx, ny) {
    return this._toScreenInBox(nx, ny, this.getBox());
  };

  BezierEditor.prototype.fromScreen = function (sx, sy) {
    var b = (this.dragging && this._dragBox) ? this._dragBox : this.getBox();
    var effY = sy;
    if (this.dragging) {
      if (sy < 0) {
        var overTop = -sy;
        effY = -(overTop * (1 + overTop / 45));
      } else if (sy > this.height) {
        var overBot = sy - this.height;
        effY = this.height + overBot * (1 + overBot / 45);
      }
    }
    return {
      x: Math.max(0, Math.min(1, (sx - b.x) / b.size)),
      y: Math.max(-5.0, Math.min(5.0, 1 - (effY - b.y) / b.size))
    };
  };

  BezierEditor.prototype._stopMorph = function (syncRender) {
    if (this._morphRaf) {
      window.cancelAnimationFrame(this._morphRaf);
      this._morphRaf = 0;
    }
    if (syncRender) {
      this.renderCurve = this.curve.slice();
    }
  };

  BezierEditor.prototype.setCurve = function (arr, silent, animate) {
    var next = [
      Math.max(0, Math.min(1, Number(arr[0]) || 0)),
      Math.max(-5.0, Math.min(5.0, Number(arr[1]) || 0)),
      Math.max(0, Math.min(1, Number(arr[2]) || 0)),
      Math.max(-5.0, Math.min(5.0, Number(arr[3]) || 0))
    ];
    var from = (this.renderCurve || this.curve).slice();
    this.curve = next.slice();
    if (!silent) this.onChange(this.curve.slice());

    var moved = from.some(function (v, idx) { return Math.abs(v - next[idx]) > 1e-4; });
    if (!animate || !moved) {
      this._stopMorph(true);
      this.draw();
      return;
    }

    this._stopMorph(false);
    var startTs = 0;
    var dur = 240;
    var self = this;
    function step(ts) {
      if (!self._morphRaf) return;
      if (!startTs) startTs = ts;
      var t = Math.min(1, (ts - startTs) / dur);
      var k = 1 - Math.pow(1 - t, 3.2);
      self.renderCurve = [
        from[0] + (next[0] - from[0]) * k,
        from[1] + (next[1] - from[1]) * k,
        from[2] + (next[2] - from[2]) * k,
        from[3] + (next[3] - from[3]) * k
      ];
      self.draw();
      if (t < 1) {
        self._morphRaf = window.requestAnimationFrame(step);
      } else {
        self._morphRaf = 0;
        self.renderCurve = self.curve.slice();
        self.draw();
      }
    }
    this._morphRaf = window.requestAnimationFrame(step);
  };

  BezierEditor.prototype.setZoom = function (z) {
    this.zoom = Math.max(0.55, Math.min(1.25, z));
    this.draw();
  };

  BezierEditor.prototype.setGridStep = function (step) {
    var raw = Number(step);
    var s = Math.max(0.05, Math.min(0.50, isFinite(raw) ? raw : 0.25));
    this.gridStep = Number((Math.round(s / 0.05) * 0.05).toFixed(2));
    this.draw();
    return this.gridStep;
  };

  BezierEditor.prototype.fitZoom = function () {
    this.zoom = 1.0;
    this.draw();
  };

  BezierEditor.prototype.mirror = function () {
    var c = this.curve;
    var next = [1 - c[2], 1 - c[3], 1 - c[0], 1 - c[1]];
    this.setCurve(next, false, true);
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
        if (self._previewEndTimer) clearTimeout(self._previewEndTimer);
        self._previewEndTimer = setTimeout(function () {
          self._previewEndTimer = 0;
          if (self.previewing) self.stopPreview(false);
        }, 180);
      }
    }
    this._previewRaf = window.requestAnimationFrame(tick);
  };

  BezierEditor.prototype.stopPreview = function (silent) {
    if (this._previewEndTimer) {
      clearTimeout(this._previewEndTimer);
      this._previewEndTimer = 0;
    }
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

  BezierEditor.prototype._pt = function (e, rect) {
    var r = rect || this.canvas.getBoundingClientRect();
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
      self._stopMorph(true);
      self._dragRect = self.canvas.getBoundingClientRect();
      var hit = self._hit(self._pt(e, self._dragRect));
      if (hit) {
        self.dragging = hit;
        self._dragBox = self.getBox();
        self._dragStartCurve = self.curve.slice();
        if (self.canvas.setPointerCapture) self.canvas.setPointerCapture(e.pointerId);
        self.draw();
      }
    });

    window.addEventListener("pointermove", function (e) {
      if (self.dragging) {
        var pt = self._pt(e, self._dragRect);
        var n = self.fromScreen(pt.x, pt.y);
        var nx = n.x;
        var ny = n.y;
        if (self.autoHandle) {
          var bNow = self.getBox();
          var tol = Math.min(self.gridStep * 0.28, 8 / Math.max(40, bNow.size));
          nx = Math.max(0, Math.min(1, snapToGridNear(nx, self.gridStep, tol)));
          ny = Math.max(-5.0, Math.min(5.0, snapToGridNear(ny, self.gridStep, tol)));
        }
        nx = Number(nx.toFixed(4));
        ny = Number(ny.toFixed(4));
        if (self.dragging === "p1") {
          self.curve[0] = nx;
          self.curve[1] = ny;
          if (self.lockHandles) {
            self.curve[2] = Number((1 - nx).toFixed(4));
            self.curve[3] = Number(Math.max(-5.0, Math.min(5.0, 1 - ny)).toFixed(4));
          }
        } else {
          self.curve[2] = nx;
          self.curve[3] = ny;
          if (self.lockHandles) {
            self.curve[0] = Number((1 - nx).toFixed(4));
            self.curve[1] = Number(Math.max(-5.0, Math.min(5.0, 1 - ny)).toFixed(4));
          }
        }
        self.renderCurve = self.curve.slice();
        self.draw();
        self.onChange(self.curve.slice());
      } else if (e.target === self.canvas) {
        var pt = self._pt(e);
        var hit = self._hit(pt);
        if (hit !== self.hovering) {
          self.hovering = hit;
          self.canvas.style.cursor = hit ? "grab" : "crosshair";
          self.draw();
        }
      } else if (self.hovering) {
        self.hovering = null;
        self.canvas.style.cursor = "crosshair";
        self.draw();
      }
    });

    window.addEventListener("pointerup", function () {
      if (self.dragging) {
        self.dragging = null;
        self._dragBox = null;
        self._dragRect = null;
        self.renderCurve = self.curve.slice();
        self.draw();
        if (self._dragStartCurve) {
          var changed = self._dragStartCurve.some(function (v, idx) { return Math.abs(v - self.curve[idx]) > 0.001; });
          if (changed) self.onCommit(self.curve.slice());
          self._dragStartCurve = null;
        }
      }
    });
  };

  BezierEditor.prototype._staticCacheKey = function (b, dc) {
    return this.width + "|" + this.height + "|" + this.gridStep + "|" + this.zoom +
      "|" + this._accent + "|" + (this.dragging || "") + "|" + (this.hovering || "") +
      "|" + dc[0] + "|" + dc[1] + "|" + dc[2] + "|" + dc[3] +
      "|" + b.x + "|" + b.y + "|" + b.size;
  };

  BezierEditor.prototype._renderStatic = function (ctx, b, dc) {
    var accent = this._accent;
    ctx.clearRect(0, 0, this.width, this.height);

    // Seamless full-viewport coordinate grid anchored at center (0.5, 0.5)
    var rawStep = Number(this.gridStep);
    var step = Math.max(0.05, Math.min(0.50, (isFinite(rawStep) && rawStep > 0) ? rawStep : 0.25));
    var minUx = (0 - b.x) / b.size;
    var maxUx = (this.width - b.x) / b.size;
    var minUy = 1 - (this.height - b.y) / b.size;
    var maxUy = 1 - (0 - b.y) / b.size;

    var kMinX = Math.floor((minUx - 0.5) / step);
    var kMaxX = Math.ceil((maxUx - 0.5) / step);
    var kMinY = Math.floor((minUy - 0.5) / step);
    var kMaxY = Math.ceil((maxUy - 0.5) / step);

    // Subtle tint marking the core [0..1] easing region
    ctx.fillStyle = "rgba(255, 255, 255, 0.018)";
    ctx.fillRect(b.x, b.y, b.size, b.size);

    ctx.lineWidth = 1;
    for (var kx = kMinX; kx <= kMaxX; kx++) {
      var ux = 0.5 + kx * step;
      var gx = Math.round(b.x + ux * b.size) + 0.5;
      var isUnitX = Math.abs(ux) < 1e-4 || Math.abs(ux - 1) < 1e-4;
      var isCenterX = kx === 0;
      ctx.strokeStyle = isUnitX
        ? "rgba(255, 255, 255, 0.12)"
        : (isCenterX ? "rgba(255, 255, 255, 0.085)" : "rgba(255, 255, 255, 0.055)");
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, this.height);
      ctx.stroke();
    }

    for (var ky = kMinY; ky <= kMaxY; ky++) {
      var uy = 0.5 + ky * step;
      var gy = Math.round(b.y + (1 - uy) * b.size) + 0.5;
      var isUnitY = Math.abs(uy) < 1e-4 || Math.abs(uy - 1) < 1e-4;
      var isCenterY = ky === 0;
      ctx.strokeStyle = isUnitY
        ? "rgba(255, 255, 255, 0.12)"
        : (isCenterY ? "rgba(255, 255, 255, 0.085)" : "rgba(255, 255, 255, 0.055)");
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(this.width, gy);
      ctx.stroke();
    }

    var p0 = this._toScreenInBox(0, 0, b);
    var p1 = this._toScreenInBox(dc[0], dc[1], b);
    var p2 = this._toScreenInBox(dc[2], dc[3], b);
    var p3 = this._toScreenInBox(1, 1, b);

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
    this._drawHandle(ctx, p1, "#A8A8B3", "#1A1A1F", this.dragging === "p1" || this.hovering === "p1");
    this._drawHandle(ctx, p2, "#A8A8B3", "#1A1A1F", this.dragging === "p2" || this.hovering === "p2");

    // Start & end anchor points (matching accent circular dots)
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, 4.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(p3.x, p3.y, 4.2, 0, Math.PI * 2);
    ctx.fill();
  };

  BezierEditor.prototype.draw = function () {
    var b = this.getBox();
    var dc = this.dragging ? this.curve : (this.renderCurve || this.curve);
    var key = this._staticCacheKey(b, dc);

    if (!this._staticCanvas) {
      this._staticCanvas = document.createElement("canvas");
      this._staticCtx = this._staticCanvas.getContext("2d");
    }
    var dpr = this.canvas.width / Math.max(1, this.width);
    var pw = Math.round(this.width * dpr);
    var ph = Math.round(this.height * dpr);

    // Rebuild the static scene only when geometry, curve, accent or hover state changes.
    // During Preview only the dot is redrawn on top of this cached layer.
    if (key !== this._staticKey || this._staticCanvas.width !== pw || this._staticCanvas.height !== ph) {
      this._staticCanvas.width = pw;
      this._staticCanvas.height = ph;
      var sctx = this._staticCtx;
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = "high";
      this._renderStatic(sctx, b, dc);
      this._staticKey = key;
    }

    var ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.drawImage(this._staticCanvas, 0, 0, this.width, this.height);

    // Motion preview dot sliding directly along the curve during Preview playback
    if (this.previewPos) {
      var pp = this._toScreenInBox(this.previewPos.x, this.previewPos.y, b);
      ctx.save();
      ctx.setLineDash([2, 2]);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pp.x, Math.min(b.y, pp.y));
      ctx.lineTo(pp.x, Math.max(b.y + b.size, pp.y));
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
      ctx.strokeStyle = this._accent;
      ctx.stroke();
      ctx.restore();
    }
  };

  BezierEditor.prototype._drawHandle = function (ctx, pt, fill, stroke, active) {
    ctx.fillStyle = active ? "#F5F3EE" : fill;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, active ? 6 : 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  };

  BezierEditor.renderMiniSVG = function (v) {
    var minY = Math.min(0, v[1], v[3]);
    var maxY = Math.max(1, v[1], v[3]);
    var spanY = Math.max(1, maxY - minY);
    var pad = 5;
    var box = 18;
    var size = box / spanY;
    var x0 = pad + (box - size) * 0.5;
    var midY = (minY + maxY) * 0.5;
    var y1Base = pad + box * 0.5 - (1 - midY) * size;
    function sx(nx) { return (x0 + nx * size).toFixed(1); }
    function sy(ny) { return (y1Base + (1 - ny) * size).toFixed(1); }

    var axX = sx(0), axY0 = sy(0), axX1 = sx(1), axY1 = sy(1);
    var hx1 = sx(v[0]), hy1 = sy(v[1]), hx2 = sx(v[2]), hy2 = sy(v[3]);
    return (
      '<svg viewBox="0 0 28 28" shape-rendering="geometricPrecision">' +
      '<path class="ce-mini-axis" d="M ' + axX + " " + axY1 + " L " + axX + " " + axY0 + " L " + axX1 + " " + axY0 + '" ' +
      'fill="none" stroke-width="1.25" stroke-linecap="square" stroke-linejoin="miter"/>' +
      '<path class="ce-mini-arm" d="M ' + axX + " " + axY0 + " L " + hx1 + " " + hy1 + " M " + axX1 + " " + axY1 + " L " + hx2 + " " + hy2 + '" ' +
      'fill="none" stroke-width="0.9" stroke-linecap="round"/>' +
      '<path class="ce-mini-curve" d="M ' + axX + " " + axY0 + " C " +
      hx1 + " " + hy1 + ", " + hx2 + " " + hy2 + ", " + axX1 + " " + axY1 + '" ' +
      'fill="none" stroke-width="2" stroke-linecap="round"/>' +
      '<circle class="ce-mini-dot" cx="' + hx1 + '" cy="' + hy1 + '" r="1.45"/>' +
      '<circle class="ce-mini-dot" cx="' + hx2 + '" cy="' + hy2 + '" r="1.45"/>' +
      "</svg>"
    );
  };

  window.BezierEditor = BezierEditor;
})(window);
