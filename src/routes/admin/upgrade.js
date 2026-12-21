/**
 * Admin Routes - 一键升级（OpenSpec task 4.5）
 *
 * POST /admin/upgrade         触发升级（人工，需 admin 鉴权）；预检通过即返回 202，后续步骤后台执行
 * GET  /admin/upgrade/status  查询升级状态（跨进程重启可查）
 *
 * 安全：目标 tag 由服务端校验（白名单 + 必须存在于远端 tag 集合）；
 *      不接受任意 ref / 路径 / 命令参数。
 */

const express = require('express')

const { authenticateAdmin } = require('../../middleware/auth')
const logger = require('../../utils/logger')
const upgradeService = require('../../services/upgradeService')
const upgradeRunner = require('../../services/upgradeRunner')

const router = express.Router()

// 📋 升级状态（含上一次升级的完整记录，重启后仍可查）
router.get('/upgrade/status', authenticateAdmin, async (req, res) => {
  try {
    const [state, running] = await Promise.all([
      upgradeRunner.getState(),
      upgradeRunner.isLocked()
    ])
    return res.json({
      success: true,
      data: {
        running,
        currentVersion: upgradeService.getCurrentVersion(),
        lastRun: state || null
      }
    })
  } catch (error) {
    logger.error(`/admin/upgrade/status failed: ${error.message}`)
    return res.status(500).json({ success: false, message: error.message })
  }
})

// ⬆️ 触发升级
router.post('/upgrade', authenticateAdmin, async (req, res) => {
  const admin = req.admin ? req.admin.username : 'unknown'
  try {
    // 目标版本：未指定时由服务端解析远端最新 tag
    let targetTag = req.body && typeof req.body.targetTag === 'string' ? req.body.targetTag.trim() : ''

    if (!targetTag) {
      const info = await upgradeService.checkForUpdates()
      if (!info.hasUpdate || !info.latestTag) {
        return res.status(400).json({
          success: false,
          message: info.error || '当前已是最新版本，无需升级'
        })
      }
      targetTag = info.latestTag
    }

    logger.security(`⬆️ Upgrade requested by admin ${admin}: target=${targetTag}`)

    // 异步执行：只等预检（几百毫秒），通过后立即 202；checkout / 依赖 / 构建 / 重启在后台进行，
    // 进度与结果写入 Redis，经 GET /admin/upgrade/status 查询。
    // 原先同步等待全部步骤（2 核机器约 33 秒）会超过管理端 30 秒请求超时，成功的升级被误报为失败。
    const state = await upgradeRunner.startUpgrade(targetTag, { admin })

    return res.status(202).json({
      success: true,
      data: {
        accepted: true,
        fromVersion: state.fromVersion,
        toVersion: state.toVersion,
        targetTag: state.targetTag,
        // 兼容仍缓存着旧页面的浏览器：旧前端见到 restarting 会转入轮询确认
        restarting: true,
        lastRun: state,
        message: '升级已开始，正在后台执行'
      }
    })
  } catch (error) {
    const status = error.statusCode || 500
    logger.error(`❌ /admin/upgrade failed for admin ${admin}: ${error.message}`)
    return res.status(status).json({
      success: false,
      message: error.message,
      note: '服务仍以升级前的版本运行'
    })
  }
})

module.exports = router
