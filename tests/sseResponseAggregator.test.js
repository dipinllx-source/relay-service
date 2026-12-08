/**
 * 非流式客户端 ⇄ 强制流式上游 的 SSE 聚合器单元测试。
 * 缺陷背景：Codex 内部端点拒绝 stream:false（400 "Stream must be set to true"），
 * 中转需上游强制流式并把 SSE 聚合回单个 JSON 响应。
 */
const { installNonStreamSseAggregator } = require('../src/utils/sseResponseAggregator')
const http = require('http')
const express = require('express')

function fakeRes() {
  const res = { statusCode: 200, jsonBody: null, ended: false, written: [] }
  res.write = (chunk) => {
    res.written.push(String(chunk))
    return true
  }
  res.end = (chunk) => {
    res.ended = true
    if (chunk) {
      res.written.push(String(chunk))
    }
    return res
  }
  res.json = (body) => {
    res.jsonBody = body
    res.ended = true
    return res
  }
  return res
}

const sse = (obj) => `data: ${JSON.stringify(obj)}\n\n`
const completedResponse = { id: 'resp_1', object: 'response', status: 'completed', output: [] }

describe('installNonStreamSseAggregator', () => {
  it('Codex response.completed → 一次性 json 返回 response 对象，SSE 不外泄', () => {
    const res = fakeRes()
    installNonStreamSseAggregator(res)
    res.write(sse({ type: 'response.created', response: { id: 'resp_1' } }))
    res.write(sse({ type: 'response.output_text.delta', delta: 'hi' }))
    res.write(sse({ type: 'response.completed', response: completedResponse }))
    res.write('data: [DONE]\n\n')
    res.end()
    expect(res.statusCode).toBe(200)
    expect(res.jsonBody).toEqual(completedResponse)
    expect(res.written).toEqual([])
  })

  it('api.openai.com 形态：object=response 且终态 status → 直接返回该对象', () => {
    const res = fakeRes()
    installNonStreamSseAggregator(res)
    res.write(sse({ object: 'response', status: 'in_progress', id: 'resp_2' }))
    res.write(sse({ object: 'response', status: 'completed', id: 'resp_2', output: [] }))
    res.end()
    expect(res.statusCode).toBe(200)
    expect(res.jsonBody.id).toBe('resp_2')
  })

  it('incomplete 终态也返回 response 对象（保留 incomplete 状态）', () => {
    const res = fakeRes()
    installNonStreamSseAggregator(res)
    const incomplete = { ...completedResponse, status: 'incomplete' }
    res.write(sse({ type: 'response.incomplete', response: incomplete }))
    res.end()
    expect(res.statusCode).toBe(200)
    expect(res.jsonBody.status).toBe('incomplete')
  })

  it('错误事件 → 502 透传错误体', () => {
    const res = fakeRes()
    installNonStreamSseAggregator(res)
    const err = { error: { message: 'boom', type: 'server_error' } }
    res.write(sse(err))
    res.end()
    expect(res.statusCode).toBe(502)
    expect(res.jsonBody).toEqual(err)
  })

  it('response.failed → 502', () => {
    const res = fakeRes()
    installNonStreamSseAggregator(res)
    res.write(sse({ type: 'response.failed', error: { message: 'failed' } }))
    res.end()
    expect(res.statusCode).toBe(502)
    expect(res.jsonBody).toEqual({ message: 'failed' })
  })

  it('无终态事件 → 明确 502 stream_incomplete，而不是空响应', () => {
    const res = fakeRes()
    installNonStreamSseAggregator(res)
    res.write(sse({ type: 'response.output_text.delta', delta: 'hi' }))
    res.end()
    expect(res.statusCode).toBe(502)
    expect(res.jsonBody.error.code).toBe('stream_incomplete')
  })

  it('上游 >=400 时原样透传，不聚合', () => {
    const res = fakeRes()
    installNonStreamSseAggregator(res)
    res.statusCode = 400
    res.write('{"detail":"Stream must be set to true"}')
    res.end()
    expect(res.jsonBody).toBeNull()
    expect(res.written.join('')).toContain('Stream must be set to true')
  })

  it('终态事件跨 chunk 拆分仍能捕获', () => {
    const res = fakeRes()
    installNonStreamSseAggregator(res)
    const payload = sse({ type: 'response.completed', response: completedResponse })
    res.write(payload.slice(0, 20))
    res.write(payload.slice(20))
    res.end()
    expect(res.statusCode).toBe(200)
    expect(res.jsonBody).toEqual(completedResponse)
  })

  it('end(chunk) 携带最后一块数据也能捕获', () => {
    const res = fakeRes()
    installNonStreamSseAggregator(res)
    res.end(sse({ type: 'response.completed', response: completedResponse }))
    expect(res.statusCode).toBe(200)
    expect(res.jsonBody).toEqual(completedResponse)
  })

  it('与 unified 的 res.json 拦截器叠加：聚合结果再被转成 chat 形状', () => {
    const res = fakeRes()
    const expressJson = res.json.bind(res)
    res.json = (data) => {
      if (data && data.object === 'response') {
        return expressJson({ object: 'chat.completion', convertedFrom: data.id })
      }
      return expressJson(data)
    }
    installNonStreamSseAggregator(res)
    res.write(sse({ type: 'response.completed', response: completedResponse }))
    res.end()
    expect(res.jsonBody).toEqual({ object: 'chat.completion', convertedFrom: 'resp_1' })
  })

  it('express 语义 res.json 内部回调 res.end 时不重入递归', () => {
    const res = { statusCode: 200, jsonBody: null, ended: false, written: [], endCalls: 0 }
    res.write = (chunk) => {
      res.written.push(String(chunk))
      return true
    }
    res.end = (chunk) => {
      res.endCalls += 1
      res.ended = true
      if (chunk) {
        res.written.push(String(chunk))
      }
      return res
    }
    // express res.json 会设置 body 后再调 this.end(...)
    res.json = (body) => {
      res.jsonBody = body
      return res.end(JSON.stringify(body))
    }
    installNonStreamSseAggregator(res)
    res.write(sse({ type: 'response.completed', response: completedResponse }))
    res.end()
    expect(res.jsonBody).toEqual(completedResponse)
    expect(res.endCalls).toBe(1)
    expect(res.statusCode).toBe(200)
  })
})

// 真实 express + HTTP：复现 openaiRoutes 强制流式路径（先设 SSE 头并 flushHeaders，再聚合回 JSON）。
// 旧实现在这里 res.end 抛 ERR_HTTP_HEADERS_SENT，且发生在 stream 'end' 的 async 回调里，
// 会变成 unhandledRejection 触发进程 shutdown。
describe('installNonStreamSseAggregator（真实 express 响应头）', () => {
  const thrown = []

  const startServer = (handler) =>
    new Promise((resolve) => {
      const app = express()
      app.post('/t', (req, res) => {
        try {
          handler(req, res)
        } catch (error) {
          thrown.push(error)
          res.destroy()
        }
      })
      const server = app.listen(0, '127.0.0.1', () => resolve(server))
    })

  const post = (server) =>
    new Promise((resolve, reject) => {
      const { port } = server.address()
      const req = http.request({ host: '127.0.0.1', port, path: '/t', method: 'POST' }, (res) => {
        let body = ''
        res.on('data', (c) => (body += c))
        res.on('end', () =>
          resolve({ status: res.statusCode, type: res.headers['content-type'] || '', body })
        )
      })
      req.on('error', reject)
      req.end()
    })

  const writeSseHeaders = (res) => {
    res.status(200)
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('X-Accel-Buffering', 'no')
  }

  let server
  beforeEach(() => {
    thrown.length = 0
  })
  afterEach(
    () =>
      new Promise((resolve) => {
        if (server) {
          server.close(() => resolve())
        } else {
          resolve()
        }
      })
  )

  it('调用方设了 SSE 头并 flushHeaders：仍返回 200 application/json，不抛异常', async () => {
    server = await startServer((req, res) => {
      installNonStreamSseAggregator(res)
      writeSseHeaders(res)
      res.flushHeaders()
      res.write(sse({ type: 'response.created', response: { id: 'resp_1' } }))
      res.write(sse({ type: 'response.completed', response: completedResponse }))
      res.end()
    })
    const result = await post(server)
    expect(thrown).toEqual([])
    expect(result.status).toBe(200)
    expect(result.type).toMatch(/application\/json/)
    expect(JSON.parse(result.body)).toEqual(completedResponse)
  })

  it('无终态事件：502 application/json，不抛异常', async () => {
    server = await startServer((req, res) => {
      installNonStreamSseAggregator(res)
      writeSseHeaders(res)
      res.flushHeaders()
      res.write(sse({ type: 'response.created', response: { id: 'resp_1' } }))
      res.end()
    })
    const result = await post(server)
    expect(thrown).toEqual([])
    expect(result.status).toBe(502)
    expect(result.type).toMatch(/application\/json/)
    expect(JSON.parse(result.body).error.code).toBe('stream_incomplete')
  })

  it('响应头已被提前发出（writeHead）：不抛异常，正文仍是完整 JSON', async () => {
    server = await startServer((req, res) => {
      installNonStreamSseAggregator(res)
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(sse({ type: 'response.completed', response: completedResponse }))
      res.end()
    })
    const result = await post(server)
    expect(thrown).toEqual([])
    expect(result.status).toBe(200)
    expect(JSON.parse(result.body)).toEqual(completedResponse)
  })
})
