<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {isFixedTaskField,nativeTaskFields} from '../utils/taskFormLayout';
import type {TaskType} from '../types';
const props=defineProps<{type:Partial<TaskType>}>();
const selected=ref('');
function init(){if(!props.type.form_templates?.length){const id='form_'+crypto.randomUUID().slice(0,8);props.type.form_templates=[{id,name:'默认模板',config:props.type.creation_form?structuredClone(JSON.parse(JSON.stringify(props.type.creation_form))):null}];props.type.active_form_template=id}if(!props.type.form_templates.some(p=>p.id===selected.value))selected.value=props.type.active_form_template||props.type.form_templates[0].id}
watch(()=>props.type.id,init,{immediate:true});
const page=computed(()=>props.type.form_templates?.find(p=>p.id===selected.value));
function add(){const id='form_'+crypto.randomUUID().slice(0,8);const pages=props.type.form_templates||[];let n=pages.length+1;while(pages.some(p=>p.name==='模板 '+n))n++;pages.push({id,name:'模板 '+n,config:null});props.type.form_templates=pages;selected.value=id}
function remove(){if((props.type.form_templates?.length||0)<2)return;props.type.form_templates=props.type.form_templates!.filter(p=>p.id!==selected.value);if(props.type.active_form_template===selected.value)props.type.active_form_template=props.type.form_templates[0].id;selected.value=props.type.form_templates[0].id}

const rows=computed(()=>[...nativeTaskFields.filter(([key])=>!['is_milestone','dependencies','successors','access_mode','allowed_roles','parent_id'].includes(key)).map(([key,name])=>({key,name,required:['title','type_id'].includes(key)})),...(props.type.fields||[]).map(f=>({key:'field:'+f.key,name:f.name,required:!!f.required}))]);
function config(){return page.value!.config??={visible:rows.value.map(r=>r.key),required:rows.value.filter(r=>r.required).map(r=>r.key)}}
function visible(key:string,detail=false){const c=page.value!.config;return isFixedTaskField(key)||!c||(detail?(c.detail_visible??c.visible):c.visible).includes(key)}
function required(key:string){return page.value!.config?.required.includes(key)||rows.value.find(r=>r.key===key)?.required||false}
function setVisible(key:string,value:boolean,detail=false){
 if(isFixedTaskField(key))return;
 const c=config();
 // Freeze the old detail selection before changing creation visibility.
 c.detail_visible??=[...c.visible];
 const target=detail?'detail_visible':'visible';
 if(value){if(!c[target]!.includes(key))c[target]!.push(key)}
 else{c[target]=c[target]!.filter(k=>k!==key);if(!detail)c.required=c.required.filter(k=>k!==key)}
}
function setRequired(key:string,value:boolean){const c=config();if(value){if(!c.required.includes(key))c.required.push(key);if(!c.visible.includes(key))c.visible.push(key)}else c.required=c.required.filter(k=>k!==key)}
</script>
<template><div class="template-pages"><el-select v-model="selected" aria-label="选择模板页"><el-option v-for="p in type.form_templates" :key="p.id" :value="p.id" :label="p.name+(p.id===type.active_form_template?'（生效中）':'')"/></el-select><el-button @click="add">＋ 新建模板页</el-button><el-button :disabled="(type.form_templates?.length||0)<2" @click="remove">删除模板页</el-button><el-button :disabled="selected===type.active_form_template" type="primary" plain @click="type.active_form_template=selected">设为生效模板</el-button></div><div v-if="page" class="template-page-name"><span>模板页名称</span><el-input v-model="page.name" maxlength="80"/><el-tag v-if="page.id===type.active_form_template" type="success">当前生效</el-tag><el-tag v-else type="info">未生效</el-tag></div><p class="hint">生效模板分别设置新建和任务详情的显示字段，编辑已有任务使用详情设置。隐藏字段保留已有值；标题、类型、状态、负责人、开始和截止时间固定显示；仅标题和类型始终必填。</p><el-table :data="rows" max-height="460"><el-table-column prop="name" label="字段" min-width="150"/><el-table-column label="新建时显示" width="150"><template #default="{row}"><el-switch :model-value="visible(row.key)" :disabled="row.required||isFixedTaskField(row.key)" :aria-label="row.name+'新建时显示'" @update:model-value="v=>setVisible(row.key,!!v)"/></template></el-table-column><el-table-column label="任务详情显示" width="150"><template #default="{row}"><el-switch :model-value="visible(row.key,true)" :disabled="isFixedTaskField(row.key)" :aria-label="row.name+'任务详情显示'" @update:model-value="v=>setVisible(row.key,!!v,true)"/></template></el-table-column><el-table-column label="新建时必填" width="150"><template #default="{row}"><el-checkbox :model-value="required(row.key)" :disabled="row.required||!visible(row.key)" :aria-label="row.name+'新建时必填'" @update:model-value="v=>setRequired(row.key,!!v)"/></template></el-table-column></el-table><el-button style="margin-top:16px" @click="page!.config=null">恢复默认模板</el-button></template>

<style scoped>.template-pages,.template-page-name{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:12px 0}.template-pages .el-select{width:220px}.template-page-name .el-input{width:240px}</style>
