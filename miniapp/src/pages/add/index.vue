<!--
  记一笔：PC 抽屉内 / 手机全屏
  支出 / 收入 / 转账 切换
  核心开关「同步到账户余额」默认开启
  手机端：顶部切换 + 4 列分类网格 + 底部工具条 + 数字键盘
-->
<template>
  <view class="add-page" :class="{ 'in-drawer': inDrawer, [themeStore.themeClass]: true }">
    <!-- 独立路由页：固定顶栏（状态栏 + 胶囊避让 + 返回 + 标题） -->
    <view v-if="!inDrawer" class="add-nav" :style="{ paddingTop: navMetrics.statusBarHeight + 'px' }">
      <view class="add-nav-bar" :style="{ height: navMetrics.navBarHeight + 'px' }">
        <view class="add-nav-back" @click="goBack">
          <text class="add-nav-back-arrow">←</text>
          <text class="add-nav-back-label">返回</text>
        </view>
        <text class="add-nav-title">记一笔</text>
      </view>
    </view>

    <!-- 类型切换 -->
    <view class="type-seg">
      <view
        v-for="t in typeOptions"
        :key="t.key"
        class="type-seg-item"
        :class="{ 'is-active': form.type === t.key }"
        :style="form.type === t.key ? typeActiveStyle(t.key) : { color: typeColor(t.key), borderColor: 'var(--xzb-border)' }"
        @click="onTypeChange(t.key)"
      >
        <text>{{ t.label }}</text>
      </view>
    </view>

    <!-- 金额大字 -->
    <view class="amount-display">
      <text class="amount-symbol">¥</text>
      <text class="amount-value">{{ displayAmount }}</text>
    </view>

    <!-- Phase 6C-2b：语音快录 + AI 对话记账 双胶囊操作条（仅已登录态渲染，未登录隐藏避免触发 /api/ai/* 401） -->
    <view v-if="authStore.isLoggedIn" class="quick-action-row">
      <view class="quick-capsule quick-capsule-voice" :class="{ 'is-recording': recording }" @click="startVoice">
        <text class="quick-capsule-icon">🎤</text>
        <text class="quick-capsule-label">语音输入</text>
      </view>
      <view class="quick-capsule quick-capsule-ai" @click="openAiAssistant">
        <text class="quick-capsule-icon">✦</text>
        <text class="quick-capsule-label">AI 对话记账</text>
      </view>
    </view>

    <!-- 同步开关 + 分类 + 元数据：中间可滚动区（sync 开关并入 meta 行，与 meta 统一滚动） -->
    <scroll-view class="add-scroll" scroll-y>
    <view v-if="form.type !== 'transfer'" class="meta-rows">
      <view class="meta-row meta-row-sync">
        <view class="sync-row-left">
          <text class="sync-label">同步到账户余额</text>
          <text v-if="!form.affectsAccount" class="sync-hint">仅补录历史流水，不增减账户余额</text>
        </view>
        <switch
          :checked="form.affectsAccount"
          style="transform: scale(0.8); transform-origin: right center;"
          color="#2563EB"
          @change="onSyncToggle"
        />
      </view>

      <view class="meta-row" @click="showAccountPicker = true">
        <text class="meta-label">账户</text>
        <text class="meta-value" :class="{ 'is-placeholder': !form.accountId }">{{ nameOf(form.accountId) || '请选择账户' }}</text>
        <text class="meta-arrow">›</text>
      </view>
      <view class="meta-row" @click="showDatePicker = true">
        <text class="meta-label">日期</text>
        <text class="meta-value">{{ form.date }}</text>
        <text class="meta-arrow">›</text>
      </view>
      <view class="meta-row" @click="showTimePicker = true">
        <text class="meta-label">时间</text>
        <text class="meta-value">{{ form.time || '不指定' }}</text>
        <text class="meta-arrow">›</text>
      </view>
      <view class="meta-row meta-row-note">
        <text class="meta-label">备注</text>
        <input class="meta-input" v-model="form.note" placeholder="添加备注（可选）" placeholder-class="meta-input-ph" />
      </view>
    </view>

    <view v-else class="meta-rows">
      <view class="meta-row meta-row-sync">
        <view class="sync-row-left">
          <text class="sync-label">同步到账户余额</text>
          <text v-if="!form.affectsAccount" class="sync-hint">仅补录历史流水，不增减账户余额</text>
        </view>
        <switch
          :checked="form.affectsAccount"
          style="transform: scale(0.8); transform-origin: right center;"
          color="#2563EB"
          @change="onSyncToggle"
        />
      </view>

      <view class="transfer-rows">
        <view class="tr-row">
          <text class="tr-label">从</text>
          <picker :range="accountNames" @change="onTransferFromPick">
            <view class="tr-picker">
              <text class="tr-picker-text" :class="{ 'is-placeholder': !form.accountId }">{{ nameOf(form.accountId) || '选择转出账户' }}</text>
              <text class="tr-picker-arrow">▾</text>
            </view>
          </picker>
        </view>
        <view class="tr-row">
          <text class="tr-label">到</text>
          <picker :range="accountNames" @change="onTransferToPick">
            <view class="tr-picker">
              <text class="tr-picker-text" :class="{ 'is-placeholder': !form.targetAccountId }">{{ nameOf(form.targetAccountId) || '选择转入账户' }}</text>
              <text class="tr-picker-arrow">▾</text>
            </view>
          </picker>
        </view>
      </view>
    </view>

    <!-- 分类网格（4 列，无 max-height，随外层 scroll-view 统一流畅滚动，禁双层嵌套滚动） -->
    <view v-if="form.type !== 'transfer'" class="cat-grid">
      <view
        v-for="c in filteredCategories"
        :key="c.id"
        class="cat-cell"
        :class="{ 'is-selected': form.categoryId === c.id }"
        @click="form.categoryId = c.id"
      >
        <view class="cat-cell-icon" :style="catIconStyle(c)">
          <text>{{ c.icon }}</text>
        </view>
        <text class="cat-cell-name">{{ c.name }}</text>
      </view>
    </view>

    </scroll-view>

    <!-- 数字键盘（底部固定） -->
    <view class="calc-keyboard">
      <view class="calc-keys">
        <view class="calc-key" @click="onKey('7')"><text>7</text></view>
        <view class="calc-key" @click="onKey('8')"><text>8</text></view>
        <view class="calc-key" @click="onKey('9')"><text>9</text></view>
        <view class="calc-key is-action" @click="onKey('back')"><text>⌫</text></view>

        <view class="calc-key" @click="onKey('4')"><text>4</text></view>
        <view class="calc-key" @click="onKey('5')"><text>5</text></view>
        <view class="calc-key" @click="onKey('6')"><text>6</text></view>
        <view class="calc-key is-action" @click="onKey('00')"><text>00</text></view>

        <view class="calc-key" @click="onKey('1')"><text>1</text></view>
        <view class="calc-key" @click="onKey('2')"><text>2</text></view>
        <view class="calc-key" @click="onKey('3')"><text>3</text></view>
        <view class="calc-key is-action" @click="onKey('clear')"><text>C</text></view>

        <view class="calc-key" @click="onKey('0')"><text>0</text></view>
        <view class="calc-key" @click="onKey('.')"><text>.</text></view>
        <view class="calc-key is-save" :class="{ 'is-disabled': !canSave }" @click="save"><text>✓ 保存</text></view>
      </view>
    </view>

    <!-- 账户选择弹层 -->
    <view v-if="showAccountPicker" class="mini-sheet-backdrop" @click="showAccountPicker = false">
      <view class="mini-sheet" @click.stop>
        <text class="mini-sheet-title">选择账户</text>
        <view
          v-for="a in accounts"
          :key="a.id"
          class="mini-sheet-item"
          :class="{ 'is-active': form.accountId === a.id }"
          @click="pickAccount(a.id)"
        >
          <text>{{ a.name }}</text>
          <text v-if="form.accountId === a.id" class="mini-sheet-check">✓</text>
        </view>
      </view>
    </view>

    <!-- 日期选择弹层 -->
    <view v-if="showDatePicker" class="mini-sheet-backdrop" @click="showDatePicker = false">
      <view class="mini-sheet" @click.stop>
        <text class="mini-sheet-title">选择日期</text>
        <view class="mini-sheet-item date-pick-row">
          <picker
            mode="date"
            :value="form.date"
            @change="onDatePick"
          >
            <text style="font-size: 22px; font-weight: 700; color: var(--xzb-text-primary);">{{ form.date }}</text>
          </picker>
        </view>
        <view class="mini-sheet-item" @click="form.date = todayStr(); showDatePicker = false">
          <text style="color: var(--xzb-primary); font-size: 13px;">今天</text>
        </view>
      </view>
    </view>

    <!-- 时间选择弹层（精确到分钟） -->
    <view v-if="showTimePicker" class="mini-sheet-backdrop" @click="showTimePicker = false">
      <view class="mini-sheet" @click.stop>
        <text class="mini-sheet-title">选择时间</text>
        <view class="mini-sheet-item date-pick-row">
          <picker
            mode="time"
            :value="form.time || '00:00'"
            @change="onTimePick"
          >
            <text style="font-size: 22px; font-weight: 700; color: var(--xzb-text-primary);">{{ form.time || 'HH:mm' }}</text>
          </picker>
        </view>
        <view class="mini-sheet-item" @click="form.time = nowLocalTime(); showTimePicker = false">
          <text style="color: var(--xzb-primary); font-size: 13px;">当前时间</text>
        </view>
        <view class="mini-sheet-item" @click="form.time = ''; showTimePicker = false">
          <text style="color: var(--xzb-text-muted); font-size: 13px;">不指定具体时间</text>
        </view>
      </view>
    </view>

    <!-- 语音录音浮层（两段式：显式「完成并识别」/「取消」双按钮互不干扰） -->
    <view v-if="recording" class="add-voice-overlay">
      <view class="add-voice-float" @click.stop>
        <text class="add-voice-sec">🎤</text>
        <text class="add-voice-hint">正在录音…</text>
        <view class="add-voice-actions">
          <view class="add-voice-cancel" @click="cancelVoice">
            <text>取消</text>
          </view>
          <view class="add-voice-finish" @click="finishVoice">
            <text>完成并识别</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed, onMounted } from 'vue'
import { useLedgerStore } from '../../store/ledger.js'
import { useAuthStore } from '../../store/auth.js'
import { useThemeStore } from '../../store/theme.js'
import { todayLocalDate, nowLocalTime, composeOccurredAt, monthKey } from '../../utils/datetime.js'
import { getNavBarMetrics } from '../../utils/compat.js'
import { transcribeAudio, parseRecord } from '../../api/ai.js'
import { startRecording, stopRecording } from '../../utils/recorder.js'

export default {
  name: 'AddPage',
  props: {
    inDrawer: { type: Boolean, default: false },
    fullscreen: { type: Boolean, default: false },
  },
  emits: ['saved'],
  setup(props, { emit }) {
    const themeStore = useThemeStore()
    const authStore = useAuthStore()
    const navMetrics = getNavBarMetrics()
    function goBack() {
      if (props.inDrawer) { emit('saved'); return }
      uni.navigateBack()
    }
    // Phase 6A：类型切换配色跟随主题（支出/收入/转账），未选中态边框走主题变量
    function typeColor(key) {
      if (key === 'expense') return themeStore.chartTokens.expenseColor
      if (key === 'income') return themeStore.chartTokens.incomeColor
      return themeStore.chartTokens.balanceColor
    }
    function typeActiveStyle(key) {
      const c = typeColor(key)
      return { background: c, color: 'var(--xzb-primary-text, #FFFFFF)', borderColor: c }
    }
    const store = useLedgerStore()
    // 独立路由页：确保 store + db 初始化（路由页不继承主壳 init）
    onMounted(() => {
      if (!props.inDrawer) store.init().catch(() => {})
    })

    const typeOptions = [
      { key: 'expense', label: '支出', color: '#EF4444' },
      { key: 'income', label: '收入', color: '#10B981' },
      { key: 'transfer', label: '转账', color: '#2563EB' },
    ]

    const amountRaw = ref('0')
    const form = ref({
      type: 'expense',
      categoryId: '',
      accountId: store.activeAccounts[0] ? store.activeAccounts[0].id : '',
      targetAccountId: store.activeAccounts[1] ? store.activeAccounts[1].id : '',
      note: '',
      date: todayLocalDate(),
      time: nowLocalTime(), // 默认当前时间（精确到分）
      affectsAccount: true,
    })

    function todayStr() {
      const d = new Date()
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      return y + '-' + m + '-' + day
    }

    const displayAmount = computed(() => {
      try {
        const v = parseFloat(amountRaw.value)
        if (isNaN(v)) return '0.00'
        return v.toFixed(2)
      } catch (e) { return '0.00' }
    })

    const filteredCategories = computed(() => {
      const type = form.value.type
      return store.activeCategories
        .filter(function (c) { return c.type === type })
        .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0) })
    })

    const accounts = computed(() => store.activeAccounts)
    const accountNames = computed(() => accounts.value.map(function (a) { return a.name }))

    function nameOf(id) {
      const a = accounts.value.find(function (x) { return x.id === id })
      return a ? a.name : ''
    }

    function catIconStyle(c) {
      return { background: c.color + '18', color: c.color }
    }

    function onTypeChange(key) {
      form.value.type = key
      form.value.categoryId = ''
      if (key === 'transfer') {
        // 转账时保留两个账户
      }
    }

    function onSyncToggle(e) {
      form.value.affectsAccount = e.detail.value
    }

    function onTransferFromPick(e) {
      const idx = e.detail.value
      form.value.accountId = accounts.value[idx] ? accounts.value[idx].id : ''
    }
    function onTransferToPick(e) {
      const idx = e.detail.value
      form.value.targetAccountId = accounts.value[idx] ? accounts.value[idx].id : ''
    }

    function onKey(k) {
      // 纯数字输入：0-9、.、00、back、clear
      if (k === 'clear') { amountRaw.value = '0'; return }
      if (k === 'back') {
        const s = amountRaw.value
        amountRaw.value = s.length > 1 ? s.slice(0, -1) : '0'
        return
      }
      if (k === '00') {
        if (amountRaw.value === '0') return
        amountRaw.value += '00'
        return
      }
      if (k === '.') {
        if (amountRaw.value.indexOf('.') >= 0) return
        if (amountRaw.value === '0') amountRaw.value = '0.'
        else amountRaw.value += '.'
        return
      }
      // 数字
      if (amountRaw.value === '0') amountRaw.value = k
      else amountRaw.value += k
    }

    const canSave = computed(() => {
      const val = parseFloat(displayAmount.value)
      if (isNaN(val) || val <= 0) return false
      if (form.value.type === 'transfer') {
        return !!form.value.accountId && !!form.value.targetAccountId &&
          form.value.accountId !== form.value.targetAccountId
      }
      return !!form.value.categoryId
    })

    const showAccountPicker = ref(false)
    const showDatePicker = ref(false)
    const showTimePicker = ref(false)

    function pickAccount(id) {
      form.value.accountId = id
      showAccountPicker.value = false
    }
    function onDatePick(e) {
      form.value.date = e.detail.value
      showDatePicker.value = false
    }
    function onTimePick(e) {
      form.value.time = e.detail.value
      showTimePicker.value = false
    }

    async function save() {
      if (!canSave.value) return
      const val = parseFloat(displayAmount.value)
      // 独立路由页：确保 store/db 已初始化（主壳 init 不覆盖路由页）
      if (!props.inDrawer && !store.initialized) {
        try { await store.init() } catch (e) {}
      }
      await store.createTransaction({
        type: form.value.type,
        amount: val,
        category_id: form.value.type === 'transfer' ? null : form.value.categoryId,
        account_id: form.value.accountId,
        target_account_id: form.value.type === 'transfer' ? form.value.targetAccountId : null,
        note: form.value.note,
        occurred_at: composeOccurredAt(form.value.date, form.value.time),
        affects_account: form.value.affectsAccount,
      })
      amountRaw.value = '0'
      form.value.categoryId = ''
      form.value.note = ''
      emit('saved')
      // 独立路由页：保存成功返回上一页（主壳 watch store 自动刷新数据）
      if (!props.inDrawer) {
        uni.showToast({ title: '已保存', icon: 'success', duration: 800 })
        setTimeout(() => { uni.navigateBack() }, 600)
      } else {
        uni.showToast({ title: '已保存', icon: 'success' })
      }
    }

    // ── Phase 6C-2b v1.2：语音快录（两段式点击录音）+ AI 对话记账 ──
    const recording = ref(false)

    function openAiAssistant() {
      if (!authStore.isLoggedIn) return
      uni.navigateTo({ url: '/pages/ai-assistant/index' })
    }

    // 点一下「语音输入」→ 校验并申请 scope.record 权限 → 真正启动录音后再展示浮层
    async function startVoice() {
      if (recording.value) return
      if (!authStore.isLoggedIn) {
        uni.showModal({
          title: '请先登录',
          content: '登录后即可使用 AI 语音记账',
          confirmText: '去登录',
          cancelText: '取消',
          success: (r) => {
            if (r.confirm) uni.navigateTo({ url: '/pages/mine/index' })
          },
        })
        return
      }

      const result = await startRecording({
        onStop: async (rec, err) => {
          recording.value = false
          if (err) {
            uni.showModal({
              title: '语音识别未完成',
              content: err,
              showCancel: false,
            })
            return
          }
          // 上传并转写
          uni.showLoading({ title: '正在识别语音...' })
          const uploadRes = await transcribeAudio(rec.tempFilePath)
          uni.hideLoading()
          if (!uploadRes.ok) {
            // 后端返回具体错误（含中文提示），直接弹窗
            uni.showModal({
              title: '语音识别失败',
              content: uploadRes.error || '未知错误',
              showCancel: false,
            })
            return
          }
          const text = (uploadRes.data && uploadRes.data.text) || ''
          if (!text.trim()) {
            uni.showToast({ title: '未识别到语音内容', icon: 'none' })
            return
          }
          // 分步回显：先清晰展示识别出的文本提示，再触发解析填充
          uni.showToast({ title: '已识别：「' + text + '」', icon: 'none', duration: 2000 })
          await new Promise(r => setTimeout(r, 300))
          // 调用 parseRecord 智能填充（若解析失败，弹窗展示具体中文错误）
          try {
            uni.showLoading({ title: '正在解析...' })
            const ledgerId = store.activeLedgerId
            const cats = store.activeCategories.map((c) => ({ id: c.id, name: c.name, type: c.type, icon: c.icon, color: c.color }))
            const accts = store.activeAccounts.map((a) => ({ id: a.id, name: a.name, type: a.type }))
            const parseRes = await parseRecord({
              ledger_id: ledgerId,
              text,
              categories: cats,
              accounts: accts,
            })
            uni.hideLoading()
            if (!parseRes.ok) {
              uni.showModal({
                title: '记账解析失败',
                content: parseRes.error || '未知错误',
                showCancel: false,
              })
              return
            }
            const draft = parseRes.data || {}
            // 回填表单
            form.value.type = draft.type === 'income' ? 'income' : draft.type === 'transfer' ? 'transfer' : 'expense'
            amountRaw.value = String(draft.amount || '0')
            if (draft.category_id) form.value.categoryId = draft.category_id
            if (draft.account_id) form.value.accountId = draft.account_id
            if (draft.date) form.value.date = String(draft.date).slice(0, 10)
            if (draft.note) form.value.note = draft.note
            uni.showToast({ title: '已智能填充，请核对后保存', icon: 'success' })
          } catch (e) {
            uni.showModal({
              title: '记账解析失败',
              content: e.message || '未知错误',
              showCancel: false,
            })
          }
        },
      })
      if (result === 'started') {
        recording.value = true
      }
    }

    // 「完成并识别」：停止录音并上传转写
    function finishVoice() {
      stopRecording('finish')
    }

    // 「取消」：放弃录音并关闭浮层（不上传）
    function cancelVoice() {
      stopRecording('cancel')
      recording.value = false
    }

    return {
      navMetrics, goBack, themeStore, typeActiveStyle, typeColor,
      typeOptions, amountRaw, form, displayAmount,
      filteredCategories, accounts, accountNames,
      onTypeChange, onSyncToggle, onTransferFromPick, onTransferToPick,
      nameOf, catIconStyle, onKey, canSave, save,
      showAccountPicker, showDatePicker, showTimePicker,
      pickAccount, onDatePick, onTimePick, todayStr, nowLocalTime,
      recording, startVoice, finishVoice, cancelVoice, openAiAssistant,
      authStore,
    }
  },
}
</script>

<style scoped>
.add-page {
  height: 100vh;
  width: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
  background: var(--xzb-bg-page);
  font-variant-numeric: tabular-nums;
}
/* 抽屉模式（PC 端）：不锁 100vh，跟随抽屉高度 */
.add-page.in-drawer {
  height: 100%;
  overflow: auto;
}

/* ===== 自定义顶栏（状态栏 + 胶囊避让 + 返回 + 标题） ===== */
.add-nav {
  flex-shrink: 0;
  background: var(--xzb-nav-bg);
  box-sizing: border-box;
}
.add-nav-bar {
  position: relative;
  display: flex;
  align-items: center;
  padding: 0 16px;
  box-sizing: border-box;
}
.add-nav-back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  flex-shrink: 0;
  padding: 6px 10px 6px 4px;
  z-index: 2;
}
.add-nav-back-arrow { font-size: 16px; color: var(--xzb-text-primary); }
.add-nav-back-label { font-size: 13px; color: var(--xzb-text-primary); }
.add-nav-back:active { background: var(--xzb-bg-subtle); border-radius: var(--xzb-radius-btn); }
.add-nav-title {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  white-space: nowrap;
  font-size: 16px;
  font-weight: 600;
  color: var(--xzb-text-primary);
}

.type-seg {
  display: flex; gap: 8px;
  padding: 8px 16px 6px;
  background: var(--xzb-nav-bg);
  border-bottom: 1px solid var(--xzb-border);
  flex-shrink: 0;
}
.type-seg-item {
  flex: 1; text-align: center;
  padding: 7px 0; border-radius: var(--xzb-radius-btn);
  font-size: 13px; font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  box-shadow: var(--xzb-shadow-card);
}
/* 选中态颜色由模板内联 :style 按类型绑定（支出红/收入绿/转账蓝） */

.amount-display {
  display: flex; align-items: baseline; justify-content: center;
  padding: 10px 16px 8px;
  background: var(--xzb-nav-bg);
  flex-shrink: 0;
}
.amount-symbol { font-size: 20px; color: var(--xzb-text-secondary); font-weight: 600; }
.amount-value {
  font-size: 36px; font-weight: 700; color: var(--xzb-text-primary);
  margin-left: 4px;
  font-variant-numeric: tabular-nums;
}

/* Phase 6C-2b：语音快录 + AI 对话记账 双胶囊操作条 */
.quick-action-row {
  display: flex;
  gap: 8px;
  padding: 8px 16px;
  background: var(--xzb-nav-bg);
  border-bottom: 1px solid var(--xzb-border);
  flex-shrink: 0;
}
.quick-capsule {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 16px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--xzb-border);
  background: var(--xzb-bg-card);
  color: var(--xzb-text-primary);
  box-shadow: var(--xzb-shadow-card);
}
.quick-capsule:active { background: var(--xzb-bg-subtle); }
.quick-capsule-icon { font-size: 14px; }
.quick-capsule-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.quick-capsule-ai {
  background: var(--xzb-ai-banner-bg, #EFF6FF);
  border-color: var(--xzb-ai-banner-border, #BFDBFE);
  color: var(--xzb-primary-soft-text, #2563EB);
}
.quick-capsule-voice.is-recording {
  background: var(--xzb-voice-btn-bg, #2563EB);
  border-color: var(--xzb-voice-btn-bg, #2563EB);
  color: var(--xzb-primary-text, #FFFFFF);
}

/* 语音录音浮层（两段式：显式完成/取消按钮，浮层不整片吞点击） */
.add-voice-overlay {
  position: fixed;
  inset: 0;
  z-index: 700;
  background: rgba(17, 24, 39, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
}
.add-voice-float {
  background: var(--xzb-bg-card, #FFFFFF);
  border-radius: 16px;
  padding: 20px 28px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.2);
  min-width: 220px;
}
.add-voice-sec {
  font-size: 28px;
}
.add-voice-hint {
  font-size: 11px;
  color: var(--xzb-text-secondary, #6B7280);
}
.add-voice-actions {
  display: flex;
  gap: 10px;
  width: 100%;
  margin-top: 6px;
}
.add-voice-cancel, .add-voice-finish {
  flex: 1;
  text-align: center;
  padding: 10px;
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
.add-voice-cancel {
  background: var(--xzb-bg-subtle, #F7F8FA);
  color: var(--xzb-text-secondary, #6B7280);
  border: 1px solid var(--xzb-border, #EAEDF2);
}
.add-voice-finish {
  background: var(--xzb-primary, #2563EB);
  color: var(--xzb-primary-text, #FFFFFF);
}

/* 同步开关并入 meta 表单行（不再独立占满顶部固定区） */
.meta-row-sync {
  display: flex; align-items: center; justify-content: space-between;
  gap: 10px;
  padding: 11px 16px;
  background: var(--xzb-bg-card);
  border-bottom: 1px solid var(--xzb-bg-subtle);
}
.sync-row-left { display: flex; flex-direction: column; gap: 3px; }
.sync-label { font-size: 13px; color: var(--xzb-text-primary); font-weight: 500; }
.sync-hint { font-size: 11px; color: #F59E0B; }

.cat-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  padding: 12px 16px 14px;
  background: var(--xzb-bg-card);
  border-top: 1px solid var(--xzb-border);
  /* 移除 max-height / overflow-y：分类网格不再独立滚动，随外层 add-scroll 统一流畅滚动 */
}
.cat-cell {
  display: flex; flex-direction: column; align-items: center; gap: 5px;
  padding: 8px 4px; border-radius: 10px;
  cursor: pointer;
  border: 2px solid transparent;
}
.cat-cell:active { background: var(--xzb-bg-subtle); }
.cat-cell.is-selected { border-color: var(--xzb-primary); background: var(--xzb-primary-bg); }
.cat-cell-icon {
  width: 36px; height: 36px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: 17px;
}
.cat-cell-name { font-size: 11px; color: var(--xzb-text-secondary); }
.cat-cell.is-selected .cat-cell-name { color: var(--xzb-primary-soft-text, #2563EB); font-weight: 600; }

.transfer-rows {
  display: flex; flex-direction: column; gap: 8px;
  padding: 12px 16px;
  background: var(--xzb-bg-card);
  border-top: 1px solid var(--xzb-border);
}
.tr-row { display: flex; align-items: center; gap: 10px; }
.tr-label { font-size: 13px; color: var(--xzb-text-secondary); width: 20px; }
.tr-picker {
  flex: 1;
  display: flex; align-items: center; justify-content: space-between;
  padding: 9px 12px;
  background: var(--xzb-bg-subtle);
  border: 1px solid var(--xzb-border);
  border-radius: var(--xzb-radius-btn);
  cursor: pointer;
}
.tr-picker-text { font-size: 13px; color: var(--xzb-text-primary); }
.tr-picker .is-placeholder { color: var(--xzb-text-muted); }
.tr-picker-arrow { font-size: 10px; color: var(--xzb-text-muted); }

.meta-rows {
  display: flex; flex-direction: column;
  background: var(--xzb-bg-card);
  border-top: 1px solid var(--xzb-border);
}
.meta-row {
  display: flex; align-items: center;
  padding: 11px 16px;
  border-bottom: 1px solid var(--xzb-bg-subtle);
  gap: 10px;
}
/* 显式去底线（禁 :last-child，小程序组件 wxss 不允许结构性伪类） */
.meta-row-note { border-bottom: none; }
.meta-label { font-size: 13px; color: var(--xzb-text-secondary); width: 36px; flex-shrink: 0; }
.meta-value { font-size: 13px; color: var(--xzb-text-primary); flex: 1; }
.meta-value.is-placeholder { color: var(--xzb-text-muted); }
.meta-arrow { font-size: 14px; color: var(--xzb-text-muted); }
.meta-input {
  flex: 1; font-size: 13px; color: var(--xzb-text-primary);
  background: transparent; border: none;
}
.meta-input-ph { color: var(--xzb-text-muted); font-size: 13px; }

.add-scroll {
  flex: 1;
  height: 0;
  min-height: 0;
  width: 100%;
}

.calc-keyboard {
  flex-shrink: 0;
  box-sizing: border-box;
  padding: 8px 10px calc(10px + env(safe-area-inset-bottom));
  background: var(--xzb-kbd-bg);
  border-top: 1px solid var(--xzb-border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.calc-keys {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 7px;
}
.calc-key {
  min-height: 44px;
  max-height: 48px;
  display: flex; align-items: center; justify-content: center;
  background: var(--xzb-kbd-key-bg);
  border-radius: var(--xzb-radius-card);
  box-shadow: var(--xzb-kbd-key-shadow);
  font-size: 18px; font-weight: 600; color: var(--xzb-text-primary);
  cursor: pointer;
  user-select: none;
}
.calc-key:active { background: var(--xzb-bg-subtle); }
.calc-key.is-action {
  background: var(--xzb-kbd-key-bg);
  border: 1px solid var(--xzb-border);
  color: var(--xzb-text-secondary);
  font-size: 17px;
  box-shadow: var(--xzb-kbd-key-shadow);
}
.calc-key.is-save {
  background: var(--xzb-kbd-confirm-bg);
  color: #FFFFFF;
  font-size: 15px;
  font-weight: 700;
  grid-column: span 2;
  box-shadow: var(--xzb-kbd-key-shadow);
}
.calc-key.is-save:active { filter: brightness(0.92); }
/* 保存不可用时置灰 */
.calc-key.is-save.is-disabled { background: var(--xzb-text-muted); cursor: not-allowed; }

.mini-sheet-backdrop {
  position: fixed; inset: 0; z-index: 300;
  background: rgba(17,24,39,0.35);
  display: flex; align-items: flex-end;
}
.mini-sheet {
  width: 100%;
  background: var(--xzb-bg-card);
  border-radius: 16px 16px 0 0;
  box-shadow: var(--xzb-shadow-card);
  padding: 14px;
  max-height: 60vh;
  overflow-y: auto;
}
.mini-sheet-title { font-size: 14px; font-weight: 700; color: var(--xzb-text-primary); margin-bottom: 10px; }
.mini-sheet-item {
  display: flex; align-items: center; justify-content: space-between;
  padding: 11px 12px;
  border-radius: var(--xzb-radius-btn);
  cursor: pointer;
  font-size: 14px; color: var(--xzb-text-primary);
}
.mini-sheet-item:active { background: var(--xzb-bg-subtle); }
.mini-sheet-item.is-active { background: var(--xzb-primary-bg); }
.mini-sheet-check { color: var(--xzb-primary); font-weight: 700; }
.date-pick-row { justify-content: center; padding: 14px; }
</style>