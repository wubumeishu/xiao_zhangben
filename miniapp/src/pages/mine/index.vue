<!-- 手机端专属：我的（账本切换 / 分类管理 / 同步状态 / 备份） -->
<template>
  <view class="page" :class="themeStore.themeClass">
    <view class="page-head">
      <text class="page-title">我的</text>
    </view>
    <view class="page-body">
      <!-- 账号卡片（Local-First：未登录也可纯本地使用） -->
      <view v-if="!auth.isLoggedIn" class="mine-card account-card" @click="$emit('open-auth')">
        <view class="mine-card-icon account-icon"><text>☁</text></view>
        <view class="mine-card-info">
          <text class="mine-card-label">纯本地模式</text>
          <text class="mine-card-value">登录开启云端同步</text>
        </view>
        <view class="account-login-btn"><text>登录 / 注册</text></view>
      </view>
      <view v-else class="mine-card account-card account-card-authed" @click="openProfileModal = true">
        <!-- Phase 6B：圆形头像（失败回退默认图标） -->
        <view class="mine-card-avatar">
          <image v-if="auth.avatarSrc" class="mine-card-avatar-img" :src="auth.avatarSrc" mode="aspectFill" />
          <text v-else>{{ avatarText }}</text>
        </view>
        <view class="mine-card-info">
          <text class="mine-card-label">当前账号</text>
          <text class="mine-card-value">{{ auth.displayName }}</text>
          <text class="account-sub">{{ auth.user.username ? auth.user.username : (auth.user.email || '未绑定邮箱') }}</text>
          <!-- Phase 6B：微信绑定状态标签 -->
          <text class="account-wx-tag" :class="{ 'is-bound': auth.wechatBound }">
            {{ auth.wechatBound ? '已绑定微信' : '未绑定微信' }}
          </text>
          <view class="account-sync-line">
            <text class="sync-live" :class="{ busy: syncing }">{{ conflictCount > 0 ? '有 ' + conflictCount + ' 条差异待处理' : (syncing ? '同步中...' : '已同步') }}</text>
            <view class="sync-live-btn" @click.stop="manualSyncNow"><text>立即同步</text></view>
          </view>
        </view>
        <view class="account-logout-btn" @click.stop="confirmLogout"><text>退出</text></view>
      </view>

      <!-- 差异清单入口（有冲突时显示） -->
      <view v-if="conflictCount > 0" class="mine-card conflict-entry" @click="$emit('open-conflict')">
        <view class="mine-card-icon conflict-icon"><text>⚠</text></view>
        <view class="mine-card-info">
          <text class="mine-card-label">差异清单</text>
          <text class="mine-card-value">有 {{ conflictCount }} 条待处理</text>
        </view>
        <text class="mine-card-arrow">›</text>
      </view>

      <view class="mine-card" @click="$emit('open-ledger-sheet')">
        <view class="mine-card-icon"><text>💰</text></view>
        <view class="mine-card-info">
          <text class="mine-card-label">当前账本</text>
          <text class="mine-card-value">{{ ledgerName }}</text>
        </view>
        <text class="mine-card-arrow">›</text>
      </view>

      <view class="mine-card" @click="$emit('open-category-mgr')">
        <view class="mine-card-icon"><text>⚙</text></view>
        <view class="mine-card-info">
          <text class="mine-card-label">分类管理</text>
          <text class="mine-card-value">支出 / 收入分类</text>
        </view>
        <text class="mine-card-arrow">›</text>
      </view>

      <view class="mine-card" @click="$emit('open-bill-import')">
        <view class="mine-card-icon"><text>🧾</text></view>
        <view class="mine-card-info">
          <text class="mine-card-label">导入外部账单</text>
          <text class="mine-card-value">一键导入流水</text>
        </view>
        <text class="mine-card-arrow">›</text>
      </view>

      <view class="mine-card" @click="openXlsxTool">
        <view class="mine-card-icon"><text>📊</text></view>
        <view class="mine-card-info">
          <text class="mine-card-label">XLSX 表格导入</text>
          <text class="mine-card-value">银行 / 支付宝导出表格</text>
        </view>
        <text class="mine-card-arrow">›</text>
      </view>

      <view class="mine-card" @click="$emit('open-backup')">
        <view class="mine-card-icon"><text>📦</text></view>
        <view class="mine-card-info">
          <text class="mine-card-label">数据备份</text>
          <text class="mine-card-value">导出 / 导入（工具分包）</text>
        </view>
        <text class="mine-card-arrow">›</text>
      </view>

      <!-- 账户类型管理（与账本/分类管理同构的菜单项） -->
      <view class="mine-card" @click="$emit('open-type-mgr')">
        <view class="mine-card-icon"><text>💳</text></view>
        <view class="mine-card-info">
          <text class="mine-card-label">账户类型管理</text>
          <text class="mine-card-value">编辑 / 新建 / 删除类型</text>
        </view>
        <text class="mine-card-arrow">›</text>
      </view>
      <!-- Phase 6A：主题外观切换（可扩展注册表，新增主题自动列出） -->
      <view class="theme-section">
        <view class="theme-section-head">
          <text class="theme-section-title">主题外观</text>
          <text class="theme-section-hint">后续新增功能与页面将自动适配所选主题</text>
        </view>
        <view class="theme-cards">
          <view
            v-for="t in themeStore.themes"
            :key="t.id"
            class="theme-card"
            :class="{ 'is-active': themeStore.themeId === t.id }"
            @click="pickTheme(t.id)"
          >
            <view class="theme-preview">
              <view v-for="(c, ci) in t.previewColors" :key="ci" class="theme-swatch" :style="{ background: c }"></view>
            </view>
            <view class="theme-meta">
              <text class="theme-name">{{ t.name }}</text>
              <text class="theme-desc">{{ t.desc }}</text>
            </view>
            <view v-if="themeStore.themeId === t.id" class="theme-check"><text>✓</text></view>
          </view>
        </view>
      </view>
    </view>

    <!-- Phase 6B：个人资料弹窗（<page-container> 保持返回键拦截） -->
    <view v-if="openProfileModal" class="pf-backdrop" @click="openProfileModal = false">
      <ProfileModal
        @close="openProfileModal = false"
        @profile-updated="onProfileUpdated"
      />
    </view>
    <!-- 个人资料弹窗的 page-container 拦截（与主壳平级） -->
    <page-container :show="openProfileModal" @clickoverlay="openProfileModal = false" @afterleave="openProfileModal = false"></page-container>
  </view>
</template>

<script>
import { ref, computed, onMounted } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'
import { useAuthStore } from '../../store/auth.js'
import { useThemeStore } from '../../store/theme.js'
import { readConflicts, runSync, scheduleSync, onSyncStateChange, isSyncing as __isSyncNow } from '../../services/syncEngine.js'
import ProfileModal from '../../components/profile-modal.vue'


export default {
  name: 'MinePage',
  components: { ProfileModal },

  emits: ['open-ledger-sheet', 'open-category-mgr', 'open-type-mgr', 'open-auth', 'open-conflict', 'open-bill-import', 'open-backup'],
  setup() {
    const store = useLedgerStore()
    const auth = useAuthStore()
    const themeStore = useThemeStore()
    const syncing = ref(false)
    const conflictCount = ref(0)
    const openProfileModal = ref(false)
    function userIdNow() { return auth.user && auth.user.id ? auth.user.id : null }
    function refreshSync() {
      const uid = userIdNow()
      syncing.value = auth.isLoggedIn ? (function(){ try { return __isSyncNow() } catch(e){ return false } })() : false
      conflictCount.value = uid ? readConflicts(uid).length : 0
    }
    let _unsub = null
    function manualSyncNow() {
      const uid = userIdNow()
      if (!uid || !auth.isLoggedIn) return
      runSync(auth, store, uid).then(() => refreshSync()).catch(() => {})
    }    function confirmLogout() {
      uni.showModal({
        title: '退出登录',
        content: '退出后本地账本与流水数据保留，仅清除登录态。确定？',
        confirmText: '退出',
        confirmColor: '#EF4444',
        success: (res) => {
          if (res.confirm) {
            auth.logout()
            uni.showToast({ title: '已退出（本地数据保留）', icon: 'none' })
          }
        },
      })
    }
    function onProfileUpdated() {
      // profile-modal 保存资料后，刷新同步状态（nickname/avatar 变更不影响同步游标）
      refreshSync()
    }
    const avatarText = computed(() => {
      const u = auth.user
      const ch = (u && (u.nickname || u.username || u.email)) ? String(u.nickname || u.username || u.email).slice(0,1).toUpperCase() : '?'
      return ch
    })

    const ledgerName = computed(() => {
      const l = store.activeLedger
      return l ? l.name : '默认账本'
    })
    function openXlsxTool() {
      // 「工具」分包：主包零 xlsx 依赖，分包加载时才引 SheetJS
      uni.navigateTo({ url: '/pages-tools/xlsx-import' })
    }
    // Phase 6A：主题外观即时切换 + 持久化 + 原生导航栏同步
    function pickTheme(id) {
      themeStore.setTheme(id)
      themeStore.applyNativeNavBar()
    }
    onMounted(() => {
      refreshSync()
      _unsub = onSyncStateChange(() => refreshSync())
      if (auth.isLoggedIn) scheduleSync(auth, store, userIdNow(), true)
    })
    return {
      ledgerName, openXlsxTool, auth, confirmLogout, avatarText,
      syncing, conflictCount, manualSyncNow, themeStore, pickTheme,
      openProfileModal, onProfileUpdated,
    }
  },
}
</script>

<style scoped>
.page { display: flex; flex-direction: column; min-height: 100%; background: var(--xzb-bg-page); }
.page-head { padding: 16px 16px 8px; }
.page-title { font-size: 20px; font-weight: 700; color: var(--xzb-text-primary); }
.page-body { flex: 1; padding: 8px 16px 90px; display: flex; flex-direction: column; gap: 10px; }
.mine-card {
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: var(--xzb-radius-card);
  box-shadow: var(--xzb-shadow-card);
  padding: 14px 16px;
  display: flex; align-items: center; gap: 12px;
  cursor: pointer;
}
.mine-card:active { background: var(--xzb-bg-subtle); }
/* 账号卡片 */
.account-card { position: relative; overflow: hidden; }
.account-card-authed { border-color: var(--xzb-ai-banner-border); background: var(--xzb-bg-card); }
.account-icon { background: var(--xzb-ai-banner-bg) !important; }
.mine-card-avatar {
  width: 40px; height: 40px; border-radius: 50%;
  background: var(--xzb-primary); color: var(--xzb-primary-text);
  display: flex; align-items: center; justify-content: center;
  font-size: 18px; font-weight: 700; flex-shrink: 0;
  overflow: hidden;
}
.mine-card-avatar-img {
  width: 100%; height: 100%;
}
.account-wx-tag {
  font-size: 11px;
  margin-top: 2px;
  padding: 1px 6px;
  border-radius: 6px;
  align-self: flex-start;
  background: var(--xzb-bg-page);
  color: var(--xzb-text-muted);
}
.account-wx-tag.is-bound {
  background: #F0FAF4;
  color: #07C160;
}
.account-sub { font-size: 11px; color: var(--xzb-text-muted); margin-top: 2px; }
.account-login-btn { padding: 6px 10px; background: var(--xzb-primary); color: var(--xzb-primary-text); font-size: 12px; font-weight: 600; border-radius: var(--xzb-radius-btn); }
.account-logout-btn { padding: 6px 10px; background: var(--xzb-expense-card-bg); color: var(--xzb-expense-card-text); font-size: 12px; font-weight: 600; border-radius: var(--xzb-radius-btn); cursor: pointer; }
.mine-card-icon {
  width: 38px; height: 38px; border-radius: var(--xzb-radius-btn);
  background: var(--xzb-bg-subtle);
  display: flex; align-items: center; justify-content: center;
  font-size: 18px;
}
.mine-card-info { flex: 1; display: flex; flex-direction: column; gap: 2px; }
.mine-card-label { font-size: 12px; color: var(--xzb-text-muted); }
.mine-card-value { font-size: 14px; color: var(--xzb-text-primary); font-weight: 500; }
.mine-card-value.sync-ok { color: var(--xzb-income-text, #10B981); }
.mine-card-arrow { font-size: 18px; color: var(--xzb-text-muted); }
.mine-card-dot { width: 8px; height: 8px; border-radius: 50%; }
.sync-dot-green { background: var(--xzb-income-text, #10B981); }
/* 同步状态行 + 差异入口 */
.account-sync-line { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.sync-live { font-size: 11px; color: var(--xzb-income-text, #10B981); }
.sync-live.busy { color: #F59E0B; }
.sync-live-btn { font-size: 11px; color: var(--xzb-primary); font-weight: 600; background: var(--xzb-primary-bg); padding: 2px 8px; border-radius: var(--xzb-radius-btn); cursor: pointer; }
.sync-live-btn:active { background: var(--xzb-primary-bg); }
.conflict-entry { border-color: var(--xzb-expense-card-bg); background: var(--xzb-expense-card-bg); }
.conflict-entry .conflict-icon { background: var(--xzb-expense-card-bg); }
.conflict-entry .mine-card-value { color: var(--xzb-expense-card-text); font-weight: 600; }

/* Phase 6A：主题外观卡片区 */
.theme-section { margin-top: 6px; }
.theme-section-head { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px 8px; }
.theme-section-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.theme-section-hint { font-size: 11px; color: var(--xzb-text-muted); line-height: 1.5; }
.theme-cards { display: flex; flex-direction: column; gap: 10px; }
.theme-card {
  display: flex; align-items: center; gap: 12px;
  background: var(--xzb-bg-card);
  border: 2px solid var(--xzb-border);
  border-radius: var(--xzb-radius-card);
  box-shadow: var(--xzb-shadow-card);
  padding: 12px 14px;
  cursor: pointer;
}
.theme-card.is-active { border-color: var(--xzb-primary); }
.theme-card:active { background: var(--xzb-bg-subtle); }
.theme-preview { display: flex; gap: 4px; flex-shrink: 0; }
.theme-swatch { width: 18px; height: 18px; border-radius: 5px; border: 1px solid rgba(15,23,42,0.08); }
.theme-meta { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.theme-name { font-size: 14px; font-weight: 600; color: var(--xzb-text-primary); }
.theme-desc { font-size: 11px; color: var(--xzb-text-muted); line-height: 1.4; }
.theme-check {
  width: 22px; height: 22px; border-radius: 50%;
  background: var(--xzb-primary); color: var(--xzb-primary-text);
  display: flex; align-items: center; justify-content: center;
  font-size: 13px; font-weight: 700; flex-shrink: 0;
}

/* Phase 6B：个人资料弹窗遮罩 */
.pf-backdrop {
  position: fixed;
  top: 0; left: 0; right: 0; bottom: 0;
  background: rgba(0,0,0,.35);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}
</style>