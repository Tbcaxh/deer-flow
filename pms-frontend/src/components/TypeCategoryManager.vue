<script setup lang="ts">
import {ref,watch} from 'vue';
import {Plus,EditPen,Delete} from '@element-plus/icons-vue';
import {api,run} from '../api';
type Category={id:string;name:string;_version:number;type_count:number};
const open=defineModel<boolean>({default:false});
const emit=defineEmits<{changed:[oldName?:string,newName?:string]}>();
const rows=ref<Category[]>([]),loading=ref(false),busy=ref(false),editOpen=ref(false),deleteOpen=ref(false),selected=ref<Category>(),name=ref(''),destination=ref('未分类');
async function load(){loading.value=true;try{await run(async()=>rows.value=await api('/type-categories'));}finally{loading.value=false;}}
watch(open,value=>{if(value)load();});
function edit(row?:Category){selected.value=row;name.value=row?.name||'';editOpen.value=true;}
function remove(row:Category){selected.value=row;destination.value='未分类';deleteOpen.value=true;}
async function save(){if(busy.value||!name.value.trim())return;busy.value=true;try{await run(async()=>{const old=selected.value;await api('/type-categories'+(old?'/'+old.id:''),old?'PATCH':'POST',{name:name.value.trim(),_version:old?._version});editOpen.value=false;await load();emit('changed',old?.name,name.value.trim());},'分类已保存');}finally{busy.value=false;}}
async function confirmDelete(){const row=selected.value;if(!row||busy.value)return;busy.value=true;try{await run(async()=>{await api('/type-categories/'+row.id,'DELETE',{_version:row._version,move_to:destination.value});deleteOpen.value=false;await load();emit('changed',row.name,destination.value);},'分类已删除');}finally{busy.value=false;}}
</script>
<template>
 <el-dialog v-model="open" title="分类管理" width="680" :close-on-click-modal="false">
  <div class="category-head"><span class="hint">管理任务类型的分类。</span><el-button type="primary" :icon="Plus" @click="edit()">新增分类</el-button></div>
  <el-table :data="rows" v-loading="loading" max-height="440" empty-text="暂无分类">
   <el-table-column prop="name" label="分类名称" min-width="220"><template #default="{row}"><span>{{row.name}}</span><el-tag v-if="['未分类','系统内置'].includes(row.name)" type="info" size="small" class="default-category">系统默认</el-tag></template></el-table-column>
   <el-table-column prop="type_count" label="任务类型数" width="110"/>
   <el-table-column label="操作" width="168"><template #default="{row}"><template v-if="!['未分类','系统内置'].includes(row.name)"><el-button link type="primary" :icon="EditPen" :aria-label="'编辑分类：'+row.name" @click="edit(row as Category)">编辑</el-button><el-button link type="danger" :icon="Delete" :aria-label="'删除分类：'+row.name" @click="remove(row as Category)">删除</el-button></template><span v-else class="hint">—</span></template></el-table-column>
  </el-table>
  <template #footer><el-button @click="open=false">关闭</el-button></template>
 </el-dialog>
 <el-dialog v-model="editOpen" :title="selected?'编辑分类':'新增分类'" width="440" append-to-body :close-on-click-modal="false">
  <el-form label-position="top" @submit.prevent="save"><el-form-item label="分类名称" required><el-input v-model="name" aria-label="分类名称" maxlength="80" show-word-limit autofocus @keydown.enter.prevent="save"/></el-form-item></el-form>
  <template #footer><el-button :disabled="busy" @click="editOpen=false">取消</el-button><el-button type="primary" :loading="busy" :disabled="!name.trim()" @click="save">保存</el-button></template>
 </el-dialog>
 <el-dialog v-model="deleteOpen" title="删除分类" width="460" append-to-body :close-on-click-modal="false">
  <p>确定删除分类「{{selected?.name}}」？</p>
  <p class="hint">{{selected?.type_count?`该分类下有 ${selected.type_count} 个任务类型，将移入所选分类。`:'该分类下暂无任务类型。'}}任务类型和任务会保留，模板中的分类关联也会同步更新。</p>
  <el-form label-position="top"><el-form-item label="移入分类"><el-select v-model="destination" aria-label="移入分类"><el-option v-for="row in rows.filter(r=>r.id!==selected?.id)" :key="row.id" :label="row.name" :value="row.name"/></el-select></el-form-item></el-form>
  <template #footer><el-button :disabled="busy" @click="deleteOpen=false">取消</el-button><el-button type="danger" :loading="busy" @click="confirmDelete">确认删除</el-button></template>
 </el-dialog>
</template>
<style scoped>.category-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;gap:16px}.default-category{margin-left:10px}</style>
