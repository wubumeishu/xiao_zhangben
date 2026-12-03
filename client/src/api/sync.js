/**
 * 增量同步 API（对接 server/app/api/sync.py，Phase 3A）。
 * 覆盖 6 张业务表：ledgers / accounts / categories / transactions / budgets / account_types。
 * 复用 request.js 的 Bearer 携带 + 401 自动刷新逻辑。
 */
import { request } from './request.js'

/**
 * 推送本地变更。
 * @param {Object} changes 按表分组的记录列表（扁平契约，与服务端 extra='allow' 对齐）：
 *   { ledgers: [{id, base_version, deleted_at, name, icon, is_default, ...}],
 *     transactions: [{id, base_version, deleted_at, ledger_id, account_id, type, amount, ...}], ... }
 *   每条记录 = 同步元字段 + 业务字段同层，服务端按表白名单提取。
 */
export function pushChanges(changes) {
  return request({
    url: '/api/sync/push',
    method: 'POST',
    data: { changes },
    auth: true,
    silent: true,
  })
}

/**
 * 拉取增量。
 * @param {number} since 上次同步的服务器毫秒时间戳（首次传 0）
 */
export function pullChanges(since = 0) {
  return request({
    url: '/api/sync/pull?since=' + Number(since || 0),
    method: 'GET',
    auth: true,
    silent: true,
  })
}
