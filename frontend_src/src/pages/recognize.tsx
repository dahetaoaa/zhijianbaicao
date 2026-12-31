import { useState, type CSSProperties } from 'react'
import {
  ArrowUpRight, Camera, CameraOff, Check, CircleDot, Flower2, GitBranch,
  Image as ImageIcon, Layers, Leaf, Pause, Play, ScanLine, Sprout, Wheat,
} from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/common/page-header'
import { PageTransition } from '@/components/common/motion'
import { entryPath } from '@/components/common/entity'
import { useCamera } from '@/hooks/useCamera'
import { useElementSize } from '@/hooks/useElementSize'
import {
  useRecognitionStream,
  type RecognitionDetection,
  type RecognitionItem,
  type RecognitionMode,
} from '@/hooks/useRecognitionStream'
import './recognize.css'

const MODES = [
  { value: 'image', label: '图片识别', english: 'PLANT & PARTS', icon: ImageIcon,
    description: '从一张图，认识一株植物', hint: '对准植物图片，让图片中的主体尽量充满画面。',
    empty: '等待植物图片', detail: '识别植物名称，同时辨识画面中的花、叶、根等部位。' },
  { value: 'herb', label: '药材识别', english: 'HERBAL MATERIALS', icon: Wheat,
    description: '看见每一味本草', hint: '将药材摊开，避免相互遮挡，名称会显示在右侧。',
    empty: '等待药材进入画面', detail: '自动列出检出的药材，图库中有对应图片时一并展示。' },
] as const
const PART_ICONS: Record<string, typeof Leaf> = {
  LEAF: Leaf, ROOT: Sprout, FLOWER: Flower2, SEED: CircleDot,
  FRUIT: CircleDot, PROCESSED: Layers, STEM: GitBranch,
}
function percent(value: number) { return `${(value * 100).toFixed(1)}%` }

export default function RecognizePage() {
  const [mode, setMode] = useState<RecognitionMode>('image')
  const [paused, setPaused] = useState(false)
  const camera = useCamera()
  const stream = useRecognitionStream(camera.capture, camera.active && !paused, mode)
  const current = MODES.find((item) => item.value === mode)!
  const items = stream.result?.items ?? []
  const detections = stream.result?.detections ?? []
  const frameSize = stream.result?.frame_size ?? camera.size
  const status = !camera.active ? (camera.starting ? '正在连接' : '尚未开启')
    : stream.hidden ? '后台已暂停' : paused ? '识别已暂停' : stream.error ? '正在重试' : '自动识别中'
  const running = camera.active && !paused && !stream.hidden
  const emptyTitle = stream.result && items.length === 0
    ? (mode === 'herb' ? '当前画面未检出药材' : '当前画面未识别到植物') : current.empty

  return (
    <PageTransition>
      <div className="recognition-page mx-auto max-w-7xl px-4 py-8 md:px-6 md:py-10">
        <PageHeader eyebrow="识药" title="药材识别" description="对准植物图片或药材，识别结果自动呈现。"
          actions={<span className="recognition-frequency"><span /> 每 0.5 秒自动采样</span>} />
        <div className="recognition-modes" role="group" aria-label="识别模式">
          {MODES.map(({ value, label, english, icon: Icon }, index) => (
            <button key={value} type="button" className={`recognition-mode ${mode === value ? 'selected' : ''}`}
              aria-pressed={mode === value} onClick={() => { setMode(value); setPaused(false) }}>
              <span className="mode-icon"><Icon size={22} strokeWidth={1.6} /></span>
              <span className="mode-text"><strong>{label}</strong><small>{english}</small></span>
              <span className="mode-number">0{index + 1}</span>
            </button>
          ))}
        </div>
        <div className="recognition-workspace" data-mode={mode}>
          <section className="camera-card" aria-label="摄像头画面">
            <div className="camera-heading">
              <div><Camera size={16} /><span>实时画面</span></div>
              <span className={`camera-status ${running ? 'active' : ''}`}><i />{status}</span>
            </div>
            <div className="camera-view">
              <video ref={camera.videoRef} autoPlay playsInline muted className={camera.active ? '' : 'camera-hidden'} />
              {camera.active && mode === 'herb' && (
                <HerbBoxOverlay detections={detections} frameSize={frameSize} />
              )}
              {!camera.active && <div className="camera-welcome">
                <div className="welcome-orbit"><Leaf size={46} strokeWidth={1} /><span /></div>
                <span className="welcome-eyebrow">草木有名 · 镜头可识</span>
                <h2>{current.description}</h2>
                <p>{camera.error || '开启摄像头后，将自动持续识别，无需拍照。'}</p>
                <Button size="lg" disabled={camera.starting} onClick={() => { setPaused(false); void camera.start('environment') }}>
                  <Camera />{camera.starting ? '正在打开摄像头…' : '开启摄像头'}
                </Button>
              </div>}
              {camera.active && <div className="camera-caption"><span>{current.label}</span><p>{current.hint}</p></div>}
            </div>
            <div className="camera-controls">
              <div className="flex items-center gap-2">
                {camera.active ? <>
                  <Button variant="soft" size="sm" onClick={() => setPaused((value) => !value)}>
                    {paused ? <Play /> : <Pause />}{paused ? '继续识别' : '暂停识别'}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={camera.stop}><CameraOff />关闭</Button>
                </> : <span className="camera-guidance">光线均匀 · 主体清晰 · 避免遮挡</span>}
              </div>
              <span className="frame-counter">{stream.frames.toString().padStart(2, '0')} <span>次更新</span></span>
            </div>
            {(camera.error || stream.error) && <p className="recognition-error" role="alert">
              {camera.error || `${stream.error}。将自动重试${stream.result ? '，当前显示上次结果' : ''}。`}
            </p>}
          </section>
          <aside className="recognition-results" aria-label="识别结果">
            <div className="results-heading">
              <div><span className="eyebrow">RECOGNITION</span><h2>{paused || !camera.active ? '识别结果' : '当前识别'}</h2></div>
              <span className="results-total">{items.length ? `${items.length} ${mode === 'herb' ? '味药材' : '种植物'}` : '等待识别'}</span>
            </div>
            {items.length === 0 ? <div className="recognition-empty">
              <ScanLine size={40} strokeWidth={1.1} /><h3>{emptyTitle}</h3><p>{current.detail}</p>
              <div className="empty-hint"><span />{current.hint}</div>
            </div> : mode === 'herb' ? <div className="herb-results">
              {items.map((item, index) => <HerbResult key={item.name} item={item} index={index} />)}
            </div> : <PlantResult item={items[0]} mode={mode} />}
          </aside>
        </div>
      </div>
    </PageTransition>
  )
}

function PlantResult({ item, mode }: { item: RecognitionItem; mode: RecognitionMode }) {
  const Icon = Leaf
  return <div className="plant-result">
    <div className="plant-title-row"><span className="plant-seal"><Icon size={28} strokeWidth={1.4} /></span>
      <span className="confirmed-label"><Check size={13} />已识别</span></div>
    <div className="plant-name"><span className="plant-subtitle">{item.category || '植物名称'}</span><h3>{item.name}</h3>
      {item.scientific_name && <p className="scientific-name">{item.scientific_name}</p>}
    </div>
    <div className="confidence-row"><span>识别置信度</span><strong>{percent(item.confidence)}</strong></div>
    <div className="confidence-track"><span style={{ width: `${item.confidence * 100}%` }} /></div>
    {mode === 'image' ? <div className="plant-parts">
      <div className="parts-heading"><h4>识别到的部位</h4><span>{item.parts.length} 个部位</span></div>
      {item.parts.length ? <div className="parts-list">{item.parts.map((part) => {
        const PartIcon = PART_ICONS[part.code] ?? Leaf
        return <div key={part.code} className="part-row"><span className="part-icon"><PartIcon size={20} strokeWidth={1.5} /></span>
          <strong>{part.name}</strong><span>{percent(part.confidence)}</span><Check size={14} /></div>
      })}</div> : <p className="parts-empty">当前图片尚未识别到明确部位，请调整距离或角度。</p>}
    </div> : null}
  </div>
}

function HerbResult({ item, index }: { item: RecognitionItem; index: number }) {
  const [failed, setFailed] = useState<string[]>([])
  const photo = item.images.find((src) => !failed.includes(src))
  return <article className={`herb-result ${photo ? 'has-photo' : ''}`}>
    {photo && <div className="herb-reference"><img src={photo} alt={`${item.name}图库参考图`}
      onError={() => setFailed((values) => [...values, photo])} /><span>图库参考</span></div>}
    <div className="herb-result-content"><span className="herb-index">{String(index + 1).padStart(2, '0')} / 已检出</span>
      <h3>{item.name}</h3><div className="herb-confidence"><Check size={12} /><span>{percent(item.confidence)}</span></div>
      <Link className="herb-detail-link" to={entryPath('herb', item.name)}>本草详情<ArrowUpRight size={13} /></Link>
    </div>
  </article>
}

const HERB_BOX_COLORS: Record<string, { stroke: string; fill: string }> = {
  白芍: { stroke: '#e8d8b0', fill: 'rgba(232, 216, 176, 0.12)' },
  甘草: { stroke: '#f2c166', fill: 'rgba(242, 193, 102, 0.12)' },
  枸杞: { stroke: '#f07167', fill: 'rgba(240, 113, 103, 0.12)' },
  黄芪: { stroke: '#a3d977', fill: 'rgba(163, 217, 119, 0.12)' },
  熟地黄: { stroke: '#6ee7b7', fill: 'rgba(110, 231, 183, 0.12)' },
}
const DEFAULT_BOX_COLOR = { stroke: '#6ee7b7', fill: 'rgba(110, 231, 183, 0.12)' }

function HerbBoxOverlay({
  detections,
  frameSize,
}: {
  detections: RecognitionDetection[]
  frameSize: { w: number; h: number } | null
}) {
  const { ref, width, height } = useElementSize<HTMLDivElement>()
  const canProject = width > 0 && height > 0 && !!frameSize && frameSize.w > 0 && frameSize.h > 0 && detections.length > 0

  let s = 1
  let ox = 0
  let oy = 0
  if (canProject && frameSize) {
    // Matches <video> object-fit: contain in .camera-view
    s = Math.min(width / frameSize.w, height / frameSize.h)
    ox = (width - frameSize.w * s) / 2
    oy = (height - frameSize.h * s) / 2
  }

  return (
    <div ref={ref} className="herb-box-overlay" aria-hidden>
      {canProject && detections.map((det, index) => {
        const [bx, by, bw, bh] = det.bbox
        if (!Number.isFinite(bw) || !Number.isFinite(bh) || bw <= 0 || bh <= 0) return null
        const left = bx * s + ox
        const top = by * s + oy
        const boxW = bw * s
        const boxH = bh * s
        const palette = HERB_BOX_COLORS[det.name] ?? DEFAULT_BOX_COLOR
        const labelInside = top < 28
        const alignRight = left > width - 110
        const style = {
          left: `${left}px`,
          top: `${top}px`,
          width: `${boxW}px`,
          height: `${boxH}px`,
          '--box-stroke': palette.stroke,
          '--box-fill': palette.fill,
        } as CSSProperties

        return (
          <div key={`${det.name}-${index}`} className="herb-box" style={style}>
            <div className={`herb-box-label ${labelInside ? 'inside' : ''} ${alignRight ? 'align-right' : ''}`}>
              <span>{det.name}</span>
              <small>{Math.round(det.confidence * 100)}%</small>
            </div>
          </div>
        )
      })}
    </div>
  )
}
