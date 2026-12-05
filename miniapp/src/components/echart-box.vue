<!-- 通用响应式 ECharts 容器（小程序 Canvas 2D 版，Phase 5B）。
     按需引入 echarts/core（仅 Bar/Line/Pie + Grid/Tooltip/Legend/Title + CanvasRenderer），
     用 wx.createCanvasContext 2d 节点 + 自绘 WxCanvas 适配类，支持触摸交互（Tooltip）。 -->
<template>
  <view :class="cls" :style="boxStyle" @touchstart="onTouchStart" @touchmove="onTouchMove" @touchend="onTouchEnd">
    <canvas type="2d" :id="canvasId" :style="{ width: boxStyle.width, height: boxStyle.height }"></canvas>
  </view>
</template>

<script>
import { ref, computed, onMounted, onBeforeUnmount, watch, getCurrentInstance, nextTick } from 'vue'
// 按需引入 echarts（仅注册报表/概览实际用到的模块，控制包体）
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

// 模块级 canvasId 序列，确保多实例并存时 id 唯一
let _canvasSeq = 0

/**
 * WxCanvas 轻量适配：把小程序 canvas type="2d" 节点包成 echarts 可用的 "HTML canvas" 风格对象。
 * echarts 内部只调 ctx.* 与 width/height/getBoundingClientRect()，这里做一层代理即可。
 */
function createWxCanvasAdapter(canvas, ctx, width, height, dpr) {
  return {
    canvas,
    ctx,
    width: width * dpr,
    height: height * dpr,
    style: { width: width + 'px', height: height + 'px' },
    // echarts 会读 getBoundingClientRect 判断尺寸；返回 CSS 像素
    getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0 }),
  }
}

export default {
  name: 'EChartBox',
  props: {
    option: { type: Object, required: true },
    height: { type: String, default: '240px' },
    className: { type: String, default: '' },
  },
  setup(props) {
    const instance = getCurrentInstance()
    const boxRef = ref(null)
    const canvasId = 'echart-canvas-' + (++_canvasSeq)
    let chart = null
    let wxCanvas = null
    let width = 300
    let height = 240
    let dpr = 1

    const cls = computed(() => ('echart-box' + (props.className ? ' ' + props.className : '')))
    const boxStyle = computed(() => ({ height: props.height || '240px', width: '100%' }))

    function measure() {
      return new Promise((resolve) => {
        uni.createSelectorQuery()
          .in(instance && instance.proxy)
          .select('.echart-box')
          .fields({ size: true }, (res) => {
            if (res && res.width) {
              width = res.width
              height = res.height || 240
            }
            resolve()
          })
          .exec()
      })
    }

    function initChart() {
      return new Promise((resolve) => {
        const query = uni.createSelectorQuery().in(instance && instance.proxy)
        query.select('#' + canvasId).fields({ node: true, size: true }).exec((res) => {
          try {
            const node = res && res[0] && res[0].node
            if (!node) { resolve(); return }
            if (res[0].width) width = res[0].width
            if (res[0].height) height = res[0].height
            dpr = (uni.getSystemInfoSync && uni.getSystemInfoSync().pixelRatio) || 1
            node.width = Math.max(1, Math.round(width * dpr))
            node.height = Math.max(1, Math.round(height * dpr))
            const ctx = node.getContext('2d')
            ctx.scale(dpr, dpr)
            wxCanvas = createWxCanvasAdapter(node, ctx, width, height, dpr)
            // 让 echarts 的 zrender 在该 canvas 上创建绘制器（离屏 canvas 也复用同一节点即可）
            echarts.setPlatformAPI({
              createCanvas: () => node,
            })
            chart = echarts.init(wxCanvas, null, {
              renderer: 'canvas',
              width,
              height,
              devicePixelRatio: dpr,
            })
            if (props.option) chart.setOption(props.option, true)
            bindTouch()
            resolve()
          } catch (e) {
            console.error('[echart-box] init failed', e)
            resolve()
          }
        })
      })
    }

    function bindTouch() {
      if (!chart) return
      try {
        // echarts 的 zrender 支持 pointer events；小程序下把触摸转成 zrender 事件
        const zr = chart.getZr && chart.getZr()
        if (!zr || !zr.handler) return
        const toLocal = (touch) => {
          const t = touch.touches && touch.touches[0] ? touch.touches[0] : (touch.changedTouches && touch.changedTouches[0])
          if (!t) return null
          // 相对容器（canvas 撑满容器，left=0）的坐标
          return { clientX: t.clientX, clientY: t.clientY, offsetX: t.clientX, offsetY: t.clientY }
        }
        zr.handler.on('click', () => {}) // 占位：让 zrender 初始化事件管线
      } catch (e) { /* ignore */ }
    }

    function onTouchStart(e) {
      if (!chart) return
      try {
        const zr = chart.getZr()
        if (!zr || !zr.handler) return
        const t = e.touches && e.touches[0]
        if (!t) return
        const p = zr.handler.findHover ? null : null
        zr.handler.trigger('click', t.clientX, t.clientY)
      } catch (e2) { /* ignore */ }
    }
    function onTouchMove(e) {
      if (!chart) return
      try {
        const zr = chart.getZr()
        if (!zr || !zr.handler) return
        const t = e.touches && e.touches[0]
        if (!t) return
        // 移动时触发 mousemove，让 Tooltip 跟随
        zr.handler.trigger('mousemove', t.clientX, t.clientY)
      } catch (e2) { /* ignore */ }
    }
    function onTouchEnd() {
      // no-op：Tooltip 随点击展示
    }

    async function mount() {
      await nextTick()
      await measure()
      await initChart()
    }

    onMounted(mount)

    onBeforeUnmount(() => {
      if (chart) { chart.dispose(); chart = null; wxCanvas = null }
    })

    watch(() => props.option, (val) => {
      if (!chart || !val) return
      try { chart.setOption(val, true) } catch (e) {}
    }, { deep: true })

    return {
      boxRef, cls, boxStyle, canvasId,
      onTouchStart, onTouchMove, onTouchEnd,
    }
  },
}
</script>

<style scoped>
.echart-box {
  width: 100%;
  min-height: 120px;
  position: relative;
}
.echart-box canvas {
  width: 100%;
  height: 100%;
  display: block;
}
</style>
