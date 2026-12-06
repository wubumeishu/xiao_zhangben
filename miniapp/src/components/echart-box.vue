<!-- 通用响应式 ECharts 容器（小程序 Canvas 2D 版，Phase 5B/5C/6A）。
     按需引入 echarts/core；WxCanvas 完整实现 zrender 接口；
     tooltip 强制 richText 渲染模式（小程序无 DOM，html 模式无法显示）；
     触摸坐标走 canvas 原生 touch.x/touch.y 换算画布内 CSS 像素，派发 zrender mouse 事件链。
     Phase 6A：接受 themeTokens 属性（chart JS Token 对象），option 变化 + 主题切换时安全重绘。 -->
<template>
  <view :class="cls" :style="boxStyle" @touchstart="onTouchStart" @touchmove="onTouchMove" @touchend="onTouchEnd">
    <canvas type="2d" :id="canvasId" :class="canvasCls"></canvas>
  </view>
</template>

<script>
import { ref, computed, onMounted, onBeforeUnmount, watch, getCurrentInstance, nextTick } from 'vue'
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

let _canvasSeq = 0

function createWxCanvasAdapter(canvasNode, ctx, cssWidth, cssHeight) {
  const adapter = {
    nodeName: 'CANVAS',
    canvas: canvasNode,
    ctx,
    style: {},
    getBoundingClientRect() {
      return { left: 0, top: 0, right: cssWidth, bottom: cssHeight, width: cssWidth, height: cssHeight, x: 0, y: 0 }
    },
    addEventListener() {},
    removeEventListener() {},
    attachEvent() {},
    detachEvent() {},
  }
  Object.defineProperty(adapter, 'width', {
    get() { return canvasNode.width },
    set(v) { canvasNode.width = v },
  })
  Object.defineProperty(adapter, 'height', {
    get() { return canvasNode.height },
    set(v) { canvasNode.height = v },
  })
  adapter.getContext = function (type) {
    return type === '2d' ? ctx : null
  }
  return adapter
}

/**
 * 主题 Token 兜底（pure-white 取值）：调用方未传 themeTokens 时使用，
 * 保证向后兼容（旧页面不传 themeTokens 也能正常渲染）。
 */
const FALLBACK_TOKENS = {
  smooth: false,
  areaGradient: false,
  expenseColor: '#EF4444',
  incomeColor: '#10B981',
  balanceColor: '#3B82F6',
  areaStartColor: 'rgba(59,130,246,0.0)',
  areaEndColor: 'rgba(59,130,246,0.0)',
  gridLineColor: '#F0F2F5',
  axisTextColor: '#9CA3AF',
  tooltipBg: '#FFFFFF',
  tooltipText: '#111827',
}

export default {
  name: 'EChartBox',
  props: {
    option: { type: Object, required: true },
    height: { type: String, default: '240px' },
    className: { type: String, default: '' },
    /** Phase 6A：主题 chart Token 对象（themeStore.chartTokens），切换主题时重绘 */
    themeTokens: { type: Object, default: null },
  },
  setup(props) {
    const instance = getCurrentInstance()
    const canvasId = 'echart-canvas-' + (++_canvasSeq)
    let chart = null
    let wxCanvas = null
    let width = 300
    let height = 240
    let dpr = 1

    const cls = computed(() => ('echart-box' + (props.className ? ' ' + props.className : '')))
    const canvasCls = 'ec-chart-canvas'
    const boxStyle = computed(() => ({ height: props.height || '240px', width: '100%' }))

    /** 取当前生效 token（未传 prop 用兜底） */
    function tokens() {
      return (props.themeTokens && Object.keys(props.themeTokens).length > 0)
        ? props.themeTokens
        : FALLBACK_TOKENS
    }

    function getPixelRatio() {
      try {
        if (typeof wx !== 'undefined' && wx.getWindowInfo) {
          const info = wx.getWindowInfo()
          if (info && info.pixelRatio) return info.pixelRatio
        }
        if (typeof uni !== 'undefined' && uni.getWindowInfo) {
          const info = uni.getWindowInfo()
          if (info && info.pixelRatio) return info.pixelRatio
        }
      } catch (e) {}
      try {
        if (typeof uni !== 'undefined' && uni.getSystemInfoSysInfoSync) {
          return (uni.getSystemInfoSysInfoSync().pixelRatio) || 1
        }
        if (typeof uni !== 'undefined' && uni.getSystemInfoSync) {
          return (uni.getSystemInfoSync().pixelRatio) || 1
        }
      } catch (e) {}
      return 1
    }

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

    /**
     * 合并 tooltip / 主题兜底配置：
     * - 强制 richText 渲染模式（小程序无 DOM，html 模式无法显示）；
     * - 未显式提供 tooltip 背景 / 文字色时按当前 themeTokens 注入；
     * - 折线/柱状图注入 grid containLabel 平衡上下。
     */
    function normalizeOption(opt) {
      if (!opt) return opt
      const tk = tokens()
      const out = Object.assign({}, opt)
      // 饼图/环形图无 grid，不注入 grid；折线/柱状图注入 containLabel 平衡上下
      const hasGrid = out.xAxis || out.yAxis
      if (hasGrid && !out.grid) {
        out.grid = { left: 42, right: 14, top: 30, bottom: 26, containLabel: true }
      } else if (hasGrid && out.grid) {
        out.grid = Object.assign({ containLabel: true }, out.grid)
      }
      // 注入 tooltip 兜底：强制 richText，未指定背景/文字色时跟随主题
      const baseTip = {
        show: true,
        renderMode: 'richText',
        confine: true,
      }
      const tip = Object.assign(baseTip, out.tooltip || {})
      if (tip && tip.show && !tip.backgroundColor) tip.backgroundColor = tk.tooltipBg
      if (tip && tip.show && !tip.textStyle) tip.textStyle = { color: tk.tooltipText, fontSize: 12 }
      out.tooltip = tip
      return out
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
            dpr = getPixelRatio()
            node.width = Math.max(1, Math.round(width * dpr))
            node.height = Math.max(1, Math.round(height * dpr))
            const ctx = node.getContext('2d')
            wxCanvas = createWxCanvasAdapter(node, ctx, width, height)

            echarts.setPlatformAPI({
              createCanvas: function () {
                try {
                  if (typeof wx !== 'undefined' && wx.createOffscreenCanvas) {
                    return wx.createOffscreenCanvas({ type: '2d', width: 1, height: 1 })
                  }
                } catch (e) {}
                return wxCanvas
              },
              loadImage: function (img, url) {
                return new Promise((resolve, reject) => {
                  try {
                    const imgObj = node.createImage()
                    imgObj.onload = function () { resolve(imgObj) }
                    imgObj.onerror = reject
                    imgObj.src = url
                  } catch (e) { reject(e) }
                })
              },
            })

            chart = echarts.init(wxCanvas, null, {
              renderer: 'canvas',
              width,
              height,
              devicePixelRatio: dpr,
            })
            if (props.option) chart.setOption(normalizeOption(props.option), true)
            resolve()
          } catch (e) {
            console.error('[echart-box] init failed', e)
            resolve()
          }
        })
      })
    }

    /**
     * 触摸坐标换算：小程序 canvas type="2d" 的 touch event 自带 canvas 相对坐标 touch.x / touch.y（CSS 像素）。
     * 缺失时用 clientX - rect.left 换算。zr 坐标系 = CSS 像素（ECharts 按 devicePixelRatio 内部放大）。
     */
    function toZrCoords(e) {
      const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0])
      if (!t) return null
      if (typeof t.x === 'number' && typeof t.y === 'number') {
        return { zrX: t.x, zrY: t.y }
      }
      try {
        return { zrX: t.clientX, zrY: t.clientY }
      } catch (e2) {
        return null
      }
    }

    function dispatchZr(type, zrX, zrY) {
      if (!chart) return
      try {
        const zr = chart.getZr()
        if (!zr || !zr.handler) return
        zr.handler.trigger(type, zrX, zrY)
      } catch (e) {}
    }

    function onTouchStart(e) {
      const c = toZrCoords(e)
      if (!c) return
      dispatchZr('mousedown', c.zrX, c.zrY)
      dispatchZr('click', c.zrX, c.zrY)
    }
    function onTouchMove(e) {
      const c = toZrCoords(e)
      if (!c) return
      dispatchZr('mousemove', c.zrX, c.zrY)
    }
    function onTouchEnd(e) {
      const c = toZrCoords(e)
      if (c) dispatchZr('mouseup', c.zrX, c.zrY)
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

    // option 变化（数据刷新）安全重绘
    watch(() => props.option, (val) => {
      if (!chart || !val) return
      try { chart.setOption(normalizeOption(val), true) } catch (e) {}
    }, { deep: true })

    // Phase 6A：主题 Token 变化（切换主题）-> 立即安全重绘，保留 richText + 触摸 Tooltip
    // val = 新的 themeTokens 对象（可能为 null）；normalizeOption 内部经 tokens() 读取当前 prop，
    // 这里显式引用 val 以让 ESLint 感知「新值已到达」并在 null 时跳过（不破坏已渲染图表）
    watch(() => props.themeTokens, (val) => {
      if (!chart || !props.option) return
      if (val == null && props.themeTokens == null) return
      try { chart.setOption(normalizeOption(props.option), true) } catch (e) {}
    }, { deep: true })

    return {
      cls, boxStyle, canvasId, canvasCls,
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
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.ec-chart-canvas {
  width: 100%;
  height: 100%;
  display: block;
}
</style>
