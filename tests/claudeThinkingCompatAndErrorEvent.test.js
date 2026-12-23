/**
 * 5.6 家族 thinking.disabled 兼容转换 + 客户端 SSE 错误事件标准形态回归。
 * 背景：上游 400 "thinking.type.disabled is not supported … use adaptive + effort low"；
 * 以及非标准 error 包裹导致 OpenClaw "stream ended before message_stop" / 空白重试。
 */
const relay = require('../src/services/relay/claudeRelayService')

describe('thinking.disabled compat for 5.6 family', () => {
  const base = () => ({
    model: 'claude-opus-5-6',
    max_tokens: 64,
    thinking: { type: 'disabled' },
    messages: [{ role: 'user', content: 'q' }]
  })

  it('disabled → adaptive + display omitted + effort low', () => {
    const body = base()
    relay._compatThinkingDisabled(body)
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'omitted' })
    expect(body.output_config).toEqual({ effort: 'low' })
  })

  it('sonnet-5-6 also converted; existing effort preserved', () => {
    const body = { ...base(), model: 'claude-sonnet-5-6', output_config: { effort: 'high' } }
    relay._compatThinkingDisabled(body)
    expect(body.thinking.type).toBe('adaptive')
    expect(body.output_config.effort).toBe('high')
  })

  it('non-5.6 models keep disabled untouched', () => {
    const body = { ...base(), model: 'claude-sonnet-4-6' }
    relay._compatThinkingDisabled(body)
    expect(body.thinking).toEqual({ type: 'disabled' })
    expect(body.output_config).toBeUndefined()
  })

  it('adaptive / enabled untouched', () => {
    const body = { ...base(), thinking: { type: 'adaptive', display: 'summarized' } }
    relay._compatThinkingDisabled(body)
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
  })

  it('full _processRequestBody converts disabled for opus-5-6', () => {
    const out = relay._processRequestBody(base(), { 'user-agent': 'Anthropic/JS 0.131.0' }, false)
    expect(out.thinking.type).toBe('adaptive')
    expect(out.output_config.effort).toBe('low')
  })
})

describe('client SSE error event standard shape', () => {
  it('writes event: error with {type:error, error:{type,message}}', () => {
    const writes = []
    const stream = {
      writable: true,
      destroyed: false,
      write: (s) => {
        writes.push(s)
        return true
      }
    }
    relay._writeClientErrorEvent(stream, 'invalid_request_error', 'boom')
    expect(writes[0]).toBe('event: error\n')
    const payload = JSON.parse(writes[1].replace(/^data: /, '').trim())
    expect(payload).toEqual({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'boom' }
    })
  })

  it('defaults type/message when omitted', () => {
    const writes = []
    const stream = {
      writable: true,
      destroyed: false,
      write: (s) => {
        writes.push(s)
        return true
      }
    }
    relay._writeClientErrorEvent(stream)
    const payload = JSON.parse(writes[1].replace(/^data: /, '').trim())
    expect(payload.error.type).toBe('api_error')
    expect(typeof payload.error.message).toBe('string')
  })
})
