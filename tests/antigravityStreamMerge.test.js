/**
 * consumer 档流式重组（SSE -> 非流式响应形状）单元测试。
 */
const {
  mergeAntigravityStreamChunks,
  parseAntigravitySseChunks
} = require('../src/services/antigravityClient')
const { mapAntigravityUpstreamModel } = require('../src/utils/antigravityModel')

describe('mapAntigravityUpstreamModel gemini-4 裸名映射', () => {
  it('裸名映射到 -high 变体（上游无裸名，抓包对齐 agy）', () => {
    expect(mapAntigravityUpstreamModel('gemini-4-hydrogen')).toBe('gemini-4-hydrogen-high')
    expect(mapAntigravityUpstreamModel('gemini-4-neon')).toBe('gemini-4-neon-high')
    expect(mapAntigravityUpstreamModel('gemini-4-carbon')).toBe('gemini-4-carbon-high')
  })

  it('已带变体后缀的名字保持不变', () => {
    expect(mapAntigravityUpstreamModel('gemini-4-neon-high')).toBe('gemini-4-neon-high')
    expect(mapAntigravityUpstreamModel('gemini-4-hydrogen-medium')).toBe('gemini-4-hydrogen-medium')
  })

  it('thinkingLevel 决定变体（Antigravity genai 只发裸名 + 档位）', () => {
    expect(mapAntigravityUpstreamModel('gemini-4-neon', 'LOW')).toBe('gemini-4-neon-low')
    expect(mapAntigravityUpstreamModel('gemini-4-neon', 'MEDIUM')).toBe('gemini-4-neon-medium')
    expect(mapAntigravityUpstreamModel('gemini-4-neon', 'HIGH')).toBe('gemini-4-neon-high')
    expect(mapAntigravityUpstreamModel('gemini-4-neon', 'XHIGH')).toBe('gemini-4-neon-xhigh')
    expect(mapAntigravityUpstreamModel('gemini-4-carbon', 'LOW')).toBe('gemini-4-carbon-low')
    expect(mapAntigravityUpstreamModel('models/gemini-4-neon', 'MEDIUM')).toBe(
      'gemini-4-neon-medium'
    )
  })

  it('carbon 上游无 xhigh，XHIGH 落到默认档', () => {
    expect(mapAntigravityUpstreamModel('gemini-4-carbon', 'XHIGH')).toBe('gemini-4-carbon-high')
  })

  it('空值与未知档位落到默认 -high', () => {
    expect(mapAntigravityUpstreamModel('gemini-4-neon', '')).toBe('gemini-4-neon-high')
    expect(mapAntigravityUpstreamModel('gemini-4-neon', 'BOGUS')).toBe('gemini-4-neon-high')
  })

  it('显式变体名优先于 thinkingLevel', () => {
    expect(mapAntigravityUpstreamModel('gemini-4-neon-xhigh', 'LOW')).toBe('gemini-4-neon-xhigh')
  })
})

describe('parseAntigravitySseChunks', () => {
  it('解析 data 行并忽略非 JSON 与事件名行', () => {
    const text = [
      'event: message',
      'data: {"response":{"candidates":[{"index":0,"content":{"parts":[{"text":"a"}]}}]}}',
      '',
      'data: not-json',
      '',
      'data: {"response":{"usageMetadata":{"totalTokenCount":3}}}',
      ''
    ].join('\n')
    const chunks = parseAntigravitySseChunks(text)
    expect(chunks).toHaveLength(2)
    expect(chunks[0].response.candidates[0].content.parts[0].text).toBe('a')
    expect(chunks[1].response.usageMetadata.totalTokenCount).toBe(3)
  })
})

describe('mergeAntigravityStreamChunks', () => {
  it('拼接同候选文本分片并保留最终 usage/finishReason', () => {
    const chunks = [
      { response: { candidates: [{ index: 0, content: { role: 'model', parts: [{ text: 'Hel' }] } }], modelVersion: 'gemini-4-hydrogen-high' } },
      { response: { candidates: [{ index: 0, content: { parts: [{ text: 'lo' }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } } },
      { response: { candidates: [{ index: 0, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 2, totalTokenCount: 3 } } }
    ]
    const merged = mergeAntigravityStreamChunks(chunks)
    const c = merged.response.candidates[0]
    expect(c.content.parts).toEqual([{ text: 'Hello' }])
    expect(c.finishReason).toBe('STOP')
    expect(merged.response.usageMetadata.totalTokenCount).toBe(3)
    expect(merged.response.modelVersion).toBe('gemini-4-hydrogen-high')
  })

  it('thought 分片与正文分片分开合并', () => {
    const chunks = [
      { response: { candidates: [{ index: 0, content: { parts: [{ text: 'think1', thought: true }] } }] } },
      { response: { candidates: [{ index: 0, content: { parts: [{ text: 'think2', thought: true }] } }] } },
      { response: { candidates: [{ index: 0, content: { parts: [{ text: 'ans' }] } }] } }
    ]
    const merged = mergeAntigravityStreamChunks(chunks)
    expect(merged.response.candidates[0].content.parts).toEqual([
      { text: 'think1think2', thought: true },
      { text: 'ans' }
    ])
  })

  it('保留 functionCall 分片且不与文本合并', () => {
    const call = { functionCall: { name: 'f', args: { a: 1 } } }
    const chunks = [
      { response: { candidates: [{ index: 0, content: { parts: [{ text: 'x' }] } }] } },
      { response: { candidates: [{ index: 0, content: { parts: [call] } }] } },
      { response: { candidates: [{ index: 0, content: { parts: [{ text: 'y' }] } }] } }
    ]
    const merged = mergeAntigravityStreamChunks(chunks)
    expect(merged.response.candidates[0].content.parts).toEqual([{ text: 'x' }, call, { text: 'y' }])
  })

  it('支持多候选与裸 chunk（无 response 包裹）', () => {
    const chunks = [
      { candidates: [{ index: 1, content: { parts: [{ text: 'b' }] } }] },
      { candidates: [{ index: 0, content: { parts: [{ text: 'a' }] } }] }
    ]
    const merged = mergeAntigravityStreamChunks(chunks)
    expect(merged.response.candidates[0].content.parts[0].text).toBe('a')
    expect(merged.response.candidates[1].content.parts[0].text).toBe('b')
  })

  it('空输入返回空候选列表', () => {
    expect(mergeAntigravityStreamChunks([])).toEqual({ response: { candidates: [] } })
  })
})