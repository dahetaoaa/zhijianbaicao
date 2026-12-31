import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, ScanFace } from 'lucide-react'
import { useCamera } from '@/hooks/useCamera'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { CaptureTarget } from './voiceEngine'

interface CaptureDialogProps {
  target: CaptureTarget
  hint: string
  onShot: (image: string) => boolean
  onClose: () => void
  pauseMic: () => void
  resumeMic: () => void
}

/** 固定两秒自动拍摄；回调变化、音量刷新均不得重新计时或打开摄像头。 */
export function CaptureDialog({ target, hint, onShot, onClose, pauseMic, resumeMic }: CaptureDialogProps) {
  const { videoRef, active, starting, error, start, stop, capture } = useCamera()
  const [countdown, setCountdown] = useState(2)
  const [shotError, setShotError] = useState<string | null>(null)
  const closed = useRef(false)
  const callbacks = useRef({ onShot, onClose, pauseMic, resumeMic })
  const timers = useRef<number[]>([])

  useEffect(() => {
    callbacks.current = { onShot, onClose, pauseMic, resumeMic }
  }, [onShot, onClose, pauseMic, resumeMic])

  const clearTimers = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer))
    timers.current = []
  }, [])

  useEffect(() => {
    closed.current = false
    callbacks.current.pauseMic()
    void start('user')
    return () => {
      closed.current = true
      clearTimers()
      stop()
      callbacks.current.resumeMic()
    }
  }, [start, stop, clearTimers])

  const shot = useCallback(() => {
    if (closed.current) return
    const image = capture(0.85, 900)
    clearTimers()
    if (!image) {
      setShotError('未能采集画面，请点击立即拍照重试')
      return
    }
    closed.current = true
    if (!callbacks.current.onShot(image)) {
      closed.current = false
      setShotError('照片上传失败，请点击立即拍照重试')
      return
    }
    stop()
  }, [capture, stop, clearTimers])

  const close = useCallback(() => {
    if (closed.current) return
    closed.current = true
    clearTimers()
    stop()
    callbacks.current.onClose()
  }, [stop, clearTimers])

  const retry = () => {
    clearTimers()
    closed.current = false
    setCountdown(2)
    setShotError(null)
    void start('user')
  }

  useEffect(() => {
    if (!active || closed.current) return
    timers.current = [
      window.setTimeout(() => setCountdown(1), 1000),
      window.setTimeout(() => {
        setCountdown(0)
        shot()
      }, 2000),
    ]
    return clearTimers
  }, [active, shot, clearTimers])

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent className="rounded-3xl" onPointerDownOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{target === 'face' ? '拍一张面部照片' : '拍一张舌象照片'}</DialogTitle>
          <DialogDescription>{hint || '请把舌头自然伸出，对准摄像头'}</DialogDescription>
        </DialogHeader>
        <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-ink">
          <video ref={videoRef} playsInline muted className={cn('h-full w-full object-cover -scale-x-100', !active && 'opacity-0')} />
          {active && (
            <>
              <div className="pointer-events-none absolute inset-0 grid place-items-center"><div className="h-[46%] w-[62%] rounded-[50%] border-2 border-dashed border-gold/80" /></div>
              <div role="status" className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-ink/60 px-3 py-1 text-xs text-paper">
                {shotError || (countdown > 0 ? `${countdown} 秒后自动拍摄` : '正在拍摄…')}
              </div>
            </>
          )}
          {!active && (
            <div className="absolute inset-0 grid place-items-center text-center text-paper">
              <div className="space-y-3 px-4">
                <ScanFace className="mx-auto size-8 opacity-70" />
                <p className="text-sm opacity-70">{error ?? '正在打开摄像头…'}</p>
                <Button variant="secondary" disabled={starting} onClick={retry}><Camera /> 重新打开</Button>
              </div>
            </div>
          )}
        </div>
        <div className="mt-1 flex gap-3">
          <Button className="flex-1" size="lg" disabled={!active} onClick={shot}><Camera /> 立即拍照</Button>
          <Button variant="ghost" size="lg" onClick={close}>跳过</Button>
        </div>
        <p className="text-center text-xs text-muted-foreground">照片不清晰也没关系，不影响继续问诊</p>
      </DialogContent>
    </Dialog>
  )
}
