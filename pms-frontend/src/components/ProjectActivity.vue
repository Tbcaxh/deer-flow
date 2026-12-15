<script setup lang="ts">
import UserDisplay from "./UserDisplay.vue";
import { ref, watch } from "vue";
import { api, run } from "../api";
import { userName, formatDate } from "../store";
import type { Project } from "../types";
interface Progress {
  id: string;
  author: string;
  content: string;
  created_at: string;
  updated_at: string;
  _version: number;
}
const props = defineProps<{
  project: Project;
  activity: { id: string; title: string; actor: string; created_at: string }[];
}>();
const rows = ref<Progress[]>([]),
  section = ref("updates"),
  open = ref(false),
  content = ref(""),
  editing = ref<Progress>();
async function load() {
  rows.value = await api("/projects/" + props.project.id + "/updates");
}
watch(
  () => props.project.id,
  () => run(load),
  { immediate: true },
);
function edit(row?: Progress) {
  editing.value = row;
  content.value = row?.content || "";
  open.value = true;
}
async function save() {
  await run(async () => {
    await api(
      "/projects/" +
        props.project.id +
        "/updates" +
        (editing.value ? "/" + editing.value.id : ""),
      editing.value ? "PATCH" : "POST",
      { content: content.value, _version: editing.value?._version },
    );
    open.value = false;
    await load();
  }, "项目进展已保存");
}
async function remove(row: Progress) {
  await run(async () => {
    await api(
      "/projects/" + props.project.id + "/updates/" + row.id,
      "DELETE",
      { _version: row._version },
    );
    await load();
  }, "项目进展已移除");
}
const auditOpen=ref(false),auditPage=ref(1),auditTotal=ref(0),auditBusy=ref(false);
const auditRows=ref<{id:string;title:string;actor:string;created_at:string}[]>([]);
let auditSequence=0;
async function loadAudit(){const sequence=++auditSequence;auditBusy.value=true;try{await run(async()=>{const result=await api<{items:typeof auditRows.value;total:number}>('/projects/'+props.project.id+'/audit-page?page='+auditPage.value+'&page_size=20');if(sequence===auditSequence){auditRows.value=result.items;auditTotal.value=result.total}})}finally{if(sequence===auditSequence)auditBusy.value=false}}
function showAudit(){auditPage.value=1;auditOpen.value=true;void loadAudit();}
</script>
<template>
  <section class="panel project-progress-panel"><div class="section-head"><h3>项目进展</h3><div class="progress-actions"><el-button @click="showAudit">查看操作记录</el-button><el-button v-if="project.can_manage" type="primary" @click="edit()">发布项目进展</el-button></div></div><p v-if="!rows.length" class="hint progress-empty">暂无项目进展</p><article v-for="row in [...rows].sort((a,b)=>b.created_at.localeCompare(a.created_at))" :key="row.id" class="progress-entry"><header><UserDisplay :user-id="row.author" :size="24"/><time>{{formatDate(row.created_at)}}</time><span v-if="row.updated_at!==row.created_at" class="hint">已编辑</span><div v-if="project.can_manage" class="progress-entry-actions"><el-button link @click="edit(row)">编辑</el-button><el-popconfirm title="移除此项目进展？" @confirm="remove(row)"><template #reference><el-button link type="danger">移除</el-button></template></el-popconfirm></div></header><p class="progress-content">{{row.content}}</p></article></section>
  <el-dialog v-model="auditOpen" title="项目操作记录" width="900" append-to-body><el-table :data="auditRows" v-loading="auditBusy" max-height="500"><el-table-column label="操作内容" prop="title" min-width="300"/><el-table-column label="操作人" width="130"><template #default="{row}"><UserDisplay :user-id="row.actor" fallback="系统" :size="20"/></template></el-table-column><el-table-column label="时间" width="170"><template #default="{row}">{{formatDate(row.created_at)}}</template></el-table-column></el-table><el-pagination v-model:current-page="auditPage" :total="auditTotal" :page-size="20" layout="total, prev, pager, next" @current-change="loadAudit"/><template #footer><el-button @click="auditOpen=false">关闭</el-button></template></el-dialog>
  <el-dialog
    v-model="open"
    :title="editing ? '编辑项目进展' : '发布项目进展'"
    width="640"
    ><el-form label-position="top"
      ><el-form-item label="项目进展" required
        ><el-input
          v-model="content"
          type="textarea"
          :rows="6"
          maxlength="10000"
          show-word-limit /></el-form-item></el-form
    ><template #footer
      ><el-button @click="open = false">取消</el-button
      ><el-button type="primary" @click="save">保存进展</el-button></template
    ></el-dialog
  >
</template>

<style scoped>
.project-progress-panel h3{font-size:var(--pms-font-section);line-height:var(--pms-line-section);font-weight:600;margin:0}
.progress-actions{display:flex;gap:var(--pms-space-2);flex-wrap:wrap}
.project-progress-panel .section-head{flex-wrap:wrap;gap:var(--pms-space-4)}
.progress-entry{padding:var(--pms-space-4) 0;border-top:1px solid var(--el-border-color-extra-light)}
.progress-entry header{display:flex;align-items:center;flex-wrap:wrap;gap:var(--pms-space-3);font-size:var(--pms-font-caption);line-height:var(--pms-line-caption);color:var(--el-text-color-secondary)}
.progress-entry header :deep(.user-display){font-size:var(--pms-font-compact);color:var(--el-text-color-primary)}
.progress-entry-actions{margin-left:auto;display:flex;gap:var(--pms-space-2)}
.progress-content{white-space:pre-wrap;overflow-wrap:anywhere;font-size:var(--pms-font-body);line-height:var(--pms-line-body);margin:var(--pms-space-2) 0 0}
.progress-empty{padding:var(--pms-space-4) 0;margin:0}
.el-pagination{margin-top:var(--pms-space-4)}
</style>
