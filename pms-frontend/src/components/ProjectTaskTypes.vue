<script setup lang="ts">
import {ref,watch,computed} from 'vue';
import {state,canManage} from '../store';
import {api,run} from '../api';
import type {Project} from '../types';
const props=defineProps<{project:Project}>(),emit=defineEmits<{(e:'saved'):void}>();
const disabled=ref<string[]>([]),busy=ref(false);
const ids=ref<string[]>([]),open=ref(false),pending=ref<string[]>([]);
watch(()=>props.project,p=>{ids.value=p.task_type_ids?[...p.task_type_ids]:p.types.map(t=>t.id);disabled.value=[...(p.disabled_task_type_ids||[])]},{immediate:true});
const enabled=computed(()=>{const rank=new Map(ids.value.map((id,i)=>[id,i]));return state.types.filter(t=>ids.value.includes(t.id)).sort((a,b)=>(rank.get(a.id)??9e9)-(rank.get(b.id)??9e9));}),available=computed(()=>state.types.filter(t=>!ids.value.includes(t.id)));
function remove(id:string){ids.value=ids.value.filter(k=>k!==id)}
// 任务类型排序（13707）：按 ids 顺序上移/下移，保存时随 task_type_ids 持久化。
function moveType(id:string,step:number){const index=ids.value.indexOf(id),target=index+step;if(index<0||target<0||target>=ids.value.length)return;const next=[...ids.value];next.splice(index,1);next.splice(target,0,id);ids.value=next;}
function add(){ids.value=[...new Set([...ids.value,...pending.value])];pending.value=[];open.value=false}
async function save(){if(busy.value)return;busy.value=true;try{await run(async()=>{await api('/projects/'+props.project.id,'PATCH',{_version:props.project._version,task_type_ids:ids.value,disabled_task_type_ids:disabled.value.filter(id=>ids.value.includes(id))});emit('saved')},'项目任务类型已保存')}finally{busy.value=false}}
</script>
<template><section><div class="section-head"><div><h3>项目任务类型</h3><p class="hint">禁用新建后保留已有任务，仍可查看与编辑；重新启用后可继续创建。已有任务的类型无法移除，可关闭“允许新建”。可用上移/下移调整类型排序。</p></div><el-button type="primary" @click="pending=[];open=true">添加任务类型</el-button></div><el-table :data="enabled"><el-table-column prop="name" label="任务类型"/><el-table-column v-if="!project.archived_at" label="排序" width="130"><template #default="{row}"><el-button link :disabled="ids[0]===row.id" :aria-label="'上移任务类型：'+row.name" @click="moveType(row.id,-1)">上移</el-button><el-button link :disabled="ids[ids.length-1]===row.id" :aria-label="'下移任务类型：'+row.name" @click="moveType(row.id,1)">下移</el-button></template></el-table-column><el-table-column label="允许新建" width="130"><template #default="{row}"><el-switch :disabled="!!project.archived_at" :model-value="!disabled.includes(row.id)" :aria-label="'允许新建：'+row.name" @update:model-value="value=>disabled=value?disabled.filter(id=>id!==row.id):[...new Set([...disabled,row.id])]"></el-switch></template></el-table-column><el-table-column v-if="!project.archived_at" label="操作" width="100"><template #default="{row}"><el-button link type="danger" :aria-label="'移除任务类型：'+row.name" :title="project.tasks.some(t=>t.type_id===row.id)?'此类型已有任务，可关闭允许新建':'从项目移除此类型'" :disabled="project.tasks.some(t=>t.type_id===row.id)" @click="remove(row.id)">移除</el-button></template></el-table-column></el-table><div class="row" style="margin-top:16px"><el-button v-if="!project.archived_at" type="primary" :loading="busy" @click="save">保存任务类型</el-button><RouterLink v-if="canManage('types')" to="/admin/types">进入任务管理</RouterLink></div><el-dialog v-model="open" title="添加项目任务类型" width="520px" append-to-body><el-select v-model="pending" multiple filterable placeholder="选择要添加的任务类型" aria-label="添加项目任务类型"><el-option v-for="type in available" :key="type.id" :label="type.name" :value="type.id"/></el-select><template #footer><el-button @click="open=false">取消</el-button><el-button type="primary" :disabled="!pending.length" @click="add">添加</el-button></template></el-dialog></section></template>

<style scoped>
.section-head{flex-wrap:wrap}.section-head>.hint,.section-head .hint{font-size:12px;line-height:18px}.section-head>div{flex:1;min-width:240px}
</style>
