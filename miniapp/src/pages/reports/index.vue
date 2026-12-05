<template>
  <view class="page">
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
    <!-- 有账月份 / 有账年份快捷胶囊 -->
    <view class="pill-row" v-if="period === 'month'">
      <view class="pill" :class="{ 'is-on': m === selMonth }" v-for="m in activeMonths" :key="m" @click="selMonth = m"><text>{{ m }}</text></view>
    </view>
    <view class="pill-row" v-else>
      <view class="pill" :class="{ 'is-on': y === selYear }" v-for="y in activeYears" :key="y" @click="selYear = y"><text>{{ y }}年</text></view>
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
      <EChartBox v-if="trendOption" :option="trendOption" height="260px" />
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
      <EChartBox v-if="netWorthOption" :option="netWorthOption" height="220px" />
      <view v-else class="empty"><text>暂无净资产数据</text></view>
      <text class="nw-hint">基于当前账户余额与历史流水智能倒推估算</text>
    </view>

    <!-- 分类分析：全部（收支同看）/ 支出 / 收入 -->
    <view class="seg-row">
      <view class="seg-group">
        <view class="seg-item" :class="{ 'is-active': catMode === 'all' }" @click="catMode = 'all'"><text>全部</text></view>
        <view class="seg-item" :class="{ 'is-active': catMode === 'expense', 'is-expense': catMode === 'expense' }" @click="catMode = 'expense'"><text>支出</text></view>
        <view class="seg-item" :class="{ 'is-active': catMode === 'income', 'is-income': catMode === 'income' }" @click="catMode = 'income'"><text>收入</text></view>
      </view>
    </view>
    <!-- PC 左右两列 / 手机上下两块 -->
    <view class="cat-grid">
      <view v-if="catMode === 'all' || catMode === 'expense'" class="chart-card">
        <text class="chart-title">支出分类</text>
        <EChartBox v-if="expenseDonutOption" :option="expenseDonutOption" height="200px" />
        <view class="rank-list">
          <view v-for="(r, i) in expenseRank" :key="r.id" class="rank-item" @click="toggleRank(r.id)">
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
      <view v-if="catMode === 'all' || catMode === 'income'" class="chart-card">
        <text class="chart-title">收入分类</text>
        <EChartBox v-if="incomeDonutOption" :option="incomeDonutOption" height="200px" />
        <view class="rank-list">
          <view v-for="(r, i) in incomeRank" :key="r.id" class="rank-item" @click="toggleRank(r.id)">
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
import { monthKey, yearKey, parseOccurredAt } from '../../utils/datetime.js'
import EChartBox from '../../components/echart-box.vue'

export default {
  name: 'ReportsPage',
  components: { EChartBox },
  setup() {
    const store = useLedgerStore()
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
        legend: { data: ['支出', '收入', '结余'], top: 0, textStyle: { fontSize: 11, color: '#6B7280' } },
        grid: { containLabel: true, left: 42, right: 14, top: 30, bottom: 26 },
        xAxis: { type: 'category', data: labels, axisLabel: { fontSize: 10, color: '#9CA3AF', interval: Math.max(0, Math.floor(labels.length / 8) - 1) }, axisLine: { lineStyle: { color: '#EAEDF2' } } },
        yAxis: { type: 'value', splitLine: { lineStyle: { color: '#F0F2F5' } }, axisLabel: { fontSize: 10, color: '#9CA3AF' } },
        series: [
          { name: '支出', type: 'bar', data: expData, itemStyle: { color: '#EF4444', borderRadius: [2, 2, 0, 0] }, barGap: '20%' },
          { name: '收入', type: 'bar', data: incData, itemStyle: { color: '#10B981', borderRadius: [2, 2, 0, 0] } },
          { name: '结余', type: 'line', data: balData, smooth: true, lineStyle: { width: 2, color: '#3B82F6' }, itemStyle: { color: '#3B82F6' }, symbol: 'circle', symbolSize: 5 },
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
          style: { text: '¥' + total.toFixed(2), fill: '#111827', fontSize: 14, fontWeight: 700, textAlign: 'center' },
        },
      }
    }
    const expenseDonutOption = computed(() => donutFor(expenseRank.value, ['#EF4444', '#F59E0B', '#3B82F6', '#10B981', '#8B5CF6', '#9CA3AF']))
    const incomeDonutOption = computed(() => donutFor(incomeRank.value, ['#10B981', '#34D399', '#F59E0B', '#3B82F6', '#8B5CF6', '#9CA3AF']))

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
          axisLabel: { fontSize: 10, color: '#9CA3AF', interval: Math.max(0, Math.floor(labels.length / 8) - 1) },
          axisLine: { lineStyle: { color: '#EAEDF2' } },
        },
        yAxis: {
          type: 'value',
          axisLabel: { fontSize: 10, color: '#9CA3AF', formatter: (v) => '¥' + v },
          splitLine: { lineStyle: { color: '#F0F2F5' } },
        },
        series: [
          {
            name: '净资产',
            type: 'line',
            data,
            smooth: true,
            symbol: 'circle', symbolSize: 5,
            lineStyle: { width: 2.5, color: '#3B82F6' },
            itemStyle: { color: '#3B82F6' },
            // 浅蓝渐变（ECharts 原生支持线性渐变对象，无需 import graphic）
            areaStyle: {
              color: {
                type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
                colorStops: [
                  { offset: 0, color: 'rgba(59,130,246,0.28)' },
                  { offset: 1, color: 'rgba(59,130,246,0.02)' },
                ],
              },
            },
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

    return {
      period, catMode, expandedRank, showMonthPicker, showYearPicker, selMonth, selYear,
      monthLabel, yearLabel, activeMonths, activeYears,
      shiftMonth, shiftYear, openMonthPicker, openYearPicker, pickMonth, pickYear,
      expenseTotal, incomeTotal, trendOption,
      expenseRank, incomeRank, expenseDonutOption, incomeDonutOption,
      nwScope, nwNow, nwChange, netWorthOption,
      toggleRank, fmt,
    }
  },
}
</script>

<style scoped>
.page { display: flex; flex-direction: column; background: #F7F8FA; padding-bottom: 90px; }
.page-head { padding: 16px 16px 8px; }
.page-title { font-size: 20px; font-weight: 700; color: #111827; }

.seg-row { display: flex; gap: 10px; padding: 0 16px 10px; }
.seg-group { display: flex; background: #FFFFFF; border: 1px solid #EAEDF2; border-radius: 10px; overflow: hidden; }
.seg-item { padding: 7px 16px; font-size: 13px; color: #6B7280; cursor: pointer; background: #FFFFFF; border-right: 1px solid #EAEDF2; }
.seg-item:last-child { border-right: none; }
.seg-item.is-active { background: #EFF6FF; color: #2563EB; font-weight: 600; }
.seg-item.is-expense.is-active { background: #FEF2F2; color: #EF4444; }
.seg-item.is-income.is-active { background: #ECFDF5; color: #10B981; }

.date-row { display: flex; align-items: center; gap: 10px; padding: 0 16px 6px; }
.date-arrow { width: 34px; height: 30px; border-radius: 8px; background: #FFFFFF; border: 1px solid #EAEDF2; display: flex; align-items: center; justify-content: center; cursor: pointer; color: #6B7280; font-size: 18px; line-height: 1; }
.date-arrow:active { background: #F7F8FA; }
.date-mid { flex: 1; text-align: center; font-size: 15px; font-weight: 700; color: #111827; padding: 6px 0; cursor: pointer; background: #FFFFFF; border: 1px solid #EAEDF2; border-radius: 8px; }

.pill-row { display: flex; gap: 8px; flex-wrap: wrap; padding: 0 16px 12px; }
.pill { padding: 5px 12px; border-radius: 14px; font-size: 12px; color: #6B7280; background: #FFFFFF; border: 1px solid #EAEDF2; cursor: pointer; font-variant-numeric: tabular-nums; }
.pill.is-on { background: #2563EB; border-color: #2563EB; color: #FFFFFF; font-weight: 600; }

.stat-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; padding: 0 16px 12px; }
.stat-card { background: #FFFFFF; border: 1px solid #EAEDF2; border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 4px; }
.stat-label { font-size: 11px; color: #9CA3AF; }
.stat-value { font-size: 17px; font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; }
.stat-value.expense { color: #EF4444; }
.stat-value.income { color: #10B981; }
.stat-value.neutral { color: #111827; }

.chart-card { background: #FFFFFF; border: 1px solid #EAEDF2; border-radius: 12px; padding: 14px; margin: 0 16px 12px; }
.chart-title { font-size: 13px; font-weight: 700; color: #111827; margin-bottom: 10px; display: block; }
/* 净资产变化卡片 */
.nw-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.nw-head .chart-title { margin-bottom: 0; }
.nw-toggle { display: flex; gap: 4px; background: #F7F8FA; border-radius: 8px; padding: 3px; }
.nw-opt { padding: 4px 10px; font-size: 11px; color: #6B7280; border-radius: 6px; cursor: pointer; }
.nw-opt.is-on { background: #FFFFFF; color: #2563EB; font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,0.06); }
.nw-stats { display: flex; gap: 14px; margin-bottom: 8px; }
.nw-stat { display: flex; flex-direction: column; gap: 2px; }
.nw-stat-label { font-size: 11px; color: #9CA3AF; }
.nw-stat-value { font-size: 18px; font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; }
.nw-stat-value.up { color: #10B981; }
.nw-stat-value.down { color: #EF4444; }
.nw-hint { display: block; font-size: 10px; color: #9CA3AF; margin-top: 8px; }
.empty { text-align: center; padding: 24px; color: #9CA3AF; font-size: 13px; }

.cat-grid { display: flex; flex-direction: column; gap: 12px; padding: 0 16px 12px; }
.cat-grid > .chart-card { margin: 0; }
@media (min-width: 768px) {
  .cat-grid { flex-direction: row; }
  .cat-grid > .chart-card { flex: 1; }
}
.rank-list { margin-top: 8px; }
.rank-item { border-bottom: 1px solid #F7F8FA; padding: 8px 0; cursor: pointer; display: flex; align-items: center; gap: 10px; }
.rank-item:last-child { border-bottom: none; }
.rank-no { width: 20px; height: 20px; background: #F7F8FA; border-radius: 50%; font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center; color: #6B7280; flex-shrink: 0; }
.rank-no.top3 { background: #EFF6FF; color: #2563EB; }
.rank-icon { width: 30px; height: 30px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 14px; flex-shrink: 0; }
.rank-info { flex: 1; min-width: 0; }
.rank-name { font-size: 13px; color: #111827; font-weight: 500; display: block; margin-bottom: 4px; }
.rank-bar { height: 5px; background: #F7F8FA; border-radius: 3px; overflow: hidden; }
.rank-bar-fill { height: 100%; border-radius: 3px; transition: width 0.3s; }
.rank-nums { display: flex; flex-direction: column; align-items: flex-end; flex-shrink: 0; }
.rank-amt { font-size: 13px; font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; }
.rank-count { font-size: 10px; color: #9CA3AF; font-variant-numeric: tabular-nums; }
</style>