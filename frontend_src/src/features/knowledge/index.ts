import { useQuery } from '@tanstack/react-query'
import { knowledgeApi } from '@/api'
import type { DiseaseEntry, FormulaEntry, HerbEntry, KnowledgeEntry, KnowledgeKind, KnowledgeRaw } from '@/api/types'

/** 药材功效分类规则（按功效文本关键词，顺序即优先级） */
const HERB_CATEGORIES: [string, string[]][] = [
  ['解表药', ['解表', '发汗', '散风', '疏风']],
  ['清热药', ['清热', '解毒', '泻火', '凉血']],
  ['泻下药', ['泻下', '通便', '润肠']],
  ['祛风湿药', ['祛风湿', '风湿', '通络', '强筋骨']],
  ['化湿利水药', ['化湿', '利湿', '利水', '渗湿', '利尿']],
  ['温里药', ['温中', '散寒', '温里', '回阳']],
  ['理气药', ['理气', '行气', '疏肝']],
  ['消食药', ['消食', '健胃', '化积']],
  ['止血药', ['止血', '收敛']],
  ['活血化瘀药', ['活血', '化瘀', '祛瘀', '调经']],
  ['化痰止咳药', ['化痰', '止咳', '平喘', '润肺']],
  ['安神药', ['安神', '宁心', '镇静']],
  ['平肝息风药', ['平肝', '息风', '潜阳', '明目']],
  ['补虚药', ['补气', '补血', '补阴', '补阳', '滋阴', '益气', '养血', '补肾', '健脾']],
  ['收涩药', ['固涩', '涩肠', '敛汗', '固精']],
]
const FORMULA_CATEGORIES: [string, string[]][] = [
  ['解表剂', ['解表', '发散']],
  ['清热剂', ['清热', '解毒', '泻火']],
  ['和解剂', ['和解', '少阳']],
  ['泻下剂', ['泻下', '通便']],
  ['温里剂', ['温里', '散寒', '回阳']],
  ['补益剂', ['补', '虚']],
  ['固涩剂', ['固涩']],
  ['安神剂', ['安神', '镇静']],
  ['理气剂', ['理气', '行气']],
  ['理血剂', ['活血', '止血', '化瘀']],
  ['祛湿剂', ['祛湿', '利湿', '化湿']],
  ['祛痰剂', ['祛痰', '化痰', '止咳']],
]
function categorize(text: string, rules: [string, string[]][]) {
  for (const [cat, kws] of rules) if (kws.some((k) => text.includes(k))) return cat
  return '其他'
}

export interface KnowledgeIndex {
  herbs: HerbEntry[]
  formulas: FormulaEntry[]
  diseases: DiseaseEntry[]
  herbMap: Map<string, HerbEntry>
  formulaMap: Map<string, FormulaEntry>
  diseaseMap: Map<string, DiseaseEntry>
  herbCategories: string[]
  formulaCategories: string[]
  search: (q: string, kind?: KnowledgeKind, limit?: number) => KnowledgeEntry[]
  get: (kind: KnowledgeKind, name: string) => KnowledgeEntry | undefined
  stats: { herbs: number; formulas: number; diseases: number; links: number }
}

export function buildIndex(raw: KnowledgeRaw): KnowledgeIndex {
  const herbNames = new Set([...Object.keys(raw.herb_functions), ...Object.keys(raw.herb_to_formulas)])
  const formulaNames = new Set([...Object.keys(raw.formula_functions), ...Object.keys(raw.formula_to_herbs)])
  Object.values(raw.disease_to_formulas).forEach((l) => l.forEach((f) => formulaNames.add(f)))

  const formulaDiseases = new Map<string, string[]>()
  for (const [d, fs] of Object.entries(raw.disease_to_formulas))
    for (const f of fs) formulaDiseases.set(f, [...(formulaDiseases.get(f) ?? []), d])

  const herbs: HerbEntry[] = [...herbNames].sort((a, b) => a.localeCompare(b, 'zh')).map((name) => {
    const fn = raw.herb_functions[name] ?? ''
    const img = raw.herb_to_img_info[name]
    return {
      kind: 'herb',
      name,
      function: fn,
      formulas: raw.herb_to_formulas[name] ?? [],
      images: img && img.dir ? img.files.map((f) => `/static/imgs/${img.dir}/${f}`) : [],
      category: categorize(fn, HERB_CATEGORIES),
    }
  })
  const formulas: FormulaEntry[] = [...formulaNames].sort((a, b) => a.localeCompare(b, 'zh')).map((name) => {
    const fn = raw.formula_functions[name] ?? ''
    return {
      kind: 'formula',
      name,
      function: fn,
      herbs: raw.formula_to_herbs[name] ?? [],
      diseases: formulaDiseases.get(name) ?? [],
      category: categorize(fn, FORMULA_CATEGORIES),
    }
  })
  const diseases: DiseaseEntry[] = Object.entries(raw.disease_to_formulas).map(([name, fs]) => {
    const d = raw.disease_detail?.[name] ?? {}
    return {
      kind: 'disease',
      name,
      formulas: fs,
      function: d.intro ?? '',
      symptoms: d.symptoms ?? '',
      causes: d.causes ?? '',
      types: d.types ?? '',
      care: d.care ?? '',
      note: d.note ?? '',
    }
  })

  const herbMap = new Map(herbs.map((h) => [h.name, h]))
  const formulaMap = new Map(formulas.map((f) => [f.name, f]))
  const diseaseMap = new Map(diseases.map((d) => [d.name, d]))

  const cats = (list: { category: string }[]) => {
    const c = new Map<string, number>()
    list.forEach((x) => c.set(x.category, (c.get(x.category) ?? 0) + 1))
    return [...c.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k)
  }

  const all: KnowledgeEntry[] = [...herbs, ...formulas, ...diseases]
  const search = (q: string, kind?: KnowledgeKind, limit = 60) => {
    const s = q.trim()
    const pool = kind ? all.filter((e) => e.kind === kind) : all
    if (!s) return pool.slice(0, limit)
    const starts: KnowledgeEntry[] = []
    const contains: KnowledgeEntry[] = []
    const inText: KnowledgeEntry[] = []
    for (const e of pool) {
      if (e.name.startsWith(s)) starts.push(e)
      else if (e.name.includes(s)) contains.push(e)
      else if ('function' in e && (e.function ?? '').includes(s)) inText.push(e)
      if (starts.length >= limit) break
    }
    return [...starts, ...contains, ...inText].slice(0, limit)
  }
  const get = (kind: KnowledgeKind, name: string): KnowledgeEntry | undefined =>
    kind === 'herb' ? herbMap.get(name) : kind === 'formula' ? formulaMap.get(name) : diseaseMap.get(name)

  const links = herbs.reduce((n, h) => n + h.formulas.length, 0) + diseases.reduce((n, d) => n + d.formulas.length, 0)
  return {
    herbs,
    formulas,
    diseases,
    herbMap,
    formulaMap,
    diseaseMap,
    herbCategories: cats(herbs),
    formulaCategories: cats(formulas),
    search,
    get,
    stats: { herbs: herbs.length, formulas: formulas.length, diseases: diseases.length, links },
  }
}

export function useKnowledge() {
  return useQuery({
    queryKey: ['knowledge'],
    queryFn: async () => buildIndex(await knowledgeApi.fetchKnowledge()),
    staleTime: Infinity,
    gcTime: Infinity,
  })
}

// ---------- 知识图谱 ----------
export interface GraphNode {
  id: string
  kind: KnowledgeKind
  name: string
  val: number
  depth: number
}
export interface GraphLink {
  source: string
  target: string
}
export interface GraphData {
  nodes: GraphNode[]
  links: GraphLink[]
}
export const nodeId = (kind: KnowledgeKind, name: string) => `${kind}:${name}`

/** 以某个实体为中心，向外展开两层，得到可视化用的子图 */
export function buildGraph(index: KnowledgeIndex, kind: KnowledgeKind, name: string, caps = { l1: 18, l2: 6 }): GraphData {
  const nodes = new Map<string, GraphNode>()
  const links: GraphLink[] = []
  const linkSet = new Set<string>()
  const add = (k: KnowledgeKind, n: string, depth: number, val: number) => {
    const id = nodeId(k, n)
    if (!nodes.has(id)) nodes.set(id, { id, kind: k, name: n, val, depth })
    return id
  }
  const link = (a: string, b: string) => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`
    if (linkSet.has(key)) return
    linkSet.add(key)
    links.push({ source: a, target: b })
  }

  const root = add(kind, name, 0, 14)
  if (kind === 'herb') {
    const h = index.herbMap.get(name)
    for (const f of (h?.formulas ?? []).slice(0, caps.l1)) {
      const fid = add('formula', f, 1, 6)
      link(root, fid)
      const fe = index.formulaMap.get(f)
      for (const hh of (fe?.herbs ?? []).filter((x) => x !== name).slice(0, caps.l2)) link(fid, add('herb', hh, 2, 3))
      for (const d of (fe?.diseases ?? []).slice(0, 3)) link(fid, add('disease', d, 2, 4))
    }
  } else if (kind === 'formula') {
    const f = index.formulaMap.get(name)
    for (const h of (f?.herbs ?? []).slice(0, caps.l1)) {
      const hid = add('herb', h, 1, 6)
      link(root, hid)
      const he = index.herbMap.get(h)
      for (const ff of (he?.formulas ?? []).filter((x) => x !== name).slice(0, Math.min(3, caps.l2))) link(hid, add('formula', ff, 2, 3))
    }
    for (const d of f?.diseases ?? []) link(root, add('disease', d, 1, 6))
  } else {
    const d = index.diseaseMap.get(name)
    for (const f of (d?.formulas ?? []).slice(0, caps.l1)) {
      const fid = add('formula', f, 1, 6)
      link(root, fid)
      const fe = index.formulaMap.get(f)
      for (const h of (fe?.herbs ?? []).slice(0, caps.l2)) link(fid, add('herb', h, 2, 3))
    }
  }
  return { nodes: [...nodes.values()], links }
}
