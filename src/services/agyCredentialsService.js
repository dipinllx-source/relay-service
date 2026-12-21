/**
 * Antigravity CLI（agy）凭据借用 + CLI 优先刷新。
 *
 * 背景：relay 自有 Antigravity OAuth 链路在上游被账号/地域 eligibility 拒绝时，
 * 本机已登录的 agy CLI 往往仍持有可用凭据。本服务把 agy 的凭据**只读借用**给 relay，
 * 并在过期时以对应 HOME spawn agy 触发其自身刷新（对齐 Claude 侧 CLI 优先刷新先例）。
 *
 * 多目录多账号：
 *   - 每个「根目录」是一个 HOME 样式的根，凭据位于 <root>/.gemini/antigravity-cli/antigravity-oauth-token
 *     （实测 agy 以 $HOME 派生该路径，故用不同 HOME 即可隔离账号）。
 *   - 根目录来源：环境变量 AGY_CREDENTIAL_DIRS（逗号/分号分隔）+ 默认包含当前 $HOME。
 *   - 目录→账号绑定：账号显式字段 agyHome 优先；否则按 token 内 id_token_email 与账号 email 匹配。
 *     不做「只有一个目录就猜给所有账号」的隐式绑定，避免串号。
 *
 * 安全约束：
 *   - 绝不写凭据文件（只 readFileSync）；刷新交给 agy 自己写。
 *   - 不打印 token 值；日志只带 root / email / expiry。
 *   - 借用失败一律返回 null，由调用方回退到账号自有 OAuth 凭据，不中断业务。
 */

const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')
const { promisify } = require('util')
const logger = require('../utils/logger')

const execFileAsync = promisify(execFile)

const TOKEN_REL_PATH = path.join('.gemini', 'antigravity-cli', 'antigravity-oauth-token')
const FRESH_MARGIN_MS = 60 * 1000
const READ_CACHE_TTL_MS = 5 * 1000
const SPAWN_TIMEOUT_MS = 60 * 1000
const MTIME_POLL_TIMEOUT_MS = 5 * 1000
const MTIME_POLL_INTERVAL_MS = 250

const readCache = new Map() // root -> { ts, token }
const inflightRefresh = new Map() // root -> Promise

function expandHome(p) {
  const s = String(p || '').trim()
  if (!s) {
    return ''
  }
  if (s === '~') {
    return process.env.HOME || '/root'
  }
  if (s.startsWith('~/')) {
    return path.join(process.env.HOME || '/root', s.slice(2))
  }
  return s
}

function tokenPath(root) {
  return path.join(root, TOKEN_REL_PATH)
}

/** 配置的凭据根目录列表（去重、展开 ~），默认包含当前 HOME 以开箱即用单账号。 */
function listRoots() {
  const fromEnv = String(process.env.AGY_CREDENTIAL_DIRS || '')
    .split(/[,;]/)
    .map((s) => expandHome(s))
    .filter(Boolean)
  const home = process.env.HOME || '/root'
  const roots = [home, ...fromEnv]
  return [...new Set(roots)]
}

function parseExpiry(value) {
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value === 'number') {
    return value
  }
  const ms = Date.parse(String(value))
  return Number.isFinite(ms) ? ms : null
}

/** 只读读取某根的凭据；失败/缺失返回 null。 */
function readToken(root) {
  try {
    const raw = fs.readFileSync(tokenPath(root), 'utf8')
    const obj = JSON.parse(raw)
    const t = obj && obj.token
    if (!t || !t.access_token) {
      return null
    }
    return {
      root,
      accessToken: t.access_token,
      refreshToken: t.refresh_token || null,
      expiry: parseExpiry(t.expiry),
      email: obj.id_token_email || null,
      authMethod: obj.auth_method || null
    }
  } catch (_) {
    return null
  }
}

function readTokenCached(root) {
  const hit = readCache.get(root)
  const now = Date.now()
  if (hit && now - hit.ts < READ_CACHE_TTL_MS) {
    return hit.token
  }
  const token = readToken(root)
  readCache.set(root, { ts: now, token })
  return token
}

function isFresh(token) {
  if (!token || !token.accessToken) {
    return false
  }
  if (token.expiry === null) {
    return true
  } // 无 expiry 字段时视为可用，交由上游判定
  return token.expiry - Date.now() > FRESH_MARGIN_MS
}

/** 账号 → 凭据根目录绑定。显式 agyHome 优先，其次 email 匹配；都不中返回 null。 */
function findRootForAccount(account) {
  if (!account) {
    return null
  }
  if (account.agyHome) {
    const root = expandHome(account.agyHome)
    return fs.existsSync(tokenPath(root)) ? root : null
  }
  const email = account.email ? String(account.email).toLowerCase() : null
  if (!email) {
    return null
  }
  for (const root of listRoots()) {
    const t = readTokenCached(root)
    if (t && t.email && String(t.email).toLowerCase() === email) {
      return root
    }
  }
  return null
}

function resolveAgyBin() {
  if (process.env.AGY_BIN) {
    return process.env.AGY_BIN
  }
  const candidates = ['agy', path.join(process.env.HOME || '/root', '.local', 'bin', 'agy')]
  for (const c of candidates) {
    if (c === 'agy') {
      return c
    } // 交给 PATH 解析
    if (fs.existsSync(c)) {
      return c
    }
  }
  return 'agy'
}

function proxyToUrl(proxy) {
  if (!proxy) {
    return null
  }
  const p = typeof proxy === 'string' ? safeParse(proxy) : proxy
  if (!p || !p.host) {
    return null
  }
  const protocol = p.protocol || 'http'
  const auth = p.username
    ? `${encodeURIComponent(p.username)}:${encodeURIComponent(p.password || '')}@`
    : ''
  const port = p.port ? `:${p.port}` : ''
  return `${protocol}://${auth}${p.host}${port}`
}

function safeParse(s) {
  try {
    return JSON.parse(s)
  } catch (_) {
    return null
  }
}

async function pollMtime(filePath, baselineMs, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (fs.statSync(filePath).mtimeMs > baselineMs) {
        return true
      }
    } catch (_) {
      // 文件暂不存在，继续等
    }
    await new Promise((r) => setTimeout(r, MTIME_POLL_INTERVAL_MS))
  }
  return false
}

/**
 * CLI 优先刷新：以 HOME=<root> spawn agy 触发其自身 token 刷新，再重读文件。
 * spawn 的非零退出（如 eligibility 报错）不视为失败——实测刷新发生在 eligibility 检查之前。
 * 同一根并发请求共用一个 in-flight Promise，避免重复 spawn。
 */
async function refreshViaCli(root, options = {}) {
  if (inflightRefresh.has(root)) {
    return inflightRefresh.get(root)
  }

  const task = (async () => {
    const filePath = tokenPath(root)
    let baselineMs = 0
    try {
      baselineMs = fs.statSync(filePath).mtimeMs
    } catch (_) {
      baselineMs = 0
    }

    const env = { ...process.env, HOME: root }
    const proxyUrl = proxyToUrl(options.proxy)
    if (proxyUrl) {
      env.HTTPS_PROXY = proxyUrl
      env.HTTP_PROXY = proxyUrl
    }

    try {
      await execFileAsync(resolveAgyBin(), ['-p', 'ping', '--output-format', 'text'], {
        timeout: SPAWN_TIMEOUT_MS,
        encoding: 'utf-8',
        env
      })
    } catch (cmdError) {
      if (cmdError && cmdError.code === 'ENOENT') {
        logger.warn(`[agy] binary not found; cannot CLI-refresh root=${root}`)
        return null
      }
      // 非零退出常见于 eligibility / 网络报错，但 token 可能已刷新，继续读文件判定
      logger.warn(`[agy] spawn exited with error for root=${root}: ${cmdError.message}`)
    }

    await pollMtime(filePath, baselineMs, MTIME_POLL_TIMEOUT_MS)
    readCache.delete(root)
    const token = readToken(root)
    if (isFresh(token)) {
      logger.info(
        `[agy] CLI-priority refresh ok root=${root} email=${token.email} expiry=${new Date(token.expiry).toISOString()}`
      )
      return token
    }
    logger.warn(`[agy] CLI-priority refresh did not yield a fresh token root=${root}`)
    return null
  })()

  inflightRefresh.set(root, task)
  try {
    return await task
  } finally {
    inflightRefresh.delete(root)
  }
}

/** 取某根的有效 access token：新鲜则直接用，过期则 CLI 优先刷新；失败返回 null。 */
async function getAccessTokenForRoot(root, options = {}) {
  const cached = readTokenCached(root)
  if (isFresh(cached)) {
    return cached.accessToken
  }
  const refreshed = await refreshViaCli(root, options)
  return refreshed ? refreshed.accessToken : null
}

/** 账号级入口：绑定根目录 → 取有效 token；未绑定或失败返回 null（调用方回退自有 OAuth）。 */
async function getAccessToken(account, options = {}) {
  const root = findRootForAccount(account)
  if (!root) {
    return null
  }
  return getAccessTokenForRoot(root, options)
}

/**
 * 读取 agy 在该 HOME 下 onboard 创建的**真实项目 ID**。
 * 上游许可校验(#3501)认的是 agy 注册过的项目（如 default-cli-project），
 * 伪造的 ag-<rand> 项目没有许可 → 必须复用 agy 的项目而非随机生成。
 * 未绑定 / 无项目文件时返回 null，调用方回退原有逻辑。
 */
function getAgyProjectId(account) {
  const root = account && account.agyHome ? expandHome(account.agyHome) : null
  if (!root) {
    return null
  }
  const dir = path.join(root, '.gemini', 'config', 'projects')
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
    if (!files.length) {
      return null
    }
    const preferred = files.includes('default-cli-project.json')
      ? 'default-cli-project.json'
      : files[0]
    const obj = JSON.parse(fs.readFileSync(path.join(dir, preferred), 'utf8'))
    return obj.id || obj.projectId || preferred.replace(/\.json$/, '')
  } catch (_) {
    return null
  }
}

/** 遮罩 token：只保留首尾少量字符，用于页面确认「读到的是哪一份凭据」。 */
function maskToken(value) {
  const s = String(value || '')
  if (s.length <= 24) {
    return s ? `${s.slice(0, 4)}…` : ''
  }
  return `${s.slice(0, 12)}…${s.slice(-6)}`
}

/**
 * 新增账号前确认 agy 是否已在该 HOME 下登录成功（只读，不返回 token 明文）。
 * @returns {{root, tokenPath, present, email, authMethod, expiry, expired, hasRefreshToken,
 *            maskedToken, projectId}}
 */
function inspectRoot(rootInput) {
  const root = expandHome(rootInput)
  const file = tokenPath(root)
  const t = readToken(root)
  if (!t) {
    return { root, tokenPath: file, present: false, fileExists: fs.existsSync(file) }
  }
  return {
    root,
    tokenPath: file,
    present: true,
    fileExists: true,
    email: t.email,
    authMethod: t.authMethod,
    expiry: t.expiry ? new Date(t.expiry).toISOString() : null,
    // agy 会在过期时由服务调用 CLI 刷新；有 refresh token 时过期并不影响接入
    expired: t.expiry !== null && t.expiry <= Date.now(),
    hasRefreshToken: !!t.refreshToken,
    maskedToken: maskToken(t.accessToken),
    projectId: getAgyProjectId({ agyHome: root })
  }
}

/** 管理/诊断用：列出各根的绑定信息（不含 token 值）。 */
function listCredentials() {
  return listRoots().map((root) => {
    const t = readTokenCached(root)
    return {
      root,
      present: !!t,
      email: t ? t.email : null,
      authMethod: t ? t.authMethod : null,
      expiry: t && t.expiry ? new Date(t.expiry).toISOString() : null,
      fresh: isFresh(t)
    }
  })
}

module.exports = {
  listRoots,
  findRootForAccount,
  readToken,
  getAccessToken,
  getAccessTokenForRoot,
  getAgyProjectId,
  refreshViaCli,
  listCredentials,
  inspectRoot
}
