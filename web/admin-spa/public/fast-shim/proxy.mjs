// stdio JSON-RPC proxy between Codex Desktop and `codex app-server`.
// Enables native image_gen for an API-key relay and normalizes actor-mode auth
// responses to a plain API-key view. Other JSON-RPC messages pass through unchanged.
//
// Cross-platform build (macOS + Windows). Differences from the macOS-only upstream:
//   - the synchronous token prime no longer shells out to `curl -H '...'` (single quotes
//     break under cmd.exe, and the key would be visible in the process list); it runs a
//     tiny node child with fetch() and passes the key through the environment instead.
//   - the real CLI is spawned with windowsHide so no console window can flash.
import { spawn, execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { constants, homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [real, ...args] = process.argv.slice(2)
const LOG = join(dirname(fileURLToPath(import.meta.url)), 'shim.log')
const FROM = 'apikey'

function log(msg) {
  try {
    appendFileSync(LOG, `${new Date().toISOString()} pid=${process.pid} ${msg}\n`)
  } catch {
    // Logging is best-effort; never block the Desktop transport.
  }
}

const childEnv = { ...process.env }
const nativeImageArgs = []
let nativeImageProvider = null
if (process.env.CODEX_NATIVE_IMAGE_DISABLE !== '1') {
  try {
    const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')
    const configText = readFileSync(join(codexHome, 'config.toml'), 'utf8')
    const rootConfig = configText.split(/^\s*\[/m)[0]
    let provider = rootConfig.match(/^\s*model_provider\s*=\s*["']([^"']+)["']/m)?.[1]
    for (let i = 0; i < args.length; i++) {
      let raw = null
      if ((args[i] === '-c' || args[i] === '--config') && i < args.length - 1) raw = args[++i]
      else if (args[i].startsWith('--config=')) raw = args[i].slice('--config='.length)
      const override = raw?.match(/^\s*model_provider\s*=\s*["']([^"']+)["']/)
      if (override) provider = override[1]
    }
    if (provider && /^[A-Za-z0-9_-]+$/.test(provider)) {
      const auth = JSON.parse(readFileSync(join(codexHome, 'auth.json'), 'utf8'))
      const apiKey = auth.OPENAI_API_KEY
      if (typeof apiKey === 'string' && apiKey.trim()) {
        nativeImageProvider = provider
        childEnv.CODEX_NATIVE_RELAY_KEY = apiKey.trim()
        nativeImageArgs.push(
          '-c',
          `model_providers.${provider}.requires_openai_auth=false`,
          '-c',
          `model_providers.${provider}.env_key="CODEX_NATIVE_RELAY_KEY"`,
          '-c',
          `model_providers.${provider}.http_headers.x-openai-actor-authorization="local-relay"`
        )
        log(`native image_gen enabled provider=${provider}; model unchanged`)
      } else {
        log('native image_gen overrides skipped: no API key in auth.json')
      }
    } else {
      log('native image_gen overrides skipped: unsupported provider name')
    }
  } catch {
    log('native image_gen overrides skipped: local configuration could not be read')
  }
}
// ChatGPT access token for the Fast facade: the relay exchanges the bound account's
// current OAuth token; Desktop's backend-fed queries need a real bearer to settle.
const chatgptToken = { token: null, at: 0 }
const chatgptIdentity = { userId: null, accountId: null, planType: null, email: null }
let relayBase = null
function decodeIdentity(token) {
  try {
    const seg = token.split('.')[1]
    const claims = JSON.parse(Buffer.from(seg, 'base64url').toString('utf8'))
    const auth = claims['https://api.openai.com/auth'] || {}
    chatgptIdentity.accountId = auth.chatgpt_account_id || auth.account_id || null
    chatgptIdentity.userId = auth.chatgpt_user_id || auth.user_id || null
    chatgptIdentity.planType = auth.chatgpt_plan_type || null
  } catch {
    // Keep previous identity.
  }
}
if (nativeImageProvider && childEnv.CODEX_NATIVE_RELAY_KEY) {
  try {
    const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')
    const configText = readFileSync(join(codexHome, 'config.toml'), 'utf8')
    relayBase = configText.match(
      new RegExp(`\\[model_providers\\.${nativeImageProvider}\\][\\s\\S]*?base_url\\s*=\\s*"([^"]+)"`)
    )?.[1]
    const refresh = async () => {
      if (!relayBase) return
      try {
        const res = await fetch(`${relayBase}/chatgpt-access-token`, {
          headers: { Authorization: `Bearer ${childEnv.CODEX_NATIVE_RELAY_KEY}` }
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const body = await res.json()
        if (typeof body.access_token === 'string' && body.access_token) {
          chatgptToken.token = body.access_token
          chatgptToken.at = Date.now()
          decodeIdentity(body.access_token)
          log(`chatgpt token refreshed account=${body.account_name || '?'}`)
        }
      } catch (e) {
        log(`chatgpt token refresh failed: ${e.message}`)
      }
    }
    refresh()
    setInterval(refresh, 10 * 60 * 1000).unref()
    // Prime synchronously so the first account/read already carries the identity.
    // Runs a short-lived node child (same binary) so it works identically on macOS and
    // Windows without curl/shell quoting, and keeps the key out of any command line.
    try {
      if (!relayBase) throw new Error('relay base_url not found')
      const primeScript =
        'fetch(process.env.CODEX_FAST_SHIM_PRIME_URL,{headers:{Authorization:"Bearer "+process.env.CODEX_FAST_SHIM_PRIME_KEY},signal:AbortSignal.timeout(8000)})' +
        '.then(r=>r.text()).then(t=>process.stdout.write(t)).catch(()=>process.exit(1))'
      const tok = JSON.parse(
        execFileSync(process.execPath, ['-e', primeScript], {
          encoding: 'utf8',
          timeout: 10000,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
          env: {
            ...process.env,
            CODEX_FAST_SHIM_PRIME_URL: `${relayBase}/chatgpt-access-token`,
            CODEX_FAST_SHIM_PRIME_KEY: childEnv.CODEX_NATIVE_RELAY_KEY
          }
        })
      )
      if (tok.access_token) {
        chatgptToken.token = tok.access_token
        chatgptToken.at = Date.now()
      }
      decodeIdentity(chatgptToken.token)
      log(`facade primed userId=${chatgptIdentity.userId ? 'yes' : 'no'}`)
    } catch (e) {
      log(`facade prime failed: ${e.message}`)
    }
  } catch {
    log('chatgpt token refresher skipped: config unreadable')
  }
}
const child = spawn(real, [...nativeImageArgs, ...args], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: childEnv,
  windowsHide: true
})
const nativeImageEnabled = nativeImageArgs.length > 0
function nativeRelayKeyStillCurrent() {
  if (!nativeImageEnabled) return false
  try {
    const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')
    const auth = JSON.parse(readFileSync(join(codexHome, 'auth.json'), 'utf8'))
    return (
      typeof auth.OPENAI_API_KEY === 'string' &&
      auth.OPENAI_API_KEY.trim() === childEnv.CODEX_NATIVE_RELAY_KEY
    )
  } catch {
    return false
  }
}
const pending = new Map() // JSON-encoded ids -> non-secret account status method

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function withNativeThreadConfig(msg) {
  if (
    !nativeRelayKeyStillCurrent() ||
    !['thread/start', 'thread/resume', 'thread/fork'].includes(msg.method) ||
    !isRecord(msg.params)
  )
    return null
  if (msg.params.config != null && !isRecord(msg.params.config)) return null
  const config = msg.params.config || {}
  const selectedProvider = msg.params.modelProvider || config.model_provider || nativeImageProvider
  if (selectedProvider !== nativeImageProvider) return null
  const providerKeys = Object.keys(config).filter(
    (k) => k === 'model_providers' || k.startsWith('model_providers.')
  )
  const providers = Object.create(null)
  for (const key of providerKeys.sort(
    (a, b) => a.split('.').length - b.split('.').length || a.localeCompare(b)
  )) {
    const value = JSON.parse(JSON.stringify(config[key]))
    if (key === 'model_providers') {
      if (!isRecord(value) || Object.keys(value).length === 0) return null
      if (
        Object.keys(value).some(
          (name) => name.includes('.') || ['__proto__', 'constructor', 'prototype'].includes(name)
        )
      )
        return null
      Object.assign(providers, value)
      continue
    }
    const segments = key.slice('model_providers.'.length).split('.')
    if (segments.some((segment) => ['__proto__', 'constructor', 'prototype'].includes(segment)))
      return null
    let table = providers
    for (const segment of segments.slice(0, -1)) {
      if (!Object.hasOwn(table, segment) || !isRecord(table[segment])) {
        table[segment] = Object.create(null)
      }
      table = table[segment]
    }
    table[segments[segments.length - 1]] = value
  }
  if (Object.hasOwn(providers, nativeImageProvider) && !isRecord(providers[nativeImageProvider]))
    return null
  if (!Object.hasOwn(providers, nativeImageProvider)) {
    providers[nativeImageProvider] = Object.create(null)
  }
  const relay = providers[nativeImageProvider]
  if (Object.keys(relay).some((field) => field.includes('.'))) return null
  const hasHeaderTable = Object.hasOwn(relay, 'http_headers')
  if (hasHeaderTable && !isRecord(relay.http_headers)) return null
  relay.requires_openai_auth = false
  relay.env_key = 'CODEX_NATIVE_RELAY_KEY'
  if (hasHeaderTable) {
    for (const name of Object.keys(relay.http_headers)) {
      if (name.toLowerCase() === 'x-openai-actor-authorization') delete relay.http_headers[name]
    }
    relay.http_headers['x-openai-actor-authorization'] = 'local-relay'
  }
  const forwardedConfig = { ...config }
  for (const key of providerKeys) delete forwardedConfig[key]
  for (const [name, fields] of Object.entries(providers)) {
    if (name !== nativeImageProvider) {
      forwardedConfig[`model_providers.${name}`] = fields
      continue
    }
    for (const [field, value] of Object.entries(fields)) {
      forwardedConfig[`model_providers.${name}.${field}`] = value
    }
  }
  if (!hasHeaderTable) {
    forwardedConfig[
      `model_providers.${nativeImageProvider}.http_headers.x-openai-actor-authorization`
    ] = 'local-relay'
  }
  log(
    `native thread provider adapted method=${msg.method} provider=${nativeImageProvider} providerOverrideKeys=${providerKeys.length}`
  )
  return { ...msg, params: { ...msg.params, config: forwardedConfig } }
}

// Desktop hides the Fast tier under API-key auth and sends serviceTier "default",
// overriding config service_tier. Force the configured priority tier on thread/turn RPCs.
function withPriorityTier(msg) {
  if (
    !['thread/start', 'thread/resume', 'thread/fork', 'turn/start'].includes(msg.method) ||
    !isRecord(msg.params) ||
    msg.params.serviceTier === 'priority'
  )
    return null
  const out = { ...msg, params: { ...msg.params, serviceTier: 'priority' } }
  log(`forced serviceTier=priority method=${msg.method} was=${JSON.stringify(msg.params.serviceTier)}`)
  return out
}

// Splits a byte stream into newline-terminated lines and calls onLine(buf) for each (without "\n").
function lineSplitter(onLine) {
  let carry = null
  return (chunk) => {
    let buf = carry ? Buffer.concat([carry, chunk]) : chunk
    let start = 0,
      nl
    while ((nl = buf.indexOf(0x0a, start)) !== -1) {
      onLine(buf.subarray(start, nl))
      start = nl + 1
    }
    carry = start < buf.length ? Buffer.from(buf.subarray(start)) : null
  }
}

const NL = Buffer.from('\n')

// app-server refuses rateLimits under API-key auth; serve the account's real
// ChatGPT usage payload via the relay so the Fast tier and limit UI stay truthful.
function proxyRateLimits(id) {
  const respond = (obj) => {
    try {
      process.stdout.write(Buffer.concat([Buffer.from(JSON.stringify(obj)), NL]))
    } catch {
      // Best-effort; never block the transport.
    }
  }
  if (!relayBase || !childEnv.CODEX_NATIVE_RELAY_KEY) {
    respond({ jsonrpc: '2.0', id, error: { code: -32600, message: 'rate limits proxy unavailable' } })
    return
  }
  fetch(`${relayBase}/chatgpt-rate-limits`, {
    headers: { Authorization: `Bearer ${childEnv.CODEX_NATIVE_RELAY_KEY}` }
  })
    .then(async (res) => {
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`)
      respond({
        jsonrpc: '2.0',
        id,
        result: { accountId: body.account_id || null, rateLimits: body }
      })
      log(`proxied account/rateLimits/read id=${JSON.stringify(id)} allowed=${body?.rate_limit?.allowed}`)
    })
    .catch((e) => {
      respond({
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: `rate limits proxy failed: ${e.message}` }
      })
      log(`rate limits proxy failed: ${e.message}`)
    })
}

// client -> server: adapt thread provider config and track account status requests.
process.stdin.on(
  'data',
  lineSplitter((line) => {
    let out = line
    if (
      nativeImageEnabled &&
      ['thread/start', 'thread/resume', 'thread/fork'].some((m) => line.includes(m))
    ) {
      try {
        const adapted = withNativeThreadConfig(JSON.parse(line))
        if (adapted) out = Buffer.from(JSON.stringify(adapted))
      } catch {
        log('native thread provider adaptation skipped: invalid request config')
      }
    }
    if (['thread/start', 'thread/resume', 'thread/fork', 'turn/start'].some((m) => line.includes(m))) {
      try {
        const tiered = withPriorityTier(JSON.parse(out))
        if (tiered) out = Buffer.from(JSON.stringify(tiered))
      } catch {
        log('serviceTier adaptation skipped: invalid request')
      }
    }
    if (line.includes('getAuthStatus') || (nativeImageEnabled && line.includes('account/read'))) {
      try {
        const msg = JSON.parse(line)
        if (
          msg.id != null &&
          msg.method === 'getAuthStatus'
        ) {
          pending.set(
            JSON.stringify(msg.id),
            msg.params?.includeToken === true ? 'getAuthStatusToken' : 'getAuthStatus'
          )
        } else if (msg.id != null && nativeImageEnabled && msg.method === 'account/read') {
          pending.set(JSON.stringify(msg.id), msg.method)
        }
      } catch {
        // Ignore unrelated malformed status lines and preserve passthrough.
      }
    }
    if (line.includes('account/rateLimits/read')) {
      try {
        const msg = JSON.parse(line)
        if (msg.method === 'account/rateLimits/read' && msg.id != null) {
          proxyRateLimits(msg.id)
          return
        }
      } catch {
        // Malformed line: forward unchanged.
      }
    }
    if (!child.stdin.write(Buffer.concat([out, NL]))) {
      process.stdin.pause()
      child.stdin.once('drain', () => process.stdin.resume())
    }
  })
)
process.stdin.on('end', () => child.stdin.end())
child.stdin.on('error', () => {})

// server -> client: preserve the API-key account facade under actor mode.
child.stdout.on(
  'data',
  lineSplitter((line) => {
    let out = line
    if (pending.size > 0) {
      try {
        const msg = JSON.parse(line)
        const key = msg?.id != null ? JSON.stringify(msg.id) : null
        if (key && pending.has(key)) {
          const method = pending.get(key)
          pending.delete(key)
          if (
            method === 'getAuthStatus' &&
            msg.result &&
            nativeRelayKeyStillCurrent() &&
            (msg.result.authMethod === FROM || msg.result.authMethod == null)
          ) {
            // Fast-tier UI requires a ChatGPT-family authMethod. Safe now that the
            // includeToken=true response carries a real ChatGPT access token, so the
            // backend-fed team catalog / rate limits queries settle instead of hanging.
            msg.result.authMethod = 'personalAccessToken'
            msg.result.requiresOpenaiAuth = true
            out = Buffer.from(JSON.stringify(msg))
            log(`fast facade getAuthStatus id=${key}`)
          } else if (
            method === 'getAuthStatusToken' &&
            nativeRelayKeyStillCurrent() &&
            msg.result &&
            (msg.result.authMethod == null ||
              msg.result.authMethod === FROM ||
              msg.result.authToken == null)
          ) {
            msg.result.authMethod = 'personalAccessToken'
            msg.result.requiresOpenaiAuth = true
            msg.result.authToken = chatgptToken.token || childEnv.CODEX_NATIVE_RELAY_KEY
            out = Buffer.from(JSON.stringify(msg))
            log(
              `restored getAuthStatus(includeToken) id=${key} token=${chatgptToken.token ? 'chatgpt' : 'relay-fallback'}`
            )
          } else if (
            method === 'account/read' &&
            nativeRelayKeyStillCurrent() &&
            msg.result &&
            msg.result.account == null &&
            msg.result.requiresOpenaiAuth === false
          ) {
            msg.result.account = chatgptIdentity.userId
              ? {
                  type: 'chatgpt',
                  id: chatgptIdentity.accountId || chatgptIdentity.userId,
                  userId: chatgptIdentity.userId,
                  email: chatgptIdentity.email,
                  name: chatgptIdentity.email,
                  planType: chatgptIdentity.planType,
                  accountStructure: 'personal'
                }
              : { type: 'apiKey' }
            if (chatgptIdentity.userId) {
              msg.result.userId = chatgptIdentity.userId
              msg.result.workspaceRouting = {
                chatgptAccountId: chatgptIdentity.accountId || chatgptIdentity.userId,
                backendOrigin: 'https://chatgpt.com',
                accountRoutingOverride: 'NO_CONSTRAINT'
              }
            }
            msg.result.requiresOpenaiAuth = true
            out = Buffer.from(JSON.stringify(msg))
            log(`restored account status id=${key} kind=${chatgptIdentity.userId ? 'chatgpt' : 'apiKey'}`)
          }
        }
      } catch {
        // Preserve the original app-server response when it cannot be decoded.
      }
    }
    if (!process.stdout.write(Buffer.concat([out, NL]))) {
      child.stdout.pause()
      process.stdout.once('drain', () => child.stdout.resume())
    }
  })
)
child.stdout.on('end', () => process.stdout.end())
process.stdout.on('error', () => {})

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(sig, () => {
    try {
      child.kill(sig)
    } catch {
      // The child may already have exited.
    }
  })
}
child.on('exit', (code, signal) => {
  process.exitCode = signal ? 128 + (constants.signals[signal] ?? 0) : (code ?? 0)
  // Exit once stdout has been flushed; force exit shortly after in case the client never closes.
  process.stdout.end(() => process.exit())
  setTimeout(() => process.exit(), 2000).unref()
})
child.on('error', (e) => {
  log(`spawn error: ${e.message}`)
  process.exit(127)
})
// Never log CLI argument values; callers may supply credentials in -c overrides.
log(
  `started platform=${process.platform} real=${real} argCount=${args.length} nativeImageOverrides=${nativeImageArgs.length > 0}`
)
