import { useEffect, useState } from 'react'
import { toast } from 'sonner'

type Engine = 'local' | 'api'

/** 云端 API = 绿色 · 本地模型 = 蓝色（右下角极简小圆点，点击切换） */
const COLOR_API = '#16a34a'   // 云端(api) -> 绿
const COLOR_LOCAL = '#2563eb' // 本地(local) -> 蓝

export function EngineSwitch() {
  const [busy, setBusy] = useState(false)
  const [engine, setEngine] = useState<Engine>(() => {
    try { return localStorage.getItem('ad_engine') === 'api' ? 'api' : 'local' } catch { return 'local' }
  })

  useEffect(() => {
    let alive = true
    fetch('/api/ai_doctor/engine')
      .then((r) => r.ok ? r.json() : null)
      .then((data: { engine?: string } | null) => {
        if (alive && (data?.engine === 'api' || data?.engine === 'local')) setEngine(data.engine)
      })
      .catch(() => undefined)
    return () => { alive = false }
  }, [])

  const toggle = async () => {
    if (busy) return
    const next: Engine = engine === 'local' ? 'api' : 'local'
    setBusy(true)
    try {
      const response = await fetch('/api/ai_doctor/engine', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: next }), cache: 'no-store',
      })
      const data = await response.json().catch(() => null) as { success?: boolean; message?: string; detail?: { message?: string } } | null
      if (!response.ok || !data?.success) {
        toast.error(`切换失败：${data?.detail?.message || data?.message || `HTTP ${response.status}`}`)
        return
      }
      setEngine(next)
      try { localStorage.setItem('ad_engine', next) } catch { /* 存储不可用不影响切换 */ }
      toast.success(next === 'api' ? '已切到云端 API 链路' : '已切回本地模型链路')
    } catch (err) {
      toast.error(`切换失败：${err instanceof Error ? err.message : '网络错误'}`)
    } finally {
      setBusy(false)
    }
  }

  const isApi = engine === 'api'
  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy}
      title={busy ? '切换中…' : isApi ? '云端 API（绿）· 点击切到本地' : '本地模型（蓝）· 点击切到云端'}
      aria-label={isApi ? '当前云端 API，点击切到本地模型' : '当前本地模型，点击切到云端 API'}
      className="fixed right-4 bottom-4 z-50 size-3.5 rounded-full ring-2 ring-white/80 shadow-lift transition-transform hover:scale-125 focus-visible:outline-none focus-visible:ring-4 disabled:opacity-50 disabled:cursor-wait"
      style={{
        background: isApi ? COLOR_API : COLOR_LOCAL,
        animation: busy ? 'pulse 1s ease-in-out infinite' : undefined,
      }}
    />
  )
}
