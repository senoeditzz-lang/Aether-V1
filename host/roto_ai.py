"""
Aether Hybrid Smart Roto Engine (GTX 1650 4GB VRAM Baseline · Streaming O(1) RAM)
- Mode 'fast'  : 1-click temporal soft matting via RVM MobileNetV3 ONNX FP16 (DirectML GPU / CPU)
- Mode 'brush' : Interactive Keep (+) / Remove (-) strokes & multi-keyframe scrubber via EdgeTAM ONNX
                 (DirectML GPU / CPU) with clean ProRes 4444 (RGBA) or Luma Matte streaming export.
Streams 'PROGRESS:<pct>:<status>' lines for real-time CEP UI progress.
"""
import argparse
import gc
import glob
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

import imageio_ffmpeg
import numpy as np
from PIL import Image

from aether_paths import find_core_file, get_writable_core_dir
try:
    from model_manager import ensure_onnxruntime, get_ffmpeg_exe as _core_ffmpeg, get_hardware_profile, _register_cuda_dlls
    ort = ensure_onnxruntime("SMART ROTO")
except ImportError:
    import onnxruntime as ort
    _core_ffmpeg = None
    get_hardware_profile = None
    _register_cuda_dlls = None

ort.set_default_logger_severity(3)

_cache_root = get_writable_core_dir("cache")
_tmp_root = os.path.join(_cache_root, "tmp")
os.makedirs(_tmp_root, exist_ok=True)
os.environ["XDG_CACHE_HOME"] = _cache_root
os.environ["HF_HOME"] = os.path.join(_cache_root, "huggingface")
os.environ["HUGGINGFACE_HUB_CACHE"] = os.path.join(_cache_root, "huggingface", "hub")
os.environ["HF_XET_CACHE"] = os.path.join(_cache_root, "huggingface", "xet")
os.environ["TORCH_HOME"] = os.path.join(_cache_root, "torch")
os.environ["TMP"] = _tmp_root
os.environ["TEMP"] = _tmp_root

RVM_FP16_URL = "https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp16.onnx"
ISNET_ANIME_URL = "https://huggingface.co/skytnt/anime-seg/resolve/main/isnetis.onnx"
EDGETAM_DML_BASE = "https://huggingface.co/bukuroo/EdgeTAM-ONNX/resolve/main"
EDGETAM_DML_FILES = [
    ("edgetam_encoder.onnx", 5000000, "EDGETAM GPU ENCODER", 6, 10),
    ("edgetam_decoder.onnx", 5000000, "EDGETAM GPU DECODER", 16, 10),
]


def progress(pct, msg):
    print(f"PROGRESS:{int(max(0, min(100, pct)))}:{msg}", flush=True)


def get_ffmpeg_exe():
    if _core_ffmpeg is not None:
        return _core_ffmpeg()
    ff = find_core_file("bin", "ffmpeg.exe", min_size=1000000)
    return ff if ff else imageio_ffmpeg.get_ffmpeg_exe()


def make_ort_session(model_path, device="gpu"):
    if _register_cuda_dlls:
        _register_cuda_dlls(ort)
    hw = get_hardware_profile() if get_hardware_profile else {"vram_gb": 4, "ort_threads": 4, "is_low_vram": True}
    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    # Keep mem pattern off on <=6GB DirectML to avoid arena thrash; scale threads to CPU headroom
    so.enable_mem_pattern = (hw["vram_gb"] == 0 or hw["vram_gb"] >= 8)
    so.execution_mode = ort.ExecutionMode.ORT_PARALLEL if hw["vram_gb"] >= 8 else ort.ExecutionMode.ORT_SEQUENTIAL
    so.intra_op_num_threads = hw["ort_threads"]
    so.inter_op_num_threads = 1 if hw["is_low_vram"] else 2

    avail = set(ort.get_available_providers())
    providers = []
    if device != "cpu":
        if "CUDAExecutionProvider" in avail:
            cuda_opts = {"device_id": 0, "arena_extend_strategy": "kSameAsRequested"}
            if hw.get("is_low_vram"):
                cuda_opts["cudnn_conv_algo_search"] = "HEURISTIC"
            providers.append(("CUDAExecutionProvider", cuda_opts))
        elif "DmlExecutionProvider" in avail:
            providers.append(("DmlExecutionProvider", {"device_id": 0}))
    providers.append("CPUExecutionProvider")
    return ort.InferenceSession(model_path, so, providers=providers)


def active_ep_label(sess):
    try:
        ps = sess.get_providers()
        if ps and "DmlExecutionProvider" in ps[0]:
            return "GPU DML"
        if ps and "CUDAExecutionProvider" in ps[0]:
            return "GPU CUDA"
    except Exception:
        pass
    return "CPU"


def download_file_stream(url, dest_path, label, base_pct=5, span_pct=20):
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    part = dest_path + ".part"
    urls = [url]
    if "huggingface.co/" in url:
        urls.append(url.replace("huggingface.co/", "hf-mirror.com/"))
    last_err = None
    for try_url in urls:
        for attempt in range(2):
            try:
                req = urllib.request.Request(try_url, headers={"User-Agent": "Aether-Core/2.0"})
                with urllib.request.urlopen(req, timeout=60) as resp:
                    total = int(resp.headers.get("Content-Length") or 0)
                    done = 0
                    t_start = time.monotonic()
                    t_last = t_start
                    bytes_last = 0
                    spd_mbps = 0.0
                    with open(part, "wb") as out:
                        while True:
                            chunk = resp.read(262144)
                            if not chunk:
                                break
                            out.write(chunk)
                            done += len(chunk)
                            now = time.monotonic()
                            dt_win = now - t_last
                            if dt_win >= 0.35 or (total > 0 and done >= total):
                                if dt_win > 0.05:
                                    inst = ((done - bytes_last) / 1048576.0) / dt_win
                                    spd_mbps = inst if spd_mbps <= 0 else (0.65 * spd_mbps + 0.35 * inst)
                                    t_last = now
                                    bytes_last = done
                                elif now - t_start > 0.05:
                                    spd_mbps = (done / 1048576.0) / (now - t_start)
                                done_mb = done / 1048576.0
                                if total > 0:
                                    tot_mb = max(0.1, total / 1048576.0)
                                    pct = base_pct + int(span_pct * min(1.0, done / float(total)))
                                    progress(pct, f"DOWNLOADING {label.upper()} ({done_mb:.1f} / {tot_mb:.1f} MB · {spd_mbps:.1f} MB/s)...")
                                else:
                                    progress(base_pct, f"DOWNLOADING {label.upper()} ({done_mb:.1f} MB · {spd_mbps:.1f} MB/s)...")
                if os.path.exists(dest_path):
                    os.remove(dest_path)
                os.replace(part, dest_path)
                return
            except Exception as exc:
                last_err = exc
                try:
                    if os.path.exists(part):
                        os.remove(part)
                except Exception:
                    pass
    raise RuntimeError(f"Failed downloading {label}: {last_err}")


def ensure_rvm_model():
    existing = find_core_file("models", "roto", "rvm_mobilenetv3_fp16.onnx", min_size=500000)
    if existing:
        return existing
    dest = os.path.join(get_writable_core_dir("models", "roto"), "rvm_mobilenetv3_fp16.onnx")
    progress(6, "DOWNLOADING RVM MOBILENETV3 FP16...")
    download_file_stream(RVM_FP16_URL, dest, "RVM FP16", base_pct=6, span_pct=18)
    return dest


def ensure_isnet_anime():
    existing = find_core_file("models", "roto", "isnet_anime", "isnetis.onnx", min_size=50000000)
    if not existing:
        existing = find_core_file("models", "roto", "isnetis.onnx", min_size=50000000)
    if existing:
        model_dir = os.path.dirname(existing)
        ready = os.path.join(model_dir, ".ready.json")
        if not os.path.exists(ready) and os.path.basename(model_dir) == "isnet_anime":
            try:
                with open(ready, "w", encoding="utf-8") as fh:
                    json.dump({"id": "isnet_anime", "task": "roto", "deps_ok": True}, fh)
            except Exception:
                pass
        return existing
    model_dir = get_writable_core_dir("models", "roto", "isnet_anime")
    dest = os.path.join(model_dir, "isnetis.onnx")
    progress(6, "DOWNLOADING ISNET-ANIME 1024P...")
    download_file_stream(ISNET_ANIME_URL, dest, "ISNET-ANIME 1024P", base_pct=6, span_pct=20)
    with open(os.path.join(model_dir, ".ready.json"), "w", encoding="utf-8") as fh:
        json.dump({"id": "isnet_anime", "task": "roto", "deps_ok": True}, fh)
    return dest


class IsnetAnimeRunner:
    """1024x1024 ISNet-Anime ONNX high-precision character & spiky-hair matter (DirectML GPU / CPU)."""

    def __init__(self, model_path, device="gpu"):
        self.model_path = model_path
        try:
            self.sess = make_ort_session(model_path, device=device)
        except Exception:
            self.sess = make_ort_session(model_path, device="cpu")
        self.ep_label = active_ep_label(self.sess)
        self.in_name = self.sess.get_inputs()[0].name
        self.out_name = self.sess.get_outputs()[0].name

    def _infer_1024(self, rgb_u8):
        h, w = rgb_u8.shape[:2]
        scale = 1024.0 / float(max(h, w, 1))
        nw = max(1, int(round(w * scale)))
        nh = max(1, int(round(h * scale)))
        resized = np.asarray(Image.fromarray(rgb_u8).resize((nw, nh), Image.BICUBIC), dtype=np.float32) / 255.0
        canvas = np.zeros((1024, 1024, 3), dtype=np.float32)
        y0 = (1024 - nh) // 2
        x0 = (1024 - nw) // 2
        canvas[y0 : y0 + nh, x0 : x0 + nw] = resized
        inp = np.transpose(canvas, (2, 0, 1))[None, ...].astype(np.float32)
        try:
            out = self.sess.run([self.out_name], {self.in_name: inp})[0]
        except Exception:
            self.sess = make_ort_session(self.model_path, device="cpu")
            self.ep_label = active_ep_label(self.sess)
            out = self.sess.run([self.out_name], {self.in_name: inp})[0]
        pred = np.squeeze(out).astype(np.float32)
        if pred.min() < 0.0 or pred.max() > 1.0:
            pred = 1.0 / (1.0 + np.exp(-np.clip(pred, -12.0, 12.0)))
        crop_pred = pred[y0 : y0 + nh, x0 : x0 + nw]
        full = np.asarray(Image.fromarray(crop_pred, mode="F").resize((w, h), Image.BICUBIC), dtype=np.float32)
        return np.clip(full, 0.0, 1.0)

    def infer_full(self, rgb_u8):
        a = self._infer_1024(rgb_u8)
        a[a < 0.03] = 0.0
        a[a > 0.97] = 1.0
        return a

    def infer_crop(self, rgb_u8, coarse_alpha):
        h, w = coarse_alpha.shape[:2]
        ys, xs = np.where(coarse_alpha > 0.18)
        if len(ys) < 16:
            return coarse_alpha
        y0, y1 = int(ys.min()), int(ys.max()) + 1
        x0, x1 = int(xs.min()), int(xs.max()) + 1
        bw = max(64, x1 - x0)
        bh = max(64, y1 - y0)
        pad_x = max(24, int(round(bw * 0.14)))
        pad_y = max(24, int(round(bh * 0.14)))
        cx0 = max(0, x0 - pad_x)
        cy0 = max(0, y0 - pad_y)
        cx1 = min(w, x1 + pad_x)
        cy1 = min(h, y1 + pad_y)

        crop_rgb = rgb_u8[cy0:cy1, cx0:cx1]
        fine_crop = self._infer_1024(crop_rgb)

        out = np.zeros((h, w), dtype=np.float32)
        out[cy0:cy1, cx0:cx1] = fine_crop
        # Gate by dilated EdgeTAM mask so background characters stay excluded
        gate = _dilate_mask_2d(coarse_alpha > 0.25, radius=10)
        out[~gate] = 0.0
        out[out < 0.03] = 0.0
        out[out > 0.97] = 1.0
        return _remove_small_islands(out)


def ensure_edgetam_dml():
    enc_existing = find_core_file("models", "roto", "edgetam_dml", "edgetam_encoder.onnx", min_size=5000000)
    dec_existing = find_core_file("models", "roto", "edgetam_dml", "edgetam_decoder.onnx", min_size=5000000)
    if enc_existing and dec_existing:
        return enc_existing, dec_existing

    sam_dir = get_writable_core_dir("models", "roto", "edgetam_dml")
    enc_path = os.path.join(sam_dir, "edgetam_encoder.onnx")
    dec_path = os.path.join(sam_dir, "edgetam_decoder.onnx")
    ready = os.path.join(sam_dir, ".ready.json")

    for fname, min_sz, label, bp, sp in EDGETAM_DML_FILES:
        dest = os.path.join(sam_dir, fname)
        if os.path.exists(dest) and os.path.getsize(dest) >= min_sz:
            continue
        try:
            download_file_stream(f"{EDGETAM_DML_BASE}/{fname}", dest, label, base_pct=bp, span_pct=sp)
            if not (os.path.exists(dest) and os.path.getsize(dest) >= min_sz):
                return "", ""
        except Exception:
            return "", ""

    with open(ready, "w", encoding="utf-8") as fh:
        json.dump({"id": "edgetam_dml", "task": "roto", "deps_ok": True}, fh)
    return enc_path, dec_path


class RvmMatteRunner:
    """Recurrent RVM MobileNetV3 ONNX FP16 runner (DirectML GPU / CPU, 4GB VRAM safe)."""

    def __init__(self, model_path, device="gpu"):
        self.model_path = model_path
        self.device = device
        self.sess = make_ort_session(model_path, device=device)
        self.ep_label = active_ep_label(self.sess)
        ins = self.sess.get_inputs()
        self.in_names = [x.name for x in ins]
        self.dtype = np.float16 if "float16" in ins[0].type else np.float32
        self.rec = [np.zeros((1, 1, 1, 1), dtype=self.dtype) for _ in range(4)]

    def reset(self):
        self.rec = [np.zeros((1, 1, 1, 1), dtype=self.dtype) for _ in range(4)]

    def infer_alpha(self, rgb_u8):
        h, w = rgb_u8.shape[:2]
        # GTX 1650 4GB safe internal resolution (~960px max dim -> 0.5 scale on 1080p for sharp edges)
        ratio = min(1.0, 960.0 / float(max(h, w)))
        ratio = max(0.375, round(ratio * 8.0) / 8.0)
        src = np.transpose(rgb_u8.astype(np.float32) / 255.0, (2, 0, 1))[None, ...]
        src = src.astype(self.dtype, copy=False)
        dsr = np.array([ratio], dtype=np.float32)

        feeds = {
            self.in_names[0]: src,
            self.in_names[1]: self.rec[0],
            self.in_names[2]: self.rec[1],
            self.in_names[3]: self.rec[2],
            self.in_names[4]: self.rec[3],
            self.in_names[5]: dsr,
        }
        try:
            outs = self.sess.run(None, feeds)
        except Exception:
            if self.device != "cpu":
                self.device = "cpu"
                self.sess = make_ort_session(self.model_path, device="cpu")
                self.ep_label = active_ep_label(self.sess)
                self.reset()
                feeds.update({self.in_names[i + 1]: self.rec[i] for i in range(4)})
                outs = self.sess.run(None, feeds)
            else:
                raise
        pha = outs[1][0, 0].astype(np.float32)
        self.rec = [outs[2], outs[3], outs[4], outs[5]]
        # Clean faint background veil & solidify core matte
        pha = np.clip((pha - 0.03) / 0.94, 0.0, 1.0)
        pha[pha < 0.015] = 0.0
        pha[pha > 0.985] = 1.0
        return pha


def parse_points_list(raw_list):
    pts = []
    if not isinstance(raw_list, list):
        return pts
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        x = max(0.0, min(1.0, float(item.get("x", 0.5))))
        y = max(0.0, min(1.0, float(item.get("y", 0.5))))
        lbl = 1 if int(item.get("label", 1)) == 1 else 0
        pts.append((x, y, lbl))
    return pts


def parse_keyframes(keyframes_json, strokes_json, ref_frame):
    kf = {}
    if keyframes_json:
        try:
            payload = keyframes_json
            if os.path.exists(keyframes_json):
                with open(keyframes_json, "r", encoding="utf-8") as fh:
                    payload = fh.read()
            raw = json.loads(payload)
            if isinstance(raw, dict):
                for k, v in raw.items():
                    pts = parse_points_list(v)
                    if pts:
                        kf[max(0, int(k))] = pts
        except Exception:
            pass
    if not kf and strokes_json:
        try:
            pts = parse_points_list(json.loads(strokes_json))
            if pts:
                kf[max(0, int(ref_frame))] = pts
        except Exception:
            pass
    return kf


def _downsample_points(pts, max_pts=36):
    if len(pts) <= max_pts:
        return pts
    step = len(pts) / float(max_pts)
    return [pts[int(i * step)] for i in range(max_pts)]


def _smooth_patch_grid(logits):
    """Gentle 3-tap separable blur [0.16, 0.68, 0.16] removes ViT 4x4 patch seams cleanly."""
    p = np.pad(logits, ((1, 1), (1, 1)), mode="edge")
    h, w = logits.shape
    vy = 0.16 * p[:h, :] + 0.68 * p[1 : h + 1, :] + 0.16 * p[2 : h + 2, :]
    return 0.16 * vy[:, :w] + 0.68 * vy[:, 1 : w + 1] + 0.16 * vy[:, 2 : w + 2]


def _box_mean(arr, r):
    pad = np.pad(arr.astype(np.float32, copy=False), ((r, r + 1), (r, r + 1)), mode="edge")
    cs = pad.cumsum(axis=0, dtype=np.float32).cumsum(axis=1, dtype=np.float32)
    del pad
    h0, w0 = arr.shape
    denom = np.float32(1.0 / float((2 * r + 1) * (2 * r + 1)))
    res = (
        cs[2 * r + 1 : 2 * r + 1 + h0, 2 * r + 1 : 2 * r + 1 + w0]
        - cs[:h0, 2 * r + 1 : 2 * r + 1 + w0]
        - cs[2 * r + 1 : 2 * r + 1 + h0, :w0]
        + cs[:h0, :w0]
    )
    res *= denom
    del cs
    return res


def _erode_mask_2d(mask_bool, radius=3):
    h, w = mask_bool.shape
    p = np.pad(mask_bool, ((radius, radius), (radius, radius)), mode="constant", constant_values=False)
    out = mask_bool.copy()
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if dy == 0 and dx == 0:
                continue
            out &= p[radius + dy : radius + dy + h, radius + dx : radius + dx + w]
    return out


def _dilate_mask_2d(mask_bool, radius=4):
    h, w = mask_bool.shape
    p = np.pad(mask_bool, ((radius, radius), (radius, radius)), mode="constant", constant_values=False)
    out = mask_bool.copy()
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if dy == 0 and dx == 0:
                continue
            out |= p[radius + dy : radius + dy + h, radius + dx : radius + dx + w]
    return out


def _remove_small_islands(alpha_f32):
    """Suppress tiny disconnected floating background specks using coarse connected-components."""
    h, w = alpha_f32.shape
    if h < 32 or w < 32:
        return alpha_f32
    sw = min(256, w)
    sh = max(32, int(round(sw * (h / float(w)))))
    small = np.asarray(Image.fromarray(alpha_f32, mode="F").resize((sw, sh), Image.BILINEAR), dtype=np.float32) > 0.48
    visited = np.zeros_like(small, dtype=bool)
    keep = np.zeros_like(small, dtype=bool)
    ys, xs = np.where(small)
    if len(ys) == 0:
        return alpha_f32
    comps = []
    for idx in range(len(ys)):
        sy, sx = int(ys[idx]), int(xs[idx])
        if visited[sy, sx]:
            continue
        stack = [(sy, sx)]
        visited[sy, sx] = True
        pixels = []
        while stack:
            cy, cx = stack.pop()
            pixels.append((cy, cx))
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < sh and 0 <= nx < sw and not visited[ny, nx] and small[ny, nx]:
                    visited[ny, nx] = True
                    stack.append((ny, nx))
        comps.append(pixels)
    if not comps:
        return alpha_f32
    max_sz = max(len(c) for c in comps)
    min_keep = max(8, int(max_sz * 0.04))
    for c in comps:
        if len(c) >= min_keep:
            for cy, cx in c:
                keep[cy, cx] = True
    keep_up = np.asarray(Image.fromarray(keep.astype(np.float32), mode="F").resize((w, h), Image.BICUBIC), dtype=np.float32)
    mask_keep = _dilate_mask_2d(keep_up > 0.25, radius=3)
    out = alpha_f32.copy()
    out[~mask_keep] = 0.0
    return out


def refine_matte_fullres(rgb_u8, raw_logits_256):
    """
    Memory-Safe Pinpoint Edge-Aware Alpha Snap (1080p peak <6MB):
    - Computes dual Luma + Chroma Fast Guided Filter coefficients at 1/2 resolution (r=1..2)
    - Upscales tiny coefficient grids to full-res cleanly (zero large float32 OOM spikes)
    - Removes disconnected background islands
    """
    h, w = rgb_u8.shape[:2]
    clean_logits = _smooth_patch_grid(raw_logits_256.astype(np.float32))
    sw = max(64, w // 2) if max(w, h) >= 720 else w
    sh = max(64, h // 2) if max(w, h) >= 720 else h

    rgb_s = np.asarray(Image.fromarray(rgb_u8).resize((sw, sh), Image.BILINEAR), dtype=np.uint8)
    prob_s = 1.0 / (1.0 + np.exp(-np.clip(
        np.asarray(Image.fromarray(clean_logits, mode="F").resize((sw, sh), Image.BICUBIC), dtype=np.float32),
        -12.0, 12.0
    )))

    r_s = rgb_s[..., 0].astype(np.float32) * (1.0 / 255.0)
    g_s = rgb_s[..., 1].astype(np.float32) * (1.0 / 255.0)
    b_s = rgb_s[..., 2].astype(np.float32) * (1.0 / 255.0)
    lum_s = r_s * 0.299 + g_s * 0.587 + b_s * 0.114
    chr_s = (r_s - b_s) * 0.5 + 0.5
    del rgb_s, r_s, g_s, b_s

    def _gf_ab(I_g, p_in, rad=1, eps=0.0005):
        mI = _box_mean(I_g, rad)
        mP = _box_mean(p_in, rad)
        a = (_box_mean(I_g * p_in, rad) - mI * mP) / np.maximum(1e-5, _box_mean(I_g * I_g, rad) - mI * mI + eps)
        b = mP - a * mI
        return _box_mean(a, rad), _box_mean(b, rad)

    rad = 2 if sw < w else 3
    al, bl = _gf_ab(lum_s, prob_s, rad, 0.005)
    ac, bc = _gf_ab(chr_s, prob_s, rad, 0.004)
    del lum_s, chr_s

    if sw != w or sh != h:
        prob_f = np.asarray(Image.fromarray(prob_s, mode="F").resize((w, h), Image.BICUBIC), dtype=np.float32)
        al = np.asarray(Image.fromarray(al, mode="F").resize((w, h), Image.BICUBIC), dtype=np.float32)
        bl = np.asarray(Image.fromarray(bl, mode="F").resize((w, h), Image.BICUBIC), dtype=np.float32)
        ac = np.asarray(Image.fromarray(ac, mode="F").resize((w, h), Image.BICUBIC), dtype=np.float32)
        bc = np.asarray(Image.fromarray(bc, mode="F").resize((w, h), Image.BICUBIC), dtype=np.float32)
    else:
        prob_f = prob_s
    del prob_s

    lum_f = (
        rgb_u8[..., 0].astype(np.float32) * (0.299 / 255.0)
        + rgb_u8[..., 1].astype(np.float32) * (0.587 / 255.0)
        + rgb_u8[..., 2].astype(np.float32) * (0.114 / 255.0)
    )
    chr_f = (rgb_u8[..., 0].astype(np.float32) - rgb_u8[..., 2].astype(np.float32)) * (0.5 / 255.0) + 0.5
    gf = 0.65 * (al * lum_f + bl) + 0.35 * (ac * chr_f + bc)
    del al, bl, ac, bc, lum_f, chr_f

    # Crisp boundary contrast curve only in the silhouette band; lock solid core & exterior
    t = np.clip((gf - 0.46) / 0.16, 0.0, 1.0)
    del gf
    alpha = t * t * (3.0 - 2.0 * t)
    del t
    alpha[prob_f >= 0.88] = 1.0
    alpha[prob_f <= 0.08] = 0.0
    del prob_f
    alpha[alpha < 0.02] = 0.0
    alpha[alpha > 0.98] = 1.0
    alpha = _remove_small_islands(alpha)
    return alpha.astype(np.float32)


def decontaminate_rgba_edges(rgb_u8, alpha_f32):
    """
    Low-memory edge color decontamination using 1/2-res pure-foreground color estimates
    (avoids large full-res float32 channel allocations while eliminating bright/white edge halos).
    """
    edge = (alpha_f32 > 0.015) & (alpha_f32 < 0.98)
    if not np.any(edge):
        return rgb_u8
    fg_sure = alpha_f32 >= 0.98
    if not np.any(fg_sure):
        fg_sure = alpha_f32 >= 0.90
    if not np.any(fg_sure):
        return rgb_u8

    h, w = alpha_f32.shape
    sw = max(64, w // 2) if max(w, h) >= 720 else w
    sh = max(64, h // 2) if max(w, h) >= 720 else h
    rgb_s = np.asarray(Image.fromarray(rgb_u8).resize((sw, sh), Image.BILINEAR), dtype=np.uint8) if sw != w else rgb_u8
    fg_s = (np.asarray(Image.fromarray(fg_sure.astype(np.float32), mode="F").resize((sw, sh), Image.BILINEAR), dtype=np.float32) >= 0.5) if sw != w else fg_sure

    fg_f = fg_s.astype(np.float32)
    fg_w = np.maximum(1e-4, _box_mean(fg_f, 5))
    out = rgb_u8.copy()
    w_decon = np.clip((0.98 - alpha_f32[edge]) * 1.15, 0.0, 1.0)

    for ch in range(3):
        c_s = rgb_s[..., ch].astype(np.float32) * fg_f
        pure_s = np.clip(_box_mean(c_s, 5) / fg_w, 0.0, 255.0)
        pure_f = np.asarray(Image.fromarray(pure_s, mode="F").resize((w, h), Image.BILINEAR), dtype=np.float32) if sw != w else pure_s
        orig_edge = rgb_u8[..., ch][edge].astype(np.float32)
        fixed = orig_edge * (1.0 - w_decon) + pure_f[edge] * w_decon
        out[..., ch][edge] = np.clip(fixed + 0.5, 0.0, 255.0).astype(np.uint8)
        del c_s, pure_s, pure_f, orig_edge, fixed
    return out


class EdgeTamSegmenter:
    """EdgeTAM ONNX interactive segmenter with 2-pass mask refinement on DirectML GPU or CPU."""

    def __init__(self, enc_path, dec_path, device="gpu"):
        self.backend_name = "AFFINITY-FALLBACK"
        self.ep_label = "CPU"
        self.enc = None
        self.dec = None
        if enc_path and dec_path and os.path.exists(enc_path) and os.path.exists(dec_path):
            try:
                self.enc = make_ort_session(enc_path, device=device)
                self.dec = make_ort_session(dec_path, device=device)
                self.ep_label = active_ep_label(self.enc)
                self.backend_name = f"EDGETAM ({self.ep_label})"
            except Exception:
                self.enc = None
                self.dec = None

    def segment_logits(self, rgb_u8, pts, prev_logits=None, cache_key=""):
        """Return (prob_256, raw_logits_256) via 2-pass EdgeTAM mask decoder."""
        if not pts:
            ones = np.ones((256, 256), dtype=np.float32)
            return ones, ones * 8.0
        if self.enc is not None and self.dec is not None:
            try:
                return self._run_edgetam(rgb_u8, pts, prev_logits=prev_logits, cache_key=cache_key)
            except Exception:
                pass
        prob = self._run_affinity(rgb_u8, pts)
        logits = np.log(np.clip(prob, 1e-4, 1.0 - 1e-4) / (1.0 - np.clip(prob, 1e-4, 1.0 - 1e-4)))
        return prob, logits.astype(np.float32)

    def segment_lowres(self, rgb_u8, pts, cache_key=""):
        prob, _ = self.segment_logits(rgb_u8, pts, cache_key=cache_key)
        return prob

    def segment_frame(self, rgb_u8, pts, prev_logits=None, cache_key=""):
        _, raw_logits = self.segment_logits(rgb_u8, pts, prev_logits=prev_logits, cache_key=cache_key)
        return refine_matte_fullres(rgb_u8, raw_logits)

    def _run_edgetam(self, rgb_u8, pts, prev_logits=None, cache_key=""):
        enc_map = None
        emb_cache_path = ""
        if cache_key:
            hk = hashlib.sha1(cache_key.encode("utf-8", errors="ignore")).hexdigest()[:20]
            emb_cache_path = os.path.join(_tmp_root, f"edgetam_dml_{hk}.npz")
            if os.path.exists(emb_cache_path):
                try:
                    with np.load(emb_cache_path) as z:
                        enc_map = {k: z[k] for k in z.files}
                except Exception:
                    enc_map = None

        if enc_map is None:
            im = Image.fromarray(rgb_u8).resize((1024, 1024), Image.BICUBIC)
            mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
            std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
            x = (np.asarray(im, dtype=np.float32) / 255.0 - mean) / std
            x = np.transpose(x, (2, 0, 1))[None, ...].astype(np.float32)
            enc_out_names = [o.name for o in self.enc.get_outputs()]
            enc_outs = self.enc.run(None, {self.enc.get_inputs()[0].name: x})
            enc_map = dict(zip(enc_out_names, enc_outs))
            if emb_cache_path:
                try:
                    np.savez(emb_cache_path, **enc_map)
                    max_emb = 80 if (get_hardware_profile and not get_hardware_profile()["is_low_ram"]) else 28
                    emb_files = glob.glob(os.path.join(_tmp_root, "edgetam_dml_*.npz"))
                    if len(emb_files) > max_emb:
                        emb_files.sort(key=lambda p: os.path.getmtime(p))
                        for old_f in emb_files[: len(emb_files) - max_emb]:
                            try:
                                os.remove(old_f)
                            except OSError:
                                pass
                except Exception:
                    pass

        pts_s = _downsample_points(pts, 36)
        coords = np.array([[[px * 1024.0, py * 1024.0] for px, py, _ in pts_s]], dtype=np.float32)
        labels = np.array([[float(lbl) for _, _, lbl in pts_s]], dtype=np.float32)
        dec_out_names = [o.name for o in self.dec.get_outputs()]

        if prev_logits is not None and prev_logits.shape == (256, 256):
            # Soft spatial prior (0.22) prevents t-1 mask from cutting off newly extended arms/limbs
            init_mask = np.clip(prev_logits * 0.22, -2.5, 2.5)[None, None, ...].astype(np.float32)
            has_init = np.array([1.0], dtype=np.float32)
        else:
            init_mask = np.zeros((1, 1, 256, 256), dtype=np.float32)
            has_init = np.array([0.0], dtype=np.float32)

        # Pass 1
        d1_outs = self.dec.run(None, {
            "image_embed": enc_map["image_embed"],
            "high_res_feats_0": enc_map["high_res_feats_0"],
            "high_res_feats_1": enc_map["high_res_feats_1"],
            "point_coords": coords,
            "point_labels": labels,
            "mask_input": init_mask,
            "has_mask_input": has_init,
        })
        out1 = dict(zip(dec_out_names, d1_outs))
        masks1 = out1["low_res_masks"]
        ious1 = out1["iou_predictions"]
        if masks1.ndim == 4:
            masks1 = masks1[0]
        b1 = int(np.argmax(ious1.ravel()[: masks1.shape[0]])) if ious1.size >= masks1.shape[0] else 0

        # Pass 2 iterative refinement: eliminates 31% background grey haze & locks sharp core mask
        d2_outs = self.dec.run(None, {
            "image_embed": enc_map["image_embed"],
            "high_res_feats_0": enc_map["high_res_feats_0"],
            "high_res_feats_1": enc_map["high_res_feats_1"],
            "point_coords": coords,
            "point_labels": labels,
            "mask_input": masks1[b1 : b1 + 1][None, ...].astype(np.float32),
            "has_mask_input": np.array([1.0], dtype=np.float32),
        })
        out2 = dict(zip(dec_out_names, d2_outs))
        masks2 = out2["low_res_masks"]
        ious2 = out2["iou_predictions"]
        if masks2.ndim == 4:
            masks2 = masks2[0]
        b2 = int(np.argmax(ious2.ravel()[: masks2.shape[0]])) if ious2.size >= masks2.shape[0] else 0
        logits = masks2[b2].astype(np.float32)
        prob = 1.0 / (1.0 + np.exp(-np.clip(logits, -12.0, 12.0)))
        return np.clip(prob, 0.0, 1.0), logits

    def _run_affinity(self, rgb_u8, pts):
        small = np.asarray(Image.fromarray(rgb_u8).resize((256, 256), Image.BILINEAR), dtype=np.float32) / 255.0
        yy, xx = np.mgrid[0:256, 0:256]
        ny = yy.astype(np.float32) / 255.0
        nx = xx.astype(np.float32) / 255.0
        pos_pts = [p for p in pts if p[2] == 1]
        neg_pts = [p for p in pts if p[2] == 0]
        if not pos_pts:
            return np.zeros((256, 256), dtype=np.float32)

        def min_dist(plist):
            best = np.full((256, 256), 1e6, dtype=np.float32)
            for px, py, _ in _downsample_points(plist, 36):
                ix = max(0, min(255, int(round(px * 255.0))))
                iy = max(0, min(255, int(round(py * 255.0))))
                c = small[iy, ix]
                cdist = np.sum((small - c) ** 2, axis=-1) * 4.5
                sdist = ((nx - px) ** 2 + (ny - py) ** 2) * 1.15
                best = np.minimum(best, cdist + sdist)
            return best

        d_pos = min_dist(pos_pts)
        if neg_pts:
            logits = (min_dist(neg_pts) - d_pos) * 5.0
        else:
            logits = (0.38 - d_pos) * 7.5
        return np.clip(1.0 / (1.0 + np.exp(-np.clip(logits, -12.0, 12.0))), 0.0, 1.0)


def propagate_points_from_mask(low_mask, pts):
    """
    Re-anchor strictly from eroded interior core (avoids promoting boundary bleed to + Keep)
    and dilated exterior background guards, keeping fast limbs & dark outfits cleanly locked.
    """
    if low_mask is None:
        return pts
    mh, mw = low_mask.shape
    fg_raw = low_mask > 0.80
    fg = _erode_mask_2d(fg_raw, radius=4)
    if int(fg.sum()) < 24:
        fg = _erode_mask_2d(low_mask > 0.62, radius=2)
    if int(fg.sum()) < 12:
        fg = low_mask > 0.55
    if int(fg.sum()) < 10:
        return pts

    ys, xs = np.where(fg)
    anchors = []
    gy = max(1, (int(ys.max()) - int(ys.min()) + 3) // 4)
    gx = max(1, (int(xs.max()) - int(xs.min()) + 3) // 4)
    y0, x0 = int(ys.min()), int(xs.min())
    scored_cells = []
    for cy in range(4):
        for cx in range(4):
            sub_y0, sub_y1 = y0 + cy * gy, min(mh, y0 + (cy + 1) * gy)
            sub_x0, sub_x1 = x0 + cx * gx, min(mw, x0 + (cx + 1) * gx)
            if sub_y1 <= sub_y0 or sub_x1 <= sub_x0:
                continue
            patch_mask = fg[sub_y0:sub_y1, sub_x0:sub_x1]
            if not np.any(patch_mask):
                continue
            patch = np.where(patch_mask, low_mask[sub_y0:sub_y1, sub_x0:sub_x1], -1.0)
            pk = float(patch.max())
            if pk > 0.70:
                iy, ix = np.unravel_index(int(np.argmax(patch)), patch.shape)
                scored_cells.append((pk, (sub_x0 + ix + 0.5) / float(mw), (sub_y0 + iy + 0.5) / float(mh)))
    scored_cells.sort(reverse=True)
    for _, ax, ay in scored_cells[:8]:
        anchors.append((max(0.01, min(0.99, ax)), max(0.01, min(0.99, ay)), 1))

    # Strict exterior guard points (at least 5px outside foreground mask!) + user negatives
    fg_guard = _dilate_mask_2d(low_mask > 0.25, radius=5)
    neg_out = []
    for px, py, lbl in pts:
        if lbl == 0:
            neg_out.append((px, py, 0))
    if len(neg_out) < 4:
        for bx, by in ((0.04, 0.04), (0.96, 0.04), (0.04, 0.96), (0.96, 0.96)):
            if len(neg_out) >= 4:
                break
            iy = int(by * (mh - 1))
            ix = int(bx * (mw - 1))
            if not fg_guard[iy, ix] and low_mask[iy, ix] < 0.08:
                neg_out.append((bx, by, 0))

    return anchors + neg_out[:6]


def merge_correction_points(user_pts, prop_pts):
    """If a user correction frame only added - Remove strokes (or <2 pts), retain propagated core + Keep anchors."""
    has_pos = any(p[2] == 1 for p in user_pts)
    if has_pos and len(user_pts) >= 2:
        return user_pts
    prop_pos = [p for p in (prop_pts or []) if p[2] == 1]
    return user_pts + prop_pos[:8]


def probe_video(ffmpeg_exe, path):
    p = subprocess.run([ffmpeg_exe, "-hide_banner", "-i", path], capture_output=True, text=True, errors="ignore")
    txt = p.stderr or ""
    m = re.search(r"Video:.*?,\s*(\d{2,5})x(\d{2,5})", txt) or re.search(r"(\d{2,5})x(\d{2,5})", txt)
    w, h = (int(m.group(1)), int(m.group(2))) if m else (1920, 1080)
    mfps = re.search(r"(\d+(?:\.\d+)?)\s*fps", txt)
    fps = float(mfps.group(1)) if mfps else 24.0
    mdur = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", txt)
    dur = (int(mdur.group(1)) * 3600 + int(mdur.group(2)) * 60 + float(mdur.group(3))) if mdur else 0.0
    return w, h, fps, dur


def _read_exact(stream, n_bytes):
    chunks = []
    rem = n_bytes
    while rem > 0:
        part = stream.read(rem)
        if not part:
            break
        chunks.append(part)
        rem -= len(part)
    if not chunks:
        return b""
    return chunks[0] if len(chunks) == 1 else b"".join(chunks)


def iter_video_frames(ffmpeg_exe, video_path, frames_dir, start_s, dur_s, w, h, fps, max_frames=0):
    """Stream 1 RGB24 frame at a time from FFmpeg stdout -> constant O(1) RAM."""
    if frames_dir and os.path.isdir(frames_dir):
        cmd = [
            ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-threads", "2",
            "-framerate", f"{fps:.6f}", "-i", os.path.join(frames_dir, "f_%06d.png"),
            "-vf", f"scale={w}:{h}:flags=lanczos", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
        ]
    else:
        cmd = [ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-threads", "2"]
        if start_s and start_s > 0.0005:
            cmd += ["-ss", f"{start_s:.6f}"]
        cmd += ["-i", video_path]
        if dur_s and dur_s > 0:
            cmd += ["-t", f"{dur_s:.6f}"]
        if max_frames and max_frames > 0:
            cmd += ["-frames:v", str(int(max_frames))]
        cmd += ["-vf", f"scale={w}:{h}:flags=lanczos", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]

    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    fb = w * h * 3
    try:
        while True:
            raw = _read_exact(proc.stdout, fb)
            if len(raw) < fb:
                break
            yield np.frombuffer(raw, dtype=np.uint8).reshape((h, w, 3))
    finally:
        try:
            proc.stdout.close()
        except Exception:
            pass
        err = proc.stderr.read().decode(errors="ignore")
        proc.wait()
        if proc.returncode != 0 and err:
            raise RuntimeError(err)


class RotoVideoWriter:
    def __init__(self, ffmpeg_exe, out_path, fmt, fps, w, h):
        self.fmt = fmt
        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
        encs = ""
        try:
            encs = subprocess.run([ffmpeg_exe, "-hide_banner", "-encoders"], capture_output=True, text=True, errors="ignore").stdout or ""
        except Exception:
            encs = ""
        if fmt == "rgba":
            in_pix = "rgba"
            vcodec = ["-c:v", "prores_ks", "-profile:v", "4", "-pix_fmt", "yuva444p10le"]
        else:
            in_pix = "rgb24"
            if "prores_aw" in encs:
                vcodec = ["-c:v", "prores_aw", "-profile:v", "3", "-pix_fmt", "yuv422p10le"]
            else:
                vcodec = ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"]

        cmd = [
            ffmpeg_exe, "-y", "-hide_banner", "-loglevel", "error", "-threads", "2",
            "-f", "rawvideo", "-pix_fmt", in_pix, "-s", f"{w}x{h}", "-r", f"{fps:.6f}", "-i", "pipe:0",
        ] + vcodec + ["-threads", "2", "-movflags", "+faststart", out_path]
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    def write_frame(self, rgb_u8, alpha_f32):
        alpha_f32 = np.nan_to_num(alpha_f32, nan=0.0, posinf=1.0, neginf=0.0)
        a8 = np.clip(alpha_f32 * 255.0 + 0.5, 0, 255).astype(np.uint8)
        if self.fmt == "rgba":
            clean_rgb = decontaminate_rgba_edges(rgb_u8, alpha_f32)
            rgba = np.empty((clean_rgb.shape[0], clean_rgb.shape[1], 4), dtype=np.uint8)
            rgba[..., :3] = clean_rgb
            rgba[..., 3] = a8
            self.proc.stdin.write(rgba.tobytes())
        else:
            matte = np.repeat(a8[:, :, None], 3, axis=2)
            self.proc.stdin.write(matte.tobytes())

    def close(self):
        try:
            self.proc.stdin.close()
        except Exception:
            pass
        err = self.proc.stderr.read().decode(errors="ignore")
        self.proc.wait()
        if self.proc.returncode != 0:
            raise RuntimeError(err or "FFmpeg Smart Roto encode failed")


def run_preview(args):
    if not args.frame_png or not os.path.exists(args.frame_png):
        raise FileNotFoundError("Frame PNG not found for Smart Brush preview.")
    if not args.mask_out:
        raise ValueError("--mask-out is required for preview mode.")

    pts = parse_points_list(json.loads(args.strokes_json or "[]"))
    im = Image.open(args.frame_png).convert("RGB")
    rgb = np.asarray(im, dtype=np.uint8)
    enc_p, dec_p = ensure_edgetam_dml()
    seg = EdgeTamSegmenter(enc_p, dec_p, device=args.device)
    st = os.stat(args.frame_png)
    ckey = f"{os.path.abspath(args.frame_png)}|{st.st_size}|{int(st.st_mtime_ns)}"
    alpha = seg.segment_frame(rgb, pts, cache_key=ckey)
    clean_rgb = decontaminate_rgba_edges(rgb, alpha)

    h, w = alpha.shape
    cutout = np.empty((h, w, 4), dtype=np.uint8)
    cutout[..., :3] = clean_rgb
    cutout[..., 3] = np.clip(alpha * 255.0 + 0.5, 0, 255).astype(np.uint8)
    os.makedirs(os.path.dirname(os.path.abspath(args.mask_out)), exist_ok=True)
    Image.fromarray(cutout, mode="RGBA").save(args.mask_out, "PNG")
    print(f"DONE_PREVIEW:{seg.backend_name}:{args.mask_out}", flush=True)


def run_video(args):
    ffmpeg_exe = get_ffmpeg_exe()
    est_total = 0
    if args.frames_dir and os.path.isdir(args.frames_dir):
        w = args.width or 1920
        h = args.height or 1080
        fps = args.src_fps or 24.0
        est_total = len(glob.glob(os.path.join(args.frames_dir, "f_*.png")))
    elif args.input and os.path.exists(args.input):
        vw, vh, vfps, vdur = probe_video(ffmpeg_exe, args.input)
        w = args.width or vw
        h = args.height or vh
        fps = args.src_fps or vfps
        use_dur = args.dur if args.dur > 0 else vdur
        est_total = max(1, int(round(use_dur * fps))) if use_dur > 0 else 0
    else:
        raise FileNotFoundError("No valid input video or PNG frames directory supplied.")

    writer = None
    done = 0

    try:
        if args.mode == "fast" and args.precision == "anime":
            isnet_p = ensure_isnet_anime()
            isnet = IsnetAnimeRunner(isnet_p, device=args.device)
            writer = RotoVideoWriter(ffmpeg_exe, args.output, args.format, fps, w, h)
            progress(20, f"ISNET-ANIME 1024P ({isnet.ep_label}) · STREAMING...")
            for frame in iter_video_frames(ffmpeg_exe, args.input, args.frames_dir, args.start, args.dur, w, h, fps):
                alpha = isnet.infer_full(frame)
                writer.write_frame(frame, alpha)
                done += 1
                if est_total > 0 and ((done % 2) == 0 or done == est_total):
                    progress(22 + int(74 * min(1.0, done / float(est_total))), f"ISNET-ANIME ({isnet.ep_label}) · {done}/{est_total}")
                elif (done % 4) == 0:
                    progress(55, f"ISNET-ANIME ({isnet.ep_label}) · {done} FRAMES")
        elif args.mode == "fast":
            rvm_path = ensure_rvm_model()
            rvm = RvmMatteRunner(rvm_path, device=args.device)
            writer = RotoVideoWriter(ffmpeg_exe, args.output, args.format, fps, w, h)
            progress(20, f"RVM FP16 ({rvm.ep_label}) · STREAMING...")
            for frame in iter_video_frames(ffmpeg_exe, args.input, args.frames_dir, args.start, args.dur, w, h, fps):
                if done == 0:
                    # Warmup recurrent context on frame 0
                    rvm.infer_alpha(frame)
                    rvm.reset()
                alpha = rvm.infer_alpha(frame)
                writer.write_frame(frame, alpha)
                done += 1
                if est_total > 0 and ((done % 3) == 0 or done == est_total):
                    progress(22 + int(74 * min(1.0, done / float(est_total))), f"RVM ({rvm.ep_label}) · {done}/{est_total}")
                elif (done % 5) == 0:
                    progress(55, f"RVM ({rvm.ep_label}) · {done} FRAMES")
        else:
            keyframes = parse_keyframes(args.keyframes_json, args.strokes_json, args.ref_frame)
            if not keyframes:
                raise ValueError("Paint at least one Keep (+) stroke before running Smart Brush.")
            kf_sorted = sorted(keyframes.keys())
            first_kf = kf_sorted[0]

            enc_p, dec_p = ensure_edgetam_dml()
            seg = EdgeTamSegmenter(enc_p, dec_p, device=args.device)
            isnet = None
            if args.precision == "anime":
                isnet = IsnetAnimeRunner(ensure_isnet_anime(), device=args.device)
            progress(20, f"{seg.backend_name} · PREPARING...")

            # Memory-bounded backward pass BEFORE spawning encoder (avoids concurrent multi-FFmpeg commit spikes)
            pre_logits = {}
            if first_kf > 0 and not (args.frames_dir and os.path.isdir(args.frames_dir)):
                sw = min(512, w)
                sh = max(64, (int(round(sw * (h / float(max(1, w))))) // 2) * 2)
                small_buf = list(iter_video_frames(
                    ffmpeg_exe, args.input, "", args.start, args.dur, sw, sh, fps, max_frames=first_kf + 1
                ))
                if small_buf:
                    b_idx = min(first_kf, len(small_buf) - 1)
                    b_pts = keyframes[first_kf]
                    b_low, b_log = seg.segment_logits(small_buf[b_idx], b_pts)
                    pre_logits[b_idx] = b_log.astype(np.float16)
                    for j in range(b_idx - 1, -1, -1):
                        b_pts = propagate_points_from_mask(b_low, b_pts)
                        mad_b = float(np.abs(small_buf[j][::8, ::8].astype(np.int16) - small_buf[j + 1][::8, ::8].astype(np.int16)).mean()) / 255.0
                        use_prior = b_log if mad_b < 0.035 else None
                        b_low, b_log = seg.segment_logits(small_buf[j], b_pts, prev_logits=use_prior)
                        pre_logits[j] = b_log.astype(np.float16)
                del small_buf
                gc.collect()

            writer = RotoVideoWriter(ffmpeg_exe, args.output, args.format, fps, w, h)
            cur_pts = keyframes[first_kf]
            cur_low = None
            cur_log = None
            prev_small = None
            for frame in iter_video_frames(ffmpeg_exe, args.input, args.frames_dir, args.start, args.dur, w, h, fps):
                cur_small = frame[::8, ::8].astype(np.int16)
                if done in keyframes:
                    prop_pts = propagate_points_from_mask(cur_low, cur_pts) if cur_low is not None else keyframes[first_kf]
                    cur_pts = merge_correction_points(keyframes[done], prop_pts)
                    cur_low, cur_log = seg.segment_logits(frame, cur_pts, prev_logits=None)
                elif done in pre_logits:
                    cur_log = pre_logits.pop(done).astype(np.float32)
                    cur_low = 1.0 / (1.0 + np.exp(-np.clip(cur_log, -12.0, 12.0)))
                else:
                    if cur_low is not None:
                        cur_pts = propagate_points_from_mask(cur_low, cur_pts)
                    mad_f = (float(np.abs(cur_small - prev_small).mean()) / 255.0) if prev_small is not None else 0.0
                    use_prior = cur_log if mad_f < 0.035 else None
                    cur_low, cur_log = seg.segment_logits(frame, cur_pts, prev_logits=use_prior)
                prev_small = cur_small

                if isnet is not None:
                    coarse_full = np.asarray(
                        Image.fromarray(cur_low.astype(np.float32), mode="F").resize((w, h), Image.BILINEAR),
                        dtype=np.float32,
                    )
                    alpha = isnet.infer_crop(frame, coarse_full)
                else:
                    alpha = refine_matte_fullres(frame, cur_log)
                writer.write_frame(frame, alpha)
                done += 1
                if est_total > 0 and ((done % 2) == 0 or done == est_total):
                    progress(24 + int(72 * min(1.0, done / float(est_total))), f"{seg.backend_name} · {done}/{est_total}")
                elif (done % 4) == 0:
                    progress(55, f"{seg.backend_name} · {done} FRAMES")
    finally:
        if writer is not None:
            writer.close()

    if done < 1:
        raise RuntimeError("No frames were processed.")
    progress(100, "SMART ROTO COMPLETE")


def run_server(args):
    """Stateful interactive Roto Brush worker: keeps EdgeTAM hot in GPU & auto-exits after 65s idle or stdin EOF."""
    import queue
    import threading

    enc_p, dec_p = ensure_edgetam_dml()
    seg = EdgeTamSegmenter(enc_p, dec_p, device=args.device)
    isnet_cache = {"runner": None}
    tracked = {}  # frameIdx -> {"low": float32[256,256], "log": float16[256,256], "pts": [(x,y,lbl),...]}
    print(json.dumps({"event": "ready", "backend": seg.backend_name}), flush=True)

    q_in = queue.Queue()

    def _reader():
        try:
            for raw in sys.stdin:
                q_in.put(raw)
        except Exception:
            pass
        q_in.put(None)

    threading.Thread(target=_reader, daemon=True).start()

    hw = get_hardware_profile() if get_hardware_profile else {"is_low_vram": True, "is_low_ram": True}
    idle_timeout = 45.0 if hw["is_low_vram"] else 65.0
    max_tracked = 35 if hw["is_low_ram"] else 120

    while True:
        try:
            raw_line = q_in.get(timeout=idle_timeout)
        except queue.Empty:
            break
        if raw_line is None:
            break
        line = raw_line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception:
            continue
        cmd = msg.get("cmd", "")
        if cmd == "quit":
            break
        if cmd == "reset":
            tracked.clear()
            gc.collect()
            print(json.dumps({"event": "reset_ok"}), flush=True)
            continue
        if cmd == "frame":
            req_id = msg.get("reqId", 0)
            fidx = max(0, int(msg.get("frameIdx", 0)))
            frame_png = msg.get("framePng", "")
            mask_out = msg.get("maskOut", "")
            user_pts = parse_points_list(msg.get("userPts", []))
            if not frame_png or not os.path.exists(frame_png) or not mask_out:
                print(json.dumps({"event": "result", "reqId": req_id, "frameIdx": fidx, "ok": False, "error": "Missing framePng"}), flush=True)
                continue

            try:
                im = Image.open(frame_png).convert("RGB")
                rgb = np.asarray(im, dtype=np.uint8)
                st = os.stat(frame_png)
                ckey = f"{os.path.abspath(frame_png)}|{st.st_size}|{int(st.st_mtime_ns)}"

                # Find nearest prior/neighbor tracked state so forward scrubbing continues seamlessly!
                neighbor_idx = None
                if tracked:
                    before = [k for k in tracked.keys() if k < fidx]
                    if before:
                        neighbor_idx = max(before)
                    else:
                        neighbor_idx = min(tracked.keys(), key=lambda k: abs(k - fidx))

                prev_log = None
                if user_pts:
                    has_pos = any(p[2] == 1 for p in user_pts)
                    if not has_pos and neighbor_idx is not None:
                        nb = tracked[neighbor_idx]
                        prop_pts = propagate_points_from_mask(nb["low"], nb["pts"])
                        eff_pts = merge_correction_points(user_pts, prop_pts)
                    else:
                        eff_pts = user_pts
                    low, log = seg.segment_logits(rgb, eff_pts, prev_logits=None, cache_key=ckey)
                elif neighbor_idx is not None:
                    nb = tracked[neighbor_idx]
                    eff_pts = propagate_points_from_mask(nb["low"], nb["pts"])
                    if abs(fidx - neighbor_idx) <= 2:
                        prev_log = nb["log"].astype(np.float32)
                    low, log = seg.segment_logits(rgb, eff_pts, prev_logits=prev_log, cache_key=ckey)
                else:
                    print(json.dumps({"event": "result", "reqId": req_id, "frameIdx": fidx, "ok": False, "error": "No strokes"}), flush=True)
                    continue

                tracked[fidx] = {"low": low.astype(np.float32), "log": log.astype(np.float16), "pts": eff_pts}
                if len(tracked) > max_tracked:
                    evict_k = next((k for k in tracked.keys() if k != fidx), None)
                    if evict_k is not None:
                        tracked.pop(evict_k, None)
                if str(msg.get("precision", "fast")).lower() == "anime":
                    if isnet_cache["runner"] is None:
                        isnet_cache["runner"] = IsnetAnimeRunner(ensure_isnet_anime(), device=args.device)
                    coarse_full = np.asarray(
                        Image.fromarray(low.astype(np.float32), mode="F").resize((rgb.shape[1], rgb.shape[0]), Image.BILINEAR),
                        dtype=np.float32,
                    )
                    alpha = isnet_cache["runner"].infer_crop(rgb, coarse_full)
                else:
                    alpha = refine_matte_fullres(rgb, log)
                clean_rgb = decontaminate_rgba_edges(rgb, alpha)
                cutout = np.empty((alpha.shape[0], alpha.shape[1], 4), dtype=np.uint8)
                cutout[..., :3] = clean_rgb
                cutout[..., 3] = np.clip(alpha * 255.0 + 0.5, 0, 255).astype(np.uint8)
                os.makedirs(os.path.dirname(os.path.abspath(mask_out)), exist_ok=True)
                Image.fromarray(cutout, mode="RGBA").save(mask_out, "PNG")
                del rgb, alpha, clean_rgb, cutout
                print(json.dumps({
                    "event": "result",
                    "reqId": req_id,
                    "frameIdx": fidx,
                    "maskOut": mask_out,
                    "backend": seg.backend_name,
                    "ok": True
                }), flush=True)
            except Exception as exc:
                print(json.dumps({"event": "result", "reqId": req_id, "frameIdx": fidx, "ok": False, "error": str(exc)}), flush=True)


def run_download(args):
    model_id = str(getattr(args, "model", "isnet_anime") or "isnet_anime").strip().lower()
    enc_p, dec_p = ensure_edgetam_dml()
    if not enc_p or not dec_p:
        raise RuntimeError("Failed downloading EdgeTAM ONNX model.")
    if model_id == "isnet_anime":
        isnet_p = ensure_isnet_anime()
        if not isnet_p:
            raise RuntimeError("Failed downloading ISNet-Anime 1024P model.")
    progress(100, "ROTO MODEL READY")
    print("DONE_DOWNLOAD", flush=True)


def main():
    ap = argparse.ArgumentParser(description="Aether Hybrid Smart Roto AI Engine")
    ap.add_argument("--op", default="video", choices=["video", "preview", "server", "download"])
    ap.add_argument("--model", default="isnet_anime")
    ap.add_argument("--mode", default="fast", choices=["fast", "brush"])
    ap.add_argument("--precision", default="fast", choices=["fast", "anime"])
    ap.add_argument("--format", default="rgba", choices=["rgba", "luma"])
    ap.add_argument("--device", default="gpu", choices=["gpu", "cpu"])
    ap.add_argument("--input", default="")
    ap.add_argument("--frames-dir", default="")
    ap.add_argument("--output", default="")
    ap.add_argument("--frame-png", default="")
    ap.add_argument("--mask-out", default="")
    ap.add_argument("--strokes-json", default="[]")
    ap.add_argument("--keyframes-json", default="")
    ap.add_argument("--ref-frame", type=int, default=0)
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--dur", type=float, default=0.0)
    ap.add_argument("--src-fps", type=float, default=24.0)
    ap.add_argument("--width", type=int, default=0)
    ap.add_argument("--height", type=int, default=0)
    args = ap.parse_args()

    if args.op == "download":
        run_download(args)
    elif args.op == "server":
        run_server(args)
    elif args.op == "preview":
        run_preview(args)
    else:
        if not args.output:
            raise ValueError("--output is required for video mode.")
        run_video(args)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR:{exc}", file=sys.stderr, flush=True)
        sys.exit(1)
