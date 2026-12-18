const express = require('express')
const { authenticateAdmin } = require('../../middleware/auth')
const logger = require('../../utils/logger')
const upstreamHealthService = require('../../services/upstreamHealthService')

const router = express.Router()

const sendError = (res, error, fallback) => {
  const status = error.statusCode || 500
  if (status >= 500) {
    logger.error(`❌ ${fallback}:`, error)
  }
  return res.status(status).json({ success: false, error: fallback, message: error.message })
}

// 概览：今日实时计数、最近 N 天趋势、当前配置
router.get('/upstream-health/overview', authenticateAdmin, async (req, res) => {
  try {
    const data = await upstreamHealthService.getOverview({ days: req.query.days })
    return res.json({ success: true, data })
  } catch (error) {
    return sendError(res, error, 'Failed to get upstream health overview')
  }
})

// 异常明细（最近 maxEvents 条，支持筛选与分页）
router.get('/upstream-health/events', authenticateAdmin, async (req, res) => {
  try {
    const { offset, limit, category, platform, date, keyword } = req.query
    const data = await upstreamHealthService.listEvents({
      offset,
      limit,
      category: category || undefined,
      platform: platform || undefined,
      date: upstreamHealthService.isValidDate(date) ? date : undefined,
      keyword: keyword || undefined
    })
    return res.json({ success: true, data })
  } catch (error) {
    return sendError(res, error, 'Failed to list upstream health events')
  }
})

router.delete('/upstream-health/events', authenticateAdmin, async (req, res) => {
  try {
    await upstreamHealthService.clearEvents()
    logger.info(`🩺 Upstream health events cleared by ${req.admin?.username || 'admin'}`)
    return res.json({ success: true })
  } catch (error) {
    return sendError(res, error, 'Failed to clear upstream health events')
  }
})

// 每日报表列表
router.get('/upstream-health/reports', authenticateAdmin, async (req, res) => {
  try {
    const data = await upstreamHealthService.listReports({ limit: req.query.limit })
    return res.json({ success: true, data })
  } catch (error) {
    return sendError(res, error, 'Failed to list upstream health reports')
  }
})

// 单日报表：已生成的直接返回；未生成（如今天）返回按当前计数实时构建的预览
router.get('/upstream-health/reports/:date', authenticateAdmin, async (req, res) => {
  try {
    const { date } = req.params
    if (!upstreamHealthService.isValidDate(date)) {
      return res.status(400).json({ success: false, message: '日期格式应为 YYYY-MM-DD' })
    }
    const stored = await upstreamHealthService.getStoredReport(date)
    if (stored) {
      return res.json({ success: true, data: { ...stored, live: false } })
    }
    const live = await upstreamHealthService.buildReport(date)
    return res.json({ success: true, data: { ...live, live: true } })
  } catch (error) {
    return sendError(res, error, 'Failed to get upstream health report')
  }
})

// 手动（重新）生成某天报表
router.post('/upstream-health/reports/:date/generate', authenticateAdmin, async (req, res) => {
  try {
    const { date } = req.params
    if (!upstreamHealthService.isValidDate(date)) {
      return res.status(400).json({ success: false, message: '日期格式应为 YYYY-MM-DD' })
    }
    const report = await upstreamHealthService.generateReport(date, { force: true })
    return res.json({ success: true, data: { ...report, live: false } })
  } catch (error) {
    return sendError(res, error, 'Failed to generate upstream health report')
  }
})

router.get('/upstream-health/config', authenticateAdmin, async (req, res) => {
  try {
    const settings = await upstreamHealthService.getSettings({ fresh: true })
    return res.json({ success: true, data: { ...settings, limits: upstreamHealthService.LIMITS } })
  } catch (error) {
    return sendError(res, error, 'Failed to get upstream health config')
  }
})

router.put('/upstream-health/config', authenticateAdmin, async (req, res) => {
  try {
    const { enabled, maxEvents, reportRetentionDays } = req.body || {}
    const settings = await upstreamHealthService.updateSettings({
      enabled,
      maxEvents,
      reportRetentionDays
    })
    logger.info(
      `🩺 Upstream health config updated by ${req.admin?.username || 'admin'}: ` +
        `enabled=${settings.enabled}, maxEvents=${settings.maxEvents}, reportRetentionDays=${settings.reportRetentionDays}`
    )
    return res.json({ success: true, data: { ...settings, limits: upstreamHealthService.LIMITS } })
  } catch (error) {
    return sendError(res, error, 'Failed to update upstream health config')
  }
})

module.exports = router
