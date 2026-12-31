/**
 * 统一 HTTP 客户端。所有后端调用都经过这里，负责：
 *  - 统一错误包装（后端目前有 {error}、{success:false,message} 两种失败形状）
 *  - JSON 序列化与 Cookie 会话
 *  - 后端更换时只需改这里与各领域适配文件
 */

export class ApiError extends Error {
  status: number
  payload: unknown
  constructor(message: string, status = 0, payload?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.payload = payload
  }
}

type Json = Record<string, unknown>

function extractError(body: unknown, fallback: string) {
  if (body && typeof body === 'object') {
    const b = body as Json
    if (typeof b.error === 'string') return b.error
    if (typeof b.message === 'string') return b.message
    if (typeof b.details === 'string') return b.details
  }
  return fallback
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  const isForm = init.body instanceof FormData
  if (!isForm && init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  headers.set('Accept', 'application/json')

  let res: Response
  try {
    res = await fetch(path, { credentials: 'same-origin', ...init, headers })
  } catch (e) {
    throw new ApiError('无法连接到服务，请确认后端已启动', 0, e)
  }

  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }

  if (!res.ok) throw new ApiError(extractError(body, `请求失败 (${res.status})`), res.status, body)
  if (body && typeof body === 'object') {
    const b = body as Json
    if (b.success === false) throw new ApiError(extractError(body, '请求失败'), res.status, body)
    if (typeof b.error === 'string' && Object.keys(b).length <= 2) throw new ApiError(b.error, res.status, body)
  }
  return body as T
}

export const http = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, data?: unknown) =>
    request<T>(path, { method: 'POST', body: data instanceof FormData ? data : JSON.stringify(data ?? {}) }),
}
