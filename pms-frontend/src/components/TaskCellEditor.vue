<script setup lang="ts">
import PriorityDisplay from "./PriorityDisplay.vue";
import {EditPen} from "@element-plus/icons-vue";
import TaskCellOptions from "./TaskCellOptions.vue";
import {taskStateColor} from "../utils/labels";
import {taskLabelStyle} from "../utils/taskLabels";
import {computed,ref,provide,nextTick,watch,onBeforeUnmount} from 'vue';
import {richTextContext} from '../utils/richtext';

import {api,run} from '../api';
import {state,priorityLabels} from '../store';
import {suggestedIterations,type Iteration} from '../utils/iterations';
import type {Task,Project,TaskType,FieldDef} from '../types';
import UserSelect from './UserSelect.vue';
import TaskDatePicker from './TaskDatePicker.vue';
import ValueInput from './ValueInput.vue';
import {focusField} from '../utils/inlineEditing';
const props=defineProps<{task:Task;field:string;label:string;types:TaskType[];project?:Project;fieldDefinition?:FieldDef}>();
const emit=defineEmits<{(e:'changed',task?:Task):void}>();
const open=ref(false),busy=ref(false),ready=ref(false),draft=ref<any>(),context=ref<Project>();
const editorElement=ref<HTMLElement>(),titleComposing=ref(false);
function cancelTitleOutside(event:PointerEvent){if(props.field!=='title'||!open.value||busy.value||editorElement.value?.contains(event.target as Node))return;open.value=false;titleComposing.value=false;}
watch([open,()=>props.field],([visible,field])=>{document.removeEventListener('pointerdown',cancelTitleOutside,true);if(visible&&field==='title')document.addEventListener('pointerdown',cancelTitleOutside,true);});
onBeforeUnmount(()=>document.removeEventListener('pointerdown',cancelTitleOutside,true));
async function beginTitle(){if(busy.value||open.value)return;open.value=true;await begin();}
async function titleKeydown(event:Event|KeyboardEvent){const keyEvent=event as KeyboardEvent;if(keyEvent.isComposing||titleComposing.value||keyEvent.keyCode===229)return;if(keyEvent.key==='Enter'){event.preventDefault();event.stopPropagation();await save();}else if(keyEvent.key==='Escape'&&!busy.value){event.preventDefault();event.stopPropagation();open.value=false;}}
const imageUploads=ref(0);
provide(richTextContext,{projectId:computed(()=>props.task.project_id),taskId:computed(()=>props.task.id),uploads:imageUploads});
let draftVersion=0;let draftFields:Task['fields']={};
const typ=computed(()=>props.types.find(t=>t.id===props.task.type_id));
const definition=computed(()=>props.fieldDefinition||typ.value?.fields.find(f=>'field:'+f.key===props.field));
const popoverWidth=computed(()=>['owner','participants'].includes(props.field)?320:definition.value?.type==='richtext'?Math.min(560,window.innerWidth-48):['priority','status'].includes(props.field)?220:['owner','iteration','tags'].includes(props.field)||definition.value?.type==='select'?260:360);
const editable=computed(()=>!!props.task.can_edit&&(['title','status','owner','participants','start','due','priority','tags','iteration','duration','duration_unit'].includes(props.field)||!!definition.value));
const dateField=computed(()=>['start','due'].includes(props.field)||['date','datetime'].includes(definition.value?.type||''));
const immediate=computed(()=>['status','priority','owner','participants','iteration','tags','duration_unit'].includes(props.field)||definition.value?.type==='select');
const directOptions=computed(()=>{
  if(props.field==='status'){const blocked=typ.value?.states.find(origin=>origin.id===props.task.status)?.reject_status_ids||[];return (typ.value?.states||[]).map(item=>({value:item.id,label:item.name,color:taskStateColor(item),disabled:blocked.includes(item.id)}));}
  if(props.field==='priority')return Object.entries(priorityLabels(typ.value)).map(([value,label])=>({value,label}));
  if(props.field==='iteration'){
    // 与详情页一致的候选排序：未完成在前，最近已完成取 3 个。
    const details=(context.value?.iteration_details||[]).length?context.value!.iteration_details!:(context.value?.iterations||[]).map(name=>({id:name,name,status:'planned'}));
    return suggestedIterations(details).map(value=>({value:value.name,label:value.name+' · '+(value.status==='closed'?'已完成':value.status==='active'?'进行中':'未开始')}));
  }
  if(props.field==='duration_unit')return [{value:'days',label:'工作日'},{value:'hours',label:'小时'}];
  if(props.field==='tags'){const scheme=context.value?.label_schemes?.[props.task.type_id];const labels=scheme?.labels||[];return [...new Set([...labels.map(item=>item.name),...(props.task.tags||[])])].map(value=>({value,label:value,color:taskLabelStyle(value,labels)['--task-label-color']}));}
  return (definition.value?.options||[]).map(value=>({value,label:value}));
});
const direct=computed(()=>immediate.value&&!['owner','participants'].includes(props.field));
let armed=false;
watch(draft,()=>{if(armed&&open.value&&ready.value&&immediate.value&&!busy.value)void save();},{deep:true});
const people=computed(()=>state.users.filter(u=>u.active||u.id===props.task.owner||props.task.participants.includes(u.id)));
async function begin(){
  armed=false;ready.value=false;
  draftVersion=props.task._version;
  draftFields=JSON.parse(JSON.stringify(props.task.fields));
  const taskValue=(props.task as unknown as Record<string, unknown>)[props.field]??null;
  draft.value=JSON.parse(JSON.stringify(props.field.startsWith('field:')?props.task.fields[definition.value?.key||props.field.slice(6)]??null:taskValue));
  await run(async()=>{context.value=props.project||await api<Project>('/projects/'+props.task.project_id);ready.value=true;});
  await nextTick();
  if(open.value && ready.value && editorElement.value){await focusField(editorElement.value);if(direct.value&&!editorElement.value.querySelector('input'))editorElement.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();}
  armed=true;
}
async function save(){
  if(busy.value || !ready.value || imageUploads.value)return;
  busy.value=true;
  await run(async()=>{
    const body=props.field.startsWith('field:')?{fields:{...draftFields,[definition.value?.key||props.field.slice(6)]:draft.value}}:{[props.field]:draft.value};
    const updated=await api<Task>('/tasks/'+props.task.id,'PATCH',{_version:draftVersion,...body});
    open.value=false;emit('changed',updated);
  },'任务已更新');
  busy.value=false;
  if(props.field==='title'&&open.value&&editorElement.value){await nextTick();await focusField(editorElement.value);}
}
</script>
<template><div class="task-cell-editor"><div v-if="(!editable || (!immediate && !dateField))&&!(field==='title'&&open)" class="task-cell-value"><slot/></div><div v-if="editable&&field==='title'&&open" ref="editorElement" class="task-cell-title-input" @click.stop @pointerdown.stop><el-input v-model="draft" :disabled="busy||!ready" aria-label="任务标题" @keydown="titleKeydown" @compositionstart="titleComposing=true" @compositionend="titleComposing=false"/></div><el-button v-if="editable&&field==='title'&&!open" link class="task-cell-edit" :icon="EditPen" :title="'编辑'+label" :aria-label="'编辑'+label+'：'+task.title" @click.stop="beginTitle"/><el-popover v-if="editable&&field!=='title'" v-model:visible="open" trigger="click" placement="bottom-start" :persistent="false" :width="popoverWidth" @show="begin"><template #reference><el-button v-if="!immediate&&!dateField" link class="task-cell-edit" :icon="EditPen" :title="'编辑'+label" :aria-label="'编辑'+label+'：'+task.title" @click.stop/><div v-else class="task-cell-value task-cell-trigger" :class="{'task-cell-date-trigger':dateField}" role="button" tabindex="0" :aria-label="'编辑'+label+'：'+task.title" @click.stop @keydown.enter.stop.prevent="open=!open" @keydown.space.stop.prevent="open=!open"><slot/><el-icon v-if="dateField" class="task-cell-edit task-cell-date-icon" aria-hidden="true"><EditPen/></el-icon></div></template><div v-if="open" ref="editorElement" class="task-cell-popover" @click.stop @pointerdown.stop><TaskCellOptions v-if="direct" v-model="draft" :options="directOptions" :label="label" :disabled="busy || !ready" :loading="!ready" :multiple="field==='tags'" :clearable="!['status','duration_unit'].includes(field)"><template #option="{option}"><PriorityDisplay v-if="field==='priority'" :value="option.value" :type="typ"/><span v-else :style="option.color?{color:option.color}:undefined">{{option.label}}</span></template></TaskCellOptions><el-form v-else label-position="top" :disabled="busy" @submit.prevent="save"><el-form-item :label="immediate?undefined:label"><el-input v-if="field==='title'" v-model="draft" aria-label="任务标题" @keydown.enter.prevent="save"/><UserSelect panel :disabled="busy || !ready" v-else-if="field==='owner'||field==='participants'" v-model="draft" :users="people" :project-member-ids="context?[context.owner,...Object.keys(context.members)]:[]" :multiple="field==='participants'" clearable :aria-label="label"/><TaskDatePicker :disabled="busy" v-else-if="field==='start'||field==='due'" v-model="draft" :label="label" :end="field==='due'" :teleported="false"/><el-input-number v-else-if="field==='duration'" v-model="draft" :min="0.01"/><ValueInput :disabled="busy" :teleported="false" v-else-if="definition" :field="definition" v-model="draft"/></el-form-item><div v-if="!immediate" class="task-cell-actions"><el-button :disabled="busy" @click="open=false">取消</el-button><el-button type="primary" :loading="busy" :disabled="!ready || imageUploads>0" @click="save">保存</el-button></div></el-form></div></el-popover></div></template>
<style scoped>.task-cell-title-input{flex:1;min-width:0;width:100%}.task-cell-editor{position:relative;display:inline-flex;width:calc(100% - 2px);vertical-align:middle;align-items:center;gap:4px;min-width:0}.task-cell-value{white-space:nowrap;line-height:24px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}.task-cell-edit{position:absolute;right:0;top:50%;transform:translateY(-50%);opacity:0;background:var(--el-bg-color);flex:none;width:32px;height:32px;padding:0;margin:0;color:var(--el-color-primary)}.task-cell-editor:hover .task-cell-edit,.task-cell-edit:focus-visible{opacity:1}.task-cell-actions{display:flex;justify-content:flex-end;gap:8px}.task-cell-actions>.el-button{margin:0}</style>

<style scoped>.task-cell-trigger{cursor:pointer;width:100%;min-height:28px;padding:2px 0}.task-cell-date-trigger{padding-inline-end:32px}.task-cell-date-icon{display:grid;place-items:center;font-size:var(--el-font-size-base)}.task-cell-date-trigger:focus-visible .task-cell-date-icon{opacity:1}.task-cell-trigger:focus-visible{outline:2px solid var(--el-color-primary);outline-offset:-2px;border-radius:4px}</style>
