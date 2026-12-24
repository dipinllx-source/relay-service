<template>
  <div class="space-y-4 sm:space-y-6">
    <!-- 概览 -->
    <div class="card p-4 sm:p-6">
      <div class="mb-4 flex flex-col gap-3 sm:mb-6 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div class="flex flex-wrap items-center gap-2 sm:gap-3">
            <h3 class="text-lg font-bold text-gray-900 dark:text-gray-100 sm:text-xl">缓存命中</h3>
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
              {{ settings.enabled ? '统计中' : '已暂停' }}
            </span>
            <span
              class="inline-flex items-center rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-800 dark:bg-blue-900/30 dark:text-blue-300"
            >
              明细保留 {{ formatNumber(settings.maxRecords) }} 条
            </span>
            <span
              class="inline-flex items-center rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300"
            >
              报表保留 {{ settings.reportRetentionDays }} 天
            </span>
          </div>
          <p class="mt-1 text-sm text-gray-600 dark:text-gray-400 sm:text-base">
            命中率 = 缓存读取 ÷（未缓存输入 + 缓存写入 + 缓存读取），按 token 加权；每天 00:05
            自动生成前一天的命中率报表。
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
          <p class="summary-label">今日命中率</p>
          <p class="summary-value" :class="rateClass(overview.today.hitRate)">
            {{ formatRate(overview.today.hitRate) }}
          </p>
          <p class="summary-sub">
            昨日 {{ formatRate(overview.yesterday ? overview.yesterday.hitRate : null) }}
            <template v-if="todayChange !== null">（{{ formatPoints(todayChange) }}）</template>
          </p>
        </div>
        <div class="summary-card">
          <p class="summary-label">今日请求</p>
          <p class="summary-value">{{ formatNumber(overview.today.requests) }}</p>
          <p class="summary-sub">
            昨日 {{ formatNumber(overview.yesterday ? overview.yesterday.requests : 0) }}
          </p>
        </div>
        <div class="summary-card">
          <p class="summary-label">今日缓存读取</p>
          <p class="summary-value text-cyan-600 dark:text-cyan-400">
            {{ formatTokens(overview.today.cacheReadTokens) }}
          </p>
          <p class="summary-sub">提示词共 {{ formatTokens(overview.today.promptTokens) }}</p>
        </div>
        <div class="summary-card">
          <p class="summary-label">今日缓存写入</p>
          <p class="summary-value text-violet-600 dark:text-violet-400">
            {{ formatTokens(overview.today.cacheCreateTokens) }}
          </p>
          <p class="summary-sub">Claude 才有写入计费项</p>
        </div>
        <div class="summary-card">
          <p class="summary-label">今日未命中请求</p>
          <p class="summary-value text-red-600 dark:text-red-400">
            {{ formatNumber(todayZero) }}
          </p>
          <p class="summary-sub">
            明细已保留 {{ formatNumber(overview.storedRecords) }} /
            {{ formatNumber(settings.maxRecords) }}
          </p>
        </div>
      </div>

      <!-- 今日按平台 + 单请求命中率分布 -->
      <div class="mt-5 grid gap-4 xl:grid-cols-2">
        <div class="uh-panel">
          <p class="uh-panel-title">今日按平台</p>
          <div v-if="!overview.today.byPlatform.length" class="uh-empty">暂无请求</div>
          <div v-for="p in overview.today.byPlatform" :key="p.platform" class="rate-row">
            <span class="w-24 shrink-0 truncate">{{ p.platform }}</span>
            <div class="rate-track">
              <div class="rate-fill" :style="{ width: ratePercent(p.hitRate) }" />
            </div>
            <span class="w-16 text-right font-mono font-semibold" :class="rateClass(p.hitRate)">
              {{ formatRate(p.hitRate) }}
            </span>
            <span class="w-20 text-right text-xs text-gray-500">{{ p.requests }} 次</span>
          </div>
        </div>
        <div class="uh-panel">
          <p class="uh-panel-title">今日单请求命中率分布</p>
          <div v-for="b in overview.today.distribution" :key="b.key" class="rate-row">
            <span class="w-24 shrink-0">{{ b.label }}</span>
            <div class="rate-track">
              <div
                class="rate-fill"
                :style="{
                  width: shareWidth(b.count, overview.today.requests),
                  background: bucketColor(b.key)
                }"
              />
            </div>
            <span class="w-16 text-right font-mono font-semibold">{{ b.count }}</span>
            <span class="w-20 text-right text-xs text-gray-500">
              {{ shareText(b.count, overview.today.requests) }}
            </span>
          </div>
        </div>
      </div>

      <!-- 最近 14 天趋势：整体 / 按模型 / 按账号 -->
      <div class="mt-5">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p class="text-sm font-semibold text-gray-700 dark:text-gray-300">
            最近 14 天命中率
            <span
              v-if="
                trendDim !== 'total' && trendSeriesInfo.totalSeries > trendSeriesInfo.series.length
              "
              class="ml-1 text-xs font-normal text-gray-500"
            >
              （按提示词总量取前 {{ trendSeriesInfo.series.length }} 个，共
              {{ trendSeriesInfo.totalSeries }} 个）
            </span>
          </p>
          <div class="trend-dim-switch">
            <button
              v-for="d in trendDims"
              :key="d.key"
              :class="['trend-dim-btn', trendDim === d.key ? 'trend-dim-btn--active' : '']"
              @click="trendDim = d.key"
            >
              {{ d.label }}
            </button>
          </div>
        </div>

        <div v-if="trendDim === 'total'" class="trend-chart">
          <div
            v-for="day in overview.trend"
            :key="day.date"
            class="trend-col"
            :title="trendTooltip(day)"
            @click="openReport(day.date)"
          >
            <span class="trend-total">{{
              day.hitRate === null ? '' : formatRate(day.hitRate, 0)
            }}</span>
            <div class="trend-bar">
              <div
                :style="{
                  height: ratePercent(day.hitRate),
                  background: rateColor(day.hitRate)
                }"
              />
            </div>
            <span class="trend-label">{{ day.date.slice(5) }}</span>
          </div>
        </div>

        <div
          v-else-if="!trendSeriesInfo.series.length"
          class="rounded-xl border border-dashed border-gray-300 py-10 text-center text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400"
        >
          最近 14 天暂无数据
        </div>

        <div v-else class="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
          <table class="trend-matrix w-full min-w-[980px] text-sm">
            <thead class="bg-gray-50 dark:bg-gray-800">
              <tr>
                <th class="uh-th sticky left-0 z-10 w-[220px] bg-gray-50 dark:bg-gray-800">
                  {{ trendDim === 'model' ? '模型' : '账户' }}
                </th>
                <th class="uh-th w-[90px] text-right">14 天合计</th>
                <th
                  v-for="day in overview.trend"
                  :key="day.date"
                  class="uh-th cursor-pointer text-center hover:text-blue-600"
                  :title="`查看 ${day.date} 报表`"
                  @click="openReport(day.date)"
                >
                  {{ day.date.slice(5) }}
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
              <tr v-for="row in trendSeriesInfo.series" :key="row.key">
                <td
                  class="matrix-name sticky left-0 z-10 bg-white dark:bg-gray-900"
                  :title="row.key"
                >
                  <span
                    class="block truncate font-medium"
                    :class="trendDim === 'model' ? 'font-mono text-xs' : ''"
                  >
                    {{ row.label || shortId(row.key) }}
                  </span>
                  <span class="block truncate text-xs text-gray-400">
                    <template v-if="row.platform">{{ row.platform }} · </template>
                    {{ formatNumber(row.total.requests) }} 次 ·
                    {{ formatTokens(row.total.promptTokens) }}
                  </span>
                </td>
                <td
                  class="matrix-cell text-right font-mono font-semibold"
                  :class="rateClass(row.total.hitRate)"
                >
                  {{ formatRate(row.total.hitRate) }}
                </td>
                <td
                  v-for="cell in row.days"
                  :key="cell.date"
                  class="matrix-cell text-center font-mono text-xs"
                  :style="cellStyle(cell)"
                  :title="cellTooltip(row, cell)"
                >
                  {{ cell.requests ? formatRate(cell.hitRate, 0) : '' }}
                </td>
              </tr>
            </tbody>
          </table>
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

      <!-- 请求明细 -->
      <div v-if="activeTab === 'records'">
        <div
          class="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-[150px_200px_150px_minmax(0,1fr)_auto]"
        >
          <el-select
            v-model="filters.platform"
            class="uh-control w-full"
            clearable
            placeholder="全部平台"
          >
            <el-option v-for="p in platformOptions" :key="p" :label="p" :value="p" />
          </el-select>
          <el-select
            v-model="filters.model"
            class="uh-control w-full"
            clearable
            filterable
            placeholder="全部模型"
          >
            <el-option v-for="m in modelOptions" :key="m" :label="m" :value="m" />
          </el-select>
          <el-select
            v-model="filters.maxHitRate"
            class="uh-control w-full"
            clearable
            placeholder="全部命中率"
          >
            <el-option label="未命中（0%）" :value="0.0001" />
            <el-option label="低于 50%" :value="0.5" />
            <el-option label="低于 80%" :value="0.8" />
          </el-select>
          <el-input
            v-model="filters.keyword"
            class="uh-control w-full"
            clearable
            placeholder="搜索账户 / API Key / 模型 / 接口 / UA"
          >
            <template #prefix>
              <i class="fas fa-search text-cyan-500" />
            </template>
          </el-input>
          <button
            class="btn-md uh-ghost-btn"
            :disabled="recordsStored === 0"
            @click="showClearConfirm = true"
          >
            <i class="fas fa-trash-alt text-red-500" />
            <span>清空明细</span>
          </button>
        </div>

        <div
          v-if="!recordsLoading && records.length === 0"
          class="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 py-12 text-gray-500 dark:border-gray-700 dark:text-gray-400"
        >
          <i class="fas fa-database mb-3 text-3xl text-cyan-500" />
          <p class="text-sm">{{ hasFilters ? '没有符合条件的请求' : '暂无请求记录' }}</p>
        </div>

        <div v-else class="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
          <table
            class="w-full min-w-[1100px] divide-y divide-gray-200 text-sm dark:divide-gray-700"
          >
            <thead class="bg-gray-50 dark:bg-gray-800">
              <tr>
                <th class="uh-th w-[130px]">时间</th>
                <th class="uh-th w-[96px]">命中率</th>
                <th class="uh-th w-[110px] text-right">提示词</th>
                <th class="uh-th w-[110px] text-right">缓存读取</th>
                <th class="uh-th w-[100px] text-right">缓存写入</th>
                <th class="uh-th w-[100px] text-right">未缓存输入</th>
                <th class="uh-th w-[90px]">平台</th>
                <th class="uh-th w-[140px]">模型</th>
                <th class="uh-th w-[140px]">账户</th>
                <th class="uh-th">API Key / 客户端</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
              <tr
                v-for="r in records"
                :key="r.id"
                class="hover:bg-gray-50/80 dark:hover:bg-gray-800/60"
              >
                <td class="uh-td whitespace-nowrap font-mono text-xs">
                  {{ formatDate(r.ts, 'MM-DD HH:mm:ss') }}
                </td>
                <td class="uh-td">
                  <span class="uh-badge" :style="rateBadgeStyle(r.hitRate)">
                    {{ formatRate(r.hitRate) }}
                  </span>
                </td>
                <td class="uh-td text-right font-mono">{{ formatNumber(r.promptTokens) }}</td>
                <td class="uh-td text-right font-mono text-cyan-700 dark:text-cyan-300">
                  {{ formatNumber(r.cacheReadTokens) }}
                </td>
                <td class="uh-td text-right font-mono">
                  {{ r.cacheCreateTokens ? formatNumber(r.cacheCreateTokens) : '—' }}
                </td>
                <td class="uh-td text-right font-mono">{{ formatNumber(r.inputTokens) }}</td>
                <td class="uh-td truncate">{{ r.platform }}</td>
                <td class="uh-td truncate font-mono text-xs">{{ r.model }}</td>
                <td class="uh-td truncate" :title="r.accountId || ''">
                  {{ r.accountName || shortId(r.accountId) }}
                </td>
                <td class="uh-td">
                  <el-tooltip
                    :disabled="!r.userAgent && !r.endpoint"
                    placement="top"
                    :show-after="300"
                  >
                    <template #content>
                      <div class="max-w-md whitespace-pre-wrap break-all text-xs leading-relaxed">
                        <div v-if="r.endpoint">
                          接口：{{ r.endpoint }}{{ r.stream ? '（流式）' : '' }}
                        </div>
                        <div v-if="r.userAgent" class="mt-1">UA：{{ r.userAgent }}</div>
                      </div>
                    </template>
                    <span class="block truncate">
                      {{ r.apiKeyName || shortId(r.apiKeyId) }}
                      <span v-if="r.userAgent" class="text-xs text-gray-400">
                        · {{ shortUa(r.userAgent) }}
                      </span>
                    </span>
                  </el-tooltip>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div
          v-if="recordsTotal > 0"
          class="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-gray-600 dark:text-gray-400"
        >
          <span>
            共 {{ formatNumber(recordsTotal) }} 条{{ hasFilters ? '（已筛选）' : '' }}，第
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
              <span class="font-mono text-sm font-bold" :class="rateClass(r.hitRate)">
                {{ formatRate(r.hitRate) }}
              </span>
            </div>
            <div class="mt-1 flex items-center justify-between text-xs text-gray-500">
              <span>{{ r.live ? '今天 · 实时' : `${formatNumber(r.requests)} 次请求` }}</span>
              <span v-if="r.changePoints !== null && r.changePoints !== undefined">
                {{ formatPoints(r.changePoints) }}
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
                  {{ report.date }} 缓存命中报表
                </h4>
                <span
                  v-if="report.live"
                  class="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-300"
                >
                  实时预览（未存档）
                </span>
              </div>
              <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">
                命中率
                <b :class="rateClass(report.hitRate)">{{ formatRate(report.hitRate) }}</b>
                <template v-if="report.previousHitRate !== null">
                  ，前一天 {{ formatRate(report.previousHitRate) }}
                  <template v-if="report.changePoints !== null">
                    （{{ formatPoints(report.changePoints) }}）
                  </template>
                </template>
                ，{{ formatNumber(report.requests) }} 次请求
              </p>
              <p v-if="!report.live" class="mt-0.5 text-xs text-gray-500">
                生成于 {{ formatDate(report.generatedAt) }}
              </p>
            </div>
            <button class="btn-md uh-ghost-btn" :disabled="generating" @click="regenerate">
              <i :class="['fas text-indigo-500', generating ? 'fa-spinner fa-spin' : 'fa-redo']" />
              <span>{{ report.live ? '生成并存档' : '重新生成' }}</span>
            </button>
          </div>

          <div class="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <div class="uh-mini-card">
              <p class="text-xs text-gray-500">提示词</p>
              <p class="mt-1 text-lg font-bold">{{ formatTokens(report.promptTokens) }}</p>
            </div>
            <div class="uh-mini-card">
              <p class="text-xs text-gray-500">缓存读取</p>
              <p class="mt-1 text-lg font-bold text-cyan-600 dark:text-cyan-400">
                {{ formatTokens(report.cacheReadTokens) }}
              </p>
            </div>
            <div class="uh-mini-card">
              <p class="text-xs text-gray-500">缓存写入</p>
              <p class="mt-1 text-lg font-bold">{{ formatTokens(report.cacheCreateTokens) }}</p>
            </div>
            <div class="uh-mini-card">
              <p class="text-xs text-gray-500">未缓存输入</p>
              <p class="mt-1 text-lg font-bold">{{ formatTokens(report.inputTokens) }}</p>
            </div>
            <div class="uh-mini-card">
              <p class="text-xs text-gray-500">输出</p>
              <p class="mt-1 text-lg font-bold">{{ formatTokens(report.outputTokens) }}</p>
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-300">
              按小时命中率（柱高）与请求数
            </p>
            <div class="hour-chart">
              <div
                v-for="(slot, hour) in report.byHour"
                :key="hour"
                class="hour-col"
                :title="`${hour}:00 - ${hour}:59  命中率 ${formatRate(slot.hitRate)}，${slot.requests} 次请求`"
              >
                <div
                  class="hour-bar"
                  :style="{
                    height: ratePercent(slot.hitRate),
                    background: rateColor(slot.hitRate)
                  }"
                />
                <span class="hour-label">{{ hour }}</span>
              </div>
            </div>
          </div>

          <div class="grid gap-4 xl:grid-cols-2">
            <div class="uh-panel">
              <p class="uh-panel-title">单请求命中率分布</p>
              <div v-for="b in report.distribution" :key="b.key" class="rate-row">
                <span class="w-24 shrink-0">{{ b.label }}</span>
                <div class="rate-track">
                  <div
                    class="rate-fill"
                    :style="{
                      width: shareWidth(b.count, report.requests),
                      background: bucketColor(b.key)
                    }"
                  />
                </div>
                <span class="w-16 text-right font-mono font-semibold">{{ b.count }}</span>
                <span class="w-20 text-right text-xs text-gray-500">
                  {{ shareText(b.count, report.requests) }}
                </span>
              </div>
            </div>
            <RateTable :rows="platformRows" title="平台" />
            <RateTable :rows="modelRows" title="模型 Top" />
            <RateTable :rows="accountRows" title="账户 Top" />
            <RateTable :rows="apiKeyRows" title="API Key Top" />
          </div>

          <div class="uh-panel">
            <p class="uh-panel-title">
              低命中样本（命中率 &lt; {{ formatRate(report.lowHitThreshold, 0) }}，提示词 ≥
              {{ formatNumber(report.lowHitMinPrompt) }}）
            </p>
            <div v-if="!report.lowHitSamples || !report.lowHitSamples.length" class="uh-empty">
              无
            </div>
            <div v-for="r in report.lowHitSamples" :key="r.id" class="uh-sample">
              <span class="whitespace-nowrap font-mono text-xs text-gray-500">
                {{ formatDate(r.ts, 'HH:mm:ss') }}
              </span>
              <span class="uh-badge" :style="rateBadgeStyle(r.hitRate)">
                {{ formatRate(r.hitRate) }}
              </span>
              <span class="whitespace-nowrap text-xs text-gray-500">
                {{ r.accountName || shortId(r.accountId) }}
                <template v-if="r.apiKeyName"> · {{ r.apiKeyName }}</template>
              </span>
              <span class="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-300">
                {{ r.model }} · 提示词 {{ formatNumber(r.promptTokens) }} · 读取
                {{ formatNumber(r.cacheReadTokens) }}
                <template v-if="r.userAgent"> · {{ shortUa(r.userAgent) }}</template>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 设置 -->
    <Teleport to="body">
      <div
        v-if="showSettings"
        class="modal fixed inset-0 z-50 flex items-center justify-center p-4"
        @click.self="showSettings = false"
      >
        <div class="modal-content modal-baseline mx-auto w-full max-w-md p-6">
          <h3 class="mb-1 text-lg font-bold text-gray-900 dark:text-gray-100">缓存命中统计设置</h3>
          <p class="mb-5 text-sm text-gray-500 dark:text-gray-400">
            保存在 Redis，优先于配置文件和环境变量里的默认值。
          </p>
          <div class="space-y-4">
            <label class="flex items-center justify-between gap-3">
              <span class="text-sm font-medium text-gray-700 dark:text-gray-300">统计缓存命中</span>
              <el-switch v-model="settingsForm.enabled" />
            </label>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
                明细保留条数
              </label>
              <input
                v-model.number="settingsForm.maxRecords"
                class="form-input form-input-md w-full"
                :max="limits.maxRecords.max"
                :min="limits.maxRecords.min"
                type="number"
              />
              <p class="mt-1 text-xs text-gray-500">
                {{ limits.maxRecords.min }}–{{
                  limits.maxRecords.max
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
      message="将删除全部请求明细，每日计数和已生成的报表不受影响。"
      :show="showClearConfirm"
      title="清空缓存命中明细？"
      type="danger"
      @cancel="showClearConfirm = false"
      @confirm="clearRecords"
    />
  </div>
</template>

<script setup>
import { computed, defineComponent, h, onMounted, reactive, ref, watch } from 'vue'
import { debounce } from 'lodash-es'
import dayjs from 'dayjs'
import ConfirmModal from '@/components/common/ConfirmModal.vue'
import { formatDate, formatNumber, showToast } from '@/utils/tools'
import {
  clearCacheHitRecordsApi,
  generateCacheHitReportApi,
  getCacheHitOverviewApi,
  getCacheHitRecordsApi,
  getCacheHitReportApi,
  getCacheHitReportsApi,
  updateCacheHitConfigApi
} from '@/utils/http_apis'

const PAGE_SIZE = 50
const BUCKET_COLORS = {
  zero: '#ef4444',
  lt20: '#f97316',
  lt50: '#f59e0b',
  lt80: '#eab308',
  lt95: '#22c55e',
  ge95: '#10b981'
}

const tabs = [
  { key: 'records', label: '请求明细', icon: 'fas fa-list' },
  { key: 'reports', label: '每日报表', icon: 'fas fa-file-alt' }
]

const loading = ref(false)
const activeTab = ref('records')
const settings = reactive({ enabled: true, maxRecords: 500, reportRetentionDays: 90 })
const limits = reactive({
  maxRecords: { min: 10, max: 10000 },
  reportRetentionDays: { min: 1, max: 365 }
})
const overview = reactive({
  today: {
    date: '',
    requests: 0,
    promptTokens: 0,
    cacheReadTokens: 0,
    cacheCreateTokens: 0,
    hitRate: null,
    byPlatform: [],
    distribution: []
  },
  yesterday: null,
  storedRecords: 0,
  trend: [],
  trendByModel: { totalSeries: 0, series: [] },
  trendByAccount: { totalSeries: 0, series: [] }
})

const records = ref([])
const recordsLoading = ref(false)
const recordsTotal = ref(0)
const recordsStored = ref(0)
const page = ref(1)
const filters = reactive({ platform: '', model: '', maxHitRate: '', keyword: '' })
const knownPlatforms = ref(new Set())
const knownModels = ref(new Set())
const showClearConfirm = ref(false)

const reports = ref([])
const report = ref(null)
const reportLoading = ref(false)
const selectedDate = ref('')
const generating = ref(false)

const showSettings = ref(false)
const savingSettings = ref(false)
const settingsForm = reactive({ enabled: true, maxRecords: 500, reportRetentionDays: 90 })

const hasFilters = computed(() =>
  Boolean(filters.platform || filters.model || filters.maxHitRate || filters.keyword)
)
const totalPages = computed(() => Math.max(1, Math.ceil(recordsTotal.value / PAGE_SIZE)))
const platformOptions = computed(() => [...knownPlatforms.value].sort())
const modelOptions = computed(() => [...knownModels.value].sort())
const todayZero = computed(
  () => (overview.today.distribution || []).find((b) => b.key === 'zero')?.count || 0
)
const todayChange = computed(() => {
  const a = overview.today.hitRate
  const b = overview.yesterday ? overview.yesterday.hitRate : null
  return a === null || b === null || a === undefined || b === undefined
    ? null
    : Math.round((a - b) * 1000) / 10
})
const reportList = computed(() => {
  const today = overview.today.date
  const list = reports.value.filter((r) => r.date !== today)
  if (today) {
    list.unshift({ date: today, hitRate: overview.today.hitRate, live: true, changePoints: null })
  }
  return list
})

// 14 天趋势的拆分维度
const trendDims = [
  { key: 'total', label: '整体' },
  { key: 'model', label: '按模型' },
  { key: 'account', label: '按账户' }
]
const trendDim = ref('total')
const trendSeriesInfo = computed(() => {
  const src = trendDim.value === 'model' ? overview.trendByModel : overview.trendByAccount
  return src || { totalSeries: 0, series: [] }
})
const cellStyle = (cell) => {
  if (!cell.requests) return {}
  return { background: `${rateColor(cell.hitRate)}33`, color: 'inherit' }
}
const cellTooltip = (row, cell) => {
  const name = row.label || row.key
  if (!cell.requests) return `${name} · ${cell.date}：无请求`
  return `${name} · ${cell.date}：命中率 ${formatRate(cell.hitRate)}，${cell.requests} 次请求，缓存读取 ${formatTokens(
    cell.cacheReadTokens
  )} / 提示词 ${formatTokens(cell.promptTokens)}`
}

const toRows = (items, labelOf) =>
  (items || []).map((x) => ({
    key: labelOf(x).key,
    label: labelOf(x).label,
    sub: labelOf(x).sub,
    requests: x.requests,
    promptTokens: x.promptTokens,
    hitRate: x.hitRate
  }))
const platformRows = computed(() =>
  toRows(report.value?.byPlatform, (x) => ({ key: x.platform, label: x.platform }))
)
const modelRows = computed(() =>
  toRows(report.value?.topModels, (x) => ({ key: x.model, label: x.model }))
)
const accountRows = computed(() =>
  toRows(report.value?.topAccounts, (x) => ({
    key: x.id,
    label: x.name || shortId(x.id),
    sub: x.platform
  }))
)
const apiKeyRows = computed(() =>
  toRows(report.value?.topApiKeys, (x) => ({ key: x.id, label: x.name || shortId(x.id) }))
)

// 统一的「名称 + 命中率条 + 请求数」小表
const RateTable = defineComponent({
  props: { title: { type: String, default: '' }, rows: { type: Array, default: () => [] } },
  setup(props) {
    return () =>
      h('div', { class: 'uh-panel' }, [
        h('p', { class: 'uh-panel-title' }, props.title),
        props.rows.length === 0 ? h('div', { class: 'uh-empty' }, '无') : null,
        ...props.rows.map((r) =>
          h('div', { key: r.key, class: 'rate-row' }, [
            h('span', { class: 'w-32 shrink-0 truncate', title: r.key }, [
              r.label,
              r.sub ? h('span', { class: 'text-xs text-gray-400' }, ` · ${r.sub}`) : null
            ]),
            h('div', { class: 'rate-track' }, [
              h('div', {
                class: 'rate-fill',
                style: { width: ratePercent(r.hitRate), background: rateColor(r.hitRate) }
              })
            ]),
            h(
              'span',
              { class: ['w-16 text-right font-mono font-semibold', rateClass(r.hitRate)] },
              formatRate(r.hitRate)
            ),
            h(
              'span',
              { class: 'w-24 text-right text-xs text-gray-500' },
              `${formatNumber(r.requests)} 次 · ${formatTokens(r.promptTokens)}`
            )
          ])
        )
      ])
  }
})

function formatRate(rate, digits = 1) {
  if (rate === null || rate === undefined) return '—'
  return `${(rate * 100).toFixed(digits)}%`
}
function formatPoints(points) {
  if (points === null || points === undefined) return ''
  if (points > 0) return `↑ ${points} pp`
  if (points < 0) return `↓ ${Math.abs(points)} pp`
  return '持平'
}
function formatTokens(n) {
  const v = Number(n) || 0
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return String(v)
}
function ratePercent(rate) {
  return rate === null || rate === undefined ? '0%' : `${Math.round(rate * 1000) / 10}%`
}
function rateColor(rate) {
  if (rate === null || rate === undefined) return '#cbd5e1'
  if (rate >= 0.9) return '#10b981'
  if (rate >= 0.7) return '#22c55e'
  if (rate >= 0.5) return '#eab308'
  if (rate >= 0.2) return '#f97316'
  return '#ef4444'
}
function rateClass(rate) {
  if (rate === null || rate === undefined) return 'text-gray-400'
  if (rate >= 0.7) return 'text-green-600 dark:text-green-400'
  if (rate >= 0.5) return 'text-yellow-600 dark:text-yellow-400'
  return 'text-red-600 dark:text-red-400'
}
const rateBadgeStyle = (rate) => ({
  color: rateColor(rate),
  background: `${rateColor(rate)}1f`,
  borderColor: `${rateColor(rate)}55`
})
const bucketColor = (key) => BUCKET_COLORS[key] || '#94a3b8'
const shareWidth = (n, total) => (total > 0 ? `${Math.round((n / total) * 1000) / 10}%` : '0%')
const shareText = (n, total) => (total > 0 ? `${((n / total) * 100).toFixed(1)}%` : '—')
const shortId = (id) => (id ? `${String(id).slice(0, 8)}…` : '—')
const shortUa = (ua) => String(ua || '').split(' ')[0]
const trendTooltip = (day) =>
  `${day.date}：命中率 ${formatRate(day.hitRate)}，${day.requests} 次请求，缓存读取 ${formatTokens(
    day.cacheReadTokens
  )} / 提示词 ${formatTokens(day.promptTokens)}，点击查看报表`

const applySettings = (s) => {
  if (!s) return
  settings.enabled = s.enabled
  settings.maxRecords = s.maxRecords
  settings.reportRetentionDays = s.reportRetentionDays
  if (s.limits) Object.assign(limits, s.limits)
}

const loadOverview = async () => {
  const res = await getCacheHitOverviewApi(14)
  if (!res?.success) {
    showToast(res?.message || '加载缓存命中概览失败', 'error')
    return
  }
  const d = res.data
  applySettings(d.settings)
  Object.assign(overview, {
    today: d.today,
    yesterday: d.yesterday,
    storedRecords: d.storedRecords,
    trend: d.trend,
    trendByModel: d.trendByModel || { totalSeries: 0, series: [] },
    trendByAccount: d.trendByAccount || { totalSeries: 0, series: [] }
  })
  ;(d.today.byPlatform || []).forEach((p) => knownPlatforms.value.add(p.platform))
}

const loadRecords = async () => {
  recordsLoading.value = true
  try {
    const res = await getCacheHitRecordsApi({
      offset: (page.value - 1) * PAGE_SIZE,
      limit: PAGE_SIZE,
      platform: filters.platform || undefined,
      model: filters.model || undefined,
      maxHitRate: filters.maxHitRate === '' ? undefined : filters.maxHitRate,
      keyword: filters.keyword || undefined
    })
    if (!res?.success) {
      showToast(res?.message || '加载请求明细失败', 'error')
      return
    }
    records.value = res.data.items
    recordsTotal.value = res.data.total
    recordsStored.value = res.data.stored
    res.data.items.forEach((r) => {
      if (r.platform) knownPlatforms.value.add(r.platform)
      if (r.model) knownModels.value.add(r.model)
    })
    // 筛选选项以服务端 facets 为准：模型跟随平台筛选、覆盖整个明细存储窗口，
    // 修复 claude 下拉混入 gemini 模型 / 近期未出现的模型选不到 两类异常。
    if (res.data.facets) {
      if (Array.isArray(res.data.facets.platforms)) {
        knownPlatforms.value = new Set(res.data.facets.platforms)
      }
      if (Array.isArray(res.data.facets.models)) {
        knownModels.value = new Set(res.data.facets.models)
      }
    }
  } finally {
    recordsLoading.value = false
  }
}

const loadReports = async () => {
  const res = await getCacheHitReportsApi(90)
  if (res?.success) reports.value = res.data
}

const openReport = async (date) => {
  activeTab.value = 'reports'
  selectedDate.value = date
  reportLoading.value = true
  try {
    const res = await getCacheHitReportApi(date)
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
    const res = await generateCacheHitReportApi(report.value.date)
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

const clearRecords = async () => {
  showClearConfirm.value = false
  const res = await clearCacheHitRecordsApi()
  if (!res?.success) {
    showToast(res?.message || '清空失败', 'error')
    return
  }
  showToast('请求明细已清空', 'success')
  page.value = 1
  await Promise.all([loadRecords(), loadOverview()])
}

const openSettings = () => {
  settingsForm.enabled = settings.enabled
  settingsForm.maxRecords = settings.maxRecords
  settingsForm.reportRetentionDays = settings.reportRetentionDays
  showSettings.value = true
}

const saveSettings = async () => {
  savingSettings.value = true
  try {
    const res = await updateCacheHitConfigApi({ ...settingsForm })
    if (!res?.success) {
      showToast(res?.message || '保存失败', 'error')
      return
    }
    applySettings(res.data)
    showSettings.value = false
    showToast('设置已保存', 'success')
    await Promise.all([loadOverview(), loadRecords()])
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
  loadRecords()
}

const refreshAll = async () => {
  loading.value = true
  try {
    await Promise.all([loadOverview(), loadRecords(), loadReports()])
    if (activeTab.value === 'reports' && selectedDate.value) {
      await openReport(selectedDate.value)
    }
  } finally {
    loading.value = false
  }
}

const reloadFromFirstPage = () => {
  page.value = 1
  loadRecords()
}
const debouncedReload = debounce(reloadFromFirstPage, 300)

watch(() => [filters.platform, filters.model, filters.maxHitRate], reloadFromFirstPage)
watch(() => filters.keyword, debouncedReload)

onMounted(refreshAll)
</script>

<style scoped>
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

.uh-th.text-right {
  text-align: right;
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
  flex: 1 1 auto;
  min-height: 0;
  flex-direction: column;
  justify-content: flex-end;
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
.uh-panel,
:deep(.uh-panel) {
  border: 1px solid rgb(229 231 235);
  border-radius: 12px;
  padding: 12px;
}

.dark .uh-mini-card,
.dark .uh-panel,
.dark :deep(.uh-panel) {
  border-color: rgb(55 65 81);
}

.uh-panel-title,
:deep(.uh-panel-title) {
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 700;
  color: rgb(55 65 81);
}

.dark .uh-panel-title,
.dark :deep(.uh-panel-title) {
  color: rgb(209 213 219);
}

.uh-empty,
:deep(.uh-empty) {
  font-size: 13px;
  color: rgb(156 163 175);
}

.rate-row,
:deep(.rate-row) {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 0;
  font-size: 13px;
  color: rgb(31 41 55);
}

.dark .rate-row,
.dark :deep(.rate-row) {
  color: rgb(229 231 235);
}

.rate-track,
:deep(.rate-track) {
  position: relative;
  height: 8px;
  flex: 1 1 auto;
  overflow: hidden;
  border-radius: 9999px;
  background: rgba(148, 163, 184, 0.18);
}

.rate-fill,
:deep(.rate-fill) {
  height: 100%;
  border-radius: 9999px;
  background: linear-gradient(90deg, #06b6d4, #10b981);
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

.trend-dim-switch {
  display: inline-flex;
  gap: 2px;
  border-radius: 8px;
  padding: 2px;
  background: rgba(148, 163, 184, 0.16);
}

.trend-dim-btn {
  border-radius: 6px;
  padding: 3px 12px;
  font-size: 12px;
  font-weight: 600;
  color: rgb(71 85 105);
  transition: all 0.2s;
}

.trend-dim-btn--active {
  background: white;
  color: rgb(37 99 235);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.12);
}

.dark .trend-dim-btn {
  color: rgb(156 163 175);
}

.dark .trend-dim-btn--active {
  background: rgb(31 41 55);
  color: rgb(147 197 253);
}

.matrix-name {
  max-width: 220px;
  padding: 8px 12px;
  color: rgb(31 41 55);
}

.dark .matrix-name {
  color: rgb(229 231 235);
}

.matrix-cell {
  padding: 8px 6px;
  color: rgb(31 41 55);
  white-space: nowrap;
}

.dark .matrix-cell {
  color: rgb(229 231 235);
}
</style>
