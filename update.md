# Aether CEP Extension — Update Log

**Version:** v2.1 (Animation Polish Release)  
**Date:** 2026-11-30  
**Branch:** main  

---

## Overview
This release focuses on comprehensive UI animation and transition refinement across the entire extension. Every button click, sliding interaction, and draggable navigation now feels responsive, polished, and high-quality — aligned with ColorOS 17 "Living Flow" design language and spring physics.

---

## Animation System Overhaul

### New Easing Curves (CSS Custom Properties)
- **`--ease-snappy`** — `cubic-bezier(0.16, 1, 0.3, 1)` — Fast, responsive easing for button interactions and micro-animations
- **`--ease-soft`** — `cubic-bezier(0.25, 0.46, 0.45, 0.94)` — Gentle easing for subtle transitions
- Retained: `--ease-flow` (0.22, 1, 0.36, 1) and `--ease-spring` (0.22, 1.28, 0.36, 1)

### New Keyframe Animations
| Animation | Duration | Easing | Purpose |
|-----------|----------|--------|---------|
| `tabPopIn` | 300ms | `--ease-spring` | Tab panel entrance with scale bounce (0.97 → 1.01 → 1) |
| `pillPop` | 240–280ms | `--ease-spring` | Gliding pill appearance with elastic scale (0.6 → 1.05 → 1) |
| `buttonPress` | 90–100ms | ease | Tactile press feedback on all interactive elements |
| `shimmerSweep` | — | — | Loading/skeleton shimmer effect |
| `focusRing` | — | — | Accessibility focus ring expansion |

---

## Navigation Pills (Gliding Indicators)

### Main Navigation (Workspace / AI / Assets)
- **Transition:** `transform 280ms --ease-spring`, `width 260ms --ease-flow`, `opacity 140ms ease`
- **Entrance:** `pillPop 280ms --ease-spring` on `.has-pill`
- **Drag state:** Instant transitions (no animation) during pointer drag

### Sub Navigation (Segmented Tabs)
- **Transition:** `transform 300ms --ease-spring`, `width 280ms --ease-flow`, `opacity 140ms ease`
- **Entrance:** `pillPop 280ms --ease-spring` on `.has-pill`
- **Drag state:** Instant transitions during pointer drag

### Anchor / Paster Switch
- **Transition:** `transform 260ms --ease-spring`, `width 220ms --ease-flow`, `opacity 120ms ease`
- **Entrance:** `pillPop 240ms --ease-spring` on `.has-pill`
- **Drag state:** Instant transitions during pointer drag

---

## Tab Panel Transitions

### Active Panel
- **Transition:** `opacity 200ms --ease-snappy`, `transform 260ms --ease-snappy`
- **Entrance (`is-popping`):** `tabPopIn 300ms --ease-spring` with horizontal slide + scale bounce

### Drag Preview Panels
- **Animation:** `tabPopIn 220ms --ease-snappy forwards`
- Cross-fade + translate during scrub (`scrubPagerPanels`)

### JS Handoff Timing (main.js)
- **Drag commit transition:** `transform 260ms --ease-snappy`, `opacity 200ms --ease-snappy`
- **Handoff timeout:** 280ms (was 220ms) — aligns with new CSS durations

---

## Tab Buttons (Main & Sub)

### Main Tabs (`.main-tab`)
- **Transition:** `color 180ms --ease-snappy`, `transform 220ms --ease-snappy`, `opacity 160ms --ease-snappy`, `background 160ms ease`
- **Hover:** `translate3d(0, -1px, 0)` + `color: ivory` + `opacity: 1`
- **Active:** `buttonPress 100ms ease`
- **Active (with pill):** Transparent background, `scale(1.03)`, `translate3d(0, -0.5px, 0)`

### Sub Tabs (`.nav-tab`)
- **Transition:** `color 180ms --ease-snappy`, `transform 220ms --ease-snappy`, `opacity 160ms --ease-snappy`, `background 160ms ease`
- **Hover:** `translate3d(0, -1px, 0)` + `color: ivory` + `opacity: 1`
- **Active:** `buttonPress 100ms ease`
- **Active:** Ivory text, full opacity

### Anchor/Paster Tabs (`.ap-switch-tab`)
- **Transition:** `color 160ms --ease-snappy`, `transform 200ms --ease-snappy`, `opacity 160ms --ease-snappy`
- **Hover:** `translate3d(0, -1px, 0)` + `color: ivory` + `opacity: 1`
- **Active:** `buttonPress 90ms ease`
- **Active:** Ivory text, `scale(1.02)`, `translate3d(0, -0.5px, 0)`

---

## Global Button Micro-Interactions

### Unified Transition (All Interactive Elements)
```css
transition:
  transform 200ms --ease-snappy,
  background 160ms --ease-flow,
  border-color 160ms --ease-flow,
  box-shadow 180ms --ease-flow,
  color 140ms ease,
  opacity 140ms ease;
```

**Applies to:** `.btn-dark`, `.btn-accent`, `.tile-btn`, `.create-tile`, `.proj-tile`, `.icon-sq`, `.chip-toggle`, `.band-btn`, `.mode-opt`, `.anchor-cell`, `.preset-card`, `.lib-card`, `.brand-btn`, `.gear-btn`, `.shift-pill`, `.surface-pill`, `.swatch-pill`, `.sub-pill`, `.filter-chip`, `.folder-chip`

### Hover State
- **Transform:** `translate3d(0, -2px, 0)` (stronger lift, was -1px)
- **Box-shadow:** `0 6px 20px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.1)`

### Active/Pressed State
- **Animation:** `buttonPress 90ms ease` (scale 1 → 0.94 → 1)
- Replaces static `transform: scale(0.95/0.96)` across all elements

### Accent Button Hover
- **Box-shadow:** `0 5px 18px var(--accent-soft), inset 0 1px 0 rgba(255,255,255,0.35)`

---

## Drag & Scrub Interactions

### Draggable Slider (`bindDraggableSlider`)
- **Pointer events** with velocity tracking (`vx`)
- **Pill interpolation:** Smooth width/position lerp between tab centers
- **Button proximity effects:** Color lerp, scale (0.975–1.04), lift (-0.6px), opacity (0.78–1)
- **Edge resistance:** Elastic pull-back at bounds (8px max, 0.22 factor)
- **Momentum commit:** Projects 90ms ahead on release for natural tab selection

### Scrub Pager (`scrubPagerPanels`)
- **Cross-fade:** Opacity 1→0.75 (left), 0.75→1 (right)
- **Translate:** -102% to 0% (left), +102% to 0% (right)
- **Edge drag:** Panel elastic pull (0.25 factor) with instant transition
- **Preview panels:** Absolute positioned, `is-drag-preview` class with entrance animation

### Anchor/Paster Doors (`ap-doors-track`)
- **Track transform:** `translate3d(-50% * progress, 0, 0)`
- **Anchor pane:** Opacity 1→0.55, scale 1→0.97
- **Paster pane:** Opacity 0.55→1, scale 0.97→1

---

## Other Polish

### Responsive ResizeObserver (main.js)
- Shell width breakpoints: `is-tight` (<260), `is-narrow` (<305), `is-wide` (>=460), `is-xl` (>=660)
- Height: `is-short` (<500)
- Auto font scaling: 0.82x–1.14x based on width
- Calls `positionTabIndicator()` on resize for pill sync

### Status Toast
- 4.2s auto-dismiss with slide animation

### Modal/Overlay Entrances
- `.overlay.open`: `cosOverlayIn 240ms --ease-flow`
- `.modal-box`: `cosModalPop 300ms --ease-spring`
- Module stagger: `cosFlowEnter` with 30–120ms delays

---

## Files Changed

| File | Lines Changed | Type |
|------|---------------|------|
| `client/css/styles.css` | +111 / -20 | Animation system, keyframes, transitions |
| `client/js/main.js` | +2 / -2 | Drag commit timing alignment |

---

## Verification
- ✅ `node --check client/js/main.js` — ES3 syntax clean
- ✅ `git diff --check` — No whitespace issues
- ✅ CSS brace balance: 973 open / 973 close
- ✅ Backup created at `C:\Users\Seno\Downloads\Organized\Archives\Aether Backup\com.aether.panel.20261130_024646`

---

## Next Steps (Optional)
- Rebuild installer: `.\build_installer.ps1 -UpdateExtensionOnly` (if installer script located)
- Verify payload: `.\verify_payload.ps1`
- Browser smoke test: Text tab, Downloader, Curve Engine layout transitions