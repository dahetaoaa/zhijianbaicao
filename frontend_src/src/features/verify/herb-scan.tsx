import { useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { formulasApi } from '@/api'

/** 每味药的估算用量：10 g × 识别置信度（演示用的粗略估算） */
const GRAMS_PER_HERB = 10

interface ScanRow {
  name: string
  grams: number
}

type ScanState =
  | { status: 'closed' }
  | { status: 'no-camera' }
  | { status: 'loading' }
  | { status: 'empty' }
  | { status: 'error'; message: string }
  | { status: 'done'; rows: ScanRow[] }

/** 「识别桌上药材」：不指定方剂，抓一帧识别画面里有哪些药材，并给出估算用量 */
export function useHerbScan(capture: () => string | null) {
  const [state, setState] = useState<ScanState>({ status: 'closed' })

  const scan = useCallback(async () => {
    const frame = capture()
    if (!frame) return setState({ status: 'no-camera' })
    setState({ status: 'loading' })
    try {
      const { detections } = await formulasApi.checkFormulaFrame(frame, [])
      const rows = toRows(detections)
      setState(rows.length ? { status: 'done', rows } : { status: 'empty' })
    } catch (e) {
      setState({ status: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  }, [capture])

  const close = useCallback(() => setState({ status: 'closed' }), [])

  return { state, scan, close }
}

/** 同一味药可能有多个框，取置信度最高的那个 */
function toRows(detections: { name: string; confidence: number }[]): ScanRow[] {
  const best = new Map<string, number>()
  for (const d of detections) best.set(d.name, Math.max(best.get(d.name) ?? 0, d.confidence || 0))
  return [...best.entries()].sort((a, b) => b[1] - a[1]).map(([name, conf]) => ({ name, grams: GRAMS_PER_HERB * conf }))
}

const g1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1)

/** 挂到 body 上：页面转场容器带 transform，fixed 定位和层级会被它困住 */
export function HerbScanPanel({ state, onClose }: { state: ScanState; onClose: () => void }) {
  return createPortal(
    <AnimatePresence>
      {state.status !== 'closed' && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.25 }}
          className="fixed bottom-[22px] right-[18px] z-50 max-h-[58vh] w-[300px] overflow-auto rounded-2xl border border-[oklch(0.55_0.06_165/0.35)] bg-[oklch(0.22_0.02_170/0.97)] px-4 py-3.5 text-sm leading-relaxed text-[#eef5f2] shadow-[0_18px_48px_rgba(0,0,0,.38)] backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold tracking-[.2px]">识别桌上药材</div>
            <button type="button" onClick={onClose} className="cursor-pointer px-1 py-0.5 text-xs opacity-55 hover:opacity-90">
              关闭
            </button>
          </div>
          <ScanBody state={state} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

function ScanBody({ state }: { state: ScanState }) {
  switch (state.status) {
    case 'no-camera':
      return <p className="mt-2 opacity-80">请先点「开始核验」开启摄像头,再把桌面上的药材摊开、正对镜头。</p>
    case 'loading':
      return <p className="mt-2 opacity-80">正在识别…</p>
    case 'empty':
      return (
        <p className="mt-2 opacity-80">
          没有识别到药材。
          <br />
          请把药材摊开、不要重叠,正对镜头再试一次。
        </p>
      )
    case 'error':
      return <p className="mt-2 text-[#ffb4a8]">识别失败:{state.message}</p>
    case 'done':
      return <ScanResult rows={state.rows} />
    default:
      return null
  }
}

function ScanResult({ rows }: { rows: ScanRow[] }) {
  const total = rows.reduce((s, r) => s + r.grams, 0)
  return (
    <>
      <div className="mt-2.5 flex items-baseline gap-1.5">
        <span className="text-[28px] font-bold leading-none text-[#8fe3c2]">{rows.length}</span>
        <span className="opacity-80">味药材</span>
      </div>
      <ul className="mt-2.5">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center justify-between border-b border-dashed border-white/10 py-1.5">
            <span>{r.name}</span>
            <span className="font-semibold tabular-nums text-[#8fe3c2]">约 {g1(r.grams)} g</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs opacity-60">合计约 {g1(total)} g（AI 估算用量,仅供参考）</p>
    </>
  )
}
