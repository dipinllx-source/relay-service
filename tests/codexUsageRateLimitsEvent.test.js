const {
  extractCodexUsageFromRateLimitsEvent,
  extractCodexUsageHeaders
} = require('../src/utils/codexUsageHeaders')

describe('extractCodexUsageFromRateLimitsEvent（WS codex.rate_limits 帧）', () => {
  const now = 1797574000 * 1000

  it('prolite 只有周窗口：primary 写入，secondary:null 对齐 HTTP 口径写 0', () => {
    const snap = extractCodexUsageFromRateLimitsEvent(
      {
        type: 'codex.rate_limits',
        plan_type: 'prolite',
        rate_limits: {
          allowed: true,
          limit_reached: false,
          primary: {
            used_percent: 33,
            window_minutes: 10080,
            reset_after_seconds: 417045,
            reset_at: 1797991668
          },
          secondary: null
        }
      },
      now
    )
    expect(snap).toEqual({
      primaryUsedPercent: 33,
      primaryResetAfterSeconds: 417045,
      primaryWindowMinutes: 10080,
      secondaryUsedPercent: 0,
      secondaryResetAfterSeconds: 0,
      secondaryWindowMinutes: 0,
      primaryOverSecondaryPercent: null
    })
  })

  it('缺 reset_after_seconds 时用 reset_at 推算', () => {
    const snap = extractCodexUsageFromRateLimitsEvent(
      {
        rate_limits: {
          primary: { used_percent: 5, window_minutes: 300, reset_at: 1797574100 },
          secondary: { used_percent: 40, window_minutes: 10080, reset_after_seconds: 9000 }
        }
      },
      now
    )
    expect(snap.primaryResetAfterSeconds).toBe(100)
    expect(snap.secondaryUsedPercent).toBe(40)
    expect(snap.secondaryWindowMinutes).toBe(10080)
  })

  it('无 rate_limits 返回 null', () => {
    expect(extractCodexUsageFromRateLimitsEvent({ type: 'codex.rate_limits' })).toBeNull()
    expect(extractCodexUsageFromRateLimitsEvent(null)).toBeNull()
  })

  it('codex.response.metadata 的头里没有额度字段（实测只有 x-models-etag/x-codex-turn-state）', () => {
    expect(extractCodexUsageHeaders({ 'x-models-etag': 'e', 'x-codex-turn-state': 't' })).toBeNull()
  })
})
