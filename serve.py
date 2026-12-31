# -*- coding: utf-8 -*-
"""智鉴百草 - 部署包装器(不改动项目源码)

做三件事:
  1) 加载原 FastAPI 应用(含 4 个 AI 模型 + 知识数据加载)
  2) 建表(SQLite)
  3) 同源伺服构建好的前端 —— 因为前端用的是"相对路径 /api + same-origin cookie",
     必须和后端同源,所以由本服务一起提供页面
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "backend"))

import app as backend                      # noqa: E402  导入即加载模型与数据
from db import create_tables               # noqa: E402
from fastapi.responses import FileResponse  # noqa: E402

DIST = ROOT / "frontend_dist"
PORT = int(os.environ.get("ZJBC_PORT", "5002"))

create_tables()
application = backend.app                   # uvicorn 的 ASGI 入口


@application.get("/{full_path:path}", include_in_schema=False)
async def spa(full_path: str):
    """前端 SPA 回退:是文件就返回文件,否则返回 index.html 交给前端路由"""
    target = DIST / full_path
    if full_path and target.is_file():
        return FileResponse(target)
    return FileResponse(DIST / "index.html")


if __name__ == "__main__":
    import uvicorn

    print(f"[智鉴百草] 服务启动: http://0.0.0.0:{PORT}", flush=True)
    uvicorn.run(application, host="0.0.0.0", port=PORT)
