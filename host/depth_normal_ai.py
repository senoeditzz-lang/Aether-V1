"""
Aether On-Demand AI Depth Map & Normal Map Engine
- Checks <Core>/models/<task>/<model_id>/.ready.json before running
- Downloads ONLY the selected model (and lazy runtime packages if missing) on demand
- Supports AE video layers, precomps (PNG frame chunks), 16-bit/8-bit depth, and tangent normal strength
Streams 'PROGRESS:<pct>:<status>' lines for real-time CEP UI progress.
"""
import argparse
import glob
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile

import imageio_ffmpeg
import numpy as np
from PIL import Image

from aether_paths import find_core_file, get_writable_core_dir
from model_manager import get_hardware_profile

# Keep all HuggingFace, Xet, Torch, Timm, Pip, and Temp caches strictly inside active Core (never C:\Users\...\.cache)
_cache_root = get_writable_core_dir("cache")
_tmp_root = os.path.join(_cache_root, "tmp")
os.makedirs(_tmp_root, exist_ok=True)
os.environ["XDG_CACHE_HOME"] = _cache_root
os.environ["HF_HOME"] = os.path.join(_cache_root, "huggingface")
os.environ["HUGGINGFACE_HUB_CACHE"] = os.path.join(_cache_root, "huggingface", "hub")
os.environ["HF_XET_CACHE"] = os.path.join(_cache_root, "huggingface", "xet")
os.environ["TORCH_HOME"] = os.path.join(_cache_root, "torch")
os.environ["TIMM_CACHE_DIR"] = os.path.join(_cache_root, "timm")
os.environ["PIP_CACHE_DIR"] = os.path.join(_cache_root, "pip")
os.environ["TMP"] = _tmp_root
os.environ["TEMP"] = _tmp_root


def progress(pct, msg):
    print(f"PROGRESS:{int(max(0, min(100, pct)))}:{msg}", flush=True)


DEPTH_MODELS = {
    "vda_small": {
        "name": "Video Depth Anything Small",
        "backend": "vda",
        "repo": "depth-anything/Video-Depth-Anything-Small",
        "code_zip": "https://github.com/DepthAnything/Video-Depth-Anything/archive/refs/heads/main.zip",
        "code_name": "Video-Depth-Anything",
        "encoder": "vits",
        "ckpt": "video_depth_anything_vits.pth",
    },
    "da_v2_small": {
        "name": "Depth Anything V2 Small",
        "backend": "onnx_da2",
        "repo": "onnx-community/depth-anything-v2-small",
        "onnx_url": "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model.onnx",
        "onnx_fp16_url": "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_fp16.onnx",
    },
    "da_v2_base": {
        "name": "Depth Anything V2 Base",
        "backend": "onnx_da2",
        "repo": "onnx-community/depth-anything-v2-base",
        "onnx_url": "https://huggingface.co/onnx-community/depth-anything-v2-base/resolve/main/onnx/model.onnx",
        "onnx_fp16_url": "https://huggingface.co/onnx-community/depth-anything-v2-base/resolve/main/onnx/model_fp16.onnx",
    },
    "da_v2_large": {
        "name": "Depth Anything V2 Large",
        "backend": "onnx_da2",
        "repo": "onnx-community/depth-anything-v2-large",
        "onnx_url": "https://huggingface.co/onnx-community/depth-anything-v2-large/resolve/main/onnx/model.onnx",
        "onnx_fp16_url": "https://huggingface.co/onnx-community/depth-anything-v2-large/resolve/main/onnx/model_fp16.onnx",
    },
    "metric3d_small": {
        "name": "Metric3D ViT-Small",
        "backend": "onnx_metric3d",
        "repo": "onnx-community/metric3d-vit-small",
    },
    "metric3d_large": {
        "name": "Metric3D ViT-Large",
        "backend": "onnx_metric3d",
        "repo": "onnx-community/metric3d-vit-large",
    },
    "vda_small_onnx": {
        "name": "Video Depth Anything Small (ONNX)",
        "backend": "onnx_vda",
    },
    "da3_small_onnx": {
        "name": "Depth Anything 3 Small (ONNX)",
        "backend": "onnx_da3",
    },
    "da3_base_onnx": {
        "name": "Depth Anything 3 Base (ONNX)",
        "backend": "onnx_da3",
    },
    "da3mono_large_onnx": {
        "name": "Depth Anything 3 Mono-Large (ONNX)",
        "backend": "onnx_da3",
    },
    "moge2_base_onnx": {
        "name": "MoGe-2 Base (ONNX)",
        "backend": "onnx_moge2",
    },
    "ovda_small": {
        "name": "Online Video Depth Anything (oVDA)",
        "backend": "vda",
        "repo": "depth-anything/Video-Depth-Anything-Small",
        "code_zip": "https://github.com/FriedFeid/OnlineVideoDepthAnything/archive/refs/heads/main.zip",
        "code_name": "OnlineVideoDepthAnything",
        "encoder": "vits",
        "ckpt": "video_depth_anything_vits.pth",
    },
    "da3_small": {
        "name": "Depth Anything 3 Small",
        "backend": "da3",
        "repo": "depth-anything/DA3-SMALL",
        "code_zip": "https://github.com/ByteDance-Seed/Depth-Anything-3/archive/refs/heads/main.zip",
        "code_name": "Depth-Anything-3",
    },
    "vda_base": {
        "name": "Video Depth Anything Base",
        "backend": "vda",
        "repo": "depth-anything/Video-Depth-Anything-Base",
        "code_zip": "https://github.com/DepthAnything/Video-Depth-Anything/archive/refs/heads/main.zip",
        "code_name": "Video-Depth-Anything",
        "encoder": "vitb",
        "ckpt": "video_depth_anything_vitb.pth",
    },
    "da3_base": {
        "name": "Depth Anything 3 Base",
        "backend": "da3",
        "repo": "depth-anything/DA3-BASE",
        "code_zip": "https://github.com/ByteDance-Seed/Depth-Anything-3/archive/refs/heads/main.zip",
        "code_name": "Depth-Anything-3",
    },
    "moge2_base": {
        "name": "MoGe-2 Base",
        "backend": "moge",
        "repo": "Ruicheng/moge-2-vitb-normal",
        "code_zip": "https://github.com/microsoft/MoGe/archive/refs/heads/main.zip",
        "code_name": "MoGe",
        "version": "v2",
    },
    "vda_large": {
        "name": "Video Depth Anything Large",
        "backend": "vda",
        "repo": "depth-anything/Video-Depth-Anything-Large",
        "code_zip": "https://github.com/DepthAnything/Video-Depth-Anything/archive/refs/heads/main.zip",
        "code_name": "Video-Depth-Anything",
        "encoder": "vitl",
        "ckpt": "video_depth_anything_vitl.pth",
    },
    "depth_pro": {
        "name": "Apple Depth Pro",
        "backend": "depth_pro",
        "repo": "apple/DepthPro",
        "code_zip": "https://github.com/apple/ml-depth-pro/archive/refs/heads/main.zip",
        "code_name": "ml-depth-pro",
    },
    "moge3_large": {
        "name": "MoGe-3 Large",
        "backend": "moge",
        "repo": "Ruicheng/moge-3-vitl",
        "code_zip": "https://github.com/microsoft/MoGe/archive/refs/heads/main.zip",
        "code_name": "MoGe",
        "version": "v3",
    },
    "depthcrafter": {
        "name": "DepthCrafter",
        "backend": "depthcrafter",
        "repo": "tencent/DepthCrafter",
        "code_zip": "https://github.com/Tencent/DepthCrafter/archive/refs/heads/main.zip",
        "code_name": "DepthCrafter",
    },
}

NORMAL_MODELS = {
    "da_v2_small_nrm": {
        "name": "Depth-to-Normal (DA-V2 Small)",
        "backend": "onnx_da2_normal",
    },
    "da_v2_base_nrm": {
        "name": "Depth-to-Normal (DA-V2 Base)",
        "backend": "onnx_da2_normal",
    },
    "da_v2_large_nrm": {
        "name": "Depth-to-Normal (DA-V2 Large)",
        "backend": "onnx_da2_normal",
    },
    "metric3d_small_nrm": {
        "name": "Metric3D ViT-Small (Normals)",
        "backend": "onnx_metric3d",
    },
    "metric3d_large_nrm": {
        "name": "Metric3D ViT-Large (Normals)",
        "backend": "onnx_metric3d",
    },
    "moge2_base_onnx_nrm": {
        "name": "MoGe-2 Base (ONNX Normals)",
        "backend": "onnx_moge2",
    },
    "marigold_normals_lcm": {
        "name": "Marigold Normals LCM",
        "backend": "marigold_normals",
        "repo": "prs-eth/marigold-normals-lcm-v0-1",
    },
    "dsine": {
        "name": "DSINE",
        "backend": "dsine",
        "repo": "camenduru/DSINE",
        "code_zip": "https://github.com/baegwangbin/DSINE/archive/refs/heads/main.zip",
        "code_name": "DSINE",
        "ckpt": "dsine.pt",
    },
    "stablenormal_turbo": {
        "name": "StableNormal Turbo",
        "backend": "stablenormal",
        "repo": "Stable-X/yoso-normal-v0-3",
        "code_zip": "https://github.com/Stable-X/StableNormal/archive/refs/heads/main.zip",
        "code_name": "StableNormal",
        "yoso": True,
    },
    "normalcrafter_512": {
        "name": "NormalCrafter (512p)",
        "backend": "normalcrafter",
        "repo": "Yanrui95/NormalCrafter",
        "code_zip": "https://github.com/Binyr/NormalCrafter/archive/refs/heads/main.zip",
        "code_name": "NormalCrafter",
        "max_res": 512,
        "offload": False,
    },
    "normalcrafter_768": {
        "name": "NormalCrafter (768p Offload)",
        "backend": "normalcrafter",
        "repo": "Yanrui95/NormalCrafter",
        "code_zip": "https://github.com/Binyr/NormalCrafter/archive/refs/heads/main.zip",
        "code_name": "NormalCrafter",
        "max_res": 768,
        "offload": True,
    },
    "moge2_base": {
        "name": "MoGe-2 Base",
        "backend": "moge",
        "repo": "Ruicheng/moge-2-vitb-normal",
        "code_zip": "https://github.com/microsoft/MoGe/archive/refs/heads/main.zip",
        "code_name": "MoGe",
        "version": "v2",
    },
    "lotus": {
        "name": "Lotus (Discriminative)",
        "backend": "lotus",
        "repo": "jingheya/lotus-normal-d-v1-1",
        "code_zip": "https://github.com/EnVision-Research/Lotus/archive/refs/heads/main.zip",
        "code_name": "Lotus",
    },
    "normalcrafter_1024": {
        "name": "NormalCrafter (1024p)",
        "backend": "normalcrafter",
        "repo": "Yanrui95/NormalCrafter",
        "code_zip": "https://github.com/Binyr/NormalCrafter/archive/refs/heads/main.zip",
        "code_name": "NormalCrafter",
        "max_res": 1024,
        "offload": True,
    },
    "moge3_large": {
        "name": "MoGe-3 Large",
        "backend": "moge",
        "repo": "Ruicheng/moge-3-vitl",
        "code_zip": "https://github.com/microsoft/MoGe/archive/refs/heads/main.zip",
        "code_name": "MoGe",
        "version": "v3",
    },
    "stablenormal_full": {
        "name": "StableNormal (Full)",
        "backend": "stablenormal",
        "repo": "Stable-X/yoso-normal-v1-8-1",
        "code_zip": "https://github.com/Stable-X/StableNormal/archive/refs/heads/main.zip",
        "code_name": "StableNormal",
        "yoso": True,
    },
}


def get_ffmpeg_exe():
    ff = find_core_file("bin", "ffmpeg.exe", min_size=1000000)
    return ff if ff else imageio_ffmpeg.get_ffmpeg_exe()


def has_nvidia_gpu():
    try:
        r = subprocess.run(["nvidia-smi"], capture_output=True, text=True, timeout=5)
        return r.returncode == 0
    except Exception:
        return False


def download_file_stream(url, dest_path, label, base_pct=5, span_pct=20):
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    part = dest_path + ".part"
    req = urllib.request.Request(url, headers={"User-Agent": "Aether-Core/2.0"})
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


def ensure_code_repo(spec):
    code_name = spec.get("code_name")
    code_zip = spec.get("code_zip")
    if not code_name or not code_zip:
        return ""
    repo_dir = get_writable_core_dir("repos", code_name)
    marker = os.path.join(repo_dir, ".repo_ready")
    if os.path.exists(marker):
        return repo_dir

    progress(8, f"FETCHING {code_name.upper()} ENGINE...")
    tmp_zip = os.path.join(repo_dir, "_src.zip")
    download_file_stream(code_zip, tmp_zip, code_name, base_pct=8, span_pct=6)

    extract_tmp = os.path.join(repo_dir, "_extract")
    if os.path.exists(extract_tmp):
        shutil.rmtree(extract_tmp, ignore_errors=True)
    with zipfile.ZipFile(tmp_zip, "r") as zf:
        zf.extractall(extract_tmp)
    os.remove(tmp_zip)

    entries = [os.path.join(extract_tmp, e) for e in os.listdir(extract_tmp)]
    src_root = entries[0] if len(entries) == 1 and os.path.isdir(entries[0]) else extract_tmp
    for item in os.listdir(src_root):
        s = os.path.join(src_root, item)
        d = os.path.join(repo_dir, item)
        if os.path.exists(d):
            if os.path.isdir(d):
                shutil.rmtree(d, ignore_errors=True)
            else:
                os.remove(d)
        shutil.move(s, d)
    shutil.rmtree(extract_tmp, ignore_errors=True)
    with open(marker, "w", encoding="utf-8") as fh:
        fh.write("ok\n")
    return repo_dir


def pip_install(args_list, label="INSTALLING AI PACKAGES..."):
    progress(10, label)
    cmd = [sys.executable, "-m", "pip", "install", "--no-cache-dir", "--no-warn-script-location"] + list(args_list)
    proc = subprocess.run(cmd, capture_output=True, text=True, errors="ignore")
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip().splitlines()[-3:]
        raise RuntimeError("pip install failed: " + " | ".join(tail))


def ensure_torch_runtime(needs_diffusers=False):
    need_torch = False
    try:
        import torch
        if has_nvidia_gpu() and not torch.cuda.is_available():
            need_torch = True
    except ImportError:
        need_torch = True

    if need_torch:
        if has_nvidia_gpu():
            pip_install(
                ["--upgrade", "--index-url", "https://download.pytorch.org/whl/cu128", "torch", "torchvision"],
                "INSTALLING PYTORCH GPU (CUDA 12.8)...",
            )
        else:
            pip_install(["--upgrade", "torch", "torchvision"], "INSTALLING PYTORCH RUNTIME...")

    pkgs = []
    for mod, pkg in [
        ("huggingface_hub", "huggingface_hub"),
        ("safetensors", "safetensors"),
        ("einops", "einops"),
        ("timm", "timm"),
        ("scipy", "scipy"),
        ("cv2", "opencv-python-headless"),
        ("transformers", "transformers"),
        ("accelerate", "accelerate"),
        ("omegaconf", "omegaconf"),
        ("easydict", "easydict"),
        ("tqdm", "tqdm"),
    ]:
        try:
            __import__(mod)
        except ImportError:
            pkgs.append(pkg)
    if needs_diffusers:
        try:
            __import__("diffusers")
        except ImportError:
            pkgs.append("diffusers")
    if pkgs:
        pip_install(pkgs, "INSTALLING MODEL DEPENDENCIES...")


def ensure_backend_packages(backend, spec):
    """Install any backend-specific helper packages once alongside model download."""
    extra_specs = {
        "vda": [("easydict", "easydict"), ("tqdm", "tqdm")],
        "da3": [("addict", "addict"), ("trimesh", "trimesh"), ("plyfile", "plyfile")],
        "depth_pro": [("pillow_heif", "pillow-heif"), ("matplotlib", "matplotlib")],
        "depthcrafter": [("diffusers", "diffusers"), ("peft", "peft")],
        "dsine": [("matplotlib", "matplotlib"), ("geffnet", "geffnet")],
        "stablenormal": [("diffusers", "diffusers"), ("peft", "peft")],
        "normalcrafter": [("diffusers", "diffusers"), ("peft", "peft")],
        "lotus": [("diffusers", "diffusers"), ("peft", "peft")],
        "moge": [("trimesh", "trimesh"), ("matplotlib", "matplotlib"), ("click", "click")],
    }
    to_install = []
    for mod, pkg in extra_specs.get(backend, []):
        try:
            __import__(mod)
        except ImportError:
            to_install.append(pkg)

    if backend == "moge":
        try:
            try:
                __import__("utils3d_moge")
            except ImportError:
                __import__("utils3d")
        except ImportError:
            to_install.append("https://github.com/EasternJournalist/utils3d-moge/archive/62f09d58509485564e24d5d9f6aac9ee9ebc0c37.zip")
        if spec.get("version") == "v3":
            try:
                __import__("flex_gemm")
            except ImportError:
                to_install.append("https://github.com/JeffreyXiang/FlexGEMM/archive/b2fadb29d41846c7981ade6801ffc689fae119cf.zip")

    if to_install:
        pip_install(to_install, f"INSTALLING {spec['name'].upper()} HELPER PACKAGES...")


def ensure_model_downloaded(task, model_id, spec):
    model_dir = get_writable_core_dir("models", task, model_id)
    ready_file = os.path.join(model_dir, ".ready.json")
    backend = spec["backend"]

    if backend in ("onnx_da2", "onnx_da2_normal", "onnx_metric3d", "onnx_vda", "onnx_moge2", "onnx_da3"):
        from model_manager import ensure_model as mm_ensure_model
        mm_ensure_model(task, model_id, progress_cb=progress)
        return model_dir, ""

    needs_diffusers = backend in ("depthcrafter", "stablenormal", "normalcrafter", "lotus")
    ready_meta = {}
    if os.path.exists(ready_file):
        try:
            with open(ready_file, "r", encoding="utf-8") as fh:
                ready_meta = json.load(fh) or {}
        except Exception:
            ready_meta = {}

    if not ready_meta.get("deps_ok"):
        ensure_torch_runtime(needs_diffusers=needs_diffusers)
        ensure_backend_packages(backend, spec)

    code_dir = ensure_code_repo(spec)
    has_weights = False
    if os.path.isdir(model_dir):
        for _r, _d, _fs in os.walk(model_dir):
            if any(fn.endswith((".safetensors", ".bin", ".pth", ".pt", ".onnx")) for fn in _fs):
                has_weights = True
                break
    code_ok = (not spec.get("code_name")) or (bool(code_dir) and os.path.isdir(code_dir))

    if not os.path.exists(ready_file) or not ready_meta.get("deps_ok") or not has_weights or not code_ok:
        if not os.path.exists(ready_file) or not has_weights:
            progress(18, f"DOWNLOADING {spec['name'].upper()} WEIGHTS...")
            from huggingface_hub import snapshot_download

            class _HfTqdm:
                def __init__(self, *a, **kw):
                    self.total = int(kw.get("total") or 0)
                    self.n = int(kw.get("initial") or 0)
                    self._t0 = time.monotonic()
                    self._tlast = self._t0
                    self._blast = self.n
                    self._spd = 0.0
                    self._desc = str(kw.get("desc") or spec["name"]).strip()
                    self._disabled = bool(kw.get("disable", False))
                    self.desc = self._desc
                    self.disable = self._disabled
                    self.pos = int(kw.get("position") or 0)
                    self.unit = str(kw.get("unit") or "B")

                def update(self, n=1):
                    self.n += n
                    if self._disabled or self.total < 1048576:
                        return
                    now = time.monotonic()
                    dt = now - self._tlast
                    if dt >= 0.4 or self.n >= self.total:
                        if dt > 0.05:
                            inst = ((self.n - self._blast) / 1048576.0) / dt
                            self._spd = inst if self._spd <= 0 else (0.65 * self._spd + 0.35 * inst)
                            self._tlast = now
                            self._blast = self.n
                        elif now - self._t0 > 0.05:
                            self._spd = (self.n / 1048576.0) / (now - self._t0)
                        done_mb = self.n / 1048576.0
                        tot_mb = max(0.1, self.total / 1048576.0)
                        pct = 12 + int(10 * min(1.0, self.n / float(self.total)))
                        lbl = spec["name"].upper()
                        progress(pct, f"DOWNLOADING {lbl} ({done_mb:.1f} / {tot_mb:.1f} MB · {self._spd:.1f} MB/s)...")

                def refresh(self, *a, **kw):
                    pass

                def reset(self, total=None):
                    if total is not None:
                        self.total = int(total or 0)
                    self.n = 0
                    self._t0 = time.monotonic()
                    self._tlast = self._t0
                    self._blast = 0
                    self._spd = 0.0

                def clear(self, *a, **kw):
                    pass

                def display(self, *a, **kw):
                    pass

                def set_description(self, desc=None, refresh=True):
                    if desc is not None:
                        self._desc = str(desc).strip()
                        self.desc = self._desc

                def set_description_str(self, desc=None, refresh=True):
                    self.set_description(desc, refresh=refresh)

                def set_postfix(self, *a, **kw):
                    pass

                def set_postfix_str(self, *a, **kw):
                    pass

                def moveto(self, *a, **kw):
                    pass

                def unpause(self, *a, **kw):
                    pass

                def __iter__(self):
                    return iter(())

                def __getattr__(self, _name):
                    return lambda *a, **kw: None

                @classmethod
                def write(cls, s, file=None, end="\n", nolock=False):
                    pass

                def close(self):
                    pass

                def __enter__(self):
                    return self

                def __exit__(self, *a):
                    self.close()

                @classmethod
                def get_lock(cls):
                    return None

                @classmethod
                def set_lock(cls, lock):
                    pass

            snapshot_download(
                repo_id=spec["repo"],
                local_dir=model_dir,
                cache_dir=os.path.join(_cache_root, "huggingface", "hub"),
                local_dir_use_symlinks=False,
                tqdm_class=_HfTqdm,
            )
        with open(ready_file, "w", encoding="utf-8") as fh:
            json.dump({"id": model_id, "task": task, "repo": spec["repo"], "deps_ok": True}, fh)
    else:
        progress(18, f"USING CACHED {spec['name'].upper()}...")

    return model_dir, code_dir


def resolve_vram_budget(cli_limit=None):
    if cli_limit is not None and cli_limit >= 0:
        gb = int(cli_limit)
    else:
        try:
            gb = int(os.environ.get("AETHER_VRAM_LIMIT_GB", "8") or "8")
        except ValueError:
            gb = 8
    if gb == 0:
        return {"limit_gb": 0, "max_res": 1024, "window": 24, "pin_vram": True}
    if gb >= 8:
        return {"limit_gb": gb, "max_res": 768, "window": 16, "pin_vram": True}
    if gb >= 6:
        return {"limit_gb": gb, "max_res": 640, "window": 12, "pin_vram": False}
    return {"limit_gb": gb, "max_res": 512, "window": 8, "pin_vram": False}


def apply_torch_vram_settings(vram_cfg):
    import torch
    if torch.cuda.is_available():
        torch.backends.cudnn.benchmark = True
        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.allow_tf32 = True
        lim = vram_cfg.get("limit_gb", 0)
        if lim > 0:
            try:
                total_gb = torch.cuda.get_device_properties(0).total_memory / float(1024 ** 3)
                frac = max(0.15, min(1.0, float(lim) / max(0.5, total_gb)))
                torch.cuda.set_per_process_memory_fraction(frac, 0)
            except Exception:
                pass


def probe_video(ffmpeg_exe, path):
    p = subprocess.run([ffmpeg_exe, "-hide_banner", "-i", path], capture_output=True, text=True, errors="ignore")
    txt = p.stderr or ""
    m = re.search(r"(\d{2,5})x(\d{2,5})", txt)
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
    return b"".join(chunks)


def iter_stream_chunks(ffmpeg_exe, video_path, frames_dir, start_s, dur_s, target_w, target_h, fps, chunk_size):
    hw = get_hardware_profile()
    ff_thr = str(hw["ff_threads"])
    use_nvdec = (os.environ.get("AETHER_DECODE_METHOD", "cpu") or "cpu").lower() == "nvdec"
    if frames_dir and os.path.isdir(frames_dir):
        cmds = [[
            ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-threads", ff_thr,
            "-framerate", f"{fps:.6f}", "-i", os.path.join(frames_dir, "f_%06d.png"),
            "-vf", f"scale={target_w}:{target_h}:flags=lanczos+accurate_rnd+full_chroma_int:in_color_matrix=bt709:out_color_matrix=bt709:out_range=pc",
            "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
        ]]
    else:
        tail = []
        if start_s and start_s > 0.0005:
            tail += ["-ss", f"{start_s:.6f}"]
        tail += ["-i", video_path]
        if dur_s and dur_s > 0:
            tail += ["-t", f"{dur_s:.6f}"]
        tail += ["-vf", f"scale={target_w}:{target_h}:flags=lanczos+accurate_rnd+full_chroma_int:in_color_matrix=bt709:out_color_matrix=bt709:out_range=pc", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]
        cpu_cmd = [ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-threads", ff_thr] + tail
        if use_nvdec and not str(video_path).lower().endswith(".mov"):
            cmds = [[ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-hwaccel", "cuda"] + tail, cpu_cmd]
        else:
            cmds = [cpu_cmd]

    frame_bytes = target_w * target_h * 3
    for attempt_idx, cmd in enumerate(cmds):
        dec = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        yielded = 0
        try:
            while True:
                buf = []
                for _ in range(chunk_size):
                    raw = _read_exact(dec.stdout, frame_bytes)
                    if len(raw) < frame_bytes:
                        break
                    buf.append(np.frombuffer(raw, dtype=np.uint8).reshape(target_h, target_w, 3))
                if not buf:
                    break
                yielded += len(buf)
                yield np.stack(buf, axis=0)
        finally:
            try:
                dec.stdout.close()
            except Exception:
                pass
            err = dec.stderr.read().decode(errors="ignore")
            rc = dec.wait()
        if yielded > 0:
            if rc != 0 and err:
                raise RuntimeError(err)
            return
        if attempt_idx + 1 < len(cmds):
            continue
        if rc != 0 and err:
            raise RuntimeError(err)


class PassStreamWriter:
    def __init__(self, ffmpeg_exe, task, out_path, fps, w, h, bit_depth="16bit", strength="medium", out_w=None, out_h=None, invert=False, smooth=True, flip_y=False):
        self.task = task
        self.is_16 = (task == "depth" and bit_depth == "16bit")
        self.scale_xy = {"soft": 0.65, "medium": 1.0, "sharp": 1.5}.get(strength, 1.0)
        self.invert = bool(invert)
        self.smooth = bool(smooth)
        self.flip_y = bool(flip_y)
        self.lo = None
        self.hi = None

        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
        in_pix = "rgb48le" if self.is_16 else "rgb24"
        ff_thr = str(get_hardware_profile()["ff_threads"])
        enc_codec = (os.environ.get("AETHER_ENCODE_CODEC", "x264") or "x264").lower()
        use_prores = out_path.lower().endswith(".mov") or enc_codec == "prores"
        if use_prores:
            has_aw = False
            try:
                enc_out = subprocess.run([ffmpeg_exe, "-hide_banner", "-encoders"], capture_output=True, text=True, errors="ignore").stdout or ""
                has_aw = "prores_aw" in enc_out
            except Exception:
                has_aw = False
            vcodec = ["-c:v", "prores_aw" if has_aw else "prores_ks", "-profile:v", "3", "-threads", ff_thr, "-pix_fmt", "yuv422p10le"]
        elif enc_codec == "x265":
            vcodec = ["-c:v", "libx265", "-crf", "10", "-preset", "fast", "-threads", ff_thr, "-pix_fmt", "yuv420p10le" if self.is_16 else "yuv420p"]
        elif enc_codec == "nvenc_hevc":
            vcodec = ["-c:v", "hevc_nvenc", "-preset", "p2", "-rc", "vbr", "-cq", "10", "-b:v", "0", "-pix_fmt", "p010le" if self.is_16 else "yuv420p"]
        elif enc_codec == "nvenc_h264":
            vcodec = ["-c:v", "h264_nvenc", "-preset", "p2", "-tune", "hq", "-rc", "vbr", "-cq", "10", "-b:v", "0", "-pix_fmt", "yuv420p"]
        elif enc_codec == "amf":
            vcodec = ["-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "10", "-qp_p", "10", "-pix_fmt", "yuv420p"]
        elif enc_codec == "qsv":
            vcodec = ["-c:v", "h264_qsv", "-preset", "faster", "-global_quality", "12", "-pix_fmt", "nv12"]
        else:
            vcodec = ["-c:v", "libx264", "-crf", "10", "-preset", "fast", "-threads", ff_thr, "-pix_fmt", "yuv420p"]

        vf_args = []
        if out_w and out_h and (out_w != w or out_h != h):
            vf_args = ["-vf", f"scale={out_w}:{out_h}:flags=lanczos+accurate_rnd+full_chroma_int:out_color_matrix=bt709:out_range=tv"]
        else:
            vf_args = ["-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int"]

        color_tags = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]
        cmd = [
            ffmpeg_exe, "-y", "-hide_banner", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", in_pix, "-s", f"{w}x{h}", "-r", f"{fps:.6f}", "-i", "pipe:0",
        ] + vf_args + vcodec + color_tags + ["-movflags", "+faststart", out_path]
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    def write_frame(self, arr):
        if self.task == "depth":
            clean = np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0)
            sub = clean[::2, ::2] if (clean.shape[0] >= 64 and clean.shape[1] >= 64) else clean
            cur_lo, cur_hi = [float(v) for v in np.quantile(sub, [0.005, 0.995])]
            if not self.smooth or self.lo is None:
                self.lo, self.hi = cur_lo, cur_hi
            else:
                self.lo = 0.88 * self.lo + 0.12 * cur_lo
                self.hi = 0.88 * self.hi + 0.12 * cur_hi
            denom = max(1e-6, self.hi - self.lo)
            norm = np.clip((clean - self.lo) / denom, 0.0, 1.0)
            if self.invert:
                norm = 1.0 - norm
            if self.is_16:
                g16 = (norm * 65535.0 + 0.5).astype(np.uint16)
                self.proc.stdin.write(np.stack([g16, g16, g16], axis=-1).tobytes())
            else:
                g8 = (norm * 255.0 + 0.5).astype(np.uint8)
                self.proc.stdin.write(np.stack([g8, g8, g8], axis=-1).tobytes())
        else:
            nrm = arr.copy()
            if self.flip_y:
                nrm[..., 1] = -nrm[..., 1]
            if abs(self.scale_xy - 1.0) > 1e-3:
                nrm[..., 0] *= self.scale_xy
                nrm[..., 1] *= self.scale_xy
                mag = np.sqrt(np.sum(nrm * nrm, axis=-1, keepdims=True)) + 1e-8
                nrm = nrm / mag
            rgb = np.clip(np.nan_to_num(nrm * 0.5 + 0.5, nan=0.5, posinf=1.0, neginf=0.0) * 255.0 + 0.5, 0, 255).astype(np.uint8)
            self.proc.stdin.write(rgb.tobytes())

    def close(self):
        try:
            self.proc.stdin.close()
        except Exception:
            pass
        err = self.proc.stderr.read().decode(errors="ignore")
        self.proc.wait()
        if self.proc.returncode != 0:
            raise RuntimeError(err or f"FFmpeg {self.task} encode failed")


def resize_map(arr_2d_or_3d, out_w, out_h):
    if arr_2d_or_3d.ndim == 2:
        if arr_2d_or_3d.shape[0] == out_h and arr_2d_or_3d.shape[1] == out_w:
            return arr_2d_or_3d.astype(np.float32, copy=False)
        im = Image.fromarray(arr_2d_or_3d.astype(np.float32), mode="F")
        return np.array(im.resize((out_w, out_h), Image.BICUBIC), dtype=np.float32)
    if arr_2d_or_3d.shape[0] == out_h and arr_2d_or_3d.shape[1] == out_w:
        out = arr_2d_or_3d.astype(np.float32, copy=False)
        mag = np.sqrt(np.sum(out * out, axis=-1, keepdims=True)) + 1e-8
        return out / mag
    chans = []
    for c in range(arr_2d_or_3d.shape[2]):
        im = Image.fromarray(arr_2d_or_3d[:, :, c].astype(np.float32), mode="F")
        chans.append(np.array(im.resize((out_w, out_h), Image.BICUBIC), dtype=np.float32))
    out = np.stack(chans, axis=-1)
    mag = np.sqrt(np.sum(out * out, axis=-1, keepdims=True)) + 1e-8
    return out / mag


def _cuda_amp_ctx():
    import torch
    if torch.cuda.is_available():
        return torch.amp.autocast("cuda", dtype=torch.float16)
    from contextlib import nullcontext
    return nullcontext()


def _make_tile_grid_and_window(h, w, tile_sz, stride_frac=0.68):
    """Overlapping tile grid with raised-cosine feather window (balanced speed + zero box seams)."""
    stride = max(64, int(tile_sz * stride_frac))
    ys = list(range(0, max(1, h - tile_sz + 1), stride))
    xs = list(range(0, max(1, w - tile_sz + 1), stride))
    if ys[-1] + tile_sz < h:
        ys.append(max(0, h - tile_sz))
    if xs[-1] + tile_sz < w:
        xs.append(max(0, w - tile_sz))
    wy = np.hanning(tile_sz + 2)[1:-1].astype(np.float32)
    wx = np.hanning(tile_sz + 2)[1:-1].astype(np.float32)
    win = np.maximum(1e-4, wy[:, None] * wx[None, :])
    return ys, xs, win


def _align_tile_to_global(t_map, g_slice):
    """Clamped least-squares alignment so flat background tiles never amplify noise."""
    tm = float(t_map.mean())
    gm = float(g_slice.mean())
    dt = t_map - tm
    dg = g_slice - gm
    denom = float(np.mean(dt * dt))
    scale = float(np.clip(np.mean(dt * dg) / (denom + 1e-6), 0.65, 1.55)) if denom > 1e-5 else 1.0
    return dt * scale + gm


def _run_tiled_generic(rgb_u8, single_fn, tile_sz=518, out_w=0, out_h=0):
    """Universal 1:1 native-pixel overlapping tiling for any single-frame model."""
    h, w = rgb_u8.shape[:2]
    g_map = resize_map(single_fn(rgb_u8), out_w, out_h)
    if max(w, h) <= tile_sz + 64:
        return g_map

    ys, xs, win = _make_tile_grid_and_window(h, w, tile_sz)
    is_3d = (g_map.ndim == 3)
    acc = np.zeros_like(g_map, dtype=np.float32)
    wsum = np.zeros((h, w), dtype=np.float32)
    for y0 in ys:
        for x0 in xs:
            crop = rgb_u8[y0:y0 + tile_sz, x0:x0 + tile_sz]
            ch, cw = crop.shape[:2]
            t_map = resize_map(single_fn(crop), cw, ch)
            g_slice = g_map[y0:y0 + ch, x0:x0 + cw]
            if is_3d:
                t_aligned = t_map
                w_tile = win[:ch, :cw, None]
            else:
                t_aligned = _align_tile_to_global(t_map, g_slice)
                w_tile = win[:ch, :cw]
            acc[y0:y0 + ch, x0:x0 + cw] += t_aligned * w_tile
            wsum[y0:y0 + ch, x0:x0 + cw] += win[:ch, :cw]

    denom = wsum[..., None] if is_3d else wsum
    blended = acc / np.maximum(1e-6, denom)
    return 0.78 * blended + 0.22 * g_map


def _run_tiled_video_chunk(chunk, chunk_fn, tile_sz=518, out_w=0, out_h=0):
    """1:1 native-pixel overlapping spatial tiling across an entire video chunk [T, H, W, 3]."""
    t_n, h, w = chunk.shape[:3]
    g_outs = chunk_fn(chunk)
    g_maps = [resize_map(g_outs[i], out_w, out_h) for i in range(t_n)]
    if max(w, h) <= tile_sz + 64:
        return g_maps

    ys, xs, win = _make_tile_grid_and_window(h, w, tile_sz)
    is_3d = (g_maps[0].ndim == 3)
    accs = [np.zeros_like(g_maps[i], dtype=np.float32) for i in range(t_n)]
    wsum = np.zeros((h, w), dtype=np.float32)

    for y0 in ys:
        for x0 in xs:
            sub_chunk = chunk[:, y0:y0 + tile_sz, x0:x0 + tile_sz, :]
            ch, cw = sub_chunk.shape[1:3]
            t_outs = chunk_fn(sub_chunk)
            w_tile = win[:ch, :cw]
            wsum[y0:y0 + ch, x0:x0 + cw] += w_tile
            for i in range(t_n):
                t_map = resize_map(t_outs[i], cw, ch)
                g_slice = g_maps[i][y0:y0 + ch, x0:x0 + cw]
                if is_3d:
                    accs[i][y0:y0 + ch, x0:x0 + cw] += t_map * w_tile[:, :, None]
                else:
                    accs[i][y0:y0 + ch, x0:x0 + cw] += _align_tile_to_global(t_map, g_slice) * w_tile

    denom = wsum[..., None] if is_3d else wsum
    res = []
    for i in range(t_n):
        blended = accs[i] / np.maximum(1e-6, denom)
        res.append(0.55 * blended + 0.45 * g_maps[i])
    return res


def _depth_to_normal(d_map, out_w, out_h, bevel_gain):
    d_min, d_max = float(d_map.min()), float(d_map.max())
    d_norm = (d_map - d_min) / max(1e-6, d_max - d_min)
    gy, gx = np.gradient(d_norm)
    nx = -gx * bevel_gain * max(out_w, out_h) * 0.15
    ny = -gy * bevel_gain * max(out_w, out_h) * 0.15
    nz = np.ones_like(d_norm, dtype=np.float32)
    mag = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-8
    return np.stack([nx / mag, ny / mag, nz / mag], axis=-1)


class _SafeOnnxSession:
    """GPU-first ONNX session with automatic CPU recovery on DirectML crashes or silent zero-tensor outputs."""

    def __init__(self, model_path, tag="ONNX", allow_dml=True):
        from model_manager import create_onnx_session, ensure_onnxruntime, get_hardware_profile
        self.model_path = model_path
        self.tag = tag
        if not allow_dml:
            ort = ensure_onnxruntime(tag)
            ort.set_default_logger_severity(3)
            if "CUDAExecutionProvider" in set(ort.get_available_providers()):
                self.sess, self.ort = create_onnx_session(model_path, tag=tag)
            else:
                # Some 5D temporal ONNX graphs (e.g. VDA) silently zero-out or TDR on DirectML; run optimized CPU instead
                hw = get_hardware_profile()
                so = ort.SessionOptions()
                so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                so.intra_op_num_threads = hw["ort_threads"]
                so.inter_op_num_threads = 1
                self.sess = ort.InferenceSession(model_path, sess_options=so, providers=["CPUExecutionProvider"])
                self.ort = ort
        else:
            self.sess, self.ort = create_onnx_session(model_path, tag=tag)
        provs = self.sess.get_providers()
        self.on_cpu = (provs == ["CPUExecutionProvider"])

    def _switch_to_cpu(self, reason="GPU BUSY"):
        from model_manager import get_hardware_profile
        hw = get_hardware_profile()
        try:
            del self.sess
        except Exception:
            pass
        so = self.ort.SessionOptions()
        so.graph_optimization_level = self.ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        so.intra_op_num_threads = hw["ort_threads"]
        so.inter_op_num_threads = 1
        self.sess = self.ort.InferenceSession(self.model_path, sess_options=so, providers=["CPUExecutionProvider"])
        self.on_cpu = True
        progress(22, f"{self.tag}: {reason} — CONTINUING ON CPU...")

    def get_inputs(self):
        return self.sess.get_inputs()

    def get_outputs(self):
        return self.sess.get_outputs()

    def run(self, output_names, feed):
        try:
            outs = self.sess.run(output_names, feed)
            # Detect DirectML silent all-zero/constant kernel failure when input is non-constant
            if (not self.on_cpu) and outs and getattr(outs[0], "size", 0) > 64:
                first_out = outs[0].astype(np.float32, copy=False)
                if not np.isfinite(first_out).all() or float(first_out.max() - first_out.min()) < 1e-6:
                    first_in = next(iter(feed.values()))
                    if getattr(first_in, "size", 0) > 64 and float(first_in.max() - first_in.min()) > 1e-4:
                        self._switch_to_cpu("DIRECTML DEGENERATE OUTPUT")
                        return self.sess.run(output_names, feed)
            return outs
        except Exception as exc:
            err_s = str(exc)
            is_dml_err = any(
                tok in err_s
                for tok in ("887A0006", "887A0005", "8007000E", "Dml", "DML", "DEVICE_HUNG", "DEVICE_REMOVED")
            )
            if self.on_cpu or not is_dml_err:
                raise
            self._switch_to_cpu("GPU BUSY")
            return self.sess.run(output_names, feed)


def _run_da2_single(rgb_u8, tw, th, sess, in_name, in_dtype, mean, std):
    im = Image.fromarray(rgb_u8).resize((tw, th), Image.BICUBIC)
    x = (np.asarray(im, dtype=np.float32) / 255.0 - mean) / std
    x = np.transpose(x, (2, 0, 1))[None, ...].astype(in_dtype)
    return sess.run(None, {in_name: x})[0].squeeze().astype(np.float32)


def _run_da2_tiled(rgb_u8, sess, in_name, in_dtype, mean, std, tile_sz=518, out_w=0, out_h=0):
    """Native-pixel overlapping tiling (no downscaling) + global anchor for 4GB GPUs."""
    h, w = rgb_u8.shape[:2]
    g_pred = _run_da2_single(rgb_u8, tile_sz, tile_sz, sess, in_name, in_dtype, mean, std)
    g_map = resize_map(g_pred, out_w, out_h)
    if max(w, h) <= tile_sz + 64:
        return g_map

    ys, xs, win = _make_tile_grid_and_window(h, w, tile_sz)

    acc = np.zeros((h, w), dtype=np.float32)
    wsum = np.zeros((h, w), dtype=np.float32)
    for y0 in ys:
        for x0 in xs:
            crop = rgb_u8[y0:y0 + tile_sz, x0:x0 + tile_sz]
            ch, cw = crop.shape[:2]
            t_pred = _run_da2_single(crop, tile_sz, tile_sz, sess, in_name, in_dtype, mean, std)
            t_map = resize_map(t_pred, cw, ch)
            g_slice = g_map[y0:y0 + ch, x0:x0 + cw]
            t_aligned = _align_tile_to_global(t_map, g_slice)
            w_tile = win[:ch, :cw]
            acc[y0:y0 + ch, x0:x0 + cw] += t_aligned * w_tile
            wsum[y0:y0 + ch, x0:x0 + cw] += w_tile

    blended = acc / np.maximum(1e-6, wsum)
    return 0.78 * blended + 0.22 * g_map


def load_backend_runner(task, model_dir, code_dir, spec, fps, out_w, out_h, vram_cfg):
    backend = spec["backend"]
    if backend in ("onnx_da2", "onnx_da2_normal"):
        vram_gb = vram_cfg.get("limit_gb", 8)
        sess = _SafeOnnxSession(os.path.join(model_dir, "model.onnx"), tag="DEPTH/NORMAL AI")
        in_name = sess.get_inputs()[0].name
        in_dtype = np.float16 if ("float16" in str(sess.get_inputs()[0].type).lower()) else np.float32
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        strength_env = (os.environ.get("AETHER_NORMAL_STRENGTH", "medium") or "medium").lower()
        bevel_gain = 1.6 if strength_env == "soft" else (4.2 if strength_env == "sharp" else 2.6)

        res_div = max(1, int(vram_cfg.get("res_div", 1)))
        lim_gb = vram_cfg.get("limit_gb", 8)
        base_short = 518 if (lim_gb == 0 or lim_gb >= 6 or backend == "onnx_da2_normal") else 448
        short_map = {1: base_short, 2: 392, 3: 308, 4: 252}
        short_sz = short_map.get(res_div, base_short)
        if out_w >= out_h:
            hi_h = max(14, (short_sz // 14) * 14)
            hi_w = max(14, (int(round(out_w * (hi_h / float(max(1, out_h))))) // 14) * 14)
        else:
            hi_w = max(14, (short_sz // 14) * 14)
            hi_h = max(14, (int(round(out_h * (hi_w / float(max(1, out_w))))) // 14) * 14)

        def infer(chunk):
            res = []
            for i in range(chunk.shape[0]):
                rgb = chunk[i]
                pred = _run_da2_single(rgb, hi_w, hi_h, sess, in_name, in_dtype, mean, std)
                d_map = resize_map(pred, out_w, out_h)
                if backend == "onnx_da2_normal":
                    res.append(_depth_to_normal(d_map, out_w, out_h, bevel_gain))
                else:
                    res.append(d_map)
            return res

        return 1, infer

    if backend == "onnx_metric3d":
        sess = _SafeOnnxSession(os.path.join(model_dir, "model.onnx"), tag="METRIC3D ONNX")
        in_meta = sess.get_inputs()[0]
        in_name = in_meta.name
        in_dtype = np.float16 if ("float16" in str(in_meta.type).lower()) else np.float32
        in_shape = in_meta.shape
        vram_gb = vram_cfg.get("limit_gb", 8)
        def_h, def_w = (518, 910) if (vram_gb > 0 and vram_gb <= 6) else (616, 1064)
        ih = int(in_shape[2]) if (len(in_shape) >= 4 and isinstance(in_shape[2], int)) else def_h
        iw = int(in_shape[3]) if (len(in_shape) >= 4 and isinstance(in_shape[3], int)) else def_w
        out_names = [o.name for o in sess.get_outputs()]
        mean = np.array([123.675, 116.28, 103.53], dtype=np.float32)
        std = np.array([58.395, 57.12, 57.375], dtype=np.float32)

        def run_metric3d_single(rgb):
            ch, cw = rgb.shape[:2]
            tw = iw if isinstance(in_shape[3], int) else max(518, (cw // 14) * 14)
            th = ih if isinstance(in_shape[2], int) else max(518, (ch // 14) * 14)
            im = Image.fromarray(rgb).resize((tw, th), Image.BICUBIC)
            x = (np.asarray(im, dtype=np.float32) - mean) / std
            x = np.transpose(x, (2, 0, 1))[None, ...].astype(in_dtype)
            outs = sess.run(None, {in_name: x})
            if task == "normal":
                nrm_arr = None
                for idx_o, oname in enumerate(out_names):
                    if "normal" in oname.lower():
                        nrm_arr = outs[idx_o]
                        break
                if nrm_arr is None and len(outs) > 1:
                    nrm_arr = outs[1]
                if nrm_arr is not None and nrm_arr.ndim >= 3:
                    arr = nrm_arr[0].astype(np.float32)
                    if arr.shape[0] == 3 and arr.ndim == 3:
                        arr = np.transpose(arr, (1, 2, 0))
                    return resize_map(arr, cw, ch)
                d_pred = outs[0].squeeze().astype(np.float32)
                d_map = resize_map(d_pred, cw, ch)
                return _depth_to_normal(d_map, cw, ch, 2.6)
            d_pred = outs[0].squeeze().astype(np.float32)
            return resize_map(d_pred, cw, ch)

        def infer(chunk):
            return [resize_map(run_metric3d_single(chunk[i]), out_w, out_h) for i in range(chunk.shape[0])]

        return 1, infer

    if backend == "onnx_vda":
        vram_gb = vram_cfg.get("limit_gb", 8)
        # Video Depth Anything 5D temporal attention fails / zeros on DirectML; use CUDA if present else multi-thread CPU
        sess = _SafeOnnxSession(os.path.join(model_dir, "model.onnx"), tag="VDA ONNX", allow_dml=False)
        in_meta = sess.get_inputs()[0]
        in_name = in_meta.name
        in_dtype = np.float16 if ("float16" in str(in_meta.type).lower()) else np.float32
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        in_shape = in_meta.shape
        req_t = int(in_shape[1]) if (len(in_shape) == 5 and isinstance(in_shape[1], int)) else (6 if (vram_gb > 0 and vram_gb <= 4) else 12)
        res_div = max(1, int(vram_cfg.get("res_div", 1)))
        short_map = {1: (518 if (vram_gb == 0 or vram_gb >= 6) else 448), 2: 392, 3: 308, 4: 252}
        short_sz = short_map.get(res_div, 518)
        dyn_h = not (len(in_shape) >= 4 and isinstance(in_shape[-2], int))
        dyn_w = not (len(in_shape) >= 4 and isinstance(in_shape[-1], int))
        if not dyn_h and not dyn_w:
            rw, rh = int(in_shape[-1]), int(in_shape[-2])
        elif out_w >= out_h:
            rh = max(14, (short_sz // 14) * 14)
            rw = max(14, (int(round(out_w * (rh / float(max(1, out_h))))) // 14) * 14)
        else:
            rw = max(14, (short_sz // 14) * 14)
            rh = max(14, (int(round(out_h * (rw / float(max(1, out_w))))) // 14) * 14)

        def infer(chunk):
            n_real = chunk.shape[0]
            imgs = []
            for i in range(n_real):
                im = Image.fromarray(chunk[i]).resize((rw, rh), Image.BICUBIC)
                x = (np.asarray(im, dtype=np.float32) / 255.0 - mean) / std
                imgs.append(np.transpose(x, (2, 0, 1)))
            while len(imgs) < req_t:
                imgs.append(imgs[-1])
            arr = np.stack(imgs[:req_t], axis=0)
            if len(in_meta.shape) == 5:
                arr = arr[None, ...]
            preds = sess.run(None, {in_name: arr.astype(in_dtype)})[0]
            if preds.ndim == 4:
                preds = preds[0]
            return [resize_map(preds[i].astype(np.float32), out_w, out_h) for i in range(n_real)]

        return req_t, infer

    if backend == "onnx_da3":
        sess = _SafeOnnxSession(os.path.join(model_dir, "model.onnx"), tag="DA3 ONNX")
        in_meta = sess.get_inputs()[0]
        in_name = in_meta.name
        in_dtype = np.float16 if ("float16" in str(in_meta.type).lower()) else np.float32
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)

        def run_da3_single(rgb):
            ch, cw = rgb.shape[:2]
            tw = max(280, (min(518, cw) // 14) * 14)
            th = max(280, (min(518, ch) // 14) * 14)
            im = Image.fromarray(rgb).resize((tw, th), Image.BICUBIC)
            x = (np.asarray(im, dtype=np.float32) / 255.0 - mean) / std
            x = np.transpose(x, (2, 0, 1))
            if len(in_meta.shape) == 5:
                x = x[None, None, ...].astype(in_dtype)
            else:
                x = x[None, ...].astype(in_dtype)
            pred = sess.run(None, {in_name: x})[0].squeeze().astype(np.float32)
            return resize_map(pred, cw, ch)

        def infer(chunk):
            if max(out_w, out_h) > 580:
                return [_run_tiled_generic(chunk[i], run_da3_single, tile_sz=518, out_w=out_w, out_h=out_h) for i in range(chunk.shape[0])]
            return [resize_map(run_da3_single(chunk[i]), out_w, out_h) for i in range(chunk.shape[0])]

        return 1, infer

    if backend == "onnx_moge2":
        sess = _SafeOnnxSession(os.path.join(model_dir, "model.onnx"), tag="MOGE2 ONNX")
        in_meta = sess.get_inputs()[0]
        in_name = in_meta.name
        in_dtype = np.float16 if ("float16" in str(in_meta.type).lower()) else np.float32
        out_names = [o.name for o in sess.get_outputs()]

        def run_moge2_single(rgb):
            ch, cw = rgb.shape[:2]
            tw = max(280, (min(518, cw) // 14) * 14)
            th = max(280, (min(518, ch) // 14) * 14)
            im = Image.fromarray(rgb).resize((tw, th), Image.BICUBIC)
            x = (np.asarray(im, dtype=np.float32) / 255.0).transpose(2, 0, 1)[None, ...].astype(in_dtype)
            feed = {in_name: x}
            for extra_in in sess.get_inputs()[1:]:
                feed[extra_in.name] = np.array([1], dtype=np.int64)
            outs = sess.run(None, feed)
            if task == "normal":
                nrm_arr = None
                for idx_o, oname in enumerate(out_names):
                    if "normal" in oname.lower():
                        nrm_arr = outs[idx_o]
                        break
                if nrm_arr is None and len(outs) > 1:
                    nrm_arr = outs[1]
                if nrm_arr is not None and nrm_arr.ndim >= 3:
                    arr = nrm_arr[0].astype(np.float32)
                    if arr.shape[0] == 3 and arr.ndim == 3:
                        arr = np.transpose(arr, (1, 2, 0))
                    return resize_map(arr, cw, ch)
                d_map = resize_map(outs[0].squeeze().astype(np.float32), cw, ch)
                return _depth_to_normal(d_map, cw, ch, 2.6)
            d_arr = None
            for idx_o, oname in enumerate(out_names):
                if "depth" in oname.lower():
                    d_arr = outs[idx_o]
                    break
            if d_arr is None:
                d_arr = outs[0]
            return resize_map(d_arr.squeeze().astype(np.float32), cw, ch)

        def infer(chunk):
            if max(out_w, out_h) > 580:
                return [_run_tiled_generic(chunk[i], run_moge2_single, tile_sz=518, out_w=out_w, out_h=out_h) for i in range(chunk.shape[0])]
            return [resize_map(run_moge2_single(chunk[i]), out_w, out_h) for i in range(chunk.shape[0])]

        return 1, infer

    import torch
    apply_torch_vram_settings(vram_cfg)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    dev_str = "cuda" if device.type == "cuda" else "cpu"

    if backend == "vda":
        sys.path.insert(0, code_dir)
        cfg = {
            "vits": {"encoder": "vits", "features": 64, "out_channels": [48, 96, 192, 384]},
            "vitb": {"encoder": "vitb", "features": 128, "out_channels": [96, 192, 384, 768]},
            "vitl": {"encoder": "vitl", "features": 256, "out_channels": [256, 512, 1024, 1024]},
        }[spec["encoder"]]
        ckpt = os.path.join(model_dir, spec["ckpt"])
        if not os.path.exists(ckpt):
            cands = glob.glob(os.path.join(model_dir, "*.pth")) + glob.glob(os.path.join(model_dir, "*.safetensors"))
            ckpt = cands[0]

        lim = vram_cfg.get("limit_gb", 8)
        res_div = max(1, int(vram_cfg.get("res_div", 1)))
        is_vits = (spec.get("encoder") == "vits")

        if os.path.isdir(os.path.join(code_dir, "src", "models")) and not os.path.isdir(os.path.join(code_dir, "video_depth_anything")):
            from src.models.video_depth import onlineVideoDepthAnything
            model = onlineVideoDepthAnything(
                encoder=cfg["encoder"],
                features=cfg["features"],
                out_channels=cfg["out_channels"],
                cache_size=16,
                pe="ape",
                use_xformers=False,
            )
            sd = torch.load(ckpt, map_location="cpu")
            model.load_state_dict(sd.get("model", sd), strict=False)
            model = model.to(device).eval()
            full_sz = 1078 if lim == 0 else (896 if lim >= 8 else (728 if lim >= 6 else (518 if is_vits else 448)))
            ovda_map = {1: full_sz, 2: 392, 3: 308, 4: 252}
            ovda_sz = ovda_map.get(res_div, full_sz)
            win_ovda = 16 if (lim == 0 or lim >= 8) else 8
            is_fp32 = (device.type != "cuda")

            def infer_ovda(chunk):
                with torch.inference_mode():
                    pred_b = model.infer_video_depth(
                        chunk,
                        device=dev_str,
                        preprocess_device="cpu",
                        input_size=ovda_sz,
                        fp32=is_fp32,
                    )
                pred_vid = pred_b[0]
                return [
                    pred_vid[i].astype(np.float32, copy=False)
                    if pred_vid[i].shape[:2] == (out_h, out_w)
                    else resize_map(pred_vid[i].astype(np.float32), out_w, out_h)
                    for i in range(pred_vid.shape[0])
                ]

            return win_ovda, infer_ovda

        use_stream_cls = False
        try:
            from video_depth_anything.video_depth_stream import VideoDepthAnything as StreamVDA
            model = StreamVDA(**cfg)
            model.load_state_dict(torch.load(ckpt, map_location="cpu"), strict=True)
            model = model.to(device).eval()
            use_stream_cls = hasattr(model, "infer_video_depth_one")
        except Exception:
            use_stream_cls = False

        if use_stream_cls:
            # 1-frame-at-a-time streaming (<4 GB VRAM at 518p; scales up cleanly on 6GB/8GB/No Limit without tiling)
            full_sz = 1078 if lim == 0 else (896 if lim >= 8 else (728 if lim >= 6 else (518 if is_vits else 448)))
            stream_map = {1: full_sz, 2: 392, 3: 308, 4: 252}
            stream_input_size = stream_map.get(res_div, full_sz)
            is_fp32 = (device.type != "cuda")

            def infer_stream(chunk):
                out_list = []
                with torch.inference_mode(), _cuda_amp_ctx():
                    for i in range(chunk.shape[0]):
                        d_np = model.infer_video_depth_one(chunk[i], stream_input_size, dev_str, is_fp32)
                        if d_np.shape[:2] == (out_h, out_w):
                            out_list.append(d_np.astype(np.float32, copy=False))
                        else:
                            out_list.append(resize_map(d_np.astype(np.float32), out_w, out_h))
                if lim > 0 and device.type == "cuda":
                    torch.cuda.empty_cache()
                return out_list

            return 1, infer_stream

        from video_depth_anything.video_depth import VideoDepthAnything
        model = VideoDepthAnything(**cfg)
        model.load_state_dict(torch.load(ckpt, map_location="cpu"), strict=True)
        model = model.to(device).eval()

        # Scale VDA short-side (multiple of 14) and temporal window to fit VRAM budget cleanly
        if lim == 0:
            base_short, win_frames = 588, 24
        elif lim >= 8:
            base_short, win_frames = 518, 12
        elif lim >= 6:
            base_short, win_frames = (448 if is_vits else 392), 8
        else:
            base_short, win_frames = (392 if is_vits else 336), 4
        if res_div > 1:
            short_target = max(196, (int(round(base_short / (1.0 + (res_div - 1) * 0.4))) // 14) * 14)
        else:
            short_target = base_short

        # Compute 14-aligned working dimensions preserving aspect ratio
        if out_w >= out_h:
            rh = max(14, (short_target // 14) * 14)
            rw = max(14, (int(round(out_w * (rh / float(max(1, out_h))))) // 14) * 14)
        else:
            rw = max(14, (short_target // 14) * 14)
            rh = max(14, (int(round(out_h * (rw / float(max(1, out_w))))) // 14) * 14)

        mean = torch.tensor([0.485, 0.456, 0.406], device=device, dtype=torch.float32).view(1, 1, 3, 1, 1)
        std = torch.tensor([0.229, 0.224, 0.225], device=device, dtype=torch.float32).view(1, 1, 3, 1, 1)

        def infer(chunk):
            t_len = chunk.shape[0]
            resized = np.stack([
                np.asarray(Image.fromarray(chunk[i]).resize((rw, rh), Image.BICUBIC), dtype=np.uint8)
                for i in range(t_len)
            ], axis=0)
            ten = torch.from_numpy(resized).to(device=device, dtype=torch.float32)
            ten = ten.permute(0, 3, 1, 2).unsqueeze(0).div_(255.0)
            ten = (ten - mean) / std
            with torch.inference_mode(), _cuda_amp_ctx():
                depth = model.forward(ten)[0]  # [T, rh, rw]
            out_list = []
            for i in range(t_len):
                d_np = depth[i].detach().float().cpu().numpy()
                out_list.append(resize_map(d_np, out_w, out_h))
            del ten, depth
            if lim > 0 and device.type == "cuda":
                torch.cuda.empty_cache()
            return out_list

        return win_frames, infer

    if backend == "da3":
        import types

        class _Da3Stub(types.ModuleType):
            __path__ = []
            def __getattr__(self, k):
                if k.startswith("__"):
                    raise AttributeError(k)
                sub = _Da3Stub(f"{self.__name__}.{k}")
                setattr(self, k, sub)
                return sub
            def __call__(self, *a, **kw):
                return None

        for _m in ("depth_anything_3.utils.export", "depth_anything_3.utils.pose_align"):
            sys.modules.setdefault(_m, _Da3Stub(_m))
        sys.path.insert(0, os.path.join(code_dir, "src"))
        sys.path.insert(0, code_dir)
        from depth_anything_3.api import DepthAnything3
        model = DepthAnything3.from_pretrained(model_dir).to(device=device).eval()

        def infer(chunk):
            imgs = [Image.fromarray(chunk[i]) for i in range(chunk.shape[0])]
            with torch.inference_mode(), _cuda_amp_ctx():
                pred = model.inference(imgs)
            return [resize_map(pred.depth[i], out_w, out_h) for i in range(chunk.shape[0])]

        return min(8, vram_cfg["window"]), infer

    if backend == "moge":
        try:
            try:
                __import__("utils3d_moge")
            except ImportError:
                __import__("utils3d")
        except ImportError:
            pip_install(
                ["https://github.com/EasternJournalist/utils3d-moge/archive/62f09d58509485564e24d5d9f6aac9ee9ebc0c37.zip"],
                "INSTALLING MOGE 3D UTILITIES...",
            )
        sys.path.insert(0, code_dir)
        if spec.get("version") == "v3":
            try:
                __import__("flex_gemm")
            except ImportError:
                pip_install(
                    ["https://github.com/JeffreyXiang/FlexGEMM/archive/b2fadb29d41846c7981ade6801ffc689fae119cf.zip"],
                    "INSTALLING MOGE-3 SPARSE KERNELS...",
                )
            from moge.model.v3 import MoGeModel as cls
        else:
            from moge.model.v2 import MoGeModel as cls
        ckpt = os.path.join(model_dir, "model.pt")
        if not os.path.exists(ckpt):
            cands = glob.glob(os.path.join(model_dir, "*.pt")) + glob.glob(os.path.join(model_dir, "*.safetensors"))
            if not cands:
                raise FileNotFoundError(f"MoGe checkpoint not found in {model_dir}")
            ckpt = cands[0]
        model = cls.from_pretrained(ckpt).to(device).eval()

        def infer(chunk):
            res_list = []
            with torch.inference_mode(), _cuda_amp_ctx():
                for i in range(chunk.shape[0]):
                    ten = torch.from_numpy(chunk[i]).to(device=device, dtype=torch.float32).div_(255.0).permute(2, 0, 1)
                    res = model.infer(ten)
                    if task == "normal":
                        res_list.append(resize_map(res["normal"].detach().float().cpu().numpy(), out_w, out_h))
                    else:
                        d = res["depth"].detach().float().cpu().numpy()
                        d = np.where(np.isfinite(d) & (d > 0), 1.0 / (d + 1e-4), 0.0)
                        res_list.append(resize_map(d, out_w, out_h))
            return res_list

        return 1, infer

    if backend == "depth_pro":
        sys.path.insert(0, os.path.join(code_dir, "src"))
        import depth_pro
        from depth_pro.depth_pro import DEFAULT_MONODEPTH_CONFIG_DICT
        ckpt = os.path.join(model_dir, "depth_pro.pt")
        if not os.path.exists(ckpt):
            ckpt = glob.glob(os.path.join(model_dir, "*.pt"))[0]
        cfg = DEFAULT_MONODEPTH_CONFIG_DICT
        cfg.checkpoint_uri = ckpt
        model, transform = depth_pro.create_model_and_transforms(
            config=cfg, device=device, precision=torch.float16 if device.type == "cuda" else torch.float32
        )
        model.eval()

        def infer(chunk):
            res_list = []
            with torch.inference_mode(), _cuda_amp_ctx():
                for i in range(chunk.shape[0]):
                    inp = transform(Image.fromarray(chunk[i])).to(device)
                    pred = model.infer(inp)["depth"].detach().float().cpu().numpy()
                    inv = np.where(np.isfinite(pred) & (pred > 0), 1.0 / (pred + 1e-4), 0.0)
                    res_list.append(resize_map(inv, out_w, out_h))
            return res_list

        return 1, infer

    if backend == "depthcrafter":
        sys.path.insert(0, code_dir)
        from depthcrafter.depth_crafter_ppl import DepthCrafterPipeline
        from depthcrafter.unet import DiffusersUNetSpatioTemporalConditionModelDepthCrafter
        dc_dtype = torch.float16 if device.type == "cuda" else torch.float32
        unet = DiffusersUNetSpatioTemporalConditionModelDepthCrafter.from_pretrained(
            model_dir, torch_dtype=dc_dtype, local_files_only=True
        )
        pipe = DepthCrafterPipeline.from_pretrained(
            "stabilityai/stable-video-diffusion-img2vid-xt", unet=unet,
            torch_dtype=dc_dtype, variant="fp16" if device.type == "cuda" else None,
            local_files_only=True,
            cache_dir=os.path.join(_cache_root, "huggingface", "hub"),
        )
        if device.type == "cuda":
            if vram_cfg["pin_vram"]:
                pipe.to(device)
            else:
                pipe.enable_model_cpu_offload()
        max_res = min(768, vram_cfg["max_res"])
        scale = min(1.0, max_res / float(max(out_w, out_h)))
        rw = max(64, (int(out_w * scale) // 64) * 64)
        rh = max(64, (int(out_h * scale) // 64) * 64)

        def infer(chunk):
            vid = np.stack([np.array(Image.fromarray(chunk[i]).resize((rw, rh), Image.BICUBIC), dtype=np.float32) / 255.0 for i in range(chunk.shape[0])], axis=0)
            with torch.inference_mode():
                res = pipe(vid, height=rh, width=rw, output_type="np", num_inference_steps=5, guidance_scale=1.0).frames[0]
            gray = np.mean(res, axis=-1)
            return [resize_map(gray[i], out_w, out_h) for i in range(chunk.shape[0])]

        return vram_cfg["window"], infer

    if backend == "dsine":
        sys.path.insert(0, code_dir)
        orig_argv = sys.argv
        sys.argv = [
            orig_argv[0],
            os.path.join(code_dir, "projects", "dsine", "experiments", "exp001_cvpr2024", "dsine.txt"),
        ]
        try:
            import projects.dsine.config as dsine_cfg
            dsine_args = dsine_cfg.get_args(test=True)
        finally:
            sys.argv = orig_argv
        from models.dsine.v02 import DSINE_v02
        from utils.projection import intrins_from_fov
        ckpt = os.path.join(model_dir, spec["ckpt"])
        if not os.path.exists(ckpt):
            ckpt = glob.glob(os.path.join(model_dir, "*.pt"))[0]
        model = DSINE_v02(dsine_args).to(device).eval()
        sd = torch.load(ckpt, map_location="cpu")
        model.load_state_dict(sd.get("model", sd), strict=False)
        if hasattr(model, "pixel_coords") and model.pixel_coords is not None:
            model.pixel_coords = model.pixel_coords.to(device)
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        rw = ((min(out_w, vram_cfg["max_res"]) + 31) // 32) * 32
        rh = ((min(out_h, vram_cfg["max_res"]) + 31) // 32) * 32
        intrins = intrins_from_fov(new_fov=60.0, H=rh, W=rw, device=device).unsqueeze(0)

        def infer(chunk):
            res_list = []
            with torch.inference_mode(), _cuda_amp_ctx():
                for i in range(chunk.shape[0]):
                    im = Image.fromarray(chunk[i]).resize((rw, rh), Image.BICUBIC)
                    x = (np.asarray(im, dtype=np.float32) / 255.0 - mean) / std
                    t = torch.from_numpy(x).permute(2, 0, 1).unsqueeze(0).to(device)
                    pred = model(t, intrins=intrins)[-1][0, :3].permute(1, 2, 0).detach().float().cpu().numpy()
                    res_list.append(resize_map(pred, out_w, out_h))
            return res_list

        return 1, infer

    if backend == "stablenormal":
        sys.path.insert(0, code_dir)
        try:
            __import__("diffusers.models.controlnet")
        except ImportError:
            try:
                import diffusers.models.controlnets.controlnet as _cn_mod
                sys.modules["diffusers.models.controlnet"] = _cn_mod
            except Exception:
                pass
        from stablenormal.pipeline_yoso_normal import YOSONormalsPipeline
        dtype = torch.float16 if device.type == "cuda" else torch.float32
        _sn_kw = dict(
            torch_dtype=dtype,
            trust_remote_code=True,
            local_files_only=True,
            low_cpu_mem_usage=True,
            feature_extractor=None,
            image_encoder=None,
            safety_checker=None,
            scheduler=None,
            text_encoder=None,
            tokenizer=None,
        )
        try:
            pipe = YOSONormalsPipeline.from_pretrained(model_dir, variant="fp16", **_sn_kw).to(device)
        except Exception:
            try:
                pipe = YOSONormalsPipeline.from_pretrained(model_dir, **_sn_kw).to(device)
            except Exception:
                _sn_kw.pop("low_cpu_mem_usage", None)
                pipe = YOSONormalsPipeline.from_pretrained(model_dir, **_sn_kw).to(device)
        if device.type == "cuda" and 0 < vram_cfg.get("limit_gb", 8) <= 8:
            try: pipe.enable_vae_slicing()
            except Exception: pass
            try: pipe.enable_attention_slicing()
            except Exception: pass
        _ca_dim = getattr(getattr(pipe.unet, "config", None), "cross_attention_dim", 1024) or 1024
        if getattr(pipe, "empty_text_embedding", None) is None:
            pipe.empty_text_embedding = torch.zeros((1, 2, _ca_dim), dtype=dtype, device=device)
        if getattr(pipe, "prompt_embeds", None) is None:
            pipe.prompt_embeds = torch.zeros((1, 77, _ca_dim), dtype=dtype, device=device)
        _sn_max = vram_cfg["max_res"]
        _sn_scale = min(1.0, _sn_max / float(max(out_w, out_h)))
        _sn_w = max(64, (int(out_w * _sn_scale) // 64) * 64)
        _sn_h = max(64, (int(out_h * _sn_scale) // 64) * 64)

        def infer(chunk):
            res_list = []
            with torch.inference_mode():
                for i in range(chunk.shape[0]):
                    im = Image.fromarray(chunk[i])
                    if _sn_w != out_w or _sn_h != out_h:
                        im = im.resize((_sn_w, _sn_h), Image.BICUBIC)
                    res_im = pipe(im, num_inference_steps=1).prediction[0]
                    arr = (np.asarray(res_im, dtype=np.float32) * 2.0 - 1.0) if res_im.max() <= 1.0 else (np.asarray(res_im, dtype=np.float32) / 127.5 - 1.0)
                    res_list.append(resize_map(arr, out_w, out_h))
            return res_list

        return 1, infer

    if backend == "marigold_normals":
        from diffusers import MarigoldNormalsPipeline
        dtype = torch.float16 if device.type == "cuda" else torch.float32
        try:
            pipe = MarigoldNormalsPipeline.from_pretrained(
                model_dir, torch_dtype=dtype, local_files_only=True, low_cpu_mem_usage=True
            ).to(device)
        except Exception:
            pipe = MarigoldNormalsPipeline.from_pretrained(model_dir, torch_dtype=dtype, local_files_only=True).to(device)
        if device.type == "cuda" and 0 < vram_cfg.get("limit_gb", 8) <= 8:
            try: pipe.enable_vae_slicing()
            except Exception: pass
            try: pipe.enable_attention_slicing()
            except Exception: pass
        _mg_max = vram_cfg["max_res"]
        _mg_scale = min(1.0, _mg_max / float(max(out_w, out_h)))
        _mg_w = max(64, (int(out_w * _mg_scale) // 64) * 64)
        _mg_h = max(64, (int(out_h * _mg_scale) // 64) * 64)

        def infer(chunk):
            res_list = []
            with torch.inference_mode():
                for i in range(chunk.shape[0]):
                    im = Image.fromarray(chunk[i])
                    if _mg_w != out_w or _mg_h != out_h:
                        im = im.resize((_mg_w, _mg_h), Image.BICUBIC)
                    res_im = pipe(im, num_inference_steps=1, ensemble_size=1).prediction[0]
                    arr = np.asarray(res_im, dtype=np.float32)
                    if arr.max() > 1.05:
                        arr = arr / 127.5 - 1.0
                    elif arr.min() >= 0.0:
                        arr = arr * 2.0 - 1.0
                    res_list.append(resize_map(arr, out_w, out_h))
            return res_list

        return 1, infer

    if backend == "normalcrafter":
        sys.path.insert(0, code_dir)
        from diffusers import AutoencoderKLTemporalDecoder
        from normalcrafter.normal_crafter_ppl import NormalCrafterPipeline
        from normalcrafter.unet import DiffusersUNetSpatioTemporalConditionModelNormalCrafter
        nc_dtype = torch.float16 if device.type == "cuda" else torch.float32
        unet = DiffusersUNetSpatioTemporalConditionModelNormalCrafter.from_pretrained(
            model_dir, subfolder="unet", torch_dtype=nc_dtype, low_cpu_mem_usage=True, local_files_only=True
        )
        vae = AutoencoderKLTemporalDecoder.from_pretrained(
            model_dir, subfolder="vae", torch_dtype=nc_dtype, low_cpu_mem_usage=True, local_files_only=True
        )
        pipe = NormalCrafterPipeline.from_pretrained(
            model_dir, unet=unet, vae=vae, torch_dtype=nc_dtype,
            variant="fp16" if device.type == "cuda" else None,
            low_cpu_mem_usage=True, local_files_only=True
        )
        _nc_lim = vram_cfg.get("limit_gb", 8)
        if device.type == "cuda":
            if _nc_lim == 0 or (vram_cfg["pin_vram"] and not spec.get("offload") and _nc_lim > 8):
                pipe.to(device)
            else:
                pipe.enable_model_cpu_offload()
            if _nc_lim > 0 and _nc_lim <= 8:
                try:
                    pipe.enable_attention_slicing()
                except Exception:
                    pass
                try:
                    pipe.enable_vae_slicing()
                except Exception:
                    pass
        max_res = min(spec.get("max_res", 768), vram_cfg["max_res"])
        scale = min(1.0, max_res / float(max(out_w, out_h)))
        rw = max(64, (int(out_w * scale) // 64) * 64)
        rh = max(64, (int(out_h * scale) // 64) * 64)
        nc_win = min(8, vram_cfg["window"]) if (_nc_lim > 0 and _nc_lim <= 8) else vram_cfg["window"]

        def infer(chunk):
            imgs = [Image.fromarray(chunk[i]).resize((rw, rh), Image.BICUBIC) for i in range(chunk.shape[0])]
            t_n = len(imgs)
            with torch.inference_mode():
                res = pipe(
                    imgs,
                    decode_chunk_size=min(4, t_n),
                    time_step_size=min(10, t_n),
                    window_size=min(14, t_n),
                ).frames[0]
            # NormalCrafter outputs [-1, 1] float normals when not post-processed, or [0, 1] if scaled
            nrms = res if (res.min() < -0.05) else (res * 2.0 - 1.0)
            return [resize_map(nrms[i], out_w, out_h) for i in range(t_n)]

        return nc_win, infer

    if backend == "lotus":
        import importlib.machinery
        import types
        sys.path.insert(0, code_dir)
        if "tensorboard" not in sys.modules:
            _tb = types.ModuleType("tensorboard")
            _tb.__spec__ = importlib.machinery.ModuleSpec("tensorboard", None)
            sys.modules["tensorboard"] = _tb
        from pipeline import LotusDPipeline
        dtype = torch.float16 if device.type == "cuda" else torch.float32
        try:
            pipe = LotusDPipeline.from_pretrained(
                model_dir, torch_dtype=dtype, local_files_only=True, low_cpu_mem_usage=True
            ).to(device)
        except Exception:
            pipe = LotusDPipeline.from_pretrained(model_dir, torch_dtype=dtype, local_files_only=True).to(device)
        if device.type == "cuda" and 0 < vram_cfg.get("limit_gb", 8) <= 8:
            try: pipe.enable_vae_slicing()
            except Exception: pass
            try: pipe.enable_attention_slicing()
            except Exception: pass
        t_raw = torch.tensor([1, 0], device=device, dtype=dtype).unsqueeze(0)
        task_emb = torch.cat([torch.sin(t_raw), torch.cos(t_raw)], dim=-1)
        _lt_max = vram_cfg["max_res"]
        _lt_scale = min(1.0, _lt_max / float(max(out_w, out_h)))
        _lt_w = max(64, (int(out_w * _lt_scale) // 64) * 64)
        _lt_h = max(64, (int(out_h * _lt_scale) // 64) * 64)

        def infer(chunk):
            res_list = []
            with torch.inference_mode():
                for i in range(chunk.shape[0]):
                    im = Image.fromarray(chunk[i])
                    if _lt_w != out_w or _lt_h != out_h:
                        im = im.resize((_lt_w, _lt_h), Image.BICUBIC)
                    arr_in = np.asarray(im, dtype=np.float32) / 127.5 - 1.0
                    rgb_in = (
                        torch.from_numpy(arr_in)
                        .permute(2, 0, 1)
                        .unsqueeze(0)
                        .to(device=device, dtype=dtype)
                    )
                    res = pipe(
                        rgb_in=rgb_in,
                        prompt="",
                        num_inference_steps=1,
                        output_type="np",
                        timesteps=[999],
                        task_emb=task_emb,
                    ).images[0]
                    res_list.append(resize_map(res * 2.0 - 1.0, out_w, out_h))
            return res_list

        return 1, infer

    raise ValueError(f"Unsupported backend: {backend}")


_IMPORT_TO_PIP = {
    "cv2": "opencv-python-headless",
    "PIL": "Pillow",
    "yaml": "PyYAML",
    "skimage": "scikit-image",
    "sklearn": "scikit-learn",
    "utils3d": "https://github.com/EasternJournalist/utils3d-moge/archive/62f09d58509485564e24d5d9f6aac9ee9ebc0c37.zip",
    "utils3d_moge": "https://github.com/EasternJournalist/utils3d-moge/archive/62f09d58509485564e24d5d9f6aac9ee9ebc0c37.zip",
    "flex_gemm": "https://github.com/JeffreyXiang/FlexGEMM/archive/b2fadb29d41846c7981ade6801ffc689fae119cf.zip",
    "moviepy": "moviepy==1.0.3",
    "imageio_ffmpeg": "imageio-ffmpeg",
    "huggingface_hub": "huggingface_hub",
    "pillow_heif": "pillow-heif",
}


_INTERNAL_REPO_MODULES = {
    "video_depth_anything", "projects", "models", "utils", "src",
    "depth_anything_v2", "depth_anything_3", "moge", "depth_pro",
    "stablenormal", "normalcrafter", "lotus", "marigold",
}


def resolve_missing_package(exc):
    mod_name = getattr(exc, "name", "") or ""
    if not mod_name:
        m = re.search(r"No module named ['\"]([^'\"]+)['\"]", str(exc))
        if m:
            mod_name = m.group(1)
    if not mod_name:
        return "", ""
    if mod_name == "moviepy.editor":
        return mod_name, "moviepy==1.0.3"
    top = mod_name.split(".")[0]
    if top in _INTERNAL_REPO_MODULES:
        return "", ""
    return top, _IMPORT_TO_PIP.get(top, top)


def load_backend_with_auto_deps(task, model_dir, code_dir, spec, fps, w, h, vram_cfg):
    import importlib
    tried = set()
    res = None
    for _ in range(6):
        try:
            res = load_backend_runner(task, model_dir, code_dir, spec, fps, w, h, vram_cfg)
            break
        except ModuleNotFoundError as exc:
            mod_key, pkg = resolve_missing_package(exc)
            if not pkg or pkg in tried:
                raise
            tried.add(pkg)
            pip_install([pkg], f"AUTO-INSTALLING {mod_key.upper()}...")
            importlib.invalidate_caches()
    if res is None:
        res = load_backend_runner(task, model_dir, code_dir, spec, fps, w, h, vram_cfg)

    win_n, base_infer = res
    backend = spec.get("backend", "")
    # On 4 GB low-VRAM streaming mode, skip multi-tile RAM/GPU passes and stream full-frame directly
    lim_gb = vram_cfg.get("limit_gb", 8)
    if lim_gb > 0 and lim_gb <= 4:
        return win_n, base_infer
    if backend in ("stablenormal", "lotus", "marigold_normals", "normalcrafter") and (lim_gb > 0 and lim_gb <= 8):
        return win_n, base_infer
    # Proportional tile size (~54% of working frame) preserves global depth context while keeping 1080p edges crisp
    prop_tile = max(518, (int(round(max(w, h) * 0.54)) // 14) * 14)
    if backend in ("da3", "moge", "depth_pro", "dsine", "stablenormal", "lotus", "marigold_normals"):
        def single_fn(rgb_crop):
            return base_infer(rgb_crop[None, ...])[0]
        def wrapped_infer(chunk):
            if max(w, h) > 640:
                return [_run_tiled_generic(chunk[i], single_fn, tile_sz=prop_tile, out_w=w, out_h=h) for i in range(chunk.shape[0])]
            return base_infer(chunk)
        return 1, wrapped_infer
    # StreamVDA (vda with win_n == 1) holds recurrent hidden state per resolution, so never tile it across crops
    if backend in ("depthcrafter", "normalcrafter") or (backend == "vda" and win_n > 1):
        def wrapped_vid_infer(chunk):
            if max(w, h) > 640:
                return _run_tiled_video_chunk(chunk, base_infer, tile_sz=prop_tile, out_w=w, out_h=h)
            return base_infer(chunk)
        return win_n, wrapped_vid_infer
    return win_n, base_infer


def main():
    ap = argparse.ArgumentParser(description="Aether Streaming AI Depth & Normal Engine")
    ap.add_argument("--task", required=True, choices=["depth", "normal"])
    ap.add_argument("--model", required=True)
    ap.add_argument("--input", default="")
    ap.add_argument("--frames-dir", default="")
    ap.add_argument("--output", required=True)
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--dur", type=float, default=0.0)
    ap.add_argument("--src-fps", type=float, default=24.0)
    ap.add_argument("--width", type=int, default=0)
    ap.add_argument("--height", type=int, default=0)
    ap.add_argument("--bit-depth", default="16bit")
    ap.add_argument("--strength", default="medium")
    ap.add_argument("--res-div", type=int, default=1, choices=[1, 2, 3, 4])
    ap.add_argument("--invert", type=int, default=0)
    ap.add_argument("--smooth", type=int, default=1)
    ap.add_argument("--flip-y", type=int, default=0)
    ap.add_argument("--vram-limit-gb", type=int, default=-1)
    args = ap.parse_args()

    registry = DEPTH_MODELS if args.task == "depth" else NORMAL_MODELS
    if args.model not in registry:
        raise ValueError(f"Unknown {args.task} model: {args.model}")
    spec = registry[args.model]

    vram_cfg = resolve_vram_budget(args.vram_limit_gb if args.vram_limit_gb >= 0 else None)
    vram_cfg["res_div"] = args.res_div
    ffmpeg_exe = get_ffmpeg_exe()
    model_dir, code_dir = ensure_model_downloaded(args.task, args.model, spec)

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

    w -= (w % 2)
    h -= (h % 2)
    if args.res_div > 1:
        infer_w = max(64, int(round((w / float(args.res_div)) / 2.0)) * 2)
        infer_h = max(64, int(round((h / float(args.res_div)) / 2.0)) * 2)
    else:
        infer_w, infer_h = w, h

    progress(20, f"LOADING {spec['name'].upper()} INTO VRAM...")
    chunk_size, infer_fn = load_backend_with_auto_deps(args.task, model_dir, code_dir, spec, fps, infer_w, infer_h, vram_cfg)

    writer = PassStreamWriter(
        ffmpeg_exe,
        args.task,
        args.output,
        fps,
        infer_w,
        infer_h,
        args.bit_depth,
        args.strength,
        out_w=w,
        out_h=h,
        invert=bool(args.invert),
        smooth=bool(args.smooth),
        flip_y=bool(args.flip_y),
    )
    done_frames = 0
    try:
        for chunk in iter_stream_chunks(ffmpeg_exe, args.input, args.frames_dir, args.start, args.dur, infer_w, infer_h, fps, chunk_size):
            outputs = infer_fn(chunk)
            for out_arr in outputs:
                writer.write_frame(out_arr)
                done_frames += 1
            if est_total > 0:
                pct = 24 + int(72 * min(1.0, done_frames / float(est_total)))
                progress(pct, f"{spec['name'].upper()} · {done_frames}/{est_total}")
            else:
                progress(60, f"{spec['name'].upper()} · {done_frames} FRAMES")
            del chunk, outputs
            _lim_gb = vram_cfg.get("limit_gb", 0)
            if ((0 < _lim_gb <= 4) or (args.task == "normal" and 0 < _lim_gb <= 8)) and "torch" in sys.modules:
                try:
                    tmod = sys.modules["torch"]
                    if tmod.cuda.is_available():
                        tmod.cuda.empty_cache()
                except Exception:
                    pass
    finally:
        writer.close()

    if done_frames < 1:
        raise RuntimeError("No frames were processed.")

    progress(100, f"{args.task.upper()} PASS READY")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR:{exc}", file=sys.stderr, flush=True)
        sys.exit(1)
