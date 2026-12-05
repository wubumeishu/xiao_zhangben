<!-- 通用响应式 ECharts 容器（小程序 Canvas 2D 版，Phase 5B）。
     按需引入 echarts/core（仅 Bar/Line/Pie + Grid/Tooltip/Legend/Title + CanvasRenderer），
     WxCanvas 完整实现 zrender 所需接口（nodeName/getContext/width/height/style/addEventListener/getBoundingClientRect），
     setPlatformAPI createCanvas 优先离屏 2d canvas，loadImage 走 canvasNode.createImage()。 -->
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

/**
 * WxCanvas 适配类：把小程序 canvas type="2d" 节点包成 echarts zrender 可用的 "HTML canvas" 对象。
 * 必须完整实现 zrender 识别与初始化所需的全部接口：
 * - nodeName = 'CANVAS'（zrender 识别为单 Canvas 模式，直接使用该对象而非当 div 容器）
 * - getContext(type) → 2d 上下文
 * - width / height getter+setter（代理到真实 canvasNode）
 * - style = {}、addEventListener / removeEventListener / attachEvent / detachEvent 空实现
 * - getBoundingClientRect() → { left:0, top:0, width, height }
 */
function createWxCanvasAdapter(canvasNode, ctx, cssWidth, cssHeight) {
  const adapter = {
    nodeName: 'CANVAS',
    canvas: canvasNode,
    ctx,
    style: {},
    width: Math.round(cssWidth * (canvasNode.width / cssWidth || 1)),
    height: Math.round(cssHeight * (canvasNode.height / cssHeight || 1)),

    getBoundingClientRect() {
      return { left: 0, top: 0, right: cssWidth, bottom: cssHeight, width: cssWidth, height: cssHeight, x: 0, y: 0 }
    },

    addEventListener() {},
    removeEventListener() {},
    attachEvent() {},
    detachEvent() {},
  }

  // width / height getter+setter 代理到真实 canvasNode（zrender 会读写）
  Object.defineProperty(adapter, 'width', {
    get() { return canvasNode.width },
    set(v) { canvasNode.width = v },
  })
  Object.defineProperty(adapter, 'height', {
    get() { return canvasNode.height },
    set(v) { canvasNode.height = v },
  })

  // zrender 调 canvas.getContext('2d') 获取 2d 上下文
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
    const canvasCls = 'echart-canvas'
    const boxStyle = computed(() => ({ height: props.height || '240px', width: '100%' }))

    /** 获取像素比：优先 wx.getWindowInfo().pixelRatio，极低基础库才降级 getSystemInfoSync */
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
      // 极低基础库兜底（已废弃，仅做最后防线）
      try {
        if (typeof uni !== 'undefined' && uni.getSystemInfoSync) {
          return (uni.getSystemInfoSync().pixelRatio) || 1
        }
      } catch (e) {}
      return 1
    }

    /** 获取容器 CSS 宽高（px） */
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

            dpr = getPixelRatio()
            // 物理像素 = CSS 像素 × dpr（zrender 内部按 devicePixelRatio 统一缩放，不要再手动 ctx.scale）
            node.width = Math.max(1, Math.round(width * dpr))
            node.height = Math.max(1, Math.round(height * dpr))
            const ctx = node.getContext('2d')

            wxCanvas = createWxCanvasAdapter(node, ctx, width, height)

            // setPlatformAPI：
            // - createCanvas 优先返回离屏 2d canvas（自带 .getContext('2d')，不会误改主画布宽高）
            // - loadImage 走 canvasNode.createImage()（小程序 Canvas 2D 图像加载）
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

            // 传入 devicePixelRatio，由 ECharts 内部统一缩放（不要在此之前手动 ctx.scale(dpr,dpr)）
            chart = echarts.init(wxCanvas, null, {
              renderer: 'canvas',
              width,
              height,
              devicePixelRatio: dpr,
            })
            if (props.option) chart.setOption(props.option, true)
            resolve()
          } catch (e) {
            console.error('[echart-box] init failed', e)
            resolve()
          }
        })
      })
    }

    function onTouchStart(e) {
      if (!chart) return
      try {
        const zr = chart.getZr()
        if (!zr || !zr.handler) return
        const t = e.touches && e.touches[0]
        if (!t) return
        zr.handler.trigger('click', t.clientX, t.clientY)
      } catch (e2) {}
    }
    function onTouchMove(e) {
      if (!chart) return
      try {
        const zr = chart.getZr()
        if (!zr || !zr.handler) return
        const t = e.touches && e.touches[0]
        if (!t) return
        zr.handler.trigger('mousemove', t.clientX, t.clientY)
      } catch (e2) {}
    }
    function onTouchEnd() {}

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
}
.ec-chart-canvas {
  width: 100%;
  height: 100%;
  display: block;
}
</style>