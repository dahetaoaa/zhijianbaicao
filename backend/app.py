from fastapi import FastAPI, Request, HTTPException, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel
from typing import Optional, List
from werkzeug.security import generate_password_hash, check_password_hash
import os
import re
import json
import base64
import threading
from io import BytesIO
from PIL import Image
import cv2
import numpy as np
from load_model import load_models, predict_herb, predict_formula, predict_face
from db import create_tables, get_db, User, PreDiagnosisReport
import face_arcface

app = FastAPI(
    title="智鉴百草 API",
    description="视语协同的中医健康智诊智验平台",
    version="1.0.0",
    openapi_tags=[
        {"name": "认证", "description": "用户登录、注册、鉴权"},
        {"name": "识别", "description": "药材识别、摄像头识别"},
        {"name": "核验", "description": "药方核验、检测"},
        {"name": "药方", "description": "药方查询、搜索"},
        {"name": "知识库", "description": "知识库数据、疾病、功能分类"},
        {"name": "诊室", "description": "预诊报告管理"},
    ]
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Session
from starlette.middleware.sessions import SessionMiddleware
app.add_middleware(SessionMiddleware, secret_key=os.environ.get('ZJBC_SESSION_SECRET', 'dev-only-change-me'))

# 路径配置
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, 'database', 'data')
IMGS_DIR = os.path.join(BASE_DIR, 'database', 'imgs')

# --- Pydantic 模型 ---

class LoginRequest(BaseModel):
    name: str             # 姓名
    phone: str            # 手机号

class RegisterRequest(BaseModel):
    name: str             # 姓名
    phone: str            # 手机号

class ProfileRequest(BaseModel):
    """注册后补充的用户资料"""
    age: Optional[str] = None
    height: Optional[str] = None
    weight: Optional[str] = None
    occupation: Optional[str] = None

class FaceLoginRequest(BaseModel):
    image: str

class ClassifyCameraRequest(BaseModel):
    image: str

class DetectFormulaRequest(BaseModel):
    image: str
    target_herbs: List[str]

class SearchFormulasRequest(BaseModel):
    disease: str

class PatientInfo(BaseModel):
    name: str = ""
    gender: str = ""
    age: str = ""
    occupation: str = ""
    mainComplaint: str = ""

class ChatMessage(BaseModel):
    id: str
    role: str
    content: str
    at: str

class SaveReportRequest(BaseModel):
    patientInfo: PatientInfo
    content: str
    conversationHistory: List[ChatMessage]

# --- 工具函数 ---

def get_current_user(request: Request):
    username = request.session.get('username')
    if not username:
        raise HTTPException(status_code=401, detail={'success': False, 'message': '未登录'})
    return username

def get_current_user_id(request: Request):
    return request.session.get('user_id')

# --- 加载模型和数据 ---

models = load_models()

# ArcFace 人脸模型后台预热（不阻塞服务启动）
if face_arcface.available():
    threading.Thread(target=face_arcface.warmup, daemon=True).start()

# Three camera modes: live plants, plant pictures/parts, and herbal materials.
from recognition_modes import RecognitionService, create_recognition_router
recognition_service = RecognitionService(BASE_DIR, existing_models=models)
app.include_router(create_recognition_router(recognition_service))

class_names5 = []
with open(os.path.join(DATA_DIR, '5.txt'), 'r', encoding='utf-8') as f:
    class_names5 = [line.strip() for line in f.readlines()]

class_names300 = []
with open(os.path.join(DATA_DIR, '300.txt'), 'r', encoding='utf-8') as f:
    class_names300 = [line.strip() for line in f.readlines()]

face_names = []
with open(os.path.join(DATA_DIR, 'face_names.txt'), 'r', encoding='utf-8') as f:
    face_names = [line.strip() for line in f.readlines()]

id_to_name = os.listdir(IMGS_DIR)
id_to_name = {int(name[:3])-1: name for name in id_to_name if name[:3].isdigit()}

herb_to_formulas = {}
with open(os.path.join(DATA_DIR, 'yao2yf.txt'), 'r', encoding='utf-8') as f:
    for line in f.readlines():
        parts = line.strip().split('\t')
        if len(parts) >= 2:
            herb_to_formulas[parts[0]] = [formula.strip() for formula in parts[1].split(',')]

herb_functions = {}
with open(os.path.join(DATA_DIR, 'yaocmpd.txt'), 'r', encoding='utf-8') as f:
    for line in f.readlines():
        parts = line.strip().split('\t')
        if len(parts) >= 2:
            herb_functions[parts[0]] = parts[1]

formula_functions = {}
with open(os.path.join(DATA_DIR, 'yaoD.txt'), 'r', encoding='utf-8') as f:
    for line in f.readlines():
        parts = line.strip().split('\t')
        if len(parts) >= 2:
            formula_functions[parts[0]] = parts[1]

disease_to_formulas = {}
formula_to_herbs = {}
with open(os.path.join(DATA_DIR, 'yaoAna_new_names.txt'), 'r', encoding='utf-8') as f:
    for line in f.readlines():
        parts = line.strip().split('\t')
        if len(parts) >= 2:
            formula_to_herbs[parts[0]] = [herb.strip() for herb in parts[1].split(',')]

with open(os.path.join(DATA_DIR, 'disease_formulas.txt'), 'r', encoding='utf-8') as f:
    for line in f.readlines():
        parts = line.strip().split('\t')
        if len(parts) >= 2:
            disease_to_formulas[parts[0]] = parts[1].split(',')

# 病症详情（简介/症状/病因病机/常见分型/调理思路/说明），供知识库病症详情页使用
disease_detail = {}
_detail_path = os.path.join(DATA_DIR, 'disease_detail.txt')
if os.path.isfile(_detail_path):
    with open(_detail_path, 'r', encoding='utf-8') as f:
        for line in f.readlines():
            cols = [p.strip() for p in line.rstrip('\n').split('\t')]
            if cols and cols[0]:
                cols += [''] * (7 - len(cols))
                disease_detail[cols[0]] = {
                    'intro': cols[1], 'symptoms': cols[2], 'causes': cols[3],
                    'types': cols[4], 'care': cols[5], 'note': cols[6],
                }


def _user_dict(u):
    """统一的用户信息返回(含新增资料字段)"""
    return {'id': u.id, 'username': u.username, 'email': u.email or '',
            'phone': u.phone or '', 'age': u.age or '', 'height': u.height or '',
            'weight': u.weight or '', 'occupation': u.occupation or '',
            'has_face': bool(u.face_embedding)}

# --- 鉴权 API ---

@ app.post(f'/api/auth/login', tags=['认证'])
async def login(data: LoginRequest, request: Request):
    """登录:只需注册时的 姓名 + 手机号"""
    db = next(get_db())
    user = db.query(User).filter(User.username == data.name.strip(),
                                 User.phone == data.phone.strip()).first()
    if user:
        request.session['username'] = user.username
        request.session['user_id'] = user.id
        return {'success': True, 'user': _user_dict(user)}
    raise HTTPException(status_code=401, detail={'success': False, 'message': '姓名或手机号不正确'})

@ app.post(f'/api/auth/register', tags=['认证'])
async def register(data: RegisterRequest, request: Request):
    """注册:只需 姓名 + 手机号,无需密码/验证码"""
    name = data.name.strip()
    phone = data.phone.strip()
    if not name or not phone:
        raise HTTPException(status_code=400, detail={'success': False, 'message': '姓名和手机号不能为空'})
    if not re.match(r'^1\d{10}$', phone):
        raise HTTPException(status_code=400, detail={'success': False, 'message': '手机号格式不正确'})
    db = next(get_db())
    if db.query(User).filter(User.phone == phone).first():
        raise HTTPException(status_code=409, detail={'success': False, 'message': '该手机号已注册,请直接登录'})
    new_user = User(username=name, password='', phone=phone)
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    request.session['username'] = name
    request.session['user_id'] = new_user.id
    return {'success': True, 'user': _user_dict(new_user)}

@ app.post(f'/api/auth/profile', tags=['认证'])
async def update_profile(data: ProfileRequest, request: Request):
    """注册后补充/修改用户资料:年龄/身高/体重/职业"""
    user_id = request.session.get('user_id')
    if not user_id:
        raise HTTPException(status_code=401, detail={'success': False, 'message': '请先登录'})
    db = next(get_db())
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail={'success': False, 'message': '用户不存在'})
    if data.age is not None:
        user.age = data.age.strip()
    if data.height is not None:
        user.height = data.height.strip()
    if data.weight is not None:
        user.weight = data.weight.strip()
    if data.occupation is not None:
        user.occupation = data.occupation.strip()
    db.commit()
    db.refresh(user)
    return {'success': True, 'user': _user_dict(user)}

@ app.get(f'/api/auth/me', tags=['认证'])
async def me(request: Request):
    username = request.session.get('username')
    if not username:
        return {'success': True, 'user': None}
    db = next(get_db())
    user = db.query(User).filter(User.username == username).first()
    if user:
        return {'success': True, 'user': _user_dict(user)}
    return {'success': True, 'user': None}

@ app.post(f'/api/auth/logout', tags=['认证'])
async def logout(request: Request):
    request.session.pop('username', None)
    request.session.pop('user_id', None)
    return {'success': True}

def _decode_face_image(image: str) -> bytes:
    s = (image or '').strip()
    if ',' in s[:64] and s.lstrip().startswith('data:'):
        s = s.split(',', 1)[1]
    return base64.b64decode(s)

@ app.post(f'/api/face/bind', tags=['认证'])
async def face_bind(data: FaceLoginRequest, request: Request):
    """个人中心 / 注册弹窗：为当前登录账号绑定 ArcFace 人脸特征。"""
    username = request.session.get('username')
    if not username:
        raise HTTPException(status_code=401, detail={'success': False, 'message': '请先登录'})
    if not face_arcface.available():
        return {'success': False, 'message': '人脸识别模型未部署，请使用姓名+手机号登录'}
    try:
        emb = face_arcface.extract_embedding(_decode_face_image(data.image))
    except Exception as e:
        print(f'人脸绑定失败: {e}')
        return {'success': False, 'message': f'人脸识别失败: {str(e)}'}
    if not emb:
        return {'success': False, 'message': '未检测到人脸，请正对镜头后重试'}
    db = next(get_db())
    user = db.query(User).filter(User.username == username).first()
    if not user:
        raise HTTPException(status_code=404, detail={'success': False, 'message': '用户不存在'})
    user.face_embedding = json.dumps(emb)
    db.commit()
    db.refresh(user)
    return {'success': True, 'message': '人脸绑定成功', 'user': _user_dict(user)}

@ app.post(f'/api/face/unbind', tags=['认证'])
async def face_unbind(request: Request):
    """个人中心：解除当前账号的人脸绑定。"""
    username = request.session.get('username')
    if not username:
        raise HTTPException(status_code=401, detail={'success': False, 'message': '请先登录'})
    db = next(get_db())
    user = db.query(User).filter(User.username == username).first()
    if not user:
        raise HTTPException(status_code=404, detail={'success': False, 'message': '用户不存在'})
    user.face_embedding = None
    db.commit()
    db.refresh(user)
    return {'success': True, 'message': '已解除人脸绑定', 'user': _user_dict(user)}

@ app.post(f'/api/face_login', tags=['认证'])
async def face_login(data: FaceLoginRequest, request: Request):
    # ArcFace：提取输入人脸特征，与已绑定账号的特征做余弦相似度比对
    if face_arcface.available():
        try:
            emb = face_arcface.extract_embedding(_decode_face_image(data.image))
        except Exception as e:
            print(f'ArcFace 人脸识别错误: {e}')
            return {'success': False, 'message': f'人脸识别失败: {str(e)}'}
        if not emb:
            return {'success': False, 'message': '未检测到人脸，请正对镜头后重试'}
        db = next(get_db())
        best_user, best_sim = None, -1.0
        for u in db.query(User).all():
            if not u.face_embedding:
                continue
            try:
                vec = json.loads(u.face_embedding)
            except Exception:
                continue
            sim = face_arcface.cosine(emb, vec)
            if sim > best_sim:
                best_sim, best_user = sim, u
        threshold = float(os.environ.get('ZJBC_FACE_THRESHOLD', '0.45'))
        if best_user is not None and best_sim >= threshold:
            request.session['username'] = best_user.username
            request.session['user_id'] = best_user.id
            return {'success': True, 'message': '人脸识别成功',
                    'username': best_user.username, 'confidence': float(best_sim)}
        return {'success': False,
                'message': '未匹配到已绑定人脸的账号，请先在个人中心绑定人脸，或使用姓名+手机号登录'}

    # 兜底：原 YOLO 人脸检测模型（仅当 ArcFace 未部署时）
    if models.get('yoloface') is None:
        return {'success': False, 'message': '人脸识别模型未部署，请使用姓名+手机号登录'}
    try:
        img_bytes = _decode_face_image(data.image)
        img = Image.open(BytesIO(img_bytes))
        img_cv = cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)
        face_result = predict_face(models['yoloface'], img_cv)
        user_index = face_result['recognized_user_index']
        confidence = face_result['confidence']

        if user_index is not None and confidence > 0.3:
            if user_index < len(face_names):
                username = face_names[user_index]
                request.session['username'] = username
                db = next(get_db())
                user = db.query(User).filter(User.username == username).first()
                if user:
                    request.session['user_id'] = user.id
                return {'success': True, 'message': '人脸识别成功', 'username': username, 'confidence': confidence}
            else:
                return {'success': False, 'message': f'未识别到有效用户，索引 {user_index} 超出范围'}
        else:
            return {'success': False, 'message': '未识别到有效人脸或置信度不足'}
    except Exception as e:
        print(f'人脸识别错误: {e}')
        return {'success': False, 'message': f'人脸识别失败: {str(e)}'}

# --- 药材识别 API ---

@ app.post(f'/api/classify_herb', tags=['识别'])
async def classify_herb(file: UploadFile = File(...)):
    img_bytes = await file.read()
    img = Image.open(BytesIO(img_bytes)).convert('RGB')
    if models.get('convnext300') is not None:
        result = predict_herb(models['convnext300'], img, class_names300)
        class_name = result['class_name']
        confidence = result['confidence']
        class_id = result['class_id']
        candidates = None
    else:
        img_cv = cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)
        dets = sorted(predict_formula(models['yolo'], img_cv), key=lambda d: -d['confidence'])
        if dets:
            class_name = dets[0]['class_name']
            confidence = dets[0]['confidence']
            candidates = [{'class_name': d['class_name'], 'confidence': d['confidence']} for d in dets[:3]]
        else:
            class_name = '未检出药材'
            confidence = 0.0
            candidates = []
        class_id = -1

    related_imgs = []
    if class_id in id_to_name:
        img_dir_name = id_to_name[class_id]
        class_dir = os.path.join(IMGS_DIR, img_dir_name)
        if os.path.exists(class_dir):
            for img_file in os.listdir(class_dir)[:3]:
                related_imgs.append(f"/static/imgs/{img_dir_name}/{img_file}")

    resp = {
        'class_name': class_name,
        'confidence': confidence,
        'related_imgs': related_imgs,
        'function': herb_functions.get(class_name, '功能信息暂未收录'),
        'formulas': herb_to_formulas.get(class_name, [])
    }
    if candidates is not None:
        resp['candidates'] = candidates
    return resp

@ app.post(f'/api/classify_camera', tags=['识别'])
async def classify_camera(data: ClassifyCameraRequest):
    img_data = data.image.split(',')[1]
    img_bytes = base64.b64decode(img_data)
    img = Image.open(BytesIO(img_bytes)).convert('RGB')
    if models.get('convnext5') is not None:
        result = predict_herb(models['convnext5'], img, class_names5)
        class_name = result['class_name']
        confidence = result['confidence']
    else:
        img_cv = cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)
        dets = sorted(predict_formula(models['yolo'], img_cv), key=lambda d: -d['confidence'])
        if dets:
            class_name = dets[0]['class_name']
            confidence = dets[0]['confidence']
        else:
            class_name = '未检出药材'
            confidence = 0.0

    return {
        'class_name': class_name,
        'confidence': confidence,
        'function': herb_functions.get(class_name, '功能信息暂未收录'),
        'formulas': herb_to_formulas.get(class_name, [])
    }

# --- 药方核验 API ---

@ app.post(f'/api/detect_formula', tags=['核验'])
async def detect_formula(data: DetectFormulaRequest):
    try:
        img_data = data.image.split(',')[1]
        img_bytes = base64.b64decode(img_data)
        img_np = np.frombuffer(img_bytes, np.uint8)
        img = cv2.imdecode(img_np, cv2.IMREAD_COLOR)

        if img is None:
            raise HTTPException(status_code=400, detail={'error': '无法解码图像数据'})

        detections = predict_formula(models['yolo'], img)
        detected_herbs = [det['class_name'] for det in detections]

        missing = [h for h in data.target_herbs if h not in detected_herbs]
        extra = [h for h in detected_herbs if h not in data.target_herbs]

        if not missing and not extra:
            voice_message = "药方无误，所有药材均已识别"
        else:
            voice_message = ""
            if missing:
                voice_message += f"缺少{','.join(missing)}。"
            if extra:
                voice_message += f"检测到多余的药材：{','.join(extra)}。"

        return {'detections': detections, 'missing': missing, 'extra': extra, 'voice_message': voice_message}
    except Exception as e:
        print(f"检测错误: {e}")
        raise HTTPException(status_code=500, detail={'error': '检测过程中发生错误', 'details': str(e), 'detections': []})

# --- 药方查询 API ---

@ app.get(f'/api/formula/{{formula_name}}', tags=['药方'])
async def get_formula(formula_name: str):
    return {
        'name': formula_name,
        'herbs': formula_to_herbs.get(formula_name, []),
        'function': formula_functions.get(formula_name, '功能信息暂未收录')
    }

@ app.post(f'/api/search_formulas', tags=['药方'])
async def search_formulas(data: SearchFormulasRequest):
    formulas = disease_to_formulas.get(data.disease, [])
    return {
        'disease': data.disease,
        'formulas': [{'name': f, 'function': formula_functions.get(f, '功能信息暂未收录')} for f in formulas]
    }

@ app.get(f'/api/all_formulas', tags=['药方'])
async def get_all_formulas():
    all_formula_set = set()
    for formulas in disease_to_formulas.values():
        all_formula_set.update(formulas)
    for formulas in herb_to_formulas.values():
        all_formula_set.update(formulas)
    all_formula_set.update(formula_to_herbs.keys())

    return {
        'formulas': [{'name': f, 'function': formula_functions.get(f, '功能信息暂未收录')} for f in sorted(all_formula_set)]
    }

@ app.get(f'/api/formula_detail', tags=['药方'])
async def get_formula_detail(name: str):
    if not name:
        raise HTTPException(status_code=400, detail={'error': '缺少药方名称参数'})
    return {
        'formula': {
            'name': name,
            'function': formula_functions.get(name, '功能信息暂未收录'),
            'herbs': formula_to_herbs.get(name, [])
        }
    }

# --- 知识库 API ---

@ app.get(f'/api/knowledge_base_data', tags=['知识库'])
async def get_knowledge_base_data():
    herb_to_img_info = {}
    for idx, herb_name in enumerate(class_names300):
        if idx in id_to_name:
            img_dir = id_to_name[idx]
            class_dir = os.path.join(IMGS_DIR, img_dir)
            img_files = []
            if os.path.exists(class_dir):
                all_files = os.listdir(class_dir)
                img_files = [f for f in all_files if f.lower().endswith(('.jpg', '.jpeg', '.png', '.webp'))][:3]
            herb_to_img_info[herb_name] = {'dir': img_dir, 'files': img_files}

    return {
        'success': True,
        'data': {
            'herb_to_formulas': herb_to_formulas,
            'formula_to_herbs': formula_to_herbs,
            'herb_functions': herb_functions,
            'formula_functions': formula_functions,
            'disease_to_formulas': disease_to_formulas,
            'disease_detail': disease_detail,
            'herb_to_img_info': herb_to_img_info
        }
    }

@ app.get(f'/api/disease_formulas', tags=['知识库'])
async def get_disease_formulas():
    return {'diseases': disease_to_formulas, 'formula_functions': formula_functions}

@ app.get(f'/api/function_formulas', tags=['知识库'])
async def get_function_formulas():
    function_categories = {
        '解表剂': [], '清热剂': [], '和解剂': [], '泻下剂': [], '温里剂': [],
        '补益剂': [], '固涩剂': [], '安神剂': [], '理气剂': [], '理血剂': [],
        '祛湿剂': [], '祛痰剂': [], '其他': []
    }

    all_formula_set = set()
    for formulas in disease_to_formulas.values():
        all_formula_set.update(formulas)
    for formulas in herb_to_formulas.values():
        all_formula_set.update(formulas)

    for formula in all_formula_set:
        func = formula_functions.get(formula, '').lower()
        if '解表' in func or '发散' in func:
            function_categories['解表剂'].append(formula)
        elif '清热' in func or '解毒' in func or '泻火' in func:
            function_categories['清热剂'].append(formula)
        elif '和解' in func or '少阳' in func:
            function_categories['和解剂'].append(formula)
        elif '泻下' in func or '通便' in func:
            function_categories['泻下剂'].append(formula)
        elif '温里' in func or '散寒' in func or '回阳' in func:
            function_categories['温里剂'].append(formula)
        elif '补' in func or '虚' in func:
            function_categories['补益剂'].append(formula)
        elif '固涩' in func or '止' in func:
            function_categories['固涩剂'].append(formula)
        elif '安神' in func or '镇静' in func:
            function_categories['安神剂'].append(formula)
        elif '理气' in func or '行气' in func:
            function_categories['理气剂'].append(formula)
        elif '活血' in func or '止血' in func or '化瘀' in func:
            function_categories['理血剂'].append(formula)
        elif '祛湿' in func or '利湿' in func or '化湿' in func:
            function_categories['祛湿剂'].append(formula)
        elif '祛痰' in func or '化痰' in func:
            function_categories['祛痰剂'].append(formula)
        else:
            function_categories['其他'].append(formula)

    # 移除空分类并排序
    function_categories = {k: sorted(v) for k, v in function_categories.items() if v}

    return {'function_categories': function_categories, 'formula_functions': formula_functions}

# --- 预诊报告 API ---

@ app.post(f'/api/save_report', tags=['诊室'])
async def save_report(data: SaveReportRequest, request: Request):
    user_id = get_current_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail={'success': False, 'message': '未登录'})

    db = next(get_db())
    report = PreDiagnosisReport(
        user_id=user_id,
        patient_name=data.patientInfo.name,
        gender=data.patientInfo.gender,
        age=data.patientInfo.age,
        occupation=data.patientInfo.occupation,
        main_complaint=data.patientInfo.mainComplaint,
        content=data.content,
        conversation_history=json.dumps([msg.dict() for msg in data.conversationHistory], ensure_ascii=False)
    )
    db.add(report)
    db.commit()
    db.refresh(report)
    return {'success': True, 'message': '报告保存成功', 'report_id': report.id}

@ app.get(f'/api/get_reports', tags=['诊室'])
async def get_reports(request: Request):
    user_id = get_current_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail={'success': False, 'message': '未登录'})

    db = next(get_db())
    user_reports = db.query(PreDiagnosisReport).filter(PreDiagnosisReport.user_id == user_id).all()

    reports = [{
        'id': r.id,
        'timestamp': r.created_at.isoformat(),
        'date': r.created_at.strftime('%Y年%m月%d日'),
        'patientInfo': {
            'name': r.patient_name, 'gender': r.gender, 'age': r.age,
            'occupation': r.occupation, 'mainComplaint': r.main_complaint
        },
        'content': r.content
    } for r in user_reports]

    return {'success': True, 'reports': reports}

@ app.get(f'/api/get_report/{{report_id}}', tags=['诊室'])
async def get_report(report_id: int, request: Request):
    user_id = get_current_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail={'success': False, 'message': '未登录'})

    db = next(get_db())
    report = db.query(PreDiagnosisReport).filter(PreDiagnosisReport.id == report_id).first()

    if not report:
        raise HTTPException(status_code=404, detail={'success': False, 'message': '报告不存在'})
    if report.user_id != user_id:
        raise HTTPException(status_code=403, detail={'success': False, 'message': '没有权限访问此报告'})

    return {
        'success': True,
        'report': {
            'id': report.id,
            'timestamp': report.created_at.isoformat(),
            'date': report.created_at.strftime('%Y年%m月%d日'),
            'patientInfo': {
                'name': report.patient_name, 'gender': report.gender, 'age': report.age,
                'occupation': report.occupation, 'mainComplaint': report.main_complaint
            },
            'content': report.content,
            'conversationHistory': report.get_conversation_history()
        }
    }

# --- 静态文件 ---

@ app.get('/static/imgs/{filename:path}')
async def serve_img(filename: str):
    file_path = os.path.join(IMGS_DIR, filename)
    if os.path.exists(file_path):
        return FileResponse(file_path)
    raise HTTPException(status_code=404, detail={'error': '文件不存在'})

# --- 启动 ---

if __name__ == '__main__':
    import uvicorn
    create_tables()
    uvicorn.run(app, host='0.0.0.0', port=5002)