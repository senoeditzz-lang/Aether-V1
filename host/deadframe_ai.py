"""
Aether Ultra-Fast Subject-Locked Dead Frame Engine v3 (Python + FFmpeg + NumPy)
- Grayscale FFmpeg decode (-pix_fmt gray -an -sn -dn) with AE-aligned fps rounding
  (round=down:start_time=0) for exact frame-for-frame synchronization with Time Remap
- O(1) separable 1D-cumsum high-pass illumination filtering eliminates smooth glows,
  aura sweeps, exposure pumps, and brightness flashes over frozen cel artwork
- Subpixel Gauss-Newton IRLS Lucas-Kanade camera pan compensation + flash-gain solving
  cancels camera pans over frozen holds while preserving real subtle cel movements
- Signed 3x3 cluster filtering + O(N) np.partition p99.5/p99.8 regional tail gates
  eliminate H.264/HEVC mosquito noise while catching 1-2px eye, mouth, hair, and late pose changes
"""
import argparse
import json
import math
import re
import subprocess
import sys
import imageio_ffmpeg
import numpy as np


def parse_roi(roi_str):
    if not roi_str or str(roi_str).lower() in ("none", "null", "full"):
        return (0.0, 0.0, 1.0, 1.0)
    parts = [float(x) for x in str(roi_str).split(",")]
    if len(parts) != 4:
        return (0.0, 0.0, 1.0, 1.0)
    x0 = max(0.0, min(1.0, min(parts[0], parts[2])))
    y0 = max(0.0, min(1.0, min(parts[1], parts[3])))
    x1 = max(0.0, min(1.0, max(parts[0], parts[2])))
    y1 = max(0.0, min(1.0, max(parts[1], parts[3])))
    if (x1 - x0) < 0.015 or (y1 - y0) < 0.015:
        return (0.0, 0.0, 1.0, 1.0)
    return (x0, y0, x1, y1)


def is_full_roi(roi):
    return roi[0] <= 0.005 and roi[1] <= 0.005 and roi[2] >= 0.995 and roi[3] >= 0.995


def probe_dims(ffmpeg_exe, path):
    proc = subprocess.run(
        [ffmpeg_exe, "-hide_banner", "-i", path],
        capture_output=True,
        text=True,
        errors="ignore",
    )
    m = re.search(r"Video:.*?,\s*(\d{2,5})x(\d{2,5})\b", proc.stderr)
    if m:
        return int(m.group(1)), int(m.group(2))
    return 1920, 1080


def decode_fast(ffmpeg_exe, video_path, start_s, n_frames, eff_fps, roi, src_w, src_h):
    if src_w <= 0 or src_h <= 0:
        src_w, src_h = probe_dims(ffmpeg_exe, video_path)

    full_mode = is_full_roi(roi)
    vf_parts = [f"fps={eff_fps:.8f}:round=down:start_time=0"]

    if full_mode:
        target_w = max(128, (min(src_w, 336) // 2) * 2)
        target_h = max(72, (int(round(target_w * (src_h / max(1, src_w)))) // 2) * 2)
        vf_parts.append(f"scale={target_w}:{target_h}:flags=area")
    else:
        cx = max(0, min(src_w - 16, int(math.floor(src_w * roi[0]))))
        cy = max(0, min(src_h - 16, int(math.floor(src_h * roi[1]))))
        cw = max(16, (min(src_w - cx, int(math.ceil(src_w * (roi[2] - roi[0])))) // 2) * 2)
        ch = max(16, (min(src_h - cy, int(math.ceil(src_h * (roi[3] - roi[1])))) // 2) * 2)
        if cw >= ch:
            target_w = max(144, (min(cw, 304) // 2) * 2)
            target_h = max(88, (int(round(target_w * (ch / max(1, cw)))) // 2) * 2)
        else:
            target_h = max(144, (min(ch, 304) // 2) * 2)
            target_w = max(88, (int(round(target_h * (cw / max(1, ch)))) // 2) * 2)
        vf_parts.append(f"crop={cw}:{ch}:{cx}:{cy}")
        vf_parts.append(f"scale={target_w}:{target_h}:flags=bilinear")

    dur_read = (n_frames + 3) / max(1e-3, eff_fps)
    cmd = [ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-an", "-sn", "-dn"]
    if start_s > 0.002:
        cmd += ["-ss", f"{start_s:.6f}"]
    cmd += ["-i", video_path, "-t", f"{dur_read:.6f}"]
    cmd += [
        "-vf", ",".join(vf_parts),
        "-frames:v", str(n_frames),
        "-pix_fmt", "gray",
        "-f", "rawvideo",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        err = proc.stderr.decode(errors="ignore").strip()
        raise RuntimeError(err or "FFmpeg decode failed")

    frame_bytes = target_w * target_h
    raw = proc.stdout
    count = len(raw) // frame_bytes
    if count < 1:
        raise RuntimeError("No video frames decoded.")

    arr = np.frombuffer(raw[: count * frame_bytes], dtype=np.uint8).reshape(
        (count, target_h, target_w)
    )
    return arr, (not full_mode)


def box_blur_cumsum(x, r):
    """Exact (2r+1)x(2r+1) box blur via two 1D cumsums (O(1) per pixel, float32-safe)."""
    k = 2 * r + 1
    inv_k2 = np.float32(1.0 / (k * k))
    pw = np.pad(x, ((0, 0), (0, 0), (r + 1, r)), mode="edge")
    cs_h = np.cumsum(pw, axis=2, dtype=np.float32)
    yh = cs_h[:, :, k:] - cs_h[:, :, :-k]
    pv = np.pad(yh, ((0, 0), (r + 1, r), (0, 0)), mode="edge")
    cs_v = np.cumsum(pv, axis=1, dtype=np.float32)
    return (cs_v[:, k:, :] - cs_v[:, :-k, :]) * inv_k2


def bilinear_sample(img, dx, dy):
    H, W = img.shape
    ix = int(math.floor(dx))
    iy = int(math.floor(dy))
    fx = np.float32(dx - ix)
    fy = np.float32(dy - iy)
    pad = max(abs(ix) + 2, abs(iy) + 2, 4)
    pimg = np.pad(img, ((pad, pad), (pad, pad)), mode="edge")
    y0 = pad + iy
    x0 = pad + ix
    return (
        pimg[y0:y0 + H, x0:x0 + W] * np.float32((1.0 - fx) * (1.0 - fy))
        + pimg[y0:y0 + H, x0 + 1:x0 + W + 1] * np.float32(fx * (1.0 - fy))
        + pimg[y0 + 1:y0 + H + 1, x0:x0 + W] * np.float32((1.0 - fx) * fy)
        + pimg[y0 + 1:y0 + H + 1, x0 + 1:x0 + W + 1] * np.float32(fx * fy)
    )


def bilinear_strided2(img, dx, dy, m):
    """Sample inner 2x-strided grid [m:-m:2, m:-m:2] and central finite diffs in one pass."""
    H, W = img.shape
    ix = int(math.floor(dx))
    iy = int(math.floor(dy))
    fx = np.float32(dx - ix)
    fy = np.float32(dy - iy)
    pad = max(abs(ix) + 3, abs(iy) + 3, 4)
    pimg = np.pad(img, ((pad, pad), (pad, pad)), mode="edge")
    ys = pad + iy + m
    ye = pad + iy + H - m
    xs = pad + ix + m
    xe = pad + ix + W - m
    w00 = np.float32((1.0 - fx) * (1.0 - fy))
    w10 = np.float32(fx * (1.0 - fy))
    w01 = np.float32((1.0 - fx) * fy)
    w11 = np.float32(fx * fy)
    base = (
        pimg[ys:ye:2, xs:xe:2] * w00
        + pimg[ys:ye:2, xs + 1:xe + 1:2] * w10
        + pimg[ys + 1:ye + 1:2, xs:xe:2] * w01
        + pimg[ys + 1:ye + 1:2, xs + 1:xe + 1:2] * w11
    )
    rx = (
        pimg[ys:ye:2, xs + 2:xe + 2:2] * w00
        + pimg[ys:ye:2, xs + 3:xe + 3:2] * w10
        + pimg[ys + 1:ye + 1:2, xs + 2:xe + 2:2] * w01
        + pimg[ys + 1:ye + 1:2, xs + 3:xe + 3:2] * w11
    )
    lx = (
        pimg[ys:ye:2, xs - 2:xe - 2:2] * w00
        + pimg[ys:ye:2, xs - 1:xe - 1:2] * w10
        + pimg[ys + 1:ye + 1:2, xs - 2:xe - 2:2] * w01
        + pimg[ys + 1:ye + 1:2, xs - 1:xe - 1:2] * w11
    )
    dy_p = (
        pimg[ys + 2:ye + 2:2, xs:xe:2] * w00
        + pimg[ys + 2:ye + 2:2, xs + 1:xe + 1:2] * w10
        + pimg[ys + 3:ye + 3:2, xs:xe:2] * w01
        + pimg[ys + 3:ye + 3:2, xs + 1:xe + 1:2] * w11
    )
    dy_m = (
        pimg[ys - 2:ye - 2:2, xs:xe:2] * w00
        + pimg[ys - 2:ye - 2:2, xs + 1:xe + 1:2] * w10
        + pimg[ys - 1:ye - 1:2, xs:xe:2] * w01
        + pimg[ys - 1:ye - 1:2, xs + 1:xe + 1:2] * w11
    )
    return base, (rx - lx) * np.float32(0.25), (dy_p - dy_m) * np.float32(0.25)


def estimate_pan_ultra(imgA, imgB, pred_dx=0.0, pred_dy=0.0):
    """Estimate subpixel global camera translation (dx, dy) via coarse search + 3-iter IRLS LK."""
    H, W = imgA.shape
    m = min(12, max(2, min(H, W) // 6))
    max_shift = max(1, m - 1)
    rx_lim = min(8, max_shift)
    ry_lim = min(3, max_shift)

    ga_4 = imgA[m:-m:4, m:-m:4]
    px = max(-max_shift, min(max_shift, int(round(pred_dx))))
    py = max(-max_shift, min(max_shift, int(round(pred_dy))))

    cands = {(0, 0), (px, py)}
    for dy in range(-4 if ry_lim >= 4 else -ry_lim, ry_lim + 1, 2):
        for dx in range(-rx_lim, rx_lim + 1, 2):
            cands.add((dx, dy))
            if abs(px) + abs(py) > 0:
                nx = max(-max_shift, min(max_shift, px + dx // 2))
                ny = max(-max_shift, min(max_shift, py + dy // 2))
                cands.add((nx, ny))

    best = (1e9, 0, 0)
    for dx, dy in cands:
        err = float(np.abs(ga_4 - imgB[m + dy:H - m + dy:4, m + dx:W - m + dx:4]).mean())
        if err < best[0]:
            best = (err, dx, dy)

    bx, by = best[1], best[2]
    for oy in (-1, 0, 1):
        for ox in (-1, 0, 1):
            dx = max(-max_shift, min(max_shift, bx + ox))
            dy = max(-max_shift, min(max_shift, by + oy))
            if (dx, dy) in cands:
                continue
            err = float(np.abs(ga_4 - imgB[m + dy:H - m + dy:4, m + dx:W - m + dx:4]).mean())
            if err < best[0]:
                best = (err, dx, dy)
    dx, dy = float(best[1]), float(best[2])

    ga_2 = imgA[m:-m:2, m:-m:2]
    for _ in range(3):
        wb, wx, wy = bilinear_strided2(imgB, dx, dy, m)
        it = ga_2 - wb
        rob = np.float32(1.0) / (np.float32(1.0) + (it * np.float32(25.0)) ** 2)
        rw = rob * wx
        ry = rob * wy
        a11 = float((rw * wx).sum()) + 1e-4
        a12 = float((rw * wy).sum())
        a22 = float((ry * wy).sum()) + 1e-4
        b1 = float((rw * it).sum())
        b2 = float((ry * it).sum())
        det = a11 * a22 - a12 * a12
        if det > 1e-5:
            sx = float(np.clip((a22 * b1 - a12 * b2) / det, -1.0, 1.0))
            sy = float(np.clip((a11 * b2 - a12 * b1) / det, -1.0, 1.0))
            dx += sx
            dy += sy
            if abs(sx) + abs(sy) < 0.015:
                break
    return dx, dy


def _cluster3x3_abs(s, pad_m, Wc_in, inv9):
    cl = np.abs(
        (
            s[:-2, :-2] + s[:-2, 1:-1] + s[:-2, 2:]
            + s[1:-1, :-2] + s[1:-1, 1:-1] + s[1:-1, 2:]
            + s[2:, :-2] + s[2:, 1:-1] + s[2:, 2:]
        ) * inv9
    )
    if pad_m > 0:
        cl = cl[pad_m:-pad_m, pad_m:-pad_m]
    return cl * Wc_in


def analyze_dead_frames(frames_u8, n_frames, use_roi, small_mov):
    if len(frames_u8) < n_frames:
        pad_n = n_frames - len(frames_u8)
        frames_u8 = np.concatenate([frames_u8, np.repeat(frames_u8[-1:], pad_n, axis=0)], axis=0)
    elif len(frames_u8) > n_frames:
        frames_u8 = frames_u8[:n_frames]

    if n_frames < 2:
        return list(range(n_frames))

    n, H, W_dim = frames_u8.shape[0], frames_u8.shape[1], frames_u8.shape[2]
    luma = frames_u8.astype(np.float32) * np.float32(1.0 / 255.0)
    if luma.ndim == 4:
        luma = np.float32(0.299) * luma[..., 0] + np.float32(0.587) * luma[..., 1] + np.float32(0.114) * luma[..., 2]

    # Smooth illumination/glow estimation (~15px effective span)
    low_y = box_blur_cumsum(box_blur_cumsum(luma, 5), 3)
    hp_y = luma - low_y

    if use_roi:
        yy, xx = np.mgrid[0:H, 0:W_dim]
        u = (xx + 0.5) / W_dim * 2.0 - 1.0
        v = (yy + 0.5) / H * 2.0 - 1.0
        r2 = u * u + v * v
        # Keep broad core of Subject Box while tapering outer corners gently
        Wc = np.clip((1.05 - r2) / 0.25, 0.35, 1.0).astype(np.float32)
    else:
        Wc = np.ones((H, W_dim), dtype=np.float32)

    pad_m = min(6, max(1, (min(H, W_dim) - 8) // 4)) if (H > 16 and W_dim > 16) else 0
    in_off = pad_m + 1
    Wc_in = Wc[in_off:-in_off, in_off:-in_off] if (H > in_off * 2 + 2 and W_dim > in_off * 2 + 2) else Wc[1:-1, 1:-1]
    Wsum = float(Wc_in.sum()) + 1e-6
    pix_cnt = float(Wc_in.size)
    inv9 = np.float32(1.0 / 9.0)
    k_p995 = min(Wc_in.size, max(8, int(pix_cnt * 0.005)))
    k_p998 = min(k_p995, max(6, int(pix_cnt * 0.0012)))

    if small_mov:
        cl_m_gate, p995_gate, p998_gate, cl_thr, cl_f_gate = 0.0038, 0.028, 0.050, 0.017, 0.008
    else:
        cl_m_gate, p995_gate, p998_gate, cl_thr, cl_f_gate = 0.0052, 0.038, 0.060, 0.020, 0.011

    kept = [0]
    anchor = 0
    pred_dx = pred_dy = 0.0

    for i in range(1, n):
        # 1. Exact/near-exact repeat fast-path
        s0 = hp_y[anchor] - hp_y[i]
        cl0 = _cluster3x3_abs(s0, pad_m, Wc_in, inv9)
        m0 = float(cl0.sum()) / Wsum
        if m0 < 0.0012 and float(cl0.max()) < 0.018:
            pred_dx = pred_dy = 0.0
            continue

        # 2. Hard cut fast-path
        if float(np.abs(luma[i, ::2, ::2] - luma[anchor, ::2, ::2]).mean()) >= 0.16:
            kept.append(i)
            anchor = i
            pred_dx = pred_dy = 0.0
            continue

        # 3. Compensate global camera pan + smooth illumination gain alpha
        dx, dy = estimate_pan_ultra(luma[anchor], luma[i], pred_dx, pred_dy)
        hb = bilinear_sample(hp_y[i], dx, dy)
        ha_in = hp_y[anchor, in_off:-in_off, in_off:-in_off]
        hb_in = hb[in_off:-in_off, in_off:-in_off]
        alpha = float(np.clip((ha_in * hb_in).sum() / (float((hb_in * hb_in).sum()) + 1e-6), 0.65, 1.50))

        cl_c = _cluster3x3_abs(hp_y[anchor] - np.float32(alpha) * hb, pad_m, Wc_in, inv9)
        mc = float(cl_c.sum()) / Wsum

        # Check static-camera illumination scaling as well
        hb0_in = hp_y[i, in_off:-in_off, in_off:-in_off]
        alpha0 = float(np.clip((ha_in * hb0_in).sum() / (float((hb0_in * hb0_in).sum()) + 1e-6), 0.65, 1.50))
        if abs(alpha0 - 1.0) > 0.03:
            cl0 = _cluster3x3_abs(hp_y[anchor] - np.float32(alpha0) * hp_y[i], pad_m, Wc_in, inv9)
            m0 = float(cl0.sum()) / Wsum

        # Only adopt pan compensation when it measurably explains global translation
        if m0 > mc * 1.15 and abs(dx) + abs(dy) > 0.08:
            use_cl, use_m = cl_c, mc
            pred_dx, pred_dy = dx, dy
        else:
            use_cl, use_m = cl0, m0
            pred_dx = pred_dy = 0.0

        # 4. O(N) tail-percentile + regional cluster gates (catches subtle eyes/mouth/hair without H.264 noise)
        flat = use_cl.ravel()
        top_vals = np.partition(flat, -k_p995)[-k_p995:]
        p995 = float(top_vals.min())
        p998 = float(np.partition(top_vals, -k_p998)[-k_p998:].min())
        frac = float(np.count_nonzero(flat >= cl_thr)) / pix_cnt

        if (use_m >= cl_m_gate) or (p995 >= p995_gate) or (p998 >= p998_gate) or (frac >= cl_f_gate):
            kept.append(i)
            anchor = i
            pred_dx = pred_dy = 0.0

    return kept


def process_job(ffmpeg_exe, job):
    path = job.get("input", "")
    n_frames = int(job.get("frames", 0))
    fps = float(job.get("fps", 24.0))
    start_s = max(0.0, float(job.get("start", 0.0)))
    roi = parse_roi(job.get("roi", "0,0,1,1"))
    small_mov = bool(int(job.get("small", 0)))
    stretch = max(0.05, float(job.get("stretch", 1.0)))
    src_w = int(job.get("src_w", 0))
    src_h = int(job.get("src_h", 0))

    if not path:
        return {"ok": False, "msg": "Missing input path."}
    eff_fps = fps / stretch
    frames, use_roi = decode_fast(ffmpeg_exe, path, start_s, n_frames, eff_fps, roi, src_w, src_h)
    kept = analyze_dead_frames(frames, n_frames, use_roi, small_mov)
    return {
        "ok": True,
        "kept": kept,
        "total": n_frames,
        "removed": max(0, n_frames - len(kept)),
    }


def main():
    ap = argparse.ArgumentParser(description="Aether Ultra-Fast Structural Dead Frame Engine")
    ap.add_argument("--daemon", action="store_true", help="Persistent JSON-line worker")
    ap.add_argument("--input", default="")
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--frames", type=int, default=0)
    ap.add_argument("--fps", type=float, default=24.0)
    ap.add_argument("--roi", default="0,0,1,1")
    ap.add_argument("--small", type=int, default=0)
    ap.add_argument("--stretch", type=float, default=1.0)
    ap.add_argument("--src-w", type=int, default=0)
    ap.add_argument("--src-h", type=int, default=0)
    args = ap.parse_args()

    from model_manager import get_ffmpeg_exe
    ff = get_ffmpeg_exe()

    if args.daemon:
        print(json.dumps({"ready": True}), flush=True)
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                job = json.loads(line)
                if job.get("cmd") == "quit":
                    break
                res = process_job(ff, job)
            except Exception as ex:
                res = {"ok": False, "msg": str(ex)}
            print(json.dumps(res), flush=True)
        return

    try:
        res = process_job(ff, {
            "input": args.input,
            "start": args.start,
            "frames": args.frames,
            "fps": args.fps,
            "roi": args.roi,
            "small": args.small,
            "stretch": args.stretch,
            "src_w": args.src_w,
            "src_h": args.src_h,
        })
    except Exception as ex:
        res = {"ok": False, "msg": str(ex)}
    print(json.dumps(res), flush=True)


if __name__ == "__main__":
    main()
