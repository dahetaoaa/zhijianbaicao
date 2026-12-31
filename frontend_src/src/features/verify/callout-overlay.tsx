import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, animate, motion, useMotionValue, usePresence, useSpring, useTransform, type MotionValue } from 'motion/react'
import type { FormulaCheckResult } from '@/api/types'
import { useElementSize } from '@/hooks/useElementSize'
import { CalloutTracker, TRACK_GRACE, layoutCallouts, mergeDetections, type Placement, type Rect, type Track } from './callouts'

interface Props {
  result: FormulaCheckResult | null
  frameSize: { w: number; h: number }
  targets: string[]
  /** 需要避让的区域（相对舞台，按舞台尺寸计算），如左下角状态角标 */
  obstacles?: (size: { width: number; height: number }) => Rect[]
}

const SERIF = "'Noto Serif SC Variable', 'Songti SC', 'STSong', serif"
const TRACKING = 0.06

/**
 * 核验画面标注层：中心点 + 引线 + 药材名，替代默认的检测框。
 * 检测结果约每秒一帧，标注位置用弹簧插值，看起来是连续跟随而不是逐帧跳动。
 */
export function CalloutOverlay({ result, frameSize, targets, obstacles }: Props) {
  const { ref, width, height } = useElementSize<HTMLDivElement>()
  const tracker = useRef(new CalloutTracker())
  const lastResult = useRef<FormulaCheckResult | null>(null)
  const prevChoice = useRef(new Map<number, number>())
  const [tracks, setTracks] = useState<Track[]>([])

  useEffect(() => {
    if (result === lastResult.current) return
    lastResult.current = result
    if (!result) {
      tracker.current.clear()
      prevChoice.current.clear()
      setTracks([])
      return
    }
    setTracks(tracker.current.update(mergeDetections(result.detections, frameSize.w), frameSize.w))
  }, [result, frameSize.w])

  const fs = clamp(width / 58, 13, 18)
  const labelH = Math.round(fs * 1.8)

  const placements = useMemo(() => {
    if (!width || !height) return []
    // 与 <video object-cover> 一致的映射
    const s = Math.max(width / frameSize.w, height / frameSize.h)
    const ox = (width - frameSize.w * s) / 2
    const oy = (height - frameSize.h * s) / 2
    const items = tracks.map((t) => ({
      id: t.id,
      anchor: { x: t.cx * s + ox, y: t.cy * s + oy },
      box: { x: t.box.x * s + ox, y: t.box.y * s + oy, w: t.box.w * s, h: t.box.h * s },
      width: labelWidth(t.name, fs, !targets.includes(t.name)),
    }))
    const out = layoutCallouts(items, {
      bounds: { x: 0, y: 0, w: width, h: height },
      labelH,
      gap: Math.round(fs * 0.9),
      base: clamp(width * 0.05, 30, 64),
      obstacles: obstacles?.({ width, height }),
      prev: prevChoice.current,
    })
    prevChoice.current = new Map(out.map((p) => [p.id, p.candidate]))
    return out
  }, [tracks, width, height, frameSize.w, frameSize.h, fs, labelH, targets, obstacles])

  const byId = new Map(tracks.map((t) => [t.id, t]))

  return (
    <div ref={ref} className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <AnimatePresence>
        {placements.map((p) => {
          const t = byId.get(p.id)!
          return <Callout key={p.id} name={t.name} extra={!targets.includes(t.name)} lost={t.missed >= TRACK_GRACE} placement={p} fs={fs} />
        })}
      </AnimatePresence>
    </div>
  )
}

const SPRING = { stiffness: 140, damping: 24, mass: 0.9 }

function Callout({ name, extra, lost, placement: p, fs }: { name: string; extra: boolean; lost: boolean; placement: Placement; fs: number }) {
  const [isPresent, safeToRemove] = usePresence()
  const color = extra ? 'var(--cinnabar)' : 'var(--pine)'

  const ax = useSpring(p.anchor.x, SPRING)
  const ay = useSpring(p.anchor.y, SPRING)
  const ex = useSpring(p.elbow.x, SPRING)
  const ey = useSpring(p.elbow.y, SPRING)
  const lx = useSpring(p.label.x, SPRING)
  useEffect(() => {
    ax.set(p.anchor.x)
    ay.set(p.anchor.y)
    ex.set(p.elbow.x)
    ey.set(p.elbow.y)
    lx.set(p.label.x)
  }, [p, ax, ay, ex, ey, lx])

  // 展开进度：0 → 1 依次是 落点 → 引线伸出 → 下划线铺开、文字随之展开；移除时倒放收回
  const reveal = useMotionValue(0)
  useEffect(() => {
    if (isPresent) {
      const c = animate(reveal, 1, { duration: 0.85, ease: [0.22, 1, 0.36, 1] })
      return () => c.stop()
    }
    const c = animate(reveal, 0, { duration: 0.32, ease: [0.4, 0, 1, 1] })
    void c.then(safeToRemove)
    return () => c.stop()
  }, [isPresent, reveal, safeToRemove])

  const W = p.label.w
  const H = p.label.h
  const geo = useTransform([ax, ay, ex, ey, lx, reveal] as MotionValue<number>[], (v: number[]) => leaderPath(v[0], v[1], v[2], v[3], v[4], W, v[5]))
  const d = useTransform(geo, (g) => g.d)
  const unroll = useTransform(geo, (g) => g.unroll)
  const dotR = useTransform(reveal, [0, 0.16, 0.24], [0, fs * 0.36, fs * 0.3])
  const ping = useTransform(reveal, [0.05, 0.6], [fs * 0.3, fs * 1.3])
  const pingOpacity = useTransform(reveal, [0.05, 0.2, 0.6], [0, 0.5, 0])
  const ly = useTransform(ey, (v) => v - H)
  const clipPath = useTransform(unroll, (u) => (p.side > 0 ? `inset(-2px ${(1 - u) * 100}% -2px 0)` : `inset(-2px 0 -2px ${(1 - u) * 100}%)`))
  const textOpacity = useTransform(unroll, [0.15, 0.9], [0, 1])

  return (
    <motion.div className="absolute inset-0" animate={{ opacity: lost ? 0.45 : 1 }} transition={{ duration: 0.4 }}>
      <svg className="absolute inset-0 h-full w-full overflow-visible">
        {/* 浅色描边垫底，保证引线在深色桌面和浅色药材上都清晰 */}
        <motion.path d={d} fill="none" stroke="var(--paper-2)" strokeOpacity={0.85} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
        <motion.path d={d} fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
        <motion.circle cx={ax} cy={ay} r={ping} fill="none" stroke={color} strokeWidth={1.5} style={{ opacity: pingOpacity }} />
        <motion.circle cx={ax} cy={ay} r={dotR} fill={color} stroke="var(--paper-2)" strokeWidth={2} />
      </svg>
      <motion.div
        className="absolute left-0 top-0 flex items-center gap-[0.35em] rounded-t-[5px] bg-paper-2/90 shadow-[0_1px_2px_oklch(0.3_0.02_80/0.12)] backdrop-blur-[2px]"
        style={{ x: lx, y: ly, width: W, height: H - 1, paddingInline: fs * 0.6, clipPath }}
      >
        <motion.span
          className="whitespace-nowrap font-serif font-semibold leading-none"
          style={{ fontSize: fs, letterSpacing: `${TRACKING}em`, color: extra ? 'var(--cinnabar)' : 'var(--pine-3)', opacity: textOpacity }}
        >
          {name}
        </motion.span>
        {extra && (
          <motion.span className="seal shrink-0 leading-none" style={{ fontSize: fs * 0.62, width: fs * 0.95, height: fs * 0.95, opacity: textOpacity }} title="不在当前方剂内">
            外
          </motion.span>
        )}
      </motion.div>
    </motion.div>
  )
}

/** 按展开进度截取「锚点 → 折点 → 下划线远端」这条折线；unroll 为下划线（及文字）已铺开的比例 */
function leaderPath(ax: number, ay: number, ex: number, ey: number, lx: number, w: number, r: number) {
  const far = Math.abs(ex - lx) < Math.abs(ex - (lx + w)) ? lx + w : lx
  const l1 = Math.hypot(ex - ax, ey - ay)
  const l2 = Math.abs(far - ex)
  const t = clamp((r - 0.12) / 0.88, 0, 1) * (l1 + l2)
  if (t <= 0) return { d: `M${ax},${ay}`, unroll: 0 }
  if (t <= l1) {
    const k = t / Math.max(l1, 1e-6)
    return { d: `M${ax},${ay}L${ax + (ex - ax) * k},${ay + (ey - ay) * k}`, unroll: 0 }
  }
  const u = l2 > 0 ? (t - l1) / l2 : 1
  return { d: `M${ax},${ay}L${ex},${ey}L${ex + (far - ex) * u},${ey}`, unroll: u }
}

let ctx: CanvasRenderingContext2D | null = null
const widthCache = new Map<string, number>()
function labelWidth(name: string, fs: number, extra: boolean) {
  const key = `${name}|${fs}|${extra}`
  const hit = widthCache.get(key)
  if (hit) return hit
  ctx ??= document.createElement('canvas').getContext('2d')
  let text = name.length * fs
  if (ctx) {
    ctx.font = `600 ${fs}px ${SERIF}`
    text = ctx.measureText(name).width
  }
  const w = Math.ceil(text + name.length * fs * TRACKING + fs * 1.2 + (extra ? fs * 1.3 : 0))
  widthCache.set(key, w)
  return w
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(Math.max(v, lo), hi)
}
