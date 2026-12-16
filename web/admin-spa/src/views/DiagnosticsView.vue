<template>
  <div class="dg-page">
    <PublicNav active="diagnostics" />

    <section class="dg-hero">
      <p class="dg-hero__eyebrow">接入自检</p>
      <h1 class="dg-hero__title">五层链路，逐层判定。</h1>
      <p class="dg-hero__sub">
        自检按链路分五层：<strong
          >L1 服务可达 → L2 密钥有效 → L3 协议路由 → L4 真实往返 → L5 客户端配置核对</strong
        >。本页控制台从你的浏览器真实发起 L1–L3（不计费）； L4 会产生极少量配额消耗、L5
        需要读本机文件，二者由下方<strong>一键自检脚本</strong>完成。 只跑 L1
        就下"链路正常"结论是误报：密钥无效、路由错配、上游账号耗尽都发生在 L2 之后。
      </p>
    </section>

    <section class="dg-body">
      <!-- 控制台 -->
      <div class="dg-console">
        <div class="dg-console__bar">
          <span class="dg-dot dg-dot--r" />
          <span class="dg-dot dg-dot--y" />
          <span class="dg-dot dg-dot--g" />
          <span class="dg-console__title">relay probe · L1-L3</span>
          <span class="dg-console__scheme">{{ pageScheme }}</span>
        </div>

        <div class="dg-target">
          <label class="dg-target__label" for="dg-target">目标地址</label>
          <input
            id="dg-target"
            v-model="target"
            autocomplete="off"
            class="dg-target__input"
            placeholder="host:port"
            spellcheck="false"
            @keyup.enter="runAll"
          />
          <label class="dg-target__label" for="dg-key">API 密钥</label>
          <input
            id="dg-key"
            v-model="apiKey"
            autocomplete="off"
            class="dg-target__input"
            placeholder="可选；填写后才能检 L2/L3"
            spellcheck="false"
            type="password"
            @keyup.enter="runAll"
          />
          <button class="dg-run" :disabled="running" type="button" @click="runAll">
            <span v-if="running" aria-hidden="true" class="dg-spin" />
            <svg v-else aria-hidden="true" fill="none" viewBox="0 0 18 18">
              <path
                d="M4 9h10M9 4l5 5-5 5"
                stroke="currentColor"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.8"
              />
            </svg>
            {{ running ? '探测中' : hasRun ? '重新自检' : '开始自检' }}
          </button>
        </div>

        <div class="dg-tabs" style="padding: 12px 18px 0">
          <button
            v-for="t in protocols"
            :key="t.key"
            class="dg-tab"
            :class="{ 'is-on': proto === t.key }"
            type="button"
            @click="proto = t.key"
          >
            {{ t.label }}
          </button>
        </div>

        <ul class="dg-probes">
          <li v-for="p in probes" :key="p.key" class="dg-probe" :class="`is-${p.state}`">
            <div class="dg-probe__rail">
              <span class="dg-probe__node">
                <svg v-if="p.state === 'ok'" fill="none" viewBox="0 0 16 16">
                  <path
                    d="M3.5 8.5l3 3 6-6.5"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                  />
                </svg>
                <svg v-else-if="p.state === 'fail'" fill="none" viewBox="0 0 16 16">
                  <path
                    d="M4.5 4.5l7 7m0-7l-7 7"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-width="2"
                  />
                </svg>
                <svg v-else-if="p.state === 'info'" fill="none" viewBox="0 0 16 16">
                  <path
                    d="M8 7.2v4.3M8 4.6v.5"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-width="2"
                  />
                </svg>
                <svg v-else-if="p.state === 'warn'" fill="none" viewBox="0 0 16 16">
                  <path
                    d="M8 4v5m0 2.6v.4"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-width="2"
                  />
                </svg>
                <span v-else-if="p.state === 'running'" class="dg-spin dg-spin--sm" />
                <span v-else class="dg-probe__idle" />
              </span>
            </div>

            <div class="dg-probe__main">
              <div class="dg-probe__head">
                <span class="dg-probe__name">{{ p.name }}</span>
                <span class="dg-probe__pill">{{ stateLabel(p.state) }}</span>
                <span v-if="p.ms !== null" class="dg-probe__ms">{{ p.ms }} ms</span>
              </div>
              <code class="dg-probe__url">{{ p.url }}</code>
              <p class="dg-probe__read">{{ p.read || p.pending }}</p>
              <p v-if="p.fix" class="dg-probe__fix"><strong>处置</strong>{{ p.fix }}</p>
              <div v-if="p.ms !== null" class="dg-bar">
                <span class="dg-bar__fill" :style="{ width: barWidth(p.ms) }" />
              </div>
            </div>
          </li>
        </ul>

        <div class="dg-verdict" :class="`is-${verdict.level}`">
          <span class="dg-verdict__tag">{{ verdict.tag }}</span>
          <p>{{ verdict.text }}</p>
        </div>
      </div>

      <!-- 一键自检脚本 -->
      <div class="dg-section">
        <h2>一键自检脚本 · L1–L5</h2>
        <p class="dg-section__sub">
          脚本把五层检查一次跑完，逐层打印 [PASS]/[FAIL]/[SKIP]
          与处置提示。地址与密钥已按上方输入填好；
          <strong>L4 会发起一次最小真实请求（约十几 token，计少量配额）</strong>，L5
          只读本机配置不做修改。 在{{ shellName }}整段粘贴执行。
        </p>
        <div class="dg-tabs">
          <button
            v-for="t in platforms"
            :key="t.key"
            class="dg-tab"
            :class="{ 'is-on': plat === t.key }"
            type="button"
            @click="plat = t.key"
          >
            {{ t.label }}
          </button>
        </div>
        <div class="dg-panel">
          <div class="dg-cmdrow">
            <div class="dg-cmdrow__label">{{ scriptLabel }}</div>
            <div class="dg-cmd">
              <code>{{ selfCheckScript }}</code>
              <button class="dg-copy" type="button" @click="copy(selfCheckScript, 'script')">
                {{ copied === 'script' ? '已复制' : '复制' }}
              </button>
            </div>
            <p class="dg-cmdrow__note">
              判定口径：L1 健康 200；L2 key-info 返回 permissions（401/格式错即密钥问题）；L3
              对应协议模型列表可达（Claude 以未带密钥 401 证明路由存在）；L4 收到真实响应首帧；L5
              config.toml 的 base_url/wire_api 与 auth.json 密钥同上方输入一致（base_url 接受等价
              IPv4-mapped IPv6 写法）。任何一层 FAIL 都会给出处置；全 PASS
              仍报错时，按下方症状表与高级分诊继续。
            </p>
          </div>
        </div>
      </div>

      <!-- 症状定位 -->
      <div class="dg-section">
        <h2>症状 → 判定 → 处置</h2>
        <p class="dg-section__sub">
          脚本全 PASS 但客户端仍报错时，按下表逐条对照；每条都给了可执行的判定方式。
        </p>

        <div class="dg-cases">
          <article
            v-for="(c, i) in cases"
            :key="c.id"
            class="dg-case"
            :class="{ 'is-open': openCase === c.id }"
          >
            <button class="dg-case__head" type="button" @click="toggle(c.id)">
              <span class="dg-case__idx">{{ String(i + 1).padStart(2, '0') }}</span>
              <span class="dg-case__symptom">{{ c.symptom }}</span>
              <span aria-hidden="true" class="dg-case__chev">
                <svg fill="none" viewBox="0 0 12 8">
                  <path
                    d="M1 1.5l5 5 5-5"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="1.6"
                  />
                </svg>
              </span>
            </button>
            <div v-show="openCase === c.id" class="dg-case__body">
              <div class="dg-case__row">
                <span class="dg-case__k">根因</span>
                <p>{{ c.cause }}</p>
              </div>
              <div class="dg-case__row">
                <span class="dg-case__k">判定</span>
                <div class="dg-case__v">
                  <p>{{ c.judge }}</p>
                  <div v-if="c.cmd" class="dg-cmd">
                    <code>{{ c.cmd }}</code>
                    <button class="dg-copy" type="button" @click="copy(c.cmd, c.id)">
                      {{ copied === c.id ? '已复制' : '复制' }}
                    </button>
                  </div>
                </div>
              </div>
              <div class="dg-case__row">
                <span class="dg-case__k">处置</span>
                <p>{{ c.fix }}</p>
              </div>
            </div>
          </article>
        </div>
      </div>

      <!-- 高级分诊 -->
      <div class="dg-section">
        <div class="dg-tri__top">
          <div>
            <h2>高级分诊 · connect: bad file descriptor</h2>
            <p class="dg-section__sub">
              仅当报错落在 TCP 建连阶段（bad file descriptor）且脚本 L1 也失败时才需要走这里。
              这个报错有五类成因，<strong>其中一类在服务端，接口显示 en0 并不代表排除本机</strong>。
              按顺序回答，每步都给了用来回答它的命令；走到末端会给出成因、处置与要收集的证据。
            </p>
          </div>
          <button
            class="dg-tri__reset"
            :disabled="triPath.length === 0"
            type="button"
            @click="triReset"
          >
            重新开始
          </button>
        </div>

        <div class="dg-tri">
          <div class="dg-tri__rail">
            <div class="dg-tri__steps">
              <button
                v-for="(s, i) in triPath"
                :key="i"
                class="dg-tri__crumb"
                type="button"
                @click="triBackTo(i)"
              >
                <span class="dg-tri__crumb-n">{{ i + 1 }}</span>
                <span class="dg-tri__crumb-t">{{ s.short }}</span>
              </button>
              <span v-if="!triDone" class="dg-tri__crumb is-now">
                <span class="dg-tri__crumb-n">{{ triPath.length + 1 }}</span>
                <span class="dg-tri__crumb-t">{{ triNode.short }}</span>
              </span>
              <span v-else class="dg-tri__crumb is-end">
                <span class="dg-tri__crumb-n">✓</span>
                <span class="dg-tri__crumb-t">结论</span>
              </span>
            </div>
            <div class="dg-tri__prog">
              <span class="dg-tri__prog-fill" :style="{ width: triProgress }" />
            </div>
          </div>

          <div v-if="!triDone" class="dg-tri__card">
            <div class="dg-tri__q">
              <span class="dg-tri__qn">Q{{ triPath.length + 1 }}</span>
              <h3>{{ triNode.q }}</h3>
            </div>
            <p class="dg-tri__why">{{ triNode.why }}</p>

            <div v-for="(c, i) in triNode.cmds" :key="i" class="dg-cmd">
              <code>{{ c }}</code>
              <button class="dg-copy" type="button" @click="copy(c, `t${triPath.length}-${i}`)">
                {{ copied === `t${triPath.length}-${i}` ? '已复制' : '复制' }}
              </button>
            </div>
            <p v-if="triNode.hint" class="dg-tri__hint">{{ triNode.hint }}</p>

            <div class="dg-tri__opts">
              <button
                v-for="o in triNode.opts"
                :key="o.label"
                class="dg-tri__opt"
                type="button"
                @click="triPick(o)"
              >
                <span class="dg-tri__opt-l">{{ o.label }}</span>
                <span class="dg-tri__opt-d">{{ o.desc }}</span>
                <span aria-hidden="true" class="dg-tri__opt-a">
                  <svg fill="none" viewBox="0 0 16 16">
                    <path
                      d="M3.5 8h9m0 0L9 4.5M12.5 8 9 11.5"
                      stroke="currentColor"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="1.6"
                    />
                  </svg>
                </span>
              </button>
            </div>

            <button v-if="triPath.length" class="dg-tri__back" type="button" @click="triBack">
              ← 回到上一步
            </button>
          </div>

          <div v-else class="dg-tri__verdict" :class="`is-${triResult.tone}`">
            <div class="dg-tri__vhead">
              <span class="dg-tri__vtag">{{ triResult.tag }}</span>
              <h3>{{ triResult.title }}</h3>
            </div>
            <p class="dg-tri__vcause">{{ triResult.cause }}</p>
            <div class="dg-tri__vrow">
              <span class="dg-tri__vk">处置</span>
              <p>{{ triResult.fix }}</p>
            </div>
            <div v-if="triResult.cmds.length" class="dg-tri__vrow">
              <span class="dg-tri__vk">命令</span>
              <div class="dg-tri__vv">
                <div v-for="(c, i) in triResult.cmds" :key="i" class="dg-cmd">
                  <code>{{ c }}</code>
                  <button class="dg-copy" type="button" @click="copy(c, `r${i}`)">
                    {{ copied === `r${i}` ? '已复制' : '复制' }}
                  </button>
                </div>
              </div>
            </div>
            <div class="dg-tri__vrow">
              <span class="dg-tri__vk">证据</span>
              <p>{{ triResult.evidence }}</p>
            </div>
            <div class="dg-tri__vfoot">
              <button class="dg-tri__back" type="button" @click="triBack">← 回到上一步</button>
              <button class="dg-tri__reset" type="button" @click="triReset">重新开始</button>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup>
import { ref, computed, onBeforeUnmount } from 'vue'
import PublicNav from '@/components/public/PublicNav.vue'

const defaultTarget = `${window.location.hostname}${window.location.port ? ':' + window.location.port : ''}`
const target = ref(defaultTarget)
const apiKey = ref('')
const proto = ref('codex')
const pageScheme = computed(() => window.location.protocol.replace(':', '').toUpperCase())
const running = ref(false)
const hasRun = ref(false)
const openCase = ref('picker')
const copied = ref('')
const plat = ref('macos')
let controllers = []
let copyTimer = null

const host = computed(() =>
  target.value
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
)
const httpBase = computed(() => `http://${host.value}`)
const keyInfo = ref(null)

const protocols = [
  { key: 'codex', label: 'Codex / OpenAI', perm: 'openai' },
  { key: 'gemini', label: 'Gemini', perm: 'gemini' },
  { key: 'claude', label: 'Claude', perm: 'claude' }
]
const platforms = [
  { key: 'macos', label: 'macOS' },
  { key: 'windows', label: 'Windows' },
  { key: 'linux', label: 'Linux' }
]
const shellName = computed(() => (plat.value === 'windows' ? 'PowerShell' : '终端'))
const scriptLabel = computed(
  () => `五层自检 · ${protocols.find((p) => p.key === proto.value).label} · ${shellName.value}`
)

const mk = (key, name, pending) => ({
  key,
  name,
  url: '',
  state: 'idle',
  ms: null,
  read: '',
  fix: '',
  pending
})

const probes = ref([
  mk('health', 'L1 服务可达', '尚未探测。/health 返回 200 表示中转进程活着。'),
  mk('key', 'L2 密钥有效', '尚未探测。填写密钥后，key-info 返回 permissions 才算密钥属于本中转。'),
  mk(
    'route',
    'L3 协议路由',
    '尚未探测。按所选协议取模型列表；Claude 以未带密钥 401 证明路由存在。'
  ),
  mk('perm', 'L3 权限匹配', '尚未探测。key-info 的 permissions 必须包含所选协议。')
])

const stateLabel = (s) =>
  ({
    idle: '待探测',
    running: '进行中',
    ok: '通过',
    info: '预期如此',
    warn: '受限',
    fail: '未通过'
  })[s] || s

const barWidth = (ms) => `${Math.max(4, Math.min(100, (ms / 1200) * 100))}%`

const abortAll = () => {
  controllers.forEach((c) => c.abort())
  controllers = []
}

const probe = async (p, url, judge, opts = {}) => {
  p.url = url
  p.state = 'running'
  p.read = ''
  p.fix = ''
  p.ms = null
  const ac = new AbortController()
  controllers.push(ac)
  const timer = setTimeout(() => ac.abort(), 8000)
  const t0 = performance.now()
  try {
    const resp = await fetch(url, { signal: ac.signal, cache: 'no-store', ...opts })
    p.ms = Math.round(performance.now() - t0)
    let body = null
    try {
      body = await resp.json()
    } catch {
      body = null
    }
    judge(resp, body, p)
  } catch (e) {
    p.ms = Math.round(performance.now() - t0)
    if (e.name === 'AbortError') {
      p.state = 'fail'
      p.read = '8 秒内没有响应，连接被丢弃或目标不可达。'
      p.fix = '先确认地址与端口；仍不通走下方高级分诊。'
    } else {
      p.state = 'warn'
      p.read = `浏览器未能完成请求（${e.message || 'network error'}）。跨源或混合内容限制不代表服务故障。`
      p.fix = '改用一键自检脚本在客户端本机复核同一层。'
    }
  } finally {
    clearTimeout(timer)
  }
}

const runAll = async () => {
  if (running.value) return
  abortAll()
  running.value = true
  hasRun.value = true
  keyInfo.value = null
  const base = httpBase.value
  const mixed = window.location.protocol === 'https:'
  const list = probes.value
  list.forEach((p) => {
    p.state = 'idle'
    p.ms = null
    p.read = ''
    p.fix = ''
    p.url = ''
  })

  await probe(list[0], `${base}/health`, (resp, body, p) => {
    if (resp.ok) {
      p.state = 'ok'
      p.read = `200 · 服务在线${body && body.version ? ' · version ' + body.version : ''}`
    } else {
      p.state = 'fail'
      p.read = `HTTP ${resp.status}`
      p.fix = '服务未正常监听，联系中转维护者。'
    }
  })
  if (mixed && list[0].state === 'fail') {
    list[0].state = 'warn'
    list[0].read = '本页以 https 打开，浏览器拦截了对 http 目标的请求（混合内容），非服务故障。'
    list[0].fix = '改用 http 打开本页再跑，或用一键脚本复核。'
  }

  const k = apiKey.value.trim()
  if (!k) {
    list[1].state = 'info'
    list[1].read = '未填密钥，L2 跳过。只验可达性无法发现密钥类故障。'
    list[1].fix = '填入管理页创建的密钥后重跑，或直接跑一键脚本。'
    list[2].state = 'info'
    list[2].read = '未填密钥，L3 仅能做无鉴权路由存在性检查。'
    list[3].state = 'info'
    list[3].read = '未填密钥，权限匹配跳过。'
  } else {
    await probe(
      list[1],
      `${base}/openai/key-info`,
      (resp, body, p) => {
        if (resp.ok && body && Array.isArray(body.permissions)) {
          keyInfo.value = body
          p.state = 'ok'
          p.read = `200 · 密钥属于本中转 · permissions: ${body.permissions.join(', ')}`
        } else if (resp.status === 401 || resp.status === 403) {
          p.state = 'fail'
          p.read = `${resp.status} · 密钥无效或不属于本中转。`
          p.fix = '核对前缀完整、无多余空格；确认密钥取自当前这台中转（跨环境密钥不通用）。'
        } else {
          p.state = 'warn'
          p.read = `HTTP ${resp.status}`
          p.fix = 'key-info 端点异常，用一键脚本复核。'
        }
      },
      { headers: { Authorization: `Bearer ${k}` } }
    )
  }

  const routeUrl =
    proto.value === 'codex'
      ? `${base}/openai/codex/models`
      : proto.value === 'gemini'
        ? `${base}/gemini/v1beta/models`
        : `${base}/api/v1/messages`
  if (proto.value === 'claude') {
    await probe(
      list[2],
      routeUrl,
      (resp, _b, p) => {
        if (resp.status === 401 || resp.status === 403) {
          p.state = 'ok'
          p.read = `${resp.status} · 路由存在且鉴权生效（未带密钥，预期如此）。真实往返见脚本 L4。`
        } else if (resp.status === 404) {
          p.state = 'fail'
          p.read = '404 · 该路径不存在。'
          p.fix = '核对 base URL 协议前缀（Claude 为 /api）。'
        } else {
          p.state = 'warn'
          p.read = `HTTP ${resp.status}`
        }
      },
      { method: 'POST' }
    )
  } else if (k) {
    await probe(
      list[2],
      routeUrl,
      (resp, body, p) => {
        const hasModels = body && (Array.isArray(body.models) || Array.isArray(body.data))
        if (resp.ok && hasModels) {
          p.state = 'ok'
          p.read = `200 · 模型列表可达（${(body.models || body.data).length} 个条目）。`
        } else if (resp.status === 401 || resp.status === 403) {
          p.state = 'fail'
          p.read = `${resp.status} · 路由在但密钥被拒。`
          p.fix = '看 L2 结果；权限不足时管理页给密钥加对应协议权限。'
        } else if (resp.status === 404) {
          p.state = 'fail'
          p.read = '404 · 该路径不存在。'
          p.fix = '核对 base URL 协议前缀与版本段，不要多写斜杠。'
        } else {
          p.state = 'warn'
          p.read = `HTTP ${resp.status}`
        }
      },
      {
        headers:
          proto.value === 'gemini' ? { 'x-goog-api-key': k } : { Authorization: `Bearer ${k}` }
      }
    )
  } else {
    await probe(list[2], routeUrl, (resp, _b, p) => {
      if (resp.status === 401 || resp.status === 403) {
        p.state = 'ok'
        p.read = `${resp.status} · 路由存在且鉴权生效（未带密钥，预期如此）。`
      } else if (resp.status === 404) {
        p.state = 'fail'
        p.read = '404 · 该路径不存在。'
        p.fix = '核对 base URL 协议前缀与版本段。'
      } else {
        p.state = 'warn'
        p.read = `HTTP ${resp.status}`
      }
    })
  }

  if (k && keyInfo.value) {
    const need = protocols.find((p) => p.key === proto.value).perm
    const ok = keyInfo.value.permissions.includes(need)
    list[3].state = ok ? 'ok' : 'fail'
    list[3].read = ok
      ? `permissions 包含 ${need}，与所选协议匹配。`
      : `permissions 为 ${keyInfo.value.permissions.join(', ')}，缺少 ${need}。`
    list[3].fix = ok ? '' : '管理页编辑该密钥，勾选对应协议权限后重跑。'
    list[3].url = `${base}/openai/key-info`
  }

  running.value = false
}

const verdict = computed(() => {
  const l = probes.value
  if (!hasRun.value) {
    return {
      level: 'idle',
      tag: '待开始',
      text: '填好目标地址（密钥可选）后点「开始自检」，L1–L3 会依次真实发起。'
    }
  }
  if (running.value) {
    return { level: 'idle', tag: '进行中', text: '正在依次探测，每项最长等待 8 秒。' }
  }
  const bad = l.find((p) => p.state === 'fail')
  if (bad) {
    return {
      level: 'fail',
      tag: `${bad.name} 未通过`,
      text: `${bad.read} ${bad.fix || ''}`
    }
  }
  const keySkipped = l[1].state === 'info'
  if (keySkipped) {
    return {
      level: 'warn',
      tag: '仅验可达与路由',
      text: '未填密钥：密钥有效性、权限匹配未验证，不能下"接入正常"结论。填密钥重跑，或跑一键脚本完成 L2–L5。'
    }
  }
  const warned = l.find((p) => p.state === 'warn')
  if (warned) {
    return {
      level: 'warn',
      tag: '部分受限',
      text: `${warned.name}：${warned.read} ${warned.fix || ''} 其余层通过；L4/L5 请用一键脚本完成。`
    }
  }
  return {
    level: 'ok',
    tag: 'L1–L3 通过',
    text: '服务可达、密钥有效、协议路由与权限匹配均正常。真实往返（L4）与客户端配置核对（L5）请跑一键脚本；二者也通过后仍报错，按症状表对照。'
  }
})

// ── 一键自检脚本：L1–L5 ──
const selfCheckScript = computed(() => {
  const t = httpBase.value
  const k = apiKey.value.trim() || '在此填入API密钥'
  const p = proto.value
  if (plat.value === 'windows') {
    return [
      `$T="${t}"; $K="${k}"; $P="${p}"`,
      'function R($n,$ok,$msg){ if($ok){"[PASS] $n"}else{"[FAIL] $n -> $msg"} }',
      'try { $h=(Invoke-WebRequest "$T/health" -UseBasicParsing -TimeoutSec 8).StatusCode } catch { $h=0 }',
      'R "L1 服务可达" ($h -eq 200) "HTTP $h：核对地址端口与监听"',
      'try { $ki=Invoke-RestMethod "$T/openai/key-info" -Headers @{Authorization="Bearer $K"} -TimeoutSec 8; $ok=$true } catch { $ok=$false }',
      'R "L2 密钥有效" $ok "401/格式：核对前缀与所属环境"',
      'if($ok){ R "L3 权限匹配" ($ki.permissions -contains $(if($P -eq "codex"){"openai"}else{$P})) "管理页给密钥加协议权限" }',
      'if($P -eq "codex"){ $u="$T/openai/codex/models"; $hd=@{Authorization="Bearer $K"} }',
      'elseif($P -eq "gemini"){ $u="$T/gemini/v1beta/models"; $hd=@{"x-goog-api-key"=$K} }',
      'else { $u="$T/api/v1/messages"; $hd=@{} }',
      'try { $m=Invoke-RestMethod $u -Headers $hd -TimeoutSec 8 -Method $(if($P -eq "claude"){"Post"}else{"Get"}); $rok=$true } catch { $rok=$false; $sc=$_.Exception.Response.StatusCode.value__ }',
      'if($P -eq "claude"){ R "L3 协议路由" ($sc -in 401,403) "HTTP $sc：核对 /api 前缀" } else { R "L3 协议路由" $rok "HTTP $sc：核对前缀与版本段" }',
      'if($P -eq "codex"){ $M=$m.models[0].slug; $body=@{model=$M;input=@(@{role="user";content=@(@{type="input_text";text="ping"})});max_output_tokens=16;stream=$true;store=$false} | ConvertTo-Json -Depth 6; $u4="$T/openai/responses" }',
      'elseif($P -eq "gemini"){ $M=$m.data[0].id; $body=@{contents=@(@{parts=@(@{text="ping"})});generationConfig=@{maxOutputTokens=16}} | ConvertTo-Json -Depth 6; $u4="$T/gemini/v1beta/models/${M}:generateContent" }',
      'else { $M="claude-opus-5-5"; $body=@{model=$M;max_tokens=16;messages=@(@{role="user";content="ping"})} | ConvertTo-Json -Depth 6; $u4="$T/api/v1/messages"; $hd=@{Authorization="Bearer $K";"anthropic-version"="2023-06-01"} }',
      'try { $r=Invoke-WebRequest $u4 -Method Post -Headers $hd -ContentType "application/json" -Body $body -UseBasicParsing -TimeoutSec 40; $r4=$r.StatusCode -eq 200 } catch { $r4=$false }',
      'R "L4 真实往返(计少量配额)" $r4 "上游拒绝/账号耗尽/模型不支持：看响应体报错"',
      '$cf="$env:USERPROFILE\\.codex\\config.toml"; $af="$env:USERPROFILE\\.codex\\auth.json"',
      'if(Test-Path $cf){ $raw=Get-Content $cf -Raw; $hp=$T -replace "^http://",""; $ipv4=$hp.Split(":")[0]; $port=$hp.Split(":")[1]; $map="http://[::ffff:$ipv4]:$port/openai"; R "L5 base_url 一致" ($raw.Contains("base_url = `"$T/openai`"") -or $raw.Contains("base_url = `"$map`"")) "config.toml base_url 应为 $T/openai（或等价 IPv4-mapped IPv6 写法）"; R "L5 wire_api" ($raw -match \'wire_api = "responses"\') "wire_api 应为 responses"; R "L5 supports_websockets" ($raw -match \'supports_websockets = true\') "supports_websockets 应为 true（启用 WebSocket 长连接，缓存命中率显著更高）" } else { "[SKIP] L5 未找到 config.toml" }',
      'if(Test-Path $af){ R "L5 auth.json 密钥一致" ((Get-Content $af -Raw) -match [regex]::Escape($K)) "auth.json 密钥与上方输入不一致" } else { "[SKIP] L5 未找到 auth.json" }'
    ].join('\n')
  }
  const modelPick =
    p === 'codex'
      ? 'M=$(printf \'%s\' "$MB" | sed -n \'s/.*"slug":"\\([^"]*\\)".*/\\1/p\' | head -1)'
      : p === 'gemini'
        ? 'M=$(printf \'%s\' "$MB" | sed -n \'s/.*"id":"\\([^"]*\\)".*/\\1/p\' | head -1)'
        : 'M=claude-opus-5-5'
  const l4url =
    p === 'codex'
      ? '"$T/openai/responses"'
      : p === 'gemini'
        ? '"$T/gemini/v1beta/models/$M:generateContent"'
        : '"$T/api/v1/messages"'
  const l4body =
    p === 'codex'
      ? '\'{"model":"\'"$M"\'","input":[{"role":"user","content":[{"type":"input_text","text":"ping"}]}],"max_output_tokens":16,"stream":true,"store":false}\''
      : p === 'gemini'
        ? '\'{"contents":[{"parts":[{"text":"ping"}]}],"generationConfig":{"maxOutputTokens":16}}\''
        : '\'{"model":"\'"$M"\'","max_tokens":16,"messages":[{"role":"user","content":"ping"}]}\''
  const l4head =
    p === 'gemini'
      ? '-H "x-goog-api-key: $K"'
      : p === 'claude'
        ? '-H "Authorization: Bearer $K" -H "anthropic-version: 2023-06-01"'
        : '-H "Authorization: Bearer $K"'
  const l3url =
    p === 'codex'
      ? '"$T/openai/codex/models"'
      : p === 'gemini'
        ? '"$T/gemini/v1beta/models"'
        : '"$T/api/v1/messages"'
  const l3head = p === 'gemini' ? '-H "x-goog-api-key: $K"' : '-H "Authorization: Bearer $K"'
  return [
    `T="${t}"; K="${k}"; P="${p}"`,
    'pass(){ printf \'[PASS] %s\\n\' "$1"; }; fail(){ printf \'[FAIL] %s -> %s\\n\' "$1" "$2"; }; skip(){ printf \'[SKIP] %s\\n\' "$1"; }',
    'c=$(curl -s -o /dev/null -w \'%{http_code}\' -m 8 "$T/health")',
    '[ "$c" = 200 ] && pass "L1 服务可达 (200)" || fail "L1 服务可达" "HTTP $c：核对地址端口与监听"',
    'KB=$(curl -s -m 8 -H "Authorization: Bearer $K" "$T/openai/key-info")',
    'case "$KB" in *\'"permissions"\'*) pass "L2 密钥有效";; *) fail "L2 密钥有效" "401/格式：核对前缀与所属环境";; esac',
    'NEED=$([ "$P" = codex ] && echo openai || echo "$P")',
    'case "$KB" in *\'"permissions"\'*) case "$KB" in *\\"$NEED\\"*) pass "L3 权限匹配";; *) fail "L3 权限匹配" "管理页给密钥加协议权限";; esac;; *) skip "L3 权限匹配（L2 未过）";; esac',
    `MB=$(curl -s -m 8 ${p === 'claude' ? '' : l3head} ${p === 'claude' ? '-X POST' : ''} ${l3url})`,
    p === 'claude'
      ? 'case "$MB" in *401*|*403*|*\'"error"\'*) pass "L3 协议路由（未带密钥 401，路由存在）";; *) fail "L3 协议路由" "核对 /api 前缀";; esac'
      : 'case "$MB" in *\'"models"\'*|*\'"data"\'*) pass "L3 协议路由";; *) fail "L3 协议路由" "核对前缀与版本段";; esac',
    modelPick,
    `R4=$(curl -s -N -m 40 -X POST ${l4head} -H 'Content-Type: application/json' -d ${l4body} ${l4url} | head -c 300)`,
    'case "$R4" in *response.created*|*candidates*|*\'"content"\'*|*message_start*) pass "L4 真实往返（计少量配额）";; *) fail "L4 真实往返" "上游拒绝/账号耗尽/模型不支持：$R4";; esac',
    'CF=~/.codex/config.toml; AF=~/.codex/auth.json',
    'HP=${T#http://}; IPV4=${HP%%:*}; PORT=${HP##*:}; MAP="http://[::ffff:$IPV4]:$PORT/openai"',
    'if [ -f "$CF" ]; then { grep -qF "base_url = \\"$T/openai\\"" "$CF" || grep -qF "base_url = \\"$MAP\\"" "$CF"; } && pass "L5 base_url 一致" || fail "L5 base_url 一致" "config.toml base_url 应为 $T/openai（或等价 IPv4-mapped IPv6 写法）"; grep -q \'wire_api = "responses"\' "$CF" && pass "L5 wire_api=responses" || fail "L5 wire_api" "应为 responses"; grep -q \'supports_websockets = true\' "$CF" && pass "L5 supports_websockets" || fail "L5 supports_websockets" "应为 true（启用 WebSocket 长连接，缓存命中率显著更高）"; else skip "L5 未找到 config.toml"; fi',
    'if [ -f "$AF" ]; then grep -qF "$K" "$AF" && pass "L5 auth.json 密钥一致" || fail "L5 auth.json 密钥一致" "与上方输入不一致"; else skip "L5 未找到 auth.json"; fi',
    'if command -v launchctl >/dev/null 2>&1; then SP=$(launchctl getenv CODEX_CLI_PATH); [ -n "$SP" ] && pass "L5 Desktop shim 已启用 ($SP)" || skip "L5 Desktop shim 未启用（CLI 用户忽略）"; fi'
  ].join('\n')
})

// ── 症状表 ──
const cases = computed(() => [
  {
    id: 'picker',
    symptom: 'Codex Desktop 模型选择器卡在"正在加载模型…"',
    cause:
      '三类：Shim 为旧版（26.12 及以上 Desktop 需要 2026-12-15 版 Shim）；中转缺少 chatgpt-access-token / chatgpt-rate-limits 只读接口；自定义 model_catalog_json 目录缺当前选中模型条目。',
    judge: '看 Shim 日志有无 fast facade / restored account status 行；再看教程"适配版本"。',
    cmd: 'tail -n 50 ~/.codex/fast-shim/shim.log',
    fix: '重新下载教程第 4 步两个 Shim 文件覆盖旧版并重启 Desktop；中转旧版则关闭 Shim（launchctl unsetenv CODEX_CLI_PATH 后重启）；自定义目录补齐选中模型条目。'
  },
  {
    id: 'nofast',
    symptom: 'Codex Desktop 输入框旁没有闪电（Fast）标',
    cause:
      'API Key 登录默认隐藏 Fast；需 Shim 把登录态映射为 ChatGPT 家族身份并提供真实账号 token/用量。中转缺只读接口或 Shim 旧版时映射不成立。',
    judge:
      'Shim 日志应有 restored getAuthStatus(includeToken) ... token=chatgpt 与 forced serviceTier=priority。',
    cmd: 'grep -E "includeToken|serviceTier" ~/.codex/fast-shim/shim.log | tail -5',
    fix: '按教程第 4 步更新 Shim 与确认中转版本；重启 Desktop 后新建对话查看。闪电为图标，勿用文本搜索验证。'
  },
  {
    id: 'e401',
    symptom: '报 401 Invalid API key / API key not found',
    cause:
      '密钥格式或归属不对。中继密钥带固定前缀，少了前缀会报格式错误；格式对但查不到，说明这把密钥不属于当前这台中转。',
    judge:
      '跑一键脚本 L2：key-info 200 即密钥属于本中转；401 即密钥问题。区分 format 与 not found 两种文案。',
    cmd: `curl -s -o /dev/null -w '%{http_code}\\n' -H "Authorization: Bearer 你的密钥" ${httpBase.value}/openai/key-info`,
    fix: '核对密钥前缀完整、无多余空格引号，并确认是从这台中转的管理页取的密钥。跨环境（开发/生产）的密钥不通用。'
  },
  {
    id: 'e404',
    symptom: '报 404 Route … not found，或模型名里出现被截断的怪字符串',
    cause:
      'base URL 拼接错了（多写版本段、末尾多斜杠），或在 zsh 里用了未加花括号的变量，$: 被当成修饰符吃掉了一段路径。',
    judge: '跑一键脚本 L3/L5：路由与 base_url 核对一次完成；含变量拼接时把最终 URL 打印出来。',
    cmd: `echo "${httpBase.value}/openai"`,
    fix: 'base URL 只到协议+主机+端口+协议前缀为止，版本段由客户端自己拼；shell 变量一律写 ${VAR} 而不是 $VAR 紧接冒号。'
  },
  {
    id: 'e402',
    symptom: '报 402 / 上游账号耗尽 / model is not supported',
    cause:
      'L1–L3 全过但 L4 失败时的典型上游问题：账号池额度耗尽、所选模型不在该订阅支持列表、或请求形态不符（如 OpenAI responses 要求 stream）。',
    judge: '跑一键脚本 L4 看响应体；再对照教程"模型选择"按订阅换模型。',
    cmd: '',
    fix: '按订阅换通用模型或 Codex 专属模型；responses 协议保持 stream=true；账号耗尽联系中转维护者补池。'
  },
  {
    id: 'untrusted',
    symptom: '报 certificate is not standards compliant / unknown authority / 证书不受信任',
    cause: '本机没有把中转的私有根证书作为信任锚。私有 CA 不在系统预置列表里，必须显式提供。',
    judge: '用 curl 带 --cacert 取一次；能通就说明只是信任配置缺失，不是服务故障。',
    cmd: `curl --cacert ca.crt ${httpBase.value.replace('http://', 'https://')}/health`,
    fix: '优先用客户端自带的 CA 参数只给这一个应用指定（如 NODE_EXTRA_CA_CERTS、REQUESTS_CA_BUNDLE），影响面最小；确有需要再导入系统信任库。证书从教程证书下载入口获取。'
  },
  {
    id: 'x509',
    symptom: '报 x509: SAN iPAddress contains IPv4-mapped IPv6 address',
    cause:
      '中转证书把 ::ffff:a.b.c.d 形式的地址写进了 SAN。Go 的 crypto/x509 会整张证书拒绝，握手都开始不了。这是服务端证书生成问题，与本机无关。',
    judge: '看证书 SAN 里有没有 mapped 形式的地址。',
    cmd: 'openssl x509 -in ca.crt -noout -ext subjectAltName',
    fix: '升级到已修复的中转版本，由维护者重签服务器证书（根 CA 不变，客户端无需重新取证书）。'
  },
  {
    id: 'timeout',
    symptom: '连接超时 / i/o timeout，没有任何 HTTP 状态码',
    cause: '目标端口未放行、服务未监听，或中间网络把该端口丢弃。与证书、密钥都无关。',
    judge: '先测 TCP 连通性，再看服务健康（脚本 L1）。',
    cmd: `nc -vz ${host.value.split(':')[0]} ${host.value.split(':')[1] || '28088'}`,
    fix: 'TCP 不通就找网络/安全组侧放行；TCP 通但 HTTP 无响应，找中转维护者查进程与监听。'
  },
  {
    id: 'ebadf',
    symptom: '客户端反复报 connect: bad file descriptor，浏览器 / curl 却正常',
    cause:
      'TCP 建连阶段就失败，还没到 TLS 和鉴权，与证书、密钥、地址写法都无关。已知五类成因，其中一类在服务端：中转提前关闭空闲连接、隧道接管路由、网络过滤类系统扩展拦截该进程、进程文件描述符耗尽、二进制与本机环境不兼容。接口显示 en0 既不能排除本机几类，也不能排除服务端那一类。',
    judge: '不要只看接口就下结论。走下方「高级分诊」按顺序判定。',
    cmd: `route get ${host.value.split(':')[0]} | grep interface`,
    fix: '按分诊结论处置：服务端提前关闭 → 升级中转；隧道接管 → VPN 侧为该应用加白；系统扩展拦截 → 在其控制台为该进程放行；fd 耗尽 → 提高上限；仍无解 → 收集 codesign 与系统版本报给维护者。'
  },
  {
    id: 'tier',
    symptom: '切换思考档位没有区别，或轻量任务跑了重模型',
    cause:
      '档位载体在不同协议下不一样：genai 走 thinkingConfig.thinkingLevel（大写），openai 走 reasoning_effort（小写）且模型名带后缀。中转若不消费该字段，档位就会塌成一档。',
    judge: '抓一次上行报文，看档位字段是否存在、中转回给上游的模型名是否随档位变化。',
    cmd: '',
    fix: '中转侧按档位映射到对应变体；客户端侧显式绑定各档位模型，避免自动分档把轻量任务压到重模型上。'
  }
])

const toggle = (id) => {
  openCase.value = openCase.value === id ? '' : id
}

const copy = async (text, id) => {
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
  copied.value = id
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => (copied.value = ''), 1800)
}

// ── 高级分诊：EBADF 的五类成因，含服务端一类 ──
const triNodes = computed(() => ({
  n1: {
    short: 'curl 对照',
    q: '同一目标用 curl 能取到 200 吗？',
    why: '先把「系统级不可达」和「只有这个客户端不行」分开。curl 能通就说明网络与端口没问题，故障只发生在该进程上。',
    cmds: [`curl -s -o /dev/null -w "%{http_code}\\n" ${httpBase.value}/health`],
    hint: '在报错的那台机器上执行，不是在别的机器上。',
    opts: [
      { label: '能，返回 200', desc: '系统可达，继续区分服务端与客户端', next: 'nidle' },
      { label: '不通 / 超时 / 非 200', desc: '先解决可达性，再谈客户端', next: 'r:unreachable' }
    ]
  },
  nidle: {
    short: '空闲复用',
    q: '报错是否出现在「连接建好后隔一会儿才用」的场景？',
    why: '服务端若在首字节到达前就掐掉空闲连接，客户端连接池里预建的连接会变成失效 fd，下次取用就报 bad file descriptor。这一类是服务端问题，与本机无关，先排掉它再查本机。',
    cmds: [
      `node -e "const n=require('net');const s=n.connect({host:'${host.value.split(':')[0]}',port:${host.value.split(':')[1] || '28088'},family:4},()=>setTimeout(()=>s.write('GET /health HTTP/1.1\\r\\nHost: h\\r\\nConnection: close\\r\\n\\r\\n'),12000));let b='';s.on('data',d=>{b+=d;if(b.startsWith('HTTP')){console.log(b.split('\\r\\n')[0]);s.destroy()}});s.on('close',()=>{if(!b)console.log('CLOSED_NO_RESPONSE')});s.on('error',e=>console.log('ERR',e.code))"`
    ],
    hint: '建连后空闲 12 秒再发请求。拿到 HTTP/1.1 200 说明服务端正常；拿到 CLOSED_NO_RESPONSE 就是服务端把空闲连接掐了。',
    opts: [
      { label: 'CLOSED_NO_RESPONSE', desc: '服务端提前关闭，属服务端问题', next: 'r:serveridle' },
      { label: 'HTTP/1.1 200', desc: '服务端正常，继续查本机', next: 'n2' }
    ]
  },
  n2: {
    short: '接口归属',
    q: '目标 IP 走的是隧道接口还是物理网卡？',
    why: '隧道接管是最常见的一类，但不是唯一。这一步只用来分流，不能因为显示 en0 就判定与该类无关。',
    cmds: [`route get ${host.value.split(':')[0]} | grep -E "interface|gateway"`],
    hint: 'utun* / TUN / tap* / tailscale* / ppp* 属隧道；en0 / en* / eth* / ens* 属物理网卡。',
    opts: [
      { label: '隧道接口', desc: 'utun* / TUN / tailscale* 等', next: 'r:tunnel' },
      { label: '物理网卡（如 en0）', desc: '继续往下查，不要停在这里', next: 'n3' }
    ]
  },
  n3: {
    short: '过滤扩展',
    q: '本机有没有网络过滤类系统扩展或安全客户端？',
    why: '内容过滤 / 网络扩展可以按进程放行或拦截，即使路由走物理网卡也会让特定二进制建连失败，而 curl 不受影响。企业安全客户端、Little Snitch、LuLu 都属于这一类。',
    cmds: [
      'systemextensionsctl list',
      'ps -Ao comm | grep -iE "filter|snitch|lulu|zscaler|netskope|falcon|sentinel"'
    ],
    hint: '看有没有 activated enabled 的网络/内容过滤扩展。不确定就选「有或不确定」，宁可多查一步。',
    opts: [
      { label: '有，或不确定', desc: '按进程拦截的可能性成立', next: 'r:filter' },
      { label: '确认没有', desc: '排除这一类，继续', next: 'n4' }
    ]
  },
  n4: {
    short: 'fd 上限',
    q: '该进程的文件描述符上限是否偏低？',
    why: 'EBADF 的字面含义就是描述符无效。上限偏低时，客户端并发建连会拿到已失效的 fd，表现正是 connect: bad file descriptor。',
    cmds: ['ulimit -n', 'launchctl limit maxfiles'],
    hint: '低于 4096 就值得先抬高再试。GUI 启动的应用继承的是 launchd 的上限，不是终端的。',
    opts: [
      { label: '偏低（< 4096）', desc: '先抬高上限复测', next: 'r:fd' },
      { label: '正常（≥ 4096）', desc: '排除这一类，做最后二分', next: 'n5' }
    ]
  },
  n5: {
    short: '换网二分',
    q: '换一条网络（如手机热点）或换一台机器后，还报同样的错吗？',
    why: '这是最后一刀：把「原网络路径上的中间设备」和「这台机器上该二进制本身的问题」分开。两者的处置完全不同。',
    cmds: [],
    hint: '换网络时保持同一台机器同一个客户端；换机器时保持同一条网络。一次只变一个变量。',
    opts: [
      { label: '换网络后正常', desc: '原网络路径上有中间设备', next: 'r:network' },
      { label: '换网络仍报', desc: '指向本机上的该二进制', next: 'r:binary' }
    ]
  }
}))

const triResults = computed(() => ({
  serveridle: {
    tone: 'fail',
    tag: '服务端问题',
    title: '服务端提前关闭了空闲连接',
    cause:
      '中转在同端口做 http/https 协议分流时，会给「还没发出首字节」的连接设等待上限。上限过短时，客户端连接池预建并空闲持有的连接会被服务端 destroy，客户端下次取用拿到的是已失效的描述符，于是报 connect/write 阶段的 bad file descriptor。本机配置没有任何问题。',
    fix: '升级中转版本：首字节等待上限已放宽到 60 秒，超时关闭时会打日志（旧版本静默 destroy，日志里查不到）；分流用的两个下游 server 也补了 error / clientError 兜底。升级后重启服务即可。',
    cmds: [
      `curl -s -o /dev/null -w "%{http_code}\\n" ${httpBase.value}/health`,
      'grep -o \'"msg":"[^"]*no first byte[^"]*"\' logs/claude-relay-*.log | tail -3'
    ],
    evidence:
      '空闲 12 秒探测的输出、中转版本号、服务端日志里有无 no first byte 记录。升级前后各留一份对照。'
  },
  unreachable: {
    tone: 'fail',
    tag: '系统级不可达',
    title: '连 curl 都不通，先解决可达性',
    cause:
      '此时还没到客户端差异的层面。端口未放行、服务未监听，或中间网络把该端口丢弃，都会让任何客户端都连不上。',
    fix: '先测 TCP 连通性，再看服务健康。TCP 不通找网络/安全组侧放行；TCP 通但 HTTP 无响应，找中转维护者查进程与监听。',
    cmds: [
      `nc -vz ${host.value.split(':')[0]} ${host.value.split(':')[1] || '28088'}`,
      `curl -sv -m 10 ${httpBase.value}/health`
    ],
    evidence: '把 nc 与 curl -sv 的完整输出、目标地址端口、所在网络一并保留。'
  },
  tunnel: {
    tone: 'warn',
    tag: '隧道接管',
    title: '路由被 VPN / 零信任隧道接管',
    cause:
      '目标网段被路由进隧道接口，部分客户端运行时（尤其 Go 编译的二进制）在该隧道上建连失败，而 curl、Node 走同一条路正常。切换网络或 VPN 重连会让路由翻回去，这就是「反复」的来源。',
    fix: '在 VPN / 零信任客户端侧为该应用加白，放行其直连。不要自行改路由绕过隧道，那会绕过企业网络管控。换 IPv4-mapped IPv6 写法无效，运行时会归一回 IPv4。',
    cmds: [
      `route get ${host.value.split(':')[0]} | grep -E "interface|gateway"`,
      'ifconfig | grep -E "^utun|^tap|^tailscale"'
    ],
    evidence: '加白前后的 route get 输出各留一份，以及加白后是否立即恢复。'
  },
  filter: {
    tone: 'warn',
    tag: '进程被拦截',
    title: '网络过滤类扩展拦截了该进程',
    cause:
      '内容过滤 / 网络扩展按进程判定放行，路由走物理网卡也照样能拦。被拦的进程在建连阶段就拿到失效描述符，而 curl 因为在放行名单里所以正常。',
    fix: '在该扩展的控制台里为这个客户端进程放行；企业管控的客户端需要走 IT 加白。可先临时停用该扩展验证一次以确认因果，验证完立即恢复。',
    cmds: [
      'systemextensionsctl list',
      'codesign -dv --verbose=2 /path/to/客户端二进制 2>&1 | head -20'
    ],
    evidence: '扩展清单、该二进制的签名标识（TeamIdentifier / Identifier）、临时停用后是否恢复。'
  },
  fd: {
    tone: 'warn',
    tag: '描述符耗尽',
    title: '进程文件描述符上限偏低',
    cause:
      'EBADF 字面就是描述符无效。上限偏低时并发建连会复用已关闭的 fd，报错落在 connect 上。GUI 启动的应用继承 launchd 上限，与终端里看到的 ulimit 可能不同。',
    fix: '抬高上限后复测。终端启动可先 ulimit -n 8192 再拉起客户端；GUI 启动需要调整 launchd 的 maxfiles 并重启应用。',
    cmds: ['ulimit -n', 'launchctl limit maxfiles', 'ulimit -n 8192 && echo raised'],
    evidence: '抬高前后的上限值、客户端启动方式（终端 / Finder）、是否仍报。'
  },
  network: {
    tone: 'warn',
    tag: '原网络路径',
    title: '原网络路径上的中间设备',
    cause:
      '换网络即恢复，说明问题不在本机配置也不在二进制，而在原网络的代理、防火墙或 TLS 中间设备上，它们对该客户端的连接做了拦截或改写。',
    fix: '回到原网络侧排查代理与防火墙策略，为该客户端与目标端口放行。若原网络是公司网络，走 IT 加白而不是自行绕过。',
    cmds: ['scutil --proxy', 'env | grep -i proxy'],
    evidence: '两条网络各自的名称、代理配置输出、以及同一客户端在两条网络下的表现对比。'
  },
  binary: {
    tone: 'fail',
    tag: '需上报',
    title: '该二进制与本机环境不兼容',
    cause:
      '前四类都排除后仍复现，指向二进制自身与本机环境的组合问题：沙箱/签名限制、运行时与系统版本的兼容缺陷等。这类不该由使用者继续猜。',
    fix: '收集下面的证据交给客户端维护者，并说明已排除隧道、过滤扩展、fd 上限与网络路径。同时可试该客户端的其他版本作为临时绕过。',
    cmds: [
      'sw_vers',
      'codesign -d --entitlements - /path/to/客户端二进制 2>&1 | head -30',
      'ulimit -n'
    ],
    evidence: '系统版本、二进制签名与 entitlements、客户端版本、完整报错文本、以及四步排除的结论。'
  }
}))

const triCurrent = ref('n1')
const triPath = ref([])
const triResultId = ref('')
const triNode = computed(() => triNodes.value[triCurrent.value])
const triDone = computed(() => !!triResultId.value)
const triResult = computed(() => triResults.value[triResultId.value] || { cmds: [] })
const triProgress = computed(() =>
  triDone.value ? '100%' : `${Math.min(92, (triPath.value.length / 5) * 100)}%`
)

const triPick = (o) => {
  triPath.value.push({ nodeId: triCurrent.value, short: triNode.value.short, answer: o.label })
  if (o.next.startsWith('r:')) {
    triResultId.value = o.next.slice(2)
  } else {
    triCurrent.value = o.next
  }
}
const triBack = () => {
  const last = triPath.value.pop()
  if (last) triCurrent.value = last.nodeId
  triResultId.value = ''
}
const triBackTo = (i) => {
  const t = triPath.value[i]
  triPath.value = triPath.value.slice(0, i)
  triCurrent.value = t.nodeId
  triResultId.value = ''
}
const triReset = () => {
  triPath.value = []
  triCurrent.value = 'n1'
  triResultId.value = ''
}

onBeforeUnmount(() => {
  abortAll()
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<style scoped>
.dg-page {
  --dg-ink: #1d1d1f;
  --dg-muted: #6e6e73;
  --dg-blue: #0071e3;
  --dg-blue-hi: #0a84ff;
  --dg-ok: #248a3d;
  --dg-warn: #b26a00;
  --dg-fail: #d70015;
  --dg-console: #16161a;
  --dg-console-2: #1f1f24;
  font-family:
    -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Helvetica Neue',
    'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
  background:
    radial-gradient(900px 420px at 12% -8%, rgba(10, 132, 255, 0.1), transparent 62%),
    radial-gradient(760px 380px at 92% 4%, rgba(36, 138, 61, 0.09), transparent 60%), #fbfbfd;
  color: var(--dg-ink);
  -webkit-font-smoothing: antialiased;
  letter-spacing: -0.015em;
  min-height: 100vh;
  padding-bottom: 90px;
}

.dg-hero {
  padding: 128px 22px 34px;
  text-align: center;
  max-width: 860px;
  margin: 0 auto;
}
.dg-hero__eyebrow {
  font-size: 14px;
  font-weight: 600;
  color: var(--dg-blue);
  margin-bottom: 10px;
}
.dg-hero__title {
  font-size: clamp(30px, 5vw, 46px);
  font-weight: 700;
  line-height: 1.12;
  margin-bottom: 14px;
}
.dg-hero__sub {
  font-size: 16.5px;
  line-height: 1.62;
  color: var(--dg-muted);
}

.dg-body {
  max-width: 900px;
  margin: 0 auto;
  padding: 0 22px;
}

/* ── 控制台 ── */
.dg-console {
  background: linear-gradient(180deg, var(--dg-console-2) 0%, var(--dg-console) 100%);
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 20px;
  overflow: hidden;
  box-shadow:
    0 26px 60px -34px rgba(0, 0, 0, 0.6),
    inset 0 1px 0 rgba(255, 255, 255, 0.07);
}
.dg-console__bar {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 13px 18px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
  background: rgba(255, 255, 255, 0.025);
}
.dg-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
}
.dg-dot--r {
  background: #ff5f57;
}
.dg-dot--y {
  background: #febc2e;
}
.dg-dot--g {
  background: #28c840;
}
.dg-console__title {
  margin-left: 8px;
  font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  color: #8e8e93;
}
.dg-console__scheme {
  margin-left: auto;
  font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
  font-size: 10.5px;
  letter-spacing: 0.08em;
  color: #48484a;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 5px;
  padding: 2px 7px;
}

.dg-target {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 18px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}
.dg-target__label {
  font-size: 12px;
  color: #8e8e93;
  flex: 0 0 auto;
}
.dg-target__input {
  flex: 1 1 240px;
  min-width: 0;
  background: rgba(0, 0, 0, 0.35);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 10px;
  padding: 10px 13px;
  color: #f2f2f7;
  font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
  font-size: 13px;
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease;
}
.dg-target__input:focus {
  outline: none;
  border-color: var(--dg-blue-hi);
  box-shadow: 0 0 0 3px rgba(10, 132, 255, 0.22);
}
.dg-run {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
  background: linear-gradient(180deg, var(--dg-blue-hi), var(--dg-blue));
  color: #fff;
  border: none;
  border-radius: 10px;
  padding: 10px 18px;
  font-size: 14px;
  font-weight: 650;
  cursor: pointer;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2);
  transition:
    filter 0.18s ease,
    transform 0.18s ease;
}
.dg-run svg {
  width: 17px;
  height: 17px;
  display: block;
}
.dg-run:hover:not(:disabled) {
  filter: brightness(1.08);
  transform: translateY(-1px);
}
.dg-run:disabled {
  cursor: progress;
  filter: saturate(0.7) brightness(0.9);
}
.dg-run:focus-visible {
  outline: 2px solid var(--dg-blue-hi);
  outline-offset: 3px;
}

.dg-spin {
  width: 15px;
  height: 15px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.3);
  border-top-color: #fff;
  animation: dg-rot 0.7s linear infinite;
}
.dg-spin--sm {
  width: 12px;
  height: 12px;
  border-width: 2px;
  border-color: rgba(10, 132, 255, 0.3);
  border-top-color: var(--dg-blue-hi);
}
@keyframes dg-rot {
  to {
    transform: rotate(360deg);
  }
}

.dg-probes {
  list-style: none;
  margin: 0;
  padding: 6px 18px 14px;
}
.dg-probe {
  display: flex;
  gap: 14px;
  padding: 15px 0;
  border-bottom: 1px dashed rgba(255, 255, 255, 0.07);
}
.dg-probe:last-child {
  border-bottom: none;
}
.dg-probe__rail {
  flex: 0 0 26px;
  display: flex;
  justify-content: center;
  padding-top: 2px;
}
.dg-probe__node {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #8e8e93;
  transition:
    background 0.25s ease,
    border-color 0.25s ease,
    color 0.25s ease,
    box-shadow 0.25s ease;
}
.dg-probe__node svg {
  width: 14px;
  height: 14px;
  display: block;
}
.dg-probe__idle {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #48484a;
}
.is-ok .dg-probe__node {
  background: rgba(40, 200, 64, 0.16);
  border-color: rgba(40, 200, 64, 0.5);
  color: #4cd964;
  box-shadow: 0 0 0 4px rgba(40, 200, 64, 0.08);
}
.is-warn .dg-probe__node {
  background: rgba(254, 188, 46, 0.16);
  border-color: rgba(254, 188, 46, 0.5);
  color: #febc2e;
}
.is-fail .dg-probe__node {
  background: rgba(255, 95, 87, 0.16);
  border-color: rgba(255, 95, 87, 0.5);
  color: #ff6961;
}
.is-info .dg-probe__node {
  background: rgba(10, 132, 255, 0.14);
  border-color: rgba(10, 132, 255, 0.45);
  color: var(--dg-blue-hi);
}
.is-running .dg-probe__node {
  border-color: rgba(10, 132, 255, 0.55);
  background: rgba(10, 132, 255, 0.12);
}

.dg-probe__main {
  flex: 1 1 auto;
  min-width: 0;
}
.dg-probe__head {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}
.dg-probe__name {
  font-size: 14.5px;
  font-weight: 650;
  color: #f2f2f7;
}
.dg-probe__pill {
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: 0.04em;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  color: #98989d;
}
.is-ok .dg-probe__pill {
  background: rgba(40, 200, 64, 0.16);
  color: #4cd964;
}
.is-warn .dg-probe__pill {
  background: rgba(254, 188, 46, 0.16);
  color: #febc2e;
}
.is-fail .dg-probe__pill {
  background: rgba(255, 95, 87, 0.16);
  color: #ff6961;
}
.is-info .dg-probe__pill {
  background: rgba(10, 132, 255, 0.16);
  color: var(--dg-blue-hi);
}
.is-running .dg-probe__pill {
  background: rgba(10, 132, 255, 0.16);
  color: var(--dg-blue-hi);
}
.dg-probe__ms {
  margin-left: auto;
  font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
  font-size: 11.5px;
  color: #8e8e93;
}
.dg-probe__url {
  display: block;
  font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
  font-size: 11.5px;
  color: #6e6e73;
  word-break: break-all;
  margin-bottom: 6px;
  min-height: 15px;
}
.dg-probe__read {
  font-size: 13px;
  line-height: 1.6;
  color: #c7c7cc;
  margin: 0;
}
.dg-probe__fix {
  margin: 7px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: #98989d;
  padding-left: 10px;
  border-left: 2px solid rgba(10, 132, 255, 0.45);
}
.dg-probe__fix strong {
  color: var(--dg-blue-hi);
  font-weight: 650;
  margin-right: 6px;
}
.dg-bar {
  margin-top: 9px;
  height: 3px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.07);
  overflow: hidden;
}
.dg-bar__fill {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--dg-blue-hi), #4cd964);
  transition: width 0.5s cubic-bezier(0.16, 1, 0.3, 1);
}

.dg-verdict {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 16px 18px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.03);
}
.dg-verdict__tag {
  flex: 0 0 auto;
  font-size: 11.5px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: #98989d;
}
.dg-verdict p {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.62;
  color: #c7c7cc;
}
.dg-verdict.is-ok .dg-verdict__tag {
  background: rgba(40, 200, 64, 0.18);
  color: #4cd964;
}
.dg-verdict.is-warn .dg-verdict__tag {
  background: rgba(254, 188, 46, 0.18);
  color: #febc2e;
}
.dg-verdict.is-fail .dg-verdict__tag {
  background: rgba(255, 95, 87, 0.18);
  color: #ff6961;
}

/* ── 区块 ── */
.dg-section {
  margin-top: 46px;
}
.dg-section h2 {
  font-size: 25px;
  font-weight: 700;
  margin-bottom: 8px;
}
.dg-section__sub {
  font-size: 14.5px;
  line-height: 1.62;
  color: var(--dg-muted);
  margin-bottom: 18px;
}

.dg-cases {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dg-case {
  background: #fff;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 14px;
  overflow: hidden;
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease;
}
.dg-case.is-open {
  border-color: rgba(0, 113, 227, 0.4);
  box-shadow: 0 10px 28px -20px rgba(0, 113, 227, 0.5);
}
.dg-case__head {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  background: none;
  border: none;
  cursor: pointer;
  padding: 15px 17px;
  text-align: left;
  font: inherit;
}
.dg-case__head:hover {
  background: rgba(0, 113, 227, 0.035);
}
.dg-case__head:focus-visible {
  outline: 2px solid var(--dg-blue);
  outline-offset: -2px;
}
.dg-case__idx {
  flex: 0 0 auto;
  font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  font-weight: 700;
  color: var(--dg-blue);
  background: rgba(0, 113, 227, 0.1);
  border-radius: 7px;
  padding: 3px 7px;
}
.dg-case__symptom {
  flex: 1 1 auto;
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--dg-ink);
}
.dg-case__chev {
  flex: 0 0 auto;
  color: #86868b;
  transition: transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}
.dg-case__chev svg {
  width: 12px;
  height: 8px;
  display: block;
}
.dg-case.is-open .dg-case__chev {
  transform: rotate(180deg);
  color: var(--dg-blue);
}
.dg-case__body {
  padding: 4px 17px 17px;
  border-top: 1px solid rgba(0, 0, 0, 0.06);
}
.dg-case__row {
  display: flex;
  gap: 12px;
  padding-top: 13px;
}
.dg-case__k {
  flex: 0 0 42px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--dg-blue);
  padding-top: 2px;
}
.dg-case__row p {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.68;
  color: #424245;
}
.dg-case__v {
  flex: 1 1 auto;
  min-width: 0;
}

.dg-cmd {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 9px;
  background: var(--dg-console);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 10px;
  padding: 10px 12px;
}
.dg-cmd code {
  flex: 1 1 auto;
  min-width: 0;
  font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  color: #e8e8ed;
  white-space: pre-wrap;
  word-break: break-all;
}
.dg-copy {
  flex: 0 0 auto;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 7px;
  padding: 5px 10px;
  font-size: 11.5px;
  font-weight: 650;
  color: #f2f2f7;
  cursor: pointer;
  transition:
    background 0.18s ease,
    color 0.18s ease;
}
.dg-copy:hover {
  background: var(--dg-blue);
  border-color: var(--dg-blue);
}
.dg-copy:focus-visible {
  outline: 2px solid var(--dg-blue-hi);
  outline-offset: 2px;
}

.dg-tabs {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.dg-tab {
  border: 1px solid rgba(0, 0, 0, 0.12);
  background: #fff;
  border-radius: 999px;
  padding: 8px 17px;
  font-size: 13.5px;
  font-weight: 650;
  color: var(--dg-muted);
  cursor: pointer;
  transition: all 0.18s ease;
}
.dg-tab:hover {
  border-color: var(--dg-blue);
  color: var(--dg-blue);
}
.dg-tab.is-on {
  background: var(--dg-blue);
  border-color: var(--dg-blue);
  color: #fff;
}
.dg-tab:focus-visible {
  outline: 2px solid var(--dg-blue);
  outline-offset: 2px;
}

.dg-panel {
  background: #fff;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 16px;
  padding: 6px 18px 18px;
  max-height: 520px;
  overflow-y: auto;
}
.dg-cmdrow {
  padding: 15px 0;
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
}
.dg-cmdrow:last-child {
  border-bottom: none;
}
.dg-cmdrow__label {
  font-size: 13.5px;
  font-weight: 650;
  color: var(--dg-ink);
}
.dg-cmdrow__note {
  margin: 8px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--dg-muted);
}

/* 滚动条用本页配色，而非浏览器默认 */
.dg-panel::-webkit-scrollbar {
  width: 10px;
}
.dg-panel::-webkit-scrollbar-track {
  background: #f0f0f3;
  border-radius: 6px;
}
.dg-panel::-webkit-scrollbar-thumb {
  background: linear-gradient(180deg, var(--dg-blue-hi), var(--dg-blue));
  border-radius: 6px;
  border: 2px solid #f0f0f3;
}
.dg-panel::-webkit-scrollbar-thumb:hover {
  background: var(--dg-blue-hi);
}
.dg-panel {
  scrollbar-color: var(--dg-blue) #f0f0f3;
  scrollbar-width: thin;
}

/* ── 交互分诊 ── */
.dg-tri__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.dg-tri__top h2 {
  margin-bottom: 8px;
}
.dg-tri__reset {
  flex: 0 0 auto;
  border: 1px solid rgba(0, 0, 0, 0.14);
  background: #fff;
  border-radius: 999px;
  padding: 8px 16px;
  font-size: 13px;
  font-weight: 650;
  color: var(--dg-muted);
  cursor: pointer;
  transition: all 0.18s ease;
}
.dg-tri__reset:hover:not(:disabled) {
  border-color: var(--dg-blue);
  color: var(--dg-blue);
}
.dg-tri__reset:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.dg-tri__reset:focus-visible,
.dg-tri__back:focus-visible,
.dg-tri__crumb:focus-visible,
.dg-tri__opt:focus-visible {
  outline: 2px solid var(--dg-blue);
  outline-offset: 2px;
}

.dg-tri {
  background: #fff;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 18px;
  overflow: hidden;
  box-shadow: 0 16px 40px -30px rgba(0, 0, 0, 0.4);
}
.dg-tri__rail {
  padding: 14px 18px 0;
  background: linear-gradient(180deg, rgba(0, 113, 227, 0.05), transparent);
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
}
.dg-tri__steps {
  display: flex;
  gap: 7px;
  flex-wrap: wrap;
  padding-bottom: 12px;
}
.dg-tri__crumb {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid rgba(0, 0, 0, 0.1);
  background: #fff;
  border-radius: 999px;
  padding: 4px 11px 4px 5px;
  font: inherit;
  font-size: 12px;
  color: var(--dg-muted);
  cursor: pointer;
  transition: all 0.18s ease;
}
.dg-tri__crumb:hover {
  border-color: var(--dg-blue);
  color: var(--dg-blue);
}
.dg-tri__crumb.is-now {
  border-color: var(--dg-blue);
  background: rgba(0, 113, 227, 0.08);
  color: var(--dg-blue);
  cursor: default;
}
.dg-tri__crumb.is-end {
  border-color: rgba(36, 138, 61, 0.5);
  background: rgba(36, 138, 61, 0.1);
  color: var(--dg-ok);
  cursor: default;
}
.dg-tri__crumb-n {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.06);
  font-size: 10.5px;
  font-weight: 700;
}
.dg-tri__crumb.is-now .dg-tri__crumb-n {
  background: var(--dg-blue);
  color: #fff;
}
.dg-tri__crumb.is-end .dg-tri__crumb-n {
  background: var(--dg-ok);
  color: #fff;
}
.dg-tri__crumb-t {
  font-weight: 600;
}
.dg-tri__prog {
  height: 3px;
  background: rgba(0, 0, 0, 0.07);
  border-radius: 2px;
  overflow: hidden;
}
.dg-tri__prog-fill {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, var(--dg-blue-hi), var(--dg-ok));
  transition: width 0.45s cubic-bezier(0.16, 1, 0.3, 1);
}

.dg-tri__card,
.dg-tri__verdict {
  padding: 20px 18px;
}
.dg-tri__q {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 9px;
}
.dg-tri__qn {
  flex: 0 0 auto;
  font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  font-weight: 700;
  color: #fff;
  background: var(--dg-blue);
  border-radius: 6px;
  padding: 2px 7px;
}
.dg-tri__q h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.4;
}
.dg-tri__why {
  margin: 0 0 12px;
  font-size: 13.5px;
  line-height: 1.68;
  color: #424245;
}
.dg-tri__hint {
  margin: 9px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--dg-muted);
  padding-left: 10px;
  border-left: 2px solid rgba(0, 113, 227, 0.35);
}

.dg-tri__opts {
  display: grid;
  gap: 9px;
  margin-top: 16px;
}
.dg-tri__opt {
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-areas: 'l a' 'd a';
  gap: 2px 12px;
  align-items: center;
  text-align: left;
  border: 1px solid rgba(0, 0, 0, 0.12);
  background: #fff;
  border-radius: 12px;
  padding: 12px 14px;
  font: inherit;
  cursor: pointer;
  transition:
    border-color 0.18s ease,
    background 0.18s ease,
    transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}
.dg-tri__opt:hover {
  border-color: var(--dg-blue);
  background: rgba(0, 113, 227, 0.045);
  transform: translateX(3px);
}
.dg-tri__opt-l {
  grid-area: l;
  font-size: 14.5px;
  font-weight: 650;
  color: var(--dg-ink);
}
.dg-tri__opt-d {
  grid-area: d;
  font-size: 12.5px;
  color: var(--dg-muted);
}
.dg-tri__opt-a {
  grid-area: a;
  color: var(--dg-blue);
  opacity: 0.5;
  transition: opacity 0.18s ease;
}
.dg-tri__opt:hover .dg-tri__opt-a {
  opacity: 1;
}
.dg-tri__opt-a svg {
  width: 16px;
  height: 16px;
  display: block;
}

.dg-tri__back {
  margin-top: 15px;
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  color: var(--dg-blue);
  cursor: pointer;
}
.dg-tri__back:hover {
  text-decoration: underline;
}

.dg-tri__verdict.is-warn {
  background: linear-gradient(180deg, rgba(254, 188, 46, 0.09), transparent 70%);
}
.dg-tri__verdict.is-fail {
  background: linear-gradient(180deg, rgba(215, 0, 21, 0.07), transparent 70%);
}
.dg-tri__vhead {
  display: flex;
  align-items: center;
  gap: 11px;
  flex-wrap: wrap;
  margin-bottom: 11px;
}
.dg-tri__vtag {
  font-size: 11.5px;
  font-weight: 700;
  padding: 4px 11px;
  border-radius: 999px;
  background: rgba(254, 188, 46, 0.2);
  color: var(--dg-warn);
}
.dg-tri__verdict.is-fail .dg-tri__vtag {
  background: rgba(215, 0, 21, 0.13);
  color: var(--dg-fail);
}
.dg-tri__vhead h3 {
  margin: 0;
  font-size: 19px;
  font-weight: 700;
}
.dg-tri__vcause {
  margin: 0 0 14px;
  font-size: 13.5px;
  line-height: 1.7;
  color: #424245;
}
.dg-tri__vrow {
  display: flex;
  gap: 12px;
  padding-top: 12px;
  border-top: 1px solid rgba(0, 0, 0, 0.06);
}
.dg-tri__vk {
  flex: 0 0 42px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--dg-blue);
  padding-top: 2px;
}
.dg-tri__vrow p {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.68;
  color: #424245;
}
.dg-tri__vv {
  flex: 1 1 auto;
  min-width: 0;
}
.dg-tri__vv .dg-cmd:first-child {
  margin-top: 0;
}
.dg-tri__vfoot {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-top: 16px;
}
.dg-tri__vfoot .dg-tri__back {
  margin-top: 0;
}

@media (max-width: 640px) {
  .dg-tri__top {
    flex-direction: column;
  }
  .dg-tri__card,
  .dg-tri__verdict {
    padding: 16px 14px;
  }
  .dg-tri__rail {
    padding: 12px 14px 0;
  }
  .dg-tri__q h3 {
    font-size: 16.5px;
  }
  .dg-tri__vrow {
    flex-direction: column;
    gap: 5px;
  }
  .dg-tri__vk {
    flex: 0 0 auto;
  }

  .dg-hero {
    padding-top: 106px;
  }
  .dg-target {
    padding: 15px;
  }
  .dg-run {
    width: 100%;
    justify-content: center;
  }
  .dg-probes {
    padding: 4px 15px 12px;
  }
  .dg-probe {
    gap: 10px;
  }
  .dg-probe__ms {
    margin-left: 0;
  }
  .dg-verdict {
    flex-direction: column;
    gap: 8px;
    padding: 15px;
  }
  .dg-case__row {
    flex-direction: column;
    gap: 5px;
  }
  .dg-case__k {
    flex: 0 0 auto;
  }
  .dg-panel {
    padding: 4px 14px 14px;
    max-height: none;
  }
}
</style>
