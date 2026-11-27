"""
Aether Project Media Tools:
1. --mode paste    : Lossless Clipboard / Explorer File / Web URL Image Paster (preserves RGBA transparency, converts WebP/AVIF to PNG for AE)
2. --mode probe    : Inspect video title, duration & available heights from YouTube, social sites, MP4, or HLS .m3u8
3. --mode download : Universal downloader with quality cap, video/no-audio/music-only, start/end section trimmer, & AE-safe codec guarantee
"""
import argparse
import base64
import ctypes
import glob
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request

import imageio_ffmpeg
from PIL import Image, ImageGrab
import yt_dlp


AE_NATIVE_IMG_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".tif", ".tiff", ".psd", ".bmp"}


def emit_progress(pct, msg):
    print(f"PROGRESS:{int(max(0, min(100, pct)))}:{msg}", flush=True)


def emit_json(obj):
    print("DONE_JSON:" + json.dumps(obj), flush=True)


from aether_paths import find_core_file, get_writable_core_dir


def ensure_bin_tools():
    ff_src = imageio_ffmpeg.get_ffmpeg_exe()
    existing_ff = find_core_file("bin", "ffmpeg.exe", min_size=1000000)
    if existing_ff:
        ff_exe = existing_ff
        bin_dir = os.path.dirname(existing_ff)
    else:
        bin_dir = get_writable_core_dir("bin")
        ff_exe = os.path.join(bin_dir, "ffmpeg.exe")
        if not os.path.exists(ff_exe) or os.path.getsize(ff_exe) != os.path.getsize(ff_src):
            shutil.copy2(ff_src, ff_exe)

    # yt-dlp's FFmpegFD.available() checks FFmpegPostProcessor().available on PATH without ydl params
    cur_path = os.environ.get("PATH", "")
    parts = [p for p in cur_path.split(os.pathsep) if p]
    if os.path.normcase(bin_dir) not in [os.path.normcase(p) for p in parts]:
        os.environ["PATH"] = bin_dir + os.pathsep + cur_path

    try:
        from yt_dlp.postprocessor.ffmpeg import FFmpegPostProcessor
        FFmpegPostProcessor._version_cache.clear()
        FFmpegPostProcessor._ffmpeg_location.set(bin_dir)
    except Exception:
        pass

    node_exe = shutil.which("node")
    if not node_exe:
        cand = r"C:\Program Files\nodejs\node.exe"
        if os.path.exists(cand):
            node_exe = cand
    return ff_exe, bin_dir, node_exe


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


def probe_media_streams(ff_exe, path):
    proc = subprocess.run([ff_exe, "-hide_banner", "-i", path], capture_output=True, text=True, errors="ignore")
    info = proc.stderr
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
        v_args_x264 = ["-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p"]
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


def _select_preview_streams(info, source_url):
    formats = info.get("formats") or []
    base_headers = dict(info.get("http_headers") or {})

    def is_http(f):
        u = f.get("url") or ""
        p = (f.get("protocol") or "").lower()
        return u.startswith(("http://", "https://")) and p in ("http", "https", "") and ".m3u8" not in u.lower()

    def v_score(f):
        h = int(f.get("height") or 0)
        vc = (f.get("vcodec") or "").lower()
        ext = (f.get("ext") or "").lower()
        # Chromium/CEF plays H.264 MP4 universally; avoid AV1 first for older CEF compatibility
        codec_rank = 3 if (ext == "mp4" and vc.startswith("avc1")) else (2 if ext == "mp4" and not vc.startswith("av01") else (1 if ext == "webm" and not vc.startswith("av01") else 0))
        # Prefer 360p-720p (ideal balance of crisp preview and fast range scrubbing)
        if 360 <= h <= 720:
            res_rank = 1000 - abs(h - 480)
        elif 0 < h < 360:
            res_rank = 400 + h
        elif h > 720:
            res_rank = max(100, 900 - (h - 720))
        else:
            res_rank = 200
        return (codec_rank, res_rank, float(f.get("tbr") or 0))

    def a_score(f):
        ac = (f.get("acodec") or "").lower()
        ext = (f.get("ext") or "").lower()
        codec_rank = 3 if (ext in ("m4a", "mp4") or ac.startswith("mp4a")) else (2 if ext == "mp3" else (1 if ext == "webm" else 0))
        return (codec_rank, float(f.get("abr") or f.get("tbr") or 0))

    muxed = [f for f in formats if is_http(f) and f.get("vcodec") not in (None, "none") and f.get("acodec") not in (None, "none")]
    if muxed:
        best = max(muxed, key=v_score)
        return best["url"], "", dict(best.get("http_headers") or base_headers), False

    vids = [f for f in formats if is_http(f) and f.get("vcodec") not in (None, "none")]
    auds = [f for f in formats if is_http(f) and f.get("vcodec") in (None, "none") and f.get("acodec") not in (None, "none")]

    if vids:
        vb = max(vids, key=v_score)
        ab = max(auds, key=a_score) if auds else None
        hdrs = dict(vb.get("http_headers") or base_headers)
        if ab and ab.get("http_headers"):
            hdrs.update({k: v for k, v in ab["http_headers"].items() if k not in hdrs})
        return vb["url"], (ab["url"] if ab else ""), hdrs, False

    if auds:
        ab = max(auds, key=a_score)
        return "", ab["url"], dict(ab.get("http_headers") or base_headers), False

    hls = [f for f in formats if (f.get("url") or "").startswith(("http://", "https://")) and ("m3u8" in (f.get("protocol") or "").lower() or ".m3u8" in (f.get("url") or "").lower())]
    if hls:
        hb = max(hls, key=lambda f: (1 if (f.get("vcodec") != "none") else 0, -(abs(int(f.get("height") or 480) - 480))))
        return hb["url"], "", dict(hb.get("http_headers") or base_headers), True

    top_url = info.get("url") or source_url
    is_hls = ".m3u8" in top_url.lower()
    return top_url, "", base_headers, is_hls


def do_probe(url):
    ff_exe, bin_dir, node_exe = ensure_bin_tools()
    opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "ffmpeg_location": bin_dir,
        "skip_download": True,
    }
    if node_exe:
        opts["js_runtimes"] = {"node": {"path": node_exe}}

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
            if "entries" in info and info["entries"]:
                info = info["entries"][0]
    except Exception:
        if re.search(r"\.(mp4|m3u8|mov|webm|m4a|mp3|wav)(\?|$)", url, re.IGNORECASE):
            vc, ac, dur = probe_media_streams(ff_exe, url)
            is_aud_only = (not vc) and bool(ac)
            base_name = os.path.basename(urllib.parse.urlparse(url).path) or "Direct Media"
            return {
                "ok": True,
                "title": urllib.parse.unquote(base_name),
                "duration": float(dur or 0),
                "uploader": "",
                "heights": [],
                "hasAudio": bool(ac),
                "thumbnail": "",
                "previewVideoUrl": "" if is_aud_only else url,
                "previewAudioUrl": url if is_aud_only else "",
                "previewHeaders": {},
                "previewIsHls": ".m3u8" in url.lower(),
            }
        raise

    heights = set()
    has_audio = False
    for f in info.get("formats") or []:
        h = f.get("height")
        if h and f.get("vcodec") != "none":
            heights.add(int(h))
        if f.get("acodec") not in (None, "none"):
            has_audio = True

    pv_url, pa_url, p_hdrs, p_hls = _select_preview_streams(info, url)
    dur = float(info.get("duration") or 0)
    if dur <= 0 and pv_url and not p_hls:
        _, _, dur = probe_media_streams(ff_exe, pv_url)

    thumb = info.get("thumbnail") or ""
    if not thumb and info.get("thumbnails"):
        thumb = info["thumbnails"][-1].get("url") or ""

    return {
        "ok": True,
        "title": info.get("title") or "Untitled Media",
        "duration": float(dur or 0),
        "uploader": info.get("uploader") or "",
        "heights": sorted(heights, reverse=True),
        "hasAudio": has_audio or bool(pa_url),
        "thumbnail": thumb,
        "previewVideoUrl": pv_url,
        "previewAudioUrl": pa_url,
        "previewHeaders": p_hdrs,
        "previewIsHls": p_hls,
    }


def _direct_ffmpeg_fallback(ff_exe, url, out_dir, kind, quality, audio_fmt, start_s, end_s):
    emit_progress(15, "FETCHING STREAM VIA FFMPEG...")
    os.makedirs(out_dir, exist_ok=True)
    ts = time.strftime("%Y%m%d_%H%M%S")
    pre_args, post_args = ffmpeg_trim_args(start_s, end_s)

    if kind == "audio":
        out_path = os.path.join(out_dir, f"Stream_{ts}.{audio_fmt}")
        cmd = [ff_exe, "-hide_banner", "-loglevel", "error", "-y"] + pre_args + ["-i", url] + post_args + ["-vn"] + _audio_codec_args(audio_fmt) + [out_path]
    else:
        out_path = os.path.join(out_dir, f"Stream_{ts}.mp4")
        cmd = [ff_exe, "-hide_banner", "-loglevel", "error", "-y"] + pre_args + ["-i", url] + post_args
        if quality.isdigit():
            q = int(quality)
            cmd += ["-vf", f"scale=-2:min({q}\\,ih)"]
        cmd += ["-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p"]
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
    return {"ok": True, "path": out_path, "title": os.path.basename(out_path), "ext": os.path.splitext(out_path)[1].lstrip(".").upper(), "kind": kind}


def _run_ytdlp(ydl_opts, url, out_dir, tag, kind):
    recorded_files = []

    def pp_hook(d):
        if d.get("status") == "finished":
            fp = (d.get("info_dict") or {}).get("filepath")
            if fp:
                recorded_files.append(fp)

    opts = dict(ydl_opts)
    opts["postprocessor_hooks"] = [pp_hook]

    with yt_dlp.YoutubeDL(opts) as ydl:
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
                # Ignore leftover .part files
                matches = [m for m in matches if not m.endswith(".part")]
                if matches:
                    cand = max(matches, key=os.path.getmtime)
        if not cand or not os.path.exists(cand):
            raise RuntimeError("Downloaded file not located on disk.")
        return cand, title


def do_download(url, out_dir, kind, quality, audio_fmt, start_str, end_str):
    start_s = parse_time_val(start_str)
    end_s = parse_time_val(end_str)
    if start_s is not None and end_s is not None and end_s <= start_s:
        return {"ok": False, "msg": "End time must be greater than Start time."}

    ff_exe, bin_dir, node_exe = ensure_bin_tools()
    os.makedirs(out_dir, exist_ok=True)
    trim_active = (start_s is not None) or (end_s is not None)
    tag = f"_{int(time.time())}"

    emit_progress(4, "RESOLVING MEDIA STREAM...")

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

    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "ffmpeg_location": bin_dir,
        "outtmpl": os.path.join(out_dir, f"%(title).70B{tag}.%(ext)s"),
        "restrictfilenames": False,
        "windowsfilenames": True,
        "progress_hooks": [hook],
        "retries": 5,
        "fragment_retries": 5,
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

    if trim_active:
        s_t = start_s if start_s is not None else 0.0
        e_t = end_s if end_s is not None else float("inf")
        ydl_opts["download_ranges"] = yt_dlp.utils.download_range_func(None, [(s_t, e_t)])
        ydl_opts["force_keyframes_at_cuts"] = True

    already_trimmed = trim_active
    try:
        try:
            cand, title = _run_ytdlp(ydl_opts, url, out_dir, tag, kind)
        except Exception as ex:
            err_l = str(ex).lower()
            # If server does not support HTTP range seeking for download_ranges, download full and trim locally
            if trim_active and any(k in err_l for k in ("ffmpeg exited", "partially", "range", "i/o error", "cannot be")):
                for leftover in glob.glob(os.path.join(out_dir, f"*{tag}*")):
                    try:
                        os.remove(leftover)
                    except Exception:
                        pass
                emit_progress(12, "DOWNLOADING STREAM FOR EXACT TRIM...")
                retry_opts = {k: v for k, v in ydl_opts.items() if k not in ("download_ranges", "force_keyframes_at_cuts")}
                cand, title = _run_ytdlp(retry_opts, url, out_dir, tag, kind)
                already_trimmed = False
            else:
                raise

        final_path = ensure_ae_compatible(ff_exe, cand, kind, audio_fmt, start_s, end_s, already_trimmed=already_trimmed)
        emit_progress(100, "DOWNLOAD COMPLETE")
        return {
            "ok": True,
            "path": final_path,
            "title": title,
            "ext": os.path.splitext(final_path)[1].lstrip(".").upper(),
            "kind": kind,
        }
    except Exception as ex:
        if re.search(r"\.(m3u8|mp4|mov|webm|ts)(\?|$)", url, re.IGNORECASE) or "Unsupported URL" in str(ex):
            return _direct_ffmpeg_fallback(ff_exe, url, out_dir, kind, str(quality), audio_fmt, start_s, end_s)
        raise


def main():
    ap = argparse.ArgumentParser(description="Aether Project Image Paster & Universal Downloader")
    ap.add_argument("--mode", required=True, choices=["paste", "probe", "download"])
    ap.add_argument("--out-dir", default="")
    ap.add_argument("--url", default="")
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
            res = do_probe(args.url)
        else:
            res = do_download(args.url, args.out_dir, args.kind, args.quality, args.audio_fmt, args.start, args.end)
        emit_json(res)
    except Exception as ex:
        emit_json({"ok": False, "msg": str(ex)})


if __name__ == "__main__":
    main()
