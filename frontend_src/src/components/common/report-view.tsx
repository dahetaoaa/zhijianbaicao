import { Fragment } from 'react'
import { cn } from '@/lib/utils'
import type { ReportData } from '@/features/diagnosis/engine'
import { Logo } from './logo'

/** 结构化报告的正式排版，屏幕与打印共用 */
export function ReportView({ report, className, date }: { report: ReportData; className?: string; date?: string }) {
  return (
    <article className={cn('report-paper bg-paper-2 text-ink', className)}>
      <header className="flex items-start justify-between border-b border-line pb-4">
        <div className="flex items-center gap-3">
          <Logo size={34} />
          <div>
            <div className="font-serif text-2xl font-semibold">{report.title}</div>
            <div className="text-xs text-muted-foreground">智鉴百草 · AI 中医助手小康</div>
          </div>
        </div>
        <div className="text-right text-xs text-muted-foreground">
          <div>评估日期</div>
          <div className="font-mono text-sm text-ink">{date ?? new Date().toLocaleDateString('zh-CN')}</div>
        </div>
      </header>

      <section className="mt-5 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
        {[
          ['姓名', report.patient.name],
          ['性别', report.patient.gender || '—'],
          ['年龄', report.patient.age || '—'],
          ['职业', report.patient.occupation || '—'],
        ].map(([k, v]) => (
          <div key={k}>
            <div className="text-xs text-muted-foreground">{k}</div>
            <div className="font-medium">{v}</div>
          </div>
        ))}
        <div className="col-span-2 sm:col-span-4">
          <div className="text-xs text-muted-foreground">主诉</div>
          <div className="font-medium">{report.patient.mainComplaint || '—'}</div>
        </div>
      </section>

      <section className="mt-5 grid gap-3 rounded-xl border border-pine/30 bg-pine-soft/40 p-4 sm:grid-cols-2">
        <div>
          <div className="text-xs text-pine-3/80">中医诊断</div>
          <div className="mt-0.5 font-serif text-lg font-semibold text-pine-3">{report.diagnosis.tcm}</div>
        </div>
        <div>
          <div className="text-xs text-pine-3/80">体质辨识</div>
          <div className="mt-0.5 font-serif text-lg font-semibold text-pine-3">{report.diagnosis.constitution}</div>
        </div>
      </section>

      {report.sections.map((s) => (
        <section key={s.heading} className="mt-6">
          <h3 className="flex items-center gap-2 font-serif text-base font-semibold text-ink">
            <span className="h-4 w-1 rounded-full bg-pine" /> {s.heading}
          </h3>
          {s.fields && (
            <dl className="mt-2 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
              {s.fields.map((f) => (
                <Fragment key={f.label}>
                  <dt className="text-muted-foreground">{f.label}</dt>
                  <dd className="text-ink">{f.value}</dd>
                </Fragment>
              ))}
            </dl>
          )}
          {s.items && (
            <ul className="mt-2 space-y-1 text-sm text-ink-2">
              {s.items.map((i) => (
                <li key={i} className="flex gap-2">
                  <span className="mt-[9px] size-1 shrink-0 rounded-full bg-ink-3" />
                  {i}
                </li>
              ))}
            </ul>
          )}
          {s.boxed && (
            <div className={cn('mt-3 rounded-lg border px-4 py-3 text-sm', s.boxed.tone === 'warn' ? 'border-cinnabar/30 bg-cinnabar-soft/60' : 'border-line bg-paper-3/60')}>
              {s.boxed.title && <div className="mb-1 font-medium text-ink">{s.boxed.title}</div>}
              {s.boxed.lines.map((l) => (
                <div key={l} className="text-ink-2">
                  {l}
                </div>
              ))}
            </div>
          )}
        </section>
      ))}

      <footer className="mt-8 rounded-lg bg-paper-3/60 px-4 py-3 text-xs text-muted-foreground">{report.footer}</footer>
    </article>
  )
}
