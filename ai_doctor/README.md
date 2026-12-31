# AI 中医智能助手 · 问诊后端

把「一步一步问诊 → 辨证 → 开方」做成规范的后端服务，替代原来写死的剧本引擎。

## 一、它做什么

```
患者说症状
    ↓
① 主诉采集  → ② 现病史(十问歌) → ③ 既往与体质     ← 一轮一轮追问,每轮 1~3 个问题
    ↓
④ 辨证分析(中医病名 + 证型 + 依据)
    ↓
⑤ 处方建议(治法 + 方剂 + 药味剂量 + 用法 + 禁忌)
    ↓
⑥ 健康报告(症状要点 + 诊断 + 处方 + 生活建议)
```

## 二、架构与目录

```
ai_doctor/
├── config.py      集中配置(支持环境变量覆盖)
├── schemas.py     Pydantic 数据模型(请求/响应/报告)
├── knowledge.py   中医知识库 + 轻量检索(RAG)
├── prompts.py     问诊提示词(十问歌/辨证/处方)
├── llm.py         大模型封装(流式 + JSON 多级容错解析)
├── doctor.py      核心业务(会话状态机 + 处方校验)
└── main.py        FastAPI 服务入口
```

依赖关系：`main → doctor → (llm, knowledge, prompts, schemas) → config`

## 三、为什么需要"后端兜底"

Qwen3.5-0.8B 是小模型，直接让它问诊有两个问题，后端必须管住：

| 风险 | 后端措施 |
|---|---|
| 只问两句就下诊断 | `MIN_QUESTIONS=4`，未满轮数强制压低阶段、丢弃诊断 |
| 无限追问 | `MAX_QUESTIONS=12`，到点自动进入辨证并开方 |
| 不认识方剂/药材 | 辨证后用**知识库检索**出候选方剂注入提示词；开方后用**药材库校验**，未收录的药单独列入注意事项 |
| 输出不是合法 JSON | 三级容错：直取 → 截取花括号平衡片段 → 修复(尾逗号/单引号/裸键)；仍失败则把文本当回答，不中断问诊 |
| 反复调用拖慢体验 | 知识库预建 2-gram 倒排索引，检索从秒级降到毫秒级 |

## 四、知识库

来自项目自带数据（`database/data/`），启动时一次性载入内存：

| 文件 | 内容 | 规模 |
|---|---|---|
| `disease_formulas.txt` | 疾病 → 常用方剂 | 146 疾病 |
| `yaoAna_new_names.txt` | 方剂 → 组成药材 | 7280 方剂 |
| `yaoD.txt` | 方剂 → 功能主治（**含证型关键词**） | 7280 条 |
| `yaocmpd.txt` | 药材 → 功效 | 2034 味 |
| `yao2yf.txt` | 药材 → 所属方剂 | 2027 条 |

**检索原理**：把「证型+症状」和「方剂功能」都切成 2-gram 集合，用倒排索引求交集打分，
再叠加「疾病→方剂」的强匹配加成，取 top-K 作为候选喂给大模型。

## 五、接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 健康检查（模型/知识库/会话数） |
| GET | `/knowledge/stats` | 知识库规模 |
| GET | `/knowledge/search?q=风寒咳嗽` | 检索候选方剂（调试用） |
| GET | `/knowledge/formula/{name}` | 方剂详情 |
| GET | `/knowledge/herb/{name}` | 药材详情 |
| POST | `/ai_doctor/start` | 开诊：返回开场白 + 第一个问题 |
| POST | `/ai_doctor/chat` | 提交患者回答 → 返回下一轮（含诊断/处方） |
| POST | `/ai_doctor/chat_stream` | 流式版（SSE：delta 逐字 + final 结构化） |
| POST | `/ai_doctor/prescribe` | 直接辨证开方（跳过追问，演示用） |
| GET | `/ai_doctor/session/{id}` | 会话状态 |
| GET | `/ai_doctor/report/{id}` | 健康报告 |
| DELETE | `/ai_doctor/session/{id}` | 结束会话 |

### 调用示例

```bash
# 1. 开诊
curl -X POST http://127.0.0.1:5003/ai_doctor/start \
  -H "Content-Type: application/json" \
  -d '{"patient":{"name":"张先生","gender":"男","age":"35岁","main_complaint":"咳嗽"}}'
# => {"session_id":"a1b2c3","phase":"主诉采集","reply":"...","question":"咳嗽多久了?"}

# 2. 一轮轮回答
curl -X POST http://127.0.0.1:5003/ai_doctor/chat \
  -H "Content-Type: application/json" \
  -d '{"session_id":"a1b2c3","message":"咳了半个月,痰是白的,怕冷"}'
# => {"phase":"现病史","question":"...","collected":{...},"findings":[...]}

# 3. 问够 4 轮后自动辨证并开方
# => {"phase":"处方建议","diagnosis":{...},"prescription":{"formula_name":"止嗽散","items":[...]},"finished":true}

# 4. 取报告
curl http://127.0.0.1:5003/ai_doctor/report/a1b2c3
```

## 六、部署与启动

```bash
cd /home/Data/zhijianbaicao
conda activate llm                 # 需要 transformers>=5 + torch(CUDA)
export ZJBC_ROOT=/home/Data/zhijianbaicao
export LLM_DIR=/home/ubur/voice/models/qwen
python -m ai_doctor.main           # 默认 0.0.0.0:5003
```

环境变量：`AI_DOCTOR_PORT` `AI_DOCTOR_MIN_Q` `AI_DOCTOR_MAX_Q`
`AI_DOCTOR_TEMPERATURE` `AI_DOCTOR_MAX_TOKENS` `LLM_DIR` `ZJBC_ROOT`

## 七、接进智鉴百草前端

前端所有请求走同源 `/api/*`，因此在智鉴百草后端（5002）加个转发即可：

```python
# backend/app.py 末尾追加
import httpx
from fastapi import Request
from fastapi.responses import StreamingResponse

AI_DOCTOR = "http://127.0.0.1:5003"

@app.api_route("/api/ai_doctor/{path:path}", methods=["GET", "POST", "DELETE"])
async def proxy_ai_doctor(path: str, request: Request):
    body = await request.body()
    async with httpx.AsyncClient(timeout=300) as c:
        r = await c.request(request.method, f"{AI_DOCTOR}/ai_doctor/{path}",
                            content=body, headers={"Content-Type": "application/json"})
    return Response(r.content, status_code=r.status_code,
                    media_type=r.headers.get("content-type"))
```

前端把 `features/diagnosis/scripted.ts` 换成调用这些接口即可（`engine.ts` 里的
`DiagnosisEngine` 接口就是为此预留的：实现 `start/respond/buildReport` 三个方法）。

## 八、安全声明

- AI 建议仅供参考，**不能替代执业医师面诊与处方**（报告里已带 disclaimer）
- 急症（剧烈胸痛、大出血、高热惊厥、意识障碍等）提示立即就医
- 孕妇慎用药会写入 `cautions`
- 知识库未收录的药材会单独列出，提示与医师确认

---

## 代码结构(2026-10-11 已合并为 2 个文件)

```
├── ai_doctor/                  ★AI 中医问诊服务(已合并为 2 个代码文件)
│   ├── engine.py                    引擎层:配置 / 数据结构 / 知识库检索 / 模板
│   │                                / 提示词 / 大模型封装 / 语音链路(STT·TTS·静音判句)
│   ├── app.py                       服务层:会话状态机 / 阶段推进 / 处方校验 /
│   │                                FastAPI 路由(REST + WebSocket 语音)
│   ├── __init__.py
│   ├── README.md
│   └── templates/consultation_template.json   ★留空待填的模板数据集
```
