import type { ChatMessage, PatientInfo } from '@/api/types'
import type { DiagnosisEngine, EngineReply, ReportData } from './engine'
import { openingLine, scripts, type Script } from './scripts'

/** 剧本引擎默认使用的通用剧本 */
const DEFAULT_SCRIPT = 'hypoglycemia'

/**
 * 剧本引擎：按预设步骤推进，作为无麦克风时的降级方案。
 * 与具体用户解耦：患者信息完全来自参数，引擎内不预设任何演示患者或姓名映射。
 */
export class ScriptedEngine implements DiagnosisEngine {
  id = 'scripted'
  label = '剧本引擎'
  private script: Script = scripts[DEFAULT_SCRIPT]
  private step = -1
  private patient: PatientInfo | null = null

  async start(patient: PatientInfo): Promise<EngineReply> {
    this.patient = patient
    this.script = scripts[DEFAULT_SCRIPT]
    this.step = 0
    const first = this.script.steps[0]
    return { messages: [openingLine(patient.name), ...first.ai], hint: first.hint, phase: first.phase, finished: false }
  }

  async respond(text: string): Promise<EngineReply> {
    if (this.step < 0 || !this.patient) return this.start({ name: '', gender: '', age: '', occupation: '', mainComplaint: '' })
    if (this.step === 0 && !this.patient.mainComplaint) this.patient.mainComplaint = text
    this.step += 1
    const next = this.script.steps[this.step]
    if (!next) return { messages: ['本次问诊已结束，您可以生成健康报告。'], phase: '结束', finished: true }
    return { messages: next.ai, hint: next.hint, phase: next.phase, finished: !!next.end }
  }

  async buildReport(patient: PatientInfo, _history: ChatMessage[]): Promise<ReportData> {
    return this.script.report({ ...patient, mainComplaint: patient.mainComplaint || this.patient?.mainComplaint || '' })
  }
}

export function createEngine(): DiagnosisEngine {
  return new ScriptedEngine()
}
