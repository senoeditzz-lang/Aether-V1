"""Unified model registry, on-demand downloader, and ONNX Runtime session factory for Aether Core."""

import importlib
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.request

from aether_paths import find_core_file, get_writable_core_dir

# Prefer IPv4 for PyPI / HuggingFace CDNs when IPv6 routes stall on consumer ISPs (with clean IPv6 fallback)
_ORIG_GETADDRINFO = socket.getaddrinfo


def _aether_ipv4_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
    if family == 0:
        try:
            res = _ORIG_GETADDRINFO(host, port, socket.AF_INET, type, proto, flags)
            if res:
                return res
        except OSError:
            pass
    return _ORIG_GETADDRINFO(host, port, family, type, proto, flags)


socket.getaddrinfo = _aether_ipv4_getaddrinfo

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
        "rife_48_ens": {
            "name": "RIFE 4.8 Ensemble",
            "url": "https://huggingface.co/yuvraj108c/rife-onnx/resolve/main/rife48_ensemble_True_scale_1_sim.onnx",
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
            "url": "https://huggingface.co/yuvraj108c/rife-onnx/resolve/main/rife47_ensemble_True_scale_1_sim.onnx",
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
    "roto": {
        "edgetam_dml": {
            "name": "EdgeTAM Interactive (ONNX)",
            "filename": "edgetam_encoder.onnx",
            "url": "https://huggingface.co/bukuroo/EdgeTAM-ONNX/resolve/main/edgetam_encoder.onnx",
            "data_url": "https://huggingface.co/bukuroo/EdgeTAM-ONNX/resolve/main/edgetam_decoder.onnx",
            "data_filename": "edgetam_decoder.onnx",
            "min_bytes": 5000000,
        },
        "isnet_anime": {
            "name": "ISNet-Anime 1024P",
            "filename": "isnetis.onnx",
            "url": "https://huggingface.co/skytnt/anime-seg/resolve/main/isnetis.onnx",
            "legacy": ["isnetis.onnx"],
            "min_bytes": 50000000,
        },
    },
}

RIFE_ALIASES = {
    "pro": "rife_425",
    "flash": "rife_425_lite",
}

WHISPER_CATALOG = {
    "tiny": {
        "name": "Whisper Tiny (Fast Draft)",
        "repo": "Systran/faster-whisper-tiny",
        "vocab": "vocabulary.txt",
        "min_bin_bytes": 25000000,
    },
    "base": {
        "name": "Whisper Base (Balanced)",
        "repo": "Systran/faster-whisper-base",
        "vocab": "vocabulary.txt",
        "min_bin_bytes": 50000000,
    },
    "small": {
        "name": "Whisper Small (Multi-Lang)",
        "repo": "Systran/faster-whisper-small",
        "vocab": "vocabulary.txt",
        "min_bin_bytes": 150000000,
    },
    "medium": {
        "name": "Whisper Medium (High Acc)",
        "repo": "Systran/faster-whisper-medium",
        "vocab": "vocabulary.txt",
        "min_bin_bytes": 400000000,
    },
    "large-v3-turbo": {
        "name": "Whisper Large-V3 Turbo (Studio)",
        "repo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
        "vocab": "vocabulary.json",
        "preproc": "preprocessor_config.json",
        "min_bin_bytes": 500000000,
    },
}


def _run_pip_stream(pkgs, pip_cache, no_deps=False, base_pct=6, span_pct=14, tag="AI", progress_cb=None):
    pip_args = [
        "pip", "install",
        "--cache-dir", pip_cache,
        "--no-warn-script-location",
        "--progress-bar", "raw",
    ]
    if no_deps:
        pip_args.append("--no-deps")
    pip_args.extend(pkgs)

    bootstrap = (
        "import socket, runpy, sys; "
        "_o=socket.getaddrinfo; "
        "socket.getaddrinfo=lambda h,p,f=0,t=0,pr=0,fl=0: (_o(h,p,socket.AF_INET,t,pr,fl) if f==0 else _o(h,p,f,t,pr,fl)); "
        f"sys.argv={pip_args!r}; "
        "runpy.run_module('pip', run_name='__main__')"
    )
    cmd = [sys.executable, "-u", "-c", bootstrap]

    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="ignore", env=env)
    cur_pkg = "SPEECH ENGINE"
    seen_pkgs = 0
    tail_lines = []
    t_last = time.monotonic()
    b_last = 0
    spd_mbps = 0.0

    for raw_ln in iter(proc.stdout.readline, ""):
        ln = raw_ln.strip()
        if not ln:
            continue
        tail_lines.append(ln)
        if len(tail_lines) > 12:
            tail_lines.pop(0)
        low = ln.lower()

        m_raw = re.match(r"^Progress\s+(\d+)\s+of\s+(\d+)$", ln, re.I)
        if m_raw:
            cur_b = int(m_raw.group(1))
            tot_b = int(m_raw.group(2))
            if tot_b >= 262144:
                now = time.monotonic()
                dt = now - t_last
                if dt >= 0.35 or cur_b >= tot_b:
                    if dt > 0.05 and cur_b >= b_last:
                        inst = ((cur_b - b_last) / 1048576.0) / dt
                        spd_mbps = inst if spd_mbps <= 0 else (0.65 * spd_mbps + 0.35 * inst)
                    t_last = now
                    b_last = cur_b
                    done_mb = cur_b / 1048576.0
                    tot_mb = tot_b / 1048576.0
                    pct = base_pct + int(span_pct * min(1.0, cur_b / float(max(1, tot_b))))
                    if progress_cb:
                        progress_cb(pct, f"DOWNLOADING {cur_pkg} ({done_mb:.1f} / {tot_mb:.1f} MB · {spd_mbps:.1f} MB/s)...")
            continue

        if low.startswith("collecting "):
            pkg_tok = ln.split()[1].split("<")[0].split(">")[0].split("=")[0].strip()
            cur_pkg = pkg_tok.upper()
            seen_pkgs += 1
            pct = base_pct + min(span_pct - 2, seen_pkgs)
            if progress_cb:
                progress_cb(pct, f"DOWNLOADING {cur_pkg} (WHISPER ENGINE)...")
        elif low.startswith("downloading "):
            tokens = ln.split()
            whl_tok = tokens[1] if len(tokens) > 1 else ""
            if whl_tok:
                base_whl = whl_tok.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
                cur_pkg = base_whl.split("-")[0].replace("_", "-").upper()
            t_last = time.monotonic()
            b_last = 0
            spd_mbps = 0.0
            m_sz = re.search(r"\((\d+(?:\.\d+)?\s*(?:kB|MB|GB))\)", ln, re.I)
            sz_str = m_sz.group(1).upper() if m_sz else ""
            pct = base_pct + min(span_pct - 1, seen_pkgs + 1)
            if progress_cb:
                msg = f"DOWNLOADING {cur_pkg} ({sz_str})..." if sz_str else f"DOWNLOADING {cur_pkg}..."
                progress_cb(pct, msg)
        elif low.startswith("installing collected packages"):
            if progress_cb:
                progress_cb(base_pct + span_pct, "INSTALLING WHISPER SPEECH ENGINE...")

    rc = proc.wait()
    if rc != 0:
        err_tail = " | ".join(tail_lines[-4:])
        raise RuntimeError(f"[{tag}] Failed installing Whisper engine (exit {rc}): {err_tail}")


def ensure_faster_whisper(tag="TEXT AI", progress_cb=None):
    """
    Install faster-whisper deps safely WITHOUT overwriting onnxruntime-directml!
    Standard `pip install faster-whisper` pulls CPU `onnxruntime` and breaks DirectML GPU across RIFE/Depth/Roto.
    """
    try:
        return importlib.import_module("faster_whisper")
    except ImportError:
        pass

    pip_cache = get_writable_core_dir("cache", "pip")
    os.makedirs(pip_cache, exist_ok=True)
    if progress_cb:
        progress_cb(4, "DOWNLOADING WHISPER ENGINE PACKAGES...")

    # Pass 1: runtime dependencies (intentionally excludes plain `onnxruntime`; Core already has `onnxruntime-directml`)
    deps = ["ctranslate2>=4.0,<5", "huggingface-hub>=0.21", "tokenizers>=0.13,<1", "av>=11", "tqdm"]
    _run_pip_stream(deps, pip_cache, no_deps=False, base_pct=4, span_pct=10, tag=tag, progress_cb=progress_cb)
    # Pass 2: faster-whisper itself with --no-deps so onnxruntime-directml stays untouched
    _run_pip_stream(["faster-whisper>=1.0"], pip_cache, no_deps=True, base_pct=14, span_pct=4, tag=tag, progress_cb=progress_cb)

    importlib.invalidate_caches()
    return importlib.import_module("faster_whisper")


def ensure_whisper_model(model_id, progress_cb=None):
    """Download Whisper CTranslate2 model files into <Core>/models/whisper/<model_id>/ with live MB/s telemetry."""
    if model_id not in WHISPER_CATALOG:
        raise KeyError(f"Unknown Whisper model '{model_id}'.")
    spec = WHISPER_CATALOG[model_id]
    model_dir = get_writable_core_dir("models", "whisper", model_id)
    os.makedirs(model_dir, exist_ok=True)

    req_files = ["config.json", "tokenizer.json", spec["vocab"]]
    if spec.get("preproc"):
        req_files.append(spec["preproc"])
    bin_path = os.path.join(model_dir, "model.bin")
    ready_file = os.path.join(model_dir, ".ready.json")
    min_bin = int(spec.get("min_bin_bytes", 20000000))

    meta_ok = all(os.path.isfile(os.path.join(model_dir, f)) and os.path.getsize(os.path.join(model_dir, f)) > 2 for f in req_files)
    if meta_ok and os.path.isfile(bin_path) and os.path.getsize(bin_path) >= min_bin:
        if not os.path.isfile(ready_file):
            with open(ready_file, "w", encoding="utf-8") as rfh:
                json.dump({"id": model_id, "ready": True}, rfh)
        return model_dir

    repo = spec["repo"]
    for mf in req_files:
        dst_m = os.path.join(model_dir, mf)
        if not (os.path.isfile(dst_m) and os.path.getsize(dst_m) > 2):
            url_m = f"https://huggingface.co/{repo}/resolve/main/{mf}"
            _download_atomic(url_m, dst_m, 2, f"{spec['name']} ({mf})", progress_cb=None)

    if not (os.path.isfile(bin_path) and os.path.getsize(bin_path) >= min_bin):
        url_bin = f"https://huggingface.co/{repo}/resolve/main/model.bin"
        _download_atomic(url_bin, bin_path, min_bin, spec["name"], progress_cb=progress_cb)

    with open(ready_file, "w", encoding="utf-8") as rfh:
        json.dump({"id": model_id, "ready": True}, rfh)
    return model_dir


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


def _has_nvidia_gpu():
    smi = shutil.which("nvidia-smi")
    if not smi:
        return False
    try:
        return subprocess.run([smi, "-L"], capture_output=True, timeout=3, check=False).returncode == 0
    except Exception:
        return False


def ensure_onnxruntime(tag="AI"):
    """Install/restore GPU ONNX Runtime (CUDA on NVIDIA when missing, else DirectML) into Core venv."""
    try:
        ort = importlib.import_module("onnxruntime")
        if os.name != "nt" or "DmlExecutionProvider" in set(ort.get_available_providers()) or "CUDAExecutionProvider" in set(ort.get_available_providers()):
            return ort
    except ImportError:
        pass

    pkgs_to_try = ["onnxruntime-gpu==1.24.4", "onnxruntime-directml==1.24.4"] if (os.name == "nt" and _has_nvidia_gpu()) else ["onnxruntime-directml==1.24.4"]
    last_rc = 1
    for pkg in pkgs_to_try:
        print(f"[{tag}] Ensuring ONNX Runtime ({pkg}) for Core...", flush=True)
        cmd = [
            sys.executable,
            "-m",
            "pip",
            "install",
            "--force-reinstall",
            "--no-cache-dir",
            "--no-warn-script-location",
            pkg,
        ]
        proc = subprocess.run(cmd, check=False)
        last_rc = proc.returncode
        if last_rc == 0:
            importlib.invalidate_caches()
            return importlib.import_module("onnxruntime")
    raise RuntimeError(f"[{tag}] Failed to install ONNX Runtime (exit {last_rc}).")


def _download_atomic(url, dst_path, min_bytes, label, progress_cb=None):
    os.makedirs(os.path.dirname(dst_path), exist_ok=True)
    tmp = dst_path + ".part"
    if os.path.exists(tmp):
        try:
            os.remove(tmp)
        except OSError:
            pass

    urls = [url]
    if "huggingface.co/" in url:
        urls.append(url.replace("huggingface.co/", "hf-mirror.com/"))

    last_err = None
    for try_url in urls:
        try:
            req = urllib.request.Request(try_url, headers={"User-Agent": "Aether-Core/2.0"})
            with urllib.request.urlopen(req, timeout=180) as resp, open(tmp, "wb") as out:
                total = int(resp.headers.get("Content-Length") or 0)
                done = 0
                t_start = time.monotonic()
                t_last = t_start
                bytes_last = 0
                spd_mbps = 0.0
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
                        tot_mb = (total / 1048576.0) if total > 0 else 0.0
                        pct = int(done * 100 / total) if total > 0 else 50
                        msg = (
                            f"DOWNLOADING {label.upper()} ({done_mb:.1f} / {tot_mb:.1f} MB · {spd_mbps:.1f} MB/s)..."
                            if total > 0
                            else f"DOWNLOADING {label.upper()} ({done_mb:.1f} MB · {spd_mbps:.1f} MB/s)..."
                        )
                        if progress_cb:
                            progress_cb(pct, msg)
                        else:
                            print(f"[{label}] {msg}", flush=True)

            if os.path.isfile(tmp) and os.path.getsize(tmp) >= min_bytes:
                os.replace(tmp, dst_path)
                return
            last_err = RuntimeError(f"Downloaded {label} is incomplete.")
        except Exception as exc:
            last_err = exc
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass
    raise RuntimeError(f"Failed downloading {label}: {last_err}")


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
    onnx_path = os.path.join(model_dir, spec.get("filename") or "model.onnx")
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


def get_hardware_profile():
    """Return adaptive runtime limits (CPU threads, system RAM, VRAM limit) without throttling high-end rigs."""
    try:
        vram_gb = int(os.environ.get("AETHER_VRAM_LIMIT_GB", "8") or "8")
    except ValueError:
        vram_gb = 8
    try:
        cpu_threads = int(os.environ.get("AETHER_CPU_THREADS", "0") or "0")
    except ValueError:
        cpu_threads = 0
    if cpu_threads <= 0:
        cpu_threads = os.cpu_count() or 4

    ram_gb = 0.0
    try:
        ram_gb = float(os.environ.get("AETHER_RAM_GB", "0") or "0")
    except ValueError:
        ram_gb = 0.0
    if ram_gb <= 0 and os.name == "nt":
        try:
            import ctypes

            class _MEMSTAT(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            st = _MEMSTAT()
            st.dwLength = ctypes.sizeof(_MEMSTAT)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
                ram_gb = st.ullTotalPhys / float(1024 ** 3)
        except Exception:
            pass
    if ram_gb <= 0:
        ram_gb = 16.0

    # Leave 2 threads free for After Effects / OS responsiveness on 4-10 thread CPUs; allow 8+ on HEDT
    ff_threads = max(2, min(8, cpu_threads - 2)) if cpu_threads <= 10 else min(12, cpu_threads - 4)
    ort_threads = max(2, min(6, cpu_threads - 2)) if cpu_threads <= 8 else min(8, cpu_threads - 2)
    return {
        "vram_gb": vram_gb,
        "cpu_threads": cpu_threads,
        "ram_gb": round(ram_gb, 1),
        "ff_threads": ff_threads,
        "ort_threads": ort_threads,
        "is_low_vram": (0 < vram_gb <= 4),
        "is_low_ram": (ram_gb <= 18.0),
    }


def _register_cuda_dlls(ort=None):
    """Add PyTorch/NVIDIA CUDA DLL folders to Windows DLL search path so CUDAExecutionProvider loads cleanly."""
    if os.name != "nt":
        return
    added = []
    try:
        import sysconfig
        sp = sysconfig.get_paths().get("purelib") or ""
        if sp and os.path.isdir(sp):
            torch_lib = os.path.join(sp, "torch", "lib")
            if os.path.isdir(torch_lib):
                added.append(torch_lib)
            nv_root = os.path.join(sp, "nvidia")
            if os.path.isdir(nv_root):
                for sub in os.listdir(nv_root):
                    bdir = os.path.join(nv_root, sub, "bin")
                    if os.path.isdir(bdir):
                        added.append(bdir)
    except Exception:
        pass
    for d in added:
        try:
            os.add_dll_directory(d)
        except Exception:
            pass
        if d not in os.environ.get("PATH", ""):
            os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
    if ort is not None and hasattr(ort, "preload_dlls"):
        try:
            ort.preload_dlls()
        except Exception:
            pass


def create_onnx_session(model_path, tag="AI"):
    """Create an ONNX Runtime InferenceSession using GPU-first providers & adaptive HW profile."""
    ort = ensure_onnxruntime(tag)
    ort.set_default_logger_severity(3)
    _register_cuda_dlls(ort)
    hw = get_hardware_profile()
    vram_gb = hw["vram_gb"]

    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    so.enable_mem_pattern = (vram_gb == 0 or vram_gb >= 8)
    so.execution_mode = ort.ExecutionMode.ORT_PARALLEL if (vram_gb == 0 or vram_gb >= 8) else ort.ExecutionMode.ORT_SEQUENTIAL
    so.intra_op_num_threads = hw["ort_threads"]
    so.inter_op_num_threads = 1 if hw["is_low_vram"] else 2

    avail = set(ort.get_available_providers())
    providers = []
    if "CUDAExecutionProvider" in avail:
        cuda_opts = {"device_id": 0, "arena_extend_strategy": "kSameAsRequested"}
        if hw["is_low_vram"]:
            cuda_opts["cudnn_conv_algo_search"] = "HEURISTIC"
        providers.append(("CUDAExecutionProvider", cuda_opts))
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
                    if fn.endswith((".onnx", ".safetensors", ".pth", ".pt")) or fn == "model.bin":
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
