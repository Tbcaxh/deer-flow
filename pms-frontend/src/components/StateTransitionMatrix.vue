<script setup lang="ts">
import {taskStateColor} from '../utils/labels';
import type {TaskState} from '../types';
const props=defineProps<{states:TaskState[]}>();
const emit=defineEmits<{change:[source:TaskState,target:string,allowed:boolean]}>();
const color=(state:TaskState)=>state.category==='done'?'success':state.category==='doing'?'warning':'danger';
</script>
<template>
  <div class="transition-matrix-scroll"><table class="transition-matrix" :style="{width:(192+states.length*96)+'px'}">
    <colgroup><col class="matrix-source-column"><col v-for="target in states" :key="target.id" class="matrix-target-column"></colgroup>
    <thead><tr><th class="matrix-corner"><span>目标状态 →</span><span>当前状态 ↓</span></th><th v-for="target in states" :key="target.id"><el-tag :type="color(target)" :style="{color:taskStateColor(target),backgroundColor:taskStateColor(target)+'15',borderColor:taskStateColor(target)+'50'}" round>{{ target.name || '未命名状态' }}</el-tag></th></tr></thead>
    <tbody><tr v-for="(source,index) in states" :key="source.id"><th><el-tag :type="color(source)" :style="{color:taskStateColor(source),backgroundColor:taskStateColor(source)+'15',borderColor:taskStateColor(source)+'50'}" round>{{ source.name || '未命名状态' }}</el-tag><el-tag v-if="index===0" size="small" class="initial-state">初始状态</el-tag></th>
      <td v-for="target in states" :key="target.id"><el-checkbox :disabled="source.id===target.id" :model-value="source.id!==target.id && !source.reject_status_ids?.includes(target.id)" :aria-label="source.name + ' → ' + target.name" @change="allowed=>emit('change',source,target.id,Boolean(allowed))" /></td>
    </tr></tbody>
  </table></div>
</template>
<style scoped>
.transition-matrix-scroll {overflow:auto;max-height:460px;margin:16px 0;}
.transition-matrix {border-collapse:separate;border-spacing:0;table-layout:fixed;font-size:13px;line-height:20px;isolation:isolate;}
.transition-matrix th,.transition-matrix td {border-right:1px solid var(--el-border-color-lighter);border-bottom:1px solid var(--el-border-color-lighter);padding:8px;text-align:center;}
.transition-matrix tr>*:first-child {border-left:1px solid var(--el-border-color-lighter);}
.transition-matrix thead th {border-top:1px solid var(--el-border-color-lighter);position:sticky;top:0;z-index:2;}
.matrix-source-column {width:192px;}.matrix-target-column {width:96px;}
.transition-matrix th {background:var(--el-fill-color-extra-light);font-weight:400;}
.transition-matrix td {position:relative;z-index:0;background:var(--el-bg-color);}
.transition-matrix tbody th,.transition-matrix .matrix-corner {position:sticky;left:0;text-align:left;z-index:3;box-shadow:1px 0 var(--el-border-color-light);}
.transition-matrix .matrix-corner {z-index:4;}
.transition-matrix :deep(.el-tag) {max-width:100%;height:auto;min-height:24px;white-space:normal;line-height:20px;overflow-wrap:anywhere;}
.transition-matrix :deep(.el-tag__content) {min-width:0;white-space:normal;}
.matrix-corner span {display:block;line-height:20px;}.matrix-corner span:first-child {text-align:right;}
.initial-state {margin-left:8px;}
</style>
