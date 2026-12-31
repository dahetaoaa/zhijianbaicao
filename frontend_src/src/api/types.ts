/**
 * 前后端数据契约。页面组件只依赖这里的类型，后端重构时只需调整 api/ 目录下的适配代码。
 */

export interface Candidate {
  name: string
  confidence: number
}

/** 单张图片的药材识别结果（对应 /api/classify_herb 与 /api/classify_camera） */
export interface HerbRecognition {
  name: string
  confidence: number
  function: string
  formulas: string[]
  relatedImages: string[]
  /** Top-K 候选，后端暂未提供时由适配层补齐为仅含第一名 */
  candidates: Candidate[]
}

/** 单个目标框，bbox 为 [x, y, w, h]，坐标基于上传图像的像素尺寸 */
export interface Detection {
  name: string
  confidence: number
  bbox: [number, number, number, number]
}

/** 药方核验一帧的结果（对应 /api/detect_formula） */
export interface FormulaCheckResult {
  detections: Detection[]
  missing: string[]
  extra: string[]
  voiceMessage: string
}

export interface FormulaDetail {
  name: string
  herbs: string[]
  function: string
}

export interface FormulaBrief {
  name: string
  function: string
}

/** 后端 /api/knowledge_base_data 的原始形状 */
export interface KnowledgeRaw {
  herb_to_formulas: Record<string, string[]>
  formula_to_herbs: Record<string, string[]>
  herb_functions: Record<string, string>
  formula_functions: Record<string, string>
  disease_to_formulas: Record<string, string[]>
  /** 病症详情：简介 / 症状表现 / 病因病机 / 常见分型 / 调理思路 / 说明 */
  disease_detail?: Record<string, DiseaseDetail>
  herb_to_img_info: Record<string, { dir: string; files: string[] }>
}

export interface DiseaseDetail {
  intro?: string
  symptoms?: string
  causes?: string
  types?: string
  care?: string
  note?: string
}

export interface HerbEntry {
  kind: 'herb'
  name: string
  function: string
  formulas: string[]
  images: string[]
  category: string
}
export interface FormulaEntry {
  kind: 'formula'
  name: string
  function: string
  herbs: string[]
  diseases: string[]
  category: string
}
export interface DiseaseEntry {
  kind: 'disease'
  name: string
  formulas: string[]
  /** 简介 */
  function?: string
  symptoms?: string
  causes?: string
  types?: string
  care?: string
  note?: string
}
export type KnowledgeEntry = HerbEntry | FormulaEntry | DiseaseEntry
export type KnowledgeKind = KnowledgeEntry['kind']

export interface PatientInfo {
  name: string
  gender: string
  age: string
  occupation: string
  mainComplaint: string
}

export interface ChatMessage {
  id: string
  role: 'ai' | 'user' | 'system'
  content: string
  at: string
}

export interface DiagnosisReport {
  id: number
  timestamp: string
  date: string
  patientInfo: PatientInfo
  content: string
  conversationHistory?: ChatMessage[]
}

export interface SaveReportPayload {
  patientInfo: PatientInfo
  content: string
  conversationHistory: ChatMessage[]
}

export interface UserProfile {
  age?: string
  height?: string
  weight?: string
  occupation?: string
}

export interface User extends UserProfile {
  id?: number
  username: string
  email?: string
  phone?: string
  /** 是否已绑定 ArcFace 人脸 */
  has_face?: boolean
}

export interface DoctorFaceLoginResult {
  success: boolean
  doctor?: { name?: string; department?: string; room?: string }
  message?: string
}

export interface FaceLoginResult {
  success: boolean
  message: string
  username?: string
  confidence?: number
}

export interface PrescriptionLine {
  name: string
  grams: number
  pricePerGram?: number
}

/* ------------------------------------------------------------------
 * AI 中医问诊（语音）契约，对应后端 ai_doctor/schemas.py
 * ------------------------------------------------------------------ */

/** 辨证结论 */
export interface VoiceDiagnosis {
  disease: string
  syndrome: string
  analysis: string
  confidence: number
}

/** 一味药 */
export interface VoicePrescriptionItem {
  herb: string
  dose: string
  /** 君臣佐使 */
  role: string
  /** 炮制 / 用法备注 */
  note: string
  /** 功效（来自知识库） */
  function: string
}

/** 处方 */
export interface VoicePrescription {
  formula_name: string
  /** 经典方 / 加减方 / 自拟方 */
  kind: string
  /** 治法 */
  principle: string
  items: VoicePrescriptionItem[]
  usage: string
  course: string
  cautions: string[]
  evidence: string[]
}

/** 后端一轮问诊的回复（/api/ai_doctor/start 返回体） */
export interface VoiceDoctorReply {
  session_id: string
  phase: string
  reply: string
  question: string
  collected?: Record<string, string>
  findings?: string[]
  diagnosis?: VoiceDiagnosis | null
  prescription?: VoicePrescription | null
  finished?: boolean
  question_count?: number
  candidates?: string[]
}

/** 开诊接口返回（含 session_id 的 DoctorReply） */
export type VoiceStartResponse = VoiceDoctorReply

/** /api/ai_doctor/voice/config */
export interface VoiceConfig {
  sample_rate: number
  silence_ms: number
  rounds: number
  vad_threshold?: number
  stt?: string
  tts_instances?: number
  protocol?: { client_text?: string[]; client_binary?: string; server_events?: string[] }
}

/** /api/ai_doctor/patients 返回的可选用户（开始问诊前选择 / 或手动填写） */
export interface AiDoctorPatient {
  id: number
  name: string
  email?: string
}

/** 患者「我的诊室」处方里的一味药（/api/ai_doctor/my_rx） */
export interface ClinicPrescriptionItem {
  herb: string
  dose?: string
  /** 君臣佐使 */
  role?: string
  note?: string
  function?: string
}

/** 患者「我的诊室」里展示的处方：医生已开方时是医生的方，否则是 AI 参考方 */
export interface ClinicPrescription {
  formula_name?: string
  /** 治法 */
  principle?: string
  usage?: string
  course?: string
  cautions?: string[]
  items?: ClinicPrescriptionItem[]
  doctor_name?: string
  action?: string
}

/** 患者本人的一条问诊 / 处方记录 */
export interface ClinicConsultation {
  id: number
  session_id: string
  patient_name: string
  gender?: string
  age?: string
  disease?: string
  syndrome?: string
  main_complaint?: string
  status?: string
  doctor_name?: string
  doctor_action?: string
  created_at?: string
  updated_at?: string
  /** doctor=医生已开方 / ai=仅 AI 参考方 / none=还没有方 */
  rx_source: 'doctor' | 'ai' | 'none'
  rx?: ClinicPrescription | null
}

/** 后端 /api/ai_doctor/report/{id} 与 WS report 事件的报告结构 */
export interface VoiceReport {  title?: string
  patient?: {
    name?: string
    gender?: string
    age?: string
    occupation?: string
    main_complaint?: string
  }
  diagnosis?: VoiceDiagnosis | null
  prescription?: VoicePrescription | null
  findings?: string[]
  conversation?: { role: 'patient' | 'doctor'; content: string; at?: string }[]
  doctor_advice?: string[]
  disclaimer?: string
  created_at?: string
}
