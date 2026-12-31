import { useState } from 'react'
import { motion } from 'motion/react'
import { toast } from 'sonner'
import { ScanFace, ShieldCheck, ShieldOff, Unlink, UserRound } from 'lucide-react'
import { useAuth } from '@/stores/auth'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/common/page-header'
import { PageTransition } from '@/components/common/motion'
import { FaceBindDialog } from '@/features/auth/face-bind-dialog'

/** 个人中心：账号资料 + ArcFace 人脸绑定（未绑定可直接绑定） */
export default function ProfilePage() {
  const user = useAuth((s) => s.user)
  const unbindFace = useAuth((s) => s.unbindFace)
  const [bindOpen, setBindOpen] = useState(false)
  const [unbinding, setUnbinding] = useState(false)

  if (!user) return null
  const hasFace = Boolean(user.has_face)

  const unbind = async () => {
    setUnbinding(true)
    try {
      await unbindFace()
      toast.success('已解除人脸绑定')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '解除绑定失败')
    } finally {
      setUnbinding(false)
    }
  }

  const rows: [string, string][] = [
    ['姓名', user.username],
    ['手机号', user.phone || '未填写'],
    ['年龄', user.age || '未填写'],
    ['身高', user.height ? `${user.height} cm` : '未填写'],
    ['体重', user.weight ? `${user.weight} kg` : '未填写'],
    ['职业', user.occupation || '未填写'],
  ]

  return (
    <PageTransition>
      <div className="mx-auto max-w-3xl px-4 py-10 md:px-6">
        <PageHeader eyebrow="个人中心" title="我的账号" description="查看个人资料，管理人脸登录绑定。" />

        <div className="mt-8 grid gap-6">
          <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl border border-line bg-card p-6 shadow-paper">
            <div className="flex items-center gap-2 text-sm font-medium text-ink">
              <UserRound className="size-4 text-pine" /> 基本资料
            </div>
            <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {rows.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between border-b border-line/60 pb-2 text-sm">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          </motion.section>

          <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }} className="rounded-2xl border border-line bg-card p-6 shadow-paper">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-medium text-ink">
                <ScanFace className="size-4 text-pine" /> 人脸识别（ArcFace）
                {hasFace
                  ? <Badge variant="soft" className="gap-1"><ShieldCheck className="size-3" /> 已绑定</Badge>
                  : <Badge variant="secondary" className="gap-1"><ShieldOff className="size-3" /> 未绑定</Badge>}
              </div>
              <div className="flex gap-2">
                {hasFace && (
                  <Button variant="ghost" size="sm" onClick={() => void unbind()} disabled={unbinding}>
                    <Unlink /> {unbinding ? '处理中…' : '解除绑定'}
                  </Button>
                )}
                <Button size="sm" onClick={() => setBindOpen(true)}>
                  <ScanFace /> {hasFace ? '重新绑定' : '绑定人脸'}
                </Button>
              </div>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              {hasFace
                ? '当前账号已绑定人脸，可在登录页使用「人脸识别」直接登录。'
                : '尚未绑定人脸。点击「绑定人脸」拍摄一张正脸照片，绑定后即可刷脸登录。'}
            </p>
          </motion.section>
        </div>
      </div>

      <FaceBindDialog open={bindOpen} onClose={() => setBindOpen(false)} />
    </PageTransition>
  )
}
