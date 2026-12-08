/**
 * getOauthClientForAccount：对外 gemini 路径统一 client 入口。
 * agy 绑定的 antigravity 账号必须走 shim（relay 库无 refresh token，
 * 直接 getOauthClient 会在 getAccessToken() 抛 "No refresh token ..."）。
 */
jest.mock('../src/models/redis', () => ({}))
jest.mock('../src/utils/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  success: jest.fn()
}))
jest.mock('../src/services/agyCredentialsService', () => ({
  findRootForAccount: jest.fn(),
  getAccessTokenForRoot: jest.fn(),
  getAccessToken: jest.fn()
}))

const agyCredentialsService = require('../src/services/agyCredentialsService')
const geminiAccountService = require('../src/services/account/geminiAccountService')

describe('getOauthClientForAccount', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('agy 绑定的 antigravity 账号返回借用 shim，getAccessToken 取 agy 凭据', async () => {
    agyCredentialsService.findRootForAccount.mockReturnValue('/opt/agy-accounts/agy-x')
    agyCredentialsService.getAccessTokenForRoot.mockResolvedValue('fresh-agy-token')
    const account = {
      id: 'a1',
      oauthProvider: 'antigravity',
      agyHome: '/opt/agy-accounts/agy-x',
      accessToken: 'stale',
      refreshToken: ''
    }
    const client = await geminiAccountService.getOauthClientForAccount(account, null)
    expect(client.__agyBorrowed).toBe(true)
    await expect(client.getAccessToken()).resolves.toEqual({ token: 'fresh-agy-token' })
    expect(agyCredentialsService.getAccessTokenForRoot).toHaveBeenCalledWith(
      '/opt/agy-accounts/agy-x',
      { proxy: null }
    )
  })

  it('agy 借用失败时回退账号自带 token，不抛 No refresh token', async () => {
    agyCredentialsService.findRootForAccount.mockReturnValue('/opt/agy-accounts/agy-x')
    agyCredentialsService.getAccessTokenForRoot.mockResolvedValue(null)
    const account = {
      id: 'a2',
      oauthProvider: 'antigravity',
      agyHome: '/opt/agy-accounts/agy-x',
      accessToken: 'account-token',
      refreshToken: ''
    }
    const client = await geminiAccountService.getOauthClientForAccount(account, null)
    await expect(client.getAccessToken()).resolves.toEqual({ token: 'account-token' })
  })
})