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

    <view v-else class="cm-list">
      <view v-for="(c, i) in conflicts" :key="c.table + ':' + c.id" class="cm-conflict">
        <text class="cm-conflict-head">{{ tableLabel(c.table) }} · {{ shortId(c.id) }}</text>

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
                <text class="cm-field-val">{{ fieldText(f.key, c.client_record) }}</text>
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
                <text class="cm-field-val">{{ fieldText(f.key, c.cloud_record) }}</text>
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
import { readConflicts, resolveConflict, onSyncStateChange } from '../services/syncEngine.js'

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

    function tableLabel(t) { return TABLE_LABELS[t] || t }
    function shortId(id) { return id ? String(id).slice(0, 6) : '' }
    function fieldText(key, rec) {
      if (!rec) return ''
      if (key === 'deleted_at') return rec.deleted_at ? '已删除' : '—'
      const v = rec[key]
      if (v == null) return '—'
      if (key === 'occurred_at') return String(v).slice(0, 16).replace('T', ' ')
      if (typeof v === 'boolean') return v ? '是' : '否'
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

    return {
      conflicts, tableLabel, shortId, fieldText, diffFields,
      choose,
    }
  },
}
</script>

<style scoped>
.cm-sheet {
  width: 100%; max-width: 480px;
  background: #FFFFFF;
  border-radius: 14px;
  padding: 14px;
  max-height: 84vh;
  overflow-y: auto;
  box-shadow: 0 8px 28px rgba(17,24,39,.12);
}
.cm-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.cm-title { font-size: 15px; font-weight: 700; color: #111827; }
.cm-close {
  width: 28px; height: 28px; border-radius: 8px;
  background: #F7F8FA; color: #6B7280;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; font-size: 12px;
}
.cm-close:active { background: #EAEDF2; }
.cm-empty { padding: 30px; text-align: center; color: #10B981; font-size: 13px; }
.cm-list { display: flex; flex-direction: column; gap: 12px; }
.cm-conflict {
  border: 1px solid #EAEDF2;
  border-radius: 12px;
  padding: 12px;
  background: #F7F8FA;
}
.cm-conflict-head { font-size: 12px; color: #6B7280; font-weight: 600; display: block; margin-bottom: 8px; }

/* 对比区：PC 左右 / 手机上下 */
.cm-cols { display: flex; flex-direction: column; gap: 10px; }
@media (min-width: 768px) {
  .cm-cols { flex-direction: row; gap: 10px; }
  .cm-col { flex: 1; }
}
.cm-col {
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 10px;
  padding: 10px;
  position: relative;
}
.cm-col-title { font-size: 12px; color: #2563EB; font-weight: 600; display: block; margin-bottom: 8px; }
.cm-del-tag {
  position: absolute; top: 8px; right: 8px;
  font-size: 10px; color: #EF4444; font-weight: 700;
  background: #FEF2F2; border: 1px solid #FECACA;
  padding: 1px 6px; border-radius: 6px;
}
.cm-fields { display: flex; flex-direction: column; gap: 4px; }
.cm-field {
  display: flex; align-items: center; justify-content: space-between;
  padding: 4px 8px; border-radius: 6px; background: #FFFFFF;
}
.cm-field.is-diff { background: #FEF9C3; }
.cm-field-key { font-size: 11px; color: #6B7280; }
.cm-field-val { font-size: 12px; color: #111827; font-weight: 500; font-variant-numeric: tabular-nums; }

/* 三选一 */
.cm-choice { display: flex; gap: 8px; margin-top: 10px; }
.cm-btn {
  flex: 1; padding: 8px; text-align: center;
  background: #2563EB; color: #fff;
  font-size: 12px; font-weight: 600;
  border-radius: 8px; cursor: pointer;
}
.cm-btn:active { opacity: .85; }
.cm-btn-cloud { background: #F7F8FA; color: #374151; border: 1px solid #EAEDF2; }
.cm-btn-both { background: #F59E0B; color: #fff; }
</style>
