"""Unified model registry, on-demand downloader, and ONNX Runtime session factory for Aether Core."""

import importlib
import json
import os
import shutil
import subprocess
import sys
import urllib.request

from aether_paths import find_core_file, get_writable_core_dir

MODEL_CATALOG = {
    "rife": {
        "rife_425_heavy": {
            "name": "RIFE 4.25 Heavy",
            "url": "https://huggingface.co/yuvraj108c/rife-onnx/resolve/main/rife49_ensemble_True_scale_1_sim.onnx",
            "legacy": ["rife49_ens.onnx"],
            "min_bytes": 100000,
        },
        "rife_425": {
            "name": "RIFE 4.25",
            "url": "https://huggingface.co/yuvraj108c/rife-onnx/resolve/main/rife49_ensemble_True_scale_1_sim.onnx",
            "legacy": ["rife49_ens.onnx"],
            "min_bytes": 100000,
        },
        "rife_422": {
            "name": "RIFE 4.22",
            "url": "https://huggingface.co/yuvraj108c/rife-onnx/resolve/main/rife49_ensemble_True_scale_1_sim.onnx",
            "legacy": ["rife49_ens.onnx"],
            "min_bytes": 100000,
        },
        "rife_47_elexor": {
            "name": "RIFE 4.7 Elexor",
            "url": "https://huggingface.co/yuvraj108c/rife-onnx/resolve/main/rife49_ensemble_True_scale_1_sim.onnx",
            "legacy": ["rife49_ens.onnx"],
            "min_bytes": 100000,
        },
        "distil_drba": {
            "name": "Distil DRBA",
            "url": "https://huggingface.co/yuvraj108c/rife-onnx/resolve/main/rife49_ensemble_True_scale_1_sim.onnx",
            "legacy": ["rife49_ens.onnx"],
            "min_bytes": 100000,
        },
        "distil_drba_lite": {
            "name": "Distil DRBA Lite",
            "url": "https://huggingface.co/t9749/rife-4.25-lite-onnx/resolve/main/rife_v425lite.onnx",
            "legacy": ["rife_v425lite.onnx"],
            "min_bytes": 100000,
        },
        "rife_425_lite": {
            "name": "RIFE 4.25 Lite",
            "url": "https://huggingface.co/t9749/rife-4.25-lite-onnx/resolve/main/rife_v425lite.onnx",
            "legacy": ["rife_v425lite.onnx"],
            "min_bytes": 100000,
        },
        "rife_46": {
            "name": "RIFE 4.6",
            "url": "https://huggingface.co/t9749/rife-4.25-lite-onnx/resolve/main/rife_v425lite.onnx",
            "legacy": ["rife_v425lite.onnx"],
            "min_bytes": 100000,
        },
    },
    "depth": {
        "da_v2_small": {
            "name": "Depth Anything V2 Small",
            "url_fp16": "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_fp16.onnx",
            "url": "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model.onnx",
            "min_bytes": 1000000,
        },
        "da_v2_base": {
            "name": "Depth Anything V2 Base",
            "url_fp16": "https://huggingface.co/onnx-community/depth-anything-v2-base/resolve/main/onnx/model_fp16.onnx",
            "url": "https://huggingface.co/onnx-community/depth-anything-v2-base/resolve/main/onnx/model.onnx",
            "min_bytes": 1000000,
        },
        "da_v2_large": {
            "name": "Depth Anything V2 Large",
            "url_fp16": "https://huggingface.co/onnx-community/depth-anything-v2-large/resolve/main/onnx/model_fp16.onnx",
            "url": "https://huggingface.co/onnx-community/depth-anything-v2-large/resolve/main/onnx/model.onnx",
            "min_bytes": 1000000,
        },
        "metric3d_small": {
            "name": "Metric3D ViT-Small",
            "url_fp16": "https://huggingface.co/onnx-community/metric3d-vit-small/resolve/main/onnx/model_fp16.onnx",
            "url": "https://huggingface.co/onnx-community/metric3d-vit-small/resolve/main/onnx/model.onnx",
            "min_bytes": 1000000,
        },
        "metric3d_large": {
            "name": "Metric3D ViT-Large",
            "url_fp16": "https://huggingface.co/onnx-community/metric3d-vit-large/resolve/main/onnx/model_fp16.onnx",
            "url": "https://huggingface.co/onnx-community/metric3d-vit-large/resolve/main/onnx/model.onnx",
            "min_bytes": 1000000,
        },
        "vda_small_onnx": {
            "name": "Video Depth Anything Small (ONNX)",
            "url": "https://huggingface.co/looplj/video-depth-anything-small-onnx/resolve/main/video-depth-anything-small-dynamic-fp32.onnx",
            "min_bytes": 1000000,
        },
        "da3_small_onnx": {
            "name": "Depth Anything 3 Small (ONNX)",
            "url": "https://huggingface.co/SpatialHub/depth-anything-3-onnx/resolve/main/da3_small.onnx",
            "data_url": "https://huggingface.co/SpatialHub/depth-anything-3-onnx/resolve/main/da3_small.onnx.data",
            "data_filename": "da3_small.onnx.data",
            "min_bytes": 10000,
        },
        "da3_base_onnx": {
            "name": "Depth Anything 3 Base (ONNX)",
            "url": "https://huggingface.co/SpatialHub/depth-anything-3-onnx/resolve/main/da3_base.onnx",
            "data_url": "https://huggingface.co/SpatialHub/depth-anything-3-onnx/resolve/main/da3_base.onnx.data",
            "data_filename": "da3_base.onnx.data",
            "min_bytes": 10000,
        },
        "da3mono_large_onnx": {
            "name": "Depth Anything 3 Mono-Large (ONNX)",
            "url": "https://huggingface.co/SpatialHub/depth-anything-3-onnx/resolve/main/da3mono_large.onnx",
            "data_url": "https://huggingface.co/SpatialHub/depth-anything-3-onnx/resolve/main/da3mono_large.onnx.data",
            "data_filename": "da3mono_large.onnx.data",
            "min_bytes": 10000,
        },
        "moge2_base_onnx": {
            "name": "MoGe-2 Base (ONNX)",
            "url": "https://huggingface.co/Ruicheng/moge-2-vitb-normal-onnx/resolve/main/model.onnx",
            "min_bytes": 1000000,
        },
    },
    "normal": {
        "moge2_base_onnx_nrm": {
            "name": "MoGe-2 Base (ONNX Normals)",
            "url": "https://huggingface.co/Ruicheng/moge-2-vitb-normal-onnx/resolve/main/model.onnx",
            "min_bytes": 1000000,
        },
        "da_v2_small_nrm": {
            "name": "Depth-to-Normal (DA-V2 Small)",
            "url_fp16": "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_fp16.onnx",
            "url": "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model.onnx",
            "min_bytes": 1000000,
        },
        "da_v2_base_nrm": {
            "name": "Depth-to-Normal (DA-V2 Base)",
            "url_fp16": "https://huggingface.co/onnx-community/depth-anything-v2-base/resolve/main/onnx/model_fp16.onnx",
            "url": "https://huggingface.co/onnx-community/depth-anything-v2-base/resolve/main/onnx/model.onnx",
            "min_bytes": 1000000,
        },
        "da_v2_large_nrm": {
            "name": "Depth-to-Normal (DA-V2 Large)",
            "url_fp16": "https://huggingface.co/onnx-community/depth-anything-v2-large/resolve/main/onnx/model_fp16.onnx",
            "url": "https://huggingface.co/onnx-community/depth-anything-v2-large/resolve/main/onnx/model.onnx",
            "min_bytes": 1000000,
        },
        "metric3d_small_nrm": {
            "name": "Metric3D ViT-Small (Normals)",
            "url_fp16": "https://huggingface.co/onnx-community/metric3d-vit-small/resolve/main/onnx/model_fp16.onnx",
            "url": "https://huggingface.co/onnx-community/metric3d-vit-small/resolve/main/onnx/model.onnx",
            "min_bytes": 1000000,
        },
        "metric3d_large_nrm": {
            "name": "Metric3D ViT-Large (Normals)",
            "url_fp16": "https://huggingface.co/onnx-community/metric3d-vit-large/resolve/main/onnx/model_fp16.onnx",
            "url": "https://huggingface.co/onnx-community/metric3d-vit-large/resolve/main/onnx/model.onnx",
            "min_bytes": 1000000,
        },
    },
    "audio": {
        "kim_vocal_2": {
            "name": "Kim Vocal 2",
            "url": "https://huggingface.co/Politrees/UVR_resources/resolve/495f5b4625eb092fe1fbe336f0b67c847566e52e/MDXNet_models/Kim_Vocal_2.onnx",
            "legacy": ["Kim_Vocal_2.onnx"],
            "min_bytes": 100000,
        },
        "nsnet2": {
            "name": "NSNet2 Denoiser",
            "url": "https://raw.githubusercontent.com/NeonGeckoCom/nsnet2-denoiser/main/nsnet2_denoiser/nsnet2-20ms-48k-baseline.onnx",
            "legacy": ["nsnet2-20ms-48k-baseline.onnx"],
            "min_bytes": 100000,
        },
    },
}

RIFE_ALIASES = {
    "pro": "rife_425",
    "flash": "rife_425_lite",
}


def get_ffmpeg_exe():
    """Return Core's bin/ffmpeg.exe first, falling back to PATH or imageio_ffmpeg."""
    ff = find_core_file("bin", "ffmpeg.exe", min_size=100000)
    if ff:
        return ff
    which_ff = shutil.which("ffmpeg")
    if which_ff:
        return which_ff
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def ensure_onnxruntime(tag="AI"):
    """Install onnxruntime-directml once into Core venv if missing, then import onnxruntime."""
    try:
        return importlib.import_module("onnxruntime")
    except ImportError:
        pass

    print(f"[{tag}] Installing ONNX Runtime (DirectML) once for Core...", flush=True)
    cmd = [
        sys.executable,
        "-m",
        "pip",
        "install",
        "--no-cache-dir",
        "--no-warn-script-location",
        "onnxruntime-directml",
    ]
    proc = subprocess.run(cmd, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"[{tag}] Failed to install onnxruntime-directml (exit {proc.returncode}).")
    importlib.invalidate_caches()
    return importlib.import_module("onnxruntime")


def _download_atomic(url, dst_path, min_bytes, label, progress_cb=None):
    os.makedirs(os.path.dirname(dst_path), exist_ok=True)
    tmp = dst_path + ".part"
    if os.path.exists(tmp):
        try:
            os.remove(tmp)
        except OSError:
            pass

    req = urllib.request.Request(url, headers={"User-Agent": "Aether-Core/2.0"})
    with urllib.request.urlopen(req, timeout=180) as resp, open(tmp, "wb") as out:
        total = int(resp.headers.get("Content-Length") or 0)
        done = 0
        last_pct = -10
        while True:
            chunk = resp.read(262144)
            if not chunk:
                break
            out.write(chunk)
            done += len(chunk)
            if total > 0:
                pct = int(done * 100 / total)
                if pct >= last_pct + 10 or pct == 100:
                    last_pct = pct
                    if progress_cb:
                        progress_cb(pct, f"DOWNLOADING {label.upper()} ({pct}%)...")
                    else:
                        print(f"[{label}] {pct}%", flush=True)

    if not os.path.isfile(tmp) or os.path.getsize(tmp) < min_bytes:
        raise RuntimeError(f"Downloaded {label} is incomplete.")
    os.replace(tmp, dst_path)


def ensure_model(task, model_id, progress_cb=None):
    """Ensure <Core>/models/<task>/<model_id>/model.onnx + .ready.json exist and return model.onnx path."""
    if task == "rife":
        model_id = RIFE_ALIASES.get(model_id, model_id)
    task_map = MODEL_CATALOG.get(task)
    if not task_map or model_id not in task_map:
        raise KeyError(f"Unknown model '{model_id}' for task '{task}'.")

    spec = task_map[model_id]
    min_bytes = int(spec.get("min_bytes", 100000))
    precision = (os.environ.get("AETHER_AI_PRECISION", "fp16") or "fp16").lower()

    model_dir = get_writable_core_dir("models", task, model_id)
    os.makedirs(model_dir, exist_ok=True)
    onnx_path = os.path.join(model_dir, "model.onnx")
    ready_file = os.path.join(model_dir, ".ready.json")

    data_url = spec.get("data_url")
    data_name = spec.get("data_filename")
    data_ok = True
    if data_url and data_name:
        data_path = os.path.join(model_dir, data_name)
        data_ok = os.path.isfile(data_path) and os.path.getsize(data_path) >= 1000000

    if os.path.isfile(onnx_path) and os.path.getsize(onnx_path) >= min_bytes and data_ok:
        if not os.path.isfile(ready_file):
            with open(ready_file, "w", encoding="utf-8") as fh:
                json.dump({"id": model_id, "task": task, "precision": precision, "deps_ok": True}, fh)
        return onnx_path

    # Migrate legacy loose model files if present in <Core>/models/
    for legacy_name in spec.get("legacy", []):
        legacy_path = find_core_file("models", legacy_name, min_size=min_bytes)
        if legacy_path and os.path.isfile(legacy_path):
            shutil.copy2(legacy_path, onnx_path)
            with open(ready_file, "w", encoding="utf-8") as fh:
                json.dump({"id": model_id, "task": task, "precision": precision, "deps_ok": True}, fh)
            return onnx_path

    dl_url = spec.get("url_fp16") if (precision == "fp16" and spec.get("url_fp16")) else spec["url"]
    if progress_cb:
        progress_cb(4, f"DOWNLOADING {spec['name'].upper()}...")
    try:
        _download_atomic(dl_url, onnx_path, min_bytes, spec["name"], progress_cb=progress_cb)
    except Exception:
        if dl_url != spec["url"]:
            _download_atomic(spec["url"], onnx_path, min_bytes, spec["name"], progress_cb=progress_cb)
        else:
            raise

    if data_url and data_name:
        data_path = os.path.join(model_dir, data_name)
        if not (os.path.isfile(data_path) and os.path.getsize(data_path) >= 1000000):
            _download_atomic(data_url, data_path, 1000000, spec["name"] + " Weights", progress_cb=progress_cb)

    with open(ready_file, "w", encoding="utf-8") as fh:
        json.dump({"id": model_id, "task": task, "precision": precision, "deps_ok": True}, fh)
    return onnx_path


def create_onnx_session(model_path, tag="AI"):
    """Create an ONNX Runtime InferenceSession using GPU-first providers & VRAM Limit settings."""
    ort = ensure_onnxruntime(tag)
    ort.set_default_logger_severity(3)
    try:
        vram_gb = int(os.environ.get("AETHER_VRAM_LIMIT_GB", "8") or "8")
    except ValueError:
        vram_gb = 8

    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    so.enable_mem_pattern = (vram_gb == 0 or vram_gb >= 8)
    so.execution_mode = ort.ExecutionMode.ORT_PARALLEL if vram_gb == 0 else ort.ExecutionMode.ORT_SEQUENTIAL

    avail = set(ort.get_available_providers())
    providers = []
    if "CUDAExecutionProvider" in avail:
        providers.append("CUDAExecutionProvider")
    if "DmlExecutionProvider" in avail:
        providers.append(("DmlExecutionProvider", {"device_id": 0}))
    if not providers:
        # CPU + RAM only when no GPU provider is available
        providers.append("CPUExecutionProvider")

    try:
        return ort.InferenceSession(model_path, sess_options=so, providers=providers), ort
    except Exception:
        so_basic = ort.SessionOptions()
        so_basic.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
        so_basic.enable_mem_pattern = so.enable_mem_pattern
        so_basic.execution_mode = so.execution_mode
        return ort.InferenceSession(model_path, sess_options=so_basic, providers=providers), ort


def get_cache_stats():
    models_root = get_writable_core_dir("models")
    total_bytes = 0
    count = 0
    if os.path.isdir(models_root):
        for root, _, files in os.walk(models_root):
            for fn in files:
                fp = os.path.join(root, fn)
                try:
                    total_bytes += os.path.getsize(fp)
                    if fn.endswith(".onnx"):
                        count += 1
                except OSError:
                    pass
    return {"modelsDir": models_root, "bytes": total_bytes, "mb": round(total_bytes / (1024.0 * 1024.0), 1), "count": count}


def clear_model_cache():
    models_root = get_writable_core_dir("models")
    if os.path.isdir(models_root):
        for entry in os.listdir(models_root):
            p = os.path.join(models_root, entry)
            try:
                if os.path.isdir(p):
                    shutil.rmtree(p, ignore_errors=True)
                else:
                    os.remove(p)
            except OSError:
                pass
    os.makedirs(models_root, exist_ok=True)
    return get_cache_stats()


def delete_model(task, model_id):
    if not task or not model_id:
        raise ValueError("Missing task or model_id")
    safe_task = os.path.basename(str(task).strip())
    safe_id = os.path.basename(str(model_id).strip())
    if safe_task == "rife":
        safe_id = RIFE_ALIASES.get(safe_id, safe_id)
    models_root = get_writable_core_dir("models")
    target_dir = os.path.join(models_root, safe_task, safe_id)
    if os.path.isdir(target_dir):
        shutil.rmtree(target_dir, ignore_errors=True)
    # Also remove legacy loose file if present
    spec = MODEL_CATALOG.get(safe_task, {}).get(safe_id, {})
    for leg in spec.get("legacy", []):
        lp = os.path.join(models_root, leg)
        if os.path.isfile(lp):
            try:
                os.remove(lp)
            except OSError:
                pass
    return get_cache_stats()


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "stats"
    if cmd == "clear":
        print(json.dumps(clear_model_cache()))
    elif cmd == "delete" and len(sys.argv) >= 4:
        print(json.dumps(delete_model(sys.argv[2], sys.argv[3])))
    else:
        print(json.dumps(get_cache_stats()))
