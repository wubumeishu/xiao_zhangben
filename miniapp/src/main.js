import { createSSRApp } from 'vue'
import App from './App.vue'
import { createPinia, setActivePinia } from 'pinia'
import { useAuthStore } from './store/auth.js'

const pinia = createPinia()
// 安全网：在 createApp 之前设置 active pinia
// 防止 uni-h5 在 app.use(pinia) 之前就渲染组件导致 getActivePinia() 报错
setActivePinia(pinia)

export function createApp() {
  const app = createSSRApp(App)
  app.use(pinia)
  // 恢复认证态（Local-First：失败静默，不阻塞本地功能）
  try { useAuthStore().initAuth() } catch (e) { console.warn('[auth] init failed', e) }
  return { app }
}
