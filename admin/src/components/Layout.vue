<template>
  <div class="layout">
    <!-- 左侧 220px 导航 -->
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-mark"><span>¥</span></div>
        <span class="brand-name">小账本 · 管理端</span>
      </div>

      <nav class="nav">
        <router-link to="/overview" class="sidebar-link" :class="{ 'is-active': $route.name === 'overview' }">
          <span class="nav-icon">📊</span><span>总览看板</span>
        </router-link>
        <router-link to="/users" class="sidebar-link" :class="{ 'is-active': $route.name === 'users' }">
          <span class="nav-icon">👥</span><span>用户管理</span>
        </router-link>
        <router-link to="/ledgers" class="sidebar-link" :class="{ 'is-active': $route.name === 'ledgers' }">
          <span class="nav-icon">📚</span><span>账本概览</span>
        </router-link>
      </nav>

      <div class="sidebar-foot">
        <div class="sync-pill">
          <span class="sync-name">管理员模式</span>
        </div>
      </div>
    </aside>

    <!-- 右侧主区 -->
    <div class="main">
      <!-- 顶部栏 -->
      <header class="topbar">
        <h1 class="topbar-title">{{ pageTitle }}</h1>
        <div class="topbar-right">
          <span class="admin-name">{{ auth.displayName || 'admin' }}</span>
          <button class="btn-ghost" @click="$emit('refresh')"><span>🔄</span><span>刷新数据</span></button>
          <button class="btn-ghost" @click="onLogout"><span>退出</span></button>
        </div>
      </header>

      <main class="content">
        <router-view />
      </main>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '../store/auth'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()

const pageTitle = computed(() => {
  return (route.meta && route.meta.title) || '总览看板'
})

function onLogout() {
  auth.logout()
  router.push('/login')
}

defineEmits(['refresh'])
</script>

<style scoped>
.layout { display: flex; height: 100vh; overflow: hidden; background: var(--color-bg); }

.sidebar {
  width: 220px; flex-shrink: 0;
  background: var(--color-card);
  border-right: 1px solid var(--color-border);
  display: flex; flex-direction: column;
}
.brand { display: flex; align-items: center; gap: 10px; padding: 18px 16px 14px; }
.brand-mark {
  width: 34px; height: 34px; border-radius: 10px;
  background: linear-gradient(135deg, #3B82F6, #2563EB);
  color: #fff; font-weight: 700; font-size: 18px;
  display: flex; align-items: center; justify-content: center;
}
.brand-name { font-size: 15px; font-weight: 600; color: var(--color-text); }

.nav { padding: 8px 10px; flex: 1; display: flex; flex-direction: column; gap: 4px; }
.sidebar-foot { padding: 12px 14px; border-top: 1px solid var(--color-border); }
.sync-pill { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: #F3F4F6; border-radius: 999px; }
.sync-name { font-size: 12px; color: var(--color-text-sub); }

.main { flex: 1; display: flex; flex-direction: column; overflow: hidden; }
.topbar {
  height: 56px; flex-shrink: 0;
  background: var(--color-card);
  border-bottom: 1px solid var(--color-border);
  display: flex; align-items: center; justify-content: space-between;
  padding: 0 20px;
}
.topbar-title { font-size: 17px; font-weight: 600; margin: 0; color: var(--color-text); }
.topbar-right { display: flex; align-items: center; gap: 12px; }
.admin-name { font-size: 13px; color: var(--color-text-sub); }
.btn-ghost span + span { margin-left: 6px; }

.content { flex: 1; overflow: auto; padding: 20px; }
</style>
