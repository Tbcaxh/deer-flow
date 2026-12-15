<script setup lang="ts">
import UserDisplay from "./UserDisplay.vue";
import { ref, watch, onBeforeUnmount } from "vue";
import { useRouter } from "vue-router";
import { api } from "../api";
import { userName, formatDate } from "../store";
interface Result {
  id: string;
  title: string;
  project_id: string;
  project_name: string;
  owner: string;
  due: string;
}
const searchInput=ref<{focus:()=>void}>();
function focusSearch(){searchInput.value?.focus();}
const props = defineProps<{ modelValue: boolean; projectId?: string }>();
const emit = defineEmits<{ (e: "update:modelValue", value: boolean): void }>();
const router = useRouter(),
  query = ref(""),
  within = ref(false),
  items = ref<Result[]>([]),
  total = ref(0),
  page = ref(1),
  busy = ref(false),
  error = ref("");
let sequence = 0;
async function search() {
  const serial = ++sequence;
  error.value = "";
  if (!query.value.trim()) {
    items.value = [];
    total.value = 0;
    busy.value = false;
    return;
  }
  busy.value = true;
  try {
    const params = new URLSearchParams({
      q: query.value.trim(),
      offset: String((page.value - 1) * 30),
    });
    if (within.value && props.projectId)
      params.set("project_id", props.projectId);
    const result = await api<{ items: Result[]; total: number }>(
      "/tasks/search?" + params,
    );
    if (serial === sequence) {
      items.value = result.items;
      total.value = result.total;
    }
  } catch (e) {
    if (serial === sequence)
      error.value = e instanceof Error ? e.message : "搜索失败";
  } finally {
    if (serial === sequence) busy.value = false;
  }
}
watch(
  () => props.modelValue,
  (value) => {
    if (value) {
      within.value = !!props.projectId;
      query.value = "";
      items.value = [];
      total.value = 0;
      page.value = 1;
      error.value = "";
    } else {
      sequence++;

    }
  },
);
watch(within, () => {page.value=1;void search();});
function submitSearch(){if(page.value!==1)page.value=1;else void search();}
watch(page, search);
onBeforeUnmount(() => {
  sequence++;

});
function open(row: Result) {
  // Keep the search dialog and its query, page and results behind the task detail.
  void router.push({
    path: "/project/" + row.project_id,
    query: { task: row.id },
  });
}
</script>
<template>
  <el-dialog
    :model-value="modelValue"
    class="task-search-dialog"
    @opened="focusSearch"
    :title="within ? '项目内任务搜索' : '全局任务搜索'"
    width="850"
    @update:model-value="(v) => emit('update:modelValue', v)"
    ><el-input
      ref="searchInput"
      v-model="query"
      autofocus
      clearable
      maxlength="100"
      aria-label="搜索任务标题或编号"
      placeholder="输入任务标题、编号或 ID，回车搜索"
      @keyup.enter="submitSearch" @clear="submitSearch" /><el-switch
      v-if="projectId"
      v-model="within"
      active-text="仅当前项目"
      style="margin: 12px 0" />
    <p class="hint task-search-hint">仅搜索你有权查看的任务。</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <el-table
      class="task-search-results"
      v-loading="busy"
      :data="items"
      @row-click="open"
      empty-text="输入关键词查找任务"
      ><el-table-column
        prop="title"
        label="任务名称"
        min-width="280"
      /><el-table-column
        prop="project_name"
        label="项目"
        min-width="150"
      ><template #default="{row}"><el-button link type="primary" class="task-search-project" @click.stop="emit('update:modelValue',false);router.push('/project/'+row.project_id)">{{row.project_name}}</el-button></template></el-table-column><el-table-column label="负责人" width="100"
        ><template #default="{ row }"><UserDisplay :user-id="row.owner"/></template></el-table-column
      ><el-table-column label="截止时间" width="155"
        ><template #default="{ row }">{{
          formatDate(row.due)
        }}</template></el-table-column
      ></el-table
    ><el-pagination
      v-if="total"
      v-model:current-page="page"
      :page-size="30"
      :total="total"
      layout="total,prev,pager,next"
  /></el-dialog>
</template>

<style scoped>
.task-search-results :deep(.el-table__cell){font-family:inherit;font-size:13px;font-weight:400;line-height:20px}
.task-search-results :deep(th.el-table__cell){font-size:14px;font-weight:500;line-height:22px}
.task-search-results :deep(.cell){line-height:20px}
.task-search-results :deep(.user-display){font-size:13px;line-height:20px;font-weight:400}
.task-search-results :deep(th.el-table__cell .cell){line-height:22px}
.task-search-project.el-button{max-width:100%;height:auto;padding:0;font-family:inherit;font-size:13px;font-weight:400;line-height:20px;white-space:normal;text-align:left}
.task-search-hint{font-size:12px;line-height:18px;font-weight:400;color:var(--el-text-color-secondary)}
.task-search-dialog :deep(.el-dialog__title){font-size:18px;line-height:26px;font-weight:600}
</style>
