<script setup lang="ts">
import UserDisplay from "./UserDisplay.vue";
import {computed,ref,watch} from 'vue';
import {Search,Download,Document} from '@element-plus/icons-vue';
import { attachmentViewPath } from '../utils/attachmentLinks';
import { useAttachmentList } from '../utils/useAttachmentList';
import {state,formatDate} from '../store';
import type {Project,Task} from '../types';
const props=defineProps<{project:Project;componentId:string}>(),emit=defineEmits<{(e:'select',task:Task):void}>();
interface Attachment{id:string;name:string;task_id:string;task_title:string;type_id:string;size:number;created_by:string;created_at:string}
const { rows, total, query, page, pageSize, loading, search, refresh } = useAttachmentList<Attachment>(
  () => '/projects/' + props.project.id + '/attachments?' + new URLSearchParams({ component: props.componentId }),
);
watch(() => props.project._version, refresh);
const widthFields=['name','task_title','type_id','size','created_by','created_at','actions'];
const columnWidths=ref<Record<string,number>>({});
const widthKey=computed(()=>`pms-attachment-column-widths:${JSON.stringify([state.me?.id||'',props.project.id,props.componentId])}`);
function normalizedWidth(field:string,width:number){return Math.max(field==='actions'?86:80,Math.min(1200,Math.round(width)));}
watch(widthKey,key=>{
  const saved:Record<string,number>={};
  try{const value=JSON.parse(localStorage.getItem(key)||'{}');for(const field of widthFields){if(Number.isFinite(value?.[field])&&value[field]>0)saved[field]=normalizedWidth(field,value[field]);}}catch{/* An unavailable or invalid local preference uses the default widths. */}
  columnWidths.value=saved;
},{immediate:true});
function resizeHeader(width:number,_oldWidth:number,column:{property?:string;width?:number|string;realWidth?:number|null}){
  const field=column.property;if(!field||!widthFields.includes(field)||!Number.isFinite(width))return;
  const savedWidth=normalizedWidth(field,width);column.width=savedWidth;column.realWidth=savedWidth;
  columnWidths.value={...columnWidths.value,[field]:savedWidth};
  try{localStorage.setItem(widthKey.value,JSON.stringify(columnWidths.value));}catch{/* The resize still applies when local storage is unavailable. */}
}
function formatSize(bytes:number){return bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':(bytes/1024).toFixed(1)+' KB';}
function open(row:Attachment){const task=props.project.tasks.find(t=>t.id===row.task_id);emit('select',task || {id:row.task_id} as Task)}
</script>
<template>
  <section class="panel project-attachments"><div class="section-head"><span class="muted">{{total}} 个附件</span><el-input v-model="query" :prefix-icon="Search" placeholder="搜索文件或所属任务" aria-label="搜索项目附件" clearable style="max-width:320px" @keyup.enter="search" @clear="search"><template #append><el-button :icon="Search" aria-label="搜索附件" @click="search"/></template></el-input></div>
    <el-table :key="widthKey" v-loading="loading" :data="rows" border @header-dragend="resizeHeader">
      <el-table-column prop="name" label="文件名称" :width="columnWidths.name" :min-width="columnWidths.name?undefined:220" resizable><template #default="{row}"><a class="attachment-name" :href="attachmentViewPath(row.id)" :title="'预览 ' + row.name" target="_blank" rel="noopener noreferrer"><el-icon><Document/></el-icon><span class="attachment-ellipsis">{{row.name}}</span></a></template></el-table-column>
      <el-table-column prop="task_title" label="所属任务" :width="columnWidths.task_title" :min-width="columnWidths.task_title?undefined:180" resizable><template #default="{row}"><el-button link type="primary" class="attachment-task-link" :title="row.task_title" @click="open(row as Attachment)">{{row.task_title}}</el-button></template></el-table-column>
      <el-table-column prop="type_id" label="任务类型" :width="columnWidths.type_id" :min-width="columnWidths.type_id?undefined:130" resizable><template #default="{row}"><span class="attachment-ellipsis" :title="project.types.find(t=>t.id===row.type_id)?.name">{{project.types.find(t=>t.id===row.type_id)?.name}}</span></template></el-table-column>
      <el-table-column prop="size" label="大小" :width="columnWidths.size||100" resizable><template #default="{row}"><span class="attachment-ellipsis" :title="formatSize(row.size)">{{formatSize(row.size)}}</span></template></el-table-column>
      <el-table-column prop="created_by" label="上传人" :width="columnWidths.created_by" :min-width="columnWidths.created_by?undefined:100" resizable><template #default="{row}"><UserDisplay :user-id="row.created_by"/></template></el-table-column>
      <el-table-column prop="created_at" label="上传时间" :width="columnWidths.created_at" :min-width="columnWidths.created_at?undefined:160" resizable><template #default="{row}"><span class="attachment-ellipsis" :title="formatDate(row.created_at)">{{formatDate(row.created_at)}}</span></template></el-table-column>
      <el-table-column prop="actions" label="操作" fixed="right" :width="columnWidths.actions||86" resizable><template #default="{row}"><a :href="'/api/attachments/'+row.id+'/download'" class="attachment-download"><el-icon><Download/></el-icon><span>下载</span></a></template></el-table-column>
    </el-table><el-pagination v-model:current-page="page" :total="total" :page-size="pageSize" layout="total,prev,pager,next"/>
  </section>
</template>
<style scoped>
.project-attachments :deep(.el-table__body .el-table__row){height:44px}
.project-attachments :deep(.el-table__body .el-table__cell){height:44px;box-sizing:border-box;padding:8px 0;font-size:13px;line-height:20px}
.project-attachments :deep(.el-table__body .cell){height:24px;display:flex;align-items:center;white-space:nowrap;overflow:hidden;line-height:20px}
.project-attachments :deep(.el-table__header .cell){white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.attachment-ellipsis{display:block;min-width:0;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.attachment-name{display:flex;align-items:center;gap:8px;min-width:0;max-width:100%}.attachment-name>.el-icon{flex:none}
.attachment-task-link.el-button{max-width:100%;height:24px;padding:0;font-size:13px;line-height:20px;white-space:nowrap}.attachment-task-link :deep(span){display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.attachment-download{display:inline-flex;align-items:center;gap:4px;white-space:nowrap;line-height:20px}
.project-attachments :deep(.user-display){max-width:100%;min-width:0;white-space:nowrap;font-size:13px;line-height:20px}.project-attachments :deep(.user-display-name){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.project-attachments :deep(.user-avatar){flex:none}
</style>
