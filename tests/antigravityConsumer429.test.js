/**
 * consumer 档 429 缓解：域名收敛仅 daily、429 不跨域 fallback、保留一次 2s 内部重试。
 */
jest.mock('axios', () => {
  const fn = jest.fn()
  fn.post = jest.fn()
  return fn
})
jest.mock('../src/utils/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  success: jest.fn()
}))

const axios = require('axios')
const ac = require('../src/services/antigravityClient')

const DAILY = 'https://daily-cloudcode-pa.googleapis.com'

describe('consumer 传输收敛', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    delete process.env.ANTIGRAVITY_API_URL
  })

  it('consumer 仅非 sandbox daily，且使用 cli UA', () => {
    const t = ac.resolveAntigravityTransport('tok', { project: 'aicode-consumers', consumer: true })
    expect(t.endpoints).toEqual([DAILY])
    expect(t.headers['User-Agent']).toMatch(/^antigravity\/cli\//)
    expect(t.headers['User-Agent']).toMatch(/auth_method=consumer/)
  })

  it('非 consumer 保持原有候选顺序', () => {
    const t = ac.resolveAntigravityTransport('tok', null)
    expect(t.endpoints[0]).toMatch(/sandbox/)
    expect(t.headers['User-Agent']).toMatch(/^antigravity\/hub\//)
  })
})

describe('consumer 429 不跨域放大', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    delete process.env.ANTIGRAVITY_API_URL
    axios.post.mockResolvedValue({
      data: { cloudaicompanionProject: 'aicode-consumers', currentTier: { id: 'free-tier' } }
    })
  })

  it(
    '429 只打 daily：初次 + 一次 2s 重试，共 2 次，不 fallback prod/sandbox',
    async () => {
      axios.mockRejectedValue({
        response: {
          status: 429,
          data: { error: { status: 'RESOURCE_EXHAUSTED', message: 'Resource has been exhausted' } }
        }
      })
      await expect(
        ac.request({
          accessToken: 'tok',
          requestData: { model: 'gemini-4-neon', request: { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] } },
          stream: false,
          timeoutMs: 5000
        })
      ).rejects.toMatchObject({ response: { status: 429 } })
      expect(axios).toHaveBeenCalledTimes(2)
      for (const call of axios.mock.calls) {
        expect(call[0].url).toBe(`${DAILY}/v1internal:streamGenerateContent`)
      }
    },
    15000
  )

  it('非 consumer 的 404 仍跨域 fallback', async () => {
    axios.post.mockRejectedValue(new Error('loadCodeAssist down'))
    axios.mockRejectedValue({
      response: { status: 404, data: { error: { message: 'Requested entity was not found.' } } }
    })
    await expect(
      ac.request({
        accessToken: 'tok-nonconsumer-xyz',
        requestData: { model: 'gemini-2.5-flash', request: { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] } },
        stream: false,
        timeoutMs: 5000
      })
    ).rejects.toBeTruthy()
    expect(axios.mock.calls.length).toBeGreaterThanOrEqual(2)
    const urls = axios.mock.calls.map((c) => c[0].url)
    expect(new Set(urls).size).toBeGreaterThanOrEqual(2)
  })
})