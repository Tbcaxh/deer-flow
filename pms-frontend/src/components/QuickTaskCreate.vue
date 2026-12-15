<script setup lang="ts">
import {ref,onMounted,nextTick} from 'vue';
import type {TaskType} from '../types';
import {quickCreateKey} from '../utils/quickTaskCreation';
const props=defineProps<{title:string;typeId:string;types:TaskType[];parentTitle?:string;busy?:boolean;error?:string;uncertain?:boolean;missing?:string[]}>();
const emit=defineEmits<{(event:'update:title',value:string):void;(event:'update:typeId',value:string):void;(event:'save'):void;(event:'cancel'):void;(event:'details'):void;(event:'refresh'):void}>();
const input=ref<{focus:()=>void}>(),composing=ref(false);
function keydown(event:KeyboardEvent){if((event.target as HTMLElement)?.closest('.el-select'))return;const action=quickCreateKey(event,composing.value);if(!action||(action==='save'&&(event.target as HTMLElement)?.closest('button')))return;event.preventDefault();event.stopPropagation();if(props.busy)return;if(action==='cancel')emit('cancel');else if(!props.uncertain)emit('save');}
onMounted(()=>nextTick(()=>input.value?.focus()));
</script>
<template>
  <div class="quick-task-create" @click.stop @pointerdown.stop @keydown="keydown">
    <div class="quick-task-input-row">
      <el-input ref="input" :model-value="title" :disabled="busy" maxlength="300" :aria-label="parentTitle?'子任务标题':'新任务标题'" :placeholder="parentTitle?'添加子任务，按 Enter 保存':'添加任务，按 Enter 保存'" @update:model-value="value=>emit('update:title',value)" @compositionstart="composing=true" @compositionend="composing=false"/>
      <el-select class="quick-task-type" :model-value="typeId" :disabled="busy" aria-label="新任务类型" @update:model-value="value=>emit('update:typeId',value)"><el-option v-for="type in types" :key="type.id" :value="type.id" :label="(type.icon||'✓')+' '+type.name"/></el-select>
    </div>
    <p v-if="parentTitle" class="quick-task-parent">添加到：{{parentTitle}}</p>
    <p v-if="error" class="quick-task-error" role="alert">{{error}}</p>
    <div class="quick-task-secondary"><span v-if="missing?.length">还需填写：{{missing.join('、')}}</span><span v-else-if="busy" role="status">正在创建…</span><el-button v-if="uncertain" link type="primary" @click="emit('refresh')">刷新核对</el-button><el-button v-else link type="primary" :disabled="busy" @click="emit('details')">补充信息</el-button></div>
  </div>
</template>
<style scoped>
.quick-task-create{width:min(480px,100%);min-width:0;padding:4px 0;font-size:13px;line-height:20px;white-space:normal}
.quick-task-input-row{display:flex;align-items:center;gap:8px;min-width:0}
.quick-task-input-row>.el-input{flex:1;min-width:0}.quick-task-type{flex:0 0 120px;min-width:0;width:120px}
.quick-task-parent,.quick-task-error{margin:4px 0 0;overflow-wrap:anywhere}.quick-task-parent,.quick-task-secondary{color:var(--el-text-color-secondary);font-size:12px;line-height:18px}.quick-task-error{color:var(--el-color-danger)}
.quick-task-secondary:empty{display:none}.quick-task-secondary{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:4px}.quick-task-secondary>.el-button{font-size:12px;padding:0;height:auto}

</style>
