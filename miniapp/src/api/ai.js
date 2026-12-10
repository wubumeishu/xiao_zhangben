/**
 * AI 财务助理 API 层（Phase 6C-2a）。
 * 复用 request.js 的 Bearer 鉴权与 401 刷新重试，封装 5 个 AI 接口。
 * buildClientSummary：本地汇总月度/本周收支、分类占比与每日序列，供 /chat 与 /report-analysis 传入。
 */
import { request, buildRequestUrl, getAccessToken } from './request.js'
import { monthKey, dayKey } from '../utils/datetime.js'

export async function getAiStatus() {
  return request({ url: '/api/ai/status', method: 'GET' })
}

/**
 * 上传 16kHz 单声道 PCM WAV 至 /api/ai/transcribe（multipart 字段 file，60s 超时）。
 * @param {string} filePath 本地临时文件路径（uni RecorderManager onstop 产出）
 * @returns {Promise<Object>} { ok, data: { text, provider, duration_ms } }
 */
export function transcribeAudio(filePath) {
  const t = getAccessToken()
  const header = t ? { Authorization: 'Bearer ' + t, 'Content-Type': 'multipart/form-data' } : { 'Content-Type': 'multipart/form-data' }

  return new Promise((resolve) => {
    const uploadTask = uni.uploadFile({
      url: buildRequestUrl('/api/ai/transcribe'),
      filePath,
      name: 'file',
      header,
      timeout: 60000,
      success: (res) => {
        try {
          const body = JSON.parse(res.data)
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ ok: true, status: res.statusCode, data: body })
          } else {
            resolve({ ok: false, status: res.statusCode, error: body.detail || '语音识别失败', data: body })
          }
        } catch (e) {
          resolve({ ok: false, status: res.statusCode, error: '语音识别响应解析失败', data: null })
        }
      },
      fail: (err) => {
        resolve({ ok: false, status: 0, error: (err && (err.errMsg || err.message)) || '网络异常，请稍后重试', data: null })
      },
    })
    void uploadTask
  })
}

/**
 * 自然语言 → 记账草稿（单笔快录）。
 * @param {Object} payload { ledger_id, text, client_date?, categories?, accounts? }
 */
export function parseRecord(payload) {
  return request({ url: '/api/ai/parse-record', method: 'POST', data: payload, timeout: 60000 })
}

/**
 * AI 财务助理对话（record / analysis / refuse 三意图）。
 * @param {Object} payload { ledger_id, message, client_date?, categories?, accounts?, client_summary?, history? }
 */
export function sendAiChat(payload) {
  return request({ url: '/api/ai/chat', method: 'POST', data: payload, timeout: 60000 })
}

/**
 * 月度报表 AI 财务分析。
 * @param {Object} payload { ledger_id, month, client_summary?, force_refresh? }
 */
export function getReportAnalysis(payload) {
  return request({ url: '/api/ai/report-analysis', method: 'POST', data: payload, timeout: 60000 })
}

/**
 * 轻量本地汇总（供 AI 分析接口传入 client_summary）。
 * 从当前活跃账本真实流水计算：月度收支、本周收支、分类占比 Top10、每日序列（当月 1~今天）。
 * @param {import('pinia').Store} ledgerStore
 * @param {Object} options { month: 'YYYY-MM', weekStart?: Date }
 * @returns {Object} { total_income, total_expense, balance, top_categories, account_balances, transaction_count, weekly_expense, weekly_income, daily_series, client_date }
 */
export function buildClientSummary(ledgerStore, options) {
  const opts = options || {}
  const month = opts.month || monthKey(new Date().toISOString())
  const today = dayKey(new Date().toISOString())
  const txs = (ledgerStore.activeTransactions || []).filter((t) => monthKey(t.occurred_at) === month)

  let totalIncome = 0
  let totalExpense = 0
  for (const t of txs) {
    if (t.type === 'income') totalIncome += Number(t.amount) || 0
    else if (t.type === 'expense') totalExpense += Number(t.amount) || 0
  }

  // 分类支出排行
  const catMap = {}
  for (const t of txs) {
    if (t.type === 'expense' && t.category_id) {
      const cat = ledgerStore.activeCategories.find((c) => c.id === t.category_id)
      const name = cat ? cat.name : '未分类'
      catMap[name] = (catMap[name] || 0) + (Number(t.amount) || 0)
    }
  }
  const topCategories = Object.entries(catMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([name, amount]) => ({ name, amount: Math.round(amount * 100) / 100 }))

  // 本周收支（当前自然周：周一~周日）
  const weekStart = (() => {
    const now = new Date()
    const day = now.getDay() // 0=Sun, 1=Mon
    const diff = day === 0 ? 6 : day - 1
    now.setDate(now.getDate() - diff)
    return dayKey(now.toISOString())
  })()
  let weeklyIncome = 0
  let weeklyExpense = 0
  for (const t of txs) {
    const d = dayKey(t.occurred_at)
    if (d >= weekStart) {
      if (t.type === 'income') weeklyIncome += Number(t.amount) || 0
      else if (t.type === 'expense') weeklyExpense += Number(t.amount) || 0
    }
  }

  // 每日序列（当月 1~今天）
  const nowDate = new Date()
  const daysInMonth = new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 0).getDate()
  const todayDay = nowDate.getDate()
  const dailySeries = []
  const dayMap = {}
  for (const t of txs) {
    const d = dayKey(t.occurred_at)
    if (!dayMap[d]) dayMap[d] = { income: 0, expense: 0 }
    if (t.type === 'income') dayMap[d].income += Number(t.amount) || 0
    else if (t.type === 'expense') dayMap[d].expense += Number(t.amount) || 0
  }
  for (let d = 1; d <= todayDay; d++) {
    const key = month + '-' + String(d).padStart(2, '0')
    const entry = dayMap[key] || { income: 0, expense: 0 }
    dailySeries.push({ date: key, income: Math.round(entry.income * 100) / 100, expense: Math.round(entry.expense * 100) / 100 })
  }

  // 账户余额
  const accountBalances = ledgerStore.activeAccounts.map((a) => ({
    id: a.id,
    name: a.name,
    balance: Math.round((ledgerStore.balances[a.id] || 0) * 100) / 100,
  }))

  return {
    total_income: Math.round(totalIncome * 100) / 100,
    total_expense: Math.round(totalExpense * 100) / 100,
    balance: Math.round((totalIncome - totalExpense) * 100) / 100,
    top_categories: topCategories,
    account_balances: accountBalances,
    transaction_count: txs.length,
    weekly_income: Math.round(weeklyIncome * 100) / 100,
    weekly_expense: Math.round(weeklyExpense * 100) / 100,
    daily_series: dailySeries,
    client_date: month,
  }
}