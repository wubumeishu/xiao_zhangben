<!-- 支付宝 CSV 账单一键导入：选文件 -> 预览配置 -> 一键导入（浅色极简） -->
<template>
  <view class="bi-backdrop" @click="close">
    <view class="bi-sheet" @click.stop>
      <view class="bi-head">
        <text class="bi-title">导入外部账单</text>
        <view class="bi-close" @click="close"><text>✕</text></view>
      </view>

      <!-- Step 1：选文件 -->
      <view v-if="step === 1" class="bi-step">
        <!-- 选文件区（小程序：从微信聊天里选 .csv 账单文件） -->
        <view class="bi-drop" @click="pickFile">
          <text class="bi-drop-icon">📄</text>
          <text class="bi-drop-text">从微信聊天里选择账单文件（CSV）</text>
          <text class="bi-drop-hint">支持 GBK / GB18030 / UTF-8 编码 · 先在支付宝/微信 App 内导出 CSV 账单</text>
        </view>
        <view class="bi-actions-row">
          <view class="bi-btn bi-btn-primary" @click="pickFile"><text>选择 CSV 文件</text></view>
          <view class="bi-btn bi-btn-ghost" @click="openXlsxTool"><text>XLSX 表格导入</text></view>
        </view>
        <view v-if="parseError" class="bi-err"><text>{{ parseError }}</text></view>
        <view v-if="parsing" class="bi-spin"><text>解析中…</text></view>
      </view>

      <!-- Step 2：预览与配置 -->
      <view v-else class="bi-step">
        <!-- 摘要 -->
        <view class="bi-summary">
          <view class="bi-sum-card">
            <text class="bi-sum-num">{{ s.importableExpense + s.importableIncome }}</text>
            <text class="bi-sum-label">可导入笔数</text>
          </view>
          <view class="bi-sum-card">
            <text class="bi-sum-num exp">¥{{ fmt(s.expenseAmount) }}</text>
            <text class="bi-sum-label">支出（{{ s.importableExpense }} 笔）</text>
          </view>
          <view class="bi-sum-card">
            <text class="bi-sum-num inc">¥{{ fmt(s.incomeAmount) }}</text>
            <text class="bi-sum-label">收入（{{ s.importableIncome }} 笔）</text>
          </view>
          <view class="bi-sum-card">
            <text class="bi-sum-num warn">{{ s.skippedNeutral + s.skippedStatus + s.duplicates }}</text>
            <text class="bi-sum-label">已跳过（不计收支 {{ s.skippedNeutral }} / 未成交 {{ s.skippedStatus }} / 重复 {{ s.duplicates }}）</text>
          </view>
        </view>

        <!-- 设置 -->
        <view class="bi-settings">
          <view class="bi-set-row">
            <text class="bi-set-label">目标账本</text>
            <picker :range="ledgerNames" @change="onLedgerPick">
              <view class="bi-pick"><text>{{ ledgerName }}</text><text class="bi-pick-arrow">▾</text></view>
            </picker>
          </view>
          <view class="bi-set-row">
            <text class="bi-set-label">默认账户</text>
            <picker :range="accountNames" @change="onAccountPick">
              <view class="bi-pick"><text>{{ defaultAccountName || '请选择' }}</text><text class="bi-pick-arrow">▾</text></view>
            </picker>
          </view>
          <view class="bi-check" @click="cfg.matchPayMethod = !cfg.matchPayMethod">
            <view class="bi-cbx" :class="{ 'is-on': cfg.matchPayMethod }">{{ cfg.matchPayMethod ? '✓' : '' }}</view>
            <text>按付款方式自动匹配同名账户</text>
          </view>
          <view class="bi-checks">
            <view class="bi-check" @click="cfg.importExpense = !cfg.importExpense">
              <view class="bi-cbx" :class="{ 'is-on': cfg.importExpense }">{{ cfg.importExpense ? '✓' : '' }}</view>
              <text>导入支出</text>
            </view>
            <view class="bi-check" @click="cfg.importIncome = !cfg.importIncome">
              <view class="bi-cbx" :class="{ 'is-on': cfg.importIncome }">{{ cfg.importIncome ? '✓' : '' }}</view>
              <text>导入收入</text>
            </view>
            <view class="bi-check" @click="cfg.skipDup = !cfg.skipDup">
              <view class="bi-cbx" :class="{ 'is-on': cfg.skipDup }">{{ cfg.skipDup ? '✓' : '' }}</view>
              <text>自动跳过重复账单</text>
            </view>
            <view class="bi-check" @click="cfg.affectsBalance = !cfg.affectsBalance">
              <view class="bi-cbx" :class="{ 'is-on': cfg.affectsBalance }">{{ cfg.affectsBalance ? '✓' : '' }}</view>
              <text>同步影响账户余额</text>
            </view>
          </view>
          <text class="bi-hint">提示：导入历史账单建议关闭「同步影响账户余额」，以免冲乱当前余额。</text>
        </view>

        <!-- 预览列表（前 20 条） -->
        <view class="bi-preview">
          <text class="bi-preview-title">待导入预览（前 {{ preview.length }} 条 / 共 {{ toImport.length }} 笔）</text>
          <scroll-view class="bi-preview-list" scroll-y>
            <view v-for="r in preview" :key="r.id" class="bi-pv-item">
              <text class="bi-pv-time">{{ timeLabel(r) }}</text>
              <text class="bi-pv-cat">{{ catLabel(r) }}</text>
              <text class="bi-pv-note">{{ r.note || '—' }}</text>
              <text class="bi-pv-amt" :class="r.type">{{ r.type === 'income' ? '+' : '-' }}¥{{ fmt(r.amount) }}</text>
              <text v-if="r._alipay && r._alipay.isDuplicate" class="bi-pv-dup">重复</text>
            </view>
            <view v-if="preview.length === 0" class="bi-pv-empty"><text>没有符合筛选条件的记录</text></view>
          </scroll-view>
        </view>

        <!-- 操作 -->
        <view class="bi-actions">
          <view class="bi-btn bi-btn-ghost" @click="reparse"><text>重新选择</text></view>
          <view class="bi-btn bi-btn-primary" @click="doImport"><text>确认导入 {{ toImport.length }} 笔</text></view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed, watch, onMounted } from 'vue'
import { useLedgerStore } from '../store/ledger.js'
import { parseAlipayCsv } from '../utils/alipayParser.js'
import { uuid, syncMeta } from '../db/schema.js'
import { db } from '../db/index.js'

export default {
  name: 'BillImportModal',
  props: {
    open: { type: Boolean, default: false },
  },
  emits: ['close', 'imported'],
  setup(props, { emit }) {
    const store = useLedgerStore()

    const step = ref(1)
    const parsing = ref(false)
    const parseError = ref('')
    const fileInput = ref(null)
    onMounted(() => {
      console.log('[小账本] BillImportModal 已挂载')
    })
    const records = ref([])
    const summary = ref(null)

    const cfg = ref({
      importExpense: true,
      importIncome: true,
      skipDup: true,
      affectsBalance: false,
      matchPayMethod: false,
    })

    // ---- 目标账本 / 账户 ----
    const ledgers = computed(() => store.ledgers.filter((l) => l.deleted_at == null))
    const ledgerNames = computed(() => ledgers.value.map((l) => l.name))
    const ledgerIdx = ref(0)
    const ledgerName = computed(() => (ledgers.value[ledgerIdx.value] || {}).name || '')

    // 目标账本（随「目标账本」切换联动：账户下拉只显示该账本下的账户）
    const targetLedger = computed(() => ledgers.value[ledgerIdx.value] || {})
    // 目标账本下的账户（切账本时自动重算重复指纹 + 账户列表）
    const targetAccounts = computed(() =>
      store.accounts.filter((a) => a.ledger_id === targetLedger.value.id && a.deleted_at == null)
    )
    const accountNames = computed(() => targetAccounts.value.map((a) => a.name))
    const accountIdx = ref(0)
    const defaultAccountName = computed(() => (targetAccounts.value[accountIdx.value] || {}).name || '')
    // 切换目标账本时，账户下拉重定位到该账本下的账户（优先「支付宝」）
    const targetLedgerId = computed(() => targetLedger.value.id || '')
    watch(targetLedgerId, () => {
      const alipay = targetAccounts.value.findIndex((a) => a.name === '支付宝')
      accountIdx.value = alipay >= 0 ? alipay : 0
    })

    function resetDefaults() {
      // 默认账本 = 当前激活
      ledgerIdx.value = Math.max(0, ledgers.value.findIndex((l) => l.id === store.activeLedgerId))
      const alipay = targetAccounts.value.findIndex((a) => a.name === '支付宝')
      accountIdx.value = alipay >= 0 ? alipay : 0
    }

    function onLedgerPick(e) { ledgerIdx.value = e.detail.value }
    function onAccountPick(e) { accountIdx.value = e.detail.value }

    // ---- 待导入集合（按筛选 + 跳过重复 + 影响余额开关）----
    const toImport = computed(() => {
      return (records.value || []).filter((r) => {
        if (r.type === 'expense' && !cfg.value.importExpense) return false
        if (r.type === 'income' && !cfg.value.importIncome) return false
        if (cfg.value.skipDup && r._alipay && r._alipay.isDuplicate) return false
        return true
      })
    })
    const preview = computed(() => toImport.value.slice(0, 20))
    const s = computed(() => summary.value || { importableExpense: 0, importableIncome: 0, expenseAmount: 0, incomeAmount: 0, skippedNeutral: 0, skippedStatus: 0, duplicates: 0 })

    // ---- 打开时重置 ----
    watch(() => props.open, (v) => {
      if (v) {
        step.value = 1
        records.value = []
        summary.value = null
        parseError.value = ''
        cfg.value = { importExpense: true, importIncome: true, skipDup: true, affectsBalance: false, matchPayMethod: false }
        resetDefaults()
      }
    })

    // ---- 文件解析 ----
    const hover = ref(false)
    // 原生 JS 注入 file input（不依赖 uni-app <input> 渲染，避免被包成 uni-input 丢 type）
    // 文件选择（Phase 5B）：主包零 xlsx 依赖，仅支持 CSV（支付宝/微信导出的 CSV 账单）；
    // XLSX 导入放在「工具」分包按需引入。这里走 wx.chooseMessageFile 选聊天里的 .csv
    function pickFile() {
      if (!wx.chooseMessageFile) {
        uni.showToast({ title: '当前环境不支持从聊天选文件', icon: 'none' })
        return
      }
      wx.chooseMessageFile({
        count: 1,
        type: 'file',
        extension: ['csv'],
        success: (res) => {
          const file = res && res.tempFiles && res.tempFiles[0]
          if (!file) return
          // 小程序端文件对象：{ path, name, size }，读取为 ArrayBuffer
          const fso2 = wx.getFileSystemManager()
          fso2.readFile(file.path, (err, buf) => {
            if (err || !buf) { uni.showToast({ title: '文件读取失败', icon: 'none' }); return }
            handleFile({ name: file.name, arrayBuffer: () => Promise.resolve(buf) })
          })
        },
        fail: () => { /* 用户取消 */ },
      })
    }
    function onDrop() {
      hover.value = false
      // 小程序端无拖拽交互，模板不绑定 @drop，保留空实现兜底
    }

    // XLSX 表格导入：跳到「工具」分包页（主包零 xlsx 依赖，分包内才引 SheetJS）
    function openXlsxTool() {
      uni.navigateTo({ url: '/pages-tools/xlsx-import' })
    }
    async function handleFile(f) {
      parsing.value = true
      parseError.value = ''
      try {
        const name = (f.name || '').toLowerCase()
        // 主包零 xlsx 依赖：遇到 xlsx/xls 提示去工具分包（5B）
        if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
          parseError.value = '主包暂不支持 XLSX 二进制解析，请导出 CSV 账单（支付宝/微信 App 内可一键导出 CSV），或将 XLSX 转成 CSV 后导入。'
          step.value = 1
          return
        }
        const ctx = {
          ledgerId: store.activeLedgerId,
          categories: store.categories.filter((c) => c.ledger_id === targetLedgerId.value && c.deleted_at == null),
          accounts: targetAccounts.value,
          transactions: store.transactions,
          matchPayMethod: true,
          defaultAccountId: defaultAccountName.value ? targetAccounts.value.find((a) => a.name === defaultAccountName.value)?.id : null,
        }
        // CSV：UTF-8 / GB18030 自动解码（alipayParser 内部处理）
        const buf = await f.arrayBuffer()
        const res = await parseAlipayCsv(buf, ctx)
        if (!res.ok) {
          parseError.value = res.error || '解析失败'
          step.value = 1
          return
        }
        records.value = res.records
        summary.value = res.summary
        step.value = 2
        resetDefaults()
      } catch (err) {
        parseError.value = '解析失败：' + (err && err.message ? err.message : String(err))
      } finally {
        parsing.value = false
      }
    }

    function reparse() {
      step.value = 1
      records.value = []
      summary.value = null
      parseError.value = ''
    }

    // ---- 导入 ----
    async function doImport() {
      const targetId = targetLedgerId.value
      if (!targetId) { uni.showToast({ title: '请选择目标账本', icon: 'none' }); return }
      // 导入前自动补建目标账本缺失的分类（按 type+mappedCategoryName 去重，保证 100% 有分类）
      await ensureCategoriesFor(targetId)
      const items = toImport.value.map((r) => {
        const rest = { ...r }
        // 剔除解析附加/映射字段，避免写入本地 db
        delete rest._alipay
        delete rest.mappedCategoryName
        rest.ledger_id = targetId
        // 分类：解析时若目标账本已有该分类则用其 id，否则指向 ensure 后新建的 id
        rest.category_id = resolveCategoryId(r)
        // 账户：解析时按付款方式匹配的是「全量账户」，这里校正到目标账本下（匹配不到用默认账户）
        rest.account_id = targetAccounts.value.find((a) => a.id === r.account_id)?.id
          || (accountIdx.value >= 0 ? targetAccounts.value[accountIdx.value].id : null)
        rest.affects_account = cfg.value.affectsBalance
        return rest
      })
      if (items.length === 0) {
        uni.showToast({ title: '没有可导入的账单', icon: 'none' })
        return
      }
      const skipped = (summary.value ? summary.value.skippedNeutral + summary.value.skippedStatus : 0)
      await store.bulkCreateTransactions(items)
      uni.showToast({
        title: '成功导入 ' + items.length + ' 笔（跳过 ' + skipped + ' 笔）',
        icon: 'success',
      })
      emit('imported', items.length)
      emit('close')
    }

    // 目标账本缺失的 (type, mappedCategoryName) 分类自动补建，返回 name->id 映射
    async function ensureCategoriesFor(ledgerId) {
      const want = new Set()
      for (const r of toImport.value) {
        const nm = r.mappedCategoryName
        if (nm) want.add(r.type + ':' + nm)
      }
      const have = new Map(store.categories
        .filter((c) => c.ledger_id === ledgerId && c.deleted_at == null)
        .map((c) => [c.type + ':' + c.name, c.id]))
      const ICONS = {
        '餐饮': '🍚', '交通': '🚌', '购物': '🛍', '娱乐': '🎮', '医疗': '💊',
        '居住': '🏠', '通讯': '📱', '人情': '🎁', '其他支出': '•',
        '工资': '💵', '奖金': '🏆', '理财': '📈', '兼职': '🧑‍💻',
        '报销': '🧾', '退款': '↩️', '其他收入': '•',
      }
      const COLORS = { expense: '#EF4444', income: '#10B981' }
      let created = 0
      for (const key of want) {
        if (have.has(key)) continue
        const [type, name] = key.split(':')
        const row = {
          id: uuid(),
          ledger_id: ledgerId,
          name,
          type,
          icon: ICONS[name] || '•',
          color: COLORS[type] || '#9CA3AF',
          sort_order: 99,
          ...syncMeta(),
          base_version: 0,
          sync_status: 'dirty',
        }
        await db.put('categories', row)
        store.categories.push(row)
        have.set(key, row.id)
        created++
      }
      if (created > 0) store.syncTick += 1
      return created
    }
    // 取某条记录在目标账本下的分类 id（已有则原 id，ensure 后映射）
    const catIdCache = ref({})
    function resolveCategoryId(r) {
      const nm = r.mappedCategoryName
      if (!nm) return r.category_id || null
      const key = r.type + ':' + nm
      if (catIdCache.value[key]) return catIdCache.value[key]
      const hit = store.categories.find((c) => c.ledger_id === targetLedgerId.value && c.name === nm && c.type === r.type && c.deleted_at == null)
      catIdCache.value[key] = hit ? hit.id : null
      return catIdCache.value[key]
    }

    function close() { emit('close') }

    // ---- 展示辅助 ----
    function fmt(v) { const n = Number(v) || 0; return n.toFixed(2) }
    function catLabel(r) {
      const c = store.categories.find((x) => x.id === r.category_id)
      return c ? c.name : (r._alipay && r._alipay.catName ? r._alipay.catName : '未分类')
    }
    function timeLabel(r) {
      // occurred_at 'YYYY-MM-DDTHH:mm:ss'
      const s = String(r.occurred_at || '')
      return s.slice(5, 16).replace('T', ' ')
    }

    return {
      step, parsing, parseError, hover, fileInput, records, summary, cfg, s,
      ledgers, ledgerNames, ledgerName, ledgerIdx, onLedgerPick,
      targetAccounts, accountNames, defaultAccountName, accountIdx, onAccountPick,
      toImport, preview,
      pickFile, onDrop, openXlsxTool, reparse, doImport, close,
      fmt, catLabel, timeLabel,
    }
  },
}
</script>

<style scoped>
.bi-backdrop {
  position: fixed; inset: 0; z-index: 400;
  background: rgba(17,24,39,0.35);
  display: flex; align-items: flex-end; justify-content: center;
  padding: 0 12px; /* 左右留边，弹层不再贴屏幕边 */
}
.bi-sheet {
  width: 100%; max-width: 460px;
  background: var(--xzb-bg-card); border-radius: 16px 16px 0 0;
  padding: 14px; max-height: 88vh; overflow-y: auto;
  display: flex; flex-direction: column; gap: 12px;
  box-sizing: border-box;
}
.is-desktop .bi-backdrop { align-items: center; padding: 24px; }
.is-desktop .bi-sheet { border-radius: 14px; max-width: 520px; }
.bi-head { display: flex; align-items: center; justify-content: space-between; }
.bi-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.bi-close {
  width: 28px; height: 28px; border-radius: 8px; background: var(--xzb-bg-page); color: var(--xzb-text-secondary);
  display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 12px;
}
.bi-step { display: flex; flex-direction: column; gap: 12px; }

/* 选文件：样式化卡片（@click 走原生 JS 注入 input 触发系统选择器；拖拽走原生 drop） */
.bi-drop {
  position: relative;
  border: 1.5px dashed var(--xzb-ai-banner-border);
  border-radius: 12px;
  background: #F5F9FF;
  padding: 22px 16px;
  text-align: center;
  cursor: pointer;
  display: flex; flex-direction: column; gap: 6px; align-items: center;
}
.bi-drop.is-hover { background: var(--xzb-primary-bg); border-color: var(--xzb-primary); }
.bi-drop:active { background: var(--xzb-primary-bg); }
.bi-drop-icon { font-size: 26px; }
.bi-drop-text { font-size: 13px; color: var(--xzb-text-primary); font-weight: 600; }
.bi-drop-hint { font-size: 11px; color: var(--xzb-text-muted); }
.bi-actions-row { display: flex; gap: 8px; }
.bi-err { font-size: 12px; color: var(--xzb-expense-card-text, #EF4444); background: var(--xzb-expense-card-bg); padding: 8px 10px; border-radius: 8px; }
.bi-spin { font-size: 13px; color: var(--xzb-primary); padding: 8px 0; }

/* 摘要 */
.bi-summary { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
.bi-sum-card {
  background: var(--xzb-bg-page); border: 1px solid var(--xzb-border); border-radius: 10px;
  padding: 10px; display: flex; flex-direction: column; gap: 2px;
}
.bi-sum-num { font-size: 20px; font-weight: 700; color: var(--xzb-text-primary); font-variant-numeric: tabular-nums; }
.bi-sum-num.exp { color: var(--xzb-expense-text, #EF4444); }
.bi-sum-num.inc { color: var(--xzb-income-text, #10B981); }
.bi-sum-num.warn { color: #F59E0B; }
.bi-sum-label { font-size: 11px; color: var(--xzb-text-secondary); }

/* 设置 */
.bi-settings { display: flex; flex-direction: column; gap: 10px; background: var(--xzb-bg-page); border-radius: 10px; padding: 12px; }
.bi-set-row { display: flex; align-items: center; gap: 10px; }
.bi-set-label { font-size: 13px; color: var(--xzb-text-secondary); width: 56px; flex-shrink: 0; }
.bi-pick {
  flex: 1; display: flex; align-items: center; justify-content: space-between;
  background: var(--xzb-bg-card); border: 1px solid var(--xzb-border); border-radius: 8px; padding: 8px 10px;
  font-size: 13px; color: var(--xzb-text-primary); cursor: pointer;
}
.bi-pick-arrow { font-size: 10px; color: var(--xzb-text-muted); }
.bi-checks { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
.bi-check {
  display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--xzb-text-primary);
  cursor: pointer; user-select: none;
}
/* 自定义勾选框（uni-app H5 会把 <input type=checkbox> 包成文本框，故用纯 view 实现） */
.bi-cbx {
  width: 16px; height: 16px; flex-shrink: 0;
  border: 1.5px solid #CBD5E1; border-radius: 4px;
  background: var(--xzb-bg-card);
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; line-height: 1; color: var(--xzb-primary-soft-text, #2563EB);
  transition: all .15s;
}
.bi-cbx.is-on { background: var(--xzb-primary); border-color: var(--xzb-primary); color: var(--xzb-primary-text, #FFFFFF); }
.bi-hint { font-size: 11px; color: #F59E0B; }

/* 预览 */
.bi-preview { display: flex; flex-direction: column; gap: 8px; }
.bi-preview-title { font-size: 12px; color: var(--xzb-text-secondary); font-weight: 600; }
.bi-preview-list { max-height: 200px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
.bi-pv-item {
  display: flex; align-items: center; gap: 8px;
  background: var(--xzb-bg-card); border: 1px solid var(--xzb-border); border-radius: 8px; padding: 8px 10px;
}
.bi-pv-time { font-size: 11px; color: var(--xzb-text-muted); width: 84px; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.bi-pv-cat { font-size: 12px; color: var(--xzb-text-primary); width: 56px; flex-shrink: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bi-pv-note { flex: 1; font-size: 12px; color: var(--xzb-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bi-pv-amt { font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums; }
.bi-pv-amt.income { color: var(--xzb-income-text, #10B981); }
.bi-pv-amt.expense { color: var(--xzb-expense-text, #EF4444); }
.bi-pv-dup { font-size: 10px; color: #F59E0B; background: #FFF7E6; padding: 1px 5px; border-radius: 4px; }
.bi-pv-empty { text-align: center; padding: 16px; color: var(--xzb-text-muted); font-size: 12px; }

/* 操作 */
.bi-actions { display: flex; gap: 10px; }
.bi-btn { flex: 1; padding: 11px; text-align: center; font-size: 13px; font-weight: 600; border-radius: 8px; cursor: pointer; }
.bi-btn-ghost { background: var(--xzb-bg-page); color: var(--xzb-text-secondary); border: 1px solid var(--xzb-border); }
.bi-btn-primary { background: var(--xzb-primary); color: var(--xzb-primary-text, #FFFFFF); }
.bi-btn-primary:active { background: var(--xzb-primary-text); }
</style>