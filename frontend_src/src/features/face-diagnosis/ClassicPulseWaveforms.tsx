import { useMemo } from 'react'

export interface ClassicPulseSpec {
  id: string
  name: string
  feature: string
  bpm: number
  cycles: number
  color: string
  fill: string
  matchKeywords: string[]
  sample: (t: number) => number
}

const g = (t: number, mu: number, sigma: number) => Math.exp(-Math.pow((t - mu) / sigma, 2))

export const CLASSIC_PULSES: ClassicPulseSpec[] = [
  {
    id: 'ping',
    name: '平脉',
    feature: '和缓从容',
    bpm: 70,
    cycles: 2.6,
    color: '#2f5d50',
    fill: 'rgba(47, 93, 80, 0.11)',
    matchKeywords: ['平', '缓', '和'],
    sample: (t) =>
      0.92 * g(t, 0.17, 0.064) +
      0.38 * g(t, 0.31, 0.082) -
      0.13 * g(t, 0.43, 0.036) +
      0.35 * g(t, 0.55, 0.09) +
      0.06 * Math.sin(t * Math.PI),
  },
  {
    id: 'fu',
    name: '浮脉',
    feature: '轻取即得',
    bpm: 76,
    cycles: 2.8,
    color: '#347261',
    fill: 'rgba(52, 114, 97, 0.11)',
    matchKeywords: ['浮', '散', '芤'],
    sample: (t) =>
      1.04 * g(t, 0.14, 0.048) +
      0.18 * g(t, 0.27, 0.07) -
      0.1 * g(t, 0.39, 0.035) +
      0.22 * g(t, 0.51, 0.085) +
      0.04 * Math.sin(t * Math.PI),
  },
  {
    id: 'chen',
    name: '沉脉',
    feature: '重按始得',
    bpm: 64,
    cycles: 2.3,
    color: '#526961',
    fill: 'rgba(82, 105, 97, 0.11)',
    matchKeywords: ['沉', '弱', '迟', '濡'],
    sample: (t) =>
      0.56 * g(t, 0.23, 0.105) +
      0.28 * g(t, 0.4, 0.1) -
      0.05 * g(t, 0.52, 0.042) +
      0.2 * g(t, 0.64, 0.105) +
      0.04 * Math.sin(t * Math.PI),
  },
  {
    id: 'xian',
    name: '弦脉',
    feature: '端直以长',
    bpm: 74,
    cycles: 2.6,
    color: '#b58b28',
    fill: 'rgba(181, 139, 40, 0.12)',
    matchKeywords: ['弦', '紧', '涩'],
    sample: (t) =>
      0.86 * g(t, 0.16, 0.066) +
      0.78 * g(t, 0.33, 0.112) -
      0.07 * g(t, 0.49, 0.038) +
      0.38 * g(t, 0.61, 0.092) +
      0.08 * Math.sin(t * Math.PI),
  },
  {
    id: 'hua',
    name: '滑脉',
    feature: '往来流利',
    bpm: 82,
    cycles: 2.9,
    color: '#2f5d50',
    fill: 'rgba(47, 93, 80, 0.12)',
    matchKeywords: ['滑', '洪', '实'],
    sample: (t) =>
      1.0 * g(t, 0.15, 0.052) +
      0.14 * g(t, 0.25, 0.055) -
      0.22 * g(t, 0.38, 0.044) +
      0.54 * g(t, 0.52, 0.082) +
      0.04 * Math.sin(t * Math.PI),
  },
  {
    id: 'xishu',
    name: '细数脉',
    feature: '脉细而速',
    bpm: 98,
    cycles: 4.1,
    color: '#b8412f',
    fill: 'rgba(184, 65, 47, 0.11)',
    matchKeywords: ['细', '数', '虚', '微'],
    sample: (t) =>
      0.52 * g(t, 0.17, 0.058) +
      0.16 * g(t, 0.32, 0.072) -
      0.06 * g(t, 0.43, 0.036) +
      0.16 * g(t, 0.54, 0.078),
  },
]

function buildWaveformPaths(spec: ClassicPulseSpec, width: number, height: number) {
  const baselineY = height - 10
  const maxPeak = height - 20
  const samples = 132
  const coords: Array<[number, number]> = []

  for (let i = 0; i <= samples; i += 1) {
    const ratio = i / samples
    const x = ratio * width
    const phase = (ratio * spec.cycles + 0.06) % 1
    const raw = Math.max(-0.1, spec.sample(phase))
    const y = baselineY - raw * maxPeak
    coords.push([Number(x.toFixed(1)), Number(y.toFixed(1))])
  }

  const linePath = coords
    .map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x} ${y}`)
    .join(' ')
  const areaPath = `${linePath} L${width} ${baselineY} L0 ${baselineY} Z`
  return { linePath, areaPath, baselineY }
}

interface ClassicPulseWaveformsProps {
  /** 根据当前测得脉象标签高亮最接近的经典波形 */
  activePulseTag?: string
  /** grid: 完整 6 种经典脉图；compact: 结果态底部紧凑 3 联对照 */
  variant?: 'grid' | 'compact'
}

export function ClassicPulseWaveforms({
  activePulseTag,
  variant = 'grid',
}: ClassicPulseWaveformsProps) {
  const matchedId = useMemo(() => {
    if (!activePulseTag) return null
    const found = CLASSIC_PULSES.find((p) =>
      p.matchKeywords.some((kw) => activePulseTag.includes(kw)),
    )
    return found?.id ?? 'ping'
  }, [activePulseTag])

  const items = useMemo(() => {
    if (variant === 'grid') return CLASSIC_PULSES
    // compact 模式下优先展示匹配项与最具代表性的三类经典波形
    const picked: ClassicPulseSpec[] = []
    const matched = CLASSIC_PULSES.find((p) => p.id === matchedId)
    if (matched) picked.push(matched)
    for (const p of CLASSIC_PULSES) {
      if (picked.length >= 3) break
      if (!picked.some((x) => x.id === p.id)) picked.push(p)
    }
    return picked
  }, [matchedId, variant])

  const svgWidth = 240
  const svgHeight = variant === 'grid' ? 68 : 50

  return (
    <section
      className={`fd-classic-pulses ${variant === 'compact' ? 'is-compact' : ''}`}
      aria-label="经典脉诊波形图谱"
    >
      <div className="fd-classic-head">
        <h3 className="font-serif text-lg font-semibold text-ink">经典脉象波形</h3>
        <span className="font-mono text-sm text-ink-3 tabular-nums">
          {variant === 'grid' ? '6 种典型脉图' : '典型对照'}
        </span>
      </div>

      <div className={`fd-classic-grid ${variant === 'compact' ? 'is-compact' : ''}`}>
        {items.map((pulse) => {
          const { linePath, areaPath, baselineY } = buildWaveformPaths(pulse, svgWidth, svgHeight)
          const isMatched = matchedId === pulse.id
          return (
            <div
              key={pulse.id}
              className={`fd-classic-item ${isMatched ? 'is-matched' : ''}`}
            >
              <div className="fd-classic-item-top">
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="font-serif text-lg font-semibold text-ink shrink-0">
                    {pulse.name}
                  </span>
                  <span className="text-sm text-ink-2 truncate">{pulse.feature}</span>
                </div>
                <span className="font-mono text-xs text-ink-3 tabular-nums shrink-0">
                  {pulse.bpm} BPM
                </span>
              </div>

              <svg
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                className="fd-classic-svg"
                preserveAspectRatio="none"
                aria-label={`${pulse.name}波形，${pulse.feature}`}
              >
                {[60, 120, 180].map((gx) => (
                  <line
                    key={gx}
                    x1={gx}
                    y1={4}
                    x2={gx}
                    y2={svgHeight - 4}
                    stroke="rgba(130, 122, 106, 0.14)"
                    strokeWidth="1"
                  />
                ))}
                <line
                  x1={0}
                  y1={baselineY}
                  x2={svgWidth}
                  y2={baselineY}
                  stroke="rgba(130, 122, 106, 0.22)"
                  strokeWidth="1"
                />
                <path d={areaPath} fill={pulse.fill} />
                <path
                  d={linePath}
                  fill="none"
                  stroke={pulse.color}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          )
        })}
      </div>
    </section>
  )
}
