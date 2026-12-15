<script setup lang="ts">
import UserDisplay from "./UserDisplay.vue";
import {computed,ref} from "vue";
import {api,run} from "../api";
import ProjectActivity from "./ProjectActivity.vue";

import ProjectMilestones from "./ProjectMilestones.vue";
import { Edit, Grid } from "@element-plus/icons-vue";
import type { Project } from "../types";
import FieldReadValue from "./FieldReadValue.vue";
const props=defineProps<{ project: Project; componentId?:string; activity:{id:string;title:string;actor:string;created_at:string}[] }>();
const visibleFields=computed(()=>props.project.field_defs.filter(field=>field.key!=='wt_source'));
const cardOptions=[{id:'info',name:'项目信息'},{id:'attributes',name:'项目扩展属性'},{id:'members',name:'项目成员'},{id:'milestones',name:'里程碑'},{id:'progress',name:'项目进展'}];
const cardName=(id:string)=>cardOptions.find(card=>card.id===id)?.name||'卡片';
const config=computed(()=>props.project.component_configs?.[props.componentId||'overview']);
const cards=computed(()=>{const ids=[...(config.value?.cards||['info','attributes','members','milestones','progress'])];if(!config.value?.layout_version&&ids.includes('info')&&!ids.includes('attributes'))ids.splice(ids.indexOf('info')+1,0,'attributes');return ids;});
const cardWidths=computed<Record<string,'full'|'half'>>(()=>({attributes:'half' as const,members:'half' as const,...(config.value?.card_widths||{})}));
const layoutOpen=ref(false),layoutBusy=ref(false),draftCards=ref<string[]>([]),draftWidths=ref<Record<string,'full'|'half'>>({});
function openLayout(){draftCards.value=[...cards.value];draftWidths.value={...cardWidths.value};layoutOpen.value=true;}
function moveCard(i:number,step:number){const j=i+step;if(j<0||j>=draftCards.value.length)return;[draftCards.value[i],draftCards.value[j]]=[draftCards.value[j]!,draftCards.value[i]!];}
async function saveLayout(){
 if(layoutBusy.value)return;
 layoutBusy.value=true;
 try{await run(async()=>{
  const project=props.project,id=props.componentId||'overview';
  const saved=await api<{_version:number;component_id:string;config:NonNullable<Project['component_configs']>[string]}>('/projects/'+project.id+'/overview-layout/'+encodeURIComponent(id),'PATCH',{
   _version:project._version,cards:[...draftCards.value],card_widths:{...draftWidths.value},
  });
  emit('layout-saved',{...saved,project_id:project.id});
  layoutOpen.value=false;
 },'概览布局已保存')}finally{layoutBusy.value=false}
}

const emit=defineEmits<{ (e: "edit"): void;(e:"select",task:import("../types").Task):void;(e:"changed"):void;(e:"layout-saved",saved:{project_id:string;_version:number;component_id:string;config:NonNullable<Project['component_configs']>[string]}):void }>();
const statuses: Record<string, string> = {
  normal: "正常",
  risk: "有风险",
  critical: "失控",
};
</script>
<template>
  <el-dialog v-model="layoutOpen" title="概览卡片与布局" width="620" :close-on-click-modal="!layoutBusy" :close-on-press-escape="!layoutBusy" :show-close="!layoutBusy"><p class="hint">半宽卡片在窄屏下自动整行显示。</p><el-checkbox-group v-model="draftCards" :disabled="layoutBusy"><el-checkbox v-for="option in cardOptions" :key="option.id" :value="option.id">{{option.name}}</el-checkbox></el-checkbox-group><div v-for="(id,index) in draftCards" :key="id" class="layout-card-row"><span>{{cardName(id)}}</span><el-select :disabled="layoutBusy" v-model="draftWidths[id]" placeholder="整行" :aria-label="cardName(id)+'卡片宽度'"><el-option label="整行" value="full"/><el-option label="半宽" value="half"/></el-select><el-button :disabled="layoutBusy||index===0" @click="moveCard(index,-1)" :aria-label="'上移'+cardName(id)">上移</el-button><el-button :disabled="layoutBusy||index===draftCards.length-1" @click="moveCard(index,1)" :aria-label="'下移'+cardName(id)">下移</el-button></div><template #footer><el-button :disabled="layoutBusy" @click="layoutOpen=false">取消</el-button><el-button type="primary" :loading="layoutBusy" @click="saveLayout">保存布局</el-button></template></el-dialog>
  <div class="overview-page"><div v-if="project.can_manage&&!cards.includes('info')" class="overview-layout-tools"><el-button :icon="Grid" @click="openLayout">卡片与布局</el-button></div><div v-for="card in cards" :key="card" class="overview-card-slot" :class="{'half-width':cardWidths[card]==='half'}">
  <section v-if="card==='info'" class="panel project-overview">
    <div class="section-head">
      <h3>项目信息</h3>
      <el-space v-if="project.can_manage" class="overview-info-actions" :size="8" wrap>
      <el-button :icon="Grid" @click="openLayout">卡片与布局</el-button>
      <el-button :icon="Edit" @click="$emit('edit')"
        >编辑项目信息</el-button
      >
      </el-space>
    </div>
    <dl class="overview-property-grid">
      <div class="overview-property"><dt>项目名称</dt><dd>{{project.name}}</dd></div>
      <div class="overview-property"><dt>项目负责人</dt><dd><UserDisplay :user-id="project.owner"/></dd></div>
      <div class="overview-property"><dt>项目状态</dt><dd><el-tag size="small" :type="project.status==='normal'?'success':project.status==='risk'?'warning':'danger'">{{statuses[project.status]}}</el-tag></dd></div>
      <div class="overview-property"><dt>开始日期</dt><dd>{{project.start?.slice(0,10)||'未设置'}}</dd></div>
      <div class="overview-property"><dt>结束日期</dt><dd>{{project.end?.slice(0,10)||'未设置'}}</dd></div>
      <div class="overview-property"><dt>状态描述</dt><dd>{{project.status_description||'未填写'}}</dd></div>
      <div class="overview-property is-wide"><dt>项目描述</dt><dd class="description">{{project.description||'未填写'}}</dd></div>
    </dl>
  </section>
    <section v-if="card==='attributes'" class="panel overview-attributes"><h3>项目扩展属性</h3><dl class="overview-property-grid"><div v-for="field in visibleFields" :key="field.key" class="overview-property" :class="{'is-wide':['richtext','table'].includes(field.type)}"><dt>{{field.name}}</dt><dd><FieldReadValue :field="field" :value="project.fields[field.key]"/></dd></div></dl><p v-if="!visibleFields.length" class="hint">暂无项目扩展属性</p></section>
  <section v-if="card==='members'" class="panel overview-members"><div class="section-head"><h3>项目成员</h3><span class="overview-count">{{Object.keys(project.members).length}} 人</span></div><div class="overview-member-list"><div v-for="(roles,id) in project.members" :key="id" class="overview-member"><UserDisplay :user-id="String(id)" :size="20"/><span class="overview-member-role">{{roles.map(key=>project.roles[key]?.name||'项目成员').join('、')}}</span></div></div></section>
  <ProjectMilestones v-if="card==='milestones'" :project="project" overview @select="$emit('select',$event)" @changed="$emit('changed')"/>
  <div v-if="card==='progress'" class="overview-progress"><ProjectActivity :project="project" :activity="activity"/></div>
  </div><el-empty v-if="!cards.length" description="暂未选择概览卡片"/>
  </div>
</template>

<style scoped>
.overview-page{container-type:inline-size;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start;font-family:var(--pms-font-family);font-size:var(--pms-font-compact);line-height:var(--pms-line-body)}
.overview-page :deep(.panel){margin:0;padding:var(--pms-space-4);min-width:0}
.overview-page :deep(.section-head){margin:0 0 var(--pms-space-4);gap:var(--pms-space-4);flex-wrap:wrap}
.overview-page h3,.overview-page :deep(.milestones-panel h2){font-size:var(--pms-font-section);line-height:var(--pms-line-section);font-weight:600;margin:0}
.overview-page :deep(.el-button){font-family:inherit;font-size:var(--pms-font-body);font-weight:500;min-height:32px;padding:0 12px}
.overview-info-actions{margin-left:auto;max-width:100%}
.overview-layout-tools{grid-column:1/-1;display:flex;justify-content:flex-end}
.overview-property-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 24px;margin:0}
.overview-property{min-width:0;display:flex;flex-direction:column;gap:4px}
.overview-property.is-wide{grid-column:1/-1}
.overview-property dt{color:var(--el-text-color-secondary);font-size:var(--pms-font-caption);line-height:var(--pms-line-caption);font-weight:400}
.overview-property dd{margin:0;min-width:0;color:var(--el-text-color-primary);font-size:var(--pms-font-compact);line-height:var(--pms-line-body);overflow-wrap:anywhere}
.overview-property :deep(.field-read-value),.overview-property :deep(.rich-content){font-size:inherit;line-height:inherit}
.overview-property :deep(.user-display){gap:var(--pms-space-2);line-height:var(--pms-line-body)}
.overview-card-slot{grid-column:1/-1;min-width:0;container-type:inline-size}.overview-card-slot.half-width{grid-column:span 1}.overview-attributes{margin:0}.layout-card-row{display:flex;gap:8px;align-items:center;margin-top:12px}.layout-card-row>span{flex:1}.layout-card-row .el-select{width:110px}
.overview-attributes h3{margin-bottom:var(--pms-space-4)}
.overview-attributes .overview-property-grid{display:flex;flex-direction:column;gap:12px}
.overview-attributes .overview-property{display:grid;grid-template-columns:128px minmax(0,1fr);gap:16px;align-items:start}
.overview-attributes dt{font-size:13px;line-height:22px}
.overview-count,.overview-member-role,.overview-page :deep(.hint),.overview-page :deep(small){font-size:var(--pms-font-caption);line-height:var(--pms-line-caption);color:var(--el-text-color-secondary);font-weight:400}
.overview-members .section-head{justify-content:flex-start;gap:var(--pms-space-2)}
.overview-member-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));column-gap:24px;row-gap:0}
.overview-member{display:flex;align-items:center;gap:var(--pms-space-2);padding:var(--pms-space-2) 0;border:0;border-bottom:1px solid var(--el-border-color-extra-light);border-radius:0;max-width:100%;justify-content:space-between}
.overview-member :deep(.user-display){gap:var(--pms-space-2);font-size:var(--pms-font-compact);line-height:var(--pms-line-compact);font-weight:400}
.overview-member-role{white-space:nowrap}
.overview-page :deep(.milestones-panel .hint){margin:8px 0 0}
.overview-page :deep(.el-empty){padding:12px 0}
.overview-page :deep(.el-empty__description){margin-top:8px}
.overview-page :deep(.el-empty__description p){font-size:14px;line-height:22px}
.overview-page :deep(.milestone-line){margin-top:24px}
.overview-page :deep(.milestone-line h3){font-size:14px;line-height:22px;font-weight:600}
.overview-page :deep(.milestone-track){padding:16px 0;gap:24px}
.overview-progress :deep(.description),.overview-progress :deep(.timeline){font-size:14px;line-height:22px}
@container(max-width:960px){.overview-property-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:960px){.overview-property-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container(max-width:600px){.overview-property-grid{grid-template-columns:minmax(0,1fr)}.overview-member{flex-wrap:wrap}}
@media(max-width:600px){.overview-property-grid{grid-template-columns:minmax(0,1fr)}.overview-member{flex-wrap:wrap}}
@container(max-width:600px){.overview-attributes .overview-property{grid-template-columns:minmax(80px,30%) minmax(0,1fr);gap:12px}}
@media(max-width:600px){.overview-attributes .overview-property{grid-template-columns:minmax(80px,30%) minmax(0,1fr);gap:12px}}
</style>

<style scoped>@media(max-width:850px){.overview-card-slot.half-width{grid-column:1/-1}}</style>
