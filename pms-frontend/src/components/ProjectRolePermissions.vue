<script setup lang="ts">
import {computed,ref} from 'vue';
import {ArrowDown,ArrowUp} from '@element-plus/icons-vue';
import type {ProjectRole,TaskType,TaskPermission} from '../types';
import RoleFilterGroup from './RoleFilterGroup.vue';
const props=defineProps<{role:ProjectRole;types:TaskType[];locked?:boolean;lines?:{id:string;name:string}[]}>();
const expanded=ref<Record<string,boolean>>({});
const defaults=computed(()=>props.role.default_permission||{view:!!props.role.view_all,edit:!!props.role.edit_related,scope:props.role.view_all?'all':'related'} as TaskPermission);
function rule(type:TaskType){return props.role.task_permissions?.[type.id]||defaults.value;}
function edit(type:TaskType):TaskPermission{props.role.task_permissions??={};return props.role.task_permissions[type.id]??=JSON.parse(JSON.stringify(defaults.value));}
function mode(type:TaskType,value:string){const r=edit(type);r.view=value!=='none';r.scope=value==='filtered'?'filtered':'all';if(!r.view)r.edit=false;if(value==='filtered')r.filter??={mode:'all',conditions:[{field:'owner',operator:'eq',value:'$current_user'}]};}
</script>
<template><div class="permission-list"><p class="hint" v-if="locked">此角色始终拥有项目内全部权限。</p><div class="permission-column-head"><span>任务类型</span><span>可见范围</span><span>编辑权限</span><span/></div><div v-for="type in types" :key="type.id" class="permission-type"><div class="permission-row"><div class="permission-type-name"><div class="permission-type-copy"><strong>{{type.name}}</strong><span v-if="rule(type).scope!=='all'&&rule(type).scope!=='filtered'&&rule(type).view" class="permission-scope-hint">{{rule(type).scope==='created'?'仅本人创建':'仅本人负责或参与'}}，选择部分可见可改为筛选条件。</span></div></div><el-select :model-value="!rule(type).view?'none':rule(type).scope==='all'?'all':'filtered'" :disabled="locked" :aria-label="type.name+'查看权限'" @change="v=>mode(type,v)"><el-option label="全部可见" value="all"/><el-option label="全部不可见" value="none"/><el-option label="部分可见（筛选）" value="filtered"/></el-select><div class="permission-edit"><el-switch :model-value="rule(type).edit" :disabled="locked||!rule(type).view" :aria-label="type.name+'允许编辑'" @update:model-value="v=>{const r=edit(type);r.edit=!!v;delete r.edit_scope}"/><span>允许编辑</span></div><el-button link type="primary" :aria-expanded="!!expanded[type.id]" :aria-label="type.name+(expanded[type.id]?'收起权限说明':'查看权限说明')" @click="expanded[type.id]=!expanded[type.id]">{{expanded[type.id]?'收起说明':'查看说明'}}<el-icon><ArrowUp v-if="expanded[type.id]"/><ArrowDown v-else/></el-icon></el-button></div><p v-if="expanded[type.id]" class="hint permission-explanation">{{type.description||type.name}}：{{!rule(type).view?'此角色无法查看该类型任务。':rule(type).edit?'此角色可查看并编辑授权范围内的任务。':'此角色只能查看授权范围内的任务。'}} 同一用户符合多个角色时，按授权并集合并。</p><p v-if="rule(type).edit_scope==='related'&&rule(type).edit" class="hint">编辑范围：本人负责或参与的任务。重新开启允许编辑可改为当前可见范围。</p><RoleFilterGroup v-if="rule(type).view&&rule(type).scope==='filtered'&&rule(type).filter" :group="rule(type).filter!" :type="type" :lines="lines"/></div><details v-if="!locked" class="permission-defaults"><summary>新增任务类型的默认权限</summary><div class="row"><el-select :model-value="defaults.view?'all':'none'" aria-label="默认查看权限" @change="v=>{role.default_permission={view:v==='all',edit:v==='all'&&defaults.edit,scope:'all'}}"><el-option label="全部可见" value="all"/><el-option label="全部不可见" value="none"/></el-select><el-switch :model-value="defaults.edit" :disabled="!defaults.view" aria-label="默认允许编辑" @update:model-value="v=>{role.default_permission={...defaults,edit:!!v};delete role.default_permission.edit_scope}"/><span>允许编辑</span></div></details><p class="hint">编辑权限仅在该角色可见范围内生效；创建人、负责人角色仅对对应任务生效。</p></div></template>
<style scoped>
.permission-list{min-width:0}
.permission-column-head,.permission-row{display:grid;grid-template-columns:minmax(160px,1fr) 166px 120px 88px;align-items:center;gap:16px}
.permission-column-head{font-size:12px;line-height:18px;color:var(--el-text-color-secondary);padding:4px 0 8px;border-bottom:1px solid var(--el-border-color-light)}
.permission-type{border-bottom:1px solid var(--el-border-color-light);padding:12px 0}
.permission-type-name{min-width:0}
.permission-type-copy{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;overflow-wrap:anywhere}
.permission-type-copy strong{font-size:13px;line-height:20px;font-weight:400}
.permission-scope-hint{font-size:12px;line-height:18px;color:var(--el-text-color-secondary)}
.permission-edit{display:flex;align-items:center;gap:8px;white-space:nowrap;font-size:12px;line-height:18px}
.permission-row>.el-button{justify-self:end}
.permission-explanation{padding:8px 0 0;margin-bottom:0;font-size:12px;line-height:18px}
.permission-defaults{margin:16px 0;color:var(--el-text-color-secondary);font-size:12px;line-height:18px}
.permission-defaults summary{cursor:pointer}
.permission-defaults .row{margin-top:12px;flex-wrap:wrap}
.permission-defaults .el-select{width:166px}
@media(max-width:1200px){.permission-column-head,.permission-row{grid-template-columns:minmax(120px,1fr) 136px 104px 80px;gap:12px}}
@media(max-width:900px){.permission-column-head{display:none}.permission-row{grid-template-columns:minmax(0,1fr) auto;gap:8px 12px}.permission-type-name{grid-column:1/-1}.permission-edit{grid-column:2}.permission-row>.el-button{grid-column:2}.permission-row>.el-select{width:100%}.permission-type{padding:12px 0}}
</style>
