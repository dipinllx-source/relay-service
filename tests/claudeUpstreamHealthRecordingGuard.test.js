/**
 * 防回归守卫：v3.2.0 曾因旧底整文件覆盖丢失 upstreamHealthService 的 4 处记录
 * （http 非 200 ×2、流内 error ×1 等），导致上游健康页 claude 异常明细缺失。
 * 本测试静态断言记录点存在，防止再次被覆盖丢失。
 */
const fs = require('fs')
const path = require('path')

describe('upstreamHealth recording guard', () => {
  const src = fs.readFileSync(
    path.join(__dirname, '../src/services/relay/claudeRelayService.js'),
    'utf8'
  )

  it('imports upstreamHealthService', () => {
    expect(src).toContain("require('../upstreamHealthService')")
  })

  it('keeps at least 3 claude record call sites (http x2 + sse)', () => {
    const records = src.match(/upstreamHealthService\s*\n?\s*\.record\(\{/g) || []
    expect(records.length).toBeGreaterThanOrEqual(3)
    expect(src).toContain("channel: 'http'")
    expect(src).toContain("channel: 'sse'")
  })
})
