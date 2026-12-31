"""Three camera recognition modes, independent of prescription verification.

After approval, this router can be mounted in backend/app.py with its existing
ConvNeXt/YOLO instances. The preview uses independent CPU instances.
"""
from __future__ import annotations

import base64
import csv
import io
import os
import threading
import time
from pathlib import Path
from typing import Literal
from urllib.parse import quote

import numpy as np
import torch
from fastapi import APIRouter, HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field
from torch import nn
from torchvision import models, transforms
from torchvision.transforms import InterpolationMode, v2
from ultralytics import YOLO

from load_model import resolve_herb_name

PARTS = (('LEAF', '叶'), ('ROOT', '根'), ('FLOWER', '花'), ('SEED', '种子'),
         ('FRUIT', '果实'), ('PROCESSED', '加工品'), ('STEM', '茎'))
MEAN, STD = (.485, .456, .406), (.229, .224, .225)


class PlantPartsModel(nn.Module):
    """Exact linear dual-head architecture from the supplied training code."""
    def __init__(self, species_count: int, dropout: float):
        super().__init__()
        backbone = models.convnext_tiny(weights=None)
        features = backbone.classifier[-1].in_features
        self.features = backbone.features
        self.avgpool = backbone.avgpool
        self.norm = backbone.classifier[0]
        self.dropout = nn.Dropout(dropout)
        self.species_head = nn.Linear(features, species_count)
        self.part_head = nn.Linear(features, len(PARTS))

    def forward(self, image):
        value = self.dropout(self.norm(self.avgpool(self.features(image))).flatten(1))
        return self.species_head(value), self.part_head(value)


class CameraFrame(BaseModel):
    mode: Literal['live', 'image', 'herb']
    image: str = Field(min_length=24, max_length=6_000_000)


class RecognitionService:
    def __init__(self, project_root: Path, existing_models=None):
        self.root = Path(project_root)
        self.models = existing_models if existing_models is not None else {}
        self.lock = threading.Lock()
        self.live_names = [line.strip() for line in (self.root / 'database/data/5.txt').read_text(encoding='utf-8').splitlines() if line.strip()]
        self.herb300_names = [line.strip() for line in (self.root / 'database/data/300.txt').read_text(encoding='utf-8').splitlines() if line.strip()]
        self.live_transform = transforms.Compose([
            transforms.Resize((224, 224)), transforms.ToTensor(),
            transforms.Normalize(mean=MEAN, std=STD),
        ])
        self.gallery = self._gallery_index()
        self.image_model = None

    def _gallery_index(self):
        """Use the project's existing class-name mapping; never invent matches."""
        names = (self.root / 'database/data/300.txt').read_text().splitlines()
        result = {}
        for folder in sorted((self.root / 'database/imgs').iterdir()):
            if not folder.is_dir() or not folder.name[:3].isdigit():
                continue
            index = int(folder.name[:3]) - 1
            if not 0 <= index < len(names):
                continue
            photos = [f for f in sorted(folder.iterdir()) if f.is_file()
                      and f.suffix.lower() in {'.jpg', '.jpeg', '.png', '.webp'}]
            result[names[index]] = ['/static/imgs/' + quote(f'{folder.name}/{f.name}')
                                    for f in photos[:3]]
        return result

    def _live_model(self):
        if 'convnext5' not in self.models:
            model = models.convnext_tiny(weights=None, num_classes=len(self.live_names))
            checkpoint = torch.load(self.root / 'models/cvmp5.pth', map_location='cpu', weights_only=False)
            model.load_state_dict(checkpoint['model'], strict=True)
            self.models['convnext5'] = model.eval()
        return self.models['convnext5']

    def _image_model(self):
        if self.image_model is None:
            checkpoint_path = Path(os.environ.get(
                'ZJBC_PLANT_PARTS_WEIGHTS', str(self.root / 'models/hf3rot180.pt')
            )).resolve()
            checkpoint = torch.load(checkpoint_path, map_location='cpu', weights_only=True)
            config = checkpoint['config']
            if config['model'] != 'convnext_tiny' or config['task'] != 'multitask':
                raise ValueError('图片识别权重不是预期的 ConvNeXt Tiny 双任务模型')
            count = checkpoint['model']['species_head.weight'].shape[0]
            with Path(__file__).with_name('plant_species.csv').open(encoding='utf-8-sig') as file:
                self.species = {int(row['class_id']): row for row in csv.DictReader(file)}
            if not set(self.species).issubset(set(range(count))) or count < len(self.species):
                raise ValueError('植物类别文件与权重的输出维度不一致')
            model = PlantPartsModel(count, config['dropout'])
            model.load_state_dict(checkpoint['model'], strict=True)
            self.part_thresholds = config['thresholds']
            size = config['image_size']
            self.image_transform = v2.Compose([
                v2.ToImage(),
                v2.Resize(config.get('val_resize_size') or round(size / .875),
                          interpolation=InterpolationMode(config['interpolation']), antialias=True),
                v2.CenterCrop((size, size)), v2.ToDtype(torch.float32, scale=True),
                v2.Normalize(mean=MEAN, std=STD),
            ])
            self.image_model = model.eval()
            self.image_checkpoint_path = checkpoint_path
            print(f'图片识别权重: {checkpoint_path} '
                  f'(epoch={checkpoint.get("epoch")}, species={count}, parts={len(PARTS)})',
                  flush=True)
        return self.image_model

    def _convnext300_model(self):
        if 'convnext300' not in self.models or self.models['convnext300'] is None:
            cvmp300_path = self.root / 'models/cvmp300.pth'
            if not cvmp300_path.is_file():
                return None
            model = models.convnext_tiny(weights=None, num_classes=len(self.herb300_names))
            checkpoint = torch.load(cvmp300_path, map_location='cpu', weights_only=False)
            model.load_state_dict(checkpoint['model'], strict=True)
            self.models['convnext300'] = model.eval()
        return self.models['convnext300']

    def _herb_model(self):
        if 'yolo' not in self.models or self.models['yolo'] is None:
            configured = os.environ.get('ZJBC_YOLO_WEIGHTS')
            candidates = [configured] if configured else [
                'yolo_herb_best.pt',
                'yolo_mp10_huangqi_sparse_20261014.pt',
                'yolo_mp10_gancao_merged_20261014.pt',
                'yolo_mp10_verified_20261014.pt',
                'yolo_mp10_reviewed_r5_20261013.pt',
                'yolo_mp10.pt',
                'best_1_.pt',
            ]
            path = next((self.root / 'models' / name for name in candidates
                         if (self.root / 'models' / name).is_file()), None)
            if path is None:
                raise FileNotFoundError('未找到项目内的药材检测权重')
            model = YOLO(path)
            self.models['yolo'] = model
        return self.models['yolo']

    def recognize(self, frame: CameraFrame):
        if not self.lock.acquire(blocking=False):
            raise HTTPException(429, '上一帧仍在识别，请稍后重试')
        started = time.perf_counter()
        try:
            try:
                header, encoded = frame.image.split(',', 1)
                if not header.startswith('data:image/') or not header.endswith(';base64'):
                    raise ValueError('图片格式错误')
                data = base64.b64decode(encoded, validate=True)
                with Image.open(io.BytesIO(data)) as source:
                    if source.width * source.height > 16_000_000:
                        raise ValueError('图片尺寸过大')
                    image = ImageOps.exif_transpose(source).convert('RGB')
            except (ValueError, UnidentifiedImageError, OSError) as error:
                raise HTTPException(400, '无法读取摄像头图片') from error

            def _run_herb_yolo():
                model = self._herb_model()
                confidence = float(os.environ.get('ZJBC_YOLO_CONF', '.45'))
                prediction = model(np.asarray(image)[:, :, ::-1].copy(),
                                   conf=confidence, iou=.65, agnostic_nms=True, verbose=False)[0]
                best = {}
                detections = []
                boxes = prediction.boxes
                if boxes is not None and len(boxes) > 0:
                    for i in range(len(boxes)):
                        name = resolve_herb_name(model.names[int(boxes.cls[i].item())])
                        score = float(boxes.conf[i].item())
                        x1, y1, x2, y2 = boxes.xyxy[i].tolist()
                        detections.append(dict(
                            name=name,
                            confidence=round(score, 4),
                            bbox=[round(x1, 2), round(y1, 2), round(x2 - x1, 2), round(y2 - y1, 2)],
                        ))
                        if score > best.get(name, 0):
                            best[name] = score
                detections.sort(key=lambda d: -d['confidence'])
                items = [dict(name=name, confidence=best[name], parts=[],
                              images=self.gallery.get(name, [])) for name in sorted(best, key=lambda n: -best[n])]
                return items, detections

            detections = []
            with torch.inference_mode():
                if frame.mode == 'live' and self.models.get('convnext5') is not None:
                    model = self._live_model()
                    tensor = self.live_transform(image).unsqueeze(0).to(next(model.parameters()).device)
                    scores = model(tensor)[0].softmax(-1)
                    confidence, index = scores.max(0)
                    confidence, index = float(confidence), int(index)
                    name = self.live_names[index]
                    # Strictly greater than 75%; weak names/scores never reach the UI.
                    items = [dict(name=name, confidence=confidence,
                                  category='蕨类植物' if name == '肾蕨' else '草本植物',
                                  parts=[], images=[])] if confidence > .75 else []
                elif frame.mode == 'image' and Path(os.environ.get(
                    'ZJBC_PLANT_PARTS_WEIGHTS', str(self.root / 'models/hf3rot180.pt')
                )).is_file():
                    model = self._image_model()
                    species_logits, part_logits = model(self.image_transform(image).unsqueeze(0))
                    confidence, index = species_logits[0].softmax(-1).max(0)
                    confidence, idx = float(confidence), int(index)
                    threshold = float(os.environ.get('ZJBC_PLANT_PARTS_CONF', '.25'))
                    plant = self.species.get(idx)
                    if plant is not None and confidence >= threshold:
                        scores = part_logits[0].sigmoid().tolist()
                        parts = [dict(code=code, name=name, confidence=scores[i])
                                 for i, (code, name) in enumerate(PARTS)
                                 if scores[i] >= self.part_thresholds[i]]
                        items = [dict(name=plant['chinese_name'], scientific_name=plant['std_name'],
                                      confidence=confidence, parts=parts, images=[])]
                    else:
                        items = []
                elif frame.mode == 'image' and self._convnext300_model() is not None:
                    model = self._convnext300_model()
                    tensor = self.live_transform(image).unsqueeze(0).to(next(model.parameters()).device)
                    scores = model(tensor)[0].softmax(-1)
                    confidence, index = scores.max(0)
                    confidence, index = float(confidence), int(index)
                    threshold = float(os.environ.get('ZJBC_IMAGE_CONF', '.35'))
                    name = self.herb300_names[index]
                    items = [dict(name=name, category='中草药植物', confidence=confidence,
                                  parts=[], images=self.gallery.get(name, []))] if confidence >= threshold else []
                else:
                    items, detections = _run_herb_yolo()
            return dict(mode=frame.mode, items=items, detections=detections,
                        frame_size=dict(w=image.width, h=image.height),
                        latency_ms=round((time.perf_counter() - started) * 1000))
        finally:
            self.lock.release()


def create_recognition_router(service: RecognitionService):
    router = APIRouter()

    @router.post('/api/recognize/frame', tags=['识别'])
    def recognize_frame(frame: CameraFrame):
        return service.recognize(frame)

    return router
