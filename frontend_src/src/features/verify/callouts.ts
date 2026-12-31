/**
 * 药方核验画面标注：把 YOLO 检测框换成「中心点 + 引线 + 名称」的标注。
 * 三步：同名就近合并 → 跨帧追踪（稳定 id、短暂漏检保留）→ 引线避让布局。
 * 全部是纯函数/纯数据，渲染见 callout-overlay.tsx。
 */
import type { Detection } from '@/api/types'
import { boxIoU } from './detection-stabilizer'

export interface Pt {
  x: number
  y: number
}
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface HerbCluster {
  name: string
  /** 中心点（送检帧像素坐标） */
  cx: number
  cy: number
  /** 合并后的外接框 */
  box: Rect
  confidence: number
}

// ---------------------------------------------------------------- 合并

/** 同名且相近（外扩 25% 后相交，或中心距小于画幅 12%）的检测框合并为一个标注点 */
export function mergeDetections(dets: Detection[], frameW: number): HerbCluster[] {
  const parent = dets.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const near = (a: Detection, b: Detection) => {
    const [ax, ay, aw, ah] = a.bbox
    const [bx, by, bw, bh] = b.bbox
    const pa = Math.max(aw, ah) * 0.25
    const pb = Math.max(bw, bh) * 0.25
    const intersect = ax - pa < bx + bw + pb && bx - pb < ax + aw + pa && ay - pa < by + bh + pb && by - pb < ay + ah + pa
    const dist = Math.hypot(ax + aw / 2 - (bx + bw / 2), ay + ah / 2 - (by + bh / 2))
    return intersect || dist < frameW * 0.12
  }
  for (let i = 0; i < dets.length; i++)
    for (let j = i + 1; j < dets.length; j++) if (dets[i].name === dets[j].name && near(dets[i], dets[j])) parent[find(j)] = find(i)

  const groups = new Map<number, Detection[]>()
  dets.forEach((d, i) => {
    const r = find(i)
    groups.set(r, [...(groups.get(r) ?? []), d])
  })

  return [...groups.values()].map((g) => {
    let wsum = 0, cx = 0, cy = 0, x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, conf = 0
    for (const d of g) {
      const [x, y, w, h] = d.bbox
      // 按 置信度 × 面积 加权：主堆决定落点，旁边零星的小块只做轻微修正
      const wt = Math.max(d.confidence, 0.05) * Math.max(w * h, 1)
      wsum += wt
      cx += (x + w / 2) * wt
      cy += (y + h / 2) * wt
      x1 = Math.min(x1, x)
      y1 = Math.min(y1, y)
      x2 = Math.max(x2, x + w)
      y2 = Math.max(y2, y + h)
      conf = Math.max(conf, d.confidence)
    }
    return { name: g[0].name, cx: cx / wsum, cy: cy / wsum, box: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }, confidence: conf }
  })
}

// ---------------------------------------------------------------- 追踪

export interface Track extends HerbCluster {
  id: number
  /** 连续漏检帧数，0 表示本帧检出 */
  missed: number
}

/** 漏检超过这么多帧才移除标注，避免单帧漏检造成闪烁 */
export const TRACK_GRACE = 2

/** 跨帧追踪：同名 + 最近距离贪心匹配，保证标注 id 稳定、动画连续 */
export class CalloutTracker {
  private tracks: Track[] = []
  private nextId = 1

  clear() {
    this.tracks = []
  }

  update(clusters: HerbCluster[], frameW: number): Track[] {
    const pairs: { t: number; c: number; d: number }[] = []
    this.tracks.forEach((t, ti) =>
      clusters.forEach((c, ci) => {
        if (t.name !== c.name) return
        const d = Math.hypot(t.cx - c.cx, t.cy - c.cy)
        if (d < Math.max(frameW * 0.22, Math.max(t.box.w, t.box.h))) pairs.push({ t: ti, c: ci, d })
      }),
    )
    pairs.sort((a, b) => a.d - b.d)

    const usedT = new Set<number>()
    const usedC = new Set<number>()
    const next: Track[] = []
    for (const p of pairs) {
      if (usedT.has(p.t) || usedC.has(p.c)) continue
      usedT.add(p.t)
      usedC.add(p.c)
      next.push({ ...clusters[p.c], id: this.tracks[p.t].id, missed: 0 })
    }
    clusters.forEach((c, ci) => {
      if (!usedC.has(ci)) next.push({ ...c, id: this.nextId++, missed: 0 })
    })
    this.tracks.forEach((t, ti) => {
      if (usedT.has(ti) || t.missed + 1 > TRACK_GRACE) return
      // 附近已有同名标注时直接让位，避免同一味药出现两条引线
      const dup = next.some((n) =>
        (n.name === t.name && Math.hypot(n.cx - t.cx, n.cy - t.cy) < frameW * 0.22) ||
        boxIoU([n.box.x, n.box.y, n.box.w, n.box.h], [t.box.x, t.box.y, t.box.w, t.box.h]) > 0.5,
      )
      if (!dup) next.push({ ...t, missed: t.missed + 1 })
    })

    this.tracks = next
    return next
  }
}

// ---------------------------------------------------------------- 布局

export interface CalloutInput {
  id: number
  anchor: Pt
  /** 药材外接框（屏幕坐标），标签尽量不压住药材本身 */
  box: Rect
  /** 标签宽度 */
  width: number
}

export interface Placement {
  id: number
  anchor: Pt
  /** 引线折点，也是下划线靠近锚点的一端 */
  elbow: Pt
  /** 标签块，底边即下划线 */
  label: Rect
  /** 标签在折点哪一侧：1 右、-1 左 */
  side: 1 | -1
  candidate: number
}

export interface LayoutOptions {
  bounds: Rect
  labelH: number
  /** 标签块之间保持的最小间隙 */
  gap: number
  /** 引线基础长度 */
  base: number
  /** 需要避开的区域（如角标） */
  obstacles?: Rect[]
  /** 上一次的候选位，用于防抖 */
  prev?: Map<number, number>
}

interface Candidate {
  sx: 1 | -1
  sy: 1 | -1
  angle: number
  len: number
  /** 与方向无关的偏好代价 */
  bias: number
}

const ANGLES = [50, 32, 68]
const LENS = [1, 1.5, 2.1]
const CANDIDATES: Candidate[] = []
for (const sy of [-1, 1] as const)
  for (const sx of [-1, 1] as const)
    ANGLES.forEach((angle, ai) =>
      LENS.forEach((len, li) => CANDIDATES.push({ sx, sy, angle, len, bias: (sy > 0 ? 6 : 0) + ai * 2 + li * 4 })),
    )

const inflate = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + m * 2, h: r.h + m * 2 })
function overlap(a: Rect, b: Rect) {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return ox > 0 && oy > 0 ? ox * oy : 0
}
function outside(r: Rect, b: Rect) {
  return r.w * r.h - overlap(r, b)
}
function segsCross(p1: Pt, p2: Pt, p3: Pt, p4: Pt) {
  const d = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4)
  return d1 * d2 < 0 && d3 * d4 < 0
}
function segHitsRect(a: Pt, b: Pt, r: Rect) {
  const inside = (p: Pt) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h
  if (inside(a) || inside(b)) return true
  const c = [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ]
  return c.some((p, i) => segsCross(a, b, p, c[(i + 1) % 4]))
}

function geometry(inp: CalloutInput, c: Candidate, o: LayoutOptions) {
  const rad = (c.angle * Math.PI) / 180
  const L = o.base * c.len
  const elbow = { x: inp.anchor.x + c.sx * L * Math.cos(rad), y: inp.anchor.y + c.sy * L * Math.sin(rad) }
  const label = { x: c.sx > 0 ? elbow.x : elbow.x - inp.width, y: elbow.y - o.labelH, w: inp.width, h: o.labelH }
  return { elbow, label }
}

/**
 * 候选位 + 坐标下降的引线避让：每个标签在 24 个候选位（上下左右 × 角度 × 长度）里挑代价最小的，
 * 代价综合出界、标签互压、压住锚点/引线/药材、交叉引线、偏好与防抖；
 * 选定后再做一轮松弛，让相邻标签块之间保持一致的最小间隙。
 */
export function layoutCallouts(items: CalloutInput[], o: LayoutOptions): Placement[] {
  const n = items.length
  if (!n) return []
  const H = o.labelH
  const cx = o.bounds.x + o.bounds.w / 2
  const geo = items.map((it) => CANDIDATES.map((c) => geometry(it, c, o)))
  const choice: number[] = new Array(n).fill(-1)

  const cost = (i: number, ci: number) => {
    const it = items[i]
    const c = CANDIDATES[ci]
    const { elbow, label } = geo[i][ci]
    const area = label.w * label.h
    let s = c.bias
    s += (outside(inflate(label, 6), o.bounds) / area) * 400
    for (const ob of o.obstacles ?? []) s += (overlap(label, ob) / area) * 200
    if (Math.sign(it.anchor.x - cx) !== c.sx && Math.abs(it.anchor.x - cx) > o.bounds.w * 0.08) s += 3
    const prev = o.prev?.get(it.id)
    if (prev != null && prev !== ci) s += CANDIDATES[prev].sx === c.sx && CANDIDATES[prev].sy === c.sy ? 6 : 16

    for (let j = 0; j < n; j++) {
      s += (overlap(label, items[j].box) / area) * (j === i ? 14 : 22)
      if (j === i) continue
      const other = items[j]
      if (pointNear(other.anchor, label, 10)) s += 60
      if (segPointDist(it.anchor, elbow, other.anchor) < 14) s += 30
      const cj = choice[j]
      if (cj < 0) continue
      const g = geo[j][cj]
      s += (overlap(inflate(label, o.gap / 2), inflate(g.label, o.gap / 2)) / (H * H)) * 80
      if (segHitsRect(other.anchor, g.elbow, label)) s += 40
      if (segHitsRect(it.anchor, elbow, g.label)) s += 40
      if (segsCross(it.anchor, elbow, other.anchor, g.elbow)) s += 25
    }
    return s
  }

  // 初始化：沿用上次的位置，新标注按自上而下顺序贪心放置
  const order = items.map((_, i) => i).sort((a, b) => items[a].anchor.y - items[b].anchor.y)
  for (const i of order) {
    const prev = o.prev?.get(items[i].id)
    if (prev != null) choice[i] = prev
  }
  for (const i of order) if (choice[i] < 0) choice[i] = argmin(i)
  for (let pass = 0; pass < 4; pass++) {
    let changed = false
    for (const i of order) {
      const best = argmin(i)
      if (best !== choice[i]) {
        choice[i] = best
        changed = true
      }
    }
    if (!changed) break
  }

  function argmin(i: number) {
    let best = 0, bestS = Infinity
    for (let ci = 0; ci < CANDIDATES.length; ci++) {
      const s = cost(i, ci)
      if (s < bestS) {
        bestS = s
        best = ci
      }
    }
    return best
  }

  // 松弛：把间隙不足的标签块互相推开，并约束在画面内、且不越过锚点
  const rects = items.map((_, i) => ({ ...geo[i][choice[i]].label }))
  const clamp = (i: number) => {
    const r = rects[i]
    const c = CANDIDATES[choice[i]]
    const a = items[i].anchor
    if (c.sx > 0) r.x = Math.max(r.x, a.x + 6)
    else r.x = Math.min(r.x, a.x - 6 - r.w)
    if (c.sy < 0) r.y = Math.min(r.y, a.y - 8 - r.h)
    else r.y = Math.max(r.y, a.y + 8 - r.h)
    const b = inflate(o.bounds, -6)
    r.x = Math.min(Math.max(r.x, b.x), b.x + b.w - r.w)
    r.y = Math.min(Math.max(r.y, b.y), b.y + b.h - r.h)
  }
  for (let iter = 0; iter < 24; iter++) {
    let moved = false
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const a = inflate(rects[i], o.gap / 2)
        const b = inflate(rects[j], o.gap / 2)
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        if (ox <= 0 || oy <= 0) continue
        moved = true
        // 优先上下错开，纵向挪动对引线形态影响最小
        if (oy <= ox * 1.5) {
          const dir = rects[i].y + rects[i].h / 2 <= rects[j].y + rects[j].h / 2 ? -1 : 1
          rects[i].y += (dir * oy) / 2
          rects[j].y -= (dir * oy) / 2
        } else {
          const dir = rects[i].x + rects[i].w / 2 <= rects[j].x + rects[j].w / 2 ? -1 : 1
          rects[i].x += (dir * ox) / 2
          rects[j].x -= (dir * ox) / 2
        }
        clamp(i)
        clamp(j)
      }
    // 标签块不能盖住别的中心点
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        if (i === j) continue
        const a = items[j].anchor
        const r = inflate(rects[i], 10)
        if (!(a.x > r.x && a.x < r.x + r.w && a.y > r.y && a.y < r.y + r.h)) continue
        moved = true
        const up = r.y + r.h - a.y, down = a.y - r.y, left = r.x + r.w - a.x, right = a.x - r.x
        const m = Math.min(up, down, left * 1.5, right * 1.5)
        if (m === up) rects[i].y -= up
        else if (m === down) rects[i].y += down
        else if (m === left * 1.5) rects[i].x -= left
        else rects[i].x += right
        clamp(i)
      }
    if (!moved) break
  }

  return items.map((it, i) => {
    const c = CANDIDATES[choice[i]]
    const r = rects[i]
    return {
      id: it.id,
      anchor: it.anchor,
      elbow: { x: c.sx > 0 ? r.x : r.x + r.w, y: r.y + r.h },
      label: r,
      side: c.sx,
      candidate: choice[i],
    }
  })
}

function segPointDist(a: Pt, b: Pt, p: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y
  const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(a.x + dx * k - p.x, a.y + dy * k - p.y)
}

function pointNear(p: Pt, r: Rect, m: number) {
  return p.x > r.x - m && p.x < r.x + r.w + m && p.y > r.y - m && p.y < r.y + r.h + m
}
