/**
 * agyCredentialsService 回归测试：多目录多账号凭据借用 + CLI 优先刷新。
 * 用真实临时目录 + mock child_process.execFile 模拟 agy 刷新写回凭据。
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

jest.mock('../src/utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}))

const mockExecFile = jest.fn()
jest.mock('child_process', () => ({
  execFile: (...args) => mockExecFile(...args)
}))

const svc = require('../src/services/agyCredentialsService')

const TOKEN_REL = path.join('.gemini', 'antigravity-cli', 'antigravity-oauth-token')

function makeRoot(base, name, { email, expiry, accessToken = `at-${name}` }) {
  const root = path.join(base, name)
  const file = path.join(root, TOKEN_REL)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(
    file,
    JSON.stringify({
      token: { access_token: accessToken, refresh_token: `rt-${name}`, expiry },
      auth_method: 'consumer',
      id_token_email: email
    })
  )
  return { root, file }
}

const iso = (ms) => new Date(ms).toISOString()

describe('agyCredentialsService 多目录与绑定', () => {
  let base
  let oldHome
  let oldDirs

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-test-'))
    oldHome = process.env.HOME
    oldDirs = process.env.AGY_CREDENTIAL_DIRS
    mockExecFile.mockReset()
  })

  afterEach(() => {
    process.env.HOME = oldHome
    if (oldDirs === undefined) {
      delete process.env.AGY_CREDENTIAL_DIRS
    } else {
      process.env.AGY_CREDENTIAL_DIRS = oldDirs
    }
    fs.rmSync(base, { recursive: true, force: true })
  })

  it('listRoots 合并 HOME 与 AGY_CREDENTIAL_DIRS 并去重', () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() + 3600e3) })
    const b = makeRoot(base, 'b', { email: 'b@x.com', expiry: iso(Date.now() + 3600e3) })
    process.env.HOME = a.root
    process.env.AGY_CREDENTIAL_DIRS = `${b.root},${a.root}`
    const roots = svc.listRoots()
    expect(roots).toEqual([a.root, b.root])
  })

  it('按 email 匹配绑定目录', () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() + 3600e3) })
    const b = makeRoot(base, 'b', { email: 'b@x.com', expiry: iso(Date.now() + 3600e3) })
    process.env.HOME = a.root
    process.env.AGY_CREDENTIAL_DIRS = b.root
    expect(svc.findRootForAccount({ email: 'b@x.com' })).toBe(b.root)
    expect(svc.findRootForAccount({ email: 'A@X.COM' })).toBe(a.root)
  })

  it('显式 agyHome 优先于 email 匹配', () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() + 3600e3) })
    const b = makeRoot(base, 'b', { email: 'b@x.com', expiry: iso(Date.now() + 3600e3) })
    process.env.HOME = a.root
    expect(svc.findRootForAccount({ email: 'a@x.com', agyHome: b.root })).toBe(b.root)
  })

  it('email 不匹配且无显式目录时不隐式绑定（防串号）', () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() + 3600e3) })
    process.env.HOME = a.root
    delete process.env.AGY_CREDENTIAL_DIRS
    expect(svc.findRootForAccount({ email: 'other@x.com' })).toBeNull()
    expect(svc.findRootForAccount({})).toBeNull()
  })

  it('新鲜 token 直接借用，不 spawn', async () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() + 3600e3) })
    process.env.HOME = a.root
    const token = await svc.getAccessToken({ email: 'a@x.com' })
    expect(token).toBe('at-a')
    expect(mockExecFile).not.toHaveBeenCalled()
  })

  it('过期 token 触发 CLI 优先刷新：spawn 以 HOME=根目录，刷新后读到新 token', async () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() - 1000) })
    process.env.HOME = a.root
    mockExecFile.mockImplementation((cmd, args, opts, cb) => {
      // 模拟 agy 自刷新：写回新鲜凭据（服务本身绝不写文件）
      expect(opts.env.HOME).toBe(a.root)
      fs.writeFileSync(
        a.file,
        JSON.stringify({
          token: {
            access_token: 'at-refreshed',
            refresh_token: 'rt-new',
            expiry: iso(Date.now() + 3600e3)
          },
          id_token_email: 'a@x.com'
        })
      )
      // 保证 mtime 严格前进，避免与 baseline 同毫秒导致轮询空等
      fs.utimesSync(a.file, new Date(), new Date(Date.now() + 1000))
      cb(null, { stdout: 'OK' })
    })
    const token = await svc.getAccessToken({ email: 'a@x.com' })
    expect(token).toBe('at-refreshed')
    expect(mockExecFile).toHaveBeenCalledTimes(1)
  })

  it('spawn 非零退出（eligibility 报错）仍读取刷新结果', async () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() - 1000) })
    process.env.HOME = a.root
    mockExecFile.mockImplementation((cmd, args, opts, cb) => {
      fs.writeFileSync(
        a.file,
        JSON.stringify({
          token: { access_token: 'at-refreshed', expiry: iso(Date.now() + 3600e3) },
          id_token_email: 'a@x.com'
        })
      )
      // 保证 mtime 严格前进，避免与 baseline 同毫秒导致轮询空等
      fs.utimesSync(a.file, new Date(), new Date(Date.now() + 1000))
      const err = new Error('Eligibility check failed')
      cb(err)
    })
    expect(await svc.getAccessToken({ email: 'a@x.com' })).toBe('at-refreshed')
  }, 15000)

  it('刷新后仍过期则返回 null（调用方回退自有 OAuth）', async () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() - 1000) })
    process.env.HOME = a.root
    mockExecFile.mockImplementation((cmd, args, opts, cb) => cb(null, { stdout: 'OK' }))
    expect(await svc.getAccessToken({ email: 'a@x.com' })).toBeNull()
  }, 15000)

  it('agy 二进制缺失（ENOENT）返回 null 不抛', async () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() - 1000) })
    process.env.HOME = a.root
    mockExecFile.mockImplementation((cmd, args, opts, cb) => {
      const err = new Error('spawn agy ENOENT')
      err.code = 'ENOENT'
      cb(err)
    })
    expect(await svc.getAccessToken({ email: 'a@x.com' })).toBeNull()
  })

  it('同根并发请求共用一次 spawn', async () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() - 1000) })
    process.env.HOME = a.root
    mockExecFile.mockImplementation((cmd, args, opts, cb) => {
      setTimeout(() => {
        fs.writeFileSync(
          a.file,
          JSON.stringify({
            token: { access_token: 'at-refreshed', expiry: iso(Date.now() + 3600e3) },
            id_token_email: 'a@x.com'
          })
        )
        cb(null, { stdout: 'OK' })
      }, 30)
    })
    const [t1, t2] = await Promise.all([
      svc.getAccessToken({ email: 'a@x.com' }),
      svc.getAccessToken({ email: 'a@x.com' })
    ])
    expect(t1).toBe('at-refreshed')
    expect(t2).toBe('at-refreshed')
    expect(mockExecFile).toHaveBeenCalledTimes(1)
  })

  it('借用过程不写凭据文件（只读）', async () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() + 3600e3) })
    process.env.HOME = a.root
    const before = fs.readFileSync(a.file, 'utf8')
    await svc.getAccessToken({ email: 'a@x.com' })
    expect(fs.readFileSync(a.file, 'utf8')).toBe(before)
  })

  it('listCredentials 只暴露元信息不含 token', () => {
    const a = makeRoot(base, 'a', { email: 'a@x.com', expiry: iso(Date.now() + 3600e3) })
    process.env.HOME = a.root
    const list = svc.listCredentials()
    expect(list[0].email).toBe('a@x.com')
    expect(list[0].fresh).toBe(true)
    expect(JSON.stringify(list)).not.toContain('at-a')
  })
})
