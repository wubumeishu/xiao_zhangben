<!-- 分类管理弹层：按支出/收入查看 + 新建(名称+emoji+颜色) + 编辑 + 软删除 -->
<template>
  <view class="cm-sheet" @click.stop>
    <view class="cm-head">
      <text class="cm-title">分类管理</text>
      <view class="cm-close" @click="$emit('close')"><text>✕</text></view>
    </view>

    <!-- 支出/收入切换 -->
    <view class="cm-seg">
      <view class="cm-seg-item" :class="{ 'is-active': tab === 'expense' }" @click="tab = 'expense'">
        <text>支出分类</text>
      </view>
      <view class="cm-seg-item" :class="{ 'is-active': tab === 'income' }" @click="tab = 'income'">
        <text>收入分类</text>
      </view>
    </view>

    <!-- 分类列表 -->
    <view class="cm-list">
      <view
        v-for="c in filteredCats"
        :key="c.id"
        class="cm-item"
        :class="{ 'is-editing': editingId === c.id }"
      >
        <template v-if="editingId === c.id">
          <!-- 编辑态 -->
          <view class="cm-edit-row">
            <input class="cm-edit-name" v-model="editForm.name" placeholder="名称" />
            <input class="cm-edit-icon" v-model="editForm.icon" placeholder="emoji" maxlength="2" />
            <picker :range="colorOptions" @change="onColorPick">
              <view class="cm-color-dot" :style="{ background: editForm.color }"></view>
            </picker>
          </view>
          <view class="cm-item-actions">
            <view class="cm-act" @click="editingId = null"><text>取消</text></view>
            <view class="cm-act cm-act-ok" @click="saveEdit"><text>保存</text></view>
          </view>
        </template>
        <template v-else>
          <view class="cm-dot" :style="{ background: c.color + '18', color: c.color }">
            <text>{{ c.icon }}</text>
          </view>
          <text class="cm-name">{{ c.name }}</text>
          <view class="cm-item-actions" @click.stop>
            <view class="cm-act" @click="startEdit(c)"><text>✎</text></view>
            <view class="cm-act cm-act-del" @click="confirmDelete(c)"><text>🗑</text></view>
          </view>
        </template>
      </view>
      <!-- 当前账本该类型分类为空：一键补全默认分类（修复此前建好的空账本） -->
      <view v-if="filteredCats.length === 0 && canReseed" class="cm-reseed" @click="reseed">
        <text>🧩 一键补全默认分类</text>
      </view>
    </view>

    <!-- 新建 -->
    <view class="cm-create" @click="startCreate">
      <text>＋ 新建分类</text>
    </view>
    <view v-if="creating" class="cm-create-form">
      <view class="cm-form-row">
        <input class="cm-form-input" v-model="newCat.name" placeholder="分类名称" />
        <input class="cm-form-icon" v-model="newCat.icon" placeholder="emoji" maxlength="2" />
        <picker :range="colorOptions" @change="onNewColorPick">
          <view class="cm-color-dot" :style="{ background: newCat.color }"></view>
        </picker>
      </view>
      <view class="cm-item-actions">
        <view class="cm-act" @click="creating = false"><text>取消</text></view>
        <view class="cm-act cm-act-ok" @click="doCreate"><text>创建</text></view>
      </view>
    </view>
  </view>
</template>

<script>
import { ref, computed, reactive } from 'vue'
import { useLedgerStore } from '../store/ledger.js'

const COLOR_OPTIONS = [
  '#F59E0B', '#3B82F6', '#EC4899', '#8B5CF6', '#EF4444',
  '#10B981', '#06B6D4', '#6366F1', '#F97316', '#9CA3AF',
]

export default {
  name: 'CategoryManager',
  emits: ['close'],
  setup(props, { emit }) {
    const store = useLedgerStore()
    const tab = ref('expense')

    const filteredCats = computed(() => {
      return store.activeCategories
        .filter((c) => c.type === tab.value)
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
    })
    // 该账本两类分类都为空时，才允许一键补全默认分类
    const canReseed = computed(() => {
      const active = store.ledgers.find((l) => l.id === store.activeLedgerId)
      if (!active) return false
      const has = store.categories.filter((c) => c.ledger_id === active.id && c.deleted_at == null)
      return has.length === 0
    })
    async function reseed() {
      const r = await store.seedLedgerContent(store.activeLedgerId)
      uni.showToast({
        title: '已补全默认分类（' + (r.cats + r.accts) + ' 项）',
        icon: 'success',
      })
      tab.value = 'expense'
    }

    const colorOptions = computed(() => COLOR_OPTIONS)

    // 编辑
    const editingId = ref(null)
    const editForm = reactive({ name: '', icon: '', color: COLOR_OPTIONS[0] })
    function startEdit(c) {
      editingId.value = c.id
      editForm.name = c.name
      editForm.icon = c.icon
      editForm.color = c.color || COLOR_OPTIONS[0]
    }
    function onColorPick(e) {
      editForm.color = COLOR_OPTIONS[e.detail.value]
    }
    async function saveEdit() {
      const id = editingId.value
      editingId.value = null
      if (!id) return
      await store.updateCategory(id, {
        name: editForm.name.trim() || '未命名',
        icon: editForm.icon || '•',
        color: editForm.color,
      })
      uni.showToast({ title: '已保存', icon: 'success' })
    }

    // 删除
    function confirmDelete(c) {
      uni.showModal({
        title: '删除分类',
        content: '确定删除「' + c.name + '」？已关联的流水将保留（分类显示为"未知"）。',
        confirmText: '删除',
        confirmColor: '#EF4444',
        success: (res) => {
          if (res.confirm) {
            store.deleteCategory(c.id)
            uni.showToast({ title: '已删除', icon: 'success' })
          }
        },
      })
    }

    // 新建
    const creating = ref(false)
    const newCat = reactive({ name: '', icon: '•', color: COLOR_OPTIONS[0] })
    function startCreate() {
      newCat.name = ''
      newCat.icon = '•'
      newCat.color = COLOR_OPTIONS[0]
      creating.value = true
    }
    function onNewColorPick(e) {
      newCat.color = COLOR_OPTIONS[e.detail.value]
    }
    async function doCreate() {
      const name = newCat.name.trim()
      if (!name) {
        uni.showToast({ title: '请输入分类名称', icon: 'none' })
        return
      }
      await store.createCategory(name, tab.value, newCat.icon || '•', newCat.color)
      creating.value = false
      uni.showToast({ title: '已创建', icon: 'success' })
    }

    return {
      tab, filteredCats, colorOptions, canReseed, reseed,
      editingId, editForm, startEdit, onColorPick, saveEdit,
      confirmDelete,
      creating, newCat, startCreate, onNewColorPick, doCreate,
    }
  },
}
</script>

<style scoped>
.cm-sheet {
  width: 100%; max-width: 420px;
  background: var(--xzb-bg-card);
  border-radius: 14px;
  padding: 14px;
  max-height: 80vh;
  overflow-y: auto;
}
.cm-head {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 12px;
}
.cm-title { font-size: 15px; font-weight: 700; color: var(--xzb-text-primary); }
.cm-close {
  width: 28px; height: 28px;
  border-radius: 8px;
  background: var(--xzb-bg-page);
  color: var(--xzb-text-secondary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  font-size: 12px;
}

.cm-seg {
  display: flex;
  background: var(--xzb-bg-page);
  border-radius: 10px;
  overflow: hidden;
  margin-bottom: 12px;
}
.cm-seg-item {
  flex: 1;
  text-align: center;
  padding: 8px 0;
  font-size: 13px;
  color: var(--xzb-text-secondary);
  cursor: pointer;
}
.cm-seg-item.is-active {
  background: var(--xzb-bg-card);
  color: var(--xzb-primary);
  font-weight: 600;
  border-radius: 10px;
}

.cm-list { display: flex; flex-direction: column; gap: 4px; }
.cm-item {
  display: flex; align-items: center; gap: 10px;
  padding: 9px 10px;
  border-radius: 8px;
}
.cm-item.is-editing { background: var(--xzb-bg-page); }
.cm-dot {
  width: 32px; height: 32px; border-radius: 8px;
  display: flex; align-items: center; justify-content: center;
  font-size: 15px;
  flex-shrink: 0;
}
.cm-name { flex: 1; font-size: 13px; color: var(--xzb-text-primary); font-weight: 500; }
.cm-item-actions { display: flex; gap: 6px; }
.cm-act {
  width: 26px; height: 26px;
  border-radius: 6px;
  background: var(--xzb-bg-page);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  font-size: 11px;
  color: var(--xzb-text-secondary);
}
.cm-act:active { background: var(--xzb-border); }
.cm-act-del { background: var(--xzb-expense-card-bg); }
.cm-act-del:active { background: #FECACA; }
.cm-act-ok {
  width: auto;
  padding: 0 12px;
  background: var(--xzb-primary);
  color: var(--xzb-primary-text, #FFFFFF);
  font-weight: 600;
}

/* 编辑态 */
.cm-edit-row {
  display: flex; align-items: center; gap: 8px;
  flex: 1;
}
.cm-edit-name {
  flex: 1;
  font-size: 13px;
  color: var(--xzb-text-primary);
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 6px;
  padding: 6px 8px;
  outline: none;
}
.cm-edit-icon {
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

.cm-color-dot {
  width: 24px; height: 24px;
  border-radius: 50%;
  cursor: pointer;
  border: 2px solid var(--xzb-bg-card);
  box-shadow: 0 0 0 1px var(--xzb-border);
  flex-shrink: 0;
}

/* 新建 */
.cm-reseed {
  margin-top: 8px; padding: 10px; text-align: center;
  color: var(--xzb-primary); font-size: 13px; font-weight: 600; cursor: pointer;
  border: 1px dashed var(--xzb-ai-banner-border); border-radius: 8px; background: #F5F9FF;
}
.cm-reseed:active { background: var(--xzb-primary-bg); }
.cm-create {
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
.cm-create-form {
  margin-top: 10px;
  padding: 10px;
  background: var(--xzb-bg-page);
  border-radius: 10px;
}
.cm-form-row {
  display: flex; align-items: center; gap: 8px;
  margin-bottom: 8px;
}
.cm-form-input {
  flex: 1;
  font-size: 13px;
  color: var(--xzb-text-primary);
  background: var(--xzb-bg-card);
  border: 1px solid var(--xzb-border);
  border-radius: 6px;
  padding: 7px 10px;
  outline: none;
}
.cm-form-icon {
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
