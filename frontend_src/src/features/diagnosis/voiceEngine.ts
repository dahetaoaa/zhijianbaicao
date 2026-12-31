/**
 * 语音交互式问诊引擎。
 *
 * 与后端 `/api/ai_doctor/voice_ws` 的分工：
 *  - 前端只负责「持续推流」：16kHz / 单声道 / 16bit PCM，约每 100ms 一块；
 *  - 断句（VAD）完全在后端做（连续 silence_ms 无声即判定这句话说完），前端不做 VAD；
 *  - 后端事件驱动前端状态机：ready → state(listening) → [stt → reply → diagnosis/prescription
 *    → audio(seq…) → turn_end] → 前端播完全部音频后回 `playback_done` → state(listening) …
 *
 * 因此本模块分四块职责：
 *  1) 采集：AudioContext(16kHz) + AudioWorklet（不支持时退回 ScriptProcessorNode）→ Float32 → Int16
 *  2) 通道：WebSocket 连接与自动重连、文本控制消息（start / playback_done / cancel）
 *  3) 播放：audio 事件按 seq 排序的顺序播放队列（注意 base64 → ArrayBuffer），与转写文本同步
 *  4) 事件：把后端 JSON 解析成判别联合 `VoiceEvent` 后回调给页面
 */
import { http } from '@/api/client'
import type { PatientInfo, VoicePrescription, VoicePrescriptionItem, VoiceReport } from '@/api/types'

export type { VoiceReport, VoicePrescription, VoicePrescriptionItem }

/** 采集参数：必须与后端 SilenceDetector 的 16kHz 约定一致 */
const SAMPLE_RATE = 16000
/** 约 100ms 一块，兼顾实时性与 WebSocket 消息数量 */
const CHUNK_SAMPLES = 1600
/**
 * 流式播放时等待「下一个 seq」的宽限：
 * 后端边出字边切句合成，乱序到达是常态，等一小会儿通常就补齐了；
 * 等太久会拖慢播放节奏，所以这个值刻意做得比整轮兜底小。
 */
const STREAM_GAP_GRACE_MS = 2500
/** turn_end 已到时短等补发片段，避免播报完后长时间闭麦。 */
const MISSING_SEQ_GRACE_MS = 250
/** turn_end 之后若一直没等到音频（TTS 全失败），兜底推进下一轮 */
const NO_AUDIO_GRACE_MS = 300
/** 单段 audio 播放看门狗，防止 ended 事件丢失 */
const PLAY_WATCHDOG_SLACK_MS = 4000
/** 退避重连：次数与间隔 */
const MAX_RECONNECT = 3
const RECONNECT_DELAY_MS = 1200
const MAX_PCM_BACKLOG = 200
/** 每一轮的音频字节上限（约 2MB base64），防止后端长时间不推进时内存堆积 */
const MAX_AUDIO_BYTES_PER_TURN = 4 * 1024 * 1024

/* ------------------------------------------------------------------ *
 * 公共类型
 * ------------------------------------------------------------------ */

export type VoicePhase = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'done'

export interface VoiceDiagnosisData {
  disease: string
  syndrome: string
  analysis: string
  confidence: number
}

export type CaptureTarget = 'tongue' | 'face'

export interface TongueData {
  ok: boolean
  tongue_body: string
  tongue_shape: string
  coating: string
  hint: string
  note: string
  inferred: boolean
}

export type VoicePrescriptionData = VoicePrescription

/** 后端 `reply` 事件 */
export interface VoiceReplyEvent {
  text: string
  question: string
  phase: string
  round: number
  findings: string[]
  candidates: string[]
}

/** 后端 `ready` 事件 */
export interface VoiceReadyEvent {
  session_id: string
  silence_ms: number
  rounds: number
  round: number
  finished: boolean
  patient: { name: string; gender: string; age: string; occupation: string; main_complaint: string } | null
}

/** 后端 `turn_end` 事件 */
export interface VoiceTurnEndEvent {
  round: number
  finished: boolean
  rounds: number
}

/** 后端 `notice` / `error` 事件 */
export interface VoiceMessageEvent {
  type: 'notice' | 'error'
  message: string
}

/** 前端解析后的判别联合事件，页面据此渲染 */
export type VoiceEvent =
  | { type: 'ready'; data: VoiceReadyEvent }
  | { type: 'state'; state: VoicePhase }
  | { type: 'stt'; text: string; duration?: number; cost?: number }
  /** 流式 STT 实时中间结果(说话过程中不断刷新) */
  | { type: 'stt_partial'; text: string }
  /** 大模型逐字增量：同一轮会连来多条，随后才来 reply（最终文本） */
  | { type: 'delta'; text: string }
  | { type: 'reply'; data: VoiceReplyEvent }
  /** 语音片段：与 delta 同时到达，seq 从 0 递增但到达顺序可能乱序 */
  | { type: 'audio'; seq: number; text: string; base64: string; count: number }
  | { type: 'turn_end'; data: VoiceTurnEndEvent }
  | { type: 'diagnosis'; data: VoiceDiagnosisData }
  | { type: 'prescription'; data: VoicePrescriptionData }
  | { type: 'report'; data: VoiceReport }
  | { type: 'progress'; percent: number; label: string }
  | { type: 'capture'; target: CaptureTarget; hint: string; message: string }
  | { type: 'tongue_pending'; kind: CaptureTarget }
  | { type: 'tongue'; ok: boolean; inferred: boolean; message: string; data: TongueData }
  | { type: 'greet'; text: string; base64: string; seconds: number }
  | { type: 'notice'; message: string }
  | { type: 'error'; message: string }
  | { type: 'socket_open' }
  | { type: 'socket_close'; detail: string }

/** 麦克风 / 连接错误：mic 类错误可由页面降级到剧本引擎 */
export type VoiceErrorCode = 'mic_unsupported' | 'mic_denied' | 'mic_failed' | 'socket_failed' | 'unknown'

export interface VoiceEngineError {
  code: VoiceErrorCode
  message: string
  /** 原始异常，便于日志排查 */
  cause?: unknown
}

export interface VoiceEngineCallbacks {
  /** 后端事件（含连接状态变化） */
  onEvent?: (e: VoiceEvent) => void
  /** 实时音量 0~1，用于电平条 */
  onLevel?: (level: number) => void
  /** 致命错误（麦克风 / 连接） */
  onError?: (e: VoiceEngineError) => void
}

/** 一次问诊会话（会话沿用页面维护的 conversation，引擎只负责传输与状态） */
export interface VoiceSessionHandles {
  /** 停止推流、关闭连接、清空播放队列 */
  stop: () => void
}

/* ------------------------------------------------------------------ *
 * 工具函数
 * ------------------------------------------------------------------ */

/** 浏览器/网络错误 → 友好中文提示 */
export function speechErrorText(code: VoiceErrorCode, cause?: unknown): string {
  const raw = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : ''
  switch (code) {
    case 'mic_unsupported':
      return '当前浏览器不支持麦克风采集（需要 https 或 localhost 环境）'
    case 'mic_denied':
      return '麦克风权限被拒绝，请在地址栏允许麦克风后重试'
    case 'mic_failed':
      return `无法打开麦克风${raw ? `：${raw}` : ''}`
    case 'socket_failed':
      return `语音通道连接失败${raw ? `：${raw}` : ''}`
    default:
      return raw || '语音问诊出错'
  }
}

/** 音频采集是否可用（含权限 API 与 Web Audio） */
export function micSupported(): boolean {
  if (typeof window === 'undefined') return false
  if (!window.isSecureContext) return false
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return false
  return typeof getAudioContextCtor() !== 'undefined'
}

function getAudioContextCtor(): typeof AudioContext | undefined {
  if (typeof window === 'undefined') return undefined
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }
  return w.AudioContext ?? w.webkitAudioContext
}

/** 线性插值重采样：浏览器常用 44.1k/48k，后端固定要 16k */
function resampleLinear(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to || input.length === 0) return input
  const ratio = from / to
  const outLen = Math.max(1, Math.round(input.length / ratio))
  const out = new Float32Array(outLen)
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio
    const i0 = Math.floor(pos)
    const i1 = Math.min(input.length - 1, i0 + 1)
    const frac = pos - i0
    out[i] = input[i0] * (1 - frac) + input[i1] * frac
  }
  return out
}

/** Float32 [-1,1] → Int16 PCM（WebSocket 二进制帧） */
function floatToPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length)
  for (let i = 0; i < input.length; i += 1) {
    const v = Math.max(-1, Math.min(1, input[i]))
    out[i] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff)
  }
  return out
}

/** 均方根音量，映射到 0~1 供 UI 使用 */
function rms(input: Float32Array): number {
  let sum = 0
  for (let i = 0; i < input.length; i += 1) sum += input[i] * input[i]
  return Math.sqrt(sum / (input.length || 1))
}

/** base64 → ArrayBuffer（wav 音频片段解码用） */
function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

/** ArrayBuffer → base64（备用接口上传 wav 时使用） */
function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let binary = ''
  const STEP = 0x8000
  for (let i = 0; i < bytes.length; i += STEP) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + STEP)))
  }
  return btoa(binary)
}

/** 音频片段 MIME：后端 TTS 直出 wav，兼容 mpeg 的兜底 */
function audioMimeOf(bytes: ArrayBuffer): string {
  const head = new Uint8Array(bytes.slice(0, 4))
  const tag = String.fromCharCode(...head)
  if (tag.startsWith('RIFF')) return 'audio/wav'
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) return 'audio/mpeg'
  if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return 'audio/mpeg'
  if (tag.startsWith('OggS')) return 'audio/ogg'
  return 'audio/wav'
}

/* ------------------------------------------------------------------ *
 * WebSocket 事件解析：unknown → 判别联合（不用 any）
 * ------------------------------------------------------------------ */

const asRecord = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
const asStr = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const asNum = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const asBool = (v: unknown, fallback = false): boolean => (typeof v === 'boolean' ? v : fallback)
const asStrList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

/** 后端状态值不一定落在前端联合类型内，这里只接受已知状态 */
function asPhase(v: unknown): VoicePhase | null {
  const s = asStr(v)
  if (s === 'listening' || s === 'thinking' || s === 'speaking' || s === 'done' || s === 'idle' || s === 'connecting') return s
  return null
}

function parseDiagnosis(v: unknown): VoiceDiagnosisData | null {
  const o = asRecord(v)
  if (!o) return null
  return {
    disease: asStr(o.disease),
    syndrome: asStr(o.syndrome),
    analysis: asStr(o.analysis),
    confidence: asNum(o.confidence),
  }
}

function parsePrescriptionItem(v: unknown): VoicePrescriptionItem {
  const o = asRecord(v) ?? {}
  return {
    herb: asStr(o.herb),
    dose: asStr(o.dose),
    role: asStr(o.role),
    note: asStr(o.note),
    function: asStr(o.function),
  }
}

function parsePrescription(v: unknown): VoicePrescriptionData | null {
  const o = asRecord(v)
  if (!o) return null
  const items = Array.isArray(o.items) ? o.items.map(parsePrescriptionItem).filter((it) => it.herb) : []
  return {
    formula_name: asStr(o.formula_name),
    kind: asStr(o.kind),
    principle: asStr(o.principle),
    items,
    usage: asStr(o.usage),
    course: asStr(o.course),
    cautions: asStrList(o.cautions),
    evidence: asStrList(o.evidence),
  }
}

function parseReport(v: unknown): VoiceReport | null {
  const o = asRecord(v)
  if (!o) return null
  const p = asRecord(o.patient) ?? {}
  const conversation = Array.isArray(o.conversation)
    ? o.conversation.flatMap((raw) => {
        const c = asRecord(raw)
        if (!c) return []
        const role = asStr(c.role) === 'doctor' ? 'doctor' : 'patient'
        return [{ role, content: asStr(c.content), at: asStr(c.at) } as const]
      })
    : undefined
  return {
    title: asStr(o.title, '中医健康评估报告'),
    patient: {
      name: asStr(p.name),
      gender: asStr(p.gender),
      age: asStr(p.age),
      occupation: asStr(p.occupation),
      main_complaint: asStr(p.main_complaint),
    },
    diagnosis: parseDiagnosis(o.diagnosis),
    prescription: parsePrescription(o.prescription),
    findings: asStrList(o.findings),
    conversation: conversation?.map((c) => ({ ...c })),
    doctor_advice: asStrList(o.doctor_advice),
    disclaimer: asStr(o.disclaimer),
    created_at: asStr(o.created_at),
  }
}

function parseEvent(raw: unknown): VoiceEvent | null {
  const data = typeof raw === 'string' ? safeJson(raw) : raw
  const o = asRecord(data)
  const type = asStr(o?.type)
  if (!o || !type) return null

  switch (type) {
    case 'progress':
      return { type: 'progress', percent: asNum(o.percent), label: asStr(o.label, '生成中…') }
    case 'capture':
      return {
        type: 'capture',
        target: o.target === 'face' ? 'face' : 'tongue',
        hint: asStr(o.hint, '请把舌头自然伸出，对准摄像头'),
        message: asStr(o.message, '拍一张舌象照片，帮助判断证候（可跳过）'),
      }
    case 'tongue_pending':
      return { type: 'tongue_pending', kind: o.kind === 'face' ? 'face' : 'tongue' }
    case 'tongue': {
      const data = asRecord(o.data)
      return {
        type: 'tongue', ok: asBool(o.ok),
        inferred: asBool(o.inferred) || asBool(data?.inferred),
        message: asStr(o.message),
        data: {
          ok: asBool(data?.ok),
          tongue_body: asStr(data?.舌质, '不清'),
          tongue_shape: asStr(data?.舌体, '不清'),
          coating: asStr(data?.舌苔, '不清'),
          hint: asStr(data?.提示),
          note: asStr(data?.note) || asStr(o.message),
          inferred: asBool(data?.inferred) || asBool(o.inferred),
        },
      }
    }
    case 'greet':
      return { type: 'greet', text: asStr(o.text), base64: asStr(o.audio), seconds: asNum(o.seconds) }
    case 'ready': {
      const patient = asRecord(o.patient)
      return {
        type: 'ready',
        data: {
          session_id: asStr(o.session_id),
          silence_ms: asNum(o.silence_ms, 2000),
          rounds: asNum(o.rounds, 5),
          round: asNum(o.round),
          finished: asBool(o.finished),
          patient: patient
            ? {
                name: asStr(patient.name),
                gender: asStr(patient.gender),
                age: asStr(patient.age),
                occupation: asStr(patient.occupation),
                main_complaint: asStr(patient.main_complaint),
              }
            : null,
        },
      }
    }
    case 'state': {
      const state = asPhase(o.state)
      return state ? { type: 'state', state } : null
    }
    case 'stt':
      return { type: 'stt', text: asStr(o.text), duration: asNum(o.duration), cost: asNum(o.cost) }
    case 'stt_partial':
      return { type: 'stt_partial', text: asStr(o.text) }
    case 'delta':
      return { type: 'delta', text: asStr(o.text) }
    case 'reply':
      return {
        type: 'reply',
        data: {
          text: asStr(o.text),
          question: asStr(o.question),
          phase: asStr(o.phase),
          round: asNum(o.round),
          findings: asStrList(o.findings),
          candidates: asStrList(o.candidates),
        },
      }
    case 'audio':
      return { type: 'audio', seq: asNum(o.seq), text: asStr(o.text), base64: asStr(o.audio), count: asNum(o.count) }
    case 'turn_end':
      return {
        type: 'turn_end',
        data: { round: asNum(o.round), finished: asBool(o.finished), rounds: asNum(o.rounds, 5) },
      }
    case 'diagnosis': {
      const d = parseDiagnosis(o.data)
      return d ? { type: 'diagnosis', data: d } : null
    }
    case 'prescription': {
      const p = parsePrescription(o.data)
      return p ? { type: 'prescription', data: p } : null
    }
    case 'report': {
      const r = parseReport(o.data)
      return r ? { type: 'report', data: r } : null
    }
    case 'notice':
      return { type: 'notice', message: asStr(o.message, '没有听清，请再说一次') }
    case 'error':
      return { type: 'error', message: asStr(o.message, '语音问诊出错') }
    default:
      return null
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ *
 * AudioWorklet 采集器（内联源码，避免额外静态资源）
 * ------------------------------------------------------------------ */

const WORKLET_SOURCE = `
class PcmTapProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0]
    if (input && input[0]) this.port.postMessage(input[0].slice(0))
    return true
  }
}
registerProcessor('pcm-tap', PcmTapProcessor)
`

interface AudioWorkletLikeNode extends AudioNode {
  port: { onmessage: ((e: MessageEvent<Float32Array>) => void) | null }
}

/** 把音频推流到后端的最小集合，便于 stop() 时统一释放 */
interface PushChain {
  stream: MediaStream
  source: MediaStreamAudioSourceNode
  mute: GainNode
  processor: AudioNode
  kind: 'worklet' | 'script'
  workletUrl: string
}

/* ------------------------------------------------------------------ *
 * VoiceEngine
 * ------------------------------------------------------------------ */

interface AudioPart {
  seq: number
  text: string
  base64: string
}

export class VoiceEngine {
  readonly label = '语音问诊（后端 VAD）'

  private phase_: VoicePhase = 'idle'
  private round_ = 0
  private rounds_ = 5

  private sessionId = ''
  private ws: WebSocket | null = null
  private wsOpen = false
  private reconnectCount = 0
  private stopped = false

  private audioContext: AudioContext | null = null
  private chain: PushChain | null = null
  private floatBuf: Float32Array = new Float32Array(0)
  private pushOn = false
  private micPaused = false
  private pcmBacklog: ArrayBuffer[] = []
  private preRoll: ArrayBuffer[] = []
  private preRollBytes = 0
  private noPreRoll = false

  private level = 0
  private lastEmittedLevel = -1
  private audioUnlocked = false

  /* 流式播放队列：seq 从 0 递增，到达顺序可能乱序，按 seq 严格排序播出 */
  private parts = new Map<number, AudioPart>()
  private nextSeq = 0
  private playing = false
  private turnEnded = false
  private expectedCount = 0
  private turnBytes = 0
  private playbackDoneSent = false
  private playedAny = false
  private gapTimer: number | null = null
  private noAudioTimer: number | null = null
  private reconnectTimer: number | null = null
  /** 本轮 finished 标记：入队/定时器回调不在事件栈上，用 ref 传递 */
  private finishedRef = { current: false }
  private currentAudio: HTMLAudioElement | null = null
  private urls: string[] = []
  private cb: VoiceEngineCallbacks

  constructor(cb: VoiceEngineCallbacks = {}) {
    this.cb = cb
  }

  get phase(): VoicePhase {
    return this.phase_
  }

  get active(): boolean {
    return !this.stopped && this.sessionId !== ''
  }

  get connected(): boolean {
    return this.wsOpen
  }

  get round(): number {
    return this.round_
  }

  get rounds(): number {
    return this.rounds_
  }

  get currentLevel(): number {
    return this.level
  }

  /* ---------------- 开诊 ---------------- */

  /**
   * 开诊：先调用 /api/ai_doctor/start 拿到 session_id 与开场白，
   * 再打开麦克风与 WebSocket。任何一个环节失败都会释放已占用的资源。
   */
  async start(patient: PatientInfo): Promise<{ sessionId: string; reply: string; question: string; phase: string; round: number }> {
    this.stop()
    this.stopped = false
    this.parts.clear()
    this.nextSeq = 0
    this.turnBytes = 0
    this.turnEnded = false
    this.playbackDoneSent = false
    this.playedAny = false
    this.finishedRef.current = false
    this.expectedCount = 0
    this.pcmBacklog = []
    this.reconnectCount = 0
    this.emitLevel(0)
    this.setPhase('connecting')

    let res: { session_id?: string; reply?: string; question?: string; phase?: string; question_count?: number }
    try {
      res = await http.post('/api/ai_doctor/start', {
        patient: {
          name: patient.name ?? '',
          gender: patient.gender ?? '',
          age: patient.age ?? '',
          occupation: patient.occupation ?? '',
          main_complaint: patient.mainComplaint ?? '',
        },
      })
    } catch (e) {
      this.stopped = true
      this.setPhase('idle')
      throw e
    }
    const sessionId = res.session_id ?? ''
    if (!sessionId) {
      this.stopped = true
      this.setPhase('idle')
      throw new Error('开诊失败：后端未返回 session_id')
    }
    this.sessionId = sessionId
    this.round_ = res.question_count ?? 0

    try {
      this.unlockAudio()
      await this.beginCapture()
      this.connect()
    } catch (e) {
      const code: VoiceErrorCode = (e as { name?: string })?.name === 'NotAllowedError'
        ? 'mic_denied'
        : (e as { name?: string })?.name === 'NotFoundError'
          ? 'mic_failed'
          : 'mic_failed'
      const err: VoiceEngineError = { code, message: speechErrorText(code, e), cause: e }
      this.stop()
      this.cb.onError?.(err)
      throw err
    }

    // 不必等 WS 建连完成：麦克风已就绪，音频会先进入 backlog，连上后补发
    this.setPhase('listening')
    this.pushOn = true
    return {
      sessionId,
      reply: res.reply ?? '',
      question: res.question ?? '',
      phase: res.phase ?? '',
      round: this.round_,
    }
  }

  /** 拍摄舌象/面部照片，发送失败时保留弹窗供用户重试。 */
  sendImage(image: string, kind: CaptureTarget = 'tongue'): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !image) return false
    try {
      this.ws.send(JSON.stringify({ type: 'image', kind, image }))
      return true
    } catch {
      return false
    }
  }

  pauseMic(): void {
    this.micPaused = true
    this.pushOn = false
    this.preRoll = []
    this.preRollBytes = 0
    this.pcmBacklog = []
    this.floatBuf = new Float32Array(0)
  }

  resumeMic(): void {
    this.micPaused = false
    this.pushOn = this.phase === 'listening' || this.phase === 'connecting'
  }

  /**
   * 手动「说完了」：不等后端那 2 秒静音判定，立刻让后端按"这句话说完了"处理。
   * 后端会检查是否真的采集到人声，没有则回一条 notice 提示。
   */
  finishSpeaking(): void {
    if (this.phase !== 'listening') return
    this.sendJson({ type: 'finish' })
  }

  /** 中途取消本轮（后端会 reset 检测器并回到 listening） */
  cancelTurn(): void {
    this.parts.clear()
    this.nextSeq = 0
    this.expectedCount = 0
    this.turnBytes = 0
    this.turnEnded = true
    this.finishedRef.current = false
    this.clearTurnTimers()
    this.sendJson({ type: 'cancel' })
    this.setPhase('listening')
  }

  /** 释放麦克风 / WebSocket / 播放队列，可重复调用 */
  stop(): void {
    this.stopped = true
    this.pushOn = false
    this.micPaused = false
    this.preRoll = []
    this.preRollBytes = 0
    this.noPreRoll = false
    this.teardownCapture()
    this.clearTimers()
    if (this.ws) {
      this.ws.onopen = null
      this.ws.onmessage = null
      this.ws.onerror = null
      this.ws.onclose = null
      try {
        this.ws.close()
      } catch {
        /* 已关闭 */
      }
      this.ws = null
    }
    this.wsOpen = false
    this.stopPlayback()
    this.parts.clear()
    this.nextSeq = 0
    this.expectedCount = 0
    this.turnBytes = 0
    this.turnEnded = false
    this.playbackDoneSent = false
    this.playedAny = false
    this.finishedRef.current = false
    this.pcmBacklog = []
    this.sessionId = ''
    this.emitLevel(0)
    this.setPhase('idle')
  }

  /* ---------------- 音量 / 权限 ---------------- */

  /**
   * 提前申请麦克风权限并解锁音频播放。
   * 浏览器要求播放音频前必须有一次用户手势，点击「开始问诊」正好是这个手势。
   */
  async primeMicrophone(): Promise<boolean> {
    this.unlockAudio()
    if (!micSupported()) return false
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach((t) => t.stop())
      return true
    } catch (e) {
      const code: VoiceErrorCode = (e as { name?: string })?.name === 'NotAllowedError' ? 'mic_denied' : 'mic_failed'
      this.cb.onError?.({ code, message: speechErrorText(code, e), cause: e })
      return false
    }
  }

  private unlockAudio(): void {
    if (this.audioUnlocked) return
    const Ctor = getAudioContextCtor()
    if (!Ctor) return
    try {
      // 直接用 16kHz 上下文解锁：这个上下文随后就用于采集，不必重复创建
      const ctx = (this.audioContext ??= new Ctor({ sampleRate: SAMPLE_RATE }))
      const buf = ctx.createBuffer(1, 1, ctx.sampleRate)
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(ctx.destination)
      src.start(0)
      this.audioUnlocked = true
    } catch {
      /* 解锁失败不阻塞主流程，真正播放时再尝试 */
    }
  }

  /* ---------------- 采集与推流 ---------------- */

  private async beginCapture(): Promise<void> {
    const Ctor = getAudioContextCtor()
    if (!Ctor || !navigator.mediaDevices?.getUserMedia) {
      const err: VoiceEngineError = { code: 'mic_unsupported', message: speechErrorText('mic_unsupported') }
      this.cb.onError?.(err)
      throw err
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    // 优先使用 16kHz 上下文，失败时退回设备默认采样率 + 线性重采样
    const ctx = (this.audioContext = new Ctor({ sampleRate: SAMPLE_RATE }))
    await ctx.resume().catch(() => undefined)
    const source = ctx.createMediaStreamSource(stream)
    const mute = ctx.createGain()
    mute.gain.value = 0
    // 静音支路接 destination：既让部分浏览器稳定驱动音频线程，又不会外放造成啸叫
    mute.connect(ctx.destination)

    try {
      const workletUrl = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }))
      await ctx.audioWorklet.addModule(workletUrl)
      const node = new AudioWorkletNode(ctx, 'pcm-tap') as unknown as AudioWorkletLikeNode
      node.port.onmessage = (e: MessageEvent<Float32Array>) => this.onAudioFrame(e.data, ctx.sampleRate)
      source.connect(node)
      node.connect(mute)
      this.chain = { stream, source, mute, processor: node, kind: 'worklet', workletUrl }
    } catch {
      // 退回 ScriptProcessorNode（已被标准废弃，但兼容性最好）
      const node = ctx.createScriptProcessor(2048, 1, 1)
      node.onaudioprocess = (ev: AudioProcessingEvent) => {
        const input = ev.inputBuffer.getChannelData(0)
        this.onAudioFrame(new Float32Array(input), ctx.sampleRate)
      }
      source.connect(node)
      node.connect(mute)
      this.chain = { stream, source, mute, processor: node, kind: 'script', workletUrl: '' }
    }
  }

  private teardownCapture(): void {
    const chain = this.chain
    this.chain = null
    if (chain) {
      if (chain.kind === 'script') (chain.processor as ScriptProcessorNode).onaudioprocess = null
      else (chain.processor as AudioWorkletLikeNode).port.onmessage = null
      try {
        chain.source.disconnect()
        chain.processor.disconnect()
        chain.mute.disconnect()
      } catch {
        /* 已断开 */
      }
      chain.stream.getTracks().forEach((t) => t.stop())
      if (chain.workletUrl) URL.revokeObjectURL(chain.workletUrl)
    }
    const ctx = this.audioContext
    this.audioContext = null
    if (ctx) void ctx.close().catch(() => undefined)
    this.floatBuf = new Float32Array(0)
  }

  /** 采集回调：任意采样率 → 16kHz Float32 → 攒够 100ms → Int16 二进制帧 */
  private onAudioFrame(frame: Float32Array, frameRate: number): void {
    if (this.stopped) return
    const samples = resampleLinear(frame, frameRate, SAMPLE_RATE)
    this.emitLevel(Math.min(1, rms(samples) * 6))

    const merged = new Float32Array(this.floatBuf.length + samples.length)
    merged.set(this.floatBuf, 0)
    merged.set(samples, this.floatBuf.length)
    this.floatBuf = merged
    if (this.floatBuf.length < CHUNK_SAMPLES) return
    const chunk = this.floatBuf.subarray(0, CHUNK_SAMPLES)
    this.floatBuf = this.floatBuf.subarray(CHUNK_SAMPLES).slice()
    const pcm = floatToPcm16(chunk)
    this.sendPcm(pcm.buffer as ArrayBuffer)
  }

  private emitLevel(value: number): void {
    // 变化不明显时不触发 React 重渲染
    if (Math.abs(value - this.lastEmittedLevel) < 0.02 && value > 0.01) return
    this.lastEmittedLevel = value
    this.level = value
    this.cb.onLevel?.(value)
  }

  /** 当前音量 0~1（供外部按需轮询，例如弹窗里的电平条） */
  get levelNow(): number {
    return this.level
  }

  private sendPcm(buf: ArrayBuffer): void {
    if (this.micPaused) return
    if (!this.pushOn) {
      // 收音提前量上限 250ms；播报/拍照时不缓存，避免回声和旧语音回灌。
      if (!this.noPreRoll && !this.playing) {
        this.preRoll.push(buf)
        this.preRollBytes += buf.byteLength
        while (this.preRollBytes > 8000 && this.preRoll.length > 0) {
          const first = this.preRoll.shift()
          if (first) this.preRollBytes -= first.byteLength
        }
      }
      return
    }
    if (!this.wsOpen || !this.ws) {
      if (this.pcmBacklog.length < MAX_PCM_BACKLOG) this.pcmBacklog.push(buf)
      return
    }
    this.flushBacklog()
    this.ws.send(buf)
  }

  private flushPreRoll(): void {
    if (this.preRoll.length === 0) return
    const buffers = this.preRoll
    this.preRoll = []
    this.preRollBytes = 0
    for (const buf of buffers) this.sendPcm(buf)
  }

  private flushBacklog(): void {
    if (!this.ws || !this.wsOpen || this.pcmBacklog.length === 0) return
    for (const buf of this.pcmBacklog) this.ws.send(buf)
    this.pcmBacklog = []
  }

  /* ---------------- WebSocket ---------------- */

  private wsUrl(): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${proto}//${window.location.host}/api/ai_doctor/voice_ws?session_id=${encodeURIComponent(this.sessionId)}`
  }

  private connect(): void {
    if (this.stopped) return
    this.clearReconnectTimer()
    const ws = new WebSocket(this.wsUrl())
    ws.binaryType = 'arraybuffer'
    this.ws = ws

    ws.onopen = () => {
      this.wsOpen = true
      this.reconnectCount = 0
      // 重连后上一轮的音频队列可能不完整，直接丢弃：后端会重发 ready/listening
      this.resetTurn()
      this.cb.onEvent?.({ type: 'socket_open' })
      // 告知后端进入聆听；音频在 listening 状态持续推流
      this.sendJson({ type: 'start' })
      this.flushBacklog()
    }
    ws.onmessage = (ev: MessageEvent<unknown>) => {
      const event = parseEvent(ev.data)
      if (event) this.settle(event)
    }
    ws.onerror = () => {
      /* 具体原因在 onclose 里统一处理 */
    }
    ws.onclose = () => {
      this.wsOpen = false
      this.ws = null
      if (this.stopped) return
      this.cb.onEvent?.({ type: 'socket_close', detail: '连接断开' })
      if (this.reconnectCount < MAX_RECONNECT) {
        this.reconnectCount += 1
        this.clearReconnectTimer()
        this.reconnectTimer = window.setTimeout(() => this.connect(), RECONNECT_DELAY_MS * this.reconnectCount)
        return
      }
      const err: VoiceEngineError = { code: 'socket_failed', message: speechErrorText('socket_failed', '连接已断开') }
      this.cb.onError?.(err)
      this.setPhase('idle')
    }
  }

  sendJson(payload: Record<string, string>): void {
    if (!this.ws || !this.wsOpen) return
    try {
      this.ws.send(JSON.stringify(payload))
    } catch {
      /* 正在关闭：忽略 */
    }
  }

  /* ---------------- 事件状态机 ---------------- */

  private setPhase(p: VoicePhase): void {
    if (this.phase_ === p) return
    this.phase_ = p
    this.pushOn = (p === 'listening' || p === 'connecting') && !this.micPaused
    if (this.pushOn) {
      this.noPreRoll = false
      this.flushPreRoll()
    }
    this.cb.onEvent?.({ type: 'state', state: p })
  }

  private settle(e: VoiceEvent): void {
    // 保留线上事件出口；页面本身通过类型化回调订阅。
    try { window.dispatchEvent(new CustomEvent('aidoc-ev', { detail: e })) } catch { /* 非浏览器环境不影响协议处理 */ }
    switch (e.type) {
      case 'greet':
        this.noPreRoll = true
        break
      case 'ready':
        this.round_ = e.data.round
        this.rounds_ = e.data.rounds
        this.setPhase('listening')
        break
      case 'state':
        if (e.state === 'listening') this.resetTurn()
        this.setPhase(e.state)
        break
      case 'audio':
        // 流式播放：到达即尝试起播（队首正好是下一个 seq 就马上播），乱序的先入队
        this.enqueueAudio(e.seq, e.text, e.base64, e.count)
        break
      case 'turn_end':
        this.round_ = e.data.round
        this.rounds_ = e.data.rounds
        this.handleTurnEnd(e.data.finished)
        break
      default:
        break
    }
    // 始终把原始事件透传，页面自行决定渲染
    this.cb.onEvent?.(e)
  }

  private resetTurn(): void {
    this.parts.clear()
    this.nextSeq = 0
    this.expectedCount = 0
    this.turnBytes = 0
    this.turnEnded = false
    this.playbackDoneSent = false
    this.playedAny = false
    this.finishedRef.current = false
    this.clearTurnTimers()
  }

  private clearTurnTimers(): void {
    if (this.gapTimer !== null) {
      window.clearTimeout(this.gapTimer)
      this.gapTimer = null
    }
    if (this.noAudioTimer !== null) {
      window.clearTimeout(this.noAudioTimer)
      this.noAudioTimer = null
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private clearTimers(): void {
    this.clearTurnTimers()
    this.clearReconnectTimer()
  }

  /**
   * 收到一段语音就立刻尝试起播：只要队首正好是「下一个该播的 seq」就直接播，
   * 不等待 turn_end（这是首句延迟的关键）。乱序到达的片段先存起来。
   */
  private enqueueAudio(seq: number, text: string, base64: string, count: number): void {
    if (this.playbackDoneSent && seq === 0) this.resetTurn()
    if (count > 0) this.expectedCount = Math.max(this.expectedCount, count)
    if (!base64) return
    if (this.turnBytes + base64.length > MAX_AUDIO_BYTES_PER_TURN) return
    this.turnBytes += base64.length
    if (seq < this.nextSeq) return
    if (this.parts.has(seq)) return
    this.parts.set(seq, { seq, text, base64 })
    void this.pump(this.finishedRef.current)
  }

  /**
   * 播放泵：只要当前没在播、且下一个该播的 seq 已到达，就播它；
   * 若缺失，则按「流式宽限 / turn_end 后宽限」等待，超时跳过该 seq 播下一个可用段。
   */
  private async pump(finished: boolean): Promise<void> {
    if (this.playing || this.stopped || this.playbackDoneSent) return

    while (!this.stopped && !this.playing) {
      const part = this.parts.get(this.nextSeq)
      if (!part) {
        const hasLater = [...this.parts.keys()].some((k) => k > this.nextSeq)
        if (hasLater) {
          // 乱序：后面的片段先到了，等一小会儿把前面补齐
          this.scheduleGap(finished)
          return
        }
        if (!this.turnEnded) {
          // 流式阶段：后面还会来音频，先什么都不做（新片段到达会再次触发 pump）
          this.clearGapTimer()
          return
        }
        if (this.expectedCount > 0 && this.nextSeq < this.expectedCount) {
          // turn_end 已到但仍有片段缺失：等宽限，超时后跳过
          this.scheduleGap(finished)
          return
        }
        // 队列清空且无缺失：本轮结算
        this.finishTurn(finished)
        return
      }

      this.clearGapTimer()
      this.parts.delete(this.nextSeq)
      this.nextSeq += 1
      this.playedAny = true
      this.playing = true
      this.setPhase('speaking')
      try {
        await this.playPart(part.base64)
      } finally {
        this.playing = false
      }
    }
  }

  /** 缺失 seq 时的宽限定时器：turn_end 之前只等一小会儿（保延迟），之后可多等一会儿 */
  private scheduleGap(finished: boolean): void {
    if (this.gapTimer !== null) return
    const wait = this.turnEnded ? MISSING_SEQ_GRACE_MS : STREAM_GAP_GRACE_MS
    this.gapTimer = window.setTimeout(() => {
      this.gapTimer = null
      if (this.stopped || this.playbackDoneSent) return
      // 只有本轮文字/语音都发完了(turn_end)才允许跳过错过的片段；
      // 流式阶段超时说明后端还在合成，继续等——跳到下一个会打乱播放顺序。
      if (!this.turnEnded) {
        void this.pump(finished)
        return
      }
      if (!this.parts.has(this.nextSeq)) this.nextSeq += 1 // 跳过迟迟未到的 seq，避免卡死
      void this.pump(finished)
    }, wait)
  }

  private clearGapTimer(): void {
    if (this.gapTimer !== null) {
      window.clearTimeout(this.gapTimer)
      this.gapTimer = null
    }
  }

  private handleTurnEnd(finished: boolean): void {
    this.turnEnded = true
    this.finishedRef.current = finished
    if (this.parts.size === 0) {
      // 本轮没有任何音频（TTS 全部失败 / 全部为空）：短等一小会儿确认没有补发，随后推进
      this.noAudioTimer = window.setTimeout(() => this.finishTurn(finished), NO_AUDIO_GRACE_MS)
      return
    }
    // 队列里还有片段（含乱序残留）：继续由播放泵消化，缺失片段按 turn_end 宽限处理
    void this.pump(finished)
  }

  /** 播放单个片段；readyState 变化会先于 ended 触发（部分浏览器 ended 偶发丢失），两者取先到者 */
  private playPart(base64: string): Promise<void> {
    return new Promise<void>((resolve) => {
      let done = false
      let watchdog = 0
      const finish = () => {
        if (done) return
        done = true
        window.clearTimeout(watchdog)
        const el = this.currentAudio
        if (el) {
          el.onended = null
          el.onerror = null
          if (this.currentAudio === el) this.currentAudio = null
          if (el.src.startsWith('blob:')) this.urls.push(el.src)
        }
        resolve()
      }
      try {
        const bytes = base64ToArrayBuffer(base64)
        const url = URL.createObjectURL(new Blob([bytes], { type: audioMimeOf(bytes) }))
        const el = new Audio(url)
        el.preload = 'auto'
        this.currentAudio = el
        el.onended = finish
        el.onerror = finish
        // 兜底：部分环境 ended/error 都不触发，按 30s 上限强制结束
        watchdog = window.setTimeout(finish, 30_000 + PLAY_WATCHDOG_SLACK_MS)
        const play = el.play()
        if (play && typeof play.catch === 'function') {
          play.catch(() => {
            // 自动播放被拦截：不阻塞流程，交给看门狗兜底
          })
        }
      } catch {
        finish()
      }
    })
  }

  private stopPlayback(): void {
    const el = this.currentAudio
    this.currentAudio = null
    if (el) {
      try {
        el.pause()
      } catch {
        /* 忽略 */
      }
      el.onended = null
      el.onerror = null
      if (el.src.startsWith('blob:')) this.urls.push(el.src)
    }
    this.playing = false
    this.releaseUrls()
  }

  private releaseUrls(): void {
    for (const u of this.urls) URL.revokeObjectURL(u)
    this.urls = []
  }

  /**
   * 本轮音频全部播完 → 通知后端推进下一轮（后端随后回 state=listening，前端继续推流）。
   * 注意：流式阶段音频边到边播，不在这里排队；本方法只在泵发现队列已空时被调用。
   */
  private finishTurn(finished: boolean): void {
    // 兜底:本轮还可能继续来音频(turn_end 未到)时绝不上报"播完了",
    // 否则后端会提前开麦,把 AI 的尾音录进用户的话里。
    if (!this.turnEnded) return

    if (this.stopped || this.playbackDoneSent || this.playing) return
    // 队列里还有没播的片段（例如 turn_end 后音频才姗姗来迟）：交给播放泵继续消化
    if (this.parts.size > 0) {
      void this.pump(finished)
      return
    }
    if (!this.playedAny && this.noAudioTimer === null) {
      this.noAudioTimer = window.setTimeout(() => {
        this.noAudioTimer = null
        if (!this.stopped && !this.playbackDoneSent && !this.playing && this.parts.size === 0) this.finishPlayback(finished)
      }, 150)
      return
    }
    this.clearTurnTimers()
    this.finishPlayback(finished)
  }

  private finishPlayback(finished: boolean): void {
    if (this.stopped || this.playbackDoneSent) return
    this.playbackDoneSent = true
    this.releaseUrls()
    this.sendJson({ type: 'playback_done' })
    if (!this.micPaused && !finished) {
      this.pushOn = true
      this.noPreRoll = false
      this.flushPreRoll()
    }
    if (finished) this.setPhase('done')
  }

  /** 备用路径：把整段 wav 通过 REST 提交（后端自己做 STT），返回本轮结果 */
  static async voiceTurn(sessionId: string, wav: ArrayBuffer): Promise<unknown | null> {
    const res = await fetch(`/api/ai_doctor/voice_turn?session_id=${encodeURIComponent(sessionId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wav,
    })
    return res.ok ? ((await res.json()) as unknown) : null
  }

  /** 备用路径：16k 单声道 Float32 → PCM16 wav 字节（供 voiceTurn 使用） */
  static toWav(samples: Float32Array, sampleRate = SAMPLE_RATE): ArrayBuffer {
    const pcm = floatToPcm16(samples)
    const buf = new ArrayBuffer(44 + pcm.byteLength)
    const view = new DataView(buf)
    const writeStr = (offset: number, s: string) => {
      for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i))
    }
    writeStr(0, 'RIFF')
    view.setUint32(4, 36 + pcm.byteLength, true)
    writeStr(8, 'WAVE')
    writeStr(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, sampleRate, true)
    view.setUint32(28, sampleRate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    writeStr(36, 'data')
    view.setUint32(40, pcm.byteLength, true)
    new Int16Array(buf, 44).set(pcm)
    return buf
  }

  /** 备用路径：wav ArrayBuffer → base64（需要以 JSON 传输时使用） */
  static toBase64(wav: ArrayBuffer): string {
    return arrayBufferToBase64(wav)
  }
}
