import torch
import torchvision.transforms as transforms
from PIL import Image
import cv2
import numpy as np
import torchvision
from ultralytics import YOLO
import os

# 项目根目录（智鉴百草—省赛/）
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, 'database', 'data')
MODELS_DIR = os.path.join(BASE_DIR, 'models')

# Camera detection: reject weak scores and suppress near-identical boxes across classes.
YOLO_CONF_THRESHOLD = float(os.environ.get('ZJBC_YOLO_CONF', '0.45'))
if not 0 < YOLO_CONF_THRESHOLD < 1:
    raise ValueError('ZJBC_YOLO_CONF must be between 0 and 1')

with open(os.path.join(DATA_DIR, '10.txt'), 'r', encoding='utf-8') as f:
    class_names = [line.strip() for line in f.readlines()]

HERB_LABEL_MAP = {
    'bs': '白芍',
    'gc': '甘草',
    'gq': '枸杞',
    'hq': '黄芪',
    'sdh': '熟地黄',
}


def resolve_herb_name(raw_name):
    key = str(raw_name).strip()
    return HERB_LABEL_MAP.get(key.lower(), key)


# 加载模型
def load_models():
    models = {}

    # 加载ConvNeXt模型（可选：缺失权重时跳过，不阻塞启动）
    cvmp5_path = os.path.join(MODELS_DIR, 'cvmp5.pth')
    if os.path.isfile(cvmp5_path):
        convnext_model = torchvision.models.convnext_tiny(weights=None, num_classes=5)
        w = torch.load(cvmp5_path, map_location='cpu', weights_only=False)
        convnext_model.load_state_dict(w['model'])
        convnext_model.eval()
        models['convnext5'] = convnext_model
    else:
        print(f"未找到 {cvmp5_path}，跳过 convnext5 加载", flush=True)
        models['convnext5'] = None

    cvmp300_path = os.path.join(MODELS_DIR, 'cvmp300.pth')
    if os.path.isfile(cvmp300_path):
        convnext_model = torchvision.models.convnext_tiny(weights=None, num_classes=300)
        w = torch.load(cvmp300_path, map_location='cpu', weights_only=False)
        convnext_model.load_state_dict(w['model'])
        convnext_model.eval()
        models['convnext300'] = convnext_model
    else:
        print(f"未找到 {cvmp300_path}，跳过 convnext300 加载", flush=True)
        models['convnext300'] = None

    # 优先加载环境变量指定权重，否则优先加载 12 类饮片权重 yolo_mp10.pt
    configured_yolo = os.environ.get('ZJBC_YOLO_WEIGHTS')
    if configured_yolo:
        yolo_path = configured_yolo if os.path.isabs(configured_yolo) else os.path.join(MODELS_DIR, configured_yolo)
    else:
        candidates = [
            'yolo_herb_best.pt',
            'yolo_mp10_huangqi_sparse_20261014.pt',
            'yolo_mp10_gancao_merged_20261014.pt',
            'yolo_mp10_verified_20261014.pt',
            'yolo_mp10_reviewed_r5_20261013.pt',
            'yolo_mp10.pt',
            'best_1_.pt',
        ]
        yolo_path = next((os.path.join(MODELS_DIR, name) for name in candidates
                          if os.path.isfile(os.path.join(MODELS_DIR, name))), None)
    if not yolo_path or not os.path.isfile(yolo_path):
        raise FileNotFoundError(f"中草药识别 YOLO 权重不存在: {yolo_path}")
    print(f"中草药识别 YOLO 模型: {yolo_path}", flush=True)
    yolo_model = YOLO(yolo_path)
    yolo_model.eval()
    models['yolo'] = yolo_model

    face_path = os.path.join(MODELS_DIR, 'best.pt')
    if os.path.isfile(face_path):
        face_model = YOLO(face_path)
        face_model.eval()
        models['yoloface'] = face_model
    else:
        print(f"未找到 {face_path}，跳过人脸模型加载", flush=True)
        models['yoloface'] = None

    return models

# 图像预处理
def preprocess_image(image):
    transform = transforms.Compose([
        transforms.Resize((224, 224)),
        transforms.ToTensor(),
        transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225])
    ])
    return transform(image).unsqueeze(0)

# 预测中草药
def predict_herb(model, image, class_names):
    input_tensor = preprocess_image(image)
    
    with torch.no_grad():
        output = model(input_tensor)
        probabilities = torch.nn.functional.softmax(output[0], dim=0)
        predicted_class = torch.argmax(probabilities).item()
        confidence = probabilities[predicted_class].item()
    
    return {
        'class_id': predicted_class,
        'class_name': class_names[predicted_class],
        'confidence': confidence
    }

# 预测方剂
def predict_formula(model, image):
    try:
        # 使用YOLO模型进行检测
        results = model(image, conf=YOLO_CONF_THRESHOLD, iou=0.65, agnostic_nms=True)
        detection_results = []
        
        # 检查results是否有效
        if not results or len(results) == 0:
            print("未检测到任何结果")
            return detection_results
            
        for result in results:
            boxes = result.boxes  # Boxes object for bounding box outputs
            
            if boxes is not None and len(boxes) > 0:
                # 获取检测到的每个对象的信息
                for i in range(len(boxes)):
                    try:
                        # 获取类别索引
                        cls_index = int(boxes.cls[i].item())
                        # 获取置信度
                        confidence = boxes.conf[i].item()
                        
                        # 过滤低置信度的检测结果
                        if confidence < YOLO_CONF_THRESHOLD:
                            continue

                        # YOLO默认返回xyxy格式
                        x1, y1, x2, y2 = boxes.xyxy[i].tolist()
                        x , y = x1 , y1
                        w , h = x2 - x1 , y2 - y1

                        # 根据模型内置类别名获取并映射为中文药材名
                        if cls_index in model.names:
                            class_name = resolve_herb_name(model.names[cls_index])
                        elif cls_index >= 0 and cls_index < len(class_names):
                            class_name = class_names[cls_index]
                        else:
                            class_name = f"未知类别_{cls_index}"
                            print(f"警告: 检测到未知类别索引 {cls_index}")
                        
                        detection_results.append({
                            'class_name': class_name,
                            'confidence': round(confidence, 4),
                            'bbox':[round(coord, 2) for coord in [x, y, w, h]]
                        })
                    except Exception as e:
                        print(f"处理检测框时出错: {e}")
            else:
                print("未检测到任何目标")
        
        print(f"成功检测到 {len(detection_results)} 个目标")
        return detection_results
    except Exception as e:
        print(f"预测过程中发生错误: {e}")
        # 返回空列表而不是抛出异常，以避免服务器崩溃
        return []

# 人脸识别函数
def predict_face(model, image):
    try:
        # 使用YOLO模型检测人脸
        results = model(image)
        
        # 初始化识别结果
        face_results = {
            'faces': [],
            'recognized_user_index': None,
            'confidence': 0.0
        }
        
        # 处理检测结果
        for result in results:
            boxes = result.boxes  # Boxes object for bounding box outputs
            
            if boxes is not None and len(boxes) > 0:
                # 获取检测到的每个对象的信息
                for i in range(len(boxes)):
                    try:
                        # 获取类别索引
                        cls_index = int(boxes.cls[i].item())
                        # 获取置信度
                        confidence = boxes.conf[i].item()
                        
                        # 过滤低置信度的检测结果
                        if confidence < 0.3:
                            continue
                        
                        # YOLO默认返回xyxy格式
                        x1, y1, x2, y2 = boxes.xyxy[i].tolist()
                        
                        # 计算宽度和高度
                        w, h = x2 - x1, y2 - y1
                        
                        # 添加人脸信息到结果
                        face_results['faces'].append({
                            'bbox': [round(coord, 2) for coord in [x1, y1, w, h]],
                            'confidence': confidence,
                            'class_index': cls_index
                        })
                        
                        # 第一个检测到的人脸是要识别的用户，选择置信度最高的人脸
                        if confidence > face_results['confidence']:
                            face_results['recognized_user_index'] = cls_index
                            face_results['confidence'] = confidence
                            
                    except Exception as e:
                        print(f"处理人脸检测结果时出错: {e}")
        
        print(f"成功检测到 {len(face_results['faces'])} 张人脸")
        if face_results['recognized_user_index'] is not None:
            print(f"识别到用户索引: {face_results['recognized_user_index']}, 置信度: {face_results['confidence']:.4f}")
        return face_results
    except Exception as e:
        print(f"人脸识别过程中发生错误: {e}")
        # 返回空结果而不是抛出异常，以避免服务器崩溃
        return {
            'faces': [],
            'recognized_user_index': None,
            'confidence': 0.0
        }
