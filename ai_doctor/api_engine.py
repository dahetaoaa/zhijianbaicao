# -*- coding: utf-8 -*-
"""云端 API 链路(与本地链路同接口,可整体切换)

    STT : 字节火山 流式语音识别  wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async
    LLM : DeepSeek-Flash       https://api.deepseek.com/v1/chat/completions
    TTS : 字节火山 双向流式合成  wss://openspeech.bytedance.com/api/v3/tts/bidirection

三个客户端都与本地版同接口:
    VolcSTTClient.transcribe(wav_bytes) -> {"text": ...}
    DeepSeekClient.chat(system, history, max_new_tokens) / .chat_stream(...)
    VolcTTSClient.synthesize(text, speed=None) -> wav bytes
"""
from __future__ import annotations

import asyncio
import io
import json
import logging
import os
import ssl
import struct
import threading
import time
import uuid
from typing import Dict, Iterator, List, Optional

import numpy as np
import soundfile as sf

logger = logging.getLogger("ai_doctor.api")

# ---- 协议常量 ----
_PROTO = 0b0001
_HDR_SIZE = 0b0001
_MT_FULL_CLIENT = 0b0001
_MT_AUDIO_CLIENT = 0b0010
_MT_FULL_SERVER = 0b1001
_MT_AUDIO_SERVER = 0b1011
_MT_ERROR = 0b1111
_FLAG_EVENT = 0b0100
_FLAG_SEQ = 0b0001
_FLAG_LAST = 0b0010
_SER_JSON = 0b0001
_SER_NONE = 0b0000

# 火山 TTS 事件
EV_START_CONN = 1
EV_FINISH_CONN = 2
EV_START_SESSION = 100
EV_FINISH_SESSION = 102
EV_TASK_REQUEST = 200
EV_CONN_STARTED = 50
EV_SESSION_STARTED = 150
EV_TTS_RESPONSE = 352
EV_TTS_ENDED = 359
EV_SESSION_FINISHED = 152

# 校园网有 TLS 拦截,火山域名证书链校验不过 -> 关闭校验(仅用于内部演示)
_SSL = ssl.create_default_context()
_SSL.check_hostname = False
_SSL.verify_mode = ssl.CERT_NONE


def _header(msg_type: int, flags: int = 0, serial: int = _SER_JSON, comp: int = 0) -> bytes:
    return bytes([(_PROTO << 4) | _HDR_SIZE, (msg_type << 4) | flags,
                  (serial << 4) | comp, 0])


def _frame_event(event: int, body: Optional[dict] = None, sid: str = "",
                 msg_type: int = _MT_FULL_CLIENT) -> bytes:
    """带事件的帧:[header][event][sid_len][sid][payload_len][payload]"""
    payload = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else b"{}"
    out = _header(msg_type, _FLAG_EVENT) + struct.pack(">i", event)
    if sid:
        sb = sid.encode("utf-8")
        out += struct.pack(">I", len(sb)) + sb
    return out + struct.pack(">I", len(payload)) + payload


def _frame_payload(payload: bytes, flags: int = 0,
                   msg_type: int = _MT_AUDIO_CLIENT) -> bytes:
    """无事件的帧:[header][payload_len][payload]"""
    return _header(msg_type, flags, _SER_NONE, 0) + struct.pack(">I", len(payload)) + payload


def _parse(m: bytes):
    """解析服务端帧 -> (msg_type, event, payload)

    事件帧后面**可能**跟 session_id(长度+内容),也可能直接就是 payload;
    只按"长度看起来像 sid"判断会把短 JSON 误当 sid 吃掉,所以两种解释都试,
    取解析出 payload 更大的那个。
    """
    if not isinstance(m, (bytes, bytearray)) or len(m) < 4:
        return 0, None, b""
    msg_type = m[1] >> 4
    flags = m[1] & 0x0F
    pos = 4
    event = None
    if flags & _FLAG_EVENT:
        event = struct.unpack(">i", m[pos:pos + 4])[0]
        pos += 4
    if flags & _FLAG_SEQ:
        pos += 4

    def _read_payload(p: int) -> bytes:
        if p + 4 > len(m):
            return b""
        size = struct.unpack(">I", m[p:p + 4])[0]
        if size > len(m) - p - 4:
            return b""
        return m[p + 4:p + 4 + size]

    payload = _read_payload(pos)
    # 有 session_id 的解释:跳过 [sid_len][sid]
    if pos + 4 <= len(m):
        sid_len = struct.unpack(">I", m[pos:pos + 4])[0]
        if 0 < sid_len <= 64 and pos + 4 + sid_len <= len(m):
            alt = _read_payload(pos + 4 + sid_len)
            if len(alt) > len(payload):
                payload = alt
    return msg_type, event, payload


# ======================================================================
# 1) DeepSeek(OpenAI 兼容)
# ======================================================================
class DeepSeekClient:
    """DeepSeek-Flash 文本对话(与本地 LLMClient 同接口)"""

    def __init__(self, api_key: str,
                 model: str = os.environ.get("DEEPSEEK_MODEL", "deepseek-chat"),
                 base_url: str = "https://api.deepseek.com/v1",
                 effort: str = "low"):
        self.api_key = api_key
        self.model = model
        self.base_url = base_url.rstrip("/")
        self.effort = (effort or "").strip()      # 空字符串=不带该参数
        # 推理模型(flash/reasoner)才会输出 reasoning_content,预算和参数都要区别对待
        self._reasoning = any(k in self.model.lower()
                              for k in ("flash", "reason", "r1", "think"))
        self._ready = bool(api_key)

    @property
    def ready(self) -> bool:
        return self._ready

    @property
    def device(self) -> str:
        return f"api:{self.model}"

    def load(self) -> None:      # 与本地客户端保持一致的空实现
        return None

    # ---------------------------------------------------------------
    @staticmethod
    def _messages(system: str, history: List[Dict[str, str]]) -> List[Dict[str, str]]:
        msgs = [{"role": "system", "content": system}]
        msgs += [{"role": h["role"], "content": h["content"]} for h in history
                 if h.get("content")]
        return msgs

    def _payload(self, system: str, history: List[Dict[str, str]],
                 max_new_tokens: int, stream: bool) -> dict:
        # 模型选择(2026-10-11 实测):
        #   deepseek-chat     1.1~1.4s,正文稳定         <- 默认,云端链路用它
        #   deepseek-flash    4~7s,是推理模型,思考常把 token 吃光 -> 正文为空
        #   deepseek-reasoner 7.5s,正文一直为空
        # 换成 chat 之后不用再给"思考"留几千 token 的预算。
        _floor = 2048 if self._reasoning else 512
        body = {
            "model": self.model,
            "messages": self._messages(system, history),
            "max_tokens": max(int(max_new_tokens or 0) * 4, _floor),
            "temperature": 0.8,
            "top_p": 0.9,
            "stream": stream,
        }
        if self.effort and self._reasoning:
            body["effort"] = self.effort      # 只对推理模型有意义(少思考 -> 更快)
        return body

    def chat(self, system: str, history: List[Dict[str, str]],
             max_new_tokens: int = 0, clean: bool = True) -> str:
        """非流式接口 —— 内部走流式累积

        实测(2026-10-11):`deepseek-flash` 的**非流式**响应里正文会写进
        `reasoning_content`、`content` 为空,而**流式**响应的 `content` 是正常的。
        辨证/开方都走这个方法,于是永远解析不到内容 -> 辨证"未明确"、
        处方退化成知识库兜底(甚至开出"苋菜黄连素胶囊"这种中成药)。
        所以这里改成:先走流式累积,真拿不到再退回原生非流式。
        """
        parts: List[str] = []
        reason: List[str] = []
        try:
            for piece in self._sse(system, history, max_new_tokens, reason):
                parts.append(piece)
        except Exception:
            logger.exception("DeepSeek 流式(非流式接口内部)失败")
        text = "".join(parts).strip()
        if text:
            return text
        # 流式也没拿到正文 -> 退回原生非流式,再退到"思考里其实就是答案"的兜底
        text, reason_text = self._chat_once(system, history, max_new_tokens)
        if text:
            return text
        text = self._answer_from_reasoning(reason_text or "".join(reason))
        if text:
            logger.warning("DeepSeek 正文为空,已从 reasoning_content 取回正文(%s 字)",
                           len(text))
        return text.strip()

    def _chat_once(self, system: str, history: List[Dict[str, str]],
                   max_new_tokens: int = 0) -> tuple:
        """原生非流式调用 -> (content, reasoning_content)"""
        import requests

        r = requests.post(f"{self.base_url}/chat/completions",
                          headers={"Authorization": f"Bearer {self.api_key}",
                                   "Content-Type": "application/json"},
                          json=self._payload(system, history, max_new_tokens, False),
                          timeout=120)
        r.raise_for_status()
        data = r.json()
        msg = (data.get("choices") or [{}])[0].get("message", {}) or {}
        return ((msg.get("content") or "").strip(),
                (msg.get("reasoning_content") or "").strip())

    @staticmethod
    def _answer_from_reasoning(reason: str) -> str:
        """content 为空时的兜底:思考里若带着协议字段,那其实就是正文"""
        import re as _re

        t = (reason or "").strip()
        if not t:
            return ""
        if _re.search(r"(病名|证型|治法|方剂|药物|依据|用法|疗程|注意)\s*[:：]", t):
            return t
        parts = [p.strip() for p in _re.split(r"[。！？\n]", t) if p.strip()]
        return parts[-1][-80:] if parts else ""

    def chat_stream(self, system: str, history: List[Dict[str, str]],
                    max_new_tokens: int = 0) -> Iterator[str]:
        """SSE 流式;失败或"只出思考不出正文"时回退为一次性返回"""
        got = False
        reason: List[str] = []
        try:
            for piece in self._sse(system, history, max_new_tokens, reason):
                got = True
                yield piece
        except Exception:
            logger.exception("DeepSeek 流式失败,回退一次性")

        if got:
            return
        # 一个正文字都没出来:整轮会变成"AI 不说话",必须兜住
        logger.warning("DeepSeek 流式没有返回正文(思考 %s 字),回退一次性",
                       len("".join(reason)))
        try:
            txt, reason_text = self._chat_once(system, history, max_new_tokens)
        except Exception:
            txt, reason_text = "", ""
        if not txt:
            txt = self._answer_from_reasoning(reason_text or "".join(reason))
        if txt:
            yield txt

    def _sse(self, system: str, history: List[Dict[str, str]],
             max_new_tokens: int, reason_sink: Optional[List[str]] = None) -> Iterator[str]:
        """裸的 SSE 流:只产出 content 片段;思考写进 reason_sink"""
        import requests

        with requests.post(f"{self.base_url}/chat/completions",
                           headers={"Authorization": f"Bearer {self.api_key}",
                                    "Content-Type": "application/json"},
                           json=self._payload(system, history, max_new_tokens, True),
                           stream=True, timeout=180) as r:
            r.raise_for_status()
            for raw in r.iter_lines(decode_unicode=True):
                if not raw or not raw.startswith("data:"):
                    continue
                chunk = raw[5:].strip()
                if chunk == "[DONE]":
                    break
                try:
                    delta = (json.loads(chunk).get("choices") or [{}])[0].get("delta", {}) or {}
                except Exception:
                    delta = {}
                if reason_sink is not None and delta.get("reasoning_content"):
                    reason_sink.append(str(delta["reasoning_content"]))
                piece = delta.get("content") or ""
                if piece:
                    yield piece

    @staticmethod
    def _tail_of_reasoning(reason: str, max_chars: int = 60) -> str:
        """思考吃满 token 的极端兜底:取思考里最后一句"""
        import re as _re

        parts = [p.strip() for p in _re.split(r"[。！？\n]", reason or "") if p.strip()]
        if not parts:
            return ""
        last = parts[-1]
        return last[-max_chars:] if len(last) > max_chars else last

    @staticmethod
    def sanitize(text: str, max_chars: int = 1200) -> str:
        import re

        t = re.sub(r"<[^>]{0,32}>", " ", text or "")
        t = re.sub(r"\n{3,}", "\n\n", t).strip()
        return t[:max_chars].strip()

    @staticmethod
    def parse_json(text: str) -> dict:
        import re

        m = re.search(r"\{.*\}", text or "", re.S)
        if not m:
            return {}
        try:
            return json.loads(m.group(0))
        except Exception:
            return {}


# ======================================================================
# 2) 火山 流式语音识别
# ======================================================================
# 中医问诊常见词(热词):让云端识别把"大便偏稀/口干/舌苔"这类词认对
TCM_HOTWORDS = [
    "大便偏稀", "大便偏干", "口干", "口苦", "口渴", "舌苔", "舌质", "乏力", "心慌",
    "心悸", "失眠", "入睡困难", "半夜醒", "多梦", "盗汗", "自汗", "怕冷", "手脚凉",
    "胃口", "腹胀", "嗳气", "反酸", "小便", "夜尿", "头晕", "耳鸣", "腰酸", "痛经",
    "月经量少", "咽干", "口腔溃疡", "上火", "脾气虚", "心脾两虚", "气血不足",
    "阴虚火旺", "肝郁", "湿气重", "舌体胖大", "齿痕",
]


class VolcSTTClient:
    """字节火山流式识别:整段音频一次性送进去,取最终文本

    支持 request.corpus.context(官方协议):
      · hotwords 直接热词(流式上限 100 token)
      · dialog_ctx 对话上下文(上限 800 token / 20 轮)—— 把"医生刚问的问题 + 患者之前的回答"
        一起给识别模型,短句(如"大便偏稀")准确率明显更高
    """
    supports_context = True

    URL = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async"

    def __init__(self, api_key: str, resource_id: str = "volc.seedasr.sauc.duration",
                 sample_rate: int = 16000):
        self.api_key = api_key
        self.resource_id = resource_id
        self.sample_rate = sample_rate
        self._lock = threading.Lock()

    @property
    def ready(self) -> bool:
        return bool(self.api_key)

    @staticmethod
    def _corpus_context(dialog: Optional[List[str]] = None,
                        hotwords: Optional[List[str]] = None) -> str:
        """拼 request.corpus.context(JSON 字符串)"""
        obj: Dict[str, object] = {}
        hw = TCM_HOTWORDS if hotwords is None else hotwords
        if hw:
            obj["hotwords"] = [{"word": str(w)[:20]} for w in hw[:50]]
        turns = [str(t)[:120] for t in (dialog or []) if str(t).strip()][-10:]
        if turns:
            obj["context_type"] = "dialog_ctx"
            obj["context_data"] = [{"text": t} for t in turns]
        return json.dumps(obj, ensure_ascii=False) if obj else ""

    def transcribe(self, wav_bytes: bytes, context: Optional[List[str]] = None,
                   hotwords: Optional[List[str]] = None, **kw) -> Dict[str, object]:
        """与本地 STTClient 同接口:返回 {"text": ...}

        context: 最近几轮对话(医生问的 + 患者答的),用于提升识别准确率
        """
        t0 = time.time()
        corpus = self._corpus_context(context, hotwords)
        try:
            text = asyncio.run(self._run(wav_bytes, corpus))
        except Exception as e:
            logger.exception("火山 STT 失败")
            return {"text": "", "error": f"{type(e).__name__}: {e}", "cost": time.time() - t0}
        if not text and corpus:
            # 带上下文失败(个别账号不支持 corpus,或短音频认不出)-> 退回不带上下文再试一次
            logger.warning("带 corpus 上下文识别为空,退回不带上下文重试")
            try:
                text = asyncio.run(self._run(wav_bytes, ""))
            except Exception:
                logger.exception("火山 STT 重试失败")
        return {"text": text, "cost": time.time() - t0}

    async def _run(self, wav_bytes: bytes, corpus: str = "") -> str:
        import websockets

        data, sr = sf.read(io.BytesIO(wav_bytes), dtype="int16", always_2d=True)
        pcm = data.mean(axis=1).astype(np.int16).tobytes()
        headers = {
            "X-Api-Key": self.api_key,
            "X-Api-Resource-Id": self.resource_id,
            "X-Api-Request-Id": str(uuid.uuid4()),
            "X-Api-Connect-Id": str(uuid.uuid4()),
        }
        req = {"user": {"uid": "ai_doctor"},
               "audio": {"format": "pcm", "codec": "raw", "rate": self.sample_rate,
                         "bits": 16, "channel": 1, "language": "zh-CN"},
               "request": {"model_name": "bigmodel", "enable_itn": True,
                           "enable_punc": True, "show_utterances": True,
                           # 短句(如"大便偏稀")更容易被认对:强制端点 + 热词/上下文
                           "end_window_size": 800, "force_to_speech_time": 0}}
        if corpus:
            req["request"]["corpus"] = {"context": corpus}
        text = ""
        async with websockets.connect(self.URL, additional_headers=headers, max_size=None,
                                      ping_interval=None, open_timeout=20,
                                      ssl=_SSL) as ws:
            await ws.send(_frame_payload(json.dumps(req).encode("utf-8"), 0, _MT_FULL_CLIENT))
            chunk = 3200 * 2      # 100ms
            packets = [pcm[i:i + chunk] for i in range(0, len(pcm), chunk)] or [b""]
            # 100ms 一包,按 ~2 倍实时速度发(太慢会被服务端判"等不到下一个音频包"而超时,
            # 一次性灌进去又会被限流丢包;实测 2 倍速最稳)
            for i, pkt in enumerate(packets):
                last = (i == len(packets) - 1)
                await ws.send(_frame_payload(pkt, _FLAG_LAST if last else 0))
                if not last:
                    await asyncio.sleep(0.05)
            try:
                while True:
                    m = await asyncio.wait_for(ws.recv(), timeout=25)
                    if not isinstance(m, (bytes, bytearray)):
                        continue
                    mt, ev, pl = _parse(m)
                    if mt == _MT_ERROR:
                        logger.warning("火山 STT 错误: %s", pl[:200])
                        break
                    if pl:
                        try:
                            obj = json.loads(pl.decode("utf-8", "ignore"))
                        except Exception:
                            continue
                        res = obj.get("result") or {}
                        if res.get("text"):
                            text = res["text"]
                        if obj.get("is_last_package") or obj.get("code") not in (None, 0):
                            break
            except asyncio.TimeoutError:
                logger.warning("火山 STT 收结果超时")
            except Exception as e:      # 服务端说完就关闭连接,属正常
                if "ConnectionClosed" not in type(e).__name__:
                    raise
        return (text or "").strip()


# ======================================================================
# 3) 火山 双向流式语音合成
# ======================================================================
class VolcTTSClient:
    """字节火山双向流式 TTS(一轮请求合成一整句)"""

    URL = "wss://openspeech.bytedance.com/api/v3/tts/bidirection"

    def __init__(self, api_key: str, speaker: str = "zh_female_gaolengyujie_uranus_bigtts",
                 resource_id: str = "seed-tts-2.0", sample_rate: int = 24000,
                 speed: float = 1.0):
        self.api_key = api_key
        self.speaker = speaker
        self.resource_id = resource_id
        self.sample_rate = sample_rate
        # 与本地链路一致:语速由 AI_DOCTOR_TTS_SPEED 控制(之前 API 链路完全忽略了它)
        self.speed = float(speed or 1.0)
        self._lock = threading.Lock()

    @property
    def ready(self) -> bool:
        return bool(self.api_key)

    def synthesize(self, text: str, speed: float = 0.0) -> bytes:
        """与本地 TTSClient 同接口:返回 WAV 字节"""
        text = (text or "").strip()
        if not text:
            return b""
        speed = float(speed or self.speed or 1.0)
        try:
            pcm = asyncio.run(self._run(text))
        except Exception:
            logger.exception("火山 TTS 失败")
            return b""
        if not pcm:
            return b""
        audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
        sr = self.sample_rate
        if speed and abs(speed - 1.0) > 0.02:
            try:
                import librosa

                audio = librosa.effects.time_stretch(audio, rate=float(speed))
            except Exception:
                sr = int(round(sr * float(speed)))
        buf = io.BytesIO()
        sf.write(buf, audio, sr, format="WAV", subtype="PCM_16")
        out = buf.getvalue()
        # 云端音频首尾自带几百毫秒静音、词间停顿也长:
        # 不裁的话"播报时长"比真实语音长一大截,后端闭麦时间跟着虚高,
        # 用户明明听着 AI 早就说完了却还得等(实测 12 个字念了 2.6 秒)。
        try:
            from .engine import compress_silence, trim_wav

            out = compress_silence(trim_wav(out))
        except Exception:
            logger.debug("云端 TTS 静音裁剪失败", exc_info=True)
        return out

    async def _run(self, text: str) -> bytes:
        import websockets

        headers = {"X-Api-Key": self.api_key, "X-Api-Resource-Id": self.resource_id,
                   "X-Api-Connect-Id": str(uuid.uuid4())}
        sid = uuid.uuid4().hex[:8]
        out = bytearray()
        async with websockets.connect(self.URL, additional_headers=headers, max_size=None,
                                      ping_interval=None, open_timeout=20,
                                      ssl=_SSL) as ws:
            await ws.send(_frame_event(EV_START_CONN, {}, sid=""))
            await asyncio.wait_for(ws.recv(), timeout=10)          # 50
            await ws.send(_frame_event(EV_START_SESSION, {
                "event": EV_START_SESSION, "namespace": "BidirectionalTTS",
                "req_params": {"speaker": self.speaker,
                               "audio_params": {"format": "pcm",
                                                "sample_rate": self.sample_rate}}}, sid=sid))
            await asyncio.wait_for(ws.recv(), timeout=10)          # 150
            await ws.send(_frame_event(EV_TASK_REQUEST, {
                "event": EV_TASK_REQUEST, "namespace": "BidirectionalTTS",
                "req_params": {"text": text}}, sid=sid))
            await ws.send(_frame_event(EV_FINISH_SESSION, {"event": EV_FINISH_SESSION}, sid=sid))
            try:
                while True:
                    m = await asyncio.wait_for(ws.recv(), timeout=30)
                    if not isinstance(m, (bytes, bytearray)):
                        continue
                    mt, ev, pl = _parse(m)
                    if mt == _MT_AUDIO_SERVER and pl:
                        out += pl
                    elif mt == _MT_ERROR:
                        logger.warning("火山 TTS 错误: %s", pl[:200])
                        break
                    if ev in (EV_TTS_ENDED, EV_SESSION_FINISHED):
                        break
            except asyncio.TimeoutError:
                logger.warning("火山 TTS 收音频超时")
        return bytes(out)


# ======================================================================
def build_api_clients(api_key_volc: str, api_key_deepseek: str,
                      speaker: str = "zh_female_gaolengyujie_uranus_bigtts",
                      speed: float = 1.0) -> Dict[str, object]:
    return {
        "llm": DeepSeekClient(api_key_deepseek),
        "stt": VolcSTTClient(api_key_volc),
        "tts": VolcTTSClient(api_key_volc, speaker=speaker, speed=speed),
    }
