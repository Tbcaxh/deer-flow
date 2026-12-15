import { api } from "../api";

export type AspiceKind = "req" | "tc" | "doc";
export type RequirementType = "StR" | "SYS" | "SWR" | "HWR";
export type TestProcess = "SYS.4" | "SYS.5" | "SWE.6" | "HWE.4";
export type ItemStatus = "draft" | "written" | "review" | "released" | "rejected" | "obsolete";

export interface AspiceProject { id: string; name: string; code?: string; is_default: number }
export interface LinkedItem { id: string; title: string; result?: string; status?: ItemStatus }
/** 涉众需求的上游资料：文档管理中的文档 */
export interface LinkedDoc { id: string; name: string; rev: string; file_type: string }
export interface AspiceComment { id: string; body: string; author_name: string; created_at: string }
export interface AspiceRevision {
  rev: string;
  change_note: string;
  operator_name?: string;
  created_at: string;
  snapshot?: Record<string, unknown> | null;
}
/** 负责人、分配人为多选：接口返回用户 ID 列表与姓名列表（下标一一对应）。 */
export interface AspicePeople {
  owners: string[];
  owner_names: string[];
  assigners: string[];
  assigner_names: string[];
  assigned_at?: string | null;
}
export interface WorkItem extends AspicePeople {
  id: string;
  project_id?: string;
  type: RequirementType;
  title: string;
  description?: string;
  acceptance_criteria?: string | null;
  verification_methods?: string | null;
  applicability?: string | null;
  category?: string;
  status: ItemStatus;
  priority?: string;
  process?: string;
  source?: string;
  rev: string;
  /** 乐观锁版本号：保存时原样带回，过期即判定为并发冲突 */
  _version?: number;
  created_at?: string;
  updated_at?: string;
  updated_by?: string;
  up?: LinkedItem[];
  down?: LinkedItem[];
  tests?: LinkedItem[];
  /** 涉众需求的上游文档 */
  up_docs?: LinkedDoc[];
  revisions?: AspiceRevision[];
  comments?: AspiceComment[];
  /** 进行中的评审（评审中状态时存在；结论暂存期间同样存在） */
  active_review?: ActiveReview | null;
  /** 已完成评审的裁决记录（倒序；进行中评审的暂存结论不在此列） */
  review_records?: ReviewRecord[];
  /** 详情属性：功能链 / 需求来源（多选）；创建人、更新人（平台维护） */
  function_chain?: string[];
  req_source?: string[];
  created_by_name?: string | null;
  updated_by_name?: string | null;
}
export interface ActiveReview { id: string; title: string; created_at?: string }
export interface ReviewRecord {
  session_id: string; session_title: string;
  /** 本次评审绑定的需求版本 */
  rev?: string;
  decision: string;
  comment: string; reviewer_name?: string; reviewed_at?: string;
}
/** 详情页「评审状态」徽标：评审中（锁定）/ 未在评审 */
export type ReviewLockState = "locked" | "none";
export interface TestCaseStep {
  /** 步骤编号（1、2、3…） */
  seq: number;
  /** 步骤内容 */
  action: string;
  /** 预期结果 */
  expected: string;
  /** 实测结果 */
  actual: string;
  /** 每一步的结果：未执行 / 通过 / 失败 / 阻塞 */
  result: "" | "Passed" | "Failed" | "Blocked";
}
export interface TestCase extends AspicePeople {
  id: string;
  project_id?: string;
  title: string;
  description?: string;
  verifies?: string;
  verifies_title?: string;
  verifies_item?: LinkedItem | null;
  process: TestProcess;
  test_type?: string;
  test_methods?: string;
  /** 测试环境与前置条件（需求12：基本信息三段式） */
  test_env?: string | null;
  precondition?: string | null;
  /** 测试步骤表格（需求12）：详情返回数组 */
  steps?: TestCaseStep[];
  result?: "" | "Passed" | "Running" | "Failed";
  status: ItemStatus;
  rev: string;
  _version?: number;
  created_at?: string;
  updated_at?: string;
  revisions?: AspiceRevision[];
  comments?: AspiceComment[];
  /** 详情返回：测试结果附件 */
  files?: ItemFile[];
  /** 进行中的评审（评审状态锁定） */
  active_review?: ActiveReview | null;
  /** 已完成评审的裁决记录（倒序） */
  review_records?: ReviewRecord[];
}
export interface ItemFile { id: string; name: string; mime: string; size: number; owner_name?: string; created_at: string }
export interface AspiceFolder { id: string; name: string; position: number; doc_count: number }
export interface AspiceDocument {
  id: string;
  name: string;
  folder_id: string;
  folder_name?: string;
  file_type: string;
  rev: string;
  content?: string;
  updated_at?: string;
  updated_by?: string;
  revisions?: AspiceRevision[];
}
export interface Activity { id: string; operator_name?: string; action?: string; title?: string; change_note?: string; at: string }
export interface DashboardData {
  stats: { req: number; tc: number; baseline: number; doc: number };
  recentItems: { kind: "req" | "tc"; id: string; title: string; type?: RequirementType; process?: TestProcess; rev: string; owner_names?: string[]; viewed_at: string }[];
  recentDocs: { id: string; name: string; rev: string; folder_name: string; file_type: string; viewed_at: string }[];
}
export interface ReqOverviewData {
  counts: { all: number; str: number; sys: number; swr: number; hwr: number };
  activity: Activity[];
  statusDist: { status: ItemStatus; name?: string; count: number }[];
  categoryDist: { category: string; name?: string; count: number }[];
}
export interface TestOverviewData {
  counts: { all: number; sysi: number; sysq: number; swe: number; hwe: number };
  activity: Activity[];
  resultDist: { result: "" | "Passed" | "Running" | "Failed"; count: number }[];
}
/** 全局搜索结果：需求带 type，用例带 process，文档只有名称与版本。 */
export interface AspiceSearchItem {
  kind: "req" | "tc" | "doc";
  id: string;
  title: string;
  type?: RequirementType;
  process?: TestProcess;
  status?: ItemStatus;
  rev?: string;
}
/** 基线（轻量版）：名称/范围/负责人，不含条目快照。 */
export interface AspiceBaseline {
  id: string;
  name: string;
  status: string;
  scope?: string | null;
  owner?: string | null;
  owner_name?: string;
  created_at?: string;
}
export const baselineStatusNames: Record<string, string> = { released: "已发布" };

export type ReviewDecision = "released" | "rejected" | "obsolete";
export interface ReviewSessionSummary {
  id: string;
  title: string;
  /** 评审的条目类别：req 需求评审 / tc 测试用例评审 */
  item_kind: string;
  status: "open" | "completed";
  total: number;
  decided: number;
  created_by_name?: string;
  created_at: string;
  completed_at?: string;
}
export interface ReviewSessionItem {
  id: string;
  item_kind: "req" | "tc";
  item_id: string;
  /** 评审绑定的版本号：条目此后升版，这里仍显示绑定版本的信息 */
  rev: string;
  /** 绑定版本的状态（条目已升版时取本次评审结论） */
  status: ItemStatus | "";
  /** 绑定版本的完整快照，只读详情按它渲染 */
  snapshot?: Record<string, unknown> | null;
  title: string;
  decision: "" | ReviewDecision;
  comment: string;
  reviewed_by_name?: string;
  reviewed_at?: string;
}
export interface ReviewSessionDetail extends ReviewSessionSummary {
  project_id: string;
  updated_at: string;
  items: ReviewSessionItem[];
}

export interface WorkItemPayload {  project_id?: string;
  type?: RequirementType;
  title?: string;
  description?: string;
  acceptance_criteria?: string | null;
  verification_methods?: string[] | string | null;
  applicability?: string | null;
  category?: string;
  priority?: string;
  /** 负责人、分配人：多选，传用户 ID 列表 */
  owner?: string | string[] | null;
  assigned_by?: string | string[] | null;
  source?: string;
  status?: ItemStatus;
  up?: string[];
  down?: string[];
  up_docs?: string[];
  tests?: string[];
  function_chain?: string[];
  req_source?: string[];
  /** 乐观锁：带上打开详情时的 _version */
  _version?: number;
}
export interface TestCasePayload {
  project_id?: string;
  title?: string;
  description?: string;
  verifies?: string;
  process?: TestProcess;
  test_type?: string[];
  test_methods?: string[];
  test_env?: string | null;
  precondition?: string | null;
  steps?: TestCaseStep[] | null;
  result?: "" | "Passed" | "Running" | "Failed";
  status?: ItemStatus;
  owner?: string | string[] | null;
  assigned_by?: string | string[] | null;
  _version?: number;
}
/** 从评审页打开条目时携带的绑定版本：详情按该版本快照只读展示 */
export interface AspiceBoundVersion { rev: string; snapshot: Record<string, unknown> }

const prefix = "/aspice";
const path = (id: string) => `${prefix}/work-items/${encodeURIComponent(id)}`;
const testPath = (id: string) => `${prefix}/test-cases/${encodeURIComponent(id)}`;
function query(values: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => { if (value) params.set(key, value); });
  const text = params.toString();
  return text ? `?${text}` : "";
}

export const aspiceApi = {
  listProjects: () => api<{ items: AspiceProject[] }>(`${prefix}/projects`),
  createProject: (name: string) => api<AspiceProject>(`${prefix}/projects`, "POST", { name }),
  renameProject: (id: string, name: string) => api<AspiceProject>(`${prefix}/projects/${encodeURIComponent(id)}`, "PATCH", { name }),
  deleteProject: (id: string) => api<{ detail: string; next: AspiceProject }>(`${prefix}/projects/${encodeURIComponent(id)}`, "DELETE"),
  dashboard: (projectId: string) => api<DashboardData>(`${prefix}/projects/${encodeURIComponent(projectId)}/dashboard`),
  reqOverview: (projectId: string) => api<ReqOverviewData>(`${prefix}/projects/${encodeURIComponent(projectId)}/req-overview`),
  testOverview: (projectId: string) => api<TestOverviewData>(`${prefix}/projects/${encodeURIComponent(projectId)}/test-overview`),
  listWorkItems: (filters: { project_id: string; type?: RequirementType; status?: ItemStatus | ""; category?: string; q?: string }) =>
    api<{ items: WorkItem[]; total: number }>(`${prefix}/work-items${query(filters)}`),
  createWorkItem: (payload: WorkItemPayload) => api<WorkItem>(`${prefix}/work-items`, "POST", payload),
  getWorkItem: (projectId: string, id: string) => api<WorkItem>(`${path(id)}${query({ project_id: projectId })}`),
  updateWorkItem: (projectId: string, id: string, payload: WorkItemPayload) =>
    api<WorkItem>(path(id), "PATCH", { ...payload, project_id: projectId }),
  reviseWorkItem: (projectId: string, id: string, change_note: string) =>
    api<WorkItem>(`${path(id)}/revise`, "POST", { project_id: projectId, change_note }),
  listTestCases: (filters: { project_id: string; process?: TestProcess; q?: string }) =>
    api<{ items: TestCase[]; total: number }>(`${prefix}/test-cases${query(filters)}`),
  createTestCase: (payload: TestCasePayload) => api<TestCase>(`${prefix}/test-cases`, "POST", payload),
  getTestCase: (projectId: string, id: string) => api<TestCase>(`${testPath(id)}${query({ project_id: projectId })}`),
  updateTestCase: (projectId: string, id: string, payload: TestCasePayload) =>
    api<TestCase>(testPath(id), "PATCH", { ...payload, project_id: projectId }),
  reviseTestCase: (projectId: string, id: string, change_note: string) =>
    api<TestCase>(`${testPath(id)}/revise`, "POST", { project_id: projectId, change_note }),
  uploadItemFile: (projectId: string, kind: "req" | "tc", itemId: string, file: File) => {
    const body = new FormData();
    body.append("project_id", projectId);
    body.append("item_kind", kind);
    body.append("item_id", itemId);
    body.append("file", file);
    return api<{ id: string }>(`${prefix}/item-files`, "POST", body);
  },
  listItemFiles: (projectId: string, kind: "req" | "tc", itemId: string) =>
    api<{ items: ItemFile[] }>(`${prefix}/item-files${query({ project_id: projectId, item_kind: kind, item_id: itemId })}`),
  deleteItemFile: (projectId: string, id: string) =>
    api<{ detail?: string }>(`${prefix}/item-files/${encodeURIComponent(id)}${query({ project_id: projectId })}`, "DELETE"),
  itemFileUrl: (projectId: string, id: string) =>
    `${prefix}/item-files/${encodeURIComponent(id)}${query({ project_id: projectId })}`,
  listFolders: (projectId: string) => api<{ items: AspiceFolder[] }>(`${prefix}/folders${query({ project_id: projectId })}`),
  createFolder: (project_id: string, name: string) => api<AspiceFolder>(`${prefix}/folders`, "POST", { project_id, name }),
  renameFolder: (id: string, name: string) => api<AspiceFolder>(`${prefix}/folders/${encodeURIComponent(id)}`, "PATCH", { name }),
  listDocuments: (projectId: string, folderId?: string) => api<{ items: AspiceDocument[] }>(`${prefix}/documents${query({ project_id: projectId, folder_id: folderId })}`),
  createDocument: (payload: { project_id: string; folder_id: string; name: string; file_type: string; content?: string }) =>
    api<AspiceDocument>(`${prefix}/documents`, "POST", payload),
  getDocument: (id: string) => api<AspiceDocument>(`${prefix}/documents/${encodeURIComponent(id)}`),
  deleteDocument: (id: string) => api<{ detail?: string }>(`${prefix}/documents/${encodeURIComponent(id)}`, "DELETE"),
  reviseDocument: (id: string, payload: { change_note: string; content?: string }) => api<AspiceDocument>(`${prefix}/documents/${encodeURIComponent(id)}/revise`, "POST", payload),
  lookup: (projectId: string, number: string) => api<{ kind: "req" | "tc"; id: string }>(`${prefix}/lookup${query({ project_id: projectId, number })}`),
  search: (projectId: string, q: string) =>
    api<{ items: AspiceSearchItem[]; total: number }>(`${prefix}/search${query({ project_id: projectId, q })}`),
  listBaselines: (projectId: string) =>
    api<{ items: AspiceBaseline[]; total: number }>(`${prefix}/baselines${query({ project_id: projectId })}`),
  createBaseline: (payload: { project_id: string; name: string; scope?: string | null; owner?: string | null }) =>
    api<AspiceBaseline>(`${prefix}/baselines`, "POST", payload),
  deleteBaseline: (projectId: string, id: string) =>
    api<{ detail?: string }>(`${prefix}/baselines/${encodeURIComponent(id)}${query({ project_id: projectId })}`, "DELETE"),
  recordView: (project_id: string, kind: AspiceKind, id: string) => api<{ detail?: string }>(`${prefix}/views`, "POST", { project_id, kind, id }),
  listComments: (projectId: string, itemKind: "req" | "tc", itemId: string) =>
    api<{ items: AspiceComment[] }>(`${prefix}/comments${query({ project_id: projectId, item_kind: itemKind, item_id: itemId })}`),
  createComment: (payload: { project_id: string; item_kind: "req" | "tc"; item_id: string; body: string }) =>
    api<{ items: AspiceComment[] }>(`${prefix}/comments`, "POST", payload),
  uploadImage: (projectId: string, file: File) => {
    const body = new FormData();
    body.append("project_id", projectId);
    body.append("file", file, file.name || "image.png");
    return api<{ id: string; url: string }>(`${prefix}/images`, "POST", body);
  },
  listReviews: (projectId: string, itemKind?: "req" | "tc") =>
    api<{ items: ReviewSessionSummary[] }>(`${prefix}/reviews${query({ project_id: projectId, item_kind: itemKind })}`),
  createReview: (payload: { project_id: string; title: string; items: { kind: "req" | "tc"; id: string }[] }) =>
    api<ReviewSessionDetail>(`${prefix}/reviews`, "POST", payload),
  getReview: (projectId: string, id: string) =>
    api<ReviewSessionDetail>(`${prefix}/reviews/${encodeURIComponent(id)}${query({ project_id: projectId })}`),
  decideReview: (projectId: string, id: string, payload: { item_id: string; item_kind?: "req" | "tc"; decision: ReviewDecision; comment?: string }) =>
    api<ReviewSessionDetail>(`${prefix}/reviews/${encodeURIComponent(id)}/decide`, "POST", { ...payload, project_id: projectId }),
  saveReviewComment: (projectId: string, id: string, payload: { item_id: string; item_kind?: "req" | "tc"; comment: string }) =>
    api<ReviewSessionDetail>(`${prefix}/reviews/${encodeURIComponent(id)}/comment`, "POST", { ...payload, project_id: projectId }),
  completeReview: (projectId: string, id: string) =>
    api<ReviewSessionDetail>(`${prefix}/reviews/${encodeURIComponent(id)}/complete`, "POST", { project_id: projectId }),
};

export const requirementTypes: Record<RequirementType, { name: string; en: string; process: string; tone: string }> = {
  StR: { name: "涉众需求", en: "Stakeholder Requirements", process: "SYS.1", tone: "sys" },
  SYS: { name: "系统需求", en: "System Requirements", process: "SYS.2", tone: "sys" },
  SWR: { name: "软件需求", en: "Software Requirements", process: "SWE.1", tone: "swe" },
  HWR: { name: "硬件需求", en: "Hardware Requirements", process: "HWE.1", tone: "hwe" },
};
export const testProcesses: Record<TestProcess, { name: string; en: string; tone: string }> = {
  "SYS.4": { name: "系统集成测试用例", en: "System Integration Test", tone: "sys" },
  "SYS.5": { name: "系统合格性测试用例", en: "System Qualification Test", tone: "sys" },
  "SWE.6": { name: "软件测试用例", en: "Software Verification", tone: "swe" },
  "HWE.4": { name: "硬件测试用例", en: "Hardware Verification", tone: "hwe" },
};
export const statusNames: Record<ItemStatus, string> = { draft: "草稿", written: "编辑完成", review: "评审中", released: "发布", rejected: "驳回", obsolete: "已废弃" };
export const statusColors: Record<ItemStatus, string> = { draft: "#8a97a8", written: "#3a6ce8", review: "#d59a3d", released: "#36a36a", rejected: "#d95d55", obsolete: "#667085" };
// 枚举取值对齐字段字典：需求类型.md（功能/性能/接口/约束）、优先级.md（P0~P3）。
export const categoryOptions = [
  { value: "function", label: "功能", hint: "规定对象提供的行为、服务或状态转换" },
  { value: "performance", label: "性能", hint: "时延、精度、容量或功率等可判定的性能水平" },
  { value: "interface", label: "接口", hint: "对象边界上的连接、信号、编码、数据或交互约定" },
  { value: "constraint", label: "约束", hint: "允许的设计、使用环境、材料或合规边界" },
];
export const categoryNames: Record<string, string> = { function: "功能", performance: "性能", interface: "接口", constraint: "约束" };
// 版本快照可能保留升级前的旧枚举值，展示层做一次兼容映射，避免历史快照出现英文/中文混杂。
const legacyCategories: Record<string, string> = { 功能性需求: "function", 性能需求: "performance", 接口需求: "interface", 约束需求: "constraint" };
export const categoryLabel = (value?: string | null) => {
  if (!value) return "—";
  const key = legacyCategories[value] || value;
  return categoryNames[key] || String(value);
};
export const priorityOptions = [
  { value: "P0", label: "P0", hint: "必达" },
  { value: "P1", label: "P1", hint: "高" },
  { value: "P2", label: "P2", hint: "中" },
  { value: "P3", label: "P3", hint: "低" },
];
export const priorityNames: Record<string, string> = { P0: "必达", P1: "高", P2: "中", P3: "低" };
// 功能域（需求详情页属性，多选）：OBC / DCDC / DCFC / PDU / Communication。
export const functionChainOptions = ["OBC", "DCDC", "DCFC", "PDU", "Communication"].map(value => ({ value, label: value }));
// 测试用例编号前缀由验证过程决定：SYS-TC / SWE-TC / HWE-TC。
export const testCasePrefixes: Record<TestProcess, string> = { "SYS.4": "SYSI-TC", "SYS.5": "SYS-TC", "SWE.6": "SWE-TC", "HWE.4": "HWE-TC" };
// 负责人、分配人多选后的展示文案；未选择时显示「未分配」。
export const peopleLabel = (names?: string[] | null) => (names && names.length ? names.join("、") : "未分配");
export const assignerLabel = (names?: string[] | null) => (names && names.length ? names.join("、") : "—");
export const reqSourceNames: Record<string, string> = {
  upstream: "上游需求", customer: "客户输入", regulation: "法规", standard: "标准规范", internal: "内部定义", other: "其他",
};
export const reqSourceOptions = Object.entries(reqSourceNames).map(([value, label]) => ({ value, label }));
export const multiLabels = (values: string[] | undefined, names: Record<string, string>) =>
  (values || []).map(value => names[value] || value);
const legacyPriorities: Record<string, string> = { High: "P1", Medium: "P2", Low: "P3" };
// 优先级只显示 P0~P3 编码本身，不带中文说明。
export const priorityLabel = (value?: string | null) => {
  if (!value) return "—";
  const key = legacyPriorities[value] || value;
  return priorityNames[key] ? key : String(value);
};
// 验证方法（字段/验证方法.md）：多选。
export const verificationMethodOptions = ["试验", "分析", "检查", "演示"];
// 工作项类型编码（字段/涉众需求/item_type.md）：界面显示中文对象名。
export const workItemTypeCodes: Record<RequirementType, string> = {
  StR: "STK_REQ",
  SYS: "SYS_REQ",
  SWR: "SWE_REQ",
  HWR: "HWE_REQ",
};
export const splitMethods = (value?: string | null) => (value ? String(value).split(",").filter(Boolean) : []);
// 用例类型与测试方法均为多选；选项待定，先以可选项1/2/3 占位。
export const testTypeOptions = ["可选项1", "可选项2", "可选项3"];
export const testMethodOptions = ["可选项1", "可选项2", "可选项3"];
// 测试步骤每行结果（需求12）：通过 / 失败 / 阻塞 / 未执行；全部通过时右上角徽标为绿色。
export const stepResultNames: Record<string, string> = { "": "未执行", Passed: "通过", Failed: "失败", Blocked: "阻塞" };
export const resultNames: Record<string, string> = { "": "未执行", Running: "执行中 Running", Passed: "通过 Passed", Failed: "失败 Failed" };
export const nextRev = (rev: string) => `v${(Number(String(rev).match(/^v(\d+)$/)?.[1]) || 1) + 1}`;
export const formatAspiceDate = (value?: string) => value ? value.replace("T", " ").slice(0, 16) : "—";
