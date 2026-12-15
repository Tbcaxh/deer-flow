<script setup lang="ts">
import {onMounted,ref} from 'vue';
import {ElMessageBox} from 'element-plus';
import {api,run} from '../api';
import {formatDate,refresh,isAdmin} from '../store';
import UserDisplay from '../components/UserDisplay.vue';
interface TrashedProject{id:string;name:string;owner:string;deleted_by:string;deleted_at:string;_version:number;task_count:number}
const rows=ref<TrashedProject[]>([]),busy=ref(false);
async function load(){rows.value=await api('/project-trash');}
onMounted(()=>run(load));
async function restore(p:TrashedProject){if(busy.value)return;busy.value=true;await run(async()=>{await api('/project-trash/'+p.id+'/restore','POST',{_version:p._version});await load();await refresh();},'项目已恢复');busy.value=false;}
async function purge(p:TrashedProject){
 if(busy.value)return;
 try{const result=await ElMessageBox.prompt('将永久删除项目及其全部任务、评论、附件和记录，无法恢复。请输入完整项目名称：'+p.name,'彻底删除项目',{confirmButtonText:'彻底删除',cancelButtonText:'取消',type:'warning',inputValidator:value=>value===p.name||'项目名称不一致'});if(result.action!=='confirm')return;}catch{return;}
 busy.value=true;await run(async()=>{await api('/project-trash/'+p.id,'DELETE',{_version:p._version,confirm_name:p.name});await load();},'项目已彻底删除');busy.value=false;
}
</script>
<template><div class="section-head"><div><h1>项目回收站</h1><p class="hint">已删除的项目暂存于此。获授权角色可恢复项目；仅系统管理员和超级管理员可彻底删除。</p></div><el-button @click="run(load)">刷新</el-button></div><el-card shadow="never"><el-table :data="rows" empty-text="回收站暂无项目"><el-table-column prop="name" label="项目名称" min-width="240"/><el-table-column label="拥有者" min-width="140"><template #default="{row}"><UserDisplay :user-id="row.owner"/></template></el-table-column><el-table-column prop="task_count" label="任务数" width="100"/><el-table-column label="删除人" min-width="140"><template #default="{row}"><UserDisplay :user-id="row.deleted_by"/></template></el-table-column><el-table-column label="删除时间" width="180"><template #default="{row}">{{formatDate(row.deleted_at)}}</template></el-table-column><el-table-column label="操作" width="190"><template #default="{row}"><el-button link type="primary" :disabled="busy" @click="restore(row as TrashedProject)">恢复项目</el-button><el-button v-if="isAdmin()" link type="danger" :disabled="busy" @click="purge(row as TrashedProject)">彻底删除</el-button></template></el-table-column></el-table></el-card></template>
