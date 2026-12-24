/**
 * 缓存命中统计服务（上游健康模块的一部分）
 *
 * 为什么需要：提示词缓存命中率直接决定成本和首字延迟，而命中率会因为路由换副本、
 * 客户端改写前缀、会话粘性失效等原因悄悄下降。原先只能临时翻日志去算，没有持续的数字。
 *
 * 与上游健康保持同一套原则：
 *   - 明细：Redis List，保留最近 maxRecords 条请求（默认 500，可在管理端或环境变量调整）
 *   - 计数：按天的 Hash（请求数、提示词 token、缓存读取/写入 token，按平台/模型/账号/Key/小时拆分）
 *   - 报表：每天定时把前一天的计数汇总成一份报表，保留 reportRetentionDays 天
 *   - 记录永远不抛异常、不阻塞业务链路
 *
 * 命中率口径（各平台统一）：缓存读取 ÷ 提示词总量，提示词总量 = 未缓存输入 + 缓存写入 + 缓存读取。
 * recordUsage / recordUsageWithDetails 收到的 inputTokens 已是扣除缓存后的实际输入，三者不重叠。
 */

const crypto = require('crypto')
const logger = require('../utils/logger')
const upstreamHealthService = require('./upstreamHealthService')

const RECORDS_KEY = 'cache_stats:records'
const DAILY_PREFIX = 'cache_stats:daily:'
const REPORT_PREFIX = 'cache_stats:report:'
const REPORT_INDEX_KEY = 'cache_stats:reports'
const CONFIG_KEY = 'cache_stats:config'
const REPORT_LOCK_PREFIX = 'lock:cache_stats_report:'

const LIMITS = {
  maxRecords: { min: 10, max: 10000 },
  reportRetentionDays: { min: 1, max: 365 }
}

// 单请求命中率分布区间（上界不含，最后一档含 100%）
const BUCKETS = [
  { key: 'zero', label: '0%', test: (r) => r === 0 },
  { key: 'lt20', label: '0–20%', test: (r) => r > 0 && r < 0.2 },
  { key: 'lt50', label: '20–50%', test: (r) => r >= 0.2 && r < 0.5 },
  { key: 'lt80', label: '50–80%', test: (r) => r >= 0.5 && r < 0.8 },
  { key: 'lt95', label: '80–95%', test: (r) => r >= 0.8 && r < 0.95 },
  { key: 'ge95', label: '95–100%', test: (r) => r >= 0.95 }
]

// 低命中样本：提示词足够长（短提示本来就进不了缓存）且命中率低于该值
const LOW_HIT_RATE = 0.5
const LOW_HIT_MIN_PROMPT = 1024
const SETTINGS_CACHE_MS = 30 * 1000
const KEY_NAME_CACHE_MS = 10 * 60 * 1000

const PLATFORM_ALIASES = {
  'claude-official': 'claude',
  'claude-oauth': 'claude'
}

let _redis = null
const getRedis = () => {
  if (!_redis) {
    _redis = require('../models/redis')
  }
  return _redis
}
let _config = null
const getConfig = () => {
  if (!_config) {
    try {
      _config = require('../../config/config')
    } catch {
      _config = {}
    }
  }
  return _config
}

const { shiftDate, isValidDate } = upstreamHealthService

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------
function clampInt(value, { min, max }, fallback) {
  const num = parseInt(value, 10)
  if (!Number.isFinite(num)) {
    return fallback
  }
  return Math.min(max, Math.max(min, num))
}

// config/config.js 不入库，老部署缺这段配置时直接读环境变量
function getDefaultSettings() {
  const raw = getConfig().cacheStats || {}
  const { env } = process
  const enabledRaw = raw.enabled !== undefined ? raw.enabled : env.CACHE_STATS_ENABLED
  return {
    enabled: enabledRaw !== false && enabledRaw !== 'false',
    maxRecords: clampInt(raw.maxRecords ?? env.CACHE_STATS_MAX_RECORDS, LIMITS.maxRecords, 500),
    reportRetentionDays: clampInt(
      raw.reportRetentionDays ?? env.CACHE_STATS_REPORT_RETENTION_DAYS,
      LIMITS.reportRetentionDays,
      90
    ),
    reportCron: raw.reportCron || env.CACHE_STATS_REPORT_CRON || '5 0 * * *'
  }
}

let settingsCache = null
let settingsCacheAt = 0

async function getSettings({ fresh = false } = {}) {
  if (!fresh && settingsCache && Date.now() - settingsCacheAt < SETTINGS_CACHE_MS) {
    return settingsCache
  }
  const defaults = getDefaultSettings()
  let stored = {}
  try {
    stored = (await getRedis().getClientSafe().hgetall(CONFIG_KEY)) || {}
  } catch (error) {
    logger.debug(`[CacheStats] read settings failed: ${error.message}`)
  }
  const settings = {
    enabled:
      stored.enabled !== undefined && stored.enabled !== ''
        ? stored.enabled === 'true'
        : defaults.enabled,
    maxRecords: clampInt(stored.maxRecords, LIMITS.maxRecords, defaults.maxRecords),
    reportRetentionDays: clampInt(
      stored.reportRetentionDays,
      LIMITS.reportRetentionDays,
      defaults.reportRetentionDays
    ),
    reportCron: defaults.reportCron,
    updatedAt: stored.updatedAt || null
  }
  settingsCache = settings
  settingsCacheAt = Date.now()
  return settings
}

async function updateSettings(patch = {}) {
  const updates = {}
  if (patch.enabled !== undefined) {
    updates.enabled = patch.enabled === true || patch.enabled === 'true' ? 'true' : 'false'
  }
  if (patch.maxRecords !== undefined) {
    const num = parseInt(patch.maxRecords, 10)
    const { min, max } = LIMITS.maxRecords
    if (!Number.isFinite(num) || num < min || num > max) {
      const error = new Error(`明细保留条数需在 ${min}-${max} 之间`)
      error.statusCode = 400
      throw error
    }
    updates.maxRecords = String(num)
  }
  if (patch.reportRetentionDays !== undefined) {
    const num = parseInt(patch.reportRetentionDays, 10)
    const { min, max } = LIMITS.reportRetentionDays
    if (!Number.isFinite(num) || num < min || num > max) {
      const error = new Error(`报表保留天数需在 ${min}-${max} 之间`)
      error.statusCode = 400
      throw error
    }
    updates.reportRetentionDays = String(num)
  }
  if (Object.keys(updates).length === 0) {
    return getSettings({ fresh: true })
  }
  updates.updatedAt = new Date().toISOString()
  const client = getRedis().getClientSafe()
  await client.hset(CONFIG_KEY, updates)
  const settings = await getSettings({ fresh: true })
  await client.ltrim(RECORDS_KEY, 0, settings.maxRecords - 1)
  return settings
}

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------
function toInt(value) {
  const num = Number(value)
  return Number.isFinite(num) && num > 0 ? Math.round(num) : 0
}

function clip(value, max) {
  if (value === undefined || value === null || value === '') {
    return null
  }
  const str = typeof value === 'string' ? value : String(value)
  return str.length > max ? `${str.slice(0, max)}…` : str
}

function pad2(num) {
  return String(num).padStart(2, '0')
}

function dateScore(date) {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 1000
}

function todayString() {
  return getRedis().getDateStringInTimezone(new Date())
}

function hitRate(read, prompt) {
  return prompt > 0 ? read / prompt : null
}

function roundRate(rate) {
  return rate === null || rate === undefined ? null : Math.round(rate * 10000) / 10000
}

function bucketOf(rate) {
  const bucket = BUCKETS.find((b) => b.test(rate))
  return bucket ? bucket.key : 'zero'
}

function normalizePlatform(accountType) {
  if (!accountType) {
    return 'unknown'
  }
  return PLATFORM_ALIASES[accountType] || accountType
}

const keyNameCache = new Map()

async function resolveKeyName(keyId) {
  if (!keyId) {
    return null
  }
  const cached = keyNameCache.get(keyId)
  if (cached && Date.now() - cached.at < KEY_NAME_CACHE_MS) {
    return cached.value
  }
  let value = null
  try {
    value = (await getRedis().getClientSafe().hget(`apikey:${keyId}`, 'name')) || null
  } catch {
    value = null
  }
  keyNameCache.set(keyId, { value, at: Date.now() })
  return value
}

// ---------------------------------------------------------------------------
// 记录
// ---------------------------------------------------------------------------

/**
 * 记录一次请求的缓存命中情况。由 apiKeyService.recordUsage / recordUsageWithDetails 调用。
 * @param {Object} input
 * @param {string} input.keyId
 * @param {string} [input.keyName]
 * @param {Object} input.usageRecord  recordUsage 里构造的单次用量记录
 * @param {Object} [input.requestMeta]
 * @returns {Promise<Object|null>} 写入的记录；未记录返回 null
 */
async function record({ keyId, keyName, usageRecord, requestMeta } = {}) {
  try {
    if (!usageRecord) {
      return null
    }
    const settings = await getSettings()
    if (!settings.enabled) {
      return null
    }
    const model = clip(usageRecord.model, 80) || 'unknown'
    // 生图等非对话请求没有提示词缓存语义，不计入
    if (/image/i.test(model)) {
      return null
    }
    const inputTokens = toInt(usageRecord.inputTokens)
    const cacheCreateTokens = toInt(usageRecord.cacheCreateTokens)
    const cacheReadTokens = toInt(usageRecord.cacheReadTokens)
    const outputTokens = toInt(usageRecord.outputTokens)
    const promptTokens = inputTokens + cacheCreateTokens + cacheReadTokens
    if (promptTokens <= 0) {
      return null
    }

    const rate = hitRate(cacheReadTokens, promptTokens)
    const platform = normalizePlatform(usageRecord.accountType)
    const accountId = clip(usageRecord.accountId, 80)
    let accountName = null
    if (accountId) {
      const names = await upstreamHealthService.resolveAccountNames([accountId])
      accountName = names[accountId]?.name || null
    }
    const req = upstreamHealthService.currentRequest()
    const apiKeyName =
      clip(keyName, 120) ||
      (req && req.apiKey && req.apiKey.id === keyId ? clip(req.apiKey.name, 120) : null) ||
      (await resolveKeyName(keyId))

    const redis = getRedis()
    const now = new Date()
    const date = redis.getDateStringInTimezone(now)
    const hour = pad2(redis.getHourInTimezone(now))
    const ts = now.toISOString()

    const entry = {
      id: crypto.randomUUID(),
      ts,
      date,
      platform,
      model,
      accountId,
      accountName,
      apiKeyId: clip(keyId, 80),
      apiKeyName,
      endpoint: clip(usageRecord.endpoint || requestMeta?.endpoint, 160),
      stream: usageRecord.stream === true,
      inputTokens,
      cacheCreateTokens,
      cacheReadTokens,
      outputTokens,
      promptTokens,
      hitRate: roundRate(rate),
      userAgent: clip(req && req.headers && req.headers['user-agent'], 160)
    }

    const dailyKey = `${DAILY_PREFIX}${date}`
    const client = redis.getClientSafe()
    const pipeline = client.pipeline()
    pipeline.lpush(RECORDS_KEY, JSON.stringify(entry))
    pipeline.ltrim(RECORDS_KEY, 0, settings.maxRecords - 1)

    // 每个维度累计同一组四个量：请求数、提示词、缓存读取、缓存写入
    const addDim = (prefix) => {
      pipeline.hincrby(dailyKey, `${prefix}req`, 1)
      pipeline.hincrby(dailyKey, `${prefix}prompt`, promptTokens)
      pipeline.hincrby(dailyKey, `${prefix}read`, cacheReadTokens)
      pipeline.hincrby(dailyKey, `${prefix}create`, cacheCreateTokens)
    }
    addDim('')
    pipeline.hincrby(dailyKey, 'input', inputTokens)
    pipeline.hincrby(dailyKey, 'output', outputTokens)
    pipeline.hincrby(dailyKey, `bucket:${bucketOf(rate)}`, 1)
    addDim(`p:${platform}:`)
    addDim(`m:${model}:`)
    addDim(`h:${hour}:`)
    if (accountId) {
      addDim(`a:${accountId}:`)
      pipeline.hset(
        dailyKey,
        `meta:account:${accountId}`,
        JSON.stringify({ name: accountName, platform })
      )
    }
    if (entry.apiKeyId) {
      addDim(`k:${entry.apiKeyId}:`)
      pipeline.hset(dailyKey, `meta:key:${entry.apiKeyId}`, apiKeyName || '')
    }
    pipeline.hsetnx(dailyKey, 'firstAt', ts)
    pipeline.hset(dailyKey, 'lastAt', ts)
    pipeline.expire(dailyKey, (settings.reportRetentionDays + 7) * 86400)
    await pipeline.exec()
    return entry
  } catch (error) {
    logger.warn(`⚠️ [CacheStats] Failed to record cache hit: ${error.message}`)
    return null
  }
}

// ---------------------------------------------------------------------------
// 查询
// ---------------------------------------------------------------------------
async function listRecords({
  offset = 0,
  limit = 50,
  platform,
  model,
  date,
  keyword,
  maxHitRate
} = {}) {
  const client = getRedis().getClientSafe()
  const raw = await client.lrange(RECORDS_KEY, 0, -1)
  const kw = keyword ? String(keyword).toLowerCase() : ''
  const max =
    maxHitRate !== undefined && maxHitRate !== null && maxHitRate !== '' ? Number(maxHitRate) : null
  const items = []
  const platformFacet = new Set()
  const modelFacet = new Set()
  for (const line of raw) {
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry.platform) {
      platformFacet.add(entry.platform)
    }
    // 模型 facet 跟随平台筛选：避免 claude 下拉里混入 gemini 模型
    if (entry.model && (!platform || entry.platform === platform)) {
      modelFacet.add(entry.model)
    }
    if (platform && entry.platform !== platform) {
      continue
    }
    if (model && entry.model !== model) {
      continue
    }
    if (date && entry.date !== date) {
      continue
    }
    if (max !== null && Number.isFinite(max) && !(entry.hitRate !== null && entry.hitRate < max)) {
      continue
    }
    if (kw) {
      const haystack = [
        entry.accountName,
        entry.accountId,
        entry.apiKeyName,
        entry.model,
        entry.endpoint,
        entry.userAgent
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(kw)) {
        continue
      }
    }
    items.push(entry)
  }
  const o = Math.max(0, parseInt(offset, 10) || 0)
  const l = Math.min(500, Math.max(1, parseInt(limit, 10) || 50))
  return {
    total: items.length,
    stored: raw.length,
    items: items.slice(o, o + l),
    facets: {
      platforms: [...platformFacet].sort(),
      models: [...modelFacet].sort()
    }
  }
}

async function clearRecords() {
  await getRedis().getClientSafe().del(RECORDS_KEY)
}

function emptyAgg() {
  return { requests: 0, promptTokens: 0, cacheReadTokens: 0, cacheCreateTokens: 0 }
}

function finalizeAgg(agg) {
  return { ...agg, hitRate: roundRate(hitRate(agg.cacheReadTokens, agg.promptTokens)) }
}

const AGG_FIELDS = {
  req: 'requests',
  prompt: 'promptTokens',
  read: 'cacheReadTokens',
  create: 'cacheCreateTokens'
}

function parseDaily(hash = {}) {
  const out = {
    total: emptyAgg(),
    inputTokens: parseInt(hash.input, 10) || 0,
    outputTokens: parseInt(hash.output, 10) || 0,
    buckets: Object.fromEntries(BUCKETS.map((b) => [b.key, 0])),
    platforms: {},
    models: {},
    hours: Array.from({ length: 24 }, () => emptyAgg()),
    accounts: {},
    apiKeys: {},
    accountMeta: {},
    keyMeta: {},
    firstAt: hash.firstAt || null,
    lastAt: hash.lastAt || null
  }
  const put = (map, name, metric, value) => {
    if (!map[name]) {
      map[name] = emptyAgg()
    }
    map[name][metric] = value
  }
  for (const [field, value] of Object.entries(hash)) {
    const count = parseInt(value, 10) || 0
    if (AGG_FIELDS[field]) {
      out.total[AGG_FIELDS[field]] = count
      continue
    }
    if (field.startsWith('bucket:')) {
      out.buckets[field.slice(7)] = count
      continue
    }
    if (field.startsWith('meta:account:')) {
      try {
        out.accountMeta[field.slice(13)] = JSON.parse(value)
      } catch {
        out.accountMeta[field.slice(13)] = {}
      }
      continue
    }
    if (field.startsWith('meta:key:')) {
      out.keyMeta[field.slice(9)] = value
      continue
    }
    // 维度字段：<kind>:<name>:<metric>；name（如模型名）本身可能含冒号，取首尾切分
    const first = field.indexOf(':')
    const last = field.lastIndexOf(':')
    if (first < 0 || last <= first) {
      continue
    }
    const kind = field.slice(0, first)
    const name = field.slice(first + 1, last)
    const metric = AGG_FIELDS[field.slice(last + 1)]
    if (!metric) {
      continue
    }
    if (kind === 'p') {
      put(out.platforms, name, metric, count)
    } else if (kind === 'm') {
      put(out.models, name, metric, count)
    } else if (kind === 'a') {
      put(out.accounts, name, metric, count)
    } else if (kind === 'k') {
      put(out.apiKeys, name, metric, count)
    } else if (kind === 'h') {
      const h = parseInt(name, 10)
      if (h >= 0 && h < 24) {
        out.hours[h][metric] = count
      }
    }
  }
  return out
}

function rankByPrompt(map, limit = 20) {
  return Object.entries(map)
    .sort((a, b) => b[1].promptTokens - a[1].promptTokens)
    .slice(0, limit)
}

async function buildReport(date) {
  if (!isValidDate(date)) {
    const error = new Error('日期格式应为 YYYY-MM-DD')
    error.statusCode = 400
    throw error
  }
  const client = getRedis().getClientSafe()
  const prevDate = shiftDate(date, -1)
  const [hash, prevHash] = await Promise.all([
    client.hgetall(`${DAILY_PREFIX}${date}`),
    client.hgetall(`${DAILY_PREFIX}${prevDate}`)
  ])
  const daily = parseDaily(hash || {})
  const prev = parseDaily(prevHash || {})

  let previousHitRate = prev.total.promptTokens > 0 ? finalizeAgg(prev.total).hitRate : null
  let previousRequests = prev.total.requests || null
  if (previousHitRate === null) {
    const prevReport = await getStoredReport(prevDate)
    if (prevReport) {
      previousHitRate = prevReport.hitRate
      previousRequests = prevReport.requests
    }
  }

  const total = finalizeAgg(daily.total)
  const accountEntries = rankByPrompt(daily.accounts)
  const missing = accountEntries
    .map(([id]) => id)
    .filter((id) => !daily.accountMeta[id] || !daily.accountMeta[id].name)
  const resolved = missing.length ? await upstreamHealthService.resolveAccountNames(missing) : {}

  const lowHit = await listRecords({ date, maxHitRate: LOW_HIT_RATE, limit: 500 })
  const lowHitSamples = lowHit.items
    .filter((r) => r.promptTokens >= LOW_HIT_MIN_PROMPT)
    .slice(0, 20)

  return {
    date,
    generatedAt: new Date().toISOString(),
    requests: total.requests,
    promptTokens: total.promptTokens,
    inputTokens: daily.inputTokens,
    cacheReadTokens: total.cacheReadTokens,
    cacheCreateTokens: total.cacheCreateTokens,
    outputTokens: daily.outputTokens,
    hitRate: total.hitRate,
    previousDate: prevDate,
    previousRequests,
    previousHitRate,
    // 环比用百分点（pp）表示：命中率本身已是比例，相对变化容易误读
    changePoints:
      total.hitRate !== null && previousHitRate !== null
        ? Math.round((total.hitRate - previousHitRate) * 1000) / 10
        : null,
    firstAt: daily.firstAt,
    lastAt: daily.lastAt,
    distribution: BUCKETS.map((b) => ({ key: b.key, label: b.label, count: daily.buckets[b.key] })),
    byHour: daily.hours.map((h) => finalizeAgg(h)),
    byPlatform: rankByPrompt(daily.platforms, 50).map(([platform, agg]) => ({
      platform,
      ...finalizeAgg(agg)
    })),
    topModels: rankByPrompt(daily.models).map(([model, agg]) => ({ model, ...finalizeAgg(agg) })),
    topAccounts: accountEntries.map(([id, agg]) => ({
      id,
      name: daily.accountMeta[id]?.name || resolved[id]?.name || null,
      platform: daily.accountMeta[id]?.platform || resolved[id]?.platform || null,
      ...finalizeAgg(agg)
    })),
    topApiKeys: rankByPrompt(daily.apiKeys).map(([id, agg]) => ({
      id,
      name: daily.keyMeta[id] || null,
      ...finalizeAgg(agg)
    })),
    lowHitThreshold: LOW_HIT_RATE,
    lowHitMinPrompt: LOW_HIT_MIN_PROMPT,
    lowHitSamples
  }
}

async function getStoredReport(date) {
  if (!isValidDate(date)) {
    return null
  }
  const raw = await getRedis().getClientSafe().get(`${REPORT_PREFIX}${date}`)
  if (!raw) {
    return null
  }
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

async function generateReport(date, { force = false } = {}) {
  if (!isValidDate(date)) {
    const error = new Error('日期格式应为 YYYY-MM-DD')
    error.statusCode = 400
    throw error
  }
  const client = getRedis().getClientSafe()
  if (!force) {
    const existing = await getStoredReport(date)
    if (existing) {
      return existing
    }
  }
  const lockKey = `${REPORT_LOCK_PREFIX}${date}`
  const token = crypto.randomUUID()
  const locked = await client.set(lockKey, token, 'PX', 60 * 1000, 'NX')
  if (!locked) {
    const error = new Error('报表正在生成中，请稍后再试')
    error.statusCode = 409
    throw error
  }
  try {
    const settings = await getSettings({ fresh: true })
    const report = await buildReport(date)
    const pipeline = client.pipeline()
    pipeline.set(
      `${REPORT_PREFIX}${date}`,
      JSON.stringify(report),
      'EX',
      settings.reportRetentionDays * 86400
    )
    pipeline.zadd(REPORT_INDEX_KEY, dateScore(date), date)
    const cutoff = dateScore(shiftDate(todayString(), -settings.reportRetentionDays))
    pipeline.zremrangebyscore(REPORT_INDEX_KEY, '-inf', `(${cutoff}`)
    await pipeline.exec()
    logger.info(
      `💾 Cache hit report generated for ${date}: requests=${report.requests}, ` +
        `hitRate=${report.hitRate === null ? '-' : `${(report.hitRate * 100).toFixed(1)}%`}`
    )
    return report
  } finally {
    const current = await client.get(lockKey).catch(() => null)
    if (current === token) {
      await client.del(lockKey).catch(() => {})
    }
  }
}

async function listReports({ limit = 60 } = {}) {
  const client = getRedis().getClientSafe()
  const l = Math.min(400, Math.max(1, parseInt(limit, 10) || 60))
  const dates = await client.zrevrange(REPORT_INDEX_KEY, 0, l - 1)
  if (dates.length === 0) {
    return []
  }
  const raws = await client.mget(dates.map((d) => `${REPORT_PREFIX}${d}`))
  const items = []
  dates.forEach((date, index) => {
    if (!raws[index]) {
      return
    }
    try {
      const report = JSON.parse(raws[index])
      items.push({
        date,
        requests: report.requests,
        promptTokens: report.promptTokens,
        cacheReadTokens: report.cacheReadTokens,
        hitRate: report.hitRate,
        changePoints: report.changePoints,
        generatedAt: report.generatedAt
      })
    } catch {
      // 跳过损坏的报表
    }
  })
  return items
}

// 趋势按维度拆分：每个模型 / 账号一条序列，按区间内提示词总量取前 limit 条
const TREND_SERIES_LIMIT = 10

async function buildTrendSeries(dates, parsed, dim, limit = TREND_SERIES_LIMIT) {
  const totals = {}
  const meta = {}
  parsed.forEach((daily) => {
    for (const [key, agg] of Object.entries(daily[dim])) {
      if (!totals[key]) {
        totals[key] = emptyAgg()
      }
      for (const metric of Object.values(AGG_FIELDS)) {
        totals[key][metric] += agg[metric] || 0
      }
      if (dim === 'accounts' && daily.accountMeta[key] && daily.accountMeta[key].name) {
        meta[key] = daily.accountMeta[key]
      }
    }
  })
  const ranked = rankByPrompt(totals, limit)
  let resolved = {}
  if (dim === 'accounts') {
    const missing = ranked.map(([id]) => id).filter((id) => !meta[id])
    resolved = missing.length ? await upstreamHealthService.resolveAccountNames(missing) : {}
  }
  return {
    totalSeries: Object.keys(totals).length,
    series: ranked.map(([key, agg]) => ({
      key,
      label: dim === 'accounts' ? meta[key]?.name || resolved[key]?.name || null : key,
      platform: dim === 'accounts' ? meta[key]?.platform || resolved[key]?.platform || null : null,
      total: finalizeAgg(agg),
      days: dates.map((date, i) => {
        const dayAgg = parsed[i][dim][key]
        return dayAgg ? { date, ...finalizeAgg(dayAgg) } : { date, ...finalizeAgg(emptyAgg()) }
      })
    }))
  }
}

async function getOverview({ days = 14 } = {}) {
  const client = getRedis().getClientSafe()
  const settings = await getSettings()
  const today = todayString()
  const n = Math.min(60, Math.max(1, parseInt(days, 10) || 14))
  const dates = Array.from({ length: n }, (_, i) => shiftDate(today, i - (n - 1)))
  const pipeline = client.pipeline()
  for (const date of dates) {
    pipeline.hgetall(`${DAILY_PREFIX}${date}`)
  }
  pipeline.llen(RECORDS_KEY)
  const replies = await pipeline.exec()
  const parsed = dates.map((_, i) => parseDaily((replies[i] && replies[i][1]) || {}))
  const trend = dates.map((date, i) => ({ date, ...finalizeAgg(parsed[i].total) }))
  const todayDaily = parsed[parsed.length - 1]
  const yesterday = trend.length > 1 ? trend[trend.length - 2] : null
  const [trendByModel, trendByAccount] = await Promise.all([
    buildTrendSeries(dates, parsed, 'models'),
    buildTrendSeries(dates, parsed, 'accounts')
  ])

  return {
    settings,
    buckets: BUCKETS.map((b) => ({ key: b.key, label: b.label })),
    today: {
      date: today,
      ...finalizeAgg(todayDaily.total),
      outputTokens: todayDaily.outputTokens,
      byPlatform: rankByPrompt(todayDaily.platforms, 50).map(([platform, agg]) => ({
        platform,
        ...finalizeAgg(agg)
      })),
      distribution: BUCKETS.map((b) => ({
        key: b.key,
        label: b.label,
        count: todayDaily.buckets[b.key]
      })),
      lastAt: todayDaily.lastAt
    },
    yesterday: yesterday
      ? { date: yesterday.date, requests: yesterday.requests, hitRate: yesterday.hitRate }
      : null,
    storedRecords: (replies[dates.length] && replies[dates.length][1]) || 0,
    trend,
    trendByModel,
    trendByAccount
  }
}

// ---------------------------------------------------------------------------
// 定时报表
// ---------------------------------------------------------------------------
let cronTask = null
let catchUpTimer = null

async function runDailyReport({ date, force = false } = {}) {
  const target = date || shiftDate(todayString(), -1)
  try {
    let shouldForce = force
    if (!shouldForce) {
      // 当天手动存档过的报表只含部分数据：生成时间仍在当天之内的，到点后重新生成
      const existing = await getStoredReport(target)
      if (existing && existing.generatedAt) {
        const generatedDay = getRedis().getDateStringInTimezone(new Date(existing.generatedAt))
        shouldForce = generatedDay <= target
      }
    }
    return await generateReport(target, { force: shouldForce })
  } catch (error) {
    if (error.statusCode === 409) {
      logger.info(`💾 Cache hit report for ${target} is being generated by another worker`)
      return null
    }
    logger.error(`❌ Failed to generate cache hit report for ${target}: ${error.message}`)
    return null
  }
}

function start() {
  if (cronTask) {
    return
  }
  const cron = require('node-cron')
  const { reportCron } = getDefaultSettings()
  const timezone = process.env.TZ || getConfig().system?.timezone || 'Asia/Shanghai'
  const expression = cron.validate(reportCron) ? reportCron : '5 0 * * *'
  cronTask = cron.schedule(expression, () => runDailyReport(), { timezone })
  catchUpTimer = setTimeout(() => runDailyReport(), 70 * 1000)
  if (typeof catchUpTimer.unref === 'function') {
    catchUpTimer.unref()
  }
  logger.info(`💾 Cache hit report scheduler started (cron "${expression}", ${timezone})`)
}

function stop() {
  if (cronTask) {
    cronTask.stop()
    cronTask = null
  }
  if (catchUpTimer) {
    clearTimeout(catchUpTimer)
    catchUpTimer = null
  }
}

module.exports = {
  LIMITS,
  BUCKETS,
  RECORDS_KEY,
  DAILY_PREFIX,
  REPORT_PREFIX,
  REPORT_INDEX_KEY,
  CONFIG_KEY,
  getSettings,
  updateSettings,
  record,
  listRecords,
  clearRecords,
  buildReport,
  getStoredReport,
  generateReport,
  listReports,
  getOverview,
  runDailyReport,
  start,
  stop
}
