/**
 * Pinia Store：认证状态（user / accessToken / refreshToken / isLoggedIn）。
 * 持久化到 localStorage（key: xzb_auth）。退出登录只清登录态，绝不清本地账本/流水数据。
 */
import { defineStore } from 'pinia'
import { readAuthState, writeAuthState, clearAuthState, setAccessToken } from '../api/request.js'
import * as authApi from '../api/auth.js'

const PERSIST_KEY = 'xzb_auth'

export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null,
    accessToken: '',
    refreshToken: '',
    isLoggedIn: false,
    initializing: false,
  }),

  getters: {
    /** 展示用账号（用户名优先，其次邮箱） */
    displayAccount: (state) => {
      if (!state.user) return ''
      return state.user.username || state.user.email || ''
    },
  },

  actions: {
    _persist() {
      if (this.isLoggedIn && this.accessToken && this.refreshToken) {
        writeAuthState({
          user: this.user,
          accessToken: this.accessToken,
          refreshToken: this.refreshToken,
          savedAt: Date.now(),
        })
      } else {
        clearAuthState()
      }
    },

    _applyLoginResult(data) {
      if (!data || !data.access_token || !data.refresh_token || !data.user) {
        throw new Error('登录响应缺少必要字段')
      }
      this.user = data.user
      this.accessToken = data.access_token
      this.refreshToken = data.refresh_token
      this.isLoggedIn = true
      this._persist()
      return this.user
    },

    /**
     * 初始化：从 localStorage 恢复登录态。
     * Local-First 铁律：恢复失败静默，不影响本地功能。
     */
    async initAuth() {
      if (this.initializing) return
      this.initializing = true
      try {
        const saved = readAuthState()
        if (saved && saved.accessToken && saved.refreshToken) {
          this.accessToken = saved.accessToken
          this.refreshToken = saved.refreshToken
          this.user = saved.user || null
          this.isLoggedIn = true
          // 尽力校验 /me；失败则静默保持本地登录态（避免闪退）
          const res = await authApi.me()
          if (res.ok && res.data && res.data.id) {
            this.user = res.data
            this.isLoggedIn = true
            this._persist()
          } else if (res.status === 401 && res.authExpired) {
            // 刷新已失败 → 清登录态（数据保留）
            this._logoutLocal()
          }
          // 其余网络错误：保持已恢复状态（离线可用）
        }
      } catch (e) {
        // 静默：网络异常不应阻塞 App
      } finally {
        this.initializing = false
      }
    },

    /** 登录（用户名或邮箱 + 密码） */
    async login(account, password) {
      const res = await authApi.login({ account, password })
      if (res.ok && res.data && res.data.access_token) {
        this._applyLoginResult(res.data)
        return { ok: true, user: this.user }
      }
      return { ok: false, status: res.status, error: res.error || '登录失败' }
    },

    /** 注册（成功后自动登录） */
    async register(username, email, password) {
      const res = await authApi.register({ username, email, password })
      if (res.ok && res.data && res.data.access_token) {
        this._applyLoginResult(res.data)
        return { ok: true, user: this.user }
      }
      return { ok: false, status: res.status, error: res.error || '注册失败' }
    },

    /**
     * 退出登录：只清除 Token 与登录态。
     * Local-First 铁律：绝不触碰 ledgers/accounts/categories/transactions/budgets。
     */
    _logoutLocal() {
      this.user = null
      this.accessToken = ''
      this.refreshToken = ''
      this.isLoggedIn = false
      clearAuthState()
    },

    async logout() {
      this._logoutLocal()
      return { ok: true }
    },

    /** 手动刷新 access token（供 Phase 3 同步调用） */
    async refreshAccessToken() {
      if (!this.refreshToken) return { ok: false, error: 'NO_REFRESH_TOKEN' }
      const res = await authApi.refresh(this.refreshToken)
      if (res.ok && res.data && res.data.access_token) {
        this.accessToken = res.data.access_token
        setAccessToken(res.data.access_token)
        return { ok: true }
      }
      this._logoutLocal()
      return { ok: false, error: res.error || '刷新失败' }
    },
  },
})
