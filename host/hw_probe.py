"""Hardware & FFmpeg capability probe for Aether Core."""

import json
import os
import re
import shutil
import subprocess
import sys


def _find_ffmpeg():
    here = os.path.dirname(os.path.abspath(__file__))
    core_root = os.path.dirname(here)
    ff = os.path.join(core_root, "bin", "ffmpeg.exe")
    if os.path.isfile(ff):
        return ff
    try:
        if here not in sys.path:
            sys.path.insert(0, here)
        from aether_paths import find_core_file
        found = find_core_file("bin", "ffmpeg.exe", min_size=100000)
        if found:
            return found
    except Exception:
        pass
    which_ff = shutil.which("ffmpeg")
    if which_ff:
        return which_ff
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return ""


def _probe_system_memory_gb():
    try:
        if os.name == "nt":
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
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

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                return round(stat.ullTotalPhys / float(1024 ** 3), 1)
    except Exception:
        pass
    return 16.0


def _probe_gpu_vram_gb():
    vram_gb = 0.0
    gpu_name = ""
    # 1. Try nvidia-smi first (reports exact dedicated VRAM in MiB)
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            stderr=subprocess.DEVNULL,
            timeout=4,
            text=True,
        ).strip()
        if out:
            first = out.splitlines()[0]
            parts = [p.strip() for p in first.split(",")]
            if len(parts) >= 2:
                gpu_name = parts[0]
                mib = float(parts[1])
                vram_gb = round(mib / 1024.0, 2)
                return vram_gb, gpu_name
    except Exception:
        pass

    # 2. Try 64-bit Windows Display Adapter Registry (avoids 32-bit 4GB WMI AdapterRAM cap)
    try:
        ps_reg = (
            "$best = 0; $bestName = ''; "
            "Get-ChildItem 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | ForEach-Object { "
            "$p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue; "
            "$qw = [uint64]($p.'HardwareInformation.qwMemorySize' | ForEach-Object { $_ } | Select-Object -First 1); "
            "if (-not $qw -and $p.'HardwareInformation.MemorySize' -is [byte[]]) { "
            "$b = $p.'HardwareInformation.MemorySize'; if ($b.Length -ge 8) { $qw = [BitConverter]::ToUInt64($b, 0) } elseif ($b.Length -ge 4) { $qw = [BitConverter]::ToUInt32($b, 0) } }; "
            "if ($qw -gt $best) { $best = $qw; $bestName = if ($p.DriverDesc) { [string]$p.DriverDesc } else { [string]$p.'HardwareInformation.AdapterString' } } }; "
            "if ($best -gt 0) { @{ bytes = $best; name = $bestName } | ConvertTo-Json -Compress }"
        )
        out_reg = subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps_reg],
            stderr=subprocess.DEVNULL,
            timeout=5,
            text=True,
        ).strip()
        if out_reg:
            reg_data = json.loads(out_reg)
            best_bytes = int(reg_data.get("bytes") or 0)
            if best_bytes > 0:
                return round(best_bytes / (1024.0 ** 3), 2), str(reg_data.get("name") or "")
    except Exception:
        pass

    # 3. Fallback to PowerShell WMI/CIM Win32_VideoController
    try:
        ps_cmd = (
            "Get-CimInstance Win32_VideoController | "
            "Select-Object Name, AdapterRAM | ConvertTo-Json -Compress"
        )
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps_cmd],
            stderr=subprocess.DEVNULL,
            timeout=6,
            text=True,
        ).strip()
        if out:
            data = json.loads(out)
            items = data if isinstance(data, list) else [data]
            best_bytes = 0
            for item in items:
                ram = int(item.get("AdapterRAM") or 0)
                if ram > best_bytes:
                    best_bytes = ram
                    gpu_name = str(item.get("Name") or "")
            if best_bytes > 0:
                vram_gb = round(best_bytes / (1024.0 ** 3), 2)
    except Exception:
        pass

    return vram_gb, gpu_name


def _test_ffmpeg_encoder(ffmpeg_exe, enc_name):
    if not ffmpeg_exe:
        return False
    try:
        proc = subprocess.run(
            [
                ffmpeg_exe,
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=black:s=256x256:d=0.04:r=25",
                "-c:v",
                enc_name,
                "-f",
                "null",
                "-",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=6,
        )
        return proc.returncode == 0
    except Exception:
        return False


def probe():
    ffmpeg_exe = _find_ffmpeg()
    vram_gb, gpu_name = _probe_gpu_vram_gb()
    ram_gb = _probe_system_memory_gb()
    cpu_threads = os.cpu_count() or 4

    enc_text = ""
    hw_text = ""
    if ffmpeg_exe:
        try:
            enc_text = subprocess.check_output(
                [ffmpeg_exe, "-hide_banner", "-encoders"],
                stderr=subprocess.DEVNULL,
                timeout=5,
                text=True,
            )
        except Exception:
            pass
        try:
            hw_text = subprocess.check_output(
                [ffmpeg_exe, "-hide_banner", "-hwaccels"],
                stderr=subprocess.DEVNULL,
                timeout=5,
                text=True,
            )
        except Exception:
            pass

    nvenc_h264 = ("h264_nvenc" in enc_text) and _test_ffmpeg_encoder(ffmpeg_exe, "h264_nvenc")
    nvenc_hevc = ("hevc_nvenc" in enc_text) and _test_ffmpeg_encoder(ffmpeg_exe, "hevc_nvenc")
    amf = (("h264_amf" in enc_text) and _test_ffmpeg_encoder(ffmpeg_exe, "h264_amf")) or (
        ("hevc_amf" in enc_text) and _test_ffmpeg_encoder(ffmpeg_exe, "hevc_amf")
    )
    qsv = (("h264_qsv" in enc_text) and _test_ffmpeg_encoder(ffmpeg_exe, "h264_qsv")) or (
        ("hevc_qsv" in enc_text) and _test_ffmpeg_encoder(ffmpeg_exe, "hevc_qsv")
    )
    nvdec = bool(("cuda" in hw_text or "cuvid" in hw_text) and (nvenc_h264 or "nvidia" in gpu_name.lower()))

    # Recommended VRAM limit leaving ~2GB headroom for After Effects
    if vram_gb <= 0:
        rec_vram = 4
    elif vram_gb <= 4.5:
        rec_vram = 4
    elif vram_gb <= 6.5:
        rec_vram = 4
    elif vram_gb <= 9.0:
        rec_vram = 6
    elif vram_gb <= 14.0:
        rec_vram = 8
    else:
        rec_vram = 0

    return {
        "gpuName": gpu_name,
        "vramGb": vram_gb,
        "ramGb": ram_gb,
        "cpuThreads": cpu_threads,
        "recommendedVramLimitGb": rec_vram,
        "recommendedFfThreads": max(2, min(8, cpu_threads - 2)) if cpu_threads > 4 else max(2, cpu_threads),
        "decode": {
            "cpu": True,
            "nvdec": nvdec,
        },
        "encode": {
            "x264": True,
            "x265": True,
            "prores": True,
            "nvenc_h264": nvenc_h264,
            "nvenc_hevc": nvenc_hevc,
            "amf": amf,
            "qsv": qsv,
        },
    }


if __name__ == "__main__":
    print(json.dumps(probe()))
