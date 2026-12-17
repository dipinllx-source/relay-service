jest.mock('../src/models/redis', () => ({
  getClientSafe: jest.fn(),
  scanKeys: jest.fn()
}))

const redis = require('../src/models/redis')
const { usageDates, dailyModelKeys } = require('../src/services/apiKeyUsageRange')

describe('API Key reporting dates', () => {
  test.each([
    ['today', '2026-12-17', '2026-12-17', 1],
    ['daily', '2026-12-17', '2026-12-17', 1],
    ['7days', '2026-12-17', '2026-12-11', 7],
    ['30days', '2026-12-17', '2026-11-18', 30],
    ['7days', '2027-01-01', '2026-12-26', 7],
    ['30days', '2024-03-01', '2024-02-01', 30]
  ])('%s ending %s', (period, today, start, count) => {
    const dates = usageDates(period, today)
    expect(new Set(dates).size).toBe(count)
    expect(dates[0]).toBe(start)
    expect(dates[dates.length - 1]).toBe(today)
  })

  test('custom ranges are inclusive and bounded', () => {
    const custom = (a, b) => usageDates('custom', '2026-12-17', a, b)
    expect(custom('2026-11-30', '2026-12-01')).toEqual(['2026-11-30', '2026-12-01'])
    expect(custom('2026-12-17', '2026-12-17')).toEqual(['2026-12-17'])
    expect(custom('2026-12-17', '2026-12-16')).toBeNull()
    expect(custom('2026-02-29', '2026-03-01')).toBeNull()
    expect(custom('2026-01-01', '2027-01-01')).toBeNull()
    expect(custom('2026-01-01', '2026-12-31')).toHaveLength(365)
  })

  test('isolates keys, preserves colons, skips duplicate and out-of-range fallback rows', async () => {
    const pipeline = {
      smembers: jest.fn(),
      exec: async () => [
        [null, ['a:model:v1', 'b:model:v2', 'c:other']],
        [null, []]
      ]
    }
    redis.getClientSafe.mockReturnValue({ pipeline: () => pipeline })
    redis.scanKeys.mockResolvedValue([
      'usage:a:model:daily:m:2026-12-01',
      'usage:a:model:daily:m:2026-12-01',
      'usage:a:model:daily:m:2026-12-02',
      'usage:c:model:daily:m:2026-12-01'
    ])
    const keys = await dailyModelKeys(['a', 'b', 'empty'], ['2026-11-30', '2026-12-01'])
    expect([...keys.get('a')]).toEqual([
      'usage:a:model:daily:model:v1:2026-11-30',
      'usage:a:model:daily:m:2026-12-01'
    ])
    expect([...keys.get('b')]).toEqual(['usage:b:model:daily:model:v2:2026-11-30'])
    expect(keys.has('c')).toBe(false)
    expect(keys.get('empty').size).toBe(0)
  })
})
