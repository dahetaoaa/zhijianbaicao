import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowRight,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { useSpeech } from '@/hooks/useSpeech'
import {
  createSimulatedVoiceResult,
  VoiceAcousticAnalyzer,
  type LiveAcousticFrame,
} from './voiceAcousticAnalyzer'
import type {
  FaceAnalysisResult,
  PulseAnalysisResult,
  TongueAnalysisResult,
  VoiceAcousticResult,
} from './mock-data'

interface ChatTurn {
  id: string
  role: 'ai' | 'user'
  text: string
  time: string
  acousticTag?: string
}

interface VoiceConsultPanelProps {
  profileIdx: number
  face: FaceAnalysisResult | null
  tongue: TongueAnalysisResult | null
  pulse: PulseAnalysisResult | null
  voiceResult: VoiceAcousticResult | null
  onVoiceResult: (res: VoiceAcousticResult) => void
  onNextStep: () => void
}

const QUICK_PROMPTS = [
  '最近经常熬夜，早上起来有些乏力',
  '说话久了喉咙容易干哑，偶尔咽干',
  '平时胃口一般，饭后容易犯困腹胀',
  '晚上入睡偏慢，手脚有时偏凉',
]

function shortTime() {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function buildOpeningGreeting(
  face: FaceAnalysisResult | null,
  tongue: TongueAnalysisResult | null,
  pulse: PulseAnalysisResult | null,
): string {
  const parts: string[] = []
  if (face) parts.push(`面色${face.complexion.split('·')[0].trim()}`)
  if (tongue) parts.push(`${tongue.tongueColor}舌${tongue.coatingColor}苔`)
  if (pulse) parts.push(`${pulse.pulseTag}（${pulse.bpm}次/分）`)

  if (parts.length > 0) {
    return `您好，已结合您刚才的${parts.join('、')}记录。请直接开口说几句话，比如最近睡眠、精力或咽喉是否不适，我会实时辨识您声音是否洪亮或沙哑。`
  }
  return '您好，我是中医闻问助手。请自然说几句话描述您最近的状态，我将实时监测发声洪亮度与沙哑度，并与您语音交流。'
}

function generateContextualReply(
  userText: string,
  acoustic: VoiceAcousticResult | null,
  face: FaceAnalysisResult | null,
  tongue: TongueAnalysisResult | null,
  pulse: PulseAnalysisResult | null,
): string {
  const voicePhrase = acoustic
    ? `听您刚才语声表现为「${acoustic.loudnessLabel}、${acoustic.hoarsenessLabel}」（均值 ${acoustic.loudnessDb} dBFS，谐噪比 ${acoustic.hnrDb} dB）。`
    : ''

  const text = userText.trim()
  if (/哑|嗓|喉|咽|咳|干/.test(text)) {
    const extra = tongue ? `结合您${tongue.tongueColor}舌、${tongue.moisture}之象，` : ''
    return `${voicePhrase}${extra}咽喉干哑多与肺津偏耗或用嗓偏劳有关。请问平时是否喜饮温水，夜间或晨起咽干是否更明显？`
  }
  if (/熬夜|睡|失眠|梦|醒/.test(text)) {
    const extra = face ? `与面部${face.spirit.split('·')[0].trim()}表现相呼应，` : ''
    return `${voicePhrase}${extra}作息偏晚易耗伤心血与肝阴。请问入睡后是否多梦易醒，白天是否伴有眼干或耳鸣？`
  }
  if (/乏力|累|困|气短|没劲|疲/.test(text)) {
    const extra = pulse ? `配以${pulse.pulseType}的表现，` : ''
    return `${voicePhrase}${extra}倦怠乏力常提示脾肺中气偏柔。请问饭后是否容易犯困，平时大便偏稀还是正常？`
  }
  if (/胃|腹胀|消化|口苦|油腻|湿/.test(text)) {
    const extra = tongue ? `对照${tongue.coatingColor}苔特点，` : ''
    return `${voicePhrase}${extra}多指向中焦运化偏缓或湿浊微蕴。请问平时是否容易口黏、胸闷，或偏好温热饮食？`
  }
  if (/冷|凉|寒|畏风/.test(text)) {
    return `${voicePhrase}四末偏凉多与阳气温煦不足相关。请问平时是否怕吹冷风，饮凉水后腹部是否容易不适？`
  }
  if (/压力|急|烦|焦虑|胸闷|叹气/.test(text)) {
    return `${voicePhrase}情志偏紧常令肝气疏泄欠畅。请问两胁或胸口是否偶有胀闷，睡眠质量是否随情绪波动？`
  }

  const refBits: string[] = []
  if (face) refBits.push(`面象${face.complexion.split('·')[0].trim()}`)
  if (pulse) refBits.push(`脉见${pulse.pulseTag}`)
  const refStr = refBits.length ? `结合您的${refBits.join('、')}，` : ''
  return `${voicePhrase}${refStr}已为您记录本次主诉。请问最近饮食胃口与夜间睡眠如何？也可点击下方查看望闻切合参综合报告。`
}

const IDLE_BARS = Array.from({ length: 24 }, () => 0.08)

export function VoiceConsultPanel({
  profileIdx,
  face,
  tongue,
  pulse,
  voiceResult,
  onVoiceResult,
  onNextStep,
}: VoiceConsultPanelProps) {
  const speech = useSpeech()
  const analyzerRef = useRef<VoiceAcousticAnalyzer | null>(null)
  const activeSessionRef = useRef(false)
  const mutedRef = useRef(false)
  const chatBottomRef = useRef<HTMLDivElement | null>(null)

  const [sessionActive, setSessionActive] = useState(false)
  const [micReady, setMicReady] = useState(false)
  const [micError, setMicError] = useState<string | null>(null)
  const [muted, setMuted] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'speaking' | 'listening' | 'sampling'>('idle')
  const [draft, setDraft] = useState('')
  const [liveFrame, setLiveFrame] = useState<LiveAcousticFrame>({
    active: false,
    voiced: false,
    dbfs: -60,
    loudnessPct: 0,
    hoarsenessPct: 0,
    hnrDb: 0,
    pitchHz: 0,
    bars: IDLE_BARS,
  })
  const [messages, setMessages] = useState<ChatTurn[]>(() => [
    {
      id: 'init-0',
      role: 'ai',
      text: buildOpeningGreeting(face, tongue, pulse),
      time: shortTime(),
    },
  ])

  mutedRef.current = muted

  // 滚动对话到底部
  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [messages, speech.interim])

  const stopSession = useCallback(() => {
    activeSessionRef.current = false
    setSessionActive(false)
    setPhase('idle')
    speech.stopListening()
    speech.cancelSpeak()
    analyzerRef.current?.stop()
    analyzerRef.current = null
    setMicReady(false)
    setLiveFrame((prev) => ({ ...prev, active: false, voiced: false, bars: IDLE_BARS }))
  }, [speech])

  useEffect(() => () => stopSession(), [stopSession])

  const ensureAcousticMic = useCallback(async () => {
    if (analyzerRef.current) return true
    const analyzer = new VoiceAcousticAnalyzer()
    try {
      await analyzer.start((frame) => {
        setLiveFrame(frame)
      })
      analyzerRef.current = analyzer
      setMicReady(true)
      setMicError(null)
      return true
    } catch (err) {
      const msg = err instanceof Error ? err.message : '无法打开麦克风'
      setMicError(msg)
      setMicReady(false)
      return false
    }
  }, [])

  const speakAndThenListen = useCallback(
    async (replyText: string, resumeListen: () => void) => {
      if (!mutedRef.current && speech.ttsSupported) {
        setPhase('speaking')
        await speech.speak(replyText)
      }
      if (!activeSessionRef.current) {
        setPhase('idle')
        return
      }
      resumeListen()
    },
    [speech],
  )

  const handleUserUtteranceRef = useRef<(text: string, fromVoice: boolean) => void>(() => undefined)

  const handleUserUtterance = useCallback(
    (text: string, fromVoice: boolean) => {
      const clean = text.trim()
      if (!clean) return

      let acoustic = voiceResult
      if (fromVoice && analyzerRef.current && analyzerRef.current.getVoicedSampleCount() >= 4) {
        const measured = analyzerRef.current.summarize(false)
        if (measured) {
          acoustic = measured
          onVoiceResult(measured)
        }
        analyzerRef.current.resetWindow()
      }

      const tag = acoustic ? `${acoustic.loudnessLabel} · ${acoustic.hoarsenessLabel}` : undefined
      const userTurn: ChatTurn = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: clean,
        time: shortTime(),
        acousticTag: fromVoice ? tag : undefined,
      }

      const replyText = generateContextualReply(clean, acoustic, face, tongue, pulse)
      const aiTurn: ChatTurn = {
        id: `a-${Date.now() + 1}`,
        role: 'ai',
        text: replyText,
        time: shortTime(),
      }

      setMessages((prev) => [...prev, userTurn, aiTurn])

      const resume = () => {
        if (!activeSessionRef.current) return
        if (speech.sttSupported) {
          analyzerRef.current?.resetWindow()
          setPhase('listening')
          const ok = speech.listen((spoken) => {
            handleUserUtteranceRef.current(spoken, true)
          })
          if (!ok) setPhase('idle')
        } else {
          setPhase('sampling')
        }
      }

      void speakAndThenListen(replyText, resume)
    },
    [face, onVoiceResult, pulse, speakAndThenListen, speech, tongue, voiceResult],
  )

  handleUserUtteranceRef.current = handleUserUtterance

  // 静音超时后自动续听，保持实时语音对话不断线
  useEffect(() => {
    if (!sessionActive || phase !== 'listening' || speech.listening || speech.speaking || !speech.sttSupported) {
      return
    }
    const t = window.setTimeout(() => {
      if (!activeSessionRef.current) return
      speech.listen((spoken) => {
        handleUserUtteranceRef.current(spoken, true)
      })
    }, 360)
    return () => window.clearTimeout(t)
  }, [phase, sessionActive, speech])

  const handleStartLiveVoice = useCallback(async () => {
    setMicError(null)
    activeSessionRef.current = true
    setSessionActive(true)

    const micOk = await ensureAcousticMic()
    const greeting = messages[0]?.text ?? buildOpeningGreeting(face, tongue, pulse)

    const beginListening = () => {
      if (!activeSessionRef.current) return
      analyzerRef.current?.resetWindow()
      if (speech.sttSupported) {
        setPhase('listening')
        const ok = speech.listen((spoken) => {
          handleUserUtteranceRef.current(spoken, true)
        })
        if (!ok) setPhase(micOk ? 'sampling' : 'idle')
      } else {
        setPhase(micOk ? 'sampling' : 'idle')
      }
    }

    await speakAndThenListen(greeting, beginListening)
  }, [ensureAcousticMic, face, messages, pulse, speakAndThenListen, speech, tongue])

  /** 主动完成一次声学汇总（适合仅采样声诊或浏览器不支持 Web Speech STT 时） */
  const handleFinalizeVoiceAcoustic = useCallback(() => {
    const measured = analyzerRef.current?.summarize(false)
    if (measured) {
      onVoiceResult(measured)
      analyzerRef.current?.resetWindow()
      const replyText = `声诊采样已完成：实测平均响度 ${measured.loudnessDb} dBFS（${measured.loudnessLabel}），谐噪比 ${measured.hnrDb} dB（${measured.hoarsenessLabel}），判断为「${measured.tcmVoiceConclusion}」。`
      setMessages((prev) => [
        ...prev,
        { id: `a-ac-${Date.now()}`, role: 'ai', text: replyText, time: shortTime() },
      ])
      if (!mutedRef.current && speech.ttsSupported) {
        void speech.speak(replyText)
      }
    } else {
      const sim = createSimulatedVoiceResult(profileIdx)
      onVoiceResult(sim)
    }
  }, [onVoiceResult, profileIdx, speech])

  const handleManualSend = (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft.trim()) return
    const text = draft.trim()
    setDraft('')
    handleUserUtterance(text, micReady && (analyzerRef.current?.getVoicedSampleCount() ?? 0) >= 4)
  }

  return (
    <div className="fd-workspace">
      {/* 左侧：实时语音对话与声纹波形 */}
      <section className="fd-voice-stage" aria-label="实时语音闻诊对话">
        <div className="fd-stage-bar">
          <div className="fd-stage-status">
            <span className={`fd-dot ${sessionActive ? 'is-live' : voiceResult ? 'is-demo' : ''}`} />
            <span>
              {phase === 'listening'
                ? '实时聆听与声学监测中'
                : phase === 'speaking'
                  ? '助手语音播报中'
                  : phase === 'sampling'
                    ? '实时声学监测中'
                    : '闻声交互待开启'}
            </span>
          </div>

          <div className="fd-stage-tools">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                setMuted((m) => {
                  if (!m) speech.cancelSpeak()
                  return !m
                })
              }}
              aria-label={muted ? '开启语音播报' : '静音播报'}
              title={muted ? '开启播报' : '静音'}
            >
              {muted ? <VolumeX className="size-4 text-ink-3" /> : <Volume2 className="size-4 text-pine" />}
            </Button>
            {sessionActive ? (
              <Button variant="cinnabar" size="sm" onClick={stopSession}>
                <PhoneOff className="size-3.5" /> 结束通话
              </Button>
            ) : (
              <Button size="sm" onClick={() => void handleStartLiveVoice()}>
                <Phone className="size-3.5" /> 实时语音对话
              </Button>
            )}
          </div>
        </div>

        {/* 实时声学频谱条 + 瞬时洪亮/沙哑监测 */}
        <div className="fd-voice-meter">
          <div className="fd-voice-bars" aria-hidden>
            {liveFrame.bars.map((val, i) => (
              <span
                key={i}
                className={`fd-voice-bar ${liveFrame.voiced ? 'is-voiced' : ''}`}
                style={{ height: `${Math.round(val * 100)}%` }}
              />
            ))}
          </div>
          <div className="fd-voice-live-nums">
            <div>
              <span className="text-xs text-ink-3">实时响度</span>
              <strong className="font-mono text-base tabular-nums text-ink">
                {liveFrame.active ? `${liveFrame.dbfs} dBFS` : '—'}
              </strong>
            </div>
            <div>
              <span className="text-xs text-ink-3">谐噪比 HNR</span>
              <strong className="font-mono text-base tabular-nums text-pine-3">
                {liveFrame.voiced ? `${liveFrame.hnrDb} dB` : '—'}
              </strong>
            </div>
            <div>
              <span className="text-xs text-ink-3">基频 F0</span>
              <strong className="font-mono text-base tabular-nums text-ink">
                {liveFrame.voiced && liveFrame.pitchHz > 0 ? `${liveFrame.pitchHz} Hz` : '—'}
              </strong>
            </div>
          </div>
        </div>

        {micError && (
          <div className="px-6 py-2.5 text-sm text-cinnabar bg-cinnabar-soft/50">
            {micError}（仍可通过文字输入或模拟声诊体验）
          </div>
        )}

        {/* 对话流 */}
        <div className="fd-chat-list">
          {messages.map((m) => (
            <div key={m.id} className={`fd-chat-row ${m.role === 'user' ? 'is-user' : 'is-ai'}`}>
              <div className="fd-chat-bubble">
                <p>{m.text}</p>
                <div className="fd-chat-meta">
                  <span>{m.time}</span>
                  {m.acousticTag && <span className="text-pine">{m.acousticTag}</span>}
                </div>
              </div>
            </div>
          ))}
          {speech.interim && (
            <div className="fd-chat-row is-user">
              <div className="fd-chat-bubble is-interim">
                <p>{speech.interim}…</p>
              </div>
            </div>
          )}
          <div ref={chatBottomRef} />
        </div>

        {/* 快捷问句 + 文本/语音输入区 */}
        <div className="fd-chat-composer">
          <div className="fd-quick-row">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                className="fd-quick-chip"
                onClick={() => handleUserUtterance(q, micReady && (analyzerRef.current?.getVoicedSampleCount() ?? 0) >= 4)}
              >
                {q}
              </button>
            ))}
          </div>

          <form onSubmit={handleManualSend} className="flex items-center gap-2.5">
            {sessionActive && speech.sttSupported && (
              <Button
                type="button"
                variant={speech.listening ? 'soft' : 'outline'}
                size="icon"
                onClick={() => {
                  if (speech.listening) {
                    speech.stopListening()
                    setPhase('sampling')
                  } else {
                    analyzerRef.current?.resetWindow()
                    setPhase('listening')
                    speech.listen((spoken) => handleUserUtterance(spoken, true))
                  }
                }}
                aria-label={speech.listening ? '暂停听写' : '继续听写'}
              >
                {speech.listening ? <Mic className="size-4 text-pine" /> : <MicOff className="size-4 text-ink-3" />}
              </Button>
            )}
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={sessionActive && speech.sttSupported ? '可直接说话，或输入补充症状…' : '输入您的症状或感受…'}
              className="flex-1 bg-paper"
            />
            <Button type="submit" size="icon" disabled={!draft.trim()} aria-label="发送">
              <Send className="size-4" />
            </Button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              {micReady && (
                <Button type="button" variant="soft" size="sm" onClick={handleFinalizeVoiceAcoustic}>
                  <Mic className="size-3.5" /> 立即评估刚才嗓音
                </Button>
              )}
              {!voiceResult && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onVoiceResult(createSimulatedVoiceResult(profileIdx))}
                >
                  <Sparkles className="size-3.5" /> 模拟声诊指标
                </Button>
              )}
            </div>
            <span className="font-mono text-xs text-ink-3">
              {speech.sttSupported ? 'Web Speech + 实时声学分析' : '声学分析 + 文字交互'}
            </span>
          </div>
        </div>
      </section>

      {/* 右侧：声音洪亮度与沙哑度分析结果 */}
      <aside className="fd-panel" aria-label="声诊指标解读">
        <AnimatePresence mode="wait">
          {voiceResult ? (
            <motion.div
              key="voice-result"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.3 }}
              className="fd-panel-stack"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className="text-sm px-2.5 py-0.5" variant={voiceResult.loudnessLabel === '洪亮有力' ? 'soft' : voiceResult.loudnessLabel === '偏低轻柔' ? 'gold' : 'secondary'}>
                      {voiceResult.loudnessLabel}
                    </Badge>
                    <Badge className="text-sm px-2.5 py-0.5" variant={voiceResult.hoarsenessLabel === '明显沙哑' ? 'cinnabar' : voiceResult.hoarsenessLabel === '微有沙哑' ? 'gold' : 'soft'}>
                      {voiceResult.hoarsenessLabel}
                    </Badge>
                  </div>
                  <h2 className="font-serif text-3xl font-semibold text-ink">
                    {voiceResult.tcmVoiceConclusion}
                  </h2>
                </div>
                <span className="font-mono text-sm text-ink-3 tabular-nums">{voiceResult.analyzedAt}</span>
              </div>

              {/* 洪亮度与沙哑度核心双表 */}
              <div className="fd-metric-row">
                <div className="fd-metric-block space-y-2.5">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm text-ink-3">声音洪亮度</span>
                    <span className="text-sm font-medium text-pine-3">{voiceResult.loudnessLabel}</span>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <strong className="font-mono text-4xl font-semibold tabular-nums text-pine-3">
                      {voiceResult.loudnessScore}
                    </strong>
                    <span className="font-mono text-sm text-ink-3">{voiceResult.loudnessDb} dBFS</span>
                  </div>
                  <div className="fd-bar-track">
                    <div className="fd-bar-fill" style={{ width: `${voiceResult.loudnessScore}%` }} />
                  </div>
                </div>

                <div className="fd-metric-block space-y-2.5">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm text-ink-3">嗓音沙哑度</span>
                    <span className="text-sm font-medium text-cinnabar">{voiceResult.hoarsenessLabel}</span>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <strong className="font-mono text-4xl font-semibold tabular-nums text-ink">
                      {voiceResult.hoarsenessScore}
                    </strong>
                    <span className="font-mono text-sm text-ink-3">HNR {voiceResult.hnrDb} dB</span>
                  </div>
                  <div className="fd-bar-track">
                    <div
                      className="fd-bar-fill"
                      style={{
                        width: `${voiceResult.hoarsenessScore}%`,
                        background: voiceResult.hoarsenessScore >= 62 ? 'var(--cinnabar)' : voiceResult.hoarsenessScore >= 36 ? 'var(--gold)' : 'var(--pine)',
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* 细分声学客观参数 */}
              <div className="space-y-2.5">
                <h3 className="font-serif text-lg font-semibold text-ink">声带振动客观特征</h3>
                <div className="fd-channel-list">
                  <div className="fd-channel-col space-y-1.5">
                    <div className="text-sm text-ink-3">谐噪比 HNR</div>
                    <div className="font-mono text-2xl font-semibold tabular-nums text-pine-3">
                      {voiceResult.hnrDb} <span className="text-sm font-normal text-ink-3">dB</span>
                    </div>
                  </div>
                  <div className="fd-channel-col space-y-1.5">
                    <div className="text-sm text-ink-3">基频微扰 Jitter</div>
                    <div className="font-mono text-2xl font-semibold tabular-nums text-ink">
                      {voiceResult.jitterPct} <span className="text-sm font-normal text-ink-3">%</span>
                    </div>
                  </div>
                  <div className="fd-channel-col space-y-1.5">
                    <div className="text-sm text-ink-3">振幅微扰 Shimmer</div>
                    <div className="font-mono text-2xl font-semibold tabular-nums text-ink">
                      {voiceResult.shimmerPct} <span className="text-sm font-normal text-ink-3">%</span>
                    </div>
                  </div>
                </div>
              </div>

              <p className="fd-summary-note">{voiceResult.summary}</p>

              <div className="flex items-center justify-end gap-3 pt-1">
                <Button size="default" className="text-base px-5 h-11" onClick={onNextStep}>
                  查看综合报告 <ArrowRight className="size-4" />
                </Button>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="voice-empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fd-panel-empty"
            >
              <Mic className="size-10 text-pine/65" strokeWidth={1.4} />
              <h2 className="font-serif text-3xl font-semibold text-ink">闻声辨清浊</h2>
              <div className="fd-scope-list">
                {['洪亮度 dBFS', '沙哑度 HNR', 'Jitter / Shimmer', '实时语音对话'].map((t) => (
                  <span key={t} className="fd-scope-pill">{t}</span>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </aside>
    </div>
  )
}
