import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { motion } from 'motion/react'
import { toast } from 'sonner'
import { Camera, KeyRound, ScanFace, LogIn, Stethoscope, UserRound } from 'lucide-react'
import { config } from '@/config'
import { cn } from '@/lib/utils'
import { useAuth } from '@/stores/auth'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { PageTransition } from '@/components/common/motion'
import { Logo } from '@/components/common/logo'
import { useCamera } from '@/hooks/useCamera'
import { DoctorFaceLogin } from '@/features/auth/doctor-face-login'
import { Dialog, DialogContent } from '@/components/ui/dialog'

export default function LoginPage() {
  const { login, faceLogin, user } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const from = (loc.state as { from?: string } | null)?.from ?? '/'
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [doctorOpen, setDoctorOpen] = useState(false)
  const [tab, setTab] = useState('password')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (user) nav(from, { replace: true })
  }, [user, from, nav])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const u = await login(name.trim(), phone.trim())
      toast.success(`欢迎回来，${u.username}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '登录失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <PageTransition>
      <div className="mx-auto grid min-h-[calc(100dvh-8rem)] max-w-6xl items-center gap-10 px-4 py-10 md:grid-cols-2 md:px-6">
        <motion.div initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} className="hidden md:block">
          <Logo size={44} />
          <h1 className="mt-6 font-serif text-4xl font-semibold leading-tight text-ink">
            登录后，<br />问诊记录与健康档案会一直陪着你。
          </h1>
          <p className="mt-4 max-w-md text-ink-2">支持「姓名 + 手机号」与人脸识别两种方式,注册时填什么登录就填什么。人脸登录基于 ArcFace 人脸识别模型，需要先在个人中心绑定人脸，识别后自动进入你的诊室。</p>
          <ul className="mt-8 space-y-3 text-sm text-ink-2">
            {['预诊报告自动归档到「我的诊室」', '健康记录与趋势图表', '处方单与核验历史'].map((t) => (
              <li key={t} className="flex items-center gap-2.5">
                <span className="size-1.5 rounded-full bg-pine" /> {t}
              </li>
            ))}
          </ul>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mx-auto w-full max-w-md rounded-3xl border border-line bg-card p-7 shadow-lift md:p-9">
          <div className="mb-6 flex items-center gap-3 md:hidden">
            <Logo size={32} />
            <span className="font-serif text-xl font-semibold">智鉴百草</span>
          </div>
          <div className="mb-[18px]">
            <div className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground">选择登录身份</div>
            <div className="grid grid-cols-2 gap-2.5">
              <Button type="button" variant="outline" className="h-auto flex-col gap-0.5 rounded-xl border-gold/40 bg-gold/10 py-3 text-gold" onClick={() => setDoctorOpen(true)}>
                <span className="flex items-center gap-1.5"><Stethoscope /> 医生登录</span>
                <span className="text-[11px] font-normal opacity-75">人脸识别</span>
              </Button>
              <Button type="button" variant="outline" className="h-auto flex-col gap-0.5 rounded-xl border-pine/20 bg-pine-soft py-3 text-pine" onClick={() => {
                setTab('password')
                window.requestAnimationFrame(() => {
                  const input = document.getElementById('u')
                  input?.scrollIntoView({ block: 'center' })
                  input?.focus()
                })
              }}>
                <span className="flex items-center gap-1.5"><UserRound /> 患者登录</span>
                <span className="text-[11px] font-normal opacity-75">姓名手机号 / 人脸</span>
              </Button>
            </div>
            <div className="mt-4 mb-1 flex items-center gap-2.5 text-[11px] text-muted-foreground">
              <span className="h-px flex-1 bg-line" />或使用下方表单<span className="h-px flex-1 bg-line" />
            </div>
          </div>
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="w-full">
              <TabsTrigger value="password">
                <KeyRound /> 姓名手机号
              </TabsTrigger>
              <TabsTrigger value="face">
                <ScanFace /> 人脸识别
              </TabsTrigger>
            </TabsList>

            <TabsContent value="password">
              <form onSubmit={(e) => void submit(e)} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="u">姓名</Label>
                  <Input id="u" value={name} onChange={(e) => setName(e.target.value)} required placeholder="注册时的姓名" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="p">手机号</Label>
                  <Input id="p" type="tel" inputMode="numeric" maxLength={11} value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="注册时的手机号" />
                </div>
                <Button type="submit" className="w-full" size="lg" disabled={busy}>
                  <LogIn /> {busy ? '登录中…' : '登录'}
                </Button>
                {config.useMock && (
                  <div className="rounded-lg bg-gold-soft px-3 py-2 text-xs text-[oklch(0.45_0.1_80)]">
                    当前为本地演示环境，没有预置账号：请先到
                    <Link to="/register" className="mx-1 underline underline-offset-2">
                      注册
                    </Link>
                    一个账号再登录。
                  </div>
                )}
              </form>
            </TabsContent>

            <TabsContent value="face">
              <FaceLogin onLogin={faceLogin} />
            </TabsContent>
          </Tabs>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            还没有账号？{' '}
            <Link to="/register" className="font-medium text-pine underline-offset-4 hover:underline">
              立即注册
            </Link>
          </p>
        </motion.div>
      </div>
      <Dialog open={doctorOpen} onOpenChange={setDoctorOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <DoctorFaceLogin onClose={() => setDoctorOpen(false)} />
        </DialogContent>
      </Dialog>
    </PageTransition>
  )
}

function FaceLogin({ onLogin }: { onLogin: (dataUrl: string) => Promise<{ username: string }> }) {
  const { videoRef, active, error, start, stop, capture } = useCamera()
  const [busy, setBusy] = useState(false)

  const go = async () => {
    const frame = capture(0.9, 640)
    if (!frame) return
    setBusy(true)
    try {
      const u = await onLogin(frame)
      toast.success(`识别成功，欢迎 ${u.username}`)
      stop()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '人脸识别失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-ink">
        <video ref={videoRef} playsInline muted className={cn('h-full w-full object-cover -scale-x-100', !active && 'opacity-0')} />
        {active && (
          <>
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <motion.div
                className="h-[62%] w-[46%] rounded-[50%] border-2 border-dashed border-gold/80"
                animate={busy ? { scale: [1, 1.04, 1], opacity: [0.8, 1, 0.8] } : {}}
                transition={{ duration: 1.2, repeat: Infinity }}
              />
            </div>
            {busy && <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 animate-scan bg-gradient-to-b from-transparent via-gold/30 to-transparent" />}
          </>
        )}
        {!active && (
          <div className="absolute inset-0 grid place-items-center text-center text-paper">
            <div className="space-y-3">
              <ScanFace className="mx-auto size-8 opacity-70" />
              <p className="text-sm opacity-70">{error ?? '请将面部置于取景框中央'}</p>
              <Button variant="secondary" onClick={() => void start('user')}>
                <Camera /> 开启摄像头
              </Button>
            </div>
          </div>
        )}
      </div>
      <Button className="w-full" size="lg" onClick={() => void go()} disabled={!active || busy}>
        <ScanFace /> {busy ? '识别中…' : '开始识别'}
      </Button>
    </div>
  )
}
