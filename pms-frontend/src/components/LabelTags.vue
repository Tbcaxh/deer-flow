<script setup lang="ts">
import type { TaskLabel } from '../utils/taskLabels';
import { taskLabelStyle } from '../utils/taskLabels';
defineProps<{ values?: string[]; labels?: TaskLabel[] }>();
</script>

<template>
  <span v-if="values?.length" class="label-tags">
    <el-tag v-for="name in values" :key="name" size="small" effect="plain" :style="taskLabelStyle(name, labels)">{{ name }}</el-tag>
  </span>
  <span v-else class="muted">未设置</span>
</template>

<style scoped>
.label-tags{display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px;max-width:100%;vertical-align:middle}
.label-tags :deep(.el-tag){max-width:100%;height:24px;font-size:12px;font-weight:400;color:var(--task-label-color);border-color:color-mix(in srgb,var(--task-label-color) 28%,var(--el-border-color-light));background:color-mix(in srgb,var(--task-label-color) 8%,var(--el-bg-color));overflow:hidden}
.label-tags :deep(.el-tag__content){overflow:hidden;text-overflow:ellipsis}
</style>
