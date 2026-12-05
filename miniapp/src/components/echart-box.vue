<!-- 通用响应式 ECharts 容器（小程序 Canvas 2D 版，Phase 5B/5C）。
     按需引入 echarts/core；WxCanvas 完整实现 zrender 接口；
     tooltip 强制 richText 渲染模式（小程序无 DOM，html 模式无法显示）；
     触摸坐标走 canvas 原生 touch.x/touch.y 换算画布内 CSS 像素，派发 zrender mouse 事件链。 -->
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

export default {
  name: 'EChartBox',
  props: {
    option: { type: Object, required: true },
    height: { type: String, default: '240px' },
    className: { type: String, default: '' },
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

    /** 合并 tooltip 兜底配置：强制 richText 渲染模式（小程序无 DOM，html 模式无法显示） */
    function normalizeOption(opt) {
      if (!opt) return opt
      const out = Object.assign({}, opt)
      // 饼图/环形图无 grid，不注入 grid；折线/柱状图注入 containLabel 平衡上下
      const hasGrid = out.xAxis || out.yAxis
      if (hasGrid && !out.grid) {
        out.grid = { left: 42, right: 14, top: 30, bottom: 26, containLabel: true }
      } else if (hasGrid && out.grid) {
        out.grid = Object.assign({ containLabel: true }, out.grid)
      }
      // 注入 tooltip 兜底
      out.tooltip = Object.assign({
        show: true,
        renderMode: 'richText',
        confine: true,
      }, out.tooltip || {})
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
      // 优先 canvas 原生相对坐标
      if (typeof t.x === 'number' && typeof t.y === 'number') {
        return { zrX: t.x, zrY: t.y }
      }
      // 兜底：clientX/Y - 画布左上角
      try {
        const rect = (typeof wx !== 'undefined' && wx.createSelectorQuery) ? null : null
        // canvas 撑满容器且容器在页面左上区域，clientX/Y 近似等于画布内坐标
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

    watch(() => props.option, (val) => {
      if (!chart || !val) return
      try { chart.setOption(normalizeOption(val), true) } catch (e) {}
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
