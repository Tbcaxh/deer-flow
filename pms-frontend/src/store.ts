import {mergeNotificationReads} from "./utils/notificationReadState";
import {defaultPriorityColors} from "./utils/priorities";
import { reactive } from "vue";
import { api } from "./api";
import type { User, Project, Task, TaskType, Notice } from "./types";
let bootstrapped = false;
let bootstrapPromise: Promise<void> | null = null;

function asArray<T>(value: unknown, name: string): T[] {
  if (!Array.isArray(value)) throw new Error(`${name} 响应格式无效`);
  return value as T[];
}

function asObject<T>(value: unknown, name: string): T {
  if (!value || typeof value !== "object") throw new Error(`${name} 响应格式无效`);
  return value as T;
}

export const state = reactive({
  dingAutoLoginSuppressed:false,
  priorityModes:[] as {id:string;name:string;options:{id:string;name:string;color:string}[];default_option:string|null;_version:number}[],
  me: null as User | null,
  users: [] as User[],
  projects: [] as Project[],
  types: [] as TaskType[],
  notices: [] as Notice[],
  categories: { todo: "未开始", doing: "进行中", done: "已完成" } as Record<
    string,
    string
  >,
});
export const roleNames: Record<string, string> = reactive({
  super: "超级管理员",
  admin: "系统管理员",
  user: "普通用户",
});
export const events: Record<string, string> = {
  "project.owner": "项目负责人",
  "project.members": "项目成员",
  "project.roles": "角色权限",
  "project.info": "项目信息",
  "task.created": "新建任务",
  "task.title": "任务标题",
  "task.owner": "任务负责人",
  "task.participants": "参与人",
  "task.start": "开始时间",
  "task.due": "截止时间",
  "task.description": "描述",
  "task.iteration": "迭代",
  "task.priority": "优先级",
  "task.status": "状态",
  "task.fields": "自定义属性",
  "task.dependencies": "依赖",
  "task.parent_id": "父子任务",
  "task.comment": "评论",
  "task.liked": "任务点赞",
  "task.attachment": "附件",
  "task.access": "访问权限",
  "task.duration": "标准工期",
};
export const isAdmin = () => ["super", "admin"].includes(state.me?.role || "");
export const canManage = (key: string) =>
  isAdmin() || !!state.me?.permissions?.includes(key);
export const hasBackend = () => isAdmin() || !!state.me?.permissions?.length;
export const userName = (id: string) =>
  state.users.find((u) => u.id === id)?.name || "未指定";
export const formatDate = (s?: string | null) =>
  s ? s.replace("T", " ").slice(0, 16) : "—";
function applyBootstrapData(
  me: User | null,
  roles: { id: string; name: string }[],
  users: User[],
  projects: Project[],
  types: TaskType[],
  notices: Notice[],
  catalog: { state_categories: Record<string, string> },
  priorityModes: typeof state.priorityModes,
) {
  if (me) state.me = me;
  for (const role of roles) roleNames[role.id] = role.name;
  Object.assign(state, {
    users,
    projects,
    types,
    notices: mergeNotificationReads(notices, (me ?? state.me)?.id),
    categories: catalog.state_categories,
    priorityModes,
  });
}

async function loadBootstrapData(includeMe: boolean) {
  const me = includeMe ? asObject<User>(await api("/me"), "当前用户") : null;
  const requests = [
    api("/roles"),
    api("/users"),
    api("/projects"),
    api("/types"),
    api("/notifications"),
    api("/catalog"),
    api("/priority-modes"),
  ] as const;
  const values = await Promise.all(requests);
  const roles = asObject<{ roles: { id: string; name: string }[] }>(values[0], "角色列表");
  return {
    me,
    roles: asArray<{ id: string; name: string }>(roles.roles, "角色列表"),
    users: asArray<User>(values[1], "用户列表"),
    projects: asArray<Project>(values[2], "项目列表"),
    types: asArray<TaskType>(values[3], "任务类型"),
    notices: asArray<Notice>(values[4], "通知列表"),
    catalog: asObject<{ state_categories: Record<string, string> }>(values[5], "状态分类"),
    priorityModes: asArray<(typeof state.priorityModes)[number]>(values[6], "优先级模式"),
  };
}

export async function refresh() {
  const data = await loadBootstrapData(false);
  applyBootstrapData(
    null,
    data.roles,
    data.users,
    data.projects,
    data.types,
    data.notices,
    data.catalog,
    data.priorityModes,
  );
}

export async function bootstrap() {
  // 先确认登录状态，再并行加载工作空间数据。
  const data = await loadBootstrapData(true);
  applyBootstrapData(
    data.me,
    data.roles,
    data.users,
    data.projects,
    data.types,
    data.notices,
    data.catalog,
    data.priorityModes,
  );
  bootstrapped = true;
}

export function ensureBootstrapped() {
  if (bootstrapped && state.me) return Promise.resolve();
  if (!bootstrapPromise)
    bootstrapPromise = bootstrap().finally(() => {
      bootstrapPromise = null;
    });
  return bootstrapPromise;
}

export function resetSession() {
  state.me = null;
  state.users = [];
  state.projects = [];
  state.types = [];
  state.notices = [];
  bootstrapped = false;
  bootstrapPromise = null;
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export const priorityNames: Record<string, string> = {
  lowest: "最低",
  low: "较低",
  normal: "普通",
  high: "较高",
  urgent: "最高",
};

export const taskDone = (task: Task, types: TaskType[]) =>
  !!task.completed_at ||
  types
    .find((t) => t.id === task.type_id)
    ?.states.find((s) => s.id === task.status)?.category === "done";

export function priorityOptions(type?:TaskType){return state.priorityModes.find(m=>m.id===(type?.priority_mode_id||'default'))?.options||Object.entries(priorityNames).map(([id,name])=>({id,name,color:defaultPriorityColors[id]!}));}
export function priorityLabels(type?:TaskType){return Object.fromEntries(priorityOptions(type).map(o=>[o.id,o.name]));}
