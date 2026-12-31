# -*- coding: utf-8 -*-
"""智鉴百草 —— 前端访问服务(5008, HTTPS)

为什么需要它:
    1. 前端要调用麦克风,浏览器只在"安全上下文"下放开权限 —— 必须是 https
       (证书默认放在项目根 certs/ 目录,也可用 TLS_CERT / TLS_KEY 环境变量指定)
    2. 前端所有请求走同源相对路径 /api/*,需要把两类后端聚合成一个入口:
         /api/ai_doctor/*  -> AI 中医问诊服务  http://127.0.0.1:5003  (去掉 /api 前缀)
         其余 /api/*       -> 大项目后端       http://127.0.0.1:5188
    3. 语音问诊用 WebSocket(/api/ai_doctor/voice_ws)需要做 WS 桥接

启动:
    conda activate zjbc
    python frontend_server.py            # 默认 0.0.0.0:5008
"""
from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path

import httpx
import uvicorn
import websockets
from fastapi import FastAPI, Request, WebSocket
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("frontend")

ROOT = Path(__file__).resolve().parent
DIST = Path(os.environ.get("FRONTEND_DIST", str(ROOT / "frontend_dist")))
BACKEND = os.environ.get("ZJBC_BACKEND", "http://127.0.0.1:5188")
AI_DOCTOR = os.environ.get("AI_DOCTOR_BACKEND", "http://127.0.0.1:5003")
AI_WS = AI_DOCTOR.replace("https://", "wss://").replace("http://", "ws://")
PORT = int(os.environ.get("FRONTEND_PORT", "5008"))
CERT = os.environ.get("TLS_CERT", str(ROOT / "certs" / "server.crt"))
KEY = os.environ.get("TLS_KEY", str(ROOT / "certs" / "server.key"))

# 代理时不能透传的逐跳头
HOP_BY_HOP = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailers", "transfer-encoding", "upgrade",
}

def _no_cache(resp) -> object:
    """index.html 与首页禁止缓存:否则前端更新后浏览器还在用旧 JS"""
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    resp.headers["Expires"] = "0"
    return resp


app = FastAPI(title="智鉴百草 · 前端访问服务")
client = httpx.AsyncClient(timeout=httpx.Timeout(600.0, connect=10.0), follow_redirects=False)


def _upstream(path: str) -> tuple[str, str]:
    """/api/xxx -> (上游基地址, 上游路径)"""
    if path == "/api/ai_doctor/health":               # 健康检查直达问诊服务
        return AI_DOCTOR, "/health"
    if path.startswith("/api/ai_doctor"):
        return AI_DOCTOR, path[len("/api"):]          # /api/ai_doctor/... -> /ai_doctor/...
    return BACKEND, path                              # /api/... 原样转发


# ----------------------------------------------------------------------
# HTTP 反向代理(含 SSE 流式)
# ----------------------------------------------------------------------
@app.api_route("/api/{path:path}",
               methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
@app.api_route("/static/{path:path}",
               methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
async def api_proxy(request: Request, path: str):
    # /static/* 与 /api/* 都转发到大项目后端(图片等静态资源由后端提供)
    full = request.url.path
    base, upstream_path = _upstream(full)
    url = base + upstream_path
    if request.url.query:
        url += "?" + request.url.query

    headers = {k: v for k, v in request.headers.items() if k.lower() not in HOP_BY_HOP}
    headers.pop("host", None)
    body = await request.body()

    if request.method == "OPTIONS":                    # 预检直接放行
        return Response(status_code=204)

    try:
        req = client.build_request(request.method, url, headers=headers, content=body)
        resp = await client.send(req, stream=True)
    except Exception as e:
        logger.warning("代理失败 %s %s: %s: %s", request.method, url, type(e).__name__, e)
        return Response(content=f'{{"detail":"上游服务不可用: {type(e).__name__}"}}',
                        status_code=502, media_type="application/json")

    out_headers = {k: v for k, v in resp.headers.items() if k.lower() not in HOP_BY_HOP}
    media_type = resp.headers.get("content-type")

    async def stream_body():
        try:
            async for chunk in resp.aiter_raw():
                yield chunk
        finally:
            await resp.aclose()

    return StreamingResponse(stream_body(), status_code=resp.status_code,
                             headers=out_headers, media_type=media_type)


# ----------------------------------------------------------------------
# 语音问诊 WebSocket 桥接
# ----------------------------------------------------------------------
@app.websocket("/api/ai_doctor/voice_ws")
async def voice_ws_bridge(ws: WebSocket):
    qs = ws.scope.get("query_string", b"").decode()
    await ws.accept()
    uri = f"{AI_WS}/ai_doctor/voice_ws" + (f"?{qs}" if qs else "")
    logger.info("WS 桥接建立 -> %s", uri)

    try:
        async with websockets.connect(uri, max_size=None, ping_interval=None,
                                      close_timeout=5) as up:
            async def browser_to_upstream() -> None:
                while True:
                    msg = await ws.receive()
                    if msg.get("type") == "websocket.disconnect":
                        return
                    if msg.get("bytes") is not None:
                        await up.send(msg["bytes"])
                    elif msg.get("text") is not None:
                        await up.send(msg["text"])

            async def upstream_to_browser() -> None:
                async for m in up:
                    if isinstance(m, (bytes, bytearray)):
                        await ws.send_bytes(bytes(m))
                    else:
                        await ws.send_text(m)

            tasks = [asyncio.create_task(browser_to_upstream()),
                     asyncio.create_task(upstream_to_browser())]
            done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for p in pending:
                p.cancel()
    except Exception as e:
        logger.info("WS 桥接结束: %s: %s", type(e).__name__, e)
    finally:
        try:
            await ws.close()
        except Exception:
            pass
        logger.info("WS 桥接关闭")


# ----------------------------------------------------------------------
# 静态文件 + SPA 回退
# ----------------------------------------------------------------------
if (DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(DIST / "assets")), name="assets")


@app.get("/{full_path:path}", include_in_schema=False)
async def spa(full_path: str):
    if full_path.startswith("api/"):
        return Response(status_code=404)
    target = (DIST / full_path).resolve()
    if full_path and target.is_file() and str(target).startswith(str(DIST.resolve())):
        # 带 hash 的静态资源可长缓存;html 一律不缓存(否则前端更新后仍用旧 JS)
        if target.suffix.lower() == ".html":
            return _no_cache(FileResponse(str(target)))
        return FileResponse(str(target))
    # 子站点目录(如 /doctor/ /rx/):有 index.html 就直接当静态站点用,
    # 否则会落到 SPA 的 404 页("此页无草可寻")
    idx = target / "index.html"
    if full_path and target.is_dir() and idx.is_file() \
            and str(target).startswith(str(DIST.resolve())):
        return _no_cache(FileResponse(str(idx)))
    index = DIST / "index.html"
    if not index.exists():
        return Response(f"前端未构建: {DIST} 不存在 index.html", status_code=503)
    return _no_cache(FileResponse(str(index)))


@app.get("/healthz", include_in_schema=False)
def healthz():
    return {"status": "ok", "dist": str(DIST), "backend": BACKEND, "ai_doctor": AI_DOCTOR}


if __name__ == "__main__":
    logger.info("前端服务: https://0.0.0.0:%s  静态目录=%s", PORT, DIST)
    logger.info("  /api/ai_doctor/* -> %s", AI_DOCTOR)
    logger.info("  /api/*           -> %s", BACKEND)
    uvicorn.run(app, host="0.0.0.0", port=PORT,
                ssl_certfile=CERT if Path(CERT).exists() else None,
                ssl_keyfile=KEY if Path(KEY).exists() else None,
                timeout_keep_alive=120)
