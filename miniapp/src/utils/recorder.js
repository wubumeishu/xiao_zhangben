/**
 * 录音工具（Phase 6C-2b v1.2）：严格 16kHz 单声道 PCM WAV，支持状态机、
 * 权限申请、onError 捕获（含微信隐私协议 errno 104 / privacy）与具体失败原因回传。
 *
 * 状态机：idle → starting → recording → stopping → idle
 * - startRecording(handlers) 返回 Promise<'started' | 'failed'>，失败时
 *   handlers.onStop(null, errMsg) 立即调用（errMsg 为中文原因 + 原始 errMsg 后缀），
 *   页面据此弹窗提示，严禁静默。
 * - stopRecording('finish' | 'cancel')：'finish' 触发 onStop(rec, null) 走上传转写；
 *   'cancel' 触发 onStop(null, '已取消录音') 丢弃本次录音。
 */

const RECORDER_OPTS = {
  format: 'wav',
  sampleRate: 16000,
  numberOfChannels: 1,
  duration: 30000,
}

const MIN_DURATION_MS = 600

/** 模块级录音状态机（全局唯一，避免并发 start 导致卡死） */
let state = 'idle'
let _manager = null
let _timerId = null
let _startTs = 0

function getManager() {
  if (_manager) return _manager
  if (typeof uni === 'undefined' || !uni.getRecorderManager) return null
  _manager = uni.getRecorderManager()
  return _manager
}

function clearTick() {
  if (_timerId) {
    clearInterval(_timerId)
    _timerId = null
  }
}

function formatErr(raw) {
  return String((raw && (raw.errMsg || raw.message)) || '')
}

function privacyHint(err) {
  const code = err && (err.errno || err.code)
  const msg = formatErr(err).toLowerCase()
  if (code === 104 || msg.indexOf('privacy') >= 0) {
    return '微信隐私协议未生效：请先在小程序中完成《用户隐私保护指引》勾选后重试（原始：' + formatErr(err) + '）'
  }
  if (msg.indexOf('auth') >= 0 || msg.indexOf('denied') >= 0) {
    return '麦克风权限被拒绝：请在小程序设置中开启麦克风权限（原始：' + formatErr(err) + '）'
  }
  return '录音启动失败（原始：' + formatErr(err) + '）'
}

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
 * 开始录音（两段式点击录音：点一次按钮 → 本函数校验权限并真正启动 → 才展示录音浮层）。
 * @param {Object} handlers {
 *   onTick(seconds),            // 录音中每秒回调
 *   onStop(rec, err)            // rec: { tempFilePath, duration } | null; err: 中文原因字符串 | null
 * }
 * @returns {Promise<'started' | 'failed'>}
 */
export async function startRecording(handlers) {
  const h = handlers || {}

  // 状态机保护：非 idle 一律拒绝，避免连点卡死
  if (state !== 'idle') {
    if (h.onStop) h.onStop(null, '录音正在进行中，请勿重复操作')
    return 'failed'
  }

  const manager = getManager()
  if (!manager) {
    state = 'idle'
    if (h.onStop) h.onStop(null, '当前环境不支持录音')
    return 'failed'
  }

  const allowed = await requestRecordPermission()
  if (!allowed) {
    if (h.onStop) h.onStop(null, '麦克风权限未开启，无法录音')
    return 'failed'
  }

  state = 'starting'

  // 每次启动重新绑定事件，避免旧监听残留
  manager.onStop((res) => {
    clearTick()
    if (state === 'stopping') state = 'idle'
    else if (state === 'recording') state = 'idle'
    const durationMs = res && res.duration ? res.duration : 0
    if (durationMs < MIN_DURATION_MS) {
      if (h.onStop) h.onStop(null, '说话时间太短，请录音超过 1 秒')
      return
    }
    if (h.onStop) h.onStop({ tempFilePath: res && res.tempFilePath, duration: durationMs }, null)
  })

  manager.onError((err) => {
    clearTick()
    state = 'idle'
    // 失败时立即退出录音态并回传具体原因（含隐私协议 errno 104 / 拒权）
    if (h.onStop) h.onStop(null, privacyHint(err))
  })

  try {
    manager.start(RECORDER_OPTS)
    state = 'recording'
    _startTs = Date.now()
    if (h.onTick) {
      _timerId = setInterval(() => {
        if (state !== 'recording') {
          clearTick()
          return
        }
        h.onTick(Math.floor((Date.now() - _startTs) / 1000))
      }, 500)
    }
    return 'started'
  } catch (e) {
    clearTick()
    state = 'idle'
    if (h.onStop) h.onStop(null, '录音启动失败（原始：' + formatErr(e) + '）')
    return 'failed'
  }
}

/** 最近一次停止是否为「取消」（页面 onStop 据此丢弃录音而非上传） */
let _lastCancelled = false

/**
 * 停止录音。
 * @param {'finish' | 'cancel'} [mode='finish'] 'finish' 正常结束（走上传转写）；
 *   'cancel' 放弃本次录音（onStop 收到 rec=null 且 err='已取消录音'）
 */
export function stopRecording(mode) {
  if (state !== 'recording' && state !== 'starting') return
  state = 'stopping'
  clearTick()
  _lastCancelled = mode === 'cancel'
  try {
    const m = getManager()
    if (m) m.stop()
  } catch (e) {
    state = 'idle'
  }
}

/** 供 onStop 回调判断是否为取消（stopRecording('cancel') 后置位，读取后清零）。 */
export function isLastStopCancelled() {
  const v = _lastCancelled
  _lastCancelled = false
  return v
}
