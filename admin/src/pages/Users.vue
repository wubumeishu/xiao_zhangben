<template>
  <div class="page">
    <!-- 筛选条 -->
    <div class="card filter-bar">
      <input v-model.trim="q" class="input filter-input" placeholder="按用户名 / 邮箱搜索" @keyup.enter="load(1)" />
      <select v-model="status" class="input filter-select" @change="load(1)">
        <option value="all">全部状态</option>
        <option value="active">正常</option>
        <option value="disabled">已禁用</option>
      </select>
      <button class="btn-primary" @click="load(1)">查询</button>
    </div>

    <!-- 表格 -->
    <div class="card table-card">
      <table class="admin">
        <thead>
          <tr>
            <th>用户</th>
            <th>角色</th>
            <th>状态</th>
            <th class="num">账本</th>
            <th class="num">流水</th>
            <th>注册时间</th>
            <th>最后登录</th>
            <th class="actions-col">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="u in items" :key="u.id">
            <td>
              <div class="user-cell">
                <div class="user-name">{{ u.username || '-' }}</div>
                <div class="user-email">{{ u.email || u.phone || '无邮箱' }}</div>
              </div>
            </td>
            <td>
              <span v-if="u.role === 'admin'" class="badge badge-admin">管理员</span>
              <span v-else class="badge badge-user">普通用户</span>
            </td>
            <td>
              <span v-if="u.is_active" class="badge badge-active">正常</span>
              <span v-else class="badge badge-disabled">已禁用</span>
            </td>
            <td class="num">{{ u.ledger_count }}</td>
            <td class="num">{{ u.transaction_count }}</td>
            <td class="dim">{{ formatTs(u.created_at) }}</td>
            <td class="dim">{{ u.last_login_at ? formatTs(u.last_login_at) : '从未' }}</td>
            <td class="actions">
              <template v-if="canManage(u)">
                <button
                  class="btn-ghost"
                  :disabled="actionLoading === u.id"
                  @click="toggleActive(u)"
                >{{ u.is_active ? '禁用' : '启用' }}</button>
                <button class="btn-ghost" :disabled="actionLoading === u.id" @click="openReset(u)">重置密码</button>
                <button class="btn-danger" :disabled="actionLoading === u.id" @click="onDelete(u)">删除</button>
              </template>
              <template v-else>
                <span class="dim self-note">
                  {{ u.id === auth.user?.id ? '当前登录账号' : '其他管理员' }}
                </span>
              </template>
            </td>
          </tr>
          <tr v-if="!items.length && !loading">
            <td colspan="8" class="dim empty">暂无用户</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 分页 -->
    <div class="pagination" v-if="total > 0">
      <span class="dim">共 {{ total }} 人</span>
      <button class="btn-ghost" :disabled="page <= 1" @click="load(page - 1)">上一页</button>
      <span class="dim">第 {{ page }} / {{ Math.max(1, Math.ceil(total / pageSize)) }} 页</span>
      <button class="btn-ghost" :disabled="page * pageSize >= total" @click="load(page + 1)">下一页</button>
    </div>

    <!-- 重置密码弹窗 -->
    <div v-if="resetTarget" class="modal-mask" @click.self="resetTarget = null">
      <div class="modal">
        <h3>重置密码 - {{ resetTarget.username || resetTarget.email }}</h3>
        <p class="dim">输入新的登录密码（至少 6 位），该用户立即用新密码登录。</p>
        <input v-model.trim="newPassword" class="input" type="password" placeholder="新密码（≥6 位）" />
        <div class="modal-actions">
          <button class="btn-ghost" @click="resetTarget = null">取消</button>
          <button class="btn-primary" :disabled="!newPassword || newPassword.length < 6 || actionLoading === 'reset'" @click="doReset">确认重置</button>
        </div>
      </div>
    </div>

    <!-- 删除确认弹窗 -->
    <div v-if="deleteTarget" class="modal-mask" @click.self="deleteTarget = null">
      <div class="modal danger">
        <h3>删除账号 - {{ deleteTarget.username || deleteTarget.email }}</h3>
        <p class="dim">将彻底清理该用户及其名下独占账本与全部数据，操作不可撤销。确定继续？</p>
        <div class="modal-actions">
          <button class="btn-ghost" @click="deleteTarget = null">取消</button>
          <button class="btn-danger" :disabled="actionLoading === 'del'" @click="doDelete">确认删除</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, watch, onBeforeUnmount } from 'vue'
import { getUsers, updateUser, resetUserPassword, deleteUser } from '../api/client'
import { useAuthStore } from '../store/auth'

const auth = useAuthStore()

const q = ref('')
const status = ref('all')
const page = ref(1)
const pageSize = 20

const items = ref([])
const total = ref(0)
const loading = ref(false)
const actionLoading = ref(null)

const resetTarget = ref(null)
const newPassword = ref('')
const deleteTarget = ref(null)

function formatTs(ms) {
  if (!ms) return '-'
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

function canManage(u) {
  if (u.role === 'admin') return false  // 不能动其他管理员
  if (u.id === auth.user?.id) return false  // 不能动自己
  return true
}

async function load(p) {
  if (p) page.value = p
  loading.value = true
  try {
    const data = await getUsers({ q: q.value || undefined, status: status.value, page: page.value, pageSize })
    items.value = data.items || []
    total.value = data.total || 0
  } catch (e) {
    items.value = []
  } finally {
    loading.value = false
  }
}

async function toggleActive(u) {
  if (u.is_active) {
    if (!confirm('确定禁用 ' + (u.username || u.email) + '？被禁用后将无法登录。')) return
  }
  actionLoading.value = u.id
  try {
    await updateUser(u.id, { is_active: !u.is_active })
    await load()
  } catch (e) {
    alert(e.message || '操作失败')
  } finally {
    actionLoading.value = null
  }
}

function openReset(u) {
  resetTarget.value = u
  newPassword.value = ''
}

async function doReset() {
  actionLoading.value = 'reset'
  try {
    await resetUserPassword(resetTarget.value.id, newPassword.value)
    alert('密码已重置')
    resetTarget.value = null
  } catch (e) {
    alert(e.message || '重置失败')
  } finally {
    actionLoading.value = null
  }
}

function onDelete(u) {
  deleteTarget.value = u
}

async function doDelete() {
  actionLoading.value = 'del'
  try {
    await deleteUser(deleteTarget.value.id)
    alert('已删除')
    deleteTarget.value = null
    await load()
  } catch (e) {
    alert(e.message || '删除失败')
  } finally {
    actionLoading.value = null
  }
}

onMounted(() => load())
defineExpose({ refresh: () => load() })
</script>

<style scoped>
.page { display: flex; flex-direction: column; gap: 14px; }

.filter-bar {
  display: flex; gap: 10px; align-items: center;
  padding: 14px 16px;
}
.filter-input { flex: 1; max-width: 360px; }
.filter-select { width: 140px; }
table-card { overflow: auto; padding: 0; }
table.admin th, table.admin td { white-space: nowrap; }
table.admin th.num, table.admin td.num { text-align: right; font-variant-numeric: tabular-nums; }
.actions-col { width: 240px; }
.actions { display: flex; gap: 6px; }
.user-cell { display: flex; flex-direction: column; }
.user-name { font-weight: 500; color: var(--color-text); }
.user-email { font-size: 12px; color: var(--color-text-sub); }
.dim { color: var(--color-text-sub); font-size: 13px; }
.empty { text-align: center; padding: 30px; }
.self-note { font-size: 12px; color: #9CA3AF; }

.pagination {
  display: flex; align-items: center; gap: 10px;
  padding: 4px 0;
}

.modal-mask {
  position: fixed; inset: 0;
  background: rgba(17, 24, 39, 0.4);
  display: flex; align-items: center; justify-content: center;
  z-index: 100;
}
.modal {
  width: 100%; max-width: 420px;
  background: #fff; border-radius: 14px;
  padding: 24px 26px;
  box-shadow: 0 8px 30px rgba(17, 24, 39, 0.18);
}
.modal h3 { margin: 0 0 8px; font-size: 16px; font-weight: 600; }
.modal p { margin: 0 0 14px; font-size: 13px; }
.modal .input { width: 100%; margin-bottom: 4px; }
.modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px; }
.modal.danger { border-top: 3px solid var(--color-expense); }
</style>
