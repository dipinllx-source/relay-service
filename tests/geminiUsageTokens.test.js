/**
 * Gemini / Antigravity usageMetadata → 中转计费口径单元测试。
 */
const { resolveGeminiUsageTokens } = require('../src/utils/geminiUsage')

describe('resolveGeminiUsageTokens', () => {
  it('无缓存命中时，input 等于 prompt，cacheRead 为 0', () => {
    const r = resolveGeminiUsageTokens({
      promptTokenCount: 1000,
      candidatesTokenCount: 200,
      totalTokenCount: 1200
    })
    expect(r).toEqual({
      promptTokens: 1000,
      outputTokens: 200,
      cachedTokens: 0,
      inputTokens: 1000,
      cacheCreateTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 1200
    })
  })

  it('命中隐式缓存时，input 扣除缓存量，缓存读取单列，总量不变', () => {
    const r = resolveGeminiUsageTokens({
      promptTokenCount: 21668,
      candidatesTokenCount: 512,
      totalTokenCount: 22180,
      cachedContentTokenCount: 19611
    })
    expect(r.cachedTokens).toBe(19611)
    expect(r.inputTokens).toBe(2057)
    expect(r.cacheReadTokens).toBe(19611)
    expect(r.cacheCreateTokens).toBe(0)
    // input + output + cacheCreate + cacheRead 与上游 total 保持一致
    expect(r.inputTokens + r.outputTokens + r.cacheCreateTokens + r.cacheReadTokens).toBe(22180)
  })

  it('缓存量大于 prompt 时按 prompt 封顶，避免 input 为负', () => {
    const r = resolveGeminiUsageTokens({
      promptTokenCount: 100,
      candidatesTokenCount: 10,
      cachedContentTokenCount: 500
    })
    expect(r.cacheReadTokens).toBe(100)
    expect(r.inputTokens).toBe(0)
    expect(r.totalTokens).toBe(110)
  })

  it('缺失/非法字段全部按 0 处理，不抛异常', () => {
    expect(resolveGeminiUsageTokens(undefined)).toEqual({
      promptTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      inputTokens: 0,
      cacheCreateTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 0
    })

    const r = resolveGeminiUsageTokens({
      promptTokenCount: '120',
      candidatesTokenCount: -5,
      cachedContentTokenCount: 'abc',
      totalTokenCount: null
    })
    expect(r.promptTokens).toBe(120)
    expect(r.outputTokens).toBe(0)
    expect(r.cachedTokens).toBe(0)
    expect(r.inputTokens).toBe(120)
    expect(r.totalTokens).toBe(120)
  })

  it('totalTokenCount 缺失时回退 prompt + candidates', () => {
    const r = resolveGeminiUsageTokens({ promptTokenCount: 300, candidatesTokenCount: 40 })
    expect(r.totalTokens).toBe(340)
  })

  it('小数与字符串数字向下取整', () => {
    const r = resolveGeminiUsageTokens({
      promptTokenCount: '10.9',
      candidatesTokenCount: 3.7,
      cachedContentTokenCount: 2.5
    })
    expect(r.promptTokens).toBe(10)
    expect(r.outputTokens).toBe(3)
    expect(r.cachedTokens).toBe(2)
    expect(r.inputTokens).toBe(8)
  })
})
