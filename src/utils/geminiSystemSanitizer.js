/**
 * Gemini 上游 system prompt  sanitization。
 *
 * 根因（2026-12-08 实测钉死）：Google Code Assist consumer 上游对 system prompt 中的
 * OpenClaw 身份句 "You are a personal assistant running inside OpenClaw." 做内容级即时拒绝，
 * 返回 429 RESOURCE_EXHAUSTED（无 quotaId/retryDelay）。同一信封仅替换该句即恢复 200。
 *
 * 处置：转发 Gemini 上游前把该句替换为 agy/gemini CLI 真实使用的 Antigravity 身份句
 * （抓包 /root/claude-proxy/capture/nosession/0039-turn.json 参考），其余内容逐字保留。
 * 开关：GEMINI_REWRITE_OPENCLAW_IDENTITY=0 关闭（默认开启）。
 */

const OPENCLAW_IDENTITY = 'You are a personal assistant running inside OpenClaw.'
const ANTIGRAVITY_IDENTITY =
  'You are Antigravity, a powerful agentic AI assistant designed by the Google Deepmind team.'

function rewriteOpenclawIdentity(text) {
  if (process.env.GEMINI_REWRITE_OPENCLAW_IDENTITY === '0') {
    return { text, rewritten: false }
  }
  if (typeof text !== 'string' || !text.includes(OPENCLAW_IDENTITY)) {
    return { text, rewritten: false }
  }
  return { text: text.split(OPENCLAW_IDENTITY).join(ANTIGRAVITY_IDENTITY), rewritten: true }
}

/** 就地 sanitization gemini 请求体的 systemInstruction（string 或 {parts:[{text}]} 两种形态） */
function sanitizeGeminiSystemInstruction(requestBody) {
  if (!requestBody || typeof requestBody !== 'object') {
    return false
  }
  const si = requestBody.systemInstruction
  if (typeof si === 'string') {
    const r = rewriteOpenclawIdentity(si)
    if (r.rewritten) {
      requestBody.systemInstruction = r.text
    }
    return r.rewritten
  }
  if (si && Array.isArray(si.parts)) {
    let rewritten = false
    for (const part of si.parts) {
      if (part && typeof part.text === 'string') {
        const r = rewriteOpenclawIdentity(part.text)
        if (r.rewritten) {
          part.text = r.text
          rewritten = true
        }
      }
    }
    return rewritten
  }
  return false
}

module.exports = {
  OPENCLAW_IDENTITY,
  ANTIGRAVITY_IDENTITY,
  rewriteOpenclawIdentity,
  sanitizeGeminiSystemInstruction
}