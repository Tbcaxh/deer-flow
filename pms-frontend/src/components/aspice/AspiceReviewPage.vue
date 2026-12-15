<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { Back, CircleCheck, Document, Plus } from "@element-plus/icons-vue";
import {
  aspiceApi,
  formatAspiceDate,
  statusColors,
  statusNames,
  type AspiceBoundVersion,
  type ItemStatus,
  type ReviewDecision,
  type ReviewSessionDetail,
  type ReviewSessionItem,
  type ReviewSessionSummary,
  type WorkItem,
} from "../../utils/aspiceApi";

const RichTextEditor = defineAsyncComponent(() => import("../RichTextEditor.vue"));

const props = defineProps<{ projectId: string; refreshKey: number; kind: "req" | "tc"; prefill?: string[] }>();
const emit = defineEmits<{ openItem: [kind: "req" | "tc", id: string, bound?: AspiceBoundVersion]; changed: []; prefillConsumed: [] }>();

let sequence = 0;
const sessions = ref<ReviewSessionSummary[]>([]);
const loading = ref(false);
const error = ref("");
const creating = ref(false);
const creatingSession = ref(false);
const reviewTitle = ref("");
const selectedIds = ref<string[]>([]);
const writtenItems = ref<Pick<WorkItem, "id" | "title" | "status">[]>([]);
const itemLabel = computed(() => props.kind === "tc" ? "测试用例" : "需求");
const candidatesLoading = ref(false);
const current = ref<ReviewSessionDetail | null>(null);
const detailLoading = ref(false);
const deciding = ref(false);
const completing = ref(false);
const commentOpen = ref(false);
const commentTarget = ref("");
const commentBody = ref("");
const commentSaving = ref(false);

// 评审结果 = 条目裁决后的状态：发布 / 驳回 / 已废弃。
const decisionOptions: { value: ReviewDecision; label: string }[] = [
  { value: "released", label: statusNames.released },
  { value: "rejected", label: statusNames.rejected },
  { value: "obsolete", label: statusNames.obsolete },
];
const decisionLabel = (decision: ReviewDecision) => statusNames[decision];
const commentReady = computed(() => /<img[\s\S]*?>/i.test(commentBody.value) || commentBody.value.replace(/<[^>]+>/g, "").trim().length > 0);

const writtenOptions = computed(() =>
  writtenItems.value
    .filter(item => item.status === "written")
    .map(item => ({ value: item.id, label: `${item.id} · ${item.title}` }))
);
const pendingCount = computed(() => (current.value ? current.value.total - current.value.decided : 0));

async function loadSessions() {
  if (!props.projectId) return;
  const request = ++sequence;
  loading.value = true;
  error.value = "";
  try {
    const result = await aspiceApi.listReviews(props.projectId, props.kind);
    if (request === sequence) sessions.value = result.items;
  } catch (reason) {
    if (request === sequence) error.value = reason instanceof Error ? reason.message : "评审列表加载失败";
  } finally {
    if (request === sequence) loading.value = false;
  }
}
async function loadWrittenItems() {
  if (!props.projectId) return;
  candidatesLoading.value = true;
  writtenItems.value = [];
  try {
    const projectId = props.projectId;
    const result = props.kind === "tc"
      ? await aspiceApi.listTestCases({ project_id: projectId })
      : await aspiceApi.listWorkItems({ project_id: projectId, status: "written" });
    if (projectId === props.projectId) writtenItems.value = result.items;
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : `可评审${itemLabel.value}加载失败`);
  } finally {
    candidatesLoading.value = false;
  }
}
function showCreate(prefillIds?: string[]) {
  reviewTitle.value = "";
  // 需求列表勾选后带出的条目预填进候选；非编辑完成状态的条目提交时由后端拒绝。
  selectedIds.value = prefillIds ? [...new Set(prefillIds)] : [];
  creating.value = true;
  void loadWrittenItems();
}
async function createSession() {
  if (!reviewTitle.value.trim() || !selectedIds.value.length || creatingSession.value) return;
  creatingSession.value = true;
  try {
    const created = await aspiceApi.createReview({
      project_id: props.projectId,
      title: reviewTitle.value.trim(),
      items: [...new Set(selectedIds.value)].map(id => ({ kind: props.kind, id })),
    });
    creating.value = false;
    ElMessage.success(`评审「${created.title}」已创建，所选${itemLabel.value}已进入评审中`);
    current.value = created;
    await loadSessions();
    emit("changed");
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : "评审创建失败");
  } finally {
    creatingSession.value = false;
  }
}
// silent：静默刷新当前评审（例如详情弹窗保存后），不显示整页加载遮罩，也不离开当前评审。
async function openSession(id: string, silent = false) {
  if (!silent) detailLoading.value = true;
  try {
    const result = await aspiceApi.getReview(props.projectId, id);
    if (silent && current.value?.id !== id) return;
    current.value = result;
  } catch (reason) {
    if (!silent) ElMessage.error(reason instanceof Error ? reason.message : "评审详情加载失败");
  } finally {
    detailLoading.value = false;
  }
}
function backToList() { current.value = null; }
// 评审结果下拉：结论暂存，不改条目状态；点击「完成评审」时统一落状态。
async function decide(rawRow: unknown, decision: ReviewDecision) {
  const item = rawRow as ReviewSessionItem;
  if (deciding.value || !current.value || item.decision === decision) return;
  if (decision !== "released") {
    const confirmed = await ElMessageBox.confirm(
      `将 ${item.item_id} 的评审结果设为「${decisionLabel(decision)}」？结论暂存，点击「完成评审」后才会写入${itemLabel.value}状态。`,
      `确认${decisionLabel(decision)}`,
      { type: "warning", confirmButtonText: "确认", cancelButtonText: "取消" }
    ).then(() => true).catch(() => false);
    if (!confirmed) return;
  }
  deciding.value = true;
  try {
    current.value = await aspiceApi.decideReview(props.projectId, current.value.id, {
      item_id: item.item_id,
      item_kind: item.item_kind,
      decision,
    });
    ElMessage.success(`${item.item_id} 评审结果：${decisionLabel(decision)}（暂存，完成评审后生效）`);
    await loadSessions();
    emit("changed");
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : "评审裁决失败");
  } finally {
    deciding.value = false;
  }
}
function openComment(rawRow: unknown) {
  const item = rawRow as ReviewSessionItem;
  if (current.value?.status !== "open") return;
  commentTarget.value = item.item_id;
  commentBody.value = item.comment || "";
  commentOpen.value = true;
}
async function saveComment() {
  if (!commentReady.value || commentSaving.value || !current.value) return;
  commentSaving.value = true;
  try {
    current.value = await aspiceApi.saveReviewComment(props.projectId, current.value.id, {
      item_id: commentTarget.value,
      item_kind: props.kind,
      comment: commentBody.value.trim(),
    });
    commentOpen.value = false;
    ElMessage.success(`${commentTarget.value} 的评审意见已保存`);
    emit("changed");
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : "评审意见保存失败");
  } finally {
    commentSaving.value = false;
  }
}
async function uploadImage(file: File) {
  const result = await aspiceApi.uploadImage(props.projectId, file);
  return result.url;
}
// 点击条目行任意位置打开详情；下拉与按钮内部已阻止事件冒泡。
// 从评审打开的详情按评审绑定的版本只读展示：条目此后升版，评审里仍是绑定版本的内容。
function openItemRow(rawRow: unknown) {
  const item = rawRow as ReviewSessionItem;
  if (!item?.item_id || commentOpen.value) return;
  if (item.snapshot) emit("openItem", item.item_kind, item.item_id, { rev: item.rev, snapshot: item.snapshot });
  else emit("openItem", item.item_kind, item.item_id);
}
async function completeSession() {
  if (!current.value || completing.value) return;
  const confirmed = await ElMessageBox.confirm(
    `确认完成评审「${current.value.title}」？完成后已暂存的评审结果将统一写入${itemLabel.value}状态（发布/驳回/已废弃），评审锁定，不可再改。`,
    "完成评审",
    { type: "info", confirmButtonText: "完成评审", cancelButtonText: "取消" }
  ).then(() => true).catch(() => false);
  if (!confirmed) return;
  completing.value = true;
  try {
    current.value = await aspiceApi.completeReview(props.projectId, current.value.id);
    ElMessage.success(`评审已完成，评审结果已写入${itemLabel.value}状态`);
    await loadSessions();
    emit("changed");
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : "完成评审失败");
  } finally {
    completing.value = false;
  }
}

onMounted(() => {
  void loadSessions();
  // 从需求列表勾选「发起评审」进入时组件才挂载，因此必须在挂载时消费一次预填；
  // 消费后通知父级清空，避免切换评审对象重新挂载时再次弹出创建框。
  const ids = props.prefill;
  if (ids?.length) {
    showCreate(ids);
    emit("prefillConsumed");
  }
});
// 数据刷新（含从评审打开条目详情后的保存/访问）不离开当前评审：仅静默重新拉取；切换项目才回到列表。
let loadedProject = props.projectId;
watch(() => [props.projectId, props.refreshKey], () => {
  if (loadedProject !== props.projectId) { loadedProject = props.projectId; current.value = null; }
  void loadSessions();
  if (current.value) void openSession(current.value.id, true);
});
</script>

<template>
  <div class="aspice-page" v-loading="detailLoading">
    <div class="aspice-page-head">
      <span class="aspice-process-tag val">{{ kind === "tc" ? "TC-REVIEW" : "REQ-REVIEW" }}</span>
      <div><h1><el-icon><Document /></el-icon>{{ itemLabel }}评审</h1><p class="aspice-description">挑选编辑完成的{{ itemLabel }}并逐条评审</p></div>
      <!-- 返回列表 / 完成评审 与「发起评审」位于同一位置；工具栏插槽用于切换评审对象。 -->
      <div v-if="!current" class="aspice-actions"><slot name="toolbar" /><el-button type="primary" :icon="Plus" @click="showCreate()">发起评审</el-button></div>
      <div v-else class="aspice-actions aspice-review-actions">
        <el-button :icon="Back" @click="backToList">返回列表</el-button>
        <el-button
          v-if="current.status === 'open'"
          type="primary"
          :icon="CircleCheck"
          :disabled="pendingCount > 0"
          :loading="completing"
          :title="pendingCount > 0 ? `还有 ${pendingCount} 条${itemLabel}未选择评审结果` : '结束本次评审'"
          @click="completeSession"
        >完成评审</el-button>
      </div>
    </div>
    <el-alert v-if="error" class="aspice-load-error" :title="error" type="error" show-icon :closable="false" />

    <!-- 会话列表：点击任意一行进入该评审的条目列表 -->
    <section v-if="!current" class="aspice-card aspice-review-list" style="overflow:hidden">
      <el-table :data="sessions" v-loading="loading" class="aspice-review-table" empty-text="尚未发起评审，点击右上角「发起评审」开始" @row-click="(row: unknown) => openSession((row as ReviewSessionSummary).id)">
        <el-table-column prop="title" label="评审主题" min-width="220" show-overflow-tooltip />
        <el-table-column label="条目" width="110"><template #default="{ row }"><span class="aspice-review-count">{{ row.decided }} / {{ row.total }}</span></template></el-table-column>
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <span class="aspice-review-state" :class="row.status">{{ row.status === "open" ? "进行中" : "已完成" }}</span>
          </template>
        </el-table-column>
        <el-table-column label="发起人" width="120"><template #default="{ row }">{{ row.created_by_name || "—" }}</template></el-table-column>
        <el-table-column label="发起时间" width="150"><template #default="{ row }">{{ formatAspiceDate(row.created_at) }}</template></el-table-column>
        <el-table-column label="完成时间" width="150"><template #default="{ row }">{{ formatAspiceDate(row.completed_at) }}</template></el-table-column>
      </el-table>
    </section>

    <!-- 评审详情：点击条目行任意位置打开详情 -->
    <template v-else>
      <section class="aspice-card" style="overflow:hidden">
        <el-table :data="current.items" row-key="item_id" class="aspice-review-table" empty-text="本次评审没有条目" @row-click="openItemRow">
          <el-table-column label="编号" width="130" fixed>
            <template #default="{ row }"><span class="aspice-number">{{ row.item_id }}</span></template>
          </el-table-column>
          <el-table-column label="版本" width="90">
            <template #default="{ row }"><span class="aspice-review-rev">{{ row.rev || "—" }}</span></template>
          </el-table-column>
          <el-table-column prop="title" label="标题（评审绑定版本）" min-width="220" show-overflow-tooltip />
          <el-table-column label="状态" width="110">
            <template #default="{ row }">
              <span v-if="row.status" class="aspice-status" :style="{ '--status-color': statusColors[row.status as ItemStatus] }">{{ statusNames[row.status as ItemStatus] }}</span>
              <span v-else>—</span>
            </template>
          </el-table-column>
          <el-table-column label="评审结果" width="150">
            <template #default="{ row }">
              <span class="aspice-review-cell" @click.stop>
                <el-select
                  :model-value="row.decision"
                  :disabled="current.status !== 'open' || deciding"
                  :placeholder="current.status === 'open' ? '请选择' : '—'"
                  aria-label="评审结果"
                  @change="(value: ReviewDecision) => decide(row, value)"
                >
                  <el-option v-for="option in decisionOptions" :key="option.value" :label="option.label" :value="option.value" />
                </el-select>
              </span>
            </template>
          </el-table-column>
          <el-table-column label="评审人" width="120">
            <template #default="{ row }">
              <template v-if="row.decision">
                <div>{{ row.reviewed_by_name || "—" }}</div>
                <small class="aspice-review-time">{{ formatAspiceDate(row.reviewed_at) }}</small>
              </template>
              <span v-else>—</span>
            </template>
          </el-table-column>
          <el-table-column label="评审意见" width="150" fixed="right">
            <template #default="{ row }">
              <span class="aspice-review-cell" @click.stop>
                <el-button size="small" :disabled="current.status !== 'open'" :title="current.status !== 'open' ? '评审已完成，评审意见已锁定' : (row.comment ? '查看或修改评审意见' : '填写评审意见')" @click="openComment(row)">{{ row.comment ? "查看评审意见" : "评审意见" }}</el-button>
              </span>
            </template>
          </el-table-column>
        </el-table>
      </section>
      <p class="aspice-review-hint">评审结果只是暂存结论（发布 / 驳回 / 已废弃），评审期间{{ itemLabel }}始终保持「评审中」；点击「完成评审」后，暂存结论才统一写入{{ itemLabel }}状态并锁定。</p>
      <p class="aspice-review-hint">点击条目可查看评审绑定版本。{{ itemLabel }}此后升版，本次评审仍保留绑定版本。</p>
    </template>

    <!-- 发起评审 -->
    <el-dialog v-model="creating" :title="`发起${itemLabel}评审`" width="min(640px,94vw)" :close-on-click-modal="false">
      <el-form label-position="top" @submit.prevent="createSession">
        <el-form-item label="评审主题" required><el-input v-model="reviewTitle" maxlength="200" show-word-limit :placeholder="kind === 'tc' ? '例如：系统验证用例第一轮评审' : '例如：系统需求第一轮评审'" /></el-form-item>
        <el-form-item :label="`选择${itemLabel}（仅编辑完成状态，可多选）`" required>
          <el-select v-model="selectedIds" v-loading="candidatesLoading" multiple filterable clearable :placeholder="`选择需要评审的${itemLabel}`" style="width:100%">
            <el-option v-for="option in writtenOptions" :key="option.value" :label="option.label" :value="option.value" />
          </el-select>
          <p v-if="kind === 'tc'" class="aspice-review-candidates-hint">发起前须填写验证过程，并关联本项目的系统、软件或硬件需求。</p>
          <p class="aspice-review-candidates-hint">共 {{ writtenOptions.length }} 条编辑完成的{{ itemLabel }}可选，创建后所选{{ itemLabel }}自动进入「评审中」。</p>
        </el-form-item>
      </el-form>
      <template #footer><el-button @click="creating=false">取消</el-button><el-button type="primary" :disabled="!reviewTitle.trim() || !selectedIds.length" :loading="creatingSession" @click="createSession">发起评审</el-button></template>
    </el-dialog>

    <!-- 评审意见：富文本（与 PMS 任务一致的工具栏），保存后同步到条目详情的「评审记录」 -->
    <el-dialog v-model="commentOpen" :title="`评审意见 · ${commentTarget}`" width="min(760px,92vw)" top="12vh" append-to-body :close-on-click-modal="false">
      <RichTextEditor v-model="commentBody" label="评审意见" :upload-image="uploadImage" />
      <p class="aspice-form-hint">支持富文本，可粘贴或上传图片（单张不超过 5MB）；完成评审后可在{{ itemLabel }}详情中查看。</p>
      <template #footer>
        <el-button @click="commentOpen=false">取消</el-button>
        <el-button type="primary" :loading="commentSaving" :disabled="!commentReady" @click="saveComment">保存意见</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.aspice-review-state{display:inline-flex;align-items:center;padding:2px 10px;border-radius:10px;font-size:12px;line-height:18px}
.aspice-review-state.open{background:var(--el-color-primary-light-9);color:var(--el-color-primary)}
.aspice-review-state.completed{background:var(--el-fill-color);color:var(--el-text-color-secondary)}
.aspice-review-actions .el-button{margin:0}
.aspice-review-count{font-variant-numeric:tabular-nums;white-space:nowrap}
.aspice-review-time{color:var(--el-text-color-secondary);font-size:12px;line-height:18px}
.aspice-review-rev{font-variant-numeric:tabular-nums;white-space:nowrap}
/* 行内控件（下拉、按钮）独占点击，避免触发行的打开详情 */
.aspice-review-cell{display:block;width:100%}
.aspice-review-table :deep(.el-table__row){cursor:pointer}
.aspice-review-table :deep(.el-table__row:hover>td.el-table__cell){background:var(--el-fill-color-lighter)}
.aspice-review-toolbar{display:flex;align-items:center;gap:16px;margin-bottom:16px;flex-wrap:wrap}
.aspice-review-title{display:flex;align-items:center;gap:12px;flex:1;min-width:0}
.aspice-review-title h2{margin:0;font-size:18px;line-height:26px;font-weight:600;color:var(--el-text-color-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.aspice-review-progress{color:var(--el-text-color-secondary);font-size:13px;white-space:nowrap}
.aspice-review-hint{margin:12px 2px 0;color:var(--el-text-color-secondary);font-size:12px;line-height:20px}
.aspice-review-candidates-hint{margin:6px 0 0;color:var(--el-text-color-secondary);font-size:12px;line-height:18px}
</style>
