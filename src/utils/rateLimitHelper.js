const redis = require('../models/redis')
const pricingService = require('../services/pricingService')
const CostCalculator = require('./costCalculator')

function toNumber(value) {
  const num = Number(value)
  return Number.isFinite(num) ? num : 0
}

// keyId 和 accountType 用于计算倍率成本
// preCalculatedCost: 可选的 { realCost, ratedCost }，由调用方提供以避免重复计算
async function updateRateLimitCounters(
  rateLimitInfo,
  usageSummary,
  model,
  keyId = null,
  accountType = null,
  preCalculatedCost = null
) {
  if (!rateLimitInfo) {
    return { totalTokens: 0, totalCost: 0, ratedCost: 0 }
  }

  const client = redis.getClient()
  if (!client) {
    throw new Error('Redis 未连接，无法更新限流计数')
  }

  const inputTokens = toNumber(usageSummary.inputTokens)
  const outputTokens = toNumber(usageSummary.outputTokens)
  const cacheCreateTokens = toNumber(usageSummary.cacheCreateTokens)
  const cacheReadTokens = toNumber(usageSummary.cacheReadTokens)

  const totalTokens = inputTokens + outputTokens + cacheCreateTokens + cacheReadTokens

  if (totalTokens > 0 && rateLimitInfo.tokenCountKey) {
    await client.incrby(rateLimitInfo.tokenCountKey, Math.round(totalTokens))
  }

  let totalCost = 0
  let ratedCost = 0

  if (
    preCalculatedCost &&
    typeof preCalculatedCost.ratedCost === 'number' &&
    preCalculatedCost.ratedCost > 0
  ) {
    // 使用调用方已计算好的费用（避免重复计算，且能正确处理 1h 缓存、Fast Mode 等特殊计费）
    // eslint-disable-next-line prefer-destructuring
    ratedCost = preCalculatedCost.ratedCost
    totalCost = preCalculatedCost.realCost || 0
  } else if (
    preCalculatedCost &&
    typeof preCalculatedCost.realCost === 'number' &&
    preCalculatedCost.realCost > 0
  ) {
    // 有 realCost 但 ratedCost 为 0 或缺失，使用 realCost
    totalCost = preCalculatedCost.realCost
    ratedCost = preCalculatedCost.realCost
  } else {
    // Legacy fallback：调用方未提供费用时自行计算（不支持 1h 缓存等特殊计费）
    const usagePayload = {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_creation_input_tokens: cacheCreateTokens,
      cache_read_input_tokens: cacheReadTokens
    }

    try {
      const costInfo = pricingService.calculateCost(usagePayload, model)
      const { totalCost: calculatedCost } = costInfo || {}
      if (typeof calculatedCost === 'number') {
        totalCost = calculatedCost
      }
    } catch (error) {
      // 忽略此处错误，后续使用备用计算
      totalCost = 0
    }

    if (totalCost === 0) {
      try {
        const fallback = CostCalculator.calculateCost(usagePayload, model)
        const { costs } = fallback || {}
        if (costs && typeof costs.total === 'number') {
          totalCost = costs.total
        }
      } catch (error) {
        totalCost = 0
      }
    }

    // 计算倍率成本（用于限流计数）
    ratedCost = totalCost
    if (totalCost > 0 && keyId) {
      try {
        const apiKeyService = require('../services/apiKeyService')
        const serviceRatesService = require('../services/serviceRatesService')
        const service = serviceRatesService.getService(accountType, model)
        ratedCost = await apiKeyService.calculateRatedCost(keyId, service, totalCost)
      } catch (error) {
        ratedCost = totalCost
      }
    }
  }

  if (ratedCost > 0 && rateLimitInfo.costCountKey) {
    await client.incrbyfloat(rateLimitInfo.costCountKey, ratedCost)
  }

  return { totalTokens, totalCost, ratedCost }
}

/**
 * 构造与 HTTP 中间件同口径的 rateLimitInfo，供非 Express 链路（WebSocket）复用。
 * 窗口键名、过期重置语义与 middleware/auth.js 保持一致；这里只做计数准备，
 * 是否超限由 checkRateLimitExceeded 判定，调用方决定如何拒绝。
 * 无窗口限流配置时返回 null（updateRateLimitCounters 对 null 直接短路）。
 */
async function buildRateLimitInfo(apiKeyData) {
  const rateLimitWindow = apiKeyData?.rateLimitWindow || 0
  const rateLimitRequests = apiKeyData?.rateLimitRequests || 0
  const rateLimitCost = apiKeyData?.rateLimitCost || 0
  const tokenLimit = parseInt(apiKeyData?.tokenLimit) || 0
  const hasRateLimits =
    rateLimitWindow > 0 && (rateLimitRequests > 0 || tokenLimit > 0 || rateLimitCost > 0)
  if (!hasRateLimits) {
    return null
  }

  const client = redis.getClient()
  if (!client) {
    return null
  }

  const keyId = apiKeyData.id
  const windowStartKey = `rate_limit:window_start:${keyId}`
  const requestCountKey = `rate_limit:requests:${keyId}`
  const tokenCountKey = `rate_limit:tokens:${keyId}`
  const costCountKey = `rate_limit:cost:${keyId}`

  const now = Date.now()
  const windowDuration = rateLimitWindow * 60 * 1000

  let windowStart = await client.get(windowStartKey)
  if (!windowStart) {
    await client.set(windowStartKey, now, 'PX', windowDuration)
    await client.set(requestCountKey, 0, 'PX', windowDuration)
    await client.set(tokenCountKey, 0, 'PX', windowDuration)
    await client.set(costCountKey, 0, 'PX', windowDuration)
    windowStart = now
  } else {
    windowStart = parseInt(windowStart)
    if (now - windowStart >= windowDuration) {
      await client.set(windowStartKey, now, 'PX', windowDuration)
      await client.set(requestCountKey, 0, 'PX', windowDuration)
      await client.set(tokenCountKey, 0, 'PX', windowDuration)
      await client.set(costCountKey, 0, 'PX', windowDuration)
      windowStart = now
    }
  }

  const currentRequests = parseInt((await client.get(requestCountKey)) || '0')
  const currentTokens = parseInt((await client.get(tokenCountKey)) || '0')
  const currentCost = parseFloat((await client.get(costCountKey)) || '0')

  return {
    windowStart,
    windowDuration,
    requestCountKey,
    tokenCountKey,
    costCountKey,
    currentRequests,
    currentTokens,
    currentCost,
    rateLimitRequests,
    tokenLimit,
    rateLimitCost
  }
}

/**
 * 判定是否已超限。返回 { exceeded, message }，message 可直接回给客户端。
 */
function checkRateLimitExceeded(info) {
  if (!info) {
    return { exceeded: false, message: null }
  }
  const resetTime = new Date(info.windowStart + info.windowDuration)
  const remainingMinutes = Math.ceil((resetTime.getTime() - Date.now()) / 60000)
  if (info.rateLimitRequests > 0 && info.currentRequests >= info.rateLimitRequests) {
    return {
      exceeded: true,
      message: `已达到请求次数限制 (${info.currentRequests}/${info.rateLimitRequests})，将在 ${remainingMinutes} 分钟后重置`
    }
  }
  if (info.tokenLimit > 0 && info.currentTokens >= info.tokenLimit) {
    return {
      exceeded: true,
      message: `已达到 Token 限制 (${info.currentTokens}/${info.tokenLimit})，将在 ${remainingMinutes} 分钟后重置`
    }
  }
  if (info.rateLimitCost > 0 && info.currentCost >= info.rateLimitCost) {
    return {
      exceeded: true,
      message: `已达到费用限制 ($${info.currentCost.toFixed(2)}/$${info.rateLimitCost})，将在 ${remainingMinutes} 分钟后重置`
    }
  }
  return { exceeded: false, message: null }
}

module.exports = {
  updateRateLimitCounters,
  buildRateLimitInfo,
  checkRateLimitExceeded
}
