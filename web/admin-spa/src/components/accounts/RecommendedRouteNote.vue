<template>
  <!-- 推荐链路说明：步骤以箭头串联，未验证的其他方式放在底部一行，避免长句在窄弹窗里碎行 -->
  <div class="rr-note" :class="{ 'rr-note--compact': compact }">
    <div class="rr-head">
      <span class="rr-badge"><i class="fas fa-check-circle" />推荐链路</span>
      <span class="rr-tested">已经过测试验证</span>
    </div>
    <ol class="rr-steps">
      <li v-for="(step, index) in steps" :key="step" class="rr-step-item">
        <span class="rr-step">{{ step }}</span>
        <i v-if="index < steps.length - 1" class="fas fa-chevron-right rr-arrow" />
      </li>
    </ol>
    <p v-if="note" class="rr-foot"><i class="fas fa-flask" />{{ note }}</p>
  </div>
</template>

<script setup>
defineProps({
  steps: { type: Array, required: true },
  note: { type: String, default: '' },
  compact: { type: Boolean, default: false }
})
</script>

<style scoped>
.rr-note {
  border: 1px solid rgb(167 243 208);
  border-radius: 10px;
  background: rgba(236, 253, 245, 0.7);
  padding: 10px 12px;
}

.rr-note--compact {
  padding: 8px 10px;
}

.rr-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.rr-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: 9999px;
  background: rgb(16 185 129);
  padding: 1px 8px;
  font-size: 11px;
  font-weight: 600;
  color: white;
}

.rr-tested {
  font-size: 12px;
  color: rgb(4 120 87);
}

.rr-steps {
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  row-gap: 6px;
}

.rr-step-item {
  display: inline-flex;
  align-items: center;
}

.rr-step {
  white-space: nowrap;
  border: 1px solid rgb(167 243 208);
  border-radius: 6px;
  background: white;
  padding: 1px 8px;
  font-size: 12px;
  color: rgb(6 95 70);
}

.rr-arrow {
  margin: 0 6px;
  font-size: 9px;
  color: rgb(52 211 153);
}

.rr-foot {
  margin-top: 8px;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 12px;
  line-height: 1.5;
  color: rgb(146 64 14);
}

.rr-foot i {
  margin-top: 3px;
  flex-shrink: 0;
}

.dark .rr-note {
  border-color: rgba(6, 95, 70, 0.8);
  background: rgba(6, 78, 59, 0.25);
}

.dark .rr-tested {
  color: rgb(110 231 183);
}

.dark .rr-step {
  border-color: rgba(6, 95, 70, 0.8);
  background: rgb(31 41 55);
  color: rgb(167 243 208);
}

.dark .rr-foot {
  color: rgb(252 211 77);
}
</style>
