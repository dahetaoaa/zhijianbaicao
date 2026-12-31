/** 运行时配置。VITE_USE_MOCK=true 时启用 MSW 模拟后端（默认在开发环境开启，方便无模型服务时演示）。 */
export const config = {
  useMock: (import.meta.env.VITE_USE_MOCK ?? (import.meta.env.DEV ? 'true' : 'false')) === 'true',
  appName: '智鉴百草',
  tagline: '视语协同的中医健康智诊智验平台',
  /** 每 200ms 尝试取帧，约 5fps；上一帧请求未结束时跳过，避免积压。 */
  detectIntervalMs: 200,
}
