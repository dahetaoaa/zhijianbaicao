import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { PrescriptionLine } from '@/api/types'

/** 常用药材参考单价（元/克），来自上一届订单页；未收录的药材按默认价估算 */
export const HERB_PRICES: Record<string, number> = {
  陈皮: 0.07,
  当归: 0.5,
  熟地黄: 0.115,
  红枣: 0.04,
  白芍: 0.4,
  川芎: 0.1425,
  黄芪: 0.565,
  肉桂: 0.105,
  枸杞: 0.56,
  枸杞子: 0.56,
  八角: 0.33,
  甘草: 0.1525,
  党参: 0.45,
  麻黄: 0.12,
  桂枝: 0.08,
  苦杏仁: 0.18,
  生姜: 0.02,
  大枣: 0.04,
  白术: 0.32,
  茯苓: 0.14,
  防风: 0.22,
  桔梗: 0.16,
  荆芥: 0.06,
  紫菀: 0.1,
  百部: 0.09,
  白前: 0.12,
}
export const DEFAULT_PRICE = 0.15
export const DEFAULT_GRAMS = 9

interface PrescriptionState {
  formulaName: string | null
  lines: PrescriptionLine[]
  setFormula: (name: string | null, herbs: string[]) => void
  addHerb: (name: string, grams?: number) => void
  setGrams: (name: string, grams: number) => void
  remove: (name: string) => void
  clear: () => void
}

export const usePrescription = create<PrescriptionState>()(
  persist(
    (set, get) => ({
      formulaName: null,
      lines: [],
      setFormula(name, herbs) {
        set({
          formulaName: name,
          lines: herbs.map((h) => ({ name: h, grams: DEFAULT_GRAMS, pricePerGram: HERB_PRICES[h] ?? DEFAULT_PRICE })),
        })
      },
      addHerb(name, grams = DEFAULT_GRAMS) {
        if (get().lines.some((l) => l.name === name)) return
        set({ lines: [...get().lines, { name, grams, pricePerGram: HERB_PRICES[name] ?? DEFAULT_PRICE }] })
      },
      setGrams(name, grams) {
        set({ lines: get().lines.map((l) => (l.name === name ? { ...l, grams: Math.max(0, grams) } : l)) })
      },
      remove(name) {
        set({ lines: get().lines.filter((l) => l.name !== name) })
      },
      clear() {
        set({ lines: [], formulaName: null })
      },
    }),
    { name: 'zjbc.prescription' },
  ),
)

export function prescriptionTotals(lines: PrescriptionLine[]) {
  const grams = lines.reduce((n, l) => n + l.grams, 0)
  const amount = lines.reduce((n, l) => n + l.grams * (l.pricePerGram ?? DEFAULT_PRICE), 0)
  return { grams, amount }
}
