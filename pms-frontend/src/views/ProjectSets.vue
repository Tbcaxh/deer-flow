<script setup lang="ts">
import {ref,computed,onMounted,watch} from 'vue';
import {ElMessageBox} from 'element-plus';
import {FolderOpened,Search,Plus,EditPen,Delete,Collection,List,Setting} from '@element-plus/icons-vue';
import TaskList from '../components/TaskList.vue';
import TaskDetail from '../components/TaskDetail.vue';
import {state} from '../store';
import type {Task,Project} from '../types';
import {useRouter} from 'vue-router';
import {api,run} from '../api';
import UserDisplay from '../components/UserDisplay.vue';
interface ProjectRow{id:string;name:string;owner:string;status:string;task_count:number;done_count:number;can_manage:boolean}
interface ProjectSet{id:string;name:string;description:string;owner:string;_version:number;projects:ProjectRow[];can_manage:boolean;task_count:number;done_count:number;progress:number}
const router=useRouter(),sets=ref<ProjectSet[]>([]),projects=ref<ProjectRow[]>([]),selected=ref(''),query=ref(''),editing=ref(false),saving=ref(false),editingId=ref('');
const form=ref({name:'',description:'',project_ids:[] as string[]});
const active=computed(()=>sets.value.find(x=>x.id===selected.value));
const filtered=computed(()=>sets.value.filter(x=>x.name.includes(query.value)));
const selectable=computed(()=>projects.value.filter(p=>p.can_manage||(editingId.value && sets.value.find(x=>x.id===editingId.value)?.projects.some(x=>x.id===p.id))));
const section=ref('projects'),tasks=ref<Task[]>([]),tasksLoading=ref(false);
const detailProject=ref<Project>(),detailOpen=ref(false),taskId=ref('');
let taskRequest=0;
async function loadTasks(){
  const sequence=++taskRequest;
  const ids=active.value?.projects.map(p=>p.id)||[];
  tasks.value=[];tasksLoading.value=true;
  try{await run(async()=>{
    const results=await Promise.all(ids.map(async id=>{const rows:Task[]=[];for(let offset=0;;offset+=500){const batch=await api<Task[]>('/projects/'+id+'/tasks?limit=500&offset='+offset);rows.push(...batch);if(batch.length<500)break;}return rows;}));
    if(sequence===taskRequest)tasks.value=results.flat();
  });}finally{if(sequence===taskRequest)tasksLoading.value=false;}
}
watch(selected,()=>{tasks.value=[];taskRequest++;if(section.value==='tasks')void loadTasks();});
watch(section,value=>{if(value==='tasks')void loadTasks();});
async function showTask(task:Task){await run(async()=>{detailProject.value=await api<Project>('/projects/'+task.project_id);taskId.value=task.id;detailOpen.value=true;});}
async function rename(){const item=active.value;if(!item)return;const value=await ElMessageBox.prompt('请输入项目集名称','重命名项目集',{inputValue:item.name,inputValidator:value=>!!value.trim()&&value.trim().length<=100||'请输入100字以内的名称',confirmButtonText:'保存',cancelButtonText:'取消'}).catch(()=>null);if(!value)return;await run(async()=>{await api('/project-sets/'+item.id,'PATCH',{name:value.value.trim(),description:item.description,project_ids:item.projects.map(p=>p.id),_version:item._version});await load();},'项目集已重命名');}
async function removeSet(){const item=active.value;if(!item)return;const confirmed=await ElMessageBox.confirm('删除“'+item.name+'”？仅删除项目集分组，项目和任务均保留。','删除项目集',{type:'warning',confirmButtonText:'删除项目集',cancelButtonText:'取消'}).then(()=>true).catch(()=>false);if(!confirmed)return;await run(async()=>{await api('/project-sets/'+item.id,'DELETE',{_version:item._version});await load();},'项目集已删除');}
const statusNames:Record<string,string>={normal:'正常',risk:'有风险',critical:'失控'};
async function load(){const result=await Promise.all([api<ProjectSet[]>('/project-sets'),api<ProjectRow[]>('/projects')]);sets.value=result[0];projects.value=result[1];if(!sets.value.some(x=>x.id===selected.value))selected.value=sets.value[0]?.id||'';}
onMounted(()=>run(load));
function edit(item?:ProjectSet){editingId.value=item?.id||'';form.value={name:item?.name||'',description:item?.description||'',project_ids:item?.projects.map(p=>p.id)||[]};editing.value=true;}
async function save(){if(saving.value)return;saving.value=true;await run(async()=>{if(editingId.value){const item=sets.value.find(x=>x.id===editingId.value)!;await api('/project-sets/'+item.id,'PATCH',{...form.value,_version:item._version});}else{const item=await api<{id:string}>('/project-sets','POST',form.value);selected.value=item.id;}editing.value=false;await load();},'项目集已保存');saving.value=false;}
</script>
<template>
  <div class="section-head"><div><h1>项目集</h1><p class="hint">集中查看项目归属和进展，汇总当前有权查看的项目及任务。</p></div><el-button type="primary" :icon="Plus" @click="edit()">创建项目集</el-button></div>
  <div class="portfolio-layout">
    <aside class="portfolio-nav"><el-input v-model="query" :prefix-icon="Search" placeholder="搜索项目集" clearable/><el-empty v-if="!filtered.length" description="暂无项目集" :image-size="48"/><button v-for="item in filtered" :key="item.id" class="portfolio-item" :class="{active:selected===item.id}" @click="selected=item.id"><span class="portfolio-name"><el-icon><Collection/></el-icon>{{item.name}}</span><small>{{item.projects.length}} 个项目 · {{item.progress}}%</small></button></aside>
    <main v-if="active" class="portfolio-main">
      <div class="section-head"><div><h2>{{active.name}}</h2><p class="hint">{{active.description||'暂无说明'}}</p><span class="portfolio-owner">创建人 <UserDisplay :user-id="active.owner"/></span></div><div v-if="active.can_manage" class="portfolio-actions"><el-button size="small" :icon="Setting" @click="edit(active)">管理项目</el-button><el-button size="small" :icon="EditPen" @click="rename">重命名</el-button><el-button size="small" :icon="Delete" @click="removeSet">删除</el-button></div></div>
      <el-tabs v-model="section"><el-tab-pane name="projects"><template #label><el-icon><FolderOpened/></el-icon> 项目概况</template></el-tab-pane><el-tab-pane name="tasks"><template #label><el-icon><List/></el-icon> 任务查询</template></el-tab-pane></el-tabs>
      <template v-if="section==='projects'"><div class="portfolio-stats"><div><span>项目数量</span><strong>{{active.projects.length}}</strong></div><div><span>任务数量</span><strong>{{active.task_count}}</strong></div><div><span>已完成任务</span><strong>{{active.done_count}}</strong></div><div><span>整体进度</span><strong>{{active.progress}}%</strong></div></div>
      <div class="portfolio-status"><span v-for="(label,status) in statusNames" :key="status">{{label}} {{active.projects.filter(p=>p.status===status).length}}</span></div>
      <el-table :data="active.projects" empty-text="暂未加入项目"><el-table-column label="项目名称" min-width="220"><template #default="{row}"><el-button link type="primary" @click="router.push('/project/'+row.id)">{{row.name}}</el-button></template></el-table-column><el-table-column label="负责人" min-width="130"><template #default="{row}"><UserDisplay :user-id="row.owner"/></template></el-table-column><el-table-column label="状态" width="90"><template #default="{row}">{{statusNames[row.status]||row.status}}</template></el-table-column><el-table-column label="任务" width="110"><template #default="{row}">{{row.done_count}} / {{row.task_count}}</template></el-table-column><el-table-column label="进度" min-width="150"><template #default="{row}"><el-progress :percentage="row.task_count?Math.round(row.done_count/row.task_count*100):0" :stroke-width="6"/></template></el-table-column></el-table>
      </template>
      <section v-else class="portfolio-tasks"><div class="portfolio-task-filters"><el-button :icon="Search" :loading="tasksLoading" @click="loadTasks">刷新任务</el-button></div><p v-if="tasksLoading" class="hint">正在查询任务…</p><TaskList v-if="!tasksLoading" :key="active.id" :tasks="tasks" :project-options="active.projects" :types="state.types" :context-key="'set:'+active.id" @select="showTask" @changed="loadTasks"/></section>
    </main><el-empty v-else class="portfolio-main" description="创建项目集，集中管理多个项目"/>
  </div>
  <TaskDetail v-if="detailProject" v-model="detailOpen" :task-id="taskId" :project="detailProject" @changed="loadTasks"/>
  <el-dialog v-model="editing" :title="editingId?'管理项目集':'创建项目集'" width="min(560px,92vw)"><el-form label-position="top"><el-form-item label="项目集名称" required><el-input v-model="form.name" maxlength="100"/></el-form-item><el-form-item label="说明"><el-input v-model="form.description" type="textarea" :rows="2" maxlength="4000"/></el-form-item><el-form-item label="归属项目"><el-select v-model="form.project_ids" multiple filterable placeholder="选择项目" style="width:100%"><el-option v-for="p in selectable" :key="p.id" :label="p.name" :value="p.id"/></el-select><p class="hint">可添加你管理的项目；移出项目集只改变分组。</p></el-form-item></el-form><template #footer><el-button @click="editing=false">取消</el-button><el-button type="primary" :disabled="!form.name.trim()" :loading="saving" @click="save">保存</el-button></template></el-dialog>
</template>
<style scoped>
.portfolio-name,.portfolio-actions,.portfolio-task-filters{display:flex;align-items:center;gap:8px}.portfolio-task-filters{margin:4px 0 16px}.portfolio-actions{flex-wrap:wrap}.portfolio-tasks{min-width:0}.portfolio-layout{display:grid;grid-template-columns:248px minmax(0,1fr);gap:16px;align-items:start}.portfolio-nav,.portfolio-main{background:var(--pms-surface);border:1px solid var(--pms-tone-35);border-radius:12px;padding:14px;min-width:0;box-shadow:var(--pms-shadow-xs)}.portfolio-item{width:100%;display:flex;flex-direction:column;text-align:left;gap:4px;padding:9px 10px;margin-top:4px;background:transparent;border:0;border-radius:8px;color:var(--el-text-color-primary);font:inherit;cursor:pointer;transition:background-color .15s ease}.portfolio-item small{color:var(--pms-tone-11);font-size:11px}.portfolio-item:hover{background:var(--pms-tone-14)}.portfolio-item.active{background:var(--pms-tone-8);color:var(--el-color-primary);box-shadow:inset 3px 0 var(--el-color-primary)}.portfolio-name{font-size:13px;font-weight:500}.portfolio-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:16px 0}.portfolio-stats>div{padding:14px 16px;background:var(--pms-surface);border:1px solid var(--pms-tone-35);border-radius:10px;box-shadow:var(--pms-shadow-xs);display:flex;flex-direction:column;gap:6px}.portfolio-stats span,.portfolio-owner{font-size:12px;color:var(--pms-tone-11)}.portfolio-stats strong{font-size:22px;font-weight:650;letter-spacing:-.02em}.portfolio-owner{display:flex;align-items:center;gap:8px}.portfolio-status{display:flex;gap:18px;font-size:12px;color:var(--pms-tone-11);margin:0 0 12px}.portfolio-main h2{margin:0;font-size:17px;font-weight:600;letter-spacing:-.01em}@media(max-width:800px){.portfolio-task-filters{margin:4px 0 16px}.portfolio-actions{flex-wrap:wrap}.portfolio-layout{grid-template-columns:1fr}.portfolio-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
