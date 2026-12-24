/**
 * emulation 缓存断点 ttl 策略回归。
 * 缺陷背景：旧实现注入 {type:'ephemeral'}（默认 5m），真 CLI 抓包为 ttl:"1h"
 * （system expansion 另带 scope:"global"）；稀疏会话间隔 >5min 全量重写前缀
 * （实测 undici 客户端同前缀 56min 重放 cacheCreate≈400K / cacheRead=0）。
 */
describe('emulation cache_control ttl policy', () => {
  const OLD_ENV = process.env

  afterEach(() => {
    process.env = OLD_ENV
    jest.resetModules()
  })

  function loadRelay() {
    return require('../src/services/relay/claudeRelayService')
  }

  it('default: injected breakpoints carry ttl 1h; system expansion also scope global', () => {
    const relay = loadRelay()
    const sys = relay._buildClaudeCodeSystem([], undefined)
    expect(sys[1].cache_control).toEqual({ type: 'ephemeral', ttl: '1h', scope: 'global' })

    const body = {
      model: 'claude-sonnet-4-6',
      system: [{ type: 'text', text: 'client system prompt' }],
      tools: [{ name: 'Bash', description: 'd', input_schema: { type: 'object' } }],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'q1' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'a1' }] },
        { role: 'user', content: [{ type: 'text', text: 'q2' }] }
      ]
    }
    relay._injectClaudeCodeStyleCacheControl(body)
    expect(body.tools[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
    expect(body.system[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
    expect(body.messages[2].content[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
  })

  it('CLAUDE_CODE_EMULATION_CACHE_TTL=5m reverts to plain ephemeral', () => {
    process.env = { ...OLD_ENV, CLAUDE_CODE_EMULATION_CACHE_TTL: '5m' }
    const relay = loadRelay()
    const sys = relay._buildClaudeCodeSystem([], undefined)
    expect(sys[1].cache_control).toEqual({ type: 'ephemeral' })
    const body = {
      model: 'claude-sonnet-4-6',
      tools: [{ name: 'Bash', description: 'd', input_schema: { type: 'object' } }],
      messages: [{ role: 'user', content: 'q' }]
    }
    relay._injectClaudeCodeStyleCacheControl(body)
    expect(body.tools[0].cache_control).toEqual({ type: 'ephemeral' })
  })

  it('base beta profile (no extended-cache-ttl authorization) never writes ttl', () => {
    process.env = { ...OLD_ENV, CLAUDE_CODE_BETA_PROFILE: 'base' }
    const relay = loadRelay()
    const sys = relay._buildClaudeCodeSystem([], undefined)
    expect(sys[1].cache_control).toEqual({ type: 'ephemeral' })
  })

  it('client-provided cache_control is preserved verbatim (no ttl rewrite)', () => {
    const relay = loadRelay()
    const body = {
      model: 'claude-sonnet-4-6',
      system: [
        { type: 'text', text: 's', cache_control: { type: 'ephemeral', ttl: '1h', scope: 'global' } }
      ],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'q', cache_control: { type: 'ephemeral' } }] },
        { role: 'assistant', content: [{ type: 'text', text: 'a' }] }
      ]
    }
    relay._injectClaudeCodeStyleCacheControl(body)
    expect(body.system[0].cache_control).toEqual({
      type: 'ephemeral',
      ttl: '1h',
      scope: 'global'
    })
    expect(body.messages[0].content[0].cache_control).toEqual({ type: 'ephemeral' })
  })

  // 回归：客户端自带 5m 断点 + 注入 1h 混排 → 上游 400
  // "a ttl='1h' cache_control block must not come after a ttl='5m' cache_control block"
  it('emulation normalizes mixed client 5m + injected 1h to uniform 1h', () => {
    const relay = loadRelay()
    const body = {
      model: 'claude-opus-5-6',
      system: [
        { type: 'text', text: 'client system', cache_control: { type: 'ephemeral' } },
        { type: 'text', text: 'more' }
      ],
      tools: [{ name: 'Bash', description: 'd', input_schema: { type: 'object' } }],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'q1' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'a1' }] },
        {
          role: 'user',
          content: [{ type: 'text', text: 'q2', cache_control: { type: 'ephemeral' } }]
        }
      ]
    }
    const out = relay._processRequestBody(body, { 'user-agent': 'Anthropic/JS 0.131.0' }, false)
    const ccs = []
    const walk = (n) => {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) return n.forEach(walk)
      if (n.cache_control) ccs.push(n.cache_control)
      Object.values(n).forEach((v) => {
        if (v && typeof v === 'object') walk(v)
      })
    }
    walk(out.tools)
    walk(out.system)
    walk(out.messages)
    expect(ccs.length).toBeGreaterThan(0)
    for (const cc of ccs) {
      expect(cc.ttl).toBe('1h')
    }
  })

  it('base profile strips ttl everywhere (no mixed ordering possible)', () => {
    process.env = { ...OLD_ENV, CLAUDE_CODE_BETA_PROFILE: 'base' }
    const relay = loadRelay()
    const body = {
      model: 'claude-opus-5-6',
      system: [{ type: 'text', text: 's', cache_control: { type: 'ephemeral', ttl: '1h' } }],
      tools: [{ name: 'Bash', description: 'd', input_schema: { type: 'object' } }],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'q', cache_control: { type: 'ephemeral' } }] },
        { role: 'assistant', content: [{ type: 'text', text: 'a' }] }
      ]
    }
    const out = relay._processRequestBody(body, { 'user-agent': 'Anthropic/JS 0.131.0' }, false)
    const ccs = []
    const walk = (n, path) => {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) return n.forEach((x, i) => walk(x, path + '[' + i + ']'))
      if (n.cache_control) ccs.push([path, n.cache_control])
      Object.entries(n).forEach(([k, v]) => {
        if (v && typeof v === 'object' && k !== 'cache_control') walk(v, path + '.' + k)
      })
    }
    walk(out.tools, 'tools')
    walk(out.system, 'system')
    walk(out.messages, 'messages')
    // base 档仍含 extended-cache-ttl 授权：客户端自带 1h 保留，注入断点不写 ttl
    const injected = ccs.filter(([path]) => !path.startsWith('messages[0]'))
    for (const [, cc] of injected) {
      expect(cc.ttl).toBeUndefined()
    }
    const clientMoved = ccs.find(([path]) => path.startsWith('messages[0]'))
    if (clientMoved) {
      expect(clientMoved[1].ttl).toBe('1h')
    }
  })
})

describe('breakpoint coverage (capture-aligned)', () => {
  const relay = require('../src/services/relay/claudeRelayService')

  const bodyWith = (extra = {}) => ({
    model: 'claude-opus-5-6',
    max_tokens: 64,
    thinking: { type: 'adaptive', display: 'summarized' },
    system: [
      { type: 'text', text: 'client system', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'more guidance' }
    ],
    tools: [{ name: 'Bash', description: 'd', input_schema: { type: 'object' } }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'q1' }] },
      {
        role: 'system',
        content: [
          { type: 'text', text: '# Environment' },
          { type: 'tool_addition', tool: { name: 'mcp__x__batch', description: 'd', input_schema: { type: 'object' } } }
        ]
      },
      { role: 'assistant', content: [{ type: 'text', text: 'a1' }] },
      { role: 'user', content: [{ type: 'text', text: 'q2' }] },
      ...((extra.thinkingTail && [
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 't', signature: 'sig' },
            { type: 'text', text: 'a2' }
          ]
        }
      ]) || [])
    ]
  })

  const collect = (out) => {
    const ccs = []
    const walk = (n, path) => {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) return n.forEach((x, i) => walk(x, path + '[' + i + ']'))
      if (n.cache_control) ccs.push([path, n.cache_control])
      Object.entries(n).forEach(([k, v]) => {
        if (v && typeof v === 'object' && k !== 'cache_control') walk(v, path + '.' + k)
      })
    }
    walk(out.tools, 'tools')
    walk(out.system, 'system')
    walk(out.messages, 'messages')
    return ccs
  }

  it('preserves client cache_control when moving system into messages', () => {
    const out = relay._processRequestBody(bodyWith(), { 'user-agent': 'Anthropic/JS 0.131.0' }, false)
    const moved = out.messages[0].content[0]
    expect(moved.text).toContain('[System Instructions]')
    expect(moved.cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
  })

  it('adds mid-history anchor on messages[1] system turn tool_addition', () => {
    const out = relay._processRequestBody(bodyWith(), { 'user-agent': 'Anthropic/JS 0.131.0' }, false)
    const sysTurn = out.messages.find((m) => m && m.role === 'system')
    const mid = sysTurn.content.find((p) => p.type === 'tool_addition')
    expect(mid.cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
  })

  it('falls back to last user turn when tail assistant carries thinking', () => {
    const out = relay._processRequestBody(
      bodyWith({ thinkingTail: true }),
      { 'user-agent': 'Anthropic/JS 0.131.0' },
      false
    )
    const ccs = collect(out)
    const msgCc = ccs.filter(([p]) => p.startsWith('messages'))
    expect(msgCc.length).toBeGreaterThan(0)
    // thinking 块本身绝不被打点
    const thinkingCc = out.messages.some(
      (m) =>
        Array.isArray(m.content) &&
        m.content.some((p) => p && p.type === 'thinking' && p.cache_control)
    )
    expect(thinkingCc).toBe(false)
  })

  it('keeps breakpoint count within upstream limit of 4', () => {
    const out = relay._processRequestBody(
      bodyWith({ thinkingTail: true }),
      { 'user-agent': 'Anthropic/JS 0.131.0' },
      false
    )
    expect(collect(out).length).toBeLessThanOrEqual(4)
  })
})
