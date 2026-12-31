import type { ChatMessage, PatientInfo } from '@/api/types'

/** 一次 AI 回合：可以连续说几句，并给演示者一个示例回答提示 */
export interface EngineReply {
  messages: string[]
  hint?: string
  phase: string
  finished: boolean
}

/** 结构化报告，页面用它渲染，也可序列化为 HTML 存到后端 */
export interface ReportSection {
  heading: string
  items?: string[]
  fields?: { label: string; value: string }[]
  boxed?: { title?: string; lines: string[]; tone?: 'neutral' | 'warn' }
}
export interface ReportData {
  title: string
  patient: PatientInfo
  diagnosis: { tcm: string; constitution: string }
  sections: ReportSection[]
  footer: string
}

/**
 * 预诊引擎接口。当前实现为剧本引擎（ScriptedEngine），
 * 接入 DeepSeek 等大模型时新增 LLMEngine 即可，对话 UI 不需改动。
 */
export interface DiagnosisEngine {
  id: string
  label: string
  start(patient: PatientInfo): Promise<EngineReply>
  respond(text: string): Promise<EngineReply>
  buildReport(patient: PatientInfo, history: ChatMessage[]): Promise<ReportData>
}

export function reportToHtml(r: ReportData): string {
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? c)
  const h3 = (t: string) => `<h3 style="color:#2f5d50;border-left:3px solid #2f5d50;padding-left:12px;margin:24px 0 12px;font-weight:600">${esc(t)}</h3>`
  let out = `<h2 style="text-align:center;color:#1f423a;border-bottom:1px solid #d9d0c0;padding-bottom:10px;margin-bottom:24px">${esc(r.title)}</h2>`
  out += h3('基本信息') + `<div style="margin-left:16px">`
  out += `<p><strong>姓名：</strong>${esc(r.patient.name)}</p><p><strong>性别：</strong>${esc(r.patient.gender)}</p><p><strong>年龄：</strong>${esc(r.patient.age)}</p><p><strong>主诉：</strong>${esc(r.patient.mainComplaint)}</p></div>`
  out += h3('诊断结论') + `<div style="margin-left:16px"><p><strong>中医诊断：</strong>${esc(r.diagnosis.tcm)}</p><p><strong>体质辨识：</strong>${esc(r.diagnosis.constitution)}</p></div>`
  for (const s of r.sections) {
    out += h3(s.heading) + `<div style="margin-left:16px">`
    for (const f of s.fields ?? []) out += `<p><strong>${esc(f.label)}：</strong>${esc(f.value)}</p>`
    for (const i of s.items ?? []) out += `<p>• ${esc(i)}</p>`
    if (s.boxed) {
      const bg = s.boxed.tone === 'warn' ? '#fdf3ee;border:1px solid #efc9bd' : '#f3f1ea;border:1px solid #d9d0c0'
      out += `<div style="background:${bg};border-radius:8px;padding:12px 16px;margin:8px 0">`
      if (s.boxed.title) out += `<p><strong>${esc(s.boxed.title)}</strong></p>`
      for (const l of s.boxed.lines) out += `<p>${esc(l)}</p>`
      out += `</div>`
    }
    out += `</div>`
  }
  out += `<div style="margin-top:32px;padding:14px 16px;background:#eef3f0;border-radius:8px;border:1px solid #cfdcd6"><p>${esc(r.footer)}</p></div>`
  return out
}
