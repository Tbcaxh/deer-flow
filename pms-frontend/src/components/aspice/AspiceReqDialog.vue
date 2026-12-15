<script setup lang="ts">
import { computed, defineAsyncComponent, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import {
  ArrowDown, ChatDotRound, Connection, Document, EditPen, Files, FolderOpened, Grid, Tickets,
} from "@element-plus/icons-vue";
import UserSelect from "../UserSelect.vue";
import RichTextContent from "../RichTextContent.vue";
import { ApiError } from "../../api";
import { state } from "../../store";
import {
  aspiceApi, assignerLabel, categoryLabel, categoryOptions, functionChainOptions, multiLabels, nextRev,
  peopleLabel, priorityLabel, priorityOptions, reqSourceNames, reqSourceOptions, requirementTypes, resultNames,
  splitMethods, statusColors, statusNames, verificationMethodOptions, workItemTypeCodes,
  type AspiceBoundVersion, type AspiceComment, type AspiceDocument, type AspiceRevision, type ItemStatus, type RequirementType, type ReviewRecord,
  type TestCase, type WorkItem,
} from "../../utils/aspiceApi";

const RichTextEditor = defineAsyncComponent(() => import("../RichTextEditor.vue"));

const props = defineProps<{ itemId: string; projectId: string; revealKey?: number; bound?: AspiceBoundVersion }>();
const emit = defineEmits<{
  close: [];
  openItem: [kind: "req" | "tc", id: string];
  changed: [];
  viewed: [];
  openDoc: [id: string];
}>();

const detail = ref<WorkItem>();
const loading = ref(false);
const error = ref("");
const editing = ref(false);
const saving = ref(false);
const statusBusy = ref(false);
const reviseBusy = ref(false);
const changeNote = ref("");
// 导航栈模式：挂载即打开；内部控制开关让关闭动画完整播放，@closed 后通知父级出栈销毁本层。
const visible = ref(true);
// 上层详情关闭露出本层时静默刷新（revealKey 由父级在 closeItem 时递增）；跳过首次。
let lastReveal = 0;
watch(() => props.revealKey, value => {
  if (value && value !== lastReveal) { lastReveal = value; if (detail.value && !editing.value) void load(false); }
});
const tab = ref<"basic" | "comments" | "links" | "versions" | "reviews">("basic");
const viewRev = ref("");
const compare = ref<{ left: string; right: string }>();
const reviseOpen = ref(false);
const commentBody = ref("");
const commentOpen = ref(false);
const commentBusy = ref(false);
// 保存冲突：他人已先保存同一需求（版本号不一致）时，保留编辑内容并让用户选择处理方式。
const conflictOpen = ref(false);
const conflictMessage = ref("");
const conflictBusy = ref(false);
const requirementOptions = ref<WorkItem[]>([]);
const requirementLoading = ref(false);
const testCaseOptions = ref<TestCase[]>([]);
const testCaseLoading = ref(false);
const documentOptions = ref<AspiceDocument[]>([]);
const documentLoading = ref(false);
const draft = reactive({
  title: "", description: "", acceptance_criteria: "", methods: [] as string[],
  category: "function", priority: "P2", source: "", applicability: "",
  // 负责人、分配人均为多选。
  owners: [] as string[], assigners: [] as string[],
  function_chain: [] as string[], req_source: [] as string[],
  up: [] as string[], down: [] as string[], tests: [] as string[], up_docs: [] as string[],
});
let sequence = 0;

// 评审锁定以「进行中的评审会话」为准（方案一：评审状态字段）：评审期间条目整体只读，
// 杜绝「编辑完成改草稿再编辑」绕过评审锁；评审完成后按结论自动落状态，编辑随之解锁。
const reviewLocked = computed(() => !!detail.value?.active_review);
const inReview = computed(() => detail.value?.status === "review");
const readOnly = computed(() => detail.value?.status === "obsolete" || reviewLocked.value);
// 仅草稿可编辑；编辑完成后须先撤回为草稿，评审中与已废弃一律锁定。
const canEdit = computed(() => detail.value?.status === "draft" && !viewingHistory.value && !reviewLocked.value);
const reqType = computed<RequirementType>(() => detail.value?.type || "StR");
const isStakeholder = computed(() => reqType.value === "StR");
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
const ids = (key: string): string[] => {
  const value = record.value[key];
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).map(item => (typeof item === "string" ? item : String((item as { id?: string }).id || ""))).filter(Boolean);
};
// 历史快照里的多选值可能是逗号串或数组。
const multi = (key: string): string[] => {
  const value = record.value[key];
  if (Array.isArray(value)) return value.map(String);
  return value ? String(value).split(",").filter(Boolean) : [];
};
const display = computed(() => ({
  id: detail.value?.id || props.itemId,
  title: text("title"), description: text("description"), acceptance: text("acceptance_criteria"),
  methods: splitMethods(text("verification_methods")),
  category: text("category") || "function", priority: text("priority") || "P2",
  status: (text("status") || "draft") as ItemStatus,
  source: text("source"), applicability: text("applicability"), rev: text("rev") || latestRev.value,
  functionChain: multi("function_chain"), reqSource: multi("req_source"),
  up: ids("up"), down: ids("down"), tests: ids("tests"), upDocs: ids("up_docs"),
}));
// 文档只有编号快照：名称/版本取当前详情里的上游文档列表。
const docOf = (id: string) => detail.value?.up_docs?.find(item => item.id === id);
const docLabel = (id: string) => { const doc = docOf(id); return doc ? `${doc.name}${doc.rev ? ` · ${doc.rev}` : ""}` : id; };
const typeMeta = computed(() => requirementTypes[reqType.value]);
const processNames: Record<string, string> = {
  "SYS.1": "需求获取", "SYS.2": "系统需求分析", "SYS.3": "系统架构设计",
  "SYS.4": "系统集成与集成验证", "SYS.5": "系统验证",
  "SWE.1": "软件需求分析", "SWE.6": "软件验证", "HWE.1": "硬件需求分析", "HWE.4": "依据硬件需求进行验证",
};
const processCode = computed(() => text("process") || typeMeta.value.process);
const userName = (id?: string | null) => (id ? state.users.find(user => user.id === id)?.name || id : "");
// 负责人、分配人（多选）：当前版本直接用接口返回的姓名；历史快照与评审绑定版本只存 ID，按通讯录解析。
const peopleNames = (key: "owner" | "assigned_by", names?: string[]) => {
  const ids = multi(key);
  if (!ids.length) return [] as string[];
  return viewingHistory.value ? ids.map(userName) : names || [];
};
const ownerLabel = computed(() => peopleLabel(peopleNames("owner", detail.value?.owner_names)));
const assignerLabelValue = computed(() => assignerLabel(peopleNames("assigned_by", detail.value?.assigner_names)));
const stamp = (value?: string | null) => {
  if (!value) return "—";
  const [date = "", time = ""] = value.replace("T", " ").split(" ");
  const [y = "", m = "", d = ""] = date.split("-");
  return `${y}年${m}月${d}日 ${time.slice(0, 5)}`;
};
const reviewRecords = computed<ReviewRecord[]>(() => (detail.value?.review_records || []) as ReviewRecord[]);
const activeReview = computed(() => detail.value?.active_review || null);
const latestRejection = computed(() => reviewRecords.value.find(item => item.decision === "rejected") || null);
const comments = computed<AspiceComment[]>(() => detail.value?.comments || []);
const isPlainComment = (body: string) => !/<[a-z][\s\S]*>/i.test(body);

const primaryStatus = computed<ItemStatus | "">(() => {
  const current = detail.value?.status;
  if (current === "draft") return "written";
  // 编辑完成可撤回；驳回与已废弃都可回到草稿继续编辑（已废弃只是状态，不是删除）。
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
const canRevise = computed(() => detail.value?.status === "released" && !viewingHistory.value);
// 版本信息行：从新到旧。每个版本行的变更说明就是升到该版本时填写的升版说明；当前版本随条目实时变化。
const versionRows = computed(() =>
  revisions.value.map(revision => ({
    rev: revision.rev,
    note: revision.change_note || "无",
  })));
// 需求类型与优先级按选项区分颜色（主题变量，随明暗主题变化）。
const categoryColors: Record<string, string> = {
  function: "var(--el-color-primary)", performance: "var(--el-color-success)",
  interface: "var(--el-color-warning)", constraint: "#7c3aed",
};
const priorityColors: Record<string, string> = {
  P0: "var(--el-color-danger)", P1: "var(--el-color-warning)",
  P2: "var(--el-color-primary)", P3: "var(--el-text-color-secondary)",
};
const acceptFieldLabel = computed(() => (isStakeholder.value ? "涉众接受条件" : "验收准则"));
const bodyFieldLabel = computed(() => (isStakeholder.value ? "涉众需求正文" : "需求正文"));
const linkTitle = (kind: "req" | "tc", id: string) => {
  const current = kind === "req"
    ? [...(detail.value?.up || []), ...(detail.value?.down || [])].find(item => item.id === id)
    : (detail.value?.tests || []).find(item => item.id === id);
  return current?.title || "";
};
// 关联表格行：编号 / 标题 / 状态；历史快照只存编号，状态与标题显示为占位。
const linkStatus = (kind: "req" | "tc", id: string) => {
  const current = kind === "req"
    ? [...(detail.value?.up || []), ...(detail.value?.down || [])].find(item => item.id === id)
    : (detail.value?.tests || []).find(item => item.id === id);
  return current?.status || "";
};
const linkRows = (key: "up" | "down" | "tests") =>
  display.value[key].map(id => ({ id, title: key === "tests" ? linkTitle("tc", id) : linkTitle("req", id), status: key === "tests" ? linkStatus("tc", id) : linkStatus("req", id) }));
const docRows = computed(() => display.value.upDocs.map(id => ({ id, name: docOf(id)?.name || "文档已删除或不可用", rev: docOf(id)?.rev || "—", file_type: docOf(id)?.file_type || "—" })));
const rowId = (row: unknown) => (row as { id?: string }).id || "";
const resultOf = (id: string) => detail.value?.tests?.find(item => item.id === id)?.result || "";
// 取消关联保护：本需求或对端用例处于评审中/发布状态时不能解除关联（服务端同样强制校验）。
const unlinkHint = (test: { id: string; status?: string }) => {
  if (inReview.value) return "需求正在评审中，关联已锁定";
  if (detail.value?.status === "released") return "需求处于「发布」状态，不能取消关联";
  if (test.status === "review" || test.status === "released") return `${test.id} 处于「${statusNames[test.status]}」状态，不能取消关联`;
  return "";
};
const isConflict = (reason: unknown): reason is ApiError => reason instanceof ApiError && reason.status === 409;
const commentReady = computed(() => /<img[\s\S]*?>/i.test(commentBody.value) || commentBody.value.replace(/<[^>]+>/g, "").trim().length > 0);
// 评论只能写在当前版本上；评审中与已废弃的需求不允许添加。
const canComment = computed(() => !!detail.value && !readOnly.value && !viewingHistory.value);
const commentHint = computed(() => {
  if (canComment.value) return "";
  return viewingHistory.value ? "历史版本或评审版本为只读，请切回当前版本后评论" : "评审中或已废弃的需求不能添加评论";
});

async function load(trackView = true) {
  if (!props.itemId || !props.projectId) return;
  const request = ++sequence; loading.value = true; error.value = ""; editing.value = false;
  try {
    const result = await aspiceApi.getWorkItem(props.projectId, props.itemId);
    if (request !== sequence) return;
    detail.value = result; changeNote.value = ""; viewRev.value = props.bound?.rev || result.rev;
    boundActive.value = true; conflictOpen.value = false;
    if (trackView) {
      try { await aspiceApi.recordView(props.projectId, "req", props.itemId); if (request === sequence) emit("viewed"); }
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
async function searchTestCases(value: string) {
  testCaseLoading.value = true;
  try {
    const result = await aspiceApi.listTestCases({ project_id: props.projectId, q: value.trim() });
    testCaseOptions.value = result.items.filter(item => item.status !== "obsolete");
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "测试用例加载失败"); }
  finally { testCaseLoading.value = false; }
}
async function loadDocuments() {
  documentLoading.value = true;
  try { documentOptions.value = (await aspiceApi.listDocuments(props.projectId)).items; }
  catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "上游文档加载失败"); }
  finally { documentLoading.value = false; }
}
function openDoc(id: string) {
  if (editing.value) { ElMessage.warning("请先保存或取消当前编辑"); return; }
  emit("openDoc", id);
}
function startEdit() {
  if (!detail.value || !canEdit.value) return;
  Object.assign(draft, {
    title: detail.value.title, description: detail.value.description || "",
    acceptance_criteria: detail.value.acceptance_criteria || "",
    methods: splitMethods(detail.value.verification_methods),
    category: detail.value.category || "function", priority: detail.value.priority || "P2",
    owners: [...(detail.value.owners || [])], source: detail.value.source || "", applicability: detail.value.applicability || "",
    function_chain: [...(detail.value.function_chain || [])], req_source: [...(detail.value.req_source || [])],
    up: (detail.value.up || []).map(item => item.id), down: (detail.value.down || []).map(item => item.id),
    tests: (detail.value.tests || []).map(item => item.id),
    up_docs: (detail.value.up_docs || []).map(item => item.id),
    assigners: [...(detail.value.assigners || [])],
  });
  editing.value = true; void searchRequirements("");
  if (isStakeholder.value) void loadDocuments(); else void searchTestCases("");
}
async function save() {
  if (!detail.value || !draft.title.trim() || saving.value) return;
  saving.value = true;
  const wasReleased = detail.value.status === "released";
  try {
    const result = await aspiceApi.updateWorkItem(props.projectId, detail.value.id, {
      title: draft.title.trim(), description: draft.description,
      acceptance_criteria: isStakeholder.value ? detail.value.acceptance_criteria : draft.acceptance_criteria || null,
      verification_methods: draft.methods, applicability: draft.applicability || null,
      category: draft.category, priority: draft.priority, owner: draft.owners, source: draft.source,
      function_chain: draft.function_chain, req_source: draft.req_source,
      assigned_by: draft.assigners,
      up: draft.up, down: draft.down, up_docs: isStakeholder.value ? draft.up_docs : undefined,
      // 关联测试为双向关联：服务端全量替换用例侧的验证需求（唯一存储点），一次请求原子完成。
      tests: isStakeholder.value ? undefined : draft.tests,
      // 乐观锁：带上打开详情时的版本号；版本不一致说明他人已先保存。
      _version: detail.value._version,
    });
    detail.value = result; editing.value = false; viewRev.value = result.rev; boundActive.value = false;
    if (wasReleased && result.status === "written") ElMessage.info("已保存；发布条目已回落为编辑完成，请重新发起评审");
    else ElMessage.success("保存成功");
    emit("changed"); await load(false);
  } catch (reason) {
    // 保存冲突不丢弃已填写的内容：弹出冲突处理框，由用户选择放弃或基于最新内容继续。
    if (isConflict(reason)) { conflictMessage.value = reason.message; conflictOpen.value = true; return; }
    // 其他校验错误同样保留编辑内容，便于修正后重新保存。
    ElMessage.error(reason instanceof Error ? reason.message : "保存失败");
  } finally {
    saving.value = false;
  }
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
    detail.value = await aspiceApi.getWorkItem(props.projectId, props.itemId);
    conflictOpen.value = false;
    ElMessage.info("已载入最新内容，请核对后再次点击保存");
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : "重新加载失败");
  } finally {
    conflictBusy.value = false;
  }
}
// 状态流转、解除关联等快捷操作遇到并发冲突：直接刷新到最新内容并提示。
async function onStale(message: string) {
  ElMessage.warning(message);
  await load(false);
}
async function transition(target: ItemStatus) {
  // 评审锁定（进行中的评审会话）期间禁止一切流转；已废弃可恢复为草稿。
  if (!detail.value || statusBusy.value || reviewLocked.value) return;
  // 只有废弃需要确认；标记编辑完成、撤回草稿、恢复草稿等流转直接执行。
  if (target === "obsolete") {
    const confirmed = await ElMessageBox.confirm(`废弃 ${detail.value.id} 后状态变为已废弃，内容暂不可编辑，编号继续保留。之后可随时「恢复为草稿」继续编辑；已废弃条目仍显示在列表中。`, "确认废弃", { type: "warning", confirmButtonText: "确认废弃", cancelButtonText: "取消" }).then(() => true).catch(() => false);
    if (!confirmed) return;
  }
  statusBusy.value = true;
  try {
    detail.value = await aspiceApi.updateWorkItem(props.projectId, props.itemId, { status: target, _version: detail.value._version });
    ElMessage.success(target === "obsolete" ? "已设为已废弃" : `已流转至${statusNames[target]}`); emit("changed"); await load(false);
  } catch (reason) {
    if (isConflict(reason)) await onStale("该需求已被他人修改，已为你刷新到最新内容");
    else ElMessage.error(reason instanceof Error ? reason.message : "状态流转失败");
  }
  finally { statusBusy.value = false; }
}
async function revise() {
  if (!detail.value || !changeNote.value.trim() || reviseBusy.value || !canRevise.value) return;
  reviseBusy.value = true;
  try {
    const result = await aspiceApi.reviseWorkItem(props.projectId, props.itemId, changeNote.value.trim());
    detail.value = result; changeNote.value = ""; reviseOpen.value = false; viewRev.value = result.rev;
    ElMessage.success(`已升至 ${result.rev}，新版本已回到草稿，可继续编辑`); emit("changed"); await load(false);
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "升版失败"); }
  finally { reviseBusy.value = false; }
}
function openRevise() {
  if (!detail.value) return;
  if (!canRevise.value) { ElMessage.info(`仅“发布”状态的需求可升版，当前为${statusNames[detail.value.status]}`); return; }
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
  if (editing.value) { ElMessage.warning("请先保存或取消当前编辑"); return;
  }
  emit("openItem", kind, id);
}
async function unlinkTest(testId: string) {
  if (!detail.value) return;
  const confirmed = await ElMessageBox.confirm(`解除 ${testId} 与 ${props.itemId} 的验证关联？（双向解除，用例本身保留）`, "解除关联", { type: "warning", confirmButtonText: "解除", cancelButtonText: "取消" }).then(() => true).catch(() => false);
  if (!confirmed) return;
  try {
    // 双向解除：保持其余用例不变，仅去掉本条；服务端同步改写用例侧 verifies。
    const remaining = (detail.value.tests || []).map(item => item.id).filter(id => id !== testId);
    await aspiceApi.updateWorkItem(props.projectId, props.itemId, { tests: remaining, _version: detail.value._version });
    ElMessage.success(`已解除 ${testId} 的关联`); emit("changed"); await load(false);
  } catch (reason) {
    if (isConflict(reason)) await onStale("该需求已被他人修改，已为你刷新到最新内容");
    else ElMessage.error(reason instanceof Error ? reason.message : "解除失败");
  }
}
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
    const result = await aspiceApi.createComment({ project_id: props.projectId, item_kind: "req", item_id: props.itemId, body });
    if (detail.value) detail.value.comments = result.items;
    commentBody.value = ""; commentOpen.value = false; ElMessage.success("评论已提交");
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "评论提交失败"); }
  finally { commentBusy.value = false; }
}
function openCompare(newer: AspiceRevision, older: AspiceRevision | undefined) {
  if (!older) { ElMessage.info("这是最早版本，没有可对比的对象"); return; }
  compare.value = { left: older.rev, right: newer.rev };
}
// 版本对比：左右各选一个版本，按分组展示详情页的全部信息（不含创建/更新人与时间），分组默认折叠。
const compareGroups: { name: string; label: string; fields: { key: string; label: string }[] }[] = [
  { name: "basic", label: "基本信息", fields: [
    { key: "title", label: "标题" }, { key: "description", label: "正文" },
    { key: "acceptance_criteria", label: "验收准则" }, { key: "verification_methods", label: "验证方法" }] },
  { name: "props", label: "属性", fields: [
    { key: "category", label: "需求类型" }, { key: "function_chain", label: "功能域" }, { key: "req_source", label: "需求来源" },
    { key: "priority", label: "优先级" }, { key: "process", label: "主责工程过程" }, { key: "owner", label: "负责人" }] },
  { name: "state", label: "状态与版本", fields: [{ key: "status", label: "状态" }, { key: "rev", label: "版本" }] },
  { name: "links", label: "关联", fields: [
    { key: "up_docs", label: "上游文档" }, { key: "up", label: "上游需求" }, { key: "down", label: "下游需求" }, { key: "tests", label: "关联测试" }] },
];
const activeCompare = ref<string[]>([]);
const compareSnapshot = (rev?: string) => (rev ? revisions.value.find(item => item.rev === rev)?.snapshot || null : null);
function compareValue(snap: Record<string, unknown> | null | undefined, key: string) {
  if (!snap) return "—";
  const value = snap[key];
  if (value === null || value === undefined || value === "") return "—";
  if (key === "status") return statusNames[value as ItemStatus] || String(value);
  if (key === "priority") return priorityLabel(String(value));
  if (key === "category") return categoryLabel(String(value));
  if (key === "owner") return String(value).split(",").filter(Boolean).map(userName).join("、") || "—";
  if (key === "verification_methods") return splitMethods(String(value)).join("、") || "—";
  if (key === "function_chain") return String(value).split(",").filter(Boolean).join("、") || "—";
  if (key === "req_source") return multiLabels(String(value).split(",").filter(Boolean), reqSourceNames).join("、") || "—";
  if (key === "up_docs") return (value as unknown[]).map(item => (typeof item === "object" && item ? String((item as { id?: string }).id || "") : String(item))).map(docLabel).join("、") || "—";
  if (Array.isArray(value)) return value.map(item => (typeof item === "object" && item ? String((item as { id?: string }).id || "") : String(item))).join("、") || "—";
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

// 详情弹窗导航栈模式：挂载即打开；关闭（动画结束后）通知父级出栈销毁本层。
watch(() => [props.itemId, props.projectId], () => {
  if (props.itemId) {
    tab.value = "basic"; viewRev.value = ""; boundActive.value = true; compare.value = undefined; commentBody.value = ""; commentOpen.value = false; conflictOpen.value = false;
    void load();
  }
}, { immediate: true });
</script>

<template>
  <el-dialog v-model="visible" title="需求详情" width="90vw" top="5vh" :close-on-click-modal="false" append-to-body class="aspice-detail-dialog reqd-dialog" @closed="emit('close')">
    <div v-loading="loading" class="reqd-wrap">
      <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" />
      <template v-if="detail">
        <!-- 左右分栏：左=头部/页签内容（独立滚动），右=属性（独立滚动）；关闭按钮在右上 -->
        <div class="reqd-layout">
          <div class="reqd-left">
        <!-- 头部：编号 / 多功能选择 / 编辑；标题；负责人 / 分配人 / 状态 -->
        <div class="reqd-head">
          <div class="reqd-head-top">
            <span class="aspice-number reqd-id">{{ display.id }}</span>
            <span class="aspice-status" :style="{ '--status-color': statusColors[display.status] }">{{ statusNames[display.status] }}</span>
            <!-- 评审状态（方案一）：有进行中的评审会话即显示，评审期间锁定编辑与流转 -->
            <span v-if="reviewLocked" class="aspice-status reqd-review-flag" :style="{ '--status-color': statusColors.review }">评审状态：评审中</span>
            <span class="aspice-process-tag" :class="typeMeta?.tone">{{ typeMeta?.name }} · {{ workItemTypeCodes[reqType] }}</span>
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
                      <el-dropdown-item command="obsolete" divided :disabled="readOnly || viewingHistory">废弃</el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
              </template>
            </div>
          </div>
          <el-input v-if="editing" v-model="draft.title" maxlength="200" class="aspice-title-input" aria-label="标题" />
          <h2 v-else class="reqd-title">{{ display.title }}</h2>
          <div class="reqd-people">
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
            <div class="reqd-person reqd-person-status">
              <span>状态</span>
              <div>
                <span class="aspice-status" :style="{ '--status-color': statusColors[display.status] }">{{ statusNames[display.status] }}</span>
                <small v-if="reviewLocked && activeReview">评审中：{{ activeReview.title }}（结果在完成评审后写入）</small>
                <small v-else-if="detail.status === 'rejected'">评审未通过，可重新编辑</small>
              </div>
            </div>
          </div>
        </div>

        <!-- 历史版本不再弹提示条：头部徽章「历史版本 vX」与右侧版本下拉已体现 -->
        <!-- 评审锁定提示：有进行中的评审会话时整体只读，等待评审完成 -->
        <el-alert v-if="reviewLocked" class="aspice-history-tip" type="info" show-icon :closable="false"
          :title="`评审状态：评审中${activeReview ? `（${activeReview.title}）` : ''}，内容、关联与状态已锁定；评审结果在点击「完成评审」后写入`" />
        <el-alert v-else-if="detail.status === 'rejected' && latestRejection" class="aspice-history-tip" type="warning" show-icon :closable="false"
          :title="`评审未通过（${latestRejection.session_title}）${latestRejection.reviewer_name ? ` · ${latestRejection.reviewer_name}` : ''}${latestRejection.comment ? `：${latestRejection.comment}` : ''}`" />

        <main class="reqd-main">
            <div class="reqd-tabs-bar">
              <el-tabs v-model="tab" class="reqd-tabs">
                <el-tab-pane label="基本信息" name="basic" />
                <el-tab-pane label="关联" name="links" />
                <el-tab-pane label="版本信息" name="versions" />
                <el-tab-pane label="评审记录" name="reviews" />
                <!-- 页签标题只认 label 属性或 #label 插槽；默认插槽只放内容 -->
                <el-tab-pane name="comments">
                  <template #label>评论<span v-if="comments.length" class="reqd-tab-count">{{ comments.length }}</span></template>
                </el-tab-pane>
              </el-tabs>
            </div>

            <!-- 基本信息 -->
            <template v-if="tab === 'basic'">
              <section class="aspice-detail-section">
                <h3><el-icon><Document /></el-icon>{{ bodyFieldLabel }}</h3>
                <el-input v-if="editing" v-model="draft.description" type="textarea" :rows="7" :placeholder="isStakeholder ? '从涉众角度描述一个独立期望，引用来源证据中的原话与位置' : '描述这条需求要实现的内容'" />
                <div v-else class="aspice-detail-text">{{ display.description || '暂无正文' }}</div>
              </section>
              <template v-if="!isStakeholder">
                <section class="aspice-detail-section">
                  <h3><el-icon><Files /></el-icon>{{ acceptFieldLabel }}</h3>
                  <el-input v-if="editing" v-model="draft.acceptance_criteria" type="textarea" :rows="3" placeholder="对方如何判断期望已实现，保留业务层表达" />
                  <div v-else class="aspice-detail-text">{{ display.acceptance || '尚未填写' }}</div>
                </section>
                <section class="aspice-detail-section">
                  <h3><el-icon><Grid /></el-icon>验证方法</h3>
                  <el-select v-if="editing" v-model="draft.methods" multiple style="width:100%" placeholder="选择验证方法（可多选）">
                    <el-option v-for="item in verificationMethodOptions" :key="item" :label="item" :value="item" />
                  </el-select>
                  <div v-else-if="display.methods.length" class="aspice-tag-row">
                    <el-tag v-for="item in display.methods" :key="item" effect="plain" class="reqd-method-tag">{{ item }}</el-tag>
                  </div>
                  <div v-else class="aspice-detail-text">尚未选择验证方法</div>
                </section>
              </template>
            </template>

            <!-- 评论：页签内只保留评论列表与「评论」按钮；点击按钮弹出输入评论弹窗 -->
            <template v-else-if="tab === 'comments'">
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

            <!-- 关联：上半部分为需求关联，下半部分为测试用例关联。
                 涉众需求 = 上游文档 + 下游需求（无测试用例）；系统需求 = 上游需求 + 下游需求 + 测试用例；
                 软件/硬件需求 = 上游需求 + 测试用例。 -->
            <template v-else-if="tab === 'links'">
              <section class="aspice-detail-section reqd-link-group">

                <!-- 涉众需求：上游 = 文档管理中的资料 -->
                <div v-if="isStakeholder" class="reqd-link-block">
                  <h4><el-icon><FolderOpened /></el-icon>上游</h4>
                  <el-select v-if="editing" v-model="draft.up_docs" multiple filterable :loading="documentLoading" style="width:100%" placeholder="搜索并选择上游文档，可多选">
                    <el-option v-for="doc in documentOptions" :key="doc.id" :label="`${doc.name} · ${doc.rev}`" :value="doc.id" />
                  </el-select>
                  <el-table v-else-if="docRows.length" :data="docRows" size="small" class="reqd-link-table" row-key="id" @row-click="(row: unknown) => openDoc(rowId(row))">
                    <el-table-column prop="name" label="文档名称" min-width="240" show-overflow-tooltip />
                    <el-table-column prop="rev" label="版本" width="110" />
                    <el-table-column prop="file_type" label="类型" width="90" />
                  </el-table>
                  <div v-else class="aspice-linked-empty">暂无上游文档</div>
                </div>

                <div v-else class="reqd-link-block">
                  <h4><el-icon><Connection /></el-icon>上游需求</h4>
                  <el-select v-if="editing" v-model="draft.up" multiple filterable remote :remote-method="searchRequirements" :loading="requirementLoading" style="width:100%" placeholder="搜索编号或标题后选择需求，可多选">
                    <el-option v-for="item in requirementOptions" :key="item.id" :label="`${item.id} · ${item.title}`" :value="item.id" />
                  </el-select>
                  <el-table v-else-if="display.up.length" :data="linkRows('up')" size="small" class="reqd-link-table" row-key="id" @row-click="(row: unknown) => openRelated('req', rowId(row))">
                    <el-table-column prop="id" label="编号" width="150" />
                    <el-table-column prop="title" label="标题" min-width="220" show-overflow-tooltip><template #default="{ row }">{{ row.title || '打开需求详情' }}</template></el-table-column>
                    <el-table-column label="状态" width="110"><template #default="{ row }"><span class="aspice-status" :style="{ '--status-color': statusColors[row.status as ItemStatus] }">{{ row.status ? statusNames[row.status as ItemStatus] : '—' }}</span></template></el-table-column>
                  </el-table>
                  <div v-else class="aspice-linked-empty">暂无上游需求</div>
                </div>

                <!-- 下游需求：仅涉众需求与系统需求有下一层需求 -->
                <div v-if="isStakeholder || reqType === 'SYS'" class="reqd-link-block">
                  <h4><el-icon><Connection /></el-icon>下游需求</h4>
                  <el-select v-if="editing" v-model="draft.down" multiple filterable remote :remote-method="searchRequirements" :loading="requirementLoading" style="width:100%" placeholder="搜索编号或标题后选择需求，可多选">
                    <el-option v-for="item in requirementOptions" :key="item.id" :label="`${item.id} · ${item.title}`" :value="item.id" />
                  </el-select>
                  <el-table v-else-if="display.down.length" :data="linkRows('down')" size="small" class="reqd-link-table" row-key="id" @row-click="(row: unknown) => openRelated('req', rowId(row))">
                    <el-table-column prop="id" label="编号" width="150" />
                    <el-table-column prop="title" label="标题" min-width="220" show-overflow-tooltip><template #default="{ row }">{{ row.title || '打开需求详情' }}</template></el-table-column>
                    <el-table-column label="状态" width="110"><template #default="{ row }"><span class="aspice-status" :style="{ '--status-color': statusColors[row.status as ItemStatus] }">{{ row.status ? statusNames[row.status as ItemStatus] : '—' }}</span></template></el-table-column>
                  </el-table>
                  <div v-else class="aspice-linked-empty">暂无下游需求</div>
                </div>
              </section>

              <!-- 测试用例关联：涉众需求不关联测试用例 -->
              <section v-if="!isStakeholder" class="aspice-detail-section">
                <h3><el-icon><Tickets /></el-icon>测试用例关联</h3>
                <el-select v-if="editing" v-model="draft.tests" multiple filterable remote :remote-method="searchTestCases" :loading="testCaseLoading" style="width:100%" placeholder="搜索用例编号或标题后选择，可多选">
                  <el-option v-for="item in testCaseOptions" :key="item.id" :label="`${item.id} · ${item.title}`" :value="item.id" />
                </el-select>
                <el-table v-else-if="display.tests.length" :data="linkRows('tests')" size="small" class="reqd-link-table" row-key="id" @row-click="(row: unknown) => openRelated('tc', rowId(row))">
                  <el-table-column prop="id" label="编号" width="150" />
                  <el-table-column prop="title" label="标题" min-width="220" show-overflow-tooltip><template #default="{ row }">{{ row.title || '打开用例详情' }}</template></el-table-column>
                  <el-table-column label="状态" width="110"><template #default="{ row }"><span class="aspice-status" :style="{ '--status-color': statusColors[row.status as ItemStatus] }">{{ row.status ? statusNames[row.status as ItemStatus] : '—' }}</span></template></el-table-column>
                  <el-table-column label="执行结果" width="100"><template #default="{ row }">{{ resultOf(row.id) ? resultNames[resultOf(row.id)] : '—' }}</template></el-table-column>
                  <el-table-column v-if="!readOnly && !viewingHistory" label="操作" width="80"><template #default="{ row }"><el-button link type="danger" size="small" :disabled="!!unlinkHint(row as { id: string; status?: string })" :title="unlinkHint(row as { id: string; status?: string }) || undefined" @click.stop="unlinkTest(row.id)">解除</el-button></template></el-table-column>
                </el-table>
                <div v-else class="aspice-linked-empty">暂无关联的测试用例</div>
              </section>
            </template>

            <!-- 版本信息：从新到旧；变更说明是升到下一版时填写的，当前版本尚无 -->
            <template v-else-if="tab === 'versions'">
              <el-table v-if="revisions.length" :data="versionRows" size="small" class="reqd-version-table" row-key="rev" @row-click="(row: unknown) => { viewRev = rowId(row); boundActive = false }">
                <el-table-column label="版本号" width="180">
                  <template #default="{ row }"><b>{{ row.rev }}</b><span v-if="row.rev === latestRev" class="aspice-history-flag">当前版本</span></template>
                </el-table-column>
                <el-table-column label="变更说明" min-width="300"><template #default="{ row }">{{ row.note }}</template></el-table-column>
              </el-table>
              <div v-else class="aspice-linked-empty">暂无版本记录</div>
              <p class="aspice-form-hint">版本从上到下由新到旧。变更说明是升到该版本时填写的升版说明；历史版本的状态是该版本被替换时的状态，当前版本与需求的状态实时保持一致。点击行可查看该版本内容。</p>
            </template>

            <!-- 评审记录 -->
            <template v-else>
              <div v-if="reviewRecords.length" class="aspice-comment-list">
                <div v-for="item in reviewRecords" :key="item.session_id" class="aspice-comment aspice-review-record">
                  <div class="aspice-comment-head">
                    <b>{{ item.session_title }}</b>
                    <span v-if="item.rev" class="aspice-history-flag">评审版本 {{ item.rev }}</span>
                    <time>{{ stamp(item.reviewed_at) }}{{ item.reviewer_name ? ` · ${item.reviewer_name}` : '' }}</time>
                  </div>
                  <div class="aspice-review-record-meta">
                    <span class="aspice-status" :style="{ '--status-color': statusColors[item.decision as ItemStatus] }">{{ statusNames[item.decision as ItemStatus] || item.decision }}</span>
                    <span class="aspice-description">评审结论</span>
                  </div>
                  <!-- 评审意见为富文本时按富文本展示，与评审页保存的内容一致 -->
                  <RichTextContent v-if="item.comment && !isPlainComment(item.comment)" class="reqd-review-comment" :value="item.comment" image-preview />
                  <p v-else>{{ item.comment || '未填写评审意见' }}</p>
                </div>
              </div>
              <div v-else class="aspice-linked-empty">
                <template v-if="inReview">需求正在评审中，评审结论将在裁决后记录在此。</template>
                <template v-else>暂无评审记录。编辑完成的需求可在「需求评审」页发起评审。</template>
              </div>
            </template>
          </main>
          </div>

          <!-- 属性 -->
          <aside class="reqd-side">
            <h3 class="reqd-side-title"><el-icon><Grid /></el-icon>属性</h3>
            <div class="aspice-props">
              <div class="aspice-prop">
                <span>主责工程过程</span>
                <div>{{ processCode }} · {{ processNames[processCode] || '—' }}</div>
              </div>
              <div class="aspice-prop">
                <span>版本</span>
                <el-select v-model="viewRev" :disabled="editing" size="small" aria-label="切换查看版本" style="width:100%" @change="boundActive = false">
                  <el-option v-for="revision in revisions" :key="revision.rev" :label="bound?.rev === revision.rev ? `${revision.rev}（评审版本）` : revision.rev" :value="revision.rev" />
                </el-select>
              </div>
              <div class="aspice-prop">
                <span>功能域</span>
                <el-select v-if="editing" v-model="draft.function_chain" multiple style="width:100%" placeholder="选择功能域，可多选">
                  <el-option v-for="item in functionChainOptions" :key="item.value" :label="item.label" :value="item.value" />
                </el-select>
                <div v-else>{{ display.functionChain.join('、') || '—' }}</div>
              </div>
              <div class="aspice-prop">
                <span>需求类型</span>
                <el-select v-if="editing" v-model="draft.category" style="width:100%">
                  <el-option v-for="item in categoryOptions" :key="item.value" :label="item.label" :value="item.value" />
                </el-select>
                <div v-else><span class="aspice-status reqd-prop-tag" :style="{ '--status-color': categoryColors[display.category] || 'var(--el-text-color-regular)' }">{{ categoryLabel(display.category) }}</span></div>
              </div>
              <div class="aspice-prop">
                <span>需求来源</span>
                <el-select v-if="editing" v-model="draft.req_source" multiple style="width:100%" placeholder="选择需求来源，可多选">
                  <el-option v-for="item in reqSourceOptions" :key="item.value" :label="item.label" :value="item.value" />
                </el-select>
                <div v-else>{{ multiLabels(display.reqSource, reqSourceNames).join('、') || '—' }}</div>
              </div>
              <div class="aspice-prop">
                <span>优先级</span>
                <el-select v-if="editing" v-model="draft.priority" style="width:100%">
                  <el-option v-for="item in priorityOptions" :key="item.value" :label="item.value" :value="item.value" />
                </el-select>
                <div v-else><span class="aspice-status reqd-prop-tag" :style="{ '--status-color': priorityColors[display.priority] || 'var(--el-text-color-regular)' }">{{ priorityLabel(display.priority) }}</span></div>
              </div>
              <div class="aspice-prop">
                <span>基线</span>
                <div class="reqd-baseline"><span class="aspice-muted">未纳入基线</span><small>由基线管理维护，此处只读</small></div>
              </div>
              <div class="aspice-prop"><span>创建人</span><div>{{ detail.created_by_name || '—' }}</div></div>
              <div class="aspice-prop"><span>创建时间</span><div>{{ stamp(detail.created_at) }}</div></div>
              <div class="aspice-prop"><span>更新人</span><div>{{ detail.updated_by_name || '—' }}</div></div>
              <div class="aspice-prop"><span>更新时间</span><div>{{ stamp(detail.updated_at) }}</div></div>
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
      <p class="aspice-form-hint">升版后版本号自动加一，并保存当前完整字段与关联的快照；新版本回到草稿，可继续编辑并重新走评审发布。</p>
    </template>
    <template #footer><el-button @click="reviseOpen=false">取消</el-button><el-button type="primary" :disabled="!changeNote.trim()" :loading="reviseBusy" @click="revise">确认升版</el-button></template>
  </el-dialog>

  <!-- 保存冲突：他人已先保存同一需求。不丢弃已填写内容，由用户选择放弃或基于最新内容继续编辑 -->
  <el-dialog v-model="conflictOpen" title="保存冲突" width="min(560px,94vw)" append-to-body :close-on-click-modal="false">
    <el-alert :title="conflictMessage" type="warning" show-icon :closable="false" />
    <p class="aspice-form-hint">你填写的内容已保留。可以放弃本次修改查看最新内容；也可以载入最新内容后保留已填写的内容，再次保存将以你的内容覆盖对方的修改。</p>
    <template #footer>
      <el-button :loading="conflictBusy" @click="discardMine">放弃我的修改并查看最新内容</el-button>
      <el-button type="primary" :loading="conflictBusy" @click="keepMine">保留我的修改，继续编辑</el-button>
    </template>
  </el-dialog>

  <!-- 输入评论：仅经评论页签的「评论」按钮进入；与 PMS 任务一致的完整富文本工具栏，图片经 ASPICE 图片接口上传 -->
  <el-dialog v-model="commentOpen" :title="`发表评论 · ${itemId}`" width="min(760px,92vw)" top="12vh" append-to-body :close-on-click-modal="false" @closed="commentBody = ''">
    <RichTextEditor v-model="commentBody" label="评论内容" :upload-image="uploadCommentImage" />
    <p class="aspice-form-hint">支持富文本，可粘贴或上传图片（单张不超过 5MB）。</p>
    <template #footer>
      <el-button @click="commentOpen=false">取消</el-button>
      <el-button type="primary" :loading="commentBusy" :disabled="!commentReady" @click="postComment">发表评论</el-button>
    </template>
  </el-dialog>
</template>
