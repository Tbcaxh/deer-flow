<script setup lang="ts">
import type { LabelScheme } from '../types';
import { taskLabelStyle } from '../utils/taskLabels';
const props = withDefaults(defineProps<{
  modelValue?: string[] | null;
  scheme?: LabelScheme;
  disabled?: boolean;
  teleported?: boolean;
}>(), { teleported: true });
const emit = defineEmits<{ (event:'update:modelValue', value:string[]):void }>();
function update(value:string[]) {
  // An unconfigured project can remove old labels, but cannot add new ones.
  emit('update:modelValue', props.scheme ? value : value.filter(name => props.modelValue?.includes(name)));
}
</script>

<template>
  <el-select :model-value="modelValue || []" multiple filterable :allow-create="false" :teleported="teleported" :disabled="disabled"
    :placeholder="scheme ? '选择标签' : '请先配置标签方案'" aria-label="标签" class="label-select" @update:model-value="update">
    <template #tag="{data, deleteTag, selectDisabled}">
      <el-tag v-for="item in data" :key="String(item.value)" effect="plain" :style="taskLabelStyle(String(item.value),scheme?.labels)"
        :closable="!selectDisabled" disable-transitions @close="event => deleteTag(event,item)">{{ item.currentLabel }}</el-tag>
    </template>
    <el-option v-for="label in scheme?.labels || []" :key="label.name" :label="label.name" :value="label.name">
      <span class="label-option" :style="taskLabelStyle(label.name,scheme?.labels)"><i aria-hidden="true"/>{{ label.name }}</span>
    </el-option>
    <template #empty><p class="label-empty">{{ scheme ? '没有匹配的标签' : '请先在项目设置中配置标签方案' }}</p></template>
  </el-select>
</template>

<style scoped>
.label-select :deep(.el-tag){font-size:12px;font-weight:400;color:var(--task-label-color);border-color:color-mix(in srgb,var(--task-label-color) 28%,var(--el-border-color-light));background:color-mix(in srgb,var(--task-label-color) 8%,var(--el-bg-color));max-width:100%}
.label-select :deep(.el-tag__close){color:inherit}
.label-option{display:inline-flex;align-items:center;gap:8px;font-weight:400;color:var(--task-label-color)}
.label-option i{width:8px;height:8px;border-radius:50%;background:var(--task-label-color);flex:none}
.label-empty{margin:0;padding:12px 16px;color:var(--el-text-color-secondary);font-size:12px;line-height:18px}
</style>
