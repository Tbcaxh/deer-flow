<script setup lang="ts">
import {Document,FolderOpened,ArrowRight} from "@element-plus/icons-vue";
import {notificationEventLabel} from '../utils/notificationPresentation';
import {openNotification,notificationTarget} from "../utils/notificationNavigation";
import UserDisplay from "../components/UserDisplay.vue";
import AvatarUpload from '../components/AvatarUpload.vue';
import type { FormInstance, FormRules } from "element-plus";
import { computed, ref, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api, run } from "../api";
import {
  state,
  refresh,
  roleNames,
  isAdmin,
  canManage,
  userName,
  formatDate,
  clone,
} from "../store";
import type {
  User,
  Notice,
  Template,
  Approval,
  TemplatePayload,
  TaskType,
} from "../types";
import UserOrganization from "../components/UserOrganization.vue";
import PmsDepartmentManager from "../components/PmsDepartmentManager.vue";
import { buildDepartmentTree, type PmsDepartment } from "../utils/departmentTree";
import ProjectRoleCatalog from "../components/ProjectRoleCatalog.vue";
import RoleManager from "../components/RoleManager.vue";
import NotificationDelivery from "../components/NotificationDelivery.vue";
import DataSourceManager from "../components/DataSourceManager.vue";
import LabelSchemes from "../components/LabelSchemes.vue";
import AttributeLibrary from "../components/AttributeLibrary.vue";
import TypeManager from "../components/TypeManager.vue";
import TemplateEditor from "../components/TemplateEditor.vue";
import { attributeManagementTab } from "../backend";
const noticeFilter=ref('all');
const unreadNoticeCount=computed(()=>state.notices.filter(notice=>!notice.read).length);
const filteredNotices=computed(()=>state.notices.filter(notice=>noticeFilter.value==='all'||!notice.read));
function noticeProject(notice:Notice){return state.projects.find(project=>project.id===notice.project_id)?.name||(notice.task_id?'任务通知':'项目通知');}
const userQuery = ref(""),
  userPage = ref(1);
const organization = ref<{source: string; departments?: string[]; label?: string}>({source: 'all'});
const pmsDepartments = ref<PmsDepartment[]>([]),
  departmentManagerOpen = ref(false);
const pmsDepartmentTree = computed(() => buildDepartmentTree(pmsDepartments.value));
const groupLabel = computed(() => organization.value.label || ({all:'全部用户', pms:'PMS 部门用户', ding:'钉钉同步用户', local:'本地用户', 'ding-unassigned':'未分配部门'})[organization.value.source] || '部门用户');
function inOrganization(u: User) {
  const source = ['deleted','disabled'].includes(u.directory_status||'')?'retained':u.ding_id ? 'ding' : 'local';
  const selected = organization.value;
  if (selected.source === 'ding-unassigned') return source === 'ding' && !u.department;
  if (selected.source === 'pms')
    return !!u.pms_department_id &&
      (!selected.departments || selected.departments.includes(String(u.pms_department_id)));
  return (selected.source === 'all' || source === selected.source) &&
    (!selected.departments || String(u.department || '').split(',').some(id => selected.departments!.includes(id)));
}
const filteredUsers = computed(() =>
  state.users.filter(
    (u) =>
      inOrganization(u) && (!userQuery.value ||
      [u.username, u.name, roleNames[u.role] || u.role].some((v) =>
        v.toLowerCase().includes(userQuery.value.toLowerCase()),
      )),
  ),
);
const pageUsers = computed(() =>
  filteredUsers.value.slice((userPage.value - 1) * 50, userPage.value * 50),
);
watch([userQuery, organization], () => (userPage.value = 1));
const route = useRoute(),
  router = useRouter(),
  backend = computed(() => route.path.startsWith("/admin/")),
  section = computed(() => String(route.params.section)),
  templates = ref<Template[]>([]),
  approvals = ref<Approval[]>([]),
  userOpen = ref(false),
  templateOpen = ref(false),
  editTemplate = ref<Template>(),
  templateEditorOpen = ref(false),
  useOpen = ref(false),
  using = ref<Template>(),
  newName = ref(""),
  newStart = ref(""),
  reviewOpen = ref(false),
  reviewing = ref<Approval>(),
  decision = ref(true),
  reason = ref("");
function userRoleLabel(row:any):string{return (row.roles||[row.role]).map((r:string)=>roleNames[r]||r).join("、");}
function departmentText(row:any):string{
  const names=[...(row.department_names||[]),row.pms_department_name].filter(Boolean);
  return names.length ? names.join("、") : (row.department || "—");
}
const userForm = ref<FormInstance>();
const userRules: FormRules = {
  name: [
    {
      required: true,
      whitespace: true,
      message: "请填写姓名",
      trigger: "blur",
    },
    { max: 120, message: "姓名最多120字", trigger: "blur" },
  ],
  username: [
    { required: true, message: "请填写账号", trigger: "blur" },
    {
      pattern: /^[a-zA-Z0-9_.@-]{2,80}$/,
      message: "账号为2至80位字母、数字或 _.@- 字符",
      trigger: "blur",
    },
  ],
  roles: [{ type:"array",min:1, required: true, message: "请选择系统角色", trigger: "change" }],
  password: [
    {
      validator: (_rule, value, done) => {
        if (!user.value.id && !value) return done(new Error("请填写初始密码"));
        if (value && value.length < 10) return done(new Error("密码至少10位"));
        done();
      },
      trigger: "blur",
    },
  ],
};
const user = ref<Partial<User> & { password: string }>({ password: "" }),
  templateForm = ref({ name: "", description: "", source_project_id: "" });
const approvalStatus = (status: string) =>
  (
    ({ pending: "待审批", approved: "已通过", rejected: "已拒绝" }) as Record<
      string,
      string
    >
  )[status] || status;
const titles: Record<string, string> = {
  users: "用户管理",
  roles: "角色管理",
  attributes: "属性管理",
  labels: "标签方案",
  datasources: "数据源管理",
  delivery: "通知发送记录",
  types: "任务管理",
  templates: "模板中心",
  approvals: "审批中心",
  notifications: "通知中心",
};
async function load() {
  await run(async () => {
    // 部门列表不依赖 refresh()，并行拉取以避免用户管理页多一次串行往返。
    const departments = section.value === "users" && canManage("users")
      ? api<PmsDepartment[]>("/pms-departments")
      : null;
    const [, rows] = await Promise.all([refresh(), departments]);
    if (section.value === "templates")
      templates.value = await api("/templates");
    if (section.value === "approvals")
      approvals.value = (await api<Approval[]>("/approvals")).filter(
        (a) => backend.value || a.applicant === state.me?.id,
      );
    if (rows) pmsDepartments.value = rows;
  });
}
onMounted(load);
watch(() => route.path, load);
let originalActive = false;
function editUser(u?: User) {
  originalActive = !!u?.active;
  user.value = u
    ? { ...clone(u), roles:u.roles||[u.role], password: "" }
    : {
        name: "",
        username: "",
        role: "user",
        roles:["user"],
        active: 1,
        allowed: 1,
        pms_department_id: null,
        password: "",
      };
  userForm.value?.clearValidate();
  userOpen.value = true;
}
async function saveUser() {
  if (!(await userForm.value?.validate().catch(() => false))) return;
  await run(async () => {
    const u = user.value;
    const body = {
      name: u.name,
      username: u.username,
      roles: u.roles,
      password: u.password,
      // 仅明确切换账号状态时才接管钉钉自动停用标记。
      ...(u.id && !!u.active !== originalActive ? { active: !!u.active } : {}),
      allowed: !!u.allowed,
      pms_department_id: u.pms_department_id || null,
    };
    await api(
      u.id ? "/users/" + u.id : "/users",
      u.id ? "PATCH" : "POST",
      body,
    );
    userOpen.value = false;
    await load();
  }, "用户已保存");
}
async function organizationChanged() {
  await run(async () => {
    pmsDepartments.value = await api<PmsDepartment[]>("/pms-departments");
  });
}
async function removeTemplate(t:Template){await run(async()=>{await api('/templates/'+t.id,'DELETE',{_updated_at:t.updated_at});await load();},'模板已删除');}
async function createTemplate() {
  await run(async () => {
    await api("/templates", "POST", templateForm.value);
    templateOpen.value = false;
    await load();
  }, "模板已创建");
}
const templateIssue=ref(''),instantiating=ref(false);
async function instantiate() {
  if(instantiating.value)return;
  templateIssue.value='';instantiating.value=true;
  try{await run(async () => {
    let p:{id:string};
    try{p=await api<{id:string}>("/templates/"+using.value!.id+"/instantiate","POST",{name:newName.value,start:newStart.value});}
    catch(error){templateIssue.value=error instanceof Error?error.message:'创建项目失败，请重试';throw error;}
    useOpen.value=false;
    await refresh();
    await router.push("/project/"+p.id);
  },"已从模板创建项目");}finally{instantiating.value=false;}
}

async function review(a: Approval) {
  await run(async () => {
    reviewing.value = await api("/approvals/" + a.id);
    decision.value = true;
    reason.value = "";
    reviewOpen.value = true;
  });
}
async function submitReview() {
  await run(async () => {
    await api("/approvals/" + reviewing.value!.id + "/review", "POST", {
      accepted: decision.value,
      reason: reason.value,
    });
    reviewOpen.value = false;
    await load();
  }, "审批已处理");
}
const reviewTasks = computed(() =>
  reviewing.value?.kind === "project"
    ? (reviewing.value.payload as TemplatePayload)?.tasks
    : [],
);
const reviewType = computed(() =>
  reviewing.value?.kind === "type"
    ? (reviewing.value.payload as TaskType)
    : undefined,
);
async function markRead() {
  await run(async () => {
    await api("/notifications/read", "POST");
    await refresh();
  });
}
const attributeScope=ref<'task'|'project'>('task');
const attributeTab=computed({
  get:()=>attributeManagementTab(route.query.tab,canManage)||'library',
  set:(tab:string)=>{void router.replace({query:{...route.query,tab:tab==='datasources'?'datasources':undefined}});},
});
</script>
<template>
  <div class="heading">
    <div>
      <div class="eyebrow">工作空间</div>
      <h1>
        {{
          backend && section === "templates"
            ? "模板管理"
            : !backend && section === "approvals"
              ? "我的申请"
              : (section==='projectroles'?'项目角色维护':titles[section]) || "工作空间"
        }}
      </h1>
      <span class="muted">{{
        section === "notifications" ? "查看项目与任务通知，点击进入对应内容。" : section === "templates"
          ? "把成熟的协作结构，变成下一次项目的起点。"
          : section === "users"
            ? "系统权限与项目角色分别管理。"
            : section === "attributes"
              ? "定义项目与任务属性，统一维护可复用的选项数据源。"
            : section === "projectroles"
              ? "维护项目可选角色及初始权限，项目选用后可单独调整。"
            : "集中管理项目协作与系统配置。"
      }}</span>
    </div>
    <el-button
      v-if="section === 'users' && canManage('users')"
      type="primary"
      @click="editUser()"
      >＋ 创建用户</el-button
    ><el-button
      v-if="section === 'templates' && backend && canManage('templates')"
      type="primary"
      @click="
        templateForm = { name: '', description: '', source_project_id: '' };
        templateOpen = true;
      "
      >＋ 创建项目模板</el-button
    ><el-button v-if="section === 'notifications'" :disabled="!unreadNoticeCount" @click="markRead"
      >全部已读</el-button
    >
  </div>
  <template v-if="section==='attributes' && (canManage('attributes')||canManage('datasources'))">
    <el-tabs v-model="attributeTab" aria-label="属性管理功能"><el-tab-pane v-if="canManage('attributes')" label="属性库" name="library"/><el-tab-pane v-if="canManage('datasources')" label="数据源" name="datasources"/></el-tabs>
    <template v-if="attributeTab==='library' && canManage('attributes')"><el-tabs v-model="attributeScope" aria-label="属性库范围"><el-tab-pane label="任务属性库" name="task"/><el-tab-pane label="项目属性库" name="project"/></el-tabs><AttributeLibrary :key="attributeScope" :scope="attributeScope"/></template>
    <DataSourceManager v-if="attributeTab==='datasources' && canManage('datasources')"/>
  </template>
  <ProjectRoleCatalog v-if="section === 'projectroles' && isAdmin()"/><RoleManager v-if="section === 'roles' && isAdmin()" />
  <NotificationDelivery v-if="section==='delivery'&&canManage('delivery')"/>
  <DataSourceManager v-if="section==='datasources'&&canManage('datasources')"/>
  <LabelSchemes v-if="section==='labels'&&canManage('labels')"/>
  <TypeManager
    v-if="section === 'types' && canManage('types')"
    :types="state.types"
    admin-catalog
    @changed="load"
  /><template v-if="section === 'users' && canManage('users')"
    ><el-alert
      title="管理员授权及管理员账号维护由超级管理员操作；系统管理员负责后台配置，项目权限按项目角色授权。"
      :closable="false" />
    <div class="user-directory-layout">
    <div class="user-directory-side">
      <UserOrganization :users="state.users" :pms-departments="pmsDepartments" @select="organization = $event" />
      <el-button class="pms-org-entry" @click="departmentManagerOpen = true">维护 PMS 组织架构</el-button>
    </div>
    <div class="panel table user-directory-table">
      <div class="toolbar">
        <strong>{{ groupLabel }}</strong>
        <el-input
          v-model="userQuery"
          placeholder="搜索账号、姓名或角色"
          clearable
          aria-label="搜索用户"
        /><span class="muted">{{ filteredUsers.length }} 位用户</span>
      </div>
      <el-table class="desktop-user-table" :data="pageUsers"
        ><el-table-column
          prop="username"
          label="账号"
          min-width="140"
          show-overflow-tooltip
        /><el-table-column prop="name" label="姓名" min-width="120"><template #default="{row}"><UserDisplay :user="{name:row.name,avatar_url:row.avatar_url}"/></template></el-table-column
        ><el-table-column label="所在部门" min-width="180" show-overflow-tooltip
          ><template #default="{ row }">{{ departmentText(row) }}</template></el-table-column
        ><el-table-column
          label="角色"
          min-width="160"
          show-overflow-tooltip
          ><template #default="{ row }">{{
            userRoleLabel(row)
          }}</template></el-table-column
        ><el-table-column label="来源" min-width="96"
          ><template #default="{ row }">{{
            row.ding_id
              ? "钉钉同步"
              : "本地账号"
          }}</template></el-table-column
        ><el-table-column label="备注" min-width="96"
          ><template #default="{ row }">{{
            row.username.startsWith("wt_") ? "历史导入账号" : "—"
          }}</template></el-table-column
        ><el-table-column label="状态" min-width="96"
          ><template #default="{ row }"
            ><el-tag :type="row.active ? 'success' : 'danger'">{{
              row.directory_status==='deleted' ? "已删除（保留记录）" : row.directory_status==='disabled' ? "钉钉已停用" : row.active ? "启用" : "停用"
            }}</el-tag></template
          ></el-table-column
        ><el-table-column label="指定登录" min-width="96"
          ><template #default="{ row }">{{
            row.allowed ? "已允许" : "未指定"
          }}</template></el-table-column
        ><el-table-column label="操作" width="72"
          ><template #default="{ row }"
            ><el-button
              v-if="
                state.me?.role === 'super' ||
                !['super', 'admin'].includes(row.role)
              "
              link
              type="primary"
              @click="editUser(row as User)"
              >编辑</el-button
            ></template
          ></el-table-column
        ></el-table
      >
      <div class="mobile-user-cards">
        <el-empty v-if="!pageUsers.length" description="暂无用户" :image-size="60" />
        <article v-for="row in pageUsers" :key="row.id" class="mobile-user-card">
          <div class="mobile-user-heading"><UserDisplay :user="{name:row.name,avatar_url:row.avatar_url}"/><el-tag :type="row.active ? 'success' : 'danger'" size="small">{{ row.active ? '启用' : '停用' }}</el-tag></div>
          <div class="mobile-user-account">{{ row.username }}</div>
          <p class="hint">所在部门：{{ departmentText(row) }}</p>
          <p v-if="!row.ding_id && row.username.startsWith('wt_')" class="hint">备注：历史导入账号</p>
          <div class="mobile-user-footer"><span>{{userRoleLabel(row)}} · {{ row.ding_id ? '钉钉同步' : '本地账号' }}</span>
          <el-button v-if="state.me?.role === 'super' || !['super','admin'].includes(row.role)" link type="primary" @click="editUser(row)">编辑</el-button></div>
        </article>
      </div>
      <el-pagination
        v-model:current-page="userPage"
        :page-size="50"
        :total="filteredUsers.length"
        layout="total, prev, pager, next"
      /></div></div></template
  ><template v-if="section === 'templates'"
    ><div class="cards">
      <div v-for="t in templates" :key="t.id" class="card">
        <div class="card-top">
          <span class="card-icon">▣</span><el-tag type="info">项目模板</el-tag>
        </div>
        <h3>{{ t.name }}</h3>
        <p>
          {{ t.payload.project.description || "可复用项目结构" }}<br />{{
            t.payload.tasks.length
          }}
          项任务 · {{ t.payload.types.length }} 种类型
        </p>
        <div class="card-foot">
          <el-button
            v-if="backend && canManage('templates')"
            link
            @click="
              editTemplate = t;
              templateEditorOpen = true;
            "
            >编辑模板</el-button
          ><el-popconfirm v-if="backend && canManage('templates')" title="确认删除此模板？已创建的项目不受影响。" @confirm="removeTemplate(t)"><template #reference><el-button link type="danger">删除模板</el-button></template></el-popconfirm><el-button
            link
            type="primary"
            @click="
              using = t;
              templateIssue = '';
              newName = t.name;
              newStart = new Date().toLocaleDateString('sv-SE');
              useOpen = true;
            "
            >使用模板 →</el-button
          >
        </div>
      </div>
    </div>
    <el-empty
      v-if="!templates.length"
      description="暂无模板，可从项目申请保存。"
  /></template>
  <div v-if="section === 'approvals'" class="panel table">
    <el-table :data="approvals.slice().reverse()"
      ><el-table-column
        prop="name"
        label="申请内容"
        min-width="220"
      /><el-table-column label="类型"
        ><template #default="{ row }">{{
          row.kind === "project" ? "项目模板" : "任务类型"
        }}</template></el-table-column
      ><el-table-column label="申请人"
        ><template #default="{ row }"><UserDisplay :user-id="row.applicant"/></template></el-table-column
      ><el-table-column label="状态"
        ><template #default="{ row }"
          ><el-tag>{{ approvalStatus(row.status) }}</el-tag></template
        ></el-table-column
      ><el-table-column prop="reason" label="意见" /><el-table-column
        label="处理"
        width="100"
        ><template #default="{ row }"
          ><el-button
            v-if="row.status === 'pending' && canManage('approvals')"
            link
            type="primary"
            @click="review(row as Approval)"
            >审批</el-button
          ></template
        ></el-table-column
      ></el-table
    >
  </div>
  <section v-if="section === 'notifications'" class="notification-center">
    <div class="notification-toolbar"><el-radio-group v-model="noticeFilter" aria-label="通知阅读状态"><el-radio-button value="all">全部通知</el-radio-button><el-radio-button value="unread">未读通知</el-radio-button></el-radio-group><span class="notification-summary">当前列表 {{state.notices.length}} 条 · {{unreadNoticeCount}} 条未读</span></div>
    <div class="notification-list"><RouterLink v-for="notice in filteredNotices" :key="notice.id" :to="notificationTarget(notice)" @click.capture.prevent="run(()=>openNotification(notice,router))" class="notification-card" :class="{'is-unread':!notice.read}">
      <div class="notification-kind" :class="{'is-task':!!notice.task_id}"><el-icon><Document v-if="notice.task_id"/><FolderOpened v-else/></el-icon><span v-if="!notice.read" class="notification-dot"/></div>
      <div class="notification-copy"><div class="notification-title-line"><h3>{{notice.title}}</h3><el-tag size="small" :type="notice.read?'info':'primary'">{{notice.read?'已读':'未读'}}</el-tag></div><p class="notification-context">{{noticeProject(notice)}}</p><div class="notification-meta"><span>{{notificationEventLabel(notice)}}</span><span v-if="notice.actor_name">操作人：{{notice.actor_name}}</span><time :datetime="notice.created_at">操作时间：{{formatDate(notice.created_at)}}</time></div></div><el-icon class="notification-arrow"><ArrowRight/></el-icon>
    </RouterLink><el-empty v-if="!filteredNotices.length" :description="noticeFilter==='unread'?'暂无未读通知':'暂无通知'"/></div>
  </section>
  <el-dialog
    v-model="userOpen"
    :title="user.id ? '管理用户' : '创建用户'"
    width="650"
    ><el-form
      ref="userForm"
      :model="user"
      :rules="userRules"
      label-position="top"
      ><el-form-item label="用户头像"><AvatarUpload :user="user" @updated="url=>user.avatar_url=url"/></el-form-item><div class="form-grid">
        <el-form-item label="姓名" prop="name" required
          ><el-input v-model="user.name" /></el-form-item
        ><el-form-item label="账号" prop="username" required
          ><el-input
            v-model="user.username"
            :disabled="!!user.id" /></el-form-item
        ><el-form-item label="系统角色" prop="roles" required
          ><el-select v-model="user.roles" multiple aria-label="用户系统角色"
            ><el-option
              v-for="(label, key) in roleNames"
              v-show="
                state.me?.role === 'super' || !['super', 'admin'].includes(key)
              "
              :key="key"
              :label="label"
              :value="key" /></el-select></el-form-item
        ><el-form-item label="所在部门（PMS）"
          ><el-tree-select
            v-model="user.pms_department_id"
            :data="pmsDepartmentTree"
            node-key="id"
            check-strictly
            clearable
            :props="{ label: 'label', children: 'children' }"
            placeholder="不指定"
        /></el-form-item><el-form-item
          prop="password"
          :required="!user.id"
          :label="user.id ? '重置密码（留空不修改）' : '初始密码（至少10位）'"
          ><el-input
            v-model="user.password"
            type="password"
            show-password /></el-form-item
        ><el-form-item v-if="user.id" label="启用账号"
          ><el-switch
            :model-value="!!user.active"
            @update:model-value="
              (v: boolean | string | number) => (user.active = v ? 1 : 0)
            " /></el-form-item
        ><el-form-item v-if="user.id" label="指定登录模式下允许登录"
          ><el-switch
            :model-value="!!user.allowed"
            @update:model-value="
              (v: boolean | string | number) => (user.allowed = v ? 1 : 0)
            "
        /></el-form-item></div></el-form
    ><template #footer
      ><el-button @click="userOpen = false">取消</el-button
      ><el-button type="primary" @click="saveUser"
        >保存用户</el-button
      ></template
    ></el-dialog
  ><el-dialog v-model="departmentManagerOpen" title="PMS 组织架构" width="720">
    <PmsDepartmentManager :departments="pmsDepartments" @changed="organizationChanged" /></el-dialog
  ><el-dialog v-model="templateOpen" title="创建项目模板" width="650"
    ><el-form label-position="top"
      ><el-form-item label="创建方式"
        ><el-select v-model="templateForm.source_project_id"
          ><el-option label="直接创建空白模板" value="" /><el-option
            v-for="p in state.projects"
            :key="p.id"
            :label="'复制项目：' + p.name"
            :value="p.id" /></el-select></el-form-item
      ><el-form-item label="模板名称" required
        ><el-input v-model="templateForm.name" /></el-form-item
      ><el-form-item label="模板描述"
        ><el-input
          v-model="templateForm.description"
          type="textarea" /></el-form-item></el-form
    ><template #footer
      ><el-button @click="templateOpen = false">取消</el-button
      ><el-button type="primary" @click="createTemplate"
        >创建模板</el-button
      ></template
    ></el-dialog
  ><TemplateEditor
    v-model="templateEditorOpen"
    :template="editTemplate"
    @saved="load"
  /><el-dialog v-model="useOpen" title="使用项目模板" width="600"
    ><el-alert v-if="templateIssue" :title="templateIssue" type="error" show-icon :closable="false" style="margin-bottom:16px"/><el-form label-position="top"
      ><el-form-item label="新项目名称" required
        ><el-input v-model="newName" /></el-form-item
      ><el-form-item label="项目开始日期" required
        ><el-date-picker
          v-model="newStart"
          value-format="YYYY-MM-DD" /></el-form-item
      ><el-alert
        title="负责人设为你自己，不复制原项目人员、附件和评论。"
        :closable="false" /></el-form
    ><template #footer
      ><el-button @click="useOpen = false">取消</el-button
      ><el-button type="primary" :loading="instantiating" @click="instantiate"
        >创建项目</el-button
      ></template
    ></el-dialog
  ><el-dialog
    v-model="reviewOpen"
    :title="'审批：' + reviewing?.name"
    width="800"
    ><h3>申请快照</h3>
    <el-table v-if="reviewTasks?.length" :data="reviewTasks"
      ><el-table-column prop="title" label="任务" /><el-table-column
        prop="duration"
        label="标准工期" /><el-table-column
        prop="description"
        label="描述" /></el-table
    ><template v-if="reviewType"
      ><p>{{ reviewType.name }}</p>
      <el-tag v-for="s in reviewType.states" :key="s.id"
        >{{ s.name }} → {{ state.categories[s.category] }}</el-tag
      >
      <p>{{ reviewType.fields.map((f) => f.name).join("、") }}</p></template
    ><el-form label-position="top" style="margin-top: 16px"
      ><el-form-item label="审批决定" required
        ><el-radio-group v-model="decision"
          ><el-radio :value="true">同意</el-radio
          ><el-radio :value="false">拒绝</el-radio></el-radio-group
        ></el-form-item
      ><el-form-item label="审批意见"
        ><el-input v-model="reason" type="textarea" /></el-form-item></el-form
    ><template #footer
      ><el-button @click="reviewOpen = false">取消</el-button
      ><el-button type="primary" @click="submitReview"
        >提交审批</el-button
      ></template
    ></el-dialog
  >
</template>

<style scoped>
.mobile-user-cards {display:none;}
.user-directory-side {display:flex; flex-direction:column; gap:12px; min-width:0;}
.pms-org-entry {width:100%; margin:0;}
.user-directory-layout {display:grid; grid-template-columns:260px minmax(0,1fr); gap:16px; margin-top:16px; align-items:start;}
.user-directory-table {min-width:0; margin:0;}
.user-directory-table .toolbar {flex-wrap:wrap; padding:16px; gap:12px;}
.user-directory-table .toolbar .el-input {flex:1; min-width:180px; max-width:380px;}
@media(max-width:760px){.desktop-user-table {display:none;}.mobile-user-cards {display:block; padding:0 16px;}.mobile-user-card {padding:12px 0; border-top:1px solid var(--el-border-color-lighter);}.mobile-user-heading,.mobile-user-footer {display:flex; justify-content:space-between; align-items:center; gap:8px;}.mobile-user-account {overflow-wrap:anywhere; color:var(--el-text-color-secondary); font-size:12px; margin:8px 0;}.mobile-user-footer {font-size:12px;}.user-directory-layout {grid-template-columns:minmax(0,1fr); gap:12px;}.user-directory-table :deep(.el-table){width:100%;}.user-directory-table :deep(.el-pagination){flex-wrap:wrap;}}
</style>

<style scoped>
.notification-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:16px;flex-wrap:wrap}.notification-summary{font-size:14px;line-height:22px;color:var(--el-text-color-regular)}.notification-list{display:grid;gap:12px}.notification-card{display:flex;align-items:center;gap:16px;padding:16px;background:var(--el-bg-color);border:1px solid var(--el-border-color-light);border-radius:8px;text-decoration:none;color:var(--el-text-color-primary);transition:border-color .15s,background .15s}.notification-card:hover,.notification-card:focus-visible{border-color:var(--el-color-primary)}.notification-card:focus-visible{outline:2px solid var(--el-color-primary);outline-offset:2px}.notification-card.is-unread{border-left:4px solid var(--el-color-primary);padding-left:12px;background:var(--el-color-primary-light-9)}.notification-kind{position:relative;display:flex;align-items:center;justify-content:center;width:40px;height:40px;flex:none;border-radius:8px;color:var(--el-color-primary);background:var(--el-color-primary-light-8)}.notification-kind.is-task{color:var(--el-color-success);background:var(--el-color-success-light-9)}.notification-kind>.el-icon{font-size:20px}.notification-dot{position:absolute;top:-2px;right:-2px;width:8px;height:8px;border-radius:50%;background:var(--el-color-primary);border:2px solid var(--el-bg-color)}.notification-copy{flex:1;min-width:0}.notification-title-line{display:flex;align-items:flex-start;gap:12px}.notification-title-line h3{margin:0;flex:1;min-width:0;font-size:14px;line-height:22px;font-weight:500;overflow-wrap:anywhere}.notification-title-line .el-tag{flex:none;margin-top:0}.notification-context{font-size:14px;line-height:22px;margin:8px 0;color:var(--el-text-color-regular);overflow-wrap:anywhere}.notification-meta{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;line-height:18px;color:var(--el-text-color-secondary)}.notification-arrow{flex:none;color:var(--el-text-color-secondary)}
@media(max-width:600px){.notification-card{align-items:flex-start;padding:12px;gap:12px}.notification-card.is-unread{padding-left:8px}.notification-kind{width:32px;height:32px}.notification-title-line{flex-wrap:wrap;gap:8px}.notification-title-line h3{flex-basis:100%}.notification-arrow{margin-top:8px}}
</style>
