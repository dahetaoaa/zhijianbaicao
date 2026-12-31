import { useEffect, useRef, useState } from 'react'

export type RecognitionMode = 'live' | 'image' | 'herb'
export interface PlantPart { code: string; name: string; confidence: number }
export interface RecognitionDetection {
  name: string
  confidence: number
  bbox: [number, number, number, number]
}
export interface RecognitionItem {
  name: string
  scientific_name?: string
  category?: string
  confidence: number
  parts: PlantPart[]
  images: string[]
}
export interface RecognitionResult {
  mode: RecognitionMode
  items: RecognitionItem[]
  detections?: RecognitionDetection[]
  frame_size?: { w: number; h: number }
  latency_ms: number
}

/** A single camera request at a time; stale responses cannot cross mode changes. */
export function useRecognitionStream(capture: () => string | null, enabled: boolean, mode: RecognitionMode) {
  const [result, setResult] = useState<RecognitionResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hidden, setHidden] = useState(document.hidden)
  const [frames, setFrames] = useState(0)
  const inFlight = useRef<AbortController | null>(null)
  const previousMode = useRef(mode)

  useEffect(() => {
    let disposed = false
    let generation = 0
    if (previousMode.current !== mode) {
      previousMode.current = mode
      setResult(null)
      setFrames(0)
    }
    setError(null)
    async function tick() {
      if (disposed || !enabled || document.hidden || inFlight.current) return
      const image = capture()
      if (!image) return
      const requestGeneration = generation
      const controller = new AbortController()
      inFlight.current = controller
      const timeout = window.setTimeout(() => controller.abort(), 8000)
      try {
        const response = await fetch('/api/recognize/frame', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image, mode }), signal: controller.signal,
        })
        const data = await response.json()
        if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : '识别服务暂时不可用')
        if (disposed || requestGeneration !== generation || data.mode !== mode) return
        setResult(data as RecognitionResult)
        setFrames((value) => value + 1)
        setError(null)
      } catch (cause) {
        if (!disposed && requestGeneration === generation) {
          setError(cause instanceof Error && cause.name !== 'AbortError' ? cause.message : '识别超时，将自动重试')
        }
      } finally {
        window.clearTimeout(timeout)
        if (inFlight.current === controller) inFlight.current = null
      }
    }
    function visibilityChanged() {
      setHidden(document.hidden)
      generation += 1
      inFlight.current?.abort()
      if (!document.hidden) void tick()
    }
    document.addEventListener('visibilitychange', visibilityChanged)
    const timer = enabled ? window.setInterval(() => void tick(), 500) : undefined
    if (enabled) void tick()
    return () => {
      disposed = true
      generation += 1
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visibilityChanged)
      inFlight.current?.abort()
    }
  }, [capture, enabled, mode])
  return { result: result?.mode === mode ? result : null, error, hidden, frames }
}
