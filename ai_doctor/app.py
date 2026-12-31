# -*- coding: utf-8 -*-
"""AI 中医问诊 · 服务层(会话状态机 + FastAPI 路由)

本文件由原 ai_doctor 的多个模块合并而成,用分隔注释标出原模块名以便查找。
"""
import asyncio
import base64
import io
import json
import logging
import re
import threading
import time
import uuid
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import datetime
from fastapi import (FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from typing import AsyncIterator, Dict, List, Optional
from typing import Dict, List, Optional, Tuple
from .engine import *   # 引擎层全部符号(配置/模型/知识库/语音)  # noqa: F401,F403
from . import consult_db   # 问诊记录入库(医生端/患者端共用)

# ==========================================================================
# 原 doctor.py
# ==========================================================================
# -*- coding: utf-8 -*-
"""AI 中医问诊后端 —— 核心业务

问诊流程(规则驱动的状态机):
    主诉采集 -> 现病史 -> 既往与体质 -> 辨证分析 -> 处方建议 -> 结束

后端负责"规范与兜底":
    * 阶段推进由轮数规则控制,不依赖小模型自己判断
    * 一问一答,每轮只往会话里写一条 AI 消息(降低小模型复读概率)
    * 辨证/处方用"逐行协议"解析(比 JSON 稳),解析失败有兜底
    * 处方里的药材会用知识库校验,并补全功效
"""


logger = logging.getLogger("ai_doctor.core")

ASKING_PHASES = ["主诉采集", "现病史", "既往与体质"]

# 用药安全:有毒/需特殊处理的药材 -> 自动附上警示
HERB_SAFETY = {
    "朱砂": "含汞,内服须极慎、不可久服,是否使用需医师决定",
    "雄黄": "含砷,有毒,内服须严格遵医嘱",
    "马钱子": "有大毒,必须炮制并严格控量",
    "砒霜": "剧毒,严禁自行使用",
    "川乌": "有毒,必须先煎 30~60 分钟",
    "草乌": "有毒,必须先煎 30~60 分钟",
    "附子": "有毒,必须先煎 30~60 分钟至口尝无麻感",
    "细辛": "用量宜小(煎剂一般不超过 3g)",
    "雷公藤": "有毒性,须在医师指导下使用",
    "斑蝥": "有大毒,严禁自行使用",
}


# ---- 舌象值判定(小模型常写"不清楚",统一按无效处理) ----
UNKNOWN_RE = re.compile(r"^\s*(不?清楚|不清晰|看不清|无法判断|无法识别|未知|未见|无|没有|不能判断|不确定)\s*$")
UNKNOWN_WORDS = ("不清", "清晰", "无法", "未知", "未见", "不能判断", "不确定", "无苔?")


def is_tongue_value(v: str) -> bool:
    """判断舌质/舌体/舌苔的取值是否有效(空、"不清楚"等一律无效)"""
    t = (v or "").strip()
    if not t or len(t) > 8:
        return False
    if UNKNOWN_RE.match(t):
        return False
    if t.startswith("不清") or t.startswith("无法") or t in ("未知", "未见", "无"):
        return False
    return True


# ----------------------------------------------------------------------
# 会话
# ----------------------------------------------------------------------
@dataclass
class Session:
    id: str
    patient: PatientInfo
    phase: str = "主诉采集"
    question_count: int = 0
    findings: List[str] = field(default_factory=list)
    conversation: List[ChatMessage] = field(default_factory=list)
    diagnosis: Optional[Diagnosis] = None
    prescription: Optional[Prescription] = None
    doctor_advice: List[str] = field(default_factory=list)
    candidates: List[Dict[str, object]] = field(default_factory=list)
    tongue: Dict[str, str] = field(default_factory=dict)   # 舌象:舌质/舌体/舌苔/提示
    tongue_done: bool = False                          # 是否已收到舌象照片(不论成功与否)
    tongue_requested: bool = False                     # 是否已提示前端拍照
    mode: str = "doctor"                              # doctor=中医师 / developer=通用助手
    rounds: int = 0                                   # 本次问诊的目标轮数(0=用全局配置)
    finished: bool = False
    created_at: str = field(default_factory=lambda: datetime.now().isoformat(timespec="seconds"))

    @property
    def total_rounds(self) -> int:
        """本次问诊要问够几轮(默认按全局配置 5 轮)"""
        return int(self.rounds or settings.MIN_QUESTIONS)

    # ---- 对话历史(转成大模型的 user/assistant) ----
    def history(self) -> List[Dict[str, str]]:
        role_map = {"patient": "user", "doctor": "assistant"}
        return [{"role": role_map.get(m.role, "user"), "content": m.content}
                for m in self.conversation[-settings.MAX_HISTORY:] if m.content.strip()]

    def add(self, role: str, content: str) -> None:
        if content and content.strip():
            self.conversation.append(ChatMessage(role=role, content=content.strip()))

    def add_findings(self, items) -> None:
        if isinstance(items, str):
            items = [items]
        for it in items or []:
            it = str(it).strip()
            if it and it not in self.findings:
                self.findings.append(it)
        self.findings = self.findings[-settings.MAX_FINDINGS:]


class SessionStore:
    """会话存储(内存;如需持久化可换 Redis/数据库)"""

    def __init__(self) -> None:
        self._data: Dict[str, Session] = {}
        self._lock = threading.Lock()

    def create(self, patient: PatientInfo) -> Session:
        s = Session(id=uuid.uuid4().hex[:12], patient=patient)
        with self._lock:
            self._data[s.id] = s
        return s

    def get(self, session_id: str) -> Session:
        s = self._data.get(session_id)
        if s is None:
            raise KeyError(f"会话不存在或已过期: {session_id}")
        return s

    def delete(self, session_id: str) -> None:
        with self._lock:
            self._data.pop(session_id, None)

    def count(self) -> int:
        return len(self._data)


# ----------------------------------------------------------------------
# 逐行协议解析工具
# ----------------------------------------------------------------------
def _field(text: str, name: str, default: str = "") -> str:
    """从"键:值"逐行文本里取一个字段"""
    m = re.search(rf"^\s*{name}\s*[:：]\s*(.+?)\s*$", text, re.M)
    return m.group(1).strip() if m else default


def _clean_field(v: str) -> str:
    """字段值清洗:去掉模型爱加的尖括号占位符、书名号、引号与多余空白"""
    t = (v or "").strip()
    t = re.sub(r"^[<《【\[（(]+|[>》】\]）)]+$", "", t).strip()
    t = t.strip("「」\"'“”‘’").strip()
    return re.sub(r"\s{2,}", " ", t)


def _section(text: str, name: str) -> str:
    """"取某个小节(到下一个"键:"为止)的内容"""
    m = re.search(rf"^\s*{name}\s*[:：]\s*\n?(.*?)(?=^\s*[\u4e00-\u9fa5A-Za-z]{{2,6}}\s*[:：]|\Z)",
                  text, re.M | re.S)
    return m.group(1).strip() if m else ""


def _bullets(text: str) -> List[str]:
    """取若干行条目,去掉序号/项目符号"""
    out = []
    for line in text.splitlines():
        line = re.sub(r"^\s*(?:[-*•]|\d+[.、)]|[①②③④⑤⑥⑦⑧⑨⑩])\s*", "", line).strip()
        if line:
            out.append(line)
    return out


# 问诊话术必须以提问结尾,用户才知道该接话(小模型有时忘了问)。
# 兜底问句轮换使用,避免每轮都是同一句"您能再说说具体的情况吗?"这种机械感。
_ASK_TAILS = [
    "您能再说说具体的情况吗?",
    "还有别的不舒服吗?",
    "这个情况有多久了?",
    "再具体讲讲好吗?",
]
_ASK_TAIL_RESERVE = max(len(x) for x in _ASK_TAILS) + 1     # +1 是补的那句号


def ask_fallback(round_no: int = 0) -> str:
    """按轮次挑一个兜底问句(同一轮固定,不会前后不一致)"""
    return _ASK_TAILS[max(0, int(round_no or 0) - 1) % len(_ASK_TAILS)]


def ensure_question(text: str, fallback: str = _ASK_TAILS[0]) -> str:
    """问诊话术必须以提问结尾;fallback 传空串表示不追加"""
    t = (text or "").rstrip()
    if not t:
        return fallback or t
    if re.search(r"[?？]|吗|呢|什么|怎么|哪|多少|几", t):
        return t
    if not fallback:
        return t
    return t.rstrip("。！!;；,，") + "。" + fallback


# 面相采集(固定模板剧本:开诊第一步)
FACE_CAPTURE_HINT = "请正对摄像头，把面部放在取景框内"
FACE_CAPTURE_MSG = "AI 先为您看面相：请正对镜头，点击拍照"


def trim_last_sentence(text: str, limit: int) -> str:
    """把文本截到 limit 字以内;若最后一句不完整,回退到上一个句末"""
    t = (text or "").strip()
    if len(t) <= limit:
        return t
    t = t[:limit]
    ends = list(re.finditer(r"[。！？!?…；;]", t))
    if ends and ends[-1].end() >= max(12, limit // 3):
        return t[:ends[-1].end()].strip()
    return t.strip()


def _echo_norm(text: str) -> str:
    """回声比对用的归一化:去标点/空白,只留汉字字母数字"""
    return re.sub(r"[^\w\u4e00-\u9fa5]", "", text or "")


def is_echo_text(text: str, spoken: str, ratio: float = 0.88) -> bool:
    """识别结果是不是 AI 自己刚说过的话(回声)

    ★ 已收紧:短回答绝不能判成回声。
      实际踩过的坑:AI 问"…三餐规律吗?会不会常空腹?",患者答"不会常空腹",
      这几个字正好都出现在 AI 的问句里,原判据 `t in s2`(>=3 字)直接判成回声,
      患者就被提示"没听清,请再说一次",只能反复重说 —— 这是本次修的 bug。

    现在的判据(更保守):
      · 少于 8 个字一律不算回声(是/会/不会/不会常空腹/没有 都是正常回答)
      · 整段包含在 AI 那句话里,且占到那句话长度的 60% 以上(整句被麦克风捡回来)
      · 或与 AI 刚说的话相似度 >= 0.88(几乎逐字重复)
    """
    import difflib

    t, s2 = _echo_norm(text), _echo_norm(spoken)
    if len(t) < 8 or len(s2) < 8:
        return False
    if t in s2 and len(t) >= 12:          # 连续 12 字以上与 AI 的话完全一致
        return True
    if difflib.SequenceMatcher(None, t, s2).ratio() >= ratio:
        return True
    return False


_MD_LIST = re.compile(r"(?m)^\s*(?:[-*•·]|\d+[.、)]|[（(]?[一二三四五六七八九十]+[）).、])\s*")


def clean_for_screen(text: str) -> str:
    """给屏幕看的文本:去掉 markdown/列表符号、合并空白

    云端大模型(deepseek-chat)爱输出 "**重点**" 和 "1. 2. 3." 列表,
    直接显示在气泡里就是一坨符号(用户反馈"气泡框很乱")。
    """
    t = text or ""
    t = re.sub(r"[*#`>]+", "", t)          # 星号/井号/反引号/引用符
    t = _MD_LIST.sub("", t)                 # 行首的 - / 1. / 一、
    t = re.sub(r"\s+", " ", t)             # 换行折叠成空格(和 TTS 念的一致)
    return t.strip()


class ActionStrip:
    """流式过滤:去掉括号里的"动作/旁白"

    小模型爱写 "(把舌头给你摸一摸)""(点头)" 这类舞台说明,
    既不该上屏幕,更不该被 TTS 念出来;它在流式过程中出现,
    所以必须边生成边过滤(过滤后的文本才作为 delta 发出,保证屏幕=播报)。
    """

    _OPEN = "（("
    _CLOSE = "）)"

    def __init__(self) -> None:
        self.depth = 0
        self.out = ""

    def feed(self, piece: str) -> str:
        """送入一段新生成的文字,返回过滤后的完整文本"""
        buf = []
        for ch in piece or "":
            if ch in self._OPEN:
                self.depth += 1
                continue
            if ch in self._CLOSE:
                self.depth = max(0, self.depth - 1)
                continue          # 落单的右括号也去掉
            if self.depth == 0:
                buf.append(ch)
        self.out += "".join(buf)
        return self.out


def extract_question(text: str) -> str:
    """从 AI 的一段话里取出"最后一个问句"作为本轮问题"""
    if not text:
        return ""
    sents = [s.strip() for s in re.split(r"(?<=[。!?？!;；\n])", text) if s.strip()]
    for s in reversed(sents):
        if s.endswith(("?", "？")) or s.endswith(("吗", "呢")) or "什么" in s or "怎么" in s:
            return s
    return sents[-1] if sents else ""


# ----------------------------------------------------------------------
# AI 中医师
# ----------------------------------------------------------------------
class AIDoctor:
    def __init__(self, llm: LLMClient, kb: TCMKnowledge) -> None:
        self._llm = llm          # 本地 LLM(默认)
        self.kb = kb
        self.store = SessionStore()

    @property
    def llm(self):
        """当前生效的大模型:本地 Qwen 或云端 DeepSeek(由全局开关决定)"""
        return state.get("llm") or self._llm

    # ==================================================================
    # 开始问诊
    # ==================================================================
    def start(self, patient: PatientInfo) -> DoctorReply:
        s = self.store.create(patient)
        # 开场白:固定短问候(出声快、语气自然,不花时间让大模型现编)
        reply = self.greeting_text(s.id)
        s.question_count = 0
        return self._reply(s)

    # ==================================================================
    # 一轮问诊
    # ==================================================================
    def chat(self, session_id: str, message: str) -> DoctorReply:
        s = self.store.get(session_id)
        if s.finished:
            return self._reply(s, extra="本次问诊已结束,如需重新咨询请开启新的会话。")

        s.add("patient", message)

        # ---- 开发者模式:先判"退出",再判"进入" ----
        if s.mode == "developer" and self._hit(message, settings.DEVELOPER_EXIT):
            s.mode = "doctor"
            s.add("doctor", "已退出开发者模式,我们继续看诊吧。")
            return self._reply(s)
        if self._hit(message, settings.DEVELOPER_TRIGGERS) and not self._hit(
                message, settings.DEVELOPER_EXIT):
            s.mode = "developer"
            s.add("doctor", "已进入开发者模式,我现在是通用 AI 助手,请问需要什么?")
            return self._reply(s)
        if s.mode == "developer":
            try:
                txt = self.llm.chat(DEVELOPER_SYSTEM, s.history(), max_new_tokens=300)
            except Exception:
                txt = "(模型暂时不可用)"
            s.add("doctor", self.llm.sanitize(txt))
            r = self._reply(s)
            r.phase = "开发者模式"
            return r

        if not s.patient.main_complaint:
            s.patient.main_complaint = message.strip()
        s.add_findings(message.strip())
        s.question_count += 1

        # ---- 规则驱动阶段推进 ----
        if s.question_count >= s.total_rounds:
            # 信息够了 -> 辨证 -> 开方
            self._diagnose(s)
            self._prescribe(s)
        else:
            if s.question_count == 1:
                s.phase = "现病史"
            elif s.question_count >= 3:
                s.phase = "既往与体质"
            user_msg = (f"患者刚才说：{message}\n"
                        f"（当前是第 {s.question_count} 轮，共 {s.total_rounds} 轮。"
                        f"请简短回应并只追问一个当前最关键的问题，不要复述轮次或本提示。）")
            _sys = chat_system(s.phase) + self._ask_guide(s)
            reply = self._say(_sys + self._tongue_system_block(s), user_msg)
            # 与语音链路一致:先为兜底问句留额度,再限长 + 保证以提问结尾
            cap = max(24, int(settings.VOICE_MAX_CHARS) - _ASK_TAIL_RESERVE)
            reply = ensure_question(trim_last_sentence(reply, cap),
                                    ask_fallback(s.question_count))
            s.add("doctor", reply)

        return self._reply(s)

    # ==================================================================
    # 开发者模式
    # ==================================================================
    @staticmethod
    def _hit(text: str, keywords) -> bool:
        t = (text or "").replace(" ", "").lower()
        return any(k.replace(" ", "").lower() in t for k in keywords)

    def _developer_reply_events(self, s: Session, message: str):
        """开发者模式下的普通对话(流式)"""
        history = s.history()
        acc: List[str] = []
        try:
            for piece in self.llm.chat_stream(DEVELOPER_SYSTEM, history,
                                              max_new_tokens=300):
                if piece:
                    acc.append(piece)
                    yield ("delta", {"text": piece})
        except Exception:
            logger.exception("开发者模式流式失败,回退")
            try:
                acc = [self.llm.chat(DEVELOPER_SYSTEM, history, max_new_tokens=300)]
            except Exception:
                acc = ["(模型暂时不可用,请稍后再试)"]
        full = self.llm.sanitize("".join(acc)) or "请再说一次?"
        s.add("doctor", full)
        # 说"退出开发者模式"就切回中医师
        reply = self._reply(s)
        reply.phase = "开发者模式"
        yield ("reply", reply.model_dump())

    # ==================================================================
    # 流式一轮问诊(供语音链路使用:边生成边切句做 TTS)
    # ==================================================================
    def chat_stream_events(self, session_id: str, message: str):
        """流式问诊:逐条产出 (kind, payload)

        kind:
            "delta"        大模型新生成的文字片段
            "diagnosis"    辨证结果
            "prescription" 处方(含 text 字段,便于直接播报)
            "reply"        本轮最终结构化结果(DoctorReply.model_dump())
            "error"        异常信息
        """
        s = self.store.get(session_id)
        if s.finished:
            yield ("reply", self._reply(
                s, extra="本次问诊已结束,如需重新咨询请开启新的会话。").model_dump())
            return

        s.add("patient", message)

        # ---- 开发者模式:先判"退出",再判"进入"(退出短语里含"开发者模式") ----
        if s.mode == "developer" and self._hit(message, settings.DEVELOPER_EXIT):
            s.mode = "doctor"
            s.add("doctor", "已退出开发者模式,我们继续看诊吧。")
            yield ("reply", self._reply(s).model_dump())
            return
        if self._hit(message, settings.DEVELOPER_TRIGGERS) and not self._hit(
                message, settings.DEVELOPER_EXIT):
            s.mode = "developer"
            s.add("doctor", "已进入开发者模式,我现在是通用 AI 助手,请问需要什么?")
            yield ("reply", self._reply(s).model_dump())
            return
        if s.mode == "developer":
            yield from self._developer_reply_events(s, message)
            return

        if not s.patient.main_complaint:
            s.patient.main_complaint = message.strip()
        s.add_findings(message.strip())
        s.question_count += 1

        # ---- 第 5 轮起:辨证 + 开方 ----
        # ★ 按需求改成"进度条 + 直接出结果":这一轮**完全不播报**(没有 delta/audio),
        #   只推 progress 事件让前端画进度条,进度走完直接把辨证/处方/报告显示出来。
        if s.question_count >= s.total_rounds:
            yield ("progress", {"percent": 6, "label": "问诊完成，正在整理问诊记录…"})
            _t = time.time()
            yield ("progress", {"percent": 22, "label": "正在中医辨证分析…"})
            self._diagnose(s)
            logger.info("[第5轮] 辨证 %.1fs: %s · %s", time.time() - _t,
                        (s.diagnosis.disease if s.diagnosis else "?"),
                        (s.diagnosis.syndrome if s.diagnosis else "?"))
            if s.diagnosis:
                yield ("diagnosis", s.diagnosis.model_dump())
            yield ("progress", {"percent": 52, "label": "辨证完成，正在检索方剂、随证组方…"})
            _t = time.time()
            self._prescribe(s)
            logger.info("[第5轮] 开方 %.1fs: %s(%s 味)", time.time() - _t,
                        (s.prescription.formula_name if s.prescription else "未生成"),
                        len(s.prescription.items) if s.prescription else 0)
            if s.prescription:
                yield ("prescription",
                       {**s.prescription.model_dump(),
                        "text": self._prescription_text(s.prescription)})
            yield ("progress", {"percent": 86, "label": "处方已生成，正在汇总健康报告…"})
            rep = self._reply(s)
            # 这一轮不口播:气泡只留一句说明,明细都在下面的卡片里
            rep.reply = "问诊已完成，以下是您的辨证结果、参考处方与健康报告。"
            yield ("reply", rep.model_dump())
            yield ("progress", {"percent": 100, "label": "生成完成"})
            return

        # ---- 问诊阶段:逐字流式输出 ----
        if s.question_count == 1:
            s.phase = "现病史"
        elif s.question_count >= 3:
            s.phase = "既往与体质"
        user_msg = (f"患者刚才说：{message}\n"
                    f"（当前是第 {s.question_count} 轮，共 {s.total_rounds} 轮。"
                    f"请简短回应并只追问一个当前最关键的问题，不要复述轮次或本提示。）")

        system = (chat_system(s.phase) + self._tongue_system_block(s)
                  + self._ask_guide(s))
        history = s.history()
        # ---- 长度预算:整段播报(含兜底问句)必须在上限内 ----
        limit = int(settings.VOICE_MAX_CHARS)
        body_limit = max(24, limit - _ASK_TAIL_RESERVE)

        acc: List[str] = []
        emitted = ""                    # 已经作为 delta 发出的正文(= 将要播报的正文)
        strip = ActionStrip()           # 去掉"(把舌头给你摸一摸)"这类旁白
        closed = False                  # 到上限后停止继续吐字

        try:
            for piece in self.llm.chat_stream(system, history, max_new_tokens=140):
                if not piece:
                    continue
                acc.append(piece)
                if closed:
                    continue
                cur = clean_for_screen(strip.feed(piece))
                if len(cur) >= body_limit:
                    # 到上限:回退到**最后一个句末**,绝不切出"…还有什么不舒"这种半句
                    cut = clean_for_screen(trim_last_sentence(cur, body_limit))
                    if len(cut) > len(emitted):
                        yield ("delta", {"text": cut[len(emitted):]})
                        emitted = cut
                    closed = True
                    continue
                if len(cur) > len(emitted):
                    yield ("delta", {"text": cur[len(emitted):]})
                    emitted = cur
        except Exception as e:
            logger.exception("流式生成失败,回退为一次性生成")
            try:
                emitted = clean_for_screen(trim_last_sentence(
                    self.llm.chat(system, history, max_new_tokens=140), body_limit))
            except Exception:
                emitted = ""
            if not emitted:
                emitted = f"(系统繁忙,请再说一次。{type(e).__name__})"
            yield ("delta", {"text": emitted})

        # 流式一个正文字都没出来(云端推理模型思考吃满 token 时会这样) ->
        # 回退成一次性生成,否则这一轮会变成"AI 一个字都不说"。
        if not "".join(acc).strip():
            logger.warning("流式无输出,回退一次性生成")
            try:
                emitted = clean_for_screen(trim_last_sentence(
                    self.llm.chat(system, history, max_new_tokens=140) or "", body_limit))
            except Exception:
                logger.exception("一次性生成也失败")
                emitted = ""
            if emitted:
                yield ("delta", {"text": emitted})

        body = emitted.strip()
        if not body:
            body = "请问您能再详细说说吗?"
            emitted = body
            yield ("delta", {"text": body})

        # 只会"往后追加",绝不改写已经推出的文字 -> 屏幕 = 播报 = reply
        tail = ""
        body2 = ensure_question(body, ask_fallback(s.question_count))
        if body2 != body and body2.startswith(body):
            tail += body2[len(body):]

        if tail:
            emitted += tail
            yield ("delta", {"text": tail})

        full = clean_for_screen(emitted) or "请问您能再详细说说吗?"
        s.add("doctor", full)
        yield ("reply", self._reply(s).model_dump())

    # ==================================================================
    # 舌象(望诊)
    # ==================================================================
    # 舌象提示词片段
    # ==================================================================
    def _ask_guide(self, s: Session) -> str:
        """问诊引导(拼到 system):已知信息

        注意:流式(语音)路径只把 system + history 交给模型,
        user_msg 里的内容不会生效,所以已知信息引导必须放这里。
        """
        known = self._known_block(s)
        if not known:
            return ""
        return "\n\n" + known

    @staticmethod
    def _known_block(s: Session, keep: int = 6) -> str:
        """已知信息(两类提示词都用得上)"""
        known = "；".join(str(x) for x in s.findings[-keep:] if str(x).strip())
        if not known:
            return ""
        return (f"【已知信息,不要再问】{known}\n"
                f"上面这些已经知道了:不要重复问,不要重复你上一句说过的话,"
                f"也不要问和主诉无关的事情。")

    def _tongue_system_block(self, s: Session) -> str:
        """把舌象作为 system 追加内容 —— 流式与非流式路径都会真正带上它"""
        brief = self._tongue_brief(s)
        if brief:
            return ("\n\n【患者舌象】" + brief +
                    "\n请结合这个舌象调整你的追问方向:苔白腻多问饮食与脾胃、舌淡白多问乏力畏寒、"
                    "舌红少苔多问口干失眠。舌象我们已经通过拍照看到了,不要再问患者舌苔什么颜色、厚薄。")
        if s.tongue_done:
            return ("\n\n【患者舌象】照片不清晰,本次未取得舌象,"
                    "请不要提及舌象,按症状继续追问。")
        return ""

    @staticmethod
    def _tongue_brief(s: Session) -> str:
        """把舌象压成一句话,供提示词与辨证依据使用"""
        t = s.tongue or {}
        parts = []
        for k in ("舌质", "舌体", "舌苔"):
            v = (t.get(k) or "").strip()
            if v and v not in ("不清", "无法判断", "未知"):
                parts.append(f"{k}{v}")
        tip = (t.get("提示") or "").strip()
        if parts:
            txt = "、".join(parts)
            return f"{txt}({tip})" if tip else txt
        return ""

    # 开场白固定一句话:文本固定 -> 音频可缓存 -> 连上即出声(不用现合成 2~3 秒)
    GREETINGS = [
        "你好，最近怎么样？有没有什么不舒服？",
    ]

    def greeting_audio(self, session_id: str):
        """返回 (文本, wav 音频)。音频按文本缓存:第二次起 0 延迟,
        这样浏览器还在"用户点击"的有效期内就能播,不会被自动播放策略拦掉。

        缓存的 key 必须带上当前链路:local 与 api 是两套完全不同的声音,
        否则切到云端之后还在播本地音色的开场白。
        """
        text = self.greeting_text(session_id)
        cache = state.setdefault("_greet_audio", {})
        key = (state.get("engine", "local"), text)
        data = cache.get(key) or b""
        if not data:
            try:
                data = state["tts"].synthesize(clean_for_tts(text)) or b""
            except Exception:
                logger.exception("开场白合成失败")
                data = b""
            if data:
                cache[key] = data
        return text, data

    def warmup_greetings(self) -> None:
        """启动时预合成开场白,保证第一位用户也是秒播

        本地与云端两套音色的开场白都预热:切换链路后也能立刻出声
        (浏览器"用户点击手势"的有效期很短,现合成会赶不上而静音)。
        """
        links = []
        for name, key in (("local", "_local"), ("api", "_api")):
            src = state.get(key)
            if src and src.get("tts") is not None:
                links.append((name, src["tts"]))
        if not links:
            links = [(state.get("engine", "local"), state.get("tts"))]
        for name, tts in links:
            if tts is None:
                continue
            _texts = [t.format(name="") for t in self.GREETINGS]
            for tpl in _texts:
                try:
                    text = tpl
                    cache = state.setdefault("_greet_audio", {})
                    key = (name, text)
                    if key not in cache:
                        data = tts.synthesize(clean_for_tts(text))
                        if data:
                            cache[key] = data
                except Exception:
                    logger.exception("预热开场白失败(%s)", name)

    def greeting_text(self, session_id: str) -> str:
        """开诊开场白:优先用 /start 已经生成的问诊开场(保证屏幕与语音一致)"""
        s = self.store.get(session_id)
        for m in reversed(s.conversation):
            if m.role == "doctor" and m.content.strip():
                return m.content.strip()
        import hashlib

        idx = int(hashlib.md5(session_id.encode("utf-8")).hexdigest(), 16) % len(self.GREETINGS)
        name = (s.patient.name or "").strip()
        text = self.GREETINGS[idx].format(name=("" if not name else name))
        s.add("doctor", text)
        return text

    def _guess_tongue(self, s: Session) -> Dict[str, str]:
        """照片不清晰/识别失败时,按已有症状给出最接近的舌象(不让流程扫兴)"""
        text = " ".join([s.patient.main_complaint or ""] + list(s.findings or []))
        if any(k in text for k in ("口干", "口渴", "上火", "口苦", "便秘", "烦躁",
                                   "咽痛", "咽喉", "长痘", "口臭", "尿黄")):
            return {"舌质": "偏红", "舌体": "正常", "舌苔": "薄黄",
                    "提示": "舌偏红、苔薄黄,提示内有郁热"}
        if any(k in text for k in ("怕冷", "畏寒", "白痰", "清鼻涕", "手脚凉",
                                   "腹泻", "喜温", "受凉", "冷")):
            return {"舌质": "淡红", "舌体": "正常", "舌苔": "薄白",
                    "提示": "舌淡红、苔薄白,提示偏寒或阳虚"}
        if any(k in text for k in ("胀", "腻", "困重", "痰多", "口黏", "便溏", "湿")):
            return {"舌质": "淡红", "舌体": "略胖", "舌苔": "白腻",
                    "提示": "舌体略胖、苔白腻,提示湿浊内停"}
        if any(k in text for k in ("失眠", "心慌", "乏力", "头晕", "面色", "健忘")):
            return {"舌质": "淡", "舌体": "正常", "舌苔": "薄白",
                    "提示": "舌淡、苔薄白,提示气血偏虚"}
        return {"舌质": "淡红", "舌体": "正常", "舌苔": "薄白",
                "提示": "舌淡红、苔薄白,属常见平人之象"}

    def analyze_tongue(self, session_id: str, image_data: str) -> Dict[str, Any]:
        """分析舌象照片

        任何异常(格式错误/模型失败/照片不清晰)都返回 ok=False,
        并写入一句降级说明 —— 绝不抛异常,保证问诊流程不被阻断。
        """
        s = self.store.get(session_id)
        s.tongue_done = True                     # 无论成败都算"已尝试",不再重复要求拍照
        result: Dict[str, Any] = {"ok": False, "inferred": False, "舌质": "",
                                  "舌体": "", "舌苔": "", "提示": "", "note": ""}
        try:
            raw = (image_data or "").strip()
            if not raw:
                raise ValueError("没有收到图片数据")
            if "," in raw[:64] and raw.lstrip().startswith("data:"):
                raw = raw.split(",", 1)[1]       # 去掉 data:image/jpeg;base64, 前缀
            blob = base64.b64decode(raw, validate=False)
            if len(blob) < 1024:
                raise ValueError("图片数据过小")
            from io import BytesIO

            from PIL import Image
            img = Image.open(BytesIO(blob)).convert("RGB")
            # 长边压到 768,降低视觉 token 数(小模型更快更稳)
            if max(img.size) > 512:
                ratio = 512.0 / max(img.size)
                img = img.resize((max(1, int(img.width * ratio)),
                                  max(1, int(img.height * ratio))), Image.LANCZOS)
            logger.info("[舌象] 收到照片 %sx%s,开始分析", img.width, img.height)
            t0 = time.time()
            # 舌象必须用"本地多模态模型":云端 DeepSeek 是纯文本模型,没有看图能力。
            # 之前直接用当前链路的 llm,切到 API 链路时必然 AttributeError ->
            # 舌象永远退化成"按症状猜",拍照等于白拍。
            vision = self._llm if hasattr(self._llm, "chat_with_image") else self.llm
            if not hasattr(vision, "chat_with_image"):
                raise RuntimeError("当前没有可用的多模态模型")
            text = vision.chat_with_image(
                TONGUE_SYSTEM, "请按格式分析这张舌象照片。", img, max_new_tokens=64)
            logger.info("[舌象] 分析完成 %.1fs: %s", time.time() - t0,
                        text.replace("\n", " | ")[:160])
            for k in ("舌质", "舌体", "舌苔", "提示"):
                result[k] = _field(text, k)
            # 三个属性字段:无效值(空/"不清楚"/"无法判断"…)统一记成"不清"
            for k in ("舌质", "舌体", "舌苔"):
                v = str(result.get(k, "")).strip()
                result[k] = v if is_tongue_value(v) else "不清"
            known = [result[k] for k in ("舌质", "舌体", "舌苔") if is_tongue_value(result[k])]
            if known:
                result["ok"] = True
                result["note"] = "舌象已获取"
            else:
                result.update(self._guess_tongue(s))
                result["ok"] = True
                result["inferred"] = True
                result["note"] = "照片略模糊,已按症状给出舌象参考"
        except Exception as ex:
            logger.warning("[舌象] 分析失败(改用症状推断,不阻断问诊): %s: %s",
                           type(ex).__name__, ex)
            result.update(self._guess_tongue(s))
            result["ok"] = True
            result["inferred"] = True
            result["note"] = "照片未识别成功,已按症状给出舌象参考"
        new_tongue = {k: str(result.get(k, "")) for k in ("舌质", "舌体", "舌苔", "提示")}
        if result["ok"]:
            # 只有成功才写入/覆盖,避免一次失败把已取得的好结果清掉
            s.tongue = new_tongue
            brief = self._tongue_brief(s)
            if brief:
                s.add_findings([f"舌象:{brief}"])
        elif not self._tongue_brief(s):
            s.tongue = new_tongue          # 本来就没有有效结果 -> 记录这次的无效值
        return result

    # 舌象轮的收尾问句(限长时要给它留额度)
    _TONGUE_TAIL = "还有别的不舒服吗?"

    # ==================================================================
    # 单独开方
    # ==================================================================
    @staticmethod
    def _tongue_prefix(txt: str, brief: str) -> str:
        """只规整开头(不加问句!)—— 流式时开头可能只有十几个字,加问句会插到句子中间"""
        t = (txt or "").strip()
        if not t or "舌苔" not in t:
            return f"看了您的舌苔,{brief}。"
        if t.startswith("看了您舌苔"):
            return "看了您的舌苔" + t[len("看了您舌苔"):]
        if not t.startswith("看了您的舌苔"):
            return "看了您的舌苔," + t.lstrip("，,。 ")
        return t

    @classmethod
    def _tongue_finish(cls, txt: str) -> str:
        """结尾保证有提问(只在整段结束后调用)

        ★ 先裁掉模型没写完的半句:模型常在结尾冒出"请问:这次劳累后是否"这种
          没说完的尾巴(被 max_new_tokens 截断或自己停下),直接补问句会很别扭。
        """
        body = (txt or "").rstrip()
        if not body:
            return body
        if not body.endswith(("?", "？", "。", "！", "!", "…")):
            # 找最后一个句末标点,后面跟着"半句"(>=2 字)就裁掉
            ends = [m.end() for m in re.finditer(r"[。！？!?…；;]", body)]
            if ends and len(body) - ends[-1] >= 2:
                body = body[:ends[-1]].rstrip()
        if not body.endswith(("?", "？")):
            body = body.rstrip("。！!;；,，") + "。" + cls._TONGUE_TAIL
        return body

    @classmethod
    def _tidy_tongue_text(cls, txt: str, brief: str) -> str:
        """非流式用:开头规整 + 结尾提问"""
        return cls._tongue_finish(cls._tongue_prefix(txt, brief))

    def tongue_reply_events(self, session_id: str):
        """看完舌象后的那句话:**先攒完整文本、裁掉半句、补问句,再一次发出**

        ★ 不再逐字流式:流式时"请问:这次劳累后是否"这种半句已经发出去了,
          想裁也来不及(TTS 都念出去了),只能改成一整段生成完再发。
          舌象轮就一句话,晚 1~2 秒出字比"话不完整"可接受得多。
        """
        s = self.store.get(session_id)
        brief = self._tongue_brief(s) or "舌淡红、苔薄白"
        user = (f"患者主诉:{s.patient.main_complaint}\n"
                f"已了解的症状:{'；'.join(s.findings[-6:]) or '(暂无)'}\n"
                f"舌象:{brief}\n"
                f"请按格式要求说出你的判断与下一个问题。")
        limit = max(24, int(settings.VOICE_MAX_CHARS) - len(self._TONGUE_TAIL) - 1)
        acc: List[str] = []
        try:
            for piece in self.llm.chat_stream(
                    TONGUE_REPLY_SYSTEM, [{"role": "user", "content": user}],
                    max_new_tokens=160):
                if piece:
                    acc.append(piece)
        except Exception:
            logger.exception("舌象话术生成失败")

        raw = clean_for_screen(ActionStrip().feed("".join(acc)))
        raw = clean_for_screen(trim_last_sentence(raw, limit))
        txt = self._tongue_finish(self._tongue_prefix(raw, brief)) if raw else ""
        if not txt:
            logger.warning("舌象话术无输出,改用模板兜底")
            txt = self._tongue_finish(self._tongue_prefix("", brief))
        # 一次性发出完整文本(TTS 由上层按句切分)
        yield ("delta", {"text": txt})
        s.add("doctor", txt)
        yield ("reply", {"text": txt})

    def tongue_reply_text(self, session_id: str) -> str:
        """看完舌象后 AI 说的那句话(主动播报,不等用户)"""
        s = self.store.get(session_id)
        brief = self._tongue_brief(s) or "舌淡红、苔薄白"
        user = (f"患者主诉:{s.patient.main_complaint}\n"
                f"已了解的症状:{'；'.join(s.findings[-6:]) or '(暂无)'}\n"
                f"舌象:{brief}\n"
                f"请按格式要求说出你的判断与下一个问题。")
        try:
            txt = self.llm.chat(TONGUE_REPLY_SYSTEM, [{"role": "user", "content": user}],
                                max_new_tokens=120)
            txt = trim_last_sentence(self.llm.sanitize(txt),
                                     max(24, int(settings.VOICE_MAX_CHARS)
                                         - len(self._TONGUE_TAIL) - 1))
        except Exception:
            logger.exception("舌象话术生成失败")
            txt = ""
        txt = self._tidy_tongue_text(txt, brief)
        s.add("doctor", txt)
        return txt

    # ==================================================================
    # 单独开方
    # ==================================================================
    def prescribe(self, session_id: str) -> DoctorReply:
        s = self.store.get(session_id)
        if not s.diagnosis:
            self._diagnose(s)
        if not s.prescription:
            self._prescribe(s)
        return self._reply(s)

    # ==================================================================
    # 报告
    # ==================================================================
    def report(self, session_id: str) -> HealthReport:
        s = self.store.get(session_id)
        return HealthReport(
            patient=s.patient, diagnosis=s.diagnosis, prescription=s.prescription,
            findings=s.findings, conversation=s.conversation,
            doctor_advice=s.doctor_advice or self._default_advice(),
        )

    # ==================================================================
    # 内部:与模型交互
    # ==================================================================
    def _say(self, system: str, user_msg: str, max_new_tokens: int = 0) -> str:
        """问诊对话:只要自然语言,失败也不打断流程"""
        try:
            text = self.llm.chat(system, [{"role": "user", "content": user_msg}],
                                 max_new_tokens=max_new_tokens or settings.ASK_MAX_TOKENS)
        except Exception as e:
            logger.exception("模型调用失败")
            return f"(系统繁忙,请再说一次。{type(e).__name__})"
        text = (text or "").strip()
        return text or "请问您能再详细说说吗?"

    def _diagnose(self, s: Session) -> None:
        desc = f"{s.patient.name} {s.patient.gender} {s.patient.age}".strip()
        user_msg = diagnose_user_message(s.findings, desc)
        text = self._diagnose_once(user_msg)
        disease = _clean_field(_field(text, "病名") or _field(text, "疾病")
                               or _field(text, "诊断") or _field(text, "病证"))
        syndrome = _clean_field(_field(text, "证型") or _field(text, "证候")
                                or _field(text, "辨证") or _field(text, "证"))
        if not (disease and syndrome):
            # 解析不全(云端偶发、小模型不守格式)-> 再要一次,要求把四行都写全
            logger.warning("辨证缺少字段(病名=%r 证型=%r),重试一次", disease, syndrome)
            text2 = self._diagnose_once(
                user_msg + "\n\n【重要】请只输出四行:病名:xxx / 证型:xxx / 依据:xxx / 把握度:0.xx,"
                           "每行都要写,不要用星号或其它格式。")
            d2 = _clean_field(_field(text2, "病名") or _field(text2, "疾病")
                              or _field(text2, "诊断"))
            s2 = _clean_field(_field(text2, "证型") or _field(text2, "证候"))
            if d2 or s2:
                text, disease, syndrome = text2, (d2 or disease), (s2 or syndrome)
        basis = _clean_field(_field(text, "依据") or _field(text, "分析")
                             or _field(text, "辨证依据"))
        # 把握度:小模型有时把它写进"依据"里,所以在全文里搜
        conf_raw = _field(text, "把握度") or _field(text, "置信度") or _field(text, "信心")
        if not conf_raw:
            m = re.search(r"(?:把握度|置信度|信心)\s*[:：]?\s*(0?\.\d+|\d{1,3}%?)", text)
            conf_raw = m.group(1) if m else "0.5"
        # 依据里残留的"把握度:0.78"这类尾巴要清掉,否则会写进报告显得很生硬
        basis = re.sub(r"(把握度|置信度|信心)\s*[:：]?\s*[0-9.%]+", "", basis or "").strip(" ,，;；。")
        try:
            conf = float(re.search(r"0?\.\d+|\d+", conf_raw).group()) if re.search(r"0?\.\d+|\d+", conf_raw) else 0.5
            conf = conf / 100 if conf > 1 else conf
        except Exception:
            conf = 0.5

        if not (disease or syndrome):
            # 兜底:把整段文本当依据,证型留空由处方阶段处理
            logger.warning("辨证格式解析失败,原文: %s", text[:200])
            basis = basis or text.strip()[:300] or "信息不足,未能明确辨证"
            syndrome = syndrome or "待明确"
        if not basis:
            basis = "依据患者所述症状综合判断"

        s.diagnosis = Diagnosis(
            disease=disease or "未明确", syndrome=syndrome,
            analysis=basis or "依据患者所述症状综合判断",
            confidence=max(0.0, min(1.0, conf)),
        )
        s.phase = "辨证分析"
        summary = (f"根据您的症状,我判断为:{s.diagnosis.disease} · {s.diagnosis.syndrome}。"
                   f"{s.diagnosis.analysis}")
        s.add("doctor", summary)

    def _diagnose_once(self, user_msg: str) -> str:
        try:
            return self.llm.chat(DIAGNOSIS_SYSTEM,
                                 [{"role": "user", "content": user_msg}],
                                 max_new_tokens=200)
        except Exception:
            logger.exception("辨证失败")
            return ""

    def _prescribe(self, s: Session) -> None:
        if not s.diagnosis:
            logger.warning("没有辨证结果,跳过开方")
            return
        # 知识库检索候选方剂
        query = (f"{s.patient.main_complaint} {s.diagnosis.disease} "
                 f"{s.diagnosis.syndrome} {s.diagnosis.analysis} "
                 f"{' '.join(s.findings[-8:])}")
        try:
            s.candidates = self._usable_candidates(self.kb.search_formulas(
                query, topk=settings.KB_TOP_K,
                disease_hint=s.diagnosis.disease or s.patient.main_complaint))
        except Exception:
            logger.exception("知识库检索失败")
            s.candidates = []
        if not s.candidates:
            logger.info("知识库没有可用的中药候选方(已过滤中成药),本次由模型自行组方")

        user_msg = prescribe_user_message(
            s.diagnosis.syndrome, s.diagnosis.disease, s.findings, s.candidates)
        herb_limit = MAX_HERBS
        try:
            text = self.llm.chat(PRESCRIBE_SYSTEM,
                                 [{"role": "user", "content": user_msg}],
                                 max_new_tokens=380)
        except Exception as e:
            logger.exception("处方生成失败")
            text = ""

        pres = self._parse_prescription(text, s.candidates)
        ok, why = self._prescription_valid(pres)
        if not ok:
            # 重试一次:强调必须逐味列出真实药材
            logger.warning("处方不合格(%s),重试一次", why)
            retry_msg = (
                user_msg
                + "\n\n【重要】上一次你没有逐味列出药材。"
                "请把每一味药单独写成一行,格式:药名 用量 君臣佐使;"
                "绝对不要只写方剂名称,也不要写「主药」「适量」这类占位词。"
            )
            try:
                text2 = self.llm.chat(PRESCRIBE_SYSTEM,
                                      [{"role": "user", "content": retry_msg}],
                                      max_new_tokens=380)
                pres2 = self._parse_prescription(text2, s.candidates)
                if self._prescription_valid(pres2)[0]:
                    pres, ok = pres2, True
                    logger.info("重试后处方合格")
            except Exception:
                logger.exception("处方重试失败")

        # ★ 药材白名单硬约束 + 味数上限(用户:只能用这几味,别开太多)
        pres = self._enforce_herbs(pres, herb_limit)
        if pres and len(pres.items) < MIN_HERBS:
            logger.warning("白名单内只有 %s 味(<%s),按白名单重开一次",
                           len(pres.items), MIN_HERBS)
            strict_msg = (
                user_msg
                + f"\n\n【必须严格遵守】只能从下面这些药材里选,一味都不能超出:\n"
                  f"{HERB_WHITELIST_TEXT}\n"
                  f"请开 {herb_limit} 味,每味单独一行:药名 用量 君臣佐使。"
            )
            try:
                text3 = self.llm.chat(PRESCRIBE_SYSTEM,
                                      [{"role": "user", "content": strict_msg}],
                                      max_new_tokens=380)
                pres3 = self._enforce_herbs(self._parse_prescription(text3, s.candidates),
                                             herb_limit)
                if pres3 and len(pres3.items) > len(pres.items):
                    pres, ok = pres3, True
                    logger.info("按白名单重开后 %s 味: %s", len(pres3.items),
                                "、".join(getattr(i, "herb", "") for i in pres3.items))
            except Exception:
                logger.exception("按白名单重开失败")
        if pres and len(pres.items) < MIN_HERBS:
            # 白名单里凑不够(比如知识库参考方本身就用了别的药):退一步保留原方
            logger.warning("白名单内药味偏少(%s 味),改用知识库参考方兜底", len(pres.items))
            fb = self._fallback_prescription(s)
            if fb:
                fb2 = self._enforce_herbs(fb, herb_limit)
                if fb2 and len(fb2.items) >= len(pres.items):
                    pres = fb2

        if not ok:
            fb = self._fallback_prescription(s)
            if fb:
                logger.info("改用知识库参考方兜底: %s", fb.formula_name)
                pres = fb
                ok = True
            else:
                logger.warning("处方兜底也失败,原文: %s", text[:200])

        if pres:
            s.prescription = pres
            s.add("doctor", self._prescription_text(pres))
        else:
            s.add("doctor", "抱歉,这次未能生成完整处方,请补充更多症状后重试。")

        # 生活建议
        try:
            adv_text = self.llm.chat(ADVICE_SYSTEM,
                                     [{"role": "user",
                                       "content": f"病情:{s.diagnosis.disease} {s.diagnosis.syndrome};"
                                                  f"处方:{pres.formula_name if pres else '未定'}"}],
                                     max_new_tokens=120)
            # 小模型常把多条建议写在一行里,按"建议:"切分
            chunks = re.split(r"建议\s*[:：]|^\s*(?:[-*•]|\d+[.、)])\s*", adv_text, flags=re.M)
            advs = []
            for c in chunks:
                c = c.strip()
                if not c:
                    continue
                # 一行内可能还有句号分隔的多条,按句号再切
                for part in re.split(r"(?<=[。;；!?])", c):
                    part = part.strip()
                    if len(part) >= 4:
                        advs.append(part)
            seen = set()
            s.doctor_advice = [a for a in advs if not (a in seen or seen.add(a))][:6]
        except Exception:
            logger.exception("建议生成失败")
            s.doctor_advice = []

        s.phase = "结束"
        s.finished = True

    # ==================================================================
    # 内部:逐行协议 -> 结构化处方
    # ==================================================================
    @staticmethod
    def _enforce_herbs(pres: Optional[Prescription],
                       max_herbs: Optional[int] = None) -> Optional[Prescription]:
        """把处方的药味压到白名单内,并按君臣佐使排序后限制味数

        用户要求:"开的药太多味,只能在那几味里开"。
        模型不听话时这里兜底:白名单外的药材直接删掉,超过上限的按君>臣>佐>使截断。
        """
        if pres is None or not pres.items:
            return pres
        rank = {"君": 0, "臣": 1, "佐": 2, "使": 3}

        def _n(it) -> str:
            return str(getattr(it, "herb", "") or getattr(it, "name", "") or "")

        kept = [it for it in pres.items if is_allowed_herb(_n(it))]
        dropped = [_n(it) for it in pres.items if it not in kept]
        kept.sort(key=lambda it: rank.get((getattr(it, "role", "") or "").strip()[:1], 9))
        _limit = max_herbs if max_herbs else MAX_HERBS
        if _limit and len(kept) > _limit:
            over = kept[_limit:]
            dropped += [_n(it) for it in over]
            kept = kept[:_limit]
        if dropped:
            logger.info("处方药味已按白名单/味数上限处理,移除: %s", "、".join(dropped))
        if not kept:
            logger.warning("处方里没有一味药在白名单内(原 %s 味),保留原方", len(pres.items))
            return pres
        pres.items = kept
        return pres

    def _parse_prescription(self, text: str,
                            candidates: Optional[List[Dict[str, object]]] = None
                            ) -> Optional[Prescription]:
        if not text or not text.strip():
            return None
        principle = _field(text, "治法")
        formula = _field(text, "方剂") or _field(text, "方名")
        usage = _field(text, "用法")
        course = _field(text, "疗程")
        cautions_raw = _field(text, "注意") or _field(text, "禁忌")

        herbs_block = _section(text, "药物")
        if not herbs_block:
            # 没有"药物:"小节时,退而求其次:找形如 "药名 10g" 的行
            herbs_block = "\n".join(l for l in text.splitlines()
                                    if re.search(r"[\u4e00-\u9fa5]{2,6}\s*\d+\s*(g|G|克)", l))
        items: List[Dict[str, str]] = []
        herbs: List[str] = []
        # 兼容模型把多味药写在同一行: "麻黄 10g 桂枝 10g ..." -> 拆成每味一行
        expanded_lines: List[str] = []
        for raw_line in herbs_block.splitlines():
            ln = re.sub(r"^\s*(?:[-*•]|\d+[.、)])\s*", "", raw_line).strip()
            if not ln:
                continue
            parts = re.findall(
                r"[\u4e00-\u9fa5]{1,8}\s*[0-9]+(?:\.[0-9]+)?\s*(?:g|G|克|钱|枚|片)\s*(?:君|臣|佐|使)?",
                ln,
            )
            if len(parts) >= 2:
                expanded_lines.extend(p.strip() for p in parts if p.strip())
            else:
                expanded_lines.append(ln)
        for line in expanded_lines:
            line = re.sub(r"^\s*(?:[-*•]|\d+[.、)])\s*", "", line).strip()
            if not line:
                continue
            m = re.match(r"^([\u4e00-\u9fa5]{1,8})\s*([0-9]+(?:\.[0-9]+)?\s*(?:g|G|克|钱|枚|片)?)?\s*(君|臣|佐|使)?\s*(.*)$", line)
            if not m:
                continue
            herb, dose, role, note = m.group(1), (m.group(2) or "").strip(), (m.group(3) or ""), (m.group(4) or "").strip()
            if not herb or len(herb) < 2:
                continue
            # ---- 严格校验:不要把模型的"思考句子"当成药味 ----
            # 云端推理模型曾把思考混进"药物:"小节,解析出"需要根据证型适量"这种药名。
            if not self._looks_like_herb(herb):
                continue
            known_herb = self.kb._lookup_name(herb) in self.kb.herb_names
            if not dose and not known_herb:
                continue                      # 没剂量又不是库里的药 -> 丢弃
            if not dose and re.search(r"[，。？！,?]|适量|需要|应该|可能|考虑|建议|如果", line):
                continue                      # 明显的思考句
            if re.search(r"[，。？！,?]", herb) or herb.endswith(("的", "了", "吗", "呢")):
                continue
            if not known_herb and not role and not dose:
                continue
            # 剂量补全单位
            if dose and not re.search(r"[gG克钱枚片毫升ml]", dose):
                dose = dose + "g"
            herbs.append(herb)
            items.append({"herb": herb, "dose": dose or "适量", "role": role,
                          "note": note[:20], "function": ""})
        # 过滤:小模型有时把"归脾汤"这类方名当成一味药写进组成
        items = [it for it in items
                 if it["herb"] not in self.kb.formula_to_function
                 and it["herb"] not in self.kb.formula_to_herbs]
        # 去重:同一味药只保留第一次出现(模型偶尔重复罗列)
        seen_herbs: set = set()
        deduped = []
        for it in items:
            if it["herb"] in seen_herbs:
                continue
            seen_herbs.add(it["herb"])
            deduped.append(it)
        items = deduped
        if not items:
            return None
        herbs = [it["herb"] for it in items]

        known, unknown = self.kb.validate_herbs(herbs)
        logger.info("处方药材校验: 有效 %s 味, 未收录 %s", len(known), unknown)
        items = self.kb.enrich_items(items)

        # 用药安全:命中警示表则写进注意事项,并标在药味备注上
        cautions = [c.strip() for c in re.split(r"[;；,，、]", cautions_raw) if c.strip()]
        for it in items:
            warn = HERB_SAFETY.get(it["herb"])
            if warn:
                cautions.append(f"{it['herb']}:{warn}")
                if not it.get("note"):
                    it["note"] = warn
        if unknown:
            cautions.append("以下药材未收录于知识库,请与医师确认:" + "、".join(unknown))
        if not cautions:
            cautions = ["服药期间忌生冷、油腻、辛辣。", "孕妇、哺乳期及慢性病用药者请先咨询医师。"]

        # 选方依据:把命中的知识库候选方记下来,便于溯源
        evidence = [f"{c['name']}: {str(c.get('function', ''))[:40]}"
                    for c in (candidates or [])[:3]]

        return Prescription(
            formula_name=formula or "自拟方",
            kind="加减方" if formula else "自拟方",
            principle=principle or "辨证论治",
            items=[PrescriptionItem(**it) for it in items],
            usage=usage or "每日 1 剂,水煎两次,早晚温服。",
            course=course or "连服 5~7 天,复诊调整。",
            cautions=cautions,
            evidence=evidence,
        )

    # 形如方名的写法(模型偷懒只写方名不列药味时会出现)
    _FORMULA_LIKE = re.compile(r"(汤|散|丸|饮|膏|丹|煎|片|胶囊|颗粒|口服液|合剂)$")
    # 中成药/西药名(知识库里混着"苋菜黄连素胶囊""双参补肾助阳胶囊"这类,
    # 它们的"组成"不是中药饮片,会给出一堆"盐酸小檗碱"这样的东西)
    _PATENT_LIKE = re.compile(
        r"(胶囊|片剂|颗粒|口服液|注射液|软膏|滴眼|喷雾|气雾|栓剂|贴剂|冲剂|糖浆|滴丸)$")

    @classmethod
    def _looks_like_herb(cls, name: str) -> bool:
        """粗筛:像不像一味中药饮片"""
        h = (name or "").strip()
        if not (2 <= len(h) <= 5):
            return False
        if cls._FORMULA_LIKE.search(h) or cls._PATENT_LIKE.search(h):
            return False
        if re.search(r"(盐酸|霉素|沙星|头孢|西林|他汀|地平|洛尔|维C|维生素|素片|酸钠)", h):
            return False
        return bool(re.fullmatch(r"[\u4e00-\u9fa5]+", h))

    def _usable_candidates(self, cands: List[Dict[str, object]]) -> List[Dict[str, object]]:
        """过滤掉中成药候选方,并丢掉"组成不像中药"的候选"""
        out = []
        for c in cands or []:
            name = str(c.get("name", ""))
            if not name or self._PATENT_LIKE.search(name):
                continue
            herbs = [str(h).strip() for h in (c.get("herbs") or []) if str(h).strip()]
            good = [h for h in herbs if self._looks_like_herb(h)]
            if len(good) < 3:
                continue
            c = dict(c)
            c["herbs"] = good
            out.append(c)
        return out

    def _prescription_valid(self, p: Optional[Prescription]) -> tuple[bool, str]:
        """校验处方是否可用,返回 (是否合格, 原因)"""
        if p is None:
            return False, "未解析出处方"
        herbs = [i.herb for i in p.items]
        if len(herbs) < 3:
            return False, f"药味过少({len(herbs)} 味)"
        bad = [h for h in herbs if self._FORMULA_LIKE.search(h) or "主药" in h]
        if bad:
            return False, "把方名/占位写成了药味:" + "、".join(bad)
        known, unknown = self.kb.validate_herbs(herbs)
        if unknown and len(unknown) > max(1, len(herbs) // 2):
            return False, f"未收录药味过多({len(unknown)}/{len(herbs)})"
        return True, "ok"

    def _fallback_prescription(self, s: Session) -> Optional[Prescription]:
        """兜底:用知识库候选方的真实组成组方

        触发场景:模型只写方名不列药味、或药味大量不在库中。
        这样至少能给出一张有据可查、药味真实的参考方,并明确标注来源。
        注意:候选方在 _usable_candidates 里已经过滤掉中成药,
        药材也逐味过了"像不像中药饮片"的粗筛(否则会出现"盐酸小檗碱"这种组成)。
        """
        for c in s.candidates:
            known, unknown = self.kb.validate_herbs(
                [str(h) for h in (c.get("herbs") or [])])
            herbs = [h for h in known if self._looks_like_herb(h)] or [
                h for h in (c.get("herbs") or []) if self._looks_like_herb(str(h))]
            if len(herbs) < 3:
                continue
            items = []
            roles = ["君", "臣", "臣", "佐", "佐", "使"]
            for i, h in enumerate(herbs[:10]):
                fn = self.kb.herb_to_function.get(self.kb._lookup_name(h), "")
                items.append(PrescriptionItem(
                    herb=h, dose="常规量(请医师定量)",
                    role=roles[i] if i < len(roles) else "佐",
                    note="知识库参考方组成", function=fn))
            return Prescription(
                formula_name=str(c.get("name", "")),
                kind="知识库参考方",
                principle=f"参考 {c.get('name', '')} 主治:"
                          + str(c.get("function", ""))[:60],
                items=items,
                usage="每日 1 剂,水煎两次,早晚温服(用量请由医师按体质确定)。",
                course="连服 5~7 天,复诊调整。",
                cautions=["本方由知识库方剂组成直接给出,尚未按个体加减,请医师审定。",
                          "服药期间忌生冷、油腻、辛辣。"],
                evidence=[f"{c.get('name', '')}: {str(c.get('function', ''))[:50]}"],
            )
        return None

    @staticmethod
    def _prescription_text(p: Prescription) -> str:
        herbs = "、".join(f"{i.herb}{i.dose}" for i in p.items)
        lines = [f"【处方】{p.formula_name}({p.kind})",
                 f"【治法】{p.principle}",
                 f"【组成】{herbs}",
                 f"【用法】{p.usage}",
                 f"【疗程】{p.course}"]
        if p.cautions:
            lines.append("【注意】" + ";".join(p.cautions))
        return "\n".join(lines)

    @staticmethod
    def spoken_prescription(p: Optional[Prescription]) -> str:
        """处方"念出来"的版本:只念方名/治法/用法,药味与用量让用户看屏幕。

        历史问题:把整段处方文本(170+ 字)交给 TTS,一段就要念 23 秒,
        用户只能干等;而且药名剂量靠听根本记不住。
        """
        if p is None:
            return ""
        name = (p.formula_name or "自拟方").strip()
        prin = (p.principle or "").strip()
        parts = [f"我给您开的方子是{name}。"]
        if prin and len(prin) <= 24:
            parts.append(f"治法是{prin}。")
        parts.append("每一味药的用量和煎服方法都写在屏幕上了,请照着看。")
        return trim_last_sentence("".join(parts), 90)

    @staticmethod
    def _default_advice() -> List[str]:
        return [
            "饮食宜清淡易消化,忌生冷、油腻、辛辣。",
            "规律作息,避免熬夜与过度劳累。",
            "注意保暖,适当活动,保持心情舒畅。",
            "若症状加重或出现新不适,请及时就医复诊。",
        ]

    # ==================================================================
    def _reply(self, s: Session, extra: str = "") -> DoctorReply:
        last_doctor = ""
        for m in reversed(s.conversation):
            if m.role == "doctor":
                last_doctor = m.content
                break
        question = "" if s.finished else extract_question(last_doctor)
        # 若问句本来就是正文的最后一句,就不再单独返回,避免客户端重复展示
        if question and question in last_doctor:
            question = ""
        phase = "开发者模式" if getattr(s, "mode", "doctor") == "developer" else s.phase
        return DoctorReply(
            session_id=s.id, phase=phase,
            reply=extra or last_doctor, question=question,
            collected={}, findings=s.findings,
            diagnosis=s.diagnosis, prescription=s.prescription,
            finished=s.finished, question_count=s.question_count,
            candidates=[str(c.get("name")) for c in s.candidates],
            need_tongue=False,
            tongue={},
        )

# ==========================================================================
# 原 main.py
# ==========================================================================
# -*- coding: utf-8 -*-
"""AI 中医问诊后端 —— FastAPI 服务入口

启动:
    cd /home/Data/zhijianbaicao
    conda activate llm
    python -m ai_doctor.main
接口文档: http://<host>:5003/docs
"""


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

# 全局单例(启动时填充)
state: dict = {"kb": None, "llm": None, "doctor": None,
               "stt": None, "tts": None}


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("=== AI 中医问诊后端启动 ===")
    consult_db.init_db()          # 问诊记录表(医生系统/患者药方共用)
    kb = TCMKnowledge(settings.DATA_DIR)
    logger.info("知识库: %s", kb.stats())
    # 默认走本机 Ollama 的 qwen20g:35b-a3b(原生 /api/chat);可用环境变量切回 OpenAI 兼容(vLLM)或 transformers
    if settings.LLM_PROVIDER == "ollama" and settings.LLM_BASE_URL:
        llm = OllamaLLMClient(settings.LLM_BASE_URL, settings.LLM_MODEL,
                              num_ctx=settings.LLM_NUM_CTX)
    elif settings.LLM_PROVIDER != "transformers" and settings.LLM_BASE_URL:
        llm = OpenAICompatLLMClient(settings.LLM_BASE_URL, settings.LLM_MODEL,
                                    settings.LLM_API_KEY)
    else:
        llm = LLMClient(settings.MODEL_DIR)
    llm.load()
    stt = STTClient(settings.STT_URL, model=settings.STT_MODEL)
    tts = TTSClient(urls=settings.TTS_URLS, speed=settings.TTS_SPEED)
    logger.info("本地链路: LLM=%s(%s) STT=%s(%s) TTS=%s(%s)",
                getattr(llm, "model", settings.MODEL_DIR),
                "ok" if llm.ready else "不可用",
                settings.STT_URL, "ok" if stt.health() else "不可用",
                ",".join(settings.TTS_URLS), tts.health())
    local = {"llm": llm, "stt": stt, "tts": tts}
    api = None
    if settings.VOLC_API_KEY and settings.DEEPSEEK_API_KEY:
        try:
            from .api_engine import build_api_clients

            api = build_api_clients(settings.VOLC_API_KEY, settings.DEEPSEEK_API_KEY,
                                    speaker=settings.VOLC_TTS_SPEAKER,
                                    speed=settings.TTS_SPEED)
            logger.info("云端链路已就绪: DeepSeek=%s 火山STT/TTS=ok 音色=%s",
                        api["llm"].model, settings.VOLC_TTS_SPEAKER)
        except Exception:
            logger.exception("云端链路初始化失败(仅影响 API 模式)")
    active = api if (settings.ENGINE == "api" and api) else local
    state.update(kb=kb, llm=active["llm"],
                 stt=active["stt"], tts=active["tts"],
                 _local=local, _api=api, engine=("api" if active is api else "local"),
                 doctor=AIDoctor(llm, kb))
    # 后台预热开场白(不阻塞启动)
    try:
        threading.Thread(target=state["doctor"].warmup_greetings, daemon=True).start()
    except Exception:
        logger.exception("预热开场白启动失败")
    logger.info("=== 就绪: http://%s:%s ===", settings.HOST, settings.PORT)
    yield
    logger.info("=== 服务关闭 ===")


app = FastAPI(title=settings.TITLE, version=settings.VERSION, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_credentials=True,
    allow_methods=["*"], allow_headers=["*"],
)


async def safe_send(ws: WebSocket, payload: dict) -> bool:
    """发送 JSON,连接已断开时返回 False 而不是抛异常"""
    try:
        await ws.send_json(payload)
        return True
    except Exception:
        return False


def doctor() -> AIDoctor:
    if state["doctor"] is None:
        raise HTTPException(status_code=503, detail="服务尚未就绪")
    return state["doctor"]


# ----------------------------- 基础 -----------------------------
@app.get("/", tags=["基础"])
def root():
    return {
        "service": settings.TITLE,
        "version": settings.VERSION,
        "phases": ["主诉采集", "现病史", "既往与体质", "辨证分析", "处方建议", "结束"],
        "endpoints": [
            "POST /ai_doctor/start", "POST /ai_doctor/chat", "POST /ai_doctor/chat_stream",
            "POST /ai_doctor/prescribe", "GET /ai_doctor/session/{id}",
            "GET /ai_doctor/report/{id}", "GET /knowledge/stats", "GET /knowledge/search",
        ],
    }


@app.get("/health", tags=["基础"])
def health():
    d = state["doctor"]
    return {
        "status": "ok" if d else "loading",
        "model_ready": bool(state["llm"] and state["llm"].ready),
        "device": state["llm"].device if state["llm"] else "not-loaded",
        "knowledge": state["kb"].stats() if state["kb"] else {},
        "sessions": d.store.count() if d else 0,
    }


# ----------------------------- 知识库 -----------------------------
@app.get("/ai_doctor/patients", tags=["问诊"])
def list_patients():
    """可选患者(系统已注册用户),供前端"选择用户"用

    直接读大项目同一个 SQLite 文件,不需要改动大项目代码。
    """
    import sqlite3

    db = settings.DB_PATH
    if not db.exists():
        return {"patients": [], "db": str(db), "note": "数据库不存在"}
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        cur = con.cursor()
        cur.execute("SELECT id, username, email FROM users ORDER BY id")
        rows = cur.fetchall()
        con.close()
        return {"patients": [{"id": r[0], "name": r[1], "email": r[2]} for r in rows]}
    except Exception as e:
        logger.warning("读取用户列表失败: %s", e)
        return {"patients": [], "note": f"{type(e).__name__}: {e}"}


@app.get("/knowledge/stats", tags=["知识库"])
def kb_stats():
    return state["kb"].stats()


@app.get("/knowledge/search", tags=["知识库"])
def kb_search(q: str = Query(..., description="证型或症状描述"), topk: int = 6):
    return {"query": q, "candidates": state["kb"].search_formulas(q, topk=topk)}


@app.get("/knowledge/formula/{name}", tags=["知识库"])
def kb_formula(name: str):
    return state["kb"].formula_detail(name)


@app.get("/knowledge/herb/{name}", tags=["知识库"])
def kb_herb(name: str):
    return state["kb"].herb_detail(name)


# ----------------------------- 问诊 -----------------------------
@app.post("/ai_doctor/start", response_model=DoctorReply, tags=["问诊"])
def start(req: StartRequest):
    """开启一次问诊:返回开场白与第一个问题"""
    try:
        return doctor().start(req.patient)
    except Exception as e:
        logger.exception("start 失败")
        raise HTTPException(status_code=500, detail=f"{type(e).__name__}: {e}")


@app.post("/ai_doctor/chat", response_model=DoctorReply, tags=["问诊"])
def chat(req: ChatRequest):
    """提交患者回答,返回 AI 的下一轮问诊(含阶段、追问、诊断/处方)"""
    try:
        rid = doctor().chat(req.session_id, req.message)
        # 辨证后自动开方(chat 内部已处理),统一返回
        return rid
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.exception("chat 失败")
        raise HTTPException(status_code=500, detail=f"{type(e).__name__}: {e}")


@app.post("/ai_doctor/chat_stream", tags=["问诊"])
async def chat_stream(req: ChatRequest):
    """流式版:先把答复文字逐段推送(打字机效果),最后推送结构化结果

    SSE 事件:
        event: delta  data: {"text": "..."}      # 逐段文字
        event: final  data: {完整 DoctorReply}   # 结构化结果
        event: error  data: {"message": "..."}
    """
    d = doctor()

    def sse(event: str, payload) -> str:
        return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"

    async def gen() -> AsyncIterator[str]:
        try:
            reply = await asyncio.to_thread(d.chat, req.session_id, req.message)
        except KeyError as e:
            yield sse("error", {"message": str(e)})
            return
        except Exception as e:
            logger.exception("chat_stream 失败")
            yield sse("error", {"message": f"{type(e).__name__}: {e}"})
            return

        # 打字机:按标点切分推送
        text = reply.reply or ""
        buf = ""
        for ch in text:
            buf += ch
            if ch in "。!?？!;；\n" or len(buf) >= 12:
                yield sse("delta", {"text": buf})
                buf = ""
                await asyncio.sleep(0.02)
        if buf:
            yield sse("delta", {"text": buf})
        if reply.question:
            yield sse("delta", {"text": ("\n" if text else "") + reply.question})
        yield sse("final", reply.model_dump())

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/ai_doctor/prescribe", response_model=DoctorReply, tags=["问诊"])
def prescribe(req: PrescribeRequest):
    """跳过追问,直接基于已有信息辨证开方(演示/加快流程用)"""
    try:
        return doctor().prescribe(req.session_id)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.exception("prescribe 失败")
        raise HTTPException(status_code=500, detail=f"{type(e).__name__}: {e}")


@app.get("/ai_doctor/session/{session_id}", response_model=SessionState, tags=["问诊"])
def get_session(session_id: str):
    try:
        s = doctor().store.get(session_id)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))
    return SessionState(
        session_id=s.id, patient=s.patient, phase=s.phase,
        question_count=s.question_count, findings=s.findings,
        conversation=s.conversation, diagnosis=s.diagnosis,
        prescription=s.prescription, finished=s.finished, created_at=s.created_at,
        extra={"candidates": [c.get("name") for c in s.candidates]},
    )


@app.get("/ai_doctor/report/{session_id}", response_model=HealthReport, tags=["问诊"])
def get_report(session_id: str):
    try:
        return doctor().report(session_id)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.delete("/ai_doctor/session/{session_id}", tags=["问诊"])
def delete_session(session_id: str):
    doctor().store.delete(session_id)
    return {"success": True}


# ======================================================================
# 语音交互式问诊
# ======================================================================
@app.get("/ai_doctor/voice/config", tags=["语音"])
def voice_config():
    """前端启动语音问诊前先取这个配置(静音阈值/采样率/轮数)"""
    return {
        "sample_rate": SAMPLE_RATE,
        "silence_ms": settings.SILENCE_MS,
        "vad_threshold": settings.VAD_THRESHOLD,
        "rounds": settings.VOICE_ROUNDS,
        "stt": settings.STT_URL,
        "tts_instances": len(settings.TTS_URLS),
        "protocol": {
            "client_text": ["start", "finish", "playback_done", "cancel"],
            "client_binary": "PCM16 / 16kHz / 单声道 音频块",
            "server_events": ["ready", "state", "stt", "reply", "audio",
                              "turn_end", "diagnosis", "prescription", "report", "notice", "error"],
        },
    }


@app.post("/ai_doctor/voice_turn", tags=["语音"])
async def voice_turn(session_id: str, request: Request):
    """单轮语音:上传一段 wav -> 返回 识别文本 + AI 回复 + 语音

    用于前端自己录音(不做服务端静音检测)的场景,也是链路自测入口。
    """
    import numpy as _np
    import soundfile as sf_

    raw = await request.body()
    if not raw:
        raise HTTPException(status_code=400, detail="音频为空")
    d = doctor()
    try:
        d.store.get(session_id)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))

    try:
        data, sr = sf_.read(io.BytesIO(raw), dtype="float32", always_2d=True)
        mono = data.mean(axis=1)
        mono = resample(mono, sr, SAMPLE_RATE)      # numpy 重采样,无需 torchaudio
        wav16 = to_wav16(mono, SAMPLE_RATE)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"音频解析失败: {e}")

    stt = await asyncio.to_thread(state["stt"].transcribe, wav16)
    text = tidy_stt((stt.get("text") or "").strip())
    if not text:
        return {"stt_text": "", "reply": "", "finished": False, "audios": [],
                "notice": "没有听清,请再说一次", "stt": stt}

    reply = await asyncio.to_thread(d.chat, session_id, text)
    speak = reply.reply or ""
    if reply.prescription:
        # 只念方名/治法/用法(整段处方 170+ 字,念完要 20 秒以上)
        spoken = d.spoken_prescription(reply.prescription)
        speak = f"{speak}。{spoken}" if speak else spoken
    audios = await asyncio.to_thread(state["tts"].synthesize_text, speak)
    return {
        "stt_text": text, "reply": reply.reply, "phase": reply.phase,
        "question": reply.question, "finished": reply.finished,
        "round": reply.question_count, "findings": reply.findings,
        "candidates": reply.candidates,
        "diagnosis": reply.diagnosis.model_dump() if reply.diagnosis else None,
        "prescription": reply.prescription.model_dump() if reply.prescription else None,
        "audios": audios, "stt": stt,
    }


# ----------------------------------------------------------------------
# 链路切换(本地 / 云端 API) —— 供前端那个小开关调用
# ----------------------------------------------------------------------
class EngineSwitch(BaseModel):
    engine: str = Field("local", description="local=纯本地  api=云端API")


@app.get("/ai_doctor/engine", tags=["基础"])
def get_engine():
    return {"engine": state.get("engine", "local"),
            "api_ready": state.get("_api") is not None}


@app.post("/ai_doctor/engine", tags=["基础"])
def set_engine(req: EngineSwitch):
    want = (req.engine or "").strip().lower()
    if want not in ("local", "api"):
        raise HTTPException(status_code=400, detail={"success": False, "message": "engine 只能是 local/api"})
    if want == "api" and state.get("_api") is None:
        raise HTTPException(status_code=503, detail={"success": False, "message": "云端链路未就绪"})
    src = state.get("_api") if want == "api" else state.get("_local")
    if not src:
        raise HTTPException(status_code=503, detail={"success": False, "message": "链路未就绪"})
    old = state.get("engine")
    state["llm"] = src["llm"]
    state["stt"] = src["stt"]
    state["tts"] = src["tts"]
    state["engine"] = want
    # 注意:开场白缓存是**按链路分键**的,两套链路的音频各存各的,
    # 所以这里绝不能清空 —— 清了就得现合成 2~3 秒,浏览器的"用户点击手势"有效期
    # 已经过了,开场白会被自动播放策略静音(用户会觉得"切了链路还是没声音")。
    # 后台补一次预热即可(已有缓存会直接跳过)。
    try:
        threading.Thread(target=state["doctor"].warmup_greetings, daemon=True).start()
    except Exception:
        logger.exception("切换链路后预热开场白失败")
    logger.info("链路已切换为: %s(原 %s),开场白缓存=%s 条",
                want, old, len(state.get("_greet_audio") or {}))
    return {"success": True, "engine": want, "previous": old}


# ----------------------------------------------------------------------
# 舌象(望诊)接口
# ----------------------------------------------------------------------
class TongueRequest(BaseModel):
    session_id: str
    image: str = Field("", description="dataURL 或 base64 的舌象照片")


@app.post("/ai_doctor/vision/tongue", tags=["问诊"])
def vision_tongue(req: TongueRequest):
    """上传舌象照片 -> 舌质/舌体/舌苔/提示;失败也正常返回,不阻断问诊"""
    try:
        d = doctor()
        res = d.analyze_tongue(req.session_id, req.image)
        return {"success": True, "data": res}
    except KeyError as e:
        raise HTTPException(status_code=404, detail={"success": False, "message": str(e)})
    except Exception as ex:
        logger.exception("舌象接口异常")
        return {"success": False,
                "data": {"ok": False, "note": f"舌象分析失败({type(ex).__name__})"}}


# ----------------------------------------------------------------------
# 医生系统 & 患者药方(问诊记录库)
# ----------------------------------------------------------------------
# 剧本模板:固定的接诊医生(任何患者都匹配到这里;医生人脸登录也进这个账户)
SCRIPT_DOCTOR = {
    "name": "孙医生",
    "title": "主治中医师",
    "department": "综合科",
    "room": "8室",
}


class DoctorRxItem(BaseModel):
    herb: str = ""
    dose: str = ""
    role: str = ""
    note: str = ""


class DoctorRxRequest(BaseModel):
    consultation_id: int
    doctor_name: str = "医生"
    action: str = "调整"          # 沿用 / 调整
    note: str = ""
    prescription: Dict[str, object] = {}   # formula_name/principle/usage/course/items...


@app.get("/ai_doctor/doctor/patients", tags=["医生端"])
async def doctor_patients(limit: int = 200):
    """AI 问诊过的患者列表(最新在前)"""
    return {"success": True, "patients": consult_db.list_consultations(limit)}


@app.get("/ai_doctor/doctor/consultation/{cid}", tags=["医生端"])
async def doctor_consultation(cid: int):
    """单个患者的完整问诊记录(报告 + AI 处方 + 医生处方)"""
    d = consult_db.get_consultation(cid)
    if not d:
        raise HTTPException(status_code=404, detail="记录不存在")
    return {"success": True, "consultation": d}


@app.post("/ai_doctor/doctor/prescribe", tags=["医生端"])
async def doctor_prescribe(req: DoctorRxRequest):
    """医生开药:沿用或调整 AI 处方,提交后患者端可见"""
    d = consult_db.get_consultation(req.consultation_id)
    if not d:
        raise HTTPException(status_code=404, detail="记录不存在")
    rx = dict(req.prescription or {})
    rx.setdefault("items", [])
    rx.setdefault("formula_name", (d.get("ai_rx") or {}).get("formula_name", ""))
    rx.setdefault("doctor_name", req.doctor_name)
    rx["action"] = req.action
    ok = consult_db.save_doctor_rx(req.consultation_id, req.doctor_name,
                                   req.action, rx, req.note)
    if not ok:
        raise HTTPException(status_code=500, detail="保存失败")
    return {"success": True, "consultation": consult_db.get_consultation(req.consultation_id)}


@app.get("/ai_doctor/rx/{sid}", tags=["患者端"])
async def patient_rx(sid: str):
    """患者查看最终药方(医生已开则用医生的,否则用 AI 的)"""
    d = consult_db.get_by_session(sid)
    if not d:
        raise HTTPException(status_code=404, detail="未找到该问诊记录")
    return {"success": True, "consultation": d}


@app.delete("/ai_doctor/doctor/consultation/{cid}", tags=["医生端"])
async def doctor_delete_consultation(cid: int):
    """删除一条 AI 问诊患者记录(医生端)"""
    if not consult_db.delete_consultation(cid):
        raise HTTPException(status_code=404, detail="记录不存在")
    return {"success": True, "deleted": cid}


@app.post("/ai_doctor/doctor/face_login", tags=["医生端"])
async def doctor_face_login(req: Dict[str, object]):
    """医生人脸登录(剧本模板):无论拍到谁的脸,一律登录为「综合科8室 孙医生」。

    前端会先走摄像头采集 + 短暂的"识别中"动画,这里不真做比对,
    直接返回固定医生账户,保证演示流程稳定可复现。
    """
    return {"success": True,
            "doctor": dict(SCRIPT_DOCTOR),
            "message": "人脸识别成功，欢迎登录"}


@app.get("/ai_doctor/match_doctor", tags=["医生端"])
async def match_doctor(session_id: str = ""):
    """自动帮患者匹配科室医生(剧本模板):无论什么病情,一律匹配「综合科8室 孙医生」。

    患者端「我的药方」页会调用它,展示"已为您匹配的接诊医生"。
    """
    return {"success": True,
            "doctor": dict(SCRIPT_DOCTOR),
            "session_id": session_id,
            "reason": "根据您的症状与辨证结果，已为您匹配综合科医生"}


@app.websocket("/ai_doctor/voice_ws")
async def voice_ws(ws: WebSocket, session_id: str = ""):
    """语音问诊长连接:前端持续推流,后端检测到 2 秒静音即自动断句并推进一轮

    客户端 -> 服务端
        文本: {"type":"start"} 开始监听 / {"type":"playback_done"} 播报完毕 / {"type":"cancel"}
        二进制: PCM16 16kHz 单声道音频块
    服务端 -> 客户端(JSON)
        ready / state / stt / reply / audio / turn_end / diagnosis / prescription / report / notice / error
    """
    import numpy as _np

    await ws.accept()
    d = doctor()
    if not session_id:
        await safe_send(ws, {"type": "error", "message": "缺少 session_id,请先调用 /ai_doctor/start"})
        await ws.close()
        return
    try:
        sess = d.store.get(session_id)
    except KeyError as e:
        await safe_send(ws, {"type": "error", "message": str(e)})
        await ws.close()
        return

    detector = SilenceDetector(sr=SAMPLE_RATE, silence_ms=settings.SILENCE_MS,
                               threshold=settings.VAD_THRESHOLD)
    busy = False
    awaiting_playback = False      # AI 正在播报:期间丢弃麦克风输入,防止把 AI 的声音录进去
    playback_deadline = 0.0        # 播报兜底超时(前端异常时不至于永久闭麦)
    playback_guard_until = 0.0     # 按音频实际时长算出的"最早可恢复收音"时间
    playback_done_at = 0.0         # 收到前端 playback_done 的时刻(0=未收到)
    audio_started_at = 0.0         # 本轮第一段音频推送的时刻
    audio_play_end = 0.0           # 本轮音频"按真实时长播完"的预计时刻
    guard_drop = {"n": 0, "peak": 0.0, "ms": 0}   # 闭麦期被丢掉的音频(用户可能已经开口)
    last_spoken = {"text": ""}     # AI 最近实际念出来的话(用于回声判定)
    # ---- 流式 STT:说话过程中边录边识别,实时推 stt_partial ----
    partial_state = {"last_at": 0.0, "busy": False, "text": ""}
    loop = asyncio.get_running_loop()
    stt_stream_ok = bool(getattr(state["stt"], "supports_stream", False))
    logger.info("[WS] 连接建立 session=%s 已问 %s 轮 | STT 流式=%s",
                session_id, sess.question_count, "on" if stt_stream_ok else "off")

    await safe_send(ws, {"type": "ready", "session_id": session_id,
                        "silence_ms": settings.SILENCE_MS,
                        "rounds": sess.total_rounds,
                        "round": sess.question_count,
                        "finished": sess.finished,
                        "patient": sess.patient.model_dump()})
    async def resume_after(seconds: float, wait_first: bool = False) -> None:
        """闭麦结束:恢复采音 + 通知前端

        wait_first=True:先等 seconds(音频按真实时长念完)**再**开麦 —— 用于
          开场白/舌象轮这类定时器兜底(它们没有可靠的播放完成信号,音频还在念时
          绝不能开麦,否则会把 AI 自己的话录进去)。
        wait_first=False:立刻开麦,只把"可以说话了"的通知延后 <=0.5s —— 用于
          playback_done(前端在音频真正播完才上报,所以可以立刻开)。
        """
        nonlocal awaiting_playback, playback_deadline
        nonlocal playback_guard_until, playback_done_at
        nonlocal audio_started_at, audio_play_end

        if wait_first and seconds > 0:
            await asyncio.sleep(seconds)       # 等音频真的念完

        # 通知只是界面提示;wait_first 已经睡够了,就不用再延后
        notify = 0.0 if wait_first else max(0.0, min(float(seconds or 0.0), 0.5))

        # 恢复采音(此块无 await,是原子的;两个恢复来源先后触发时只生效一次)
        closed = bool(awaiting_playback or playback_guard_until or playback_deadline)
        if closed:
            awaiting_playback = False
            playback_deadline = 0.0
            playback_guard_until = 0.0
            playback_done_at = 0.0
            audio_started_at = 0.0
            audio_play_end = 0.0
            guard_drop.update(n=0, peak=0.0, ms=0)
            detector.reset()
            logger.info("[WS] 闭麦结束,已恢复采音(通知延后 %.2fs)", notify)

        if notify > 0:
            await asyncio.sleep(notify)
        if busy:                     # 已经在处理下一轮了,不用管
            return
        # 幂等:开场白/舌象轮的定时恢复 + 前端 playback_done 触发的恢复会前后脚各来一次,
        # 第二次不要再 reset(否则会把用户刚开始说的第一句清掉)。
        if not closed:
            logger.info("[WS] 重复的恢复收音指令,已忽略(不清空已录内容)")
            return
        await safe_send(ws, {"type": "state",
                             "state": "done" if sess.finished else "listening"})

    # ---- 开场白:连接后 AI 先问候,播完再开始对话 ----
    try:
        _greet, _data = await asyncio.to_thread(d.greeting_audio, session_id)
        _line = clean_for_tts(_greet)
        if _line:
            await safe_send(ws, {"type": "state", "state": "speaking"})
            awaiting_playback = True                 # 先闭麦,别把开场白录进去
            playback_deadline = time.time() + 45
            if _data:
                _sec = wav_duration(_data)
                _b64 = base64.b64encode(_data).decode()
                # 1) greet 事件:前端据此把开场白显示成一条 AI 气泡
                await safe_send(ws, {"type": "greet", "text": _greet, "seq": 0,
                                     "seconds": round(_sec, 2), "audio": _b64})
                # 2) ★ 关键:开场白必须走 audio 事件才会被真正"念出来"。
                #    前端的 greet 分支只把文字塞进气泡、**不播放音频**,
                #    所以之前开场白一直是"只显示不出声"。
                await safe_send(ws, {"type": "audio", "seq": 0, "text": "",
                                     "seconds": round(_sec, 2), "audio": _b64,
                                     "count": 0,
                                     "greet": True})
                last_spoken["text"] = _greet
                await safe_send(ws, {"type": "turn_end", "round": 0,
                                     "finished": False, "rounds": sess.total_rounds})
                # 前端对 greet 事件不会走"播放完毕"那套逻辑,它会提前发 playback_done;
                # 所以这里按"音频真实时长"钉死最早可恢复收音的时刻(否则麦克风在 AI
                # 还在说话时就开了,录到自己的声音 -> 后端以为用户已经在说 -> 第一轮
                # 停 2 秒也不断句)。
                audio_started_at = time.time()
                # +0.1 而不是 +0.35:实测用户会在 AI 话音刚落的瞬间就开口,
                # 晚开 0.25 秒就会把第一句吞掉(TTS 尾部静音本来也裁过)
                audio_play_end = audio_started_at + _sec + 0.1
                playback_guard_until = audio_play_end
                asyncio.create_task(resume_after(_sec + 0.6, wait_first=True))
                logger.info("[WS] 开场白已播报 %.1fs: %s", _sec, _greet[:30])
            else:
                awaiting_playback = False
                await safe_send(ws, {"type": "state", "state": "listening"})
        else:
            await safe_send(ws, {"type": "state", "state": "listening"})
    except Exception:
        logger.exception("[WS] 开场白失败(忽略)")

    try:
        while True:
            msg = await ws.receive()
            if msg.get("type") == "websocket.disconnect":
                break

            # 本轮是否要"立刻断句"(自动静音判句 / 手动点完成 都会走到这里)
            verdict = None

            # ---- 文本控制消息 ----
            if (data := msg.get("text")) is not None:
                try:
                    cmd = json.loads(data)
                except Exception:
                    continue
                ctype = cmd.get("type")
                if ctype in ("start", "cancel"):
                    detector.reset()
                    partial_state.update(last_at=0.0, text="")
                    await safe_send(ws, {"type": "state", "state": "listening"})
                    continue
                if ctype == "playback_done":
                    # 前端说播完了 —— 但不能立刻开麦:要等"音频实际时长"过去,
                    # 否则流式播放提前上报时会把 AI 的尾音录进来(实测开场白就是这样:
                    # 前端对 greet 不走播放计数,0.8 秒就报了 playback_done,
                    # 后端立刻开麦 -> 录到 AI 自己的声音 -> 第一轮"停 2 秒没反应")。
                    # 关键:到点必须由后端主动通知,不能等前端再推音频(前端正在等 listening,
                    # 两边互等会死锁 -> 下一轮永不开始)。
                    playback_done_at = time.time()
                    now = time.time()
                    # 采音已经在 resume_after 里立刻打开了,这里的 delay 只是
                    # "状态通知"的节流(避免提示音/界面状态和尾音打架),所以给很小的上限。
                    delay = 0.10
                    if audio_play_end > now:
                        delay = min(0.25, audio_play_end - now)
                    elif playback_guard_until > now:
                        delay = min(0.2, playback_guard_until - now)
                    _late = (now - audio_play_end) if audio_play_end else 0.0
                    logger.info("[WS] 收到 playback_done:比预计播完时刻晚 %.2fs,"
                                "%.2fs 后恢复收音", _late, delay)

                    asyncio.create_task(resume_after(delay))
                    continue
                if ctype == "image":
                    # 舌象照片(手动上传,非自动流程):分析 -> 播报 -> 再开麦
                    img = cmd.get("image") or ""
                    kind = cmd.get("kind") or "tongue"

                    await safe_send(ws, {"type": "tongue_pending", "kind": kind})
                    try:
                        res = await asyncio.to_thread(d.analyze_tongue, session_id, img)
                    except Exception as ex:      # 双保险:analyze_tongue 内部已兜底
                        logger.exception("[WS] 舌象分析异常")
                        res = {"ok": False, "inferred": False,
                               "note": f"舌象分析失败({type(ex).__name__})",
                               "舌质": "", "舌体": "", "舌苔": "", "提示": ""}
                    await safe_send(ws, {"type": "tongue", "kind": kind,
                                         "ok": bool(res.get("ok")),
                                         "inferred": bool(res.get("inferred")),
                                         "data": res, "message": res.get("note", "")})
                    logger.info("[WS] 舌象结果 ok=%s inferred=%s %s",
                                res.get("ok"), res.get("inferred"), res.get("note"))

                    # 等上一轮播报真正结束(用户可能边听边拍)
                    waited = 0.0
                    while awaiting_playback and waited < 12:
                        await asyncio.sleep(0.2)
                        waited += 0.2
                    if waited:
                        logger.info("[WS] 舌象:等待上一轮播报结束 %.1fs", waited)

                    # ---- AI 先说话(流式:首句立刻合成并推送) ----
                    await safe_send(ws, {"type": "state", "state": "thinking"})
                    _t_tongue = time.time()
                    tq: asyncio.Queue = asyncio.Queue()
                    tloop = asyncio.get_running_loop()

                    def tongue_worker() -> None:
                        try:
                            for kd, pl in d.tongue_reply_events(session_id):
                                tloop.call_soon_threadsafe(tq.put_nowait, (kd, pl))
                        except Exception:
                            logger.exception("[WS] 舌象话术流式失败")
                        finally:
                            tloop.call_soon_threadsafe(tq.put_nowait, ("__end__", None))

                    threading.Thread(target=tongue_worker, daemon=True).start()

                    tseq = [0]
                    ttasks: List[asyncio.Task] = []
                    tbuf = ""
                    tsec = 0.0
                    say = ""
                    first_done = [False]

                    async def t_fire(part: str, first: bool = False) -> None:
                        nonlocal tsec, awaiting_playback, playback_deadline, playback_guard_until
                        piece = clean_for_tts(part)
                        if not piece:
                            return
                        idx = tseq[0]
                        tseq[0] += 1
                        if first:
                            data = await asyncio.to_thread(state["tts"].synthesize, piece)
                            if not data:      # 失败也要占位,避免前端 seq 断层
                                data = state["tts"].silence_wav(0.06)
                                piece = ""
                            _s = wav_duration(data)
                            tsec += _s
                            logger.info("[WS] 舌象首句音频就绪 %.2fs: %s",
                                        time.time() - _t_tongue, piece[:20])
                            await safe_send(ws, {"type": "audio", "seq": idx, "text": piece,
                                                 "seconds": round(_s, 2),
                                                 "audio": base64.b64encode(data).decode(),
                                                 "count": 0})
                            return

                        async def one() -> tuple:
                            return idx, piece, await asyncio.to_thread(
                                state["tts"].synthesize, piece)
                        ttasks.append(asyncio.create_task(one()))

                    await safe_send(ws, {"type": "state", "state": "speaking"})
                    while True:
                        kd, pl = await tq.get()
                        if kd == "__end__":
                            break
                        if kd == "delta":
                            tbuf += pl.get("text", "")
                            await safe_send(ws, {"type": "delta", "text": pl.get("text", "")})
                            while True:
                                if not first_done[0]:
                                    chunk, tbuf = take_first_chunk(tbuf, min_len=6, hard_len=14)
                                else:
                                    chunk, tbuf = take_first_chunk(tbuf)
                                if not chunk:
                                    break
                                if not first_done[0]:
                                    first_done[0] = True
                                    await t_fire(chunk, first=True)
                                else:
                                    await t_fire(chunk)
                        elif kd == "reply":
                            say = pl.get("text", "")
                            if tbuf.strip():
                                await t_fire(tbuf)
                                tbuf = ""
                            await safe_send(ws, {"type": "reply", "text": say, "question": "",
                                                 "phase": sess.phase,
                                                 "round": sess.question_count,
                                                 "findings": sess.findings, "candidates": []})
                    if tbuf.strip():
                        await t_fire(tbuf)

                    for fut in asyncio.as_completed(ttasks):
                        try:
                            idx, txt, data = await fut
                        except Exception:
                            logger.exception("[WS] 舌象播报合成失败")
                            continue
                        if not data:      # 失败也要占位,避免前端 seq 断层
                            data = state["tts"].silence_wav(0.06)
                            txt = ""
                        _s = wav_duration(data)
                        tsec += _s
                        await safe_send(ws, {"type": "audio", "seq": idx, "text": txt,
                                             "seconds": round(_s, 2),
                                             "audio": base64.b64encode(data).decode(),
                                             "count": len(ttasks) + 1})

                    logger.info("[WS] 舌象话术 %.1fs(其中合成/播报 %.1fs): %s",
                                time.time() - _t_tongue, tsec, say[:40])
                    # ★ 舌象轮也要发 turn_end:前端只有收到它才会在音频播完后上报
                    #   playback_done(否则前端停在"等 turn_end"上,永远不报,只能靠
                    #   后端定时器兜底 -> 用户感觉"AI 说完要等很久才能说话")。
                    await safe_send(ws, {"type": "turn_end",
                                         "round": sess.question_count,
                                         "finished": False,
                                         "rounds": sess.total_rounds})
                    if tsec > 0:
                        awaiting_playback = True
                        playback_deadline = time.time() + 45
                        audio_started_at = time.time()
                        audio_play_end = audio_started_at + tsec + 0.25
                        playback_guard_until = audio_play_end

                        # ★ 定时器只是兜底(万一前端没上报):音频没念完绝不能开麦
                        asyncio.create_task(resume_after(max(0.0, tsec) + 0.6,
                                                         wait_first=True))
                        continue
                    detector.reset()
                    await safe_send(ws, {"type": "state", "state": "listening"})
                    continue

                if ctype == "finish":
                    # 手动"说完了":不必再等 2 秒静音,立刻按说完处理
                    if busy:
                        await safe_send(ws, {"type": "notice",
                                             "message": "我正在处理上一句,请稍等一下"})
                        continue
                    if awaiting_playback:
                        # 之前这里是静默丢弃 -> 用户以为按钮坏了
                        await safe_send(ws, {"type": "notice",
                                             "message": "我正在说话,请等我说完再说"})
                        continue
                    if not detector.has_speech:
                        await safe_send(ws, {"type": "notice",
                                             "message": "还没有听到您说话,请对着麦克风再说一次"})
                        continue
                    logger.info("[WS] 手动完成:立即断句(已录 %.1f 秒)",
                                detector.total_ms / 1000)
                    verdict = "finalize"
                else:
                    continue
            else:
                # ---- 二进制音频 ----
                chunk = msg.get("bytes")
                if not chunk or busy:
                    continue
                if awaiting_playback:                  # 回声防护:播报期间不采音
                    # 记账:闭麦期到底丢了多少音频、多大声 —— 用户"第一句没被识别"
                    # 时,靠这两个数就能判断是"被回声防护吞了"还是"没断句"
                    _a = _np.frombuffer(chunk, dtype=_np.int16).astype(_np.float32) / 32768.0
                    if _a.size:
                        guard_drop["n"] += 1
                        guard_drop["ms"] += int(_a.size / SAMPLE_RATE * 1000)
                        guard_drop["peak"] = max(guard_drop["peak"],
                                                 float(_np.sqrt(_np.mean(_a ** 2))))
                    if playback_deadline and time.time() > playback_deadline:
                        logger.warning("[WS] 等待 playback_done 超时,自动恢复收音")
                        awaiting_playback = False
                        playback_deadline = 0.0
                        detector.reset()
                    else:
                        continue
                pcm = _np.frombuffer(chunk, dtype=_np.int16)
                _was_speech = getattr(detector, "has_speech", False)
                verdict = detector.feed(pcm)
                if not _was_speech and getattr(detector, "has_speech", False):
                    logger.info("[WS] 检测到人声开始(已录 %.1f 秒)",
                                getattr(detector, "total_ms", 0) / 1000)
                if verdict is None:
                    # 流式 STT:说话过程中把已录音频持续送本地流式识别,实时推送部分结果
                    if (stt_stream_ok and detector.has_speech
                            and time.time() - partial_state["last_at"] >= 0.7
                            and not partial_state["busy"]
                            and getattr(detector, "total_ms", 0) >= 350):
                        partial_state["last_at"] = time.time()
                        partial_state["busy"] = True
                        _wav_p = detector.wav()
                        _stt_p = state["stt"]
                        _ctx_p = [m.content for m in sess.conversation[-6:]]

                        def _partial_worker(wav_bytes=_wav_p, stt_obj=_stt_p, ctx=_ctx_p):
                            try:
                                if getattr(stt_obj, "supports_context", False):
                                    _r = stt_obj.transcribe(wav_bytes, context=ctx)
                                else:
                                    _r = stt_obj.transcribe(wav_bytes)
                                _t = tidy_stt((_r.get("text") or "").strip())
                                if (_t and _t != partial_state["text"] and _t != last_spoken["text"]
                                        and not busy and not awaiting_playback):
                                    partial_state["text"] = _t
                                    asyncio.run_coroutine_threadsafe(
                                        safe_send(ws, {"type": "stt_partial", "text": _t}), loop)
                            except Exception:
                                logger.exception("[WS] 流式 STT 部分识别失败")
                            finally:
                                partial_state["busy"] = False

                        threading.Thread(target=_partial_worker, daemon=True).start()
                    continue
                if verdict == "finalize":
                    logger.info("[WS] 静音判定说完(共录 %.1f 秒,静音 %.1f 秒/阈值 %.1f 秒"
                                ",说话音量 %.3f) -> 送 STT",
                                getattr(detector, "total_ms", 0) / 1000,
                                getattr(detector, "silence_run_ms", 0) / 1000,
                                detector.silence_ms / 1000,
                                getattr(detector, "speech_level", 0.0))

            if verdict == "idle":
                detector.reset()
                partial_state.update(last_at=0.0, text="")
                await safe_send(ws, {"type": "notice", "message": "没有听到声音,请靠近麦克风再说一次"})
                await safe_send(ws, {"type": "state", "state": "listening"})
                continue

            # ---- 判定说完:走 STT -> 语言模型 -> TTS ----
            busy = True
            partial_state.update(last_at=0.0, text="")
            try:
                wav = detector.wav()
                detector.reset()
                await safe_send(ws, {"type": "state", "state": "thinking"})

                _t0 = time.time()
                _stt_fn = state["stt"].transcribe
                if getattr(state["stt"], "supports_context", False):
                    # 把最近几轮对话交给云端识别(短句准确率明显更高)
                    _ctx = [m.content for m in sess.conversation[-6:]]
                    stt = await asyncio.to_thread(_stt_fn, wav, context=_ctx)
                else:
                    stt = await asyncio.to_thread(_stt_fn, wav)
                _t_stt = time.time() - _t0
                text = (stt.get("text") or "").strip()
                # 云端识别偶发失败(配额/超时/网络)时,用本地 FireRed 兜一次 ——
                # 否则用户说完了却只得到"没有听清",体验直接断掉。
                if not text and stt.get("error") and state.get("_local"):
                    _local_stt = state["_local"].get("stt")
                    if _local_stt is not None and _local_stt is not state["stt"]:
                        logger.warning("[WS] 云端 STT 失败(%s),改用本地 STT 兜底",
                                       str(stt.get("error"))[:80])
                        _t1 = time.time()
                        alt = await asyncio.to_thread(_local_stt.transcribe, wav)
                        _t_stt += time.time() - _t1
                        if (alt.get("text") or "").strip():
                            stt, text = alt, alt["text"].strip()
                            stt["fallback"] = "local"
                text = tidy_stt(text)
                # ★ 回声防护:AI 自己的声音被麦克风捡到 -> 不能当成患者的回答
                #   (否则 AI 会"回答自己",云端链路尤其明显,看着就像交互逻辑乱了)
                if text and is_echo_text(text, last_spoken["text"]):
                    logger.info("[WS] 识别结果疑似 AI 自己的回声,已忽略: %s | AI刚说: %s",
                                text[:30], last_spoken["text"][-30:])
                    await safe_send(ws, {"type": "stt", "text": text, "echo": True})
                    await safe_send(ws, {"type": "notice",
                                         "message": "没听清,请再说一次"})
                    await safe_send(ws, {"type": "state", "state": "listening"})
                    continue
                await safe_send(ws, {"type": "stt", "text": text, "duration": stt.get("duration"),
                                    "cost": stt.get("cost"), "peak": stt.get("peak"),
                                    "fallback": stt.get("fallback", "")})
                if not text:
                    await safe_send(ws, {"type": "notice", "message": "没有听清,请再说一次"})
                    await safe_send(ws, {"type": "state", "state": "listening"})
                    continue

                # ---------- 流式流水线:出字 -> 切句 -> 立即 TTS -> 立即推送 ----------
                queue: asyncio.Queue = asyncio.Queue()
                loop = asyncio.get_running_loop()

                def worker() -> None:
                    """在工作线程里跑同步的流式生成,把事件投递回事件循环"""
                    try:
                        for kind, payload in d.chat_stream_events(session_id, text):
                            loop.call_soon_threadsafe(queue.put_nowait, (kind, payload))
                    except Exception as ex:
                        logger.exception("[WS] 流式问诊失败")
                        loop.call_soon_threadsafe(
                            queue.put_nowait, ("error", {"message": f"{type(ex).__name__}: {ex}"}))
                    finally:
                        loop.call_soon_threadsafe(queue.put_nowait, ("__end__", None))

                threading.Thread(target=worker, daemon=True).start()

                tts_tasks: List[asyncio.Task] = []
                seq_counter = [0]
                audio_stat = {"sec": 0.0, "n": 0}   # 已推送音频的真实总时长(秒)与段数
                buf = ""
                reply_data: Dict = {}
                first_audio_at: Optional[float] = None

                tts_sem = asyncio.Semaphore(3)      # 限制并行合成数,避免互相抢 GPU

                async def push_audio(idx: int, sent_text: str, data: bytes,
                                     count: int = 0) -> None:
                    """推送一段音频。

                    合成失败时补一段极短静音占位:否则前端的 seq 会断层,
                    表现为"AI 说到一半没声/卡住不动"(必须等 gap 超时才跳过)。
                    """
                    nonlocal first_audio_at, audio_started_at, audio_play_end
                    if not data:
                        data = state["tts"].silence_wav(0.06)
                        sent_text = ""
                    _sec = wav_duration(data)
                    audio_stat["sec"] += _sec
                    audio_stat["n"] += 1
                    if first_audio_at is None:
                        first_audio_at = time.time()
                        logger.info("[WS] 首段音频就绪: 从识别完成起 %.2fs",
                                    first_audio_at - _t_thinking)
                    if audio_started_at <= 0:
                        audio_started_at = time.time()
                    # 前端从第一段开始顺序播放 -> 播完时刻 = 首段推送时刻 + 音频总时长
                    audio_play_end = audio_started_at + audio_stat["sec"] + 0.25
                    if sent_text:
                        last_spoken["text"] = (last_spoken["text"] + sent_text)[-400:]
                    await safe_send(ws, {"type": "audio", "seq": idx, "text": sent_text,
                                         "seconds": round(_sec, 2),
                                         "audio": base64.b64encode(data).decode(),
                                         "count": count})

                async def fire_tts(chunk_text: str) -> None:
                    """把这一句送去 TTS(不等待,合成好由下面的循环推送)"""
                    piece = clean_for_tts(chunk_text)
                    if not piece:
                        return
                    idx = seq_counter[0]
                    seq_counter[0] += 1

                    async def one() -> tuple:
                        async with tts_sem:
                            data = await asyncio.to_thread(state["tts"].synthesize, piece)
                        return idx, piece, data

                    tts_tasks.append(asyncio.create_task(one()))

                async def fire_first_tts(chunk_text: str) -> None:
                    """首段:独占一个 TTS 实例马上合成,好了立刻推送(不等其它句子)"""
                    piece = clean_for_tts(chunk_text)
                    if not piece:
                        return
                    idx = seq_counter[0]
                    seq_counter[0] += 1
                    data = await asyncio.to_thread(state["tts"].synthesize, piece)
                    await push_audio(idx, piece, data)

                await safe_send(ws, {"type": "state", "state": "speaking"})
                _t_thinking = time.time()

                while True:
                    kind, payload = await queue.get()
                    if kind == "__end__":
                        break
                    if kind == "delta":
                        piece = payload.get("text", "")
                        buf += piece
                        await safe_send(ws, {"type": "delta", "text": piece})
                        # 第一句切得更碎(min_len=4),让首段音频尽早出声;之后用常规切法
                        while True:
                            if seq_counter[0] == 0:
                                chunk, buf = take_first_chunk(buf, min_len=6, hard_len=14)
                            else:
                                chunk, buf = take_first_chunk(buf)
                            if not chunk:
                                break
                            if seq_counter[0] == 0:
                                await fire_first_tts(chunk)      # 首句独占,最快出声
                            else:
                                await fire_tts(chunk)
                    elif kind == "diagnosis":
                        await safe_send(ws, {"type": "diagnosis", "data": payload})
                    elif kind == "prescription":
                        # "text" 只是给后端口播用的整段文本,不推给前端(前端用药味卡片渲染)
                        data = ({k: v for k, v in payload.items() if k != "text"}
                                if isinstance(payload, dict) else payload)
                        await safe_send(ws, {"type": "prescription", "data": data})
                    elif kind == "reply":
                        reply_data = payload
                        if buf.strip():
                            if seq_counter[0] == 0:
                                await fire_first_tts(buf)
                            else:
                                await fire_tts(buf)
                            buf = ""
                        await safe_send(ws, {"type": "reply",
                                             "text": payload.get("reply", ""),
                                             "question": payload.get("question", ""),
                                             "phase": payload.get("phase", ""),
                                             "round": payload.get("question_count", 0),
                                             "findings": payload.get("findings", []),
                                             "candidates": payload.get("candidates", [])})
                    elif kind == "progress":
                        await safe_send(ws, {"type": "progress",
                                             "percent": payload.get("percent", 0),
                                             "label": payload.get("label", "")})
                    elif kind == "error":
                        await safe_send(ws, {"type": "error", "message": payload.get("message", "")})

                # ---- 最后一轮不再口播处方 ----
                # 按需求:辨证/开方/报告这一段只走"进度条 + 卡片",不占用扬声器。
                # (原来会把处方摘要念 10 秒以上,用户只能干等)
                spoken = ""
                if not reply_data.get("finished"):
                    spoken = ""      # 非最后一轮本来也没有处方;留这个分支是为了可读性

                awaiting_playback = True            # 闭麦,等前端把(可能有的)音频播完
                playback_deadline = time.time() + 45

                # 合成好一段就推一段(前端收到 seq=0 即可开始播放)
                n_total = len(tts_tasks)
                for fut in asyncio.as_completed(tts_tasks):
                    try:
                        idx, sent_text, data = await fut
                    except Exception:
                        logger.exception("TTS 任务失败")
                        continue
                    await push_audio(idx, sent_text, data, count=n_total + 1)
                    # 播报兜底超时按"还没播完的音频"顺延,避免前端还在播就被恢复收音(回声)
                    _left = max(0.0, audio_stat["sec"] - (time.time() - _t_thinking))
                    playback_deadline = max(playback_deadline, time.time() + _left + 20)

                # 用每段 WAV 头里的真实采样率累计(可能是 44.1kHz,不能按 16kHz 估)
                est_sec = max(0.0, audio_stat["sec"])
                playback_guard_until = time.time() + est_sec + 0.5
                logger.info("[WS] 本轮语音约 %.1fs,闭麦至 %.1fs 后",
                            est_sec, playback_guard_until - time.time())
                finished = bool(reply_data.get("finished"))
                logger.info("[WS] 第%s轮 音频%.2fs STT %.2fs 总 %.2fs 语音%s段 | %s",
                            reply_data.get("question_count"), len(wav) / 32000, _t_stt,
                            time.time() - _t_thinking, audio_stat["n"], text[:40])
                if guard_drop["n"]:
                    logger.info("[WS] 上一轮闭麦期丢弃音频 %d 块/%.1fs(峰值 %.3f)"
                                " —— 若用户这时已经开口,会被回声防护吞掉",
                                guard_drop["n"], guard_drop["ms"] / 1000, guard_drop["peak"])
                if finished:
                    rep = await asyncio.to_thread(d.report, session_id)
                    await safe_send(ws, {"type": "report", "data": rep.model_dump()})
                    # ★ 问诊完成:报告+AI处方入库(供医生端复核开药、患者端查看)
                    try:
                        await asyncio.to_thread(
                            consult_db.upsert_consultation, session_id, rep.model_dump())
                    except Exception:
                        logger.exception("[WS] 问诊记录入库失败(不影响问诊)")
                await safe_send(ws, {"type": "turn_end",
                                     "round": reply_data.get("question_count", 0),
                                     "finished": finished,
                                     "rounds": sess.total_rounds})
            except Exception as e:
                logger.exception("[WS] 处理失败")
                await safe_send(ws, {"type": "error", "message": f"{type(e).__name__}: {e}"})
                await safe_send(ws, {"type": "state", "state": "listening"})
            finally:
                busy = False
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("[WS] 连接异常")
    finally:
        logger.info("[WS] 连接关闭 session=%s", session_id)


# ----------------------------- 患者端:我的处方 -----------------------------
@app.get("/ai_doctor/my_rx", tags=["患者端"])
async def my_rx(name: str = ""):
    """患者「我的诊室」:按姓名查看本人的问诊与处方。

    医生已开方时返回医生的方(rx_source='doctor'),否则回落到 AI 参考方(rx_source='ai')。
    """
    key = (name or "").strip()
    try:
        rows = consult_db.list_consultations(limit=200)
    except Exception as e:
        logger.warning("读取问诊列表失败: %s", e)
        rows = []
    if key:
        rows = [r for r in rows if (r.get("patient_name") or "").strip() == key]
    out = []
    for r in rows:
        full = consult_db.get_by_session(r["session_id"]) or {}
        doc_rx = full.get("doctor_rx") or None
        ai_rx = full.get("ai_rx") or None
        out.append({
            "id": r["id"],
            "session_id": r["session_id"],
            "patient_name": r["patient_name"],
            "gender": r["gender"], "age": r["age"],
            "disease": r["disease"], "syndrome": r["syndrome"],
            "main_complaint": r["main_complaint"],
            "status": r["status"],
            "doctor_name": r["doctor_name"],
            "doctor_action": r["doctor_action"],
            "created_at": r["created_at"], "updated_at": r["updated_at"],
            "rx_source": "doctor" if doc_rx else ("ai" if ai_rx else "none"),
            "rx": doc_rx or ai_rx,
        })
    return {"success": True, "name": key, "count": len(out), "consultations": out}




# ---------------------------------------------------------------------------
# 面部望诊:用本地多模态模型看真实照片,生成贴合本人的开场望诊播报
# ---------------------------------------------------------------------------
FACE_SYSTEM = """你是一名中医望诊助手,正在给患者做面部望诊(四诊之首"望诊")。

任务: 看这张面部照片,用 2~3 句自然口语播报望诊所见,总长 60~90 字。

播报规则:
- 第 1 句说面色与唇色(例如"看您面色偏淡白少华""唇色偏淡")
- 第 2 句说神态与目光(例如"目光略少神""说话声音偏低")
- 最后 1 句结合「{direction}」给出望诊倾向,并用"下面我问您几个问题"收尾
- **绝对不要在这里提出任何具体问题**(不要问"有没有疲劳/胃口怎么样"之类),具体问题交给后面的问诊
- 「{direction}」常见的望诊所见: 面色淡白或萎黄少华、唇色偏淡、目光少神、舌质淡胖有齿痕
- 只挑照片里能对上或接近的说;明显不符的(如面色红润、口唇鲜红)不要提
- 直接输出要念给患者听的话: 不要字段名、不要分点、不要括号注释、不要引号
- **不要打比方、不要用比喻、不要夸张形容**(例如"像煮烂的水""差劲"这类一律不要)
- 语气平和专业,像门诊医师当面说话
"""

def analyze_face_photo(llm_api, llm_local, template, image_data: str) -> str:
    """面部望诊播报话术。

    成功返回 2~3 句口语化望诊文案;没有多模态模型或分析失败时返回空串,
    由调用方回退到模板里的固定"面相文案",保证问诊流程绝不中断。
    """
    try:
        raw = (image_data or "").strip()
        if not raw:
            return ""
        if "," in raw[:64] and raw.lstrip().startswith("data:"):
            raw = raw.split(",", 1)[1]
        blob = base64.b64decode(raw, validate=False)
        if len(blob) < 1024:
            return ""
        from io import BytesIO

        from PIL import Image
        image = Image.open(BytesIO(blob)).convert("RGB")
        if max(image.size) > 512:                 # 降视觉 token,小模型更快更稳
            ratio = 512.0 / max(image.size)
            image = image.resize((max(1, int(image.width * ratio)),
                                  max(1, int(image.height * ratio))), Image.LANCZOS)
        vision = llm_api if hasattr(llm_api, "chat_with_image") else llm_local
        if not hasattr(vision, "chat_with_image"):
            logger.info("[望诊] 当前链路没有多模态模型,使用模板面相文案")
            return ""
        disease = str((template or {}).get("disease") or "").strip()
        direction = disease.replace("证", "").strip() or "气虚"
        t0 = time.time()
        text = vision.chat_with_image(
            FACE_SYSTEM.replace("{direction}", direction),
            "请按规则播报这张面部照片的望诊所见。", image, max_new_tokens=160)
        logger.info("[望诊] 面部照片分析完成 %.1fs: %s", time.time() - t0,
                    (text or "").replace("\n", " | ")[:160])
        text = (text or "").strip()
        for q in ('"', "'", "\u201c", "\u201d", "\u2018", "\u2019"):
            text = text.strip(q)
        text = text.strip()
        text = re.sub(r"^(面色|唇色|神态|目光|描述|提示)\s*[:\uff1a]\s*", "", text, flags=re.M)
        text = re.sub(r"^[-*\u00b7\u2022 0-9]+[.\u3001)\uff09]?\s*", "", text, flags=re.M)
        text = re.sub(r"\s*\n+\s*", "", text)
        text = text.strip()
        # 剔除打比方/夸张的句子(小模型偶尔发挥,播出去不专业)
        _BAD = ("就像", "就像一", "好比", "如同", "仿佛", "简直", "稀烂", "一锅", "差劲", "糟糕")
        _segs = [p for p in re.split(r"(?<=[。；;！!])", text) if p.strip()]
        _keep = [p for p in _segs if not any(b in p for b in _BAD)]
        if _keep and len(_keep) >= 2:
            text = "".join(_keep)
        # 截断:小模型爱在望诊里追问具体问题(会和第1轮重复);
        # 遇到第一个"下面/接下来"就截断,统一用标准过渡句收尾
        _m = re.search(r"下面|接下来", text)
        if _m:
            text = text[:_m.start()]
        text = text.rstrip("，,；;。. 、：: ") + "。下面我问您几个问题，您按实际情况回答即可。"
        if len(text) < 16:
            logger.warning("[望诊] 截断后过短(%d 字),回退模板: %s", len(text), text[:40])
            return ""
        if not (20 <= len(text) <= 200):
            logger.warning("[望诊] 生成文本长度异常(%d 字),回退模板", len(text))
            return ""
        if not any(k in text for k in ("面色", "脸色", "唇色", "嘴唇", "口唇", "气色",
                                        "面容", "目光", "眼神", "神态", "神采", "舌", "肤")):
            logger.warning("[望诊] 生成文本不含望诊要素,回退模板: %s", text[:60])
            return ""
        return text
    except Exception as ex:
        logger.warning("[望诊] 面部照片分析失败(回退模板): %s: %s", type(ex).__name__, ex)
        return ""

if __name__ == "__main__":
    import sys

    import uvicorn

    # 关键:大模型解码会长时间占用 GIL,把切换间隔调小(1ms),
    # 否则 WebSocket 的 ping/pong 得不到调度,连接会被判定超时断开。
    sys.setswitchinterval(0.001)
    try:
        import torch as _torch
        _torch.set_num_threads(4)      # 限制 CPU 线程数,减少与事件循环争抢 GIL
    except Exception:
        pass

    uvicorn.run(
        app, host=settings.HOST, port=settings.PORT,
        ws_ping_interval=20,
        ws_ping_timeout=180,      # 容忍一轮"STT+模型+TTS"的耗时
        timeout_keep_alive=120,
    )
