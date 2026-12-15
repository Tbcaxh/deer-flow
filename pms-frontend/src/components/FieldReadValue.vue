<script setup lang="ts">
import {computed} from 'vue';
import type {FieldDef,FieldValue,FieldRow} from '../types';
import RichTextContent from './RichTextContent.vue';
const props=defineProps<{field:FieldDef;value?:FieldValue}>();
const empty=computed(()=>props.value===undefined||props.value===null||props.value==='');
const rows=computed(()=>Array.isArray(props.value)?props.value as FieldRow[]:[]);
const text=computed(()=>props.field.type==='checkbox'?(props.value?'是':'否'):props.field.type==='percent'?String(props.value)+'%':props.field.type==='datetime'?String(props.value).replace('T',' '):String(props.value));
</script>
<template><span v-if="empty" class="field-empty">未填写</span><RichTextContent v-else-if="field.type==='richtext'" :value="String(value)"/><el-table v-else-if="field.type==='table'" :data="rows" size="small" border><el-table-column v-for="column in field.columns||[]" :key="column.key" :label="column.name" min-width="120"><template #default="{row}"><FieldReadValue :field="column" :value="row[column.key]"/></template></el-table-column></el-table><span v-else class="field-read-value">{{text}}</span></template>
<style scoped>.field-read-value{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7}.field-empty{color:var(--el-text-color-placeholder)}</style>
