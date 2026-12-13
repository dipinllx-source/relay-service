const axios = require('axios')
const https = require('https')
const { v4: uuidv4 } = require('uuid')

const ProxyHelper = require('../utils/proxyHelper')
const logger = require('../utils/logger')
const { buildAntigravityHeaders, buildAntigravityCliHeaders } = require('../utils/googleUpstreamHeaders')
const {
  mapAntigravityUpstreamModel,
  normalizeAntigravityModelInput,
  getAntigravityModelMetadata
} = require('../utils/antigravityModel')
const { cleanJsonSchemaForGemini } = require('../utils/geminiSchemaCleaner')
const { dumpAntigravityUpstreamRequest } = require('../utils/antigravityUpstreamDump')

const keepAliveAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  timeout: 120000,
  maxSockets: 100,
  maxFreeSockets: 10
})

function getAntigravityApiUrl() {
  return process.env.ANTIGRAVITY_API_URL || 'https://daily-cloudcode-pa.sandbox.googleapis.com'
}

function normalizeBaseUrl(url) {
  const str = String(url || '').trim()
  return str.endsWith('/') ? str.slice(0, -1) : str
}

function getAntigravityApiUrlCandidates() {
  const configured = normalizeBaseUrl(getAntigravityApiUrl())
  const daily = 'https://daily-cloudcode-pa.sandbox.googleapis.com'
  const prod = 'https://cloudcode-pa.googleapis.com'

  // 若显式配置了自定义 base url，则只使用该地址（不做 fallback，避免意外路由到别的环境）。
  if (process.env.ANTIGRAVITY_API_URL) {
    return [configured]
  }

  // 默认行为：优先 daily（与旧逻辑一致），失败时再尝试 prod（对齐 CLIProxyAPI）。
  if (configured === normalizeBaseUrl(daily)) {
    return [configured, prod]
  }
  if (configured === normalizeBaseUrl(prod)) {
    return [configured, daily]
  }

  return [configured, prod, daily].filter(Boolean)
}

// 与 sub2api 对齐：只发 Content-Type / Authorization / User-Agent（antigravity/hub/<ver> windows/amd64）。
// 调用方仍会传 baseUrl，Host 由 Node 按 URL 自动生成，无需显式设置。
function getAntigravityHeaders(accessToken) {
  return buildAntigravityHeaders(accessToken)
}

function generateAntigravityProjectId() {
  return `ag-${uuidv4().replace(/-/g, '').slice(0, 16)}`
}

function generateAntigravitySessionId() {
  return `sess-${uuidv4()}`
}

function resolveAntigravityProjectId(projectId, requestData) {
  const candidate = projectId || requestData?.project || requestData?.projectId || null
  return candidate || generateAntigravityProjectId()
}

function resolveAntigravitySessionId(sessionId, requestData) {
  const candidate =
    sessionId || requestData?.request?.sessionId || requestData?.request?.session_id || null
  return candidate || generateAntigravitySessionId()
}

function buildAntigravityEnvelope({ requestData, projectId, sessionId, userPromptId }) {
  const thinkingConfig = requestData?.request?.generationConfig?.thinkingConfig
  const model = mapAntigravityUpstreamModel(
    requestData?.model,
    thinkingConfig?.thinkingLevel || thinkingConfig?.thinking_level
  )
  const resolvedProjectId = resolveAntigravityProjectId(projectId, requestData)
  const resolvedSessionId = resolveAntigravitySessionId(sessionId, requestData)
  const requestPayload = {
    ...(requestData?.request || {})
  }

  if (requestPayload.session_id !== undefined) {
    delete requestPayload.session_id
  }
  requestPayload.sessionId = resolvedSessionId

  const envelope = {
    project: resolvedProjectId,
    requestId: `req-${uuidv4()}`,
    model,
    userAgent: 'antigravity',
    request: {
      ...requestPayload
    }
  }

  if (userPromptId) {
    envelope.user_prompt_id = userPromptId
    envelope.userPromptId = userPromptId
  }

  normalizeAntigravityEnvelope(envelope)
  return { model, envelope }
}

function normalizeAntigravityThinking(model, requestPayload) {
  if (!requestPayload || typeof requestPayload !== 'object') {
    return
  }

  const { generationConfig } = requestPayload
  if (!generationConfig || typeof generationConfig !== 'object') {
    return
  }
  const { thinkingConfig } = generationConfig
  if (!thinkingConfig || typeof thinkingConfig !== 'object') {
    return
  }

  const normalizedModel = normalizeAntigravityModelInput(model)
  if (thinkingConfig.thinkingLevel && !normalizedModel.startsWith('gemini-3-')) {
    delete thinkingConfig.thinkingLevel
  }

  const metadata = getAntigravityModelMetadata(normalizedModel)
  if (metadata && !metadata.thinking) {
    delete generationConfig.thinkingConfig
    return
  }
  if (!metadata || !metadata.thinking) {
    return
  }

  const budgetRaw = Number(thinkingConfig.thinkingBudget)
  if (!Number.isFinite(budgetRaw)) {
    return
  }
  let budget = Math.trunc(budgetRaw)

  const minBudget = Number.isFinite(metadata.thinking.min) ? metadata.thinking.min : null
  const maxBudget = Number.isFinite(metadata.thinking.max) ? metadata.thinking.max : null

  if (maxBudget !== null && budget > maxBudget) {
    budget = maxBudget
  }

  let effectiveMax = Number.isFinite(generationConfig.maxOutputTokens)
    ? generationConfig.maxOutputTokens
    : null
  let setDefaultMax = false
  if (!effectiveMax && metadata.maxCompletionTokens) {
    effectiveMax = metadata.maxCompletionTokens
    setDefaultMax = true
  }

  if (effectiveMax && budget >= effectiveMax) {
    budget = Math.max(0, effectiveMax - 1)
  }

  if (minBudget !== null && budget >= 0 && budget < minBudget) {
    delete generationConfig.thinkingConfig
    return
  }

  thinkingConfig.thinkingBudget = budget
  if (setDefaultMax) {
    generationConfig.maxOutputTokens = effectiveMax
  }
}

function normalizeAntigravityEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object') {
    return
  }
  const model = String(envelope.model || '')
  const requestPayload = envelope.request
  if (!requestPayload || typeof requestPayload !== 'object') {
    return
  }

  if (requestPayload.safetySettings !== undefined) {
    delete requestPayload.safetySettings
  }

  // 对齐 CLIProxyAPI：有 tools 时默认启用 VALIDATED（除非显式 NONE）
  if (Array.isArray(requestPayload.tools) && requestPayload.tools.length > 0) {
    const existing = requestPayload?.toolConfig?.functionCallingConfig || null
    if (existing?.mode !== 'NONE') {
      const nextCfg = { ...(existing || {}), mode: 'VALIDATED' }
      requestPayload.toolConfig = { functionCallingConfig: nextCfg }
    }
  }

  // 对齐 CLIProxyAPI：非 Claude 模型移除 maxOutputTokens（Antigravity 环境不稳定）
  normalizeAntigravityThinking(model, requestPayload)
  if (!model.includes('claude')) {
    if (requestPayload.generationConfig && typeof requestPayload.generationConfig === 'object') {
      delete requestPayload.generationConfig.maxOutputTokens
    }
    return
  }

  // Claude 模型：parametersJsonSchema -> parameters + schema 清洗（避免 $schema / additionalProperties 等触发 400）
  if (!Array.isArray(requestPayload.tools)) {
    return
  }

  for (const tool of requestPayload.tools) {
    if (!tool || typeof tool !== 'object') {
      continue
    }
    const decls = Array.isArray(tool.functionDeclarations)
      ? tool.functionDeclarations
      : Array.isArray(tool.function_declarations)
        ? tool.function_declarations
        : null

    if (!decls) {
      continue
    }

    for (const decl of decls) {
      if (!decl || typeof decl !== 'object') {
        continue
      }
      let schema =
        decl.parametersJsonSchema !== undefined ? decl.parametersJsonSchema : decl.parameters
      if (typeof schema === 'string' && schema) {
        try {
          schema = JSON.parse(schema)
        } catch (_) {
          schema = null
        }
      }

      decl.parameters = cleanJsonSchemaForGemini(schema)
      delete decl.parametersJsonSchema
    }
  }
}

// loadCodeAssist 返回的 cloudaicompanionProject 才是上游许可认可的项目
// （consumer 档为 aicode-consumers）。本地工作区项目(default-cli-project)与伪造 ag- 均无许可 → #3501。
// 同时记录 currentTier：consumer(free-tier) 必须走 agy cli profile（cli UA + requestType=agent
// + 非 sandbox daily + 流式传输），hub profile 在该档下会 404/429（抓包证实）。
// 按 token 缓存 30 分钟，避免每请求都打 loadCodeAssist。
const companionProfileCache = new Map()
async function fetchCompanionProfile(accessToken, proxyConfig = null) {
  const key = String(accessToken || '').slice(-16)
  const hit = companionProfileCache.get(key)
  if (hit && Date.now() - hit.ts < 30 * 60 * 1000) {
    return hit.profile
  }
  const agent = ProxyHelper.createProxyAgent(proxyConfig)
  const config = {
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      'User-Agent': buildAntigravityHeaders(accessToken)['User-Agent']
    },
    timeout: 15000
  }
  if (agent) {
    config.httpAgent = agent
    config.httpsAgent = agent
    config.proxy = false
  }
  for (const host of ['daily-cloudcode-pa.googleapis.com', 'cloudcode-pa.googleapis.com']) {
    try {
      const res = await axios.post(
        `https://${host}/v1internal:loadCodeAssist`,
        { metadata: { ideType: 'ANTIGRAVITY' } },
        config
      )
      const project = res.data && res.data.cloudaicompanionProject
      if (project) {
        const tierId = String((res.data.currentTier && res.data.currentTier.id) || '')
        const profile = { project, consumer: tierId === 'free-tier' }
        companionProfileCache.set(key, { profile, ts: Date.now() })
        return profile
      }
    } catch (error) {
      logger.warn(`⚠️ loadCodeAssist(${host}) 获取 companion project 失败: ${error.message}`)
    }
  }
  return null
}

const ANTIGRAVITY_DAILY_HOST = 'https://daily-cloudcode-pa.googleapis.com'
const ANTIGRAVITY_SANDBOX_HOST = 'https://daily-cloudcode-pa.sandbox.googleapis.com'
const ANTIGRAVITY_PROD_HOST = 'https://cloudcode-pa.googleapis.com'

// consumer 档的传输 profile：cli UA + 非 sandbox daily 优先 + 仅流式接口可用。
function resolveAntigravityTransport(accessToken, profile, proxyConfig = null) {
  const consumer = !!(profile && profile.consumer)
  const headers = consumer ? buildAntigravityCliHeaders(accessToken) : buildAntigravityHeaders(accessToken)
  let endpoints
  if (process.env.ANTIGRAVITY_API_URL) {
    endpoints = [normalizeBaseUrl(process.env.ANTIGRAVITY_API_URL)]
  } else if (consumer) {
    // consumer 档的 companion project 只在非 sandbox daily 有许可/配额；
    // prod 实测 429、sandbox 404/超时，跨域 fallback 只会放大限流并掩蔽真因。
    endpoints = [ANTIGRAVITY_DAILY_HOST]
  } else {
    endpoints = getAntigravityApiUrlCandidates()
  }
  return { consumer, headers, endpoints }
}

// 把 SSE 分片重组为非流式 generateContent 响应形状（{response:{candidates,usageMetadata,...}}），
// 供 stream=false 的调用方透明使用（consumer 档上游只暴露流式接口）。
function mergeAntigravityStreamChunks(chunks) {
  const candidates = []
  let usageMetadata = null
  let modelVersion = null
  for (const chunk of chunks) {
    const r = chunk && chunk.response ? chunk.response : chunk
    if (!r || typeof r !== 'object') {
      continue
    }
    if (r.usageMetadata) {
      usageMetadata = r.usageMetadata
    }
    if (r.modelVersion) {
      modelVersion = r.modelVersion
    }
    for (const c of r.candidates || []) {
      const idx = Number.isInteger(c.index) ? c.index : 0
      let target = candidates[idx]
      if (!target) {
        target = candidates[idx] = { index: idx, content: { role: 'model', parts: [] } }
      }
      if (c.finishReason) {
        target.finishReason = c.finishReason
      }
      if (c.safetyRatings) {
        target.safetyRatings = c.safetyRatings
      }
      if (c.content && c.content.role) {
        target.content.role = c.content.role
      }
      for (const p of (c.content && c.content.parts) || []) {
        const parts = target.content.parts
        const last = parts[parts.length - 1]
        if (typeof p.text === 'string' && !p.functionCall && !p.functionResponse) {
          const sameKind = last && typeof last.text === 'string' && !!last.thought === !!p.thought
          if (sameKind) {
            last.text += p.text
          } else {
            parts.push({ ...p })
          }
        } else {
          parts.push(p)
        }
      }
    }
  }
  const response = { candidates: candidates.filter(Boolean) }
  if (usageMetadata) {
    response.usageMetadata = usageMetadata
  }
  if (modelVersion) {
    response.modelVersion = modelVersion
  }
  return { response }
}

// 请求侧摘要（不含凭据）：用于与离线探针信封逐字段比对
function summarizeAntigravityEnvelope(envelope, accessToken, headers) {
  const req = (envelope && envelope.request) || {}
  return {
    ua: headers && headers['User-Agent'],
    tokenPrefix: String(accessToken || '').slice(0, 12),
    model: envelope && envelope.model,
    project: envelope && envelope.project,
    requestType: envelope && envelope.requestType,
    sessionId: req.sessionId,
    hasUserPromptId: !!(envelope && (envelope.userPromptId || envelope.user_prompt_id)),
    systemLen:
      req.systemInstruction && req.systemInstruction.parts
        ? (req.systemInstruction.parts[0] || {}).text?.length || 0
        : 0,
    contents: (req.contents || []).map((c) => ({
      role: c.role,
      lens: (c.parts || []).map((p) => (p.text || '').length)
    })),
    generationConfig: req.generationConfig || null,
    toolsCount: Array.isArray(req.tools) ? req.tools.length : 0
  }
}

// 上游错误响应体脱敏摘要（stream/buffer/object 均安全），用于定位 429/403 等真因
function upstreamErrorBodySnippet(error, limit = 600) {
  const data = error?.response?.data
  if (data === null || data === undefined) {
    return ''
  }
  if (typeof data === 'string') {
    return data.slice(0, limit)
  }
  if (Buffer.isBuffer(data)) {
    return data.toString('utf8').slice(0, limit)
  }
  if (typeof data === 'object' && typeof data.pipe === 'function') {
    return '[stream]'
  }
  try {
    return JSON.stringify(data).slice(0, limit)
  } catch (e) {
    return '[unserializable]'
  }
}

function parseAntigravitySseChunks(text) {
  const chunks = []
  for (const block of String(text).split('\n\n')) {
    for (const raw of block.split('\n')) {
      const line = raw.replace(/\r$/, '')
      if (!line.startsWith('data:')) {
        continue
      }
      try {
        chunks.push(JSON.parse(line.slice(5).trim()))
      } catch (e) {
        // 忽略非 JSON 数据行
      }
    }
  }
  return chunks
}

function bufferAntigravityStream(response, { signal = null, timeoutMs = 600000 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let settled = false
    const finish = (fn, arg) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      if (signal) {
        signal.removeEventListener('abort', onAbort)
      }
      fn(arg)
    }
    const onAbort = () => finish(reject, new Error('Antigravity stream aborted'))
    const timer = setTimeout(() => finish(reject, new Error('Antigravity stream buffer timeout')), timeoutMs)
    if (signal) {
      if (signal.aborted) {
        finish(reject, new Error('Antigravity stream aborted'))
        return
      }
      signal.addEventListener('abort', onAbort)
    }
    const settleFromBuffer = () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const merged = mergeAntigravityStreamChunks(parseAntigravitySseChunks(text))
      try {
        response.data.destroy()
      } catch (e) {
        // 忽略销毁错误
      }
      finish(resolve, merged)
    }
    response.data.on('data', (c) => {
      chunks.push(c)
      // 上游 SSE 发完终片后不一定关闭连接：见到非空 finishReason 立即收尾，避免挂到超时。
      const text = c.toString('utf8')
      if (/"finishReason"\s*:\s*"(?!null)/.test(text)) {
        settleFromBuffer()
      }
    })
    response.data.on('error', (e) => finish(reject, e))
    response.data.on('end', settleFromBuffer)
  })
}

async function request({
  accessToken,
  proxyConfig = null,
  requestData,
  projectId = null,
  sessionId = null,
  userPromptId = null,
  stream = false,
  signal = null,
  params = null,
  timeoutMs = null
}) {
  // 上游许可按 companion project 判定：优先用 loadCodeAssist 返回值，
  // 获取失败才回退调用方传入的 projectId（配置值 / 临时值 / 伪造 ag-）。
  const companionProfile = await fetchCompanionProfile(accessToken, proxyConfig)
  const effectiveProjectId = (companionProfile && companionProfile.project) || projectId
  const { model, envelope } = buildAntigravityEnvelope({
    requestData,
    projectId: effectiveProjectId,
    sessionId,
    userPromptId
  })

  const { consumer, headers: transportHeaders, endpoints: transportEndpoints } =
    resolveAntigravityTransport(accessToken, companionProfile, proxyConfig)
  // consumer 档上游信封带 requestType=agent（抓包对齐 agy CLI）。
  if (consumer) {
    envelope.requestType = 'agent'
  }

  const proxyAgent = ProxyHelper.createProxyAgent(proxyConfig)
  let endpoints = transportEndpoints

  // Claude 模型在 sandbox(daily) 环境下对 tool_use/tool_result 的兼容性不稳定，优先走 prod。
  // 保持可配置优先：若用户显式设置了 ANTIGRAVITY_API_URL，则不改变顺序。
  // consumer 档顺序已由 resolveAntigravityTransport 固定（非 sandbox daily 优先），不再重排。
  if (!consumer && !process.env.ANTIGRAVITY_API_URL && String(model).includes('claude')) {
    const prodHost = 'cloudcode-pa.googleapis.com'
    const dailyHost = 'daily-cloudcode-pa.sandbox.googleapis.com'
    const ordered = []
    for (const u of endpoints) {
      if (String(u).includes(prodHost)) {
        ordered.push(u)
      }
    }
    for (const u of endpoints) {
      if (!String(u).includes(prodHost)) {
        ordered.push(u)
      }
    }
    // 去重并保持 prod -> daily 的稳定顺序
    endpoints = Array.from(new Set(ordered)).sort((a, b) => {
      const av = String(a)
      const bv = String(b)
      const aScore = av.includes(prodHost) ? 0 : av.includes(dailyHost) ? 1 : 2
      const bScore = bv.includes(prodHost) ? 0 : bv.includes(dailyHost) ? 1 : 2
      return aScore - bScore
    })
  }

  const isRetryable = (error) => {
    // 处理网络层面的连接重置或超时（常见于长请求被中间节点切断）
    if (error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT') {
      return true
    }

    const status = error?.response?.status
    if (status === 429) {
      return true
    }

    // 400/404 的 “model unavailable / not found” 在不同环境间可能表现不同，允许 fallback。
    if (status === 400 || status === 404) {
      const data = error?.response?.data
      const safeToString = (value) => {
        if (typeof value === 'string') {
          return value
        }
        if (value === null || value === undefined) {
          return ''
        }
        // axios responseType=stream 时，data 可能是 stream（存在循环引用），不能 JSON.stringify
        if (typeof value === 'object' && typeof value.pipe === 'function') {
          return ''
        }
        if (Buffer.isBuffer(value)) {
          try {
            return value.toString('utf8')
          } catch (_) {
            return ''
          }
        }
        if (typeof value === 'object') {
          try {
            return JSON.stringify(value)
          } catch (_) {
            return ''
          }
        }
        return String(value)
      }

      const text = safeToString(data)
      const msg = (text || '').toLowerCase()
      return (
        msg.includes('requested model is currently unavailable') ||
        msg.includes('tool_use') ||
        msg.includes('tool_result') ||
        msg.includes('requested entity was not found') ||
        msg.includes('not found')
      )
    }

    return false
  }

  let lastError = null
  let retriedAfterDelay = false

  const attemptRequest = async () => {
    for (let index = 0; index < endpoints.length; index += 1) {
      const baseUrl = endpoints[index]
      // consumer 档上游只暴露流式接口：非流式调用也走 SSE，再重组为非流式响应形状。
      const useSse = stream || consumer
      const url = `${baseUrl}/v1internal:${useSse ? 'streamGenerateContent' : 'generateContent'}`
      const effectiveParams = useSse ? { ...(params || {}), alt: 'sse' } : params

      const axiosConfig = {
        url,
        method: 'POST',
        ...(effectiveParams ? { params: effectiveParams } : {}),
        headers: transportHeaders,
        data: envelope,
        // 内部重组的非流式调用保留 headers 超时；真流式调用由调用方控制生命周期。
        timeout: stream ? 0 : timeoutMs || 600000,
        ...(useSse ? { responseType: 'stream' } : {})
      }

      if (proxyAgent) {
        axiosConfig.httpsAgent = proxyAgent
        axiosConfig.proxy = false
        if (index === 0) {
          logger.info(
            `🌐 Using proxy for Antigravity ${useSse ? 'streamGenerateContent' : 'generateContent'}: ${ProxyHelper.getProxyDescription(proxyConfig)}`
          )
        }
      } else {
        axiosConfig.httpsAgent = keepAliveAgent
      }

      if (signal) {
        axiosConfig.signal = signal
      }

      try {
        dumpAntigravityUpstreamRequest({
          requestId: envelope.requestId,
          model,
          stream,
          url,
          baseUrl,
          params: axiosConfig.params || null,
          headers: axiosConfig.headers,
          envelope
        }).catch(() => {})
        const response = await axios(axiosConfig)
        if (!stream && useSse) {
          const data = await bufferAntigravityStream(response, { signal, timeoutMs: timeoutMs || 600000 })
          return { model, response: { status: response.status, headers: response.headers, data } }
        }
        return { model, response }
      } catch (error) {
        lastError = error
        const status = error?.response?.status || null
        const errData = error?.response?.data
        if (errData && typeof errData.pipe === 'function') {
          // 流式错误体需异步读完才能落日志（不阻塞请求路径）
          let buf = ''
          errData.on('data', (c) => {
            buf += c.toString()
          })
          errData.on('end', () => {
            logger.warn('⚠️ Antigravity upstream error body', {
              status,
              url,
              body: buf.slice(0, 600),
              req: summarizeAntigravityEnvelope(envelope, accessToken, transportHeaders)
            })
          })
          errData.on('error', () => {})
        } else {
          logger.warn('⚠️ Antigravity upstream error body', {
            status,
            url,
            body: upstreamErrorBodySnippet(error),
            req: summarizeAntigravityEnvelope(envelope, accessToken, transportHeaders)
          })
        }

        const hasNext = index + 1 < endpoints.length
        // consumer 的 429 是账号/会话级限流，跨域重试无意义且放大请求量
        if (hasNext && isRetryable(error) && !(consumer && status === 429)) {
          logger.warn('⚠️ Antigravity upstream error, retrying with fallback baseUrl', {
            status,
            from: baseUrl,
            to: endpoints[index + 1],
            model
          })
          continue
        }
        throw error
      }
    }

    throw lastError || new Error('Antigravity request failed')
  }

  try {
    return await attemptRequest()
  } catch (error) {
    // 如果是 429 RESOURCE_EXHAUSTED 且尚未重试过，等待 2 秒后重试一次
    const status = error?.response?.status
    if (status === 429 && !retriedAfterDelay && !signal?.aborted) {
      const data = error?.response?.data

      // 安全地将 data 转为字符串，避免 stream 对象导致循环引用崩溃
      const safeDataToString = (value) => {
        if (typeof value === 'string') {
          return value
        }
        if (value === null || value === undefined) {
          return ''
        }
        // stream 对象存在循环引用，不能 JSON.stringify
        if (typeof value === 'object' && typeof value.pipe === 'function') {
          return ''
        }
        if (Buffer.isBuffer(value)) {
          try {
            return value.toString('utf8')
          } catch (_) {
            return ''
          }
        }
        if (typeof value === 'object') {
          try {
            return JSON.stringify(value)
          } catch (_) {
            return ''
          }
        }
        return String(value)
      }

      const msg = safeDataToString(data)
      if (
        msg.toLowerCase().includes('resource_exhausted') ||
        msg.toLowerCase().includes('no capacity')
      ) {
        retriedAfterDelay = true
        logger.warn('⏳ Antigravity 429 RESOURCE_EXHAUSTED, waiting 2s before retry', { model })
        await new Promise((resolve) => setTimeout(resolve, 2000))
        return await attemptRequest()
      }
    }
    throw error
  }
}

async function fetchAvailableModels({ accessToken, proxyConfig = null, timeoutMs = 30000 }) {
  const proxyAgent = ProxyHelper.createProxyAgent(proxyConfig)
  const profile = await fetchCompanionProfile(accessToken, proxyConfig)
  const { headers: transportHeaders, endpoints } = resolveAntigravityTransport(
    accessToken,
    profile,
    proxyConfig
  )

  let lastError = null
  for (let index = 0; index < endpoints.length; index += 1) {
    const baseUrl = endpoints[index]
    const url = `${baseUrl}/v1internal:fetchAvailableModels`

    const axiosConfig = {
      url,
      method: 'POST',
      headers: transportHeaders,
      data: profile && profile.project ? { project: profile.project } : {},
      timeout: timeoutMs
    }

    if (proxyAgent) {
      axiosConfig.httpsAgent = proxyAgent
      axiosConfig.proxy = false
      if (index === 0) {
        logger.info(
          `🌐 Using proxy for Antigravity fetchAvailableModels: ${ProxyHelper.getProxyDescription(proxyConfig)}`
        )
      }
    } else {
      axiosConfig.httpsAgent = keepAliveAgent
    }

    try {
      const response = await axios(axiosConfig)
      return response.data
    } catch (error) {
      lastError = error
      const status = error?.response?.status
      const hasNext = index + 1 < endpoints.length
      if (hasNext && (status === 429 || status === 404)) {
        continue
      }
      throw error
    }
  }

  throw lastError || new Error('Antigravity fetchAvailableModels failed')
}

// 订阅用量窗口（5h / 周限）：agy CLI 用它展示配额进度。
// 响应形状：{ description, groups: [{ displayName, description, buckets: [
//   { bucketId, displayName, window: '5h' | 'weekly', resetTime, remainingFraction, description } ] }] }
async function retrieveUserQuotaSummary({ accessToken, proxyConfig = null, timeoutMs = 20000 }) {
  const proxyAgent = ProxyHelper.createProxyAgent(proxyConfig)
  const profile = await fetchCompanionProfile(accessToken, proxyConfig)
  const { headers: transportHeaders, endpoints } = resolveAntigravityTransport(
    accessToken,
    profile,
    proxyConfig
  )

  let lastError = null
  for (let index = 0; index < endpoints.length; index += 1) {
    const baseUrl = endpoints[index]
    const url = `${baseUrl}/v1internal:retrieveUserQuotaSummary`

    const axiosConfig = {
      url,
      method: 'POST',
      headers: transportHeaders,
      data: profile && profile.project ? { project: profile.project } : {},
      timeout: timeoutMs
    }

    if (proxyAgent) {
      axiosConfig.httpsAgent = proxyAgent
      axiosConfig.proxy = false
      if (index === 0) {
        logger.info(
          `🌐 Using proxy for Antigravity retrieveUserQuotaSummary: ${ProxyHelper.getProxyDescription(proxyConfig)}`
        )
      }
    } else {
      axiosConfig.httpsAgent = keepAliveAgent
    }

    try {
      const response = await axios(axiosConfig)
      return response.data
    } catch (error) {
      lastError = error
      const status = error?.response?.status
      const hasNext = index + 1 < endpoints.length
      if (hasNext && (status === 429 || status === 404)) {
        continue
      }
      throw error
    }
  }

  throw lastError || new Error('Antigravity retrieveUserQuotaSummary failed')
}

async function countTokens({
  accessToken,
  proxyConfig = null,
  contents,
  model,
  timeoutMs = 30000
}) {
  const upstreamModel = mapAntigravityUpstreamModel(model)

  const proxyAgent = ProxyHelper.createProxyAgent(proxyConfig)
  const profile = await fetchCompanionProfile(accessToken, proxyConfig)
  const { headers: transportHeaders, endpoints } = resolveAntigravityTransport(
    accessToken,
    profile,
    proxyConfig
  )

  let lastError = null
  for (let index = 0; index < endpoints.length; index += 1) {
    const baseUrl = endpoints[index]
    const url = `${baseUrl}/v1internal:countTokens`
    const axiosConfig = {
      url,
      method: 'POST',
      headers: transportHeaders,
      data: {
        ...(profile && profile.project ? { project: profile.project } : {}),
        request: {
          model: `models/${upstreamModel}`,
          contents
        }
      },
      timeout: timeoutMs
    }

    if (proxyAgent) {
      axiosConfig.httpsAgent = proxyAgent
      axiosConfig.proxy = false
      if (index === 0) {
        logger.info(
          `🌐 Using proxy for Antigravity countTokens: ${ProxyHelper.getProxyDescription(proxyConfig)}`
        )
      }
    } else {
      axiosConfig.httpsAgent = keepAliveAgent
    }

    try {
      const response = await axios(axiosConfig)
      return response.data
    } catch (error) {
      lastError = error
      const status = error?.response?.status
      const hasNext = index + 1 < endpoints.length
      if (hasNext && (status === 429 || status === 404)) {
        continue
      }
      throw error
    }
  }

  throw lastError || new Error('Antigravity countTokens failed')
}

module.exports = {
  getAntigravityApiUrl,
  getAntigravityApiUrlCandidates,
  getAntigravityHeaders,
  buildAntigravityEnvelope,
  resolveAntigravityTransport,
  mergeAntigravityStreamChunks,
  parseAntigravitySseChunks,
  request,
  fetchAvailableModels,
  retrieveUserQuotaSummary,
  countTokens
}
