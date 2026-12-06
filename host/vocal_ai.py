import os
import sys
import wave
import time
import argparse
import urllib.request
import numpy as np

from aether_paths import find_core_file, get_writable_core_dir
from model_manager import ensure_model as mm_ensure_model, ensure_onnxruntime, _register_cuda_dlls

ort = ensure_onnxruntime("VOCAL AI")

KIM_URL = "https://huggingface.co/Politrees/UVR_resources/resolve/495f5b4625eb092fe1fbe336f0b67c847566e52e/MDXNet_models/Kim_Vocal_2.onnx"
NSNET2_URL = "https://raw.githubusercontent.com/NeonGeckoCom/nsnet2-denoiser/main/nsnet2_denoiser/nsnet2-20ms-48k-baseline.onnx"


def report(pct, msg):
    print(f"PROGRESS:{int(pct)}:{msg}", flush=True)


def get_models_dir():
    return get_writable_core_dir("models")


def ensure_model(filename, url, label):
    local_bundled = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "models", filename))
    if os.path.exists(local_bundled) and os.path.getsize(local_bundled) > 100000:
        return local_bundled
    found = find_core_file("models", filename, min_size=100000)
    if found:
        return found
    target = os.path.join(get_models_dir(), filename)
    if os.path.exists(target) and os.path.getsize(target) > 100000:
        return target
    report(8, f"DOWNLOADING {label.upper()} (CONNECTING)...")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    tmp = target + ".part"
    t_start = time.monotonic()
    t_last = t_start
    bytes_last = 0
    spd_mbps = 0.0
    done = 0
    with urllib.request.urlopen(req, timeout=180) as resp, open(tmp, "wb") as f:
        total = int(resp.headers.get("Content-Length") or 0)
        while True:
            buf = resp.read(262144)
            if not buf:
                break
            f.write(buf)
            done += len(buf)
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
                if total > 0:
                    tot_mb = max(0.1, total / 1048576.0)
                    pct = 8 + int(10 * min(1.0, done / float(total)))
                    report(pct, f"DOWNLOADING {label.upper()} ({done_mb:.1f} / {tot_mb:.1f} MB · {spd_mbps:.1f} MB/s)...")
                else:
                    report(12, f"DOWNLOADING {label.upper()} ({done_mb:.1f} MB · {spd_mbps:.1f} MB/s)...")
    os.replace(tmp, target)
    return target


def read_wav(path):
    with wave.open(path, "rb") as wf:
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        sr = wf.getframerate()
        nframes = wf.getnframes()
        raw = wf.readframes(nframes)

    if sw == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    elif sw == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        raise ValueError(f"Unsupported sample width: {sw}")

    data = data.reshape(-1, ch).T
    if ch == 1:
        data = np.vstack([data, data])
    elif ch > 2:
        data = data[:2]
    return data, sr


def write_wav(path, audio_2ch, sr):
    peak = float(np.max(np.abs(audio_2ch))) if audio_2ch.size else 0.0
    if peak > 0.96:
        audio_2ch = audio_2ch * (0.96 / peak)
    clipped = np.clip(audio_2ch.T, -1.0, 1.0)
    pcm = (clipped * 32767.0).astype(np.int16)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(int(sr))
        wf.writeframes(pcm.tobytes())


def resample_2ch(audio, src_sr, dst_sr):
    if src_sr == dst_sr:
        return audio
    n_src = audio.shape[1]
    n_dst = max(1, int(round(n_src * (dst_sr / float(src_sr)))))
    x_old = np.linspace(0.0, 1.0, n_src, endpoint=False)
    x_new = np.linspace(0.0, 1.0, n_dst, endpoint=False)
    out = np.empty((audio.shape[0], n_dst), dtype=np.float32)
    for c in range(audio.shape[0]):
        out[c] = np.interp(x_new, x_old, audio[c]).astype(np.float32)
    return out


def open_ort_session(model_path, prefer_gpu=True):
    try:
        vram_gb = int(os.environ.get("AETHER_VRAM_LIMIT_GB", "8") or "8")
    except ValueError:
        vram_gb = 8
    opts = ort.SessionOptions()
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    opts.enable_mem_pattern = (vram_gb == 0 or vram_gb >= 8)
    opts.execution_mode = ort.ExecutionMode.ORT_PARALLEL if vram_gb == 0 else ort.ExecutionMode.ORT_SEQUENTIAL
    _register_cuda_dlls(ort)
    avail = ort.get_available_providers()
    if prefer_gpu:
        providers = []
        if "CUDAExecutionProvider" in avail:
            providers.append("CUDAExecutionProvider")
        if "DmlExecutionProvider" in avail:
            providers.append(("DmlExecutionProvider", {"device_id": 0}))
        providers.append("CPUExecutionProvider")
    else:
        providers = ["CPUExecutionProvider"]
    try:
        sess = ort.InferenceSession(model_path, sess_options=opts, providers=providers)
    except Exception:
        sess = ort.InferenceSession(model_path, sess_options=opts, providers=["CPUExecutionProvider"])
    active = sess.get_providers()[0]
    tag = "GPU" if "Dml" in active or "CUDA" in active else "CPU"
    return sess, tag


def separate_mdx_vocals(audio_44k, model_path):
    n_fft = 7680
    hop = 1024
    dim_f = 3072
    dim_t = 256
    chunk_size = hop * (dim_t - 1)  # 261,120 samples (~5.92s)
    pad = n_fft // 2  # 3840
    n_bins = n_fft // 2 + 1  # 3841

    win = np.hanning(n_fft + 1)[:-1].astype(np.float32)
    win_sq = win * win

    padded_len = chunk_size + 2 * pad
    ola_norm = np.zeros(padded_len, dtype=np.float32)
    for i in range(dim_t):
        s = i * hop
        ola_norm[s : s + n_fft] += win_sq
    ola_norm = np.maximum(ola_norm, 1e-8)

    sess, dev_tag = open_ort_session(model_path, prefer_gpu=True)
    in_name = sess.get_inputs()[0].name
    out_name = sess.get_outputs()[0].name

    n_samples = audio_44k.shape[1]
    overlap = 24576  # ~0.56s edge overlap for seamless artifact-free stitching
    step = chunk_size - overlap
    ramp = (0.5 * (1.0 - np.cos(np.pi * np.arange(overlap, dtype=np.float32) / overlap))).astype(np.float32)
    fade = np.ones(chunk_size, dtype=np.float32)
    fade[:overlap] = ramp
    fade[-overlap:] = ramp[::-1]

    starts = list(range(0, max(1, n_samples - overlap), step))
    if not starts:
        starts = [0]
    if len(starts) > 1 and starts[-1] >= n_samples:
        starts.pop()

    out_acc = np.zeros((2, n_samples), dtype=np.float32)
    norm_acc = np.zeros(n_samples, dtype=np.float32)
    total = len(starts)

    for idx, start in enumerate(starts):
        end = min(n_samples, start + chunk_size)
        seg_len = end - start
        chunk = np.zeros((2, chunk_size), dtype=np.float32)
        chunk[:, :seg_len] = audio_44k[:, start:end]

        padded = np.pad(chunk, ((0, 0), (pad, pad)), mode="reflect")
        frames = np.lib.stride_tricks.sliding_window_view(padded, n_fft, axis=1)[:, ::hop, :]
        spec = np.fft.rfft(frames * win, axis=-1)[:, :, :dim_f]
        spec_t = np.transpose(spec, (0, 2, 1))

        inp = np.stack(
            [spec_t[0].real, spec_t[0].imag, spec_t[1].real, spec_t[1].imag], axis=0
        )[None, ...].astype(np.float32)

        pred = sess.run([out_name], {in_name: inp})[0]

        full_spec = np.zeros((2, dim_t, n_bins), dtype=np.complex64)
        full_spec[0, :, :dim_f] = (pred[0, 0] + 1j * pred[0, 1]).T
        full_spec[1, :, :dim_f] = (pred[0, 2] + 1j * pred[0, 3]).T

        istft_frames = np.fft.irfft(full_spec, n=n_fft, axis=-1).astype(np.float32) * win
        recon_pad = np.zeros((2, padded_len), dtype=np.float32)
        for fi in range(dim_t):
            s = fi * hop
            recon_pad[:, s : s + n_fft] += istft_frames[:, fi, :]

        recon_pad /= ola_norm
        recon_chunk = recon_pad[:, pad : pad + chunk_size]

        w_seg = fade[:seg_len].copy()
        if idx == 0:
            w_seg[:min(overlap, seg_len)] = 1.0
        if idx == total - 1:
            w_seg[max(0, seg_len - overlap):] = 1.0
        out_acc[:, start:end] += recon_chunk[:, :seg_len] * w_seg
        norm_acc[start:end] += w_seg

        pct = 15 + int(((idx + 1) / float(total)) * 78)
        report(pct, f"ISOLATING VOCALS ({dev_tag} AI {idx + 1}/{total})...")

    out_acc /= np.maximum(norm_acc, 1e-6)
    return out_acc


def denoise_nsnet2_48k(audio_48k, model_path):
    n_win = 960
    n_fft = 1024
    n_hop = 512

    win = np.sqrt(np.hanning(n_win + 1)[:-1]).astype(np.float32)
    awin = np.zeros_like(win)
    for k in range(n_hop):
        idx = np.arange(k, n_win, n_hop)
        h = win[idx]
        awin[idx] = h / np.maximum(np.sum(h * h), 1e-12)

    # GRU-based model runs fastest and most deterministically on CPUExecutionProvider
    sess, _ = open_ort_session(model_path, prefer_gpu=False)
    in_name = sess.get_inputs()[0].name
    out_name = sess.get_outputs()[0].name

    n_samples = audio_48k.shape[1]
    out_2ch = np.zeros_like(audio_48k)

    # Process in bounded 30-second frame slices with GRU warmup overlap
    chunk_frames = 2800
    ctx_frames = 128

    for ch in range(2):
        sig = audio_48k[ch]
        padded = np.pad(sig, (n_hop, n_hop), mode="constant")
        frames = np.lib.stride_tricks.sliding_window_view(padded, n_win)[::n_hop]
        n_total = frames.shape[0]
        spec = np.fft.rfft(frames * win, n=n_fft, axis=-1)
        pwr = np.maximum(spec.real ** 2 + spec.imag ** 2, 1e-12)
        feat = np.log10(pwr).astype(np.float32)

        gains = np.empty((n_total, spec.shape[1]), dtype=np.float32)
        num_chunks = max(1, int(np.ceil(n_total / float(chunk_frames))))
        for ci, start_f in enumerate(range(0, n_total, chunk_frames)):
            end_f = min(n_total, start_f + chunk_frames)
            ctx_start = max(0, start_f - ctx_frames)
            sub_gains = sess.run([out_name], {in_name: feat[ctx_start:end_f][None, ...]})[0][0]
            trim_off = start_f - ctx_start
            gains[start_f:end_f] = sub_gains[trim_off:]
            pct = 12 + int(((ch * num_chunks + ci + 1) / float(2 * num_chunks)) * 80)
            report(pct, f"DENOISING SCENE CH {ch + 1}/2 · {ci + 1}/{num_chunks} (NSNET2 AI)...")

        gains = np.clip(gains, 10 ** (-80 / 20), 1.0).astype(np.float32)

        out_spec = spec * gains
        out_frames = np.fft.irfft(out_spec, n=n_fft, axis=-1)[:, :n_win].astype(np.float32) * awin

        recon = np.zeros(padded.shape[0] + n_win, dtype=np.float32)
        for fi in range(n_total):
            s = fi * n_hop
            recon[s : s + n_win] += out_frames[fi]

        out_2ch[ch] = recon[n_hop : n_hop + n_samples]

    return out_2ch


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("input_wav")
    parser.add_argument("output_wav")
    parser.add_argument("--mode", default="music", choices=["music", "noise"])
    args = parser.parse_args()

    report(5, "LOADING AUDIO FOR NEURAL ENGINE...")
    audio, orig_sr = read_wav(args.input_wav)
    orig_len = audio.shape[1]

    if args.mode == "noise":
        model_path = mm_ensure_model("audio", "nsnet2", progress_cb=report)
        audio_48k = resample_2ch(audio, orig_sr, 48000)
        clean_48k = denoise_nsnet2_48k(audio_48k, model_path)
        vocals = resample_2ch(clean_48k, 48000, orig_sr)
    else:
        model_path = mm_ensure_model("audio", "kim_vocal_2", progress_cb=report)
        audio_44k = resample_2ch(audio, orig_sr, 44100)
        vocals_44k = separate_mdx_vocals(audio_44k, model_path)
        vocals = resample_2ch(vocals_44k, 44100, orig_sr)

    if vocals.shape[1] > orig_len:
        vocals = vocals[:, :orig_len]
    elif vocals.shape[1] < orig_len:
        vocals = np.pad(vocals, ((0, 0), (0, orig_len - vocals.shape[1])))

    report(96, "WRITING STUDIO VOCAL STEM...")
    write_wav(args.output_wav, vocals, orig_sr)
    report(100, "VOCALS ISOLATED (AI)")


if __name__ == "__main__":
    main()
