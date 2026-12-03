/**
 * 统一时间解析 / 格式化工具（occurred_at 升级：日期 + 精确到分 HH:mm）。
 *
 * 存储格式（与后端 String(32) 兼容，保持 ISO 8601 字符串、可安全 localeCompare 排序）：
 *   新数据：'YYYY-MM-DDTHH:mm:ss'  （本地时区墙钟时间，含具体时间）
 *   旧数据：'YYYY-MM-DD' / 'YYYY-MM-DDTHH:mm:ss.sssZ'（UTC ISO）
 *   历史数据也可能是毫秒时间戳
 *
 * 所有统计 / 筛选 / 排序统一走本工具，避免各页面各写一套 slice(0,7) 导致漏统计。
 */

const pad2 = (n) => String(n).padStart(2, '0')

/**
 * 解析 occurred_at（字符串 | 时间戳 | undefined | null）为本地 Date 对象。
 * 兼容：'YYYY-MM-DD'（按当天 00:00）、'YYYY-MM-DDTHH:mm'、'YYYY-MM-DDTHH:mm:ss'、
 *      UTC ISO '...Z'、纯数字/数字字符串时间戳（ms 或 s）。
 * 解析失败返回 null。
 */
export function parseOccurredAt(value) {
  if (value == null || value === '') return null
  // 毫秒 / 秒 时间戳（数字或数字串）
  const num = typeof value === 'number' ? value : (/^\d+$/.test(String(value)) ? Number(value) : NaN)
  if (!Number.isNaN(num) && num > 0) {
    // 秒级时间戳（< 10^12）转毫秒
    const ms = num < 1e12 ? num * 1000 : num
    const d = new Date(ms)
    return isNaN(d.getTime()) ? null : d
  }
  const s = String(value).trim()
  // 仅日期 'YYYY-MM-DD' -> 本地当天 00:00
  let d
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, day] = s.split('-').map(Number)
    d = new Date(y, m - 1, day, 0, 0, 0)
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) {
    // 本地时间 'YYYY-MM-DDTHH:mm[:ss]'，按本地解析（不走 Date 的 ISO UTC 歧义）
    const [datePart, timePart] = s.slice(0, 19).split('T')
    const [y, m, day] = datePart.split('-').map(Number)
    const [hh, mm, ss] = (timePart + ':00').split(':')
    d = new Date(y, m - 1, day, Number(hh), Number(mm), Number(ss.slice(0, 2)))
  } else {
    d = new Date(s)
  }
  return d && !isNaN(d.getTime()) ? d : null
}

/** 本地日期键 'YYYY-MM-DD'（用于按天分组 / 同月筛选） */
export function dayKey(value) {
  const d = parseOccurredAt(value)
  if (!d) return ''
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}

/** 月份键 'YYYY-MM'（用于月统计 / 月筛选，替代 slice(0,7)） */
export function monthKey(value) {
  const d = parseOccurredAt(value)
  if (!d) return ''
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1)
}

/** 年份键 'YYYY'（用于年统计） */
export function yearKey(value) {
  const d = parseOccurredAt(value)
  if (!d) return ''
  return String(d.getFullYear())
}

/** 显示时间 'HH:mm'；旧数据无具体时间（纯日期/UTC 整点）时返回 ''（调用方不显示） */
export function displayTime(value) {
  const s = String(value || '').trim()
  // 仅日期：无时间
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return ''
  const m = s.match(/^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})/)
  if (m) {
    const hh = m[1], mm = m[2]
    if (hh === '00' && mm === '00') return '' // 00:00 视为无具体时间（旧的 T12:00 不会命中，但 00:00 默认值不显示）
    return hh + ':' + mm
  }
  // 其它可解析值（UTC ISO / 时间戳）：取本地时间
  const d = parseOccurredAt(value)
  if (d) return pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  return ''
}

/**
 * 比较两个 occurred_at：同一天按时间倒序语义（b 晚于 a 返回负数 => 排前）。
 * 直接用于 sort 的「倒序」比较器：list.sort((a, b) => compareOccurredAt(b.occurred_at, a.occurred_at))
 * 升序语义：返回 (aTs - bTs)，越大越晚；无效值视为 0。
 */
export function compareOccurredAt(a, b) {
  const ta = tsOf(a)
  const tb = tsOf(b)
  return ta - tb
}

function tsOf(value) {
  const d = parseOccurredAt(value)
  return d ? d.getTime() : 0
}

/** 按发生时间倒序（晚的在前）排序，返回新数组 */
export function sortDescByOccurredAt(list) {
  return (list || []).slice().sort((a, b) => tsOf(b.occurred_at) - tsOf(a.occurred_at))
}

/** 生成「当前本地日期 + 时间」的存储串 'YYYY-MM-DDTHH:mm:ss' */
export function nowLocalISO() {
  const d = new Date()
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
    'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
}

/** 本地日期字符串（'YYYY-MM-DD'），供 <picker mode="date"> 使用 */
export function todayLocalDate() {
  const d = new Date()
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}

/** 本地当前时间 'HH:mm'，供 <picker mode="time"> 使用 */
export function nowLocalTime() {
  const d = new Date()
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

/**
 * 把「日期 'YYYY-MM-DD' + 时间 'HH:mm'（可空）」合成存储串。
 * 时间为空 / '00:00' 时退化为纯日期串（保持与旧数据一致，避免统计口径漂移）。
 */
export function composeOccurredAt(dateStr, timeStr) {
  const d = String(dateStr || '').slice(0, 10)
  const t = String(timeStr || '').slice(0, 5)
  if (!d) return ''
  if (!t || t === '00:00') return d // 无具体时间 -> 仅日期（旧口径）
  return d + 'T' + t + ':00'
}
