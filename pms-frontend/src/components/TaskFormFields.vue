<script setup lang="ts">
import PriorityDisplay from "./PriorityDisplay.vue";
import LabelSelect from "./LabelSelect.vue";
import LabelTags from "./LabelTags.vue";
import UserSelect from "./UserSelect.vue";
import {Clock,User} from "@element-plus/icons-vue";
import TaskDatePicker from "./TaskDatePicker.vue";
import TaskStateSelect from "./TaskStateSelect.vue";
import {computed,ref,defineAsyncComponent,inject,nextTick} from 'vue';
import {state,priorityLabels,taskDone} from '../store';
import type {Task,Project} from '../types';
import {ElMessage} from 'element-plus';
import RichTextContent from './RichTextContent.vue';
import DynamicFields from './DynamicFields.vue';
import {suggestedIterations,iterationStates} from '../utils/iterations';
import { deadlineTone, deadlineLabel, useDeadlineClock } from '../utils/deadlines';
import {taskFormLayout,taskFieldVisible,isFixedTaskField} from '../utils/taskFormLayout';
const RichTextEditor=defineAsyncComponent(()=>import('./RichTextEditor.vue'));
import {richTextContext} from '../utils/richtext';
const media=inject(richTextContext,undefined);
import {inlineEditingKey,focusField} from '../utils/inlineEditing';
const inline=inject(inlineEditingKey,undefined);
const props=defineProps<{model:Partial<Task> & {successors?:string[]};project:Project;task?:Task;onlyKeys?:string[];excludeKeys?:string[];readonly?:boolean;editable?:boolean;saveField?:(key:string,value:unknown)=>Promise<void>;openLinked?:(id:string)=>void}>();
const emit=defineEmits<{(event:'change-type'):void}>();
const form=computed(()=>props.model);
const deadlineClock = useDeadlineClock();
const dueTone = computed(() => props.readonly && props.task
  ? deadlineTone(props.task, taskDone(props.task, props.project.types), deadlineClock.value)
  : '');
const type=computed(()=>props.project.types.find(t=>t.id===form.value.type_id));
const genericDefaultsHidden=computed(()=>type.value?.name==='通用任务' && !type.value.creation_form);
function shown(key:string){
 if(props.onlyKeys && !props.onlyKeys.includes(key))return false;
 if(props.excludeKeys?.includes(key))return false;
 if(props.readonly && key==='parent_id')return false;
 if(genericDefaultsHidden.value && ['duration','duration_unit','parent_id'].includes(key))return false;
 if(['is_milestone','access_mode','allowed_roles'].includes(key))return false;
 if(!props.task && !props.readonly && ['dependencies','successors'].includes(key))return false;
 if(isFixedTaskField(key))return true;
 if(props.readonly && !type.value?.creation_form?.detail_visible && type.value?.detail_fields
    && !key.startsWith('field:') && !type.value.detail_fields.includes(key))return false;
 return taskFieldVisible(type.value,key,props.task||props.readonly?'detail':'creation');
}
function mandatory(key:string){if(props.readonly)return false;if(['title','type_id'].includes(key))return true;return !props.task&&!props.readonly&&!!type.value?.creation_form?.required.includes(key)}
const parentTask=computed(()=>{
 const id=form.value.parent_id;
 if(!id)return null;
 return props.task?.parent_task || props.project.tasks.find(task=>task.id===id) || null;
});
function openParent(event:MouseEvent){
 if(parentTask.value && props.openLinked){
  event.preventDefault();
  props.openLinked(parentTask.value.id);
 }
}
const displayedFields=computed(()=>(type.value?.fields||[]).filter(f=>f.key!=='wt_source'&&!(props.task&&props.readonly&&f.name==='编号')&&shown('field:'+f.key)).map(f=>({...f,required:f.required||mandatory('field:'+f.key)})));
const layout=computed(()=>taskFormLayout(type.value || {fields:[]}));
const fieldKeys=computed(()=>(props.onlyKeys || layout.value.map(item=>item.key)).filter(key=>shown(key)&&(!key.startsWith('field:')||displayedFields.value.some(field=>'field:'+field.key===key))));
const gridStyle=computed(()=>props.onlyKeys?(props.onlyKeys.length===1?{gridTemplateColumns:'minmax(0,1fr)'}:{}):{gridTemplateColumns:'repeat(12,minmax(0,1fr))',containerType:'inline-size',containerName:'task-form-layout'});
function fieldStyle(key:string){if(props.onlyKeys)return {};return {'--task-field-span':String(12/(layout.value.find(item=>item.key===key)?.columns || 2))};}
const people=computed(()=>state.users.filter(u=>u.active || u.id===form.value.owner || (form.value.participants||[]).includes(u.id)));
const activeField=ref(''),inlineBusy=ref(false);let original:unknown;
const protectedFields=new Set(['parent_id','dependencies','successors','access_mode','allowed_roles','is_milestone']);
function canInline(key:string){return !!props.readonly && !!props.editable && key!=='type_id';}
function isReadOnly(key:string){return !!props.readonly && (activeField.value!==key || inlineBusy.value);}
async function startField(key:string,event:MouseEvent){
 if(!canInline(key) || activeField.value===key)return;
 const element=event.currentTarget as HTMLElement;
 const begin=async()=>{original=JSON.parse(JSON.stringify((form.value as Record<string,unknown>)[key] ?? null));activeField.value=key;await nextTick();await focusField(element);};
 if(inline)await inline.activate({element,save:saveInline,cancel:cancelField},begin);else await begin();
}
function cancelField(){if(inlineBusy.value)return;(form.value as Record<string,unknown>)[activeField.value]=original;activeField.value='';inline?.release();}
async function saveInline(explicit=false){
 if(!activeField.value)return true;
 if(inlineBusy.value)return false;
 if(!props.saveField || media?.uploads.value)return false;
 const key=activeField.value,value=(form.value as Record<string,unknown>)[key];
 if(JSON.stringify(value ?? null)===JSON.stringify(original)){activeField.value='';inline?.release();return true;}
 if(key==='description' && !explicit)return false;
 inlineBusy.value=true;
 try{await props.saveField(key,value);activeField.value='';inline?.release();return true;}
 catch(error){ElMessage.error(error instanceof Error?error.message:'保存失败，请重试');return false;}
 finally{inlineBusy.value=false;}
}
async function choiceChanged(key:string){if(!canInline(key) || activeField.value!==key)return;await nextTick();if(inline)await inline.commit();else await saveInline();}
</script>
<template><div class="form-grid" :class="{'task-mixed-form-grid':!onlyKeys}" :style="gridStyle"><template v-for="key in fieldKeys" :key="key">
        <el-form-item v-if="key==='title'" :style="fieldStyle('title')" :required="mandatory('title')" label="任务标题" prop="title" class="full"
           :class="{'inline-editable-field':canInline('title'),'inline-field-active':activeField==='title'}" @click="startField('title',$event)"><template #label><span>任务标题</span></template><div v-if="readonly&&activeField!=='title'" class="task-title-display">{{form.title}}</div><el-input v-else v-model="form.title" :disabled="isReadOnly('title')" /></el-form-item><el-form-item v-if="key==='type_id'" :style="fieldStyle('type_id')" :required="mandatory('type_id')" label="任务类型" prop="type_id"
           :class="{'inline-editable-field':canInline('type_id'),'inline-field-active':activeField==='type_id'}" @click="startField('type_id',$event)"><template #label><span>任务类型</span></template><el-select
            v-model="form.type_id"
            :disabled="(!!task) || isReadOnly('type_id')"
            @change="emit('change-type')"
            ><el-option
              v-for="t in project.types.filter(t=>readonly||(!(project.disabled_task_type_ids||[]).includes(t.id)&&(project.creatable_type_ids?.includes(t.id)||project.can_manage)))"
              :key="t.id"
              :label="t.name"
              :value="t.id" /></el-select></el-form-item><el-form-item v-if="key==='status'" :required="mandatory('status')" label="任务状态" prop="status" class="task-status-field" :style="fieldStyle('status')"
           :class="{'inline-editable-field':canInline('status'),'inline-field-active':activeField==='status'}" @click="startField('status',$event)"><template #label><span>任务状态</span></template><TaskStateSelect v-model="form.status" :states="type?.states" @change="choiceChanged('status')"
             :disabled="isReadOnly('status')" :disabled-state-ids="task ? type?.states.find(origin=>origin.id===task?.status)?.reject_status_ids : []"/></el-form-item><el-form-item v-if="key==='owner'" :style="fieldStyle('owner')" :required="mandatory('owner')" label="负责人" prop="owner"
           :class="{'inline-editable-field':canInline('owner'),'inline-field-active':activeField==='owner'}" @click="startField('owner',$event)"><template #label><span>负责人</span></template><span v-if="readonly&&!form.owner&&activeField!=='owner'" class="task-empty-owner" aria-label="未设置负责人"><el-avatar :size="22" class="task-empty-owner-avatar"><el-icon><User/></el-icon></el-avatar></span><UserSelect v-else v-model="form.owner" @change="choiceChanged('owner')" :users="people" :project-member-ids="[project.owner,...Object.keys(project.members)]" clearable :placeholder="readonly?'':'待认领'" :disabled="isReadOnly('owner')" aria-label="负责人"/></el-form-item><el-form-item v-if="key==='line_ids'" :style="fieldStyle('line_ids')" :required="mandatory('line_ids')" label="计划线" :class="{'inline-editable-field':canInline('line_ids'),'inline-field-active':activeField==='line_ids'}" @click="startField('line_ids',$event)"><template #label><span>计划线</span></template><el-select v-model="form.line_ids" multiple clearable :disabled="isReadOnly('line_ids')"><el-option v-for="line in project.lines || []" :key="line.id" :label="line.name" :value="line.id" /></el-select></el-form-item><el-form-item v-if="key==='is_milestone'" :style="fieldStyle('is_milestone')" :required="mandatory('is_milestone')" label="里程碑" :class="{'inline-editable-field':canInline('is_milestone'),'inline-field-active':activeField==='is_milestone'}" @click="startField('is_milestone',$event)"><template #label><span>里程碑</span></template><el-switch v-model="form.is_milestone" :disabled="isReadOnly('is_milestone')" /></el-form-item><el-form-item v-if="key==='participants'" :style="fieldStyle('participants')" :required="mandatory('participants')" label="参与人"
           :class="{'inline-editable-field':canInline('participants'),'inline-field-active':activeField==='participants'}" @click="startField('participants',$event)"><template #label><span>参与人</span></template><UserSelect v-model="form.participants" :users="people" :project-member-ids="[project.owner,...Object.keys(project.members)]" multiple clearable :disabled="isReadOnly('participants')" aria-label="参与人"/></el-form-item><el-form-item v-if="key==='start'" :style="fieldStyle('start')" :required="mandatory('start')" label="开始时间"
           :class="{'inline-editable-field':canInline('start'),'inline-field-active':activeField==='start'}" @click="startField('start',$event)"><template #label><span>开始时间</span></template><button v-if="canInline('start') && activeField !== 'start'" type="button" class="due-edit-trigger" aria-label="编辑开始时间">
             <el-icon aria-hidden="true"><Clock /></el-icon>
             <span>{{ form.start?.replace('T',' ').slice(0,16) || '未设置' }}</span>
           </button><TaskDatePicker v-else v-model="form.start" label="开始时间" :disabled="isReadOnly('start')" /></el-form-item><el-form-item v-if="key==='due'" :style="fieldStyle('due')" :required="mandatory('due')" label="截止时间"
           :class="{'inline-editable-field':canInline('due'),'inline-field-active':activeField==='due'}" @click="startField('due',$event)"><template #label><span>截止时间</span></template><button v-if="canInline('due') && activeField !== 'due'" type="button" class="due-edit-trigger" :aria-label="'编辑截止时间' + (dueTone ? '，' + deadlineLabel(dueTone) : '')" :title="deadlineLabel(dueTone)">
             <el-icon aria-hidden="true"><Clock /></el-icon>
             <span :class="dueTone">{{ form.due?.replace('T',' ').slice(0,16) || '未设置' }}</span>
           </button><span v-else-if="readonly && task && !canInline('due')" :class="dueTone" :title="deadlineLabel(dueTone)">{{ form.due?.replace('T',' ').slice(0,16) || '未设置' }}</span><TaskDatePicker v-else v-model="form.due" label="截止时间" end :disabled="isReadOnly('due')" /></el-form-item><el-form-item v-if="key==='duration'" :style="fieldStyle('duration')" :required="mandatory('duration')" label="标准执行时间"
           :class="{'inline-editable-field':canInline('duration'),'inline-field-active':activeField==='duration'}" @click="startField('duration',$event)"><template #label><span>标准执行时间</span></template><el-input-number v-model="form.duration" :min="0.01" :disabled="isReadOnly('duration')" /></el-form-item><el-form-item v-if="key==='duration_unit'" :style="fieldStyle('duration_unit')" :required="mandatory('duration_unit')" label="工期单位"
           :class="{'inline-editable-field':canInline('duration_unit'),'inline-field-active':activeField==='duration_unit'}" @click="startField('duration_unit',$event)"><template #label><span>工期单位</span></template><el-select v-model="form.duration_unit" @change="choiceChanged('duration_unit')"
             :disabled="isReadOnly('duration_unit')"><el-option label="工作日" value="days" /><el-option
              label="小时"
              value="hours" /></el-select></el-form-item><el-form-item v-if="key==='priority'" :style="fieldStyle('priority')" :required="mandatory('priority')" label="优先级"
           :class="{'inline-editable-field':canInline('priority'),'inline-field-active':activeField==='priority'}" @click="startField('priority',$event)"><template #label><span>优先级</span></template><el-select v-model="form.priority" @change="choiceChanged('priority')" clearable placeholder="未设置"
             :disabled="isReadOnly('priority')"><template #label><PriorityDisplay :value="form.priority" :type="type"/></template><el-option
              v-for="(label, key) in priorityLabels(type)"
              :key="key"
              :label="label"
              :value="key"><PriorityDisplay :value="key" :type="type"/></el-option></el-select></el-form-item><el-form-item v-if="key==='iteration'" :style="fieldStyle('iteration')" :required="mandatory('iteration')" label="迭代"
           :class="{'inline-editable-field':canInline('iteration'),'inline-field-active':activeField==='iteration'}" @click="startField('iteration',$event)"><template #label><span>迭代</span></template><el-select v-model="form.iteration" @change="choiceChanged('iteration')" clearable
             :disabled="isReadOnly('iteration')"><el-option
              v-for="i in suggestedIterations(
                project.iteration_details ||
                  project.iterations.map((name) => ({
                    id: name,
                    name,
                    status: 'planned',
                  })),
              )"
              :key="i.id"
              :label="i.name + ' · ' + iterationStates[i.status]"
              :value="i.name" /></el-select></el-form-item><el-form-item v-if="key==='parent_id'" :style="fieldStyle('parent_id')" :required="mandatory('parent_id')" label="父任务"
           :class="{'inline-editable-field':canInline('parent_id'),'inline-field-active':activeField==='parent_id'}" @click="startField('parent_id',$event)"><template #label><span>父任务</span></template><a v-if="props.readonly&&activeField!=='parent_id'&&parentTask" class="parent-task-link" :href="'#/project/'+props.project.id+'?task='+parentTask.id"
          :title="'跳转到父任务：'+parentTask.title" @click.stop="openParent">{{ parentTask.title }}</a
        ><span v-else-if="props.readonly&&activeField!=='parent_id'" class="parent-task-empty">未设置</span
        ><el-select
            v-else
            v-model="form.parent_id"
            clearable
            filterable
            placeholder="无父任务"
             :disabled="isReadOnly('parent_id')"><el-option
              v-for="parent in project.tasks.filter((t) => t.id !== form.id)"
              :key="parent.id"
              :value="parent.id"
              :label="parent.title" /></el-select></el-form-item><el-form-item v-if="key==='dependencies'" :style="fieldStyle('dependencies')" :required="mandatory('dependencies')" label="前置任务"
           :class="{'inline-editable-field':canInline('dependencies'),'inline-field-active':activeField==='dependencies'}" @click="startField('dependencies',$event)"><template #label><span>前置任务</span></template><el-select
            v-model="form.dependencies"
            multiple
            :disabled="isReadOnly('dependencies')"
            ><el-option
              v-for="t in project.tasks.filter((t) => t.id !== form.id)"
              :key="t.id"
              :label="t.title"
              :value="t.id" /></el-select></el-form-item><el-form-item v-if="key==='successors'" :style="fieldStyle('successors')" :required="mandatory('successors')" label="后置任务"
           :class="{'inline-editable-field':canInline('successors'),'inline-field-active':activeField==='successors'}" @click="startField('successors',$event)"><template #label><span>后置任务</span></template><el-select
            v-model="form.successors"
            multiple
            :disabled="isReadOnly('successors')"
            ><el-option
              v-for="t in project.tasks.filter((t) => t.id !== form.id)"
              :key="t.id"
              :label="t.title"
              :value="t.id" /></el-select></el-form-item><el-form-item v-if="key==='access_mode'" :style="fieldStyle('access_mode')" :required="mandatory('access_mode')" label="访问模式"
           :class="{'inline-editable-field':canInline('access_mode'),'inline-field-active':activeField==='access_mode'}" @click="startField('access_mode',$event)"><template #label><span>访问模式</span></template><el-select v-model="form.access_mode" :disabled="isReadOnly('access_mode')"
            ><el-option label="公开模式 · 遵循项目角色权限" value="inherit" /><el-option
              label="隐私模式 · 仅负责人、参与人及项目拥有者"
              value="private" /></el-select></el-form-item><el-form-item v-if="key==='allowed_roles'" :style="fieldStyle('allowed_roles')" :required="mandatory('allowed_roles')" label="指定项目角色"
           :class="{'inline-editable-field':canInline('allowed_roles'),'inline-field-active':activeField==='allowed_roles'}" @click="startField('allowed_roles',$event)"><template #label><span>指定项目角色</span></template><el-select
            v-model="form.allowed_roles"
            multiple
            :disabled="isReadOnly('allowed_roles')"
            ><el-option
              v-for="(r, key) in project.roles"
              :key="key"
              :label="r.name"
              :value="key" /></el-select></el-form-item><el-form-item v-if="key==='tags'" :style="fieldStyle('tags')" :required="mandatory('tags')" label="标签" class="full"
           :class="{'inline-editable-field':canInline('tags'),'inline-field-active':activeField==='tags'}" @click="startField('tags',$event)"><template #label><span>标签</span></template><LabelTags v-if="isReadOnly('tags')" :values="form.tags" :labels="project.label_schemes?.[form.type_id || '']?.labels"/><LabelSelect v-else v-model="form.tags" :scheme="project.label_schemes?.[form.type_id || '']"/></el-form-item><el-form-item v-if="key==='description'" :style="fieldStyle('description')" :required="mandatory('description')" label="任务描述" class="full"
           :class="{'inline-editable-field':canInline('description'),'inline-field-active':activeField==='description'}" @click="startField('description',$event)"><template #label><span>任务描述</span></template><slot name="description"><RichTextContent v-if="readonly && activeField!=='description'" :value="form.description" image-preview/><RichTextEditor v-else v-model="form.description" label="任务描述" /></slot><div v-if="readonly && activeField==='description'" class="inline-field-actions" @click.stop><el-button type="primary" :loading="inlineBusy" :disabled="!!media?.uploads.value" @click="saveInline(true)">保存</el-button><el-button :disabled="inlineBusy" @click="cancelField">取消</el-button></div></el-form-item>
      <DynamicFields v-if="key.startsWith('field:')" class="task-custom-field" :style="fieldStyle(key)"
        :definitions="displayedFields.filter(f=>'field:'+f.key===key).map(f=>({...f,layout_columns:1}))"
        :disabled="readonly" :inline-edit="editable"
        :save-field="saveField ? (field:string,value:unknown)=>saveField!('field:'+field,value) : undefined"
        :model-value="form.fields || {}" @update:model-value="v=>form.fields=v" />
      </template></div>
      <el-alert v-if="!readonly && !!task"
        title="前置任务提前完成时，后续任务将按工作日历和标准工期自动提前。隐私任务仅负责人、参与人和项目拥有者可见。"
        type="info"
        :closable="false"
        style="margin-bottom: 20px" /></template>

<style scoped>
.task-title-display{width:100%;min-width:0;min-height:36px;box-sizing:border-box;padding:4px 0;font-size:20px;font-weight:600;line-height:28px;white-space:pre-wrap;overflow-wrap:anywhere;text-align:left}

.task-empty-owner{display:inline-flex;align-items:center;min-height:32px}.task-empty-owner-avatar{background:var(--el-fill-color-light);color:var(--el-text-color-placeholder);border:1px solid var(--el-border-color-light)}

.task-mixed-form-grid > .el-form-item,.task-mixed-form-grid > .task-custom-field {grid-column:span var(--task-field-span,6);min-width:0;}
.task-mixed-form-grid > .task-custom-field {align-self:start;margin:0;}
@container task-form-layout (max-width:520px){.task-mixed-form-grid > .el-form-item,.task-mixed-form-grid > .task-custom-field{grid-column:1 / -1;}}
@media(max-width:520px){.task-mixed-form-grid > .el-form-item,.task-mixed-form-grid > .task-custom-field{grid-column:1 / -1;}}

.due-edit-trigger, .start-edit-trigger {display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:0 10px;border:0;background:transparent;color:var(--el-text-color-primary);font:inherit;text-align:left;cursor:pointer;}
.inline-editable-field {position:relative;border:1px solid transparent;border-radius:5px;padding:6px;margin:-6px;cursor:pointer;}
.parent-task-link{color:var(--el-color-primary);cursor:pointer;text-decoration:none;}
.parent-task-link:hover{text-decoration:underline;}
.parent-task-empty{color:var(--el-text-color-placeholder);}
.inline-editable-field:hover {border-color:var(--el-border-color);background:var(--el-fill-color-extra-light);}
.inline-field-active {border-color:var(--el-color-primary);cursor:default;}
.inline-field-pencil {opacity:0;border:0;background:transparent;color:var(--el-color-primary);cursor:pointer;margin-left:8px;font-size:16px;}
.inline-editable-field:hover .inline-field-pencil,.inline-field-pencil:focus-visible {opacity:1;}
.inline-field-actions {display:flex;gap:6px;width:100%;margin-top:8px;}.inline-field-actions .el-button {margin:0;}
.inline-editable-field:not(.inline-field-active) :deep(.is-disabled){pointer-events:none;}
.inline-editable-field:not(.inline-field-active) :deep(.el-input__wrapper),.inline-editable-field:not(.inline-field-active) :deep(.el-select__wrapper){background:transparent;box-shadow:none;}
.inline-editable-field:not(.inline-field-active) :deep(input),.inline-editable-field:not(.inline-field-active) :deep(.el-select__selected-item){-webkit-text-fill-color:var(--el-text-color-primary);color:var(--el-text-color-primary);cursor:pointer;}
</style>

<style scoped>
/* 激活后仅由 Element Plus 输入框绘制编辑边框。 */
.inline-field-active{border-color:transparent!important;background:transparent!important}
</style>

<style scoped>
.inline-editable-field,.inline-editable-field:hover,.inline-field-active{border-color:transparent!important;background:transparent!important}
</style>
