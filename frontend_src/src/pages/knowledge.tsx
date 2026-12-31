import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { motion } from 'motion/react'
import { Search, Waypoints, ArrowRight, BookOpen } from 'lucide-react'
import type { KnowledgeEntry, KnowledgeKind } from '@/api/types'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/misc'
import { PageHeader } from '@/components/common/page-header'
import { PageTransition, Reveal, stagger } from '@/components/common/motion'
import { Seal, entryPath, kindMeta } from '@/components/common/entity'
import { EmptyState, StatTile } from '@/components/common/feedback'
import { useKnowledge } from '@/features/knowledge'

const PAGE = 48
type Filter = 'all' | KnowledgeKind

export default function KnowledgePage() {
  const { data: index, isLoading, error } = useKnowledge()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const kind = (params.get('kind') as Filter) || 'all'
  const cat = params.get('cat') ?? ''
  const [limit, setLimit] = useState(PAGE)

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k)
    setParams(next, { replace: true })
    setLimit(PAGE)
  }

  const categories = useMemo(() => (kind === 'herb' ? index?.herbCategories : kind === 'formula' ? index?.formulaCategories : undefined) ?? [], [index, kind])

  const results = useMemo<KnowledgeEntry[]>(() => {
    if (!index) return []
    let list = index.search(q, kind === 'all' ? undefined : kind, q.trim() ? 400 : 100_000)
    if (cat && kind !== 'all' && kind !== 'disease') list = list.filter((e) => 'category' in e && e.category === cat)
    if (!q.trim() && kind === 'all') {
      // 默认页：关联最多的药材优先，再病症、方剂
      const herbs = index.herbs.filter((h) => h.function).sort((a, b) => b.formulas.length - a.formulas.length)
      list = [...herbs, ...index.diseases, ...index.formulas.filter((f) => f.function && f.herbs.length > 0)]
    }
    return list
  }, [index, q, kind, cat])

  return (
    <PageTransition>
      <div className="mx-auto max-w-7xl px-4 py-10 md:px-6">
        <PageHeader
          eyebrow="本草"
          title="本草知识库"
          description="药材、方剂、病症三类条目相互关联。搜一味药，能看到它入了哪些方；点一张方，能看到它治什么病。"
          actions={
            <Button variant="outline" asChild>
              <Link to="/graph">
                <Waypoints /> 知识图谱
              </Link>
            </Button>
          }
        />

        <Reveal delay={0.05} className="mt-8 grid grid-cols-3 gap-3">
          <StatTile label="药材" value={index ? index.stats.herbs.toLocaleString() : '—'} />
          <StatTile label="方剂" value={index ? index.stats.formulas.toLocaleString() : '—'} />
          <StatTile label="病症" value={index ? index.stats.diseases : '—'} />
        </Reveal>

        <Reveal delay={0.1} className="mt-6 space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => update({ q: e.target.value })}
              placeholder="搜索药材、方剂、病症，或功效关键词，如「安神」"
              className="h-14 rounded-2xl pl-12 text-base shadow-paper"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Tabs value={kind} onValueChange={(v) => update({ kind: v === 'all' ? '' : v, cat: '' })}>
              <TabsList>
                <TabsTrigger value="all">全部</TabsTrigger>
                <TabsTrigger value="herb">药材</TabsTrigger>
                <TabsTrigger value="formula">方剂</TabsTrigger>
                <TabsTrigger value="disease">病症</TabsTrigger>
              </TabsList>
            </Tabs>
            {categories.length > 0 && (
              <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
                <Chip active={!cat} onClick={() => update({ cat: '' })}>
                  全部分类
                </Chip>
                {categories.map((c) => (
                  <Chip key={c} active={cat === c} onClick={() => update({ cat: c })}>
                    {c}
                  </Chip>
                ))}
              </div>
            )}
          </div>
        </Reveal>

        <div className="mt-6">
          {isLoading ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 12 }).map((_, i) => (
                <Skeleton key={i} className="h-36 rounded-2xl" />
              ))}
            </div>
          ) : error ? (
            <EmptyState icon={BookOpen} title="知识库加载失败" description={error instanceof Error ? error.message : '请稍后重试'} />
          ) : results.length === 0 ? (
            <EmptyState icon={Search} title="没有找到相关条目" description="试试更短的关键词，或切换到「全部」分类。" />
          ) : (
            <>
              <div className="mb-3 text-xs text-muted-foreground">共 {results.length.toLocaleString()} 条</div>
              <motion.div key={`${q}-${kind}-${cat}`} variants={stagger.container} initial="hidden" animate="show" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {results.slice(0, limit).map((e) => (
                  <motion.div key={`${e.kind}:${e.name}`} variants={stagger.item}>
                    <EntryCard e={e} />
                  </motion.div>
                ))}
              </motion.div>
              {results.length > limit && (
                <div className="mt-6 text-center">
                  <Button variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
                    加载更多 <span className="text-muted-foreground">（还有 {results.length - limit}）</span>
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </PageTransition>
  )
}

function Chip({ active, onClick, children }: { active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'shrink-0 rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer',
        active ? 'border-pine bg-pine text-paper-2' : 'border-line bg-paper-2 text-ink-2 hover:border-pine/50',
      )}
    >
      {children}
    </button>
  )
}

function EntryCard({ e }: { e: KnowledgeEntry }) {
  const meta = kindMeta[e.kind]
  return (
    <Link to={entryPath(e.kind, e.name)} className="group flex h-full flex-col rounded-2xl border border-line bg-card p-4 shadow-paper transition-all hover:-translate-y-0.5 hover:border-pine/40 hover:shadow-lift">
      <div className="flex items-start gap-3">
        <Seal name={e.name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate font-serif text-lg font-semibold text-ink">{e.name}</h3>
          </div>
          <div className="mt-1 flex flex-wrap gap-1">
            <Badge variant="outline" className={cn('border-transparent', meta.tone)}>
              {meta.label}
            </Badge>
            {'category' in e && e.category !== '其他' && <Badge variant="secondary">{e.category}</Badge>}
          </div>
        </div>
      </div>
      <p className="mt-3 line-clamp-2 flex-1 text-sm leading-relaxed text-muted-foreground">
        {e.kind === 'disease' ? `推荐方剂：${e.formulas.join('、')}` : e.function || (e.kind === 'formula' ? `组成：${e.herbs.join('、')}` : '功效信息暂未收录')}
      </p>
      <div className="mt-3 flex items-center justify-between text-xs text-ink-3">
        <span>
          {e.kind === 'herb' && `入 ${e.formulas.length} 方`}
          {e.kind === 'formula' && `${e.herbs.length} 味 · 主治 ${e.diseases.length} 症`}
          {e.kind === 'disease' && `${e.formulas.length} 张方剂`}
        </span>
        <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
      </div>
    </Link>
  )
}
