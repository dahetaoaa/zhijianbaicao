import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/misc'
import type { VoiceEvent } from './voiceEngine'

/**
 * 第五轮开方进度条。
 *
 * 交互约定(用户要求):
 *  - 进度条 smooth 走 5 秒(rAF 逐帧推进,不是跳变)
 *  - 若 5 秒内处方已生成:先把进度条平滑拉满到 100%,停留片刻再关闭
 *  - 关闭后派发 aidoc-progress-closed,页面据此自动下滑到开出的方
 */
const DURATION = 5000      // 主进度时长
const CREEP_MAX = 97       // 5 秒走到 97%,剩下留白等事件
const FINISH_MS = 420      // 收到结果后补满到 100% 的用时
const HOLD_MS = 650        // 拉满后停留再关

function easeOut(t: number) {
  return 1 - Math.pow(1 - t, 3)
}

export function ReportProgress() {
  const [progress, setProgress] = useState<{ percent: number; label: string } | null>(null)
  const st = useRef({ start: 0, percent: 0, done: false, finishAt: 0, finishFrom: 0, closed: false })

  useEffect(() => {
    let raf = 0
    let hide = 0
    let creep = 0

    const frame = () => {
      const s = st.current
      if (s.done) {
        const t = Math.min(1, (performance.now() - s.finishAt) / FINISH_MS)
        s.percent = s.finishFrom + (100 - s.finishFrom) * easeOut(t)
      } else {
        const t = Math.min(1, (performance.now() - s.start) / DURATION)
        s.percent = CREEP_MAX * easeOut(t)
      }
      const value = Math.round(s.percent * 10) / 10
      setProgress((v) => (v ? { ...v, percent: value } : v))
      raf = window.requestAnimationFrame(frame)
    }
    const startLoop = () => {
      window.cancelAnimationFrame(raf)
      raf = window.requestAnimationFrame(frame)
    }
    const stopLoop = () => window.cancelAnimationFrame(raf)

    /** 关闭浮层:先停动画,派发"已关闭"通知(页面用来下滑到处方) */
    const close = (ms: number) => {
      window.clearTimeout(hide)
      hide = window.setTimeout(() => {
        stopLoop()
        window.clearInterval(creep)
        setProgress(null)
        if (!st.current.closed) {
          st.current.closed = true
          window.dispatchEvent(new CustomEvent('aidoc-progress-closed'))
        }
      }, ms)
    }

    const onEvent = (event: Event) => {
      const e = (event as CustomEvent<VoiceEvent>).detail
      if (e.type === 'progress') {
        window.clearTimeout(hide)
        const p = Math.max(0, Math.min(100, e.percent))
        if (!st.current.start) {
          // 首次进度:从 0 开始平滑走 5 秒
          st.current.start = performance.now()
          st.current.percent = p
          st.current.done = false
          setProgress({ percent: p, label: e.label || '正在为您辨证开方…' })
          startLoop()
          // 万一 5 秒后结果还没回来,继续极缓慢爬升(最多 99%),不假装完成
          window.clearInterval(creep)
          creep = window.setInterval(() => {
            if (st.current.done) return
            st.current.percent = Math.min(99, st.current.percent + 0.15)
          }, 400)
        } else if (!st.current.done) {
          // 后端陆续给的细粒度进度:只更新文案,不让百分比跳变
          setProgress((v) => (v ? { ...v, label: e.label || v.label } : v))
        }
        return
      }
      if (e.type === 'prescription' || e.type === 'report') {
        if (st.current.done) return
        // 处方已生成 -> 先平滑拉满,再关
        st.current.done = true
        st.current.finishAt = performance.now()
        st.current.finishFrom = st.current.percent
        window.clearInterval(creep)
        setProgress((v) => (v ? { ...v, label: '处方已生成' } : v))
        close(FINISH_MS + HOLD_MS)
        return
      }
      if (e.type === 'error') {
        setProgress((v) => (v ? { ...v, label: '生成失败，请重试' } : v))
        close(1500)
      } else if (e.type === 'state' && ['listening', 'idle', 'done'].includes(e.state)) {
        close(300)
      } else if (e.type === 'socket_close') {
        close(300)
      }
    }

    window.addEventListener('aidoc-ev', onEvent)
    return () => {
      window.removeEventListener('aidoc-ev', onEvent)
      stopLoop()
      window.clearTimeout(hide)
      window.clearInterval(creep)
    }
  }, [])

  return (
    <Dialog open={progress !== null}>
      <DialogContent data-aidoc-progress="1" className="sm:max-w-[440px]" showClose={false} onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="text-[17px]">正在为您辨证开方</DialogTitle>
          <DialogDescription className="sr-only">生成报告/处方</DialogDescription>
        </DialogHeader>
        <Progress value={progress?.percent ?? 0} aria-label="生成报告/处方" />
        <p role="status" className="min-h-[18px] text-[13px] text-muted-foreground">{progress?.label}</p>
      </DialogContent>
    </Dialog>
  )
}
