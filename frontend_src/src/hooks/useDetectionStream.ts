import { useCallback, useEffect, useRef, useState } from 'react'
import { formulasApi, type Detection, type FormulaCheckResult } from '@/api'
import { config } from '@/config'
import { DetectionStabilizer } from '@/features/verify/detection-stabilizer'

export interface DetectionStreamState {
  running: boolean
  result: FormulaCheckResult | null
  /** 送检图像的像素尺寸，用于把 bbox 映射到画面 */
  frameSize: { w: number; h: number } | null
  /** 本次核验中累计出现过的药材（去抖，避免单帧漏检导致闪烁） */
  seen: Record<string, number>
  frames: number
  latencyMs: number
  error: string | null
}

const initial: DetectionStreamState = { running: false, result: null, frameSize: null, seen: {}, frames: 0, latencyMs: 0, error: null }

/**
 * 药方核验流：定时取帧 → 上传 → 拿检测框。
 * 目前为 HTTP 轮询；后端提供 WebSocket 后只需替换 tick 内部实现。
 */
export function useDetectionStream(capture: () => string | null, targets: string[]) {
  const [state, setState] = useState<DetectionStreamState>(initial)
  const timer = useRef<number | null>(null)
  const busy = useRef(false)
  const active = useRef(false)
  const generation = useRef(0)
  const stabilizer = useRef(new DetectionStabilizer())
  const targetsRef = useRef(targets)
  targetsRef.current = targets

  const stop = useCallback(() => {
    if (timer.current) window.clearInterval(timer.current)
    timer.current = null
    active.current = false
    generation.current += 1
    stabilizer.current.clear()
    setState((s) => ({ ...s, running: false }))
  }, [])

  const reset = useCallback(() => {
    stop()
    setState(initial)
  }, [stop])

  const tick = useCallback(async () => {
    if (busy.current || !active.current) return
    const dataUrl = capture()
    if (!dataUrl) return
    busy.current = true
    const requestGeneration = generation.current
    const t0 = performance.now()
    try {
      const size = await sizeOf(dataUrl)
      if (!active.current || requestGeneration !== generation.current) return
      const raw = await formulasApi.checkFormulaFrame(dataUrl, targetsRef.current)
      if (!active.current || requestGeneration !== generation.current) return
      const detections = stabilizer.current.update(raw.detections, size)
      const names = new Set(detections.map(d => d.name))
      const result = { ...raw, detections, missing: targetsRef.current.filter(n => !names.has(n)), extra: [...names].filter(n => !targetsRef.current.includes(n)) }
      setState((s) => {
        const seen = { ...s.seen }
        for (const d of result.detections) seen[d.name] = (seen[d.name] ?? 0) + 1
        return { ...s, result, frameSize: size, seen, frames: s.frames + 1, latencyMs: Math.round(performance.now() - t0), error: null }
      })
    } catch (e) {
      if (active.current && requestGeneration === generation.current) setState((s) => ({ ...s, error: e instanceof Error ? e.message : '检测失败' }))
    } finally {
      busy.current = false
    }
  }, [capture])

  const start = useCallback(() => {
    if (timer.current) return
    active.current = true
    setState((s) => ({ ...s, running: true, error: null }))
    void tick()
    timer.current = window.setInterval(() => void tick(), config.detectIntervalMs)
  }, [tick])

  useEffect(() => stop, [stop])

  return { ...state, start, stop, reset }
}

function sizeOf(dataUrl: string): Promise<{ w: number; h: number }> {
  return new Promise((res, reject) => {
    const img = new Image()
    img.onload = () => {
      const s = { w: img.naturalWidth, h: img.naturalHeight }
      res(s)
    }
    img.onerror = () => reject(new Error('无法读取相机帧尺寸'))
    img.src = dataUrl
  })
}

export function detectionsByName(dets: Detection[]) {
  const m = new Map<string, Detection>()
  for (const d of dets) if (!m.has(d.name) || m.get(d.name)!.confidence < d.confidence) m.set(d.name, d)
  return m
}
