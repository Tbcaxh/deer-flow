<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { Delete, DocumentAdd, Filter, Plus, Search, Tickets } from "@element-plus/icons-vue";
import UserSelect from "../UserSelect.vue";
import { state } from "../../store";
import { useLocalPage } from "../../utils/useLocalPage";
import {
  aspiceApi,
  peopleLabel,
  resultNames,
  statusColors,
  statusNames,
  testCasePrefixes,
  testProcesses,
  testTypeOptions,
  type ItemStatus,
  type TestCase,
  type TestProcess,
  type WorkItem,
} from "../../utils/aspiceApi";

type FilterField = "id" | "title" | "type" | "process" | "result" | "status" | "links" | "rev" | "owner";
type FilterOperator = "contains" | "in" | "not_in" | "eq" | "neq" | "empty" | "not_empty";
type FilterJoin = "and" | "or";
interface SelectOption { value: string; label: string }
interface FilterFieldDefinition { value: FilterField; label: string; kind: "text" | "enum"; options?: SelectOption[] }
interface FilterCondition { key: number; field: FilterField; operator: FilterOperator; value: string }

const props = defineProps<{ projectId: string; process: TestProcess; refreshKey: number }>();
const emit = defineEmits<{ openItem: [kind: "req" | "tc", id: string]; changed: [] }>();
const items = ref<TestCase[]>([]);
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
const requirementOptions = ref<WorkItem[]>([]);
const requirementLoading = ref(false);
// 验证过程决定编号前缀（SYS-TC / SWE-TC / HWE-TC），创建时必选且创建后不可改换。
const form = reactive({ title: "", verifies: "", process: props.process as TestProcess, test_type: ["可选项1"] as string[], description: "", result: "" as "" | "Passed" | "Running" | "Failed", owners: [] as string[] });
const previewPrefix = computed(() => testCasePrefixes[form.process as TestProcess] || "");
const meta = computed(() => testProcesses[props.process]);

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
const processOptions = Object.entries(testProcesses).map(([value, item]) => ({ value, label: `${value} · ${item.name}` }));
const typeOptions = testTypeOptions.map(value => ({ value, label: value }));
const resultOptions = ["Running", "Passed", "Failed"].map(value => ({ value, label: resultNames[value] }));
const filterFields: FilterFieldDefinition[] = [
  { value: "id", label: "编号", kind: "text" },
  { value: "title", label: "标题", kind: "text" },
  { value: "type", label: "类型", kind: "enum", options: typeOptions },
  { value: "process", label: "验证过程", kind: "enum", options: processOptions },
  { value: "result", label: "执行结果", kind: "enum", options: resultOptions },
  { value: "status", label: "状态", kind: "enum", options: statusOptions },
  { value: "links", label: "关联条目", kind: "text" },
  { value: "rev", label: "版本", kind: "text" },
  { value: "owner", label: "负责人", kind: "enum" },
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

function fieldText(item: TestCase, field: FilterField): string {
  switch (field) {
    case "id": return item.id || "";
    case "title": return item.title || "";
    case "type": return item.test_type || "";
    case "process": return `${item.process || ""} ${testProcesses[item.process]?.name || ""}`;
    case "result": return resultNames[item.result || ""] || item.result || "";
    case "status": return statusNames[item.status] || item.status || "";
    case "links": return `${item.verifies || ""} ${item.verifies_title || ""}`;
    case "rev": return item.rev || "";
    case "owner": return (item.owner_names || []).join("、");
  }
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
function enumValue(item: TestCase, field: FilterField): string {
  if (field === "type") return item.test_type || "";
  if (field === "process") return item.process || "";
  if (field === "result") return item.result || "";
  if (field === "status") return item.status || "";
  return fieldText(item, field);
}
function splitValues(raw: string) {
  return raw.split(/[、,，]/).map(part => part.trim().toLocaleLowerCase()).filter(Boolean);
}
function matchesCondition(item: TestCase, condition: FilterCondition) {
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
function searchText(item: TestCase) {
  return [
    item.id,
    item.title,
    item.test_type,
    item.process,
    testProcesses[item.process]?.name,
    ...(item.owner_names || []),
  ].join(" ").toLocaleLowerCase();
}
const rows = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  return items.value.filter(item => {
    if (keyword && !searchText(item).includes(keyword)) return false;
    if (!appliedConditions.value.length) return true;
    const matches = appliedConditions.value.map(condition => matchesCondition(item, condition));
    return appliedJoin.value === "or" ? matches.some(Boolean) : matches.every(Boolean);
  });
});
// 行选中与本地分页：数据全量加载后按 20 条/页展示，筛选变化回到第一页并清空选择。
const { page, pageSize, pagedRows, selected: selectedRows } = useLocalPage(rows);

let sequence = 0;
async function load() {
  if (!props.projectId) return;
  const request = ++sequence;
  loading.value = true;
  error.value = "";
  try {
    const result = await aspiceApi.listTestCases({ project_id: props.projectId, process: props.process });
    if (request === sequence) items.value = result.items;
  } catch (reason) {
    if (request === sequence) error.value = reason instanceof Error ? reason.message : "测试用例加载失败";
  } finally {
    if (request === sequence) loading.value = false;
  }
}
function prepareRows() {
  document.querySelectorAll<HTMLTableRowElement>(`[data-aspice-test-table="${props.process}"] .el-table__body-wrapper tbody tr`).forEach((row, index) => {
    row.tabIndex = 0;
    row.dataset.itemIndex = String(index);
    row.setAttribute("aria-label", `打开测试用例 ${pagedRows.value[index]?.id || ""}`);
  });
}
function onTableKeydown(event: KeyboardEvent) {
  if (event.key !== "Enter") return;
  const row = (event.target as HTMLElement).closest("tr[data-item-index]");
  if (!row || event.target !== row) return;
  event.preventDefault();
  const item = pagedRows.value[Number((row as HTMLTableRowElement).dataset.itemIndex)];
  if (item) emit("openItem", "tc", item.id);
}
function open(row: unknown, _column?: unknown, event?: Event) {
  // 点选复选框只切换行选中，不触发行点击打开详情。
  if (event && (event.target as HTMLElement).closest(".el-checkbox")) return;
  const item = row as TestCase;
  if (item?.id) emit("openItem", "tc", item.id);
}
async function searchRequirements(value: string) {
  requirementLoading.value = true;
  try {
    requirementOptions.value = (await aspiceApi.listWorkItems({ project_id: props.projectId, q: value.trim() })).items;
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : "验证需求加载失败");
  } finally {
    requirementLoading.value = false;
  }
}
function showCreate() {
  Object.assign(form, { title: "", verifies: "", process: props.process, test_type: ["可选项1"], description: "", result: "", owners: [] });
  requirementOptions.value = [];
  creating.value = true;
  void searchRequirements("");
}
async function create() {
  if (!form.title.trim() || saving.value) return;
  saving.value = true;
  let created: TestCase | undefined;
  try {
    created = await aspiceApi.createTestCase({
      project_id: props.projectId,
      title: form.title.trim(),
      verifies: form.verifies || undefined,
      process: form.process,
      test_type: form.test_type,
      description: form.description,
      owner: form.owners,
    });    if (form.result) await aspiceApi.updateTestCase(props.projectId, created.id, { result: form.result });
    creating.value = false;
    ElMessage.success(`${created.id} 创建成功`);
    await load();
    emit("changed");
    emit("openItem", "tc", created.id);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "用例创建失败";
    if (created) {
      ElMessage.warning(`用例 ${created.id} 已创建，但执行结果保存失败：${message}`);
      creating.value = false;
      await load();
      emit("changed");
    } else ElMessage.error(message);
  } finally {
    saving.value = false;
  }
}

onMounted(load);
onUnmounted(() => { sequence++; });
watch(() => [props.projectId, props.process, props.refreshKey], load);
// 筛选或刷新导致行集变化：回到第一页并清空行选中，再重挂键盘可达性。
watch(rows, () => { void nextTick(prepareRows); }, { flush: "post" });
// 翻页后行集替换，重新标注行索引与无障碍名称。
watch(page, () => { void nextTick(prepareRows); }, { flush: "post" });
</script>

<template>
  <div class="aspice-page">
    <div class="aspice-page-head">
      <span class="aspice-process-tag" :class="meta.tone">{{ process }}</span>
      <div><h1><el-icon><Tickets /></el-icon>{{ meta.name }}</h1><p class="aspice-description">{{ process }} {{ meta.name }}</p></div>
      <div class="aspice-actions aspice-list-actions">
        <el-popover v-model:visible="filterOpen" placement="bottom-start" :width="760" trigger="click" popper-class="aspice-filter-popover" @show="syncDraftFilters">
          <template #reference>
            <el-button :icon="Filter" :class="{ 'is-filtering': activeFilterCount }" aria-label="配置测试用例组合筛选条件">
              筛选<span v-if="activeFilterCount" class="aspice-filter-count">{{ activeFilterCount }}</span>
            </el-button>
          </template>
          <div class="aspice-filter-panel aspice-filter-builder" @click.stop>
            <div class="aspice-filter-head">
              <strong>测试用例筛选</strong>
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
        <el-input v-model="query" class="aspice-search" :prefix-icon="Search" clearable placeholder="搜索编号、标题、类型或负责人" aria-label="实时搜索当前测试用例列表" />
        <el-button type="primary" :icon="Plus" @click="showCreate">新建</el-button>
      </div>
    </div>
    <el-alert v-if="error" class="aspice-load-error" :title="error" type="error" show-icon :closable="false" />
    <section class="aspice-card" style="overflow:hidden">
      <el-table :data="pagedRows" v-loading="loading" row-key="id" class="aspice-table" :data-aspice-test-table="process" empty-text="没有符合筛选条件的测试用例" @row-click="open" @selection-change="(value: unknown) => selectedRows = value as TestCase[]" @keydown="onTableKeydown">
        <el-table-column type="selection" width="42" />
        <el-table-column label="编号" width="130" fixed><template #default="{ row }"><button class="aspice-link aspice-number" @click.stop="open(row)">{{ row.id }}</button></template></el-table-column>
        <el-table-column prop="title" label="标题" min-width="230" show-overflow-tooltip />
        <el-table-column label="验证需求" width="130"><template #default="{ row }"><button v-if="row.verifies" class="aspice-link aspice-number" @click.stop="emit('openItem', 'req', row.verifies)">{{ row.verifies }}</button><span v-else>—</span></template></el-table-column>
        <el-table-column prop="test_type" label="用例类型" width="110" />
        <el-table-column label="验证过程" width="105"><template #default="{ row }"><span class="aspice-process-tag" :class="testProcesses[row.process as TestProcess]?.tone">{{ row.process }}</span></template></el-table-column>
        <el-table-column label="执行结果" width="140"><template #default="{ row }">{{ resultNames[row.result || ''] }}</template></el-table-column>
        <el-table-column label="状态" width="105"><template #default="{ row }"><span class="aspice-status" :style="{ '--status-color': statusColors[row.status as ItemStatus] }">{{ statusNames[row.status as ItemStatus] }}</span></template></el-table-column>
        <el-table-column prop="rev" label="版本" width="76" />
        <el-table-column label="负责人" min-width="110"><template #default="{ row }">{{ peopleLabel(row.owner_names) }}</template></el-table-column>
      </el-table>
      <div class="aspice-table-foot">
        <span>当前结果 {{ rows.length }} 条测试用例<template v-if="selectedRows.length"> · 已选 {{ selectedRows.length }} 条</template> · 按编号从小到大排序，已废弃用例保留在列表中</span>
        <el-pagination v-if="rows.length > pageSize" v-model:current-page="page" :page-size="pageSize" :total="rows.length" layout="prev, pager, next, jumper" small background />
      </div>
    </section>

    <el-dialog v-model="creating" title="新建测试用例" width="min(640px,94vw)" :close-on-click-modal="false">
      <el-form label-position="top" @submit.prevent="create"><div class="aspice-form-grid">
        <el-form-item label="ID" class="span-2"><el-input :model-value="`${previewPrefix}-001（预览，前缀由验证过程决定，保存后生成，不可填写）`" disabled /></el-form-item>
        <el-form-item label="标题" required class="span-2"><el-input v-model="form.title" maxlength="200" show-word-limit placeholder="请输入用例标题" /></el-form-item>
        <el-form-item label="验证需求" class="span-2"><el-select v-model="form.verifies" filterable remote clearable :remote-method="searchRequirements" :loading="requirementLoading" placeholder="搜索并选择需求编号或标题" style="width:100%"><el-option v-for="item in requirementOptions" :key="item.id" :label="`${item.id} · ${item.title}`" :value="item.id" /></el-select></el-form-item>
        <el-form-item label="验证过程"><el-select v-model="form.process" style="width:100%"><el-option v-for="(item, key) in testProcesses" :key="key" :label="`${key} · ${item.name}`" :value="key" /></el-select></el-form-item>
        <el-form-item label="用例类型"><el-select v-model="form.test_type" multiple style="width:100%" placeholder="选择用例类型，可多选"><el-option v-for="option in testTypeOptions" :key="option" :label="option" :value="option" /></el-select></el-form-item>
        <el-form-item label="执行结果"><el-select v-model="form.result" style="width:100%"><el-option v-for="(label, key) in resultNames" :key="key || 'empty'" :label="label" :value="key" /></el-select></el-form-item>
        <el-form-item label="负责人"><UserSelect v-model="form.owners" multiple clearable placeholder="选择负责人，可多选" style="width:100%" /></el-form-item>
        <el-form-item label="描述" class="span-2"><el-input v-model="form.description" type="textarea" :rows="4" placeholder="填写前置条件、测试步骤与预期结果" /></el-form-item>
      </div></el-form>
      <template #footer><el-button @click="creating=false">取消</el-button><el-button type="primary" :disabled="!form.title.trim()" :loading="saving" @click="create">保存</el-button></template>
    </el-dialog>
  </div>
</template>
