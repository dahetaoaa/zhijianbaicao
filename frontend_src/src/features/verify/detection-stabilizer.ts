import type { Detection } from '@/api/types'

type Box = Detection['bbox']
interface Evidence {
  box: Box
  accepted: Detection | null
  candidate: string
  streak: number
  missed: number
}

export function boxIoU(a: Box, b: Box): number {
  const intersection = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]))
  return intersection / Math.max(1e-9, a[2] * a[3] + b[2] * b[3] - intersection)
}

/** New names require two successive frames; switching a confirmed location requires three. */
export class DetectionStabilizer {
  private tracks: Evidence[] = []

  clear() {
    this.tracks = []
  }

  update(detections: Detection[], size: { w: number; h: number }): Detection[] {
    // Mirror the backend's conservative overlap suppression, including different classes.
    const candidates: Detection[] = []
    for (const d of [...detections].sort((a, b) => b.confidence - a.confidence)) {
      if (!Number.isFinite(d.confidence) || d.confidence < 0.45 || !d.bbox.every(Number.isFinite) || d.bbox[2] <= 0 || d.bbox[3] <= 0) continue
      if (candidates.every(other => boxIoU(d.bbox, other.bbox) <= 0.65)) candidates.push(d)
    }
    const boxes: Box[] = candidates.map(d => [d.bbox[0] / size.w, d.bbox[1] / size.h, d.bbox[2] / size.w, d.bbox[3] / size.h])
    const pairs: { t: number; d: number; score: number }[] = []
    this.tracks.forEach((track, t) => boxes.forEach((box, d) => {
      const overlap = boxIoU(track.box, box)
      const distance = Math.hypot(track.box[0] + track.box[2] / 2 - box[0] - box[2] / 2, track.box[1] + track.box[3] / 2 - box[1] - box[3] / 2)
      const limit = Math.max(0.035, Math.min(Math.hypot(track.box[2], track.box[3]), Math.hypot(box[2], box[3])) * 0.4)
      if (overlap >= 0.3 || distance < limit) pairs.push({ t, d, score: overlap - distance })
    }))
    pairs.sort((a, b) => b.score - a.score)
    const usedTracks = new Set<number>(), usedDetections = new Set<number>()
    const output: Detection[] = [], next: Evidence[] = []
    for (const pair of pairs) {
      if (usedTracks.has(pair.t) || usedDetections.has(pair.d)) continue
      usedTracks.add(pair.t); usedDetections.add(pair.d)
      const previous = this.tracks[pair.t], detection = candidates[pair.d]
      const streak = previous.candidate === detection.name ? previous.streak + 1 : 1
      let accepted = previous.accepted
      if (accepted?.name === detection.name || streak >= (accepted ? 3 : 2)) accepted = detection
      // During a brief class dispute, retain only the established name at this location.
      if (accepted) {
        accepted = { ...accepted, bbox: detection.bbox }
        output.push(accepted)
      }
      next.push({ box: boxes[pair.d], candidate: detection.name, streak, accepted, missed: 0 })
    }
    candidates.forEach((d, i) => {
      if (!usedDetections.has(i)) next.push({ box: boxes[i], candidate: d.name, streak: 1, accepted: null, missed: 0 })
    })
    this.tracks.forEach((track, i) => {
      if (!usedTracks.has(i) && track.missed < 2) next.push({ ...track, candidate: '', streak: 0, missed: track.missed + 1 })
    })
    this.tracks = next
    return output
  }
}
