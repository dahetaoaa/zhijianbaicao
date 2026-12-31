import { cn } from '@/lib/utils'
import { Reveal } from './motion'

/** 页面标题区：左侧竖排小字 + 大标题 + 说明，统一各页的开场 */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: string
  title: string
  description?: string
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <Reveal className={cn('flex flex-col gap-4 md:flex-row md:items-end md:justify-between', className)}>
      <div className="flex items-start gap-4">
        {eyebrow && (
          <span className="hidden md:inline-flex vertical-text text-xs font-medium text-pine/70 pt-1 select-none" aria-hidden>
            {eyebrow}
          </span>
        )}
        <div>
          {eyebrow && <div className="md:hidden text-xs font-medium tracking-[0.3em] text-pine/70 mb-2">{eyebrow}</div>}
          <h1 className="font-serif text-3xl md:text-4xl font-semibold tracking-tight text-ink text-balance">{title}</h1>
          {description && <p className="mt-2 max-w-2xl text-sm md:text-base text-muted-foreground leading-relaxed text-balance">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </Reveal>
  )
}

export function SectionTitle({ title, hint, className }: { title: string; hint?: string; className?: string }) {
  return (
    <div className={cn('flex items-baseline gap-3', className)}>
      <h2 className="font-serif text-xl font-semibold text-ink">{title}</h2>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  )
}
