import { AnimatePresence, motion } from 'motion/react'
import { AlertTriangle, Camera, CameraOff, CheckCircle2, RefreshCw, RotateCcw, Sparkles, SwitchCamera } from 'lucide-react'
import type { useCamera } from '@/hooks/useCamera'
import { Button } from '@/components/ui/button'
import type { FaceZoneKey } from './mock-data'
import type { FaceTrackingResult } from './yoloFaceTracker'

type CameraHandle = ReturnType<typeof useCamera>

interface CameraStageProps {
  mode: 'face' | 'tongue'
  camera: CameraHandle
  facingMode: 'user' | 'environment'
  demoMode: boolean
  scanning: boolean
  scanProgress: number
  capturedUrl: string | null
  hasResult: boolean
  activeZone: FaceZoneKey | null
  tracking: FaceTrackingResult | null
  yoloState: 'idle' | 'loading' | 'ready' | 'error'
  autoCapturePct: number
  onSelectZone?: (zone: FaceZoneKey | null) => void
  onStartCamera: () => void
  onStopCamera: () => void
  onFlipCamera: () => void
  onEnableDemo: () => void
  onCapture: () => void
  onRetake: () => void
}

const FACE_MARKERS: Array<{ key: FaceZoneKey; label: string; organ: string; cx: number; cy: number; align: 'left' | 'right' }> = [
  { key: 'forehead', label: '额', organ: '心', cx: 160, cy: 100, align: 'right' },
  { key: 'eyes', label: '目', organ: '肝', cx: 116, cy: 158, align: 'left' },
  { key: 'nose', label: '鼻', organ: '脾', cx: 160, cy: 202, align: 'left' },
  { key: 'cheeks', label: '颧', organ: '肺', cx: 218, cy: 206, align: 'right' },
  { key: 'lips', label: '唇', organ: '胃', cx: 160, cy: 264, align: 'right' },
]

const TONGUE_REGIONS: Array<{ label: string; organ: string; x: number; y: number }> = [
  { label: '舌根', organ: '肾', x: 160, y: 126 },
  { label: '舌中', organ: '脾胃', x: 160, y: 196 },
  { label: '舌边', organ: '肝胆', x: 102, y: 206 },
  { label: '舌尖', organ: '心肺', x: 160, y: 274 },
]

export function CameraStage({
  mode,
  camera,
  facingMode,
  demoMode,
  scanning,
  scanProgress,
  capturedUrl,
  hasResult,
  activeZone,
  tracking,
  yoloState,
  autoCapturePct,
  onSelectZone,
  onStartCamera,
  onStopCamera,
  onFlipCamera,
  onEnableDemo,
  onCapture,
  onRetake,
}: CameraStageProps) {
  const isLive = camera.active
  const isReady = isLive || demoMode
  const showFrozen = hasResult && !scanning

  const isWarning =
    isLive &&
    !showFrozen &&
    !scanning &&
    tracking !== null &&
    (tracking.status === 'out_of_bounds' ||
      tracking.status === 'no_face' ||
      tracking.status === 'too_small' ||
      tracking.status === 'too_large')

  const isAligned = isLive && !showFrozen && !scanning && tracking?.status === 'aligned'

  const scanHighlightIndex = scanning
    ? Math.min(
        (mode === 'face' ? FACE_MARKERS.length : TONGUE_REGIONS.length) - 1,
        Math.floor((scanProgress / 100) * (mode === 'face' ? FACE_MARKERS.length : TONGUE_REGIONS.length)),
      )
    : -1

  return (
    <section className="fd-stage" aria-label={mode === 'face' ? '面部望诊取景区' : '舌苔望诊取景区'}>
      <div className="fd-stage-bar">
        <div className="fd-stage-status">
          <span className={`fd-dot ${isWarning ? 'is-warn' : isLive ? 'is-live' : demoMode ? 'is-demo' : ''}`} />
          <span>
            {camera.starting
              ? '正在自动开启镜头'
              : isLive
                ? yoloState === 'loading'
                  ? '加载 YOLO 人脸模型…'
                  : yoloState === 'ready'
                    ? `YOLO11n 追踪${tracking?.inferenceMs ? ` · ${tracking.inferenceMs}ms` : ''}`
                    : facingMode === 'user'
                      ? '前置镜头'
                      : '后置镜头'
                : demoMode
                  ? '模拟演示取景'
                  : '镜头未开启'}
          </span>
        </div>

        <div className="fd-stage-tools">
          {isLive && (
            <>
              <Button variant="ghost" size="icon-sm" onClick={onFlipCamera} aria-label="切换前后摄像头" title="切换镜头">
                <SwitchCamera className="size-4 text-ink-2" />
              </Button>
              <Button variant="ghost" size="icon-sm" onClick={onStopCamera} aria-label="关闭摄像头" title="关闭镜头">
                <CameraOff className="size-4 text-ink-2" />
              </Button>
            </>
          )}
          {!isLive && demoMode && (
            <Button variant="ghost" size="sm" onClick={onStartCamera} disabled={camera.starting}>
              <Camera className="size-3.5" /> 切换实拍
            </Button>
          )}
        </div>
      </div>

      <div className="fd-viewport">
        {/* 保持 video 元素始终挂载，确保 useCamera 的 videoRef 随时就绪 */}
        <video
          ref={camera.videoRef}
          autoPlay
          playsInline
          muted
          className={`fd-video ${isLive && !showFrozen ? '' : 'fd-video-hidden'} ${facingMode === 'user' ? 'fd-video-mirror' : ''}`}
        />

        {/* 采集完成且有真实截帧时展示静态回放 */}
        {showFrozen && capturedUrl && (
          <img
            src={capturedUrl}
            alt={mode === 'face' ? '面部望诊采集画面' : '舌苔望诊采集画面'}
            className={`fd-snapshot ${facingMode === 'user' ? 'fd-video-mirror' : ''}`}
          />
        )}

        {/* 模拟取景底幕 */}
        {(!isLive || (showFrozen && !capturedUrl)) && (
          <div className={`fd-ambient ${demoMode || showFrozen ? 'is-active' : ''}`}>
            <div className="fd-ambient-glow" />
            <div className="fd-ambient-ring" />
          </div>
        )}

        {/* YOLO 实时人脸追踪框叠加层 */}
        {isLive && !showFrozen && tracking?.box && (
          <div
            className={`fd-yolo-box ${isWarning ? 'is-warn' : 'is-ok'}`}
            style={{
              left: `${tracking.box.x1 * 100}%`,
              top: `${tracking.box.y1 * 100}%`,
              width: `${(tracking.box.x2 - tracking.box.x1) * 100}%`,
              height: `${(tracking.box.y2 - tracking.box.y1) * 100}%`,
            }}
            aria-hidden
          >
            <span className="fd-yolo-tag">
              FACE {Math.round(tracking.box.confidence * 100)}%
            </span>
          </div>
        )}

        {/* 人脸移出框外 / 对齐自动拍照 实时状态浮标 */}
        <AnimatePresence>
          {isLive && !showFrozen && !scanning && tracking && (
            <motion.div
              key={tracking.status}
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              role={isWarning ? 'alert' : 'status'}
              className={`fd-track-banner ${isWarning ? 'is-warn' : isAligned ? 'is-aligned' : ''}`}
            >
              {isWarning ? (
                <AlertTriangle className="size-4 shrink-0" />
              ) : (
                <CheckCircle2 className="size-4 shrink-0" />
              )}
              <span>{tracking.hint}</span>
              {isAligned && autoCapturePct > 0 && (
                <span className="font-mono text-xs tabular-nums ml-1">{Math.round(autoCapturePct)}%</span>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* 未开启镜头且未进入演示模式时的入口蒙层 */}
        <AnimatePresence>
          {!isReady && !showFrozen && (
            <motion.div
              key="welcome"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25 }}
              className="fd-welcome"
            >
              <div className="fd-welcome-emblem" aria-hidden>
                <svg viewBox="0 0 88 88" className="size-16">
                  <circle cx="44" cy="44" r="38" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="3 5" opacity="0.55" />
                  <circle cx="44" cy="44" r="28" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.35" />
                  {mode === 'face' ? (
                    <path
                      d="M44 22c-10 0-17 8-17 19 0 11 7 23 17 25 10-2 17-14 17-25 0-11-7-19-17-19Z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                    />
                  ) : (
                    <path
                      d="M30 30c0 18 5 34 14 34s14-16 14-34c-5 3-23 3-28 0Zm14 4v24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  )}
                </svg>
              </div>
              <h3 className="font-serif text-2xl font-medium text-[#f2f4ec]">
                {mode === 'face' ? '面部五区望诊' : '舌质舌苔望诊'}
              </h3>
              {camera.error && <p className="fd-welcome-error">{camera.error}</p>}
              <div className="fd-welcome-actions">
                <Button
                  size="default"
                  onClick={onStartCamera}
                  disabled={camera.starting}
                  className="bg-[#eef2e6] text-[#203c31] hover:bg-white"
                >
                  <Camera className="size-4" />
                  {camera.starting ? '正在自动开启…' : '开启摄像头'}
                </Button>
                <Button
                  size="default"
                  variant="ghost"
                  onClick={onEnableDemo}
                  className="text-[#d6e0d2] hover:bg-white/10 hover:text-white"
                >
                  <Sparkles className="size-4" />
                  模拟演示
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 面部 / 舌象引导 SVG 叠加层 */}
        {(isReady || showFrozen) && (
          <svg
            viewBox="0 0 320 400"
            className="fd-guide-svg"
            preserveAspectRatio="xMidYMid meet"
            aria-hidden={!hasResult}
          >
            {/* 四角极细取景角标 */}
            <g
              stroke={isWarning ? 'rgba(232, 108, 90, 0.85)' : isAligned ? 'rgba(130, 212, 174, 0.85)' : 'rgba(236, 241, 228, 0.45)'}
              strokeWidth="1.4"
              fill="none"
              strokeLinecap="round"
            >
              <path d="M24 44 V24 H44" />
              <path d="M276 24 H296 V44" />
              <path d="M24 356 V376 H44" />
              <path d="M276 376 H296 V356" />
            </g>

            {mode === 'face' ? (
              <g>
                {/* 面部自然椭圆引导轮廓 */}
                <path
                  d="M160 56 C106 56 76 106 78 176 C80 248 114 316 160 326 C206 316 240 248 242 176 C244 106 214 56 160 56 Z"
                  fill={isWarning ? 'rgba(196, 68, 52, 0.08)' : demoMode && !isLive ? 'rgba(218, 229, 213, 0.05)' : 'none'}
                  stroke={isWarning ? 'rgba(238, 112, 92, 0.92)' : isAligned ? 'rgba(148, 222, 184, 0.9)' : 'rgba(236, 241, 228, 0.58)'}
                  strokeWidth={isWarning || isAligned ? '1.8' : '1.25'}
                  strokeDasharray={showFrozen || isAligned ? undefined : '5 5'}
                />
                <line x1="160" y1="68" x2="160" y2="314" stroke="rgba(236, 241, 228, 0.16)" strokeWidth="0.9" />
                <line x1="94" y1="158" x2="226" y2="158" stroke="rgba(236, 241, 228, 0.16)" strokeWidth="0.9" />

                {FACE_MARKERS.map((m, idx) => {
                  const isHighlighted = scanning ? scanHighlightIndex === idx : activeZone === m.key
                  const tagX = m.align === 'right' ? m.cx + 16 : m.cx - 72
                  return (
                    <g
                      key={m.key}
                      className={hasResult ? 'cursor-pointer pointer-events-auto' : 'pointer-events-none'}
                      onMouseEnter={() => hasResult && onSelectZone?.(m.key)}
                      onMouseLeave={() => hasResult && onSelectZone?.(null)}
                      onClick={() => hasResult && onSelectZone?.(activeZone === m.key ? null : m.key)}
                    >
                      {isHighlighted && (
                        <circle
                          cx={m.cx}
                          cy={m.cy}
                          r="13"
                          fill="rgba(201, 162, 39, 0.2)"
                          stroke="#dfc26a"
                          strokeWidth="1"
                        />
                      )}
                      <circle
                        cx={m.cx}
                        cy={m.cy}
                        r={isHighlighted ? 4.5 : 3.2}
                        fill={isHighlighted ? '#e5c86f' : '#eff4e8'}
                        stroke="#1c3429"
                        strokeWidth="1.2"
                      />
                      <line
                        x1={m.align === 'right' ? m.cx + 5 : m.cx - 5}
                        y1={m.cy}
                        x2={m.align === 'right' ? tagX - 3 : tagX + 59}
                        y2={m.cy}
                        stroke={isHighlighted ? '#e5c86f' : 'rgba(236, 241, 228, 0.45)'}
                        strokeWidth="0.9"
                      />
                      <rect
                        x={tagX}
                        y={m.cy - 13}
                        width="56"
                        height="26"
                        rx="7"
                        fill={isHighlighted ? 'rgba(201, 162, 39, 0.92)' : 'rgba(20, 36, 28, 0.72)'}
                        stroke={isHighlighted ? '#f4e09b' : 'rgba(236, 241, 228, 0.24)'}
                        strokeWidth="0.8"
                      />
                      <text
                        x={tagX + 28}
                        y={m.cy + 4.5}
                        textAnchor="middle"
                        fontSize="12.5"
                        fontWeight="500"
                        fill={isHighlighted ? '#1a2e24' : '#edf2e6'}
                      >
                        {m.label}·{m.organ}
                      </text>
                    </g>
                  )
                })}
              </g>
            ) : (
              <g>
                {/* 舌象自然弧形引导轮廓 */}
                <path
                  d="M90 102 C118 118 202 118 230 102 C234 176 220 264 196 296 C178 318 142 318 124 296 C100 264 86 176 90 102 Z"
                  fill={isWarning ? 'rgba(196, 68, 52, 0.1)' : demoMode && !isLive ? 'rgba(205, 134, 126, 0.14)' : 'none'}
                  stroke={isWarning ? 'rgba(238, 112, 92, 0.92)' : isAligned ? 'rgba(148, 222, 184, 0.9)' : 'rgba(236, 241, 228, 0.65)'}
                  strokeWidth={isWarning || isAligned ? '1.8' : '1.3'}
                  strokeDasharray={showFrozen || isAligned ? undefined : '5 5'}
                />
                <line x1="160" y1="116" x2="160" y2="294" stroke="rgba(236, 241, 228, 0.22)" strokeWidth="0.9" />
                <path d="M98 158 Q160 166 222 158" fill="none" stroke="rgba(236, 241, 228, 0.18)" strokeWidth="0.9" />
                <path d="M112 246 Q160 254 208 246" fill="none" stroke="rgba(236, 241, 228, 0.18)" strokeWidth="0.9" />

                {TONGUE_REGIONS.map((r, idx) => {
                  const isHighlighted = scanning && scanHighlightIndex === idx
                  return (
                    <g key={r.label}>
                      <circle
                        cx={r.x}
                        cy={r.y}
                        r={isHighlighted ? 4.5 : 2.8}
                        fill={isHighlighted ? '#e5c86f' : 'rgba(237, 242, 230, 0.85)'}
                      />
                      <text
                        x={r.x}
                        y={r.y + 20}
                        textAnchor="middle"
                        fontSize="12"
                        fill={isHighlighted ? '#f0d784' : 'rgba(237, 242, 230, 0.84)'}
                      >
                        {r.label} · {r.organ}
                      </text>
                    </g>
                  )
                })}
              </g>
            )}
          </svg>
        )}

        {/* 自动拍照稳定进度条 */}
        {isAligned && autoCapturePct > 0 && !scanning && !showFrozen && (
          <div className="fd-auto-track" aria-hidden>
            <div className="fd-auto-fill" style={{ width: `${Math.min(100, autoCapturePct)}%` }} />
          </div>
        )}

        {/* 采集扫描光带 */}
        <AnimatePresence>
          {scanning && (
            <motion.div
              key="scanner"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fd-scan-layer"
            >
              <motion.div className="fd-scan-beam" style={{ top: `${scanProgress}%` }} />
              <div className="fd-scan-pill">
                <RefreshCw className="size-3.5 animate-spin" />
                <span className="font-mono tabular-nums">{Math.round(scanProgress)}%</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 底部操作条 */}
      <div className="fd-stage-footer">
        <div className="flex items-center gap-3">
          {showFrozen ? (
            <Button variant="outline" size="default" onClick={onRetake}>
              <RotateCcw className="size-4" /> 重新采集
            </Button>
          ) : isReady ? (
            <Button size="default" disabled={scanning} onClick={onCapture}>
              {scanning ? '拍照分析中…' : mode === 'face' ? '立即拍面象' : '立即拍舌象'}
            </Button>
          ) : (
            <span className="text-sm text-ink-3">
              {mode === 'face' ? '正面居中自动拍照' : '居中伸舌自动拍照'}
            </span>
          )}
        </div>

        <span className="font-mono text-sm text-ink-3 tabular-nums">
          {showFrozen
            ? '已自动定格'
            : isAligned
              ? '对齐 · 自动拍照'
              : isWarning
                ? '请移回框内'
                : isLive && camera.size
                  ? `${camera.size.w}×${camera.size.h}`
                  : demoMode
                    ? 'DEMO'
                    : 'AUTO'}
        </span>
      </div>
    </section>
  )
}
