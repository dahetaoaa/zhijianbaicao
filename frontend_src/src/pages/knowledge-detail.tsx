import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import { ArrowLeft, Camera, ClipboardPlus, Waypoints } from 'lucide-react'
import type { KnowledgeKind } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/misc'
import { PageTransition, Reveal } from '@/components/common/motion'
import { EntityChip, Seal, kindMeta } from '@/components/common/entity'
import { EmptyState } from '@/components/common/feedback'
import { SectionTitle } from '@/components/common/page-header'
import { useKnowledge } from '@/features/knowledge'
import { usePrescription } from '@/stores/prescription'

const KIND_BY_PATH: Record<string, KnowledgeKind> = { herb: 'herb', formula: 'formula', disease: 'disease' }

export default function KnowledgeDetailPage() {
  const { kind: kindPath = '', name = '' } = useParams()
  const kind = KIND_BY_PATH[kindPath]
  const { data: index, isLoading } = useKnowledge()
  const entry = index && kind ? index.get(kind, decodeURIComponent(name)) : undefined
  const { addHerb, setFormula } = usePrescription()
  const [expand, setExpand] = useState(false)

  if (isLoading)
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 md:px-6">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="mt-6 h-40 rounded-2xl" />
      </div>
    )
  if (!entry)
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 md:px-6">
        <EmptyState title="未找到该条目" description="可能是名称有误，或数据尚未收录。" action={<Button asChild variant="outline"><Link to="/knowledge">返回知识库</Link></Button>} />
      </div>
    )

  const meta = kindMeta[entry.kind]
  return (
    <PageTransition>
      <div className="mx-auto max-w-5xl px-4 py-10 md:px-6">
        <Link to="/knowledge" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-ink">
          <ArrowLeft className="size-4" /> 知识库
        </Link>

        <Reveal className="mt-4 flex flex-col gap-6 rounded-3xl border border-line bg-card p-6 shadow-paper md:flex-row md:items-start md:p-8">
          <Seal name={entry.name} size="xl" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={`border-transparent ${meta.tone}`}>
                {meta.label}
              </Badge>
              {'category' in entry && entry.category !== '其他' && <Badge variant="secondary">{entry.category}</Badge>}
            </div>
            <h1 className="mt-2 font-serif text-4xl font-semibold text-ink">{entry.name}</h1>
            {'function' in entry && <p className="mt-3 text-base leading-relaxed text-ink-2">{entry.function || (entry.kind === 'disease' ? '简介暂未收录' : '功效信息暂未收录')}</p>}
            <div className="mt-5 flex flex-wrap gap-2">
              <Button variant="outline" asChild>
                <Link to={`/graph/${kindPath}/${encodeURIComponent(entry.name)}`}>
                  <Waypoints /> 查看图谱
                </Link>
              </Button>
              {entry.kind === 'herb' && (
                <Button
                  variant="soft"
                  onClick={() => {
                    addHerb(entry.name)
                    toast.success(`已将「${entry.name}」加入处方单`)
                  }}
                >
                  <ClipboardPlus /> 加入处方
                </Button>
              )}
              {entry.kind === 'formula' && entry.herbs.length > 0 && (
                <>
                  <Button asChild>
                    <Link to={`/verify?formula=${encodeURIComponent(entry.name)}`}>
                      <Camera /> 核验此方
                    </Link>
                  </Button>
                  <Button
                    variant="soft"
                    onClick={() => {
                      setFormula(entry.name, entry.herbs)
                      toast.success(`已按「${entry.name}」生成处方单`)
                    }}
                  >
                    <ClipboardPlus /> 生成处方单
                  </Button>
                </>
              )}
            </div>
          </div>
        </Reveal>

        <div className="mt-8 grid gap-8 md:grid-cols-2">
          {entry.kind === 'herb' && (
            <Reveal delay={0.05} className="md:col-span-2">
              <SectionTitle title="关联方剂" hint={`${entry.formulas.length} 张`} />
              {entry.formulas.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">暂无收录的方剂。</p>
              ) : (
                <>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(expand ? entry.formulas : entry.formulas.slice(0, 40)).map((f) => (
                      <EntityChip key={f} kind="formula" name={f} />
                    ))}
                  </div>
                  {entry.formulas.length > 40 && (
                    <Button variant="ghost" size="sm" className="mt-3" onClick={() => setExpand((v) => !v)}>
                      {expand ? '收起' : `展开全部 ${entry.formulas.length} 张`}
                    </Button>
                  )}
                </>
              )}
            </Reveal>
          )}

          {entry.kind === 'formula' && (
            <>
              <Reveal delay={0.05}>
                <SectionTitle title="组成药材" hint={`${entry.herbs.length} 味`} />
                <div className="mt-3 flex flex-wrap gap-2">
                  {entry.herbs.map((h) => (
                    <EntityChip key={h} kind="herb" name={h} muted={!index?.herbMap.has(h)} />
                  ))}
                </div>
                {entry.herbs.length > 0 && (
                  <ul className="mt-5 space-y-2 text-sm">
                    {entry.herbs.map((h) => {
                      const he = index?.herbMap.get(h)
                      return (
                        <li key={h} className="grid grid-cols-[5rem_1fr] gap-3 rounded-lg border border-line bg-paper-2 px-3 py-2">
                          <span className="font-medium text-ink">{h}</span>
                          <span className="text-muted-foreground">{he?.function || '—'}</span>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </Reveal>
              <Reveal delay={0.1}>
                <SectionTitle title="主治病症" hint={entry.diseases.length ? `${entry.diseases.length} 项` : undefined} />
                {entry.diseases.length === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">病症关联暂未收录，可参考上方功效说明。</p>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {entry.diseases.map((d) => (
                      <EntityChip key={d} kind="disease" name={d} />
                    ))}
                  </div>
                )}
              </Reveal>
            </>
          )}

          {entry.kind === 'disease' && (
            <Reveal delay={0.03} className="md:col-span-2">
              <div className="grid gap-4 sm:grid-cols-2">
                {([
                  ['症状表现', entry.symptoms],
                  ['病因病机', entry.causes],
                  ['常见分型', entry.types],
                  ['调理思路', entry.care],
                ] as const)
                  .filter(([, v]) => v)
                  .map(([title, text]) => (
                    <div key={title} className="rounded-xl border border-line bg-card p-4 shadow-paper">
                      <div className="text-xs tracking-widest text-pine-3">{title}</div>
                      <p className="mt-2 text-sm leading-relaxed text-ink-2">{text}</p>
                    </div>
                  ))}
              </div>
              {entry.note && (
                <p className="mt-4 rounded-xl border border-cinnabar/25 bg-cinnabar/5 px-4 py-3 text-sm leading-relaxed text-cinnabar">
                  注意：{entry.note}
                </p>
              )}
            </Reveal>
          )}

          {entry.kind === 'disease' && (
            <Reveal delay={0.05} className="md:col-span-2">
              <SectionTitle title="推荐方剂" hint={`${entry.formulas.length} 张`} />
              <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                {entry.formulas.map((f) => {
                  const fe = index?.formulaMap.get(f)
                  return (
                    <li key={f}>
                      <Link to={`/knowledge/formula/${encodeURIComponent(f)}`} className="block h-full rounded-xl border border-line bg-card p-4 transition-all hover:border-pine/40 hover:shadow-paper">
                        <div className="flex items-center justify-between">
                          <span className="font-serif text-lg font-semibold text-ink">{f}</span>
                          {fe && <span className="font-mono text-xs text-muted-foreground">{fe.herbs.length} 味</span>}
                        </div>
                        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{fe?.function || fe?.herbs.join('、') || '—'}</p>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </Reveal>
          )}
        </div>
      </div>
    </PageTransition>
  )
}
