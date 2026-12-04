import { defineStore } from 'pinia'

const TOKEN_KEY = 'xzb_admin_token'
const USER_KEY = 'xzb_admin_user'

function readToken() {
  try { return localStorage.getItem(TOKEN_KEY) || '' } catch (e) { return '' }
}
function readUser() {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? JSON.parse(raw) : null
  } catch (e) { return null }
}

export const useAuthStore = defineStore('adminAuth', {
  state: () => ({
    token: readToken(),
    user: readUser(),
  }),
  getters: {
    isLoggedIn: (s) => !!s.token && !!s.user,
    isAdmin: (s) => s.user && s.user.role === 'admin',
    displayName: (s) => (s.user && (s.user.username || s.user.email)) || '',
  },
  actions: {
    login(token, user) {
      this.token = token
      this.user = user
      try {
        localStorage.setItem(TOKEN_KEY, token)
        localStorage.setItem(USER_KEY, JSON.stringify(user))
      } catch (e) {}
    },
    logout() {
      this.token = ''
      this.user = null
      try {
        localStorage.removeItem(TOKEN_KEY)
        localStorage.removeItem(USER_KEY)
      } catch (e) {}
    },
  },
})
