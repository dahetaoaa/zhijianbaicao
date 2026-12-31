import { motion } from 'motion/react'
import { cn } from '@/lib/utils'

/** 置信度环：SVG 描边动画，从 0 填充到目标值 */
export function ConfidenceRing({
  value,
  size = 120,
  stroke = 9,
  className,
  label,
}: {
  value: number
  size?: number
  stroke?: number
  className?: string
  label?: string
}) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const v = Math.max(0, Math.min(1, value))
  const tone = v >= 0.85 ? 'var(--pine)' : v >= 0.6 ? 'var(--gold)' : 'var(--cinnabar)'
  return (
    <div className={cn('relative inline-grid place-items-center', className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - v) }}
          transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="font-mono text-2xl font-semibold tabular-nums text-ink leading-none">{Math.round(v * 100)}<span className="text-sm">%</span></div>
          {label && <div className="mt-1 text-[11px] text-muted-foreground">{label}</div>}
        </div>
      </div>
    </div>
  )
}

/** 置信度条，用于 Top-K 对比 */
export function ConfidenceBar({ value, className, delay = 0 }: { value: number; className?: string; delay?: number }) {
  const v = Math.max(0, Math.min(1, value))
  return (
    <div className={cn('h-2 w-full overflow-hidden rounded-full bg-paper-3', className)}>
      <motion.div
        className="h-full rounded-full bg-pine"
        initial={{ width: 0 }}
        animate={{ width: `${v * 100}%` }}
        transition={{ duration: 0.9, delay, ease: [0.22, 1, 0.36, 1] }}
      />
    </div>
  )
}
