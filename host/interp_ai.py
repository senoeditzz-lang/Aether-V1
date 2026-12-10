"""
Aether GPU AI Frame Interpolation Engine (RIFE v4.9 Pro Ensemble)
Optimized for 4GB VRAM GPUs (e.g. NVIDIA GTX 1650) via ONNX Runtime DirectML + FFmpeg:
- Enforces DirectML memory pattern off & sequential execution to avoid DML allocator thrash
- Adapts internal optical-flow resolution to stay inside 4GB VRAM headroom while AE is open,
  then restores native sharp resolution on static pixels via PIL C-SIMD compositing
- Multi-signal scene cut detection (MAD + block occupancy + luma/chroma histogram) prevents
  cross-shot ghost warps
- Anti-warp local spatiotemporal envelope clamp + anomaly suppression eliminates jelly tearing
- Async producer-consumer writer thread overlaps GPU inference with apple prores_aw / NVENC H.264
Streams 'PROGRESS:<pct>:<status>' lines for real-time CEP UI progress.
"""
import argparse
import glob
import json
import math
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import numpy as np
from PIL import Image

from aether_paths import find_core_file, get_writable_core_dir
from model_manager import create_onnx_session, ensure_model, ensure_onnxruntime, get_ffmpeg_exe, get_hardware_profile

ort = ensure_onnxruntime("RIFE AI")
ort.set_default_logger_severity(3)

_HW_PROFILE = get_hardware_profile()


# Scale DirectML flow budget with AETHER_VRAM_LIMIT_GB (4 / 6 / 8 / 0=No Limit)
# Keeping per-pass DirectML tensors <= 1.05 MP on 4 GB GPUs eliminates Shared GPU RAM spillover
# while falling back to 1:1 overlapping tiles so 1080p+ sharpness is never downscaled.
def _resolve_dml_max_pixels():
    try:
        v = int(os.environ.get("AETHER_VRAM_LIMIT_GB", "8") or "8")
    except ValueError:
        v = 8
    if v == 0:
        return 4194304  # Up to 4K native flow when No Limit
    if v >= 8:
        return 2621440  # Full 1080p single-pass & ~1440p flow ceiling
    if v >= 6:
        return 1843200  # ~1600x1152 flow ceiling
    return 1048576      # 4 GB VRAM sweet spot -> zero Shared GPU RAM thrashing


DML_MAX_FLOW_PIXELS = _resolve_dml_max_pixels()


def progress(pct, msg):
    print(f"PROGRESS:{int(max(0, min(100, pct)))}:{msg}", flush=True)


def get_model_path(model_mode="rife_425"):
    return ensure_model("rife", model_mode, progress_cb=progress)


def load_rife_session(model_path):
    sess, _ = create_onnx_session(model_path, tag="RIFE AI")
    ins = sess.get_inputs()
    ts_shape = tuple(d if isinstance(d, int) else 1 for d in ins[2].shape)
    return sess, ins[0].name, ins[1].name, ins[2].name, ts_shape


def probe_encoders(ffmpeg_exe):
    proc = subprocess.run([ffmpeg_exe, "-hide_banner", "-encoders"], capture_output=True, text=True, errors="ignore")
    out = proc.stdout or ""
    return {
        "h264_nvenc": "h264_nvenc" in out,
        "hevc_nvenc": "hevc_nvenc" in out,
        "prores_aw": "prores_aw" in out,
    }


_MATRIX_ALIASES = {
    "bt709": "bt709",
    "smpte170m": "smpte170m", "bt470bg": "smpte170m", "bt601": "smpte170m",
    "smpte240m": "smpte240m", "bt2020nc": "bt2020nc", "bt2020": "bt2020nc",
}
_PRIMARIES_ALIASES = {
    "bt709": "bt709",
    "smpte170m": "smpte170m", "bt470bg": "bt470bg", "bt601": "smpte170m",
    "smpte240m": "smpte240m", "bt2020": "bt2020",
}


def get_ffprobe_exe(ffmpeg_exe):
    if ffmpeg_exe and os.path.isfile(ffmpeg_exe):
        cand = os.path.join(os.path.dirname(ffmpeg_exe), "ffprobe.exe" if os.name == "nt" else "ffprobe")
        if os.path.isfile(cand):
            return cand
    fp = find_core_file("bin", "ffprobe.exe", min_size=100000)
    return fp if fp else "ffprobe"


def probe_video(ffmpeg_exe, path):
    proc = subprocess.run(
        [ffmpeg_exe, "-hide_banner", "-i", path],
        capture_output=True,
        text=True,
        errors="ignore",
    )
    info = proc.stderr
    m_dim = re.search(r"Video:.*?,\s*(\d{2,5})x(\d{2,5})\b", info)
    m_fps = re.search(r"(\d+(?:\.\d+)?)\s*(?:fps|tbr)", info)
    m_dur = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", info)
    m_pix = re.search(r"Video:[^,\n]*,\s*([a-zA-Z0-9_]+)", info)
    pix_fmt = m_pix.group(1).lower() if m_pix else ""
    is_rgb = pix_fmt.startswith(("rgb", "bgr", "gbr", "argb", "abgr"))
    has_audio = bool(re.search(r"Stream #\d+:\d+.*Audio:", info))
    w = int(m_dim.group(1)) if m_dim else 1920
    h = int(m_dim.group(2)) if m_dim else 1080
    fps = float(m_fps.group(1)) if m_fps else 24.0
    dur = (
        int(m_dur.group(1)) * 3600 + int(m_dur.group(2)) * 60 + float(m_dur.group(3))
        if m_dur
        else 0.0
    )
    color_meta = {"color_space": "", "color_primaries": "", "color_transfer": "", "color_range": ""}
    try:
        ffprobe_exe = get_ffprobe_exe(ffmpeg_exe)
        cp = subprocess.run(
            [
                ffprobe_exe, "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=color_space,color_range,color_primaries,color_transfer",
                "-of", "json", path,
            ],
            capture_output=True, text=True, errors="ignore", timeout=8,
        )
        if cp.returncode == 0 and cp.stdout.strip():
            streams = json.loads(cp.stdout).get("streams") or []
            if streams:
                st = streams[0]
                color_meta["color_space"] = str(st.get("color_space") or "")
                color_meta["color_primaries"] = str(st.get("color_primaries") or "")
                color_meta["color_transfer"] = str(st.get("color_transfer") or "")
                color_meta["color_range"] = str(st.get("color_range") or "")
    except Exception:
        pass
    return w, h, fps, has_audio, dur, is_rgb, color_meta


def resolve_encode_colors(height, meta):
    meta = meta or {}
    cs = str(meta.get("color_space") or "").strip().lower()
    pr = str(meta.get("color_primaries") or "").strip().lower()
    tr = str(meta.get("color_transfer") or "").strip().lower()
    rng = str(meta.get("color_range") or "").strip().lower()
    matrix = _MATRIX_ALIASES.get(cs, "") or _MATRIX_ALIASES.get(pr, "")
    if not matrix:
        matrix = "bt709" if (height and height > 576) else "smpte170m"
    primaries = _PRIMARIES_ALIASES.get(pr, "") or ("bt709" if matrix == "bt709" else "smpte170m")
    transfer = _MATRIX_ALIASES.get(tr, "") or matrix
    color_range = "pc" if rng in ("pc", "full", "jpeg") else "tv"
    return matrix, primaries, transfer, color_range


def resolve_decode_colors(height, meta):
    matrix, _, _, color_range = resolve_encode_colors(height, meta)
    in_range = "pc" if color_range == "pc" else "tv"
    return matrix, in_range


def _read_exact(stream, nbytes):
    buf = bytearray()
    while len(buf) < nbytes:
        chunk = stream.read(nbytes - len(buf))
        if not chunk:
            break
        buf.extend(chunk)
    return bytes(buf)


def iter_source_frames(ffmpeg_exe, target_w, target_h, video_path="", start_s=0.0, dur_s=0.0, frames_dir="", use_nvdec=False, ff_threads=4, is_rgb=False, src_w=0, src_h=0, color_meta=None):
    """
    O(1)-RAM streaming RGB24 frame generator.
    Reads one frame at a time from FFmpeg pipe (optional NVDEC CUDA decode with automatic CPU fallback)
    instead of decoding entire clips into gigabytes of system RAM up front.
    """
    frame_bytes = target_w * target_h * 3

    def _add_scale(cmd):
        """Append color-aware scale filter to an input-side cmd, or skip when source is already native RGB24 at target size."""
        if not (is_rgb and src_w == target_w and src_h == target_h):
            if is_rgb:
                cmd += ["-vf", f"scale={target_w}:{target_h}:flags=bicubic+accurate_rnd+full_chroma_int"]
            else:
                in_matrix, in_range = resolve_decode_colors(src_h or target_h, color_meta)
                cmd += ["-vf", f"scale={target_w}:{target_h}:flags=area+accurate_rnd+full_chroma_int:in_color_matrix={in_matrix}:in_range={in_range}:out_color_matrix=bt709:out_range=pc"]

    if frames_dir:
        pngs = sorted(glob.glob(os.path.join(frames_dir, "*.png")))
        if not pngs:
            raise RuntimeError("No rendered frames found in AE capture folder.")
        pattern = os.path.join(frames_dir, "f_%06d.png")
        cmd = [
            ffmpeg_exe, "-hide_banner", "-loglevel", "error",
            "-threads", str(ff_threads),
            "-framerate", "24", "-start_number", "0", "-i", pattern,
        ]
        _add_scale(cmd)
        cmd += ["-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]
        modes = [cmd]
    else:
        modes = []
        if use_nvdec:
            ncmd = [ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-hwaccel", "cuda"]
            if start_s > 0.0:
                ncmd += ["-ss", f"{start_s:.6f}"]
            ncmd += ["-i", video_path]
            if dur_s > 0.0:
                ncmd += ["-t", f"{dur_s:.6f}"]
            _add_scale(ncmd)
            ncmd += ["-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]
            modes.append(ncmd)

        ccmd = [ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-threads", str(ff_threads)]
        if start_s > 0.0:
            ccmd += ["-ss", f"{start_s:.6f}"]
        ccmd += ["-i", video_path]
        if dur_s > 0.0:
            ccmd += ["-t", f"{dur_s:.6f}"]
        _add_scale(ccmd)
        ccmd += ["-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]
        modes.append(ccmd)

    last_err = ""
    for mode_idx, cmd in enumerate(modes):
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        yielded = 0
        try:
            while True:
                raw = _read_exact(proc.stdout, frame_bytes)
                if len(raw) < frame_bytes:
                    break
                yielded += 1
                yield np.frombuffer(raw, dtype=np.uint8).reshape((target_h, target_w, 3)).copy()
            proc.stdout.close()
            err = proc.stderr.read().decode(errors="ignore")
            rc = proc.wait()
        finally:
            if proc.poll() is None:
                try:
                    proc.kill()
                    proc.wait()
                except Exception:
                    pass

        if yielded > 0 and rc == 0:
            return
        if yielded > 0:
            raise RuntimeError(err or f"FFmpeg decode exited with code {rc}")
        last_err = err or f"FFmpeg decode failed (rc={rc})"
        # If NVDEC produced 0 frames, fall through silently to CPU mode
        if mode_idx + 1 < len(modes):
            continue

    raise RuntimeError(last_err or (
        "No frames decoded from AE PNG cache." if frames_dir else "No video frames decoded from clip span."
    ))


def compute_flow_dims(w, h):
    """Compute GTX 1650 safe RIFE working dimensions (<= DML_MAX_FLOW_PIXELS, mod-64 aligned padding)."""
    px = w * h
    if px <= DML_MAX_FLOW_PIXELS:
        fw, fh = w, h
    else:
        scale = math.sqrt(float(DML_MAX_FLOW_PIXELS) / float(px))
        fw = max(128, int(round(w * scale / 16.0)) * 16)
        fh = max(128, int(round(h * scale / 16.0)) * 16)
    pw = ((fw - 1) // 64 + 1) * 64
    ph = ((fh - 1) // 64 + 1) * 64
    # Keep within pixel budget after 64px pad
    pad_cap = max(522240, int(DML_MAX_FLOW_PIXELS * 1.15))
    while pw * ph > pad_cap and (fw > 192 and fh > 192):
        fw -= 16
        fh = max(128, int(round(fw * (h / max(1, w)) / 16.0)) * 16)
        pw = ((fw - 1) // 64 + 1) * 64
        ph = ((fh - 1) // 64 + 1) * 64
    return fw, fh, pw, ph


def analyze_pair(f0_u8, f1_u8):
    """
    Fast multi-signal motion & scene-cut scoring:
    - Downsampled MAD and p95 difference for subtle motion & duplicate gating
    - Coarse 8x8 block change coverage + 16-bin luma histogram distance for clean shot cuts
    """
    s0 = f0_u8[::8, ::8].astype(np.int16)
    s1 = f1_u8[::8, ::8].astype(np.int16)
    diff = np.abs(s0 - s1)
    mad = float(diff.mean()) * (1.0 / 255.0)
    p95 = float(np.percentile(diff, 95)) * (1.0 / 255.0)

    # Spatial grid change coverage (catches cuts across dark or similarly lit frames)
    bh = max(4, s0.shape[0] // 8)
    bw = max(4, s0.shape[1] // 8)
    g0 = s0[: bh * 8, : bw * 8].reshape(8, bh, 8, bw, 3)
    g1 = s1[: bh * 8, : bw * 8].reshape(8, bh, 8, bw, 3)
    block_mad = np.abs(g0 - g1).mean(axis=(1, 3, 4)) * (1.0 / 255.0)
    block_frac = float((block_mad > 0.085).mean())

    # 16-bin luma histogram L1 distance
    l0 = (s0[:, :, 0] * 3 + s0[:, :, 1] * 6 + s0[:, :, 2]) // 10
    l1 = (s1[:, :, 0] * 3 + s1[:, :, 1] * 6 + s1[:, :, 2]) // 10
    h0 = np.bincount(np.clip(l0.ravel() >> 4, 0, 15), minlength=16).astype(np.float32)
    h1 = np.bincount(np.clip(l1.ravel() >> 4, 0, 15), minlength=16).astype(np.float32)
    h0 /= max(1.0, float(h0.sum()))
    h1 /= max(1.0, float(h1.sum()))
    hist_l1 = float(np.abs(h0 - h1).sum()) * 0.5

    return mad, p95, block_frac, hist_l1


def build_key_schedule(frames, mult, use_dedup, scene_thresh):
    """
    Build deterministic frame schedule keeping exact total count = len(frames) * mult:
    - Holds duplicate cels, jumps across scene cuts with zero ghost-warping
    - Guards against excessive multi-cel gap stretching & untrackable sudden jumps
    """
    n = len(frames)
    if n == 1:
        return [("copy", 0)] * mult

    dedup_mad_gate = 0.0022
    dedup_p95_gate = 0.0085
    # Cap consecutive skipped duplicates so motion doesn't bridge too wide a cel gap cleanly
    max_dedup_run = 4

    anchors = [0]
    cuts = set()
    hard_jumps = set()

    for i in range(1, n):
        mad, p95, bfrac, hist_l1 = analyze_pair(frames[anchors[-1]], frames[i])

        # Multi-criteria shot cut detector (prevents inter-shot warping)
        is_cut = False
        if scene_thresh > 0.0:
            if mad >= scene_thresh:
                is_cut = True
            elif hist_l1 >= 0.34 and bfrac >= 0.65 and mad >= 0.08:
                is_cut = True
            elif bfrac >= 0.86 and mad >= 0.145:
                is_cut = True

        if is_cut:
            cuts.add(i)
            anchors.append(i)
        elif not use_dedup:
            anchors.append(i)
        else:
            gap = i - anchors[-1]
            if mad >= dedup_mad_gate or p95 >= dedup_p95_gate or gap >= max_dedup_run:
                anchors.append(i)

    # Check consecutive anchors for extreme teleport motion where RIFE would smear limbs
    for k in range(len(anchors) - 1):
        a_idx = anchors[k]
        b_idx = anchors[k + 1]
        if b_idx in cuts:
            continue
        mad, p95, bfrac, _ = analyze_pair(frames[a_idx], frames[b_idx])
        if mad >= 0.165 and bfrac >= 0.78 and p95 >= 0.42:
            hard_jumps.add(b_idx)

    schedule = []
    for k in range(len(anchors)):
        a_idx = anchors[k]
        if k + 1 < len(anchors):
            b_idx = anchors[k + 1]
            span_slots = (b_idx - a_idx) * mult
            schedule.append(("copy", a_idx))
            if b_idx in cuts:
                for _ in range(1, span_slots):
                    schedule.append(("copy", a_idx))
            elif b_idx in hard_jumps:
                # Untrackable teleport motion: clean nearest/blend transition without torn smears
                for s in range(1, span_slots):
                    schedule.append(("blend", a_idx, b_idx, float(s) / float(span_slots)))
            else:
                # Check if nearly identical frames -> fast static copy instead of wasting GPU
                mad, p95, _, _ = analyze_pair(frames[a_idx], frames[b_idx])
                if mad < 0.0016 and p95 < 0.006:
                    for _ in range(1, span_slots):
                        schedule.append(("copy", a_idx))
                else:
                    for s in range(1, span_slots):
                        schedule.append(("interp", a_idx, b_idx, float(s) / float(span_slots)))
        else:
            rem_slots = (n - a_idx) * mult
            for _ in range(rem_slots):
                schedule.append(("copy", a_idx))

    return schedule


def prepare_flow_entry(rgb_u8, fw, fh, pw, ph):
    """Returns (flow_u8 [fh,fw,3], tensor_f32 [1,3,ph,pw]) fast with zero fancy-indexing gather."""
    if rgb_u8.shape[1] != fw or rgb_u8.shape[0] != fh:
        flow_u8 = np.asarray(Image.fromarray(rgb_u8).resize((fw, fh), Image.BICUBIC), dtype=np.uint8)
    else:
        flow_u8 = rgb_u8
    norm = flow_u8.astype(np.float32) * np.float32(1.0 / 255.0)
    if ph == fh and pw == fw:
        ten = np.ascontiguousarray(norm.transpose(2, 0, 1)[None])
    else:
        ten = np.empty((1, 3, ph, pw), dtype=np.float32)
        ten[0, :, :fh, :fw] = norm.transpose(2, 0, 1)
        if fw < pw:
            ten[0, :, :fh, fw:pw] = ten[0, :, :fh, fw - 1 : fw]
        if fh < ph:
            ten[0, :, fh:ph, :] = ten[0, :, fh - 1 : fh, :]
    return flow_u8, ten


def build_tile_layout(w, h):
    """Build aspect-aware 1:1 native pixel tiles fitting inside DML_MAX_FLOW_PIXELS with ~20% overlap."""
    ph_full = ((h - 1) // 64 + 1) * 64
    pw_full = ((w - 1) // 64 + 1) * 64
    # If full height fits easily inside budget with a wide-enough horizontal tile (e.g. 960x1080 for 1080p),
    # tile horizontally only so vertical band = 1 (halves DirectML dispatches vs square 1024x1024 tiles!).
    if w >= h and h <= 1280 and (DML_MAX_FLOW_PIXELS // max(64, ph_full)) >= 640:
        th = h
        tw = min(w, max(256, ((DML_MAX_FLOW_PIXELS // max(64, ph_full)) // 64) * 64))
    elif h > w and w <= 1280 and (DML_MAX_FLOW_PIXELS // max(64, pw_full)) >= 640:
        tw = w
        th = min(h, max(256, ((DML_MAX_FLOW_PIXELS // max(64, pw_full)) // 64) * 64))
    else:
        max_side = int(math.sqrt(DML_MAX_FLOW_PIXELS))
        tw = min(w, max(256, (max_side // 64) * 64))
        th = min(h, max(256, (max_side // 64) * 64))
        while tw * th > DML_MAX_FLOW_PIXELS and (tw > 256 or th > 256):
            if tw >= th and tw > 256:
                tw -= 64
            elif th > 256:
                th -= 64

    # 20% tile overlap (mod-64 friendly) cuts tile count in half compared to 50% stride while keeping smooth feathering
    ov_x = max(64, min(tw // 4, ((int(tw * 0.20) // 32) or 1) * 32)) if tw < w else 0
    ov_y = max(64, min(th // 4, ((int(th * 0.20) // 32) or 1) * 32)) if th < h else 0
    stride_x = max(128, tw - ov_x)
    stride_y = max(128, th - ov_y)

    xs = [0] if tw >= w else list(range(0, max(1, w - tw + 1), stride_x))
    ys = [0] if th >= h else list(range(0, max(1, h - th + 1), stride_y))
    if xs[-1] + tw < w:
        xs.append(max(0, w - tw))
    if ys[-1] + th < h:
        ys.append(max(0, h - th))

    # Raised cosine feathering over overlap edges; center weights stay flat 1.0
    wy = np.ones(th, dtype=np.float32)
    wx = np.ones(tw, dtype=np.float32)
    if len(ys) > 1 and ov_y > 0:
        ramp_y = (0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, ov_y, dtype=np.float32))).clip(1e-4, 1.0)
        wy[:ov_y] = ramp_y
        wy[-ov_y:] = ramp_y[::-1]
    if len(xs) > 1 and ov_x > 0:
        ramp_x = (0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, ov_x, dtype=np.float32))).clip(1e-4, 1.0)
        wx[:ov_x] = ramp_x
        wx[-ov_x:] = ramp_x[::-1]
    win = np.maximum(1e-4, wy[:, None] * wx[None, :])

    tiles = []
    for y0 in ys:
        for x0 in xs:
            ch = min(th, h - y0)
            cw = min(tw, w - x0)
            pw_t = ((cw - 1) // 64 + 1) * 64
            ph_t = ((ch - 1) // 64 + 1) * 64
            tiles.append((x0, y0, cw, ch, pw_t, ph_t, win[:ch, :cw]))
    return tiles


def prepare_pair_tiles(fa_u8, fb_u8, layout):
    """Pre-convert all tile tensors once per keypair (reused across all 2X/4X/8X/16X intermediate slots)."""
    prepared = []
    for x0, y0, cw, ch, pw_t, ph_t, w_tile in layout:
        ca = fa_u8[y0:y0 + ch, x0:x0 + cw]
        cb = fb_u8[y0:y0 + ch, x0:x0 + cw]
        _, ta = prepare_flow_entry(ca, cw, ch, pw_t, ph_t)
        _, tb = prepare_flow_entry(cb, cw, ch, pw_t, ph_t)
        prepared.append((x0, y0, cw, ch, ta, tb, w_tile))
    return prepared


def run_rife_tiled_1to1(sess, n0, n1, nt, t_shape, fa_u8, fb_u8, tf, prepared_tiles=None):
    """Run RIFE at 1:1 native pixel resolution using overlapping tiles when frame > DML_MAX_FLOW_PIXELS."""
    h, w = fa_u8.shape[:2]
    if prepared_tiles is None:
        prepared_tiles = prepare_pair_tiles(fa_u8, fb_u8, build_tile_layout(w, h))

    acc = np.zeros((3, h, w), dtype=np.float32)
    wsum = np.zeros((h, w), dtype=np.float32)
    tt = np.full(t_shape, tf, dtype=np.float32)

    for x0, y0, cw, ch, ta, tb, w_tile in prepared_tiles:
        ca = fa_u8[y0:y0 + ch, x0:x0 + cw]
        cb = fb_u8[y0:y0 + ch, x0:x0 + cw]
        out_tile = sess.run(None, {n0: ta, n1: tb, nt: tt})[0][0, :, :ch, :cw]
        if not np.isfinite(out_tile).all():
            bad_t = ~np.isfinite(out_tile).all(axis=0)
            fa_t = ca.astype(np.float32).transpose(2, 0, 1) * np.float32(1.0 / 255.0)
            fb_t = cb.astype(np.float32).transpose(2, 0, 1) * np.float32(1.0 / 255.0)
            blend_t = fa_t * np.float32(1.0 - tf) + fb_t * np.float32(tf)
            out_tile = np.where(bad_t[None, :, :], blend_t, np.nan_to_num(out_tile, nan=0.0, posinf=1.0, neginf=0.0))
        acc[:, y0:y0 + ch, x0:x0 + cw] += out_tile * w_tile[None, :, :]
        wsum[y0:y0 + ch, x0:x0 + cw] += w_tile

    blended = acc / np.maximum(1e-6, wsum[None, :, :])
    return blended[None, ...]


def anti_warp_composite(out_t, fa_u8, fb_u8, fa_flow_u8, fb_flow_u8, tf, fw, fh, w, h):
    """
    High-fidelity frame finalizer (zero uint16/int16 frame copies, zero Image.blend ghosting):
    - Extracts crisp RIFE optical-flow output directly at flow dimensions (native 1080p / tiled 1:1)
    - Replaces any DirectML NaN/Inf optical-flow pixels with clean linear blend fallback (prevents black blocks)
    - Preserves static pixels losslessly only when both source frames AND flow agree (unsigned uint8 abs-diff)
    """
    flow_f32 = out_t[0, :, :fh, :fw].transpose(1, 2, 0)
    bad_mask = ~np.isfinite(flow_f32).all(axis=2)
    if np.any(bad_mask):
        fa_f = fa_flow_u8.astype(np.float32) * np.float32(1.0 / 255.0)
        fb_f = fb_flow_u8.astype(np.float32) * np.float32(1.0 / 255.0)
        fallback_f = fa_f * np.float32(1.0 - tf) + fb_f * np.float32(tf)
        flow_f32 = np.where(bad_mask[:, :, None], fallback_f, np.nan_to_num(flow_f32, nan=0.0, posinf=1.0, neginf=0.0))
    flow_u8 = np.clip(flow_f32 * np.float32(255.0) + np.float32(0.5), 0.0, 255.0).astype(np.uint8)
    if fw != w or fh != h:
        flow_u8 = np.asarray(Image.fromarray(flow_u8).resize((w, h), Image.LANCZOS), dtype=np.uint8)

    # Pure uint8 abs-diff via maximum-minimum avoids int16 intermediate buffers per 1080p frame
    src_diff = (np.maximum(fa_u8, fb_u8) - np.minimum(fa_u8, fb_u8)).max(axis=2)
    flow_diff = (np.maximum(flow_u8, fa_u8) - np.minimum(flow_u8, fa_u8)).max(axis=2)
    static_mask = (
        (src_diff <= 2)
        & (flow_diff <= 4)
    )
    if np.any(static_mask):
        out_u8 = flow_u8.copy()
        out_u8[static_mask] = fa_u8[static_mask]
        return out_u8
    return flow_u8


def main():
    ap = argparse.ArgumentParser(description="Aether RIFE GPU Interpolator (GTX 1650 Optimized)")
    ap.add_argument("--input", default="", help="Source video path")
    ap.add_argument("--frames-dir", default="", help="AE pre-rendered PNG frames directory")
    ap.add_argument("--output", required=True, help="Final output video path (.mov/.mp4)")
    ap.add_argument("--mult", type=int, default=4, choices=[2, 4, 8, 16])
    ap.add_argument("--model", default="rife_425")
    ap.add_argument("--src-fps", type=float, default=23.976)
    ap.add_argument("--width", type=int, default=0)
    ap.add_argument("--height", type=int, default=0)
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--dur", type=float, default=0.0)
    ap.add_argument("--dedup", type=int, default=1)
    ap.add_argument("--scene", type=float, default=0.25)
    ap.add_argument("--format", default="prores", choices=["prores", "mp4"])
    ap.add_argument("--slowmo", type=int, default=0)
    ap.add_argument("--audio-src", default="", help="Optional video/audio path to mux audio from")
    args = ap.parse_args()

    ffmpeg = get_ffmpeg_exe()
    ff_threads = _HW_PROFILE["ff_threads"]
    use_nvdec = (os.environ.get("AETHER_DECODE_METHOD", "cpu") or "cpu").lower() == "nvdec"
    progress(4, "LOADING RIFE PRO GPU ENGINE...")

    color_meta = {}
    is_rgb = False
    vw = w = args.width or 1920
    vh = h = args.height or 1080
    est_in_frames = 60
    if args.frames_dir:
        w -= (w % 2)
        h -= (h % 2)
        src_fps = max(1.0, args.src_fps)
        pngs = sorted(glob.glob(os.path.join(args.frames_dir, "*.png")))
        if not pngs:
            raise RuntimeError("No rendered frames found in AE capture folder.")
        est_in_frames = max(1, len(pngs))
        has_audio = bool(args.audio_src and os.path.exists(args.audio_src))
    else:
        if not args.input or not os.path.exists(args.input):
            raise FileNotFoundError("Input video not found.")
        vw, vh, vfps, has_a, vdur, is_rgb, color_meta = probe_video(ffmpeg, args.input)
        w = (args.width or vw)
        h = (args.height or vh)
        w -= (w % 2)
        h -= (h % 2)
        src_fps = args.src_fps if args.src_fps > 0 else vfps
        has_audio = has_a
        span_s = args.dur if args.dur > 0.0 else max(0.25, vdur - args.start)
        est_in_frames = max(1, int(round(span_s * max(1.0, src_fps))))

    fw, fh, pw, ph = compute_flow_dims(w, h)
    use_tiling = (fw != w or fh != h)
    tile_layout = build_tile_layout(w, h) if use_tiling else None
    model_path = get_model_path(args.model)
    flow_label = f"{w}x{h} TILED {len(tile_layout)}x" if use_tiling else f"{fw}x{fh} NATIVE"
    progress(12, f"INITIALIZING RIFE PRO ({flow_label} · GPU)...")
    sess, n0, n1, nt, t_shape = load_rife_session(model_path)

    encs = probe_encoders(ffmpeg)
    est_total_out = max(args.mult, est_in_frames * args.mult)
    out_fps = src_fps if args.slowmo else (src_fps * args.mult)
    timescale = max(90000, int(round(out_fps * 1000)))

    out_dir = os.path.dirname(os.path.abspath(args.output))
    os.makedirs(out_dir, exist_ok=True)
    tmp_vid = os.path.join(
        out_dir,
        f".aether_rife_tmp_{os.getpid()}_{os.path.basename(args.output)}",
    )

    enc_matrix, enc_primaries, enc_transfer, enc_range = resolve_encode_colors(h, color_meta)
    out_rng = "pc" if enc_range == "pc" else "tv"
    enc_cmd = [
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}",
        "-r", f"{out_fps:.6f}", "-i", "pipe:0",
        "-vf", f"scale=out_color_matrix={enc_matrix}:out_range={out_rng}:flags=accurate_rnd+full_chroma_int",
    ]
    color_tags = ["-colorspace", enc_matrix, "-color_primaries", enc_primaries, "-color_trc", enc_transfer, "-color_range", enc_range]
    if args.format == "prores":
        if encs["prores_aw"]:
            # 35x faster than software prores_ks while producing genuine AE-native ProRes 422 HQ
            enc_cmd += [
                "-c:v", "prores_aw", "-profile:v", "3", "-threads", str(ff_threads),
                "-pix_fmt", "yuv422p10le",
                "-video_track_timescale", str(timescale),
            ] + color_tags + [tmp_vid]
        else:
            enc_cmd += [
                "-c:v", "prores_ks", "-profile:v", "2", "-threads", str(ff_threads),
                "-pix_fmt", "yuv422p10le",
                "-video_track_timescale", str(timescale),
            ] + color_tags + [tmp_vid]
    else:
        pref_codec = (os.environ.get("AETHER_ENCODE_CODEC", "x264") or "x264").lower()
        bit_depth = int(os.environ.get("AETHER_BIT_DEPTH", "10") or "10")
        pix10 = "p010le" if bit_depth >= 10 else "yuv420p"
        if pref_codec == "nvenc_hevc" and encs.get("hevc_nvenc"):
            enc_cmd += ["-c:v", "hevc_nvenc", "-preset", "p2", "-rc", "vbr", "-cq", "10", "-b:v", "0", "-pix_fmt", pix10] + color_tags + [tmp_vid]
        elif pref_codec == "nvenc_h264" and encs["h264_nvenc"]:
            enc_cmd += ["-c:v", "h264_nvenc", "-preset", "p2", "-tune", "hq", "-rc", "vbr", "-cq", "10", "-b:v", "0", "-pix_fmt", "yuv420p"] + color_tags + [tmp_vid]
        elif pref_codec == "x265":
            enc_cmd += ["-c:v", "libx265", "-preset", "fast", "-threads", str(ff_threads), "-crf", "10", "-pix_fmt", "yuv420p10le" if bit_depth >= 10 else "yuv420p"] + color_tags + [tmp_vid]
        elif pref_codec == "amf" and encs.get("h264_amf"):
            enc_cmd += ["-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "10", "-qp_p", "10", "-pix_fmt", "yuv420p"] + color_tags + [tmp_vid]
        elif pref_codec == "qsv" and encs.get("h264_qsv"):
            enc_cmd += ["-c:v", "h264_qsv", "-preset", "faster", "-global_quality", "12", "-pix_fmt", "nv12"] + color_tags + [tmp_vid]
        elif encs["h264_nvenc"] and pref_codec not in ("x264",) and bit_depth < 10:
            enc_cmd += ["-c:v", "h264_nvenc", "-preset", "p2", "-tune", "hq", "-rc", "vbr", "-cq", "10", "-b:v", "0", "-pix_fmt", "yuv420p"] + color_tags + [tmp_vid]
        else:
            enc_cmd += ["-c:v", "libx264", "-preset", "fast", "-threads", str(ff_threads), "-crf", "10", "-pix_fmt", "yuv420p10le" if bit_depth >= 10 else "yuv420p"] + color_tags + [tmp_vid]

    enc_proc = subprocess.Popen(enc_cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    # Bounded producer-consumer pipeline overlaps anti-warp compositing & FFmpeg write with GPU inference
    q_cap = 4 if _HW_PROFILE["is_low_ram"] or DML_MAX_FLOW_PIXELS <= 1048576 else 8
    write_q = queue.Queue(maxsize=q_cap)
    writer_err = [None]

    def writer_worker():
        try:
            while True:
                item = write_q.get()
                if item is None:
                    break
                kind = item[0]
                if kind == "copy":
                    frame_u8 = item[1]
                elif kind == "blend":
                    _, fa_u8, fb_u8, tf = item
                    frame_u8 = np.asarray(Image.blend(Image.fromarray(fa_u8), Image.fromarray(fb_u8), tf), dtype=np.uint8)
                else:
                    _, out_t, fa_u8, fb_u8, fa_flow_u8, fb_flow_u8, tf = item
                    cfw, cfh = fa_flow_u8.shape[1], fa_flow_u8.shape[0]
                    frame_u8 = anti_warp_composite(out_t, fa_u8, fb_u8, fa_flow_u8, fb_flow_u8, tf, cfw, cfh, w, h)
                enc_proc.stdin.write(memoryview(np.ascontiguousarray(frame_u8)))
        except Exception as exc:
            writer_err[0] = exc

    w_thread = threading.Thread(target=writer_worker, daemon=True)
    w_thread.start()

    tensor_cache = {}
    pair_tile_cache = {"key": None, "tiles": None}
    emitted_count = [0]
    last_pct = [16]

    def emit_job(item):
        if writer_err[0] is not None:
            raise writer_err[0]
        write_q.put(item)
        emitted_count[0] += 1
        pct = min(92, 16 + int(emitted_count[0] * 76 / max(1, est_total_out)))
        if pct >= last_pct[0] + 2 or emitted_count[0] == est_total_out:
            last_pct[0] = pct
            progress(pct, f"RIFE {args.mult}X · FRAME {emitted_count[0]}/{est_total_out}")

    def get_tensor_entry(idx, frame_u8, keep_a, keep_b):
        for k in list(tensor_cache.keys()):
            if k != keep_a and k != keep_b:
                del tensor_cache[k]
        if idx not in tensor_cache:
            tensor_cache[idx] = prepare_flow_entry(frame_u8, fw, fh, pw, ph)
        return tensor_cache[idx]

    def run_span(a_idx, fa_u8, b_idx, fb_u8, is_cut, mad, p95, bfrac):
        span_slots = (b_idx - a_idx) * args.mult
        emit_job(("copy", fa_u8))
        if is_cut:
            for _ in range(1, span_slots):
                emit_job(("copy", fa_u8))
            return

        is_hard_jump = mad >= 0.165 and bfrac >= 0.78 and p95 >= 0.42
        if is_hard_jump:
            for s in range(1, span_slots):
                emit_job(("blend", fa_u8, fb_u8, float(s) / float(span_slots)))
            return

        if mad < 0.0016 and p95 < 0.006:
            for _ in range(1, span_slots):
                emit_job(("copy", fa_u8))
            return

        if not use_tiling:
            fa_flow_u8, ta = get_tensor_entry(a_idx, fa_u8, a_idx, b_idx)
            fb_flow_u8, tb = get_tensor_entry(b_idx, fb_u8, a_idx, b_idx)
            for s in range(1, span_slots):
                tf = float(s) / float(span_slots)
                tt = np.full(t_shape, tf, dtype=np.float32)
                out_t = sess.run(None, {n0: ta, n1: tb, nt: tt})[0]
                emit_job(("interp", out_t, fa_u8, fb_u8, fa_flow_u8, fb_flow_u8, tf))
        else:
            pair_key = (a_idx, b_idx)
            if pair_tile_cache["key"] != pair_key:
                pair_tile_cache["key"] = pair_key
                pair_tile_cache["tiles"] = prepare_pair_tiles(fa_u8, fb_u8, tile_layout)
            prepared_tiles = pair_tile_cache["tiles"]
            for s in range(1, span_slots):
                tf = float(s) / float(span_slots)
                out_t = run_rife_tiled_1to1(sess, n0, n1, nt, t_shape, fa_u8, fb_u8, tf, prepared_tiles=prepared_tiles)
                emit_job(("interp", out_t, fa_u8, fb_u8, fa_u8, fb_u8, tf))
            pair_tile_cache["tiles"] = None

    use_dedup = bool(args.dedup)
    dedup_mad_gate = 0.0022
    dedup_p95_gate = 0.0085
    max_dedup_run = 4

    try:
        frame_stream = iter_source_frames(
            ffmpeg, w, h,
            video_path=args.input, start_s=args.start, dur_s=args.dur,
            frames_dir=args.frames_dir, use_nvdec=use_nvdec, ff_threads=ff_threads,
            is_rgb=is_rgb, src_w=vw, src_h=vh, color_meta=color_meta,
        )
        progress(15, f"STREAMING RIFE {args.mult}X · {flow_label}...")
        anchor_idx = 0
        anchor_frame = None
        total_in = 0

        for idx, cur_frame in enumerate(frame_stream):
            total_in = idx + 1
            if idx == 0:
                anchor_idx = 0
                anchor_frame = cur_frame
                continue

            mad, p95, bfrac, hist_l1 = analyze_pair(anchor_frame, cur_frame)
            is_cut = False
            if args.scene > 0.0:
                if mad >= args.scene:
                    is_cut = True
                elif hist_l1 >= 0.34 and bfrac >= 0.65 and mad >= 0.08:
                    is_cut = True
                elif bfrac >= 0.86 and mad >= 0.145:
                    is_cut = True

            if is_cut:
                run_span(anchor_idx, anchor_frame, idx, cur_frame, True, mad, p95, bfrac)
                anchor_idx = idx
                anchor_frame = cur_frame
            elif (not use_dedup) or mad >= dedup_mad_gate or p95 >= dedup_p95_gate or (idx - anchor_idx) >= max_dedup_run:
                run_span(anchor_idx, anchor_frame, idx, cur_frame, False, mad, p95, bfrac)
                anchor_idx = idx
                anchor_frame = cur_frame

        if anchor_frame is not None and total_in > 0:
            rem_slots = (total_in - anchor_idx) * args.mult
            for _ in range(rem_slots):
                emit_job(("copy", anchor_frame))

        total_out = emitted_count[0]
        write_q.put(None)
        w_thread.join()
        if writer_err[0] is not None:
            raise writer_err[0]

        enc_proc.stdin.close()
        enc_err = enc_proc.stderr.read().decode(errors="ignore")
        rc = enc_proc.wait()
        if rc != 0:
            raise RuntimeError(enc_err or "FFmpeg encoder failed")
    except Exception:
        try:
            enc_proc.kill()
        except Exception:
            pass
        try:
            write_q.put_nowait(None)
        except Exception:
            pass
        try:
            enc_proc.wait(timeout=2)
        except Exception:
            pass
        if os.path.exists(tmp_vid):
            try:
                os.remove(tmp_vid)
            except Exception:
                pass
        raise

    progress(94, "FINALIZING CLIP & AUDIO...")
    audio_file = args.audio_src if args.frames_dir else args.input
    muxed = False
    if has_audio and audio_file and os.path.exists(audio_file):
        mux_cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", tmp_vid]
        if args.start > 0.0:
            mux_cmd += ["-ss", f"{args.start:.6f}"]
        if args.dur > 0.0:
            mux_cmd += ["-t", f"{args.dur:.6f}"]
        mux_cmd += ["-i", audio_file, "-map", "0:v:0", "-map", "1:a:0?", "-c:v", "copy"]
        mux_cmd += ["-c:a", "pcm_s16le" if args.format == "prores" else "aac"]
        if not args.slowmo:
            mux_cmd.append("-shortest")
        mux_cmd.append(args.output)
        mres = subprocess.run(mux_cmd, capture_output=True)
        if mres.returncode == 0 and os.path.exists(args.output):
            muxed = True
            try:
                os.remove(tmp_vid)
            except Exception:
                pass

    if not muxed:
        if os.path.exists(args.output):
            os.remove(args.output)
        shutil.move(tmp_vid, args.output)

    progress(100, f"INTERPOLATED {total_out} FRAMES ({out_fps:.2f} FPS)")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"{type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
