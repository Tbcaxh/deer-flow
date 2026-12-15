<script setup lang="ts">
import {ref,onMounted} from 'vue';
import {Plus,Edit,Delete} from '@element-plus/icons-vue';
import {api,run} from '../api';
import {state,clone} from '../store';
import type {ProjectRole} from '../types';
import ProjectRolePermissions from './ProjectRolePermissions.vue';
interface CatalogRole extends ProjectRole{id:string;description:string;builtin:number;_version:number}
const rows=ref<CatalogRole[]>([]),open=ref(false),form=ref<CatalogRole>(),loading=ref(false),busy=ref(false),deleting=ref('');
const roleKind=(role:CatalogRole)=>!role.builtin?'自定义角色':['creator','assignee'].includes(role.id)?'任务角色':'默认项目角色';
async function load(){
  loading.value=true;
  try{rows.value=await api('/project-role-catalog');}finally{loading.value=false;}
}
onMounted(()=>run(load));
function edit(row?:CatalogRole){
  if(busy.value)return;
  form.value=row?clone(row):{id:'',name:'',description:'',builtin:0,_version:0,view_all:true,edit_related:false,default_permission:{view:true,edit:false,scope:'all'},task_permissions:{}};
  open.value=true;
}
async function save(){
  if(!form.value||busy.value)return;
  busy.value=true;
  try{await run(async()=>{
    await api('/project-role-catalog'+(form.value!.id?'/'+form.value!.id:''),form.value!.id?'PATCH':'POST',form.value);
    open.value=false;await load();
  },'项目角色已保存');}finally{busy.value=false;}
}
async function remove(row:CatalogRole){
  if(deleting.value)return;
  deleting.value=row.id;
  try{await run(async()=>{await api('/project-role-catalog/'+row.id,'DELETE',{_version:row._version});await load();},'项目角色已删除');}finally{deleting.value='';}
}
</script>
<template>
  <section class="project-role-catalog" aria-label="项目角色列表">
    <div class="role-catalog-toolbar">
      <span class="role-catalog-count">{{rows.length}} 个角色</span>
      <el-button type="primary" :icon="Plus" @click="edit()">创建项目角色</el-button>
    </div>
    <el-table v-loading="loading" :data="rows" empty-text="暂无项目角色" class="role-catalog-table">
      <el-table-column label="角色名称" min-width="180">
        <template #default="{row}"><span class="role-catalog-name">{{row.name}}</span></template>
      </el-table-column>
      <el-table-column label="角色类型" width="150">
        <template #default="{row}"><span class="role-catalog-kind">{{roleKind(row as CatalogRole)}}</span></template>
      </el-table-column>
      <el-table-column label="说明" min-width="280" show-overflow-tooltip>
        <template #default="{row}"><span :class="{'role-catalog-empty':!row.description}">{{row.description||'未填写说明'}}</span></template>
      </el-table-column>
      <el-table-column label="操作" width="192" fixed="right">
        <template #default="{row}">
          <div class="role-catalog-actions">
            <el-button link type="primary" :icon="Edit" :aria-label="'维护角色'+row.name" @click="edit(row as CatalogRole)">维护角色</el-button>
            <el-popconfirm v-if="!row.builtin" title="删除此项目角色？已被项目使用的角色不能删除。" @confirm="remove(row as CatalogRole)">
              <template #reference><el-button link type="danger" :icon="Delete" :loading="deleting===row.id" :aria-label="'删除角色'+row.name">删除</el-button></template>
            </el-popconfirm>
          </div>
        </template>
      </el-table-column>
    </el-table>
  </section>
  <el-dialog v-model="open" :title="form?.id?'维护项目角色':'创建项目角色'" width="1040" top="4vh" class="project-role-editor">
    <template v-if="form">
      <el-form class="role-catalog-form" label-position="top" @submit.prevent>
        <el-form-item label="角色名称"><el-input v-model="form.name" :disabled="!!form.builtin" maxlength="120" aria-label="角色名称"/></el-form-item>
        <el-form-item label="说明"><el-input v-model="form.description" type="textarea" :rows="3" maxlength="2000" aria-label="角色说明"/></el-form-item>
      </el-form>
      <section class="role-catalog-permissions" aria-labelledby="role-catalog-permissions-title">
        <h3 id="role-catalog-permissions-title">任务类型权限</h3>
        <p class="hint">设置此角色的初始权限。项目选用后，可由项目管理员在项目中调整。</p>
        <ProjectRolePermissions :role="form" :types="state.types"/>
      </section>
    </template>
    <template #footer><el-button @click="open=false">取消</el-button><el-button type="primary" :loading="busy" @click="save">保存角色</el-button></template>
  </el-dialog>
</template>
<style scoped>
.project-role-catalog{min-width:0;}
.role-catalog-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:16px;}
.role-catalog-count,.role-catalog-empty{color:var(--el-text-color-secondary);font-size:12px;line-height:18px;}
.role-catalog-kind{color:var(--el-text-color-secondary);font-size:14px;line-height:22px;}
.role-catalog-name{font-weight:400;overflow-wrap:anywhere;}
.role-catalog-table{font-size:14px;line-height:22px;}
.role-catalog-table :deep(.cell){line-height:22px;}
.role-catalog-table :deep(th.el-table__cell){font-size:14px;font-weight:500;}
.role-catalog-table :deep(td.el-table__cell){height:44px;padding-top:8px;padding-bottom:8px;}
.role-catalog-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.role-catalog-actions .el-button{margin:0;}
.role-catalog-form :deep(.el-form-item){margin-bottom:16px;}
.role-catalog-form :deep(.el-form-item__label){font-size:14px;line-height:22px;margin-bottom:8px;}
.role-catalog-permissions{margin-top:8px;border-top:1px solid var(--el-border-color-light);padding-top:16px;}
.role-catalog-permissions h3{margin:0 0 8px;font-size:16px;line-height:24px;font-weight:600;}
.role-catalog-permissions>.hint{margin:0 0 16px;font-size:12px;line-height:18px;}
@media(max-width:700px){.role-catalog-toolbar{gap:12px;}}
</style>
<style>
.project-role-editor{max-height:92dvh;display:flex;flex-direction:column;}
.project-role-editor>.el-dialog__body{overflow:auto;min-height:0;}
</style>
