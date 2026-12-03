/**
 * 跨端本地存储适配层。
 * H5 端：IndexedDB（主）+ localStorage（兜底）
 * App 端：预留 plus.sqlite 切换口（当前返回 notImplemented 错误）
 *
 * 对外暴露统一异步 CRUD 接口，上层（db/index.js）只面向此接口编程。
 * 数据结构：每个表一个 objectStore，主键为 id（UUID 字符串）。
 */

const DB_NAME = 'xiao_zhangben'
const DB_VERSION = 1
const TABLES = ['ledgers', 'accounts', 'categories', 'transactions', 'budgets']

// 兜底：localStorage（仅 H5 端，IndexedDB 不可用时使用）
const LS_PREFIX = 'xzb_'

function useLocalStorage() {
  return {
    async getAll(table) {
      const raw = localStorage.getItem(LS_PREFIX + table)
      return raw ? JSON.parse(raw) : []
    },
    async put(table, record) {
      const all = await this.getAll(table)
      const idx = all.findIndex((r) => r.id === record.id)
      if (idx >= 0) all[idx] = record
      else all.push(record)
      localStorage.setItem(LS_PREFIX + table, JSON.stringify(all))
      return record
    },
    async delete(table, id) {
      const all = await this.getAll(table)
      const next = all.filter((r) => r.id !== id)
      localStorage.setItem(LS_PREFIX + table, JSON.stringify(next))
    },
    async clear(table) {
      localStorage.setItem(LS_PREFIX + table, '[]')
    },
  }
}

function useIndexedDB() {
  let dbPromise = null

  function openDB() {
    if (dbPromise) return dbPromise
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = (e) => {
        const db = e.target.result
        for (const t of TABLES) {
          if (!db.objectStoreNames.contains(t)) {
            db.createObjectStore(t, { keyPath: 'id' })
          }
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    return dbPromise
  }

  function tx(db, table, mode) {
    return db.transaction(table, mode).objectStore(table)
  }

  return {
    async getAll(table) {
      const db = await openDB()
      return new Promise((resolve, reject) => {
        const r = tx(db, table, 'readonly').getAll()
        r.onsuccess = () => resolve(r.result || [])
        r.onerror = () => reject(r.error)
      })
    },
    async put(table, record) {
      const db = await openDB()
      return new Promise((resolve, reject) => {
        const r = tx(db, table, 'readwrite').put(record)
        r.onsuccess = () => resolve(record)
        r.onerror = () => reject(r.error)
      })
    },
    async delete(table, id) {
      const db = await openDB()
      return new Promise((resolve, reject) => {
        const r = tx(db, table, 'readwrite').delete(id)
        r.onsuccess = () => resolve()
        r.onerror = () => reject(r.error)
      })
    },
    async clear(table) {
      const db = await openDB()
      return new Promise((resolve, reject) => {
        const r = tx(db, table, 'readwrite').clear()
        r.onsuccess = () => resolve()
        r.onerror = () => reject(r.error)
      })
    },
  }
}

// App 端：plus.sqlite（预留切换口，Phase 1 不启用）
function usePlusSqlite() {
  const notImplemented = (table) => {
    throw new Error(
      'plus.sqlite adapter 尚未实现（Phase 2 接入）。当前表：' + table
    )
  }
  return {
    async getAll(t) { notImplemented(t) },
    async put(t, r) { notImplemented(t) },
    async delete(t, id) { notImplemented(t) },
    async clear(t) { notImplemented(t) },
  }
}

/**
 * 选择存储后端：
 * - 检测 plus.sqlite 可用（App 端）→ 返回 plus.sqlite 适配（当前为占位）
 * - 检测 indexedDB（H5 端）→ IndexedDB
 * - 兜底 → localStorage
 */
export function createAdapter() {
  // #ifdef APP-PLUS
  // Phase 2 切换：return usePlusSqlite()
  // #endif
  if (typeof indexedDB !== 'undefined') {
    return useIndexedDB()
  }
  if (typeof localStorage !== 'undefined') {
    return useLocalStorage()
  }
  throw new Error('无可用本地存储后端（既无 IndexedDB 也无 localStorage）')
}

export const SUPPORTED_TABLES = TABLES
