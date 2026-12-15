<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { Delete, Document, DocumentAdd, Filter, Plus, Reading, Search } from "@element-plus/icons-vue";
import UserSelect from "../UserSelect.vue";
import { state } from "../../store";
import { useLocalPage } from "../../utils/useLocalPage";
import {
  aspiceApi,
  categoryLabel,
  categoryOptions,
  functionChainOptions,
  peopleLabel,
  priorityLabel,
  priorityOptions,
  reqSourceOptions,
  requirementTypes,
  statusColors,
  statusNames,
  type ItemStatus,
  type RequirementType,
  type WorkItem,
} from "../../utils/aspiceApi";

type FilterField = "id" | "title" | "type" | "status" | "priority" | "links" | "rev" | "owner" | "source";
type FilterOperator = "contains" | "in" | "not_in" | "eq" | "neq" | "empty" | "not_empty";
type FilterJoin = "and" | "or";
interface SelectOption { value: string; label: string }
interface FilterFieldDefinition { value: FilterField; label: string; kind: "text" | "enum"; options?: SelectOption[] }
interface FilterCondition { key: number; field: FilterField; operator: FilterOperator; value: string }

const props = defineProps<{ projectId: string; type: RequirementType; refreshKey: number }>();
const emit = defineEmits<{ openItem: [kind: "req", id: string]; changed: []; review: [ids: string[]] }>();
const items = ref<WorkItem[]>([]);
const loading = ref(false);
const error = ref("");
const query = ref("");
const filterOpen = ref(false);
const draftJoin = ref<FilterJoin>("and");
const appliedJoin = ref<FilterJoin>("and");
const draftConditions = ref<FilterCondition[]>([]);
const appliedConditions = ref<FilterCondition[]>([]);
const creating = ref(false);
const saving = ref(false);
const form = reactive({
  title: "", description: "", category: "function", priority: "P2", owners: [] as string[], source: "",
  function_chain: [] as string[], req_source: [] as string[],
});
// 预览编号：同类需求最大序号 + 1，仅作提示，真实编号以保存时服务端生成结果为准。
const previewId = computed(() => {
  const max = items.value.reduce((top, item) => Math.max(top, Number(item.id.split("-").pop()) || 0), 0);
  return `${props.type}-${String(max + 1).padStart(3, "0")}`;
});
const meta = computed(() => requirementTypes[props.type]);

// 操作符集合与文案对齐 PMS 任务筛选（TaskList）。
const textOperators: SelectOption[] = [
  { value: "contains", label: "包含" },
  { value: "in", label: "属于任一" },
  { value: "not_in", label: "不属于任一" },
  { value: "eq", label: "等于" },
  { value: "neq", label: "不等于" },
  { value: "empty", label: "为空" },
  { value: "not_empty", label: "非空" },
];
const enumOperators: SelectOption[] = [
  { value: "eq", label: "等于" },
  { value: "neq", label: "不等于" },
  { value: "empty", label: "为空" },
  { value: "not_empty", label: "非空" },
];
const statusOptions = Object.entries(statusNames).map(([value, label]) => ({ value, label }));
const filterFields: FilterFieldDefinition[] = [
  { value: "id", label: "编号", kind: "text" },
  { value: "title", label: "标题", kind: "text" },
  { value: "type", label: "类型", kind: "enum", options: categoryOptions },
  { value: "status", label: "状态", kind: "enum", options: statusOptions },
  { value: "priority", label: "优先级", kind: "enum", options: priorityOptions },
  { value: "links", label: "关联条目", kind: "text" },
  { value: "rev", label: "版本", kind: "text" },
  { value: "owner", label: "负责人", kind: "enum" },
  { value: "source", label: "来源", kind: "text" },
];

let conditionSequence = 0;
function fieldDefinition(field: FilterField) {
  return filterFields.find(fieldDefinition => fieldDefinition.value === field) || filterFields[0];
}
function operatorsFor(condition: FilterCondition) {
  return fieldDefinition(condition.field).kind === "enum" ? enumOperators : textOperators;
}
function optionsFor(condition: FilterCondition): SelectOption[] {
  if (condition.field === "owner") return state.users.map(user => ({ value: user.id, label: user.name }));
  return fieldDefinition(condition.field).options || [];
}
function isEnumCondition(condition: FilterCondition) {
  return fieldDefinition(condition.field).kind === "enum";
}
function requiresValue(condition: FilterCondition) {
  return !["empty", "not_empty"].includes(condition.operator);
}
function cloneConditions(conditions: FilterCondition[]) {
  return conditions.map(condition => ({ ...condition }));
}
function syncDraftFilters() {
  draftConditions.value = cloneConditions(appliedConditions.value);
  draftJoin.value = appliedJoin.value;
}
function addCondition() {
  draftConditions.value.push({ key: ++conditionSequence, field: "id", operator: "contains", value: "" });
}
function removeCondition(key: number) {
  draftConditions.value = draftConditions.value.filter(condition => condition.key !== key);
}
function onFieldChange(condition: FilterCondition) {
  condition.operator = isEnumCondition(condition) ? "eq" : "contains";
  condition.value = "";
}
function cancelFilters() {
  filterOpen.value = false;
}
function applyFilters() {
  const incomplete = draftConditions.value.some(condition => requiresValue(condition) && !condition.value.trim());
  if (incomplete) {
    ElMessage.warning("请填写完整的筛选条件，或将不需要的条件删除");
    return;
  }
  appliedConditions.value = cloneConditions(draftConditions.value);
  appliedJoin.value = draftJoin.value;
  filterOpen.value = false;
}
const activeFilterCount = computed(() => appliedConditions.value.length);

function linkedText(item: WorkItem) {
  return [...(item.up || []), ...(item.down || []), ...(item.tests || [])]
    .map(link => `${link.id} ${link.title || ""}`)
    .join("、");
}
function fieldText(item: WorkItem, field: FilterField): string {
  switch (field) {
    case "id": return item.id || "";
    case "title": return item.title || "";
    case "type": return categoryLabel(item.category);
    case "status": return statusNames[item.status] || item.status || "";
    case "priority": return priorityLabel(item.priority);
    case "links": return linkedText(item);
    case "rev": return item.rev || "";
    case "owner": return (item.owner_names || []).join("、");
    case "source": return item.source || "";
  }
}
function enumValue(item: WorkItem, field: FilterField): string {
  if (field === "type") {
    const label = categoryLabel(item.category);
    return categoryOptions.find(option => option.label === label)?.value || item.category || "";
  }
  if (field === "priority") {
    const label = priorityLabel(item.priority);
    return priorityOptions.find(option => label === option.value)?.value || item.priority || "";
  }
  if (field === "status") return item.status || "";
  return fieldText(item, field);
}
// 负责人为多选：筛选条件按「任一负责人」匹配比较值（等于=包含该人，不等于=不包含该人）。
function matchesPeople(owners: string[], condition: FilterCondition) {
  const expected = condition.value.trim();
  switch (condition.operator) {
    case "eq": return owners.includes(expected);
    case "neq": return !owners.includes(expected);
    case "empty": return !owners.length;
    case "not_empty": return owners.length > 0;
    default: return true;
  }
}
function splitValues(raw: string) {
  return raw.split(/[、,，]/).map(part => part.trim().toLocaleLowerCase()).filter(Boolean);
}
function matchesCondition(item: WorkItem, condition: FilterCondition) {
  if (condition.field === "owner") return matchesPeople(item.owners || [], condition);
  const actual = (isEnumCondition(condition) ? enumValue(item, condition.field) : fieldText(item, condition.field)).trim();
  const actualLower = actual.toLocaleLowerCase();
  const expected = condition.value.trim().toLocaleLowerCase();
  switch (condition.operator) {
    case "contains": return actualLower.includes(expected);
    case "in": return splitValues(condition.value).includes(actualLower);
    case "not_in": return !splitValues(condition.value).includes(actualLower);
    case "eq": return actualLower === expected;
    case "neq": return actualLower !== expected;
    case "empty": return !actual;
    case "not_empty": return !!actual;
  }
}
function searchText(item: WorkItem) {
  return [
    item.id,
    item.title,
    item.type,
    meta.value.name,
    meta.value.en,
    item.category,
    categoryLabel(item.category),
    ...(item.owner_names || []),
  ].join(" ").toLocaleLowerCase();
}
const rows = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  // 已废弃只是状态而不是删除：已废弃条目保留在列表中，可用状态筛选单独查看。
  return items.value.filter(item => {
    if (keyword && !searchText(item).includes(keyword)) return false;
    if (!appliedConditions.value.length) return true;
    const matches = appliedConditions.value.map(condition => matchesCondition(item, condition));
    return appliedJoin.value === "or" ? matches.some(Boolean) : matches.every(Boolean);
  });
});
// 行选中与本地分页：数据全量加载后按 20 条/页展示，筛选变化回到第一页并清空选择。
const { page, pageSize, pagedRows, selected: selectedRows } = useLocalPage(rows);
// 发起评审：仅当所选需求全部为编辑完成状态时可用。
const reviewable = computed(() => selectedRows.value.length > 0 && selectedRows.value.every(item => item.status === "written"));
function startReview() {
  if (!reviewable.value) return;
  emit("review", selectedRows.value.map(item => item.id));
  selectedRows.value = [];
}

let sequence = 0;
async function load() {
  if (!props.projectId) return;
  const request = ++sequence;
  loading.value = true;
  error.value = "";
  try {
    const result = await aspiceApi.listWorkItems({ project_id: props.projectId, type: props.type });
    if (request === sequence) items.value = result.items;
  } catch (reason) {
    if (request === sequence) error.value = reason instanceof Error ? reason.message : "需求列表加载失败";
  } finally {
    if (request === sequence) loading.value = false;
  }
}
function prepareRows() {
  document.querySelectorAll<HTMLTableRowElement>(`[data-aspice-req-table="${props.type}"] .el-table__body-wrapper tbody tr`).forEach((row, index) => {
    row.tabIndex = 0;
    row.dataset.itemIndex = String(index);
    row.setAttribute("aria-label", `打开需求 ${pagedRows.value[index]?.id || ""}`);
  });
}
function onTableKeydown(event: KeyboardEvent) {
  if (event.key !== "Enter") return;
  const row = (event.target as HTMLElement).closest("tr[data-item-index]");
  if (!row || event.target !== row) return;
  event.preventDefault();
  const item = pagedRows.value[Number((row as HTMLTableRowElement).dataset.itemIndex)];
  if (item) emit("openItem", "req", item.id);
}
function open(row: unknown, _column?: unknown, event?: Event) {
  // 点选复选框只切换行选中，不触发行点击打开详情。
  if (event && (event.target as HTMLElement).closest(".el-checkbox")) return;
  const item = row as WorkItem;
  if (item?.id) emit("openItem", "req", item.id);
}
function showCreate() {
  Object.assign(form, { title: "", description: "", category: "function", priority: "P2", owners: [], source: "", function_chain: [], req_source: [] });
  creating.value = true;
}
async function create() {
  if (!form.title.trim() || !form.description.trim() || saving.value) return;
  saving.value = true;
  try {
    const created = await aspiceApi.createWorkItem({
      project_id: props.projectId,
      type: props.type,
      title: form.title.trim(),
      description: form.description,
      category: form.category,
      priority: form.priority,
      owner: form.owners,
      source: form.source,
      function_chain: form.function_chain,
      req_source: form.req_source,
    });
    creating.value = false;
    ElMessage.success(`${created.id} 创建成功`);
    await load();
    emit("changed");
    emit("openItem", "req", created.id);
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : "需求创建失败");
  } finally {
    saving.value = false;
  }
}

onMounted(load);
onUnmounted(() => { sequence++; });
watch(() => [props.projectId, props.type, props.refreshKey], load);
// 筛选或刷新导致行集变化：回到第一页并清空行选中，再重挂键盘可达性。
watch(rows, () => { void nextTick(prepareRows); }, { flush: "post" });
// 翻页后行集替换，重新标注行索引与无障碍名称。
watch(page, () => { void nextTick(prepareRows); }, { flush: "post" });
</script>

<template>
  <div class="aspice-page">
    <div class="aspice-page-head">
      <span class="aspice-process-tag" :class="meta.tone">{{ meta.process }}</span>
      <div><h1><el-icon><Document /></el-icon>{{ meta.name }}</h1><p class="aspice-description">{{ meta.process }} {{ meta.name }}</p></div>
      <div class="aspice-actions aspice-list-actions">
        <el-button :icon="Reading" :disabled="!reviewable" :title="selectedRows.length && !reviewable ? '所选需求包含非「编辑完成」状态的条目，无法发起评审' : '将所选需求组成一次评审'" @click="startReview">发起评审</el-button>
        <el-popover v-model:visible="filterOpen" placement="bottom-start" :width="760" trigger="click" popper-class="aspice-filter-popover" @show="syncDraftFilters">
          <template #reference>
            <el-button :icon="Filter" :class="{ 'is-filtering': activeFilterCount }" aria-label="配置需求组合筛选条件">
              筛选<span v-if="activeFilterCount" class="aspice-filter-count">{{ activeFilterCount }}</span>
            </el-button>
          </template>
          <div class="aspice-filter-panel aspice-filter-builder" @click.stop>
            <div class="aspice-filter-head">
              <strong>需求筛选</strong>
              <el-button text class="aspice-filter-close" aria-label="关闭筛选" @click="filterOpen=false">×</el-button>
            </div>
            <div class="aspice-filter-logic">
              <el-radio-group v-model="draftJoin" aria-label="筛选条件逻辑">
                <el-radio-button value="and">同时满足（且）</el-radio-button>
                <el-radio-button value="or">满足任一（或）</el-radio-button>
              </el-radio-group>
            </div>
            <p v-if="!draftConditions.length" class="aspice-filter-empty">尚未添加筛选条件。</p>
            <div v-for="(condition, index) in draftConditions" :key="condition.key" class="aspice-filter-condition">
              <span class="aspice-filter-condition-index">{{ index + 1 }}</span>
              <el-select v-model="condition.field" :teleported="false" aria-label="筛选属性" @change="onFieldChange(condition)">
                <el-option v-for="field in filterFields" :key="field.value" :label="field.label" :value="field.value" />
              </el-select>
              <el-select v-model="condition.operator" :teleported="false" aria-label="筛选比较方式">
                <el-option v-for="operator in operatorsFor(condition)" :key="operator.value" :label="operator.label" :value="operator.value" />
              </el-select>
              <el-select v-if="isEnumCondition(condition)" v-model="condition.value" :teleported="false" :disabled="!requiresValue(condition)" filterable clearable placeholder="选择比较值" aria-label="筛选比较值">
                <el-option v-for="option in optionsFor(condition)" :key="option.value" :label="option.label" :value="option.value" />
              </el-select>
              <el-input v-else v-model="condition.value" :disabled="!requiresValue(condition)" clearable placeholder="比较值；多值以顿号分隔" aria-label="筛选比较值" />
              <el-button text class="aspice-filter-delete" :icon="Delete" :aria-label="`移除第 ${index + 1} 个筛选条件`" @click="removeCondition(condition.key)" />
            </div>
            <el-button class="aspice-filter-add" text type="primary" :icon="DocumentAdd" @click="addCondition">增加筛选条件</el-button>
            <div class="aspice-filter-footer">
              <span class="aspice-spacer" />
              <el-button @click="cancelFilters">取消</el-button>
              <el-button type="primary" @click="applyFilters">确认</el-button>
            </div>
          </div>
        </el-popover>
        <el-input v-model="query" class="aspice-search" :prefix-icon="Search" clearable placeholder="搜索编号、标题、类型或负责人" aria-label="实时搜索当前需求列表" />
        <el-button type="primary" :icon="Plus" @click="showCreate">新建</el-button>
      </div>
    </div>
    <el-alert v-if="error" class="aspice-load-error" :title="error" type="error" show-icon :closable="false" />
    <section class="aspice-card" style="overflow:hidden">
      <el-table :data="pagedRows" v-loading="loading" row-key="id" class="aspice-table" :data-aspice-req-table="type" empty-text="没有符合筛选条件的需求" @row-click="open" @selection-change="(value: unknown) => selectedRows = value as WorkItem[]" @keydown="onTableKeydown">
        <el-table-column type="selection" width="42" />
        <el-table-column label="编号" width="120" fixed><template #default="{ row }"><button class="aspice-link aspice-number" @click.stop="open(row)">{{ row.id }}</button></template></el-table-column>
        <el-table-column prop="title" label="标题" min-width="260" show-overflow-tooltip />
        <el-table-column prop="category" label="类别" min-width="120"><template #default="{ row }">{{ categoryLabel(row.category) }}</template></el-table-column>
        <el-table-column label="状态" width="110"><template #default="{ row }"><span class="aspice-status" :style="{ '--status-color': statusColors[row.status as ItemStatus] }">{{ statusNames[row.status as ItemStatus] }}</span></template></el-table-column>
        <el-table-column label="优先级" width="90"><template #default="{ row }">{{ priorityLabel(row.priority) }}</template></el-table-column>
        <el-table-column prop="rev" label="版本" width="80" />
        <el-table-column label="负责人" min-width="120"><template #default="{ row }">{{ peopleLabel(row.owner_names) }}</template></el-table-column>
      </el-table>
      <div class="aspice-table-foot">
        <span>当前结果 {{ rows.length }} 条需求<template v-if="selectedRows.length"> · 已选 {{ selectedRows.length }} 条</template> · 按编号从小到大排序，已废弃条目保留在列表中</span>
        <el-pagination v-if="rows.length > pageSize" v-model:current-page="page" :page-size="pageSize" :total="rows.length" layout="prev, pager, next, jumper" small background />
      </div>
    </section>

    <!-- 居中于平台页面；内容高度控制在视口内，不出现上下滚动 -->
    <el-dialog v-model="creating" :title="`新建${meta.name}`" width="min(640px,94vw)" align-center :close-on-click-modal="false">
      <el-form label-position="top" class="reqd-create" @submit.prevent="create">
        <el-form-item label="ID"><el-input :model-value="`${previewId}（预览，保存后生成，不可填写）`" disabled /></el-form-item>
        <el-form-item label="标题" required><el-input v-model="form.title" maxlength="200" show-word-limit placeholder="请输入需求标题" /></el-form-item>
        <div class="reqd-create-props">
          <el-form-item label="功能域"><el-select v-model="form.function_chain" multiple style="width:100%" placeholder="可多选"><el-option v-for="item in functionChainOptions" :key="item.value" :label="item.label" :value="item.value" /></el-select></el-form-item>
          <el-form-item label="需求类型"><el-select v-model="form.category" style="width:100%"><el-option v-for="option in categoryOptions" :key="option.value" :label="option.label" :value="option.value" /></el-select></el-form-item>
          <el-form-item label="负责人"><UserSelect v-model="form.owners" multiple clearable placeholder="选择负责人，可多选" style="width:100%" /></el-form-item>
          <el-form-item label="优先级"><el-select v-model="form.priority" style="width:100%"><el-option v-for="option in priorityOptions" :key="option.value" :label="option.value" :value="option.value" /></el-select></el-form-item>
          <el-form-item label="需求来源" class="span-2"><el-select v-model="form.req_source" multiple style="width:100%" placeholder="可多选"><el-option v-for="item in reqSourceOptions" :key="item.value" :label="item.label" :value="item.value" /></el-select></el-form-item>
        </div>
        <el-form-item label="描述" required><el-input v-model="form.description" type="textarea" :rows="4" placeholder="填写需求背景、触发条件与期望结果" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="creating=false">取消</el-button><el-button type="primary" :disabled="!form.title.trim() || !form.description.trim()" :loading="saving" @click="create">保存</el-button></template>
    </el-dialog>
  </div>
</template>
