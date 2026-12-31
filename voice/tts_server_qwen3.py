# -*- coding: utf-8 -*-
"""Qwen3-TTS 服务(与旧 Audio8 服务同接口,便于直接替换)

接口:
    GET  /health                     -> {"status":"ok", ...}
    POST /tts  {"text":..., "speed":1.0, "instruct":"..."}
               -> WAV 字节流 (audio/wav)

用法: python tts_server_qwen3.py 8006

★ 音色一致性(2026-10-11 修改)
    原来每句都走 generate_voice_design(靠文字描述现"设计"音色),采样又是随机的
    (temperature 0.9 / top_p 1.0),所以**同一句话在不同实例、不同句子上音色和语气都不
    一样**(实测同一句"我再问一个情况…"在 8006/8007 上是 298.7Hz vs 195.9Hz,差了一个
    八度)。现在改成:
      1) 启动时用固定参考音色(voice/voice_ref.wav + voice_ref.txt)算一次
         voice_clone_prompt,之后每句都复用它 -> 音色统一;
      2) 采样参数收紧(temperature 0.7 / top_p 0.9 / top_k 30)+ 固定随机种子,
         语气也不会每句飘。
    想回到"文字设计音色":设 QWEN3TTS_MODE=design。
"""
import io
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8006
ROOT = Path(os.environ.get("ZJBC_ROOT", "/home/Data/zhijianbaicao"))
MODEL_DIR = os.environ.get("QWEN3TTS_DIR", str(ROOT / "voice" / "models" / "qwen3tts"))
DEFAULT_INSTRUCT = os.environ.get(
    "QWEN3TTS_INSTRUCT",
    "一个慈祥的老中医")
LANGUAGE = os.environ.get("QWEN3TTS_LANG", "Chinese")
SPEED = float(os.environ.get("TTS_SPEED", "1.0"))

# ---- 音色一致性相关 ----
MODE = os.environ.get("QWEN3TTS_MODE", "clone").strip().lower()   # clone / design
REF_WAV = os.environ.get("QWEN3TTS_REF_WAV", str(ROOT / "voice" / "voice_ref.wav"))
REF_TXT = os.environ.get("QWEN3TTS_REF_TXT", str(ROOT / "voice" / "voice_ref.txt"))
SEED = int(os.environ.get("QWEN3TTS_SEED", "1234"))               # 0 = 不定种子
# 音高归一化:默认 0 = 关闭。
# 用户实测"变调后音色更奇怪" —— librosa 的 pitch_shift 是相位声码器,±几个半音就有金属感/失真。
# 需要时用 QWEN3TTS_F0=230 打开,幅度用 QWEN3TTS_MAX_SHIFT 限制。
TARGET_F0 = float(os.environ.get("QWEN3TTS_F0", "0"))
MAX_SHIFT_SEMITONES = float(os.environ.get("QWEN3TTS_MAX_SHIFT", "2.0"))
# 收紧采样:语气/音高更稳(原模型 config 是 0.9/1.0/50)
GEN_KWARGS = dict(
    # 贴近模型自带配置(0.9 / 1.0 / 50),只略收一点:既稳又自然
    temperature=float(os.environ.get("QWEN3TTS_TEMP", "0.85")),
    top_p=float(os.environ.get("QWEN3TTS_TOP_P", "0.95")),
    top_k=int(os.environ.get("QWEN3TTS_TOP_K", "40")),
    repetition_penalty=1.05,
    max_new_tokens=3072,
)

print(f"[Qwen3TTS:{PORT}] 加载模型 {MODEL_DIR} ...", flush=True)
t0 = time.time()
from qwen_tts import Qwen3TTSModel    # noqa: E402

model = Qwen3TTSModel.from_pretrained(
    MODEL_DIR, device_map="cuda:0" if torch.cuda.is_available() else "cpu",
    dtype=torch.bfloat16 if torch.cuda.is_available() else torch.float32)
lock = threading.Lock()

# ---- 固定音色:启动时算一次 clone prompt,之后所有句子共用 ----
CLONE_PROMPT = None
REF_TEXT = ""
if MODE == "clone":
    try:
        ref_wav = Path(REF_WAV)
        ref_txt = Path(REF_TXT)
        if ref_wav.exists():
            REF_TEXT = ref_txt.read_text(encoding="utf-8").strip() if ref_txt.exists() else ""
            items = model.create_voice_clone_prompt(
                ref_audio=str(ref_wav), ref_text=REF_TEXT or None)
            try:
                CLONE_PROMPT = model._prompt_items_to_voice_clone_prompt(items)
            except Exception:
                CLONE_PROMPT = items
            print(f"[Qwen3TTS:{PORT}] 固定音色就绪: {ref_wav.name} "
                  f"({ref_wav.stat().st_size/1024:.0f}KB) 参考文本 {len(REF_TEXT)} 字", flush=True)
        else:
            print(f"[Qwen3TTS:{PORT}] 找不到参考音色 {ref_wav},退回文字设计音色", flush=True)
    except Exception as e:
        print(f"[Qwen3TTS:{PORT}] 固定音色初始化失败({type(e).__name__}: {e}),退回文字设计音色",
              flush=True)
        CLONE_PROMPT = None

print(f"[Qwen3TTS:{PORT}] 模型就绪 {time.time()-t0:.1f}s | 模式="
      f"{'固定音色(clone)' if CLONE_PROMPT is not None else '文字设计(design)'} | "
      f"采样 T={GEN_KWARGS['temperature']} top_p={GEN_KWARGS['top_p']} "
      f"top_k={GEN_KWARGS['top_k']} seed={SEED}", flush=True)


def _stretch(audio: np.ndarray, sr: int, rate: float):
    """变速不变调(与旧服务一致,用 librosa)"""
    if not rate or abs(rate - 1.0) < 0.01:
        return audio, sr
    try:
        import librosa

        y = librosa.effects.time_stretch(audio.astype(np.float32), rate=float(rate))
        return y, sr
    except Exception:
        # 退化:改采样率声明(播放端会相应变快/变慢)
        return audio, int(round(sr * float(rate)))


def normalize_pitch(audio: np.ndarray, sr: int,
                    target_f0: float = None, max_shift: float = None):
    """把中位基频拉到 target_f0(限幅),返回 (音频, 修正半音数)

    target_f0 <= 0 表示不处理。注意:参数显式传入,不用 global
    (在函数里先读全局再声明 global 会直接编译报错,服务起不来)。
    """
    target = TARGET_F0 if target_f0 is None else float(target_f0)
    limit = MAX_SHIFT_SEMITONES if max_shift is None else float(max_shift)
    if target <= 0 or audio.size < sr // 2:
        return audio, 0.0
    try:
        import librosa

        f0 = librosa.yin(audio.astype(np.float32), fmin=70, fmax=400, sr=sr)
        f0 = f0[np.isfinite(f0)]
        voiced = f0[(f0 > 80) & (f0 < 350)]
        if voiced.size < 10:
            return audio, 0.0
        cur = float(np.median(voiced))
        if cur <= 0:
            return audio, 0.0
        steps = 12.0 * float(np.log2(target / cur))
        steps = max(-limit, min(limit, steps))
        if abs(steps) < 0.15:
            return audio, 0.0
        return librosa.effects.pitch_shift(
            audio.astype(np.float32), sr=sr, n_steps=steps), round(steps, 2)
    except Exception as e:
        print(f"[Qwen3TTS:{PORT}] 音高归一化跳过: {type(e).__name__}: {e}", flush=True)
        return audio, 0.0


def _num(req, key, default):
    v = req.get(key)
    try:
        return float(v) if v is not None and v != "" else default
    except (TypeError, ValueError):
        return default


def synthesize(text: str, instruct: str = "", speed: float = 0.0, req: dict = None):
    """合成 -> (wav_bytes, 秒数)

    req 里可逐条覆盖: seed / temperature / top_p / top_k / f0 / max_shift / no_pitch_norm
    (便于做音色对比试听;前端也能按需传)
    """
    req = req or {}
    ins = (instruct or req.get("instruct") or DEFAULT_INSTRUCT).strip()
    seed = int(_num(req, "seed", SEED))
    gen = dict(GEN_KWARGS)
    gen["temperature"] = _num(req, "temperature", gen["temperature"])
    gen["top_p"] = _num(req, "top_p", gen["top_p"])
    gen["top_k"] = int(_num(req, "top_k", gen["top_k"]))
    f0 = 0.0 if req.get("no_pitch_norm") else _num(req, "f0", TARGET_F0)
    max_shift = _num(req, "max_shift", MAX_SHIFT_SEMITONES)
    with lock:
        if seed:
            # 固定种子:每句的采样噪声一致 -> 语气不会一句一个样
            torch.manual_seed(SEED)
        if CLONE_PROMPT is not None:
            wavs, sr = model.generate_voice_clone(
                text=text, language=LANGUAGE, voice_clone_prompt=CLONE_PROMPT, **gen)
        else:
            wavs, sr = model.generate_voice_design(
                text=text, language=LANGUAGE, instruct=ins, **gen)
    audio = np.asarray(wavs[0], dtype=np.float32).reshape(-1)
    audio, steps = normalize_pitch(audio, int(sr), f0, max_shift)
    audio, out_sr = _stretch(audio, int(sr), speed or SPEED)
    if steps:
        print(f"[Qwen3TTS:{PORT}] 音高归一化 {steps:+.2f} 半音 -> 约 {f0:.0f}Hz", flush=True)
    buf = io.BytesIO()
    sf.write(buf, audio, int(out_sr), format="WAV", subtype="PCM_16")
    return buf.getvalue(), len(audio) / float(out_sr)


# 预热
try:
    _t = time.time()
    synthesize("你好。")
    print(f"[Qwen3TTS:{PORT}] 预热完成 {time.time()-_t:.1f}s, 监听 http://127.0.0.1:{PORT}", flush=True)
except Exception as e:
    print(f"[Qwen3TTS:{PORT}] 预热失败: {type(e).__name__}: {e}", flush=True)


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
            self._json(200, {"status": "ok",
                             "engine": "Qwen3-TTS-12Hz-1.7B-VoiceDesign",
                             "mode": "clone" if CLONE_PROMPT is not None else "design",
                             "ref": Path(REF_WAV).name if CLONE_PROMPT is not None else "",
                             "instruct": DEFAULT_INSTRUCT,
                             "seed": SEED, "target_f0": TARGET_F0,
                             "max_shift_semitones": MAX_SHIFT_SEMITONES,
                             **{k: GEN_KWARGS[k] for k in
                                ("temperature", "top_p", "top_k")}})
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
            wav, dur = synthesize(text, req.get("instruct") or "",
                                  float(req.get("speed") or 0), req)
            cost = time.time() - t
            print(f"[Qwen3TTS:{PORT}] {len(text)}字 -> {dur:.2f}s音频 耗时{cost:.1f}s: {text[:24]}",
                  flush=True)
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(wav)))
            self.end_headers()
            self.wfile.write(wav)
        except Exception as e:
            print(f"[Qwen3TTS:{PORT}] 出错: {type(e).__name__}: {e}", flush=True)
            self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
