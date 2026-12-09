/**
 * 静默同步引擎（Phase 3B）。
 *
 * 核心铁律：
 * - Local-First 不阻塞：断网/后端不可达时静默跳过，绝不阻塞本地记账。
 * - 拒绝静默覆盖：本地 dirty 记录遇到云端变更，严禁覆盖，写入 sync_conflicts。
 * - 差异逐条三选一：用我的 / 用云端的 / 两边都留。
 *
 * 持久化（每个账号独立）：
 * - localStorage.xzb_sync_cursor_<userId>  最后同步游标（服务器毫秒时间戳）
 * - localStorage.xzb_sync_conflicts_<userId>  冲突清单（JSON 数组）
 */
import { pushChanges, pullChanges } from '../api/sync.js'
import { db } from '../db/index.js'
import { uuid, syncMeta, GUEST_DEFAULT_LEDGER } from '../db/schema.js'
import { useLedgerStore } from '../store/ledger.js'
import { kvGet, kvSet, kvRemove } from '../utils/storage.js'

// 6 张业务表
const SYNC_TABLES = ['ledgers', 'accounts', 'categories', 'transactions', 'budgets', 'account_types']

// 每张表的业务字段白名单（与后端 TABLE_FIELD_WHITELIST 对齐）
const TABLE_FIELDS = {
  ledgers: ['name', 'icon', 'is_default'],
  accounts: ['ledger_id', 'name', 'type', 'initial_balance'],
  categories: ['ledger_id', 'name', 'type', 'icon', 'color', 'sort_order'],
  transactions: ['ledger_id', 'account_id', 'target_account_id', 'category_id', 'type', 'amount', 'affects_account', 'note', 'occurred_at'],
  budgets: ['ledger_id', 'category_id', 'amount', 'period_month'],
  account_types: ['ledger_id', 'name', 'icon'],
}

const CURSOR_PREFIX = 'xzb_sync_cursor_'
const CONFLICT_PREFIX = 'xzb_sync_conflicts_'

// ---- 轻量状态（供 UI 读取） ----
let _syncing = false
let _lastError = null
let _lastFailed = false
let _lastFailReason = ''
let _pendingMerge = null
const _listeners = new Set()
// 开发态日志开关（小程序禁用 import.meta，红线 3；仅 globalThis 注入开关）
const SYNC_DEBUG = (typeof globalThis !== 'undefined' && globalThis.__XZB_DEBUG_REQUEST_URL__ === true)

function _notify() {
  for (const l of _listeners) {
    try { l() } catch (e) { /* ignore */ }
  }
}

export function onSyncStateChange(fn) {
  _listeners.add(fn)
  return () => _listeners.delete(fn)
}

export function isSyncing() {
  return _syncing
}


// 获取待融合信息（首次同步检测到 离线流水+云端账本 时非空）
export function getPendingMerge() {
  return _pendingMerge
}

// 用户选择「合并到云端账本」
export async function resolveMergeAsMerge(userId) {
  const pm = _pendingMerge
  if (!pm) return
  const local = pm.localLedgerId
  const target = pm.targetLedgerId
  _pendingMerge = null
  await mergeLedgerIntoTarget(local, target, { userId, pushDirty: true })
  // 融合（含 push）完成后才补写首次同步暂存的游标，避免游标先于用户选择落盘
  if (pm.serverTime) {
    writeCursor(userId, pm.serverTime)
    _notify()
  }
}

// 用户选择「保留为独立账本」：
// 若源账本是游客草稿本 -> 先换发全新 UUID（绝不把固定 guest id 推上云），
// 再改名「离线账本」且 is_default=false，连同流水推上云
export async function resolveMergeAsSeparate(userId) {
  const pm = _pendingMerge
  if (!pm) return
  let targetId = pm.localLedgerId
  // 游客草稿本：换发新 UUID 并更新全部子表 ledger_id
  if (targetId === GUEST_DEFAULT_LEDGER) {
    targetId = await reissueGuestLedger()
  }
  // 改名「离线账本」 + 取消默认
  try {
    const ledgers = await db.listAll('ledgers')
    const local = ledgers.find((l) => l.id === targetId)
    if (local) {
      local.name = '离线账本'
      local.is_default = false
      local.sync_status = 'dirty'
      local.base_version = 0
      await db.put('ledgers', local)
    }
  } catch (e) {}
  _pendingMerge = null
  const liveStore = useLedgerStore()
  await liveStore.reloadFromDb()
  // 正常把「离线账本」连同其流水推上云
  await pushDirtyChanges(userId)
  // push 完成后才补写首次同步暂存的游标（Bug 2：游标不得先于用户选择落盘）
  if (pm.serverTime) {
    writeCursor(userId, pm.serverTime)
    _notify()
  }
}
export function lastSyncFailed() {
  return _lastFailed
}

export function lastSyncFailReason() {
  return _lastFailReason
}

// ---- 持久化 helpers ----
function cursorKey(userId) { return CURSOR_PREFIX + userId }
function conflictKey(userId) { return CONFLICT_PREFIX + userId }

export function readCursor(userId) {
  try { return Number(kvGet(cursorKey(userId))) || 0 } catch (e) { return 0 }
}
function writeCursor(userId, ts) {
  try { kvSet(cursorKey(userId), String(ts)) } catch (e) { /* ignore */ }
}

export function readConflicts(userId) {
  try {
    const raw = kvGet(conflictKey(userId))
    return raw ? JSON.parse(raw) : []
  } catch (e) { return [] }
}
function writeConflicts(userId, list) {
  try {
    if (Array.isArray(list) && list.length === 0) kvRemove(conflictKey(userId))
    else kvSet(conflictKey(userId), JSON.stringify(list))
  } catch (e) { /* ignore */ }
}

// ---- 记录字段提取 ----
function businessFields(table, record) {
  const allowed = TABLE_FIELDS[table] || []
  const out = {}
  for (const f of allowed) {
    if (record && f in record) out[f] = record[f]
  }
  return out
}

// 判定「假冲突」：两边均已软删除，或所有业务字段 + 软删除标记完全一致。
// 这类差异无实质分歧，应直接对齐云端版本号（synced），不进冲突清单。
function isFalseConflict(table, local, cloudRec) {
  if (!local) return false
  const localDeleted = !!local.deleted_at
  const cloudDeleted = !!cloudRec.deleted_at
  if (localDeleted && cloudDeleted) return true // 两边都删了
  const lfields = businessFields(table, local)
  const cfields = businessFields(table, cloudRec)
  const keys = new Set([...Object.keys(lfields), ...Object.keys(cfields)])
  for (const k of keys) {
    const lv = lfields[k], cv = cfields[k]
    const empty = (v) => v == null || v === ''
    if (empty(lv) && empty(cv)) continue
    // 数值宽松比较
    if (typeof lv === 'number' || typeof cv === 'number') {
      if (Number(lv) !== Number(cv)) return false
    } else if (String(lv) !== String(cv)) {
      return false
    }
  }
  // 业务字段全一致但软删除标记不同 -> 是真冲突（一方删一方留）
  if (localDeleted !== cloudDeleted) return false
  return true
}

function localRecordToPush(table, record) {
  const obj = {
    id: record.id,
    base_version: Number(record.base_version || 0),
    deleted_at: record.deleted_at == null ? null : record.deleted_at,
  }
  Object.assign(obj, businessFields(table, record))
  return obj
}

function isPushable(record) {
  if (!record) return false
  // 已在冲突中的记录不自动推（等用户三选一）
  if (record.sync_status === 'conflict') return false
  // 本地有修改（dirty）必须推
  if (record.sync_status === 'dirty') return true
  // 从未同步上云的本地记录（base_version 为空/0，含种子数据）：首次同步必须一起推，
  // 否则 B 端拉不到这些账本/账户/分类，界面过滤后一片空白
  if (!record.base_version || record.base_version === 0) return true
  return false
}

// ---- 在线状态（跨端，Phase 5B）----
// 微信小程序 / uni-app 没有 uni.getNetworkTypeSync（5A 误用，运行会报错或误判离线）。
// 改为模块级 _isOnline 状态变量（默认 true）：
// - 应用启动 / 模块初始化时调用异步 uni.getNetworkType() 获取初始状态（res.networkType !== 'none'）
// - 注册 uni.onNetworkStatusChange((res) => { _isOnline = res.isConnected }) 实时更新
// - H5 端：直接读 navigator.onLine
// isOnline() 永远同步返回 _isOnline，绝不阻塞调用方。
let _isOnline = true
let _netWatched = false

async function refreshOnlineState() {
  try {
    if (typeof uni !== 'undefined' && uni.getNetworkType) {
      const res = await uni.getNetworkType()
      _isOnline = !!(res && res.networkType && res.networkType !== 'none')
      if (!_netWatched && uni.onNetworkStatusChange) {
        uni.onNetworkStatusChange((r) => { _isOnline = !!(r && r.isConnected) })
        _netWatched = true
      }
    } else if (typeof navigator !== 'undefined' && 'onLine' in navigator) {
      _isOnline = navigator.onLine !== false
    }
  } catch (e) { /* 保持默认 true */ }
  return _isOnline
}

function isOnline() {
  return _isOnline
}

/** 显式刷新在线状态（页面 onShow / 网络恢复时可选调用） */
export function refreshOnline() {
  return refreshOnlineState()
}

// 模块初始化：拉一次初始网络状态（async，不阻塞）
refreshOnlineState()

// ============================================================
// 主同步流程
// ============================================================
// 统计某账本名下有效流水/预算条数（deleted_at 为空）
async function ledgerDataCount(ledgerId) {
  try {
    const txs = await db.listAll('transactions')
    const bds = await db.listAll('budgets')
    const tx = txs.filter((t) => t.ledger_id === ledgerId && t.deleted_at == null).length
    const bd = bds.filter((b) => b.ledger_id === ledgerId && b.deleted_at == null).length
    return { tx, bd }
  } catch (e) { return { tx: 0, bd: 0 } }
}

// 判断本地账本是否为「纯空种子」（base_version===0 且 0 流水 0 预算）
async function isPureEmptySeedLedger(rec) {
  if (!rec || rec.deleted_at != null) return false
  if (rec.base_version && rec.base_version > 0) return false // 已同步过，不算纯本地种子
  const { tx, bd } = await ledgerDataCount(rec.id)
  return tx === 0 && bd === 0
}

// 清理「游客草稿本」(guest_default_ledger)：本地未登录种子的固定 ID。
// 云端已有账本且该游客账本 0 流水 -> 直接本地 hardDelete（绝不推上云，避免多账号主键冲突）
// 云端为全新账号（0 账本）或「保留为独立账本」-> 先换发全新随机 UUID（更新名下账户/分类/流水/预算
// 的 ledger_id）再推送；保留为独立账本时另改名「离线账本」且 is_default=false
async function reissueGuestLedger() {
  const newId = uuid()
  // 流水 / 预算
  for (const t of (await db.listAll('transactions')).filter((x) => x.ledger_id === GUEST_DEFAULT_LEDGER)) {
    t.ledger_id = newId
    t.sync_status = 'dirty'
    t.base_version = 0
    await db.put('transactions', t)
  }
  for (const b of (await db.listAll('budgets')).filter((x) => x.ledger_id === GUEST_DEFAULT_LEDGER)) {
    b.ledger_id = newId
    b.sync_status = 'dirty'
    b.base_version = 0
    await db.put('budgets', b)
  }
  // 账户 / 分类
  for (const a of (await db.listAll('accounts')).filter((x) => x.ledger_id === GUEST_DEFAULT_LEDGER)) {
    a.ledger_id = newId
    a.sync_status = 'dirty'
    a.base_version = 0
    await db.put('accounts', a)
  }
  for (const c of (await db.listAll('categories')).filter((x) => x.ledger_id === GUEST_DEFAULT_LEDGER)) {
    c.ledger_id = newId
    c.sync_status = 'dirty'
    c.base_version = 0
    await db.put('categories', c)
  }
  // 账本本身
  const ledger = (await db.listAll('ledgers')).find((l) => l.id === GUEST_DEFAULT_LEDGER)
  if (ledger) {
    ledger.id = newId
    ledger.sync_status = 'dirty'
    ledger.base_version = 0
    await db.put('ledgers', ledger)
  }
  if (SYNC_DEBUG) console.log('[sync] 游客草稿本换发新 UUID', GUEST_DEFAULT_LEDGER, '->', newId.slice(0,8))
  return newId
}

// 清理游客草稿本：
//   drop=true（云端已有账本且游客账本 0 流水）-> 本地 hardDelete 账本 + 其 0 版本种子账户/分类
//   drop=false（云端为全新账号）-> 换发新 UUID 推上云
export async function cleanupEmptySeedLedgers(drop = true) {
  let removed = 0
  const ledgers = await db.listAll('ledgers')
  for (const l of ledgers) {
    if (l.id !== GUEST_DEFAULT_LEDGER) continue
    if (!await isPureEmptySeedLedger(l)) {
      // 游客账本有流水：drop 语义不适用，交「保留为独立账本」流程换发 UUID
      if (drop) continue
      await reissueGuestLedger()
      removed++
      continue
    }
    if (drop) {
      // 云端已有账本：空游客账本直接本地删除（含 0 流水的 0 版本种子账户/分类）
      await db.hardDelete('ledgers', l.id)
      for (const a of (await db.listAll('accounts')).filter((x) => x.ledger_id === l.id && x.base_version <= 0 && x.sync_status !== 'dirty')) {
        await db.hardDelete('accounts', a.id)
      }
      for (const c of (await db.listAll('categories')).filter((x) => x.ledger_id === l.id && x.base_version <= 0 && x.sync_status !== 'dirty')) {
        await db.hardDelete('categories', c.id)
      }
      removed++
      if (SYNC_DEBUG) console.log('[sync] 清理游客草稿本（云端已有账本，不推上云）', l.name)
    } else {
      // 云端全新账号：换发 UUID 推上云
      await reissueGuestLedger()
      removed++
      if (SYNC_DEBUG) console.log('[sync] 云端全新账号：游客草稿本换发 UUID 推上云')
    }
  }
  return removed
}

// 智能选主账本：按有效流水数最多切换（并列则优先 is_default 云端账本）
export async function pickPrimaryLedger(ledgerStore) {
  const ledgers = (await db.listAll('ledgers')).filter((l) => l.deleted_at == null)
  if (ledgers.length === 0) return
  const counts = {}
  for (const l of ledgers) {
    const { tx } = await ledgerDataCount(l.id)
    counts[l.id] = tx
  }
  let best = null
  for (const l of ledgers) {
    if (!best) { best = l; continue }
    if (counts[l.id] > counts[best.id]) best = l
    else if (counts[l.id] === counts[best.id]) {
      // 并列：优先 is_default 且带云端标记（updated_by / version>0）
      const curIsCloudDefault = best.is_default && (best.updated_by || (best.version || 0) > 1)
      const newIsCloudDefault = l.is_default && (l.updated_by || (l.version || 0) > 1)
      if (!curIsCloudDefault && newIsCloudDefault) best = l
    }
  }
  if (best && best.id !== ledgerStore.activeLedgerId) {
    if (SYNC_DEBUG) console.log('[sync] 智能选主账本 ->', best.id.slice(0,8), best.name, '流水=', counts[best.id])
    ledgerStore.activeLedgerId = best.id
  }
}

export async function runSync(authStore, ledgerStore, userId) {
  if (!userId || _syncing || !authStore.isLoggedIn || !authStore.accessToken) return { skipped: true }
  // 绝不依赖外部漏传：拿不到就用「活体」store，保证 reloadFromDb 100% 执行
  const liveStore = (ledgerStore && ledgerStore.reloadFromDb) ? ledgerStore : useLedgerStore()
  if (!ledgerStore && SYNC_DEBUG) console.log('[sync] 未传入 ledgerStore，回退到 useLedgerStore() 活体实例')
  if (!isOnline()) { _lastError = 'offline'; _lastFailed = true; _lastFailReason = '离线'; _notify(); return { skipped: true, reason: 'offline' } }

  _syncing = true
  _lastError = null
  _lastFailed = false
  _lastFailReason = ''
  if (SYNC_DEBUG) console.log('[sync] runSync 开始', { userId: String(userId).slice(0,8) })
  _notify()

  try {
    // ---------- 1) 判定可推送集合 ----------
    // isPushable：dirty 或 base_version===0（从未上云，含种子）。
      // 收集「纯空种子账本」id 集合：base_version===0 且 0 流水 0 预算 -> 不推它及其种子账户/分类
      const emptyLedgerIds = new Set()
      {
        const allLedgers = await db.listAll('ledgers')
        const txs = await db.listAll('transactions')
        const bds = await db.listAll('budgets')
        for (const l of allLedgers) {
          if (l.deleted_at != null || (l.base_version || 0) > 0) continue
          const tx = txs.filter((t) => t.ledger_id === l.id && t.deleted_at == null).length
          const bd = bds.filter((b) => b.ledger_id === l.id && b.deleted_at == null).length
          if (tx === 0 && bd === 0) emptyLedgerIds.add(l.id)
        }
      }
      const excludeEmptySeeds = new Set()
      for (const id of emptyLedgerIds) excludeEmptySeeds.add(id)
      // 空账本名下的种子账户/分类（base_version===0 且未 dirty）也排除
      {
        const accs = await db.listAll('accounts')
        const cats = await db.listAll('categories')
        for (const a of accs) if (emptyLedgerIds.has(a.ledger_id) && a.base_version <= 0 && a.sync_status !== 'dirty') excludeEmptySeeds.add(a.id)
        for (const c of cats) if (emptyLedgerIds.has(c.ledger_id) && c.base_version <= 0 && c.sync_status !== 'dirty') excludeEmptySeeds.add(c.id)
      }

    const buildPushable = async () => {
      const out = {}
      for (const table of SYNC_TABLES) {
        if (table === 'account_types') continue
        let rows
        try { rows = await db.listAll(table) } catch (e) { rows = [] }
        const list = rows.filter((r) => isPushable(r) && !excludeEmptySeeds.has(r.id))
        if (list.length > 0) out[table] = list.map((r) => localRecordToPush(table, r))
      }
      return out
    }

    let accepted = []
    let conflicts = []
    let since = readCursor(userId)
    let pullRes = null
    let cloudLedgerPulled = 0

    // ---------- 2) 首次同步（cursor===0）：先 pull，清理空种子，智能选主账本 ----------
    let skipSeedPush = false
    let mergePending = null // { localLedgerId, targetLedgerId, txCount, cloudName }
    if (since === 0) {
      if (SYNC_DEBUG) console.log('[sync] 首次同步：先 pull(0) 拉取云端已有数据')
      pullRes = await pullChanges(0)
      if (pullRes.ok && pullRes.data) {
        const records = pullRes.data.records || {}
        const perTable = {}
        let pulledCount = 0
        for (const k of Object.keys(records)) {
          perTable[k] = (records[k] || []).length
          pulledCount += perTable[k]
        }
        if (SYNC_DEBUG) console.log('[sync] pull 拉回', pulledCount, '条', JSON.stringify(perTable))
        // 必须在 applyPull 之前统计本地未上云流水（铁律：不被 pull 污染判定）
        let localTx = []
        try {
          localTx = (await db.listAll('transactions')).filter((t) => t.base_version === 0 && t.deleted_at == null)
        } catch (e) {}
        const localTxCount = localTx.length
        await applyPull(records, userId)
        const cloudLedgers = records.ledgers || []
        cloudLedgerPulled = cloudLedgers.length

        if (SYNC_DEBUG) console.log('[sync] 云端账本=', cloudLedgers.length, '本地离线流水=', localTxCount)

        if (cloudLedgers.length > 0 && localTxCount > 0) {
          // 幂等守卫：若融合弹窗已处于打开/处理中状态（_pendingMerge 非空），跳过重复触发
          if (_pendingMerge) {
            if (SYNC_DEBUG) console.log('[sync] 融合弹窗已打开，跳过重复触发')
            await liveStore.reloadFromDb()
            _notify()
            return {
              skipped: false,
              accepted: 0,
              pulled: cloudLedgers.length,
              conflicts: readConflicts(userId).length,
              mergePending: _pendingMerge,
            }
          }
          // 本地有离线记账 且 云端已有账本 -> 暂停 push，弹融合选择弹窗
          // Bug 2：先判断触发 mergePending —— 暂存 serverTime，绝不在此刻 writeCursor；
          // 等用户在弹窗选完「合并/独立」并 push 完成后，才补写游标
          const target = cloudLedgers.find((c) => c.is_default) || cloudLedgers[0]
          mergePending = {
            localLedgerId: localTx[0] && localTx[0].ledger_id,
            targetLedgerId: target.id,
            txCount: localTxCount,
            cloudName: target.name || '云端账本',
            userId,
            serverTime: pullRes.data.server_time,
          }
          _pendingMerge = mergePending
          _notify()
          if (SYNC_DEBUG) console.log('[sync] 检测到离线流水+云端账本，暂停等待用户选择融合', mergePending)
          await liveStore.reloadFromDb()
          _notify()
          if (SYNC_DEBUG) console.log('[sync] 首次同步完成（游标暂存待融合选择后补写）')
          return {
            skipped: false,
            accepted: 0,
            pulled: cloudLedgers.length,
            conflicts: readConflicts(userId).length,
            mergePending,
          }
        } else if (cloudLedgers.length > 0 && localTxCount === 0) {
          // 本地纯空游客草稿本 + 云端有账本 -> 本地删除游客账本（绝不推上云），切到云端账本
          skipSeedPush = true
          if (SYNC_DEBUG) console.log('[sync] 纯空游客草稿本：本地删除不推上云，切到云端账本')
          await cleanupEmptySeedLedgers(true)
        } else {
          // 云端无账本（全新账号）或本地无离线流水：
          // 游客草稿本若有流水则换发 UUID 推上云；否则正常写首次同步游标
          await cleanupEmptySeedLedgers(false)
          writeCursor(userId, pullRes.data.server_time || Date.now())
        }
        since = readCursor(userId)
      } else if (!pullRes.ok) {
        _lastFailed = true
        _lastFailReason = 'pull ' + (pullRes.status || 'network')
        if (SYNC_DEBUG) console.warn('[sync] 首次 pull 失败', pullRes.status, pullRes.error)
      }
    }

    // ---------- 3) PUSH 剩余可推送记录（检测到离线流水+云端账本时暂停，等用户融合选择）----------
      const changes = mergePending ? {} : await buildPushable()
    if (skipSeedPush) {
      // 云端已有账本：本地从未同步的空种子（base_version===0）不再推，防污染
      for (const table of Object.keys(changes)) {
        changes[table] = changes[table].filter((rec) => rec.base_version > 0)
        if (changes[table].length === 0) delete changes[table]
      }
    }
    const hasDirty = Object.keys(changes).some((t) => changes[t].length > 0)
    if (hasDirty) {
      const totalDirty = Object.values(changes).reduce((sum, arr) => sum + arr.length, 0)
      if (SYNC_DEBUG) console.log('[sync] push 发送', totalDirty, '条', JSON.stringify(Object.keys(changes).reduce((o,k)=>(o[k]=changes[k].map(r=>r.id),o),{})))
      const pushRes = await pushChanges(changes)
      if (!pushRes.ok) {
        _lastError = 'push_failed'
        _lastFailed = true
        _lastFailReason = 'push ' + (pushRes.status || 'network')
        if (SYNC_DEBUG) console.warn('[sync] push 失败', pushRes.status, pushRes.error, pushRes.data)
        _notify()
        return { skipped: true, reason: 'push_failed', status: pushRes.status, error: pushRes.error }
      }
      accepted = (pushRes.data && pushRes.data.accepted) || []
      conflicts = (pushRes.data && pushRes.data.conflicts) || []
      if (SYNC_DEBUG) console.log('[sync] push 成功 accepted=' + accepted.length + ' conflicts=' + conflicts.length, JSON.stringify(accepted.map(a=>a.table+':'+a.id+'->v'+a.new_version)))
      for (const a of accepted) await applyAccepted(a.table, a.id, a.new_version)

      // Bug 4：push 返回后立刻处理冲突（写清单 + 标本地冲突），禁止拖到 pull 之后
      if (conflicts.length > 0) {
        writeConflicts(userId, mergeConflicts(readConflicts(userId), conflicts))
        for (const c of conflicts) await markLocalConflict(c.table, c.id)
        if (SYNC_DEBUG) console.log('[sync] push 冲突', conflicts.length, '条（已在 pull 前落盘）', JSON.stringify(conflicts.map(c=>c.table+':'+c.id)))
        _notify()
      }
    }

    // ---------- 4) 增量 pull（非首次，或首次后仍需拉取后续变更）----------
    if (since > 0 || !skipSeedPush) {
      if (SYNC_DEBUG) console.log('[sync] pull since=' + since)
      pullRes = await pullChanges(since)
      if (!pullRes.ok) {
        _lastFailed = true
        _lastFailReason = 'pull ' + (pullRes.status || 'network')
        if (SYNC_DEBUG) console.warn('[sync] pull 失败', pullRes.status, pullRes.error, pullRes.data)
      } else if (pullRes.data) {
        const records = pullRes.data.records || {}
        const perTable = {}
        let pulledCount = 0
        for (const k of Object.keys(records)) {
          perTable[k] = (records[k] || []).length
          pulledCount += perTable[k]
        }
        if (SYNC_DEBUG) console.log('[sync] pull 拉回', pulledCount, '条', JSON.stringify(perTable))
        await applyPull(records, userId)
        writeCursor(userId, pullRes.data.server_time || Date.now())
      }
    }


    // ---------- 5) 刷新 store + 重算余额 + 选主账本（必然执行，不靠参数）----------
    await liveStore.reloadFromDb()
    _pendingMerge = null
    const prevLedgerId = liveStore.activeLedgerId
    if (since === 0 || cloudLedgerPulled > 0) {
      await cleanupEmptySeedLedgers()
      await liveStore.reloadFromDb()
      await pickPrimaryLedger(liveStore)
    }
    const switchedLedger = liveStore.activeLedgerId && liveStore.activeLedgerId !== prevLedgerId
    if (cloudLedgerPulled > 0 && (switchedLedger || liveStore.transactions.length > 0)) {
      try { uni.showToast({ title: '已同步云端数据，可切换账本', icon: 'none', duration: 2000 }) } catch (e) {}
    }
    _notify()
    const pulledCount = (pullRes && pullRes.ok && pullRes.data)
      ? Object.values(pullRes.data.records || {}).reduce((sum, arr) => sum + arr.length, 0)
      : 0
    if (SYNC_DEBUG) console.log('[sync] 完成 accepted=' + accepted.length + ' pulled=' + pulledCount + ' conflicts=' + readConflicts(userId).length)
    return {
      skipped: false,
      accepted: accepted.length,
      pulled: pulledCount,
      conflicts: readConflicts(userId).length,
      mergePending: null,
    }
  } catch (err) {
    _lastError = String((err && err.message) || err)
    _lastFailed = true
    _lastFailReason = 'error: ' + _lastError
    if (SYNC_DEBUG) console.error('[sync] 异常', err)
    _notify()
    return { skipped: true, reason: 'error', message: _lastError }
  } finally {
    _syncing = false
    _notify()
  }
}

async function applyAccepted(table, id, newVersion) {
  let rows
  try { rows = await db.get(table, id) } catch (e) { return }
  if (!rows) return
  rows.base_version = newVersion
  rows.version = newVersion
  rows.sync_status = 'synced'
  await db.put(table, rows)
}

async function applyPull(records, userId) {
  let newConflicts = []
  for (const table of Object.keys(records)) {
    if (!SYNC_TABLES.includes(table)) continue
    for (const cloudRec of records[table] || []) {
      let local
      try { local = await db.get(table, cloudRec.id) } catch (e) { local = null }

      if (local && local.sync_status === 'dirty') {
        // 假冲突（两边均已删除 / 业务字段完全一致）：直接对齐云端版本号并置 synced，不进清单
        if (isFalseConflict(table, local, cloudRec)) {
          const aligned = { ...local, version: cloudRec.version, base_version: cloudRec.version, sync_status: 'synced' }
          await db.put(table, aligned)
          continue
        }
        newConflicts.push({
          table,
          id: cloudRec.id,
          client_record: { id: cloudRec.id, base_version: local.base_version || 0, deleted_at: local.deleted_at, ...businessFields(table, local) },
          cloud_record: cloudRec,
          source: 'pull',
        })
        await markLocalConflict(table, cloudRec.id)
      } else if (local && local.sync_status === 'conflict') {
        continue
      } else if (local && (local.sync_status === 'dirty' || local.sync_status === 'conflict')) {
        // 双重保险：dirty/conflict 本地记录绝不被云端覆盖（铁律）
        continue
      } else {
        const rec = local
          ? { ...local, ...businessFields(table, cloudRec), version: cloudRec.version, base_version: cloudRec.version, updated_at: cloudRec.updated_at, deleted_at: cloudRec.deleted_at, updated_by: cloudRec.updated_by, sync_status: 'synced' }
          : { ...syncMeta(), id: cloudRec.id, ...businessFields(table, cloudRec), version: cloudRec.version, base_version: cloudRec.version, updated_at: cloudRec.updated_at, deleted_at: cloudRec.deleted_at, updated_by: cloudRec.updated_by, sync_status: 'synced' }
        await db.put(table, rec)
      }
    }
  }
  if (newConflicts.length > 0) {
    writeConflicts(userId, mergeConflicts(readConflicts(userId), newConflicts))
  }
}

function markLocalConflict(table, id) {
  return (async () => {
    try {
      const rec = await db.get(table, id)
      if (rec && rec.sync_status !== 'conflict') {
        rec.sync_status = 'conflict'
        await db.put(table, rec)
      }
    } catch (e) { /* ignore */ }
  })()
}

function mergeConflicts(existing, incoming) {
  const map = new Map()
  for (const c of existing) map.set(c.table + ':' + c.id, c)
  for (const c of incoming) map.set(c.table + ':' + c.id, c)
  return Array.from(map.values())
}

// ============================================================
// 三选一冲突解决
// ============================================================
export async function resolveConflict(userId, ledgerStore, conflict, choice) {
  const { table, id, cloud_record } = conflict
  let rec
  try { rec = await db.get(table, id) } catch (e) { rec = null }

  if (choice === 'keep_local') {
    if (rec) {
      rec.base_version = cloud_record.version
      rec.sync_status = 'dirty'
      await db.put(table, rec)
    }
    removeConflict(userId, table, id)
    await useLedgerStore().reloadFromDb()
    const res = await pushSingle(userId, table, rec)
    _notify()
    return { ok: true, ...res }
  }

  if (choice === 'keep_cloud') {
    const merged = rec
      ? { ...rec, ...businessFields(table, cloud_record), version: cloud_record.version, base_version: cloud_record.version, updated_at: cloud_record.updated_at, deleted_at: cloud_record.deleted_at, updated_by: cloud_record.updated_by, sync_status: 'synced' }
      : { ...syncMeta(), id, ...businessFields(table, cloud_record), version: cloud_record.version, base_version: cloud_record.version, updated_at: cloud_record.updated_at, deleted_at: cloud_record.deleted_at, updated_by: cloud_record.updated_by, sync_status: 'synced' }
    await db.put(table, merged)
    removeConflict(userId, table, id)
    await useLedgerStore().reloadFromDb()
    _notify()
    return { ok: true }
  }

  if (choice === 'keep_both') {
    // 1) cloud 覆盖原 id（synced）
    const cloudMerged = rec
      ? { ...rec, ...businessFields(table, cloud_record), version: cloud_record.version, base_version: cloud_record.version, updated_at: cloud_record.updated_at, deleted_at: cloud_record.deleted_at, updated_by: cloud_record.updated_by, sync_status: 'synced' }
      : { ...syncMeta(), id, ...businessFields(table, cloud_record), version: cloud_record.version, base_version: cloud_record.version, updated_at: cloud_record.updated_at, deleted_at: cloud_record.deleted_at, updated_by: cloud_record.updated_by, sync_status: 'synced' }
    await db.put(table, cloudMerged)

    // 2) 本地修改克隆为全新 UUID 新记录（base_version=0, dirty）
    const localFields = businessFields(table, conflict.client_record || rec || {})
    const newId = uuid()
    const clone = {
      ...syncMeta(),
      id: newId,
      ...localFields,
      deleted_at: null,
      version: 1,
      base_version: 0,
      sync_status: 'dirty',
    }
    await db.put(table, clone)

    // 3) 移出清单 + 重算 + 推送新记录
    removeConflict(userId, table, id)
    await useLedgerStore().reloadFromDb()
    const res = await pushSingle(userId, table, clone)
    _notify()
    return { ok: true, newId, ...res }
  }

  return { ok: false, error: 'unknown_choice' }
}

/**
 * 批量解决全部冲突（千条差异一键处理，绝不逐条发 HTTP）。
 * choice: 'keep_local' | 'keep_cloud' | 'keep_both'
 * - 先在本地循环写完 IndexedDB（keep_local 把 base_version 对齐云端并置 dirty；keep_cloud 对齐云端置 synced；keep_both 克隆本地为新 UUID）
 * - 只调用一次 useLedgerStore().reloadFromDb()
 * - 只发一次批量 pushChanges()（把 keep_local 改动的记录一次性推上云）
 * - 最后清空冲突清单 + _notify()
 */
export async function resolveAllConflicts(userId, choice) {
  const all = readConflicts(userId)
  if (!all.length) return { resolved: 0, pushed: 0, conflicts: 0 }
  const ledgerStore = useLedgerStore()
  const pushTables = {}
  let toPush = 0

  for (const c of all) {
    const { table, id, cloud_record } = c
    let rec
    try { rec = await db.get(table, id) } catch (e) { rec = null }

    if (choice === 'keep_local') {
      if (rec) {
        rec.base_version = cloud_record.version
        rec.sync_status = 'dirty'
        await db.put(table, rec)
        pushTables[table] = pushTables[table] || []
        pushTables[table].push(rec)
        toPush++
      }
    } else if (choice === 'keep_cloud') {
      const merged = rec
        ? { ...rec, ...businessFields(table, cloud_record), version: cloud_record.version, base_version: cloud_record.version, updated_at: cloud_record.updated_at, deleted_at: cloud_record.deleted_at, updated_by: cloud_record.updated_by, sync_status: 'synced' }
        : { ...syncMeta(), id, ...businessFields(table, cloud_record), version: cloud_record.version, base_version: cloud_record.version, updated_at: cloud_record.updated_at, deleted_at: cloud_record.deleted_at, updated_by: cloud_record.updated_by, sync_status: 'synced' }
      await db.put(table, merged)
    } else if (choice === 'keep_both') {
      const cloudMerged = rec
        ? { ...rec, ...businessFields(table, cloud_record), version: cloud_record.version, base_version: cloud_record.version, updated_at: cloud_record.updated_at, deleted_at: cloud_record.deleted_at, updated_by: cloud_record.updated_by, sync_status: 'synced' }
        : { ...syncMeta(), id, ...businessFields(table, cloud_record), version: cloud_record.version, base_version: cloud_record.version, updated_at: cloud_record.updated_at, deleted_at: cloud_record.deleted_at, updated_by: cloud_record.updated_by, sync_status: 'synced' }
      await db.put(table, cloudMerged)
      const localFields = businessFields(table, c.client_record || rec || {})
      const clone = {
        ...syncMeta(),
        id: uuid(),
        ...localFields,
        deleted_at: null,
        version: 1,
        base_version: 0,
        sync_status: 'dirty',
      }
      await db.put(table, clone)
      pushTables[table] = pushTables[table] || []
      pushTables[table].push(clone)
      toPush++
    }
  }

  // 只重算一次 + 只批量推送一次
  await ledgerStore.reloadFromDb()
  let pushed = 0
  let newConflicts = 0
  if (toPush > 0) {
    const changes = {}
    for (const t of Object.keys(pushTables)) {
      changes[t] = pushTables[t].map((r) => localRecordToPush(t, r))
    }
    const pushRes = await pushChanges(changes)
    if (pushRes.ok) {
      const acc = (pushRes.data && pushRes.data.accepted) || []
      const conf = (pushRes.data && pushRes.data.conflicts) || []
      for (const a of acc) await applyAccepted(a.table, a.id, a.new_version)
      pushed = acc.length
      newConflicts = conf.length
      if (conf.length > 0) {
        writeConflicts(userId, mergeConflicts(readConflicts(userId), conf))
        for (const c of conf) await markLocalConflict(c.table, c.id)
      }
    }
  }

  // 清空本轮已处理的冲突清单
  const remaining = readConflicts(userId).filter((c) =>
    !(all.some((x) => x.table === c.table && x.id === c.id) && choice !== 'keep_both')
  )
  // keep_local/keep_cloud 处理完即移除；keep_both 移除原冲突（克隆已单独推）
  writeConflicts(userId, remaining)

  _notify()
  return { resolved: all.length, pushed, conflicts: newConflicts, remaining: remaining.length }
}

function removeConflict(userId, table, id) {
  const list = readConflicts(userId).filter((c) => !(c.table === table && c.id === id))
  writeConflicts(userId, list)
}

async function pushSingle(userId, table, record) {
  if (!record) return { pushed: 0 }
  const pushRes = await pushChanges({ [table]: [localRecordToPush(table, record)] })
  if (!pushRes.ok) return { pushed: 0, error: 'push_failed' }
  const acc = (pushRes.data && pushRes.data.accepted) || []
  const conf = (pushRes.data && pushRes.data.conflicts) || []
  for (const a of acc) await applyAccepted(a.table, a.id, a.new_version)
  if (conf.length > 0) {
    writeConflicts(userId, mergeConflicts(readConflicts(userId), conf))
    for (const c of conf) await markLocalConflict(c.table, c.id)
  }
  return { pushed: acc.length, conflicts: conf.length }
}

// ============================================================
// 防抖触发器
// ============================================================
let _debounceTimer = null
const DEBOUNCE_MS = 1500


// 通用账本合并：把 sourceLedgerId 的全部数据并入 targetLedgerId（支持任意本地/云端账本）。
// 复用分类按 (type+name)、账户按 name 对齐；迁移流水与预算。
// 同步区别（关键）：
//   - 从未上云的记录（base_version===0，含游客草稿本及其中种子）-> hardDelete（云端本就没有）
//   - 已上云的源账本及其重复账户/分类（base_version>0）-> softDelete（写 deleted_at + dirty，云端同步删除，不复活）
// pushDirty=true 时合并完成后立即把 dirty 记录推上云
export async function mergeLedgerIntoTarget(sourceLedgerId, targetLedgerId, { userId = null, pushDirty = true } = {}) {
  if (!sourceLedgerId || !targetLedgerId || sourceLedgerId === targetLedgerId) {
    return { ok: false, error: 'invalid_ids' }
  }
  const txs = (await db.listAll('transactions')).filter((t) => t.ledger_id === sourceLedgerId && t.deleted_at == null)
  const bds = (await db.listAll('budgets')).filter((b) => b.ledger_id === sourceLedgerId && b.deleted_at == null)
  const allAccounts = await db.listAll('accounts')
  const allCategories = await db.listAll('categories')
  const cloudAccounts = allAccounts.filter((a) => a.ledger_id === targetLedgerId && a.deleted_at == null)
  const cloudCategories = allCategories.filter((c) => c.ledger_id === targetLedgerId && c.deleted_at == null)

  // --- 分类对齐（type+name）---
  const catMap = {} // sourceCatId -> targetCatId
  const localCats = allCategories.filter((c) => c.ledger_id === sourceLedgerId && c.deleted_at == null)
  for (const lc of localCats) {
    const target = cloudCategories.find((cc) => cc.type === lc.type && cc.name === lc.name)
    if (target) {
      catMap[lc.id] = target.id // 同名：映射到云端，源项归入待删
    } else if (lc.base_version && Number(lc.base_version) > 0) {
      // 已上云且目标无同名 -> 迁入目标账本（dirty，推上云时云端新建）
      lc.ledger_id = targetLedgerId
      lc.sync_status = 'dirty'
      lc.base_version = 0
      await db.put('categories', lc)
      catMap[lc.id] = lc.id
    }
    // base_version===0 且无同名：留在原位，随后 hardDelete
  }
  // 同名（重复）源分类：base_version>0 走 softDelete，否则 hardDelete
  for (const lc of localCats) {
    if (catMap[lc.id] && catMap[lc.id] !== lc.id) {
      if (lc.base_version && Number(lc.base_version) > 0) await db.softDelete('categories', lc.id)
      else await db.hardDelete('categories', lc.id)
    }
  }

  // --- 账户对齐（name）---
  const accMap = {} // sourceAccId -> targetAccId
  const localAccs = allAccounts.filter((a) => a.ledger_id === sourceLedgerId && a.deleted_at == null)
  for (const la of localAccs) {
    const target = cloudAccounts.find((ca) => ca.name === la.name)
    if (target) {
      accMap[la.id] = target.id // 同名：映射，源项归入待删
    } else if (la.base_version && Number(la.base_version) > 0) {
      la.ledger_id = targetLedgerId
      la.sync_status = 'dirty'
      la.base_version = 0
      await db.put('accounts', la)
      accMap[la.id] = la.id
    }
    // base_version===0 且无同名：留在原位，随后 hardDelete
  }
  for (const la of localAccs) {
    if (accMap[la.id] && accMap[la.id] !== la.id) {
      if (la.base_version && Number(la.base_version) > 0) await db.softDelete('accounts', la.id)
      else await db.hardDelete('accounts', la.id)
    }
  }

  // --- 迁移流水与预算 ---
  for (const t of txs) {
    t.ledger_id = targetLedgerId
    t.sync_status = 'dirty'
    t.base_version = 0
    if (t.category_id && catMap[t.category_id]) t.category_id = catMap[t.category_id]
    if (t.account_id && accMap[t.account_id]) t.account_id = accMap[t.account_id]
    if (t.target_account_id && accMap[t.target_account_id]) t.target_account_id = accMap[t.target_account_id]
    await db.put('transactions', t)
  }
  for (const b of bds) {
    b.ledger_id = targetLedgerId
    b.sync_status = 'dirty'
    b.base_version = 0
    if (b.category_id && catMap[b.category_id]) b.category_id = catMap[b.category_id]
    await db.put('budgets', b)
  }

  // --- 删除被掏空的源账本：已上云 -> softDelete（云端同步删，不复活）；从未上云 -> hardDelete ---
  const src = (await db.listAll('ledgers')).find((l) => l.id === sourceLedgerId)
  if (src && src.base_version && Number(src.base_version) > 0) {
    await db.softDelete('ledgers', sourceLedgerId)
  } else {
    await db.hardDelete('ledgers', sourceLedgerId)
  }

  // --- 切到目标账本 + 刷新 + 立即 push ---
  const liveStore = useLedgerStore()
  liveStore.activeLedgerId = targetLedgerId
  await liveStore.reloadFromDb()
  if (pushDirty && userId) {
    await pushDirtyChanges(userId)
  }
  if (SYNC_DEBUG) console.log('[sync] 合并完成：', sourceLedgerId.slice(0,8), '->', targetLedgerId.slice(0,8), '流水', txs.length, '预算', bds.length)
  return { ok: true, merged: txs.length + bds.length }
}

// 仅推送当前用户本地 dirty/未同步记录（融合后上云用）
async function pushDirtyChanges(userId) {
  const out = {}
  for (const table of SYNC_TABLES) {
    if (table === 'account_types') continue
    let rows
    try { rows = await db.listAll(table) } catch (e) { rows = [] }
    const list = rows.filter(isPushable)
    if (list.length > 0) out[table] = list.map((r) => localRecordToPush(table, r))
  }
  const hasDirty = Object.keys(out).some((t) => out[t].length > 0)
  if (!hasDirty) return
  const res = await pushChanges(out)
  if (res.ok) {
    const accepted = (res.data && res.data.accepted) || []
    for (const a of accepted) await applyAccepted(a.table, a.id, a.new_version)
  }
}


export function scheduleSync(authStore, ledgerStore, userId, force = false) {
  if (!userId || !authStore || !authStore.isLoggedIn) return
  if (force) {
    if (_debounceTimer) { clearTimeout(_debounceTimer); _debounceTimer = null }
    runSync(authStore, ledgerStore, userId).catch(() => {})
    return
  }
  if (_debounceTimer) clearTimeout(_debounceTimer)
  _debounceTimer = setTimeout(() => {
    _debounceTimer = null
    runSync(authStore, ledgerStore, userId).catch(() => {})
  }, DEBOUNCE_MS)
}

export function onOnlineSync(authStore, ledgerStore, userId) {
  if (authStore && authStore.isLoggedIn && userId) {
    scheduleSync(authStore, ledgerStore, userId, true)
  }
}