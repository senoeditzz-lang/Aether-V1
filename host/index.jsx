/**
 * Aether v2.0 — Adobe After Effects ExtendScript Backend (Pure ES3 / AE 2020+)
 */
var Aether = (function () {
  var copiedEffects = [];

  // Smart AE Effect Abbreviation Map (for concise Shift+Rename)
  var FX_ABBR = {
    "Gaussian Blur": "GBlur",
    "Fast Box Blur": "BoxBlur",
    "Camera Lens Blur": "LensBlur",
    "Directional Blur": "DirBlur",
    "Radial Blur": "RadBlur",
    "CC Radial Fast Blur": "RFBlur",
    "CC Force Motion Blur": "FMB",
    "Force Motion Blur": "FMB",
    "Pixel Motion Blur": "PMB",
    "RSMB": "RSMB",
    "RSMB Pro": "RSMB",
    "Deep Glow": "DGlow",
    "Glow": "Glow",
    "S_Glow": "SGlow",
    "S_Shake": "Shake",
    "S_Flicker": "Flicker",
    "S_BlurMoCurves": "BMC",
    "S_Halftone": "Halftone",
    "S_Dissolve": "Dissolve",
    "Lumetri Color": "Lumetri",
    "Curves": "Crv",
    "Levels": "Lvl",
    "Hue/Saturation": "HSL",
    "Brightness & Contrast": "B&C",
    "Tint": "Tint",
    "Fill": "Fill",
    "Drop Shadow": "DShad",
    "Transform": "Xform",
    "Motion Tile": "MTile",
    "Optics Compensation": "Optics",
    "Turbulent Displace": "TurbD",
    "Displacement Map": "DispMap",
    "Exposure": "Expo",
    "Twixtor": "Twix",
    "Twixtor Pro": "TwixP",
    "Optical Flares": "OF",
    "Sharpen": "Sharp",
    "Unsharp Mask": "Unsharp",
    "Noise": "Noise",
    "Fractal Noise": "FNoise",
    "Vignette": "Vig",
    "Magic Bullet Looks": "MBL",
    "BCC Lens Blur": "BCCBlur",
    "Invert": "Inv",
    "Posterize Time": "PostT"
  };

  // ---------- Safe ES3 JSON Serializer ----------
  function escStr(s) {
    return String(s)
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n")
      .replace(/\t/g, "\\t")
      .replace(/\b/g, "\\b")
      .replace(/\f/g, "\\f");
  }

  function findLayerByIdOrIndex(comp, layerId, fallbackIdx) {
    if (layerId && layerId > 0) {
      for (var fi = 1; fi <= comp.numLayers; fi++) {
        try {
          if (comp.layer(fi).id === layerId) return comp.layer(fi);
        } catch (eFi) {}
      }
    }
    if (fallbackIdx > 0 && fallbackIdx <= comp.numLayers) {
      try { return comp.layer(fallbackIdx); } catch (eFb) {}
    }
    return null;
  }

  function toJSON(val) {
    if (val === null || val === undefined) return "null";
    var t = typeof val;
    if (t === "number") return isFinite(val) ? String(val) : "0";
    if (t === "boolean") return val ? "true" : "false";
    if (t === "string") return '"' + escStr(val) + '"';
    if (val instanceof Array) {
      var a = [];
      for (var i = 0; i < val.length; i++) a.push(toJSON(val[i]));
      return "[" + a.join(",") + "]";
    }
    var pairs = [];
    for (var k in val) {
      if (val.hasOwnProperty(k)) {
        pairs.push('"' + escStr(k) + '":' + toJSON(val[k]));
      }
    }
    return "{" + pairs.join(",") + "}";
  }

  function ok(msg, data) {
    return toJSON({ ok: true, msg: msg, data: data === undefined ? null : data });
  }

  function fail(msg) {
    return toJSON({ ok: false, msg: msg, data: null });
  }

  function getActiveComp() {
    var item = app.project ? app.project.activeItem : null;
    if (!item || !(item instanceof CompItem)) return null;
    return item;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function getSpanOfLayers(layers, comp, allowExtend, allowBeforeZero) {
    if (!layers || !layers.length) {
      return { minIn: 0, maxOut: comp.duration, duration: comp.duration };
    }
    var minIn = Math.min(layers[0].inPoint, layers[0].outPoint);
    var maxOut = Math.max(layers[0].inPoint, layers[0].outPoint);
    for (var i = 1; i < layers.length; i++) {
      var lIn = Math.min(layers[i].inPoint, layers[i].outPoint);
      var lOut = Math.max(layers[i].inPoint, layers[i].outPoint);
      if (lIn < minIn) minIn = lIn;
      if (lOut > maxOut) maxOut = lOut;
    }
    if (allowBeforeZero) {
      if (maxOut <= minIn) {
        return { minIn: 0, maxOut: comp.duration, duration: comp.duration };
      }
      return { minIn: minIn, maxOut: maxOut, duration: maxOut - minIn };
    }
    var maxCap = allowExtend ? 10800 : comp.duration;
    minIn = clamp(minIn, 0, maxCap);
    maxOut = clamp(maxOut, 0, maxCap);
    if (maxOut <= minIn) {
      minIn = 0;
      maxOut = comp.duration;
    }
    return { minIn: minIn, maxOut: maxOut, duration: maxOut - minIn };
  }

  function getTopSelectedLayer(layers) {
    var top = layers[0];
    for (var i = 1; i < layers.length; i++) {
      if (layers[i].index < top.index) top = layers[i];
    }
    return top;
  }

  // =========================================================================
  // 1. LAYERS TAB
  // =========================================================================

  function setAnchorPoint(ax, ay) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select at least one layer.");

    app.beginUndoGroup("Aether: Set Anchor Point");
    try {
      var moved = 0;
      var t = comp.time;

      for (var i = 0; i < sel.length; i++) {
        var layer = sel[i];
        if (layer instanceof CameraLayer || layer instanceof LightLayer) continue;

        var rect;
        try {
          rect = layer.sourceRectAtTime(t, false);
        } catch (e) {
          continue;
        }
        if (!rect || (rect.width === 0 && rect.height === 0 && !layer.nullLayer)) continue;

        var tf = layer.property("ADBE Transform Group");
        var apProp = tf.property("ADBE Anchor Point");
        var posProp = tf.property("ADBE Position");
        var scaleProp = tf.property("ADBE Scale");

        var oldAP = apProp.valueAtTime(t, false);
        var newAPX = rect.left + rect.width * ax;
        var newAPY = rect.top + rect.height * ay;
        var newAP = oldAP.length === 3 ? [newAPX, newAPY, oldAP[2]] : [newAPX, newAPY];

        var dx = newAPX - oldAP[0];
        var dy = newAPY - oldAP[1];

        var sc = scaleProp.valueAtTime(t, false);
        var sx = sc[0] / 100.0;
        var sy = sc[1] / 100.0;

        var rotDeg = tf.property("ADBE Rotate Z").valueAtTime(t, false);
        var rad = rotDeg * Math.PI / 180.0;
        var cosR = Math.cos(rad);
        var sinR = Math.sin(rad);

        var scaledX = dx * sx;
        var scaledY = dy * sy;
        var posDeltaX = scaledX * cosR - scaledY * sinR;
        var posDeltaY = scaledX * sinR + scaledY * cosR;

        if (apProp.numKeys > 0) {
          apProp.setValueAtTime(t, newAP);
        } else {
          apProp.setValue(newAP);
        }

        if (posProp.dimensionsSeparated) {
          shift1DProp(tf.property("ADBE Position_0"), posDeltaX);
          shift1DProp(tf.property("ADBE Position_1"), posDeltaY);
        } else if (posProp.numKeys > 0) {
          for (var k = 1; k <= posProp.numKeys; k++) {
            var kv = posProp.keyValue(k);
            var nv = kv.length === 3
              ? [kv[0] + posDeltaX, kv[1] + posDeltaY, kv[2]]
              : [kv[0] + posDeltaX, kv[1] + posDeltaY];
            posProp.setValueAtKey(k, nv);
          }
        } else {
          var pv = posProp.value;
          posProp.setValue(pv.length === 3
            ? [pv[0] + posDeltaX, pv[1] + posDeltaY, pv[2]]
            : [pv[0] + posDeltaX, pv[1] + posDeltaY]);
        }
        moved++;
      }

      if (moved === 0) return fail("No compatible layers selected.");
      return ok("Anchor updated on " + moved + " layer(s).");
    } catch (err) {
      return fail("Anchor error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function shift1DProp(prop, delta) {
    if (prop.numKeys > 0) {
      for (var k = 1; k <= prop.numKeys; k++) {
        prop.setValueAtKey(k, prop.keyValue(k) + delta);
      }
    } else {
      prop.setValue(prop.value + delta);
    }
  }

  function layerParentDepth(layer) {
    var d = 0;
    var cur = layer;
    while (cur && cur.parent) {
      d++;
      cur = cur.parent;
      if (d > 64) break;
    }
    return d;
  }

  function rotPoint3D(px, py, pz, rx, ry, rz) {
    var x1 = px, y1 = py, z1 = pz;
    if (Math.abs(rx) > 1e-6) {
      var crx = Math.cos(rx), srx = Math.sin(rx);
      var ny = y1 * crx - z1 * srx;
      var nz = y1 * srx + z1 * crx;
      y1 = ny; z1 = nz;
    }
    if (Math.abs(ry) > 1e-6) {
      var cry = Math.cos(ry), sry = Math.sin(ry);
      var nx = x1 * cry + z1 * sry;
      var nz2 = -x1 * sry + z1 * cry;
      x1 = nx; z1 = nz2;
    }
    if (Math.abs(rz) > 1e-6) {
      var crz = Math.cos(rz), srz = Math.sin(rz);
      var nx2 = x1 * crz - y1 * srz;
      var ny2 = x1 * srz + y1 * crz;
      x1 = nx2; y1 = ny2;
    }
    return [x1, y1, z1];
  }

  function applyNodeLocalToParent(node, pt, t) {
    var tf = node.property("ADBE Transform Group");
    var ap = tf.property("ADBE Anchor Point").valueAtTime(t, false);
    var pos = getLayerPos(node, t) || [0, 0, 0];
    var sc = tf.property("ADBE Scale").valueAtTime(t, false);
    var sx = (sc && sc.length > 0 ? sc[0] : 100) / 100.0;
    var sy = (sc && sc.length > 1 ? sc[1] : 100) / 100.0;
    var sz = (sc && sc.length > 2 ? sc[2] : 100) / 100.0;

    var lx = (pt[0] - (ap ? ap[0] : 0)) * sx;
    var ly = (pt[1] - (ap ? ap[1] : 0)) * sy;
    var lz = ((pt[2] || 0) - (ap && ap.length > 2 ? ap[2] : 0)) * sz;

    if (node.threeDLayer) {
      var deg = Math.PI / 180.0;
      var rx = (tf.property("ADBE Rotate X").valueAtTime(t, false) || 0) * deg;
      var ry = (tf.property("ADBE Rotate Y").valueAtTime(t, false) || 0) * deg;
      var rz = (tf.property("ADBE Rotate Z").valueAtTime(t, false) || 0) * deg;
      var p1 = rotPoint3D(lx, ly, lz, rx, ry, rz);
      var ori = tf.property("ADBE Orientation").valueAtTime(t, false);
      if (ori && ori.length >= 3 && (Math.abs(ori[0]) > 1e-6 || Math.abs(ori[1]) > 1e-6 || Math.abs(ori[2]) > 1e-6)) {
        p1 = rotPoint3D(p1[0], p1[1], p1[2], ori[0] * deg, ori[1] * deg, ori[2] * deg);
      }
      return [p1[0] + pos[0], p1[1] + pos[1], p1[2] + (pos[2] || 0)];
    } else {
      var rz2 = (tf.property("ADBE Rotate Z").valueAtTime(t, false) || 0) * Math.PI / 180.0;
      var c = Math.cos(rz2), s = Math.sin(rz2);
      return [
        lx * c - ly * s + pos[0],
        lx * s + ly * c + pos[1],
        0
      ];
    }
  }

  function localPointToComp(layer, lx, ly, t) {
    var pt = [lx, ly, 0];
    var cur = layer;
    var guard = 0;
    while (cur && guard < 64) {
      pt = applyNodeLocalToParent(cur, pt, t);
      cur = cur.parent;
      guard++;
    }
    return pt;
  }

  function getLayerCompBounds(layer, t) {
    if (!layer || (layer instanceof CameraLayer) || (layer instanceof LightLayer)) return null;
    var rect = null;
    try {
      rect = layer.sourceRectAtTime(t, false);
    } catch (eR) {}
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      if (layer.nullLayer) {
        var nw = layer.width || 100;
        var nh = layer.height || 100;
        rect = { left: 0, top: 0, width: nw, height: nh };
      } else if (layer.width > 0 && layer.height > 0) {
        rect = { left: 0, top: 0, width: layer.width, height: layer.height };
      } else {
        return null;
      }
    }

    var corners = [
      localPointToComp(layer, rect.left, rect.top, t),
      localPointToComp(layer, rect.left + rect.width, rect.top, t),
      localPointToComp(layer, rect.left, rect.top + rect.height, t),
      localPointToComp(layer, rect.left + rect.width, rect.top + rect.height, t)
    ];

    var minX = corners[0][0], maxX = corners[0][0];
    var minY = corners[0][1], maxY = corners[0][1];
    for (var i = 1; i < 4; i++) {
      if (corners[i][0] < minX) minX = corners[i][0];
      if (corners[i][0] > maxX) maxX = corners[i][0];
      if (corners[i][1] < minY) minY = corners[i][1];
      if (corners[i][1] > maxY) maxY = corners[i][1];
    }
    return {
      left: minX,
      right: maxX,
      top: minY,
      bottom: maxY,
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      width: maxX - minX,
      height: maxY - minY
    };
  }

  function compDeltaToParentLocal(parentLayer, dxComp, dyComp, t) {
    if (!parentLayer) return [dxComp, dyComp];
    // Walk parent chain linear 2x2 matrix forward: v_comp = M * v_parent
    var chain = [];
    var cur = parentLayer;
    var guard = 0;
    while (cur && guard < 64) {
      chain.push(cur);
      cur = cur.parent;
      guard++;
    }
    var m00 = 1.0, m01 = 0.0, m10 = 0.0, m11 = 1.0;
    for (var i = chain.length - 1; i >= 0; i--) {
      var node = chain[i];
      var tf = node.property("ADBE Transform Group");
      var sc = tf.property("ADBE Scale").valueAtTime(t, false);
      var sx = (sc && sc.length > 0 ? sc[0] : 100) / 100.0;
      var sy = (sc && sc.length > 1 ? sc[1] : 100) / 100.0;
      var rz = (tf.property("ADBE Rotate Z").valueAtTime(t, false) || 0) * Math.PI / 180.0;
      var c = Math.cos(rz), s = Math.sin(rz);
      // node linear L = R * S = [[c*sx, -s*sy], [s*sx, c*sy]]
      var l00 = c * sx, l01 = -s * sy;
      var l10 = s * sx, l11 = c * sy;
      var n00 = m00 * l00 + m01 * l10;
      var n01 = m00 * l01 + m01 * l11;
      var n10 = m10 * l00 + m11 * l10;
      var n11 = m10 * l01 + m11 * l11;
      m00 = n00; m01 = n01; m10 = n10; m11 = n11;
    }
    var det = m00 * m11 - m01 * m10;
    if (Math.abs(det) < 1e-8) return [dxComp, dyComp];
    return [
      ( m11 * dxComp - m01 * dyComp) / det,
      (-m10 * dxComp + m00 * dyComp) / det
    ];
  }

  function shiftLayerByCompDelta(layer, dxComp, dyComp, t) {
    if (Math.abs(dxComp) < 1e-5 && Math.abs(dyComp) < 1e-5) return;
    if (layer.locked) return;
    var loc = compDeltaToParentLocal(layer.parent, dxComp, dyComp, t);
    var posDeltaX = loc[0];
    var posDeltaY = loc[1];

    var tf = layer.property("ADBE Transform Group");
    var posProp = tf.property("ADBE Position");
    if (posProp.dimensionsSeparated) {
      if (Math.abs(posDeltaX) >= 1e-5) shift1DProp(tf.property("ADBE Position_0"), posDeltaX);
      if (Math.abs(posDeltaY) >= 1e-5) shift1DProp(tf.property("ADBE Position_1"), posDeltaY);
    } else if (posProp.numKeys > 0) {
      for (var k = 1; k <= posProp.numKeys; k++) {
        var kv = posProp.keyValue(k);
        var nv = kv.length === 3
          ? [kv[0] + posDeltaX, kv[1] + posDeltaY, kv[2]]
          : [kv[0] + posDeltaX, kv[1] + posDeltaY];
        posProp.setValueAtKey(k, nv);
      }
    } else {
      var pv = posProp.value;
      posProp.setValue(pv.length === 3
        ? [pv[0] + posDeltaX, pv[1] + posDeltaY, pv[2]]
        : [pv[0] + posDeltaX, pv[1] + posDeltaY]);
    }
  }

  function alignLayers(mode, alignTo) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select at least one layer.");

    var t = comp.time;
    var items = [];
    for (var i = 0; i < sel.length; i++) {
      if (sel[i].locked) continue;
      var b = getLayerCompBounds(sel[i], t);
      if (b) items.push({ layer: sel[i], bounds: b, depth: layerParentDepth(sel[i]) });
    }
    if (!items.length) return fail("No alignable layers selected.");

    var useSelection = (alignTo === "selection");
    if (useSelection && items.length < 2) {
      return fail("Select 2+ layers to align to Selection.");
    }

    var target;
    if (useSelection) {
      var uL = items[0].bounds.left, uT = items[0].bounds.top;
      var uR = items[0].bounds.right, uB = items[0].bounds.bottom;
      for (var u = 1; u < items.length; u++) {
        var ib = items[u].bounds;
        if (ib.left < uL) uL = ib.left;
        if (ib.top < uT) uT = ib.top;
        if (ib.right > uR) uR = ib.right;
        if (ib.bottom > uB) uB = ib.bottom;
      }
      target = { left: uL, top: uT, right: uR, bottom: uB, cx: (uL + uR) * 0.5, cy: (uT + uB) * 0.5 };
    } else {
      target = { left: 0, top: 0, right: comp.width, bottom: comp.height, cx: comp.width * 0.5, cy: comp.height * 0.5 };
    }

    // Move shallowest parents first so children re-sample accurate live bounds
    items.sort(function (a, b) { return a.depth - b.depth; });

    app.beginUndoGroup("Aether: Align Layers");
    try {
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        var cb = it.layer.parent ? getLayerCompBounds(it.layer, t) : it.bounds;
        var dx = 0, dy = 0;
        if (mode === "left") dx = target.left - cb.left;
        else if (mode === "hcenter") dx = target.cx - cb.cx;
        else if (mode === "right") dx = target.right - cb.right;
        else if (mode === "top") dy = target.top - cb.top;
        else if (mode === "vcenter") dy = target.cy - cb.cy;
        else if (mode === "bottom") dy = target.bottom - cb.bottom;
        shiftLayerByCompDelta(it.layer, dx, dy, t);
      }
      return ok("Aligned " + items.length + " layer(s) (" + mode + ").");
    } catch (err) {
      return fail("Align error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function distributeLayers(mode) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    var t = comp.time;
    var items = [];
    for (var i = 0; i < sel.length; i++) {
      if (sel[i].locked) continue;
      var b = getLayerCompBounds(sel[i], t);
      if (b) {
        var val = 0;
        if (mode === "dist_top") val = b.top;
        else if (mode === "dist_vcenter") val = b.cy;
        else if (mode === "dist_bottom") val = b.bottom;
        else if (mode === "dist_left") val = b.left;
        else if (mode === "dist_hcenter") val = b.cx;
        else if (mode === "dist_right") val = b.right;
        items.push({ layer: sel[i], bounds: b, val: val });
      }
    }
    if (items.length < 3) return fail("Select 3+ unlocked layers to distribute evenly.");

    items.sort(function (a, b) { return a.val - b.val; });
    var firstVal = items[0].val;
    var lastVal = items[items.length - 1].val;
    var step = (lastVal - firstVal) / (items.length - 1);
    var isY = (mode === "dist_top" || mode === "dist_vcenter" || mode === "dist_bottom");

    app.beginUndoGroup("Aether: Distribute Layers");
    try {
      for (var k = 1; k < items.length - 1; k++) {
        var it = items[k];
        var desired = firstVal + k * step;
        var delta = desired - it.val;
        shiftLayerByCompDelta(it.layer, isY ? 0 : delta, isY ? delta : 0, t);
      }
      return ok("Distributed " + items.length + " layers.");
    } catch (err) {
      return fail("Distribute error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function getLayerSourceSize(layer, t) {
    var isTextOrShape = (layer instanceof TextLayer) || (layer instanceof ShapeLayer);
    var srcW = 0, srcH = 0, srcL = 0, srcT = 0;
    if (!isTextOrShape && layer.width > 0 && layer.height > 0) {
      return { left: 0, top: 0, width: layer.width, height: layer.height };
    }
    try {
      var sr = layer.sourceRectAtTime(t, false);
      if (sr && sr.width > 0 && sr.height > 0) {
        srcL = sr.left || 0;
        srcT = sr.top || 0;
        srcW = sr.width;
        srcH = sr.height;
        return { left: srcL, top: srcT, width: srcW, height: srcH };
      }
    } catch (eRect) {}
    if (layer.width > 0 && layer.height > 0) {
      return { left: 0, top: 0, width: layer.width, height: layer.height };
    }
    return null;
  }

  function resolveSubjectTarget(subjectSpec, layer) {
    if (!subjectSpec) return null;
    if (typeof subjectSpec.u === "number" && typeof subjectSpec.v === "number") return subjectSpec;
    if (subjectSpec.length !== undefined) {
      for (var i = 0; i < subjectSpec.length; i++) {
        if (subjectSpec[i] && Number(subjectSpec[i].index) === layer.index) return subjectSpec[i];
      }
      for (var j = 0; j < subjectSpec.length; j++) {
        if (subjectSpec[j] && subjectSpec[j].name === layer.name) return subjectSpec[j];
      }
    }
    return null;
  }

  function centerLayerToCompTarget(layer, comp, subjectSpec, t) {
    var subj = resolveSubjectTarget(subjectSpec, layer);
    var b = getLayerCompBounds(layer, t);
    if (subj) {
      var sr = getLayerSourceSize(layer, t);
      if (sr) {
        var lx = sr.left + Number(subj.u) * sr.width;
        var ly = sr.top + Number(subj.v) * sr.height;
        var pt = localPointToComp(layer, lx, ly, t);
        var dx = comp.width * 0.5 - pt[0];
        var dy = comp.height * 0.5 - pt[1];
        // Keep full-bleed layers covering the comp edges without introducing black bars
        if (b) {
          if (b.width >= comp.width - 0.5) {
            dx = clamp(dx, comp.width - b.right, -b.left);
          }
          if (b.height >= comp.height - 0.5) {
            dy = clamp(dy, comp.height - b.bottom, -b.top);
          }
        }
        shiftLayerByCompDelta(layer, dx, dy, t);
        return true;
      }
    }
    if (b) {
      shiftLayerByCompDelta(layer, comp.width * 0.5 - b.cx, comp.height * 0.5 - b.cy, t);
      return true;
    }
    return false;
  }

  function fitSingleLayerToComp(layer, comp, containMode, t, subjectSpec) {
    if (!layer || layer.locked || layer.nullLayer) return false;
    if ((layer instanceof CameraLayer) || (layer instanceof LightLayer)) return false;

    var sr = getLayerSourceSize(layer, t);
    if (!sr || sr.width <= 0 || sr.height <= 0) return false;
    var srcW = sr.width, srcH = sr.height;

    var compW = comp.width;
    var compH = comp.height;
    var compPAR = comp.pixelAspect ? comp.pixelAspect : 1.0;

    var tf = layer.property("ADBE Transform Group");
    var scaleProp = tf.property("ADBE Scale");
    var curScale = scaleProp.valueAtTime(t, false);
    var signX = curScale && curScale[0] < 0 ? -1 : 1;
    var signY = curScale && curScale.length > 1 && curScale[1] < 0 ? -1 : 1;

    var layerPAR = compPAR;
    try {
      if (layer.source && layer.source.pixelAspect) {
        layerPAR = layer.source.pixelAspect;
      }
    } catch (ePar) {}

    // Account for parent chain linear scale if parented
    var parSX = 1.0, parSY = 1.0;
    var par = layer.parent;
    var pGuard = 0;
    while (par && pGuard < 64) {
      try {
        var psc = par.property("ADBE Transform Group").property("ADBE Scale").valueAtTime(t, false);
        if (psc && psc.length >= 2) {
          parSX *= Math.abs(psc[0]) / 100.0;
          parSY *= Math.abs(psc[1]) / 100.0;
        }
      } catch (ePsc) {}
      par = par.parent;
      pGuard++;
    }
    if (parSX < 1e-4) parSX = 1.0;
    if (parSY < 1e-4) parSY = 1.0;

    var rotDeg = 0;
    try { rotDeg = tf.property("ADBE Rotate Z").valueAtTime(t, false) || 0; } catch (eRz) {}
    var rad = rotDeg * Math.PI / 180.0;
    var swapAxes = Math.abs(Math.sin(rad)) > 0.7071;
    var tgtW = swapAxes ? compH : compW;
    var tgtH = swapAxes ? compW : compH;

    var reqSX = (tgtW * (swapAxes ? 1.0 : compPAR)) / (srcW * (swapAxes ? 1.0 : layerPAR)) * 100.0;
    var reqSY = (tgtH * (swapAxes ? compPAR : 1.0)) / (srcH * (swapAxes ? layerPAR : 1.0)) * 100.0;

    // Never stretch or distort: keep uniform scale proportions (u = max to zoom-fill, min when containMode)
    var u = containMode ? Math.min(reqSX, reqSY) : Math.max(reqSX, reqSY);
    var newSX = signX * (u / parSX);
    var newSY = signY * (u / parSY);

    var nextScale = (layer.threeDLayer && curScale && curScale.length >= 3)
      ? [newSX, newSY, curScale[2]]
      : [newSX, newSY];
    if (scaleProp.numKeys > 0) {
      scaleProp.setValueAtTime(t, nextScale);
    } else {
      scaleProp.setValue(nextScale);
    }

    centerLayerToCompTarget(layer, comp, subjectSpec || null, t);
    return true;
  }

  function parseSubjectArg(subjectJson) {
    if (!subjectJson) return null;
    if (typeof subjectJson === "object") return subjectJson;
    if (typeof subjectJson === "string") {
      try {
        var s = subjectJson.replace(/^\s+|\s+$/g, "");
        if (!s || s === "null" || s === "undefined") return null;
        if (s.charAt(0) === "[" || s.charAt(0) === "{") {
          return eval("(" + s + ")");
        }
      } catch (e) {}
    }
    return null;
  }

  function fitLayersToComp(containMode, subjectJson) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select at least one layer.");

    var t = comp.time;
    var subj = parseSubjectArg(subjectJson);
    app.beginUndoGroup("Aether: Fit to Comp");
    try {
      var fitted = 0;
      for (var i = 0; i < sel.length; i++) {
        if (fitSingleLayerToComp(sel[i], comp, Boolean(containMode), t, subj)) fitted++;
      }

      if (fitted === 0) return fail("No compatible layers selected to fit.");
      return ok("Fitted " + fitted + " layer(s) proportionally" + (containMode ? " (contain)." : " to fill comp."));
    } catch (err) {
      return fail("Fit error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function resolveLayerSize(src, compW, compH, compTime) {
    if (!src) return { width: compW, height: compH };
    if (src.nullLayer || (src instanceof CameraLayer) || (src instanceof LightLayer)) {
      return { width: compW, height: compH };
    }
    if (src.width && src.height && src.width > 16 && src.height > 16) {
      return { width: clamp(Math.round(src.width), 4, 30000), height: clamp(Math.round(src.height), 4, 30000) };
    }
    try {
      var r = src.sourceRectAtTime(compTime, false);
      if (r && r.width > 16 && r.height > 16) {
        return { width: clamp(Math.round(r.width), 4, 30000), height: clamp(Math.round(r.height), 4, 30000) };
      }
    } catch (e) {}
    return { width: compW, height: compH };
  }

  function getLayerPos(layer, t) {
    try {
      var tf = layer.property("ADBE Transform Group");
      var posProp = tf.property("ADBE Position");
      if (posProp.dimensionsSeparated) {
        var x = tf.property("ADBE Position_0").valueAtTime(t, false);
        var y = tf.property("ADBE Position_1").valueAtTime(t, false);
        if (layer.threeDLayer) {
          var z = tf.property("ADBE Position_2").valueAtTime(t, false);
          return [x, y, z];
        }
        return [x, y];
      }
      return posProp.valueAtTime(t, false);
    } catch (e) {
      return null;
    }
  }

  function hasZeroScale(layer, t) {
    if (!layer || (layer instanceof CameraLayer) || (layer instanceof LightLayer)) return false;
    try {
      var sc = layer.property("ADBE Transform Group").property("ADBE Scale").valueAtTime(t, false);
      if (!sc) return false;
      if (Math.abs(sc[0]) < 1e-4 || Math.abs(sc[1]) < 1e-4) return true;
      if (layer.threeDLayer && sc.length >= 3 && Math.abs(sc[2]) < 1e-4) return true;
    } catch (e) {}
    return false;
  }

  function safeSetParentKeepXform(child, parentLayer, compTime) {
    if (!child || !parentLayer || child === parentLayer || child.locked) return "";
    var t = compTime !== undefined ? compTime : (child.containingComp ? child.containingComp.time : 0);
    var jumpErr = "";
    if (!hasZeroScale(parentLayer, t)) {
      try {
        child.setParentWithJump(parentLayer);
        return "";
      } catch (ePar) {
        jumpErr = ePar.toString();
      }
    }
    try {
      var prePos = getLayerPos(child, t);
      child.parent = parentLayer;
      var ctf = child.property("ADBE Transform Group");
      var ptf = parentLayer.property("ADBE Transform Group");
      var pPos = getLayerPos(parentLayer, t);
      var pAnc = ptf.property("ADBE Anchor Point").valueAtTime(t, false);
      var cPos = ctf.property("ADBE Position");
      if (prePos && prePos.length >= 2 && pPos && pPos.length >= 2 && pAnc && pAnc.length >= 2) {
        var ax = pAnc[0] || 0, ay = pAnc[1] || 0, az = pAnc.length >= 3 ? pAnc[2] : 0;
        var px = pPos[0] || 0, py = pPos[1] || 0, pz = pPos.length >= 3 ? pPos[2] : 0;
        if (cPos.numKeys === 0 && !cPos.dimensionsSeparated) {
          cPos.setValue(
            child.threeDLayer
              ? [ax + (prePos[0] - px), ay + (prePos[1] - py), az + ((prePos.length >= 3 ? prePos[2] : 0) - pz)]
              : [ax + (prePos[0] - px), ay + (prePos[1] - py)]
          );
        }
      }
    } catch (ePar2) {}
    return jumpErr;
  }

  function trimLayerInOut(layer, tIn, tOut) {
    if (!layer || tOut <= tIn) return;
    if (tIn < layer.outPoint) {
      layer.inPoint = tIn;
      layer.outPoint = tOut;
    } else {
      layer.outPoint = tOut;
      layer.inPoint = tIn;
    }
  }

  function applyLayerTimingBounds(layer, srcIn, srcOut) {
    if (!layer || srcOut <= srcIn) return;
    if (srcIn < layer.startTime) {
      layer.startTime = srcIn;
    }
    // Set inPoint first, then outPoint last so outPoint is never shifted by inPoint
    if (srcIn < layer.outPoint) {
      layer.inPoint = srcIn;
      layer.outPoint = srcOut;
    } else {
      layer.outPoint = srcOut;
      layer.inPoint = srcIn;
    }
  }

  var AETHER_LAYER_LABELS = {
    "null": 1,
    "solid": 1,
    "camera": 1,
    "light": 6,
    "adjustment": 7,
    "shape": 8,
    "text": 14,
    "footage": 3,
    "precomp": 5
  };

  function parseLabelThemeJson(themeJson) {
    if (!themeJson) return null;
    try {
      var obj = (typeof JSON !== "undefined" && JSON.parse) ? JSON.parse(themeJson) : eval("(" + themeJson + ")");
      if (!obj || typeof obj !== "object") return null;
      var keys = ["null", "text", "solid", "adjustment", "shape", "light", "camera", "footage", "precomp"];
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (obj[k] !== undefined) {
          var v = parseInt(obj[k], 10);
          if (!isNaN(v) && v >= 0 && v <= 16) AETHER_LAYER_LABELS[k] = v;
        }
      }
      return AETHER_LAYER_LABELS;
    } catch (e) { return null; }
  }

  function setLayerLabelTheme(themeJson) {
    var parsed = parseLabelThemeJson(themeJson);
    if (!parsed) return fail("Invalid label theme.");
    return ok("Label theme synced.");
  }

  function classifyLayerForLabel(lyr) {
    try {
      if (lyr.nullLayer) return "null";
      if (lyr instanceof TextLayer) return "text";
      if (lyr instanceof CameraLayer) return "camera";
      if (lyr instanceof LightLayer) return "light";
      if (lyr.adjustmentLayer) return "adjustment";
      if (lyr.matchName === "ADBE Vector Layer") return "shape";
      if (lyr.source) {
        if (lyr.source instanceof CompItem) return "precomp";
        if (lyr.source.mainSource && (lyr.source.mainSource instanceof SolidSource)) return "solid";
        if (lyr.source instanceof FootageItem) return "footage";
      }
    } catch (e) {}
    return "footage";
  }

  function applyLayerLabelThemeToComp(themeJson) {
    parseLabelThemeJson(themeJson);
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    app.beginUndoGroup("Aether: Apply Label Theme");
    var updated = 0;
    try {
      for (var i = 1; i <= comp.numLayers; i++) {
        var lyr = comp.layer(i);
        var kind = classifyLayerForLabel(lyr);
        var lblIdx = AETHER_LAYER_LABELS[kind];
        if (lblIdx !== undefined) {
          try {
            lyr.label = lblIdx;
            updated++;
          } catch (eSet) {}
        }
      }
      return ok("Applied label colors to " + updated + " layer(s).", { count: updated });
    } catch (err) {
      return fail("Label theme error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function createSingleMatchedLayer(ctx, type, src, matchSel, parentMode) {
    var comp = ctx.comp;
    var fd = ctx.fd;
    var compW = ctx.w;
    var compH = ctx.h;
    var compDur = ctx.dur;
    var compPA = ctx.pa;
    var compTime = ctx.time;

    var doMatch = Boolean(matchSel && src);
    var workStart = comp.workAreaStart;
    var workEnd = Math.min(compDur, workStart + comp.workAreaDuration);
    if (workEnd <= workStart) { workStart = 0; workEnd = compDur; }
    var srcIn = doMatch ? src.inPoint : workStart;
    var srcOut = doMatch ? src.outPoint : workEnd;
    if (srcOut <= srcIn) srcOut = srcIn + fd;
    // Ensure solid/null source duration covers up to srcOut without shifting startTime
    var reqDur = Math.max(compDur, srcOut + fd);
    var sz = { width: compW, height: compH };

    // Walk up to top-most parent so new layers & Null controllers sit cleanly above the rig
    var topTarget = src;
    if (src) {
      while (topTarget.parent) {
        topTarget = topTarget.parent;
      }
    }

    var newLayer = null;

    if (type === "null") {
      newLayer = comp.layers.addNull(reqDur);
      var lockRef = topTarget || src;
      newLayer.name = (src && parentMode && (!lockRef || !lockRef.locked)) ? "Null Ctrl" : "Null";
      try {
        var is3D = Boolean(
          (src && (src.threeDLayer || (src instanceof CameraLayer) || (src instanceof LightLayer)))
          || (topTarget && (topTarget.threeDLayer || (topTarget instanceof CameraLayer) || (topTarget instanceof LightLayer)))
        );
        if (is3D) newLayer.threeDLayer = true;
        var ntf = newLayer.property("ADBE Transform Group");
        ntf.property("ADBE Anchor Point").setValue(is3D ? [50, 50, 0] : [50, 50]);
        ntf.property("ADBE Position").setValue(is3D ? [compW / 2, compH / 2, 0] : [compW / 2, compH / 2]);
      } catch (eN) {}
    } else if (type === "text") {
      newLayer = comp.layers.addText("Text");
      try {
        var txDocProp = newLayer.property("ADBE Text Properties").property("ADBE Text Document");
        if (txDocProp) {
          var txDoc = txDocProp.value;
          txDoc.justification = ParagraphJustification.CENTER_JUSTIFY;
          txDocProp.setValue(txDoc);
        }
      } catch (eTd) {}
    } else if (type === "solid") {
      newLayer = comp.layers.addSolid([0.08, 0.08, 0.09], "Solid", sz.width, sz.height, compPA, reqDur);
    } else if (type === "adjustment") {
      newLayer = comp.layers.addSolid([1, 1, 1], "Adjustment Layer", sz.width, sz.height, compPA, reqDur);
      newLayer.adjustmentLayer = true;
    } else if (type === "shape") {
      newLayer = comp.layers.addShape();
      newLayer.name = "Shape Layer";
    } else if (type === "light") {
      newLayer = comp.layers.addLight("Point Light", [compW / 2, compH / 2]);
      newLayer.lightType = LightType.POINT;
      try {
        newLayer.property("ADBE Transform Group").property("ADBE Position").setValue([compW / 2, compH / 2, -500]);
      } catch (eLt) {}
    } else if (type === "camera") {
      newLayer = comp.layers.addCamera("Camera", [compW / 2, compH / 2]);
      try {
        var camTf = newLayer.property("ADBE Transform Group");
        var camZoomProp = newLayer.property("ADBE Camera Options Group").property("ADBE Camera Zoom");
        var camZ = camZoomProp ? -camZoomProp.value : -2666.67;
        camTf.property("ADBE Position").setValue([compW / 2, compH / 2, camZ]);
      } catch (eCam) {}
    } else {
      return null;
    }

    try {
      if (AETHER_LAYER_LABELS[type] !== undefined) {
        newLayer.label = AETHER_LAYER_LABELS[type];
      }
    } catch (eLbl) {}

    applyLayerTimingBounds(newLayer, srcIn, srcOut);

    if (type === "text") {
      try {
        var rectT = clamp(compTime, newLayer.inPoint, Math.max(newLayer.inPoint, newLayer.outPoint - 0.01));
        var tRect = newLayer.sourceRectAtTime(rectT, false);
        var ttf = newLayer.property("ADBE Transform Group");
        if (tRect && tRect.width > 0 && tRect.height > 0) {
          ttf.property("ADBE Anchor Point").setValue([
            tRect.left + tRect.width * 0.5,
            tRect.top + tRect.height * 0.5
          ]);
        }
        ttf.property("ADBE Position").setValue([compW / 2, compH / 2]);
      } catch (eTCent) {}
    }

    if (src && src !== newLayer) {
      var placeRef = topTarget || src;
      try {
        if (newLayer.index !== placeRef.index - 1) newLayer.moveBefore(placeRef);
      } catch (eMv) {}
      if (parentMode && type !== "camera" && type !== "light") {
        if (type === "null") {
          if (!placeRef.locked) {
            try {
              var ntf2 = newLayer.property("ADBE Transform Group");
              var nPos = ntf2.property("ADBE Position").valueAtTime(compTime, false);
              var nAnc = ntf2.property("ADBE Anchor Point").valueAtTime(compTime, false);
              var ax = nAnc[0] || 0, ay = nAnc[1] || 0, az = nAnc.length >= 3 ? nAnc[2] : 0;
              var nx = nPos[0] || 0, ny = nPos[1] || 0, nz = nPos.length >= 3 ? nPos[2] : 0;
              var prePos = getLayerPos(placeRef, compTime);
              placeRef.parent = newLayer;
              var ctf = placeRef.property("ADBE Transform Group");
              var cPos = ctf.property("ADBE Position");
              if (cPos.dimensionsSeparated && prePos && prePos.length >= 2) {
                var p0 = ctf.property("ADBE Position_0");
                var p1 = ctf.property("ADBE Position_1");
                var p2 = placeRef.threeDLayer ? ctf.property("ADBE Position_2") : null;
                if (p0.numKeys === 0 && p1.numKeys === 0 && (!p2 || p2.numKeys === 0)) {
                  p0.setValue(ax + (prePos[0] - nx));
                  p1.setValue(ay + (prePos[1] - ny));
                  if (p2) p2.setValue(az + ((prePos.length >= 3 ? prePos[2] : 0) - nz));
                } else {
                  shift1DProp(p0, ax - nx);
                  shift1DProp(p1, ay - ny);
                  if (p2) shift1DProp(p2, az - nz);
                }
              } else if (cPos.numKeys === 0 && prePos && prePos.length >= 2) {
                cPos.setValue(
                  placeRef.threeDLayer
                    ? [ax + (prePos[0] - nx), ay + (prePos[1] - ny), az + ((prePos.length >= 3 ? prePos[2] : 0) - nz)]
                    : [ax + (prePos[0] - nx), ay + (prePos[1] - ny)]
                );
              } else if (cPos.numKeys > 0) {
                var dx = ax - nx, dy = ay - ny, dz = az - nz;
                for (var k = 1; k <= cPos.numKeys; k++) {
                  var kv = cPos.keyValue(k);
                  cPos.setValueAtKey(k, kv.length >= 3 ? [kv[0] + dx, kv[1] + dy, kv[2] + dz] : [kv[0] + dx, kv[1] + dy]);
                }
              }
            } catch (eNullPar) {}
          }
        } else {
          safeSetParentKeepXform(newLayer, src, compTime);
        }
      }
    }

    return newLayer;
  }

  /**
   * 7-Layer Creation Suite with Per-Layer Duration/Size Matching & Shift Parenting
   * Creates one individual layer above each selected layer (or 1 comp-sized layer if none selected).
   * parentMode=true:
   *   - Null: target layer is parented TO its new Null (using setParentWithJump)
   *   - Text / Solid / Adjustment / Shape: new layer is parented TO its source layer (Shift+Click)
   *   - Camera / Light: created unparented so 2D/3D rigs aren't parented to a camera or light
   * parentMode=false: created unparented
   */
  function createLayer(type, matchSel, parentMode) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");

    var doMatch = (matchSel === undefined) ? true : Boolean(matchSel);
    var sel = comp.selectedLayers;
    var hasSel = sel.length > 0;
    var selList = [];
    for (var s = 0; s < sel.length; s++) selList.push(sel[s]);
    if (selList.length > 1) {
      selList.sort(function (a, b) { return a.index - b.index; });
    }

    var ctx = {
      comp: comp,
      fd: comp.frameDuration > 0 ? comp.frameDuration : (1 / Math.max(1, comp.frameRate)),
      w: comp.width,
      h: comp.height,
      dur: comp.duration,
      pa: comp.pixelAspect,
      time: comp.time
    };

    app.beginUndoGroup("Aether: Create " + type);
    try {
      var created = [];
      if (!hasSel) {
        var single = createSingleMatchedLayer(ctx, type, null, false, false);
        if (!single) return fail("Unknown layer type: " + type);
        created.push(single);
      } else {
        var targets = selList;
        if (type === "null" && parentMode && selList.length > 1) {
          // Deduplicate shared rig roots so selecting multiple layers in one chain creates one Null per root
          targets = [];
          for (var tIdx = 0; tIdx < selList.length; tIdx++) {
            var rootLyr = selList[tIdx];
            while (rootLyr.parent) rootLyr = rootLyr.parent;
            var seen = false;
            for (var kIdx = 0; kIdx < targets.length; kIdx++) {
              if (targets[kIdx] === rootLyr) { seen = true; break; }
            }
            if (!seen) targets.push(rootLyr);
          }
        }
        for (var i = 0; i < targets.length; i++) {
          var lyr = createSingleMatchedLayer(ctx, type, targets[i], doMatch, parentMode);
          if (!lyr) return fail("Unknown layer type: " + type);
          created.push(lyr);
        }
        // O(selected) deselection instead of iterating every layer in the comp
        for (var d = 0; d < selList.length; d++) {
          try { selList[d].selected = false; } catch (eDes) {}
        }
      }

      for (var c = 0; c < created.length; c++) {
        created[c].selected = true;
      }

      var didParent = false;
      if (hasSel && parentMode && type !== "camera" && type !== "light") {
        for (var pChk = 0; pChk < created.length; pChk++) {
          if (created[pChk].parent) { didParent = true; break; }
        }
        if (!didParent && type === "null") {
          for (var sChk = 0; sChk < selList.length; sChk++) {
            var rChk = selList[sChk];
            while (rChk.parent && !rChk.parent.nullLayer) rChk = rChk.parent;
            if (rChk.parent) { didParent = true; break; }
          }
        }
      }
      var suffix = hasSel ? (didParent ? " (parented)." : " (unparented).") : ".";
      var d0 = (created[0].outPoint - created[0].inPoint).toFixed(2);
      var i0 = created[0].inPoint.toFixed(2);
      var o0 = created[0].outPoint.toFixed(2);
      if (created.length === 1) {
        return ok("Created " + created[0].name + " [" + i0 + ".." + o0 + " = " + d0 + "s]" + suffix);
      }
      return ok("Created " + created.length + " " + created[0].name + " [" + i0 + ".." + o0 + " = " + d0 + "s]" + suffix);
    } catch (err) {
      return fail("Create error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function classifySettingsLayer(lyr) {
    if (!lyr) return null;
    if ((typeof CameraLayer !== "undefined") && (lyr instanceof CameraLayer)) {
      return { label: "Camera Settings", cmds: ["Camera Settings...", "Camera Settings", "Layer Settings..."], fallbackId: 2021 };
    }
    if ((typeof LightLayer !== "undefined") && (lyr instanceof LightLayer)) {
      return { label: "Light Settings", cmds: ["Light Settings...", "Light Settings", "Layer Settings..."], fallbackId: 2021 };
    }
    var isSolidBacked = false;
    try {
      if (lyr.source && lyr.source.mainSource) {
        if (typeof SolidSource !== "undefined") {
          isSolidBacked = (lyr.source.mainSource instanceof SolidSource);
        } else {
          isSolidBacked = Boolean(lyr.nullLayer || lyr.adjustmentLayer || lyr.source.mainSource.color !== undefined);
        }
      }
    } catch (eSrc) {}
    if (isSolidBacked) {
      var solidLabel = lyr.nullLayer ? "Null / Solid Settings" : (lyr.adjustmentLayer ? "Adjustment / Solid Settings" : "Solid Settings");
      return { label: solidLabel, cmds: ["Solid Settings...", "Solid Settings", "Layer Settings..."], fallbackId: 2021 };
    }
    return null;
  }

  function openLayerProperties() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");

    var sel = comp.selectedLayers;
    if (!sel || !sel.length) return fail("Select a Light, Solid, or Camera layer first.");

    var target = null;
    var info = null;
    for (var i = 0; i < sel.length; i++) {
      var cand = classifySettingsLayer(sel[i]);
      if (cand) {
        target = sel[i];
        info = cand;
        break;
      }
    }
    if (!target || !info) {
      return fail('"' + sel[0].name + '" does not have Light, Solid, or Camera settings.');
    }

    var origSel = [];
    for (var s = 0; s < sel.length; s++) origSel.push(sel[s]);
    var isolated = sel.length > 1;

    try {
      try {
        if (typeof comp.openInViewer === "function") comp.openInViewer();
      } catch (eV) {}

      if (isolated) {
        for (var d = 0; d < origSel.length; d++) {
          if (origSel[d] !== target) {
            try { origSel[d].selected = false; } catch (eD) {}
          }
        }
        try { target.selected = true; } catch (eT) {}
      }

      var cmdId = 0;
      for (var c = 0; c < info.cmds.length; c++) {
        var found = app.findMenuCommandId(info.cmds[c]);
        if (found) {
          cmdId = found;
          break;
        }
      }
      if (!cmdId) cmdId = info.fallbackId;
      if (!cmdId) return fail(info.label + " command unavailable in this After Effects version.");

      app.executeCommand(cmdId);
      return ok("Opened " + info.label + " for " + target.name + ".");
    } catch (err) {
      return fail("Properties error: " + err.toString());
    } finally {
      if (isolated) {
        for (var r = 0; r < origSel.length; r++) {
          try { origSel[r].selected = true; } catch (eR) {}
        }
      }
    }
  }

  function precomposeLayerSet(comp, indices, baseName, span, savedTime) {
    var fd = comp.frameDuration > 0 ? comp.frameDuration : (1 / Math.max(1, comp.frameRate));
    var snapIn = span.minIn;
    var rawDur = Math.max(span.maxOut - snapIn, fd);

    // Temporarily expand work area so AE precompose does not clip keyframe/layer bounds
    var oldWAStart = comp.workAreaStart;
    var oldWADur = comp.workAreaDuration;
    try {
      comp.workAreaStart = 0;
      comp.workAreaDuration = comp.duration;
    } catch (eWa) {}

    var newComp = comp.layers.precompose(indices, baseName, true);

    try {
      comp.workAreaStart = oldWAStart;
      comp.workAreaDuration = oldWADur;
    } catch (eWa2) {}

    var precompLayer = null;
    for (var j = 1; j <= comp.numLayers; j++) {
      if (comp.layer(j).source === newComp) {
        precompLayer = comp.layer(j);
        break;
      }
    }

    // Always start the precomp timeline from exact Frame 0 up to its exact duration
    try { newComp.frameRate = comp.frameRate; } catch (eFr) {}
    try { newComp.displayStartTime = 0; } catch (eDst) {}
    try { newComp.displayStartFrame = 0; } catch (eDsf) {}

    for (var k = 1; k <= newComp.numLayers; k++) {
      newComp.layer(k).startTime -= snapIn;
    }
    var nfd = newComp.frameDuration > 0 ? newComp.frameDuration : fd;
    var frameCount = Math.max(1, Math.round(rawDur / nfd));
    newComp.duration = frameCount * nfd;
    // Never leave an empty tail frame beyond the inner footage's actual content
    if (newComp.numLayers === 1) {
      var onlyLyr = newComp.layer(1);
      try {
        if (onlyLyr.inPoint > 0 && onlyLyr.inPoint < nfd * 0.99) {
          onlyLyr.inPoint = 0;
        }
        var maxContentFrames = Math.max(1, Math.floor((onlyLyr.outPoint + nfd * 0.05) / nfd));
        if (maxContentFrames * nfd < newComp.duration - nfd * 0.1) {
          newComp.duration = maxContentFrames * nfd;
        }
      } catch (eEdge) {}
    }
    newComp.workAreaStart = 0;
    newComp.workAreaDuration = newComp.duration;
    try {
      var relTime = (savedTime !== undefined ? savedTime : comp.time) - snapIn;
      newComp.time = clamp(relTime, 0, Math.max(0, newComp.duration - nfd));
    } catch (eTm) {}

    if (precompLayer) {
      precompLayer.startTime = snapIn;
      precompLayer.inPoint = span.minIn;
      precompLayer.outPoint = span.maxOut;
    }
    return { newComp: newComp, precompLayer: precompLayer, duration: newComp.duration };
  }

  function precomposeClosed(groupAll) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select one or more layers to precompose.");

    var savedTime = comp.time;
    var isGroup = Boolean(groupAll);
    app.beginUndoGroup(isGroup ? "Aether: Group Precompose" : "Aether: Individual Precompose");
    try {
      if (isGroup || sel.length === 1) {
        var span = getSpanOfLayers(sel, comp);
        var indices = [];
        for (var i = 0; i < sel.length; i++) indices.push(sel[i].index);
        indices.sort(function (a, b) { return a - b; });

        var baseName = sel.length === 1 ? sel[0].name + " Precomp" : "Precomp " + comp.numLayers;
        var res = precomposeLayerSet(comp, indices, baseName, span, savedTime);
        try { comp.time = savedTime; } catch (eCT) {}
        if (isGroup && sel.length > 1) {
          return ok('Group-precomposed ' + sel.length + ' layers into "' + res.newComp.name + '" (' + span.duration.toFixed(2) + "s).");
        }
        return ok('Precomposed "' + res.newComp.name + '" (' + span.duration.toFixed(2) + "s).");
      }

      // Default when multiple layers are selected: precompose each layer individually (Shift overrides to Group)
      var targets = [];
      for (var t = 0; t < sel.length; t++) {
        targets.push({ index: sel[t].index, name: sel[t].name });
      }
      targets.sort(function (a, b) { return a.index - b.index; });

      var created = [];
      for (var n = 0; n < targets.length; n++) {
        var lyr = comp.layer(targets[n].index);
        var singleSpan = getSpanOfLayers([lyr], comp);
        var item = precomposeLayerSet(comp, [lyr.index], targets[n].name + " Precomp", singleSpan, savedTime);
        if (item.precompLayer) created.push(item.precompLayer);
      }

      for (var c = 1; c <= comp.numLayers; c++) comp.layer(c).selected = false;
      for (var s = 0; s < created.length; s++) created[s].selected = true;
      try { comp.time = savedTime; } catch (eCT2) {}

      return ok("Precomposed " + created.length + " layers individually.");
    } catch (err) {
      return fail("Precompose error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function decompSelected() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel || !sel.length) return fail("Select one or more Precomp layers to decomp.");

    var preLayers = [];
    for (var s = 0; s < sel.length; s++) {
      if (sel[s].source && (sel[s].source instanceof CompItem)) {
        preLayers.push(sel[s]);
      }
    }
    if (!preLayers.length) {
      return fail("Selected layer(s) do not contain Precomps.");
    }
    preLayers.sort(function (a, b) { return a.index - b.index; });

    var savedTime = comp.time;
    var fd = comp.frameDuration > 0 ? comp.frameDuration : (1 / Math.max(1, comp.frameRate));

    app.beginUndoGroup("Aether: Decomp");
    try {
      // Deselect all layers first so child.copyToComp(comp) always inserts at comp.layer(1)
      for (var ds = 0; ds < sel.length; ds++) {
        try { sel[ds].selected = false; } catch (eDs) {}
      }
      var extractedAll = [];
      var decompCount = 0;

      for (var p = 0; p < preLayers.length; p++) {
        var preLayer = preLayers[p];
        var srcComp = preLayer.source;
        if (!srcComp) continue;

        var preWasLocked = Boolean(preLayer.locked);
        if (preWasLocked) preLayer.locked = false;

        var offset = preLayer.startTime;
        var preStretch = (Math.abs(preLayer.stretch) > 0.01) ? (preLayer.stretch / 100.0) : 1.0;
        var clipIn = preLayer.inPoint;
        var clipOut = preLayer.outPoint;
        var preParent = preLayer.parent;
        var count = srcComp.numLayers;

        var meta = {};
        var pastedByIdx = {};

        for (var m = 1; m <= count; m++) {
          var ch = srcComp.layer(m);
          var mType = null;
          var mSrcIdx = 0;
          try {
            mType = ch.trackMatteType;
            if (ch.trackMatteLayer) mSrcIdx = ch.trackMatteLayer.index;
          } catch (eTmR) {}
          meta[m] = {
            parentIdx: ch.parent ? ch.parent.index : 0,
            wasLocked: Boolean(ch.locked),
            inPt: ch.inPoint,
            outPt: ch.outPoint,
            stPt: ch.startTime,
            matteType: mType,
            matteSrcIdx: mSrcIdx
          };
        }

        // Copy top-to-bottom and place each directly above preLayer -> preserves exact original stack order!
        for (var i = 1; i <= count; i++) {
          var child = srcComp.layer(i);
          var info = meta[i];
          child.copyToComp(comp);
          var pasted = (comp.selectedLayers.length === 1) ? comp.selectedLayers[0] : comp.layer(1);
          try { pasted.selected = false; } catch (ePs) {}
          pastedByIdx[i] = pasted;

          if (pasted.locked) pasted.locked = false;

          var newStart = offset + info.stPt * preStretch;
          var newIn = offset + info.inPt * preStretch;
          var newOut = offset + info.outPt * preStretch;
          if (Math.abs(preStretch - 1.0) > 0.005) {
            try { pasted.stretch = pasted.stretch * preStretch; } catch (eStr) {}
          }

          var finalIn = Math.max(newIn, clipIn);
          var finalOut = Math.min(newOut, clipOut);

          pasted.startTime = newStart;
          if (finalOut > finalIn + 1e-5) {
            trimLayerInOut(pasted, finalIn, finalOut);
            try { pasted.moveBefore(preLayer); } catch (eMv) {}
            extractedAll.push(pasted);
          } else {
            // Layer was completely outside trimmed preLayer bar — discard instead of leaving a dead layer at 00:00
            pastedByIdx[i] = null;
            try { pasted.remove(); } catch (eRm) {}
          }
        }

        // Remap internal group parents + inherit parent comp's parent cleanly
        for (var r = 1; r <= count; r++) {
          var pl = pastedByIdx[r];
          if (!pl) continue;
          var rInfo = meta[r];
          if (rInfo.parentIdx > 0 && pastedByIdx[rInfo.parentIdx]) {
            try { pl.parent = pastedByIdx[rInfo.parentIdx]; } catch (eP1) {}
          } else if (preParent) {
            safeSetParentKeepXform(pl, preParent);
          }
        }

        // Restore AE 2023+ Track Mattes cleanly
        for (var t = 1; t <= count; t++) {
          var tInfo = meta[t];
          var tpl = pastedByIdx[t];
          if (tpl && tInfo.matteSrcIdx > 0 && pastedByIdx[tInfo.matteSrcIdx] && tpl.setTrackMatte) {
            try {
              if (tInfo.matteType !== TrackMatteType.NO_TRACK_MATTE) {
                tpl.setTrackMatte(pastedByIdx[tInfo.matteSrcIdx], tInfo.matteType);
              }
            } catch (eTmApply) {}
          }
          if (tpl && tInfo.wasLocked) {
            try { tpl.locked = true; } catch (eLk) {}
          }
        }

        preLayer.remove();
        decompCount++;
      }

      for (var k = 0; k < extractedAll.length; k++) {
        try { if (!extractedAll[k].locked) extractedAll[k].selected = true; } catch (eSel) {}
      }
      try { comp.time = savedTime; } catch (eTmRst) {}

      if (decompCount === 1) {
        return ok("Decomposed into " + extractedAll.length + " layer(s).");
      }
      return ok("Decomposed " + decompCount + " precomps into " + extractedAll.length + " layer(s).");
    } catch (err) {
      return fail("Decomp error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function sequenceLayers() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (sel.length < 2) return fail("Select 2+ layers to sequence.");

    var sorted = [];
    for (var s = 0; s < sel.length; s++) {
      if (!sel[s].locked) sorted.push(sel[s]);
    }
    if (sorted.length < 2) return fail("Unlock at least 2 selected layers to sequence.");
    sorted.sort(function (a, b) { return a.index - b.index; });

    app.beginUndoGroup("Aether: Sequence Layers");
    try {
      var cursor = sorted[0].inPoint;
      for (var i = 0; i < sorted.length; i++) {
        var lyr = sorted[i];
        var dur = lyr.outPoint - lyr.inPoint;
        lyr.startTime += (cursor - lyr.inPoint);
        cursor += dur;
      }
      var skipped = sel.length - sorted.length;
      return ok("Sequenced " + sorted.length + " layers" + (skipped > 0 ? (" (skipped " + skipped + " locked).") : "."));
    } catch (err) {
      return fail("Sequence error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function invertLayerOrder() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (sel.length < 2) return fail("Select 2+ layers to invert.");

    app.beginUndoGroup("Aether: Invert Layer Order");
    try {
      var sorted = sel.slice(0);
      sorted.sort(function (a, b) { return a.index - b.index; });
      var anchor = sorted[0];
      for (var i = 1; i < sorted.length; i++) {
        sorted[i].moveBefore(anchor);
        anchor = sorted[i];
      }
      return ok("Inverted order of " + sorted.length + " layers.");
    } catch (err) {
      return fail("Invert error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function collectFxPropsRecursive(group, pathPrefix, outProps) {
    for (var p = 1; p <= group.numProperties; p++) {
      var sub = group.property(p);
      if (!sub) continue;
      var curPath = pathPrefix.slice(0);
      curPath.push(sub.matchName || p);
      if (sub.propertyType === PropertyType.NAMED_GROUP || sub.propertyType === PropertyType.INDEXED_GROUP) {
        if (sub.numProperties > 0) collectFxPropsRecursive(sub, curPath, outProps);
        continue;
      }
      try {
        if (sub.propertyValueType === PropertyValueType.NO_VALUE || sub.propertyValueType === PropertyValueType.CUSTOM_VALUE) continue;
        var entry = {
          path: curPath,
          matchName: sub.matchName,
          value: null,
          keys: null,
          expression: "",
          expressionEnabled: false
        };
        if (sub.numKeys > 0) {
          var keys = [];
          var isSpat = isSpatialProp(sub);
          for (var k = 1; k <= sub.numKeys; k++) {
            var kd = {
              t: sub.keyTime(k),
              v: sub.keyValue(k),
              inType: sub.keyInInterpolationType(k),
              outType: sub.keyOutInterpolationType(k)
            };
            try {
              kd.inEase = sub.keyInTemporalEase(k);
              kd.outEase = sub.keyOutTemporalEase(k);
            } catch (eEase) {}
            if (isSpat) {
              try {
                kd.inTan = sub.keyInSpatialTangent(k);
                kd.outTan = sub.keyOutSpatialTangent(k);
              } catch (eTan) {}
            }
            keys.push(kd);
          }
          entry.keys = keys;
        } else {
          entry.value = sub.value;
        }
        if (sub.canSetExpression) {
          entry.expression = sub.expression || "";
          entry.expressionEnabled = Boolean(sub.expressionEnabled);
        }
        outProps.push(entry);
      } catch (eProp) {}
    }
  }

  function resolveFxPropByPath(fxRoot, pathArr) {
    var cur = fxRoot;
    for (var i = 0; i < pathArr.length; i++) {
      if (!cur) return null;
      try { cur = cur.property(pathArr[i]); } catch (e) { return null; }
    }
    return cur;
  }

  function copyEffects() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (sel.length !== 1) return fail("Select 1 source layer to copy FX.");

    var fxGroup = sel[0].property("ADBE Effect Parade");
    if (!fxGroup || fxGroup.numProperties === 0) return fail("Selected layer has no effects.");

    copiedEffects = [];
    for (var i = 1; i <= fxGroup.numProperties; i++) {
      var fx = fxGroup.property(i);
      var props = [];
      collectFxPropsRecursive(fx, [], props);
      copiedEffects.push({ matchName: fx.matchName, name: fx.name, enabled: fx.enabled, props: props });
    }
    return ok("Copied " + copiedEffects.length + " effect(s).");
  }

  function pasteEffects() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select target layer(s) to paste FX.");
    if (!copiedEffects.length) return fail("No effects copied yet.");

    app.beginUndoGroup("Aether: Paste Effects");
    try {
      var pastedLayers = 0;
      for (var i = 0; i < sel.length; i++) {
        if (sel[i].locked) continue;
        var fxGroup = sel[i].property("ADBE Effect Parade");
        if (!fxGroup) continue;
        for (var e = 0; e < copiedEffects.length; e++) {
          var item = copiedEffects[e];
          var added = fxGroup.addProperty(item.matchName);
          if (!added) continue;
          added.name = item.name;
          if (item.enabled !== undefined) {
            try { added.enabled = Boolean(item.enabled); } catch (eEn) {}
          }
          for (var p = 0; p < item.props.length; p++) {
            var pd = item.props[p];
            try {
              var targetProp = pd.path ? resolveFxPropByPath(added, pd.path) : added.property(pd.matchName);
              if (!targetProp) continue;
              if (pd.keys && pd.keys.length && targetProp.canVaryOverTime) {
                while (targetProp.numKeys > 0) targetProp.removeKey(targetProp.numKeys);
                for (var k = 0; k < pd.keys.length; k++) {
                  targetProp.setValueAtTime(pd.keys[k].t, pd.keys[k].v);
                }
                for (var k2 = 0; k2 < pd.keys.length; k2++) {
                  var kd = pd.keys[k2];
                  var ki = targetProp.nearestKeyIndex(kd.t);
                  if (kd.inTan && kd.outTan) {
                    try { targetProp.setSpatialTangentsAtKey(ki, kd.inTan, kd.outTan); } catch (eST) {}
                  }
                  try { targetProp.setInterpolationTypeAtKey(ki, kd.inType, kd.outType); } catch (eIT) {}
                  if (kd.inEase && kd.outEase) {
                    try { targetProp.setTemporalEaseAtKey(ki, sanitizeEaseArr(kd.inEase), sanitizeEaseArr(kd.outEase)); } catch (eTE) {}
                  }
                }
              } else if (pd.value !== null && targetProp.canVaryOverTime) {
                targetProp.setValue(pd.value);
              }
              if (pd.expression && targetProp.canSetExpression) {
                targetProp.expression = pd.expression;
                targetProp.expressionEnabled = Boolean(pd.expressionEnabled);
              }
            } catch (err) {}
          }
        }
        pastedLayers++;
      }
      if (!pastedLayers) return fail("Unlock at least 1 target layer to paste FX.");
      return ok("Pasted " + copiedEffects.length + " effect(s) to " + pastedLayers + " layer(s).");
    } catch (err) {
      return fail("Paste FX error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function getDefaultLayerBaseName(layer) {
    if ((typeof TextLayer !== "undefined") && (layer instanceof TextLayer)) return "Text";
    if ((typeof ShapeLayer !== "undefined") && (layer instanceof ShapeLayer)) return "Shape";
    if ((typeof CameraLayer !== "undefined") && (layer instanceof CameraLayer)) return "Camera";
    if ((typeof LightLayer !== "undefined") && (layer instanceof LightLayer)) return "Light";
    if (layer.adjustmentLayer) return "Adjustment";
    if (layer.nullLayer) return "Null";
    try {
      if (layer.source && (typeof CompItem !== "undefined") && (layer.source instanceof CompItem)) return "Precomp";
      if (layer.source && layer.source.mainSource && (typeof SolidSource !== "undefined") && (layer.source.mainSource instanceof SolidSource)) return "Solid";
    } catch (eT) {}
    return "Layer";
  }

  function applyLayerAndSourceName(layer, newName, renamedSources) {
    var wasLocked = false;
    try {
      wasLocked = Boolean(layer.locked);
      if (wasLocked) layer.locked = false;

      if (layer.source && layer.source !== layer.containingComp) {
        var alreadyRenamed = false;
        if (renamedSources) {
          for (var i = 0; i < renamedSources.length; i++) {
            if (renamedSources[i] === layer.source) {
              alreadyRenamed = true;
              break;
            }
          }
          if (!alreadyRenamed) renamedSources.push(layer.source);
        }
        if (!alreadyRenamed) {
          try {
            layer.source.name = newName;
          } catch (eSrc) {}
        }
      }

      layer.name = newName;
    } finally {
      if (wasLocked) {
        try { layer.locked = true; } catch (eLk) {}
      }
    }
  }

  function batchRename(prefix) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select layers to rename.");

    var selList = [];
    for (var s = 0; s < sel.length; s++) selList.push(sel[s]);
    if (selList.length > 1) {
      selList.sort(function (a, b) { return a.index - b.index; });
    }

    var cleanPrefix = prefix ? String(prefix).replace(/^\s+|\s+$/g, "") : "";
    var renamedSources = [];

    app.beginUndoGroup("Aether: Batch Rename");
    try {
      for (var i = 0; i < selList.length; i++) {
        var num = (i + 1) < 10 ? "0" + (i + 1) : String(i + 1);
        var targetName = cleanPrefix
          ? (selList.length === 1 ? cleanPrefix : (cleanPrefix + "_" + num))
          : (getDefaultLayerBaseName(selList[i]) + "_" + num);

        applyLayerAndSourceName(selList[i], targetName, renamedSources);
      }
      var srcCnt = renamedSources.length;
      if (srcCnt > 0) {
        return ok("Renamed " + selList.length + " layer(s) & " + srcCnt + " source item(s).");
      }
      return ok("Renamed " + selList.length + " layer(s).");
    } catch (err) {
      return fail("Rename error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function abbreviateFX(name) {
    if (FX_ABBR.hasOwnProperty(name)) return FX_ABBR[name];
    var clean = name.replace(/^(CC |S_|BCC |ADBE )/i, "").replace(/\s+/g, " ");
    var parts = clean.split(" ");
    if (parts.length === 1) return clean.length > 7 ? clean.substring(0, 7) : clean;
    var out = "";
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].length > 0) out += parts[i].charAt(0).toUpperCase();
    }
    if (out.length < 3 && parts[0].length >= 3) out = parts[0].substring(0, 4);
    return out;
  }

  function renameByEffects(maxLen) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select layers to rename by FX.");
    var cap = maxLen || 16;

    app.beginUndoGroup("Aether: Rename by Effects");
    try {
      var renamed = 0;
      for (var i = 0; i < sel.length; i++) {
        var fxGroup = sel[i].property("ADBE Effect Parade");
        if (!fxGroup || fxGroup.numProperties === 0) continue;

        var tokens = [];
        for (var e = 1; e <= fxGroup.numProperties; e++) {
          var fx = fxGroup.property(e);
          if (fx.enabled) tokens.push(abbreviateFX(fx.name));
        }
        if (!tokens.length) continue;

        var built = tokens[0];
        var used = 1;
        for (var t = 1; t < tokens.length; t++) {
          var candidate = built + "+" + tokens[t];
          var rem = tokens.length - (t + 1);
          var reserve = rem > 0 ? (" +" + rem).length : 0;
          if (candidate.length + reserve <= cap) {
            built = candidate;
            used++;
          } else {
            break;
          }
        }
        var leftover = tokens.length - used;
        if (leftover > 0) built += " +" + leftover;
        sel[i].name = built;
        renamed++;
      }

      if (!renamed) return fail("No enabled effects found on selected layer(s).");
      return ok("FX-renamed " + renamed + " layer(s).");
    } catch (err) {
      return fail("FX Rename error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  // =========================================================================
  // 1B. DEAD FRAME REMOVER (HIGH-ACCURACY 9-POINT AREA-AVERAGED ENGINE)
  // =========================================================================

  function dfComputeLayerRoi(comp, lyr, roiBox) {
    if (!roiBox || roiBox.length !== 4) return null;
    try {
      var xform = lyr.property("ADBE Transform Group");
      var posProp = xform.property("ADBE Position");
      var ancProp = xform.property("ADBE Anchor Point");
      var scProp = xform.property("ADBE Scale");
      var rotProp = xform.property("ADBE Rotate Z");
      if (lyr.threeDLayer || lyr.parent) return { complex: true };
      if ((posProp && posProp.numKeys > 1) || (ancProp && ancProp.numKeys > 1) || (scProp && scProp.numKeys > 1) || (rotProp && rotProp.numKeys > 1)) {
        return { complex: true };
      }
      var snapT = comp.time;
      if (snapT < lyr.inPoint || snapT >= lyr.outPoint) {
        snapT = lyr.inPoint + (lyr.outPoint - lyr.inPoint) * 0.5;
      }
      var rot = rotProp ? Number(rotProp.valueAtTime(snapT, false)) : 0;
      if (Math.abs(rot) > 0.05) return { complex: true };

      var pos = posProp.valueAtTime(snapT, false);
      var anc = ancProp.valueAtTime(snapT, false);
      var sc = scProp.valueAtTime(snapT, false);
      var sx = sc[0] / 100.0;
      var sy = sc[1] / 100.0;
      if (Math.abs(sx) < 0.001 || Math.abs(sy) < 0.001) return { complex: true };

      var cx0 = clamp(Number(roiBox[0]), 0, 1) * comp.width;
      var cy0 = clamp(Number(roiBox[1]), 0, 1) * comp.height;
      var cx1 = clamp(Number(roiBox[2]), 0, 1) * comp.width;
      var cy1 = clamp(Number(roiBox[3]), 0, 1) * comp.height;

      var lx0 = ((cx0 - pos[0]) / sx + anc[0]) / lyr.width;
      var ly0 = ((cy0 - pos[1]) / sy + anc[1]) / lyr.height;
      var lx1 = ((cx1 - pos[0]) / sx + anc[0]) / lyr.width;
      var ly1 = ((cy1 - pos[1]) / sy + anc[1]) / lyr.height;

      return {
        complex: false,
        roi: [
          clamp(Math.min(lx0, lx1), 0, 1),
          clamp(Math.min(ly0, ly1), 0, 1),
          clamp(Math.max(lx0, lx1), 0, 1),
          clamp(Math.max(ly0, ly1), 0, 1)
        ]
      };
    } catch (eR) {
      return { complex: true };
    }
  }

  function dfLayerSupportsPython(comp, lyr, roiBox) {
    try {
      if (!lyr.source || !(lyr.source instanceof FootageItem)) return { ok: false };
      if (!lyr.source.file || !lyr.source.file.exists) return { ok: false };
      if (lyr.source.mainSource && lyr.source.mainSource.isStill) return { ok: false };
      if (lyr.stretch <= 0 || Math.abs(lyr.stretch - 100) > 0.05) return { ok: false };
      // Check if an Effect like Twixtor/Timewarp or Mask ROI is present
      var fxP = lyr.property("ADBE Effect Parade");
      if (fxP) {
        for (var e = 1; e <= fxP.numProperties; e++) {
          var fx = fxP.property(e);
          if (!fx.enabled) continue;
          var mn = fx.matchName || "";
          if (/Timewarp|Twixtor|Posterize|Echo|CC Time|Time Blend/i.test(mn + " " + fx.name)) {
            return { ok: false };
          }
        }
      }
      var maskInfo = !roiBox ? findSubjectMask(lyr) : null;
      if (!roiBox && maskInfo && maskInfo.mask.name === "__AetherSubject") {
        return { ok: false };
      }
      // For Full Frame scans, Python decodes source clip cleanly even if Pos/Scale is animated in AE
      var roiMap = roiBox ? dfComputeLayerRoi(comp, lyr, roiBox) : null;
      if (roiMap && roiMap.complex) return { ok: false };
      return {
        ok: true,
        path: lyr.source.file.fsName,
        srcWidth: lyr.width || (lyr.source.width || 0),
        srcHeight: lyr.height || (lyr.source.height || 0),
        layerRoi: roiMap ? roiMap.roi : null
      };
    } catch (eChk) {
      return { ok: false };
    }
  }

  function dfGetSelectedClips(roiBox) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select video/comp layers to scan.");

    var out = [];
    for (var i = 0; i < sel.length; i++) {
      var lyr = sel[i];
      if (lyr.canSetTimeRemapEnabled && lyr.hasVideo) {
        var pyInfo = dfLayerSupportsPython(comp, lyr, roiBox || null);
        out.push({
          index: lyr.index,
          name: lyr.name,
          usePython: Boolean(pyInfo.ok)
        });
      }
    }
    if (!out.length) return fail("No Time-Remappable video/comp layers selected.");
    return ok("Found " + out.length + " clip(s).", out);
  }

  function dfPrepareClip(layerIndex, roiBox) {
    var comp = getActiveComp();
    if (!comp) return fail("No active comp.");
    var layer = comp.layer(layerIndex);
    if (!layer || !layer.canSetTimeRemapEnabled || !layer.hasVideo) return fail("Layer not time-remappable.");
    if (layer.locked) return fail("Unlock layer before scanning.");

    if (layer.timeRemapEnabled) {
      app.beginUndoGroup("Aether: Prepare DF Scan");
      try {
        layer.timeRemapEnabled = false;
      } finally {
        app.endUndoGroup();
      }
    }

    var pyInfo = dfLayerSupportsPython(comp, layer, roiBox || null);
    if (!pyInfo.ok) return fail("Use JSX analyzer for this layer.");

    var fd = comp.frameDuration;
    var startT = layer.inPoint;
    var endT = layer.outPoint;
    var totalFrames = Math.floor((endT - startT) / fd + 0.0001);
    var stretchFactor = (Math.abs(layer.stretch) > 0.01) ? (100.0 / layer.stretch) : 1.0;
    var srcStart = Math.max(0, (startT - layer.startTime) * stretchFactor);

    return ok("Clip prepared.", {
      path: pyInfo.path,
      srcStart: srcStart,
      totalFrames: totalFrames,
      compFps: comp.frameRate,
      stretchFactor: stretchFactor,
      srcWidth: pyInfo.srcWidth,
      srcHeight: pyInfo.srcHeight,
      layerRoi: pyInfo.layerRoi
    });
  }

  function dfApplyKeptFrames(layerIndex, keptIndices) {
    var comp = getActiveComp();
    if (!comp) return fail("No active comp.");
    var layer = comp.layer(layerIndex);
    if (!layer || !layer.canSetTimeRemapEnabled || !layer.hasVideo) return fail("Layer not time-remappable.");

    var fd = comp.frameDuration;
    app.beginUndoGroup("Aether: Dead Frame Remover");
    try {
      if (layer.timeRemapEnabled) layer.timeRemapEnabled = false;
      var startT = layer.inPoint;
      var endT = layer.outPoint;
      var totalFrames = Math.floor((endT - startT) / fd + 0.0001);
      if (totalFrames < 2) return ok("Clip too short.", { removed: 0 });

      var stretchFactor = (Math.abs(layer.stretch) > 0.01) ? (100.0 / layer.stretch) : 1.0;
      var kept = (keptIndices && keptIndices.length) ? keptIndices : [0];
      var removedCount = totalFrames - kept.length;
      if (removedCount <= 0) {
        return ok("No dead frames in " + layer.name, { removed: 0 });
      }

      var values = [];
      var keyTimes = [];
      for (var u = 0; u < kept.length; u++) {
        var fIdx = clamp(Number(kept[u]), 0, totalFrames - 1);
        var t = startT + fIdx * fd;
        var srcT = (t - layer.startTime) * stretchFactor + 0.0005;
        values.push(srcT);
        keyTimes.push(startT + u * fd);
      }

      var tr = replaceTimeRemapKeys(layer, keyTimes, values);
      for (var k = 1; k <= tr.numKeys; k++) {
        tr.setInterpolationTypeAtKey(k, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
      }

      var newOut = startT + kept.length * fd;
      if (startT > layer.outPoint) layer.outPoint = newOut;
      layer.inPoint = startT;
      layer.outPoint = newOut;
      return ok("Removed " + removedCount + " dead frames from " + layer.name, { removed: removedCount });
    } catch (err) {
      return fail("DF apply error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function removeEffectByName(layer, targetName) {
    try {
      var fxParade = layer.property("ADBE Effect Parade");
      if (!fxParade) return;
      for (var i = fxParade.numProperties; i >= 1; i--) {
        if (fxParade.property(i).name === targetName) {
          fxParade.property(i).remove();
        }
      }
    } catch (e) {}
  }

  function keyTimeMatchesList(kt, list) {
    for (var i = 0; i < list.length; i++) {
      if (Math.abs(kt - list[i]) < 1e-6) return true;
    }
    return false;
  }

  function replaceTimeRemapKeys(layer, keyTimes, values) {
    if (!layer.timeRemapEnabled) layer.timeRemapEnabled = true;
    if (Math.abs(layer.stretch - 100) > 0.01) layer.stretch = 100;
    var tr = layer.property("ADBE Time Remapping");

    // Keep at least 1 keyframe present at all times; removing all keys disables Time Remapping & hides the property!
    while (tr.numKeys > 1) tr.removeKey(tr.numKeys);

    tr.setValuesAtTimes(keyTimes, values);

    for (var k = tr.numKeys; k >= 1 && tr.numKeys > 1; k--) {
      if (!keyTimeMatchesList(tr.keyTime(k), keyTimes)) {
        tr.removeKey(k);
      }
    }
    return tr;
  }

  function removeMaskByName(layer, targetName) {
    try {
      var maskParade = layer.property("ADBE Mask Parade");
      if (!maskParade) return;
      for (var i = maskParade.numProperties; i >= 1; i--) {
        if (maskParade.property(i).name === targetName) {
          maskParade.property(i).remove();
        }
      }
    } catch (e) {}
  }

  function findSubjectMask(layer) {
    var maskParade = layer.property("ADBE Mask Parade");
    if (!maskParade || maskParade.numProperties === 0) return null;
    for (var i = 1; i <= maskParade.numProperties; i++) {
      if (maskParade.property(i).name === "__AetherSubject") {
        return { mask: maskParade.property(i), index: i };
      }
    }
    return { mask: maskParade.property(1), index: 1 };
  }

  function dfSetupSubjectBox() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select video/comp layer(s) first.");

    app.beginUndoGroup("Aether: Set Subject ROI");
    try {
      var configured = 0;
      var createdNew = 0;
      for (var i = 0; i < sel.length; i++) {
        var lyr = sel[i];
        if (!lyr.canSetTimeRemapEnabled || !lyr.hasVideo || !lyr.width || !lyr.height) continue;

        var existing = findSubjectMask(lyr);
        if (existing) {
          existing.mask.selected = true;
          configured++;
          continue;
        }

        var maskParade = lyr.property("ADBE Mask Parade");
        var newMask = maskParade.addProperty("ADBE Mask Atom");
        newMask.name = "__AetherSubject";
        newMask.maskMode = MaskMode.NONE;
        try { newMask.color = [1.0, 0.35, 0.15]; } catch (eCol) {}

        var w = lyr.width;
        var h = lyr.height;
        var x0 = w * 0.25, x1 = w * 0.75;
        var y0 = h * 0.15, y1 = h * 0.85;
        var sh = new Shape();
        sh.vertices = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        sh.closed = true;
        newMask.property("ADBE Mask Shape").setValue(sh);
        newMask.selected = true;
        configured++;
        createdNew++;
      }

      if (!configured) return fail("Select at least one video/comp layer.");
      if (createdNew > 0) {
        return ok("Drag the Subject Mask box over your target subject, then click SCAN & REMOVE.");
      }
      return ok("Subject ROI active — using existing layer Mask.");
    } catch (err) {
      return fail("Subject ROI error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function dfClearSubjectBox() {
    var comp = getActiveComp();
    if (!comp) return ok("Cleared Subject ROI.");
    var sel = comp.selectedLayers;
    app.beginUndoGroup("Aether: Clear Subject ROI");
    try {
      for (var i = 0; i < sel.length; i++) {
        removeMaskByName(sel[i], "__AetherSubject");
      }
      return ok("Cleared Subject box — switched to Full Frame.");
    } catch (err) {
      return fail("Clear ROI error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function waitForPngFile(fileObj, maxWaitMs) {
    var maxSteps = Math.max(1, Math.floor((maxWaitMs || 4000) / 50));
    var checkFile = new File(fileObj.fsName);
    var lastLen = -1;
    for (var w = 0; w < maxSteps; w++) {
      if (checkFile.exists) {
        var curLen = checkFile.length;
        if (curLen > 0 && curLen === lastLen) return checkFile;
        lastLen = curLen;
      }
      $.sleep(50);
      checkFile = new File(fileObj.fsName);
    }
    return checkFile;
  }

  function dfCaptureFrame() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    var target = null;
    for (var i = 0; i < sel.length; i++) {
      if (sel[i].canSetTimeRemapEnabled && sel[i].hasVideo) { target = sel[i]; break; }
    }
    if (!target) return fail("Select a video or precomp layer first.");

    var snapT = comp.time;
    if (snapT < target.inPoint || snapT >= target.outPoint) {
      snapT = target.inPoint + (target.outPoint - target.inPoint) * 0.5;
    }

    var tmpPath = Folder.temp.fsName + "/aether_df_preview_" + (new Date().getTime()) + ".png";
    var tmpFile = new File(tmpPath);
    var prevSolo = target.solo;
    var toggledSolo = false;
    try {
      if (comp.numLayers > 1 && !target.locked && !prevSolo) {
        target.solo = true;
        toggledSolo = true;
      }
      comp.saveFrameToPng(snapT, tmpFile);
      var checkFile = waitForPngFile(tmpFile, 4000);
      if (!checkFile.exists || checkFile.length <= 0) return fail("Could not capture frame preview.");

      return ok("Frame captured.", {
        path: checkFile.fsName,
        width: comp.width,
        height: comp.height,
        layerName: target.name
      });
    } catch (err) {
      return fail("Frame capture error: " + err.toString());
    } finally {
      if (toggledSolo) {
        try { target.solo = prevSolo; } catch (eS) {}
      }
    }
  }

  function dfProcessClip(layerIndex, smallMov, roiBox) {
    var comp = getActiveComp();
    if (!comp) return fail("No active comp.");
    var layer = comp.layer(layerIndex);
    if (!layer || !layer.canSetTimeRemapEnabled || !layer.hasVideo) return fail("Layer not time-remappable.");
    if (layer.locked) return fail("Unlock layer before scanning.");
    if (!layer.width || !layer.height) return fail("Layer has zero dimensions.");

    var fd = comp.frameDuration;
    var startT = layer.inPoint;
    var endT = layer.outPoint;
    var totalFrames = Math.floor((endT - startT) / fd + 1e-6);
    if (totalFrames < 2) return ok("Clip too short.", { removed: 0 });

    var stretchFactor = (Math.abs(layer.stretch) > 0.01) ? (100.0 / layer.stretch) : 1.0;
    var hasROI = Boolean((roiBox && roiBox.length === 4));
    var subjMaskInfo = !hasROI ? findSubjectMask(layer) : null;
    var useMaskROI = Boolean(!hasROI && subjMaskInfo && subjMaskInfo.mask.name === "__AetherSubject");
    var firstThresh = (startT + fd * 0.5).toFixed(6);

    var roiHeader = "";
    if (hasROI) {
      var nx0 = clamp(Number(roiBox[0]), 0, 1);
      var ny0 = clamp(Number(roiBox[1]), 0, 1);
      var nx1 = clamp(Number(roiBox[2]), 0, 1);
      var ny1 = clamp(Number(roiBox[3]), 0, 1);
      var cw = comp.width;
      var ch = comp.height;
      var cx0 = (nx0 * cw).toFixed(2);
      var cy0 = (ny0 * ch).toFixed(2);
      var cx1 = (nx1 * cw).toFixed(2);
      var cy1 = (ny1 * ch).toFixed(2);
      roiHeader =
        "  var q0 = target.fromComp([" + cx0 + "," + cy0 + "]);\n" +
        "  var q1 = target.fromComp([" + cx1 + "," + cy0 + "]);\n" +
        "  var q2 = target.fromComp([" + cx1 + "," + cy1 + "]);\n" +
        "  var q3 = target.fromComp([" + cx0 + "," + cy1 + "]);\n" +
        "  var mPts = [[q0[0],q0[1]],[q1[0],q1[1]],[q2[0],q2[1]],[q3[0],q3[1]]];\n" +
        "  var bx0 = w, bx1 = 0, by0 = h, by1 = 0;\n" +
        "  for (var mi = 0; mi < 4; mi++) {\n" +
        "    if (mPts[mi][0] < bx0) bx0 = mPts[mi][0];\n" +
        "    if (mPts[mi][0] > bx1) bx1 = mPts[mi][0];\n" +
        "    if (mPts[mi][1] < by0) by0 = mPts[mi][1];\n" +
        "    if (mPts[mi][1] > by1) by1 = mPts[mi][1];\n" +
        "  }\n" +
        "  bx0 = Math.max(0, bx0); bx1 = Math.min(w, bx1);\n" +
        "  by0 = Math.max(0, by0); by1 = Math.min(h, by1);\n" +
        "  var bw = Math.max(4, bx1 - bx0), bh = Math.max(4, by1 - by0);\n";
    } else if (useMaskROI) {
      var mProp = subjMaskInfo.mask.property("ADBE Mask Shape");
      var verts = mProp.value.vertices;
      var bx0 = layer.width, bx1 = 0, by0 = layer.height, by1 = 0;
      for (var vi = 0; vi < verts.length; vi++) {
        var vx = verts[vi][0], vy = verts[vi][1];
        if (vx < bx0) bx0 = vx; if (vx > bx1) bx1 = vx;
        if (vy < by0) by0 = vy; if (vy > by1) by1 = vy;
      }
      bx0 = clamp(bx0, 0, layer.width); bx1 = clamp(bx1, 0, layer.width);
      by0 = clamp(by0, 0, layer.height); by1 = clamp(by1, 0, layer.height);
      roiHeader =
        "  var bx0 = " + bx0.toFixed(2) + ", bw = " + Math.max(4, bx1 - bx0).toFixed(2) + ";\n" +
        "  var by0 = " + by0.toFixed(2) + ", bh = " + Math.max(4, by1 - by0).toFixed(2) + ";\n";
    } else {
      roiHeader = "  var bx0 = 0, by0 = 0, bw = w, bh = h;\n";
    }

    var uniqueTimes = [];
    var probeLyr = null;
    var prevCompTime = comp.time;
    try {
      if (layer.timeRemapEnabled) layer.timeRemapEnabled = false;
      layer.timeRemapEnabled = true;
      var trInit = layer.property("ADBE Time Remapping");
      var lastFrameT = startT + (totalFrames - 1) * fd;
      if (lastFrameT + fd * 0.5 >= endT && totalFrames >= 2) {
        lastFrameT = startT + (totalFrames - 2) * fd;
      }
      var startLockedVal = trInit.valueAtTime(startT, false);
      var endLockedVal = trInit.valueAtTime(lastFrameT, false);
      layer.timeRemapEnabled = false;

      probeLyr = comp.layers.addText("");
      probeLyr.enabled = false;
      var targetIdx = layer.index; // layer shifted +1 when probeLyr was added at index 1
      var diffSrc = probeLyr.property("Source Text");
      var cols = smallMov ? 6 : 4;
      var rows = smallMov ? 4 : 2;
      var maxCellThr = smallMov ? 2.4 : 3.8;

      diffSrc.expression =
        "var target = thisComp.layer(" + targetIdx + ");\n" +
        "var w = target.width, h = target.height;\n" +
        roiHeader +
        "var cols = " + cols + ", rows = " + rows + ";\n" +
        "var stepX = bw / cols, stepY = bh / rows;\n" +
        "var rad = [Math.max(1, stepX * 0.5), Math.max(1, stepY * 0.5)];\n" +
        "var out = [];\n" +
        "for (var r = 0; r < rows; r++) {\n" +
        "  var posY = by0 + stepY * 0.5 + r * stepY;\n" +
        "  for (var c = 0; c < cols; c++) {\n" +
        "    var posX = bx0 + stepX * 0.5 + c * stepX;\n" +
        "    var c1 = target.sampleImage([posX, posY], rad, false, time);\n" +
        "    out.push((c1[0] * 255).toFixed(2));\n" +
        "    out.push((c1[1] * 255).toFixed(2));\n" +
        "    out.push((c1[2] * 255).toFixed(2));\n" +
        "  }\n" +
        "}\n" +
        "out.join(',');";

      var prevSamples = null;
      for (var f = 0; f < totalFrames; f++) {
        var t = startT + f * fd;
        if (t + fd * 0.5 >= endT) break;
        var tSample = t + fd * 0.25;
        var srcT = (t - layer.startTime) * stretchFactor + fd * 0.25;
        if (srcT < startLockedVal) srcT = startLockedVal;
        if (srcT > endLockedVal + fd * 0.05) srcT = endLockedVal + fd * 0.05;

        var rawStr = String(diffSrc.valueAtTime(tSample, false));
        if (f === 0 && diffSrc.expressionError && diffSrc.expressionError.length > 0) {
          throw new Error("Expression error: " + diffSrc.expressionError);
        }
        if (f === 0 && rawStr.indexOf(",") === -1) {
          try { comp.time = tSample; } catch (eTm0) {}
          rawStr = String(diffSrc.valueAtTime(tSample, false));
        }
        var parts = rawStr.split(",");
        var curSamples = [];
        for (var p = 0; p < parts.length; p++) {
          curSamples.push(parseFloat(parts[p]) || 0);
        }

        if (f === 0 || prevSamples === null) {
          uniqueTimes.push(srcT);
          prevSamples = curSamples;
          continue;
        }

        var lenS = Math.min(curSamples.length, prevSamples.length);
        var cellCnt = Math.floor(lenS / 3);
        var meanShift = 0;
        if (cellCnt > 0) {
          var sumS = 0;
          for (var s0 = 0; s0 + 2 < lenS; s0 += 3) {
            sumS += ((curSamples[s0] - prevSamples[s0]) + (curSamples[s0 + 1] - prevSamples[s0 + 1]) + (curSamples[s0 + 2] - prevSamples[s0 + 2])) / 3.0;
          }
          meanShift = sumS / cellCnt;
        }

        var maxCellDiff = 0;
        for (var s = 0; s + 2 < lenS; s += 3) {
          var cd =
            Math.abs((curSamples[s] - prevSamples[s]) - meanShift) +
            Math.abs((curSamples[s + 1] - prevSamples[s + 1]) - meanShift) +
            Math.abs((curSamples[s + 2] - prevSamples[s + 2]) - meanShift);
          if (cd > maxCellDiff) maxCellDiff = cd;
        }
        if (maxCellDiff >= maxCellThr) {
          uniqueTimes.push(srcT);
          prevSamples = curSamples;
        }
      }
    } finally {
      if (probeLyr) {
        try { probeLyr.remove(); } catch (eRmProbe) {}
      }
      try { if (comp.time !== prevCompTime) comp.time = prevCompTime; } catch (eRt) {}
    }

    var removedCount = totalFrames - uniqueTimes.length;
    if (removedCount <= 0) {
      return ok("No dead frames in " + layer.name, { removed: 0 });
    }

    app.beginUndoGroup("Aether: Dead Frame Remover");
    try {
      var keyTimes = [];
      for (var u = 0; u < uniqueTimes.length; u++) {
        keyTimes.push(startT + u * fd);
      }

      var tr = replaceTimeRemapKeys(layer, keyTimes, uniqueTimes);

      for (var k = 1; k <= tr.numKeys; k++) {
        tr.setInterpolationTypeAtKey(k, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
      }

      var rawOut = keyTimes[keyTimes.length - 1] + fd;
      var snappedOut = Math.round(rawOut / fd) * fd;
      var newOut = (Math.abs(rawOut - snappedOut) < fd * 0.1) ? snappedOut : rawOut;
      if (startT > layer.outPoint) layer.outPoint = newOut;
      layer.inPoint = startT;
      layer.outPoint = newOut;
      return ok("Removed " + removedCount + " dead frames from " + layer.name, { removed: removedCount });
    } catch (err) {
      return fail("DF error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function dfRemoveKeyframes(clearAll) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");

    app.beginUndoGroup("Aether: Remove Time Remap KF");
    try {
      if (clearAll) {
        var selAll = comp.selectedLayers;
        if (!selAll.length) return fail("Select layers to clear Time Remap.");
        var cleared = 0;
        for (var i = 0; i < selAll.length; i++) {
          if (selAll[i].timeRemapEnabled) {
            selAll[i].timeRemapEnabled = false;
            cleared++;
          }
        }
        if (!cleared) return fail("No Time-Remapped layers selected.");
        return ok("Cleared Time Remap on " + cleared + " layer(s).");
      }

      var targets = [];
      var sel = comp.selectedLayers;
      for (var s = 0; s < sel.length; s++) {
        if (sel[s].timeRemapEnabled) {
          var trSel = sel[s].property("ADBE Time Remapping");
          if (trSel && trSel.selectedKeys && trSel.selectedKeys.length > 0) {
            targets.push(sel[s]);
          }
        }
      }
      if (!targets.length) {
        for (var l = 1; l <= comp.numLayers; l++) {
          var cand = comp.layer(l);
          if (cand.timeRemapEnabled) {
            var trCand = cand.property("ADBE Time Remapping");
            if (trCand && trCand.selectedKeys && trCand.selectedKeys.length > 0) {
              targets.push(cand);
            }
          }
        }
      }

      if (!targets.length) {
        return fail("Select Time Remap keyframe(s) to remove (Shift+Click clears all).");
      }

      var fd = comp.frameDuration;
      var removedTotal = 0;
      var disabledCount = 0;

      for (var t = 0; t < targets.length; t++) {
        var layer = targets[t];
        var tr = layer.property("ADBE Time Remapping");
        var selKeys = tr.selectedKeys;
        var selMap = {};
        for (var sk = 0; sk < selKeys.length; sk++) selMap[selKeys[sk]] = true;

        var n = tr.numKeys;
        var times = [];
        var vals = [];
        var inInterps = [];
        var outInterps = [];
        var inEases = [];
        var outEases = [];

        for (var k = 1; k <= n; k++) {
          times.push(tr.keyTime(k));
          vals.push(tr.keyValue(k));
          inInterps.push(tr.keyInInterpolationType(k));
          outInterps.push(tr.keyOutInterpolationType(k));
          inEases.push(tr.keyInTemporalEase(k));
          outEases.push(tr.keyOutTemporalEase(k));
        }

        var endRef = layer.outPoint > (times[n - 1] + 0.0001) ? layer.outPoint : (times[n - 1] + fd);
        var cursor = times[0];
        var newTimes = [];
        var newVals = [];
        var newInInterps = [];
        var newOutInterps = [];
        var newInEases = [];
        var newOutEases = [];

        for (var idx = 0; idx < n; idx++) {
          var nextT = (idx < n - 1) ? times[idx + 1] : endRef;
          var segDur = Math.max(0, nextT - times[idx]);
          if (selMap[idx + 1]) {
            removedTotal++;
          } else {
            newTimes.push(cursor);
            newVals.push(vals[idx]);
            newInInterps.push(inInterps[idx]);
            newOutInterps.push(outInterps[idx]);
            newInEases.push(inEases[idx]);
            newOutEases.push(outEases[idx]);
            cursor += segDur;
          }
        }

        if (newTimes.length === 0) {
          layer.timeRemapEnabled = false;
          disabledCount++;
        } else {
          tr = replaceTimeRemapKeys(layer, newTimes, newVals);
          for (var nk = 1; nk <= tr.numKeys; nk++) {
            var ii = newInInterps[nk - 1];
            var oi = newOutInterps[nk - 1];
            tr.setInterpolationTypeAtKey(nk, ii, oi);
            if (ii === KeyframeInterpolationType.BEZIER && oi === KeyframeInterpolationType.BEZIER) {
              try { tr.setTemporalEaseAtKey(nk, newInEases[nk - 1], newOutEases[nk - 1]); } catch (e3) {}
            }
          }
          layer.outPoint = Math.max(layer.inPoint + fd, cursor);
        }
      }

      if (disabledCount > 0 && disabledCount === targets.length) {
        return ok("Removed all Time Remap keyframes & disabled Time Remap.");
      }
      return ok("Removed " + removedTotal + " keyframe(s) and rippled " + targets.length + " layer(s).");
    } catch (err) {
      return fail("RMV KF error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  // =========================================================================
  // 2. MOTION TAB
  // =========================================================================

  function setLinear() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var props = comp.selectedProperties;
    if (!props.length) return fail("Select keyframes first.");

    app.beginUndoGroup("Aether: Linear Keyframes");
    try {
      var count = 0;
      for (var i = 0; i < props.length; i++) {
        var p = props[i];
        if (!p.selectedKeys || !p.selectedKeys.length) continue;
        for (var k = 0; k < p.selectedKeys.length; k++) {
          p.setInterpolationTypeAtKey(p.selectedKeys[k], KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
          count++;
        }
      }
      if (!count) return fail("No keyframes selected.");
      return ok("Set " + count + " keyframe(s) to Linear.");
    } catch (err) {
      return fail("Linear error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function isSpatialProp(prop) {
    var t = prop.propertyValueType;
    return t === PropertyValueType.TwoD_SPATIAL || t === PropertyValueType.ThreeD_SPATIAL;
  }

  function isArrayVal(v) {
    return (v instanceof Array) || (v !== null && typeof v === "object" && typeof v.length === "number");
  }

  function sanitizeEaseArr(arr) {
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var inf = arr[i].influence;
      if (!isFinite(inf) || inf < 0.1) inf = 33.33;
      if (inf > 100) inf = 100;
      var spd = isFinite(arr[i].speed) ? arr[i].speed : 0;
      out.push(new KeyframeEase(spd, inf));
    }
    return out;
  }

  function spatialSegmentLength(prop, k1, k2, v1, v2) {
    var dims = v1.length;
    var tOut = [0, 0, 0];
    var tIn = [0, 0, 0];
    var hasTan = false;
    try {
      tOut = prop.keySpatialOutTangent(k1);
      tIn = prop.keySpatialInTangent(k2);
      for (var d = 0; d < dims; d++) {
        if (Math.abs(tOut[d]) > 0.001 || Math.abs(tIn[d]) > 0.001) {
          hasTan = true;
          break;
        }
      }
    } catch (e) {}

    if (!hasTan) {
      var sum = 0;
      for (var j = 0; j < dims; j++) sum += (v2[j] - v1[j]) * (v2[j] - v1[j]);
      return Math.sqrt(sum);
    }

    var steps = 16;
    var len = 0;
    var prev = [];
    for (var p0 = 0; p0 < dims; p0++) prev.push(v1[p0]);
    for (var s = 1; s <= steps; s++) {
      var u = s / steps;
      var iu = 1 - u;
      var b0 = iu * iu * iu;
      var b1 = 3 * iu * iu * u;
      var b2 = 3 * iu * u * u;
      var b3 = u * u * u;
      var cur = [];
      var seg = 0;
      for (var c = 0; c < dims; c++) {
        var c1 = v1[c] + (tOut[c] || 0);
        var c2 = v2[c] + (tIn[c] || 0);
        var val = b0 * v1[c] + b1 * c1 + b2 * c2 + b3 * v2[c];
        cur.push(val);
        seg += (val - prev[c]) * (val - prev[c]);
      }
      len += Math.sqrt(seg);
      prev = cur;
    }
    return len;
  }

  function applyCubicBezier(x1, y1, x2, y2, mode) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var props = comp.selectedProperties;
    if (!props.length) return fail("Select 2+ keyframes on any property.");

    var isInfluenceOnly = (String(mode || "velocity").toLowerCase() === "influence");
    var isLinearCurve = (Math.abs(x1) < 0.001 && Math.abs(y1) < 0.001 && Math.abs(x2 - 1) < 0.001 && Math.abs(y2 - 1) < 0.001);
    var outInf = clamp(x1 * 100, 0.1, 100);
    var inInf = clamp((1 - x2) * 100, 0.1, 100);

    var outSlope;
    if (x1 > 0.001) {
      outSlope = y1 / (outInf / 100);
    } else if (Math.abs(y1) > 0.001) {
      outSlope = y1 / 0.001;
    } else {
      outSlope = x2 > 0.001 ? (y2 / x2) : 1;
    }

    var inSlope;
    if ((1 - x2) > 0.001) {
      inSlope = (1 - y2) / (inInf / 100);
    } else if (Math.abs(1 - y2) > 0.001) {
      inSlope = (1 - y2) / 0.001;
    } else {
      inSlope = (1 - x1) > 0.001 ? ((1 - y1) / (1 - x1)) : 1;
    }

    app.beginUndoGroup("Aether: Apply Bezier Curve");
    try {
      var pairsApplied = 0;

      for (var i = 0; i < props.length; i++) {
        var prop = props[i];
        if (!prop.canVaryOverTime || !prop.selectedKeys || prop.selectedKeys.length < 2) continue;

        var keys = prop.selectedKeys;
        var spatial = isSpatialProp(prop);

        for (var j = 0; j < keys.length - 1; j++) {
          var k1 = keys[j];
          var k2 = keys[j + 1];
          var dt = prop.keyTime(k2) - prop.keyTime(k1);
          if (dt <= 0) continue;

          if (isLinearCurve && !isInfluenceOnly) {
            prop.setInterpolationTypeAtKey(k1, prop.keyInInterpolationType(k1), KeyframeInterpolationType.LINEAR);
            prop.setInterpolationTypeAtKey(k2, KeyframeInterpolationType.LINEAR, prop.keyOutInterpolationType(k2));
            pairsApplied++;
            continue;
          }

          var v1 = prop.keyValue(k1);
          var v2 = prop.keyValue(k2);

          try {
            prop.setTemporalAutoBezierAtKey(k1, false);
            prop.setTemporalAutoBezierAtKey(k2, false);
            prop.setTemporalContinuousAtKey(k1, false);
            prop.setTemporalContinuousAtKey(k2, false);
          } catch (eAB) {}

          prop.setInterpolationTypeAtKey(k1, prop.keyInInterpolationType(k1), KeyframeInterpolationType.BEZIER);
          prop.setInterpolationTypeAtKey(k2, KeyframeInterpolationType.BEZIER, prop.keyOutInterpolationType(k2));

          var curOut1 = sanitizeEaseArr(prop.keyOutTemporalEase(k1));
          var curIn1 = sanitizeEaseArr(prop.keyInTemporalEase(k1));
          var curIn2 = sanitizeEaseArr(prop.keyInTemporalEase(k2));
          var curOut2 = sanitizeEaseArr(prop.keyOutTemporalEase(k2));

          var newOut1 = [];
          var newIn2 = [];

          if (isInfluenceOnly) {
            // Preserve each keyframe's existing outgoing/incoming speed while applying timing influence
            for (var dInf = 0; dInf < curOut1.length; dInf++) {
              newOut1.push(new KeyframeEase(curOut1[dInf].speed, outInf));
            }
            for (var dInf2 = 0; dInf2 < curIn2.length; dInf2++) {
              newIn2.push(new KeyframeEase(curIn2[dInf2].speed, inInf));
            }
            prop.setTemporalEaseAtKey(k1, curIn1, newOut1);
            prop.setTemporalEaseAtKey(k2, newIn2, curOut2);
          } else if (spatial) {
            var segLen = spatialSegmentLength(prop, k1, k2, v1, v2);
            var avgSpd = segLen / dt;
            var sOut = outSlope * avgSpd;
            var sIn = inSlope * avgSpd;
            newOut1.push(new KeyframeEase(sOut, outInf));
            newIn2.push(new KeyframeEase(sIn, inInf));
            try {
              prop.setTemporalEaseAtKey(k1, curIn1, newOut1);
              prop.setTemporalEaseAtKey(k2, newIn2, curOut2);
            } catch (eSp) {
              prop.setTemporalEaseAtKey(k1, curIn1, [new KeyframeEase(Math.max(0, sOut), outInf)]);
              prop.setTemporalEaseAtKey(k2, [new KeyframeEase(Math.max(0, sIn), inInf)], curOut2);
            }
          } else if (isArrayVal(v1)) {
            if (curOut1.length === v1.length) {
              for (var d2 = 0; d2 < curOut1.length; d2++) {
                var avg = (v2[d2] - v1[d2]) / dt;
                newOut1.push(new KeyframeEase(outSlope * avg, outInf));
                newIn2.push(new KeyframeEase(inSlope * avg, inInf));
              }
            } else {
              var sq = 0;
              for (var dc = 0; dc < v1.length; dc++) sq += (v2[dc] - v1[dc]) * (v2[dc] - v1[dc]);
              var avgVec = Math.sqrt(sq) / dt;
              for (var de = 0; de < curOut1.length; de++) {
                newOut1.push(new KeyframeEase(outSlope * avgVec, outInf));
                newIn2.push(new KeyframeEase(inSlope * avgVec, inInf));
              }
            }
            prop.setTemporalEaseAtKey(k1, curIn1, newOut1);
            prop.setTemporalEaseAtKey(k2, newIn2, curOut2);
          } else {
            var avg1 = (v2 - v1) / dt;
            newOut1.push(new KeyframeEase(outSlope * avg1, outInf));
            newIn2.push(new KeyframeEase(inSlope * avg1, inInf));
            prop.setTemporalEaseAtKey(k1, curIn1, newOut1);
            prop.setTemporalEaseAtKey(k2, newIn2, curOut2);
          }

          pairsApplied++;
        }
      }

      if (!pairsApplied) return fail("Select at least 2 keyframes on a property.");
      return ok("Applied curve to " + pairsApplied + " segment(s) [" + mode + "].");
    } catch (err) {
      return fail("Bezier error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function sampleCurve() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var props = comp.selectedProperties;

    for (var i = 0; i < props.length; i++) {
      var p = props[i];
      if (!p.canVaryOverTime || !p.selectedKeys || p.selectedKeys.length < 2) continue;

      var k1 = p.selectedKeys[0];
      var k2 = p.selectedKeys[1];
      var dt = p.keyTime(k2) - p.keyTime(k1);
      if (dt <= 0) continue;

      if (p.keyOutInterpolationType(k1) === KeyframeInterpolationType.LINEAR &&
          p.keyInInterpolationType(k2) === KeyframeInterpolationType.LINEAR) {
        return ok("Sampled linear segment from " + p.name + ".", [0, 0, 1, 1]);
      }

      var outArr = p.keyOutTemporalEase(k1);
      var inArr = p.keyInTemporalEase(k2);
      var outE = outArr[0];
      var inE = inArr[0];

      var v1 = p.keyValue(k1);
      var v2 = p.keyValue(k2);
      var avg = 0;
      if (isSpatialProp(p)) {
        avg = spatialSegmentLength(p, k1, k2, v1, v2) / dt;
      } else if (isArrayVal(v1)) {
        if (outArr.length === v1.length) {
          var bestIdx = 0;
          var bestDiff = 0;
          for (var d = 0; d < v1.length; d++) {
            var df = Math.abs(v2[d] - v1[d]);
            if (df > bestDiff) { bestDiff = df; bestIdx = d; }
          }
          outE = outArr[bestIdx];
          inE = inArr[bestIdx];
          avg = (v2[bestIdx] - v1[bestIdx]) / dt;
        } else {
          var sq = 0;
          for (var dc = 0; dc < v1.length; dc++) sq += (v2[dc] - v1[dc]) * (v2[dc] - v1[dc]);
          avg = Math.sqrt(sq) / dt;
        }
      } else {
        avg = (v2 - v1) / dt;
      }

      var x1 = clamp(outE.influence / 100, 0, 1);
      var x2 = clamp(1 - (inE.influence / 100), 0, 1);
      var y1 = avg !== 0 ? clamp((outE.speed / avg) * x1, -5.0, 5.0) : 0;
      var y2 = avg !== 0 ? clamp(1 - ((inE.speed / avg) * (1 - x2)), -5.0, 5.0) : 1;

      return ok("Sampled curve from " + p.name + ".", [
        Number(x1.toFixed(2)), Number(y1.toFixed(2)),
        Number(x2.toFixed(2)), Number(y2.toFixed(2))
      ]);
    }
    return fail("Select 2 keyframes on a property to read.");
  }

  function pad6(n) {
    var s = String(Math.floor(n));
    while (s.length < 6) s = "0" + s;
    return s;
  }

  function interpBuildLayerInfo(comp, target) {
    var isStill = false;
    try {
      if (target.source && target.source.mainSource && target.source.mainSource.isStill) isStill = true;
    } catch (eSt) {}
    if (isStill) return null;

    var filePath = "";
    try {
      if (target.source && target.source instanceof FootageItem && target.source.file && target.source.file.exists) {
        filePath = target.source.file.fsName;
      }
    } catch (eFp) {}

    var hasFx = false;
    try {
      var fxP = target.property("ADBE Effect Parade");
      if (fxP && fxP.numProperties > 0) hasFx = true;
    } catch (eFx) {}

    var useAEFrames = !filePath || target.timeRemapEnabled || hasFx || Math.abs(target.stretch - 100) > 0.05;
    var srcFps = comp.frameRate;
    try {
      if (!useAEFrames && target.source && target.source.frameRate > 0) {
        srcFps = target.source.frameRate;
      }
    } catch (eFr) {}

    var spanDur = Math.max(comp.frameDuration, target.outPoint - target.inPoint);
    var totalFrames = Math.max(2, Math.round(spanDur / comp.frameDuration));
    var w = (!useAEFrames && target.source && target.source.width > 0) ? target.source.width : comp.width;
    var h = (!useAEFrames && target.source && target.source.height > 0) ? target.source.height : comp.height;
    var srcStart = useAEFrames ? 0 : Math.max(0, target.inPoint - target.startTime);
    var projectDir = "";
    try {
      if (app.project && app.project.file && app.project.file.exists && app.project.file.parent) {
        projectDir = app.project.file.parent.fsName;
      }
    } catch (ePd) {}

    return {
      layerIndex: target.index,
      layerId: target.id,
      name: target.name,
      path: filePath,
      projectDir: projectDir,
      useAEFrames: useAEFrames,
      srcStart: srcStart,
      srcDur: spanDur,
      srcFps: srcFps,
      compFps: comp.frameRate,
      width: w,
      height: h,
      totalFrames: totalFrames
    };
  }

  function interpGetTargetLayer() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    var target = null;
    for (var i = 0; i < sel.length; i++) {
      if (sel[i].hasVideo && sel[i].width > 0 && sel[i].height > 0) {
        target = sel[i];
        break;
      }
    }
    if (!target) return fail("Select a video or precomp layer in timeline.");
    var info = interpBuildLayerInfo(comp, target);
    if (!info) return fail("Select a video or precomp layer, not a still image.");
    return ok("Clip ready for AI interpolation.", info);
  }

  function interpGetTargetLayers() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    var out = [];
    for (var i = 0; i < sel.length; i++) {
      if (sel[i].hasVideo && sel[i].width > 0 && sel[i].height > 0) {
        var info = interpBuildLayerInfo(comp, sel[i]);
        if (info) out.push(info);
      }
    }
    if (!out.length) return fail("Select one or more video/precomp layers in timeline.");
    return ok("Clips ready.", { layers: out });
  }

  function interpRenderFrameChunk(layerIndex, startIdx, endIdx, outDir) {
    var comp = getActiveComp();
    if (!comp) return fail("No active comp.");
    var lyr = comp.layer(layerIndex);
    if (!lyr || !lyr.hasVideo) return fail("Target layer not found.");

    var fd = comp.frameDuration;
    var maxEnd = lyr.outPoint - fd * 0.05;
    var prevSolo = lyr.solo;
    var toggledSolo = false;
    var rendered = 0;

    try {
      if (comp.numLayers > 1 && !lyr.locked && !prevSolo) {
        lyr.solo = true;
        toggledSolo = true;
      }
      for (var f = startIdx; f <= endIdx; f++) {
        var t = Math.min(maxEnd, lyr.inPoint + (f + 0.25) * fd);
        var outFile = new File(outDir + "/f_" + pad6(f) + ".png");
        comp.saveFrameToPng(t, outFile);
        var ready = waitForPngFile(outFile, 4000);
        if (!ready.exists || ready.length <= 0) {
          return fail("Failed capturing frame " + f);
        }
        rendered++;
      }
      return ok("Rendered frames.", { rendered: rendered });
    } catch (err) {
      return fail("Frame render error: " + err.toString());
    } finally {
      if (toggledSolo) {
        try { lyr.solo = prevSolo; } catch (eS) {}
      }
    }
  }

  function copyStaticPropIfUnkeyed(srcGroup, dstGroup, matchName) {
    try {
      var s = srcGroup.property(matchName);
      var d = dstGroup.property(matchName);
      if (s && d && !s.isTimeVarying && d.canSetValue) {
        d.setValue(s.value);
      }
    } catch (e) {}
  }

  function findOrCreateProjectFolder(parentFolder, name) {
    var parent = parentFolder || app.project.rootFolder;
    for (var i = 1; i <= app.project.numItems; i++) {
      var it = app.project.item(i);
      if (it instanceof FolderItem && it.parentFolder === parent && it.name === name) {
        return it;
      }
    }
    var created = app.project.items.addFolder(name);
    if (parent && parent !== app.project.rootFolder) {
      try { created.parentFolder = parent; } catch (ePf) {}
    }
    return created;
  }

  function getAetherImportBin(subFolderName) {
    try {
      var root = findOrCreateProjectFolder(app.project.rootFolder, "Aether");
      if (!subFolderName) return root;
      return findOrCreateProjectFolder(root, subFolderName);
    } catch (e) {
      return null;
    }
  }

  function importInterpolatedClip(filePath, targetLayerIndex, mult, enableTimeRemap, usedAEFrames, slowmo, targetLayerId) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var f = new File(filePath);
    if (!f.exists) return fail("Interpolated file not found.");

    app.beginUndoGroup("Aether: AI Interpolate (" + mult + "x)");
    try {
      var refBefore = findLayerByIdOrIndex(comp, targetLayerId, targetLayerIndex);
      var io = new ImportOptions(f);
      var footage = app.project.importFile(io);
      var bin = getAetherImportBin("RIFE");
      if (bin) { try { footage.parentFolder = bin; } catch (eBin) {} }
      var newLyr = comp.layers.add(footage);

      var ref = refBefore || ((targetLayerIndex > 0 && targetLayerIndex < comp.numLayers) ? comp.layer(targetLayerIndex + 1) : null);
      if (ref) {
          var targetIn = ref.inPoint;
          var targetOut = ref.outPoint;
          newLyr.startTime = targetIn;
          newLyr.inPoint = targetIn;
          if (slowmo && footage.duration > 0) {
            var slowEnd = targetIn + footage.duration;
            newLyr.outPoint = slowEnd;
            if (slowEnd > comp.duration) {
              try { comp.duration = slowEnd; } catch (eCd) {}
            }
          } else {
            newLyr.outPoint = targetOut;
          }
          if (!usedAEFrames) {
            var sXf = ref.property("ADBE Transform Group");
            var dXf = newLyr.property("ADBE Transform Group");
            copyStaticPropIfUnkeyed(sXf, dXf, "ADBE Anchor Point");
            copyStaticPropIfUnkeyed(sXf, dXf, "ADBE Position");
            copyStaticPropIfUnkeyed(sXf, dXf, "ADBE Scale");
            copyStaticPropIfUnkeyed(sXf, dXf, "ADBE Rotate Z");
            copyStaticPropIfUnkeyed(sXf, dXf, "ADBE Opacity");
          }
          try { if (ref.parent) newLyr.parent = ref.parent; } catch (eP) {}
          newLyr.moveBefore(ref);
          try { if (ref.hasAudio) ref.audioEnabled = false; } catch (eAu) {}
        }

      if (!slowmo && enableTimeRemap && newLyr.canSetTimeRemapEnabled) {
        newLyr.timeRemapEnabled = true;
      }

      var fpsOut = footage.frameRate ? Number(footage.frameRate.toFixed(2)) : Math.round(comp.frameRate * mult);
      return ok("Interpolated " + mult + "x (" + fpsOut + " fps) added to timeline.", {
        fps: fpsOut,
        name: footage.name
      });
    } catch (err) {
      return fail("Import error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function importPassClip(filePath, targetLayerIndex, passLabel, usedAEFrames, targetLayerId) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var f = new File(filePath);
    if (!f.exists) return fail("Generated pass file not found.");

    var tag = passLabel || "Pass";
    app.beginUndoGroup("Aether: AI " + tag);
    try {
      var refBefore = findLayerByIdOrIndex(comp, targetLayerId, targetLayerIndex);
      var io = new ImportOptions(f);
      var footage = app.project.importFile(io);
      var passLower = String(tag || "").toLowerCase();
      var passBin = getAetherImportBin(passLower.indexOf("normal") !== -1 ? "Normal Map" : (passLower.indexOf("depth") !== -1 ? "Depth Map" : tag));
      if (passBin) { try { footage.parentFolder = passBin; } catch (eBin) {} }
      var newLyr = comp.layers.add(footage);

      var ref = refBefore || ((targetLayerIndex > 0 && targetLayerIndex < comp.numLayers) ? comp.layer(targetLayerIndex + 1) : null);
      if (ref) {
          var targetIn = ref.inPoint;
          var targetOut = ref.outPoint;
          newLyr.startTime = targetIn;
          newLyr.inPoint = targetIn;
          newLyr.outPoint = targetOut;
          if (!usedAEFrames) {
            var sXf = ref.property("ADBE Transform Group");
            var dXf = newLyr.property("ADBE Transform Group");
            copyStaticPropIfUnkeyed(sXf, dXf, "ADBE Anchor Point");
            copyStaticPropIfUnkeyed(sXf, dXf, "ADBE Position");
            copyStaticPropIfUnkeyed(sXf, dXf, "ADBE Scale");
            copyStaticPropIfUnkeyed(sXf, dXf, "ADBE Rotate Z");
            copyStaticPropIfUnkeyed(sXf, dXf, "ADBE Opacity");
          }
          try { if (ref.parent) newLyr.parent = ref.parent; } catch (eP) {}
          newLyr.moveBefore(ref);
          try { newLyr.name = ref.name + " · " + tag; } catch (eNm) {}
        }
      return ok(tag + " pass added above layer.", {
        name: footage.name
      });
    } catch (err) {
      return fail("Import pass error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function rotoCaptureFrame(frameOffset) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    var target = null;
    for (var i = 0; i < sel.length; i++) {
      if (sel[i].hasVideo && sel[i].width > 0 && sel[i].height > 0) {
        target = sel[i];
        break;
      }
    }
    if (!target) return fail("Select a video or precomp layer first.");

    var fd = comp.frameDuration > 0 ? comp.frameDuration : (1 / (comp.frameRate || 24));
    var spanDur = Math.max(fd, target.outPoint - target.inPoint);
    var totalFrames = Math.max(1, Math.round(spanDur / fd));
    var maxEnd = target.outPoint - fd * 0.05;
    var snapT = comp.time;
    var fIdx = 0;

    if (typeof frameOffset === "number" && isFinite(frameOffset) && frameOffset >= 0) {
      fIdx = Math.max(0, Math.min(totalFrames - 1, Math.round(frameOffset)));
      snapT = Math.min(maxEnd, target.inPoint + (fIdx + 0.25) * fd);
      try { comp.time = snapT; } catch (eTm) {}
    } else {
      if (snapT < target.inPoint || snapT >= target.outPoint) {
        snapT = target.inPoint + (target.outPoint - target.inPoint) * 0.5;
      }
      fIdx = Math.max(0, Math.min(totalFrames - 1, Math.round((snapT - target.inPoint) / fd)));
    }

    var tmpPath = Folder.temp.fsName + "/aether_roto_preview_" + (new Date().getTime()) + ".png";
    var tmpFile = new File(tmpPath);
    var prevSolo = target.solo;
    var toggledSolo = false;
    try {
      if (comp.numLayers > 1 && !target.locked && !prevSolo) {
        target.solo = true;
        toggledSolo = true;
      }
      comp.saveFrameToPng(snapT, tmpFile);
      var checkFile = waitForPngFile(tmpFile, 4000);
      if (!checkFile.exists || checkFile.length <= 0) return fail("Could not capture frame preview.");

      return ok("Smart Roto frame captured.", {
        path: checkFile.fsName,
        width: comp.width,
        height: comp.height,
        layerName: target.name,
        layerIndex: target.index,
        frameOffset: fIdx,
        totalFrames: totalFrames,
        compFps: comp.frameRate
      });
    } catch (err) {
      return fail("Frame capture error: " + err.toString());
    } finally {
      if (toggledSolo) {
        try { target.solo = prevSolo; } catch (eS) {}
      }
    }
  }

  function importRotoClip(filePath, targetLayerIndex, formatMode, applyTrackMatte) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var f = new File(filePath);
    if (!f.exists) return fail("Smart Roto output file not found.");

    var isLuma = (String(formatMode || "").toLowerCase() === "luma");
    var doMatte = (applyTrackMatte !== false);

    app.beginUndoGroup("Aether: Smart Roto");
    try {
      var ref = null;
      if (targetLayerIndex > 0 && targetLayerIndex <= comp.numLayers) {
        ref = comp.layer(targetLayerIndex);
      }

      var targetName = ref ? (ref.name + (isLuma ? " · Roto Matte" : " · Roto RGBA")) : "";
      var existing = null;
      if (ref && ref.index > 1) {
        try {
          var above = comp.layer(ref.index - 1);
          if (above && (above.name === targetName || above.name.indexOf(" · Roto ") !== -1) && above.source && typeof above.source.replace === "function") {
            existing = above;
          }
        } catch (eEx) {}
      }

      if (existing) {
        existing.source.replace(f);
        if (!isLuma && existing.source.mainSource && typeof AlphaMode !== "undefined") {
          try { existing.source.mainSource.alphaMode = AlphaMode.STRAIGHT; } catch (eAl2) {}
        }
        try { existing.name = targetName; } catch (eNm2) {}
        existing.startTime = ref.inPoint;
        existing.inPoint = ref.inPoint;
        existing.outPoint = ref.outPoint;
        if (doMatte && typeof TrackMatteType !== "undefined") {
          var tmType2 = isLuma ? TrackMatteType.LUMA : TrackMatteType.ALPHA;
          if (typeof ref.setTrackMatte === "function") {
            try { ref.setTrackMatte(existing, tmType2); } catch (eTm3) {}
          } else {
            try { ref.trackMatteType = tmType2; } catch (eTm4) {}
          }
        }
        return ok("Updated Smart Roto layer on timeline.", {
          name: existing.source.name,
          updated: true,
          trackMatte: Boolean(doMatte && ref)
        });
      }

      var io = new ImportOptions(f);
      var footage = app.project.importFile(io);
      var rotoBin = getAetherImportBin("Smart Roto");
      if (rotoBin) { try { footage.parentFolder = rotoBin; } catch (eBin) {} }
      if (!isLuma && footage && footage.mainSource && typeof AlphaMode !== "undefined") {
        try { footage.mainSource.alphaMode = AlphaMode.STRAIGHT; } catch (eAl) {}
      }

      var newLyr = comp.layers.add(footage);
      if (ref) {
        var targetIn = ref.inPoint;
        var targetOut = ref.outPoint;
        newLyr.startTime = targetIn;
        newLyr.inPoint = targetIn;
        newLyr.outPoint = targetOut;
        newLyr.moveBefore(ref);
        try {
          newLyr.name = targetName;
        } catch (eNm) {}

        if (doMatte && typeof TrackMatteType !== "undefined") {
          var tmType = isLuma ? TrackMatteType.LUMA : TrackMatteType.ALPHA;
          if (typeof ref.setTrackMatte === "function") {
            try { ref.setTrackMatte(newLyr, tmType); } catch (eTm1) {}
          } else {
            try { ref.trackMatteType = tmType; } catch (eTm2) {}
          }
        }
      }

      return ok(doMatte ? "Smart Roto applied as Track Matte." : "Smart Roto clip imported.", {
        name: footage.name,
        trackMatte: Boolean(doMatte && ref)
      });
    } catch (err) {
      return fail("Import roto error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function preRenderLayer(preDir, layerIndex, nameHint) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var rq = app.project.renderQueue;
    var isRendering = false;
    try { isRendering = (rq.rendering === true); } catch (e0) {}
    if (isRendering) return fail("After Effects is already rendering.");

    var preFolder = new Folder(preDir);
    if (!preFolder.exists) {
      try { preFolder.create(); } catch (eMk) {}
    }
    if (!preFolder.exists) return fail("Pre-render folder not found: " + preDir);

    var target = null;
    try { target = comp.layer(parseInt(layerIndex, 10)); } catch (eL) { target = null; }
    if (!target || !target.hasVideo) return fail("Target video layer not found.");

    var compDur = comp.duration || 0;
    var fd = comp.frameDuration > 0 ? comp.frameDuration : (1 / (comp.frameRate || 24));
    var dispStart = 0;
    try { dispStart = comp.displayStartTime || 0; } catch (eDs) {}

    var inP = target.inPoint;
    var outP = target.outPoint;
    if (dispStart !== 0 && inP >= dispStart - 1e-6 && (inP > compDur + 1e-6 || outP > compDur + 1e-6)) {
      inP -= dispStart;
      outP -= dispStart;
    }
    inP = Math.max(0, Math.min(compDur, Math.round(inP / fd) * fd));
    outP = Math.max(0, Math.min(compDur, Math.round(outP / fd) * fd));
    var spanDur = outP - inP;
    if (!(spanDur > 0)) return fail("Selected layer has empty duration in composition.");

    // Isolate target layer + track matte + lights/cameras + active adjustment layers above it
    var keep = [target];
    function addKeep(lyr) {
      if (!lyr) return;
      for (var k = 0; k < keep.length; k++) { if (keep[k] === lyr) return; }
      keep.push(lyr);
    }
    var hasMatte = false;
    try { hasMatte = (target.hasTrackMatte === true); } catch (eM1) {}
    if (!hasMatte) {
      try {
        hasMatte = (typeof TrackMatteType !== "undefined") && target.trackMatteType !== TrackMatteType.NO_TRACK_MATTE;
      } catch (eM2) {}
    }
    if (hasMatte && target.index > 1) {
      try { addKeep(comp.layer(target.index - 1)); } catch (eM3) {}
    }
    for (var i = 1; i <= comp.numLayers; i++) {
      var L = comp.layer(i);
      if (!L) continue;
      var isLight = (typeof LightLayer !== "undefined") && (L instanceof LightLayer);
      var isCam = (typeof CameraLayer !== "undefined") && (L instanceof CameraLayer);
      if (isLight || isCam) { addKeep(L); continue; }
      if (L.adjustmentLayer && i < target.index && L.enabled !== false) { addKeep(L); }
    }

    var savedSolo = [];
    for (var s = 1; s <= comp.numLayers; s++) {
      var lay = comp.layer(s);
      if (!lay) continue;
      var rec = { layer: lay, solo: false, audio: true };
      try { rec.solo = (lay.solo === true); } catch (eS1) {}
      try { rec.audio = (lay.audioEnabled !== false); } catch (eS2) {}
      savedSolo.push(rec);
      var inSet = false;
      for (var k2 = 0; k2 < keep.length; k2++) { if (keep[k2] === lay) { inSet = true; break; } }
      try { lay.solo = inSet; } catch (eS3) {}
      if (!inSet) {
        try { lay.audioEnabled = false; } catch (eS4) {}
      }
    }

    var item = null;
    try {
      item = rq.items.add(comp);
      try { item.timeSpanStart = inP; } catch (eTs) {}
      try { item.timeSpanDuration = spanDur; } catch (eTd) {}

      var om = item.outputModule(1);
      var discovered = null;
      try {
        if (om.templates) {
          discovered = [];
          for (var dt = 0; dt < om.templates.length; dt++) {
            if (om.templates[dt]) discovered.push(String(om.templates[dt]));
          }
        }
      } catch (eDisc) {}
      function hasTpl(name) {
        if (!discovered) return true;
        for (var h = 0; h < discovered.length; h++) { if (discovered[h] === name) return true; }
        return false;
      }

      var template = "";
      var extGuess = "mov";
      var ladder = [
        ["Apple ProRes 4444", "mov"],
        ["Lossless", "avi"],
        ["Apple ProRes 422 HQ", "mov"],
        ["Apple ProRes 422", "mov"],
        ["H.264", "mp4"]
      ];
      for (var li = 0; li < ladder.length && !template; li++) {
        if (!hasTpl(ladder[li][0])) continue;
        try {
          om.applyTemplate(ladder[li][0]);
          template = ladder[li][0];
          extGuess = ladder[li][1];
        } catch (eTpl) { template = ""; }
      }
      if (!template) {
        try { om.format = "QuickTime"; template = "QuickTime"; extGuess = "mov"; } catch (eQt) {}
      }

      var safeTag = String(nameHint || target.name || "Layer").replace(/[^a-zA-Z0-9._-]+/g, "_");
      var outFile = new File(preFolder.fsName + "/PreRender_" + safeTag + "_" + (new Date()).getTime() + "." + extGuess);
      om.file = outFile;

      var shown = false;
      try { rq.showWindow(true); shown = true; } catch (eSw) {}
      try {
        rq.render();
      } finally {
        if (shown) { try { rq.showWindow(false); } catch (eHw) {} }
      }

      var finalFile = om.file && om.file.exists ? om.file : outFile;
      if (!finalFile || !finalFile.exists || finalFile.length <= 0) {
        return fail("AE pre-render produced no output file.");
      }

      return ok("Pre-rendered layer.", {
        path: finalFile.fsName,
        dur: spanDur,
        fps: comp.frameRate,
        width: comp.width,
        height: comp.height
      });
    } catch (err) {
      return fail("Pre-render error: " + err.toString());
    } finally {
      try { if (item) item.remove(); } catch (eRm) {}
      for (var r = 0; r < savedSolo.length; r++) {
        try { savedSolo[r].layer.solo = savedSolo[r].solo; } catch (eR1) {}
        try { savedSolo[r].layer.audioEnabled = savedSolo[r].audio; } catch (eR2) {}
      }
    }
  }

  // =========================================================================
  // 3. AUDIO TAB (BEAT MARKERS + VOCAL ISOLATION IMPORT)
  // =========================================================================

  function findAudioLayer(comp) {
    var sel = comp.selectedLayers;
    for (var i = 0; i < sel.length; i++) {
      if (sel[i].hasAudio) return sel[i];
    }
    for (var j = 1; j <= comp.numLayers; j++) {
      if (comp.layer(j).hasAudio) return comp.layer(j);
    }
    return null;
  }

  function getSelectedAudioInfo() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var lyr = findAudioLayer(comp);
    if (!lyr) return fail("No audio layer found in composition.");

    var filePath = "";
    try {
      if (lyr.source && lyr.source.file) filePath = lyr.source.file.fsName;
    } catch (e) {}

    return ok("Audio layer ready.", {
      name: lyr.name,
      path: filePath,
      layerIndex: lyr.index,
      inPoint: lyr.inPoint,
      outPoint: lyr.outPoint,
      startTime: lyr.startTime
    });
  }

  function addBeatMarkers(times) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var lyr = findAudioLayer(comp);
    if (!lyr) return fail("Select an audio layer.");
    if (!times || !times.length) return fail("No beats detected.");

    app.beginUndoGroup("Aether: Add Beat Markers");
    try {
      var mProp = lyr.property("ADBE Marker");
      var added = 0;
      for (var i = 0; i < times.length; i++) {
        var compT = lyr.startTime + times[i];
        if (compT >= lyr.inPoint && compT <= lyr.outPoint) {
          mProp.setValueAtTime(compT, new MarkerValue("Beat"));
          added++;
        }
      }
      return ok("Added " + added + " beat marker(s) to " + lyr.name + ".");
    } catch (err) {
      return fail("Marker error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function addBeatMarkersNative(sensitivity) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var lyr = findAudioLayer(comp);
    if (!lyr) return fail("Select an audio layer.");

    var cmdId = app.findMenuCommandId("Convert Audio to Keyframes");
    if (!cmdId) return fail("AE command 'Convert Audio to Keyframes' not found.");

    var prevSel = [];
    for (var s = 0; s < comp.selectedLayers.length; s++) prevSel.push(comp.selectedLayers[s]);
    var wasLocked = lyr.locked;
    var wasAudio = lyr.audioEnabled;
    var ampLayer = null;

    app.beginUndoGroup("Aether: Native Beat Markers");
    try {
      if (wasLocked) lyr.locked = false;
      if (!wasAudio) lyr.audioEnabled = true;

      for (var i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
      lyr.selected = true;
      try { comp.openInViewer(); } catch (eV) {}
      app.executeCommand(cmdId);

      // AE places the newly generated Audio Amplitude layer at index 1
      var cand = comp.layer(1);
      if (cand && cand !== lyr && cand.property("ADBE Effect Parade")) {
        var fxCand = cand.property("ADBE Effect Parade");
        if (fxCand.property("Both Channels") || fxCand.numProperties >= 3) {
          ampLayer = cand;
        }
      }
      if (!ampLayer) ampLayer = comp.layer("Audio Amplitude");
      if (!ampLayer) return fail("Could not generate Audio Amplitude layer.");

      var fxParade = ampLayer.property("ADBE Effect Parade");
      var bothEffect = fxParade.property("Both Channels") || fxParade.property(3);
      if (!bothEffect) return fail("Both Channels slider missing on Audio Amplitude.");
      var both = bothEffect.property("ADBE Slider Control-0001");
      var n = both.numKeys;
      if (n < 3) return fail("No amplitude keyframes generated.");

      var times = [];
      var vals = [];
      var globalMax = 0;
      for (var k = 1; k <= n; k++) {
        var kt = both.keyTime(k);
        if (kt < lyr.inPoint - 0.0001 || kt > lyr.outPoint + 0.0001) continue;
        var kv = both.keyValue(k);
        times.push(kt);
        vals.push(kv);
        if (kv > globalMax) globalMax = kv;
      }

      if (globalMax <= 0.0001 || vals.length < 3) {
        return fail("Audio layer contains no audible transients.");
      }

      // Local adaptive peak & transient onset analysis
      var sens = clamp(Number(sensitivity) || 65, 10, 100) / 100;
      var winFrames = Math.max(4, Math.round(0.35 / comp.frameDuration));
      var ratio = 1.65 - sens * 0.55;
      var riseFrac = 0.28 - sens * 0.20;
      var minGap = 0.28 - sens * 0.14;
      var noiseFloor = globalMax * (0.12 - sens * 0.08);

      // Prefix sums for O(1) sliding local mean
      var prefix = [0];
      for (var p = 0; p < vals.length; p++) {
        prefix.push(prefix[p] + vals[p]);
      }

      var mProp = lyr.property("ADBE Marker");
      for (var mk = mProp.numKeys; mk >= 1; mk--) {
        try {
          if (mProp.keyValue(mk).comment === "Beat") mProp.removeKey(mk);
        } catch (eMk) {}
      }

      var lastT = -999;
      var added = 0;
      var beatOffsets = [];

      for (var j = 1; j < vals.length - 1; j++) {
        var val = vals[j];
        if (val <= noiseFloor) continue;
        if (val < vals[j - 1] || val < vals[j + 1]) continue;

        var lo = Math.max(0, j - winFrames);
        var hi = Math.min(vals.length - 1, j + winFrames);
        var localMean = (prefix[hi + 1] - prefix[lo]) / (hi - lo + 1);

        var prevFloor = Math.min(vals[j - 1], vals[Math.max(0, j - 2)]);
        var rise = val - prevFloor;
        var t = times[j];

        if (val >= localMean * ratio && rise >= localMean * riseFrac && (t - lastT) >= minGap) {
          mProp.setValueAtTime(t, new MarkerValue("Beat"));
          lastT = t;
          added++;
          beatOffsets.push(Number((t - lyr.startTime).toFixed(3)));
        }
      }

      return ok("Added " + added + " beat marker(s) to " + lyr.name + ".", {
        added: added,
        beats: beatOffsets,
        duration: Number((lyr.outPoint - lyr.inPoint).toFixed(3)),
        layerName: lyr.name
      });
    } catch (err) {
      return fail("Native beat error: " + err.toString());
    } finally {
      if (ampLayer) try { ampLayer.remove(); } catch (eRm) {}
      try { if (lyr.audioEnabled !== wasAudio) lyr.audioEnabled = wasAudio; } catch (eAu) {}
      try { lyr.locked = wasLocked; } catch (eLk) {}
      try {
        for (var d = 1; d <= comp.numLayers; d++) comp.layer(d).selected = false;
        for (var r = 0; r < prevSel.length; r++) {
          if (prevSel[r]) prevSel[r].selected = true;
        }
      } catch (eSel) {}
      app.endUndoGroup();
    }
  }

  function layerHasMarkerComment(layer, comment) {
    try {
      var m = layer.property("ADBE Marker");
      if (!m || m.numKeys === 0) return false;
      if (!comment) return true;
      for (var i = 1; i <= m.numKeys; i++) {
        if (m.keyValue(i).comment === comment) return true;
      }
    } catch (e) {}
    return false;
  }

  function findBeatMarkerInfo(comp) {
    var sourceLayer = null;
    var i, j, m;
    var sel = comp.selectedLayers;

    // 1. Prefer a selected audio layer that actually holds "Beat" markers
    for (i = 0; i < sel.length; i++) {
      if (sel[i].hasAudio && layerHasMarkerComment(sel[i], "Beat")) { sourceLayer = sel[i]; break; }
    }
    // 2. Otherwise any audio layer in the comp with "Beat" markers
    if (!sourceLayer) {
      for (j = 1; j <= comp.numLayers; j++) {
        if (comp.layer(j).hasAudio && layerHasMarkerComment(comp.layer(j), "Beat")) { sourceLayer = comp.layer(j); break; }
      }
    }
    // 3. Otherwise any layer with "Beat" markers
    if (!sourceLayer) {
      for (j = 1; j <= comp.numLayers; j++) {
        if (layerHasMarkerComment(comp.layer(j), "Beat")) { sourceLayer = comp.layer(j); break; }
      }
    }
    // 4. Otherwise check comp markers
    if (!sourceLayer && comp.markerProperty && comp.markerProperty.numKeys > 0) {
      var compTimes = [];
      for (var c = 1; c <= comp.markerProperty.numKeys; c++) compTimes.push(comp.markerProperty.keyTime(c));
      compTimes.sort(function (a, b) { return a - b; });
      return { sourceLayer: null, times: compTimes };
    }
    // 5. Fallback: any audio layer with any markers
    if (!sourceLayer) {
      for (j = 1; j <= comp.numLayers; j++) {
        if (comp.layer(j).hasAudio && layerHasMarkerComment(comp.layer(j), null)) { sourceLayer = comp.layer(j); break; }
      }
    }

    var times = [];
    if (sourceLayer) {
      m = sourceLayer.property("ADBE Marker");
      var onlyBeats = layerHasMarkerComment(sourceLayer, "Beat");
      for (var k = 1; k <= m.numKeys; k++) {
        if (!onlyBeats || m.keyValue(k).comment === "Beat") {
          times.push(m.keyTime(k));
        }
      }
    }
    times.sort(function (a, b) { return a - b; });
    return { sourceLayer: sourceLayer, times: times };
  }

  function snapLayersToBeats() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select layers to snap.");
    var info = findBeatMarkerInfo(comp);
    var beats = info.times;
    if (!beats.length) return fail("No beat markers found. Click ADD MARKERS first.");

    var targets = [];
    for (var s = 0; s < sel.length; s++) {
      if (info.sourceLayer && sel[s] === info.sourceLayer) continue;
      if (!sel[s].locked) targets.push(sel[s]);
    }
    if (!targets.length) {
      if (sel.length === 1 && info.sourceLayer && sel[0] === info.sourceLayer) {
        return fail("Select target layer(s) to snap to beat markers.");
      }
      return fail("No unlocked target layers selected.");
    }

    app.beginUndoGroup("Aether: Snap Layers to Beats");
    try {
      for (var i = 0; i < targets.length; i++) {
        var lyr = targets[i];
        var best = beats[0];
        var bestD = Math.abs(lyr.inPoint - best);
        for (var b = 1; b < beats.length; b++) {
          var d = Math.abs(lyr.inPoint - beats[b]);
          if (d < bestD) { bestD = d; best = beats[b]; }
        }
        lyr.startTime += (best - lyr.inPoint);
      }
      return ok("Snapped " + targets.length + " layer(s) to nearest beat.");
    } catch (err) {
      return fail("Snap error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function sequenceLayersToBeats() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (sel.length < 2) return fail("Select 2+ layers to sequence on beats.");
    var info = findBeatMarkerInfo(comp);
    var beats = info.times;
    if (beats.length < 2) return fail("Need at least 2 beat markers.");

    var targets = [];
    for (var s = 0; s < sel.length; s++) {
      if (info.sourceLayer && sel[s] === info.sourceLayer) continue;
      if (!sel[s].locked) targets.push(sel[s]);
    }
    if (targets.length < 2) return fail("Select 2+ target layers (excluding audio track).");

    app.beginUndoGroup("Aether: Sequence Layers to Beats");
    try {
      var count = Math.min(targets.length, beats.length - 1);
      for (var i = 0; i < count; i++) {
        var lyr = targets[i];
        var bIn = beats[i];
        var bOut = beats[i + 1];
        lyr.startTime += (bIn - lyr.inPoint);
        lyr.inPoint = bIn;
        lyr.outPoint = bOut;
      }
      return ok("Sequenced " + count + " layer(s) across beats.");
    } catch (err) {
      return fail("Seq beats error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function importIsolatedAudio(filePath, targetLayerIndex) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var f = new File(filePath);
    if (!f.exists) return fail("Isolated WAV file not found.");

    app.beginUndoGroup("Aether: Import Isolated Vocals");
    try {
      var io = new ImportOptions(f);
      var footage = app.project.importFile(io);
      var audioBin = getAetherImportBin("Audio");
      if (audioBin) { try { footage.parentFolder = audioBin; } catch (eBin) {} }
      var newLyr = comp.layers.add(footage);
      if (targetLayerIndex > 0 && targetLayerIndex < comp.numLayers) {
        var ref = comp.layer(targetLayerIndex + 1); // shifted by 1 after add
        if (ref) {
          newLyr.startTime = ref.startTime;
          newLyr.inPoint = ref.inPoint;
          newLyr.outPoint = ref.outPoint;
          newLyr.moveBefore(ref);
        }
      }
      return ok("Imported " + footage.name + " to timeline.");
    } catch (err) {
      return fail("Import error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  // =========================================================================
  // 4. PROJECT TAB & ASSET LIBRARY
  // =========================================================================

  function trimCompToLayers() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    if (comp.numLayers === 0) return fail("Composition has no layers.");

    var targetLayers = [];
    if (comp.selectedLayers.length > 0) {
      targetLayers = comp.selectedLayers;
    } else {
      for (var i = 1; i <= comp.numLayers; i++) targetLayers.push(comp.layer(i));
    }

    var span = getSpanOfLayers(targetLayers, comp, true, true);
    if (span.duration <= 0) return fail("Invalid layer time span.");

    app.beginUndoGroup("Aether: Trim Comp to Layers");
    try {
      if (Math.abs(span.minIn) > 1e-5) {
        for (var j = 1; j <= comp.numLayers; j++) {
          var lyr = comp.layer(j);
          var wasLocked = lyr.locked;
          if (wasLocked) lyr.locked = false;
          lyr.startTime -= span.minIn;
          if (wasLocked) lyr.locked = true;
        }
      }

      var newDur = clamp(Math.max(span.duration, comp.frameDuration), comp.frameDuration, 10800);
      comp.workAreaStart = 0;
      if (comp.workAreaDuration > newDur) comp.workAreaDuration = newDur;
      comp.duration = newDur;
      comp.workAreaStart = 0;
      comp.workAreaDuration = comp.duration;
      comp.time = 0;

      return ok("Fitted comp to " + comp.duration.toFixed(2) + "s.");
    } catch (err) {
      return fail("Trim error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function compBgToHex(comp) {
    try {
      var c = comp.bgColor;
      var toHex = function (v) {
        var n = clamp(Math.round((Number(v) || 0) * 255), 0, 255);
        var s = n.toString(16);
        return s.length < 2 ? ("0" + s) : s;
      };
      return "#" + toHex(c[0]) + toHex(c[1]) + toHex(c[2]);
    } catch (e) {
      return "#000000";
    }
  }

  function readCompFxCounts(comp) {
    var totalFx = 0, enabledFx = 0;
    try {
      for (var i = 1; i <= comp.numLayers; i++) {
        var fxParade = comp.layer(i).property("ADBE Effect Parade");
        if (!fxParade || fxParade.numProperties <= 0) continue;
        for (var e = 1; e <= fxParade.numProperties; e++) {
          totalFx++;
          try {
            if (fxParade.property(e).enabled) enabledFx++;
          } catch (eEn) {}
        }
      }
    } catch (eAll) {}
    return { total: totalFx, enabled: enabledFx, disabled: (totalFx > 0 && enabledFx === 0) };
  }

  function countProjectLayers() {
    var total = 0;
    try {
      var proj = app.project;
      if (!proj || !proj.numItems) return 0;
      for (var i = 1; i <= proj.numItems; i++) {
        var it = proj.item(i);
        if (it && (it instanceof CompItem)) {
          total += (it.numLayers || 0);
        }
      }
    } catch (e) {}
    return total;
  }

  function readCompPayload(comp) {
    var rf = 1;
    var cid = 0;
    try { cid = comp.id || 0; } catch (eId) {}
    try {
      if (comp.resolutionFactor && comp.resolutionFactor.length) {
        rf = Number(comp.resolutionFactor[0]) || 1;
      }
    } catch (eR) {}
    var fxStats = readCompFxCounts(comp);
    return {
      id: cid,
      name: comp.name,
      width: comp.width,
      height: comp.height,
      fps: Number(comp.frameRate.toFixed(3)),
      duration: comp.duration.toFixed(2),
      layers: comp.numLayers,
      projLayers: countProjectLayers(),
      resFactor: clamp(Math.round(rf), 1, 4),
      fxTotal: fxStats.total,
      fxEnabled: fxStats.enabled,
      fxDisabled: fxStats.disabled,
      motionBlur: Boolean(comp.motionBlur),
      bgColor: compBgToHex(comp)
    };
  }

  function getCompWatch() {
    var comp = getActiveComp();
    var pTotal = countProjectLayers();
    if (!comp) return ok("No active composition.", { active: false, projLayers: pTotal });
    var cid = 0;
    try { cid = comp.id || 0; } catch (eId) {}
    return ok("ok", {
      active: true,
      id: cid,
      name: comp.name,
      layers: comp.numLayers,
      projLayers: pTotal,
      width: comp.width,
      height: comp.height,
      fps: Number(comp.frameRate.toFixed(3)),
      duration: comp.duration.toFixed(2),
      motionBlur: Boolean(comp.motionBlur),
      bgColor: compBgToHex(comp)
    });
  }

  function getCompInfo() {
    var comp = getActiveComp();
    if (!comp) return fail("No active composition.");
    return ok("Comp refreshed.", readCompPayload(comp));
  }

  function toggleCompEffects(enableFlag) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition first.");
    var stats = readCompFxCounts(comp);
    if (stats.total === 0) {
      return fail("No effects found on layers in this composition.");
    }
    var targetState = (enableFlag === true || enableFlag === false) ? enableFlag : stats.disabled;
    app.beginUndoGroup(targetState ? "Aether: Enable All FX" : "Aether: Disable All FX");
    try {
      var changed = 0;
      for (var i = 1; i <= comp.numLayers; i++) {
        var lyr = comp.layer(i);
        var fxParade = lyr.property("ADBE Effect Parade");
        if (!fxParade || fxParade.numProperties <= 0) continue;
        var wasLocked = lyr.locked;
        if (wasLocked) lyr.locked = false;
        try {
          for (var e = 1; e <= fxParade.numProperties; e++) {
            var fx = fxParade.property(e);
            if (fx && fx.canSetEnabled !== false) {
              fx.enabled = targetState;
              changed++;
            }
          }
        } finally {
          if (wasLocked) lyr.locked = true;
        }
      }
      var payload = readCompPayload(comp);
      return ok((targetState ? "Enabled " : "Disabled ") + changed + " effect(s).", payload);
    } catch (err) {
      return fail("Toggle FX error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function compCaptureFrame() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var snapT = comp.time;
    var tmpPath = Folder.temp.fsName + "/aether_comp_preview_" + (new Date().getTime()) + ".png";
    var tmpFile = new File(tmpPath);
    try {
      comp.saveFrameToPng(snapT, tmpFile);
      var checkFile = waitForPngFile(tmpFile, 4000);
      if (!checkFile.exists || checkFile.length <= 0) return fail("Could not capture composition preview.");

      var snapLayers = [];
      for (var i = 1; i <= comp.numLayers; i++) {
        var lyr = comp.layer(i);
        if (!lyr || lyr.locked || lyr.nullLayer || lyr.parent) continue;
        if ((lyr instanceof CameraLayer) || (lyr instanceof LightLayer) || (lyr instanceof TextLayer) || (lyr instanceof ShapeLayer)) continue;
        var sr = getLayerSourceSize(lyr, snapT);
        if (!sr || sr.width <= 0 || sr.height <= 0) continue;
        var p0 = localPointToComp(lyr, 0, 0, snapT);
        var px = localPointToComp(lyr, 1, 0, snapT);
        var py = localPointToComp(lyr, 0, 1, snapT);
        snapLayers.push({
          index: lyr.index,
          name: lyr.name,
          left: sr.left,
          top: sr.top,
          w: sr.width,
          h: sr.height,
          p0x: p0[0], p0y: p0[1],
          ax: px[0] - p0[0], ay: px[1] - p0[1],
          bx: py[0] - p0[0], by: py[1] - p0[1]
        });
      }

      return ok("Composition frame captured.", {
        path: checkFile.fsName,
        width: comp.width,
        height: comp.height,
        compName: comp.name,
        snapLayers: snapLayers
      });
    } catch (err) {
      return fail("Comp capture error: " + err.toString());
    }
  }

  function centerCompSubject(subjectJson) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var subj = parseSubjectArg(subjectJson);
    if (!subj) return fail("Invalid subject lock coordinates.");

    app.beginUndoGroup("Aether: Center Locked Subject");
    try {
      var t = comp.time;
      var count = 0;
      for (var i = 1; i <= comp.numLayers; i++) {
        var fl = comp.layer(i);
        if (!fl || fl.locked || fl.nullLayer || fl.parent) continue;
        if ((fl instanceof CameraLayer) || (fl instanceof LightLayer) || (fl instanceof TextLayer) || (fl instanceof ShapeLayer)) continue;
        if (resolveSubjectTarget(subj, fl) && centerLayerToCompTarget(fl, comp, subj, t)) {
          count++;
        }
      }
      return ok("Locked subject centered on " + count + " layer(s).", readCompPayload(comp));
    } catch (err) {
      return fail("Subject center error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function updateCompSettings(nameStr, widthVal, heightVal, fpsVal, durVal, resFactorVal, motionBlurVal, bgHexVal, autoFitFootage, subjectJson) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition first.");

    var subj = parseSubjectArg(subjectJson);

    app.beginUndoGroup("Aether: Update Comp Settings");
    try {
      var oldW = comp.width;
      var oldH = comp.height;

      if (typeof nameStr === "string") {
        var trimmedName = nameStr.replace(/^\s+|\s+$/g, "");
        if (trimmedName.length > 0 && trimmedName !== comp.name) {
          comp.name = trimmedName;
        }
      }

      if (widthVal !== null && widthVal !== undefined && widthVal !== "") {
        var nw = Number(widthVal);
        if (!isNaN(nw) && isFinite(nw) && nw > 0) {
          comp.width = clamp(Math.round(nw), 4, 30000);
        }
      }

      if (heightVal !== null && heightVal !== undefined && heightVal !== "") {
        var nh = Number(heightVal);
        if (!isNaN(nh) && isFinite(nh) && nh > 0) {
          comp.height = clamp(Math.round(nh), 4, 30000);
        }
      }

      if (fpsVal !== null && fpsVal !== undefined && fpsVal !== "") {
        var nfps = Number(fpsVal);
        if (!isNaN(nfps) && isFinite(nfps) && nfps > 0) {
          comp.frameRate = clamp(nfps, 1, 999);
        }
      }

      if (durVal !== null && durVal !== undefined && durVal !== "") {
        var ndur = Number(durVal);
        if (!isNaN(ndur) && isFinite(ndur) && ndur > 0) {
          var oldDur = comp.duration;
          var fDur = comp.frameDuration > 0 ? comp.frameDuration : (1 / Math.max(1, comp.frameRate));
          var targetDur = clamp(ndur, fDur, 10800);
          var wasFullWA = comp.workAreaStart <= fDur && Math.abs(comp.workAreaDuration - oldDur) <= (fDur * 2.5);
          if (targetDur < oldDur) {
            if (comp.workAreaStart >= targetDur - fDur) comp.workAreaStart = 0;
            var maxWA = Math.max(fDur, targetDur - comp.workAreaStart);
            if (comp.workAreaDuration > maxWA) comp.workAreaDuration = maxWA;
          }
          comp.duration = targetDur;
          if (wasFullWA) {
            comp.workAreaStart = 0;
            comp.workAreaDuration = comp.duration;
          }
        }
      }

      if (resFactorVal !== null && resFactorVal !== undefined && resFactorVal !== "") {
        var nrf = Number(resFactorVal);
        if (!isNaN(nrf) && isFinite(nrf) && nrf >= 1) {
          nrf = clamp(Math.round(nrf), 1, 4);
          comp.resolutionFactor = [nrf, nrf];
        }
      }

      if (motionBlurVal === true || motionBlurVal === false) {
        comp.motionBlur = motionBlurVal;
      }

      if (typeof bgHexVal === "string" && /^#?[0-9a-fA-F]{6}$/.test(bgHexVal)) {
        var hx = bgHexVal.charAt(0) === "#" ? bgHexVal.substr(1) : bgHexVal;
        comp.bgColor = [
          parseInt(hx.substr(0, 2), 16) / 255,
          parseInt(hx.substr(2, 2), 16) / 255,
          parseInt(hx.substr(4, 2), 16) / 255
        ];
      }

      var fittedCount = 0;
      var dimChanged = (comp.width !== oldW || comp.height !== oldH);
      var tNow = comp.time;
      if (autoFitFootage === true || dimChanged) {
        for (var fi = 1; fi <= comp.numLayers; fi++) {
          var fl = comp.layer(fi);
          if (!fl || fl.locked || fl.nullLayer || fl.parent) continue;
          if ((fl instanceof CameraLayer) || (fl instanceof LightLayer) || (fl instanceof TextLayer) || (fl instanceof ShapeLayer)) continue;
          var scProp = null;
          try { scProp = fl.property("ADBE Transform Group").property("ADBE Scale"); } catch (eSc) {}
          if (scProp && scProp.numKeys > 0 && dimChanged && oldW > 0 && oldH > 0) {
            // Never distort or stretch: uniformly scale keyframes proportionally
            var uRatio = Math.max(comp.width / oldW, comp.height / oldH);
            for (var sk = 1; sk <= scProp.numKeys; sk++) {
              var sv = scProp.keyValue(sk);
              scProp.setValueAtKey(sk, fl.threeDLayer && sv.length >= 3 ? [sv[0] * uRatio, sv[1] * uRatio, sv[2]] : [sv[0] * uRatio, sv[1] * uRatio]);
            }
            if (subj) {
              centerLayerToCompTarget(fl, comp, subj, tNow);
            } else {
              var rx = comp.width / oldW, ry = comp.height / oldH;
              var posProp = fl.property("ADBE Transform Group").property("ADBE Position");
              if (posProp.dimensionsSeparated) {
                var p0 = fl.property("ADBE Transform Group").property("ADBE Position_0");
                var p1 = fl.property("ADBE Transform Group").property("ADBE Position_1");
                if (p0.numKeys > 0) {
                  for (var pk0 = 1; pk0 <= p0.numKeys; pk0++) p0.setValueAtKey(pk0, comp.width * 0.5 + (p0.keyValue(pk0) - oldW * 0.5) * uRatio);
                } else p0.setValue(comp.width * 0.5 + (p0.value - oldW * 0.5) * uRatio);
                if (p1.numKeys > 0) {
                  for (var pk1 = 1; pk1 <= p1.numKeys; pk1++) p1.setValueAtKey(pk1, comp.height * 0.5 + (p1.keyValue(pk1) - oldH * 0.5) * uRatio);
                } else p1.setValue(comp.height * 0.5 + (p1.value - oldH * 0.5) * uRatio);
              } else if (posProp.numKeys > 0) {
                for (var pk = 1; pk <= posProp.numKeys; pk++) {
                  var pv = posProp.keyValue(pk);
                  posProp.setValueAtKey(pk, pv.length >= 3
                    ? [comp.width * 0.5 + (pv[0] - oldW * 0.5) * uRatio, comp.height * 0.5 + (pv[1] - oldH * 0.5) * uRatio, pv[2]]
                    : [comp.width * 0.5 + (pv[0] - oldW * 0.5) * uRatio, comp.height * 0.5 + (pv[1] - oldH * 0.5) * uRatio]);
                }
              } else {
                var pv0 = posProp.value;
                posProp.setValue(pv0.length >= 3
                  ? [comp.width * 0.5 + (pv0[0] - oldW * 0.5) * uRatio, comp.height * 0.5 + (pv0[1] - oldH * 0.5) * uRatio, pv0[2]]
                  : [comp.width * 0.5 + (pv0[0] - oldW * 0.5) * uRatio, comp.height * 0.5 + (pv0[1] - oldH * 0.5) * uRatio]);
              }
            }
            fittedCount++;
          } else {
            if (fitSingleLayerToComp(fl, comp, false, tNow, subj)) fittedCount++;
          }
        }
      } else if (subj) {
        // Any other composition change while subject is locked keeps the locked subject centered
        for (var si = 1; si <= comp.numLayers; si++) {
          var sl = comp.layer(si);
          if (!sl || sl.locked || sl.nullLayer || sl.parent) continue;
          if ((sl instanceof CameraLayer) || (sl instanceof LightLayer) || (sl instanceof TextLayer) || (sl instanceof ShapeLayer)) continue;
          if (resolveSubjectTarget(subj, sl) && centerLayerToCompTarget(sl, comp, subj, tNow)) fittedCount++;
        }
      }

      var p = readCompPayload(comp);
      var fitSuffix = fittedCount > 0 ? (" · Fitted " + fittedCount + " footage(s)") : "";
      return ok("Comp updated: " + p.width + "×" + p.height + " · " + p.fps + "fps · " + p.duration + "s" + fitSuffix, p);
    } catch (err) {
      return fail("Comp update error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function getOrCreateFolder(name) {
    for (var i = 1; i <= app.project.numItems; i++) {
      var it = app.project.item(i);
      if (it instanceof FolderItem && it.parentFolder === app.project.rootFolder && it.name === name) {
        return it;
      }
    }
    return app.project.items.addFolder(name);
  }

  function isStillImageFootage(item) {
    if (!(item instanceof FootageItem)) return false;
    try {
      if (item.mainSource && item.mainSource instanceof SolidSource) return false;
      if (item.mainSource && item.mainSource.isStill === true) return true;
    } catch (e1) {}
    try {
      if (item.file && item.file.name) {
        if (/\.(png|jpe?g|webp|bmp|tiff?|psd|ai|eps|svg|tga|exr|hdr|dng|ico)$/i.test(item.file.name)) {
          if (item.duration === 0 && !item.hasAudio) return true;
        }
      }
    } catch (e2) {}
    return false;
  }

  function organizeProject() {
    if (!app.project || app.project.numItems === 0) return fail("Project is empty.");

    app.beginUndoGroup("Aether: Organize Project");
    try {
      var catFolders = {};
      var createdNames = [];
      function ensureCat(name) {
        if (!catFolders[name]) {
          catFolders[name] = getOrCreateFolder(name);
          createdNames.push(name);
        }
        return catFolders[name];
      }

      var moved = 0;
      var rootItems = [];
      for (var i = 1; i <= app.project.numItems; i++) {
        var it = app.project.item(i);
        if (it.parentFolder === app.project.rootFolder && !(it instanceof FolderItem)) {
          rootItems.push(it);
        }
      }

      for (var j = 0; j < rootItems.length; j++) {
        var item = rootItems[j];
        if (item instanceof CompItem) {
          item.parentFolder = ensureCat("01_Comps");
          moved++;
        } else if (item instanceof FootageItem) {
          if (item.mainSource instanceof SolidSource) {
            item.parentFolder = ensureCat("05_Solids");
          } else if (item.hasAudio && !item.hasVideo) {
            item.parentFolder = ensureCat("03_Audio");
          } else if (isStillImageFootage(item)) {
            item.parentFolder = ensureCat("04_Images");
          } else {
            item.parentFolder = ensureCat("02_Footage");
          }
          moved++;
        }
      }

      // Remove any empty Aether organizer folders (keeps project panel synchronized with live contents)
      var managedNames = {
        "01_Comps": 1, "02_Footage": 1, "03_Audio": 1,
        "04_Images": 1, "04_Solids": 1, "05_Solids": 1
      };
      var removedEmpty = 0;
      for (var k = app.project.numItems; k >= 1; k--) {
        var fld = app.project.item(k);
        if (fld instanceof FolderItem && fld.parentFolder === app.project.rootFolder && managedNames[fld.name] && fld.numItems === 0) {
          try { fld.remove(); removedEmpty++; } catch (eRm) {}
        }
      }

      if (moved === 0 && removedEmpty > 0) {
        return ok("Removed " + removedEmpty + " empty organizer folder(s).");
      }
      if (moved === 0) {
        return ok("All project items already organized.");
      }
      var summary = "Organized " + moved + " item(s) (" + createdNames.join(", ") + ")";
      if (removedEmpty > 0) summary += " · pruned " + removedEmpty + " empty folder(s)";
      return ok(summary + ".");
    } catch (err) {
      return fail("Organize error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function removeUnusedFootage() {
    if (!app.project) return fail("No project open.");
    app.beginUndoGroup("Aether: Remove Unused Footage");
    try {
      var count = app.project.removeUnusedFootage();
      return ok("Removed " + count + " unused item(s).");
    } catch (err) {
      return fail("Cleanup error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function clearAECache() {
    try {
      // app.purge(PurgeTarget.ALL_CACHES) clears RAM only.
      // executeCommand(10200) = Edit > Purge > All Memory & Disk Cache...
      // It opens AE's native confirmation dialog so the user confirms.
      app.executeCommand(10200);
      return ok("AE cache purge dialog opened.");
    } catch (err) {
      return fail("Cache clear error: " + err.toString());
    }
  }

  function sendToRenderQueue() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    app.beginUndoGroup("Aether: Queue Render");
    try {
      var rqi = app.project.renderQueue.items.add(comp);
      rqi.timeSpanStart = comp.workAreaStart;
      rqi.timeSpanDuration = comp.workAreaDuration;
      return ok('Queued "' + comp.name + '" in Render Queue.');
    } catch (err) {
      return fail("Render Queue error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function getProjectBaseDir() {
    try {
      if (app.project && app.project.file && app.project.file.exists) {
        return ok("Project dir.", { dir: app.project.file.parent.fsName });
      }
    } catch (e) {}
    return ok("Unsaved project.", { dir: "" });
  }

  function pickFolder(promptTitle) {
    var folder = Folder.selectDialog(promptTitle || "Select Asset Library Folder");
    if (!folder) return fail("Folder selection cancelled.");
    return ok("Pinned " + folder.displayName, { name: folder.displayName, path: folder.fsName });
  }

  function importAsset(filePath, toComp, binName) {
    var f = new File(filePath);
    if (!f.exists) return fail("File not found.");
    var comp = getActiveComp();

    app.beginUndoGroup("Aether: Import Asset");
    try {
      var item = app.project.importFile(new ImportOptions(f));
      if (binName) {
        var bin = getAetherImportBin(String(binName));
        if (bin) { try { item.parentFolder = bin; } catch (eBin) {} }
      }
      if (toComp && comp) {
        var lyr = comp.layers.add(item);
        lyr.startTime = comp.time;
        return ok("Imported " + item.name + " to comp.");
      }
      return ok("Imported " + item.name + " to project.");
    } catch (err) {
      return fail("Import error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function applyFFXPreset(filePath) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var f = new File(filePath);
    if (!f.exists) return fail("Preset file not found.");

    app.beginUndoGroup("Aether: Apply FFX Preset");
    try {
      var sel = comp.selectedLayers;
      if (!sel.length) {
        var adj = comp.layers.addSolid([1, 1, 1], f.displayName.replace(/\.ffx$/i, ""), comp.width, comp.height, comp.pixelAspect, comp.duration);
        adj.adjustmentLayer = true;
        adj.applyPreset(f);
        return ok("Applied " + f.displayName + " to new Adjustment Layer.");
      }
      for (var i = 0; i < sel.length; i++) {
        sel[i].applyPreset(f);
      }
      return ok("Applied " + f.displayName + " to " + sel.length + " layer(s).");
    } catch (err) {
      return fail("Preset error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  // ---------- SHARE TAB: COLLECT / SELECTIVE / RELINK ----------
  function isImageSequenceItem(item) {
    try {
      if (!item || !item.file || !item.mainSource || item.mainSource.isStill) return false;
      return /\.(png|jpg|jpeg|tga|tif|tiff|exr|dpx|bmp|cin|sgi|iff)$/i.test(item.file.name);
    } catch (e) { return false; }
  }

  function classifyFootageItem(item, isSeq) {
    if (isSeq) return "Sequences";
    if (item.hasAudio && !item.hasVideo) return "Audio";
    if (item.mainSource && item.mainSource.isStill) return "Images";
    return "Video";
  }

  function collectProjectForShare(stagingDirPath) {
    if (!app.project) return fail("No After Effects project open.");
    try {
      var stagingFolder = new Folder(stagingDirPath);
      if (!stagingFolder.exists) stagingFolder.create();

      var srcAep = app.project.file;
      if (!srcAep || !srcAep.exists) {
        var saveTarget = File.saveDialog("Save After Effects project before sharing", "*.aep");
        if (!saveTarget) return fail("Save your project first to share the whole AE project.");
        app.project.save(saveTarget);
        srcAep = app.project.file;
      } else {
        // Flush latest edits to user's own .aep, then copy cleanly so open path stays untouched
        app.project.save();
      }

      if (!srcAep || !srcAep.exists) return fail("Could not locate saved .aep file.");

      var aepName = srcAep.displayName || "SharedProject.aep";
      var sep = (stagingFolder.fsName.indexOf("\\") !== -1) ? "\\" : "/";
      var stagingAepPath = stagingFolder.fsName + sep + aepName;
      var stagingAepFile = new File(stagingAepPath);
      if (!srcAep.copy(stagingAepFile)) {
        return fail("Failed to snapshot .aep file for sharing.");
      }

      var projDir = srcAep.parent;
      var projDirFs = projDir ? projDir.fsName : "";
      var seen = {};
      var collected = [];

      for (var i = 1; i <= app.project.numItems; i++) {
        var item = app.project.item(i);
        if (!(item instanceof FootageItem)) continue;
        if (!item.mainSource || (item.mainSource instanceof SolidSource)) continue;
        if (item.footageMissing || !item.file || !item.file.exists) continue;

        var fs = item.file.fsName;
        var key = fs.toLowerCase();
        var isSeq = isImageSequenceItem(item);
        var cat = classifyFootageItem(item, isSeq);

        seen[key] = true;
        collected.push({
          id: item.id,
          name: item.name,
          absPath: fs,
          category: cat,
          isSeq: isSeq,
          seqDir: isSeq && item.file.parent ? item.file.parent.fsName : ""
        });
      }

      // Include lightweight Aether-created pasted/temp assets in project folder, skipping heavy render caches
      if (projDir && projDir.exists) {
        var subs = projDir.getFiles(function (f) {
          return (f instanceof Folder) && /^Aether(?:_Pasted|_Shared)?$/i.test(f.displayName);
        });
        for (var s = 0; s < subs.length; s++) {
          var subFiles = subs[s].getFiles();
          for (var sf = 0; sf < subFiles.length; sf++) {
            var tf = subFiles[sf];
            if (!(tf instanceof File) || !tf.exists) continue;
            var tfs = tf.fsName;
            var tkey = tfs.toLowerCase();
            if (seen[tkey]) continue;
            seen[tkey] = true;
            collected.push({
              id: 0,
              name: tf.displayName,
              absPath: tfs,
              category: "AetherTemp",
              isSeq: false,
              seqDir: ""
            });
          }
        }
      }

      return ok("Collected .aep + " + collected.length + " asset(s).", {
        aepPath: stagingAepFile.fsName,
        aepName: aepName,
        projectDir: projDirFs,
        items: collected
      });
    } catch (err) {
      return fail("Collect error: " + err.toString());
    }
  }

  function getSelectedShareAssets() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition first.");
    var sel = comp.selectedLayers;
    if (!sel || !sel.length) return fail("Select one or more footage/audio layers in timeline.");

    var seen = {};
    var out = [];
    for (var i = 0; i < sel.length; i++) {
      var lyr = sel[i];
      var src = null;
      try { src = lyr.source; } catch (e) { src = null; }
      if (!(src instanceof FootageItem)) continue;
      if (!src.mainSource || (src.mainSource instanceof SolidSource)) continue;
      if (src.footageMissing || !src.file || !src.file.exists) continue;

      var fs = src.file.fsName;
      var k = fs.toLowerCase();
      if (seen[k]) continue;
      seen[k] = true;

      var isSeq = isImageSequenceItem(src);
      out.push({
        id: src.id,
        name: src.file.displayName || src.name,
        path: fs,
        category: classifyFootageItem(src, isSeq),
        isSeq: isSeq,
        layerName: lyr.name
      });
    }

    if (!out.length) return fail("Selected layer(s) have no shareable disk footage/audio.");
    return ok("Selected " + out.length + " shareable asset(s).", { items: out });
  }

  function pickShareFiles() {
    try {
      var picked = File.openDialog("Select file(s) to share via Aether", "*.*", true);
      if (!picked) return fail("File picker cancelled.");
      var list = (picked instanceof Array) ? picked : [picked];
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var f = list[i];
        if (f && f.exists) {
          out.push({ path: f.fsName, name: f.displayName || f.name });
        }
      }
      if (!out.length) return fail("No valid file selected.");
      return ok("Picked " + out.length + " file(s).", { items: out });
    } catch (err) {
      return fail("Picker error: " + err.toString());
    }
  }

  function pickShareDestFolder(promptText) {
    var folder = Folder.selectDialog(promptText || "Select folder to save received shared files");
    if (!folder) return fail("Folder selection cancelled.");
    return ok("Destination: " + folder.displayName, { path: folder.fsName, name: folder.displayName });
  }

  function relinkSharedProject(aepPath, relinkItems) {
    var aepFile = new File(aepPath);
    if (!aepFile.exists) return fail("Shared .aep file not found.");

    var suppressed = false;
    try {
      var list = (typeof relinkItems === "string") ? eval("(" + relinkItems + ")") : (relinkItems || []);
      if (app.project && typeof app.project.close === "function") {
        if (!app.project.close(CloseOptions.PROMPT_TO_SAVE_CHANGES)) {
          return fail("Opening shared project cancelled.");
        }
      }
      if (typeof app.beginSuppressDialogs === "function") {
        app.beginSuppressDialogs();
        suppressed = true;
      }
      app.open(aepFile);

      var byId = {};
      var byName = {};
      var byBase = {};
      for (var i = 0; i < list.length; i++) {
        var ri = list[i];
        if (!ri || !ri.localPath) continue;
        if (ri.id && ri.id > 0) byId[String(ri.id)] = ri;
        if (ri.name) byName[String(ri.name).toLowerCase()] = ri;
        if (ri.srcBasename) byBase[String(ri.srcBasename).toLowerCase()] = ri;
      }

      var relinked = 0;
      var failed = 0;
      app.beginUndoGroup("Aether: Relink Shared Project");
      try {
        for (var j = 1; j <= app.project.numItems; j++) {
          var item = app.project.item(j);
          if (!(item instanceof FootageItem)) continue;
          if (!item.mainSource || (item.mainSource instanceof SolidSource)) continue;

          var match = byId[String(item.id)] || byName[String(item.name).toLowerCase()] || null;
          if (!match && item.file) {
            match = byBase[String(item.file.displayName).toLowerCase()] || null;
          }
          if (!match) continue;

          var targetFile = new File(match.localPath);
          if (!targetFile.exists) { failed++; continue; }
          try {
            if (match.isSeq) item.replaceWithSequence(targetFile, false);
            else item.replace(targetFile);
            relinked++;
          } catch (repErr) {
            failed++;
          }
        }
      } finally {
        app.endUndoGroup();
      }

      try { app.project.save(); } catch (saveErr) {}
      if (suppressed && typeof app.endSuppressDialogs === "function") {
        app.endSuppressDialogs(false);
        suppressed = false;
      }
      return ok("Opened " + aepFile.displayName + " · relinked " + relinked + " item(s).", {
        relinked: relinked,
        failed: failed,
        aepName: aepFile.displayName
      });
    } catch (err) {
      if (suppressed && typeof app.endSuppressDialogs === "function") {
        try { app.endSuppressDialogs(false); } catch (e2) {}
      }
      return fail("Open & relink error: " + err.toString());
    }
  }

  function cloneCompIndependent(srcComp, clonedMap) {
    if (!srcComp || !(srcComp instanceof CompItem)) return null;
    var key = String(srcComp.id);
    if (clonedMap[key]) return clonedMap[key];
    var dupComp = srcComp.duplicate();
    clonedMap[key] = dupComp;
    for (var i = 1; i <= dupComp.numLayers; i++) {
      var lyr = dupComp.layer(i);
      if (lyr && lyr.source && (lyr.source instanceof CompItem)) {
        var nestedClone = cloneCompIndependent(lyr.source, clonedMap);
        if (nestedClone) {
          var wasLocked = Boolean(lyr.locked);
          if (wasLocked) lyr.locked = false;
          try { lyr.replaceSource(nestedClone, true); } catch (eRep) {}
          if (wasLocked) lyr.locked = true;
        }
      }
    }
    return dupComp;
  }

  function duplicatePrecomp(independent) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel || !sel.length) return fail("Select one or more Precomp layers to duplicate.");

    var preLayers = [];
    for (var s = 0; s < sel.length; s++) {
      if (sel[s].source && (sel[s].source instanceof CompItem)) {
        preLayers.push(sel[s]);
      }
    }
    if (!preLayers.length) {
      return fail("Selected layer(s) do not contain Precomps.");
    }
    preLayers.sort(function (a, b) { return a.index - b.index; });

    app.beginUndoGroup(independent ? "Aether: True Comp Duplicate" : "Aether: Comp Duplicate");
    try {
      for (var ds = 0; ds < sel.length; ds++) {
        try { sel[ds].selected = false; } catch (eDs) {}
      }
      var created = [];
      for (var p = preLayers.length - 1; p >= 0; p--) {
        var preLayer = preLayers[p];
        var dupLayer = preLayer.duplicate();
        if (independent) {
          var clonedComp = cloneCompIndependent(preLayer.source, {});
          if (clonedComp) {
            var wasLocked = Boolean(dupLayer.locked);
            if (wasLocked) dupLayer.locked = false;
            dupLayer.replaceSource(clonedComp, true);
            if (wasLocked) dupLayer.locked = true;
          }
        }
        created.push(dupLayer);
      }
      for (var c = 0; c < created.length; c++) {
        try { created[c].selected = true; } catch (eSel) {}
      }
      if (independent) {
        return ok("Created " + created.length + " independent precomp duplicate(s).");
      }
      return ok("Duplicated " + created.length + " precomp layer(s).");
    } catch (err) {
      return fail("Comp Duplicate failed: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  // =========================================================================
  // TEXT TAB - CHARACTER & PARAGRAPH PANEL BRIDGE
  // =========================================================================

  function txHex2(n) {
    return (n < 16 ? "0" : "") + Math.round(n).toString(16);
  }

  function txColorToHex(c) {
    if (!c || c.length < 3) return "#FFFFFF";
    return "#" + txHex2(clamp(c[0], 0, 1) * 255) + txHex2(clamp(c[1], 0, 1) * 255) + txHex2(clamp(c[2], 0, 1) * 255);
  }

  function txHexToColor(h) {
    var s = String(h || "#FFFFFF").replace(/^#/, "");
    if (s.length === 3) s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2);
    var r = parseInt(s.slice(0, 2), 16) / 255;
    var g = parseInt(s.slice(2, 4), 16) / 255;
    var b = parseInt(s.slice(4, 6), 16) / 255;
    if (isNaN(r)) { r = 1; g = 1; b = 1; }
    return [clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1), 1];
  }

  function txFindTextLayer(comp) {
    var sel = comp.selectedLayers;
    for (var i = 0; i < sel.length; i++) {
      if (sel[i] instanceof TextLayer) return sel[i];
    }
    for (var j = 1; j <= comp.numLayers; j++) {
      if (comp.layer(j) instanceof TextLayer) return comp.layer(j);
    }
    return null;
  }

  function textGetFonts() {
    var out = [];
    var seen = {};
    function pushFont(fo) {
      if (!fo) return;
      var ps = "";
      try { ps = String(fo.postScriptName || fo.name || ""); } catch (e1) {}
      if (!ps || seen[ps]) return;
      seen[ps] = true;
      var fam = "";
      var sty = "";
      var loc = "";
      try { fam = String(fo.familyName || ""); } catch (e2) {}
      try { sty = String(fo.styleName || ""); } catch (e3) {}
      try { loc = fo.location ? String(fo.location) : ""; } catch (e4) {}
      out.push({ ps: ps, fam: fam, sty: sty, loc: loc });
    }
    try {
      if (typeof app !== "undefined" && app.fonts && app.fonts.allFonts) {
        var groups = app.fonts.allFonts;
        for (var i = 0; i < groups.length; i++) {
          var g = groups[i];
          if (g && g.length !== undefined && !(typeof g.postScriptName === "string")) {
            for (var j = 0; j < g.length; j++) pushFont(g[j]);
          } else {
            pushFont(g);
          }
        }
      }
    } catch (errF) {
      return fail("Could not enumerate AE fonts: " + errF.toString());
    }
    return ok("Loaded " + out.length + " AE font(s).", { fonts: out });
  }

  function textGetCompFonts() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var used = [];
    var seen = {};
    for (var i = 1; i <= comp.numLayers; i++) {
      var lyr = comp.layer(i);
      if (!(lyr instanceof TextLayer)) continue;
      try {
        var doc = txGetDocumentProp(lyr).value;
        var ps = doc && doc.font ? String(doc.font) : "";
        if (ps && !seen[ps]) {
          seen[ps] = true;
          used.push(ps);
        }
      } catch (eU) {}
    }
    return ok("Found " + used.length + " comp font(s).", { fonts: used });
  }

  function txGetDocumentProp(lyr) {
    return lyr.property("ADBE Text Properties").property("ADBE Text Document");
  }

  function txGetApplyFlag(doc, propName, colorArr, fallback) {
    var flag = fallback;
    try {
      if (doc[propName] !== undefined && doc[propName] !== null) flag = !!doc[propName];
      else if (colorArr && colorArr.length > 3) flag = Number(colorArr[3]) > 0;
    } catch (eFlag) {}
    return flag;
  }

  function textGetDoc() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var lyr = txFindTextLayer(comp);
    if (!lyr) return fail("No text layer found. Select a text layer first.");
    var doc = null;
    try { doc = txGetDocumentProp(lyr).value; } catch (eDoc) {}
    if (!doc) return fail("Could not read the text document.");
    return ok("Text properties loaded from " + lyr.name + ".", {
      layerName: lyr.name,
      layerIndex: lyr.index,
      font: doc.font || "",
      fontSize: doc.fontSize || 0,
      leading: doc.leading || 0,
      tracking: doc.tracking || 0,
      kerning: doc.kerning || 0,
      baselineShift: doc.baselineShift || 0,
      horizontalScale: doc.horizontalScale || 100,
      verticalScale: doc.verticalScale || 100,
      fillColor: txColorToHex(doc.fillColor),
      applyFill: txGetApplyFlag(doc, "applyFill", doc.fillColor, true),
      strokeColor: txColorToHex(doc.strokeColor),
      applyStroke: txGetApplyFlag(doc, "applyStroke", doc.strokeColor, false),
      strokeWidth: doc.strokeWidth || 0,
      allCaps: !!doc.allCaps,
      smallCaps: !!doc.smallCaps,
      superscript: !!doc.superscript,
      subscript: !!doc.subscript,
      underline: !!doc.underline,
      strikeThrough: !!doc.strikeThrough,
      fauxBold: !!doc.fauxBold,
      fauxItalic: !!doc.fauxItalic,
      justification: doc.justification || 0,
      firstLineIndent: doc.firstLineIndent || 0,
      leftIndent: doc.leftIndent || 0,
      rightIndent: doc.rightIndent || 0,
      spaceBefore: doc.spaceBefore || 0,
      spaceAfter: doc.spaceAfter || 0,
      hyphenate: !!doc.hyphenate,
      wordWrap: !!doc.wordWrap
    });
  }

  function textApply(specJson) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    if (!sel.length) return fail("Select one or more text layers.");
    var spec = null;
    try { spec = eval("(" + specJson + ")"); } catch (eParse) { return fail("Invalid text settings."); }
    if (!spec) return fail("Invalid text settings.");

    var applied = 0;
    app.beginUndoGroup("Aether: Apply Character & Paragraph");
    try {
      for (var i = 0; i < sel.length; i++) {
        var lyr = sel[i];
        if (!(lyr instanceof TextLayer)) continue;
        var prop = txGetDocumentProp(lyr);
        var doc = prop.value;

        if (spec.font !== undefined) doc.font = String(spec.font);
        if (spec.fontSize !== undefined) doc.fontSize = Number(spec.fontSize);
        if (spec.leading !== undefined) doc.leading = Number(spec.leading);
        if (spec.tracking !== undefined) doc.tracking = Number(spec.tracking);
        if (spec.kerning !== undefined) doc.kerning = Number(spec.kerning);
        if (spec.baselineShift !== undefined) doc.baselineShift = Number(spec.baselineShift);
        if (spec.horizontalScale !== undefined) doc.horizontalScale = Number(spec.horizontalScale);
        if (spec.verticalScale !== undefined) doc.verticalScale = Number(spec.verticalScale);
        if (spec.fillColor !== undefined || spec.applyFill !== undefined) {
          var fillOn = spec.applyFill !== false;
          var fCol = txHexToColor(spec.fillColor !== undefined ? spec.fillColor : "#FFFFFF");
          if (!fillOn) fCol[3] = 0;
          doc.fillColor = fCol;
          try { doc.applyFill = fillOn; } catch (eFillFlag) {}
        }
        if (spec.strokeColor !== undefined || spec.applyStroke !== undefined) {
          var strokeOn = !!spec.applyStroke;
          var sCol = txHexToColor(spec.strokeColor !== undefined ? spec.strokeColor : "#000000");
          if (!strokeOn) sCol[3] = 0;
          doc.strokeColor = sCol;
          try { doc.applyStroke = strokeOn; } catch (eStrokeFlag) {}
        }
        if (spec.strokeWidth !== undefined) doc.strokeWidth = Number(spec.strokeWidth);
        if (spec.allCaps !== undefined) doc.allCaps = !!spec.allCaps;
        if (spec.smallCaps !== undefined) doc.smallCaps = !!spec.smallCaps;
        if (spec.superscript !== undefined) doc.superscript = !!spec.superscript;
        if (spec.subscript !== undefined) doc.subscript = !!spec.subscript;
        if (spec.underline !== undefined) doc.underline = !!spec.underline;
        if (spec.strikeThrough !== undefined) doc.strikeThrough = !!spec.strikeThrough;
        if (spec.fauxBold !== undefined) doc.fauxBold = !!spec.fauxBold;
        if (spec.fauxItalic !== undefined) doc.fauxItalic = !!spec.fauxItalic;
        if (spec.justification !== undefined) doc.justification = Number(spec.justification);
        if (spec.firstLineIndent !== undefined) doc.firstLineIndent = Number(spec.firstLineIndent);
        if (spec.leftIndent !== undefined) doc.leftIndent = Number(spec.leftIndent);
        if (spec.rightIndent !== undefined) doc.rightIndent = Number(spec.rightIndent);
        if (spec.spaceBefore !== undefined) doc.spaceBefore = Number(spec.spaceBefore);
        if (spec.spaceAfter !== undefined) doc.spaceAfter = Number(spec.spaceAfter);
        if (spec.hyphenate !== undefined) doc.hyphenate = !!spec.hyphenate;
        if (spec.wordWrap !== undefined) doc.wordWrap = !!spec.wordWrap;

        prop.setValue(doc);
        applied++;
      }
    } catch (errApply) {
      return fail("Text apply failed: " + errApply.toString());
    } finally {
      app.endUndoGroup();
    }
    if (!applied) return fail("No text layers selected.");
    return ok("Applied text properties to " + applied + " text layer(s).");
  }

  function textCreateLayer() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    app.beginUndoGroup("Aether: New Text Layer");
    try {
      var lyr = comp.layers.addText("Text");
      lyr.selected = true;
      return ok("Created text layer.", { layerIndex: lyr.index, layerName: lyr.name });
    } catch (errCreate) {
      return fail("Could not create text layer: " + errCreate.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function textToFront() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var lyr = txFindTextLayer(comp);
    if (!lyr) return fail("No text layer found.");
    app.beginUndoGroup("Aether: Bring Text To Front");
    try {
      lyr.moveToBeginning();
      lyr.selected = true;
      return ok("Text layer moved to front.");
    } catch (errFront) {
      return fail("Could not move text layer: " + errFront.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  // =========================================================================
  // TEXT AI ENGINE: Smart Separator, Native AE Animator & Auto Captions
  // =========================================================================
  function txParseSpec(specJson) {
    if (typeof specJson === "object" && specJson !== null) return specJson;
    var s = String(specJson || "");
    if (!s) return null;
    try {
      if (typeof JSON !== "undefined" && typeof JSON.parse === "function") {
        return JSON.parse(s);
      }
    } catch (eJ) {}
    try { return eval("(" + s + ")"); } catch (eE) {}
    return null;
  }

  function txSnapTime(t, fd) {
    if (!fd || fd <= 0) return t;
    return Math.round(t / fd) * fd;
  }

  function txApplyRangeEase(prop, t1, t2, curve) {
    if (!prop || prop.numKeys < 2) return;
    try {
      var x1 = (curve && curve.length >= 4) ? Math.max(0.01, Math.min(0.99, Number(curve[0]) || 0.25)) : 0.22;
      var y1 = (curve && curve.length >= 4) ? Number(curve[1]) : 1.0;
      var x2 = (curve && curve.length >= 4) ? Math.max(0.01, Math.min(0.99, Number(curve[2]) || 0.25)) : 0.32;
      var y2 = (curve && curve.length >= 4) ? Number(curve[3]) : 1.0;
      var infOut = Math.max(0.1, Math.min(100.0, x1 * 100.0));
      var infIn = Math.max(0.1, Math.min(100.0, (1.0 - x2) * 100.0));
      var v1 = Number(prop.keyValue(1)) || 0;
      var v2 = Number(prop.keyValue(prop.numKeys)) || 0;
      var dv = v2 - v1;
      var dt = Math.max(0.01, Number(t2) - Number(t1));
      var slopeOut = (dv * (y1 / Math.max(0.05, x1))) / dt;
      var slopeIn = (dv * ((1.0 - y2) / Math.max(0.05, 1.0 - x2))) / dt;
      var eOut = new KeyframeEase(slopeOut, infOut);
      var eIn = new KeyframeEase(slopeIn, infIn);
      prop.setTemporalEaseAtKey(1, [new KeyframeEase(0, 10)], [eOut]);
      prop.setTemporalEaseAtKey(prop.numKeys, [eIn], [new KeyframeEase(0, 10)]);
    } catch (eEase) {}
  }

  function txRemoveAetherAnimators(textLyr) {
    try {
      var textPropGrp = textLyr.property("ADBE Text Properties");
      if (!textPropGrp) return 0;
      var anims = textPropGrp.property("ADBE Text Animators");
      if (!anims) return 0;
      var removed = 0;
      for (var i = anims.numProperties; i >= 1; i--) {
        var an = anims.property(i);
        if (an && String(an.name || "").indexOf("Aether Anim") === 0) {
          an.remove();
          removed++;
        }
      }
      return removed;
    } catch (eRm) { return 0; }
  }

  function txConfigureSelector(sel, basedOnVal, dir, shapeVal, easeHi, easeLo, inT, endInT, outT, animateOut, outDur, curve, wavePeak) {
    var adv = sel.property("ADBE Text Range Advanced");
    if (adv) {
      try { (adv.property("ADBE Text Range Type2") || adv.property("Based On")).setValue(basedOnVal); } catch (eA1) {}
      var shProp = adv.property("ADBE Text Range Shape") || adv.property("Shape");
      if (shProp) {
        var useShape = shapeVal || 3;
        if (!wavePeak && useShape === 3 && dir === "reverse") useShape = 4;
        else if (!wavePeak && useShape === 3 && dir === "center") useShape = 2;
        try { shProp.setValue(useShape); } catch (eSh) {}
      }
      try { (adv.property("ADBE Text Range Ease High") || adv.property("Ease High")).setValue(Math.round(easeHi)); } catch (eEH) {}
      try { (adv.property("ADBE Text Range Ease Low") || adv.property("Ease Low")).setValue(Math.round(easeLo)); } catch (eEL) {}
      if (dir === "random") {
        try { (adv.property("ADBE Text Range Randomize Order") || adv.property("Randomize Order")).setValue(1); } catch (eRnd) {}
      }
    }
    var offProp = sel.property("ADBE Text Percent Offset");
    if (offProp) {
      var sVal = (dir === "reverse") ? 100 : -100;
      var eVal = (dir === "reverse") ? -100 : 100;
      offProp.setValueAtTime(inT, sVal);
      offProp.setValueAtTime(endInT, eVal);
      if (animateOut && !wavePeak) {
        var durOut = Math.max(0.04, Math.min((outT - endInT) * 0.9, Number(outDur) || 0.28));
        var startOutT = outT - durOut;
        if (startOutT > endInT + 0.02) {
          offProp.setValueAtTime(startOutT, eVal);
          offProp.setValueAtTime(outT, sVal);
        }
      }
      txApplyRangeEase(offProp, inT, endInT, curve);
    }
  }

  function txAddAnimatorGroup(anims, name, buildFn) {
    var grp = anims.addProperty("ADBE Text Animator");
    grp.name = name;
    buildFn(grp.property("ADBE Text Animator Properties"), grp.property("ADBE Text Selectors"));
    return grp;
  }

  function txApplyAnimatorToLayer(lyr, spec, comp) {
    if (!lyr || !(lyr instanceof TextLayer)) return false;
    var preset = String(spec.preset || "none");
    if (preset === "none" || preset === "") return false;

    var fd = comp.frameDuration > 0 ? comp.frameDuration : (1 / (comp.frameRate || 24));
    var inT = lyr.inPoint;
    var outT = lyr.outPoint;
    var durIn = Math.max(fd * 2, Math.min((outT - inT) * 0.88, Number(spec.durationSec) || 0.42));
    var endInT = txSnapTime(inT + durIn, fd);
    if (endInT <= inT) endInT = inT + fd * 2;
    var leadEndT = txSnapTime(inT + Math.max(fd * 2, durIn * 0.58), fd);
    if (leadEndT > endInT) leadEndT = endInT;

    if (spec.removeExisting !== false) {
      txRemoveAetherAnimators(lyr);
    }

    var textPropGrp = lyr.property("ADBE Text Properties");
    var anims = textPropGrp.property("ADBE Text Animators");
    var scope = String(spec.scope || "chars");
    var basedOnVal = (scope === "words") ? 3 : ((scope === "lines") ? 4 : 1);
    var dir = String(spec.direction || "forward");
    var inten = Math.max(0.4, Math.min(2.0, Number(spec.intensity) || 1.0));
    var curve = (spec.useBezier && spec.curve && spec.curve.length >= 4) ? spec.curve : [0.14, 1.0, 0.24, 1.0];
    var animOut = !!spec.animateOut;
    var outDur = txSnapTime(Number(spec.outDurationSec) || 0.28, fd);

    if (preset === "typewriter") {
      txAddAnimatorGroup(anims, "Aether Anim · typewriter", function (props, sels) {
        var tOp = props.addProperty("ADBE Text Opacity");
        if (tOp) tOp.setValue(0);
        var tSel = sels.addProperty("ADBE Text Selector");
        var tAdv = tSel.property("ADBE Text Range Advanced");
        if (tAdv) {
          try { (tAdv.property("ADBE Text Range Type2") || tAdv.property("Based On")).setValue(basedOnVal); } catch (eTA1) {}
          try { (tAdv.property("ADBE Text Range Smoothness") || tAdv.property("Smoothness")).setValue(0); } catch (eTA2) {}
          if (dir === "random") {
            try { (tAdv.property("ADBE Text Range Randomize Order") || tAdv.property("Randomize Order")).setValue(1); } catch (eTA3) {}
          }
        }
        var tStart = tSel.property("ADBE Text Percent Start");
        var tEnd = tSel.property("ADBE Text Percent End");
        if (dir === "reverse") {
          if (tEnd) { tEnd.setValueAtTime(inT, 100); tEnd.setValueAtTime(endInT, 0); }
        } else {
          if (tStart) { tStart.setValueAtTime(inT, 0); tStart.setValueAtTime(endInT, 100); }
        }
      });
      return true;
    }

    if (preset === "glitch") {
      txAddAnimatorGroup(anims, "Aether Anim · glitch", function (props, sels) {
        var gPos = props.addProperty("ADBE Text Position 3D");
        if (gPos) gPos.setValue([28 * inten, 12 * inten, 0]);
        var gScl = props.addProperty("ADBE Text Scale 3D");
        if (gScl) gScl.setValue([100 + 26 * inten, Math.max(55, 100 - 20 * inten), 100]);
        var gSkew = props.addProperty("ADBE Text Skew");
        if (gSkew) gSkew.setValue(22 * inten);
        var gTrk = props.addProperty("ADBE Text Tracking Amount");
        if (gTrk) gTrk.setValue(16 * inten);
        var gOp = props.addProperty("ADBE Text Opacity");
        if (gOp) gOp.setValue(0);

        var wSel = sels.addProperty("ADBE Text Wiggly Selector");
        if (wSel) {
          try { (wSel.property("ADBE Text Wiggly Min Amount") || wSel.property("Min Amount")).setValue(0); } catch (eW1) {}
          var wMax = wSel.property("ADBE Text Wiggly Max Amount") || wSel.property("Max Amount");
          if (wMax) {
            try {
              wMax.setValueAtTime(inT, 100);
              wMax.setValueAtTime(endInT, 0);
            } catch (eW2) {}
          }
          try { (wSel.property("ADBE Text Wiggly Freq") || wSel.property("Wiggles/Second")).setValue(22); } catch (eW3) {}
          var wBased = wSel.property("ADBE Text Selector Based On") || wSel.property("Based On");
          if (wBased) { try { wBased.setValue(basedOnVal); } catch (eWB) {} }
        }
        var rSelG = sels.addProperty("ADBE Text Selector");
        var gAdv = rSelG.property("ADBE Text Range Advanced");
        if (gAdv) {
          try { (gAdv.property("ADBE Text Range Type2") || gAdv.property("Based On")).setValue(basedOnVal); } catch (eGA1) {}
          try { (gAdv.property("ADBE Text Range Smoothness") || gAdv.property("Smoothness")).setValue(0); } catch (eGA2) {}
          try { (gAdv.property("ADBE Text Range Randomize Order") || gAdv.property("Randomize Order")).setValue(1); } catch (eGA3) {}
        }
        var gStart = rSelG.property("ADBE Text Percent Start");
        if (gStart) {
          gStart.setValueAtTime(inT, 0);
          gStart.setValueAtTime(leadEndT, 100);
        }
      });
      return true;
    }

    if (preset === "pop_bounce") {
      // Group 1: Crisp leading opacity + 28% -> 100% scale rise
      txAddAnimatorGroup(anims, "Aether Anim · Pop Reveal", function (props, sels) {
        var rScl = props.addProperty("ADBE Text Scale 3D");
        if (rScl) rScl.setValue([28, 28, 100]);
        var rOp = props.addProperty("ADBE Text Opacity");
        if (rOp) rOp.setValue(0);
        var sel1 = sels.addProperty("ADBE Text Selector");
        txConfigureSelector(sel1, basedOnVal, dir, 3, 0, 90, inT, leadEndT, outT, animOut, outDur, curve, false);
      });
      // Group 2: Smooth overshoot crest wave (peaks cleanly past 100% then settles!)
      txAddAnimatorGroup(anims, "Aether Anim · Pop Bounce", function (props, sels) {
        var peakScl = Math.round(100 + 24 * inten);
        var bScl = props.addProperty("ADBE Text Scale 3D");
        if (bScl) bScl.setValue([peakScl, peakScl, 100]);
        var sel2 = sels.addProperty("ADBE Text Selector");
        txConfigureSelector(sel2, basedOnVal, dir, 6, 40, 40, inT, endInT, outT, false, 0, [0.22, 1.0, 0.36, 1.0], true);
      });
      return true;
    }

    if (preset === "elastic_drop") {
      // Group 1: Drop from above + slight alternating tilt + sharp opacity snap
      txAddAnimatorGroup(anims, "Aether Anim · Drop Entry", function (props, sels) {
        var dPos = props.addProperty("ADBE Text Position 3D");
        if (dPos) dPos.setValue([0, -72 * inten, 0]);
        var dRot = props.addProperty("ADBE Text Rotation");
        if (dRot) dRot.setValue(-10 * inten);
        var dOp = props.addProperty("ADBE Text Opacity");
        if (dOp) dOp.setValue(0);
        var sel1 = sels.addProperty("ADBE Text Selector");
        txConfigureSelector(sel1, basedOnVal, dir, 3, 0, 100, inT, endInT, outT, animOut, outDur, curve, false);
      });
      // Group 2: Overshoot squash dip past baseline
      txAddAnimatorGroup(anims, "Aether Anim · Drop Settle", function (props, sels) {
        var bPos = props.addProperty("ADBE Text Position 3D");
        if (bPos) bPos.setValue([0, 16 * inten, 0]);
        var bScl = props.addProperty("ADBE Text Scale 3D");
        if (bScl) bScl.setValue([100 + 12 * inten, Math.max(80, 100 - 10 * inten), 100]);
        var sel2 = sels.addProperty("ADBE Text Selector");
        txConfigureSelector(sel2, basedOnVal, dir, 6, 35, 45, inT, endInT, outT, false, 0, curve, true);
      });
      return true;
    }

    if (preset === "word_focus") {
      // Spotlight pulse wave sweeping across letters/words with subtle tracking open
      txAddAnimatorGroup(anims, "Aether Anim · Spotlight Reveal", function (props, sels) {
        var fOp = props.addProperty("ADBE Text Opacity");
        if (fOp) fOp.setValue(0);
        var fBlur = props.addProperty("ADBE Text Blur");
        if (fBlur) fBlur.setValue([8 * inten, 8 * inten]);
        var sel1 = sels.addProperty("ADBE Text Selector");
        txConfigureSelector(sel1, basedOnVal, dir, 3, 0, 80, inT, leadEndT, outT, animOut, outDur, curve, false);
      });
      txAddAnimatorGroup(anims, "Aether Anim · Spotlight Wave", function (props, sels) {
        var wScl = props.addProperty("ADBE Text Scale 3D");
        if (wScl) wScl.setValue([Math.round(100 + 18 * inten), Math.round(100 + 18 * inten), 100]);
        var wTrk = props.addProperty("ADBE Text Tracking Amount");
        if (wTrk) wTrk.setValue(6 * inten);
        var sel2 = sels.addProperty("ADBE Text Selector");
        txConfigureSelector(sel2, basedOnVal, dir, 6, 30, 30, inT, endInT, outT, false, 0, curve, true);
      });
      return true;
    }

    // Two-stage Crisp Opacity Lead + Kinetic Motion Settle for Slide/Whip/Cinema/3D Flip
    txAddAnimatorGroup(anims, "Aether Anim · " + preset + " Reveal", function (props, sels) {
      var rOp = props.addProperty("ADBE Text Opacity");
      if (rOp) rOp.setValue(0);
      var selR = sels.addProperty("ADBE Text Selector");
      txConfigureSelector(selR, basedOnVal, dir, 3, 0, 45, inT, leadEndT, outT, animOut, outDur, curve, false);
    });

    txAddAnimatorGroup(anims, "Aether Anim · " + preset, function (props, sels) {
      if (preset === "slide_blur") {
        var sbPos = props.addProperty("ADBE Text Position 3D");
        if (sbPos) sbPos.setValue([0, 54 * inten, 0]);
        var sbScl = props.addProperty("ADBE Text Scale 3D");
        if (sbScl) sbScl.setValue([Math.round(100 - 10 * inten), Math.round(100 + 12 * inten), 100]);
        var sbBlur = props.addProperty("ADBE Text Blur");
        if (sbBlur) sbBlur.setValue([0, 24 * inten]);
      } else if (preset === "whip_slide" || preset === "slide_left") {
        var slPos = props.addProperty("ADBE Text Position 3D");
        if (slPos) slPos.setValue([-92 * inten, 0, 0]);
        var slSkew = props.addProperty("ADBE Text Skew");
        if (slSkew) slSkew.setValue(16 * inten);
        var slBlur = props.addProperty("ADBE Text Blur");
        if (slBlur) slBlur.setValue([28 * inten, 0]);
      } else if (preset === "cinematic_fade" || preset === "tracking_reveal" || preset === "fade_up") {
        var trk = props.addProperty("ADBE Text Tracking Amount");
        if (trk) trk.setValue(34 * inten);
        var trScl = props.addProperty("ADBE Text Scale 3D");
        if (trScl) trScl.setValue([94, 94, 100]);
        var trBlur = props.addProperty("ADBE Text Blur");
        if (trBlur) trBlur.setValue([12 * inten, 12 * inten]);
      } else if (preset === "flip_3d") {
        try { lyr.threeDPerChar = true; } catch (e3d) {}
        var fRotX = props.addProperty("ADBE Text Rotation X");
        if (fRotX) fRotX.setValue(-92);
        else {
          var fRot = props.addProperty("ADBE Text Rotation");
          if (fRot) fRot.setValue(35);
        }
        var fRotY = props.addProperty("ADBE Text Rotation Y");
        if (fRotY) fRotY.setValue(20 * inten);
        var fPos = props.addProperty("ADBE Text Position 3D");
        if (fPos) fPos.setValue([0, 20 * inten, 36 * inten]);
      }

      var selM = sels.addProperty("ADBE Text Selector");
      txConfigureSelector(selM, basedOnVal, dir, 3, 0, 100, inT, endInT, outT, animOut, outDur, curve, false);
    });
    return true;
  }

  function textApplyAnimation(specJson) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var spec = txParseSpec(specJson);
    if (!spec) return fail("Invalid animation settings.");

    var sel = comp.selectedLayers;
    var targets = [];
    for (var i = 0; i < sel.length; i++) {
      if (sel[i] instanceof TextLayer) targets.push(sel[i]);
    }
    if (!targets.length) return fail("Select one or more text layers.");

    app.beginUndoGroup("Aether Text AI: Animate");
    var count = 0;
    try {
      for (var j = 0; j < targets.length; j++) {
        if (txApplyAnimatorToLayer(targets[j], spec, comp)) count++;
      }
      return ok("Animated " + count + " text layer(s) (" + (spec.preset || "preset") + ").");
    } catch (errAnim) {
      return fail("Text animation error: " + errAnim.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function textRemoveAnimation() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    app.beginUndoGroup("Aether Text AI: Clear Animation");
    var removed = 0;
    try {
      for (var i = 0; i < sel.length; i++) {
        if (sel[i] instanceof TextLayer) removed += txRemoveAetherAnimators(sel[i]);
      }
      if (!removed) return fail("No Aether Text Animators found on selected layers.");
      return ok("Removed " + removed + " Aether animator(s).");
    } catch (errRm) {
      return fail("Clear animation error: " + errRm.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function txLocalToCompPoint(lyr, pt, atTime) {
    // Convert layer local [x, y] to composition 2D point accurately using Anchor/Scale/Rotation
    var ap = lyr.property("ADBE Transform Group").property("ADBE Anchor Point").valueAtTime(atTime, false);
    var pos = lyr.property("ADBE Transform Group").property("ADBE Position").valueAtTime(atTime, false);
    var scl = lyr.property("ADBE Transform Group").property("ADBE Scale").valueAtTime(atTime, false);
    var rot = 0;
    try { rot = Number(lyr.property("ADBE Transform Group").property("ADBE Rotate Z").valueAtTime(atTime, false)) || 0; } catch (eR) {}

    var dx = (pt[0] - ap[0]) * (scl[0] / 100.0);
    var dy = (pt[1] - ap[1]) * (scl[1] / 100.0);
    var rad = rot * Math.PI / 180.0;
    var cosR = Math.cos(rad);
    var sinR = Math.sin(rad);
    return [pos[0] + dx * cosR - dy * sinR, pos[1] + dx * sinR + dy * cosR];
  }

  function textSeparateLayer(specJson) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var spec = txParseSpec(specJson) || {};
    var mode = String(spec.mode || "chars"); // chars | words | lines
    var centerAnchor = (spec.centerAnchor !== false);
    var createNull = !!spec.createNull;
    var origMode = String(spec.originalMode || "hide"); // hide | delete | keep
    var staggerFrames = Math.max(0, Math.min(30, parseInt(spec.staggerFrames || 0, 10) || 0));

    var sel = comp.selectedLayers;
    var srcLayers = [];
    for (var i = 0; i < sel.length; i++) {
      if (sel[i] instanceof TextLayer) srcLayers.push(sel[i]);
    }
    if (!srcLayers.length) return fail("Select one or more text layers to separate.");

    var tRef = comp.time;
    var fd = comp.frameDuration > 0 ? comp.frameDuration : (1 / (comp.frameRate || 24));
    var totalCreated = 0;

    app.beginUndoGroup("Aether Text AI: Separate Text (" + mode + ")");
    try {
      for (var s = 0; s < srcLayers.length; s++) {
        var origLyr = srcLayers[s];
        var tEval = Math.max(origLyr.inPoint, Math.min(origLyr.outPoint - fd * 0.5, tRef));
        var origProp = txGetDocumentProp(origLyr);
        var origDoc = origProp.value;
        var rawText = String(origDoc.text || "");
        if (!rawText.replace(/[\r\n\s]+/g, "").length) continue;

        var normText = rawText.replace(/\r\n/g, "\r").replace(/\n/g, "\r");
        var lines = normText.split("\r");

        var origRect = origLyr.sourceRectAtTime(tEval, false);
        var origPos = origLyr.property("ADBE Transform Group").property("ADBE Position").valueAtTime(tEval, false);
        var origScl = origLyr.property("ADBE Transform Group").property("ADBE Scale").valueAtTime(tEval, false);
        var origRot = 0;
        try { origRot = Number(origLyr.property("ADBE Transform Group").property("ADBE Rotate Z").valueAtTime(tEval, false)) || 0; } catch (eRot) {}
        var origParent = null;
        try { origParent = origLyr.parent; } catch (ePar) {}

        // Build left-justified clone for exact prefix width & line spacing measurement
        var meas = origLyr.duplicate();
        meas.name = "__aether_meas_tmp__";
        try { meas.parent = null; } catch (eMP) {}
        var measXf = meas.property("ADBE Transform Group");
        try { measXf.property("ADBE Position").dimensionsSeparated = false; } catch (eSD0) {}
        measXf.property("ADBE Anchor Point").setValue([0, 0]);
        measXf.property("ADBE Position").setValue([0, 0]);
        measXf.property("ADBE Scale").setValue([100, 100]);
        try { measXf.property("ADBE Rotate Z").setValue(0); } catch (eMR) {}

        var measProp = txGetDocumentProp(meas);
        var measDoc = measProp.value;
        try { measDoc.justification = ParagraphJustification.LEFT_JUSTIFY; } catch (eJust) {}

        // Measure line leading directly if multiple lines exist
        var lineLeading = Number(origDoc.fontSize || 48) * 1.2;
        try {
          if (origDoc.autoLeading === false && origDoc.leading > 0) lineLeading = Number(origDoc.leading);
          measDoc.text = "Hg";
          measProp.setValue(measDoc);
          var r1L = meas.sourceRectAtTime(tEval, false);
          measDoc.text = "Hg\rHg";
          measProp.setValue(measDoc);
          var r2L = meas.sourceRectAtTime(tEval, false);
          var dyMeas = (r2L.top + r2L.height) - (r1L.top + r1L.height);
          if (dyMeas > 1) lineLeading = dyMeas;
        } catch (eLead) {}

        // Compute horizontal anchor alignment shift per line compared to original layer
        var tokens = [];
        for (var li = 0; li < lines.length; li++) {
          var lineStr = lines[li];
          if (!lineStr.replace(/\s+/g, "").length) continue;

          measDoc.text = lineStr;
          measProp.setValue(measDoc);
          var lRect = meas.sourceRectAtTime(tEval, false);
          var lineOffsetX = origRect.left - lRect.left;
          try {
            if (origDoc.justification === ParagraphJustification.CENTER_JUSTIFY) {
              lineOffsetX = (origRect.left + origRect.width * 0.5) - (lRect.left + lRect.width * 0.5);
            } else if (origDoc.justification === ParagraphJustification.RIGHT_JUSTIFY) {
              lineOffsetX = (origRect.left + origRect.width) - (lRect.left + lRect.width);
            }
          } catch (eJChk) {}

          if (mode === "lines") {
            tokens.push({
              text: lineStr,
              lineIdx: li,
              lineOffsetX: lineOffsetX,
              prefixEnd: lineStr.length
            });
          } else if (mode === "words") {
            var posW = 0;
            while (posW < lineStr.length) {
              while (posW < lineStr.length && /\s/.test(lineStr.charAt(posW))) posW++;
              if (posW >= lineStr.length) break;
              var endW = posW;
              while (endW < lineStr.length && !/\s/.test(lineStr.charAt(endW))) endW++;
              tokens.push({
                text: lineStr.substring(posW, endW),
                lineIdx: li,
                lineOffsetX: lineOffsetX,
                prefixEnd: endW
              });
              posW = endW;
            }
          } else {
            // chars
            for (var ci = 0; ci < lineStr.length; ci++) {
              var ch = lineStr.charAt(ci);
              if (/\s/.test(ch)) continue;
              tokens.push({
                text: ch,
                lineIdx: li,
                lineOffsetX: lineOffsetX,
                prefixEnd: ci + 1
              });
            }
          }
        }

        if (!tokens.length) {
          meas.remove();
          continue;
        }

        // Optional Null parent placed at original layer's world/parent-space origin
        var ctrlNull = null;
        if (createNull) {
          ctrlNull = comp.layers.addNull();
          ctrlNull.name = "TEXT CTRL · " + origLyr.name;
          ctrlNull.inPoint = origLyr.inPoint;
          ctrlNull.outPoint = origLyr.outPoint;
          if (origParent) ctrlNull.parent = origParent;
          ctrlNull.property("ADBE Transform Group").property("ADBE Position").setValue(origPos);
          ctrlNull.property("ADBE Transform Group").property("ADBE Scale").setValue(origScl);
          try { ctrlNull.property("ADBE Transform Group").property("ADBE Rotate Z").setValue(origRot); } catch (eNR) {}
          ctrlNull.moveBefore(origLyr);
        }

        var anchorRefIdx = ctrlNull ? ctrlNull.index : origLyr.index;
        var createdLayers = [];

        for (var tk = 0; tk < tokens.length; tk++) {
          var tok = tokens[tk];
          var lStr = lines[tok.lineIdx];
          var xOriginLocal = tok.lineOffsetX;
          var rTok = null;

          if (mode !== "lines") {
            measDoc.text = lStr.substring(0, tok.prefixEnd);
            measProp.setValue(measDoc);
            var rPref = meas.sourceRectAtTime(tEval, false);

            measDoc.text = tok.text;
            measProp.setValue(measDoc);
            rTok = meas.sourceRectAtTime(tEval, false);

            xOriginLocal = tok.lineOffsetX + (rPref.left + rPref.width) - (rTok.left + rTok.width);
          } else {
            measDoc.text = tok.text;
            measProp.setValue(measDoc);
            rTok = meas.sourceRectAtTime(tEval, false);
          }

          var yOriginLocal = tok.lineIdx * lineLeading;

          var newLyr = origLyr.duplicate();
          newLyr.name = (mode === "chars" ? "Chr_" : (mode === "words" ? "Wrd_" : "Ln_")) + (tk + 1) + " · " + tok.text;
          var nProp = txGetDocumentProp(newLyr);
          var nDoc = nProp.value;
          try { nDoc.justification = ParagraphJustification.LEFT_JUSTIFY; } catch (eNJ) {}
          nDoc.text = tok.text;
          nProp.setValue(nDoc);

          var nAnchor = centerAnchor ? [rTok.left + rTok.width * 0.5, rTok.top + rTok.height * 0.5] : [0, 0];
          var localTargetPt = [xOriginLocal + nAnchor[0], yOriginLocal + nAnchor[1]];

          if (ctrlNull) {
            try { newLyr.parent = null; } catch (eNP0) {}
            var nlXf = newLyr.property("ADBE Transform Group");
            try { nlXf.property("ADBE Position").dimensionsSeparated = false; } catch (eSD1) {}
            var origAnchorVal = origLyr.property("ADBE Transform Group").property("ADBE Anchor Point").valueAtTime(tEval, false);
            nlXf.property("ADBE Anchor Point").setValue(nAnchor);
            nlXf.property("ADBE Position").setValue([
              localTargetPt[0] - origAnchorVal[0],
              localTargetPt[1] - origAnchorVal[1]
            ]);
            nlXf.property("ADBE Scale").setValue([100, 100]);
            try { nlXf.property("ADBE Rotate Z").setValue(0); } catch (eNR0) {}
            newLyr.parent = ctrlNull;
          } else {
            var compPt = txLocalToCompPoint(origLyr, localTargetPt, tEval);
            var nlXf2 = newLyr.property("ADBE Transform Group");
            try { nlXf2.property("ADBE Position").dimensionsSeparated = false; } catch (eSD2) {}
            nlXf2.property("ADBE Anchor Point").setValue(nAnchor);
            nlXf2.property("ADBE Position").setValue(compPt);
            nlXf2.property("ADBE Scale").setValue(origScl);
            try { nlXf2.property("ADBE Rotate Z").setValue(origRot); } catch (eNR1) {}
            if (origParent) newLyr.parent = origParent;
          }

          if (staggerFrames > 0) {
            var shiftT = tk * staggerFrames * fd;
            var origIn = newLyr.inPoint;
            var origOut = newLyr.outPoint;
            newLyr.startTime += shiftT;
            newLyr.inPoint = origIn + shiftT;
            newLyr.outPoint = Math.max(origIn + shiftT + fd, origOut);
          }

          createdLayers.push(newLyr);
          totalCreated++;
        }

        // Order layers top-to-bottom cleanly above original/control null
        for (var k = createdLayers.length - 1; k >= 0; k--) {
          try { createdLayers[k].moveBefore(comp.layer(anchorRefIdx)); } catch (eMv) {}
          createdLayers[k].selected = true;
        }

        meas.remove();
        if (origMode === "delete") {
          origLyr.remove();
        } else if (origMode === "hide") {
          origLyr.enabled = false;
          origLyr.selected = false;
        }
      }

      if (!totalCreated) return fail("No text tokens found to separate.");
      return ok("Separated into " + totalCreated + " layer(s) (" + mode + ").", { created: totalCreated });
    } catch (errSep) {
      return fail("Separate text failed: " + errSep.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function textGetBeatMarkers() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var times = [];
    try {
      var lyr = findAudioLayer(comp);
      if (lyr) {
        var mProp = lyr.property("ADBE Marker");
        for (var i = 1; i <= mProp.numKeys; i++) times.push(mProp.keyTime(i));
      }
      if (!times.length && comp.markerProperty) {
        for (var j = 1; j <= comp.markerProperty.numKeys; j++) times.push(comp.markerProperty.keyTime(j));
      }
    } catch (eM) {}
    return ok("Found " + times.length + " marker(s).", { times: times });
  }

  function textBuildCaptions(specJson) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var spec = txParseSpec(specJson);
    if (!spec || !spec.chunks || !spec.chunks.length) return fail("No caption chunks provided.");

    var fd = comp.frameDuration > 0 ? comp.frameDuration : (1 / (comp.frameRate || 24));
    var baseOffset = Number(spec.baseOffset) || 0;
    var chunks = spec.chunks;
    var styleSpec = spec.styleSpec || {};

    // Check if user selected an existing TextLayer to act as caption typography template
    var tplDoc = null;
    var tplPos = [comp.width * 0.5, comp.height * 0.80];
    try {
      var sel = comp.selectedLayers;
      for (var si = 0; si < sel.length; si++) {
        if (sel[si] instanceof TextLayer) {
          tplDoc = txGetDocumentProp(sel[si]).value;
          tplPos = sel[si].property("ADBE Transform Group").property("ADBE Position").valueAtTime(comp.time, false);
          break;
        }
      }
    } catch (eTpl) {}

    var beatTimes = [];
    if (spec.snapBeats) {
      try {
        var aLyr = findAudioLayer(comp);
        if (aLyr) {
          var aMk = aLyr.property("ADBE Marker");
          for (var bi = 1; bi <= aMk.numKeys; bi++) beatTimes.push(aMk.keyTime(bi));
        }
      } catch (eBt) {}
    }

    app.beginUndoGroup("Aether Text AI: Build Captions");
    var created = 0;
    try {
      var firstCreated = null;
      for (var i = 0; i < chunks.length; i++) {
        var ch = chunks[i];
        var txt = String(ch.text || "").replace(/\s+$/, "");
        if (!txt) continue;

        var sT = txSnapTime(Math.max(0, baseOffset + Number(ch.start || 0)), fd);
        if (beatTimes.length) {
          var bestDt = 0.14;
          for (var b = 0; b < beatTimes.length; b++) {
            var d = Math.abs(beatTimes[b] - sT);
            if (d < bestDt) { bestDt = d; sT = txSnapTime(beatTimes[b], fd); }
          }
        }
        var eT = txSnapTime(Math.max(sT + fd * 2, baseOffset + Number(ch.end || 0)), fd);
        if (i + 1 < chunks.length) {
          var nextStart = txSnapTime(Math.max(0, baseOffset + Number(chunks[i + 1].start || 0)), fd);
          if (eT > nextStart && nextStart > sT + fd) eT = nextStart;
        }

        var lyr = comp.layers.addText(txt);
        lyr.name = "CAP " + (i + 1) + " · " + txt.substring(0, 22);
        lyr.startTime = sT;
        lyr.inPoint = sT;
        lyr.outPoint = eT;

        var prop = txGetDocumentProp(lyr);
        var doc = prop.value;
        if (tplDoc) {
          try { doc.font = tplDoc.font; } catch (eF0) {}
          try { doc.fontSize = tplDoc.fontSize; } catch (eF1) {}
          try { doc.fillColor = tplDoc.fillColor; } catch (eF2) {}
          try { doc.applyStroke = tplDoc.applyStroke; doc.strokeColor = tplDoc.strokeColor; doc.strokeWidth = tplDoc.strokeWidth; } catch (eF3) {}
          try { doc.justification = tplDoc.justification; } catch (eF4) {}
        } else {
          try { doc.fontSize = Math.max(24, Number(styleSpec.fontSize) || Math.round(comp.height * 0.056)); } catch (eS1) {}
          try { doc.fillColor = hexToAeColor(styleSpec.fillColor || "#FFFFFF"); doc.applyFill = true; } catch (eS2) {}
          if (styleSpec.strokeWidth > 0) {
            try { doc.applyStroke = true; doc.strokeColor = hexToAeColor(styleSpec.strokeColor || "#000000"); doc.strokeWidth = Number(styleSpec.strokeWidth); } catch (eS3) {}
          }
          try { doc.justification = ParagraphJustification.CENTER_JUSTIFY; } catch (eS4) {}
        }
        doc.text = txt;
        prop.setValue(doc);

        var rectT = Math.min(eT - fd * 0.5, sT + fd);
        var rect = lyr.sourceRectAtTime(rectT, false);
        lyr.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([
          rect.left + rect.width * 0.5,
          rect.top + rect.height * 0.5
        ]);
        lyr.property("ADBE Transform Group").property("ADBE Position").setValue(tplPos);

        // Optional active-word Karaoke accent highlight via native Range Selector (Units=Index, Based On=Words)
        if (spec.karaokeHighlight && ch.words && ch.words.length > 0) {
          try {
            var kGrp = lyr.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator");
            kGrp.name = "Aether Karaoke Highlight";
            var kProps = kGrp.property("ADBE Text Animator Properties");
            var kFill = kProps.addProperty("ADBE Text Fill Color");
            if (kFill) {
              var kc = hexToAeColor(spec.accentColor || "#FF4D2A");
              kFill.setValue([kc[0], kc[1], kc[2], 1]);
            }
            var kScl = kProps.addProperty("ADBE Text Scale 3D");
            if (kScl) kScl.setValue([114, 114, 100]);

            var kSel = kGrp.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
            var kAdv = kSel.property("ADBE Text Range Advanced");
            if (kAdv) {
              try { (kAdv.property("ADBE Text Range Units") || kAdv.property("Units")).setValue(2); } catch (eKU) {} // 2 = Index
              try { (kAdv.property("ADBE Text Range Type2") || kAdv.property("Based On")).setValue(3); } catch (eKB) {} // 3 = Words
            }
            var kStart = kSel.property("ADBE Text Index Start") || kSel.property("Start");
            var kEnd = kSel.property("ADBE Text Index End") || kSel.property("End");
            if (kStart && kEnd) {
              for (var wi = 0; wi < ch.words.length; wi++) {
                var wt = txSnapTime(Math.max(sT, Math.min(eT - fd, baseOffset + Number(ch.words[wi].start || 0))), fd);
                kStart.setValueAtTime(wt, wi);
                kEnd.setValueAtTime(wt, wi + 1);
              }
              for (var ki = 1; ki <= kStart.numKeys; ki++) {
                try { kStart.setInterpolationTypeAtKey(ki, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD); } catch (eKH1) {}
                try { kEnd.setInterpolationTypeAtKey(ki, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD); } catch (eKH2) {}
              }
            }
          } catch (eKar) {}
        }

        // Apply selected Text Animation Preset natively
        if (spec.animSpec && spec.animSpec.preset && spec.animSpec.preset !== "none") {
          txApplyAnimatorToLayer(lyr, spec.animSpec, comp);
        }

        // Optional static Shape Layer Pill Backdrop (zero per-frame expression overhead!)
        if (spec.createBox) {
          try {
            var padX = Math.max(8, Number(spec.boxPadX) || 28);
            var padY = Math.max(4, Number(spec.boxPadY) || 14);
            var rad = Math.max(0, Number(spec.boxRadius) || 16);
            var boxLyr = comp.layers.addShape();
            boxLyr.name = "CAP BOX " + (i + 1);
            boxLyr.startTime = sT;
            boxLyr.inPoint = sT;
            boxLyr.outPoint = eT;
            var vecGrp = boxLyr.property("ADBE Root Vectors Group");
            var grp = vecGrp.addProperty("ADBE Vector Group");
            var rectSh = grp.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
            (rectSh.property("ADBE Vector Rect Size") || rectSh.property("Size")).setValue([rect.width + padX * 2, rect.height + padY * 2]);
            (rectSh.property("ADBE Vector Rect Roundness") || rectSh.property("Roundness")).setValue(rad);
            var fillSh = grp.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
            var bc = hexToAeColor(spec.boxColor || "#0B0D14");
            (fillSh.property("ADBE Vector Fill Color") || fillSh.property("Color")).setValue([bc[0], bc[1], bc[2], 1]);
            boxLyr.property("ADBE Transform Group").property("ADBE Opacity").setValue(Math.max(10, Math.min(100, Number(spec.boxOpacity) || 84)));
            boxLyr.property("ADBE Transform Group").property("ADBE Position").setValue(tplPos);
            boxLyr.parent = lyr;
            boxLyr.property("ADBE Transform Group").property("ADBE Position").setValue([rect.left + rect.width * 0.5, rect.top + rect.height * 0.5]);
            boxLyr.moveAfter(lyr);
          } catch (eBox) {}
        }

        if (!firstCreated) firstCreated = lyr;
        created++;
      }

      return ok("Generated " + created + " caption layer(s) in composition.", { created: created });
    } catch (errCap) {
      return fail("Build captions failed: " + errCap.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function hexToAeColor(hexStr) {
    var s = String(hexStr || "").replace(/[^0-9a-fA-F]/g, "");
    if (s.length === 3) {
      s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2);
    }
    if (s.length !== 6) return [1, 1, 1];
    var r = parseInt(s.substr(0, 2), 16) / 255.0;
    var g = parseInt(s.substr(2, 2), 16) / 255.0;
    var b = parseInt(s.substr(4, 2), 16) / 255.0;
    return [r, g, b];
  }

  function aeColorToHex(arr) {
    if (!arr || arr.length < 3) return "#FFFFFF";
    function toByte(v) {
      var n = Math.max(0, Math.min(255, Math.round(Number(v) * 255)));
      var hx = n.toString(16).toUpperCase();
      return hx.length < 2 ? ("0" + hx) : hx;
    }
    return "#" + toByte(arr[0]) + toByte(arr[1]) + toByte(arr[2]);
  }

  function findShapeFillProp(grp) {
    if (!grp) return null;
    for (var i = 1; i <= grp.numProperties; i++) {
      var p = grp.property(i);
      if (!p) continue;
      if (p.matchName === "ADBE Vector Graphic - Fill" || p.matchName === "ADBE Vector Graphic - Stroke") {
        var col = p.property("ADBE Vector Fill Color") || p.property("ADBE Vector Stroke Color") || p.property("Color");
        if (col) return col;
      }
      if (p.numProperties && p.numProperties > 0) {
        var deep = findShapeFillProp(p);
        if (deep) return deep;
      }
    }
    return null;
  }

  function applyColorToLayer(hexStr) {
    var comp = getActiveComp();
    if (!comp) return fail("Open an active composition first.");
    var sel = comp.selectedLayers;
    if (!sel || !sel.length) return fail("Select one or more layers in AE to apply " + hexStr + ".");

    var rgb = hexToAeColor(hexStr);
    app.beginUndoGroup("Aether Color AI: Apply " + hexStr);
    try {
      var applied = 0;
      for (var i = 0; i < sel.length; i++) {
        var lyr = sel[i];
        var wasLocked = Boolean(lyr.locked);
        if (wasLocked) lyr.locked = false;

        if (lyr instanceof TextLayer) {
          var tdProp = lyr.property("ADBE Text Properties").property("ADBE Text Document");
          var td = tdProp.value;
          td.applyFill = true;
          td.fillColor = rgb;
          tdProp.setValue(td);
          applied++;
        } else if (lyr.matchName === "ADBE Vector Layer") {
          var shapeCol = findShapeFillProp(lyr.property("ADBE Root Vectors Group"));
          if (shapeCol) {
            shapeCol.setValue(rgb);
            applied++;
          } else {
            var fxGrpS = lyr.property("ADBE Effect Parade");
            var fxFillS = fxGrpS.property("Aether Fill") || fxGrpS.addProperty("ADBE Fill");
            if (fxFillS) {
              fxFillS.name = "Aether Fill";
              fxFillS.property("ADBE Fill-0002").setValue([rgb[0], rgb[1], rgb[2], 1]);
              applied++;
            }
          }
        } else if (lyr.source && lyr.source.mainSource && (lyr.source.mainSource instanceof SolidSource)) {
          lyr.source.mainSource.color = rgb;
          applied++;
        } else {
          var fxGrp = lyr.property("ADBE Effect Parade");
          var fxFill = fxGrp.property("Aether Fill") || fxGrp.property("Fill") || fxGrp.addProperty("ADBE Fill");
          if (fxFill) {
            fxFill.name = "Aether Fill";
            var cProp = fxFill.property("ADBE Fill-0002") || fxFill.property("Color");
            if (cProp) cProp.setValue([rgb[0], rgb[1], rgb[2], 1]);
            applied++;
          }
        }
        if (wasLocked) lyr.locked = true;
      }
      return ok("Applied " + hexStr + " to " + applied + " layer(s).");
    } catch (err) {
      return fail("Apply color failed: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function parseEs3JsonArray(rawJson) {
    if (typeof rawJson !== "string") return [];
    var s = rawJson.replace(/^\s+|\s+$/g, "");
    if (s.charAt(0) !== "[") return [];
    try {
      var parsed = eval("(" + s + ")");
      return (parsed && parsed instanceof Array) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function applyGradientToLayer(hexListJson) {
    var comp = getActiveComp();
    if (!comp) return fail("Open an active composition first.");
    var sel = comp.selectedLayers;
    if (!sel || !sel.length) return fail("Select one or more layers to apply Gradient.");

    var colors = parseEs3JsonArray(hexListJson);
    if (!colors || colors.length < 2) return fail("Gradient needs at least 2 colors.");

    app.beginUndoGroup("Aether Color AI: Apply Gradient");
    try {
      var count = 0;
      for (var i = 0; i < sel.length; i++) {
        var lyr = sel[i];
        var fxGrp = lyr.property("ADBE Effect Parade");
        if (!fxGrp) continue;

        if (colors.length <= 2) {
          var ramp = fxGrp.property("Aether Gradient") || fxGrp.addProperty("ADBE Ramp");
          if (ramp) {
            ramp.name = "Aether Gradient";
            var c1 = hexToAeColor(colors[0]);
            var c2 = hexToAeColor(colors[1]);
            (ramp.property("ADBE Ramp-0002") || ramp.property("Start Color")).setValue([c1[0], c1[1], c1[2], 1]);
            (ramp.property("ADBE Ramp-0004") || ramp.property("End Color")).setValue([c2[0], c2[1], c2[2], 1]);
            (ramp.property("ADBE Ramp-0001") || ramp.property("Start of Ramp")).setValue([0, comp.height * 0.5]);
            (ramp.property("ADBE Ramp-0003") || ramp.property("End of Ramp")).setValue([comp.width, comp.height * 0.5]);
            count++;
          }
        } else {
          var fc = fxGrp.property("Aether 4-Color Gradient") || fxGrp.addProperty("ADBE 4ColorGradient");
          if (fc) {
            fc.name = "Aether 4-Color Gradient";
            var pIds = ["ADBE 4ColorGradient-0002", "ADBE 4ColorGradient-0004", "ADBE 4ColorGradient-0006", "ADBE 4ColorGradient-0008"];
            for (var k = 0; k < 4; k++) {
              var hex = colors[Math.min(k, colors.length - 1)];
              var rgb = hexToAeColor(hex);
              var prop = fc.property(pIds[k]);
              if (prop) prop.setValue([rgb[0], rgb[1], rgb[2], 1]);
            }
            count++;
          }
        }
      }
      return ok("Applied gradient to " + count + " layer(s).");
    } catch (err) {
      return fail("Apply gradient failed: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function applyPaletteNull(hexListJson, title) {
    var comp = getActiveComp();
    if (!comp) return fail("Open an active composition first.");
    var colors = parseEs3JsonArray(hexListJson);
    if (!colors || !colors.length) return fail("No palette colors to create.");

    app.beginUndoGroup("Aether Color AI: Palette Null");
    try {
      var nullLyr = comp.layers.addNull();
      nullLyr.name = title ? ("Palette - " + String(title)) : "Aether Color Palette";
      nullLyr.guideLayer = true;
      var fxGrp = nullLyr.property("ADBE Effect Parade");
      for (var i = 0; i < colors.length; i++) {
        var ctrl = fxGrp.addProperty("ADBE Color Control");
        if (ctrl) {
          ctrl.name = "Color " + (i + 1) + " (" + colors[i] + ")";
          var rgb = hexToAeColor(colors[i]);
          var cProp = ctrl.property("ADBE Color Control-0001") || ctrl.property("Color");
          if (cProp) cProp.setValue([rgb[0], rgb[1], rgb[2], 1]);
        }
      }
      return ok('Created palette guide null "' + nullLyr.name + '" (' + colors.length + " swatches).");
    } catch (err) {
      return fail("Palette Null failed: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  function getLayerColors() {
    var comp = getActiveComp();
    if (!comp) return fail("Open an active composition first.");
    var colors = [];
    var sel = comp.selectedLayers;
    if (sel && sel.length) {
      for (var i = 0; i < sel.length && colors.length < 2; i++) {
        var lyr = sel[i];
        try {
          if (lyr instanceof TextLayer) {
            var td = lyr.property("ADBE Text Properties").property("ADBE Text Document").value;
            if (td && td.applyFill && td.fillColor) colors.push(aeColorToHex(td.fillColor));
          } else if (lyr.matchName === "ADBE Vector Layer") {
            var sp = findShapeFillProp(lyr.property("ADBE Root Vectors Group"));
            if (sp && sp.value) colors.push(aeColorToHex(sp.value));
          } else if (lyr.source && lyr.source.mainSource && (lyr.source.mainSource instanceof SolidSource)) {
            colors.push(aeColorToHex(lyr.source.mainSource.color));
          }
        } catch (eRd) {}
      }
    }
    var compBg = aeColorToHex(comp.bgColor);
    if (!colors.length) return fail("Select a Text, Shape, or Solid layer to sample colors.");
    return ok("Sampled layer color(s).", { colors: colors, compBg: compBg });
  }

  // =========================================================================
  // UPSCALE AI (IMAGE & VIDEO)
  // =========================================================================
  function upscaleBuildLayerInfo(comp, target) {
    var isStill = false;
    var filePath = "";
    var srcFps = comp.frameRate > 0 ? comp.frameRate : 24;
    try {
      if (target.source && target.source.mainSource && target.source.mainSource.isStill) isStill = true;
    } catch (eSt) {}
    try {
      if (target.source && target.source instanceof FootageItem && target.source.file && target.source.file.exists) {
        filePath = target.source.file.fsName;
        var ext = filePath.toLowerCase().replace(/^.*\./, "");
        if (ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "webp" || ext === "bmp" || ext === "tif" || ext === "tiff" || ext === "psd" || ext === "exr") {
          isStill = true;
        }
      }
    } catch (eFp) {}
    try {
      if (!isStill && target.source && target.source.frameRate > 0) srcFps = target.source.frameRate;
    } catch (eFr) {}

    var waStart = comp.workAreaStart;
    var waEnd = comp.workAreaStart + comp.workAreaDuration;
    var lIn = target.inPoint;
    var lOut = target.outPoint;
    var trimIn = Math.max(lIn, waStart);
    var trimOut = Math.min(lOut, waEnd);
    if (trimOut <= trimIn) {
      trimIn = lIn;
      trimOut = lOut;
    }
    var srcTrimIn = Math.max(0, trimIn - target.startTime);
    var srcTrimOut = Math.max(srcTrimIn + (1 / srcFps), trimOut - target.startTime);
    var w = target.width || comp.width;
    var h = target.height || comp.height;
    try {
      if (target.source && target.source.width > 0 && target.source.height > 0) {
        w = target.source.width;
        h = target.source.height;
      }
    } catch (eDim) {}

    var projDir = "";
    try {
      if (app.project && app.project.file && app.project.file.parent && app.project.file.parent.exists) {
        projDir = app.project.file.parent.fsName;
      }
    } catch (ePd) {}

    return {
      layerIndex: target.index,
      layerId: target.id,
      layerName: target.name,
      isStill: isStill,
      isProcedural: !filePath,
      filePath: filePath,
      projectDir: projDir,
      width: w,
      height: h,
      fps: Number(srcFps.toFixed(3)),
      compFps: Number((comp.frameRate || 24).toFixed(3)),
      compTime: comp.time,
      layerIn: lIn,
      layerOut: lOut,
      trimIn: trimIn,
      trimOut: trimOut,
      srcTrimIn: srcTrimIn,
      srcTrimOut: srcTrimOut,
      hasAudio: Boolean(target.hasAudio)
    };
  }

  function upscaleGetTargetLayer() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    var target = null;
    for (var i = 0; i < sel.length; i++) {
      if (sel[i].hasVideo && sel[i].width > 0 && sel[i].height > 0) {
        target = sel[i];
        break;
      }
    }
    if (!target) return fail("Select an image, video, or visual layer in timeline.");
    return ok("Layer probed.", upscaleBuildLayerInfo(comp, target));
  }

  function upscaleGetTargetLayers() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var sel = comp.selectedLayers;
    var out = [];
    for (var i = 0; i < sel.length; i++) {
      if (sel[i].hasVideo && sel[i].width > 0 && sel[i].height > 0) {
        out.push(upscaleBuildLayerInfo(comp, sel[i]));
      }
    }
    if (!out.length) return fail("Select one or more image, video, or visual layers in timeline.");
    return ok("Layers probed.", { layers: out });
  }

  function upscaleCaptureSingleFrame(layerIndex, timeSec) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var target = null;
    if (layerIndex > 0 && layerIndex <= comp.numLayers) target = comp.layer(layerIndex);
    if (!target) return fail("Target layer not found.");

    var t = (typeof timeSec === "number" && isFinite(timeSec)) ? timeSec : comp.time;
    t = clamp(t, 0, Math.max(0, comp.duration - (comp.frameDuration || 0.01)));
    var tmpPath = Folder.temp.fsName + "/aether_upscale_src_" + (new Date().getTime()) + ".png";
    var tmpFile = new File(tmpPath);
    var prevSolo = target.solo;
    var toggledSolo = false;
    try {
      if (comp.numLayers > 1 && !target.locked && !prevSolo) {
        target.solo = true;
        toggledSolo = true;
      }
      comp.saveFrameToPng(t, tmpFile);
      var checkFile = waitForPngFile(tmpFile, 4000);
      if (!checkFile.exists || checkFile.length <= 0) return fail("Failed to capture frame from AE.");
      return ok("Single frame captured.", {
        path: checkFile.fsName,
        width: comp.width,
        height: comp.height
      });
    } catch (err) {
      return fail("Frame capture error: " + err.toString());
    } finally {
      if (toggledSolo) { try { target.solo = prevSolo; } catch (eS) {} }
    }
  }

  function upscaleRenderFrameChunk(layerIndex, startTimeSec, fps, count, outDir) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var target = (layerIndex > 0 && layerIndex <= comp.numLayers) ? comp.layer(layerIndex) : null;
    if (!target) return fail("Target layer not found.");

    var dirObj = new Folder(outDir);
    if (!dirObj.exists) { try { dirObj.create(); } catch (eMk) {} }
    if (!dirObj.exists) return fail("Output chunk folder unavailable.");

    var rate = (typeof fps === "number" && fps > 0) ? fps : (comp.frameRate || 24);
    var fd = 1 / rate;
    var n = Math.max(1, Math.round(count || 1));
    var prevTime = comp.time;
    var prevSolo = target.solo;
    var toggledSolo = false;

    try {
      if (comp.numLayers > 1 && !target.locked && !prevSolo) {
        target.solo = true;
        toggledSolo = true;
      }
      var maxT = Math.max(0, comp.duration - fd * 0.1);
      for (var i = 0; i < n; i++) {
        var t = clamp(startTimeSec + (i * fd) + (fd * 0.25), 0, maxT);
        var idxStr = String(i + 1);
        while (idxStr.length < 3) idxStr = "0" + idxStr;
        var outFile = new File(dirObj.fsName + "/f_" + idxStr + ".png");
        comp.saveFrameToPng(t, outFile);
        waitForPngFile(outFile, 3000);
        if (!outFile.exists || outFile.length <= 0) {
          return fail("Frame capture failed at frame " + (i + 1) + ".");
        }
      }
      return ok("Rendered chunk.", { rendered: n });
    } catch (err) {
      return fail("Chunk render error: " + err.toString());
    } finally {
      if (toggledSolo) { try { target.solo = prevSolo; } catch (eS) {} }
      try { comp.time = prevTime; } catch (eTm) {}
    }
  }

  function upscaleApplyResult(outputPath, layerIndex, scaleFactor, replaceAndAutoScale, isImage, targetLayerId) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var f = new File(outputPath);
    if (!f.exists) return fail("Upscaled output file not found: " + outputPath);
    var sf = (typeof scaleFactor === "number" && scaleFactor > 0) ? scaleFactor : 2;

    app.beginUndoGroup("Aether: Upscale AI " + sf + "x");
    try {
      var target = findLayerByIdOrIndex(comp, targetLayerId, layerIndex);
      var io = new ImportOptions(f);
      var footage = app.project.importFile(io);
      var bin = getAetherImportBin("Upscaled");
      if (bin) { try { footage.parentFolder = bin; } catch (eBin) {} }

      if (replaceAndAutoScale && target && target.source && !target.locked) {
        target.replaceSource(footage, true);
        if (sf !== 1) {
          var xf = target.property("ADBE Transform Group");
          var sc = xf ? xf.property("ADBE Scale") : null;
          if (sc) {
            if (sc.numKeys > 0) {
              for (var k = 1; k <= sc.numKeys; k++) {
                var kv = sc.keyValue(k);
                if (kv && kv.length >= 2) {
                  var nkv = [kv[0] / sf, kv[1] / sf];
                  if (kv.length >= 3) nkv.push(kv[2]);
                  sc.setValueAtKey(k, nkv);
                }
              }
            } else {
              var sv = sc.value;
              if (sv && sv.length >= 2) {
                var nsv = [sv[0] / sf, sv[1] / sf];
                if (sv.length >= 3) nsv.push(sv[2]);
                sc.setValue(nsv);
              }
            }
          }
        }
        return ok("Layer replaced & auto-scaled (" + sf + "x).", { name: footage.name });
      }

      var newLyr = comp.layers.add(footage);
      if (target) {
        try {
          newLyr.startTime = target.inPoint;
          newLyr.inPoint = target.inPoint;
          newLyr.outPoint = target.outPoint;
          if (target.parent) newLyr.parent = target.parent;
          newLyr.moveBefore(target);
        } catch (eLyr) {}
      }
      if (sf !== 1) {
        try {
          var nXf = newLyr.property("ADBE Transform Group");
          var nSc = nXf ? nXf.property("ADBE Scale") : null;
          if (nSc && nSc.numKeys === 0) {
            var cur = nSc.value;
            nSc.setValue([cur[0] / sf, cur[1] / sf, cur.length >= 3 ? cur[2] : 100]);
          }
        } catch (eSc) {}
      }
      return ok("Upscaled " + (isImage ? "image" : "video") + " added to comp.", { name: footage.name });
    } catch (err) {
      return fail("Apply upscale error: " + err.toString());
    } finally {
      app.endUndoGroup();
    }
  }

  // =========================================================================
  // TURBO EXPORT (HEADLESS AERENDER + AUDIO SNAPSHOT)
  // =========================================================================
  function resolveAerenderBinary() {
    try {
      var pkg = Folder.appPackage.fsName;
      var isWin = ($.os && $.os.toLowerCase().indexOf("windows") !== -1);
      var cands = isWin
        ? [pkg + "\\aerender.exe", pkg + "\\Support Files\\aerender.exe"]
        : [pkg + "/aerender", pkg + "/Contents/MacOS/aerender"];
      for (var i = 0; i < cands.length; i++) {
        var f = new File(cands[i]);
        if (f.exists) return f.fsName;
      }
      return isWin ? (pkg + "\\aerender.exe") : (pkg + "/aerender");
    } catch (e) { return ""; }
  }

  function compHasActiveAudio(comp) {
    try {
      for (var i = 1; i <= comp.numLayers; i++) {
        var l = comp.layer(i);
        if (l && l.enabled && l.hasAudio && l.audioEnabled) return true;
      }
    } catch (e) {}
    return false;
  }

  function exportGetCompInfo() {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");
    var fps = comp.frameRate > 0 ? comp.frameRate : 24;
    var waStart = comp.workAreaStart;
    var waDur = comp.workAreaDuration;
    var workStartFrame = Math.max(0, Math.round(waStart * fps));
    var workEndFrame = Math.max(workStartFrame, Math.round((waStart + waDur) * fps) - 1);
    var fullEndFrame = Math.max(0, Math.round(comp.duration * fps) - 1);
    var projDir = "";
    var projName = comp.name;
    try {
      if (app.project && app.project.file && app.project.file.parent && app.project.file.parent.exists) {
        var candDir = app.project.file.parent.fsName;
        var tmpNorm = Folder.temp.fsName.toLowerCase().replace(/[\\\/]+$/, "");
        if (candDir.toLowerCase().indexOf(tmpNorm) === -1) {
          projDir = candDir;
        }
      }
    } catch (ePd) {}
    return ok("Comp ready.", {
      compName: comp.name,
      width: comp.width,
      height: comp.height,
      fps: Number(fps.toFixed(3)),
      duration: comp.duration,
      workStartSec: waStart,
      workDurSec: waDur,
      workStartFrame: workStartFrame,
      workEndFrame: workEndFrame,
      fullStartFrame: 0,
      fullEndFrame: fullEndFrame,
      hasAudio: compHasActiveAudio(comp),
      projectDir: projDir,
      aerenderPath: resolveAerenderBinary()
    });
  }

  function exportPrepareSnapshot(tempAepPath, wavOutPath, pngPatternPath, startSec, durSec, includeAudio) {
    var comp = getActiveComp();
    if (!comp) return fail("Select an active composition.");

    var origFile = null;
    try {
      if (app.project && app.project.file && app.project.file.exists) {
        var tmpNorm = Folder.temp.fsName.toLowerCase().replace(/[\\\/]+$/, "");
        if (app.project.file.fsName.toLowerCase().indexOf(tmpNorm) === -1) {
          origFile = app.project.file;
        }
      }
    } catch (eOf) {}

    var audioExported = false;
    var actualAudioPath = "";
    var rq = app.project.renderQueue;
    var prevStates = [];
    for (var i = 1; i <= rq.numItems; i++) {
      var it = rq.item(i);
      prevStates.push({ item: it, render: it.render });
      try { if (it.status === RQItemStatus.QUEUED) it.render = false; } catch (eRq) {}
    }

    if (includeAudio && wavOutPath && compHasActiveAudio(comp)) {
      var prevWaStart = comp.workAreaStart;
      var prevWaDur = comp.workAreaDuration;
      var rqAudio = null;
      try {
        comp.workAreaStart = clamp(startSec, 0, Math.max(0, comp.duration - 0.01));
        comp.workAreaDuration = clamp(durSec, 0.02, Math.max(0.02, comp.duration - comp.workAreaStart));
        rqAudio = rq.items.add(comp);
        var omAud = rqAudio.outputModule(1);
        try {
          var tpls = omAud.templates;
          for (var t = 0; t < tpls.length; t++) {
            if (/wav|aiff|audio/i.test(tpls[t])) { omAud.applyTemplate(tpls[t]); break; }
          }
        } catch (eTpl) {}
        omAud.file = new File(wavOutPath);
        rq.render();
        var actualFile = omAud.file;
        if (actualFile && actualFile.exists && actualFile.length > 0) {
          audioExported = true;
          actualAudioPath = actualFile.fsName;
        } else {
          var aifAlt = new File(wavOutPath.replace(/\.wav$/i, ".aif"));
          if (aifAlt.exists && aifAlt.length > 0) {
            audioExported = true;
            actualAudioPath = aifAlt.fsName;
          }
        }
      } catch (eAud) {
        audioExported = false;
      } finally {
        try { if (rqAudio) rqAudio.remove(); } catch (eRmA) {}
        try {
          comp.workAreaStart = prevWaStart;
          comp.workAreaDuration = prevWaDur;
        } catch (eWa) {}
      }
    }

    // Add a PNG Sequence Render Queue item into the snapshot .aep so aerender never needs -OMtemplate
    var rqPng = null;
    try {
      rqPng = rq.items.add(comp);
      var omPng = rqPng.outputModule(1);
      var appliedPngTpl = false;
      try {
        var pTpls = omPng.templates;
        for (var pt = 0; pt < pTpls.length; pt++) {
          if (/png/i.test(pTpls[pt])) { omPng.applyTemplate(pTpls[pt]); appliedPngTpl = true; break; }
        }
      } catch (ePTpl) {}
      if (!appliedPngTpl) {
        try { omPng.setSettings({ "Format": "PNG Sequence" }); } catch (eFmt) {}
      }
      if (pngPatternPath) {
        omPng.file = new File(pngPatternPath);
      }
      var snapFile = new File(tempAepPath);
      app.project.save(snapFile);
    } catch (errSave) {
      return fail("Snapshot save failed: " + errSave.toString());
    } finally {
      try { if (rqPng) rqPng.remove(); } catch (eRmP) {}
      for (var j = 0; j < prevStates.length; j++) {
        try { prevStates[j].item.render = prevStates[j].render; } catch (eSt) {}
      }
      if (origFile && origFile.exists) {
        try { app.project.save(origFile); } catch (eRest) {}
      }
    }

    return ok("Snapshot prepared.", {
      tempAepPath: tempAepPath,
      audioExported: audioExported,
      audioPath: actualAudioPath,
      aerenderPath: resolveAerenderBinary()
    });
  }

  return {
    setAnchorPoint: setAnchorPoint,
    alignLayers: alignLayers,
    distributeLayers: distributeLayers,
    createLayer: createLayer,
    openLayerProperties: openLayerProperties,
    precomposeClosed: precomposeClosed,
    decompSelected: decompSelected,
    duplicatePrecomp: duplicatePrecomp,
    sequenceLayers: sequenceLayers,
    invertLayerOrder: invertLayerOrder,
    copyEffects: copyEffects,
    pasteEffects: pasteEffects,
    batchRename: batchRename,
    renameByEffects: renameByEffects,
    dfGetSelectedClips: dfGetSelectedClips,
    dfPrepareClip: dfPrepareClip,
    dfApplyKeptFrames: dfApplyKeptFrames,
    dfCaptureFrame: dfCaptureFrame,
    dfSetupSubjectBox: dfSetupSubjectBox,
    dfClearSubjectBox: dfClearSubjectBox,
    dfProcessClip: dfProcessClip,
    dfRemoveKeyframes: dfRemoveKeyframes,
    setLinear: setLinear,
    applyCubicBezier: applyCubicBezier,
    sampleCurve: sampleCurve,
    interpGetTargetLayer: interpGetTargetLayer,
    interpGetTargetLayers: interpGetTargetLayers,
    interpRenderFrameChunk: interpRenderFrameChunk,
    importInterpolatedClip: importInterpolatedClip,
    importPassClip: importPassClip,
    rotoCaptureFrame: rotoCaptureFrame,
    importRotoClip: importRotoClip,
    preRenderLayer: preRenderLayer,
    getSelectedAudioInfo: getSelectedAudioInfo,
    addBeatMarkers: addBeatMarkers,
    addBeatMarkersNative: addBeatMarkersNative,
    snapLayersToBeats: snapLayersToBeats,
    sequenceLayersToBeats: sequenceLayersToBeats,
    importIsolatedAudio: importIsolatedAudio,
    trimCompToLayers: trimCompToLayers,
    fitLayersToComp: fitLayersToComp,
    getCompWatch: getCompWatch,
    getCompInfo: getCompInfo,
    updateCompSettings: updateCompSettings,
    compCaptureFrame: compCaptureFrame,
    centerCompSubject: centerCompSubject,
    toggleCompEffects: toggleCompEffects,
    organizeProject: organizeProject,
    removeUnusedFootage: removeUnusedFootage,
    clearAECache: clearAECache,
    sendToRenderQueue: sendToRenderQueue,
    getProjectBaseDir: getProjectBaseDir,
    pickFolder: pickFolder,
    importAsset: importAsset,
    applyFFXPreset: applyFFXPreset,
    collectProjectForShare: collectProjectForShare,
    getSelectedShareAssets: getSelectedShareAssets,
    pickShareFiles: pickShareFiles,
    pickShareDestFolder: pickShareDestFolder,
    relinkSharedProject: relinkSharedProject,
    textGetDoc: textGetDoc,
    textApply: textApply,
    textCreateLayer: textCreateLayer,
    textToFront: textToFront,
    textGetFonts: textGetFonts,
    textGetCompFonts: textGetCompFonts,
    textSeparateLayer: textSeparateLayer,
    textApplyAnimation: textApplyAnimation,
    textRemoveAnimation: textRemoveAnimation,
    textBuildCaptions: textBuildCaptions,
    textGetBeatMarkers: textGetBeatMarkers,
    applyColorToLayer: applyColorToLayer,
    applyGradientToLayer: applyGradientToLayer,
    applyPaletteNull: applyPaletteNull,
    getLayerColors: getLayerColors,
    upscaleGetTargetLayer: upscaleGetTargetLayer,
    upscaleGetTargetLayers: upscaleGetTargetLayers,
    upscaleCaptureSingleFrame: upscaleCaptureSingleFrame,
    upscaleRenderFrameChunk: upscaleRenderFrameChunk,
    upscaleApplyResult: upscaleApplyResult,
    setLayerLabelTheme: setLayerLabelTheme,
    applyLayerLabelThemeToComp: applyLayerLabelThemeToComp,
    exportGetCompInfo: exportGetCompInfo,
    exportPrepareSnapshot: exportPrepareSnapshot
  };
})();
