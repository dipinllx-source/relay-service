const express = require('express')
const request = require('supertest')

jest.mock('../src/middleware/auth', () => ({
  authenticateAdmin: (req, res, next) => next()
}))

jest.mock('../src/services/account/geminiAccountService', () => ({
  getAccount: jest.fn(),
  ensureValidToken: jest.fn(),
  getOauthClient: jest.fn(),
  getAntigravityOauthClient: jest.fn(),
  loadCodeAssist: jest.fn(),
  updateTempProjectId: jest.fn(),
  generateContent: jest.fn(),
  generateContentAntigravity: jest.fn()
}))

jest.mock('../src/services/accountGroupService', () => ({}))
jest.mock('../src/services/apiKeyService', () => ({}))
jest.mock('../src/models/redis', () => ({}))
jest.mock('../src/utils/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  success: jest.fn()
}))
jest.mock('../src/utils/webhookNotifier', () => ({}))
jest.mock('../src/routes/admin/utils', () => ({
  formatAccountExpiry: jest.fn((account) => account),
  mapExpiryField: jest.fn((updates) => updates),
  pruneDanglingGroupRefs: jest.fn()
}))

const geminiAccountService = require('../src/services/account/geminiAccountService')
const geminiAccountsRouter = require('../src/routes/admin/geminiAccounts')

const ACCOUNT_ID = 'acc-1'
const fakeClient = { getAccessToken: jest.fn() }

const buildApp = () => {
  const app = express()
  app.use(express.json())
  app.use('/admin/gemini-accounts', geminiAccountsRouter)
  return app
}

const okResponse = (text) => ({
  response: {
    candidates: [
      {
        content: {
          parts: [{ text: 'internal reasoning', thought: true }, { text }]
        }
      }
    ]
  }
})

const mockAccount = (overrides = {}) => {
  const account = {
    id: ACCOUNT_ID,
    name: 'Gemini Test',
    oauthProvider: 'gemini-cli',
    projectId: 'proj-configured',
    tempProjectId: '',
    refreshToken: 'refresh-token',
    proxy: null,
    ...overrides
  }
  geminiAccountService.getAccount.mockResolvedValue(account)
  geminiAccountService.ensureValidToken.mockResolvedValue({
    success: true,
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    account
  })
  return account
}

describe('POST /admin/gemini-accounts/:accountId/test', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    geminiAccountService.getOauthClient.mockResolvedValue(fakeClient)
    geminiAccountService.getAntigravityOauthClient.mockResolvedValue(fakeClient)
  })

  it('returns 404 when account does not exist', async () => {
    geminiAccountService.getAccount.mockResolvedValue(null)

    const response = await request(buildApp()).post(`/admin/gemini-accounts/${ACCOUNT_ID}/test`)

    expect(response.status).toBe(404)
    expect(geminiAccountService.ensureValidToken).not.toHaveBeenCalled()
  })

  it('returns 401 when token refresh fails', async () => {
    mockAccount()
    geminiAccountService.ensureValidToken.mockResolvedValue({
      success: false,
      error: 'invalid_grant'
    })

    const response = await request(buildApp()).post(`/admin/gemini-accounts/${ACCOUNT_ID}/test`)

    expect(response.status).toBe(401)
    expect(response.body).toEqual({ error: 'Token refresh failed', message: 'invalid_grant' })
    expect(geminiAccountService.generateContent).not.toHaveBeenCalled()
  })

  it('routes gemini-cli accounts through Code Assist generateContent with configured projectId', async () => {
    mockAccount({ proxy: JSON.stringify({ type: 'socks5', host: '127.0.0.1', port: 1080 }) })
    geminiAccountService.generateContent.mockResolvedValue(okResponse('hello'))

    const response = await request(buildApp())
      .post(`/admin/gemini-accounts/${ACCOUNT_ID}/test`)
      .send({ model: 'gemini-3.1-pro-preview' })

    expect(response.status).toBe(200)
    expect(response.body.success).toBe(true)
    expect(response.body.data).toMatchObject({
      accountId: ACCOUNT_ID,
      model: 'gemini-3.1-pro-preview',
      responseText: 'hello'
    })

    const proxy = { type: 'socks5', host: '127.0.0.1', port: 1080 }
    expect(geminiAccountService.getOauthClient).toHaveBeenCalledWith(
      'access-token',
      'refresh-token',
      proxy,
      'gemini-cli'
    )
    expect(geminiAccountService.loadCodeAssist).not.toHaveBeenCalled()
    expect(geminiAccountService.generateContentAntigravity).not.toHaveBeenCalled()

    const [client, requestData, userPromptId, projectId, sessionId, proxyArg] =
      geminiAccountService.generateContent.mock.calls[0]
    expect(client).toBe(fakeClient)
    expect(requestData.model).toBe('gemini-3.1-pro-preview')
    expect(requestData.request.contents[0].parts[0].text).toBe('hi')
    expect(userPromptId).toMatch(/^admin-test-/)
    expect(projectId).toBe('proj-configured')
    expect(sessionId).toBeNull()
    expect(proxyArg).toEqual(proxy)
  })

  it('discovers and caches projectId via loadCodeAssist when none is configured', async () => {
    mockAccount({ projectId: '', tempProjectId: '' })
    geminiAccountService.loadCodeAssist.mockResolvedValue({
      cloudaicompanionProject: 'proj-discovered'
    })
    geminiAccountService.generateContent.mockResolvedValue(okResponse('ok'))

    const response = await request(buildApp()).post(`/admin/gemini-accounts/${ACCOUNT_ID}/test`)

    expect(response.status).toBe(200)
    expect(geminiAccountService.loadCodeAssist).toHaveBeenCalledWith(fakeClient, null, null)
    expect(geminiAccountService.updateTempProjectId).toHaveBeenCalledWith(
      ACCOUNT_ID,
      'proj-discovered'
    )
    expect(geminiAccountService.generateContent.mock.calls[0][3]).toBe('proj-discovered')
  })

  it('returns 403 when gemini-cli account has no projectId and loadCodeAssist returns none', async () => {
    mockAccount({ projectId: '', tempProjectId: '' })
    geminiAccountService.loadCodeAssist.mockResolvedValue({})

    const response = await request(buildApp()).post(`/admin/gemini-accounts/${ACCOUNT_ID}/test`)

    expect(response.status).toBe(403)
    expect(response.body.success).toBe(false)
    expect(geminiAccountService.generateContent).not.toHaveBeenCalled()
  })

  it('explains ineligible tiers from loadCodeAssist in the 403 message', async () => {
    mockAccount({ projectId: '', tempProjectId: '' })
    geminiAccountService.loadCodeAssist.mockResolvedValue({
      allowedTiers: [
        {
          id: 'standard-tier',
          name: 'Gemini Code Assist',
          userDefinedCloudaicompanionProject: true
        }
      ],
      ineligibleTiers: [
        {
          tierId: 'free-tier',
          tierName: 'Gemini Code Assist for individuals',
          reasonCode: 'UNSUPPORTED_CLIENT',
          reasonMessage: 'This client is no longer supported'
        }
      ]
    })

    const response = await request(buildApp()).post(`/admin/gemini-accounts/${ACCOUNT_ID}/test`)

    expect(response.status).toBe(403)
    expect(response.body.message).toContain(
      'Gemini Code Assist for individuals (UNSUPPORTED_CLIENT: This client is no longer supported)'
    )
    expect(response.body.message).toContain('Requires a GCP project: Gemini Code Assist')
    expect(geminiAccountService.updateTempProjectId).not.toHaveBeenCalled()
  })

  it('routes antigravity accounts through generateContentAntigravity with a stable temp projectId', async () => {
    mockAccount({ oauthProvider: 'antigravity', projectId: '', tempProjectId: '' })
    geminiAccountService.generateContentAntigravity.mockResolvedValue(okResponse('pong'))

    const response = await request(buildApp()).post(`/admin/gemini-accounts/${ACCOUNT_ID}/test`)

    expect(response.status).toBe(200)
    expect(response.body.data.responseText).toBe('pong')
    expect(geminiAccountService.loadCodeAssist).not.toHaveBeenCalled()
    expect(geminiAccountService.generateContent).not.toHaveBeenCalled()

    const projectId = geminiAccountService.generateContentAntigravity.mock.calls[0][3]
    expect(projectId).toMatch(/^ag-[0-9a-f]{16}$/)
    expect(geminiAccountService.updateTempProjectId).toHaveBeenCalledWith(ACCOUNT_ID, projectId)
  })

  it('surfaces upstream error message on failure', async () => {
    mockAccount()
    const upstreamError = new Error('Request failed with status code 403')
    upstreamError.response = {
      status: 403,
      data: { error: { message: 'The caller does not have permission' } }
    }
    geminiAccountService.generateContent.mockRejectedValue(upstreamError)

    const response = await request(buildApp()).post(`/admin/gemini-accounts/${ACCOUNT_ID}/test`)

    expect(response.status).toBe(500)
    expect(response.body).toMatchObject({
      success: false,
      error: 'Test failed',
      message: 'The caller does not have permission'
    })
  })
})
