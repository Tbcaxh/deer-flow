<script setup lang="ts">
import { ref } from "vue";
import FieldDataSource from "./FieldDataSource.vue";
import DynamicFields from "./DynamicFields.vue";
import type { FieldRow } from "../types";
import type { FieldDef } from "../types";
import { state } from "../store";
const preview = ref<FieldDef>();
const sample = ref<FieldRow>({});
function showPreview(field: FieldDef) {
  preview.value = field;
  sample.value = field.type === "table" ? { [field.key]: [{}] } : {};
}
const props = defineProps<{
  modelValue: FieldDef[];
  columns?: boolean;
  single?: boolean;
  library?: boolean;
  hideKeys?:boolean;
}>();
const emit = defineEmits<{
  (e: "update:modelValue", value: FieldDef[]): void;
}>();
const names: Record<FieldDef["type"], string> = {
  text: "文本",
  richtext: "富文本",
  integer: "整数",
  decimal: "小数",
  percent: "百分比",
  date: "日期",
  datetime: "日期时间",
  checkbox: "复选框",
  select: "下拉框",
  table: "表格 / Checklist",
};
function add() {
  emit("update:modelValue", [
    ...props.modelValue,
    { key: "f_" + crypto.randomUUID().slice(0, 8), name: "", type: "text" },
  ]);
}
function update(index: number, patch: Partial<FieldDef>) {
  emit(
    "update:modelValue",
    props.modelValue.map((f, i) => (i === index ? { ...f, ...patch } : f)),
  );
}
function preset(index: number) {
  update(index, {
    columns: [
      { key: "item", name: "检查项目", type: "text" },
      { key: "done", name: "完成状态", type: "checkbox" },
      {
        key: "confirmer",
        name: "确认人",
        type: "select",
        options: state.users.map((u) => u.name),
      },
    ],
  });
}
</script>
<template>
  <div v-for="(f, i) in modelValue" :key="f.key" class="schema" :class="{'schema-without-keys':hideKeys}">
    <div class="schema-controls">
      <el-input
        :model-value="f.name"
        placeholder="* 属性名称"
        aria-label="属性名称（必填）"
        @update:model-value="(v: string) => update(i, { name: v })"
      /><el-input v-if="!hideKeys"
        :model-value="f.key"
        placeholder="* 属性标识"
        aria-label="属性标识（必填）"
        @change="(v: string) => update(i, { key: v })"
      /><el-select
        :model-value="f.type"
        @update:model-value="(v: FieldDef['type']) => update(i, { type: v })"
        ><el-option
          v-for="(label, key) in names"
          v-show="!columns || key !== 'table'"
          :key="key"
          :value="key"
          :label="label" /></el-select
      ><el-checkbox
        v-if="!library"
        :model-value="f.required"
        @update:model-value="
          (v: boolean | string | number) => update(i, { required: !!v })
        "
        >必填</el-checkbox
      ><el-button
        v-if="!single"
        link
        type="danger"
        @click="
          emit(
            'update:modelValue',
            modelValue.filter((_, j) => j !== i),
          )
        "
        >删除</el-button
      >
    </div>
    <el-button
      v-if="f.type !== 'table'"
      link
      type="primary"
      @click="showPreview(f)"
      >预览填写效果</el-button
    >
    <FieldDataSource v-if="f.type==='select'" :field="f" @update="patch=>update(i,patch)" /><template v-if="f.type === 'table' && !columns"
      ><div class="section-head">
        <b>表格列</b><el-button @click="showPreview(f)">预览表格</el-button>
      </div>
      <el-divider /><SchemaEditor
        :model-value="f.columns || []"
        columns
        :hide-keys="hideKeys"
        :library="library"
        @update:model-value="(v) => update(i, { columns: v })"
      /><el-button size="small" @click="preset(i)"
        >使用检查清单列</el-button
      ></template
    >
  </div>
  <el-dialog
    :model-value="!!preview"
    title="属性填写预览"
    width="900"
    append-to-body
    @close="preview = undefined"
  >
    <p class="hint">按当前定义预览，试填内容仅用于预览，不会保存到任务。</p>
    <el-form label-position="top"
      ><DynamicFields
        v-if="preview"
        :definitions="[{ ...preview, name: preview.name || '未命名属性' }]"
        v-model="sample"
    /></el-form>
    <template #footer
      ><el-button
        @click="
          sample = preview?.type === 'table' ? { [preview.key]: [{}] } : {}
        "
        >重置试填</el-button
      ><el-button type="primary" @click="preview = undefined"
        >关闭预览</el-button
      ></template
    >
  </el-dialog>
  <el-button v-if="!single" @click="add"
    >＋ 添加{{ columns ? "列" : "属性" }}</el-button
  >
</template>

<style scoped>.schema-without-keys{padding:14px 16px;background:var(--el-bg-color);border:1px solid var(--el-border-color-light);border-radius:6px;margin-bottom:12px}.schema-without-keys>.schema-controls{display:grid;grid-template-columns:minmax(180px,1fr) 200px auto auto;gap:12px;align-items:center}.schema-without-keys>.el-button{margin-top:8px;font-size:12px}@media(max-width:700px){.schema-without-keys>.schema-controls{grid-template-columns:minmax(0,1fr) 150px}.schema-without-keys .el-checkbox{margin:0}}</style>