import { defineConfig } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'

// H5 端默认使用 / 为 public 目录（uni-app 约定），这里保持默认
// 静态资源目录仍为 client/static（HBuilderX 约定），vite 自动映射
// 支持通过 .env / 环境变量覆盖后端基础地址（默认 127.0.0.1:8096）
// 注意：这里 define 的值会被打进 H5 产物；拿不到时仍由 request.js 的 normalizeBaseUrl 兜底
const API_BASE = process.env.VITE_API_BASE_URL || 'http://127.0.0.1:8096'

export default defineConfig({
  plugins: [uni()],
  define: {
    'import.meta.env.VITE_API_BASE_URL': JSON.stringify(API_BASE),
    // 开发态（dev server）打印请求 URL；生产 build 默认关
    'globalThis.__XZB_DEBUG_REQUEST_URL__': JSON.stringify(process.env.NODE_ENV !== 'production'),
  },
  // 引入 echarts + xlsx 后构建体积变大，调优 terser 内存峰值避免 OOM
  build: {
    // 关 sourcemap（减小 terser 峰值内存）
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
    // echarts + xlsx 大图场景：默认 esbuild 压缩（快、省内存），不强制 terser
    minify: 'esbuild',
  },
})
