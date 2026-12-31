import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Camera, ScanFace, ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useAuth } from '@/stores/auth'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useCamera } from '@/hooks/useCamera'

/**
 * ArcFace 人脸绑定弹窗：
 *  - 注册成功后自动弹出，用户可点击「暂不绑定」跳过；
 *  - 个人中心也可打开，用于绑定 / 重新绑定。
 */
export function FaceBindDialog({
  open,
  onClose,
}: {
  open: boolean
  /** bound=true 表示绑定成功；false 表示用户选择不绑定/关闭 */
  onClose: (bound: boolean) => void
}) {
  const bindFace = useAuth((s) => s.bindFace)
  const { videoRef, active, error, start, stop, capture } = useCamera()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) stop()
  }, [open, stop])

  const skip = () => {
    stop()
    onClose(false)
  }

  const bind = async () => {
    const frame = capture(0.9, 640)
    if (!frame) {
      toast.error('未获取到画面，请重试')
      return
    }
    setBusy(true)
    try {
      await bindFace(frame)
      toast.success('人脸绑定成功，下次可直接刷脸登录')
      stop()
      onClose(true)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '人脸绑定失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) skip() }}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-pine" /> 绑定人脸识别
          </DialogTitle>
          <DialogDescription>
            绑定后可使用人脸直接登录（ArcFace 人脸识别）。也可以先跳过，之后在「个人中心」随时绑定。
          </DialogDescription>
        </DialogHeader>

        <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-ink">
          <video ref={videoRef} playsInline muted className={cn('h-full w-full object-cover -scale-x-100', !active && 'opacity-0')} />
          {active && !busy && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <div className="h-[62%] w-[46%] rounded-[50%] border-2 border-dashed border-gold/80" />
            </div>
          )}
          {busy && <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 animate-scan bg-gradient-to-b from-transparent via-gold/30 to-transparent" />}
          {!active && (
            <div className="absolute inset-0 grid place-items-center text-center text-paper">
              <div className="space-y-3">
                <ScanFace className="mx-auto size-8 opacity-70" />
                <p className="px-4 text-sm opacity-70">{error ?? '请将面部置于取景框中央，光线充足、正对镜头'}</p>
                <Button variant="secondary" onClick={() => void start('user')}>
                  <Camera /> 开启摄像头
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="flex gap-3">
          <Button variant="outline" className="flex-1" onClick={skip} disabled={busy}>暂不绑定</Button>
          <Button className="flex-1" onClick={() => void bind()} disabled={!active || busy}>
            <ScanFace /> {busy ? '识别中…' : '绑定人脸'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
