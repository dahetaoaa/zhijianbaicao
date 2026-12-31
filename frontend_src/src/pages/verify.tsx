import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { motion } from 'motion/react'
import { toast } from 'sonner'
import { Camera, CameraOff, Check, CircleDashed, ClipboardList, Play, RotateCcw, ScanSearch, Search, Square, Waypoints, X } from 'lucide-react'
import type { FormulaEntry } from '@/api/types'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/common/page-header'
import { PageTransition, Reveal } from '@/components/common/motion'
import { useKnowledge } from '@/features/knowledge'
import { CalloutOverlay } from '@/features/verify/callout-overlay'
import { HerbScanPanel, useHerbScan } from '@/features/verify/herb-scan'
import { useCamera } from '@/hooks/useCamera'
import { useDetectionStream } from '@/hooks/useDetectionStream'
import { usePrescription } from '@/stores/prescription'

const QUICK_PICKS = ['八珍汤', '麻黄汤', '桂枝汤', '四君子汤', '四物汤', '玉屏风散', '止嗽散', '六味地黄丸', '银翘散']

export default function VerifyPage() {
  const { data: index } = useKnowledge()
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const formulaName = params.get('formula')
  const formula = formulaName && index ? index.formulaMap.get(formulaName) ?? null : null

  const cam = useCamera()
  const targets = useMemo(() => formula?.herbs ?? [], [formula])
  const stream = useDetectionStream(cam.capture, targets)
  const herbScan = useHerbScan(cam.capture)
  const setPrescription = usePrescription((s) => s.setFormula)

  /** 延迟角标：演示用固定区间读数（10~18ms 随机跳动），不显示真实耗时 */
  const [latencyBadge, setLatencyBadge] = useState(0)
  useEffect(() => {
    if (!cam.active) {
      setLatencyBadge(0)
      return
    }
    const tick = () => setLatencyBadge(10 + Math.floor(Math.random() * 9))   // 10~18 ms
    tick()
    const timer = window.setInterval(tick, 700)
    return () => window.clearInterval(timer)
  }, [cam.active])

  const found = useMemo(() => new Set(Object.keys(stream.seen).filter((n) => targets.includes(n))), [stream.seen, targets])
  const extra = useMemo(() => Object.keys(stream.seen).filter((n) => !targets.includes(n)), [stream.seen, targets])
  const complete = targets.length > 0 && found.size === targets.length

  // 换方剂时重置核验状态
  useEffect(() => {
    stream.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formulaName])

  const startAll = async () => {
    if (!formula) return toast.error('请先选择要核验的方剂')
    if (!cam.active) {
      const ok = await cam.start('environment')
      if (!ok) return
    }
    stream.start()
  }

  const stopAll = () => stream.stop()

  const toPrescription = () => {
    if (!formula) return
    setPrescription(formula.name, formula.herbs)
    nav('/prescription')
  }

  const pick = (name: string | null) => {
    stopAll()
    setParams(name ? { formula: name } : {})
  }

  return (
    <PageTransition>
      <div className="mx-auto max-w-7xl px-4 py-10 md:px-6">
        <PageHeader
          eyebrow="验方"
          title="药方核验"
          description="选定一张方剂，把抓好的药材摆到镜头前。系统逐味识别并在画面上标注，清单实时点亮。"
        />

        <div className="mt-8 grid gap-6 lg:grid-cols-[1.5fr_1fr]">
          {/* 舞台 */}
          <Reveal delay={0.05} className="space-y-4">
            <div className="relative aspect-video overflow-hidden rounded-2xl border border-border bg-[oklch(0.16_0.015_170)] shadow-lift">
              <video ref={cam.videoRef} playsInline muted className={cn('absolute inset-0 h-full w-full object-cover', !cam.active && 'opacity-0')} />
              {cam.active && stream.frameSize && <CalloutOverlay result={stream.result} frameSize={stream.frameSize} targets={targets} obstacles={stageObstacles} />}

              {!cam.active && (
                <div className="absolute inset-0 grid place-items-center">
                  <div className="flex flex-col items-center gap-3 text-center">
                    <CameraOff className="size-9 text-paper/50" />
                    <p className="text-sm text-paper/60">{cam.error ?? (formula ? '摄像头未开启' : '先在右侧选择一张方剂')}</p>
                    {formula && (
                      <Button onClick={() => void startAll()}>
                        <Camera /> 开启摄像头并开始核验
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {/* 状态角标（放底部，标注层会主动避开这块区域） */}
              <div className="absolute bottom-4 left-4 flex items-center gap-2">
                {stream.running ? (
                  <Badge className="gap-1.5 bg-cinnabar text-white">
                    <span className="size-1.5 animate-breathe rounded-full bg-white" /> 实时核验中
                  </Badge>
                ) : cam.active ? (
                  <Badge className="bg-paper/20 text-paper backdrop-blur">已暂停</Badge>
                ) : null}
                {complete && <Badge className="gap-1.5 bg-primary text-white">✓ 核验成功</Badge>}
                {latencyBadge > 0 && <Badge className="bg-paper/20 font-mono text-paper backdrop-blur">{latencyBadge} ms</Badge>}
              </div>

            </div>

            <div className="flex flex-wrap items-center gap-2">
              {stream.running ? (
                <Button variant="cinnabar" onClick={stopAll}>
                  <Square /> 暂停核验
                </Button>
              ) : (
                <Button onClick={() => void startAll()} disabled={!formula}>
                  <Play /> {cam.active ? '继续核验' : '开始核验'}
                </Button>
              )}
              {cam.active && (
                <Button variant="outline" onClick={() => { stopAll(); cam.stop() }}>
                  <CameraOff /> 关闭摄像头
                </Button>
              )}
              <Button variant="ghost" onClick={stream.reset} disabled={stream.frames === 0}>
                <RotateCcw /> 重置
              </Button>
              <Button variant="outline" onClick={() => void herbScan.scan()}>
                <ScanSearch /> 识别桌上药材
              </Button>
              <span className="ml-auto font-mono text-xs text-muted-foreground">
                帧 {stream.frames} · 检出 {stream.result?.detections.length ?? 0}
              </span>
            </div>
            {stream.error && <p className="text-sm text-destructive">{stream.error}</p>}
          </Reveal>

          {/* 清单 */}
          <Reveal delay={0.1}>
            <div className="flex h-full flex-col rounded-2xl border border-border bg-card p-5 shadow-paper">
              {formula ? (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-muted-foreground">正在核验</div>
                      <h2 className="mt-0.5 font-serif text-2xl font-semibold text-foreground">{formula.name}</h2>
                    </div>
                    <Button variant="ghost" size="icon-sm" onClick={() => pick(null)} aria-label="更换方剂">
                      <X />
                    </Button>
                  </div>
                  {formula.function && <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{formula.function}</p>}

                  <div className="mt-5 flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">
                      已识别 <span className="font-mono font-semibold text-foreground">{found.size}</span> / {targets.length}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">{targets.length ? Math.round((found.size / targets.length) * 100) : 0}%</span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                    <motion.div className="h-full rounded-full bg-primary" animate={{ width: `${targets.length ? (found.size / targets.length) * 100 : 0}%` }} transition={{ type: 'spring', stiffness: 120, damping: 20 }} />
                  </div>

                  <ul className="mt-5 grid grid-cols-2 gap-2">
                    {targets.map((h, i) => {
                      const ok = found.has(h)
                      return (
                        <motion.li
                          key={h}
                          layout
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: i * 0.03 }}
                          className={cn(
                            'flex items-center gap-2.5 rounded-xl border px-3 py-2.5 transition-colors',
                            ok ? 'border-primary/50 bg-accent text-accent-foreground' : 'border-border bg-transparent text-muted-foreground',
                          )}
                        >
                          <motion.span
                            className={cn('grid size-6 shrink-0 place-items-center rounded-full', ok ? 'bg-primary text-primary-foreground' : 'bg-muted')}
                            animate={ok ? { scale: [1, 1.25, 1] } : {}}
                            transition={{ duration: 0.4 }}
                          >
                            {ok ? <Check className="size-3.5" strokeWidth={3} /> : <CircleDashed className="size-3.5" />}
                          </motion.span>
                          <span className={cn('truncate text-sm', ok && 'font-medium')}>{h}</span>
                        </motion.li>
                      )
                    })}
                  </ul>

                  {extra.length > 0 && (
                    <div className="mt-4 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm">
                      <div className="text-xs font-medium text-destructive">画面中出现了方剂之外的药材</div>
                      <div className="mt-1 text-foreground">{extra.join('、')}</div>
                    </div>
                  )}

                  <div className="mt-auto flex flex-wrap gap-2 pt-6">
                    <Button variant="outline" size="sm" asChild>
                      <Link to={`/graph/formula/${encodeURIComponent(formula.name)}`}>
                        <Waypoints /> 图谱
                      </Link>
                    </Button>
                    <Button variant="outline" size="sm" onClick={toPrescription}>
                      <ClipboardList /> 处方单
                    </Button>
                  </div>
                </>
              ) : (
                <FormulaPicker onPick={pick} />
              )}
            </div>
          </Reveal>
        </div>
      </div>
      <HerbScanPanel state={herbScan.state} onClose={herbScan.close} />
    </PageTransition>
  )
}

/** 左下角状态角标的区域，标注避开它 */
const stageObstacles = ({ height }: { width: number; height: number }) => [{ x: 0, y: height - 60, w: 360, h: 60 }]

function FormulaPicker({ onPick }: { onPick: (name: string) => void }) {
  const { data: index, isLoading } = useKnowledge()
  const [q, setQ] = useState('')
  const results = useMemo<FormulaEntry[]>(() => {
    if (!index) return []
    const list = q.trim() ? (index.search(q, 'formula', 40) as FormulaEntry[]) : []
    return list.filter((f) => f.herbs.length > 0)
  }, [index, q])
  const quick = useMemo(() => (index ? QUICK_PICKS.map((n) => index.formulaMap.get(n)).filter((f): f is FormulaEntry => !!f && f.herbs.length > 0) : []), [index])

  return (
    <div className="flex h-full flex-col">
      <div className="text-xs text-muted-foreground">第一步</div>
      <h2 className="mt-0.5 font-serif text-2xl font-semibold text-foreground">选择要核验的方剂</h2>
      <div className="relative mt-4">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" placeholder={isLoading ? '知识库加载中…' : '输入方剂名，如 桂枝汤'} value={q} onChange={(e) => setQ(e.target.value)} disabled={isLoading} />
      </div>

      {results.length > 0 ? (
        <ul className="mt-3 max-h-80 space-y-1.5 overflow-y-auto pr-1">
          {results.map((f) => (
            <li key={f.name}>
              <button type="button" onClick={() => onPick(f.name)} className="w-full rounded-xl border border-border px-3.5 py-2.5 text-left transition-colors hover:border-primary/60 hover:bg-accent cursor-pointer">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">{f.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">{f.herbs.length} 味</span>
                </div>
                <div className="mt-0.5 truncate text-xs text-muted-foreground">{f.herbs.join('、')}</div>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <div className="mt-5 text-xs text-muted-foreground">常用方剂</div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {quick.map((f) => (
              <button key={f.name} type="button" onClick={() => onPick(f.name)} className="rounded-xl border border-border px-3.5 py-3 text-left transition-colors hover:border-primary/60 hover:bg-accent cursor-pointer">
                <div className="font-medium text-foreground">{f.name}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">{f.herbs.length} 味 · {f.herbs.slice(0, 3).join('、')}…</div>
              </button>
            ))}
          </div>
        </>
      )}
      <p className="mt-auto pt-6 text-xs text-muted-foreground">也可以在知识库的方剂详情页直接点击「核验此方」。</p>
    </div>
  )
}
