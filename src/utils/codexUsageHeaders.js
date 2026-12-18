// Codex 聊天额度响应头解析（x-codex-primary-* / x-codex-secondary-*）
// 业务链路（openaiRoutes）与空闲账号用量探测（openaiRelayService）共用，避免两份解析逻辑漂移。

function normalizeHeaders(headers = {}) {
  if (!headers || typeof headers !== 'object') {
    return {}
  }
  const normalized = {}
  for (const [key, value] of Object.entries(headers)) {
    if (!key) {
      continue
    }
    normalized[key.toLowerCase()] = Array.isArray(value) ? value[0] : value
  }
  return normalized
}

function toNumberSafe(value) {
  if (value === undefined || value === null || value === '') {
    return null
  }
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function extractCodexUsageHeaders(headers) {
  const normalized = normalizeHeaders(headers)
  if (!normalized || Object.keys(normalized).length === 0) {
    return null
  }

  const snapshot = {
    primaryUsedPercent: toNumberSafe(normalized['x-codex-primary-used-percent']),
    primaryResetAfterSeconds: toNumberSafe(normalized['x-codex-primary-reset-after-seconds']),
    primaryWindowMinutes: toNumberSafe(normalized['x-codex-primary-window-minutes']),
    secondaryUsedPercent: toNumberSafe(normalized['x-codex-secondary-used-percent']),
    secondaryResetAfterSeconds: toNumberSafe(normalized['x-codex-secondary-reset-after-seconds']),
    secondaryWindowMinutes: toNumberSafe(normalized['x-codex-secondary-window-minutes']),
    primaryOverSecondaryPercent: toNumberSafe(
      normalized['x-codex-primary-over-secondary-limit-percent']
    )
  }

  const hasData = Object.values(snapshot).some((value) => value !== null)
  return hasData ? snapshot : null
}

// WS 链路的额度不在响应头里，而是单独一帧 codex.rate_limits：
//   {"type":"codex.rate_limits","rate_limits":{"limit_reached":false,
//     "primary":{"used_percent":33,"window_minutes":10080,"reset_after_seconds":417045,"reset_at":1797991668},
//     "secondary":null}}
// 转成与 extractCodexUsageHeaders 同形的快照，复用 updateCodexUsageSnapshot 写库。
function rateLimitWindowToSnapshot(win, nowMs) {
  if (!win || typeof win !== 'object') {
    return null
  }
  let resetAfter = toNumberSafe(win.reset_after_seconds)
  if (resetAfter === null) {
    const resetAt = toNumberSafe(win.reset_at)
    if (resetAt !== null) {
      resetAfter = Math.max(0, Math.round(resetAt - nowMs / 1000))
    }
  }
  return {
    usedPercent: toNumberSafe(win.used_percent),
    resetAfterSeconds: resetAfter,
    windowMinutes: toNumberSafe(win.window_minutes)
  }
}

function extractCodexUsageFromRateLimitsEvent(event, nowMs = Date.now()) {
  const rl = event && typeof event === 'object' ? event.rate_limits : null
  if (!rl || typeof rl !== 'object') {
    return null
  }
  const primary = rateLimitWindowToSnapshot(rl.primary, nowMs)
  const secondary = rateLimitWindowToSnapshot(rl.secondary, nowMs)
  const snapshot = {
    primaryUsedPercent: primary ? primary.usedPercent : null,
    primaryResetAfterSeconds: primary ? primary.resetAfterSeconds : null,
    primaryWindowMinutes: primary ? primary.windowMinutes : null,
    secondaryUsedPercent: secondary ? secondary.usedPercent : null,
    secondaryResetAfterSeconds: secondary ? secondary.resetAfterSeconds : null,
    secondaryWindowMinutes: secondary ? secondary.windowMinutes : null,
    primaryOverSecondaryPercent: null
  }
  // 上游明确给出 secondary:null（如 prolite 只有周窗口）时与 HTTP 头口径对齐写 0，
  // 避免套餐变化后残留旧的 secondary 窗口数据
  if (primary && rl.secondary === null) {
    snapshot.secondaryUsedPercent = 0
    snapshot.secondaryResetAfterSeconds = 0
    snapshot.secondaryWindowMinutes = 0
  }
  const hasData = Object.values(snapshot).some((value) => value !== null)
  return hasData ? snapshot : null
}

module.exports = {
  normalizeHeaders,
  toNumberSafe,
  extractCodexUsageHeaders,
  extractCodexUsageFromRateLimitsEvent
}
