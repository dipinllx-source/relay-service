import request from '@/utils/request'
import { APP_CONFIG } from '@/utils/tools'

// 模型
export const getModelsApi = () => request({ url: '/apiStats/models', method: 'GET' })

// 模型价格管理
export const getModelPricingApi = () => request({ url: '/admin/models/pricing', method: 'GET' })
export const getOfficialModelPricingApi = () =>
  request({ url: '/admin/models/pricing/official', method: 'GET' })
export const getModelPricingStatusApi = () =>
  request({ url: '/admin/models/pricing/status', method: 'GET' })
export const refreshModelPricingApi = () =>
  request({ url: '/admin/models/pricing/refresh', method: 'POST' })

// 模型清单管理（上游模型列表：全局日更 + 手动强制刷新）
export const getModelCatalogApi = () => request({ url: '/admin/models/catalog', method: 'GET' })
export const getModelCatalogStatusApi = () =>
  request({ url: '/admin/models/catalog/status', method: 'GET' })
export const refreshModelCatalogApi = () =>
  request({ url: '/admin/models/catalog/refresh', method: 'POST' })

// API Stats
export const getKeyIdApi = (apiKey) =>
  request({ url: '/apiStats/api/get-key-id', method: 'POST', data: { apiKey } })
export const getUserStatsApi = (apiId) =>
  request({ url: '/apiStats/api/user-stats', method: 'POST', data: { apiId } })
export const getUserModelStatsApi = (apiId, period = 'daily') =>
  request({ url: '/apiStats/api/user-model-stats', method: 'POST', data: { apiId, period } })
export const getBatchStatsApi = (apiIds) =>
  request({ url: '/apiStats/api/batch-stats', method: 'POST', data: { apiIds } })
export const getBatchModelStatsApi = (apiIds, period = 'daily') =>
  request({ url: '/apiStats/api/batch-model-stats', method: 'POST', data: { apiIds, period } })

// 认证
export const loginApi = (data) => request({ url: '/web/auth/login', method: 'POST', data })
export const getAuthUserApi = () => request({ url: '/web/auth/user', method: 'GET' })
export const changePasswordApi = (data) =>
  request({ url: '/web/auth/change-password', method: 'POST', data })

// OEM 设置
export const getOemSettingsApi = () => request({ url: '/admin/oem-settings', method: 'GET' })
export const updateOemSettingsApi = (data) =>
  request({ url: '/admin/oem-settings', method: 'PUT', data })

// 服务倍率配置（公开接口）
export const getServiceRatesApi = () => request({ url: '/apiStats/service-rates', method: 'GET' })

// 🔒 HTTPS 状态（只读）
export const getHttpsStatusApi = () => request({ url: '/admin/https/status', method: 'GET' })

// 🗄️ 元数据存储健康状态（只读）—— StorageHealthSection 使用
export const getStorageStatus = () => request({ url: '/admin/storage/status', method: 'GET' })

// 🗄️ 备份：导出摘要（各类条目数）
export const getBackupSummaryApi = () => request({ url: '/admin/backup/summary', method: 'GET' })

// 🗄️ 备份：导出为 JSON 文件（blob 下载，保留 Authorization 头）
export const exportBackupApi = async () => {
  const axios = (await import('axios')).default
  const token = localStorage.getItem('authToken')
  const resp = await axios.get(`${APP_CONFIG.apiPrefix}/admin/backup/export`, {
    responseType: 'blob',
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  })
  return resp
}

// 🗄️ 备份：导入（body 为备份 JSON，服务端跳过冲突）
export const importBackupApi = (backup) =>
  request({ url: '/admin/backup/import', method: 'POST', data: backup })

// 🌐 本机网络端点（IPv4 / IPv6）—— 用于 API Key 复制配置时切换地址族
export const getNetworkEndpointsApi = () =>
  request({ url: '/admin/system/network-endpoints', method: 'GET' })
// 下载 ca.crt：使用 blob 响应并在前端触发下载，保留 Authorization 头
export const downloadCaCertApi = async () => {
  const axios = (await import('axios')).default
  const token = localStorage.getItem('authToken')
  const resp = await axios.get(`${APP_CONFIG.apiPrefix}/admin/https/ca`, {
    responseType: 'blob',
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  })
  return resp.data
}

// 仪表板
export const getDashboardApi = () => request({ url: '/admin/dashboard', method: 'GET' })
export const getTempUnavailableApi = () =>
  request({ url: '/admin/temp-unavailable', method: 'GET' })
export const getUsageCostsApi = (period) =>
  request({ url: `/admin/usage-costs?period=${period}`, method: 'GET' })
export const getUsageStatsApi = (url) => request({ url, method: 'GET' })
export const getRequestDetailsApi = (params) =>
  request({ url: '/admin/request-details', method: 'GET', params })
export const getRequestDetailBodyPreviewStatsApi = (config) =>
  request({ url: '/admin/request-details/body-preview-stats', method: 'GET', ...config })
export const purgeRequestDetailBodyPreviewApi = (config) =>
  request({ url: '/admin/request-details/body-preview-purge', method: 'POST', ...config })
export const getRequestDetailApi = (requestId) =>
  request({ url: `/admin/request-details/${requestId}`, method: 'GET' })

// 上游健康
export const getUpstreamHealthOverviewApi = (days = 14) =>
  request({ url: '/admin/upstream-health/overview', method: 'GET', params: { days } })
export const getUpstreamHealthEventsApi = (params) =>
  request({ url: '/admin/upstream-health/events', method: 'GET', params })
export const clearUpstreamHealthEventsApi = () =>
  request({ url: '/admin/upstream-health/events', method: 'DELETE' })
export const getUpstreamHealthReportsApi = (limit = 60) =>
  request({ url: '/admin/upstream-health/reports', method: 'GET', params: { limit } })
export const getUpstreamHealthReportApi = (date) =>
  request({ url: `/admin/upstream-health/reports/${date}`, method: 'GET' })
export const generateUpstreamHealthReportApi = (date) =>
  request({ url: `/admin/upstream-health/reports/${date}/generate`, method: 'POST' })
export const getUpstreamHealthConfigApi = () =>
  request({ url: '/admin/upstream-health/config', method: 'GET' })
export const updateUpstreamHealthConfigApi = (data) =>
  request({ url: '/admin/upstream-health/config', method: 'PUT', data })

// 上游健康 · 缓存命中
export const getCacheHitOverviewApi = (days = 14) =>
  request({ url: '/admin/upstream-health/cache/overview', method: 'GET', params: { days } })
export const getCacheHitRecordsApi = (params) =>
  request({ url: '/admin/upstream-health/cache/records', method: 'GET', params })
export const clearCacheHitRecordsApi = () =>
  request({ url: '/admin/upstream-health/cache/records', method: 'DELETE' })
export const getCacheHitReportsApi = (limit = 60) =>
  request({ url: '/admin/upstream-health/cache/reports', method: 'GET', params: { limit } })
export const getCacheHitReportApi = (date) =>
  request({ url: `/admin/upstream-health/cache/reports/${date}`, method: 'GET' })
export const generateCacheHitReportApi = (date) =>
  request({ url: `/admin/upstream-health/cache/reports/${date}/generate`, method: 'POST' })
export const getCacheHitConfigApi = () =>
  request({ url: '/admin/upstream-health/cache/config', method: 'GET' })
export const updateCacheHitConfigApi = (data) =>
  request({ url: '/admin/upstream-health/cache/config', method: 'PUT', data })

// 客户端
export const getSupportedClientsApi = () =>
  request({ url: '/admin/supported-clients', method: 'GET' })

// API Keys
export const getApiKeysApi = () => request({ url: '/admin/api-keys', method: 'GET' })
export const getApiKeysWithParamsApi = (params) =>
  request({ url: `/admin/api-keys?${params}`, method: 'GET' })
export const createApiKeyApi = (data) => request({ url: '/admin/api-keys', method: 'POST', data })
export const updateApiKeyApi = (id, data) =>
  request({ url: `/admin/api-keys/${id}`, method: 'PUT', data })
export const toggleApiKeyApi = (id) =>
  request({ url: `/admin/api-keys/${id}/toggle`, method: 'PUT' })
export const deleteApiKeyApi = (id) => request({ url: `/admin/api-keys/${id}`, method: 'DELETE' })
export const getApiKeyStatsApi = (id, params) =>
  request({ url: `/admin/api-keys/${id}/stats`, method: 'GET', params })
export const getApiKeyModelStatsApi = (id, params) =>
  request({ url: `/admin/api-keys/${id}/model-stats`, method: 'GET', params })
export const getApiKeyTagsApi = () => request({ url: '/admin/api-keys/tags', method: 'GET' })
export const getApiKeyTagsDetailsApi = () =>
  request({ url: '/admin/api-keys/tags/details', method: 'GET' })
export const createApiKeyTagApi = (name) =>
  request({ url: '/admin/api-keys/tags', method: 'POST', data: { name } })
export const deleteApiKeyTagApi = (tagName) =>
  request({ url: `/admin/api-keys/tags/${encodeURIComponent(tagName)}`, method: 'DELETE' })
export const renameApiKeyTagApi = (tagName, newName) =>
  request({
    url: `/admin/api-keys/tags/${encodeURIComponent(tagName)}`,
    method: 'PUT',
    data: { newName }
  })
export const getApiKeyUsedModelsApi = () =>
  request({ url: '/admin/api-keys/used-models', method: 'GET' })
export const getApiKeysBatchStatsApi = (data) =>
  request({ url: '/admin/api-keys/batch-stats', method: 'POST', data })
export const getApiKeysBatchLastUsageApi = (data) =>
  request({ url: '/admin/api-keys/batch-last-usage', method: 'POST', data })
export const getDeletedApiKeysApi = () => request({ url: '/admin/api-keys/deleted', method: 'GET' })
export const getApiKeysCostSortStatusApi = () =>
  request({ url: '/admin/api-keys/cost-sort-status', method: 'GET' })
export const restoreApiKeyApi = (id) =>
  request({ url: `/admin/api-keys/${id}/restore`, method: 'POST' })
export const permanentDeleteApiKeyApi = (id) =>
  request({ url: `/admin/api-keys/${id}/permanent`, method: 'DELETE' })
export const clearAllDeletedApiKeysApi = () =>
  request({ url: '/admin/api-keys/deleted/clear-all', method: 'DELETE' })
export const batchDeleteApiKeysApi = (data) =>
  request({ url: '/admin/api-keys/batch', method: 'DELETE', data })
export const updateApiKeyExpirationApi = (id, data) =>
  request({ url: `/admin/api-keys/${id}/expiration`, method: 'PATCH', data })
export const batchCreateApiKeysApi = (data) =>
  request({ url: '/admin/api-keys/batch', method: 'POST', data })
export const batchUpdateApiKeysApi = (data) =>
  request({ url: '/admin/api-keys/batch', method: 'PUT', data })
export const getApiKeyUsageRecordsApi = (id, params) =>
  request({ url: `/admin/api-keys/${id}/usage-records`, method: 'GET', params })

// Claude 账户
export const getClaudeAccountsApi = () => request({ url: '/admin/claude-accounts', method: 'GET' })
export const createClaudeAccountApi = (data) =>
  request({ url: '/admin/claude-accounts', method: 'POST', data })
export const updateClaudeAccountApi = (id, data) =>
  request({ url: `/admin/claude-accounts/${id}`, method: 'PUT', data })
export const refreshClaudeAccountApi = (id) =>
  request({ url: `/admin/claude-accounts/${id}/refresh`, method: 'POST' })

// 读取 .credentials.json 获取 Access Token 和 expiresAt
export const readClaudeCredentialsApi = (data) =>
  request({ url: '/admin/claude-accounts/read-credentials', method: 'POST', data })
// 读取 agy 凭据（Antigravity 推荐链路：确认已在隔离 HOME 下登录成功）
export const readAgyCredentialsApi = (data) =>
  request({ url: '/admin/gemini-accounts/agy/read-credentials', method: 'POST', data })
// 获取 credentials.json 文件路径
export const getCredentialsPathApi = () =>
  request({ url: '/admin/claude-accounts/credentials-path', method: 'GET' })
// 设置 credentials.json 文件路径
export const setCredentialsPathApi = (data) =>
  request({ url: '/admin/claude-accounts/credentials-path', method: 'POST', data })
// 通过 credentials 文件刷新 token
export const refreshClaudeViaCredentialsApi = (id) =>
  request({ url: `/admin/claude-accounts/${id}/refresh-via-credentials`, method: 'POST' })

export const generateClaudeAuthUrlApi = (data) =>
  request({ url: '/admin/claude-accounts/generate-auth-url', method: 'POST', data })
export const exchangeClaudeCodeApi = (data) =>
  request({ url: '/admin/claude-accounts/exchange-code', method: 'POST', data })
export const generateClaudeSetupTokenUrlApi = (data) =>
  request({ url: '/admin/claude-accounts/generate-setup-token-url', method: 'POST', data })
export const exchangeClaudeSetupTokenApi = (data) =>
  request({ url: '/admin/claude-accounts/exchange-setup-token-code', method: 'POST', data })
export const claudeOAuthWithCookieApi = (data) =>
  request({ url: '/admin/claude-accounts/oauth-with-cookie', method: 'POST', data })
export const claudeSetupTokenWithCookieApi = (data) =>
  request({ url: '/admin/claude-accounts/setup-token-with-cookie', method: 'POST', data })

// Claude Console 账户
export const getClaudeConsoleAccountsApi = () =>
  request({ url: '/admin/claude-console-accounts', method: 'GET' })
export const createClaudeConsoleAccountApi = (data) =>
  request({ url: '/admin/claude-console-accounts', method: 'POST', data })
export const updateClaudeConsoleAccountApi = (id, data) =>
  request({ url: `/admin/claude-console-accounts/${id}`, method: 'PUT', data })

// Bedrock 账户
export const getBedrockAccountsApi = () =>
  request({ url: '/admin/bedrock-accounts', method: 'GET' })
export const createBedrockAccountApi = (data) =>
  request({ url: '/admin/bedrock-accounts', method: 'POST', data })
export const updateBedrockAccountApi = (id, data) =>
  request({ url: `/admin/bedrock-accounts/${id}`, method: 'PUT', data })

// Gemini 账户
export const getGeminiAccountsApi = () => request({ url: '/admin/gemini-accounts', method: 'GET' })
export const createGeminiAccountApi = (data) =>
  request({ url: '/admin/gemini-accounts', method: 'POST', data })
export const updateGeminiAccountApi = (id, data) =>
  request({ url: `/admin/gemini-accounts/${id}`, method: 'PUT', data })
export const generateGeminiAuthUrlApi = (data) =>
  request({ url: '/admin/gemini-accounts/generate-auth-url', method: 'POST', data })
export const exchangeGeminiCodeApi = (data) =>
  request({ url: '/admin/gemini-accounts/exchange-code', method: 'POST', data })

// Gemini API 账户
export const getGeminiApiAccountsApi = () =>
  request({ url: '/admin/gemini-api-accounts', method: 'GET' })
export const createGeminiApiAccountApi = (data) =>
  request({ url: '/admin/gemini-api-accounts', method: 'POST', data })
export const updateGeminiApiAccountApi = (id, data) =>
  request({ url: `/admin/gemini-api-accounts/${id}`, method: 'PUT', data })

// OpenAI 账户
export const getOpenAIAccountsApi = () => request({ url: '/admin/openai-accounts', method: 'GET' })
export const createOpenAIAccountApi = (data) =>
  request({ url: '/admin/openai-accounts', method: 'POST', data })
export const updateOpenAIAccountApi = (id, data) =>
  request({ url: `/admin/openai-accounts/${id}`, method: 'PUT', data })
export const generateOpenAIAuthUrlApi = (data) =>
  request({ url: '/admin/openai-accounts/generate-auth-url', method: 'POST', data })
export const exchangeOpenAICodeApi = (data) =>
  request({ url: '/admin/openai-accounts/exchange-code', method: 'POST', data })

// OpenAI Responses 账户
export const getOpenAIResponsesAccountsApi = () =>
  request({ url: '/admin/openai-responses-accounts', method: 'GET' })
export const createOpenAIResponsesAccountApi = (data) =>
  request({ url: '/admin/openai-responses-accounts', method: 'POST', data })
export const updateOpenAIResponsesAccountApi = (id, data) =>
  request({ url: `/admin/openai-responses-accounts/${id}`, method: 'PUT', data })

// Azure OpenAI 账户
export const getAzureOpenAIAccountsApi = () =>
  request({ url: '/admin/azure-openai-accounts', method: 'GET' })
export const createAzureOpenAIAccountApi = (data) =>
  request({ url: '/admin/azure-openai-accounts', method: 'POST', data })
export const updateAzureOpenAIAccountApi = (id, data) =>
  request({ url: `/admin/azure-openai-accounts/${id}`, method: 'PUT', data })

// OpenAI-Compatible 账户（Claude Code → GPT 适配）
export const getOpenaiCompatibleAccountsApi = () =>
  request({ url: '/admin/openai-compatible-accounts', method: 'GET' })
export const createOpenaiCompatibleAccountApi = (data) =>
  request({ url: '/admin/openai-compatible-accounts', method: 'POST', data })
export const updateOpenaiCompatibleAccountApi = (id, data) =>
  request({ url: `/admin/openai-compatible-accounts/${id}`, method: 'PUT', data })

// Droid 账户
export const getDroidAccountsApi = () => request({ url: '/admin/droid-accounts', method: 'GET' })
export const createDroidAccountApi = (data) =>
  request({ url: '/admin/droid-accounts', method: 'POST', data })
export const updateDroidAccountApi = (id, data) =>
  request({ url: `/admin/droid-accounts/${id}`, method: 'PUT', data })
export const generateDroidAuthUrlApi = (data) =>
  request({ url: '/admin/droid-accounts/generate-auth-url', method: 'POST', data })
export const exchangeDroidCodeApi = (data) =>
  request({ url: '/admin/droid-accounts/exchange-code', method: 'POST', data })
export const getDroidAccountByIdApi = (id) =>
  request({ url: `/admin/droid-accounts/${id}`, method: 'GET' })

// CCR 账户
export const getCcrAccountsApi = () => request({ url: '/admin/ccr-accounts', method: 'GET' })
export const createCcrAccountApi = (data) =>
  request({ url: '/admin/ccr-accounts', method: 'POST', data })
export const updateCcrAccountApi = (id, data) =>
  request({ url: `/admin/ccr-accounts/${id}`, method: 'PUT', data })

// 账户通用操作
export const toggleAccountStatusApi = (endpoint) => request({ url: endpoint, method: 'PUT' })
export const deleteAccountByEndpointApi = (endpoint) => request({ url: endpoint, method: 'DELETE' })
export const testAccountByEndpointApi = (endpoint) => request({ url: endpoint, method: 'POST' })
export const updateAccountByEndpointApi = (endpoint, data) =>
  request({ url: endpoint, method: 'PUT', data })

// 账户使用统计
export const getClaudeAccountsUsageApi = () =>
  request({ url: '/admin/claude-accounts/usage', method: 'GET' })
export const getGeminiAccountsUsageApi = () =>
  request({ url: '/admin/gemini-accounts/usage', method: 'GET' })
export const getAccountsBindingCountsApi = () =>
  request({ url: '/admin/accounts/binding-counts', method: 'GET' })
export const getAccountUsageHistoryApi = (id, platform, days = 30) =>
  request({
    url: `/admin/accounts/${id}/usage-history?platform=${platform}&days=${days}`,
    method: 'GET'
  })
export const getClaudeConsoleAccountUsageApi = (id) =>
  request({ url: `/admin/claude-console-accounts/${id}/usage`, method: 'GET' })
export const getAccountUsageRecordsByIdApi = (id, params) =>
  request({ url: `/admin/accounts/${id}/usage-records`, method: 'GET', params })

// 账户组
export const getAccountGroupsApi = () => request({ url: '/admin/account-groups', method: 'GET' })
export const createAccountGroupApi = (data) =>
  request({ url: '/admin/account-groups', method: 'POST', data })
export const updateAccountGroupApi = (id, data) =>
  request({ url: `/admin/account-groups/${id}`, method: 'PUT', data })
export const deleteAccountGroupApi = (id) =>
  request({ url: `/admin/account-groups/${id}`, method: 'DELETE' })
export const getAccountGroupMembersApi = (id) =>
  request({ url: `/admin/account-groups/${id}/members`, method: 'GET' })

// 用户管理（管理员）
export const getUsersApi = () => request({ url: '/admin/users', method: 'GET' })

// 账户余额
export const getAccountBalanceApi = (id, params) =>
  request({ url: `/admin/accounts/${id}/balance`, method: 'GET', params })

// 账户错误历史
export const getAccountErrorHistoryApi = (accountType, accountId, params) =>
  request({ url: `/admin/accounts/${accountType}/${accountId}/error-history`, params })
export const clearAccountErrorHistoryApi = (accountType, accountId) =>
  request({ url: `/admin/accounts/${accountType}/${accountId}/error-history`, method: 'DELETE' })
export const refreshAccountBalanceApi = (id, data) =>
  request({ url: `/admin/accounts/${id}/balance/refresh`, method: 'POST', data })
export const getBalanceSummaryApi = () =>
  request({ url: '/admin/accounts/balance/summary', method: 'GET' })
export const getBalanceByPlatformApi = (platform, params) =>
  request({ url: `/admin/accounts/balance/platform/${platform}`, method: 'GET', params })

// 账户余额脚本
export const getAccountBalanceScriptApi = (id, platform) =>
  request({ url: `/admin/accounts/${id}/balance/script?platform=${platform}`, method: 'GET' })
export const updateAccountBalanceScriptApi = (id, platform, data) =>
  request({ url: `/admin/accounts/${id}/balance/script?platform=${platform}`, method: 'PUT', data })
export const testAccountBalanceScriptApi = (id, platform, data) =>
  request({
    url: `/admin/accounts/${id}/balance/script/test?platform=${platform}`,
    method: 'POST',
    data
  })

// 前台用户管理
export const getFrontUsersApi = (params) => request({ url: '/users', method: 'GET', params })
export const getFrontUsersStatsOverviewApi = () =>
  request({ url: '/users/stats/overview', method: 'GET' })
export const getFrontUserByIdApi = (id) => request({ url: `/users/${id}`, method: 'GET' })
export const updateFrontUserStatusApi = (id, data) =>
  request({ url: `/users/${id}/status`, method: 'PATCH', data })
export const disableFrontUserKeysApi = (id) =>
  request({ url: `/users/${id}/disable-keys`, method: 'POST' })
export const getFrontUserUsageStatsApi = (id, params) =>
  request({ url: `/users/${id}/usage-stats`, method: 'GET', params })
export const updateFrontUserRoleApi = (id, data) =>
  request({ url: `/users/${id}/role`, method: 'PATCH', data })

// Webhook 配置
export const getWebhookConfigApi = (config) =>
  request({ url: '/admin/webhook/config', method: 'GET', ...config })
export const updateWebhookConfigApi = (data, config) =>
  request({ url: '/admin/webhook/config', method: 'POST', data, ...config })
export const createWebhookPlatformApi = (data, config) =>
  request({ url: '/admin/webhook/platforms', method: 'POST', data, ...config })
export const deleteWebhookPlatformApi = (id, config) =>
  request({ url: `/admin/webhook/platforms/${id}`, method: 'DELETE', ...config })
export const updateWebhookPlatformApi = (id, data, config) =>
  request({ url: `/admin/webhook/platforms/${id}`, method: 'PUT', data, ...config })
export const toggleWebhookPlatformApi = (id, config) =>
  request({ url: `/admin/webhook/platforms/${id}/toggle`, method: 'POST', ...config })
export const testWebhookApi = (data, config) =>
  request({ url: '/admin/webhook/test', method: 'POST', data, ...config })
export const testWebhookNotificationApi = (config) =>
  request({ url: '/admin/webhook/test-notification', method: 'POST', ...config })

// Claude Relay 配置
export const getClaudeRelayConfigApi = (config) =>
  request({ url: '/admin/claude-relay-config', method: 'GET', ...config })
export const updateClaudeRelayConfigApi = (data, config) =>
  request({ url: '/admin/claude-relay-config', method: 'PUT', data, ...config })

// 服务倍率配置（管理端）
export const getAdminServiceRatesApi = (config) =>
  request({ url: '/admin/service-rates', method: 'GET', ...config })
export const updateAdminServiceRatesApi = (data, config) =>
  request({ url: '/admin/service-rates', method: 'PUT', data, ...config })

// 系统
export const checkUpdatesApi = () => request({ url: '/admin/check-updates', method: 'GET' })
// ⬆️ 触发一键升级（不指定 targetTag 时由服务端解析远端最新 tag）
export const triggerUpgradeApi = (targetTag) =>
  request({
    url: '/admin/upgrade',
    method: 'POST',
    data: targetTag ? { targetTag } : {},
    // 预检含 git ls-remote，网络慢时给足余量；后续步骤已改为后台执行，不再受此限制
    timeout: 60000
  })
// 📋 查询升级状态（跨进程重启可查）
export const getUpgradeStatusApi = () => request({ url: '/admin/upgrade/status', method: 'GET' })
export const getClaudeCodeVersionApi = () =>
  request({ url: '/admin/claude-code-version', method: 'GET' })
export const clearClaudeCodeVersionApi = () =>
  request({ url: '/admin/claude-code-version/clear', method: 'POST' })
