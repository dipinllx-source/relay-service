// 缓存命中统计服务单元测试
// 覆盖：命中率口径、跳过无提示词/生图请求、明细裁剪、按天多维计数、开关、配置校验与即时裁剪、
//       报表（命中率、环比百分点、分布、Top、低命中样本）、概览趋势、明细筛选、当天存档到点重算

jest.mock('../src/utils/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  success: jest.fn()
}))

const mockConfig = { cacheStats: { enabled: true, maxRecords: 10, reportRetentionDays: 30 } }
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

const service = require('../src/services/cacheHitStatsService')

const usage = (over = {}) => ({
  model: 'gpt-6.2-sol',
  accountId: 'acc-1',
  accountType: 'openai',
  endpoint: '/openai/responses',
  stream: true,
  inputTokens: 200,
  cacheCreateTokens: 0,
  cacheReadTokens: 800,
  outputTokens: 50,
  ...over
})

beforeEach(async () => {
  mockData.clear()
  mockNow = '2026-12-18'
  mockHour = 10
  mockConfig.cacheStats = { enabled: true, maxRecords: 10, reportRetentionDays: 30 }
  await service.getSettings({ fresh: true })
})

describe('record', () => {
  it('命中率 = 缓存读取 ÷（输入 + 写入 + 读取），写入明细与多维计数', async () => {
    mockCommands.hset('openai:account:acc-1', 'name', 'Pro-5x')
    const entry = await service.record({ keyId: 'k1', keyName: 'Liuqing', usageRecord: usage() })
    expect(entry).toMatchObject({
      platform: 'openai',
      accountName: 'Pro-5x',
      apiKeyName: 'Liuqing',
      promptTokens: 1000,
      hitRate: 0.8
    })
    const d = mockCommands.hgetall(`${service.DAILY_PREFIX}2026-12-18`)
    expect(d).toMatchObject({
      req: '1',
      prompt: '1000',
      read: '800',
      create: '0',
      input: '200',
      output: '50',
      'bucket:lt95': '1',
      'p:openai:prompt': '1000',
      'm:gpt-6.2-sol:read': '800',
      'h:10:req': '1',
      'a:acc-1:req': '1',
      'k:k1:read': '800',
      'meta:key:k1': 'Liuqing'
    })
  })

  it('Claude 的缓存写入计入分母；claude-official 归一为 claude', async () => {
    const entry = await service.record({
      keyId: 'k',
      usageRecord: usage({
        accountType: 'claude-official',
        model: 'claude-opus-5-5',
        inputTokens: 10,
        cacheCreateTokens: 990,
        cacheReadTokens: 0
      })
    })
    expect(entry).toMatchObject({ platform: 'claude', promptTokens: 1000, hitRate: 0 })
    const d = mockCommands.hgetall(`${service.DAILY_PREFIX}2026-12-18`)
    expect(d['bucket:zero']).toBe('1')
    expect(d['p:claude:create']).toBe('990')
  })

  it('无提示词、生图模型、关闭时都不记录', async () => {
    expect(
      await service.record({
        keyId: 'k',
        usageRecord: usage({ inputTokens: 0, cacheReadTokens: 0 })
      })
    ).toBeNull()
    expect(
      await service.record({ keyId: 'k', usageRecord: usage({ model: 'gpt-image-2' }) })
    ).toBeNull()
    await service.updateSettings({ enabled: false })
    expect(await service.record({ keyId: 'k', usageRecord: usage() })).toBeNull()
    expect(mockData.has(service.RECORDS_KEY)).toBe(false)
  })

  it('Key 名缺省时从 apikey hash 解析；明细按 maxRecords 裁剪', async () => {
    mockCommands.hset('apikey:k9', 'name', 'FromRedis')
    for (let i = 0; i < 12; i++) {
      await service.record({ keyId: 'k9', usageRecord: usage() })
    }
    expect(mockData.get(service.RECORDS_KEY)).toHaveLength(10)
    expect(JSON.parse(mockData.get(service.RECORDS_KEY)[0]).apiKeyName).toBe('FromRedis')
    expect(mockCommands.hget(`${service.DAILY_PREFIX}2026-12-18`, 'req')).toBe('12')
  })

  it('模型名含冒号也能正确汇总', async () => {
    await service.record({ keyId: 'k', usageRecord: usage({ model: 'org:model-x' }) })
    const report = await service.buildReport('2026-12-18')
    expect(report.topModels[0]).toMatchObject({ model: 'org:model-x', requests: 1, hitRate: 0.8 })
  })
})

describe('settings', () => {
  it('校验范围并即时裁剪', async () => {
    await expect(service.updateSettings({ maxRecords: 5 })).rejects.toMatchObject({
      statusCode: 400
    })
    await expect(service.updateSettings({ reportRetentionDays: 400 })).rejects.toMatchObject({
      statusCode: 400
    })
    await service.updateSettings({ maxRecords: 50 })
    for (let i = 0; i < 20; i++) {
      await service.record({ keyId: 'k', usageRecord: usage() })
    }
    const s = await service.updateSettings({ maxRecords: 10 })
    expect(s.maxRecords).toBe(10)
    expect(mockData.get(service.RECORDS_KEY)).toHaveLength(10)
  })

  it('配置文件缺省时用默认值', async () => {
    mockConfig.cacheStats = undefined
    expect(await service.getSettings({ fresh: true })).toMatchObject({
      enabled: true,
      maxRecords: 500,
      reportRetentionDays: 90
    })
  })
})

describe('reports', () => {
  it('命中率、环比百分点、分布、Top、低命中样本，保存后可列出', async () => {
    await service.updateSettings({ maxRecords: 100 })
    mockNow = '2026-12-17'
    await service.record({
      keyId: 'k1',
      keyName: 'A',
      usageRecord: usage({ inputTokens: 500, cacheReadTokens: 500 })
    })
    mockNow = '2026-12-18'
    mockHour = 3
    await service.record({ keyId: 'k1', keyName: 'A', usageRecord: usage() })
    mockHour = 4
    await service.record({
      keyId: 'k2',
      keyName: 'B',
      usageRecord: usage({ accountId: 'acc-2', inputTokens: 3000, cacheReadTokens: 0 })
    })

    const report = await service.generateReport('2026-12-18')
    expect(report).toMatchObject({
      date: '2026-12-18',
      requests: 2,
      promptTokens: 4000,
      cacheReadTokens: 800,
      hitRate: 0.2,
      previousHitRate: 0.5,
      previousRequests: 1,
      changePoints: -30
    })
    expect(report.distribution.find((b) => b.key === 'zero').count).toBe(1)
    expect(report.distribution.find((b) => b.key === 'lt95').count).toBe(1)
    expect(report.byHour[3]).toMatchObject({ requests: 1, hitRate: 0.8 })
    expect(report.byHour[4]).toMatchObject({ requests: 1, hitRate: 0 })
    expect(report.topAccounts[0]).toMatchObject({ id: 'acc-2', promptTokens: 3000 })
    expect(report.topApiKeys.map((k) => k.name)).toEqual(['B', 'A'])
    expect(report.byPlatform).toEqual([
      expect.objectContaining({ platform: 'openai', requests: 2 })
    ])
    expect(report.lowHitSamples).toHaveLength(1)
    expect(report.lowHitSamples[0]).toMatchObject({ apiKeyName: 'B', hitRate: 0 })

    expect((await service.getStoredReport('2026-12-18')).hitRate).toBe(0.2)
    expect(await service.listReports()).toEqual([
      expect.objectContaining({ date: '2026-12-18', requests: 2, hitRate: 0.2 })
    ])
  })

  it('无请求的日子也生成报表；命中率为 null', async () => {
    const r = await service.generateReport('2026-12-10')
    expect(r).toMatchObject({ requests: 0, hitRate: null, changePoints: null })
  })

  it('并发生成返回 409；非法日期 400', async () => {
    mockCommands.set('lock:cache_stats_report:2026-12-11', 'x')
    await expect(service.generateReport('2026-12-11')).rejects.toMatchObject({ statusCode: 409 })
    await expect(service.buildReport('20261218')).rejects.toMatchObject({ statusCode: 400 })
  })

  it('runDailyReport 默认生成昨天', async () => {
    expect((await service.runDailyReport()).date).toBe('2026-12-17')
  })
})

describe('overview / records', () => {
  it('概览含今日命中率、昨日与趋势；明细支持平台/模型/低命中/关键字筛选', async () => {
    await service.updateSettings({ maxRecords: 100 })
    mockNow = '2026-12-17'
    await service.record({ keyId: 'k', usageRecord: usage() })
    mockNow = '2026-12-18'
    await service.record({ keyId: 'k', keyName: 'Liuqing', usageRecord: usage() })
    await service.record({
      keyId: 'k',
      usageRecord: usage({ accountType: 'gemini', model: 'gemini-4-neon', cacheReadTokens: 0 })
    })

    const o = await service.getOverview({ days: 3 })
    expect(o.today).toMatchObject({ date: '2026-12-18', requests: 2, promptTokens: 1200 })
    expect(o.today.hitRate).toBeCloseTo(0.6667, 3)
    expect(o.yesterday).toEqual({ date: '2026-12-17', requests: 1, hitRate: 0.8 })
    expect(o.trend.map((d) => d.date)).toEqual(['2026-12-16', '2026-12-17', '2026-12-18'])
    expect(o.storedRecords).toBe(3)

    expect((await service.listRecords({ platform: 'gemini' })).total).toBe(1)
    expect((await service.listRecords({ model: 'gpt-6.2-sol', date: '2026-12-18' })).total).toBe(1)
    expect((await service.listRecords({ maxHitRate: 0.5 })).total).toBe(1)
    expect((await service.listRecords({ keyword: 'liuqing' })).total).toBe(1)
    await service.clearRecords()
    expect((await service.listRecords()).total).toBe(0)
  })
})

describe('trend by model / account', () => {
  it('14 天趋势按模型、按账户拆分，按提示词总量排序，缺失日补零', async () => {
    mockCommands.hset('openai:account:acc-7', 'name', 'Pro-5x')
    mockNow = '2026-12-17'
    await service.record({ keyId: 'k', usageRecord: usage({ model: 'm-a', accountId: 'acc-1' }) })
    mockNow = '2026-12-18'
    await service.record({
      keyId: 'k',
      usageRecord: usage({
        model: 'm-b',
        accountId: 'acc-7',
        inputTokens: 5000,
        cacheReadTokens: 5000
      })
    })
    await service.record({ keyId: 'k', usageRecord: usage({ model: 'm-a', accountId: 'acc-1' }) })

    const o = await service.getOverview({ days: 3 })
    expect(o.trendByModel.totalSeries).toBe(2)
    expect(o.trendByModel.series.map((s) => s.key)).toEqual(['m-b', 'm-a'])
    const ma = o.trendByModel.series[1]
    expect(ma.total).toMatchObject({ requests: 2, promptTokens: 2000, hitRate: 0.8 })
    expect(ma.days.map((d) => d.requests)).toEqual([0, 1, 1])
    expect(ma.days[0]).toMatchObject({ date: '2026-12-16', hitRate: null })

    expect(o.trendByAccount.series[0]).toMatchObject({
      key: 'acc-7',
      label: 'Pro-5x',
      platform: 'openai',
      total: { requests: 1, hitRate: 0.5 }
    })
    expect(o.trendByAccount.series[1].days[2]).toMatchObject({ date: '2026-12-18', hitRate: 0.8 })
  })
})
