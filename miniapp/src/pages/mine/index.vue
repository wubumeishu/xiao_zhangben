<!-- 手机端专属：我的（账本切换 / 分类管理 / 同步状态 / 备份） -->
<template>
  <view class="page">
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
      <view v-else class="mine-card account-card account-card-authed">
        <view class="mine-card-avatar"><text>{{ avatarText }}</text></view>
        <view class="mine-card-info">
          <text class="mine-card-label">当前账号</text>
          <text class="mine-card-value">{{ auth.user.username || auth.user.email }}</text>
          <text class="account-sub">{{ auth.user.email || '未绑定邮箱' }}</text>
          <view class="account-sync-line">
            <text class="sync-live" :class="{ busy: syncing }">{{ conflictCount > 0 ? '有 ' + conflictCount + ' 条差异待处理' : (syncing ? '同步中...' : '已同步') }}</text>
            <view class="sync-live-btn" @click.stop="manualSyncNow"><text>立即同步</text></view>
          </view>
        </view>
        <view class="account-logout-btn" @click="confirmLogout"><text>退出</text></view>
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
    </view>
  </view>
</template>

<script>
import { ref, computed, onMounted } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'
import { useAuthStore } from '../../store/auth.js'
import { readConflicts, runSync, scheduleSync, onSyncStateChange, isSyncing as __isSyncNow } from '../../services/syncEngine.js'


export default {
  name: 'MinePage',

  emits: ['open-ledger-sheet', 'open-category-mgr', 'open-type-mgr', 'open-auth', 'open-conflict', 'open-bill-import', 'open-backup'],
  setup() {
    const store = useLedgerStore()
    const auth = useAuthStore()
    const syncing = ref(false)
    const conflictCount = ref(0)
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
    const avatarText = computed(() => {
      const u = auth.user
      const ch = (u && (u.username || u.email)) ? String(u.username || u.email).slice(0,1).toUpperCase() : '?'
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
    onMounted(() => {
      refreshSync()
      _unsub = onSyncStateChange(() => refreshSync())
      if (auth.isLoggedIn) scheduleSync(auth, store, userIdNow(), true)
    })
    return { ledgerName, openXlsxTool, auth, confirmLogout, avatarText, syncing, conflictCount, manualSyncNow }
  },
}
</script>

<style scoped>
.page { display: flex; flex-direction: column; min-height: 100%; background: #F7F8FA; }
.page-head { padding: 16px 16px 8px; }
.page-title { font-size: 20px; font-weight: 700; color: #111827; }
.page-body { flex: 1; padding: 8px 16px 90px; display: flex; flex-direction: column; gap: 10px; }
.mine-card {
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 12px;
  padding: 14px 16px;
  display: flex; align-items: center; gap: 12px;
  cursor: pointer;
}
.mine-card:active { background: #F7F8FA; }
/* 账号卡片 */
.account-card { position: relative; overflow: hidden; }
.account-card-authed { border-color: #BFDBFE; background: #FFFFFF; }
.account-icon { background: #EFF6FF !important; }
.mine-card-avatar { width: 40px; height: 40px; border-radius: 50%; background: #2563EB; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 700; flex-shrink: 0; }
.account-sub { font-size: 11px; color: #9CA3AF; margin-top: 2px; }
.account-login-btn { padding: 6px 10px; background: #2563EB; color: #fff; font-size: 12px; font-weight: 600; border-radius: 8px; }
.account-logout-btn { padding: 6px 10px; background: #FEF2F2; color: #EF4444; font-size: 12px; font-weight: 600; border-radius: 8px; cursor: pointer; }
.mine-card-icon {
  width: 38px; height: 38px; border-radius: 10px;
  background: #F7F8FA;
  display: flex; align-items: center; justify-content: center;
  font-size: 18px;
}
.mine-card-info { flex: 1; display: flex; flex-direction: column; gap: 2px; }
.mine-card-label { font-size: 12px; color: #9CA3AF; }
.mine-card-value { font-size: 14px; color: #111827; font-weight: 500; }
.mine-card-value.sync-ok { color: #10B981; }
.mine-card-arrow { font-size: 18px; color: #D1D5DB; }
.mine-card-dot { width: 8px; height: 8px; border-radius: 50%; }
.sync-dot-green { background: #10B981; }
/* 同步状态行 + 差异入口 */
.account-sync-line { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.sync-live { font-size: 11px; color: #10B981; }
.sync-live.busy { color: #F59E0B; }
.sync-live-btn { font-size: 11px; color: #2563EB; font-weight: 600; background: #EFF6FF; padding: 2px 8px; border-radius: 8px; cursor: pointer; }
.sync-live-btn:active { background: #DBEAFE; }
.conflict-entry { border-color: #FECACA; background: #FEF2F2; }
.conflict-entry .conflict-icon { background: #FEF2F2; }
.conflict-entry .mine-card-value { color: #EF4444; font-weight: 600; }
</style>