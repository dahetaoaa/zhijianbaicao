/**
 * AI 中医问诊（语音）接口适配层。
 *
 * 前端统一走同源相对路径 `/api/...`：
 *  - 开发环境由 vite 代理到后端；
 *  - 生产环境由 5008 的前端服务把 /api/ai_doctor/* 转发到问诊服务，并桥接 WebSocket。
 * 后端契约见 ai_doctor/main.py（/ai_doctor/start、/ai_doctor/voice/config、/ai_doctor/voice_ws）。
 */
import { http } from './client'
import type { AiDoctorPatient, PatientInfo } from './types'
import type {
  ClinicConsultation,
  VoiceConfig,
  VoiceDiagnosis,
  VoiceDoctorReply,
  VoicePrescription,
  VoiceReport,
  VoiceStartResponse,
} from './types'

/** 后端患者模型使用 main_complaint，前端内部使用 mainComplaint */
export function toBackendPatient(p: PatientInfo) {
  return {
    name: p.name ?? '',
    gender: p.gender ?? '',
    age: p.age ?? '',
    occupation: p.occupation ?? '',
    main_complaint: p.mainComplaint ?? '',
  }
}

/** 开诊：返回 session_id 与开场白 */
export function startSession(patient: PatientInfo): Promise<VoiceStartResponse> {
  return http.post<VoiceStartResponse>('/api/ai_doctor/start', { patient: toBackendPatient(patient) })
}

/** 语音问诊配置（采样率 / 静音判定时长 / 轮数） */
export function voiceConfig(): Promise<VoiceConfig> {
  return http.get<VoiceConfig>('/api/ai_doctor/voice/config')
}

/**
 * 可选用户列表（开始问诊前选择）。
 * 后端目前很可能返回空数组——页面需明确提示并转为手动填写。
 */
export async function listPatients(): Promise<AiDoctorPatient[]> {
  const res = await http.get<{ patients?: AiDoctorPatient[] }>('/api/ai_doctor/patients')
  const list = Array.isArray(res?.patients) ? res.patients : []
  return list.filter((p) => p && typeof p.name === 'string' && p.name.trim() !== '')
}

/** 备用：直接拉取一份完整报告 */
export function fetchReport(sessionId: string): Promise<VoiceReport> {
  return http.get<VoiceReport>(`/api/ai_doctor/report/${encodeURIComponent(sessionId)}`)
}

/**
 * 患者「我的诊室」：按姓名取本人的问诊与处方记录。
 * 医生已开方时返回医生的方（rx_source='doctor'），否则回落到 AI 参考方。
 */
export async function myPrescriptions(name: string): Promise<ClinicConsultation[]> {
  const res = await http.get<{ success?: boolean; consultations?: ClinicConsultation[] }>(
    `/api/ai_doctor/my_rx?name=${encodeURIComponent(name)}`,
  )
  return Array.isArray(res?.consultations) ? res.consultations : []
}

export type { AiDoctorPatient, ClinicConsultation, VoiceConfig, VoiceDiagnosis, VoiceDoctorReply, VoicePrescription, VoiceReport, VoiceStartResponse }
