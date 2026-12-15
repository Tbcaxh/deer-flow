<script setup lang="ts">
import {ElMessage,ElMessageBox} from "element-plus";
import { Operation,Setting,CopyDocument,Collection,Delete,Box } from "@element-plus/icons-vue";
import { ref, shallowRef, onMounted, watch, computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api, run } from "../api";
import { refresh, isAdmin, state } from "../store";
import type { Project, Task } from "../types";
import ProjectMilestones from "../components/ProjectMilestones.vue";
import ProjectAttachments from "../components/ProjectAttachments.vue";
import ProjectCalendar from "../components/ProjectCalendar.vue";
import TaskList from "../components/TaskList.vue";
import ProjectOverview from "../components/ProjectOverview.vue";
import ProjectActivity from "../components/ProjectActivity.vue";
import ProjectIterations from "../components/ProjectIterations.vue";
const copyDefaults = () => ({
  description: true,
  cover: true,
  components: true,
  iterations: true,
  tasks: true,
  dependencies: true,
  values: true,
  members: false,
  assignees: false,
  comments: false,
  attachments: false,
  relations: true,
});
const copyOptions = ref(copyDefaults());
const copyTypeIds=ref<string[]>([]);
const copyGroups=[{title:"项目设置",keys:["description","cover","components","iterations","members"]},{title:"任务数据",keys:["tasks","dependencies","values","assignees","comments","attachments","relations"]}];
const copyLabels: Record<string, string> = {
  description: "项目说明",
  cover: "项目封面",
  components: "组件配置",
  iterations: "迭代（重置为未开始）",
  tasks: "任务",
  dependencies: "任务依赖",
  values: "任务属性值和标签",
  members: "项目成员及角色",
  assignees: "保留任务负责人和参与人",
  comments: "历史评论（不触发通知）",
  attachments: "任务附件",
  relations: "任务关联",
};
import TaskEditor from "../components/TaskEditor.vue";
import { taskCreationProject } from "../utils/taskCreationScope";
import TaskDetail from "../components/TaskDetail.vue";
import ProjectSettings from "../components/ProjectSettings.vue";
const route = useRoute(),
  router = useRouter(),
  copyOpen = ref(false),
  copyName = ref(""),
  copyStart = ref(""),
  copying = ref(false),
  project = shallowRef<Project>(),
  tab = ref(
    String(
      route.query.tab ||
        localStorage.getItem(
          "pms-tab:" + state.me?.id + ":" + route.params.id,
        ) ||
        "list",
    ),
  ),
  editor = ref(false),
  detail = ref(false),
  editing = ref<Task>(),
  taskId = ref(""),
  applyOpen = ref(false),
  templateName = ref(""),
  templateOptions = ref<string[]>(["types", "field_defs", "tasks", "iterations", "labels", "components"]),
  activity = ref<
    { id: string; title: string; actor: string; created_at: string }[]
  >([]);
const componentKind = computed(
  () => project.value?.component_configs?.[tab.value]?.kind || tab.value,
);
const creationProject = computed(() => project.value ? taskCreationProject(project.value, tab.value) : undefined);
const componentProject = computed(() => {
  const p = project.value;
  if (!p) return undefined;
  const selected = p.component_configs?.[tab.value]?.type_ids;
  const base={...p,tasks:p.tasks.filter(t=>componentKind.value==='list'||!t.archived_at)};
  return selected == null
    ? base
    : {
        ...base,
        tasks: base.tasks.filter((t) => selected.includes(t.type_id)),
        types: p.types.filter((t) => selected.includes(t.id)),
      };
});
const archiving = ref(false);
async function toggleArchive() {
  if (!project.value || archiving.value) return;
  archiving.value = true;
  try {
    await run(async () => {
      await api<Project>("/projects/" + project.value!.id + "/unarchive", "POST", { _version: project.value!._version });
      await load();
      await refresh();
    }, "已取消归档");
  } finally { archiving.value = false; }
}
// 归档入口收敛到项目操作菜单（全部项目页不再显示归档按钮）。
async function archiveProject() {
  const p = project.value;
  if (!p || archiving.value) return;
  try { await ElMessageBox.confirm('归档后项目转为只读，不能新建或修改任务；可随时在项目内取消归档恢复。确认归档「' + p.name + '」？', '归档项目', { confirmButtonText: '归档', cancelButtonText: '取消', type: 'warning' }); } catch { return; }
  archiving.value = true;
  try {
    await run(async () => {
      await api<Project>("/projects/" + p.id + "/archive", "POST", { _version: p._version });
      await load();
      await refresh();
    }, "项目已归档");
  } finally { archiving.value = false; }
}
async function deleteProject(){
  const p=project.value;if(!p)return;
  try{await ElMessageBox.confirm('项目将移入回收站，任务、评论和附件会保留。系统管理员可在后台恢复或彻底删除。','删除项目',{type:'warning',confirmButtonText:'移入回收站',cancelButtonText:'取消'});}catch{return;}
  await run(async()=>{await api('/projects/'+p.id,'DELETE',{_version:p._version});await refresh();await router.push('/projects');},'项目已移入回收站');
}
const archivedOpen=ref(false);
function projectAction(command: string) {
  if(command==="archived"){archivedOpen.value=true;return;}
  if(command==="archive"){void archiveProject();return;}
  if (!project.value) return;
  if(command === "delete"){void deleteProject();return;}
  if (command === "settings") {
    if (!project.value.can_manage) return;
    tab.value = "settings";
  }
  else if (command === "copy") {
    copyOptions.value = copyDefaults();
    copyTypeIds.value=project.value.types.map(t=>t.id);
    copyName.value = project.value.name + " · 副本";
    copyStart.value = new Date().toLocaleDateString("sv-SE");
    copyOpen.value = true;
  } else if (command === "template") {
    templateName.value = project.value.name;
    applyOpen.value = true;
  }
}
let loadSequence = 0;
const loadingTasks = ref(false);
function overviewLayoutSaved(saved:{project_id:string;_version:number;component_id:string;config:NonNullable<Project['component_configs']>[string]}){
  if(!project.value || project.value.id!==saved.project_id)return;
  project.value={...project.value,component_configs:{...project.value.component_configs,[saved.component_id]:saved.config},_version:saved._version};
}
function leaveSettings() {
  tab.value = project.value?.components?.find(id => (project.value?.component_configs?.[id]?.kind || id) === 'overview') || 'overview';
}
async function settingsSaved(section?:string) {
  await load();
  if(section==='basic')leaveSettings();
}
// 任务列表行内/详情字段编辑：本地合并最新任务数据，避免整页重载导致列表闪现（13693）；
// 本地无此任务（结构性变更等）时回退整载。
async function listChanged(updated?: Task) {
  if (updated && project.value) {
    const target = project.value.tasks.find((t) => t.id === updated.id);
    if (target) {
      Object.assign(target, updated);
      // project 为 shallowRef：浅拷贝触发依赖它的视图重算，避免整页重载（13693）。
      project.value = { ...project.value };
      return;
    }
  }
  await load();
}
async function load() {
  const sequence = ++loadSequence;
  await run(async () => {
    const id = String(route.params.id);
    loadingTasks.value = true;
    // 大项目先取前 200 条快速渲染，剩余任务后台补齐，进入项目不再等待全量（13610）。
    const initial = await api<Project>("/projects/" + id + "?task_limit=200");
    if (sequence !== loadSequence) return;
    project.value = initial;
    if (typeof route.query.task === "string" && (detail.value || taskId.value !== route.query.task)) {
      taskId.value = route.query.task;
      detail.value = true;
    }
    loadingTasks.value = initial.tasks.length === 200 || initial.tasks.length < initial.task_count;
    const enabled = project.value.components || [
      "overview",
      "iterations",
      "list",
      "board",
      "calendar",
      "gantt",
    ];
    if (
      !enabled.includes(tab.value) &&
      !(tab.value === "settings" && project.value.can_manage)
    )
      tab.value =
        enabled[0] || (project.value.can_manage ? "settings" : "empty");
    if (
      tab.value === "overview" ||
      initial.component_configs?.[tab.value]?.kind === "overview"
    )
      activity.value = [];
    void refresh();
    if (loadingTasks.value) {
      const full = await api<Project>("/projects/" + id);
      if (sequence !== loadSequence || project.value?.id !== initial.id) return;
      if (full._version >= project.value._version) project.value = full;
      else project.value = { ...project.value, tasks: full.tasks, task_count: full.task_count, done_count: full.done_count };
    }
  });
  if (sequence === loadSequence) loadingTasks.value = false;
}
onMounted(load);
watch(
  () => route.params.id,
  () => {
    project.value = undefined;
    tab.value = String(
      route.query.tab ||
        localStorage.getItem(
          "pms-tab:" + state.me?.id + ":" + route.params.id,
        ) ||
        "list",
    );
    load();
  },
);
watch(
  () => route.query.tab,
  (value) => {
    if (typeof value === "string") tab.value = value;
  },
);
watch(tab, async (t) => {
  localStorage.setItem("pms-tab:" + state.me?.id + ":" + route.params.id, t);
  if (route.query.tab !== t)
    await router.replace({ query: { ...route.query, tab: t } });
  // 切换视图时刷新共享数据，忽略已被后续切换取代的导航。
  if (t !== tab.value || !project.value) return;
  await load();
});

watch(
  () => route.query.task,
  () => {
    if (project.value && typeof route.query.task === "string") {
      taskId.value = route.query.task;
      detail.value = true;
    } else if(typeof route.query.task!=="string") {detail.value=false;}
  },
);
watch(detail,(open)=>{if(!open && typeof route.query.task==='string'){const query={...route.query};delete query.task;void router.replace({query});}});
async function show(t: Task) {
  taskId.value = t.id;
  detail.value = true;
}
function edit(t?: Task) {
  editing.value = t;
  detail.value = false;
  editor.value = true;
}
async function copyProject() {
  if(copying.value)return;
  copying.value = true;
  await run(async () => {
    const p = await api<Project>(
      "/projects/" + project.value!.id + "/copy",
      "POST",
      {
        name: copyName.value,
        task_type_ids:copyTypeIds.value,
        options: {
          ...copyOptions.value,
          assignees: copyOptions.value.members && copyOptions.value.assignees,
        },
        start: copyStart.value,
        _version: project.value!._version,
      },
    );
    copyOpen.value = false;
    await router.push("/project/" + p.id);
  }, "项目已复制");
  copying.value = false;
}
async function apply() {
  // 模板内容按勾选裁剪（13698）：勾选项作为 options 传给后端 snapshot。
  const all = ["types", "field_defs", "tasks", "iterations", "labels", "components"];
  const options = Object.fromEntries(all.map((key) => [key, templateOptions.value.includes(key)]));
  await run(
    async () => {
      await api("/approvals", "POST", {
        kind: "project",
        source_id: project.value!.id,
        name: templateName.value,
        options,
      });
      applyOpen.value = false;
    },
    isAdmin() ? "已保存为项目模板" : "模板申请已提交",
  );
}
</script>
<template>
  <el-dialog v-model="archivedOpen" title="已归档任务" width="min(1400px,94vw)" destroy-on-close><TaskList v-if="project && archivedOpen" :project="project" :tasks="project.tasks" :types="project.types" archive-mode="archived" context-key="archived-tasks" @select="show" @changed="load"/></el-dialog>
  <el-dialog v-model="copyOpen" title="复制项目" width="560"
    ><el-form label-position="top"
      ><el-form-item label="新项目名称" required
        ><el-input v-model="copyName" /></el-form-item
      ><el-form-item label="新项目开始日期" required
        ><el-date-picker
          v-model="copyStart"
          value-format="YYYY-MM-DD" /></el-form-item
    ></el-form>
    <el-button link @click="copyOptions = copyDefaults();copyTypeIds=project?.types.map(t=>t.id)||[]"
      >恢复推荐选项</el-button
    >
    <section v-for="group in copyGroups" :key="group.title" class="copy-option-group"><h3>{{group.title}}</h3><div class="form-grid">
      <el-checkbox
        v-for="key in group.keys"
        :key="key"
        v-model="copyOptions[key as keyof typeof copyOptions]"
        :disabled="
          (key === 'assignees' && !copyOptions.members) ||
          ([
            'dependencies',
            'values',
            'assignees',
            'comments',
            'attachments',
            'relations',
          ].includes(key) &&
            !copyOptions.tasks)
        "
        >{{ copyLabels[key] }}</el-checkbox
      >
    </div><el-form-item v-if="group.title==='任务数据'&&copyOptions.tasks" label="复制的任务类型"><el-select v-model="copyTypeIds" multiple filterable aria-label="复制的任务类型" placeholder="请选择要复制的任务类型"><el-option v-for="type in project?.types||[]" :key="type.id" :value="type.id" :label="type.name"/></el-select></el-form-item></section>
    <p class="hint">
      角色定义、属性定义和任务类型作为结构复制。任务状态重置为未开始，日期按新开始日期平移；未保留负责人时统一分配给你。个人偏好和钉钉群绑定不复制。
    </p>
    <template #footer
      ><el-button @click="copyOpen = false">取消</el-button
      ><el-button type="primary" :loading="copying" @click="copyProject"
        >确认复制</el-button
      ></template
    ></el-dialog
  >
  <el-skeleton v-if="!project" :rows="8" animated />
  <template v-if="project">
    <el-alert
      v-if="project.archived_at"
      class="project-archived-banner"
      type="info"
      :closable="false"
      role="status"
    ><template #title>该项目已于 {{ String(project.archived_at).slice(0, 10) }} 归档，处于只读状态，不能新建或修改任务。</template>
      <el-button v-if="project.can_manage" size="small" type="primary" :loading="archiving" @click="toggleArchive">取消归档</el-button>
    </el-alert>
    <Teleport defer to="#project-menu-actions"><el-dropdown trigger="click" @command="projectAction"><el-button text :icon="Operation" aria-label="项目操作菜单" class="project-settings-button" :class="{active:tab==='settings'}"/><template #dropdown><el-dropdown-menu><el-dropdown-item v-if="project.can_manage" command="settings" :icon="Setting">{{project.archived_at ? "查看项目设置" : "项目设置"}}</el-dropdown-item><el-dropdown-item v-if="project.can_manage && !project.archived_at" command="archive" :icon="Box">归档项目</el-dropdown-item><el-dropdown-item command="archived" :icon="Collection">已归档任务</el-dropdown-item><el-dropdown-item v-if="project.can_manage" command="copy" :icon="CopyDocument">复制项目</el-dropdown-item><el-dropdown-item command="template" :icon="Collection">{{isAdmin()?'保存为模板':'申请项目模板'}}</el-dropdown-item><el-dropdown-item v-if="project.can_manage_admins" command="delete" :icon="Delete" divided>删除项目</el-dropdown-item></el-dropdown-menu></template></el-dropdown></Teleport>
    <Teleport defer to="#project-actions">
      <el-tag
        :type="
          project.status === 'normal'
            ? 'success'
            : project.status === 'risk'
              ? 'warning'
              : 'danger'
        "
        >{{
          { normal: "正常", risk: "有风险", critical: "失控" }[project.status]
        }}</el-tag
      >
      <el-button v-if="creationProject?.types.length && !project.archived_at" size="small" type="primary" @click="edit()"
        >＋ 创建任务</el-button
      >
    </Teleport>
    <TaskList
      @changed="listChanged"
      v-if="componentKind === 'list' && componentProject"
      :key="tab"
      :context-key="tab === componentKind ? undefined : tab"
      :project="componentProject"
      :tasks="componentProject.tasks"
      :types="componentProject.types"
      @select="show"
    />
    <TaskList
      :key="tab"
      :context-key="tab === componentKind ? undefined : tab"
      v-else-if="componentKind === 'board' && componentProject"
      :project="componentProject"
      :tasks="componentProject.tasks"
      :types="componentProject.types"
      presentation="board"
      @select="show"
      @changed="load"
    />
    <TaskList
      v-else-if="componentKind === 'gantt' && componentProject"
      :key="tab"
      :context-key="tab === componentKind ? undefined : tab"
      :project="componentProject"
      :tasks="componentProject.tasks"
      :types="componentProject.types"
      presentation="gantt"
      @select="show"
    />
    <template v-else-if="componentKind === 'overview' && componentProject"
      ><ProjectOverview
        :project="componentProject" :component-id="tab" :activity="activity"
        @edit="tab = 'settings'" @select="show" @changed="load" @layout-saved="overviewLayoutSaved"
    /></template>
    <ProjectMilestones v-else-if="componentKind==='milestones' && componentProject" :project="componentProject" @select="show" @changed="load"/>
    <ProjectAttachments v-else-if="componentKind==='attachments'" :project="project" :component-id="tab" @select="show" />
    <ProjectCalendar
      v-else-if="componentKind === 'calendar' && componentProject"
      :key="tab"
      :project="componentProject"
      @select="show"
    />
    <ProjectActivity
      v-else-if="tab === 'activity'"
      :project="project"
      :activity="activity"
    />
    <ProjectIterations :key="tab" :component-id="tab"
      v-else-if="componentKind === 'iterations' && componentProject"
      :project="componentProject"
      @saved="load"
      @select="show"
    />
    <el-empty
      v-if="tab === 'empty'"
      description="此项目暂未启用展示组件，请联系项目管理员"
    />
    <ProjectSettings
      v-else-if="tab === 'settings' && project.can_manage"
      :project="project"
      @saved="settingsSaved" @cancel="leaveSettings" @cover-saved="saved => { if(project){project.cover_id=saved.cover_id;project._version=saved._version;} }"
    /><TaskDetail
      v-model="detail"
      :task-id="taskId"
      :project="project"
      @edit="edit"
      @changed="listChanged"
    /><TaskEditor
      v-model="editor"
      :project="editing ? project : creationProject || project"
      :task="editing"
      @saved="load"
    /><el-dialog v-model="applyOpen" title="保存项目模板" width="600"
      ><el-form label-position="top"
        ><el-form-item label="模板名称" required
          ><el-input v-model="templateName" /></el-form-item
        ><el-form-item label="模板内容"
          ><el-checkbox-group v-model="templateOptions"
            ><el-checkbox value="types">任务类型</el-checkbox
            ><el-checkbox value="field_defs">扩展属性</el-checkbox
            ><el-checkbox value="tasks">任务</el-checkbox
            ><el-checkbox value="iterations">迭代</el-checkbox
            ><el-checkbox value="labels">标签方案</el-checkbox
            ><el-checkbox value="components">组件布局</el-checkbox></el-checkbox-group
          ></el-form-item
        ><el-alert
          :title="
            isAdmin()
              ? '管理员将直接创建系统模板。'
              : '申请由管理员审核，通过后发布到系统模板。'
          "
          :closable="false" /></el-form
      ><template #footer
        ><el-button @click="applyOpen = false">取消</el-button
        ><el-button type="primary" @click="apply">提交</el-button></template
      ></el-dialog
    ></template
  ><el-empty v-else description="正在加载项目" />
</template>

<style scoped>.copy-option-group{margin:var(--pms-space-4) 0}.copy-option-group h3{font-size:var(--el-font-size-base);margin:8px 0}.copy-option-group .el-form-item{margin:12px 0}.copy-option-group .el-select{width:100%}</style>
<style>
.project-archived-banner{margin-bottom:12px}
</style>
