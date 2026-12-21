// agy 凭据检查（新增 Antigravity 账号前确认已登录）：只读、不返回 token 明文
jest.mock('../src/utils/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  success: jest.fn()
}))

const fs = require('fs')
const os = require('os')
const path = require('path')
const agy = require('../src/services/agyCredentialsService')

let root
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-inspect-'))
})
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const writeToken = (obj) => {
  const dir = path.join(root, '.gemini', 'antigravity-cli')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'antigravity-oauth-token'), JSON.stringify(obj))
}

describe('inspectRoot', () => {
  it('未登录：返回期望的凭据路径，present=false', () => {
    const info = agy.inspectRoot(root)
    expect(info).toMatchObject({ root, present: false, fileExists: false })
    expect(info.tokenPath).toBe(path.join(root, '.gemini/antigravity-cli/antigravity-oauth-token'))
  })

  it('文件存在但无法解析：fileExists=true、present=false', () => {
    writeToken({ nothing: true })
    expect(agy.inspectRoot(root)).toMatchObject({ present: false, fileExists: true })
  })

  it('已登录：返回邮箱、过期时间、遮罩 token、项目 ID，不含明文', () => {
    const access = 'ya29.ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-secret-tail'
    const expiry = new Date(Date.now() + 3600 * 1000).toISOString()
    writeToken({
      token: { access_token: access, refresh_token: 'r-secret', expiry },
      id_token_email: 'user@example.com',
      auth_method: 'oauth'
    })
    const projects = path.join(root, '.gemini', 'config', 'projects')
    fs.mkdirSync(projects, { recursive: true })
    fs.writeFileSync(
      path.join(projects, 'default-cli-project.json'),
      JSON.stringify({ id: 'proj-1' })
    )

    const info = agy.inspectRoot(root)
    expect(info).toMatchObject({
      present: true,
      email: 'user@example.com',
      authMethod: 'oauth',
      expired: false,
      hasRefreshToken: true,
      projectId: 'proj-1'
    })
    expect(info.expiry).toBe(expiry)
    expect(info.maskedToken).toBe(`${access.slice(0, 12)}…${access.slice(-6)}`)
    expect(JSON.stringify(info)).not.toContain('secret-tail-')
    expect(JSON.stringify(info)).not.toContain('r-secret')
    expect(info).not.toHaveProperty('accessToken')
  })

  it('已过期：expired=true', () => {
    writeToken({ token: { access_token: 'x'.repeat(40), expiry: '2020-01-01T00:00:00Z' } })
    expect(agy.inspectRoot(root)).toMatchObject({
      present: true,
      expired: true,
      hasRefreshToken: false
    })
  })
})
