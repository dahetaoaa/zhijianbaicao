# -*- coding: utf-8 -*-
"""AI 中医问诊 · 引擎层(配置/数据模型/知识库/模板/提示词/大模型/语音链路)

本文件由原 ai_doctor 的多个模块合并而成,用分隔注释标出原模块名以便查找。
"""
import base64
import io
import json
import logging
import numpy as np
import os
import re
import requests
import threading
import time
import torch
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from pydantic import BaseModel, Field
from typing import Any, Dict, Iterator, List, Optional
from typing import Any, Dict, List, Literal, Optional
from typing import Dict, List, Optional
from typing import Dict, List, Optional, Tuple
from typing import Dict, List, Set, Tuple
from typing import List

# ==========================================================================
# 原 config.py
# ==========================================================================
# -*- coding: utf-8 -*-
"""AI 中医问诊后端 —— 集中配置

所有可调参数都在这里,支持环境变量覆盖,便于部署时调整。
"""


def _path(key: str, default: str) -> Path:
    return Path(os.environ.get(key, default))


class Settings:
    # ---------------- 目录 ----------------
    _PKG: Path = Path(__file__).resolve().parent
    PROJECT_ROOT: Path = Path(os.environ.get("ZJBC_ROOT") or str(_PKG.parent))
    DATA_DIR: Path = PROJECT_ROOT / "database" / "data"      # 知识库 txt
    # 大项目 SQLite(优先项目根目录,兼容 backend/ 下的旧路径)
    _DB_CANDIDATES = [PROJECT_ROOT / "zhijianbaicao.db",
                      PROJECT_ROOT / "backend" / "zhijianbaicao.db"]
    DB_PATH: Path = next((x for x in _DB_CANDIDATES if x.exists()), _DB_CANDIDATES[0])
    # 大模型目录:仅在显式选择 transformers 本地加载时使用
    _MODEL_CANDIDATES: List[Path] = [
        Path("/home/ubur/voice/models/qwen"),                  # 服务器(与语音项目共用)
        _PKG.parent / "voice" / "models" / "qwen",             # 本仓库整理后的位置
        _PKG.parent / "qwen",                                  # 早期位置
    ]
    MODEL_DIR: Path = _path(
        "LLM_DIR",
        str(next((p for p in _MODEL_CANDIDATES if p.exists()), _MODEL_CANDIDATES[0])),
    )

    # ---------------- 本地现成 LLM ----------------
    # 默认直连本机 Ollama 的 qwen20g:35b-a3b(原生 /api/chat,可用 num_ctx 控制显存);
    # 设 AI_DOCTOR_LLM_PROVIDER=openai 可切回 OpenAI 兼容接口(如 vLLM)
    LLM_PROVIDER: str = os.environ.get("AI_DOCTOR_LLM_PROVIDER", "ollama").strip().lower()
    LLM_BASE_URL: str = os.environ.get(
        "AI_DOCTOR_LLM_BASE_URL",
        os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434"),
    )
    LLM_MODEL: str = os.environ.get(
        "AI_DOCTOR_LLM_MODEL",
        os.environ.get("OLLAMA_MODEL", "qwen20g:35b-a3b"),
    )
    LLM_API_KEY: str = os.environ.get(
        "AI_DOCTOR_LLM_API_KEY",
        os.environ.get("LLM_API_KEY", ""),
    )
    # Ollama 上下文长度:必须控制在 4096 左右,否则本机显存不足会 OOM
    LLM_NUM_CTX: int = int(os.environ.get("AI_DOCTOR_NUM_CTX", "4096"))

    # ---------------- 服务 ----------------
    HOST: str = os.environ.get("AI_DOCTOR_HOST", "0.0.0.0")
    PORT: int = int(os.environ.get("AI_DOCTOR_PORT", "5003"))
    TITLE: str = "AI 中医智能助手 · 问诊后端"
    VERSION: str = "1.0.0"

    # ---------------- 生成参数 ----------------
    MAX_NEW_TOKENS: int = int(os.environ.get("AI_DOCTOR_MAX_TOKENS", "700"))
    TEMPERATURE: float = float(os.environ.get("AI_DOCTOR_TEMPERATURE", "0.6"))
    TOP_P: float = float(os.environ.get("AI_DOCTOR_TOP_P", "0.9"))
    TOP_K: int = int(os.environ.get("AI_DOCTOR_TOP_K", "20"))

    # ---------------- 问诊规则 ----------------
    # 至少问够几轮才允许给出诊断(需求:对话 5 轮后开诊断与用药参考)
    MIN_QUESTIONS: int = int(os.environ.get("AI_DOCTOR_MIN_Q", "5"))
    # 最多问几轮(超过则强制进入辨证)
    MAX_QUESTIONS: int = int(os.environ.get("AI_DOCTOR_MAX_Q", "12"))
    # 送给模型的最大历史消息条数
    MAX_HISTORY: int = 24
    # 一次问诊最多保留的症状要点
    MAX_FINDINGS: int = 40

    # ---------------- 开发者模式 ----------------
    # 用户只要说出这些词,AI 就从"中医师"切换成"普通 AI 助手"
    DEVELOPER_TRIGGERS: List[str] = [
        "我们是开发者", "我是开发者", "开发者模式", "开发者权限",
        "developer mode", "i am a developer",
    ]
    # 退出开发者模式
    DEVELOPER_EXIT: List[str] = ["退出开发者模式", "关闭开发者模式", "exit developer mode"]

    # ---------------- 知识库检索 ----------------
    KB_TOP_K: int = 6          # 候选方剂数量
    KB_MIN_SCORE: float = 1.0  # 最低匹配分

    # ---------------- 语音问诊的"说话长度"控制 ----------------
    # 语音轮次里 AI 一次最多说多少字(0=不限制)。太长会导致用户长时间无法插话。
    VOICE_MAX_CHARS: int = int(os.environ.get("AI_DOCTOR_MAX_CHARS", "100"))
    # 问诊阶段单轮最多生成多少 token(越小说得越短)
    ASK_MAX_TOKENS: int = int(os.environ.get("AI_DOCTOR_ASK_TOKENS", "80"))

    # ---------------- 语音链路(默认直连本机现有服务) ----------------
    # STT: 本机 Qwen3-ASR vLLM(支持 stream=true 流式转写) http://127.0.0.1:8013/v1
    STT_URL: str = os.environ.get("AI_DOCTOR_STT", "http://127.0.0.1:8013/v1")
    STT_MODEL: str = os.environ.get("AI_DOCTOR_STT_MODEL", "Qwen3-ASR-1.7B")
    # TTS: 本机 Kokoro TTS http://127.0.0.1:18004 (也兼容旧 Audio8 的 /tts 接口)
    TTS_URLS: List[str] = [
        u.strip() for u in os.environ.get(
            "AI_DOCTOR_TTS", "http://127.0.0.1:18004"
        ).split(",") if u.strip()
    ]
    TTS_SPEED: float = float(os.environ.get("AI_DOCTOR_TTS_SPEED", "1.0"))

    # ---- 云端 API 链路(字节火山 STT/TTS + DeepSeek-Flash) ----
    VOLC_API_KEY: str = os.environ.get("VOLC_API_KEY", "")
    DEEPSEEK_API_KEY: str = os.environ.get("DEEPSEEK_API_KEY", "")
    VOLC_TTS_SPEAKER: str = os.environ.get(
        "VOLC_TTS_SPEAKER", "zh_female_gaolengyujie_uranus_bigtts")
    ENGINE: str = os.environ.get("AI_DOCTOR_ENGINE", "local")   # local / api
    # 静音判定:连续多少毫秒没声音就认为这句话说完了(需求:2000ms)
    SILENCE_MS: int = int(os.environ.get("AI_DOCTOR_SILENCE_MS", "2000"))
    # 判定静音的能量阈值(前端环境嘈杂时可调大)
    VAD_THRESHOLD: float = float(os.environ.get("AI_DOCTOR_VAD_THRESHOLD", "0.012"))
    # 一问一答的总轮数,达到后给出诊断与用药参考(需求:5 轮)
    VOICE_ROUNDS: int = int(os.environ.get("AI_DOCTOR_ROUNDS", "5"))


settings = Settings()

# 问诊阶段(状态机)
PHASES = ["主诉采集", "现病史", "既往与体质", "辨证分析", "处方建议", "结束"]

# ==========================================================================
# 原 schemas.py
# ==========================================================================
# -*- coding: utf-8 -*-
"""AI 中医问诊后端 —— 数据模型(Pydantic)

约定:
- 所有对外接口的请求/响应都由这里的模型定义
- DoctorReply 是"一轮问诊"的统一输出结构,前端据此渲染
"""


# ----------------------------- 基础 -----------------------------
class PatientInfo(BaseModel):
    """患者基本信息"""
    name: str = Field("", description="姓名或称呼")
    gender: str = Field("", description="性别")
    age: str = Field("", description="年龄")
    occupation: str = Field("", description="职业")
    main_complaint: str = Field("", description="主诉(患者自述最主要的不适)")


class ChatMessage(BaseModel):
    """一条对话消息"""
    role: Literal["patient", "doctor"]
    content: str
    at: str = Field(default_factory=lambda: datetime.now().isoformat(timespec="seconds"))


# ----------------------------- 诊断与处方 -----------------------------
class Diagnosis(BaseModel):
    """辨证结论"""
    disease: str = Field("", description="中医病名,如'咳嗽'")
    syndrome: str = Field("", description="证型,如'风寒袭肺证'")
    analysis: str = Field("", description="辨证分析(为什么这么判断)")
    confidence: float = Field(0.0, ge=0.0, le=1.0, description="把握度")


class PrescriptionItem(BaseModel):
    """一味药"""
    herb: str = Field(..., description="药材名")
    dose: str = Field("", description="用量,如'10g'")
    role: str = Field("", description="君臣佐使")
    note: str = Field("", description="炮制/用法备注")
    function: str = Field("", description="功效(来自知识库)")


class Prescription(BaseModel):
    """处方"""
    formula_name: str = Field("", description="方剂名,如'止嗽散'")
    kind: str = Field("", description="经典方 / 加减方 / 自拟方")
    principle: str = Field("", description="治法,如'疏风宣肺,化痰止咳'")
    items: List[PrescriptionItem] = Field(default_factory=list)
    usage: str = Field("", description="煎服法")
    course: str = Field("", description="疗程")
    cautions: List[str] = Field(default_factory=list, description="禁忌与注意事项")
    evidence: List[str] = Field(default_factory=list, description="选方依据(知识库来源)")


class HealthReport(BaseModel):
    """问诊报告"""
    title: str = "中医健康评估报告"
    patient: PatientInfo
    diagnosis: Optional[Diagnosis] = None
    prescription: Optional[Prescription] = None
    findings: List[str] = Field(default_factory=list, description="症状要点")
    conversation: List[ChatMessage] = Field(default_factory=list)
    doctor_advice: List[str] = Field(default_factory=list, description="生活/饮食/复诊建议")
    disclaimer: str = (
        "本报告由 AI 中医助手生成,仅作健康参考,不能替代执业医师的面诊与处方。"
        "如症状加重或出现新的不适,请及时就医。"
    )
    created_at: str = Field(default_factory=lambda: datetime.now().isoformat(timespec="seconds"))


# ----------------------------- 一轮问诊的输出 -----------------------------
class DoctorReply(BaseModel):
    """AI 中医师一轮问诊的结构化输出"""
    session_id: str
    phase: str = Field(description="当前阶段:主诉采集/现病史/既往与体质/辨证分析/处方建议/结束")
    reply: str = Field(description="给患者看的话(AI 说的内容)")
    question: str = Field("", description="本轮追问的问题(为空表示不再追问)")
    collected: Dict[str, str] = Field(default_factory=dict, description="本轮从患者回答中提取到的信息")
    findings: List[str] = Field(default_factory=list, description="累计的症状要点")
    diagnosis: Optional[Diagnosis] = None
    prescription: Optional[Prescription] = None
    finished: bool = False
    question_count: int = 0
    candidates: List[str] = Field(default_factory=list, description="知识库给出的候选方剂(调试/展示用)")
    need_tongue: bool = Field(False, description="是否请前端拍一张舌象照片(首轮问诊后)")
    tongue: Dict[str, str] = Field(default_factory=dict,
                                   description="已获取的舌象:舌质/舌体/舌苔/提示")


# ----------------------------- 接口请求体 -----------------------------
class StartRequest(BaseModel):
    patient: PatientInfo


class ChatRequest(BaseModel):
    session_id: str
    message: str = Field(..., min_length=1, description="患者的回答")


class PrescribeRequest(BaseModel):
    session_id: str


class SessionState(BaseModel):
    """会话状态(用于查询/恢复)"""
    session_id: str
    patient: PatientInfo
    phase: str
    question_count: int
    findings: List[str]
    conversation: List[ChatMessage]
    diagnosis: Optional[Diagnosis] = None
    prescription: Optional[Prescription] = None
    finished: bool
    created_at: str
    extra: Dict[str, Any] = Field(default_factory=dict)

# ==========================================================================
# 原 knowledge.py
# ==========================================================================
# -*- coding: utf-8 -*-
"""AI 中医问诊后端 —— 知识库与检索

数据来源(项目自带,共 7280 方剂 / 2034 味药 / 146 个疾病):
    disease_formulas.txt    疾病 -> 常用方剂
    yaoAna_new_names.txt    方剂 -> 组成药材
    yaoD.txt                方剂 -> 功能主治(含证型关键词,如"风寒袭肺证")
    yaocmpd.txt             药材 -> 功效
    yao2yf.txt              药材 -> 所属方剂

检索思路(轻量 RAG,无需向量库):
    把"证型/症状描述"和"方剂功能"都切成 2-gram 集合,用集合交集打分,
    再叠加"疾病->方剂"的强匹配加成,取 top-K 作为候选喂给大模型。
"""


def _read_tsv_dict(path: Path) -> Dict[str, str]:
    """读取 "键<TAB>值" 格式文件"""
    out: Dict[str, str] = {}
    if not path.exists():
        return out
    with open(path, encoding="utf-8", errors="ignore") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line.strip():
                continue
            parts = line.split("\t", 1)
            if len(parts) == 2:
                out[parts[0].strip()] = parts[1].strip()
    return out


def _split_list(text: str) -> List[str]:
    """把 "桂枝汤,银翘散" 或 "麻黄,苦杏仁" 拆成列表"""
    return [x.strip() for x in re.split(r"[,，、;；|]", text) if x.strip()]


def _norm(text: str) -> str:
    """归一化:去掉空白与常见标点,便于关键词匹配"""
    return re.sub(r"[\s,，。.;；:：、()（）\[\]【】\-—_/]", "", text or "")


def _grams(text: str, n: int = 2) -> Set[str]:
    """取 n-gram 集合"""
    t = _norm(text)
    return {t[i:i + n] for i in range(len(t) - n + 1)} if len(t) >= n else set()


class TCMKnowledge:
    """中医知识库(进程内单例,启动时加载一次)"""

    def __init__(self, data_dir: Path):
        self.data_dir = Path(data_dir)
        self.disease_to_formulas: Dict[str, List[str]] = {}
        self.formula_to_herbs: Dict[str, List[str]] = {}
        self.formula_to_function: Dict[str, str] = {}
        self.herb_to_function: Dict[str, str] = {}
        self.herb_to_formulas: Dict[str, List[str]] = defaultdict(list)

        self._load()
        self._build_index()

    # ------------------------------------------------------------------
    # 加载
    # ------------------------------------------------------------------
    def _load(self) -> None:
        d = self.data_dir

        for disease, formulas in _read_tsv_dict(d / "disease_formulas.txt").items():
            self.disease_to_formulas[disease] = _split_list(formulas)

        for formula, herbs in _read_tsv_dict(d / "yaoAna_new_names.txt").items():
            self.formula_to_herbs[formula] = _split_list(herbs)

        self.formula_to_function = _read_tsv_dict(d / "yaoD.txt")
        self.herb_to_function = _read_tsv_dict(d / "yaocmpd.txt")

        for herb, formula in _read_tsv_dict(d / "yao2yf.txt").items():
            self.herb_to_formulas[herb].append(formula)

        # 药材名集合(含方剂组成里出现过的,用于处方校验)
        self.herb_names: Set[str] = set(self.herb_to_function) | set(self.herb_to_formulas)
        for herbs in self.formula_to_herbs.values():
            self.herb_names.update(herbs)

    def _build_index(self) -> None:
        """预建 2-gram 倒排索引,把检索从秒级降到毫秒级"""
        self._formula_grams: Dict[str, Set[str]] = {
            f: _grams(func) for f, func in self.formula_to_function.items()
        }
        self._gram_to_formulas: Dict[str, Set[str]] = defaultdict(set)
        for formula, grams in self._formula_grams.items():
            for g in grams:
                self._gram_to_formulas[g].add(formula)

    # ------------------------------------------------------------------
    # 检索
    # ------------------------------------------------------------------
    @lru_cache(maxsize=256)
    def _cached_search(self, query: str, topk: int) -> Tuple[Tuple[str, float], ...]:
        qgrams = _grams(query)
        if not qgrams:
            return tuple()
        hit: Dict[str, float] = defaultdict(float)
        for g in qgrams:
            for formula in self._gram_to_formulas.get(g, ()):  # 倒排索引
                hit[formula] += 1.0
        ranked = sorted(hit.items(), key=lambda kv: -kv[1])[:topk]
        return tuple(ranked)

    def search_formulas(self, query: str, topk: int = 6,
                        disease_hint: str = "") -> List[Dict[str, object]]:
        """按 证型/症状 描述检索候选方剂

        返回: [{name, score, function, herbs, from_disease}]
        """
        scores: Dict[str, float] = dict(self._cached_search(query, topk * 3))

        # 疾病强匹配加成
        if disease_hint:
            for name, formulas in self.disease_to_formulas.items():
                if _norm(disease_hint) and (_norm(disease_hint) in _norm(name)
                                            or _norm(name) in _norm(disease_hint)):
                    for f in formulas:
                        scores[f] = scores.get(f, 0.0) + 20.0

        ranked = sorted(scores.items(), key=lambda kv: -kv[1])[:topk]
        result: List[Dict[str, object]] = []
        for name, score in ranked:
            result.append({
                "name": name,
                "score": round(score, 1),
                "function": self.formula_to_function.get(name, ""),
                "herbs": self.formula_to_herbs.get(name, [])[:20],
                "from_disease": any(name in v for v in self.disease_to_formulas.values()),
            })
        return result

    def formula_detail(self, name: str) -> Dict[str, object]:
        """方剂详情"""
        return {
            "name": name,
            "function": self.formula_to_function.get(name, ""),
            "herbs": self.formula_to_herbs.get(name, []),
            "known": name in self.formula_to_function or name in self.formula_to_herbs,
        }

    def herb_detail(self, herb: str) -> Dict[str, str]:
        """药材详情"""
        return {
            "herb": herb,
            "function": self.herb_to_function.get(herb, ""),
            "formulas": self.herb_to_formulas.get(herb, [])[:10],
            "known": herb in self.herb_names,
        }

    # ------------------------------------------------------------------
    # 处方校验
    # ------------------------------------------------------------------
    # 炮制前缀/后缀:知识库里多为"甘草""黄芪"这类基名
    _PREP_PREFIX = ("炙", "炒", "生", "制", "焦", "煅", "蜜", "酒", "醋", "盐", "姜", "土", "麸")
    _PREP_SUFFIX = ("片", "子", "炭", "粉")
    # 常见别名/简称 -> 知识库基名(否则报告里会出现"未收录:生地"这种吓人提示)
    _ALIASES = {
        "生地": "生地黄", "熟地": "熟地黄", "甘草炙": "甘草", "炙甘草": "甘草",
        "元参": "玄参", "玄参": "玄参", "山萸肉": "山茱萸", "萸肉": "山茱萸",
        "云苓": "茯苓", "苡仁": "薏苡仁", "薏米": "薏苡仁", "杞子": "枸杞子",
        "二花": "金银花", "双花": "金银花", "杭芍": "白芍", "川军": "大黄",
        "麦门冬": "麦冬", "天门冬": "天冬", "白茯苓": "茯苓", "广陈皮": "陈皮",
        "怀山药": "山药", "淮山": "山药", "川牛膝": "牛膝", "怀牛膝": "牛膝",
    }

    def _lookup_name(self, herb: str) -> str:
        """把"炙甘草""生地"这类别名归一成知识库里的基名,找不到就返回原名"""
        if herb in self.herb_names or herb in self.herb_to_function:
            return herb
        alias = self._ALIASES.get(herb)
        if alias and (alias in self.herb_names or alias in self.herb_to_function):
            return alias
        for pre in self._PREP_PREFIX:
            if herb.startswith(pre) and len(herb) > len(pre):
                base = herb[len(pre):]
                if base in self.herb_names or base in self.herb_to_function:
                    return base
                alias = self._ALIASES.get(base)
                if alias and (alias in self.herb_names or alias in self.herb_to_function):
                    return alias
        for suf in self._PREP_SUFFIX:
            if herb.endswith(suf) and len(herb) > len(suf):
                base = herb[: -len(suf)]
                if base in self.herb_names or base in self.herb_to_function:
                    return base
        return herb

    def validate_herbs(self, herbs: List[str]) -> Tuple[List[str], List[str]]:
        """校验药材是否在库中,返回 (有效, 未知)

        支持炮制名归一:炙甘草/炒白术 -> 甘草/白术(避免误报"未收录")
        """
        known, unknown = [], []
        for h in herbs:
            h = (h or "").strip()
            if not h:
                continue
            if self._lookup_name(h) != h or h in self.herb_names or h in self.herb_to_function:
                known.append(h)
            else:
                unknown.append(h)
        return known, unknown

    def enrich_items(self, items: List[Dict[str, str]]) -> List[Dict[str, str]]:
        """给药味补上知识库里的功效说明"""
        out = []
        for it in items:
            herb = (it.get("herb") or "").strip()
            if not herb:
                continue
            it = dict(it)
            it.setdefault("function", "")
            if not it["function"]:
                it["function"] = self.herb_to_function.get(
                    self._lookup_name(herb), "")
            out.append(it)
        return out

    # ------------------------------------------------------------------
    def stats(self) -> Dict[str, int]:
        return {
            "diseases": len(self.disease_to_formulas),
            "formulas": len(self.formula_to_function),
            "formula_compositions": len(self.formula_to_herbs),
            "herbs": len(self.herb_to_function),
            "herb_formula_links": sum(len(v) for v in self.herb_to_formulas.values()),
        }

# ==========================================================================
# 原 templates.py
# ==========================================================================
# -*- coding: utf-8 -*-
"""AI 中医问诊后端 —— 问诊模板(可留空)

用途:
    用户可以把自己收集的"问诊模板数据集"填进 templates/consultation_template.json,
    后端在问诊时按患者主诉匹配最合适的模板,把其中的
      - 该问的问题(questions)
      - 证型与辨证要点(syndromes)
      - 推荐方剂与加减(formulas)
    注入到提示词里,让小模型问得更规范、开方更准确。

设计:
    文件为空 / 不存在 / 格式不对 都要能正常工作(退化为不使用模板)。
"""


logger = logging.getLogger("ai_doctor.templates")

DEFAULT_DIR = Path(__file__).parent / "templates"
DEFAULT_PATH = DEFAULT_DIR / "consultation_template.json"

# 首句匹配阈值:低于它就不启用模板(宁可不用模板,也不要套错模板)
TEMPLATE_SIM_THRESHOLD = float(os.environ.get("AI_DOCTOR_TEMPLATE_SIM", "0.55"))
# 与"别的病"的最小领先幅度(避免"乏力/头晕"这类通用词把模板带偏)
TEMPLATE_SIM_MARGIN = float(os.environ.get("AI_DOCTOR_TEMPLATE_MARGIN", "0.08"))


def _tpl_norm(text: str) -> str:
    return re.sub(r"[\s,，。.;；:：、()（）\[\]【】\-—_/]", "", text or "")


def _tpl_grams(text: str, n: int = 2) -> set:
    t = _tpl_norm(text)
    return {t[i:i + n] for i in range(len(t) - n + 1)} if len(t) >= n else set()


def _tpl_sim(a: str, b: str) -> float:
    """字符 2-gram Dice 相似度

    比编辑距离更适合"口语改写"(例:"我最近老是睡不着,半夜总醒" vs "入睡困难、半夜醒")。
    """
    ga, gb = _tpl_grams(a), _tpl_grams(b)
    if not ga or not gb:
        return 0.0
    inter = len(ga & gb)
    return 2.0 * inter / (len(ga) + len(gb))


# 病名 -> 患者口语说法(模板关键词多是书面语,患者说的是大白话)
DISEASE_ALIASES: Dict[str, List[str]] = {
    "失眠": ["失眠", "睡不着", "睡不好", "入睡难", "入睡困难", "难以入睡",
             "半夜醒", "老醒", "易醒", "睡眠差", "不寐", "多梦"],
    "上火": ["上火", "溃疡", "口腔溃疡", "口疮", "长痘", "冒痘", "口臭",
             "牙龈肿痛", "咽痛", "嗓子疼", "火气大"],
    "口渴": ["口渴", "口干", "口干舌燥", "不解渴", "喝水多", "渴",
             "嘴巴干", "嗓子干"],
    "低血糖": ["低血糖", "手抖", "出冷汗", "冒冷汗", "心慌手抖", "饿",
               "饿得慌", "发虚", "吃点东西就好"],
    "头晕": ["头晕", "眩晕", "头昏", "晕", "晕得厉害", "眼前发黑"],
    "心悸": ["心悸", "心慌", "慌", "慌慌", "心跳", "心跳快", "跳得厉害",
             "心脏跳", "心里发慌"],
    "乏力": ["乏力", "没力气", "没劲", "疲乏", "疲惫", "容易累",
             "浑身无力", "累得慌"],
    "胃胀": ["胃胀", "肚子胀", "腹胀", "胀", "胀气", "胃里胀",
             "吃过就胀", "不消化"],
}


def _kw_weight(n: int) -> float:
    """命中词越长越具体,权重越高(1 个字单独命中不够阈值,只能起辅助作用)"""
    if n <= 1:
        return 0.5
    if n == 2:
        return 0.6
    if n == 3:
        return 0.7
    return 0.8


class TemplateLibrary:
    """问诊模板库

    匹配方式(2026-10-11 起):按**相似度**匹配用户说的第一句话,
    命中后整场问诊沿着这个模板的要点逐轮提问(见 AIDoctor._match_template)。

    数据来源:
        templates/consultation_template.json         主文件
        templates/*.json                             同目录其它 json 自动合并(便于以后加模板)
    """

    def __init__(self, path: Path = DEFAULT_PATH):
        self.path = Path(path)
        self.dir = self.path.parent
        self.templates: List[Dict] = []
        self.meta: Dict[str, Any] = {}
        self.loaded = False
        self.threshold = TEMPLATE_SIM_THRESHOLD
        self.margin = TEMPLATE_SIM_MARGIN
        self.load()

    # ------------------------------------------------------------------
    def load(self) -> None:
        """读取模板文件;任何异常都只记日志,不影响服务"""
        self.templates = []
        self.meta = {}
        self.loaded = False
        files: List[Path] = []
        if self.path.exists():
            files.append(self.path)
        if self.dir.is_dir():
            for p in sorted(self.dir.glob("*.json")):
                if p == self.path or p.name.startswith(("_", ".")):
                    continue          # 备份/临时文件不加载
                files.append(p)
        seen: Dict[str, int] = {}
        for f in files:
            self._load_file(f, seen)
        # 顶层公用字段(药材白名单、硬约束)下发给每个模板
        gwl = self.meta.get("herb_whitelist") or []
        gc = self.meta.get("hard_constraints") or {}
        for t in self.templates:
            if gwl and not t.get("herb_whitelist"):
                t["herb_whitelist"] = gwl
            if gc and not t.get("hard_constraints"):
                t["hard_constraints"] = gc
        self.loaded = bool(self.templates)
        if self.loaded:
            logger.info("已加载 %s 个问诊模板(来自 %s 个文件),阈值 %.2f",
                        len(self.templates), len(files), self.threshold)

    # 用户自己整理的模板常写成中文键(病名/五轮问诊/药方…),这里统一转成内部结构
    _CN_MARKS = ("五轮问诊", "病名", "最终诊断", "模板ID", "药方")

    @classmethod
    def _convert_cn(cls, key: str, body: Dict) -> Optional[Dict]:
        """{"低血糖问诊单模板": {病名/最终诊断/五轮问诊/药方/医嘱…}} -> 内部模板结构"""
        if not isinstance(body, dict):
            return None
        name = str(body.get("模板ID") or key or "").strip()
        if not name:
            return None
        disease = str(body.get("病名") or "").strip()
        final = str(body.get("最终诊断") or "").strip()
        points, questions = [], []
        for r in (body.get("五轮问诊") or []):
            if isinstance(r, dict):
                doc = str(r.get("医生") or "").strip()
                pat = str(r.get("患者") or "").strip()
                if doc:
                    questions.append(doc)
                    # 要点优先用"患者回答"(本身就是症状清单),医生整句太长小模型抓不住
                    points.append((pat or doc)[:36])
        herbs, whitelist = [], []
        for it in (body.get("药方") or []):
            if isinstance(it, dict):
                h = str(it.get("药材") or "").strip()
                d = str(it.get("剂量") or "").strip()
                if h:
                    herbs.append(f"{h} {d}".strip())
                    whitelist.append(h)
        kw = [str(x).strip() for x in (body.get("触发词") or body.get("keywords") or [])
              if str(x).strip()]
        cc = [str(x).strip() for x in (body.get("主诉") or body.get("chief_complaints") or [])
              if str(x).strip()]
        if not kw:      # 没写触发词就退回"病名 + 最终诊断"
            kw = [x for x in (disease, final) if x]
        tpl: Dict[str, Any] = {
            "name": name, "disease": disease, "keywords": kw, "chief_complaints": cc,
            "points": points, "questions": questions,
            "syndromes": ([{"name": final}] if final else []),
            "formulas": ([{"name": f"{disease or name}参考方", "herbs": herbs,
                           "indication": final or disease}] if herbs else []),
            "herb_whitelist": whitelist,
            "notes": str(body.get("医嘱") or "").strip(),
        }
        # 固定模板专用字段:先看面相 / 面相文案 / 开场白
        if body.get("先看面相") or (isinstance(body.get("问诊规则"), dict)
                                   and body["问诊规则"].get("看面相")):
            tpl["face_first"] = True
        if str(body.get("面相文案") or "").strip():
            tpl["face_text"] = str(body["面相文案"]).strip()
        if str(body.get("开场白") or "").strip():
            tpl["greeting"] = str(body["开场白"]).strip()
        if body.get("严格问法") or (isinstance(body.get("问诊规则"), dict)
                                  and body["问诊规则"].get("严格问法")):
            tpl["strict_ask"] = True
        rules = body.get("问诊规则") or {}
        if isinstance(rules, dict):
            if rules.get("总轮次"):
                tpl["hard_constraints"] = {"总轮次": int(rules["总轮次"])}
            if rules.get("药方味数"):
                tpl["max_herbs"] = int(rules["药方味数"])
        return {k: v for k, v in tpl.items() if v not in ("", [], {})} | {"name": name}

    def _load_file(self, path: Path, seen: Dict[str, int]) -> None:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception as e:
            logger.warning("模板文件解析失败,忽略(%s): %s: %s", path.name, type(e).__name__, e)
            return
        if isinstance(data, dict):
            for k in ("hard_constraints", "herb_whitelist", "herb_whitelist_mode"):
                if k in data and k not in self.meta:
                    self.meta[k] = data[k]
            items = data.get("templates")
        else:
            items = data
        if not isinstance(items, list) or not items:
            # 支持"中文键 + 模板名做键"的写法(用户直接粘贴自己整理的模板)
            if isinstance(data, dict):
                conv = []
                for k, v in data.items():
                    if isinstance(v, dict) and any(m in v for m in self._CN_MARKS):
                        t = self._convert_cn(k, v)
                        if t:
                            conv.append(t)
                items = conv
            if not items:
                logger.info("模板文件 %s 没有模板内容", path.name)
                return
        for it in items:
            if not (isinstance(it, dict) and it.get("name")):
                continue
            name = str(it["name"])
            if name in seen:
                logger.warning("模板重名,已忽略后一个:%s(%s)", name, path.name)
                continue
            it = dict(it)
            it["_file"] = path.name
            seen[name] = len(self.templates)
            self.templates.append(it)

    @property
    def enabled(self) -> bool:
        return self.loaded

    # ------------------------------------------------------------------
    @staticmethod
    def _candidates(t: Dict) -> List[Tuple[str, float]]:
        """模板 -> [(候选词, 权重)]

        权重:病名 0.95 > 模板名 0.9 > 长关键词 0.8 > 3 字 0.7 > 2 字 0.6 > 1 字 0.5;
        病名还会带上"患者口语说法"的同义词(睡不着/心慌/口干…),否则患者说
        "睡不着"永远匹配不到关键词写着"失眠"的模板。
        """
        out: List[Tuple[str, float]] = []
        for key in ("keywords", "chief_complaints"):
            for x in (t.get(key) or []):
                s = _tpl_norm(str(x))
                if s:
                    out.append((s, _kw_weight(len(s))))
        keys = [str(t.get("disease") or "").strip(), str(t.get("name") or "").strip()]
        if _tpl_norm(keys[0]):
            out.append((_tpl_norm(keys[0]), 0.95))     # 病名:最可信
        if _tpl_norm(keys[1]):
            out.append((_tpl_norm(keys[1]), 0.9))      # 模板名
        seen_alias: set = set()
        for k in keys:
            for canon, aliases in DISEASE_ALIASES.items():
                if k.startswith(canon):
                    for a in aliases:
                        aa = _tpl_norm(a)
                        if aa and aa not in seen_alias:
                            seen_alias.add(aa)
                            # 病名级同义词(睡不着/心慌/口干…)与病名同等可信
                            out.append((aa, 0.85))
        return out

    @staticmethod
    def _score(t: Dict, q: str) -> Tuple[float, str]:
        """一个模板与用户首句的匹配分(0~1)与说明

        取"命中的最强证据"作为基础分,每多命中一个词再加一点:
        病名/病名同义词 0.85~0.95 > 长关键词 0.8 > 3 字 0.7 > 2 字 0.6 > 1 字 0.5。
        单个 1~2 字的通用词(乏力/头晕/胃口)因此单独不足以启用模板。
        """
        cands = TemplateLibrary._candidates(t)
        if not cands:
            return 0.0, "无关键词"
        matched = sorted({c for c, _w in cands if c and c in q},
                         key=len, reverse=True)
        ngram = max((_tpl_sim(q, c) for c, _ in cands), default=0.0)
        if not matched:
            return round(ngram * 0.9, 3), f"无命中 2gram{ngram:.2f}"
        best = max(w for c, w in cands if c in q)
        score = min(1.0, best + 0.05 * (len(matched) - 1))
        return (round(score, 3),
                f"命中{len(matched)}词({'/'.join(matched[:3])}) 最长{len(matched[0])}")

    def match_scored(self, text: str) -> Tuple[Optional[Dict], float, str]:
        """按相似度匹配模板 -> (模板|None, 分数, 说明)

        规则:
          · 最高分 >= 阈值
          · 且与"**别的病**"的最高分拉开 margin(同一病的两个变体分接近没关系)
          · 或者分数 >= 0.85 本身就很确定
        都不满足就返回 None -> 退回"大模型自由问诊",不会硬套模板。
        """
        if not self.enabled:
            return None, 0.0, "模板库为空"
        q = _tpl_norm(text)
        if not q:
            return None, 0.0, "首句为空"
        scored = []
        for t in self.templates:
            s, detail = self._score(t, q)
            scored.append((s, detail, t))
        scored.sort(key=lambda x: -x[0])
        top = scored[0]
        top_dis = str(top[2].get("disease") or top[2].get("name") or "")
        others = [s for s, _d, t in scored[1:]
                  if str(t.get("disease") or t.get("name") or "") != top_dis]
        runner = max(others) if others else 0.0
        detail = f"最高={top[2].get('name')}:{top[0]}({top[1]}) 其它病最高={runner:.2f}"
        if top[0] < self.threshold:
            logger.info("[模板] 相似度不足,不用模板(%s) | %s", detail, q[:40])
            return None, top[0], detail
        if top[0] < 0.85 and (top[0] - runner) < self.margin:
            logger.info("[模板] 与其它病分太近,不用模板(%s) | %s", detail, q[:40])
            return None, top[0], detail
        logger.info("[模板] 首句命中模板 %s(%.2f, %s) | %s",
                    top[2].get("name"), top[0], top[1], q[:40])
        return top[2], top[0], detail

    def match(self, text: str) -> Optional[Dict]:
        """兼容旧调用:只取匹配到的模板"""
        return self.match_scored(text)[0]

    # ------------------------------------------------------------------
    @staticmethod
    def as_ask_block(t: Dict, rnd: int = 0) -> str:
        """模板 -> 问诊阶段的提示片段

        只给【当轮要点 + 下一轮要点 + 常见证型】:整句参考会让 0.8B 小模型照抄/复述。
        """
        if not t:
            return ""
        pts = [str(x) for x in (t.get("points") or []) if str(x).strip()]
        qs = [str(x) for x in (t.get("questions") or []) if str(x).strip()]
        lines = []
        if pts or qs:
            idx = max(1, min(rnd or 1, len(pts) or len(qs) or 1, max(len(pts), len(qs), 1)))
            _pt = pts[idx - 1] if (pts and idx <= len(pts)) else ""
            _qs = qs[idx - 1] if (qs and idx <= len(qs)) else ""
            # 模板里"要点"和"参考问法"常常是同一句话(用户自己整理的模板就是这样),
            # 那就只打一遍,免得提示词里重复显得啰嗦
            _dup = bool(_pt and _qs and (_pt[:20] in _qs or _qs[:20] in _pt))
            if _pt and not _dup:
                lines.append(f"本轮要问清:{_pt}")
            if _qs:
                # 给同轮的原话样例作风格参照:小模型自由发挥容易跑题
                lines.append(f'参考问法(必须用你自己的话改写,不要一字不差照抄):"{_qs[:70]}"')
            if pts and idx < len(pts):
                lines.append(f"(下一轮再问:{pts[idx]})")
        syn = t.get("syndromes") or []
        if syn:
            names = [s.get("name", "") for s in syn if isinstance(s, dict)]
            lines.append("这类情况常见证型:" + "、".join(n for n in names if n))
        if not lines:
            return ""
        lines.append("本轮只问上面这个方向,不要问喝茶、牙齿、工作之类无关的事;"
                     "用你自己的口语改写,不要复述患者的话,也不要重复上一句")
        return "\n".join(lines)

    @staticmethod
    def as_diagnose_block(t: Dict) -> str:
        """模板 -> 辨证阶段的提示片段"""
        if not t:
            return ""
        lines = [f"【参考模板:{t.get('name', '')}】"]
        for s in (t.get("syndromes") or [])[:6]:
            if isinstance(s, dict):
                signs = "；".join(str(x) for x in (s.get("signs") or [])[:8])
                lines.append(f"- {s.get('name', '')}:{signs}")
        return "\n".join(lines) if len(lines) > 1 else ""

    @staticmethod
    def as_prescribe_block(t: Dict) -> str:
        """模板 -> 处方阶段的提示片段"""
        if not t:
            return ""
        lines = [f"【同类病例参考方(可加减,不要照抄)】"]
        for f in (t.get("formulas") or [])[:6]:
            if isinstance(f, dict):
                herbs = "、".join(str(x) for x in (f.get("herbs") or [])[:12])
                lines.append(f"- {f.get('name', '')}{'(' + herbs + ')' if herbs else ''}"
                             f"{' 适应症:' + str(f.get('indication')) if f.get('indication') else ''}")
        wl = t.get("herb_whitelist") or []
        if wl:
            lines.append("【药材范围】优先使用这些药材:" + "、".join(str(x) for x in wl)
                         + "。如确需其他药材,必须是真实中药名。")
        notes = str(t.get("notes") or "").strip()
        if notes:
            lines.append(f"【医嘱(必须写进注意事项/医嘱里)】{notes}")
        return "\n".join(lines) if len(lines) > 1 else ""

    def stats(self) -> Dict[str, object]:
        return {"enabled": self.enabled, "count": len(self.templates),
                "path": str(self.path), "threshold": self.threshold,
                "margin": self.margin,
                "names": [t.get("name") for t in self.templates]}

# ==========================================================================
# 原 prompts.py
# ==========================================================================
# -*- coding: utf-8 -*-
"""AI 中医问诊后端 —— 提示词

设计原则(针对 0.8B 小模型):
1. 指令极短、直白 —— 长提示词会让小模型跑偏、退化重复
2. 问诊阶段: 只要"说人话",不用任何结构化格式(后端自己整理)
3. 辨证/处方阶段: 用"逐行协议"(病名:xxx / 药物:...),比嵌套 JSON 稳得多
4. 后端负责把逐行结果解析成规范 JSON 对外输出
"""

# ----------------------------------------------------------------------
# 通用角色设定(短)
# ----------------------------------------------------------------------
ROLE = "你是一位经验丰富的中医师,正在给患者问诊。"

# ---- 处方药材白名单(用户指定:只能在这几味里开) ----
# 可用环境变量覆盖,例如 AI_DOCTOR_HERBS="川芎,当归,黄芪"
HERB_WHITELIST: List[str] = [x.strip() for x in os.environ.get(
    "AI_DOCTOR_HERBS",
    "川芎,当归,当归头,枸杞,桂皮,黄芪,熟地黄,甘草,白术,白芍,红枣,肉桂,茯苓,菊花,陈皮"
).split(",") if x.strip()]

# 同一味药的不同写法归一(当归头 -> 当归);桂皮/肉桂用户都写了,统一按肉桂
HERB_ALIAS: Dict[str, str] = {
    "当归头": "当归", "当归尾": "当归", "当归身": "当归", "全当归": "当归",
    "枸杞子": "枸杞", "甘杞子": "枸杞",
    "熟地": "熟地黄", "大熟地": "熟地黄",
    "炙甘草": "甘草", "甘草炙": "甘草", "生甘草": "甘草", "粉甘草": "甘草",
    "炒白术": "白术", "麸炒白术": "白术", "土白术": "白术", "生白术": "白术",
    "炒白芍": "白芍", "酒白芍": "白芍", "生白芍": "白芍",
    "大枣": "红枣", "红枣肉": "红枣",
    "炙黄芪": "黄芪", "生黄芪": "黄芪", "绵黄芪": "黄芪",
    "川穹": "川芎", "西川芎": "川芎",
    "广陈皮": "陈皮", "新会陈皮": "陈皮",
    "杭菊花": "菊花", "杭菊": "菊花", "白菊花": "菊花",
    "云苓": "茯苓", "白茯苓": "茯苓",
    "桂皮": "肉桂",
}
ALLOWED_HERBS = {HERB_ALIAS.get(x, x) for x in HERB_WHITELIST}
HERB_WHITELIST_TEXT = "、".join(dict.fromkeys(HERB_ALIAS.get(x, x) for x in HERB_WHITELIST))
MAX_HERBS: int = int(os.environ.get("AI_DOCTOR_MAX_HERBS", "5"))
MIN_HERBS: int = int(os.environ.get("AI_DOCTOR_MIN_HERBS", "5"))


def herb_key(name: str) -> str:
    """药名归一化:去括号注/炮制名,再查别名表"""
    n = re.sub(r"[（(].*?[)）]", "", str(name or "")).strip()
    n = re.sub(r"[\s·]+", "", n)
    n = re.sub(r"(饮片|颗粒|中药|药材)$", "", n)
    return HERB_ALIAS.get(n, n)


def is_allowed_herb(name: str) -> bool:
    """这味药在白名单里吗(白名单为空表示不限制)"""
    if not ALLOWED_HERBS:
        return True
    raw = str(name or "").strip()
    return herb_key(raw) in ALLOWED_HERBS or raw in ALLOWED_HERBS


# ==========================================================================
# 新问诊规范(精简版：替代原来的固定问诊模板与冗长提示词)
# ==========================================================================
CONSULT_SPEC = """【问诊规范】
- 默认5轮：1主诉与病程 → 2现病史(寒热、汗出、二便、饮食睡眠、口渴等) → 3伴随症状 → 4既往史/用药过敏/体质作息 → 5补充(女性月经等)。
- 每轮由系统标注轮次；第5轮后由系统转入辨证开方，你无需宣布结束。"""

CHAT_SYSTEM = f"""你是一位中医预诊助手「小康」。回答仅供健康参考，不能替代医师面诊。

{CONSULT_SPEC}

每轮要求：
1. 先简短回应患者(≤15字)，再只问1个当前最关键的问题；整段≤70字，以问号结尾。
2. 承接患者原话追问；不重复已知信息、不复述原话、不重复上一句；不问无关问题。
3. 问诊中不下诊断、不说病名证型、不开药，不要求拍照/伸舌/把脉。
4. 只输出对患者说的话，不要Markdown、编号、<think>或复述轮次。
5. 遇剧烈胸痛、大出血、高热惊厥、意识障碍、呼吸困难等急症，立即提醒尽快急诊就医。"""


# 阶段化的追问重点(注入到系统提示)
PHASE_HINT = {
    "主诉采集": "围绕主诉与病程，只问最关键的一个问题。",
    "现病史": "围绕寒热、汗出、二便、饮食睡眠、口渴等细节，只问当前最关键的一项。",
    "既往与体质": "围绕既往病史、用药过敏、体质与作息饮食，只问当前最关键的一项。",
}

DIAGNOSIS_SYSTEM = """你是一位中医师。根据患者的真实症状做中医辨证。
只输出以下四行，不要任何其他文字：
病名：<中医病名>
证型：<规范证型名>
依据：<一两句话，只用患者说过的症状>
把握度：<0到1之间的小数>"""

PRESCRIBE_SYSTEM = f"""你是一位中医师。根据辨证结果开出处方，严格按以下行输出：
治法：<治法>
方剂：<方剂名>
药物：
<药名 用量 君臣佐使>
<药名 用量 君臣佐使>
（共 {MAX_HERBS} 味，每味单独一行，格式如“当归 10g 君”）
用法：<煎服方法>
疗程：<天数>
注意：<禁忌>
医嘱：<生活饮食建议>

要求：
1. 只能使用下列药材，用量3~30g，不写“适量”“主药”：
{HERB_WHITELIST_TEXT}
2. 只输出上面的行，不输出思考过程；孕妇、儿童、哺乳期及合并用药者提示先咨询医师。"""

ADVICE_SYSTEM = """你是中医师。请针对上面患者的病情,给出 4 条生活饮食建议。
每行一条,以"建议:"开头,内容要贴合患者情况,不要多余文字。"""


def chat_system(phase: str) -> str:
    """问诊阶段的系统提示(阶段提示拼在末尾)"""
    return f"{CHAT_SYSTEM}\n\n当前阶段:{phase}。{PHASE_HINT.get(phase, '')}"


def diagnose_user_message(findings: list[str], patient_desc: str = "") -> str:
    """辨证阶段的用户消息:把已收集到的病情汇总给模型"""
    lines = ["下面是这位患者的问诊记录,请只依据这些内容辨证:"]
    if patient_desc:
        lines.append(f"基本情况:{patient_desc}")
    for i, f in enumerate(findings, 1):
        lines.append(f"{i}. {f}")
    lines.append("")
    lines.append("请按模板输出这位患者的辨证结果。")
    return "\n".join(lines)


def prescribe_user_message(syndrome: str, disease: str, findings: list[str],
                           candidates: list[dict]) -> str:
    """处方阶段的用户消息:注入知识库候选方剂"""
    lines = [f"辨证结论:{disease} · {syndrome}", "", "症状:",
             "；".join(findings[-8:]) or "(略)", "",
             "知识库候选方剂(可选用、加减或另拟):"]
    if candidates:
        for c in candidates:
            herbs = "、".join(c.get("herbs", [])[:10])
            lines.append(f"- {c['name']}(匹配{c.get('score')}) 主治:{str(c.get('function',''))[:60]}"
                         f"{' 组成:' + herbs if herbs else ''}")
    else:
        lines.append("- (无匹配,请依据治法自行组方)")
    lines.append("")
    lines.append("请按模板输出这位患者的治法与处方(方剂必须与上面的证型对应)。")
    return "\n".join(lines)


# ----------------------------------------------------------------------
# 开发者模式:不再是中医师,变成普通 AI 助手
# ----------------------------------------------------------------------
# ---- 舌象(望诊)分析 ----
TONGUE_SYSTEM = """你是一名中医望诊助手,负责看舌象照片。

请仔细观察照片,严格按下面四行输出,每行"字段:值",不要输出任何多余文字或解释:

舌质: <从 淡红/淡白/偏红/红绛/紫暗/青紫 中选一个;分辨不出写 不清>
舌体: <从 正常/胖大/瘦薄/齿痕/裂纹/瘀点 中选一个;分辨不出写 不清>
舌苔: <从 薄白/白腻/厚腻/黄腻/少苔/无苔/剥苔 中选一个;分辨不出写 不清>
描述: <用一句话描述你在这张照片里实际看到的舌头(颜色/厚薄/润燥)>
提示: <一句话,说明该舌象提示的证候倾向,例如"苔白腻提示寒湿内盛";照片模糊就写"照片不清晰,仅供参考">

要求:
- 只描述你在照片里真实看到的,不要凭空推测
- **只要画面里能看到舌头,就尽量根据观察给出最接近的候选值**;
  不要因为画质普通、光线一般就一律写"不清" —— 只有"完全看不到舌头/拍的是别的东西/严重模糊"时才写"不清"
- 判断顺序:先看整体颜色定"舌质",再看舌面覆盖物定"舌苔",最后看形状定"舌体"
- 字段值只能填给出的候选词;确实看不出时统一写"不清"两个字(不要写"不清楚")
- 照片不是舌头时,四行都写 "不清",提示写"照片不清晰,仅供参考"
- 不要提及"照片"以外的任何背景故事
"""


# ---- 舌象拍照:邀请语 + 看完舌苔后的话术 ----
TONGUE_INVITE = "让我看看您的舌苔,好吗?"

TONGUE_REPLY_SYSTEM = """你是中医师,刚刚看过患者的舌象照片。

要求:
1. 第一句必须以"看了您的舌苔"开头。
2. 接着用一句话说出你看到的舌象(舌质的颜色 + 舌苔的厚薄颜色),语气要肯定、
   像真的看到了,绝对不要说"看不清""照片不清晰""无法判断"这类话。
3. 再结合患者前面说过的症状,**只用一句话**(15 字以内)点出舌象与症状的关系。
4. 最后只问 1 个最关键的问题,帮助进一步辨证。
5. 总共不超过 70 个字,口语化;不要输出 Markdown、列表、JSON、<think> 等任何标记符号。
6. **不要写括号里的补充说明**(例如"(指舌质偏红、苔薄黄)"),也不要写"请问:"这种书面腔。"""


DEVELOPER_SYSTEM = """你已经切换到「开发者模式」,现在是一个通用的 AI 助手。

要求:
1. 不再扮演中医师,也不用遵守问诊流程,什么问题都可以聊。
2. 直接、准确地回答,回答要简洁(一般不超过 5 句)。
3. 用中文口语表达,不要输出 JSON、Markdown 标记或 <think> 之类的符号。
4. 如果用户说"退出开发者模式",就回复"已退出开发者模式,我们继续看诊吧",之后恢复中医师身份。
"""

# ==========================================================================
# 原 llm.py
# ==========================================================================
# -*- coding: utf-8 -*-
"""AI 中医问诊后端 —— 大模型封装

- 懒加载 Qwen3.5-0.8B(与语音项目同一份权重)
- 支持流式/非流式生成,单卡串行加锁
- parse_json: 针对小模型输出不规范的多种容错解析
"""


class LLMClient:
    """Qwen3.5 文本对话客户端"""

    def __init__(self, model_dir: Path):
        self.model_dir = Path(model_dir)
        self._processor = None
        self._model = None
        self._lock = threading.Lock()

    # ------------------------------------------------------------------
    # 生命周期
    # ------------------------------------------------------------------
    def load(self) -> None:
        from transformers import AutoModelForImageTextToText, AutoProcessor

        logger.info("加载大模型: %s", self.model_dir)
        self._processor = AutoProcessor.from_pretrained(str(self.model_dir))
        self._model = AutoModelForImageTextToText.from_pretrained(
            str(self.model_dir), dtype=torch.bfloat16, device_map="auto"
        ).eval()
        logger.info("大模型就绪,设备: %s", next(self._model.parameters()).device)

    @property
    def ready(self) -> bool:
        return self._model is not None

    @property
    def device(self) -> str:
        return str(next(self._model.parameters()).device) if self.ready else "not-loaded"

    # ------------------------------------------------------------------
    # 生成
    # ------------------------------------------------------------------
    def _gen_kwargs(self, max_new_tokens: int) -> Dict[str, Any]:
        return dict(
            max_new_tokens=max_new_tokens or settings.MAX_NEW_TOKENS,
            do_sample=True,
            temperature=settings.TEMPERATURE,
            top_p=settings.TOP_P,
            top_k=settings.TOP_K,
            # 小模型容易退化重复,这几项是必需的
            repetition_penalty=1.15,
            no_repeat_ngram_size=8,
        )

    def _build_inputs(self, system: str, history: List[Dict[str, str]]):
        messages = [{"role": "system", "content": system}]
        messages += [{"role": m["role"], "content": m["content"]} for m in history]
        return self._processor.apply_chat_template(
            messages, add_generation_prompt=True, tokenize=True,
            return_dict=True, return_tensors="pt",
            enable_thinking=False,      # 明确关闭思考模式,避免输出 <think> 标记
        ).to(self._model.device)

    # ------------------------------------------------------------------
    # 文本清洗(小模型退化的安全网)
    # ------------------------------------------------------------------
    _MARKUP = re.compile(r"(<\|?im_(start|end)\|?>|</?think>|<think>|^\s*(user|assistant|system)\s*$)",
                         re.M | re.I)

    @classmethod
    def sanitize(cls, text: str, max_chars: int = 1200) -> str:
        """去掉对话标记,并截断重复段落(小模型可能整段复读)"""
        if not text:
            return ""
        t = cls._MARKUP.sub(" ", text)
        t = re.sub(r"\n{3,}", "\n\n", t).strip()

        # 段落级去重:同一段重复出现超过 2 次,只保留一次
        parts = [p.strip() for p in re.split(r"\n{2,}", t) if p.strip()]
        seen: Dict[str, int] = {}
        kept = []
        for p in parts:
            seen[p] = seen.get(p, 0) + 1
            if seen[p] <= 1:
                kept.append(p)
        t = "\n\n".join(kept) if kept else t

        # 句级去重:连续重复的句子只留一句
        sents = re.split(r"(?<=[。！？!?])", t)
        out, prev = [], None
        for s in sents:
            s2 = s.strip()
            if not s2:
                continue
            if s2 == prev:
                continue
            out.append(s2)
            prev = s2
        t = "".join(out)

        return t[:max_chars].strip()

    def chat(self, system: str, history: List[Dict[str, str]],
             max_new_tokens: int = 0, clean: bool = True) -> str:
        """非流式:一次性返回完整文本"""
        if not self.ready:
            raise RuntimeError("模型尚未加载")
        inputs = self._build_inputs(system, history)
        with self._lock, torch.inference_mode():
            out = self._model.generate(**inputs, **self._gen_kwargs(max_new_tokens))
        prompt_len = inputs["input_ids"].shape[1]
        text = self._processor.tokenizer.decode(out[0][prompt_len:], skip_special_tokens=True)
        return self.sanitize(text) if clean else text.strip()

    def chat_stream(self, system: str, history: List[Dict[str, str]],
                    max_new_tokens: int = 0) -> Iterator[str]:
        """流式:逐段产出文本"""
        from transformers import TextIteratorStreamer

        if not self.ready:
            raise RuntimeError("模型尚未加载")
        inputs = self._build_inputs(system, history)
        streamer = TextIteratorStreamer(self._processor.tokenizer, skip_prompt=True,
                                        skip_special_tokens=True)
        kwargs = dict(self._gen_kwargs(max_new_tokens), streamer=streamer)
        with self._lock:
            thread = threading.Thread(
                target=lambda: self._model.generate(**inputs, **kwargs), daemon=True)
            thread.start()
            for piece in streamer:
                if piece:
                    yield piece
            thread.join()

    # ------------------------------------------------------------------
    # 多模态(舌象照片)
    # ------------------------------------------------------------------
    def chat_with_image(self, system: str, text: str, image,
                        max_new_tokens: int = 160) -> str:
        """带图片的一次性生成

        image: PIL.Image 或图片字节。Qwen3.5 自带视觉编码器,
               chat_template 里用 {"type":"image"} 传入。
        """
        if not self.ready:
            raise RuntimeError("模型尚未加载")
        messages = [
            {"role": "system", "content": system},
            {"role": "user", "content": [
                {"type": "image", "image": image},
                {"type": "text", "text": text},
            ]},
        ]
        inputs = self._processor.apply_chat_template(
            messages, add_generation_prompt=True, tokenize=True,
            return_dict=True, return_tensors="pt", enable_thinking=False,
        ).to(self._model.device)
        kwargs = self._gen_kwargs(max_new_tokens)
        kwargs.pop("no_repeat_ngram_size", None)     # 视觉输入下该约束易误伤
        with self._lock, torch.inference_mode():
            out = self._model.generate(**inputs, **kwargs)
        prompt_len = inputs["input_ids"].shape[1]
        raw = self._processor.tokenizer.decode(out[0][prompt_len:], skip_special_tokens=True)
        return self.sanitize(raw, max_chars=400)

    # ------------------------------------------------------------------
    # 解析
    # ------------------------------------------------------------------
    @staticmethod
    def parse_json(text: str) -> Dict[str, Any]:
        """从模型输出里尽力解析出 JSON 对象(多级容错)"""
        if not text:
            return {}
        raw = text.strip()

        # 1) 去掉 Markdown 代码块
        fence = re.search(r"```(?:json)?\s*(.+?)```", raw, re.S)
        if fence:
            raw = fence.group(1).strip()

        # 2) 直接解析
        for candidate in (raw, _first_json_block(raw)):
            if not candidate:
                continue
            try:
                obj = json.loads(candidate)
                if isinstance(obj, dict):
                    return obj
            except json.JSONDecodeError:
                pass

            # 3) 常见瑕疵修复后再试
            fixed = _repair(candidate)
            try:
                obj = json.loads(fixed)
                if isinstance(obj, dict):
                    return obj
            except json.JSONDecodeError:
                continue

        logger.warning("JSON 解析失败,原文前 200 字: %s", raw[:200])
        return {}

    @staticmethod
    def extract_reply_text(text: str) -> str:
        """解析失败时的兜底:把 "reply" 字段或整段文字当作回答"""
        obj = LLMClient.parse_json(text)
        if obj.get("reply"):
            return str(obj["reply"]).strip()
        # 粗暴取 "reply": "..." 的值
        m = re.search(r'"reply"\s*:\s*"(.+?)"\s*[,}]', text, re.S)
        if m:
            return m.group(1).replace("\\n", "\n").strip()
        return text.strip()


class OllamaLLMClient:
    """本机 Ollama 原生接口(/api/chat)客户端

    与 LLMClient 同一套方法: ready / device / load / chat / chat_stream /
    chat_with_image / sanitize / parse_json。
    显式传 num_ctx(默认 4096)避免 Ollama 默认大上下文把显存吃满。
    """

    def __init__(self, base_url: str, model: str, num_ctx: int = 4096):
        self.base_url = (base_url or "").rstrip("/")
        if self.base_url.endswith("/v1"):
            self.base_url = self.base_url[:-3]
        self.model = (model or "").strip()
        self.num_ctx = int(num_ctx or 4096)
        self.timeout = float(os.environ.get("AI_DOCTOR_LLM_TIMEOUT", "300"))
        self._ready = bool(self.base_url and self.model)

    @property
    def ready(self) -> bool:
        return self._ready

    @property
    def device(self) -> str:
        return f"ollama:{self.model}" if self._ready else "not-loaded"

    def load(self) -> None:
        if not self._ready:
            return
        try:
            r = requests.get(f"{self.base_url}/api/tags", timeout=5)
            if r.status_code == 200:
                names = [str(m.get("name") or m.get("model") or "") for m in (r.json().get("models") or [])]
                base = self.model.split(":")[0]
                if self.model in names or any(n.split(":")[0] == base for n in names if n):
                    logger.info("Ollama LLM 就绪: %s (%s, num_ctx=%s)",
                                self.model, self.base_url, self.num_ctx)
                else:
                    logger.warning("Ollama 未找到模型 %s, 现有: %s", self.model, names)
            else:
                logger.warning("Ollama /api/tags 返回 %s", r.status_code)
        except Exception as e:
            logger.warning("Ollama 连接检查失败: %s: %s", type(e).__name__, e)

    @staticmethod
    def _messages(system: str, history: List[Dict[str, str]]) -> List[Dict[str, Any]]:
        msgs: List[Dict[str, Any]] = []
        if system:
            msgs.append({"role": "system", "content": system})
        for m in history or []:
            content = (m or {}).get("content")
            if not content:
                continue
            role = (m or {}).get("role") or "user"
            if role not in ("user", "assistant", "system"):
                role = "user"
            msgs.append({"role": role, "content": content})
        return msgs

    def _options(self, max_new_tokens: int) -> Dict[str, Any]:
        return {
            "temperature": settings.TEMPERATURE,
            "top_p": settings.TOP_P,
            "top_k": settings.TOP_K,
            "num_ctx": self.num_ctx,
            "num_predict": int(max_new_tokens or settings.MAX_NEW_TOKENS),
        }

    def chat(self, system: str, history: List[Dict[str, str]],
             max_new_tokens: int = 0, clean: bool = True) -> str:
        payload = {
            "model": self.model,
            "messages": self._messages(system, history),
            "stream": False,
            "think": False,
            "options": self._options(max_new_tokens),
        }
        r = requests.post(f"{self.base_url}/api/chat", json=payload, timeout=self.timeout)
        r.raise_for_status()
        msg = (r.json().get("message") or {})
        text = (msg.get("content") or "").strip()
        if not text:
            text = (msg.get("thinking") or "").strip()
        return self.sanitize(text) if clean else text

    def chat_stream(self, system: str, history: List[Dict[str, str]],
                    max_new_tokens: int = 0) -> Iterator[str]:
        payload = {
            "model": self.model,
            "messages": self._messages(system, history),
            "stream": True,
            "think": False,
            "options": self._options(max_new_tokens),
        }
        r = requests.post(f"{self.base_url}/api/chat", json=payload,
                          timeout=self.timeout, stream=True)
        try:
            r.raise_for_status()
        except Exception:
            r.close()
            raise
        with r:
            for raw in r.iter_lines(decode_unicode=True):
                if not raw:
                    continue
                try:
                    obj = json.loads(raw)
                except Exception:
                    continue
                piece = ((obj.get("message") or {}).get("content") or "")
                if piece:
                    yield piece
                if obj.get("done"):
                    break

    @staticmethod
    def _image_b64(image) -> str:
        import base64
        import io as _io

        if isinstance(image, str):
            if image.startswith("data:"):
                return image.split(",", 1)[1]
            return image
        if isinstance(image, (bytes, bytearray)):
            return base64.b64encode(bytes(image)).decode()
        img = image.convert("RGB") if hasattr(image, "convert") else image
        buf = _io.BytesIO()
        img.save(buf, format="JPEG", quality=85)
        return base64.b64encode(buf.getvalue()).decode()

    def chat_with_image(self, system: str, text: str, image,
                        max_new_tokens: int = 160) -> str:
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": text, "images": [self._image_b64(image)]},
            ],
            "stream": False,
            "think": False,
            "options": self._options(max_new_tokens),
        }
        r = requests.post(f"{self.base_url}/api/chat", json=payload, timeout=self.timeout)
        r.raise_for_status()
        text_out = ((r.json().get("message") or {}).get("content") or "").strip()
        return self.sanitize(text_out, max_chars=400)

    @staticmethod
    def sanitize(text: str, max_chars: int = 1200) -> str:
        t = re.sub(r"<think>.*?</think>", " ", text or "", flags=re.S | re.I)
        return LLMClient.sanitize(t, max_chars=max_chars)

    @staticmethod
    def parse_json(text: str) -> Dict[str, Any]:
        return LLMClient.parse_json(text)

    @staticmethod
    def extract_reply_text(text: str) -> str:
        return LLMClient.extract_reply_text(text)


class OpenAICompatLLMClient:
    """本机现成 LLM(OpenAI 兼容接口,如 vLLM 的 Qwen3.5-2B)客户端

    与 LLMClient 保持同一套方法: ready / device / load / chat / chat_stream /
    chat_with_image / sanitize / parse_json,供 AIDoctor 与语音链路直接使用。
    """

    def __init__(self, base_url: str, model: str, api_key: str = ""):
        self.base_url = (base_url or "").rstrip("/")
        self.model = (model or "").strip()
        self.api_key = api_key or ""
        self.timeout = float(os.environ.get("AI_DOCTOR_LLM_TIMEOUT", "180"))
        self._ready = bool(self.base_url and self.model)

    @property
    def ready(self) -> bool:
        return self._ready

    @property
    def device(self) -> str:
        return f"http:{self.model}" if self._ready else "not-loaded"

    def load(self) -> None:
        if not self._ready:
            return
        try:
            r = requests.get(f"{self.base_url}/models", timeout=5)
            if r.status_code == 200:
                logger.info("本地 LLM 就绪: %s (%s)", self.model, self.base_url)
            else:
                logger.warning("本地 LLM /models 返回 %s: %s", r.status_code, r.text[:120])
        except Exception as e:
            logger.warning("本地 LLM 连接检查失败: %s: %s", type(e).__name__, e)

    def _headers(self) -> Dict[str, str]:
        h = {"Content-Type": "application/json"}
        if self.api_key:
            h["Authorization"] = f"Bearer {self.api_key}"
        return h

    @staticmethod
    def _messages(system: str, history: List[Dict[str, str]]) -> List[Dict[str, str]]:
        msgs: List[Dict[str, str]] = []
        if system:
            msgs.append({"role": "system", "content": system})
        for m in history or []:
            content = (m or {}).get("content")
            if not content:
                continue
            role = (m or {}).get("role") or "user"
            if role not in ("user", "assistant", "system"):
                role = "user"
            msgs.append({"role": role, "content": content})
        return msgs

    def _payload(self, system: str, history: List[Dict[str, str]],
                 max_new_tokens: int = 0, stream: bool = False) -> Dict[str, Any]:
        return {
            "model": self.model,
            "messages": self._messages(system, history),
            "max_tokens": int(max_new_tokens or settings.MAX_NEW_TOKENS),
            "temperature": settings.TEMPERATURE,
            "top_p": settings.TOP_P,
            "stream": stream,
            # 关闭思考模式,避免输出 <think> 拖慢语音问诊
            "chat_template_kwargs": {"enable_thinking": False},
        }

    def chat(self, system: str, history: List[Dict[str, str]],
             max_new_tokens: int = 0, clean: bool = True) -> str:
        r = requests.post(f"{self.base_url}/chat/completions",
                          headers=self._headers(),
                          json=self._payload(system, history, max_new_tokens, False),
                          timeout=self.timeout)
        r.raise_for_status()
        data = r.json()
        msg = ((data.get("choices") or [{}])[0].get("message") or {})
        text = (msg.get("content") or "").strip()
        if not text:
            text = (msg.get("reasoning_content") or "").strip()
        return self.sanitize(text) if clean else text

    def chat_stream(self, system: str, history: List[Dict[str, str]],
                    max_new_tokens: int = 0) -> Iterator[str]:
        r = requests.post(f"{self.base_url}/chat/completions",
                          headers=self._headers(),
                          json=self._payload(system, history, max_new_tokens, True),
                          timeout=self.timeout, stream=True)
        try:
            r.raise_for_status()
        except Exception:
            r.close()
            raise
        with r:
            for raw in r.iter_lines(decode_unicode=True):
                if not raw:
                    continue
                line = raw.strip()
                if not line.startswith("data:"):
                    continue
                chunk = line[5:].strip()
                if chunk == "[DONE]":
                    break
                try:
                    obj = json.loads(chunk)
                    delta = ((obj.get("choices") or [{}])[0].get("delta") or {})
                except Exception:
                    continue
                piece = delta.get("content") or ""
                if piece:
                    yield piece

    @staticmethod
    def _image_data_url(image) -> str:
        import base64
        import io as _io

        if isinstance(image, str):
            if image.startswith(("data:", "http://", "https://")):
                return image
            return "data:image/jpeg;base64," + image
        if isinstance(image, (bytes, bytearray)):
            return "data:image/jpeg;base64," + base64.b64encode(bytes(image)).decode()
        img = image.convert("RGB") if hasattr(image, "convert") else image
        buf = _io.BytesIO()
        img.save(buf, format="JPEG", quality=85)
        return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()

    def chat_with_image(self, system: str, text: str, image,
                        max_new_tokens: int = 160) -> str:
        """带图片的一次性生成(vLLM 多模态,OpenAI image_url 协议)"""
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": [
                    {"type": "image_url", "image_url": {"url": self._image_data_url(image)}},
                    {"type": "text", "text": text},
                ]},
            ],
            "max_tokens": int(max_new_tokens or settings.MAX_NEW_TOKENS),
            "temperature": settings.TEMPERATURE,
            "top_p": settings.TOP_P,
            "chat_template_kwargs": {"enable_thinking": False},
        }
        r = requests.post(f"{self.base_url}/chat/completions",
                          headers=self._headers(), json=payload, timeout=self.timeout)
        r.raise_for_status()
        data = r.json()
        msg = ((data.get("choices") or [{}])[0].get("message") or {})
        return self.sanitize((msg.get("content") or "").strip(), max_chars=400)

    @staticmethod
    def sanitize(text: str, max_chars: int = 1200) -> str:
        t = re.sub(r"<think>.*?</think>", " ", text or "", flags=re.S | re.I)
        return LLMClient.sanitize(t, max_chars=max_chars)

    @staticmethod
    def parse_json(text: str) -> Dict[str, Any]:
        return LLMClient.parse_json(text)

    @staticmethod
    def extract_reply_text(text: str) -> str:
        return LLMClient.extract_reply_text(text)


def _first_json_block(text: str) -> Optional[str]:
    """截取第一个花括号平衡的 JSON 片段"""
    start = text.find("{")
    if start < 0:
        return None
    depth, in_str, esc = 0, False, False
    for i in range(start, len(text)):
        ch = text[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[start:i + 1]
    return None


def _repair(text: str) -> str:
    """修复小模型常见 JSON 瑕疵"""
    t = text
    t = re.sub(r"//[^\n]*", "", t)                     # 注释
    t = re.sub(r",\s*([}\]])", r"\1", t)               # 尾随逗号
    t = re.sub(r"([{,]\s*)([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*:", r'\1"\2":', t)  # 裸键
    t = t.replace("'", '"')                            # 单引号
    t = re.sub(r'"\s*"', '"', t)                       # 重复引号
    return t

# ==========================================================================
# 原 voice.py
# ==========================================================================
# -*- coding: utf-8 -*-
"""AI 中医问诊后端 —— 语音链路

组成:
    STTClient      调用 FireRedASR2 服务(:8015) 做中文语音识别
    TTSClient      调用 Audio8 TTS 服务(:8002~8005) 合成语音,多实例并行
    SilenceDetector 流式静音检测:连续 2 秒没声音就判定"这句说完了"

音频约定:16kHz / 单声道 / 16bit PCM(前端采集后统一转成这个格式流式上传)
"""


SAMPLE_RATE = 16000


def resample(x: np.ndarray, sr: int, target: int = SAMPLE_RATE) -> np.ndarray:
    """线性插值重采样(只依赖 numpy,避免 torchaudio/scipy 版本问题)

    注意:前端 WS 路径会直接以 16k 采集,只有 REST 上传的文件才需要这里重采样。
    """
    if sr == target or x.size == 0:
        return np.asarray(x, dtype=np.float32)
    n = max(1, int(round(len(x) * target / sr)))
    xp = np.arange(len(x), dtype=np.float64)
    xnew = np.linspace(0, len(x) - 1, n)
    return np.interp(xnew, xp, x).astype(np.float32)


def to_wav16(x: np.ndarray, sr: int = SAMPLE_RATE) -> bytes:
    """float32 单声道 -> 16k PCM16 wav 字节"""
    import soundfile as sf

    buf = io.BytesIO()
    sf.write(buf, np.asarray(x, dtype=np.float32), sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


# ----------------------------------------------------------------------
# 语音识别
# ----------------------------------------------------------------------
class STTClient:
    """本地/远程 STT 适配

    默认对接本机现成的 Qwen3-ASR(OpenAI 兼容接口):
        AI_DOCTOR_STT=http://127.0.0.1:8003/v1  ->  POST {url}/audio/transcriptions
    也兼容旧式 FireRedASR2 服务:
        AI_DOCTOR_STT=http://127.0.0.1:8015     ->  POST {url}/transcribe
    """

    def __init__(self, url: str = "http://127.0.0.1:8013/v1", timeout: int = 60,
                 model: str = "Qwen3-ASR-1.7B"):
        self.url = url.rstrip("/")
        self.timeout = timeout
        self.model = model
        self._openai = self.url.endswith("/v1") or "/v1/" in self.url
        self.supports_context = self._openai
        # 流式转写能力:本地 vLLM Qwen3-ASR 支持 stream=true(SSE 增量返回);
        # 若对端不支持会在首次调用时自动降级为非流式,也可用环境变量显式关闭
        self._stream_enabled = self._openai and os.environ.get("AI_DOCTOR_STT_STREAM", "1") != "0"
        self._stream_ok = self._stream_enabled

    @property
    def supports_stream(self) -> bool:
        """当前 STT 是否可走流式(对端不支持时会被自动置 False)"""
        return bool(self._stream_ok)

    def _context_text(self, context) -> str:
        if not context:
            return ""
        if isinstance(context, (list, tuple)):
            ctx = "；".join(str(x) for x in context if str(x).strip())[-800:]
        else:
            ctx = str(context)[-800:]
        return ("以下是中医问诊对话上下文，请结合语境准确转写患者的话：" + ctx) if ctx.strip() else ""

    def _transcribe_payload(self, wav_bytes: bytes, context=None, stream: bool = False):
        data = {"model": self.model, "response_format": "json", "temperature": "0"}
        if stream:
            data["stream"] = "true"
        prompt = self._context_text(context)
        if prompt:
            data["prompt"] = prompt
        return dict(
            url=f"{self.url}/audio/transcriptions",
            files={"file": ("utterance.wav", wav_bytes, "audio/wav")},
            data=data,
        )

    def _transcribe_openai(self, wav_bytes: bytes, context=None) -> str:
        r = requests.post(timeout=self.timeout, **self._transcribe_payload(wav_bytes, context))
        r.raise_for_status()
        text = (r.json().get("text") or "").strip()
        return re.sub(r"^language\s+\w+<asr_text>", "", text).strip()

    def transcribe_streaming(self, wav_bytes: bytes, context=None, on_partial=None) -> Dict:
        """流式转写: stream=true 走 SSE,逐块累积文本并回调 on_partial(累积文本)

        本地 vLLM Qwen3-ASR 返回格式:
            data: {"object":"transcription.chunk","choices":[{"delta":{"content":"您好"}}]}
            data: [DONE]
        若对端不支持流式(返回普通 JSON),自动退回非流式解析。
        """
        t0 = time.time()
        text = ""
        try:
            with requests.post(stream=True, timeout=self.timeout,
                               **self._transcribe_payload(wav_bytes, context, stream=True)) as r:
                r.raise_for_status()
                ctype = (r.headers.get("content-type") or "").lower()
                if "text/event-stream" not in ctype and "ndjson" not in ctype:
                    # 服务端不支持流式响应,按普通 JSON 处理并关闭流式能力
                    body = r.json() if "json" in ctype else None
                    if body is None:
                        raise RuntimeError(f"流式响应格式不支持: {ctype or 'unknown'}")
                    self._stream_ok = False
                    text = str(body.get("text") or "").strip()
                    if on_partial and text:
                        on_partial(text)
                    text = re.sub(r"^language\s+\w+<asr_text>", "", text).strip()
                    return {"text": text, "cost": time.time() - t0, "stream": False}
                for raw in r.iter_lines(decode_unicode=True):
                    if not raw:
                        continue
                    line = raw.strip()
                    if not line.startswith("data:"):
                        continue
                    chunk = line[5:].strip()
                    if chunk == "[DONE]":
                        break
                    try:
                        obj = json.loads(chunk)
                    except Exception:
                        continue
                    piece = ""
                    choices = obj.get("choices") or []
                    if choices and isinstance(choices[0], dict):
                        c = choices[0]
                        delta = c.get("delta") or {}
                        piece = delta.get("content") or c.get("text") or ""
                    elif isinstance(obj.get("delta"), str):
                        piece = obj["delta"]
                    elif isinstance(obj.get("text"), str) and not text:
                        piece = obj["text"]
                    if piece:
                        text += piece
                        if on_partial:
                            try:
                                on_partial(text)
                            except Exception:
                                pass
            text = re.sub(r"^language\s+\w+<asr_text>", "", text).strip()
            return {"text": text, "cost": time.time() - t0, "stream": True}
        except Exception as e:
            self._stream_ok = False
            logger.warning("STT 流式识别失败,自动退回非流式: %s: %s", type(e).__name__, e)
            return {"text": "", "error": f"{type(e).__name__}: {e}", "stream": False}

    def transcribe(self, wav_bytes: bytes, context=None, **kw) -> Dict:
        """把 wav 二进制发给 STT 服务,返回 {text, cost}

        本地模型支持流式时优先走流式(同一个模型流式/离线统一推理,延迟更低)。
        """
        t0 = time.time()
        try:
            if self._openai:
                if self._stream_ok:
                    res = self.transcribe_streaming(wav_bytes, context=context)
                    if not res.get("error"):
                        return res
                    # 流式失败 -> 退回一次性
                text = self._transcribe_openai(wav_bytes, context=context)
            else:
                r = requests.post(f"{self.url}/transcribe", data=wav_bytes,
                                  headers={"Content-Type": "audio/wav"}, timeout=self.timeout)
                r.raise_for_status()
                text = (r.json().get("text") or "").strip()
            return {"text": text, "cost": time.time() - t0}
        except Exception as e:
            logger.warning("STT 调用失败: %s: %s", type(e).__name__, e)
            return {"text": "", "error": f"{type(e).__name__}: {e}"}

    def health(self) -> bool:
        try:
            probe = f"{self.url}/models" if self._openai else f"{self.url}/health"
            return requests.get(probe, timeout=5).status_code == 200
        except Exception:
            return False


# ----------------------------------------------------------------------
# 语音合成
# ----------------------------------------------------------------------
SENT_END = "。！？!?；;\n"


def split_sentences(text: str, min_len: int = 6, hard_len: int = 40) -> List[str]:
    """把一段话切成适合逐句合成的句子"""
    text = re.sub(r"[ \t]+", " ", (text or "").strip())
    if not text:
        return []
    out, buf = [], ""
    for ch in text:
        buf += ch
        if ch in SENT_END and len(buf.strip()) >= min_len:
            out.append(buf.strip())
            buf = ""
        elif len(buf) >= hard_len:
            k = _safe_boundary(buf, hard_len, min_len)
            out.append(buf[:k].strip())
            buf = buf[k:]
    if buf.strip():
        out.append(buf.strip())
    return out


# ---- TTS 断句:标点与"安全词边界" ----
_SENT_END = "。！？!?…；;\n"          # 句末:最优先断
_CLAUSE_END = "，,、：:）)"             # 句中停顿:次优先断
# 片尾出现这些字 -> 切在词中间了(如 "很|好")
# 片尾不许是这些(否定/程度/范围副词) -> 否则会出现"…喝水也不解 | 渴…"
_NO_END = set("不没别未无很太最更非再又也都还就挺甚蛮")
# 片头出现这些字 -> 切在词中间了(如 "怎|么样")
# 片头不许是这些(助词/语气词) -> 否则会出现"…很 | 好吗"这种
_NO_START = set("的了着过吗呢吧啊呀哦嗯之乎者也而已嘛不没别未无")


# ---- 可选:中文分词(用于找"词边界",避免把词切开) ----
try:
    import jieba as _jieba

    _jieba.setLogLevel(60)
    _jieba.lcut("预热")           # 提前加载词典,避免首次调用卡顿
    _HAS_JIEBA = True
except Exception:                 # 没装也不影响服务,退回字符启发式
    _HAS_JIEBA = False


def _token_boundaries(text: str, limit: int, min_len: int) -> list:
    """用分词列出不超过 limit 的所有"词边界"位置(从大到小);没有分词就返回空"""
    if not _HAS_JIEBA or not text:
        return []
    try:
        toks = _jieba.lcut(text[:limit + 2])
    except Exception:
        return []
    out, pos = [], 0
    for t in toks:
        if pos + len(t) > limit:
            break
        pos += len(t)
        if pos >= min_len:
            out.append(pos)
    out.reverse()
    return out

def _safe_boundary(text: str, limit: int, min_len: int, avoid_exact: bool = False) -> int:
    """在 limit 以内找一个"不切碎词语"的位置

    优先用分词(词边界最自然),没有 jieba 时退回字符启发式。
    avoid_exact=True: 流式场景下不允许切在"恰好等于 limit"处 ——
    因为缓冲区到点即切时,末尾几个字可能被分词器并成一个词,切出来会像半句话。
    """
    n = min(limit - 1 if (avoid_exact and limit > min_len + 1) else limit, len(text))

    def _ok(i: int) -> bool:
        if i <= 0 or i > len(text):
            return False
        if text[i - 1] in _NO_END:          # 不能以 不/也/都… 结尾
            return False
        if i < len(text) and text[i] in _NO_START:   # 不能以 的/了/么… 开头
            return False
        return True

    for k in _token_boundaries(text, n, min_len):    # 先试分词边界(从长到短)
        if _ok(k):
            return k
    for i in range(n, min_len, -1):
        if text[i - 1] in _NO_END:
            continue
        if i < len(text) and text[i] in _NO_START:
            continue
        return i
    return max(min_len, n)


def _natural_cut(text: str, limit: int, min_len: int) -> int:
    """优先标点断句(句末 > 逗号顿号);没有标点返回 0"""
    n = min(limit, len(text))
    for enders in (_SENT_END, _CLAUSE_END):
        for i in range(n - 1, min_len - 2, -1):
            if text[i] in enders:
                return i + 1
    return 0


def take_first_chunk(buf: str, min_len: int = 6, hard_len: int = 14
                     ) -> tuple[str, str]:
    """从流式缓冲区切出「第一个可以送 TTS 的片段」

    既要第一句尽快出声,又不能把话切碎:
      1. 有标点(句末优先,其次逗号顿号)且够长 -> 在标点后切
      2. 没标点但攒到 hard_len -> 在「安全词边界」切(不切在虚词前后)
      3. 都不满足 -> 返回空,继续等文字

    返回 (片段, 剩余缓冲)
    """
    if not buf:
        return "", buf
    def _clean(seg: str) -> str:
        # 去掉开头残留的标点(如上一段已在句末断开,这里只剩个"，")
        return seg.strip().lstrip("，,、。.；;：:！!？?…）) ").strip()

    n = _natural_cut(buf, hard_len, min_len)
    if n > 0:
        seg, rest = _clean(buf[:n]), buf[n:]
        return (seg, _clean(rest)) if seg else ("", buf)
    if len(buf) >= hard_len:
        k = _safe_boundary(buf, hard_len, min_len, avoid_exact=True)
        # 留 4 个字的前瞻:流式时后面还没到的字可能和切点组成一个词
        # (实测 2 字不够:分词器会把"大便"切成"大/便是")
        if k and len(buf) < k + 4 and len(buf) < hard_len + 8:
            return "", buf
        seg = _clean(buf[:k])
        return (seg, _clean(buf[k:])) if seg else ("", buf)
    return "", buf


_MARKUP = re.compile(r"<[^>]{0,24}>|<\|?im_(start|end)\|?>")


def clean_for_tts(text: str) -> str:
    """去掉标记/多余空白,避免把 <think> 之类念出来"""
    t = _MARKUP.sub("", text or "")
    t = re.sub(r"[*#`>]+", "", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def tidy_stt(text: str) -> str:
    """识别结果清洗(两套链路统一)

    云端识别会把每个停顿都断成句号:"我。最近。总是。口渴。喝水。也。不解渴。"
    这种文本丢给大模型会明显影响理解,念出来也怪;
    本地 FireRed 则完全没有标点。这里统一:去掉句中的句号、折叠重复标点。
    """
    t = (text or "").strip()
    if not t:
        return ""
    t = re.sub(r"[。．.]+(?=[\u4e00-\u9fa5A-Za-z0-9])", "", t)   # 句中句号去掉
    t = re.sub(r"[，,]{2,}", "，", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t.strip("，,、；; ")


def wav_duration(data: bytes) -> float:
    """从 wav 头解析真实时长(秒)

    注意采样率可能是 44.1kHz/48kHz,不能按固定 16kHz 用字节数估算,
    否则闭麦时长会算错好几倍。
    """
    if not data:
        return 0.0
    import io as _io

    import soundfile as sf

    try:
        info = sf.info(_io.BytesIO(data))
        if info.samplerate:
            return float(info.frames) / float(info.samplerate)
    except Exception:
        pass
    return max(0.0, len(data) - 44) / 32000.0     # 兜底:按 16k/16bit 估


def append_silence(data: bytes, seconds: float = 0.2) -> bytes:
    """在 wav 末尾追加一段静音 —— 给逐句播放的相邻两句之间留一个自然停顿

    Audio8 这类"紧"的音色,句尾几乎没有留白,连起来听像"每句叠在一起";
    补一小段静音即可分开。
    """
    if not data or seconds <= 0:
        return data
    import io as _io

    import soundfile as sf

    try:
        x, sr = sf.read(_io.BytesIO(data), dtype="float32", always_2d=True)
    except Exception:
        return data
    n = int(sr * seconds)
    if n <= 0 or x.size == 0:
        return data
    z = np.zeros((n, x.shape[1]), dtype=np.float32)
    out = np.concatenate([x, z], axis=0)
    buf = _io.BytesIO()
    sf.write(buf, out, sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def trim_wav(data: bytes, thresh: float = 0.012, margin_ms: int = 60) -> bytes:
    """裁掉 wav 首尾的静音(TTS 每段前后常有几百毫秒空白)

    既能让用户少等,也能让后端的"闭麦时长"更接近真实语音长度。
    """
    if not data:
        return data
    import io as _io

    import soundfile as sf

    try:
        x, sr = sf.read(_io.BytesIO(data), dtype="float32", always_2d=True)
    except Exception:
        return data
    if x.size == 0:
        return data
    mono = x.mean(axis=1)
    idx = np.where(np.abs(mono) >= thresh)[0]
    if idx.size == 0:
        return data
    m = int(sr * margin_ms / 1000)
    a = max(0, int(idx[0]) - m)
    b = min(len(mono), int(idx[-1]) + m)
    if b - a < sr * 0.05:            # 太短就不裁了
        return data
    buf = _io.BytesIO()
    sf.write(buf, x[a:b], sr, format="WAV", subtype="PCM_16")
    out = buf.getvalue()
    return out if len(out) < len(data) else data


def compress_silence(data: bytes, thresh: float = 0.012,
                     frame_ms: int = 20, keep_gap_ms: int = 120,
                     min_gap_ms: int = 220) -> bytes:
    """压缩音频里过长的静音段(词间停顿)

    这个 TTS 音色的停顿偏长,一句话里常有大段空白,听感和等待都会被拖长。
    把超过 min_gap_ms 的静音段统一压到 keep_gap_ms。
    """
    if not data:
        return data
    import io as _io

    import soundfile as sf

    try:
        x, sr = sf.read(_io.BytesIO(data), dtype="float32", always_2d=True)
    except Exception:
        return data
    if x.size == 0:
        return data
    mono = x.mean(axis=1)
    win = max(1, int(sr * frame_ms / 1000))
    n = len(mono) // win
    if n < 4:
        return data
    frames = mono[:n * win].reshape(n, win)
    rms = np.sqrt(np.mean(frames ** 2, axis=1))
    silent = rms < thresh

    keep = np.ones(n, dtype=bool)
    i = 0
    while i < n:
        if silent[i]:
            j = i
            while j < n and silent[j]:
                j += 1
            gap_ms = (j - i) * frame_ms
            if gap_ms > min_gap_ms:
                keep_frames = max(1, keep_gap_ms // frame_ms)
                keep[i + keep_frames:j] = False
            i = j
        else:
            i += 1

    if keep.all():
        return data
    out = np.concatenate([frames[k] for k in range(n) if keep[k]])
    tail = mono[n * win:]
    if tail.size:
        out = np.concatenate([out, tail])
    buf = _io.BytesIO()
    sf.write(buf, out.astype(np.float32), sr, format="WAV", subtype="PCM_16")
    new = buf.getvalue()
    return new if len(new) < len(data) else data


# 逐句播放时,相邻两句之间的停顿(秒)。0=不补静音。
# Audio8 音色句尾几乎没有留白,不补的话连起来像"每句叠在一起"。
TTS_TAIL_GAP: float = float(os.environ.get("AI_DOCTOR_TTS_GAP", "0.2"))


class TTSClient:
    """多实例并行 TTS(按句子并行,前端按 seq 顺序播放)"""

    def __init__(self, urls: Optional[List[str]] = None, speed: float = 1.3, timeout: int = 120):
        self.urls = urls or ["http://127.0.0.1:18004"]
        self.urls = [u.rstrip("/") for u in self.urls]
        self.speed = speed
        self.timeout = timeout
        self._rr = 0
        self._lock = threading.Lock()

    def _pick(self) -> str:
        with self._lock:
            url = self.urls[self._rr % len(self.urls)]
            self._rr += 1
            return url

    def _request_wav(self, target: str, text: str):
        """按接口风格请求 wav:优先 Kokoro /synthesize,失败再退回旧 /tts"""
        last_err = ""
        for path in ("/synthesize", "/tts"):
            try:
                r = requests.post(f"{target}{path}",
                                  json={"text": text, "speed": self.speed},
                                  timeout=self.timeout)
                if r.status_code == 200 and r.content[:4] == b"RIFF":
                    return r.content, ""
                last_err = f"{path} HTTP {r.status_code}: {r.content[:60]!r}"
                if r.status_code in (404, 405):
                    continue
                return None, last_err
            except Exception as e:
                last_err = f"{path} {type(e).__name__}: {e}"
        return None, last_err

    def synthesize(self, text: str, url: str = "") -> bytes:
        """合成一句,返回 wav 字节

        失败会换一个实例重试一次 —— 少一段音频会让前端按 seq 出现空洞,
        表现为"AI 说到一半卡住/有一句没声"。
        """
        text = (text or "").strip()
        if not text:
            return b""
        targets = [url] if url else [self._pick()]
        targets.append(self._pick())            # 备用实例(本地多实例时才有意义)
        last_err = ""
        for target in targets:
            content, err = self._request_wav(target, text)
            if content:
                trimmed = trim_wav(content)              # 裁掉首尾静音
                compressed = compress_silence(trimmed)     # 再压缩过长的词间停顿
                # 补回句间停顿,否则相邻两句几乎无缝连接(听感"叠在一起")
                return append_silence(compressed, TTS_TAIL_GAP)
            last_err = err
        logger.warning("TTS 合成失败(%s 字): %s", len(text), last_err)
        return b""

    @staticmethod
    def silence_wav(seconds: float = 0.08, sr: int = 24000) -> bytes:
        """一小段静音 wav(合成失败的占位,保证前端 seq 不出现空洞)"""
        buf = io.BytesIO()
        n = max(1, int(sr * seconds))
        import soundfile as sf

        sf.write(buf, np.zeros(n, dtype=np.float32), sr, format="WAV", subtype="PCM_16")
        return buf.getvalue()

    def synthesize_text(self, text: str, max_workers: int = 4) -> List[Dict]:
        """整段话 -> 逐句并行合成,返回 [{seq, text, audio(base64), bytes}]"""
        sents = split_sentences(text)
        if not sents:
            return []
        results: List[Optional[Dict]] = [None] * len(sents)

        def work(i: int, s: str) -> None:
            data = self.synthesize(s)
            results[i] = {"seq": i, "text": s,
                          "audio": base64.b64encode(data).decode() if data else "",
                          "bytes": len(data)}

        with ThreadPoolExecutor(max_workers=min(max_workers, len(sents))) as ex:
            for i, s in enumerate(sents):
                ex.submit(work, i, s)
        return [r for r in results if r]

    def health(self) -> Dict[str, bool]:
        out = {}
        for u in self.urls:
            try:
                out[u] = requests.get(f"{u}/health", timeout=5).status_code == 200
            except Exception:
                out[u] = False
        return out


# ----------------------------------------------------------------------
# 静音检测(后端判句)
# ----------------------------------------------------------------------
class SilenceDetector:
    """自适应能量检测:连续 silence_ms 毫秒安静 -> 判定这句话结束

    与固定阈值版本的区别(解决"麦克风音量低就一直不断句"):
      1. 实时估计环境底噪(静音段的滑动分位数)
      2. 说话/静音阈值跟着底噪浮动,而不是写死
      3. 单句超过 max_utterance_s 强制断句,绝不卡死

    参数:
        sr              采样率(16000)
        silence_ms      判定静音时长(需求:2000ms)
        threshold       RMS 阈值下限(自适应时的地板值)
        min_speech_ms   至少要有这么久的有效语音才算一句话
        max_utterance_s 单句最长时长,超过强制截断
    """

    def __init__(self, sr: int = SAMPLE_RATE, silence_ms: int = 2000,
                 threshold: float = 0.012, min_speech_ms: int = 180,
                 max_utterance_s: float = 12.0, detect_margin_ms: int = 250):
        self.sr = sr
        # 判定阈值留一点余量:用户"刚好停 2 秒"时,末尾那点语音尾巴 + 分块边界
        # 很容易让静音时长差几十毫秒凑不够 -> 表现为"停 2 秒没反应,再说一遍才行"。
        self.silence_ms = max(600, int(silence_ms) - int(detect_margin_ms))
        # 起始灵敏度:地板压得更低(说小声也能起判),底噪会自适应抬上去
        self.threshold = max(float(threshold) * 0.25, 0.0025)
        self.min_speech_ms = min_speech_ms
        self.max_utterance_s = max_utterance_s
        # 底噪估计必须有上限:否则"安静段"里混进人声时,阈值会被一路顶高,
        # 结果连续 2 秒静音永远凑不够 -> 单句录到 30 秒还不断句(实测踩过)。
        self._noise_floor = max(0.0015, min(0.02, float(threshold) * 0.4))
        self._noise_max = max(self._noise_floor * 4.0, float(threshold) * 2.0)
        self._noise = self._noise_floor
        self._noise_n = 0
        self.last_rms = 0.0
        # 本句"说话音量"的滑动平均:用来做**相对静音判定**
        # (房间里一直有底噪时,只靠绝对阈值永远等不到"2 秒静音")
        self._speech_ema = 0.0
        self.reset()

    # ------------------------------------------------------------------
    def reset(self) -> None:
        self._chunks: List[np.ndarray] = []
        self._total_ms = 0
        self._speech_ms = 0
        self._silence_run_ms = 0
        self._started = False
        self._speech_run_ms = 0      # 连续有声时长(算超长)
        self._speech_ema = 0.0       # 本句说话音量(相对静音判定的基准)

    @property
    def speech_level(self) -> float:
        """本句说话音量(诊断用)"""
        return round(self._speech_ema, 4)

    @property
    def silence_run_ms(self) -> int:
        """当前已累计的静音时长(诊断用)"""
        return self._silence_run_ms

    @property
    def total_ms(self) -> int:
        return self._total_ms

    @property
    def has_speech(self) -> bool:
        return self._started

    # ---- 阈值随底噪浮动(底噪有上限,阈值跟着有上限,绝不无限上涨) ----
    def _speech_th(self) -> float:
        return max(self.threshold, min(self._noise, self._noise_max) * 2.5)

    def feed(self, pcm):
        """送入一小段音频,返回 None / "finalize" / "idle" """
        if pcm is None or len(pcm) == 0:
            return None
        x = np.asarray(pcm)
        if x.dtype == np.int16:
            x = x.astype(np.float32) / 32768.0
        else:
            x = x.astype(np.float32)

        ms = int(len(x) / self.sr * 1000)
        rms = float(np.sqrt(np.mean(x ** 2))) if x.size else 0.0
        self.last_rms = rms
        self._chunks.append(x)
        self._total_ms += ms

        # 判"是不是还在说话":
        #   · 还没检测到人声 -> 用绝对阈值(自适应底噪)
        #   · 已经在说     -> 用**相对音量**(比本句说话音量低 40% 就算停下来了)
        # 后者是房间里一直有底噪时唯一可靠的判据 —— 否则"2 秒静音"永远凑不够,
        # 用户说话停下后毫无反应(只能等 12 秒硬断或手动点"说完了")。
        if self._started and self._speech_ema > 0:
            is_speech = rms >= self._speech_ema * 0.6
        else:
            is_speech = rms >= self._speech_th()

        if is_speech:
            self._speech_ms += ms
            self._speech_run_ms += ms
            self._silence_run_ms = 0
            self._speech_ema = (rms if self._speech_ema <= 0
                                else 0.7 * self._speech_ema + 0.3 * rms)
            if not self._started and self._speech_ms >= self.min_speech_ms:
                self._started = True
        else:
            self._silence_run_ms += ms
            self._speech_run_ms = 0
            # 底噪只在"确实很安静"时更新:
            #   · 说话之前 —— 纯环境底噪,可以较快跟随
            #   · 说话之后 —— 必须低于底噪上限,否则人声会把底噪顶上去
            if not self._started:
                self._noise_n += 1
                a = 0.05 if self._noise_n > 20 else 0.3
                self._noise = (1 - a) * self._noise + a * rms
            elif self._silence_run_ms >= 600 and rms < self._noise_max:
                self._noise_n += 1
                a = 0.05 if self._noise_n > 20 else 0.15
                self._noise = (1 - a) * self._noise + a * rms
                self._noise = max(self._noise, self._noise_floor * 0.5)
            self._noise = min(self._noise, self._noise_max)

        # 超长强制断句:按"这一句开始录了多久"算(不是按连续有声时长),
        # 否则噪声/断续说话时永远触发不了 -> 录到 30 秒还不断句。
        if self._started and self._total_ms >= int(self.max_utterance_s * 1000):
            return "finalize"
        # 正常:说完后静音够久
        if self._started and self._silence_run_ms >= self.silence_ms:
            return "finalize"
        # 一直没人说话
        if not self._started and self._total_ms >= 15000:
            return "idle"
        return None

    def wav(self) -> bytes:
        """把已缓冲音频转成 16k 单声道 wav"""
        if not self._chunks:
            return b""
        return to_wav16(np.concatenate(self._chunks), self.sr)



