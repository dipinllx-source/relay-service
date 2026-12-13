<template>
  <div class="tutorial-section">
    <div
      class="mb-4 rounded-lg border border-yellow-200 bg-yellow-50 p-3 dark:border-yellow-500/40 dark:bg-yellow-950/30 sm:mb-6 sm:p-4"
    >
      <p class="text-sm text-yellow-700 dark:text-yellow-400">
        ⚠️ 本教程仅在 macOS 桌面版实测通过。Windows / Linux 的环境变量注入方式不同，请自行核对。
      </p>
    </div>

    <div id="tut-step-install" class="mb-4 sm:mb-10 sm:mb-6">
      <h4
        class="mb-3 flex items-center text-lg font-semibold text-gray-800 dark:text-gray-300 sm:mb-4 sm:text-xl"
      >
        <span
          class="tutorial-step-marker mr-2 flex h-6 w-6 items-center justify-center rounded-full bg-blue-500 text-xs font-bold text-white sm:mr-3 sm:h-8 sm:w-8 sm:text-sm"
          >1</span
        >
        安装
      </h4>
      <p class="mb-3 text-sm text-gray-600 dark:text-gray-400">
        {{ installHint }}安装后<strong>先不要登录</strong>，直接退出应用。
      </p>
      <a
        class="agy-dl agy-dl--blue"
        href="https://antigravity.google/download"
        rel="noopener noreferrer"
        target="_blank"
      >
        <span aria-hidden="true" class="agy-dl__icon">
          <svg fill="none" viewBox="0 0 20 20">
            <path
              d="M10 3v9.5m0 0L6.4 9m3.6 3.5L13.6 9M4 15.5h12"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.7"
            />
          </svg>
        </span>
        <span class="agy-dl__text">
          <span class="agy-dl__title">下载 Antigravity for {{ pkg.label }}</span>
          <span class="agy-dl__sub">{{ pkg.sub }}</span>
        </span>
        <span aria-hidden="true" class="agy-dl__ext">
          <svg fill="none" viewBox="0 0 16 16">
            <path
              d="M6 3.5H4.5A1.5 1.5 0 0 0 3 5v6.5A1.5 1.5 0 0 0 4.5 13H11a1.5 1.5 0 0 0 1.5-1.5V10M9.5 3H13v3.5M13 3 7.5 8.5"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.4"
            />
          </svg>
        </span>
      </a>
      <div class="tutorial-command-box">
        <div class="whitespace-nowrap text-gray-300">{{ pkg.verify }}</div>
      </div>
    </div>

    <div id="tut-step-oneclick" class="mb-4 sm:mb-10 sm:mb-6">
      <h4
        class="mb-3 flex items-center text-lg font-semibold text-gray-800 dark:text-gray-300 sm:mb-4 sm:text-xl"
      >
        <span
          class="tutorial-step-marker mr-2 flex h-6 w-6 items-center justify-center rounded-full bg-blue-500 text-xs font-bold text-white sm:mr-3 sm:h-8 sm:w-8 sm:text-sm"
          >2</span
        >
        一键配置
      </h4>
      <TutorialApiKeyInput>
        填入 API Key 后，下面脚本里的占位符会自动替换。<strong
          >整段复制到{{ shellName }}回车即可</strong
        >， 不需要手动编辑任何配置文件。
      </TutorialApiKeyInput>
      <div
        class="mb-4 rounded-lg border border-blue-200 bg-white p-3 dark:border-blue-700 dark:bg-gray-800 sm:mb-6 sm:p-4"
      >
        <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
          脚本做了什么
        </h6>
        <ol class="list-decimal space-y-1 pl-5 text-sm text-gray-600 dark:text-gray-400">
          <li>下载中转根证书到 <code>~/.antigravity-relay/relay-ca.crt</code></li>
          <li>把 shell 配置备份为 <code>.bak</code></li>
          <li>写入带标记的一段环境变量（重复执行只替换这一段，不累积）</li>
        </ol>
        <div class="tutorial-command-box mt-3">
          <div
            v-for="(line, index) in oneClickLines"
            :key="`agy-one-${index}`"
            class="whitespace-pre text-gray-300"
          >
            {{ line }}
          </div>
        </div>
        <p class="mt-2 text-xs text-gray-600 dark:text-gray-400">
          💡 不想跑脚本就走第 3 步，两者等价。脚本可重复执行，换 Key 或换模型清单直接再跑一遍。
        </p>
      </div>
      <div
        class="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-500/40 dark:bg-blue-950/30 sm:p-4"
      >
        <h6 class="mb-2 font-medium text-blue-800 dark:text-blue-300">验证配置已写入</h6>
        <div class="tutorial-command-box space-y-1">
          <div
            v-for="(line, index) in verifyLines"
            :key="`agy-vf-${index}`"
            class="whitespace-pre text-gray-300"
          >
            {{ line }}
          </div>
        </div>
      </div>
    </div>

    <div id="tut-step-manual" class="mb-4 sm:mb-10 sm:mb-6">
      <h4
        class="mb-3 flex items-center text-lg font-semibold text-gray-800 dark:text-gray-300 sm:mb-4 sm:text-xl"
      >
        <span
          class="tutorial-step-marker mr-2 flex h-6 w-6 items-center justify-center rounded-full bg-blue-500 text-xs font-bold text-white sm:mr-3 sm:h-8 sm:w-8 sm:text-sm"
          >3</span
        >
        手动配置
      </h4>
      <p class="mb-3 text-sm text-gray-600 dark:text-gray-400">
        与第 2
        步等价的纯手工路径，分两件事：<strong>放好根证书</strong>、<strong>写入环境变量</strong>。
        Antigravity 要求网关地址对非 loopback 主机必须是 HTTPS（http 仅允许 localhost / 127.0.0.0/8
        / ::1）， 所以证书这一步不能省。
      </p>
      <div
        class="mb-4 rounded-lg border border-blue-200 bg-white p-3 dark:border-blue-700 dark:bg-gray-800 sm:mb-6 sm:p-4"
      >
        <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
          3.1 放好根证书
        </h6>
        <a class="agy-dl agy-dl--green" download="ca.crt" :href="caUrl">
          <span aria-hidden="true" class="agy-dl__icon">
            <svg fill="none" viewBox="0 0 20 20">
              <path
                d="M10 3v9.5m0 0L6.4 9m3.6 3.5L13.6 9M4 15.5h12"
                stroke="currentColor"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.7"
              />
            </svg>
          </span>
          <span class="agy-dl__text">
            <span class="agy-dl__title">下载根证书 ca.crt</span>
            <span class="agy-dl__sub">本中转签发 · PEM 文本 · 约 1.2 KB</span>
          </span>
        </a>
        <div class="tutorial-command-box mt-3">
          <div
            v-for="(line, index) in manualCertLines"
            :key="`agy-mc-${index}`"
            class="whitespace-pre text-gray-300"
          >
            {{ line }}
          </div>
        </div>
        <p class="mt-2 text-xs text-gray-600 dark:text-gray-400">
          💡 subject 应为 <code>Relay Service Private CA</code>。证书只含公钥，TLS
          握手本身就会送出它。 指纹与更多安装方式见
          <router-link class="font-semibold text-blue-600 dark:text-blue-400" to="/certificate"
            >证书下载页</router-link
          >。
        </p>
      </div>
      <div
        class="rounded-lg border border-blue-200 bg-white p-3 dark:border-blue-700 dark:bg-gray-800 sm:p-4"
      >
        <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
          3.2 写入环境变量
        </h6>
        <p class="mb-3 text-sm text-gray-600 dark:text-gray-400">
          {{ manualEnvHint }}
        </p>
        <div class="tutorial-command-box">
          <div
            v-for="(line, index) in manualEnvLines"
            :key="`agy-me-${index}`"
            class="whitespace-pre text-gray-300"
          >
            {{ line }}
          </div>
        </div>
        <p class="mt-2 text-xs text-gray-600 dark:text-gray-400">
          💡 前三行是最小可跑集：网关地址、API Key、根证书路径。后面是模型收敛与档位绑定，可省略。
          <code>AGY_LLM_GATEWAY_WIRE_PROTOCOL</code> 不用设，留空即默认 <code>genai</code>。
          证书路径必须与 3.1 放好的位置一致。
        </p>
      </div>
    </div>

    <div id="tut-step-start" class="mb-4 sm:mb-10 sm:mb-6">
      <h4
        class="mb-3 flex items-center text-lg font-semibold text-gray-800 dark:text-gray-300 sm:mb-4 sm:text-xl"
      >
        <span
          class="tutorial-step-marker mr-2 flex h-6 w-6 items-center justify-center rounded-full bg-blue-500 text-xs font-bold text-white sm:mr-3 sm:h-8 sm:w-8 sm:text-sm"
          >4</span
        >
        启动
      </h4>
      <p class="mb-3 text-sm text-gray-600 dark:text-gray-400">
        <strong>完全退出 Antigravity 再重新打开</strong
        >——环境变量是启动时的快照，改完配置不重启不会生效。 桌面版启动时会用登录
        shell（<code>-ilc</code>）抓一遍环境变量，所以<strong>从 Finder 双击启动也生效</strong>，
        不必从终端打开。
      </p>
      <div
        class="rounded-lg border border-blue-200 bg-white p-3 dark:border-blue-700 dark:bg-gray-800 sm:p-4"
      >
        <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
          怎么确认接入成功
        </h6>
        <ol class="list-decimal space-y-1 pl-5 text-sm text-gray-600 dark:text-gray-400">
          <li>打开模型选单，能看到你配置的模型</li>
          <li>发一条消息，能正常出词</li>
          <li>选单里不出现中转全部内部模型（说明 <code>MODELS</code> 白名单生效）</li>
        </ol>
        <p class="mb-2 mt-3 text-sm text-gray-600 dark:text-gray-400">
          三个 <code>TIER_*</code> 决定自动任务用哪个模型：
        </p>
        <ul class="list-disc space-y-1 pl-5 text-sm text-gray-600 dark:text-gray-400">
          <li><code>TIER_PRO</code> 主力对话</li>
          <li><code>TIER_FLASH</code> 中等任务</li>
          <li><code>TIER_FLASH_LITE</code> 轻量任务（如生成 commit message）</li>
        </ul>
        <p class="mt-2 text-xs text-gray-600 dark:text-gray-400">
          💡
          不显式绑定时，收敛后的清单可能把轻量任务压到重模型上。模型选单里档位是平铺的、不会聚合成选择器，
          这是客户端限制，但档位本身真实生效。
        </p>
      </div>
    </div>

    <div id="tut-step-faq" class="mb-4 sm:mb-6">
      <h4
        class="mb-3 flex items-center text-lg font-semibold text-gray-800 dark:text-gray-300 sm:mb-4 sm:text-xl"
      >
        常见问题
      </h4>
      <div class="space-y-3">
        <div
          v-for="item in faqItems"
          :key="item.q"
          class="rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800 sm:p-4"
        >
          <h6 class="mb-1 text-sm font-medium text-gray-800 dark:text-gray-300">{{ item.q }}</h6>
          <p class="text-sm text-gray-600 dark:text-gray-400">{{ item.a }}</p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useTutorialUrls } from '@/utils/useTutorialUrls'
import { tutorialApiKey } from '@/utils/useTutorialShared'
import { APP_CONFIG } from '@/utils/tools'
import { buildAntigravityScript } from '@/utils/tutorialConfigScripts'
import TutorialApiKeyInput from './TutorialApiKeyInput.vue'

const props = defineProps({
  platform: {
    type: String,
    required: true,
    validator: (value) => ['windows', 'macos', 'linux'].includes(value)
  }
})

// 安装包按平台/架构区分（格式与最低要求取自官网下载页）。
// 链接指向官网下载页而非带版本号的直链，避免版本更新后失效。
const PACKAGES = {
  macos: {
    label: 'macOS',
    sub: '官网 · .dmg（Apple Silicon / Intel）· macOS 13+',
    hint: '从官网下载 macOS 版（按芯片选 Apple Silicon 或 Intel），安装到 /Applications。',
    verify: 'ls -d /Applications/Antigravity.app'
  },
  windows: {
    label: 'Windows',
    sub: '官网 · .exe（x64 / ARM64）· Windows 10 64 位+',
    hint: '从官网下载 Windows 版（按 CPU 选 x64 或 ARM64），运行 .exe 完成安装。',
    verify: 'Get-Item .\\Antigravity-x64.exe   # ARM64 机器为 Antigravity-arm64.exe'
  },
  linux: {
    label: 'Linux',
    sub: '官网 · .tar.gz（x64 / ARM64）· glibc ≥ 2.28',
    hint: '从官网下载 Linux 版（按 CPU 选 x64 或 ARM64），解压 .tar.gz 后运行其中的可执行文件。',
    verify: 'tar -tzf Antigravity.tar.gz | head -5'
  }
}
const pkg = computed(() => PACKAGES[props.platform] || PACKAGES.macos)
const installHint = computed(() => pkg.value.hint)

const { geminiBaseUrl } = useTutorialUrls()

const relayOrigin = computed(() => geminiBaseUrl.value.replace(/\/gemini$/, ''))
// 网关对非 loopback 主机强制 HTTPS，这里无论管理页用什么协议打开都给出 https 地址
const httpsOrigin = computed(() => relayOrigin.value.replace(/^http:/, 'https:'))
const gatewayUrl = computed(() => httpsOrigin.value + '/gemini')
const healthUrl = computed(() => httpsOrigin.value + '/health')
// 公开端点
// 浏览器下载用同源相对路径即可；脚本里交给 curl 必须是绝对地址
const caUrl = `${APP_CONFIG.apiPrefix}/web/https/ca`
const caUrlAbsolute = computed(() => relayOrigin.value + '/web/https/ca')

const configLines = computed(() => [
  'export AGY_LLM_GATEWAY_URL="' + gatewayUrl.value + '"',
  'export AGY_LLM_GATEWAY_API_KEY="' + (tutorialApiKey.value || '你的API密钥') + '"',
  'export AGY_LLM_GATEWAY_CA_CERT="$HOME/.antigravity-relay/relay-ca.crt"'
])

const optionalLines = computed(() => [
  'export AGY_LLM_GATEWAY_MODELS="gemini-4-neon-low,gemini-4-neon-medium,gemini-4-neon-high,gemini-4-neon-xhigh,gemini-4-carbon-low,gemini-4-carbon-medium,gemini-4-carbon-high,gemini-4-hydrogen-low,gemini-4-hydrogen-medium,gemini-4-hydrogen-high,gemini-4-hydrogen-xhigh"',
  'export AGY_LLM_GATEWAY_TIER_PRO=gemini-4-neon-xhigh',
  'export AGY_LLM_GATEWAY_TIER_FLASH=gemini-4-carbon-medium',
  'export AGY_LLM_GATEWAY_TIER_FLASH_LITE=gemini-4-carbon-low'
])

const isWin = computed(() => props.platform === 'windows')

const verifyLines = computed(() =>
  isWin.value
    ? [
        "[Environment]::GetEnvironmentVariable('AGY_LLM_GATEWAY_URL', 'User')",
        "[Environment]::GetEnvironmentVariable('AGY_LLM_GATEWAY_CA_CERT', 'User')",
        'curl.exe --cacert "$env:USERPROFILE\\.antigravity-relay\\relay-ca.crt" ' + healthUrl.value
      ]
    : [
        'echo $AGY_LLM_GATEWAY_URL',
        'echo $AGY_LLM_GATEWAY_CA_CERT',
        'curl --cacert ~/.antigravity-relay/relay-ca.crt ' + healthUrl.value
      ]
)

const manualCertLines = computed(() =>
  isWin.value
    ? [
        "$dir = Join-Path $env:USERPROFILE '.antigravity-relay'",
        'New-Item -ItemType Directory -Force -Path $dir | Out-Null',
        "Move-Item -Force (Join-Path $env:USERPROFILE 'Downloads\\ca.crt') (Join-Path $dir 'relay-ca.crt')",
        "certutil -dump (Join-Path $dir 'relay-ca.crt') | Select-String -Pattern 'Subject|NotAfter'"
      ]
    : [
        'mkdir -p ~/.antigravity-relay',
        'mv ~/Downloads/ca.crt ~/.antigravity-relay/relay-ca.crt',
        'openssl x509 -in ~/.antigravity-relay/relay-ca.crt -noout -subject -dates'
      ]
)

const manualEnvHint = computed(() =>
  isWin.value
    ? '在 PowerShell 中执行下面各行，写入用户级环境变量（永久生效，无需编辑文件）。'
    : '把下面各行写入 ' +
      (props.platform === 'macos' ? '~/.zshrc' : '~/.bashrc') +
      ' 的末尾，然后执行 source ' +
      (props.platform === 'macos' ? '~/.zshrc' : '~/.bashrc') +
      '。建议加 >>> / <<< 标记便于日后整段替换或删除。'
)

const manualEnvLines = computed(() => {
  const all = [...configLines.value, ...optionalLines.value]
  if (!isWin.value) {
    return all
  }
  return all
    .map((l) => {
      const m = l.match(/^export ([A-Z_]+)=(.*)$/)
      if (!m) {
        return null
      }
      let val = m[2].replace(/^"|"$/g, '')
      if (m[1] === 'AGY_LLM_GATEWAY_CA_CERT') {
        return "[Environment]::SetEnvironmentVariable('AGY_LLM_GATEWAY_CA_CERT', (Join-Path $env:USERPROFILE '.antigravity-relay\relay-ca.crt'), 'User')"
      }
      return `[Environment]::SetEnvironmentVariable('${m[1]}', '${val}', 'User')`
    })
    .filter(Boolean)
})

const shellName = computed(() => (props.platform === 'windows' ? 'PowerShell' : '终端'))

// 一键脚本把「最小三项 + 模型收敛 + 档位绑定」一次写完，使用者无需手改配置文件
const oneClickLines = computed(() =>
  buildAntigravityScript(props.platform, {
    gatewayUrl: gatewayUrl.value,
    apiKey: tutorialApiKey.value,
    caUrl: caUrlAbsolute.value,
    envLines: optionalLines.value
  })
)

const faqItems = [
  {
    q: '报 x509: SAN iPAddress contains IPv4-mapped IPv6 address',
    a: '证书 SAN 里含 ::ffff:a.b.c.d 形式的地址，Go 的 x509 会整张证书拒绝。升级到已修复的中转版本，删掉 data/certs/server.* 后重启重签（根 CA 不变，客户端无需重新取证书）。'
  },
  {
    q: '模型选单里档位没有聚合，Claude 还显示成原始 ID',
    a: 'gateway 模式给每个模型分配独立占位 enum 并归入单一分组，展示名表只覆盖 Gemini 家族，这是客户端限制，配置改不了。但档位本身真实生效：上行是裸模型名 + generationConfig.thinkingConfig.thinkingLevel。'
  },
  {
    q: '怎么回退到 Google 登录？',
    a: '删掉 ~/.zshrc 里那段 export，退出应用再打开即恢复。建议加 >>> / <<< 标记便于整段删除，并先备份 ~/.zshrc。'
  }
]
</script>

<style scoped>
/*
 * 下载操作条。刻意不使用 bg-*-500 这类工具类：global.css 会把教程内任何
 * [class*='bg-blue-500'] 等元素强制压成 30px 圆形步骤计数器，并改写 font-family，
 * 导致按钮被裁切、图标字形错位。这里用自有类名 + 内联 SVG，完全不受该规则影响。
 */
.agy-dl {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  max-width: 100%;
  margin-bottom: 14px;
  padding: 11px 16px 11px 14px;
  border-radius: 12px;
  color: #fff;
  text-decoration: none;
  line-height: 1.3;
  box-shadow:
    0 6px 16px -10px rgba(0, 0, 0, 0.55),
    inset 0 1px 0 rgba(255, 255, 255, 0.18);
  transition:
    transform 0.18s cubic-bezier(0.16, 1, 0.3, 1),
    box-shadow 0.18s ease,
    filter 0.18s ease;
}
.agy-dl--blue {
  background: linear-gradient(180deg, #0a84ff 0%, #0071e3 100%);
}
.agy-dl--green {
  background: linear-gradient(180deg, #2f9e4a 0%, #248a3d 100%);
}
.agy-dl:hover {
  transform: translateY(-1px);
  filter: saturate(1.06) brightness(1.04);
  box-shadow:
    0 10px 22px -12px rgba(0, 0, 0, 0.6),
    inset 0 1px 0 rgba(255, 255, 255, 0.22);
}
.agy-dl:active {
  transform: translateY(0);
  filter: brightness(0.97);
}
.agy-dl:focus-visible {
  outline: 2px solid #0a84ff;
  outline-offset: 3px;
}

.agy-dl__icon {
  display: flex;
  flex: 0 0 30px;
  width: 30px;
  height: 30px;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.16);
}
.agy-dl__icon svg {
  display: block;
  width: 19px;
  height: 19px;
}

.agy-dl__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.agy-dl__title {
  font-size: 14.5px;
  font-weight: 650;
  letter-spacing: -0.01em;
  color: #fff;
}
.agy-dl__sub {
  font-size: 11.5px;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.82);
  letter-spacing: 0;
}

.agy-dl__ext {
  display: flex;
  flex: 0 0 auto;
  margin-left: 2px;
  opacity: 0.8;
}
.agy-dl__ext svg {
  display: block;
  width: 14px;
  height: 14px;
}

@media (max-width: 520px) {
  .agy-dl {
    display: flex;
    width: 100%;
  }
  .agy-dl__sub {
    font-size: 11px;
  }
}
</style>
