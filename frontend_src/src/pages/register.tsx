import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { motion } from 'motion/react'
import { toast } from 'sonner'
import { CircleCheck, SkipForward, UserPlus } from 'lucide-react'
import { useAuth } from '@/stores/auth'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PageTransition } from '@/components/common/motion'
import { Logo } from '@/components/common/logo'
import { FaceBindDialog } from '@/features/auth/face-bind-dialog'

export default function RegisterPage() {
  const register = useAuth((s) => s.register)
  const updateProfile = useAuth((s) => s.updateProfile)
  const nav = useNavigate()
  const [form, setForm] = useState({ name: '', phone: '' })
  const [busy, setBusy] = useState(false)
  const [faceOpen, setFaceOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [profile, setProfile] = useState({ age: '', height: '', weight: '', occupation: '' })
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const setField = (k: keyof typeof profile) => (e: React.ChangeEvent<HTMLInputElement>) => setProfile((f) => ({ ...f, [k]: e.target.value }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!/^1\d{10}$/.test(form.phone.trim())) return toast.error('请输入 11 位手机号')
    setBusy(true)
    try {
      const u = await register(form.name.trim(), form.phone.trim())
      toast.success(`注册成功，欢迎 ${u.username}`)
      // 新注册账号先弹出人脸绑定窗口（可点击「暂不绑定」跳过）
      setFaceOpen(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '注册失败')
    } finally {
      setBusy(false)
    }
  }

  const enter = () => {
    setProfileOpen(false)
    nav('/', { replace: true })
  }
  const saveProfile = async () => {
    setSaving(true)
    try {
      await updateProfile({
        age: profile.age.trim() || undefined,
        height: profile.height.trim() || undefined,
        weight: profile.weight.trim() || undefined,
        occupation: profile.occupation.trim() || undefined,
      })
      toast.success('资料已保存')
      enter()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <PageTransition>
      <div className="mx-auto grid min-h-[calc(100dvh-8rem)] max-w-md place-items-center px-4 py-10">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="w-full rounded-3xl border border-line bg-card p-7 shadow-lift md:p-9">
          <div className="flex items-center gap-3">
            <Logo size={32} />
            <div>
              <h1 className="font-serif text-2xl font-semibold text-ink">创建账号</h1>
              <p className="text-sm text-muted-foreground">姓名 + 手机号，无需密码</p>
            </div>
          </div>
          <form onSubmit={(e) => void submit(e)} className="mt-7 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="n">姓名</Label>
              <Input id="n" value={form.name} onChange={set('name')} required placeholder="请输入姓名" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ph">手机号</Label>
              <Input id="ph" type="tel" inputMode="numeric" maxLength={11} value={form.phone} onChange={set('phone')} required placeholder="11 位手机号" />
            </div>
            <Button type="submit" className="w-full" size="lg" disabled={busy}>
              <UserPlus /> {busy ? '注册中…' : '注册'}
            </Button>
          </form>
          <p className="mt-6 text-center text-sm text-muted-foreground">
            已有账号？{' '}
            <Link to="/login" className="font-medium text-pine underline-offset-4 hover:underline">去登录</Link>
          </p>
        </motion.div>
      </div>
      <FaceBindDialog
        open={faceOpen}
        onClose={() => {
          setFaceOpen(false)
          setProfileOpen(true)
        }}
      />
      <Dialog open={profileOpen}>
        <DialogContent className="rounded-3xl p-7 sm:max-w-md" showClose={false} onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-full bg-pine-soft text-pine-3"><CircleCheck className="size-5" /></span>
            <DialogHeader>
              <DialogTitle>注册成功！</DialogTitle>
              <DialogDescription>完善资料，方便后续问诊（可跳过）</DialogDescription>
            </DialogHeader>
          </div>
          <div className="mt-2 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="age">年龄</Label><Input id="age" inputMode="numeric" value={profile.age} onChange={setField('age')} /></div>
            <div className="space-y-2"><Label htmlFor="ht">身高 (cm)</Label><Input id="ht" inputMode="decimal" value={profile.height} onChange={setField('height')} /></div>
            <div className="space-y-2"><Label htmlFor="wt">体重 (kg)</Label><Input id="wt" inputMode="decimal" value={profile.weight} onChange={setField('weight')} /></div>
            <div className="space-y-2"><Label htmlFor="occ">职业</Label><Input id="occ" value={profile.occupation} onChange={setField('occupation')} /></div>
          </div>
          <div className="mt-2 flex gap-3">
            <Button className="flex-1" size="lg" onClick={() => void saveProfile()} disabled={saving}>{saving ? '保存中…' : '保存并进入'}</Button>
            <Button variant="ghost" size="lg" onClick={enter} disabled={saving}><SkipForward /> 跳过</Button>
          </div>
        </DialogContent>
      </Dialog>
    </PageTransition>
  )
}
