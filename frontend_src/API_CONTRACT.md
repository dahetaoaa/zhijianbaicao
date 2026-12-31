# 前后端接口契约

前端只依赖本文列出的接口。字段名以当前 Flask 实现（`zhijianbaicao/app.py`）为准，后端重构时保持这些形状即可无缝切换；若要改形状，只需同步修改 `src/api/` 下对应文件。

所有失败响应统一识别以下两种形状之一：`{ "error": "..." }` 或 `{ "success": false, "message": "..." }`，HTTP 状态码建议 4xx/5xx。

## 一、现有接口（保持不变即可）

| 方法 | 路径 | 请求 | 响应 | 前端适配文件 |
|---|---|---|---|---|
| POST | `/api/classify_herb` | `multipart/form-data`，字段 `file` | `{ class_name, confidence, function, formulas[], related_imgs[] }` | `api/herbs.ts` |
| POST | `/api/classify_camera` | `{ image: dataURL }` | 同上（无 `related_imgs`） | `api/herbs.ts` |
| POST | `/api/detect_formula` | `{ image: dataURL, target_herbs: string[] }` | `{ detections: [{ class_name, confidence, bbox: [x,y,w,h] }], missing[], extra[], voice_message }` | `api/formulas.ts` |
| GET | `/api/formula/<name>` | — | `{ name, herbs[], function }` | `api/formulas.ts` |
| POST | `/api/search_formulas` | `{ disease }` | `{ disease, formulas: [{ name, function }] }` | `api/formulas.ts` |
| GET | `/api/all_formulas` | — | `{ formulas: [{ name, function }] }` | `api/formulas.ts` |
| GET | `/api/knowledge_base_data` | — | `{ success, data: { herb_to_formulas, formula_to_herbs, herb_functions, formula_functions, disease_to_formulas, herb_to_img_info } }` | `api/knowledge.ts` |
| POST | `/api/face_login` | `{ image: dataURL }` | `{ success, message, username?, confidence? }`，成功时写入 session | `api/auth.ts` |
| GET | `/api/get_reports` | 需登录 | `{ success, reports: DiagnosisReport[] }` | `api/clinic.ts` |
| GET | `/api/get_report/<id>` | 需登录 | `{ success, report: DiagnosisReport }` | `api/clinic.ts` |
| POST | `/api/save_report` | 需登录，`{ patientInfo, content, conversationHistory }` | `{ success, message, report_id }` | `api/clinic.ts` |

`bbox` 坐标基于**上传图像的像素尺寸**，前端按图像尺寸建立 viewBox 自动缩放。

`DiagnosisReport`：

```json
{
  "id": 1,
  "timestamp": "2025-12-14T07:08:02Z",
  "date": "2025年12月14日",
  "patientInfo": { "name": "", "gender": "", "age": "", "occupation": "", "mainComplaint": "" },
  "content": "<h2>…</h2>",
  "conversationHistory": [{ "id": "", "role": "ai|user|system", "content": "", "at": "ISO 时间" }]
}
```

## 二、后端需要新增的接口

单页应用不能使用表单提交加 302 跳转的 `/login`、`/register`，需要以下 JSON 接口。继续使用 Cookie session 即可，前端请求带 `credentials: same-origin`。

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| POST | `/api/auth/login` | `{ username, password }` | `{ success: true, user: { id, username, email? } }`；失败 401 `{ success:false, message }` |
| POST | `/api/auth/register` | `{ username, password, email? }` | 同上；用户名重复返回 409 |
| GET | `/api/auth/me` | — | `{ success: true, user: {…} \| null }` |
| POST | `/api/auth/logout` | — | `{ success: true }` |

注意事项：

- `/api/face_login` 成功后请同时写入 `session['user_id']`，否则人脸登录用户调用 `/api/save_report` 时会因缺少 `user_id` 报 500（现有 bug）。
- `/api/get_reports` 等需登录接口在未登录时请返回 401 JSON，而不是 302 跳转到登录页。

## 三、建议增强（前端已预留，可选）

1. **识别 Top-K**：`/api/classify_herb` 与 `/api/classify_camera` 增加 `candidates: [{ class_name, confidence }]`（前 3 名）。前端已支持渲染候选对比条，缺失时退化为只显示第一名。
2. **知识库按需加载**：`/api/knowledge_base_data` 目前一次返回约 2 MB。若后端提供 `/api/knowledge/search?q=&kind=` 与 `/api/knowledge/<kind>/<name>`，只需替换 `features/knowledge/index.ts` 中的数据获取方式。
3. **核验推流**：`/api/detect_formula` 若改为 WebSocket 推送，只需替换 `hooks/useDetectionStream.ts` 的内部实现。
4. **预诊大模型**：接入 DeepSeek 等模型时，新增 `features/diagnosis/llm.ts` 实现 `DiagnosisEngine` 接口（`start / respond / buildReport`），对话界面不需改动。建议后端接口：`POST /api/diagnosis/session`、`POST /api/diagnosis/<id>/message`、`POST /api/diagnosis/<id>/report`。
5. **药材参考图**：`herb_to_img_info` 依赖 `static/imgs/` 下 302 个药材文件夹，仓库中缺失，需向上一届索回；前端在无图时使用印章式首字符占位。
6. **处方单价**：目前单价表写在前端 `stores/prescription.ts`，建议后端提供 `/api/herbs/prices`。
