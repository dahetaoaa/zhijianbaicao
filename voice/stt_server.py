# -*- coding: utf-8 -*-
"""
FireRedASR2-AED 语音识别服务(替换原 Kyutai STT)
================================================
支持: 中文(普通话+20多种方言) / 英文 / 中英混说 / 歌词

启动:
    python stt_server.py [端口]        # 默认 8015(与语音项目原端口一致)

接口:
    GET  /health     -> {"status":"ok"}
    POST /transcribe -> body 是 wav 二进制,返回 {"text","duration","cost","peak","rms"}
"""
import io
import json
import os
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

REPO = os.environ.get("FIRERED_REPO", "/home/Data/firered/FireRedASR2S")
MODEL_DIR = os.environ.get("FIRERED_MODEL", "/home/Data/firered/models/FireRedASR2-AED")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8015
TARGET_SR = 16000

sys.path.insert(0, REPO)

from fireredasr2s.fireredasr2 import FireRedAsr2, FireRedAsr2Config  # noqa: E402

print(f"[STT] 加载 FireRedASR2-AED: {MODEL_DIR}", flush=True)
t0 = time.time()
asr = FireRedAsr2.from_pretrained(
    "aed", MODEL_DIR,
    FireRedAsr2Config(use_gpu=torch.cuda.is_available(), use_half=False,
                      beam_size=3, nbest=1, decode_max_len=0,
                      softmax_smoothing=1.25, aed_length_penalty=0.6,
                      eos_penalty=1.0, return_timestamp=False),
)
print(f"[STT] 就绪 ({time.time()-t0:.1f}s) | GPU={torch.cuda.is_available()}", flush=True)

lock = threading.Lock()


def to_16k(wav_bytes: bytes):
    """任意采样率 wav -> 16kHz 单声道 float32(模型只接受 16k)"""
    data, sr = sf.read(io.BytesIO(wav_bytes), dtype="float32", always_2d=True)
    mono = data.mean(axis=1)
    if sr != TARGET_SR:
        import torchaudio
        mono = torchaudio.functional.resample(
            torch.from_numpy(mono), sr, TARGET_SR).numpy()
    return mono


def transcribe(wav_bytes: bytes):
    audio = to_16k(wav_bytes)
    dur = len(audio) / TARGET_SR
    peak = float(np.abs(audio).max()) if audio.size else 0.0
    rms = float(np.sqrt(np.mean(audio ** 2))) if audio.size else 0.0

    tmp = Path(tempfile.mkstemp(suffix=".wav")[1])
    try:
        sf.write(str(tmp), audio, TARGET_SR, subtype="PCM_16")
        with lock:
            res = asr.transcribe(["utt"], [str(tmp)])
    finally:
        tmp.unlink(missing_ok=True)

    # 兼容不同返回形态
    text = ""
    if isinstance(res, list) and res:
        text = (res[0] or {}).get("text", "")
    elif isinstance(res, dict):
        text = res.get("text", "")
    return text.strip(), dur, peak, rms


# 说明:不做静音预热 —— FireRedASR2 对纯静音/超短音频会做超长解码(甚至卡住),
# 模型本身加载只要几秒,首次真实请求略慢一点无妨。
print(f"[STT] 服务就绪,监听 http://127.0.0.1:{PORT}", flush=True)


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._json(200, {"status": "ok", "engine": "FireRedASR2-AED", "sample_rate": TARGET_SR})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/transcribe":
            self._json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            raw = self.rfile.read(length)
            if not raw:
                self._json(400, {"error": "音频为空"})
                return
            t = time.time()
            text, dur, peak, rms = transcribe(raw)
            cost = time.time() - t
            print(f"[STT] {dur:.2f}s 音频 峰值{peak:.3f} -> 耗时{cost:.2f}s | {text[:60]}", flush=True)
            self._json(200, {"text": text, "duration": round(dur, 2),
                             "cost": round(cost, 2), "peak": round(peak, 4),
                             "rms": round(rms, 4)})
        except Exception as e:
            print(f"[STT] 出错: {type(e).__name__}: {e}", flush=True)
            self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
