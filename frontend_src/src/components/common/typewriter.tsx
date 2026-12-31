import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { cn } from '@/lib/utils'

/** 打字机效果：长文本自动加速，总时长控制在 3 秒内 */
export function Typewriter({ text, onDone, className, enabled = true }: { text: string; onDone?: () => void; className?: string; enabled?: boolean }) {
  const [n, setN] = useState(enabled ? 0 : text.length)
  useEffect(() => {
    if (!enabled) {
      setN(text.length)
      onDone?.()
      return
    }
    setN(0)
    const total = Math.min(3000, Math.max(600, text.length * 40))
    const step = Math.max(1, Math.ceil(text.length / (total / 30)))
    const id = window.setInterval(() => {
      setN((v) => {
        const next = Math.min(text.length, v + step)
        if (next >= text.length) {
          window.clearInterval(id)
          onDone?.()
        }
        return next
      })
    }, 30)
    return () => window.clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, enabled])
  return (
    <span className={className}>
      {text.slice(0, n)}
      {n < text.length && <span className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-current" />}
    </span>
  )
}

/** 语音波形：说话或聆听时的动态条 */
export function Waveform({ active, bars = 24, className, tone = 'bg-pine' }: { active: boolean; bars?: number; className?: string; tone?: string }) {
  return (
    <div className={cn('flex h-10 items-center justify-center gap-[3px]', className)} aria-hidden>
      {Array.from({ length: bars }).map((_, i) => (
        <motion.span
          key={i}
          className={cn('w-[3px] rounded-full', tone)}
          animate={active ? { height: ['20%', `${35 + ((i * 37) % 60)}%`, '20%'] } : { height: '14%' }}
          transition={active ? { duration: 0.7 + ((i * 13) % 5) * 0.1, repeat: Infinity, ease: 'easeInOut', delay: (i % 6) * 0.06 } : { duration: 0.3 }}
        />
      ))}
    </div>
  )
}
