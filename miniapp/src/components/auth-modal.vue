<!-- 登录 / 注册弹层（浅色极简，与分类管理同风格） -->
<template>
  <view class="am-sheet" @click.stop>
    <view class="am-head">
      <text class="am-title">{{ auth.isLoggedIn ? '账号已登录' : '登录 / 注册' }}</text>
      <view class="am-close" @click="$emit('close')"><text>✕</text></view>
    </view>

    <!-- 未登录：登录 / 注册 Tab -->
    <template v-if="!auth.isLoggedIn">
      <view class="am-seg">
        <view class="am-seg-item" :class="{ 'is-active': tab === 'login' }" @click="tab = 'login'; error = ''"><text>登录</text></view>
        <view class="am-seg-item" :class="{ 'is-active': tab === 'register' }" @click="tab = 'register'; error = ''"><text>注册</text></view>
      </view>

      <!-- 登录表单 -->
      <view v-if="tab === 'login'" class="am-form">
        <view class="am-field">
          <text class="am-label">账号</text>
          <input class="am-input" v-model="loginForm.account" placeholder="用户名或邮箱" :focus="true" @confirm="submitLogin" />
        </view>
        <view class="am-field">
          <text class="am-label">密码</text>
          <input class="am-input" v-model="loginForm.password" type="password" placeholder="请输入密码" @confirm="submitLogin" />
        </view>
        <text v-if="error" class="am-error">{{ error }}</text>
        <view class="am-submit" :class="{ 'is-busy': busy }" @click="submitLogin"><text>{{ busy ? '登录中…' : '登录' }}</text></view>
        <text class="am-tip">不登录也可纯本地使用，登录后开启云端备份与多端同步</text>
      </view>

      <!-- 注册表单 -->
      <view v-else class="am-form">
        <view class="am-field">
          <text class="am-label">用户名 <text class="am-opt">（选填）</text></text>
          <input class="am-input" v-model="regForm.username" placeholder="如：xiaoming" />
        </view>
        <view class="am-field">
          <text class="am-label">邮箱 <text class="am-opt">（选填）</text></text>
          <input class="am-input" v-model="regForm.email" placeholder="name@example.com" />
        </view>
        <view class="am-field">
          <text class="am-label">密码 <text class="am-req">必填</text></text>
          <input class="am-input" v-model="regForm.password" type="password" placeholder="至少 6 位" @confirm="submitRegister" />
        </view>
        <text v-if="error" class="am-error">{{ error }}</text>
        <view class="am-submit" :class="{ 'is-busy': busy }" @click="submitRegister"><text>{{ busy ? '注册中…' : '注册并登录' }}</text></view>
        <text class="am-tip">用户名和邮箱至少填一个；不登录也可纯本地使用，登录后开启云端备份与多端同步</text>
      </view>
    </template>

    <!-- 已登录：账号信息 + 退出 -->
    <template v-else>
      <view class="am-account">
        <view class="am-account-avatar"><text>{{ avatarText }}</text></view>
        <view class="am-account-info">
          <text class="am-account-name">{{ auth.user.username || auth.user.email }}</text>
          <text class="am-account-sub">{{ auth.user.email || '未绑定邮箱' }}</text>
          <text class="am-account-tag">已登录（同步功能待开启）</text>
        </view>
      </view>
      <view class="am-actions">
        <view class="am-logout" @click="logout"><text>退出登录</text></view>
      </view>
    </template>
  </view>
</template>

<script>
import { ref, reactive, computed } from 'vue'
import { useAuthStore } from '../store/auth.js'

export default {
  name: 'AuthModal',
  emits: ['close'],
  setup(props, { emit }) {
    const auth = useAuthStore()
    const tab = ref('login')
    const busy = ref(false)
    const error = ref('')

    const loginForm = reactive({ account: '', password: '' })
    const regForm = reactive({ username: '', email: '', password: '' })

    const avatarText = computed(() => {
      const u = auth.user
      const ch = u ? String(u.username || u.email || '?').slice(0, 1).toUpperCase() : '?'
      return ch
    })

    function httpMessage(status, fallback) {
      switch (status) {
        case 401: return fallback || '账号或密码错误'
        case 403: return '账号已被禁用'
        case 409: return '账号已存在，请直接登录'
        case 400: return '参数不完整，请检查输入'
        default: return fallback || '网络异常，请稍后重试'
      }
    }

    async function submitLogin() {
      const account = String(loginForm.account || '').trim()
      const password = String(loginForm.password || '')
      if (!account) { error.value = '请输入账号（用户名或邮箱）'; return }
      if (!password) { error.value = '请输入密码'; return }
      busy.value = true
      error.value = ''
      const res = await auth.login(account, password)
      busy.value = false
      if (res.ok) {
        uni.showToast({ title: '登录成功', icon: 'success' })
        // 保持弹层打开展示账号信息；也可自动关闭。选择自动关闭，减少遮挡
        emit('close')
      } else {
        error.value = httpMessage(res.status, res.error)
      }
    }

    async function submitRegister() {
      const username = String(regForm.username || '').trim()
      const email = String(regForm.email || '').trim()
      const password = String(regForm.password || '')
      if (!username && !email) { error.value = '用户名和邮箱至少填一个'; return }
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { error.value = '邮箱格式不正确'; return }
      if (password.length < 6) { error.value = '密码至少 6 位'; return }
      busy.value = true
      error.value = ''
      const res = await auth.register(username, email, password)
      busy.value = false
      if (res.ok) {
        uni.showToast({ title: '注册成功，已自动登录', icon: 'success' })
        // 重置表单
        regForm.username = ''; regForm.email = ''; regForm.password = ''
        emit('close')
      } else {
        // 409 账号/邮箱已存在 → 切到登录 Tab，预填账号
        if (res.status === 409) {
          tab.value = 'login'
          loginForm.account = username || email
          error.value = '该账号已注册，请直接登录'
        } else {
          error.value = httpMessage(res.status, res.error)
        }
      }
    }

    function logout() {
      uni.showModal({
        title: '退出登录',
        content: '退出后本地账本与流水数据保留，仅清除登录态。确定？',
        confirmText: '退出',
        confirmColor: '#EF4444',
        success: (res) => {
          if (res.confirm) {
            auth.logout()
            uni.showToast({ title: '已退出（本地数据保留）', icon: 'none' })
            // 切回登录 Tab，方便重新登录
            tab.value = 'login'
            error.value = ''
            loginForm.account = ''; loginForm.password = ''
            regForm.username = ''; regForm.email = ''; regForm.password = ''
          }
        },
      })
    }

    return {
      auth, tab, busy, error,
      loginForm, regForm, avatarText,
      submitLogin, submitRegister, logout,
    }
  },
}
</script>

<style scoped>
.am-sheet {
  width: 100%; max-width: 380px;
  background: var(--xzb-bg-card);
  border-radius: 14px;
  padding: 16px;
  max-height: 84vh;
  overflow-y: auto;
  box-shadow: 0 8px 28px rgba(17,24,39,.12);
}
.am-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.am-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.am-close {
  width: 28px; height: 28px; border-radius: 8px;
  background: var(--xzb-bg-page); color: var(--xzb-text-secondary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; font-size: 12px;
}
.am-close:active { background: var(--xzb-border); }

/* Tab 切换（与分类管理 cm-seg 同构） */
.am-seg {
  display: flex;
  background: var(--xzb-bg-page);
  border-radius: 10px;
  overflow: hidden;
  margin-bottom: 14px;
}
.am-seg-item {
  flex: 1;
  text-align: center;
  padding: 8px 0;
  font-size: 13px;
  color: var(--xzb-text-secondary);
  cursor: pointer;
}
.am-seg-item.is-active {
  background: var(--xzb-bg-card);
  color: var(--xzb-primary);
  font-weight: 600;
  border-radius: 10px;
}

.am-form { display: flex; flex-direction: column; gap: 10px; }
.am-field { display: flex; flex-direction: column; gap: 4px; }
.am-label { font-size: 12px; color: var(--xzb-text-secondary); }
.am-opt { color: var(--xzb-text-muted); font-size: 11px; }
.am-req { color: var(--xzb-expense-card-text, #EF4444); font-size: 11px; }
.am-input {
  font-size: 14px;
  color: var(--xzb-text-primary);
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 8px;
  padding: 9px 12px;
  outline: none;
}
.am-input:focus { border-color: var(--xzb-primary); }

.am-error {
  font-size: 12px;
  color: var(--xzb-expense-card-text, #EF4444);
  background: var(--xzb-expense-card-bg);
  border-radius: 8px;
  padding: 8px 10px;
  line-height: 1.4;
}

.am-submit {
  margin-top: 4px;
  padding: 11px;
  text-align: center;
  background: var(--xzb-primary);
  color: var(--xzb-primary-text, #FFFFFF);
  font-size: 14px;
  font-weight: 600;
  border-radius: 10px;
  cursor: pointer;
}
.am-submit:active { background: var(--xzb-primary-text); }
.am-submit.is-busy { opacity: 0.7; pointer-events: none; }

.am-tip {
  font-size: 11px;
  color: var(--xzb-text-muted);
  line-height: 1.5;
  text-align: center;
  padding: 0 4px 2px;
}

/* 已登录账号卡 */
.am-account {
  display: flex; align-items: center; gap: 12px;
  padding: 14px;
  background: var(--xzb-bg-page);
  border-radius: 12px;
  margin-bottom: 12px;
}
.am-account-avatar {
  width: 44px; height: 44px; border-radius: 50%;
  background: var(--xzb-primary); color: #fff;
  display: flex; align-items: center; justify-content: center;
  font-size: 18px; font-weight: 700;
  flex-shrink: 0;
}
.am-account-info { flex: 1; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.am-account-name { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.am-account-sub { font-size: 12px; color: var(--xzb-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.am-account-tag { font-size: 11px; color: var(--xzb-primary); background: var(--xzb-primary-bg); padding: 2px 8px; border-radius: 8px; align-self: flex-start; margin-top: 2px; }
.am-actions { display: flex; flex-direction: column; gap: 8px; }
.am-logout {
  padding: 10px;
  text-align: center;
  background: var(--xzb-expense-card-bg);
  color: var(--xzb-expense-card-text, #EF4444);
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
.am-logout:active { background: #FECACA; }
</style>
