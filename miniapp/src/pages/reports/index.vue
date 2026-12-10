<template>
  <view class="page" :class="themeStore.themeClass">
    <view class="page-head">
      <text class="page-title">报表</text>
    </view>
    <!-- 周期切换（月/年） -->
    <view class="seg-row">
      <view class="seg-group">
        <view class="seg-item" :class="{ 'is-active': period === 'month' }" @click="period = 'month'"><text>按月</text></view>
        <view class="seg-item" :class="{ 'is-active': period === 'year' }" @click="period = 'year'"><text>按年</text></view>
      </view>
    </view>
    <!-- 日期切换栏 -->
    <view class="date-row" v-if="period === 'month'">
      <view class="date-arrow" @click="shiftMonth(-1)"><text>‹</text></view>
      <view class="date-mid" @click="openMonthPicker"><text>{{ monthLabel }}</text></view>
      <view class="date-arrow" @click="shiftMonth(1)"><text>›</text></view>
    </view>
    <view class="date-row" v-else>
      <view class="date-arrow" @click="shiftYear(-1)"><text>‹</text></view>
      <view class="date-mid" @click="openYearPicker"><text>{{ yearLabel }}</text></view>
      <view class="date-arrow" @click="shiftYear(1)"><text>›</text></view>
    </view>
    <!-- 有账月份 / 有账年份快捷胶囊（is-last 显式去边框，禁 :last-child） -->
    <view class="pill-row" v-if="period === 'month'">
      <view class="pill" :class="{ 'is-on': m === selMonth, 'is-last': m === activeMonths[activeMonths.length - 1] }" v-for="m in activeMonths" :key="m" @click="selMonth = m"><text>{{ m }}</text></view>
    </view>
    <view class="pill-row" v-else>
      <view class="pill" :class="{ 'is-on': y === selYear, 'is-last': y === activeYears[activeYears.length - 1] }" v-for="y in activeYears" :key="y" @click="selYear = y"><text>{{ y }}年</text></view>
    </view>
    <!-- 支出 / 收入 / 结余 三项总额 -->
    <view class="stat-row">
      <view class="stat-card"><text class="stat-label">支出</text><text class="stat-value expense">¥{{ fmt(expenseTotal) }}</text></view>
      <view class="stat-card"><text class="stat-label">收入</text><text class="stat-value income">¥{{ fmt(incomeTotal) }}</text></view>
      <view class="stat-card"><text class="stat-label">结余</text><text class="stat-value neutral">¥{{ fmt(incomeTotal - expenseTotal) }}</text></view>
    </view>
    <!-- 收支趋势：支出红柱 + 收入绿柱 + 结余折线 -->
    <view class="chart-card">
      <text class="chart-title">收支趋势</text>
      <EChartBox v-if="trendOption" :theme-tokens="themeStore.chartTokens" :option="trendOption" height="260px" />
      <view v-else class="empty"><text>暂无数据</text></view>
    </view>
    <!-- 净资产变化：浅蓝渐变面积折线 + 智能倒推估算 -->
    <view class="chart-card">
      <view class="nw-head">
        <text class="chart-title">净资产变化</text>
        <!-- 口径开关：含全部流水（推荐）/ 仅计影响余额流水 -->
        <view class="nw-toggle">
          <view class="nw-opt" :class="{ 'is-on': nwScope === 'all' }" @click="nwScope = 'all'"><text>全部流水</text></view>
          <view class="nw-opt" :class="{ 'is-on': nwScope === 'affects' }" @click="nwScope = 'affects'"><text>仅影响余额</text></view>
        </view>
      </view>
      <!-- 顶部三指标 -->
      <view class="nw-stats">
        <view class="nw-stat">
          <text class="nw-stat-label">当前净资产</text>
          <text class="nw-stat-value">¥{{ fmt(nwNow) }}</text>
        </view>
        <view class="nw-stat">
          <text class="nw-stat-label">本期变化</text>
          <text class="nw-stat-value" :class="nwChange >= 0 ? 'up' : 'down'">{{ nwChange >= 0 ? '+' : '' }}{{ fmt(nwChange) }}</text>
        </view>
      </view>
      <EChartBox v-if="netWorthOption" :theme-tokens="themeStore.chartTokens" :option="netWorthOption" height="220px" />
      <view v-else class="empty"><text>暂无净资产数据</text></view>
      <text class="nw-hint">基于当前账户余额与历史流水智能倒推估算</text>
    </view>

    <!-- Phase 6C-2b：AI 财务分析卡（仅已登录态渲染，未登录隐藏避免触发 /api/ai/* 401） -->
    <view v-if="authStore.isLoggedIn" class="ai-analysis-card">
      <view class="ai-analysis-head">
        <text class="ai-analysis-title">AI 财务分析</text>
        <view class="ai-analysis-btn" :class="{ 'is-loading': aiLoading }" @click="generateAnalysis">
          <text>{{ aiLoading ? '生成中...' : (aiResult[selMonth] ? '重新生成' : '生成分析') }}</text>
        </view>
      </view>
      <view v-if="aiResult[selMonth]" class="ai-analysis-body">
        <view class="ai-analysis-headline">
          <text class="ai-analysis-headline-label">核心结论</text>
          <text class="ai-analysis-headline-text">{{ aiResult[selMonth].headline }}</text>
        </view>
        <view v-if="aiResult[selMonth].highlights && aiResult[selMonth].highlights.length" class="ai-analysis-highlights">
          <text class="ai-analysis-section-label">要点</text>
          <view v-for="(h, i) in aiResult[selMonth].highlights" :key="i" class="ai-analysis-highlight-item">
            <text class="ai-analysis-bullet">•</text>
            <text>{{ h }}</text>
          </view>
        </view>
        <view v-if="aiResult[selMonth].suggestion" class="ai-analysis-suggestion">
          <text class="ai-analysis-section-label">实操建议</text>
          <text class="ai-analysis-suggestion-body">{{ aiResult[selMonth].suggestion }}</text>
        </view>
        <text v-if="aiResult[selMonth].cached" class="ai-analysis-cached">命中缓存</text>
      </view>
      <view v-else class="ai-analysis-empty">
        <text>点击「生成分析」获取 AI 财务建议</text>
      </view>
    </view>

    <!-- 分类分析：全部（收支同看）/ 支出 / 收入（is-last 显式去右边框） -->
    <view class="seg-row">
      <view class="seg-group">
        <view class="seg-item" :class="{ 'is-active': catMode === 'all' }" @click="catMode = 'all'"><text>全部</text></view>
        <view class="seg-item" :class="{ 'is-active': catMode === 'expense', 'is-expense': catMode === 'expense' }" @click="catMode = 'expense'"><text>支出</text></view>
        <view class="seg-item seg-item-last" :class="{ 'is-active': catMode === 'income', 'is-income': catMode === 'income' }" @click="catMode = 'income'"><text>收入</text></view>
      </view>
    </view>
    <!-- PC 左右两列 / 手机上下两块（cat-card 显式类替代 > 子代选择器） -->
    <view class="cat-grid">
      <view v-if="catMode === 'all' || catMode === 'expense'" class="chart-card cat-card">
        <text class="chart-title">支出分类</text>
        <EChartBox v-if="expenseDonutOption" :theme-tokens="themeStore.chartTokens" :option="expenseDonutOption" height="200px" />
        <view class="rank-list">
          <view v-for="(r, i) in expenseRank" :key="r.id" class="rank-item" :class="{ 'is-last': i === expenseRank.length - 1 }" @click="toggleRank(r.id)">
            <text class="rank-no" :class="{ top3: i < 3 }">{{ i + 1 }}</text>
            <view class="rank-icon" :style="{ background: r.color + '18', color: r.color }"><text>{{ r.icon }}</text></view>
            <view class="rank-info"><text class="rank-name">{{ r.name }}</text>
              <view class="rank-bar"><view class="rank-bar-fill" :style="{ width: r.pct + '%', background: r.color }"></view></view>
            </view>
            <view class="rank-nums"><text class="rank-amt">¥{{ fmt(r.total) }}</text><text class="rank-count">{{ r.count }} 笔 · {{ r.pct }}%</text></view>
          </view>
          <view v-if="expenseRank.length === 0" class="empty"><text>暂无支出</text></view>
        </view>
      </view>
      <view v-if="catMode === 'all' || catMode === 'income'" class="chart-card cat-card">
        <text class="chart-title">收入分类</text>
        <EChartBox v-if="incomeDonutOption" :theme-tokens="themeStore.chartTokens" :option="incomeDonutOption" height="200px" />
        <view class="rank-list">
          <view v-for="(r, i) in incomeRank" :key="r.id" class="rank-item" :class="{ 'is-last': i === incomeRank.length - 1 }" @click="toggleRank(r.id)">
            <text class="rank-no" :class="{ top3: i < 3 }">{{ i + 1 }}</text>
            <view class="rank-icon" :style="{ background: r.color + '18', color: r.color }"><text>{{ r.icon }}</text></view>
            <view class="rank-info"><text class="rank-name">{{ r.name }}</text>
              <view class="rank-bar"><view class="rank-bar-fill" :style="{ width: r.pct + '%', background: r.color }"></view></view>
            </view>
            <view class="rank-nums"><text class="rank-amt">¥{{ fmt(r.total) }}</text><text class="rank-count">{{ r.count }} 笔 · {{ r.pct }}%</text></view>
          </view>
          <view v-if="incomeRank.length === 0" class="empty"><text>暂无收入</text></view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'
import { useThemeStore } from '../../store/theme.js'
import { useAuthStore } from '../../store/auth.js'
import { monthKey, yearKey, parseOccurredAt } from '../../utils/datetime.js'
import { buildClientSummary, getReportAnalysis } from '../../api/ai.js'
import EChartBox from '../../components/echart-box.vue'

export default {
  name: 'ReportsPage',
  components: { EChartBox },
  setup() {
    const store = useLedgerStore()
    const themeStore = useThemeStore()
    const authStore = useAuthStore()
    const tk = computed(() => themeStore.chartTokens)
    const period = ref('month')
    const catMode = ref('all')
    const expandedRank = ref(null)
    const showMonthPicker = ref(false)
    const showYearPicker = ref(false)

    const now = new Date()
    const curYear = now.getFullYear()
    const curMonth = now.getMonth() + 1
    const selMonth = ref(curYear + '-' + String(curMonth).padStart(2, '0'))
    const selYear = ref(String(curYear))

    const monthLabel = computed(() => selMonth.value.replace('-', '年') + '月')
    const yearLabel = computed(() => selYear.value + '年')

    function shiftMonth(delta) {
      const [y, m] = selMonth.value.split('-').map(Number)
      const d = new Date(y, m - 1 + delta, 1)
      selMonth.value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    }
    function shiftYear(delta) {
      selYear.value = String(Number(selYear.value) + delta)
    }
    function openMonthPicker() { showMonthPicker.value = true }
    function openYearPicker() { showYearPicker.value = true }
    function pickMonth(y, m) { selMonth.value = y + '-' + String(m).padStart(2, '0'); showMonthPicker.value = false }
    function pickYear(y) { selYear.value = String(y); showYearPicker.value = false }
    const activeMonths = computed(() => {
      const set = new Set(store.activeTransactions.map((t) => monthKey(t.occurred_at)).filter(Boolean))
      return [...set].sort((a, b) => (a < b ? 1 : -1))
    })
    const activeYears = computed(() => {
      const set = new Set(store.activeTransactions.map((t) => yearKey(t.occurred_at)).filter(Boolean))
      return [...set].map(Number).sort((a, b) => b - a)
    })

    const periodTx = computed(() => {
      let list = store.activeTransactions
      if (period.value === 'month') {
        list = list.filter((t) => monthKey(t.occurred_at) === selMonth.value)
      } else {
        list = list.filter((t) => yearKey(t.occurred_at) === selYear.value)
      }
      return list
    })
    const expenseTotal = computed(() => periodTx.value.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0))
    const incomeTotal = computed(() => periodTx.value.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0))

    const trendOption = computed(() => {
      const txs = periodTx.value
      if (!txs.length) return null
      const cats = []
      const expMap = {}, incMap = {}
      if (period.value === 'month') {
        const days = new Date(Number(selMonth.value.slice(0, 4)), Number(selMonth.value.slice(5, 7)), 0).getDate()
        for (let d = 1; d <= days; d++) cats.push(d)
        for (const t of txs) {
          const dd = parseOccurredAt(t.occurred_at)
          if (!dd || dd.getDate() < 1) continue
          const day = dd.getDate()
          if (t.type === 'expense') expMap[day] = (expMap[day] || 0) + t.amount
          else if (t.type === 'income') incMap[day] = (incMap[day] || 0) + t.amount
        }
      } else {
        for (let m = 1; m <= 12; m++) cats.push(m)
        for (const t of txs) {
          const dd = parseOccurredAt(t.occurred_at)
          if (!dd) continue
          const mm = dd.getMonth() + 1
          if (t.type === 'expense') expMap[mm] = (expMap[mm] || 0) + t.amount
          else if (t.type === 'income') incMap[mm] = (incMap[mm] || 0) + t.amount
        }
      }
      const labels = cats.map((c) => (period.value === 'month' ? c + '日' : c + '月'))
      const expData = cats.map((c) => Number((expMap[c] || 0).toFixed(2)))
      const incData = cats.map((c) => Number((incMap[c] || 0).toFixed(2)))
      const balData = cats.map((c, i) => Number((incData[i] - expData[i]).toFixed(2)))
      return {
        tooltip: {
          trigger: 'axis',
          formatter: (items) => {
            if (!items || !items.length) return ''
            const i = items[0].dataIndex
            return labels[i] + '<br/>支出：¥' + expData[i] + '<br/>收入：¥' + incData[i] + '<br/>结余：¥' + balData[i]
          },
        },
        legend: { data: ['支出', '收入', '结余'], top: 0, textStyle: { fontSize: 11, color: tk.value.axisTextColor } },
        grid: { containLabel: true, left: 42, right: 14, top: 30, bottom: 26 },
        xAxis: { type: 'category', data: labels, axisLabel: { fontSize: 10, color: tk.value.axisTextColor, interval: Math.max(0, Math.floor(labels.length / 8) - 1) }, axisLine: { lineStyle: { color: tk.value.gridLineColor } } },
        yAxis: { type: 'value', splitLine: { lineStyle: { color: tk.value.gridLineColor } }, axisLabel: { fontSize: 10, color: tk.value.axisTextColor } },
        series: [
          { name: '支出', type: 'bar', data: expData, itemStyle: { color: tk.value.expenseColor, borderRadius: [2, 2, 0, 0] }, barGap: '20%' },
          { name: '收入', type: 'bar', data: incData, itemStyle: { color: tk.value.incomeColor, borderRadius: [2, 2, 0, 0] } },
          {
            name: '结余', type: 'line', data: balData,
            smooth: tk.value.smooth,
            lineStyle: { width: 2, color: tk.value.balanceColor },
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

    function buildRank(type) {
      const list = periodTx.value.filter((t) => t.type === type)
      const map = {}
      for (const t of list) {
        if (!t.category_id) continue
        if (!map[t.category_id]) map[t.category_id] = { total: 0, count: 0 }
        map[t.category_id].total += t.amount
        map[t.category_id].count += 1
      }
      const total = Object.values(map).reduce((s, v) => s + v.total, 0) || 1
      return Object.entries(map).map(([id, v]) => {
        const c = store.activeCategories.find((x) => x.id === id)
        return {
          id, name: c ? c.name : '未知', icon: c ? c.icon : '•',
          color: c ? c.color : '#9CA3AF',
          total: v.total, count: v.count, pct: Math.round((v.total / total) * 100),
        }
      }).sort((a, b) => b.total - a.total).slice(0, 10)
    }
    const expenseRank = computed(() => buildRank('expense'))
    const incomeRank = computed(() => buildRank('income'))

    function donutFor(rank, colorSeed) {
      if (!rank.length) return null
      const top = rank.slice(0, 5)
      const rest = rank.slice(5)
      const otherAmt = rest.reduce((s, x) => s + x.total, 0)
      const data = top.map((r) => ({ name: r.name, value: Number(r.total.toFixed(2)), itemStyle: { color: r.color } }))
      if (otherAmt > 0) data.push({ name: '其他', value: Number(otherAmt.toFixed(2)), itemStyle: { color: '#9CA3AF' } })
      const total = data.reduce((s, d) => s + d.value, 0)
      return {
        color: colorSeed,
        tooltip: { trigger: 'item', formatter: (p) => p.name + '：¥' + (Number(p.value) || 0).toFixed(2) + '（' + p.percent + '%）' },
        series: [
          { type: 'pie', radius: ['42%', '70%'], center: ['50%', '50%'], label: { show: false }, labelLine: { show: false }, data },
        ],
        graphic: {
          type: 'text', left: 'center', top: 'center',
          style: { text: '¥' + total.toFixed(2), fill: tk.value.tooltipText, fontSize: 14, fontWeight: 700, textAlign: 'center' },
        },
      }
    }
    const expenseDonutOption = computed(() => donutFor(expenseRank.value, [tk.value.expenseColor, '#F59E0B', tk.value.balanceColor, tk.value.incomeColor, '#8B5CF6', '#9CA3AF']))
    const incomeDonutOption = computed(() => donutFor(incomeRank.value, [tk.value.incomeColor, '#34D399', '#F59E0B', tk.value.balanceColor, '#8B5CF6', '#9CA3AF']))

    function toggleRank(id) { expandedRank.value = expandedRank.value === id ? null : id }
    function fmt(v) { const n = Number(v); return isNaN(n) ? '0.00' : n.toFixed(2) }

    // ---- 净资产变化：智能倒推（今日基准 = 当前激活账本总余额，向过去逐点扣减/累加）----
    const nwScope = ref('all') // 'all' = 含全部流水（推荐）；'affects' = 仅计影响余额流水
    // 今日净资产 = 当前激活账本所有未删除账户的当前总余额
    const nwNow = computed(() => {
      const ab = store.activeBalances || {}
      return Object.values(ab).reduce((s, v) => s + (Number(v) || 0), 0)
    })
    // 某时间点（'YYYY-MM-DD' 或当月末）之后的流水净变动（income 减、expense 加；transfer 净 0 不计）
    function netFlowAfter(dateKey, scope, txs) {
      let inc = 0, exp = 0
      for (const t of txs) {
        if (t.deleted_at != null) continue
        // 只统计「严格晚于该时间点」的流水
        const tk = monthKey(t.occurred_at) + '-' + String((parseOccurredAt(t.occurred_at) || new Date()).getDate()).padStart(2, '0')
        if (tk <= dateKey) continue
        const affects = t.affects_account !== false
        if (scope === 'affects' && !affects) continue
        if (t.type === 'income') inc += t.amount
        else if (t.type === 'expense') exp += t.amount
      }
      // 该点净资产 = 当前 - 之后 income + 之后 expense
      return nwNow.value - inc + exp
    }
    const netWorthOption = computed(() => {
      const txs = store.activeTransactions
      if (!txs || !txs.length) return null
      const scope = nwScope.value
      const cats = [] // { key, label, value }
      if (period.value === 'month') {
        // 按月：当前选中月，1~N 日（每日一个点）
        const days = new Date(Number(selMonth.value.slice(0, 4)), Number(selMonth.value.slice(5, 7)), 0).getDate()
        for (let d = 1; d <= days; d++) {
          const key = selMonth.value + '-' + String(d).padStart(2, '0')
          cats.push({ key, label: String(d), value: netFlowAfter(key, scope, txs) })
        }
      } else {
        // 按年：选中年 1~12 月，每月取月末
        for (let m = 1; m <= 12; m++) {
          const lastDay = new Date(Number(selYear.value), m, 0).getDate()
          const key = selYear.value + '-' + String(m).padStart(2, '0') + '-' + String(lastDay).padStart(2, '0')
          cats.push({ key, label: m + '月', value: netFlowAfter(key, scope, txs) })
        }
      }
      const data = cats.map((c) => c.value)
      const labels = cats.map((c) => c.label)
      return {
        tooltip: {
          trigger: 'axis',
          formatter: (items) => {
            if (!items || !items.length) return ''
            const i = items[0].dataIndex
            return labels[i] + '：¥' + (Number(data[i]) || 0).toFixed(2)
          },
        },
        grid: { containLabel: true, left: 56, right: 16, top: 20, bottom: 28 },
        xAxis: {
          type: 'category', boundaryGap: false, data: labels,
          axisLabel: { fontSize: 10, color: tk.value.axisTextColor, interval: Math.max(0, Math.floor(labels.length / 8) - 1) },
          axisLine: { lineStyle: { color: tk.value.gridLineColor } },
        },
        yAxis: {
          type: 'value',
          axisLabel: { fontSize: 10, color: tk.value.axisTextColor, formatter: (v) => '¥' + v },
          splitLine: { lineStyle: { color: tk.value.gridLineColor } },
        },
        series: [
          {
            name: '净资产',
            type: 'line',
            data,
            smooth: tk.value.smooth,
            symbol: 'circle', symbolSize: 5,
            lineStyle: { width: 2.5, color: tk.value.balanceColor },
            itemStyle: { color: tk.value.balanceColor },
            // 面积填充：主题开启 areaGradient 时用主题渐变色，否则无填充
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
    // 本期净资产变化额 = 期末点 - 期初点（期初 = 所选周期「开始之前」的倒推基准）
    const nwChange = computed(() => {
      const opt = netWorthOption.value
      if (!opt) return 0
      const data = opt.series[0].data
      if (!data.length) return 0
      const scope = nwScope.value
      const txs = store.activeTransactions
      // 1 号边界：期初基准取「上一个月最后一天 / 上一年 12-31」，让本期含 1 号流水
      const baseKey = period.value === 'month'
        ? new Date(Date.UTC(Number(selMonth.value.slice(0, 4)), Number(selMonth.value.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10)
        : (Number(selYear.value) - 1) + '-12-31'
      const base0 = netFlowAfter(baseKey, scope, txs)
      return Number((data[data.length - 1] - base0).toFixed(2))
    })

    // ── Phase 6C-2b：AI 财务分析 ──
    const aiLoading = ref(false)
    const aiResult = ref({}) // key: 'YYYY-MM' -> { headline, highlights, suggestion, cached }

    async function generateAnalysis() {
      if (aiLoading.value) return
      if (!authStore.isLoggedIn) {
        uni.showToast({ title: '请先登录后再使用 AI 分析', icon: 'none' })
        return
      }
      if (!store.activeLedgerId) {
        uni.showToast({ title: '请先选择账本', icon: 'none' })
        return
      }
      aiLoading.value = true
      try {
        const month = selMonth.value
        const summary = buildClientSummary(store, { month })
        const res = await getReportAnalysis({
          ledger_id: store.activeLedgerId,
          month,
          client_summary: summary,
        })
        if (!res.ok) {
          if (res.status === 401) {
            uni.showToast({ title: '登录已失效，请重新登录', icon: 'none' })
          } else if (res.status === 503) {
            uni.showToast({ title: 'AI 服务暂不可用，请稍后再试', icon: 'none' })
          } else {
            uni.showToast({ title: res.error || 'AI 分析失败，请稍后再试', icon: 'none' })
          }
          return
        }
        const data = res.data || {}
        aiResult.value = {
          ...aiResult.value,
          [month]: {
            headline: data.headline || '',
            highlights: data.highlights || [],
            suggestion: data.suggestion || '',
            cached: data.cached || false,
          },
        }
      } catch (e) {
        uni.showToast({ title: '网络异常，请稍后重试', icon: 'none' })
      } finally {
        aiLoading.value = false
      }
    }

    return {
      period, catMode, expandedRank, showMonthPicker, showYearPicker, selMonth, selYear,
      monthLabel, yearLabel, activeMonths, activeYears,
      shiftMonth, shiftYear, openMonthPicker, openYearPicker, pickMonth, pickYear,
      expenseTotal, incomeTotal, trendOption,
      expenseRank, incomeRank, expenseDonutOption, incomeDonutOption,
      nwScope, nwNow, nwChange, netWorthOption,
      toggleRank, fmt,
      themeStore,
      authStore,
      aiLoading, aiResult, generateAnalysis,
    }
  },
}
</script>

<style scoped>
.page { display: flex; flex-direction: column; background: var(--xzb-bg-page); padding-bottom: 90px; }
.page-head { padding: 16px 16px 8px; }
.page-title { font-size: 20px; font-weight: 700; color: var(--xzb-text-primary); }

/* 简化顶部三层控件视觉权重：分段切换白卡（无边框靠阴影），突出当前日期 */
.seg-row { display: flex; gap: 10px; padding: 0 16px 10px; }
.seg-group { display: flex; background: var(--xzb-bg-card); border: none; border-radius: var(--xzb-radius-btn); overflow: hidden; box-shadow: var(--xzb-shadow-card); }
.seg-item { padding: 7px 16px; font-size: 13px; color: var(--xzb-text-secondary); cursor: pointer; background: var(--xzb-bg-card); border-right: 1px solid var(--xzb-border); }
/* 显式去右边框（禁 :last-child，小程序组件 wxss 不允许结构性伪类） */
.seg-item-last { border-right: none; }
.seg-item.is-active { background: var(--xzb-primary-bg); color: var(--xzb-primary); font-weight: 600; }
.seg-item.is-expense.is-active { background: var(--xzb-expense-card-bg); color: var(--xzb-expense-card-text); }
.seg-item.is-income.is-active { background: var(--xzb-income-card-bg); color: var(--xzb-income-card-text); }

/* 突出当前日期：主色实底白字，弱化辅助箭头（浅灰底无边框） */
.date-row { display: flex; align-items: center; gap: 10px; padding: 0 16px 6px; }
.date-arrow { width: 34px; height: 30px; border-radius: var(--xzb-radius-btn); background: var(--xzb-bg-subtle); border: none; display: flex; align-items: center; justify-content: center; cursor: pointer; color: var(--xzb-text-secondary); font-size: 18px; line-height: 1; }
.date-arrow:active { background: var(--xzb-bg-card); }
/* 当前日期主色实底 + 白字（突出） */
.date-mid { flex: 1; text-align: center; font-size: 15px; font-weight: 700; color: var(--xzb-primary-text, #FFFFFF); padding: 6px 0; cursor: pointer; background: var(--xzb-primary, #2563EB); border: none; border-radius: var(--xzb-radius-btn); }

/* 弱化辅助胶囊：无边框浅灰底（仅 is-on 主色实底白字保留） */
.pill-row { display: flex; gap: 8px; flex-wrap: wrap; padding: 0 16px 12px; }
.pill { padding: 5px 12px; border-radius: 14px; font-size: 12px; color: var(--xzb-text-secondary); background: var(--xzb-bg-subtle); border: none; cursor: pointer; font-variant-numeric: tabular-nums; }
/* 显式去边框（最后一颗胶囊更轻） */
.pill.is-last { background: var(--xzb-bg-subtle); }
.pill.is-on { background: var(--xzb-primary); border: none; color: var(--xzb-primary-text); font-weight: 600; }
.pill.is-on.is-last { background: var(--xzb-primary); border: none; }

.stat-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; padding: 0 16px 12px; }
/* 去厚重 1px 边框，靠柔和阴影与留白分区 */
.stat-card { background: var(--xzb-bg-card); border: none; border-radius: var(--xzb-radius-card); padding: 12px; display: flex; flex-direction: column; gap: 4px; box-shadow: var(--xzb-shadow-card); }
.stat-label { font-size: 11px; color: var(--xzb-text-muted); }
.stat-value { font-size: 17px; font-weight: 700; color: var(--xzb-text-primary); font-variant-numeric: tabular-nums; }
.stat-value.expense { color: var(--xzb-expense-text, #EF4444); }
.stat-value.income { color: var(--xzb-income-text, #10B981); }
.stat-value.neutral { color: var(--xzb-text-primary); }

.chart-card { background: var(--xzb-bg-card); border: none; border-radius: var(--xzb-radius-card); padding: 14px; margin: 0 16px 12px; box-shadow: var(--xzb-shadow-card); }
.chart-title { font-size: 13px; font-weight: 700; color: var(--xzb-text-primary); margin-bottom: 10px; display: block; }
/* 净资产变化卡片 */
.nw-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.nw-head .chart-title { margin-bottom: 0; }
.nw-toggle { display: flex; gap: 4px; background: var(--xzb-bg-subtle); border-radius: var(--xzb-radius-btn); padding: 3px; }
.nw-opt { padding: 4px 10px; font-size: 11px; color: var(--xzb-text-secondary); border-radius: 6px; cursor: pointer; }
.nw-opt.is-on { background: var(--xzb-bg-card); color: var(--xzb-primary); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,0.06); }
.nw-stats { display: flex; gap: 14px; margin-bottom: 8px; }
.nw-stat { display: flex; flex-direction: column; gap: 2px; }
.nw-stat-label { font-size: 11px; color: var(--xzb-text-muted); }
.nw-stat-value { font-size: 18px; font-weight: 700; color: var(--xzb-text-primary); font-variant-numeric: tabular-nums; }
.nw-stat-value.up { color: var(--xzb-income-text, #10B981); }
.nw-stat-value.down { color: var(--xzb-expense-text, #EF4444); }
.nw-hint { display: block; font-size: 10px; color: var(--xzb-text-muted); margin-top: 8px; }
.empty { text-align: center; padding: 24px; color: var(--xzb-text-muted); font-size: 13px; }

/* Phase 6C-2b：AI 财务分析卡（对齐全局大圆角柔光语言：淡蓝柔和底 + 无边框 + 柔和阴影） */
.ai-analysis-card {
  background: var(--xzb-ai-banner-bg, #EFF6FF);
  border: none;
  border-radius: var(--xzb-radius-card, 16px);
  box-shadow: var(--xzb-shadow-card, 0 4px 16px rgba(15, 23, 42, 0.04));
  padding: 14px;
  margin: 0 16px 12px;
}
.ai-analysis-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.ai-analysis-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--xzb-primary-soft-text, #2563EB);
}
.ai-analysis-btn {
  padding: 5px 12px;
  background: var(--xzb-primary, #2563EB);
  color: var(--xzb-primary-text, #FFFFFF);
  font-size: 11px;
  font-weight: 600;
  border-radius: 12px;
  cursor: pointer;
}
.ai-analysis-btn.is-loading {
  opacity: 0.6;
  pointer-events: none;
}
.ai-analysis-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ai-analysis-headline {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ai-analysis-headline-label, .ai-analysis-section-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--xzb-text-secondary, #6B7280);
}
.ai-analysis-headline-text {
  font-size: 13px;
  color: var(--xzb-text-primary, #111827);
  line-height: 1.5;
}
.ai-analysis-highlights {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ai-analysis-highlight-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 12px;
  color: var(--xzb-text-primary, #111827);
  line-height: 1.5;
}
.ai-analysis-bullet {
  color: var(--xzb-primary, #2563EB);
  flex-shrink: 0;
}
.ai-analysis-suggestion {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
/* 显式类替代 text:last-child（小程序组件 wxss 禁止标签选择器） */
.ai-analysis-suggestion-body {
  font-size: 12px;
  color: var(--xzb-text-primary, #111827);
  line-height: 1.5;
}
.ai-analysis-cached {
  font-size: 10px;
  color: var(--xzb-text-muted, #9CA3AF);
  margin-top: 4px;
}
.ai-analysis-empty {
  text-align: center;
  padding: 16px;
  font-size: 12px;
  color: var(--xzb-text-secondary, #6B7280);
}

.cat-grid { display: flex; flex-direction: column; gap: 12px; padding: 0 16px 12px; }
/* 显式类替代 > 子代选择器（小程序组件 wxss 禁止组合器） */
.cat-card { margin: 0; }
@media (min-width: 768px) {
  .cat-grid { flex-direction: row; }
  .cat-card { flex: 1; }
}
.rank-list { margin-top: 8px; }
.rank-item { border-bottom: 1px solid var(--xzb-bg-subtle); padding: 8px 0; cursor: pointer; display: flex; align-items: center; gap: 10px; }
/* 显式去底线（禁 :last-child） */
.rank-item.is-last { border-bottom: none; }
.rank-no { width: 20px; height: 20px; background: var(--xzb-bg-subtle); border-radius: 50%; font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center; color: var(--xzb-text-secondary); flex-shrink: 0; }
.rank-no.top3 { background: var(--xzb-primary-bg); color: var(--xzb-primary); }
.rank-icon { width: 30px; height: 30px; border-radius: var(--xzb-radius-btn); display: flex; align-items: center; justify-content: center; font-size: 14px; flex-shrink: 0; }
.rank-info { flex: 1; min-width: 0; }
.rank-name { font-size: 13px; color: var(--xzb-text-primary); font-weight: 500; display: block; margin-bottom: 4px; }
.rank-bar { height: 5px; background: var(--xzb-bg-subtle); border-radius: 3px; overflow: hidden; }
.rank-bar-fill { height: 100%; border-radius: 3px; transition: width 0.3s; }
.rank-nums { display: flex; flex-direction: column; align-items: flex-end; flex-shrink: 0; }
.rank-amt { font-size: 13px; font-weight: 700; color: var(--xzb-text-primary); font-variant-numeric: tabular-nums; }
.rank-count { font-size: 10px; color: var(--xzb-text-muted); font-variant-numeric: tabular-nums; }
</style>