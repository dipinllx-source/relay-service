/**
 * Claude Code / Codex 教程「一键配置」脚本生成器。
 *
 * 与 OpenClaw 教程同一思路：页面里填一次 API Key，生成可整段粘贴执行的脚本。
 * 脚本主体统一交给 Node.js 执行（安装这些 CLI 的前提就是有 Node.js），
 * 这样三个平台共用同一份逻辑，只有外层包装不同：
 *   - macOS / Linux：node - <<'EOF' ... EOF
 *   - Windows PowerShell：@' ... '@ | node -
 *
 * 约束：
 * - 脚本内容保持纯 ASCII。Windows PowerShell 5.1 向原生程序管道传文本时默认按
 *   ASCII 编码，中文会变成 "?"；因此占位符用 YOUR_API_KEY，提示信息用英文。
 * - 只合并/更新本服务相关字段，保留用户已有配置；改动前把原文件备份为 *.bak。
 * - 外层不含 # 注释行（macOS zsh 默认未开启 interactive_comments）。
 */

export const SCRIPT_KEY_PLACEHOLDER = 'YOUR_API_KEY'

const js = (value) => JSON.stringify(value)

/** 把 Node 脚本包装成可直接粘贴执行的命令 */
export const wrapNodeScript = (platform, bodyLines) =>
  platform === 'windows'
    ? ["@'", ...bodyLines, "'@ | node -"]
    : ["node - <<'EOF'", ...bodyLines, 'EOF']

/** 各脚本共用的前导：API Key 校验、JSON 读写 */
const preamble = (apiKey) => [
  "const fs = require('fs'), path = require('path'), os = require('os');",
  `const KEY = ${js(apiKey || SCRIPT_KEY_PLACEHOLDER)};`,
  String.raw`if (KEY === 'YOUR_API_KEY' || !/^[\w.\-]+$/.test(KEY)) { console.error('Please replace YOUR_API_KEY with your API key, then run again.'); process.exit(1); }`,
  'const home = os.homedir();',
  "const readJson = (f) => { if (!fs.existsSync(f)) return {}; const t = fs.readFileSync(f, 'utf8').trim(); if (!t) return {}; fs.copyFileSync(f, f + '.bak'); try { return JSON.parse(t); } catch (e) { console.error('Cannot parse ' + f + ' as JSON. Fix or remove it, then run again.'); process.exit(1); } };",
  "const writeFile = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, { mode: 0o600 }); console.log('Updated ' + f); };",
  "const writeJson = (f, obj) => writeFile(f, JSON.stringify(obj, null, 2) + '\\n');"
]

/** Claude Code：写入 ~/.claude/settings.json 的 env，并跳过首次登录引导 */
export const buildClaudeCodeScript = (platform, { baseUrl, apiKey }) =>
  wrapNodeScript(platform, [
    ...preamble(apiKey),
    "const settingsFile = path.join(home, '.claude', 'settings.json');",
    'const settings = readJson(settingsFile);',
    `settings.env = Object.assign({}, settings.env, { ANTHROPIC_BASE_URL: ${js(baseUrl)}, ANTHROPIC_AUTH_TOKEN: KEY });`,
    'delete settings.env.ANTHROPIC_API_KEY;',
    'writeJson(settingsFile, settings);',
    "const stateFile = path.join(home, '.claude.json');",
    'const state = readJson(stateFile);',
    'state.hasCompletedOnboarding = true;',
    'writeJson(stateFile, state);'
  ])

/** Codex：更新 ~/.codex/config.toml 中 crs 相关项（保留其余配置）+ auth.json */
export const buildCodexScript = (platform, { baseUrl, apiKey, model }) => {
  const head = [
    'model_provider = "crs"',
    `model = ${js(model)}`,
    'disable_response_storage = true',
    'preferred_auth_method = "apikey"'
  ]
  const crs = [
    '[model_providers.crs]',
    'name = "crs"',
    `base_url = ${js(baseUrl)}`,
    'wire_api = "responses"',
    'requires_openai_auth = true',
    'supports_websockets = true'
  ]
  return wrapNodeScript(platform, [
    ...preamble(apiKey),
    "const dir = process.env.CODEX_HOME || path.join(home, '.codex');",
    "const tomlFile = path.join(dir, 'config.toml');",
    "const old = fs.existsSync(tomlFile) ? fs.readFileSync(tomlFile, 'utf8') : '';",
    "if (old) fs.copyFileSync(tomlFile, tomlFile + '.bak');",
    'const top = [], rest = []; let section = null;',
    String.raw`for (const line of old.split(/\r?\n/)) { const m = line.match(/^\s*\[+([^\]]+)\]/); if (m) section = m[1].trim(); if (section === null) { if (!/^\s*(model_provider|model|disable_response_storage|preferred_auth_method)\s*=/.test(line)) top.push(line); } else if (section !== 'model_providers.crs') { rest.push(line); } }`,
    `const head = ${js(head)};`,
    `const crs = ${js(crs)};`,
    String.raw`const block = (a) => a.join('\n').trim();`,
    String.raw`writeFile(tomlFile, [block(head), block(top), block(rest), block(crs)].filter(Boolean).join('\n\n') + '\n');`,
    "const authFile = path.join(dir, 'auth.json');",
    'const auth = readJson(authFile);',
    'auth.OPENAI_API_KEY = KEY;',
    'writeJson(authFile, auth);'
  ])
}

/**
 * Antigravity 桌面版：直接执行的追加脚本，不让使用者手改配置文件。
 * 桌面版不依赖 Node，故用原生 shell / PowerShell，不引入额外运行时。
 * 行为：下载根证书 → 备份 shell 配置 → 幂等替换带标记的一段 → 提示重启应用。
 * 脚本正文保持纯 ASCII（PowerShell 5.1 管道传文本按 ASCII 编码）。
 */
export const buildAntigravityScript = (platform, { gatewayUrl, apiKey, caUrl, envLines }) => {
  const key = apiKey || SCRIPT_KEY_PLACEHOLDER
  const BEGIN = '# >>> relay antigravity >>>'
  const END = '# <<< relay antigravity <<<'

  if (platform === 'windows') {
    return [
      `$ErrorActionPreference = 'Stop'`,
      `if ('${key}' -eq '${SCRIPT_KEY_PLACEHOLDER}') { Write-Error 'Replace YOUR_API_KEY with your API key first.'; return }`,
      `$dir = Join-Path $env:USERPROFILE '.antigravity-relay'`,
      `New-Item -ItemType Directory -Force -Path $dir | Out-Null`,
      `$ca = Join-Path $dir 'relay-ca.crt'`,
      `Invoke-WebRequest -Uri ${js(caUrl)} -OutFile $ca`,
      `[Environment]::SetEnvironmentVariable('AGY_LLM_GATEWAY_URL', ${js(gatewayUrl)}, 'User')`,
      `[Environment]::SetEnvironmentVariable('AGY_LLM_GATEWAY_API_KEY', '${key}', 'User')`,
      `[Environment]::SetEnvironmentVariable('AGY_LLM_GATEWAY_CA_CERT', $ca, 'User')`,
      ...envLines
        .map((l) => {
          const m = l.match(/^export ([A-Z_]+)=(.*)$/)
          if (!m) return null
          const val = m[2].replace(/^"|"$/g, '')
          return `[Environment]::SetEnvironmentVariable('${m[1]}', ${js(val)}, 'User')`
        })
        .filter(Boolean),
      `Write-Host 'Done. Quit Antigravity completely, then open it again.'`
    ]
  }

  return [
    `set -e`,
    `if [ '${key}' = '${SCRIPT_KEY_PLACEHOLDER}' ]; then echo 'Replace YOUR_API_KEY with your API key first.' >&2; exit 1; fi`,
    `DIR="$HOME/.antigravity-relay"`,
    `mkdir -p "$DIR"`,
    `curl -fsS -o "$DIR/relay-ca.crt" ${js(caUrl)}`,
    `RC="$HOME/.zshrc"; if [ -n "$BASH_VERSION" ]; then RC="$HOME/.bashrc"; fi`,
    `touch "$RC"; cp "$RC" "$RC.bak"`,
    `B=${js(BEGIN)}; E=${js(END)}`,
    `awk -v b="$B" -v e="$E" 'index($0,b){s=1} !s{print} index($0,e){s=0}' "$RC" > "$RC.agytmp" && mv "$RC.agytmp" "$RC"`,
    `cat >> "$RC" <<'AGYEOF'`,
    ``,
    BEGIN,
    `export AGY_LLM_GATEWAY_URL=${js(gatewayUrl)}`,
    `export AGY_LLM_GATEWAY_API_KEY=${js(key)}`,
    `export AGY_LLM_GATEWAY_CA_CERT="$HOME/.antigravity-relay/relay-ca.crt"`,
    ...envLines,
    END,
    `AGYEOF`,
    `echo "Updated $RC (backup: $RC.bak). Quit Antigravity completely, then open it again."`
  ]
}
