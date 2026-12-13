<template>
  <div class="dg-page">
    <PublicNav active="diagnostics" />

    <section class="dg-hero">
      <p class="dg-hero__eyebrow">接入自检</p>
      <h1 class="dg-hero__title">先跑探测，再按症状定位。</h1>
      <p class="dg-hero__sub">
        本页从<strong>你的浏览器</strong>直接探测中转，四项检查全部真实发起请求。
        注意<strong>浏览器与客户端用的不是同一个信任源</strong>：浏览器认系统信任库，客户端认你指定的
        CA 文件。
        所以「HTTPS（仅浏览器侧）」不通过并不代表客户端接入失败。浏览器能通、客户端却报错时，按下面的分诊逐条判定。
      </p>
    </section>

    <section class="dg-body">
      <!-- 控制台 -->
      <div class="dg-console">
        <div class="dg-console__bar">
          <span class="dg-dot dg-dot--r" />
          <span class="dg-dot dg-dot--y" />
          <span class="dg-dot dg-dot--g" />
          <span class="dg-console__title">relay probe</span>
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

      <!-- 交互分诊 -->
      <div class="dg-section">
        <div class="dg-tri__top">
          <div>
            <h2>交互分诊 · connect: bad file descriptor</h2>
            <p class="dg-section__sub">
              这个报错有五类成因，<strong>其中一类在服务端，接口显示 en0 并不代表排除本机</strong
              >。按顺序回答，每步都给了用来回答它的命令； 走到末端会给出成因、处置与要收集的证据。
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

      <!-- 症状定位 -->
      <div class="dg-section">
        <h2>症状 → 判定 → 处置</h2>
        <p class="dg-section__sub">
          客户端报错但本页探测全绿时，问题一定在本机。按下表逐条对照，每条都给了可执行的判定方式。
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

      <!-- 分平台命令 -->
      <div class="dg-section">
        <h2>本机判定命令</h2>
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
          <div v-for="(row, i) in currentCommands" :key="i" class="dg-cmdrow">
            <div class="dg-cmdrow__label">{{ row.label }}</div>
            <div class="dg-cmd">
              <code>{{ row.cmd }}</code>
              <button class="dg-copy" type="button" @click="copy(row.cmd, `p${i}`)">
                {{ copied === `p${i}` ? '已复制' : '复制' }}
              </button>
            </div>
            <p class="dg-cmdrow__note">{{ row.note }}</p>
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
const pageScheme = computed(() => window.location.protocol.replace(':', '').toUpperCase())
const running = ref(false)
const hasRun = ref(false)
const openCase = ref('ebadf')
const copied = ref('')
const plat = ref('macos')
let controllers = []
let copyTimer = null

const mk = (key, name, path, pending) => ({
  key,
  name,
  path,
  url: '',
  state: 'idle',
  ms: null,
  read: '',
  fix: '',
  pending
})

const probes = ref([
  mk('health', '服务可达', '/health', '尚未探测。返回 200 表示中转进程活着。'),
  mk(
    'tls',
    'HTTPS（仅浏览器侧）',
    '/health',
    '尚未探测。用 https 再取一次。注意：本项只反映浏览器的系统信任库，不代表客户端能否接入。'
  ),
  mk('ca', '根证书信息', '/web/https/ca-info', '尚未探测。读取公开根证书元数据与指纹。'),
  mk(
    'models',
    '模型端点存在',
    '/gemini/v1beta/models',
    '尚未探测。不带密钥应返回 401，证明路由存在。'
  )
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

const probe = async (p, url, judge) => {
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
    const resp = await fetch(url, { signal: ac.signal, cache: 'no-store' })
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
      p.fix = '先确认地址与端口，再看下方「连接超时」一条。'
    } else if (p.key === 'tls') {
      // 普通 fetch 失败有两种可能：TLS/信任失败，或响应跨源不可读。
      // 用 no-cors 再探一次：能拿到 opaque 响应说明握手与信任都没问题，只是内容读不到。
      let opaqueOk = false
      try {
        const ac2 = new AbortController()
        controllers.push(ac2)
        const t2 = setTimeout(() => ac2.abort(), 6000)
        await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: ac2.signal })
        clearTimeout(t2)
        opaqueOk = true
      } catch {
        opaqueOk = false
      }
      if (opaqueOk) {
        p.state = 'warn'
        p.read = 'TLS 握手与证书信任均正常，但响应跨源不可读，无法核对状态码。'
        p.fix = '这不影响客户端接入。要确认状态码请用下方 curl 命令。'
      } else {
        p.state = 'info'
        p.read =
          '浏览器不信任该私有根证书——这是预期的。浏览器只认系统信任库，而客户端是用 CA 文件单独指定的，两者不是同一个信任源。'
        p.fix =
          '客户端能正常用就无需处理。要确认客户端侧，用 curl --cacert ca.crt 复核；只有希望浏览器也直接打开 https 管理页时，才需要把 ca.crt 导入系统信任库。'
      }
    } else {
      p.state = 'fail'
      p.read = `浏览器未能完成请求（${e.message || 'network error'}）。`
      p.fix = '若本页是 https 而目标是 http，浏览器会按混合内容直接拦截，这不代表服务不可用。'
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
  const host = target.value
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
  const httpBase = `http://${host}`
  const httpsBase = `https://${host}`
  const mixed = window.location.protocol === 'https:'

  const list = probes.value
  list.forEach((p) => {
    p.state = 'idle'
    p.ms = null
    p.read = ''
    p.fix = ''
    p.url = ''
  })

  await probe(list[0], `${httpBase}/health`, (resp, body, p) => {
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
    list[0].fix = '改用 http 打开本页再跑，或直接看下一项 https 探测。'
  }

  await probe(list[1], `${httpsBase}/health`, (resp, _b, p) => {
    if (resp.ok) {
      p.state = 'ok'
      p.read = '200 · TLS 握手成功且证书被本机信任。'
    } else {
      p.state = 'warn'
      p.read = `TLS 通了但返回 HTTP ${resp.status}。`
      p.fix = '握手正常说明证书没问题，状态码异常属服务端问题。'
    }
  })

  await probe(list[2], `${window.location.origin}/web/https/ca-info`, (resp, body, p) => {
    if (resp.ok && body && body.enabled) {
      p.state = 'ok'
      p.read = `根证书有效 · 剩余 ${body.daysRemaining} 天 · 指纹 ${String(body.fingerprintSha256).slice(0, 23)}…`
    } else if (resp.ok && body && body.enabled === false) {
      p.state = 'warn'
      p.read = '中转未启用 HTTPS，没有根证书可取。'
      p.fix = '以 http 接入的客户端不需要证书。'
    } else {
      p.state = 'fail'
      p.read = `HTTP ${resp.status}`
      p.fix = '公开证书端点异常，联系中转维护者。'
    }
  })

  await probe(list[3], `${window.location.origin}/gemini/v1beta/models`, (resp, _b, p) => {
    if (resp.status === 401 || resp.status === 403) {
      p.state = 'ok'
      p.read = `${resp.status} · 路由存在且鉴权生效（未带密钥，预期如此）。`
    } else if (resp.ok) {
      p.state = 'warn'
      p.read = '200 · 端点竟未要求鉴权，请提醒维护者核查。'
    } else if (resp.status === 404) {
      p.state = 'fail'
      p.read = '404 · 该路径不存在。'
      p.fix = '确认客户端 base URL 末尾是否多写了 /v1beta 或斜杠。'
    } else {
      p.state = 'warn'
      p.read = `HTTP ${resp.status}`
    }
  })

  running.value = false
}

const verdict = computed(() => {
  const l = probes.value
  if (!hasRun.value) {
    return {
      level: 'idle',
      tag: '待开始',
      text: '填好目标地址后点「开始自检」，四项检查会依次真实发起。'
    }
  }
  if (running.value) {
    return { level: 'idle', tag: '进行中', text: '正在依次探测，每项最长等待 8 秒。' }
  }
  const tlsOk = l[1].state === 'ok'
  const tlsBrowserOnly = l[1].state === 'info'
  const httpOk = l[0].state === 'ok' || l[0].state === 'warn'
  const caOk = l[2].state === 'ok'
  const modelsOk = l[3].state === 'ok'

  // 服务可达 + 根证书可取 + 模型路由在，就说明接入链路是好的。
  // 浏览器不信任私有 CA 属预期，不能据此判定客户端接入失败。
  if (httpOk && caOk && modelsOk) {
    return {
      level: 'ok',
      tag: '链路正常',
      text: tlsBrowserOnly
        ? '服务可达、根证书可取、模型路由正常——接入链路没有问题。第二项显示浏览器不信任该私有 CA 是预期的：客户端用 CA 文件单独指定信任，与浏览器的系统信任库无关。若客户端仍报错，按下面第 01 条走分诊。'
        : '服务可达、HTTPS 与证书信任、根证书、模型路由全部正常。若客户端仍报错，按下面第 01 条走分诊。'
    }
  }
  if (httpOk && !caOk) {
    return {
      level: 'warn',
      tag: '取不到根证书',
      text: '服务可达但公开证书端点异常。客户端需要 ca.crt 才能走 https，先解决这一项。'
    }
  }
  if (httpOk && !modelsOk) {
    return {
      level: 'warn',
      tag: '模型路由异常',
      text: '服务可达但模型端点不符合预期，核对客户端 base URL 的版本段与末尾斜杠。'
    }
  }
  if (!httpOk && !tlsOk) {
    return {
      level: 'fail',
      tag: '目标不可达',
      text: '两种协议都取不到。先核对地址端口与本机网络，再看「连接超时」一条。'
    }
  }
  return { level: 'warn', tag: '部分异常', text: '有检查项未通过，展开对应项看处置建议。' }
})

// ── 交互分诊：EBADF 的五类成因，含服务端一类；接口是 en0 不能排除任何一类 ──
const triNodes = {
  n1: {
    short: 'curl 对照',
    q: '同一目标用 curl 能取到 200 吗？',
    why: '先把「系统级不可达」和「只有这个客户端不行」分开。curl 能通就说明网络与端口没问题，故障只发生在该进程上。',
    cmds: ['curl -s -o /dev/null -w "%{http_code}\\n" http://43.110.32.63:28088/health'],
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
      "node -e \"const n=require('net');const s=n.connect({host:'43.110.32.63',port:28088,family:4},()=>setTimeout(()=>s.write('GET /health HTTP/1.1\\r\\nHost: h\\r\\nConnection: close\\r\\n\\r\\n'),12000));let b='';s.on('data',d=>{b+=d;if(b.startsWith('HTTP')){console.log(b.split('\\r\\n')[0]);s.destroy()}});s.on('close',()=>{if(!b)console.log('CLOSED_NO_RESPONSE')});s.on('error',e=>console.log('ERR',e.code))\""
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
    cmds: ['route get 43.110.32.63 | grep -E "interface|gateway"'],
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
}

const triResults = {
  serveridle: {
    tone: 'fail',
    tag: '服务端问题',
    title: '服务端提前关闭了空闲连接',
    cause:
      '中转在同端口做 http/https 协议分流时，会给「还没发出首字节」的连接设等待上限。上限过短时，客户端连接池预建并空闲持有的连接会被服务端 destroy，客户端下次取用拿到的是已失效的描述符，于是报 connect/write 阶段的 bad file descriptor。本机配置没有任何问题。',
    fix: '升级中转版本：首字节等待上限已放宽到 60 秒，超时关闭时会打日志（旧版本静默 destroy，日志里查不到）；分流用的两个下游 server 也补了 error / clientError 兜底，避免未捕获错误掀翻进程。升级后重启服务即可。',
    cmds: [
      'curl -s -o /dev/null -w "%{http_code}\\n" http://43.110.32.63:28088/health',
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
    cmds: ['nc -vz 43.110.32.63 28088', 'curl -sv -m 10 http://43.110.32.63:28088/health'],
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
      'route get 43.110.32.63 | grep -E "interface|gateway"',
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
}

const triCurrent = ref('n1')
const triPath = ref([])
const triResultId = ref('')
const triNode = computed(() => triNodes[triCurrent.value])
const triDone = computed(() => !!triResultId.value)
const triResult = computed(() => triResults[triResultId.value] || { cmds: [] })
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
  const target = triPath.value[i]
  triPath.value = triPath.value.slice(0, i)
  triCurrent.value = target.nodeId
  triResultId.value = ''
}
const triReset = () => {
  triPath.value = []
  triCurrent.value = 'n1'
  triResultId.value = ''
}

const cases = [
  {
    id: 'ebadf',
    symptom: '客户端反复报 connect: bad file descriptor，浏览器 / curl 却正常',
    cause:
      '这是 TCP 建连阶段就失败，还没到 TLS 和鉴权，所以与证书、密钥、地址写法都无关。curl 能通说明系统网络可达，问题只发生在该客户端进程上。已知有五类成因，其中一类在服务端：中转提前关闭空闲连接、隧道接管路由、网络过滤类系统扩展拦截该进程、进程文件描述符耗尽、二进制与本机环境不兼容。接口显示 en0 既不能排除本机几类，也不能排除服务端那一类。',
    judge:
      '不要只看接口就下结论。用上方「交互分诊」按顺序走：先确认 curl 能通，再用空闲 12 秒探测排掉服务端提前关闭，然后才看接口归属、系统扩展与 fd 上限，最后换网络/换机二分。',
    cmd: 'route get 43.110.32.63 | grep interface',
    fix: '按分诊结论处置：服务端提前关闭 → 升级中转；隧道接管 → VPN 侧为该应用加白；系统扩展拦截 → 在其控制台为该进程放行；fd 耗尽 → 提高上限；仍无解 → 收集 codesign 与系统版本报给维护者。换成 IPv4-mapped IPv6 写法无效，运行时会归一回 IPv4；也不要自行改路由绕过隧道。'
  },
  {
    id: 'x509',
    symptom: '报 x509: SAN iPAddress contains IPv4-mapped IPv6 address',
    cause:
      '中转证书把 ::ffff:a.b.c.d 形式的地址写进了 SAN。Go 的 crypto/x509 会整张证书拒绝，握手都开始不了。这是服务端证书生成问题，与本机无关。',
    judge: '看证书 SAN 里有没有 mapped 形式的地址。',
    cmd: 'openssl x509 -in ca.crt -noout -ext subjectAltName',
    fix: '升级到已修复的中转版本，删掉 data/certs/server.* 后重启重签（根 CA 不变，客户端无需重新取证书）。'
  },
  {
    id: 'untrusted',
    symptom: '报 certificate is not standards compliant / unknown authority / 证书不受信任',
    cause: '本机没有把中转的私有根证书作为信任锚。私有 CA 不在系统预置列表里，必须显式提供。',
    judge: '用 curl 带 --cacert 取一次；能通就说明只是信任配置缺失，不是服务故障。',
    cmd: 'curl --cacert ca.crt https://43.110.32.63:28088/health',
    fix: '优先用客户端自带的 CA 参数只给这一个应用指定（如 AGY_LLM_GATEWAY_CA_CERT、NODE_EXTRA_CA_CERTS、REQUESTS_CA_BUNDLE），影响面最小；确有需要再导入系统信任库。'
  },
  {
    id: 'e401',
    symptom: '报 401 Invalid API key / API key not found',
    cause:
      '密钥格式或归属不对。中继密钥带固定前缀，少了前缀会报格式错误；格式对但查不到，说明这把密钥不属于当前这台中转。',
    judge: '区分两种文案：format 类是前缀/空格问题，not found 类是密钥与环境不匹配。',
    cmd: 'curl -i https://43.110.32.63:28088/gemini/v1beta/models -H "x-goog-api-key: 你的密钥"',
    fix: '核对密钥前缀完整、无多余空格引号，并确认是从这台中转的管理页取的密钥。跨环境（开发/生产）的密钥不通用。'
  },
  {
    id: 'e404',
    symptom: '报 404 Route … not found，或模型名里出现被截断的怪字符串',
    cause:
      'base URL 拼接错了（多写 /v1beta、末尾多斜杠），或在 zsh 里用了未加花括号的变量，$: 被当成修饰符吃掉了一段路径。',
    judge: '把最终 URL 打印出来核对，尤其含变量拼接时。',
    cmd: 'echo "$BASE/gemini/v1beta/models/${MODEL}:generateContent"',
    fix: 'base URL 只到协议+主机+端口+协议前缀为止，版本段由客户端自己拼；shell 变量一律写 ${VAR} 而不是 $VAR 紧接冒号。'
  },
  {
    id: 'timeout',
    symptom: '连接超时 / i/o timeout，没有任何 HTTP 状态码',
    cause: '目标端口未放行、服务未监听，或中间网络把该端口丢弃。与证书、密钥都无关。',
    judge: '先测 TCP 连通性，再看服务健康。',
    cmd: 'nc -vz 43.110.32.63 28088',
    fix: 'TCP 不通就找网络/安全组侧放行；TCP 通但 HTTP 无响应，找中转维护者查进程与监听。'
  },
  {
    id: 'tier',
    symptom: '切换思考档位没有区别，或轻量任务跑了重模型',
    cause:
      '档位载体在不同协议下不一样：genai 走 generationConfig.thinkingConfig.thinkingLevel（大写），openai 走 reasoning_effort（小写）且模型名带后缀。中转若不消费该字段，档位就会塌成一档。',
    judge: '抓一次上行报文，看档位字段是否存在、中转回给上游的模型名是否随档位变化。',
    cmd: '',
    fix: '中转侧按档位映射到对应变体；客户端侧显式绑定各档位模型，避免自动分档把轻量任务压到重模型上。'
  }
]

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

const platforms = [
  { key: 'macos', label: 'macOS' },
  { key: 'windows', label: 'Windows' },
  { key: 'linux', label: 'Linux' }
]

const commands = {
  macos: [
    {
      label: '目标走哪个接口',
      cmd: 'route get 43.110.32.63 | grep -E "interface|gateway"',
      note: 'utun* → 隧道接管，Go 类客户端易报 EBADF；en0 → 直连正常。'
    },
    {
      label: 'TCP 是否可达',
      cmd: 'nc -vz 43.110.32.63 28088',
      note: 'succeeded 说明端口通，问题在更上层。'
    },
    {
      label: 'HTTP 健康',
      cmd: 'curl -s -o /dev/null -w "%{http_code}\\n" http://43.110.32.63:28088/health',
      note: '200 即服务在线。'
    },
    {
      label: 'HTTPS + 指定根证书',
      cmd: 'curl -s -o /dev/null -w "%{http_code}\\n" --cacert ~/.antigravity-relay/relay-ca.crt https://43.110.32.63:28088/health',
      note: '带 CA 能通、不带不通 → 只是信任配置缺失。'
    },
    {
      label: '证书 SAN 与指纹',
      cmd: 'openssl x509 -in ca.crt -noout -subject -dates -fingerprint -sha256',
      note: 'SAN 不得含 ::ffff: 形式；指纹与证书页比对。'
    },
    {
      label: '网络过滤类系统扩展',
      cmd: 'systemextensionsctl list',
      note: '有 activated enabled 的内容过滤/网络扩展时，它可能按进程拦截，路由是 en0 也照样拦。'
    },
    {
      label: '文件描述符上限',
      cmd: 'ulimit -n; launchctl limit maxfiles',
      note: '低于 4096 先抬高再试；GUI 启动的应用继承 launchd 上限，与终端不同。'
    },
    {
      label: '系统版本与二进制签名',
      cmd: 'sw_vers; codesign -d --entitlements - /path/to/客户端二进制 2>&1 | head -30',
      note: '前面都排除后仍复现，把这两项输出交给客户端维护者。'
    },
    {
      label: '握手链里有几张证书',
      cmd: 'echo | openssl s_client -connect 43.110.32.63:28088 -showcerts 2>/dev/null | grep -c "BEGIN CERTIFICATE"',
      note: '通常为 2（服务器证书 + 根 CA），说明根证书本就公开可得。'
    }
  ],
  windows: [
    {
      label: '目标走哪个接口',
      cmd: 'Find-NetRoute -RemoteIPAddress 43.110.32.63 | Select-Object -First 1 InterfaceAlias,IPAddress',
      note: 'InterfaceAlias 是 VPN/TAP 适配器时，等同 macOS 的 utun 情形。'
    },
    {
      label: 'TCP 是否可达',
      cmd: 'Test-NetConnection 43.110.32.63 -Port 28088',
      note: 'TcpTestSucceeded 为 True 说明端口通。'
    },
    {
      label: 'HTTP 健康',
      cmd: '(Invoke-WebRequest http://43.110.32.63:28088/health -UseBasicParsing).StatusCode',
      note: '200 即服务在线。'
    },
    {
      label: '证书 SAN',
      cmd: 'certutil -dump ca.crt | Select-String -Pattern "DNS|IP Address|NotAfter"',
      note: '检查是否含 IPv4-mapped IPv6 形式。'
    },
    {
      label: '路由表',
      cmd: 'Get-NetRoute -AddressFamily IPv4 | Where-Object { $_.DestinationPrefix -like "43.*" }',
      note: '看该网段被哪条路由、哪个适配器接管。'
    }
  ],
  linux: [
    {
      label: '目标走哪个接口',
      cmd: 'ip route get 43.110.32.63',
      note: 'dev tun0 / tailscale0 等即隧道接管；dev eth0 / ens* 为直连。'
    },
    {
      label: 'TCP 是否可达',
      cmd: 'nc -vz 43.110.32.63 28088',
      note: 'succeeded 说明端口通。'
    },
    {
      label: 'HTTP 健康',
      cmd: 'curl -s -o /dev/null -w "%{http_code}\\n" http://43.110.32.63:28088/health',
      note: '200 即服务在线。'
    },
    {
      label: 'HTTPS + 指定根证书',
      cmd: 'curl -s -o /dev/null -w "%{http_code}\\n" --cacert ./ca.crt https://43.110.32.63:28088/health',
      note: '带 CA 能通、不带不通 → 信任配置缺失。'
    },
    {
      label: '证书 SAN 与指纹',
      cmd: 'openssl x509 -in ca.crt -noout -subject -dates -fingerprint -sha256',
      note: 'SAN 不得含 ::ffff: 形式。'
    }
  ]
}
const currentCommands = computed(() => commands[plat.value])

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
