/**
 * 连通性测试路由 MUST 把前端模型下拉的选择（body.model）传给服务层。
 *
 * 背景 bug：claude 的 /test 与 /test-sync、bedrock 的 /test 都不读 req.body.model，
 * 前端 UnifiedTestModal 发送的 { model: selectedModel } 被静默丢弃，服务层回落到硬编码
 * 默认模型；该默认模型（claude-sonnet-4-5-20250929）于 2026-11-30 退役后测试必 404，
 * 且用户在页面上改选任何模型都无效。对照 openai / claude-console 路由本就接对了。
 */

const mockRouter = { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() }

jest.mock('express', () => ({ Router: () => mockRouter }), { virtual: true })

jest.mock('../src/middleware/auth', () => ({
  authenticateAdmin: jest.fn((_req, _res, next) => next())
}))

jest.mock('../src/utils/logger', () => ({
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
  success: jest.fn()
}))

const mockClaudeRelay = {
  testAccountConnection: jest.fn(async () => {}),
  testAccountConnectionSync: jest.fn(async () => ({ success: true }))
}
jest.mock('../src/services/relay/claudeRelayService', () => mockClaudeRelay)

const mockClaudeAccount = { getAccount: jest.fn(async () => ({ id: 'acc-1', name: 'a' })) }
jest.mock('../src/services/account/claudeAccountService', () => mockClaudeAccount)

const mockBedrock = { testAccountConnection: jest.fn(async () => {}) }
jest.mock('../src/services/account/bedrockAccountService', () => mockBedrock)

jest.mock('../src/services/accountGroupService', () => ({}))
jest.mock('../src/services/accountTestSchedulerService', () => ({
  validateCronExpression: jest.fn(() => true)
}))
jest.mock('../src/services/apiKeyService', () => ({}))
jest.mock('../src/models/redis', () => ({
  saveAccountTestResult: jest.fn(async () => {}),
  setAccountLastTestTime: jest.fn(async () => {})
}))
jest.mock('../src/utils/oauthHelper', () => ({}))
jest.mock('../src/utils/costCalculator', () => ({}))
jest.mock('../src/utils/webhookNotifier', () => ({}))
jest.mock('../src/routes/admin/utils', () => ({
  formatAccountExpiry: jest.fn(),
  mapExpiryField: (u) => ({ ...u }),
  pruneDanglingGroupRefs: jest.fn(async () => [])
}))

require('../src/routes/admin/claudeAccounts')
require('../src/routes/admin/bedrockAccounts')

// 路由在 require 时注册；beforeEach 的 clearAllMocks 会清掉 mock.calls，
// 因此必须在加载时一次性捕获 handler，之后按路径取用。
const handlers = {}
for (const call of mockRouter.post.mock.calls) {
  handlers[call[0]] = call[2]
}
const handler = (path) => handlers[path]

function createResponse() {
  const res = {
    statusCode: 200,
    body: null,
    headersSent: false,
    json: jest.fn((p) => {
      res.body = p
      return res
    }),
    status: jest.fn((c) => {
      res.statusCode = c
      return res
    }),
    getHeader: jest.fn(() => null),
    writeHead: jest.fn(),
    write: jest.fn(),
    end: jest.fn()
  }
  return res
}

describe('连通性测试路由透传模型选择', () => {
  beforeEach(() => jest.clearAllMocks())

  it('claude /test 把 body.model 作为第三参传给服务层', async () => {
    const res = createResponse()
    await handler('/claude-accounts/:accountId/test')(
      { params: { accountId: 'acc-1' }, body: { model: 'claude-sonnet-4-6' } },
      res
    )
    expect(mockClaudeRelay.testAccountConnection).toHaveBeenCalledWith(
      'acc-1',
      res,
      'claude-sonnet-4-6'
    )
  })

  it('claude /test 未带 model 时传 undefined，交由服务层默认值', async () => {
    const res = createResponse()
    await handler('/claude-accounts/:accountId/test')({ params: { accountId: 'acc-1' } }, res)
    expect(mockClaudeRelay.testAccountConnection).toHaveBeenCalledWith('acc-1', res, undefined)
  })

  it('claude /test-sync 把 body.model 作为第二参传给服务层', async () => {
    const res = createResponse()
    await handler('/claude-accounts/:accountId/test-sync')(
      { params: { accountId: 'acc-1' }, body: { model: 'claude-haiku-4-5' } },
      res
    )
    expect(mockClaudeRelay.testAccountConnectionSync).toHaveBeenCalledWith(
      'acc-1',
      'claude-haiku-4-5'
    )
  })

  it('bedrock /test 把 body.model 作为第三参传给服务层', async () => {
    const res = createResponse()
    await handler('/:accountId/test')(
      { params: { accountId: 'acc-b' }, body: { model: 'us.anthropic.claude-sonnet-4-6-v1:0' } },
      res
    )
    expect(mockBedrock.testAccountConnection).toHaveBeenCalledWith(
      'acc-b',
      res,
      'us.anthropic.claude-sonnet-4-6-v1:0'
    )
  })

  it('bedrock /test 未带 model 时传 undefined', async () => {
    const res = createResponse()
    await handler('/:accountId/test')({ params: { accountId: 'acc-b' }, body: {} }, res)
    expect(mockBedrock.testAccountConnection).toHaveBeenCalledWith('acc-b', res, undefined)
  })
})
