<!-- 报表：月/年 + 支出/收入切换 + 趋势图 + 分类排行(占比/笔数/金额/展开明细) -->
<template>
  <view class="page">
    <view class="page-head">
      <text class="page-title">报表</text>
    </view>

    <!-- 周期切换（月/年）+ 类型切换（支出/收入） -->
    <view class="seg-row">
      <view class="seg-group">
        <view class="seg-item" :class="{ 'is-active': period === 'month' }" @click="period = 'month'">
          <text>按月</text>
        </view>
        <view class="seg-item" :class="{ 'is-active': period === 'year' }" @click="period = 'year'">
          <text>按年</text>
        </view>
      </view>
      <view class="seg-group">
        <view class="seg-item" :class="{ 'is-active': type === 'expense', 'is-expense': type === 'expense' }" @click="type = 'expense'">
          <text>支出</text>
        </view>
        <view class="seg-item" :class="{ 'is-active': type === 'income', 'is-income': type === 'income' }" @click="type = 'income'">
          <text>收入</text>
        </view>
      </view>
    </view>

    <!-- 周期标签 -->
    <view class="period-label">
      <text>{{ periodLabel }}</text>
    </view>

    <!-- 收支总览卡片 -->
    <view class="stat-row">
      <view class="stat-card">
        <text class="stat-label">{{ type === 'expense' ? '总支出' : '总收入' }}</text>
        <text class="stat-value" :class="type">{{ fmt(typeTotal) }}</text>
      </view>
      <view class="stat-card">
        <text class="stat-label">笔数</text>
        <text class="stat-value neutral">{{ typeCount }} 笔</text>
      </view>
      <view class="stat-card">
        <text class="stat-label">平均</text>
        <text class="stat-value neutral">¥{{ fmt(typeCount > 0 ? typeTotal / typeCount : 0) }}</text>
      </view>
    </view>

    <!-- 趋势图（月：12 个月；年：12 个月） -->
    <view class="chart-card">
      <text class="chart-title">{{ period === 'month' ? '本年月度趋势' : '近 12 个月趋势' }}</text>
      <view class="bar-wrap">
        <svg v-if="trendBars.length > 0" class="bar-svg" :viewBox="'0 0 ' + barW + ' 100'" preserveAspectRatio="none">
          <line v-for="g in 3" :key="'g'+g" :x1="0" :x2="barW" :y1="10+g*20" :y2="10+g*20" stroke="#EAEDF2" stroke-width="1" />
          <rect
            v-for="(d, i) in trendBars"
            :key="i"
            :x="i * (barW / trendBars.length) + 2"
            :width="Math.max(3, barW / trendBars.length - 5)"
            :y="100 - barH(d.value, trendMax)"
            :height="barH(d.value, trendMax)"
            :fill="barColor"
            rx="2"
            opacity="0.8"
          />
          <text
            v-for="(d, i) in trendBars"
            :key="'l'+i"
            :x="i * (barW / trendBars.length) + (barW / trendBars.length) / 2"
            y="108"
            text-anchor="middle"
            class="bar-xlabel"
          >{{ d.label }}</text>
        </svg>
        <view v-else class="bar-empty">
          <text>暂无数据</text>
        </view>
      </view>
    </view>

    <!-- 分类排行 -->
    <view class="chart-card">
      <text class="chart-title">{{ type === 'expense' ? '支出' : '收入' }}分类排行</text>
      <view v-if="rankList.length === 0" class="rank-empty">
        <text>暂无数据</text>
      </view>
      <view v-for="(r, i) in rankList" :key="r.id" class="rank-item" @click="toggleRank(r.id)">
        <view class="rank-main">
          <text class="rank-no" :class="{ top3: i < 3 }">{{ i + 1 }}</text>
          <view class="rank-icon" :style="{ background: r.color + '18', color: r.color }">
            <text>{{ r.icon }}</text>
          </view>
          <view class="rank-info">
            <text class="rank-name">{{ r.name }}</text>
            <view class="rank-bar">
              <view class="rank-bar-fill" :style="{ width: r.pct + '%', background: r.color }"></view>
            </view>
          </view>
          <view class="rank-nums">
            <text class="rank-amt">¥{{ fmt(r.total) }}</text>
            <text class="rank-count">{{ r.count }} 笔 · {{ r.pct }}%</text>
          </view>
        </view>
        <!-- 展开明细 -->
        <view v-if="expandedRank === r.id" class="rank-detail">
          <view v-for="t in r.details" :key="t.id" class="rank-detail-item">
            <text class="detail-date">{{ dateLabel(t.occurred_at) }}</text>
            <text class="detail-note">{{ t.note || r.name }}</text>
            <text class="detail-amt">¥{{ fmt(t.amount) }}</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'

export default {
  name: 'ReportsPage',
  setup() {
    const store = useLedgerStore()
    const period = ref('month')
    const type = ref('expense')
    const expandedRank = ref(null)

    const now = new Date()
    const curYear = now.getFullYear()
    const curMonth = now.getMonth() + 1

    const periodLabel = computed(() => {
      if (period.value === 'month') return curYear + '年' + curMonth + '月'
      return curYear + '年'
    })

    // 过滤当期流水（按 type + period）
    const filteredTxs = computed(() => {
      let list = store.activeTransactions
      if (type.value === 'expense') list = list.filter((t) => t.type === 'expense')
      else list = list.filter((t) => t.type === 'income')

      if (period.value === 'month') {
        list = list.filter((t) => String(t.occurred_at || '').slice(0, 7) === curYear + '-' + String(curMonth).padStart(2, '0'))
      } else {
        list = list.filter((t) => String(t.occurred_at || '').slice(0, 4) === String(curYear))
      }
      return list
    })

    const typeTotal = computed(() => {
      return filteredTxs.value.reduce((s, t) => s + t.amount, 0)
    })
    const typeCount = computed(() => filteredTxs.value.length)

    // 趋势图数据（12 个月）
    const trendBars = computed(() => {
      const months = []
      for (let m = 1; m <= 12; m++) {
        const key = curYear + '-' + String(m).padStart(2, '0')
        const sum = store.activeTransactions
          .filter((t) => {
            if (type.value === 'expense' && t.type !== 'expense') return false
            if (type.value === 'income' && t.type !== 'income') return false
            return String(t.occurred_at || '').slice(0, 7) === key
          })
          .reduce((s, t) => s + t.amount, 0)
        months.push({ label: m + '月', value: sum, key })
      }
      return months
    })
    const trendMax = computed(() => Math.max(1, ...trendBars.value.map((d) => d.value)))
    const barW = 300
    const barColor = computed(() => type.value === 'expense' ? '#EF4444' : '#10B981')

    function barH(v, max) {
      if (max <= 0) return 0
      return (v / max) * 80
    }

    // 分类排行
    const rankList = computed(() => {
      const map = {}
      for (const t of filteredTxs.value) {
        if (!t.category_id) continue
        if (!map[t.category_id]) map[t.category_id] = { total: 0, count: 0, details: [] }
        map[t.category_id].total += t.amount
        map[t.category_id].count += 1
        map[t.category_id].details.push(t)
      }
      const total = typeTotal.value || 1
      const out = Object.entries(map).map(([id, v]) => {
        const c = store.activeCategories.find((x) => x.id === id)
        return {
          id,
          name: c ? c.name : '未知',
          icon: c ? c.icon : '•',
          color: c ? c.color : '#9CA3AF',
          total: v.total,
          count: v.count,
          pct: Math.round((v.total / total) * 100),
          details: v.details.sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at))).slice(0, 5),
        }
      })
      return out.sort((a, b) => b.total - a.total).slice(0, 10)
    })

    function toggleRank(id) {
      expandedRank.value = expandedRank.value === id ? null : id
    }

    function fmt(v) {
      const n = Number(v)
      if (isNaN(n)) return '0.00'
      return n.toFixed(2)
    }
    function dateLabel(iso) {
      if (!iso) return ''
      const d = new Date(iso)
      return (d.getMonth() + 1) + '/' + d.getDate()
    }

    return {
      period, type, expandedRank, periodLabel,
      filteredTxs, typeTotal, typeCount,
      trendBars, trendMax, barW, barH, barColor,
      rankList, toggleRank, fmt, dateLabel,
    }
  },
}
</script>

<style scoped>
.page { display: flex; flex-direction: column; min-height: 100%; background: #F7F8FA; padding-bottom: 90px; }
.page-head { padding: 16px 16px 8px; }
.page-title { font-size: 20px; font-weight: 700; color: #111827; }

/* 切换行 */
.seg-row {
  display: flex; gap: 10px;
  padding: 0 16px 10px;
}
.seg-group {
  display: flex;
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 10px;
  overflow: hidden;
}
.seg-item {
  padding: 7px 16px;
  font-size: 13px;
  color: #6B7280;
  cursor: pointer;
  background: #FFFFFF;
  border-right: 1px solid #EAEDF2;
}
.seg-item:last-child { border-right: none; }
.seg-item.is-active {
  background: #EFF6FF;
  color: #2563EB;
  font-weight: 600;
}
.seg-item.is-expense.is-active { background: #FEF2F2; color: #EF4444; }
.seg-item.is-income.is-active { background: #ECFDF5; color: #10B981; }

.period-label {
  padding: 0 16px 10px;
  font-size: 12px;
  color: #9CA3AF;
}

/* 统计卡片 */
.stat-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  padding: 0 16px 12px;
}
.stat-card {
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 10px;
  padding: 12px;
  display: flex; flex-direction: column; gap: 4px;
}
.stat-label { font-size: 11px; color: #9CA3AF; }
.stat-value { font-size: 18px; font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; }
.stat-value.expense { color: #EF4444; }
.stat-value.income { color: #10B981; }
.stat-value.neutral { color: #111827; }

/* 图表卡片 */
.chart-card {
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 12px;
  padding: 14px;
  margin: 0 16px 12px;
}
.chart-title { font-size: 13px; font-weight: 700; color: #111827; margin-bottom: 10px; display: block; }
.bar-wrap { }
.bar-svg { width: 100%; height: 110px; display: block; }
.bar-xlabel { font-size: 8px; fill: #9CA3AF; }
.bar-empty { text-align: center; padding: 24px; color: #9CA3AF; font-size: 13px; }

/* 分类排行 */
.rank-empty { text-align: center; padding: 24px; color: #9CA3AF; font-size: 13px; }
.rank-item {
  border-bottom: 1px solid #F7F8FA;
  padding: 8px 0;
  cursor: pointer;
}
.rank-item:last-child { border-bottom: none; }
.rank-main {
  display: flex; align-items: center; gap: 10px;
}
.rank-no {
  width: 20px; height: 20px;
  background: #F7F8FA;
  border-radius: 50%;
  font-size: 11px; font-weight: 700;
  display: flex; align-items: center; justify-content: center;
  color: #6B7280;
  flex-shrink: 0;
}
.rank-no.top3 { background: #EFF6FF; color: #2563EB; }
.rank-icon {
  width: 30px; height: 30px; border-radius: 8px;
  display: flex; align-items: center; justify-content: center;
  font-size: 14px;
  flex-shrink: 0;
}
.rank-info { flex: 1; min-width: 0; }
.rank-name { font-size: 13px; color: #111827; font-weight: 500; display: block; margin-bottom: 4px; }
.rank-bar {
  height: 5px;
  background: #F7F8FA;
  border-radius: 3px;
  overflow: hidden;
}
.rank-bar-fill { height: 100%; border-radius: 3px; transition: width 0.3s; }
.rank-nums {
  display: flex; flex-direction: column; align-items: flex-end;
  flex-shrink: 0;
}
.rank-amt { font-size: 13px; font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; }
.rank-count { font-size: 10px; color: #9CA3AF; font-variant-numeric: tabular-nums; }

/* 展开明细 */
.rank-detail {
  margin-top: 8px;
  background: #F7F8FA;
  border-radius: 8px;
  padding: 8px 10px;
}
.rank-detail-item {
  display: flex; align-items: center; gap: 8px;
  padding: 4px 0;
  font-size: 12px;
}
.detail-date { color: #9CA3AF; width: 36px; flex-shrink: 0; }
.detail-note { flex: 1; color: #6B7280; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detail-amt { color: #111827; font-weight: 600; font-variant-numeric: tabular-nums; }
</style>
