import { Link } from 'react-router'
import { motion } from 'motion/react'
import { ArrowRight, Camera, ScanSearch, Stethoscope, BookOpen, Waypoints, Activity, ClipboardList, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { PageTransition, Reveal, stagger } from '@/components/common/motion'
import { StatTile } from '@/components/common/feedback'
import { useKnowledge } from '@/features/knowledge'

const FEATURES = [
  { to: '/recognize', icon: ScanSearch, title: '药材识别', desc: '上传图片或打开摄像头，ConvNeXt 模型识别 300 类药材，给出功效与关联方剂。', tag: '视觉' },
  { to: '/verify', icon: Camera, title: '药方核验', desc: '选定方剂后对准药材，YOLO 实时框出每一味，缺漏一目了然，核验完成语音播报。', tag: '视觉 · 语音' },
  { to: '/diagnosis', icon: Stethoscope, title: 'AI 预诊', desc: '与中医助手「小康」语音对话，辨证分析并生成可打印的健康评估报告。', tag: '语音' },
  { to: '/knowledge', icon: BookOpen, title: '本草知识库', desc: '数千条药材、方剂、病症数据互相关联，一处搜索，四处贯通。', tag: '知识' },
  { to: '/graph', icon: Waypoints, title: '知识图谱', desc: '药材、方剂、病症三类实体的关系网络，可拖拽缩放，点击即可换中心。', tag: '知识' },
  { to: '/clinic', icon: Activity, title: '我的诊室', desc: '预诊报告归档、健康记录追踪，个人健康数据可视化。', tag: '档案' },
]

const FLOW = [
  { icon: ScanSearch, label: '识药', hint: '是什么药' },
  { icon: Camera, label: '验方', hint: '配齐了吗' },
  { icon: ClipboardList, label: '开单', hint: '剂量与价格' },
  { icon: Stethoscope, label: '预诊', hint: '该怎么调' },
  { icon: Activity, label: '归档', hint: '持续追踪' },
]

const FLOATING = ['当归', '黄芪', '甘草', '白芍', '川芎', '茯苓', '桂枝', '陈皮', '柴胡', '半夏', '麻黄', '薄荷']

export default function HomePage() {
  const { data: index } = useKnowledge()
  return (
    <PageTransition>
      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute -top-40 left-1/2 h-[560px] w-[900px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,oklch(0.92_0.03_160/0.9),transparent)]" />
          <div className="absolute top-20 right-[8%] h-72 w-72 rounded-full bg-[radial-gradient(closest-side,oklch(0.95_0.05_90/0.9),transparent)]" />
          {FLOATING.map((t, i) => (
            <motion.span
              key={t}
              className="absolute font-serif text-ink/[0.06] select-none"
              style={{
                left: `${((i * 37) % 60) + 38}%`,
                top: `${((i * 53) % 80) + 8}%`,
                fontSize: `${28 + ((i * 17) % 40)}px`,
              }}
              animate={{ y: [0, -12, 0] }}
              transition={{ duration: 7 + (i % 5), repeat: Infinity, ease: 'easeInOut', delay: i * 0.3 }}
              aria-hidden
            >
              {t}
            </motion.span>
          ))}
        </div>

        <div className="mx-auto max-w-7xl px-4 pt-16 pb-14 md:px-6 md:pt-24 md:pb-20">
          <div className="grid items-center gap-12 lg:grid-cols-[1.15fr_1fr]">
            <div>
              <Reveal>
                <Badge variant="soft" className="gap-1.5 px-2.5 py-1">
                  <Sparkles className="size-3" /> 视语协同 · 智诊智验
                </Badge>
              </Reveal>
              <Reveal delay={0.05}>
                <h1 className="mt-5 font-serif text-5xl font-semibold leading-[1.1] tracking-tight text-ink md:text-7xl">
                  智鉴
                  <span className="text-pine">百草</span>
                </h1>
              </Reveal>
              <Reveal delay={0.1}>
                <p className="mt-5 max-w-xl text-base leading-relaxed text-ink-2 md:text-lg text-balance">
                  用视觉识别读懂每一味药材，用语音对话完成一次中医预诊。把千年本草智慧，交给一台摄像头和一段对话。
                </p>
              </Reveal>
              <Reveal delay={0.15} className="mt-8 flex flex-wrap items-center gap-3">
                <Button size="lg" asChild>
                  <Link to="/recognize">
                    <ScanSearch /> 开始识别
                  </Link>
                </Button>
                <Button size="lg" variant="outline" asChild>
                  <Link to="/verify">
                    <Camera /> 药方核验
                  </Link>
                </Button>
                <Button size="lg" variant="ghost" asChild>
                  <Link to="/diagnosis">
                    AI 预诊 <ArrowRight />
                  </Link>
                </Button>
              </Reveal>
            </div>

            <Reveal delay={0.2} className="relative">
              <HeroCard />
            </Reveal>
          </div>

          <Reveal delay={0.25} className="mt-14 grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="收录药材" value={index ? index.stats.herbs.toLocaleString() : '—'} hint="含功效与关联方剂" />
            <StatTile label="收录方剂" value={index ? index.stats.formulas.toLocaleString() : '—'} hint="含组成药材" />
            <StatTile label="常见病症" value={index ? index.stats.diseases : '—'} hint="对应推荐方剂" />
            <StatTile label="关联关系" value={index ? index.stats.links.toLocaleString() : '—'} hint="药材、方剂、病症之间" />
          </Reveal>
        </div>
      </section>

      {/* Flow */}
      <section className="mx-auto max-w-7xl px-4 py-10 md:px-6">
        <Reveal className="rounded-2xl border border-line bg-card/70 p-6 shadow-paper md:p-8">
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="text-xs font-medium tracking-[0.3em] text-pine/70">一条完整的链路</div>
              <h2 className="mt-2 font-serif text-2xl font-semibold text-ink">从镜头前的一把药，到一份健康报告</h2>
            </div>
            <ol className="flex flex-wrap items-center gap-2 md:gap-3">
              {FLOW.map((f, i) => (
                <li key={f.label} className="flex items-center gap-2 md:gap-3">
                  <div className="flex items-center gap-2.5 rounded-xl border border-line bg-paper-2 px-3.5 py-2.5">
                    <f.icon className="size-4 text-pine" />
                    <div className="leading-tight">
                      <div className="text-sm font-medium text-ink">{f.label}</div>
                      <div className="text-[11px] text-muted-foreground">{f.hint}</div>
                    </div>
                  </div>
                  {i < FLOW.length - 1 && <ArrowRight className="size-4 text-ink-3" />}
                </li>
              ))}
            </ol>
          </div>
        </Reveal>
      </section>

      {/* Features */}
      <section className="mx-auto max-w-7xl px-4 py-10 md:px-6 md:py-14">
        <Reveal className="mb-8 flex items-end justify-between">
          <div>
            <div className="text-xs font-medium tracking-[0.3em] text-pine/70">功能</div>
            <h2 className="mt-2 font-serif text-3xl font-semibold text-ink">六个模块，一个入口</h2>
          </div>
          <span className="hidden text-sm text-muted-foreground md:block">按 ⌘K 可随时搜索</span>
        </Reveal>
        <motion.div variants={stagger.container} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-60px' }} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <motion.div key={f.to} variants={stagger.item}>
              <Link
                to={f.to}
                className="group flex h-full flex-col rounded-2xl border border-line bg-card p-6 shadow-paper transition-all hover:-translate-y-1 hover:border-pine/40 hover:shadow-lift"
              >
                <div className="flex items-start justify-between">
                  <div className="grid size-11 place-items-center rounded-xl bg-pine-soft text-pine-3 transition-colors group-hover:bg-pine group-hover:text-paper-2">
                    <f.icon className="size-5" />
                  </div>
                  <Badge variant="secondary">{f.tag}</Badge>
                </div>
                <h3 className="mt-5 font-serif text-xl font-semibold text-ink">{f.title}</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-muted-foreground">{f.desc}</p>
                <div className="mt-5 inline-flex items-center gap-1 text-sm font-medium text-pine">
                  进入 <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                </div>
              </Link>
            </motion.div>
          ))}
        </motion.div>
      </section>

      {/* About */}
      <section className="mx-auto max-w-7xl px-4 pb-20 md:px-6">
        <Reveal className="grid gap-8 rounded-2xl bg-pine-3 p-8 text-paper md:grid-cols-[1fr_1.4fr] md:p-12">
          <div>
            <div className="text-xs font-medium tracking-[0.3em] text-paper/60">关于系统</div>
            <h2 className="mt-3 font-serif text-3xl font-semibold leading-tight">深度学习 × 传统本草</h2>
          </div>
          <div className="space-y-4 text-sm leading-relaxed text-paper/85 md:text-base">
            <p>智鉴百草以 ConvNeXt 图像分类与 YOLO 目标检测为核心，结合 Web Speech 语音交互，覆盖药材识别、药方核验与 AI 预诊三大场景。</p>
            <p>知识库整合数千条药材、方剂、病症数据并建立关联，任何一次识别结果都能顺着关系网络继续探索。前后端接口分离，模型服务可独立升级。</p>
          </div>
        </Reveal>
      </section>
    </PageTransition>
  )
}

/** 首页右侧：一张“正在识别”的示意卡片，营造产品感 */
function HeroCard() {
  return (
    <div className="relative mx-auto w-full max-w-md">
      <motion.div
        className="relative overflow-hidden rounded-3xl border border-line bg-card shadow-lift"
        initial={{ rotate: -1.5 }}
        animate={{ rotate: [-1.5, -0.5, -1.5] }}
        transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
      >
        <div className="relative aspect-[4/3] bg-[linear-gradient(135deg,oklch(0.93_0.02_160),oklch(0.97_0.01_85))]">
          <img src="/demo/herb-01.jpg" alt="" className="absolute inset-0 h-full w-full object-cover opacity-90" />
          <div className="absolute inset-0 bg-gradient-to-t from-ink/50 via-transparent to-transparent" />
          <motion.div
            className="absolute left-[18%] top-[22%] h-[52%] w-[60%] rounded-lg border-2 border-gold shadow-[0_0_0_9999px_oklch(0.2_0.02_170/0.18)]"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.6, duration: 0.5 }}
          >
            <span className="absolute -top-7 left-0 rounded-md bg-gold px-2 py-0.5 font-mono text-xs font-medium text-ink">当归 98.2%</span>
          </motion.div>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/3 animate-scan bg-gradient-to-b from-transparent via-pine-2/25 to-transparent" />
        </div>
        <div className="flex items-center justify-between px-5 py-4">
          <div>
            <div className="text-xs text-muted-foreground">识别结果</div>
            <div className="font-serif text-xl font-semibold text-ink">当归 · 补血活血</div>
          </div>
          <Badge variant="soft">四物汤 等 200+ 方</Badge>
        </div>
      </motion.div>
      <motion.div
        className="absolute -left-10 top-[56%] hidden rounded-2xl border border-line bg-card px-4 py-3 shadow-lift md:block"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.9 }}
      >
        <div className="text-[11px] text-muted-foreground">小康 · AI 预诊</div>
        <div className="mt-0.5 text-sm text-ink">“您好，请问最近哪里不舒服？”</div>
      </motion.div>
    </div>
  )
}
