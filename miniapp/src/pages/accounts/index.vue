<!-- 账户页：净资产 + 各账户余额 + 新建/编辑 + 单账户流水 -->
<template>
  <view class="page" :class="themeStore.themeClass">
    <view class="page-head">
      <text class="page-title">账户</text>
      <view class="page-head-action" @click="openCreate">
        <text>＋ 新建</text>
      </view>
    </view>

    <!-- 净资产卡片 -->
    <view class="net-asset-card">
      <text class="net-label">净资产</text>
      <text class="net-value" :class="{ negative: totalBalance < 0 }">
        {{ totalBalance < 0 ? '-' : '' }}¥{{ fmt(Math.abs(totalBalance)) }}
      </text>
    </view>

    <!-- 账户列表 -->
    <view class="acct-list">
      <view
        v-for="a in accounts"
        :key="a.id"
        class="acct-card"
        @click="viewAccount(a.id)"
      >
        <view class="acct-icon"><text>💳</text></view>
        <view class="acct-info">
          <text class="acct-name">{{ a.name }}</text>
          <text class="acct-type">{{ a.type }}</text>
          <!-- Phase 6C-2b：合规状态标签 -->
          <view class="acct-status-row">
            <view class="acct-status-pill acct-status-pill-green">
              <text>余额联动已开启</text>
            </view>
            <view class="acct-status-pill" :class="syncStatusClass">
              <text>{{ syncStatusLabel }}</text>
            </view>
          </view>
        </view>
        <view class="acct-right">
          <text class="acct-balance" :class="{ negative: balOf(a.id) < 0 }">
            {{ balOf(a.id) < 0 ? '-' : '' }}¥{{ fmt(Math.abs(balOf(a.id))) }}
          </text>
          <view class="acct-edit" @click.stop="openEdit(a)">
            <text>编辑</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 单账户流水（展开后显示） -->
    <view v-if="activeAccount" class="acct-detail">
      <view class="acct-detail-head">
        <text class="acct-detail-title">{{ activeAccountName }}</text>
        <view class="acct-detail-close" @click="activeAccount = null">
          <text>收起</text>
        </view>
      </view>
      <view v-for="t in accountTransactions" :key="t.id" class="acct-detail-item" @click="openTxEdit(t)">
        <view class="detail-left">
          <text class="detail-type" :class="t.type">
            {{ t.type === 'income' ? '收入' : t.type === 'expense' ? '支出' : '转账' }}
          </text>
          <text class="detail-time" v-if="displayTime(t.occurred_at)">{{ displayTime(t.occurred_at) }}</text>
        </view>
        <text class="detail-amount" :class="t.type">
          {{ t.type === 'income' ? '+' : t.type === 'expense' ? '-' : '' }}¥{{ fmt(t.amount) }}
        </text>
      </view>
      <view v-if="accountTransactions.length === 0" class="acct-detail-empty">
        <text>该账户暂无流水</text>
      </view>
    </view>

    <!-- 新建 / 编辑账户弹层（共用） -->
    <view v-if="showSheet" class="sheet-backdrop" @click="showSheet = false">
      <view class="sheet" @click.stop>
        <text class="sheet-title">{{ editingId ? '编辑账户' : '新建账户' }}</text>

        <view class="form-row">
          <text class="form-label">名称</text>
          <input class="form-input" v-model="form.name" :placeholder="editingId ? '账户名称' : '如：招商银行'" />
        </view>

        <view class="form-row">
          <text class="form-label">类型</text>
          <picker :range="allTypes" @change="onTypePick">
            <view class="form-pick">
              <text :class="{ 'is-placeholder': !form.type }">{{ form.type || '选择类型' }}</text>
              <text class="form-pick-arrow">▾</text>
            </view>
          </picker>
        </view>



        <view class="form-row">
          <text class="form-label">期初余额</text>
          <input class="form-input" type="digit" v-model="form.initial_balance" placeholder="0.00" />
        </view>

        <view class="form-actions">
          <view v-if="editingId" class="form-del" @click="confirmDelete">
            <text>删除</text>
          </view>
          <view class="form-cancel" @click="showSheet = false"><text>取消</text></view>
          <view class="form-ok" @click="doSave"><text>{{ editingId ? '保存' : '创建' }}</text></view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed, reactive } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'
import { useThemeStore } from '../../store/theme.js'
import { useAuthStore } from '../../store/auth.js'
import { kvGet, kvSet } from '../../utils/storage.js'
import { sortDescByOccurredAt, displayTime } from '../../utils/datetime.js'
import { isSyncing, lastSyncFailed } from '../../services/syncEngine.js'

// 内置类型 + 可扩展
const BUILTIN_TYPES = ['现金', '银行卡', '支付宝', '微信', '信用卡']

export default {
  name: 'AccountsPage',
  setup() {
    const store = useLedgerStore()
    const themeStore = useThemeStore()
    const authStore = useAuthStore()

    const accounts = computed(() => store.activeAccounts)
    const totalBalance = computed(() => {
      return accounts.value.reduce((sum, a) => sum + (Number(store.balances[a.id]) || 0), 0)
    })

    // Phase 6C-2b：同步状态标签（真实文案，合规）
    const syncStatusLabel = computed(() => {
      if (!authStore.isLoggedIn) return '仅本地存储'
      if (isSyncing()) return '云端同步中'
      if (lastSyncFailed()) return '云端同步失败'
      return '云端已同步'
    })
    const syncStatusClass = computed(() => {
      if (!authStore.isLoggedIn) return 'acct-status-pill-gray'
      if (isSyncing()) return 'acct-status-pill-blue'
      if (lastSyncFailed()) return 'acct-status-pill-red'
      return 'acct-status-pill-green'
    })

    function fmt(v) {
      const n = Number(v)
      if (isNaN(n)) return '0.00'
      return n.toFixed(2)
    }
    function balOf(id) {
      return Number(store.balances[id]) || 0
    }

    // 单账户流水
    const activeAccount = ref(null)
    const activeAccountName = computed(() => {
      if (!activeAccount.value) return ''
      const a = accounts.value.find((x) => x.id === activeAccount.value)
      return a ? a.name : ''
    })
    const accountTransactions = computed(() => {
      if (!activeAccount.value) return []
      return sortDescByOccurredAt(store.activeTransactions.filter(
        (t) => (t.account_id === activeAccount.value || t.target_account_id === activeAccount.value) && t.type !== 'transfer'
      ))
    })
    function openTxEdit(t) {
      // 编辑入口来自单账户流水：传入当前账户，限制可改账户
      store.openEditTransaction(t, accounts.value.find((a) => a.id === activeAccount.value) || null)
    }
    function viewAccount(id) {
      activeAccount.value = activeAccount.value === id ? null : id
    }

    // 新建 / 编辑
    const showSheet = ref(false)
    const editingId = ref(null)
    // 自定义类型管理已迁移至「我的 → 账户类型管理」组件
    const form = reactive({
      name: '',
      type: '',
      initial_balance: '0',
    })

    // 类型列表：统一读 localStorage('xzb_account_types')（"我的→账户类型管理"维护）
    // 首次为空时写入默认 5 项
    function loadAccountTypes() {
      try {
        const raw = kvGet('xzb_account_types')
        if (raw) {
          const arr = JSON.parse(raw)
          if (Array.isArray(arr) && arr.length > 0) {
            return arr.map((t) => t.name)
          }
        }
      } catch (e) {}
      // 首次写入默认
      const defaults = [
        { name: '现金', icon: '💵' },
        { name: '银行卡', icon: '💳' },
        { name: '支付宝', icon: '🔵' },
        { name: '微信', icon: '🟢' },
        { name: '信用卡', icon: '🏦' },
      ]
      try { kvSet('xzb_account_types', JSON.stringify(defaults)) } catch (e) {}
      return defaults.map((t) => t.name)
    }
    const allTypes = computed(() => {
      return loadAccountTypes()
    })

    function openCreate() {
      editingId.value = null
      form.name = ''
      form.type = ''
      form.initial_balance = '0'
      showSheet.value = true
    }

    function openEdit(a) {
      editingId.value = a.id
      form.name = a.name
      form.type = a.type
      form.initial_balance = String(a.initial_balance || 0)
      showSheet.value = true
    }

    function onTypePick(e) {
      form.type = allTypes.value[e.detail.value]
    }

    async function doSave() {
      if (!form.name.trim()) {
        uni.showToast({ title: '请填写名称', icon: 'none' })
        return
      }
      if (!form.type) {
        uni.showToast({ title: '请选择类型', icon: 'none' })
        return
      }
      const bal = parseFloat(form.initial_balance) || 0
      if (editingId.value) {
        await store.updateAccount(editingId.value, {
          name: form.name.trim(),
          type: form.type,
          initial_balance: bal,
        })
        uni.showToast({ title: '已保存', icon: 'success' })
      } else {
        await store.createAccount(form.name.trim(), form.type, bal)
        uni.showToast({ title: '已创建', icon: 'success' })
      }
      showSheet.value = false
    }

    function confirmDelete() {
      const id = editingId.value
      if (!id) return
      const a = accounts.value.find((x) => x.id === id)
      uni.showModal({
        title: '删除账户',
        content: '确定删除「' + (a ? a.name : '') + '」？该账户下的流水不会删除，仅账户本身被移除。',
        confirmText: '删除',
        confirmColor: '#EF4444',
        success: (res) => {
          if (res.confirm) {
            store.deleteAccount(id)
            showSheet.value = false
            uni.showToast({ title: '已删除', icon: 'success' })
          }
        },
      })
    }

    return {
      accounts, totalBalance, fmt, balOf,
      activeAccount, activeAccountName, accountTransactions, viewAccount, openTxEdit, displayTime,
      showSheet, editingId, form, allTypes,
      openCreate, openEdit, onTypePick, doSave, confirmDelete,
      themeStore,
      syncStatusLabel, syncStatusClass,
    }
  },
}
</script>

<style scoped>
.page { display: flex; flex-direction: column; background: var(--xzb-bg-page); padding-bottom: 90px; }
.page-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 16px 16px 8px;
}
.page-title { font-size: 20px; font-weight: 700; color: var(--xzb-text-primary); }
.page-head-action {
  padding: 6px 12px;
  background: var(--xzb-primary);
  color: var(--xzb-primary-text);
  font-size: 12px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}

.net-asset-card {
  background: var(--xzb-net-card-bg);
  border: 1px solid transparent;
  border-radius: var(--xzb-radius-card);
  box-shadow: var(--xzb-shadow-card);
  padding: 16px;
  margin: 8px 16px;
  display: flex; flex-direction: column; gap: 4px;
}
.net-label { font-size: 12px; color: var(--xzb-net-card-sub); }
.net-value {
  font-size: 28px; font-weight: 700;
  color: var(--xzb-net-card-text);
  font-variant-numeric: tabular-nums;
}
.net-value.negative { color: var(--xzb-net-card-text); }

.acct-list { padding: 0 16px; display: flex; flex-direction: column; gap: 8px; }
.acct-card {
  display: flex; align-items: center; gap: 12px;
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: var(--xzb-radius-card);
  box-shadow: var(--xzb-shadow-card);
  padding: 14px;
  cursor: pointer;
}
.acct-card:active { background: var(--xzb-bg-subtle); }
.acct-icon {
  width: 40px; height: 40px; border-radius: var(--xzb-radius-btn);
  background: var(--xzb-bg-subtle);
  display: flex; align-items: center; justify-content: center;
  font-size: 18px;
}
.acct-info { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.acct-name { font-size: 14px; font-weight: 600; color: var(--xzb-text-primary); }
.acct-type { font-size: 11px; color: var(--xzb-text-muted); }

/* Phase 6C-2b：合规状态标签 */
.acct-status-row {
  display: flex;
  gap: 4px;
  margin-top: 4px;
  flex-wrap: wrap;
}
.acct-status-pill {
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 10px;
  font-weight: 500;
  border: 1px solid transparent;
}
.acct-status-pill-green {
  background: rgba(16, 185, 129, 0.1);
  color: var(--xzb-income-text, #10B981);
  border-color: rgba(16, 185, 129, 0.2);
}
.acct-status-pill-blue {
  background: var(--xzb-primary-bg, #EFF6FF);
  color: var(--xzb-primary-soft-text, #2563EB);
  border-color: var(--xzb-ai-banner-border, #BFDBFE);
}
.acct-status-pill-gray {
  background: var(--xzb-bg-subtle, #F7F8FA);
  color: var(--xzb-text-secondary, #6B7280);
  border-color: var(--xzb-border, #EAEDF2);
}
.acct-status-pill-red {
  background: rgba(239, 68, 68, 0.08);
  color: var(--xzb-expense-text, #EF4444);
  border-color: rgba(239, 68, 68, 0.2);
}

.acct-right { display: flex; align-items: center; gap: 8px; }
.acct-balance {
  font-size: 16px; font-weight: 700;
  color: var(--xzb-text-primary);
  font-variant-numeric: tabular-nums;
}
.acct-balance.negative { color: var(--xzb-expense-text, #EF4444); }
.acct-edit {
  padding: 4px 10px;
  background: var(--xzb-primary-bg);
  color: var(--xzb-primary);
  font-size: 11px;
  font-weight: 600;
  border-radius: 6px;
  cursor: pointer;
}
.acct-edit:active { background: var(--xzb-primary-bg); }

.acct-detail {
  margin: 12px 16px;
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: var(--xzb-radius-card);
  box-shadow: var(--xzb-shadow-card);
  padding: 12px;
}
.acct-detail-head {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 10px;
}
.acct-detail-title { font-size: 14px; font-weight: 700; color: var(--xzb-text-primary); }
.acct-detail-close {
  font-size: 12px; color: var(--xzb-text-muted); cursor: pointer;
  padding: 4px 8px;
  background: var(--xzb-bg-subtle);
  border-radius: 6px;
}
.acct-detail-item {
  display: flex; align-items: center; justify-content: space-between;
  padding: 7px 0;
  border-bottom: 1px solid var(--xzb-bg-subtle);
  font-size: 13px;
}
.acct-detail-item:last-child { border-bottom: none; }
.detail-left { display: flex; align-items: center; gap: 6px; }
.detail-type { color: var(--xzb-text-secondary); }
.detail-time { font-size: 11px; color: var(--xzb-text-muted); font-variant-numeric: tabular-nums; }
.detail-type.income { color: var(--xzb-income-text, #10B981); }
.detail-type.expense { color: var(--xzb-expense-text, #EF4444); }
.detail-type.transfer { color: var(--xzb-primary); }
.detail-amount { font-weight: 600; font-variant-numeric: tabular-nums; }
.detail-amount.income { color: var(--xzb-income-text, #10B981); }
.detail-amount.expense { color: var(--xzb-expense-text, #EF4444); }
.detail-amount.transfer { color: var(--xzb-primary); }
.acct-detail-empty { text-align: center; padding: 16px; color: var(--xzb-text-muted); font-size: 13px; }

.sheet-backdrop {
  position: fixed; inset: 0; z-index: 400;
  background: rgba(17,24,39,0.35);
  display: flex; align-items: flex-end; justify-content: center;
}
.sheet {
  width: 100%; max-width: 400px;
  background: var(--xzb-bg-card);
  border-radius: 16px 16px 0 0;
  padding: 16px;
}
.sheet-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); margin-bottom: 12px; }
.form-row {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 0;
}
.form-label { font-size: 13px; color: var(--xzb-text-secondary); width: 56px; flex-shrink: 0; }
.form-input {
  flex: 1;
  font-size: 13px; color: var(--xzb-text-primary);
  background: var(--xzb-bg-subtle);
  border: 1px solid var(--xzb-border);
  border-radius: 8px;
  padding: 8px 10px;
}
.form-pick {
  flex: 1;
  display: flex; align-items: center; justify-content: space-between;
  background: var(--xzb-bg-subtle);
  border: 1px solid var(--xzb-border);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 13px;
  color: #111827;
  cursor: pointer;
}
.form-pick .is-placeholder { color: var(--xzb-text-muted); }
.form-pick-arrow { font-size: 10px; color: var(--xzb-text-muted); }
.type-hint-text {
  flex: 1;
  font-size: 11px;
  color: #9CA3AF;
  line-height: 1.4;
}

.form-actions {
  display: flex; gap: 8px;
  margin-top: 14px;
}
.form-del {
  flex: 1; padding: 10px;
  text-align: center;
  background: var(--xzb-expense-card-bg);
  color: var(--xzb-expense-card-text);
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
.form-cancel {
  flex: 1; padding: 10px;
  text-align: center;
  background: var(--xzb-bg-subtle);
  color: var(--xzb-text-secondary);
  font-size: 13px;
  border-radius: 8px;
  cursor: pointer;
}
.form-ok {
  flex: 1; padding: 10px;
  text-align: center;
  background: var(--xzb-primary);
  color: var(--xzb-primary-text);
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
</style>