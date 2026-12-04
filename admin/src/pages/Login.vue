<template>
  <div class="login-page">
    <div class="login-card">
      <div class="login-brand">
        <div class="brand-mark"><span>¥</span></div>
        <h1 class="brand-title">小账本 · 管理端</h1>
        <p class="brand-sub">请使用管理员账号登录</p>
      </div>

      <form @submit.prevent="onSubmit" class="login-form">
        <div class="field">
          <label class="label">账号（用户名或邮箱）</label>
          <input v-model.trim="account" class="input" placeholder="输入管理员账号" autocomplete="username" />
        </div>
        <div class="field">
          <label class="label">密码</label>
          <input v-model="password" class="input" type="password" placeholder="输入密码" autocomplete="current-password" />
        </div>

        <div v-if="errorMsg" class="error-msg">{{ errorMsg }}</div>

        <button type="submit" class="btn-primary submit" :disabled="loading">
          {{ loading ? '登录中...' : '登录' }}
        </button>
      </form>

      <p class="login-tip">普通用户账号登录会提示「该账号无管理员权限」</p>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { login as apiLogin } from '../api/client'
import { useAuthStore } from '../store/auth'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()

const account = ref('')
const password = ref('')
const loading = ref(false)
const errorMsg = ref('')

async function onSubmit() {
  if (!account.value || !password.value) {
    errorMsg.value = '请输入账号和密码'
    return
  }
  loading.value = true
  errorMsg.value = ''
  try {
    const data = await apiLogin(account.value, password.value)
    if (!data || !data.access_token) throw new Error('登录响应缺少 token')
    const user = data.user || {}
    if (user.role !== 'admin') {
      // 普通用户：清掉 token 并提示
      auth.logout()
      errorMsg.value = '该账号无管理员权限'
      return
    }
    auth.login(data.access_token, user)
    const next = route.query.next ? String(route.query.next) : '/'
    router.replace(next)
  } catch (e) {
    errorMsg.value = e.message || '登录失败，请检查账号密码'
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.login-page {
  min-height: 100vh;
  display: flex; align-items: center; justify-content: center;
  background: var(--color-bg);
  padding: 24px;
}
.login-card {
  width: 100%; max-width: 400px;
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: 16px;
  padding: 36px 32px;
  box-shadow: 0 4px 16px rgba(17, 24, 39, 0.06);
}
.login-brand { text-align: center; margin-bottom: 28px; }
.brand-mark {
  width: 52px; height: 52px; border-radius: 14px;
  background: linear-gradient(135deg, #3B82F6, #2563EB);
  color: #fff; font-weight: 700; font-size: 26px;
  display: flex; align-items: center; justify-content: center;
  margin: 0 auto 12px;
}
.brand-title { font-size: 19px; font-weight: 700; margin: 0 0 4px; color: var(--color-text); }
.brand-sub { font-size: 13px; color: var(--color-text-sub); margin: 0; }
.login-form { display: flex; flex-direction: column; gap: 16px; }
.field { display: flex; flex-direction: column; }
.error-msg {
  background: #FEE2E2; color: #B91C1C;
  padding: 8px 12px; border-radius: 8px; font-size: 13px;
}
.submit { width: 100%; padding: 10px; font-size: 15px; }
.login-tip {
  margin: 18px 0 0; text-align: center;
  font-size: 12px; color: var(--color-text-sub);
}
</style>
