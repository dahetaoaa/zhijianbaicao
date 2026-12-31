# -*- coding: utf-8 -*-
"""
Audio8 TTS 语音合成服务(独立进程,跑在 xtts conda 环境)
======================================================
启动(可起多个实例并行加速):
    conda activate xtts
    python tts_server.py            # 默认 8002
    python tts_server.py 8003       # 第二个实例

接口(本地):
    GET  /health      -> {"status":"ok"}
    POST /tts         -> body: {"text":"要合成的话", "reference_audio":"可选wav路径", "reference_text":"可选参考文本"}
                          返回: audio/wav 二进制
"""
import io
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import soundfile as sf
import torch
from transformers import AutoModel, AutoProcessor

MODEL_DIR = os.environ.get("XTTS_DIR", r"C:\Users\11\Desktop\hec\xtts")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8002   # 支持多实例: python tts_server.py 8003
SPEED = float(os.environ.get("TTS_SPEED", "1.25"))       # 语速倍率(1.0=原速,1.25=快25%)

# ---------- 启动加载 + 预热 ----------
t0 = time.time()
processor = AutoProcessor.from_pretrained(MODEL_DIR, trust_remote_code=True)
model = AutoModel.from_pretrained(MODEL_DIR, trust_remote_code=True,
                                  dtype=torch.bfloat16).eval().to("cuda")
print(f"[TTS服务] 模型加载 {time.time()-t0:.1f}s", flush=True)

lock = threading.Lock()

# ---------- 固定音色:所有句子共用同一段参考音频做声音克隆,保证音色一致 ----------
BASE = Path(__file__).resolve().parent
REF_WAV = BASE / "voice_ref.wav"      # 参考音频(想换音色:自己录一段 5~10 秒的wav替换它)
REF_TXT = BASE / "voice_ref.txt"      # 参考音频对应的文字稿


def _raw_synth(text: str):
    """不带参考音频的裸合成(只用来生成参考音频)"""
    inputs = processor(text=[text], return_tensors="pt")
    inputs = {k: v.to("cuda") for k, v in inputs.items()}
    with torch.inference_mode():
        output = model.generate(
            **inputs, max_new_tokens=2048, temperature=0.7, top_p=0.9,
            top_k=50, do_sample=True, return_dict_in_generate=True,
        )
        waveforms, lengths = model.decode_audio(output.codes)
    audio = waveforms[0, : int(lengths[0])].float().cpu().numpy()
    buf = io.BytesIO()
    sf.write(buf, audio, model.config.codec_sample_rate, format="WAV")
    return buf.getvalue(), len(audio) / model.config.codec_sample_rate


if not REF_WAV.exists():
    print("[TTS服务] 生成固定音色参考音频 ...", flush=True)
    REF_TEXT = "今天天气真不错,我们一起出去走走吧。"
    wav, dur = _raw_synth(REF_TEXT)
    REF_WAV.write_bytes(wav)
    REF_TXT.write_text(REF_TEXT, encoding="utf-8")
    print(f"[TTS服务] 参考音频已生成 ({dur:.1f}s) -> {REF_WAV.name}", flush=True)
else:
    REF_TEXT = REF_TXT.read_text(encoding="utf-8").strip()
print(f"[TTS服务] 使用固定音色: {REF_WAV.name}", flush=True)


def _stretch(audio, sr, speed):
    """变速:优先用 librosa 变速不变调,没有库就退回改变采样率(音调会略升)"""
    if abs(speed - 1.0) < 0.01:
        return audio, sr
    try:
        import librosa
        return librosa.effects.time_stretch(audio.astype(np.float32), rate=speed), sr
    except Exception:
        return audio, int(round(sr * speed))


def synthesize(text: str, ref_audio=None, ref_text=None, speed=None):
    """合成文字 -> (wav_bytes, 音频秒数);默认用固定参考音色克隆,保证每句音色一致"""
    kwargs = dict(text=[text], return_tensors="pt")
    if ref_audio:                    # 请求自带参考音频
        kwargs["reference_audio"] = [ref_audio]
        if ref_text:
            kwargs["reference_text"] = [ref_text]
    else:                            # 默认:固定音色
        kwargs["reference_audio"] = [str(REF_WAV)]
        kwargs["reference_text"] = [REF_TEXT]
    inputs = processor(**kwargs)
    inputs = {k: v.to("cuda") for k, v in inputs.items()}
    with torch.inference_mode():
        output = model.generate(
            **inputs, max_new_tokens=2048, temperature=0.7, top_p=0.9,
            top_k=50, do_sample=True, return_dict_in_generate=True,
        )
        waveforms, lengths = model.decode_audio(output.codes)
    audio = waveforms[0, : int(lengths[0])].float().cpu().numpy()
    audio, out_sr = _stretch(audio, model.config.codec_sample_rate,
                             speed if speed else SPEED)
    buf = io.BytesIO()
    sf.write(buf, audio, out_sr, format="WAV")
    return buf.getvalue(), len(audio) / out_sr


# 预热
t = time.time()
synthesize("你好。")
print(f"[TTS服务] 预热完成 {time.time()-t:.1f}s, 监听 http://127.0.0.1:{PORT}", flush=True)


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._json(200, {"status": "ok"})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/tts":
            self._json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            req = json.loads(self.rfile.read(length).decode("utf-8"))
            text = (req.get("text") or "").strip()
            if not text:
                self._json(400, {"error": "text 为空"})
                return
            t = time.time()
            with lock:
                wav, dur = synthesize(text, req.get("reference_audio"),
                                      req.get("reference_text"), req.get("speed"))
            cost = time.time() - t
            sp = req.get("speed") or SPEED
            print(f"[TTS服务] {len(text)}字 -> {dur:.2f}s音频 语速{sp}x 耗时{cost:.1f}s: {text[:24]}",
                  flush=True)
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(wav)))
            self.end_headers()
            self.wfile.write(wav)
        except Exception as e:
            print(f"[TTS服务] 出错: {type(e).__name__}: {e}", flush=True)
            self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def log_message(self, *a):   # 关掉默认访问日志
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
