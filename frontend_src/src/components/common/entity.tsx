import { Link } from 'react-router'
import { Leaf, ScrollText, Stethoscope, type LucideIcon } from 'lucide-react'
import { cn, hash } from '@/lib/utils'
import type { KnowledgeKind } from '@/api/types'

const seals = ['bg-cinnabar', 'bg-pine', 'bg-[oklch(0.5_0.1_80)]', 'bg-pine-3']

/** 印章式首字符：中医药主题的“图标”，无需图片也能识别药材 */
export function Seal({ name, size = 'md', className }: { name: string; size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string }) {
  const s = { sm: 'size-8 text-sm rounded', md: 'size-11 text-lg rounded-md', lg: 'size-16 text-2xl rounded-lg', xl: 'size-24 text-4xl rounded-xl' }[size]
  const tone = seals[hash(name) % seals.length]
  return (
    <span className={cn('inline-grid place-items-center font-serif font-semibold text-paper-2 shadow-inner select-none shrink-0', s, tone, className)} aria-hidden>
      {name.slice(0, 1)}
    </span>
  )
}

export const kindMeta: Record<KnowledgeKind, { label: string; icon: LucideIcon; tone: string; path: string }> = {
  herb: { label: '药材', icon: Leaf, tone: 'text-pine bg-pine-soft', path: 'herb' },
  formula: { label: '方剂', icon: ScrollText, tone: 'text-[oklch(0.5_0.1_80)] bg-gold-soft', path: 'formula' },
  disease: { label: '病症', icon: Stethoscope, tone: 'text-cinnabar bg-cinnabar-soft', path: 'disease' },
}

export function entryPath(kind: KnowledgeKind, name: string) {
  return `/knowledge/${kindMeta[kind].path}/${encodeURIComponent(name)}`
}

/** 可点击的药材 / 方剂标签 */
export function EntityChip({
  kind,
  name,
  className,
  active,
  muted,
  onClick,
}: {
  kind: KnowledgeKind
  name: string
  className?: string
  active?: boolean
  muted?: boolean
  onClick?: () => void
}) {
  const base = cn(
    'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm transition-colors',
    active ? 'border-pine bg-pine text-paper-2' : muted ? 'border-line text-muted-foreground bg-transparent' : 'border-line bg-paper-2 hover:border-pine/50 hover:bg-pine-soft/50 text-ink',
    className,
  )
  const Icon = kindMeta[kind].icon
  if (onClick)
    return (
      <button type="button" className={cn(base, 'cursor-pointer')} onClick={onClick}>
        <Icon className="size-3.5 opacity-70" />
        {name}
      </button>
    )
  return (
    <Link to={entryPath(kind, name)} className={base}>
      <Icon className="size-3.5 opacity-70" />
      {name}
    </Link>
  )
}
