import { http, HttpResponse, delay } from 'msw'
import { hash } from '@/lib/utils'
import type { DiagnosisReport, SaveReportPayload, User, UserProfile } from '@/api/types'
import { DEMO_HERBS, imageSize, loadKnowledge, rand, store } from './data'

// ---------- 会话 / 用户 ----------
// 不再内置演示账号：用户只能通过 /api/auth/register 注册后登录
function allUsers(): User[] {
  return store.get<User[]>('users', [])
}
function session(): User | null {
  return store.get<User | null>('session', null)
}
function requireSession() {
  const u = session()
  if (!u) return HttpResponse.json({ success: false, message: '未登录' }, { status: 401 })
  return u
}

// ---------- 识别 ----------
async function recognitionFor(seedStr: string) {
  const k = await loadKnowledge()
  const r = rand(hash(seedStr))
  const pool = DEMO_HERBS.filter((h) => k.herb_functions[h])
  const idx = Math.floor(r() * pool.length)
  const name = pool[idx]
  const second = pool[(idx + 3) % pool.length]
  const third = pool[(idx + 7) % pool.length]
  const top = 0.86 + r() * 0.11
  const rest = 1 - top
  const c2 = rest * (0.55 + r() * 0.2)
  return {
    class_name: name,
    confidence: top,
    function: k.herb_functions[name] ?? '功能信息暂未收录',
    formulas: (k.herb_to_formulas[name] ?? []).slice(0, 12),
    related_imgs: [],
    candidates: [
      { class_name: name, confidence: top },
      { class_name: second, confidence: c2 },
      { class_name: third, confidence: rest - c2 },
    ],
  }
}

// ---------- 药方核验：逐帧“找到”更多药材 ----------
const revealState = new Map<string, number>()

export const handlers = [
  http.get('/api/knowledge_base_data', async () => {
    await delay(300)
    const data = await loadKnowledge()
    return HttpResponse.json({ success: true, data })
  }),

  http.post('/api/classify_herb', async ({ request }) => {
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return HttpResponse.json({ error: '没有文件上传' })
    await delay(900 + Math.random() * 500)
    return HttpResponse.json(await recognitionFor(`${file.name}:${file.size}`))
  }),

  http.post('/api/classify_camera', async () => {
    await delay(500)
    // 每 4 秒换一个结果，模拟镜头前更换药材
    return HttpResponse.json(await recognitionFor(`cam:${Math.floor(Date.now() / 4000)}`))
  }),

  http.post('/api/detect_formula', async ({ request }) => {
    const body = (await request.json()) as { image: string; target_herbs?: string[] }
    const targets = body.target_herbs ?? []
    const { w, h } = await imageSize(body.image)
    await delay(250 + Math.random() * 200)

    const key = targets.join(',')
    const frame = (revealState.get(key) ?? 0) + 1
    revealState.set(key, frame)
    const revealed = Math.min(targets.length, Math.floor(frame / 2) + 1)

    const cols = Math.max(2, Math.ceil(Math.sqrt(targets.length)))
    const rows = Math.max(1, Math.ceil(targets.length / cols))
    const cellW = w / cols
    const cellH = h / rows
    const r = rand(hash(key) + Math.floor(Date.now() / 600))
    const detections = targets.slice(0, revealed).map((name, i) => {
      const cx = (i % cols) * cellW + cellW / 2 + (r() - 0.5) * cellW * 0.12
      const cy = Math.floor(i / cols) * cellH + cellH / 2 + (r() - 0.5) * cellH * 0.12
      const bw = cellW * (0.5 + r() * 0.15)
      const bh = cellH * (0.5 + r() * 0.15)
      return {
        class_name: name,
        confidence: 0.82 + r() * 0.16,
        bbox: [Math.max(0, cx - bw / 2), Math.max(0, cy - bh / 2), bw, bh] as [number, number, number, number],
      }
    })
    const detected = detections.map((d) => d.class_name)
    const missing = targets.filter((t) => !detected.includes(t))
    const voice_message = missing.length === 0 ? '药方无误，所有药材均已识别' : `缺少${missing.join(',')}。`
    return HttpResponse.json({ detections, missing, extra: [], voice_message })
  }),

  http.get('/api/formula/:name', async ({ params }) => {
    const k = await loadKnowledge()
    const name = decodeURIComponent(String(params.name))
    await delay(120)
    return HttpResponse.json({
      name,
      herbs: k.formula_to_herbs[name] ?? [],
      function: k.formula_functions[name] ?? '功能信息暂未收录',
    })
  }),

  http.post('/api/search_formulas', async ({ request }) => {
    const k = await loadKnowledge()
    const { disease } = (await request.json()) as { disease: string }
    const formulas = (k.disease_to_formulas[disease] ?? []).map((name) => ({
      name,
      function: k.formula_functions[name] ?? '功能信息暂未收录',
    }))
    return HttpResponse.json({ disease, formulas })
  }),

  http.get('/api/all_formulas', async () => {
    const k = await loadKnowledge()
    const names = new Set<string>(Object.keys(k.formula_to_herbs))
    Object.values(k.disease_to_formulas).forEach((l) => l.forEach((f) => names.add(f)))
    const formulas = [...names].sort().map((name) => ({ name, function: k.formula_functions[name] ?? '功能信息暂未收录' }))
    return HttpResponse.json({ formulas })
  }),

  // ---------- 鉴权 ----------
  http.post('/api/auth/login', async ({ request }) => {
    const body = (await request.json()) as { name: string; phone: string }
    await delay(500)
    const user = allUsers().find((u) => u.username === body.name?.trim() && u.phone === body.phone?.trim())
    if (!user) return HttpResponse.json({ success: false, message: '姓名或手机号不正确' }, { status: 401 })
    store.set('session', user)
    return HttpResponse.json({ success: true, user })
  }),
  http.post('/api/auth/register', async ({ request }) => {
    const body = (await request.json()) as { name: string; phone: string }
    const name = body.name?.trim()
    const phone = body.phone?.trim()
    await delay(500)
    if (!name || !phone) return HttpResponse.json({ success: false, message: '姓名和手机号不能为空' }, { status: 400 })
    if (!/^1\d{10}$/.test(phone)) return HttpResponse.json({ success: false, message: '手机号格式不正确' }, { status: 400 })
    const users = allUsers()
    if (users.some((u) => u.phone === phone)) return HttpResponse.json({ success: false, message: '该手机号已注册,请直接登录' }, { status: 409 })
    const user: User = { id: 100 + users.length, username: name, phone, email: '', age: '', height: '', weight: '', occupation: '' }
    store.set('users', [...users, user])
    store.set('session', user)
    return HttpResponse.json({ success: true, user })
  }),
  http.post('/api/auth/profile', async ({ request }) => {
    const user = requireSession()
    if (user instanceof Response) return user
    const profile = (await request.json()) as UserProfile
    const next = { ...user }
    for (const field of ['age', 'height', 'weight', 'occupation'] as const) {
      if (typeof profile[field] === 'string') next[field] = profile[field].trim()
    }
    store.set('users', allUsers().map((u) => u.id === user.id ? next : u))
    store.set('session', next)
    return HttpResponse.json({ success: true, user: next })
  }),
  http.get('/api/auth/me', async () => HttpResponse.json({ success: true, user: session() })),
  http.post('/api/auth/logout', async () => {
    store.del('session')
    return HttpResponse.json({ success: true })
  }),
  http.post('/api/face_login', async () => {
    await delay(600)
    // 没有内置演示用户，人脸登录需要真实后端的人脸库
    return HttpResponse.json({ success: false, message: '暂无可用的人脸账号，请使用姓名手机号登录或先注册' }, { status: 404 })
  }),

  // ---------- AI 问诊：本地 mock 不访问模型/医生服务器 ----------
  http.post('/api/ai_doctor/doctor/face_login', async () => {
    await delay(600)
    return HttpResponse.json({ success: true, doctor: { name: '孙医生', title: '主治中医师', department: '综合科', room: '8室' }, message: '人脸识别成功，欢迎登录' })
  }),
  http.get('/api/ai_doctor/engine', () => HttpResponse.json({ success: true, engine: store.get('engine', 'local') })),
  http.post('/api/ai_doctor/engine', async ({ request }) => {
    const { engine } = await request.json() as { engine: string }
    if (engine !== 'local' && engine !== 'api') return HttpResponse.json({ success: false, message: '未知引擎' }, { status: 400 })
    store.set('engine', engine)
    return HttpResponse.json({ success: true, engine })
  }),
  http.get('/api/ai_doctor/patients', () => HttpResponse.json({ patients: allUsers().map((u) => ({ id: u.id, name: u.username, email: u.email })) })),
  http.get('/api/ai_doctor/voice/config', () => HttpResponse.json({ sample_rate: 16000, silence_ms: 2000, rounds: 5 })),
  http.post('/api/ai_doctor/start', () => HttpResponse.json({ success: false, message: '本地演示环境不提供实时语音模型，请切换到剧本模式' }, { status: 503 })),

  // ---------- 预诊报告 ----------
  http.get('/api/get_reports', async () => {
    const u = requireSession()
    if (u instanceof Response) return u
    await delay(300)
    const base = (await (await fetch('/mock/reports.json')).json()) as DiagnosisReport[]
    const saved = store.get<DiagnosisReport[]>('reports', [])
    const reports = [...base, ...saved].filter((r) => r.patientInfo.name === u.username)
    return HttpResponse.json({ success: true, reports })
  }),
  http.get('/api/get_report/:id', async ({ params }) => {
    const u = requireSession()
    if (u instanceof Response) return u
    const id = Number(params.id)
    const base = (await (await fetch('/mock/reports.json')).json()) as DiagnosisReport[]
    const saved = store.get<DiagnosisReport[]>('reports', [])
    const report = [...base, ...saved].find((r) => r.id === id)
    if (!report) return HttpResponse.json({ success: false, message: '报告不存在' }, { status: 404 })
    return HttpResponse.json({ success: true, report })
  }),
  http.post('/api/save_report', async ({ request }) => {
    const u = requireSession()
    if (u instanceof Response) return u
    const body = (await request.json()) as SaveReportPayload
    const now = new Date()
    const report: DiagnosisReport = {
      id: Date.now(),
      timestamp: now.toISOString(),
      date: `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`,
      patientInfo: body.patientInfo,
      content: body.content,
      conversationHistory: body.conversationHistory,
    }
    const saved = store.get<DiagnosisReport[]>('reports', [])
    saved.push(report)
    store.set('reports', saved)
    await delay(400)
    return HttpResponse.json({ success: true, message: '报告保存成功', report_id: report.id })
  }),
]
