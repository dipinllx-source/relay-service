/**
 * Codex 上游 WebSocket 连接池（服务端侧亲和性）
 *
 * 背景：上游按请求把采样分散到约 9 个副本，会话历史缓存只在处理过它的那台上。
 * 实测 HTTP 命中率 34%~79% 剧烈波动，而同一会话复用一条 WS 时稳定 90%~97%。
 * Codex 原生客户端自己会开 WS；OpenClaw 这类 completions 客户端不会（其 WS 被
 * 客户端硬门控锁死在官方地址），所以由中转在服务端提供连接亲和性。
 *
 * 对外暴露 postViaWs()，返回与 axios 流式响应同形的对象
 * { status, headers, data: ReadableStream(SSE 文本) }，
 * 使 handleResponses 的既有 SSE 解析、计费、限流逻辑无需改动。
 *
 * 任何失败都 reject，由调用方回退到 HTTP，保证不产生功能回归。
 */

const { WebSocket } = require('ws')
const { PassThrough } = require('stream')
const logger = require('../../utils/logger')
const ProxyHelper = require('../../utils/proxyHelper')
const { toInBandInstructions } = require('./openaiResponsesWsService')
const { extractCodexUsageFromRateLimitsEvent } = require('../../utils/codexUsageHeaders')

const USAGE_HEADER_MAP = {
  primaryUsedPercent: 'x-codex-primary-used-percent',
  primaryResetAfterSeconds: 'x-codex-primary-reset-after-seconds',
  primaryWindowMinutes: 'x-codex-primary-window-minutes',
  secondaryUsedPercent: 'x-codex-secondary-used-percent',
  secondaryResetAfterSeconds: 'x-codex-secondary-reset-after-seconds',
  secondaryWindowMinutes: 'x-codex-secondary-window-minutes'
}

const UPSTREAM_URL = 'wss://chatgpt.com/backend-api/codex/responses'
const IDLE_CLOSE_MS = 10 * 60 * 1000
const MAX_CONNECTIONS = 200
const HANDSHAKE_TIMEOUT_MS = 30000
const MAX_PAYLOAD = 64 * 1024 * 1024

// key = accountId:sessionKey
const pool = new Map()

function isEnabled() {
  const v = process.env.CODEX_WS_UPSTREAM
  return v === undefined || v === '' || v === 'true' || v === '1'
}

function poolKey(accountId, sessionKey) {
  return `${accountId}:${sessionKey || 'nosession'}`
}

function touch(entry) {
  entry.lastUsed = Date.now()
  if (entry.idleTimer) clearTimeout(entry.idleTimer)
  entry.idleTimer = setTimeout(() => closeEntry(entry, 'idle'), IDLE_CLOSE_MS)
  if (typeof entry.idleTimer.unref === 'function') entry.idleTimer.unref()
}

function closeEntry(entry, reason) {
  if (entry.closed) return
  entry.closed = true
  if (entry.idleTimer) clearTimeout(entry.idleTimer)
  pool.delete(entry.key)
  try {
    if (entry.ws && entry.ws.readyState === WebSocket.OPEN) entry.ws.close(1000, reason)
    else if (entry.ws) entry.ws.terminate()
  } catch (_) {}
  logger.debug(`🔌 Codex upstream WS pool closed ${entry.key} (${reason})`)
}

function evictIfNeeded() {
  if (pool.size <= MAX_CONNECTIONS) return
  const sorted = [...pool.values()].sort((a, b) => a.lastUsed - b.lastUsed)
  for (const entry of sorted.slice(0, pool.size - MAX_CONNECTIONS)) {
    closeEntry(entry, 'evicted')
  }
}

function buildHeaders(clientHeaders, accessToken, accountId) {
  const incoming = clientHeaders || {}
  const headers = {
    authorization: `Bearer ${accessToken}`,
    'chatgpt-account-id': accountId
  }
  for (const k of ['version', 'openai-beta', 'session_id', 'user-agent', 'originator']) {
    if (incoming[k] !== undefined) headers[k] = incoming[k]
  }
  for (const k of Object.keys(incoming)) {
    if (k.startsWith('x-codex-') || k === 'x-client-request-id') headers[k] = incoming[k]
  }
  if (!headers.originator) headers.originator = 'codex_cli_rs'
  if (!headers['user-agent']) headers['user-agent'] = 'codex_cli_rs/0.178.0 (Linux; x86_64) unknown'
  return headers
}

function createEntry(key, opts) {
  const entry = {
    key,
    ws: null,
    closed: false,
    lastUsed: Date.now(),
    idleTimer: null,
    queue: Promise.resolve(),
    ready: null
  }
  const wsOpts = {
    headers: buildHeaders(opts.clientHeaders, opts.accessToken, opts.accountId),
    maxPayload: MAX_PAYLOAD,
    handshakeTimeout: HANDSHAKE_TIMEOUT_MS
  }
  if (opts.proxy) {
    const agent = ProxyHelper.createProxyAgent(opts.proxy)
    if (agent) wsOpts.agent = agent
  }
  const ws = new WebSocket(UPSTREAM_URL, wsOpts)
  entry.ws = ws
  entry.ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('upstream WS handshake timeout')), HANDSHAKE_TIMEOUT_MS)
    ws.once('open', () => {
      clearTimeout(t)
      logger.info(`🔌 Codex upstream WS pool connected ${key}`)
      resolve()
    })
    ws.once('error', (e) => {
      clearTimeout(t)
      reject(e)
    })
  })
  // ready 被拒绝时不要让 unhandledRejection 掀翻进程；调用方会 await 它。
  entry.ready.catch(() => {})
  ws.on('close', () => closeEntry(entry, 'remote close'))
  ws.on('error', (e) => {
    logger.warn(`Codex upstream WS pool error ${key}: ${e.message}`)
    closeEntry(entry, 'error')
  })
  pool.set(key, entry)
  touch(entry)
  evictIfNeeded()
  return entry
}

function getEntry(key, opts) {
  const existing = pool.get(key)
  if (existing && !existing.closed && existing.ws && existing.ws.readyState === WebSocket.OPEN) {
    touch(existing)
    return existing
  }
  if (existing) closeEntry(existing, 'stale')
  return createEntry(key, opts)
}

/**
 * 把 WS 帧转成 SSE 文本。只转发标准 response.* 事件；
 * codex.rate_limits / codex.response.metadata / responsesapi.websocket_timing
 * 是 WS 专有帧，HTTP 下游不认识，内部消费后不外发。
 */
function frameToSse(obj) {
  const t = obj && obj.type
  if (typeof t !== 'string' || !t.startsWith('response.')) return null
  return `event: ${t}\ndata: ${JSON.stringify(obj)}\n\n`
}

/**
 * @returns {Promise<{status:number, headers:Object, data:import('stream').Readable}>}
 */
function postViaWs(opts) {
  if (!isEnabled()) return Promise.reject(new Error('codex ws upstream disabled'))
  const key = poolKey(opts.accountId, opts.sessionKey)
  let entry
  try {
    entry = getEntry(key, opts)
  } catch (e) {
    return Promise.reject(e)
  }

  const run = async () => {
    await entry.ready
    if (entry.closed || entry.ws.readyState !== WebSocket.OPEN) {
      throw new Error('upstream WS not open')
    }
    const bodyBuf = toInBandInstructions(Buffer.from(JSON.stringify(opts.body), 'utf8'))
    let payload
    try {
      payload = JSON.parse(bodyBuf.toString())
    } catch (_) {
      payload = opts.body
    }
    payload.type = 'response.create'

    const stream = new PassThrough()
    const respHeaders = {}
    const ws = entry.ws
    let outerDone = false
    let terminal = false
    let timer = null

    const outer = new Promise((resolve, reject) => {
      const detach = () => {
        if (timer) clearTimeout(timer)
        ws.off('message', onMessage)
        ws.off('close', onClose)
        ws.off('error', onError)
      }
      const arm = () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          if (terminal) return
          detach()
          stream.destroy()
          if (!outerDone) {
            outerDone = true
            reject(new Error('codex ws upstream request timeout'))
          }
        }, opts.timeoutMs || 600000)
      }
      const failOuter = (err) => {
        if (outerDone) return
        outerDone = true
        detach()
        stream.destroy()
        reject(err)
      }

      function onMessage(data, isBinary) {
        if (isBinary || terminal) return
        let obj
        try {
          obj = JSON.parse(data.toString())
        } catch (_) {
          return
        }
        arm()
        const t = obj.type
        // WS 专有帧：内部消费，不外发给 HTTP 下游
        if (t === 'codex.response.metadata') {
          if (obj.headers) {
            for (const [k, v] of Object.entries(obj.headers)) respHeaders[k.toLowerCase()] = v
          }
          return
        }
        if (t === 'codex.rate_limits') {
          // 额度只在这一帧下发。转成 x-codex-* 头并入 respHeaders，
          // 让 handleResponses 既有的 extractCodexUsageHeaders(upstream.headers) 照常写回快照。
          // 该帧先于 response.created 到达，resolve 时 respHeaders 已就绪。
          const snap = extractCodexUsageFromRateLimitsEvent(obj)
          if (snap) {
            for (const [field, header] of Object.entries(USAGE_HEADER_MAP)) {
              if (snap[field] !== null && snap[field] !== undefined) {
                respHeaders[header] = String(snap[field])
              }
            }
          }
          return
        }
        if (t === 'responsesapi.websocket_timing') return
        if (t === 'error') {
          const err = new Error((obj.error && obj.error.message) || 'codex ws upstream error')
          err.upstreamStatus = obj.status || 400
          // 原始状态与错误体给上游健康统计用（过载等错误帧不带 status）
          err.upstreamRawStatus = obj.status || null
          err.upstreamError = obj.error || null
          failOuter(err)
          return
        }
        const sse = frameToSse(obj)
        if (!sse) return
        // 首个可转发帧到达即把 response 对象交给调用方，让它开始消费流
        if (!outerDone) {
          outerDone = true
          resolve({ status: 200, headers: respHeaders, data: stream })
        }
        stream.write(sse)
        if (t === 'response.completed' || t === 'response.incomplete' || t === 'response.failed') {
          terminal = true
          detach()
          stream.end()
        }
      }

      function onClose() {
        if (terminal) return
        failOuter(new Error('codex ws upstream closed before terminal event'))
      }
      function onError(e) {
        if (terminal) return
        failOuter(e)
      }

      ws.on('message', onMessage)
      ws.on('close', onClose)
      ws.on('error', onError)
      arm()

      try {
        ws.send(JSON.stringify(payload))
      } catch (e) {
        failOuter(e)
      }
    })

    touch(entry)
    return outer
  }

  // 同一连接上串行化，避免两个请求的帧互相串扰
  const chained = entry.queue.then(run, run)
  entry.queue = chained.catch(() => {})
  return chained
}

function poolStats() {
  return {
    enabled: isEnabled(),
    connections: pool.size,
    keys: [...pool.keys()]
  }
}

module.exports = { postViaWs, isEnabled, poolStats, UPSTREAM_URL }