import * as ort from 'onnxruntime-web/wasm'

export type FaceTrackingStatus =
  | 'loading'
  | 'error'
  | 'no_face'
  | 'out_of_bounds'
  | 'too_small'
  | 'too_large'
  | 'aligned'

export interface NormalizedBox {
  /** 归一化视口坐标 [0..1]（已考虑 object-fit: cover 与镜像） */
  x1: number
  y1: number
  x2: number
  y2: number
  confidence: number
}

export interface FaceTrackingResult {
  status: FaceTrackingStatus
  hint: string
  box: NormalizedBox | null
  inferenceMs: number
}

const MODEL_URL = '/models/yolo11n-face.onnx'
const INPUT_SIZE = 320
const CONF_THRESHOLD = 0.4

let sessionPromise: Promise<ort.InferenceSession> | null = null
let offscreenCanvas: HTMLCanvasElement | null = null
let inputBuffer: Float32Array | null = null

export function ensureYoloFaceModel(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    ort.env.wasm.wasmPaths = '/ort/'
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    sessionPromise = ort.InferenceSession.create(MODEL_URL, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    }).catch((err) => {
      sessionPromise = null
      throw err
    })
  }
  return sessionPromise
}

/**
 * 计算居中引导椭圆在当前视口中的归一化包围框 [0..1]。
 * SVG viewBox 为 320x400 (aspect = 0.8)，preserveAspectRatio="xMidYMid meet"。
 * 面部引导椭圆大约占据 SVG 区域 x:[78..242], y:[56..326]。
 */
function getGuideRect(viewAspect: number): { gx1: number; gy1: number; gx2: number; gy2: number } {
  const svgAspect = 320 / 400
  let svgW = 1
  let svgH = 1
  let offsetX = 0
  let offsetY = 0
  if (viewAspect >= svgAspect) {
    svgW = svgAspect / viewAspect
    offsetX = (1 - svgW) / 2
  } else {
    svgH = viewAspect / svgAspect
    offsetY = (1 - svgH) / 2
  }
  return {
    gx1: offsetX + (74 / 320) * svgW,
    gx2: offsetX + (246 / 320) * svgW,
    gy1: offsetY + (52 / 400) * svgH,
    gy2: offsetY + (332 / 400) * svgH,
  }
}

function evaluateAlignment(
  box: NormalizedBox | null,
  viewAspect: number,
  mode: 'face' | 'tongue',
): { status: FaceTrackingStatus; hint: string } {
  if (!box) {
    return {
      status: 'no_face',
      hint: '未检测到人脸，请正对镜头并移入引导框内',
    }
  }

  const guide = getGuideRect(viewAspect)
  const fcx = (box.x1 + box.x2) / 2
  const fcy = (box.y1 + box.y2) / 2
  const fw = box.x2 - box.x1
  const fh = box.y2 - box.y1

  // 允许轻微边缘裕度，避免过于敏感；一旦中心或主体移出引导框立即提示
  const marginX = (guide.gx2 - guide.gx1) * 0.14
  const marginY = (guide.gy2 - guide.gy1) * 0.12

  const outLeft = fcx < guide.gx1 + (guide.gx2 - guide.gx1) * 0.16 || box.x1 < guide.gx1 - marginX
  const outRight = fcx > guide.gx2 - (guide.gx2 - guide.gx1) * 0.16 || box.x2 > guide.gx2 + marginX
  const outTop = fcy < guide.gy1 + (guide.gy2 - guide.gy1) * 0.14 || box.y1 < guide.gy1 - marginY
  const outBottom = fcy > guide.gy2 - (guide.gy2 - guide.gy1) * 0.14 || box.y2 > guide.gy2 + marginY

  if (outLeft || outRight || outTop || outBottom) {
    const dirs: string[] = []
    if (outLeft && !outRight) dirs.push('偏左')
    if (outRight && !outLeft) dirs.push('偏右')
    if (outTop && !outBottom) dirs.push('偏上')
    if (outBottom && !outTop) dirs.push('偏下')
    const dirText = dirs.length ? `（${dirs.join('、')}）` : ''
    return {
      status: 'out_of_bounds',
      hint: `人脸已移出框外${dirText}，请移回引导框内`,
    }
  }

  if (fh < 0.22 || fw < 0.14) {
    return {
      status: 'too_small',
      hint: '距离镜头偏远，请适当靠近引导框',
    }
  }

  if (fh > 0.88 || fw > 0.78) {
    return {
      status: 'too_large',
      hint: '距离镜头过近，请略微后移',
    }
  }

  return {
    status: 'aligned',
    hint: mode === 'face' ? '人脸已居中对齐，即将自动拍照' : '位置已对齐，请自然伸舌，即将自动拍照',
  }
}

/**
 * 对当前 video 帧执行一次 YOLO11n-face 推理，返回视口归一化人脸框与越界状态。
 */
export async function detectFaceFromVideo(
  video: HTMLVideoElement,
  mirrored: boolean,
  mode: 'face' | 'tongue',
): Promise<FaceTrackingResult> {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0 || video.paused) {
    return { status: 'no_face', hint: '等待摄像头画面就绪', box: null, inferenceMs: 0 }
  }

  const session = await ensureYoloFaceModel()
  const vw = video.videoWidth
  const vh = video.videoHeight
  const viewW = video.clientWidth || vw
  const viewH = video.clientHeight || vh
  const viewAspect = viewW / viewH
  const videoAspect = vw / vh

  // 与 CSS object-fit: cover 完全一致地裁剪可见视口区域
  let sx = 0
  let sy = 0
  let sw = vw
  let sh = vh
  if (videoAspect > viewAspect) {
    sh = vh
    sw = vh * viewAspect
    sx = (vw - sw) / 2
  } else {
    sw = vw
    sh = vw / viewAspect
    sy = (vh - sh) / 2
  }

  // Letterbox 缩放到 320x320
  const scale = Math.min(INPUT_SIZE / sw, INPUT_SIZE / sh)
  const dw = Math.max(1, Math.round(sw * scale))
  const dh = Math.max(1, Math.round(sh * scale))
  const padX = Math.floor((INPUT_SIZE - dw) / 2)
  const padY = Math.floor((INPUT_SIZE - dh) / 2)

  offscreenCanvas ??= document.createElement('canvas')
  if (offscreenCanvas.width !== INPUT_SIZE || offscreenCanvas.height !== INPUT_SIZE) {
    offscreenCanvas.width = INPUT_SIZE
    offscreenCanvas.height = INPUT_SIZE
  }
  const ctx = offscreenCanvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    return { status: 'error', hint: '画布初始化失败', box: null, inferenceMs: 0 }
  }

  ctx.fillStyle = '#727272'
  ctx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE)
  ctx.drawImage(video, sx, sy, sw, sh, padX, padY, dw, dh)

  const imgData = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data
  const planeSize = INPUT_SIZE * INPUT_SIZE
  inputBuffer ??= new Float32Array(3 * planeSize)
  const buf = inputBuffer
  const inv255 = 1 / 255
  for (let i = 0, p = 0; i < planeSize; i += 1, p += 4) {
    buf[i] = imgData[p] * inv255
    buf[planeSize + i] = imgData[p + 1] * inv255
    buf[2 * planeSize + i] = imgData[p + 2] * inv255
  }

  const t0 = performance.now()
  const tensor = new ort.Tensor('float32', buf, [1, 3, INPUT_SIZE, INPUT_SIZE])
  const outputs = await session.run({ images: tensor })
  const inferenceMs = Math.round(performance.now() - t0)

  const outTensor = outputs.output0 ?? Object.values(outputs)[0]
  const data = outTensor.data as Float32Array
  const dims = outTensor.dims
  // yolo11n-face 输出形状: [1, 5, N] (cx, cy, w, h, conf)
  const numAnchors = dims[2] ?? Math.floor(data.length / 5)

  let bestScore = CONF_THRESHOLD
  let bestAreaWeighted = -1
  let bestIdx = -1

  for (let i = 0; i < numAnchors; i += 1) {
    const conf = data[4 * numAnchors + i]
    if (conf < CONF_THRESHOLD) continue
    const w = data[2 * numAnchors + i]
    const h = data[3 * numAnchors + i]
    // 兼顾置信度与前景主脸面积，避免误锁背景小脸
    const rank = conf * Math.sqrt(Math.max(1, w * h))
    if (rank > bestAreaWeighted) {
      bestAreaWeighted = rank
      bestScore = conf
      bestIdx = i
    }
  }

  let box: NormalizedBox | null = null
  if (bestIdx >= 0) {
    const cx = data[bestIdx]
    const cy = data[numAnchors + bestIdx]
    const w = data[2 * numAnchors + bestIdx]
    const h = data[3 * numAnchors + bestIdx]

    let x1 = (cx - w / 2 - padX) / dw
    let y1 = (cy - h / 2 - padY) / dh
    let x2 = (cx + w / 2 - padX) / dw
    let y2 = (cy + h / 2 - padY) / dh

    if (mirrored) {
      const mx1 = 1 - x2
      const mx2 = 1 - x1
      x1 = mx1
      x2 = mx2
    }

    box = {
      x1: Math.max(0, Math.min(1, x1)),
      y1: Math.max(0, Math.min(1, y1)),
      x2: Math.max(0, Math.min(1, x2)),
      y2: Math.max(0, Math.min(1, y2)),
      confidence: bestScore,
    }
  }

  const alignment = evaluateAlignment(box, viewAspect, mode)
  return {
    status: alignment.status,
    hint: alignment.hint,
    box,
    inferenceMs,
  }
}
