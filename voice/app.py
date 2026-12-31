# -*- coding: utf-8 -*-
"""
语音对话服务(后端 + 网页前端)
==============================
大模型流式回答 -> 按句切分 -> 逐句语音合成 -> 实时推送到网页播放

启动(Anaconda Prompt):
    conda activate yyhc
    cd C:\\Users\\11\\Desktop\\hec\\voice
    python app.py

浏览器打开:  http://127.0.0.1:8001
"""
# ---------- 语音合成跑在独立的 xtts 环境进程里(tts_server.py, 8002 端口) ----------
import os

os.environ.setdefault("TRANSFORMERS_VERBOSITY", "error")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import base64
import json
import queue
import re
import threading
import time
from pathlib import Path

import requests as http
import torch
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel
from transformers import AutoModelForImageTextToText, AutoProcessor, TextIteratorStreamer

# ------------------------- 配置 -------------------------
BASE = Path(__file__).resolve().parent
LLM_DIR = os.environ.get("LLM_DIR", r"C:\Users\11\Desktop\hec\qwen")   # 大模型目录
CHAT_PAGE = BASE / "index.html"
PORT = int(os.environ.get("APP_PORT", 8001))
HOST = "0.0.0.0"                                         # 允许局域网访问

# HTTPS 证书(浏览器只有在 https 或 localhost 下才允许用麦克风)
CERT_FILE = BASE.parent / "certs" / "server.crt"   # 证书统一放在项目根 certs/(与 5008 共用)
KEY_FILE = BASE.parent / "certs" / "server.key"
USE_HTTPS = CERT_FILE.exists() and KEY_FILE.exists()

# Audio8 TTS 服务(xtts 环境),可开多个实例并行合成:8002 / 8003 / ...
TTS_PORTS = tuple(int(p) for p in os.environ.get("TTS_PORTS", "8002,8003,8004").split(",") if p.strip())
STT_URL = os.environ.get("STT_URL", "http://127.0.0.1:8005")   # Kyutai STT 服务(stt 环境)

SYSTEM_PROMPT = (
    "你是一个语音助手,你的回答会被朗读出来。请遵守:\n"
    "1. 用口语化的中文回答,像正常说话一样,内容要完整、有条理;\n"
    "2. 根据问题给出充分的回答,该详细时就详细,不要敷衍;\n"
    "3. 不要使用任何 Markdown 格式(不要用 **、#、`、-、表格、代码块);\n"
    "4. 不要输出 emoji 和特殊符号,数字用正常写法即可。"
)
DEFAULT_VOICE = "温柔亲切的年轻女声,语速适中,语气自然"

LLM_GEN = dict(max_new_tokens=512, do_sample=True, temperature=0.7, top_p=0.8, top_k=20)

# 句子切分:句末标点(。!?;…)换行也算;逗号用于超长句兜底切分
SENT_END = "。!?！？；;…\n"
COMMA = "，,、:："

llm_lock = threading.Lock()   # 大模型串行
tts_lock = threading.Lock()   # 语音服务调用串行


# ------------------------- 启动:预加载大模型 -------------------------
t_all = time.time()

print("[启动] 加载大模型 Qwen3.5-0.8B ...")
t = time.time()
processor = AutoProcessor.from_pretrained(LLM_DIR)
llm = AutoModelForImageTextToText.from_pretrained(
    LLM_DIR, dtype=torch.bfloat16, device_map="auto"
).eval()
print(f"[启动] 大模型就绪 ({time.time()-t:.1f}s)")

# 预热:让 CUDA 内核/显存分配提前就位,避免第一次请求慢
print("[启动] 预热中...")
t = time.time()
with llm_lock, torch.inference_mode():
    warm_ids = processor.tokenizer("你好", return_tensors="pt").to(llm.device)
    llm.generate(**warm_ids, max_new_tokens=3, do_sample=False)
free, total = torch.cuda.mem_get_info()
print(f"[启动] 预热完成 ({time.time()-t:.1f}s) | 本进程显存 {(total-free)/1024**3:.1f}/{total/1024**3:.1f} GB")

# 检查语音服务(xtts 环境的 tts_server.py,可多实例并行)
TTS_URLS = []
for _p in TTS_PORTS:
    try:
        http.get(f"http://127.0.0.1:{_p}/health", timeout=3)
        TTS_URLS.append(f"http://127.0.0.1:{_p}")
    except Exception:
        pass
if TTS_URLS:
    print(f"[启动] 语音服务在线 {len(TTS_URLS)} 个: {', '.join(TTS_URLS)} (并行合成)")
else:
    print("[启动] 警告: 没有在线的语音服务!请先在 xtts 环境启动 tts_server.py,否则只有文字没有声音")

# 检查语音识别服务(stt 环境的 stt_server.py)
try:
    http.get(f"{STT_URL}/health", timeout=5)
    print(f"[启动] 语音识别服务在线: {STT_URL} [OK]")
except Exception:
    print(f"[启动] 提示: 语音识别服务不在线({STT_URL}),麦克风输入不可用(文字聊天不受影响)")
print(f"[启动] 总启动耗时 {time.time()-t_all:.1f}s")

app = FastAPI(title="Qwen 语音对话服务")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


# ------------------------- 文本清洗 -------------------------
_CODE_BLOCK = re.compile(r"```.*?```", re.S)
_INLINE_CODE = re.compile(r"`([^`]*)`")
_IMG = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")
_HEAD = re.compile(r"^\s{0,3}#{1,6}\s*", re.M)
_BOLD = re.compile(r"(\*\*|__)(.*?)\1", re.S)
_ITALIC = re.compile(r"(\*|_)([^*_\n]+)\1")
_LIST = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+", re.M)
_QUOTE = re.compile(r"^\s*>\s?", re.M)
_TABLE_SEP = re.compile(r"^\s*\|?[\s:|-]{5,}\|?\s*$", re.M)
_MULTI_SPACE = re.compile(r"[ \t]{2,}")


def clean_markdown(text: str) -> str:
    """去掉 Markdown 痕迹,让朗读和显示都干净"""
    text = _CODE_BLOCK.sub("", text)
    text = _IMG.sub("", text)
    text = _LINK.sub(r"\1", text)
    text = _INLINE_CODE.sub(r"\1", text)
    text = _HEAD.sub("", text)
    text = _BOLD.sub(r"\2", text)
    text = _ITALIC.sub(r"\2", text)
    text = _TABLE_SEP.sub("", text)
    text = _LIST.sub("", text)
    text = _QUOTE.sub("", text)
    text = text.replace("|", " ").replace("*", "").replace("#", "").replace("`", "")
    text = _MULTI_SPACE.sub(" ", text)
    return text.strip()


def split_sentences(buf: str, min_len: int = 6):
    """按 句号/问号/感叹号/分号 立即切;逗号攒够 min_len 字也切,保证及时喂给 TTS"""
    sentences, start = [], 0
    for i, ch in enumerate(buf):
        if ch in SENT_END:
            s = buf[start:i + 1].strip()
            if s:
                sentences.append(s)
            start = i + 1
        elif ch in COMMA and i - start >= min_len:   # 逗号处也断句
            s = buf[start:i + 1].strip()
            if s:
                sentences.append(s)
            start = i + 1
    return sentences, buf[start:]


def take_first_chunk(buf: str, min_len: int = 6, hard_len: int = 12):
    """
    第一段语音特殊处理:不等整句说完,凑够 min_len 个字且遇到标点就切;
    实在没有标点,凑够 hard_len 个字也强行切 —— 目的是让声音尽快响起来。
    返回 (切下的文本, 剩余缓冲)
    """
    cut = -1
    for i, ch in enumerate(buf):
        if ch in SENT_END or ch in COMMA:
            if len(buf[:i + 1].strip()) >= min_len:
                cut = i + 1
                break
    if cut < 0 and len(buf) >= hard_len:
        cut = hard_len
    if cut < 0:
        return "", buf
    return buf[:cut].strip(), buf[cut:]


# ------------------------- 语音合成(调用 xtts 环境的多个并行服务) -------------------------
def synth_wav_b64(text: str, url: str, speed: float = 0) -> str:
    """调指定 TTS 服务合成一句话 -> base64(wav);speed>0 时覆盖默认语速"""
    payload = {"text": text}
    if speed and speed > 0:
        payload["speed"] = speed
    with tts_lock:
        r = http.post(f"{url}/tts", json=payload, timeout=300)
    r.raise_for_status()
    return base64.b64encode(r.content).decode()


class ChatIn(BaseModel):
    message: str
    history: list = []
    speak: bool = True                       # 是否语音播报
    speed: float = 0                         # 语速倍率,0=用服务端默认
    voice: str = DEFAULT_VOICE               # 保留字段(Audio8 用固定音色,暂不生效)
    language: str = "Chinese"                # 保留字段(Audio8 自动识别中英文)
    max_tokens: int = 512


# ------------------------- 接口 -------------------------
@app.get("/")
def home():
    return FileResponse(CHAT_PAGE)


@app.get("/health")
def health():
    online = []
    for u in TTS_PORTS:
        try:
            http.get(f"http://127.0.0.1:{u}/health", timeout=3)
            online.append(u)
        except Exception:
            pass
    try:
        http.get(f"{STT_URL}/health", timeout=3)
        stt_ok = True
    except Exception:
        stt_ok = False
    return {"status": "ok", "llm": str(next(llm.parameters()).device),
            "tts_instances": online, "stt": stt_ok}


@app.post("/stt")
async def speech_to_text(request: Request):
    """接收浏览器录制的 wav 音频,转发给识别服务,返回文字"""
    data = await request.body()
    if not data:
        raise HTTPException(status_code=400, detail="音频为空")
    try:
        r = http.post(f"{STT_URL}/transcribe", data=data,
                      headers={"Content-Type": "audio/wav"}, timeout=300)
        r.raise_for_status()
        result = r.json()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"语音识别失败: {type(e).__name__}: {e}")
    print(f"[识别] {result.get('duration')}s 音频 -> {result.get('cost')}s: "
          f"{(result.get('text') or '')[:50]}", flush=True)
    return result


def sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@app.post("/chat")
def chat(req: ChatIn):
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    messages += [{"role": m.get("role", "user"), "content": m.get("content", "")}
                 for m in req.history]
    messages.append({"role": "user", "content": req.message})

    inputs = processor.apply_chat_template(
        messages, add_generation_prompt=True, tokenize=True,
        return_dict=True, return_tensors="pt",
    ).to(llm.device)

    events: queue.Queue = queue.Queue()
    tts_q: queue.Queue = queue.Queue()
    gen_kwargs = dict(LLM_GEN, max_new_tokens=req.max_tokens)
    speak = req.speak

    # ---- 语音工作线程(每个绑定一个 TTS 实例,多个实例并行合成) ----
    def tts_worker(url: str):
        tag = url.rsplit(":", 1)[-1]
        while True:
            item = tts_q.get()
            if item is None:
                break
            seq, sentence = item
            try:
                t0 = time.time()
                b64 = synth_wav_b64(clean_markdown(sentence), url, req.speed)
                cost = time.time() - t0
                print(f"[语音] 第{seq}段 合成{cost:.1f}s (实例{tag}): {sentence[:24]}", flush=True)
                events.put(("audio", {"seq": seq, "text": sentence,
                                      "wav": b64, "cost": round(cost, 2), "worker": tag}))
            except Exception as e:
                events.put(("notice", f"语音合成失败({tag}): {type(e).__name__}: {e}"))
        events.put(("tts_done", None))

    # ---- 大模型线程:流式出字,按句编号后投喂语音队列 ----
    def llm_worker():
        seq = 0
        try:
            with llm_lock, torch.inference_mode():
                streamer = TextIteratorStreamer(processor.tokenizer, skip_prompt=True,
                                                skip_special_tokens=True)
                threading.Thread(target=lambda: llm.generate(**inputs, streamer=streamer,
                                                             **gen_kwargs), daemon=True).start()
                buf = ""
                first_done = False
                for piece in streamer:
                    if not piece:
                        continue
                    events.put(("text", piece))          # 原文实时显示(前端会做轻度清洗)
                    buf += piece
                    if not speak:
                        continue
                    if not first_done:
                        # 第一段:尽快切一小段去合成,让声音早点响
                        chunk, buf = take_first_chunk(buf)
                        if chunk:
                            seq += 1
                            tts_q.put((seq, chunk))
                            first_done = True
                    if first_done:
                        sents, buf = split_sentences(buf)
                        for s in sents:
                            seq += 1
                            tts_q.put((seq, s))
                if speak and buf.strip():
                    seq += 1
                    tts_q.put((seq, buf.strip()))
        except Exception as e:
            events.put(("notice", f"生成失败: {type(e).__name__}: {e}"))
        finally:
            for _ in range(max(len(TTS_URLS), 1)):     # 通知所有语音工人家下班
                tts_q.put(None)
            events.put(("llm_done", None))

    def stream():
        threading.Thread(target=llm_worker, daemon=True).start()
        if speak and TTS_URLS:
            for u in TTS_URLS:
                threading.Thread(target=tts_worker, args=(u,), daemon=True).start()
            n_tts = len(TTS_URLS)
        else:
            events.put(("tts_done", None))
            n_tts = 1
        llm_done = False
        tts_done_n = 0
        while not (llm_done and tts_done_n >= n_tts):
            kind, payload = events.get()
            if kind == "text":
                yield sse("text", {"delta": payload})
            elif kind == "audio":
                yield sse("audio", payload)           # 带 seq 序号,前端按序播放
            elif kind == "notice":
                yield sse("notice", {"message": payload})
            elif kind == "llm_done":
                llm_done = True
                yield sse("state", {"llm": "done"})
            elif kind == "tts_done":
                tts_done_n += 1
        yield sse("done", {"ok": True})

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


if __name__ == "__main__":
    scheme = "https" if USE_HTTPS else "http"
    lan_ip = os.environ.get("APP_LAN_IP", "")
    msg = f"[启动] 聊天页面: {scheme}://127.0.0.1:{PORT}"
    if lan_ip:
        msg += f"   (局域网: {scheme}://{lan_ip}:{PORT})"
    print(msg)
    if USE_HTTPS:
        uvicorn.run(app, host=HOST, port=PORT,
                    ssl_certfile=str(CERT_FILE), ssl_keyfile=str(KEY_FILE))
    else:
        uvicorn.run(app, host=HOST, port=PORT)
