const axios = require('axios')
const ProxyHelper = require('../../utils/proxyHelper')
const logger = require('../../utils/logger')
const { buildAiStudioBearerHeaders } = require('../../utils/googleUpstreamHeaders')
const config = require('../../../config/config')
const apiKeyService = require('../apiKeyService')
const { resolveGeminiUsageTokens } = require('../../utils/geminiUsage')
const {
  mapGeminiFinishReason,
  convertOpenAIToolsToGemini,
  collectToolCallNames,
  openaiAssistantToGeminiParts,
  openaiToolMessageToGeminiPart,
  createToolCallState,
  geminiPartsToOpenaiDelta,
  geminiPartsToOpenaiMessage
} = require('../../utils/geminiOpenaiTools')

// Gemini API 配置
const GEMINI_API_BASE = 'https://cloudcode.googleapis.com/v1'
const DEFAULT_MODEL = 'models/gemini-2.0-flash-exp'

// 创建代理 agent（使用统一的代理工具）
function createProxyAgent(proxyConfig) {
  return ProxyHelper.createProxyAgent(proxyConfig)
}

// 转换 OpenAI 消息格式到 Gemini 格式（含 tool_calls / tool 角色历史与 tools 声明）
function convertMessagesToGemini(messages, tools = null, toolChoice = null) {
  const contents = []
  let systemInstruction = ''
  const nameById = collectToolCallNames(messages)

  const textOf = (content) => {
    if (typeof content === 'string') {
      return content
    }
    if (Array.isArray(content)) {
      return content.map((item) => (typeof item === 'string' ? item : item?.text || '')).join('')
    }
    return ''
  }

  for (const message of messages) {
    if (message.role === 'system') {
      systemInstruction += (systemInstruction ? '\n\n' : '') + textOf(message.content)
    } else if (message.role === 'user') {
      contents.push({
        role: 'user',
        parts: [{ text: textOf(message.content) }]
      })
    } else if (message.role === 'assistant') {
      contents.push({
        role: 'model',
        parts: openaiAssistantToGeminiParts(message, textOf)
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
        contents.push({ role: 'user', parts: [{ text: textOf(message.content) }] })
      }
    }
  }

  const result = { contents, systemInstruction }
  const toolSpec = convertOpenAIToolsToGemini(tools, toolChoice)
  if (toolSpec) {
    result.tools = toolSpec.tools
    if (toolSpec.toolConfig) {
      result.toolConfig = toolSpec.toolConfig
    }
  }
  return result
}

// 转换 Gemini 响应到 OpenAI 格式（toolCallState 用于流式 tool_calls 索引跨分片复用）
function convertGeminiResponse(geminiResponse, model, stream = false, toolCallState = null) {
  if (stream) {
    // 流式响应
    const candidate = geminiResponse.candidates?.[0]
    if (!candidate) {
      return null
    }

    const { content, reasoningContent, toolCalls } = geminiPartsToOpenaiDelta(
      candidate.content?.parts || [],
      toolCallState || createToolCallState()
    )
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

    return {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [
        {
          index: 0,
          delta,
          // 所有上游终止原因都映射下发，不再只认 STOP（避免客户端裸关流判超时）
          finish_reason: mapGeminiFinishReason(candidate.finishReason)
        }
      ]
    }
  } else {
    // 非流式响应
    const candidate = geminiResponse.candidates?.[0]
    if (!candidate) {
      throw new Error('No response from Gemini')
    }

    const message = geminiPartsToOpenaiMessage(candidate.content?.parts || [])
    const finishReason = mapGeminiFinishReason(candidate.finishReason) || 'stop'

    // 计算 token 使用量
    const usage = geminiResponse.usageMetadata || {
      promptTokenCount: 0,
      candidatesTokenCount: 0,
      totalTokenCount: 0
    }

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
        prompt_tokens: usage.promptTokenCount,
        completion_tokens: usage.candidatesTokenCount,
        total_tokens: usage.totalTokenCount
      }
    }
  }
}

// 处理流式响应
async function* handleStreamResponse(
  response,
  model,
  apiKeyId,
  accountId = null,
  requestMeta = null
) {
  let buffer = ''
  let totalUsage = {
    promptTokenCount: 0,
    candidatesTokenCount: 0,
    totalTokenCount: 0
  }
  const toolCallState = createToolCallState()
  let terminalSent = false
  let lastFinishReason = null

  const recordUsageIfNeeded = async () => {
    if (apiKeyId && totalUsage.totalTokenCount > 0) {
      const usageTokens = resolveGeminiUsageTokens(totalUsage)
      await apiKeyService
        .recordUsage(
          apiKeyId,
          usageTokens.inputTokens, // inputTokens（已扣除缓存命中量）
          usageTokens.outputTokens, // outputTokens
          usageTokens.cacheCreateTokens,
          usageTokens.cacheReadTokens, // 上游隐式缓存命中量
          model,
          accountId,
          'gemini',
          null,
          requestMeta
        )
        .catch((error) => {
          logger.error('❌ Failed to record Gemini usage:', error)
        })
    }
  }

  try {
    for await (const chunk of response.data) {
      buffer += chunk.toString()

      // 处理 SSE 格式的数据
      const lines = buffer.split('\n')
      buffer = lines.pop() || '' // 保留最后一个不完整的行

      for (const line of lines) {
        if (!line.trim()) {
          continue
        }

        // 处理 SSE 格式: "data: {...}"
        let jsonData = line
        if (line.startsWith('data: ')) {
          jsonData = line.substring(6).trim()
        }

        if (!jsonData || jsonData === '[DONE]') {
          continue
        }

        try {
          const data = JSON.parse(jsonData)

          // 更新使用量统计
          if (data.usageMetadata) {
            totalUsage = data.usageMetadata
          }

          const rawFinishReason = data.candidates?.[0]?.finishReason || null
          if (rawFinishReason) {
            lastFinishReason = rawFinishReason
          }

          // 转换并发送响应
          const openaiResponse = convertGeminiResponse(data, model, true, toolCallState)
          if (openaiResponse) {
            yield `data: ${JSON.stringify(openaiResponse)}\n\n`
          }

          // 检查是否结束（任何上游终止原因都视为终止，映射后已在 chunk 内下发）
          const mappedFinishReason = mapGeminiFinishReason(rawFinishReason)
          if (mappedFinishReason) {
            if (rawFinishReason !== 'STOP') {
              logger.warn(
                `⚠️ Gemini upstream terminal finishReason=${rawFinishReason} mapped=${mappedFinishReason}`
              )
            }
            await recordUsageIfNeeded()
            terminalSent = true
            yield 'data: [DONE]\n\n'
            return
          }
        } catch (e) {
          logger.debug('Error parsing JSON line:', e.message, 'Line:', jsonData)
        }
      }
    }

    // 处理剩余的 buffer
    if (buffer.trim()) {
      try {
        let jsonData = buffer.trim()
        if (jsonData.startsWith('data: ')) {
          jsonData = jsonData.substring(6).trim()
        }

        if (jsonData && jsonData !== '[DONE]') {
          const data = JSON.parse(jsonData)
          if (data.usageMetadata) {
            totalUsage = data.usageMetadata
          }
          const rawFinishReason = data.candidates?.[0]?.finishReason || null
          if (rawFinishReason) {
            lastFinishReason = rawFinishReason
          }
          const openaiResponse = convertGeminiResponse(data, model, true, toolCallState)
          if (openaiResponse) {
            yield `data: ${JSON.stringify(openaiResponse)}\n\n`
          }
          if (mapGeminiFinishReason(rawFinishReason)) {
            await recordUsageIfNeeded()
            terminalSent = true
          }
        }
      } catch (e) {
        logger.debug('Error parsing final buffer:', e.message)
      }
    }

    // 终止兜底：上游未给终止分片（提前关流 / 非 STOP 原因被漏发）时补发，避免客户端裸关流判超时
    if (!terminalSent) {
      const mapped = mapGeminiFinishReason(lastFinishReason) || 'stop'
      logger.warn(
        `⚠️ Gemini stream ended without terminal chunk; synthesizing finish_reason=${mapped} (upstream=${lastFinishReason || 'none'})`
      )
      yield `data: ${JSON.stringify({
        id: `chatcmpl-${Date.now()}`,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [{ index: 0, delta: {}, finish_reason: mapped }]
      })}\n\n`
      await recordUsageIfNeeded()
    }

    yield 'data: [DONE]\n\n'
  } catch (error) {
    // 检查是否是请求被中止
    if (error.name === 'CanceledError' || error.code === 'ECONNABORTED') {
      logger.info('Stream request was aborted by client')
    } else {
      logger.error('Stream processing error:', error)
      yield `data: ${JSON.stringify({
        error: {
          message: error.message,
          type: 'stream_error'
        }
      })}\n\n`
    }
  }
}

// 发送请求到 Gemini
async function sendGeminiRequest({
  messages,
  model = DEFAULT_MODEL,
  temperature = 0.7,
  maxTokens = 4096,
  stream = false,
  accessToken,
  proxy,
  apiKeyId,
  signal,
  projectId,
  location = 'us-central1',
  accountId = null,
  requestMeta = null,
  tools = null,
  toolChoice = null
}) {
  // 确保模型名称格式正确
  if (!model.startsWith('models/')) {
    model = `models/${model}`
  }

  // 转换消息格式（含工具声明与工具调用历史）
  const {
    contents,
    systemInstruction,
    tools: geminiTools,
    toolConfig
  } = convertMessagesToGemini(messages, tools, toolChoice)

  // 构建请求体
  const requestBody = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
      candidateCount: 1
    }
  }

  if (systemInstruction) {
    requestBody.systemInstruction = { parts: [{ text: systemInstruction }] }
  }
  if (geminiTools) {
    requestBody.tools = geminiTools
  }
  if (toolConfig) {
    requestBody.toolConfig = toolConfig
  }

  // 配置请求选项
  let apiUrl
  if (projectId) {
    // 使用项目特定的 URL 格式（Google Cloud/Workspace 账号）
    apiUrl = `${GEMINI_API_BASE}/projects/${projectId}/locations/${location}/${model}:${stream ? 'streamGenerateContent' : 'generateContent'}?alt=sse`
    logger.debug(`Using project-specific URL with projectId: ${projectId}, location: ${location}`)
  } else {
    // 使用标准 URL 格式（个人 Google 账号）
    apiUrl = `${GEMINI_API_BASE}/${model}:${stream ? 'streamGenerateContent' : 'generateContent'}?alt=sse`
    logger.debug('Using standard URL without projectId')
  }

  const axiosConfig = {
    method: 'POST',
    url: apiUrl,
    headers: buildAiStudioBearerHeaders(accessToken),
    data: requestBody,
    timeout: config.requestTimeout || 600000
  }

  // 添加代理配置
  const proxyAgent = createProxyAgent(proxy)
  if (proxyAgent) {
    // 只设置 httpsAgent，因为目标 URL 是 HTTPS (cloudcode.googleapis.com)
    axiosConfig.httpsAgent = proxyAgent
    axiosConfig.proxy = false
    logger.info(`🌐 Using proxy for Gemini API request: ${ProxyHelper.getProxyDescription(proxy)}`)
  } else {
    logger.debug('🌐 No proxy configured for Gemini API request')
  }

  // 添加 AbortController 信号支持
  if (signal) {
    axiosConfig.signal = signal
    logger.debug('AbortController signal attached to request')
  }

  if (stream) {
    axiosConfig.responseType = 'stream'
  }

  try {
    logger.debug('Sending request to Gemini API')
    const response = await axios(axiosConfig)

    if (stream) {
      return handleStreamResponse(response, model, apiKeyId, accountId, requestMeta)
    } else {
      // 非流式响应
      const openaiResponse = convertGeminiResponse(response.data, model, false)

      // 记录使用量（按上游原始 usageMetadata 拆出缓存命中量）
      const rawUsageMetadata =
        response.data?.usageMetadata || response.data?.response?.usageMetadata || null
      if (apiKeyId && rawUsageMetadata) {
        const usageTokens = resolveGeminiUsageTokens(rawUsageMetadata)
        await apiKeyService
          .recordUsage(
            apiKeyId,
            usageTokens.inputTokens,
            usageTokens.outputTokens,
            usageTokens.cacheCreateTokens,
            usageTokens.cacheReadTokens,
            model,
            accountId,
            'gemini',
            null,
            requestMeta
          )
          .catch((error) => {
            logger.error('❌ Failed to record Gemini usage:', error)
          })
      }

      return openaiResponse
    }
  } catch (error) {
    // 检查是否是请求被中止
    if (error.name === 'CanceledError' || error.code === 'ECONNABORTED') {
      logger.info('Gemini request was aborted by client')
      const err = new Error('Request canceled by client')
      err.status = 499
      err.error = {
        message: 'Request canceled by client',
        type: 'canceled',
        code: 'request_canceled'
      }
      throw err
    }

    logger.error('Gemini API request failed:', error.response?.data || error.message)

    // 转换错误格式
    if (error.response) {
      const geminiError = error.response.data?.error
      const err = new Error(geminiError?.message || 'Gemini API request failed')
      err.status = error.response.status
      err.error = {
        message: geminiError?.message || 'Gemini API request failed',
        type: geminiError?.code || 'api_error',
        code: geminiError?.code
      }
      throw err
    }

    const err = new Error(error.message)
    err.status = 500
    err.error = {
      message: error.message,
      type: 'network_error'
    }
    throw err
  }
}

// 获取可用模型列表
async function getAvailableModels(accessToken, proxy, projectId, location = 'us-central1') {
  let apiUrl
  if (projectId) {
    // 使用项目特定的 URL 格式
    apiUrl = `${GEMINI_API_BASE}/projects/${projectId}/locations/${location}/models`
    logger.debug(`Fetching models with projectId: ${projectId}, location: ${location}`)
  } else {
    // 使用标准 URL 格式
    apiUrl = `${GEMINI_API_BASE}/models`
    logger.debug('Fetching models without projectId')
  }

  const axiosConfig = {
    method: 'GET',
    url: apiUrl,
    headers: buildAiStudioBearerHeaders(accessToken, { body: false }),
    timeout: config.requestTimeout || 600000
  }

  const proxyAgent = createProxyAgent(proxy)
  if (proxyAgent) {
    // 只设置 httpsAgent，因为目标 URL 是 HTTPS (cloudcode.googleapis.com)
    axiosConfig.httpsAgent = proxyAgent
    axiosConfig.proxy = false
    logger.info(
      `🌐 Using proxy for Gemini models request: ${ProxyHelper.getProxyDescription(proxy)}`
    )
  } else {
    logger.debug('🌐 No proxy configured for Gemini models request')
  }

  try {
    const response = await axios(axiosConfig)
    const models = response.data.models || []

    // 转换为 OpenAI 格式
    return models
      .filter((model) => model.supportedGenerationMethods?.includes('generateContent'))
      .map((model) => ({
        id: model.name.replace('models/', ''),
        object: 'model',
        created: Date.now() / 1000,
        owned_by: 'google'
      }))
  } catch (error) {
    logger.error('Failed to get Gemini models:', error)
    // 返回默认模型列表
    return [
      {
        id: 'gemini-2.0-flash-exp',
        object: 'model',
        created: Date.now() / 1000,
        owned_by: 'google'
      }
    ]
  }
}

// Count Tokens API - 用于Gemini CLI兼容性
async function countTokens({
  model,
  content,
  accessToken,
  proxy,
  projectId,
  location = 'us-central1'
}) {
  // 确保模型名称格式正确
  if (!model.startsWith('models/')) {
    model = `models/${model}`
  }

  // 转换内容格式 - 支持多种输入格式
  let requestBody
  if (Array.isArray(content)) {
    // 如果content是数组，直接使用
    requestBody = { contents: content }
  } else if (typeof content === 'string') {
    // 如果是字符串，转换为Gemini格式
    requestBody = {
      contents: [
        {
          parts: [{ text: content }]
        }
      ]
    }
  } else if (content.parts || content.role) {
    // 如果已经是Gemini格式的单个content
    requestBody = { contents: [content] }
  } else {
    // 其他情况，尝试直接使用
    requestBody = { contents: content }
  }

  // 构建API URL - countTokens需要使用generativelanguage API
  const GENERATIVE_API_BASE = 'https://generativelanguage.googleapis.com/v1beta'
  let apiUrl
  if (projectId) {
    // 使用项目特定的 URL 格式（Google Cloud/Workspace 账号）
    apiUrl = `${GENERATIVE_API_BASE}/projects/${projectId}/locations/${location}/${model}:countTokens`
    logger.debug(
      `Using project-specific countTokens URL with projectId: ${projectId}, location: ${location}`
    )
  } else {
    // 使用标准 URL 格式（个人 Google 账号）
    apiUrl = `${GENERATIVE_API_BASE}/${model}:countTokens`
    logger.debug('Using standard countTokens URL without projectId')
  }

  const axiosConfig = {
    method: 'POST',
    url: apiUrl,
    headers: buildAiStudioBearerHeaders(accessToken),
    data: requestBody,
    timeout: config.requestTimeout || 600000
  }

  // 添加代理配置
  const proxyAgent = createProxyAgent(proxy)
  if (proxyAgent) {
    // 只设置 httpsAgent，因为目标 URL 是 HTTPS (cloudcode.googleapis.com)
    axiosConfig.httpsAgent = proxyAgent
    axiosConfig.proxy = false
    logger.info(
      `🌐 Using proxy for Gemini countTokens request: ${ProxyHelper.getProxyDescription(proxy)}`
    )
  } else {
    logger.debug('🌐 No proxy configured for Gemini countTokens request')
  }

  try {
    logger.debug(`Sending countTokens request to: ${apiUrl}`)
    logger.debug(`Request body: ${JSON.stringify(requestBody, null, 2)}`)
    const response = await axios(axiosConfig)

    // 返回符合Gemini API格式的响应
    return {
      totalTokens: response.data.totalTokens || 0,
      totalBillableCharacters: response.data.totalBillableCharacters || 0,
      ...response.data
    }
  } catch (error) {
    logger.error(`Gemini countTokens API request failed for URL: ${apiUrl}`)
    logger.error(
      'Request config:',
      JSON.stringify(
        {
          url: apiUrl,
          headers: axiosConfig.headers,
          data: requestBody
        },
        null,
        2
      )
    )
    logger.error('Error details:', error.response?.data || error.message)

    // 转换错误格式
    if (error.response) {
      const geminiError = error.response.data?.error
      const errorObj = new Error(
        geminiError?.message ||
          `Gemini countTokens API request failed (Status: ${error.response.status})`
      )
      errorObj.status = error.response.status
      errorObj.error = {
        message:
          geminiError?.message ||
          `Gemini countTokens API request failed (Status: ${error.response.status})`,
        type: geminiError?.code || 'api_error',
        code: geminiError?.code
      }
      throw errorObj
    }

    const errorObj = new Error(error.message)
    errorObj.status = 500
    errorObj.error = {
      message: error.message,
      type: 'network_error'
    }
    throw errorObj
  }
}

module.exports = {
  sendGeminiRequest,
  getAvailableModels,
  convertMessagesToGemini,
  convertGeminiResponse,
  handleStreamResponse,
  countTokens
}
