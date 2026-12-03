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
import { uuid, syncMeta } from '../db/schema.js'
import { useLedgerStore } from '../store/ledger.js'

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
let _pendingMergeResolver = null
const _listeners = new Set()
// 开发态日志开关（H5 dev 默认开，生产关）
const SYNC_DEBUG = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.DEV === true) ||
  (typeof globalThis !== 'undefined' && globalThis.__XZB_DEBUG_REQUEST_URL__ === true)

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
  await mergeLocalIntoCloudLedger(local, target, userId)
}

// 用户选择「保留为独立账本」
export async function resolveMergeAsSeparate(userId) {
  const pm = _pendingMerge
  if (!pm) return
  // 把本地离线账本改名「离线账本」并正常 push 上云
  try {
    const ledgers = await db.listAll('ledgers')
    const local = ledgers.find((l) => l.id === pm.localLedgerId)
    if (local) {
      local.name = '离线账本'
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
  try { return Number(localStorage.getItem(cursorKey(userId))) || 0 } catch (e) { return 0 }
}
function writeCursor(userId, ts) {
  try { localStorage.setItem(cursorKey(userId), String(ts)) } catch (e) { /* ignore */ }
}

export function readConflicts(userId) {
  try {
    const raw = localStorage.getItem(conflictKey(userId))
    return raw ? JSON.parse(raw) : []
  } catch (e) { return [] }
}
function writeConflicts(userId, list) {
  try {
    if (Array.isArray(list) && list.length === 0) localStorage.removeItem(conflictKey(userId))
    else localStorage.setItem(conflictKey(userId), JSON.stringify(list))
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

function isOnline() {
  try { return navigator.onLine !== false } catch (e) { return true }
}

// ============================================================
// 主同步流程
// ============================================================
// 把「纯空本地默认种子账本」改名，避免与云端同名「默认账本」混淆
async function renameLocalEmptySeedLedger() {
  try {
    const ledgers = await db.listAll('ledgers')
    const emptyDefault = ledgers.find((l) => l.is_default && l.deleted_at == null && !l.updated_by && Number(l.version || 0) <= 1)
    if (!emptyDefault) return
    const txCount = (await db.listAll('transactions')).filter((t) => t.ledger_id === emptyDefault.id && t.deleted_at == null).length
    if (txCount === 0) {
      emptyDefault.name = '离线账本'
      emptyDefault.sync_status = 'dirty'
      emptyDefault.base_version = emptyDefault.base_version || 0
      await db.put('ledgers', emptyDefault)
      if (SYNC_DEBUG) console.log('[sync] 本地空种子账本改名为「离线账本」', emptyDefault.id.slice(0,8))
    }
  } catch (e) {
    if (SYNC_DEBUG) console.warn('[sync] 改名空种子账本失败', e)
  }
}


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

// 清理本地纯空种子账本 + 其未同步的种子账户/分类（避免列表里多个同名「默认账本」）
export async function cleanupEmptySeedLedgers() {
  const ledgers = await db.listAll('ledgers')
  let removed = 0
  for (const l of ledgers) {
    if (await isPureEmptySeedLedger(l)) {
      await db.hardDelete('ledgers', l.id)
      // 删除该账本下 base_version===0（从未上云）的种子账户/分类
      const accounts = await db.listAll('accounts')
      const categories = await db.listAll('categories')
      for (const a of accounts.filter((x) => x.ledger_id === l.id && x.base_version <= 0 && x.sync_status !== 'dirty')) {
        await db.hardDelete('accounts', a.id)
      }
      for (const c of categories.filter((x) => x.ledger_id === l.id && x.base_version <= 0 && x.sync_status !== 'dirty')) {
        await db.hardDelete('categories', c.id)
      }
      removed++
      if (SYNC_DEBUG) console.log('[sync] 清理本地空种子账本', l.id.slice(0,8), l.name)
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
        writeCursor(userId, pullRes.data.server_time || Date.now())
        const cloudLedgers = records.ledgers || []
        cloudLedgerPulled = cloudLedgers.length

        if (SYNC_DEBUG) console.log('[sync] 云端账本=', cloudLedgers.length, '本地离线流水=', localTxCount)

        if (cloudLedgers.length > 0 && localTxCount > 0) {
          // 本地有离线记账 且 云端已有账本 -> 暂停 push，弹融合选择弹窗
          const target = cloudLedgers.find((c) => c.is_default) || cloudLedgers[0]
          mergePending = {
            localLedgerId: localTx[0] && localTx[0].ledger_id,
            targetLedgerId: target.id,
            txCount: localTxCount,
            cloudName: target.name || '云端账本',
            userId,
          }
          _pendingMerge = mergePending
            _notify()
          if (SYNC_DEBUG) console.log('[sync] 检测到离线流水+云端账本，暂停等待用户选择融合', mergePending)
          // 不 push、不 cleanup，直接跳到「刷新 store」段
        } else if (cloudLedgers.length > 0 && localTxCount === 0) {
          // 本地纯空种子 + 云端有账本 -> 清理空种子并智能选主账本
          skipSeedPush = true
          if (SYNC_DEBUG) console.log('[sync] 纯空种子：清理本地空账本并切到云端有数据账本')
          await cleanupEmptySeedLedgers()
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


    // ---------- 3) push 产生的 conflicts 写入清单 ----------
    if (conflicts.length > 0) {
      const existing = readConflicts(userId)
      writeConflicts(userId, mergeConflicts(existing, conflicts))
      for (const c of conflicts) await markLocalConflict(c.table, c.id)
      if (SYNC_DEBUG) console.log('[sync] push 冲突', conflicts.length, '条', JSON.stringify(conflicts.map(c=>c.table+':'+c.id)))
    }

      // ---------- 4) 刷新 store + 重算余额 + 智能切账本（必然执行，不靠参数）----------
      await liveStore.reloadFromDb()
      if (mergePending) {
        // 离线流水+云端账本：不自动切、不自动 push，交给融合选择弹窗
        if (SYNC_DEBUG) console.log('[sync] 等待用户融合选择', mergePending)
        _notify()
        } else {
          _pendingMerge = null
        const prevLedgerId = liveStore.activeLedgerId
        if (since === 0 || cloudLedgerPulled > 0) {
          await cleanupEmptySeedLedgers()
          await liveStore.reloadFromDb()
          await pickPrimaryLedger(liveStore)
        } else {
          await smartSwitchLedger(liveStore)
        }
        const switchedLedger = liveStore.activeLedgerId && liveStore.activeLedgerId !== prevLedgerId
        if (cloudLedgerPulled > 0 && (switchedLedger || liveStore.transactions.length > 0)) {
          try { uni.showToast({ title: '已同步云端数据，可切换账本', icon: 'none', duration: 2000 }) } catch (e) {}
        }
        _notify()
      }
      const pulledCount = (pullRes && pullRes.ok && pullRes.data)
        ? Object.values(pullRes.data.records || {}).reduce((sum, arr) => sum + arr.length, 0)
        : 0
    if (SYNC_DEBUG) console.log('[sync] 完成 accepted=' + accepted.length + ' pulled=' + pulledCount + ' conflicts=' + readConflicts(userId).length)
    return {
      skipped: false,
      accepted: accepted.length,
      pulled: pulledCount,
      conflicts: readConflicts(userId).length,
        mergePending,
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
    return { ok: true, ...res }
  }

  if (choice === 'keep_cloud') {
    const merged = rec
      ? { ...rec, ...businessFields(table, cloud_record), version: cloud_record.version, base_version: cloud_record.version, updated_at: cloud_record.updated_at, deleted_at: cloud_record.deleted_at, updated_by: cloud_record.updated_by, sync_status: 'synced' }
      : { ...syncMeta(), id, ...businessFields(table, cloud_record), version: cloud_record.version, base_version: cloud_record.version, updated_at: cloud_record.updated_at, deleted_at: cloud_record.deleted_at, updated_by: cloud_record.updated_by, sync_status: 'synced' }
    await db.put(table, merged)
    removeConflict(userId, table, id)
    await useLedgerStore().reloadFromDb()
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
    return { ok: true, newId, ...res }
  }

  return { ok: false, error: 'unknown_choice' }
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
// 智能切账本：pull 后若当前激活账本无数据，切到云端有数据的账本
// ============================================================
async function smartSwitchLedger(ledgerStore) {
  if (!ledgerStore || !Array.isArray(ledgerStore.ledgers)) return
  const ledgers = ledgerStore.ledgers.filter((l) => l.deleted_at == null)
  if (ledgers.length === 0) return
  const txs = ledgerStore.transactions || []
  const accounts = ledgerStore.accounts || []
  function hasData(id) {
    const t = txs.filter((x) => x.ledger_id === id && x.deleted_at == null).length
    const a = accounts.filter((x) => x.ledger_id === id && x.deleted_at == null).length
    return t + a
  }
  const currentId = ledgerStore.activeLedgerId
  const currentHasData = currentHasDataLocal(currentId, hasData)
  if (currentHasData > 0) return // 当前账本有数据，不切

  // 当前账本无数据：找一个「有数据」或「是 is_default 且来自云端（有 updated_by/version>0）」的账本
  let target = null
  // 优先：有流水/账户的账本
  const withData = ledgers.filter((l) => hasData(l.id) > 0)
  if (withData.length > 0) {
    // 若其中包含 is_default 优先
    target = withData.find((l) => l.is_default) || withData[0]
  } else {
    // 都没有数据：选 is_default 的云端账本（version>0 表示同步过）
    const cloudDefault = ledgers.filter((l) => l.is_default && Number(l.version || 0) > 0)
    if (cloudDefault.length > 0) {
      // 避免一堆同名空默认账本：选 updated_by 非空（云端来的）的
      target = cloudDefault.find((l) => l.updated_by) || cloudDefault[0]
    }
  }
  if (target && target.id !== currentId) {
    if (SYNC_DEBUG) console.log('[sync] 智能切账本:', currentId ? currentId.slice(0,8) : '(none)', '->', target.id.slice(0,8), target.name)
    ledgerStore.activeLedgerId = target.id
    ledgerStore.recomputeBalances()
  }
}
function currentHasDataLocal(id, hasDataFn) {
  if (!id) return 0
  return hasDataFn(id)
}

// ============================================================
// 防抖触发器
// ============================================================
let _debounceTimer = null
const DEBOUNCE_MS = 1500


// 一键融合：把离线账本(localLedgerId)的数据并进云端账本(targetCloudLedgerId)
export async function mergeLocalIntoCloudLedger(localLedgerId, targetCloudLedgerId, userId) {
  if (!localLedgerId || !targetCloudLedgerId) return { ok: false, error: 'invalid_ids' }
  const txs = (await db.listAll('transactions')).filter((t) => t.ledger_id === localLedgerId && t.deleted_at == null)
  const bds = (await db.listAll('budgets')).filter((b) => b.ledger_id === localLedgerId && b.deleted_at == null)
  if (txs.length === 0 && bds.length === 0) {
    // 没数据可融，直接删掉空账本
    await db.hardDelete('ledgers', localLedgerId)
    return { ok: true, merged: 0 }
  }
  const localAccounts = await db.listAll('accounts')
  const localCategories = await db.listAll('categories')
  const cloudAccounts = (await db.listAll('accounts')).filter((a) => a.ledger_id === targetCloudLedgerId && a.deleted_at == null)
  const cloudCategories = (await db.listAll('categories')).filter((c) => c.ledger_id === targetCloudLedgerId && c.deleted_at == null)

  // --- 分类对齐 (type, name) ---
  const catMap = {} // localCatId -> cloudCatId
  const localCats = localCategories.filter((c) => c.ledger_id === localLedgerId && c.deleted_at == null)
  for (const lc of localCats) {
    const target = cloudCategories.find((cc) => cc.type === lc.type && cc.name === lc.name)
    if (target) {
      catMap[lc.id] = target.id
    } else {
      // 云端没有同名分类 -> 把该分类迁移到云端账本并标 dirty
      lc.ledger_id = targetCloudLedgerId
      lc.sync_status = 'dirty'
      lc.base_version = 0
      await db.put('categories', lc)
      catMap[lc.id] = lc.id
    }
  }
  // 未被流水/预算引用的本地分类：直接迁移（保留）
  const referencedCatIds = new Set([...txs, ...bds].map((x) => x.category_id).filter(Boolean))
  for (const lc of localCats) {
    if (!referencedCatIds.has(lc.id)) {
      lc.ledger_id = targetCloudLedgerId
      lc.sync_status = 'dirty'
      lc.base_version = 0
      await db.put('categories', lc)
    }
  }

  // --- 账户对齐 (name) ---
  const accMap = {} // localAccId -> cloudAccId
  const localAccs = localAccounts.filter((a) => a.ledger_id === localLedgerId && a.deleted_at == null)
  for (const la of localAccs) {
    const target = cloudAccounts.find((ca) => ca.name === la.name)
    if (target) {
      accMap[la.id] = target.id
    } else {
      la.ledger_id = targetCloudLedgerId
      la.sync_status = 'dirty'
      la.base_version = 0
      await db.put('accounts', la)
      accMap[la.id] = la.id
    }
  }
  // 未被流水引用的本地账户：迁移保留
  const referencedAccIds = new Set(txs.flatMap((x) => [x.account_id, x.target_account_id]).filter(Boolean))
  for (const la of localAccs) {
    if (!referencedAccIds.has(la.id)) {
      la.ledger_id = targetCloudLedgerId
      la.sync_status = 'dirty'
      la.base_version = 0
      await db.put('accounts', la)
    }
  }

  // --- 迁移流水与预算 ---
  for (const t of txs) {
    t.ledger_id = targetCloudLedgerId
    t.sync_status = 'dirty'
    t.base_version = 0
    if (t.category_id && catMap[t.category_id]) t.category_id = catMap[t.category_id]
    if (t.account_id && accMap[t.account_id]) t.account_id = accMap[t.account_id]
    if (t.target_account_id && accMap[t.target_account_id]) t.target_account_id = accMap[t.target_account_id]
    await db.put('transactions', t)
  }
  for (const b of bds) {
    b.ledger_id = targetCloudLedgerId
    b.sync_status = 'dirty'
    b.base_version = 0
    if (b.category_id && catMap[b.category_id]) b.category_id = catMap[b.category_id]
    await db.put('budgets', b)
  }

  // --- 清理被掏空的本地账本 + 未迁移的重复种子账户/分类 ---
  await db.hardDelete('ledgers', localLedgerId)
  const remainingAccs = localAccounts.filter((a) => a.ledger_id === localLedgerId && !referencedAccIds.has(a.id))
  for (const a of remainingAccs) {
    if (a.base_version <= 0 && a.sync_status !== 'dirty') await db.hardDelete('accounts', a.id)
  }
  const remainingCats = localCategories.filter((c) => c.ledger_id === localLedgerId && !referencedCatIds.has(c.id))
  for (const c of remainingCats) {
    if (c.base_version <= 0 && c.sync_status !== 'dirty') await db.hardDelete('categories', c.id)
  }

  // --- 切到目标账本 + 刷新 + 立即 push ---
  const liveStore = useLedgerStore()
  liveStore.activeLedgerId = targetCloudLedgerId
  await liveStore.reloadFromDb()
  if (userId) {
    await pushDirtyChanges(userId)
  }
  if (SYNC_DEBUG) console.log('[sync] 融合完成：本地', txs.length, '流水 +', bds.length, '预算 -> 云端账本', targetCloudLedgerId.slice(0,8))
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
