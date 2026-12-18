// 上游健康服务单元测试
// 覆盖：异常分类（限流/过载/5xx/鉴权/网络、客户端 4xx 不计）、明细按条数裁剪、按天计数、
//       同一请求去重、开关关闭不记录、配置校验与调小条数即时裁剪、报表生成/环比/保存/列表、错误载体解析

jest.mock('../src/utils/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  success: jest.fn()
}))

const mockConfig = { upstreamHealth: { enabled: true, maxEvents: 10, reportRetentionDays: 30 } }
jest.mock('../config/config', () => mockConfig)

// ---- 内存版 Redis：只实现本服务用到的命令 ----
const mockData = new Map()
const mockHash = (key) => {
  if (!mockData.has(key)) {
    mockData.set(key, new Map())
  }
  return mockData.get(key)
}
const mockList = (key) => {
  if (!mockData.has(key)) {
    mockData.set(key, [])
  }
  return mockData.get(key)
}
const mockCommands = {
  hgetall: (key) => (mockData.has(key) ? Object.fromEntries(mockData.get(key)) : {}),
  hget: (key, field) => (mockData.has(key) ? (mockData.get(key).get(field) ?? null) : null),
  hset: (key, ...args) => {
    const h = mockHash(key)
    if (args.length === 1 && typeof args[0] === 'object') {
      Object.entries(args[0]).forEach(([f, v]) => h.set(f, String(v)))
    } else {
      h.set(args[0], String(args[1]))
    }
    return 1
  },
  hsetnx: (key, field, value) => {
    const h = mockHash(key)
    if (h.has(field)) {
      return 0
    }
    h.set(field, String(value))
    return 1
  },
  hincrby: (key, field, by) => {
    const h = mockHash(key)
    const next = (parseInt(h.get(field), 10) || 0) + by
    h.set(field, String(next))
    return next
  },
  lpush: (key, value) => mockList(key).unshift(value),
  ltrim: (key, start, stop) => {
    if (!mockData.has(key)) {
      return 'OK'
    }
    mockData.set(key, mockData.get(key).slice(start, stop + 1))
    return 'OK'
  },
  lrange: (key, start, stop) => {
    const l = mockData.get(key) || []
    return l.slice(start, stop === -1 ? undefined : stop + 1)
  },
  llen: (key) => (mockData.get(key) || []).length,
  del: (key) => (mockData.delete(key) ? 1 : 0),
  expire: () => 1,
  get: (key) => (mockData.has(key) ? mockData.get(key) : null),
  mget: (keys) => keys.map((k) => (mockData.has(k) ? mockData.get(k) : null)),
  set: (key, value, ...args) => {
    if (args.includes('NX') && mockData.has(key)) {
      return null
    }
    mockData.set(key, value)
    return 'OK'
  },
  zadd: (key, score, member) => {
    const z = mockHash(key)
    z.set(member, Number(score))
    return 1
  },
  zrevrange: (key, start, stop) => {
    const z = mockData.get(key)
    if (!z) {
      return []
    }
    return [...z.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([m]) => m)
      .slice(start, stop + 1)
  },
  zremrangebyscore: (key, _min, max) => {
    const z = mockData.get(key)
    if (!z) {
      return 0
    }
    const limit = Number(String(max).replace('(', ''))
    let removed = 0
    for (const [m, s] of [...z.entries()]) {
      if (s < limit) {
        z.delete(m)
        removed++
      }
    }
    return removed
  }
}
const mockClient = {
  ...Object.fromEntries(
    Object.entries(mockCommands).map(([name, fn]) => [name, async (...args) => fn(...args)])
  ),
  pipeline() {
    const ops = []
    const p = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'exec') {
            return async () => ops.map(([name, args]) => [null, mockCommands[name](...args)])
          }
          return (...args) => {
            ops.push([prop, args])
            return p
          }
        }
      }
    )
    return p
  }
}

let mockNow = '2026-12-18'
let mockHour = 10
jest.mock('../src/models/redis', () => ({
  getClientSafe: () => mockClient,
  getDateStringInTimezone: () => mockNow,
  getHourInTimezone: () => mockHour
}))

const service = require('../src/services/upstreamHealthService')

beforeEach(async () => {
  mockData.clear()
  mockNow = '2026-12-18'
  mockHour = 10
  mockConfig.upstreamHealth = { enabled: true, maxEvents: 10, reportRetentionDays: 30 }
  await service.getSettings({ fresh: true })
})

describe('classify', () => {
  it.each([
    [{ status: 429 }, 'rate_limit'],
    [{ code: 'usage_limit_reached' }, 'rate_limit'],
    [{ type: 'rate_limit_error', message: 'x' }, 'rate_limit'],
    [{ status: 529 }, 'overloaded'],
    [{ code: 'server_is_overloaded', type: 'service_unavailable_error' }, 'overloaded'],
    [{ type: 'overloaded_error' }, 'overloaded'],
    [{ status: 503 }, 'unavailable'],
    [{ status: 504 }, 'timeout'],
    [{ message: 'upstream WS handshake timeout' }, 'timeout'],
    [{ status: 401 }, 'auth'],
    [{ status: 402 }, 'auth'],
    [{ status: 500 }, 'server_error'],
    [{ code: 'ECONNRESET', message: 'socket hang up' }, 'network'],
    [{ message: 'codex ws upstream closed before terminal event' }, 'network']
  ])('%j -> %s', (input, expected) => {
    expect(service.classify(input)).toBe(expected)
  })

  it('客户端 4xx 不计入（即使文案里带 unavailable / rate limit）', () => {
    expect(service.classify({ status: 400, code: 'model_not_found' })).toBeNull()
    expect(service.classify({ status: 404, message: 'model unavailable' })).toBeNull()
    expect(service.classify({ status: 400, message: 'rate limit field invalid' })).toBeNull()
  })

  it('无状态码且无法识别的错误不计入', () => {
    expect(service.classify({ code: 'context_length_exceeded', message: 'too long' })).toBeNull()
  })
})

describe('describeError', () => {
  it('WS error 帧', () => {
    expect(
      service.describeError({
        type: 'error',
        error: { type: 'service_unavailable_error', code: 'server_is_overloaded', message: 'busy' }
      })
    ).toMatchObject({
      code: 'server_is_overloaded',
      type: 'service_unavailable_error',
      message: 'busy'
    })
  })
  it('response.failed 帧', () => {
    expect(
      service.describeError({
        type: 'response.failed',
        response: { error: { code: 'server_error', message: 'boom' } }
      })
    ).toMatchObject({ code: 'server_error', message: 'boom' })
  })
  it('JSON 字符串与 Buffer', () => {
    expect(
      service.describeError('{"error":{"type":"overloaded_error","message":"Overloaded"}}')
    ).toMatchObject({
      type: 'overloaded_error'
    })
    expect(service.describeError(Buffer.from('plain text'))).toEqual({ message: 'plain text' })
  })
  it('axios 风格错误', () => {
    const err = new Error('Request failed with status code 429')
    err.response = {
      status: 429,
      data: { error: { type: 'rate_limit_error', message: 'slow down' } }
    }
    expect(service.describeError(err)).toMatchObject({
      status: 429,
      type: 'rate_limit_error',
      message: 'slow down'
    })
  })
})

describe('record', () => {
  it('写入明细与当日计数，并按 maxEvents 裁剪', async () => {
    for (let i = 0; i < 12; i++) {
      await service.record({
        platform: 'openai',
        status: 429,
        accountId: 'acc-1',
        accountName: 'A1',
        apiKey: { id: 'k1', name: 'Key1' },
        req: null
      })
    }
    expect(mockData.get(service.EVENTS_KEY)).toHaveLength(10)
    const daily = mockCommands.hgetall(`${service.DAILY_PREFIX}2026-12-18`)
    expect(daily.total).toBe('12')
    expect(daily['cat:rate_limit']).toBe('12')
    expect(daily['platform:openai']).toBe('12')
    expect(daily['hour:10']).toBe('12')
    expect(daily['account:acc-1']).toBe('12')
    expect(daily['key:k1']).toBe('12')
    expect(daily['meta:key:k1']).toBe('Key1')
  })

  it('不属于上游健康的错误不记录', async () => {
    expect(await service.record({ platform: 'openai', status: 400, req: null })).toBeNull()
    expect(mockData.has(service.EVENTS_KEY)).toBe(false)
  })

  it('同一请求内相同异常只记一次，从 req 取 API Key / 路径 / UA / 模型', async () => {
    const req = {
      apiKey: { id: 'k2', name: 'Liuqing' },
      originalUrl: '/openai/responses?x=1',
      headers: { 'user-agent': 'codex_cli_rs/0.1' },
      body: { model: 'gpt-6.2-sol' }
    }
    const first = await service.record({ platform: 'openai', code: 'server_is_overloaded', req })
    const second = await service.record({ platform: 'openai', code: 'server_is_overloaded', req })
    expect(first).toMatchObject({
      category: 'overloaded',
      apiKeyName: 'Liuqing',
      path: '/openai/responses',
      userAgent: 'codex_cli_rs/0.1',
      model: 'gpt-6.2-sol'
    })
    expect(second).toBeNull()
    expect(mockData.get(service.EVENTS_KEY)).toHaveLength(1)
  })

  it('经请求上下文中间件拿到 req', async () => {
    const req = { apiKey: { id: 'k3', name: 'Ctx' }, originalUrl: '/api/v1/messages', headers: {} }
    let event = null
    await new Promise((resolve) => {
      service.contextMiddleware(req, {}, async () => {
        event = await service.record({ platform: 'claude', status: 529 })
        resolve()
      })
    })
    expect(event).toMatchObject({
      apiKeyName: 'Ctx',
      category: 'overloaded',
      path: '/api/v1/messages'
    })
  })

  it('关闭后不记录', async () => {
    await service.updateSettings({ enabled: false })
    expect(await service.record({ platform: 'openai', status: 429, req: null })).toBeNull()
  })

  it('从 WS 握手错误文案里取不到状态码时由调用方补充；未知账号名自动解析', async () => {
    mockCommands.hset('openai:account:acc-9', 'name', 'Pro-5x')
    const event = await service.record({
      platform: 'openai',
      status: 503,
      accountId: 'acc-9',
      req: null
    })
    expect(event).toMatchObject({ category: 'unavailable', accountName: 'Pro-5x' })
  })
})

describe('settings', () => {
  it('校验范围', async () => {
    await expect(service.updateSettings({ maxEvents: 5 })).rejects.toMatchObject({
      statusCode: 400
    })
    await expect(service.updateSettings({ maxEvents: 20000 })).rejects.toMatchObject({
      statusCode: 400
    })
    await expect(service.updateSettings({ reportRetentionDays: 0 })).rejects.toMatchObject({
      statusCode: 400
    })
  })

  it('调小保留条数时立即裁剪', async () => {
    await service.updateSettings({ maxEvents: 50 })
    for (let i = 0; i < 30; i++) {
      await service.record({ platform: 'openai', status: 500, req: null })
    }
    expect(mockData.get(service.EVENTS_KEY)).toHaveLength(30)
    const settings = await service.updateSettings({ maxEvents: 10 })
    expect(settings.maxEvents).toBe(10)
    expect(mockData.get(service.EVENTS_KEY)).toHaveLength(10)
  })

  it('配置文件缺省时用环境变量 / 内置默认值', async () => {
    mockConfig.upstreamHealth = undefined
    const settings = await service.getSettings({ fresh: true })
    expect(settings).toMatchObject({ enabled: true, maxEvents: 500, reportRetentionDays: 90 })
  })
})

describe('reports', () => {
  it('生成报表：分类、环比、Top 账号/Key/错误码、样本，保存后可列出', async () => {
    mockNow = '2026-12-17'
    await service.record({
      platform: 'openai',
      status: 429,
      accountId: 'a',
      accountName: 'A',
      req: null
    })
    await service.record({
      platform: 'openai',
      status: 429,
      accountId: 'a',
      accountName: 'A',
      req: null
    })
    mockNow = '2026-12-18'
    mockHour = 3
    await service.record({
      platform: 'openai',
      code: 'server_is_overloaded',
      accountId: 'a',
      accountName: 'A',
      apiKey: { id: 'k', name: 'K' },
      req: null
    })
    mockHour = 4
    await service.record({
      platform: 'claude',
      status: 529,
      accountId: 'b',
      accountName: 'B',
      req: null
    })
    await service.record({
      platform: 'claude',
      status: 500,
      accountId: 'b',
      accountName: 'B',
      req: null
    })

    const report = await service.generateReport('2026-12-18')
    expect(report).toMatchObject({
      date: '2026-12-18',
      total: 3,
      previousTotal: 2,
      changePercent: 50,
      byPlatform: { openai: 1, claude: 2 }
    })
    expect(report.byCategory).toMatchObject({ overloaded: 2, server_error: 1, rate_limit: 0 })
    expect(report.byHour[3]).toBe(1)
    expect(report.byHour[4]).toBe(2)
    expect(report.topAccounts[0]).toMatchObject({ id: 'b', name: 'B', count: 2 })
    expect(report.topApiKeys).toEqual([{ id: 'k', name: 'K', count: 1 }])
    expect(report.topCodes).toEqual([{ code: 'server_is_overloaded', count: 1 }])
    expect(report.samples).toHaveLength(3)

    const stored = await service.getStoredReport('2026-12-18')
    expect(stored.total).toBe(3)
    const list = await service.listReports()
    expect(list).toEqual([expect.objectContaining({ date: '2026-12-18', total: 3 })])
  })

  it('没有异常的日子也生成报表（总数 0）；已生成且不强制时不重算', async () => {
    const first = await service.generateReport('2026-12-10')
    expect(first.total).toBe(0)
    mockNow = '2026-12-10'
    await service.record({ platform: 'openai', status: 429, req: null })
    const cached = await service.generateReport('2026-12-10')
    expect(cached.total).toBe(0)
    const forced = await service.generateReport('2026-12-10', { force: true })
    expect(forced.total).toBe(1)
  })

  it('同一天并发生成时返回 409', async () => {
    mockCommands.set('lock:upstream_health_report:2026-12-11', 'other')
    await expect(service.generateReport('2026-12-11')).rejects.toMatchObject({ statusCode: 409 })
  })

  it('runDailyReport 默认生成昨天', async () => {
    const report = await service.runDailyReport()
    expect(report.date).toBe('2026-12-17')
  })

  it('非法日期', async () => {
    await expect(service.buildReport('2026/12/18')).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('overview / events', () => {
  it('概览含今日计数、昨日总数与 N 天趋势；明细支持筛选', async () => {
    await service.updateSettings({ maxEvents: 100 })
    mockNow = '2026-12-17'
    await service.record({ platform: 'openai', status: 429, req: null })
    mockNow = '2026-12-18'
    await service.record({ platform: 'openai', status: 429, accountName: 'X', req: null })
    await service.record({ platform: 'gemini', status: 503, req: null })

    const overview = await service.getOverview({ days: 3 })
    expect(overview.today).toMatchObject({ date: '2026-12-18', total: 2 })
    expect(overview.yesterday).toEqual({ date: '2026-12-17', total: 1 })
    expect(overview.trend.map((d) => d.date)).toEqual(['2026-12-16', '2026-12-17', '2026-12-18'])
    expect(overview.storedEvents).toBe(3)

    expect((await service.listEvents({ platform: 'gemini' })).total).toBe(1)
    expect((await service.listEvents({ category: 'rate_limit', date: '2026-12-18' })).total).toBe(1)
    expect((await service.listEvents({ keyword: 'x' })).items[0].accountName).toBe('X')
    await service.clearEvents()
    expect((await service.listEvents()).total).toBe(0)
  })
})

describe('isUpstreamError', () => {
  it('上游响应或网络错误才算', () => {
    expect(service.isUpstreamError({ response: { status: 502 } })).toBe(true)
    expect(service.isUpstreamError({ code: 'ECONNRESET' })).toBe(true)
    expect(service.isUpstreamError({ code: 'ETIMEDOUT' })).toBe(true)
    expect(service.isUpstreamError(new Error('No available accounts'))).toBe(false)
  })
})

describe('shiftDate', () => {
  it('跨月跨年', () => {
    expect(service.shiftDate('2026-01-01', -1)).toBe('2025-12-31')
    expect(service.shiftDate('2026-02-28', 1)).toBe('2026-03-01')
  })
})
