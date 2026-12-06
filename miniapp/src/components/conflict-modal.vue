<!-- 差异清单：冲突三选一（浅色极简，与分类管理同风格）
PC 左右分栏「我的(本地) vs 云端」，手机上下堆叠；高亮差异字段；已删除打红标 -->
<template>
  <view class="cm-sheet" @click.stop>
    <view class="cm-head">
      <text class="cm-title">差异清单（{{ conflicts.length }} 条）</text>
      <view class="cm-close" @click="$emit('close')"><text>✕</text></view>
    </view>

    <view v-if="conflicts.length === 0" class="cm-empty">
      <text>暂无差异，已全部同步 ✓</text>
    </view>

    <!-- 批量处理栏：冲突 >= 2 时固定顶部，一键全量处理（千条差异不逐条点） -->
    <view v-if="conflicts.length >= 2" class="cm-batch-bar">
      <view class="cm-batch-info">
        <text class="cm-batch-count">共 {{ conflicts.length }} 条差异</text>
        <text class="cm-batch-hint" v-if="conflicts.length > 50">下方仅显示前 50 条，其余建议用批量处理</text>
      </view>
      <view class="cm-batch-actions">
        <view class="cm-btn cm-btn-local" :class="{ 'is-busy': batchBusy }" @click="batchResolve('keep_local')"
          ><text>{{ batchBusy ? '处理中…' : '全部用我的' }}</text></view>
        <view class="cm-btn cm-btn-cloud" :class="{ 'is-busy': batchBusy }" @click="batchResolve('keep_cloud')"
          ><text>{{ batchBusy ? '处理中…' : '全部用云端的' }}</text></view>
        <view class="cm-btn cm-btn-both" :class="{ 'is-busy': batchBusy }" @click="batchResolve('keep_both')"
          ><text>{{ batchBusy ? '处理中…' : '全部两边都留' }}</text></view>
      </view>
    </view>

    <view v-else class="cm-list">
      <view v-for="(c, i) in visibleConflicts" :key="c.table + ':' + c.id" class="cm-conflict">
        <view class="cm-conflict-head-row">
          <text class="cm-conflict-head">{{ subjectLabel(c) }}</text>
          <text class="cm-conflict-subid">{{ tableLabel(c.table) }} · {{ shortId(c.id) }}</text>
        </view>

        <!-- PC 左右分栏 / 手机上下堆叠：同一套结构，靠 CSS 换向 -->
        <view class="cm-cols">
          <!-- 我的（本地） -->
          <view class="cm-col">
            <text class="cm-col-title">我的（本地）</text>
            <view v-if="c.client_record && c.client_record.deleted_at" class="cm-del-tag">已删除</view>
            <view class="cm-fields">
              <view
                v-for="f in diffFields(c)"
                :key="'l' + f.key"
                class="cm-field"
                :class="{ 'is-diff': f.differ }"
              >
                <text class="cm-field-key">{{ f.label }}</text>
                <text class="cm-field-val">{{ fieldText(f.key, c.client_record, c) }}</text>
              </view>
            </view>
          </view>

          <!-- 云端 -->
          <view class="cm-col">
            <text class="cm-col-title">云端</text>
            <view v-if="c.cloud_record && c.cloud_record.deleted_at" class="cm-del-tag">已删除</view>
            <view class="cm-fields">
              <view
                v-for="f in diffFields(c)"
                :key="'r' + f.key"
                class="cm-field"
                :class="{ 'is-diff': f.differ }"
              >
                <text class="cm-field-key">{{ f.label }}</text>
                <text class="cm-field-val">{{ fieldText(f.key, c.cloud_record, c) }}</text>
              </view>
            </view>
          </view>
        </view>

        <!-- 三选一按钮 -->
        <view class="cm-choice">
          <view class="cm-btn" @click="choose(c, 'keep_local')"><text>用我的</text></view>
          <view class="cm-btn cm-btn-cloud" @click="choose(c, 'keep_cloud')"><text>用云端的</text></view>
          <view class="cm-btn cm-btn-both" @click="choose(c, 'keep_both')"><text>两边都留</text></view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed, onMounted } from 'vue'
import { readConflicts, resolveConflict, resolveAllConflicts, onSyncStateChange } from '../services/syncEngine.js'

const TABLE_LABELS = {
  ledgers: '账本', accounts: '账户', categories: '分类',
  transactions: '流水', budgets: '预算', account_types: '账户类型',
}
const FIELD_LABELS = {
  name: '名称', icon: '图标', is_default: '默认',
  ledger_id: '账本', type: '类型', initial_balance: '期初余额',
  account_id: '账户', target_account_id: '目标账户', category_id: '分类',
  amount: '金额', affects_account: '同步余额', note: '备注', occurred_at: '时间',
  color: '颜色', sort_order: '排序',
  category_id: '分类', period_month: '月份',
}

export default {
  name: 'ConflictModal',
  props: {
    userId: { type: [String, Number], required: true },
    ledgerStore: { type: Object, required: true },
    authStore: { type: Object, required: false, default: null },
  },
  emits: ['close', 'resolved'],
  setup(props, { emit }) {
    const conflicts = ref([])

    function reload() {
      conflicts.value = props.userId ? readConflicts(props.userId) : []
    }
    onMounted(reload)

    const unsub = onSyncStateChange(() => {
      // 冲突清单变化时刷新
      reload()
    })

    const TX_TYPE_LABELS = { expense: '支出', income: '收入', transfer: '转账' }

    // 本地 store 里的名字查找（把 id 翻译成可读名字）
    function nameOf(id, kind) {
      if (!id || !props.ledgerStore) return null
      if (kind === 'category') {
        const c = props.ledgerStore.categories.find((x) => x.id === id)
        return c ? c.name : null
      }
      if (kind === 'account') {
        const a = props.ledgerStore.accounts.find((x) => x.id === id)
        return a ? a.name : null
      }
      if (kind === 'ledger') {
        const l = props.ledgerStore.ledgers.find((x) => x.id === id)
        return l ? l.name : null
      }
      return null
    }
    // 某条记录自身的「名字」（账本/分类/账户/账户类型有 name；流水/预算没有 -> null）
    function recordName(c) {
      const rec = c.client_record || c.cloud_record
      if (!rec) return null
      const t = c.table
      if (t === 'ledgers' || t === 'categories' || t === 'accounts' || t === 'account_types') {
        return rec.name || null
      }
      return null
    }
    // 头部友好标题：账本/分类/账户 -> 显示名字；流水/预算 -> 显示 分类名+金额
    function subjectLabel(c) {
      const nm = recordName(c)
      if (nm) return nm
      // 流水：类型 + 分类名 + 金额
      const rec = c.client_record || c.cloud_record
      if (c.table === 'transactions' && rec) {
        const ty = TX_TYPE_LABELS[rec.type] || rec.type || ''
        const cat = rec.category_id ? nameOf(rec.category_id, 'category') : null
        const amt = rec.amount != null ? '¥' + Number(rec.amount).toFixed(2) : ''
        return [ty, cat, amt].filter(Boolean).join(' · ') || '流水'
      }
      if (c.table === 'budgets' && rec) {
        const cat = rec.category_id ? nameOf(rec.category_id, 'category') : '总预算'
        return '预算 · ' + cat
      }
      return tableLabel(c.table)
    }
    function tableLabel(t) { return TABLE_LABELS[t] || t }
    function shortId(id) { return id ? String(id).slice(0, 6) : '' }
    function fieldText(key, rec, c) {
      if (!rec) return ''
      if (key === 'deleted_at') return rec.deleted_at ? '已删除' : '—'
      const v = rec[key]
      if (v == null) return '—'
      if (key === 'occurred_at') return String(v).slice(0, 16).replace('T', ' ')
      if (typeof v === 'boolean') return v ? '是' : '否'
      // id 字段：翻译成可读名字（找不到再退回短 id）
      const kindMap = { ledger_id: 'ledger', category_id: 'category', account_id: 'account', target_account_id: 'account' }
      if (key === 'type' && c && c.table === 'transactions') return TX_TYPE_LABELS[v] || String(v)
      if (kindMap[key]) {
        const nm = nameOf(v, kindMap[key])
        return nm || (String(v).length > 8 ? String(v).slice(0, 6) + '…' : String(v))
      }
      return String(v)
    }

    /** 取该记录可对比的业务字段（两端都有的键），标记差异 */
    function diffFields(c) {
      const client = c.client_record || {}
      const cloud = c.cloud_record || {}
      // 业务字段 = 排除同步元字段
      const meta = new Set(['id', 'base_version', 'version', 'updated_at', 'updated_by'])
      const keys = new Set([...Object.keys(client), ...Object.keys(cloud)])
      const out = []
      for (const key of keys) {
        if (meta.has(key)) continue
        if (key === 'deleted_at') continue // 单独用红色标签展示
        const cv = client[key]
        const pv = cloud[key]
        const differ = JSON.stringify(cv) !== JSON.stringify(pv)
        out.push({ key, label: FIELD_LABELS[key] || key, differ, cv, pv })
      }
      // 已删除标记也纳入对比展示
      const cDel = !!(client.deleted_at)
      const pDel = !!(cloud.deleted_at)
      out.push({ key: 'deleted_at', label: '删除状态', differ: cDel !== pDel })
      return out
    }

    async function choose(c, choice) {
      const uid = props.userId
      if (!uid) return
      const res = await resolveConflict(uid, props.ledgerStore, c, choice)
      if (res && res.ok) {
        uni.showToast({ title: choice === 'keep_both' ? '已两边保留' : '已处理', icon: 'success' })
        reload()
        emit('resolved', c.table, c.id)
      } else {
        uni.showToast({ title: '处理失败，请重试', icon: 'none' })
      }
    }

    // ---- 批量处理（千条差异一键，绝不逐条发 HTTP）----
    const batchBusy = ref(false)
    const BATCH_PREVIEW = 50
    const visibleConflicts = computed(() => conflicts.value.slice(0, BATCH_PREVIEW))
    async function batchResolve(choice) {
      const uid = props.userId
      if (!uid || batchBusy.value) return
      const total = conflicts.value.length
      const label = choice === 'keep_local' ? '全部用我的' : choice === 'keep_cloud' ? '全部用云端的' : '全部两边都留'
      // 二次确认（醒目）
      uni.showModal({
        title: '确认批量处理',
        content: '将把当前 ' + total + ' 条差异全部「' + label + '」，确定继续？',
        confirmText: '确定',
        cancelText: '取消',
        success: async (r) => {
          if (!r.confirm) return
          batchBusy.value = true
          try {
            const res = await resolveAllConflicts(uid, choice)
            reload()
            emit('resolved', 'batch', total)
            uni.showToast({
              title: '已批量处理 ' + (res ? res.resolved : total) + ' 条',
              icon: 'success',
            })
          } catch (e) {
            uni.showToast({ title: '批量处理失败，请重试', icon: 'none' })
          } finally {
            batchBusy.value = false
          }
        },
      })
    }

    return {
      conflicts, visibleConflicts, batchBusy, tableLabel, shortId, fieldText, diffFields,
      subjectLabel, recordName, nameOf,
      choose, batchResolve,
    }
  },
}
</script>

<style scoped>
.cm-sheet {
  width: 100%; max-width: 480px;
  background: var(--xzb-bg-card);
  border-radius: 14px;
  padding: 14px;
  max-height: 84vh;
  overflow-y: auto;
  box-shadow: 0 8px 28px rgba(17,24,39,.12);
}
.cm-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.cm-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.cm-close {
  width: 28px; height: 28px; border-radius: 8px;
  background: var(--xzb-bg-page); color: var(--xzb-text-secondary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; font-size: 12px;
}
.cm-close:active { background: var(--xzb-border); }
.cm-empty { padding: 30px; text-align: center; color: var(--xzb-income-card-text, #10B981); font-size: 13px; }
/* 批量处理栏（千条差异一键） */
.cm-batch-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 10px 12px; margin-bottom: 10px;
  background: #FFF8F0; border: 1px solid #FDE5CC; border-radius: 10px;
}
.cm-batch-info { display: flex; flex-direction: column; gap: 2px; }
.cm-batch-count { font-size: 13px; font-weight: 700; color: #B45309; }
.cm-batch-hint { font-size: 11px; color: #B45309; opacity: 0.8; }
.cm-batch-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-left: auto; }
.cm-batch-bar .cm-btn { padding: 7px 12px; font-size: 12px; }
.cm-batch-bar .cm-btn.is-busy { opacity: 0.55; pointer-events: none; }
.cm-list { display: flex; flex-direction: column; gap: 12px; }
.cm-conflict {
  border: 1px solid var(--xzb-border);
  border-radius: 12px;
  padding: 12px;
  background: var(--xzb-bg-page);
}
.cm-conflict-head-row { display: flex; align-items: baseline; gap: 8px; margin-bottom: 8px; }
.cm-conflict-head { font-size: 13px; color: var(--xzb-text-primary); font-weight: 700; }
.cm-conflict-subid { font-size: 11px; color: var(--xzb-text-muted); font-weight: 500; }

/* 对比区：PC 左右 / 手机上下 */
.cm-cols { display: flex; flex-direction: column; gap: 10px; }
@media (min-width: 768px) {
  .cm-cols { flex-direction: row; gap: 10px; }
  .cm-col { flex: 1; }
}
.cm-col {
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 10px;
  padding: 10px;
  position: relative;
}
.cm-col-title { font-size: 12px; color: var(--xzb-primary); font-weight: 600; display: block; margin-bottom: 8px; }
.cm-del-tag {
  position: absolute; top: 8px; right: 8px;
  font-size: 10px; color: var(--xzb-expense-card-text, #EF4444); font-weight: 700;
  background: var(--xzb-expense-card-bg); border: 1px solid #FECACA;
  padding: 1px 6px; border-radius: 6px;
}
.cm-fields { display: flex; flex-direction: column; gap: 4px; }
.cm-field {
  display: flex; align-items: center; justify-content: space-between;
  padding: 4px 8px; border-radius: 6px; background: var(--xzb-bg-card);
}
.cm-field.is-diff { background: #FEF9C3; }
.cm-field-key { font-size: 11px; color: var(--xzb-text-secondary); }
.cm-field-val { font-size: 12px; color: var(--xzb-text-primary); font-weight: 500; font-variant-numeric: tabular-nums; }

/* 三选一 */
.cm-choice { display: flex; gap: 8px; margin-top: 10px; }
.cm-btn {
  flex: 1; padding: 8px; text-align: center;
  background: var(--xzb-primary); color: #fff;
  font-size: 12px; font-weight: 600;
  border-radius: 8px; cursor: pointer;
}
.cm-btn:active { opacity: .85; }
.cm-btn-cloud { background: var(--xzb-bg-page); color: var(--xzb-text-primary); border: 1px solid var(--xzb-border); }
.cm-btn-both { background: #F59E0B; color: #fff; }
</style>
