import type { KnowledgeRaw } from '@/api/types'

let knowledgePromise: Promise<KnowledgeRaw> | null = null

export function loadKnowledge() {
  knowledgePromise ??= fetch('/mock/knowledge.json')
    .then((r) => r.json())
    .then((j: { data: KnowledgeRaw }) => j.data)
  return knowledgePromise
}

/** 模拟识别时优先返回这些常见药材，保证演示时功效与药方信息都齐全 */
export const DEMO_HERBS = ['黄芪', '当归', '甘草', '陈皮', '白芍', '川芎', '党参', '枸杞子', '肉桂', '半夏', '薄荷', '白芷', '百合', '白头翁', '苍术', '半枝莲']

const KEY = 'zjbc.mock.'
export const store = {
  get<T>(k: string, fallback: T): T {
    try {
      const v = localStorage.getItem(KEY + k)
      return v ? (JSON.parse(v) as T) : fallback
    } catch {
      return fallback
    }
  },
  set(k: string, v: unknown) {
    localStorage.setItem(KEY + k, JSON.stringify(v))
  },
  del(k: string) {
    localStorage.removeItem(KEY + k)
  },
}

export async function imageSize(dataUrl: string): Promise<{ w: number; h: number }> {
  try {
    const blob = await (await fetch(dataUrl)).blob()
    const bmp = await createImageBitmap(blob)
    const s = { w: bmp.width, h: bmp.height }
    bmp.close()
    return s
  } catch {
    return { w: 1280, h: 720 }
  }
}

export function rand(seed: number) {
  let t = seed + 0x6d2b79f5
  return () => {
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
