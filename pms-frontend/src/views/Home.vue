<script setup lang="ts">
import {openNotification,notificationTarget} from "../utils/notificationNavigation";
import {deadlineTone,deadlineLabel,useDeadlineClock} from "../utils/deadlines";
const deadlineClock=useDeadlineClock();
import {FolderOpened,Warning,Clock,Check,Refresh,ArrowRight,Grid,List,Plus} from "@element-plus/icons-vue";
import {taskStateColor} from "../utils/labels";
import UserDisplay from "../components/UserDisplay.vue";
import UserSelect from "../components/UserSelect.vue";
import type { FormInstance } from "element-plus";
import { computed, ref, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api, run } from "../api";
import { state, refresh, userName, formatDate, taskDone } from "../store";
import type { Project, Task } from "../types";
import TaskList from "../components/TaskList.vue";
import TaskDetail from "../components/TaskDetail.vue";
import TaskEditor from "../components/TaskEditor.vue";
const projectLayoutKey=computed(()=>'pms-project-layout:'+state.me?.id);
const projectLayout=ref(localStorage.getItem('pms-project-layout:'+state.me?.id)==='table'?'table':'cards');
watch(projectLayout,value=>localStorage.setItem(projectLayoutKey.value,value));
const validatedForm = ref<FormInstance>();
const route = useRoute(),
  router = useRouter(),
  query = ref(""),
  open = ref(false),
  busy = ref(false),
  tasks = ref<Task[]>([]),
  selected = ref<Project>(),
  taskId = ref(""),
  detailOpen = ref(false),
  editOpen = ref(false),
  editing = ref<Task>(),
  myView = ref("open");
const myTaskScopeLabel=computed(()=>route.path==='/mytasks'&&route.query.scope!=='all'
  ? ({open:'我的待办',done:'我的已完成'} as Record<string,string>)[String(route.query.status||'')]||'' : '');
const visibleTasks = computed(() =>
  tasks.value.filter((t) => {
    const me = state.me?.id;
    if(route.query.scope==='all')return myView.value==='done'?taskDone(t,state.types):!taskDone(t,state.types);
    const mine=t.owner===me || t.created_by===me || t.participants.includes(me || "");
    return mine&&(route.path!=='/mytasks'||!route.query.status||(myView.value==='done'?taskDone(t,state.types):!taskDone(t,state.types)));
  }),
);
const deskTab=ref('todo'),projectScope=ref('all');
const deskRows=computed(()=>deskTab.value==='overdue'?overdue.value:deskTab.value==='upcoming'?upcoming.value:deskTab.value==='done'?visibleTasks.value.filter(t=>taskDone(t,state.types)):myOpen.value);
const deskProjects=computed(()=>projectScope.value==='owned'?state.projects.filter(p=>p.owner===state.me?.id):state.projects);
const recentNotices=computed(()=>[...state.notices].sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,4));
function taskStatus(t:Task){return state.types.find(x=>x.id===t.type_id)?.states.find(s=>s.id===t.status);}
function projectName(id:string){return state.projects.find(p=>p.id===id)?.name||'项目';}
function dueTone(t:Task){return deadlineTone(t,taskDone(t,state.types),deadlineClock.value);}
const form = ref({
  name: "",
  description: "",
  owner: state.me?.id || "",
  start: "",
  end: "",
  status: "normal",
});
const projects = computed(() =>
  state.projects.filter((p) => p.name.includes(query.value)
    && (route.query.risk!=='1' || p.status!=='normal')
    && ((route.query.archived==='1') === !!p.archived_at)),
);
const myOpen=computed(()=>visibleTasks.value.filter(t=>!taskDone(t,state.types)));
const overdue=computed(()=>myOpen.value.filter(t=>t.due&&new Date(t.due).getTime()<Date.now()).sort((a,b)=>(a.due||'').localeCompare(b.due||'')));
const upcoming=computed(()=>myOpen.value.filter(t=>t.due&&new Date(t.due).getTime()>=Date.now()&&new Date(t.due).getTime()<=Date.now()+7*86400000).sort((a,b)=>(a.due||'').localeCompare(b.due||'')));
const agenda=computed(()=>myOpen.value.filter(t=>!t.due||new Date(t.due).getTime()>Date.now()+7*86400000));
const stats = computed(() => [
  state.projects.length,
  state.projects.filter((p) => p.status !== "normal").length,
  myOpen.value.length,
  visibleTasks.value.filter(t=>taskDone(t,state.types)).length,
]);
const activeLoads=ref(0);
const manualRefreshing=ref(false);
const loading=computed(()=>activeLoads.value>0||manualRefreshing.value);
async function refreshHome(){
  if(loading.value)return;
  manualRefreshing.value=true;
  const started=performance.now();
  try{await load();}
  finally{
    // Keep fast responses perceptible without delaying the refreshed data.
    const remaining=600-(performance.now()-started);
    if(remaining>0)await new Promise(resolve=>window.setTimeout(resolve,remaining));
    manualRefreshing.value=false;
  }
}
// 我的任务列表行内/详情字段编辑：本地合并最新任务数据，避免整页重载导致列表闪现（13693）。
async function myTasksChanged(updated?: Task) {
  if (updated) {
    const target = tasks.value.find((t) => t.id === updated.id);
    if (target) { Object.assign(target, updated); return; }
  }
  await load();
}
async function load() {
  activeLoads.value++;
  try{await run(async () => {
    await refresh();
    if (["/mytasks","/home"].includes(route.path)) {
      const collected:Task[]=[];
      for(let offset=0;;offset+=500){const batch=await api<Task[]>("/workspace-tasks?scope="+(route.path==='/home'?'mine':'visible')+"&limit=500&offset="+offset);collected.push(...batch);if(batch.length<500)break;}
      tasks.value=collected;
    }
  });}finally{activeLoads.value--;}
}
watch(()=>route.query,()=>{if(typeof route.query.status==='string')myView.value=route.query.status},{immediate:true});
function openStat(index:number){void router.push(index<2?(index===1?'/projects?risk=1':'/projects'):'/mytasks?status='+(index===2?'open':'done'));}
onMounted(load);
watch(() => [route.path,route.query.scope], load);
async function create() {
  if (!(await validatedForm.value?.validate().catch(() => false))) return;
  busy.value = true;
  await run(async () => {
    const p = await api<Project>("/projects", "POST", form.value);
    open.value = false;
    await refresh();
    await router.push("/project/" + p.id);
  }, "项目已创建");
  busy.value = false;
}
async function show(t: Task) {
  await run(async () => {
    selected.value = await api<Project>("/projects/" + t.project_id);
    taskId.value = t.id;
    detailOpen.value = true;
  });
}
function edit(t: Task) {
  editing.value = t;
  detailOpen.value = false;
  editOpen.value = true;
}
const names = { normal: "正常", risk: "有风险", critical: "失控" };
const pageTitle = computed(() => {
  if (route.path === "/mytasks")
    return route.query.scope === "all" ? "任务查询" : "我的任务";
  if (route.path === "/projects")
    return route.query.risk === "1" ? "风险项目" : "全部项目";
  return `${state.me?.name}的工作台`;
});
const pageSubtitle = computed(() => {
  if (route.path === "/home") return "关注待办与项目进展，让今天的工作更清晰。";
  if (route.path === "/projects")
    return route.query.risk === "1"
      ? "仅显示存在风险或已失控的项目，请优先跟进。"
      : "浏览全部项目，掌握进度、风险与交付节点。";
  return route.query.scope === "all"
    ? "在全公司范围内检索任务，快速定位负责人与状态。"
    : "集中处理你负责、参与和创建的任务。";
});
</script>
<template>
  <div class="heading">
    <div>
      <div class="eyebrow">项目工作空间</div>
      <h1>
        {{ pageTitle }}<span v-if="myTaskScopeLabel" class="my-task-scope-label"> / {{myTaskScopeLabel}}</span>
      </h1>
      <span class="muted">{{ pageSubtitle }}</span>
    </div>
    <div class="toolbar"><el-button v-if="route.path==='/home'" :icon="Refresh" :loading="loading" :loading-icon="Refresh" :aria-busy="loading" @click="refreshHome">{{loading?'刷新中…':'刷新'}}</el-button><el-button
      type="primary"
      @click="
        form.owner = state.me?.id || '';
        open = true;
      "
      ><el-icon><Plus /></el-icon>创建项目</el-button></div>
  </div>
  <template v-if="route.path === '/home'">
    <div class="desk-stats-container"><div class="desk-stats"><button v-for="(metric,i) in [{label:'可访问项目',icon:FolderOpened,tone:'primary'},{label:'风险项目',icon:Warning,tone:'warning'},{label:'我的待办',icon:Clock,tone:'primary'},{label:'我的已完成',icon:Check,tone:'success'}]" :key="metric.label" type="button" class="desk-metric" @click="openStat(i)"><span class="desk-metric-icon" :class="metric.tone"><el-icon><component :is="metric.icon"/></el-icon></span><span class="desk-metric-copy"><span>{{metric.label}}</span><strong>{{stats[i]}}</strong></span><el-icon class="metric-chevron"><ArrowRight/></el-icon></button></div></div>
    <div class="desk-main-grid">
      <section class="panel desk-task-panel"><div class="desk-card-heading"><div><h2>我的任务</h2><span class="hint">{{myOpen.length}} 项待办，{{overdue.length}} 项已逾期</span></div><RouterLink to="/mytasks">查看全部<el-icon><ArrowRight/></el-icon></RouterLink></div>
        <el-tabs v-model="deskTab" class="desk-tabs"><el-tab-pane :label="'待处理 '+myOpen.length" name="todo"/><el-tab-pane :label="'已逾期 '+overdue.length" name="overdue"/><el-tab-pane :label="'七天内到期 '+upcoming.length" name="upcoming"/><el-tab-pane label="已完成" name="done"/></el-tabs>
        <el-table :data="deskRows" height="352" class="desk-table" @row-click="show"><el-table-column label="任务" min-width="210"><template #default="{row}"><el-button link class="desk-task-title" @click.stop="show(row as Task)">{{row.title}}</el-button><span class="desk-task-kind">{{state.types.find(t=>t.id===row.type_id)?.name}}</span></template></el-table-column><el-table-column label="状态" width="88"><template #default="{row}"><el-tag size="small" effect="light" :style="{color:taskStateColor(taskStatus(row as Task)),borderColor:'transparent',backgroundColor:'color-mix(in srgb,'+taskStateColor(taskStatus(row as Task))+' 10%,transparent)'}">{{taskStatus(row as Task)?.name||'未设置'}}</el-tag></template></el-table-column><el-table-column label="截止时间" width="112"><template #default="{row}"><span :class="dueTone(row as Task)" :title="deadlineLabel(dueTone(row as Task))">{{row.due?formatDate(row.due).slice(0,10):'未排期'}}</span></template></el-table-column><el-table-column label="所属项目" min-width="130" show-overflow-tooltip><template #default="{row}">{{projectName(row.project_id)}}</template></el-table-column><template #empty><el-empty :image-size="54" description="当前分类下暂无任务"/></template></el-table>
      </section>
      <section class="panel desk-project-panel"><div class="desk-card-heading"><div><h2>我的项目</h2><span class="hint">项目状态与任务完成进展</span></div><RouterLink to="/projects">全部项目<el-icon><ArrowRight/></el-icon></RouterLink></div><el-tabs v-model="projectScope" class="desk-tabs"><el-tab-pane label="可访问的项目" name="all"/><el-tab-pane label="我负责的项目" name="owned"/></el-tabs><div class="desk-project-list"><RouterLink v-for="p in deskProjects" :key="p.id" :to="'/project/'+p.id" class="desk-project-row"><div class="desk-project-title"><img v-if="p.cover_id" class="desk-project-cover" :src="'/api/projects/'+p.id+'/cover?v='+p.cover_id" :alt="p.name+'封面'"/><el-icon v-else class="desk-project-cover-placeholder"><FolderOpened/></el-icon><strong>{{p.name}}</strong><UserDisplay :user-id="p.owner" :size="20"/><el-tag size="small" :type="p.status==='normal'?'success':p.status==='risk'?'warning':'danger'">{{names[p.status]}}</el-tag></div><div class="desk-project-meta"><span>{{p.done_count||0}} / {{p.task_count||0}} 项已完成</span></div><el-progress :percentage="p.task_count?Math.round((p.done_count||0)/p.task_count*100):0" :stroke-width="4" :show-text="false"/></RouterLink><el-empty v-if="!deskProjects.length" :image-size="54" description="暂无项目"/></div></section>
    </div>
    <section class="panel desk-notices"><div class="desk-card-heading"><h2>最近通知</h2><RouterLink to="/notifications">通知中心<el-icon><ArrowRight/></el-icon></RouterLink></div><div class="desk-notice-grid"><RouterLink v-for="notice in recentNotices" :key="notice.id" :to="notificationTarget(notice)" @click.capture.prevent="run(()=>openNotification(notice,router))" class="desk-notice"><span class="desk-notice-dot" :class="{unread:!notice.read}"/><span class="desk-notice-copy"><strong>{{notice.title}}</strong><small>{{formatDate(notice.created_at)}}</small></span></RouterLink><p v-if="!recentNotices.length" class="hint">暂无通知</p></div></section>
  </template>
    <template v-if="route.path==='/projects'">
    <div class="section-head">
      <span class="directory-count">共 <b>{{ projects.length }}</b> {{ route.query.archived === '1' ? '个归档项目' : route.query.risk === '1' ? '个风险项目' : '个项目' }}</span>
      <div class="project-directory-tools"><el-button :type="route.query.archived==='1'?'primary':'default'" :plain="route.query.archived!=='1'" :aria-label="route.query.archived==='1'?'显示全部项目':'查看归档项目'" @click="void router.push(route.query.archived==='1'?'/projects':'/projects?archived=1')">{{ route.query.archived==='1'?'返回全部项目':'归档项目' }}</el-button><el-radio-group v-model="projectLayout" aria-label="项目显示布局"><el-radio-button value="cards"><el-icon><Grid/></el-icon> 卡片</el-radio-button><el-radio-button value="table"><el-icon><List/></el-icon> 表格</el-radio-button></el-radio-group><el-input
        v-model="query"
        placeholder="搜索项目名称…"
        clearable
        style="width: 230px"
      /></div>
    </div>
    <div v-if="projectLayout==='cards'" class="cards project-cards">
      <article v-for="p in projects" :key="p.id" class="card project-card project-card-clickable" role="link" tabindex="0" :aria-label="'进入项目：'+p.name" @click="router.push('/project/'+p.id)" @keydown.enter="router.push('/project/'+p.id)">
        <div class="project-card-heading">
          <RouterLink class="project-card-cover" :to="'/project/'+p.id" :aria-label="'进入项目：'+p.name">
            <img v-if="p.cover_id" class="project-cover" :src="'/api/projects/'+p.id+'/cover?v='+p.cover_id" :alt="p.name+'封面'" loading="lazy"/>
            <el-icon v-else class="project-cover-placeholder"><FolderOpened/></el-icon>
          </RouterLink>
          <RouterLink class="project-card-name" :to="'/project/'+p.id"><h3>{{p.name}}</h3></RouterLink>
          <el-tag size="small" :type="p.status==='normal'?'success':p.status==='risk'?'warning':'danger'">{{names[p.status]}}</el-tag>
        </div>
        <p class="project-card-description" :title="p.description">{{p.description||'暂无项目描述'}}</p>
        <div class="project-card-progress"><span>任务进度</span><span>{{p.done_count||0}} / {{p.task_count||0}}<span class="project-card-percentage">{{p.task_count?Math.round(p.done_count/p.task_count*100):0}}%</span></span></div>
        <el-progress :percentage="p.task_count?Math.round(p.done_count/p.task_count*100):0" :show-text="false" :stroke-width="4"/>
        <div class="project-card-meta"><UserDisplay :user-id="p.owner" :size="20"/><span>{{p.end?p.end.slice(0,10)+' 截止':'未设置截止日期'}}</span></div>
      </article>
    </div>
    <el-table v-else :data="projects" class="project-directory-table" @row-click="p=>router.push('/project/'+p.id)">
      <el-table-column label="项目名称" min-width="260"><template #default="{row}"><div class="project-table-name"><img v-if="row.cover_id" :src="'/api/projects/'+row.id+'/cover?v='+row.cover_id" :alt="row.name+'封面'"/><el-icon v-else><FolderOpened/></el-icon><RouterLink :to="'/project/'+row.id">{{row.name}}</RouterLink></div></template></el-table-column>
      <el-table-column label="负责人" width="140"><template #default="{row}"><UserDisplay :user-id="row.owner" :size="24"/></template></el-table-column>
      <el-table-column label="状态" width="100"><template #default="{row}"><el-tag size="small" :type="row.status==='normal'?'success':row.status==='risk'?'warning':'danger'">{{names[row.status as keyof typeof names]}}</el-tag><el-tag v-if="row.archived_at" size="small" type="info">已归档</el-tag></template></el-table-column>
      <el-table-column label="任务进度" min-width="180"><template #default="{row}"><el-progress :percentage="row.task_count?Math.round(row.done_count/row.task_count*100):0" :stroke-width="4"/><span class="hint">{{row.done_count}} / {{row.task_count}} 项已完成</span></template></el-table-column>
      <el-table-column label="截止日期" width="140"><template #default="{row}">{{row.end?formatDate(row.end).slice(0,10):'未设置'}}</template></el-table-column>
    </el-table>
    <el-empty
      v-if="!projects.length"
      description="创建你的第一个项目，也可以从模板开始。" /></template
  ><template v-if="route.path==='/mytasks'"
    ><TaskList
      :key="String(route.query.scope || 'mine') + String(route.query.status || 'all')"
      :context-key="route.query.scope==='all'?'workspace-'+myView:'mytasks'"
      :context-tasks="tasks"
      :tasks="visibleTasks"
      :types="state.types"
      @changed="myTasksChanged"
      @select="show" /></template
  ><el-dialog v-model="open" title="创建新项目" width="700"
    ><el-form
      ref="validatedForm"
      :model="form"
      :rules="{
        name: [
          {
            required: true,
            whitespace: true,
            message: '请填写项目名称',
            trigger: 'blur',
          },
        ],
        owner: [{ required: true, message: '请选择负责人', trigger: 'change' }],
      }"
      label-position="top"
      ><el-form-item label="项目名称" prop="name" required
        ><el-input v-model="form.name" maxlength="240" show-word-limit
      /></el-form-item>
      <div class="form-grid">
        <el-form-item label="负责人" prop="owner" required
          ><UserSelect v-model="form.owner" aria-label="项目负责人"/></el-form-item
        ><el-form-item label="项目状态" required
          ><el-select v-model="form.status"
            ><el-option
              v-for="(name, key) in names"
              :key="key"
              :label="name"
              :value="key" /></el-select></el-form-item
        ><el-form-item label="开始日期"
          ><el-date-picker
            v-model="form.start"
            value-format="YYYY-MM-DD" /></el-form-item
        ><el-form-item label="结束日期"
          ><el-date-picker v-model="form.end" value-format="YYYY-MM-DD"
        /></el-form-item>
      </div>
      <el-form-item label="项目描述"
        ><el-input
          v-model="form.description"
          type="textarea"
          :rows="4" /></el-form-item></el-form
    ><template #footer
      ><el-button @click="open = false">取消</el-button
      ><el-button type="primary" :loading="busy" @click="create"
        >创建项目</el-button
      ></template
    ></el-dialog
  ><template v-if="selected"
    ><TaskDetail
      v-model="detailOpen"
      :task-id="taskId"
      :project="selected"
      @edit="edit" @changed="myTasksChanged" /><TaskEditor
      v-model="editOpen"
      :project="selected"
      :task="editing"
      @saved="load"
  /></template>
</template>

<style scoped>
.my-task-scope-label{color:var(--el-color-primary)}
.project-settings-action{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;height:28px;padding:0 10px;border:1px solid var(--pms-border);border-radius:var(--pms-radius-sm);background:var(--pms-surface);color:var(--pms-text-secondary);font-size:12px;line-height:20px;white-space:nowrap;text-decoration:none;}
.project-settings-action:hover{border-color:color-mix(in srgb,var(--pms-primary) 45%,var(--pms-border));background:var(--pms-surface-selected);color:var(--pms-primary);}
.project-settings-action:focus-visible{outline:2px solid var(--pms-primary);outline-offset:2px;}
.project-settings-action:active{border-color:var(--pms-primary);background:var(--pms-surface-selected);color:var(--pms-primary);}

.project-directory-tools{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.directory-count{display:inline-flex;align-items:center;gap:4px;font-size:13px;color:var(--pms-text-secondary)}
.directory-count b{font-weight:600;color:var(--pms-text);font-variant-numeric:tabular-nums}

/* 项目目录页：标题区与工具条 */
.heading:has(+ .section-head){margin-bottom:18px}
.section-head{align-items:center;min-height:36px;margin-bottom:0;padding-bottom:14px;border-bottom:1px solid var(--pms-border-subtle)}
.project-directory-tools :deep(.el-radio-group){gap:2px;padding:2px;background:var(--pms-surface-muted);border:1px solid var(--pms-border-subtle);border-radius:var(--pms-radius-md)}
.project-directory-tools :deep(.el-radio-button__inner){display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 11px;border:0!important;border-radius:var(--pms-radius-sm)!important;background:transparent;box-shadow:none!important;font-size:12px;color:var(--pms-text-secondary)}
.project-directory-tools :deep(.el-radio-button__inner:hover){color:var(--pms-text)}
.project-directory-tools :deep(.el-radio-button__original-radio:checked+.el-radio-button__inner),
.project-directory-tools :deep(.el-radio-button__inner.is-active){background:var(--pms-surface);color:var(--pms-primary);font-weight:600;box-shadow:var(--pms-shadow-xs)!important}
.project-directory-tools>.el-input{flex:0 1 230px}
.project-directory-tools :deep(.el-input__wrapper){min-height:32px;border-radius:var(--pms-radius-sm)}

.project-table-name{display:flex;gap:10px;align-items:center;min-width:0}
.project-table-name img,.project-table-name>.el-icon{width:34px;height:34px;flex:none;padding:6px;object-fit:contain;border-radius:var(--pms-radius-md);background:var(--pms-surface-selected);color:var(--pms-primary);box-sizing:border-box}
.project-table-name a{font-weight:500;color:var(--pms-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.project-table-name a:hover{color:var(--pms-primary)}
.project-directory-table{margin-top:16px;border:1px solid var(--pms-border);border-radius:var(--pms-radius-lg);overflow:hidden;box-shadow:var(--pms-shadow-xs)}
.project-directory-table :deep(.el-table__row){cursor:pointer}
.project-directory-table :deep(.el-table__cell:last-child .cell){padding-right:10px}
.project-directory-table :deep(.el-progress){max-width:220px}
.project-directory-table .hint{display:block;margin-top:2px;font-size:11px;color:var(--pms-text-tertiary)}

/* 项目卡片 */
.project-cards{grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:16px;align-items:stretch;margin-top:16px}
.project-card{position:relative;display:flex;flex-direction:column;height:100%;padding:18px;min-width:0;border-radius:var(--pms-radius-lg);box-shadow:var(--pms-shadow-xs);transition:border-color var(--pms-transition-fast),box-shadow var(--pms-transition-fast),transform var(--pms-transition-fast)}
.project-card:hover{border-color:color-mix(in srgb,var(--pms-primary) 36%,var(--pms-border));box-shadow:var(--pms-shadow-sm);transform:translateY(-1px)}
.project-card-heading{display:flex;gap:12px;align-items:center;min-height:44px}
.project-card-cover{flex:none;width:44px;height:44px;border-radius:var(--pms-radius-md);overflow:hidden}
.project-cover,.project-cover-placeholder{width:44px;height:44px;margin:0;display:block;object-fit:cover;border-radius:var(--pms-radius-md);background:var(--pms-surface-selected)}
.project-cover-placeholder{display:grid;place-items:center;color:var(--pms-primary);font-size:20px}
.project-card-name{min-width:0;flex:1}
.project-card-name h3{font-size:14px;line-height:21px;font-weight:600;letter-spacing:-.01em;margin:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.project-card-name:hover h3{color:var(--pms-primary)}
.project-card-heading>.el-tag{flex:none;align-self:flex-start;margin-top:1px}
.project-card .project-card-description{color:var(--pms-text-secondary);font-size:12.5px;line-height:19px;min-height:38px;margin:14px 0 16px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.project-card-progress,.project-card-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;line-height:20px;color:var(--pms-text-secondary)}
.project-card-progress>span:last-child{font-variant-numeric:tabular-nums;color:var(--pms-text-secondary)}
.project-card-percentage{display:inline-flex;align-items:center;height:19px;margin-left:8px;padding:0 7px;border-radius:999px;background:var(--pms-surface-selected);color:var(--pms-primary);font-size:11px;font-weight:600;font-variant-numeric:tabular-nums}
.project-card>.el-progress{margin:9px 0 14px}
.project-card :deep(.el-progress-bar__outer){height:4px!important;border-radius:999px}
.project-card-meta{padding-top:1px}
.project-card-meta :deep(.user-display){font-size:12px;line-height:20px;color:var(--pms-text-secondary)}
.project-card-meta>span:last-child{font-variant-numeric:tabular-nums}
.project-card-meta{flex:none}
.project-card-clickable{cursor:pointer}
.project-card-clickable:hover{border-color:var(--el-color-primary-light-5);box-shadow:var(--pms-shadow-xs)}
.project-card-clickable:focus-visible{outline:2px solid var(--el-color-primary);outline-offset:2px}
.project-cards+.el-empty,.project-directory-table+.el-empty{margin-top:24px}
.desk-stats-container{container-type:inline-size}
.desk-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-bottom:16px}
.desk-metric{display:flex;align-items:center;gap:12px;padding:16px;background:var(--el-bg-color);border:1px solid var(--el-border-color-light);border-radius:6px;text-align:left;cursor:pointer;color:var(--el-text-color-primary)}
.desk-metric:hover{border-color:var(--el-color-primary-light-5)}
.desk-metric-icon{width:36px;height:36px;display:grid;place-items:center;flex:none;border-radius:6px;color:var(--el-color-primary);background:var(--el-color-primary-light-9);font-size:18px}
.desk-metric-icon.warning{color:var(--el-color-warning);background:var(--el-color-warning-light-9)}
.desk-metric-icon.success{color:var(--el-color-success);background:var(--el-color-success-light-9)}
.desk-metric-copy{display:flex;align-items:center;justify-content:space-between;flex:1;min-width:0;gap:16px}
.desk-metric-copy>span{font-size:16px;line-height:24px;font-weight:500;color:var(--el-text-color-primary)}
.desk-metric-copy strong{flex:none;font-size:24px;line-height:28px;font-weight:500;font-variant-numeric:tabular-nums}
.metric-chevron{margin-left:auto;color:var(--el-text-color-placeholder)}
.desk-main-grid{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:16px;margin-bottom:16px}
.desk-main-grid>.panel{min-width:0;padding:16px;margin:0}
.desk-card-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}
.desk-card-heading h2{font-size:16px;line-height:24px;font-weight:600;margin:0 0 4px}
.desk-card-heading .hint{font-size:12px}
.desk-card-heading>a{font-size:13px;color:var(--el-color-primary);display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.desk-tabs :deep(.el-tabs__header){margin-bottom:8px}
.desk-tabs :deep(.el-tabs__item){font-size:13px;padding:0 12px;font-weight:400}
.desk-table :deep(.el-table__row){cursor:pointer}
.desk-table :deep(.el-table__cell){padding:8px 0;font-size:13px}
.desk-task-title{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;display:block;line-height:20px;height:auto;color:var(--el-text-color-primary);font-weight:400;font-size:13px}
.desk-task-kind{display:block;font-size:12px;color:var(--el-text-color-secondary);line-height:18px;margin-top:4px}
.desk-project-list{height:352px;overflow:auto;padding-right:4px}
.desk-project-row{display:block;padding:12px 0;border-bottom:1px solid var(--el-border-color-extra-light);color:var(--el-text-color-primary)}
.desk-project-row:first-child{padding-top:4px}
.desk-project-row:hover strong{color:var(--el-color-primary)}
.desk-project-title{display:flex;gap:8px;align-items:center}
.desk-project-cover,.desk-project-title>.desk-project-cover-placeholder{width:32px;height:32px;flex:none;border-radius:4px;background:var(--el-fill-color-light)}
.desk-project-cover{object-fit:contain}
.desk-project-title>.desk-project-cover-placeholder{display:grid;place-items:center;color:var(--el-color-primary);font-size:18px}
.desk-project-title strong{font-size:13px;font-weight:400;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.desk-project-title>.el-tag{margin-left:auto;flex:none}
.desk-project-title :deep(.user-display){font-size:12px;flex:none;min-width:0;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.desk-project-meta{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin:8px 0;color:var(--el-text-color-secondary);font-size:12px}
.desk-project-meta :deep(.user-display){font-size:12px}
.desk-notices{padding:16px;margin:0}
.desk-notice-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:24px}
.desk-notice{display:flex;align-items:flex-start;gap:8px;padding:12px 0;border-top:1px solid var(--el-border-color-extra-light);color:var(--el-text-color-primary);min-width:0}
.desk-notice-copy{display:flex;flex-direction:column;gap:4px;min-width:0}
.desk-notice-copy strong{font-size:13px;line-height:20px;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.desk-notice-copy small{font-size:12px;color:var(--el-text-color-secondary)}
.desk-notice-dot{width:6px;height:6px;border-radius:50%;background:var(--el-border-color);margin-top:7px;flex:none}
.desk-notice-dot.unread{background:var(--el-color-primary)}
@media(max-width:1150px){.desk-main-grid{grid-template-columns:minmax(0,1fr)}.desk-project-list{height:auto;max-height:330px}}
@container(max-width:1000px){.desk-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container(max-width:500px){.desk-stats{grid-template-columns:minmax(0,1fr);gap:8px}}
@media(max-width:1000px){.desk-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:500px){.desk-stats{grid-template-columns:minmax(0,1fr);gap:8px}}
@media(max-width:700px){.desk-metric{padding:12px;gap:8px}.desk-notice-grid{grid-template-columns:minmax(0,1fr)}.desk-project-meta{flex-wrap:wrap}.desk-main-grid>.panel{padding:12px}.project-directory-tools{width:100%;justify-content:space-between}.project-directory-tools>.el-input{flex:1;min-width:160px}.heading{flex-wrap:wrap}}
</style>
