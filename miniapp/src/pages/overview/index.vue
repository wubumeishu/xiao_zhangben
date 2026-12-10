<!-- 概览 / 手机明细首页：4 统计卡 + 分类占比环形图 + 每日趋势 + 预算进度 + 最近流水 -->
<template>
  <view class="page" :class="themeStore.themeClass">
    <!-- 轻量页头：当前账本名 + 月份 -->
    <view class="page-head">
      <text class="page-head-title">明细</text>
      <text class="page-head-sub">{{ ledgerName }} · {{ monthLabel }}</text>
    </view>

    <!-- AI 智能助手入口横幅（Phase 6C-2a；仅已登录态渲染，未登录隐藏避免触发 /api/ai/* 401） -->
    <view v-if="authStore.isLoggedIn" class="ai-banner" @click="openAiAssistant">
      <view class="ai-banner-content">
        <text class="ai-banner-title">AI 智能助手</text>
        <text class="ai-banner-sub">试试语音或对话记账，省心省事</text>
      </view>
      <view class="ai-banner-arrow">
        <text>›</text>
      </view>
    </view>

    <!-- 4 张统计卡片（PC 横排 4 列，手机 2 列） -->
    <view class="summary-grid">
      <view class="sum-card expense-card">
        <text class="sum-label">本月支出</text>
        <view class="sum-value expense">¥{{ Number(summary.expense || 0).toFixed(2) }}</view>
      </view>
      <view class="sum-card income-card">
        <text class="sum-label">本月收入</text>
        <view class="sum-value income">¥{{ Number(summary.income || 0).toFixed(2) }}</view>
      </view>
      <view class="sum-card balance-card">
        <text class="sum-label">本月结余</text>
        <view class="sum-value balance" :class="{ negative: summary.balance < 0 }">{{ summary.balance < 0 ? '-' : '' }}¥{{ Number(Math.abs(summary.balance || 0)).toFixed(2) }}</view>
      </view>
      <view class="sum-card net-card-plain">
        <text class="sum-label">净资产</text>
        <view class="sum-value net" :class="{ negative: totalBalance < 0 }">{{ totalBalance < 0 ? '-' : '' }}¥{{ Number(Math.abs(totalBalance || 0)).toFixed(2) }}</view>
      </view>
    </view>

    <!-- 分类支出占比（ECharts 环形图：左侧 40% 环形 + 右侧 60% 图例；>6 项尾部归并「其他」） -->
    <view class="chart-card">
      <text class="chart-title">本月分类支出占比</text>
      <view v-if="donutOption" class="donut-flex">
        <view class="donut-left">
          <EChartBox :option="donutOption" :theme-tokens="themeStore.chartTokens" height="180px" />
        </view>
        <view class="donut-right">
          <view
            v-for="(s, si) in donutSegments"
            :key="si"
            class="donut-row"
            :class="{ 'is-last': si === donutSegments.length - 1 }"
          >
            <view class="donut-dot" :style="{ background: s.color }"></view>
            <text class="donut-name">{{ s.name }}</text>
            <text class="donut-pct">{{ s.pct }}%</text>
            <text class="donut-amt">¥{{ Number(s.total).toFixed(2) }}</text>
          </view>
        </view>
      </view>
      <view v-else class="donut-empty-card"><text>本月暂无支出数据</text></view>
    </view>

    <!-- 本月每日收支趋势（ECharts：支出红柱 + 收入绿柱 + 结余折线，月内 1~31 日刻度；收窄 left 偏移视觉居中） -->
    <view class="chart-card">
      <text class="chart-title">本月每日收支趋势</text>
      <EChartBox v-if="trendOption" :option="trendOption" :theme-tokens="themeStore.chartTokens" height="240px" />
      <view v-else class="bar-empty"><text>本月暂无流水</text></view>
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
          <view class="tx-day-card">
            <view v-for="(t, ti) in g.items" :key="t.id" class="tx-item" :class="{ 'is-last': ti === g.items.length - 1 }" @click="editTx(t)">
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
                <text class="tx-time" v-if="displayTime(t.occurred_at)">{{ displayTime(t.occurred_at) }}</text>
                <text class="tx-account">{{ nameOf(t.account_id) }}</text>
              </view>
            </view>
          </view>
        </view>
      </view>
    </view>

  </view>
</template>

<script>
import { ref, computed } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'
import { useAuthStore } from '../../store/auth.js'
import { useThemeStore } from '../../store/theme.js'
import { dayKey, monthKey, displayTime, sortDescByOccurredAt } from '../../utils/datetime.js'
import EChartBox from '../../components/echart-box.vue'

const CIRC = 2 * Math.PI * 48 // 环形周长（r=48）

export default {
  name: 'OverviewPage',
  components: { EChartBox },
  emits: ['view-all'],
  setup(props, { emit }) {
    const store = useLedgerStore()
    const authStore = useAuthStore()
    const themeStore = useThemeStore()
    const tk = computed(() => themeStore.chartTokens)
    const expenseColor = computed(() => tk.value.expenseColor)
    const incomeColor = computed(() => tk.value.incomeColor)

    function todayStr() {
      const d = new Date()
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    }
    const month = monthKey(todayStr())
    const monthLabel = computed(() => month.replace('-', '年') + '月')
    const ledgerName = computed(() => (store.activeLedger && store.activeLedger.name) || '我的账本')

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
        if (monthKey(t.occurred_at) !== month) continue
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
      const txs = store.activeTransactions.filter((t) => monthKey(t.occurred_at) === month)
      const bars = []
      let max = 0
      for (let d = 1; d <= daysInMonth; d++) {
        const prefix = month + '-' + String(d).padStart(2, '0')
        let inc = 0, exp = 0
        for (const t of txs) {
          if (dayKey(t.occurred_at) !== prefix) continue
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

    // ECharts：分类占比环形图（缩小环形 + 中心总额；>6 项尾部归并为「其他」；
    // 图例关闭（右侧自定义列表承担），网格收窄对称）
    const donutOption = computed(() => {
      const segs = donutSegments.value
      if (!segs.length) return null
      // 前 5 项保留，其余归并为「其他」
      const top = segs.slice(0, 5)
      const rest = segs.slice(5)
      const otherAmt = rest.reduce((s, x) => s + x.total, 0)
      const data = top.map((s) => ({ name: s.name, value: s.total, itemStyle: { color: s.color } }))
      if (otherAmt > 0) data.push({ name: '其他', value: otherAmt, itemStyle: { color: '#9CA3AF' } })
      const totalExp = summary.value.expense || 0
      return {
        color: [tk.value.expenseColor, '#F59E0B', tk.value.balanceColor, tk.value.incomeColor, '#8B5CF6', '#EC4899', '#9CA3AF'],
        tooltip: { trigger: 'item', formatter: (p) => p.name + '：¥' + (Number(p.value) || 0).toFixed(2) + '（' + p.percent + '%）' },
        legend: { show: false },
        series: [
          {
            type: 'pie',
            radius: ['48%', '78%'],
            center: ['50%', '50%'],
            avoidLabelOverlap: false,
            label: { show: false },
            labelLine: { show: false },
            data,
          },
        ],
        graphic: {
          type: 'text',
          left: 'center',
          top: 'center',
          style: {
            text: '¥' + totalExp.toFixed(2),
            fill: tk.value.tooltipText,
            fontSize: 14,
            fontWeight: 700,
            textAlign: 'center',
          },
        },
      }
    })

    // ECharts：每日收支趋势（支出红柱 + 收入绿柱 + 结余折线，月内 1~31 日刻度）
    const trendOption = computed(() => {
      const bars = dailyBars.value
      if (!bars.length) return null
      const days = bars.map((b) => b.day)
      return {
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          formatter: (items) => {
            if (!items || !items.length) return ''
            const d = items[0].dataIndex
            const b = bars[d] || {}
            return '第 ' + (d + 1) + ' 天<br/>支出：¥' + (Number(b.expense) || 0).toFixed(2) +
              '<br/>收入：¥' + (Number(b.income) || 0).toFixed(2) +
              '<br/>结余：¥' + (((Number(b.income) || 0) - (Number(b.expense) || 0)).toFixed(2))
          },
        },
        legend: { data: ['支出', '收入', '结余'], top: 0, textStyle: { fontSize: 11, color: tk.value.axisTextColor } },
        grid: { left: 10, right: 10, top: 26, bottom: 22, containLabel: true },
        xAxis: {
          type: 'category',
          data: days,
          axisLabel: { fontSize: 10, color: tk.value.axisTextColor, interval: Math.max(0, Math.floor(days.length / 8) - 1) },
          axisLine: { lineStyle: { color: tk.value.gridLineColor } },
        },
        yAxis: {
          type: 'value',
          splitLine: { lineStyle: { color: tk.value.gridLineColor } },
          axisLabel: { fontSize: 10, color: tk.value.axisTextColor },
        },
        series: [
          { name: '支出', type: 'bar', data: bars.map((b) => b.expense), itemStyle: { color: tk.value.expenseColor, borderRadius: [2, 2, 0, 0] }, barGap: '20%' },
          { name: '收入', type: 'bar', data: bars.map((b) => b.income), itemStyle: { color: tk.value.incomeColor, borderRadius: [2, 2, 0, 0] } },
          {
            name: '结余', type: 'line',
            data: bars.map((b) => Number((b.income - b.expense).toFixed(2))),
            smooth: tk.value.smooth,
            lineStyle: { width: 2, color: tk.value.balanceColor, type: tk.value.smooth ? 'solid' : 'solid' },
            itemStyle: { color: tk.value.balanceColor },
            symbol: 'circle', symbolSize: 5,
            areaStyle: tk.value.areaGradient ? {
              color: {
                type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
                colorStops: [
                  { offset: 0, color: tk.value.areaStartColor },
                  { offset: 1, color: tk.value.areaEndColor },
                ],
              },
            } : undefined,
          },
        ],
      }
    })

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

    // 最近流水（同一天内按发生时间倒序）
    const recent = computed(() => sortDescByOccurredAt(store.activeTransactions).slice(0, 10))
    const recentGrouped = computed(() => {
      const map = {}
      for (const t of recent.value) {
        const day = dayKey(t.occurred_at)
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

    // 编辑：统一走主壳的 TransactionEditModal（store.editingTransaction）
    const showAll = ref(false)
    function toggleShowAll() {
      emit('view-all')
    }
    function editTx(t) {
      store.openEditTransaction(t)
    }

    function openAiAssistant() {
      if (!authStore.isLoggedIn) return
      uni.navigateTo({ url: '/pages/ai-assistant/index' })
    }

    return {
      CIRC, summary, totalBalance,
      monthLabel, ledgerName,
      authStore,
      themeStore, expenseColor, incomeColor,
      donutSegments, dailyBars, barW, barY, barH,
      donutOption, trendOption,
      budgetOverview,
      recent, recentGrouped,
      catName, catIcon, catColor, nameOf, fmt, displayTime,
      showAll, toggleShowAll,
      editTx,
      openAiAssistant,
    }
  },
}
</script>

<style scoped>
.page { display: flex; flex-direction: column; background: var(--xzb-bg-page, #F7F8FA); padding-bottom: 90px; }

/* 轻量页头：标题 + 账本/月份副题，与下方横幅/指标卡拉开舒适间距 */
.page-head {
  padding: 16px 16px 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.page-head-title { font-size: 20px; font-weight: 700; color: var(--xzb-text-primary); }
.page-head-sub { font-size: 11px; color: var(--xzb-text-muted); }

/* Phase 6C-2a：AI 智能助手入口横幅 */
.ai-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 12px 16px 0;
  padding: 14px 16px;
  background: var(--xzb-ai-banner-bg, #EFF6FF);
  border: 1px solid var(--xzb-ai-banner-border, #BFDBFE);
  border-radius: var(--xzb-radius-card, 12px);
  cursor: pointer;
}
.ai-banner-content {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.ai-banner-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--xzb-primary-soft-text, #2563EB);
}
.ai-banner-sub {
  font-size: 11px;
  color: var(--xzb-text-secondary, #6B7280);
}
.ai-banner-arrow {
  flex-shrink: 0;
  font-size: 20px;
  color: var(--xzb-primary-soft-text, #2563EB);
  font-weight: 700;
  margin-left: 8px;
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  padding: 12px 16px;
}
.sum-card {
  background: var(--xzb-bg-card, #FFFFFF);
  border: 1px solid var(--xzb-border, #EAEDF2);
  border-radius: var(--xzb-radius-card, 12px);
  box-shadow: var(--xzb-shadow-card, 0 1px 2px rgba(17, 24, 39, 0.04));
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
/* Phase 6A：指标卡主题化（纯白 = 平面白卡 + 细边框；简约 = 轻渐变卡 + 白字） */
.sum-card.expense-card { background: var(--xzb-expense-card-bg); border-color: transparent; }
.sum-card.expense-card .sum-label { color: var(--xzb-expense-card-sub); }
.sum-card.income-card { background: var(--xzb-income-card-bg); border-color: transparent; }
.sum-card.income-card .sum-label { color: var(--xzb-income-card-sub); }
/* overview 的净资产卡 = 白底深字（与本月结余同层，渐变净卡专供账户页） */
.sum-card.net-card-plain { background: var(--xzb-bg-card, #FFFFFF); border-color: var(--xzb-border, #EAEDF2); }
.sum-label { font-size: 11px; color: var(--xzb-text-secondary); font-weight: 500; }
.sum-value {
  display: block;
  font-size: 20px; font-weight: 700; color: var(--xzb-text-primary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  line-height: 1.2;
  min-height: 24px;
}
/* 渐变指标卡（仅 expense-card / income-card 内）的金额文字跟随卡片主题文字色 */
.sum-card.expense-card .sum-value { color: var(--xzb-expense-card-text); }
.sum-card.income-card .sum-value { color: var(--xzb-income-card-text); }
/* 白底卡（balance-card / net-card-plain）：金额用主文字色，负值用支出色，杜绝白底白字 */
.sum-card.balance-card .sum-label { color: var(--xzb-text-secondary); }
.sum-card.balance-card .sum-value { color: var(--xzb-text-primary); }
.sum-card.balance-card .sum-value.negative { color: var(--xzb-expense-text, #EF4444); }
.sum-card.net-card-plain .sum-label { color: var(--xzb-text-secondary); }
.sum-card.net-card-plain .sum-value { color: var(--xzb-text-primary); }
.sum-card.net-card-plain .sum-value.negative { color: var(--xzb-expense-text, #EF4444); }

.chart-card {
  background: var(--xzb-bg-card, #FFFFFF);
  border: 1px solid var(--xzb-border, #EAEDF2);
  border-radius: var(--xzb-radius-card, 12px);
  box-shadow: var(--xzb-shadow-card, 0 1px 2px rgba(17, 24, 39, 0.04));
  padding: 14px;
  margin: 0 16px 12px;
}
.chart-title { font-size: 13px; font-weight: 700; color: var(--xzb-text-primary); margin-bottom: 10px; display: block; }

/* 环形图：横向左右布局（左 40% 环形 + 右 60% 图例），明显压缩卡片高度 */
.donut-flex {
  display: flex;
  gap: 10px;
  align-items: center;
}
.donut-left {
  width: 40%;
  flex-shrink: 0;
}
.donut-right {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.donut-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
  border-bottom: 1px solid var(--xzb-bg-subtle);
}
/* 显式去底线（禁 :last-child） */
.donut-row.is-last { border-bottom: none; }
.donut-dot {
  width: 8px; height: 8px;
  border-radius: 2px;
  flex-shrink: 0;
}
.donut-name {
  font-size: 12px;
  color: var(--xzb-text-primary);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.donut-pct {
  font-size: 11px;
  color: var(--xzb-text-muted);
  font-variant-numeric: tabular-nums;
  width: 30px;
  text-align: right;
}
.donut-amt {
  font-size: 11px;
  font-weight: 600;
  color: var(--xzb-text-primary);
  font-variant-numeric: tabular-nums;
  width: 60px;
  text-align: right;
}
/* 环形图空状态（整卡占位，避免空白画布） */
.donut-empty-card {
  text-align: center;
  padding: 32px 0;
  color: var(--xzb-text-muted);
  font-size: 13px;
}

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
.budget-name { font-size: 13px; color: var(--xzb-text-primary); font-weight: 500; }
.budget-pct { font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
.budget-pct.ok { color: var(--xzb-primary); }
.budget-pct.warn { color: #F59E0B; }
.budget-pct.over { color: #EF4444; }
.budget-bar {
  height: 8px;
  background: var(--xzb-bg-subtle);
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
.section-title { font-size: 14px; font-weight: 700; color: var(--xzb-text-primary); }
.section-more {
  font-size: 12px; color: var(--xzb-primary); cursor: pointer;
  padding: 4px 8px;
}
.tx-list { }
.tx-empty { text-align: center; padding: 30px 0; color: #9CA3AF; font-size: 13px; }
.tx-day { margin-bottom: 12px; }
.tx-day-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 4px 2px;
}
.tx-day-label { font-size: 11px; color: #9CA3AF; font-weight: 500; }
.tx-day-net { font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; }
.tx-day-net.income { color: var(--xzb-income-text, #10B981); }
.tx-day-net.expense { color: var(--xzb-expense-text, #EF4444); }
/* 同一天多笔流水合在一张大圆角白卡内（降噪：不再每笔独立小卡） */
.tx-day-card {
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: var(--xzb-radius-card, 16px);
  box-shadow: var(--xzb-shadow-card);
  padding: 4px 12px;
}
.tx-item {
  display: flex; align-items: center; gap: 10px;
  padding: 9px 0;
  border-bottom: 1px solid var(--xzb-bg-subtle);
  cursor: pointer;
}
/* 显式去底线（禁 :last-child） */
.tx-item.is-last { border-bottom: none; }
.tx-item:active { background: var(--xzb-bg-subtle); }
.tx-icon {
  width: 34px; height: 34px; border-radius: 9px;
  display: flex; align-items: center; justify-content: center;
  font-size: 15px;
  flex-shrink: 0;
}
.tx-info { flex: 1; display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.tx-cat { font-size: 13px; color: var(--xzb-text-primary); font-weight: 500; }
.tx-note { font-size: 11px; color: #9CA3AF; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tx-right { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; }
.tx-amount { font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; }
.tx-amount.income { color: var(--xzb-income-text, #10B981); }
.tx-amount.expense { color: var(--xzb-expense-text, #EF4444); }
.tx-amount.transfer { color: var(--xzb-primary); }
.tx-time { font-size: 10px; color: #9CA3AF; font-variant-numeric: tabular-nums; }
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