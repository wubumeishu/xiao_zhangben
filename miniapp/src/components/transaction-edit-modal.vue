<!-- 统一「编辑流水」弹层：类型/分类/金额/账户/同步开关/日期+时间/备注，可软删除 -->
<template>
  <view v-if="form" class="te-backdrop" @click="close">
    <view class="te-sheet" @click.stop>
      <view class="te-head">
        <text class="te-title">编辑流水</text>
        <view class="te-close" @click="close"><text>✕</text></view>
      </view>

      <!-- 类型切换 -->
      <view class="te-seg">
        <view
          v-for="t in typeOptions"
          :key="t.key"
          class="te-seg-item"
          :class="{ 'is-active': form.type === t.key }"
          :style="form.type === t.key ? { background: t.color, color: '#FFFFFF', borderColor: t.color } : { color: t.color, borderColor: '#EAEDF2' }"
          @click="onTypeChange(t.key)"
        >
          <text>{{ t.label }}</text>
        </view>
      </view>

      <!-- 金额 -->
      <view class="te-field">
        <text class="te-label">金额</text>
        <input class="te-input amount" type="digit" v-model="form.amount" placeholder="0.00" />
      </view>

      <!-- 分类（支出/收入） -->
      <view v-if="form.type !== 'transfer'" class="te-field">
        <text class="te-label">分类</text>
        <picker :range="categoryNames" @change="onCategoryPick">
          <view class="te-pick">
            <text :class="{ 'is-placeholder': !form.categoryId }">{{ catName || '选择分类' }}</text>
            <text class="te-pick-arrow">▾</text>
          </view>
        </picker>
      </view>

      <!-- 转账：转出/转入账户 -->
      <template v-if="form.type === 'transfer'">
        <view class="te-field">
          <text class="te-label">转出账户</text>
          <picker :range="accountNames" @change="onFromPick">
            <view class="te-pick">
              <text :class="{ 'is-placeholder': !form.accountId }">{{ nameOf(form.accountId) || '选择转出账户' }}</text>
              <text class="te-pick-arrow">▾</text>
            </view>
          </picker>
        </view>
        <view class="te-field">
          <text class="te-label">转入账户</text>
          <picker :range="accountNames" @change="onToPick">
            <view class="te-pick">
              <text :class="{ 'is-placeholder': !form.targetAccountId }">{{ nameOf(form.targetAccountId) || '选择转入账户' }}</text>
              <text class="te-pick-arrow">▾</text>
            </view>
          </picker>
        </view>
      </template>

      <!-- 账户（支出/收入） -->
      <view v-else class="te-field">
        <text class="te-label">账户</text>
        <picker :range="accountNames" @change="onFromPick">
          <view class="te-pick">
            <text :class="{ 'is-placeholder': !form.accountId }">{{ nameOf(form.accountId) || '选择账户' }}</text>
            <text class="te-pick-arrow">▾</text>
          </view>
        </picker>
      </view>

      <!-- 日期 + 时间 -->
      <view class="te-dt">
        <picker mode="date" :value="form.date" @change="onDatePick">
          <view class="te-pick half">
            <text>{{ form.date }}</text>
            <text class="te-pick-arrow">▾</text>
          </view>
        </picker>
        <picker mode="time" :value="form.time || '00:00'" @change="onTimePick">
          <view class="te-pick half">
            <text>{{ form.time || '不指定' }}</text>
            <text class="te-pick-arrow">▾</text>
          </view>
        </picker>
      </view>

      <!-- 同步到账户余额开关 -->
      <view class="te-sync">
        <view class="te-sync-left">
          <text class="te-label">同步到账户余额</text>
          <text v-if="!form.affectsAccount" class="te-hint">关闭后仅记录流水，不增减账户余额</text>
        </view>
        <switch :checked="form.affectsAccount" style="transform: scale(0.75); transform-origin: right center; display:block;" color="#2563EB" @change="onSyncToggle" />
      </view>

      <!-- 备注 -->
      <view class="te-field">
        <text class="te-label">备注</text>
        <input class="te-input" v-model="form.note" placeholder="备注（可选）" />
      </view>

      <!-- 底部操作 -->
      <view class="te-actions">
        <view class="te-del" @click="confirmDelete"><text>删除</text></view>
        <view class="te-save" @click="save"><text>保存修改</text></view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed, watch } from 'vue'
import { useLedgerStore } from '../store/ledger.js'
import { displayTime, composeOccurredAt, dayKey } from '../utils/datetime.js'

const TYPE_OPTIONS = [
  { key: 'expense', label: '支出', color: '#EF4444' },
  { key: 'income', label: '收入', color: '#10B981' },
  { key: 'transfer', label: '转账', color: '#2563EB' },
]

export default {
  name: 'TransactionEditModal',
  props: {
    transaction: { type: Object, default: null },
    // 若传入 account：编辑入口来自「单账户流水」，限制可改的账户为该账户
    account: { type: Object, default: null },
  },
  emits: ['close', 'saved'],
  setup(props, { emit }) {
    const store = useLedgerStore()
    const form = ref(null)

    const accounts = computed(() => store.activeAccounts)
    const accountNames = computed(() => accounts.value.map((a) => a.name))
    const categoriesOf = computed(() => {
      if (!form.value) return []
      return store.activeCategories.filter((c) => c.type === form.value.type)
    })
    const categoryNames = computed(() => categoriesOf.value.map((c) => c.name))

    function nameOf(id) {
      if (!id) return ''
      const a = accounts.value.find((x) => x.id === id)
      return a ? a.name : ''
    }
    function catLabelOf() {
      if (!form.value || !form.value.categoryId) return ''
      const c = store.activeCategories.find((x) => x.id === form.value.categoryId)
      return c ? c.name : ''
    }
    const catName = computed(() => catLabelOf())

    // 打开 / 切换交易时初始化表单
    function buildForm(t) {
      const time = displayTime(t.occurred_at) // 旧数据无时间 -> ''
      const date = dayKey(t.occurred_at) // 本地日期键，消除旧 UTC 数据跨天偏差
      return {
        type: t.type,
        amount: String(t.amount != null ? t.amount : ''),
        categoryId: t.type === 'transfer' ? '' : (t.category_id || ''),
        accountId: t.account_id || (accounts.value[0] ? accounts.value[0].id : ''),
        targetAccountId: t.target_account_id || (accounts.value[1] ? accounts.value[1].id : ''),
        note: t.note || '',
        date,
        time,
        affectsAccount: t.affects_account !== false,
      }
    }
    function open() {
      if (props.transaction) form.value = buildForm(props.transaction)
    }
    watch(() => props.transaction, open, { immediate: true })

    // 切换类型：分类清掉；转帐需要两个不同账户
    function onTypeChange(key) {
      if (!form.value) return
      form.value.type = key
      if (key === 'transfer') {
        form.value.categoryId = ''
        if (!form.value.accountId) form.value.accountId = accounts.value[0] ? accounts.value[0].id : ''
        if (!form.value.targetAccountId || form.value.targetAccountId === form.value.accountId) {
          form.value.targetAccountId = accounts.value[1] ? accounts.value[1].id : ''
        }
      } else {
        // 非转帐：若当前分类不属于该类型，清空
        const valid = store.activeCategories.find((c) => c.id === form.value.categoryId && c.type === key)
        if (!valid) form.value.categoryId = ''
      }
    }
    function onCategoryPick(e) {
      form.value.categoryId = categoriesOf.value[e.detail.value] ? categoriesOf.value[e.detail.value].id : ''
    }
    function onFromPick(e) {
      const a = accounts.value[e.detail.value]
      if (!a) return
      form.value.accountId = a.id
      if (form.value.targetAccountId === a.id) form.value.targetAccountId = ''
    }
    function onToPick(e) {
      form.value.targetAccountId = accounts.value[e.detail.value] ? accounts.value[e.detail.value].id : ''
    }
    function onDatePick(e) { form.value.date = e.detail.value }
    function onTimePick(e) { form.value.time = e.detail.value }
    function onSyncToggle(e) { form.value.affectsAccount = e.detail.value }

    const canSave = computed(() => {
      const f = form.value
      if (!f) return false
      const amt = parseFloat(f.amount)
      if (isNaN(amt) || amt <= 0) return false
      if (f.type === 'transfer') {
        return !!f.accountId && !!f.targetAccountId && f.accountId !== f.targetAccountId
      }
      return !!f.categoryId && !!f.accountId
    })

    async function save() {
      const f = form.value
      if (!canSave.value || !props.transaction) return
      const amt = parseFloat(f.amount)
      await store.updateTransaction(props.transaction.id, {
        type: f.type,
        amount: amt,
        category_id: f.type === 'transfer' ? null : f.categoryId,
        account_id: f.accountId,
        target_account_id: f.type === 'transfer' ? f.targetAccountId : null,
        note: f.note,
        occurred_at: composeOccurredAt(f.date, f.time),
        affects_account: f.affectsAccount,
      })
      emit('saved')
      emit('close')
      uni.showToast({ title: '已保存', icon: 'success' })
    }

    function confirmDelete() {
      if (!props.transaction) return
      uni.showModal({
        title: '删除流水',
        content: '确定删除这笔记录？',
        confirmText: '删除',
        confirmColor: '#EF4444',
        success: (res) => {
          if (res.confirm) {
            store.deleteTransaction(props.transaction.id)
            emit('saved')
            emit('close')
            uni.showToast({ title: '已删除', icon: 'success' })
          }
        },
      })
    }

    function close() { emit('close') }

    return {
      form, typeOptions: TYPE_OPTIONS,
      accounts, accountNames, categoriesOf, categoryNames,
      nameOf, catName,
      onTypeChange, onCategoryPick, onFromPick, onToPick,
      onDatePick, onTimePick, onSyncToggle,
      canSave, save, confirmDelete, close,
    }
  },
}
</script>

<style scoped>
.te-backdrop {
  position: fixed; inset: 0; z-index: 400;
  background: rgba(17,24,39,0.35);
  display: flex; align-items: flex-end; justify-content: center;
}
.is-desktop .te-backdrop { align-items: center; }
.te-sheet {
  width: 100%; max-width: 420px;
  background: var(--xzb-bg-card);
  border-radius: 16px 16px 0 0;
  padding: 16px;
  max-height: 80vh; overflow-y: auto;
}
.is-desktop .te-sheet { border-radius: 14px; }
.te-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.te-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.te-close {
  width: 28px; height: 28px; border-radius: 8px;
  background: var(--xzb-bg-page); color: var(--xzb-text-secondary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; font-size: 12px;
}
.te-seg { display: flex; gap: 8px; margin-bottom: 12px; }
.te-seg-item {
  flex: 1; text-align: center;
  padding: 8px 0; border-radius: 8px;
  font-size: 14px; font-weight: 600;
  cursor: pointer; background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
}
.te-field {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 0;
}
.te-label { font-size: 13px; color: var(--xzb-text-secondary); width: 64px; flex-shrink: 0; }
.te-input {
  flex: 1; font-size: 14px; color: var(--xzb-text-primary);
  background: var(--xzb-bg-page); border: 1px solid var(--xzb-border);
  border-radius: 8px; padding: 8px 10px;
}
.te-input.amount { font-size: 16px; font-weight: 700; text-align: right; }
.te-pick {
  flex: 1;
  display: flex; align-items: center; justify-content: space-between;
  background: var(--xzb-bg-page); border: 1px solid var(--xzb-border);
  border-radius: 8px; padding: 8px 10px;
  font-size: 13px; color: var(--xzb-text-primary); cursor: pointer;
}
.te-pick .is-placeholder { color: var(--xzb-text-muted); }
.te-pick-arrow { font-size: 10px; color: var(--xzb-text-muted); }
.te-dt { display: flex; gap: 8px; padding: 8px 0; }
.te-dt .te-pick.half { flex: 1; }
.te-sync {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 0; gap: 8px;
}
.te-sync-left { display: flex; flex-direction: column; gap: 3px; }
.te-hint { font-size: 11px; color: #F59E0B; }
.te-actions { display: flex; gap: 10px; margin-top: 14px; }
.te-del {
  flex: 1; padding: 11px; text-align: center;
  background: var(--xzb-expense-card-bg); color: var(--xzb-expense-card-text, #EF4444);
  font-size: 13px; font-weight: 600; border-radius: 8px; cursor: pointer;
}
.te-save {
  flex: 2; padding: 11px; text-align: center;
  background: var(--xzb-primary); color: var(--xzb-primary-text, #FFFFFF);
  font-size: 13px; font-weight: 700; border-radius: 8px; cursor: pointer;
}
.te-save:active { background: var(--xzb-primary-text); }
</style>
