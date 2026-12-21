// 升级异步化单元测试
// 覆盖：startUpgrade 只等预检即返回（构建仍在进行）、后台完成后落盘成功并安排重启、
//       「已是该版本」/ 已有升级进行中不覆盖上一次升级记录、预检失败同步返回并落盘、
//       后台步骤失败时回退工作区、释放锁、不重启

process.env.UPGRADE_EXIT_DELAY_MS = '1'

jest.mock('child_process', () => ({ execFile: jest.fn() }))
jest.mock('../../src/utils/logger', () => ({
  warn: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
  success: jest.fn(),
  security: jest.fn()
}))

const mockStore = new Map()
const mockClient = {
  set: jest.fn(async (key, value, ...args) => {
    if (args.includes('NX') && mockStore.has(key)) {
      return null
    }
    mockStore.set(key, value)
    return 'OK'
  }),
  get: jest.fn(async (key) => (mockStore.has(key) ? mockStore.get(key) : null)),
  del: jest.fn(async (key) => (mockStore.delete(key) ? 1 : 0)),
  exists: jest.fn(async (key) => (mockStore.has(key) ? 1 : 0))
}
jest.mock('../../src/models/redis', () => ({ getClientSafe: () => mockClient }))

const mockGitCalls = []
jest.mock('../../src/services/upgradeService', () => ({
  ROOT_DIR: '/tmp',
  TAG_RE: /^v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/,
  getCurrentVersion: jest.fn(() => '3.1.5'),
  compareSemver: jest.fn((a, b) => (a === b ? 0 : a < b ? -1 : 1)),
  listRemoteTags: jest.fn(async () => ['v3.1.5', 'v3.1.6']),
  isLockVersionOnlyChange: jest.fn(),
  getDiffFacts: jest.fn(async () => ({ files: [] })),
  planSteps: jest.fn(async () => ({
    steps: [
      { name: 'checkout', label: '拉取代码', needed: true },
      { name: 'npmInstall', label: '安装后端依赖', needed: false },
      { name: 'npmInstallWeb', label: '安装前端依赖', needed: false },
      { name: 'buildWeb', label: '重建前端', needed: true },
      { name: 'restart', label: '重启服务', needed: true }
    ]
  })),
  git: jest.fn(async (args) => {
    mockGitCalls.push(args.join(' '))
    if (args[0] === 'rev-parse') {
      return 'origin123456789\n'
    }
    if (args[0] === 'status') {
      return ''
    }
    return ''
  })
}))

const { execFile } = require('child_process')
const upgradeService = require('../../src/services/upgradeService')
const runner = require('../../src/services/upgradeRunner')

const flush = () => new Promise((resolve) => setImmediate(resolve))
const waitFor = async (pred, tries = 50) => {
  for (let i = 0; i < tries; i++) {
    if (await pred()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('waitFor timeout')
}
const lastRun = () => JSON.parse(mockStore.get(runner.STATE_KEY) || 'null')

let exitSpy
beforeEach(() => {
  mockStore.clear()
  mockGitCalls.length = 0
  execFile.mockReset()
  upgradeService.getCurrentVersion.mockReturnValue('3.1.5')
  upgradeService.listRemoteTags.mockResolvedValue(['v3.1.5', 'v3.1.6'])
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {})
})
afterEach(() => {
  exitSpy.mockRestore()
})

describe('startUpgrade（异步）', () => {
  it('预检通过即返回，构建在后台进行；完成后落盘成功、释放锁并安排重启', async () => {
    let finishBuild
    execFile.mockImplementation((_cmd, _args, _opts, cb) => {
      finishBuild = () => cb(null, 'built ok', '')
    })

    const state = await runner.startUpgrade('v3.1.6', { admin: 'dipin' })
    expect(state).toMatchObject({
      status: 'running',
      fromVersion: '3.1.5',
      toVersion: '3.1.6',
      triggeredBy: 'dipin'
    })
    expect(await runner.isLocked()).toBe(true)

    // 构建尚未完成时，状态可查到「重建前端 running」
    await waitFor(() => typeof finishBuild === 'function')
    expect(lastRun().steps.find((s) => s.name === 'buildWeb').status).toBe('running')
    expect(exitSpy).not.toHaveBeenCalled()

    finishBuild()
    await waitFor(() => lastRun().status === 'success')
    expect(lastRun()).toMatchObject({ result: 'restarting', willRestart: true })
    expect(await runner.isLocked()).toBe(false)
    await waitFor(() => exitSpy.mock.calls.length > 0)
    expect(exitSpy).toHaveBeenCalledWith(0)
    expect(mockGitCalls).toContain('checkout --detach refs/tags/v3.1.6')
  })

  it('后台步骤失败：回退工作区、落盘失败、释放锁、不重启', async () => {
    execFile.mockImplementation((_cmd, _args, _opts, cb) => {
      const err = new Error('exit 1')
      cb(err, '', 'vite build failed')
    })
    await runner.startUpgrade('v3.1.6')
    await waitFor(() => lastRun().status === 'failed')
    expect(lastRun()).toMatchObject({ result: 'failed_reverted_to_previous' })
    expect(lastRun().steps.find((s) => s.name === 'checkout').status).toBe('reverted')
    expect(lastRun().steps.find((s) => s.name === 'buildWeb').tailLog).toContain(
      'vite build failed'
    )
    expect(mockGitCalls).toContain('checkout --detach origin123456789')
    expect(await runner.isLocked()).toBe(false)
    await flush()
    expect(exitSpy).not.toHaveBeenCalled()
  })

  it('「已是该版本」直接 400，不拿锁、不覆盖上一次升级记录', async () => {
    mockStore.set(runner.STATE_KEY, JSON.stringify({ status: 'success', targetTag: 'v3.1.5' }))
    await expect(runner.startUpgrade('v3.1.5')).rejects.toMatchObject({
      statusCode: 400,
      alreadyCurrent: true
    })
    expect(lastRun()).toEqual({ status: 'success', targetTag: 'v3.1.5' })
    expect(await runner.isLocked()).toBe(false)
  })

  it('非法 tag 直接 400，不写状态', async () => {
    await expect(runner.startUpgrade('main')).rejects.toMatchObject({ statusCode: 400 })
    expect(mockStore.has(runner.STATE_KEY)).toBe(false)
  })

  it('已有升级进行中返回 409，不覆盖进行中的记录', async () => {
    mockStore.set(runner.LOCK_KEY, 'other')
    mockStore.set(runner.STATE_KEY, JSON.stringify({ status: 'running', targetTag: 'v3.1.6' }))
    await expect(runner.startUpgrade('v3.1.6')).rejects.toMatchObject({
      statusCode: 409,
      alreadyRunning: true
    })
    expect(lastRun()).toEqual({ status: 'running', targetTag: 'v3.1.6' })
  })

  it('预检失败（远端无此版本）同步返回 400，落盘失败并释放锁', async () => {
    upgradeService.listRemoteTags.mockResolvedValue(['v3.1.5'])
    await expect(runner.startUpgrade('v3.1.6')).rejects.toMatchObject({ statusCode: 400 })
    expect(lastRun()).toMatchObject({ status: 'failed', result: 'failed_service_unchanged' })
    expect(await runner.isLocked()).toBe(false)
    expect(mockGitCalls.some((c) => c.startsWith('checkout'))).toBe(false)
  })
})

describe('performUpgrade（同步语义保留）', () => {
  it('等全部步骤完成后返回最终状态', async () => {
    execFile.mockImplementation((_cmd, _args, _opts, cb) => cb(null, 'ok', ''))
    const state = await runner.performUpgrade('v3.1.6')
    expect(state).toMatchObject({ status: 'success', willRestart: true })
    await waitFor(() => exitSpy.mock.calls.length > 0)
  })
})
