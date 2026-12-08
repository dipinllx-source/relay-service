/**
 * 非流式客户端 ⇄ 强制流式上游 的 SSE 聚合器。
 *
 * 背景：Codex 内部端点（/backend-api/codex/responses）强制 stream=true，
 * stream:false 会直接 400 {"detail":"Stream must be set to true"}。
 * 非 Codex 客户端（PI-Desktop / curl / unified chat 入口）要非流式时，
 * 上游强制流式，这里吞掉 SSE 分片、捕获终态 response 对象，流结束时一次性 res.json 返回。
 *
 * 兼容两种上游终态形态：
 *  - Codex backend：{ type: 'response.completed', response: {...} }
 *  - api.openai.com：{ object: 'response', status: 'completed' | 'incomplete', ... }
 * 错误事件 / 上游 >=400 状态原样透传；无终态事件时返回明确 502，而不是空响应。
 *
 * 响应头约束：聚合结果是 JSON，下游不能提前收到 SSE 头。
 *  - 聚合期间 flushHeaders 为空操作（调用方沿用流式路径时也不会把头提前发出）；
 *  - 返回前移除调用方设置的 text/event-stream Content-Type，由 res.json 重新设置；
 *  - 万一头已发出（无法再改状态码与类型），只把 JSON 作为正文写出。
 * res.end 在任何情况下都不向外抛异常：调用方常在 stream 'end' 的 async 回调里调用它，
 * 抛出会变成 unhandledRejection，而 app.js 对 unhandledRejection 的处理是 shutdown 整个进程。
 */
const logger = require('./logger')

const SSE_ONLY_HEADERS = ['X-Accel-Buffering']

function installNonStreamSseAggregator(res) {
  const originalWrite = res.write.bind(res)
  const originalEnd = res.end.bind(res)
  const originalJson = res.json.bind(res)
  const originalFlushHeaders =
    typeof res.flushHeaders === 'function' ? res.flushHeaders.bind(res) : null

  let buffer = ''
  let finalResponse = null
  let errorPayload = null
  // express res.json 内部会再调 res.end，必须防重入，否则 json→end→json 无限递归
  let finished = false

  const consume = (text) => {
    buffer += text.replace(/\r\n/g, '\n')
    let idx
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const event = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 2)
      for (const line of event.split('\n')) {
        if (!line.startsWith('data: ')) {
          continue
        }
        const jsonStr = line.slice(6).trim()
        if (!jsonStr || jsonStr === '[DONE]') {
          continue
        }
        try {
          const ev = JSON.parse(jsonStr)
          if (ev?.type === 'response.failed') {
            errorPayload = ev.error || ev
          } else if (ev?.error) {
            errorPayload = ev
          } else if (ev?.type === 'response.completed' && ev.response) {
            finalResponse = ev.response
          } else if (ev?.type === 'response.incomplete' && ev.response) {
            finalResponse = ev.response
          } else if (
            ev?.object === 'response' &&
            ev.status &&
            ev.status !== 'in_progress' &&
            ev.status !== 'queued'
          ) {
            finalResponse = ev
          }
        } catch (e) {
          // 忽略非 JSON 分片（心跳 / 注释行等）
        }
      }
    }
  }

  // 去掉调用方按流式路径设置的 SSE 专用头，让 res.json 设置 application/json
  const stripSseHeaders = () => {
    if (typeof res.getHeader !== 'function' || typeof res.removeHeader !== 'function') {
      return
    }
    const contentType = String(res.getHeader('Content-Type') || '')
    if (/text\/event-stream/i.test(contentType)) {
      res.removeHeader('Content-Type')
    }
    for (const name of SSE_ONLY_HEADERS) {
      res.removeHeader(name)
    }
  }

  const sendJson = (status, payload) => {
    try {
      if (!res.headersSent) {
        res.statusCode = status
        stripSseHeaders()
        return originalJson(payload)
      }
      // 防御：头已发出时无法再改状态码 / Content-Type，只能把 JSON 作为正文写出
      logger.warn(
        '⚠️ Aggregated non-stream response: headers already sent, writing JSON body as-is'
      )
      return originalEnd(JSON.stringify(payload))
    } catch (error) {
      logger.error('❌ Aggregated non-stream response: failed to send JSON body', error)
      try {
        return originalEnd()
      } catch (_) {
        return res
      }
    }
  }

  res.flushHeaders = function () {
    // 聚合期间不提前发头；聚合结束后（如 >=400 透传路径）恢复原行为
    if (finished && originalFlushHeaders) {
      return originalFlushHeaders()
    }
    return undefined
  }

  res.write = function (chunk, encoding, callback) {
    if (finished || res.statusCode >= 400) {
      return originalWrite(chunk, encoding, callback)
    }
    consume(typeof chunk === 'string' ? chunk : chunk.toString())
    if (typeof callback === 'function') {
      callback()
    }
    return true
  }

  res.end = function (chunk, encoding, callback) {
    if (finished) {
      return originalEnd(chunk, encoding, callback)
    }
    if (res.statusCode >= 400) {
      finished = true
      return originalEnd(chunk, encoding, callback)
    }
    if (chunk && typeof chunk !== 'function') {
      consume(typeof chunk === 'string' ? chunk : chunk.toString())
    }
    if (buffer.trim()) {
      consume('\n\n')
    }

    finished = true
    if (errorPayload) {
      logger.warn('⚠️ Aggregated non-stream response: upstream error event passed through')
      return sendJson(502, errorPayload)
    }
    if (finalResponse) {
      return sendJson(200, finalResponse)
    }
    logger.warn('⚠️ Aggregated non-stream response: upstream stream ended without terminal event')
    return sendJson(502, {
      error: {
        message: 'Upstream stream ended without a completed response',
        type: 'api_error',
        code: 'stream_incomplete'
      }
    })
  }

  return res
}

module.exports = { installNonStreamSseAggregator }
