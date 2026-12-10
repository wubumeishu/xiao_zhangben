<!-- AI 财务助理（Phase 6C-2a）：封闭域记账对话 + 语音输入 + 趋势图表 -->
<template>
  <view class="ai-page" :class="themeStore.themeClass">
    <!-- 顶部自定义导航栏（对齐微信胶囊） -->
    <view class="ai-nav" :style="{ paddingTop: navMetrics.statusBarHeight + 'px' }">
      <view class="ai-nav-row" :style="{ height: navMetrics.navBarHeight + 'px' }">
        <view class="ai-back" @click="goBack"><text>←</text></view>
        <text class="ai-title">AI 财务助理</text>
        <view class="ai-nav-spacer" :style="{ width: navMetrics.capsuleRight + 'px' }"></view>
      </view>
    </view>

    <!-- 消息流 -->
    <scroll-view
      class="ai-msg-scroll"
      scroll-y
      :scroll-top="scrollTop"
      :scroll-with-animation="true"
      :style="{ height: scrollHeight + 'px' }"
      @scrolltoupper="onScrollToTop"
    >
      <!-- 欢迎卡（已登录态展示快捷示例；未登录展示登录引导 + 返回；左侧 AI 徽标锚点） -->
      <view v-if="messages.length === 0" class="ai-welcome">
        <view v-if="!authStore.isLoggedIn" class="ai-welcome-card">
          <view class="ai-welcome-avatar"><text>✦</text></view>
          <text class="ai-welcome-title">AI 记账助理</text>
          <text class="ai-welcome-desc">请先登录，即可同步云端账本并解锁 AI 语音记账。</text>
          <view class="ai-login-actions">
            <view class="ai-login-back" @click="goBack">
              <text>← 返回登录</text>
            </view>
          </view>
        </view>
        <view v-else class="ai-welcome-card">
          <view class="ai-welcome-avatar"><text>✦</text></view>
          <text class="ai-welcome-title">AI 记账助理</text>
          <text class="ai-welcome-desc">仅限记账与个人账单分析，不会处理其他内容。</text>
          <view class="ai-examples">
            <view
              v-for="(ex, i) in examples"
              :key="i"
              class="ai-example-chip"
              @click="sendText(ex)"
            >
              <text>{{ ex }}</text>
            </view>
          </view>
        </view>
      </view>

      <!-- 消息流 -->
      <view v-else class="ai-msg-list">
        <view v-for="m in messages" :key="m.id" class="ai-msg-row" :class="m.role">
          <!-- 用户气泡（右侧 + 头像锚点） -->
          <view v-if="m.role === 'user'" class="ai-msg-flex">
            <view class="ai-avatar ai-avatar-user"><text>👤</text></view>
            <view class="ai-bubble-user">
              <view v-if="m.voiceText" class="ai-voice-meta"><text class="ai-voice-tag">🎤 {{ formatDuration(m.voiceDuration) }}</text></view>
              <text class="ai-bubble-user-text">{{ m.text }}</text>
            </view>
          </view>

          <!-- AI 文本气泡（左侧 + 徽标锚点） -->
          <view v-else-if="m.kind === 'text' || !m.kind" class="ai-msg-flex">
            <view class="ai-avatar"><text>✦</text></view>
            <view class="ai-bubble-ai">
              <text class="ai-bubble-ai-text">{{ m.text }}</text>
            </view>
          </view>

          <!-- 未登录引导卡（友好文案 + 返回登录按钮） -->
          <view v-else-if="m.kind === 'login-guide'" class="ai-msg-flex">
            <view class="ai-avatar"><text>✦</text></view>
            <view class="ai-login-card">
              <text class="ai-login-card-text">{{ m.text }}</text>
              <view class="ai-login-card-actions">
                <view class="ai-login-back-btn" @click="goBack">
                  <text>← 返回登录</text>
                </view>
              </view>
            </view>
          </view>

          <!-- 自动记账确认卡 -->
          <view v-else-if="m.kind === 'record'" class="ai-msg-flex">
            <view class="ai-avatar"><text>✦</text></view>
            <view class="ai-card-record" :class="{ 'is-recalled': m.recalled, 'is-editing': m.editing }">
              <view class="ai-card-head">
                <text class="ai-card-title">💾 自动记账确认</text>
                <text v-if="m.recalled" class="ai-recalled-tag">已撤回</text>
              </view>
              <view class="ai-card-body">
                <text class="ai-card-amount" :class="{ expense: m.draft.type === 'expense', income: m.draft.type === 'income' }">
                  ¥{{ Number(m.draft.amount || 0).toFixed(2) }}
                </text>
                <text class="ai-card-cat">{{ m.draft.category_name || '未分类' }}</text>
                <text class="ai-card-account">{{ m.draft.account_name || '默认账户' }}</text>
                <text class="ai-card-date">{{ formatDate(m.draft.date) }}</text>
                <text v-if="m.draft.note" class="ai-card-note">{{ m.draft.note }}</text>
              </view>
              <view v-if="!m.recalled && !m.editing" class="ai-card-actions">
                <view class="ai-btn-edit" @click="openEdit(m)">
                  <text>修改</text>
                </view>
                <view class="ai-btn-retract" @click="retractRecord(m)">
                  <text>撤回</text>
                </view>
              </view>

              <!-- 编辑弹层 -->
              <view v-if="m.editing" class="ai-edit-overlay" @click.self="m.editing = false">
                <view class="ai-edit-sheet">
                  <text class="ai-edit-title">修改这笔记录</text>
                  <view class="ai-edit-row">
                    <text class="ai-edit-label">金额</text>
                    <input class="ai-edit-input" v-model="m.editForm.amount" type="digit" placeholder="金额" />
                  </view>
                  <view class="ai-edit-row">
                    <text class="ai-edit-label">分类</text>
                    <picker :range="catNames" @change="onCatPick(m, $event)">
                      <view class="ai-edit-input picker-trigger">{{ m.editForm.catName || '选择分类' }}</view>
                    </picker>
                  </view>
                  <view class="ai-edit-row">
                    <text class="ai-edit-label">账户</text>
                    <picker :range="accountNames" @change="onAcctPick(m, $event)">
                      <view class="ai-edit-input picker-trigger">{{ m.editForm.acctName || '选择账户' }}</view>
                    </picker>
                  </view>
                  <view class="ai-edit-row">
                    <text class="ai-edit-label">备注</text>
                    <input class="ai-edit-input" v-model="m.editForm.note" placeholder="备注" />
                  </view>
                  <view class="ai-edit-actions">
                    <view class="ai-edit-cancel" @click="m.editing = false"><text>取消</text></view>
                    <view class="ai-edit-save" @click="saveEdit(m)"><text>保存</text></view>
                  </view>
                </view>
              </view>
            </view>
          </view>

          <!-- 消费趋势迷你柱状图卡：仅简短图表标题 + 柱状图本体（左侧强调竖条 + 浅蓝微渐变底，与文字气泡区分层级） -->
          <view v-else-if="m.kind === 'chart'" class="ai-msg-flex">
            <view class="ai-avatar"><text>✦</text></view>
            <view class="ai-card-chart">
              <text class="ai-card-chart-title">{{ m.chartTitle }}</text>
              <view v-if="m.chartBars && m.chartBars.length > 0" class="ai-mini-chart">
                <view
                  v-for="(bar, bi) in m.chartBars"
                  :key="bi"
                  class="ai-mini-bar-wrap"
                >
                  <view class="ai-mini-bar-area" :style="{ height: miniChartHeight + 'px' }">
                    <text class="ai-mini-bar-value">{{ bar.valueDisplay }}</text>
                    <view
                      class="ai-mini-bar"
                      :class="{ expense: bar.type === 'expense', income: bar.type === 'income' }"
                      :style="{ height: (bar.pct / 100) * (miniChartHeight - 18) + 'px' }"
                    ></view>
                  </view>
                  <text class="ai-mini-bar-label">{{ bar.label }}</text>
                </view>
              </view>
              <view v-else class="ai-chart-empty">
                <text>暂无有效图表数据</text>
              </view>
            </view>
          </view>
        </view>

        <!-- AI 打字指示器（左侧 + 徽标） -->
        <view v-if="loading" class="ai-msg-row ai">
          <view class="ai-msg-flex">
            <view class="ai-avatar"><text>✦</text></view>
            <view class="ai-bubble-ai ai-typing">
              <text>AI 正在思考...</text>
            </view>
          </view>
        </view>

        <view class="ai-msg-bottom-anchor"></view>
      </view>
    </scroll-view>

    <!-- 底部输入栏 -->
    <view class="ai-input-bar">
      <view class="ai-voice-btn" :class="{ 'is-recording': recording }" @click="startVoice">
        <text>🎤</text>
      </view>
      <view class="ai-text-wrap">
        <input
          v-model="inputText"
          class="ai-text-input"
          placeholder="输入或点击 🎤 语音记账"
          @confirm="onInputConfirm"
        />
      </view>
      <view class="ai-send-btn" :class="{ disabled: !inputText.trim() || loading }" @click="onInputConfirm">
        <text>发送</text>
      </view>
    </view>

    <!-- 录音计时浮层：两段式点击录音，显式「完成并识别」/「取消」双按钮互不干扰（呼吸脉冲圆点 + 醒目计时） -->
    <view v-if="recording" class="ai-voice-overlay">
      <view class="ai-voice-float" @click.stop>
        <view class="ai-voice-pulse"></view>
        <text class="ai-voice-sec">{{ voiceSeconds }}s</text>
        <text class="ai-voice-hint">正在录音，最长 30 秒</text>
        <view class="ai-voice-actions">
          <view class="ai-voice-cancel" @click="cancelRecording">
            <text>取消</text>
          </view>
          <view class="ai-voice-finish" @click="finishRecording">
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
import { getAiStatus, transcribeAudio, sendAiChat, buildClientSummary } from '../../api/ai.js'
import { startRecording, stopRecording } from '../../utils/recorder.js'
import { monthKey, dayKey } from '../../utils/datetime.js'

const EXAMPLES = [
  '今天中午吃麦当劳花了35，微信支付的',
  '帮我分析这周的支出',
  '这个月花了多少钱？',
]

export default {
  name: 'AiAssistantPage',
  setup() {
    const store = useLedgerStore()
    const authStore = useAuthStore()
    const themeStore = useThemeStore()

    // 导航栏指标
    const sysInfo = uni.getSystemInfoSync()
    const menuButton = uni.getMenuButtonSync ? uni.getMenuButtonSync() : null
    const navMetrics = {
      statusBarHeight: sysInfo.statusBarHeight || 20,
      navBarHeight: menuButton ? menuButton.height : 44,
      capsuleRight: menuButton ? (sysInfo.windowWidth - menuButton.right) : 8,
    }

    const messages = ref([])
    const inputText = ref('')
    const loading = ref(false)
    const recording = ref(false)
    const voiceSeconds = ref(0)
    const scrollTop = ref(0)

    // 动态高度（贴底输入栏 + 状态栏 + 导航）
    const scrollHeight = computed(() => {
      const h = sysInfo.windowHeight || 600
      const navH = navMetrics.statusBarHeight + navMetrics.navBarHeight
      const inputH = 56 + (sysInfo.safeAreaInsets && sysInfo.safeAreaInsets.bottom ? sysInfo.safeAreaInsets.bottom : 0)
      return Math.max(200, h - navH - inputH)
    })

    const catNames = computed(() => store.activeCategories.map((c) => c.name))
    const accountNames = computed(() => store.activeAccounts.map((a) => a.name))
    const miniChartHeight = 60

    let nextId = 1
    function newId() {
      return 'm' + nextId++
    }

    function formatDuration(ms) {
      const s = Math.floor((ms || 0) / 1000)
      return s + 's'
    }
    function formatDate(d) {
      if (!d) return ''
      return String(d).slice(0, 10)
    }

    function scrollToBottom() {
      // 下一帧再滚，确保 DOM 更新
      setTimeout(() => {
        scrollTop.value = scrollTop.value + 99999
      }, 50)
    }

    async function onScrollToTop() {}

    // ── 未登录引导：展示友好文案 + 返回按钮，绝不发 /api/ai/* 请求 ──
    function pushLoginGuide() {
      messages.value.push({
        id: newId(),
        role: 'ai',
        kind: 'text',
        text: '请先登录后使用 AI 财务助理。',
      })
      messages.value.push({
        id: newId(),
        role: 'ai',
        kind: 'login-guide',
        text: '登录后即可同步云端账本并解锁 AI 语音记账与对话分析。',
      })
    }

    // ── 登录态检查（前置守卫：未登录绝不向 /api/ai/* 发请求，避免 401「登录已失效」）──
    function isLoggedOut() {
      return !authStore.isLoggedIn || !store.activeLedger
    }

    // ── 发送文字消息 ──
    async function sendText(text) {
      const trimmed = String(text || '').trim()
      if (!trimmed || loading.value) return

      if (isLoggedOut()) {
        pushLoginGuide()
        inputText.value = ''
        scrollToBottom()
        return
      }

      messages.value.push({ id: newId(), role: 'user', text: trimmed })
      inputText.value = ''
      loading.value = true
      scrollToBottom()

      try {
        const ledgerId = store.activeLedgerId
        const cats = store.activeCategories.map((c) => ({ id: c.id, name: c.name, type: c.type, icon: c.icon, color: c.color }))
        const accts = store.activeAccounts.map((a) => ({ id: a.id, name: a.name, type: a.type }))
        const summary = buildClientSummary(store, { month: monthKey(new Date().toISOString()) })

        const res = await sendAiChat({
          ledger_id: ledgerId,
          message: trimmed,
          categories: cats,
          accounts: accts,
          client_summary: summary,
        })

        if (!res.ok) {
          if (res.status === 401) {
            messages.value.push({ id: newId(), role: 'ai', kind: 'text', text: '登录已失效，请重新登录后再试。' })
          } else if (res.status === 503) {
            messages.value.push({ id: newId(), role: 'ai', kind: 'text', text: 'AI 服务暂不可用，请稍后再试。' })
          } else {
            messages.value.push({ id: newId(), role: 'ai', kind: 'text', text: res.error || 'AI 服务出错，请稍后再试。' })
          }
          loading.value = false
          scrollToBottom()
          return
        }

        const data = res.data || {}
        const intent = data.intent || 'refuse'

        if (intent === 'record' && data.records && data.records.length > 0) {
          // 本地自动记账
          const draft = data.records[0]
          try {
            const tx = await store.createTransaction({
              type: draft.type,
              amount: Number(draft.amount) || 0,
              category_id: draft.category_id || null,
              account_id: draft.account_id || null,
              note: draft.note || '',
              occurred_at: draft.date ? dayKey(draft.date) : undefined,
            })
            messages.value.push({
              id: newId(),
              role: 'ai',
              kind: 'record',
              draft: {
                type: draft.type,
                amount: draft.amount,
                category_name: draft.category_name,
                account_name: draft.account_name,
                date: draft.date,
                note: draft.note,
                transaction_id: tx.id,
              },
              recalled: false,
              editing: false,
              editForm: { amount: String(draft.amount || ''), catName: draft.category_name, acctName: draft.account_name, note: draft.note || '' },
            })
            messages.value.push({ id: newId(), role: 'ai', kind: 'text', text: data.reply || '已为您记好这笔账，可随时修改或撤回。' })
          } catch (e) {
            messages.value.push({ id: newId(), role: 'ai', kind: 'text', text: '记账写入失败：' + (e.message || '未知错误') })
          }
        } else if (intent === 'analysis') {
          // 分析正文只渲染 1 次（普通字重）；图表卡只展示简短标题 + 柱状图本体
          if (data.reply) {
            messages.value.push({ id: newId(), role: 'ai', kind: 'text', text: data.reply })
          }
          const bars = buildChartBars(data.chart)
          if (bars.length > 0) {
            messages.value.push({
              id: newId(),
              role: 'ai',
              kind: 'chart',
              chartTitle: (data.chart && data.chart.title) || '消费趋势',
              chartBars: bars,
            })
          }
        } else {
          messages.value.push({ id: newId(), role: 'ai', kind: 'text', text: data.reply || '抱歉，这个问题超出了我的范围（仅限记账与账单分析）。' })
        }
      } catch (e) {
        messages.value.push({ id: newId(), role: 'ai', kind: 'text', text: '网络异常，请稍后重试。' })
      } finally {
        loading.value = false
        scrollToBottom()
      }
    }

    function buildChartBars(chart) {
      // 规范结构：chart = { title, subtitle, labels: [], values: [], unit }
      // 兼容 LLM 可能返回的 { items: [{label, value, type}] } / series[0].data 对象数组
      let labels = []
      let values = []
      let type = 'expense'

      const items = chart && (Array.isArray(chart.items) ? chart.items : (Array.isArray(chart.series) && chart.series[0] ? chart.series[0].data : null))
      if (Array.isArray(items) && items.length > 0) {
        labels = items.map((i) => String((i && (i.label != null ? i.label : i.name != null ? i.name : i.date != null ? i.date : '')) || ''))
        values = items.map((i) => numOrNull(i && i.value))
        type = items[0].type || 'expense'
      } else if (chart && Array.isArray(chart.values)) {
        values = chart.values.map((v) => numOrNull(v))
        if (Array.isArray(chart.labels)) {
          labels = chart.labels.map((l) => String(l))
        } else if (Array.isArray(chart.items)) {
          labels = chart.items.map((i) => String((i && (i.label || i.name || i.date)) || ''))
        }
      }

      // 数字解析失败的置 0；对齐长度（多余项补 0）
      const n = Math.max(labels.length, values.length, 0)
      if (n === 0) return []
      const maxVal = Math.max(...values.slice(0, n).map((v) => v || 0), 0)
      const bars = []
      for (let i = 0; i < n; i++) {
        const v = values[i] != null && !Number.isNaN(values[i]) ? values[i] : 0
        bars.push({
          label: i < labels.length ? labels[i] : '',
          valueDisplay: '¥' + (v || 0).toFixed(0),
          pct: maxVal > 0 ? Math.round((v / maxVal) * 100) : 0,
          type,
        })
      }
      // 全部为 0 视为无效图表（后端兜底通常已置空，前端再兜底一次）
      return bars
    }

    function numOrNull(v) {
      const n = Number(v)
      return Number.isFinite(n) ? n : 0
    }

    function onInputConfirm() {
      sendText(inputText.value)
    }

    // ── 语音录制（两段式点击录音）──
    // 点一下 🎤 → 校验并申请 scope.record 权限 → 真正启动录音后再展示浮层
    // 浮层内「完成并识别」停止录音并上传转写；「取消」放弃录音并关闭浮层
    async function startVoice() {
      if (recording.value) return
      if (isLoggedOut()) {
        pushLoginGuide()
        scrollToBottom()
        return
      }

      const result = await startRecording({
        onTick: (sec) => {
          voiceSeconds.value = sec
        },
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
          if (uploadRes.ok) {
            const transcribed = (uploadRes.data && uploadRes.data.text) || ''
            if (!transcribed.trim()) {
              uni.showToast({ title: '未识别到语音内容', icon: 'none' })
              return
            }
            // 分步回显：先清晰展示识别出的文本（用户气泡），再触发记账解析
            messages.value.push({
              id: newId(),
              role: 'user',
              text: transcribed,
              voiceText: true,
              voiceDuration: rec.duration,
            })
            // 滚动到底部，确保用户看到识别结果
            scrollToBottom()
            // 再发送解析（若解析失败，弹窗展示具体中文错误）
            try {
              await sendText(transcribed)
            } catch (e) {
              uni.showModal({
                title: '记账解析失败',
                content: e.message || '未知错误',
                showCancel: false,
              })
            }
          } else {
            // 后端返回具体错误（含中文提示），直接弹窗
            uni.showModal({
              title: '语音识别失败',
              content: uploadRes.error || '未知错误',
              showCancel: false,
            })
          }
        },
      })
      // 只有真正启动成功才展示浮层
      if (result === 'started') {
        voiceSeconds.value = 0
        recording.value = true
      }
    }

    function finishRecording() {
      stopRecording('finish')
    }

    function cancelRecording() {
      stopRecording('cancel')
      recording.value = false
    }

    // ── 记账卡操作 ──
    function openEdit(m) {
      m.editing = true
      m.editForm = {
        amount: String(m.draft.amount || ''),
        catName: m.draft.category_name || '',
        acctName: m.draft.account_name || '',
        note: m.draft.note || '',
      }
    }

    function onCatPick(m, e) {
      const idx = Number(e.detail.value)
      m.editForm.catName = catNames.value[idx] || ''
    }
    function onAcctPick(m, e) {
      const idx = Number(e.detail.value)
      m.editForm.acctName = accountNames.value[idx] || ''
    }

    async function saveEdit(m) {
      const txId = m.draft.transaction_id
      if (!txId) return
      const cat = store.activeCategories.find((c) => c.name === m.editForm.catName)
      const acct = store.activeAccounts.find((a) => a.name === m.editForm.acctName)
      try {
        await store.updateTransaction(txId, {
          amount: Number(m.editForm.amount) || 0,
          category_id: cat ? cat.id : null,
          account_id: acct ? acct.id : null,
          note: m.editForm.note,
        })
        m.draft.amount = Number(m.editForm.amount) || 0
        m.draft.category_name = m.editForm.catName
        m.draft.account_name = m.editForm.acctName
        m.draft.note = m.editForm.note
        m.editing = false
        uni.showToast({ title: '已更新', icon: 'success' })
      } catch (e) {
        uni.showToast({ title: '更新失败', icon: 'none' })
      }
    }

    async function retractRecord(m) {
      const txId = m.draft.transaction_id
      if (!txId) return
      try {
        await store.deleteTransaction(txId)
        m.recalled = true
        uni.showToast({ title: '已撤回', icon: 'success' })
      } catch (e) {
        uni.showToast({ title: '撤回失败', icon: 'none' })
      }
    }

    function goBack() {
      uni.navigateBack()
    }

    // 获取 AI 状态（页面加载时；未登录直接跳过，绝不发 /api/ai/status）
    onMounted(async () => {
      if (authStore.isLoggedIn) {
        try {
          const res = await getAiStatus()
          if (res.ok) {
            const s = res.data || {}
            if (!s.ai_configured) {
              messages.value.push({
                id: newId(),
                role: 'ai',
                kind: 'text',
                text: 'AI 服务尚未配置，请管理员在后台配置 AI API Key 后再使用。',
              })
            }
          }
        } catch (e) {
          // 静默
        }
      } else {
        // 未登录：直接展示引导，不请求
        pushLoginGuide()
      }
      scrollToBottom()
    })

    return {
      authStore,
      themeStore,
      navMetrics,
      messages,
      inputText,
      loading,
      recording,
      voiceSeconds,
      scrollTop,
      scrollHeight,
      catNames,
      accountNames,
      miniChartHeight,
      examples: EXAMPLES,
      formatDuration,
      formatDate,
      goBack,
      sendText,
      onInputConfirm,
      startVoice,
      finishRecording,
      cancelRecording,
      openEdit,
      onCatPick,
      onAcctPick,
      saveEdit,
      retractRecord,
      goBack,
    }
  },
}
</script>

<style scoped>
.ai-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: var(--xzb-bg-page, #F7F8FA);
  overflow: hidden;
}

/* 顶部导航 */
.ai-nav {
  background: var(--xzb-nav-bg, #FFFFFF);
  flex-shrink: 0;
}
.ai-nav-row {
  display: flex;
  align-items: center;
  padding: 0 16px;
}
.ai-back {
  font-size: 18px;
  color: var(--xzb-text-primary, #111827);
  padding: 4px 8px;
  cursor: pointer;
}
.ai-title {
  flex: 1;
  text-align: center;
  font-size: 15px;
  font-weight: 700;
  color: var(--xzb-text-primary, #111827);
}
.ai-nav-spacer { flex-shrink: 0; }

/* 消息流 */
.ai-msg-scroll {
  flex: 1;
  background: var(--xzb-bg-page, #F7F8FA);
}

/* 欢迎卡 */
.ai-welcome {
  padding: 24px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 100%;
}
.ai-welcome-card {
  background: var(--xzb-bg-card, #FFFFFF);
  border: 1px solid var(--xzb-ai-banner-border, #BFDBFE);
  border-radius: var(--xzb-radius-card, 16px);
  box-shadow: var(--xzb-shadow-card, 0 4px 16px rgba(15, 23, 42, 0.04));
  padding: 24px 20px 20px;
  width: 100%;
  max-width: 360px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
}
/* 欢迎卡顶部 AI 徽标（大一号 ✦） */
.ai-welcome-avatar {
  width: 44px; height: 44px;
  border-radius: 50%;
  background: var(--xzb-primary-bg, #EFF6FF);
  border: 1px solid var(--xzb-ai-banner-border, #BFDBFE);
  color: var(--xzb-primary-soft-text, #2563EB);
  display: flex; align-items: center; justify-content: center;
  font-size: 20px; font-weight: 700;
  margin-bottom: 4px;
}
.ai-welcome-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--xzb-text-primary, #111827);
}
.ai-welcome-desc {
  font-size: 12px;
  color: var(--xzb-text-secondary, #6B7280);
  text-align: center;
}
.ai-examples {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
  margin-top: 6px;
}
.ai-example-chip {
  background: var(--xzb-primary-bg, #EFF6FF);
  border: 1px solid var(--xzb-ai-banner-border, #BFDBFE);
  border-radius: 16px;
  padding: 6px 12px;
  font-size: 12px;
  color: var(--xzb-primary-soft-text, #2563EB);
  cursor: pointer;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 消息列表 */
.ai-msg-list {
  padding: 12px 16px 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ai-msg-row { display: flex; flex-direction: column; }
.ai-msg-row.user { align-items: flex-end; }
.ai-msg-row.ai { align-items: flex-start; }

/* 左侧 AI / 右侧 用户 头像锚点（纯 CSS 字符实现，零图片） */
.ai-msg-flex {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
}
.ai-avatar {
  width: 28px; height: 28px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--xzb-primary-bg, #EFF6FF);
  border: 1px solid var(--xzb-ai-banner-border, #BFDBFE);
  color: var(--xzb-primary-soft-text, #2563EB);
  display: flex; align-items: center; justify-content: center;
  font-size: 14px; font-weight: 700;
  margin-top: 2px;
}
/* 用户头像：主色实底 + 白字（与 AI 浅蓝底形成左右视觉配对） */
.ai-avatar-user {
  background: var(--xzb-bubble-user-bg, #2563EB);
  border-color: var(--xzb-bubble-user-bg, #2563EB);
  color: var(--xzb-bubble-user-text, #FFFFFF);
}
.ai-msg-row.user .ai-avatar-user { margin-left: auto; margin-right: 0; }
/* 用户侧：头像在右（flex 容器 row-reverse 实现，气泡保持左对齐 max-width 85%） */
.ai-msg-row.user .ai-msg-flex {
  flex-direction: row-reverse;
}

/* 用户气泡 */
.ai-bubble-user {
  background: var(--xzb-bubble-user-bg, #2563EB);
  color: var(--xzb-bubble-user-text, #FFFFFF);
  border-radius: 16px 4px 16px 16px;
  padding: 10px 14px;
  max-width: 85%;
}
.ai-voice-meta {
  margin-bottom: 4px;
}
.ai-voice-tag {
  font-size: 10px;
  opacity: 0.75;
}
.ai-bubble-user-text {
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

/* AI 气泡 */
.ai-bubble-ai {
  background: var(--xzb-bubble-ai-bg, #F7F8FA);
  color: var(--xzb-bubble-ai-text, #111827);
  border-radius: 4px 16px 16px 16px;
  padding: 10px 14px;
  max-width: 85%;
  border: 1px solid var(--xzb-border, #EAEDF2);
}
.ai-typing { opacity: 0.6; font-size: 12px; }
.ai-bubble-ai-text {
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

/* 记账确认卡 */
.ai-card-record {
  background: var(--xzb-bg-card, #FFFFFF);
  border: 1px solid var(--xzb-border, #F0F2F5);
  border-radius: var(--xzb-radius-card, 16px);
  box-shadow: var(--xzb-shadow-card, 0 4px 16px rgba(15, 23, 42, 0.04));
  padding: 12px;
  width: 100%;
  max-width: 360px;
  position: relative;
  flex: 1;
  min-width: 0;
}
.ai-card-record.is-recalled {
  opacity: 0.5;
  border-color: #D1D5DB;
}
.ai-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}
.ai-card-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--xzb-text-primary, #111827);
}
.ai-recalled-tag {
  font-size: 10px;
  color: #9CA3AF;
  background: #F3F4F6;
  padding: 2px 6px;
  border-radius: 4px;
}
.ai-card-body {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.ai-card-amount {
  font-size: 20px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.ai-card-amount.expense { color: var(--xzb-expense-text, #EF4444); }
.ai-card-amount.income { color: var(--xzb-income-text, #10B981); }
.ai-card-cat {
  font-size: 11px;
  color: var(--xzb-text-secondary, #6B7280);
  background: var(--xzb-bg-subtle, #F7F8FA);
  padding: 2px 8px;
  border-radius: 10px;
}
.ai-card-account {
  font-size: 11px;
  color: var(--xzb-text-secondary, #6B7280);
}
.ai-card-date {
  font-size: 11px;
  color: var(--xzb-text-muted, #9CA3AF);
}
.ai-card-note {
  width: 100%;
  font-size: 11px;
  color: var(--xzb-text-secondary, #6B7280);
}
.ai-card-actions {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
.ai-btn-edit, .ai-btn-retract {
  flex: 1;
  text-align: center;
  padding: 8px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
.ai-btn-edit {
  background: var(--xzb-primary, #2563EB);
  color: var(--xzb-primary-text, #FFFFFF);
}
.ai-btn-retract {
  background: var(--xzb-bg-subtle, #F7F8FA);
  color: var(--xzb-text-secondary, #6B7280);
  border: 1px solid var(--xzb-border, #EAEDF2);
}

/* 编辑弹层 */
.ai-edit-overlay {
  position: fixed;
  inset: 0;
  z-index: 500;
  background: rgba(17, 24, 39, 0.35);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.ai-edit-sheet {
  width: 100%;
  max-width: 420px;
  background: var(--xzb-bg-card, #FFFFFF);
  border-radius: 16px 16px 0 0;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ai-edit-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--xzb-text-primary, #111827);
}
.ai-edit-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ai-edit-label {
  font-size: 12px;
  color: var(--xzb-text-secondary, #6B7280);
  width: 36px;
  flex-shrink: 0;
}
.ai-edit-input {
  flex: 1;
  font-size: 13px;
  color: var(--xzb-text-primary, #111827);
  background: var(--xzb-bg-subtle, #F7F8FA);
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--xzb-border, #EAEDF2);
}
.picker-trigger {
  cursor: pointer;
}
.ai-edit-actions {
  display: flex;
  gap: 10px;
  margin-top: 6px;
}
.ai-edit-cancel, .ai-edit-save {
  flex: 1;
  text-align: center;
  padding: 10px;
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
.ai-edit-cancel {
  background: var(--xzb-bg-subtle, #F7F8FA);
  color: var(--xzb-text-secondary, #6B7280);
}
.ai-edit-save {
  background: var(--xzb-primary, #2563EB);
  color: var(--xzb-primary-text, #FFFFFF);
}

/* 未登录引导卡 */
.ai-login-card {
  background: var(--xzb-bg-card, #FFFFFF);
  border: 1px solid var(--xzb-ai-banner-border, #BFDBFE);
  border-radius: var(--xzb-radius-card, 16px);
  padding: 14px;
  width: 100%;
  max-width: 360px;
  flex: 1;
  min-width: 0;
}
.ai-login-card-text {
  font-size: 13px;
  color: var(--xzb-text-secondary, #6B7280);
  line-height: 1.5;
  display: block;
  margin-bottom: 10px;
}
.ai-login-card-actions {
  display: flex;
}
.ai-login-back-btn, .ai-login-back {
  background: var(--xzb-primary, #2563EB);
  color: var(--xzb-primary-text, #FFFFFF);
  font-size: 13px;
  font-weight: 600;
  padding: 8px 16px;
  border-radius: 20px;
  cursor: pointer;
  text-align: center;
}
.ai-login-back {
  flex: 1;
  background: var(--xzb-bg-subtle, #F7F8FA);
  color: var(--xzb-text-secondary, #6B7280);
  border: 1px solid var(--xzb-border, #EAEDF2);
}

/* 迷你柱状图卡：浅蓝微渐变底 + 左侧主色强调竖条（与文字气泡明确区分层级） */
.ai-card-chart {
  background: linear-gradient(180deg, var(--xzb-primary-bg, #EFF6FF) 0%, var(--xzb-bg-card, #FFFFFF) 60%);
  border: 1px solid var(--xzb-ai-banner-border, #BFDBFE);
  border-left: 3px solid var(--xzb-primary, #2563EB);
  border-radius: var(--xzb-radius-card, 16px);
  box-shadow: var(--xzb-shadow-card, 0 4px 16px rgba(15, 23, 42, 0.04));
  padding: 14px;
  width: 100%;
  max-width: 360px;
}
.ai-card-chart-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--xzb-text-primary, #111827);
  display: block;
  margin-bottom: 10px;
}
.ai-chart-empty {
  font-size: 12px;
  color: var(--xzb-text-muted, #9CA3AF);
  padding: 12px 0;
}
.ai-mini-chart {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 80px;
  padding-bottom: 4px;
}
.ai-mini-bar-wrap {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  min-width: 0;
}
.ai-mini-bar-area {
  width: 100%;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  position: relative;
}
.ai-mini-bar {
  width: 14px;
  border-radius: 3px 3px 0 0;
  min-height: 2px;
}
.ai-mini-bar.expense { background: var(--xzb-expense-text, #EF4444); }
.ai-mini-bar.income { background: var(--xzb-income-text, #10B981); }
.ai-mini-bar-label {
  font-size: 9px;
  color: var(--xzb-text-muted, #9CA3AF);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}
.ai-mini-bar-value {
  font-size: 9px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--xzb-text-primary, #111827);
}
.ai-msg-bottom-anchor { height: 4px; }

/* 底部输入栏 */
.ai-input-bar {
  flex-shrink: 0;
  background: var(--xzb-nav-bg, #FFFFFF);
  border-top: 1px solid var(--xzb-border, #EAEDF2);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  padding-bottom: calc(10px + env(safe-area-inset-bottom, 0px));
}
.ai-voice-btn {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--xzb-voice-btn-bg, #2563EB);
  color: var(--xzb-primary-text, #FFFFFF);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  flex-shrink: 0;
  cursor: pointer;
  box-shadow: var(--xzb-fab-shadow, 0 4px 14px rgba(37, 99, 235, 0.35));
}
.ai-text-wrap {
  flex: 1;
  min-width: 0;
}
.ai-text-input {
  width: 100%;
  height: 40px;
  background: var(--xzb-bg-subtle, #F7F8FA);
  border: 1px solid var(--xzb-border, #EAEDF2);
  border-radius: 20px;
  padding: 0 14px;
  font-size: 13px;
  color: var(--xzb-text-primary, #111827);
  box-sizing: border-box;
}
.ai-send-btn {
  flex-shrink: 0;
  padding: 8px 16px;
  background: var(--xzb-primary, #2563EB);
  color: var(--xzb-primary-text, #FFFFFF);
  font-size: 13px;
  font-weight: 600;
  border-radius: 20px;
  cursor: pointer;
}
.ai-send-btn.disabled {
  opacity: 0.4;
  pointer-events: none;
}

/* 录音计时浮层（两段式：显式完成/取消按钮，浮层不整片吞点击；呼吸脉冲圆点 + 醒目计时数字） */
.ai-voice-overlay {
  position: fixed;
  inset: 0;
  z-index: 600;
  background: rgba(17, 24, 39, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
}
.ai-voice-float {
  background: var(--xzb-bg-card, #FFFFFF);
  border-radius: 20px;
  padding: 22px 28px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.2);
  min-width: 240px;
}
/* 呼吸脉冲圆点（纯 CSS keyframes，零图片） */
.ai-voice-pulse {
  width: 12px; height: 12px;
  border-radius: 50%;
  background: var(--xzb-expense-text, #EF4444);
  box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.45);
  animation: ai-voice-pulse 1.6s ease-out infinite;
}
@keyframes ai-voice-pulse {
  0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.45); }
  70% { box-shadow: 0 0 0 12px rgba(239, 68, 68, 0); }
  100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
}
.ai-voice-sec {
  font-size: 36px;
  font-weight: 700;
  color: var(--xzb-expense-text, #EF4444);
  font-variant-numeric: tabular-nums;
  letter-spacing: 1px;
  line-height: 1;
}
.ai-voice-hint {
  font-size: 11px;
  color: var(--xzb-text-secondary, #6B7280);
}
.ai-voice-actions {
  display: flex;
  gap: 10px;
  width: 100%;
  margin-top: 6px;
}
.ai-voice-cancel, .ai-voice-finish {
  flex: 1;
  text-align: center;
  padding: 10px;
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
.ai-voice-cancel {
  background: var(--xzb-bg-subtle, #F7F8FA);
  color: var(--xzb-text-secondary, #6B7280);
  border: 1px solid var(--xzb-border, #EAEDF2);
}
.ai-voice-finish {
  background: var(--xzb-primary, #2563EB);
  color: var(--xzb-primary-text, #FFFFFF);
}
.ai-voice-btn.is-recording {
  background: var(--xzb-expense-text, #EF4444);
}
</style>
