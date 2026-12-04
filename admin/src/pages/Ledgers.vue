<template>
  <div class="page">
    <!-- 搜索框 -->
    <div class="card filter-bar">
      <input v-model.trim="q" class="input filter-input" placeholder="按账本名 / 归属用户名搜索" @keyup.enter="load(1)" />
      <button class="btn-primary" @click="load(1)">查询</button>
    </div>

    <!-- 表格 -->
    <div class="card table-card">
      <table class="admin">
        <thead>
          <tr>
            <th>账本名称</th>
            <th>归属用户</th>
            <th>默认</th>
            <th class="num">有效流水</th>
            <th>最后更新</th>
            <th>状态</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="l in items" :key="l.id">
            <td class="ledger-name">{{ l.name }}</td>
            <td>{{ l.owner_username || '未知' }}</td>
            <td>
              <span v-if="l.is_default" class="badge badge-default">默认</span>
              <span v-else class="dim">-</span>
            </td>
            <td class="num">{{ l.transaction_count }}</td>
            <td class="dim">{{ formatTs(l.updated_at) }}</td>
            <td>
              <span v-if="l.deleted_at" class="badge badge-deleted">已删除</span>
              <span v-else class="badge badge-active">正常</span>
            </td>
          </tr>
          <tr v-if="!items.length">
            <td colspan="6" class="dim empty">暂无账本</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 分页 -->
    <div class="pagination" v-if="total > 0">
      <span class="dim">共 {{ total }} 个</span>
      <button class="btn-ghost" :disabled="page <= 1" @click="load(page - 1)">上一页</button>
      <span class="dim">第 {{ page }} / {{ Math.max(1, Math.ceil(total / pageSize)) }} 页</span>
      <button class="btn-ghost" :disabled="page * pageSize >= total" @click="load(page + 1)">下一页</button>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { getLedgers } from '../api/client'

const q = ref('')
const page = ref(1)
const pageSize = 20

const items = ref([])
const total = ref(0)

function formatTs(ms) {
  if (!ms) return '-'
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

async function load(p) {
  if (p) page.value = p
  try {
    const data = await getLedgers({ q: q.value || undefined, page: page.value, pageSize })
    items.value = data.items || []
    total.value = data.total || 0
  } catch (e) {
    items.value = []
  }
}

onMounted(() => load())
defineExpose({ refresh: () => load() })
</script>

<style scoped>
.page { display: flex; flex-direction: column; gap: 14px; }
.filter-bar { display: flex; gap: 10px; align-items: center; padding: 14px 16px; }
.filter-input { flex: 1; max-width: 380px; }
.table-card { overflow: auto; padding: 0; }
.ledger-name { font-weight: 500; }
.dim { color: var(--color-text-sub); font-size: 13px; }
.empty { text-align: center; padding: 30px; }
.pagination { display: flex; align-items: center; gap: 10px; padding: 4px 0; }
</style>
