<script setup lang="ts">
import { computed,ref } from 'vue';
import { state } from '../store';
import UserDisplay from './UserDisplay.vue';
import type { DisplayUser } from './UserDisplay.vue';
import UserOrganization from './UserOrganization.vue';
import TaskCellOptions from './TaskCellOptions.vue';
import {userSelectionValue} from '../utils/userSelection';

defineOptions({inheritAttrs:false});
type SelectUser = DisplayUser & {id:string;active?:number|boolean;directory_status?:string;department?:string;ding_id?:string|null};
const props=withDefaults(defineProps<{
  modelValue?:string|string[]|null;
  users?:SelectUser[];
  extraUsers?:SelectUser[];
  disabledIds?:string[];
  multiple?:boolean;
  projectMemberIds?:string[];
  showUsername?:boolean;
  placeholder?:string;
  includeCurrentViewer?:boolean;
  panel?:boolean;
  disabled?:boolean;
}>(),{placeholder:'选择人员'});
const emit=defineEmits<{'update:modelValue':[value:string|string[]|null]}>();
const selected=computed(()=>Array.isArray(props.modelValue)?props.modelValue:props.modelValue?[props.modelValue]:[]);
const options=computed(()=>{
  const available=props.users || state.users.filter(user=>user.active);
  const result=[...(props.extraUsers||[]),...available];
  for(const id of selected.value){
    if(!result.some(user=>user.id===id)){
      const retained=state.users.find(user=>user.id===id);
      if(retained)result.push(retained);
    }
  }
  return [...new Map(result.map(user=>[user.id,user])).values()];
});
const scope=ref('members'),query=ref('');
const organization=ref<{source:string;departments?:string[]}>({source:'all'});
const memberIds=computed(()=>new Set(props.projectMemberIds||[]));
const scopeOptions=computed(()=>options.value.filter(user=>user.active!==false&&user.active!==0&&!['deleted','disabled'].includes(user.directory_status||'')&&(!props.projectMemberIds||(scope.value==='members')===memberIds.value.has(user.id))));
const showOrganization=computed(()=>!props.projectMemberIds||scope.value==='others');
function inOrganization(user:SelectUser){if(!showOrganization.value||organization.value.source==='all')return true;const ids=String(user.department||'').split(/[,，;；]/).map(id=>id.trim()).filter(Boolean);if(organization.value.departments)return ids.some(id=>organization.value.departments!.includes(id));if(organization.value.source==='ding')return !!user.ding_id||!!ids.length;if(organization.value.source==='ding-unassigned')return !!user.ding_id&&!ids.length;return !user.ding_id&&!ids.length;}
const visibleOptions=computed(()=>scopeOptions.value.filter(user=>inOrganization(user)&&(!query.value||[user.name,user.username||''].join(' ').toLocaleLowerCase().includes(query.value.toLocaleLowerCase()))));
const retainedOptions=computed(()=>options.value.filter(user=>selected.value.includes(user.id)&&!visibleOptions.value.some(visible=>visible.id===user.id)));
const panelOptions=computed(()=>[...(props.includeCurrentViewer?[{value:'@me',label:'我'}]:[]),...visibleOptions.value.map(user=>({value:user.id,label:props.showUsername&&user.username?user.name+' · '+user.username:user.name,disabled:props.disabledIds?.includes(user.id)}))]);
function opened(visible:boolean){if(visible){scope.value='members';query.value='';organization.value={source:'all'};}}
function update(value:string|string[]|null|undefined){emit('update:modelValue',userSelectionValue(value,props.multiple));}
function person(id:unknown){return options.value.find(user=>user.id===String(id));}
</script>

<template>
  <div v-if="panel" class="user-select user-picker-panel" v-bind="$attrs">
    <div class="user-picker-header" @click.stop @keydown.stop><el-tabs v-if="projectMemberIds" v-model="scope" class="user-scope-tabs"><el-tab-pane label="项目成员" name="members"/><el-tab-pane label="非项目成员" name="others"/></el-tabs><UserOrganization v-if="showOrganization" :users="scopeOptions" picker @select="organization=$event"/></div>
    <TaskCellOptions :model-value="modelValue" :options="panelOptions" label="人员" :multiple="multiple" :disabled="disabled" clearable @update:model-value="update"><template #option="{option}"><span v-if="option.value==='@me'">我</span><UserDisplay v-else :user="person(option.value)" :show-username="showUsername" :size="24"/></template></TaskCellOptions>
  </div>
  <el-select v-else class="user-select" v-bind="$attrs" :model-value="modelValue" :multiple="multiple" :disabled="disabled" :placeholder="placeholder" filterable :filter-method="value=>query=value" @visible-change="opened"
    @update:model-value="update">
    <template #header><div class="user-picker-header" @click.stop @keydown.stop><el-tabs v-if="projectMemberIds" v-model="scope" class="user-scope-tabs"><el-tab-pane label="项目成员" name="members"/><el-tab-pane label="非项目成员" name="others"/></el-tabs><UserOrganization v-if="showOrganization" :users="scopeOptions" picker @select="organization=$event"/></div></template>
    <template #label="{value,label}"><span v-if="includeCurrentViewer&&value==='@me'">我</span><UserDisplay v-else :user="person(value)" :user-id="String(value)" :fallback="label" :size="22" /></template>
    <el-option v-if="includeCurrentViewer&&(!query||'我'.includes(query))" value="@me" label="我" />
    <el-option v-for="user in visibleOptions" :key="user.id" :value="user.id" :label="showUsername&&user.username?user.name+' · '+user.username:user.name"
      :disabled="disabledIds?.includes(user.id)">
      <UserDisplay :user="user" :show-username="showUsername" :size="24" />
    </el-option>
    <el-option v-for="user in retainedOptions" :key="user.id" :value="user.id" :label="user.name" disabled style="display:none"/>
  </el-select>
</template>

<style scoped>
.user-select {min-width:0}
.user-picker-header{min-width:280px;max-width:min(400px,calc(100vw - 64px))}
.user-scope-tabs :deep(.el-tabs__header){margin:0}.user-scope-tabs :deep(.el-tabs__item){height:32px;font-size:13px}.user-scope-tabs :deep(.el-tabs__content){display:none}
.user-select :deep(.el-select__tags-text) {display:inline-flex;align-items:center;max-width:100%}
.user-select :deep(.el-select__selected-item) {max-width:100%}
</style>
