import type { PalpationDepth, PulseChannelKey } from './mock-data'

/**
 * 10*40MM@500g 柔性薄膜压力传感器规格参数与标定表
 * - 尺寸：45.7 × 10 mm，圆形压力敏感区 Φ7.5 mm，厚度 ≤0.3 mm，Pin 间距 2.54 mm
 * - 响应点：≤20 g（电阻降至 1 MΩ 以下开始响应），初始无负载电阻 >10 MΩ
 * - 参考电路：VCC(3.3V) — R1(6.2kΩ, 约 50% 量程阻值) — Vout(ADC) — FSR — GND
 */
export const FSR_SPEC = {
  model: '10*40MM@500g',
  rangeGrams: 500,
  activationGrams: 20,
  sensitiveDiameterMm: 7.5,
  vcc: 3.3,
  r1KOhm: 6.2,
} as const

/** 规格书实测标定参照表（压力 g -> 电阻 kΩ） */
export const FSR_10X40_500G_TABLE: ReadonlyArray<{ grams: number; kOhm: number }> = [
  { grams: 20, kOhm: 120.0 },
  { grams: 50, kOhm: 34.87 },
  { grams: 100, kOhm: 14.87 },
  { grams: 200, kOhm: 7.39 },
  { grams: 250, kOhm: 6.14 },
  { grams: 300, kOhm: 5.19 },
  { grams: 400, kOhm: 4.37 },
  { grams: 500, kOhm: 3.77 },
]

export type FsrSensorPhase =
  | 'idle'
  | 'checking'
  | 'weak_signal'
  | 'aligned'
  | 'measuring'
  | 'done'

export interface FsrChannelTelemetry {
  key: PulseChannelKey
  name: '寸' | '关' | '尺'
  forceGrams: number
  resistanceKOhm: number
  voutVolts: number
  signalQuality: number
  ok: boolean
}

export type FsrTelemetryMap = Record<PulseChannelKey, FsrChannelTelemetry>

/** 按 10*40MM@500g 力敏曲线插值计算压力(g)对应电阻(kΩ) */
export function forceGramsToResistanceKOhm(grams: number): number {
  if (grams <= 5) return 10000 // >10 MΩ 无负载
  if (grams < FSR_10X40_500G_TABLE[0].grams) {
    // 5g ~ 20g 响应过渡区（约 1000kΩ 降至 120kΩ）
    const ratio = (grams - 5) / 15
    return Math.round((1000 * Math.pow(120 / 1000, ratio)) * 10) / 10
  }
  const last = FSR_10X40_500G_TABLE[FSR_10X40_500G_TABLE.length - 1]
  if (grams >= last.grams) return last.kOhm

  for (let i = 1; i < FSR_10X40_500G_TABLE.length; i += 1) {
    const p0 = FSR_10X40_500G_TABLE[i - 1]
    const p1 = FSR_10X40_500G_TABLE[i]
    if (grams <= p1.grams) {
      const t = (grams - p0.grams) / (p1.grams - p0.grams)
      // 对数线性插值更贴合薄膜力敏电阻幂律特性
      const val = Math.exp(Math.log(p0.kOhm) + (Math.log(p1.kOhm) - Math.log(p0.kOhm)) * t)
      return Math.round(val * 100) / 100
    }
  }
  return last.kOhm
}

/** 分压电路输出 Vout = VCC * Rs / (R1 + Rs) */
export function resistanceToVout(kOhm: number, vcc = FSR_SPEC.vcc, r1KOhm = FSR_SPEC.r1KOhm): number {
  const v = (vcc * kOhm) / (r1KOhm + kOhm)
  return Math.round(v * 100) / 100
}

/** 根据切脉指力档位（浮/中/沉）返回 10*40MM@500g 的目标贴合静压(g) */
export function targetForceByDepth(depth: PalpationDepth): Record<PulseChannelKey, number> {
  if (depth === 'fu') return { cun: 92, guan: 104, chi: 88 }
  if (depth === 'chen') return { cun: 295, guan: 320, chi: 308 }
  return { cun: 182, guan: 206, chi: 176 }
}

/** 生成当前传感器阶段的三路模拟遥测读数（未贴放 / 首次信号微弱 / 二次贴合正常） */
export function buildSimulatedTelemetry(
  phase: FsrSensorPhase,
  depth: PalpationDepth,
): FsrTelemetryMap {
  const names: Record<PulseChannelKey, '寸' | '关' | '尺'> = { cun: '寸', guan: '关', chi: '尺' }
  const keys: PulseChannelKey[] = ['cun', 'guan', 'chi']

  if (phase === 'idle') {
    return Object.fromEntries(
      keys.map((key) => [
        key,
        {
          key,
          name: names[key],
          forceGrams: 0,
          resistanceKOhm: 10000,
          voutVolts: 3.3,
          signalQuality: 0,
          ok: false,
        },
      ]),
    ) as FsrTelemetryMap
  }

  if (phase === 'weak_signal') {
    // 第一次贴放：贴合偏松/偏移，静态压力仅 11~17g（低于 20g 响应点），阻值高、信号微弱
    const weakForces: Record<PulseChannelKey, number> = { cun: 14, guan: 17, chi: 11 }
    return Object.fromEntries(
      keys.map((key) => {
        const g = weakForces[key]
        const r = forceGramsToResistanceKOhm(g)
        return [
          key,
          {
            key,
            name: names[key],
            forceGrams: g,
            resistanceKOhm: r,
            voutVolts: resistanceToVout(r),
            signalQuality: 18 + (key === 'guan' ? 6 : 0),
            ok: false,
          },
        ]
      }),
    ) as FsrTelemetryMap
  }

  if (phase === 'checking') {
    const checkForces: Record<PulseChannelKey, number> = { cun: 46, guan: 58, chi: 42 }
    return Object.fromEntries(
      keys.map((key) => {
        const g = checkForces[key]
        const r = forceGramsToResistanceKOhm(g)
        return [
          key,
          {
            key,
            name: names[key],
            forceGrams: g,
            resistanceKOhm: r,
            voutVolts: resistanceToVout(r),
            signalQuality: 52,
            ok: false,
          },
        ]
      }),
    ) as FsrTelemetryMap
  }

  // aligned / measuring / done：贴合良好，压力稳定落在 90~320g 高灵敏区
  const forces = targetForceByDepth(depth)
  return Object.fromEntries(
    keys.map((key) => {
      const g = forces[key]
      const r = forceGramsToResistanceKOhm(g)
      return [
        key,
        {
          key,
          name: names[key],
          forceGrams: g,
          resistanceKOhm: r,
          voutVolts: resistanceToVout(r),
          signalQuality: key === 'guan' ? 96 : 92,
          ok: true,
        },
      ]
    }),
  ) as FsrTelemetryMap
}

export function formatResistance(kOhm: number): string {
  if (kOhm >= 1000) return '>10MΩ'
  if (kOhm >= 100) return `${Math.round(kOhm)}kΩ`
  return `${kOhm.toFixed(1)}kΩ`
}

/** 预留：解析单片机串口上报的分压 ADC 数据（JSON 或 CUN:1850,GUAN:1720,CHI:1910 mV） */
export function parseSerialFsrLine(line: string): Partial<Record<PulseChannelKey, number>> | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  try {
    if (trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      const out: Partial<Record<PulseChannelKey, number>> = {}
      if (typeof parsed.cun === 'number') out.cun = parsed.cun
      if (typeof parsed.guan === 'number') out.guan = parsed.guan
      if (typeof parsed.chi === 'number') out.chi = parsed.chi
      return Object.keys(out).length ? out : null
    }
  } catch {
    return null
  }
  const mCun = trimmed.match(/CUN[:=]\s*([0-9.]+)/i)
  const mGuan = trimmed.match(/GUAN[:=]\s*([0-9.]+)/i)
  const mChi = trimmed.match(/CHI[:=]\s*([0-9.]+)/i)
  if (!mCun && !mGuan && !mChi) return null
  return {
    ...(mCun ? { cun: Number(mCun[1]) } : {}),
    ...(mGuan ? { guan: Number(mGuan[1]) } : {}),
    ...(mChi ? { chi: Number(mChi[1]) } : {}),
  }
}

export function webSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator
}
