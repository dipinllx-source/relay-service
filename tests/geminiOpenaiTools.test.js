/**
 * OpenAI ⇄ Gemini 工具调用 / 终止原因转换单元测试。
 */
const {
  mapGeminiFinishReason,
  extractOpenAIToolCallThoughtSignature,
  convertOpenAIToolsToGemini,
  collectToolCallNames,
  openaiAssistantToGeminiParts,
  openaiToolMessageToGeminiPart,
  createToolCallState,
  geminiPartsToOpenaiDelta,
  geminiPartsToOpenaiMessage
} = require('../src/utils/geminiOpenaiTools')

describe('mapGeminiFinishReason', () => {
  it('STOP → stop，MAX_TOKENS → length', () => {
    expect(mapGeminiFinishReason('STOP')).toBe('stop')
    expect(mapGeminiFinishReason('MAX_TOKENS')).toBe('length')
  })

  it('安全/引用类终止 → content_filter', () => {
    for (const reason of ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII']) {
      expect(mapGeminiFinishReason(reason)).toBe('content_filter')
    }
  })

  it('工具异常类终止兜底 stop，未知原因兜底 stop，空值返回 null', () => {
    expect(mapGeminiFinishReason('MALFORMED_FUNCTION_CALL')).toBe('stop')
    expect(mapGeminiFinishReason('SOMETHING_NEW')).toBe('stop')
    expect(mapGeminiFinishReason(null)).toBeNull()
    expect(mapGeminiFinishReason(undefined)).toBeNull()
  })
})

describe('convertOpenAIToolsToGemini', () => {
  const tools = [
    {
      type: 'function',
      function: {
        name: 'get_weather',
        description: 'Get weather',
        parameters: {
          type: 'object',
          properties: { city: { type: 'string' } },
          required: ['city'],
          additionalProperties: false
        }
      }
    }
  ]

  it('tools → functionDeclarations，schema 经 Gemini 清洗', () => {
    const spec = convertOpenAIToolsToGemini(tools, 'auto')
    expect(spec.tools).toHaveLength(1)
    const decl = spec.tools[0].functionDeclarations[0]
    expect(decl.name).toBe('get_weather')
    expect(decl.description).toBe('Get weather')
    expect(decl.parameters.type).toBe('object')
    expect(decl.parameters.properties.city.type).toBe('string')
    expect(spec.toolConfig.functionCallingConfig.mode).toBe('AUTO')
  })

  it('tool_choice none/required/指定函数 的映射', () => {
    expect(convertOpenAIToolsToGemini(tools, 'none').toolConfig.functionCallingConfig.mode).toBe(
      'NONE'
    )
    expect(
      convertOpenAIToolsToGemini(tools, 'required').toolConfig.functionCallingConfig.mode
    ).toBe('ANY')
    const forced = convertOpenAIToolsToGemini(tools, {
      type: 'function',
      function: { name: 'get_weather' }
    })
    expect(forced.toolConfig.functionCallingConfig).toEqual({
      mode: 'ANY',
      allowedFunctionNames: ['get_weather']
    })
  })

  it('空 tools / 无有效 function 返回 null', () => {
    expect(convertOpenAIToolsToGemini(null, 'auto')).toBeNull()
    expect(convertOpenAIToolsToGemini([], 'auto')).toBeNull()
    expect(convertOpenAIToolsToGemini([{ type: 'function', function: {} }], 'auto')).toBeNull()
  })
})

describe('工具调用历史转换', () => {
  const messages = [
    { role: 'user', content: 'weather?' },
    {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'get_weather', arguments: '{"city":"Paris"}' }
        }
      ]
    },
    { role: 'tool', tool_call_id: 'call_1', content: '{"temp":18}' }
  ]

  it('assistant.tool_calls → model functionCall parts（缺签名时用哨兵跳过校验）', () => {
    const parts = openaiAssistantToGeminiParts(messages[1], (c) => c || '')
    expect(parts).toEqual([
      {
        thoughtSignature: 'skip_thought_signature_validator',
        functionCall: { name: 'get_weather', args: { city: 'Paris' }, id: 'call_1' }
      }
    ])
  })

  it('客户端回传的 thought_signature 原样进入 functionCall part', () => {
    const parts = openaiAssistantToGeminiParts(
      {
        role: 'assistant',
        tool_calls: [
          {
            id: 'call_2',
            function: { name: 'f', arguments: '{}' },
            extra_content: { google: { thought_signature: 'sig-abc' } }
          }
        ]
      },
      () => ''
    )
    expect(parts[0].thoughtSignature).toBe('sig-abc')
  })

  it('tool 消息 → functionResponse part，name 由 tool_call_id 回填', () => {
    const nameById = collectToolCallNames(messages)
    expect(nameById.get('call_1')).toBe('get_weather')
    const part = openaiToolMessageToGeminiPart(messages[2], nameById)
    expect(part.functionResponse.name).toBe('get_weather')
    expect(part.functionResponse.response).toEqual({ temp: 18 })
    expect(part.functionResponse.id).toBe('call_1')
  })

  it('非 JSON 工具结果包装为 {result}，缺 name 返回 null', () => {
    const part = openaiToolMessageToGeminiPart(
      { role: 'tool', tool_call_id: 'call_1', content: 'sunny' },
      collectToolCallNames(messages)
    )
    expect(part.functionResponse.response).toEqual({ result: 'sunny' })
    expect(openaiToolMessageToGeminiPart({ role: 'tool', content: 'x' }, new Map())).toBeNull()
  })

  it('非法 arguments 不抛异常', () => {
    const parts = openaiAssistantToGeminiParts(
      { role: 'assistant', tool_calls: [{ id: 'c', function: { name: 'f', arguments: '{bad' } }] },
      () => ''
    )
    expect(parts[0].functionCall.args).toEqual({ _raw: '{bad' })
  })
})

describe('geminiPartsToOpenaiDelta / Message', () => {
  it('text / thought / functionCall 分流，thought 不进 content，签名透传 extra_content', () => {
    const state = createToolCallState()
    const r = geminiPartsToOpenaiDelta(
      [
        { thought: true, text: 'thinking...' },
        { text: 'hello' },
        {
          thoughtSignature: 'sig-xyz',
          functionCall: { name: 'get_weather', args: { city: 'Paris' }, id: 'call_9' }
        }
      ],
      state
    )
    expect(r.content).toBe('hello')
    expect(r.reasoningContent).toBe('thinking...')
    expect(r.toolCalls).toHaveLength(1)
    expect(r.toolCalls[0]).toMatchObject({
      index: 0,
      id: 'call_9',
      type: 'function',
      function: { name: 'get_weather', arguments: '{"city":"Paris"}' },
      extra_content: { google: { thought_signature: 'sig-xyz' } }
    })
  })

  it('extractOpenAIToolCallThoughtSignature 优先级 extra_content > function > 顶层', () => {
    expect(
      extractOpenAIToolCallThoughtSignature({
        extra_content: { google: { thought_signature: 'a' } },
        function: { thought_signature: 'b' },
        thought_signature: 'c'
      })
    ).toBe('a')
    expect(extractOpenAIToolCallThoughtSignature({ function: { thought_signature: 'b' } })).toBe(
      'b'
    )
    expect(extractOpenAIToolCallThoughtSignature({ thought_signature: 'c' })).toBe('c')
    expect(extractOpenAIToolCallThoughtSignature({})).toBeNull()
  })

  it('同一 functionCall.id 跨分片复用 index', () => {
    const state = createToolCallState()
    const a = geminiPartsToOpenaiDelta(
      [{ functionCall: { name: 'f', args: { a: 1 }, id: 'x' } }],
      state
    )
    const b = geminiPartsToOpenaiDelta(
      [{ functionCall: { name: 'f', args: { a: 1, b: 2 }, id: 'x' } }],
      state
    )
    expect(a.toolCalls[0].index).toBe(0)
    expect(b.toolCalls[0].index).toBe(0)
    expect(state.nextIndex).toBe(1)
  })

  it('非流式 message：有 tool_calls 时 content 为 null', () => {
    const msg = geminiPartsToOpenaiMessage([{ functionCall: { name: 'f', args: {} } }])
    expect(msg.content).toBeNull()
    expect(msg.tool_calls).toHaveLength(1)
    expect(msg.tool_calls[0].index).toBeUndefined()
    expect(msg.tool_calls[0].type).toBe('function')
  })

  it('纯文本 message 保留 content', () => {
    const msg = geminiPartsToOpenaiMessage([{ text: 'ok' }])
    expect(msg).toEqual({ role: 'assistant', content: 'ok' })
  })
})
