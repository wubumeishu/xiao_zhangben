<!-- 本地手动备份：导出 JSON / 导入恢复 -->
<template>
  <view class="backup-card">
    <text class="backup-title">本地数据备份</text>
    <text class="backup-desc">未登录也可手动导出全部数据为 JSON 文件，换设备时导入恢复</text>

    <view class="backup-actions">
      <view class="backup-btn" @click="exportJson">
        <text>⬇ 导出 JSON</text>
      </view>
      <view class="backup-btn backup-btn-import" @click="triggerImport">
        <text>⬆ 导入恢复</text>
      </view>
    </view>

    <!-- 隐藏 file input（H5 端） -->
    <input
      ref="fileInput"
      type="file"
      accept=".json,application/json"
      style="display: none;"
      @change="onFilePicked"
    />
  </view>
</template>

<script>
import { ref } from 'vue'
import { useLedgerStore } from '../store/ledger.js'

export default {
  name: 'LocalBackup',
  setup() {
    const store = useLedgerStore()
    const fileInput = ref(null)

    async function exportJson() {
      const data = {
        version: 1,
        exported_at: new Date().toISOString(),
        ledgers: store.ledgers,
        accounts: store.accounts,
        categories: store.categories,
        transactions: store.transactions,
        budgets: store.budgets,
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'xiao-zhangben-backup-' + new Date().toISOString().slice(0, 10) + '.json'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      uni.showToast({ title: '已导出 JSON', icon: 'success' })
    }

    function triggerImport() {
      // H5 端：触发 file input
      if (fileInput.value && fileInput.value.click) {
        fileInput.value.click()
        return
      }
      // 降级：用 uni.chooseFile（App 端）
      // #ifdef APP-PLUS
      uni.chooseFile({
        count: 1,
        type: 'file',
        success: (res) => {
          const filePath = res.tempFilePaths[0]
          importJsonFile(filePath)
        },
      })
      // #endif
    }

    function onFilePicked(e) {
      const file = e.target.files[0]
      if (!file) return
      const reader = new FileReader()
      reader.onload = (ev) => {
        try {
          const data = JSON.parse(ev.target.result)
          importData(data)
        } catch (err) {
          uni.showToast({ title: 'JSON 解析失败', icon: 'none' })
        }
      }
      reader.readAsText(file)
      e.target.value = '' // 重置，允许重复选同一文件
    }

    async function importJsonFile(filePath) {
      // #ifdef APP-PLUS
      const res = await uni.getFileSystemManager().readFile({ filePath, encoding: 'utf-8' })
      const data = JSON.parse(res.data)
      importData(data)
      // #endif
    }

    async function importData(data) {
      if (!data.ledgers || !data.accounts) {
        uni.showToast({ title: '文件格式不正确', icon: 'none' })
        return
      }
      uni.showModal({
        title: '导入确认',
        content: '将覆盖当前本地数据：' + data.ledgers.length + ' 个账本 / ' +
          data.accounts.length + ' 个账户 / ' +
          (data.transactions || []).length + ' 条流水。确定继续？',
        confirmText: '导入',
        success: (res) => {
          if (res.confirm) {
            doImport(data)
          }
        },
      })
    }

    async function doImport(data) {
      // 清空现有数据，逐表写入
      const tables = ['ledgers', 'accounts', 'categories', 'transactions', 'budgets']
      for (const t of tables) {
        if (data[t] && Array.isArray(data[t])) {
          // 逐条 put（保持 UUID 主键不变）
          for (const rec of data[t]) {
            await store['_' + t + 'Import'] ? null : null
          }
          // 直接用 db 层
          const db = await import('../db/index.js')
          for (const rec of data[t]) {
            await db.put(t, rec)
          }
        }
      }
      // 重新加载
      store.ledgers = data.ledgers || []
      store.accounts = data.accounts || []
      store.categories = data.categories || []
      store.transactions = data.transactions || []
      store.budgets = data.budgets || []
      // 重新设默认账本
      const def = store.ledgers.find((l) => l.is_default && l.deleted_at == null)
      store.activeLedgerId = def ? def.id : store.ledgers[0]?.id || null
      store.recomputeBalances()
      uni.showToast({ title: '导入完成', icon: 'success' })
    }

    return {
      fileInput,
      exportJson, triggerImport, onFilePicked,
    }
  },
}
</script>

<style scoped>
.backup-card {
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 12px;
  padding: 14px;
  margin: 0 16px 12px;
}
.backup-title {
  display: block;
  font-size: 14px;
  font-weight: 700;
  color: #111827;
  margin-bottom: 4px;
}
.backup-desc {
  display: block;
  font-size: 12px;
  color: #9CA3AF;
  margin-bottom: 12px;
  line-height: 1.5;
}
.backup-actions {
  display: flex;
  gap: 10px;
}
.backup-btn {
  flex: 1;
  padding: 10px;
  text-align: center;
  background: #2563EB;
  color: #FFFFFF;
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  cursor: pointer;
}
.backup-btn:active { background: #1D4ED8; }
.backup-btn-import {
  background: #F7F8FA;
  color: #374151;
  border: 1px solid #EAEDF2;
}
.backup-btn-import:active { background: #EAEDF2; }
</style>
