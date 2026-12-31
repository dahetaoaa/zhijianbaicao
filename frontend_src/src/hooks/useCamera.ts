import { useCallback, useEffect, useRef, useState } from 'react'

export interface CameraState {
  active: boolean
  starting: boolean
  error: string | null
  size: { w: number; h: number } | null
}

/** 摄像头访问与取帧；关闭、重试后到达的旧授权结果必须释放。 */
export function useCamera() {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const generation = useRef(0)
  const cancelPreview = useRef<(() => void) | null>(null)
  const [state, setState] = useState<CameraState>({ active: false, starting: false, error: null, size: null })

  const release = useCallback(() => {
    cancelPreview.current?.()
    cancelPreview.current = null
    streamRef.current?.getTracks().forEach((track) => {
      track.onended = null
      track.stop()
    })
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
  }, [])

  const stop = useCallback(() => {
    generation.current += 1
    release()
    setState((previous) => ({ ...previous, active: false, starting: false, size: null }))
  }, [release])

  const start = useCallback(async (facingMode: 'environment' | 'user' = 'environment') => {
    const request = ++generation.current
    release()
    setState({ active: false, starting: true, error: null, size: null })
    if (!navigator.mediaDevices?.getUserMedia) {
      setState({ active: false, starting: false, error: '当前浏览器不支持摄像头访问，请使用 HTTPS 或 localhost', size: null })
      return false
    }

    try {
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
        })
      } catch (error) {
        if (request !== generation.current) return false
        if (!(error instanceof Error) || !['OverconstrainedError', 'NotReadableError', 'AbortError'].includes(error.name)) throw error
        // 部分设备释放摄像头稍慢；放宽约束并重试一次。
        await new Promise((resolve) => window.setTimeout(resolve, 250))
        if (request !== generation.current) return false
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode }, audio: false })
      }
      if (request !== generation.current) {
        stream.getTracks().forEach((track) => track.stop())
        return false
      }
      streamRef.current = stream
      const video = videoRef.current
      if (!video) throw new Error('摄像头预览尚未就绪，请重新打开')
      video.muted = true
      video.playsInline = true

      // 先监听再绑定视频流，兼容已加载画面，避免漏掉 loadedmetadata。
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const events = ['loadeddata', 'canplay', 'playing', 'resize']
        const finish = (error?: unknown) => {
          if (settled) return
          settled = true
          window.clearTimeout(timeout)
          window.clearInterval(poll)
          events.forEach((event) => video.removeEventListener(event, ready))
          video.removeEventListener('error', failed)
          cancelPreview.current = null
          if (error) reject(error)
          else resolve()
        }
        const ready = () => {
          if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 && !video.paused) finish()
        }
        const failed = () => finish(new Error('摄像头画面加载失败，请重新打开'))
        const timeout = window.setTimeout(() => finish(new Error('摄像头画面加载超时，请重新打开')), 15000)
        const poll = window.setInterval(ready, 100)
        cancelPreview.current = () => finish(new DOMException('摄像头已关闭', 'AbortError'))
        events.forEach((event) => video.addEventListener(event, ready))
        video.addEventListener('error', failed)
        try {
          video.srcObject = stream
          Promise.resolve(video.play()).then(ready, finish)
          ready()
        } catch (error) {
          finish(error)
        }
      })
      if (request !== generation.current) return false
      stream.getVideoTracks().forEach((track) => {
        track.onended = () => {
          if (request !== generation.current) return
          stop()
          setState({ active: false, starting: false, error: '摄像头连接已中断，请重新打开', size: null })
        }
      })
      setState({ active: true, starting: false, error: null, size: { w: video.videoWidth, h: video.videoHeight } })
      return true
    } catch (error) {
      if (request !== generation.current) return false
      release()
      const messages: Record<string, string> = {
        NotAllowedError: '摄像头权限被拒绝，请在浏览器地址栏允许访问后重新打开',
        NotFoundError: '未找到摄像头，请连接设备后重新打开',
        NotReadableError: '摄像头被占用或暂时不可用，请关闭其他相机应用后重试',
      }
      const message = error instanceof Error ? messages[error.name] || error.message : ''
      setState({ active: false, starting: false, error: message || '无法打开摄像头', size: null })
      return false
    }
  }, [release, stop])

  /** 抓取当前帧为 JPEG dataURL；maxWidth 用于降采样减小上传体积。 */
  const capture = useCallback((quality = 0.82, maxWidth = 960): string | null => {
    const video = videoRef.current
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || video.paused) return null
    canvasRef.current ??= document.createElement('canvas')
    const canvas = canvasRef.current
    const scale = Math.min(1, maxWidth / video.videoWidth)
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    const context = canvas.getContext('2d')
    if (!context) return null
    try {
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/jpeg', quality)
    } catch {
      return null
    }
  }, [])

  useEffect(() => () => {
    generation.current += 1
    release()
  }, [release])

  return { videoRef, ...state, start, stop, capture }
}
