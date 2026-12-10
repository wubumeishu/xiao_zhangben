/**
 * Pinia Store：认证状态（user / accessToken / refreshToken / isLoggedIn）。
 * 持久化到 localStorage（key: xzb_auth）。退出登录只清登录态，绝不清本地账本/流水数据。
 */
import { defineStore } from 'pinia'
import { readAuthState, writeAuthState, clearAuthState, setAccessToken } from '../api/request.js'
import * as authApi from '../api/auth.js'
import { useThemeStore } from './theme.js'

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
    /** 展示用昵称（nickname 优先，其次 displayAccount） */
    displayName: (state) => {
      if (!state.user) return ''
      return state.user.nickname || state.user.username || state.user.email || ''
    },
    /** 是否已绑定微信 */
    wechatBound: (state) => {
      if (!state.user) return false
      return !!state.user.wechat_bound
    },
    /** 头像 URL（已拼接完整 URL，可直接用于 <image src>） */
    avatarSrc: (state) => {
      if (!state.user || !state.user.avatar_url) return ''
      return authApi.resolveAvatarUrl(state.user.avatar_url)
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

    /**
     * Phase 6D：主题外观云端同步。
     * 调用方：theme.vue（切换主题后）+ wechatBind / wechatBindExisting / refreshAccessToken
     * 成功更新 user.theme 后，调用 _syncThemeFromUser 对齐本地主题。
     * 失败静默，不影响主流程。
     */
    async _pushThemeToCloud(themeId) {
      if (!this.isLoggedIn || !this.user) return
      if (!themeId || (themeId !== this.user.theme)) {
        // 已是最新或非法值，跳过
        if (themeId && themeId === this.user.theme) return
      }
      try {
        const res = await authApi.updateProfile({ theme: themeId })
        if (res && res.ok && res.data && res.data.theme) {
          this.user = Object.assign({}, this.user, res.data)
          this._persist()
          this._syncThemeFromUser()
        }
      } catch (e) {
        // 静默：云同步失败不影响本地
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
      // Phase 6D：登录成功 / me 刷新后，若云端返回有效 theme 且与本地不一致，自动同步应用
      this._syncThemeFromUser()
      return this.user
    },

    /**
     * Phase 6D：从 user.theme 拉取云端主题并应用本地（若有效且与本地不一致）。
     * 仅在登录态生效；非法 theme 值由 theme store 自动回退默认，不破坏本地。
     */
    _syncThemeFromUser() {
      if (!this.isLoggedIn || !this.user || !this.user.theme) return
      try {
        const remote = String(this.user.theme)
        if (remote === 'pure-white' || remote === 'minimalist') {
          const themeStore = useThemeStore()
          if (remote !== themeStore.themeId) {
            themeStore.setTheme(remote)
            themeStore.applyNativeNavBar()
          }
        }
      } catch (e) {
        // 静默：主题同步失败不影响登录流程
      }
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
     * Phase 6B：微信一键登录（uni.login code → /api/auth/wechat-login）
     * 成功后与账号密码登录态完全一致（Store 内 user / token 统一）。
     * 503（未配置微信凭据）或网络失败 → 返回 { ok: false } 供 UI 友好提示。
     */
    async wechatLogin() {
      // uni.login 获取 code
      let code
      try {
        const loginRes = await new Promise((resolve, reject) => {
          uni.login({
            provider: 'weixin',
            success: (res) => resolve(res),
            fail: (err) => reject(err),
          })
        })
        code = loginRes.code
        if (!code) throw new Error('uni.login 未返回 code')
      } catch (e) {
        return { ok: false, error: '微信授权失败，请检查小程序配置或改用账号密码登录' }
      }

      const res = await authApi.wechatLogin(code)
      if (res.ok && res.data && res.data.token) {
        // wechat-login 只返回 access token（无 refresh token），用 access token 持久化
        this.user = res.data.user
        this.accessToken = res.data.token
        this.refreshToken = res.data.token  // 复用 access token 作为 refresh（简化；后续可扩展）
        this.isLoggedIn = true
        this._persist()
        return { ok: true, user: this.user, isNewUser: res.data.is_new_user === true }
      }
      // 503 未配置 / 400 微信错误
      const errMsg = res.error || '微信登录失败'
      return { ok: false, status: res.status, error: errMsg }
    },

    /**
     * Phase 6B：已登录网页账号绑定当前微信
     */
    async wechatBind() {
      let code
      try {
        const loginRes = await new Promise((resolve, reject) => {
          uni.login({
            provider: 'weixin',
            success: (res) => resolve(res),
            fail: (err) => reject(err),
          })
        })
        code = loginRes.code
      } catch (e) {
        return { ok: false, error: '微信授权失败' }
      }
      const res = await authApi.wechatBind(code)
      if (res.ok && res.data && res.data.user) {
        this.user = res.data.user
        this._persist()
        return { ok: true }
      }
      return { ok: false, status: res.status, error: res.error || '绑定失败' }
    },

    /**
     * Phase 6B：已登录微信账号绑定已有网页账号
     * 成功后切换 Token 到目标网页账号，重置本地账号缓存。
     */
    async wechatBindExisting(payload) {
      const res = await authApi.wechatBindExisting(payload)
      if (res.ok && res.data && res.data.token) {
        this.user = res.data.user
        this.accessToken = res.data.token
        this.refreshToken = res.data.token
        this.isLoggedIn = true
        this._persist()
        return { ok: true, user: this.user }
      }
      return { ok: false, status: res.status, error: res.error || '绑定失败' }
    },

    /**
     * Phase 6B：上传头像
     * @param {string} filePath 本地临时文件路径
     */
    async uploadAvatar(filePath) {
      const res = await authApi.uploadAvatar(filePath)
      if (res.ok && res.data && res.data.user) {
        this.user = res.data.user
        this._persist()
        return { ok: true, avatarUrl: res.data.avatar_url }
      }
      return { ok: false, status: res.status, error: res.error || '头像上传失败' }
    },

    /**
     * Phase 6B：更新资料（nickname / avatar_url）
     */
    async updateProfile(payload) {
      const res = await authApi.updateProfile(payload)
      if (res.ok && res.data) {
        this.user = res.data
        this._persist()
        return { ok: true, user: res.data }
      }
      return { ok: false, status: res.status, error: res.error || '资料更新失败' }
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
