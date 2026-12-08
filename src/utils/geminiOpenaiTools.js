/**
 * OpenAI ⇄ Gemini 工具调用 / 终止原因转换（OpenAI 兼容 Gemini 路径共用）。
 *
 * 背景缺陷：
 *  1. 旧实现只认上游 finishReason === 'STOP'，其它终止原因（MAX_TOKENS / RECITATION /
 *     SAFETY / MALFORMED_FUNCTION_CALL …）或上游提前关流时不下发 finish_reason 与 [DONE]，
 *     OpenClaw 等客户端判为 "Stream ended without finish_reason" 并按 timeout 重试。
 *  2. 旧实现完全丢弃 OpenAI tools，也不回传 functionCall，agent 客户端工具调用失效。
 * 这里统一提供：终止原因映射、tools/toolConfig 转换、消息历史（tool_calls / tool 角色）转换、
 * 响应 parts → OpenAI delta/message 转换。
 */
const { cleanJsonSchemaForGemini } = require('./geminiSchemaCleaner')
const logger = require('./logger')

// 上游对 thinking 模型回放 functionCall 历史强制要求 thought_signature；
// 缺失时可用该官方哨兵值跳过校验（pi-ai 跨路由回放亦用此值），避免硬 400。
const GEMINI_THOUGHT_SIGNATURE_SKIP = 'skip_thought_signature_validator'

// 客户端回传的 tool call 签名位置（pi-ai：extra_content.google.thought_signature 优先）
function extractOpenAIToolCallThoughtSignature(call) {
  const extra = call?.extra_content?.google?.thought_signature
  const fn = call?.function?.thought_signature
  const top = call?.thought_signature
  for (const value of [extra, fn, top]) {
    if (typeof value === 'string' && value.length > 0) {
      return value
    }
  }
  return null
}

// 上游终止原因 → OpenAI finish_reason。未知原因兜底 stop，保证客户端总能收到终止分片。
const FINISH_REASON_MAP = {
  stop: 'stop',
  max_tokens: 'length',
  safety: 'content_filter',
  image_safety: 'content_filter',
  recitation: 'content_filter',
  blocklist: 'content_filter',
  prohibited_content: 'content_filter',
  spii: 'content_filter',
  language: 'content_filter',
  other: 'stop',
  malformed_function_call: 'stop',
  unexpected_tool_call: 'stop',
  missing_thought_signature: 'stop'
}

function mapGeminiFinishReason(finishReason) {
  if (!finishReason) {
    return null
  }
  return FINISH_REASON_MAP[String(finishReason).toLowerCase()] || 'stop'
}

// OpenAI tools / tool_choice → Gemini tools(functionDeclarations) / toolConfig
function convertOpenAIToolsToGemini(tools, toolChoice) {
  if (!Array.isArray(tools) || tools.length === 0) {
    return null
  }

  const functionDeclarations = []
  for (const tool of tools) {
    const fn = tool && tool.type === 'function' ? tool.function : (tool && tool.function) || tool
    if (!fn || !fn.name) {
      continue
    }
    const declaration = { name: fn.name }
    if (fn.description) {
      declaration.description = fn.description
    }
    declaration.parameters = cleanJsonSchemaForGemini(fn.parameters)
    functionDeclarations.push(declaration)
  }
  if (functionDeclarations.length === 0) {
    return null
  }

  const result = { tools: [{ functionDeclarations }] }

  let functionCallingConfig = null
  if (toolChoice === 'none') {
    functionCallingConfig = { mode: 'NONE' }
  } else if (toolChoice === 'required') {
    functionCallingConfig = { mode: 'ANY' }
  } else if (toolChoice === 'auto') {
    functionCallingConfig = { mode: 'AUTO' }
  } else if (toolChoice && typeof toolChoice === 'object' && toolChoice.function?.name) {
    functionCallingConfig = {
      mode: 'ANY',
      allowedFunctionNames: [toolChoice.function.name]
    }
  }
  if (functionCallingConfig) {
    result.toolConfig = { functionCallingConfig }
  }

  return result
}

// 历史消息里 assistant.tool_calls 的 id → name，供 tool 角色消息回填 functionResponse.name
function collectToolCallNames(messages) {
  const nameById = new Map()
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (call?.id && call?.function?.name) {
          nameById.set(call.id, call.function.name)
        }
      }
    }
  }
  return nameById
}

function parseToolArguments(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return {}
  }
  if (typeof raw === 'object') {
    return raw
  }
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : { value: parsed }
  } catch (e) {
    return { _raw: String(raw) }
  }
}

// assistant 消息（含 tool_calls）→ Gemini model parts
function openaiAssistantToGeminiParts(message, extractText) {
  const parts = []
  const text = extractText
    ? extractText(message.content)
    : typeof message.content === 'string'
      ? message.content
      : ''
  if (text) {
    parts.push({ text })
  }
  for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
    const name = call?.function?.name
    if (!name) {
      continue
    }
    const functionCall = { name, args: parseToolArguments(call.function.arguments) }
    if (call.id) {
      functionCall.id = call.id
    }
    // thinking 模型回放历史必须带 thought_signature（part 级字段）；
    // 客户端未回传时用官方哨兵跳过校验
    const signature = extractOpenAIToolCallThoughtSignature(call)
    if (signature) {
      parts.push({ thoughtSignature: signature, functionCall })
    } else {
      parts.push({ thoughtSignature: GEMINI_THOUGHT_SIGNATURE_SKIP, functionCall })
      logger.warn(
        `⚠️ Gemini tool call ${call.id || name} replayed without thought_signature; using skip validator sentinel`
      )
    }
  }
  if (parts.length === 0) {
    parts.push({ text: '' })
  }
  return parts
}

// tool 角色消息 → Gemini functionResponse part（name 缺失时返回 null，由调用方降级为文本）
function openaiToolMessageToGeminiPart(message, nameById) {
  const name = message?.name || nameById?.get(message?.tool_call_id)
  if (!name) {
    return null
  }
  const raw =
    typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? '')
  let response
  try {
    response = JSON.parse(raw)
  } catch (e) {
    response = { result: raw }
  }
  if (response === null || typeof response !== 'object' || Array.isArray(response)) {
    response = { result: response }
  }
  const functionResponse = { name, response }
  if (message.tool_call_id) {
    functionResponse.id = message.tool_call_id
  }
  return { functionResponse }
}

// 流式 tool_calls 的索引/ID 状态（同一 functionCall.id 跨分片复用同一 index）
function createToolCallState() {
  return { nextIndex: 0, byId: new Map() }
}

/**
 * Gemini parts → OpenAI 增量内容。
 * @returns {{content:string, reasoningContent:string, toolCalls:Array}} toolCalls 为 OpenAI
 *          delta.tool_calls 形状（含 index/id/type/function）。
 */
function geminiPartsToOpenaiDelta(parts, state, { includeReasoning = true } = {}) {
  const toolState = state || createToolCallState()
  let content = ''
  let reasoningContent = ''
  const toolCalls = []

  for (const part of Array.isArray(parts) ? parts : []) {
    if (part?.functionCall?.name) {
      const fc = part.functionCall
      // thought_signature 在 part 级（与 functionCall 同级），兼容旧的内嵌写法
      const signature = part.thoughtSignature || fc.thoughtSignature || null
      const key = fc.id || `noid:${fc.name}:${toolState.nextIndex}`
      let entry = toolState.byId.get(key)
      if (!entry) {
        const index = toolState.nextIndex++
        entry = { index, id: fc.id || `call_${index}` }
        toolState.byId.set(key, entry)
      }
      toolCalls.push({
        index: entry.index,
        id: entry.id,
        type: 'function',
        function: {
          name: fc.name,
          arguments: JSON.stringify(fc.args ?? {})
        },
        // 透传上游 thought_signature，客户端下一轮回放时原样带回（缺失会被上游 400）
        ...(signature ? { extra_content: { google: { thought_signature: signature } } } : {})
      })
    } else if (typeof part?.text === 'string' && part.text) {
      if (part.thought && includeReasoning) {
        reasoningContent += part.text
      } else if (!part.thought) {
        content += part.text
      }
    }
  }

  return { content, reasoningContent, toolCalls }
}

// 非流式：Gemini parts → OpenAI message（tool_calls 存在时 content 为 null）
function geminiPartsToOpenaiMessage(parts) {
  const { content, toolCalls } = geminiPartsToOpenaiDelta(parts, createToolCallState(), {
    includeReasoning: false
  })
  const message = { role: 'assistant', content: content || null }
  if (toolCalls.length > 0) {
    message.tool_calls = toolCalls.map(({ index: _index, ...rest }) => rest)
  }
  return message
}

module.exports = {
  FINISH_REASON_MAP,
  GEMINI_THOUGHT_SIGNATURE_SKIP,
  mapGeminiFinishReason,
  extractOpenAIToolCallThoughtSignature,
  convertOpenAIToolsToGemini,
  collectToolCallNames,
  openaiAssistantToGeminiParts,
  openaiToolMessageToGeminiPart,
  createToolCallState,
  geminiPartsToOpenaiDelta,
  geminiPartsToOpenaiMessage
}
