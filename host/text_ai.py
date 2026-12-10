"""
Aether Hardware-Adaptive AI Speech-to-Text Engine (Captions & Word Timestamps)
- Uses faster-whisper (CTranslate2) downloaded on demand into <Core>/models/whisper/
- Baseline (i3 4c/8t, 16GB RAM, DirectML-only 4GB GPU): INT8 CPU with thread cap leaving AE responsive
- Studio (CUDA GPU 6GB+/8GB+): auto-upgrades to CUDA FP16 / INT8_FLOAT16 with graceful CPU fallback
Streams 'PROGRESS:<pct>:<msg>' lines for real-time CEP UI progress.
"""
import argparse
import json
import os
import subprocess
import sys
import time
import wave

import numpy as np

from aether_paths import get_writable_core_dir
from model_manager import WHISPER_CATALOG, ensure_faster_whisper, ensure_whisper_model, get_ffmpeg_exe, get_hardware_profile

# Route all HuggingFace / CTranslate2 / Pip caches strictly inside active Core
_cache_root = get_writable_core_dir("cache")
_tmp_root = os.path.join(_cache_root, "tmp")
os.makedirs(_tmp_root, exist_ok=True)
os.environ["XDG_CACHE_HOME"] = _cache_root
os.environ["HF_HOME"] = os.path.join(_cache_root, "huggingface")
os.environ["HUGGINGFACE_HUB_CACHE"] = os.path.join(_cache_root, "huggingface", "hub")
os.environ["TMP"] = _tmp_root
os.environ["TEMP"] = _tmp_root


def progress(pct, msg):
    print(f"PROGRESS:{int(max(0, min(100, pct)))}:{msg}", flush=True)


def extract_wav_16k(ffmpeg_exe, src_path, start_s, dur_s, out_wav, ff_threads):
    """Extract only the target time span as tiny 16 kHz mono 16-bit WAV (~1.9 MB/min) & return float32 waveform."""
    cmd = [ffmpeg_exe, "-y", "-hide_banner", "-loglevel", "error", "-threads", str(ff_threads)]
    if start_s and start_s > 0.0005:
        cmd += ["-ss", f"{start_s:.6f}"]
    cmd += ["-i", src_path]
    if dur_s and dur_s > 0.0:
        cmd += ["-t", f"{dur_s:.6f}"]
    cmd += [
        "-vn", "-acodec", "pcm_s16le",
        "-ar", "16000", "-ac", "1",
        out_wav,
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0 or not os.path.isfile(out_wav) or os.path.getsize(out_wav) < 128:
        err = (proc.stderr or b"").decode(errors="ignore").strip()
        raise RuntimeError(err or "No readable audio track found in selected clip.")
    with wave.open(out_wav, "rb") as wf:
        raw_pcm = wf.readframes(wf.getnframes())
    # Bypass PyAV (av.open metadata_errors incompatibility in newer PyAV wheels) cleanly using exact 16kHz float32 PCM
    return np.frombuffer(raw_pcm, dtype=np.int16).astype(np.float32) * np.float32(1.0 / 32768.0)


def resolve_whisper_runtime(hw):
    """Choose best CTranslate2 device & compute type without crashing when CUDA DLLs are absent."""
    use_cuda = False
    try:
        import ctranslate2
        if ctranslate2.get_cuda_device_count() > 0:
            use_cuda = True
    except Exception:
        use_cuda = False

    if use_cuda:
        vram_gb = hw["vram_gb"]
        ctype = "float16" if (vram_gb == 0 or vram_gb >= 8) else "int8_float16"
        return "cuda", ctype, hw["ort_threads"]

    return "cpu", "int8", hw["ort_threads"]


def load_whisper_model(fw_mod, model_id, model_dir, hw):
    device, ctype, cpu_threads = resolve_whisper_runtime(hw)
    attempts = [(device, ctype)]
    if device == "cuda":
        attempts.append(("cpu", "int8"))

    last_exc = None
    for dev, ct in attempts:
        try:
            kwargs = {
                "device": dev,
                "compute_type": ct,
                "local_files_only": True,
            }
            if dev == "cpu":
                kwargs["cpu_threads"] = cpu_threads
            progress(28, f"LOADING WHISPER {model_id.upper()} ({dev.upper()} · {ct.upper()})...")
            model = fw_mod.WhisperModel(model_dir, **kwargs)
            return model, dev, ct
        except Exception as exc:
            last_exc = exc
            if dev == "cuda":
                progress(29, "CUDA RUNTIME UNAVAILABLE — SWITCHING TO INT8 CPU...")
                continue
            raise
    raise last_exc


def main():
    ap = argparse.ArgumentParser(description="Aether AI Auto Captions & Word Timing Engine")
    ap.add_argument("--input", required=True, help="Source audio or video path")
    ap.add_argument("--output", required=True, help="Output JSON transcript path")
    ap.add_argument("--model", default="base", choices=list(WHISPER_CATALOG.keys()))
    ap.add_argument("--lang", default="auto", help="Language code or 'auto'")
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--dur", type=float, default=0.0)
    ap.add_argument("--vad", type=int, default=1)
    args = ap.parse_args()

    if not os.path.exists(args.input):
        raise FileNotFoundError(f"Source audio file not found: {args.input}")

    hw = get_hardware_profile()
    ffmpeg_exe = get_ffmpeg_exe()

    progress(4, "CHECKING SPEECH ENGINE...")
    fw_mod = ensure_faster_whisper(tag="TEXT AI", progress_cb=progress)
    model_dir = ensure_whisper_model(args.model, progress_cb=progress)

    tmp_wav = os.path.join(_tmp_root, f"aether_text_{os.getpid()}.wav")

    try:
        progress(24, "EXTRACTING 16KHZ AUDIO...")
        audio_f32 = extract_wav_16k(ffmpeg_exe, args.input, args.start, args.dur, tmp_wav, hw["ff_threads"])
        clip_dur_est = round(len(audio_f32) / 16000.0, 3)

        model, dev, ctype = load_whisper_model(fw_mod, args.model, model_dir, hw)

        lang_arg = None if (not args.lang or args.lang == "auto") else args.lang
        beam = 2 if (hw["is_low_ram"] and args.model in ("medium", "large-v3-turbo") and dev == "cpu") else 5

        def run_transcribe(cur_model, cur_dev, cur_vad):
            kw = {
                "word_timestamps": True,
                "beam_size": beam,
                "vad_filter": bool(cur_vad),
                "language": lang_arg,
            }
            if cur_vad:
                kw["vad_parameters"] = {"min_silence_duration_ms": 350}
            progress(32, f"TRANSCRIBING AUDIO ({args.model.upper()} · {cur_dev.upper()})...")
            seg_gen, info_obj = cur_model.transcribe(audio_f32, **kw)
            segs_collected = []
            last_pct = 32
            for seg in seg_gen:
                txt = (getattr(seg, "text", "") or "").strip()
                if not txt:
                    continue
                words_out = []
                for w in (getattr(seg, "words", None) or []):
                    w_txt = (getattr(w, "word", "") or "").strip()
                    if not w_txt:
                        continue
                    words_out.append({
                        "word": w_txt,
                        "start": round(float(w.start), 3),
                        "end": round(float(w.end), 3),
                    })
                s_t = round(float(seg.start), 3)
                e_t = round(float(seg.end), 3)
                segs_collected.append({
                    "start": s_t,
                    "end": max(s_t + 0.05, e_t),
                    "text": txt,
                    "words": words_out,
                })
                d_ref = float(getattr(info_obj, "duration", 0.0) or clip_dur_est or 0.0)
                if d_ref > 0.1:
                    pct = min(94, 32 + int((e_t / d_ref) * 62.0))
                    if pct >= last_pct + 4:
                        last_pct = pct
                        progress(pct, f"TRANSCRIBING · {len(segs_collected)} LINES...")
            return segs_collected, info_obj

        try:
            segments_out, info = run_transcribe(model, dev, bool(args.vad))
        except Exception as tr_exc:
            err_l = str(tr_exc).lower()
            if dev == "cuda" and any(k in err_l for k in ("cublas", "cudnn", "cuda", "nvrtc", "library")):
                progress(30, "CUDA KERNEL DLL MISSING — CONTINUING ON INT8 CPU...")
                try:
                    del model
                    import gc
                    gc.collect()
                except Exception:
                    pass
                dev, ctype = "cpu", "int8"
                model = fw_mod.WhisperModel(model_dir, device="cpu", compute_type="int8", cpu_threads=hw["ort_threads"], local_files_only=True)
                try:
                    segments_out, info = run_transcribe(model, dev, bool(args.vad))
                except Exception:
                    if args.vad:
                        segments_out, info = run_transcribe(model, dev, False)
                    else:
                        raise
            elif args.vad:
                segments_out, info = run_transcribe(model, dev, False)
            else:
                raise tr_exc

        clip_dur = float(getattr(info, "duration", 0.0) or clip_dur_est or 0.0)

        try:
            with open(os.path.join(model_dir, ".ready.json"), "w", encoding="utf-8") as rfh:
                json.dump({"id": args.model, "device": dev, "computeType": ctype, "ready": True}, rfh)
        except Exception:
            pass

        out_dir = os.path.dirname(os.path.abspath(args.output))
        os.makedirs(out_dir, exist_ok=True)
        payload = {
            "language": getattr(info, "language", lang_arg or "en"),
            "duration": round(clip_dur, 3),
            "model": args.model,
            "device": dev,
            "computeType": ctype,
            "segments": segments_out,
        }
        with open(args.output, "w", encoding="utf-8") as ofh:
            json.dump(payload, ofh, ensure_ascii=False)

        progress(100, f"READY · {len(segments_out)} CAPTION SEGMENTS")
    finally:
        try:
            if os.path.exists(tmp_wav):
                os.remove(tmp_wav)
        except Exception:
            pass


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR:{exc}", file=sys.stderr, flush=True)
        sys.exit(1)
