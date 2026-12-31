import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import { toast } from 'sonner'
import {
  Activity,
  Bot,
  CheckCircle2,
  FileText,
  Flame,
  Leaf,
  Lightbulb,
  ListChecks,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Pill,
  Printer,
  Save,
  ScanFace,
  Send,
  Sparkles,
  Stethoscope,
  TriangleAlert,
  User as UserIcon,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { AiDoctorPatient, ChatMessage, PatientInfo } from '@/api/types'
import { aiDoctorApi, clinicApi } from '@/api'
import { cn } from '@/lib/utils'
import { useAuth } from '@/stores/auth'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Progress, Switch } from '@/components/ui/misc'
import { PageHeader } from '@/components/common/page-header'
import { PageTransition, Reveal } from '@/components/common/motion'
import { Typewriter, Waveform } from '@/components/common/typewriter'
import { ReportView } from '@/components/common/report-view'
import { useSpeech } from '@/hooks/useSpeech'
import { createEngine } from '@/features/diagnosis/scripted'
import { CaptureDialog } from '@/features/diagnosis/capture-dialog'
import { EngineSwitch } from '@/features/diagnosis/engine-switch'
import { ReportProgress } from '@/features/diagnosis/report-progress'
import { reportToHtml, type DiagnosisEngine, type ReportData, type ReportSection } from '@/features/diagnosis/engine'
import {
  micSupported,
  speechErrorText,
  VoiceEngine,
  type VoiceDiagnosisData,
  type VoiceEngineError,
  type VoicePhase,
  type VoicePrescriptionData,
  type VoiceReport,
  type CaptureTarget,
  type TongueData,
} from '@/features/diagnosis/voiceEngine'

/* ------------------------------------------------------------------ *
 * 类型与常量
 * ------------------------------------------------------------------ */

/** 剧本模式（无麦克风时的降级方案）状态 */
type ScriptStatus = 'idle' | 'speaking' | 'listening' | 'thinking' | 'waiting' | 'ended'

const SCRIPT_STATUS_LABEL: Record<ScriptStatus, string> = {
  idle: '未开始',
  speaking: '小康正在说话',
  listening: '正在聆听…',
  thinking: '小康思考中',
  waiting: '等待您的回答',
  ended: '问诊已结束',
}

const PHASE_LABEL: Record<VoicePhase, string> = {
  idle: '未开始',
  connecting: '正在建立语音通道…',
  listening: '正在聆听',
  thinking: '小康思考中',
  speaking: '小康正在回答',
  done: '问诊已完成',
}

const PHASE_HINT: Record<VoicePhase, string> = {
  idle: '点击「开始语音问诊」，允许麦克风后直接说话即可。',
  connecting: '正在准备麦克风与语音通道，请稍候…',
  listening: '请像平时说话一样自然作答，停顿 2 秒小康就会接话。',
  thinking: '正在识别与辨证，请稍候…',
  speaking: '小康正在播报，播完会自动继续聆听。',
  done: '本次问诊已完成，可查看下方诊断与用药参考，或生成报告。',
}

/** 对话流条目：患者气泡展示后端 STT 文本，AI 气泡展示回复文字 */
type ConversationItem =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'ai'; id: string; text: string; phase?: string }
  | { kind: 'notice'; id: string; text: string; tone: 'info' | 'warn' | 'error' }

/** 后端语音片段：页面上让「AI 正在说」的文字与音频片段同序呈现 */
interface AudioSegment {
  seq: number
  text: string
}

const FALLBACK_ROUNDS = 5
const FALLBACK_SILENCE_MS = 2000
/** 音量条数量 */
/** 语音引擎名称（与 VoiceEngine.label 一致，避免渲染期读 ref） */
const VOICE_ENGINE_LABEL = '语音问诊（后端 VAD）'
/** 剧本引擎名称（通用剧本，不绑定具体用户） */
const SCRIPT_ENGINE_LABEL = '剧本引擎 · 通用问诊剧本'
/** 后端在开发者模式下返回的 phase 值 */
const DEVELOPER_PHASE = '开发者模式'
/** 空患者信息：开始前必须由用户选择或手动填写 */
const EMPTY_PATIENT: PatientInfo = { name: '', gender: '', age: '', occupation: '', mainComplaint: '' }

let seq = 0
const uid = (prefix: string) => `${prefix}-${Date.now()}-${(seq += 1)}`


/**
 * 合并 AI 正文与追问句。
 * 后端返回的 question 往往就是正文的最后一句问话,直接拼接会出现重复。
 * 这里只有在正文确实不包含它时才追加。
 */
function mergeReply(text: string, question: string): string {
  if (!question) return text
  if (!text) return question
  const norm = (x: string) => x.replace(/\s+/g, '')
  if (norm(text).includes(norm(question))) return text
  return `${text}\n${question}`
}


function mainComplaintFromReport(r: VoiceReport): string {
  if (r.patient?.main_complaint) return r.patient.main_complaint
  const firstPatient = (r.conversation ?? []).find((c) => c.role === 'patient')
  return firstPatient?.content ?? ''
}

/** 后端报告结构 → 页面既有报告组件所需的 ReportData */
function voiceReportToReportData(r: VoiceReport, fallback: PatientInfo): ReportData {
  const d = r.diagnosis
  const p = r.prescription
  const sections: ReportSection[] = []

  if ((r.findings?.length ?? 0) > 0) sections.push({ heading: '症状要点', items: r.findings ?? [] })

  if (p) {
    sections.push({
      heading: '用药参考',
      fields: [
        { label: '方剂', value: [p.formula_name, p.kind].filter(Boolean).join(' · ') || '—' },
        { label: '治法', value: p.principle || '—' },
      ],
      items: p.items.map(
        (it) => `${it.herb} ${it.dose}${it.role ? `（${it.role}）` : ''}${it.function ? ` · ${it.function}` : ''}${it.note ? ` · ${it.note}` : ''}`,
      ),
      boxed: { title: '用法与疗程', lines: [p.usage || '—', p.course || '—'] },
    })
    if (p.cautions.length > 0) sections.push({ heading: '注意事项', boxed: { title: '用药安全', tone: 'warn', lines: p.cautions } })
    if (p.evidence.length > 0) sections.push({ heading: '选方依据', items: p.evidence })
  }

  if ((r.doctor_advice?.length ?? 0) > 0) sections.push({ heading: '生活与饮食建议', items: r.doctor_advice ?? [] })

  return {
    title: r.title ?? '中医健康评估报告',
    patient: {
      name: r.patient?.name || fallback.name,
      gender: r.patient?.gender || fallback.gender,
      age: r.patient?.age || fallback.age,
      occupation: r.patient?.occupation || fallback.occupation,
      mainComplaint: mainComplaintFromReport(r) || fallback.mainComplaint,
    },
    diagnosis: {
      tcm: [d?.disease, d?.syndrome].filter(Boolean).join(' · ') || '—',
      constitution: d?.analysis || '—',
    },
    sections,
    footer: r.disclaimer ?? '本报告由 AI 中医助手小康生成，仅供参考，不能替代执业医师诊断。',
  }
}

/* ------------------------------------------------------------------ *
 * 页面
 * ------------------------------------------------------------------ */

export default function DiagnosisPage() {
  const user = useAuth((s) => s.user)

  /* ---- 模式：语音（默认） / 剧本（降级） ---- */
  const [mode, setMode] = useState<'voice' | 'script'>('voice')
  const [micOK, setMicOK] = useState(() => micSupported())
  const [rounds, setRounds] = useState(FALLBACK_ROUNDS)
  const [silenceMs, setSilenceMs] = useState(FALLBACK_SILENCE_MS)

  /* ---- 患者信息：不再预置任何演示患者，必须由用户选择或手动填写 ---- */
  const [patient, setPatient] = useState<PatientInfo>(EMPTY_PATIENT)
  /** 选择用户 / 手动填写的弹窗（步骤条） */
  const [pickerOpen, setPickerOpen] = useState(false)
  const hasPatient = patient.name.trim() !== ''

  /** 弹窗确认后写入患者信息并立即开诊 */
  const applyPatient = useCallback((p: PatientInfo) => {
    setPatient(p)
    return p
  }, [])

  /**
   * 已登录用户（含人脸登录）直接作为就诊人：
   * 登录后无需再在左侧选择用户，进入页面即可开始问诊。
   * 手动选过别的就诊人时不覆盖其选择。
   */
  const autoPatientRef = useRef(false)
  /** 开出的方：进度条关闭后自动下滑到这张卡片 */
  const prescriptionRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const name = user?.username?.trim()
    if (!name) return
    setPatient((p) => {
      if (p.name.trim() && !autoPatientRef.current) return p
      autoPatientRef.current = true
      return {
        name,
        gender: p.gender,
        age: user?.age?.trim() || p.age || '',
        occupation: user?.occupation?.trim() || p.occupation || '',
        mainComplaint: p.mainComplaint,
      }
    })
  }, [user])

  /** 开方进度条关闭后：自动平滑下滑到开出的方 */
  useEffect(() => {
    const onClosed = () => {
      window.setTimeout(() => {
        prescriptionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 120)
    }
    window.addEventListener('aidoc-progress-closed', onClosed)
    return () => window.removeEventListener('aidoc-progress-closed', onClosed)
  }, [])

  /* ---- 语音问诊状态 ---- */
  const engineRef = useRef<VoiceEngine | null>(null)
  const [phase, setPhase] = useState<VoicePhase>('idle')
  const [level, setLevel] = useState(0)
  const [round, setRound] = useState(0)
  const [conversation, setConversation] = useState<ConversationItem[]>([])
  const [diagnosis, setDiagnosis] = useState<VoiceDiagnosisData | null>(null)
  const [prescription, setPrescription] = useState<VoicePrescriptionData | null>(null)
  const [findings, setFindings] = useState<string[]>([])
  const [segments, setSegments] = useState<AudioSegment[]>([])
  /** 流式 STT 实时中间转写文本（说话过程中刷新，最终以 stt 为准） */
  const [partialText, setPartialText] = useState('')
  const [busy, setBusy] = useState(false)
  const [fatalError, setFatalError] = useState<VoiceEngineError | null>(null)
  /** 开发者模式：后端在 reply.phase 里给出「开发者模式」，此时不按 5 轮问诊流程走 */
  const [developer, setDeveloper] = useState(false)

  /* ---- 报告 ---- */
  const [report, setReport] = useState<ReportData | null>(null)
  const [reportOpen, setReportOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loadingReport, setLoadingReport] = useState(false)
  const sessionIdRef = useRef('')
  /** 是否已经开过一次语音会话（用于按钮可用性，渲染期可安全读取） */
  const [hasSession, setHasSession] = useState(false)
  /** 与 report state 同步，供回调读取最新值而不必进入依赖 */
  const reportRef = useRef<ReportData | null>(null)
  /** 正在流式生成的那条 AI 气泡 id（delta 追加 / reply 覆盖都用它） */
  const streamingIdRef = useRef<string | null>(null)
  /** 与 streamingIdRef 同步的 state，仅供渲染期安全读取 */
  const [streamingId, setStreamingId] = useState<string | null>(null)
  /* ---- 舌象/面部采集：请求直接打开弹窗，不依赖 listening 事件顺序 ---- */
  const [captureOpen, setCaptureOpen] = useState(false)
  const [captureHint, setCaptureHint] = useState('')
  const [captureTarget, setCaptureTarget] = useState<CaptureTarget>('tongue')
  const [tongue, setTongue] = useState<TongueData | null>(null)
  const [tonguePending, setTonguePending] = useState(false)
  const captureRequested = useRef(false)
  const resetCapture = useCallback(() => {
    captureRequested.current = false
    setCaptureOpen(false)
    setTonguePending(false)
  }, [])
  const pauseMic = useCallback(() => engineRef.current?.pauseMic(), [])
  const resumeMic = useCallback(() => engineRef.current?.resumeMic(), [])

  /** 修改流式气泡标记：ref 供事件回调同步读取，state 供渲染 */
  const setStreaming = useCallback((id: string | null) => {
    streamingIdRef.current = id
    setStreamingId(id)
  }, [])
  const allMessagesRef = useRef<ChatMessage[]>([])

  const active = phase !== 'idle' && phase !== 'done'

  const pushItem = useCallback((item: ConversationItem) => {
    setConversation((list) => [...list, item])
    if (item.kind === 'user' || item.kind === 'ai') {
      allMessagesRef.current = [
        ...allMessagesRef.current,
        {
          id: item.id,
          role: item.kind === 'ai' ? 'ai' : 'user',
          content: item.text,
          at: new Date().toISOString(),
        },
      ]
    }
  }, [])

  /** 音量条平滑：引擎按 100ms 回调一次，这里用 60ms 循环做衰减动画 */
  const levelTargetRef = useRef(0)
  const levelShownRef = useRef(0)
  useEffect(() => {
    const id = window.setInterval(() => {
      const target = levelTargetRef.current
      const cur = levelShownRef.current
      const next = target > cur ? cur + (target - cur) * 0.5 : cur * 0.82
      levelShownRef.current = next < 0.004 ? 0 : next
      setLevel(levelShownRef.current)
    }, 60)
    return () => window.clearInterval(id)
  }, [])

  /** 组装（或复用）语音引擎：事件在这里翻译成页面状态 */
  const ensureEngine = useCallback((): VoiceEngine => {
    if (engineRef.current) return engineRef.current
    const engine = new VoiceEngine({
      onLevel: (v) => {
        levelTargetRef.current = v
      },
      onError: (e) => {
        setFatalError(e)
      },
      onEvent: (e) => {
        switch (e.type) {
          case 'ready':
            setRounds(e.data.rounds)
            setSilenceMs(e.data.silence_ms)
            setRound(e.data.round)
            setPhase('listening')
            pushItem({
              kind: 'notice',
              id: uid('sys'),
              text: `语音会话已建立 · 共 ${e.data.rounds} 轮 · 停顿 ${(e.data.silence_ms / 1000).toFixed(1)} 秒自动接话`,
              tone: 'info',
            })
            break
          case 'state':
            setPhase(e.state)
            if (e.state === 'listening') setPartialText('')
            if (e.state === 'idle' || e.state === 'done') { setPartialText(''); resetCapture() }
            break
          case 'stt':
            setPartialText('')
            if (e.text.trim()) pushItem({ kind: 'user', id: uid('user'), text: e.text.trim() })
            break
          case 'stt_partial':
            setPartialText(e.text)
            break
          case 'delta': {
            // 大模型逐字输出：持续追加到「正在生成」的那条气泡（没有就新建一条）
            if (!e.text) break
            const id = streamingIdRef.current
            if (id) {
              setConversation((list) => list.map((it) => (it.kind === 'ai' && it.id === id ? { ...it, text: it.text + e.text } : it)))
            } else {
              const newId = uid('ai')
              setStreaming(newId)
              pushItem({ kind: 'ai', id: newId, text: e.text })
            }
            break
          }
          case 'reply': {
            setRound(e.data.round)
            setFindings(e.data.findings)
            // 新一轮开始：清掉上一轮展示的语音片段列表
            setSegments([])
            // 后端用 phase=开发者模式 表示该会话已切到通用助手：此时不再有 5 轮限制与诊断/处方
            setDeveloper(e.data.phase === DEVELOPER_PHASE)
            // reply 是本轮最终文本（已去 <think> 与重复段落）：用它覆盖流式气泡，而不是新增一条
            const finalText = mergeReply(
        e.data.text.trim(),
        e.data.question.trim(),
      )
            const id = streamingIdRef.current
            setStreaming(null)
            if (id) {
              if (finalText) {
                setConversation((list) => list.map((it) => (it.kind === 'ai' && it.id === id ? { ...it, text: finalText, phase: e.data.phase } : it)))
              } else {
                setConversation((list) => list.filter((it) => it.id !== id))
              }
            } else if (finalText) {
              pushItem({ kind: 'ai', id: uid('ai'), text: finalText, phase: e.data.phase })
            }
            break
          }
          case 'audio':
            setSegments((list) => (list.some((s) => s.seq === e.seq) ? list : [...list, { seq: e.seq, text: e.text }].sort((a, b) => a.seq - b.seq)))
            break
          case 'turn_end':
            setRound(e.data.round)
            setRounds(e.data.rounds)
            setStreaming(null)
            if (e.data.finished) setPhase('done')
            break
          case 'diagnosis':
            setDiagnosis(e.data)
            break
          case 'prescription':
            setPrescription(e.data)
            break
          case 'report': {
            const data = voiceReportToReportData(e.data, patient)
            reportRef.current = data
            setReport(data)
            break
          }
          case 'capture':
            if (!captureRequested.current) {
              captureRequested.current = true
              setCaptureTarget(e.target)
              setCaptureHint(e.hint || e.message)
              engineRef.current?.pauseMic()
              setCaptureOpen(true)
            }
            break
          case 'tongue_pending':
            setTonguePending(true)
            break
          case 'tongue': {
            setTonguePending(false)
            setTongue(e.data)
            const data = e.data
            const details = [data.tongue_body, data.tongue_shape, data.coating].filter((value) => value && value !== '不清')
            pushItem({
              kind: 'notice', id: uid('tg'), tone: 'info',
              text: details.length ? `舌象${data.inferred ? '（参考）' : ''}：${details.join('、')}${data.hint ? ` · ${data.hint}` : ''}` : '舌象已看过，继续问诊',
            })
            break
          }
          case 'greet': {
            const text = e.text.trim()
            if (text) setConversation((list) => list.some((item) => item.kind === 'ai' && item.text.trim() === text)
              ? list
              : [...list, { kind: 'ai', id: uid('greet'), text, phase: '主诉采集' }])
            break
          }
          case 'notice':
            pushItem({ kind: 'notice', id: uid('notice'), text: e.message, tone: 'warn' })
            break
          case 'error':
            pushItem({ kind: 'notice', id: uid('err'), text: e.message, tone: 'error' })
            break
          case 'socket_close':
            resetCapture()
            engineRef.current?.resumeMic()
            pushItem({ kind: 'notice', id: uid('sock'), text: `语音通道${e.detail}，正在尝试重连…`, tone: 'warn' })
            break
          default:
            break
        }
      },
    })
    engineRef.current = engine
    return engine
  }, [patient, pushItem, setStreaming, resetCapture])

  /* ---- 生命周期：清空音量、卸载时释放麦克风与连接 ---- */
  useEffect(
    () => () => {
      engineRef.current?.stop()
      engineRef.current = null
      levelTargetRef.current = 0
    },
    [],
  )

  useEffect(() => {
    const onHide = () => {
      levelTargetRef.current = 0
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])

  /** 移动浏览器要求在点击事件内解锁播放，不能等到网络请求返回。 */
  const unlockAudio = useCallback(() => {
    try {
      const ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (ctor) {
        const context = new ctor()
        void context.resume().catch(() => undefined)
        const source = context.createBufferSource()
        source.buffer = context.createBuffer(1, 1, 22050)
        source.connect(context.destination)
        source.start(0)
        window.setTimeout(() => void context.close().catch(() => undefined), 800)
      }
      const audio = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=')
      audio.volume = 0
      void audio.play().catch(() => undefined)
    } catch { /* 浏览器不支持时沿用引擎降级 */ }
  }, [])

  /** 开始语音问诊（必须已有确认过的患者信息；可传入刚落定的就诊人，避免读到旧闭包） */
  const startVoice = useCallback(async (override?: PatientInfo) => {
    if (busy || active) return
    unlockAudio()
    const who = override && override.name.trim() ? override : patient
    if (!who.name.trim()) {
      toast.error('请先选择或手动填写患者信息')
      setPickerOpen(true)
      return
    }
    resetCapture()
    setTongue(null)
    setBusy(true)
    setFatalError(null)
    setConversation([])
    setDiagnosis(null)
    setPrescription(null)
    setFindings([])
    setSegments([])
    setPartialText('')
    setReport(null)
    reportRef.current = null
    streamingIdRef.current = null
    setStreamingId(null)
    setRound(0)
    setDeveloper(false)
    allMessagesRef.current = []
    const engine = ensureEngine()
    try {
      // 先取配置（采样率/静音时长/轮数），失败不阻塞
      try {
        const cfg = await aiDoctorApi.voiceConfig()
        setRounds(cfg.rounds || FALLBACK_ROUNDS)
        setSilenceMs(cfg.silence_ms || FALLBACK_SILENCE_MS)
      } catch {
        /* 使用默认配置 */
      }
      const res = await engine.start(who)
      sessionIdRef.current = res.sessionId
      setHasSession(true)
      setRound(res.round)
      setDeveloper(res.phase === DEVELOPER_PHASE)
      setPhase('listening')
      const opening = mergeReply(res.reply.trim(), res.question.trim())
      if (opening) pushItem({ kind: 'ai', id: uid('ai'), text: opening, phase: res.phase })
      pushItem({ kind: 'notice', id: uid('sys'), text: '已开始采集语音，请直接说话（静音判定在后端完成）', tone: 'info' })
    } catch (e) {
      const err = e as VoiceEngineError
      setFatalError(err.code ? err : { code: 'unknown', message: e instanceof Error ? e.message : '开诊失败' })
      setPhase('idle')
    } finally {
      setBusy(false)
    }
  }, [busy, active, patient, ensureEngine, pushItem, resetCapture, unlockAudio])

  /** 选择用户 / 手动填写完成 → 写入患者信息并按当前模式开诊 */
  const confirmPatient = useCallback(
    (picked: PatientInfo) => {
      applyPatient(picked)
      setPickerOpen(false)
      toast.success(`已确认就诊人：${picked.name}`)
    },
    [applyPatient],
  )

  /** 停止 / 重新开始 */
  const stopVoice = useCallback(() => {
    engineRef.current?.stop()
    levelTargetRef.current = 0
    setStreaming(null)
    setPartialText('')
    setPhase('idle')
    setDeveloper(false)
    pushItem({ kind: 'notice', id: uid('sys'), text: '语音问诊已停止，麦克风已释放', tone: 'info' })
  }, [pushItem, setStreaming])

  /** 麦克风不可用时的降级：切到剧本引擎（纯文字 + 浏览器 TTS） */
  const useScriptFallback = useCallback(() => {
    engineRef.current?.stop()
    engineRef.current = null
    levelTargetRef.current = 0
    setPhase('idle')
    setFatalError(null)
    setMicOK(false)
    setMode('script')
    toast.info('已切换到剧本模式：可用文字问答继续完成问诊')
  }, [])

  /** 手动切换模式 */
  const switchMode = useCallback(
    (next: 'voice' | 'script') => {
      if (next === mode) return
      if (active) return
      engineRef.current?.stop()
      levelTargetRef.current = 0
      setPhase('idle')
      setFatalError(null)
      setSegments([])
      setMode(next)
    },
    [mode, active],
  )

  /* ---- 报告 ---- */
  const saveReport = async () => {
    if (!report) return
    if (!user) return toast.error('请先登录，报告才能归档到「我的诊室」')
    setSaving(true)
    try {
      await clinicApi.saveReport({ patientInfo: report.patient, content: reportToHtml(report), conversationHistory: allMessagesRef.current })
      toast.success('报告已归档到我的诊室')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  /** 查看报告：优先用事件推送的报告，没有就按备用接口拉一次 */
  const openReport = useCallback(async () => {
    if (reportRef.current) {
      setReportOpen(true)
      return
    }
    const sessionId = sessionIdRef.current
    if (!sessionId) {
      toast.error('还没有可用的问诊记录，请先完成一次问诊')
      return
    }
    setLoadingReport(true)
    try {
      const raw = await aiDoctorApi.fetchReport(sessionId)
      const data = voiceReportToReportData(raw, patient)
      reportRef.current = data
      setReport(data)
      setReportOpen(true)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '报告生成失败，请稍后重试')
    } finally {
      setLoadingReport(false)
    }
  }, [patient])

  const progressPct = Math.round((Math.min(round, rounds) / Math.max(rounds, 1)) * 100)
  /** 正在流式生成的气泡 id（state，渲染期安全读取；由 setStreaming 维护） */
  const voiceStreamingId = streamingId

  return (
    <PageTransition>
      <div className="mx-auto max-w-7xl px-4 py-10 md:px-6">
        <PageHeader
          eyebrow="预诊"
          title="AI 预诊 · 小康"
          description="按下开始即可用语音与小康对话：您只需自然作答，小康会在您停顿两秒后接话，逐轮追问并实时播报，满五轮给出辨证结论与用药参考。"
          actions={
            <>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                {mode === 'voice' ? <Mic className="size-4 text-pine" /> : <Bot className="size-4 text-pine" />}
                语音问诊
                <Switch checked={mode === 'voice'} onCheckedChange={(v) => switchMode(v ? 'voice' : 'script')} disabled={active || !micOK} />
              </label>
              <Badge variant={mode === 'voice' ? 'soft' : 'secondary'} className="gap-1">
                {mode === 'voice' ? <Sparkles className="size-3" /> : <Bot className="size-3" />}
                {mode === 'voice' ? '后端静音断句' : '剧本降级'}
              </Badge>
            </>
          }
        />

        {fatalError && (
          <Reveal delay={0.02} className="mt-6">
            <div className="flex flex-wrap items-start gap-3 rounded-2xl border border-cinnabar/30 bg-cinnabar-soft/50 px-4 py-3 text-sm text-ink-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-cinnabar" />
              <div className="min-w-[220px] flex-1">
                <div className="font-medium text-ink">{speechErrorText(fatalError.code, fatalError.cause)}</div>
                <p className="mt-1 text-xs text-ink-3">
                  可检查麦克风权限后重试；也可以切换到剧本模式，用文字问答完成同样的问诊流程。
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => void startVoice()}>
                  <Mic /> 重试语音
                </Button>
                <Button size="sm" variant="cinnabar" onClick={useScriptFallback}>
                  <Bot /> 改用剧本模式
                </Button>
              </div>
            </div>
          </Reveal>
        )}

        <div className="mt-8 grid gap-6 lg:grid-cols-[300px_1fr]">
          {/* 左：患者信息 + 语音会话控制 */}
          <Reveal delay={0.05} className="space-y-4">
            <div className="rounded-2xl border border-line bg-card p-5 shadow-paper">
              <div className="flex items-center justify-between">
                <div className="text-xs text-muted-foreground">就诊人</div>
                {hasPatient && <span className="text-[10px] text-ink-3">已确认</span>}
              </div>
              <div className="mt-2 flex items-center gap-3">
                <span className={cn('grid size-12 place-items-center rounded-full font-serif text-lg', hasPatient ? 'bg-pine text-paper-2' : 'border border-dashed border-line-2 bg-paper-3/60 text-ink-3')}>
                  {hasPatient ? patient.name.slice(0, 1) : <UserIcon className="size-5" />}
                </span>
                <div className="min-w-0">
                  <div className="truncate font-serif text-xl font-semibold text-ink">{hasPatient ? patient.name : '未选择'}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {hasPatient ? [patient.gender, patient.age, patient.occupation].filter(Boolean).join(' · ') || '资料未完善' : '请先选择用户或手动填写'}
                  </div>
                </div>
              </div>
              {hasPatient && patient.mainComplaint && (
                <p className="mt-3 rounded-lg bg-paper-3/60 px-3 py-2 text-xs leading-relaxed text-ink-2">主诉：{patient.mainComplaint}</p>
              )}
              {!active && !busy && (
                <Button variant="outline" className="mt-4 w-full" onClick={() => setPickerOpen(true)}>
                  <UserIcon /> {hasPatient ? '更换就诊人' : '选择 / 填写就诊人'}
                </Button>
              )}
            </div>

            <div className="rounded-2xl border border-line bg-card p-5 shadow-paper">
              <div className="flex items-center justify-between">
                <div className="text-xs text-muted-foreground">会话状态</div>
                <Badge
                  variant={developer ? 'outline' : phase === 'listening' ? 'cinnabar' : active ? 'soft' : 'secondary'}
                  className={cn('gap-1.5', developer && 'border-transparent bg-violet-100 text-violet-700')}
                >
                  {active && <span className="size-1.5 animate-breathe rounded-full bg-current opacity-70" />}
                  {developer ? '开发者模式' : PHASE_LABEL[phase]}
                </Badge>
              </div>

              {developer ? (
                <div className="mt-3 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs leading-relaxed text-violet-800">
                  当前会话已切换为通用助手：不再按中医问诊流程推进，也没有轮次限制与诊断 / 处方输出。说「退出开发者模式」即可回到中医师。
                </div>
              ) : (
                <>
                  <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      第 <span className="font-mono text-sm text-ink">{Math.min(round, rounds)}</span> / {rounds} 轮
                    </span>
                    <span className="flex items-center gap-1">
                      <Activity className="size-3" /> 静音判定 {(silenceMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                  <Progress value={progressPct} className="mt-2" indicatorClassName={phase === 'done' ? 'bg-pine' : 'bg-cinnabar'} />
                </>
              )}

              <div className="mt-4">
                <VoiceWave level={level} active={phase === 'listening'} />
              </div>

              <p className="mt-3 text-[11px] leading-relaxed text-ink-3">{PHASE_HINT[phase]}</p>

              <div className="mt-4 grid gap-2">
                {active ? (
                  <Button size="lg" variant="cinnabar" onClick={stopVoice}>
                    <PhoneOff /> 停止问诊
                  </Button>
                ) : (
                  <Button
                    size="lg"
                    onClick={() => {
                      if (!hasPatient) setPickerOpen(true)
                      else void startVoice()
                    }}
                    disabled={busy || mode !== 'voice' || !micOK}
                  >
                    <Phone /> {busy ? '正在开诊…' : hasPatient ? (phase === 'done' ? '重新开始问诊' : '开始语音问诊') : '选择就诊人并开始'}
                  </Button>
                )}
                <Button variant="outline" onClick={() => void openReport()} disabled={!report && !hasSession}>
                  <FileText /> {loadingReport ? '正在生成…' : '查看健康报告'}
                </Button>
                {active && (
                  <Button
                    variant="soft"
                    onClick={() => engineRef.current?.finishSpeaking()}
                    disabled={phase !== 'listening'}
                    title="不想等 2 秒自动断句时，点这里立刻结束这句话"
                  >
                    <CheckCircle2 /> 说完了（立即回答）
                  </Button>
                )}
                {active && (
                  <Button variant="ghost" onClick={() => engineRef.current?.cancelTurn()} title="放弃本轮已说的话，重新聆听">
                    <MicOff /> 取消本轮
                  </Button>
                )}
              </div>
              {!micOK && <p className="mt-3 text-[11px] text-ink-3">当前浏览器不支持麦克风采集，已提供剧本模式降级。</p>}
            </div>

            <div className="rounded-2xl border border-dashed border-line-2 p-4 text-xs text-muted-foreground">
              <div className="flex items-center gap-1.5 font-medium text-ink-2">
                <Sparkles className="size-3.5 text-gold" />
                引擎：{mode === 'voice' ? VOICE_ENGINE_LABEL : SCRIPT_ENGINE_LABEL}
              </div>
              <p className="mt-1.5 leading-relaxed">
                {mode === 'voice'
                  ? '前端只负责 16kHz 单声道 PCM 持续推流与按 seq 播放语音，断句与辨证都在后端完成。'
                  : '剧本引擎按预设步骤推进，用于浏览器不支持麦克风或用户拒绝授权时的降级演示。'}
              </p>
            </div>
          </Reveal>

          {/* 右：对话 / 语音可视化 */}
          <Reveal delay={0.1}>
            {mode === 'voice' ? (
              <VoicePanel
                phase={phase}
                level={level}
                items={conversation}
                segments={segments}
                streamingId={voiceStreamingId}
                developer={developer}
                partial={partialText}
                onStop={stopVoice}
              />
            ) : (
              <ScriptPanel patient={patient} />
            )}
          </Reveal>
        </div>

        {/* 结果区：诊断结论 + 用药参考（开发者模式下不会有诊断/处方事件，直接不渲染） */}
        <AnimatePresence initial={false}>
          {!developer && (diagnosis || prescription || findings.length > 0) && (
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="mt-6 grid gap-6 lg:grid-cols-[1fr_1.35fr]"
            >
              {diagnosis && <DiagnosisCard data={diagnosis} findings={findings} />}
              {prescription && (
                <div ref={prescriptionRef} className="scroll-mt-24">
                  <PrescriptionCard data={prescription} />
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 开始问诊前：选择用户 → 确认/补全信息 → 开始 */}
      {captureOpen && (
        <CaptureDialog
          target={captureTarget}
          hint={captureHint}
          pauseMic={pauseMic}
          resumeMic={resumeMic}
          onClose={() => {
            engineRef.current?.sendJson({ type: 'capture_skip', kind: captureTarget })
            resetCapture()
          }}
          onShot={(image) => {
            if (!engineRef.current?.sendImage(image, captureTarget)) {
              toast.error('照片上传失败，请检查连接后重试')
              return false
            }
            resetCapture()
            setTonguePending(captureTarget !== 'face')
            pushItem({ kind: 'notice', id: uid('tgs'), text: captureTarget === 'face' ? '面部照片已提交，继续问诊' : 'AI 正在看您的舌苔…', tone: 'info' })
            return true
          }}
        />
      )}
      {tonguePending && (
        <div className="pointer-events-none fixed bottom-5 left-5 z-30 rounded-full border border-line bg-card/95 px-3.5 py-1.5 text-xs text-muted-foreground shadow-lift backdrop-blur">AI 正在看您的舌苔…</div>
      )}
      {tongue && (
        <div className="pointer-events-none fixed bottom-5 left-5 z-30 max-w-xs rounded-2xl border border-line bg-card/95 px-4 py-3 text-xs shadow-lift backdrop-blur">
          <div className="flex items-center gap-2 font-medium text-ink"><ScanFace className="size-3.5" />{tongue.inferred ? '舌象参考' : '舌象已采集'}</div>
          <div className="mt-1 text-muted-foreground">舌质 {tongue.tongue_body} · 舌体 {tongue.tongue_shape} · 舌苔 {tongue.coating}{tongue.inferred && tongue.note ? `（${tongue.note}）` : ''}</div>
          {tongue.hint && <div className="mt-1 text-muted-foreground">{tongue.hint}</div>}
        </div>
      )}
      <EngineSwitch />
      <ReportProgress />
      <PatientPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        patient={patient}
        mode={mode}
        busy={busy}
        onConfirm={confirmPatient}
        onStartVoice={(p) => void startVoice(p)}
      />

      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader className="print:hidden">
            <DialogTitle>健康评估报告</DialogTitle>
            <DialogDescription>由本次语音问诊自动生成，可归档到「我的诊室」或直接打印。</DialogDescription>
          </DialogHeader>
          {report && <ReportView report={report} className="print-area rounded-xl border border-line p-6" />}
          <div className="flex flex-wrap justify-end gap-2 print:hidden">
            <Button variant="outline" onClick={() => window.print()}>
              <Printer /> 打印
            </Button>
            {user ? (
              <Button onClick={() => void saveReport()} disabled={saving}>
                <Save /> {saving ? '保存中…' : '归档到我的诊室'}
              </Button>
            ) : (
              <Button asChild>
                <Link to="/login" state={{ from: '/diagnosis' }}>
                  <UserIcon /> 登录后归档
                </Link>
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </PageTransition>
  )
}

/* ------------------------------------------------------------------ *
 * 选择用户 / 手动填写（开始问诊前的必经步骤）
 * ------------------------------------------------------------------ */

type Gender = '男' | '女' | '其他'
const GENDERS: Gender[] = ['男', '女', '其他']
const STEP_TITLES = ['选择用户', '填写信息', '确认开诊'] as const

function PatientPickerDialog({
  open,
  onOpenChange,
  patient,
  mode,
  busy,
  onConfirm,
  onStartVoice,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  /** 当前已确认的患者信息（复用时作为初始值） */
  patient: PatientInfo
  mode: 'voice' | 'script'
  busy: boolean
  /** 确认患者信息（写入页面状态） */
  onConfirm: (p: PatientInfo) => void
  /** 语音模式下确认后立即开诊 */
  onStartVoice: (p?: PatientInfo) => void
}) {
  const [step, setStep] = useState(0)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [patients, setPatients] = useState<AiDoctorPatient[]>([])
  const [source, setSource] = useState<'list' | 'manual'>('manual')
  const [draft, setDraft] = useState<PatientInfo>(EMPTY_PATIENT)

  // 打开时拉取可选用户；为空则直接进入手动填写
  useEffect(() => {
    if (!open) return
    setStep(0)
    setLoadError(null)
    setDraft(patient.name ? patient : EMPTY_PATIENT)
    setLoading(true)
    let alive = true
    void aiDoctorApi
      .listPatients()
      .then((list) => {
        if (!alive) return
        setPatients(list)
        if (list.length === 0) {
          setSource('manual')
          setStep(1)
        } else {
          setSource('list')
        }
      })
      .catch((e: unknown) => {
        if (!alive) return
        setPatients([])
        setSource('manual')
        setLoadError(e instanceof Error ? e.message : '用户列表加载失败')
        setStep(1)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
    // 仅在打开时同步一次，避免每次输入都重新拉取
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const pick = (p: AiDoctorPatient) => {
    // 选中用户后把姓名预填进表单，其余资料由用户补全
    setDraft((d) => ({ ...d, name: p.name }))
    setSource('list')
    setStep(1)
  }

  const nameOK = draft.name.trim() !== ''

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>开始问诊前，请先确认就诊人</DialogTitle>
          <DialogDescription>可以选用已有用户，也可以直接手动填写。姓名是必填项。</DialogDescription>
        </DialogHeader>

        {/* 步骤条：选择用户 → 填写信息 → 确认开诊 */}
        <ol className="flex items-center gap-2 text-xs">
          {STEP_TITLES.map((title, i) => {
            const reachable = i === 0 || nameOK
            return (
              <li key={title} className="flex flex-1 items-center gap-2">
                <button
                  type="button"
                  disabled={!reachable}
                  onClick={() => reachable && setStep(i)}
                  className={cn(
                    'flex items-center gap-1.5 rounded-full border px-2.5 py-1 transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                    i === step ? 'border-pine bg-pine text-paper-2' : 'border-line text-ink-3 enabled:cursor-pointer enabled:hover:border-pine/50',
                  )}
                >
                  <span className={cn('grid size-4 place-items-center rounded-full text-[10px]', i === step ? 'bg-paper-2 text-pine' : 'bg-paper-3 text-ink-3')}>{i + 1}</span>
                  {title}
                </button>
                {i < STEP_TITLES.length - 1 && <span className="h-px flex-1 bg-line" />}
              </li>
            )
          })}
        </ol>

        {/* 第 1 步：选择用户 */}
        {step === 0 && (
          <div className="space-y-3">
            {loading ? (
              <div className="rounded-xl border border-line bg-paper-2/60 px-4 py-6 text-center text-sm text-ink-3">正在加载用户列表…</div>
            ) : patients.length === 0 ? (
              <div className="rounded-xl border border-gold/40 bg-gold-soft/60 px-4 py-3 text-sm text-ink-2">
                暂无已注册用户，请手动填写患者信息。
                {loadError && <div className="mt-1 text-xs text-ink-3">（{loadError}，仍可手动填写）</div>}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-xs text-muted-foreground">共 {patients.length} 位可选用户</div>
                {patients.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => pick(p)}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
                      draft.name === p.name ? 'border-pine bg-pine-soft/60' : 'border-line hover:border-pine/50',
                    )}
                  >
                    <span className="grid size-9 place-items-center rounded-full bg-paper-3 font-serif text-sm text-ink-2">{p.name.slice(0, 1)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{p.name}</span>
                      {p.email && <span className="block truncate text-xs text-ink-3">{p.email}</span>}
                    </span>
                    <span className="text-xs text-pine-3">选择</span>
                  </button>
                ))}
              </div>
            )}
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                setSource('manual')
                setStep(1)
              }}
            >
              <UserIcon /> 手动填写患者信息
            </Button>
          </div>
        )}

        {/* 第 2 步：补全信息 */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{source === 'list' && draft.name ? '已选用已有用户，可继续补充资料' : '手动填写患者信息'}</span>
              {patients.length > 0 && (
                <button type="button" className="cursor-pointer text-pine underline underline-offset-2" onClick={() => setStep(0)}>
                  返回选择用户
                </button>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="text-xs text-muted-foreground">
                  姓名 <span className="text-cinnabar">*</span>
                </span>
                <Input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder="" className="h-10" autoFocus />
              </label>
              <div className="space-y-1.5">
                <span className="text-xs text-muted-foreground">性别</span>
                <div className="flex gap-2">
                  {GENDERS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, gender: d.gender === g ? '' : g }))}
                      className={cn(
                        'flex-1 cursor-pointer rounded-lg border px-3 py-2 text-sm transition-colors',
                        draft.gender === g ? 'border-pine bg-pine text-paper-2' : 'border-line hover:border-pine/50',
                      )}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>
              <label className="space-y-1.5">
                <span className="text-xs text-muted-foreground">年龄</span>
                <Input value={draft.age} onChange={(e) => setDraft((d) => ({ ...d, age: e.target.value }))} placeholder="" className="h-10" />
              </label>
              <label className="space-y-1.5">
                <span className="text-xs text-muted-foreground">职业</span>
                <Input value={draft.occupation} onChange={(e) => setDraft((d) => ({ ...d, occupation: e.target.value }))} placeholder="" className="h-10" />
              </label>
            </div>
            <label className="block space-y-1.5">
              <span className="text-xs text-muted-foreground">主诉（可选）</span>
              <Input
                value={draft.mainComplaint}
                onChange={(e) => setDraft((d) => ({ ...d, mainComplaint: e.target.value }))}
                placeholder=""
                className="h-10"
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button disabled={!nameOK} onClick={() => setStep(2)}>
                下一步：确认
              </Button>
            </div>
          </div>
        )}

        {/* 第 3 步：确认并开始 */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="rounded-xl border border-pine/25 bg-pine-soft/40 p-4">
              <div className="text-xs text-pine-3/80">将以下信息提交给小康</div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                {(
                  [
                    ['姓名', draft.name],
                    ['性别', draft.gender || '—'],
                    ['年龄', draft.age || '—'],
                    ['职业', draft.occupation || '—'],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className="font-medium text-ink">{v}</dd>
                  </div>
                ))}
                <div className="col-span-2">
                  <dt className="text-xs text-muted-foreground">主诉</dt>
                  <dd className="text-ink-2">{draft.mainComplaint || '—'}</dd>
                </div>
              </dl>
            </div>
            <div className="flex justify-between gap-2">
              <Button variant="ghost" onClick={() => setStep(1)}>
                返回修改
              </Button>
              <Button
                disabled={busy || !nameOK}
                onClick={() => {
                  const picked: PatientInfo = {
                    name: draft.name.trim(),
                    gender: draft.gender,
                    age: draft.age.trim(),
                    occupation: draft.occupation.trim(),
                    mainComplaint: draft.mainComplaint.trim(),
                  }
                  onConfirm(picked)
                  if (mode === 'voice') onStartVoice(picked)
                }}
              >
                <Phone /> {mode === 'voice' ? '确认并开始语音问诊' : '确认就诊人'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ *
 * 语音可视化面板
 * ------------------------------------------------------------------ */

function VoicePanel({
  phase,
  level,
  items,
  segments,
  streamingId,
  developer,
  partial,
  onStop,
}: {
  phase: VoicePhase
  level: number
  items: ConversationItem[]
  segments: AudioSegment[]
  /** 正在流式生成的气泡 id（显示"正在输入"光标） */
  streamingId: string | null
  /** 开发者模式：通用助手，不显示问诊轮次与诊断相关元素 */
  developer: boolean
  /** 流式 STT 实时转写文本（说话过程中刷新） */
  partial: string
  onStop: () => void
}) {
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [items, segments.length])

  const speaking = phase === 'speaking'

  return (
    <div className="flex h-[640px] flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-paper">
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <div className="flex items-center gap-2 text-sm text-ink-2">
          <span
            className={cn(
              'grid size-8 place-items-center rounded-full',
              developer ? 'bg-violet-100 text-violet-700' : phase === 'listening' ? 'bg-cinnabar-soft text-cinnabar' : 'bg-pine-soft text-pine-3',
            )}
          >
            {developer ? <Sparkles className="size-4" /> : phase === 'listening' ? <Mic className="size-4" /> : phase === 'speaking' ? <Volume2 className="size-4" /> : <Bot className="size-4" />}
          </span>
          <span>{developer ? '开发者模式 · 通用助手' : PHASE_LABEL[phase]}</span>
          {phase === 'listening' && !developer && <span className="size-1.5 animate-breathe rounded-full bg-cinnabar" />}
          {developer && <Badge className="border-transparent bg-violet-100 text-violet-700">通用助手</Badge>}
        </div>
        <Waveform active={phase === 'listening' || speaking} bars={18} className="h-6" tone={developer ? 'bg-violet-400' : phase === 'listening' ? 'bg-cinnabar' : 'bg-pine'} />
      </div>

      <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto p-5">
        {items.length === 0 && (
          <div className="grid h-full place-items-center text-center">
            <div className="max-w-sm">
              <div className="mx-auto grid size-16 place-items-center rounded-2xl bg-pine-soft text-pine-3">
                <Mic className="size-8" />
              </div>
              <h3 className="mt-4 font-serif text-xl font-semibold text-ink">您好，我是小康</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                点击左侧「开始语音问诊」，允许麦克风后直接说出您的不适。您不需要按任何按钮，停顿两秒我就会接话。
              </p>
            </div>
          </div>
        )}
        <AnimatePresence initial={false}>
          {items.map((item) => (
            <Bubble key={item.id} item={item} streaming={item.id === streamingId} />
          ))}
        </AnimatePresence>

        {phase === 'thinking' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="grid size-8 place-items-center rounded-full bg-pine-soft text-pine-3">
              <Bot className="size-4" />
            </span>
            <span className="flex gap-1">
              {[0, 1, 2].map((i) => (
                <motion.span
                  key={i}
                  className="size-1.5 rounded-full bg-ink-3"
                  animate={{ opacity: [0.3, 1, 0.3] }}
                  transition={{ duration: 1, repeat: Infinity, delay: i * 0.2 }}
                />
              ))}
            </span>
            <span className="text-xs">正在识别与辨证…</span>
          </motion.div>
        )}

        {/* 语音片段与文字同步：后端按 seq 推送，前端严格按 seq 播放 */}
        {speaking && segments.length > 0 && (
          <div className="rounded-2xl border border-pine/25 bg-pine-soft/40 p-4">
            <div className="flex items-center gap-1.5 text-xs text-pine-3">
              <Volume2 className="size-3.5" /> 正在播报（共 {segments.length} 段，按序播放）
            </div>
            <ol className="mt-2 space-y-1 text-sm text-ink-2">
              {segments.map((s) => (
                <li key={s.seq} className="flex gap-2">
                  <span className="mt-1 font-mono text-[10px] text-ink-3">#{s.seq + 1}</span>
                  <span>{s.text}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      <div className="border-t border-line bg-paper-2/60 p-4">
        {phase === 'listening' && (
          <div className="mb-3 flex items-center gap-3 text-sm text-cinnabar">
            <span className="grid size-8 place-items-center rounded-full bg-cinnabar-soft">
              <Mic className="size-4" />
            </span>
            <div className="flex-1">
              <div className="text-xs text-ink-3">正在聆听，停顿两秒小康就会接话</div>
              {partial && (
                <div className="mt-1 truncate text-sm text-ink">
                  <span className="text-cinnabar">实时转写：</span>{partial}
                </div>
              )}
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-paper-3">
                <div className="h-full rounded-full bg-cinnabar transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={onStop}>
              <MicOff className="size-4" /> 停止
            </Button>
          </div>
        )}
        <div className="flex items-center justify-between text-[11px] text-ink-3">
          <span>提示：建议佩戴耳机、在安静环境中作答，避免音箱回声被再次采集。</span>
          <span className="hidden sm:inline">16kHz · 单声道 · PCM16 持续推流</span>
        </div>
      </div>
    </div>
  )
}

/**
 * 说话波浪：记录最近若干个时刻的音量，画成一条上下对称的流动波形。
 * 说话时波幅随音量起伏；空闲时做缓慢的呼吸，避免看起来像卡住。
 */
function VoiceWave({ level, active }: { level: number; active: boolean }) {
  const POINTS = 56 // 采样点数量
  const W = 340
  const H = 132
  const mid = H / 2

  const historyRef = useRef<number[]>(Array.from({ length: POINTS }, () => 0))
  const levelRef = useRef(0)
  const activeRef = useRef(active)
  const [, forceTick] = useState(0)

  // 电平跟随（不触发重渲染，交给下面的定时器统一刷新）
  useEffect(() => {
    levelRef.current = active ? Math.min(1, Math.max(0, level)) : 0
  }, [level, active])

  // 切换聆听状态时把波形清平
  useEffect(() => {
    activeRef.current = active
    historyRef.current = Array.from({ length: POINTS }, () => 0)
  }, [active])

  // 每 70ms 采样一次，形成向左流动的波形
  useEffect(() => {
    const id = window.setInterval(() => {
      const h = historyRef.current
      h.shift()
      const idle = 0.05 + 0.035 * Math.sin(Date.now() / 760)
      h.push(activeRef.current ? levelRef.current : idle)
      forceTick((t) => t + 1)
    }, 70)
    return () => window.clearInterval(id)
  }, [])

  const step = W / (POINTS - 1)
  const heights = historyRef.current.map((v, i) => {
    const taper = 0.4 + 0.6 * Math.sin((i / (POINTS - 1)) * Math.PI) // 两端收窄，更像一道波
    return 5 + v * (mid - 16) * taper
  })

  const line = (sign: 1 | -1) =>
    heights
      .map((h, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${(mid - sign * h).toFixed(1)}`)
      .join(' ')

  const topPath = line(1)
  const areaPath = `${topPath} ${heights
    .map((_h, i) => `L${((POINTS - 1 - i) * step).toFixed(1)},${(mid + heights[POINTS - 1 - i]).toFixed(1)}`)
    .join(' ')} Z`

  const stroke = active ? 'var(--color-cinnabar, #c0392b)' : 'var(--color-line-2, #cfc9bd)'

  return (
    <div className="relative w-full overflow-hidden rounded-2xl border border-line bg-paper-3/40">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-[132px] w-full" preserveAspectRatio="none">
        <defs>
          <linearGradient id="waveFill" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.05" />
            <stop offset="50%" stopColor={stroke} stopOpacity={active ? 0.32 : 0.14} />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.05" />
          </linearGradient>
        </defs>
        {/* 中线 */}
        <line x1="0" y1={mid} x2={W} y2={mid} stroke={stroke} strokeOpacity="0.18" strokeDasharray="4 6" />
        {/* 波浪主体 */}
        <path d={areaPath} fill="url(#waveFill)" />
        <path d={topPath} fill="none" stroke={stroke} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <path
          d={line(-1)}
          fill="none"
          stroke={stroke}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.85"
        />
      </svg>

      <div className="pointer-events-none absolute inset-0 grid place-items-center">
        <div
          className={cn(
            'flex items-center gap-2 rounded-full border px-3 py-1.5 backdrop-blur-sm transition-colors',
            active ? 'border-cinnabar/40 bg-paper-2/70 text-cinnabar' : 'border-line bg-paper-2/70 text-ink-3',
          )}
        >
          <Mic className="size-4" />
          <span className="text-xs">{active ? '聆听中' : '未采音'}</span>
        </div>
      </div>
    </div>
  )
}

function Bubble({ item, streaming = false }: { item: ConversationItem; streaming?: boolean }) {
  if (item.kind === 'notice') {
    const tone =
      item.tone === 'error'
        ? 'border-cinnabar/30 bg-cinnabar-soft/60 text-ink-2'
        : item.tone === 'warn'
          ? 'border-gold/40 bg-gold-soft/60 text-ink-2'
          : 'border-line bg-paper-3/50 text-ink-3'
    return (
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex justify-center">
        <div className={cn('flex max-w-[90%] items-start gap-2 rounded-xl border px-3 py-2 text-xs', tone)}>
          {item.tone === 'info' ? <Sparkles className="mt-0.5 size-3.5 shrink-0" /> : <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />}
          <span>{item.text}</span>
        </div>
      </motion.div>
    )
  }
  const ai = item.kind === 'ai'
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={cn('flex items-start gap-3', !ai && 'flex-row-reverse')}>
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-full', ai ? 'bg-pine-soft text-pine-3' : 'bg-paper-3 text-ink-2')}>
        {ai ? <Bot className="size-4" /> : <UserIcon className="size-4" />}
      </span>
      <div className={cn('max-w-[78%] space-y-1')}>
        <div className={cn('rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-line', ai ? 'rounded-tl-sm bg-paper-3/70 text-ink' : 'rounded-tr-sm bg-pine text-paper-2')}>
          {item.text}
          {/* 流式生成中：闪烁光标表示"正在输入"，reply 到达后消失 */}
          {streaming && <span className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-pine-3" aria-label="正在输入" />}
        </div>
        <div className={cn('flex items-center gap-1 text-[10px] text-ink-3', !ai && 'justify-end')}>
          {ai ? (
            <>
              <Stethoscope className="size-3" />
              {streaming ? '正在生成…' : item.phase ? `${item.phase} · 语音回复` : '语音回复'}
            </>
          ) : (
            <>
              <Mic className="size-3" />
              语音识别
            </>
          )}
        </div>
      </div>
    </motion.div>
  )
}

/* ------------------------------------------------------------------ *
 * 结果卡：诊断结论 / 用药参考
 * ------------------------------------------------------------------ */

function DiagnosisCard({ data, findings }: { data: VoiceDiagnosisData; findings: string[] }) {
  const pct = Math.round(Math.max(0, Math.min(1, data.confidence)) * 100)
  const likely = pct >= 70
  return (
    <div className="rounded-2xl border border-pine/25 bg-pine-soft/40 p-6 shadow-paper">
      <div className="flex items-center gap-2">
        <span className="grid size-10 place-items-center rounded-xl bg-pine text-paper-2">
          <Stethoscope className="size-5" />
        </span>
        <div>
          <div className="text-xs text-pine-3/80">诊断结论</div>
          <h3 className="font-serif text-2xl font-semibold text-pine-3">{data.disease || '—'}</h3>
        </div>
      </div>

      <div className="mt-4">
        <div className="text-xs text-pine-3/80">辨证分型</div>
        <div className="mt-0.5 font-serif text-lg font-semibold text-ink">{data.syndrome || '—'}</div>
      </div>

      <div className="mt-4">
        <div className="flex items-center justify-between text-xs text-ink-3">
          <span>辨证把握度</span>
          <span className={cn('font-mono', likely ? 'text-pine-3' : 'text-cinnabar')}>{pct}%</span>
        </div>
        <Progress value={pct} className="mt-1.5" indicatorClassName={likely ? 'bg-pine' : 'bg-cinnabar'} />
      </div>

      {data.analysis && (
        <div className="mt-4 rounded-xl border border-line bg-card/80 p-4 text-sm leading-relaxed text-ink-2">
          <div className="mb-1 flex items-center gap-1.5 text-xs text-pine-3">
            <ListChecks className="size-3.5" /> 辨证分析
          </div>
          {data.analysis}
        </div>
      )}

      {findings.length > 0 && (
        <div className="mt-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs text-pine-3">
            <Leaf className="size-3.5" /> 采集到的症状要点
          </div>
          <ul className="space-y-1.5 text-sm text-ink-2">
            {findings.map((f) => (
              <li key={f} className="flex gap-2">
                <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-pine/60" />
                {f}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function PrescriptionCard({ data }: { data: VoicePrescriptionData }) {
  return (
    <div className="rounded-2xl border border-line bg-card p-6 shadow-paper">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="grid size-10 place-items-center rounded-xl bg-cinnabar text-white">
            <Pill className="size-5" />
          </span>
          <div>
            <div className="text-xs text-muted-foreground">用药参考 · {data.kind || '方剂'}</div>
            <h3 className="font-serif text-2xl font-semibold text-ink">{data.formula_name || '—'}</h3>
          </div>
        </div>
        {data.principle && (
          <Badge variant="gold" className="gap-1 px-3 py-1 text-xs">
            <Flame className="size-3" /> 治法：{data.principle}
          </Badge>
        )}
      </div>

      <div className="mt-5 overflow-hidden rounded-xl border border-line">
        <table className="w-full text-sm">
          <thead className="bg-paper-3/70 text-xs text-ink-3">
            <tr>
              <th className="px-3 py-2 text-left font-medium">药味</th>
              <th className="px-3 py-2 text-left font-medium">剂量</th>
              <th className="px-3 py-2 text-left font-medium">君臣佐使</th>
              <th className="hidden px-3 py-2 text-left font-medium sm:table-cell">功效 / 备注</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((it, i) => (
              <tr key={`${it.herb}-${i}`} className="border-t border-line/70 odd:bg-paper-2/60">
                <td className="px-3 py-2 font-medium text-ink">{it.herb}</td>
                <td className="px-3 py-2 font-mono text-ink-2">{it.dose || '—'}</td>
                <td className="px-3 py-2">
                  {it.role ? (
                    <Badge variant={it.role === '君' ? 'cinnabar' : it.role === '臣' ? 'soft' : 'secondary'}>{it.role}</Badge>
                  ) : (
                    <span className="text-ink-3">—</span>
                  )}
                </td>
                <td className="hidden px-3 py-2 text-ink-2 sm:table-cell">
                  {[it.function, it.note].filter(Boolean).join(' · ') || '—'}
                </td>
              </tr>
            ))}
            {data.items.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-4 text-center text-ink-3">
                  后端未返回具体药味
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-paper-2/70 p-4 text-sm">
          <div className="mb-1 flex items-center gap-1.5 text-xs text-ink-3">
            <CheckCircle2 className="size-3.5" /> 用法
          </div>
          <div className="text-ink-2">{data.usage || '—'}</div>
        </div>
        <div className="rounded-xl border border-line bg-paper-2/70 p-4 text-sm">
          <div className="mb-1 flex items-center gap-1.5 text-xs text-ink-3">
            <Activity className="size-3.5" /> 疗程
          </div>
          <div className="text-ink-2">{data.course || '—'}</div>
        </div>
      </div>

      {data.cautions.length > 0 && (
        <div className="mt-4 rounded-xl border border-cinnabar/30 bg-cinnabar-soft/50 p-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs text-cinnabar">
            <TriangleAlert className="size-3.5" /> 注意事项
          </div>
          <ul className="space-y-1 text-sm text-ink-2">
            {data.cautions.map((c) => (
              <li key={c} className="flex gap-2">
                <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-cinnabar/70" />
                {c}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.evidence.length > 0 && (
        <div className="mt-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs text-ink-3">
            <ListChecks className="size-3.5" /> 选方依据
          </div>
          <ul className="space-y-1 text-xs text-ink-2">
            {data.evidence.map((ev) => (
              <li key={ev} className="flex gap-2">
                <span className="mt-[6px] size-1 rounded-full bg-ink-3" />
                {ev}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-4 text-[11px] leading-relaxed text-ink-3">
        以上为 AI 生成的用药参考，需由执业中医师复核后使用；孕妇、哺乳期、儿童及合并用药者请务必先咨询医师。
      </p>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * 剧本模式（降级方案，逻辑与原实现一致）
 * ------------------------------------------------------------------ */

function ScriptPanel({ patient }: { patient: PatientInfo }) {
  const speech = useSpeech()
  const engineRef = useRef<DiagnosisEngine | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [status, setStatus] = useState<ScriptStatus>('idle')
  const [phase, setPhase] = useState('')
  const [hint, setHint] = useState<string | undefined>()
  const [voiceOn, setVoiceOn] = useState(true)
  const [autoListen, setAutoListen] = useState(true)
  const [input, setInput] = useState('')
  const [typingId, setTypingId] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const active = status !== 'idle' && status !== 'ended'

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages, typingId])

  useEffect(
    () => () => {
      speech.cancelSpeak()
      speech.stopListening()
    },
    [speech],
  )

  const push = useCallback((role: ChatMessage['role'], content: string) => {
    const m: ChatMessage = { id: uid('msg'), role, content, at: new Date().toISOString() }
    setMessages((l) => [...l, m])
    return m
  }, [])

  const playReply = useCallback(
    async (reply: Awaited<ReturnType<DiagnosisEngine['respond']>>) => {
      setPhase(reply.phase)
      setHint(undefined)
      for (const text of reply.messages) {
        const m = push('ai', text)
        setTypingId(m.id)
        setStatus('speaking')
        if (voiceOn && speech.ttsSupported) await speech.speak(text)
        else await new Promise((r) => setTimeout(r, Math.min(2600, 400 + text.length * 35)))
        setTypingId(null)
      }
      if (reply.finished) {
        setStatus('ended')
        setHint(undefined)
        return
      }
      setHint(reply.hint)
      setStatus('waiting')
    },
    [push, speech, voiceOn],
  )

  const submitUser = useCallback(
    async (text: string) => {
      const t = text.trim()
      if (!t || status === 'speaking' || status === 'thinking' || !engineRef.current) return
      speech.stopListening()
      push('user', t)
      setInput('')
      setStatus('thinking')
      await new Promise((r) => setTimeout(r, 500))
      await playReply(await engineRef.current.respond(t))
    },
    [playReply, push, speech, status],
  )

  useEffect(() => {
    if (status === 'waiting' && voiceOn && autoListen && speech.sttSupported) {
      const ok = speech.listen((text) => void submitUser(text))
      if (ok) setStatus('listening')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  const start = async () => {
    if (!patient.name.trim()) {
      toast.error('请先在左侧选择或填写就诊人')
      return
    }
    engineRef.current = createEngine()
    setMessages([])
    setStatus('thinking')
    push('system', `已建立与 ${patient.name} 的问诊会话 · ${SCRIPT_ENGINE_LABEL}`)
    await playReply(await engineRef.current.start({ ...patient }))
  }

  const end = () => {
    speech.cancelSpeak()
    speech.stopListening()
    setStatus('ended')
    setHint(undefined)
    setTypingId(null)
  }

  const toggleListen = () => {
    if (speech.listening) {
      speech.stopListening()
      setStatus('waiting')
      return
    }
    const ok = speech.listen((text) => void submitUser(text))
    if (!ok) toast.error('当前浏览器不支持语音识别，请使用 Chrome 或 Edge')
    else setStatus('listening')
  }

  return (
    <div className="flex h-[640px] flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-paper">
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <div className="flex items-center gap-2 text-sm text-ink-2">
          <span className="grid size-8 place-items-center rounded-full bg-pine-soft text-pine-3">
            <Bot className="size-4" />
          </span>
          <span>
            {SCRIPT_STATUS_LABEL[status]}
            {phase && <span className="ml-2 text-xs text-ink-3">阶段：{phase}</span>}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <label className="flex items-center gap-1.5">
            {voiceOn ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
            语音
            <Switch checked={voiceOn} onCheckedChange={setVoiceOn} />
          </label>
          <label className="hidden items-center gap-1.5 sm:flex">
            自动聆听
            <Switch checked={autoListen} onCheckedChange={setAutoListen} disabled={!speech.sttSupported} />
          </label>
        </div>
      </div>

      <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto p-5">
        {messages.length === 0 && (
          <div className="grid h-full place-items-center text-center">
            <div className="max-w-sm">
              <div className="mx-auto grid size-16 place-items-center rounded-2xl bg-pine-soft text-pine-3">
                <Bot className="size-8" />
              </div>
              <h3 className="mt-4 font-serif text-xl font-semibold text-ink">剧本模式</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                适合没有麦克风的环境。点击下方按钮开始，按提示逐轮回答即可。
              </p>
            </div>
          </div>
        )}
        <AnimatePresence initial={false}>
          {messages.map((m) => (
            <ScriptMessage key={m.id} m={m} typing={typingId === m.id} />
          ))}
        </AnimatePresence>
        {status === 'thinking' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="grid size-8 place-items-center rounded-full bg-pine-soft text-pine-3">
              <Bot className="size-4" />
            </span>
            <span className="flex gap-1">
              {[0, 1, 2].map((i) => (
                <motion.span
                  key={i}
                  className="size-1.5 rounded-full bg-ink-3"
                  animate={{ opacity: [0.3, 1, 0.3] }}
                  transition={{ duration: 1, repeat: Infinity, delay: i * 0.2 }}
                />
              ))}
            </span>
          </motion.div>
        )}
      </div>

      <div className="border-t border-line bg-paper-2/60 p-4">
        <AnimatePresence>
          {hint && status !== 'ended' && (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              onClick={() => void submitUser(hint)}
              className="mb-3 flex w-full cursor-pointer items-start gap-2 rounded-xl border border-gold/40 bg-gold-soft/70 px-3 py-2 text-left text-sm text-ink-2 transition-colors hover:bg-gold-soft"
            >
              <Lightbulb className="mt-0.5 size-4 shrink-0 text-gold" />
              <span>
                <span className="text-xs text-[oklch(0.5_0.1_80)]">示例回答 · 点击直接发送</span>
                <br />
                {hint}
              </span>
            </motion.button>
          )}
        </AnimatePresence>
        <div className="mb-3 flex gap-2">
          {!active ? (
            <Button className="flex-1" onClick={() => void start()}>
              <Phone /> {status === 'ended' ? '重新开始（剧本）' : '开始（剧本）'}
            </Button>
          ) : (
            <Button className="flex-1" variant="cinnabar" onClick={end}>
              <PhoneOff /> 结束问诊
            </Button>
          )}
        </div>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void submitUser(input)
          }}
        >
          <Button type="button" variant={speech.listening ? 'cinnabar' : 'outline'} size="icon" onClick={toggleListen} disabled={!active || status === 'speaking'} aria-label="语音输入">
            {speech.listening ? <MicOff /> : <Mic />}
          </Button>
          <Input
            value={speech.listening && speech.interim ? speech.interim : input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={active ? (speech.listening ? '正在聆听，请说话…' : '输入您的回答…') : '先点击「开始（剧本）」'}
            disabled={!active || status === 'speaking' || status === 'thinking'}
            className="h-11"
          />
          <Button type="submit" size="icon" className="size-11" disabled={!active || !input.trim() || status === 'speaking'} aria-label="发送">
            <Send />
          </Button>
        </form>
        {!speech.sttSupported && <p className="mt-2 text-[11px] text-ink-3">当前浏览器不支持语音识别，可用文字输入。</p>}
      </div>
    </div>
  )
}

function ScriptMessage({ m, typing }: { m: ChatMessage; typing: boolean }) {
  if (m.role === 'system')
    return (
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center text-[11px] text-ink-3">
        {m.content}
      </motion.div>
    )
  const ai = m.role === 'ai'
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={cn('flex items-start gap-3', !ai && 'flex-row-reverse')}>
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-full', ai ? 'bg-pine-soft text-pine-3' : 'bg-paper-3 text-ink-2')}>
        {ai ? <Bot className="size-4" /> : <UserIcon className="size-4" />}
      </span>
      <div className={cn('max-w-[78%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed', ai ? 'rounded-tl-sm bg-paper-3/70 text-ink' : 'rounded-tr-sm bg-pine text-paper-2')}>
        {ai ? <Typewriter text={m.content} enabled={typing} /> : m.content}
      </div>
    </motion.div>
  )
}
