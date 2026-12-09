<!--
  响应式主壳（唯一启动页）
  PC (>=768px)：220px 左侧导航 + 内容区 + 右上「+ 记一笔」按钮 -> 420px 右侧抽屉
  手机 (<768px)：底部 4 Tab（明细/报表/账户/我的）+ 中央「+」FAB -> 全屏记一笔页
-->
<template>
  <view class="shell" :class="{ 'is-desktop': isDesktop, [themeStore.themeClass]: true }">
    <!-- ===== PC 左侧导航 ===== -->
    <view v-if="isDesktop" class="sidebar">
      <view class="sidebar-brand">
        <view class="brand-mark"><text>¥</text></view>
        <text class="brand-name">小账本</text>
      </view>

      <view class="ledger-switch" @click="showLedgerSheet = true">
        <text class="ledger-switch-label">{{ activeLedgerName }}</text>
        <text class="ledger-switch-arrow">▾</text>
      </view>

      <view class="nav-list">
        <view
          v-for="n in navItems"
          :key="n.key"
          class="nav-item"
          :class="{ 'is-active': active === n.key }"
          @click="switchPage(n.key)"
        >
          <view class="nav-icon"><text>{{ n.icon }}</text></view>
          <text class="nav-label">{{ n.label }}</text>
        </view>
      </view>

      <view class="sidebar-foot">
        <view class="sync-pill" :class="{ 'is-authed': auth.isLoggedIn, 'has-conflict': syncState.conflicts > 0 }" @click="onSyncPillClick">
          <view class="sync-pill-row">
            <view class="sync-dot" :class="{ 'sync-dot-authed': auth.isLoggedIn, 'sync-dot-busy': syncState.syncing && auth.isLoggedIn }"></view>
            <text class="sync-name" :title="syncPillText">{{ syncPillText }}</text>
          </view>
          <text v-if="auth.isLoggedIn && syncState.conflicts > 0" class="sync-conflict-badge" @click.stop="openConflictModal">有 {{ syncState.conflicts }} 条差异待处理</text>
          <view v-if="auth.isLoggedIn && syncState.conflicts === 0" class="sync-actions">
            <text v-if="syncState.failed" class="sync-substatus failed" @click.stop="manualSync">同步失败（{{ syncState.failReason || '点击重试' }}）</text>
            <text v-else class="sync-substatus">{{ syncState.syncing ? '同步中...' : '已同步' }}</text>
            <view class="sync-now-btn" @click.stop="manualSync"><text>立即同步</text></view>
          </view>
        </view>
        <view class="quick-entry" @click="showCategoryManager = true">
          <view class="qe-icon"><text>⚙</text></view>
          <text class="quick-entry-label">分类管理</text>
        </view>
        <view class="quick-entry" @click="showTypeMgr = true">
          <view class="qe-icon"><text>💳</text></view>
          <text class="quick-entry-label">账户类型</text>
        </view>
      </view>
    </view>

    <!-- ===== 内容区 ===== -->
    <view class="content">
      <!-- 自定义顶部导航栏（fixed，对齐微信胶囊 + 状态栏避让，修复真机遮挡） -->
      <view v-if="!isDesktop" class="mp-nav" :style="{ paddingTop: navMetrics.statusBarHeight + 'px' }">
        <view class="mp-nav-row" :style="{ height: navMetrics.navBarHeight + 'px', paddingRight: navMetrics.capsuleRight + 'px' }">
          <text class="mp-nav-title">{{ activePageTitle }}</text>
          <view class="mobile-quick" @click="showLedgerSheet = true">
            <text class="mobile-quick-label">{{ activeLedgerName }}</text>
            <text class="mobile-quick-arrow">▾</text>
          </view>
        </view>
      </view>

      <!-- 手机：非 Tab 页（流水/预算独立页）返回栏（在自定义导航栏下方） -->
      <view v-if="!isDesktop && !isTabPage(active)" class="mobile-backbar">
        <view class="backbar-btn" @click="goBack"><text>← 返回</text></view>
        <text class="backbar-title">{{ activePageTitle }}</text>
        <view class="backbar-spacer"></view>
      </view>



      <!-- 页面内容 -->
      <scroll-view class="page-host" scroll-y :style="pageHostStyle">
        <OverviewPage
          v-if="active === 'overview'"
          @view-all="switchPage('transactions')"
        />
        <TransactionsPage v-else-if="active === 'transactions'" />
        <BudgetPage v-else-if="active === 'budget'" />
        <!-- 报表 Tab：内含 报表 / 预算 双子 Tab（手机端预算入口） -->
        <template v-else-if="active === 'reports'">
          <view class="sub-tab-bar">
            <view
              class="sub-tab"
              :class="{ 'is-active': reportsSubTab === 'report' }"
              @click="reportsSubTab = 'report'"
            >
              <text>报表</text>
            </view>
            <view
              class="sub-tab"
              :class="{ 'is-active': reportsSubTab === 'budget' }"
              @click="reportsSubTab = 'budget'"
            >
              <text>预算</text>
            </view>
          </view>
          <ReportsPage v-if="reportsSubTab === 'report'" />
          <BudgetPage v-else />
        </template>
        <AccountsPage v-else-if="active === 'accounts'" />
        <template v-else-if="active === 'mine'">
          <MinePage
            @open-ledger-sheet="showLedgerSheet = true"
            @open-category-mgr="showCategoryManager = true"
            @open-type-mgr="showTypeMgr = true"
            @open-auth="showAuthModal = true"
            @open-conflict="openConflictModal"
            @open-bill-import="onOpenBillImport"
            @open-backup="openBackupTool"
            @open-profile-modal="showProfileModal = true"
          />
        </template>
      </scroll-view>



      <!-- 手机：底部 4 Tab + 中央凸起 FAB（记一笔入口） -->
      <view v-if="!isDesktop" class="tabbar">
        <view
          v-for="t in tabItems"
          :key="t.key"
          class="tabbar-item"
          :class="{ 'is-active': active === t.key, 'is-center': t.center }"
          @click="t.center ? openAddPage() : switchPage(t.key)"
        >
          <view v-if="t.center" class="cta-fab">
            <text class="cta-fab-plus">＋</text>
          </view>
          <template v-else>
            <view class="tabbar-icon"><text>{{ t.icon }}</text></view>
            <text class="tabbar-label">{{ t.label }}</text>
          </template>
        </view>
      </view>

      

      <!-- 账本管理弹层（新建/重命名/切换/删除） -->
      <view v-if="showLedgerSheet" class="sheet-backdrop" @click="showLedgerSheet = false">
        <LedgerManager @close="showLedgerSheet = false" @switched="onLedgerSwitched" />
      </view>

      <!-- 分类管理弹层（新建/编辑/删除 + emoji + 颜色） -->
      <view v-if="showCategoryManager" class="sheet-backdrop" @click="showCategoryManager = false">
        <CategoryManager @close="showCategoryManager = false" />
      </view>

      <!-- 账户类型管理弹层（与分类管理同构） -->
      <view v-if="showTypeMgr" class="sheet-backdrop" @click="showTypeMgr = false">
        <AccountTypeManager @close="showTypeMgr = false" />
      </view>

      <!-- 登录 / 注册弹层（账号体系，Local-First 不阻塞） -->
      <view v-if="showAuthModal" class="sheet-backdrop" @click="showAuthModal = false">
        <AuthModal @close="showAuthModal = false" />
      </view>

      <!-- Phase 6B：个人资料弹窗（复用主壳唯一 <page-container>） -->
      <view v-if="showProfileModal" class="sheet-backdrop" @click="showProfileModal = false">
        <ProfileModal @close="showProfileModal = false" />
      </view>

      <!-- PC 侧栏点击已登录状态：查看账号 / 退出 -->
      <view v-if="showAccountInfo" class="sheet-backdrop" @click="showAccountInfo = false">
        <view class="account-info-sheet" @click.stop>
          <view class="account-info-head"><text class="account-info-title">账号信息</text><view class="account-info-close" @click="showAccountInfo = false"><text>✕</text></view></view>
          <view v-if="auth.user" class="account-info-body">
            <text class="account-info-name">{{ auth.user.username || auth.user.email }}</text>
            <text class="account-info-sub">{{ auth.user.email || '未绑定邮箱' }}</text>
            <text class="account-info-tag">{{ syncStatusText }}</text>
          </view>
          <view class="account-info-actions">
            <view class="account-info-btn" @click="confirmLogout"><text>退出登录</text></view>
          </view>
        </view>
      </view>

      <!-- 差异清单弹窗（冲突三选一） -->
      <view v-if="showConflictModal" class="sheet-backdrop" @click="showConflictModal = false">
        <ConflictModal
          :userId="currentUserId()"
          :ledgerStore="store"
          :authStore="auth"
          @close="showConflictModal = false"
          @resolved="onConflictResolved"
        />
      </view>

    <!-- 离线数据与云端账本融合选择弹窗（独立遮罩层，与差异弹窗平级） -->
    <view v-if="showMergeModal" class="sheet-backdrop" @click="showMergeModal = false">
      <MergeLedgerModal
        :info="mergeInfo"
        :userId="String(currentUserId() || '')"
        @close="showMergeModal = false; refreshSyncState()"
      />
    </view>

    <!-- 统一「编辑流水」弹层（概览/流水/账户页点击流水后由 store.editingTransaction 驱动） -->
    <TransactionEditModal
      v-if="store.editingTransaction"
      :transaction="store.editingTransaction"
      :account="store.editingAccount"
      @close="store.closeEditTransaction()"
    />

    <!-- 支付宝 CSV 账单导入弹层（我的 / 流水页入口统一打开；v-if 门控避免常驻） -->
    <BillImportModal
      v-if="showBillImport"
      :open="showBillImport"
      @close="showBillImport = false"
      @imported="showBillImport = false; refreshSyncState()"
    />
    <!-- 系统返回手势拦截：弹窗打开时 page-container 激活，返回只关弹窗不退出小程序
         Phase 6B 修复：加 v-if 避免常驻节点在 show 切换时反复创建/销毁实例触发
         "Only one instance can exist" 报错；同一时刻全仓最多 1 个 page-container 实例 -->
    <page-container v-if="hasOpenModal" @clickoverlay="closeTopModal" @afterleave="closeTopModal"></page-container>
    </view>
  </view>
</template>

<script>
import { ref, computed, watch, onMounted } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'
import { useAuthStore } from '../../store/auth.js'
import { useThemeStore } from '../../store/theme.js'
import OverviewPage from '../overview/index.vue'
import TransactionsPage from '../transactions/index.vue'
import BudgetPage from '../budget/index.vue'
import ReportsPage from '../reports/index.vue'
import AccountsPage from '../accounts/index.vue'
import MinePage from '../mine/index.vue'
import LedgerManager from '../../components/ledger-manager.vue'
import CategoryManager from '../../components/category-manager.vue'
import AccountTypeManager from '../../components/account-type-manager.vue'
import AuthModal from '../../components/auth-modal.vue'
import ProfileModal from '../../components/profile-modal.vue'
import ConflictModal from '../../components/conflict-modal.vue'
import MergeLedgerModal from '../../components/merge-ledger-modal.vue'
import TransactionEditModal from '../../components/transaction-edit-modal.vue'
import BillImportModal from '../../components/bill-import-modal.vue'
import { readConflicts, runSync, resolveConflict, scheduleSync, onOnlineSync, onSyncStateChange, isSyncing as __isSyncingNow, lastSyncFailed, lastSyncFailReason, getPendingMerge } from '../../services/syncEngine.js'
import { initTelemetry, pingOnAuthChange } from '../../services/telemetry.js'
import { onLedgerDirty } from '../../store/ledger.js'
import { getWindowWidth, getNavBarMetrics } from '../../utils/compat.js'
import { onShow } from '@dcloudio/uni-app'

const BREAKPOINT = 768

export default {
  components: {
    OverviewPage, TransactionsPage, BudgetPage, ReportsPage,
    AccountsPage, MinePage,
    LedgerManager, CategoryManager, AccountTypeManager, AuthModal, ProfileModal, ConflictModal, MergeLedgerModal, TransactionEditModal, BillImportModal,
  },
  setup() {
    const store = useLedgerStore()
    const auth = useAuthStore()
    const themeStore = useThemeStore()
    // store.init() 已在 App.vue onLaunch 调用过；这里再调一次是幂等的（initialized 标记）
    store.init()
    // 认证 store：从 localStorage 恢复登录态（Local-First，失败静默）
    // initAuth 在下方同步接线块中统一调用（确保 refreshSyncState 等已声明）

    // Phase 4A-2：匿名游客设备静默上报（启动时立即 ping 一次，绝不阻塞渲染）
    try { initTelemetry() } catch (e) { /* 静默 */ }

    // 统一走 compat.getWindowWidth：H5=window.innerWidth，小程序=uni.getWindowInfo/getSystemInfoSync
    // 小程序端视口宽度一般 < 768 -> mobile 布局（底部 TabBar），符合 SPEC 5.4
    const isDesktop = ref(getWindowWidth() >= BREAKPOINT)
    // 自定义导航栏尺寸（对齐微信胶囊，修复真机顶部遮挡）
    const navMetrics = getNavBarMetrics()
    const active = ref('overview')
    const reportsSubTab = ref('report') // 'report' | 'budget'
        const showLedgerSheet = ref(false)
    const showCategoryManager = ref(false)
    const showTypeMgr = ref(false)
    const showAuthModal = ref(false)
    const showAccountInfo = ref(false)
    const showConflictModal = ref(false)
    // Phase 6A：小程序禁用 import.meta（红线 3），改用 globalThis 注入的 dev 开关
    const SYNC_DEBUG_UI = (typeof globalThis !== 'undefined' && globalThis.__XZB_DEBUG_REQUEST_URL__ === true)
    const showMergeModal = ref(false)
    const mergeInfo = ref({})
    const showBillImport = ref(false)
    const showProfileModal = ref(false)
    // 弹窗栈：任意主页弹窗打开时拦截系统返回
    const hasOpenModal = computed(() =>
      showLedgerSheet.value || showCategoryManager.value || showTypeMgr.value ||
      showAuthModal.value || showAccountInfo.value || showConflictModal.value ||
      showMergeModal.value || showBillImport.value || showProfileModal.value
    )
    function closeTopModal() {
      if (showProfileModal.value) showProfileModal.value = false
      else if (showConflictModal.value) showConflictModal.value = false
      else if (showMergeModal.value) showMergeModal.value = false
      else if (showBillImport.value) showBillImport.value = false
      else if (showAuthModal.value) showAuthModal.value = false
      else if (showAccountInfo.value) showAccountInfo.value = false
      else if (showTypeMgr.value) showTypeMgr.value = false
      else if (showCategoryManager.value) showCategoryManager.value = false
      else if (showLedgerSheet.value) showLedgerSheet.value = false
    }
    // 同步状态（纯本地 / 同步中 / 已同步 / 有 N 条差异）
    const syncState = ref({ syncing: false, conflicts: 0, lastSynced: false, failed: false, failReason: '' })
    function currentUserId() { return auth.user && auth.user.id ? auth.user.id : null }
      function refreshMerge() {
        const pm = getPendingMerge()
        mergeInfo.value = pm || {}
        const open = !!(pm && pm.localLedgerId)
        showMergeModal.value = open
        if (open) console.log('[sync] 触发融合弹窗', pm)
      }
      function refreshSyncState() {
        const uid = currentUserId()
        const before = syncState.value.conflicts || 0
        syncState.value.syncing = !auth.isLoggedIn ? false : __isSyncingNow()
        syncState.value.conflicts = uid ? readConflicts(uid).length : 0
        syncState.value.lastSynced = auth.isLoggedIn
        syncState.value.failed = lastSyncFailed()
        syncState.value.failReason = lastSyncFailReason()
        refreshMerge()
        // Bug 1.4：同步结束且出现「新」冲突 -> 自动弹出差异清单
        if (syncState.value.conflicts > 0 && syncState.value.conflicts > before) {
          if (!showConflictModal.value) {
            showConflictModal.value = true
            console.log('[sync] 检测到新冲突，自动弹出差异清单', syncState.value.conflicts)
          }
        }
      }
    let _unsubSync = null
    function onSyncStateChangeLocal(fn) {
      return onSyncStateChange(fn)
    }

    const navItems = [
      { key: 'overview', label: '概览', icon: '▦' },
      { key: 'transactions', label: '流水', icon: '≡' },
      { key: 'budget', label: '预算', icon: '◔' },
      { key: 'reports', label: '报表', icon: '▤' },
      { key: 'accounts', label: '账户', icon: '◈' },
    ]

    const tabItems = [
      { key: 'overview', label: '明细', icon: '▦' },
      { key: 'reports', label: '报表', icon: '▤' },
      { key: 'add', label: '', icon: '', center: true },
      { key: 'accounts', label: '账户', icon: '◈' },
      { key: 'mine', label: '我的', icon: '☰' },
    ]

    const pageHostStyle = computed(() => {
      if (isDesktop.value) return { paddingTop: '0', paddingBottom: '0' }
      // 小程序：避让自定义导航栏（上）+ 固定 TabBar（下，含安全区）
      const style = {
        paddingTop: navMetrics.navTotalHeight + 'px',
        paddingBottom: 'calc(68px + env(safe-area-inset-bottom))',
      }
      if (active.value === 'add') style.paddingBottom = '0'
      return style
    })

    const activeLedgerName = computed(() => {
      const l = store.activeLedger
      return l ? l.name : '默认账本'
    })
    const activeLedgerId = computed(() => store.activeLedgerId)
    const activePageTitle = computed(() => {
      const map = {
        overview: '明细', transactions: '流水', budget: '预算',
        reports: '报表', accounts: '账户', add: '记一笔', mine: '我的',
      }
      return map[active.value] || '小账本'
    })

    const ledgers = computed(() => store.ledgers.filter((l) => l.deleted_at == null))

    function switchPage(key) {
      active.value = key
    }
    // 判断当前 active 是否是底部 Tab 页（非 Tab 页显示返回栏）
    const TAB_KEYS = ['overview', 'reports', 'accounts', 'mine']
    function isTabPage(key) {
      return TAB_KEYS.includes(key)
    }
    function goBack() {
      // 返回到明细（首页）
      active.value = 'overview'
    }

    function onLedgerSwitched(id) {
      // 切换后全局数据自动刷新（computed 基于 store.activeLedgerId）
      showLedgerSheet.value = false
    }
    function manualSync() {
      const uid = currentUserId()
      if (!uid) return
      runSync(auth, store, uid).then(() => refreshSyncState()).catch(() => {})
    }
    function openConflictModal() {
      showConflictModal.value = true
      refreshSyncState()
    }
    const syncPillText = computed(() => {
      if (!auth.isLoggedIn) return '纯本地模式 · 点击登录'
      const u = auth.user
      const name = u ? (u.username || u.email) : '已登录'
      if (syncState.value.conflicts > 0) return name
      return name
    })
    // 账号信息弹层：实时同步状态（替代旧文案「已登录（同步功能待开启）」）
    const syncStatusText = computed(() => {
      if (!auth.isLoggedIn) return '纯本地模式'
      if (syncState.value.conflicts > 0) return '有 ' + syncState.value.conflicts + ' 条差异待处理'
      if (syncState.value.failed) return '同步失败：' + (syncState.value.failReason || '未知原因')
      if (syncState.value.syncing) return '正在同步…'
      return '已同步'
    })
    function onSyncPillClick() {
      if (!auth.isLoggedIn) { showAuthModal.value = true; return }
      if (syncState.value.conflicts > 0) { openConflictModal(); return }
      showAccountInfo.value = true
    }
    function onOpenBillImport() {
      showBillImport.value = true
    }
    // 数据备份：主包零重依赖，进「工具」分包页
    function openBackupTool() {
      uni.navigateTo({ url: '/pages-tools/local-backup' })
    }
    // 记一笔：独立路由页（消除双层顶栏 + 顶部灰白空隙）
    function openAddPage() {
      uni.navigateTo({ url: '/pages/add/index' })
    }
    async function onConflictResolved(table, id) {
      // 由 ConflictModal 调 resolveConflict；这里刷新状态
      refreshSyncState()
    }
    function confirmLogout() {
      uni.showModal({
        title: '退出登录',
        content: '退出后本地账本与流水数据保留，仅清除登录态。确定？',
        confirmText: '退出',
        confirmColor: '#EF4444',
        success: (res) => {
          if (res.confirm) {
            auth.logout()
            showAccountInfo.value = false
            syncState.value = { syncing: false, conflicts: 0, lastSynced: false }
            uni.showToast({ title: '已退出（本地数据保留）', icon: 'none' })
          }
        },
      })
    }


    // 小程序端固定手机布局（视口宽度 < 768 -> 底部 TabBar），无 resize 监听


    // ---- 同步引擎接线（所有声明之后）----
    _unsubSync = onSyncStateChangeLocal(() => refreshSyncState())
    onLedgerDirty(() => {
      const uid = currentUserId()
      if (uid && auth.isLoggedIn) scheduleSync(auth, store, uid)
    })
    watch(() => auth.isLoggedIn, (val) => {
      refreshSyncState()
      if (val) {
        const uid = currentUserId()
        if (uid) scheduleSync(auth, store, uid, true)
        // Phase 4A-2：登录成功 -> 立即补报一次设备 ping，把 user_id 绑定到游客设备
        try { pingOnAuthChange() } catch (e) { /* 静默 */ }
      } else {
        syncState.value = { syncing: false, conflicts: 0, lastSynced: false }
        // Phase 4A-2：退出登录 -> 立即补报一次（解除绑定，回到游客态）
        try { pingOnAuthChange() } catch (e) { /* 静默 */ }
      }
    })
    // 网络恢复 -> 立即同步（小程序：syncEngine 的 onNetworkStatusChange 已实时更新 _isOnline）
    // H5 的 window online 事件在小程序不存在；改为周期性检查在线状态后触发
    if (typeof uni !== 'undefined' && uni.onNetworkStatusChange) {
      uni.onNetworkStatusChange((res) => {
        if (res && res.isConnected) onOnlineSync(auth, store, currentUserId())
      })
    }
    // 启动时：已登录则触发一次静默同步
    auth.initAuth().then(() => {
      refreshSyncState()
      if (auth.isLoggedIn) scheduleSync(auth, store, currentUserId(), true)
    }).catch(() => {})

    // 页面 onShow：从记账页/备份页/分包页返回时刷新列表与统计数据
    // mountedReady 标记：首次冷启动时 store.init() 尚未完成，onShow 不能抢跑读空
    let mountedReady = false
    onShow(() => {
      if (!mountedReady) return // 冷启动首帧：等待 onMounted 完成 init
      store.reloadFromDb().then(() => {
        refreshSyncState()
        if (auth.isLoggedIn) scheduleSync(auth, store, currentUserId(), true)
      }).catch(() => {})
    })

    // onMounted：完成 store.init 后标记 ready（此后 onShow 才允许 reloadFromDb）
    onMounted(async () => {
      try { await store.init() } catch (e) {}
      mountedReady = true
    })

    return {
      isDesktop, navMetrics, active, auth, store, themeStore,
      currentUserId,
      showLedgerSheet, showCategoryManager, showTypeMgr, showAuthModal, showAccountInfo, showConflictModal,
      syncState, manualSync, openConflictModal, onConflictResolved,
      syncPillText, onSyncPillClick,
      syncStatusText,
      showMergeModal, mergeInfo, showBillImport, showProfileModal,
      navItems, tabItems,
      pageHostStyle,
      activeLedgerName, activeLedgerId, activePageTitle,
      ledgers,
      switchPage, onLedgerSwitched, confirmLogout, onOpenBillImport,
      openBackupTool, openAddPage,
      hasOpenModal, closeTopModal,
      refreshSyncState,
      reportsSubTab, isTabPage, goBack,
    }
  },
}
</script>

<style scoped>
.shell { display: flex; min-height: 100vh; background: var(--xzb-bg-page); }

/* ===== PC 左侧导航（220px） ===== */
.sidebar {
  width: 220px; flex-shrink: 0;
  background: var(--xzb-nav-bg);
  border-right: 1px solid var(--xzb-border);
  display: flex; flex-direction: column;
  position: sticky; top: 0; height: 100vh;
}
.sidebar-brand { display: flex; align-items: center; gap: 10px; padding: 18px 20px 12px; }
.brand-mark {
  width: 34px; height: 34px; border-radius: 9px;
  background: var(--xzb-primary); color: var(--xzb-primary-text);
  display: flex; align-items: center; justify-content: center;
  font-size: 17px; font-weight: 700;
}
.brand-name { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }

.ledger-switch {
  margin: 6px 16px 10px; padding: 8px 12px;
  border-radius: var(--xzb-radius-btn); background: var(--xzb-bg-subtle);
  border: 1px solid var(--xzb-border);
  display: flex; align-items: center; justify-content: space-between;
  cursor: pointer;
}
.ledger-switch:active { background: var(--xzb-bg-subtle); }
.ledger-switch-label { font-size: 13px; color: var(--xzb-text-primary); font-weight: 600; }
.ledger-switch-arrow { font-size: 11px; color: var(--xzb-text-muted); }

.nav-list { flex: 1; display: flex; flex-direction: column; gap: 2px; padding: 4px 12px; overflow-y: auto; }
.nav-item {
  display: flex; align-items: center; gap: 11px;
  padding: 9px 12px; border-radius: var(--xzb-radius-btn);
  cursor: pointer; color: var(--xzb-text-secondary);
}
.nav-item .nav-icon {
  width: 30px; height: 30px; border-radius: 7px;
  display: flex; align-items: center; justify-content: center;
  font-size: 14px; color: var(--xzb-text-secondary); background: var(--xzb-bg-subtle);
}
.nav-label { font-size: 14px; font-weight: 500; flex: 1; }
.nav-item:active { background: var(--xzb-bg-subtle); }
.nav-item.is-active { background: var(--xzb-primary-bg); }
.nav-item.is-active .nav-icon { background: var(--xzb-primary); color: var(--xzb-primary-text); }
.nav-item.is-active .nav-label { color: var(--xzb-primary-text); font-weight: 600; }

.sidebar-foot { padding: 10px 12px; border-top: 1px solid var(--xzb-border); display: flex; flex-direction: column; gap: 4px; }
.sync-pill {
  display: flex; flex-direction: column; gap: 3px;
  padding: 8px 12px; border-radius: var(--xzb-radius-card);
  background: var(--xzb-bg-subtle); border: 1px solid var(--xzb-border);
  cursor: pointer; position: relative;
}
.sync-pill:active { background: var(--xzb-bg-subtle); }
.sync-pill-row { display: flex; align-items: center; gap: 8px; width: 100%; }
.sync-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--xzb-income-text, #10B981); flex-shrink: 0; }
.sync-dot.sync-dot-authed { background: var(--xzb-primary); }
.sync-name {
  font-size: 13px; color: var(--xzb-text-primary); font-weight: 600; flex: 1; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sync-pill.is-authed .sync-name { color: var(--xzb-text-primary); }
.sync-status {
  font-size: 11px; color: var(--xzb-text-muted); line-height: 1.3;
}
.sync-pill.is-authed .sync-status { color: var(--xzb-primary); }
/* PC 账号信息弹层 */
.account-info-sheet {
  width: 320px; max-width: 92vw;
  background: var(--xzb-bg-card); border-radius: 14px; padding: 16px;
  box-shadow: 0 8px 28px rgba(17,24,39,.12);
}
.account-info-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.account-info-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.account-info-close { width: 28px; height: 28px; border-radius: var(--xzb-radius-btn); background: var(--xzb-bg-subtle); color: var(--xzb-text-secondary); display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 12px; }
.account-info-body { display: flex; flex-direction: column; gap: 4px; padding: 12px; background: var(--xzb-bg-subtle); border-radius: 10px; margin-bottom: 12px; }
.account-info-name { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.account-info-sub { font-size: 12px; color: var(--xzb-text-secondary); }
.account-info-tag { font-size: 11px; color: var(--xzb-primary); background: var(--xzb-primary-bg); padding: 2px 8px; border-radius: 8px; align-self: flex-start; margin-top: 4px; }
.account-info-actions { display: flex; flex-direction: column; gap: 8px; }
.account-info-btn { padding: 10px; text-align: center; background: var(--xzb-expense-card-bg); color: var(--xzb-expense-card-text); font-size: 13px; font-weight: 600; border-radius: var(--xzb-radius-btn); cursor: pointer; }
.account-info-btn:active { background: var(--xzb-expense-card-bg); }
.quick-entry {
  display: flex; align-items: center; gap: 9px;
  padding: 7px 10px; border-radius: var(--xzb-radius-btn); cursor: pointer; color: var(--xzb-text-secondary); font-size: 13px;
}
.quick-entry:active { background: var(--xzb-bg-subtle); }
.qe-icon {
  width: 26px; height: 26px; border-radius: 7px; background: var(--xzb-bg-subtle);
  display: flex; align-items: center; justify-content: center; font-size: 13px;
}

/* ===== 内容区 ===== */
.content { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; position: relative; }
.page-host { flex: 1; min-height: 0; }

/* PC：右上「+ 记一笔」浮动按钮 */
.fab-desktop {
  position: fixed; top: 20px; right: 24px; z-index: 50;
  display: flex; align-items: center; gap: 8px;
  padding: 9px 18px 9px 14px;
  background: var(--xzb-fab-bg); color: var(--xzb-primary-text);
  border-radius: 22px;
  box-shadow: var(--xzb-fab-shadow);
  cursor: pointer;
}
.fab-desktop:active { filter: brightness(0.92); }
.fab-desktop-plus { font-size: 18px; font-weight: 700; line-height: 1; }
.fab-desktop-label { font-size: 14px; font-weight: 600; }

/* PC：右侧 420px 抽屉 */
.drawer-backdrop {
  position: fixed; inset: 0; z-index: 100;
  background: transparent; pointer-events: none;
}
.drawer-backdrop.is-open { background: rgba(17, 24, 39, 0.25); pointer-events: auto; }
.drawer {
  position: absolute; right: 0; top: 0; bottom: 0;
  width: 420px;
  background: var(--xzb-bg-card);
  border-left: 1px solid var(--xzb-border);
  box-shadow: -8px 0 24px rgba(17, 24, 39, 0.08);
  transform: translateX(100%);
  transition: transform 0.25s ease;
  display: flex; flex-direction: column;
}
.drawer-backdrop.is-open .drawer { transform: translateX(0); }
.drawer-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 16px 20px; border-bottom: 1px solid var(--xzb-border);
}
.drawer-title { font-size: 16px; font-weight: 700; color: var(--xzb-text-primary); }
.drawer-close {
  width: 30px; height: 30px; border-radius: var(--xzb-radius-btn);
  background: var(--xzb-bg-subtle); color: var(--xzb-text-secondary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; font-size: 13px;
}
.drawer-close:active { background: var(--xzb-border); }
.drawer-body { flex: 1; overflow-y: auto; }

/* ===== 自定义顶部导航栏（小程序端，fixed + 胶囊对齐） ===== */
.mp-nav {
  position: fixed;
  top: 0; left: 0; right: 0;
  z-index: 100;
  background: var(--xzb-nav-bg);
  border-bottom: 1px solid var(--xzb-border);
}
.mp-nav-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-left: 16px;
}
.mp-nav-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--xzb-text-primary);
}

/* ===== 手机顶栏 ===== */
.mobile-backbar {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 14px;
  background: var(--xzb-nav-bg);
  border-bottom: 1px solid var(--xzb-border);
  position: sticky; top: 0; z-index: 10;
}
.backbar-btn {
  font-size: 14px;
  color: var(--xzb-primary);
  font-weight: 600;
  cursor: pointer;
  padding: 6px 10px;
  background: var(--xzb-primary-bg);
  border-radius: var(--xzb-radius-btn);
  min-width: 60px;
}
.backbar-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.backbar-spacer { width: 60px; }

.mobile-topbar {
  display: flex; align-items: center; justify-content: space-between;
  padding: 12px 16px;
  background: var(--xzb-nav-bg); border-bottom: 1px solid var(--xzb-border);
  position: sticky; top: 0; z-index: 10;
}
.mobile-title { font-size: 17px; font-weight: 700; color: var(--xzb-text-primary); }
.mobile-quick {
  display: flex; align-items: center; gap: 4px;
  padding: 5px 10px;
  background: var(--xzb-bg-subtle); border: 1px solid var(--xzb-border); border-radius: 16px;
  cursor: pointer;
}
.mobile-quick-label { font-size: 12px; color: var(--xzb-text-primary); font-weight: 600; }
.mobile-quick-arrow { font-size: 10px; color: var(--xzb-text-muted); }

/* ===== 手机底部 TabBar ===== */
.tabbar {
  position: fixed; left: 0; right: 0; bottom: 0;
  height: calc(68px + env(safe-area-inset-bottom, 0px));
  background: var(--xzb-tabbar-bg, #FFFFFF);
  border-top: 1px solid var(--xzb-border, #EAEDF2);
  display: flex; align-items: stretch;
  z-index: 20;
  padding-bottom: env(safe-area-inset-bottom, 0);
}
.tabbar-item {
  flex: 1;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 2px;
  cursor: pointer; color: var(--xzb-text-muted);
}
.tabbar-icon { font-size: 18px; }
.tabbar-label { font-size: 10px; }
.tabbar-item.is-active { color: var(--xzb-primary); }
.tabbar-item.is-active .tabbar-label { font-weight: 600; }
.tabbar-item.is-center { flex: 1.15; position: relative; }

/* 手机全屏记一笔：顶部返回栏 */
.mobile-add-backbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: var(--xzb-nav-bg);
  border-bottom: 1px solid var(--xzb-border);
  position: sticky;
  top: 0;
  z-index: 5;
}
.backbar-btn {
  font-size: 14px;
  color: var(--xzb-primary);
  font-weight: 600;
  cursor: pointer;
  padding: 6px 10px;
  background: var(--xzb-primary-bg);
  border-radius: var(--xzb-radius-btn);
}
.backbar-title { font-size: 15px; font-weight: 700; color: #111827; }
.backbar-close {
  width: 30px; height: 30px;
  display: flex; align-items: center; justify-content: center;
  background: var(--xzb-bg-subtle);
  border-radius: var(--xzb-radius-btn);
  color: var(--xzb-text-secondary);
  cursor: pointer;
  font-size: 13px;
}
.cta-fab {
  width: 48px; height: 48px; border-radius: 50%;
  background: var(--xzb-fab-bg, #2563EB);
  margin-top: -18px;
  display: flex; align-items: center; justify-content: center;
  box-shadow: var(--xzb-fab-shadow, 0 4px 14px rgba(37, 99, 235, 0.35), 0 0 0 4px #FFFFFF);
}
.cta-fab-plus { font-size: 26px; color: #fff; font-weight: 700; line-height: 1; }

/* ===== 弹层 ===== */
.sheet-backdrop {
  position: fixed; inset: 0; z-index: 200;
  background: rgba(17, 24, 39, 0.35);
  display: flex; align-items: flex-end; justify-content: center;
}
.is-desktop .sheet-backdrop { align-items: center; }
.sheet {
  width: 100%; max-width: 380px;
  background: var(--xzb-bg-card);
  border-radius: 16px 16px 0 0;
  padding: 16px;
  max-height: 70vh; overflow-y: auto;
}
.is-desktop .sheet { border-radius: 14px; width: 320px; }
.sheet-wide { width: 100%; max-width: 480px; }
.sheet-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); margin-bottom: 12px; }
.sheet-item {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 12px; border-radius: 10px;
  cursor: pointer; border: 1px solid transparent;
}
.sheet-item:active { background: var(--xzb-bg-subtle); }
.sheet-item.is-active { background: var(--xzb-primary-bg); border-color: var(--xzb-ai-banner-border); }
.sheet-item-icon { font-size: 20px; }
.sheet-item-name { font-size: 14px; color: var(--xzb-text-primary); font-weight: 500; flex: 1; }
.sheet-item-tag {
  font-size: 10px; color: var(--xzb-primary);
  background: var(--xzb-primary-bg); padding: 2px 6px; border-radius: 4px;
}
.sheet-create {
  margin-top: 10px; padding: 10px;
  text-align: center;
  color: var(--xzb-primary); font-size: 13px; font-weight: 600;
  cursor: pointer;
  border: 1px dashed var(--xzb-ai-banner-border); border-radius: 10px;
}
.sheet-close {
  margin-top: 12px; padding: 10px;
  text-align: center;
  color: var(--xzb-text-secondary); font-size: 13px;
  cursor: pointer;
  background: var(--xzb-bg-subtle); border-radius: var(--xzb-radius-btn);
}
.cat-mgr-body { padding: 8px 0; }
.cat-mgr-hint { font-size: 13px; color: var(--xzb-text-muted); }

/* 报表/预算 双子 Tab（手机报表 Tab 内） */
.sub-tab-bar {
  display: flex;
  padding: 0 16px;
  background: var(--xzb-nav-bg);
  border-bottom: 1px solid var(--xzb-border);
}
.sub-tab {
  flex: 1;
  text-align: center;
  padding: 10px 0;
  font-size: 14px;
  color: var(--xzb-text-secondary);
  cursor: pointer;
  border-bottom: 2px solid transparent;
}
.sub-tab.is-active {
  color: var(--xzb-primary);
  font-weight: 600;
  border-bottom-color: var(--xzb-primary);
}


.sync-dot.sync-dot-busy { background: #F59E0B; animation: syncpulse 1s infinite; }
@keyframes syncpulse { 0%,100% { opacity: 1 } 50% { opacity: .4 } }
.sync-pill.has-conflict { border-color: var(--xzb-expense-text, #EF4444); background: var(--xzb-expense-card-bg); }
.sync-conflict-badge {
  font-size: 11px; color: var(--xzb-expense-text, #EF4444); font-weight: 600;
  cursor: pointer; width: 100%;
}
.sync-actions { display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 8px; }
.sync-substatus { font-size: 11px; color: var(--xzb-text-muted); cursor: pointer; }
.sync-substatus.failed { color: var(--xzb-expense-text, #EF4444); font-weight: 600; }
.sync-now-btn {
  font-size: 11px; color: var(--xzb-primary); font-weight: 600;
  background: var(--xzb-primary-bg); border-radius: var(--xzb-radius-btn); padding: 2px 8px; cursor: pointer;
}
.sync-now-btn:active { background: var(--xzb-primary-bg); }
</style>