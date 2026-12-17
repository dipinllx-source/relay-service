const redis = require('../models/redis')

const DAY = 86400000
const presets = new Map([
  ['daily', 1],
  ['today', 1],
  ['7days', 7],
  ['30days', 30]
])

function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return NaN
  }
  const ms = Date.parse(value)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : NaN
}

// 只在获取业务日期时转换时区，之后用 UTC 日历做纯日期运算。
function usageDates(period, today, startDate, endDate) {
  const days = presets.get(period)
  const last = parseDay(days ? today : endDate)
  const first = days ? last - (days - 1) * DAY : parseDay(startDate)
  if (
    (!days && period !== 'custom') ||
    !Number.isFinite(first) ||
    !Number.isFinite(last) ||
    first > last ||
    last - first >= 365 * DAY
  ) {
    return null
  }
  const dates = []
  for (let ms = first; ms <= last; ms += DAY) {
    dates.push(new Date(ms).toISOString().slice(0, 10))
  }
  return dates
}

// 两个统计接口共用日索引。每批只读取一次，避免对每个 Key 逐日扫描整个 Redis。
async function dailyModelKeys(keyIds, dates) {
  const byId = new Map(keyIds.map((id) => [id, new Set()]))
  const pipeline = redis.getClientSafe().pipeline()
  for (const date of dates) {
    pipeline.smembers(`usage:keymodel:daily:index:${date}`)
  }
  const results = await pipeline.exec()
  const missing = new Set()
  results.forEach(([error, members], index) => {
    if (error) {
      throw error
    }
    const date = dates[index]
    if (!members.length) {
      missing.add(date)
    }
    for (const member of members) {
      const split = member.indexOf(':')
      if (split < 1) {
        continue
      }
      const id = member.slice(0, split)
      const model = member.slice(split + 1)
      byId.get(id)?.add(`usage:${id}:model:daily:${model}:${date}`)
    }
  })

  // 兼容历史数据缺少日索引的情况，合并为一次 SCAN，按日期和 Key 精确过滤。
  if (missing.size) {
    const keys = await redis.scanKeys('usage:*:model:daily:*')
    for (const key of keys) {
      const match = key.match(/^usage:([^:]+):model:daily:.+:(\d{4}-\d{2}-\d{2})$/)
      if (match && missing.has(match[2])) {
        byId.get(match[1])?.add(key)
      }
    }
  }
  return byId
}

module.exports = { usageDates, dailyModelKeys }
