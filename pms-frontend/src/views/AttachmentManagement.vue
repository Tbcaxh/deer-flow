<script setup lang="ts">
import {ref} from 'vue';
import { useAttachmentList } from '../utils/useAttachmentList';
import {api,run} from '../api';
import {formatDate} from '../store';
import UserDisplay from '../components/UserDisplay.vue';
interface AttachmentRow{id:string;name:string;size:number;created_at:string;created_by:string;deleted_at:string|null;task_id:string;task_title:string;task_number:number;task_version:number;project_id:string;project_name:string;can_restore:boolean}
const status = ref('deleted'), busy = ref(false);
const { rows, total, page, pageSize, query, loading, search, refresh } = useAttachmentList<AttachmentRow>(
  () => '/attachment-management?' + new URLSearchParams({ status: status.value }),
);
async function restore(row:AttachmentRow){if(busy.value)return;busy.value=true;await run(async()=>{await api('/attachment-management/'+row.id+'/restore','POST',{_version:row.task_version});refresh();},'附件已恢复，可返回任务查看');busy.value=false;}
</script>
<template>
  <div class="section-head"><div><h1>附件管理</h1><p class="hint">按现有任务权限查看附件。已删除附件仅在此恢复，不会永久删除文件。</p></div><el-button :disabled="loading" @click="refresh">刷新</el-button></div>
  <div class="toolbar attachment-management-toolbar"><el-input v-model="query" clearable placeholder="搜索附件、任务或项目" aria-label="搜索附件" @keyup.enter="search" @clear="search"/><el-select v-model="status" aria-label="附件状态" @change="search"><el-option label="已删除" value="deleted"/><el-option label="正常" value="active"/><el-option label="全部" value="all"/></el-select><el-button :disabled="loading" @click="search">搜索</el-button></div>
  <el-card shadow="never"><el-table v-loading="loading" :data="rows" empty-text="暂无符合条件的附件"><el-table-column prop="name" label="附件名称" min-width="200"/><el-table-column prop="project_name" label="所属项目" min-width="160"/><el-table-column label="所属任务" min-width="220"><template #default="{row}"><RouterLink :to="'/project/'+row.project_id+'?tab=list&task='+row.task_id">{{row.task_number ? '#'+row.task_number+' ' : ''}}{{row.task_title}}</RouterLink></template></el-table-column><el-table-column label="上传人" min-width="120"><template #default="{row}"><UserDisplay :user-id="row.created_by"/></template></el-table-column><el-table-column label="上传时间" width="180"><template #default="{row}">{{formatDate(row.created_at)}}</template></el-table-column><el-table-column label="状态" width="100"><template #default="{row}"><el-tag :type="row.deleted_at?'info':'success'">{{row.deleted_at?'已删除':'正常'}}</el-tag></template></el-table-column><el-table-column label="删除时间" width="180"><template #default="{row}">{{row.deleted_at?formatDate(row.deleted_at):'—'}}</template></el-table-column><el-table-column label="操作" width="100" fixed="right"><template #default="{row}"><el-button v-if="row.deleted_at" link type="primary" :disabled="busy||!row.can_restore" @click="restore(row as AttachmentRow)">恢复</el-button><span v-else class="hint">—</span></template></el-table-column></el-table><el-pagination class="attachment-management-pages" v-model:current-page="page" :total="total" :page-size="pageSize" layout="total, prev, pager, next"/></el-card>
</template>
<style scoped>
.attachment-management-toolbar{margin-bottom:16px;gap:8px}.attachment-management-toolbar .el-input{max-width:320px}.attachment-management-toolbar .el-select{width:140px}.attachment-management-pages{margin-top:16px}
</style>
