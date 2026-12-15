<script setup lang="ts">
import MinimizedTaskTray from "./components/MinimizedTaskTray.vue";
import AIDock from "./components/AIDock.vue";
import {useFloatingAssistant} from "./utils/floatingAssistant";
import {useNotificationAlerts} from "./utils/notificationAlerts";
useNotificationAlerts();
const aiOpen=ref(false);
const aiProjectId=ref<string>();
provide("aiDockOpen",aiOpen);
function openAI(projectId?:string){aiProjectId.value=projectId;aiOpen.value=true;}
function toggleAssistant() {
  if (aiOpen.value) {
    aiOpen.value = false;
    return;
  }
  openAI(currentProject.value?.id || (route.path.startsWith('/project/') ? String(route.params.id || '') || undefined : undefined));
}
const {floatingButton,floatingStyle,isDragging,dragStart,dragMove,dragEnd,activateAssistant}=useFloatingAssistant(toggleAssistant);
import { computed, watch, onMounted, onUnmounted, ref, provide } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  state,
  ensureBootstrapped,
  roleNames,
  canManage,
  hasBackend,
} from "./store";
import UserAvatar from "./components/UserAvatar.vue";
import TaskSearch from "./components/TaskSearch.vue";
import {
  ArrowDown,
  MagicStick,
  Histogram,
  FolderOpened,
  Close,
  Search,
  Brush,
  User,
  UserFilled,
  Grid,
  Document,
  Files,
  Check,
  Setting,
  HomeFilled,
  List,
  Bell,
  Collection,
  Menu,
  SwitchButton,
  ArrowLeft,
  ArrowRight,
  Fold,
  Expand,
  Flag,
  Delete,
  DataAnalysis,
} from "@element-plus/icons-vue";
import { backendMenus, backendPermissions } from "./backend";
import SidebarNav from "./components/SidebarNav.vue";
import { navTitle, type NavNode } from "./utils/sidebarNav";
import type { Component } from "vue";
const navIcons: Record<string, unknown> = {
  "admin/roles": UserFilled,
  "admin/projectroles": UserFilled,
  "admin/users": User,
  "admin/attributes": Document,
  "admin/labels": Collection,
  "admin/delivery": Bell,
  "admin/types": Grid,
  "admin/templates": Files,
  "admin/approvals": Check,
  "admin/settings": Setting,
  "admin/priority-modes": Flag,
  "admin/project-trash": Delete,
  "admin/project-management": FolderOpened,
  "admin/attachments": Files,
  home: HomeFilled,
  projects: Grid,
  analytics: Histogram,
  "project-sets": FolderOpened,
  mytasks: List,
  templates: Collection,
  approvals: Check,
  notifications: Bell,
};

import { api, run } from "./api";
const route = useRoute(),
  router = useRouter(),
  ready = ref(false);
const mobileMenuOpen = ref(false);
const mobileViewport = ref(window.matchMedia("(max-width: 700px)").matches);
const mobileQuery = window.matchMedia("(max-width: 700px)");
function syncMobileViewport() { mobileViewport.value = mobileQuery.matches; mobileMenuOpen.value = false; }
function closeMobileMenu(event: KeyboardEvent) { if (event.key === "Escape") mobileMenuOpen.value = false; }
onMounted(() => { mobileQuery.addEventListener("change", syncMobileViewport); narrowQuery.addEventListener("change", syncNarrowViewport); window.addEventListener("keydown", closeMobileMenu); });
onUnmounted(() => { mobileQuery.removeEventListener("change", syncMobileViewport); narrowQuery.removeEventListener("change", syncNarrowViewport); window.removeEventListener("keydown", closeMobileMenu); });
const userMenuOpen = ref(false),
  searchOpen = ref(false),
  searchProject = ref<string>();
// 全局搜索快捷键（13703）：Ctrl/Cmd+K 打开，Escape 关闭；输入框聚焦时不拦截。
function globalSearchShortcut(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchProject.value = undefined;
    searchOpen.value = true;
  } else if (event.key === "Escape" && searchOpen.value && !event.defaultPrevented) {
    const active = document.activeElement;
    const inDialog = active instanceof Element && !!active.closest(".el-overlay");
    if (!inDialog) searchOpen.value = false;
  }
}
onMounted(() => window.addEventListener("keydown", globalSearchShortcut));
onUnmounted(() => window.removeEventListener("keydown", globalSearchShortcut));
const unreadCount=computed(()=>state.notices.filter(notice=>!notice.read).length);
const notificationReturnPath = ref('/home');
watch(() => route.fullPath, (path, previous) => {
  if (route.path === '/notifications' && previous && !previous.startsWith('/notifications') && !previous.startsWith('/login')) {
    notificationReturnPath.value = previous;
  }
});
function toggleNotifications() {
  router.push(route.path === '/notifications' ? notificationReturnPath.value : '/notifications');
}
watch(
  () => route.path,
  () => {
    userMenuOpen.value = false;
    mobileMenuOpen.value = false;
  },
);
// ASPICE 页由模块自身的左侧整列主导航 + 右侧项目栏接管，隐藏 PMS 顶栏避免顶部出现两层工具栏。
const aspiceMode = computed(() => route.path === "/aspice");
const backend = computed(
  () =>
    route.path.startsWith("/admin/") ||
    (route.path.startsWith("/type-designer/") && canManage("types")),
);
const projectQuery = ref("");
const projectChoices = computed(() =>
  state.projects.filter((p) => p.name.includes(projectQuery.value)),
);
const currentProject = computed(() =>
  state.projects.find((p) => p.id === route.params.id),
);
const projectComponents: Record<string, string> = {
  overview: "概览",
  iterations: "迭代",
  list: "列表",
  board: "看板",
  calendar: "日历",
  gantt: "甘特图",
  attachments: "附件",
  milestones:"里程碑",
};
const projectTab = computed({
  get: () =>
    String(
      route.query.tab ||
        localStorage.getItem(
          "pms-tab:" + state.me?.id + ":" + route.params.id,
        ) ||
        "list",
    ),
  set: (value) => {
    void router.replace({ query: { ...route.query, tab: value } });
  },
});
const collapsed = ref(localStorage.getItem("pms-sidebar-collapsed") === "1");
const tabletCollapsed = ref(localStorage.getItem("pms-sidebar-tablet-collapsed") !== "0");
watch(tabletCollapsed, value => localStorage.setItem("pms-sidebar-tablet-collapsed", value ? "1" : "0"));
watch(collapsed, (value) =>
  localStorage.setItem("pms-sidebar-collapsed", value ? "1" : "0"),
);
// 5. 可调整宽度侧边栏：宽度写入 CSS 变量，菜单与内容区共用同一轨道
const SIDEBAR_MIN = 168;
const SIDEBAR_MAX = 320;
const SIDEBAR_DEFAULT = 184;
const storedSidebarWidth = Number(localStorage.getItem("pms-sidebar-width"));
const sidebarWidth = ref(
  Number.isFinite(storedSidebarWidth) &&
    storedSidebarWidth >= SIDEBAR_MIN &&
    storedSidebarWidth <= SIDEBAR_MAX
    ? storedSidebarWidth
    : SIDEBAR_DEFAULT,
);
const resizing = ref(false);
let resizeStartX = 0;
let resizeStartWidth = 0;
const narrowQuery = window.matchMedia("(max-width: 800px)");
const narrowViewport = ref(narrowQuery.matches);
function syncNarrowViewport() {
  narrowViewport.value = narrowQuery.matches;
}
// 平板默认收起，在平板切换菜单时单独记住选择。
const railMode = computed(
  () => !mobileViewport.value && (narrowViewport.value ? tabletCollapsed.value : collapsed.value),
);
function toggleSidebar() {
  if (narrowViewport.value) tabletCollapsed.value = !tabletCollapsed.value;
  else collapsed.value = !collapsed.value;
}
const layoutStyle = computed(() => ({
  "--pms-sidebar-w": railMode.value ? "68px" : sidebarWidth.value + "px",
}));
let resizePointer: number | null = null;
function setSidebarWidth(width: number) {
  sidebarWidth.value = Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width)));
}
function saveSidebarWidth() {
  localStorage.setItem("pms-sidebar-width", String(sidebarWidth.value));
}
function startSidebarResize(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || resizing.value) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  window.getSelection()?.removeAllRanges();
  resizePointer = event.pointerId;
  resizeStartWidth = sidebarWidth.value;
  resizeStartX = event.clientX;
  resizing.value = true;
}
function onSidebarResizeMove(event: PointerEvent) {
  if (resizePointer === event.pointerId) setSidebarWidth(resizeStartWidth + event.clientX - resizeStartX);
}
function finishSidebarResize(save: boolean) {
  if (!resizing.value) return;
  resizePointer = null;
  resizing.value = false;
  if (save) saveSidebarWidth();
  else sidebarWidth.value = resizeStartWidth;
}
function endSidebarResize(event: PointerEvent) {
  if (resizePointer === event.pointerId) finishSidebarResize(event.type === "pointerup");
}
const showSidebarResizer = computed(() => !railMode.value && !mobileViewport.value && route.path !== "/login" && !aspiceMode.value);
watch(showSidebarResizer, visible => {
  if (!visible) finishSidebarResize(false);
});
function resetSidebarWidth() {
  setSidebarWidth(SIDEBAR_DEFAULT);
  saveSidebarWidth();
}
function onSidebarResizeKey(event: KeyboardEvent) {
  switch (event.key) {
    case "ArrowLeft": setSidebarWidth(sidebarWidth.value - 8); break;
    case "ArrowRight": setSidebarWidth(sidebarWidth.value + 8); break;
    case "Home": setSidebarWidth(SIDEBAR_MIN); break;
    case "End": setSidebarWidth(SIDEBAR_MAX); break;
    case "Enter": setSidebarWidth(SIDEBAR_DEFAULT); break;
    default: return;
  }
  event.preventDefault();
  saveSidebarWidth();
}
// PMS 功能模块自身顺序保持不变；ASPICE 平台作为独立模块固定在导航栏末位（“我的申请”/“进入后台”之后），
// 用分隔线与 distinct 样式与 PMS 模块区分，不参与后端菜单排序。
const workspaceNavItems: NavNode[] = [
  { key: "home", label: "工作台", icon: HomeFilled, to: "/home" },
  { key: "projects", label: "全部项目", icon: Grid, to: "/projects" },
  { key: "project-sets", label: "项目集", icon: FolderOpened, to: "/project-sets" },
  { key: "mytasks", label: "我的任务", icon: List, to: "/mytasks" },
  { key: "analytics", label: "企业统计", icon: Histogram, to: "/analytics" },
  { key: "templates", label: "模板中心", icon: Collection, to: "/templates" },
  { key: "approvals", label: "我的申请", icon: Check, to: "/approvals" },
];
const aspiceNavItem: NavNode = {
  key: "aspice",
  label: "ASPICE平台",
  icon: DataAnalysis,
  to: "/aspice",
  divider: true,
  variant: "module",
};
// 后台菜单严格按 backendMenus 的顺序与名称输出，只过滤掉无权限项。
const adminNavItems = computed<NavNode[]>(() =>
  backendMenus
    .filter((menu) =>
      backendPermissions("/admin/" + menu.permission).some(canManage),
    )
    .map((menu) => ({
      key: "admin/" + menu.permission,
      label: menu.name,
      icon: navIcons["admin/" + menu.permission] as Component,
      to: "/admin/" + menu.permission,
    })),
);
const adminEntry = computed(
  () =>
    "/admin/" +
    (backendMenus.find((menu) =>
      backendPermissions("/admin/" + menu.permission).some(canManage),
    )?.permission || "users"),
);
const navItems = computed<NavNode[]>(() => {
  const base = backend.value ? adminNavItems.value : workspaceNavItems;
  const extra: NavNode[] =
    !backend.value && hasBackend()
      ? [
          {
            key: "admin-entry",
            label: "进入后台",
            icon: Setting as Component,
            to: adminEntry.value,
          },
        ]
      : [];
  return [...base, ...extra, aspiceNavItem];
});
const title = computed(
  () =>
    ({
      notifications: "通知中心",
      mytasks: "我的任务",
      aspice: "ASPICE平台",
      ai: "AI助手",
    } as Record<string, string>)[route.path.slice(1)] ||
    navTitle(navItems.value, route.path) ||
    (route.path.startsWith("/type-designer/")
      ? "任务页面设计"
      : route.path === "/account"
        ? "账号设置"
        : route.path === "/preferences"
          ? "个人偏好"
          : "项目空间"),
);
async function load() {
  try {
    await ensureBootstrapped();
  } catch {
    await router.replace("/login");
  } finally {
    ready.value = true;
  }
}
onMounted(() => {
  if (route.path === "/login") ready.value = true;
  else void load();
});
watch(
  () => route.path,
  async (path, old) => {
    if (old === "/login" && path != "/login") await load();
  },
);
async function logout() {
  await run(async () => {
    await api("/logout", "POST");
    state.dingAutoLoginSuppressed = true;
    state.me = null;
    await router.push("/login");
  });
}
</script>
<template>
  <router-view v-if="route.path === '/login'" />
  <div v-else-if="ready && state.me" class="layout" :class="{ collapsed: railMode, 'mobile-menu-open': mobileMenuOpen, resizing, 'aspice-fullscreen': aspiceMode }" :style="layoutStyle">
    <button v-if="mobileMenuOpen" class="mobile-menu-backdrop" aria-label="关闭导航菜单" @click="mobileMenuOpen=false" />
    <aside id="workspace-navigation" class="sidebar" :inert="mobileViewport && !mobileMenuOpen">
      <el-button v-if="mobileViewport" class="mobile-menu-close" text aria-label="关闭导航" @click="mobileMenuOpen=false"><el-icon><Close/></el-icon></el-button>
      <RouterLink to="/home" class="brand" :aria-label="backend ? 'PMS，返回工作空间' : 'PMS，工作空间首页'" @click="mobileMenuOpen=false"
        ><b class="logo">P</b
        ><span class="brand-copy"
          ><strong>PMS</strong
          ><small>{{ backend ? "管理后台" : "项目协同平台" }}</small></span
        ></RouterLink
      >
      <div class="nav-label">{{ backend ? "系统管理" : "工作空间" }}</div>
      <SidebarNav :items="navItems" :collapsed="railMode" @navigate="mobileMenuOpen=false" />
      <div class="sidebar-bottom"><el-button class="sidebar-collapse-bottom" text :aria-label="railMode?'展开菜单':'收起菜单'" :aria-expanded="!railMode" @click="toggleSidebar" :title="railMode?'展开菜单':'收起菜单'"><el-icon><Expand v-if="railMode"/><Fold v-else/></el-icon><span class="sidebar-collapse-label">收起菜单</span></el-button>
        <div class="sidebar-account-row"><RouterLink
          to="/notifications"
          @click.prevent="toggleNotifications"
          class="personal notification-entry"
          title="通知中心" :aria-label="unreadCount?'通知中心，'+unreadCount+'条未读':'通知中心'"
          ><el-icon><Bell /></el-icon><span v-if="unreadCount" class="notification-unread" aria-hidden="true">{{unreadCount>99?'99+':unreadCount}}</span></RouterLink>
        <el-popover
          v-model:visible="userMenuOpen"
          placement="right-end"
          trigger="click"
          :width="280"
          popper-class="account-menu"
        >
          <template #reference
            ><button class="profile profile-trigger" aria-label="用户菜单">
              <UserAvatar :user="state.me" :size="36" />
              <div>
                <b>{{ state.me.name }}</b
                ><small>{{ roleNames[state.me.role] || state.me.role }}</small>
              </div>
            </button></template
          >
          <div class="account-summary">
            <UserAvatar :user="state.me" :size="52" /><b>{{ state.me.name }}</b
            ><small>{{ state.me.department_name || "项目协同工作空间" }}</small>
          </div>
          <RouterLink
            class="account-menu-item"
            aria-label="个人偏好"
            to="/preferences"
            ><el-icon><Setting /></el-icon>个人偏好</RouterLink
          >
          <RouterLink
            class="account-menu-item"
            aria-label="账号设置"
            to="/account"
            ><el-icon><User /></el-icon>账号设置</RouterLink
          >
          <RouterLink class="account-menu-item" to="/notifications"
            ><el-icon><Bell /></el-icon>通知中心 ·
            {{ unreadCount }} 未读</RouterLink
          >
          <button class="account-menu-item logout-item" @click="logout">
            <el-icon><SwitchButton /></el-icon>退出登录
          </button>
        </el-popover></div>
      </div>
      <div
        v-if="showSidebarResizer"
        class="sidebar-resizer"
        :class="{ active: resizing }"
        role="separator"
        aria-orientation="vertical"
        tabindex="0"
        aria-controls="workspace-navigation"
        aria-label="调整侧边栏宽度"
        aria-description="左右方向键调整，回车或双击恢复默认"
        :aria-valuenow="sidebarWidth"
        :aria-valuemin="SIDEBAR_MIN"
        :aria-valuemax="SIDEBAR_MAX"
        :title="sidebarWidth + 'px（双击恢复默认）'"
        @keydown="onSidebarResizeKey"
        @pointerdown.prevent="startSidebarResize"
        @pointermove="onSidebarResizeMove"
        @pointerup="endSidebarResize"
        @pointercancel="endSidebarResize"
        @lostpointercapture="endSidebarResize"
        @dblclick="resetSidebarWidth"
      />
    </aside>
    <main class="workspace-shell" :class="{'ai-docked':aiOpen}" :inert="mobileMenuOpen || undefined">
      <div class="workspace-primary">
      <header class="topbar" :class="{'project-topbar':currentProject && route.path.startsWith('/project/')}">
        <el-button class="mobile-menu-toggle" text aria-label="打开导航菜单" aria-controls="workspace-navigation" :aria-expanded="mobileMenuOpen" @click="mobileMenuOpen=!mobileMenuOpen"><el-icon><Menu/></el-icon></el-button>
        <div class="breadcrumb">
<el-dropdown
            v-if="route.params.id && route.path.startsWith('/project/')"
            trigger="click"
            class="project-switcher"
            @visible-change="
              (value) => {
                if (!value) projectQuery = '';
              }
            "
            ><el-button text aria-label="切换项目" :title="currentProject?.name"
              ><span>{{ currentProject?.name || "选择项目" }}</span
              ><el-icon><ArrowDown /></el-icon></el-button
            ><template #dropdown
              ><div class="project-menu">
                <el-input
                  v-model="projectQuery"
                  clearable
                  placeholder="搜索项目"
                  aria-label="搜索切换项目"
                /><el-dropdown-menu
                  ><el-dropdown-item
                    v-for="p in projectChoices"
                    :key="p.id"
                    :class="{ 'is-active': p.id === route.params.id }"
                    @click="router.push('/project/' + p.id)"
                    >{{ p.name }}</el-dropdown-item
                  ></el-dropdown-menu
                >
              </div></template
            ></el-dropdown
          ><span v-else class="breadcrumb-label"
            >{{ backend ? "管理后台" : "工作空间" }} <b>/ {{ title }}</b></span
          >
          <span v-if="route.path.startsWith('/project/')" id="project-menu-actions" />
          <el-tabs
            v-if="currentProject && route.path.startsWith('/project/')"
            v-model="projectTab"
            class="header-project-tabs"
            ><el-tab-pane
              v-for="key in currentProject.components ||
              Object.keys(projectComponents)"
              :key="key"
              :label="
                currentProject.component_configs?.[key]?.name ||
                projectComponents[key]
              "
              :name="key" /></el-tabs
          ><span id="project-actions" class="toolbar project-actions" />
        </div>
        <div class="topbar-actions">
          <el-button
            class="global-search-entry"
            :icon="Search"
            aria-label="全局任务搜索"
            title="搜索任务标题、编号或 ID（快捷键 Ctrl/⌘+K）"
            @click="
              searchProject = undefined;
              searchOpen = true;
            "
            ><span class="global-search-label">全局搜索</span><kbd class="global-search-kbd" aria-hidden="true">⌘K</kbd></el-button
          >
        </div>
          <el-button class="ai-topbar-entry" text :icon="MagicStick"
            :aria-label="aiOpen ? '关闭AI助手' : '打开AI助手'"
            aria-controls="ai-dock" :aria-expanded="aiOpen" title="AI助手"
            @click="toggleAssistant" />
      </header>
      <div class="content"><router-view /></div>
      <TaskSearch v-model="searchOpen" :project-id="searchProject" />
      </div>
      <button ref="floatingButton" class="ai-floating-entry" :class="{'is-dragging':isDragging}" :style="floatingStyle" @pointerdown="dragStart" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragEnd" :aria-label="aiOpen ? '关闭AI助手' : '打开AI助手'" aria-controls="ai-dock" :aria-expanded="aiOpen" title="AI助手（可拖动）" @click="activateAssistant"><el-icon><MagicStick/></el-icon><span>AI助手</span></button>
      <MinimizedTaskTray/>
      <AIDock v-model="aiOpen" :project-id="aiProjectId"/>
    </main>
  </div>
  <div v-else class="loading">正在加载工作空间…</div>
</template>

<style scoped>
.mobile-menu-toggle,.mobile-menu-backdrop,.mobile-menu-close{display:none}

.global-search-entry.el-button{width:clamp(140px,13vw,176px);height:34px;padding:0 12px;justify-content:flex-start;border-color:var(--el-border-color);background:var(--el-fill-color-lighter);color:var(--el-text-color-secondary);font-family:inherit;font-size:13px;font-weight:400;line-height:20px;box-shadow:none;}
.global-search-entry.el-button:hover{border-color:var(--el-color-primary-light-5);background:var(--el-color-primary-light-9);color:var(--el-color-primary);box-shadow:none;}
.global-search-entry.el-button:focus-visible{outline:2px solid var(--el-color-primary);outline-offset:2px;}
.global-search-entry :deep(.el-icon){font-size:15px;color:currentColor;}
.global-search-kbd{margin-left:auto;padding:1px 6px;border:1px solid var(--el-border-color);border-radius:4px;background:var(--el-fill-color);font-family:inherit;font-size:11px;line-height:16px;color:var(--el-text-color-secondary);}
@media(max-width:1000px){.global-search-kbd{display:none}.global-search-entry.el-button{width:34px;padding:0;justify-content:center}.global-search-entry .global-search-label{display:none}.topbar.project-topbar .topbar-actions{display:flex;flex:none}}

.ai-floating-entry{position:fixed;right:24px;bottom:80px;z-index:1500;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-width:40px;min-height:40px;width:max-content;white-space:nowrap;padding:9px 16px;border:1px solid color-mix(in srgb,var(--el-color-primary) 82%,white);border-radius:12px;background:var(--el-color-primary);color:var(--el-color-white);box-shadow:0 8px 20px color-mix(in srgb,var(--el-color-primary) 26%,transparent);font:inherit;font-size:14px;line-height:20px;font-weight:500;cursor:pointer;transition:transform var(--pms-transition-base),box-shadow var(--pms-transition-base),background-color var(--pms-transition-fast);}
.ai-floating-entry{touch-action:none;user-select:none;cursor:grab}.ai-floating-entry.is-dragging{cursor:grabbing}
/* 弹窗打开时收起悬浮入口，避免遮挡弹窗底部操作 */
body:has(.el-overlay.el-modal-dialog:not([style*="display: none"], [style*="display:none"])) .ai-floating-entry{opacity:0;visibility:hidden;pointer-events:none;}
.ai-floating-entry:hover{background:var(--el-color-primary-light-3);border-color:var(--el-color-primary-light-3);transform:translateY(-1px);box-shadow:0 10px 24px color-mix(in srgb,var(--el-color-primary) 30%,transparent);}
.ai-floating-entry:focus-visible{outline:2px solid var(--el-color-primary);outline-offset:4px;}
.ai-floating-entry>.el-icon{font-size:16px;}
.topbar > .ai-topbar-entry{display:none}

@media(max-width:900px){
 .workspace-shell.ai-docked{grid-template-columns:minmax(0,1fr);}
 .ai-floating-entry{display:none;}
 .topbar > .ai-topbar-entry{display:inline-flex;flex:none;margin:0;}
}

/* ASPICE 模块占满工作区：PMS 导航栏（含拖拽热区）一律不显示，首列归零，由 ASPICE 自带导航从顶到底 */
.layout.aspice-fullscreen{height:100vh;overflow:hidden;grid-template-columns:minmax(0,1fr)}
.layout.aspice-fullscreen>.sidebar,.layout.aspice-fullscreen .sidebar-resizer{display:none}
.layout.aspice-fullscreen>.workspace-shell{align-items:stretch;height:100vh}
.layout.aspice-fullscreen .topbar{display:none}
.layout.aspice-fullscreen>.workspace-shell>.workspace-primary{min-height:0;height:100vh}
.layout.aspice-fullscreen .content{height:100vh;padding:0;overflow:hidden}
.layout>.sidebar{padding-bottom:16px;}
/* 5. 可调整宽度：右边缘 6px 热区，悬停显示指示线，双击复位 */
.sidebar-resizer{position:absolute;top:0;right:-3px;bottom:0;width:6px;z-index:23;background:transparent;cursor:col-resize;touch-action:none;}
.sidebar-resizer::after{content:"";position:absolute;top:0;bottom:0;left:50%;width:2px;transform:translateX(-50%);background:transparent;transition:background-color var(--pms-transition-fast);}
.sidebar-resizer:hover::after,.sidebar-resizer.active::after{background:var(--pms-sidebar-indicator);}
.sidebar-resizer:focus-visible{outline:2px solid var(--pms-sidebar-indicator);outline-offset:-2px;}
.layout.resizing{cursor:col-resize;}
.layout.resizing .sidebar-resizer::after{background:var(--pms-sidebar-indicator);}
.layout.resizing .sidebar,.layout.resizing .workspace-shell{user-select:none;}

.sidebar-bottom{min-width:0;}
.sidebar-account-row{
  --account-direction:row;--account-profile-order:0;--account-notification-order:1;--account-gap:8px;--account-profile-flex:0 1 auto;--account-profile-width:auto;--account-profile-height:auto;--account-profile-padding:8px 0;--account-profile-align:flex-start;--account-avatar-size:36px;--account-notification-width:48px;
  height:72px;min-height:72px;display:flex;flex-direction:var(--account-direction);align-items:center;justify-content:flex-start;gap:var(--account-gap);border-top:1px solid var(--pms-sidebar-border);margin-top:8px;min-width:0;
}
.sidebar-account-row .profile-trigger{order:var(--account-profile-order);flex:var(--account-profile-flex);width:var(--account-profile-width);height:var(--account-profile-height);justify-content:var(--account-profile-align);gap:8px;min-width:0;border:0;margin:0;padding:var(--account-profile-padding);}
.sidebar-account-row .profile-trigger>div{min-width:0;overflow:hidden;}
.sidebar-account-row .profile-trigger b,.sidebar-account-row .profile-trigger small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.sidebar-account-row .profile-trigger small{margin-top:4px;}
.sidebar-account-row :deep(.user-avatar){width:var(--account-avatar-size);height:var(--account-avatar-size);}
.sidebar-account-row .notification-entry{order:var(--account-notification-order);display:flex;align-items:center;justify-content:center;gap:2px;width:var(--account-notification-width);max-width:100%;height:32px;min-width:32px;padding:0;flex:none;border-radius:4px;}
.sidebar-account-row .notification-entry>.el-icon{width:16px;height:16px;font-size:16px;flex:none;}
.sidebar-account-row .notification-entry>.notification-unread{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;flex:none;min-width:18px;height:18px;padding:0 3px;border-radius:9px;background:var(--el-color-danger);color:#fff;font-size:12px;line-height:18px;white-space:nowrap;}
.sidebar-account-row .notification-entry:focus-visible,.sidebar-account-row .profile-trigger:focus-visible{outline:2px solid var(--pms-sidebar-indicator);outline-offset:2px;}
.collapsed .sidebar-account-row{justify-content:center;--account-direction:column;--account-profile-order:1;--account-notification-order:0;--account-gap:4px;--account-profile-flex:none;--account-profile-width:100%;--account-profile-height:32px;--account-profile-padding:0;--account-profile-align:center;--account-avatar-size:28px;--account-notification-width:100%;}
.sidebar-bottom .sidebar-collapse-bottom{height:38px;margin:0;padding:8px 12px;gap:8px;justify-content:flex-start;}
.collapsed .sidebar-bottom .sidebar-collapse-bottom{justify-content:center;padding:8px 0;}
@media(max-width:700px){
 .mobile-menu-toggle{display:inline-flex;flex:none;margin:0 8px 0 0;padding:8px;width:32px;height:32px}
 .mobile-menu-close{display:inline-flex;position:absolute;top:8px;right:8px}
 .mobile-menu-backdrop{display:block;position:fixed;inset:0;z-index:1501;background:#0006;border:0}
 .layout,.layout.collapsed{grid-template-columns:minmax(0,1fr)}
 .layout>.sidebar{position:fixed;left:0;top:0;width: min(280px, calc(100vw - 48px));height:100vh;height:100dvh;z-index:1502;visibility:hidden;transform:translateX(-100%);overflow-y:auto;padding:24px 16px 16px}
 .mobile-menu-open>.sidebar{visibility:visible;transform:translateX(0)}
 .sidebar .brand-copy,.sidebar .nav-label,.sidebar nav a>span,.sidebar .profile-trigger>div{display:block}
 .sidebar .brand-copy{display:flex;flex-direction:column;gap:4px}
 .sidebar .brand-copy small{margin:0}
 .sidebar .sidebar-account-row{justify-content:flex-start;--account-direction:row;--account-profile-order:0;--account-notification-order:1;--account-profile-flex:0 1 auto;--account-profile-width:auto;--account-profile-height:auto;--account-profile-align:flex-start;--account-notification-width:48px}
 .sidebar .sidebar-collapse-bottom{display:none}
 .topbar{flex-wrap:wrap;height:auto;min-height:48px;padding:8px 16px;gap:8px 0}
 .topbar .breadcrumb{overflow:hidden;min-width:0}
 .topbar.project-topbar .breadcrumb{flex-basis:calc(100% - 40px);order:0;flex-wrap:wrap}
 .project-topbar .header-project-tabs{order:3;flex:1 1 100%}
 .topbar .project-actions{flex-wrap:wrap;margin:0}
 .global-search-entry.el-button{width:32px;padding:8px;justify-content:center}
 .global-search-entry :deep(.el-icon){margin:0}
 .global-search-label{display:none}
}

</style>
