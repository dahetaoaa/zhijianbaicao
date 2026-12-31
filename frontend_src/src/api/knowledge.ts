import { http } from './client'
import type { KnowledgeRaw } from './types'

/**
 * 知识库全量数据。后端目前一次性返回约 2MB JSON，
 * 前端在 features/knowledge/index.ts 中建立内存索引并缓存于 React Query。
 * 后端重构后若提供分页/搜索接口，只需在此处替换实现。
 */
export async function fetchKnowledge(): Promise<KnowledgeRaw> {
  const r = await http.get<{ success: boolean; data: KnowledgeRaw }>('/api/knowledge_base_data')
  return r.data
}
