import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import ForceGraph2D, { type ForceGraphMethods, type NodeObject } from 'react-force-graph-2d'
import { Search, Camera, ArrowUpRight, Focus } from 'lucide-react'
import type { KnowledgeKind } from '@/api/types'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/common/page-header'
import { PageTransition, Reveal } from '@/components/common/motion'
import { entryPath, kindMeta } from '@/components/common/entity'
import { Spinner } from '@/components/common/feedback'
import { buildGraph, useKnowledge, type GraphNode } from '@/features/knowledge'
import { useElementSize } from '@/hooks/useElementSize'

const KIND_BY_PATH: Record<string, KnowledgeKind> = { herb: 'herb', formula: 'formula', disease: 'disease' }
const COLORS: Record<KnowledgeKind, string> = { herb: '#3f7a68', formula: '#c9a227', disease: '#b8412f' }
const DEFAULT_FOCUS: [KnowledgeKind, string] = ['herb', '当归']

type GNode = NodeObject<GraphNode>

export default function GraphPage() {
  const { kind: kindPath, name } = useParams()
  const nav = useNavigate()
  const { data: index, isLoading } = useKnowledge()
  const [q, setQ] = useState('')
  const [breadth, setBreadth] = useState<12 | 18 | 30>(18)
  const [hover, setHover] = useState<GNode | null>(null)
  const fgRef = useRef<ForceGraphMethods<GNode> | undefined>(undefined)
  const { ref: boxRef, width, height } = useElementSize<HTMLDivElement>()

  const focus = useMemo<[KnowledgeKind, string]>(() => {
    const k = kindPath ? KIND_BY_PATH[kindPath] : undefined
    if (k && name) return [k, decodeURIComponent(name)]
    if (index && !index.herbMap.has(DEFAULT_FOCUS[1])) return ['herb', index.herbs.find((h) => h.formulas.length > 5)?.name ?? index.herbs[0]?.name ?? '']
    return DEFAULT_FOCUS
  }, [kindPath, name, index])

  const data = useMemo(() => (index ? buildGraph(index, focus[0], focus[1], { l1: breadth, l2: Math.max(3, Math.round(breadth / 3)) }) : { nodes: [], links: [] }), [index, focus, breadth])
  const entry = index?.get(focus[0], focus[1])
  const results = useMemo(() => (index && q.trim() ? index.search(q, undefined, 8) : []), [index, q])

  useEffect(() => {
    const t = window.setTimeout(() => fgRef.current?.zoomToFit(600, 60), 700)
    return () => window.clearTimeout(t)
  }, [data])

  const go = (kind: KnowledgeKind, n: string) => {
    setQ('')
    nav(`/graph/${kindMeta[kind].path}/${encodeURIComponent(n)}`)
  }

  const draw = useCallback(
    (node: GNode, ctx: CanvasRenderingContext2D, scale: number) => {
      const r = Math.sqrt(node.val) * 2.2
      const x = node.x ?? 0
      const y = node.y ?? 0
      const color = COLORS[node.kind]
      const isRoot = node.depth === 0
      const isHover = hover?.id === node.id

      if (isRoot || isHover) {
        ctx.beginPath()
        ctx.arc(x, y, r + 5, 0, 2 * Math.PI)
        ctx.fillStyle = color + '33'
        ctx.fill()
      }
      ctx.beginPath()
      ctx.arc(x, y, r, 0, 2 * Math.PI)
      ctx.fillStyle = color
      ctx.fill()
      if (isRoot) {
        ctx.lineWidth = 1.5
        ctx.strokeStyle = '#f6f1e7'
        ctx.stroke()
      }

      const showLabel = isRoot || isHover || node.depth === 1 || scale > 2.2
      if (showLabel) {
        const fs = Math.max(isRoot ? 14 : 11, 12 / scale)
        ctx.font = `${isRoot ? 600 : 500} ${fs}px "Noto Sans SC Variable", "PingFang SC", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        const label = node.name
        const w = ctx.measureText(label).width
        const pad = 3
        ctx.fillStyle = 'rgba(251,248,242,0.9)'
        ctx.fillRect(x - w / 2 - pad, y + r + 2, w + pad * 2, fs + pad)
        ctx.fillStyle = isRoot ? '#1f423a' : '#2b3431'
        ctx.fillText(label, x, y + r + 2 + pad / 2)
      }
    },
    [hover],
  )

  return (
    <PageTransition>
      <div className="mx-auto max-w-7xl px-4 py-10 md:px-6">
        <PageHeader
          eyebrow="图谱"
          title="本草知识图谱"
          description="以一个实体为中心向外展开两层关系。绿色是药材，金色是方剂，红色是病症。拖拽可移动，滚轮缩放，点击任意节点切换中心。"
        />

        <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_320px]">
          <Reveal delay={0.05}>
            <div className="relative overflow-hidden rounded-2xl border border-line bg-[oklch(0.985_0.008_85)] shadow-paper">
              {/* 搜索与控制 */}
              <div className="absolute left-4 top-4 z-10 w-72">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索并切换中心节点…" className="bg-card/90 pl-9 shadow-paper backdrop-blur" />
                </div>
                {results.length > 0 && (
                  <ul className="mt-1.5 overflow-hidden rounded-xl border border-line bg-card shadow-lift">
                    {results.map((r) => (
                      <li key={`${r.kind}:${r.name}`}>
                        <button type="button" onClick={() => go(r.kind, r.name)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-paper-3 cursor-pointer">
                          <span className="size-2 rounded-full" style={{ background: COLORS[r.kind] }} />
                          {r.name}
                          <span className="ml-auto text-xs text-muted-foreground">{kindMeta[r.kind].label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="absolute right-4 top-4 z-10 flex items-center gap-1 rounded-xl border border-line bg-card/90 p-1 shadow-paper backdrop-blur">
                {([12, 18, 30] as const).map((b) => (
                  <button key={b} type="button" onClick={() => setBreadth(b)} className={cn('rounded-lg px-2.5 py-1 text-xs cursor-pointer', breadth === b ? 'bg-pine text-paper-2' : 'text-ink-2 hover:bg-paper-3')}>
                    {b === 12 ? '精简' : b === 18 ? '标准' : '扩展'}
                  </button>
                ))}
                <Button variant="ghost" size="icon-sm" onClick={() => fgRef.current?.zoomToFit(500, 60)} aria-label="居中">
                  <Focus />
                </Button>
              </div>
              <div className="absolute bottom-4 left-4 z-10 flex gap-3 rounded-xl border border-line bg-card/90 px-3 py-2 text-xs shadow-paper backdrop-blur">
                {(Object.keys(COLORS) as KnowledgeKind[]).map((k) => (
                  <span key={k} className="flex items-center gap-1.5 text-ink-2">
                    <span className="size-2.5 rounded-full" style={{ background: COLORS[k] }} /> {kindMeta[k].label}
                  </span>
                ))}
                <span className="text-muted-foreground">
                  {data.nodes.length} 节点 · {data.links.length} 关系
                </span>
              </div>

              <div ref={boxRef} className="h-[620px] w-full">
                {isLoading || !width ? (
                  <div className="grid h-full place-items-center">
                    <Spinner label="正在构建图谱…" />
                  </div>
                ) : (
                  <ForceGraph2D<GraphNode>
                    ref={fgRef}
                    width={width}
                    height={height}
                    graphData={data}
                    backgroundColor="rgba(0,0,0,0)"
                    nodeRelSize={2.2}
                    nodeCanvasObject={draw}
                    nodeCanvasObjectMode={() => 'replace'}
                    nodePointerAreaPaint={(node, color, ctx) => {
                      ctx.beginPath()
                      ctx.arc(node.x ?? 0, node.y ?? 0, Math.sqrt(node.val) * 2.2 + 4, 0, 2 * Math.PI)
                      ctx.fillStyle = color
                      ctx.fill()
                    }}
                    linkColor={() => 'rgba(60,80,70,0.18)'}
                    linkWidth={1}
                    onNodeHover={(n) => setHover(n)}
                    onNodeClick={(n) => go(n.kind, n.name)}
                    cooldownTicks={120}
                    d3VelocityDecay={0.3}
                    enableNodeDrag
                  />
                )}
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.1}>
            <div className="sticky top-24 rounded-2xl border border-line bg-card p-5 shadow-paper">
              {entry ? (
                <>
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full" style={{ background: COLORS[entry.kind] }} />
                    <Badge variant="secondary">{kindMeta[entry.kind].label}</Badge>
                    {'category' in entry && entry.category !== '其他' && <Badge variant="outline">{entry.category}</Badge>}
                  </div>
                  <h2 className="mt-3 font-serif text-3xl font-semibold text-ink">{entry.name}</h2>
                  {'function' in entry && <p className="mt-2 text-sm leading-relaxed text-ink-2 line-clamp-6">{entry.function || '功效信息暂未收录'}</p>}

                  <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
                    {entry.kind === 'herb' && <Stat k="关联方剂" v={entry.formulas.length} />}
                    {entry.kind === 'formula' && (
                      <>
                        <Stat k="组成药材" v={entry.herbs.length} />
                        <Stat k="主治病症" v={entry.diseases.length} />
                      </>
                    )}
                    {entry.kind === 'disease' && <Stat k="推荐方剂" v={entry.formulas.length} />}
                    <Stat k="图中节点" v={data.nodes.length} />
                  </dl>

                  <div className="mt-5 flex flex-col gap-2">
                    <Button variant="outline" asChild>
                      <Link to={entryPath(entry.kind, entry.name)}>
                        <ArrowUpRight /> 查看详情
                      </Link>
                    </Button>
                    {entry.kind === 'formula' && entry.herbs.length > 0 && (
                      <Button asChild>
                        <Link to={`/verify?formula=${encodeURIComponent(entry.name)}`}>
                          <Camera /> 核验此方
                        </Link>
                      </Button>
                    )}
                  </div>

                  {hover && hover.id !== `${entry.kind}:${entry.name}` && (
                    <div className="mt-5 rounded-xl border border-dashed border-line-2 p-3 text-sm">
                      <div className="text-xs text-muted-foreground">悬停</div>
                      <div className="mt-0.5 font-medium text-ink">
                        {hover.name} <span className="text-xs text-muted-foreground">· {kindMeta[hover.kind].label}</span>
                      </div>
                      <div className="mt-1 text-xs text-ink-3">点击可切换为中心</div>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-sm text-muted-foreground">{isLoading ? '加载中…' : '未找到该实体，请通过搜索选择。'}</div>
              )}
            </div>
          </Reveal>
        </div>
      </div>
    </PageTransition>
  )
}

function Stat({ k, v }: { k: string; v: number }) {
  return (
    <div className="rounded-lg bg-paper-3/60 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{k}</dt>
      <dd className="font-mono text-lg font-semibold text-ink">{v}</dd>
    </div>
  )
}
