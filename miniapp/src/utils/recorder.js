/**
 * 录音工具（Phase 6C-2a）：严格 16kHz 单声道 PCM WAV，支持最短时长保护与权限申请。
 * 使用 uni.getRecorderManager()，onstop 后返回 { tempFilePath, duration }。
 */

let _manager = null

function getManager() {
  if (_manager) return _manager
  _manager = uni.getRecorderManager()
  return _manager
}

const RECORDER_OPTS = {
  format: 'wav',
  sampleRate: 16000,
  numberOfChannels: 1,
  encodeBitRate: 192000,
  frameSize: 10,
  duration: 30000,
}

const MIN_DURATION_MS = 600

/**
 * 申请录音权限。
 * @returns {Promise<boolean>} true 表示已授权；false 表示被拒或系统不支持。
 */
export function requestRecordPermission() {
  if (typeof uni === 'undefined' || !uni.authorize) {
    // H5 或非微信平台：直接放行
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    try {
      uni.authorize({
        scope: 'scope.record',
        success: () => resolve(true),
        fail: () => {
          // 被拒后引导用户去设置页开启
          uni.showModal({
            title: '麦克风权限未开启',
            content: '需要麦克风权限才能使用语音记账，请在设置中开启',
            confirmText: '去设置',
            cancelText: '取消',
            success: (res) => {
              if (res.confirm) {
                uni.openSetting({
                  success: (sRes) => {
                    // 重新检查授权状态
                    uni.getSetting({
                      success: (setRes) => {
                        resolve(setRes.authSetting && setRes.authSetting['scope.record'] === true)
                      },
                      fail: () => resolve(false),
                    })
                  },
                  fail: () => resolve(false),
                })
              } else {
                resolve(false)
              }
            },
            fail: () => resolve(false),
          })
        },
      })
    } catch (e) {
      resolve(false)
    }
  })
}

/**
 * 开始录音。
 * @param {Object} handlers { onStop(result: { tempFilePath, duration } | null, error?: string), onTick(seconds: number) }
 * @returns {Promise<string>} 'started' | 'failed' | 'too-short'
 */
export async function startRecording(handlers) {
  const h = handlers || {}
  const allowed = await requestRecordPermission()
  if (!allowed) {
    if (h.onStop) h.onStop(null, '麦克风权限未开启')
    return 'failed'
  }

  const manager = getManager()
  let stopped = false
  let startTs = 0
  let timerId = null

  // 清理旧事件
  manager.onStop?.((res) => {
    stopped = true
    if (timerId) {
      clearInterval(timerId)
      timerId = null
    }
    const durationMs = (res.duration || 0)
    if (durationMs < MIN_DURATION_MS) {
      if (h.onStop) h.onStop(null, '说话时间太短，请长按说话超过 1 秒')
      return
    }
    if (h.onStop) h.onStop({ tempFilePath: res.tempFilePath, duration: durationMs }, null)
  })

  manager.onFrameRecorded?.(() => {})

  manager.onStart?.((res) => {
    startTs = Date.now()
    if (h.onTick) {
      let sec = 0
      timerId = setInterval(() => {
        if (stopped) return
        sec = Math.floor((Date.now() - startTs) / 1000)
        h.onTick(sec)
      }, 500)
    }
  })

  try {
    manager.start(RECORDER_OPTS)
    return 'started'
  } catch (e) {
    if (timerId) {
      clearInterval(timerId)
      timerId = null
    }
    if (h.onStop) h.onStop(null, '录音启动失败')
    return 'failed'
  }
}

/** 停止录音，返回 Promise 结果由 onstop 事件异步推送。 */
export function stopRecording() {
  try {
    getManager().stop()
  } catch (e) {
    // recorderManager.stop() 在 start 前调用会抛，静默处理
  }
}
