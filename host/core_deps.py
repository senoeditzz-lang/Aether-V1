"""Shared on-demand runtime & model helpers for Aether AI host scripts."""

import importlib
import os
import shutil
import subprocess
import sys
import urllib.request

from aether_paths import find_core_file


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
    """Import onnxruntime, installing onnxruntime-directml on-demand if missing."""
    try:
        return importlib.import_module("onnxruntime")
    except ImportError:
        pass

    print(f"[{tag}] Installing ONNX helper pack (onnxruntime-directml)...", flush=True)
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


def ensure_model_file(models_dir, filename, url, min_bytes=100000, label=""):
    """Ensure an ONNX model exists in models_dir, downloading it on-demand if missing."""
    os.makedirs(models_dir, exist_ok=True)
    dst = os.path.join(models_dir, filename)
    if os.path.isfile(dst) and os.path.getsize(dst) >= min_bytes:
        return dst

    tag = label or filename
    tmp = dst + ".part"
    if os.path.exists(tmp):
        try:
            os.remove(tmp)
        except OSError:
            pass

    print(f"[{tag}] Downloading model {filename} on-demand...", flush=True)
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
                if pct >= last_pct + 20 or pct == 100:
                    last_pct = pct
                    print(f"[{tag}] {filename}: {pct}%", flush=True)

    if not os.path.isfile(tmp) or os.path.getsize(tmp) < min_bytes:
        raise RuntimeError(f"[{tag}] Downloaded model {filename} is incomplete.")
    os.replace(tmp, dst)
    return dst
