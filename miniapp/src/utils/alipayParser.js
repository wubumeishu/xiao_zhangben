/**
 * 支付宝 CSV 账单明细解析与映射工具。
 *
 * 输入：ArrayBuffer（来自 <input type=file> 的 file.arrayBuffer()）。
 * 输出：{ ok, records, summary, errors }
 *   records[]: { id, ledger_id, type, amount, category_id, account_id, target_account_id,
 *                note, occurred_at, affects_account, isDuplicate, ... }
 *
 * 健壮性要点：
 * - 编码：先 UTF-8(fatal)，失败回退 GB18030（支付宝默认 GBK/GB18030）
 * - CSV：双引号包裹 + 字段内逗号 + 末尾 \t/空格清洗
 * - 表头：动态扫描「同时含 交易时间/收/支/金额」的行，忽略前 24 行摘要与末尾空行
 * - 交易状态：仅保留成功/退款，统计跳过的 关闭/等待付款
 * - 分类映射：内置 交易分类->小账本分类名 表，匹配不到回退 其他支出/其他收入
 * - 防重复：按 occurred_at|type|金额|note 指纹与目标账本已有流水比对
 */
import { uuid, syncMeta } from '../db/schema.js'

// 支付宝「交易分类」-> 小账本分类名（按支出/收入分组）
const CAT_MAP_EXPENSE = {
  '餐饮美食': '餐饮',
  '交通出行': '交通',
  '爱车养车': '交通',
  '日用百货': '购物',
  '服饰装扮': '购物',
  '数码电器': '购物',
  '文化休闲': '娱乐',
  '运动户外': '娱乐',
  '医疗健康': '医疗',
  '住房物业': '居住',
  '充值缴费': '通讯',
  '转账红包': '人情',
  '亲友代付': '人情',
  '教育培训': '教育',
}
const CAT_MAP_INCOME = {
  '工资薪金': '工资', '工资': '工资', '薪水': '工资',
  '奖金': '奖金', '奖金收入': '奖金',
  '投资理财': '理财', '理财': '理财', '基金': '理财', '股票': '理财', '利息': '理财',
  '兼职收入': '兼职', '兼职': '兼职',
  '报销': '报销',
  '红包': '人情', '红包收入': '人情', '转账收入': '人情',
  '退款': '退款', '退款收入': '退款',
}

// 收入兜底关键字（CSV 分类为空 / 映射不到时，按「分类+备注」内容映射，绝不留空）
const INCOME_KEYWORDS = [
  ['退款', '退款'], ['工资', '工资'], ['薪水', '工资'], ['薪资', '工资'],
  ['奖金', '奖金'], ['利息', '理财'], ['理财', '理财'], ['基金', '理财'],
  ['股票', '理财'], ['分红', '理财'], ['兼职', '兼职'], ['报销', '报销'],
  ['红包', '人情'], ['转账', '人情'], ['收入', '其他收入'],
]
export { CAT_MAP_EXPENSE, CAT_MAP_INCOME }

// 成功 / 退款 交易状态（其余一律跳过）
const KEEP_STATUS = new Set(['交易成功', '支付成功', '已结算', '退款成功', '退款完成'])

const SKIP_STATUS_COUNT_KEYS = ['交易关闭', '等待付款', '已撤销']

// ---- 编码解码 ----
// 小程序基础库缺 TextDecoder 时降级为 UTF-8 逐字节解码（支付宝 CSV 多为 GBK/GB18030，
// 缺 TextDecoder('gb18030') 支持时按 UTF-8 兜底，乱码行由表头扫描 + 状态过滤兜底）
function decodeText(buffer) {
  // 无 TextDecoder 的运行时（部分小程序基础库）：UTF-8 手动解码
  if (typeof TextDecoder === 'undefined') {
    try {
      const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
      let out = ''
      let i = 0
      while (i < bytes.length) {
        const b = bytes[i]
        let cp
        if (b < 0x80) { cp = b; i += 1 }
        else if (b < 0xE0) { cp = ((b & 0x1F) << 6) | (bytes[i+1] & 0x3F); i += 2 }
        else if (b < 0xF0) { cp = ((b & 0x0F) << 12) | ((bytes[i+1] & 0x3F) << 6) | (bytes[i+2] & 0x3F); i += 3 }
        else { cp = ((b & 0x07) << 18) | ((bytes[i+1] & 0x3F) << 12) | ((bytes[i+2] & 0x3F) << 6) | (bytes[i+3] & 0x3F); i += 4 }
        out += String.fromCodePoint(cp)
      }
      return out
    } catch (e) {
      return ''
    }
  }
  // 先 UTF-8 fatal；失败（非法字节 / 抛异常）回退 GB18030
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch (e) {
    // 非法 UTF-8 -> GB18030
  }
  try {
    return new TextDecoder('gb18030').decode(buffer)
  } catch (e) {
    // 最后兜底：默认解码器（浏览器通常 UTF-8，不 fatal）
    return new TextDecoder().decode(buffer)
  }
}

// ---- 健壮 CSV 解析 ----
function parseCsv(text) {
  const lines = text.split(/\r?\n/)
  const rows = []
  let cur = []
  let field = ''
  let inQ = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } else inQ = false
      } else field += ch
    } else {
      if (ch === '"') inQ = true
      else if (ch === ',') { cur.push(field); field = '' }
      else if (ch === '\n' || ch === '\r') {
        // 行结束
        cur.push(cleanField(field))
        rows.push(cur)
        cur = []; field = ''; 
        if (ch === '\r' && text[i + 1] === '\n') i++
      }
      else field += ch
    }
  }
  // 收尾最后一行（无换行结尾）
  if (field !== '' || cur.length > 0) {
    cur.push(cleanField(field))
    rows.push(cur)
  }
  // 去掉全空行
  return rows.filter((r) => r.some((c) => c && c.length > 0))
}
function cleanField(s) {
  if (s == null) return ''
  // 支付宝字段末尾常带 \t 与多余空格
  return String(s).replace(/[\t]+/g, '').trim()
}

// 列索引映射（按表头名定位，避免列序漂移）
function buildColumnIndex(header) {
  const idx = {}
  const norm = (s) => cleanField(s).replace(/\s+/g, '')
  const H = header.map(norm)
  const wanted = {
    time: '交易时间',
    cat: '交易分类',
    peer: '交易对方',
    peerAcct: '对方账号',
    item: '商品说明',
    io: '收支',      // 实际表头是「收/支」，规范化后可能含斜杠，下面单独匹配
    amount: '金额',
    payMethod: '收付款方式', // 「收/付款方式」
    status: '交易状态',
    orderNo: '交易订单号',
    merchantNo: '商家订单号',
    remark: '备注',
  }
  H.forEach((h, i) => {
    // 时间
    if (h === '交易时间' || h === '交易日期' || h === '日期' || h === '账单时间') idx.time = i
    // 分类
    else if (h === '交易分类' || h === '分类' || h === '类型') idx.cat = i
    // 对方
    else if (h === '交易对方' || h === '交易对方(商户)' || h === '对方' || h === '商户') idx.peer = i
    else if (h === '对方账号' || h === '对方账户') idx.peerAcct = i
    // 商品说明
    else if (h === '商品说明' || h === '商品名称' || h === '说明') idx.item = i
    // 收/支（支付宝「收/支」；微信「交易类型」）
    else if (h === '收/支' || h === '收支' || h === '交易类型') idx.io = i
    // 金额
    else if (h === '金额' || h === '金额(元)' || h === '金额（元）' || h === '交易金额') idx.amount = i
    // 支付方式
    else if (h === '收/付款方式' || h === '收付款方式' || h === '支付方式' || h === '账户') idx.payMethod = i
    // 状态
    else if (h === '交易状态' || h === '当前状态' || h === '状态') idx.status = i
    // 订单号
    else if (h === '交易订单号' || h === '订单号') idx.orderNo = i
    else if (h === '商家订单号' || h === '商户订单号') idx.merchantNo = i
    // 备注
    else if (h === '备注' || h === '附言') idx.remark = i
  })
  return idx
}

// 找表头行：同时包含 交易时间 + 收/支 + 金额
function findHeaderRow(rows) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i].map(cleanField)
    const hasTime = row.some((c) => c === '交易时间' || c === '交易日期' || c === '日期' || c === '账单时间')
    const hasIO = row.some((c) => c === '收/支' || c === '收支' || c === '交易类型')
    const hasAmt = row.some((c) => c === '金额' || c === '金额(元)' || c === '金额（元）' || c === '交易金额')
    if (hasTime && hasIO && hasAmt) return { row, idx: i }
  }
  return null
}

// 交易时间 '2026-04-01 14:35:20' -> 'YYYY-MM-DDTHH:mm:ss'
function toLocalISO(dateStr) {
  const s = String(dateStr || '').trim()
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[\sT](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/)
  if (!m) return s // 解析不了就原样保留
  const [ , Y, M, D, hh, mm, ss ] = m
  const p2 = (n) => String(n).padStart(2, '0')
  return Y + '-' + p2(M) + '-' + p2(D) + 'T' + p2(hh) + ':' + p2(mm) + ':' + p2(ss || 0)
}

// note 拼接：交易对方 · 商品说明（剔除 / 与重复文本），CSV 备注非空则追加
function buildNote(peer, item, remark, orderNo) {
  const parts = []
  const p = cleanField(peer)
  const it = cleanField(item).replace(/^\//, '') // 支付宝商品说明常以「/」开头
  const r = cleanField(remark)
  if (p) parts.push(p)
  if (it && it !== p) parts.push(it)
  if (r && !parts.includes(r)) parts.push(r)
  return parts.join(' · ')
}

/**
 * 解析支付宝 CSV。
 * @param {ArrayBuffer} buffer 文件内容
 * @param {Object} ctx { ledgerId, categories: [], accounts: [], transactions: []（目标账本已有未删除流水） }
 * @returns {Promise<{ok:boolean, records:Array, summary:Object, error?:string}>}
 */
export async function parseAlipayCsv(input, ctx = {}) {
  const { ledgerId, categories = [], accounts = [], transactions = [] } = ctx
  // 支持两种入参：ArrayBuffer（CSV，自动 UTF-8/GB18030 解码）或 二维数组（XLSX 首表行）
  let rows
  if (Array.isArray(input)) {
    rows = input
  } else {
    const text = decodeText(input)
    rows = parseCsv(text)
  }
  const found = findHeaderRow(rows)
  if (!found) {
    return { ok: false, records: [], summary: emptySummary(), error: '未找到表头（需含 交易时间/收/支/金额 列）' }
  }
  const col = buildColumnIndex(found.row)
  if (col.time == null || col.io == null || col.amount == null) {
    return { ok: false, records: [], summary: emptySummary(), error: '表头缺少必需列' }
  }

  // 已有流水指纹集合（目标账本未删除）
  const existKeys = new Set(
    (transactions || [])
      .filter((t) => t.ledger_id === ledgerId && t.deleted_at == null)
      .map((t) => [t.occurred_at, t.type, Number(t.amount).toFixed(2), t.note || ''].join('|'))
  )

  const records = []
  const summary = emptySummary()
  summary.totalRows = rows.length - (found.idx + 1) // 表头后数据行数

  for (let i = found.idx + 1; i < rows.length; i++) {
    const row = rows[i]
    if (!row || row.every((c) => cleanField(c) === '')) continue // 末尾空行
    const rawTime = row[col.time] != null ? cleanField(row[col.time]) : ''
    if (!rawTime) continue
    const io = row[col.io] != null ? cleanField(row[col.io]) : ''
    const status = col.status != null ? cleanField(row[col.status]) : ''
    const amountStr = col.amount != null ? cleanField(row[col.amount]) : ''
    const amount = parseFloat(amountStr)
    if (!io || isNaN(amount) || amount <= 0) { summary.skippedInvalid++; continue }

    // 交易状态过滤：仅保留成功/退款
    if (status && KEEP_STATUS.size && !KEEP_STATUS.has(status)) {
      summary.skippedStatus++
      continue
    }
    // 不计收支：统计但不导入（余额宝收益/转存/还花呗 等）
    if (io === '不计收支') {
      summary.skippedNeutral++
      summary.neutralCount += 1
      continue
    }
    // 收/支（支付宝）或 交易类型（微信：支出/收入）→ type
    const type = (io === '收入' || io === 'Income' || io === 'income') ? 'income' : 'expense'
    if (type === 'income') summary.importableIncome++
    else summary.importableExpense++

    // 时间标准化
    const occurredAt = toLocalISO(rawTime)

    // 分类映射
    const catName = row[col.cat] != null ? cleanField(row[col.cat]) : ''
    // 先拼 note（收入兜底映射要靠它），再映射分类
    const peer0 = row[col.peer] != null ? cleanField(row[col.peer]) : ''
    const item0 = row[col.item] != null ? cleanField(row[col.item]) : ''
    const remark0 = col.remark != null ? cleanField(row[col.remark]) : ''
    const note0 = buildNote(peer0, item0, remark0, col.orderNo != null ? cleanField(row[col.orderNo]) : '')
    // 每条可导入记录都有明确分类（映射表 + 关键字兜底，绝不留空）
    const mappedCat = resolveCategoryName(type, catName, note0)
    const category = (categories || []).find((c) => c.name === mappedCat && c.type === type && c.deleted_at == null)
    const categoryId = category ? category.id : null

    // 账户：按付款方式匹配同名账户，否则用 ctx.defaultAccountId
    let accountId = ctx.defaultAccountId || null
    if (ctx.matchPayMethod && col.payMethod != null) {
      const pm = cleanField(row[col.payMethod])
      if (pm) {
        const hit = (accounts || []).find((a) => a.name === pm && a.deleted_at == null)
        if (hit) accountId = hit.id
      }
    }

    // 备注
    const peer = row[col.peer] != null ? cleanField(row[col.peer]) : ''
    const item = row[col.item] != null ? cleanField(row[col.item]) : ''
    const remark = col.remark != null ? cleanField(row[col.remark]) : ''
    const orderNo = col.orderNo != null ? cleanField(row[col.orderNo]) : ''
    const note = buildNote(peer, item, remark, orderNo)

    // 防重复指纹
    const fpKey = [occurredAt, type, amount.toFixed(2), note || ''].join('|')
    const isDuplicate = existKeys.has(fpKey)
    if (isDuplicate) summary.duplicates++

    records.push({
      id: uuid(),
      ledger_id: ledgerId,
      type,
      amount: Number(amount.toFixed(2)),
      category_id: categoryId,
      mappedCategoryName: mappedCat, // 导入前按目标账本自动补建缺失分类用（保证 100% 有分类）
      account_id: accountId,
      target_account_id: null,
      note,
      occurred_at: occurredAt,
      affects_account: true,
      ...syncMeta(),
      base_version: 0,
      sync_status: 'dirty',
      // 附加解析信息（不入库，供 UI 预览/筛选；入库时会被白名单过滤掉）
      _alipay: {
        io, status, catName, payMethod: col.payMethod != null ? cleanField(row[col.payMethod]) : '',
        orderNo, peer, item, isDuplicate,
      },
    })
  }

  // 金额合计（可导入部分）
  summary.incomeAmount = round2(summary.incomeAmount)
  summary.expenseAmount = round2(summary.expenseAmount)
  // 计算收入/支出金额
  for (const r of records) {
    if (r._alipay && !r.isDuplicate) {
      if (r.type === 'income') summary.incomeAmount = round2(summary.incomeAmount + r.amount)
      else summary.expenseAmount = round2(summary.expenseAmount + r.amount)
    }
  }
  return { ok: true, records, summary }
}

function emptySummary() {
  return {
    totalRows: 0,
    importableExpense: 0, importableIncome: 0,
    expenseAmount: 0, incomeAmount: 0,
    skippedNeutral: 0, skippedStatus: 0, skippedInvalid: 0,
    duplicates: 0, neutralCount: 0,
  }
}
function resolveCategoryName(type, catName, note) {
  const map = type === 'income' ? CAT_MAP_INCOME : CAT_MAP_EXPENSE
  const m = map[catName]
  if (m) return m
  if (type === 'income') {
    // 收入兜底：CSV 分类为空或映射不到时，按「分类 + 备注」里的关键字映射，绝不留空
    const text = (catName || '') + ' ' + (note || '')
    // 收钱码收款（向商家收钱码付款的收款）→ 工资；只在收入时强制，避免支出误判为工资
    if (text.includes('收钱码收款')) return '工资'
    for (const [kw, cat] of INCOME_KEYWORDS) {
      if (text.includes(kw)) return cat
    }
    return '其他收入'
  }
  // 支出：「收钱码收款」是向商家收钱码付款，保持原消费分类映射，不映射为工资
  return '其他支出'
}
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100 }