/**
 * Gemini / Code Assist / Antigravity 上游请求头与 sub2api（0.2.25）对齐的回归测试
 *
 * 对照 sub2api：
 *   - Code Assist：Content-Type / Authorization / User-Agent: GeminiCLI/0.1.5 (Windows; AMD64)
 *   - AI Studio API Key：Content-Type / X-Goog-Api-Key，Key 不出现在 URL
 *   - AI Studio OAuth：Content-Type / Authorization
 *   - Antigravity：仅 Content-Type / Authorization / User-Agent: antigravity/hub/2.23.0 windows/amd64
 *   - 传输层：不发 Accept，Accept-Encoding: gzip（Go net/http 默认），不带 axios UA
 * 线上头通过本地 http 服务抓 rawHeaders 校验（忽略 Host / Content-Length / Connection 传输头）。
 */

jest.mock('../src/utils/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  success: jest.fn(),
  api: jest.fn()
}))

jest.mock('../src/utils/antigravityUpstreamDump', () => ({
  dumpAntigravityUpstreamRequest: jest.fn(() => Promise.resolve())
}))

const http = require('http')
const axios = require('axios')

const TRANSPORT = new Set(['host', 'content-length', 'connection'])

let server
let baseUrl
let lastRaw = []

beforeAll(
  () =>
    new Promise((resolve) => {
      server = http.createServer((req, res) => {
        lastRaw = []
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
          if (!TRANSPORT.has(req.rawHeaders[i].toLowerCase())) {
            lastRaw.push([req.rawHeaders[i], req.rawHeaders[i + 1]])
          }
        }
        req.resume()
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ url: req.url, models: [] }))
        })
      })
      server.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`
        resolve()
      })
    })
)

afterAll(() => new Promise((resolve) => server.close(resolve)))

const asObject = (raw) => Object.fromEntries(raw)

describe('googleUpstreamHeaders 构造器', () => {
  const h = require('../src/utils/googleUpstreamHeaders')

  afterEach(() => {
    delete process.env.ANTIGRAVITY_USER_AGENT_VERSION
  })

  test('Code Assist 线上头 = sub2api', async () => {
    await axios.post(
      `${baseUrl}/v1internal:generateContent`,
      { a: 1 },
      {
        headers: h.buildCodeAssistHeaders('tok')
      }
    )
    expect(asObject(lastRaw)).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer tok',
      'User-Agent': 'GeminiCLI/0.1.5 (Windows; AMD64)',
      'Accept-Encoding': 'gzip'
    })
  })

  test('AI Studio API Key 线上头 = sub2api（无 Accept、无 axios UA）', async () => {
    await axios.post(
      `${baseUrl}/v1beta/models/m:generateContent`,
      { a: 1 },
      {
        headers: h.buildAiStudioApiKeyHeaders('k1')
      }
    )
    expect(asObject(lastRaw)).toEqual({
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': 'k1',
      'Accept-Encoding': 'gzip'
    })
  })

  test('AI Studio API Key GET 不带 Content-Type', async () => {
    await axios.get(`${baseUrl}/v1beta/models`, {
      headers: h.buildAiStudioApiKeyHeaders('k1', { body: false })
    })
    expect(asObject(lastRaw)).toEqual({ 'X-Goog-Api-Key': 'k1', 'Accept-Encoding': 'gzip' })
  })

  test('AI Studio OAuth Bearer 线上头 = sub2api', async () => {
    await axios.post(`${baseUrl}/x`, { a: 1 }, { headers: h.buildAiStudioBearerHeaders('tok') })
    expect(asObject(lastRaw)).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer tok',
      'Accept-Encoding': 'gzip'
    })
  })

  test('Antigravity UA 默认 2.23.0，环境变量仅接受 x.y.z', () => {
    expect(h.buildAntigravityUserAgent()).toBe('antigravity/hub/2.23.0 windows/amd64')
    process.env.ANTIGRAVITY_USER_AGENT_VERSION = '2.30.1'
    expect(h.buildAntigravityUserAgent()).toBe('antigravity/hub/2.30.1 windows/amd64')
    process.env.ANTIGRAVITY_USER_AGENT_VERSION = 'v2.30'
    expect(h.buildAntigravityUserAgent()).toBe('antigravity/hub/2.23.0 windows/amd64')
  })
})

describe('antigravityClient 真实请求路径', () => {
  test('generateContent 只发 3 个业务头（无 Host 覆写 / requestType / axios 默认头）', async () => {
    process.env.ANTIGRAVITY_API_URL = baseUrl
    const antigravityClient = require('../src/services/antigravityClient')
    expect(antigravityClient.getAntigravityHeaders('tok', baseUrl)).not.toHaveProperty(
      'requestType'
    )

    await antigravityClient.request({
      accessToken: 'tok',
      requestData: { model: 'gemini-2.5-flash', request: { contents: [] } },
      projectId: 'p1',
      stream: false
    })
    expect(asObject(lastRaw)).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer tok',
      'User-Agent': 'antigravity/hub/2.23.0 windows/amd64',
      'Accept-Encoding': 'gzip'
    })
    expect(lastRaw.map(([k]) => k.toLowerCase())).not.toContain('requesttype')
    delete process.env.ANTIGRAVITY_API_URL
  })
})

describe('buildGeminiApiUrl 不再把 Key 拼进 URL', () => {
  let buildGeminiApiUrl
  beforeAll(() => {
    jest.isolateModules(() => {
      jest.doMock('../src/models/redis', () => ({}))
      ;({ buildGeminiApiUrl } = require('../src/handlers/geminiHandlers'))
    })
  })

  test.each([
    [
      'https://generativelanguage.googleapis.com',
      false,
      'https://generativelanguage.googleapis.com/v1beta/models/m:generateContent'
    ],
    [
      'https://generativelanguage.googleapis.com',
      true,
      'https://generativelanguage.googleapis.com/v1beta/models/m:streamGenerateContent?alt=sse'
    ],
    [
      'https://p.com/v1beta/models',
      true,
      'https://p.com/v1beta/models/m:streamGenerateContent?alt=sse'
    ],
    [
      'https://p.com/v1beta/models/{model}:{action}?foo=1',
      true,
      'https://p.com/v1beta/models/m:streamGenerateContent?foo=1&alt=sse'
    ]
  ])('%s stream=%s', (base, stream, expected) => {
    const action = stream ? 'streamGenerateContent' : 'generateContent'
    expect(buildGeminiApiUrl(base, 'm', action, 'SECRET', { stream })).toBe(expected)
  })

  test('listModels', () => {
    expect(
      buildGeminiApiUrl('https://generativelanguage.googleapis.com', null, null, 'SECRET', {
        listModels: true
      })
    ).toBe('https://generativelanguage.googleapis.com/v1beta/models')
  })
})
