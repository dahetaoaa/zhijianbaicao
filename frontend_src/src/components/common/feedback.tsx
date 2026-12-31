import { Loader2, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon
  title: string
  description?: string
  action?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-line-2 px-6 py-14 text-center', className)}>
      {Icon && (
        <div className="grid size-12 place-items-center rounded-full bg-paper-3 text-ink-3">
          <Icon className="size-5" />
        </div>
      )}
      <div className="font-serif text-lg font-medium text-ink">{title}</div>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <div className={cn('inline-flex items-center gap-2 text-sm text-muted-foreground', className)}>
      <Loader2 className="size-4 animate-spin" />
      {label}
    </div>
  )
}

export function StatTile({ label, value, hint, className }: { label: string; value: React.ReactNode; hint?: string; className?: string }) {
  return (
    <div className={cn('rounded-xl border border-line bg-card px-4 py-3 shadow-paper', className)}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink leading-none">{value}</div>
      {hint && <div className="mt-1.5 text-[11px] text-ink-3">{hint}</div>}
    </div>
  )
}

/** 数据来源标注，避免评委追问时无法说明 */
export function SourceNote({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn('text-[11px] text-ink-3', className)}>数据来源：{children}</p>
}
