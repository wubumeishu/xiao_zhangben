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
import { uuid, syncMeta } from '../db/schema.js'

// 本地数据变更信号（供同步引擎防抖触发）：store 增删改后 emit('dirty')
let _dirtyListeners = new Set()
export function onLedgerDirty(fn) {
  _dirtyListeners.add(fn)
  return () => _dirtyListeners.delete(fn)
}
function emitDirty() {
  for (const l of _dirtyListeners) { try { l() } catch (e) { /* ignore */ } }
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
     * 重算所有账户余额（铁律）。
     */
    recomputeBalances() {
      // 铁律：含 transfer 双向变动（源账户 -amount，目标账户 +amount）
      const txs = this.transactions.filter((t) => t.deleted_at == null)
      const map = db.calcAllAccountBalances(this.accounts, txs)
      this.balances = {}
      for (const [k, v] of map.entries()) this.balances[k] = v
    },

    // ---- 账本 ----
    async switchLedger(id) {
      if (!this.ledgers.find((l) => l.id === id)) return
      this.activeLedgerId = id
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
      if (rec.is_default) this.activeLedgerId = rec.id
      return rec
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async updateLedger(id, patch) {
      const rec = this.ledgers.find((l) => l.id === id)
      if (!rec) return
      Object.assign(rec, patch, { updated_at: Date.now(), version: rec.version + 1, sync_status: 'dirty' })
      await db.put('ledgers', rec)
      // 重新加载
      this.ledgers = await db.listAll('ledgers')
          emitDirty() // 本地变更 -> 触发同步（防抖）
    },

    async deleteLedger(id) {
      const rec = this.ledgers.find((l) => l.id === id)
      if (!rec || rec.is_default) return // 默认账本不可删
      await db.softDelete('ledgers', id)
      this.ledgers = await db.listAll('ledgers')
      if (this.activeLedgerId === id) {
        const def = this.ledgers.find((l) => l.is_default)
        this.activeLedgerId = def ? def.id : this.ledgers[0]?.id || null
      }
          emitDirty() // 本地变更 -> 触发同步（防抖）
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
      Object.assign(rec, patch, { updated_at: Date.now(), version: rec.version + 1, sync_status: 'dirty' })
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
      Object.assign(rec, patch, { updated_at: Date.now(), version: rec.version + 1, sync_status: 'dirty' })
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
        occurred_at: data.occurred_at || new Date().toISOString(),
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

      Object.assign(rec, patch, { updated_at: Date.now(), version: rec.version + 1, sync_status: 'dirty' })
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
      Object.assign(rec, patch, { updated_at: Date.now(), version: rec.version + 1, sync_status: 'dirty' })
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
      const txs = this.activeTransactions.filter(
        (t) =>
          String(t.occurred_at || '').slice(0, 7) === month &&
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
