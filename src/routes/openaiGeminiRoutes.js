const express = require('express')
const router = express.Router()
const logger = require('../utils/logger')
const { authenticateApiKey } = require('../middleware/auth')
const geminiAccountService = require('../services/account/geminiAccountService')
const agyCredentialsService = require('../services/agyCredentialsService')
const unifiedGeminiScheduler = require('../services/scheduler/unifiedGeminiScheduler')
const { getAvailableModels } = require('../services/relay/geminiRelayService')
const crypto = require('crypto')
const apiKeyService = require('../services/apiKeyService')
const { createRequestDetailMeta } = require('../utils/requestDetailHelper')
const { sanitizeGeminiSystemInstruction } = require('../utils/geminiSystemSanitizer')
const { resolveGeminiUsageTokens } = require('../utils/geminiUsage')
const {
  mapGeminiFinishReason,
  convertOpenAIToolsToGemini,
  collectToolCallNames,
  openaiAssistantToGeminiParts,
  openaiToolMessageToGeminiPart,
  createToolCallState,
  geminiPartsToOpenaiDelta,
  geminiPartsToOpenaiMessage
} = require('../utils/geminiOpenaiTools')

// 生成会话哈希
function generateSessionHash(req) {
  const authSource =
    req.headers['authorization'] || req.headers['x-api-key'] || req.headers['x-goog-api-key']

  const sessionData = [req.headers['user-agent'], req.ip, authSource?.substring(0, 20)]
    .filter(Boolean)
    .join(':')

  return crypto.createHash('sha256').update(sessionData).digest('hex')
}

function ensureAntigravityProjectId(account) {
  if (account.projectId) {
    return account.projectId
  }
  // 优先复用 agy 在该 HOME 下 onboard 的真实项目（伪造 ag- 项目无许可 → #3501）
  const agyProject = agyCredentialsService.getAgyProjectId(account)
  if (agyProject) {
    return agyProject
  }
  if (account.tempProjectId) {
    return account.tempProjectId
  }
  return `ag-${crypto.randomBytes(8).toString('hex')}`
}

// 检查 API Key 权限
function checkPermissions(apiKeyData, requiredPermission = 'gemini') {
  return apiKeyService.hasPermission(apiKeyData?.permissions, requiredPermission)
}

// 转换 OpenAI 消息格式到 Gemini 格式
function convertMessagesToGemini(messages) {
  const contents = []
  let systemInstruction = ''

  // 辅助函数：提取文本内容
  function extractTextContent(content) {
    // 处理 null 或 undefined
    if (content === null || content === undefined) {
      return ''
    }

    // 处理字符串
    if (typeof content === 'string') {
      return content
    }

    // 处理数组格式的内容
    if (Array.isArray(content)) {
      return content
        .map((item) => {
          if (item === null || item === undefined) {
            return ''
          }
          if (typeof item === 'string') {
            return item
          }
          if (typeof item === 'object') {
            // 处理 {type: 'text', text: '...'} 格式
            if (item.type === 'text' && item.text) {
              return item.text
            }
            // 处理 {text: '...'} 格式
            if (item.text) {
              return item.text
            }
            // 处理嵌套的对象或数组
            if (item.content) {
              return extractTextContent(item.content)
            }
          }
          return ''
        })
        .join('')
    }

    // 处理对象格式的内容
    if (typeof content === 'object') {
      // 处理 {text: '...'} 格式
      if (content.text) {
        return content.text
      }
      // 处理 {content: '...'} 格式
      if (content.content) {
        return extractTextContent(content.content)
      }
      // 处理 {parts: [{text: '...'}]} 格式
      if (content.parts && Array.isArray(content.parts)) {
        return content.parts
          .map((part) => {
            if (part && part.text) {
              return part.text
            }
            return ''
          })
          .join('')
      }
    }

    // 最后的后备选项：只有在内容确实不为空且有意义时才转换为字符串
    if (
      content !== undefined &&
      content !== null &&
      content !== '' &&
      typeof content !== 'object'
    ) {
      return String(content)
    }

    return ''
  }

  const nameById = collectToolCallNames(messages)

  for (const message of messages) {
    const textContent = extractTextContent(message.content)

    if (message.role === 'system') {
      systemInstruction += (systemInstruction ? '\n\n' : '') + textContent
    } else if (message.role === 'user') {
      contents.push({
        role: 'user',
        parts: [{ text: textContent }]
      })
    } else if (message.role === 'assistant') {
      contents.push({
        role: 'model',
        parts: openaiAssistantToGeminiParts(message, extractTextContent)
      })
    } else if (message.role === 'tool') {
      const part = openaiToolMessageToGeminiPart(message, nameById)
      if (part) {
        const last = contents[contents.length - 1]
        if (last && last.role === 'user') {
          last.parts.push(part)
        } else {
          contents.push({ role: 'user', parts: [part] })
        }
      } else {
        contents.push({ role: 'user', parts: [{ text: textContent }] })
      }
    }
  }

  return { contents, systemInstruction }
}

// 转换 Gemini 响应到 OpenAI 格式
function convertGeminiResponseToOpenAI(geminiResponse, model, stream = false) {
  if (stream) {
    // 处理流式响应 - 原样返回 SSE 数据
    return geminiResponse
  } else {
    // 非流式响应转换
    // 处理嵌套的 response 结构
    const actualResponse = geminiResponse.response || geminiResponse

    if (actualResponse.candidates && actualResponse.candidates.length > 0) {
      const candidate = actualResponse.candidates[0]
      const message = geminiPartsToOpenaiMessage(candidate.content?.parts || [])
      const finishReason = mapGeminiFinishReason(candidate.finishReason) || 'stop'

      // 计算 token 使用量
      const usage = actualResponse.usageMetadata || {
        promptTokenCount: 0,
        candidatesTokenCount: 0,
        totalTokenCount: 0
      }
      const usageTokens = resolveGeminiUsageTokens(usage)

      return {
        id: `chatcmpl-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [
          {
            index: 0,
            message,
            finish_reason: finishReason
          }
        ],
        usage: {
          prompt_tokens: usageTokens.promptTokens,
          completion_tokens: usageTokens.outputTokens,
          total_tokens: usageTokens.totalTokens,
          // 命中上游隐式缓存时透出缓存命中量（OpenAI 口径：prompt_tokens 含缓存部分）
          prompt_tokens_details: { cached_tokens: usageTokens.cachedTokens }
        }
      }
    } else {
      throw new Error('No response from Gemini')
    }
  }
}

// OpenAI 兼容的聊天完成端点
router.post('/v1/chat/completions', authenticateApiKey, async (req, res) => {
  const startTime = Date.now()
  let abortController = null
  let account = null // Declare account outside try block for error handling
  let accountSelection = null // Declare accountSelection for error handling
  let sessionHash = null // Declare sessionHash for error handling

  try {
    const apiKeyData = req.apiKey

    // 检查权限
    if (!checkPermissions(apiKeyData, 'gemini')) {
      return res.status(403).json({
        error: {
          message: 'This API key does not have permission to access Gemini',
          type: 'permission_denied',
          code: 'permission_denied'
        }
      })
    }
    // 处理请求体结构 - 支持多种格式
    let requestBody = req.body

    // 如果请求体被包装在 body 字段中，解包它
    if (req.body.body && typeof req.body.body === 'object') {
      requestBody = req.body.body
    }

    // 从 URL 路径中提取模型信息（如果存在）
    let urlModel = null
    const urlPath = req.body?.config?.url || req.originalUrl || req.url
    const modelMatch = urlPath.match(/\/([^/]+):(?:stream)?[Gg]enerateContent/)
    if (modelMatch) {
      urlModel = modelMatch[1]
      logger.debug(`Extracted model from URL: ${urlModel}`)
    }

    // 提取请求参数
    const {
      messages: requestMessages,
      contents: requestContents,
      model: bodyModel = 'gemini-2.0-flash-exp',
      temperature = 0.7,
      max_tokens = 4096,
      max_completion_tokens: maxCompletionTokens,
      stream = false,
      tools = null,
      tool_choice: toolChoice = null
    } = requestBody

    // 检查URL中是否包含stream标识
    const isStreamFromUrl = urlPath && urlPath.includes('streamGenerateContent')
    const actualStream = stream || isStreamFromUrl

    // 优先使用 URL 中的模型，其次是请求体中的模型
    const model = urlModel || bodyModel

    // 支持两种格式: OpenAI 的 messages 或 Gemini 的 contents
    let messages = requestMessages
    if (requestContents && Array.isArray(requestContents)) {
      messages = requestContents
    }

    // 验证必需参数
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({
        error: {
          message: 'Messages array is required',
          type: 'invalid_request_error',
          code: 'invalid_request'
        }
      })
    }

    // 检查模型限制
    if (apiKeyData.enableModelRestriction && apiKeyData.restrictedModels.length > 0) {
      if (!apiKeyData.restrictedModels.includes(model)) {
        return res.status(403).json({
          error: {
            message: `Model ${model} is not allowed for this API key`,
            type: 'invalid_request_error',
            code: 'model_not_allowed'
          }
        })
      }
    }

    // 转换消息格式
    const { contents: geminiContents, systemInstruction } = convertMessagesToGemini(messages)

    // 构建 Gemini 请求体
    const geminiRequestBody = {
      contents: geminiContents,
      generationConfig: {
        temperature,
        maxOutputTokens: maxCompletionTokens || max_tokens,
        candidateCount: 1
      }
    }

    if (systemInstruction) {
      geminiRequestBody.systemInstruction = { parts: [{ text: systemInstruction }] }
    }

    // 工具声明：OpenAI tools → Gemini functionDeclarations；Gemini 原生 tools 原样透传
    if (requestMessages && Array.isArray(tools) && tools.length > 0) {
      const toolSpec = convertOpenAIToolsToGemini(tools, toolChoice)
      if (toolSpec) {
        geminiRequestBody.tools = toolSpec.tools
        if (toolSpec.toolConfig) {
          geminiRequestBody.toolConfig = toolSpec.toolConfig
        }
      }
    } else if (Array.isArray(tools) && tools.length > 0 && tools[0]?.functionDeclarations) {
      geminiRequestBody.tools = tools
      if (requestBody.toolConfig) {
        geminiRequestBody.toolConfig = requestBody.toolConfig
      }
    }

    // 上游对 OpenClaw 身份句内容级拒绝（429 掩蔽）；替换为 agy 真实身份句，其余逐字保留
    if (sanitizeGeminiSystemInstruction(geminiRequestBody)) {
      logger.info('🧹 Rewrote OpenClaw identity sentence in Gemini systemInstruction')
    }

    // 生成会话哈希用于粘性会话
    sessionHash = generateSessionHash(req)

    // 选择可用的 Gemini 账户
    try {
      accountSelection = await unifiedGeminiScheduler.selectAccountForApiKey(
        apiKeyData,
        sessionHash,
        model
      )
      account = await geminiAccountService.getAccount(accountSelection.accountId)
    } catch (error) {
      logger.error('Failed to select Gemini account:', error)
      account = null
    }

    if (!account) {
      return res.status(503).json({
        error: {
          message: 'No available Gemini accounts',
          type: 'service_unavailable',
          code: 'service_unavailable'
        }
      })
    }

    logger.info(`Using Gemini account: ${account.id} for API key: ${apiKeyData.id}`)

    // 标记账户被使用
    await geminiAccountService.markAccountUsed(account.id)

    // 解析账户的代理配置
    let proxyConfig = null
    if (account.proxy) {
      try {
        proxyConfig = typeof account.proxy === 'string' ? JSON.parse(account.proxy) : account.proxy
      } catch (e) {
        logger.warn('Failed to parse proxy configuration:', e)
      }
    }

    // 创建中止控制器
    abortController = new AbortController()

    // 处理客户端断开连接
    req.on('close', () => {
      if (abortController && !abortController.signal.aborted) {
        logger.info('Client disconnected, aborting Gemini request')
        abortController.abort()
      }
    })

    // 获取OAuth客户端（antigravity/agy 绑定账号走 shim，避免 relay 库无 refresh token 报错）
    const client = await geminiAccountService.getOauthClientForAccount(account, proxyConfig)
    if (actualStream) {
      // 流式响应
      const oauthProvider = account.oauthProvider || 'gemini-cli'
      let { projectId } = account

      if (oauthProvider === 'antigravity') {
        projectId = ensureAntigravityProjectId(account)
        if (!account.projectId && account.tempProjectId !== projectId) {
          await geminiAccountService.updateTempProjectId(account.id, projectId)
          account.tempProjectId = projectId
        }
      }

      logger.info('StreamGenerateContent request', {
        model,
        projectId,
        apiKeyId: apiKeyData.id
      })

      const streamResponse =
        oauthProvider === 'antigravity'
          ? await geminiAccountService.generateContentStreamAntigravity(
              client,
              { model, request: geminiRequestBody },
              null, // user_prompt_id
              projectId,
              apiKeyData.id, // 使用 API Key ID 作为 session ID
              abortController.signal, // 传递中止信号
              proxyConfig // 传递代理配置
            )
          : await geminiAccountService.generateContentStream(
              client,
              { model, request: geminiRequestBody },
              null, // user_prompt_id
              projectId, // 使用有权限的项目ID
              apiKeyData.id, // 使用 API Key ID 作为 session ID
              abortController.signal, // 传递中止信号
              proxyConfig // 传递代理配置
            )

      // 设置流式响应头
      res.setHeader('Content-Type', 'text/event-stream')
      res.setHeader('Cache-Control', 'no-cache')
      res.setHeader('Connection', 'keep-alive')
      res.setHeader('X-Accel-Buffering', 'no')

      // 处理流式响应，转换为 OpenAI 格式
      let buffer = ''

      // 发送初始的空消息，符合 OpenAI 流式格式
      const initialChunk = {
        id: `chatcmpl-${Date.now()}`,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [
          {
            index: 0,
            delta: { role: 'assistant' },
            finish_reason: null
          }
        ]
      }
      res.write(`data: ${JSON.stringify(initialChunk)}\n\n`)

      // 用于收集usage数据
      let totalUsage = {
        promptTokenCount: 0,
        candidatesTokenCount: 0,
        totalTokenCount: 0
      }
      let usageReported = false // 修复：改为 let 以便后续修改
      const toolCallState = createToolCallState()
      let terminalSent = false
      let lastFinishReason = null

      // 终止收尾：usage chunk（可选）+ [DONE]，保证客户端不会收到裸关流
      const writeTerminal = (mappedFinishReason, usageMetadata) => {
        if (terminalSent) {
          return
        }
        terminalSent = true
        if (usageMetadata) {
          const streamUsageTokens = resolveGeminiUsageTokens(usageMetadata)
          const usageChunk = {
            id: `chatcmpl-${Date.now()}`,
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model,
            choices: [
              {
                index: 0,
                delta: {},
                finish_reason: mappedFinishReason
              }
            ],
            usage: {
              prompt_tokens: streamUsageTokens.promptTokens,
              completion_tokens: streamUsageTokens.outputTokens,
              total_tokens: streamUsageTokens.totalTokens,
              prompt_tokens_details: { cached_tokens: streamUsageTokens.cachedTokens }
            }
          }
          res.write(`data: ${JSON.stringify(usageChunk)}\n\n`)
        }
        res.write('data: [DONE]\n\n')
      }

      streamResponse.on('data', (chunk) => {
        try {
          const chunkStr = chunk.toString()

          if (!chunkStr.trim()) {
            return
          }

          buffer += chunkStr
          const lines = buffer.split('\n')
          buffer = lines.pop() || '' // 保留最后一个不完整的行

          for (const line of lines) {
            if (!line.trim()) {
              continue
            }

            // 处理 SSE 格式
            let jsonData = line
            if (line.startsWith('data: ')) {
              jsonData = line.substring(6).trim()
            }

            if (!jsonData || jsonData === '[DONE]') {
              continue
            }

            try {
              const data = JSON.parse(jsonData)
              const payload = data.response || data

              // 捕获usage数据
              if (payload?.usageMetadata) {
                totalUsage = payload.usageMetadata
                logger.debug('📊 Captured Gemini usage data:', totalUsage)
              }

              // 转换为 OpenAI 流式格式（tool_calls / reasoning / 全终止原因映射）
              if (payload?.candidates && payload.candidates.length > 0) {
                const candidate = payload.candidates[0]
                const rawFinishReason = candidate.finishReason || null
                if (rawFinishReason) {
                  lastFinishReason = rawFinishReason
                }
                const mappedFinishReason = mapGeminiFinishReason(rawFinishReason)
                const { content, reasoningContent, toolCalls } = geminiPartsToOpenaiDelta(
                  candidate.content?.parts || [],
                  toolCallState
                )

                // 有内容 / 工具调用 / 终止标记时才发送数据
                if (content || reasoningContent || toolCalls.length > 0 || mappedFinishReason) {
                  const delta = {}
                  if (content) {
                    delta.content = content
                  }
                  if (reasoningContent) {
                    delta.reasoning_content = reasoningContent
                  }
                  if (toolCalls.length > 0) {
                    delta.tool_calls = toolCalls
                  }
                  const openaiChunk = {
                    id: `chatcmpl-${Date.now()}`,
                    object: 'chat.completion.chunk',
                    created: Math.floor(Date.now() / 1000),
                    model,
                    choices: [
                      {
                        index: 0,
                        delta,
                        finish_reason: mappedFinishReason
                      }
                    ]
                  }

                  res.write(`data: ${JSON.stringify(openaiChunk)}\n\n`)

                  // 任何上游终止原因都收尾（不再只认 STOP）
                  if (mappedFinishReason) {
                    if (rawFinishReason !== 'STOP') {
                      logger.warn(
                        `⚠️ Gemini upstream terminal finishReason=${rawFinishReason} mapped=${mappedFinishReason}`
                      )
                    }
                    writeTerminal(mappedFinishReason, payload.usageMetadata || totalUsage)
                  }
                }
              }
            } catch (e) {
              logger.debug('Error parsing JSON line:', e.message)
            }
          }
        } catch (error) {
          logger.error('Stream processing error:', error)
          if (!res.headersSent) {
            res.status(500).json({
              error: {
                message: error.message || 'Stream error',
                type: 'api_error'
              }
            })
          }
        }
      })

      streamResponse.on('end', async () => {
        logger.info('Stream completed successfully')

        // 终止兜底：上游未给终止分片（提前关流 / 非 STOP 原因）时补发 finish_reason + usage + [DONE]，
        // 避免 OpenClaw 等客户端判 "Stream ended without finish_reason" 并按 timeout 重试
        if (!terminalSent && !res.destroyed) {
          const mapped = mapGeminiFinishReason(lastFinishReason) || 'stop'
          logger.warn(
            `⚠️ Gemini stream ended without terminal chunk; synthesizing finish_reason=${mapped} (upstream=${lastFinishReason || 'none'})`
          )
          res.write(
            `data: ${JSON.stringify({
              id: `chatcmpl-${Date.now()}`,
              object: 'chat.completion.chunk',
              created: Math.floor(Date.now() / 1000),
              model,
              choices: [{ index: 0, delta: {}, finish_reason: mapped }]
            })}\n\n`
          )
          writeTerminal(mapped, totalUsage.totalTokenCount > 0 ? totalUsage : null)
        }

        // 记录使用统计
        if (!usageReported && totalUsage.totalTokenCount > 0) {
          try {
            const usageTokens = resolveGeminiUsageTokens(totalUsage)
            await apiKeyService.recordUsage(
              apiKeyData.id,
              usageTokens.inputTokens,
              usageTokens.outputTokens,
              usageTokens.cacheCreateTokens,
              usageTokens.cacheReadTokens,
              model,
              account.id,
              'gemini',
              null,
              createRequestDetailMeta(req, {
                requestBody: req.body,
                stream: true,
                statusCode: res.statusCode
              })
            )
            logger.info(
              `📊 Recorded Gemini stream usage - Input: ${usageTokens.inputTokens}, Output: ${usageTokens.outputTokens}, CacheRead: ${usageTokens.cacheReadTokens}, Total: ${usageTokens.totalTokens}`
            )

            // 修复：标记 usage 已上报，避免重复上报
            usageReported = true
          } catch (error) {
            logger.error('Failed to record Gemini usage:', error)
          }
        }

        if (!res.headersSent) {
          res.write('data: [DONE]\n\n')
        }
        res.end()
      })

      streamResponse.on('error', (error) => {
        logger.error('Stream error:', error)
        if (!res.headersSent) {
          res.status(500).json({
            error: {
              message: error.message || 'Stream error',
              type: 'api_error'
            }
          })
        } else {
          // 如果已经开始发送流数据，发送错误事件
          // 修复：使用 JSON.stringify 避免字符串插值导致的格式错误
          if (!res.destroyed) {
            try {
              res.write(
                `data: ${JSON.stringify({
                  error: {
                    message: error.message || 'Stream error',
                    type: 'stream_error',
                    code: error.code
                  }
                })}\n\n`
              )
              res.write('data: [DONE]\n\n')
            } catch (writeError) {
              logger.error('Error sending error event:', writeError)
            }
          }
          res.end()
        }
      })
    } else {
      // 非流式响应
      const oauthProvider = account.oauthProvider || 'gemini-cli'
      let { projectId } = account

      if (oauthProvider === 'antigravity') {
        projectId = ensureAntigravityProjectId(account)
        if (!account.projectId && account.tempProjectId !== projectId) {
          await geminiAccountService.updateTempProjectId(account.id, projectId)
          account.tempProjectId = projectId
        }
      }

      logger.info('GenerateContent request', {
        model,
        projectId,
        apiKeyId: apiKeyData.id
      })

      const response =
        oauthProvider === 'antigravity'
          ? await geminiAccountService.generateContentAntigravity(
              client,
              { model, request: geminiRequestBody },
              null, // user_prompt_id
              projectId,
              apiKeyData.id, // 使用 API Key ID 作为 session ID
              proxyConfig // 传递代理配置
            )
          : await geminiAccountService.generateContent(
              client,
              { model, request: geminiRequestBody },
              null, // user_prompt_id
              projectId, // 使用有权限的项目ID
              apiKeyData.id, // 使用 API Key ID 作为 session ID
              proxyConfig // 传递代理配置
            )

      // 转换为 OpenAI 格式并返回
      const openaiResponse = convertGeminiResponseToOpenAI(response, model, false)

      // 记录使用统计（按上游原始 usageMetadata 拆出缓存命中量）
      const rawUsageMetadata = response?.response?.usageMetadata || response?.usageMetadata || null
      if (rawUsageMetadata) {
        try {
          const usageTokens = resolveGeminiUsageTokens(rawUsageMetadata)
          await apiKeyService.recordUsage(
            apiKeyData.id,
            usageTokens.inputTokens,
            usageTokens.outputTokens,
            usageTokens.cacheCreateTokens,
            usageTokens.cacheReadTokens,
            model,
            account.id,
            'gemini',
            null,
            createRequestDetailMeta(req, {
              requestBody: req.body,
              stream: false,
              statusCode: res.statusCode || 200
            })
          )
          logger.info(
            `📊 Recorded Gemini usage - Input: ${usageTokens.inputTokens}, Output: ${usageTokens.outputTokens}, CacheRead: ${usageTokens.cacheReadTokens}, Total: ${usageTokens.totalTokens}`
          )
        } catch (error) {
          logger.error('Failed to record Gemini usage:', error)
        }
      }

      res.json(openaiResponse)
    }

    const duration = Date.now() - startTime
    logger.info(`OpenAI-Gemini request completed in ${duration}ms`)
  } catch (error) {
    const statusForLog = error?.status || error?.response?.status
    logger.error('OpenAI-Gemini request error', {
      message: error?.message,
      status: statusForLog,
      code: error?.code,
      requestUrl: error?.config?.url,
      requestMethod: error?.config?.method,
      upstreamTraceId: error?.response?.headers?.['x-cloudaicompanion-trace-id']
    })

    // 处理速率限制（axios 错误的状态在 response.status 上）
    const effectiveStatus = error.status || error?.response?.status
    if (effectiveStatus === 429) {
      if (req.apiKey && account && accountSelection) {
        await unifiedGeminiScheduler.markAccountRateLimited(account.id, 'gemini', sessionHash)
      }
    }

    // 检查响应是否已发送（流式响应场景），避免 ERR_HTTP_HEADERS_SENT
    if (!res.headersSent) {
      // 客户端断开使用 499 状态码 (Client Closed Request)
      if (error.message === 'Client disconnected') {
        res.status(499).end()
      } else if (error?.response?.status === 429) {
        // 上游限流透传：保留 429 与 Retry-After，让客户端退避而非立即重试
        const retryAfter = error?.response?.headers?.['retry-after']
        res.setHeader('Retry-After', retryAfter || '30')
        const upData = error?.response?.data
        const upMsg =
          typeof upData === 'string'
            ? upData
            : (upData && upData.error && upData.error.message) || ''
        res.status(429).json({
          error: {
            message:
              upMsg || 'Upstream Gemini rate limited (RESOURCE_EXHAUSTED). Please retry later.',
            type: 'rate_limit_error',
            code: 'upstream_rate_limited'
          }
        })
      } else {
        // 返回 OpenAI 格式的错误响应
        const status = effectiveStatus || 500
        const errorResponse = {
          error: error.error || {
            message: error.message || 'Internal server error',
            type: 'server_error',
            code: 'internal_error'
          }
        }
        res.status(status).json(errorResponse)
      }
    }
  } finally {
    // 清理资源
    if (abortController) {
      abortController = null
    }
  }
  return undefined
})

// 获取可用模型列表的共享处理器
async function handleGetModels(req, res) {
  try {
    const apiKeyData = req.apiKey

    // 检查权限
    if (!checkPermissions(apiKeyData, 'gemini')) {
      return res.status(403).json({
        error: {
          message: 'This API key does not have permission to access Gemini',
          type: 'permission_denied',
          code: 'permission_denied'
        }
      })
    }

    // 选择账户获取模型列表
    let account = null
    try {
      const accountSelection = await unifiedGeminiScheduler.selectAccountForApiKey(
        apiKeyData,
        null,
        null
      )
      account = await geminiAccountService.getAccount(accountSelection.accountId)
    } catch (error) {
      logger.warn('Failed to select Gemini account for models endpoint:', error)
    }

    let models = []

    if (account) {
      // 获取实际的模型列表（失败时回退到默认列表，避免影响 /v1/models 可用性）
      try {
        const oauthProvider = account.oauthProvider || 'gemini-cli'
        models =
          oauthProvider === 'antigravity'
            ? await geminiAccountService.fetchAvailableModelsAntigravity(
                await geminiAccountService.resolveAntigravityAccessToken(account),
                account.proxy,
                account.refreshToken
              )
            : await getAvailableModels(account.accessToken, account.proxy)
      } catch (error) {
        logger.warn('Failed to get Gemini models list from upstream, fallback to default:', error)
        models = []
      }
    } else {
      // 返回默认模型列表
      models = [
        {
          id: 'gemini-2.0-flash-exp',
          object: 'model',
          created: Math.floor(Date.now() / 1000),
          owned_by: 'google'
        }
      ]
    }

    if (!models || models.length === 0) {
      models = [
        {
          id: 'gemini-2.0-flash-exp',
          object: 'model',
          created: Math.floor(Date.now() / 1000),
          owned_by: 'google'
        }
      ]
    }

    // 如果启用了模型限制，过滤模型列表
    if (apiKeyData.enableModelRestriction && apiKeyData.restrictedModels.length > 0) {
      models = models.filter((model) => apiKeyData.restrictedModels.includes(model.id))
    }

    res.json({
      object: 'list',
      data: models
    })
  } catch (error) {
    logger.error('Failed to get OpenAI-Gemini models:', error)
    res.status(500).json({
      error: {
        message: 'Failed to retrieve models',
        type: 'server_error',
        code: 'internal_error'
      }
    })
  }
}

// OpenAI 兼容的模型列表端点 (带 v1 版)
router.get('/v1/models', authenticateApiKey, handleGetModels)

// OpenAI 兼容的模型列表端点 (根路径版，方便第三方加载)
router.get('/models', authenticateApiKey, handleGetModels)

// OpenAI 兼容的模型详情端点
router.get('/v1/models/:model', authenticateApiKey, async (req, res) => {
  try {
    const apiKeyData = req.apiKey
    const modelId = req.params.model

    // 检查权限
    if (!checkPermissions(apiKeyData, 'gemini')) {
      return res.status(403).json({
        error: {
          message: 'This API key does not have permission to access Gemini',
          type: 'permission_denied',
          code: 'permission_denied'
        }
      })
    }

    // 检查模型限制
    if (apiKeyData.enableModelRestriction && apiKeyData.restrictedModels.length > 0) {
      if (!apiKeyData.restrictedModels.includes(modelId)) {
        return res.status(404).json({
          error: {
            message: `Model '${modelId}' not found`,
            type: 'invalid_request_error',
            code: 'model_not_found'
          }
        })
      }
    }

    // 返回模型信息
    res.json({
      id: modelId,
      object: 'model',
      created: Math.floor(Date.now() / 1000),
      owned_by: 'google',
      permission: [],
      root: modelId,
      parent: null
    })
  } catch (error) {
    logger.error('Failed to get model details:', error)
    res.status(500).json({
      error: {
        message: 'Failed to retrieve model details',
        type: 'server_error',
        code: 'internal_error'
      }
    })
  }
  return undefined
})

module.exports = router
