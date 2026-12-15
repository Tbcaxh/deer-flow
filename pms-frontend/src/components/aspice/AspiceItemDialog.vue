<script setup lang="ts">
import { computed, defineAsyncComponent, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import {
  ArrowDown, ChatDotRound, Document, Download, EditPen, Grid, Paperclip, Tickets,
} from "@element-plus/icons-vue";
import UserSelect from "../UserSelect.vue";
import RichTextContent from "../RichTextContent.vue";
import { ApiError } from "../../api";
import { state } from "../../store";
import {
  aspiceApi, assignerLabel, nextRev, peopleLabel, resultNames, splitMethods, statusColors, statusNames,
  stepResultNames, testMethodOptions, testProcesses, testTypeOptions,
  type AspiceBoundVersion, type AspiceComment, type AspiceRevision, type ItemFile, type ItemStatus,
  type TestCase, type TestCaseStep, type TestProcess, type WorkItem,
} from "../../utils/aspiceApi";

const RichTextEditor = defineAsyncComponent(() => import("../RichTextEditor.vue"));

const props = defineProps<{ kind: "req" | "tc"; itemId: string; projectId: string; revealKey?: number; bound?: AspiceBoundVersion }>();
const emit = defineEmits<{
  close: [];
  openItem: [kind: "req" | "tc", id: string];
  changed: [];
  viewed: [];
}>();
// 导航栈模式：挂载即打开；内部控制开关让关闭动画完整播放，@closed 后通知父级出栈销毁本层。
const visible = ref(true);
// 上层详情关闭露出本层时静默刷新（revealKey 由父级在 closeItem 时递增）；跳过首次。
let lastReveal = 0;
watch(() => props.revealKey, value => {
  if (value && value !== lastReveal) { lastReveal = value; if (detail.value && !editing.value) void load(false); }
});

const detail = ref<TestCase>();
const loading = ref(false);
const error = ref("");
const editing = ref(false);
const saving = ref(false);
const statusBusy = ref(false);
const reviseBusy = ref(false);
const changeNote = ref("");
const tab = ref<"basic" | "comments" | "files" | "links" | "versions" | "reviews">("basic");
const viewRev = ref("");
const compare = ref<{ left: string; right: string }>();
const reviseOpen = ref(false);
const commentBody = ref("");
const commentOpen = ref(false);
const commentBusy = ref(false);
// 保存冲突：他人已先保存同一用例（版本号不一致）时，保留编辑内容并让用户选择处理方式。
const conflictOpen = ref(false);
const conflictMessage = ref("");
const conflictBusy = ref(false);
const requirementOptions = ref<WorkItem[]>([]);
const requirementLoading = ref(false);
const files = ref<ItemFile[]>([]);
const fileInput = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const draft = reactive({
  title: "", description: "",
  // 负责人、分配人均为多选。
  owners: [] as string[], assigners: [] as string[],
  verifies: "", process: "SYS.5" as TestProcess,
  test_type: [] as string[], test_methods: [] as string[],
  // 需求12：测试环境、前置条件（文本）与测试步骤（表格）。
  test_env: "", precondition: "",
  steps: [] as TestCaseStep[],
  result: "" as "" | "Passed" | "Running" | "Failed",
});
let sequence = 0;

const revisions = computed<AspiceRevision[]>(() => detail.value?.revisions || []);
const latestRev = computed(() => detail.value?.rev || "");
// 评审绑定版本：从评审页进入时展示发起评审时绑定的版本；切换到其他版本后离开绑定模式。
const boundActive = ref(true);
const boundMode = computed(() => !!props.bound && boundActive.value);
const viewingHistory = computed(() => boundMode.value || (!!viewRev.value && !!latestRev.value && viewRev.value !== latestRev.value));
const snapshot = computed<Record<string, unknown> | null>(() => {
  if (boundMode.value) return props.bound?.snapshot || null;
  if (!viewingHistory.value) return null;
  return (revisions.value.find(item => item.rev === viewRev.value)?.snapshot as Record<string, unknown>) || null;
});
const record = computed<Record<string, unknown>>(() =>
  viewingHistory.value && snapshot.value ? snapshot.value : ((detail.value || {}) as unknown as Record<string, unknown>));
const text = (key: string) => {
  const value = record.value[key];
  return typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
};
// 历史快照里的多选值可能是逗号串或数组。
const multi = (key: string): string[] => {
  const value = record.value[key];
  if (Array.isArray(value)) return value.map(String);
  return value ? String(value).split(",").filter(Boolean) : [];
};
const display = computed(() => ({
  id: detail.value?.id || props.itemId,
  title: text("title"), description: text("description"),
  verifies: text("verifies"),
  verifiesTitle: detail.value?.verifies_item?.title || detail.value?.verifies_title || "",
  process: text("process") || "SYS.5",
  testType: multi("test_type"), testMethods: multi("test_methods"),
  testEnv: text("test_env"), precondition: text("precondition"),
  steps: Array.isArray(record.value.steps) ? (record.value.steps as TestCaseStep[]) : [],
  result: text("result"),
  status: (text("status") || "draft") as ItemStatus,
  rev: text("rev") || latestRev.value,
  created_at: text("created_at"), updated_at: text("updated_at"),
}));
// 需求12：步骤全部通过时右上角「全部通过」显示绿色，否则灰色（无步骤或任一步非通过都算未全通过）。
const allStepsPassed = computed(() =>
  display.value.steps.length > 0 && display.value.steps.every(step => step.result === "Passed"));
// 需求12：步骤行操作。
function addStep() {
  draft.steps.push({ seq: draft.steps.length + 1, action: "", expected: "", actual: "", result: "" });
}
function removeStep(index: number) {
  draft.steps.splice(index, 1);
  draft.steps.forEach((step, i) => { step.seq = i + 1; });
}
// 步骤行结果下拉：通过/失败/阻塞/未执行。
const stepResultOptions = Object.entries(stepResultNames).map(([value, label]) => ({ value, label }));
const processMeta = computed(() => testProcesses[display.value.process as TestProcess]);
const userName = (id?: string | null) => (id ? state.users.find(user => user.id === id)?.name || id : "");
// 负责人、分配人（多选）：当前版本直接用接口返回的姓名；历史快照与评审绑定版本只存 ID，按通讯录解析。
const peopleNames = (key: "owner" | "assigned_by", names?: string[]) => {
  const ids = multi(key);
  if (!ids.length) return [] as string[];
  return viewingHistory.value ? ids.map(userName) : names || [];
};
const ownerLabel = computed(() => peopleLabel(peopleNames("owner", detail.value?.owner_names)));
const assignerLabelValue = computed(() => assignerLabel(peopleNames("assigned_by", detail.value?.assigner_names)));
const isConflict = (reason: unknown): reason is ApiError => reason instanceof ApiError && reason.status === 409;
// 验证过程决定编号前缀（SYS-TC / SWE-TC / HWE-TC），已选定后不可改换。
const processLocked = computed(() => !!detail.value?.process);
const resultLabel = computed(() => resultNames[display.value.result] || "—");
const stamp = (value?: string | null) => {
  if (!value) return "—";
  const [date = "", time = ""] = value.replace("T", " ").split(" ");
  const [y = "", m = "", d = ""] = date.split("-");
  return `${y}年${m}月${d}日 ${time.slice(0, 5)}`;
};
// 已废弃只读；存在进行中的评审会话时整体锁定（评审状态，与需求详情一致）；发布态保存后自动回落编辑完成。
const reviewLocked = computed(() => !!detail.value?.active_review);
const readOnly = computed(() => detail.value?.status === "obsolete" || reviewLocked.value);
// 需求14：与需求详情一致，仅草稿状态可编辑；编辑完成须先撤回为草稿。
const canEdit = computed(() => detail.value?.status === "draft" && !viewingHistory.value && !reviewLocked.value);
const canRevise = computed(() => detail.value?.status === "released" && !viewingHistory.value);
// 需求14：状态流转与需求一致——草稿↔编辑完成互跳；评审中/发布/驳回只能经评审流程；
// 已废弃可恢复草稿（已废弃只是状态，不是删除）。
const primaryStatus = computed<ItemStatus | "">(() => {
  const current = detail.value?.status;
  if (current === "draft") return "written";
  if (current === "written" || current === "rejected" || current === "obsolete") return "draft";
  return "";
});
const primaryStatusLabel = computed(() => {
  const current = detail.value?.status;
  if (current === "draft") return "标记为编辑完成";
  if (current === "written") return "撤回为草稿";
  if (current === "obsolete") return "恢复为草稿";
  return "重新编辑";
});
// 版本信息行：从新到旧。每个版本行的变更说明就是升到该版本时填写的升版说明。
const versionRows = computed(() =>
  revisions.value.map(revision => ({
    rev: revision.rev,
    note: revision.change_note || "无",
  })));
const comments = computed<AspiceComment[]>(() => detail.value?.comments || []);
const isPlainComment = (body: string) => !/<[a-z][\s\S]*>/i.test(body);
const commentReady = computed(() => /<img[\s\S]*?>/i.test(commentBody.value) || commentBody.value.replace(/<[^>]+>/g, "").trim().length > 0);
// 评论只能写在当前版本上；已废弃的用例不允许添加。
const canComment = computed(() => !!detail.value && !readOnly.value && !viewingHistory.value);
const commentHint = computed(() => {
  if (canComment.value) return "";
  return viewingHistory.value ? "历史版本为只读，请切回当前版本后评论" : "已废弃的测试用例不能添加评论";
});
// 结果附件：已废弃或历史版本只读。
const canManageFiles = computed(() => !!detail.value && !readOnly.value && !viewingHistory.value);
const fileSize = (size: number) => {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
};

async function load(trackView = true) {
  if (!props.itemId || !props.projectId) return;
  const request = ++sequence; loading.value = true; error.value = ""; editing.value = false;
  try {
    const result = await aspiceApi.getTestCase(props.projectId, props.itemId);
    if (request !== sequence) return;
    detail.value = result; changeNote.value = ""; viewRev.value = props.bound?.rev || result.rev;
    boundActive.value = true; conflictOpen.value = false; files.value = result.files || [];
    if (trackView) {
      try { await aspiceApi.recordView(props.projectId, props.kind, props.itemId); if (request === sequence) emit("viewed"); }
      catch (reason) { ElMessage.warning(`详情已打开，但最近使用记录失败：${reason instanceof Error ? reason.message : "未知错误"}`); }
    }
  } catch (reason) {
    if (request === sequence) { detail.value = undefined; error.value = reason instanceof Error ? reason.message : "详情加载失败"; }
  } finally { if (request === sequence) loading.value = false; }
}
async function searchRequirements(value: string) {
  requirementLoading.value = true;
  try {
    const result = await aspiceApi.listWorkItems({ project_id: props.projectId, q: value.trim() });
    requirementOptions.value = result.items.filter(item => item.id !== props.itemId && item.status !== "obsolete");
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "关联需求加载失败"); }
  finally { requirementLoading.value = false; }
}
function startEdit() {
  if (!detail.value || !canEdit.value) return;
  Object.assign(draft, {
    title: detail.value.title, description: detail.value.description || "",
    owners: [...(detail.value.owners || [])], assigners: [...(detail.value.assigners || [])],
    verifies: detail.value.verifies || "", process: detail.value.process,
    test_type: splitMethods(detail.value.test_type), test_methods: splitMethods(detail.value.test_methods),
    test_env: detail.value.test_env || "", precondition: detail.value.precondition || "",
    steps: (detail.value.steps || []).map(step => ({ ...step })),
    result: detail.value.result || "",
  });
  editing.value = true; void searchRequirements("");
}
async function save() {
  if (!detail.value || !draft.title.trim() || saving.value) return;
  saving.value = true;
  const wasReleased = detail.value.status === "released";
  try {
    const result = await aspiceApi.updateTestCase(props.projectId, detail.value.id, {
      title: draft.title.trim(), description: draft.description, verifies: draft.verifies,
      process: draft.process, test_type: draft.test_type, test_methods: draft.test_methods,
      test_env: draft.test_env, precondition: draft.precondition,
      steps: draft.steps.map(step => ({ ...step, seq: step.seq })),
      result: draft.result, owner: draft.owners, assigned_by: draft.assigners,
      // 乐观锁：带上打开详情时的版本号；版本不一致说明他人已先保存。
      _version: detail.value._version,
    });
    detail.value = result; editing.value = false; viewRev.value = result.rev; boundActive.value = false;
    if (wasReleased && result.status === "written") ElMessage.info("已保存；发布用例已回落为编辑完成，请重新升版评审");
    else ElMessage.success("保存成功");
    emit("changed"); await load(false);
  } catch (reason) {
    // 保存冲突不丢弃已填写的内容：弹出冲突处理框，由用户选择放弃或基于最新内容继续。
    if (isConflict(reason)) { conflictMessage.value = reason.message; conflictOpen.value = true; return; }
    // 其他校验错误同样保留编辑内容，便于修正后重新保存。
    ElMessage.error(reason instanceof Error ? reason.message : "保存失败");
  } finally { saving.value = false; }
}
// 放弃我的修改：重新加载最新内容并退出编辑。
async function discardMine() {
  if (conflictBusy.value) return;
  conflictBusy.value = true;
  try { conflictOpen.value = false; await load(false); }
  finally { conflictBusy.value = false; }
}
// 保留我的修改：只刷新详情以取得最新版本号，编辑框内容保持不变；再次保存将以当前填写内容覆盖。
async function keepMine() {
  if (conflictBusy.value) return;
  conflictBusy.value = true;
  try {
    detail.value = await aspiceApi.getTestCase(props.projectId, props.itemId);
    conflictOpen.value = false;
    ElMessage.info("已载入最新内容，请核对后再次点击保存");
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : "重新加载失败");
  } finally {
    conflictBusy.value = false;
  }
}
async function transition(target: ItemStatus) {
  if (!detail.value || statusBusy.value || readOnly.value) return;
  if (target === "obsolete") {
    const confirmed = await ElMessageBox.confirm(`废弃 ${detail.value.id} 后将变为只读，编号继续保留且不可复用。已废弃用例仍显示在列表中，可随时恢复查看。`, "确认废弃", { type: "warning", confirmButtonText: "确认废弃", cancelButtonText: "取消" }).then(() => true).catch(() => false);
    if (!confirmed) return;
  }
  statusBusy.value = true;
  try {
    detail.value = await aspiceApi.updateTestCase(props.projectId, props.itemId, { status: target, _version: detail.value._version });
    ElMessage.success(target === "obsolete" ? "已设为已废弃" : `已流转至${statusNames[target]}`); emit("changed"); await load(false);
  } catch (reason) {
    if (isConflict(reason)) {
      // 快捷操作遇到并发冲突：直接刷新到最新内容并提示。
      ElMessage.warning("该用例已被他人修改，已为你刷新到最新内容");
      await load(false);
    } else ElMessage.error(reason instanceof Error ? reason.message : "状态流转失败");
  }
  finally { statusBusy.value = false; }
}
async function revise() {
  if (!detail.value || !changeNote.value.trim() || reviseBusy.value || !canRevise.value) return;
  reviseBusy.value = true;
  try {
    const result = await aspiceApi.reviseTestCase(props.projectId, props.itemId, changeNote.value.trim());
    detail.value = result; changeNote.value = ""; reviseOpen.value = false; viewRev.value = result.rev;
    ElMessage.success(`已升至 ${result.rev}，新版本可继续编辑`); emit("changed"); await load(false);
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "升版失败"); }
  finally { reviseBusy.value = false; }
}
function openRevise() {
  if (!detail.value) return;
  if (!canRevise.value) { ElMessage.info(`仅“发布”状态的测试用例可升版，当前为${statusNames[detail.value.status]}`); return; }
  changeNote.value = ""; reviseOpen.value = true;
}
function onMore(command: string) {
  if (command === "obsolete") void transition("obsolete");
  else if (command === "revise") openRevise(); else if (command === "compare") {
    if (revisions.value.length < 2) { ElMessage.info("只有最新一个版本，暂无可对比的历史版本"); return; }
    compare.value = { left: revisions.value[1].rev, right: revisions.value[0].rev };
  }
}
function openRelated(kind: "req" | "tc", id: string) {
  if (editing.value) { ElMessage.warning("请先保存或取消当前编辑"); return; }
  emit("openItem", kind, id);
}
function openCompare(newer: AspiceRevision, older: AspiceRevision | undefined) {
  if (!older) { ElMessage.info("这是最早版本，没有可对比的对象"); return; }
  compare.value = { left: older.rev, right: newer.rev };
}
// 版本对比：左右各选一个版本，按分组展示详情页的全部信息，分组默认折叠。
const compareGroups: { name: string; label: string; fields: { key: string; label: string }[] }[] = [
  { name: "basic", label: "基本信息", fields: [
    { key: "title", label: "标题" }, { key: "description", label: "用例描述" },
    { key: "test_env", label: "测试环境" }, { key: "precondition", label: "前置条件" }] },
  { name: "props", label: "属性", fields: [
    { key: "process", label: "验证过程" }, { key: "test_type", label: "用例类型" }, { key: "test_methods", label: "测试方法" },
    { key: "result", label: "执行结果" }, { key: "owner", label: "负责人" }] },
  { name: "state", label: "状态与版本", fields: [{ key: "status", label: "状态" }, { key: "rev", label: "版本" }] },
  { name: "links", label: "关联", fields: [{ key: "verifies", label: "验证需求" }] },
];
const activeCompare = ref<string[]>([]);
const compareSnapshot = (rev?: string) => (rev ? revisions.value.find(item => item.rev === rev)?.snapshot || null : null);
function compareValue(snap: Record<string, unknown> | null | undefined, key: string) {
  if (!snap) return "—";
  const value = snap[key];
  if (value === null || value === undefined || value === "") return "—";
  if (key === "status") return statusNames[value as ItemStatus] || String(value);
  if (key === "result") return resultNames[String(value)] || String(value);
  if (key === "owner") return String(value).split(",").filter(Boolean).map(userName).join("、") || "—";
  if (key === "process") { const meta = testProcesses[String(value) as TestProcess]; return meta ? `${value} · ${meta.name}` : String(value); }
  if (key === "test_type" || key === "test_methods") return String(value).split(",").filter(Boolean).join("、") || "—";
  return String(value);
}
const compareRows = computed(() => {
  if (!compare.value) return [];
  const left = compareSnapshot(compare.value.left), right = compareSnapshot(compare.value.right);
  return compareGroups.map(group => {
    const rows = group.fields.map(field => {
      const older = compareValue(left, field.key), newer = compareValue(right, field.key);
      return { ...field, older, newer, changed: older !== newer };
    });
    return { ...group, rows, changed: rows.some(row => row.changed) };
  });
});

// ---------- 结果附件 ----------
async function reloadFiles() {
  try { files.value = (await aspiceApi.listItemFiles(props.projectId, props.kind, props.itemId)).items; }
  catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "附件列表刷新失败"); }
}
function pickFiles() { fileInput.value?.click(); }
async function onFilesChosen(event: Event) {
  const input = event.target as HTMLInputElement;
  const list = Array.from(input.files || []);
  input.value = "";
  if (!list.length || uploading.value) return;
  uploading.value = true;
  try {
    let uploaded = 0;
    for (const file of list) {
      if (file.size > 20 * 1024 * 1024) { ElMessage.warning(`${file.name} 超过 20MB，已跳过`); continue; }
      await aspiceApi.uploadItemFile(props.projectId, props.kind, props.itemId, file);
      uploaded += 1;
    }
    if (uploaded) ElMessage.success(`已上传 ${uploaded} 个附件`);
    await reloadFiles();
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "附件上传失败"); }
  finally { uploading.value = false; }
}
function downloadFile(file: ItemFile) {
  window.open("/api" + aspiceApi.itemFileUrl(props.projectId, file.id));
}
async function removeFile(file: ItemFile) {
  const confirmed = await ElMessageBox.confirm(`删除附件「${file.name}」后不可恢复。`, "删除附件", { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" }).then(() => true).catch(() => false);
  if (!confirmed) return;
  try {
    await aspiceApi.deleteItemFile(props.projectId, file.id);
    ElMessage.success("附件已删除"); await reloadFiles();
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "附件删除失败"); }
}

// ---------- 评论 ----------
async function uploadCommentImage(file: File) {
  const result = await aspiceApi.uploadImage(props.projectId, file);
  return result.url;
}
function openComment() {
  if (!canComment.value) return;
  commentBody.value = ""; commentOpen.value = true;
}
async function postComment() {
  const body = commentBody.value.trim();
  if (!body || !commentReady.value || commentBusy.value || !detail.value) return;
  commentBusy.value = true;
  try {
    const result = await aspiceApi.createComment({ project_id: props.projectId, item_kind: props.kind, item_id: props.itemId, body });
    if (detail.value) detail.value.comments = result.items;
    commentBody.value = ""; commentOpen.value = false; ElMessage.success("评论已提交");
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "评论提交失败"); }
  finally { commentBusy.value = false; }
}

// 详情弹窗导航栈模式：挂载即打开；关闭（动画结束后）通知父级出栈销毁本层。
watch(() => [props.itemId, props.projectId], () => {
  if (props.itemId) {
    tab.value = "basic"; viewRev.value = ""; boundActive.value = true; compare.value = undefined;
    commentBody.value = ""; commentOpen.value = false; conflictOpen.value = false; files.value = [];
    void load();
  }
}, { immediate: true });
</script>

<template>
  <el-dialog v-model="visible" title="测试用例详情" width="90vw" top="5vh" :close-on-click-modal="false" append-to-body class="aspice-detail-dialog reqd-dialog" @closed="emit('close')">
    <div v-loading="loading" class="reqd-wrap">
      <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" />
      <template v-if="detail">
        <!-- 左右分栏：左=头部/页签内容（独立滚动），右=属性（独立滚动）；关闭按钮在右上 -->
        <div class="reqd-layout">
          <div class="reqd-left">
            <!-- 头部：编号 / 多功能选择 / 驳回 / 编辑；标题；负责人 / 执行结果 / 状态 -->
            <div class="reqd-head">
              <div class="reqd-head-top">
                <span class="aspice-number reqd-id">{{ display.id }}</span>
                <span class="aspice-status" :style="{ '--status-color': statusColors[display.status] }">{{ statusNames[display.status] }}</span>
                <!-- 评审状态徽标：存在进行中的评审会话时显示，评审期间锁定编辑与流转 -->
                <span v-if="reviewLocked" class="aspice-status reqd-review-flag" :style="{ '--status-color': statusColors.review }">评审状态：评审中</span>
                <span class="aspice-process-tag" :class="processMeta?.tone">{{ processMeta?.name || display.process }} · {{ display.process }}</span>
                <span v-if="viewingHistory" class="aspice-history-flag">{{ boundMode ? "评审版本" : "历史版本" }} {{ display.rev }}</span>
                <div class="reqd-head-actions">
                  <template v-if="editing">
                    <el-button @click="editing = false">取消</el-button>
                    <el-button type="primary" :loading="saving" :disabled="!draft.title.trim()" @click="save">保存</el-button>
                  </template>
                  <template v-else>
                    <el-button v-if="primaryStatus && !viewingHistory && !reviewLocked" type="primary" :loading="statusBusy" @click="transition(primaryStatus)">{{ primaryStatusLabel }}</el-button>
                    <el-button :icon="EditPen" :disabled="!canEdit" :title="reviewLocked ? '评审进行中，不可编辑；请等待评审完成' : (canEdit ? '编辑' : '仅草稿状态可编辑；编辑完成后请先撤回为草稿')" @click="startEdit">编辑</el-button>
                    <el-dropdown trigger="click" @command="onMore">
                      <el-button>多功能选择<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
                      <template #dropdown>
                        <el-dropdown-menu>
                          <el-dropdown-item command="revise" :disabled="!canRevise">版本升级</el-dropdown-item>
                          <el-dropdown-item command="compare" :disabled="revisions.length < 2">版本对比</el-dropdown-item>
                          <el-dropdown-item command="obsolete" divided :disabled="readOnly">废弃</el-dropdown-item>
                        </el-dropdown-menu>
                      </template>
                    </el-dropdown>
                  </template>
                </div>
              </div>
              <el-input v-if="editing" v-model="draft.title" maxlength="200" class="aspice-title-input" aria-label="标题" />
              <h2 v-else class="reqd-title">{{ display.title }}</h2>
              <div class="reqd-people four">
                <div class="reqd-person">
                  <span>负责人</span>
                  <UserSelect v-if="editing" v-model="draft.owners" multiple clearable placeholder="选择负责人，可多选" style="width:100%" />
                  <div v-else>{{ ownerLabel }}</div>
                </div>
                <div class="reqd-person">
                  <span>分配人</span>
                  <UserSelect v-if="editing" v-model="draft.assigners" multiple clearable placeholder="选择分配人，可多选" style="width:100%" />
                  <div v-else>{{ assignerLabelValue }}<small v-if="detail.assigners?.length && detail.assigned_at">{{ stamp(detail.assigned_at) }}</small></div>
                </div>
                <div class="reqd-person">
                  <span>执行结果</span>
                  <el-select v-if="editing" v-model="draft.result" style="width:100%">
                    <el-option v-for="(label, key) in resultNames" :key="key || 'empty'" :label="label" :value="key" />
                  </el-select>
                  <div v-else>{{ resultLabel }}</div>
                </div>
                <div class="reqd-person reqd-person-status">
                  <span>状态</span>
                  <div>
                    <span class="aspice-status" :style="{ '--status-color': statusColors[display.status] }">{{ statusNames[display.status] }}</span>
                    <small v-if="reviewLocked">评审进行中，内容与状态已锁定</small>
                    <small v-else-if="display.status === 'review'">进入发布前需通过评审裁决</small>
                  </div>
                </div>
              </div>
            </div>

            <!-- 评审锁定提示 -->
            <el-alert v-if="reviewLocked" class="aspice-history-tip" type="info" show-icon :closable="false"
              title="评审状态：评审中，内容、关联与状态已锁定；评审结果在点击「完成评审」后写入" />

            <main class="reqd-main">
              <div class="reqd-tabs-bar">
                <el-tabs v-model="tab" class="reqd-tabs">
                  <el-tab-pane label="基本信息" name="basic" />
                  <el-tab-pane label="关联" name="links" />
                  <el-tab-pane name="files">
                    <template #label>结果附件<span v-if="files.length" class="reqd-tab-count">{{ files.length }}</span></template>
                  </el-tab-pane>
                  <el-tab-pane label="版本信息" name="versions" />
                  <el-tab-pane label="评审记录" name="reviews" />
                  <!-- 页签标题只认 label 属性或 #label 插槽；默认插槽只放内容 -->
                  <el-tab-pane name="comments">
                    <template #label>评论<span v-if="comments.length" class="reqd-tab-count">{{ comments.length }}</span></template>
                  </el-tab-pane>
                </el-tabs>
              </div>

              <!-- 基本信息（需求12）：测试环境 / 前置条件（文本）+ 测试步骤（表格） -->
              <template v-if="tab === 'basic'">
                <section class="aspice-detail-section">
                  <h3><el-icon><Document /></el-icon>测试环境</h3>
                  <el-input v-if="editing" v-model="draft.test_env" type="textarea" :rows="3" placeholder="测试环境说明（硬件、软件、网络、工具版本等）" />
                  <div v-else class="aspice-detail-text">{{ display.testEnv || '暂无测试环境说明' }}</div>
                </section>
                <section class="aspice-detail-section">
                  <h3><el-icon><Document /></el-icon>前置条件</h3>
                  <el-input v-if="editing" v-model="draft.precondition" type="textarea" :rows="3" placeholder="执行本用例前需满足的条件" />
                  <div v-else class="aspice-detail-text">{{ display.precondition || '暂无前置条件' }}</div>
                </section>
                <section class="aspice-detail-section">
                  <div class="reqd-comments-bar">
                    <h3><el-icon><Tickets /></el-icon>测试步骤<small v-if="display.steps.length">共 {{ display.steps.length }} 步</small></h3>
                    <span class="reqd-steps-flag" :class="{ passed: allStepsPassed }">
                      {{ allStepsPassed ? "全部通过" : "未全部通过" }}
                    </span>
                    <el-button v-if="editing" type="primary" :icon="EditPen" @click="addStep">添加步骤</el-button>
                  </div>
                  <el-table v-if="display.steps.length || editing" :data="editing ? draft.steps : display.steps" size="small" class="reqd-link-table reqd-steps-table" row-key="seq" :empty-text="editing ? '暂无测试步骤，点击「添加步骤」开始' : '暂无测试步骤'">
                    <el-table-column label="步骤编号" width="90" align="center">
                      <template #default="{ $index }">{{ editing ? draft.steps[$index]?.seq : $index + 1 }}</template>
                    </el-table-column>
                    <el-table-column label="步骤" min-width="220">
                      <template #default="{ row, $index }">
                        <el-input v-if="editing" v-model="draft.steps[$index].action" type="textarea" :rows="2" placeholder="测试操作步骤" />
                        <span v-else>{{ row.action || '—' }}</span>
                      </template>
                    </el-table-column>
                    <el-table-column label="预期" min-width="180">
                      <template #default="{ row, $index }">
                        <el-input v-if="editing" v-model="draft.steps[$index].expected" type="textarea" :rows="2" placeholder="预期结果" />
                        <span v-else>{{ row.expected || '—' }}</span>
                      </template>
                    </el-table-column>
                    <el-table-column label="实际" min-width="180">
                      <template #default="{ row, $index }">
                        <el-input v-if="editing" v-model="draft.steps[$index].actual" type="textarea" :rows="2" placeholder="实测结果" />
                        <span v-else>{{ row.actual || '—' }}</span>
                      </template>
                    </el-table-column>
                    <el-table-column label="结果" width="130">
                      <template #default="{ row, $index }">
                        <el-select v-if="editing" v-model="draft.steps[$index].result" style="width:100%">
                          <el-option v-for="option in stepResultOptions" :key="option.value || 'empty'" :label="option.label" :value="option.value" />
                        </el-select>
                        <span v-else :class="row.result === 'Passed' ? 'reqd-step-passed' : (row.result ? 'reqd-step-failed' : '')">{{ stepResultNames[row.result] || '未执行' }}</span>
                      </template>
                    </el-table-column>
                    <el-table-column v-if="editing" label="操作" width="70" align="center">
                      <template #default="{ $index }">
                        <el-button link type="danger" @click="removeStep($index)">删除</el-button>
                      </template>
                    </el-table-column>
                  </el-table>
                </section>
              </template>

              <template v-else-if="tab === 'reviews'">
                <div v-if="detail.review_records?.length" class="aspice-comment-list">
                  <div v-for="review in detail.review_records" :key="review.session_id" class="aspice-comment">
                    <div class="aspice-comment-head">
                      <b>{{ review.session_title }}</b>
                      <span v-if="review.rev" class="aspice-history-flag">评审版本 {{ review.rev }}</span>
                      <time>{{ stamp(review.reviewed_at) }}{{ review.reviewer_name ? ` · ${review.reviewer_name}` : '' }}</time>
                    </div>
                    <span class="aspice-status" :style="{ '--status-color': statusColors[review.decision as ItemStatus] }">{{ statusNames[review.decision as ItemStatus] || review.decision }}</span>
                    <RichTextContent v-if="review.comment && !isPlainComment(review.comment)" :value="review.comment" image-preview />
                    <p v-else>{{ review.comment || '未填写评审意见' }}</p>
                  </div>
                </div>
                <div v-else class="aspice-linked-empty">暂无已完成的评审记录</div>
              </template>

              <!-- 关联：验证需求（双向关联，需求侧的测试用例列表随本条联动） -->
              <template v-else-if="tab === 'links'">
                <section class="aspice-detail-section reqd-link-group">
                  <div class="reqd-link-block">
                    <h4><el-icon><Tickets /></el-icon>验证需求<small>本条用例所验证的需求（双向关联）</small></h4>
                    <el-select v-if="editing" v-model="draft.verifies" filterable remote clearable :remote-method="searchRequirements" :loading="requirementLoading" style="width:100%" placeholder="搜索编号或标题后选择需求">
                      <el-option v-for="item in requirementOptions" :key="item.id" :label="`${item.id} · ${item.title}`" :value="item.id" />
                    </el-select>
                    <el-table v-else-if="display.verifies" :data="[{ id: display.verifies, title: display.verifiesTitle }]" size="small" class="reqd-link-table" row-key="id" @row-click="() => openRelated('req', display.verifies)">
                      <el-table-column prop="id" label="编号" width="150" />
                      <el-table-column prop="title" label="标题" min-width="220" show-overflow-tooltip><template #default="{ row }">{{ row.title || '打开需求详情' }}</template></el-table-column>
                    </el-table>
                    <div v-else class="aspice-linked-empty">未关联验证需求</div>
                  </div>
                </section>
              </template>

              <!-- 结果附件：测试结果与执行证据 -->
              <template v-else-if="tab === 'files'">
                <section class="aspice-detail-section">
                  <div class="reqd-comments-bar">
                    <h3><el-icon><Paperclip /></el-icon>结果附件<small v-if="files.length">共 {{ files.length }} 个</small></h3>
                    <el-button type="primary" :icon="Paperclip" :disabled="!canManageFiles" :title="canManageFiles ? '' : '已废弃或历史版本的用例不能上传附件'" :loading="uploading" @click="pickFiles">上传附件</el-button>
                  </div>
                  <input ref="fileInput" type="file" multiple style="display:none" @change="onFilesChosen" />
                    <el-table v-if="files.length" :data="files" size="small" class="reqd-link-table reqd-file-table" row-key="id">
                    <el-table-column prop="name" label="文件名" min-width="240" show-overflow-tooltip />
                    <el-table-column label="大小" width="100"><template #default="{ row }">{{ fileSize(Number(row.size)) }}</template></el-table-column>
                    <el-table-column label="上传人" width="130"><template #default="{ row }">{{ (row as ItemFile).owner_name || '—' }}</template></el-table-column>
                    <el-table-column label="上传时间" width="180"><template #default="{ row }">{{ stamp((row as ItemFile).created_at) }}</template></el-table-column>
                    <el-table-column label="操作" width="140">
                      <template #default="{ row }">
                        <el-button link type="primary" :icon="Download" @click="downloadFile(row as ItemFile)">下载</el-button>
                        <el-button v-if="canManageFiles" link type="danger" @click="removeFile(row as ItemFile)">删除</el-button>
                      </template>
                    </el-table-column>
                  </el-table>
                  <div v-else class="aspice-linked-empty">暂无结果附件</div>
                  <p class="aspice-form-hint">测试执行的结果与证据（截图、日志、报告等）以附件形式归档，单个文件不超过 20MB。</p>
                </section>
              </template>

              <!-- 版本信息：从新到旧；变更说明是升到下一版时填写的，当前版本尚无 -->
              <template v-else-if="tab === 'versions'">
                <el-table v-if="revisions.length" :data="versionRows" size="small" class="reqd-version-table" row-key="rev" @row-click="(row: unknown) => { viewRev = (row as { rev?: string }).rev || ''; boundActive = false }">
                  <el-table-column label="版本号" width="180">
                    <template #default="{ row }"><b>{{ row.rev }}</b><span v-if="row.rev === latestRev" class="aspice-history-flag">当前版本</span></template>
                  </el-table-column>
                  <el-table-column label="变更说明" min-width="300"><template #default="{ row }">{{ row.note }}</template></el-table-column>
                </el-table>
                <div v-else class="aspice-linked-empty">暂无版本记录</div>
                <p class="aspice-form-hint">版本从上到下由新到旧。变更说明是升到该版本时填写的升版说明；历史版本的状态是该版本被替换时的状态，当前版本与用例的状态实时保持一致。点击行可查看该版本内容。</p>
              </template>

              <!-- 评论：页签内只保留评论列表与「评论」按钮；点击按钮弹出输入评论弹窗 -->
              <template v-else>
                <section class="aspice-detail-section">
                  <div class="reqd-comments-bar">
                    <h3><el-icon><ChatDotRound /></el-icon>评论<small v-if="comments.length">共 {{ comments.length }} 条</small></h3>
                    <el-button type="primary" :icon="EditPen" :disabled="!canComment" :title="commentHint" @click="openComment">评论</el-button>
                  </div>
                  <div v-if="comments.length" class="aspice-comment-list">
                    <div v-for="item in comments" :key="item.id" class="aspice-comment">
                      <div class="aspice-comment-head"><b>{{ item.author_name }}</b><time>{{ stamp(item.created_at) }}</time></div>
                      <RichTextContent v-if="!isPlainComment(item.body)" :value="item.body" image-preview />
                      <p v-else>{{ item.body }}</p>
                    </div>
                  </div>
                  <div v-else class="aspice-linked-empty">{{ canComment ? '暂无评论，点击「评论」添加' : '暂无评论' }}</div>
                </section>
              </template>
            </main>
          </div>

          <!-- 属性 -->
          <aside class="reqd-side">
            <h3 class="reqd-side-title"><el-icon><Grid /></el-icon>属性</h3>
            <div class="aspice-props">
              <div class="aspice-prop">
                <span>验证过程</span>
                <el-select v-if="editing" v-model="draft.process" :disabled="processLocked" :title="processLocked ? '验证过程决定编号前缀，创建后不可修改' : undefined" style="width:100%">
                  <el-option v-for="(item, key) in testProcesses" :key="key" :label="`${key} · ${item.name}`" :value="key" />
                </el-select>
                <div v-else>{{ display.process }} · {{ processMeta?.name || '—' }}</div>
              </div>
              <div class="aspice-prop">
                <span>版本</span>
                <el-select v-model="viewRev" :disabled="editing" size="small" aria-label="切换查看版本" style="width:100%" @change="boundActive = false">
                  <el-option v-for="revision in revisions" :key="revision.rev" :label="bound?.rev === revision.rev ? `${revision.rev}（评审版本）` : revision.rev" :value="revision.rev" />
                </el-select>
              </div>
              <div class="aspice-prop">
                <span>用例类型</span>
                <el-select v-if="editing" v-model="draft.test_type" multiple style="width:100%" placeholder="选择用例类型，可多选">
                  <el-option v-for="item in testTypeOptions" :key="item" :label="item" :value="item" />
                </el-select>
                <div v-else>{{ display.testType.join('、') || '—' }}</div>
              </div>
              <div class="aspice-prop">
                <span>测试方法</span>
                <el-select v-if="editing" v-model="draft.test_methods" multiple style="width:100%" placeholder="选择测试方法，可多选">
                  <el-option v-for="item in testMethodOptions" :key="item" :label="item" :value="item" />
                </el-select>
                <div v-else>{{ display.testMethods.join('、') || '—' }}</div>
              </div>
              <div class="aspice-prop">
                <span>基线</span>
                <div class="reqd-baseline"><span class="aspice-muted">未纳入基线</span><small>由基线管理维护，此处只读</small></div>
              </div>
              <div class="aspice-prop"><span>创建时间</span><div>{{ stamp(display.created_at) }}</div></div>
              <div class="aspice-prop"><span>更新时间</span><div>{{ stamp(display.updated_at) }}</div></div>
            </div>
          </aside>
        </div>
      </template>
    </div>
  </el-dialog>

  <el-dialog :model-value="!!compare" :title="compare ? `${itemId} · 版本对比` : '版本对比'" width="min(1240px,96vw)" top="4vh" append-to-body @update:model-value="value => { if (!value) compare = undefined }">
    <div v-if="compare" class="reqd-compare">
      <div class="reqd-compare-legend"><span class="aspice-diff-old">旧版本</span><span class="aspice-diff-new">新版本</span><span class="aspice-description">红色为左侧旧值，绿色为右侧新值；点击分组标题展开</span></div>
      <div class="reqd-compare-body">
        <section v-for="side in (['left', 'right'] as const)" :key="side" class="reqd-compare-side" :class="side">
          <el-select v-model="compare[side]" size="default" aria-label="选择对比版本" class="reqd-compare-version" style="width:160px">
            <el-option v-for="revision in revisions" :key="revision.rev" :label="revision.rev" :value="revision.rev" />
          </el-select>
          <el-collapse v-model="activeCompare" class="reqd-compare-groups">
            <el-collapse-item v-for="group in compareRows" :key="group.name" :name="group.name">
              <template #title><span>{{ group.label }}</span><span v-if="group.changed" class="reqd-compare-changed">有差异</span></template>
              <dl class="reqd-compare-list">
                <template v-for="row in group.rows" :key="row.key">
                  <dt>{{ row.label }}</dt>
                  <dd :class="{ changed: row.changed }" :title="row.changed ? '与另一侧版本不同' : ''">{{ side === 'left' ? row.older : row.newer }}</dd>
                </template>
              </dl>
            </el-collapse-item>
          </el-collapse>
        </section>
      </div>
    </div>
  </el-dialog>

  <!-- 版本升级：仅经「多功能选择」进入 -->
  <el-dialog v-model="reviseOpen" title="版本升级" width="min(560px,94vw)" append-to-body :close-on-click-modal="false">
    <template v-if="detail">
      <div class="aspice-revise-current" style="margin-bottom:10px"><span>{{ detail.rev }} → {{ nextRev(detail.rev) }}</span><b>升级说明必填</b></div>
      <el-input v-model="changeNote" type="textarea" :rows="4" maxlength="500" show-word-limit placeholder="填写本次升版的说明（写入版本历史）" />
      <p class="aspice-form-hint">升版后版本号自动加一，并保存当前完整字段与关联的快照；新版本可继续编辑。</p>
    </template>
    <template #footer><el-button @click="reviseOpen=false">取消</el-button><el-button type="primary" :disabled="!changeNote.trim()" :loading="reviseBusy" @click="revise">确认升版</el-button></template>
  </el-dialog>

  <!-- 保存冲突：他人已先保存同一用例。不丢弃已填写内容，由用户选择放弃或基于最新内容继续编辑 -->
  <el-dialog v-model="conflictOpen" title="保存冲突" width="min(560px,94vw)" append-to-body :close-on-click-modal="false">
    <el-alert :title="conflictMessage" type="warning" show-icon :closable="false" />
    <p class="aspice-form-hint">你填写的内容已保留。可以放弃本次修改查看最新内容；也可以载入最新内容后保留已填写的内容，再次保存将以你的内容覆盖对方的修改。</p>
    <template #footer>
      <el-button :loading="conflictBusy" @click="discardMine">放弃我的修改并查看最新内容</el-button>
      <el-button type="primary" :loading="conflictBusy" @click="keepMine">保留我的修改，继续编辑</el-button>
    </template>
  </el-dialog>

  <!-- 输入评论：仅经评论页签的「评论」按钮进入；完整富文本工具栏，图片经 ASPICE 图片接口上传 -->
  <el-dialog v-model="commentOpen" :title="`发表评论 · ${itemId}`" width="min(760px,92vw)" top="12vh" append-to-body :close-on-click-modal="false" @closed="commentBody = ''">
    <RichTextEditor v-model="commentBody" label="评论内容" :upload-image="uploadCommentImage" />
    <p class="aspice-form-hint">支持富文本，可粘贴或上传图片（单张不超过 5MB）。</p>
    <template #footer>
      <el-button @click="commentOpen=false">取消</el-button>
      <el-button type="primary" :loading="commentBusy" :disabled="!commentReady" @click="postComment">发表评论</el-button>
    </template>
  </el-dialog>
</template>
