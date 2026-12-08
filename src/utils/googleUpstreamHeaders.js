/**
 * Google（Gemini / Code Assist / Antigravity）上游请求头构造。
 *
 * 与 sub2api（Wei-Shaw/sub2api 0.2.25）的上游请求头完全对齐：
 * - Code Assist（Gemini CLI OAuth，cloudcode-pa v1internal:*）：
 *     Content-Type / Authorization / User-Agent: GeminiCLI/0.1.5 (Windows; AMD64)
 *     参考 internal/pkg/geminicli/constants.go、internal/repository/geminicli_codeassist_client.go、
 *     internal/service/gemini_messages_compat_service.go
 * - AI Studio API Key（generativelanguage）：
 *     Content-Type / X-Goog-Api-Key（Key 只放请求头，不再拼到 URL 的 ?key=）
 * - AI Studio OAuth Bearer（generativelanguage，无 projectId 的 OAuth 账户）：
 *     Content-Type / Authorization
 * - Antigravity（v1internal:*）：只设置 3 个头
 *     Content-Type / Authorization / User-Agent: antigravity/hub/<version> windows/amd64
 *     版本默认 2.23.0，可通过 ANTIGRAVITY_USER_AGENT_VERSION（x.y.z）覆盖
 *     参考 internal/pkg/antigravity/oauth.go、internal/pkg/antigravity/client.go
 *
 * 传输层默认值：sub2api 用 Go net/http 发请求，默认不发 Accept，Accept-Encoding 为 gzip。
 * axios 默认会追加 `Accept: application/json, text/plain, *\/*`、`User-Agent: axios/x.y.z`、
 * `Accept-Encoding: gzip, compress, deflate, br`，这里用 false 显式抑制 / 覆盖，使线上头与 sub2api 一致。
 * （axios 中 header 值为 false 表示不发送该头。）
 * 头名采用 Go 的规范化大小写（HTTP/1.1 线上即为该形式）。
 */

const GEMINI_CLI_USER_AGENT = 'GeminiCLI/0.1.5 (Windows; AMD64)'

const ANTIGRAVITY_DEFAULT_USER_AGENT_VERSION = '2.23.0'
const ANTIGRAVITY_USER_AGENT_VERSION_ENV = 'ANTIGRAVITY_USER_AGENT_VERSION'

const USER_AGENT_VERSION_PATTERN = /^\d+\.\d+\.\d+$/

function normalizeUserAgentVersion(version) {
  const trimmed = String(version || '').trim()
  if (!trimmed || !USER_AGENT_VERSION_PATTERN.test(trimmed)) {
    return ''
  }
  return trimmed
}

function getAntigravityUserAgentVersion() {
  return (
    normalizeUserAgentVersion(process.env[ANTIGRAVITY_USER_AGENT_VERSION_ENV]) ||
    ANTIGRAVITY_DEFAULT_USER_AGENT_VERSION
  )
}

function buildAntigravityUserAgent(version) {
  const resolved = normalizeUserAgentVersion(version) || getAntigravityUserAgentVersion()
  return `antigravity/hub/${resolved} windows/amd64`
}

// Go net/http 传输层默认：不发 Accept，Accept-Encoding: gzip；未显式设置 UA 时不带 axios UA
function transportDefaults({ keepUserAgent = false } = {}) {
  const headers = {
    Accept: false,
    'Accept-Encoding': 'gzip'
  }
  if (!keepUserAgent) {
    headers['User-Agent'] = false
  }
  return headers
}

/**
 * Code Assist（Gemini CLI OAuth）：loadCodeAssist / onboardUser / countTokens /
 * generateContent / streamGenerateContent / retrieveUserQuota 等 v1internal 端点
 */
function buildCodeAssistHeaders(accessToken) {
  return {
    ...transportDefaults({ keepUserAgent: true }),
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
    'User-Agent': GEMINI_CLI_USER_AGENT
  }
}

/**
 * AI Studio API Key（generativelanguage 及自定义 baseUrl）
 * @param {string} apiKey
 * @param {object} options - { body: boolean } GET 请求（如模型列表）不带 Content-Type
 */
function buildAiStudioApiKeyHeaders(apiKey, { body = true } = {}) {
  const headers = { ...transportDefaults() }
  if (body) {
    headers['Content-Type'] = 'application/json'
  }
  headers['X-Goog-Api-Key'] = apiKey
  return headers
}

/**
 * AI Studio OAuth Bearer（无 projectId 的 OAuth 账户直连 generativelanguage）
 * @param {string} accessToken
 * @param {object} options - { body: boolean } GET 请求不带 Content-Type
 */
function buildAiStudioBearerHeaders(accessToken, { body = true } = {}) {
  const headers = { ...transportDefaults() }
  if (body) {
    headers['Content-Type'] = 'application/json'
  }
  headers.Authorization = `Bearer ${accessToken}`
  return headers
}

/**
 * Antigravity v1internal 端点（generateContent / streamGenerateContent / countTokens /
 * fetchAvailableModels / loadCodeAssist / onboardUser / retrieveUserQuotaSummary）
 * 与 sub2api 一致只设置 Content-Type / Authorization / User-Agent 三个头。
 */
function buildAntigravityHeaders(accessToken) {
  return {
    ...transportDefaults({ keepUserAgent: true }),
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
    'User-Agent': buildAntigravityUserAgent()
  }
}

// agy CLI（consumer 档）真实线上 UA：antigravity/cli/<ver> (aidev_client; os_type=linux;
// arch=amd64; cl=<build>; auth_method=consumer)。抓包证实 consumer  companion project
// 只在该 cli profile 下被 daily-cloudcode-pa（非 sandbox）接受；hub UA 会 404/429。
const ANTIGRAVITY_CLI_DEFAULT_VERSION = '1.5.23'
const ANTIGRAVITY_CLI_DEFAULT_BUILD = '1035033525'

function buildAntigravityCliUserAgent() {
  const override = String(process.env.ANTIGRAVITY_CLI_USER_AGENT || '').trim()
  if (override) {
    return override
  }
  const version =
    normalizeUserAgentVersion(process.env.ANTIGRAVITY_CLI_VERSION) || ANTIGRAVITY_CLI_DEFAULT_VERSION
  const build = String(process.env.ANTIGRAVITY_CLI_BUILD || '').trim() || ANTIGRAVITY_CLI_DEFAULT_BUILD
  return `antigravity/cli/${version} (aidev_client; os_type=linux; arch=amd64; cl=${build}; auth_method=consumer)`
}

function buildAntigravityCliHeaders(accessToken) {
  return {
    ...transportDefaults({ keepUserAgent: true }),
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
    'User-Agent': buildAntigravityCliUserAgent()
  }
}

module.exports = {
  GEMINI_CLI_USER_AGENT,
  ANTIGRAVITY_DEFAULT_USER_AGENT_VERSION,
  ANTIGRAVITY_USER_AGENT_VERSION_ENV,
  normalizeUserAgentVersion,
  getAntigravityUserAgentVersion,
  buildAntigravityUserAgent,
  buildCodeAssistHeaders,
  buildAiStudioApiKeyHeaders,
  buildAiStudioBearerHeaders,
  buildAntigravityHeaders,
  buildAntigravityCliUserAgent,
  buildAntigravityCliHeaders
}
