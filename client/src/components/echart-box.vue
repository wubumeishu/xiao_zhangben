<!-- 通用响应式 ECharts 容器：按需引入（core + 饼/柱/线 + 提示/图例/网格 + Canvas 渲染） -->
<template>
  <!-- #ifdef H5 -->
  <view :class="cls" ref="boxRef" :style="boxStyle"></view>
  <!-- #endif -->
  <!-- #ifdef MP-WEIXIN -->
  <!-- 5A 占位：图表区原生实现留待 Phase 5B；当前显示占位提示，避免白屏 -->
  <view class="mp-chart-placeholder" :style="boxStyle">
    <text class="mp-chart-text">图表即将支持</text>
  </view>
  <!-- #endif -->
</template>

<script>
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'

// ECharts 仅 H5 端引入（Canvas/DOM 依赖，小程序端 5A 用占位）
// #ifdef H5
// 按需引入 echarts（只注册用到的模块，控制包体）
import * as echarts from 'echarts/core'
import { PieChart, BarChart, LineChart } from 'echarts/charts'
import {
  TooltipComponent,
  LegendComponent,
  GridComponent,
  TitleComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([
  PieChart, BarChart, LineChart,
  TooltipComponent, LegendComponent, GridComponent, TitleComponent,
  CanvasRenderer,
])
// #endif

export default {
  name: 'EChartBox',
  props: {
    option: { type: Object, required: true }, // ECharts option
    height: { type: String, default: '240px' }, // 容器高度
    className: { type: String, default: '' },
  },
  setup(props) {
    const boxRef = ref(null)
    let chart = null
    let ro = null
    const cls = computed(() => ('echart-box' + (props.className ? ' ' + props.className : '')))
    const boxStyle = computed(() => ({ height: props.height || '240px', width: '100%' }))

    // #ifdef H5
    function render() {
      if (!chart) return
      try { chart.setOption(props.option, true) } catch (e) {}
    }

    onMounted(async () => {
      await nextTick()
      const el = (boxRef.value && boxRef.value.$el) || boxRef.value
      if (!el) return
      chart = echarts.init(el, null, { renderer: 'canvas' })
      render()
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => { if (chart) chart.resize() })
        ro.observe(el)
      }
      window.addEventListener('resize', onWinResize)
    })

    function onWinResize() { if (chart) chart.resize() }

    onBeforeUnmount(() => {
      if (ro) { ro.disconnect(); ro = null }
      window.removeEventListener('resize', onWinResize)
      if (chart) { chart.dispose(); chart = null }
    })

    watch(() => props.option, render, { deep: true })
    // #endif

    return { boxRef, cls, boxStyle }
  },
}
</script>

<style scoped>
.echart-box {
  width: 100%;
  min-height: 120px;
}
.mp-chart-placeholder {
  width: 100%;
  min-height: 120px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #F7F8FA;
  border: 1px solid #EAEDF2;
  border-radius: 12px;
}
.mp-chart-text {
  font-size: 13px;
  color: #9CA3AF;
}
</style>