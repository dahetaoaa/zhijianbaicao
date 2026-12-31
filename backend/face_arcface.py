"""ArcFace 人脸特征提取（本地离线推理：RetinaFace 检测 + IR50 ArcFace 编码）。

模型目录：models/arcface/
  - cv_ir50_face-recognition_arcface      512 维人脸特征（L2 归一化）
  - cv_resnet50_face-detection_retinaface 人脸检测与五点关键点（用于对齐）
"""
from __future__ import annotations

import os
import tempfile
import threading
from pathlib import Path
from typing import List, Optional

import numpy as np

os.environ.setdefault('MODELSCOPE_CACHE', '/tmp/modelscope_cache')

ROOT = Path(__file__).resolve().parent.parent
BASE_DIR = ROOT / 'models' / 'arcface'
ARCFACE_DIR = BASE_DIR / 'cv_ir50_face-recognition_arcface'
RETINA_DIR = BASE_DIR / 'cv_resnet50_face-detection_retinaface'

_pipeline = None
_lock = threading.Lock()
_load_error: Optional[str] = None


def available() -> bool:
    """ArcFace 与 RetinaFace 模型文件是否已部署。"""
    return (ARCFACE_DIR / 'pytorch_model.pt').is_file() and (RETINA_DIR / 'pytorch_model.pt').is_file()


def _get_pipeline():
    global _pipeline, _load_error
    if _pipeline is not None:
        return _pipeline
    with _lock:
        if _pipeline is None:
            try:
                from modelscope.pipelines import pipeline
                from modelscope.utils.constant import Tasks

                rec = pipeline(Tasks.face_recognition, model=str(ARCFACE_DIR), use_det=False)
                rec.face_detection = pipeline(Tasks.face_detection, model=str(RETINA_DIR))
                rec.use_det = True
                _pipeline = rec
                _load_error = None
            except Exception as e:  # 模型加载失败时记录原因，调用方返回友好提示
                _load_error = f'{type(e).__name__}: {e}'
                raise
    return _pipeline


def warmup() -> None:
    """后台预热模型，避免首次绑定/登录等待加载。"""
    if not available():
        return
    try:
        _get_pipeline()
    except Exception:
        pass


def status() -> dict:
    return {'available': available(), 'loaded': _pipeline is not None, 'error': _load_error}


def extract_embedding(image_bytes: bytes) -> Optional[List[float]]:
    """从图片字节中提取最大人脸的 512 维 ArcFace 特征（L2 归一化）。

    未检测到人脸时返回 None。
    """
    if not available() or not image_bytes:
        return None
    rec = _get_pipeline()
    path = None
    try:
        fd, path = tempfile.mkstemp(suffix='.jpg')
        with os.fdopen(fd, 'wb') as f:
            f.write(image_bytes)
        result = rec(path)
        emb = result.get('img_embedding') if isinstance(result, dict) else None
        if emb is None:
            return None
        vec = np.asarray(emb, dtype=np.float32).reshape(-1)[:512]
        norm = float(np.linalg.norm(vec))
        if vec.size == 0 or norm < 1e-8:
            return None
        return (vec / norm).astype(float).tolist()
    finally:
        if path:
            try:
                os.unlink(path)
            except OSError:
                pass


def cosine(a: List[float], b: List[float]) -> float:
    """两个 L2 归一化特征的余弦相似度。"""
    return float(np.dot(np.asarray(a, dtype=np.float32), np.asarray(b, dtype=np.float32)))
