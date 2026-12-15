<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { api, run } from "../api";
import { state, clone } from "../store";
import type { Template, Task, TaskType } from "../types";
import DynamicFields from "./DynamicFields.vue";
const props = defineProps<{ modelValue: boolean; template?: Template }>(),
  emit = defineEmits<{
    (e: "update:modelValue", v: boolean): void;
    (e: "saved"): void;
  }>();
const form = ref<Template>(),
  busy = ref(false);
const types = computed(() =>
  Object.values(
    Object.fromEntries(
      [
        ...state.types.filter((t) => !t.project_id),
        ...(form.value?.payload.types || []),
      ].map((t) => [t.id, t]),
    ),
  ),
);
watch(
  () => props.modelValue,
  (v) => {
    if (v && props.template) form.value = clone(props.template);
  },
);
function type(id: string) {
  return types.value.find((t) => t.id === id);
}
function add() {
  if (!form.value) return;
  form.value.payload.tasks.push({
    id: crypto.randomUUID().replaceAll("-", ""),
    title: "",
    type_id: types.value[0]?.id || "",
    duration: 1,
    duration_unit: "days",
    start:
      form.value.payload.tasks.map((t) => t.start).sort()[0] ||
      "2000-01-03T09:00",
    dependencies: [],
    fields: {},
    description: "",
    priority: "normal",
    iteration: "",
    access_mode: "inherit",
    allowed_roles: [],
  } as unknown as Task);
}
async function save() {
  busy.value = true;
  await run(async () => {
    const f = form.value!;
    f.payload.types = types.value.filter((t) =>
      f.payload.tasks.some((task) => task.type_id === t.id),
    );
    await api("/templates/" + f.id, "PATCH", {
      name: f.name,
      payload: f.payload,
    });
    emit("update:modelValue", false);
    emit("saved");
  }, "模板已保存");
  busy.value = false;
}
</script>
<template>
  <el-dialog
    :model-value="modelValue"
    title="编辑项目模板"
    width="1000"
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
    ><el-form v-if="form" label-position="top"
      ><el-form-item label="模板名称" required
        ><el-input v-model="form.name" /></el-form-item
      ><el-form-item label="模板描述"
        ><el-input v-model="form.payload.project.description" type="textarea"
      /></el-form-item>
      <h3>模板任务</h3>
      <div v-for="(t, i) in form.payload.tasks" :key="t.id" class="schema">
        <div class="row">
          <el-input v-model="t.title" placeholder="任务标题" /><el-select
            v-model="t.type_id"
            @change="t.fields = {}"
            ><el-option
              v-for="ty in types"
              :key="ty.id"
              :label="ty.name"
              :value="ty.id" /></el-select
          ><el-button
            link
            type="danger"
            @click="form.payload.tasks.splice(i, 1)"
            >删除任务</el-button
          >
        </div>
        <div class="form-grid">
          <el-form-item label="标准工期"
            ><el-input-number v-model="t.duration" :min="0.01" /></el-form-item
          ><el-form-item label="单位"
            ><el-select v-model="t.duration_unit"
              ><el-option label="工作日" value="days" /><el-option
                label="小时"
                value="hours" /></el-select></el-form-item
          ><el-form-item label="前置任务" class="full"
            ><el-select v-model="t.dependencies" multiple
              ><el-option
                v-for="p in form.payload.tasks.filter((x) => x.id !== t.id)"
                :key="p.id"
                :label="p.title || '未命名任务'"
                :value="p.id" /></el-select
          ></el-form-item>
        </div>
        <DynamicFields
          :definitions="type(t.type_id)?.fields || []"
          v-model="t.fields"
        />
      </div>
      <el-button @click="add">＋ 添加任务</el-button></el-form
    ><template #footer
      ><el-button @click="emit('update:modelValue', false)">取消</el-button
      ><el-button type="primary" :loading="busy" @click="save"
        >保存模板</el-button
      ></template
    ></el-dialog
  >
</template>
