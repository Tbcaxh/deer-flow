<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { ArrowRight } from "@element-plus/icons-vue";
import {
  matchesPath,
  readStringList,
  writeStringList,
  type NavNode,
} from "../utils/sidebarNav";

const props = defineProps<{ items: NavNode[]; collapsed: boolean }>();
const emit = defineEmits<{ (event: "navigate"): void }>();

const OPEN_KEY = "pms-sidebar-open-groups";

const route = useRoute();
const navEl = ref<HTMLElement>();

// ---- 选中指示器 ---------------------------------------------------------
const indicatorTop = ref(0);
const indicatorHeight = ref(0);
const indicatorVisible = ref(false);
const indicatorStyle = computed(() => ({
  transform: `translateY(${indicatorTop.value}px)`,
  height: `${indicatorHeight.value}px`,
  opacity: indicatorVisible.value ? 1 : 0,
}));

let frame = 0;
// 子菜单折叠或被裁剪时，指示器退回到所属分组标题，避免停在看不见的项上。
function visibleActive(host: HTMLElement) {
  return Array.from(
    host.querySelectorAll<HTMLElement>("a.router-link-active"),
  ).find((element) => {
    const sub = element.closest(".nav-sub");
    if (sub && sub.getBoundingClientRect().height < 1) return false;
    return element.getBoundingClientRect().height > 0;
  });
}

function syncIndicator() {
  if (frame) cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    frame = 0;
    const host = navEl.value;
    if (!host) {
      indicatorVisible.value = false;
      return;
    }
    const active =
      visibleActive(host) ??
      host.querySelector<HTMLElement>(".nav-item.is-active > .nav-row");
    if (!active) {
      indicatorVisible.value = false;
      return;
    }
    const hostRect = host.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (activeRect.height < 1) {
      indicatorVisible.value = false;
      return;
    }
    indicatorTop.value = activeRect.top - hostRect.top + host.scrollTop;
    indicatorHeight.value = activeRect.height;
    indicatorVisible.value = true;
  });
}

// ---- 分组展开状态 -------------------------------------------------------
const groupKeys = computed(() =>
  props.items.filter((item) => item.children?.length).map((item) => item.key),
);
const openKeys = ref<string[]>([]);

// ---- 悬浮二级菜单（收起态） ---------------------------------------------
const flyoutKey = ref("");
const flyoutTrigger = ref<HTMLElement>();
const flyoutPanel = ref<HTMLElement>();
const flyoutItem = computed(() => props.items.find(item => item.key === flyoutKey.value));

// ---- 分组展开 -----------------------------------------------------------
function isOpen(item: NavNode) {
  return openKeys.value.includes(item.key);
}

function groupActive(item: NavNode) {
  return !!item.children?.some((child) => matchesPath(child.to, route.path));
}

function toggleGroup(item: NavNode, event: MouseEvent) {
  if (props.collapsed) {
    flyoutTrigger.value = event.currentTarget as HTMLElement;
    flyoutKey.value = flyoutKey.value === item.key ? "" : item.key;
    return;
  }
  openKeys.value = isOpen(item)
    ? openKeys.value.filter((key) => key !== item.key)
    : [...openKeys.value, item.key];
  writeStringList(OPEN_KEY, openKeys.value);
  window.setTimeout(syncIndicator, 300);
}

function closeFlyout() {
  flyoutKey.value = "";
}

function onDocumentPointerDown(event: PointerEvent) {
  if (!flyoutKey.value) return;
  const target = event.target;
  if (target instanceof Node && (flyoutTrigger.value?.contains(target) || flyoutPanel.value?.contains(target))) return;
  closeFlyout();
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && flyoutKey.value) {
    closeFlyout();
    flyoutTrigger.value?.focus();
  }
}

// ---- 生命周期 -----------------------------------------------------------
let observer: ResizeObserver | undefined;

onMounted(() => {
  // 首次进入默认展开全部分组；用户手动收起后会记住状态。
  const stored = localStorage.getItem(OPEN_KEY);
  openKeys.value = stored
    ? readStringList(OPEN_KEY)
    : [...groupKeys.value];
  observer = new ResizeObserver(() => syncIndicator());
  if (navEl.value) observer.observe(navEl.value);
  window.addEventListener("resize", syncIndicator);
  document.addEventListener("pointerdown", onDocumentPointerDown, true);
  document.addEventListener("keydown", onKeydown);
  void nextTick(syncIndicator);
});

onBeforeUnmount(() => {
  observer?.disconnect();
  window.removeEventListener("resize", syncIndicator);
  document.removeEventListener("pointerdown", onDocumentPointerDown, true);
  document.removeEventListener("keydown", onKeydown);
  if (frame) cancelAnimationFrame(frame);
});

watch(
  () => route.path,
  () => {
    closeFlyout();
    const active = props.items.find((item) =>
      item.children?.some((child) => matchesPath(child.to, route.path)),
    );
    if (active && !props.collapsed && !openKeys.value.includes(active.key)) {
      openKeys.value = [...openKeys.value, active.key];
      writeStringList(OPEN_KEY, openKeys.value);
    }
    void nextTick(syncIndicator);
    window.setTimeout(syncIndicator, 300);
  },
);

watch(
  () => props.collapsed,
  () => {
    closeFlyout();
    void nextTick(syncIndicator);
    window.setTimeout(syncIndicator, 260);
  },
);

watch(
  () => props.items,
  () => void nextTick(syncIndicator),
);
</script>

<template>
  <nav
    ref="navEl"
    class="sidebar-nav"
    :class="{ 'is-collapsed': collapsed }"
    aria-label="主导航"
  >
    <span class="nav-indicator" :style="indicatorStyle" aria-hidden="true" />
    <ul class="nav-list">
      <li
        v-for="item in items"
        :key="item.key"
        class="nav-item"
        :class="{
          'is-group': !!item.children,
          'is-open': !!item.children && isOpen(item),
          'is-active': groupActive(item),
          'is-separated': item.divider,
          'is-module': item.variant === 'module',
        }"
      >
        <template v-if="item.children">
          <button
            type="button"
            class="nav-row nav-group-button"
            :aria-expanded="collapsed ? flyoutKey === item.key : isOpen(item)"
            :aria-label="item.label"
            :title="collapsed ? item.label : undefined"
            @click="toggleGroup(item, $event)"
          >
            <el-icon class="nav-icon"><component :is="item.icon" /></el-icon>
            <span class="nav-text">{{ item.label }}</span>
            <el-icon class="nav-arrow"><ArrowRight /></el-icon>
          </button>
          <div
            class="nav-sub"
            :class="{ open: isOpen(item) }"
            :inert="collapsed || !isOpen(item) ? true : undefined"
            :aria-hidden="collapsed || !isOpen(item)"
          >
            <div class="nav-sub-inner">
              <RouterLink
                v-for="(child, childIndex) in item.children"
                :key="child.key"
                :to="child.to ?? '/'"
                class="nav-row nav-link nav-child"
                :style="{ '--child-index': childIndex }"
                @click="emit('navigate')"
              >
                <el-icon class="nav-icon"><component :is="child.icon" /></el-icon>
                <span class="nav-text">{{ child.label }}</span>
              </RouterLink>
            </div>
          </div>
        </template>
        <RouterLink
          v-else
          :to="item.to ?? '/'"
          class="nav-row nav-link"
          :aria-label="item.label"
          :title="item.label"
          @click="emit('navigate')"
        >
          <el-icon class="nav-icon"><component :is="item.icon" /></el-icon>
          <span class="nav-text">{{ item.label }}</span>
        </RouterLink>
      </li>
    </ul>
    <el-popover
      v-if="collapsed && flyoutItem"
      :visible="true"
      virtual-triggering
      :virtual-ref="flyoutTrigger"
      placement="right-start"
      :width="192"
      :show-arrow="false"
      popper-class="sidebar-submenu-popover"
      @after-enter="flyoutPanel?.querySelector('a')?.focus()"
    >
      <div ref="flyoutPanel" class="nav-flyout" role="group" :aria-label="flyoutItem.label">
        <div class="nav-flyout-title">{{ flyoutItem.label }}</div>
        <RouterLink
          v-for="child in flyoutItem.children"
          :key="child.key"
          :to="child.to ?? '/'"
          class="nav-flyout-item"
          @click="closeFlyout(); emit('navigate')"
        >
          <el-icon><component :is="child.icon" /></el-icon>
          <span>{{ child.label }}</span>
        </RouterLink>
      </div>
    </el-popover>
  </nav>
</template>

<style scoped>
.sidebar-nav {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  padding: 0 0 4px;
  overflow-y: auto;
  overflow-x: hidden;
}

.nav-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.nav-item {
  position: relative;
  z-index: 1;
  margin: 2px 0;
}

/* 接入模块与宿主模块的区分：分隔线 + 强调底色 + 角标 */
.nav-item.is-separated {
  margin-top: 10px;
  padding-top: 10px;
}

.nav-item.is-separated::before {
  content: "";
  position: absolute;
  top: 0;
  left: 8px;
  right: 8px;
  height: 1px;
  background: var(--pms-sidebar-border);
}

.nav-item.is-module > .nav-row {
  background: rgb(255 255 255 / 0.06);
  box-shadow: inset 3px 0 0 var(--el-color-primary);
  color: var(--pms-sidebar-text);
  font-weight: 500;
}

.nav-item.is-module > .nav-row:hover {
  background: rgb(255 255 255 / 0.1);
  color: var(--pms-on-accent);
}

.is-collapsed .nav-item.is-module > .nav-row {
  box-shadow: inset 0 0 0 1px var(--el-color-primary);
}

.nav-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 10px 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--pms-sidebar-muted);
  font: inherit;
  font-size: 14px;
  line-height: 20px;
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--pms-transition-fast),
    color var(--pms-transition-fast);
}

.nav-row:hover {
  background: var(--pms-sidebar-hover);
  color: var(--pms-on-accent);
}

.nav-icon {
  flex: 0 0 20px;
  width: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
}

.nav-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition:
    opacity 140ms var(--pms-transition-base),
    max-width 220ms cubic-bezier(0.2, 0, 0, 1);
  max-width: 100%;
}

/* 滑动式选中指示器：唯一一块背景，随选中项位移 */
.nav-indicator {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  z-index: 0;
  border-radius: 8px;
  background: var(--pms-sidebar-active);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.04);
  pointer-events: none;
  transition:
    transform 260ms cubic-bezier(0.2, 0, 0, 1),
    height 260ms cubic-bezier(0.2, 0, 0, 1),
    opacity 180ms var(--pms-transition-base);
}

.sidebar-nav :deep(a.nav-link.router-link-active) {
  background: transparent;
  box-shadow: none;
  color: var(--pms-on-accent);
  font-weight: 500;
}

.nav-group-button.is-active,
.nav-item.is-active > .nav-group-button {
  color: var(--pms-sidebar-text);
}

/* 手风琴式子菜单 */
.nav-arrow {
  flex: none;
  margin-left: auto;
  font-size: 12px;
  opacity: 0.85;
  transform: rotate(0deg);
  transition:
    transform 220ms cubic-bezier(0.2, 0, 0, 1),
    opacity 140ms var(--pms-transition-base);
}

.nav-item.is-open > .nav-group-button .nav-arrow {
  transform: rotate(90deg);
}

.nav-sub {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 240ms cubic-bezier(0.2, 0, 0, 1);
}

.nav-sub.open {
  grid-template-rows: 1fr;
}

.nav-sub-inner {
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-child {
  padding: 8px 12px 8px 42px;
  font-size: 13px;
  opacity: 0;
  transform: translateY(-4px);
  transition:
    opacity 180ms var(--pms-transition-base),
    transform 200ms cubic-bezier(0.2, 0, 0, 1);
}

.nav-sub.open .nav-child {
  opacity: 1;
  transform: none;
  transition-delay: calc(var(--child-index, 0) * 24ms);
}

/* 收起态的悬浮二级菜单 */
:global(.el-popover.el-popper.sidebar-submenu-popover) {
  padding: 4px;
  max-height: calc(100dvh - 16px);
  overflow-y: auto;
  border-color: var(--pms-sidebar-border);
  background: var(--pms-sidebar);
  color: var(--pms-sidebar-text);
}

.nav-flyout-title {
  padding: 4px 10px 6px;
  font-size: 12px;
  line-height: 18px;
  color: var(--pms-sidebar-muted);
}

.nav-flyout-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 6px;
  color: var(--pms-sidebar-text);
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  transition: background-color var(--pms-transition-fast);
}

.nav-flyout-item:hover,
.nav-flyout-item.router-link-active {
  background: var(--pms-sidebar-active);
}

/* 收起态：文字退场、图标居中 */
.is-collapsed .nav-row {
  justify-content: center;
  gap: 0;
  padding: 11px 0;
}

.is-collapsed .nav-text {
  flex: 0 0 0;
  max-width: 0;
  opacity: 0;
  pointer-events: none;
}

.is-collapsed .nav-arrow {
  display: none;
}

.is-collapsed .nav-sub {
  grid-template-rows: 0fr;
}

.is-collapsed .nav-child {
  opacity: 0;
}

@media (max-width: 800px) {
  .nav-child {
    padding-left: 34px;
  }
}
</style>
