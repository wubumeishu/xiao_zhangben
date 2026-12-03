<!-- 账本管理弹层：新建 / 重命名 / 切换 / 删除非默认 -->
<template>
  <view class="lm-sheet" @click.stop>
    <view class="lm-head">
      <text class="lm-title">账本管理</text>
      <view class="lm-close" @click="$emit('close')"><text>✕</text></view>
    </view>

    <view class="lm-list">
      <view
        v-for="l in ledgers"
        :key="l.id"
        class="lm-item"
        :class="{ 'is-active': l.id === activeId }"
        @click="pickLedger(l.id)"
      >
        <text class="lm-icon">{{ l.icon }}</text>
        <text class="lm-name">{{ l.name }}</text>
        <text v-if="l.is_default" class="lm-tag">默认</text>
        <view class="lm-actions" @click.stop>
          <view class="lm-act" @click="startRename(l)"><text>✎</text></view>
          <view v-if="!l.is_default" class="lm-act lm-act-del" @click="confirmDelete(l)"><text>🗑</text></view>
        </view>
      </view>
    </view>

    <!-- 重命名输入 -->
    <view v-if="renamingId" class="lm-rename">
      <input
        class="lm-input"
        v-model="renameVal"
        placeholder="账本名称"
        :focus="true"
        @confirm="doRename"
      />
      <view class="lm-rename-actions">
        <view class="lm-btn" @click="renamingId = null"><text>取消</text></view>
        <view class="lm-btn lm-btn-primary" @click="doRename"><text>保存</text></view>
      </view>
    </view>

    <!-- 新建 -->
    <view class="lm-create" @click="startCreate">
      <text>＋ 新建账本</text>
    </view>
    <view v-if="creating" class="lm-rename">
      <input
        class="lm-input"
        v-model="createName"
        placeholder="新账本名称"
        :focus="true"
        @confirm="doCreate"
      />
      <view class="lm-rename-actions">
        <view class="lm-btn" @click="creating = false"><text>取消</text></view>
        <view class="lm-btn lm-btn-primary" @click="doCreate"><text>创建</text></view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed } from 'vue'
import { useLedgerStore } from '../store/ledger.js'

export default {
  name: 'LedgerManager',
  emits: ['close', 'switched'],
  setup(props, { emit }) {
    const store = useLedgerStore()

    const ledgers = computed(() => store.ledgers.filter((l) => l.deleted_at == null))
    const activeId = computed(() => store.activeLedgerId)

    function pickLedger(id) {
      if (id === store.activeLedgerId) return
      store.switchLedger(id)
      emit('switched', id)
      emit('close')
    }

    // 重命名
    const renamingId = ref(null)
    const renameVal = ref('')
    function startRename(l) {
      renamingId.value = l.id
      renameVal.value = l.name
    }
    async function doRename() {
      const id = renamingId.value
      const name = renameVal.value.trim()
      renamingId.value = null
      if (!id || !name) return
      await store.updateLedger(id, { name })
      uni.showToast({ title: '已重命名', icon: 'success' })
    }

    // 删除
    function confirmDelete(l) {
      uni.showModal({
        title: '删除账本',
        content: '确定删除「' + l.name + '」？该账本下的账户、流水、预算将一并移除。',
        confirmText: '删除',
        confirmColor: '#EF4444',
        success: (res) => {
          if (res.confirm) {
            store.deleteLedger(l.id)
            uni.showToast({ title: '已删除', icon: 'success' })
          }
        },
      })
    }

    // 新建
    const creating = ref(false)
    const createName = ref('')
    function startCreate() {
      createName.value = ''
      creating.value = true
    }
    async function doCreate() {
      const name = createName.value.trim()
      creating.value = false
      if (!name) return
      const rec = await store.createLedger(name, '📒')
      store.switchLedger(rec.id)
      emit('switched', rec.id)
      uni.showToast({ title: '已创建并切换', icon: 'success' })
    }

    return {
      ledgers, activeId, pickLedger,
      renamingId, renameVal, startRename, doRename,
      confirmDelete,
      creating, createName, startCreate, doCreate,
    }
  },
}
</script>

<style scoped>
.lm-sheet {
  width: 100%; max-width: 360px;
  background: #FFFFFF;
  border-radius: 14px;
  padding: 14px;
  max-height: 80vh;
  overflow-y: auto;
}
.lm-head {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 12px;
}
.lm-title { font-size: 15px; font-weight: 700; color: #111827; }
.lm-close {
  width: 28px; height: 28px;
  border-radius: 8px;
  background: #F7F8FA;
  color: #6B7280;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  font-size: 12px;
}
.lm-list { display: flex; flex-direction: column; gap: 6px; }
.lm-item {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  cursor: pointer;
  border: 1px solid transparent;
}
.lm-item:active { background: #F7F8FA; }
.lm-item.is-active { background: #EFF6FF; border-color: #BFDBFE; }
.lm-icon { font-size: 20px; }
.lm-name { font-size: 14px; color: #111827; font-weight: 500; flex: 1; }
.lm-tag {
  font-size: 10px; color: #2563EB;
  background: #EFF6FF;
  padding: 2px 6px; border-radius: 4px;
}
.lm-actions { display: flex; gap: 6px; }
.lm-act {
  width: 26px; height: 26px;
  border-radius: 6px;
  background: #F7F8FA;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  font-size: 12px;
}
.lm-act:active { background: #EAEDF2; }
.lm-act-del { background: #FEF2F2; }
.lm-act-del:active { background: #FECACA; }

.lm-create {
  margin-top: 10px;
  padding: 10px;
  text-align: center;
  color: #2563EB;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  border: 1px dashed #BFDBFE;
  border-radius: 10px;
}

.lm-rename {
  margin-top: 10px;
  padding: 10px;
  background: #F7F8FA;
  border-radius: 10px;
}
.lm-input {
  width: 100%;
  font-size: 14px;
  color: #111827;
  background: #FFFFFF;
  border: 1px solid #EAEDF2;
  border-radius: 8px;
  padding: 8px 10px;
  outline: none;
}
.lm-rename-actions {
  display: flex; gap: 8px;
  margin-top: 8px;
}
.lm-btn {
  flex: 1;
  padding: 8px;
  text-align: center;
  background: #FFFFFF;
  color: #6B7280;
  font-size: 13px;
  border-radius: 8px;
  cursor: pointer;
  border: 1px solid #EAEDF2;
}
.lm-btn-primary {
  background: #2563EB;
  color: #FFFFFF;
  border: none;
  font-weight: 600;
}
</style>
