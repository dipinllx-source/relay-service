const apiKeyService = require('../apiKeyService')
const logger = require('../../utils/logger')
const { convertMessagesToGemini, convertGeminiResponse } = require('./geminiRelayService')
const { normalizeAntigravityModelInput } = require('../../utils/antigravityModel')
const antigravityClient = require('../antigravityClient')
const { resolveGeminiUsageTokens } = require('../../utils/geminiUsage')
const { mapGeminiFinishReason, createToolCallState } = require('../../utils/geminiOpenaiTools')

function buildRequestData({
  messages,
  model,
  temperature,
  maxTokens,
  sessionId,
  tools,
  toolChoice
}) {
  const requestedModel = normalizeAntigravityModelInput(model)
  const {
    contents,
    systemInstruction,
    tools: geminiTools,
    toolConfig
  } = convertMessagesToGemini(messages, tools, toolChoice)

  const requestData = {
    model: requestedModel,
    request: {
      contents,
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
        candidateCount: 1,
        topP: 0.95,
        topK: 40
      },
      ...(sessionId ? { sessionId } : {})
    }
  }

  if (systemInstruction) {
    requestData.request.systemInstruction = { parts: [{ text: systemInstruction }] }
  }
  if (geminiTools) {
    requestData.request.tools = geminiTools
  }
  if (toolConfig) {
    requestData.request.toolConfig = toolConfig
  }

  return requestData
}

async function* handleStreamResponse(response, model, apiKeyId, accountId, requestMeta = null) {
  let buffer = ''
  let totalUsage = {
    promptTokenCount: 0,
    candidatesTokenCount: 0,
    totalTokenCount: 0
  }
  let usageRecorded = false
  const toolCallState = createToolCallState()
  let terminalSent = false
  let lastFinishReason = null

  const recordUsageIfNeeded = async () => {
    if (!usageRecorded && apiKeyId && totalUsage.totalTokenCount > 0) {
      const usageTokens = resolveGeminiUsageTokens(totalUsage)
      await apiKeyService.recordUsage(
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
      usageRecorded = true
    }
  }

  try {
    for await (const chunk of response.data) {
      buffer += chunk.toString()

      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        if (!line.trim()) {
          continue
        }

        let jsonData = line
        if (line.startsWith('data: ')) {
          jsonData = line.substring(6).trim()
        }

        if (!jsonData || jsonData === '[DONE]') {
          continue
        }

        try {
          const data = JSON.parse(jsonData)
          const payload = data?.response || data

          if (payload?.usageMetadata) {
            totalUsage = payload.usageMetadata
          }

          const rawFinishReason = payload?.candidates?.[0]?.finishReason || null
          if (rawFinishReason) {
            lastFinishReason = rawFinishReason
          }

          const openaiChunk = convertGeminiResponse(payload, model, true, toolCallState)
          if (openaiChunk) {
            yield `data: ${JSON.stringify(openaiChunk)}\n\n`
            // 任何上游终止原因都映射下发并收尾，不再只认 STOP
            const mappedFinishReason = mapGeminiFinishReason(rawFinishReason)
            if (mappedFinishReason) {
              if (rawFinishReason !== 'STOP') {
                logger.warn(
                  `⚠️ Antigravity upstream terminal finishReason=${rawFinishReason} mapped=${mappedFinishReason}`
                )
              }
              yield 'data: [DONE]\n\n'
              terminalSent = true
              await recordUsageIfNeeded()
              return
            }
          }
        } catch (e) {
          // ignore chunk parse errors
        }
      }
    }

    // 终止兜底：上游提前关流 / 未给终止分片时补发 finish_reason + [DONE]，
    // 避免 OpenClaw 等客户端判 "Stream ended without finish_reason" 并按 timeout 重试
    if (!terminalSent) {
      const mapped = mapGeminiFinishReason(lastFinishReason) || 'stop'
      logger.warn(
        `⚠️ Antigravity stream ended without terminal chunk; synthesizing finish_reason=${mapped} (upstream=${lastFinishReason || 'none'})`
      )
      yield `data: ${JSON.stringify({
        id: `chatcmpl-${Date.now()}`,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [{ index: 0, delta: {}, finish_reason: mapped }]
      })}\n\n`
      yield 'data: [DONE]\n\n'
    }
  } finally {
    await recordUsageIfNeeded()
  }
}

async function sendAntigravityRequest({
  messages,
  model,
  temperature = 0.7,
  maxTokens = 4096,
  stream = false,
  accessToken,
  proxy,
  apiKeyId,
  signal,
  projectId,
  accountId = null,
  requestMeta = null,
  tools = null,
  toolChoice = null
}) {
  const requestedModel = normalizeAntigravityModelInput(model)

  const requestData = buildRequestData({
    messages,
    model: requestedModel,
    temperature,
    maxTokens,
    sessionId: apiKeyId,
    tools,
    toolChoice
  })

  const { response } = await antigravityClient.request({
    accessToken,
    proxyConfig: proxy,
    requestData,
    projectId,
    sessionId: apiKeyId,
    stream,
    signal,
    params: { alt: 'sse' }
  })

  if (stream) {
    return handleStreamResponse(response, requestedModel, apiKeyId, accountId, requestMeta)
  }

  const payload = response.data?.response || response.data
  const openaiResponse = convertGeminiResponse(payload, requestedModel, false)

  if (apiKeyId && payload?.usageMetadata) {
    const usageTokens = resolveGeminiUsageTokens(payload.usageMetadata)
    await apiKeyService.recordUsage(
      apiKeyId,
      usageTokens.inputTokens,
      usageTokens.outputTokens,
      usageTokens.cacheCreateTokens,
      usageTokens.cacheReadTokens,
      requestedModel,
      accountId,
      'gemini',
      null,
      requestMeta
    )
  }

  return openaiResponse
}

module.exports = {
  sendAntigravityRequest,
  handleStreamResponse
}
