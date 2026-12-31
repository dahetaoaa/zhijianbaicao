import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Activity, AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PalpationDepth, PulseAnalysisResult, PulseChannelData, PulseChannelKey } from './mock-data'
import {
  formatResistance,
  FSR_SPEC,
  type FsrSensorPhase,
  type FsrTelemetryMap,
} from './fsrSensor'

interface PulseWaveCanvasProps {
  channels: Record<PulseChannelKey, PulseChannelData>
  bpm: number
  palpationDepth: PalpationDepth
  sensorPhase: FsrSensorPhase
  attemptCount: number
  telemetry: FsrTelemetryMap
  measureProgress: number
  result: PulseAnalysisResult | null
  onChangeDepth: (depth: PalpationDepth) => void
  onPlaceSensor: () => void
  onRetake: () => void
}

const DEPTH_OPTIONS: Array<{ key: PalpationDepth; label: string }> = [
  { key: 'fu', label: '浮取' },
  { key: 'zhong', label: '中取' },
  { key: 'chen', label: '沉取' },
]

const CHANNEL_STYLE: Record<PulseChannelKey, { color: string; fill: string; label: string }> = {
  cun: { color: '#2f5d50', fill: 'rgba(47, 93, 80, 0.11)', label: '寸 · 心肺' },
  guan: { color: '#b58b28', fill: 'rgba(181, 139, 40, 0.11)', label: '关 · 脾胃肝胆' },
  chi: { color: '#b8412f', fill: 'rgba(184, 65, 47, 0.10)', label: '尺 · 肾命' },
}

/** 合成符合中医脉图特征的单周期动脉脉搏波（主波 + 潮波 + 降中峡 + 重搏波） */
function samplePulseWave(phase: number, amplitude: number, sharpness: number, dicrotic: number): number {
  const t = ((phase % 1) + 1) % 1
  const systolic = Math.exp(-Math.pow((t - 0.18) / (0.068 / sharpness), 2))
  const tidal = 0.42 * Math.exp(-Math.pow((t - 0.32) / 0.085, 2))
  const notch = -0.14 * Math.exp(-Math.pow((t - 0.43) / 0.036, 2))
  const dicroticPeak = dicrotic * Math.exp(-Math.pow((t - 0.54) / 0.095, 2))
  const runoff = 0.08 * Math.sin(t * Math.PI)
  return (systolic + tidal + notch + dicroticPeak + runoff) * amplitude
}

export function PulseWaveCanvas({
  channels,
  bpm,
  palpationDepth,
  sensorPhase,
  attemptCount,
  telemetry,
  measureProgress,
  result,
  onChangeDepth,
  onPlaceSensor,
  onRetake,
}: PulseWaveCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)

  const paramsRef = useRef({ channels, bpm, palpationDepth, sensorPhase })
  paramsRef.current = { channels, bpm, palpationDepth, sensorPhase }

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    let width = container.clientWidth || 560
    let height = container.clientHeight || 240
    const resize = () => {
      width = Math.max(260, container.clientWidth)
      const measuredH = container.clientHeight
      height = measuredH > 120 ? measuredH : width < 480 ? 210 : 240
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(container)

    let rafId = 0
    const startMs = performance.now()
    const keys: PulseChannelKey[] = ['cun', 'guan', 'chi']

    const draw = (now: number) => {
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const dpr = canvas.width / width
      ctx.save()
      ctx.scale(dpr, dpr)
      ctx.clearRect(0, 0, width, height)

      const { channels: chs, bpm: curBpm, palpationDepth: depth, sensorPhase: phaseState } = paramsRef.current
      const elapsedSec = (now - startMs) / 1000
      const beatsPerSec = curBpm / 60

      // 根据 10*40MM@500g 薄膜传感器贴合阶段动态调整波形增益与噪声
      let activeGain = 0.04
      let noiseGain = 0.015
      if (phaseState === 'checking') {
        activeGain = 0.24
        noiseGain = 0.09
      } else if (phaseState === 'weak_signal') {
        activeGain = 0.14
        noiseGain = 0.085
      } else if (phaseState === 'aligned' || phaseState === 'measuring') {
        activeGain = 1.0
        noiseGain = 0.022
      } else if (phaseState === 'done') {
        activeGain = 0.94
        noiseGain = 0.012
      }

      const depthBoost: Record<PulseChannelKey, number> =
        depth === 'fu'
          ? { cun: 1.12, guan: 0.96, chi: 0.8 }
          : depth === 'chen'
            ? { cun: 0.84, guan: 1.0, chi: 1.16 }
            : { cun: 1.0, guan: 1.05, chi: 0.98 }

      // 宣纸细格
      ctx.strokeStyle = 'rgba(130, 122, 106, 0.13)'
      ctx.lineWidth = 1
      const vStep = 44
      for (let x = vStep; x < width; x += vStep) {
        ctx.beginPath()
        ctx.moveTo(x + 0.5, 8)
        ctx.lineTo(x + 0.5, height - 8)
        ctx.stroke()
      }

      const laneHeight = height / 3
      const visibleBeats = width < 480 ? 2.4 : 3.4

      keys.forEach((key, laneIdx) => {
        const ch = chs[key]
        const style = CHANNEL_STYLE[key]
        const strokeColor = phaseState === 'weak_signal' ? '#b8412f' : style.color
        const fillColor = phaseState === 'weak_signal' ? 'rgba(184, 65, 47, 0.08)' : style.fill
        const baselineY = laneIdx * laneHeight + laneHeight * 0.74
        const maxPeakPx = laneHeight * 0.52

        ctx.strokeStyle = 'rgba(130, 122, 106, 0.18)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(0, baselineY + 0.5)
        ctx.lineTo(width, baselineY + 0.5)
        ctx.stroke()

        ctx.fillStyle = strokeColor
        ctx.font = '600 13.5px "Noto Sans SC Variable", system-ui, sans-serif'
        ctx.fillText(style.label, 8, laneIdx * laneHeight + 20)

        const points: Array<[number, number]> = []
        const stepPx = 2
        for (let x = 0; x <= width; x += stepPx) {
          const timeOffset = ((x - width) / width) * visibleBeats
          const phase = elapsedSec * beatsPerSec + timeOffset + ch.phaseOffset
          const raw = samplePulseWave(phase, ch.amplitude * depthBoost[key], ch.sharpness, ch.dicrotic)
          const micro =
            (Math.sin(elapsedSec * 9.5 + x * 0.09 + laneIdx * 2.1) * 0.6 +
              Math.cos(elapsedSec * 17.2 + x * 0.16 + laneIdx) * 0.4) *
            noiseGain
          const y = baselineY - Math.max(-0.14, raw * activeGain + micro) * maxPeakPx
          points.push([x, y])
        }

        ctx.beginPath()
        ctx.moveTo(points[0][0], baselineY)
        for (let i = 0; i < points.length; i += 1) {
          ctx.lineTo(points[i][0], points[i][1])
        }
        ctx.lineTo(width, baselineY)
        ctx.closePath()
        ctx.fillStyle = fillColor
        ctx.fill()

        ctx.beginPath()
        for (let i = 0; i < points.length; i += 1) {
          if (i === 0) ctx.moveTo(points[i][0], points[i][1])
          else ctx.lineTo(points[i][0], points[i][1])
        }
        ctx.strokeStyle = strokeColor
        ctx.lineWidth = phaseState === 'weak_signal' ? 1.4 : 1.8
        ctx.lineJoin = 'round'
        ctx.stroke()

        const tail = points[points.length - 1]
        ctx.beginPath()
        ctx.arc(tail[0] - 2, tail[1], 3, 0, Math.PI * 2)
        ctx.fillStyle = strokeColor
        ctx.fill()
      })

      ctx.restore()
      rafId = window.requestAnimationFrame(draw)
    }

    rafId = window.requestAnimationFrame(draw)
    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(rafId)
    }
  }, [])

  const isWeak = sensorPhase === 'weak_signal'
  const isChecking = sensorPhase === 'checking'
  const isMeasuring = sensorPhase === 'measuring' || sensorPhase === 'aligned'
  const canPlace = sensorPhase === 'idle' || sensorPhase === 'weak_signal'
  const avgForce = Math.round((telemetry.cun.forceGrams + telemetry.guan.forceGrams + telemetry.chi.forceGrams) / 3)
  const avgRes = (telemetry.cun.resistanceKOhm + telemetry.guan.resistanceKOhm + telemetry.chi.resistanceKOhm) / 3

  return (
    <section className="fd-pulse-stage" aria-label="柔性薄膜压力传感器脉诊区">
      <div className="fd-stage-bar">
        <div className="fd-stage-status">
          <span
            className={`fd-dot ${
              isWeak ? 'is-warn' : isChecking || isMeasuring ? 'is-live' : sensorPhase === 'done' ? 'is-demo' : ''
            }`}
          />
          <span>
            {sensorPhase === 'idle'
              ? `${FSR_SPEC.model} · 待贴放薄膜传感器`
              : isChecking
                ? '正在检测贴合压力与阻值…'
                : isWeak
                  ? '信号微弱，请重新贴放'
                  : sensorPhase === 'aligned'
                    ? '传感器贴合良好（OK）'
                    : sensorPhase === 'measuring'
                      ? '贴合良好 · 脉波采集中'
                      : `${FSR_SPEC.model} · 脉图已定型`}
          </span>
        </div>

        <div className="fd-depth-switch" role="group" aria-label="切脉指力">
          {DEPTH_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => onChangeDepth(opt.key)}
              aria-pressed={palpationDepth === opt.key}
              className={`fd-depth-btn ${palpationDepth === opt.key ? 'is-active' : ''}`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 贴合反馈条：首次贴放固定提示「信号微弱，请重新贴放」，第二次提示贴合正常 */}
      <AnimatePresence mode="wait">
        {isWeak && (
          <motion.div
            key="weak-alert"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            role="alert"
            className="fd-fsr-alert is-warn"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0" />
              <span className="font-medium">信号微弱，请重新贴放</span>
            </div>
            <span className="font-mono text-sm tabular-nums opacity-90">
              均值 {avgForce}g（&lt;{FSR_SPEC.activationGrams}g 响应点）· {formatResistance(avgRes)}
            </span>
          </motion.div>
        )}
        {(sensorPhase === 'aligned' || sensorPhase === 'measuring') && (
          <motion.div
            key="ok-banner"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            role="status"
            className="fd-fsr-alert is-ok"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0" />
              <span className="font-medium">贴合良好（OK），正在采集脉波</span>
            </div>
            <span className="font-mono text-sm tabular-nums">
              静压 {avgForce}g · {formatResistance(avgRes)}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 手腕与三枚 10*40MM@500g 柔性薄膜压力传感器落位图 */}
      <div
        className={`fd-wrist-guide ${canPlace ? 'cursor-pointer' : ''}`}
        onClick={() => {
          if (canPlace) onPlaceSensor()
        }}
      >
        <svg viewBox="0 0 460 132" className="fd-wrist-svg" aria-hidden>
          {/* 腕部外轮廓 */}
          <path
            d="M24 88 Q120 78 220 78 Q320 78 436 86"
            fill="none"
            stroke="var(--line-2)"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M24 38 Q120 46 220 46 Q320 46 436 40"
            fill="none"
            stroke="var(--line-2)"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path d="M208 28 Q220 36 232 28" fill="none" stroke="var(--ink-3)" strokeWidth="1" opacity="0.55" />
          <text x="220" y="19" textAnchor="middle" fontSize="11.5" fill="var(--ink-3)">高骨（关位 · Φ7.5mm 敏感区）</text>

          {/* 桡动脉示意虚线 */}
          <line x1="92" y1="62" x2="352" y2="62" stroke="var(--cinnabar)" strokeWidth="1" strokeDasharray="3 4" opacity="0.4" />

          {/* 三枚 10*40MM 薄膜传感器（圆形黑膜头 + 40mm 柔性双引脚条带） */}
          {[
            { key: 'cun' as const, label: '寸', cx: 156, color: '#2f5d50' },
            { key: 'guan' as const, label: '关', cx: 220, color: '#b58b28' },
            { key: 'chi' as const, label: '尺', cx: 284, color: '#b8412f' },
          ].map((pt, idx) => {
            const padColor = isWeak ? '#b8412f' : pt.color
            const attached = sensorPhase !== 'idle'
            return (
              <g key={pt.key}>
                {/* 40mm 薄膜引线与双 Pin 引脚 */}
                <rect
                  x={pt.cx - 4.5}
                  y="73"
                  width="9"
                  height="42"
                  rx="2"
                  fill={attached ? 'rgba(224, 222, 214, 0.85)' : 'rgba(224, 222, 214, 0.4)'}
                  stroke={isWeak ? 'rgba(184, 65, 47, 0.55)' : 'var(--line-2)'}
                  strokeWidth="0.9"
                />
                <line x1={pt.cx - 1.8} y1="75" x2={pt.cx - 1.8} y2="112" stroke="var(--ink-3)" strokeWidth="0.8" opacity="0.45" />
                <line x1={pt.cx + 1.8} y1="75" x2={pt.cx + 1.8} y2="112" stroke="var(--ink-3)" strokeWidth="0.8" opacity="0.45" />
                <rect x={pt.cx - 3.2} y="114" width="2.2" height="5" fill="#9ca3af" />
                <rect x={pt.cx + 1} y="114" width="2.2" height="5" fill="#9ca3af" />

                {/* 脉动光圈 */}
                {(isMeasuring || isChecking || isWeak) && (
                  <circle
                    cx={pt.cx}
                    cy="62"
                    r={isMeasuring ? 20 : 17}
                    fill={padColor}
                    opacity={isWeak ? 0.18 : 0.14}
                    className="fd-pulse-ring"
                    style={{ animationDelay: `${idx * 0.25}s` }}
                  />
                )}

                {/* Φ10mm 外圈 + Φ7.5mm 柔性碳膜敏感区 */}
                <circle
                  cx={pt.cx}
                  cy="62"
                  r="13.5"
                  fill="var(--paper-2)"
                  stroke={padColor}
                  strokeWidth={attached ? '1.6' : '1.1'}
                  strokeDasharray={attached ? undefined : '3 3'}
                />
                <circle
                  cx={pt.cx}
                  cy="62"
                  r="9.8"
                  fill={isWeak ? 'rgba(184, 65, 47, 0.82)' : attached ? '#1d2622' : 'rgba(29, 38, 34, 0.16)'}
                />
                <text
                  x={pt.cx}
                  y="66.5"
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="600"
                  fill={attached ? '#f3f5ee' : padColor}
                >
                  {pt.label}
                </text>
              </g>
            )
          })}

          <text x="68" y="66" textAnchor="middle" fontSize="12" fill="var(--ink-3)">腕横纹</text>
          <text x="390" y="66" textAnchor="middle" fontSize="12" fill="var(--ink-3)">肘侧</text>
        </svg>

        <div className="fd-bpm-readout">
          <span className="text-sm text-ink-3">脉率</span>
          <strong className="font-mono text-4xl font-semibold tabular-nums text-pine-3">
            {isMeasuring
              ? bpm + Math.round(Math.sin(measureProgress / 9) * 2)
              : result
                ? bpm
                : '—'}
          </strong>
          <span className="font-mono text-xs text-ink-3">BPM</span>
        </div>
      </div>

      {/* 三枚 10*40MM@500g 贴片实时力敏遥测读数（无嵌套框线） */}
      <div className="fd-fsr-strip" aria-label="三路薄膜传感器实时读数">
        {(['cun', 'guan', 'chi'] as const).map((key) => {
          const item = telemetry[key]
          return (
            <div key={key} className="fd-fsr-cell">
              <div className="flex items-baseline gap-2">
                <span className="font-serif text-sm font-semibold text-ink">{item.name}片</span>
                <span className={`font-mono text-base font-semibold tabular-nums ${isWeak ? 'text-cinnabar' : item.ok ? 'text-pine-3' : 'text-ink-3'}`}>
                  {item.forceGrams}g
                </span>
              </div>
              <span className="font-mono text-xs tabular-nums text-ink-3">
                {formatResistance(item.resistanceKOhm)} · {item.voutVolts.toFixed(2)}V
              </span>
            </div>
          )
        })}
      </div>

      {(isChecking || isMeasuring) && (
        <div className="h-[2px] w-full bg-paper-3 overflow-hidden">
          <div
            className="h-full bg-pine transition-[width] duration-75"
            style={{ width: `${measureProgress}%` }}
          />
        </div>
      )}

      {/* 寸关尺实时波形 Canvas */}
      <div ref={containerRef} className="fd-canvas-wrap">
        <canvas ref={canvasRef} className="block w-full" />
      </div>

      {/* 底部采样控制 */}
      <div className="fd-stage-footer">
        <div className="flex items-center gap-3">
          {sensorPhase === 'done' ? (
            <Button variant="outline" size="default" onClick={onRetake}>
              <RotateCcw className="size-4" /> 重新把脉
            </Button>
          ) : isWeak ? (
            <Button variant="cinnabar" size="default" onClick={onPlaceSensor}>
              <RotateCcw className="size-4" /> 重新贴放并检测
            </Button>
          ) : (
            <Button size="default" disabled={isChecking || isMeasuring} onClick={onPlaceSensor}>
              <Activity className="size-4" />
              {isChecking
                ? '检测贴合信号…'
                : isMeasuring
                  ? `脉波采样 ${Math.round(measureProgress)}%`
                  : '贴放传感器并把脉'}
            </Button>
          )}
        </div>

        <span className="font-mono text-sm text-ink-3 tabular-nums">
          {isWeak
            ? `第 ${attemptCount} 次贴放 · 信号微弱`
            : isMeasuring
              ? `第 ${attemptCount} 次贴放 · OK`
              : result
                ? `${result.pulseTag} · ${FSR_SPEC.model}`
                : `${FSR_SPEC.model} · 3.3V / R1 ${FSR_SPEC.r1KOhm}kΩ`}
        </span>
      </div>
    </section>
  )
}
