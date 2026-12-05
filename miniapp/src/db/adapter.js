/**
 * 跨端本地存储适配层。
 * H5 端：IndexedDB（主）+ localStorage（兜底）
 * MP-WEIXIN 端：wx.getFileSystemManager 按表 JSON 文件（内存缓存 + 按表串行写队列）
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

// 小程序端：按表 JSON 文件（内存缓存 + 按表串行写队列）
// 文件布局：${wx.env.USER_DATA_PATH}/xzb_db/<table>.json（上限 200MB，远超 uni.setStorage 10MB 限制）
// 高频写盘合并为按表串行队列，防止批量同步 / 删账本时并发 writeFile 损坏 JSON 文件
function useWeixinFileSystem() {
  const fso = wx.getFileSystemManager()
  const DIR = `${wx.env.USER_DATA_PATH}/xzb_db`
  const cache = {}
  const queues = {}

  function ensureDir() {
    try {
      fso.accessSync(DIR)
    } catch (e) {
      fso.mkdirSync(DIR, true)
    }
  }

  function tablePath(table) {
    return `${DIR}/${table}.json`
  }

  function loadTable(table) {
    if (cache[table]) return cache[table]
    ensureDir()
    let raw = null
    try {
      raw = fso.readFileSync(tablePath(table), 'utf-8')
    } catch (e) {
      raw = null
    }
    let arr = []
    if (raw) {
      try {
        arr = JSON.parse(raw)
        if (!Array.isArray(arr)) arr = []
      } catch (e) {
        arr = []
      }
    }
    cache[table] = arr
    return arr
  }

  function saveTable(table, arr) {
    const prev = queues[table] || Promise.resolve()
    const next = prev.then(() => {
      fso.writeFileSync(tablePath(table), JSON.stringify(arr || []), 'utf-8')
    })
    queues[table] = next.catch(() => {})
    return next
  }

  return {
    async getAll(table) {
      const arr = loadTable(table)
      return JSON.parse(JSON.stringify(arr))
    },
    async put(table, record) {
      const arr = loadTable(table)
      const idx = arr.findIndex((r) => r.id === record.id)
      if (idx >= 0) arr[idx] = record
      else arr.push(record)
      await saveTable(table, arr)
      return record
    },
    async delete(table, id) {
      const arr = loadTable(table)
      cache[table] = arr.filter((r) => r.id !== id)
      await saveTable(table, cache[table])
    },
    async clear(table) {
      cache[table] = []
      await saveTable(table, cache[table])
    },
  }
}

export function createAdapter() {
  return useWeixinFileSystem()
}

export const SUPPORTED_TABLES = TABLES