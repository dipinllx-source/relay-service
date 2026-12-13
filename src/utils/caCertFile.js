const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { resolveHttpsSettings } = require('./httpsSettings')
const logger = require('./logger')

// ca.crt 是公钥证书，TLS 握手本身就会把它送给任何客户端，因此免认证分发不增加泄露面。
// 路径硬编码为 certDir + 'ca.crt'（不接收任何参数），并校验内容必须是 PEM，
// 防止 path traversal 与误吐任意文件。管理端与公开端共用这一份检查。
function readCaPem() {
  const httpsSettings = resolveHttpsSettings()
  if (!httpsSettings.enabled) {
    return {
      status: 404,
      error: 'HTTPS not enabled',
      message: 'HTTPS is currently disabled; no CA certificate to download'
    }
  }

  const caCertPath = path.join(httpsSettings.certDir, 'ca.crt')
  if (!fs.existsSync(caCertPath)) {
    return {
      status: 404,
      error: 'CA certificate not found',
      message: 'HTTPS is enabled but ca.crt does not exist on disk yet'
    }
  }

  const caPem = fs.readFileSync(caCertPath, 'utf8')
  if (!caPem.includes('BEGIN CERTIFICATE')) {
    logger.error(
      `🔒 SECURITY: ${caCertPath} does not contain a PEM CERTIFICATE block. Refusing to serve.`
    )
    return { status: 500, error: 'CA file format error' }
  }

  return { pem: caPem }
}

// DER 字节的 SHA-256，冒号分隔大写，与 openssl x509 -fingerprint -sha256 输出一致
function fingerprintSha256(pem) {
  const base64 = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '')
  const der = Buffer.from(base64, 'base64')
  const hex = crypto.createHash('sha256').update(der).digest('hex').toUpperCase()
  return hex.match(/.{2}/g).join(':')
}

function sendCaCert(res) {
  const result = readCaPem()
  if (!result.pem) {
    return res.status(result.status).json({ error: result.error, message: result.message })
  }
  res.setHeader('Content-Type', 'application/x-x509-ca-cert')
  res.setHeader('Content-Disposition', 'attachment; filename="ca.crt"')
  res.setHeader('Cache-Control', 'no-store')
  return res.status(200).send(result.pem)
}

module.exports = { readCaPem, fingerprintSha256, sendCaCert }
