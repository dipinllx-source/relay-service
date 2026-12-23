<template>
  <div class="cache-hit-container space-y-4 sm:space-y-6">
    <CacheHitPanel />
  </div>
</template>

<script setup>
// 缓存命中独立页面：与「上游健康」平级的可观测菜单入口。
// 面板本体复用 upstreamHealth/CacheHitPanel（概览 / 明细 / 每日报表 / 设置）。
import CacheHitPanel from '@/components/upstreamHealth/CacheHitPanel.vue'
</script>
