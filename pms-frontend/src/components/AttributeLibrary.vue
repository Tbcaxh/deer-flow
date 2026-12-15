<script setup lang="ts">
import { fieldTypeNames } from "../utils/labels";
import { ref, onMounted, computed } from "vue";
import { api, run } from "../api";
import { clone } from "../store";
import type { FieldDef } from "../types";
import DynamicFields from "./DynamicFields.vue";
import type { FieldRow } from "../types";
import SchemaEditor from "./SchemaEditor.vue";
const props=withDefaults(defineProps<{scope?:"task"|"project"}>(),{scope:"task"});
const subject=computed(()=>props.scope==="project"?"项目":"任务");
const endpoint=computed(()=>"/"+props.scope+"-attributes");
interface Attribute {
  id: string;
  definition: FieldDef;
  active: number;
  _version: number;
}
const preview = ref<FieldDef>();
const sample = ref<FieldRow>({});
function showPreview(definition: FieldDef) {
  preview.value = clone(definition);
  sample.value = definition.type === "table" ? { [definition.key]: [{}] } : {};
}
const rows = ref<Attribute[]>([]),
  current = ref<Attribute>(),
  open = ref(false),
  definitions = ref<FieldDef[]>([]),
  active = ref(true);
async function load() {
  rows.value = await api(endpoint.value);
}
onMounted(() => run(load));
function edit(a?: Attribute) {
  current.value = a;
  definitions.value = [
    a
      ? clone(a.definition)
      : { key: "f_" + crypto.randomUUID().slice(0, 8), name: "", type: "text" },
  ];
  active.value = a ? !!a.active : true;
  open.value = true;
}
async function save() {
  await run(async () => {
    if (definitions.value.length !== 1) throw new Error("每次维护一个"+subject.value+"属性");
    await api(
      current.value
        ? endpoint.value+"/" + current.value.id
        : endpoint.value,
      current.value ? "PATCH" : "POST",
      {
        definition: definitions.value[0],
        active: active.value,
        _version: current.value?._version,
      },
    );
    open.value = false;
    await load();
  }, subject.value+"属性已保存");
}
</script>
<template>
<div class="section-head">
    <h2>{{subject}}属性库</h2>
    <el-button type="primary" @click="edit()">创建{{subject}}属性</el-button>
  </div>
  <p v-if="scope==='task'" class="hint">
    编号、附件、计划线由任务原生功能提供，无需重复创建。维护可复用属性，再在任务类型中选择。更新属性库不覆盖已使用类型的定义和任务数据；可在类型中手动采用新版定义。
  </p>
  <p v-if="scope==='project'" class="hint">统一维护项目属性的名称、类型和选项，项目基本资料从此处选择填写。停用后不能新增选择；已有项目的定义和值保留。</p>
  <el-table :data="rows"
    ><el-table-column label="属性名称"
      ><template #default="{ row }">{{
        row.definition.name
      }}</template></el-table-column
    ><el-table-column label="类型"
      ><template #default="{ row }">{{
        fieldTypeNames[row.definition.type] || "其他"
      }}</template></el-table-column
    ><el-table-column label="状态"
      ><template #default="{ row }">{{
        row.active ? "可选" : "已停用"
      }}</template></el-table-column
    ><el-table-column label="操作"
      ><template #default="{ row }"
        ><el-button link type="primary" @click="edit(row as Attribute)"
          >维护属性</el-button
        ><el-button link type="primary" @click="showPreview(row.definition)"
          >预览填写效果</el-button
        ></template
      ></el-table-column
    ></el-table
  >
  <el-dialog v-model="open" :title="'维护'+subject+'属性'" width="1000"
    ><el-alert
      title="属性名称、标识和类型必填；下拉属性必须设置选项。必填规则在使用属性时设置。已建属性的标识和类型不可更改。"
      :closable="false"
    /><SchemaEditor v-model="definitions" single library hide-keys /><el-switch
      v-model="active"
      :active-text="scope==='project'?'可被项目选择':'可被任务类型选择'"
    /><template #footer
      ><el-button @click="open = false">取消</el-button
      ><el-button type="primary" @click="save">保存属性</el-button></template
    ></el-dialog
  >
  <el-dialog
    :model-value="!!preview"
    title="属性填写预览"
    width="900"
    @close="preview = undefined"
  >
    <p class="hint">与任务编辑页使用相同控件，可试填；试填内容不会保存。</p>
    <el-form label-position="top"
      ><DynamicFields v-if="preview" :definitions="[preview]" v-model="sample"
    /></el-form>
    <template #footer
      ><el-button @click="showPreview(preview!)">重置试填</el-button
      ><el-button type="primary" @click="preview = undefined"
        >关闭预览</el-button
      ></template
    >
  </el-dialog>
</template>
