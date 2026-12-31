import { http } from './client'
import type { Detection, FormulaCheckResult } from './types'

interface DetectRaw {
  detections: { class_name: string; confidence: number; bbox: [number, number, number, number] }[]
  missing?: string[]
  extra?: string[]
  voice_message?: string
}

/** 单帧药方核验：把画面与目标药材列表一起发给后端 */
export async function checkFormulaFrame(dataUrl: string, targetHerbs: string[]): Promise<FormulaCheckResult> {
  const raw = await http.post<DetectRaw>('/api/detect_formula', { image: dataUrl, target_herbs: targetHerbs })
  const detections: Detection[] = (raw.detections ?? []).map((d) => ({
    name: d.class_name,
    confidence: d.confidence,
    bbox: d.bbox,
  }))
  return {
    detections,
    missing: raw.missing ?? [],
    extra: raw.extra ?? [],
    voiceMessage: raw.voice_message ?? '',
  }
}
