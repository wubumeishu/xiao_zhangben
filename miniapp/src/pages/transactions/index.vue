<!-- 流水 / 手机明细：按日分组 + 筛选 + 搜索 + 编辑删除 -->
<template>
  <view class="page">
    <!-- 月度汇总头卡（手机端合并到「明细」首页） -->
    <view class="summary-card">
      <view class="summary-row">
        <view class="summary-cell">
          <text class="summary-label">本月收入</text>
          <text class="summary-value income">+¥{{ fmt(summary.income) }}</text>
        </view>
        <view class="summary-cell">
          <text class="summary-label">本月支出</text>
          <text class="summary-value expense">-¥{{ fmt(summary.expense) }}</text>
        </view>
        <view class="summary-cell">
          <text class="summary-label">结余</text>
          <text class="summary-value" :class="{ income: summary.balance >= 0, expense: summary.balance < 0 }">
            {{ summary.balance >= 0 ? '+' : '-' }}¥{{ fmt(Math.abs(summary.balance)) }}
          </text>
        </view>

      </view>
    </view>

    <!-- 筛选栏 -->
    <view class="filter-bar">
      <input
        class="filter-search"
        v-model="keyword"
        placeholder="搜索备注、分类、账户或金额"
        placeholder-class="filter-ph"
      />
      <view class="filter-chips">
        <view
          v-for="f in typeFilters"
          :key="f.key"
          class="filter-chip"
          :class="{ 'is-active': filters.type === f.key }"
          @click="filters.type = f.key"
        >
          <text>{{ f.label }}</text>
        </view>
      </view>
    </view>

    <view class="filter-more">
      <picker :range="accountNames" @change="onAccountFilter">
        <view class="filter-pick" :class="{ 'is-active': filters.accountId }">
          <text>{{ nameOf(filters.accountId) || '全部账户' }}</text>
          <text class="filter-pick-arrow">▾</text>
        </view>
      </picker>
      <picker :range="categoryNames" @change="onCategoryFilter">
        <view class="filter-pick" :class="{ 'is-active': filters.categoryId }">
          <text>{{ nameOf2(filters.categoryId) || '全部分类' }}</text>
          <text class="filter-pick-arrow">▾</text>
        </view>
      </picker>
      <picker mode="date" :value="filters.month" :start="'2020-01-01'" :end="todayStr" @change="onMonthFilter">
        <view class="filter-pick" :class="{ 'is-active': filters.month }">
          <text>{{ filters.month || '全部月份' }}</text>
          <text class="filter-pick-arrow">▾</text>
        </view>
      </picker>
    </view>

    <!-- 按日分组流水列表 -->
    <view class="tx-list">
      <view v-if="grouped.length === 0" class="tx-empty">
        <text>暂无流水记录</text>
      </view>
      <view v-for="g in grouped" :key="g.date" class="tx-day">
        <view class="tx-day-head">
          <text class="tx-day-label">{{ g.label }}</text>
          <text class="tx-day-net" :class="{ income: g.net >= 0, expense: g.net < 0 }">
            {{ g.net >= 0 ? '+' : '-' }}¥{{ fmt(Math.abs(g.net)) }}
          </text>
        </view>
        <view
          v-for="t in g.items"
          :key="t.id"
          class="tx-item"
          @click="editTx(t)"
        >
          <view class="tx-icon" :style="{ background: catColor(t.category_id) + '18', color: catColor(t.category_id) }">
            <text>{{ catIcon(t.category_id) }}</text>
          </view>
          <view class="tx-info">
            <text class="tx-cat">{{ catName(t.category_id) }}</text>
            <text class="tx-note">{{ t.note || (t.type === 'transfer' ? '转账' : '') }}</text>
          </view>
          <view class="tx-right">
            <text
              class="tx-amount"
              :class="{ income: t.type === 'income', expense: t.type === 'expense', transfer: t.type === 'transfer' }"
            >
              {{ t.type === 'income' ? '+' : t.type === 'expense' ? '-' : '' }}¥{{ fmt(t.amount) }}
            </text>
            <text class="tx-time" v-if="displayTime(t.occurred_at)">{{ displayTime(t.occurred_at) }}</text>
            <text class="tx-account">{{ nameOf(t.account_id) }}</text>
          </view>
        </view>
      </view>
    </view>

  </view>
</template>

<script>
import { ref, computed, reactive } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'
import { dayKey, monthKey, displayTime, sortDescByOccurredAt } from '../../utils/datetime.js'

export default {
  name: 'TransactionsPage',

  setup() {
    const store = useLedgerStore()

    const keyword = ref('')
    const filters = reactive({
      type: 'all',
      accountId: '',
      categoryId: '',
      month: '',
    })

    const typeFilters = [
      { key: 'all', label: '全部' },
      { key: 'expense', label: '支出' },
      { key: 'income', label: '收入' },
      { key: 'transfer', label: '转账' },
    ]

    const todayStr = computed(() => {
      const d = new Date()
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    })

    const accounts = computed(() => store.activeAccounts)
    const categories = computed(() => store.activeCategories)
    const accountNames = computed(() => accounts.value.map((a) => a.name))
    const categoryNames = computed(() => categories.value.map((c) => c.name))

    function nameOf(id) {
      if (!id) return ''
      const a = accounts.value.find((x) => x.id === id)
      return a ? a.name : ''
    }
    function nameOf2(id) {
      if (!id) return ''
      const c = categories.value.find((x) => x.id === id)
      return c ? c.name : ''
    }
    function catName(id) { return nameOf2(id) || (id ? '未知' : '转账') }
    function catIcon(id) {
      const c = categories.value.find((x) => x.id === id)
      return c ? c.icon : '⇄'
    }
    function catColor(id) {
      const c = categories.value.find((x) => x.id === id)
      return c ? c.color : '#2563EB'
    }

    const filtered = computed(() => {
      let list = store.activeTransactions
      if (filters.type !== 'all') list = list.filter((t) => t.type === filters.type)
      if (filters.accountId) list = list.filter((t) => t.account_id === filters.accountId || t.target_account_id === filters.accountId)
      if (filters.categoryId) list = list.filter((t) => t.category_id === filters.categoryId)
      if (filters.month) list = list.filter((t) => monthKey(t.occurred_at) === filters.month)
      if (keyword.value) {
        const kw = keyword.value.toLowerCase()
        // 金额匹配：原始数字 与 两位小数字符串 都尝试（如 104.1 / 104.10 / 12 / 5）
        const amtNum = parseFloat(kw)
        const kwAmt = !isNaN(amtNum) ? amtNum.toFixed(2) : null
        list = list.filter((t) => {
          const note = (t.note || '').toLowerCase()
          const cat = catName(t.category_id).toLowerCase()
          const acct = (t.account_id ? nameOf(t.account_id) : '').toLowerCase()
          const amtRaw = String(t.amount)
          const amt2 = Number(t.amount).toFixed(2)
          return note.indexOf(kw) >= 0
            || cat.indexOf(kw) >= 0
            || acct.indexOf(kw) >= 0
            || amtRaw === kw
            || amt2 === kwAmt
            || (kwAmt != null && Math.abs(Number(t.amount) - parseFloat(kwAmt)) < 0.005)
        })
      }
      // 按发生时间倒序（同一天内时间晚的在前）
      return sortDescByOccurredAt(list)
    })

    const grouped = computed(() => {
      const map = {}
      for (const t of filtered.value) {
        const day = dayKey(t.occurred_at)
        if (!map[day]) map[day] = { date: day, items: [], net: 0 }
        map[day].items.push(t)
        if (t.type === 'income') map[day].net += t.amount
        else if (t.type === 'expense') map[day].net -= t.amount
      }
      const out = Object.values(map).sort((a, b) => b.date.localeCompare(a.date))
      for (const g of out) {
        const d = new Date(g.date + 'T00:00:00')
        const today = new Date(todayStr.value + 'T00:00:00')
        const tomorrow = new Date(today.getTime() + 86400000)
        if (g.date === todayStr.value) g.label = '今天'
        else if (g.date === tomorrow.toISOString().slice(0, 10)) g.label = '明天'
        else if (g.date === new Date(today.getTime() - 86400000).toISOString().slice(0, 10)) g.label = '昨天'
        else g.label = (d.getMonth() + 1) + '月' + d.getDate() + '日'
      }
      return out
    })

    const summary = computed(() => {
      const month = String(todayStr.value).slice(0, 7)
      return store.summarizeMonth(store.activeTransactions, month)
    })

    function fmt(v) {
      const n = Number(v) || 0
      return n.toFixed(2)
    }

    function onAccountFilter(e) {
      filters.accountId = accounts.value[e.detail.value] ? accounts.value[e.detail.value].id : ''
    }
    function onCategoryFilter(e) {
      filters.categoryId = categories.value[e.detail.value] ? categories.value[e.detail.value].id : ''
    }
    function onMonthFilter(e) {
      filters.month = e.detail.value ? e.detail.value.slice(0, 7) : ''
    }

    // 编辑：统一走主壳的 TransactionEditModal（store.editingTransaction）
    function editTx(t) {
      store.openEditTransaction(t)
    }

    return {
      keyword, filters, typeFilters,
      accountNames, categoryNames,
      nameOf, nameOf2, catName, catIcon, catColor,
      filtered, grouped, summary, fmt,
      onAccountFilter, onCategoryFilter, onMonthFilter,
      editTx, displayTime,
      todayStr,
    }
  },
}
</script>

<style scoped>
.page { display: flex; flex-direction: column; background: var(--xzb-bg-page); padding-bottom: 90px; }

.summary-card {
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 12px;
  padding: 14px 16px;
  margin: 12px 16px;
}
.summary-row { display: flex; }
.summary-cell { flex: 1; display: flex; flex-direction: column; gap: 4px; }
.summary-label { font-size: 11px; color: var(--xzb-text-muted); }
.summary-value { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
.summary-value.income { color: var(--xzb-income-card-text, #10B981); }
.summary-value.expense { color: var(--xzb-expense-card-text, #EF4444); }
.summary-cell-btn { align-items: flex-end; }


.filter-bar {
  display: flex; flex-direction: column; gap: 8px;
  padding: 0 16px 10px;
}
.filter-search {
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 10px;
  padding: 9px 12px;
  font-size: 13px;
  color: var(--xzb-text-primary);
}
.filter-ph { color: var(--xzb-text-muted); font-size: 13px; }
.filter-chips { display: flex; gap: 6px; }
.filter-chip {
  padding: 5px 14px;
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 16px;
  font-size: 12px;
  color: var(--xzb-text-secondary);
  cursor: pointer;
}
.filter-chip.is-active {
  background: var(--xzb-primary);
  color: var(--xzb-primary-text, #FFFFFF);
  border-color: var(--xzb-primary);
  font-weight: 600;
}

.filter-more {
  display: flex; gap: 8px;
  padding: 0 16px 12px;
}
.filter-pick {
  flex: 1;
  display: flex; align-items: center; justify-content: space-between;
  padding: 7px 10px;
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 8px;
  font-size: 12px;
  color: var(--xzb-text-secondary);
  cursor: pointer;
}
.filter-pick.is-active { color: var(--xzb-text-primary); font-weight: 500; }
.filter-pick-arrow { font-size: 10px; color: var(--xzb-text-muted); }

.tx-list { padding: 0 16px; }
.tx-empty {
  text-align: center;
  padding: 40px 0;
  color: var(--xzb-text-muted);
  font-size: 14px;
}
.tx-day { margin-bottom: 14px; }
.tx-day-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 6px 0;
}
.tx-day-label { font-size: 12px; color: var(--xzb-text-muted); font-weight: 500; }
.tx-day-net { font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.tx-day-net.income { color: var(--xzb-income-card-text, #10B981); }
.tx-day-net.expense { color: var(--xzb-expense-card-text, #EF4444); }

.tx-item {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 12px;
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 10px;
  margin-bottom: 6px;
  cursor: pointer;
}
.tx-item:active { background: var(--xzb-bg-page); }
.tx-icon {
  width: 36px; height: 36px; border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  font-size: 16px;
  flex-shrink: 0;
}
.tx-info { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.tx-cat { font-size: 13px; color: var(--xzb-text-primary); font-weight: 500; }
.tx-note { font-size: 11px; color: var(--xzb-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tx-right { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.tx-amount { font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; }
.tx-amount.income { color: var(--xzb-income-card-text, #10B981); }
.tx-amount.expense { color: var(--xzb-expense-card-text, #EF4444); }
.tx-amount.transfer { color: var(--xzb-primary); }
.tx-time { font-size: 10px; color: var(--xzb-text-muted); font-variant-numeric: tabular-nums; }
.tx-account { font-size: 10px; color: var(--xzb-text-muted); }

.edit-backdrop {
  position: fixed; inset: 0; z-index: 400;
  background: rgba(17,24,39,0.35);
  display: flex; align-items: flex-end; justify-content: center;
}
.edit-sheet {
  width: 100%; max-width: 420px;
  background: var(--xzb-bg-card);
  border-radius: 16px 16px 0 0;
  padding: 16px;
}
.edit-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); margin-bottom: 12px; }
.edit-row {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 0;
}
.edit-label { font-size: 13px; color: var(--xzb-text-secondary); width: 40px; flex-shrink: 0; }
.edit-input { flex: 1; font-size: 13px; color: var(--xzb-text-primary); }
.edit-pick {
  flex: 1;
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 10px;
  background: var(--xzb-bg-page);
  border: 1px solid var(--xzb-border);
  border-radius: 8px;
  font-size: 13px;
  color: var(--xzb-text-primary);
  cursor: pointer;
}
.edit-pick-arrow { font-size: 10px; color: var(--xzb-text-muted); }
.edit-actions {
  display: flex; gap: 10px;
  margin-top: 14px;
}
.edit-del {
  flex: 1;
  padding: 10px;
  text-align: center;
  background: var(--xzb-expense-card-bg);
  color: var(--xzb-expense-card-text, #EF4444);
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
.edit-save {
  flex: 1;
  padding: 10px;
  text-align: center;
  background: var(--xzb-primary);
  color: var(--xzb-primary-text, #FFFFFF);
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
</style>
