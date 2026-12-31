import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Activity, AlertTriangle, ArrowRight, Check, FileText, RefreshCw, RotateCcw, ScanFace, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/common/page-header'
import { PageTransition } from '@/components/common/motion'
import { useCamera } from '@/hooks/useCamera'
import { CameraStage } from '@/features/face-diagnosis/CameraStage'
import { PulseWaveCanvas } from '@/features/face-diagnosis/PulseWaveCanvas'
import { ClassicPulseWaveforms } from '@/features/face-diagnosis/ClassicPulseWaveforms'
import { VoiceConsultPanel } from '@/features/face-diagnosis/VoiceConsultPanel'
import { DiagnosisReport } from '@/features/face-diagnosis/DiagnosisReport'
import { createSimulatedVoiceResult } from '@/features/face-diagnosis/voiceAcousticAnalyzer'
import {
  buildSimulatedTelemetry,
  FSR_SPEC,
  type FsrSensorPhase,
} from '@/features/face-diagnosis/fsrSensor'
import {
  detectFaceFromVideo,
  ensureYoloFaceModel,
  type FaceTrackingResult,
  type NormalizedBox,
} from '@/features/face-diagnosis/yoloFaceTracker'
import {
  buildIntegratedReport,
  generateFaceResult,
  generatePulseResult,
  generateTongueResult,
  getPreviewBpm,
  getPreviewChannels,
  PROFILE_COUNT,
  PROFILES,
  type DiagnosisStep,
  type FaceAnalysisResult,
  type FaceZoneKey,
  type PalpationDepth,
  type PulseAnalysisResult,
  type TongueAnalysisResult,
  type VoiceAcousticResult,
} from '@/features/face-diagnosis/mock-data'
import './face-diagnosis.css'

const STEPS: Array<{ key: DiagnosisStep; index: string; label: string }> = [
  { key: 'face', index: '01', label: '面部望诊' },
  { key: 'tongue', index: '02', label: '舌苔望诊' },
  { key: 'pulse', index: '03', label: '模拟把脉' },
  { key: 'voice', index: '04', label: '闻声对话' },
  { key: 'report', index: '05', label: '综合报告' },
]

function smoothBox(prev: NormalizedBox | null, next: NormalizedBox | null): NormalizedBox | null {
  if (!next) return null
  if (!prev) return next
  const a = 0.55
  return {
    x1: prev.x1 + (next.x1 - prev.x1) * a,
    y1: prev.y1 + (next.y1 - prev.y1) * a,
    x2: prev.x2 + (next.x2 - prev.x2) * a,
    y2: prev.y2 + (next.y2 - prev.y2) * a,
    confidence: next.confidence,
  }
}

export default function FaceDiagnosisPage() {
  const camera = useCamera()
  const [step, setStep] = useState<DiagnosisStep>('face')
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user')
  const [demoMode, setDemoMode] = useState(false)
  const [profileIdx, setProfileIdx] = useState(() => Math.floor(Math.random() * PROFILE_COUNT))

  const [faceResult, setFaceResult] = useState<FaceAnalysisResult | null>(null)
  const [tongueResult, setTongueResult] = useState<TongueAnalysisResult | null>(null)
  const [pulseResult, setPulseResult] = useState<PulseAnalysisResult | null>(null)
  const [voiceResult, setVoiceResult] = useState<VoiceAcousticResult | null>(null)

  const [activeZone, setActiveZone] = useState<FaceZoneKey | null>(null)
  const [palpationDepth, setPalpationDepth] = useState<PalpationDepth>('zhong')

  const [scanning, setScanning] = useState(false)
  const [scanProgress, setScanProgress] = useState(0)
  const [sensorPhase, setSensorPhase] = useState<FsrSensorPhase>('idle')
  const [pulseAttemptCount, setPulseAttemptCount] = useState(0)
  const [measureProgress, setMeasureProgress] = useState(0)
  const [reportForcedDemo, setReportForcedDemo] = useState(false)

  // YOLO11n-face 追踪与自动拍照状态
  const [yoloState, setYoloState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [tracking, setTracking] = useState<FaceTrackingResult | null>(null)
  const [autoCapturePct, setAutoCapturePct] = useState(0)

  const timerRef = useRef<number | null>(null)
  const delayTimerRef = useRef<number | null>(null)
  const autoStartAttemptedRef = useRef<Record<'face' | 'tongue', boolean>>({ face: false, tongue: false })
  const userClosedCameraRef = useRef(false)
  const alignedSinceRef = useRef<number | null>(null)
  const smoothBoxRef = useRef<NormalizedBox | null>(null)
  const captureTriggeredRef = useRef(false)

  const clearTimers = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current)
      delayTimerRef.current = null
    }
    setScanning(false)
    setScanProgress(0)
    setMeasureProgress(0)
    setSensorPhase((prev) => (prev === 'checking' || prev === 'aligned' || prev === 'measuring' ? 'idle' : prev))
  }, [])

  useEffect(() => () => clearTimers(), [clearTimers])

  // 预热 YOLO11n-face ONNX 模型
  useEffect(() => {
    let cancelled = false
    setYoloState('loading')
    ensureYoloFaceModel()
      .then(() => {
        if (!cancelled) setYoloState('ready')
      })
      .catch(() => {
        if (!cancelled) setYoloState('error')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const completedCount =
    Number(Boolean(faceResult)) +
    Number(Boolean(tongueResult)) +
    Number(Boolean(pulseResult)) +
    Number(Boolean(voiceResult))

  const handleCaptureVisual = useCallback(
    (mode: 'face' | 'tongue') => {
      if (scanning) return
      clearTimers()
      alignedSinceRef.current = null
      setAutoCapturePct(0)
      setScanning(true)
      setScanProgress(6)

      const startedAt = performance.now()
      const durationMs = 1550

      timerRef.current = window.setInterval(() => {
        const pct = Math.min(100, ((performance.now() - startedAt) / durationMs) * 100)
        setScanProgress(pct)
        if (pct >= 100) {
          if (timerRef.current !== null) {
            window.clearInterval(timerRef.current)
            timerRef.current = null
          }
          const snapshot = camera.active ? camera.capture(0.84, 800) : null
          const isDemoCapture = !camera.active
          if (mode === 'face') {
            setFaceResult(generateFaceResult(profileIdx, snapshot, isDemoCapture))
          } else {
            setTongueResult(generateTongueResult(profileIdx, snapshot, isDemoCapture))
          }
          setScanning(false)
          setScanProgress(0)
        }
      }, 40)
    },
    [camera, clearTimers, profileIdx, scanning],
  )

  const handleCaptureRef = useRef(handleCaptureVisual)
  handleCaptureRef.current = handleCaptureVisual

  // 进入面诊或舌诊且未采集时自动启动摄像头
  useEffect(() => {
    if (step !== 'face' && step !== 'tongue') return
    const hasCurrentResult = step === 'face' ? Boolean(faceResult) : Boolean(tongueResult)
    if (hasCurrentResult || camera.active || camera.starting || demoMode || userClosedCameraRef.current) return
    if (autoStartAttemptedRef.current[step]) return
    autoStartAttemptedRef.current[step] = true
    void camera.start(facingMode)
  }, [camera, demoMode, faceResult, facingMode, step, tongueResult])

  // YOLO11n-face 实时追踪循环：检测人脸越界提示 + 居中稳定自动拍照
  useEffect(() => {
    const isVisualStep = step === 'face' || step === 'tongue'
    const hasCurrentResult = step === 'face' ? Boolean(faceResult) : Boolean(tongueResult)
    if (!isVisualStep || !camera.active || scanning || hasCurrentResult || yoloState !== 'ready') {
      alignedSinceRef.current = null
      smoothBoxRef.current = null
      captureTriggeredRef.current = false
      setAutoCapturePct(0)
      if (!isVisualStep || hasCurrentResult || !camera.active) {
        setTracking(null)
      }
      return
    }

    let stopped = false
    let loopTimer: number | null = null
    const holdMs = step === 'face' ? 1250 : 1900

    const runLoop = async () => {
      if (stopped) return
      const video = camera.videoRef.current
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        try {
          const res = await detectFaceFromVideo(video, facingMode === 'user', step)
          if (stopped) return
          const smoothed = smoothBox(smoothBoxRef.current, res.box)
          smoothBoxRef.current = smoothed
          setTracking({ ...res, box: smoothed })

          if (res.status === 'aligned') {
            const now = performance.now()
            if (alignedSinceRef.current === null) {
              alignedSinceRef.current = now
            }
            const pct = Math.min(100, ((now - alignedSinceRef.current) / holdMs) * 100)
            setAutoCapturePct(pct)
            if (pct >= 100 && !captureTriggeredRef.current) {
              captureTriggeredRef.current = true
              handleCaptureRef.current(step)
              return
            }
          } else {
            alignedSinceRef.current = null
            setAutoCapturePct(0)
          }
        } catch {
          if (!stopped) setYoloState('error')
          return
        }
      }
      if (!stopped) {
        loopTimer = window.setTimeout(() => void runLoop(), 90)
      }
    }

    loopTimer = window.setTimeout(() => void runLoop(), 180)
    return () => {
      stopped = true
      if (loopTimer !== null) window.clearTimeout(loopTimer)
    }
  }, [camera.active, camera.videoRef, faceResult, facingMode, scanning, step, tongueResult, yoloState])

  // YOLO 降级兜底：若浏览器不支持 WASM，摄像头就绪后仍自动延迟拍照
  useEffect(() => {
    if ((step !== 'face' && step !== 'tongue') || !camera.active || scanning || yoloState !== 'error') return
    const hasCurrentResult = step === 'face' ? Boolean(faceResult) : Boolean(tongueResult)
    if (hasCurrentResult) return
    const t = window.setTimeout(() => {
      handleCaptureRef.current(step)
    }, 2000)
    return () => window.clearTimeout(t)
  }, [camera.active, faceResult, scanning, step, tongueResult, yoloState])

  // 无摄像头进入演示模式时，自动延迟触发一次演示拍照
  useEffect(() => {
    if (!demoMode || (step !== 'face' && step !== 'tongue') || scanning) return
    const hasCurrentResult = step === 'face' ? Boolean(faceResult) : Boolean(tongueResult)
    if (hasCurrentResult) return
    const t = window.setTimeout(() => {
      handleCaptureRef.current(step)
    }, 650)
    return () => window.clearTimeout(t)
  }, [demoMode, faceResult, scanning, step, tongueResult])

  const handleSelectStep = useCallback(
    (next: DiagnosisStep) => {
      if (next === step) return
      clearTimers()
      alignedSinceRef.current = null
      captureTriggeredRef.current = false
      setAutoCapturePct(0)
      if (next === 'pulse' || next === 'voice' || next === 'report') {
        camera.stop()
      } else {
        autoStartAttemptedRef.current[next] = false
      }
      setActiveZone(null)
      setStep(next)
    },
    [camera, clearTimers, step],
  )

  const handleStartCamera = useCallback(async () => {
    userClosedCameraRef.current = false
    setDemoMode(false)
    await camera.start(facingMode)
  }, [camera, facingMode])

  const handleStopCamera = useCallback(() => {
    userClosedCameraRef.current = true
    camera.stop()
  }, [camera])

  const handleFlipCamera = useCallback(async () => {
    const next: 'user' | 'environment' = facingMode === 'user' ? 'environment' : 'user'
    setFacingMode(next)
    if (camera.active) {
      await camera.start(next)
    }
  }, [camera, facingMode])

  const handleEnableDemo = useCallback(() => {
    camera.stop()
    setDemoMode(true)
  }, [camera])

  /**
   * 10*40MM@500g 柔性薄膜压力传感器贴放检测与脉波采集：
   * - 第 1 次贴放固定判定为「信号微弱，请重新贴放」（模拟接触压力 <20g 响应点）
   * - 第 2 次贴放判定为「贴合良好（OK）」，随后自动采集并输出模拟脉诊数据
   */
  const handlePlaceFsrSensor = useCallback(() => {
    if (sensorPhase === 'checking' || sensorPhase === 'aligned' || sensorPhase === 'measuring') return
    clearTimers()

    const nextAttempt = pulseAttemptCount + 1
    setPulseAttemptCount(nextAttempt)
    setSensorPhase('checking')
    setMeasureProgress(6)

    const checkStart = performance.now()
    const checkDurationMs = nextAttempt === 1 ? 1300 : 1050

    timerRef.current = window.setInterval(() => {
      const pct = Math.min(100, ((performance.now() - checkStart) / checkDurationMs) * 100)
      setMeasureProgress(pct)
      if (pct >= 100) {
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current)
          timerRef.current = null
        }

        if (nextAttempt === 1) {
          setMeasureProgress(0)
          setSensorPhase('weak_signal')
          return
        }

        // 第 2 次贴放：信号正常，展示 OK 状态后进入脉波采集
        setSensorPhase('aligned')
        setMeasureProgress(10)

        delayTimerRef.current = window.setTimeout(() => {
          delayTimerRef.current = null
          setSensorPhase('measuring')
          const sampleStart = performance.now()
          const sampleDurationMs = 2200

          timerRef.current = window.setInterval(() => {
            const samplePct = Math.min(100, ((performance.now() - sampleStart) / sampleDurationMs) * 100)
            setMeasureProgress(samplePct)
            if (samplePct >= 100) {
              if (timerRef.current !== null) {
                window.clearInterval(timerRef.current)
                timerRef.current = null
              }
              setPulseResult(generatePulseResult(profileIdx, palpationDepth, true))
              setSensorPhase('done')
              setMeasureProgress(0)
            }
          }, 50)
        }, 650)
      }
    }, 45)
  }, [clearTimers, palpationDepth, profileIdx, pulseAttemptCount, sensorPhase])

  const handleChangeDepth = useCallback(
    (depth: PalpationDepth) => {
      setPalpationDepth(depth)
      if (pulseResult) {
        setPulseResult(generatePulseResult(profileIdx, depth, pulseResult.isDemo))
      }
    },
    [profileIdx, pulseResult],
  )

  /** 切换 10 套模拟数据中的下一套，并同步刷新已采集结果以便快速阅览全部 10 套 */
  const handleCycleProfile = useCallback(() => {
    const nextIdx = (profileIdx + 1) % PROFILE_COUNT
    setProfileIdx(nextIdx)
    setFaceResult((prev) => (prev ? generateFaceResult(nextIdx, prev.snapshotUrl, prev.isDemo) : null))
    setTongueResult((prev) => (prev ? generateTongueResult(nextIdx, prev.snapshotUrl, prev.isDemo) : null))
    setPulseResult((prev) => (prev ? generatePulseResult(nextIdx, prev.palpationDepth, prev.isDemo) : null))
  }, [profileIdx])

  const handleQuickDemoReport = useCallback(() => {
    clearTimers()
    camera.stop()
    setFaceResult((prev) => prev ?? generateFaceResult(profileIdx, null, true))
    setTongueResult((prev) => prev ?? generateTongueResult(profileIdx, null, true))
    setPulseResult((prev) => prev ?? generatePulseResult(profileIdx, palpationDepth, true))
    setSensorPhase('done')
    setVoiceResult((prev) => prev ?? createSimulatedVoiceResult(profileIdx))
    setReportForcedDemo(true)
    setStep('report')
  }, [camera, clearTimers, palpationDepth, profileIdx])

  const handleResetAll = useCallback(() => {
    clearTimers()
    setFaceResult(null)
    setTongueResult(null)
    setPulseResult(null)
    setSensorPhase('idle')
    setPulseAttemptCount(0)
    setVoiceResult(null)
    setActiveZone(null)
    setReportForcedDemo(false)
    userClosedCameraRef.current = false
    autoStartAttemptedRef.current = { face: false, tongue: false }
    setProfileIdx((n) => (n + 1) % PROFILE_COUNT)
    setStep('face')
  }, [clearTimers])

  const integratedReport = useMemo(
    () => buildIntegratedReport(faceResult, tongueResult, pulseResult, voiceResult, profileIdx),
    [faceResult, tongueResult, pulseResult, voiceResult, profileIdx],
  )

  const activePulseChannels = pulseResult?.channels ?? getPreviewChannels(profileIdx)
  const activePulseBpm = pulseResult?.bpm ?? getPreviewBpm(profileIdx)
  const fsrTelemetry = useMemo(
    () => buildSimulatedTelemetry(sensorPhase, palpationDepth),
    [sensorPhase, palpationDepth],
  )

  const isStepDone = (key: DiagnosisStep) => {
    if (key === 'face') return Boolean(faceResult)
    if (key === 'tongue') return Boolean(tongueResult)
    if (key === 'pulse') return Boolean(pulseResult)
    if (key === 'voice') return Boolean(voiceResult)
    return completedCount === 4 || reportForcedDemo
  }

  return (
    <PageTransition className="fd-shell">
      <div className="fd-page mx-auto max-w-[1380px] px-5 md:px-7">
        <PageHeader
          eyebrow="望闻切"
          title="中医面诊"
          className="fd-header"
          actions={
            <div className="flex flex-wrap items-center gap-4">
              <Button variant="ghost" size="default" onClick={handleCycleProfile} className="gap-2 text-[15px] text-ink-2">
                <RefreshCw className="size-4" />
                <span className="font-mono tabular-nums">
                  方案 {String(profileIdx + 1).padStart(2, '0')}/{PROFILE_COUNT}
                </span>
                <span className="text-pine-3 font-medium">· {PROFILES[profileIdx].name}</span>
              </Button>
              <span className="font-mono text-[15px] text-ink-3 tabular-nums">
                {completedCount} / 4 项已采
              </span>
            </div>
          }
        />

        {/* 五步切换栏 */}
        <nav className="fd-steps" aria-label="面诊流程">
          {STEPS.map((item) => {
            const active = step === item.key
            const done = isStepDone(item.key)
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleSelectStep(item.key)}
                aria-current={active ? 'step' : undefined}
                className={`fd-step-btn ${active ? 'is-active' : ''} ${done ? 'is-done' : ''}`}
              >
                <span className="fd-step-index">
                  {done && !active ? <Check className="size-4" /> : item.index}
                </span>
                <span className="fd-step-label">{item.label}</span>
                {active && (
                  <motion.span
                    layoutId="fd-step-bar"
                    className="fd-step-active-bar"
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                  />
                )}
              </button>
            )
          })}
        </nav>

        {/* 面部望诊 / 舌苔望诊 */}
        {(step === 'face' || step === 'tongue') && (
          <div className="fd-workspace">
            <CameraStage
              mode={step}
              camera={camera}
              facingMode={facingMode}
              demoMode={demoMode}
              scanning={scanning}
              scanProgress={scanProgress}
              capturedUrl={step === 'face' ? faceResult?.snapshotUrl ?? null : tongueResult?.snapshotUrl ?? null}
              hasResult={step === 'face' ? Boolean(faceResult) : Boolean(tongueResult)}
              activeZone={step === 'face' ? activeZone : null}
              tracking={tracking}
              yoloState={yoloState}
              autoCapturePct={autoCapturePct}
              onSelectZone={step === 'face' ? setActiveZone : undefined}
              onStartCamera={() => void handleStartCamera()}
              onStopCamera={handleStopCamera}
              onFlipCamera={() => void handleFlipCamera()}
              onEnableDemo={handleEnableDemo}
              onCapture={() => handleCaptureVisual(step)}
              onRetake={() => {
                alignedSinceRef.current = null
                captureTriggeredRef.current = false
                setAutoCapturePct(0)
                userClosedCameraRef.current = false
                autoStartAttemptedRef.current[step] = false
                setProfileIdx((n) => (n + 1) % PROFILE_COUNT)
                if (step === 'face') {
                  setFaceResult(null)
                  setActiveZone(null)
                } else {
                  setTongueResult(null)
                }
              }}
            />

            <aside className="fd-panel" aria-label={step === 'face' ? '面部望诊解读' : '舌苔望诊解读'}>
              <AnimatePresence mode="wait">
                {step === 'face' ? (
                  faceResult ? (
                    <motion.div
                      key={`face-result-${faceResult.profileId}`}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.3 }}
                      className="fd-panel-stack"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge className="text-sm px-2.5 py-0.5" variant={faceResult.complexionTone === 'cinnabar' ? 'cinnabar' : faceResult.complexionTone === 'gold' ? 'gold' : 'soft'}>
                              {faceResult.spirit}
                            </Badge>
                            <Badge className="text-sm px-2.5 py-0.5" variant="secondary">
                              模拟方案 {String(faceResult.profileIndex + 1).padStart(2, '0')}/{PROFILE_COUNT}
                            </Badge>
                          </div>
                          <h2 className="font-serif text-3xl font-semibold text-ink">
                            {faceResult.complexion}
                          </h2>
                        </div>
                        <span className="font-mono text-sm text-ink-3 tabular-nums">{faceResult.capturedAt}</span>
                      </div>

                      <div className="fd-metric-row">
                        <div className="fd-metric-block">
                          <div className="text-sm text-ink-3">气血充盈度</div>
                          <div className="mt-1.5 font-mono text-4xl font-semibold tabular-nums text-pine-3">
                            {faceResult.qiBloodScore}
                          </div>
                        </div>
                        <div className="fd-metric-block">
                          <div className="text-sm text-ink-3">面泽荣润度</div>
                          <div className="mt-1.5 font-mono text-4xl font-semibold tabular-nums text-ink">
                            {faceResult.glossScore}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        <h3 className="font-serif text-lg font-semibold text-ink">五区脏腑对应</h3>
                        <div className="fd-zone-list">
                          {faceResult.zones.map((z) => {
                            const selected = activeZone === z.key
                            return (
                              <button
                                key={z.key}
                                type="button"
                                onMouseEnter={() => setActiveZone(z.key)}
                                onMouseLeave={() => setActiveZone(null)}
                                onClick={() => setActiveZone(selected ? null : z.key)}
                                className={`fd-zone-item ${selected ? 'is-active' : ''}`}
                              >
                                <div className="flex items-baseline gap-2">
                                  <span className="font-serif text-lg font-medium text-ink">{z.label}</span>
                                  <span className="text-sm text-pine">{z.organ}</span>
                                </div>
                                <div className="min-w-0 space-y-1.5">
                                  <div className="flex items-center justify-between gap-2 text-sm">
                                    <span className="shrink-0 font-medium text-ink-2">{z.status}</span>
                                    <span className="text-ink-3 truncate">{z.summary}</span>
                                  </div>
                                  <div className="fd-bar-track">
                                    <div className="fd-bar-fill" style={{ width: `${z.score}%` }} />
                                  </div>
                                </div>
                                <span className="font-mono text-base font-semibold tabular-nums text-pine-3">
                                  {z.score}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      <p className="fd-summary-note">{faceResult.summary}</p>

                      <div className="flex items-center justify-end gap-3 pt-1">
                        <Button size="default" className="text-base px-5 h-11" onClick={() => handleSelectStep('tongue')}>
                          下一步：舌苔望诊 <ArrowRight className="size-4" />
                        </Button>
                      </div>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="face-empty"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="fd-panel-empty"
                    >
                      <ScanFace className="size-10 text-pine/65" strokeWidth={1.4} />
                      <h2 className="font-serif text-3xl font-semibold text-ink">面部五区望诊</h2>
                      <div className="fd-scope-list">
                        {['YOLO 实时追踪', '越界即时提示', '居中自动拍照', '额 · 目 · 鼻 · 颧 · 唇'].map((t) => (
                          <span key={t} className="fd-scope-pill">{t}</span>
                        ))}
                      </div>
                    </motion.div>
                  )
                ) : tongueResult ? (
                  <motion.div
                    key={`tongue-result-${tongueResult.profileId}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.3 }}
                    className="fd-panel-stack"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge className="text-sm px-2.5 py-0.5" variant="soft">{tongueResult.moisture}</Badge>
                          <Badge className="text-sm px-2.5 py-0.5" variant="secondary">
                            模拟方案 {String(tongueResult.profileIndex + 1).padStart(2, '0')}/{PROFILE_COUNT}
                          </Badge>
                        </div>
                        <h2 className="font-serif text-3xl font-semibold text-ink">
                          {tongueResult.tongueColor}舌 · {tongueResult.coatingColor}苔
                        </h2>
                      </div>
                      <span className="font-mono text-sm text-ink-3 tabular-nums">{tongueResult.capturedAt}</span>
                    </div>

                    <div className="fd-tongue-grid">
                      <div className="fd-metric-block">
                        <div className="text-sm text-ink-3">舌质形态</div>
                        <div className="mt-1.5 font-serif text-xl font-semibold text-ink">{tongueResult.tongueBody}</div>
                      </div>
                      <div className="fd-metric-block">
                        <div className="text-sm text-ink-3">苔质厚薄</div>
                        <div className="mt-1.5 font-serif text-xl font-semibold text-ink">{tongueResult.coatingThickness}</div>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <h3 className="font-serif text-lg font-semibold text-ink">舌象特征标定</h3>
                      <div className="fd-flag-row">
                        {tongueResult.features.map((f) => (
                          <span key={f.label} className={`fd-flag-item ${f.detected ? 'is-detected' : ''}`}>
                            <span>{f.label}</span>
                            <strong className="font-medium">{f.level}</strong>
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <h3 className="font-serif text-lg font-semibold text-ink">舌面分区</h3>
                      <div className="fd-tongue-grid">
                        {tongueResult.zones.map((z) => (
                          <div key={z.region} className="space-y-1">
                            <div className="flex items-baseline gap-2">
                              <span className="font-serif text-base font-semibold text-ink">{z.region}</span>
                              <span className="text-sm text-pine">{z.organ}</span>
                            </div>
                            <p className="text-[15px] text-ink-2">{z.state}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <p className="fd-summary-note">{tongueResult.summary}</p>

                    <div className="flex items-center justify-end gap-3 pt-1">
                      <Button size="default" className="text-base px-5 h-11" onClick={() => handleSelectStep('pulse')}>
                        下一步：模拟把脉 <ArrowRight className="size-4" />
                      </Button>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="tongue-empty"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="fd-panel-empty"
                  >
                    <Sparkles className="size-10 text-pine/65" strokeWidth={1.4} />
                    <h2 className="font-serif text-3xl font-semibold text-ink">舌质舌苔望诊</h2>
                    <div className="fd-scope-list">
                      {['自动开镜对齐', '自动拍照分析', '舌质 · 舌色', '苔色 · 齿痕 · 裂纹'].map((t) => (
                        <span key={t} className="fd-scope-pill">{t}</span>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </aside>
          </div>
        )}

        {/* 模拟把脉（适配 10*40MM@500g 柔性薄膜压力传感器） */}
        {step === 'pulse' && (
          <div className="fd-workspace">
            <PulseWaveCanvas
              channels={activePulseChannels}
              bpm={activePulseBpm}
              palpationDepth={palpationDepth}
              sensorPhase={sensorPhase}
              attemptCount={pulseAttemptCount}
              telemetry={fsrTelemetry}
              measureProgress={measureProgress}
              result={pulseResult}
              onChangeDepth={handleChangeDepth}
              onPlaceSensor={handlePlaceFsrSensor}
              onRetake={() => {
                clearTimers()
                setProfileIdx((n) => (n + 1) % PROFILE_COUNT)
                setPulseResult(null)
                setPulseAttemptCount(0)
                setSensorPhase('idle')
              }}
            />

            <aside className="fd-panel fd-panel-pulse" aria-label="寸关尺脉象分析与经典脉图">
              <AnimatePresence mode="wait">
                {pulseResult ? (
                  <motion.div
                    key={`pulse-result-${pulseResult.profileId}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.3 }}
                    className="fd-panel-stack"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge className="text-sm px-2.5 py-0.5" variant="soft">{pulseResult.rhythm}</Badge>
                          <Badge className="text-sm px-2.5 py-0.5" variant="secondary">{FSR_SPEC.model}</Badge>
                        </div>
                        <h2 className="font-serif text-3xl font-semibold text-ink">
                          {pulseResult.pulseType}
                        </h2>
                      </div>
                      <span className="font-mono text-sm text-ink-3 tabular-nums">{pulseResult.capturedAt}</span>
                    </div>

                    <div className="fd-metric-row">
                      <div className="fd-metric-block">
                        <div className="text-sm text-ink-3">脉率</div>
                        <div className="mt-1 flex items-baseline gap-1.5">
                          <strong className="font-mono text-4xl font-semibold tabular-nums text-pine-3">
                            {pulseResult.bpm}
                          </strong>
                          <span className="font-mono text-sm text-ink-3">BPM</span>
                        </div>
                      </div>
                      <div className="fd-metric-block">
                        <div className="text-sm text-ink-3">脉力 · 脉位</div>
                        <div className="mt-1 font-serif text-xl font-semibold text-ink">
                          {pulseResult.strength}
                        </div>
                        <div className="mt-0.5 text-sm text-ink-3">{pulseResult.depth}</div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <h3 className="font-serif text-lg font-semibold text-ink">寸关尺三部读数</h3>
                      <div className="fd-channel-list">
                        {(['cun', 'guan', 'chi'] as const).map((key) => {
                          const ch = pulseResult.channels[key]
                          return (
                            <div key={key} className="fd-channel-col space-y-1.5">
                              <div className="flex items-baseline justify-between">
                                <span className="font-serif text-xl font-semibold text-ink">{ch.name}部</span>
                                <span className="font-mono text-base font-semibold tabular-nums text-pine-3">
                                  {ch.level}
                                </span>
                              </div>
                              <div className="text-sm text-ink-3">{ch.organ}</div>
                              <div className="text-base font-medium text-ink-2">{ch.reading}</div>
                            </div>
                          )
                        })}
                      </div>
                    </div>

                    <p className="fd-summary-note">{pulseResult.summary}</p>

                    <ClassicPulseWaveforms variant="compact" activePulseTag={pulseResult.pulseTag} />

                    <div className="flex items-center justify-end gap-3">
                      <Button size="default" className="text-base px-5 h-11" onClick={() => handleSelectStep('voice')}>
                        下一步：闻声对话 <ArrowRight className="size-4" />
                      </Button>
                    </div>
                  </motion.div>
                ) : sensorPhase === 'weak_signal' ? (
                  <motion.div
                    key="pulse-weak"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="fd-pulse-right-idle"
                  >
                    <div className="fd-pulse-weak-head">
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-2.5">
                          <AlertTriangle className="size-7 text-cinnabar shrink-0" strokeWidth={1.7} />
                          <h2 className="font-serif text-2xl font-semibold text-cinnabar">信号微弱，请重新贴放</h2>
                        </div>
                        <Button variant="cinnabar" size="default" className="text-base" onClick={handlePlaceFsrSensor}>
                          <RotateCcw className="size-4" /> 重新贴放并检测
                        </Button>
                      </div>
                    </div>

                    <ClassicPulseWaveforms variant="grid" />
                  </motion.div>
                ) : (
                  <motion.div
                    key="pulse-empty"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="fd-pulse-right-idle"
                  >
                    <div className="fd-pulse-idle-head">
                      <div className="flex items-center gap-3">
                        <Activity className="size-7 text-pine/75 shrink-0" strokeWidth={1.6} />
                        <h2 className="font-serif text-3xl font-semibold text-ink">薄膜压力传感器切脉</h2>
                      </div>
                      <div className="fd-scope-list">
                        {['10*40MM@500g', 'Φ7.5mm 敏感区', '寸 · 关 · 尺', '响应点 ≤20g'].map((t) => (
                          <span key={t} className="fd-scope-pill">{t}</span>
                        ))}
                      </div>
                    </div>

                    <ClassicPulseWaveforms variant="grid" />
                  </motion.div>
                )}
              </AnimatePresence>
            </aside>
          </div>
        )}

        {/* 闻声对话（实时语音交互 + 洪亮/沙哑声学监测） */}
        {step === 'voice' && (
          <VoiceConsultPanel
            profileIdx={profileIdx}
            face={faceResult}
            tongue={tongueResult}
            pulse={pulseResult}
            voiceResult={voiceResult}
            onVoiceResult={setVoiceResult}
            onNextStep={() => handleSelectStep('report')}
          />
        )}

        {/* 望闻切合参综合报告 */}
        {step === 'report' && (
          completedCount > 0 || reportForcedDemo ? (
            <DiagnosisReport
              report={integratedReport}
              face={faceResult}
              tongue={tongueResult}
              pulse={pulseResult}
              voice={voiceResult}
              onCycleProfile={handleCycleProfile}
              onResetAll={handleResetAll}
            />
          ) : (
            <div className="fd-report fd-report-empty items-center justify-center text-center">
              <FileText className="size-12 text-pine/60" strokeWidth={1.3} />
              <h2 className="font-serif text-3xl font-semibold text-ink">尚未完成采集</h2>
              <div className="flex flex-wrap items-center justify-center gap-4">
                <Button size="default" className="text-base px-6 h-11" onClick={() => handleSelectStep('face')}>
                  开始面部望诊
                </Button>
                <Button variant="outline" size="default" className="text-base px-6 h-11" onClick={handleQuickDemoReport}>
                  <Sparkles className="size-4" /> 一键生成演示报告
                </Button>
              </div>
            </div>
          )
        )}
      </div>
    </PageTransition>
  )
}
