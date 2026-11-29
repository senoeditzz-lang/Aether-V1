"""
Aether Project Media Tools:
1. --mode paste    : Lossless Clipboard / Explorer File / Web URL Image Paster (preserves RGBA transparency, converts WebP/AVIF to PNG for AE)
2. --mode probe    : Inspect video title, duration & available heights from YouTube, social sites, MP4, or HLS .m3u8
3. --mode download : Universal downloader with quality cap, video/no-audio/music-only, start/end section trimmer, & AE-safe codec guarantee
"""
import argparse
import base64
from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor, as_completed
import ctypes
import glob
import gzip
import html as html_lib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib


AE_NATIVE_IMG_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".tif", ".tiff", ".psd", ".bmp"}
_YDL_MOD = None
_BIN_TOOLS_CACHE = None


def _ytdlp():
    global _YDL_MOD
    if _YDL_MOD is None:
        import yt_dlp as _m
        _YDL_MOD = _m
        if _BIN_TOOLS_CACHE:
            try:
                from yt_dlp.postprocessor.ffmpeg import FFmpegPostProcessor
                FFmpegPostProcessor._version_cache.clear()
                FFmpegPostProcessor._ffmpeg_location.set(_BIN_TOOLS_CACHE[1])
            except Exception:
                pass
    return _YDL_MOD


def emit_progress(pct, msg):
    print(f"PROGRESS:{int(max(0, min(100, pct)))}:{msg}", flush=True)


def emit_json(obj):
    print("DONE_JSON:" + json.dumps(obj), flush=True)


from aether_paths import find_core_file, get_writable_core_dir


def ensure_bin_tools():
    global _BIN_TOOLS_CACHE
    if _BIN_TOOLS_CACHE is not None:
        return _BIN_TOOLS_CACHE

    existing_ff = find_core_file("bin", "ffmpeg.exe", min_size=1000000)
    if existing_ff:
        ff_exe = existing_ff
        bin_dir = os.path.dirname(existing_ff)
    else:
        import imageio_ffmpeg
        ff_src = imageio_ffmpeg.get_ffmpeg_exe()
        bin_dir = get_writable_core_dir("bin")
        ff_exe = os.path.join(bin_dir, "ffmpeg.exe")
        if not os.path.exists(ff_exe) or os.path.getsize(ff_exe) != os.path.getsize(ff_src):
            shutil.copy2(ff_src, ff_exe)

    cur_path = os.environ.get("PATH", "")
    parts = [p for p in cur_path.split(os.pathsep) if p]
    if os.path.normcase(bin_dir) not in [os.path.normcase(p) for p in parts]:
        os.environ["PATH"] = bin_dir + os.pathsep + cur_path

    node_exe = shutil.which("node")
    if not node_exe:
        cand = r"C:\Program Files\nodejs\node.exe"
        if os.path.exists(cand):
            node_exe = cand
    _BIN_TOOLS_CACHE = (ff_exe, bin_dir, node_exe)
    return _BIN_TOOLS_CACHE


def _get_win32_clip_bytes(fmt_id):
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    user32.OpenClipboard.argtypes = [ctypes.c_void_p]
    user32.OpenClipboard.restype = ctypes.c_bool
    user32.IsClipboardFormatAvailable.argtypes = [ctypes.c_uint]
    user32.IsClipboardFormatAvailable.restype = ctypes.c_bool
    user32.GetClipboardData.argtypes = [ctypes.c_uint]
    user32.GetClipboardData.restype = ctypes.c_void_p
    user32.CloseClipboard.argtypes = []
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalSize.argtypes = [ctypes.c_void_p]
    kernel32.GlobalSize.restype = ctypes.c_size_t

    if not user32.IsClipboardFormatAvailable(fmt_id):
        return None
    if not user32.OpenClipboard(None):
        return None
    try:
        h = user32.GetClipboardData(fmt_id)
        if not h:
            return None
        size = kernel32.GlobalSize(h)
        if not size:
            return None
        ptr = kernel32.GlobalLock(h)
        if not ptr:
            return None
        try:
            return ctypes.string_at(ptr, size)
        finally:
            kernel32.GlobalUnlock(h)
    finally:
        user32.CloseClipboard()


def _get_win32_clip_text():
    raw = _get_win32_clip_bytes(13)  # CF_UNICODETEXT
    if not raw:
        return ""
    try:
        return raw.decode("utf-16-le", errors="ignore").split("\x00", 1)[0].strip()
    except Exception:
        return ""


def _upgrade_image_url(url):
    u = url.strip()
    # Maximize Twitter/X pbs.twimg.com quality automatically
    if "pbs.twimg.com/media/" in u:
        if "name=" in u:
            u = re.sub(r"name=[a-zA-Z0-9_]+", "name=orig", u)
        elif "?" in u:
            u += "&name=orig"
        else:
            u += "?name=orig"
    return u


def _save_pil_or_raw_image(raw_bytes, orig_ext, out_dir, source_tag):
    from PIL import Image
    os.makedirs(out_dir, exist_ok=True)
    ts = time.strftime("%Y%m%d_%H%M%S")
    im = Image.open(io.BytesIO(raw_bytes))
    fmt = (im.format or "").upper()
    w, h = im.size
    ext = (orig_ext or "").lower()

    # Keep animated GIF intact if directly downloaded/copied
    if fmt == "GIF" and getattr(im, "is_animated", False):
        out_path = os.path.join(out_dir, f"Paste_{ts}.gif")
        with open(out_path, "wb") as f:
            f.write(raw_bytes)
        return {"ok": True, "path": out_path, "width": w, "height": h, "format": "GIF", "source": source_tag}

    # Preserve native JPEG/PNG/TIFF losslessly; convert WebP/AVIF/JFIF/BMP to lossless RGBA PNG for AE
    if fmt == "JPEG" and ext in (".jpg", ".jpeg"):
        out_path = os.path.join(out_dir, f"Paste_{ts}.jpg")
        with open(out_path, "wb") as f:
            f.write(raw_bytes)
        return {"ok": True, "path": out_path, "width": w, "height": h, "format": "JPG", "source": source_tag}

    if fmt == "PNG":
        out_path = os.path.join(out_dir, f"Paste_{ts}.png")
        with open(out_path, "wb") as f:
            f.write(raw_bytes)
        return {"ok": True, "path": out_path, "width": w, "height": h, "format": "PNG", "source": source_tag}

    out_path = os.path.join(out_dir, f"Paste_{ts}.png")
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
    im.save(out_path, format="PNG", compress_level=2)
    return {"ok": True, "path": out_path, "width": w, "height": h, "format": "PNG", "source": source_tag}


def _fetch_url_image(url, out_dir):
    url = url.strip()
    if url.startswith("data:image/"):
        head, b64 = url.split(",", 1)
        raw = base64.b64decode(b64)
        ext_m = re.search(r"data:image/([a-zA-Z0-9+.-]+)", head)
        ext = "." + ext_m.group(1).lower() if ext_m else ".png"
        return _save_pil_or_raw_image(raw, ext, out_dir, "data-uri")

    url = _upgrade_image_url(url)
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read()
        ct = (resp.headers.get("Content-Type") or "").lower()
    parsed = urllib.parse.urlparse(url)
    ext = os.path.splitext(parsed.path)[1].lower()
    if not ext and "jpeg" in ct:
        ext = ".jpg"
    elif not ext and "png" in ct:
        ext = ".png"
    return _save_pil_or_raw_image(raw, ext, out_dir, "url")


def _extract_img_src_from_html_clip():
    u32 = ctypes.windll.user32
    fmt_html = u32.RegisterClipboardFormatW("HTML Format")
    raw = _get_win32_clip_bytes(fmt_html)
    if not raw:
        return ""
    txt = raw.decode("utf-8", errors="ignore")
    m = re.search(r'<img[^>]+src=["\']([^"\']+)["\']', txt, re.IGNORECASE)
    if m:
        return m.group(1).replace("&amp;", "&")
    return ""


def do_paste(out_dir, explicit_url="", explicit_file=""):
    from PIL import Image, ImageGrab
    os.makedirs(out_dir, exist_ok=True)
    ts = time.strftime("%Y%m%d_%H%M%S")

    if explicit_file and os.path.exists(explicit_file):
        with open(explicit_file, "rb") as f:
            raw = f.read()
        ext = os.path.splitext(explicit_file)[1].lower()
        return _save_pil_or_raw_image(raw, ext, out_dir, "file")

    if explicit_url:
        return _fetch_url_image(explicit_url, out_dir)

    # 1. Raw Windows PNG format preserves exact full RGBA transparency from Chrome/Edge
    u32 = ctypes.windll.user32
    fmt_png = u32.RegisterClipboardFormatW("PNG")
    png_bytes = _get_win32_clip_bytes(fmt_png)
    if png_bytes:
        try:
            return _save_pil_or_raw_image(png_bytes, ".png", out_dir, "clipboard-png")
        except Exception:
            pass

    # 2. If Chrome copied an <img src="https://..."> alongside DIB (which drops transparency or animated GIF), check DIB & URL
    clip = ImageGrab.grabclipboard()
    if isinstance(clip, list) and clip:
        for p in clip:
            if os.path.isfile(p):
                with open(p, "rb") as f:
                    raw = f.read()
                return _save_pil_or_raw_image(raw, os.path.splitext(p)[1], out_dir, "clipboard-file")

    if isinstance(clip, Image.Image):
        buf = io.BytesIO()
        if clip.mode not in ("RGB", "RGBA"):
            clip = clip.convert("RGBA" if "A" in clip.getbands() else "RGB")
        clip.save(buf, format="PNG", compress_level=2)
        out_path = os.path.join(out_dir, f"Paste_{ts}.png")
        with open(out_path, "wb") as f:
            f.write(buf.getvalue())
        w, h = clip.size
        return {"ok": True, "path": out_path, "width": w, "height": h, "format": "PNG", "source": "clipboard-bitmap"}

    # 3. URL on clipboard (Copy Image Address) or HTML <img> snippet
    txt = _get_win32_clip_text()
    if txt.startswith(("http://", "https://", "data:image/")):
        return _fetch_url_image(txt, out_dir)

    html_src = _extract_img_src_from_html_clip()
    if html_src.startswith(("http://", "https://", "data:image/")):
        return _fetch_url_image(html_src, out_dir)

    return {"ok": False, "msg": "No image or image URL found on Windows clipboard."}


def parse_time_val(val):
    if val is None:
        return None
    s = str(val).strip()
    if not s or s.lower() in ("full", "none", "null", "end"):
        return None
    if ":" in s:
        parts = s.split(":")
        try:
            nums = [float(p) for p in parts]
        except ValueError:
            raise ValueError(f"Invalid time format: {s}")
        if len(nums) == 2:
            return nums[0] * 60.0 + nums[1]
        if len(nums) == 3:
            return nums[0] * 3600.0 + nums[1] * 60.0 + nums[2]
        raise ValueError(f"Invalid time format: {s}")
    return float(s)


def sanitize_filename(name):
    s = re.sub(r'[\\/:*?"<>|\r\n]+', "_", str(name or "Media")).strip(" ._")
    return s[:80] if s else "Media"


DEFAULT_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def _normalize_headers(headers=None, page_url=""):
    out = {"User-Agent": DEFAULT_UA}
    if headers and isinstance(headers, dict):
        for k, v in headers.items():
            if not k or v is None:
                continue
            kl = str(k).strip().lower()
            sv = str(v).strip()
            if not sv:
                continue
            if kl == "user-agent":
                out["User-Agent"] = sv
            elif kl == "referer":
                out["Referer"] = sv
            elif kl == "origin":
                out["Origin"] = sv
            elif kl == "cookie":
                out["Cookie"] = sv
            elif kl == "sec-fetch-mode":
                out["Sec-Fetch-Mode"] = sv
            elif kl == "accept-language":
                out["Accept-Language"] = sv
    if page_url and "Referer" not in out:
        p = urllib.parse.urlparse(page_url)
        if p.scheme in ("http", "https") and p.netloc:
            out["Referer"] = page_url
            out.setdefault("Origin", f"{p.scheme}://{p.netloc}")
    # Many streaming CDNs block Sec-Fetch-Mode: navigate (yt-dlp default) with 403 but allow cors
    out.setdefault("Sec-Fetch-Mode", "cors")
    return out


def _ffmpeg_input_opts(headers=None, target_url="", fast_probe=False, is_hls=False):
    args = []
    non_hls_ext = bool(re.search(r"\.(?:mp4|m4a|mp3|webm|aac|ogg|mov)(?:$|[?#])", str(target_url or ""), re.I))
    force_hls = (".m3u8" in (target_url or "").lower()) or (is_hls and not non_hls_ext)
    if target_url.startswith(("http://", "https://")) or force_hls:
        args += ["-allowed_extensions", "ALL", "-extension_picky", "0"]
    if fast_probe:
        args += ["-analyzeduration", "450000", "-probesize", "400000"]
    if headers and target_url.startswith(("http://", "https://")):
        nh = _normalize_headers(headers)
        ua = nh.get("User-Agent")
        if ua:
            args += ["-user_agent", ua]
        hdr_lines = [
            f"{k}: {v}" for k, v in nh.items()
            if k in ("Referer", "Origin", "Cookie", "Sec-Fetch-Mode", "Accept-Language") and v
        ]
        if hdr_lines:
            args += ["-headers", "\r\n".join(hdr_lines) + "\r\n"]
    if force_hls:
        args += ["-f", "hls"]
    return args


def probe_media_streams(ff_exe, path, headers=None, is_hls=False):
    cmd = [ff_exe, "-hide_banner"] + _ffmpeg_input_opts(headers, path, fast_probe=True, is_hls=is_hls) + ["-i", path]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, errors="ignore", timeout=12)
        info = proc.stderr
    except subprocess.TimeoutExpired:
        info = ""
    v_m = re.search(r"Video:\s*([a-zA-Z0-9_]+)", info)
    a_m = re.search(r"Audio:\s*([a-zA-Z0-9_]+)", info)
    d_m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", info)
    dur = 0.0
    if d_m:
        dur = int(d_m.group(1)) * 3600.0 + int(d_m.group(2)) * 60.0 + float(d_m.group(3))
    return (v_m.group(1).lower() if v_m else ""), (a_m.group(1).lower() if a_m else ""), dur


def ffmpeg_trim_args(start_s, end_s):
    """Build input (-ss) and output (-t) flags so -t is exact duration relative to start_s."""
    pre_args = []
    post_args = []
    if start_s is not None and start_s > 0:
        pre_args += ["-ss", f"{start_s:.3f}"]
    if end_s is not None:
        dur_slice = max(0.05, end_s - (start_s or 0.0))
        post_args += ["-t", f"{dur_slice:.3f}"]
    return pre_args, post_args


def _audio_codec_args(audio_fmt):
    if audio_fmt == "wav":
        return ["-c:a", "pcm_s16le", "-ar", "48000"]
    if audio_fmt == "mp3":
        return ["-c:a", "libmp3lame", "-b:a", "320k"]
    return ["-c:a", "aac", "-b:a", "256k"]


def _resolve_trim_window(dur, start_s, end_s, already_trimmed):
    if start_s is None and end_s is None:
        return None, None, False
    if already_trimmed:
        target_dur = (end_s - (start_s or 0.0)) if end_s is not None else None
        if target_dur is not None and dur > target_dur + 0.8:
            return 0.0, target_dur, True
        return None, None, False
    s = start_s or 0.0
    if s > 0:
        return start_s, end_s, True
    if end_s is not None and (dur <= 0 or dur > (end_s - s) + 0.35):
        return start_s, end_s, True
    return None, None, False


def ensure_ae_compatible(ff_exe, file_path, kind, audio_fmt, start_s, end_s, already_trimmed=False):
    vcodec, acodec, dur = probe_media_streams(ff_exe, file_path)
    ext = os.path.splitext(file_path)[1].lower()
    eff_start, eff_end, needs_trim = _resolve_trim_window(dur, start_s, end_s, already_trimmed)
    pre_args, post_args = ffmpeg_trim_args(eff_start, eff_end) if needs_trim else ([], [])
    base_noext = os.path.splitext(file_path)[0]

    if kind == "audio":
        codec_match = (
            (audio_fmt == "wav" and ext == ".wav" and acodec.startswith("pcm_"))
            or (audio_fmt == "mp3" and ext == ".mp3" and acodec == "mp3")
            or (audio_fmt == "m4a" and ext == ".m4a" and acodec == "aac")
        )
        if codec_match and not vcodec and not needs_trim:
            return file_path

        emit_progress(92, f"ENCODING {audio_fmt.upper()} FOR AFTER EFFECTS...")
        tmp_out = f"{base_noext}.__ae_tmp.{audio_fmt}"
        final_aud = f"{base_noext}.{audio_fmt}"
        cmd = [ff_exe, "-hide_banner", "-loglevel", "error", "-y"] + pre_args + ["-i", file_path] + post_args + ["-vn"] + _audio_codec_args(audio_fmt) + [tmp_out]
        res = subprocess.run(cmd, capture_output=True)
        if res.returncode != 0 or not os.path.exists(tmp_out) or os.path.getsize(tmp_out) < 256:
            err = res.stderr.decode(errors="ignore").strip()
            if os.path.exists(tmp_out):
                os.remove(tmp_out)
            raise RuntimeError(err or f"Audio conversion to .{audio_fmt} failed.")
        if os.path.exists(file_path) and os.path.abspath(file_path) != os.path.abspath(final_aud):
            try:
                os.remove(file_path)
            except Exception:
                pass
        os.replace(tmp_out, final_aud)
        return final_aud

    needs_video_tc = (vcodec not in ("h264", "hevc", "prores", "")) or ext not in (".mp4", ".mov")
    needs_audio_tc = (kind == "video" and acodec and acodec not in ("aac", "mp3", "pcm_s16le")) or (kind == "video_noaudio" and bool(acodec))

    if not needs_trim and not needs_video_tc and not needs_audio_tc:
        return file_path

    emit_progress(92, "OPTIMIZING FORMAT FOR AFTER EFFECTS...")
    tmp_out = base_noext + ".__ae_tmp.mp4"
    cmd = [ff_exe, "-hide_banner", "-loglevel", "error", "-y"] + pre_args + ["-i", file_path] + post_args

    if needs_video_tc or needs_trim:
        v_args_nv = ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "18", "-pix_fmt", "yuv420p"]
        v_args_x264 = ["-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-threads", "3"]
    else:
        v_args_nv = ["-c:v", "copy"]
        v_args_x264 = ["-c:v", "copy"]

    if kind == "video_noaudio":
        a_args = ["-an"]
    elif needs_audio_tc or needs_trim or needs_video_tc:
        a_args = ["-c:a", "aac", "-b:a", "192k"]
    else:
        a_args = ["-c:a", "copy"]

    res = subprocess.run(cmd + v_args_nv + a_args + ["-movflags", "+faststart", tmp_out], capture_output=True)
    if res.returncode != 0 and v_args_nv != v_args_x264:
        res = subprocess.run(cmd + v_args_x264 + a_args + ["-movflags", "+faststart", tmp_out], capture_output=True)

    if res.returncode == 0 and os.path.exists(tmp_out) and os.path.getsize(tmp_out) > 1024:
        final_mp4 = base_noext + ".mp4"
        if os.path.exists(file_path) and os.path.abspath(file_path) != os.path.abspath(final_mp4):
            try:
                os.remove(file_path)
            except Exception:
                pass
        os.replace(tmp_out, final_mp4)
        return final_mp4

    if os.path.exists(tmp_out):
        try:
            os.remove(tmp_out)
        except Exception:
            pass
    return file_path


def _is_audio_only_fmt(f):
    vc = str(f.get("vcodec") or "").lower()
    ac = str(f.get("acodec") or "").lower()
    fid = str(f.get("format_id") or "").lower()
    res = str(f.get("resolution") or "").lower()
    if vc == "none":
        return True
    if not f.get("height") and (res == "audio only" or "audio" in fid or (ac not in ("", "none") and not vc)):
        return True
    return False


def _select_preview_streams(info, source_url, extra_headers=None):
    formats = info.get("formats") or []
    base_headers = _normalize_headers(extra_headers or info.get("http_headers") or {})

    def is_http(f):
        u = f.get("url") or ""
        p = (f.get("protocol") or "").lower()
        return u.startswith(("http://", "https://")) and p in ("http", "https", "") and ".m3u8" not in u.lower()

    def v_score(f):
        h = int(f.get("height") or 0)
        vc = (f.get("vcodec") or "").lower()
        ext = (f.get("ext") or "").lower()
        codec_rank = 3 if (ext == "mp4" and vc.startswith("avc1")) else (2 if ext == "mp4" and not vc.startswith("av01") else (1 if ext == "webm" and not vc.startswith("av01") else 0))
        # Prefer 360p-480p for instant, low-buffer scrubbing on large multi-GB videos
        if 320 <= h <= 540:
            res_rank = 1000 - abs(h - 420)
        elif 0 < h < 320:
            res_rank = 500 + h
        elif 540 < h <= 720:
            res_rank = 750 - (h - 540)
        elif h > 720:
            res_rank = max(100, 600 - (h - 720) // 4)
        else:
            res_rank = 200
        return (codec_rank, res_rank, -float(f.get("tbr") or 0))

    def a_score(f):
        ac = (f.get("acodec") or "").lower()
        ext = (f.get("ext") or "").lower()
        codec_rank = 3 if (ext in ("m4a", "mp4") or ac.startswith("mp4a")) else (2 if ext == "mp3" else (1 if ext == "webm" else 0))
        return (codec_rank, float(f.get("abr") or f.get("tbr") or 0))

    muxed = [f for f in formats if is_http(f) and f.get("vcodec") not in (None, "none") and f.get("acodec") not in (None, "none")]
    if muxed:
        best = max(muxed, key=v_score)
        return best["url"], "", _normalize_headers(best.get("http_headers") or base_headers), False, (best.get("vcodec") or ""), (best.get("acodec") or "")

    vids = [f for f in formats if is_http(f) and not _is_audio_only_fmt(f) and (f.get("vcodec") != "none")]
    auds = [f for f in formats if is_http(f) and _is_audio_only_fmt(f)]

    if vids:
        vb = max(vids, key=v_score)
        ab = max(auds, key=a_score) if auds else None
        hdrs = _normalize_headers(vb.get("http_headers") or base_headers)
        return vb["url"], (ab["url"] if ab else ""), hdrs, False, (vb.get("vcodec") or ""), (ab.get("acodec") or "" if ab else "")

    if auds:
        ab = max(auds, key=a_score)
        return "", ab["url"], _normalize_headers(ab.get("http_headers") or base_headers), False, "", (ab.get("acodec") or "")

    hls = [f for f in formats if (f.get("url") or "").startswith(("http://", "https://")) and ("m3u8" in (f.get("protocol") or "").lower() or ".m3u8" in (f.get("url") or "").lower())]
    if hls:
        hls_vids = [f for f in hls if not _is_audio_only_fmt(f)]
        hls_auds = [f for f in hls if _is_audio_only_fmt(f)]
        if hls_vids:
            def hls_v_score(f):
                h = int(f.get("height") or 0)
                vc = (f.get("vcodec") or "").lower()
                is_muxed = 1 if f.get("acodec") not in (None, "none") else 0
                h264_ok = 1 if (not vc or vc.startswith(("avc", "h264"))) else 0
                if 320 <= h <= 540:
                    r_rank = 1000 - abs(h - 420)
                elif h == 0:
                    r_rank = 650
                elif 540 < h <= 720:
                    r_rank = 750 - (h - 540)
                elif h > 720:
                    r_rank = max(100, 600 - (h - 720) // 4)
                else:
                    r_rank = 500 + h
                return (is_muxed, h264_ok, r_rank)

            hb = max(hls_vids, key=hls_v_score)
            pa_url = ""
            pa_codec = hb.get("acodec") or ""
            if hb.get("acodec") in (None, "none") and hls_auds:
                ab = max(hls_auds, key=a_score)
                pa_url = ab["url"]
                pa_codec = ab.get("acodec") or pa_codec
            return hb["url"], pa_url, _normalize_headers(hb.get("http_headers") or base_headers), True, (hb.get("vcodec") or ""), pa_codec
        if hls_auds:
            ab = max(hls_auds, key=a_score)
            return "", ab["url"], _normalize_headers(ab.get("http_headers") or base_headers), True, "", (ab.get("acodec") or "")

    top_url = info.get("url") or source_url
    is_hls = ".m3u8" in top_url.lower()
    return top_url, "", base_headers, is_hls, (info.get("vcodec") or ""), (info.get("acodec") or "")


# ---------------------------------------------------------------------------
# Generic Multi-Source Web / Embed / Redirect Stream Discovery
# ---------------------------------------------------------------------------

MEDIA_EXT_RE = re.compile(
    r"""https?://[^\s"'<>\\`]+?\.(?:m3u8|mpd|mp4|webm|mov|m4v|m4a|mp3)(?:[?#][^\s"'<>\\`]*)?""",
    re.IGNORECASE,
)
JS_REL_MEDIA_RE = re.compile(
    r"""["']?(?:file|src|url|source|hls|stream|video|playlist)["']?\s*[:=]\s*["']([^"'\s<>\\`]+?\.(?:m3u8|mpd|mp4|webm|mov|m4v|m4a|mp3)(?:[?#][^"'\s<>\\`]*)?)["']""",
    re.IGNORECASE,
)
MEDIA_PATH_RE = re.compile(r"\.(m3u8|mpd|mp4|webm|mov|m4v|m4a|mp3)(?:$|[?#])", re.IGNORECASE)
NON_MEDIA_AD_RE = re.compile(
    r"(doubleclick\.|googlesyndication|googletagmanager|google-analytics|adsystem|facebook\.com/plugins|disqus\.com|challenges\.cloudflare\.com|recaptcha|hcaptcha)",
    re.IGNORECASE,
)
_NATIVE_YTDLP_HOST_RE = re.compile(
    r"(?:youtube\.com|youtu\.be|tiktok\.com|instagram\.com|twitter\.com|x\.com|reddit\.com|redd\.it|vimeo\.com|dailymotion\.com|twitch\.tv|soundcloud\.com|bilibili\.com|facebook\.com|fb\.watch|streamable\.com|rumble\.com|kick\.com)",
    re.IGNORECASE,
)


def _decode_escaped_url(u):
    s = html_lib.unescape(str(u or "").strip())
    s = s.replace("\\u002F", "/").replace("\\u002f", "/").replace("\\/", "/").replace("\\u0026", "&")
    return s.strip("\"'` \t\r\n")


def _http_get_text(url, headers=None, timeout=12, max_bytes=1600000):
    hdrs = _normalize_headers(headers)
    hdrs["Accept"] = "text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8"
    hdrs["Accept-Encoding"] = "gzip, deflate"
    if headers is None:
        hdrs["Sec-Fetch-Mode"] = "navigate"
    req = urllib.request.Request(url, headers=hdrs)

    def _read_resp(resp_obj, status_code):
        raw = resp_obj.read(max_bytes)
        enc = (resp_obj.headers.get("Content-Encoding") or "").lower()
        if "gzip" in enc or raw[:2] == b"\x1f\x8b":
            try:
                raw = gzip.decompress(raw)
            except Exception:
                pass
        elif "deflate" in enc:
            try:
                raw = zlib.decompress(raw)
            except Exception:
                try:
                    raw = zlib.decompress(raw, -zlib.MAX_WBITS)
                except Exception:
                    pass
        resp_hdrs = {k.lower(): v for k, v in resp_obj.headers.items()}
        final_u = getattr(resp_obj, "geturl", lambda: url)()
        return final_u, int(status_code or 200), resp_hdrs, raw.decode("utf-8", errors="ignore")

    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return _read_resp(resp, getattr(resp, "status", 200))
    except urllib.error.HTTPError as err:
        return _read_resp(err, getattr(err, "code", 403))


def _detect_antibot_gate(status_code, resp_headers, html_text):
    low = (html_text or "").lower()
    title_m = re.search(r"<title[^>]*>(.*?)</title>", html_text or "", re.I | re.S)
    title = html_lib.unescape(title_m.group(1)).strip().lower() if title_m else ""

    if resp_headers.get("cf-mitigated", "").lower() == "challenge":
        return "Cloudflare interactive security verification"
    if "making sure you're not a bot" in title or "/.within.website/" in low:
        return "Anubis anti-bot verification gate"
    if title in ("just a moment...", "attention required! | cloudflare") or "cf-browser-verification" in low or "_cf_chl_opt" in low:
        return "Cloudflare anti-bot verification gate"
    if ("g-recaptcha" in low or "h-captcha" in low or "challenges.cloudflare.com/turnstile/v0/api.js" in low) and not MEDIA_EXT_RE.search(html_text or ""):
        return "Interactive CAPTCHA / human verification gate"
    if status_code in (403, 429, 503) and not MEDIA_EXT_RE.search(html_text or ""):
        return f"Site blocked automated request (HTTP {status_code})"
    return ""


def _extract_page_meta(html_text, page_url):
    parsed = urllib.parse.urlparse(page_url)
    host_stem = (parsed.hostname or "").lower().replace("www.", "").split(".")[0]

    def clean_t(raw_t):
        t = html_lib.unescape(re.sub(r"\s+", " ", raw_t or "")).strip()
        if not t:
            return ""
        t = re.sub(r"\s*[-|]\s*(?:Watch Online|Miruro|Free Anime|HD Stream)\s*$", "", t, flags=re.I).strip()
        if host_stem and len(host_stem) >= 3:
            t = re.sub(rf"\s*[-|]\s*{re.escape(host_stem)}(?:\.[a-z]+)?\s*$", "", t, flags=re.I).strip()
        t = re.sub(r"^Watch\s+", "", t, flags=re.I).strip()
        return t

    og_title = ""
    for pat in (
        r'<meta[^>]+(?:property|name)=["\'](?:og:title|twitter:title)["\'][^>]+content=["\']([^"\']+)["\']',
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\'](?:og:title|twitter:title)["\']',
    ):
        m = re.search(pat, html_text, re.I | re.S)
        if m and m.group(1).strip():
            og_title = clean_t(m.group(1))
            if og_title:
                break

    tag_m = re.search(r"<title[^>]*>(.*?)</title>", html_text, re.I | re.S)
    tag_title = clean_t(tag_m.group(1)) if tag_m else ""

    generic_names = {"home", "watch", "stream", "anime", "movies", "video", host_stem}
    if og_title and og_title.lower() not in generic_names and not (tag_title and len(og_title) < 8 and len(tag_title) > len(og_title)):
        title = og_title
    else:
        title = tag_title or og_title

    qs = urllib.parse.parse_qs(parsed.query)
    ep = (qs.get("ep") or qs.get("episode") or [""])[0].strip()
    audio = (qs.get("audio") or [""])[0].strip()
    if title:
        if ep and f"ep {ep}" not in title.lower() and f"episode {ep}" not in title.lower():
            title = f"{title} - Ep {ep}"
        if audio and f"({audio})" not in title.lower():
            title = f"{title} ({audio.upper()})"
    elif ep:
        slug = parsed.path.rstrip("/").split("/")[-1].replace("-", " ").strip().title()
        title = f"{slug or 'Episode'} - Ep {ep}" + (f" ({audio.upper()})" if audio else "")

    thumb = ""
    for pat in (
        r'<meta[^>]+(?:property|name)=["\'](?:og:image|twitter:image)["\'][^>]+content=["\']([^"\']+)["\']',
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\'](?:og:image|twitter:image)["\']',
    ):
        m = re.search(pat, html_text, re.I)
        if m and m.group(1).strip():
            thumb = urllib.parse.urljoin(page_url, html_lib.unescape(m.group(1).strip()))
            break
    return title, thumb


def _extract_candidates_from_html(html_text, page_url, base_headers=None, pref_audio=""):
    unescaped = _decode_escaped_url(html_text)
    parsed_page = urllib.parse.urlparse(page_url)
    default_origin = f"{parsed_page.scheme}://{parsed_page.netloc}" if parsed_page.netloc else ""
    fallback_hdrs = _normalize_headers(base_headers or {"Referer": page_url, "Origin": default_origin}, page_url)

    # Track preceding scope labels (track:"sub"/"dub", provider:"sun"/"bee") by character offset
    track_marks = [(m.start(), m.group(1).lower()) for m in re.finditer(r'(?:track|audio)\s*[:=]\s*["\'](sub|dub|ssub|raw)["\']', unescaped, re.I)]
    prov_marks = [(m.start(), m.group(1)) for m in re.finditer(r'provider\s*[:=]\s*["\']([a-zA-Z0-9 _.-]{1,24})["\']', unescaped, re.I)]
    track_pos = [x[0] for x in track_marks]
    prov_pos = [x[0] for x in prov_marks]

    candidates = []
    seen_keys = set()

    def _find_open_brace(from_idx, lo_idx):
        depth = 0
        for idx in range(from_idx, lo_idx - 1, -1):
            ch = unescaped[idx]
            if ch == "}":
                depth += 1
            elif ch == "{":
                if depth == 0:
                    return idx
                depth -= 1
        return -1

    def _item_slice(s_pos, e_pos):
        if s_pos < 0:
            return "", ""
        start_i = _find_open_brace(s_pos - 1, max(0, s_pos - 700))
        end_i = -1
        depth = 0
        hi = min(len(unescaped), e_pos + 700)
        for idx in range(e_pos, hi):
            ch = unescaped[idx]
            if ch == "{":
                depth += 1
            elif ch == "}":
                if depth == 0:
                    end_i = idx + 1
                    break
                depth -= 1
        item_ctx = (
            unescaped[start_i:end_i]
            if (start_i >= 0 and end_i > start_i)
            else unescaped[max(0, s_pos - 260):min(len(unescaped), e_pos + 160)]
        )
        parent_ctx = ""
        if start_i > 0:
            parent_i = _find_open_brace(start_i - 1, max(0, start_i - 700))
            if parent_i >= 0:
                parent_ctx = unescaped[parent_i:start_i]
        return item_ctx, parent_ctx

    def add_candidate(raw_u, item_ctx="", parent_ctx="", pos=-1, source_hint=""):
        cu = _decode_escaped_url(raw_u)
        if not cu.startswith(("http://", "https://")) or NON_MEDIA_AD_RE.search(cu):
            return
        if re.search(r"sprites|thumbnail|/thumb|\.(?:vtt|srt|ass|png|webp|gif|svg|js|css)(?:$|[?#])", cu, re.I):
            return

        hdrs = dict(fallback_hdrs)
        hdr_re = r'["\']?headers["\']?\s*:\s*\{([^}]*)\}'
        # Check headers:{...} on the item object first, then the enclosing server object
        h_matches = list(re.finditer(hdr_re, item_ctx or "", re.I)) or list(re.finditer(hdr_re, parent_ctx or "", re.I))
        if h_matches:
            hb = h_matches[-1].group(1)
            rm = re.search(r'["\']?referer["\']?\s*:\s*["\']([^"\']+)["\']', hb, re.I)
            om = re.search(r'["\']?origin["\']?\s*:\s*["\']([^"\']+)["\']', hb, re.I)
            if rm:
                hdrs["Referer"] = urllib.parse.urljoin(page_url, rm.group(1).strip())
            if om:
                raw_o = urllib.parse.urljoin(page_url, om.group(1).strip())
                op = urllib.parse.urlparse(raw_o)
                hdrs["Origin"] = f"{op.scheme}://{op.netloc}" if op.scheme in ("http", "https") and op.netloc else raw_o
            elif rm:
                rp = urllib.parse.urlparse(hdrs["Referer"])
                if rp.scheme in ("http", "https") and rp.netloc:
                    hdrs["Origin"] = f"{rp.scheme}://{rp.netloc}"

        srv_re = r'["\']?(?:server|label|name)["\']?\s*:\s*["\']([^"\']{1,40})["\']'
        srv_m = list(re.finditer(srv_re, item_ctx or "", re.I)) or list(re.finditer(srv_re, parent_ctx or "", re.I))
        srv = srv_m[-1].group(1).strip() if srv_m else ""
        q_re = r'["\']?(?:quality|resolution)["\']?\s*:\s*["\']?(\d{3,4}p?)["\']?'
        q_m = re.search(q_re, item_ctx or "", re.I) or re.search(q_re, parent_ctx or "", re.I)
        qual = q_m.group(1) if q_m else ""

        trk = ""
        prv = ""
        if pos >= 0:
            ti = bisect_right(track_pos, pos) - 1
            if ti >= 0 and (pos - track_marks[ti][0]) < 24000:
                trk = track_marks[ti][1]
            pi = bisect_right(prov_pos, pos) - 1
            if pi >= 0 and (pos - prov_marks[pi][0]) < 8000:
                prv = prov_marks[pi][1]

        host = (urllib.parse.urlparse(cu).hostname or "stream").replace("www.", "")
        parts = []
        if prv:
            parts.append(prv.title())
        if srv:
            parts.append(srv)
        elif source_hint:
            parts.append(source_hint)
        else:
            parts.append(host)
        if qual:
            parts.append(qual)
        if trk:
            parts.append(f"[{trk.upper()}]")
        label = " · ".join(parts)

        # Rank score: prefer matching audio track, non-obfuscated streams/mp4, and avoid duplicates
        score = 0
        if pref_audio:
            if trk == pref_audio:
                score += 60
            elif pref_audio == "sub" and trk == "ssub":
                score += 20
            elif trk:
                score -= 20
        if ".mp4" in cu.lower():
            score += 18
        elif "master.m3u8" in cu.lower():
            score += 12
        if "play.vhscdn" in hdrs.get("Referer", "") or "megaplay" in hdrs.get("Referer", ""):
            score += 8

        key = (cu, hdrs.get("Referer", ""))
        if key in seen_keys:
            return
        seen_keys.add(key)
        candidates.append({
            "url": cu,
            "headers": _normalize_headers(hdrs),
            "label": label,
            "track": trk,
            "provider": prv,
            "server": srv,
            "score": score,
        })

    # 1. Meta & HTML5 tags
    for pat, tag_lbl in (
        (r'<meta[^>]+(?:property|name)=["\'](?:og:video(?::url|:secure_url)?|twitter:player:stream)["\'][^>]+content=["\']([^"\']+)["\']', "Meta Video"),
        (r'<(?:video|source)[^>]+src=["\']([^"\']+)["\']', "HTML5 Video"),
    ):
        for m in re.finditer(pat, html_text, re.I):
            abs_u = urllib.parse.urljoin(page_url, _decode_escaped_url(m.group(1)))
            add_candidate(abs_u, source_hint=tag_lbl)

    # 2. Inline script / JSON / SSR direct media URLs (absolute + relative keys)
    for rx, resolve_rel in ((MEDIA_EXT_RE, False), (JS_REL_MEDIA_RE, True)):
        for m in rx.finditer(unescaped):
            pos = m.start()
            cand_u = urllib.parse.urljoin(page_url, _decode_escaped_url(m.group(1))) if resolve_rel else m.group(0)
            ctx_item, ctx_parent = _item_slice(pos, m.end())
            add_candidate(cand_u, item_ctx=ctx_item, parent_ctx=ctx_parent, pos=pos)

    # 3. Collect player iframes / embed URLs
    embeds = []
    seen_embeds = set()
    for pat in (
        r'<iframe[^>]+(?:src|data-src)=["\']([^"\']+)["\']',
        r'["\']?embed(?:Url)?["\']?\s*:\s*["\']([^"\']+)["\']',
    ):
        for m in re.finditer(pat, unescaped, re.I):
            eu = urllib.parse.urljoin(page_url, _decode_escaped_url(m.group(1)))
            if eu.startswith(("http://", "https://")) and eu not in seen_embeds and not NON_MEDIA_AD_RE.search(eu):
                if not eu.lower().endswith((".js", ".css", ".png", ".jpg", ".svg")):
                    seen_embeds.add(eu)
                    embeds.append(eu)

    return candidates, embeds


def _check_stream_candidate(cand):
    url = cand["url"]
    hdrs = _normalize_headers(cand.get("headers"))
    is_m3u8 = ".m3u8" in url.lower()
    is_mpd = ".mpd" in url.lower()
    if not is_m3u8 and not is_mpd:
        hdrs["Range"] = "bytes=0-4095"
    try:
        req = urllib.request.Request(url, headers=hdrs)
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            st = int(getattr(resp, "status", 200) or 200)
            ct = (resp.headers.get("Content-Type") or "").lower()
            raw = resp.read(65536 if (is_m3u8 or "mpegurl" in ct) else 2048)
            if raw[:2] == b"\x1f\x8b":
                try:
                    raw = gzip.decompress(raw)
                except Exception:
                    pass
            head = raw.decode("utf-8", errors="ignore")
            if st not in (200, 206):
                return False
            if is_m3u8 or "mpegurl" in ct:
                if "#EXTM3U" not in head:
                    return False
                cand["_cached_body"] = head
                cand["_cached_final_url"] = getattr(resp, "geturl", lambda: url)()
                return True
            if is_mpd or "dash+xml" in ct:
                return "<MPD" in head
            if "text/html" in ct and not head.lstrip().startswith("#EXTM3U"):
                return False
            return True
    except Exception:
        return False


def _discover_web_sources(url, ydl_opts_base=None):
    final_url, status, resp_hdrs, html_text = _http_get_text(url)
    title, thumb = _extract_page_meta(html_text, final_url)
    parsed = urllib.parse.urlparse(final_url)
    pref_audio = (urllib.parse.parse_qs(parsed.query).get("audio") or [""])[0].strip().lower()

    candidates, embeds = _extract_candidates_from_html(html_text, final_url, pref_audio=pref_audio)
    page_origin = f"{parsed.scheme}://{parsed.netloc}" if parsed.netloc else ""

    # Recursively inspect up to 5 player iframes (depth 1 -> 2) if needed
    ydl_embed_hits = []
    if len(candidates) < 2 and embeds:
        visited = {final_url}
        queue = [(eu, final_url, page_origin, 1) for eu in embeds[:5]]
        while queue:
            eu, parent_u, parent_o, depth = queue.pop(0)
            if eu in visited:
                continue
            visited.add(eu)
            if ydl_opts_base is not None and _NATIVE_YTDLP_HOST_RE.search(eu):
                e_opts = dict(ydl_opts_base)
                e_opts["skip_download"] = True
                e_opts["http_headers"] = _normalize_headers({"Referer": parent_u, "Origin": parent_o})
                try:
                    with _ytdlp().YoutubeDL(e_opts) as ydl:
                        e_info = ydl.extract_info(eu, download=False)
                        if "entries" in e_info and e_info["entries"]:
                            e_info = e_info["entries"][0]
                        if e_info and (e_info.get("formats") or e_info.get("url")):
                            ydl_embed_hits.append((eu, e_opts["http_headers"], e_info))
                            continue
                except Exception:
                    pass
            try:
                ef_url, e_st, e_hdrs, e_html = _http_get_text(eu, headers={"Referer": parent_u, "Origin": parent_o}, timeout=6)
                if _detect_antibot_gate(e_st, e_hdrs, e_html) and not MEDIA_EXT_RE.search(e_html):
                    continue
                ep = urllib.parse.urlparse(ef_url)
                eo = f"{ep.scheme}://{ep.netloc}" if ep.netloc else ""
                sub_cands, sub_embeds = _extract_candidates_from_html(
                    e_html, ef_url, base_headers={"Referer": ef_url, "Origin": eo}, pref_audio=pref_audio
                )
                candidates.extend(sub_cands)
                if depth < 2:
                    for se in sub_embeds[:3]:
                        if se not in visited:
                            queue.append((se, ef_url, eo, depth + 1))
            except Exception:
                continue

    if not candidates and not ydl_embed_hits:
        gate_reason = _detect_antibot_gate(status, resp_hdrs, html_text)
        if gate_reason:
            raise RuntimeError(
                f"{gate_reason} — cannot bypass automatically. Copy a direct .m3u8/.mp4 stream URL from your browser or use another source."
            )
        raise RuntimeError("No downloadable video/audio streams found on this page.")

    verified = []
    for eu, eh, e_info in ydl_embed_hits:
        host = (urllib.parse.urlparse(eu).hostname or "embed").replace("www.", "")
        verified.append({
            "url": eu,
            "headers": eh,
            "label": f"Embed · {host}",
            "track": pref_audio or "",
            "provider": host,
            "server": "embed",
            "ydl_info": e_info,
        })

    candidates.sort(key=lambda c: c.get("score", 0), reverse=True)
    dedup_cands = []
    seen_ver = set()
    for c in candidates:
        dk = (c["url"], (c.get("headers") or {}).get("Referer", ""))
        if dk not in seen_ver:
            seen_ver.add(dk)
            dedup_cands.append(c)

    probe_batch = dedup_cands[:16]
    if probe_batch:
        results = {}
        first_hit_t = None
        pool = ThreadPoolExecutor(max_workers=min(12, len(probe_batch)))
        try:
            futs = {pool.submit(_check_stream_candidate, c): idx for idx, c in enumerate(probe_batch)}
            try:
                for fut in as_completed(futs, timeout=2.8):
                    idx = futs[fut]
                    try:
                        ok = bool(fut.result())
                    except Exception:
                        ok = False
                    results[idx] = ok
                    if ok:
                        if first_hit_t is None:
                            first_hit_t = time.monotonic()
                        healthy = sum(1 for v in results.values() if v)
                        # Stop waiting on straggler mirrors once top/fast sources have responded
                        if healthy >= 4 and (time.monotonic() - first_hit_t) >= 0.85:
                            break
            except Exception:
                pass
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

        for idx, cand in enumerate(probe_batch):
            if results.get(idx):
                verified.append(cand)

    if not verified:
        gate_reason = _detect_antibot_gate(status, resp_hdrs, html_text)
        if gate_reason:
            raise RuntimeError(f"{gate_reason} — stream links returned 403/blocked.")
        raise RuntimeError("Found candidate streams on page, but none returned an active playlist/video stream (CDN token expired or blocked).")

    return {
        "page_url": final_url,
        "title": title,
        "thumbnail": thumb,
        "sources": verified[:14],
    }


def _parse_m3u8_attrs(raw_attrs):
    out = {}
    for k, v in re.findall(r'([A-Z0-9-]+)=("[^"]*"|[^,]*)', raw_attrs or ""):
        out[k.upper()] = v.strip().strip('"')
    return out


def _split_hls_codecs(codecs_str):
    vc, ac = "", ""
    for part in (codecs_str or "").split(","):
        p = part.strip().lower()
        if not p:
            continue
        if p.startswith(("avc", "h264", "hev", "hvc", "vp09", "vp9", "av01", "mp4v")):
            if not vc:
                vc = p
        elif p.startswith(("mp4a", "aac", "ec-3", "ac-3", "opus", "mp3", "vorbis", "flac")):
            if not ac:
                ac = p
    return vc, ac


def _parse_m3u8_info(m3u8_url, headers=None, cached_text="", cached_final_url="", pref_audio=""):
    nh = _normalize_headers(headers)
    text = cached_text or ""
    final_u = cached_final_url or m3u8_url
    need_full = (not text) or ("#EXT-X-STREAM-INF" not in text and len(text) >= 60000)
    if need_full:
        try:
            final_u, st, _, fetched = _http_get_text(m3u8_url, headers=nh, timeout=5, max_bytes=2097152)
            if st not in (200, 206) or "#EXTM3U" not in fetched:
                return None
            text = fetched
        except Exception:
            return None

    if "#EXTM3U" not in text:
        return None

    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    formats = []
    audio_groups = {}
    has_stream_inf = any(ln.startswith("#EXT-X-STREAM-INF:") for ln in lines)

    if not has_stream_inf:
        dur = sum(float(x) for x in re.findall(r"#EXTINF:\s*([\d.]+)", text))
        formats.append({
            "format_id": "hls-0",
            "url": final_u,
            "protocol": "m3u8_native",
            "ext": "mp4",
            "vcodec": None,
            "acodec": None,
            "http_headers": nh,
        })
        return {"title": "", "duration": dur, "formats": formats, "http_headers": nh, "_fast_hls": True}

    idx = 0
    v_counter = 0
    while idx < len(lines):
        ln = lines[idx]
        if ln.startswith("#EXT-X-MEDIA:"):
            attrs = _parse_m3u8_attrs(ln[len("#EXT-X-MEDIA:"):])
            if attrs.get("TYPE", "").upper() == "AUDIO":
                gid = attrs.get("GROUP-ID", "aud")
                name = attrs.get("NAME") or attrs.get("LANGUAGE") or "Audio"
                lang = (attrs.get("LANGUAGE") or "").lower()
                is_def = attrs.get("DEFAULT", "").upper() == "YES"
                a_uri = attrs.get("URI") or ""
                if a_uri:
                    abs_au = urllib.parse.urljoin(final_u, a_uri)
                    fid = f"audio-{re.sub(r'[^a-zA-Z0-9_-]+', '_', name)}"
                    entry = {
                        "format_id": fid,
                        "url": abs_au,
                        "protocol": "m3u8_native",
                        "ext": "m4a",
                        "vcodec": "none",
                        "acodec": "aac",
                        "language": lang,
                        "abr": 192.0 if is_def else 128.0,
                        "http_headers": nh,
                        "_is_default": is_def,
                        "_lang_label": f"{name} {lang}".lower(),
                    }
                    audio_groups.setdefault(gid, []).append(entry)
                    formats.append(entry)
        elif ln.startswith("#EXT-X-STREAM-INF:") and idx + 1 < len(lines):
            attrs = _parse_m3u8_attrs(ln[len("#EXT-X-STREAM-INF:"):])
            uri = lines[idx + 1]
            if uri.startswith("#"):
                idx += 1
                continue
            v_url = urllib.parse.urljoin(final_u, uri)
            res_s = attrs.get("RESOLUTION", "")
            w, h = None, None
            rm = re.match(r"(\d+)x(\d+)", res_s)
            if rm:
                w, h = int(rm.group(1)), int(rm.group(2))
            bw = attrs.get("BANDWIDTH")
            tbr = round(float(bw) / 1000.0, 1) if (bw and bw.isdigit()) else None
            codecs = attrs.get("CODECS", "")
            vc, ac = _split_hls_codecs(codecs)
            if not codecs:
                vc_val, ac_val = None, None
            else:
                vc_val = vc or None
                aud_grp = attrs.get("AUDIO", "")
                if ac:
                    ac_val = ac
                elif aud_grp and aud_grp in audio_groups:
                    ac_val = "none"
                else:
                    ac_val = "none" if vc_val else None

            formats.append({
                "format_id": f"hls-v{v_counter}_{h or 0}p",
                "url": v_url,
                "protocol": "m3u8_native",
                "ext": "mp4",
                "width": w,
                "height": h,
                "tbr": tbr,
                "vcodec": vc_val,
                "acodec": ac_val,
                "http_headers": nh,
            })
            v_counter += 1
            idx += 1
        idx += 1

    if not formats:
        return None

    # Sort audio tracks for preferred dub/sub matching
    pref_dub = pref_audio == "dub"
    aud_fmts = [f for f in formats if f.get("vcodec") == "none"]
    if aud_fmts:
        aud_fmts.sort(
            key=lambda f: (
                2 if (pref_dub and ("eng" in f.get("_lang_label", ""))) else (2 if (not pref_dub and any(k in f.get("_lang_label", "") for k in ("japan", "jpn", "orig"))) else 0),
                1 if f.get("_is_default") else 0,
            ),
            reverse=True,
        )
        # Ensure best language track wins tie in a_score by adjusting abr hint slightly
        for rank_i, af in enumerate(aud_fmts):
            af["abr"] = max(64.0, 256.0 - rank_i * 16.0)

    info = {"title": "", "duration": 0.0, "formats": formats, "http_headers": nh, "_fast_hls": True}
    pv_url, _, _, _, _, _ = _select_preview_streams(info, m3u8_url, extra_headers=nh)
    if pv_url:
        try:
            _, cst, _, child_txt = _http_get_text(pv_url, headers=nh, timeout=4.5, max_bytes=2097152)
            if cst in (200, 206) and "#EXTM3U" in child_txt:
                info["duration"] = sum(float(x) for x in re.findall(r"#EXTINF:\s*([\d.]+)", child_txt))
        except Exception:
            pass
    return info


def _build_probe_response(info, resolved_url, headers=None, override_title="", override_thumb="", sources=None, selected_idx=0):
    formats = info.get("formats") or []
    heights = set()
    has_audio = False
    for f in formats:
        h = f.get("height")
        if h and f.get("vcodec") != "none":
            heights.add(int(h))
        if f.get("acodec") not in (None, "none") or _is_audio_only_fmt(f):
            has_audio = True

    pv_url, pa_url, p_hdrs, p_hls, pv_codec, pa_codec = _select_preview_streams(info, resolved_url, extra_headers=headers)
    dur = float(info.get("duration") or 0)

    # For HLS streams with undeclared codecs (e.g., Knob #EXT-X-STREAM-INF without CODECS), assume muxed audio when #EXTINF duration already resolved
    if p_hls and not has_audio and not pa_url:
        if dur > 0 and info.get("_fast_hls"):
            has_audio = True

    if pv_url and (dur <= 0 or (not has_audio and not pa_url)):
        ff_exe, _, _ = ensure_bin_tools()
        vc, ac, f_dur = probe_media_streams(ff_exe, pv_url, headers=p_hdrs, is_hls=p_hls)
        if dur <= 0 and f_dur > 0:
            dur = f_dur
        if vc and not pv_codec:
            pv_codec = vc
        if ac:
            has_audio = True
            if not pa_codec:
                pa_codec = ac

    thumb = override_thumb or info.get("thumbnail") or ""
    if not thumb and info.get("thumbnails"):
        thumb = info["thumbnails"][-1].get("url") or ""

    raw_title = (override_title or info.get("title") or "Untitled Media").strip()
    if raw_title.lower() in ("master", "index", "playlist", "video") and override_title:
        raw_title = override_title

    public_sources = []
    if sources:
        for idx, s in enumerate(sources):
            public_sources.append({
                "index": idx,
                "label": s.get("label") or f"Source {idx + 1}",
                "url": s.get("url") or "",
                "headers": s.get("headers") or {},
            })

    return {
        "ok": True,
        "title": raw_title,
        "duration": float(dur or 0),
        "uploader": info.get("uploader") or "",
        "heights": sorted(heights, reverse=True),
        "hasAudio": has_audio or bool(pa_url),
        "thumbnail": thumb,
        "previewVideoUrl": pv_url,
        "previewAudioUrl": pa_url,
        "previewHeaders": p_hdrs,
        "previewIsHls": p_hls,
        "previewVCodec": pv_codec,
        "previewACodec": pa_codec,
        "activeSourceUrl": resolved_url,
        "activeHeaders": p_hdrs,
        "sources": public_sources,
        "selectedSourceIndex": selected_idx,
    }


def _extract_ydl_info(url, opts_base, headers=None):
    opts = dict(opts_base)
    opts["skip_download"] = True
    opts["http_headers"] = _normalize_headers(headers)
    with _ytdlp().YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False)
        if "entries" in info and info["entries"]:
            info = info["entries"][0]
        return info


def _probe_direct_media_ff(ff_exe, url, headers, title_override="", thumb_override=""):
    is_hls = ".m3u8" in url.lower()
    vc, ac, dur = probe_media_streams(ff_exe, url, headers=headers, is_hls=is_hls)
    if not (vc or ac or is_hls):
        return None
    is_aud_only = (not vc) and bool(ac)
    base_name = os.path.basename(urllib.parse.urlparse(url).path) or "Direct Media"
    nh = _normalize_headers(headers)
    return {
        "ok": True,
        "title": title_override or urllib.parse.unquote(base_name),
        "duration": float(dur or 0),
        "uploader": "",
        "heights": [],
        "hasAudio": bool(ac),
        "thumbnail": thumb_override,
        "previewVideoUrl": "" if is_aud_only else url,
        "previewAudioUrl": url if is_aud_only else "",
        "previewHeaders": nh,
        "previewIsHls": is_hls,
        "previewVCodec": vc or "",
        "previewACodec": ac or "",
        "activeSourceUrl": url,
        "activeHeaders": nh,
    }


def do_probe(url, source_url="", headers_json="", skip_page_meta=False):
    ff_exe, bin_dir, node_exe = ensure_bin_tools()
    base_opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "ffmpeg_location": bin_dir,
        "skip_download": True,
    }
    if node_exe:
        base_opts["js_runtimes"] = {"node": {"path": node_exe}}

    custom_hdrs = {}
    if headers_json:
        try:
            parsed_h = json.loads(headers_json)
            if isinstance(parsed_h, dict):
                custom_hdrs = parsed_h
        except Exception:
            pass

    parsed_page_u = urllib.parse.urlparse(url or "")
    pref_audio = (urllib.parse.parse_qs(parsed_page_u.query).get("audio") or [""])[0].strip().lower()

    # Switching source directly from UI Source dropdown
    if source_url:
        page_title, page_thumb = "", ""
        if not skip_page_meta and url and url != source_url:
            try:
                f_u, _, _, html_t = _http_get_text(url, timeout=5)
                page_title, page_thumb = _extract_page_meta(html_t, f_u)
            except Exception:
                pass
        if ".m3u8" in source_url.lower():
            hls_info = _parse_m3u8_info(source_url, headers=custom_hdrs, pref_audio=pref_audio)
            if hls_info:
                return _build_probe_response(hls_info, source_url, headers=custom_hdrs, override_title=page_title, override_thumb=page_thumb)
        try:
            info = _extract_ydl_info(source_url, base_opts, headers=custom_hdrs)
            return _build_probe_response(info, source_url, headers=custom_hdrs, override_title=page_title, override_thumb=page_thumb)
        except Exception:
            if MEDIA_PATH_RE.search(source_url):
                direct_res = _probe_direct_media_ff(ff_exe, source_url, custom_hdrs, title_override=page_title, thumb_override=page_thumb)
                if direct_res:
                    return direct_res
            raise

    # 1. Fast path for direct media URLs (.m3u8/.mp4) & known yt-dlp native hosts (YouTube, TikTok, etc.)
    if MEDIA_PATH_RE.search(url):
        if ".m3u8" in url.lower():
            hls_info = _parse_m3u8_info(url, headers=custom_hdrs or {"Referer": url}, pref_audio=pref_audio)
            if hls_info:
                return _build_probe_response(hls_info, url, headers=custom_hdrs)
        try:
            info = _extract_ydl_info(url, base_opts, headers=custom_hdrs or {"Referer": url})
            if info and (info.get("formats") or info.get("url")):
                return _build_probe_response(info, url, headers=custom_hdrs)
        except Exception:
            direct_res = _probe_direct_media_ff(ff_exe, url, custom_hdrs)
            if direct_res:
                return direct_res

    if _NATIVE_YTDLP_HOST_RE.search(url):
        try:
            info = _extract_ydl_info(url, base_opts, headers=custom_hdrs or {"Referer": url})
            if info and (info.get("formats") or info.get("url")):
                return _build_probe_response(info, url, headers=custom_hdrs)
        except Exception:
            pass

    # 2. Discover multi-source streams & iframe embeds from webpage HTML/SSR (skipping redundant GenericExtractor latency)
    try:
        discovered = _discover_web_sources(url, ydl_opts_base=base_opts)
    except Exception as disc_err:
        err_s = str(disc_err)
        if "anti-bot" in err_s.lower() or "captcha" in err_s.lower() or "verification gate" in err_s.lower():
            raise
        # Last-chance yt-dlp GenericExtractor fallback only when no anti-bot block was seen
        try:
            info = _extract_ydl_info(url, base_opts, headers=custom_hdrs or {"Referer": url})
            if info and (info.get("formats") or info.get("url")):
                return _build_probe_response(info, url, headers=custom_hdrs)
        except Exception:
            pass
        raise disc_err

    sources = discovered["sources"]
    last_err = None
    for idx, src in enumerate(sources):
        try:
            info = src.get("ydl_info")
            if not info and (".m3u8" in src["url"].lower() or src.get("_cached_body")):
                info = _parse_m3u8_info(
                    src["url"],
                    headers=src.get("headers"),
                    cached_text=src.get("_cached_body", ""),
                    cached_final_url=src.get("_cached_final_url", ""),
                    pref_audio=pref_audio,
                )
            if not info:
                info = _extract_ydl_info(src["url"], base_opts, headers=src.get("headers"))
            return _build_probe_response(
                info,
                src["url"],
                headers=src.get("headers"),
                override_title=discovered.get("title") or "",
                override_thumb=discovered.get("thumbnail") or "",
                sources=sources,
                selected_idx=idx,
            )
        except Exception as ex:
            last_err = ex
            continue

    # Last fallback: first verified stream via ffmpeg directly
    if not sources:
        raise last_err or RuntimeError("Failed to probe extracted stream.")
    first = sources[0]
    first_hls = ".m3u8" in first["url"].lower()
    vc, ac, dur = probe_media_streams(ff_exe, first["url"], headers=first.get("headers"), is_hls=first_hls)
    return _build_probe_response(
        {"title": discovered.get("title") or "Stream", "duration": dur, "formats": [], "vcodec": vc, "acodec": ac},
        first["url"],
        headers=first.get("headers"),
        override_title=discovered.get("title") or "",
        override_thumb=discovered.get("thumbnail") or "",
        sources=sources,
        selected_idx=0,
    )


def _direct_ffmpeg_fallback(ff_exe, url, out_dir, kind, quality, audio_fmt, start_s, end_s, headers=None, audio_url="", title_hint="", is_hls=False):
    emit_progress(15, "FETCHING STREAM VIA FFMPEG...")
    os.makedirs(out_dir, exist_ok=True)
    ts = time.strftime("%Y%m%d_%H%M%S")
    stem = sanitize_filename(title_hint) if title_hint else f"Stream_{ts}"
    pre_args, post_args = ffmpeg_trim_args(start_s, end_s)
    in_opts_v = _ffmpeg_input_opts(headers, url, is_hls=is_hls)

    if kind == "audio":
        a_src = audio_url or url
        in_opts_a = _ffmpeg_input_opts(headers, a_src, is_hls=is_hls)
        out_path = os.path.join(out_dir, f"{stem}_{ts}.{audio_fmt}")
        cmd = [ff_exe, "-hide_banner", "-loglevel", "error", "-y"] + in_opts_a + pre_args + ["-i", a_src] + post_args + ["-vn"] + _audio_codec_args(audio_fmt) + [out_path]
    else:
        out_path = os.path.join(out_dir, f"{stem}_{ts}.mp4")
        cmd = [ff_exe, "-hide_banner", "-loglevel", "error", "-y"] + in_opts_v + pre_args + ["-i", url]
        if audio_url and kind == "video":
            in_opts_a = _ffmpeg_input_opts(headers, audio_url, is_hls=is_hls)
            cmd += in_opts_a + pre_args + ["-i", audio_url]
        cmd += post_args
        if audio_url and kind == "video":
            cmd += ["-map", "0:v:0", "-map", "1:a:0"]
        if str(quality).isdigit():
            q = int(quality)
            cmd += ["-vf", f"scale=-2:min({q}\\,ih)"]
        cmd += ["-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-threads", "3"]
        if kind == "video_noaudio":
            cmd += ["-an"]
        else:
            cmd += ["-c:a", "aac", "-b:a", "192k"]
        cmd += ["-movflags", "+faststart", out_path]

    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0 or not os.path.exists(out_path):
        err = proc.stderr.decode(errors="ignore").strip()
        raise RuntimeError(err or "Direct FFmpeg stream download failed.")
    emit_progress(100, "DOWNLOAD COMPLETE")
    return {"ok": True, "path": out_path, "title": title_hint or os.path.basename(out_path), "ext": os.path.splitext(out_path)[1].lstrip(".").upper(), "kind": kind}


def _run_ytdlp(ydl_opts, url, out_dir, tag, kind):
    recorded_files = []

    def pp_hook(d):
        if d.get("status") == "finished":
            fp = (d.get("info_dict") or {}).get("filepath")
            if fp:
                recorded_files.append(fp)

    opts = dict(ydl_opts)
    opts["postprocessor_hooks"] = [pp_hook]

    with _ytdlp().YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=True)
        if "entries" in info and info["entries"]:
            info = info["entries"][0]
        title = info.get("title") or "Download"
        cand = None
        for fp in reversed(recorded_files):
            if os.path.exists(fp):
                cand = fp
                break
        if not cand:
            prep = ydl.prepare_filename(info)
            if os.path.exists(prep):
                cand = prep
            else:
                matches = glob.glob(os.path.join(out_dir, f"*{tag}.*"))
                matches = [m for m in matches if not m.endswith(".part")]
                if matches:
                    cand = max(matches, key=os.path.getmtime)
        if not cand or not os.path.exists(cand):
            raise RuntimeError("Downloaded file not located on disk.")
        return cand, title


def _resolve_hls_split_format(pre_info, kind, quality, page_url=""):
    """Pick exact HLS video/audio format IDs & URLs when streams demux audio or omit codecs."""
    formats = pre_info.get("formats") or []
    auds = [f for f in formats if _is_audio_only_fmt(f)]
    vids = [f for f in formats if not _is_audio_only_fmt(f) and f.get("vcodec") != "none"]
    if not vids and not auds:
        return None, "", ""

    max_h = int(quality) if str(quality).isdigit() else 99999
    capped_v = [f for f in vids if int(f.get("height") or 0) <= max_h] or vids
    best_v = max(capped_v, key=lambda f: (int(f.get("height") or 0), float(f.get("tbr") or 0))) if capped_v else None
    v_url = (best_v or {}).get("url") or ""

    pref_dub = "audio=dub" in (page_url or "").lower()

    def a_rank(f):
        fid = str(f.get("format_id") or "").lower()
        lang_score = 0
        if pref_dub:
            lang_score = 2 if ("eng" in fid) else (1 if "default" in fid else 0)
        else:
            lang_score = 2 if ("japan" in fid or "jpn" in fid or "orig" in fid) else (1 if "default" in fid else 0)
        return (lang_score, float(f.get("abr") or f.get("tbr") or 0))

    best_a = max(auds, key=a_rank) if auds else None
    a_url = (best_a or {}).get("url") or ""

    # Only override default selector when video formats don't carry muxed acodec AND separate audio tracks exist
    has_muxed = any(f.get("vcodec") not in (None, "none") and f.get("acodec") not in (None, "none") for f in vids)
    if has_muxed or not auds:
        return None, v_url, ""

    vid_id = (best_v or {}).get("format_id")
    aud_id = (best_a or {}).get("format_id")
    if kind == "audio":
        return aud_id, v_url, a_url
    if kind == "video_noaudio":
        return vid_id, v_url, ""
    if vid_id and aud_id:
        return f"{vid_id}+{aud_id}", v_url, a_url
    return None, v_url, a_url


def _download_single_candidate(ff_exe, bin_dir, node_exe, cand_url, out_dir, kind, quality, audio_fmt, start_s, end_s, headers=None, title_hint="", page_url=""):
    trim_active = (start_s is not None) or (end_s is not None)
    tag = f"_{int(time.time())}"
    nh = _normalize_headers(headers)

    def hook(d):
        st = d.get("status")
        if st == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            down = d.get("downloaded_bytes") or 0
            pct = (down / total * 82.0) if total > 0 else 35.0
            spd = d.get("speed")
            spd_s = f" · {spd / (1024*1024):.1f} MB/s" if spd else ""
            emit_progress(4 + pct, f"DOWNLOADING{spd_s}...")
        elif st == "finished":
            emit_progress(88, "PROCESSING STREAM...")

    safe_tmpl = f"{sanitize_filename(title_hint)}{tag}.%(ext)s" if title_hint else f"%(title).70B{tag}.%(ext)s"
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "ffmpeg_location": bin_dir,
        "outtmpl": os.path.join(out_dir, safe_tmpl),
        "restrictfilenames": False,
        "windowsfilenames": True,
        "progress_hooks": [hook],
        "retries": 5,
        "fragment_retries": 5,
        "http_headers": nh,
        "external_downloader_args": {"ffmpeg_i": ["-allowed_extensions", "ALL", "-extension_picky", "0"]},
    }
    if node_exe:
        ydl_opts["js_runtimes"] = {"node": {"path": node_exe}}

    h_cap = f"[height<={int(quality)}]" if str(quality).isdigit() else ""
    if kind == "audio":
        ydl_opts["format"] = "bestaudio/best"
    elif kind == "video_noaudio":
        ydl_opts["format"] = f"bv*[vcodec^=avc1]{h_cap}/bv*{h_cap}/b{h_cap}/b"
        ydl_opts["merge_output_format"] = "mp4"
    else:
        ydl_opts["format"] = (
            f"bv*[vcodec^=avc1]{h_cap}+ba[acodec^=mp4a]/"
            f"bv*[ext=mp4]{h_cap}+ba[ext=m4a]/"
            f"bv*{h_cap}+ba/b{h_cap}/b"
        )
        ydl_opts["merge_output_format"] = "mp4"

    hls_v_url = ""
    sep_audio_url = ""
    is_hls_stream = ".m3u8" in (cand_url or "").lower()
    if trim_active and is_hls_stream:
        parsed_pg = urllib.parse.urlparse(page_url or "")
        pref_aud = (urllib.parse.parse_qs(parsed_pg.query).get("audio") or [""])[0].strip().lower()
        pre_info = _parse_m3u8_info(cand_url, headers=nh, pref_audio=pref_aud)
        if pre_info:
            _, hls_v_url, sep_audio_url = _resolve_hls_split_format(pre_info, kind, quality, page_url=page_url)
            return _direct_ffmpeg_fallback(
                ff_exe, hls_v_url or cand_url, out_dir, kind, str(quality), audio_fmt, start_s, end_s,
                headers=nh, audio_url=sep_audio_url, title_hint=title_hint, is_hls=True
            )
    try:
        pre_info = _extract_ydl_info(cand_url, ydl_opts, headers=nh)
        # Only apply HLS-specific format splitting when the candidate itself is HLS.
        # Mixed-format hosts such as YouTube expose m3u8 variants inside their format
        # list; treating those as an HLS stream sends broken CDN URLs to FFmpeg.
        if is_hls_stream:
            explicit_fmt, hls_v_url, sep_audio_url = _resolve_hls_split_format(pre_info, kind, quality, page_url=page_url)
            if explicit_fmt:
                ydl_opts["format"] = explicit_fmt
    except Exception:
        pass

    # For trimmed HLS streams, direct ffmpeg -ss/-t fetches ONLY needed segments in seconds instead of downloading full episodes
    if trim_active and is_hls_stream:
        return _direct_ffmpeg_fallback(
            ff_exe, hls_v_url or cand_url, out_dir, kind, str(quality), audio_fmt, start_s, end_s,
            headers=nh, audio_url=sep_audio_url, title_hint=title_hint, is_hls=True
        )

    if trim_active:
        s_t = start_s if start_s is not None else 0.0
        e_t = end_s if end_s is not None else float("inf")
        ydl_opts["download_ranges"] = _ytdlp().utils.download_range_func(None, [(s_t, e_t)])
        ydl_opts["force_keyframes_at_cuts"] = True

    already_trimmed = trim_active
    try:
        try:
            cand, y_title = _run_ytdlp(ydl_opts, cand_url, out_dir, tag, kind)
        except Exception as ex:
            err_l = str(ex).lower()
            if trim_active and any(k in err_l for k in ("ffmpeg exited", "partially", "range", "i/o error", "cannot be", "allowed_extensions", "invalid data")):
                for leftover in glob.glob(os.path.join(out_dir, f"*{tag}*")):
                    try:
                        os.remove(leftover)
                    except Exception:
                        pass
                emit_progress(12, "DOWNLOADING STREAM FOR EXACT TRIM...")
                retry_opts = {k: v for k, v in ydl_opts.items() if k not in ("download_ranges", "force_keyframes_at_cuts")}
                cand, y_title = _run_ytdlp(retry_opts, cand_url, out_dir, tag, kind)
                already_trimmed = False
            else:
                raise

        final_path = ensure_ae_compatible(ff_exe, cand, kind, audio_fmt, start_s, end_s, already_trimmed=already_trimmed)
        emit_progress(100, "DOWNLOAD COMPLETE")
        clean_title = title_hint or y_title
        return {
            "ok": True,
            "path": final_path,
            "title": clean_title,
            "ext": os.path.splitext(final_path)[1].lstrip(".").upper(),
            "kind": kind,
        }
    except Exception as ex:
        if MEDIA_PATH_RE.search(cand_url) or is_hls_stream or "unsupported url" in str(ex).lower():
            return _direct_ffmpeg_fallback(
                ff_exe, hls_v_url or cand_url, out_dir, kind, str(quality), audio_fmt, start_s, end_s,
                headers=nh, audio_url=sep_audio_url, title_hint=title_hint, is_hls=is_hls_stream
            )
        raise


def do_download(url, out_dir, kind, quality, audio_fmt, start_str, end_str, source_url="", headers_json=""):
    start_s = parse_time_val(start_str)
    end_s = parse_time_val(end_str)
    if start_s is not None and end_s is not None and end_s <= start_s:
        return {"ok": False, "msg": "End time must be greater than Start time."}

    ff_exe, bin_dir, node_exe = ensure_bin_tools()
    os.makedirs(out_dir, exist_ok=True)
    emit_progress(4, "RESOLVING MEDIA STREAM...")

    custom_hdrs = {}
    if headers_json:
        try:
            parsed_h = json.loads(headers_json)
            if isinstance(parsed_h, dict):
                custom_hdrs = parsed_h
        except Exception:
            pass

    title_hint = ""
    if url and url != source_url and not re.search(r"youtube\.com|youtu\.be|tiktok\.com|instagram\.com|twitter\.com|x\.com", url, re.I):
        try:
            f_u, _, _, html_t = _http_get_text(url, timeout=6)
            title_hint, _ = _extract_page_meta(html_t, f_u)
        except Exception:
            pass

    base_opts = {"quiet": True, "no_warnings": True, "noplaylist": True, "ffmpeg_location": bin_dir}
    if node_exe:
        base_opts["js_runtimes"] = {"node": {"path": node_exe}}

    last_ex = None
    seen_attempt = set()
    if source_url:
        seen_attempt.add(source_url)
        try:
            return _download_single_candidate(
                ff_exe, bin_dir, node_exe, source_url, out_dir, kind, quality, audio_fmt, start_s, end_s,
                headers=custom_hdrs or None, title_hint=title_hint, page_url=url
            )
        except Exception as ex:
            last_ex = ex
            if not url or url == source_url or MEDIA_PATH_RE.search(url):
                raise ex
            emit_progress(5, "PRIMARY SOURCE FAILED, CHECKING BACKUPS...")
    elif not re.match(r"https?://(?:www\.)?miruro\.", url, re.I):
        try:
            return _download_single_candidate(
                ff_exe, bin_dir, node_exe, url, out_dir, kind, quality, audio_fmt, start_s, end_s,
                headers=custom_hdrs or None, title_hint=title_hint, page_url=url
            )
        except Exception as direct_err:
            if MEDIA_PATH_RE.search(url):
                raise direct_err

    # Discover all working sources on page (provides failover if primary CDN drops mid-download)
    discovered = _discover_web_sources(url, ydl_opts_base=base_opts)
    title_hint = title_hint or discovered.get("title") or ""
    backups = [s for s in discovered["sources"] if s["url"] not in seen_attempt]
    for idx, att in enumerate(backups):
        try:
            if last_ex is not None or idx > 0:
                emit_progress(6, f"SWITCHING TO BACKUP SOURCE ({idx + 1}/{len(backups)})...")
            return _download_single_candidate(
                ff_exe, bin_dir, node_exe, att["url"], out_dir, kind, quality, audio_fmt, start_s, end_s,
                headers=att.get("headers"), title_hint=title_hint, page_url=url
            )
        except Exception as ex:
            last_ex = ex
            continue

    raise (last_ex or RuntimeError("All resolved sources failed during download."))


def main():
    ap = argparse.ArgumentParser(description="Aether Project Image Paster & Universal Downloader")
    ap.add_argument("--mode", required=True, choices=["paste", "probe", "download"])
    ap.add_argument("--out-dir", default="")
    ap.add_argument("--url", default="")
    ap.add_argument("--source-url", default="")
    ap.add_argument("--headers-json", default="")
    ap.add_argument("--skip-page-meta", action="store_true")
    ap.add_argument("--file", default="")
    ap.add_argument("--kind", default="video", choices=["video", "video_noaudio", "audio"])
    ap.add_argument("--quality", default="best")
    ap.add_argument("--audio-fmt", default="wav", choices=["wav", "mp3", "m4a"])
    ap.add_argument("--start", default="")
    ap.add_argument("--end", default="")
    args = ap.parse_args()

    try:
        if args.mode == "paste":
            res = do_paste(args.out_dir, args.url, args.file)
        elif args.mode == "probe":
            res = do_probe(args.url, source_url=args.source_url, headers_json=args.headers_json, skip_page_meta=args.skip_page_meta)
        else:
            res = do_download(
                args.url, args.out_dir, args.kind, args.quality, args.audio_fmt, args.start, args.end,
                source_url=args.source_url, headers_json=args.headers_json
            )
        emit_json(res)
    except Exception as ex:
        emit_json({"ok": False, "msg": str(ex)})


if __name__ == "__main__":
    main()
