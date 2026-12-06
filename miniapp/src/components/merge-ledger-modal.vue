<!-- 离线数据与云端账本融合选择（浅色极简） -->
<template>
  <view v-if="visible" class="merge-mask" @click.self="$emit('close')">
    <view class="merge-card">
      <view class="merge-head">
        <text class="merge-title">离线数据与云端账本</text>
        <text class="merge-sub">检测到 {{ info.txCount }} 笔离线记账，云端已有账本「{{ info.cloudName }}」</text>
      </view>
      <view class="merge-opts">
        <view class="merge-opt primary" @click="onMerge">
          <view class="merge-opt-main">
            <text class="merge-opt-title">合并到云端账本</text>
            <text class="merge-opt-desc">自动对齐同名分类/账户，迁移流水与预算到「{{ info.cloudName }}」并同步上云</text>
          </view>
          <text class="merge-opt-tag">推荐</text>
        </view>
        <view class="merge-opt" @click="onSeparate">
          <view class="merge-opt-main">
            <text class="merge-opt-title">保留为独立账本</text>
            <text class="merge-opt-desc">把离线数据存为「离线账本」，与云端账本分开，分别同步</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { computed } from 'vue'

export default {
  name: 'MergeLedgerModal',
  props: {
    info: { type: Object, default: () => ({}) },
    userId: { type: String, default: '' },
  },
  emits: ['close'],
  setup(props, { emit }) {
    const visible = computed(() => !!(props.info && props.info.localLedgerId))
    function onMerge() {
      import('../services/syncEngine.js').then((m) => {
        m.resolveMergeAsMerge(props.userId)
      }).catch(() => {})
      emit('close')
    }
    function onSeparate() {
      import('../services/syncEngine.js').then((m) => {
        m.resolveMergeAsSeparate(props.userId)
      }).catch(() => {})
      emit('close')
    }
    return { visible, onMerge, onSeparate }
  },
}
</script>

<style scoped>
.merge-mask {
  position: fixed; inset: 0; z-index: 90;
  background: rgba(17, 24, 39, 0.45);
  display: flex; align-items: center; justify-content: center;
  padding: 20px;
}
.merge-card {
  width: 100%; max-width: 420px;
  background: var(--xzb-bg-card); border-radius: 16px;
  border: 1px solid var(--xzb-border);
  padding: 20px; box-shadow: 0 12px 40px rgba(17,24,39,0.14);
}
.merge-head { display: flex; flex-direction: column; gap: 4px; margin-bottom: 16px; }
.merge-title { font-size: 17px; font-weight: 700; color: var(--xzb-text-primary); }
.merge-sub { font-size: 12px; color: var(--xzb-text-secondary); line-height: 1.5; }
.merge-opts { display: flex; flex-direction: column; gap: 10px; }
.merge-opt {
  display: flex; align-items: center; gap: 10px;
  border: 1px solid var(--xzb-border); border-radius: 12px;
  padding: 14px; cursor: pointer; background: var(--xzb-bg-card);
}
.merge-opt:active { background: var(--xzb-bg-page); }
.merge-opt.primary { border-color: var(--xzb-ai-banner-border); background: #F5F9FF; }
.merge-opt-main { flex: 1; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.merge-opt-title { font-size: 14px; font-weight: 600; color: var(--xzb-text-primary); }
.merge-opt.primary .merge-opt-title { color: var(--xzb-primary-soft-text, #2563EB); }
.merge-opt-desc { font-size: 12px; color: var(--xzb-text-muted); line-height: 1.45; }
.merge-opt-tag {
  font-size: 11px; color: var(--xzb-primary-soft-text, #2563EB); background: var(--xzb-primary-bg);
  padding: 2px 8px; border-radius: 8px; font-weight: 600; flex-shrink: 0;
}
</style>
