import { http } from './client'
import type { DiagnosisReport, SaveReportPayload } from './types'

export async function listReports(): Promise<DiagnosisReport[]> {
  const r = await http.get<{ success: boolean; reports: DiagnosisReport[] }>('/api/get_reports')
  return [...r.reports].sort((a, b) => b.timestamp.localeCompare(a.timestamp))
}

export async function saveReport(payload: SaveReportPayload): Promise<number> {
  const r = await http.post<{ success: boolean; report_id: number }>('/api/save_report', payload)
  return r.report_id
}
