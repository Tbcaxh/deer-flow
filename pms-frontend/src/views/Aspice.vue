<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import {
  Back, Check, Collection, DataAnalysis, Delete, Document, Expand, Files, Fold, FolderOpened,
  MoreFilled, Plus, Reading, Search, Tickets,
} from "@element-plus/icons-vue";
import UserAvatar from "../components/UserAvatar.vue";
import AspiceDashboard from "../components/aspice/AspiceDashboard.vue";
import AspiceReqOverview from "../components/aspice/AspiceReqOverview.vue";
import AspiceReqList from "../components/aspice/AspiceReqList.vue";
import AspiceTestOverview from "../components/aspice/AspiceTestOverview.vue";
import AspiceTestList from "../components/aspice/AspiceTestList.vue";
import AspiceDocs from "../components/aspice/AspiceDocs.vue";
import AspicePlaceholder from "../components/aspice/AspicePlaceholder.vue";
import AspiceReviewPage from "../components/aspice/AspiceReviewPage.vue";
import AspiceBaselineList from "../components/aspice/AspiceBaselineList.vue";
import AspiceItemDialog from "../components/aspice/AspiceItemDialog.vue";
import AspiceReqDialog from "../components/aspice/AspiceReqDialog.vue";
import AspiceDocPreview from "../components/aspice/AspiceDocPreview.vue";
import { state } from "../store";
import {
  aspiceApi, requirementTypes, statusColors, statusNames, testProcesses,
  type AspiceBoundVersion, type AspiceProject, type AspiceSearchItem, type RequirementType, type TestProcess,
} from "../utils/aspiceApi";
import "../components/aspice/aspice.css";

// 菜单键：需求四类 / 测试四过程沿用编号键，概览、评审、基线、文档为独立入口。
type MenuKey =
  | "workbench" | "req-overview" | "test-overview"
  | "StR" | "SYS" | "SYS.4" | "SYS.5" | "SWR" | "SWE.6" | "HWR" | "HWE.4"
  | "reviews" | "baselines" | "docs" | "design";
const REQ_MENU_KEYS: MenuKey[] = ["StR", "SYS", "SWR", "HWR"];
const TC_MENU_KEYS: MenuKey[] = ["SYS.4", "SYS.5", "SWE.6", "HWE.4"];
// 按域分组：系统域（涉众/系统需求 + 集成/合格性测试用例）、软件域、硬件域。
const navGroups: { label: string; items: { key: MenuKey; label: string; icon: unknown }[] }[] = [
  {
    label: "系统域",
    items: [
      { key: "StR", label: requirementTypes.StR.name, icon: Document },
      { key: "SYS", label: requirementTypes.SYS.name, icon: Document },
      { key: "SYS.4", label: testProcesses["SYS.4"].name, icon: Tickets },
      { key: "SYS.5", label: testProcesses["SYS.5"].name, icon: Tickets },
    ],
  },
  {
    label: "软件域",
    items: [
      { key: "SWR", label: requirementTypes.SWR.name, icon: Document },
      { key: "SWE.6", label: testProcesses["SWE.6"].name, icon: Tickets },
    ],
  },
  {
    label: "硬件域",
    items: [
      { key: "HWR", label: requirementTypes.HWR.name, icon: Document },
      { key: "HWE.4", label: testProcesses["HWE.4"].name, icon: Tickets },
    ],
  },
];
// 独立菜单项：评审、基线在前，概览与文档入口保留，不丢失既有功能。
const standaloneMenus: { key: MenuKey; label: string; icon: unknown }[] = [
  { key: "reviews", label: "评审", icon: Reading },
  { key: "baselines", label: "基线", icon: Collection },
  { key: "req-overview", label: "需求概览", icon: DataAnalysis },
  { key: "test-overview", label: "测试概览", icon: DataAnalysis },
  { key: "docs", label: "文档管理", icon: FolderOpened },
  { key: "design", label: "设计资料库", icon: Files },
];
const menuKeys: MenuKey[] = [
  "workbench",
  ...standaloneMenus.map(item => item.key),
  ...navGroups.flatMap(group => group.items.map(item => item.key)),
];
function stored<T>(key: string, fallback: T): T {
  try { const value = localStorage.getItem(key); return value === null ? fallback : JSON.parse(value) as T; } catch { return fallback; }
}
function persist(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 隐私模式下仅不持久化 */ } }
const collapsed = ref(stored("aspice-sidebar-collapsed", false));
const currentMenu = ref<MenuKey>(stored<MenuKey>("aspice-current-menu", "workbench"));
if (!menuKeys.includes(currentMenu.value)) currentMenu.value = "workbench";
const projects = ref<AspiceProject[]>([]);
const currentProjectId = ref(stored("aspice-current-project", ""));
const projectLoading = ref(false);
const projectError = ref("");
const refreshKey = ref(0);
const projectDialog = ref(false);
const projectSaving = ref(false);
const projectName = ref("");
// 头部全局搜索：关键字匹配当前项目的需求、用例与文档，回车触发后在结果弹窗中定位。
const searchKeyword = ref("");
const lastKeyword = ref("");
const searching = ref(false);
const searchOpen = ref(false);
const searchResults = ref<AspiceSearchItem[]>([]);
const searchTotal = ref(0);
// 需求列表勾选后一键发起评审：切换到评审页并预填所选条目，消费后由子组件通知清空。
const reviewPrefill = ref<string[] | undefined>();
// 评审页按需求/测试用例切换，保留最近一次选择。
const reviewKind = ref<"req" | "tc">(stored<"req" | "tc">("aspice-review-kind", "req"));
if (reviewKind.value !== "req" && reviewKind.value !== "tc") reviewKind.value = "req";
watch(reviewKind, value => persist("aspice-review-kind", value));
// 详情弹窗导航栈：从关联点进新详情压栈，关闭栈顶回到上一层详情（上一层保持挂载，页签等状态原样保留）。
// bound：从评审页进入时携带的评审绑定版本，详情按该版本快照只读展示。
type DetailFrame = { key: number; kind: "req" | "tc"; id: string; bound?: AspiceBoundVersion };
const detailStack = ref<DetailFrame[]>([]);
let detailSeq = 0;
// 任一层详情关闭后递增，让露出的下层详情静默刷新数据。
const revealKey = ref(0);
const previewOpen = ref(false);
const previewId = ref("");
const currentProject = computed(() => projects.value.find(project => project.id === currentProjectId.value));

async function loadProjects(selectStored = false) {
  projectLoading.value = true; projectError.value = "";
  try {
    const result = await aspiceApi.listProjects(); projects.value = result.items;
    const selected = selectStored && result.items.some(project => project.id === currentProjectId.value)
      ? currentProjectId.value
      : result.items.find(project => project.is_default)?.id || result.items[0]?.id || "";
    currentProjectId.value = selected; persist("aspice-current-project", selected);
    if (!selected) projectError.value = "未找到可用项目";
  } catch (reason) { projectError.value = reason instanceof Error ? reason.message : "项目列表加载失败"; }
  finally { projectLoading.value = false; }
}
function goMenu(menu: MenuKey) {
  // 子组件以字符串抛事件，忽略旧版菜单键，避免落到空内容。
  if (!menuKeys.includes(menu)) return;
  currentMenu.value = menu; persist("aspice-current-menu", menu);
}
function switchProject(projectId: string) {
  if (projectId === currentProjectId.value) return;
  currentProjectId.value = projectId; persist("aspice-current-project", projectId);
  refreshKey.value++;
  if (currentProject.value) ElMessage.success(`已切换至项目 ${currentProject.value.name}`);
}
function showProjectDialog() { projectName.value = ""; projectDialog.value = true; }
async function createProject() {
  const name = projectName.value.trim();
  if (!name || name.length > 40 || projectSaving.value) return;
  if (projects.value.some(project => project.name === name)) { ElMessage.error("项目名称已存在"); return; }
  projectSaving.value = true;
  try {
    const created = await aspiceApi.createProject(name);
    await loadProjects();
    currentProjectId.value = created.id;
    persist("aspice-current-project", created.id);
    projectDialog.value = false;
    refreshKey.value++;
    ElMessage.success(`项目 ${created.name} 已创建`);
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "项目创建失败"); }
  finally { projectSaving.value = false; }
}
async function deleteProject() {
  const project = currentProject.value; if (!project || project.is_default) return;
  const confirmed = await ElMessageBox.confirm(`删除“${project.name}”将级联删除该项目全部 ASPICE 需求、用例、关联与文档，且不可恢复。`, "删除项目", { type: "warning", confirmButtonText: "删除项目", cancelButtonText: "取消" }).then(() => true).catch(() => false);
  if (!confirmed) return;
  try {
    const result = await aspiceApi.deleteProject(project.id); await loadProjects(); currentProjectId.value = result.next.id;
    persist("aspice-current-project", result.next.id); refreshKey.value++; ElMessage.success(`已删除项目 ${project.name}，已切换至项目 ${result.next.name}`);
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "项目删除失败"); }
}
// 头部右侧多功能下拉：账号菜单（设置/通知）与更多操作（项目选择/新建/删除）。
const router = useRouter();
function headerCommand(raw: unknown) {
  const command = String(raw ?? "");
  if (command === "preferences") { router.push("/preferences"); return; }
  if (command === "notices") { router.push("/notifications"); return; }
  if (command === "create-project") { showProjectDialog(); return; }
  if (command === "delete-project") { void deleteProject(); return; }
  if (command.startsWith("project:")) { switchProject(command.slice("project:".length)); return; }
  if (command === "ai-split") { ElMessage.info("AI 需求拆解二期开放"); }
}
async function runSearch() {
  const keyword = searchKeyword.value.trim();
  if (!keyword || !currentProjectId.value || searching.value) return;
  searching.value = true; searchOpen.value = true; lastKeyword.value = keyword;
  try {
    const result = await aspiceApi.search(currentProjectId.value, keyword);
    searchResults.value = result.items; searchTotal.value = result.total;
  } catch (reason) {
    searchOpen.value = false;
    ElMessage.error(reason instanceof Error ? reason.message : "搜索失败");
  } finally { searching.value = false; }
}
function searchKindLabel(raw: unknown) {
  const item = raw as AspiceSearchItem;
  if (item.kind === "req") return item.type ? requirementTypes[item.type as RequirementType].name : "需求";
  if (item.kind === "tc") return item.process ? testProcesses[item.process as TestProcess].name : "测试用例";
  return "文档";
}
function searchRowKey(raw: unknown) {
  const item = raw as AspiceSearchItem;
  return item.kind + ":" + item.id;
}
function openSearchResult(raw: unknown) {
  const item = raw as AspiceSearchItem;
  searchOpen.value = false;
  if (item.kind === "doc") { openDoc(item.id); return; }
  openItem(item.kind, item.id);
}
function backToPms() { router.push("/home"); }
function openItem(kind: "req" | "tc", id: string, bound?: AspiceBoundVersion) {
  // 同一条目（同一绑定版本）已在栈内时不再重复压栈。
  const boundRev = bound?.rev || "";
  if (detailStack.value.some(frame => frame.kind === kind && frame.id === id && (frame.bound?.rev || "") === boundRev)) return;
  detailStack.value = [...detailStack.value, { key: ++detailSeq, kind, id, bound }];
}
function closeItem(key: number) {
  detailStack.value = detailStack.value.filter(frame => frame.key !== key);
  // 露出下层详情时静默刷新，避免上层期间的数据变更（如解除关联）造成过期显示。
  revealKey.value++;
}
function openDoc(id: string) { previewId.value = id; previewOpen.value = true; }
function dataChanged() { refreshKey.value++; }
function startReview(ids: string[]) {
  reviewKind.value = "req";
  reviewPrefill.value = ids;
  goMenu("reviews");
}
watch(collapsed, value => persist("aspice-sidebar-collapsed", value));
// 切换项目后旧项目的搜索结果立即失效，避免弹窗把旧命中标成新项目的结果。
watch(currentProjectId, () => {
  searchOpen.value = false;
  searchResults.value = [];
  searchTotal.value = 0;
  searchKeyword.value = "";
  lastKeyword.value = "";
});
onMounted(() => {
  // 每次从 PMS 进入 ASPICE 平台：导航栏展开、默认落在工作台。
  collapsed.value = false;
  goMenu("workbench");
  loadProjects(true);
});
</script>

<template>
  <div class="aspice-workspace" :class="{ 'nav-collapsed': collapsed }">
    <aside class="aspice-main-nav">
      <button type="button" class="aspice-brand" :class="{ active: currentMenu === 'workbench' }" :title="collapsed ? 'ASPICE平台 · 工作台' : '回到平台首页（工作台）'" @click="goMenu('workbench')">
        <span class="aspice-brand-mark">A</span>
        <span class="aspice-brand-copy"><b>ASPICE平台</b><small>ENGINEERING</small></span>
      </button>
      <nav aria-label="ASPICE 主导航">
        <template v-for="group in navGroups" :key="group.label">
          <p class="aspice-nav-group-title">{{ group.label }}</p>
          <button v-for="item in group.items" :key="item.key" type="button" class="aspice-nav-item" :class="{ active: currentMenu === item.key }" :title="item.label" :aria-current="currentMenu === item.key ? 'page' : undefined" @click="goMenu(item.key)">
            <el-icon><component :is="item.icon" /></el-icon><span>{{ item.label }}</span>
          </button>
        </template>
        <p class="aspice-nav-group-title">平台</p>
        <button v-for="item in standaloneMenus" :key="item.key" type="button" class="aspice-nav-item" :class="{ active: currentMenu === item.key }" :title="item.label" :aria-current="currentMenu === item.key ? 'page' : undefined" @click="goMenu(item.key)">
          <el-icon><component :is="item.icon" /></el-icon><span>{{ item.label }}</span>
        </button>
      </nav>
      <div class="aspice-nav-footer">
        <button type="button" class="aspice-back" aria-label="返回 PMS 工作台" title="返回 PMS 工作台" @click="backToPms"><el-icon><Back /></el-icon><span>返回 PMS</span></button>
        <button type="button" class="aspice-collapse" :aria-label="collapsed ? '展开导航栏' : '收起导航栏'" :aria-expanded="!collapsed" :title="collapsed ? '展开导航栏' : '收起导航栏'" @click="collapsed=!collapsed"><el-icon><Expand v-if="collapsed" /><Fold v-else /></el-icon><span>收起导航栏</span></button>
      </div>
    </aside>
    <div class="aspice-app-body">
      <header class="aspice-header">
        <div class="aspice-header-project">
          <small>当前项目</small>
          <b :title="currentProject?.name">{{ currentProject?.name || (projectLoading ? "项目加载中…" : "未选择项目") }}</b>
        </div>
        <div class="aspice-header-search">
          <el-input
            v-model="searchKeyword"
            :prefix-icon="Search"
            :disabled="!currentProjectId || searching"
            placeholder="搜索当前项目的需求、测试用例与文档，回车执行"
            aria-label="项目内全局搜索"
            clearable
            @keyup.enter="runSearch"
          />
        </div>
        <div class="aspice-header-actions">
          <el-dropdown @command="headerCommand">
            <button type="button" class="aspice-header-user" aria-label="账号菜单">
              <UserAvatar :user="state.me || undefined" :size="30" />
              <span>{{ state.me?.name || "未登录" }}</span>
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="preferences">个人设置</el-dropdown-item>
                <el-dropdown-item command="notices">通知中心</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-dropdown popper-class="aspice-project-menu" @command="headerCommand">
            <el-button :icon="MoreFilled" aria-label="更多操作" title="项目选择 / 新建 / 删除等更多操作" />
            <template #dropdown>
              <el-dropdown-menu>
                <template v-if="projects.length">
                  <el-dropdown-item v-for="project in projects" :key="project.id" :command="'project:' + project.id">
                    <span class="aspice-project-option"><el-icon v-if="currentProjectId === project.id"><Check /></el-icon><span v-else class="aspice-project-option-check" />{{ project.name }}</span>
                  </el-dropdown-item>
                  <el-dropdown-item divided :command="'create-project'" :icon="Plus">新建项目</el-dropdown-item>
                  <el-dropdown-item :command="'delete-project'" :icon="Delete" :disabled="!currentProject || !!currentProject.is_default">删除当前项目</el-dropdown-item>
                </template>
                <el-dropdown-item v-else divided :command="'create-project'" :icon="Plus">新建项目</el-dropdown-item>
                <el-dropdown-item divided :command="'ai-split'">AI 需求拆解</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>
      <el-alert v-if="projectError" :title="projectError" type="error" show-icon :closable="false" style="border-radius:0" />
      <div class="aspice-module-body">
        <main class="aspice-content">
          <AspiceDashboard v-if="currentMenu === 'workbench' && currentProjectId" :project-id="currentProjectId" :project-name="currentProject?.name || ''" :refresh-key="refreshKey" @navigate="goMenu" @open-item="openItem" @open-doc="openDoc" />
          <AspiceReqOverview v-else-if="currentMenu === 'req-overview' && currentProjectId" :project-id="currentProjectId" :refresh-key="refreshKey" @select="(key: string) => goMenu(key as MenuKey)" @open-item="openItem" />
          <AspiceTestOverview v-else-if="currentMenu === 'test-overview' && currentProjectId" :project-id="currentProjectId" :refresh-key="refreshKey" @select="(key: string) => goMenu(key as MenuKey)" @open-item="openItem" />
          <AspiceReviewPage
            v-else-if="currentMenu === 'reviews' && currentProjectId"
            :key="reviewKind"
            :kind="reviewKind"
            :project-id="currentProjectId"
            :refresh-key="refreshKey"
            :prefill="reviewKind === 'req' ? reviewPrefill : undefined"
            @open-item="openItem"
            @changed="dataChanged"
            @prefill-consumed="reviewPrefill = undefined"
          >
            <template #toolbar>
              <el-radio-group v-model="reviewKind" size="small">
                <el-radio-button value="req">需求评审</el-radio-button>
                <el-radio-button value="tc">测试用例评审</el-radio-button>
              </el-radio-group>
            </template>
          </AspiceReviewPage>
          <AspiceBaselineList v-else-if="currentMenu === 'baselines' && currentProjectId" :project-id="currentProjectId" :refresh-key="refreshKey" @changed="dataChanged" />
          <AspiceDocs v-else-if="currentMenu === 'docs' && currentProjectId" :project-id="currentProjectId" :refresh-key="refreshKey" @open-doc="openDoc" @changed="dataChanged" />
          <AspicePlaceholder v-else-if="currentMenu === 'design'" type="design" />
          <AspiceReqList
            v-else-if="REQ_MENU_KEYS.includes(currentMenu) && currentProjectId"
            :key="currentMenu"
            :project-id="currentProjectId"
            :type="currentMenu as RequirementType"
            :refresh-key="refreshKey"
            @open-item="openItem"
            @changed="dataChanged"
            @review="startReview"
          />
          <AspiceTestList
            v-else-if="TC_MENU_KEYS.includes(currentMenu) && currentProjectId"
            :key="currentMenu"
            :project-id="currentProjectId"
            :process="currentMenu as TestProcess"
            :refresh-key="refreshKey"
            @open-item="openItem"
            @changed="dataChanged"
          />
          <el-empty v-else description="请选择项目" />
        </main>
      </div>
    </div>
    <template v-for="frame in detailStack" :key="frame.key">
      <AspiceReqDialog v-if="frame.kind === 'req'" :item-id="frame.id" :project-id="currentProjectId" :bound="frame.bound" :reveal-key="revealKey" @close="closeItem(frame.key)" @open-item="openItem" @open-doc="openDoc" @changed="dataChanged" @viewed="dataChanged" />
      <AspiceItemDialog v-else :kind="frame.kind" :item-id="frame.id" :project-id="currentProjectId" :bound="frame.bound" :reveal-key="revealKey" @close="closeItem(frame.key)" @open-item="openItem" @changed="dataChanged" @viewed="dataChanged" />
    </template>
    <AspiceDocPreview v-model="previewOpen" :project-id="currentProjectId" :document-id="previewId" @visited="dataChanged" />
    <el-dialog v-model="searchOpen" :title="`搜索结果 · ${lastKeyword}`" width="min(880px,94vw)" top="8vh" append-to-body>
      <el-table :data="searchResults" v-loading="searching" :row-key="searchRowKey" class="aspice-search-table" empty-text="当前项目内没有匹配的工作项" @row-click="openSearchResult">
        <el-table-column label="类别" width="170"><template #default="{ row }"><span class="aspice-search-kind">{{ searchKindLabel(row) }}</span></template></el-table-column>
        <el-table-column label="编号" width="140"><template #default="{ row }"><span class="aspice-number">{{ row.id }}</span></template></el-table-column>
        <el-table-column prop="title" label="标题" min-width="240" show-overflow-tooltip />
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <span v-if="row.status" class="aspice-status" :style="{ '--status-color': statusColors[row.status as keyof typeof statusColors] }">{{ statusNames[row.status as keyof typeof statusNames] }}</span>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column prop="rev" label="版本" width="80" />
      </el-table>
      <p class="aspice-search-hint">共 {{ searchTotal }} 条匹配<template v-if="searchTotal > searchResults.length">（最多显示前 {{ searchResults.length }} 条）</template> · 仅搜索当前项目「{{ currentProject?.name || "" }}」内的工作项</p>
    </el-dialog>
    <el-dialog v-model="projectDialog" title="新增 ASPICE 项目" width="min(440px,94vw)" :close-on-click-modal="false">
      <el-form label-position="top" @submit.prevent="createProject">
        <el-form-item label="项目名称" required><el-input v-model="projectName" maxlength="40" show-word-limit placeholder="中文、字母、数字或字符组合，40字以内" @keyup.enter="createProject" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="projectDialog=false">取消</el-button><el-button type="primary" :disabled="!projectName.trim() || projectName.trim().length > 40" :loading="projectSaving" @click="createProject">确定</el-button></template>
    </el-dialog>
  </div>
</template>

<style scoped>
.aspice-workspace{display:flex;height:100vh;min-height:560px;margin:0;overflow:hidden;background:var(--el-bg-color-page);color:var(--el-text-color-primary)}
.aspice-main-nav{width:240px;flex:none;display:flex;flex-direction:column;background:#fbfcfe;border-right:1px solid var(--el-border-color-light);color:var(--el-text-color-regular);transition:width var(--pms-transition-base);overflow:hidden}
.aspice-brand{height:48px;margin:16px 12px 12px;padding:0 8px;display:flex;align-items:center;gap:12px;flex:none;border:0;border-radius:8px;background:transparent;text-align:left;white-space:nowrap;cursor:pointer}
.aspice-brand:hover{background:var(--el-fill-color-light)}
.aspice-brand.active{background:var(--el-color-primary-light-9)}
.aspice-brand-mark{width:34px;height:34px;display:grid;place-items:center;flex:none;border-radius:8px;background:#3d5aa9;color:#fff;font-size:20px;font-weight:600}
.aspice-brand-copy{display:flex;flex-direction:column;line-height:18px}.aspice-brand-copy b{font-size:14px;letter-spacing:1px;color:var(--el-text-color-primary)}.aspice-brand-copy small{margin-top:4px;color:var(--el-text-color-secondary);font-size:12px;letter-spacing:1px}
.aspice-main-nav nav{padding:4px 10px 0;flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;scrollbar-width:thin}
.aspice-nav-group-title{margin:12px 0 4px;padding:0 12px;font-size:12px;line-height:18px;font-weight:600;color:var(--el-text-color-secondary);white-space:nowrap}
.aspice-nav-item{width:100%;height:38px;margin:2px 0;padding:0 12px;display:flex;align-items:center;gap:10px;border:0;border-radius:8px;background:transparent;color:var(--el-text-color-regular);text-align:left;font-size:14px;line-height:22px;white-space:nowrap}
.aspice-nav-item .el-icon{font-size:18px;flex:none}.aspice-nav-item:hover{background:var(--el-fill-color-light);color:var(--el-text-color-primary)}.aspice-nav-item.active{background:var(--el-color-primary-light-9);color:var(--el-color-primary);font-weight:500}
.aspice-nav-footer{margin-top:auto;flex:none}
.aspice-back{height:40px;margin:0 12px 8px;padding:0 12px;display:flex;align-items:center;gap:8px;border:0;border-radius:8px;background:transparent;color:var(--el-text-color-secondary);text-align:left;font-size:14px;white-space:nowrap}
.aspice-back .el-icon{font-size:18px;flex:none}.aspice-back:hover{background:var(--el-fill-color-light);color:var(--el-text-color-primary)}
.aspice-collapse{height:40px;margin:0 12px 12px;padding:0 12px;display:flex;align-items:center;gap:8px;flex:none;border:1px solid var(--el-border-color);border-radius:8px;background:var(--el-bg-color);color:var(--el-text-color-regular);font-size:14px;white-space:nowrap}
.aspice-collapse:hover{background:var(--el-fill-color-light);color:var(--el-text-color-primary)}
/* 折叠态使用独立类名：PMS 侧边栏的 .collapsed 在祖先节点上，若同名会连带压平 ASPICE 导航。 */
.aspice-workspace.nav-collapsed .aspice-main-nav{width:68px}
.aspice-workspace.nav-collapsed .aspice-brand{height:42px;margin:24px 0 12px;padding:0;justify-content:center}
.aspice-workspace.nav-collapsed .aspice-brand-copy,.aspice-workspace.nav-collapsed .aspice-nav-group-title,.aspice-workspace.nav-collapsed .aspice-nav-item>span,.aspice-workspace.nav-collapsed .aspice-back>span,.aspice-workspace.nav-collapsed .aspice-collapse>span{display:none}
.aspice-workspace.nav-collapsed .aspice-nav-item{height:42px;margin:2px 0;justify-content:center;padding:0}
.aspice-workspace.nav-collapsed .aspice-back{justify-content:center;width:40px;margin:0 auto 8px;padding:0}
.aspice-workspace.nav-collapsed .aspice-collapse{justify-content:center;width:40px;margin-left:auto;margin-right:auto;padding:0}
.aspice-app-body{flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden}
/* 头部三区：左侧项目名称只读展示、中部项目内全局搜索、右侧账号与更多操作下拉。高度约 90px。 */
.aspice-header{height:90px;padding:0 24px;display:flex;align-items:center;gap:24px;flex:none;overflow:hidden;background:var(--el-bg-color);border-bottom:1px solid var(--el-border-color-light)}
.aspice-header-project{flex:none;min-width:0;max-width:360px;display:flex;flex-direction:column;gap:4px}
.aspice-header-project small{font-size:12px;line-height:18px;color:var(--el-text-color-secondary)}
.aspice-header-project b{font-size:16px;line-height:24px;font-weight:600;color:var(--el-text-color-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.aspice-header-search{flex:1 1 auto;min-width:0;max-width:560px;margin:0 auto}
.aspice-header-search :deep(.el-input__wrapper){min-width:0}
.aspice-header-actions{margin-left:auto;flex:none;display:flex;align-items:center;gap:12px}
.aspice-header-user{height:36px;padding:0 12px;display:inline-flex;align-items:center;gap:8px;border:1px solid var(--el-border-color);border-radius:18px;background:var(--el-bg-color);color:var(--el-text-color-regular);font-size:14px;line-height:22px;white-space:nowrap;cursor:pointer}
.aspice-header-user:hover{background:var(--el-fill-color-light);color:var(--el-text-color-primary)}
.aspice-project-option{display:inline-flex;align-items:center;gap:8px;min-width:180px}
.aspice-project-option-check{width:14px;flex:none}
.aspice-module-body{flex:1;min-height:0;display:flex;overflow:hidden}
.aspice-content{flex:1;min-width:0;min-height:0;overflow:auto;padding:20px}
.aspice-search-table :deep(.el-table__row){cursor:pointer}
.aspice-search-table :deep(.el-table__row:hover>td.el-table__cell){background:var(--el-fill-color-lighter)}
.aspice-search-kind{font-size:13px;line-height:20px}
.aspice-search-hint{margin:12px 2px 0;color:var(--el-text-color-secondary);font-size:12px;line-height:20px}
:global(html.dark) .aspice-main-nav{background:var(--el-bg-color)}
@media(max-width:1200px){.aspice-header{gap:16px;padding:0 16px}.aspice-header-search{max-width:420px}}
@media(max-width:900px){
  .aspice-main-nav{width:68px}
  .aspice-brand{height:42px;margin:24px 0 12px;padding:0;justify-content:center}
  .aspice-brand-copy,.aspice-nav-group-title,.aspice-nav-item>span,.aspice-back>span,.aspice-collapse>span{display:none}
  .aspice-nav-item{height:42px;margin:2px 0;justify-content:center;padding:0}
  .aspice-back{justify-content:center;width:40px;margin:0 auto 8px;padding:0}
  .aspice-collapse{justify-content:center;width:40px;margin-left:auto;margin-right:auto;padding:0}
}
@media(max-width:700px){
  .aspice-workspace{height:100dvh;margin:0;min-height:520px}
  .aspice-header{height:auto;min-height:90px;padding:12px 16px;flex-wrap:wrap;gap:12px}
  .aspice-header-project{flex:1 1 100%;max-width:none}
  .aspice-header-search{flex:1 1 100%;max-width:none}
  .aspice-header-actions{margin-left:0}
  .aspice-content{padding:16px}
}
</style>
