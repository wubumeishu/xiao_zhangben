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
          <view v-if="!l.is_default" class="lm-act lm-act-merge" @click="startMerge(l)"><text title="合并到…">⇥</text></view>
          <view v-if="!l.is_default" class="lm-act lm-act-def" @click="doSetDefault(l)"><text title="设为默认">★</text></view>
          <view v-if="ledgers.length >= 2" class="lm-act lm-act-del" @click="confirmDelete(l)"><text title="删除">🗑</text></view>
        </view>
      </view>
    </view>

    <!-- 合并目标选择（常驻「合并到…」，账本数 >= 2 时可用） -->
    <view v-if="mergingSource" class="lm-rename">
      <text class="lm-merge-title">把「{{ nameOf(mergingSource) }}」合并到…</text>
      <view
        v-for="l in ledgers"
        :key="l.id"
        v-show="l.id !== mergingSource"
        class="lm-merge-item"
        @click="confirmMerge(l.id)"
      >
        <text class="lm-icon">{{ l.icon }}</text>
        <text class="lm-name">{{ l.name }}</text>
        <text v-if="l.is_default" class="lm-tag">默认</text>
      </view>
      <view class="lm-merge-actions">
        <view class="lm-btn" @click="mergingSource = null"><text>取消</text></view>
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
import { ref, computed, onMounted } from 'vue'
import { useLedgerStore } from '../store/ledger.js'
import { mergeLedgerIntoTarget } from '../services/syncEngine.js'

export default {
  name: 'LedgerManager',
  emits: ['close', 'switched'],
  setup(props, { emit }) {
    const store = useLedgerStore()

    const ledgers = computed(() => store.ledgers.filter((l) => l.deleted_at == null))
    const activeId = computed(() => store.activeLedgerId)

    // 初始化兜底：仅剩 1 个未删除账本且非默认时，自动设为默认 + 激活
    onMounted(async () => {
      const alive = store.ledgers.filter((l) => l.deleted_at == null)
      if (alive.length === 1 && alive[0].is_default !== true) {
        await store.ensureLastLedgerDefault()
      }
    })

    function nameOf(id) {
      if (!id) return ''
      const l = store.ledgers.find((x) => x.id === id)
      return l ? l.name : ''
    }
    // 该账本下有效流水数（用于删除提示）
    function txCount(id) {
      return store.transactions.filter((t) => t.ledger_id === id && t.deleted_at == null).length
    }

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

    // 删除（账本数 >= 2 时任意账本可删；按流水数给不同提示）
    function confirmDelete(l) {
      const n = txCount(l.id)
      const content = n === 0
        ? '确定删除账本「' + l.name + '」？'
        : '账本「' + l.name + '」包含 ' + n + ' 笔流水，删除后账本与流水将一并移除。如需保留流水请先使用『合并』功能，确定仍要删除？'
      uni.showModal({
        title: '删除账本',
        content,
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

    // 设为默认
    function doSetDefault(l) {
      if (l.is_default) return
      store.setDefaultLedger(l.id)
      uni.showToast({ title: '已设为默认', icon: 'success' })
    }

    // 合并到…（账本数 >= 2 时每个账本可发起，复用通用 mergeLedgerIntoTarget）
    const mergingSource = ref(null)
    function startMerge(l) {
      if (ledgers.value.length < 2) return
      mergingSource.value = l.id
    }
    function confirmMerge(targetId) {
      const src = mergingSource.value
      mergingSource.value = null
      if (!src || src === targetId) return
      uni.showModal({
        title: '合并账本',
        content: '把「' + nameOf(src) + '」的流水与预算合并进「' + nameOf(targetId) + '」？合并后源账本将被移除（云端同步删除）。',
        confirmText: '合并',
        success: (res) => {
          if (res.confirm) {
            // 本地合并 + 标 dirty；已登录时由同步引擎防抖自动推上云（云端同步删除源账本）
            mergeLedgerIntoTarget(src, targetId, { userId: null, pushDirty: false }).then(() => {
              uni.showToast({ title: '已合并', icon: 'success' })
              emit('switched', targetId)
            })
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
      nameOf, txCount,
      renamingId, renameVal, startRename, doRename,
      confirmDelete, doSetDefault,
      mergingSource, startMerge, confirmMerge,
      creating, createName, startCreate, doCreate,
    }
  },
}
</script>

<style scoped>
.lm-sheet {
  width: 100%; max-width: 360px;
  background: var(--xzb-bg-card);
  border-radius: 14px;
  padding: 14px;
  max-height: 80vh;
  overflow-y: auto;
}
.lm-head {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 12px;
}
.lm-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.lm-close {
  width: 28px; height: 28px;
  border-radius: 8px;
  background: var(--xzb-bg-page);
  color: var(--xzb-text-secondary);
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
.lm-item:active { background: var(--xzb-bg-page); }
.lm-item.is-active { background: var(--xzb-primary-bg); border-color: var(--xzb-ai-banner-border); }
.lm-icon { font-size: 20px; }
.lm-name { font-size: 14px; color: var(--xzb-text-primary); font-weight: 500; flex: 1; }
.lm-tag {
  font-size: 10px; color: var(--xzb-primary);
  background: var(--xzb-primary-bg);
  padding: 2px 6px; border-radius: 4px;
}
.lm-actions { display: flex; gap: 6px; }
.lm-act {
  width: 26px; height: 26px;
  border-radius: 6px;
  background: var(--xzb-bg-page);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  font-size: 12px;
}
.lm-act:active { background: var(--xzb-border); }
.lm-act-del { background: var(--xzb-expense-card-bg); }
.lm-act-del:active { background: #FECACA; }
.lm-act-merge { background: var(--xzb-primary-bg); }
.lm-act-merge:active { background: var(--xzb-primary-bg); }
.lm-act-def { background: #FFF7E6; }
.lm-act-def:active { background: #FDE7C4; }
.lm-merge-title { font-size: 12px; color: var(--xzb-text-secondary); font-weight: 600; display: block; margin-bottom: 8px; }
.lm-merge-item {
  display: flex; align-items: center; gap: 8px;
  padding: 9px 10px; border-radius: 8px; cursor: pointer;
  background: var(--xzb-bg-page); margin-bottom: 6px;
}
.lm-merge-item:active { background: var(--xzb-primary-bg); }
.lm-merge-actions { display: flex; margin-top: 4px; }

.lm-create {
  margin-top: 10px;
  padding: 10px;
  text-align: center;
  color: var(--xzb-primary);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  border: 1px dashed var(--xzb-ai-banner-border);
  border-radius: 10px;
}

.lm-rename {
  margin-top: 10px;
  padding: 10px;
  background: var(--xzb-bg-page);
  border-radius: 10px;
}
.lm-input {
  width: 100%;
  font-size: 14px;
  color: var(--xzb-text-primary);
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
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
  background: var(--xzb-bg-card);
  color: var(--xzb-text-secondary);
  font-size: 13px;
  border-radius: 8px;
  cursor: pointer;
  border: 1px solid var(--xzb-border);
}
.lm-btn-primary {
  background: var(--xzb-primary);
  color: var(--xzb-primary-text, #FFFFFF);
  border: none;
  font-weight: 600;
}
</style>
