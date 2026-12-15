<script setup lang="ts">
import {defineAsyncComponent} from "vue";
import RichTextContent from "./RichTextContent.vue";
import TaskDatePicker from './TaskDatePicker.vue';
const RichTextEditor=defineAsyncComponent(()=>import("./RichTextEditor.vue"));
import type { FieldDef, FieldValue } from "../types";
defineProps<{
  field: FieldDef;
  modelValue: FieldValue | undefined;
  disabled?: boolean;
  teleported?: boolean;
  imagePreview?: boolean;
}>();
const emit = defineEmits<{
  (e: "update:modelValue", value: FieldValue): void;
  (e: "change", value: FieldValue): void;
}>();
</script>
<template>
  <RichTextContent v-if="field.type === 'richtext' && disabled" :value="typeof modelValue === 'string' ? modelValue : ''" :image-preview="imagePreview"/><RichTextEditor v-else-if="field.type === 'richtext'" :model-value="typeof modelValue === 'string' ? modelValue : ''" :label="field.name" :disabled="disabled" @update:model-value="value=>emit('update:modelValue',value)"/><el-checkbox
    v-else-if="field.type === 'checkbox'"
    :model-value="!!modelValue"
    :disabled="disabled"
    @update:model-value="
      (v: boolean | string | number) => emit('update:modelValue', !!v)
    "
  /><el-select
    v-else-if="field.type === 'select'"
    :teleported="teleported ?? true"
    :model-value="modelValue"
    clearable
    :disabled="disabled"
    @update:model-value="(v: string) => emit('update:modelValue', v)"
    @change="(v: string) => emit('change', v)"
    ><el-option
      v-for="o in field.options"
      :key="o"
      :value="o"
      :label="o" /></el-select
  ><TaskDatePicker v-else-if="field.type==='datetime'" :model-value="typeof modelValue==='string'?modelValue:null" :disabled="disabled" :label="field.name" @update:model-value="v=>emit('update:modelValue',v)"/><el-date-picker
    v-else-if="field.type === 'date'"
    :model-value="typeof modelValue === 'string' ? modelValue : undefined"
    value-format="YYYY-MM-DD"
    :disabled="disabled"
    @update:model-value="(v: string) => emit('update:modelValue', v)"
  /><el-input-number
    v-else-if="['integer', 'decimal', 'percent'].includes(field.type)"
    :model-value="typeof modelValue === 'number' ? modelValue : undefined"
    :precision="field.type === 'integer' ? 0 : undefined"
    :min="field.type === 'percent' ? 0 : undefined"
    :max="field.type === 'percent' ? 100 : undefined"
    :disabled="disabled"
    @update:model-value="
      (v: number | undefined) => emit('update:modelValue', v ?? null)
    "
  /><el-input
    v-else
    :model-value="typeof modelValue === 'string' ? modelValue : ''"
    :disabled="disabled"
    @update:model-value="(v: string) => emit('update:modelValue', v)"
  />
</template>
