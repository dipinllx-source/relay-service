const express = require('express')
const { authenticateAdmin } = require('../../middleware/auth')
const logger = require('../../utils/logger')
const cacheHitStatsService = require('../../services/cacheHitStatsService')
const { isValidDate } = require('../../services/upstreamHealthService')

const router = express.Router()

const sendError = (res, error, fallback) => {
  const status = error.statusCode || 500
  if (status >= 500) {
    logger.error(`❌ ${fallback}:`, error)
  }
  return res.status(status).json({ success: false, error: fallback, message: error.message })
}

// 概览：今日实时命中率、最近 N 天趋势、当前配置
router.get('/upstream-health/cache/overview', authenticateAdmin, async (req, res) => {
  try {
    const data = await cacheHitStatsService.getOverview({ days: req.query.days })
    return res.json({ success: true, data })
  } catch (error) {
    return sendError(res, error, 'Failed to get cache hit overview')
  }
})

// 请求明细（最近 maxRecords 条，支持筛选与分页；maxHitRate 只看低于该命中率的请求）
router.get('/upstream-health/cache/records', authenticateAdmin, async (req, res) => {
  try {
    const { offset, limit, platform, model, date, keyword, maxHitRate } = req.query
    const data = await cacheHitStatsService.listRecords({
      offset,
      limit,
      platform: platform || undefined,
      model: model || undefined,
      date: isValidDate(date) ? date : undefined,
      keyword: keyword || undefined,
      maxHitRate: maxHitRate === undefined || maxHitRate === '' ? undefined : maxHitRate
    })
    return res.json({ success: true, data })
  } catch (error) {
    return sendError(res, error, 'Failed to list cache hit records')
  }
})

router.delete('/upstream-health/cache/records', authenticateAdmin, async (req, res) => {
  try {
    await cacheHitStatsService.clearRecords()
    logger.info(`💾 Cache hit records cleared by ${req.admin?.username || 'admin'}`)
    return res.json({ success: true })
  } catch (error) {
    return sendError(res, error, 'Failed to clear cache hit records')
  }
})

router.get('/upstream-health/cache/reports', authenticateAdmin, async (req, res) => {
  try {
    const data = await cacheHitStatsService.listReports({ limit: req.query.limit })
    return res.json({ success: true, data })
  } catch (error) {
    return sendError(res, error, 'Failed to list cache hit reports')
  }
})

// 单日报表：已生成的直接返回；未生成（如今天）返回按当前计数实时构建的预览
router.get('/upstream-health/cache/reports/:date', authenticateAdmin, async (req, res) => {
  try {
    const { date } = req.params
    if (!isValidDate(date)) {
      return res.status(400).json({ success: false, message: '日期格式应为 YYYY-MM-DD' })
    }
    const stored = await cacheHitStatsService.getStoredReport(date)
    if (stored) {
      return res.json({ success: true, data: { ...stored, live: false } })
    }
    const live = await cacheHitStatsService.buildReport(date)
    return res.json({ success: true, data: { ...live, live: true } })
  } catch (error) {
    return sendError(res, error, 'Failed to get cache hit report')
  }
})

router.post(
  '/upstream-health/cache/reports/:date/generate',
  authenticateAdmin,
  async (req, res) => {
    try {
      const { date } = req.params
      if (!isValidDate(date)) {
        return res.status(400).json({ success: false, message: '日期格式应为 YYYY-MM-DD' })
      }
      const report = await cacheHitStatsService.generateReport(date, { force: true })
      return res.json({ success: true, data: { ...report, live: false } })
    } catch (error) {
      return sendError(res, error, 'Failed to generate cache hit report')
    }
  }
)

router.get('/upstream-health/cache/config', authenticateAdmin, async (req, res) => {
  try {
    const settings = await cacheHitStatsService.getSettings({ fresh: true })
    return res.json({ success: true, data: { ...settings, limits: cacheHitStatsService.LIMITS } })
  } catch (error) {
    return sendError(res, error, 'Failed to get cache hit config')
  }
})

router.put('/upstream-health/cache/config', authenticateAdmin, async (req, res) => {
  try {
    const { enabled, maxRecords, reportRetentionDays } = req.body || {}
    const settings = await cacheHitStatsService.updateSettings({
      enabled,
      maxRecords,
      reportRetentionDays
    })
    logger.info(
      `💾 Cache hit config updated by ${req.admin?.username || 'admin'}: ` +
        `enabled=${settings.enabled}, maxRecords=${settings.maxRecords}, reportRetentionDays=${settings.reportRetentionDays}`
    )
    return res.json({ success: true, data: { ...settings, limits: cacheHitStatsService.LIMITS } })
  } catch (error) {
    return sendError(res, error, 'Failed to update cache hit config')
  }
})

module.exports = router
