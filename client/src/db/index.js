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
import { monthKey } from '../utils/datetime.js'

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
  let all
  try {
    all = await adapter.getAll(table)
  } catch (e) {
    // Bug 5 加固：get 异常必须打印，防止 applyPull/applyAccepted 的 try/catch 静默吞错
    console.error('[db] get 失败 table=' + table + ' id=' + id, e)
    throw e
  }
  return all.find((r) => r.id === id) || null
}

/**
 * 把（可能是 Pinia reactive proxy 的）记录深克隆为「纯 JS 普通对象」。
 * IndexedDB 的 IDBObjectStore.put 走结构化克隆：带 prototype 的 Proxy 无法克隆，
 * 会抛 DataCloneError。所有入库前必须过这一层，杜绝 store 里的响应式对象直接落库。
 */
function toPlainRecord(rec) {
  if (!rec) return rec
  // 仅保留自身可枚举属性（丢掉 prototype 上的内容），递归展开嵌套对象/数组
  function walk(v) {
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      const o = {}
      for (const k of Object.keys(v)) o[k] = walk(v[k])
      return o
    }
    return v
  }
  return walk(rec)
}

export async function putRecord(table, record) {
  record.version = (record.version || 1) + 1
  record.base_version = record.base_version || 0
  record.updated_at = Date.now()
  // 保留调用方显式设置的 sync_status/base_version（如同步引擎写 'synced'/云版本号）
  if (!record.sync_status) record.sync_status = 'dirty'
  const plain = toPlainRecord(record) // 入库前脱去响应式 proxy，避免 DataCloneError
  try {
    return await adapter.put(table, plain)
  } catch (e) {
    // Bug 5 加固：存储层异常必须可见，禁止被上层 try/catch 静默吞掉
    console.error('[db] put 失败 table=' + table + ' id=' + (record && record.id), e)
    throw e
  }
}

export async function softDelete(table, id) {
  let rec
  try {
    rec = await getRecord(table, id)
  } catch (e) {
    // Bug 5 加固：读原记录失败必须可见
    console.error('[db] softDelete 读取失败 table=' + table + ' id=' + id, e)
    throw e
  }
  if (!rec) return
  // 铁律：无论原记录 sync_status 是什么，软删除后强制置 dirty（base_version 严格保留不变）
  rec.deleted_at = Date.now()
  rec.version = (rec.version || 1) + 1
  rec.updated_at = Date.now()
  rec.sync_status = 'dirty'
  try {
    await adapter.put(table, toPlainRecord(rec)) // 入库前脱去响应式 proxy
  } catch (e) {
    console.error('[db] softDelete 写回失败 table=' + table + ' id=' + id, e)
    throw e
  }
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
  // 统一走 datetime 工具：兼容旧 'YYYY-MM-DD' / 新 'YYYY-MM-DDTHH:mm:ss' / 毫秒时间戳，
  // 避免升级 occurred_at 后按月统计漏算
  const filtered = transactions.filter(
    (t) =>
      t.deleted_at == null &&
      t.type !== 'transfer' &&
      monthKey(t.occurred_at) === yearMonth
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
