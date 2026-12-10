<!-- 主题外观独立页（Phase 6D）：纯白大圆角 / 简约 双主题预览卡 + 当前选中高亮 + 已登录态自动云同步 -->
<template>
  <view class="theme-page" :class="themeStore.themeClass">
    <view class="page-head">
      <text class="page-title">主题外观</text>
      <text class="page-sub">后续新增功能与页面将自动适配所选主题</text>
    </view>

    <view class="theme-cards">
      <view
        v-for="t in themeStore.themes"
        :key="t.id"
        class="theme-card"
        :class="{ 'is-active': themeStore.themeId === t.id }"
        @click="pickTheme(t.id)"
      >
        <view class="theme-preview">
          <view v-for="(c, ci) in t.previewColors" :key="ci" class="theme-swatch" :style="{ background: c }"></view>
        </view>
        <view class="theme-meta">
          <text class="theme-name">{{ t.name }}</text>
          <text class="theme-desc">{{ t.desc }}</text>
        </view>
        <view v-if="themeStore.themeId === t.id" class="theme-check"><text>✓ 当前</text></view>
        <view v-else class="theme-check theme-check-empty"><text>切换</text></view>
      </view>
    </view>

    <!-- 云同步提示（仅已登录态展示，未登录静默本地保存） -->
    <view v-if="auth.isLoggedIn" class="theme-sync-hint">
      <text class="theme-sync-dot"></text>
      <text>主题已自动同步到云端，多端登录将保持一致</text>
    </view>
  </view>
</template>

<script>
import { useThemeStore } from '../store/theme.js'
import { useAuthStore } from '../store/auth.js'
import { updateProfile } from '../api/auth.js'

export default {
  name: 'ThemePage',
  setup() {
    const themeStore = useThemeStore()
    const auth = useAuthStore()

    // 进入页面时：若云端返回的有效 theme 与本地不一致，拉取云端覆盖本地
    async function syncFromCloud() {
      if (!auth.isLoggedIn || !auth.user) return
      const remote = auth.user.theme
      if (remote && remote !== themeStore.themeId) {
        themeStore.setTheme(remote)
        themeStore.applyNativeNavBar()
      }
    }

    // 切换主题：本地立即生效 + 异步同步到云端（已登录态）
    async function pickTheme(id) {
      themeStore.setTheme(id)
      themeStore.applyNativeNavBar()
      if (!auth.isLoggedIn) return
      try {
        const res = await updateProfile({ theme: id })
        if (res && res.ok && res.data && res.data.theme) {
          auth.user = Object.assign({}, auth.user, res.data)
          auth._persist()
        }
      } catch (e) {
        // 静默：云端同步失败不影响本地主题（下次登录 /me 会自动对齐）
      }
    }

    // 进入页面：拉取云端 theme（若 /me 已更新过 user.theme 则直接应用，否则再拉一次）
    if (auth.isLoggedIn && auth.user) {
      syncFromCloud()
    }

    return {
      themeStore, auth, pickTheme,
    }
  },
}
</script>

<style scoped>
.theme-page {
  min-height: 100vh;
  background: var(--xzb-bg-page, #F7F8FA);
  display: flex;
  flex-direction: column;
}
.page-head {
  padding: 16px 16px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.page-title { font-size: 20px; font-weight: 700; color: var(--xzb-text-primary); }
.page-sub { font-size: 11px; color: var(--xzb-text-muted); }

.theme-cards {
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.theme-card {
  display: flex;
  align-items: center;
  gap: 12px;
  background: var(--xzb-bg-card, #FFFFFF);
  border: 2px solid var(--xzb-border, #F0F2F5);
  border-radius: var(--xzb-radius-card, 16px);
  box-shadow: var(--xzb-shadow-card, 0 4px 16px rgba(15, 23, 42, 0.04));
  padding: 14px 16px;
  cursor: pointer;
}
.theme-card.is-active {
  border-color: var(--xzb-primary, #2563EB);
}
.theme-card:active { background: var(--xzb-bg-subtle, #F7F8FA); }

.theme-preview {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}
.theme-swatch {
  width: 20px; height: 20px;
  border-radius: 5px;
  border: 1px solid rgba(15, 23, 42, 0.08);
}
.theme-meta {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.theme-name { font-size: 14px; font-weight: 600; color: var(--xzb-text-primary); }
.theme-desc { font-size: 11px; color: var(--xzb-text-muted); line-height: 1.4; }

.theme-check {
  min-width: 60px;
  height: 28px;
  padding: 0 10px;
  border-radius: 14px;
  background: var(--xzb-primary, #2563EB);
  color: var(--xzb-primary-text, #FFFFFF);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  flex-shrink: 0;
}
.theme-check-empty {
  background: var(--xzb-bg-subtle, #F7F8FA);
  color: var(--xzb-text-secondary, #6B7280);
  font-weight: 500;
}

/* 云同步提示 */
.theme-sync-hint {
  margin: 8px 16px 0;
  padding: 10px 14px;
  background: rgba(16, 185, 129, 0.08);
  border: 1px solid rgba(16, 185, 129, 0.2);
  border-radius: var(--xzb-radius-card, 16px);
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--xzb-income-text, #10B981);
}
.theme-sync-dot {
  width: 8px; height: 8px;
  border-radius: 50%;
  background: var(--xzb-income-text, #10B981);
  flex-shrink: 0;
}
</style>