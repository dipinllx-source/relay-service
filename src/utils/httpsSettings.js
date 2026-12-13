const os = require('os')
const path = require('path')

// HTTPS 生效配置的唯一来源：直接读 process.env，默认开启 + 默认双协议。
// 不读 config/config.js —— 该文件 gitignored、升级不刷新，旧副本会把新开关字段吞掉，
// 导致「升级 / 新装后 HTTPS 仍关闭」。env 缺省即视为开启（opt-out：HTTPS_ENABLED=false 关闭）。
function autoDeriveSan() {
  const ips = []
  const ifaces = os.networkInterfaces()
  for (const name of Object.keys(ifaces)) {
    for (const addr of ifaces[name] || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        ips.push(addr.address)
      }
    }
  }
  ips.push('127.0.0.1')
  const unique = [...new Set(ips)]
  return [...unique.map((ip) => `IP:${ip}`), 'DNS:localhost'].join(',')
}

function resolveHttpsSettings() {
  const envSan = (process.env.HTTPS_SAN || '').trim()
  const san = envSan || autoDeriveSan()
  return {
    enabled: process.env.HTTPS_ENABLED !== 'false',
    dualStack: process.env.HTTPS_DUAL_STACK !== 'false',
    san,
    sanAutoDerived: !envSan,
    port: parseInt(process.env.HTTPS_PORT) || 3443,
    certDir: process.env.HTTPS_CERT_DIR || path.join(__dirname, '..', '..', 'data', 'certs'),
    certValidDays: parseInt(process.env.HTTPS_CERT_VALID_DAYS) || 1825,
    caValidDays: parseInt(process.env.HTTPS_CA_VALID_DAYS) || 3650,
    keyBits: parseInt(process.env.HTTPS_KEY_BITS) || 2048,
    minTlsVersion: process.env.HTTPS_MIN_TLS_VERSION || 'TLSv1.2',
    hstsEnabled: process.env.HTTPS_HSTS_ENABLED === 'true'
  }
}

module.exports = { resolveHttpsSettings, autoDeriveSan }
