<template>
  <div class="cert-page">
    <PublicNav active="certificate" />

    <section class="cert-hero">
      <p class="cert-hero__eyebrow">HTTPS 根证书</p>
      <h1 class="cert-hero__title">下载 HTTPS 根证书。</h1>
      <p class="cert-hero__sub">
        根证书只含公钥，TLS 握手本身就会把它发给任何客户端，因此这里公开提供。 私钥永不通过任何 HTTP
        路径暴露。
      </p>
    </section>

    <section class="cert-body">
      <!-- 状态卡 -->
      <div class="cert-card">
        <div v-if="loading" class="cert-state">正在读取证书信息…</div>

        <div v-else-if="loadError" class="cert-state cert-state--warn">
          <i class="fas fa-triangle-exclamation" />
          <div>
            <strong>暂时读不到证书信息</strong>
            <p>{{ loadError }}</p>
          </div>
        </div>

        <div v-else-if="!info.enabled" class="cert-state cert-state--warn">
          <i class="fas fa-circle-info" />
          <div>
            <strong>本服务当前未启用 HTTPS</strong>
            <p>启用后这里会出现根证书。以 HTTP 接入的客户端不需要证书。</p>
          </div>
        </div>

        <template v-else>
          <div class="cert-card__head">
            <div class="cert-badge"><i class="fas fa-shield-halved" /> 可下载</div>
            <a class="cert-download" download="ca.crt" :href="caUrl">
              <i class="fas fa-download" /> 下载 ca.crt
            </a>
          </div>

          <dl class="cert-meta">
            <div>
              <dt>颁发者</dt>
              <dd>{{ info.subject }}</dd>
            </div>
            <div>
              <dt>有效期至</dt>
              <dd>{{ formatDate(info.notAfter) }}</dd>
            </div>
            <div>
              <dt>剩余天数</dt>
              <dd :class="{ 'cert-meta--warn': info.daysRemaining < 30 }">
                {{ info.daysRemaining }} 天
              </dd>
            </div>
          </dl>

          <div class="cert-fp">
            <div class="cert-fp__head">
              <span>SHA-256 指纹</span>
              <button class="cert-copy" type="button" @click="copyFingerprint">
                <i :class="['fas', copied ? 'fa-check' : 'fa-copy']" />
                {{ copied ? '已复制' : '复制' }}
              </button>
            </div>
            <code class="cert-fp__value">{{ info.fingerprintSha256 }}</code>
            <p class="cert-fp__hint">
              首次获取属于「首次使用即信任」。若你能从管理员处带外拿到指纹，请与上面这串核对后再信任。
            </p>
          </div>
        </template>
      </div>

      <!-- 安装方式 -->
      <div class="cert-install">
        <h2>拿到证书之后</h2>
        <div class="cert-tabs">
          <button
            v-for="t in tabs"
            :key="t.key"
            class="cert-tab"
            :class="{ 'cert-tab--on': tab === t.key }"
            type="button"
            @click="tab = t.key"
          >
            {{ t.label }}
          </button>
        </div>

        <div class="cert-panel">
          <template v-if="tab === 'app'">
            <p>
              推荐给 Antigravity 这类支持指定 CA 的客户端：<strong>只给这一个应用信任</strong>，
              不改动系统钥匙串，影响面最小。
            </p>
            <pre><code>mkdir -p ~/.antigravity-relay
mv ~/Downloads/ca.crt ~/.antigravity-relay/relay-ca.crt
export AGY_LLM_GATEWAY_CA_CERT="$HOME/.antigravity-relay/relay-ca.crt"</code></pre>
            <p class="cert-note">
              完整接入步骤见
              <router-link to="/tutorial?tool=antigravity">Gemini Antigravity 教程</router-link>。
            </p>
          </template>

          <template v-else-if="tab === 'macos'">
            <p>导入系统信任库后，本机所有应用都会信任该 CA，请确认你确实需要。</p>
            <pre><code>sudo security add-trusted-cert -d -r trustRoot \
  -k /Library/Keychains/System.keychain ~/Downloads/ca.crt</code></pre>
            <p class="cert-note">
              或双击 ca.crt → 钥匙串访问 → 添加到「系统」→ 显示简介 → 信任「始终信任」。
            </p>
          </template>

          <template v-else-if="tab === 'linux'">
            <pre><code>sudo cp ~/Downloads/ca.crt /usr/local/share/ca-certificates/relay-ca.crt
sudo update-ca-certificates</code></pre>
            <p class="cert-note">仅对单个进程生效时，改用环境变量而不改系统信任库。</p>
          </template>

          <template v-else>
            <p>不改系统信任库，按运行时指定：</p>
            <pre><code># Node.js
export NODE_EXTRA_CA_CERTS=/path/to/ca.crt

# Python requests
export REQUESTS_CA_BUNDLE=/path/to/ca.crt

# curl 单次
curl --cacert /path/to/ca.crt {{ healthUrl }}</code></pre>
          </template>
        </div>

        <div class="cert-verify">
          <h3>校验下载到的文件</h3>
          <pre><code>openssl x509 -in ~/Downloads/ca.crt -noout -subject -dates -fingerprint -sha256</code></pre>
          <p class="cert-note">指纹应与本页上方显示的一致。</p>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import PublicNav from '@/components/public/PublicNav.vue'
import { APP_CONFIG } from '@/utils/tools'

const caUrl = `${APP_CONFIG.apiPrefix}/web/https/ca`
const infoUrl = `${APP_CONFIG.apiPrefix}/web/https/ca-info`
const healthUrl = `${window.location.origin}/health`

const loading = ref(true)
const loadError = ref('')
const info = ref({ enabled: false })
const copied = ref(false)
const tab = ref('app')

const tabs = [
  { key: 'app', label: '单个应用（推荐）' },
  { key: 'macos', label: 'macOS 系统' },
  { key: 'linux', label: 'Linux 系统' },
  { key: 'env', label: '环境变量' }
]

const formatDate = (v) => {
  if (!v) return '—'
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('zh-CN')
}

const copyFingerprint = async () => {
  const text = info.value.fingerprintSha256 || ''
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
  }
  copied.value = true
  setTimeout(() => (copied.value = false), 1800)
}

onMounted(async () => {
  try {
    const resp = await fetch(infoUrl, { headers: { Accept: 'application/json' } })
    const data = await resp.json()
    if (!resp.ok && resp.status !== 404) {
      loadError.value = data.error || `HTTP ${resp.status}`
    } else {
      info.value = data
    }
  } catch (e) {
    loadError.value = e.message || '网络请求失败'
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
.cert-page {
  font-family:
    -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Helvetica Neue',
    'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
  background: #fbfbfd;
  color: #1d1d1f;
  -webkit-font-smoothing: antialiased;
  letter-spacing: -0.015em;
  min-height: 100vh;
  padding-bottom: 80px;
}

.cert-hero {
  padding: 130px 22px 40px;
  text-align: center;
  max-width: 820px;
  margin: 0 auto;
}
.cert-hero__eyebrow {
  font-size: 14px;
  font-weight: 600;
  color: #0071e3;
  margin-bottom: 10px;
}
.cert-hero__title {
  font-size: clamp(30px, 5vw, 46px);
  font-weight: 700;
  line-height: 1.12;
  margin-bottom: 14px;
}
.cert-hero__sub {
  font-size: 17px;
  line-height: 1.6;
  color: #6e6e73;
}

.cert-body {
  max-width: 820px;
  margin: 0 auto;
  padding: 0 22px;
}

.cert-card {
  background: #fff;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 18px;
  padding: 26px;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.05);
}
.cert-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: 22px;
}
.cert-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
  color: #1a7f37;
  background: #e8f6ec;
  border-radius: 999px;
  padding: 6px 13px;
}
.cert-download {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  background: #0071e3;
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  padding: 11px 22px;
  border-radius: 999px;
  text-decoration: none;
  transition:
    background 0.2s ease,
    transform 0.2s ease;
}
.cert-download:hover {
  background: #0077ed;
  transform: translateY(-1px);
}

.cert-state {
  display: flex;
  gap: 13px;
  align-items: flex-start;
  font-size: 15px;
  color: #6e6e73;
}
.cert-state p {
  margin-top: 5px;
  font-size: 14px;
}
.cert-state--warn i {
  color: #b26a00;
  margin-top: 3px;
}

.cert-meta {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 18px;
  padding: 20px 0;
  border-top: 1px solid rgba(0, 0, 0, 0.07);
  border-bottom: 1px solid rgba(0, 0, 0, 0.07);
  margin: 0 0 20px;
}
.cert-meta dt {
  font-size: 12px;
  color: #86868b;
  margin-bottom: 5px;
}
.cert-meta dd {
  font-size: 15px;
  font-weight: 600;
  margin: 0;
  word-break: break-word;
}
.cert-meta--warn {
  color: #b26a00;
}

.cert-fp__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #86868b;
  margin-bottom: 8px;
}
.cert-copy {
  border: 1px solid rgba(0, 0, 0, 0.12);
  background: #fff;
  border-radius: 8px;
  padding: 5px 11px;
  font-size: 12px;
  font-weight: 600;
  color: #0071e3;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.cert-copy:hover {
  background: #f5f5f7;
}
.cert-fp__value {
  display: block;
  font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.7;
  background: #f5f5f7;
  border-radius: 10px;
  padding: 13px 15px;
  word-break: break-all;
  color: #1d1d1f;
}
.cert-fp__hint {
  margin-top: 10px;
  font-size: 13px;
  color: #6e6e73;
  line-height: 1.6;
}

.cert-install {
  margin-top: 40px;
}
.cert-install h2 {
  font-size: 24px;
  font-weight: 700;
  margin-bottom: 16px;
}
.cert-tabs {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.cert-tab {
  border: 1px solid rgba(0, 0, 0, 0.12);
  background: #fff;
  border-radius: 999px;
  padding: 8px 16px;
  font-size: 13.5px;
  font-weight: 600;
  color: #6e6e73;
  cursor: pointer;
  transition: all 0.18s ease;
}
.cert-tab:hover {
  border-color: #0071e3;
  color: #0071e3;
}
.cert-tab--on {
  background: #0071e3;
  border-color: #0071e3;
  color: #fff;
}

.cert-panel,
.cert-verify {
  background: #fff;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 16px;
  padding: 22px;
}
.cert-verify {
  margin-top: 18px;
}
.cert-verify h3 {
  font-size: 16px;
  font-weight: 700;
  margin-bottom: 12px;
}
.cert-panel p {
  font-size: 14.5px;
  line-height: 1.65;
  color: #424245;
  margin-bottom: 12px;
}
.cert-panel pre,
.cert-verify pre {
  background: #1d1d1f;
  border-radius: 12px;
  padding: 15px 17px;
  overflow-x: auto;
  margin: 0 0 12px;
}
.cert-panel code,
.cert-verify code {
  font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.75;
  color: #e8e8ed;
  white-space: pre;
}
.cert-note {
  font-size: 13px !important;
  color: #6e6e73 !important;
  margin-bottom: 0 !important;
}
.cert-note a {
  color: #0071e3;
  font-weight: 600;
}

.cert-panel pre::-webkit-scrollbar,
.cert-verify pre::-webkit-scrollbar {
  height: 8px;
}
.cert-panel pre::-webkit-scrollbar-track,
.cert-verify pre::-webkit-scrollbar-track {
  background: #2c2c2e;
  border-radius: 4px;
}
.cert-panel pre::-webkit-scrollbar-thumb,
.cert-verify pre::-webkit-scrollbar-thumb {
  background: #0071e3;
  border-radius: 4px;
}

@media (max-width: 600px) {
  .cert-hero {
    padding-top: 108px;
  }
  .cert-card,
  .cert-panel,
  .cert-verify {
    padding: 18px;
  }
  .cert-card__head {
    flex-direction: column;
    align-items: stretch;
  }
  .cert-download {
    justify-content: center;
  }
}
</style>
