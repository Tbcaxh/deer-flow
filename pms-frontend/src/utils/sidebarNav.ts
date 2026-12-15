import type { Component } from "vue";

// 侧边栏导航模型：一级项可直接跳转，也可带二级子项。
export interface NavNode {
  key: string;
  label: string;
  icon: Component;
  to?: string;
  children?: NavNode[];
  /** 与上方模块之间画一条分隔线（用于区分宿主模块与接入模块）。 */
  divider?: boolean;
  /** module = 独立接入模块，使用强调底色与角标与宿主模块区分。 */
  variant?: "module";
}

export function flattenNav(nodes: NavNode[]): NavNode[] {
  return nodes.flatMap((node) =>
    node.children ? [node, ...flattenNav(node.children)] : [node],
  );
}

export function navTitle(nodes: NavNode[], path: string): string | undefined {
  return flattenNav(nodes).find((node) => node.to === path)?.label;
}

export function readStringList(storageKey: string): string[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function writeStringList(storageKey: string, values: string[]): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(values));
  } catch {
    // 隐私模式下 localStorage 可能不可写，展开状态降级为当次会话有效。
  }
}

// 同一级菜单里命中前缀路由即视为选中（与 vue-router 的 router-link-active 语义一致）。
export function matchesPath(target: string | undefined, path: string): boolean {
  if (!target) return false;
  return path === target || path.startsWith(target + "/");
}
