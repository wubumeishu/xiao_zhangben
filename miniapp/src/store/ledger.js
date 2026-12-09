/**
 * 全局 Pinia Store：账本 + 账户 + 分类 + 流水 + 预算。
 * 所有读写都走本地 db 层（Local-First），UI 立即响应。
 *
 * 状态设计：
 * - ledgers / accounts / categories / transactions / budgets 五个集合
 * - activeLedgerId：当前激活账本
 * - balances：Map<accountId, number>（按需计算，缓存）
 */

import { defineStore } from 'pinia'
import { db, summarizeMonth as summarizeMonthCalc } from '../db/index.js'
import { uuid, syncMeta, seedCategories, seedAccounts } from '../db/schema.js'
import { parseOccurredAt, monthKey, nowLocalISO } from '../utils/datetime.js'

// 本地数据变更信号（供同步引擎防抖触发）：store 增删改后 emit('dirty')
let _dirtyListeners = new Set()
export function onLedgerDirty(fn) {
  _dirtyListeners.add(fn)
  return () => _dirtyListeners.delete(fn)
}
function emitDirty() {
  for (const l of _dirtyListeners) { try { l() } catch (e) { /* ignore */ } }
}

/**
 * Bug 5 加固：修改/软删除记录时统一调用。
 * 无论原记录 sync_status 是什么（synced/conflict/dirty…），强制置 'dirty'；
 * 同时严格保留原记录的 base_version 不变（绝不被调用方 patch 误改）。
 */
function markDirty(rec, patch) {
  const preservedBaseVersion = rec && 'base_version' in rec ? rec.base_version : 0
  const patchHasBaseVersion = patch && 'base_version' in patch
  Object.assign(rec, patch, { updated_at: Date.now(), version: (rec.version || 1) + 1, sync_status: 'dirty' })
  // patch 若误带 base_version（或 record 原本没有该字段），一律恢复原值
  rec.base_version = preservedBaseVersion
  void patchHasBaseVersion
  return rec
}

export const useLedgerStore = defineStore('ledger', {
  state: () => ({
    ledgers: [],
    accounts: [],
    categories: [],
    transactions: [],
    budgets: [],
    activeLedgerId: null,
    balances: {}, // accountId → balance
    initialized: false,
    syncTick: 0, // 同步数据刷新计数：pull 后 ++，驱动已挂载页面强制重算
    editingTransaction: null, // 统一「编辑流水」弹层当前目标（由各页面设置）
    editingAccount: null, // 编辑入口来自某账户时限制可改账户
  }),

  getters: {
    activeLedger: (state) =>
      state.ledgers.find((l) => l.id === state.activeLedgerId) ||
      state.ledgers.find((l) => l.is_default) ||
      null,

    activeAccounts: (state) => {
      void state.syncTick
      return state.accounts.filter(
        (a) => a.ledger_id === state.activeLedgerId && a.deleted_at == null
      )
    },

    activeCategories: (state) => {
      void state.syncTick
      return state.categories.filter(
        (c) => c.ledger_id === state.activeLedgerId && c.deleted_at == null
      )
    },

    activeTransactions: (state) => {
      // 读取 syncTick 建立依赖（返回前先触达），pull 后 tick++ 会让本 getter 重新求值
      void state.syncTick
      return state.transactions.filter(
        (t) => t.ledger_id === state.activeLedgerId && t.deleted_at == null
      )
    },

    activeBudgets: (state) => {
      void state.syncTick
      return state.budgets.filter(
        (b) => b.ledger_id === state.activeLedgerId && b.deleted_at == null
      )
    },

    activeBalances: (state) => {
      const out = {}
      for (const a of state.activeAccounts) {
        out[a.id] = state.balances[a.id] ?? 0
      }
      return out
    },
  },

  actions: {
    /**
     * 初始化：加载全部数据 + 确保种子 + 设置默认激活账本。
     */
    async init() {
      if (this.initialized) return
      await db.init()

      this.ledgers = await db.listAll('ledgers')
      this.accounts = await db.listAll('accounts')
      this.categories = await db.listAll('categories')
      this.transactions = await db.listAll('transactions')
      this.budgets = await db.listAll('budgets')

      // 默认激活账本
      const def = this.ledgers.find((l) => l.is_default && l.deleted_at == null)
      this.activeLedgerId = def ? def.id : this.ledgers[0]?.id || null

      // 兜底：仅剩 1 个未删除账本且非默认时，自动设为默认 + 激活
      await this.ensureLastLedgerDefault()
      this.recomputeBalances()
      this.initialized = true
    },

    /**
     * 同步引擎 pull 完成后调用：重新加载全部本地数据 + 重算账户余额。
     * 幂等、可重复调用；保持当前激活账本（若已被删/无数据则由调用方 smartSwitchLedger 处理）。
     */
    async reloadFromDb() {
      this.ledgers = await db.listAll('ledgers')
      this.accounts = await db.listAll('accounts')
      this.categories = await db.listAll('categories')
      this.transactions = await db.listAll('transactions')
      this.budgets = await db.listAll('budgets')
      // 保持当前激活账本有效（若该账本已不存在则回退到默认）
      const cur = this.ledgers.find((l) => l.id === this.activeLedgerId && l.deleted_at == null)
      if (!cur) {
        const def = this.ledgers.find((l) => l.is_default && l.deleted_at == null)
        this.activeLedgerId = def ? def.id : this.ledgers[0]?.id || null
      }
      this.recomputeBalances()
      // 兜底：仅剩 1 个未删除账本时自动设为默认 + 激活
      await this.ensureLastLedgerDefault()
      // Phase 6B：空壳账本自愈（幂等）—— 有效分类数为 0 时自动补齐默认分类；有效账户数为 0 时自动补齐默认账户
      await this._healEmptyShellLedger(this.activeLedgerId)
      this.syncTick += 1
      this.initialized = true
      console.log('[sync] store 已刷新', {
        ledgers: this.ledgers.length,
        tx: this.transactions.length,
        activeLedgerId: this.activeLedgerId,
        activeTx: this.activeTransactions.length,
      })
    },

    /**
     * Phase 6B：空壳账本自愈（幂等）。
     * 若当前活跃账本有效分类数为 0，自动补齐默认收支分类并标 dirty 待同步；
     * 若有效账户数为 0，自动补齐默认账户并标 dirty 待同步。
     * 已有数据时不强行复生（避免用户删掉的分类/账户反复复活）。
     */
    async _healEmptyShellLedger(ledgerId) {
      if (!ledgerId) return
      const aliveCats = this.categories.filter((c) => c.ledger_id === ledgerId && c.deleted_at == null)
      const aliveAccts = this.accounts.filter((a) => a.ledger_id === ledgerId && a.deleted_at == null)
      if (aliveCats.length === 0 || aliveAccts.length === 0) {
        const result = await this.seedLedgerContent(ledgerId)
        if (result.cats > 0 || result.accts > 0) {
          console.log('[sync] 空壳账本自愈：补齐分类 ' + result.cats + ' 个，账户 ' + result.accts + ' 个（' + ledgerId + '）')
        }
      }
    },

    /**
     * 兜底：未删除账本仅剩 1 本且其 is_default !== true 时，自动设为默认并设为 active。
     * 在 deleteLedger / reloadFromDb / init 后调用，保证「最后一个账本」始终是默认且激活。
     * @returns 是否触发了自动设默认（true 表示落库 + 标 dirty）
     */
    async ensureLastLedgerDefault() {
      const alive = this.ledgers.filter((l) => l.deleted_at == null)
      if (alive.length !== 1) return false
      const only = alive[0]
      if (only.is_default === true) {
        this.activeLedgerId = only.id
        return false
      }
      only.is_default = true
      only.base_version = only.base_version || 0
      only.sync_status = 'dirty'
      await db.put('ledgers', only)
      this.activeLedgerId = only.id
      this.syncTick += 1
      return true
    },

    /**
     * 重算所有账户余额（铁律）。
     */
    recomputeBalances() {
      // 铁律：含 transfer 双向变动（源账户 -amount，目标账户 +amount）
      const txs = this.transactions.filter((t) => t.deleted_at == null)
      const map = db.calcAllAccountBalances(this.accounts, txs)
      this.balances = {}
      for (const [k, v] of map.entries()) this.balances[k] = v
    },

    /**
     * 导入流水前：为记录缺失的 (type, mappedCategoryName) 分类自动补建（幂等）。
     * 供 XLSX 分包导入复用。
     */
    async ensureCategoriesForImport() {
      // 空实现占位：实际补建在调用方按记录逐条 ensure
      return 0
    },

    // ---- 账本 ----
    async switchLedger(id) {
      if (!this.ledgers.find((l) => l.id === id)) return
      this.activeLedgerId = id
    },

    // ---- 批量入库（支付宝 CSV 导入等）：一次性写 IndexedDB，仅重算一次 + 触发一次同步 ----
    async bulkCreateTransactions(items) {
      if (!items || items.length === 0) return { created: 0 }
      // 逐条落盘（toPlainRecord 在 db.put 内部已做纯对象克隆，杜绝 DataCloneError）
      for (const it of items) {
        await db.put('transactions', it)
      }
      // 全部落盘后统一刷新集合，避免几百笔触发几百次响应式更新
      this.transactions = await db.listAll('transactions')
      this.recomputeBalances()
      this.syncTick += 1
      emitDirty() // 仅一次 -> 同步引擎防抖自动上云
      return { created: items.length }
    },

    // ---- 统一「编辑流水」弹层入口（挂在 index.vue 主壳）----
    openEditTransaction(tx, account) {
      this.editingTransaction = tx || null
      this.editingAccount = account || null
    },
    closeEditTransaction() {
      this.editingTransaction = null
      this.editingAccount = null
    },

    async createLedger(name, icon) {
      const rec = {
        id: uuid(),
        name: name || '新账本',
        icon: icon || '📒',
        is_default: this.ledgers.length === 0,
        ...syncMeta(),
        sync_status: 'dirty',
      }
      await db.put('ledgers', rec)
      this.ledgers.push(rec)
      // 自动补全默认分类 + 账户（全部 dirty、base_version=0，随同步上云）
      await this.seedLedgerContent(rec.id)
      if (rec.is_default) this.activeLedgerId = rec.id
      return rec
      emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    /**
     * 给账本补全默认分类 + 账户（幂等：已存在同名不重复建）。
     * 新建账本自动调用；分类管理页对「空账本」提供一键补全入口。
     */
    async seedLedgerContent(ledgerId) {
      if (!ledgerId) return { cats: 0, accts: 0 }
      let addedCats = 0
      let addedAccts = 0
      const existingCats = this.categories.filter((c) => c.ledger_id === ledgerId && c.deleted_at == null)
      const catKey = (c) => c.name + ':' + c.type
      const haveCats = new Set(existingCats.map(catKey))
      for (const row of seedCategories(ledgerId)) {
        if (haveCats.has(catKey(row))) continue
        row.sync_status = 'dirty'
        row.base_version = 0
        await db.put('categories', row)
        this.categories.push(row)
        addedCats++
      }
      const existingAccts = this.accounts.filter((a) => a.ledger_id === ledgerId && a.deleted_at == null)
      const haveAccts = new Set(existingAccts.map((a) => a.name))
      for (const row of seedAccounts(ledgerId)) {
        if (haveAccts.has(row.name)) continue
        row.sync_status = 'dirty'
        row.base_version = 0
        await db.put('accounts', row)
        this.accounts.push(row)
        addedAccts++
      }
      this.syncTick += 1
      return { cats: addedCats, accts: addedAccts }
    },

    async updateLedger(id, patch) {
      const rec = this.ledgers.find((l) => l.id === id)
      if (!rec) return
      markDirty(rec, patch)
      await db.put('ledgers', rec)
      // 重新加载
      this.ledgers = await db.listAll('ledgers')
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async deleteLedger(id) {
      const rec = this.ledgers.find((l) => l.id === id)
      if (!rec) return
      const alive = this.ledgers.filter((l) => l.deleted_at == null)
      // 唯一禁止删除：当前账本总数 <= 1（账本数 >= 2 时任意账本可删，含默认）
      if (alive.length <= 1) return
      // 1) 删除账本本体（软删除，标 dirty 同步清除云端）
      await db.softDelete('ledgers', id)
      // 2) 名下子记录：从未上云（base_version === 0）直接 hardDelete（不推云端、不造假冲突）；
      //    已上云（base_version > 0）走 softDelete 标 dirty 同步清除云端。
      //    这是删账本「上千条差异」的源头去噪：本地种子/本地新建数据根本不用推给云端。
      const delChild = async (table) => {
        const rows = (await db.listAll(table)).filter((x) => x.ledger_id === id && x.deleted_at == null)
        for (const r of rows) {
          if ((r.base_version || 0) === 0) {
            await db.hardDelete(table, r.id)
          } else {
            await db.softDelete(table, r.id)
          }
        }
      }
      await delChild('accounts')
      await delChild('categories')
      await delChild('transactions')
      await delChild('budgets')
      // 3) 刷新本地集合
      this.ledgers = await db.listAll('ledgers')
      this.accounts = await db.listAll('accounts')
      this.categories = await db.listAll('categories')
      this.transactions = await db.listAll('transactions')
      this.budgets = await db.listAll('budgets')
      const remaining = this.ledgers.filter((l) => l.deleted_at == null)
      // 4) 若删的是默认或当前激活账本：剩余账本中流水最多的设为默认 + 切换
      if (rec.is_default || this.activeLedgerId === id) {
        if (remaining.length > 0) {
          let best = remaining[0]
          for (const l of remaining) {
            const c1 = this.transactions.filter((t) => t.ledger_id === l.id && t.deleted_at == null).length
            const c2 = this.transactions.filter((t) => t.ledger_id === best.id && t.deleted_at == null).length
            if (c1 > c2) best = l
          }
          await this.setDefaultLedger(best.id)
        } else {
          this.activeLedgerId = null
        }
      }
      // 兜底：删完仅剩 1 个未删除账本时，自动设为默认 + 激活
      await this.ensureLastLedgerDefault()
      this.recomputeBalances()
      this.syncTick += 1
      emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    // 设为默认账本：目标 is_default=true，其余全部 is_default=false（均标 dirty 触发同步）
    async setDefaultLedger(id) {
      const rec = this.ledgers.find((l) => l.id === id)
      if (!rec) return
      for (const l of this.ledgers.filter((x) => x.deleted_at == null)) {
        const should = l.id === id
        if (l.is_default === should) continue
        l.is_default = should
        l.sync_status = 'dirty'
        l.version = (l.version || 1) + 1
        l.updated_at = Date.now()
        await db.put('ledgers', l)
      }
      this.ledgers = await db.listAll('ledgers')
      this.activeLedgerId = id
      this.recomputeBalances()
      this.syncTick += 1
      emitDirty()
    },

    // ---- 账户 ----
    async createAccount(name, type, initialBalance) {
      const rec = {
        id: uuid(),
        ledger_id: this.activeLedgerId,
        name,
        type: type || '现金',
        initial_balance: Number(initialBalance) || 0,
        ...syncMeta(),
        sync_status: 'dirty',
      }
      await db.put('accounts', rec)
      this.accounts.push(rec)
      this.recomputeBalances()
      return rec
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async updateAccount(id, patch) {
      const rec = this.accounts.find((a) => a.id === id)
      if (!rec) return
      markDirty(rec, patch)
      await db.put('accounts', rec)
      this.accounts = await db.listAll('accounts')
      this.recomputeBalances()
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async deleteAccount(id) {
      const rec = this.accounts.find((a) => a.id === id)
      if (!rec) return
      await db.softDelete('accounts', id)
      this.accounts = await db.listAll('accounts')
      this.recomputeBalances()
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    // ---- 分类 ----
    async createCategory(name, type, icon, color) {
      const rec = {
        id: uuid(),
        ledger_id: this.activeLedgerId,
        name,
        type: type || 'expense',
        icon: icon || '•',
        color: color || '#9CA3AF',
        sort_order: this.activeCategories.length + 1,
        ...syncMeta(),
        sync_status: 'dirty',
      }
      await db.put('categories', rec)
      this.categories.push(rec)
      return rec
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async updateCategory(id, patch) {
      const rec = this.categories.find((c) => c.id === id)
      if (!rec) return
      markDirty(rec, patch)
      await db.put('categories', rec)
      this.categories = await db.listAll('categories')
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async deleteCategory(id) {
      await db.softDelete('categories', id)
      this.categories = await db.listAll('categories')
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    // ---- 流水 ----
    /**
     * 创建流水。
     * @param {Object} data { type, amount, category_id, account_id, note, occurred_at, affects_account }
     * @returns {Promise<Object>} 创建的流水记录
     */
    async createTransaction(data) {
      const rec = {
        id: uuid(),
        ledger_id: this.activeLedgerId,
        type: data.type, // 'expense' | 'income' | 'transfer'
        amount: Number(data.amount),
        category_id: data.category_id || null,
        account_id: data.account_id || null,
        target_account_id: data.target_account_id || null, // 仅 transfer 使用
        note: data.note || '',
        // 统一升级：默认「当前日期 + 当前时间（精确到分）」；也接受调用方传入的 'YYYY-MM-DDTHH:mm:ss'
        occurred_at: data.occurred_at || nowLocalISO(),
        affects_account: data.affects_account !== false, // 默认 true
        ...syncMeta(),
        sync_status: 'dirty', // 本地新建必须待同步（覆盖 syncMeta 的 'synced'）
      }
      await db.put('transactions', rec)
      this.transactions.push(rec)
      this.recomputeBalances()
      return rec
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async updateTransaction(id, patch) {
      const rec = this.transactions.find((t) => t.id === id)
      if (!rec) return
      const prevAffects = rec.affects_account
      const newAffects = patch.affects_account
      const prevAccount = rec.account_id
      const newAccount = patch.account_id
      const prevType = rec.type
      const prevAmount = rec.amount
      const newAmount = patch.amount != null ? patch.amount : rec.amount
      const newType = patch.type != null ? patch.type : rec.type

      markDirty(rec, patch)
      await db.put('transactions', rec)
      this.transactions = await db.listAll('transactions')

      // 如果涉及账户余额变化，重算
      const prevTarget = rec.target_account_id
      const newTarget = patch.target_account_id != null ? patch.target_account_id : rec.target_account_id
      const changed =
        prevAffects !== newAffects ||
        prevAccount !== newAccount ||
        prevTarget !== newTarget ||
        prevType !== newType ||
        prevAmount !== newAmount
      if (changed) this.recomputeBalances()
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async deleteTransaction(id) {
      const rec = this.transactions.find((t) => t.id === id)
      if (!rec) return
      await db.softDelete('transactions', id)
      this.transactions = await db.listAll('transactions')
      // transfer 也影响余额（源 -目标 +），所以 affects_account=true 时都要重算
      if (rec.affects_account) {
        this.recomputeBalances()
      }
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    // ---- 预算 ----
    async createBudget(categoryId, amount, periodMonth) {
      const rec = {
        id: uuid(),
        ledger_id: this.activeLedgerId,
        category_id: categoryId || null, // null = 总预算
        amount: Number(amount),
        period_month: periodMonth,
        ...syncMeta(),
        sync_status: 'dirty',
      }
      await db.put('budgets', rec)
      this.budgets.push(rec)
      return rec
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async updateBudget(id, patch) {
      const rec = this.budgets.find((b) => b.id === id)
      if (!rec) return
      markDirty(rec, patch)
      await db.put('budgets', rec)
      this.budgets = await db.listAll('budgets')
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async deleteBudget(id) {
      await db.softDelete('budgets', id)
      this.budgets = await db.listAll('budgets')
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    /**
     * 计算某月某分类已用预算（按 category_id 匹配）。
     * @param {string} month 'YYYY-MM'
     * @param {string|null} categoryId null = 总预算
     * @returns {number} 已用金额
     */
    /**
     * 月度收支汇总（委托 db 层 summarizeMonth，按当前账本 activeTransactions 计算）。
     * 供概览页 4 张统计卡使用：返回 { income, expense, balance }。
     */
    summarizeMonth(transactions, month) {
      return summarizeMonthCalc(transactions || this.activeTransactions, month)
    },

    usedForBudget(month, categoryId) {
      // 统一走 datetime 工具（兼容旧 YYYY-MM-DD / 新含时分秒 / 时间戳）
      const txs = this.activeTransactions.filter(
        (t) =>
          monthKey(t.occurred_at) === month &&
          t.type === 'expense'
      )
      if (categoryId == null) {
        // 总预算 = 该月所有支出
        return txs.reduce((s, t) => s + t.amount, 0)
      }
      // 分类预算 = 该月该分类支出
      return txs
        .filter((t) => t.category_id === categoryId)
        .reduce((s, t) => s + t.amount, 0)
    },
  },
})