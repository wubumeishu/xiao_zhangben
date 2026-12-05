import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// Phase 4A-2：管理端前端
// 开发端口固定 5175；/api 代理到本地后端 8096（本地与生产统一请求 /api/...，零跨域）
// build.minify='esbuild' + sourcemap=false 避免打包 OOM（与 client/ 保持一致）
export default defineConfig(({ mode }) => ({
  // 生产构建挂在 /admin/ 子路径下（Nginx 托管）；开发保持根路径
  base: mode === 'production' ? '/admin/' : '/',
  plugins: [vue()],
  server: {
    host: true,  // 绑定 0.0.0.0，IPv4/IPv6/局域网均可访问（默认只监听 ::1，127.0.0.1 会拒绝连接）
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8096',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    minify: 'esbuild',
    sourcemap: false,
    chunkSizeWarningLimit: 1024,
  },
}))
