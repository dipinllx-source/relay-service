/**
 * Antigravity 订阅用量窗口（groups[].buckets[]）解析单元测试。
 */
const {
  parseAntigravitySubscriptionUsage,
  serializeSubscriptionUsageSnapshot,
  parseSubscriptionUsageSnapshot,
  getSubscriptionUsageSnapshotAgeMs
} = require('../src/utils/geminiSubscriptionUsage')

const sampleResponse = {
  models: { 'gemini-4-neon': { quotaInfo: { remainingFraction: 0.5 } } },
  groups: [
    {
      displayName: 'Gemini Models',
      description: 'Models within this group: Gemini 4 Neon',
      buckets: [
        {
          bucketId: 'gemini-5h',
          displayName: 'Five Hour Limit Remaining',
          window: '5h',
          resetTime: '2026-12-08T10:49:59Z',
          remainingFraction: 0.9755168,
          description: 'You have used some of your 5-hour limit.'
        },
        {
          bucketId: 'gemini-weekly',
          displayName: 'Weekly Limit Remaining',
          window: 'weekly',
          resetTime: '2026-12-12T10:49:59Z',
          remainingFraction: 0.9366458
        }
      ]
    },
    {
      displayName: '3P Models',
      buckets: [
        {
          bucketId: '3p-5h',
          window: '5h',
          resetTime: '2026-12-08T10:49:59Z',
          remainingFraction: 1
        }
      ]
    }
  ]
}

describe('parseAntigravitySubscriptionUsage', () => {
  it('解析出 5h 与周限窗口，并换算已用百分比', () => {
    const windows = parseAntigravitySubscriptionUsage(sampleResponse)
    expect(windows).toHaveLength(3)

    expect(windows[0]).toMatchObject({
      bucketId: 'gemini-5h',
      window: '5h',
      label: '5h',
      group: 'Gemini Models',
      groupDescription: 'Models within this group: Gemini 4 Neon',
      resetTime: '2026-12-08T10:49:59Z',
      remainingFraction: 0.9755168
    })
    expect(windows[0].remainingPercent).toBe(97.55)
    expect(windows[0].usedPercent).toBe(2.45)

    expect(windows[1]).toMatchObject({ bucketId: 'gemini-weekly', window: 'weekly', label: '周限' })
    expect(windows[1].remainingPercent).toBe(93.66)
    expect(windows[1].usedPercent).toBe(6.34)

    // 未使用的窗口：剩余 100%，已用 0
    expect(windows[2].remainingPercent).toBe(100)
    expect(windows[2].usedPercent).toBe(0)
  })

  it('无 groups / 非法输入返回空数组', () => {
    expect(parseAntigravitySubscriptionUsage(undefined)).toEqual([])
    expect(parseAntigravitySubscriptionUsage({})).toEqual([])
    expect(parseAntigravitySubscriptionUsage({ groups: 'nope' })).toEqual([])
    expect(parseAntigravitySubscriptionUsage({ groups: [{ displayName: 'x' }] })).toEqual([])
  })

  it('跳过缺少 remainingFraction 的 bucket', () => {
    const windows = parseAntigravitySubscriptionUsage({
      groups: [
        {
          displayName: 'G',
          buckets: [
            { bucketId: 'a', window: '5h' },
            { bucketId: 'b', window: '5h', remainingFraction: 'not-a-number' },
            { bucketId: 'c', window: '5h', remainingFraction: '0.25' }
          ]
        }
      ]
    })
    expect(windows).toHaveLength(1)
    expect(windows[0].bucketId).toBe('c')
    expect(windows[0].remainingPercent).toBe(25)
    expect(windows[0].usedPercent).toBe(75)
  })

  it('remainingFraction 越界时钳制到 [0,1]', () => {
    const windows = parseAntigravitySubscriptionUsage({
      groups: [
        {
          buckets: [
            { bucketId: 'high', window: '5h', remainingFraction: 1.5 },
            { bucketId: 'low', window: '5h', remainingFraction: -0.2 }
          ]
        }
      ]
    })
    expect(windows[0].remainingFraction).toBe(1)
    expect(windows[0].usedPercent).toBe(0)
    expect(windows[1].remainingFraction).toBe(0)
    expect(windows[1].usedPercent).toBe(100)
  })

  it('未知窗口类型回退上游 displayName / window / 默认文案', () => {
    const windows = parseAntigravitySubscriptionUsage({
      groups: [
        {
          buckets: [
            {
              bucketId: 'x',
              window: 'monthly',
              displayName: 'Monthly Limit',
              remainingFraction: 0.5
            },
            { bucketId: 'y', remainingFraction: 0.5 }
          ]
        }
      ]
    })
    expect(windows[0].label).toBe('Monthly Limit')
    expect(windows[1].label).toBe('限额')
    expect(windows[1].window).toBeNull()
    expect(windows[1].resetTime).toBeNull()
  })
})

describe('订阅用量快照持久化（serialize / parse）', () => {
  const usage = {
    accountId: 'acc-1',
    windows: [{ bucketId: 'gemini-5h', window: '5h', label: '5h', remainingFraction: 0.5 }],
    updatedAt: '2026-12-08T10:00:00.000Z'
  }

  it('序列化后可原样解析回来，accountId 由调用方指定', () => {
    const raw = serializeSubscriptionUsageSnapshot(usage)
    expect(typeof raw).toBe('string')
    expect(parseSubscriptionUsageSnapshot(raw, 'acc-1')).toEqual(usage)
  })

  it('结构不合法时不序列化', () => {
    expect(serializeSubscriptionUsageSnapshot(null)).toBeNull()
    expect(serializeSubscriptionUsageSnapshot({ windows: 'x' })).toBeNull()
  })

  it('缺失、损坏或结构不对的字段解析为 null', () => {
    expect(parseSubscriptionUsageSnapshot(undefined)).toBeNull()
    expect(parseSubscriptionUsageSnapshot('')).toBeNull()
    expect(parseSubscriptionUsageSnapshot('{bad json')).toBeNull()
    expect(parseSubscriptionUsageSnapshot('{"windows":null}')).toBeNull()
  })

  it('快照年龄按 updatedAt 计算，无时间戳视为无限旧', () => {
    const now = Date.parse('2026-12-08T10:03:00.000Z')
    expect(getSubscriptionUsageSnapshotAgeMs(usage, now)).toBe(3 * 60 * 1000)
    expect(getSubscriptionUsageSnapshotAgeMs({ windows: [] }, now)).toBe(Infinity)
    expect(getSubscriptionUsageSnapshotAgeMs(null, now)).toBe(Infinity)
  })
})
