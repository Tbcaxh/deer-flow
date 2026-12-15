<script setup lang="ts">
import UserDisplay from "./UserDisplay.vue";
import { ref, watch, computed } from "vue";
import { Link, Delete, Plus } from "@element-plus/icons-vue";
import { api, run } from "../api";
import { userName, formatDate } from "../store";
import type { Project, Task } from "../types";
const props = defineProps<{ task: Task; project: Project;targetTypeId?:string;relationId?:string;relationName?:string }>();
const emit = defineEmits<{
  (e: "changed"): void;
  (e: "create"): void;
  (e: "open", id: string): void;
}>();
const links = ref<Task[]>([]),
  target = ref(""),
  busy = ref(false);
const candidates = computed(() =>
  props.project.tasks.filter(
    (t) => t.id !== props.task.id && (!props.targetTypeId||t.type_id===props.targetTypeId) && (props.relationId ? t.type_id===props.targetTypeId : (props.project.types.find(type=>type.id===props.task.type_id)?.related_type_ids || []).includes(t.type_id)) && !links.value.some((l) => l.id === t.id),
  ),
);
const targetType=computed(()=>props.project.types.find(t=>t.id===props.targetTypeId));
async function load() {
  const data=await api<Task[]>("/tasks/"+props.task.id+"/links?relation_id="+encodeURIComponent(props.relationId||''));links.value=data.filter(t=>!props.targetTypeId||t.type_id===props.targetTypeId);
}
watch(
  () => [props.task.id, props.task._version,props.targetTypeId,props.relationId],
  () => run(load),
  { immediate: true },
);
async function add() {
  if (!target.value) return;
  busy.value = true;
  await run(async () => {
    await api("/tasks/" + props.task.id + "/links", "POST", {
      target_id: target.value,
      _version: props.task._version,
      relation_id: props.relationId || "",
    });
    target.value = "";
    await load();
    emit("changed");
  }, "任务已关联");
  busy.value = false;
}
async function remove(task: Task) {
  await run(async () => {
    await api("/tasks/" + props.task.id + "/links/" + task.id, "DELETE", {
      _version: props.task._version,
      relation_id: props.relationId || "",
    });
    await load();
    emit("changed");
  }, "任务关联已解除");
}
function status(task: Task) {
  return (
    props.project.types
      .find((t) => t.id === task.type_id)
      ?.states.find((s) => s.id === task.status)?.name || task.status
  );
}
</script>
<template>
  <div class="section-head">
    <h3>
      <el-icon><Link /></el-icon> {{relationName||targetType?.name||'关联任务'}}
      <el-tag size="small">{{ links.length }}</el-tag>
    </h3>
    <el-button v-if="task.can_edit && (targetTypeId ? project.creatable_type_ids?.includes(targetTypeId) : project.creatable_type_ids?.some(id=>(project.types.find(t=>t.id===task.type_id)?.related_type_ids||[]).includes(id)))" type="primary" @click="emit('create')">＋ 创建{{targetType?.name||'关联任务'}}</el-button>
  </div>
  <p class="hint">
    根据后台任务类型关联规则，选择当前项目中你有权查看的任务。普通关联不改变任务排期，前置与后置条件在依赖关系中设置。
  </p>
  <div v-if="task.can_edit" class="toolbar">
    <el-select
      v-model="target"
      filterable
      placeholder="选择要关联的任务"
      aria-label="选择关联任务"
      ><el-option
        v-for="t in candidates"
        :key="t.id"
        :label="t.title"
        :value="t.id" /></el-select
    ><el-button
      type="primary"
      :icon="Plus"
      :disabled="!target"
      :loading="busy"
      @click="add"
      >关联任务</el-button
    >
  </div>
  <el-table :data="links"
    ><el-table-column type="index" label="序号" width="60" /><el-table-column
      label="任务名称"
      min-width="220"
      ><template #default="{ row }"
        ><el-button link type="primary" @click="emit('open', row.id)">{{
          row.title
        }}</el-button></template
      ></el-table-column
    ><el-table-column label="状态" width="110"
      ><template #default="{ row }"
        ><el-tag size="small">{{ status(row as Task) }}</el-tag></template
      ></el-table-column
    ><el-table-column label="负责人" width="100"
      ><template #default="{ row }"><UserDisplay :user-id="row.owner"/></template></el-table-column
    ><el-table-column label="截止时间" min-width="140"
      ><template #default="{ row }">{{
        formatDate(row.due)
      }}</template></el-table-column
    ><el-table-column v-if="task.can_edit" label="操作" width="110"
      ><template #default="{ row }"
        ><el-popconfirm
          title="解除此关联？任务本身会保留。"
          @confirm="remove(row as Task)"
          ><template #reference
            ><el-button link type="danger" :icon="Delete"
              >解除关联</el-button
            ></template
          ></el-popconfirm
        ></template
      ></el-table-column
    ></el-table
  >
</template>
