<!-- 工具分包：XLSX 账单导入（主包零 xlsx 依赖，按需加载本分包才引 SheetJS，保主包 < 2MB） -->
<template>
  <view class="page" :class="themeStore.themeClass">
    <text class="page-title">账单表格导入</text>
    <text class="page-sub">从微信聊天里选择 .csv 账单文件（支付宝/银行 App 内可一键导出 CSV）</text>

    <view class="card">
      <view class="pick-btn" @click="pickFile">
        <text class="pick-btn-plus">＋</text>
        <text>选择 CSV 文件</text>
      </view>
      <text class="hint">主包零 xlsx 依赖（体积红线）。仅支持 CSV 格式；银行/支付宝 App 内可一键导出 CSV 账单，发到微信聊天后从此处选择导入。</text>

      <view v-if="parsing" class="spin"><text>解析中…</text></view>
      <view v-if="error" class="err"><text>{{ error }}</text></view>
      <view v-if="summaryText" class="ok"><text>{{ summaryText }}</text></view>
    </view>
  </view>
</template>

<script>
import { ref } from 'vue'
import { useLedgerStore } from '../store/ledger.js'
import { useThemeStore } from '../store/theme.js'
import { parseAlipayCsv } from '../utils/alipayParser.js'

export default {
  name: 'XlsxImport',
  setup() {
    const store = useLedgerStore()
    const themeStore = useThemeStore()
    const parsing = ref(false)
    const error = ref('')
    const summaryText = ref('')

    function pickFile() {
      if (!wx.chooseMessageFile) {
        uni.showToast({ title: '当前环境不支持从聊天选文件', icon: 'none' })
        return
      }
      wx.chooseMessageFile({
        count: 1,
        type: 'file',
        extension: ['xlsx', 'xls'],
        success: (res) => {
          const file = res && res.tempFiles && res.tempFiles[0]
          if (!file) return
          readFile(file)
        },
        fail: () => {},
      })
    }

    async function readFile(file) {
      parsing.value = true
      error.value = ''
      summaryText.value = ''
      try {
        const fso = wx.getFileSystemManager()
        const buf = await new Promise((resolve, reject) => {
          fso.readFile(file.path, (err, data) => (err ? reject(err) : resolve(data)))
        })
        // CSV 解析（主包零 xlsx 依赖；银行/支付宝 App 内可一键导出 CSV）
        const ctx = {
          ledgerId: store.activeLedgerId,
          categories: store.activeCategories,
          accounts: store.activeAccounts,
          transactions: store.transactions,
          matchPayMethod: true,
          defaultAccountId: null,
        }
        const res = await parseAlipayCsv(buf, ctx)
        if (!res.ok) {
          error.value = res.error || '解析失败'
          return
        }
        for (const rec of res.records) {
          rec.ledger_id = store.activeLedgerId
          rec.affects_account = false
        }
        await store.bulkCreateTransactions(res.records)
        summaryText.value = '成功导入 ' + res.records.length + ' 笔（跳过 ' +
          (res.summary ? res.summary.skippedNeutral + res.summary.skippedStatus : 0) + ' 笔）'
        uni.showToast({ title: summaryText.value, icon: 'success' })
      } catch (e) {
        error.value = '解析失败：' + (e && e.message ? e.message : String(e))
      } finally {
        parsing.value = false
      }
    }

    return { parsing, error, summaryText, pickFile, themeStore }
  },
}
</script>

<style scoped>
.page { padding: 16px; background: var(--xzb-bg-page); min-height: 100vh; }
.page-title { display: block; font-size: 18px; font-weight: 700; color: var(--xzb-text-primary); margin-bottom: 4px; }
.page-sub { display: block; font-size: 12px; color: var(--xzb-text-muted); margin-bottom: 12px; }
.card { background: var(--xzb-bg-card); border: 1px solid var(--xzb-border); border-radius: var(--xzb-radius-card); box-shadow: var(--xzb-shadow-card); padding: 14px; }
.pick-btn { display: flex; align-items: center; justify-content: center; gap: 6px; padding: 14px; background: var(--xzb-primary); color: var(--xzb-primary-text); border-radius: var(--xzb-radius-card); font-size: 14px; font-weight: 600; }
.pick-btn:active { filter: brightness(0.92); }
.pick-btn-plus { font-size: 18px; }
.hint { font-size: 11px; color: var(--xzb-text-muted); margin-top: 10px; line-height: 1.5; }
.spin { font-size: 13px; color: var(--xzb-primary); margin-top: 10px; }
.err { font-size: 12px; color: var(--xzb-expense-card-text, #EF4444); background: var(--xzb-expense-card-bg); padding: 8px 10px; border-radius: var(--xzb-radius-btn); margin-top: 10px; }
.ok { font-size: 12px; color: var(--xzb-income-card-text, #10B981); background: var(--xzb-income-card-bg); padding: 8px 10px; border-radius: var(--xzb-radius-btn); margin-top: 10px; }
</style>