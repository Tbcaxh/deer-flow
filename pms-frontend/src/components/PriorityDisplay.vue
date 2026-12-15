<script setup lang="ts">
import {computed} from 'vue';
import {Bottom,ArrowDownBold,Minus,ArrowUpBold,Top} from '@element-plus/icons-vue';
import {priorityRank} from "../utils/priorities";
import {priorityOptions} from '../store';
import {colorValue} from '../utils/colors';
import type {TaskType} from '../types';
const props=defineProps<{value?:string|number|null;type?:TaskType}>();
const options=computed(()=>priorityOptions(props.type));
const index=computed(()=>options.value.findIndex(option=>String(option.id)===String(props.value)));
const option=computed(()=>options.value[index.value]);
const icon=computed(()=>[Bottom,ArrowDownBold,Minus,ArrowUpBold,Top][Math.round(priorityRank(props.value,options.value))]||Minus);
</script>
<template><span class="priority-display" :style="option?{color:colorValue(option.color)}:undefined"><el-icon v-if="option" class="priority-symbol"  aria-hidden="true"><component :is="icon"/></el-icon><span>{{option?.name||'未设置'}}</span></span></template>
<style scoped>.priority-display{display:inline-flex;align-items:center;gap:5px;vertical-align:middle;white-space:nowrap}.priority-symbol{font-size:14px;flex:none}</style>
