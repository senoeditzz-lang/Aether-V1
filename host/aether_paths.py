"""Shared Aether Core directory resolution across per-user and machine-wide installs."""

import json
import os
import sys


def _parse_config_file(cfg_path):
    """Load and parse a core_location JSON file if valid."""
    try:
        if cfg_path and os.path.exists(cfg_path):
            with open(cfg_path, "r", encoding="utf-8-sig") as fh:
                data = json.load(fh)
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def _read_install_config():
    """Return parsed core_location.json from extension root or per-user fallback."""
    ext_root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    ext_cfg = _parse_config_file(os.path.join(ext_root, "core_location.json"))
    local_app = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    user_cfg = _parse_config_file(os.path.join(local_app, "Aether", "core_location.json"))
    if ext_cfg.get("coreDir") and user_cfg.get("coreDir"):
        ext_ts = str(ext_cfg.get("installedAt") or "")
        usr_ts = str(user_cfg.get("installedAt") or "")
        return user_cfg if usr_ts > ext_ts else ext_cfg
    return ext_cfg if ext_cfg.get("coreDir") else (user_cfg if user_cfg.get("coreDir") else (ext_cfg or user_cfg))


def get_core_candidates():
    """Return unique ordered candidate roots for the Aether core directory."""
    raw = []
    env_core = os.environ.get("AETHER_CORE_DIR")
    if env_core:
        raw.append(env_core)

    cfg = _read_install_config()
    if cfg.get("coreDir"):
        raw.append(cfg["coreDir"])

    # Prefer the parent of the running Python interpreter (e.g. <Core>/venv/Scripts/python.exe)
    try:
        exe_root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(sys.executable)), "..", ".."))
        raw.append(exe_root)
    except Exception:
        pass

    local_app = os.environ.get("LOCALAPPDATA")
    if local_app:
        raw.append(os.path.join(local_app, "Aether"))

    prog_data = os.environ.get("ProgramData") or os.environ.get("ALLUSERSPROFILE")
    if prog_data:
        raw.append(os.path.join(prog_data, "Aether"))

    home = os.path.expanduser("~")
    if home:
        raw.append(os.path.join(home, "AppData", "Local", "Aether"))
        raw.append(os.path.join(home, ".aether"))

    out = []
    seen = set()
    for entry in raw:
        if not entry:
            continue
        norm = os.path.normpath(entry)
        key = os.path.normcase(norm)
        if key not in seen:
            seen.add(key)
            out.append(norm)
    return out


def find_core_file(*parts, min_size=1):
    """Return the first existing file matching parts inside any core candidate root."""
    for root in get_core_candidates():
        cand = os.path.join(root, *parts)
        try:
            if os.path.exists(cand) and os.path.getsize(cand) >= min_size:
                return cand
        except OSError:
            pass
    return ""


def get_writable_core_dir(*parts):
    """Return the active writable directory for downloaded models, tools, or caches."""
    env_core = os.environ.get("AETHER_CORE_DIR")
    cfg = _read_install_config()
    base = env_core or cfg.get("coreDir") or os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "Aether")
    target = os.path.join(os.path.normpath(base), *parts) if parts else os.path.normpath(base)
    os.makedirs(target, exist_ok=True)
    return target
