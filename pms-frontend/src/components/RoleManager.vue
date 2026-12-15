<script setup lang="ts">
import UserDisplay from "./UserDisplay.vue";
import UserSelect from "./UserSelect.vue";
import { ref, onMounted, computed } from "vue";
import { api, run } from "../api";
import { state, clone, refresh } from "../store";
interface Role {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  permissions: string[];
  user_count: number;
  _version: number;
}
const memberRole = ref<Role>(),
  memberOpen = ref(false),
  chosenUser = ref(""),
  memberBusy = ref(false);
const roleMembers = computed(() =>
  state.users.filter((u) => u.role === memberRole.value?.id),
);
function restricted(role: string) {
  return (
    ["super", "admin"].includes(role) ||
    !!rows.value.find((r) => r.id === role)?.permissions.length
  );
}
function manageable(role: string) {
  return state.me?.role === "super" || !restricted(role);
}
function showMembers(role: Role) {
  memberRole.value = role;
  chosenUser.value = "";
  memberOpen.value = true;
}
async function assign(id: string, role: string) {
  memberBusy.value = true;
  await run(async () => {
    await api("/users/" + id, "PATCH", { role });
    await refresh();
    await load();
  }, "成员角色已更新");
  memberBusy.value = false;
}
const rows = ref<Role[]>([]),
  permissions = ref<Record<string, string>>({}),
  form = ref<Partial<Role>>({}),
  open = ref(false);
async function load() {
  const result = await api<{
    roles: Role[];
    permissions: Record<string, string>;
  }>("/roles");
  rows.value = result.roles;
  permissions.value = result.permissions;
  memberRole.value=rows.value.find(r=>r.id===memberRole.value?.id)||rows.value[0];
}
onMounted(() => run(load));
function edit(role?: Role) {
  form.value = role
    ? clone(role)
    : { name: "", description: "", permissions: [] };
  open.value = true;
}
async function save() {
  await run(async () => {
    if (!form.value.name?.trim()) throw new Error("请填写角色名称");
    await api(
      form.value.id ? "/roles/" + form.value.id : "/roles",
      form.value.id ? "PATCH" : "POST",
      form.value,
    );
    open.value = false;
    await load();
    await refresh();
  }, "角色已保存");
}
async function remove(role: Role) {
  await run(async () => {
    await api("/roles/" + role.id, "DELETE", { _version: role._version });
    await load();
    await refresh();
  }, "角色已删除");
}
</script>
<template>
  <div class="section-head">
    <h2>系统角色</h2>
    <el-button type="primary" @click="edit()">创建角色</el-button>
  </div>
  <el-alert
    title="内置三种角色保留原有权限。仅超级管理员可授予后台权限或分配管理员角色；项目角色在各项目设置中维护。"
    :closable="false"
  />
  <div class="system-role-layout"><aside class="panel role-selector"><button v-for="role in rows" :key="role.id" type="button" :class="{selected:memberRole?.id===role.id}" @click="showMembers(role)"><span>{{role.name}}</span><el-tag size="small" type="info">{{role.user_count}}</el-tag></button></aside><section class="panel role-member-panel" v-if="memberRole"><div class="section-head"><div><h2>{{memberRole.name}}</h2><p class="hint">{{memberRole.description||'角色成员自动继承该系统角色权限。'}}</p></div><template v-if="!memberRole.builtin"><el-button @click="edit(memberRole)">编辑角色</el-button><el-popconfirm title="确认删除此角色？已分配成员的角色不可删除。" @confirm="remove(memberRole!)"><template #reference><el-button type="danger" plain>删除角色</el-button></template></el-popconfirm></template><el-tag v-else>系统角色</el-tag></div><p class="hint">{{memberRole.permissions.map(k=>permissions[k]).join('、')||'无后台管理权限，项目权限由项目角色配置。'}}</p>    <p class="hint">
      每位用户属于一个系统角色。移出本角色时需选择其新的系统角色。
    </p>
    <div v-if="memberRole && manageable(memberRole.id)" class="toolbar">
      <UserSelect v-model="chosenUser" :users="state.users.filter(u=>u.active && u.role!==memberRole?.id && manageable(u.role))" show-username placeholder="选择要加入此角色的用户" aria-label="添加角色成员"/><el-button
        type="primary"
        :disabled="!chosenUser"
        :loading="memberBusy"
        @click="
          assign(chosenUser, memberRole.id);
          chosenUser = '';
        "
        >添加成员</el-button
      >
    </div>
    <el-table :data="roleMembers"
      ><el-table-column label="姓名"><template #default="{row}"><UserDisplay :user="{name:row.name,avatar_url:row.avatar_url}"/></template></el-table-column><el-table-column
        prop="username"
        label="账号"
      /><el-table-column label="状态"
        ><template #default="{ row }">{{
          row.active ? "启用" : "停用"
        }}</template></el-table-column
      ><el-table-column label="调整角色" width="260"
        ><template #default="{ row }"
          ><div v-if="manageable(row.role)" class="row">
            <el-select
              :model-value="row.role"
              aria-label="成员系统角色"
              @update:model-value="(role: string) => assign(row.id, role)"
              ><el-option
                v-for="r in rows.filter((r) => manageable(r.id))"
                :key="r.id"
                :value="r.id"
                :label="r.name"
            /></el-select>
          </div>
          <span v-else class="muted">仅超级管理员可分配</span></template
        ></el-table-column
      ></el-table
    >
</section></div>
  <el-dialog v-model="open" title="角色设置" width="600"
    ><el-form label-position="top"
      ><el-form-item label="角色名称" required
        ><el-input v-model="form.name" /></el-form-item
      ><el-form-item label="角色说明"
        ><el-input v-model="form.description" type="textarea" /></el-form-item
      ><el-form-item label="后台管理权限"
        ><el-checkbox-group
          v-model="form.permissions"
          :disabled="state.me?.role !== 'super'"
          ><el-checkbox
            v-for="(label, key) in permissions"
            :key="key"
            :value="key"
            >{{ label }}</el-checkbox
          ></el-checkbox-group
        ></el-form-item
      ></el-form
    ><template #footer
      ><el-button @click="open = false">取消</el-button
      ><el-button type="primary" @click="save">保存角色</el-button></template
    ></el-dialog
  >
</template>
<style scoped>.system-role-layout{display:grid;grid-template-columns:250px minmax(0,1fr);gap:16px;margin-top:16px;align-items:start}.role-selector{padding:12px;margin:0}.role-selector button{display:flex;justify-content:space-between;align-items:center;padding:16px 12px;border:0;background:transparent;width:100%;text-align:left;border-radius:6px;color:var(--el-text-color-primary);cursor:pointer}.role-selector button.selected{background:var(--el-color-primary-light-9);color:var(--el-color-primary);font-weight:600}.role-member-panel{min-width:0;margin:0}@media(max-width:760px){.system-role-layout{grid-template-columns:1fr}.role-selector{display:flex;overflow:auto}.role-selector button{min-width:150px}}</style>
