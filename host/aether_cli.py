#!/usr/bin/env python3
"""
Aether Unified CLI (`aether`)
- `aether core status|install|reinstall|relocate|update`
- `aether depth ...`
- `aether normal ...`
- `aether rife ...`
- `aether vocal ...`
"""
import argparse
import json
import os
import subprocess
import sys

EXT_HOST_DIR = os.path.dirname(os.path.abspath(__file__))
if EXT_HOST_DIR not in sys.path:
    sys.path.insert(0, EXT_HOST_DIR)

from aether_paths import find_core_file, get_core_candidates, get_writable_core_dir


def _run_py_script(script_name, extra_args):
    script = os.path.join(EXT_HOST_DIR, script_name)
    if not os.path.exists(script):
        core_dir = get_writable_core_dir()
        alt = os.path.join(core_dir, "host", script_name)
        if os.path.exists(alt):
            script = alt
    if not os.path.exists(script):
        print(f"ERROR: Host script not found: {script_name}", file=sys.stderr)
        return 1
    proc = subprocess.run([sys.executable, script] + list(extra_args))
    return proc.returncode


def _run_ps_core(mode, target_dir="", prev_dir="", delete_prev=False):
    ps_script = os.path.join(EXT_HOST_DIR, "install_core.ps1")
    ext_root = os.path.normpath(os.path.join(EXT_HOST_DIR, ".."))
    if not os.path.exists(ps_script):
        print(f"ERROR: install_core.ps1 not found at {ps_script}", file=sys.stderr)
        return 1
    if not target_dir:
        cands = get_core_candidates()
        target_dir = cands[0] if cands else get_writable_core_dir()
    args = [
        "powershell.exe",
        "-NoProfile",
        "-ExecutionPolicy", "Bypass",
        "-File", ps_script,
        "-TargetDir", os.path.normpath(target_dir),
        "-ExtDir", ext_root,
        "-Mode", mode,
    ]
    if prev_dir:
        args += ["-PreviousCoreDir", os.path.normpath(prev_dir)]
    if delete_prev:
        args.append("-DeletePrevious")
    proc = subprocess.run(args)
    return proc.returncode


def cmd_core(args):
    action = args.core_action
    if action == "status":
        cands = get_core_candidates()
        active = cands[0] if cands else ""
        marker_path = os.path.join(active, ".aether_core.json") if active else ""
        marker = {}
        if marker_path and os.path.exists(marker_path):
            try:
                with open(marker_path, "r", encoding="utf-8-sig") as fh:
                    marker = json.load(fh)
            except Exception:
                pass
        info = {
            "activeCore": active,
            "installed": os.path.exists(os.path.join(active, "venv", "Scripts", "python.exe")) if active else False,
            "version": marker.get("version", "unknown"),
            "python": marker.get("python", sys.version.split()[0]),
            "ffmpeg": find_core_file("bin", "ffmpeg.exe", min_size=1000000),
            "cloudflared": find_core_file("bin", "cloudflared.exe", min_size=1000000),
            "rifePro": (
                find_core_file("models", os.path.join("rife", "rife_425", "model.onnx"), min_size=100000)
                or find_core_file("models", "rife49_ens.onnx", min_size=100000)
            ),
            "rifeLite": (
                find_core_file("models", os.path.join("rife", "rife_425_lite", "model.onnx"), min_size=100000)
                or find_core_file("models", "rife_v425lite.onnx", min_size=100000)
            ),
        }
        print(json.dumps(info, indent=2))
        return 0

    if action == "install":
        return _run_ps_core("Install", target_dir=args.dir or "")
    if action == "reinstall":
        return _run_ps_core("Reinstall", target_dir=args.dir or "")
    if action == "update":
        return _run_ps_core("Update", target_dir=args.dir or "")
    if action == "relocate":
        if not args.to:
            print("ERROR: --to <destination_folder> is required for relocate.", file=sys.stderr)
            return 1
        cands = get_core_candidates()
        src = args.dir or (cands[0] if cands else "")
        return _run_ps_core("Relocate", target_dir=args.to, prev_dir=src, delete_prev=True)
    return 1


def main():
    ap = argparse.ArgumentParser(
        prog="aether",
        description="Aether Core CLI — Manage Core and run Depth, Normal, RIFE, and Vocal AI from terminal.",
    )
    sub = ap.add_subparsers(dest="cmd")

    p_core = sub.add_parser("core", help="Manage Aether Core runtime")
    p_core.add_argument("core_action", choices=["status", "install", "reinstall", "relocate", "update"])
    p_core.add_argument("--dir", default="", help="Core directory")
    p_core.add_argument("--to", default="", help="Destination directory for relocate")

    for name, help_txt in [
        ("depth", "Generate AI Depth Map pass (forwards args to depth_normal_ai.py)"),
        ("normal", "Generate AI Normal Map pass (forwards args to depth_normal_ai.py)"),
        ("rife", "Run RIFE AI Frame Interpolation (forwards args to interp_ai.py)"),
        ("roto", "Run Hybrid Smart Roto (forwards args to roto_ai.py)"),
        ("vocal", "Run Vocal / Noise isolation (forwards args to vocal_ai.py)"),
    ]:
        sub.add_parser(name, help=help_txt)

    known, rest = ap.parse_known_args()
    if not known.cmd:
        ap.print_help()
        return 0

    if known.cmd == "core":
        return cmd_core(known)
    if known.cmd == "depth":
        return _run_py_script("depth_normal_ai.py", ["--task", "depth"] + rest)
    if known.cmd == "normal":
        return _run_py_script("depth_normal_ai.py", ["--task", "normal"] + rest)
    if known.cmd == "rife":
        return _run_py_script("interp_ai.py", rest)
    if known.cmd == "roto":
        return _run_py_script("roto_ai.py", rest)
    if known.cmd == "vocal":
        return _run_py_script("vocal_ai.py", rest)
    return 1


if __name__ == "__main__":
    sys.exit(main())
