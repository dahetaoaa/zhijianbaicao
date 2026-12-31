import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Camera, ClipboardList, Plus, Printer, Search, Trash2, X } from 'lucide-react'
import { useAuth } from '@/stores/auth'
import { prescriptionTotals, usePrescription } from '@/stores/prescription'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/common/page-header'
import { PageTransition, Reveal } from '@/components/common/motion'
import { Seal } from '@/components/common/entity'
import { EmptyState } from '@/components/common/feedback'
import { Logo } from '@/components/common/logo'
import { useKnowledge } from '@/features/knowledge'

export default function PrescriptionPage() {
  const user = useAuth((s) => s.user)
  const { lines, formulaName, setGrams, remove, addHerb, clear } = usePrescription()
  const { data: index } = useKnowledge()
  const [q, setQ] = useState('')
  const totals = prescriptionTotals(lines)
  const candidates = useMemo(() => (index && q.trim() ? index.search(q, 'herb', 8).filter((h) => !lines.some((l) => l.name === h.name)) : []), [index, q, lines])
  const today = new Date()

  return (
    <PageTransition>
      <div className="mx-auto max-w-5xl px-4 py-10 md:px-6">
        <PageHeader
          eyebrow="开单"
          title="处方单"
          description="核验完成后自动带入方剂组成，也可以手动增减药材、调整克数。单价为参考价，用于估算抓药成本。"
          actions={
            <>
              {formulaName && (
                <Button variant="outline" asChild>
                  <Link to={`/verify?formula=${encodeURIComponent(formulaName)}`}>
                    <Camera /> 回到核验
                  </Link>
                </Button>
              )}
              <Button onClick={() => window.print()} disabled={lines.length === 0}>
                <Printer /> 打印
              </Button>
            </>
          }
        />

        <Reveal delay={0.05} className="mt-8">
          <div className="print-area rounded-3xl border border-line bg-paper-2 p-6 shadow-paper md:p-10">
            <header className="flex items-start justify-between border-b border-line pb-5">
              <div className="flex items-center gap-3">
                <Logo size={36} />
                <div>
                  <div className="font-serif text-2xl font-semibold text-ink">智鉴百草 · 处方单</div>
                  <div className="text-xs text-muted-foreground">经药方核验生成，请由执业药师复核后调配</div>
                </div>
              </div>
              <div className="text-right text-xs text-muted-foreground">
                <div>开单日期</div>
                <div className="font-mono text-sm text-ink">{today.toLocaleDateString('zh-CN')}</div>
              </div>
            </header>

            <div className="mt-5 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              <Field k="就诊人" v={user?.username ?? '未登录'} />
              <Field k="方剂" v={formulaName ?? '自选药材'} />
              <Field k="药材数" v={`${lines.length} 味`} />
              <Field k="总重量" v={`${totals.grams} g`} />
            </div>

            {lines.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title="处方单为空"
                description="从药方核验、知识库或识别结果页加入药材，也可以在下方直接搜索添加。"
                className="mt-6"
              />
            ) : (
              <table className="mt-6 w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted-foreground">
                    <th className="py-2 font-medium">药材</th>
                    <th className="py-2 font-medium">用量（g）</th>
                    <th className="py-2 text-right font-medium">参考单价</th>
                    <th className="py-2 text-right font-medium">小计</th>
                    <th className="w-10 print:hidden" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.name} className="border-b border-line/70">
                      <td className="py-2.5">
                        <div className="flex items-center gap-2.5">
                          <Seal name={l.name} size="sm" />
                          <span className="font-medium text-ink">{l.name}</span>
                        </div>
                      </td>
                      <td className="py-2.5">
                        <Input
                          type="number"
                          min={0}
                          step={1}
                          value={l.grams}
                          onChange={(e) => setGrams(l.name, Number(e.target.value))}
                          className="h-8 w-24 font-mono print:border-0 print:bg-transparent print:shadow-none"
                        />
                      </td>
                      <td className="py-2.5 text-right font-mono text-muted-foreground">¥{(l.pricePerGram ?? 0).toFixed(3)}/g</td>
                      <td className="py-2.5 text-right font-mono text-ink">¥{(l.grams * (l.pricePerGram ?? 0)).toFixed(2)}</td>
                      <td className="py-2.5 text-right print:hidden">
                        <Button variant="ghost" size="icon-sm" onClick={() => remove(l.name)} aria-label="移除">
                          <X className="text-muted-foreground" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3} className="py-3 text-right text-sm text-muted-foreground">
                      合计
                    </td>
                    <td className="py-3 text-right font-mono text-xl font-semibold text-ink">¥{totals.amount.toFixed(2)}</td>
                    <td className="print:hidden" />
                  </tr>
                </tfoot>
              </table>
            )}

            <footer className="mt-6 flex items-center justify-between text-[11px] text-muted-foreground">
              <span>单价来源：平台参考价目表，未收录药材按默认价估算。</span>
              <Badge variant="outline" className="print:hidden">
                共 {lines.length} 味 · {totals.grams} g
              </Badge>
            </footer>
          </div>
        </Reveal>

        <Reveal delay={0.1} className="mt-6 grid gap-4 md:grid-cols-[1fr_auto] print:hidden">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索并添加药材…" className="pl-9" />
            {candidates.length > 0 && (
              <ul className="absolute z-10 mt-1.5 w-full overflow-hidden rounded-xl border border-line bg-card shadow-lift">
                {candidates.map((h) => (
                  <li key={h.name}>
                    <button
                      type="button"
                      onClick={() => {
                        addHerb(h.name)
                        setQ('')
                        toast.success(`已添加「${h.name}」`)
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-paper-3 cursor-pointer"
                    >
                      <Plus className="size-3.5 text-pine" />
                      <span className="font-medium">{h.name}</span>
                      {'function' in h && <span className="truncate text-xs text-muted-foreground">{h.function}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Button variant="ghost" onClick={() => { clear(); toast('已清空处方单') }} disabled={lines.length === 0}>
            <Trash2 /> 清空
          </Button>
        </Reveal>
      </div>
    </PageTransition>
  )
}

function Field({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{k}</div>
      <div className="mt-0.5 font-medium text-ink">{v}</div>
    </div>
  )
}
