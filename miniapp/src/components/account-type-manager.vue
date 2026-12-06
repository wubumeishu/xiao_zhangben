<!-- 账户类型管理弹层（视觉/交互 100% 对齐 category-manager.vue） -->
<template>
  <view class="atm-sheet" @click.stop>
    <view class="atm-head">
      <text class="atm-title">账户类型管理</text>
      <view class="atm-close" @click="$emit('close')"><text>✕</text></view>
    </view>

    <!-- 单一平铺列表（所有类型地位平等） -->
    <view class="atm-list">
      <view
        v-for="t in typeList"
        :key="t.name"
        class="atm-item"
        :class="{ 'is-editing': editingName === t.name }"
      >
        <template v-if="editingName === t.name">
          <!-- 编辑态：名称 + emoji -->
          <view class="atm-edit-row">
            <input class="atm-edit-name" v-model="editForm.name" placeholder="名称" />
            <input class="atm-edit-icon" v-model="editForm.icon" placeholder="emoji" maxlength="2" />
          </view>
          <view class="atm-item-actions">
            <view class="atm-act" @click="editingName = null"><text>取消</text></view>
            <view class="atm-act atm-act-ok" @click="saveEdit"><text>保存</text></view>
          </view>
        </template>
        <template v-else>
          <view class="atm-dot" :style="{ background: t.iconBg }">
            <text>{{ t.icon }}</text>
          </view>
          <text class="atm-name">{{ t.name }}</text>
          <text v-if="usageCount(t.name) > 0" class="atm-usage">{{ usageCount(t.name) }} 个账户</text>
          <view class="atm-item-actions" @click.stop>
            <view class="atm-act" @click="startEdit(t)"><text>✎</text></view>
            <view class="atm-act atm-act-del" @click="confirmDelete(t)"><text>🗑</text></view>
          </view>
        </template>
      </view>
    </view>

    <!-- 新建 -->
    <view class="atm-create" @click="startCreate">
      <text>＋ 新建类型</text>
    </view>
    <view v-if="creating" class="atm-create-form">
      <view class="atm-form-row">
        <input class="atm-form-input" v-model="newType.name" placeholder="类型名称" />
        <input class="atm-form-icon" v-model="newType.icon" placeholder="emoji" maxlength="2" />
      </view>
      <view class="atm-item-actions">
        <view class="atm-act" @click="creating = false"><text>取消</text></view>
        <view class="atm-act atm-act-ok" @click="doCreate"><text>创建</text></view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, reactive, computed } from 'vue'
import { useLedgerStore } from '../store/ledger.js'
import { kvGet, kvSet } from '../utils/storage.js'

const LS_KEY = 'xzb_account_types'
const DEFAULT_TYPES = [
  { name: '现金', icon: '💵' },
  { name: '银行卡', icon: '💳' },
  { name: '支付宝', icon: '🔵' },
  { name: '微信', icon: '🟢' },
  { name: '信用卡', icon: '🏦' },
]

function loadTypes() {
  try {
    const raw = kvGet(LS_KEY)
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr) && arr.length > 0) return arr
    }
  } catch (e) {}
  // 首次写入默认 5 项
  saveTypes(DEFAULT_TYPES)
  return DEFAULT_TYPES.slice()
}
function saveTypes(list) {
  try { kvSet(LS_KEY, JSON.stringify(list)) } catch (e) {}
}

export default {
  name: 'AccountTypeManager',
  emits: ['close'],
  setup(props, { emit }) {
    const store = useLedgerStore()

    // 类型列表（localStorage 持久化）
    const typeList = ref(loadTypes())

    function usageCount(name) {
      return store.accounts.filter((a) => a.type === name && a.deleted_at == null).length
    }

    // iconBg：emoji 无颜色字段，用浅灰底
    const bgOf = (icon) => '#F7F8FA'

    // 编辑
    const editingName = ref(null)
    const editForm = reactive({ name: '', icon: '' })
    function startEdit(t) {
      editingName.value = t.name
      editForm.name = t.name
      editForm.icon = t.icon || '•'
    }
    function saveEdit() {
      const oldName = editingName.value
      const newName = editForm.name.trim()
      editingName.value = null
      if (!newName) return
      const list = typeList.value
      const idx = list.findIndex((t) => t.name === oldName)
      if (idx < 0) return
      // 改名
      if (newName !== oldName) {
        list[idx] = { name: newName, icon: editForm.icon || '•' }
        // 重命名所有使用该类型的账户
        for (const a of store.accounts) {
          if (a.type === oldName && a.deleted_at == null) {
            store.updateAccount(a.id, { type: newName })
          }
        }
      } else {
        // 仅改 emoji
        list[idx] = { name: oldName, icon: editForm.icon || '•' }
      }
      saveTypes(list)
      uni.showToast({ title: '已保存', icon: 'success' })
    }

    // 删除（至少保留 1 个类型）
    function confirmDelete(t) {
      if (typeList.value.length <= 1) {
        uni.showToast({ title: '至少保留 1 个类型', icon: 'none' })
        return
      }
      const count = usageCount(t.name)
      const msg = count > 0
        ? '「' + t.name + '」正被 ' + count + ' 个账户使用。删除后这些账户类型将改为"其他"（不删除账户本身）。确定？'
        : '确定删除「' + t.name + '」？'
      uni.showModal({
        title: '删除类型',
        content: msg,
        confirmText: '删除',
        confirmColor: '#EF4444',
        success: async (res) => {
          if (res.confirm) {
            if (count > 0) {
              for (const a of store.accounts) {
                if (a.type === t.name && a.deleted_at == null) {
                  await store.updateAccount(a.id, { type: '其他' })
                }
              }
            }
            typeList.value = typeList.value.filter((x) => x.name !== t.name)
            saveTypes(typeList.value)
            uni.showToast({ title: '已删除', icon: 'success' })
          }
        },
      })
    }

    // 新建
    const creating = ref(false)
    const newType = reactive({ name: '', icon: '•' })
    function startCreate() {
      newType.name = ''
      newType.icon = '•'
      creating.value = true
    }
    function doCreate() {
      const name = newType.name.trim()
      if (!name) {
        uni.showToast({ title: '请输入类型名称', icon: 'none' })
        return
      }
      if (typeList.value.some((t) => t.name === name)) {
        uni.showToast({ title: '类型已存在', icon: 'none' })
        return
      }
      typeList.value.push({ name, icon: newType.icon || '•' })
      saveTypes(typeList.value)
      creating.value = false
      uni.showToast({ title: '已创建', icon: 'success' })
    }

    return {
      typeList, usageCount,
      editingName, editForm, startEdit, saveEdit,
      confirmDelete,
      creating, newType, startCreate, doCreate,
    }
  },
}
</script>

<style scoped>
/* 100% 对齐 category-manager.vue 视觉 */
.atm-sheet {
  width: 100%; max-width: 420px;
  background: var(--xzb-bg-card);
  border-radius: 14px;
  padding: 14px;
  max-height: 80vh;
  overflow-y: auto;
}
.atm-head {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 12px;
}
.atm-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.atm-close {
  width: 28px; height: 28px;
  border-radius: 8px;
  background: var(--xzb-bg-page);
  color: var(--xzb-text-secondary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  font-size: 12px;
}

.atm-list { display: flex; flex-direction: column; gap: 4px; }
.atm-item {
  display: flex; align-items: center; gap: 10px;
  padding: 9px 10px;
  border-radius: 8px;
}
.atm-item.is-editing { background: var(--xzb-bg-page); }
.atm-dot {
  width: 32px; height: 32px; border-radius: 8px;
  display: flex; align-items: center; justify-content: center;
  font-size: 15px;
  flex-shrink: 0;
  background: var(--xzb-bg-page);
}
.atm-name { flex: 1; font-size: 13px; color: var(--xzb-text-primary); font-weight: 500; }
.atm-usage { font-size: 11px; color: var(--xzb-text-muted); flex-shrink: 0; }
.atm-item-actions { display: flex; gap: 6px; flex-shrink: 0; }
.atm-act {
  width: 26px; height: 26px;
  border-radius: 6px;
  background: var(--xzb-bg-page);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  font-size: 11px;
  color: var(--xzb-text-secondary);
}
.atm-act:active { background: var(--xzb-border); }
.atm-act-del { background: var(--xzb-expense-card-bg); }
.atm-act-del:active { background: #FECACA; }
.atm-act-ok {
  width: auto;
  padding: 0 12px;
  background: var(--xzb-primary);
  color: var(--xzb-primary-text, #FFFFFF);
  font-weight: 600;
}

/* 编辑态 */
.atm-edit-row {
  display: flex; align-items: center; gap: 8px;
  flex: 1;
}
.atm-edit-name {
  flex: 1;
  font-size: 13px;
  color: var(--xzb-text-primary);
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 6px;
  padding: 6px 8px;
  outline: none;
}
.atm-edit-icon {
  width: 48px;
  font-size: 13px;
  color: var(--xzb-text-primary);
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 6px;
  padding: 6px 8px;
  text-align: center;
  outline: none;
}

/* 新建 */
.atm-create {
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
.atm-create-form {
  margin-top: 10px;
  padding: 10px;
  background: var(--xzb-bg-page);
  border-radius: 10px;
}
.atm-form-row {
  display: flex; align-items: center; gap: 8px;
  margin-bottom: 8px;
}
.atm-form-input {
  flex: 1;
  font-size: 13px;
  color: var(--xzb-text-primary);
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 6px;
  padding: 7px 10px;
  outline: none;
}
.atm-form-icon {
  width: 52px;
  font-size: 13px;
  color: var(--xzb-text-primary);
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 6px;
  padding: 7px 8px;
  text-align: center;
  outline: none;
}
</style>