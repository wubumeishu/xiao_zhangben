<!-- 预算：月切换 + 总预算/分类预算 CRUD + 进度条变色 -->
<template>
  <view class="page">
    <view class="page-head">
      <text class="page-title">预算</text>
      <view class="page-head-action" @click="openCreate">
        <text>＋ 新建</text>
      </view>
    </view>

    <!-- 月份切换 -->
    <view class="month-nav">
      <view class="month-arrow" @click="prevMonth"><text>‹</text></view>
      <text class="month-label">{{ monthLabel }}</text>
      <view class="month-arrow" @click="nextMonth"><text>›</text></view>
    </view>

    <!-- 总预算卡片 -->
    <view v-if="totalBudget" class="budget-card">
      <view class="budget-card-head">
        <text class="budget-card-title">月度总预算</text>
        <view class="budget-card-edit" @click="openEditTotal">
          <text>编辑</text>
        </view>
      </view>
      <view class="budget-amount-row">
        <text class="budget-amount">¥{{ fmt(totalBudget.amount) }}</text>
      </view>
      <view class="progress-bar">
        <view class="progress-fill" :style="{ width: totalPct + '%', background: totalBarColor }"></view>
      </view>
      <view class="budget-nums">
        <text class="budget-used">已用 ¥{{ fmt(usedTotal) }}（{{ totalPct }}%）</text>
        <text class="budget-remain" :class="{ over: usedTotal > totalBudget.amount }">
          剩余 ¥{{ fmt(Math.max(0, totalBudget.amount - usedTotal)) }}
        </text>
      </view>
    </view>
    <view v-else class="budget-card budget-card-empty" @click="openCreateTotal">
      <text class="budget-empty-text">未设置本月总预算，点击创建</text>
    </view>

    <!-- 分类预算列表 -->
    <view class="budget-list">
      <view v-if="catBudgets.length === 0" class="budget-empty">
        <text>暂无分类预算</text>
      </view>
      <view v-for="b in catBudgets" :key="b.id" class="budget-card">
        <view class="budget-card-head">
          <view class="budget-cat-head">
            <view class="budget-cat-icon" :style="{ background: catColor(b.category_id) + '18', color: catColor(b.category_id) }">
              <text>{{ catIcon(b.category_id) }}</text>
            </view>
            <text class="budget-card-title">{{ catName(b.category_id) }}</text>
          </view>
          <view class="budget-card-actions">
            <view class="budget-card-edit" @click="openEditCat(b)"><text>编辑</text></view>
            <view class="budget-card-del" @click="deleteBudget(b.id)"><text>删除</text></view>
          </view>
        </view>
        <view class="budget-amount-row">
          <text class="budget-amount">¥{{ fmt(b.amount) }}</text>
        </view>
        <view class="progress-bar">
          <view class="progress-fill" :style="{ width: catPct(b) + '%', background: catBarColor(b) }"></view>
        </view>
        <view class="budget-nums">
          <text class="budget-used">已用 ¥{{ fmt(catUsed(b)) }}（{{ catPct(b) }}%）</text>
          <text class="budget-remain" :class="{ over: catUsed(b) > b.amount }">
            剩余 ¥{{ fmt(Math.max(0, b.amount - catUsed(b))) }}
          </text>
        </view>
      </view>
    </view>

    <!-- 新建/编辑弹层 -->
    <view v-if="showSheet" class="sheet-backdrop" @click="showSheet = false">
      <view class="sheet" @click.stop>
        <text class="sheet-title">{{ editing ? '编辑预算' : '新建预算' }}</text>

        <view class="form-row">
          <text class="form-label">类型</text>
          <view class="form-seg">
            <view class="form-seg-item" :class="{ 'is-active': !form.isCat }" @click="form.isCat = false">
              <text>总预算</text>
            </view>
            <view class="form-seg-item" :class="{ 'is-active': form.isCat }" @click="form.isCat = true; form.catId = ''">
              <text>分类</text>
            </view>
          </view>
        </view>

        <view v-if="form.isCat" class="form-row">
          <text class="form-label">分类</text>
          <picker :range="catNames" @change="onCatPick">
            <view class="form-pick">
              <text :class="{ 'is-placeholder': !form.catId }">{{ form.catLabel || '选择分类' }}</text>
              <text class="form-pick-arrow">▾</text>
            </view>
          </picker>
        </view>

        <view class="form-row">
          <text class="form-label">金额</text>
          <input class="form-input" type="digit" v-model="form.amount" placeholder="0.00" />
        </view>

        <view v-if="!editing" class="form-actions">
          <view class="form-cancel" @click="showSheet = false"><text>取消</text></view>
          <view class="form-ok" @click="doCreate"><text>创建</text></view>
        </view>
        <view v-else class="form-actions">
          <view class="form-cancel" @click="showSheet = false"><text>取消</text></view>
          <view class="form-ok" @click="doUpdate"><text>保存</text></view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed, reactive } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'

export default {
  name: 'BudgetPage',
  setup() {
    const store = useLedgerStore()

    // 月份导航
    const now = new Date()
    const cursor = ref({ y: now.getFullYear(), m: now.getMonth() + 1 })
    const month = computed(() => {
      const y = cursor.value.y
      const m = String(cursor.value.m).padStart(2, '0')
      return y + '-' + m
    })
    const monthLabel = computed(() => cursor.value.y + '年' + cursor.value.m + '月')
    function prevMonth() {
      let m = cursor.value.m - 1
      let y = cursor.value.y
      if (m < 1) { m = 12; y-- }
      cursor.value = { y, m }
    }
    function nextMonth() {
      let m = cursor.value.m + 1
      let y = cursor.value.y
      if (m > 12) { m = 1; y++ }
      cursor.value = { y, m }
    }

    // 预算数据
    const totalBudget = computed(() => {
      return store.activeBudgets.find((b) => b.category_id == null && b.period_month === month.value) || null
    })
    const catBudgets = computed(() => {
      return store.activeBudgets.filter((b) => b.category_id != null && b.period_month === month.value)
    })
    const usedTotal = computed(() => store.usedForBudget(month.value, null))

    const totalPct = computed(() => {
      if (!totalBudget.value || totalBudget.value.amount <= 0) return 0
      return Math.min(100, Math.round((usedTotal.value / totalBudget.value.amount) * 100))
    })
    const totalBarColor = computed(() => {
      const p = totalPct.value
      if (p >= 100) return '#EF4444'
      if (p >= 80) return '#F59E0B'
      return '#2563EB'
    })

    function catPct(b) {
      const used = catUsed(b)
      if (b.amount <= 0) return 0
      return Math.min(100, Math.round((used / b.amount) * 100))
    }
    function catUsed(b) {
      return store.usedForBudget(month.value, b.category_id)
    }
    function catBarColor(b) {
      const p = catPct(b)
      if (p >= 100) return '#EF4444'
      if (p >= 80) return '#F59E0B'
      return '#2563EB'
    }

    function catName(id) {
      const c = store.activeCategories.find((x) => x.id === id)
      return c ? c.name : '未知'
    }
    function catIcon(id) {
      const c = store.activeCategories.find((x) => x.id === id)
      return c ? c.icon : '•'
    }
    function catColor(id) {
      const c = store.activeCategories.find((x) => x.id === id)
      return c ? c.color : '#9CA3AF'
    }
    function fmt(v) {
      const n = Number(v)
      if (isNaN(n)) return '0.00'
      return n.toFixed(2)
    }

    // 新建 / 编辑
    const showSheet = ref(false)
    const editing = ref(false)
    const editingId = ref(null)
    const form = reactive({ isCat: false, catId: '', catLabel: '', amount: '' })

    const catNames = computed(() =>
      store.activeCategories.filter((c) => c.type === 'expense').map((c) => c.name)
    )

    function openCreate() {
      editing.value = false
      editingId.value = null
      form.isCat = false
      form.catId = ''
      form.catLabel = ''
      form.amount = ''
      showSheet.value = true
    }
    function openCreateTotal() {
      openCreate()
    }
    function openEditTotal() {
      const b = totalBudget.value
      if (!b) return
      editing.value = true
      editingId.value = b.id
      form.isCat = false
      form.amount = String(b.amount)
      showSheet.value = true
    }
    function openEditCat(b) {
      const c = store.activeCategories.find((x) => x.id === b.category_id)
      editing.value = true
      editingId.value = b.id
      form.isCat = true
      form.catId = b.category_id
      form.catLabel = c ? c.name : ''
      form.amount = String(b.amount)
      showSheet.value = true
    }

    function onCatPick(e) {
      const list = store.activeCategories.filter((x) => x.type === 'expense')
      const c = list[e.detail.value]
      if (c) { form.catId = c.id; form.catLabel = c.name }
    }

    async function doCreate() {
      const amt = parseFloat(form.amount)
      if (!amt || amt <= 0) {
        uni.showToast({ title: '请输入有效金额', icon: 'none' })
        return
      }
      if (form.isCat && !form.catId) {
        uni.showToast({ title: '请选择分类', icon: 'none' })
        return
      }
      await store.createBudget(
        form.isCat ? form.catId : null,
        amt,
        month.value
      )
      showSheet.value = false
      uni.showToast({ title: '已创建', icon: 'success' })
    }

    async function doUpdate() {
      const amt = parseFloat(form.amount)
      if (!amt || amt <= 0) {
        uni.showToast({ title: '请输入有效金额', icon: 'none' })
        return
      }
      if (form.isCat) {
        await store.updateBudget(editingId.value, { amount: amt, category_id: form.catId })
      } else {
        await store.updateBudget(editingId.value, { amount: amt, category_id: null })
      }
      showSheet.value = false
      uni.showToast({ title: '已保存', icon: 'success' })
    }

    function deleteBudget(id) {
      uni.showModal({
        title: '删除预算',
        content: '确定删除这条预算？',
        confirmText: '删除',
        confirmColor: '#EF4444',
        success: (res) => {
          if (res.confirm) {
            store.deleteBudget(id)
            uni.showToast({ title: '已删除', icon: 'success' })
          }
        },
      })
    }

    return {
      month, monthLabel, cursor, prevMonth, nextMonth,
      totalBudget, catBudgets, usedTotal,
      totalPct, totalBarColor,
      catPct, catUsed, catBarColor,
      catName, catIcon, catColor, fmt,
      showSheet, editing, editingId, form, catNames,
      openCreate, openCreateTotal, openEditTotal, openEditCat,
      onCatPick, doCreate, doUpdate, deleteBudget,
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
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}

/* 月份导航 */
.month-nav {
  display: flex; align-items: center; justify-content: center;
  gap: 16px;
  padding: 8px 16px 12px;
}
.month-arrow {
  width: 32px; height: 32px;
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 8px;
  display: flex; align-items: center; justify-content: center;
  font-size: 16px;
  color: var(--xzb-text-primary);
  cursor: pointer;
}
.month-arrow:active { background: var(--xzb-bg-page); }
.month-label {
  font-size: 15px;
  font-weight: 700;
  color: var(--xzb-text-primary);
  min-width: 90px;
  text-align: center;
}

/* 预算卡片 */
.budget-card {
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 12px;
  padding: 14px;
  margin: 0 16px 10px;
}
.budget-card-empty {
  text-align: center;
  padding: 20px;
  cursor: pointer;
}
.budget-empty-text { color: var(--xzb-text-muted); font-size: 13px; }
.budget-card-head {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 8px;
}
.budget-cat-head { display: flex; align-items: center; gap: 8px; }
.budget-cat-icon {
  width: 28px; height: 28px; border-radius: 8px;
  display: flex; align-items: center; justify-content: center;
  font-size: 13px;
}
.budget-card-title { font-size: 13px; font-weight: 600; color: var(--xzb-text-primary); }
.budget-card-actions { display: flex; gap: 6px; }
.budget-card-edit {
  padding: 3px 10px;
  background: var(--xzb-primary-bg);
  color: var(--xzb-primary);
  font-size: 11px;
  font-weight: 600;
  border-radius: 6px;
  cursor: pointer;
}
.budget-card-del {
  padding: 3px 10px;
  background: var(--xzb-expense-card-bg);
  color: var(--xzb-expense-card-text, #EF4444);
  font-size: 11px;
  font-weight: 600;
  border-radius: 6px;
  cursor: pointer;
}
.budget-amount-row { margin-bottom: 8px; }
.budget-amount {
  font-size: 20px;
  font-weight: 700;
  color: var(--xzb-text-primary);
  font-variant-numeric: tabular-nums;
}
.progress-bar {
  height: 8px;
  background: var(--xzb-bg-page);
  border-radius: 4px;
  overflow: hidden;
  margin-bottom: 8px;
}
.progress-fill { height: 100%; border-radius: 4px; transition: width 0.3s; }
.budget-nums {
  display: flex; justify-content: space-between;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.budget-used { color: var(--xzb-text-secondary); }
.budget-remain { color: var(--xzb-income-card-text, #10B981); }
.budget-remain.over { color: var(--xzb-expense-card-text, #EF4444); font-weight: 600; }

.budget-list { display: flex; flex-direction: column; }
.budget-empty {
  text-align: center; padding: 30px;
  color: var(--xzb-text-muted); font-size: 13px;
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 12px;
  margin: 0 16px;
}

/* 弹层 */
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
.form-label { font-size: 13px; color: var(--xzb-text-secondary); width: 40px; flex-shrink: 0; }
.form-input {
  flex: 1;
  font-size: 13px; color: var(--xzb-text-primary);
  background: var(--xzb-bg-page);
  border: 1px solid var(--xzb-border);
  border-radius: 8px;
  padding: 8px 10px;
}
.form-seg { display: flex; gap: 6px; flex: 1; }
.form-seg-item {
  flex: 1;
  text-align: center;
  padding: 6px 0;
  background: var(--xzb-bg-page);
  border: 1px solid var(--xzb-border);
  border-radius: 8px;
  font-size: 12px;
  color: var(--xzb-text-secondary);
  cursor: pointer;
}
.form-seg-item.is-active {
  background: var(--xzb-primary-bg);
  color: var(--xzb-primary);
  border-color: var(--xzb-ai-banner-border);
  font-weight: 600;
}
.form-pick {
  flex: 1;
  display: flex; align-items: center; justify-content: space-between;
  background: var(--xzb-bg-page);
  border: 1px solid var(--xzb-border);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 13px;
  color: var(--xzb-text-primary);
  cursor: pointer;
}
.form-pick .is-placeholder { color: var(--xzb-text-muted); }
.form-pick-arrow { font-size: 10px; color: var(--xzb-text-muted); }
.form-actions { display: flex; gap: 10px; margin-top: 12px; }
.form-cancel {
  flex: 1; padding: 10px;
  text-align: center;
  background: var(--xzb-bg-page);
  color: var(--xzb-text-secondary);
  font-size: 13px;
  border-radius: 8px;
  cursor: pointer;
}
.form-ok {
  flex: 1; padding: 10px;
  text-align: center;
  background: var(--xzb-primary);
  color: var(--xzb-primary-text, #FFFFFF);
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
</style>
