import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

// 开发期代理(生产环境由 5008 的 frontend_server.py 负责代理与 WebSocket 桥接):
//   /api/ai_doctor/* -> AI 中医问诊服务(含语音 WebSocket,端口 5003)
//   /api/*、/static/* -> 大项目后端(端口 5188)
// 默认指向本机服务,可用 VITE_API_TARGET 覆盖为其他地址。
const API_TARGET = process.env.VITE_API_TARGET ?? 'http://127.0.0.1:5188'
const AI_DOCTOR_TARGET = process.env.VITE_AI_DOCTOR_TARGET ?? 'http://127.0.0.1:5003'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: {
      '/api/ai_doctor': {
        target: AI_DOCTOR_TARGET,
        changeOrigin: true,
        ws: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
      },
      '/api': { target: API_TARGET, changeOrigin: true },
      '/static': { target: API_TARGET, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'echarts', test: /node_modules[\\/](echarts|zrender|echarts-for-react)[\\/]/ },
            { name: 'graph', test: /node_modules[\\/](react-force-graph-2d|force-graph|d3-.*)[\\/]/ },
            { name: 'motion', test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/ },
          ],
        },
      },
    },
  },
})
