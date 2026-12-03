<!-- 概览 / 手机明细首页：4 统计卡 + 分类占比环形图 + 每日趋势 + 预算进度 + 最近流水 -->
<template>
  <view class="page">
    <!-- 4 张统计卡片（PC 横排 4 列，手机 2 列） -->
    <view class="summary-grid">
      <view class="sum-card">
        <text class="sum-label">本月支出</text>
        <view class="sum-value expense">¥{{ Number(summary.expense || 0).toFixed(2) }}</view>
      </view>
      <view class="sum-card">
        <text class="sum-label">本月收入</text>
        <view class="sum-value income">¥{{ Number(summary.income || 0).toFixed(2) }}</view>
      </view>
      <view class="sum-card">
        <text class="sum-label">本月结余</text>
        <view class="sum-value" :class="{ income: summary.balance >= 0, expense: summary.balance < 0 }">{{ summary.balance < 0 ? '-' : '' }}¥{{ Number(Math.abs(summary.balance || 0)).toFixed(2) }}</view>
      </view>
      <view class="sum-card">
        <text class="sum-label">净资产</text>
        <view class="sum-value" :class="{ negative: totalBalance < 0 }">{{ totalBalance < 0 ? '-' : '' }}¥{{ Number(Math.abs(totalBalance || 0)).toFixed(2) }}</view>
      </view>
    </view>

    <!-- 分类支出占比（SVG 环形图） -->
    <view class="chart-card">
      <text class="chart-title">本月分类支出占比</text>
      <view class="chart-body">
        <view class="donut-wrap">
          <!-- 纯 SVG 环形图：用 stroke-dasharray 实现，零第三方依赖 -->
          <svg v-if="donutSegments.length > 0" class="donut-svg" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="48" fill="none" stroke="#F7F8FA" stroke-width="16" />
            <circle
              v-for="(seg, i) in donutSegments"
              :key="i"
              cx="60" cy="60" r="48"
              fill="none"
              :stroke="seg.color"
              stroke-width="16"
              :stroke-dasharray="seg.dash + ' ' + (CIRC - seg.dash)"
              :stroke-dashoffset="seg.offset"
              transform="rotate(-90 60 60)"
              stroke-linecap="butt"
            />
            <text x="60" y="56" text-anchor="middle" class="donut-center-label">支出</text>
            <text x="60" y="74" text-anchor="middle" class="donut-center-value">¥{{ fmt(summary.expense) }}</text>
          </svg>
          <view v-else class="donut-empty">
            <text>暂无支出数据</text>
          </view>
        </view>
        <view class="donut-legend">
          <view v-for="(seg, i) in donutSegments" :key="i" class="legend-item">
            <view class="legend-dot" :style="{ background: seg.color }"></view>
            <text class="legend-name">{{ seg.name }}</text>
            <text class="legend-pct">{{ seg.pct }}%</text>
            <text class="legend-amt">¥{{ fmt(seg.total) }}</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 本月每日收支趋势（SVG 柱状图） -->
    <view class="chart-card">
      <text class="chart-title">本月每日收支趋势</text>
      <view class="bar-wrap">
        <svg v-if="dailyBars.length > 0" class="bar-svg" :viewBox="'0 0 ' + barW + ' 120'" preserveAspectRatio="none">
          <!-- 背景网格线 -->
          <line v-for="g in 3" :key="'g'+g" :x1="0" :x2="barW" :y1="20+g*20" :y2="20+g*20" stroke="#EAEDF2" stroke-width="1" />
          <!-- 柱：支出（红）+ 收入（绿），每日两根并排 -->
          <g v-for="(d, i) in dailyBars" :key="i">
            <rect
              :x="i * (barW / dailyBars.length) + 2"
              :width="Math.max(2, (barW / dailyBars.length) / 2 - 3)"
              :y="barY(d.expense, d.max)"
              :height="barH(d.expense, d.max)"
              :fill="expenseColor"
              rx="1"
              opacity="0.85"
            />
            <rect
              :x="i * (barW / dailyBars.length) + 2 + Math.max(2, (barW / dailyBars.length) / 2 - 3)"
              :width="Math.max(2, (barW / dailyBars.length) / 2 - 3)"
              :y="barY(d.income, d.max)"
              :height="barH(d.income, d.max)"
              :fill="incomeColor"
              rx="1"
              opacity="0.85"
            />
          </g>
          <!-- X 轴标签：每 5 天一个 -->
          <text
            v-for="(d, i) in dailyBars"
            :key="'x'+i"
            v-show="i % 5 === 0 || i === dailyBars.length - 1"
            :x="i * (barW / dailyBars.length) + 2"
            y="116"
            class="bar-xlabel"
          >{{ i + 1 }}</text>
        </svg>
        <view v-else class="bar-empty">
          <text>本月暂无流水</text>
        </view>
        <view class="bar-legend">
          <view class="bar-legend-item">
            <view class="bar-legend-dot" style="background:#EF4444;"></view>
            <text>支出</text>
          </view>
          <view class="bar-legend-item">
            <view class="bar-legend-dot" style="background:#10B981;"></view>
            <text>收入</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 本月预算进度概览 -->
    <view v-if="budgetOverview.length > 0" class="chart-card">
      <text class="chart-title">本月预算进度</text>
      <view class="budget-list">
        <view v-for="b in budgetOverview" :key="b.id" class="budget-row">
          <view class="budget-row-head">
            <text class="budget-name">{{ b.label }}</text>
            <text class="budget-pct" :class="b.pctClass">{{ b.pct }}%</text>
          </view>
          <view class="budget-bar">
            <view class="budget-bar-fill" :style="{ width: b.pct + '%', background: b.barColor }"></view>
          </view>
          <view class="budget-row-nums">
            <text>已用 ¥{{ fmt(b.used) }}</text>
            <text :class="{ over: b.used > b.amount }">剩余 ¥{{ fmt(Math.max(0, b.amount - b.used)) }}</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 最近流水 -->
    <view class="section">
      <view class="section-head">
        <text class="section-title">最近流水</text>
        <view class="section-more" @click="toggleShowAll">
          <text>查看全部 ›</text>
        </view>
      </view>
      <view class="tx-list">
        <view v-if="recent.length === 0" class="tx-empty">
          <text>暂无流水，点「记一笔」开始</text>
        </view>
        <view v-for="g in recentGrouped" :key="g.date" class="tx-day">
          <view class="tx-day-head">
            <text class="tx-day-label">{{ g.label }}</text>
            <text class="tx-day-net" :class="{ income: g.net >= 0, expense: g.net < 0 }">
              {{ g.net >= 0 ? '+' : '-' }}¥{{ fmt(Math.abs(g.net)) }}
            </text>
          </view>
          <view v-for="t in g.items" :key="t.id" class="tx-item" @click="editTx(t)">
            <view class="tx-icon" :style="{ background: catColor(t.category_id) + '18', color: catColor(t.category_id) }">
              <text>{{ catIcon(t.category_id) }}</text>
            </view>
            <view class="tx-info">
              <text class="tx-cat">{{ catName(t.category_id) }}</text>
              <text class="tx-note">{{ t.note || (t.type === 'transfer' ? '转账' : '') }}</text>
            </view>
            <view class="tx-right">
              <text class="tx-amount" :class="{ income: t.type === 'income', expense: t.type === 'expense', transfer: t.type === 'transfer' }">
                {{ t.type === 'income' ? '+' : t.type === 'expense' ? '-' : '' }}¥{{ fmt(t.amount) }}
              </text>
              <text class="tx-account">{{ nameOf(t.account_id) }}</text>
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- 编辑弹层 -->
    <view v-if="editTxRec" class="edit-backdrop" @click="editTxRec = null">
      <view class="edit-sheet" @click.stop>
        <text class="edit-title">编辑流水</text>
        <view class="edit-row">
          <text class="edit-label">备注</text>
          <input class="edit-input" v-model="editTxRec.note" placeholder="备注" />
        </view>
        <view class="edit-actions">
          <view class="edit-del" @click="confirmDelete"><text>删除</text></view>
          <view class="edit-save" @click="saveEdit"><text>保存</text></view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'

const CIRC = 2 * Math.PI * 48 // 环形周长（r=48）
const expenseColor = '#EF4444'
const incomeColor = '#10B981'

export default {
  name: 'OverviewPage',
  emits: ['view-all'],
  setup(props, { emit }) {
    const store = useLedgerStore()

    function todayStr() {
      const d = new Date()
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    }
    const month = String(todayStr()).slice(0, 7)

    const summary = computed(() => {
      let s
      try {
        s = store.summarizeMonth(store.activeTransactions, month)
      } catch (e) {
        s = { income: 0, expense: 0, balance: 0 }
      }
      return {
        income: Number(s && s.income) || 0,
        expense: Number(s && s.expense) || 0,
        balance: Number(s && s.balance) || 0,
      }
    })
    const totalBalance = computed(() => {
      const bal = store.activeAccounts.reduce((sum, a) => sum + (Number(store.balances[a.id]) || 0), 0)
      return Number(bal) || 0
    })

    // 分类支出占比（环形图数据）
    const donutSegments = computed(() => {
      const map = {}
      for (const t of store.activeTransactions) {
        if (t.type !== 'expense' || !t.category_id) continue
        if (String(t.occurred_at || '').slice(0, 7) !== month) continue
        map[t.category_id] = (map[t.category_id] || 0) + t.amount
      }
      const total = Object.values(map).reduce((s, v) => s + v, 0)
      if (total === 0) return []
      const C = CIRC
      let acc = 0
      const out = []
      // 按金额降序
      const entries = Object.entries(map).sort((a, b) => b[1] - a[1])
      for (const [catId, amt] of entries) {
        const c = store.activeCategories.find((x) => x.id === catId)
        const dash = (amt / total) * C
        out.push({
          id: catId,
          name: c ? c.name : '未知',
          color: c ? c.color : '#9CA3AF',
          total: amt,
          pct: Math.round((amt / total) * 100),
          dash: dash,
          offset: -acc,
        })
        acc += dash
      }
      return out
    })

    // 本月每日收支趋势（柱状图数据）
    const dailyBars = computed(() => {
      const now = new Date()
      const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
      const txs = store.activeTransactions.filter((t) => String(t.occurred_at || '').slice(0, 7) === month)
      const bars = []
      let max = 0
      for (let d = 1; d <= daysInMonth; d++) {
        const prefix = month + '-' + String(d).padStart(2, '0')
        let inc = 0, exp = 0
        for (const t of txs) {
          if (String(t.occurred_at).slice(0, 10) !== prefix) continue
          if (t.type === 'income') inc += t.amount
          else if (t.type === 'expense') exp += t.amount
        }
        max = Math.max(max, inc, exp)
        bars.push({ day: d, income: inc, expense: exp, max })
      }
      if (max === 0) max = 1
      return bars.map((b) => ({ ...b, max }))
    })
    const barW = 300 // SVG 视口宽
    function barY(v, max) {
      const h = barH(v, max)
      return 90 - h
    }
    function barH(v, max) {
      if (max <= 0) return 0
      return (v / max) * 70
    }

    // 预算进度概览
    const budgetOverview = computed(() => {
      const list = []
      const totalB = store.activeBudgets.find((b) => b.category_id == null && b.period_month === month)
      if (totalB) {
        const used = store.usedForBudget(month, null)
        const pct = totalB.amount > 0 ? Math.min(100, Math.round((used / totalB.amount) * 100)) : 0
        list.push({
          id: totalB.id, label: '总预算', amount: totalB.amount, used, pct,
          pctClass: pct >= 100 ? 'over' : pct >= 80 ? 'warn' : 'ok',
          barColor: pct >= 100 ? '#EF4444' : pct >= 80 ? '#F59E0B' : '#2563EB',
        })
      }
      for (const b of store.activeBudgets.filter((x) => x.category_id != null && x.period_month === month)) {
        const c = store.activeCategories.find((x) => x.id === b.category_id)
        const used = store.usedForBudget(month, b.category_id)
        const pct = b.amount > 0 ? Math.min(100, Math.round((used / b.amount) * 100)) : 0
        list.push({
          id: b.id, label: c ? c.name : '分类', amount: b.amount, used, pct,
          pctClass: pct >= 100 ? 'over' : pct >= 80 ? 'warn' : 'ok',
          barColor: pct >= 100 ? '#EF4444' : pct >= 80 ? '#F59E0B' : '#2563EB',
        })
      }
      return list
    })

    // 最近流水
    const recent = computed(() => {
      return store.activeTransactions
        .slice()
        .sort((a, b) => String(b.occurred_at || '').localeCompare(String(a.occurred_at || '')))
        .slice(0, 10)
    })
    const recentGrouped = computed(() => {
      const map = {}
      for (const t of recent.value) {
        const day = String(t.occurred_at || '').slice(0, 10)
        if (!map[day]) map[day] = { date: day, items: [], net: 0 }
        map[day].items.push(t)
        if (t.type === 'income') map[day].net += t.amount
        else if (t.type === 'expense') map[day].net -= t.amount
      }
      const out = Object.values(map).sort((a, b) => b.date.localeCompare(a.date))
      for (const g of out) {
        const d = new Date(g.date + 'T00:00:00')
        const today = todayStr()
        const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
        if (g.date === today) g.label = '今天'
        else if (g.date === yesterday) g.label = '昨天'
        else g.label = (d.getMonth() + 1) + '月' + d.getDate() + '日'
      }
      return out
    })

    function catName(id) {
      const c = store.activeCategories.find((x) => x.id === id)
      return c ? c.name : (id ? '未知' : '转账')
    }
    function catIcon(id) {
      const c = store.activeCategories.find((x) => x.id === id)
      return c ? c.icon : '⇄'
    }
    function catColor(id) {
      const c = store.activeCategories.find((x) => x.id === id)
      return c ? c.color : '#2563EB'
    }
    function nameOf(id) {
      if (!id) return ''
      const a = store.activeAccounts.find((x) => x.id === id)
      return a ? a.name : ''
    }
    function fmt(v) {
      const n = Number(v)
      if (isNaN(n)) return '0.00'
      return n.toFixed(2)
    }

    // 编辑
    const showAll = ref(false)
    function toggleShowAll() {
      emit('view-all')
    }

    const editTxRec = ref(null)
    function editTx(t) {
      editTxRec.value = { ...t }
    }
    async function saveEdit() {
      const rec = editTxRec.value
      if (!rec) return
      await store.updateTransaction(rec.id, { note: rec.note })
      editTxRec.value = null
      uni.showToast({ title: '已保存', icon: 'success' })
    }
    function confirmDelete() {
      const rec = editTxRec.value
      if (!rec) return
      uni.showModal({
        title: '删除流水',
        content: '确定删除这笔记录？',
        confirmText: '删除',
        success: (res) => {
          if (res.confirm) {
            store.deleteTransaction(rec.id)
            editTxRec.value = null
            uni.showToast({ title: '已删除', icon: 'success' })
          }
        },
      })
    }

    return {
      CIRC, summary, totalBalance,
      expenseColor, incomeColor,
      donutSegments, dailyBars, barW, barY, barH,
      budgetOverview,
      recent, recentGrouped,
      catName, catIcon, catColor, nameOf, fmt,
      showAll, toggleShowAll,
      editTxRec, editTx, saveEdit, confirmDelete,
    }
  },
}
</script>

<style scoped>
.page { display: flex; flex-direction: column; min-height: 100%; background: #F7F8FA; padding-bottom: 90px; }

.summary-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  padding: 12px 16px;
}
.sum-card {
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 12px;
  padding: 14px;
  display: flex; flex-direction: column; gap: 6px;
  min-width: 0;
  overflow: hidden;
}
@media (min-width: 768px) {
  .summary-grid {
    grid-template-columns: repeat(4, 1fr);
    grid-auto-rows: minmax(84px, auto);
    padding: 16px 24px;
  }
  .sum-card { padding: 16px 18px; min-width: 0; }
  .sum-value { font-size: 22px; }
  .chart-card { margin: 0 24px 12px; }
  .section { padding: 0 24px; }
}
.sum-card {
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 12px;
  padding: 14px;
  display: flex; flex-direction: column; gap: 6px;
  min-width: 0;
  overflow: hidden;
}
.sum-label { font-size: 11px; color: #6B7280; font-weight: 500; }
.sum-value {
  display: block;
  font-size: 20px; font-weight: 700; color: #111827;
  font-variant-numeric: tabular-nums;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  line-height: 1.2;
  min-height: 24px;
}
.sum-value.income { color: #10B981; }
.sum-value.expense { color: #EF4444; }
.sum-value.negative { color: #EF4444; }

.chart-card {
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 12px;
  padding: 14px;
  margin: 0 16px 12px;
}
.chart-title { font-size: 13px; font-weight: 700; color: #111827; margin-bottom: 10px; display: block; }

/* 环形图 */
.chart-body { display: flex; gap: 14px; }
.donut-wrap { flex-shrink: 0; }
.donut-svg { width: 120px; height: 120px; }
.donut-center-label { font-size: 11px; fill: #9CA3AF; }
.donut-center-value { font-size: 14px; font-weight: 700; fill: #111827; font-variant-numeric: tabular-nums; }
.donut-empty {
  width: 120px; height: 120px;
  display: flex; align-items: center; justify-content: center;
  color: #D1D5DB; font-size: 12px;
}
.donut-legend { flex: 1; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.legend-item { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.legend-dot { width: 10px; height: 10px; border-radius: 3px; flex-shrink: 0; }
.legend-name { color: #374151; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.legend-pct { color: #9CA3AF; width: 32px; text-align: right; font-variant-numeric: tabular-nums; }
.legend-amt { color: #111827; font-weight: 600; width: 64px; text-align: right; font-variant-numeric: tabular-nums; }

/* 柱状图 */
.bar-wrap { }
.bar-svg { width: 100%; height: 120px; display: block; }
.bar-xlabel { font-size: 8px; fill: #9CA3AF; }
.bar-empty { text-align: center; padding: 30px; color: #9CA3AF; font-size: 13px; }
.bar-legend { display: flex; gap: 14px; margin-top: 8px; }
.bar-legend-item { display: flex; align-items: center; gap: 5px; font-size: 11px; color: #6B7280; }
.bar-legend-dot { width: 10px; height: 10px; border-radius: 2px; }

/* 预算进度 */
.budget-list { display: flex; flex-direction: column; gap: 10px; }
.budget-row { }
.budget-row-head {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 5px;
}
.budget-name { font-size: 13px; color: #374151; font-weight: 500; }
.budget-pct { font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
.budget-pct.ok { color: #2563EB; }
.budget-pct.warn { color: #F59E0B; }
.budget-pct.over { color: #EF4444; }
.budget-bar {
  height: 8px;
  background: #F7F8FA;
  border-radius: 4px;
  overflow: hidden;
  margin-bottom: 5px;
}
.budget-bar-fill { height: 100%; border-radius: 4px; transition: width 0.3s; }
.budget-row-nums {
  display: flex; justify-content: space-between;
  font-size: 11px; color: #6B7280;
  font-variant-numeric: tabular-nums;
}
.budget-row-nums .over { color: #EF4444; font-weight: 600; }

/* 最近流水 */
.section { margin-top: 4px; padding: 0 16px; }
.section-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 0;
}
.section-title { font-size: 14px; font-weight: 700; color: #111827; }
.section-more {
  font-size: 12px; color: #2563EB; cursor: pointer;
  padding: 4px 8px;
}
.tx-list { }
.tx-empty { text-align: center; padding: 30px 0; color: #9CA3AF; font-size: 13px; }
.tx-day { margin-bottom: 12px; }
.tx-day-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 4px 0;
}
.tx-day-label { font-size: 11px; color: #9CA3AF; font-weight: 500; }
.tx-day-net { font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; }
.tx-day-net.income { color: #10B981; }
.tx-day-net.expense { color: #EF4444; }
.tx-item {
  display: flex; align-items: center; gap: 10px;
  padding: 9px 12px;
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 10px;
  margin-bottom: 5px;
  cursor: pointer;
}
.tx-item:active { background: #F7F8FA; }
.tx-icon {
  width: 34px; height: 34px; border-radius: 9px;
  display: flex; align-items: center; justify-content: center;
  font-size: 15px;
  flex-shrink: 0;
}
.tx-info { flex: 1; display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.tx-cat { font-size: 13px; color: #111827; font-weight: 500; }
.tx-note { font-size: 11px; color: #9CA3AF; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tx-right { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; }
.tx-amount { font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; }
.tx-amount.income { color: #10B981; }
.tx-amount.expense { color: #EF4444; }
.tx-amount.transfer { color: #2563EB; }
.tx-account { font-size: 10px; color: #9CA3AF; }

.edit-backdrop {
  position: fixed; inset: 0; z-index: 400;
  background: rgba(17,24,39,0.35);
  display: flex; align-items: flex-end; justify-content: center;
}
.edit-sheet {
  width: 100%; max-width: 420px;
  background: #FFFFFF;
  border-radius: 16px 16px 0 0;
  padding: 16px;
}
.edit-title { font-size: 15px; font-weight: 700; color: #111827; margin-bottom: 12px; }
.edit-row {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 0;
}
.edit-label { font-size: 13px; color: #6B7280; width: 40px; flex-shrink: 0; }
.edit-input { flex: 1; font-size: 13px; color: #111827; }
.edit-actions { display: flex; gap: 10px; margin-top: 14px; }
.edit-del {
  flex: 1; padding: 10px; text-align: center;
  background: #FEF2F2; color: #EF4444;
  font-size: 13px; font-weight: 600;
  border-radius: 8px; cursor: pointer;
}
.edit-save {
  flex: 1; padding: 10px; text-align: center;
  background: #2563EB; color: #FFFFFF;
  font-size: 13px; font-weight: 600;
  border-radius: 8px; cursor: pointer;
}
</style>
