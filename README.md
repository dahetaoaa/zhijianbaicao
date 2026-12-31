# 智鉴百草 · 视语协同的中医健康智诊智验平台

> 把「AI 问诊、药材识别、药方核验、舌诊脉诊、医生复核」串成闭环的中医数智化项目。

> **医疗免责声明**：本项目仅用于学习、科研、竞赛与演示，所有输出不构成医疗诊断或处方建议。实际诊疗请前往正规医疗机构，由执业医师辨证施治。

---

## 一、项目简介

「智鉴百草」面向中医看诊与抓药过程中的几个真实断点：

- 优质中医资源不足，医生大量时间被重复问询占用；
- 药材外形相近、处方味数多，人工抓药核对容易出错；
- 舌象、脉象依赖个人经验，缺少客观记录；
- 问诊、开方、抓药、复核各管一段，过程难以追溯。

项目用 **HTML + Python** 搭建了一整套可运行的业务闭环：患者在小程序/网页端完成 AI 问诊与舌象、脉象采集，信息结构化后进入医生端复核；处方到达药房后，用 CNN 识别药材、用 YOLO 按方逐味核验；全流程数据留痕，形成可教学、可研究的数字样本。

---

## 二、核心功能

| 模块 | 说明 |
|---|---|
| AI 语音问诊 | STT 语音识别 → LLM 多轮追问与辨证 → TTS 语音播报；问诊记录结构化后进入医生端复核 |
| 医生复核端 | 医生可查看、修改 AI 整理的结构化病历，确认后才进入处方环节；医生始终在环 |
| CNN 药材识别 | 基于卷积神经网络提取药材纹理、形状、颜色特征，输出药材类别与 Top-3 候选置信度 |
| YOLO 药方核验 | 目标检测定位药台上的每味药材，与处方单逐味比对，识别缺配、错配、多余 |
| 舌诊 / 脉诊 | 舌象图像模型提取舌色、苔色、苔厚等特征；诊脉传感器采集脉搏波并提取脉率、节律、波幅等指标 |
| ArcFace 无感登录 | 人脸特征比对完成身份认证，结合角色权限与操作留痕 |
| 本草知识库 / 图谱 | 药材、方剂、疾病、功效之间的关联查询与可视化 |
| 我的诊室 | 预诊报告、历史问诊记录与健康档案 |

> 舌诊、脉诊及 AI 问诊结果仅作为辅助参考，须四诊合参、由医生定论。

---

## 三、技术栈

| 层次 | 技术 |
|---|---|
| 主前端 | HTML / CSS / JavaScript、React 19、TypeScript、Vite 8、Tailwind CSS v4、Motion、TanStack Query、React Router 7、ECharts |
| 前端演示层 | MSW（Mock Service Worker），无需后端即可打开主页与体验交互 |
| 统一入口 | Python FastAPI：静态页面托管 + `/api` 反向代理 + WebSocket 桥接（`frontend_server.py`） |
| 主后端 | Python FastAPI、SQLAlchemy + SQLite、PyTorch、torchvision（ConvNeXt）、Ultralytics YOLO、OpenCV、Pillow |
| AI 问诊 | 本地大语言模型（Qwen 系列）或 DeepSeek API、知识库检索增强、STT / TTS 语音链路 |
| 语音服务 | FireRedASR2-AED（STT）、Audio8 / Qwen3-TTS（TTS） |
| 数据 | 药材、方剂、疾病知识文本数据；SQLite 业务库 |

---

## 四、目录结构

```text
zhijianbaicao/
├── frontend_src/            # React + Vite 主前端源码（含 Mock 演示层）
│   ├── src/                 # 页面、组件、API 适配、Mock、状态管理
│   ├── public/mock/         # 演示模式知识库与示例数据
│   ├── .env.example         # 前端环境变量示例
│   └── package.json
├── frontend_dist/           # 手写独立页面（auth / doctor / kb / rx / voice_samples）
├── frontend_server.py       # 5008 HTTPS 统一入口：静态页面 + API/WS 代理
├── backend/                 # 主后端：药材识别、药方核验、用户与诊室、知识库
├── ai_doctor/               # AI 中医问诊服务：会话状态机、知识库检索、语音链路
├── voice/                   # STT / TTS / 语音对话服务
├── database/data/           # 知识库源数据（药材、方剂、疾病等）
├── 最小启动-仅主页.bat       # Windows 一键启动主页（Mock 模式，无需模型）
├── .env.example             # 后端 / 模型 / 端口环境变量示例
├── .gitignore
├── LICENSE
└── README.md
```

> 仓库只保留代码与必要的文本数据。**模型权重、依赖环境、语音样本、日志、数据库、证书、真实密钥均不随仓库分发。**

---

## 五、快速开始

### 1. 只看主页面（推荐先跑这个，无需模型、数据库）

环境要求：Node.js 20+。

**Windows**：直接双击项目根目录的 `最小启动-仅主页.bat`，脚本会自动安装前端依赖（首次）并以 Mock 模式启动，随后浏览器打开 <http://127.0.0.1:5173/>。

**命令行方式（Windows / macOS / Linux）**：

```bash
cd frontend_src
npm install
VITE_USE_MOCK=true npm run dev -- --host 127.0.0.1 --port 5173
```

打开 <http://127.0.0.1:5173/> 即可看到主页面。演示模式由 MSW 模拟全部接口，不需要启动任何 Python 服务或模型。

演示账号（Mock 模式）：`陈先生 / 123456`、`吴女士 / 123456`。

> 国内网络安装依赖较慢时，可改用镜像：
> `npm install --registry=https://registry.npmmirror.com`

### 2. 前端连接真实后端（可选）

```bash
cd frontend_src
cp .env.example .env.local
```

将 `.env.local` 中的 `VITE_USE_MOCK` 改为 `false`，按需设置 `VITE_API_TARGET`（默认 `http://127.0.0.1:5188`）与 `VITE_AI_DOCTOR_TARGET`（默认 `http://127.0.0.1:5003`），然后：

```bash
npm run dev
```

生产构建：

```bash
# 普通构建（连接真实后端）
npm run build

# 需要静态演示时，可开启 Mock
VITE_USE_MOCK=true npm run build
```

### 3. 完整后端与模型（可选，体积较大）

本仓库不包含模型权重，直接启动后端会因找不到模型文件而失败。需要完整运行时，请准备以下内容：

1. **Python 环境**：建议为每个服务单独创建虚拟环境或 conda 环境；
   - 主后端依赖见 `backend/requirements.txt`；
   - AI 问诊需 `transformers`、`torch` 等；
   - 语音服务需 `soundfile`、`torch` 等；
2. **主后端模型**（放到项目根 `models/`）：
   - `cvmp5.pth`、`cvmp300.pth`：药材识别 ConvNeXt 权重；
   - `yolo_*.pt`：药方核验 YOLO 权重（如 `yolo_mp10.pt` 等）；
   - `best.pt`：人脸检测权重；
3. **AI 问诊模型**：本地大模型目录（如 `voice/models/qwen`，或通过 `LLM_DIR` 指定）；
4. **语音模型**：TTS 参考音色与模型（`XTTS_DIR`）、STT 的 FireRedASR2 源码与模型（`FIRERED_REPO`、`FIRERED_MODEL`）；
5. **环境变量**：复制 `.env.example` 为 `.env` 并填写，不要把真实密钥提交到 Git。

服务端口一览：

| 端口 | 服务 |
|---|---|
| 5008 | 统一前端入口（HTTPS，页面 + API/WS 代理） |
| 5188 | 主后端（FastAPI，`serve.py`） |
| 5003 | AI 中医问诊服务（`ai_doctor`） |
| 8001 | 独立语音对话页（可选） |
| 8002–8005 | TTS 语音合成 |
| 8015 | STT 语音识别 |

项目根目录下的 `1-启动语音合成-8002.sh`、`2-启动语音识别-8015.sh`、`3-启动AI问诊-5003.sh`、`4-启动前端入口-5008.sh` 等是 Linux 服务器部署脚本示例，默认路径为 `/home/Data/zhijianbaicao`，部署到其他机器时请按实际目录修改。

---

## 六、环境变量

完整示例见根目录 [`.env.example`](.env.example) 与 `frontend_src/.env.example`。

| 变量 | 用途 |
|---|---|
| `AI_DOCTOR_ENGINE` | `local` 使用本地大模型；`api` 使用云端 STT / LLM / TTS |
| `VOLC_API_KEY` | 火山引擎语音服务密钥（使用云端语音时填写） |
| `DEEPSEEK_API_KEY` | DeepSeek 大模型密钥（使用云端问答或知识库生成时填写） |
| `LLM_DIR` | 本地大模型目录 |
| `ZJBC_ROOT` | 项目根目录 |
| `ZJBC_SESSION_SECRET` | 会话签名密钥，生产环境务必替换为随机长字符串 |
| `ZJBC_YOLO_CONF` | YOLO 检测置信度阈值，默认 `0.45` |
| `FRONTEND_PORT` / `ZJBC_PORT` / `AI_DOCTOR_PORT` | 各服务监听端口 |
| `AI_DOCTOR_STT` / `AI_DOCTOR_TTS` | 语音识别 / 合成服务地址 |

---

## 七、模型与数据说明

- `database/data/` 保留了知识库检索所需的文本数据（药材、方剂、疾病等）。
- `frontend_src/public/mock/` 保留了 Mock 模式所需的知识库与示例数据。
- 以下内容**不包含**在仓库中：
  - 模型权重（`*.pth`、`*.pt` 等）与本地大模型；
  - 药材图片库 `database/imgs/`（缺失时前端使用文字占位）；
  - 参考音色 `voice_ref.wav`、语音样本与运行日志；
  - SQLite 业务数据库文件（首次启动后端时自动建表生成）；
  - Python / Node 依赖环境与 HTTPS 证书。

---

## 八、开源与安全

- 仓库中已移除硬编码的第三方 API Key，统一通过环境变量读取；
- 会话密钥、数据库、证书、日志、模型权重均通过 `.gitignore` 排除；
- 若你曾使用过仓库历史版本中的密钥，请立即在对应平台作废并重新签发；
- 请勿在 Issue、截图或提交记录中上传真实患者信息、密钥或内网部署信息。

## 九、许可证

本项目基于 [MIT License](LICENSE) 开源。
