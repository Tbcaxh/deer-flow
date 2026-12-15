<script setup lang="ts">
import {vSortDrop,moveAtBoundary} from "../utils/sortDrop";
import {ref,computed,onMounted} from 'vue';
import {useRoute,useRouter,onBeforeRouteLeave} from 'vue-router';
import {ElMessageBox} from 'element-plus';
import {Plus,Delete,View,Check,Back,Rank,ArrowUp,ArrowDown} from '@element-plus/icons-vue';
import {api,run} from '../api';
import {state,clone,refresh,canManage} from '../store';
import type {TaskType,FieldDef,FieldRow,Task,Project,TaskFormLayoutItem,TaskFormConfig} from '../types';
import FieldDataSource from '../components/FieldDataSource.vue';
import DynamicFields from '../components/DynamicFields.vue';
import TaskFormFields from '../components/TaskFormFields.vue';
import {nativeTaskFields,fixedTaskFields,isFixedTaskField,taskFormLayout,defaultFieldColumns,withTaskFormLayout,withNativeFieldVisibility} from '../utils/taskFormLayout';
const route=useRoute(),router=useRouter();
const type=ref<TaskType>(),library=ref<{id:string;definition:FieldDef;active:number}[]>([]),fields=ref<FieldDef[]>([]),layout=ref<TaskFormLayoutItem[]>([]);
const selected=ref(''),search=ref(''),sample=ref<FieldRow>({}),preview=ref(false),busy=ref(false),saved=ref(''),dragged=ref(''),dragSource=ref('');
const previewTask=ref<Partial<Task>&{successors:string[]}>({successors:[]});
const current=computed(()=>fields.value.find(f=>'field:'+f.key===selected.value));
const currentNative=computed(()=>nativeTaskFields.find(([key])=>key===selected.value));
const currentLayout=computed(()=>layout.value.find(item=>item.key===selected.value));
const currentIndex=computed(()=>layout.value.findIndex(item=>item.key===selected.value));
const optionRenames=ref<Record<string,Record<string,string>>>({});
const nativeVisibilityChanges=ref<Record<string,boolean>>({});
const protectedNative=new Set<string>(fixedTaskFields);
const specialNative=new Set(['is_milestone','access_mode','allowed_roles','dependencies','successors','parent_id']);
const availableNative=computed(()=>nativeTaskFields.filter(([key,name])=>!specialNative.has(key)&&!layout.value.some(item=>item.key===key)&&name.includes(search.value)));
const dirty=computed(()=>snapshot()!==saved.value);
const editable=computed(()=>canManage('types')&&type.value?.category!=='系统内置'&&type.value?.name!=='通用任务');
const available=computed(()=>library.value.filter(a=>a.active&&a.definition.name.includes(search.value)&&!fields.value.some(f=>f.key===a.definition.key)));
function snapshot(){return JSON.stringify({fields:fields.value,layout:layout.value,nativeVisibilityChanges:nativeVisibilityChanges.value});}
function config(base:TaskFormConfig|null|undefined=type.value?.creation_form,applyNativeChanges=true){
  const result=withTaskFormLayout(base,fields.value,layout.value);
  const additions=fields.value.filter(f=>f.required||!type.value?.fields.some(old=>old.key===f.key)).map(f=>'field:'+f.key);
  result.visible=[...new Set([...result.visible,...additions])];
  if(result.detail_visible)result.detail_visible=[...new Set([...result.detail_visible,...additions])];
  return applyNativeChanges?withNativeFieldVisibility(result,nativeVisibilityChanges.value):result;
}
const nativeValidationRules=computed(()=>Object.fromEntries(['title','type_id','status','owner'].map(key=>[key,[{
  required:['title','type_id'].includes(key)||config().required.includes(key),
  message:'请填写'+(nativeTaskFields.find(([native])=>native===key)?.[1]||'此字段'),trigger:['blur','change'],
}]])));
const previewProject=computed(()=>({id:'form-preview',owner:state.me?.id||'',members:{},tasks:[],iterations:[],types:type.value?[{...type.value,fields:fields.value,creation_form:config()}]:[],creatable_type_ids:type.value?[type.value.id]:[],can_manage:true} as unknown as Project));
const canvasProject=computed(()=>({...previewProject.value,types:previewProject.value.types.map(item=>({...item,creation_form:null}))}));
function itemName(key:string){return key.startsWith('field:')?fields.value.find(f=>'field:'+f.key===key)?.name||'未命名属性':nativeTaskFields.find(([native])=>native===key)?.[1]||key;}
async function load(){
  const [types,attributes]=await Promise.all([api<TaskType[]>('/types'),api<typeof library.value>('/task-attributes')]);
  type.value=types.find(t=>t.id===route.params.id);
  if(!type.value)throw new Error('任务类型不存在或无访问权限');
  library.value=attributes;optionRenames.value={};fields.value=clone(type.value.fields);nativeVisibilityChanges.value={};layout.value=taskFormLayout(type.value).filter(item=>!specialNative.has(item.key)&&(item.key.startsWith('field:')||protectedNative.has(item.key)||!type.value?.creation_form||type.value.creation_form.visible.includes(item.key)));
  saved.value=snapshot();selected.value=layout.value[0]?.key||'';resetSample();
}
onMounted(()=>run(load));
function addNative(key:string,index=layout.value.length){
  if(!editable.value||busy.value||specialNative.has(key)||!nativeTaskFields.some(([id])=>id===key)||layout.value.some(item=>item.key===key))return;
  layout.value.splice(index,0,{key,columns:defaultFieldColumns(key,fields.value)});nativeVisibilityChanges.value[key]=true;selected.value=key;
}
function add(id:string,index=layout.value.length){
  if(!editable.value||busy.value)return;
  const attribute=library.value.find(a=>a.id===id);
  if(!attribute||fields.value.some(f=>f.key===attribute.definition.key))return;
  const field={...clone(attribute.definition),attribute_id:attribute.id,required:false};
  fields.value.push(field);selected.value='field:'+field.key;
  layout.value.splice(index,0,{key:selected.value,columns:defaultFieldColumns(selected.value,fields.value)});
}
function clearDrag(){dragged.value='';dragSource.value='';}
function drop(target?:string,after=false){
 try{
  if(!editable.value||busy.value||protectedNative.has(dragged.value)||target&&protectedNative.has(target))return;
  const targetIndex=target?layout.value.findIndex(item=>item.key===target):-1;
  const index=targetIndex<0?layout.value.length:targetIndex+(after?1:0);
  if(dragSource.value==='native')addNative(dragged.value,index);
  else if(dragSource.value==='library')add(dragged.value,index);
  else{const source=layout.value.find(item=>item.key===dragged.value),destination=layout.value.find(item=>item.key===target);if(!source)return;layout.value=destination?moveAtBoundary(layout.value,source,destination,after):[...layout.value.filter(item=>item!==source),source];selected.value=source.key;}
 }finally{clearDrag();}
}
function move(key:string,offset:number){
  const from=layout.value.findIndex(item=>item.key===key),to=from+offset;
  if(!editable.value||busy.value||from<0||to<0||to>=layout.value.length||protectedNative.has(key)||protectedNative.has(layout.value[to]!.key))return;
  const item=layout.value.splice(from,1)[0]!;layout.value.splice(to,0,item);selected.value=key;
}
function renameOption(previous:string,next:string){
  const field=current.value;
  if(!field?.options || field.data_source_id)return;
  const original=type.value?.fields.find(item=>item.key===field.key);
  const renames=optionRenames.value[field.key]??{};
  const originalName=Object.keys(renames).find(key=>renames[key]===previous)??previous;
  if(original?.options?.includes(originalName)){
    if(originalName===next)delete renames[originalName];
    else renames[originalName]=next;
    optionRenames.value[field.key]=renames;
  }
  field.options=field.options.map(option=>option===previous?next:option);
}
function applicableOptionRenames(ordered:FieldDef[]){
  return Object.fromEntries(ordered.filter(field=>!field.data_source_id).flatMap(field=>{
    const options=field.options||[];
    const entries=Object.entries(optionRenames.value[field.key]||{}).filter(([old,next])=>!options.includes(old)&&options.includes(next));
    return entries.length?[[field.key,Object.fromEntries(entries)]]:[];
  }));
}
function adopt(){
  const field=current.value,attribute=library.value.find(a=>a.id===field?.attribute_id);
  if(!field||!attribute)return;
  delete optionRenames.value[field.key];
  fields.value[fields.value.indexOf(field)]={...clone(attribute.definition),attribute_id:attribute.id,required:field.required,layout_columns:field.layout_columns,columns:attribute.definition.columns?.map(col=>({...clone(col),required:field.columns?.find(old=>old.key===col.key)?.required||false}))};
}
function remove(){
  if(!editable.value||busy.value||!currentLayout.value||protectedNative.has(selected.value))return;
  if(currentNative.value)nativeVisibilityChanges.value[selected.value]=false;
  else if(current.value){delete optionRenames.value[current.value.key];fields.value=fields.value.filter(f=>'field:'+f.key!==selected.value);}
  else return;
  layout.value=layout.value.filter(item=>item.key!==selected.value);selected.value=layout.value[0]?.key||'';
}
function setColumns(columns:number){if(currentLayout.value&&!protectedNative.has(selected.value))currentLayout.value.columns=columns;if(current.value)current.value.layout_columns=columns;}
function setAllColumns(columns:number){for(const item of layout.value)if(!protectedNative.has(item.key))item.columns=columns;for(const field of fields.value)field.layout_columns=columns;}
function resetSample(){
  previewTask.value={title:'',type_id:type.value?.id,status:type.value?.states[0]?.id,owner:'',participants:[],start:'',due:'',priority:'normal',line_ids:[],tags:[],description:'',iteration:'',parent_id:null,duration:1,duration_unit:'days',dependencies:[],successors:[],access_mode:'inherit',allowed_roles:[],fields:{}};
  sample.value=Object.fromEntries(fields.value.filter(f=>f.type==='table').map(f=>[f.key,[{}]]));
}
async function save(){
  if(!type.value||!editable.value||busy.value)return;
  busy.value=true;
  try{await run(async()=>{
    const ordered=layout.value.filter(item=>item.key.startsWith('field:')).map(item=>fields.value.find(f=>'field:'+f.key===item.key)!).filter(Boolean);
    await api('/types/'+type.value!.id,'PATCH',{...type.value,fields:ordered,option_renames:applicableOptionRenames(ordered),creation_form:config(),form_templates:type.value!.form_templates?.map(page=>({...page,config:page.id===type.value!.active_form_template&&Object.keys(nativeVisibilityChanges.value).length?config(page.config):page.config?config(page.config,false):null})),_version:type.value!._version});
    saved.value=snapshot();await refresh();await load();
  },'页面设计已保存');}finally{busy.value=false;}
}
async function leave(){
  if(dirty.value)try{await ElMessageBox.confirm('有尚未保存的页面设计，确认放弃修改？','离开设计器',{confirmButtonText:'放弃修改',cancelButtonText:'继续设计'});}catch{return false;}
  return true;
}
onBeforeRouteLeave(leave);
</script>
<template>
  <el-skeleton v-if="!type" :rows="8" animated/>
  <template v-else>
    <div class="section-head">
      <div><el-button :icon="Back" @click="router.push(type.project_id?'/project/'+type.project_id+'?tab=settings':'/admin/types')">返回任务类型</el-button><h1>{{type.name}} · 页面设计</h1></div>
      <div class="toolbar"><span class="muted">{{dirty?'有未保存修改':'已保存'}}</span><el-button :icon="View" @click="resetSample();preview=true">预览</el-button><el-button v-if="editable" type="primary" :icon="Check" :loading="busy" @click="save">保存设计</el-button></div>
    </div>
    <div class="type-designer">
      <aside class="panel">
        <h3>属性库</h3><el-input v-model="search" placeholder="搜索任务属性" clearable/>
        <p class="hint">点击加入，或拖入中间页面。移出的系统字段会在当前生效模板的新建和详情隐藏，可从这里恢复；已有任务值保留。</p>
        <h4>可恢复系统字段</h4>
        <div v-for="([key,name]) in availableNative" :key="key" class="designer-candidate" :draggable="editable&&!busy" @dragstart="dragged=key;dragSource='native'" @dragend="clearDrag">
          <span>{{name}}</span><el-button :icon="Plus" link :disabled="!editable||busy" :aria-label="'恢复系统字段'+name" @click="addNative(key)"/>
        </div>
        <p v-if="!availableNative.length" class="hint">系统字段均已在页面中。</p>
        <h4>可添加属性</h4>
        <div v-for="attribute in available" :key="attribute.id" class="designer-candidate" :draggable="editable&&!busy" @dragstart="dragged=attribute.id;dragSource='library'" @dragend="clearDrag">
          <span>{{attribute.definition.name}}</span><el-button :icon="Plus" link :disabled="!editable||busy" :aria-label="'添加'+attribute.definition.name" @click="add(attribute.id)"/>
        </div>
        <el-empty v-if="!available.length" description="暂无可添加属性" :image-size="64"/>
      </aside>
      <section class="panel designer-canvas">
        <h3>任务填写页面</h3>
        <p class="hint">标题、任务类型、状态、负责人、开始与截止时间固定在顶部。其他系统字段与扩展属性可混合排列。拖动手柄或使用上下按钮调整顺序，点击字段设置宽度。预览按生效模板显示字段；隐藏不清空已有值，详情标题与顶部摘要保持固定位置。</p>
        <div class="toolbar designer-layout-toolbar"><span>统一布局</span><el-button v-for="n in 4" :key="n" :disabled="!editable||busy" @click="setAllColumns(n)">每行 {{n}} 项</el-button></div>
        <div class="designer-fields-grid">
          <div v-for="(item,index) in layout" :key="item.key" class="designer-field" :style="{gridColumn:'span '+12/item.columns}" :class="{selected:selected===item.key}" @click="selected=item.key" v-sort-drop="{active:!!dragged&&editable&&!busy&&!protectedNative.has(item.key),drop:(_index,after)=>drop(item.key,after)}">
            <div class="designer-item-toolbar">
              <el-button class="designer-item-handle" :icon="Rank" :draggable="editable&&!busy&&!protectedNative.has(item.key)" :disabled="!editable||busy||protectedNative.has(item.key)" :aria-label="'拖动调整'+itemName(item.key)+'顺序'" title="拖动调整顺序" @dragstart.stop="dragged=item.key;dragSource='page'" @dragend="clearDrag"/>
              <span class="hint">{{item.key.startsWith('field:')?'扩展属性':'系统字段'}}</span>
              <el-button :icon="ArrowUp" :disabled="!editable||busy||protectedNative.has(item.key)||index===0||protectedNative.has(layout[index-1]!.key)" :aria-label="'上移'+itemName(item.key)" title="上移" @click.stop="move(item.key,-1)"/>
              <el-button :icon="ArrowDown" :disabled="!editable||busy||protectedNative.has(item.key)||index===layout.length-1" :aria-label="'下移'+itemName(item.key)" title="下移" @click.stop="move(item.key,1)"/>
            </div>
            <el-form label-position="top" :model="previewTask" :rules="nativeValidationRules">
              <DynamicFields v-if="item.key.startsWith('field:')" :definitions="fields.filter(f=>'field:'+f.key===item.key).map(f=>({...f,layout_columns:1}))" v-model="sample"/>
              <TaskFormFields v-else :model="previewTask" :project="canvasProject" :only-keys="[item.key]"/>
            </el-form>
          </div>
        </div>
        <div class="designer-dropzone" v-sort-drop="{active:!!dragged&&editable&&!busy,drop:()=>drop()}">从左侧添加属性，或拖到此处排在最后</div>
      </section>
      <aside class="panel">
        <h3>字段配置</h3>
        <template v-if="currentLayout">
          <p>{{current?.name||currentNative?.[1]}}</p>
          <el-form label-position="top"><el-form-item label="字段宽度"><el-select :model-value="currentLayout.columns" :disabled="!editable||busy||protectedNative.has(selected)" aria-label="字段宽度" @update:model-value="setColumns"><el-option v-for="n in 4" :key="n" :value="n" :label="'每行 '+n+' 项'"/></el-select></el-form-item></el-form>
          <div class="toolbar"><el-button :icon="ArrowUp" :disabled="!editable||busy||protectedNative.has(selected)||currentIndex===0||currentIndex>0&&protectedNative.has(layout[currentIndex-1]!.key)" @click="move(selected,-1)">上移</el-button><el-button :icon="ArrowDown" :disabled="!editable||busy||protectedNative.has(selected)||currentIndex===layout.length-1" @click="move(selected,1)">下移</el-button></div>
          <template v-if="current">
            <FieldDataSource v-if="current.type==='select'" :field="current" :disabled="!editable||busy" rename-options @rename="renameOption" @update="patch=>{if(patch.data_source_id)delete optionRenames[current!.key];Object.assign(current!,patch)}"/>
            <el-checkbox v-model="current.required" :disabled="!editable||busy">在此任务类型中必填</el-checkbox>
            <template v-if="current.type==='table'"><h4>表格列必填规则</h4><el-checkbox v-for="column in current.columns" :key="column.key" v-model="column.required" :disabled="!editable||busy">{{column.name}}</el-checkbox></template>
            <el-button v-if="current.attribute_id" :disabled="!editable||busy" @click="adopt">采用属性库新版</el-button>
            <p class="hint">名称、类型在属性库维护。当前页面可设置选项、必填规则、宽度和顺序。</p>
          </template>
          <p v-else class="hint">移出系统字段会同时从当前生效模板的新建和详情隐藏，可从左侧恢复；模板设置仍可分别调整显示，不会删除已有任务值。标题、任务类型、状态、负责人、开始与截止时间为固定区域，必须保留。</p>
          <el-button type="danger" :icon="Delete" :disabled="!editable||busy||protectedNative.has(selected)" :aria-label="'移出字段'+itemName(selected)" @click="remove">移出此页面</el-button>
        </template>
        <el-empty v-else description="选择中间的字段进行配置" :image-size="64"/>
      </aside>
    </div>
    <el-dialog v-model="preview" title="任务填写页面预览" width="1040" top="4vh" class="task-editor-dialog"><p class="hint">试填仅用于预览，不保存到任务。</p><el-form label-position="top" :model="previewTask" :rules="nativeValidationRules"><TaskFormFields :model="previewTask" :project="previewProject"/></el-form><template #footer><el-button @click="resetSample">重置试填</el-button><el-button type="primary" @click="preview=false">关闭预览</el-button></template></el-dialog>
  </template>
</template>
<style scoped>
.designer-layout-toolbar {margin-bottom:12px;flex-wrap:wrap;}
.type-designer aside h4 {margin:16px 0 8px;font-size:14px;line-height:22px;font-weight:500;}
.designer-field {padding:12px;min-width:0;}
.designer-item-toolbar {display:flex;align-items:center;gap:4px;margin-bottom:8px;}
.designer-item-toolbar .hint {margin:0 auto 0 4px;font-size:12px;}
.designer-item-toolbar .el-button {margin:0;padding:0;width:28px;height:28px;}
.designer-item-handle {cursor:grab;color:var(--el-text-color-secondary);border-color:transparent;}
.designer-item-handle:active {cursor:grabbing;}
.designer-field :deep(.el-form-item){margin-bottom:4px;}
.designer-field :deep(.form-grid){gap:0;}
</style>
