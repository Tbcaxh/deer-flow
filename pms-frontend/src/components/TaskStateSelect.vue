<script setup lang="ts">
import {computed} from 'vue';
import type {TaskState} from '../types';
import {taskStateColor} from '../utils/labels';

defineOptions({inheritAttrs:false});
const props=withDefaults(defineProps<{
  modelValue?:string|null;
  states?:TaskState[];
  disabled?:boolean;
  disabledStateIds?:string[];
}>(),{states:()=>[],disabledStateIds:()=>[]});
const emit=defineEmits<{
  (event:'update:modelValue',value:string):void;
  (event:'change',value:string):void;
}>();
const selectedColor=computed(()=>taskStateColor(props.states.find(state=>state.id===props.modelValue)));
</script>

<template>
  <el-select v-bind="$attrs" class="task-state-select" :model-value="modelValue" :disabled="disabled"
    @update:model-value="value=>emit('update:modelValue',value)" @change="value=>emit('change',value)">
    <template #label="{label}"><span class="task-state-selected" :style="{color:selectedColor,WebkitTextFillColor:selectedColor}">{{label}}</span></template>
    <el-option v-for="state in states" :key="state.id" :value="state.id" :label="state.name"
      :class="{'task-state-option-selected':state.id===modelValue}" :style="{color:taskStateColor(state)}" :disabled="disabledStateIds.includes(state.id)"/>
  </el-select>
</template>

<style scoped>
.task-state-option-selected{background:var(--el-color-primary-light-9)}
.task-state-option-selected.is-hovering,.task-state-option-selected:hover{background:var(--el-color-primary-light-9)}
</style>
