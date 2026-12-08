/**
 * OpenClaw 身份句替换（上游内容级 429 根因修复）单元测试。
 */
const {
  OPENCLAW_IDENTITY,
  ANTIGRAVITY_IDENTITY,
  rewriteOpenclawIdentity,
  sanitizeGeminiSystemInstruction
} = require('../src/utils/geminiSystemSanitizer')

describe('geminiSystemSanitizer', () => {
  beforeEach(() => {
    delete process.env.GEMINI_REWRITE_OPENCLAW_IDENTITY
  })

  it('替换 OpenClaw 身份句为 Antigravity 身份句，其余逐字保留', () => {
    const text = `<!-- openclaw:attempt:STABLE -->\n${OPENCLAW_IDENTITY}\n## Execution Bias\n- act now.`
    const r = rewriteOpenclawIdentity(text)
    expect(r.rewritten).toBe(true)
    expect(r.text).toBe(
      `<!-- openclaw:attempt:STABLE -->\n${ANTIGRAVITY_IDENTITY}\n## Execution Bias\n- act now.`
    )
  })

  it('多处出现全部替换', () => {
    const r = rewriteOpenclawIdentity(`${OPENCLAW_IDENTITY} x ${OPENCLAW_IDENTITY}`)
    expect(r.rewritten).toBe(true)
    expect(r.text).toBe(`${ANTIGRAVITY_IDENTITY} x ${ANTIGRAVITY_IDENTITY}`)
  })

  it('不含身份句时原样返回', () => {
    const r = rewriteOpenclawIdentity('You are a helpful assistant.')
    expect(r.rewritten).toBe(false)
    expect(r.text).toBe('You are a helpful assistant.')
  })

  it('env=0 关闭替换', () => {
    process.env.GEMINI_REWRITE_OPENCLAW_IDENTITY = '0'
    const r = rewriteOpenclawIdentity(OPENCLAW_IDENTITY)
    expect(r.rewritten).toBe(false)
    expect(r.text).toBe(OPENCLAW_IDENTITY)
  })

  it('sanitize parts 形态 systemInstruction', () => {
    const body = {
      systemInstruction: { parts: [{ text: `a ${OPENCLAW_IDENTITY} b` }, { text: 'keep' }] },
      contents: []
    }
    expect(sanitizeGeminiSystemInstruction(body)).toBe(true)
    expect(body.systemInstruction.parts[0].text).toBe(`a ${ANTIGRAVITY_IDENTITY} b`)
    expect(body.systemInstruction.parts[1].text).toBe('keep')
  })

  it('sanitize string 形态 systemInstruction', () => {
    const body = { systemInstruction: OPENCLAW_IDENTITY }
    expect(sanitizeGeminiSystemInstruction(body)).toBe(true)
    expect(body.systemInstruction).toBe(ANTIGRAVITY_IDENTITY)
  })

  it('无 systemInstruction 时返回 false 且不抛错', () => {
    expect(sanitizeGeminiSystemInstruction({ contents: [] })).toBe(false)
    expect(sanitizeGeminiSystemInstruction(null)).toBe(false)
  })
})