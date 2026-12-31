import { Link } from 'react-router'
import { motion } from 'motion/react'
import ReactECharts from 'echarts-for-react'
import type { EChartsOption } from 'echarts'
import { ArrowUpRight, Printer, RefreshCw, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { entryPath } from '@/components/common/entity'
import {
  PROFILE_COUNT,
  type FaceAnalysisResult,
  type IntegratedReport,
  type PulseAnalysisResult,
  type TongueAnalysisResult,
  type VoiceAcousticResult,
} from './mock-data'

interface DiagnosisReportProps {
  report: IntegratedReport
  face: FaceAnalysisResult | null
  tongue: TongueAnalysisResult | null
  pulse: PulseAnalysisResult | null
  voice: VoiceAcousticResult | null
  onCycleProfile: () => void
  onResetAll: () => void
}

const FONT = 'var(--font-sans)'
const PINE = '#2f5d50'

function buildRadarOption(radar: IntegratedReport['radar']): EChartsOption {
  return {
    textStyle: { fontFamily: FONT },
    tooltip: { trigger: 'item' },
    radar: {
      indicator: radar.map((d) => ({ name: d.name, max: 100 })),
      radius: '64%',
      splitNumber: 4,
      axisName: { color: '#3b4a44', fontSize: 14 },
      splitLine: { lineStyle: { color: ['#e6dfd0', '#ddd5c4', '#d3cab8', '#c9bfab'] } },
      splitArea: { areaStyle: { color: ['rgba(250,247,240,0.55)', 'rgba(242,237,226,0.55)'] } },
      axisLine: { lineStyle: { color: '#d9d0c0' } },
    },
    series: [
      {
        type: 'radar',
        data: [
          {
            value: radar.map((d) => d.value),
            name: '体质倾向',
            areaStyle: { color: 'rgba(47, 93, 80, 0.18)' },
            lineStyle: { color: PINE, width: 2 },
            itemStyle: { color: PINE },
            symbolSize: 5,
          },
        ],
      },
    ],
  }
}

export function DiagnosisReport({
  report,
  face,
  tongue,
  pulse,
  voice,
  onCycleProfile,
  onResetAll,
}: DiagnosisReportProps) {
  const numTag = `${String(report.profileIndex + 1).padStart(2, '0')} / ${PROFILE_COUNT}`

  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      className="print-area fd-report"
    >
      {/* 报告抬头 */}
      <header className="fd-report-head">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <span className="seal px-2.5 py-0.5 text-sm tracking-widest">望闻切合参</span>
            <Badge variant="gold" className="text-sm px-2.5 py-0.5">模拟数据 · 方案 {numTag}</Badge>
            <span className="font-mono text-sm text-ink-3 tabular-nums">{report.generatedAt}</span>
          </div>
          <div className="flex flex-wrap items-baseline gap-4">
            <h2 className="font-serif text-3xl md:text-4xl font-semibold tracking-tight text-ink">
              {report.constitution}
            </h2>
            <p className="font-serif text-xl text-pine-3">{report.syndrome}</p>
          </div>
        </div>

        <div className="fd-report-score">
          <span className="text-sm text-ink-3">气血平和指数</span>
          <div className="flex items-baseline gap-1">
            <strong className="font-mono text-5xl font-semibold tabular-nums text-pine-3">
              {report.overallScore}
            </strong>
            <span className="font-mono text-base text-ink-3">/ 100</span>
          </div>
        </div>
      </header>

      {/* 综合判语 */}
      <p className="fd-report-synthesis">{report.synthesis}</p>

      {/* 体质雷达 + 四诊要点 + 调理建议（三栏一屏平铺，无需滚动） */}
      <div className="fd-report-grid">
        <div className="fd-report-radar">
          <h3 className="font-serif text-xl font-semibold text-ink">体质倾向图谱</h3>
          <ReactECharts
            option={buildRadarOption(report.radar)}
            style={{ height: 220 }}
            opts={{ renderer: 'svg' }}
          />
          <div className="mt-2">
            <div className="text-base font-medium text-pine-3">常见调理本草</div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {report.herbs.map((herb) => (
                <Link
                  key={herb.name}
                  to={entryPath('herb', herb.name)}
                  className="fd-herb-chip"
                >
                  <span className="font-serif text-base font-medium text-ink">{herb.name}</span>
                  <span className="text-sm text-ink-3">{herb.role}</span>
                  <ArrowUpRight className="size-3.5 text-pine/70" />
                </Link>
              ))}
            </div>
          </div>
        </div>

        <div className="fd-report-modalities">
          <h3 className="font-serif text-xl font-semibold text-ink">四诊采集要点</h3>
          <div className="mt-4 space-y-3.5">
            <div className="fd-modality-row">
              <div className="fd-modality-label">
                <span className="font-serif text-lg font-medium text-ink">面诊</span>
                <span className="font-mono text-sm text-pine tabular-nums">
                  {face ? `${face.qiBloodScore} 分` : '模拟推演'}
                </span>
              </div>
              <div className="flex items-start gap-3">
                {face?.snapshotUrl && (
                  <img
                    src={face.snapshotUrl}
                    alt="面部采集图"
                    className="size-12 shrink-0 rounded-lg object-cover scale-x-[-1]"
                  />
                )}
                <p className="text-[15px] text-ink-2 leading-relaxed line-clamp-2">
                  {face ? `${face.complexion} · ${face.spirit}。${face.summary}` : '未单独采集面象，按当前体质模型补全演示。'}
                </p>
              </div>
            </div>

            <div className="fd-modality-row">
              <div className="fd-modality-label">
                <span className="font-serif text-lg font-medium text-ink">舌诊</span>
                <span className="font-mono text-sm text-pine tabular-nums">
                  {tongue ? `${tongue.tongueColor} · ${tongue.coatingColor}` : '模拟推演'}
                </span>
              </div>
              <div className="flex items-start gap-3">
                {tongue?.snapshotUrl && (
                  <img
                    src={tongue.snapshotUrl}
                    alt="舌象采集图"
                    className="size-12 shrink-0 rounded-lg object-cover scale-x-[-1]"
                  />
                )}
                <p className="text-[15px] text-ink-2 leading-relaxed line-clamp-2">
                  {tongue ? `${tongue.tongueBody}，${tongue.moisture}。${tongue.summary}` : '未单独采集舌象，按当前体质模型补全演示。'}
                </p>
              </div>
            </div>

            <div className="fd-modality-row">
              <div className="fd-modality-label">
                <span className="font-serif text-lg font-medium text-ink">脉诊</span>
                <span className="font-mono text-sm text-pine tabular-nums">
                  {pulse ? `${pulse.bpm} BPM · ${pulse.pulseTag}` : '模拟推演'}
                </span>
              </div>
              <p className="text-[15px] text-ink-2 leading-relaxed line-clamp-2">
                {pulse ? `${pulse.pulseType}，${pulse.rhythm}。${pulse.summary}` : '未单独切脉采样，按当前体质模型补全演示。'}
              </p>
            </div>

            <div className="fd-modality-row">
              <div className="fd-modality-label">
                <span className="font-serif text-lg font-medium text-ink">闻声</span>
                <span className="font-mono text-sm text-pine tabular-nums">
                  {voice ? `${voice.loudnessLabel} · ${voice.hoarsenessLabel}` : '未采样'}
                </span>
              </div>
              <p className="text-[15px] text-ink-2 leading-relaxed line-clamp-2">
                {voice
                  ? `${voice.tcmVoiceConclusion}（${voice.loudnessDb} dBFS，HNR ${voice.hnrDb} dB）。${voice.speechClarity}。`
                  : '可在「闻声对话」中开启实时语音交互，同步检测声音洪亮度与沙哑度。'}
              </p>
            </div>
          </div>
        </div>

        <div className="fd-report-care">
          <div>
            <h3 className="font-serif text-xl font-semibold text-ink">食养建议</h3>
            <dl className="mt-3.5 space-y-3">
              {report.diet.slice(0, 2).map((item) => (
                <div key={item.title} className="space-y-1">
                  <dt className="text-base font-medium text-pine-3">{item.title}</dt>
                  <dd className="text-[15px] text-ink-2 leading-relaxed line-clamp-2">{item.content}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div>
            <h3 className="font-serif text-xl font-semibold text-ink">起居与导引</h3>
            <dl className="mt-3.5 space-y-3">
              {report.lifestyle.slice(0, 2).map((item) => (
                <div key={item.title} className="space-y-1">
                  <dt className="text-base font-medium text-pine-3">{item.title}</dt>
                  <dd className="text-[15px] text-ink-2 leading-relaxed line-clamp-2">{item.content}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>

      {/* 底部操作与声明 */}
      <footer className="fd-report-foot">
        <p className="text-sm text-ink-3 leading-relaxed">
          以上结论仅作中医望闻切合参交互演示参考，不构成医疗诊断或用药依据。
        </p>
        <div className="flex flex-wrap items-center gap-3 print:hidden">
          <Button variant="soft" size="default" className="text-base" onClick={onCycleProfile}>
            <RefreshCw className="size-4" /> 切换模拟方案 ({numTag})
          </Button>
          <Button variant="outline" size="default" className="text-base" onClick={() => window.print()}>
            <Printer className="size-4" /> 打印报告
          </Button>
          <Button size="default" className="text-base" onClick={onResetAll}>
            <RotateCcw className="size-4" /> 重新采集
          </Button>
        </div>
      </footer>
    </motion.article>
  )
}
