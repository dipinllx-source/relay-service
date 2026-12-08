/**
 * fetchSubscriptionUsage 缓存行为：
 * - 成功拉取后把快照写回账户 hash（重启后列表首屏可直接带出用量条）
 * - 进程内缓存缺失时回退 Redis 快照，未过期则不打上游
 * - 同一账户并发请求只打一次上游
 */
const mockRedisClient = {
  exists: jest.fn(),
  hset: jest.fn()
}
jest.mock('../src/models/redis', () => ({ getClientSafe: () => mockRedisClient }))
jest.mock('../src/utils/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  success: jest.fn()
}))
jest.mock('../src/services/agyCredentialsService', () => ({
  findRootForAccount: jest.fn(),
  getAccessTokenForRoot: jest.fn(),
  getAccessToken: jest.fn()
}))
jest.mock('../src/services/antigravityClient', () => ({
  retrieveUserQuotaSummary: jest.fn()
}))

const agyCredentialsService = require('../src/services/agyCredentialsService')
const antigravityClient = require('../src/services/antigravityClient')
const geminiAccountService = require('../src/services/account/geminiAccountService')
const {
  SUBSCRIPTION_USAGE_SNAPSHOT_FIELD,
  parseSubscriptionUsageSnapshot
} = require('../src/utils/geminiSubscriptionUsage')

const quotaSummary = {
  groups: [
    {
      displayName: 'Gemini Models',
      buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.75 }]
    }
  ]
}

let seq = 0
const newAccount = (extra = {}) => ({
  id: `acc-${++seq}`,
  oauthProvider: 'antigravity',
  agyHome: '/opt/agy-accounts/agy-x',
  accessToken: 'account-token',
  refreshToken: '',
  ...extra
})

describe('fetchSubscriptionUsage 缓存与持久化', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    agyCredentialsService.getAccessToken.mockResolvedValue('agy-token')
    antigravityClient.retrieveUserQuotaSummary.mockResolvedValue(quotaSummary)
    mockRedisClient.exists.mockResolvedValue(1)
    mockRedisClient.hset.mockResolvedValue(1)
  })

  it('成功拉取后把快照写回账户 hash 的单个字段', async () => {
    const account = newAccount()
    const usage = await geminiAccountService.fetchSubscriptionUsage(account)

    expect(usage.windows).toHaveLength(1)
    expect(usage.windows[0].usedPercent).toBe(25)
    expect(mockRedisClient.hset).toHaveBeenCalledTimes(1)
    const [key, field, raw] = mockRedisClient.hset.mock.calls[0]
    expect(key).toBe(`gemini_account:${account.id}`)
    expect(field).toBe(SUBSCRIPTION_USAGE_SNAPSHOT_FIELD)
    expect(parseSubscriptionUsageSnapshot(raw, account.id)).toEqual(usage)
  })

  it('账户已被删除时不回写快照', async () => {
    mockRedisClient.exists.mockResolvedValue(0)
    await geminiAccountService.fetchSubscriptionUsage(newAccount())
    expect(mockRedisClient.hset).not.toHaveBeenCalled()
  })

  it('进程内缓存缺失时使用未过期的 Redis 快照，不打上游', async () => {
    const stored = {
      windows: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.5 }],
      updatedAt: new Date(Date.now() - 60 * 1000).toISOString()
    }
    const account = newAccount({ [SUBSCRIPTION_USAGE_SNAPSHOT_FIELD]: JSON.stringify(stored) })

    const usage = await geminiAccountService.fetchSubscriptionUsage(account)

    expect(antigravityClient.retrieveUserQuotaSummary).not.toHaveBeenCalled()
    expect(usage).toEqual({ accountId: account.id, ...stored })
  })

  it('Redis 快照已过期时重新拉取', async () => {
    const stored = {
      windows: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.5 }],
      updatedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString()
    }
    const account = newAccount({ [SUBSCRIPTION_USAGE_SNAPSHOT_FIELD]: JSON.stringify(stored) })

    const usage = await geminiAccountService.fetchSubscriptionUsage(account)

    expect(antigravityClient.retrieveUserQuotaSummary).toHaveBeenCalledTimes(1)
    expect(usage.windows[0].remainingFraction).toBe(0.75)
  })

  it('上游失败时回退旧快照', async () => {
    const stored = {
      windows: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.5 }],
      updatedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString()
    }
    const account = newAccount({ [SUBSCRIPTION_USAGE_SNAPSHOT_FIELD]: JSON.stringify(stored) })
    antigravityClient.retrieveUserQuotaSummary.mockRejectedValue(new Error('upstream down'))

    const usage = await geminiAccountService.fetchSubscriptionUsage(account)

    expect(usage).toEqual({ accountId: account.id, ...stored })
    expect(mockRedisClient.hset).not.toHaveBeenCalled()
  })

  it('同一账户并发请求只打一次上游', async () => {
    let release
    antigravityClient.retrieveUserQuotaSummary.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(quotaSummary)
        })
    )
    const account = newAccount()

    const first = geminiAccountService.fetchSubscriptionUsage(account)
    const second = geminiAccountService.fetchSubscriptionUsage(account)
    await new Promise((resolve) => setImmediate(resolve))
    release()
    const [a, b] = await Promise.all([first, second])

    expect(antigravityClient.retrieveUserQuotaSummary).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
  })
})
