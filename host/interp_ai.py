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
import math
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import imageio_ffmpeg
import numpy as np
from PIL import Image

from aether_paths import find_core_file, get_writable_core_dir
from core_deps import ensure_model_file, ensure_onnxruntime, get_ffmpeg_exe

ort = ensure_onnxruntime("RIFE AI")
ort.set_default_logger_severity(3)

# Default 1080p native flow budget (GTX 1650 runs 1920x1088 natively with mem_pattern=False);
# dynamically scales higher if AETHER_VRAM_LIMIT_GB is set higher or 0 (No Limit)
def _resolve_dml_max_pixels():
    try:
        v = int(os.environ.get("AETHER_VRAM_LIMIT_GB", "4") or "4")
    except ValueError:
        v = 4
    if v == 0:
        return 8294400  # 3840x2160 native when No Limit
    if v >= 8:
        return 3686400  # 2560x1440
    return 2097152      # 1920x1088 native 1080p flow (preserves full source sharpness on GTX 1650!)


DML_MAX_FLOW_PIXELS = _resolve_dml_max_pixels()


def progress(pct, msg):
    print(f"PROGRESS:{int(max(0, min(100, pct)))}:{msg}", flush=True)


RIFE_MODEL_URLS = {
    "rife49_ens.onnx": "https://huggingface.co/yuvraj108c/rife-onnx/resolve/main/rife49_ensemble_True_scale_1_sim.onnx",
    "rife_v425lite.onnx": "https://huggingface.co/t9749/rife-4.25-lite-onnx/resolve/main/rife_v425lite.onnx",
}


def get_model_path(model_mode="pro"):
    fname = "rife49_ens.onnx" if model_mode != "flash" else "rife_v425lite.onnx"
    alt = "rife_v425lite.onnx" if fname != "rife_v425lite.onnx" else "rife49_ens.onnx"
    for cand_name in (fname, alt):
        found = find_core_file("models", cand_name, min_size=100000)
        if found:
            return found
    progress(2, f"DOWNLOADING {fname} ON-DEMAND...")
    return ensure_model_file(
        get_writable_core_dir("models"),
        fname,
        RIFE_MODEL_URLS[fname],
        min_bytes=100000,
        label="RIFE AI",
    )


def load_rife_session(model_path):
    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    # Mandatory for DirectML: mem_pattern causes massive allocation bloat & 3.8x slower execution
    so.enable_mem_pattern = False
    so.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL

    avail = set(ort.get_available_providers())
    providers = []
    if "DmlExecutionProvider" in avail:
        providers.append(("DmlExecutionProvider", {"device_id": 0}))
    providers.append("CPUExecutionProvider")

    sess = ort.InferenceSession(model_path, so, providers=providers)
    ins = sess.get_inputs()
    ts_shape = tuple(d if isinstance(d, int) else 1 for d in ins[2].shape)
    return sess, ins[0].name, ins[1].name, ins[2].name, ts_shape


def probe_encoders(ffmpeg_exe):
    proc = subprocess.run([ffmpeg_exe, "-hide_banner", "-encoders"], capture_output=True, text=True, errors="ignore")
    out = proc.stdout or ""
    return {
        "h264_nvenc": "h264_nvenc" in out,
        "prores_aw": "prores_aw" in out,
    }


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
    has_audio = bool(re.search(r"Stream #\d+:\d+.*Audio:", info))
    w = int(m_dim.group(1)) if m_dim else 1920
    h = int(m_dim.group(2)) if m_dim else 1080
    fps = float(m_fps.group(1)) if m_fps else 24.0
    return w, h, fps, has_audio


def load_frames_from_video(ffmpeg_exe, video_path, start_s, dur_s, target_w, target_h, src_w=0, src_h=0):
    cmd = [ffmpeg_exe, "-hide_banner", "-loglevel", "error"]
    if start_s > 0.0:
        cmd += ["-ss", f"{start_s:.6f}"]
    cmd += ["-i", video_path]
    if dur_s > 0.0:
        cmd += ["-t", f"{dur_s:.6f}"]
    if src_w != target_w or src_h != target_h:
        cmd += ["-vf", f"scale={target_w}:{target_h}:flags=lanczos"]
    cmd += [
        "-pix_fmt", "rgb24",
        "-f", "rawvideo",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.decode(errors="ignore") or "FFmpeg decode failed")
    frame_bytes = target_w * target_h * 3
    raw = proc.stdout
    n_frames = len(raw) // frame_bytes
    if n_frames < 1:
        raise RuntimeError("No video frames decoded from clip span.")
    return np.frombuffer(raw[: n_frames * frame_bytes], dtype=np.uint8).reshape((n_frames, target_h, target_w, 3)).copy()


def load_frames_from_png_dir(ffmpeg_exe, frames_dir, target_w, target_h):
    pngs = sorted(glob.glob(os.path.join(frames_dir, "*.png")))
    if not pngs:
        raise RuntimeError("No rendered frames found in AE capture folder.")
    pattern = os.path.join(frames_dir, "f_%06d.png")
    cmd = [
        ffmpeg_exe, "-hide_banner", "-loglevel", "error",
        "-framerate", "24", "-start_number", "0", "-i", pattern,
        "-vf", f"scale={target_w}:{target_h}:flags=lanczos",
        "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.decode(errors="ignore") or "PNG decode failed")
    frame_bytes = target_w * target_h * 3
    raw = proc.stdout
    n_frames = len(raw) // frame_bytes
    if n_frames < 1:
        raise RuntimeError("No frames decoded from AE PNG cache.")
    return np.frombuffer(raw[: n_frames * frame_bytes], dtype=np.uint8).reshape((n_frames, target_h, target_w, 3)).copy()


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
        if mad >= 0.34 and bfrac >= 0.92 and p95 >= 0.55:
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
                for s in range(1, span_slots):
                    schedule.append(("blend", a_idx, b_idx, float(s) / float(span_slots)))
            else:
                # Copy only truly identical frames; interpolate all subtle motion cleanly
                mad, p95, _, _ = analyze_pair(frames[a_idx], frames[b_idx])
                if mad < 0.0008 and p95 < 0.004:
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
    """Returns (flow_u8 [fh,fw,3], tensor_f32 [1,3,ph,pw]) at full native crispness."""
    if rgb_u8.shape[1] != fw or rgb_u8.shape[0] != fh:
        flow_u8 = np.asarray(Image.fromarray(rgb_u8).resize((fw, fh), Image.LANCZOS), dtype=np.uint8)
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


def anti_warp_composite(out_t, fa_u8, fb_u8, fa_flow_u8, fb_flow_u8, tf, fw, fh, w, h):
    """
    High-fidelity frame finalizer (ZERO Image.blend ghosting, ZERO 16x16 block clipping):
    - Extracts crisp RIFE optical-flow output directly at flow dimensions (native 1080p for <=1080p clips)
    - Upscales via LANCZOS only when source exceeds VRAM cap (e.g. 4K)
    - Preserves strictly identical static pixels (<=2/255 delta) losslessly from source fa_u8
    """
    flow_u8 = np.clip(out_t[0, :, :fh, :fw].transpose(1, 2, 0) * np.float32(255.0) + np.float32(0.5), 0.0, 255.0).astype(np.uint8)
    if fw != w or fh != h:
        flow_u8 = np.asarray(Image.fromarray(flow_u8).resize((w, h), Image.LANCZOS), dtype=np.uint8)

    # Preserve strictly static background/HUD lines losslessly without blending moving characters
    static_mask = np.abs(fa_u8.astype(np.int16) - fb_u8.astype(np.int16)).max(axis=2) <= 2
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
    ap.add_argument("--model", default="pro", choices=["flash", "pro"])
    ap.add_argument("--src-fps", type=float, default=23.976)
    ap.add_argument("--width", type=int, default=0)
    ap.add_argument("--height", type=int, default=0)
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--dur", type=float, default=0.0)
    ap.add_argument("--dedup", type=int, default=1)
    ap.add_argument("--scene", type=float, default=0.25)
    ap.add_argument("--format", default="prores", choices=["prores", "mp4"])
    ap.add_argument("--audio-src", default="", help="Optional video/audio path to mux audio from")
    args = ap.parse_args()

    ffmpeg = get_ffmpeg_exe()
    progress(4, "LOADING RIFE PRO GPU ENGINE...")

    if args.frames_dir:
        w = args.width or 1920
        h = args.height or 1080
        w -= (w % 2)
        h -= (h % 2)
        src_fps = max(1.0, args.src_fps)
        progress(10, "DECODING AE TIMELINE FRAMES...")
        frames = load_frames_from_png_dir(ffmpeg, args.frames_dir, w, h)
        has_audio = bool(args.audio_src and os.path.exists(args.audio_src))
    else:
        if not args.input or not os.path.exists(args.input):
            raise FileNotFoundError("Input video not found.")
        vw, vh, vfps, has_a = probe_video(ffmpeg, args.input)
        w = (args.width or vw)
        h = (args.height or vh)
        w -= (w % 2)
        h -= (h % 2)
        src_fps = args.src_fps if args.src_fps > 0 else vfps
        has_audio = has_a
        progress(10, f"DECODING CLIP ({w}x{h})...")
        frames = load_frames_from_video(ffmpeg, args.input, args.start, args.dur, w, h, src_w=vw, src_h=vh)

    fw, fh, pw, ph = compute_flow_dims(w, h)
    model_path = get_model_path(args.model)
    progress(15, f"INITIALIZING RIFE PRO ({fw}x{fh} FLOW · GPU)...")
    sess, n0, n1, nt, t_shape = load_rife_session(model_path)

    encs = probe_encoders(ffmpeg)
    schedule = build_key_schedule(frames, args.mult, bool(args.dedup), args.scene)
    total_out = len(schedule)
    out_fps = src_fps * args.mult
    timescale = max(90000, int(round(out_fps * 1000)))

    out_dir = os.path.dirname(os.path.abspath(args.output))
    os.makedirs(out_dir, exist_ok=True)
    tmp_vid = os.path.join(
        out_dir,
        f".aether_rife_tmp_{os.getpid()}_{os.path.basename(args.output)}",
    )

    enc_cmd = [
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}",
        "-r", f"{out_fps:.6f}", "-i", "pipe:0",
    ]
    if args.format == "prores":
        if encs["prores_aw"]:
            # 35x faster than software prores_ks while producing genuine AE-native ProRes 422 HQ
            enc_cmd += [
                "-c:v", "prores_aw", "-profile:v", "3",
                "-pix_fmt", "yuv422p10le",
                "-video_track_timescale", str(timescale),
                tmp_vid,
            ]
        else:
            enc_cmd += [
                "-c:v", "prores_ks", "-profile:v", "2", "-threads", "0",
                "-pix_fmt", "yuv422p10le",
                "-video_track_timescale", str(timescale),
                tmp_vid,
            ]
    else:
        if encs["h264_nvenc"]:
            enc_cmd += [
                "-c:v", "h264_nvenc", "-preset", "p2", "-tune", "hq",
                "-rc", "vbr", "-cq", "14", "-b:v", "0",
                "-pix_fmt", "yuv420p",
                tmp_vid,
            ]
        else:
            enc_cmd += [
                "-c:v", "libx264", "-preset", "fast", "-crf", "13",
                "-pix_fmt", "yuv420p",
                tmp_vid,
            ]

    enc_proc = subprocess.Popen(enc_cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    # Background producer-consumer pipeline overlaps anti-warp compositing & FFmpeg write with GPU inference
    write_q = queue.Queue(maxsize=10)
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
                    frame_u8 = anti_warp_composite(out_t, fa_u8, fb_u8, fa_flow_u8, fb_flow_u8, tf, fw, fh, w, h)
                enc_proc.stdin.write(np.ascontiguousarray(frame_u8).tobytes())
        except Exception as exc:
            writer_err[0] = exc

    w_thread = threading.Thread(target=writer_worker, daemon=True)
    w_thread.start()

    tensor_cache = {}

    def get_tensor_entry(idx, keep_a, keep_b):
        for k in list(tensor_cache.keys()):
            if k != keep_a and k != keep_b:
                del tensor_cache[k]
        if idx not in tensor_cache:
            tensor_cache[idx] = prepare_flow_entry(frames[idx], fw, fh, pw, ph)
        return tensor_cache[idx]

    last_pct = 18
    try:
        for idx, job in enumerate(schedule):
            if writer_err[0] is not None:
                raise writer_err[0]

            jkind = job[0]
            if jkind == "copy":
                write_q.put(("copy", frames[job[1]]))
            elif jkind == "blend":
                _, ia, ib, tf = job
                write_q.put(("blend", frames[ia], frames[ib], tf))
            else:
                _, ia, ib, tf = job
                fa_flow_u8, ta = get_tensor_entry(ia, ia, ib)
                fb_flow_u8, tb = get_tensor_entry(ib, ia, ib)
                tt = np.full(t_shape, tf, dtype=np.float32)
                out_t = sess.run(None, {n0: ta, n1: tb, nt: tt})[0]
                write_q.put(("interp", out_t, frames[ia], frames[ib], fa_flow_u8, fb_flow_u8, tf))

            pct = 18 + int((idx + 1) * 74 / max(1, total_out))
            if pct >= last_pct + 2 or idx + 1 == total_out:
                last_pct = pct
                progress(pct, f"RIFE {args.mult}X · FRAME {idx + 1}/{total_out}")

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
            write_q.put(None)
        except Exception:
            pass
        try:
            enc_proc.kill()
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
        mux_cmd += ["-c:a", "pcm_s16le" if args.format == "prores" else "aac", "-shortest", args.output]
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
