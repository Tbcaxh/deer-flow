<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ElMessageBox } from "element-plus";
import { api, run } from "../api";
import { refresh, state } from "../store";
import UserDisplay from "../components/UserDisplay.vue";
import UserSelect from "../components/UserSelect.vue";
import type { ProjectRole, TaskPermission } from "../types";

interface ProjectEntry { id: string; name: string; archived_at?: string | null; status: string }
type RoleSummary = Pick<ProjectRole, "name" | "default_permission" | "task_permissions">;
interface Membership extends ProjectEntry {
  owner: string;
  _version: number;
  members: Record<string, string[]>;
  roles: Record<string, RoleSummary>;
}
const projects = ref<ProjectEntry[]>([]);
const selected = ref("");
const statusFilter = ref("all");
const statusLabels: Record<string, string> = { normal: "正常", risk: "有风险", critical: "失控" };
const filteredProjects = computed(() => projects.value.filter(project =>
  statusFilter.value === "all" || (statusFilter.value === "archived" ? !!project.archived_at
    : !project.archived_at && (statusFilter.value === "active" || project.status === statusFilter.value)),
));
function projectStatus(project: ProjectEntry) {
  return project.archived_at ? "已归档" : statusLabels[project.status] || "正常";
}
function closeProject() {
  selected.value = "";
  detail.value = undefined;
}
const detail = ref<Membership>();
const members = ref<Record<string, string[]>>({});
const person = ref<string>();
const busy = ref(false);
const editableMembers = computed(() => Object.entries(members.value)
  .filter(([id]) => id !== detail.value?.owner)
  .map(([id, roles]) => ({ id, preview: unionPreview(roles) })));
// 顺序不敏感比较：长度相等且单向全包含即等价（写入层会归一到规范序）。
const sameRoles = (a?: string[], b?: string[]) =>
  (a?.length || 0) === (b?.length || 0) && (!a || a.every(role => b?.includes(role)));
const dirty = computed(() => {
  const original = detail.value?.members || {};
  return Object.keys(original).length !== Object.keys(members.value).length ||
    Object.entries(members.value).some(([id, roles]) => !sameRoles(original[id], roles));
});
const scopeLabels: Record<string, string> = { all: "全部任务", related: "与我相关", created: "我创建的", filtered: "按筛选条件" };
const scopeRank: Record<string, number> = { all: 3, related: 2, created: 2, filtered: 1 };
// 多角色并集预览：查看/编辑任一角色授予即生效；范围同时存在多档时按最宽到最窄拼接。
function unionPreview(keys: string[]) {
  const roles = detail.value?.roles || {};
  const defaults = keys.map(key => roles[key]?.default_permission).filter(Boolean) as TaskPermission[];
  if (!keys.length || !defaults.length) return "";
  const view = defaults.some(rule => rule.view);
  const editing = defaults.filter(rule => rule.edit);
  const edit = view && editing.length > 0;
  const scope = mergedScope(defaults.map(rule => rule.scope));
  const editScope = mergedScope(editing.map(rule => rule.edit_scope || rule.scope));
  const overrides = new Set(keys.flatMap(key => Object.keys(roles[key]?.task_permissions || {})));
  // 存在任务类型级覆盖时，默认规则结论须带条件措辞，避免与实际权限相反。
  const conditional = overrides.size > 0;
  const parts = [
    conditional ? (view ? "默认可查看，按任务类型而定" : "默认不可查看，按任务类型而定") : (view ? "可查看" : "不可查看"),
    conditional ? (edit ? `默认可编辑（${editScope}），按任务类型而定` : "默认只读，按任务类型而定") : (edit ? `可编辑（${editScope}）` : "只读"),
    `查看范围：${scope}`,
  ];
  if (conditional) parts.push(`${overrides.size} 个任务类型单独设置，任一角色允许即生效`);
  return (keys.length > 1 ? "多角色并集：" : "") + parts.join(" · ");
}
function mergedScope(values: string[]) {
  const scopes = [...new Set(values)].sort((a, b) => (scopeRank[b] || 0) - (scopeRank[a] || 0));
  return scopes.map(scope => scopeLabels[scope] || scope).join("＋") || "—";
}

onMounted(() => run(async () => { projects.value = await api<ProjectEntry[]>("/admin-projects"); }));
function useMembership(value: Membership) {
  detail.value = value;
  members.value = Object.fromEntries(Object.entries(value.members).map(([id, roles]) => [id, [...roles]]));
  person.value = undefined;
}
async function selectProject(id: string) {
  selected.value = id;
  detail.value = undefined;
  await run(async () => {
    const value = await api<Membership>("/admin-projects/" + id + "/members");
    if (selected.value === id) useMembership(value);
  });
}
function addMember() {
  if (person.value && detail.value?.roles.member) members.value[person.value] = ["member"];
  person.value = undefined;
}
async function save() {
  const project = detail.value;
  if (!project || busy.value || !dirty.value) return;
  busy.value = true;
  try {
    await run(async () => {
      // 多选清空的成员等同移除：空角色列表不提交，避免后端空列表校验 400。
      const payload = Object.fromEntries(
        Object.entries(members.value).filter(([, roles]) => roles.length));
      const saved = await api<Membership>("/admin-projects/" + project.id + "/members", "PATCH",
        { _version: project._version, members: payload });
      if (selected.value === project.id) useMembership(saved);
      await refresh();
    }, "已保存项目成员");
  } finally {
    busy.value = false;
  }
}

async function unarchive() {
  const project = detail.value;
  if (!project?.archived_at || busy.value || dirty.value) return;
  const accepted = await ElMessageBox.confirm("取消归档后，项目将恢复读写。", "取消归档", {
    confirmButtonText: "取消归档",
    cancelButtonText: "返回",
    type: "warning",
  }).then(() => true, () => false);
  if (!accepted) return;
  busy.value = true;
  try {
    await run(async () => {
      const saved = await api<Membership>("/admin-projects/" + project.id + "/unarchive", "POST", { _version: project._version });
      projects.value = projects.value.map(entry => entry.id === saved.id ? saved : entry);
      if (selected.value === project.id) useMembership(saved);
      if (!filteredProjects.value.some(entry => entry.id === saved.id)) closeProject();
      await refresh();
    }, "已取消项目归档");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="panel admin-project-members">
    <h1>项目管理</h1>
    <div v-if="!detail" class="row">
      <el-select v-model="statusFilter" aria-label="按项目状态筛选" :disabled="busy">
        <el-option label="全部状态" value="all" /><el-option label="未归档" value="active" />
        <el-option label="已归档" value="archived" />
        <el-option v-for="(label, value) in statusLabels" :key="value" :label="label" :value="value" />
      </el-select>
    </div>
    <el-table v-if="!detail" :data="filteredProjects" empty-text="暂无符合条件的项目">
      <el-table-column label="项目名称" min-width="180">
        <template #default="{ row }"><el-button link type="primary" @click="selectProject(row.id)">{{ row.name }}</el-button></template>
      </el-table-column>
      <el-table-column label="状态" width="120">
        <template #default="{ row }">{{ projectStatus(row as ProjectEntry) }}</template>
      </el-table-column>
    </el-table>
    <template v-if="detail">
      <div class="row">
        <el-button :disabled="busy" @click="closeProject">返回项目列表</el-button>
        <h2>{{ detail.name }} · 项目成员</h2>
      </div>
      <p>项目拥有者 <UserDisplay :user-id="detail.owner" /></p>
      <div v-if="detail.archived_at" class="row">
        <el-tag type="info">已归档</el-tag>
        <el-button :disabled="busy || dirty" @click="unarchive">取消归档</el-button>
      </div>
      <div class="row">
          <UserSelect v-model="person" :users="state.users.filter(user => user.active && user.id !== detail?.owner && !(user.id in members))"
            aria-label="添加项目成员" placeholder="选择部门或搜索姓名" />
          <el-button :disabled="!person || busy" @click="addMember">添加成员</el-button>
      </div>
      <div v-for="{ id, preview } in editableMembers" :key="id" class="member-entry">
        <div class="row">
          <UserDisplay :user-id="id" />
          <el-select v-model="members[id]" multiple collapse-tags collapse-tags-tooltip
            :aria-label="'成员角色：' + id" :disabled="busy" placeholder="选择项目角色">
            <el-option v-for="(role, key) in detail.roles" :key="key" :value="key" :label="role.name" />
          </el-select>
          <el-button link type="danger" :disabled="busy" @click="delete members[id]">移除</el-button>
        </div>
        <p v-if="preview" class="hint permission-preview">{{ preview }}</p>
      </div>
      <el-button type="primary" :loading="busy" :disabled="!dirty" @click="save">保存成员</el-button>
    </template>
  </section>
</template>

<style scoped>
.admin-project-members {display:grid;gap:16px;max-width:760px}
.admin-project-members :is(h1,h2,p) {margin:0}
.admin-project-members h1 {font-size:20px;line-height:28px;font-weight:600}
.admin-project-members h2 {font-size:16px;line-height:24px;font-weight:600}
.admin-project-members > .row {gap:8px;align-items:center;flex-wrap:wrap}
.admin-project-members > .row .el-select {width:200px;max-width:100%}
.admin-project-members > .el-button {justify-self:start}
.member-entry {display:grid;gap:4px}
.member-entry > .row .el-select {flex:1;min-width:200px;max-width:360px}
.permission-preview {font-size:12px;line-height:18px;color:var(--el-text-color-secondary);padding-left:2px}
</style>
