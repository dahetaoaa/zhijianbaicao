# 智鉴百草 · 前端

视语协同的中医健康智诊智验平台，前端单页应用。技术栈：Vite 8 · React 19 · TypeScript · Tailwind CSS v4 · shadcn 风格组件 · Motion · TanStack Query · React Router 7 · ECharts · react-force-graph · MSW。

## 快速开始

```bash
# 需要 Node.js 20+（本机通过 Homebrew 安装的是 Node 26）
npm install
npm run dev          # http://localhost:5173 ，默认开启演示模式（前端模拟后端）
```

演示模式下所有接口由 `src/mocks/` 中的 MSW 模拟层提供，知识库数据来自 `public/mock/knowledge.json`（由上一届的 txt 数据转换而来，见 `scripts/build-mock-data.mjs`）。演示账号：`陈先生 / 123456`、`吴女士 / 123456`。

连接真实后端：

```bash
cp .env.example .env.local
# 将 .env.local 中的 VITE_USE_MOCK 改为 false
npm run dev
```

开发服务器默认把 `/api` 与 `/static` 代理到主后端 `http://127.0.0.1:5188`，把 `/api/ai_doctor` 代理到 AI 问诊服务 `http://127.0.0.1:5003`；可用 `VITE_API_TARGET`、`VITE_AI_DOCTOR_TARGET` 覆盖，无需配置 CORS。

## 构建与部署

```bash
npm run build        # 产物在 dist/，纯静态文件
npm run preview      # 本地预览构建产物
```

部署方式任选其一：

- **Nginx**：`dist/` 作为站点根目录，`location /api { proxy_pass http://127.0.0.1:5002; }`，并对未命中的路径回落到 `index.html`（`try_files $uri /index.html`）。
- **Flask 托管**：把 `dist/` 复制到后端目录，添加一个兜底路由返回 `index.html`，静态资源通过 `static_folder` 指向 `dist/assets`。

生产环境默认关闭演示模式；若现场需要保底演示，构建时传 `VITE_USE_MOCK=true`。

## 目录结构

```
src/
  api/          接口适配层：client.ts 统一请求，types.ts 数据契约，按领域拆分的 herbs/formulas/knowledge/auth/clinic
  mocks/        MSW 模拟后端（handlers.ts 与真实接口形状一致）
  features/
    knowledge/  知识库内存索引、分类规则、图谱子图构建
    diagnosis/  预诊引擎接口（engine.ts）、剧本实现（scripted.ts）、剧本内容（scripts.ts）
  hooks/        useCamera（摄像头取帧）、useDetectionStream（核验轮询）、useSpeech（语音合成/识别）
  stores/       zustand：auth（登录态）、prescription（处方单）、health（本地健康记录）
  components/
    ui/         按钮、卡片、对话框等基础组件
    common/     页头、置信度环、印章标签、报告排版、动效
    layout/     应用壳、导航、⌘K 命令面板
  pages/        各路由页面
scripts/
  build-mock-data.mjs   将 ../zhijianbaicao/data/*.txt 转为模拟层 JSON
  shoot.mjs             用本机 Chrome 逐页截图并收集控制台错误
  flow.mjs              带假摄像头的端到端交互自检（识别 / 核验 / 登录 / 预诊 / 诊室）
```

## 与后端的边界

页面组件不直接 `fetch`，只调用 `src/api/` 中的函数。后端重构时：

1. 更新 `src/api/types.ts` 中的契约类型；
2. 调整对应领域文件里的 `normalize` 逻辑；
3. TypeScript 会把所有受影响的调用点标出。

具体接口清单与后端需要补充的内容见 [API_CONTRACT.md](./API_CONTRACT.md)。

## 自检

```bash
npx tsc -b                # 类型检查
node scripts/shoot.mjs    # 需先启动 dev server；截图输出到 /tmp/zjbc-shots
node scripts/flow.mjs     # 交互链路自检
```
