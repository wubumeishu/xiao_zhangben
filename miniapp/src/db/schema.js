/**
 * 本地数据表结构定义 + 种子数据。
 * 所有表主键使用 UUID 字符串，业务表包含同步元字段。
 * 账户余额铁律：余额 = initial_balance + Σ(affects_account=true 且未删除的流水变动)
 */

// 同步元字段工厂
export function syncMeta(now = Date.now()) {
  return {
    version: 1,
    base_version: 0,
    updated_at: now,
    deleted_at: null,
    sync_status: 'synced',
  }
}

// UUID 生成（H5 端用 crypto.randomUUID，App 端降级到时间戳+随机）
export function uuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0
    return (c === 'x' ? r : (r & 3 | 8)).toString(16)
  })
}

// 固定「游客草稿本」ID：未登录时本地种子账本一律用它（不再随机 UUID），
// 杜绝多端/多账号种子账本增殖。严禁原样推上云——
// 首次同步时由 syncEngine 换发全新 UUID 再推送，否则直接本地删除。
export const GUEST_DEFAULT_LEDGER = 'guest_default_ledger'

// 种子账本（固定游客 ID）
export function seedLedger() {
  return {
    id: GUEST_DEFAULT_LEDGER,
    name: '默认账本',
    icon: '💰',
    is_default: true,
    ...syncMeta(),
  }
}

// 种子分类（ledgerId 注入后生成）
export function seedCategories(ledgerId) {
  const now = Date.now()
  const rows = [
    // 支出类
    { name: '餐饮', type: 'expense', icon: '🍚', color: '#F59E0B', sort_order: 1 },
    { name: '交通', type: 'expense', icon: '🚌', color: '#3B82F6', sort_order: 2 },
    { name: '购物', type: 'expense', icon: '🛍', color: '#EC4899', sort_order: 3 },
    { name: '居住', type: 'expense', icon: '🏠', color: '#8B5CF6', sort_order: 4 },
    { name: '娱乐', type: 'expense', icon: '🎮', color: '#EF4444', sort_order: 5 },
    { name: '医疗', type: 'expense', icon: '💊', color: '#10B981', sort_order: 6 },
    { name: '教育', type: 'expense', icon: '📚', color: '#06B6D4', sort_order: 7 },
    { name: '通讯', type: 'expense', icon: '📱', color: '#6366F1', sort_order: 8 },
    { name: '人情', type: 'expense', icon: '🎁', color: '#F97316', sort_order: 9 },
    { name: '其他支出', type: 'expense', icon: '•', color: '#9CA3AF', sort_order: 99 },
    // 收入类
    { name: '工资', type: 'income', icon: '💵', color: '#10B981', sort_order: 1 },
    { name: '奖金', type: 'income', icon: '🏆', color: '#F59E0B', sort_order: 2 },
    { name: '理财', type: 'income', icon: '📈', color: '#3B82F6', sort_order: 3 },
    { name: '兼职', type: 'income', icon: '🧑‍💻', color: '#8B5CF6', sort_order: 4 },
    { name: '报销', type: 'income', icon: '🧾', color: '#06B6D4', sort_order: 5 },
    { name: '其他收入', type: 'income', icon: '•', color: '#9CA3AF', sort_order: 99 },
  ]
  return rows.map((r) => ({
    id: uuid(),
    ledger_id: ledgerId,
    ...r,
    ...syncMeta(now),
  }))
}

// 种子账户（ledgerId 注入后生成）
export function seedAccounts(ledgerId) {
  const now = Date.now()
  const rows = [
    { name: '现金', type: '现金', initial_balance: 0 },
    { name: '微信零钱', type: '微信', initial_balance: 0 },
    { name: '支付宝', type: '支付宝', initial_balance: 0 },
  ]
  return rows.map((r) => ({
    id: uuid(),
    ledger_id: ledgerId,
    ...r,
    ...syncMeta(now),
  }))
}

// 完整种子集（用于首次初始化）
export function buildSeeds() {
  const now = Date.now()
  const ledger = seedLedger()
  const categories = seedCategories(ledger.id)
  const accounts = seedAccounts(ledger.id)
  return {
    ledgers: [ledger],
    categories,
    accounts,
    transactions: [],
    budgets: [],
    meta: { seeded_at: now },
  }
}
