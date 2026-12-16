/**
 * Codex Responses WebSocket 透传
 *
 * 上游 `wss://chatgpt.com/backend-api/codex/responses` 与 HTTP 同路径。实测：
 * 一条 WS 上连续发多个 `response.create`，会话历史缓存逐轮单调延伸（~96%）；
 * 走 HTTP 时每次采样独立路由到不同副本，历史缓存只能靠 ~1/9 概率重访（~35-50%）。
 * 因此这里每条客户端连接固定复用一条上游连接，不做连接池打散。
 *
 * 报文逐字透传：真实客户端把 instructions 放在 input[1]、tools 放在 input[0]
 * （responses_lite 形状）。实测把 instructions 改写到顶层会让该段永不缓存，
 * 所以这里不做任何 body 改写。
 *
 * 账号选择延迟到首帧：首帧的 prompt_cache_key 才是稳定的会话键，与 HTTP 路径
 * 的 sessionId 提取口径一致。
 */

const { WebSocketServer, WebSocket } = require('ws')
const logger = require('../../utils/logger')
const config = require('../../../config/config')
const apiKeyService = require('../apiKeyService')
const openaiAccountService = require('../account/openaiAccountService')
const unifiedOpenAIScheduler = require('../scheduler/unifiedOpenAIScheduler')
const ProxyHelper = require('../../utils/proxyHelper')
const codexTurnState = require('../../utils/codexTurnState')
const redis = require('../../models/redis')
const { extractOpenAICacheReadTokens, createRequestDetailMeta } = require('../../utils/requestDetailHelper')
const { extractCodexUsageHeaders } = require('../../utils/codexUsageHeaders')
const {
  updateRateLimitCounters,
  buildRateLimitInfo,
  checkRateLimitExceeded
} = require('../../utils/rateLimitHelper')
const { buildRelayOutboundIdentityHeaders } = require('../../utils/codexClientIdentity')
const codexClientVersion = require('../../utils/codexClientVersion')

const UPSTREAM_URL = 'wss://chatgpt.com/backend-api/codex/responses'
const WS_PATHS = new Set(['/openai/responses', '/openai/v1/responses'])
const MAX_PAYLOAD = 64 * 1024 * 1024
const UPSTREAM_HANDSHAKE_TIMEOUT_MS = 30000
const IDLE_TIMEOUT_MS = 30 * 60 * 1000

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD })

function pathnameOf(req) {
  try {
    return new URL(req.url, 'http://localhost').pathname
  } catch (_) {
    return (req.url || '').split('?')[0]
  }
}

function isWsResponsesPath(req) {
  return WS_PATHS.has(pathnameOf(req))
}

function rejectUpgrade(socket, status, message) {
  const body = JSON.stringify({ error: { message, type: 'invalid_request_error' } })
  const reason = status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : 'Bad Gateway'
  try {
    socket.write(
      `HTTP/1.1 ${status} ${reason}\r\n` +
        'Content-Type: application/json\r\n' +
        `Content-Length: ${Buffer.byteLength(body)}\r\n` +
        'Connection: close\r\n\r\n' +
        body
    )
  } catch (_) {
    // socket 可能已被对端关闭
  }
  socket.destroy()
}

function bearerOf(req) {
  const raw = req.headers.authorization || req.headers.Authorization || ''
  const m = /^Bearer\s+(.+)$/i.exec(String(raw).trim())
  return m ? m[1].trim() : null
}

function sessionKeyOf(headers, body) {
  return (
    headers['session_id'] ||
    headers['x-session-id'] ||
    headers['x-codex-window-id'] ||
    body?.prompt_cache_key ||
    body?.session_id ||
    body?.conversation_id ||
    null
  )
}

function buildUpstreamHeaders(req, accessToken, accountId) {
  const incoming = req.headers || {}
  const headers = {
    authorization: `Bearer ${accessToken}`,
    'chatgpt-account-id': accountId
  }
  for (const key of ['version', 'openai-beta', 'session_id', 'user-agent', 'originator']) {
    if (incoming[key] !== undefined) headers[key] = incoming[key]
  }
  for (const key of Object.keys(incoming)) {
    if (key.startsWith('x-codex-') || key === 'x-client-request-id') {
      headers[key] = incoming[key]
    }
  }
  if (!headers['user-agent'] || !headers.originator) {
    const identity = buildRelayOutboundIdentityHeaders(codexClientVersion.FLOOR_VERSION)
    if (!headers.originator) headers.originator = identity.originator
    if (!headers['user-agent']) headers['user-agent'] = identity['user-agent']
  }
  return headers
}

async function selectAccount(apiKeyData, sessionKey) {
  const sessionHash = sessionKey
    ? require('crypto').createHash('sha256').update(String(sessionKey)).digest('hex')
    : null
  const result = await unifiedOpenAIScheduler.selectAccountForApiKey(
    apiKeyData,
    sessionHash,
    null,
    {}
  )
  if (!result || !result.accountId) {
    const err = new Error('No available OpenAI account found')
    err.statusCode = 402
    throw err
  }
  if (result.accountType === 'openai-responses') {
    const err = new Error('WebSocket passthrough requires a ChatGPT OAuth account')
    err.statusCode = 403
    throw err
  }
  let account = await openaiAccountService.getAccount(result.accountId)
  if (!account || !account.accessToken) {
    const err = new Error(`OpenAI account ${result.accountId} has no valid accessToken`)
    err.statusCode = 403
    throw err
  }
  if (openaiAccountService.isTokenExpired(account)) {
    if (!account.refreshToken) {
      const err = new Error('Token expired and no refresh token available')
      err.statusCode = 403
      throw err
    }
    await openaiAccountService.refreshAccountToken(result.accountId)
    account = await openaiAccountService.getAccount(result.accountId)
  }
  const accessToken = openaiAccountService.decrypt(account.accessToken)
  if (!accessToken) {
    const err = new Error('Failed to decrypt OpenAI accessToken')
    err.statusCode = 403
    throw err
  }
  let proxy = null
  if (account.proxy) {
    try {
      proxy = typeof account.proxy === 'string' ? JSON.parse(account.proxy) : account.proxy
    } catch (_) {
      proxy = null
    }
  }
  return { accessToken, accountId: result.accountId, account, proxy }
}

function turnStateRedis() {
  try {
    return redis.getClientSafe()
  } catch (_) {
    return null
  }
}

/**
 * 处理一条客户端连接：鉴权 → 等首帧选号 → 建上游 WS → 双向逐字透传。
 */
async function handleConnection(clientWs, req) {
  const startedAt = Date.now()
  const apiKeyData = req._apiKeyData
  const accountIdHolder = { id: null }
  let upstream = null
  let pending = []
  let upstreamReady = false
  let closed = false
  let lastModel = null
  let lastServiceTier = null
  let idleTimer = null
  let rateLimitInfo = null
  let sessionHash = null

  const touch = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      logger.info('🔌 Codex WS idle timeout, closing')
      shutdown(1000, 'idle timeout')
    }, IDLE_TIMEOUT_MS)
  }

  const shutdown = (code, reason) => {
    if (closed) return
    closed = true
    if (idleTimer) clearTimeout(idleTimer)
    try {
      if (upstream && upstream.readyState === WebSocket.OPEN) upstream.close(code, reason)
      else if (upstream) upstream.terminate()
    } catch (_) {}
    try {
      if (clientWs.readyState === WebSocket.OPEN) clientWs.close(code, reason)
      else clientWs.terminate()
    } catch (_) {}
  }

  const recordUsage = async (usage, model) => {
    try {
      const totalInput = usage.input_tokens || 0
      const output = usage.output_tokens || 0
      const cacheRead = extractOpenAICacheReadTokens(usage)
      const actualInput = Math.max(0, totalInput - cacheRead)
      const modelToRecord = model || lastModel || 'unknown'
      // 客户端建连时会发一个近乎空的预热帧（实测 input=2/output=0），
      // 计费与限流计数都应跳过，否则污染请求数统计。
      if (output === 0 && totalInput < 64) {
        logger.debug(`🔌 Codex WS prewarm frame skipped (input=${totalInput})`)
        return
      }
      const costs = await apiKeyService.recordUsage(
        apiKeyData.id,
        actualInput,
        output,
        0,
        cacheRead,
        modelToRecord,
        accountIdHolder.id,
        'openai',
        lastServiceTier,
        createRequestDetailMeta(
          { headers: req.headers, method: 'POST', requestId: req._requestId },
          { endpoint: pathnameOf(req), stream: true, statusCode: 200, durationMs: Date.now() - startedAt }
        )
      )
      logger.info(
        `📊 Recorded OpenAI WS usage - Input: ${totalInput}(actual:${actualInput}+cached:${cacheRead}), Output: ${output}, Model: ${modelToRecord}`
      )
      if (rateLimitInfo) {
        try {
          await updateRateLimitCounters(
            rateLimitInfo,
            { inputTokens: actualInput, outputTokens: output, cacheCreateTokens: 0, cacheReadTokens: cacheRead },
            modelToRecord,
            apiKeyData.id,
            'openai',
            costs
          )
          // HTTP 链路由 middleware/auth.js 递增请求计数；WS 没有 Express 中间件，
          // 这里按「每次完成的推理」补一次，口径与 HTTP 的每请求一次对齐。
          if (rateLimitInfo.requestCountKey) {
            await redis.getClient().incr(rateLimitInfo.requestCountKey)
          }
        } catch (error) {
          logger.error(`Codex WS rate limit counter update failed: ${error.message}`)
        }
      }
    } catch (error) {
      logger.error(`Failed to record OpenAI WS usage: ${error.message}`)
    }
  }

  const observeUpstream = async (text) => {
    let d
    try {
      d = JSON.parse(text)
    } catch (_) {
      return
    }
    if (d.type === 'codex.rate_limits') {
      const rl = d.rate_limits || {}
      if (rl.limit_reached && accountIdHolder.id) {
        const reset = rl.primary?.reset_after_seconds || rl.secondary?.reset_after_seconds || null
        logger.warn(`🚫 Codex WS upstream reports limit_reached for account ${accountIdHolder.id}`)
        try {
          await unifiedOpenAIScheduler.markAccountRateLimited(
            accountIdHolder.id,
            'openai',
            sessionHash,
            reset
          )
        } catch (error) {
          logger.error(`Codex WS markAccountRateLimited failed: ${error.message}`)
        }
      }
      return
    }
    if (d.type === 'codex.response.metadata') {
      const h = d.headers || {}
      const ts = codexTurnState.readUpstreamTurnState(h)
      if (ts && accountIdHolder.id) {
        await codexTurnState.rememberTurnStateOwner(turnStateRedis(), ts, accountIdHolder.id)
      }
      const snap = extractCodexUsageHeaders(h)
      if (snap && accountIdHolder.id) {
        try {
          await openaiAccountService.updateCodexUsageSnapshot(accountIdHolder.id, snap)
        } catch (_) {}
      }
      return
    }
    if (d.type === 'response.completed') {
      const resp = d.response || {}
      lastModel = resp.model || lastModel
      if (resp.usage) await recordUsage(resp.usage, resp.model)
    }
  }

  const openUpstream = async (firstBody) => {
    const sessionKey = sessionKeyOf(req.headers, firstBody)
    sessionHash = sessionKey
      ? require('crypto').createHash('sha256').update(String(sessionKey)).digest('hex')
      : null

    rateLimitInfo = await buildRateLimitInfo(apiKeyData)
    const limit = checkRateLimitExceeded(rateLimitInfo)
    if (limit.exceeded) {
      logger.security(`🚦 Codex WS rate limit exceeded for key ${apiKeyData.id}: ${limit.message}`)
      try {
        clientWs.close(1008, limit.message.slice(0, 120))
      } catch (_) {}
      closed = true
      if (idleTimer) clearTimeout(idleTimer)
      return
    }

    const { accessToken, accountId, proxy } = await selectAccount(apiKeyData, sessionKey)
    accountIdHolder.id = accountId
    lastServiceTier = firstBody?.service_tier || null

    const headers = buildUpstreamHeaders(req, accessToken, accountId)
    const incomingTurnState = codexTurnState.readIncomingTurnState(req.headers, firstBody)
    if (incomingTurnState) {
      const decision = await codexTurnState.shouldForwardTurnState(
        turnStateRedis(),
        incomingTurnState,
        accountId
      )
      if (!decision.forward) {
        delete headers[codexTurnState.TURN_STATE_HEADER]
        logger.info(`🔀 Dropped x-codex-turn-state on WS for account ${accountId} (${decision.reason})`)
      }
    }

    const opts = { headers, maxPayload: MAX_PAYLOAD, handshakeTimeout: UPSTREAM_HANDSHAKE_TIMEOUT_MS }
    if (proxy) {
      const agent = ProxyHelper.createProxyAgent(proxy)
      if (agent) opts.agent = agent
    }

    upstream = new WebSocket(UPSTREAM_URL, opts)

    upstream.on('open', () => {
      upstreamReady = true
      logger.info(`🔌 Codex WS upstream connected (account ${accountId}), flushing ${pending.length} queued frame(s)`)
      for (const [data, isBinary] of pending) {
        try {
          upstream.send(data, { binary: isBinary })
        } catch (error) {
          logger.error(`Codex WS flush failed: ${error.message}`)
        }
      }
      pending = []
      touch()
    })

    upstream.on('message', (data, isBinary) => {
      touch()
      if (!isBinary) observeUpstream(data.toString()).catch(() => {})
      if (clientWs.readyState === WebSocket.OPEN) {
        try {
          clientWs.send(data, { binary: isBinary })
        } catch (error) {
          logger.error(`Codex WS downstream send failed: ${error.message}`)
        }
      }
    })

    upstream.on('close', (code, reason) => {
      logger.info(`🔌 Codex WS upstream closed code=${code}`)
      shutdown(code === 1000 ? 1000 : 1011, String(reason || 'upstream closed').slice(0, 120))
    })

    upstream.on('error', (error) => {
      logger.error(`Codex WS upstream error: ${error.message}`)
      if (!upstreamReady) {
        try {
          clientWs.close(1011, 'upstream connect failed')
        } catch (_) {}
        closed = true
        if (idleTimer) clearTimeout(idleTimer)
      } else {
        shutdown(1011, 'upstream error')
      }
    })
  }

  clientWs.on('message', (data, isBinary) => {
    touch()
    if (!upstreamReady) {
      pending.push([data, isBinary])
      if (pending.length === 1) {
        let body = null
        try {
          body = JSON.parse(data.toString())
        } catch (_) {}
        openUpstream(body).catch((error) => {
          logger.error(`Codex WS account/upstream setup failed: ${error.message}`)
          try {
            clientWs.close(1011, String(error.message).slice(0, 120))
          } catch (_) {}
          closed = true
          if (idleTimer) clearTimeout(idleTimer)
        })
      }
      return
    }
    if (!isBinary) {
      try {
        const b = JSON.parse(data.toString())
        if (b.model) lastModel = b.model
        if (b.service_tier) lastServiceTier = b.service_tier
      } catch (_) {}
    }
    if (upstream && upstream.readyState === WebSocket.OPEN) {
      try {
        upstream.send(data, { binary: isBinary })
      } catch (error) {
        logger.error(`Codex WS upstream send failed: ${error.message}`)
      }
    }
  })

  clientWs.on('close', (code) => {
    logger.info(`🔌 Codex WS client closed code=${code}`)
    shutdown(1000, 'client closed')
  })

  clientWs.on('error', (error) => {
    logger.error(`Codex WS client error: ${error.message}`)
    shutdown(1011, 'client error')
  })

  touch()
}

/**
 * HTTP upgrade 入口。返回 true 表示本请求已被接管。
 */
function handleUpgrade(req, socket, head) {
  if (!isWsResponsesPath(req)) return false

  socket.on('error', () => {})

  const key = bearerOf(req)
  if (!key) {
    rejectUpgrade(socket, 401, 'Missing bearer token')
    return true
  }

  apiKeyService
    .validateApiKey(key)
    .then((validation) => {
      if (!validation || !validation.valid) {
        rejectUpgrade(socket, 401, (validation && validation.error) || 'Invalid API key')
        return
      }
      const apiKeyData = validation.keyData
      if (!apiKeyService.hasPermission(apiKeyData?.permissions, 'openai')) {
        rejectUpgrade(socket, 403, 'This API key does not have permission to access OpenAI')
        return
      }
      req._apiKeyData = apiKeyData
      req._requestId = require('crypto').randomBytes(8).toString('hex')
      wss.handleUpgrade(req, socket, head, (clientWs) => {
        handleConnection(clientWs, req).catch((error) => {
          logger.error(`Codex WS handleConnection failed: ${error.message}`)
          try {
            clientWs.close(1011, 'internal error')
          } catch (_) {}
        })
      })
    })
    .catch((error) => {
      logger.error(`Codex WS auth failed: ${error.message}`)
      rejectUpgrade(socket, 401, 'Authentication failed')
    })

  return true
}

module.exports = { handleUpgrade, isWsResponsesPath, UPSTREAM_URL }