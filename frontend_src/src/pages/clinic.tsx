import { useState } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import ReactECharts from 'echarts-for-react'
import type { EChartsOption } from 'echarts'
import { toast } from 'sonner'
import { Activity, CalendarDays, FileText, Moon, Pill, Plus, Printer, Scale, Stethoscope, Trash2 } from 'lucide-react'
import { aiDoctorApi, clinicApi, type ClinicConsultation, type DiagnosisReport } from '@/api'
import { useAuth } from '@/stores/auth'
import { useHealthRecords, type HealthRecord } from '@/stores/health'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, Label, Textarea } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/misc'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { PageHeader, SectionTitle } from '@/components/common/page-header'
import { PageTransition, Reveal } from '@/components/common/motion'
import { EmptyState, SourceNote, StatTile } from '@/components/common/feedback'

const FONT = 'var(--font-sans)'
const PINE = '#2f5d50'
const GOLD = '#c9a227'
const CINNABAR = '#b8412f'

export default function ClinicPage() {
  const user = useAuth((s) => s.user)!
  const reports = useQuery({ queryKey: ['reports', user.username], queryFn: clinicApi.listReports })
  /** 医生开出的处方（含 AI 参考方）——按登录用户的姓名取本人记录 */
  const prescriptions = useQuery({
    queryKey: ['prescriptions', user.username],
    queryFn: () => aiDoctorApi.myPrescriptions(user.username),
  })
  const records = useHealthRecords((s) => s.records)
  const [open, setOpen] = useState<DiagnosisReport | null>(null)
  const latest = reports.data?.[0]
  const rxList = prescriptions.data ?? []
  const doctorRxCount = rxList.filter((c) => c.rx_source === 'doctor').length

  return (
    <PageTransition>
      <div className="mx-auto max-w-7xl px-4 py-10 md:px-6">
        <PageHeader
          eyebrow="诊室"
          title={`${user.username}的诊室`}
          description="预诊报告在这里归档，健康记录在这里追踪。所有图表都注明了数据来源。"
          actions={
            <Button asChild>
              <Link to="/diagnosis">
                <Stethoscope /> 新的预诊
              </Link>
            </Button>
          }
        />

        <Reveal delay={0.05} className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
          <StatTile label="预诊报告" value={reports.data?.length ?? '—'} hint="已归档" />
          <StatTile label="最近问诊" value={latest ? latest.date.replace(/\d{4}年/, '') : '—'} hint={latest ? `${latest.patientInfo.name}` : '暂无'} />
          <StatTile label="医生处方" value={doctorRxCount} hint={doctorRxCount ? '医生已开方' : '等待医生开方'} />
          <StatTile label="健康记录" value={records.length} hint="本地保存" />
          <StatTile label="平均睡眠" value={records.length ? `${(records.reduce((n, r) => n + r.sleepHours, 0) / records.length).toFixed(1)}h` : '—'} hint="近期记录" />
        </Reveal>

        <Tabs defaultValue="overview" className="mt-8">
          <TabsList>
            <TabsTrigger value="overview">
              <Activity /> 健康概览
            </TabsTrigger>
            <TabsTrigger value="rx">
              <Pill /> 医生处方
              {doctorRxCount > 0 && <Badge variant="soft" className="ml-1">{doctorRxCount}</Badge>}
            </TabsTrigger>
            <TabsTrigger value="reports">
              <FileText /> 预诊报告
            </TabsTrigger>
            <TabsTrigger value="records">
              <CalendarDays /> 健康记录
            </TabsTrigger>
          </TabsList>

          <TabsContent value="overview">
            <div className="grid gap-6 lg:grid-cols-2">
              <Reveal className="rounded-2xl border border-line bg-card p-5 shadow-paper">
                <SectionTitle title="体质倾向" />
                {latest ? (
                  <>
                    <ReactECharts option={radarOption(latest)} style={{ height: 320 }} opts={{ renderer: 'svg' }} />
                    <SourceNote>根据最近一次预诊报告（{latest.date}）的诊断结论推断，仅供参考。</SourceNote>
                  </>
                ) : (
                  <EmptyState icon={Stethoscope} title="尚无预诊记录" description="完成一次 AI 预诊后，这里会展示体质倾向。" className="mt-4 py-10" />
                )}
              </Reveal>

              <Reveal delay={0.05} className="rounded-2xl border border-line bg-card p-5 shadow-paper">
                <SectionTitle title="睡眠与体重" />
                {records.length >= 2 ? (
                  <>
                    <ReactECharts option={trendOption(records)} style={{ height: 320 }} opts={{ renderer: 'svg' }} />
                    <SourceNote>你在「健康记录」中手动填写的数据，保存在本地浏览器。</SourceNote>
                  </>
                ) : (
                  <EmptyState icon={Moon} title="记录不足两条" description="在「健康记录」里连续记录几天，趋势图就会出现。" className="mt-4 py-10" />
                )}
              </Reveal>

              {latest && (
                <Reveal delay={0.1} className="lg:col-span-2 rounded-2xl border border-line bg-card p-5 shadow-paper">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <SectionTitle title="最近一次预诊" hint={latest.date} />
                      <p className="mt-2 text-sm text-ink-2">
                        <span className="text-muted-foreground">主诉：</span>
                        {latest.patientInfo.mainComplaint || '—'}
                      </p>
                    </div>
                    <Button variant="outline" onClick={() => setOpen(latest)}>
                      查看报告
                    </Button>
                  </div>
                </Reveal>
              )}
            </div>
          </TabsContent>

          <TabsContent value="reports">
            {reports.isLoading ? (
              <div className="grid gap-3 md:grid-cols-2">
                {[0, 1].map((i) => (
                  <Skeleton key={i} className="h-36 rounded-2xl" />
                ))}
              </div>
            ) : reports.error ? (
              <EmptyState icon={FileText} title="报告加载失败" description={reports.error instanceof Error ? reports.error.message : ''} />
            ) : !reports.data?.length ? (
              <EmptyState
                icon={FileText}
                title="还没有预诊报告"
                description="去和小康聊一次，生成的报告会自动出现在这里。"
                action={
                  <Button asChild>
                    <Link to="/diagnosis">开始预诊</Link>
                  </Button>
                }
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {reports.data.map((r, i) => (
                  <Reveal key={r.id} delay={i * 0.04}>
                    <button type="button" onClick={() => setOpen(r)} className="flex w-full flex-col rounded-2xl border border-line bg-card p-5 text-left shadow-paper transition-all hover:-translate-y-0.5 hover:border-pine/40 hover:shadow-lift cursor-pointer">
                      <div className="flex items-center justify-between">
                        <Badge variant="soft">健康评估报告</Badge>
                        <span className="font-mono text-xs text-muted-foreground">{r.date}</span>
                      </div>
                      <div className="mt-3 font-serif text-xl font-semibold text-ink">{r.patientInfo.name}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {[r.patientInfo.gender, r.patientInfo.age, r.patientInfo.occupation].filter(Boolean).join(' · ')}
                      </div>
                      <p className="mt-3 line-clamp-2 text-sm text-ink-2">{r.patientInfo.mainComplaint}</p>
                    </button>
                  </Reveal>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="rx">
            <PrescriptionsTab items={rxList} isLoading={prescriptions.isLoading} error={prescriptions.error} />
          </TabsContent>

          <TabsContent value="records">
            <RecordsTab />
          </TabsContent>
        </Tabs>
      </div>

      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader className="print:hidden">
            <DialogTitle>健康评估报告</DialogTitle>
            <DialogDescription>
              {open?.patientInfo.name} · {open?.date}
            </DialogDescription>
          </DialogHeader>
          {open && <div className="report-html print-area rounded-xl border border-line bg-paper-2 p-6 text-sm leading-relaxed" dangerouslySetInnerHTML={{ __html: open.content }} />}
          <div className="flex justify-end print:hidden">
            <Button variant="outline" onClick={() => window.print()}>
              <Printer /> 打印
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </PageTransition>
  )
}

/** 医生处方（含 AI 参考方）：医生已开方时展示医生的方 */
function PrescriptionsTab({ items, isLoading, error }: { items: ClinicConsultation[]; isLoading: boolean; error: unknown }) {
  if (isLoading) {
    return (
      <div className="grid gap-3 md:grid-cols-2">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-48 rounded-2xl" />
        ))}
      </div>
    )
  }
  if (error) {
    return <EmptyState icon={Pill} title="处方加载失败" description={error instanceof Error ? error.message : ''} />
  }
  if (!items.length) {
    return (
      <EmptyState
        icon={Pill}
        title="还没有处方记录"
        description="完成一次 AI 问诊、医生开方后，这里会显示医生给您开出的处方。"
        action={
          <Button asChild>
            <Link to="/diagnosis">开始预诊</Link>
          </Button>
        }
      />
    )
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {items.map((c, i) => {
        const rx = c.rx
        const cautions = Array.isArray(rx?.cautions) ? rx.cautions.filter(Boolean) : []
        const items0 = Array.isArray(rx?.items) ? rx.items : []
        const isDoctor = c.rx_source === 'doctor'
        return (
          <Reveal key={c.id} delay={i * 0.04}>
            <article className="flex h-full flex-col rounded-2xl border border-line bg-card p-5 shadow-paper">
              <div className="flex items-center justify-between gap-3">
                <Badge variant={isDoctor ? 'soft' : 'secondary'}>
                  {isDoctor ? `医生处方 · ${c.doctor_name || '医师'}` : c.rx_source === 'ai' ? 'AI 参考方（医生未开方）' : '待医生开方'}
                </Badge>
                <span className="font-mono text-xs text-muted-foreground">{(c.updated_at || c.created_at || '').replace('T', ' ').slice(0, 16)}</span>
              </div>
              <div className="mt-3 font-serif text-xl font-semibold text-ink">{rx?.formula_name || '尚未开方'}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">{[c.disease, c.syndrome].filter(Boolean).join(' · ') || c.main_complaint || '—'}</div>
              {items0.length > 0 && (
                <ul className="mt-4 space-y-1.5">
                  {items0.map((it, k) => (
                    <li key={`${it.herb}-${k}`} className="flex items-baseline justify-between gap-3 rounded-lg bg-paper-2 px-3 py-1.5 text-sm">
                      <span className="font-medium text-ink">
                        {it.herb}
                        {it.role ? <span className="ml-1.5 text-[11px] text-pine-3">{it.role}</span> : null}
                      </span>
                      <span className="font-mono text-xs text-ink-2">{it.dose || '适量'}</span>
                    </li>
                  ))}
                </ul>
              )}
              {rx?.usage && <p className="mt-3 text-xs text-ink-2">用法：{rx.usage}</p>}
              {rx?.course && <p className="mt-1 text-xs text-ink-2">疗程：{rx.course}</p>}
              {cautions.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs text-cinnabar">
                  {cautions.map((t, k) => (
                    <li key={k}>· {t}</li>
                  ))}
                </ul>
              )}
              <div className="mt-auto pt-3 text-[11px] text-muted-foreground">
                状态：{c.status || '—'}
                {c.doctor_action ? ` · 医生${c.doctor_action}` : ''}
              </div>
            </article>
          </Reveal>
        )
      })}
    </div>
  )
}

function RecordsTab() {
  const { records, add, remove } = useHealthRecords()
  const today = new Date().toISOString().slice(0, 10)
  const [form, setForm] = useState({ date: today, sleepHours: '7', weightKg: '', mood: '3', symptoms: '', note: '' })
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.date) return
    add({
      date: form.date,
      sleepHours: Number(form.sleepHours) || 0,
      weightKg: Number(form.weightKg) || 0,
      mood: (Number(form.mood) || 3) as HealthRecord['mood'],
      symptoms: form.symptoms.trim(),
      note: form.note.trim(),
    })
    toast.success('已保存今日记录')
    setForm((f) => ({ ...f, symptoms: '', note: '' }))
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
      <Reveal>
        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-line bg-card p-5 shadow-paper">
          <SectionTitle title="今日记录" />
          <div className="space-y-2">
            <Label htmlFor="d">日期</Label>
            <Input id="d" type="date" value={form.date} onChange={set('date')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="s" className="gap-1.5">
                <Moon className="size-3.5" /> 睡眠（小时）
              </Label>
              <Input id="s" type="number" step="0.5" min="0" max="16" value={form.sleepHours} onChange={set('sleepHours')} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="w" className="gap-1.5">
                <Scale className="size-3.5" /> 体重（kg）
              </Label>
              <Input id="w" type="number" step="0.1" min="0" value={form.weightKg} onChange={set('weightKg')} placeholder="可选" />
            </div>
          </div>
          <div className="space-y-2">
            <Label>今日状态</Label>
            <div className="grid grid-cols-5 gap-1.5">
              {['很差', '较差', '一般', '不错', '很好'].map((l, i) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, mood: String(i + 1) }))}
                  className={`rounded-lg border px-1 py-2 text-xs transition-colors cursor-pointer ${form.mood === String(i + 1) ? 'border-pine bg-pine text-paper-2' : 'border-line hover:border-pine/50'}`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="sym">症状（逗号分隔）</Label>
            <Input id="sym" value={form.symptoms} onChange={set('symptoms')} placeholder="如：咳嗽, 乏力" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="n">备注</Label>
            <Textarea id="n" value={form.note} onChange={set('note')} rows={2} />
          </div>
          <Button type="submit" className="w-full">
            <Plus /> 保存记录
          </Button>
        </form>
      </Reveal>

      <Reveal delay={0.05}>
        {records.length === 0 ? (
          <EmptyState icon={CalendarDays} title="还没有健康记录" description="从左侧填写第一条记录开始。数据保存在本地浏览器。" className="h-full" />
        ) : (
          <ul className="space-y-2">
            {[...records].reverse().map((r) => (
              <li key={r.id} className="flex items-start gap-4 rounded-xl border border-line bg-card px-4 py-3 shadow-paper">
                <div className="w-24 shrink-0">
                  <div className="font-mono text-sm text-ink">{r.date.slice(5)}</div>
                  <div className="text-[11px] text-muted-foreground">{r.date.slice(0, 4)}</div>
                </div>
                <div className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span className="inline-flex items-center gap-1 text-ink-2">
                    <Moon className="size-3.5 text-pine" /> {r.sleepHours}h
                  </span>
                  {r.weightKg > 0 && (
                    <span className="inline-flex items-center gap-1 text-ink-2">
                      <Scale className="size-3.5 text-gold" /> {r.weightKg}kg
                    </span>
                  )}
                  <Badge variant="secondary">状态 {['很差', '较差', '一般', '不错', '很好'][r.mood - 1]}</Badge>
                  {r.symptoms && <span className="text-cinnabar">{r.symptoms}</span>}
                  {r.note && <span className="w-full text-xs text-muted-foreground">{r.note}</span>}
                </div>
                <Button variant="ghost" size="icon-sm" onClick={() => remove(r.id)} aria-label="删除">
                  <Trash2 className="text-muted-foreground" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Reveal>
    </div>
  )
}

/** 从报告文本中按关键词推断体质倾向得分（演示性质，已在界面注明来源） */
function radarOption(r: DiagnosisReport): EChartsOption {
  const text = `${r.content} ${r.patientInfo.mainComplaint}`
  const score = (kws: string[], base = 35) => Math.min(95, base + kws.reduce((n, k) => n + (text.includes(k) ? 18 : 0), 0))
  const dims = [
    { name: '气虚', value: score(['气虚', '乏力', '疲劳', '气血']) },
    { name: '阳虚', value: score(['阳虚', '怕冷', '怕风', '散寒']) },
    { name: '阴虚', value: score(['阴虚', '口干', '咽干', '滋阴']) },
    { name: '痰湿', value: score(['痰湿', '痰', '化痰', '湿']) },
    { name: '血瘀', value: score(['血瘀', '活血', '化瘀']) },
    { name: '平和', value: 100 - Math.round(score(['虚', '痰', '瘀'], 20) * 0.6) },
  ]
  return {
    textStyle: { fontFamily: FONT },
    tooltip: { trigger: 'item' },
    radar: {
      indicator: dims.map((d) => ({ name: d.name, max: 100 })),
      radius: '68%',
      splitNumber: 4,
      axisName: { color: '#42504b', fontSize: 12 },
      splitLine: { lineStyle: { color: ['#e6dfd0', '#ddd5c4', '#d3cab8', '#c9bfab'] } },
      splitArea: { areaStyle: { color: ['rgba(250,247,240,0.6)', 'rgba(243,239,229,0.6)'] } },
      axisLine: { lineStyle: { color: '#d9d0c0' } },
    },
    series: [
      {
        type: 'radar',
        data: [{ value: dims.map((d) => d.value), name: '体质倾向', areaStyle: { color: 'rgba(47,93,80,0.18)' }, lineStyle: { color: PINE, width: 2 }, itemStyle: { color: PINE }, symbolSize: 5 }],
      },
    ],
  }
}

function trendOption(records: HealthRecord[]): EChartsOption {
  const dates = records.map((r) => r.date.slice(5))
  const hasWeight = records.some((r) => r.weightKg > 0)
  return {
    textStyle: { fontFamily: FONT },
    tooltip: { trigger: 'axis' },
    legend: { bottom: 0, textStyle: { color: '#42504b' } },
    grid: { left: 40, right: hasWeight ? 44 : 16, top: 24, bottom: 40 },
    xAxis: { type: 'category', data: dates, axisLine: { lineStyle: { color: '#d9d0c0' } }, axisLabel: { color: '#6b756f' } },
    yAxis: [
      { type: 'value', name: '睡眠 h', min: 0, max: 12, splitLine: { lineStyle: { color: '#ece5d6' } }, axisLabel: { color: '#6b756f' }, nameTextStyle: { color: '#6b756f' } },
      ...(hasWeight ? [{ type: 'value' as const, name: '体重 kg', splitLine: { show: false }, axisLabel: { color: '#6b756f' }, nameTextStyle: { color: '#6b756f' }, scale: true }] : []),
    ],
    series: [
      { name: '睡眠', type: 'bar', data: records.map((r) => r.sleepHours), itemStyle: { color: PINE, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 28 },
      ...(hasWeight
        ? [{ name: '体重', type: 'line' as const, yAxisIndex: 1, data: records.map((r) => (r.weightKg > 0 ? r.weightKg : null)), smooth: true, itemStyle: { color: GOLD }, lineStyle: { color: GOLD, width: 2 }, connectNulls: true }]
        : []),
      { name: '状态', type: 'line', data: records.map((r) => r.mood * 2), smooth: true, symbol: 'circle', symbolSize: 6, itemStyle: { color: CINNABAR }, lineStyle: { color: CINNABAR, width: 1.5, type: 'dashed' } },
    ],
  }
}
