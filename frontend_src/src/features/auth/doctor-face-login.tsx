import { useEffect, useRef, useState } from 'react'
import { Camera } from 'lucide-react'
import { authApi } from '@/api'
import { useCamera } from '@/hooks/useCamera'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

/** 医生人脸登录在页内完成，成功后进入独立的医生工作台。 */
export function DoctorFaceLogin({ onClose }: { onClose: () => void }) {
  const { videoRef, active, starting, error, start, stop, capture } = useCamera()
  const [photo, setPhoto] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [success, setSuccess] = useState(false)
  const alive = useRef(false)
  const redirect = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    alive.current = true
    void start('user')
    return () => {
      alive.current = false
      stop()
      if (redirect.current !== null) window.clearTimeout(redirect.current)
    }
  }, [start, stop])

  const recognize = async () => {
    if (busy || success) return
    // 识别失败仍保留照片，可直接重试请求，而不是对已关闭的视频取帧。
    const image = photo ?? capture(0.85, 1280)
    if (!image) return
    setPhoto(image)
    stop()
    setBusy(true)
    setMessage('人脸识别中…')
    try {
      const result = await authApi.doctorFaceLogin(image)
      if (!alive.current) return
      const doctor = result.doctor ?? {}
      setSuccess(true)
      setMessage(`识别成功，欢迎 ${doctor.name || '医生'} · ${doctor.department || ''}${doctor.room || ''}，正在进入医生工作台…`)
      redirect.current = window.setTimeout(() => { window.location.href = '/doctor/' }, 700)
    } catch (err) {
      if (alive.current) setMessage(`识别失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-[17px]">医生登录 · 人脸识别</DialogTitle>
        <DialogDescription className="text-xs">请将面部对准摄像头，点击「拍照识别」完成登录。</DialogDescription>
      </DialogHeader>
      <div className="relative flex min-h-[190px] items-center justify-center overflow-hidden rounded-xl bg-ink text-sm text-paper/60">
        <video ref={videoRef} autoPlay playsInline muted className={`max-h-[300px] w-full object-cover ${photo || !active ? 'hidden' : ''}`} />
        {photo && <img src={photo} alt="待识别的医生照片" className="max-h-[300px] w-full object-cover" />}
        {!photo && !active && <span className="absolute">{error ? '摄像头打开失败' : '正在打开摄像头…'}</span>}
      </div>
      <p role="status" className={`min-h-[18px] text-[13px] ${success ? 'text-pine' : 'text-muted-foreground'}`}>
        {error ? `无法访问摄像头：${error}（请允许摄像头权限）` : message}
      </p>
      <div className="flex gap-2.5">
        {error && !photo ? (
          <Button className="flex-1" disabled={starting} onClick={() => void start('user')}><Camera /> 重新打开</Button>
        ) : (
          <Button className="flex-1 bg-gold text-white hover:bg-gold/90" disabled={(!active && !photo) || busy || success} onClick={() => void recognize()}>
            <Camera /> {busy ? '识别中…' : '拍照识别'}
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>取消</Button>
      </div>
    </>
  )
}
