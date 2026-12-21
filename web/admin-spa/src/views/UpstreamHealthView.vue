<template>
  <div class="upstream-health-container space-y-4 sm:space-y-6">
    <!-- 模块切换：上游异常 / 缓存命中 -->
    <div class="uh-module-switch">
      <button
        v-for="m in modules"
        :key="m.key"
        :class="['uh-module-btn', activeModule === m.key ? 'uh-module-btn--active' : '']"
        @click="switchModule(m.key)"
      >
        <i :class="m.icon" />
        <span>{{ m.label }}</span>
      </button>
    </div>

    <CacheHitPanel v-if="activeModule === 'cache'" />

    <template v-else>
      <!-- 概览 -->
      <div class="card p-4 sm:p-6">
        <div class="mb-4 flex flex-col gap-3 sm:mb-6 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div class="flex flex-wrap items-center gap-2 sm:gap-3">
              <h3 class="text-lg font-bold text-gray-900 dark:text-gray-100 sm:text-xl">
                上游健康
              </h3>
              <span
                :class="[
                  'inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold',
                  settings.enabled
                    ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                    : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
                ]"
              >
                <span
                  :class="[
                    'mr-2 h-2 w-2 rounded-full',
                    settings.enabled ? 'bg-green-500' : 'bg-gray-400'
                  ]"
                />
                {{ settings.enabled ? '记录中' : '已暂停' }}
              </span>
              <span
                class="inline-flex items-center rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-800 dark:bg-blue-900/30 dark:text-blue-300"
              >
                明细保留 {{ formatNumber(settings.maxEvents) }} 条
              </span>
              <span
                class="inline-flex items-center rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300"
              >
                报表保留 {{ settings.reportRetentionDays }} 天
              </span>
            </div>
            <p class="mt-1 text-sm text-gray-600 dark:text-gray-400 sm:text-base">
              记录被上游限流、过载、5xx、超时、鉴权失败和网络中断等异常；每天 00:05
              自动生成前一天的异常报表。
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button class="btn-md uh-ghost-btn" :disabled="loading" @click="refreshAll">
              <i :class="['fas text-blue-500', loading ? 'fa-spinner fa-spin' : 'fa-sync-alt']" />
              <span>刷新</span>
            </button>
            <button class="btn-md uh-ghost-btn" @click="openSettings">
              <i class="fas fa-cog text-gray-500" />
              <span>设置</span>
            </button>
          </div>
        </div>

        <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <div class="summary-card">
            <p class="summary-label">今日异常</p>
            <p class="summary-value">{{ formatNumber(overview.today.total) }}</p>
            <p class="summary-sub">
              昨日 {{ formatNumber(overview.yesterday ? overview.yesterday.total : 0) }}
            </p>
          </div>
          <div class="summary-card">
            <p class="summary-label">今日限流</p>
            <p class="summary-value text-amber-600 dark:text-amber-400">
              {{ formatNumber(todayCount('rate_limit')) }}
            </p>
            <p class="summary-sub">429 / usage_limit_reached</p>
          </div>
          <div class="summary-card">
            <p class="summary-label">今日过载 / 不可用</p>
            <p class="summary-value text-orange-600 dark:text-orange-400">
              {{ formatNumber(todayCount('overloaded') + todayCount('unavailable')) }}
            </p>
            <p class="summary-sub">529 / 503 / server_is_overloaded</p>
          </div>
          <div class="summary-card">
            <p class="summary-label">今日其他异常</p>
            <p class="summary-value text-red-600 dark:text-red-400">
              {{
                formatNumber(
                  todayCount('server_error') +
                    todayCount('timeout') +
                    todayCount('auth') +
                    todayCount('network')
                )
              }}
            </p>
            <p class="summary-sub">5xx / 超时 / 鉴权 / 网络</p>
          </div>
          <div class="summary-card">
            <p class="summary-label">最近一次异常</p>
            <p class="summary-value text-base sm:text-lg">
              {{ overview.today.lastAt ? formatDate(overview.today.lastAt, 'HH:mm:ss') : '—' }}
            </p>
            <p class="summary-sub">
              明细已保留 {{ formatNumber(overview.storedEvents) }} /
              {{ formatNumber(settings.maxEvents) }}
            </p>
          </div>
        </div>

        <!-- 最近 14 天趋势 -->
        <div class="mt-5">
          <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p class="text-sm font-semibold text-gray-700 dark:text-gray-300">最近 14 天</p>
            <div class="flex flex-wrap items-center gap-3">
              <span
                v-for="c in categories"
                :key="c.key"
                class="inline-flex items-center gap-1 text-xs text-gray-600 dark:text-gray-400"
              >
                <span
                  class="h-2.5 w-2.5 rounded-sm"
                  :style="{ background: categoryColor(c.key) }"
                />
                {{ c.label }}
              </span>
            </div>
          </div>
          <div class="trend-chart">
            <div
              v-for="day in overview.trend"
              :key="day.date"
              class="trend-col"
              :title="trendTooltip(day)"
              @click="openReport(day.date)"
            >
              <span class="trend-total">{{ day.total || '' }}</span>
              <div class="trend-bar" :style="{ height: barHeight(day.total) }">
                <div
                  v-for="c in categories"
                  v-show="day.byCategory[c.key]"
                  :key="c.key"
                  :style="{
                    flexGrow: day.byCategory[c.key] || 0,
                    background: categoryColor(c.key)
                  }"
                />
              </div>
              <span class="trend-label">{{ day.date.slice(5) }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 明细 / 报表 -->
      <div class="card p-4 sm:p-6">
        <div
          class="mb-4 flex flex-wrap items-center gap-2 border-b border-gray-200 pb-3 dark:border-gray-700"
        >
          <button
            v-for="t in tabs"
            :key="t.key"
            :class="['uh-tab', activeTab === t.key ? 'uh-tab--active' : '']"
            @click="switchTab(t.key)"
          >
            <i :class="t.icon" />
            <span>{{ t.label }}</span>
          </button>
        </div>

        <!-- 异常明细 -->
        <div v-if="activeTab === 'events'">
          <div class="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-[180px_180px_minmax(0,1fr)_auto]">
            <el-select
              v-model="filters.category"
              class="uh-control w-full"
              clearable
              placeholder="全部类别"
            >
              <el-option v-for="c in categories" :key="c.key" :label="c.label" :value="c.key" />
            </el-select>
            <el-select
              v-model="filters.platform"
              class="uh-control w-full"
              clearable
              placeholder="全部平台"
            >
              <el-option v-for="p in platformOptions" :key="p" :label="p" :value="p" />
            </el-select>
            <el-input
              v-model="filters.keyword"
              class="uh-control w-full"
              clearable
              placeholder="搜索账户 / API Key / 模型 / 错误码 / 信息"
            >
              <template #prefix>
                <i class="fas fa-search text-cyan-500" />
              </template>
            </el-input>
            <button
              class="btn-md uh-ghost-btn"
              :disabled="eventsTotalStored === 0"
              @click="showClearConfirm = true"
            >
              <i class="fas fa-trash-alt text-red-500" />
              <span>清空明细</span>
            </button>
          </div>

          <div
            v-if="!eventsLoading && events.length === 0"
            class="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 py-12 text-gray-500 dark:border-gray-700 dark:text-gray-400"
          >
            <i class="fas fa-heartbeat mb-3 text-3xl text-green-500" />
            <p class="text-sm">{{ hasFilters ? '没有符合条件的异常' : '暂无上游异常记录' }}</p>
          </div>

          <div
            v-else
            class="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700"
          >
            <table
              class="w-full min-w-[1100px] divide-y divide-gray-200 text-sm dark:divide-gray-700"
            >
              <thead class="bg-gray-50 dark:bg-gray-800">
                <tr>
                  <th class="uh-th w-[150px]">时间</th>
                  <th class="uh-th w-[96px]">类别</th>
                  <th class="uh-th w-[120px]">平台 / 通道</th>
                  <th class="uh-th w-[170px]">状态 / 错误码</th>
                  <th class="uh-th w-[150px]">账户</th>
                  <th class="uh-th w-[130px]">API Key</th>
                  <th class="uh-th w-[120px]">模型</th>
                  <th class="uh-th">信息</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
                <tr
                  v-for="e in events"
                  :key="e.id"
                  class="hover:bg-gray-50/80 dark:hover:bg-gray-800/60"
                >
                  <td class="uh-td whitespace-nowrap font-mono text-xs">
                    {{ formatDate(e.ts, 'MM-DD HH:mm:ss') }}
                  </td>
                  <td class="uh-td">
                    <span class="uh-badge" :style="badgeStyle(e.category)">
                      {{ categoryLabel(e.category) }}
                    </span>
                  </td>
                  <td class="uh-td whitespace-nowrap">
                    {{ e.platform }}<span class="text-gray-400"> / {{ e.channel }}</span>
                  </td>
                  <td class="uh-td">
                    <span v-if="e.status" class="font-mono font-semibold">{{ e.status }}</span>
                    <span v-if="e.status && e.code" class="text-gray-400"> · </span>
                    <span v-if="e.code" class="break-all font-mono text-xs">{{ e.code }}</span>
                    <span v-if="!e.status && !e.code" class="text-gray-400">—</span>
                  </td>
                  <td class="uh-td truncate" :title="e.accountId || ''">
                    {{ e.accountName || shortId(e.accountId) }}
                  </td>
                  <td class="uh-td truncate">{{ e.apiKeyName || '—' }}</td>
                  <td class="uh-td truncate font-mono text-xs">{{ e.model || '—' }}</td>
                  <td class="uh-td">
                    <el-tooltip
                      :disabled="!e.message && !e.userAgent"
                      placement="top"
                      :show-after="300"
                    >
                      <template #content>
                        <div class="max-w-md whitespace-pre-wrap break-all text-xs leading-relaxed">
                          <div v-if="e.message">{{ e.message }}</div>
                          <div v-if="e.resetsInSeconds" class="mt-1">
                            重置剩余：{{ formatDuration(e.resetsInSeconds) }}
                          </div>
                          <div v-if="e.path" class="mt-1 opacity-80">接口：{{ e.path }}</div>
                          <div v-if="e.userAgent" class="mt-1 opacity-80">
                            UA：{{ e.userAgent }}
                          </div>
                        </div>
                      </template>
                      <span class="line-clamp-2 break-all text-gray-700 dark:text-gray-300">
                        {{ e.message || '—' }}
                      </span>
                    </el-tooltip>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div
            v-if="eventsTotal > 0"
            class="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-gray-600 dark:text-gray-400"
          >
            <span>
              共 {{ formatNumber(eventsTotal) }} 条{{ hasFilters ? '（已筛选）' : '' }}，第
              {{ page }} / {{ totalPages }} 页
            </span>
            <div class="flex items-center gap-2">
              <button class="btn-sm uh-ghost-btn" :disabled="page <= 1" @click="changePage(-1)">
                <i class="fas fa-chevron-left" />
                上一页
              </button>
              <button
                class="btn-sm uh-ghost-btn"
                :disabled="page >= totalPages"
                @click="changePage(1)"
              >
                下一页
                <i class="fas fa-chevron-right" />
              </button>
            </div>
          </div>
        </div>

        <!-- 每日报表 -->
        <div v-else class="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
          <div class="space-y-2">
            <button
              v-for="r in reportList"
              :key="r.date"
              :class="['uh-report-item', selectedDate === r.date ? 'uh-report-item--active' : '']"
              @click="openReport(r.date)"
            >
              <div class="flex items-center justify-between">
                <span class="font-semibold">{{ r.date }}</span>
                <span class="font-mono text-sm font-bold">{{ formatNumber(r.total) }}</span>
              </div>
              <div class="mt-1 flex items-center justify-between text-xs text-gray-500">
                <span>{{ r.live ? '今天 · 实时' : topCategoryText(r.byCategory) }}</span>
                <span v-if="r.changePercent !== null && r.changePercent !== undefined">
                  {{ formatChange(r.changePercent) }}
                </span>
              </div>
            </button>
            <p v-if="reportList.length <= 1" class="px-1 text-xs text-gray-500 dark:text-gray-400">
              历史报表在每天 00:05 生成；也可以在右侧手动生成某一天的报表。
            </p>
          </div>

          <div v-if="reportLoading" class="py-16 text-center text-gray-500">
            <i class="fas fa-spinner fa-spin mr-2" />加载中…
          </div>
          <div v-else-if="report" class="min-w-0 space-y-4">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <h4 class="text-lg font-bold text-gray-900 dark:text-gray-100">
                    {{ report.date }} 异常报表
                  </h4>
                  <span
                    v-if="report.live"
                    class="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-300"
                  >
                    实时预览（未存档）
                  </span>
                </div>
                <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">
                  共
                  <b class="text-gray-900 dark:text-gray-100">{{ formatNumber(report.total) }}</b>
                  次
                  <template v-if="report.previousTotal !== null">
                    ，前一天 {{ formatNumber(report.previousTotal) }} 次
                    <template v-if="report.changePercent !== null">
                      （{{ formatChange(report.changePercent) }}）
                    </template>
                  </template>
                  <template v-if="report.firstAt">
                    ，首次 {{ formatDate(report.firstAt, 'HH:mm:ss') }}，最后
                    {{ formatDate(report.lastAt, 'HH:mm:ss') }}
                  </template>
                </p>
                <p v-if="!report.live" class="mt-0.5 text-xs text-gray-500">
                  生成于 {{ formatDate(report.generatedAt) }}
                </p>
              </div>
              <button class="btn-md uh-ghost-btn" :disabled="generating" @click="regenerate">
                <i
                  :class="['fas text-indigo-500', generating ? 'fa-spinner fa-spin' : 'fa-redo']"
                />
                <span>{{ report.live ? '生成并存档' : '重新生成' }}</span>
              </button>
            </div>

            <div class="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
              <div v-for="c in categories" :key="c.key" class="uh-mini-card">
                <span class="uh-badge" :style="badgeStyle(c.key)">{{ c.label }}</span>
                <p class="mt-2 text-xl font-bold text-gray-900 dark:text-gray-100">
                  {{ formatNumber(report.byCategory[c.key] || 0) }}
                </p>
              </div>
            </div>

            <div>
              <p class="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-300">按小时分布</p>
              <div class="hour-chart">
                <div
                  v-for="(count, hour) in report.byHour"
                  :key="hour"
                  class="hour-col"
                  :title="`${hour}:00 - ${hour}:59  ${count} 次`"
                >
                  <div class="hour-bar" :style="{ height: hourBarHeight(count) }" />
                  <span class="hour-label">{{ hour }}</span>
                </div>
              </div>
            </div>

            <div class="grid gap-4 xl:grid-cols-2">
              <div class="uh-panel">
                <p class="uh-panel-title">账户 Top</p>
                <div v-if="!report.topAccounts.length" class="uh-empty">无</div>
                <div v-for="a in report.topAccounts" :key="a.id" class="uh-row">
                  <span class="truncate" :title="a.id">
                    {{ a.name || shortId(a.id) }}
                    <span v-if="a.platform" class="text-xs text-gray-400">· {{ a.platform }}</span>
                  </span>
                  <span class="font-mono font-semibold">{{ formatNumber(a.count) }}</span>
                </div>
              </div>
              <div class="uh-panel">
                <p class="uh-panel-title">API Key Top</p>
                <div v-if="!report.topApiKeys.length" class="uh-empty">无</div>
                <div v-for="k in report.topApiKeys" :key="k.id" class="uh-row">
                  <span class="truncate">{{ k.name || shortId(k.id) }}</span>
                  <span class="font-mono font-semibold">{{ formatNumber(k.count) }}</span>
                </div>
              </div>
              <div class="uh-panel">
                <p class="uh-panel-title">平台 / 状态码</p>
                <div v-if="!Object.keys(report.byPlatform).length" class="uh-empty">无</div>
                <div v-for="(count, p) in report.byPlatform" :key="`p-${p}`" class="uh-row">
                  <span>{{ p }}</span>
                  <span class="font-mono font-semibold">{{ formatNumber(count) }}</span>
                </div>
                <div
                  v-for="(count, s) in report.byStatus"
                  :key="`s-${s}`"
                  class="uh-row text-gray-600 dark:text-gray-400"
                >
                  <span class="font-mono">HTTP {{ s }}</span>
                  <span class="font-mono">{{ formatNumber(count) }}</span>
                </div>
              </div>
              <div class="uh-panel">
                <p class="uh-panel-title">错误码 Top</p>
                <div v-if="!report.topCodes.length" class="uh-empty">无</div>
                <div v-for="c in report.topCodes" :key="c.code" class="uh-row">
                  <span class="truncate font-mono text-xs">{{ c.code }}</span>
                  <span class="font-mono font-semibold">{{ formatNumber(c.count) }}</span>
                </div>
              </div>
            </div>

            <div v-if="report.samples && report.samples.length" class="uh-panel">
              <p class="uh-panel-title">当天样本（最新 {{ report.samples.length }} 条）</p>
              <div v-for="e in report.samples" :key="e.id" class="uh-sample">
                <span class="whitespace-nowrap font-mono text-xs text-gray-500">
                  {{ formatDate(e.ts, 'HH:mm:ss') }}
                </span>
                <span class="uh-badge" :style="badgeStyle(e.category)">
                  {{ categoryLabel(e.category) }}
                </span>
                <span class="whitespace-nowrap text-xs text-gray-500">
                  {{ e.accountName || shortId(e.accountId) }}
                  <template v-if="e.apiKeyName"> · {{ e.apiKeyName }}</template>
                </span>
                <span class="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-300">
                  {{ [e.status, e.code, e.message].filter(Boolean).join(' · ') }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 设置 -->
    <Teleport to="body">
      <div
        v-if="showSettings"
        class="modal fixed inset-0 z-50 flex items-center justify-center p-4"
        @click.self="showSettings = false"
      >
        <div class="modal-content modal-baseline mx-auto w-full max-w-md p-6">
          <h3 class="mb-1 text-lg font-bold text-gray-900 dark:text-gray-100">上游健康设置</h3>
          <p class="mb-5 text-sm text-gray-500 dark:text-gray-400">
            保存在 Redis，优先于配置文件和环境变量里的默认值。
          </p>
          <div class="space-y-4">
            <label class="flex items-center justify-between gap-3">
              <span class="text-sm font-medium text-gray-700 dark:text-gray-300">记录上游异常</span>
              <el-switch v-model="settingsForm.enabled" />
            </label>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
                明细保留条数
              </label>
              <input
                v-model.number="settingsForm.maxEvents"
                class="form-input form-input-md w-full"
                :max="limits.maxEvents.max"
                :min="limits.maxEvents.min"
                type="number"
              />
              <p class="mt-1 text-xs text-gray-500">
                {{ limits.maxEvents.min }}–{{
                  limits.maxEvents.max
                }}，调小后立即删除超出部分；不影响每日计数和报表。
              </p>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
                报表保留天数
              </label>
              <input
                v-model.number="settingsForm.reportRetentionDays"
                class="form-input form-input-md w-full"
                :max="limits.reportRetentionDays.max"
                :min="limits.reportRetentionDays.min"
                type="number"
              />
              <p class="mt-1 text-xs text-gray-500">
                {{ limits.reportRetentionDays.min }}–{{
                  limits.reportRetentionDays.max
                }}，对之后生成的报表生效。
              </p>
            </div>
          </div>
          <div class="mt-6 flex justify-end gap-2">
            <button class="btn-md uh-ghost-btn" @click="showSettings = false">取消</button>
            <button class="btn-md uh-primary-btn" :disabled="savingSettings" @click="saveSettings">
              <i v-if="savingSettings" class="fas fa-spinner fa-spin" />
              保存
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <ConfirmModal
      cancel-text="取消"
      confirm-text="清空"
      message="将删除全部异常明细，每日计数和已生成的报表不受影响。"
      :show="showClearConfirm"
      title="清空异常明细？"
      type="danger"
      @cancel="showClearConfirm = false"
      @confirm="clearEvents"
    />
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { debounce } from 'lodash-es'
import dayjs from 'dayjs'
import { useRoute, useRouter } from 'vue-router'
import ConfirmModal from '@/components/common/ConfirmModal.vue'
import CacheHitPanel from '@/components/upstreamHealth/CacheHitPanel.vue'
import { formatDate, formatNumber, showToast } from '@/utils/tools'
import {
  clearUpstreamHealthEventsApi,
  generateUpstreamHealthReportApi,
  getUpstreamHealthEventsApi,
  getUpstreamHealthOverviewApi,
  getUpstreamHealthReportApi,
  getUpstreamHealthReportsApi,
  updateUpstreamHealthConfigApi
} from '@/utils/http_apis'

const CATEGORY_COLORS = {
  rate_limit: '#f59e0b',
  overloaded: '#f97316',
  unavailable: '#a855f7',
  server_error: '#ef4444',
  timeout: '#3b82f6',
  auth: '#ec4899',
  network: '#64748b'
}
const DEFAULT_CATEGORIES = [
  { key: 'rate_limit', label: '限流' },
  { key: 'overloaded', label: '过载' },
  { key: 'unavailable', label: '服务不可用' },
  { key: 'server_error', label: '服务端错误' },
  { key: 'timeout', label: '超时' },
  { key: 'auth', label: '鉴权失败' },
  { key: 'network', label: '网络异常' }
]
const PAGE_SIZE = 50

// 模块：上游异常 / 缓存命中；记在 URL 上，刷新和分享链接时保持所在模块
const route = useRoute()
const router = useRouter()
const modules = [
  { key: 'anomaly', label: '上游异常', icon: 'fas fa-heartbeat' },
  { key: 'cache', label: '缓存命中', icon: 'fas fa-database' }
]
const activeModule = ref(route.query.module === 'cache' ? 'cache' : 'anomaly')
const switchModule = (key) => {
  if (activeModule.value === key) return
  activeModule.value = key
  router.replace({ query: { ...route.query, module: key === 'cache' ? 'cache' : undefined } })
}

const tabs = [
  { key: 'events', label: '异常明细', icon: 'fas fa-list' },
  { key: 'reports', label: '每日报表', icon: 'fas fa-file-alt' }
]

const loading = ref(false)
const activeTab = ref('events')
const categories = ref(DEFAULT_CATEGORIES)
const settings = reactive({ enabled: true, maxEvents: 500, reportRetentionDays: 90 })
const limits = reactive({
  maxEvents: { min: 10, max: 10000 },
  reportRetentionDays: { min: 1, max: 365 }
})
const overview = reactive({
  today: { date: '', total: 0, byCategory: {}, byPlatform: {}, lastAt: null },
  yesterday: null,
  storedEvents: 0,
  trend: []
})

// 明细
const events = ref([])
const eventsLoading = ref(false)
const eventsTotal = ref(0)
const eventsTotalStored = ref(0)
const page = ref(1)
const filters = reactive({ category: '', platform: '', keyword: '' })
const knownPlatforms = ref(new Set())
const showClearConfirm = ref(false)

// 报表
const reports = ref([])
const report = ref(null)
const reportLoading = ref(false)
const selectedDate = ref('')
const generating = ref(false)

// 设置
const showSettings = ref(false)
const savingSettings = ref(false)
const settingsForm = reactive({ enabled: true, maxEvents: 500, reportRetentionDays: 90 })

const hasFilters = computed(() => Boolean(filters.category || filters.platform || filters.keyword))
const totalPages = computed(() => Math.max(1, Math.ceil(eventsTotal.value / PAGE_SIZE)))
const platformOptions = computed(() => [...knownPlatforms.value].sort())
const maxTrend = computed(() => Math.max(1, ...overview.trend.map((d) => d.total || 0)))
const maxHour = computed(() =>
  report.value ? Math.max(1, ...(report.value.byHour || []).map((n) => n || 0)) : 1
)
const reportList = computed(() => {
  const today = overview.today.date
  const list = reports.value.filter((r) => r.date !== today)
  if (today) {
    list.unshift({ date: today, total: overview.today.total, live: true, changePercent: null })
  }
  return list
})

const categoryColor = (key) => CATEGORY_COLORS[key] || '#94a3b8'
const categoryLabel = (key) => categories.value.find((c) => c.key === key)?.label || key
const badgeStyle = (key) => ({
  color: categoryColor(key),
  background: `${categoryColor(key)}1f`,
  borderColor: `${categoryColor(key)}55`
})
const todayCount = (key) => overview.today.byCategory?.[key] || 0
const barHeight = (n) => `${Math.round(((n || 0) / maxTrend.value) * 100)}%`
const hourBarHeight = (n) => `${Math.max(n ? 4 : 0, Math.round(((n || 0) / maxHour.value) * 100))}%`
const shortId = (id) => (id ? `${String(id).slice(0, 8)}…` : '—')
const formatChange = (pct) => (pct > 0 ? `↑ ${pct}%` : pct < 0 ? `↓ ${Math.abs(pct)}%` : '持平')
const formatDuration = (seconds) => {
  const s = Number(seconds) || 0
  if (s >= 3600) return `${Math.floor(s / 3600)} 小时 ${Math.round((s % 3600) / 60)} 分`
  if (s >= 60) return `${Math.round(s / 60)} 分钟`
  return `${s} 秒`
}
const topCategoryText = (byCategory = {}) => {
  const top = Object.entries(byCategory || {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])[0]
  return top ? `${categoryLabel(top[0])} ${top[1]}` : '无异常'
}
const trendTooltip = (day) => {
  const parts = categories.value
    .filter((c) => day.byCategory[c.key])
    .map((c) => `${c.label} ${day.byCategory[c.key]}`)
  return `${day.date}：共 ${day.total} 次${parts.length ? `（${parts.join('，')}）` : ''}，点击查看报表`
}

const applySettings = (s) => {
  if (!s) return
  settings.enabled = s.enabled
  settings.maxEvents = s.maxEvents
  settings.reportRetentionDays = s.reportRetentionDays
  if (s.limits) {
    Object.assign(limits, s.limits)
  }
}

const loadOverview = async () => {
  const res = await getUpstreamHealthOverviewApi(14)
  if (!res?.success) {
    showToast(res?.message || '加载上游健康概览失败', 'error')
    return
  }
  const d = res.data
  applySettings(d.settings)
  if (Array.isArray(d.categories) && d.categories.length) categories.value = d.categories
  Object.assign(overview, {
    today: d.today,
    yesterday: d.yesterday,
    storedEvents: d.storedEvents,
    trend: d.trend
  })
  Object.keys(d.today.byPlatform || {}).forEach((p) => knownPlatforms.value.add(p))
}

const loadEvents = async () => {
  eventsLoading.value = true
  try {
    const res = await getUpstreamHealthEventsApi({
      offset: (page.value - 1) * PAGE_SIZE,
      limit: PAGE_SIZE,
      category: filters.category || undefined,
      platform: filters.platform || undefined,
      keyword: filters.keyword || undefined
    })
    if (!res?.success) {
      showToast(res?.message || '加载异常明细失败', 'error')
      return
    }
    events.value = res.data.items
    eventsTotal.value = res.data.total
    eventsTotalStored.value = res.data.stored
    res.data.items.forEach((e) => e.platform && knownPlatforms.value.add(e.platform))
  } finally {
    eventsLoading.value = false
  }
}

const loadReports = async () => {
  const res = await getUpstreamHealthReportsApi(90)
  if (res?.success) reports.value = res.data
}

const openReport = async (date) => {
  activeTab.value = 'reports'
  selectedDate.value = date
  reportLoading.value = true
  try {
    const res = await getUpstreamHealthReportApi(date)
    if (!res?.success) {
      showToast(res?.message || '加载报表失败', 'error')
      report.value = null
      return
    }
    report.value = res.data
  } finally {
    reportLoading.value = false
  }
}

const regenerate = async () => {
  if (!report.value) return
  generating.value = true
  try {
    const res = await generateUpstreamHealthReportApi(report.value.date)
    if (!res?.success) {
      showToast(res?.message || '生成报表失败', 'error')
      return
    }
    report.value = res.data
    showToast(`${res.data.date} 报表已生成`, 'success')
    await loadReports()
  } finally {
    generating.value = false
  }
}

const clearEvents = async () => {
  showClearConfirm.value = false
  const res = await clearUpstreamHealthEventsApi()
  if (!res?.success) {
    showToast(res?.message || '清空失败', 'error')
    return
  }
  showToast('异常明细已清空', 'success')
  page.value = 1
  await Promise.all([loadEvents(), loadOverview()])
}

const openSettings = () => {
  settingsForm.enabled = settings.enabled
  settingsForm.maxEvents = settings.maxEvents
  settingsForm.reportRetentionDays = settings.reportRetentionDays
  showSettings.value = true
}

const saveSettings = async () => {
  savingSettings.value = true
  try {
    const res = await updateUpstreamHealthConfigApi({ ...settingsForm })
    if (!res?.success) {
      showToast(res?.message || '保存失败', 'error')
      return
    }
    applySettings(res.data)
    showSettings.value = false
    showToast('设置已保存', 'success')
    await Promise.all([loadOverview(), loadEvents()])
  } finally {
    savingSettings.value = false
  }
}

const switchTab = (key) => {
  activeTab.value = key
  if (key === 'reports' && !report.value) {
    openReport(selectedDate.value || overview.today.date || dayjs().format('YYYY-MM-DD'))
  }
}

const changePage = (delta) => {
  page.value = Math.min(totalPages.value, Math.max(1, page.value + delta))
  loadEvents()
}

const refreshAll = async () => {
  loading.value = true
  try {
    await Promise.all([loadOverview(), loadEvents(), loadReports()])
    if (activeTab.value === 'reports' && selectedDate.value) {
      await openReport(selectedDate.value)
    }
  } finally {
    loading.value = false
  }
}

const reloadEventsFromFirstPage = () => {
  page.value = 1
  loadEvents()
}
const debouncedReload = debounce(reloadEventsFromFirstPage, 300)

watch(() => [filters.category, filters.platform], reloadEventsFromFirstPage)
watch(() => filters.keyword, debouncedReload)

onMounted(refreshAll)
</script>

<style scoped>
.upstream-health-container {
  min-height: calc(100vh - 300px);
}

.summary-card {
  border: 1px solid rgba(226, 232, 240, 0.95);
  border-radius: 16px;
  padding: 18px;
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.98), rgba(248, 250, 252, 0.96));
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.04);
}

.dark .summary-card {
  background: linear-gradient(135deg, rgba(31, 41, 55, 0.96), rgba(17, 24, 39, 0.94));
  border-color: rgba(75, 85, 99, 0.55);
}

.summary-label {
  font-size: 13px;
  font-weight: 600;
  color: rgb(107 114 128);
}

.summary-value {
  margin-top: 8px;
  font-size: 24px;
  font-weight: 800;
  color: rgb(15 23 42);
}

.dark .summary-value {
  color: rgb(241 245 249);
}

.summary-sub {
  margin-top: 6px;
  font-size: 12px;
  color: rgb(100 116 139);
}

.uh-ghost-btn {
  border: 1px solid rgb(229 231 235);
  background: white;
  font-weight: 500;
  color: rgb(55 65 81);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
  transition: all 0.2s;
}

.uh-ghost-btn:hover:not(:disabled) {
  border-color: rgb(209 213 219);
  box-shadow: 0 4px 10px rgba(15, 23, 42, 0.08);
}

.uh-ghost-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.dark .uh-ghost-btn {
  border-color: rgb(75 85 99);
  background: rgb(31 41 55);
  color: rgb(209 213 219);
}

.uh-primary-btn {
  background: linear-gradient(135deg, #3b82f6, #6366f1);
  color: white;
  font-weight: 600;
}

.uh-primary-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.uh-control :deep(.el-input__wrapper),
.uh-control :deep(.el-select__wrapper) {
  height: 32px;
  min-height: 32px;
  border-radius: 8px;
}

.uh-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border-radius: 8px;
  padding: 6px 14px;
  font-size: 14px;
  font-weight: 600;
  color: rgb(75 85 99);
  transition: all 0.2s;
}

.uh-tab:hover {
  background: rgb(243 244 246);
}

.uh-tab--active {
  background: rgb(239 246 255);
  color: rgb(37 99 235);
}

.dark .uh-tab {
  color: rgb(156 163 175);
}

.dark .uh-tab:hover {
  background: rgb(31 41 55);
}

.dark .uh-tab--active {
  background: rgba(37, 99, 235, 0.18);
  color: rgb(147 197 253);
}

.uh-th {
  padding: 10px 12px;
  text-align: left;
  font-size: 12px;
  font-weight: 700;
  color: rgb(55 65 81);
}

.dark .uh-th {
  color: rgb(209 213 219);
}

.uh-td {
  max-width: 0;
  padding: 10px 12px;
  vertical-align: top;
  color: rgb(31 41 55);
}

.dark .uh-td {
  color: rgb(229 231 235);
}

.uh-badge {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  border: 1px solid;
  border-radius: 9999px;
  padding: 1px 8px;
  font-size: 12px;
  font-weight: 600;
}

.trend-chart {
  display: flex;
  align-items: stretch;
  gap: 6px;
  height: 140px;
}

.trend-col {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
  cursor: pointer;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.trend-bar {
  display: flex;
  width: 100%;
  max-width: 36px;
  min-height: 0;
  flex-direction: column-reverse;
  overflow: hidden;
  border-radius: 6px 6px 2px 2px;
  background: rgba(148, 163, 184, 0.15);
  transition: opacity 0.2s;
}

.trend-col:hover .trend-bar {
  opacity: 0.8;
}

.trend-total {
  font-size: 11px;
  font-weight: 700;
  color: rgb(71 85 105);
}

.dark .trend-total {
  color: rgb(203 213 225);
}

.trend-label {
  font-size: 11px;
  color: rgb(100 116 139);
}

.hour-chart {
  display: flex;
  align-items: stretch;
  gap: 3px;
  height: 110px;
}

.hour-col {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  gap: 4px;
}

.hour-bar {
  width: 100%;
  border-radius: 4px 4px 1px 1px;
  background: linear-gradient(180deg, #6366f1, #3b82f6);
}

.hour-label {
  font-size: 10px;
  color: rgb(100 116 139);
}

.uh-report-item {
  display: block;
  width: 100%;
  border: 1px solid rgb(229 231 235);
  border-radius: 12px;
  padding: 10px 12px;
  text-align: left;
  color: rgb(31 41 55);
  transition: all 0.2s;
}

.uh-report-item:hover {
  border-color: rgb(147 197 253);
}

.uh-report-item--active {
  border-color: rgb(59 130 246);
  background: rgb(239 246 255);
}

.dark .uh-report-item {
  border-color: rgb(55 65 81);
  color: rgb(229 231 235);
}

.dark .uh-report-item--active {
  border-color: rgb(59 130 246);
  background: rgba(37, 99, 235, 0.15);
}

.uh-mini-card,
.uh-panel {
  border: 1px solid rgb(229 231 235);
  border-radius: 12px;
  padding: 12px;
}

.dark .uh-mini-card,
.dark .uh-panel {
  border-color: rgb(55 65 81);
}

.uh-panel-title {
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 700;
  color: rgb(55 65 81);
}

.dark .uh-panel-title {
  color: rgb(209 213 219);
}

.uh-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 0;
  font-size: 13px;
  color: rgb(31 41 55);
}

.dark .uh-row {
  color: rgb(229 231 235);
}

.uh-empty {
  font-size: 13px;
  color: rgb(156 163 175);
}

.uh-sample {
  display: flex;
  align-items: center;
  gap: 8px;
  border-top: 1px dashed rgb(229 231 235);
  padding: 6px 0;
  font-size: 13px;
}

.dark .uh-sample {
  border-color: rgb(55 65 81);
}

.uh-module-switch {
  display: inline-flex;
  gap: 4px;
  border-radius: 12px;
  padding: 4px;
  background: rgba(148, 163, 184, 0.16);
}

.uh-module-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border-radius: 9px;
  padding: 6px 16px;
  font-size: 14px;
  font-weight: 600;
  color: rgb(71 85 105);
  transition: all 0.2s;
}

.uh-module-btn--active {
  background: white;
  color: rgb(37 99 235);
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.12);
}

.dark .uh-module-btn {
  color: rgb(156 163 175);
}

.dark .uh-module-btn--active {
  background: rgb(31 41 55);
  color: rgb(147 197 253);
}
</style>
