import { http } from './client'
import type { Candidate, HerbRecognition } from './types'

interface ClassifyRaw {
  class_name: string
  confidence: number
  function?: string
  formulas?: string[]
  related_imgs?: string[]
  candidates?: { class_name: string; confidence: number }[]
}

function normalize(raw: ClassifyRaw): HerbRecognition {
  const candidates: Candidate[] =
    raw.candidates?.map((c) => ({ name: c.class_name, confidence: c.confidence })) ??
    [{ name: raw.class_name, confidence: raw.confidence }]
  return {
    name: raw.class_name,
    confidence: raw.confidence,
    function: raw.function || '功能信息暂未收录',
    formulas: raw.formulas ?? [],
    relatedImages: (raw.related_imgs ?? []).map((p) => (p.startsWith('/') ? p : `/${p}`)),
    candidates,
  }
}

/** 上传图片文件识别（300 类模型） */
export async function recognizeImage(file: File): Promise<HerbRecognition> {
  const form = new FormData()
  form.append('file', file)
  return normalize(await http.post<ClassifyRaw>('/api/classify_herb', form))
}

/** 摄像头单帧识别（base64 dataURL） */
export async function recognizeFrame(dataUrl: string): Promise<HerbRecognition> {
  return normalize(await http.post<ClassifyRaw>('/api/classify_camera', { image: dataUrl }))
}
