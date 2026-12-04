<template>
  <div class="page">
    <div v-if="loading" class="state-box">
      <div class="spinner"></div>
      <p>正在加载总览数据...</p>
    </div>
    <div v-if="error" class="error-bar">
      <span class="error-icon">⚠</span>
      <span class="error-text">{{ error }}</span>
      <button class="btn-ghost" @click="load()">重试</button>
    </div>
    <template v-if="data && !loading">
      <div class="kpi-grid">
        <div class="card kpi-card"><div class="kpi-label">注册用户</div><div class="kpi-value">{{ data.total_users }}</div><div class="kpi-sub"><span class="kpi-sub-item good">正常 {{ data.active_users }}</span><span class="kpi-sub-item bad">禁用 {{ data.disabled_users }}</span></div></div>
        <div class="card kpi-card"><div class="kpi-label">纯本地游客设备</div><div class="kpi-value">{{ data.guest_devices_total }}</div><div class="kpi-sub"><span class="kpi-sub-item">今日 {{ data.guest_devices_today }}</span><span class="kpi-sub-item">近7日 {{ data.guest_devices_7d }}</span></div></div>
        <div class="card kpi-card"><div class="kpi-label">有效账本总数</div><div class="kpi-value">{{ data.total_ledgers }}</div><div class="kpi-sub"><span class="kpi-sub-item">未删除</span></div></div>
        <div class="card kpi-card"><div class="kpi-label">有效流水总数</div><div class="kpi-value">{{ data.total_transactions }}</div><div class="kpi-sub"><span class="kpi-sub-item bad">已软删 {{ data.deleted_transactions }}</span></div></div>
        <div class="card kpi-card"><div class="kpi-label">数据库体积</div><div class="kpi-value">{{ formatBytes(data.db_size_bytes) }}</div><div class="kpi-sub"><span class="kpi-sub-item">SQLite dev.db</span></div></div>
      </div>
      <div class="chart-grid">
        <div class="card chart-card">
          <h2 class="chart-title">近 14 天新增用户 &amp; 流水趋势</h2>
          <div ref="trendRef" class="chart-box"></div>
          <div v-if="chartError" class="chart-err">图表渲染失败：{{ chartError }}</div>
        </div>
        <div class="card chart-card">
          <h2 class="chart-title">访问终端分布</h2>
          <div ref="platformRef" class="chart-box"></div>
          <div v-if="chartError" class="chart-err">图表渲染失败：{{ chartError }}</div>
        </div>
      </div>
    </template>
    <div v-if="!data && !loading && !error" class="state-box"><p class="dim">暂无数据，点击右上角「刷新」重试</p></div>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { getOverview } from '../api/client'
import * as echarts from 'echarts'

const data = ref(null)
const loading = ref(false)
const error = ref('')
const chartError = ref('')
const trendRef = ref(null)
const platformRef = ref(null)

let trendChart = null
let platformChart = null
let roTrend = null
let roPlatform = null

function formatBytes(bytes) {
  if (bytes == null) return '-'
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB'
  return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB'
}

function safeInit(el, name) {
  if (!el) {
    console.error('[admin-chart] ' + name + ': 容器 ref 为空（DOM 尚未插入或 v-if 未满足）')
    return null
  }
  if (el.clientHeight === 0 || el.clientWidth === 0) {
    el.style.height = '320px'
    console.warn('[admin-chart] ' + name + ': 容器 0 尺寸，已强制 320px 兜底')
  }
  try {
    const chart = echarts.init(el)
    console.info('[admin-chart] ' + name + ': 初始化成功 ' + el.clientWidth + 'x' + el.clientHeight)
    return chart
  } catch (e) {
    console.error('[admin-chart] ' + name + ': echarts.init 失败', e)
    chartError.value = e.message
    return null
  }
}

function renderTrend() {
  if (!data.value) return
  if (!trendChart) trendChart = safeInit(trendRef.value, 'trend')
  if (!trendChart) return
  try {
    const dates = data.value.daily_trend?.dates || []
    const users = data.value.daily_trend?.new_users || []
    const txs = data.value.daily_trend?.new_transactions || []
    trendChart.setOption({
      tooltip: { trigger: 'axis' },
      legend: { data: ['新增用户', '新增流水'], bottom: 0, textStyle: { color: '#6B7280' } },
      grid: { left: 40, right: 40, top: 30, bottom: 40 },
      xAxis: { type: 'category', data: dates.map((d) => String(d).slice(5)), axisLine: { lineStyle: { color: '#EAEDF2' } }, axisLabel: { color: '#6B7280' } },
      yAxis: [
        { type: 'value', name: '用户', axisLabel: { color: '#6B7280' }, splitLine: { lineStyle: { color: '#F3F4F6' } } },
        { type: 'value', name: '流水', axisLabel: { color: '#6B7280' }, splitLine: { show: false } },
      ],
      series: [
        { name: '新增用户', type: 'bar', yAxisIndex: 0, data: users, itemStyle: { color: '#2563EB', borderRadius: [4, 4, 0, 0] }, barWidth: 12 },
        { name: '新增流水', type: 'line', yAxisIndex: 1, data: txs, smooth: true, lineStyle: { color: '#10B981', width: 2 }, itemStyle: { color: '#10B981' }, symbol: 'circle', symbolSize: 6 },
      ],
    })
  } catch (e) {
    console.error('[admin-chart] trend setOption 失败', e)
    chartError.value = e.message
  }
}

function renderPlatform() {
  if (!data.value) return
  if (!platformChart) platformChart = safeInit(platformRef.value, 'platform')
  if (!platformChart) return
  try {
    const stats = data.value.platform_stats || { pc: 0, mobile: 0 }
    platformChart.setOption({
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: 0, textStyle: { color: '#6B7280' } },
      series: [
        {
          type: 'pie', radius: ['45%', '70%'], center: ['50%', '45%'],
          avoidLabelOverlap: true,
          itemStyle: { borderRadius: 6, borderColor: '#fff', borderWidth: 2 },
          label: { show: true, formatter: '{b}\n{c} 台' },
          data: [
            { name: 'PC 端', value: stats.pc || 0, itemStyle: { color: '#2563EB' } },
            { name: '手机端', value: stats.mobile || 0, itemStyle: { color: '#10B981' } },
          ],
        },
      ],
    })
  } catch (e) {
    console.error('[admin-chart] platform setOption 失败', e)
    chartError.value = e.message
  }
}

function renderCharts() {
  chartError.value = ''
  nextTick().then(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      renderTrend()
      renderPlatform()
      if (roTrend) roTrend.disconnect()
      if (roPlatform) roPlatform.disconnect()
      if (trendRef.value) roTrend = new ResizeObserver(() => { if (trendChart) trendChart.resize() })
      if (platformRef.value) roPlatform = new ResizeObserver(() => { if (platformChart) platformChart.resize() })
      if (roTrend && trendRef.value) roTrend.observe(trendRef.value)
      if (roPlatform && platformRef.value) roPlatform.observe(platformRef.value)
    }))
  })
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const d = await getOverview()
    data.value = d
    // 关键修复：先关 loading，让 v-if="data && !loading" 为 true，DOM 才插入
    loading.value = false
    await nextTick()
    renderCharts()
  } catch (e) {
    error.value = e.message || ('加载失败 (HTTP ' + (e.status || '?') + ')')
    loading.value = false
  }
}

onMounted(() => { load() })
onBeforeUnmount(() => {
  if (roTrend) roTrend.disconnect()
  if (roPlatform) roPlatform.disconnect()
  if (trendChart) { trendChart.dispose(); trendChart = null }
  if (platformChart) { platformChart.dispose(); platformChart = null }
})

defineExpose({ refresh: load })
</script>

<style scoped>
.page { display: flex; flex-direction: column; gap: 14px; min-height: 200px; }
.kpi-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 14px; }
@media (max-width: 1100px) { .kpi-grid { grid-template-columns: repeat(3, 1fr); } }
@media (max-width: 700px) { .kpi-grid { grid-template-columns: repeat(2, 1fr); } }
.kpi-card { padding: 18px 20px; }
.kpi-label { font-size: 13px; color: var(--color-text-sub); margin-bottom: 8px; }
.kpi-value { font-size: 30px; font-weight: 700; color: var(--color-text); font-variant-numeric: tabular-nums; line-height: 1.1; }
.kpi-sub { display: flex; gap: 14px; margin-top: 8px; font-size: 12px; }
.kpi-sub-item { color: var(--color-text-sub); }
.kpi-sub-item.good { color: #047857; }
.kpi-sub-item.bad { color: #B91C1C; }
.chart-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
@media (max-width: 900px) { .chart-grid { grid-template-columns: 1fr; } }
.chart-card { padding: 18px 20px; }
.chart-title { font-size: 14px; font-weight: 600; margin: 0 0 14px; color: var(--color-text); }
.chart-box { width: 100%; height: 320px; }
.chart-err { margin-top: 8px; font-size: 12px; color: #B91C1C; background: #FEE2E2; border: 1px solid #FECACA; border-radius: 8px; padding: 6px 10px; }
.state-box { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 60px 20px; color: var(--color-text-sub); }
.state-box p { margin: 0; font-size: 14px; }
.spinner { width: 32px; height: 32px; border: 3px solid #E5E7EB; border-top-color: var(--color-accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.error-bar { display: flex; align-items: center; gap: 10px; background: #FEE2E2; border: 1px solid #FECACA; color: #B91C1C; padding: 10px 14px; border-radius: 10px; font-size: 13px; }
.error-bar .error-text { flex: 1; }
.error-bar .btn-ghost { background: #fff; border: 1px solid #FECACA; color: #B91C1C; }
.dim { color: var(--color-text-sub); }
</style>
