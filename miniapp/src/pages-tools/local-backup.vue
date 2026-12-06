<!-- 本地手动备份（微信小程序原生文件 I/O，Phase 5B）：
     导出 JSON 写 USER_DATA_PATH 后经 wx.shareFileMessage 唤起微信转发（不支持则降级复制到剪贴板）；
     导入走 wx.chooseMessageFile 选聊天里的 .json 备份；
     表格导出：主包不引 xlsx（2MB 红线），导出 CSV（Excel/WPS 可直接打开）。 -->
<template>
  <view class="backup-card" :class="themeStore.themeClass">
    <text class="backup-title">数据备份</text>
    <text class="backup-desc">导出全部数据为 JSON（经微信转发），换设备时从聊天里导入恢复</text>

    <view class="backup-actions">
      <view class="backup-btn" @click="exportJson"><text>⬇ 导出 JSON 备份</text></view>
      <view class="backup-btn backup-btn-xlsx" @click="exportCsv"><text>📊 导出账本 CSV</text></view>
      <view class="backup-btn backup-btn-import" @click="triggerImport"><text>⬆ 导入 JSON 备份</text></view>
    </view>

    <view v-if="pending" class="backup-summary">
      <text class="backup-summary-title">待导入备份</text>
      <view class="backup-summary-rows">
        <view class="bss-row"><text class="bss-k">导出时间</text><text class="bss-v">{{ fmtTime(pending.exportedAt || pending.exported_at) }}</text></view>
        <view class="bss-row"><text class="bss-k">账本</text><text class="bss-v">{{ pending.ledgers ? pending.ledgers.length : 0 }} 个</text></view>
        <view class="bss-row"><text class="bss-k">账户</text><text class="bss-v">{{ pending.accounts ? pending.accounts.length : 0 }} 个</text></view>
        <view class="bss-row"><text class="bss-k">流水</text><text class="bss-v">{{ pending.transactions ? pending.transactions.length : 0 }} 条</text></view>
      </view>
      <text class="backup-mode-title">恢复模式</text>
      <view class="backup-opt" :class="{ 'is-on': importMode === 'incremental' }" @click="importMode = 'incremental'">
        <view class="bcb" :class="{ 'is-on': importMode === 'incremental' }">{{ importMode === 'incremental' ? '✓' : '' }}</view>
        <text class="backup-opt-label">增量合并（推荐）</text>
        <text class="backup-opt-desc">按 ID 跳过已有，仅补入缺失记录</text>
      </view>
      <view class="backup-opt" :class="{ 'is-on': importMode === 'overwrite' }" @click="importMode = 'overwrite'">
        <view class="bcb" :class="{ 'is-on': importMode === 'overwrite' }">{{ importMode === 'overwrite' ? '✓' : '' }}</view>
        <text class="backup-opt-label">全量覆盖恢复</text>
        <text class="backup-opt-desc">清空本地业务表后整体恢复</text>
      </view>
      <view class="backup-import-btn" :class="{ 'is-danger': importMode === 'overwrite' }" @click="confirmImport">
        <text>{{ importMode === 'overwrite' ? '⚠ 覆盖并恢复' : '确认导入' }}</text>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, onMounted } from 'vue'
import { useLedgerStore } from '../store/ledger.js'
import { useThemeStore } from '../store/theme.js'
import { useAuthStore } from '../store/auth.js'
import { db } from '../db/index.js'
import { kvRemove } from '../utils/storage.js'

const TABLES = ['ledgers', 'accounts', 'categories', 'transactions', 'budgets', 'account_types']
const CSV_ROW_SEP = String.fromCharCode(13, 10)
const UTF8_BOM = String.fromCharCode(0xFEFF)

// 文件读写（wx.getFileSystemManager）
function fso() { return wx.getFileSystemManager() }

export default {
  name: 'LocalBackup',
  setup() {
    const store = useLedgerStore()
    const auth = useAuthStore()
    const themeStore = useThemeStore()
    const pending = ref(null)
    const importMode = ref('incremental')

    // 分包页独立挂载：确保 store + db 初始化（主壳的 store.init 不自动覆盖分包页）
    onMounted(() => {
      store.init().catch(() => {})
    })

    function pad(n) { return String(n).padStart(2, '0') }
    function tsNow() {
      const d = new Date()
      return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes())
    }
    function fmtTime(v) {
      if (!v) return '—'
      const d = new Date(v)
      return isNaN(d) ? String(v) : d.toLocaleString()
    }

    // 1) JSON 全量备份：写 USER_DATA_PATH -> wx.shareFileMessage 转发（不支持则降级剪贴板）
    async function exportJson() {
      await db.init()
      const data = {
        app: 'xiao-zhangben',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
      }
      for (const t of TABLES) {
        try { data[t] = await db.listAll(t) } catch (e) { data[t] = [] }
      }
      const jsonText = JSON.stringify(data, null, 2)
      try {
        const filePath = wx.env.USER_DATA_PATH + '/小账本备份_' + tsNow() + '.json'
        fso().writeFileSync(filePath, jsonText, 'utf-8')
        if (wx.shareFileMessage) {
          wx.shareFileMessage({
            filePath,
            fileName: '小账本备份_' + tsNow() + '.json',
            success: () => uni.showToast({ title: '已唤起转发，发到「文件传输助手」留存', icon: 'none' }),
            fail: (err) => {
              // 区分用户取消（err.errMsg 含 'cancel'）与 API 报错
              const isCancel = err && err.errMsg && /cancel/i.test(err.errMsg)
              if (isCancel) {
                uni.showToast({ title: '已取消转发，备份已存本地', icon: 'none' })
              } else {
                try {
                  uni.setClipboardData({
                    data: jsonText,
                    success: () => {
                      uni.showModal({
                        title: '备份已复制到剪贴板',
                        content: '文件路径：' + filePath + '。可粘贴到文件传输助手或备忘录留存。',
                        showCancel: false,
                        confirmText: '知道了',
                      })
                    },
                    fail: () => {
                      uni.showModal({
                        title: '备份已保存',
                        content: '转发不可用，备份文件已存本地：' + filePath,
                        showCancel: false,
                        confirmText: '知道了',
                      })
                    },
                  })
                } catch (e2) {
                  uni.showModal({
                    title: '导出完成',
                    content: '备份文件已存本地：' + filePath,
                    showCancel: false,
                    confirmText: '知道了',
                  })
                }
              }
            },
          })
        } else {
          uni.showModal({
            title: '备份已保存',
            content: '当前基础库不支持转发，备份文件已存本地：' + filePath,
            showCancel: false,
            confirmText: '知道了',
          })
        }
      } catch (e) {
        uni.showToast({ title: '导出失败：' + (e && e.message || e), icon: 'none' })
      }
    }

    // 2) 导出当前账本 CSV（主包零 xlsx 依赖；Excel/WPS 可直接打开）
    async function exportCsv() {
      const activeId = store.activeLedgerId
      const ledgerName = (store.ledgers.find((l) => l.id === activeId) || {}).name || '当前账本'
      const rows = (store.transactions || [])
        .filter((t) => t.ledger_id === activeId && t.deleted_at == null)
        .map((t) => {
          const cat = store.categories.find((x) => x.id === t.category_id)
          const acct = store.accounts.find((x) => x.id === t.account_id)
          const tgt = store.accounts.find((x) => x.id === t.target_account_id)
          const typeName = { expense: '支出', income: '收入', transfer: '转账' }[t.type] || t.type
          return [
            String(t.occurred_at || '').slice(0, 16).replace('T', ' '),
            typeName,
            cat ? cat.name : (t.type === 'transfer' ? '转账' : '—'),
            String(Number(t.amount) || 0),
            acct ? acct.name : '—',
            tgt ? tgt.name : '',
            t.note || '',
          ]
        })
      const header = ['时间', '类型', '分类', '金额', '账户', '转入账户', '备注']
      const csv = [header, ...rows]
        .map((line) => line.map((cell) => '"' + String(cell == null ? '' : cell).replace(/"/g, '""') + '"').join(','))
        .join(CSV_ROW_SEP)
      const text = UTF8_BOM + csv
      try {
        const filePath = wx.env.USER_DATA_PATH + '/' + ledgerName + '_流水_' + tsNow() + '.csv'
        fso().writeFileSync(filePath, text, 'utf-8')
        if (wx.shareFileMessage) {
          wx.shareFileMessage({
            filePath,
            fileName: ledgerName + '_流水_' + tsNow() + '.csv',
            success: () => uni.showToast({ title: '已唤起转发（' + rows.length + ' 行）', icon: 'none' }),
            fail: (err) => {
              const isCancel = err && err.errMsg && /cancel/i.test(err.errMsg)
              uni.showToast({ title: isCancel ? '已取消转发，CSV 已存本地' : 'CSV 已存本地', icon: 'none' })
            },
          })
        } else {
          uni.showModal({
            title: 'CSV 已保存',
            content: '当前基础库不支持转发，文件已存本地：' + filePath,
            showCancel: false,
            confirmText: '知道了',
          })
        }
      } catch (e) {
        uni.showToast({ title: '导出失败：' + (e && e.message || e), icon: 'none' })
      }
    }

    // 3) 导入：wx.chooseMessageFile 选聊天里的 .json -> readFileSync 解析 -> 复用增量/覆盖逻辑
    function triggerImport() {
      if (!wx.chooseMessageFile) {
        uni.showToast({ title: '当前环境不支持从聊天选文件', icon: 'none' })
        return
      }
      wx.chooseMessageFile({
        count: 1,
        type: 'file',
        extension: ['json'],
        success: (res) => {
          const file = res && res.tempFiles && res.tempFiles[0]
          if (!file) return
          try {
            const text = fso().readFileSync(file.path, 'utf-8')
            const data = JSON.parse(text)
            if (!data || !Array.isArray(data.ledgers) || !Array.isArray(data.accounts)) {
              uni.showToast({ title: '备份文件格式不正确', icon: 'none' })
              return
            }
            for (const t of TABLES) if (!Array.isArray(data[t])) data[t] = []
            pending.value = data
            importMode.value = 'incremental'
          } catch (e) {
            uni.showToast({ title: 'JSON 解析失败', icon: 'none' })
          }
        },
        fail: (err) => {
          const isCancel = err && err.errMsg && /cancel/i.test(err.errMsg)
          if (!isCancel) {
            uni.showToast({ title: '文件读取失败：' + (err && err.errMsg || '未知错误'), icon: 'none' })
          }
        },
      })
    }

    // 4) 导入执行
    function confirmImport() {
      if (!pending.value) return
      if (importMode.value === 'overwrite') {
        uni.showModal({
          title: '⚠ 全量覆盖',
          content: '将清空本地全部业务数据（账本/账户/分类/流水/预算/账户类型）并用备份整体恢复，原数据不可找回。确定继续？',
          confirmText: '覆盖',
          success: (r) => { if (r.confirm) doImport('overwrite') },
        })
        return
      }
      uni.showModal({
        title: '增量合并',
        content: '按 ID 跳过本地已有记录，仅补入缺失记录并标为 dirty，不会破坏现有数据。确定继续？',
        confirmText: '导入',
        success: (r) => { if (r.confirm) doImport('incremental') },
      })
    }

    async function doImport(mode) {
      const data = pending.value
      if (!data) return
      await db.init()
      if (mode === 'overwrite') {
        for (const t of TABLES) await db.clear(t)
        for (const t of TABLES) {
          for (const rec of data[t] || []) await db.put(t, rec)
        }
        try {
          const uid = auth && auth.user && auth.user.id ? String(auth.user.id) : null
          if (uid) {
            kvRemove('xzb_sync_cursor_' + uid)
            kvRemove('xzb_sync_conflicts_' + uid)
          }
        } catch (e) {}
      } else {
        for (const t of TABLES) {
          const local = await db.listAll(t)
          const have = new Set(local.map((r) => r.id))
          for (const rec of data[t] || []) {
            if (have.has(rec.id)) continue
            const plain = Object.assign({}, rec, { base_version: 0, sync_status: 'dirty' })
            await db.put(t, plain)
          }
        }
      }
      await store.reloadFromDb()
      pending.value = null
      uni.showToast({ title: mode === 'overwrite' ? '已覆盖恢复' : '已增量合并', icon: 'success' })
      store.syncTick += 1
    }

    return {
      pending, importMode, TABLES,
      exportJson, exportCsv, triggerImport, confirmImport,
      fmtTime,
      themeStore,
    }
  },
}
</script>

<style scoped>
.backup-card { background: var(--xzb-bg-card); border: 1px solid var(--xzb-border); border-radius: var(--xzb-radius-card); box-shadow: var(--xzb-shadow-card); padding: 14px; margin: 0 16px 12px; }
.backup-title { display: block; font-size: 14px; font-weight: 700; color: var(--xzb-text-primary); margin-bottom: 4px; }
.backup-desc { display: block; font-size: 12px; color: var(--xzb-text-muted); margin-bottom: 12px; line-height: 1.5; }
.backup-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.backup-btn { flex: 1; min-width: 90px; padding: 10px; text-align: center; background: var(--xzb-primary); color: var(--xzb-primary-text); font-size: 12px; font-weight: 600; border-radius: var(--xzb-radius-btn); }
.backup-btn:active { filter: brightness(0.92); }
.backup-btn-xlsx { background: var(--xzb-income-card-text, #10B981); }
.backup-btn-xlsx:active { filter: brightness(0.92); }
.backup-btn-import { background: var(--xzb-bg-subtle); color: var(--xzb-text-primary); border: 1px solid var(--xzb-border); }
.backup-btn-import:active { background: var(--xzb-border); }

.backup-summary { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--xzb-bg-subtle); }
.backup-summary-title { display: block; font-size: 12px; font-weight: 700; color: var(--xzb-text-primary); margin-bottom: 8px; }
.backup-summary-rows { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
.bss-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; background: var(--xzb-bg-subtle); border-radius: 6px; padding: 6px 8px; }
.bss-k { font-size: 11px; color: var(--xzb-text-muted); }
.bss-v { font-size: 12px; color: var(--xzb-text-primary); font-weight: 600; font-variant-numeric: tabular-nums; }

.backup-mode-title { display: block; font-size: 12px; font-weight: 700; color: var(--xzb-text-primary); margin-bottom: 8px; }
.backup-opt { display: flex; align-items: center; gap: 8px; padding: 9px 10px; border: 1px solid var(--xzb-border); border-radius: var(--xzb-radius-btn); margin-bottom: 8px; }
.backup-opt.is-on { border-color: var(--xzb-primary); background: var(--xzb-primary-bg); }
.bcb { width: 16px; height: 16px; flex-shrink: 0; border: 1.5px solid var(--xzb-border); border-radius: 4px; background: var(--xzb-bg-card); display: flex; align-items: center; justify-content: center; font-size: 11px; color: var(--xzb-primary-soft-text, #2563EB); }
.bcb.is-on { color: var(--xzb-primary-text, #FFFFFF); }
.bcb.is-on { background: var(--xzb-primary); border-color: var(--xzb-primary); }
.backup-opt-label { font-size: 13px; font-weight: 600; color: var(--xzb-text-primary); }
.backup-opt-desc { font-size: 11px; color: var(--xzb-text-muted); margin-left: auto; }

.backup-import-btn { padding: 11px; text-align: center; background: var(--xzb-primary); color: var(--xzb-primary-text); font-size: 13px; font-weight: 700; border-radius: var(--xzb-radius-btn); }
.backup-import-btn:active { filter: brightness(0.92); }
.backup-import-btn.is-danger { background: var(--xzb-expense-card-text, #DC2626); }
.backup-import-btn.is-danger:active { filter: brightness(0.92); }
</style>