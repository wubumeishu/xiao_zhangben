<!-- Phase 6B 个人资料弹窗：官方头像昵称组件 + 双端互通入口
     使用 <page-container> 保持返回键拦截体验一致（与主壳平级调用）
     外层由调用方（mine/index.vue）用 <page-container> 包裹，本组件内部无 page-container
-->
<template>
  <view class="pf-sheet" @click.stop>
    <view class="pf-head">
      <text class="pf-title">个人资料</text>
      <view class="pf-close" @click="$emit('close')"><text>✕</text></view>
    </view>

    <scroll-view class="pf-body" scroll-y>
      <!-- 头像区：整块圆形头像作为 chooseAvatar 按钮，右下角相机角标不遮挡主体 -->
      <view class="pf-avatar-section">
        <button
          class="pf-avatar-btn"
          open-type="chooseAvatar"
          @chooseavatar="onChooseAvatar"
        >
          <image
            v-if="avatarPreview"
            class="pf-avatar-img"
            :src="avatarPreview"
            mode="aspectFill"
          />
          <view v-else class="pf-avatar-placeholder">
            <text class="pf-avatar-letter">{{ avatarLetter }}</text>
          </view>
          <view class="pf-avatar-badge"><text class="pf-avatar-badge-icon">📷</text></view>
        </button>
        <view class="pf-avatar-tip">
          <text class="pf-avatar-tip-text">点击头像更换</text>
        </view>
      </view>

      <!-- 昵称区：form 包裹，兜底读取微信昵称快捷填充值 -->
      <form class="pf-nick-form" @submit="onNickFormSubmit">
        <view class="pf-field">
          <text class="pf-label">昵称</text>
          <input
            class="pf-input pf-nick-input"
            type="nickname"
            v-model="nickname"
            placeholder="点击输入或选用微信昵称"
            maxlength="30"
            @blur="onNicknameBlur"
            @input="onNicknameInput"
            @change="onNicknameChange"
          />
        </view>

        <!-- 保存资料 -->
        <button class="pf-save" :class="{ 'is-busy': saving }" type="submit">
          <text>{{ saving ? '保存中…' : '保存资料' }}</text>
        </button>
        <text v-if="saveMsg" class="pf-save-msg" :class="{ 'is-error': saveMsgError }">{{ saveMsg }}</text>
      </form>

      <!-- 分隔线 -->
      <view class="pf-divider"><text class="pf-divider-text">双端账号互通</text></view>

      <!-- 微信绑定区 -->
      <view v-if="!auth.wechatBound" class="pf-wx-section">
        <view class="pf-wx-status">
          <text class="pf-wx-status-text">未绑定微信</text>
          <text class="pf-wx-status-hint">绑定后可通过微信一键登录</text>
        </view>
        <view class="pf-wx-bind-btn" :class="{ 'is-busy': wxBinding }" @click="bindWechat">
          <text>{{ wxBinding ? '绑定中…' : '绑定当前微信' }}</text>
        </view>
        <text v-if="wxBindMsg" class="pf-wx-msg" :class="{ 'is-error': wxBindMsgError }">{{ wxBindMsg }}</text>
      </view>

      <template v-else>
        <view class="pf-wx-section pf-wx-bound">
          <view class="pf-wx-status">
            <text class="pf-wx-status-text is-bound">已绑定微信</text>
            <text class="pf-wx-status-hint">可通过微信一键登录此账号</text>
          </view>
        </view>

        <!-- 已有网页账号互通（微信新号绑定已有网页账号） -->
        <view v-if="!showBindExistingForm" class="pf-wx-existing-btn" @click="showBindExistingForm = true">
          <text>绑定已有网页端账号</text>
          <text class="pf-wx-existing-arrow">›</text>
        </view>

        <view v-else class="pf-wx-existing-form">
          <text class="pf-wx-existing-title">输入 ledger.aiyuechuan.cn 账号密码</text>
          <view class="pf-field">
            <input class="pf-input" v-model="bindExistingUsername" placeholder="用户名或邮箱" />
          </view>
          <view class="pf-field">
            <input class="pf-input" v-model="bindExistingPassword" type="password" placeholder="密码" />
          </view>
          <view class="pf-wx-existing-actions">
            <view class="pf-wx-existing-submit" :class="{ 'is-busy': wxExistingBusy }" @click="bindExistingSubmit">
              <text>{{ wxExistingBusy ? '绑定中…' : '确认绑定' }}</text>
            </view>
            <view class="pf-wx-existing-cancel" @click="showBindExistingForm = false"><text>取消</text></view>
          </view>
          <text v-if="wxExistingMsg" class="pf-wx-msg" :class="{ 'is-error': wxExistingMsgError }">{{ wxExistingMsg }}</text>
        </view>
      </template>
    </scroll-view>
  </view>
</template>

<script>
import { ref, computed } from 'vue'
import { useAuthStore } from '../store/auth.js'
import { useLedgerStore } from '../store/ledger.js'
import { runSync } from '../services/syncEngine.js'

export default {
  name: 'ProfileModal',
  emits: ['close', 'profile-updated'],
  setup(props, { emit }) {
    const auth = useAuthStore()
    const store = useLedgerStore()

    const nickname = ref(auth.user ? (auth.user.nickname || '') : '')
    const avatarPreview = ref(auth.avatarSrc || '')
    const _localAvatarPath = ref('')
    const saving = ref(false)
    const saveMsg = ref('')
    const saveMsgError = ref(false)

    const wxBinding = ref(false)
    const wxBindMsg = ref('')
    const wxBindMsgError = ref(false)

    const showBindExistingForm = ref(false)
    const bindExistingUsername = ref('')
    const bindExistingPassword = ref('')
    const wxExistingBusy = ref(false)
    const wxExistingMsg = ref('')
    const wxExistingMsgError = ref(false)

    const avatarLetter = computed(() => {
      const ch = (auth.user && (auth.user.nickname || auth.user.username)) || '?'
      return String(ch).slice(0, 1).toUpperCase()
    })

    function onChooseAvatar(e) {
      // wx.chooseAvatar 返回临时文件路径
      const tmpPath = e && e.detail && e.detail.avatarUrl
      if (!tmpPath) return
      _localAvatarPath.value = tmpPath
      avatarPreview.value = tmpPath
    }

    function onNicknameInput(e) {
      nickname.value = (e && e.detail && e.detail.value) || ''
    }

    function onNicknameBlur(e) {
      // 微信昵称自动回填：blur 时再次读取
      const val = (e && e.detail && e.detail.value) || nickname.value
      if (val !== nickname.value) nickname.value = val
    }

    function onNicknameChange(e) {
      // 微信真机「使用微信昵称」快捷填充往往只触发 change，不触发 input
      const val = (e && e.detail && e.detail.value) || nickname.value
      if (val !== nickname.value) nickname.value = val
    }

    /**
     * form submit 兜底：微信真机点选微信昵称可能只触发 form submit，
     * 此时从 e.detail.value.nickname 读取最新昵称值。
     */
    function onNickFormSubmit(e) {
      const nickVal = e && e.detail && e.detail.value && e.detail.value.nickname
      if (nickVal && nickVal !== nickname.value) {
        nickname.value = nickVal
      }
      saveProfile()
    }

    async function saveProfile() {
      saving.value = true
      saveMsg.value = ''
      saveMsgError.value = false

      const payload = {}
      const trimmedNick = nickname.value.trim()
      if (trimmedNick && trimmedNick !== (auth.user ? auth.user.nickname : '')) {
        payload.nickname = trimmedNick
      }

      // 有本地头像 → 先上传
      if (_localAvatarPath.value) {
        const upRes = await auth.uploadAvatar(_localAvatarPath.value)
        if (!upRes.ok) {
          saving.value = false
          saveMsg.value = upRes.error || '头像上传失败'
          saveMsgError.value = true
          return
        }
        _localAvatarPath.value = ''
      }

      if (Object.keys(payload).length === 0 && !_localAvatarPath.value) {
        saving.value = false
        return
      }

      if (Object.keys(payload).length > 0) {
        const res = await auth.updateProfile(payload)
        if (!res.ok) {
          saving.value = false
          saveMsg.value = res.error || '资料保存失败'
          saveMsgError.value = true
          return
        }
      }

      // 有头像上传时 auth.uploadAvatar 已更新 store.user
      saveMsg.value = '已保存'
      saveMsgError.value = false
      saving.value = false
      emit('profile-updated')
      setTimeout(() => { saveMsg.value = '' }, 2000)
    }

    async function bindWechat() {
      wxBinding.value = true
      wxBindMsg.value = ''
      wxBindMsgError.value = false
      const res = await auth.wechatBind()
      wxBinding.value = false
      if (res.ok) {
        wxBindMsg.value = '绑定成功'
        wxBindMsgError.value = false
        setTimeout(() => { wxBindMsg.value = '' }, 2000)
      } else {
        wxBindMsg.value = res.error || '绑定失败'
        wxBindMsgError.value = true
      }
    }

    async function bindExistingSubmit() {
      const username = bindExistingUsername.value.trim()
      const password = bindExistingPassword.value
      if (!username) {
        wxExistingMsg.value = '请输入账号'
        wxExistingMsgError.value = true
        return
      }
      if (!password) {
        wxExistingMsg.value = '请输入密码'
        wxExistingMsgError.value = true
        return
      }

      wxExistingBusy.value = true
      wxExistingMsg.value = ''
      wxExistingMsgError.value = false

      const res = await auth.wechatBindExisting({ username, password })
      wxExistingBusy.value = false
      showBindExistingForm.value = false
      bindExistingUsername.value = ''
      bindExistingPassword.value = ''

      if (res.ok) {
        wxExistingMsg.value = '绑定成功，已切换到网页账号'
        wxExistingMsgError.value = false
        // 重置本地账号缓存并重新触发同步（拉取原网页端全部数据）
        const uid = auth.user && auth.user.id ? auth.user.id : null
        if (uid) {
          runSync(auth, store, uid).catch(() => {})
        }
        setTimeout(() => { wxExistingMsg.value = '' }, 3000)
      } else {
        wxExistingMsg.value = res.error || '绑定失败'
        wxExistingMsgError.value = true
      }
    }

    return {
      auth, store,
      nickname, avatarPreview, avatarLetter,
      saving, saveMsg, saveMsgError,
      wxBinding, wxBindMsg, wxBindMsgError,
      showBindExistingForm, bindExistingUsername, bindExistingPassword,
      wxExistingBusy, wxExistingMsg, wxExistingMsgError,
      onChooseAvatar, onNicknameInput, onNicknameBlur, onNicknameChange, onNickFormSubmit,
      saveProfile, bindWechat, bindExistingSubmit,
    }
  },
}
</script>

<style scoped>
.pf-sheet {
  width: 100%;
  max-width: 380px;
  background: var(--xzb-bg-card);
  border-radius: 14px;
  padding: 16px;
  max-height: 84vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 8px 28px rgba(17,24,39,.12);
}

.pf-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.pf-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.pf-close {
  width: 28px; height: 28px;
  border-radius: 8px;
  background: var(--xzb-bg-page);
  color: var(--xzb-text-secondary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  font-size: 12px;
}
.pf-close:active { background: var(--xzb-border); }

.pf-body {
  flex: 1;
  max-height: calc(84vh - 60px);
}

/* 头像区：整块圆形按钮，右下角相机角标不遮挡主体 */
.pf-avatar-section {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-bottom: 14px;
}
.pf-avatar-btn {
  /* 清除微信 button 默认样式 */
  padding: 0;
  margin: 0;
  border: none;
  background: transparent;
  line-height: normal;
  position: relative;
  width: 72px;
  height: 72px;
  border-radius: 50%;
  overflow: visible;
  display: flex;
  align-items: center;
  justify-content: center;
}
.pf-avatar-btn::after { border: none; }
.pf-avatar-img {
  width: 72px; height: 72px;
  border-radius: 50%;
  background: var(--xzb-bg-subtle);
}
.pf-avatar-placeholder {
  width: 72px; height: 72px;
  border-radius: 50%;
  background: var(--xzb-primary);
  color: var(--xzb-primary-text, #FFFFFF);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28px;
  font-weight: 700;
}
/* 右下角相机角标（不遮挡头像主体） */
.pf-avatar-badge {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--xzb-primary);
  border: 2px solid var(--xzb-bg-card);
  display: flex;
  align-items: center;
  justify-content: center;
}
.pf-avatar-badge-icon {
  font-size: 12px;
  line-height: 1;
}
.pf-avatar-tip { margin-top: 6px; }
.pf-avatar-tip-text { font-size: 11px; color: var(--xzb-text-muted); white-space: nowrap; }

/* 昵称输入区（form 包裹） */
.pf-nick-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pf-field { margin-bottom: 4px; display: flex; flex-direction: column; gap: 4px; }
.pf-label { font-size: 12px; color: var(--xzb-text-secondary); }
.pf-input {
  font-size: 14px;
  color: var(--xzb-text-primary);
  background: var(--xzb-bg-subtle);
  border: 1px solid var(--xzb-border);
  border-radius: 8px;
  padding: 10px 12px;
  outline: none;
  min-height: 40px;
  box-sizing: border-box;
}
.pf-input:focus { border-color: var(--xzb-primary); }
/* 昵称专用输入框：足够高度 + 浅灰底 + 细边框，明确可交互 */
.pf-nick-input {
  background: var(--xzb-bg-subtle);
  border: 1px solid var(--xzb-border);
  min-height: 44px;
}

/* 保存按钮（button 元素，清除默认样式） */
.pf-save {
  margin: 4px 0;
  padding: 11px;
  text-align: center;
  background: var(--xzb-primary);
  color: var(--xzb-primary-text, #FFFFFF);
  font-size: 14px;
  font-weight: 600;
  border-radius: 10px;
  cursor: pointer;
  border: none;
  line-height: normal;
}
.pf-save::after { border: none; }
.pf-save:active { opacity: 0.85; }
.pf-save.is-busy { opacity: 0.7; pointer-events: none; }
.pf-save-msg { font-size: 12px; text-align: center; margin-bottom: 8px; color: var(--xzb-income-text, #10B981); }
.pf-save-msg.is-error { color: var(--xzb-expense-text, #EF4444); }

/* 分隔线 */
.pf-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 14px 0 10px;
}
.pf-divider-text { font-size: 11px; color: var(--xzb-text-muted); white-space: nowrap; }
.pf-divider::before, .pf-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--xzb-border);
}

/* 微信绑定区 */
.pf-wx-section {
  background: var(--xzb-bg-page);
  border-radius: 12px;
  padding: 12px;
}
.pf-wx-status { display: flex; flex-direction: column; gap: 2px; margin-bottom: 8px; }
.pf-wx-status-text { font-size: 13px; font-weight: 600; color: var(--xzb-text-secondary); }
.pf-wx-status-text.is-bound { color: #07C160; }
.pf-wx-status-hint { font-size: 11px; color: var(--xzb-text-muted); }

.pf-wx-bind-btn {
  padding: 9px;
  text-align: center;
  background: #07C160;
  color: #FFFFFF;
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
.pf-wx-bind-btn:active { background: #05B45A; }
.pf-wx-bind-btn.is-busy { opacity: 0.7; pointer-events: none; }
.pf-wx-msg { font-size: 12px; margin-top: 6px; color: #07C160; }
.pf-wx-msg.is-error { color: var(--xzb-expense-text, #EF4444); }

/* 绑定已有网页账号 */
.pf-wx-existing-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  background: var(--xzb-primary-bg, #EFF6FF);
  border-radius: 8px;
  margin-top: 8px;
  cursor: pointer;
  font-size: 13px;
  color: var(--xzb-primary-soft-text, #2563EB);
  font-weight: 500;
}
.pf-wx-existing-btn:active { opacity: 0.85; }
.pf-wx-existing-arrow { font-size: 14px; }

.pf-wx-existing-form {
  margin-top: 8px;
  background: var(--xzb-bg-page);
  border-radius: 12px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pf-wx-existing-title { font-size: 12px; color: var(--xzb-text-secondary); }
.pf-wx-existing-actions { display: flex; gap: 8px; }
.pf-wx-existing-submit {
  flex: 1;
  padding: 9px;
  text-align: center;
  background: var(--xzb-primary);
  color: var(--xzb-primary-text, #FFFFFF);
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
.pf-wx-existing-submit:active { opacity: 0.85; }
.pf-wx-existing-submit.is-busy { opacity: 0.7; pointer-events: none; }
.pf-wx-existing-cancel {
  padding: 9px 14px;
  text-align: center;
  background: var(--xzb-bg-page);
  border: 1px solid var(--xzb-border);
  color: var(--xzb-text-secondary);
  font-size: 13px;
  border-radius: 8px;
  cursor: pointer;
}
</style>
