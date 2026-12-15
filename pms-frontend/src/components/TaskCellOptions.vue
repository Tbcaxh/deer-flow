<script setup lang="ts">
import {computed,ref} from 'vue';
export interface CellOption {value:string;label:string;disabled?:boolean;color?:string}
const props=defineProps<{modelValue?:string|string[]|null;options:CellOption[];label:string;disabled?:boolean;multiple?:boolean;clearable?:boolean;loading?:boolean}>();
const emit=defineEmits<{'update:modelValue':[value:string|string[]|null]}>();
const query=ref('');
const visible=computed(()=>props.options.filter(option=>option.label.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())));
function selected(value:string){return Array.isArray(props.modelValue)?props.modelValue.includes(value):props.modelValue===value;}
function choose(value:string){if(props.disabled)return;if(props.multiple){const values=Array.isArray(props.modelValue)?props.modelValue:[];emit('update:modelValue',selected(value)?values.filter(item=>item!==value):[...values,value]);}else if(!selected(value))emit('update:modelValue',value);}
</script>
<template>
  <div class="task-cell-options">
    <el-input v-if="options.length>8" v-model="query" :disabled="disabled" :aria-label="'搜索'+label" placeholder="搜索" clearable/>
    <div class="task-cell-option-list" role="listbox" :aria-label="label" :aria-multiselectable="multiple || undefined" :aria-busy="disabled">
      <button v-for="option in visible" :key="option.value" type="button" role="option" class="task-cell-option" :class="{'is-selected':selected(option.value)}" :aria-selected="selected(option.value)" :disabled="disabled || option.disabled" @click="choose(option.value)">
        <span :style="option.color?{color:option.color}:undefined"><slot name="option" :option="option">{{option.label}}</slot></span><span v-if="selected(option.value)" class="option-check" aria-hidden="true">✓</span>
      </button>
      <p v-if="!visible.length" class="task-cell-empty">{{ loading ? '加载中…' : '没有可选项' }}</p>
    </div>
    <button v-if="clearable && (Array.isArray(modelValue)?modelValue.length:!!modelValue)" type="button" class="task-cell-clear" :disabled="disabled" @click="emit('update:modelValue',multiple?[]:null)">清除选择</button>
  </div>
</template>
<style scoped>
.task-cell-options{display:flex;flex-direction:column;gap:8px}.task-cell-option-list{max-height:320px;overflow:auto}.task-cell-option{display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;min-height:32px;border:0;border-radius:4px;padding:4px 12px;background:transparent;color:var(--el-text-color-primary);font:inherit;text-align:left;cursor:pointer}.task-cell-option:hover,.task-cell-option:focus-visible{background:var(--el-fill-color-light)}.task-cell-option.is-selected{background:var(--el-color-primary-light-9)}.task-cell-option:disabled{cursor:not-allowed;opacity:.5}.option-check{color:var(--el-color-primary)}.task-cell-clear{border:0;border-top:1px solid var(--el-border-color-light);padding:8px 12px 0;background:transparent;color:var(--el-text-color-secondary);font:inherit;text-align:left;cursor:pointer}.task-cell-empty{margin:0;padding:8px 12px;color:var(--el-text-color-secondary)}
</style>
