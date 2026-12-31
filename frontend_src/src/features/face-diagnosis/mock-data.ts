export type DiagnosisStep = 'face' | 'tongue' | 'pulse' | 'voice' | 'report'

export type FaceZoneKey = 'forehead' | 'eyes' | 'nose' | 'cheeks' | 'lips'

export type PulseChannelKey = 'cun' | 'guan' | 'chi'

export type PalpationDepth = 'fu' | 'zhong' | 'chen'

export interface FaceZoneFinding {
  key: FaceZoneKey
  label: string
  organ: string
  status: string
  score: number
  summary: string
  /** SVG 归一化坐标 (viewBox 0 0 320 400) */
  cx: number
  cy: number
}

export interface FaceAnalysisResult {
  profileId: string
  profileIndex: number
  capturedAt: string
  snapshotUrl: string | null
  isDemo: boolean
  complexion: string
  complexionTone: 'pine' | 'gold' | 'cinnabar'
  spirit: string
  qiBloodScore: number
  glossScore: number
  zones: FaceZoneFinding[]
  summary: string
}

export interface TongueFeatureFlag {
  label: string
  detected: boolean
  level: string
}

export interface TongueZoneReading {
  region: '舌尖' | '舌中' | '舌边' | '舌根'
  organ: string
  state: string
}

export interface TongueAnalysisResult {
  profileId: string
  profileIndex: number
  capturedAt: string
  snapshotUrl: string | null
  isDemo: boolean
  tongueBody: string
  tongueColor: string
  coatingColor: string
  coatingThickness: string
  moisture: string
  tongueScore: number
  features: TongueFeatureFlag[]
  zones: TongueZoneReading[]
  summary: string
}

export interface PulseChannelData {
  key: PulseChannelKey
  name: '寸' | '关' | '尺'
  organ: string
  reading: string
  level: number
  /** 波形合成参数 */
  amplitude: number
  sharpness: number
  dicrotic: number
  phaseOffset: number
}

export interface PulseAnalysisResult {
  profileId: string
  profileIndex: number
  capturedAt: string
  isDemo: boolean
  bpm: number
  rhythm: string
  pulseType: string
  pulseTag: string
  strength: string
  depth: string
  palpationDepth: PalpationDepth
  channels: Record<PulseChannelKey, PulseChannelData>
  summary: string
}

export interface VoiceAcousticResult {
  analyzedAt: string
  durationSec: number
  loudnessDb: number
  loudnessScore: number
  loudnessLabel: '洪亮有力' | '中气匀和' | '偏低轻柔'
  hoarsenessScore: number
  hoarsenessLabel: '清润无哑' | '微有沙哑' | '明显沙哑'
  hnrDb: number
  jitterPct: number
  shimmerPct: number
  pitchHz: number
  speechClarity: string
  tcmVoiceConclusion: string
  summary: string
}

export interface IntegratedReport {
  profileIndex: number
  profileName: string
  generatedAt: string
  overallScore: number
  constitution: string
  syndrome: string
  syndromeTag: string
  radar: Array<{ name: string; value: number }>
  synthesis: string
  diet: Array<{ title: string; content: string }>
  lifestyle: Array<{ title: string; content: string }>
  herbs: Array<{ name: string; role: string }>
}

interface ClinicalProfile {
  id: string
  name: string
  face: Omit<FaceAnalysisResult, 'profileId' | 'profileIndex' | 'capturedAt' | 'snapshotUrl' | 'isDemo'>
  tongue: Omit<TongueAnalysisResult, 'profileId' | 'profileIndex' | 'capturedAt' | 'snapshotUrl' | 'isDemo'>
  pulse: Omit<PulseAnalysisResult, 'profileId' | 'profileIndex' | 'capturedAt' | 'isDemo' | 'palpationDepth'>
  report: Omit<IntegratedReport, 'generatedAt' | 'profileIndex' | 'profileName'>
}

export const PROFILES: ClinicalProfile[] = [
  {
    id: 'pinghe-tiaoda',
    name: '平和质',
    face: {
      complexion: '红黄隐隐 · 明润含蓄',
      complexionTone: 'pine',
      spirit: '得神 · 神气内守',
      qiBloodScore: 91,
      glossScore: 89,
      zones: [
        { key: 'forehead', label: '额部', organ: '心', status: '光洁润泽', score: 92, summary: '额际明亮清润，心血充沛', cx: 160, cy: 102 },
        { key: 'eyes', label: '眼周', organ: '肝', status: '清澈无滞', score: 90, summary: '目睛有神，肝血濡养得宜', cx: 160, cy: 158 },
        { key: 'nose', label: '准头', organ: '脾', status: '黄明润泽', score: 91, summary: '准头明润饱满，胃气充实', cx: 160, cy: 204 },
        { key: 'cheeks', label: '两颧', organ: '肺', status: '微红含蓄', score: 90, summary: '两颊红润匀和，肺卫固密', cx: 224, cy: 208 },
        { key: 'lips', label: '唇口', organ: '脾胃', status: '红润饱满', score: 92, summary: '唇色红润有泽，营血充盛', cx: 160, cy: 266 },
      ],
      summary: '面色红黄隐隐、明润含蓄，五官色泽匀称，神气充沛，乃气血调和之平和佳象。',
    },
    tongue: {
      tongueBody: '大小适中 · 柔软灵活',
      tongueColor: '淡红',
      coatingColor: '薄白',
      coatingThickness: '均匀润泽',
      moisture: '润泽适度',
      tongueScore: 91,
      features: [
        { label: '齿痕', detected: false, level: '无' },
        { label: '裂纹', detected: false, level: '无' },
        { label: '瘀点', detected: false, level: '无' },
        { label: '剥苔', detected: false, level: '无' },
      ],
      zones: [
        { region: '舌尖', organ: '心肺', state: '淡红荣润' },
        { region: '舌中', organ: '脾胃', state: '苔薄白而净' },
        { region: '舌边', organ: '肝胆', state: '边缘光洁匀齐' },
        { region: '舌根', organ: '肾', state: '根苔稳实' },
      ],
      summary: '淡红舌、薄白苔，不胖不瘦、润燥得宜，脏腑气血阴阳处于平衡状态。',
    },
    pulse: {
      bpm: 69,
      rhythm: '从容齐整',
      pulseType: '平缓脉',
      pulseTag: '平脉',
      strength: '不浮不沉 · 有胃有神',
      depth: '三部匀平',
      channels: {
        cun: { key: 'cun', name: '寸', organ: '心肺', reading: '柔和有力', level: 91, amplitude: 0.85, sharpness: 1.0, dicrotic: 0.36, phaseOffset: 0 },
        guan: { key: 'guan', name: '关', organ: '脾胃 · 肝胆', reading: '从容和缓', level: 92, amplitude: 0.9, sharpness: 1.02, dicrotic: 0.38, phaseOffset: 0.44 },
        chi: { key: 'chi', name: '尺', organ: '肾命', reading: '沉取有力有根', level: 90, amplitude: 0.82, sharpness: 0.96, dicrotic: 0.34, phaseOffset: 0.88 },
      },
      summary: '脉来不浮不沉、不快不慢，一息四至，尺部有根，合于「有胃、有神、有根」之平脉。',
    },
    report: {
      overallScore: 91,
      constitution: '平和质',
      syndrome: '气血调和 · 阴阳平衡',
      syndromeTag: '气血平和',
      radar: [
        { name: '平和', value: 92 },
        { name: '气虚', value: 28 },
        { name: '阳虚', value: 26 },
        { name: '阴虚', value: 30 },
        { name: '痰湿', value: 25 },
        { name: '气郁', value: 24 },
      ],
      synthesis: '面色红黄隐隐而有光泽，淡红舌薄白苔，脉象从容有根。望切互参，脏腑协调，正气充实，重在顺应四时、守常养护。',
      diet: [
        { title: '五谷为养', content: '饮食清淡均衡，顺应时令蔬果与五谷杂粮，不偏寒热肥甘。' },
        { title: '时令茶饮', content: '日常以温开水或淡绿茶、淡红茶为主，勿过度进补。' },
        { title: '饮食节律', content: '三餐定时定量，细嚼慢咽，护持脾胃生化之源。' },
      ],
      lifestyle: [
        { title: '顺时起居', content: '保持规律睡眠与适度户外活动，春夏养阳、秋冬养阴。' },
        { title: '动静结合', content: '每周三至四次中等强度有氧或传统导引功法，调畅气血。' },
      ],
      herbs: [
        { name: '茯苓', role: '宁心健脾' },
        { name: '大枣', role: '补中益气' },
        { name: '枸杞子', role: '平补精血' },
        { name: '山药', role: '补脾养胃' },
      ],
    },
  },
  {
    id: 'pinghe-qixu',
    name: '气虚质',
    face: {
      complexion: '红黄隐隐 · 微偏淡',
      complexionTone: 'pine',
      spirit: '得神 · 略显倦意',
      qiBloodScore: 79,
      glossScore: 78,
      zones: [
        { key: 'forehead', label: '额部', organ: '心', status: '明润平和', score: 84, summary: '天庭色泽匀净，心神安宁', cx: 160, cy: 102 },
        { key: 'eyes', label: '眼周', organ: '肝', status: '微现倦意', score: 75, summary: '目眶略淡暗，宜节律作息', cx: 160, cy: 158 },
        { key: 'nose', label: '准头', organ: '脾', status: '色微黄淡', score: 74, summary: '鼻准偏淡少泽，脾气稍弱', cx: 160, cy: 204 },
        { key: 'cheeks', label: '两颧', organ: '肺', status: '浅润偏淡', score: 81, summary: '颧颊色偏浅，卫气宜培补', cx: 224, cy: 208 },
        { key: 'lips', label: '唇口', organ: '脾胃', status: '淡红微浅', score: 77, summary: '唇色淡红，中焦气血偏柔', cx: 160, cy: 266 },
      ],
      summary: '面色淡润少华，目眶及准头略显倦态，提示中气偏弱、脾运稍缓。',
    },
    tongue: {
      tongueBody: '荣润适中 · 边微胖',
      tongueColor: '淡红偏嫩',
      coatingColor: '薄白',
      coatingThickness: '薄润均匀',
      moisture: '津液充沛',
      tongueScore: 80,
      features: [
        { label: '齿痕', detected: true, level: '轻度' },
        { label: '裂纹', detected: false, level: '无' },
        { label: '瘀点', detected: false, level: '无' },
        { label: '剥苔', detected: false, level: '无' },
      ],
      zones: [
        { region: '舌尖', organ: '心肺', state: '淡红偏浅' },
        { region: '舌中', organ: '脾胃', state: '苔薄白微润' },
        { region: '舌边', organ: '肝胆', state: '浅齿痕轻见' },
        { region: '舌根', organ: '肾', state: '苔根匀净' },
      ],
      summary: '舌质淡嫩、苔薄白而润，舌边微见浅齿痕，提示脾气不足、运化略缓。',
    },
    pulse: {
      bpm: 71,
      rhythm: '齐整偏柔',
      pulseType: '缓弱脉',
      pulseTag: '缓弱',
      strength: '中和偏弱',
      depth: '中取应指',
      channels: {
        cun: { key: 'cun', name: '寸', organ: '心肺', reading: '柔和偏软', level: 78, amplitude: 0.72, sharpness: 0.94, dicrotic: 0.34, phaseOffset: 0 },
        guan: { key: 'guan', name: '关', organ: '脾胃 · 肝胆', reading: '缓而稍弱', level: 74, amplitude: 0.78, sharpness: 0.88, dicrotic: 0.36, phaseOffset: 0.45 },
        chi: { key: 'chi', name: '尺', organ: '肾命', reading: '沉取尚稳', level: 80, amplitude: 0.7, sharpness: 0.86, dicrotic: 0.3, phaseOffset: 0.9 },
      },
      summary: '脉来从容但搏动偏柔弱，尤以右关明显，合于脾肺气虚、中气欠足之象。',
    },
    report: {
      overallScore: 79,
      constitution: '平和偏气虚质',
      syndrome: '中气偏弱 · 脾气微虚',
      syndromeTag: '脾气微虚',
      radar: [
        { name: '平和', value: 72 },
        { name: '气虚', value: 78 },
        { name: '阳虚', value: 44 },
        { name: '阴虚', value: 36 },
        { name: '痰湿', value: 50 },
        { name: '气郁', value: 35 },
      ],
      synthesis: '面色淡润略倦，舌嫩边见浅齿痕，脉象缓而偏弱。望切合参，正气尚可而脾气偏虚，以益气健脾、温养中焦为宜。',
      diet: [
        { title: '宜食谷蔬', content: '山药、小米、芡实、南瓜、红枣、莲子，温软易化，培补中气。' },
        { title: '代茶参考', content: '黄芪 3g、炙甘草 2g、陈皮 2g，沸水焖泡，午后饮用为宜。' },
        { title: '饮食节制', content: '少食生冷寒饮及过腻油炸，晚餐宜七分饱，顾护脾胃阳气。' },
      ],
      lifestyle: [
        { title: '起居作息', content: '亥时末（22:30 前）入睡，午间闭目小憩十五分钟以养心脾。' },
        { title: '导引按揉', content: '晨起练习八段锦「调理脾胃须单举」，睡前轻揉足三里三分钟。' },
      ],
      herbs: [
        { name: '黄芪', role: '补气升阳' },
        { name: '白术', role: '健脾燥湿' },
        { name: '茯苓', role: '淡渗利湿' },
        { name: '陈皮', role: '理气健脾' },
        { name: '山药', role: '平补脾肾' },
      ],
    },
  },
  {
    id: 'ganyu-tanshi',
    name: '痰湿气郁',
    face: {
      complexion: '微黄少泽 · 额颊偏油',
      complexionTone: 'gold',
      spirit: '尚清 · 眉间微凝',
      qiBloodScore: 75,
      glossScore: 71,
      zones: [
        { key: 'forehead', label: '额部', organ: '心', status: '微泛油光', score: 74, summary: '额际略浊，思虑偏多', cx: 160, cy: 102 },
        { key: 'eyes', label: '眼周', organ: '肝', status: '微青偏暗', score: 70, summary: '两目下睑稍滞，肝气略郁', cx: 160, cy: 158 },
        { key: 'nose', label: '准头', organ: '脾', status: '偏黄微腻', score: 71, summary: '鼻周略显湿浊，脾湿内蕴', cx: 160, cy: 204 },
        { key: 'cheeks', label: '两颧', organ: '肺', status: '色泽平稳', score: 79, summary: '两颊无明显赤斑，呼吸调匀', cx: 224, cy: 208 },
        { key: 'lips', label: '唇口', organ: '脾胃', status: '偏淡微黏', score: 75, summary: '唇周色泽略晦，中焦运化偏滞', cx: 160, cy: 266 },
      ],
      summary: '面色微黄而偏油润，眼周及眉间略显滞色，提示气机疏泄欠畅兼中焦湿浊微蕴。',
    },
    tongue: {
      tongueBody: '略胖大 · 质偏嫩',
      tongueColor: '淡红偏暗',
      coatingColor: '白腻',
      coatingThickness: '中后微厚',
      moisture: '湿润偏滑',
      tongueScore: 72,
      features: [
        { label: '齿痕', detected: true, level: '中度' },
        { label: '裂纹', detected: false, level: '无' },
        { label: '瘀点', detected: false, level: '无' },
        { label: '剥苔', detected: false, level: '无' },
      ],
      zones: [
        { region: '舌尖', organ: '心肺', state: '色淡红微滞' },
        { region: '舌中', organ: '脾胃', state: '白苔略厚腻' },
        { region: '舌边', organ: '肝胆', state: '边胀见齿痕' },
        { region: '舌根', organ: '肾', state: '根苔偏白滑' },
      ],
      summary: '舌体稍胖、边有齿痕且舌中苔白微腻，反映脾失健运、水湿停聚之象。',
    },
    pulse: {
      bpm: 76,
      rhythm: '规整略紧',
      pulseType: '弦滑脉',
      pulseTag: '弦滑',
      strength: '中取有力',
      depth: '中取端直',
      channels: {
        cun: { key: 'cun', name: '寸', organ: '心肺', reading: '流利圆滑', level: 80, amplitude: 0.84, sharpness: 1.15, dicrotic: 0.42, phaseOffset: 0 },
        guan: { key: 'guan', name: '关', organ: '脾胃 · 肝胆', reading: '弦而带滑', level: 88, amplitude: 0.96, sharpness: 1.38, dicrotic: 0.46, phaseOffset: 0.42 },
        chi: { key: 'chi', name: '尺', organ: '肾命', reading: '沉滑尚稳', level: 77, amplitude: 0.74, sharpness: 1.05, dicrotic: 0.34, phaseOffset: 0.85 },
      },
      summary: '脉来如按琴弦兼有圆滑滚动之感，以关部最为明显，主肝气偏郁、兼夹痰湿。',
    },
    report: {
      overallScore: 74,
      constitution: '痰湿兼气郁倾向',
      syndrome: '肝郁脾弱 · 湿浊微蕴',
      syndromeTag: '肝郁湿蕴',
      radar: [
        { name: '平和', value: 56 },
        { name: '气虚', value: 54 },
        { name: '阳虚', value: 40 },
        { name: '阴虚', value: 34 },
        { name: '痰湿', value: 80 },
        { name: '气郁', value: 75 },
      ],
      synthesis: '面微黄少泽、眼周略滞，舌体偏胖伴白腻苔及齿痕，脉现弦滑。望切相参，重心在疏肝理气、健脾化湿，使中焦转枢畅达。',
      diet: [
        { title: '化湿行气', content: '炒薏仁、冬瓜、白萝卜、陈皮、佛手、赤小豆，助脾化湿导滞。' },
        { title: '代茶参考', content: '玫瑰花 3 朵、陈皮 3g、炒麦芽 5g，饭后温饮以舒肝理脾。' },
        { title: '饮食避忌', content: '减少甜腻糕点、冷饮奶茶及夜宵，避免助湿生痰、壅滞气机。' },
      ],
      lifestyle: [
        { title: '运动宣发', content: '每日快走或慢跑三十分钟至微汗，助气血周流、化解湿滞。' },
        { title: '情志穴位', content: '保持舒展心境，晚间按揉太冲穴与丰隆穴，疏肝解郁兼祛湿。' },
      ],
      herbs: [
        { name: '柴胡', role: '疏肝解郁' },
        { name: '茯苓', role: '健脾渗湿' },
        { name: '陈皮', role: '理气燥湿' },
        { name: '半夏', role: '燥湿化痰' },
        { name: '白芍', role: '养血柔肝' },
      ],
    },
  },
  {
    id: 'yinxu-weizao',
    name: '阴虚质',
    face: {
      complexion: '面润微红 · 两颧偏赤',
      complexionTone: 'cinnabar',
      spirit: '神明偏亢 · 略显燥意',
      qiBloodScore: 78,
      glossScore: 75,
      zones: [
        { key: 'forehead', label: '额部', organ: '心', status: '微赤偏干', score: 75, summary: '印堂与额部略偏红润，心阴略耗', cx: 160, cy: 102 },
        { key: 'eyes', label: '眼周', organ: '肝', status: '微涩偏干', score: 73, summary: '目周滋润度稍减，宜减少熬夜用眼', cx: 160, cy: 158 },
        { key: 'nose', label: '准头', organ: '脾', status: '清润平和', score: 82, summary: '准头色正不浊，中焦无明显湿滞', cx: 160, cy: 204 },
        { key: 'cheeks', label: '两颧', organ: '肺', status: '午后微赤', score: 71, summary: '两颧隐现绯红，提示虚火微浮', cx: 224, cy: 208 },
        { key: 'lips', label: '唇口', organ: '脾胃', status: '红而微干', score: 74, summary: '唇色偏红略燥，津液稍显不足', cx: 160, cy: 266 },
      ],
      summary: '两颧隐赤、唇微偏干而神气尚旺，多见于阴津略耗、虚热微浮之候。',
    },
    tongue: {
      tongueBody: '偏瘦薄 · 舌尖红',
      tongueColor: '偏红',
      coatingColor: '少苔微黄',
      coatingThickness: '偏薄少津',
      moisture: '微燥欠润',
      tongueScore: 74,
      features: [
        { label: '齿痕', detected: false, level: '无' },
        { label: '裂纹', detected: true, level: '浅纹' },
        { label: '瘀点', detected: false, level: '无' },
        { label: '剥苔', detected: false, level: '无' },
      ],
      zones: [
        { region: '舌尖', organ: '心肺', state: '舌尖偏红明显' },
        { region: '舌中', organ: '脾胃', state: '苔薄微燥有浅纹' },
        { region: '舌边', organ: '肝胆', state: '色红少腻' },
        { region: '舌根', organ: '肾', state: '根苔偏少' },
      ],
      summary: '舌质偏红、舌尖尤甚，苔薄少津并见浅细裂纹，指向阴液偏亏、微有内热。',
    },
    pulse: {
      bpm: 83,
      rhythm: '整齐略数',
      pulseType: '细数脉',
      pulseTag: '细数',
      strength: '细而不散',
      depth: '中沉皆应',
      channels: {
        cun: { key: 'cun', name: '寸', organ: '心肺', reading: '细而偏数', level: 82, amplitude: 0.68, sharpness: 1.24, dicrotic: 0.28, phaseOffset: 0 },
        guan: { key: 'guan', name: '关', organ: '脾胃 · 肝胆', reading: '细弦略快', level: 78, amplitude: 0.72, sharpness: 1.28, dicrotic: 0.26, phaseOffset: 0.38 },
        chi: { key: 'chi', name: '尺', organ: '肾命', reading: '沉细略弱', level: 71, amplitude: 0.6, sharpness: 1.12, dicrotic: 0.22, phaseOffset: 0.78 },
      },
      summary: '脉形较细、频率略偏快（约 83 次/分），尺部沉细稍弱，符合阴虚津少、血脉偏速之征。',
    },
    report: {
      overallScore: 76,
      constitution: '阴虚微燥倾向',
      syndrome: '阴津略亏 · 虚火微浮',
      syndromeTag: '阴虚微燥',
      radar: [
        { name: '平和', value: 60 },
        { name: '气虚', value: 44 },
        { name: '阳虚', value: 26 },
        { name: '阴虚', value: 84 },
        { name: '痰湿', value: 30 },
        { name: '气郁', value: 52 },
      ],
      synthesis: '颧微赤、唇偏干，舌红少苔兼浅纹，脉象细而偏数。望切相印，宜滋阴生津、清润安神，重在节劳静养、少食辛燥。',
      diet: [
        { title: '滋阴润燥', content: '银耳、百合、雪梨、桑椹、黑芝麻、麦冬、石斛，清润养阴。' },
        { title: '代茶参考', content: '麦冬 5g、玉竹 5g、枸杞 6 粒，温润生津，适合午后咽干时饮用。' },
        { title: '饮食避忌', content: '少食烧烤、辛辣火锅及浓茶咖啡，避免进一步耗伤阴液。' },
      ],
      lifestyle: [
        { title: '子时养阴', content: '切忌熬夜，保证深睡以涵养肝肾之阴，减少夜间电子屏幕强光刺激。' },
        { title: '舒缓静功', content: '宜择太极、舒展瑜伽或散步等柔缓运动，按揉三阴交与太溪穴。' },
      ],
      herbs: [
        { name: '麦冬', role: '养阴润肺' },
        { name: '百合', role: '清心安神' },
        { name: '枸杞子', role: '滋补肝肾' },
        { name: '玉竹', role: '生津止渴' },
        { name: '生地黄', role: '清热凉血' },
      ],
    },
  },
  {
    id: 'yangxu-hanning',
    name: '阳虚质',
    face: {
      complexion: '面色淡白 · 光泽偏柔',
      complexionTone: 'pine',
      spirit: '少神 · 喜温怕凉',
      qiBloodScore: 73,
      glossScore: 74,
      zones: [
        { key: 'forehead', label: '额部', organ: '心', status: '清白少赤', score: 76, summary: '额色偏淡，阳气布散偏缓', cx: 160, cy: 102 },
        { key: 'eyes', label: '眼周', organ: '肝', status: '微黯微浮', score: 72, summary: '下睑略淡黯，温煦稍逊', cx: 160, cy: 158 },
        { key: 'nose', label: '准头', organ: '脾', status: '淡润偏凉', score: 73, summary: '鼻尖色淡，脾阳宜温运', cx: 160, cy: 204 },
        { key: 'cheeks', label: '两颧', organ: '肺', status: '白润偏浅', score: 75, summary: '两颊红润不足，卫阳偏弱', cx: 224, cy: 208 },
        { key: 'lips', label: '唇口', organ: '脾胃', status: '淡红偏白', score: 71, summary: '唇色偏淡，阳虚温运不足', cx: 160, cy: 266 },
      ],
      summary: '面色淡白少赤、唇色偏淡，神态安静少亢，提示脾肾阳气偏弱、温煦不足。',
    },
    tongue: {
      tongueBody: '胖嫩湿润 · 边有齿痕',
      tongueColor: '淡白',
      coatingColor: '白滑',
      coatingThickness: '薄白水滑',
      moisture: '津多偏滑',
      tongueScore: 71,
      features: [
        { label: '齿痕', detected: true, level: '明显' },
        { label: '裂纹', detected: false, level: '无' },
        { label: '瘀点', detected: false, level: '无' },
        { label: '剥苔', detected: false, level: '无' },
      ],
      zones: [
        { region: '舌尖', organ: '心肺', state: '色淡微润' },
        { region: '舌中', organ: '脾胃', state: '苔白滑多津' },
        { region: '舌边', organ: '肝胆', state: '胖嫩齿痕明显' },
        { region: '舌根', organ: '肾', state: '根部白润偏凉' },
      ],
      summary: '舌质淡白胖嫩、苔白水滑，提示阳虚气化偏缓、寒湿微留。',
    },
    pulse: {
      bpm: 61,
      rhythm: '迟缓齐整',
      pulseType: '沉迟脉',
      pulseTag: '沉迟',
      strength: '重按始得 · 偏弱',
      depth: '沉取明显',
      channels: {
        cun: { key: 'cun', name: '寸', organ: '心肺', reading: '沉缓少力', level: 72, amplitude: 0.64, sharpness: 0.84, dicrotic: 0.3, phaseOffset: 0 },
        guan: { key: 'guan', name: '关', organ: '脾胃 · 肝胆', reading: '迟缓微弱', level: 74, amplitude: 0.7, sharpness: 0.86, dicrotic: 0.32, phaseOffset: 0.48 },
        chi: { key: 'chi', name: '尺', organ: '肾命', reading: '沉弱迟缓', level: 68, amplitude: 0.58, sharpness: 0.8, dicrotic: 0.26, phaseOffset: 0.94 },
      },
      summary: '脉位偏沉、搏动徐缓（约 61 次/分），尺部沉弱，符合脾肾阳微之候。',
    },
    report: {
      overallScore: 72,
      constitution: '阳虚畏寒倾向',
      syndrome: '脾肾阳微 · 温煦不足',
      syndromeTag: '阳虚偏寒',
      radar: [
        { name: '平和', value: 55 },
        { name: '气虚', value: 66 },
        { name: '阳虚', value: 86 },
        { name: '阴虚', value: 24 },
        { name: '痰湿', value: 58 },
        { name: '气郁', value: 38 },
      ],
      synthesis: '面色淡白，舌淡胖白滑伴齿痕，脉象沉迟偏弱。望切合参，阳气失于温煦，宜温中散寒、培补肾阳。',
      diet: [
        { title: '温阳散寒', content: '生姜、羊肉、韭菜、核桃、桂圆、板栗、胡椒，温补脾肾之阳。' },
        { title: '代茶参考', content: '干姜 2 片、红枣 3 枚、桂枝 2g，晨起温饮以助阳生发。' },
        { title: '饮食避忌', content: '忌冰饮、冷沙拉及苦寒瓜果，晨起切勿空腹饮寒凉茶水。' },
      ],
      lifestyle: [
        { title: '避寒保暖', content: '护好后颈、腰腹与双足，睡前温水泡脚十五分钟至微暖。' },
        { title: '导引温阳', content: '午间晒背十五至二十分钟，艾灸或温敷关元与命门穴。' },
      ],
      herbs: [
        { name: '桂枝', role: '温通经脉' },
        { name: '干姜', role: '温中散寒' },
        { name: '党参', role: '补中益气' },
        { name: '杜仲', role: '补益肝肾' },
        { name: '大枣', role: '调和营卫' },
      ],
    },
  },
  {
    id: 'shire-neiyun',
    name: '湿热质',
    face: {
      complexion: '黄中带赤 · 额鼻偏油',
      complexionTone: 'cinnabar',
      spirit: '神旺 · 略显躁热',
      qiBloodScore: 81,
      glossScore: 72,
      zones: [
        { key: 'forehead', label: '额部', organ: '心', status: '油亮微赤', score: 72, summary: '额部油脂偏盛，心火夹湿上熏', cx: 160, cy: 102 },
        { key: 'eyes', label: '眼周', organ: '肝', status: '略显红倦', score: 75, summary: '目眦略赤，肝胆湿热微郁', cx: 160, cy: 158 },
        { key: 'nose', label: '准头', organ: '脾', status: '油腻偏赤', score: 70, summary: '鼻头偏油微红，中焦湿热明显', cx: 160, cy: 204 },
        { key: 'cheeks', label: '两颧', organ: '肺', status: '偏红微油', score: 76, summary: '颊部色偏深亮，热象略显', cx: 224, cy: 208 },
        { key: 'lips', label: '唇口', organ: '脾胃', status: '红润偏深', score: 77, summary: '唇色偏深红，胃中积热微盛', cx: 160, cy: 266 },
      ],
      summary: '面垢油光、准头与额际微赤，体现中焦湿热蕴结、熏蒸于上之象。',
    },
    tongue: {
      tongueBody: '偏红饱满 · 苔垢偏厚',
      tongueColor: '偏红',
      coatingColor: '黄腻',
      coatingThickness: '中后偏厚腻',
      moisture: '黏润偏浊',
      tongueScore: 70,
      features: [
        { label: '齿痕', detected: true, level: '轻度' },
        { label: '裂纹', detected: false, level: '无' },
        { label: '瘀点', detected: false, level: '无' },
        { label: '剥苔', detected: false, level: '无' },
      ],
      zones: [
        { region: '舌尖', organ: '心肺', state: '偏红微刺' },
        { region: '舌中', organ: '脾胃', state: '黄腻苔较显' },
        { region: '舌边', organ: '肝胆', state: '红而略胀' },
        { region: '舌根', organ: '肾', state: '根苔偏黄厚' },
      ],
      summary: '舌红苔黄腻，是湿热互结、清浊升降失调的典型舌象表现。',
    },
    pulse: {
      bpm: 84,
      rhythm: '流利偏速',
      pulseType: '滑数脉',
      pulseTag: '滑数',
      strength: '按之有力',
      depth: '中取圆滑',
      channels: {
        cun: { key: 'cun', name: '寸', organ: '心肺', reading: '滑而偏数', level: 86, amplitude: 0.92, sharpness: 1.26, dicrotic: 0.44, phaseOffset: 0 },
        guan: { key: 'guan', name: '关', organ: '脾胃 · 肝胆', reading: '滑数有力', level: 90, amplitude: 1.0, sharpness: 1.32, dicrotic: 0.48, phaseOffset: 0.4 },
        chi: { key: 'chi', name: '尺', organ: '肾命', reading: '流利偏快', level: 82, amplitude: 0.84, sharpness: 1.18, dicrotic: 0.36, phaseOffset: 0.82 },
      },
      summary: '脉来圆滑流利且搏动偏快（约 84 次/分），按之有力，主湿热内蕴、痰火相夹。',
    },
    report: {
      overallScore: 73,
      constitution: '湿热内蕴倾向',
      syndrome: '中焦湿热 · 熏蒸于上',
      syndromeTag: '湿热内蕴',
      radar: [
        { name: '平和', value: 54 },
        { name: '气虚', value: 34 },
        { name: '阳虚', value: 22 },
        { name: '阴虚', value: 58 },
        { name: '痰湿', value: 84 },
        { name: '气郁', value: 64 },
      ],
      synthesis: '面偏油赤、舌红苔黄腻、脉现滑数有力。望切合参，当以清热化湿、分消走泄为要，饮食宜清淡甘寒。',
      diet: [
        { title: '清利湿热', content: '绿豆、苦瓜、冬瓜、赤小豆、马齿苋、莲藕，清热不伤中。' },
        { title: '代茶参考', content: '淡竹叶 3g、薏苡仁 6g、荷叶 3g，午间温饮以清暑导湿。' },
        { title: '饮食避忌', content: '戒辛辣煎炸、烈酒与厚味肥甘，忌熬夜加重内热。' },
      ],
      lifestyle: [
        { title: '舒展排湿', content: '保持规律中高强度运动与通畅二便，避免久坐闷热环境。' },
        { title: '清心降火', content: '晚间按揉曲池穴与阴陵泉，助清热利湿、宁心定志。' },
      ],
      herbs: [
        { name: '薏苡仁', role: '利水渗湿' },
        { name: '黄芩', role: '清热燥湿' },
        { name: '茯苓', role: '健脾渗湿' },
        { name: '栀子', role: '泻火除烦' },
        { name: '佩兰', role: '芳香化湿' },
      ],
    },
  },
  {
    id: 'qizhi-xueyu',
    name: '血瘀质',
    face: {
      complexion: '面色晦暗 · 颧眶偏滞',
      complexionTone: 'gold',
      spirit: '尚可 · 略显沉郁',
      qiBloodScore: 71,
      glossScore: 68,
      zones: [
        { key: 'forehead', label: '额部', organ: '心', status: '色泽偏沉', score: 73, summary: '额际微暗，血行舒畅度偏低', cx: 160, cy: 102 },
        { key: 'eyes', label: '眼周', organ: '肝', status: '眶周暗青', score: 66, summary: '眼眶黯滞较显，肝络血运偏缓', cx: 160, cy: 158 },
        { key: 'nose', label: '准头', organ: '脾', status: '微晦少泽', score: 74, summary: '鼻准光泽偏弱，气血荣润不足', cx: 160, cy: 204 },
        { key: 'cheeks', label: '两颧', organ: '肺', status: '微暗偶斑', score: 69, summary: '颧颊色偏暗沉，络脉宜通畅', cx: 224, cy: 208 },
        { key: 'lips', label: '唇口', organ: '脾胃', status: '暗红偏紫', score: 68, summary: '唇色偏暗，提示气滞血行不畅', cx: 160, cy: 266 },
      ],
      summary: '面色偏暗、眼眶及唇色略滞，提示气机郁结、血脉运行欠畅。',
    },
    tongue: {
      tongueBody: '偏暗紫 · 舌下络显',
      tongueColor: '暗红偏紫',
      coatingColor: '薄白微浊',
      coatingThickness: '薄而欠润',
      moisture: '微润',
      tongueScore: 69,
      features: [
        { label: '齿痕', detected: false, level: '无' },
        { label: '裂纹', detected: false, level: '无' },
        { label: '瘀点', detected: true, level: '边尖轻见' },
        { label: '剥苔', detected: false, level: '无' },
      ],
      zones: [
        { region: '舌尖', organ: '心肺', state: '暗红见散在微点' },
        { region: '舌中', organ: '脾胃', state: '苔薄白略晦' },
        { region: '舌边', organ: '肝胆', state: '色偏暗滞' },
        { region: '舌根', organ: '肾', state: '偏暗尚润' },
      ],
      summary: '舌质暗红、舌边尖轻见瘀点，提示血络微阻、宜行气活血。',
    },
    pulse: {
      bpm: 73,
      rhythm: '略显涩滞',
      pulseType: '弦涩脉',
      pulseTag: '弦涩',
      strength: '中沉端细',
      depth: '中沉相兼',
      channels: {
        cun: { key: 'cun', name: '寸', organ: '心肺', reading: '细涩少滑', level: 74, amplitude: 0.72, sharpness: 1.32, dicrotic: 0.22, phaseOffset: 0 },
        guan: { key: 'guan', name: '关', organ: '脾胃 · 肝胆', reading: '弦而带涩', level: 82, amplitude: 0.8, sharpness: 1.42, dicrotic: 0.24, phaseOffset: 0.44 },
        chi: { key: 'chi', name: '尺', organ: '肾命', reading: '沉涩尚稳', level: 73, amplitude: 0.68, sharpness: 1.24, dicrotic: 0.2, phaseOffset: 0.88 },
      },
      summary: '脉来往来艰涩、兼带弦紧之势，符合气滞血瘀、脉道失柔之特征。',
    },
    report: {
      overallScore: 71,
      constitution: '气滞血瘀倾向',
      syndrome: '气机郁滞 · 脉络欠畅',
      syndromeTag: '气滞血瘀',
      radar: [
        { name: '平和', value: 52 },
        { name: '气虚', value: 50 },
        { name: '阳虚', value: 48 },
        { name: '阴虚', value: 42 },
        { name: '痰湿', value: 46 },
        { name: '气郁', value: 84 },
      ],
      synthesis: '面晦眶暗、唇偏暗红，舌边见微瘀点，脉来弦涩。望切相印，宜行气活血、温通经络，重在动则生阳、舒畅气机。',
      diet: [
        { title: '活血通络', content: '黑木耳、山楂、洋葱、玫瑰、桃仁、醋泡黑豆，助行气化瘀。' },
        { title: '代茶参考', content: '山楂 5g、玫瑰花 3 朵、红花 1g（经期及孕期忌用），温饮疏络。' },
        { title: '饮食避忌', content: '忌过冷过腻与高盐厚味，避免寒凝血滞、加重瘀阻。' },
      ],
      lifestyle: [
        { title: '有氧畅血', content: '每日坚持舒展慢跑、八段锦或太极，忌久坐不动与情绪郁积。' },
        { title: '经络按揉', content: '常按血海穴、合谷穴与太冲穴，调气行血、缓解胸胁滞闷。' },
      ],
      herbs: [
        { name: '当归', role: '补血活血' },
        { name: '川芎', role: '行气开郁' },
        { name: '丹参', role: '活血祛瘀' },
        { name: '红花', role: '通经活络' },
        { name: '香附', role: '疏肝理气' },
      ],
    },
  },
  {
    id: 'xinpi-liangxu',
    name: '心脾两虚',
    face: {
      complexion: '萎黄偏淡 · 润泽稍欠',
      complexionTone: 'gold',
      spirit: '略显疲惫 · 目神偏柔',
      qiBloodScore: 70,
      glossScore: 71,
      zones: [
        { key: 'forehead', label: '额部', organ: '心', status: '偏淡少华', score: 71, summary: '额色略浅，心血濡养稍逊', cx: 160, cy: 102 },
        { key: 'eyes', label: '眼周', organ: '肝', status: '淡暗倦容', score: 68, summary: '目周倦意较显，多与思虑少寐相关', cx: 160, cy: 158 },
        { key: 'nose', label: '准头', organ: '脾', status: '萎黄偏浅', score: 69, summary: '准头色黄少泽，脾生化乏源', cx: 160, cy: 204 },
        { key: 'cheeks', label: '两颧', organ: '肺', status: '浅黄偏淡', score: 73, summary: '颊色淡匀，营血略显不足', cx: 224, cy: 208 },
        { key: 'lips', label: '唇口', organ: '脾胃', status: '淡白少红', score: 69, summary: '唇色偏淡，气血双亏微象', cx: 160, cy: 266 },
      ],
      summary: '面色淡黄少华、唇淡目倦，提示劳心耗血、脾失健运之心脾两虚之候。',
    },
    tongue: {
      tongueBody: '淡嫩偏薄 · 质软',
      tongueColor: '淡白微红',
      coatingColor: '薄白',
      coatingThickness: '薄润偏少',
      moisture: '润度尚可',
      tongueScore: 72,
      features: [
        { label: '齿痕', detected: true, level: '轻度' },
        { label: '裂纹', detected: true, level: '极浅' },
        { label: '瘀点', detected: false, level: '无' },
        { label: '剥苔', detected: false, level: '无' },
      ],
      zones: [
        { region: '舌尖', organ: '心肺', state: '色淡少红' },
        { region: '舌中', organ: '脾胃', state: '薄白苔偏浅' },
        { region: '舌边', organ: '肝胆', state: '淡嫩见微痕' },
        { region: '舌根', organ: '肾', state: '根苔薄匀' },
      ],
      summary: '舌淡偏薄、薄白苔，提示气血生化不足、心脾同虚。',
    },
    pulse: {
      bpm: 74,
      rhythm: '齐整偏细',
      pulseType: '细弱脉',
      pulseTag: '细弱',
      strength: '细软无力',
      depth: '沉中微应',
      channels: {
        cun: { key: 'cun', name: '寸', organ: '心肺', reading: '细弱稍浅', level: 70, amplitude: 0.62, sharpness: 1.06, dicrotic: 0.26, phaseOffset: 0 },
        guan: { key: 'guan', name: '关', organ: '脾胃 · 肝胆', reading: '细缓无力', level: 71, amplitude: 0.66, sharpness: 1.0, dicrotic: 0.28, phaseOffset: 0.44 },
        chi: { key: 'chi', name: '尺', organ: '肾命', reading: '沉细尚齐', level: 74, amplitude: 0.64, sharpness: 0.96, dicrotic: 0.25, phaseOffset: 0.88 },
      },
      summary: '脉形细小如丝、应指偏软，寸关俱弱，典型见于心血不足、脾气虚弱。',
    },
    report: {
      overallScore: 71,
      constitution: '气血偏虚倾向',
      syndrome: '心脾两虚 · 营血不足',
      syndromeTag: '心脾两虚',
      radar: [
        { name: '平和', value: 54 },
        { name: '气虚', value: 84 },
        { name: '阳虚', value: 52 },
        { name: '阴虚', value: 50 },
        { name: '痰湿', value: 42 },
        { name: '气郁', value: 56 },
      ],
      synthesis: '面淡黄、唇浅、目倦，舌淡嫩薄，脉象细弱。望切相印，宜健脾养心、补益气血，节制过度思虑与晚睡。',
      diet: [
        { title: '补益心脾', content: '桂圆、红枣、小米、莲子、黑芝麻、猪肝、山药，养血安神。' },
        { title: '代茶参考', content: '炒酸枣仁 5g、龙眼肉 3 枚、大枣 2 枚，晚饭后温泡助眠。' },
        { title: '饮食避忌', content: '忌过饥过饱及浓咖啡，减少生冷寒凉损耗中焦气血。' },
      ],
      lifestyle: [
        { title: '养心安眠', content: '睡前一小时放下工作与手机，保持柔和暗光环境，固定就寝时间。' },
        { title: '穴位调护', content: '睡前轻揉内关穴、神门穴与三阴交，养心安神、培补脾血。' },
      ],
      herbs: [
        { name: '党参', role: '补脾益肺' },
        { name: '当归', role: '养血和营' },
        { name: '酸枣仁', role: '养心安神' },
        { name: '黄芪', role: '益气生血' },
        { name: '茯苓', role: '宁心健脾' },
      ],
    },
  },
  {
    id: 'ganhuo-shangyan',
    name: '肝郁化火',
    face: {
      complexion: '面色偏红 · 眉额略紧',
      complexionTone: 'cinnabar',
      spirit: '神旺偏急 · 目光锐亮',
      qiBloodScore: 83,
      glossScore: 76,
      zones: [
        { key: 'forehead', label: '额部', organ: '心', status: '微红略紧', score: 75, summary: '眉心与额际偏赤，心肝火气偏旺', cx: 160, cy: 102 },
        { key: 'eyes', label: '眼周', organ: '肝', status: '目赤微涩', score: 71, summary: '目眶偏红，肝火上扰清窍', cx: 160, cy: 158 },
        { key: 'nose', label: '准头', organ: '脾', status: '色正微润', score: 82, summary: '准头平稳，脾胃无明显寒湿', cx: 160, cy: 204 },
        { key: 'cheeks', label: '两颧', organ: '肺', status: '偏红有泽', score: 74, summary: '颧部红润偏亢，气火偏升', cx: 224, cy: 208 },
        { key: 'lips', label: '唇口', organ: '脾胃', status: '红而偏干', score: 76, summary: '唇红微干，津液受火微灼', cx: 160, cy: 266 },
      ],
      summary: '面颊及眉额偏红、神态偏急，提示肝气郁结日久而微有化火上炎之势。',
    },
    tongue: {
      tongueBody: '舌边尖红 · 质偏实',
      tongueColor: '红',
      coatingColor: '薄黄',
      coatingThickness: '薄黄偏干',
      moisture: '偏燥',
      tongueScore: 73,
      features: [
        { label: '齿痕', detected: false, level: '无' },
        { label: '裂纹', detected: false, level: '无' },
        { label: '瘀点', detected: false, level: '无' },
        { label: '剥苔', detected: false, level: '无' },
      ],
      zones: [
        { region: '舌尖', organ: '心肺', state: '红而较亮' },
        { region: '舌中', organ: '脾胃', state: '薄黄微燥' },
        { region: '舌边', organ: '肝胆', state: '边红尤为明显' },
        { region: '舌根', organ: '肾', state: '微黄少腻' },
      ],
      summary: '舌边尖俱红、苔薄黄偏干，典型体现肝胆郁火偏亢之象。',
    },
    pulse: {
      bpm: 86,
      rhythm: '端直偏急',
      pulseType: '弦数脉',
      pulseTag: '弦数',
      strength: '端直有力',
      depth: '中取弹指',
      channels: {
        cun: { key: 'cun', name: '寸', organ: '心肺', reading: '数而偏浮', level: 85, amplitude: 0.9, sharpness: 1.38, dicrotic: 0.34, phaseOffset: 0 },
        guan: { key: 'guan', name: '关', organ: '脾胃 · 肝胆', reading: '弦长有力', level: 93, amplitude: 1.02, sharpness: 1.5, dicrotic: 0.38, phaseOffset: 0.38 },
        chi: { key: 'chi', name: '尺', organ: '肾命', reading: '沉弦偏快', level: 80, amplitude: 0.78, sharpness: 1.24, dicrotic: 0.28, phaseOffset: 0.78 },
      },
      summary: '脉来端直如按琴弦且频率偏快（约 86 次/分），左关独显，主肝郁化火。',
    },
    report: {
      overallScore: 74,
      constitution: '气郁化火倾向',
      syndrome: '肝失疏泄 · 郁而化火',
      syndromeTag: '肝郁化火',
      radar: [
        { name: '平和', value: 55 },
        { name: '气虚', value: 32 },
        { name: '阳虚', value: 20 },
        { name: '阴虚', value: 66 },
        { name: '痰湿', value: 36 },
        { name: '气郁', value: 88 },
      ],
      synthesis: '面赤眉紧、目微红，舌边尖红苔薄黄，脉象弦数有力。望切合参，当以疏肝清火、调畅情志为先。',
      diet: [
        { title: '清肝泻火', content: '芹菜、菊花脑、菠菜、雪梨、苦菊、荸荠，清润柔肝降火。' },
        { title: '代茶参考', content: '杭白菊 4 朵、决明子 5g、薄荷 2g，午后清饮以明目清肝。' },
        { title: '饮食避忌', content: '戒酒、辛辣刺激及油炸烧烤，以免助燃肝火。' },
      ],
      lifestyle: [
        { title: '调畅情志', content: '遇事缓息深呼，多去林间户外舒展视野，避免熬夜耗伤肝阴。' },
        { title: '推拿降火', content: '沿胁肋轻推疏理，重点按揉太冲穴与行间穴各三分钟。' },
      ],
      herbs: [
        { name: '柴胡', role: '疏肝解郁' },
        { name: '菊花', role: '清肝明目' },
        { name: '栀子', role: '清热泻火' },
        { name: '白芍', role: '柔肝养阴' },
        { name: '薄荷', role: '清利头目' },
      ],
    },
  },
  {
    id: 'feiqixu-zao',
    name: '肺虚微燥',
    face: {
      complexion: '面色淡白 · 颧颊微干',
      complexionTone: 'pine',
      spirit: '清静 · 语声略柔',
      qiBloodScore: 77,
      glossScore: 73,
      zones: [
        { key: 'forehead', label: '额部', organ: '心', status: '清平微干', score: 80, summary: '额色清净，心神较稳', cx: 160, cy: 102 },
        { key: 'eyes', label: '眼周', organ: '肝', status: '平稳少暗', score: 81, summary: '目周色正，无明显滞浊', cx: 160, cy: 158 },
        { key: 'nose', label: '准头', organ: '脾', status: '微干清润', score: 79, summary: '鼻窍略干，肺脾津气宜润', cx: 160, cy: 204 },
        { key: 'cheeks', label: '两颧', organ: '肺', status: '淡白偏干', score: 70, summary: '颧颊色偏浅燥，肺卫津气略不足', cx: 224, cy: 208 },
        { key: 'lips', label: '唇口', organ: '脾胃', status: '淡红略燥', score: 73, summary: '唇周稍缺滋润，宜增甘润生津', cx: 160, cy: 266 },
      ],
      summary: '两颧淡白略干、唇稍偏燥，提示肺气稍虚兼津液润养不足，多伴咽干声哑。',
    },
    tongue: {
      tongueBody: '淡红偏瘦 · 舌尖微干',
      tongueColor: '淡红',
      coatingColor: '薄白偏干',
      coatingThickness: '薄而少津',
      moisture: '微燥',
      tongueScore: 76,
      features: [
        { label: '齿痕', detected: false, level: '无' },
        { label: '裂纹', detected: true, level: '舌前细纹' },
        { label: '瘀点', detected: false, level: '无' },
        { label: '剥苔', detected: false, level: '无' },
      ],
      zones: [
        { region: '舌尖', organ: '心肺', state: '偏干微红' },
        { region: '舌中', organ: '脾胃', state: '薄白略燥' },
        { region: '舌边', organ: '肝胆', state: '淡红匀平' },
        { region: '舌根', organ: '肾', state: '根苔尚净' },
      ],
      summary: '舌尖偏干、苔薄少津，提示肺卫津气偏虚、微受燥气所扰。',
    },
    pulse: {
      bpm: 75,
      rhythm: '齐整轻细',
      pulseType: '浮细脉',
      pulseTag: '浮细',
      strength: '轻取偏细',
      depth: '浮中应指',
      channels: {
        cun: { key: 'cun', name: '寸', organ: '心肺', reading: '浮细偏弱', level: 72, amplitude: 0.66, sharpness: 1.12, dicrotic: 0.28, phaseOffset: 0 },
        guan: { key: 'guan', name: '关', organ: '脾胃 · 肝胆', reading: '柔和偏细', level: 79, amplitude: 0.76, sharpness: 1.02, dicrotic: 0.32, phaseOffset: 0.44 },
        chi: { key: 'chi', name: '尺', organ: '肾命', reading: '沉细有根', level: 78, amplitude: 0.72, sharpness: 0.98, dicrotic: 0.3, phaseOffset: 0.88 },
      },
      summary: '右寸脉偏浮而细，关尺尚和，合于肺气偏虚、津润稍欠之象。',
    },
    report: {
      overallScore: 76,
      constitution: '肺虚微燥倾向',
      syndrome: '肺卫偏虚 · 津润稍欠',
      syndromeTag: '肺虚微燥',
      radar: [
        { name: '平和', value: 64 },
        { name: '气虚', value: 74 },
        { name: '阳虚', value: 38 },
        { name: '阴虚', value: 72 },
        { name: '痰湿', value: 28 },
        { name: '气郁', value: 40 },
      ],
      synthesis: '两颧淡白略干、舌尖偏燥，寸脉浮细偏弱。望切合参，宜益气润肺、生津护喉，少处干燥烟尘环境。',
      diet: [
        { title: '润肺生津', content: '百合、银耳、秋梨、白萝卜、杏仁、蜂蜜、莲藕，甘润益肺。' },
        { title: '代茶参考', content: '北沙参 5g、麦冬 4g、胖大海 1 枚，温泡润喉护声。' },
        { title: '饮食避忌', content: '少食椒姜炒货与过咸腌渍，多饮温水保持咽喉湿润。' },
      ],
      lifestyle: [
        { title: '呼吸吐纳', content: '晨起练习腹式深呼吸与「呬」字诀，保持室内适度湿度。' },
        { title: '护肺穴位', content: '轻揉列缺穴、合谷穴与迎香穴，助宣通肺气、固护肌表。' },
      ],
      herbs: [
        { name: '沙参', role: '养阴清肺' },
        { name: '麦冬', role: '润肺生津' },
        { name: '黄芪', role: '益气固表' },
        { name: '百合', role: '润肺止咳' },
        { name: '甘草', role: '利咽和中' },
      ],
    },
  },
]

export const PROFILE_COUNT = PROFILES.length

function nowTimeLabel() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function pickProfileIndex(seed: number): number {
  return ((seed % PROFILES.length) + PROFILES.length) % PROFILES.length
}

export function generateFaceResult(profileIdx: number, snapshotUrl: string | null, isDemo: boolean): FaceAnalysisResult {
  const idx = pickProfileIndex(profileIdx)
  const profile = PROFILES[idx]
  return {
    ...profile.face,
    profileId: profile.id,
    profileIndex: idx,
    capturedAt: nowTimeLabel(),
    snapshotUrl,
    isDemo,
    zones: profile.face.zones.map((z) => ({ ...z })),
  }
}

export function generateTongueResult(profileIdx: number, snapshotUrl: string | null, isDemo: boolean): TongueAnalysisResult {
  const idx = pickProfileIndex(profileIdx)
  const profile = PROFILES[idx]
  return {
    ...profile.tongue,
    profileId: profile.id,
    profileIndex: idx,
    capturedAt: nowTimeLabel(),
    snapshotUrl,
    isDemo,
    features: profile.tongue.features.map((f) => ({ ...f })),
    zones: profile.tongue.zones.map((z) => ({ ...z })),
  }
}

export function generatePulseResult(
  profileIdx: number,
  palpationDepth: PalpationDepth,
  isDemo: boolean,
): PulseAnalysisResult {
  const idx = pickProfileIndex(profileIdx)
  const profile = PROFILES[idx]
  const depthFactor = palpationDepth === 'fu' ? 0.92 : palpationDepth === 'chen' ? 1.06 : 1
  const bpmDelta = palpationDepth === 'fu' ? 1 : palpationDepth === 'chen' ? -1 : 0
  return {
    ...profile.pulse,
    profileId: profile.id,
    profileIndex: idx,
    capturedAt: nowTimeLabel(),
    isDemo,
    palpationDepth,
    bpm: profile.pulse.bpm + bpmDelta,
    channels: {
      cun: { ...profile.pulse.channels.cun, amplitude: +(profile.pulse.channels.cun.amplitude * depthFactor).toFixed(2) },
      guan: { ...profile.pulse.channels.guan, amplitude: +(profile.pulse.channels.guan.amplitude * depthFactor).toFixed(2) },
      chi: { ...profile.pulse.channels.chi, amplitude: +(profile.pulse.channels.chi.amplitude * (palpationDepth === 'chen' ? 1.12 : 0.95)).toFixed(2) },
    },
  }
}

/** 汇总面诊、舌诊、脉诊与声诊结果生成望闻切合参综合报告 */
export function buildIntegratedReport(
  face: FaceAnalysisResult | null,
  tongue: TongueAnalysisResult | null,
  pulse: PulseAnalysisResult | null,
  voice: VoiceAcousticResult | null,
  fallbackProfileIdx = 0,
): IntegratedReport {
  const activeId = face?.profileId ?? tongue?.profileId ?? pulse?.profileId
  const idx = activeId ? Math.max(0, PROFILES.findIndex((p) => p.id === activeId)) : pickProfileIndex(fallbackProfileIdx)
  const base = PROFILES[idx]

  const scores: number[] = []
  if (face) scores.push(Math.round((face.qiBloodScore + face.glossScore) / 2))
  if (tongue) scores.push(tongue.tongueScore)
  if (pulse) {
    const avgPulse = Math.round((pulse.channels.cun.level + pulse.channels.guan.level + pulse.channels.chi.level) / 3)
    scores.push(avgPulse)
  }
  if (voice) {
    const voiceHealth = Math.round(voice.loudnessScore * 0.45 + (100 - voice.hoarsenessScore) * 0.55)
    scores.push(voiceHealth)
  }
  const overallScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : base.report.overallScore

  return {
    ...base.report,
    profileIndex: idx,
    profileName: base.name,
    overallScore,
    generatedAt: new Date().toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }),
  }
}

export function getPreviewChannels(profileIdx: number): Record<PulseChannelKey, PulseChannelData> {
  return PROFILES[pickProfileIndex(profileIdx)].pulse.channels
}

export function getPreviewBpm(profileIdx: number): number {
  return PROFILES[pickProfileIndex(profileIdx)].pulse.bpm
}
