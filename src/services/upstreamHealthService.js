/**
 * 上游健康状态服务
 *
 * 为什么需要：上游的限流（429 / usage_limit_reached）、过载（529 / server_is_overloaded）、
 * 5xx、超时、鉴权失败等异常，有的走 HTTP 状态码，有的只在 SSE / WebSocket 的错误帧里下发，
 * 原先要么只透传给客户端、要么散落在日志里，事后无法回答「谁、什么时候、因为什么被上游拒绝」。
 *
 * 本服务统一记录这类异常：
 *   - 明细：Redis List，保留最近 maxEvents 条（默认 500，可在管理端或环境变量调整）
 *   - 计数：按天的 Hash（总数、类别、平台、状态码、错误码、小时、账号、API Key）
 *   - 报表：每天定时把前一天的计数汇总成一份报表，保留 reportRetentionDays 天
 *
 * 记录永远不抛异常、不阻塞业务链路；调用方可以 fire-and-forget。
 */

const { AsyncLocalStorage } = require('async_hooks')
const crypto = require('crypto')
const logger = require('../utils/logger')

const EVENTS_KEY = 'upstream_health:events'
const DAILY_PREFIX = 'upstream_health:daily:'
const REPORT_PREFIX = 'upstream_health:report:'
const REPORT_INDEX_KEY = 'upstream_health:reports'
const CONFIG_KEY = 'upstream_health:config'
const REPORT_LOCK_PREFIX = 'lock:upstream_health_report:'

const CATEGORIES = [
  'rate_limit',
  'overloaded',
  'unavailable',
  'server_error',
  'timeout',
  'auth',
  'network'
]

const CATEGORY_LABELS = {
  rate_limit: '限流',
  overloaded: '过载',
  unavailable: '服务不可用',
  server_error: '服务端错误',
  timeout: '超时',
  auth: '鉴权失败',
  network: '网络异常'
}

const LIMITS = {
  maxEvents: { min: 10, max: 10000 },
  reportRetentionDays: { min: 1, max: 365 }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const SETTINGS_CACHE_MS = 30 * 1000
const ACCOUNT_NAME_CACHE_MS = 10 * 60 * 1000

// 账号 hash 的 key 前缀；按顺序探测，用于把 accountId 解析成名称
const ACCOUNT_KEY_PREFIXES = [
  ['openai', 'openai:account:'],
  ['claude', 'claude:account:'],
  ['gemini', 'gemini_account:'],
  ['claude-console', 'claude_console_account:'],
  ['openai-responses', 'openai_responses_account:'],
  ['openai-compatible', 'openai_compatible_account:'],
  ['gemini-api', 'gemini_api_account:'],
  ['azure-openai', 'azure_openai:account:'],
  ['bedrock', 'bedrock_account:'],
  ['ccr', 'ccr_account:'],
  ['droid', 'droid:account:']
]

const NETWORK_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ERR_SOCKET_CONNECTION_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT'
])

// 延迟加载：本模块会被 utils 层引用，避免与 models/redis、config 形成循环依赖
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

// ---------------------------------------------------------------------------
// 请求上下文：让深层的 relay 代码不改函数签名也能拿到 API Key / 路径 / UA
// ---------------------------------------------------------------------------
const requestContext = new AsyncLocalStorage()

function contextMiddleware(req, _res, next) {
  requestContext.run({ req }, next)
}

function currentRequest() {
  const store = requestContext.getStore()
  return store ? store.req : null
}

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
  const raw = getConfig().upstreamHealth || {}
  const { env } = process
  const enabledRaw = raw.enabled !== undefined ? raw.enabled : env.UPSTREAM_HEALTH_ENABLED
  return {
    enabled: enabledRaw !== false && enabledRaw !== 'false',
    maxEvents: clampInt(raw.maxEvents ?? env.UPSTREAM_HEALTH_MAX_EVENTS, LIMITS.maxEvents, 500),
    reportRetentionDays: clampInt(
      raw.reportRetentionDays ?? env.UPSTREAM_HEALTH_REPORT_RETENTION_DAYS,
      LIMITS.reportRetentionDays,
      90
    ),
    reportCron: raw.reportCron || env.UPSTREAM_HEALTH_REPORT_CRON || '5 0 * * *'
  }
}

let settingsCache = null
let settingsCacheAt = 0

// 管理端保存的覆盖值（Redis）优先于配置文件 / 环境变量默认值
async function getSettings({ fresh = false } = {}) {
  if (!fresh && settingsCache && Date.now() - settingsCacheAt < SETTINGS_CACHE_MS) {
    return settingsCache
  }
  const defaults = getDefaultSettings()
  let stored = {}
  try {
    stored = (await getRedis().getClientSafe().hgetall(CONFIG_KEY)) || {}
  } catch (error) {
    logger.debug(`[UpstreamHealth] read settings failed: ${error.message}`)
  }
  const settings = {
    enabled:
      stored.enabled !== undefined && stored.enabled !== ''
        ? stored.enabled === 'true'
        : defaults.enabled,
    maxEvents: clampInt(stored.maxEvents, LIMITS.maxEvents, defaults.maxEvents),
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
  if (patch.maxEvents !== undefined) {
    const num = parseInt(patch.maxEvents, 10)
    if (!Number.isFinite(num) || num < LIMITS.maxEvents.min || num > LIMITS.maxEvents.max) {
      const error = new Error(
        `明细保留条数需在 ${LIMITS.maxEvents.min}-${LIMITS.maxEvents.max} 之间`
      )
      error.statusCode = 400
      throw error
    }
    updates.maxEvents = String(num)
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
  // 调小保留条数时立即裁剪，保证列表长度与配置一致
  await client.ltrim(EVENTS_KEY, 0, settings.maxEvents - 1)
  return settings
}

// ---------------------------------------------------------------------------
// 分类
// ---------------------------------------------------------------------------
function toStatus(value) {
  const num = Number(value)
  return Number.isFinite(num) && num >= 100 && num < 600 ? num : null
}

/**
 * 把一次上游异常归到健康类别；返回 null 表示不属于上游健康问题（例如客户端参数错误）。
 */
function classify({ status, code, type, message } = {}) {
  const s = toStatus(status)
  // 除鉴权/限流外的 4xx 是请求本身的问题，不计入上游健康
  if (s && s >= 400 && s < 500 && ![401, 402, 403, 429].includes(s)) {
    return null
  }
  const text = `${code || ''} ${type || ''} ${message || ''}`.toLowerCase()

  if (
    s === 429 ||
    /usage_limit|rate_limit|rate limit|ratelimit|limit_reached|too many requests|resource_exhausted/.test(
      text
    )
  ) {
    return 'rate_limit'
  }
  if (s === 529 || /overload/.test(text)) {
    return 'overloaded'
  }
  if (s === 503 || /service_unavailable|temporarily unavailable/.test(text)) {
    return 'unavailable'
  }
  if (s === 504 || /timeout|timed out|etimedout|econnaborted/.test(text)) {
    return 'timeout'
  }
  if (s === 401 || s === 402 || s === 403) {
    return 'auth'
  }
  if (s && s >= 500) {
    return 'server_error'
  }
  if (
    /econnreset|econnrefused|enotfound|eai_again|epipe|socket hang up|closed before|network error|connect failed/.test(
      text
    )
  ) {
    return 'network'
  }
  if (!s && /server_error|internal_error|internal server error|api_error/.test(text)) {
    return 'server_error'
  }
  return null
}

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------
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

function shiftDate(date, days) {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d) + days * 86400000)
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`
}

function dateScore(date) {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 1000
}

function todayString() {
  return getRedis().getDateStringInTimezone(new Date())
}

function isValidDate(date) {
  return typeof date === 'string' && DATE_RE.test(date) && !Number.isNaN(dateScore(date))
}

/**
 * 从各种上游错误载体里抽出 { status, code, type, message }：
 * axios error、HTTP 错误体（{error:{...}} / {detail} / string）、SSE / WS 错误帧
 */
function describeError(source) {
  if (!source) {
    return {}
  }
  if (typeof source === 'string') {
    try {
      return describeError(JSON.parse(source))
    } catch {
      return { message: source }
    }
  }
  if (Buffer.isBuffer(source)) {
    return describeError(source.toString('utf8'))
  }
  if (source instanceof Error) {
    const fromBody =
      source.response && source.response.data && typeof source.response.data === 'object'
        ? describeError(source.response.data)
        : {}
    return {
      status: source.response?.status || source.upstreamStatus || null,
      code: fromBody.code || source.code || null,
      type: fromBody.type || null,
      message: fromBody.message || source.message || null
    }
  }
  if (typeof source !== 'object') {
    return { message: String(source) }
  }
  // response.failed 帧：{ type:'response.failed', response:{ error:{code,message} } }
  const err =
    (source.error && typeof source.error === 'object' && source.error) ||
    (source.response && source.response.error) ||
    null
  if (err) {
    return {
      status: source.status || err.status || null,
      code: err.code || err.status || null,
      type: err.type || null,
      message: err.message || null
    }
  }
  return {
    status: source.status || null,
    code: source.code || null,
    type: typeof source.type === 'string' && source.type !== 'error' ? source.type : null,
    message:
      (typeof source.error === 'string' && source.error) || source.message || source.detail || null
  }
}

const accountNameCache = new Map()

async function resolveAccountNames(ids) {
  const result = {}
  const pending = []
  const now = Date.now()
  for (const id of ids) {
    if (!id) {
      continue
    }
    const cached = accountNameCache.get(id)
    if (cached && now - cached.at < ACCOUNT_NAME_CACHE_MS) {
      result[id] = cached.value
    } else {
      pending.push(id)
    }
  }
  if (pending.length === 0) {
    return result
  }
  try {
    const client = getRedis().getClientSafe()
    const pipeline = client.pipeline()
    for (const id of pending) {
      for (const [, prefix] of ACCOUNT_KEY_PREFIXES) {
        pipeline.hget(`${prefix}${id}`, 'name')
      }
    }
    const replies = await pipeline.exec()
    pending.forEach((id, index) => {
      let value = null
      for (let i = 0; i < ACCOUNT_KEY_PREFIXES.length; i++) {
        const [err, name] = replies[index * ACCOUNT_KEY_PREFIXES.length + i] || []
        if (!err && name) {
          value = { name, platform: ACCOUNT_KEY_PREFIXES[i][0] }
          break
        }
      }
      accountNameCache.set(id, { value, at: now })
      result[id] = value
    })
  } catch (error) {
    logger.debug(`[UpstreamHealth] resolve account names failed: ${error.message}`)
  }
  return result
}

// ---------------------------------------------------------------------------
// 记录
// ---------------------------------------------------------------------------

/**
 * 记录一次上游异常。
 * @param {Object} input
 * @param {string} input.platform   openai / claude / gemini / ...
 * @param {string} [input.channel]  http / sse / ws / ws-pool
 * @param {number} [input.status]   上游 HTTP 状态码（流内错误帧可缺省）
 * @param {string} [input.code]     上游错误码，如 server_is_overloaded
 * @param {string} [input.type]     上游错误类型
 * @param {string} [input.message]
 * @param {*}      [input.error]    原始错误载体，缺省字段从中补齐
 * @param {string} [input.category] 显式类别；缺省时自动分类，分不出类别则不记录
 * @param {string} [input.accountId]
 * @param {string} [input.accountName]
 * @param {Object} [input.apiKey]   { id, name }；缺省从请求上下文取
 * @param {Object} [input.req]      Express 请求；缺省从请求上下文取，传 null 表示无请求
 * @returns {Promise<Object|null>} 写入的事件；未记录返回 null
 */
async function record(input = {}) {
  try {
    const settings = await getSettings()
    if (!settings.enabled) {
      return null
    }

    const described = input.error ? describeError(input.error) : {}
    const status = toStatus(input.status ?? described.status)
    const code = clip(input.code ?? described.code, 80)
    const type = clip(input.type ?? described.type, 80)
    const message = clip(input.message ?? described.message, 500)
    const category =
      input.category && CATEGORIES.includes(input.category)
        ? input.category
        : classify({ status, code, type, message })
    if (!category) {
      return null
    }

    // 显式传 req: null 表示没有 HTTP 请求（如 WS 透传），不回退到请求上下文
    const req = input.req === null ? null : input.req || currentRequest()
    // 同一请求内同一类异常只记一次（例如 SSE 里 error 帧与 response.failed 帧成对出现）
    if (req) {
      const signature = `${category}|${status || ''}|${code || ''}`
      if (!req._upstreamHealthSeen) {
        req._upstreamHealthSeen = new Set()
      }
      if (req._upstreamHealthSeen.has(signature)) {
        return null
      }
      req._upstreamHealthSeen.add(signature)
    }

    const apiKey = input.apiKey || (req && (req.apiKey || req._apiKeyData)) || null
    const platform = clip(input.platform, 40) || 'unknown'
    const accountId = clip(input.accountId, 80)
    let accountName = clip(input.accountName, 120)
    if (!accountName && accountId) {
      const names = await resolveAccountNames([accountId])
      accountName = names[accountId]?.name || null
    }

    const redis = getRedis()
    const now = new Date()
    const date = redis.getDateStringInTimezone(now)
    const hour = pad2(redis.getHourInTimezone(now))
    const ts = now.toISOString()
    const path = req && (req.originalUrl || req.url) ? String(req.originalUrl || req.url) : null

    const event = {
      id: crypto.randomUUID(),
      ts,
      date,
      category,
      platform,
      channel: clip(input.channel, 20) || 'http',
      status,
      code,
      type,
      message,
      accountId,
      accountName,
      apiKeyId: clip(apiKey && apiKey.id, 80),
      apiKeyName: clip(apiKey && apiKey.name, 120),
      model: clip(input.model ?? (req && req.body && req.body.model), 80),
      path: clip(input.path ?? (path ? path.split('?')[0] : null), 160),
      userAgent: clip(input.userAgent ?? (req && req.headers && req.headers['user-agent']), 160),
      resetsInSeconds: Number.isFinite(Number(input.resetsInSeconds))
        ? Number(input.resetsInSeconds)
        : null
    }

    const dailyKey = `${DAILY_PREFIX}${date}`
    const client = redis.getClientSafe()
    const pipeline = client.pipeline()
    pipeline.lpush(EVENTS_KEY, JSON.stringify(event))
    pipeline.ltrim(EVENTS_KEY, 0, settings.maxEvents - 1)
    pipeline.hincrby(dailyKey, 'total', 1)
    pipeline.hincrby(dailyKey, `cat:${category}`, 1)
    pipeline.hincrby(dailyKey, `platform:${platform}`, 1)
    pipeline.hincrby(dailyKey, `hour:${hour}`, 1)
    if (status) {
      pipeline.hincrby(dailyKey, `status:${status}`, 1)
    }
    if (code) {
      pipeline.hincrby(dailyKey, `code:${code}`, 1)
    }
    if (accountId) {
      pipeline.hincrby(dailyKey, `account:${accountId}`, 1)
      pipeline.hset(
        dailyKey,
        `meta:account:${accountId}`,
        JSON.stringify({ name: accountName, platform })
      )
    }
    if (event.apiKeyId) {
      pipeline.hincrby(dailyKey, `key:${event.apiKeyId}`, 1)
      pipeline.hset(dailyKey, `meta:key:${event.apiKeyId}`, event.apiKeyName || '')
    }
    pipeline.hsetnx(dailyKey, 'firstAt', ts)
    pipeline.hset(dailyKey, 'lastAt', ts)
    // 计数比报表多留 7 天，报表补生成时仍有原始计数可用
    pipeline.expire(dailyKey, (settings.reportRetentionDays + 7) * 86400)
    await pipeline.exec()

    logger.warn(
      `🩺 Upstream anomaly [${category}] ${platform}/${event.channel} status=${status || '-'} code=${code || '-'} ` +
        `account=${accountName || accountId || '-'} key=${event.apiKeyName || '-'}: ${(message || '').slice(0, 200)}`
    )
    return event
  } catch (error) {
    logger.warn(`⚠️ [UpstreamHealth] Failed to record anomaly: ${error.message}`)
    return null
  }
}

/**
 * 判断一个 axios / 网络错误是否来自上游（而不是本地逻辑抛出的错误）
 */
function isUpstreamError(error) {
  if (!error) {
    return false
  }
  if (error.response && error.response.status) {
    return true
  }
  return Boolean(
    error.code && (NETWORK_ERROR_CODES.has(error.code) || /TIMEDOUT|ABORTED/.test(error.code))
  )
}

// ---------------------------------------------------------------------------
// 查询
// ---------------------------------------------------------------------------
async function listEvents({ offset = 0, limit = 50, category, platform, date, keyword } = {}) {
  const client = getRedis().getClientSafe()
  const raw = await client.lrange(EVENTS_KEY, 0, -1)
  const kw = keyword ? String(keyword).toLowerCase() : ''
  const items = []
  for (const line of raw) {
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (category && event.category !== category) {
      continue
    }
    if (platform && event.platform !== platform) {
      continue
    }
    if (date && event.date !== date) {
      continue
    }
    if (kw) {
      const haystack = [
        event.accountName,
        event.accountId,
        event.apiKeyName,
        event.model,
        event.code,
        event.message,
        event.status,
        event.path
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(kw)) {
        continue
      }
    }
    items.push(event)
  }
  const o = Math.max(0, parseInt(offset, 10) || 0)
  const l = Math.min(500, Math.max(1, parseInt(limit, 10) || 50))
  return { total: items.length, stored: raw.length, items: items.slice(o, o + l) }
}

async function clearEvents() {
  await getRedis().getClientSafe().del(EVENTS_KEY)
}

function parseDaily(hash = {}) {
  const out = {
    total: parseInt(hash.total, 10) || 0,
    byCategory: {},
    byPlatform: {},
    byStatus: {},
    byCode: {},
    byHour: Array.from({ length: 24 }, () => 0),
    accounts: {},
    apiKeys: {},
    accountMeta: {},
    keyMeta: {},
    firstAt: hash.firstAt || null,
    lastAt: hash.lastAt || null
  }
  for (const [field, value] of Object.entries(hash)) {
    const idx = field.indexOf(':')
    if (idx < 0) {
      continue
    }
    const kind = field.slice(0, idx)
    const name = field.slice(idx + 1)
    const count = parseInt(value, 10) || 0
    switch (kind) {
      case 'cat':
        out.byCategory[name] = count
        break
      case 'platform':
        out.byPlatform[name] = count
        break
      case 'status':
        out.byStatus[name] = count
        break
      case 'code':
        out.byCode[name] = count
        break
      case 'hour': {
        const h = parseInt(name, 10)
        if (h >= 0 && h < 24) {
          out.byHour[h] = count
        }
        break
      }
      case 'account':
        out.accounts[name] = count
        break
      case 'key':
        out.apiKeys[name] = count
        break
      case 'meta':
        if (name.startsWith('account:')) {
          try {
            out.accountMeta[name.slice(8)] = JSON.parse(value)
          } catch {
            out.accountMeta[name.slice(8)] = {}
          }
        } else if (name.startsWith('key:')) {
          out.keyMeta[name.slice(4)] = value
        }
        break
      default:
        break
    }
  }
  return out
}

function topEntries(map, limit = 20) {
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
}

/**
 * 根据某天的计数构建报表（不落库）
 */
async function buildReport(date) {
  if (!isValidDate(date)) {
    const error = new Error('日期格式应为 YYYY-MM-DD')
    error.statusCode = 400
    throw error
  }
  const client = getRedis().getClientSafe()
  const prevDate = shiftDate(date, -1)
  const [hash, prevTotalRaw] = await Promise.all([
    client.hgetall(`${DAILY_PREFIX}${date}`),
    client.hget(`${DAILY_PREFIX}${prevDate}`, 'total')
  ])
  const daily = parseDaily(hash || {})

  let previousTotal = prevTotalRaw !== null ? parseInt(prevTotalRaw, 10) || 0 : null
  if (previousTotal === null) {
    const prevReport = await getStoredReport(prevDate)
    previousTotal = prevReport ? prevReport.total : null
  }

  const accountEntries = topEntries(daily.accounts)
  const missingNames = accountEntries
    .map(([id]) => id)
    .filter((id) => !daily.accountMeta[id] || !daily.accountMeta[id].name)
  const resolved = missingNames.length ? await resolveAccountNames(missingNames) : {}

  // 当天仍在明细列表里的样本（最新 20 条），方便报表直接定位到原始错误
  const recent = await listEvents({ date, limit: 20 })

  return {
    date,
    generatedAt: new Date().toISOString(),
    total: daily.total,
    previousDate: prevDate,
    previousTotal,
    changePercent:
      previousTotal && previousTotal > 0
        ? Math.round(((daily.total - previousTotal) / previousTotal) * 1000) / 10
        : null,
    firstAt: daily.firstAt,
    lastAt: daily.lastAt,
    byCategory: Object.fromEntries(CATEGORIES.map((c) => [c, daily.byCategory[c] || 0])),
    byPlatform: daily.byPlatform,
    byStatus: daily.byStatus,
    byHour: daily.byHour,
    topCodes: topEntries(daily.byCode).map(([code, count]) => ({ code, count })),
    topAccounts: accountEntries.map(([id, count]) => ({
      id,
      name: daily.accountMeta[id]?.name || resolved[id]?.name || null,
      platform: daily.accountMeta[id]?.platform || resolved[id]?.platform || null,
      count
    })),
    topApiKeys: topEntries(daily.apiKeys).map(([id, count]) => ({
      id,
      name: daily.keyMeta[id] || null,
      count
    })),
    samples: recent.items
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

/**
 * 生成并保存某天的报表。多实例部署下用锁保证同一天只生成一次（force 时仍需拿锁）。
 */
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
    const ttl = settings.reportRetentionDays * 86400
    const pipeline = client.pipeline()
    pipeline.set(`${REPORT_PREFIX}${date}`, JSON.stringify(report), 'EX', ttl)
    pipeline.zadd(REPORT_INDEX_KEY, dateScore(date), date)
    const cutoff = dateScore(shiftDate(todayString(), -settings.reportRetentionDays))
    pipeline.zremrangebyscore(REPORT_INDEX_KEY, '-inf', `(${cutoff}`)
    await pipeline.exec()
    logger.info(
      `🩺 Upstream health report generated for ${date}: total=${report.total} ` +
        `(${
          CATEGORIES.filter((c) => report.byCategory[c])
            .map((c) => `${c}=${report.byCategory[c]}`)
            .join(', ') || 'no anomalies'
        })`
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
        total: report.total,
        previousTotal: report.previousTotal,
        changePercent: report.changePercent,
        byCategory: report.byCategory,
        generatedAt: report.generatedAt
      })
    } catch {
      // 跳过损坏的报表
    }
  })
  return items
}

/**
 * 概览：今天实时计数 + 最近 N 天每日总数（直接读计数，不依赖报表是否已生成）
 */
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
  pipeline.llen(EVENTS_KEY)
  const replies = await pipeline.exec()
  const trend = dates.map((date, index) => {
    const daily = parseDaily((replies[index] && replies[index][1]) || {})
    return {
      date,
      total: daily.total,
      byCategory: Object.fromEntries(CATEGORIES.map((c) => [c, daily.byCategory[c] || 0]))
    }
  })
  const storedEvents = (replies[dates.length] && replies[dates.length][1]) || 0
  const todayDaily = parseDaily((replies[dates.length - 1] && replies[dates.length - 1][1]) || {})
  const yesterday = trend.length > 1 ? trend[trend.length - 2] : null

  return {
    settings,
    categories: CATEGORIES.map((key) => ({ key, label: CATEGORY_LABELS[key] })),
    today: {
      date: today,
      total: todayDaily.total,
      byCategory: trend[trend.length - 1].byCategory,
      byPlatform: todayDaily.byPlatform,
      firstAt: todayDaily.firstAt,
      lastAt: todayDaily.lastAt
    },
    yesterday: yesterday ? { date: yesterday.date, total: yesterday.total } : null,
    storedEvents,
    trend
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
    const report = await generateReport(target, { force: shouldForce })
    return report
  } catch (error) {
    if (error.statusCode === 409) {
      logger.info(`🩺 Upstream health report for ${target} is being generated by another worker`)
      return null
    }
    logger.error(`❌ Failed to generate upstream health report for ${target}: ${error.message}`)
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
  // 服务在报表时间点不在线时补生成昨天的报表（已存在则跳过）
  catchUpTimer = setTimeout(() => runDailyReport(), 60 * 1000)
  if (typeof catchUpTimer.unref === 'function') {
    catchUpTimer.unref()
  }
  logger.info(`🩺 Upstream health report scheduler started (cron "${expression}", ${timezone})`)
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
  CATEGORIES,
  CATEGORY_LABELS,
  LIMITS,
  EVENTS_KEY,
  DAILY_PREFIX,
  REPORT_PREFIX,
  REPORT_INDEX_KEY,
  CONFIG_KEY,
  contextMiddleware,
  currentRequest,
  getSettings,
  updateSettings,
  classify,
  describeError,
  isUpstreamError,
  record,
  listEvents,
  clearEvents,
  buildReport,
  getStoredReport,
  generateReport,
  listReports,
  getOverview,
  runDailyReport,
  isValidDate,
  shiftDate,
  resolveAccountNames,
  start,
  stop
}
