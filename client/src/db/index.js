/**
 * 本地数据层对外接口。
 * 所有方法均为异步（H5 端 IndexedDB，App 端预留 plus.sqlite）。
 *
 * 初始化：首次启动时写入种子数据（默认账本 + 常见收支分类 + 默认现金/微信/支付宝账户）。
 * 账户余额铁律：
 *   balance = initial_balance + Σ(
 *     affects_account=true 且 deleted_at=null 的流水变动
 *   )
 *   其中 expense 记为负、income 记为正、transfer 不计入单账户（由 source/target 分别处理）。
 */

import { createAdapter, SUPPORTED_TABLES } from './adapter.js'
import { buildSeeds } from './schema.js'

const adapter = createAdapter()

// 初始化标记
const SEED_FLAG_KEY = 'xzb_seeded_v1'

async function ensureSeeded() {
  try {
    if (localStorage.getItem(SEED_FLAG_KEY)) return
  } catch (e) {
    // 某些环境下 localStorage 不可用（如 file:// 协议下部分浏览器），跳过检查
  }
  const seeds = buildSeeds()
  for (const table of SUPPORTED_TABLES) {
    const existing = await adapter.getAll(table)
    if (existing.length === 0 && seeds[table]) {
      for (const record of seeds[table]) {
        await adapter.put(table, record)
      }
    }
  }
  try {
    localStorage.setItem(SEED_FLAG_KEY, String(Date.now()))
  } catch (e) {
    // 忽略
  }
}

// ---- 通用 CRUD ----
export async function listAll(table) {
  if (!SUPPORTED_TABLES.includes(table)) {
    throw new Error('未知表：' + table)
  }
  return adapter.getAll(table)
}

export async function getRecord(table, id) {
  const all = await adapter.getAll(table)
  return all.find((r) => r.id === id) || null
}

export async function putRecord(table, record) {
  record.version = (record.version || 1) + 1
  record.base_version = record.base_version || 0
  record.updated_at = Date.now()
  if (!record.sync_status) record.sync_status = 'dirty'
  return adapter.put(table, record)
}

export async function softDelete(table, id) {
  const rec = await getRecord(table, id)
  if (!rec) return
  rec.deleted_at = Date.now()
  rec.version = (rec.version || 1) + 1
  rec.updated_at = Date.now()
  rec.sync_status = 'dirty'
  await adapter.put(table, rec)
}

export async function hardDelete(table, id) {
  await adapter.delete(table, id)
}

export async function clearTable(table) {
  await adapter.clear(table)
}

// ---- 初始化 ----
export async function initDb() {
  await ensureSeeded()
}

// ---- 账户余额计算（铁律）----
/**
 * 计算单账户当前余额。
 * 流水中 expense 视为负、income 视为正、transfer 视为中性（不影响单账户余额，
 * 跨账户转移由调用方按 source/target 分别累加）。
 *
 * @param {Object} account 账户记录
 * @param {Array} transactions 该账本下所有未删除流水
 * @returns {number} 余额（元，2 位小数）
 */
export function calcAccountBalance(account, transactions) {
  // 铁律：balance = initial_balance + Σ(affects_account=true 且未删除的变动)
  // 变动规则：
  //   income   → +amount
  //   expense  → -amount
  //   transfer → 源账户 -amount，目标账户 +amount
  const relevant = transactions.filter(
    (t) => t.deleted_at == null && t.affects_account === true
  )
  let delta = 0
  for (const t of relevant) {
    if (t.type === 'income' && t.account_id === account.id) {
      delta += t.amount
    } else if (t.type === 'expense' && t.account_id === account.id) {
      delta -= t.amount
    } else if (t.type === 'transfer') {
      // 源账户减去，目标账户加上
      if (t.account_id === account.id) delta -= t.amount
      if (t.target_account_id === account.id) delta += t.amount
    }
  }
  const bal = (account.initial_balance || 0) + delta
  return Math.round(bal * 100) / 100
}

/**
 * 批量计算所有账户余额（铁律含 transfer 双向变动）。
 * @param {Array} accounts
 * @param {Array} transactions
 * @returns {Map<string, number>} accountId → balance
 */
export function calcAllAccountBalances(accounts, transactions) {
  const map = new Map()
  for (const acc of accounts) {
    if (acc.deleted_at != null) continue
    map.set(acc.id, calcAccountBalance(acc, transactions))
  }
  return map
}

// ---- 月度汇总 ----
export function summarizeMonth(transactions, yearMonth) {
  // yearMonth: 'YYYY-MM'
  const prefix = yearMonth + '-'
  const filtered = transactions.filter(
    (t) =>
      t.deleted_at == null &&
      t.type !== 'transfer' &&
      String(t.occurred_at || '').slice(0, 7) === yearMonth
  )
  let income = 0
  let expense = 0
  for (const t of filtered) {
    if (t.type === 'income') income += t.amount
    else if (t.type === 'expense') expense += t.amount
  }
  return {
    income: Math.round(income * 100) / 100,
    expense: Math.round(expense * 100) / 100,
    balance: Math.round((income - expense) * 100) / 100,
  }
}

// ---- 导出给 store 使用 ----
export const db = {
  init: initDb,
  listAll,
  get: getRecord,
  put: putRecord,
  softDelete,
  hardDelete,
  clear: clearTable,
  calcAccountBalance,
  calcAllAccountBalances,
  summarizeMonth,
}
