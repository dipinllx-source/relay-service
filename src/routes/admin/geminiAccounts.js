const crypto = require('crypto')
const nodePath = require('path')
const express = require('express')
const geminiAccountService = require('../../services/account/geminiAccountService')
const agyCredentialsService = require('../../services/agyCredentialsService')
const accountGroupService = require('../../services/accountGroupService')
const apiKeyService = require('../../services/apiKeyService')
const redis = require('../../models/redis')
const { authenticateAdmin } = require('../../middleware/auth')
const logger = require('../../utils/logger')
const webhookNotifier = require('../../utils/webhookNotifier')
const { formatAccountExpiry, mapExpiryField, pruneDanglingGroupRefs } = require('./utils')
const {
  SUBSCRIPTION_USAGE_SNAPSHOT_FIELD,
  parseSubscriptionUsageSnapshot
} = require('../../utils/geminiSubscriptionUsage')

const router = express.Router()

// 列表直接带上持久化的订阅用量快照（geminiUsage），前端首屏即可画用量条，
// 不必等 /usage 打上游；原始 JSON 字段不下发。
function attachSubscriptionUsageSnapshot(account) {
  if (!account) {
    return account
  }
  const { [SUBSCRIPTION_USAGE_SNAPSHOT_FIELD]: rawSnapshot, ...rest } = account
  return { ...rest, geminiUsage: parseSubscriptionUsageSnapshot(rawSnapshot, account.id) }
}

// 🤖 Gemini OAuth 账户管理
function getDefaultRedirectUri(oauthProvider) {
  if (oauthProvider === 'antigravity') {
    return process.env.ANTIGRAVITY_OAUTH_REDIRECT_URI || 'http://localhost:45462'
  }
  return process.env.GEMINI_OAUTH_REDIRECT_URI || 'https://codeassist.google.com/authcode'
}

// 生成 Gemini OAuth 授权 URL
router.post('/generate-auth-url', authenticateAdmin, async (req, res) => {
  try {
    const { state, proxy, oauthProvider } = req.body // 接收代理配置与OAuth Provider

    const redirectUri = getDefaultRedirectUri(oauthProvider)

    logger.info(`Generating Gemini OAuth URL with redirect_uri: ${redirectUri}`)

    const {
      authUrl,
      state: authState,
      codeVerifier,
      redirectUri: finalRedirectUri,
      oauthProvider: resolvedOauthProvider
    } = await geminiAccountService.generateAuthUrl(state, redirectUri, proxy, oauthProvider)

    // 创建 OAuth 会话，包含 codeVerifier 和代理配置
    const sessionId = authState
    await redis.setOAuthSession(sessionId, {
      state: authState,
      type: 'gemini',
      redirectUri: finalRedirectUri,
      codeVerifier, // 保存 PKCE code verifier
      proxy: proxy || null, // 保存代理配置
      oauthProvider: resolvedOauthProvider,
      createdAt: new Date().toISOString()
    })

    logger.info(`Generated Gemini OAuth URL with session: ${sessionId}`)
    return res.json({
      success: true,
      data: {
        authUrl,
        sessionId,
        oauthProvider: resolvedOauthProvider
      }
    })
  } catch (error) {
    logger.error('❌ Failed to generate Gemini auth URL:', error)
    return res.status(500).json({ error: 'Failed to generate auth URL', message: error.message })
  }
})

// 轮询 Gemini OAuth 授权状态
router.post('/poll-auth-status', authenticateAdmin, async (req, res) => {
  try {
    const { sessionId } = req.body

    if (!sessionId) {
      return res.status(400).json({ error: 'Session ID is required' })
    }

    const result = await geminiAccountService.pollAuthorizationStatus(sessionId)

    if (result.success) {
      logger.success(`Gemini OAuth authorization successful for session: ${sessionId}`)
      return res.json({ success: true, data: { tokens: result.tokens } })
    } else {
      return res.json({ success: false, error: result.error })
    }
  } catch (error) {
    logger.error('❌ Failed to poll Gemini auth status:', error)
    return res.status(500).json({ error: 'Failed to poll auth status', message: error.message })
  }
})

// 交换 Gemini 授权码
router.post('/exchange-code', authenticateAdmin, async (req, res) => {
  try {
    const { code, sessionId, proxy: requestProxy, oauthProvider } = req.body
    let resolvedOauthProvider = oauthProvider

    if (!code) {
      return res.status(400).json({ error: 'Authorization code is required' })
    }

    let redirectUri = getDefaultRedirectUri(resolvedOauthProvider)
    let codeVerifier = null
    let proxyConfig = null

    // 如果提供了 sessionId，从 OAuth 会话中获取信息
    if (sessionId) {
      const sessionData = await redis.getOAuthSession(sessionId)
      if (sessionData) {
        const {
          redirectUri: sessionRedirectUri,
          codeVerifier: sessionCodeVerifier,
          proxy,
          oauthProvider: sessionOauthProvider
        } = sessionData
        redirectUri = sessionRedirectUri || redirectUri
        codeVerifier = sessionCodeVerifier
        proxyConfig = proxy // 获取代理配置
        if (!resolvedOauthProvider && sessionOauthProvider) {
          // 会话里保存的 provider 仅作为兜底
          resolvedOauthProvider = sessionOauthProvider
        }
        logger.info(
          `Using session redirect_uri: ${redirectUri}, has codeVerifier: ${!!codeVerifier}, has proxy from session: ${!!proxyConfig}`
        )
      }
    }

    // 如果请求体中直接提供了代理配置，优先使用它
    if (requestProxy) {
      proxyConfig = requestProxy
      logger.info(
        `Using proxy from request body: ${proxyConfig ? JSON.stringify(proxyConfig) : 'none'}`
      )
    }

    const tokens = await geminiAccountService.exchangeCodeForTokens(
      code,
      redirectUri,
      codeVerifier,
      proxyConfig, // 传递代理配置
      resolvedOauthProvider
    )

    // 清理 OAuth 会话
    if (sessionId) {
      await redis.deleteOAuthSession(sessionId)
    }

    logger.success('Successfully exchanged Gemini authorization code')
    return res.json({ success: true, data: { tokens, oauthProvider: resolvedOauthProvider } })
  } catch (error) {
    logger.error('❌ Failed to exchange Gemini authorization code:', error)
    return res.status(500).json({ error: 'Failed to exchange code', message: error.message })
  }
})

// 获取 Antigravity 账户的订阅用量窗口（5h / 周限），供账号列表展示
router.get('/usage', authenticateAdmin, async (req, res) => {
  try {
    const accounts = await geminiAccountService.getAllAccounts()
    const usageMap = {}

    await Promise.all(
      accounts.map(async (account) => {
        try {
          // getAllAccounts 的 token 是脱敏的，取一次完整记录用于借用 agy 凭据 / 刷新 token
          const fullAccount = (await geminiAccountService.getAccount(account.id)) || account
          const usage = await geminiAccountService.fetchSubscriptionUsage(fullAccount)
          if (usage) {
            usageMap[account.id] = usage
          }
        } catch (error) {
          logger.debug(
            `Failed to fetch Gemini subscription usage for ${account.id}:`,
            error.message
          )
        }
      })
    )

    return res.json({ success: true, data: usageMap })
  } catch (error) {
    logger.error('❌ Failed to fetch Gemini accounts usage:', error)
    return res.status(500).json({ error: 'Failed to fetch usage data', message: error.message })
  }
})

// 获取所有 Gemini 账户
router.get('/', authenticateAdmin, async (req, res) => {
  try {
    const { platform, groupId } = req.query
    let accounts = await geminiAccountService.getAllAccounts()

    // 根据查询参数进行筛选
    if (platform && platform !== 'all' && platform !== 'gemini') {
      // 如果指定了其他平台，返回空数组
      accounts = []
    }

    // 如果指定了分组筛选
    if (groupId && groupId !== 'all') {
      if (groupId === 'ungrouped') {
        // 筛选未分组账户
        const filteredAccounts = []
        for (const account of accounts) {
          const groups = await accountGroupService.getAccountGroups(account.id)
          if (!groups || groups.length === 0) {
            filteredAccounts.push(account)
          }
        }
        accounts = filteredAccounts
      } else {
        // 筛选特定分组的账户
        const groupMembers = await accountGroupService.getGroupMembers(groupId)
        accounts = accounts.filter((account) => groupMembers.includes(account.id))
      }
    }

    // 为每个账户添加使用统计信息（与Claude账户相同的逻辑）
    const accountsWithStats = await Promise.all(
      accounts.map(async (account) => {
        try {
          const usageStats = await redis.getAccountUsageStats(account.id, 'openai')
          const groupInfos = await accountGroupService.getAccountGroups(account.id)

          const formattedAccount = formatAccountExpiry(account)
          return {
            ...formattedAccount,
            groupInfos,
            usage: {
              daily: usageStats.daily,
              total: usageStats.total,
              averages: usageStats.averages
            }
          }
        } catch (statsError) {
          logger.warn(
            `⚠️ Failed to get usage stats for Gemini account ${account.id}:`,
            statsError.message
          )
          // 如果获取统计失败，返回空统计
          try {
            const groupInfos = await accountGroupService.getAccountGroups(account.id)
            const formattedAccount = formatAccountExpiry(account)
            return {
              ...formattedAccount,
              groupInfos,
              usage: {
                daily: { tokens: 0, requests: 0, allTokens: 0 },
                total: { tokens: 0, requests: 0, allTokens: 0 },
                averages: { rpm: 0, tpm: 0 }
              }
            }
          } catch (groupError) {
            logger.warn(
              `⚠️ Failed to get group info for account ${account.id}:`,
              groupError.message
            )
            return {
              ...account,
              groupInfos: [],
              usage: {
                daily: { tokens: 0, requests: 0, allTokens: 0 },
                total: { tokens: 0, requests: 0, allTokens: 0 },
                averages: { rpm: 0, tpm: 0 }
              }
            }
          }
        }
      })
    )

    return res.json({
      success: true,
      data: accountsWithStats.map(attachSubscriptionUsageSnapshot)
    })
  } catch (error) {
    logger.error('❌ Failed to get Gemini accounts:', error)
    return res.status(500).json({ error: 'Failed to get accounts', message: error.message })
  }
})

// 创建新的 Gemini 账户
router.post('/', authenticateAdmin, async (req, res) => {
  try {
    const accountData = req.body

    // 输入验证
    if (!accountData.name) {
      return res.status(400).json({ error: 'Account name is required' })
    }

    // 验证accountType的有效性
    if (
      accountData.accountType &&
      !['shared', 'dedicated', 'group'].includes(accountData.accountType)
    ) {
      return res
        .status(400)
        .json({ error: 'Invalid account type. Must be "shared", "dedicated" or "group"' })
    }

    // 如果是分组类型，验证groupId或groupIds
    if (
      accountData.accountType === 'group' &&
      !accountData.groupId &&
      (!accountData.groupIds || accountData.groupIds.length === 0)
    ) {
      return res.status(400).json({ error: 'Group ID is required for group type accounts' })
    }

    const newAccount = await geminiAccountService.createAccount(accountData)

    // 如果是分组类型，处理分组绑定
    if (accountData.accountType === 'group') {
      if (accountData.groupIds && accountData.groupIds.length > 0) {
        // 多分组模式
        await accountGroupService.setAccountGroups(newAccount.id, accountData.groupIds, 'gemini')
        logger.info(
          `🏢 Added Gemini account ${newAccount.id} to groups: ${accountData.groupIds.join(', ')}`
        )
      } else if (accountData.groupId) {
        // 单分组模式（向后兼容）
        await accountGroupService.addAccountToGroup(newAccount.id, accountData.groupId, 'gemini')
      }
    }

    logger.success(`🏢 Admin created new Gemini account: ${accountData.name}`)
    const formattedAccount = formatAccountExpiry(newAccount)
    return res.json({ success: true, data: formattedAccount })
  } catch (error) {
    logger.error('❌ Failed to create Gemini account:', error)
    return res.status(500).json({ error: 'Failed to create account', message: error.message })
  }
})

// 更新 Gemini 账户
router.put('/:accountId', authenticateAdmin, async (req, res) => {
  try {
    const { accountId } = req.params
    const updates = req.body

    // 验证accountType的有效性
    if (updates.accountType && !['shared', 'dedicated', 'group'].includes(updates.accountType)) {
      return res
        .status(400)
        .json({ error: 'Invalid account type. Must be "shared", "dedicated" or "group"' })
    }

    // 如果更新为分组类型，验证groupId或groupIds
    if (
      updates.accountType === 'group' &&
      !updates.groupId &&
      (!updates.groupIds || updates.groupIds.length === 0)
    ) {
      return res.status(400).json({ error: 'Group ID is required for group type accounts' })
    }

    // 获取账户当前信息以处理分组变更
    const currentAccount = await geminiAccountService.getAccount(accountId)
    if (!currentAccount) {
      return res.status(404).json({ error: 'Account not found' })
    }

    // ✅ 【新增】映射字段名：前端的 expiresAt -> 后端的 subscriptionExpiresAt
    const mappedUpdates = mapExpiryField(updates, 'Gemini', accountId)

    // 悬空 groupId 自动解绑（D3c）：绑定前剔除指向已不存在分组的引用，
    // 否则 addAccountToGroup 抛「分组不存在」会被下面的 catch 冒泡成 500
    await pruneDanglingGroupRefs(mappedUpdates, 'gemini', accountId)

    // 处理分组的变更
    if (mappedUpdates.accountType !== undefined) {
      // 如果之前是分组类型，需要从所有分组中移除
      if (currentAccount.accountType === 'group') {
        const oldGroups = await accountGroupService.getAccountGroups(accountId)
        for (const oldGroup of oldGroups) {
          await accountGroupService.removeAccountFromGroup(accountId, oldGroup.id)
        }
      }
      // 如果新类型是分组，处理多分组支持
      if (mappedUpdates.accountType === 'group') {
        if (Object.prototype.hasOwnProperty.call(mappedUpdates, 'groupIds')) {
          // 如果明确提供了 groupIds 参数（包括空数组）
          if (mappedUpdates.groupIds && mappedUpdates.groupIds.length > 0) {
            // 设置新的多分组
            await accountGroupService.setAccountGroups(accountId, mappedUpdates.groupIds, 'gemini')
          } else {
            // groupIds 为空数组，从所有分组中移除
            await accountGroupService.removeAccountFromAllGroups(accountId)
          }
        } else if (mappedUpdates.groupId) {
          // 向后兼容：仅当没有 groupIds 但有 groupId 时使用单分组逻辑
          await accountGroupService.addAccountToGroup(accountId, mappedUpdates.groupId, 'gemini')
        }
      }
    }

    const updatedAccount = await geminiAccountService.updateAccount(accountId, mappedUpdates)

    logger.success(`📝 Admin updated Gemini account: ${accountId}`)
    return res.json({ success: true, data: updatedAccount })
  } catch (error) {
    logger.error('❌ Failed to update Gemini account:', error)
    return res.status(500).json({ error: 'Failed to update account', message: error.message })
  }
})

// 删除 Gemini 账户
router.delete('/:accountId', authenticateAdmin, async (req, res) => {
  try {
    const { accountId } = req.params

    // 自动解绑所有绑定的 API Keys
    const unboundCount = await apiKeyService.unbindAccountFromAllKeys(accountId, 'gemini')

    // 获取账户信息以检查是否在分组中
    const account = await geminiAccountService.getAccount(accountId)
    if (account && account.accountType === 'group') {
      const groups = await accountGroupService.getAccountGroups(accountId)
      for (const group of groups) {
        await accountGroupService.removeAccountFromGroup(accountId, group.id)
      }
    }

    await geminiAccountService.deleteAccount(accountId)

    let message = 'Gemini账号已成功删除'
    if (unboundCount > 0) {
      message += `，${unboundCount} 个 API Key 已切换为共享池模式`
    }

    logger.success(`🗑️ Admin deleted Gemini account: ${accountId}, unbound ${unboundCount} keys`)
    return res.json({
      success: true,
      message,
      unboundKeys: unboundCount
    })
  } catch (error) {
    logger.error('❌ Failed to delete Gemini account:', error)
    return res.status(500).json({ error: 'Failed to delete account', message: error.message })
  }
})

// 刷新 Gemini 账户 token
// 📂 读取 agy 凭据（新增 Antigravity 账号前确认已在该 HOME 下登录成功；只读，不返回 token 明文）
router.post('/agy/read-credentials', authenticateAdmin, async (req, res) => {
  try {
    const raw = typeof req.body?.agyHome === 'string' ? req.body.agyHome.trim() : ''
    if (!raw || !nodePath.isAbsolute(raw) || raw.split('/').includes('..')) {
      return res.status(400).json({ success: false, message: 'agyHome 必须是绝对路径' })
    }
    const root = nodePath.normalize(raw).replace(/\/+$/, '') || '/'
    const info = agyCredentialsService.inspectRoot(root)
    if (!info.present) {
      return res.status(404).json({
        success: false,
        message: info.fileExists
          ? `凭据文件无法解析：${info.tokenPath}`
          : `未找到 agy 凭据文件：${info.tokenPath}（请先完成登录步骤）`,
        data: info
      })
    }
    // 同一目录已被其他账号绑定时提示，避免两个账号共用一份凭据
    const accounts = await geminiAccountService.getAllAccounts()
    const boundAccounts = (accounts || [])
      .filter((a) => a.agyHome && nodePath.normalize(String(a.agyHome)) === root)
      .map((a) => ({ id: a.id, name: a.name }))
    return res.json({ success: true, data: { ...info, boundAccounts } })
  } catch (error) {
    logger.error('Failed to read agy credentials:', error)
    return res.status(500).json({ success: false, message: error.message })
  }
})

router.post('/:accountId/refresh', authenticateAdmin, async (req, res) => {
  try {
    const { accountId } = req.params

    const result = await geminiAccountService.refreshAccountToken(accountId)

    logger.success(`🔄 Admin refreshed token for Gemini account: ${accountId}`)
    return res.json({ success: true, data: result })
  } catch (error) {
    logger.error('❌ Failed to refresh Gemini account token:', error)
    return res.status(500).json({ error: 'Failed to refresh token', message: error.message })
  }
})

// 切换 Gemini 账户调度状态
router.put('/:accountId/toggle-schedulable', authenticateAdmin, async (req, res) => {
  try {
    const { accountId } = req.params

    const account = await geminiAccountService.getAccount(accountId)
    if (!account) {
      return res.status(404).json({ error: 'Account not found' })
    }

    // 现在 account.schedulable 已经是布尔值了，直接取反即可
    const newSchedulable = !account.schedulable

    await geminiAccountService.updateAccount(accountId, { schedulable: String(newSchedulable) })

    // 验证更新是否成功，重新获取账户信息
    const updatedAccount = await geminiAccountService.getAccount(accountId)
    const actualSchedulable = updatedAccount ? updatedAccount.schedulable : newSchedulable

    // 如果账号被禁用，发送webhook通知
    if (!actualSchedulable) {
      await webhookNotifier.sendAccountAnomalyNotification({
        accountId: account.id,
        accountName: account.accountName || 'Gemini Account',
        platform: 'gemini',
        status: 'disabled',
        errorCode: 'GEMINI_MANUALLY_DISABLED',
        reason: '账号已被管理员手动禁用调度',
        timestamp: new Date().toISOString()
      })
    }

    logger.success(
      `🔄 Admin toggled Gemini account schedulable status: ${accountId} -> ${
        actualSchedulable ? 'schedulable' : 'not schedulable'
      }`
    )

    // 返回实际的数据库值，确保前端状态与后端一致
    return res.json({ success: true, schedulable: actualSchedulable })
  } catch (error) {
    logger.error('❌ Failed to toggle Gemini account schedulable status:', error)
    return res
      .status(500)
      .json({ error: 'Failed to toggle schedulable status', message: error.message })
  }
})

// 重置 Gemini OAuth 账户限流状态
router.post('/:id/reset-rate-limit', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params

    await geminiAccountService.updateAccount(id, {
      rateLimitedAt: '',
      rateLimitStatus: '',
      status: 'active',
      errorMessage: ''
    })

    logger.info(`🔄 Admin manually reset rate limit for Gemini account ${id}`)

    res.json({
      success: true,
      message: 'Rate limit reset successfully'
    })
  } catch (error) {
    logger.error('Failed to reset Gemini account rate limit:', error)
    res.status(500).json({
      success: false,
      error: error.message
    })
  }
})

// 重置 Gemini OAuth 账户状态（清除所有异常状态）
router.post('/:id/reset-status', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params

    const result = await geminiAccountService.resetAccountStatus(id)

    logger.success(`Admin reset status for Gemini account: ${id}`)
    return res.json({ success: true, data: result })
  } catch (error) {
    logger.error('❌ Failed to reset Gemini account status:', error)
    return res.status(500).json({ error: 'Failed to reset status', message: error.message })
  }
})

// 测试 Gemini 账户连通性
// 与真实转发链路（geminiHandlers.handleGenerateContent）保持一致：
// OAuth 账户走 Code Assist（gemini-cli）或 Antigravity 上游，而不是 AI Studio generativelanguage。
router.post('/:accountId/test', authenticateAdmin, async (req, res) => {
  const { accountId } = req.params
  const { model = 'gemini-2.5-flash' } = req.body
  const startTime = Date.now()
  const { createGeminiTestPayload, extractErrorMessage } = require('../../utils/testPayloadHelper')

  try {
    // 获取账户信息
    const account = await geminiAccountService.getAccount(accountId)
    if (!account) {
      return res.status(404).json({ error: 'Account not found' })
    }

    // 确保 token 有效（过期则刷新并落库）。
    // 例外：antigravity 且绑定了 agy 凭据目录时，relay 自有 OAuth 刷新失败不致命——
    // 后续改用 agy 借用的凭据，故不在此提前 401。
    const agyBound =
      (account.oauthProvider || 'gemini-cli') === 'antigravity' &&
      !!agyCredentialsService.findRootForAccount(account)
    const tokenResult = await geminiAccountService.ensureValidToken(accountId)
    if (!tokenResult.success && !agyBound) {
      return res.status(401).json({
        error: 'Token refresh failed',
        message: tokenResult.error
      })
    }

    const currentAccount = tokenResult.account || account
    const oauthProvider = currentAccount.oauthProvider || 'gemini-cli'
    const proxyConfig = parseAccountProxy(currentAccount.proxy)

    const client =
      oauthProvider === 'antigravity'
        ? await geminiAccountService.getAntigravityOauthClient(currentAccount, proxyConfig)
        : await geminiAccountService.getOauthClient(
            tokenResult.accessToken,
            tokenResult.refreshToken || currentAccount.refreshToken,
            proxyConfig,
            oauthProvider
          )
    if (!client) {
      return res.status(401).json({
        error: 'Token refresh failed',
        message: 'Failed to obtain access token'
      })
    }

    // 项目 ID：账户配置 > 临时项目 ID > loadCodeAssist（gemini-cli）/ 生成临时 ID（antigravity）
    let projectId = currentAccount.projectId || currentAccount.tempProjectId || null
    let loadResponse = null
    if (!projectId && oauthProvider !== 'antigravity') {
      loadResponse = await geminiAccountService.loadCodeAssist(client, null, proxyConfig)
      if (loadResponse?.cloudaicompanionProject) {
        projectId = loadResponse.cloudaicompanionProject
        await geminiAccountService.updateTempProjectId(accountId, projectId)
      }
    }
    if (!projectId && oauthProvider === 'antigravity') {
      // 优先复用 agy 真实项目（伪造 ag- 项目无许可 → #3501）
      projectId =
        agyCredentialsService.getAgyProjectId(currentAccount) ||
        `ag-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
      await geminiAccountService.updateTempProjectId(accountId, projectId)
    }
    if (!projectId) {
      return res.status(403).json({
        success: false,
        error: 'Test failed',
        message: buildMissingProjectMessage(loadResponse),
        latency: Date.now() - startTime
      })
    }

    // 思考模型的 thinking token 计入 maxOutputTokens，给足余量避免正文为空
    const requestData = {
      model,
      request: createGeminiTestPayload(model, { maxTokens: 1024 })
    }
    const userPromptId = `admin-test-${crypto.randomUUID()}`

    const response =
      oauthProvider === 'antigravity'
        ? await geminiAccountService.generateContentAntigravity(
            client,
            requestData,
            userPromptId,
            projectId,
            null,
            proxyConfig
          )
        : await geminiAccountService.generateContent(
            client,
            requestData,
            userPromptId,
            projectId,
            null,
            proxyConfig
          )
    const latency = Date.now() - startTime

    const responseText = extractGeminiResponseText(response)

    logger.success(
      `✅ Gemini account test passed: ${currentAccount.name} (${accountId}), provider: ${oauthProvider}, latency: ${latency}ms`
    )

    return res.json({
      success: true,
      data: {
        accountId,
        accountName: currentAccount.name,
        model,
        latency,
        responseText: responseText.substring(0, 200)
      }
    })
  } catch (error) {
    const latency = Date.now() - startTime
    logger.error(`❌ Gemini account test failed: ${accountId}`, error.message)

    return res.status(500).json({
      success: false,
      error: 'Test failed',
      message: extractErrorMessage(error.response?.data, error.message),
      latency
    })
  }
})

// loadCodeAssist 未分配项目时，把 Google 返回的不可用层级原因带给管理员（如 free-tier: UNSUPPORTED_CLIENT）
function buildMissingProjectMessage(loadResponse) {
  const base =
    'This account requires a project ID to be configured. Please configure a project ID in the account settings.'
  const ineligible = (loadResponse?.ineligibleTiers || [])
    .map((tier) => {
      const name = tier.tierName || tier.tierId || 'unknown tier'
      const reason = [tier.reasonCode, tier.reasonMessage].filter(Boolean).join(': ')
      return reason ? `${name} (${reason})` : name
    })
    .filter(Boolean)
  const needsProject = (loadResponse?.allowedTiers || [])
    .filter((tier) => tier.userDefinedCloudaicompanionProject)
    .map((tier) => tier.name || tier.id)

  const details = []
  if (ineligible.length > 0) {
    details.push(`Ineligible: ${ineligible.join('; ')}`)
  }
  if (needsProject.length > 0) {
    details.push(`Requires a GCP project: ${needsProject.join(', ')}`)
  }
  return details.length > 0 ? `${base} ${details.join('. ')}` : base
}

function parseAccountProxy(proxy) {
  if (!proxy) {
    return null
  }
  if (typeof proxy !== 'string') {
    return proxy
  }
  try {
    return JSON.parse(proxy)
  } catch (error) {
    logger.warn('⚠️ Failed to parse Gemini account proxy configuration:', error.message)
    return null
  }
}

// Code Assist / Antigravity 返回 { response: { candidates } }，兼容直接返回 candidates 的情况；跳过 thought 片段
function extractGeminiResponseText(response) {
  const payload = response?.response || response
  const parts = payload?.candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) {
    return ''
  }
  return parts
    .filter((part) => typeof part?.text === 'string' && !part.thought)
    .map((part) => part.text)
    .join('')
}

module.exports = router
