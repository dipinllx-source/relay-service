/**
 * Gemini / Antigravity 流式终止兜底回归测试。
 * 缺陷背景：旧实现只认上游 finishReason==='STOP'，其它终止原因或上游提前关流时
 * 不下发 finish_reason / [DONE]，OpenClaw 判 "Stream ended without finish_reason" 并按 timeout 重试。
 */
jest.mock('../src/services/apiKeyService', () => ({
  recordUsage: jest.fn().mockResolvedValue(undefined)
}))

const apiKeyService = require('../src/services/apiKeyService')
const antigravity = require('../src/services/relay/antigravityRelayService')
const geminiRelay = require('../src/services/relay/geminiRelayService')

function fakeResponse(lines) {
  return {
    data: (async function* () {
      for (const line of lines) {
        yield Buffer.from(`${line}\n`)
      }
    })()
  }
}

async function collect(generator) {
  const out = []
  for await (const piece of generator) {
    out.push(piece)
  }
  return out
}

function parsedChunks(out) {
  return out
    .filter((s) => s.startsWith('data: ') && !s.includes('[DONE]'))
    .map((s) => JSON.parse(s.slice(6)))
}

const usage = { promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 110 }
const textChunk = (wrap) =>
  `data: ${JSON.stringify(
    wrap({ candidates: [{ content: { parts: [{ text: 'hi' }] } }], usageMetadata: usage })
  )}`
const terminalChunk = (reason, wrap) =>
  `data: ${JSON.stringify(
    wrap({
      candidates: [{ content: { parts: [{ text: '' }] }, finishReason: reason }],
      usageMetadata: usage
    })
  )}`
const identity = (x) => x
const antigravityWrap = (x) => ({ response: x })

beforeEach(() => {
  apiKeyService.recordUsage.mockClear()
})

describe.each([
  ['antigravity', antigravity.handleStreamResponse, antigravityWrap],
  ['gemini-cli', geminiRelay.handleStreamResponse, identity]
])('%s handleStreamResponse 终止行为', (name, handler, wrap) => {
  it('STOP：下发 finish_reason=stop 与 [DONE]，并记录一次 usage', async () => {
    const out = await collect(
      handler(fakeResponse([textChunk(wrap), terminalChunk('STOP', wrap)]), 'm', 'key1', 'acc1')
    )
    const chunks = parsedChunks(out)
    expect(chunks[chunks.length - 1].choices[0].finish_reason).toBe('stop')
    expect(out[out.length - 1]).toBe('data: [DONE]\n\n')
    expect(apiKeyService.recordUsage).toHaveBeenCalledTimes(1)
  })

  it('MAX_TOKENS：映射为 length 并收尾，不再裸关流', async () => {
    const out = await collect(
      handler(
        fakeResponse([textChunk(wrap), terminalChunk('MAX_TOKENS', wrap)]),
        'm',
        'key1',
        'acc1'
      )
    )
    const chunks = parsedChunks(out)
    expect(chunks.some((c) => c.choices[0].finish_reason === 'length')).toBe(true)
    expect(out[out.length - 1]).toBe('data: [DONE]\n\n')
  })

  it('RECITATION：映射为 content_filter 并收尾', async () => {
    const out = await collect(
      handler(
        fakeResponse([textChunk(wrap), terminalChunk('RECITATION', wrap)]),
        'm',
        'key1',
        'acc1'
      )
    )
    const chunks = parsedChunks(out)
    expect(chunks.some((c) => c.choices[0].finish_reason === 'content_filter')).toBe(true)
    expect(out[out.length - 1]).toBe('data: [DONE]\n\n')
  })

  it('上游提前关流（无终止分片）：补发 finish_reason=stop + [DONE]', async () => {
    const out = await collect(handler(fakeResponse([textChunk(wrap)]), 'm', 'key1', 'acc1'))
    const chunks = parsedChunks(out)
    expect(chunks[chunks.length - 1].choices[0].finish_reason).toBe('stop')
    expect(out[out.length - 1]).toBe('data: [DONE]\n\n')
    expect(apiKeyService.recordUsage).toHaveBeenCalledTimes(1)
  })

  it('只有 usage 分片（无 candidates）：同样补发终止分片', async () => {
    const usageOnly = `data: ${JSON.stringify(wrap({ usageMetadata: usage }))}`
    const out = await collect(handler(fakeResponse([usageOnly]), 'm', 'key1', 'acc1'))
    const chunks = parsedChunks(out)
    expect(chunks[chunks.length - 1].choices[0].finish_reason).toBe('stop')
    expect(out[out.length - 1]).toBe('data: [DONE]\n\n')
  })

  it('functionCall part → delta.tool_calls 透传', async () => {
    const callChunk = `data: ${JSON.stringify(
      wrap({
        candidates: [
          {
            content: {
              parts: [{ functionCall: { name: 'get_weather', args: { city: 'Paris' }, id: 'c1' } }]
            },
            finishReason: 'STOP'
          }
        ],
        usageMetadata: usage
      })
    )}`
    const out = await collect(handler(fakeResponse([callChunk]), 'm', 'key1', 'acc1'))
    const chunks = parsedChunks(out)
    const withTools = chunks.find((c) => c.choices[0].delta.tool_calls)
    expect(withTools).toBeTruthy()
    expect(withTools.choices[0].delta.tool_calls[0].function.name).toBe('get_weather')
    expect(withTools.choices[0].finish_reason).toBe('stop')
  })
})
