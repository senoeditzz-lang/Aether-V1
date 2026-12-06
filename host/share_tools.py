#!/usr/bin/env python3
"""
Aether Share Packager, SHA-256 Verifier & Zero-DB Tunnel Provisioner
- Streams AE projects + footage + Aether temp assets into a single bundle (.zip)
  using STORE for already-compressed media and DEFLATE for .aep / manifest metadata.
- Extracts bundles safely with Zip-Slip guards and per-file SHA-256 verification,
  returning resolved relink descriptors for ExtendScript.
- Downloads official cloudflared binary on demand for Zero-DB Internet Quick Tunnels.
"""
import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
import time
import urllib.request
import zipfile

from aether_paths import find_core_file, get_writable_core_dir

CHUNK = 1024 * 1024
CLOUDFLARED_WIN_URL = (
    "https://github.com/cloudflare/cloudflared/releases/latest/download/"
    "cloudflared-windows-amd64.exe"
)
DEFLATE_EXTS = {
    ".aep", ".aepx", ".json", ".txt", ".ffx", ".jsx", ".js", ".xml", ".csv", ".srt", ".ass"
}


def emit(line):
    sys.stdout.write(str(line) + "\n")
    sys.stdout.flush()


def emit_progress(pct, label):
    p = max(0, min(100, int(round(pct))))
    emit(f"PROGRESS {p} {label}")


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            buf = f.read(CHUNK)
            if not buf:
                break
            h.update(buf)
    return h.hexdigest()


def safe_rel_segment(text, fallback="item"):
    clean = "".join(c if (c.isalnum() or c in "._- ") else "_" for c in str(text or "")).strip(" .")
    return clean or fallback


def unique_arc_path(desired, used):
    norm = desired.replace("\\", "/").lstrip("/")
    if norm.lower() not in used:
        used.add(norm.lower())
        return norm
    root, ext = os.path.splitext(norm)
    n = 2
    while f"{root}_{n}{ext}".lower() in used:
        n += 1
    out = f"{root}_{n}{ext}"
    used.add(out.lower())
    return out


def compression_for(path):
    ext = os.path.splitext(path)[1].lower()
    return zipfile.ZIP_DEFLATED if ext in DEFLATE_EXTS else zipfile.ZIP_STORED


def bundle_project(spec_path):
    with open(spec_path, "r", encoding="utf-8-sig") as f:
        spec = json.load(f)

    out_zip = os.path.abspath(spec["out_zip"])
    os.makedirs(os.path.dirname(out_zip), exist_ok=True)
    tmp_zip = out_zip + ".part"

    aep_path = spec.get("aep_path") or ""
    aep_name = spec.get("aep_name") or (os.path.basename(aep_path) if aep_path else "SharedProject.aep")
    items = spec.get("items") or []
    sender_name = spec.get("sender_name") or "Aether User"

    # Build deduplicated file map: canonical src_path -> { arcPath, size }
    used_arcs = {"manifest.json"}
    src_to_arc = {}
    file_entries = []  # (src_path, arc_path, size)
    manifest_items = []

    emit_progress(2, "Scanning project assets...")

    aep_arc = ""
    aep_sha = ""
    aep_size = 0
    if aep_path and os.path.isfile(aep_path):
        canon_aep = os.path.normcase(os.path.abspath(aep_path))
        aep_arc = unique_arc_path("project/" + safe_rel_segment(aep_name, "project.aep"), used_arcs)
        sz = os.path.getsize(aep_path)
        src_to_arc[canon_aep] = aep_arc
        file_entries.append((aep_path, aep_arc, sz))
        aep_size = sz

    for idx, it in enumerate(items):
        abs_path = it.get("absPath") or ""
        if not abs_path or not os.path.exists(abs_path):
            continue

        cat = safe_rel_segment(it.get("category") or "Footage", "Footage")
        is_seq = bool(it.get("isSeq"))
        ae_id = it.get("id")
        ae_name = it.get("name") or os.path.basename(abs_path)

        if is_seq and os.path.isdir(it.get("seqDir") or os.path.dirname(abs_path)):
            seq_dir = it.get("seqDir") or os.path.dirname(abs_path)
            seq_folder_name = safe_rel_segment(os.path.basename(seq_dir), f"Seq_{idx + 1}")
            first_name = os.path.basename(abs_path)
            first_arc = ""
            seq_arcs = []
            try:
                names = sorted(os.listdir(seq_dir))
            except OSError:
                names = []
            for fname in names:
                fpath = os.path.join(seq_dir, fname)
                if not os.path.isfile(fpath):
                    continue
                canon = os.path.normcase(os.path.abspath(fpath))
                if canon in src_to_arc:
                    arc = src_to_arc[canon]
                else:
                    arc = unique_arc_path(f"footage/Sequences/{seq_folder_name}/{safe_rel_segment(fname, 'frame')}", used_arcs)
                    src_to_arc[canon] = arc
                    file_entries.append((fpath, arc, os.path.getsize(fpath)))
                seq_arcs.append(arc)
                if fname == first_name:
                    first_arc = arc
            if not first_arc and seq_arcs:
                first_arc = seq_arcs[0]
            if first_arc:
                manifest_items.append({
                    "id": ae_id,
                    "name": ae_name,
                    "category": cat,
                    "isSeq": True,
                    "relZipPath": first_arc,
                    "seqCount": len(seq_arcs),
                    "srcBasename": first_name,
                })
        elif os.path.isfile(abs_path):
            canon = os.path.normcase(os.path.abspath(abs_path))
            if canon in src_to_arc:
                arc = src_to_arc[canon]
            else:
                bname = safe_rel_segment(os.path.basename(abs_path), f"asset_{idx + 1}")
                arc = unique_arc_path(f"footage/{cat}/{bname}", used_arcs)
                src_to_arc[canon] = arc
                file_entries.append((abs_path, arc, os.path.getsize(abs_path)))
            manifest_items.append({
                "id": ae_id,
                "name": ae_name,
                "category": cat,
                "isSeq": False,
                "relZipPath": arc,
                "srcBasename": os.path.basename(abs_path),
            })

    total_bytes = max(1, sum(sz for _, _, sz in file_entries))
    done_bytes = 0
    arc_hashes = {}

    emit_progress(5, f"Bundling {len(file_entries)} files...")
    with zipfile.ZipFile(tmp_zip, "w", allowZip64=True) as zf:
        for i, (src, arc, sz) in enumerate(file_entries):
            comp = compression_for(src)
            h = hashlib.sha256()
            zinfo = zipfile.ZipInfo.from_file(src, arc)
            zinfo.compress_type = comp
            with open(src, "rb") as rf, zf.open(zinfo, "w") as wf:
                while True:
                    buf = rf.read(CHUNK)
                    if not buf:
                        break
                    h.update(buf)
                    wf.write(buf)
                    done_bytes += len(buf)
            digest = h.hexdigest()
            arc_hashes[arc] = {"sha256": digest, "size": sz}
            if src == aep_path:
                aep_sha = digest
            pct = 5 + (done_bytes / total_bytes) * 90.0
            emit_progress(pct, f"Packed {i + 1}/{len(file_entries)}: {os.path.basename(src)}")

        for mi in manifest_items:
            meta = arc_hashes.get(mi["relZipPath"], {})
            mi["sha256"] = meta.get("sha256", "")
            mi["size"] = meta.get("size", 0)

        manifest = {
            "version": 1,
            "kind": "ae_project_bundle",
            "sender": sender_name,
            "aepEntry": aep_arc,
            "aepName": os.path.basename(aep_arc) if aep_arc else aep_name,
            "aepSha256": aep_sha,
            "aepSize": aep_size,
            "assetCount": len(manifest_items),
            "fileCount": len(file_entries),
            "files": arc_hashes,
            "items": manifest_items,
        }
        zf.writestr("manifest.json", json.dumps(manifest, indent=2), compress_type=zipfile.ZIP_DEFLATED)

    os.replace(tmp_zip, out_zip)
    zip_sha = sha256_file(out_zip)
    zip_size = os.path.getsize(out_zip)
    emit_progress(100, "Project bundle ready")
    emit("DONE_JSON:" + json.dumps({
        "ok": True,
        "zipPath": out_zip,
        "zipSize": zip_size,
        "zipSha256": zip_sha,
        "aepName": manifest["aepName"],
        "assetCount": len(manifest_items),
        "fileCount": len(file_entries),
    }))


def extract_bundle(zip_path, dest_dir):
    zip_path = os.path.abspath(zip_path)
    dest_dir = os.path.abspath(dest_dir)
    os.makedirs(dest_dir, exist_ok=True)

    emit_progress(3, "Reading bundle manifest...")
    with zipfile.ZipFile(zip_path, "r") as zf:
        infos = zf.infolist()
        if "manifest.json" not in [zi.filename for zi in infos]:
            raise RuntimeError("Invalid Aether bundle: manifest.json missing.")
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        files_meta = manifest.get("files") or {}

        total_bytes = max(1, sum(zi.file_size for zi in infos if zi.filename != "manifest.json"))
        done_bytes = 0

        for i, zi in enumerate(infos):
            if zi.filename == "manifest.json" or zi.is_dir():
                continue
            target = os.path.abspath(os.path.join(dest_dir, zi.filename))
            if os.path.commonpath([dest_dir, target]) != dest_dir:
                raise RuntimeError(f"Blocked unsafe zip path: {zi.filename}")
            os.makedirs(os.path.dirname(target), exist_ok=True)

            h = hashlib.sha256()
            with zf.open(zi, "r") as rf, open(target, "wb") as wf:
                while True:
                    buf = rf.read(CHUNK)
                    if not buf:
                        break
                    h.update(buf)
                    wf.write(buf)
                    done_bytes += len(buf)

            expected = (files_meta.get(zi.filename) or {}).get("sha256")
            if expected and h.hexdigest().lower() != expected.lower():
                raise RuntimeError(f"SHA-256 mismatch for {zi.filename}")

            pct = 5 + (done_bytes / total_bytes) * 92.0
            emit_progress(pct, f"Verified {os.path.basename(target)}")

    aep_entry = manifest.get("aepEntry") or ""
    aep_local = os.path.abspath(os.path.join(dest_dir, aep_entry)) if aep_entry else ""
    relink_items = []
    for mi in (manifest.get("items") or []):
        rel_zip = mi.get("relZipPath") or ""
        local_p = os.path.abspath(os.path.join(dest_dir, rel_zip)) if rel_zip else ""
        if local_p and os.path.exists(local_p):
            relink_items.append({
                "id": mi.get("id"),
                "name": mi.get("name"),
                "srcBasename": mi.get("srcBasename") or os.path.basename(local_p),
                "category": mi.get("category") or "Footage",
                "isSeq": bool(mi.get("isSeq")),
                "localPath": local_p,
            })

    emit_progress(100, "Bundle extracted and verified")
    emit("DONE_JSON:" + json.dumps({
        "ok": True,
        "destDir": dest_dir,
        "aepPath": aep_local,
        "aepName": manifest.get("aepName") or os.path.basename(aep_local),
        "assetCount": len(relink_items),
        "relinkItems": relink_items,
    }))


def ensure_cloudflared(bin_dir):
    bin_dir = os.path.abspath(bin_dir)
    os.makedirs(bin_dir, exist_ok=True)
    exe_path = os.path.join(bin_dir, "cloudflared.exe")
    if os.path.isfile(exe_path) and os.path.getsize(exe_path) > 1024 * 1024:
        with open(exe_path, "rb") as f:
            if f.read(2) == b"MZ":
                emit_progress(100, "Tunnel runtime ready")
                emit("DONE_JSON:" + json.dumps({"ok": True, "path": exe_path, "cached": True}))
                return

    emit_progress(5, "Downloading Cloudflare Quick Tunnel...")
    part_path = exe_path + ".part"
    req = urllib.request.Request(
        CLOUDFLARED_WIN_URL,
        headers={"User-Agent": "AetherShare/1.0"}
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        total = int(resp.headers.get("Content-Length") or 0)
        got = 0
        t_start = time.monotonic()
        t_last = t_start
        bytes_last = 0
        spd_mbps = 0.0
        with open(part_path, "wb") as wf:
            while True:
                buf = resp.read(256 * 1024)
                if not buf:
                    break
                wf.write(buf)
                got += len(buf)
                now = time.monotonic()
                dt = now - t_last
                if dt >= 0.35 or (total > 0 and got >= total):
                    if dt > 0.05:
                        inst = ((got - bytes_last) / 1048576.0) / dt
                        spd_mbps = inst if spd_mbps <= 0 else (0.65 * spd_mbps + 0.35 * inst)
                        t_last = now
                        bytes_last = got
                    elif now - t_start > 0.05:
                        spd_mbps = (got / 1048576.0) / (now - t_start)
                    done_mb = got / 1048576.0
                    if total > 0:
                        tot_mb = max(0.1, total / 1048576.0)
                        pct = int(5 + (got / total) * 90)
                        emit_progress(pct, f"DOWNLOADING CLOUDFLARED TUNNEL ({done_mb:.1f} / {tot_mb:.1f} MB · {spd_mbps:.1f} MB/s)...")
                    else:
                        emit_progress(25, f"DOWNLOADING CLOUDFLARED TUNNEL ({done_mb:.1f} MB · {spd_mbps:.1f} MB/s)...")

    if not os.path.isfile(part_path) or os.path.getsize(part_path) < 1024 * 1024:
        raise RuntimeError("Downloaded cloudflared binary looks incomplete.")
    with open(part_path, "rb") as f:
        if f.read(2) != b"MZ":
            raise RuntimeError("Downloaded cloudflared binary is not a valid Windows executable.")
    os.replace(part_path, exe_path)
    emit_progress(100, "Tunnel runtime installed")
    emit("DONE_JSON:" + json.dumps({"ok": True, "path": exe_path, "cached": False}))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--mode", required=True, choices=["bundle", "extract", "ensure-tunnel"])
    p.add_argument("--spec", default="")
    p.add_argument("--zip", default="")
    p.add_argument("--dest", default="")
    p.add_argument("--bindir", default="")
    args = p.parse_args()

    try:
        if args.mode == "bundle":
            bundle_project(args.spec)
        elif args.mode == "extract":
            extract_bundle(args.zip, args.dest)
        elif args.mode == "ensure-tunnel":
            existing_tun = find_core_file("bin", "cloudflared.exe", min_size=1048576)
            target_bin = args.bindir or (os.path.dirname(existing_tun) if existing_tun else get_writable_core_dir("bin"))
            ensure_cloudflared(target_bin)
    except Exception as exc:
        emit("DONE_JSON:" + json.dumps({"ok": False, "msg": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
