/**
 * Antigravity 订阅用量窗口解析。
 *
 * 上游 v1internal:retrieveUserQuotaSummary（agy CLI 展示配额进度用的接口）的响应：
 *   {
 *     description: '...',
 *     groups: [
 *       {
 *         displayName: 'Gemini Models',
 *         description: 'Models within this group: Gemini 4 Neon, ...',
 *         buckets: [
 *           { bucketId: 'gemini-5h', displayName: 'Five Hour Limit Remaining', window: '5h',
 *             resetTime: '2026-12-08T10:49:59Z', remainingFraction: 0.9755168,
 *             description: 'You have used some of your 5-hour limit, ...' },
 *           { bucketId: 'gemini-weekly', window: 'weekly', resetTime: '...', remainingFraction: 0.9366458 }
 *         ]
 *       },
 *       { displayName: '3P Models', buckets: [ { bucketId: '3p-5h', window: '5h', remainingFraction: 1 } ] }
 *     ]
 *   }
 * 这就是账号的「订阅使用量」窗口（5 小时 / 周），与 Claude OAuth 的 5h / 7d 用量条同构。
 */

function clamp01(value) {
  if (!Number.isFinite(value)) {
    return null
  }
  if (value < 0) {
    return 0
  }
  if (value > 1) {
    return 1
  }
  return value
}

function round2(value) {
  if (!Number.isFinite(value)) {
    return null
  }
  return Math.round(value * 100) / 100
}

function toFraction(value) {
  const num = typeof value === 'string' ? Number(value) : value
  return Number.isFinite(num) ? clamp01(num) : null
}

const WINDOW_LABELS = {
  '5h': '5h',
  weekly: '周限',
  daily: '日限'
}

/**
 * @param {object} quotaSummary antigravityClient.retrieveUserQuotaSummary 的原始响应
 * @returns {Array<object>} 窗口列表；无有效数据时返回空数组
 */
function parseAntigravitySubscriptionUsage(quotaSummary) {
  const groups = Array.isArray(quotaSummary?.groups) ? quotaSummary.groups : []
  const windows = []

  for (const group of groups) {
    const buckets = Array.isArray(group?.buckets) ? group.buckets : []
    for (const bucket of buckets) {
      const remainingFraction = toFraction(bucket?.remainingFraction)
      if (remainingFraction === null) {
        continue
      }

      const window = typeof bucket?.window === 'string' ? bucket.window : null
      const remainingPercent = round2(remainingFraction * 100)

      windows.push({
        bucketId: bucket?.bucketId || null,
        window,
        label: WINDOW_LABELS[window] || bucket?.displayName || window || '限额',
        group: group?.displayName || '',
        groupDescription: group?.description || '',
        remainingFraction,
        remainingPercent,
        usedPercent: round2(100 - remainingPercent),
        resetTime:
          typeof bucket?.resetTime === 'string' && bucket.resetTime.trim()
            ? bucket.resetTime
            : null,
        description: bucket?.description || ''
      })
    }
  }

  return windows
}

// 订阅用量快照的持久化字段：写在 gemini_account:<id> hash 上。
// 进程内缓存在重启后清空，持久化后账户列表首屏可直接带出用量条，不必等 /usage 打上游。
const SUBSCRIPTION_USAGE_SNAPSHOT_FIELD = 'subscriptionUsageSnapshot'

/**
 * @param {{ windows: Array<object>, updatedAt?: string }} usage fetchSubscriptionUsage 的结果
 * @returns {string|null} 可写入 hash 的 JSON；结构不合法时返回 null（不写）
 */
function serializeSubscriptionUsageSnapshot(usage) {
  if (!usage || !Array.isArray(usage.windows)) {
    return null
  }
  return JSON.stringify({
    windows: usage.windows,
    updatedAt: typeof usage.updatedAt === 'string' ? usage.updatedAt : null
  })
}

/**
 * 解析 hash 中的快照字段。缺失或损坏时返回 null：列表照常展示，只是暂无用量条。
 * @param {string} raw
 * @param {string|null} accountId
 */
function parseSubscriptionUsageSnapshot(raw, accountId = null) {
  if (!raw || typeof raw !== 'string') {
    return null
  }
  try {
    const data = JSON.parse(raw)
    if (!data || !Array.isArray(data.windows)) {
      return null
    }
    return {
      accountId,
      windows: data.windows,
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null
    }
  } catch (error) {
    return null
  }
}

/**
 * 快照距今的毫秒数；没有可解析的 updatedAt 时视为无限旧（必然过期）。
 */
function getSubscriptionUsageSnapshotAgeMs(snapshot, now = Date.now()) {
  const ts = Date.parse(snapshot?.updatedAt || '')
  return Number.isFinite(ts) ? Math.max(0, now - ts) : Infinity
}

module.exports = {
  parseAntigravitySubscriptionUsage,
  SUBSCRIPTION_USAGE_SNAPSHOT_FIELD,
  serializeSubscriptionUsageSnapshot,
  parseSubscriptionUsageSnapshot,
  getSubscriptionUsageSnapshotAgeMs
}
