<!-- 本地手动备份：全量 JSON 导出 / 当前账本 XLSX 表格 / 增量或覆盖导入（浅色卡片，无原生 input） -->
<template>
  <view class="backup-card">
    <text class="backup-title">数据备份</text>
    <text class="backup-desc">导出全部数据为 JSON，或导出当前账本为 Excel 表格；换设备时导入恢复</text>

    <view class="backup-actions">
      <view class="backup-btn" @click="exportJson"><text>⬇ 导出 JSON 备份</text></view>
      <view class="backup-btn backup-btn-xlsx" @click="exportXlsx"><text>📊 导出账本表格</text></view>
      <view class="backup-btn backup-btn-import" @click="triggerImport"><text>⬆ 导入 JSON 备份</text></view>
    </view>

    <!-- 备份摘要（导入文件后展示） -->
    <view v-if="pending" class="backup-summary">
      <text class="backup-summary-title">待导入备份</text>
      <view class="backup-summary-rows">
        <view class="bss-row"><text class="bss-k">导出时间</text><text class="bss-v">{{ fmtTime(pending.exportedAt || pending.exported_at) }}</text></view>
        <view class="bss-row"><text class="bss-k">账本</text><text class="bss-v">{{ pending.ledgers ? pending.ledgers.length : 0 }} 个</text></view>
        <view class="bss-row"><text class="bss-k">账户</text><text class="bss-v">{{ pending.accounts ? pending.accounts.length : 0 }} 个</text></view>
        <view class="bss-row"><text class="bss-k">流水</text><text class="bss-v">{{ pending.transactions ? pending.transactions.length : 0 }} 条</text></view>
      </view>
      <text class="backup-mode-title">恢复模式</text>
      <!-- 纯 view 自定义选项（禁 <input type=checkbox>） -->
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
import { ref } from 'vue'
import { useLedgerStore } from '../store/ledger.js'
import { useAuthStore } from '../store/auth.js'
import { db } from '../db/index.js'
import { kvRemove } from '../utils/storage.js'
import * as XLSX from 'xlsx'

const TABLES = ['ledgers', 'accounts', 'categories', 'transactions', 'budgets', 'account_types']

export default {
  name: 'LocalBackup',
  setup() {
    const store = useLedgerStore()
    const auth = useAuthStore()
    const pending = ref(null)      // 解析好的备份 JSON（待导入）
    const importMode = ref('incremental')

    function pad(n) { return String(n).padStart(2, '0') }
    function tsNow() { const d = new Date(); return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes()) }
    function fmtTime(v) { if (!v) return '—'; const d = new Date(v); return isNaN(d) ? String(v) : d.toLocaleString() }

    // 1) 全量 JSON 备份（6 张表 + 元信息）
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
      // #ifdef H5
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = '小账本备份_' + tsNow() + '.json'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      uni.showToast({ title: '已导出 JSON 备份', icon: 'success' })
      // #endif
      // #ifdef MP-WEIXIN
      // 小程序端 5A 占位：JSON 备份暂不可用（Phase 5B 用 wx 文件选择器/分享补齐）
      uni.showToast({ title: '小程序端备份即将支持', icon: 'none' })
      // #endif
    }

    // 2) 导出当前账本表格（.xlsx，未删除流水，中文易读列）
    async function exportXlsx() {
      const activeId = store.activeLedgerId
      const ledgerName = (store.ledgers.find((l) => l.id === activeId) || {}).name || '当前账本'
      const rows = (store.transactions || [])
        .filter((t) => t.ledger_id === activeId && t.deleted_at == null)
        .map((t) => {
          const cat = store.categories.find((x) => x.id === t.category_id)
          const acct = store.accounts.find((x) => x.id === t.account_id)
          const tgt = store.accounts.find((x) => x.id === t.target_account_id)
          const typeName = { expense: '支出', income: '收入', transfer: '转账' }[t.type] || t.type
          return {
            '时间': String(t.occurred_at || '').slice(0, 16).replace('T', ' '),
            '类型': typeName,
            '分类': cat ? cat.name : (t.type === 'transfer' ? '转账' : '—'),
            '金额': Number(t.amount) || 0,
            '账户': acct ? acct.name : '—',
            '转入账户': tgt ? tgt.name : '',
            '备注': t.note || '',
          }
        })
      const ws = XLSX.utils.json_to_sheet(rows)
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, ledgerName)
      // #ifdef H5
      XLSX.writeFile(wb, ledgerName + '_流水_' + tsNow() + '.xlsx')
      uni.showToast({ title: '已导出账本表格（' + rows.length + ' 行）', icon: 'success' })
      // #endif
      // #ifdef MP-WEIXIN
      // 小程序端 5A 占位：XLSX 导出暂不可用（Phase 5B 用 wx 文件写入补齐）
      uni.showToast({ title: '小程序端表格导出即将支持', icon: 'none' })
      // #endif
    }

    // 动态拉起 .json 文件选择器（禁模板 <input type=file>）
    function triggerImport() {
      // #ifdef H5
      const el = document.createElement('input')
      el.type = 'file'
      el.accept = '.json,application/json'
      el.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;'
      el.addEventListener('change', function (e) {
        const f = e.target && e.target.files && e.target.files[0]
        if (f) readBackup(f)
        document.body.removeChild(el)
      }, { once: true })
      document.body.appendChild(el)
      el.click()
      // #endif
      // #ifdef MP-WEIXIN
      // 小程序端 5A 占位：JSON 导入暂不可用（Phase 5B 用 wx.chooseMessageFile 补齐）
      uni.showToast({ title: '小程序端导入即将支持', icon: 'none' })
      // #endif
    }

    function readBackup(f) {
      const reader = new FileReader()
      reader.onload = (ev) => {
        try {
          const data = JSON.parse(ev.target.result)
          if (!data || !Array.isArray(data.ledgers) || !Array.isArray(data.accounts)) {
            uni.showToast({ title: '备份文件格式不正确', icon: 'none' })
            return
          }
          // 补齐可能缺失的表
          for (const t of TABLES) if (!Array.isArray(data[t])) data[t] = []
          pending.value = data
          importMode.value = 'incremental'
        } catch (err) {
          uni.showToast({ title: 'JSON 解析失败', icon: 'none' })
        }
      }
      reader.readAsText(f)
    }

    // 3) 导入：增量合并 / 全量覆盖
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
        // 清空 6 张业务表 + 重置同步状态
        for (const t of TABLES) await db.clear(t)
        // 写入全部
        for (const t of TABLES) {
          for (const rec of data[t] || []) await db.put(t, rec)
        }
        // 重置同步游标/冲突，使数据可安全上云
        try {
          const uid = auth && auth.user && auth.user.id ? String(auth.user.id) : null
          if (uid) {
            kvRemove('xzb_sync_cursor_' + uid)
            kvRemove('xzb_sync_conflicts_' + uid)
          }
        } catch (e) {}
      } else {
        // 增量合并：按 ID 跳过本地已有，仅补入缺失（dirty、base_version:0）
        for (const t of TABLES) {
          const local = await db.listAll(t)
          const have = new Set(local.map((r) => r.id))
          for (const rec of data[t] || []) {
            if (have.has(rec.id)) continue // 已有 -> 跳过，不破坏
            const plain = { ...rec, base_version: 0, sync_status: 'dirty' }
            await db.put(t, plain)
          }
        }
      }
      // 重载 + 重算余额 + 触发同步
      await store.reloadFromDb()
      pending.value = null
      uni.showToast({ title: mode === 'overwrite' ? '已覆盖恢复' : '已增量合并', icon: 'success' })
      // 触发同步（若已登录）
      store.syncTick += 1
    }

    return {
      pending, importMode, TABLES,
      exportJson, exportXlsx, triggerImport, confirmImport,
      fmtTime,
    }
  },
}
</script>

<style scoped>
.backup-card { background: #FFFFFF; border: 1px solid #EAEDF2; border-radius: 12px; padding: 14px; margin: 0 16px 12px; }
.backup-title { display: block; font-size: 14px; font-weight: 700; color: #111827; margin-bottom: 4px; }
.backup-desc { display: block; font-size: 12px; color: #9CA3AF; margin-bottom: 12px; line-height: 1.5; }
.backup-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.backup-btn { flex: 1; min-width: 90px; padding: 10px; text-align: center; background: #2563EB; color: #FFFFFF; font-size: 12px; font-weight: 600; border-radius: 8px; cursor: pointer; }
.backup-btn:active { background: #1D4ED8; }
.backup-btn-xlsx { background: #10B981; }
.backup-btn-xlsx:active { background: #059669; }
.backup-btn-import { background: #F7F8FA; color: #374151; border: 1px solid #EAEDF2; }
.backup-btn-import:active { background: #EAEDF2; }

/* 备份摘要 */
.backup-summary { margin-top: 14px; padding-top: 12px; border-top: 1px solid #F0F2F5; }
.backup-summary-title { display: block; font-size: 12px; font-weight: 700; color: #111827; margin-bottom: 8px; }
.backup-summary-rows { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 12px; }
.bss-row { display: flex; align-items: center; gap: 6px; background: #F7F8FA; border-radius: 6px; padding: 6px 8px; }
.bss-k { font-size: 11px; color: #9CA3AF; }
.bss-v { font-size: 12px; color: #374151; font-weight: 600; font-variant-numeric: tabular-nums; }

/* 恢复模式（纯 view 自定义选项） */
.backup-mode-title { display: block; font-size: 12px; font-weight: 700; color: #111827; margin-bottom: 8px; }
.backup-opt { display: flex; align-items: center; gap: 8px; padding: 9px 10px; border: 1px solid #EAEDF2; border-radius: 8px; margin-bottom: 8px; cursor: pointer; }
.backup-opt.is-on { border-color: #2563EB; background: #F5F9FF; }
.bcb { width: 16px; height: 16px; flex-shrink: 0; border: 1.5px solid #CBD5E1; border-radius: 4px; background: #FFFFFF; display: flex; align-items: center; justify-content: center; font-size: 11px; color: #FFFFFF; }
.bcb.is-on { background: #2563EB; border-color: #2563EB; }
.backup-opt-label { font-size: 13px; font-weight: 600; color: #111827; }
.backup-opt-desc { font-size: 11px; color: #9CA3AF; margin-left: auto; }

.backup-import-btn { padding: 11px; text-align: center; background: #2563EB; color: #FFFFFF; font-size: 13px; font-weight: 700; border-radius: 8px; cursor: pointer; }
.backup-import-btn:active { background: #1D4ED8; }
.backup-import-btn.is-danger { background: #DC2626; }
.backup-import-btn.is-danger:active { background: #B91C1C; }
</style>