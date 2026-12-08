/**
 * Gemini / Antigravity 上游 usageMetadata → 中转计费口径。
 *
 * 上游命中隐式缓存时会在 usageMetadata 里返回 cachedContentTokenCount，且 promptTokenCount
 * 已经包含这部分（实测 Antigravity consumer 档：同一 21668 token 前缀第二次请求返回
 * cachedContentTokenCount=19611）。中转的计费口径与 Claude 一致——input 不含缓存、
 * 缓存读取单列——因此：
 *   inputTokens     = promptTokenCount - cachedContentTokenCount
 *   cacheReadTokens = cachedContentTokenCount
 *   cacheCreateTokens = 0（Gemini 隐式缓存没有单独的写入计费项）
 * 这样 recordUsage 的 totalTokens 与改动前保持一致（prompt + candidates）。
 */

function toTokenCount(value) {
  const num = typeof value === 'string' ? Number(value) : value
  if (!Number.isFinite(num) || num <= 0) {
    return 0
  }
  return Math.floor(num)
}

/**
 * @param {object} usageMetadata 上游 usageMetadata（可能为 undefined）
 * @returns {{promptTokens:number, outputTokens:number, cachedTokens:number,
 *            inputTokens:number, outputTokensForBilling:number,
 *            cacheCreateTokens:number, cacheReadTokens:number, totalTokens:number}}
 */
function resolveGeminiUsageTokens(usageMetadata) {
  const promptTokens = toTokenCount(usageMetadata?.promptTokenCount)
  const outputTokens = toTokenCount(usageMetadata?.candidatesTokenCount)
  // 防御：上游若返回大于 prompt 的缓存数，按 prompt 封顶，避免 input 变负
  const cachedTokens = Math.min(toTokenCount(usageMetadata?.cachedContentTokenCount), promptTokens)
  const totalTokens = toTokenCount(usageMetadata?.totalTokenCount) || promptTokens + outputTokens

  return {
    promptTokens,
    outputTokens,
    cachedTokens,
    inputTokens: promptTokens - cachedTokens,
    cacheCreateTokens: 0,
    cacheReadTokens: cachedTokens,
    totalTokens
  }
}

module.exports = { resolveGeminiUsageTokens }
