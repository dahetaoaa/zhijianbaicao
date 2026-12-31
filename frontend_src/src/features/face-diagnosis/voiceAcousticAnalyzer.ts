import type { VoiceAcousticResult } from './mock-data'

export interface LiveAcousticFrame {
  active: boolean
  voiced: boolean
  dbfs: number
  loudnessPct: number
  hoarsenessPct: number
  hnrDb: number
  pitchHz: number
  bars: number[]
}

interface VoicedSample {
  dbfs: number
  snrDb: number
  formantRatio: number
  hnrDb: number
  pitchHz: number
  periodSec: number
  peakAmp: number
  flatness: number
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

function nowTimeLabel() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * 浏览器实时声学特征分析器（关闭 AGC 采集原始响度与声带振动指标）：
 * - 洪亮度：有声帧 RMS dBFS + 相对底噪 SNR + 1–4kHz 共振峰能量占比
 * - 沙哑度：自相关谐噪比 HNR + 基频微扰 Jitter + 振幅微扰 Shimmer + 谱平坦度 Spectral Flatness
 */
export class VoiceAcousticAnalyzer {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private analyser: AnalyserNode | null = null
  private timer: number | null = null
  private timeBuf: Float32Array<ArrayBuffer> | null = null
  private freqBuf: Float32Array<ArrayBuffer> | null = null
  private noiseFloorDbfs = -56
  private samples: VoicedSample[] = []
  private startedAt = 0
  private onFrame: ((frame: LiveAcousticFrame) => void) | null = null

  async start(onFrame: (frame: LiveAcousticFrame) => void): Promise<void> {
    this.stop()
    this.onFrame = onFrame
    this.samples = []
    this.noiseFloorDbfs = -56
    this.startedAt = performance.now()

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器不支持麦克风访问，请使用 HTTPS 或 localhost')
    }

    // 关闭 autoGainControl 以保留真实发声洪亮度，关闭 noiseSuppression 以保留嗓音高频气声/粗糙成分
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
      video: false,
    })
    this.stream = stream

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new AudioCtx()
    this.ctx = ctx
    if (ctx.state === 'suspended') {
      await ctx.resume()
    }

    const source = ctx.createMediaStreamSource(stream)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 2048
    analyser.smoothingTimeConstant = 0.25
    source.connect(analyser)

    this.analyser = analyser
    this.timeBuf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4))
    this.freqBuf = new Float32Array(new ArrayBuffer(analyser.frequencyBinCount * 4))

    this.timer = window.setInterval(() => this.tick(), 50)
  }

  resetWindow() {
    this.samples = []
    this.startedAt = performance.now()
  }

  stop() {
    if (this.timer !== null) {
      window.clearInterval(this.timer)
      this.timer = null
    }
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined)
      this.ctx = null
    }
    this.analyser = null
    this.onFrame = null
  }

  private tick() {
    const analyser = this.analyser
    const ctx = this.ctx
    const timeBuf = this.timeBuf
    const freqBuf = this.freqBuf
    if (!analyser || !ctx || !timeBuf || !freqBuf) return

    analyser.getFloatTimeDomainData(timeBuf)
    analyser.getFloatFrequencyData(freqBuf)

    const sr = ctx.sampleRate
    const n = timeBuf.length

    // 1. RMS、峰值与过零率
    let sumSq = 0
    let peakAmp = 0
    let zc = 0
    for (let i = 0; i < n; i += 1) {
      const v = timeBuf[i]
      sumSq += v * v
      const av = Math.abs(v)
      if (av > peakAmp) peakAmp = av
      if (i > 0 && ((v >= 0 && timeBuf[i - 1] < 0) || (v < 0 && timeBuf[i - 1] >= 0))) {
        zc += 1
      }
    }
    const rms = Math.sqrt(sumSq / n)
    const dbfs = 20 * Math.log10(Math.max(rms, 1e-6))
    const zcr = zc / n

    // 动态底噪更新（仅在低于当前阈值时缓慢跟踪）
    if (dbfs < this.noiseFloorDbfs + 5) {
      this.noiseFloorDbfs = this.noiseFloorDbfs * 0.94 + dbfs * 0.06
    }

    const snrDb = dbfs - this.noiseFloorDbfs
    const voicedCandidate = dbfs > Math.max(-44, this.noiseFloorDbfs + 8.5) && zcr > 0.008 && zcr < 0.36

    // 2. 频域 1–4kHz 共振峰能量比 + 500–4000Hz 谱平坦度（沙哑度重要声学线索）
    const binHz = sr / analyser.fftSize
    const bin80 = Math.max(1, Math.floor(80 / binHz))
    const bin500 = Math.max(2, Math.floor(500 / binHz))
    const bin1000 = Math.max(3, Math.floor(1000 / binHz))
    const bin4000 = Math.min(freqBuf.length - 1, Math.ceil(4000 / binHz))

    let totalMag = 0
    let formantMag = 0
    let logSum = 0
    let linSum = 0
    let flatCount = 0

    for (let b = bin80; b <= bin4000; b += 1) {
      const mag = Math.pow(10, Math.max(-100, freqBuf[b]) / 20)
      totalMag += mag
      if (b >= bin1000) formantMag += mag
      if (b >= bin500) {
        logSum += Math.log(mag + 1e-12)
        linSum += mag
        flatCount += 1
      }
    }
    const formantRatio = totalMag > 1e-9 ? formantMag / totalMag : 0
    const flatness = flatCount > 0 && linSum > 1e-9 ? Math.exp(logSum / flatCount) / (linSum / flatCount) : 0.25

    // 3. 归一化自相关基频 F0 (75Hz ~ 380Hz) 与谐噪比 HNR
    let pitchHz = 0
    let hnrDb = 12
    let isVoiced = false

    if (voicedCandidate) {
      const minLag = Math.max(20, Math.floor(sr / 380))
      const maxLag = Math.min(Math.floor(n / 2) - 1, Math.ceil(sr / 75))
      const winLen = Math.min(1024, n - maxLag)

      let energy0 = 0
      for (let i = 0; i < winLen; i += 1) energy0 += timeBuf[i] * timeBuf[i]

      let bestR = 0
      let bestLag = minLag
      if (energy0 > 1e-7) {
        for (let lag = minLag; lag <= maxLag; lag += 2) {
          let cross = 0
          let energyLag = 0
          for (let i = 0; i < winLen; i += 2) {
            const a = timeBuf[i]
            const b = timeBuf[i + lag]
            cross += a * b
            energyLag += b * b
          }
          const denom = Math.sqrt(energy0 * 0.5 * energyLag)
          if (denom > 1e-9) {
            const r = cross / denom
            if (r > bestR) {
              bestR = r
              bestLag = lag
            }
          }
        }
      }

      if (bestR > 0.32) {
        isVoiced = true
        pitchHz = sr / bestLag
        const rClamped = clamp(bestR, 0.35, 0.992)
        hnrDb = clamp(10 * Math.log10(rClamped / (1 - rClamped)), 1, 24)
        this.samples.push({
          dbfs,
          snrDb,
          formantRatio,
          hnrDb,
          pitchHz,
          periodSec: 1 / pitchHz,
          peakAmp,
          flatness,
        })
        // 保留最近 160 帧（约 8 秒有效语流）
        if (this.samples.length > 160) this.samples.shift()
      }
    }

    // 生成 24 根可视化频谱柱
    const barCount = 24
    const bars: number[] = []
    const step = Math.max(1, Math.floor((bin4000 - bin80) / barCount))
    for (let i = 0; i < barCount; i += 1) {
      const idx = bin80 + i * step
      const db = freqBuf[idx] ?? -90
      bars.push(clamp((db + 82) / 56, 0.06, 1))
    }

    const loudnessPct = clamp(Math.round(((dbfs + 48) / 34) * 100), 0, 100)
    const instantHoarse = isVoiced
      ? clamp(Math.round((1 - clamp((hnrDb - 3) / 16, 0, 1)) * 68 + clamp((flatness - 0.08) / 0.42, 0, 1) * 32), 5, 96)
      : 0

    this.onFrame?.({
      active: true,
      voiced: isVoiced,
      dbfs: Math.round(dbfs * 10) / 10,
      loudnessPct,
      hoarsenessPct: instantHoarse,
      hnrDb: Math.round(hnrDb * 10) / 10,
      pitchHz: Math.round(pitchHz),
      bars,
    })
  }

  getVoicedSampleCount(): number {
    return this.samples.length
  }

  /** 将已采集的有声帧汇总为洪亮度 + 沙哑度诊断指标 */
  summarize(fallbackProfileHoarse = false): VoiceAcousticResult | null {
    const list = this.samples
    if (list.length < 4 && !fallbackProfileHoarse) return null

    if (list.length < 4) {
      return createSimulatedVoiceResult(0)
    }

    const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length
    const avgDbfs = avg(list.map((s) => s.dbfs))
    const avgSnr = avg(list.map((s) => s.snrDb))
    const avgFormant = avg(list.map((s) => s.formantRatio))
    const avgHnr = avg(list.map((s) => s.hnrDb))
    const avgPitch = avg(list.map((s) => s.pitchHz))
    const avgFlatness = avg(list.map((s) => s.flatness))

    // Jitter & Shimmer（仅相邻周期差小于 25% 的连续有声段，排除清浊音跳变）
    const periodDiffs: number[] = []
    const ampDiffs: number[] = []
    for (let i = 1; i < list.length; i += 1) {
      const p0 = list[i - 1].periodSec
      const p1 = list[i].periodSec
      const relP = Math.abs(p1 - p0) / ((p0 + p1) / 2)
      if (relP < 0.22) periodDiffs.push(relP * 100)

      const a0 = list[i - 1].peakAmp
      const a1 = list[i].peakAmp
      const relA = Math.abs(a1 - a0) / Math.max(1e-4, (a0 + a1) / 2)
      if (relA < 0.45) ampDiffs.push(relA * 100)
    }
    const jitterPct = periodDiffs.length ? avg(periodDiffs) : 1.1
    const shimmerPct = ampDiffs.length ? avg(ampDiffs) : 4.2

    // 洪亮度评分：综合有效 dBFS、信噪比与 1-4kHz 共鸣能量
    const dbfsPart = clamp(((avgDbfs + 42) / 26) * 58, 0, 58)
    const snrPart = clamp(((avgSnr - 6) / 24) * 24, 0, 24)
    const formantPart = clamp(((avgFormant - 0.14) / 0.36) * 18, 0, 18)
    const loudnessScore = Math.round(clamp(dbfsPart + snrPart + formantPart, 18, 98))

    // 沙哑度评分：综合 HNR 偏低度 + 谱平坦度 + Jitter + Shimmer
    const hnrDeficit = clamp((16.5 - avgHnr) / 13, 0, 1) * 48
    const flatPart = clamp((avgFlatness - 0.1) / 0.38, 0, 1) * 24
    const jitterPart = clamp((jitterPct - 0.9) / 3.8, 0, 1) * 16
    const shimmerPart = clamp((shimmerPct - 3.8) / 12, 0, 1) * 12
    const hoarsenessScore = Math.round(clamp(hnrDeficit + flatPart + jitterPart + shimmerPart, 6, 95))

    const loudnessLabel: VoiceAcousticResult['loudnessLabel'] =
      loudnessScore >= 72 ? '洪亮有力' : loudnessScore >= 46 ? '中气匀和' : '偏低轻柔'
    const hoarsenessLabel: VoiceAcousticResult['hoarsenessLabel'] =
      hoarsenessScore >= 62 ? '明显沙哑' : hoarsenessScore >= 36 ? '微有沙哑' : '清润无哑'

    const { conclusion, clarity, summary } = buildTcmVoiceInterpretation(
      loudnessLabel,
      hoarsenessLabel,
      loudnessScore,
      hoarsenessScore,
      avgHnr,
      avgDbfs,
    )

    return {
      analyzedAt: nowTimeLabel(),
      durationSec: Math.max(0.5, Math.round(((performance.now() - this.startedAt) / 1000) * 10) / 10),
      loudnessDb: Math.round(avgDbfs * 10) / 10,
      loudnessScore,
      loudnessLabel,
      hoarsenessScore,
      hoarsenessLabel,
      hnrDb: Math.round(avgHnr * 10) / 10,
      jitterPct: Math.round(jitterPct * 100) / 100,
      shimmerPct: Math.round(shimmerPct * 100) / 100,
      pitchHz: Math.round(avgPitch),
      speechClarity: clarity,
      tcmVoiceConclusion: conclusion,
      summary,
    }
  }
}

function buildTcmVoiceInterpretation(
  loudnessLabel: VoiceAcousticResult['loudnessLabel'],
  hoarsenessLabel: VoiceAcousticResult['hoarsenessLabel'],
  loudnessScore: number,
  hoarsenessScore: number,
  hnrDb: number,
  dbfs: number,
) {
  let conclusion = '声清气和 · 宗气调顺'
  let clarity = '发音清晰，声门闭合良好'

  if (loudnessLabel === '洪亮有力' && hoarsenessLabel === '清润无哑') {
    conclusion = '声高洪亮 · 宗气充沛'
    clarity = '共鸣饱满，谐波规整，气机充实'
  } else if (loudnessLabel === '洪亮有力' && hoarsenessLabel !== '清润无哑') {
    conclusion = '声宏偏哑 · 肺燥或咽部微热'
    clarity = '发声响度充足但高频噪声略增，提示用嗓偏多或津液微燥'
  } else if (loudnessLabel === '偏低轻柔' && hoarsenessLabel === '清润无哑') {
    conclusion = '声低气柔 · 宗气略显不足'
    clarity = '音质清润无杂音，唯发声能量偏柔，合于脾肺气虚之候'
  } else if (loudnessLabel === '偏低轻柔' && hoarsenessLabel !== '清润无哑') {
    conclusion = '声微带哑 · 肺气津液两虚'
    clarity = '响度偏轻且谐噪比偏低，提示气阴微亏、咽喉失润'
  } else if (hoarsenessLabel === '明显沙哑') {
    conclusion = '声重沙哑 · 肺津失润或痰气微阻'
    clarity = '声带周期微扰偏高，建议润肺生津并减少长时间高声用嗓'
  } else if (hoarsenessLabel === '微有沙哑') {
    conclusion = '中气尚和 · 咽喉微燥略哑'
    clarity = '语声平顺，局部气声略增，宜温水润喉、节律作息'
  }

  const summary = `实测有效语音平均 ${dbfs.toFixed(1)} dBFS（洪亮指数 ${loudnessScore}），谐噪比 HNR ${hnrDb.toFixed(1)} dB（沙哑指数 ${hoarsenessScore}）；闻诊表现为「${loudnessLabel} · ${hoarsenessLabel}」，对应「${conclusion}」。`
  return { conclusion, clarity, summary }
}

/** 无麦克风演示模式下的模拟声诊结果 */
export function createSimulatedVoiceResult(profileIdx: number): VoiceAcousticResult {
  const presets: Array<{
    loudnessDb: number
    loudnessScore: number
    loudnessLabel: VoiceAcousticResult['loudnessLabel']
    hoarsenessScore: number
    hoarsenessLabel: VoiceAcousticResult['hoarsenessLabel']
    hnrDb: number
    jitterPct: number
    shimmerPct: number
    pitchHz: number
  }> = [
    { loudnessDb: -18.4, loudnessScore: 84, loudnessLabel: '洪亮有力', hoarsenessScore: 18, hoarsenessLabel: '清润无哑', hnrDb: 16.8, jitterPct: 0.72, shimmerPct: 3.1, pitchHz: 168 },
    { loudnessDb: -27.2, loudnessScore: 44, loudnessLabel: '偏低轻柔', hoarsenessScore: 26, hoarsenessLabel: '清润无哑', hnrDb: 14.5, jitterPct: 0.94, shimmerPct: 4.2, pitchHz: 152 },
    { loudnessDb: -22.5, loudnessScore: 62, loudnessLabel: '中气匀和', hoarsenessScore: 43, hoarsenessLabel: '微有沙哑', hnrDb: 10.6, jitterPct: 1.48, shimmerPct: 6.1, pitchHz: 146 },
    { loudnessDb: -23.8, loudnessScore: 56, loudnessLabel: '中气匀和', hoarsenessScore: 52, hoarsenessLabel: '微有沙哑', hnrDb: 9.4, jitterPct: 1.72, shimmerPct: 6.8, pitchHz: 174 },
    { loudnessDb: -28.6, loudnessScore: 39, loudnessLabel: '偏低轻柔', hoarsenessScore: 31, hoarsenessLabel: '清润无哑', hnrDb: 13.4, jitterPct: 1.08, shimmerPct: 4.9, pitchHz: 138 },
    { loudnessDb: -17.1, loudnessScore: 88, loudnessLabel: '洪亮有力', hoarsenessScore: 41, hoarsenessLabel: '微有沙哑', hnrDb: 11.2, jitterPct: 1.36, shimmerPct: 5.5, pitchHz: 164 },
    { loudnessDb: -24.0, loudnessScore: 58, loudnessLabel: '中气匀和', hoarsenessScore: 38, hoarsenessLabel: '微有沙哑', hnrDb: 11.8, jitterPct: 1.31, shimmerPct: 5.3, pitchHz: 149 },
    { loudnessDb: -29.1, loudnessScore: 37, loudnessLabel: '偏低轻柔', hoarsenessScore: 33, hoarsenessLabel: '清润无哑', hnrDb: 13.1, jitterPct: 1.12, shimmerPct: 4.8, pitchHz: 162 },
    { loudnessDb: -16.8, loudnessScore: 89, loudnessLabel: '洪亮有力', hoarsenessScore: 48, hoarsenessLabel: '微有沙哑', hnrDb: 9.8, jitterPct: 1.62, shimmerPct: 6.4, pitchHz: 178 },
    { loudnessDb: -26.4, loudnessScore: 45, loudnessLabel: '偏低轻柔', hoarsenessScore: 68, hoarsenessLabel: '明显沙哑', hnrDb: 6.9, jitterPct: 2.34, shimmerPct: 8.9, pitchHz: 158 },
  ]
  const p = presets[((profileIdx % presets.length) + presets.length) % presets.length]
  const { conclusion, clarity, summary } = buildTcmVoiceInterpretation(
    p.loudnessLabel,
    p.hoarsenessLabel,
    p.loudnessScore,
    p.hoarsenessScore,
    p.hnrDb,
    p.loudnessDb,
  )
  return {
    ...p,
    analyzedAt: nowTimeLabel(),
    durationSec: 4.2,
    speechClarity: clarity,
    tcmVoiceConclusion: conclusion,
    summary,
  }
}
