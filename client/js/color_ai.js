/* ==========================================================================
   AETHER — COLOR AI ENGINE
   Curated Palettes, Gradients, Brand Colors, Solids, Smart HCL Generator,
   Image / AE Frame Palette Extractor, WCAG Contrast Checker, Color Blindness
   Simulation, & Persistent Import/Export Color Library
   ========================================================================== */
(function () {
  "use strict";

  var KEY_COLOR_LIB = "aether_color_lib_v1";

  var CURATED_PALETTES = [
    { name: "#1 Cyan Tide", colors: ["#00E5FF", "#00E696", "#00D6B8", "#00A8E8", "#0077FF"] },
    { name: "#2 Nordic Mist", colors: ["#678D90", "#D1DED4", "#E9EA9A", "#FCE3C5", "#E44644"] },
    { name: "#3 Electric Berry", colors: ["#B09F9D", "#59B5D9", "#2892DF", "#8C52B5", "#8B2F6B"] },
    { name: "#4 Desert Ember", colors: ["#DF948A", "#E39B58", "#EED2B5", "#60837D", "#344C4E"] },
    { name: "#5 Editorial Wine", colors: ["#8A2331", "#F22E46", "#D97F54", "#C2C9B5", "#DE9591"] },
    { name: "#6 Retro Pop", colors: ["#DE3163", "#B59E65", "#D2DFC6", "#99BBB9", "#81727A"] },
    { name: "#7 Sunburst Citrus", colors: ["#82DFCE", "#E4DA8A", "#DFB91A", "#E25E2A", "#DE4548"] },
    { name: "#8 Oceanic Flame", colors: ["#2B627B", "#F6F6F6", "#DB6B34", "#BD3B1D", "#9B1815"] },
    { name: "#9 Matcha Crimson", colors: ["#A9F7D4", "#6FA097", "#909E6B", "#BE3646", "#DF122B"] },
    { name: "#10 Night Shift", colors: ["#2D4454", "#6B2D31", "#2B80B5", "#68BBD9", "#F5F5F5"] },
    { name: "#11 Sage Emerald", colors: ["#F9F9F9", "#F8E59E", "#A6989D", "#3A4E60", "#02B78A"] },
    { name: "#12 Tokyo Neon", colors: ["#0D0D1A", "#24194A", "#7C3AED", "#EC4899", "#22D3EE"] },
    { name: "#13 Warm Sand", colors: ["#2B2118", "#6F4E37", "#A67B5B", "#ECB176", "#FED8B1"] },
    { name: "#14 Obsidian Coral", colors: ["#0B0D14", "#181B24", "#FF4D2A", "#FFB088", "#EEF0F5"] },
    { name: "#15 Matcha Slate", colors: ["#1B2620", "#355E4B", "#659B7E", "#B7D9C4", "#F2F7F4"] },
    { name: "#16 Cyber Cobalt", colors: ["#061128", "#102B6B", "#2563EB", "#60A5FA", "#E0F2FE"] },
    { name: "#17 Sunset Cinema", colors: ["#1E152A", "#4E2A4F", "#B5446E", "#F17F55", "#FFD166"] },
    { name: "#18 Espresso Gold", colors: ["#1C1714", "#3E3229", "#8C6D46", "#D4A017", "#F7E6B6"] },
    { name: "#19 Lavender Dusk", colors: ["#1B1826", "#4A3F6B", "#8571B8", "#C4B5FD", "#F5F3FF"] },
    { name: "#20 Arctic Glacier", colors: ["#0B1D26", "#1E4D5C", "#4895AF", "#9CE0EE", "#F2FCFF"] },
    { name: "#21 Velvet Forest", colors: ["#0C1713", "#1A3A2E", "#2D6A4F", "#52B788", "#D8F3DC"] },
    { name: "#22 Terracotta Craft", colors: ["#2D1E1A", "#7A3B2E", "#C86D51", "#E5B299", "#FAF0E6"] },
    { name: "#23 Studio Monochrome", colors: ["#0A0A0B", "#27272A", "#71717A", "#D4D4D8", "#FAFAFA"] },
    { name: "#24 Acid Lime", colors: ["#0F120D", "#222A1B", "#65A30D", "#A3E635", "#ECFCCB"] }
  ];

  var CURATED_GRADIENTS = [
    { name: "Farhan", colors: ["#6A00D6", "#4F00B5"] },
    { name: "Purple", colors: ["#E0407B", "#F46B7A"] },
    { name: "Ibtesam", colors: ["#00F28A", "#00D6C9"] },
    { name: "The Sky And The Sea", colors: ["#FF9D2E", "#0C4B8E"] },
    { name: "From Ice To Fire", colors: ["#74D3FF", "#0E4C88"] },
    { name: "Blue & Orange", colors: ["#FF851B", "#0D98D8"] },
    { name: "Purple Dream", colors: ["#CE4CE8", "#9D2ED1"] },
    { name: "Blu", colors: ["#023E66", "#D6DCE0"] },
    { name: "Coral Ember", colors: ["#FF4D2A", "#F59E0B"] },
    { name: "Cobalt Pulse", colors: ["#2563EB", "#06B6D4"] },
    { name: "Midnight Aurora", colors: ["#0F172A", "#3B82F6", "#34D399"] },
    { name: "Rose Velvet", colors: ["#4C0519", "#E11D48", "#FB7185"] },
    { name: "Cyber Iris", colors: ["#7C3AED", "#EC4899"] },
    { name: "Solar Flare", colors: ["#B91C1C", "#F97316", "#FACC15"] },
    { name: "Deep Lagoon", colors: ["#064E3B", "#10B981", "#6EE7B7"] },
    { name: "Obsidian Mist", colors: ["#0B0D14", "#1E293B", "#64748B"] },
    { name: "Peach Horizon", colors: ["#FB923C", "#F472B6"] },
    { name: "Electric Mint", colors: ["#22D3EE", "#4ADE80"] },
    { name: "Crimson Noir", colors: ["#18060B", "#9F1239", "#FF4D2A"] },
    { name: "Amber Dusk", colors: ["#1E1B4B", "#D97706", "#FDE68A"] }
  ];

  var CURATED_BRANDS = [
    { name: "Adobe", colors: ["#FF0000", "#FF9A00", "#FFD400", "#B5D633", "#00A8FF", "#8B7D6B", "#7F878C"] },
    { name: "500px", colors: ["#0099E5", "#FF4C4C", "#34BF49"] },
    { name: "About.me", colors: ["#00A98F"] },
    { name: "Adyen", colors: ["#0ABF53", "#00112C"] },
    { name: "Aer Lingus", colors: ["#006241", "#78BE20", "#FFFFFF"] },
    { name: "Aetna", colors: ["#D20962", "#F47721", "#7AC143", "#00A78E", "#00BCE4", "#7D3F98"] },
    { name: "Apple", colors: ["#000000", "#555555", "#0071E3", "#F5F5F7"] },
    { name: "Discord", colors: ["#5865F2", "#57F287", "#FEE75C", "#EB459E", "#23272A"] },
    { name: "Dribbble", colors: ["#EA4C89", "#C32361", "#0D0C22", "#9E9EA7"] },
    { name: "Figma", colors: ["#F24E1E", "#FF7262", "#A259FF", "#1ABCFE", "#0ACF83"] },
    { name: "GitHub", colors: ["#0D1117", "#238636", "#2F81F7", "#F0F6FC"] },
    { name: "Google", colors: ["#4285F4", "#EA4335", "#FBBC05", "#34A853", "#FFFFFF"] },
    { name: "Instagram", colors: ["#833AB4", "#E1306C", "#F77737", "#FCAF45"] },
    { name: "Linear", colors: ["#0B0C10", "#5E6AD2", "#8A94E8", "#F4F5F8"] },
    { name: "Netflix", colors: ["#E50914", "#B20710", "#141414", "#FFFFFF"] },
    { name: "Notion", colors: ["#191919", "#FFFFFF", "#EB5757", "#2F80ED"] },
    { name: "Nvidia", colors: ["#76B900", "#1A1A1A", "#FFFFFF"] },
    { name: "Slack", colors: ["#4A154B", "#36C5F0", "#2EB67D", "#E01E5A", "#ECB22E"] },
    { name: "Spotify", colors: ["#1DB954", "#191414", "#FFFFFF"] },
    { name: "Stripe", colors: ["#635BFF", "#0A2540", "#00D4B6", "#FF7A59"] },
    { name: "TikTok", colors: ["#010101", "#EE1D52", "#69C9D0", "#FFFFFF"] },
    { name: "Twitch", colors: ["#9146FF", "#0E0E10", "#FFFFFF"] },
    { name: "Vercel", colors: ["#000000", "#111111", "#0070F3", "#FFFFFF"] },
    { name: "YouTube", colors: ["#FF0000", "#282828", "#FFFFFF"] }
  ];

  var CURATED_SOLIDS = [
    { name: "Signal Coral", hex: "#FF4D2A" },
    { name: "Crimson Red", hex: "#E6192E" },
    { name: "Electric Cobalt", hex: "#3B82F6" },
    { name: "Cyan Pulse", hex: "#06B6D4" },
    { name: "Emerald Mint", hex: "#34D399" },
    { name: "Acid Lime", hex: "#A3E635" },
    { name: "Ultraviolet", hex: "#8B5CF6" },
    { name: "Sakura Pink", hex: "#EC4899" },
    { name: "Amber Gold", hex: "#FBBF24" },
    { name: "Terracotta", hex: "#E2725B" },
    { name: "Midnight Ink", hex: "#0B0D14" },
    { name: "Obsidian Slate", hex: "#14161D" },
    { name: "Bone Ivory", hex: "#EEF0F5" },
    { name: "Warm Sand", hex: "#E5C9A8" },
    { name: "Deep Teal", hex: "#0F766E" },
    { name: "Indigo Dusk", hex: "#4338CA" },
    { name: "Magenta Pop", hex: "#D946EF" },
    { name: "Solar Orange", hex: "#F97316" },
    { name: "Sky Cerulean", hex: "#38BDF8" },
    { name: "Sage Leaf", hex: "#6B9E78" },
    { name: "Burgundy", hex: "#881337" },
    { name: "Titanium Silver", hex: "#9CA3AF" },
    { name: "Peach Cream", hex: "#FDBA74" },
    { name: "Neon Aqua", hex: "#00F5D4" }
  ];

  // -------------------- COLOR MATH HELPERS --------------------
  function normHex(h) {
    var s = String(h || "").trim().replace(/^#/, "");
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    if (!/^[0-9a-f]{6}$/i.test(s)) return "#FFFFFF";
    return "#" + s.toUpperCase();
  }

  function hexToRgb(hex) {
    var h = normHex(hex).slice(1);
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function rgbToHex(r, g, b) {
    function c(n) {
      var v = Math.max(0, Math.min(255, Math.round(n))).toString(16);
      return v.length < 2 ? "0" + v : v;
    }
    return ("#" + c(r) + c(g) + c(b)).toUpperCase();
  }

  function hslToHex(h, s, l) {
    h = ((Number(h) % 360) + 360) % 360;
    s = Math.max(0, Math.min(100, Number(s))) / 100;
    l = Math.max(0, Math.min(100, Number(l))) / 100;
    var k = function (n) { return (n + h / 30) % 12; };
    var a = s * Math.min(l, 1 - l);
    var f = function (n) { return l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); };
    return rgbToHex(f(0) * 255, f(8) * 255, f(4) * 255);
  }

  function hexToHsl(hex) {
    var rgb = hexToRgb(hex);
    var r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var h = 0, s = 0, l = (max + min) / 2;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        case b: h = (r - g) / d + 4; break;
      }
      h /= 6;
    }
    return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
  }

  function relLum(hex) {
    var rgb = hexToRgb(hex).map(function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }

  function contrastRatio(h1, h2) {
    var l1 = relLum(h1), l2 = relLum(h2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function contrastTextFor(hex) {
    return relLum(hex) > 0.36 ? "#0D0D0E" : "#F5F3EE";
  }

  // Viénot / LMS Color Blindness Simulation in sRGB space
  function simulateColorBlind(hex, mode) {
    if (mode === "normal") return normHex(hex);
    var rgb = hexToRgb(hex).map(function (c) {
      c /= 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    var r = rgb[0], g = rgb[1], b = rgb[2];
    var m;
    if (mode === "protanopia") {
      m = [
        [0.152286, 1.052583, -0.204868],
        [0.114503, 0.786281,  0.099216],
        [-0.003882, -0.048116, 1.051998]
      ];
    } else if (mode === "deuteranopia") {
      m = [
        [0.367322, 0.860646, -0.227968],
        [0.280085, 0.672501,  0.047413],
        [-0.011820, 0.042940,  0.968881]
      ];
    } else if (mode === "tritanopia") {
      m = [
        [1.255528, -0.076749, -0.178779],
        [-0.078411, 0.930809,  0.147602],
        [0.004733,  0.691367,  0.303900]
      ];
    } else {
      // Achromatopsia
      var y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      var enc = function (v) { return Math.max(0, Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)) * 255; };
      var gVal = enc(y);
      return rgbToHex(gVal, gVal, gVal);
    }
    var sr = m[0][0] * r + m[0][1] * g + m[0][2] * b;
    var sg = m[1][0] * r + m[1][1] * g + m[1][2] * b;
    var sb = m[2][0] * r + m[2][1] * g + m[2][2] * b;
    var comp = function (v) {
      v = Math.max(0, Math.min(1, v));
      return (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255;
    };
    return rgbToHex(comp(sr), comp(sg), comp(sb));
  }

  // K-Means image pixel quantization
  function extractPaletteFromPixels(rgba, width, height, count) {
    var samples = [];
    var totalPx = width * height;
    var step = Math.max(1, Math.floor(totalPx / 2400));
    for (var i = 0; i < rgba.length; i += 4 * step) {
      if (rgba[i + 3] < 120) continue;
      samples.push([rgba[i], rgba[i + 1], rgba[i + 2]]);
    }
    if (!samples.length) return ["#1F2937", "#3B82F6", "#60A5FA", "#F59E0B", "#EEF0F5"].slice(0, count);

    // K-means++ deterministic-ish farthest initialization for vibrant separated picks
    var centroids = [samples[Math.floor(samples.length * 0.25)].slice()];
    while (centroids.length < count) {
      var bestIdx = 0, bestDist = -1;
      for (var s = 0; s < samples.length; s += 2) {
        var p = samples[s];
        var minD = Infinity;
        for (var c = 0; c < centroids.length; c++) {
          var q = centroids[c];
          var d = (p[0] - q[0]) * (p[0] - q[0]) + (p[1] - q[1]) * (p[1] - q[1]) + (p[2] - q[2]) * (p[2] - q[2]);
          if (d < minD) minD = d;
        }
        if (minD > bestDist) { bestDist = minD; bestIdx = s; }
      }
      centroids.push(samples[bestIdx].slice());
    }

    for (var iter = 0; iter < 8; iter++) {
      var sums = [];
      for (var k = 0; k < centroids.length; k++) sums.push([0, 0, 0, 0]);
      for (var si = 0; si < samples.length; si++) {
        var sp = samples[si];
        var bi = 0, bd = Infinity;
        for (var ci = 0; ci < centroids.length; ci++) {
          var cc = centroids[ci];
          var cd = (sp[0] - cc[0]) * (sp[0] - cc[0]) + (sp[1] - cc[1]) * (sp[1] - cc[1]) + (sp[2] - cc[2]) * (sp[2] - cc[2]);
          if (cd < bd) { bd = cd; bi = ci; }
        }
        sums[bi][0] += sp[0];
        sums[bi][1] += sp[1];
        sums[bi][2] += sp[2];
        sums[bi][3] += 1;
      }
      for (var ui = 0; ui < centroids.length; ui++) {
        if (sums[ui][3] > 0) {
          centroids[ui] = [
            sums[ui][0] / sums[ui][3],
            sums[ui][1] / sums[ui][3],
            sums[ui][2] / sums[ui][3]
          ];
        }
      }
    }

    // Sort extracted colors by hue / luminance for visual harmony
    var out = [];
    var seen = {};
    centroids.forEach(function (rgb) {
      var hx = rgbToHex(rgb[0], rgb[1], rgb[2]);
      if (!seen[hx]) { seen[hx] = true; out.push(hx); }
    });
    while (out.length < count) {
      var last = hexToHsl(out[out.length - 1] || "#3B82F6");
      out.push(hslToHex((last[0] + 45) % 360, Math.max(30, last[1]), Math.min(82, last[2] + 12)));
    }
    out.sort(function (a, b) {
      return hexToHsl(a)[2] - hexToHsl(b)[2];
    });
    return out.slice(0, count);
  }

  // Smart HCL / Harmony Palette Generator (inspired by Coco Smart Palette Generator)
  function generateSmartPalette(opts) {
    var count = Math.max(2, Math.min(8, Number(opts.count) || 5));
    var baseH = Number(opts.h);
    var baseS = Number(opts.c);
    var baseL = Number(opts.l);
    var mode = opts.harmony || "all";
    var algo = opts.algo || "hard";
    var locked = opts.locked || {};
    var prev = opts.current || opts.colors || [];

    var result = [];
    var spread = algo === "hard" ? 42 : 24;
    for (var i = 0; i < count; i++) {
      if (locked[i] && prev[i]) {
        result.push(normHex(prev[i]));
        continue;
      }
      var frac = count > 1 ? i / (count - 1) : 0.5;
      var jitter = (Math.random() - 0.5) * (algo === "hard" ? 26 : 12);
      var h = baseH, s = baseS, l = baseL;

      if (mode === "analogous") {
        h = baseH + (frac - 0.5) * 85 + jitter * 0.4;
        l = Math.max(16, Math.min(88, baseL + (frac - 0.5) * 44));
        s = Math.max(24, Math.min(96, baseS + (Math.random() - 0.5) * 18));
      } else if (mode === "complementary") {
        h = (i % 2 === 0 ? baseH : baseH + 180) + jitter * 0.5;
        l = Math.max(18, Math.min(88, 22 + frac * 62));
        s = Math.max(30, Math.min(95, baseS + (Math.random() - 0.5) * 20));
      } else if (mode === "triadic") {
        h = baseH + (i % 3) * 120 + jitter * 0.35;
        l = Math.max(20, Math.min(86, 26 + frac * 54));
        s = Math.max(35, Math.min(95, baseS + (Math.random() - 0.5) * 16));
      } else if (mode === "split") {
        var offs = [0, 150, 210, 30, 180];
        h = baseH + offs[i % offs.length] + jitter * 0.3;
        l = Math.max(18, Math.min(86, baseL + (frac - 0.5) * 38));
      } else if (mode === "mono") {
        h = baseH + jitter * 0.15;
        s = Math.max(10, Math.min(95, baseS * (0.45 + frac * 0.65)));
        l = Math.max(12, Math.min(92, 16 + frac * 72));
      } else if (mode === "warm") {
        h = (340 + frac * 80 + jitter * 0.4) % 360;
        s = Math.max(45, Math.min(96, baseS));
        l = Math.max(22, Math.min(84, 28 + frac * 52));
      } else if (mode === "cool") {
        h = 165 + frac * 115 + jitter * 0.4;
        s = Math.max(40, Math.min(95, baseS));
        l = Math.max(20, Math.min(86, 24 + frac * 56));
      } else if (mode === "pastel") {
        h = (baseH + i * (360 / count) * 0.65 + jitter) % 360;
        s = Math.max(38, Math.min(72, 48 + Math.random() * 24));
        l = Math.max(68, Math.min(90, 74 + Math.random() * 14));
      } else {
        // All Colors balanced force-vector dispersion
        h = (baseH + i * (spread + 18) + jitter) % 360;
        s = Math.max(28, Math.min(96, baseS + (Math.random() - 0.5) * 34));
        l = Math.max(18, Math.min(88, 22 + frac * 62 + (Math.random() - 0.5) * 12));
      }
      result.push(hslToHex(h, s, l));
    }
    return result;
  }

  // -------------------- MAIN INITIALIZER --------------------
  window.initColorAI = function (deps) {
    var root = document.getElementById("color-ai-root");
    if (!root || root._inited) return;
    root._inited = true;

    var runJSX = deps.runJSX;
    var setStatus = deps.setStatus;
    var copyText = deps.copyText;
    var readStore = deps.readStore;
    var writeStore = deps.writeStore;
    var decodePngDataUrl = deps.decodePngDataUrl;
    var esc = deps.esc;

    function loadLib() {
      try {
        var raw = JSON.parse(readStore(KEY_COLOR_LIB) || "null");
        if (raw && typeof raw === "object") {
          return {
            palettes: Array.isArray(raw.palettes) ? raw.palettes : [],
            solids: Array.isArray(raw.solids) ? raw.solids : [],
            gradients: Array.isArray(raw.gradients) ? raw.gradients : []
          };
        }
      } catch (e) {}
      return { palettes: [], solids: [], gradients: [] };
    }

    function saveLib(lib) {
      writeStore(KEY_COLOR_LIB, JSON.stringify(lib));
    }

    var state = {
      tool: "palettes",
      search: "",
      activeName: CURATED_PALETTES[0].name,
      activeKind: "palette",
      activeColors: CURATED_PALETTES[0].colors.slice(),
      gen: {
        count: 5,
        harmony: "all",
        algo: "hard",
        h: 210,
        c: 78,
        l: 56,
        locked: {},
        colors: ["#3B82F6", "#60A5FA", "#34D399", "#F59E0B", "#EEF0F5"]
      },
      ext: {
        count: 5,
        colors: [],
        dataUrl: ""
      },
      contrast: {
        fg: "#EEF0F5",
        bg: "#11141C"
      },
      blindMode: "deuteranopia",
      lib: loadLib()
    };

    function escHtml(s) {
      return String(s || "").replace(/[&<>"']/g, function (m) {
        return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[m];
      });
    }

    function setActivePalette(name, colors, kind) {
      state.activeName = name || "Custom palette";
      state.activeColors = (colors || []).map(normHex);
      state.activeKind = kind || (state.activeColors.length === 1 ? "solid" : "palette");
      renderActiveDock();
      if (state.tool === "blind") renderBlindness();
    }

    function copyHex(hex, applyInAeToo) {
      var h = normHex(hex);
      copyText(h, function () {
        setStatus("Copied " + h + (applyInAeToo ? " · Applying in AE..." : " to clipboard."), "ok");
      }, function () {
        setStatus("Color: " + h, "ok");
      });
      if (applyInAeToo) {
        runJSX('Aether.applyColorToLayer("' + esc(h) + '")');
      }
    }

    function renderActiveDock() {
      var dock = document.getElementById("cai-active-dock");
      if (!dock) return;
      var strip = document.getElementById("cai-active-strip");
      var titleEl = document.getElementById("cai-active-title");
      if (titleEl) titleEl.textContent = state.activeName;
      if (!strip) return;

      if (state.activeKind === "gradient" && state.activeColors.length >= 2) {
        strip.innerHTML =
          '<div class="cai-grad-bar" style="background:linear-gradient(90deg, ' + state.activeColors.join(",") + ');" title="Click stops below to copy"></div>' +
          '<div class="cai-swatch-row">' +
          state.activeColors.map(function (c) {
            return '<button type="button" class="cai-chip-swatch" data-hex="' + c + '" title="Click: Copy ' + c + ' · Shift+Click: Apply solid">' +
              '<span class="cai-chip-dot" style="background:' + c + ';"></span><span>' + c + '</span></button>';
          }).join("") +
          "</div>";
      } else {
        strip.innerHTML =
          '<div class="cai-palette-bar">' +
          state.activeColors.map(function (c) {
            return '<button type="button" class="cai-bar-seg" data-hex="' + c + '" style="background:' + c + ';color:' + contrastTextFor(c) + ';" title="Click: Copy ' + c + ' · Shift+Click: Apply in AE">' +
              '<span>' + c + "</span></button>";
          }).join("") +
          "</div>";
      }

      strip.querySelectorAll("[data-hex]").forEach(function (b) {
        b.addEventListener("click", function (e) {
          copyHex(b.getAttribute("data-hex"), e.shiftKey);
        });
      });
    }

    // -------------------- VIEW SWITCHER --------------------
    var modeSeg = document.getElementById("cai-mode-seg");
    if (modeSeg) {
      modeSeg.querySelectorAll("[data-caitool]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          state.tool = btn.getAttribute("data-caitool") || "palettes";
          modeSeg.querySelectorAll("[data-caitool]").forEach(function (x) {
            x.classList.toggle("active", x === btn);
          });
          syncToolView();
        });
      });
    }

    function syncToolView() {
      var t = state.tool;
      root.querySelectorAll(".cai-pane").forEach(function (p) {
        p.style.display = (p.getAttribute("data-caipane") === t) ? "" : "none";
      });
      if (t === "palettes" || t === "gradients" || t === "brands" || t === "solids") {
        var browsePane = root.querySelector('.cai-pane[data-caipane="browse"]');
        if (browsePane) browsePane.style.display = "";
        renderBrowseGrid();
      } else if (t === "smart") {
        renderSmartGen();
      } else if (t === "extract") {
        renderExtract();
      } else if (t === "contrast") {
        renderContrast();
      } else if (t === "blind") {
        renderBlindness();
      } else if (t === "library") {
        renderSavedLibrary();
      }
    }

    // -------------------- BROWSE (PALETTES / GRADIENTS / BRANDS / SOLIDS) --------------------
    var searchIn = document.getElementById("cai-search-in");
    if (searchIn) {
      searchIn.addEventListener("input", function () {
        state.search = searchIn.value.trim().toLowerCase();
        renderBrowseGrid();
      });
    }

    function renderBrowseGrid() {
      var grid = document.getElementById("cai-browse-grid");
      if (!grid) return;
      var q = state.search;
      var tool = state.tool;

      if (tool === "palettes" || tool === "brands") {
        var list = (tool === "brands" ? CURATED_BRANDS : CURATED_PALETTES).filter(function (item) {
          if (!q) return true;
          if (item.name.toLowerCase().indexOf(q) !== -1) return true;
          return item.colors.some(function (c) { return c.toLowerCase().indexOf(q) !== -1; });
        });
        if (!list.length) {
          grid.innerHTML = '<div class="cai-empty">No matching palettes</div>';
          return;
        }
        grid.innerHTML = list.map(function (item, idx) {
          var segs = item.colors.map(function (c) {
            return '<button type="button" class="cai-card-seg" data-hex="' + c + '" style="background:' + c + ';" title="' + c + ' (Click: Copy · Shift: Apply)"></button>';
          }).join("");
          return '<div class="cai-card" data-bidx="' + idx + '">' +
            '<div class="cai-card-swatches">' + segs + "</div>" +
            '<div class="cai-card-foot">' +
              '<button type="button" class="cai-card-name" data-select="' + idx + '" title="Load into Active Dock">' + escHtml(item.name) + "</button>" +
              '<button type="button" class="cai-card-save" data-save="' + idx + '" title="Save to Color Library">+</button>' +
            "</div>" +
          "</div>";
        }).join("");

        grid.querySelectorAll(".cai-card-seg").forEach(function (b) {
          b.addEventListener("click", function (e) {
            var card = b.closest(".cai-card");
            var idx = Number(card.getAttribute("data-bidx"));
            var item = list[idx];
            if (item) setActivePalette(item.name, item.colors, "palette");
            copyHex(b.getAttribute("data-hex"), e.shiftKey);
          });
        });
        grid.querySelectorAll("[data-select]").forEach(function (b) {
          b.addEventListener("click", function () {
            var item = list[Number(b.getAttribute("data-select"))];
            if (item) {
              setActivePalette(item.name, item.colors, "palette");
              setStatus("Selected " + item.name + ".", "ok");
            }
          });
        });
        grid.querySelectorAll("[data-save]").forEach(function (b) {
          b.addEventListener("click", function () {
            var item = list[Number(b.getAttribute("data-save"))];
            if (!item) return;
            addToSavedLibrary("palettes", { name: item.name, colors: item.colors.slice() });
          });
        });
      } else if (tool === "gradients") {
        var glist = CURATED_GRADIENTS.filter(function (item) {
          if (!q) return true;
          if (item.name.toLowerCase().indexOf(q) !== -1) return true;
          return item.colors.some(function (c) { return c.toLowerCase().indexOf(q) !== -1; });
        });
        if (!glist.length) {
          grid.innerHTML = '<div class="cai-empty">No matching gradients</div>';
          return;
        }
        grid.innerHTML = glist.map(function (item, idx) {
          var bg = "linear-gradient(90deg, " + item.colors.join(",") + ")";
          return '<div class="cai-card" data-gidx="' + idx + '">' +
            '<button type="button" class="cai-card-grad" data-gapply="' + idx + '" style="background:' + bg + ';" title="' + item.colors.join(" → ") + ' (Click: Select · Shift: Apply Gradient in AE)"></button>' +
            '<div class="cai-card-foot">' +
              '<button type="button" class="cai-card-name" data-gapply="' + idx + '">' + escHtml(item.name) + "</button>" +
              '<button type="button" class="cai-card-save" data-gsave="' + idx + '" title="Save Gradient to Library">+</button>' +
            "</div>" +
          "</div>";
        }).join("");

        grid.querySelectorAll("[data-gapply]").forEach(function (b) {
          b.addEventListener("click", function (e) {
            var item = glist[Number(b.getAttribute("data-gapply"))];
            if (!item) return;
            setActivePalette(item.name, item.colors, "gradient");
            var cssGrad = "linear-gradient(90deg, " + item.colors.join(", ") + ")";
            copyText(cssGrad);
            if (e.shiftKey) {
              runJSX('Aether.applyGradientToLayer("' + esc(JSON.stringify(item.colors)) + '")');
            } else {
              setStatus(item.name + " (" + item.colors.join(" → ") + ") copied.", "ok");
            }
          });
        });
        grid.querySelectorAll("[data-gsave]").forEach(function (b) {
          b.addEventListener("click", function () {
            var item = glist[Number(b.getAttribute("data-gsave"))];
            if (item) addToSavedLibrary("gradients", { name: item.name, colors: item.colors.slice() });
          });
        });
      } else if (tool === "solids") {
        var slist = CURATED_SOLIDS.filter(function (item) {
          if (!q) return true;
          return item.name.toLowerCase().indexOf(q) !== -1 || item.hex.toLowerCase().indexOf(q) !== -1;
        });
        if (!slist.length) {
          grid.innerHTML = '<div class="cai-empty">No matching colors</div>';
          return;
        }
        grid.innerHTML = slist.map(function (item, idx) {
          return '<div class="cai-card">' +
            '<button type="button" class="cai-card-grad" data-sapply="' + idx + '" style="background:' + item.hex + ';" title="Click: Copy ' + item.hex + ' · Shift+Click: Apply in AE"></button>' +
            '<div class="cai-card-foot">' +
              '<button type="button" class="cai-card-name" data-sapply="' + idx + '">' + escHtml(item.name) + "</button>" +
              '<button type="button" class="cai-card-save" data-ssave="' + idx + '" title="Save Solid to Library">+</button>' +
            "</div>" +
          "</div>";
        }).join("");

        grid.querySelectorAll("[data-sapply]").forEach(function (b) {
          b.addEventListener("click", function (e) {
            var item = slist[Number(b.getAttribute("data-sapply"))];
            if (!item) return;
            setActivePalette(item.name, [item.hex], "solid");
            copyHex(item.hex, e.shiftKey);
          });
        });
        grid.querySelectorAll("[data-ssave]").forEach(function (b) {
          b.addEventListener("click", function () {
            var item = slist[Number(b.getAttribute("data-ssave"))];
            if (item) addToSavedLibrary("solids", { name: item.name, hex: item.hex });
          });
        });
      }
    }

    // -------------------- SMART PALETTE GENERATOR (HCL AI) --------------------
    var elCount = document.getElementById("cai-gen-count");
    var elHarm = document.getElementById("cai-gen-harmony");
    var elAlgo = document.getElementById("cai-gen-algo");
    var elH = document.getElementById("cai-gen-h");
    var elC = document.getElementById("cai-gen-c");
    var elL = document.getElementById("cai-gen-l");
    var btnGen = document.getElementById("btn-cai-generate");

    if (elCount) {
      elCount.addEventListener("change", function () {
        state.gen.count = Math.max(2, Math.min(8, Number(elCount.value) || 5));
        state.gen.colors = generateSmartPalette(state.gen);
        renderSmartGen();
        setActivePalette("Smart (" + state.gen.harmony + ")", state.gen.colors, "palette");
      });
    }
    if (elHarm) {
      elHarm.addEventListener("change", function () {
        state.gen.harmony = elHarm.value;
        state.gen.colors = generateSmartPalette(state.gen);
        renderSmartGen();
        setActivePalette("Smart (" + state.gen.harmony + ")", state.gen.colors, "palette");
      });
    }
    if (elAlgo) {
      elAlgo.addEventListener("change", function () {
        state.gen.algo = elAlgo.value;
        state.gen.colors = generateSmartPalette(state.gen);
        renderSmartGen();
        setActivePalette("Smart (" + state.gen.harmony + ")", state.gen.colors, "palette");
      });
    }
    [
      [elH, "h", "cai-gen-h-val"],
      [elC, "c", "cai-gen-c-val"],
      [elL, "l", "cai-gen-l-val"]
    ].forEach(function (pair) {
      var sl = pair[0], key = pair[1], lblId = pair[2];
      if (!sl) return;
      sl.addEventListener("input", function () {
        state.gen[key] = Number(sl.value);
        var lbl = document.getElementById(lblId);
        if (lbl) lbl.textContent = String(sl.value);
      });
    });
    if (btnGen) {
      btnGen.addEventListener("click", function () {
        state.gen.colors = generateSmartPalette(state.gen);
        renderSmartGen();
        setActivePalette("Smart (" + state.gen.harmony + ")", state.gen.colors, "palette");
        setStatus("Generated " + state.gen.colors.length + "-color " + state.gen.harmony + " palette.", "ok");
      });
    }

    function renderSmartGen() {
      var wrap = document.getElementById("cai-gen-swatches");
      if (!wrap) return;
      var cols = state.gen.colors;
      wrap.innerHTML = cols.map(function (hex, idx) {
        var isLocked = Boolean(state.gen.locked[idx]);
        var fg = contrastTextFor(hex);
        return '<div class="cai-gen-swatch" style="background:' + hex + ';color:' + fg + ';">' +
          '<button type="button" class="cai-gen-lock' + (isLocked ? " is-locked" : "") + '" data-lock="' + idx + '" title="' + (isLocked ? "Unlock swatch" : "Lock swatch") + '">' + (isLocked ? "●" : "○") + "</button>" +
          '<button type="button" class="cai-gen-hex" data-ghex="' + hex + '" title="Click: Copy · Shift: Apply">' + hex + "</button>" +
        "</div>";
      }).join("");
      wrap.querySelectorAll("[data-lock]").forEach(function (b) {
        b.addEventListener("click", function (e) {
          e.stopPropagation();
          var i = Number(b.getAttribute("data-lock"));
          state.gen.locked[i] = !state.gen.locked[i];
          renderSmartGen();
        });
      });
      wrap.querySelectorAll("[data-ghex]").forEach(function (b) {
        b.addEventListener("click", function (e) {
          copyHex(b.getAttribute("data-ghex"), e.shiftKey);
        });
      });
    }

    // -------------------- IMAGE / AE FRAME PALETTE EXTRACTOR --------------------
    var extFileIn = document.getElementById("cai-ext-file");
    var extZone = document.getElementById("cai-ext-zone");
    var extUploadBtn = document.getElementById("btn-cai-ext-upload");
    var extCompBtn = document.getElementById("btn-cai-ext-comp");
    var extCountEl = document.getElementById("cai-ext-count");

    function processImageSrcForPalette(srcUrl, sourceLabel) {
      var img = new Image();
      img.onload = function () {
        var cv = document.createElement("canvas");
        var maxSide = 96;
        var scale = Math.min(1, maxSide / Math.max(1, img.width, img.height));
        cv.width = Math.max(16, Math.round(img.width * scale));
        cv.height = Math.max(16, Math.round(img.height * scale));
        var ctx = cv.getContext("2d");
        ctx.drawImage(img, 0, 0, cv.width, cv.height);
        var data = ctx.getImageData(0, 0, cv.width, cv.height).data;
        state.ext.dataUrl = srcUrl;
        state.ext.colors = extractPaletteFromPixels(data, cv.width, cv.height, state.ext.count);
        renderExtract();
        setActivePalette(sourceLabel || "Extracted palette", state.ext.colors, "palette");
        setStatus("Extracted " + state.ext.colors.length + " dominant colors.", "ok");
      };
      img.onerror = function () {
        setStatus("Could not decode image for palette extraction.", "error");
      };
      img.src = srcUrl;
    }

    function readFileToPalette(file) {
      if (!file || !/^image\//i.test(file.type || "image/png")) {
        setStatus("Choose an image file (PNG, JPG, WebP).", "warn");
        return;
      }
      var reader = new FileReader();
      reader.onload = function (ev) {
        processImageSrcForPalette(ev.target.result, file.name.replace(/\.[^.]+$/, ""));
      };
      reader.readAsDataURL(file);
    }

    if (extUploadBtn && extFileIn) {
      extUploadBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        extFileIn.click();
      });
    }
    if (extFileIn) {
      extFileIn.addEventListener("change", function () {
        if (extFileIn.files && extFileIn.files[0]) readFileToPalette(extFileIn.files[0]);
        extFileIn.value = "";
      });
    }
    if (extZone) {
      extZone.addEventListener("click", function () { if (extFileIn) extFileIn.click(); });
      extZone.addEventListener("dragover", function (e) { e.preventDefault(); extZone.classList.add("is-drag"); });
      extZone.addEventListener("dragleave", function () { extZone.classList.remove("is-drag"); });
      extZone.addEventListener("drop", function (e) {
        e.preventDefault();
        extZone.classList.remove("is-drag");
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          readFileToPalette(e.dataTransfer.files[0]);
        }
      });
    }
    if (extCompBtn) {
      extCompBtn.addEventListener("click", function () {
        setStatus("Capturing active comp frame...", "ok");
        runJSX("Aether.compCaptureFrame()", function (data) {
          if (!data || !data.path) return;
          var url = decodePngDataUrl(data.path);
          if (url) processImageSrcForPalette(url, "Comp Frame");
        });
      });
    }
    if (extCountEl) {
      extCountEl.addEventListener("change", function () {
        state.ext.count = Math.max(3, Math.min(8, Number(extCountEl.value) || 5));
        if (state.ext.dataUrl) processImageSrcForPalette(state.ext.dataUrl, "Extracted");
      });
    }

    function renderExtract() {
      var prevImg = document.getElementById("cai-ext-img");
      var emptyEl = document.getElementById("cai-ext-empty");
      var outEl = document.getElementById("cai-ext-out");
      if (prevImg && emptyEl) {
        if (state.ext.dataUrl) {
          prevImg.src = state.ext.dataUrl;
          prevImg.style.display = "block";
          emptyEl.style.display = "none";
        } else {
          prevImg.style.display = "none";
          emptyEl.style.display = "";
        }
      }
      if (!outEl) return;
      if (!state.ext.colors.length) {
        outEl.innerHTML = "";
        return;
      }
      outEl.innerHTML =
        '<div class="cai-palette-bar">' +
        state.ext.colors.map(function (c) {
          return '<button type="button" class="cai-bar-seg" data-ehex="' + c + '" style="background:' + c + ';color:' + contrastTextFor(c) + ';" title="' + c + '">' + c + "</button>";
        }).join("") +
        "</div>";
      outEl.querySelectorAll("[data-ehex]").forEach(function (b) {
        b.addEventListener("click", function (e) { copyHex(b.getAttribute("data-ehex"), e.shiftKey); });
      });
    }

    // -------------------- CONTRAST CHECKER (WCAG) --------------------
    var ctrFgPick = document.getElementById("cai-ctr-fg-pick");
    var ctrFgHex = document.getElementById("cai-ctr-fg-hex");
    var ctrBgPick = document.getElementById("cai-ctr-bg-pick");
    var ctrBgHex = document.getElementById("cai-ctr-bg-hex");
    var ctrSwapBtn = document.getElementById("btn-cai-ctr-swap");
    var ctrReadBtn = document.getElementById("btn-cai-ctr-read");

    function updateContrastPair(fg, bg) {
      state.contrast.fg = normHex(fg);
      state.contrast.bg = normHex(bg);
      renderContrast();
    }

    if (ctrFgPick) ctrFgPick.addEventListener("input", function () { updateContrastPair(ctrFgPick.value, state.contrast.bg); });
    if (ctrBgPick) ctrBgPick.addEventListener("input", function () { updateContrastPair(state.contrast.fg, ctrBgPick.value); });
    if (ctrFgHex) ctrFgHex.addEventListener("change", function () { updateContrastPair(ctrFgHex.value, state.contrast.bg); });
    if (ctrBgHex) ctrBgHex.addEventListener("change", function () { updateContrastPair(state.contrast.fg, ctrBgHex.value); });
    if (ctrSwapBtn) {
      ctrSwapBtn.addEventListener("click", function () {
        updateContrastPair(state.contrast.bg, state.contrast.fg);
      });
    }
    if (ctrReadBtn) {
      ctrReadBtn.addEventListener("click", function () {
        runJSX("Aether.getLayerColors()", function (data) {
          if (!data || !data.colors || !data.colors.length) return;
          var fg = data.colors[0] || state.contrast.fg;
          var bg = data.colors[1] || data.compBg || state.contrast.bg;
          updateContrastPair(fg, bg);
          setStatus("Loaded colors from active AE selection.", "ok");
        });
      });
    }

    function renderContrast() {
      var fg = state.contrast.fg, bg = state.contrast.bg;
      if (ctrFgPick) ctrFgPick.value = fg;
      if (ctrFgHex) ctrFgHex.value = fg;
      if (ctrBgPick) ctrBgPick.value = bg;
      if (ctrBgHex) ctrBgHex.value = bg;

      var sqBg = document.getElementById("cai-ctr-box-bg");
      var sqFg = document.getElementById("cai-ctr-box-fg");
      if (sqBg) sqBg.style.background = bg;
      if (sqFg) {
        sqFg.style.background = bg;
        sqFg.style.color = fg;
        sqFg.style.borderColor = fg;
      }

      var ratio = contrastRatio(fg, bg);
      var ratioEl = document.getElementById("cai-ctr-ratio");
      if (ratioEl) ratioEl.textContent = ratio.toFixed(2) + ":1";

      function setBadge(id, pass) {
        var el = document.getElementById(id);
        if (!el) return;
        el.textContent = pass ? "PASS" : "FAIL";
        el.classList.toggle("is-pass", pass);
        el.classList.toggle("is-fail", !pass);
      }
      setBadge("cai-wcag-naa", ratio >= 4.5);
      setBadge("cai-wcag-naaa", ratio >= 7.0);
      setBadge("cai-wcag-laa", ratio >= 3.0);
      setBadge("cai-wcag-laaa", ratio >= 4.5);
    }

    // -------------------- COLOR BLIND SIMULATION --------------------
    var blindSeg = document.getElementById("cai-blind-seg");
    if (blindSeg) {
      blindSeg.querySelectorAll("[data-cbmode]").forEach(function (b) {
        b.addEventListener("click", function () {
          state.blindMode = b.getAttribute("data-cbmode");
          blindSeg.querySelectorAll("[data-cbmode]").forEach(function (x) { x.classList.toggle("active", x === b); });
          renderBlindness();
        });
      });
    }

    function renderBlindness() {
      var origEl = document.getElementById("cai-cb-orig");
      var simEl = document.getElementById("cai-cb-sim");
      var cols = state.activeColors.length ? state.activeColors : ["#FF4D2A", "#34D399", "#3B82F6", "#FBBF24", "#EEF0F5"];
      if (origEl) {
        origEl.innerHTML = cols.map(function (c) {
          return '<div class="cai-cb-cell" style="background:' + c + ';color:' + contrastTextFor(c) + ';"><span>' + c + "</span></div>";
        }).join("");
      }
      if (simEl) {
        simEl.innerHTML = cols.map(function (c) {
          var s = simulateColorBlind(c, state.blindMode);
          return '<button type="button" class="cai-cb-cell" data-shex="' + s + '" style="background:' + s + ';color:' + contrastTextFor(s) + ';" title="Simulated ' + s + ' (Click: Copy)"><span>' + s + "</span></button>";
        }).join("");
        simEl.querySelectorAll("[data-shex]").forEach(function (b) {
          b.addEventListener("click", function (e) { copyHex(b.getAttribute("data-shex"), e.shiftKey); });
        });
      }
    }

    // -------------------- PERSISTENT COLOR LIBRARY --------------------
    function addToSavedLibrary(bucket, entry) {
      state.lib[bucket] = state.lib[bucket] || [];
      state.lib[bucket].unshift(entry);
      if (state.lib[bucket].length > 80) state.lib[bucket].length = 80;
      saveLib(state.lib);
      setStatus("Saved \"" + entry.name + "\" to Color Library.", "ok");
      if (state.tool === "library") renderSavedLibrary();
    }

    function renderSavedLibrary() {
      var host = document.getElementById("cai-lib-sections");
      if (!host) return;
      var lib = state.lib;
      function renderSection(title, items, bucket) {
        if (!items.length) {
          return '<div class="cai-lib-sec"><div class="cai-lib-sec-title">' + title + '</div><div class="cai-lib-empty">None saved yet</div></div>';
        }
        var rows = items.map(function (it, idx) {
          var cols = it.colors || [it.hex];
          var bg = bucket === "gradients"
            ? '<div class="cai-lib-swatch" style="background:linear-gradient(90deg,' + cols.join(",") + ');"></div>'
            : '<div class="cai-lib-swatch">' + cols.map(function (c) { return '<span style="background:' + c + ';"></span>'; }).join("") + "</div>";
          return '<div class="cai-lib-row">' +
            bg +
            '<span class="cai-lib-name" title="' + escHtml(it.name) + '">' + escHtml(it.name) + "</span>" +
            '<button type="button" class="icon-sq cai-lib-use" data-bucket="' + bucket + '" data-idx="' + idx + '" title="Load &amp; Apply">Use</button>' +
            '<button type="button" class="icon-sq cai-lib-del" data-bucket="' + bucket + '" data-idx="' + idx + '" title="Delete">×</button>' +
          "</div>";
        }).join("");
        return '<div class="cai-lib-sec"><div class="cai-lib-sec-title">' + title + "</div>" + rows + "</div>";
      }

      host.innerHTML =
        renderSection("Color Palettes", lib.palettes, "palettes") +
        renderSection("Solid Colors", lib.solids, "solids") +
        renderSection("Color Gradients", lib.gradients, "gradients");

      host.querySelectorAll(".cai-lib-use").forEach(function (b) {
        b.addEventListener("click", function (e) {
          var bk = b.getAttribute("data-bucket");
          var item = state.lib[bk][Number(b.getAttribute("data-idx"))];
          if (!item) return;
          var cols = item.colors || [item.hex];
          var kind = bk === "gradients" ? "gradient" : (bk === "solids" ? "solid" : "palette");
          setActivePalette(item.name, cols, kind);
          if (e.shiftKey) {
            if (kind === "gradient") runJSX('Aether.applyGradientToLayer("' + esc(JSON.stringify(cols)) + '")');
            else runJSX('Aether.applyColorToLayer("' + esc(cols[0]) + '")');
          } else {
            setStatus("Loaded \"" + item.name + "\" into Active Dock.", "ok");
          }
        });
      });
      host.querySelectorAll(".cai-lib-del").forEach(function (b) {
        b.addEventListener("click", function () {
          var bk = b.getAttribute("data-bucket");
          state.lib[bk].splice(Number(b.getAttribute("data-idx")), 1);
          saveLib(state.lib);
          renderSavedLibrary();
        });
      });
    }

    var btnLibExp = document.getElementById("btn-cai-lib-export");
    var btnLibImp = document.getElementById("btn-cai-lib-import");
    var inLibImp = document.getElementById("cai-lib-import-in");

    if (btnLibExp) {
      btnLibExp.addEventListener("click", function () {
        var blob = new Blob([JSON.stringify(state.lib, null, 2)], { type: "application/json" });
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "aether-color-library.json";
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
        setStatus("Exported Color Library JSON.", "ok");
      });
    }
    if (btnLibImp && inLibImp) {
      btnLibImp.addEventListener("click", function () { inLibImp.click(); });
      inLibImp.addEventListener("change", function () {
        var f = inLibImp.files && inLibImp.files[0];
        inLibImp.value = "";
        if (!f) return;
        var r = new FileReader();
        r.onload = function (ev) {
          try {
            var parsed = JSON.parse(ev.target.result);
            if (!parsed || typeof parsed !== "object") throw new Error("Invalid file");
            ["palettes", "solids", "gradients"].forEach(function (bk) {
              if (Array.isArray(parsed[bk])) {
                state.lib[bk] = parsed[bk].concat(state.lib[bk]).slice(0, 80);
              }
            });
            saveLib(state.lib);
            renderSavedLibrary();
            setStatus("Imported Color Library.", "ok");
          } catch (err) {
            setStatus("Invalid Color Library JSON.", "error");
          }
        };
        r.readAsText(f);
      });
    }

    // -------------------- ACTIVE DOCK AE ACTIONS --------------------
    var btnApplyColor = document.getElementById("btn-cai-apply-color");
    var btnApplyGrad = document.getElementById("btn-cai-apply-grad");
    var btnApplyNull = document.getElementById("btn-cai-apply-null");
    var btnSaveActive = document.getElementById("btn-cai-save-active");
    var btnCopyAll = document.getElementById("btn-cai-copy-all");

    if (btnApplyColor) {
      btnApplyColor.addEventListener("click", function () {
        var col = state.activeColors[0] || "#3B82F6";
        runJSX('Aether.applyColorToLayer("' + esc(col) + '")');
      });
    }
    if (btnApplyGrad) {
      btnApplyGrad.addEventListener("click", function () {
        var cols = state.activeColors.length >= 2 ? state.activeColors : [state.activeColors[0] || "#3B82F6", "#11141C"];
        runJSX('Aether.applyGradientToLayer("' + esc(JSON.stringify(cols)) + '")');
      });
    }
    if (btnApplyNull) {
      btnApplyNull.addEventListener("click", function () {
        var cols = state.activeColors.length ? state.activeColors : ["#3B82F6"];
        runJSX('Aether.applyPaletteNull("' + esc(JSON.stringify(cols)) + '", "' + esc(state.activeName) + '")');
      });
    }
    if (btnSaveActive) {
      btnSaveActive.addEventListener("click", function () {
        var cols = state.activeColors.slice();
        if (state.activeKind === "gradient") {
          addToSavedLibrary("gradients", { name: state.activeName, colors: cols });
        } else if (cols.length === 1) {
          addToSavedLibrary("solids", { name: state.activeName, hex: cols[0] });
        } else {
          addToSavedLibrary("palettes", { name: state.activeName, colors: cols });
        }
      });
    }
    if (btnCopyAll) {
      btnCopyAll.addEventListener("click", function () {
        var str = state.activeColors.join(", ");
        copyText(str, function () {
          setStatus("Copied " + str, "ok");
        });
      });
    }

    // Boot initial views
    renderActiveDock();
    syncToolView();
  };
})();
