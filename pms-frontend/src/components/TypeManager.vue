<script setup lang="ts">
import {vSortDrop,moveAtBoundary} from "../utils/sortDrop";
import TypeCategoryManager from './TypeCategoryManager.vue';
import ColorPalette from './ColorPalette.vue';
import {colorValue} from '../utils/colors';
import {taskStateColor} from "../utils/labels";
import TaskCreationTemplate from "./TaskCreationTemplate.vue";
import StateTransitionMatrix from "./StateTransitionMatrix.vue";
import {ArrowUp,ArrowDown,Rank} from '@element-plus/icons-vue';
import type { FormInstance } from "element-plus";
import { clone } from "../store";
import { ref, reactive, computed, onMounted } from "vue";
import { api, run } from "../api";
import { state, refresh, isAdmin } from "../store";
import type { TaskType, TaskState, FieldDef } from "../types";
const props = defineProps<{
    types: TaskType[];
    projectId?: string;
    adminCatalog?: boolean;
  }>(),
  emit = defineEmits<{ (e: "changed"): void }>();
const newState = () => ({
  id: "s_" + crypto.randomUUID().slice(0, 8),
  name: "",
  category: "todo",
});
const typeForm = ref<FormInstance>();
const scopeFilter = ref("system");
const targetProject = ref<string | null>(props.projectId || null);
const categoryFilter=ref('全部');
const categoryRows=ref<{id:string;name:string;_version:number}[]>([]),categoryOpen=ref(false);
const categories=computed(()=>[...new Set([...categoryRows.value.map(r=>r.name),...props.types.map(t=>t.category||'未分类')])]);
async function loadCategories(){categoryRows.value=await api('/type-categories');}
async function categoriesChanged(oldName?:string,newName?:string){if(categoryFilter.value===oldName)categoryFilter.value=newName||'全部';await loadCategories();await refresh();emit('changed');}
onMounted(()=>run(loadCategories));
const visibleTypes = computed(() => props.types.filter(t=>categoryFilter.value==='全部'||(t.category||'未分类')===categoryFilter.value));
const configTab=ref("basic");
const isBuiltin = (type: { category?: string; name?: string }) => type.category === "系统内置" || type.name === "通用任务";
const open = ref(false),
  busy = ref(false),
  form = reactive<Partial<TaskType>>({});
const iconChoices = [
  ['✓', '任务'], ['◈', '里程碑'], ['▣', '工作台'], ['⚑', '目标'], ['⚙', '配置'],
  ['◆', '重点'], ['●', '记录'], ['★', '关注'], ['▤', '文档'], ['◷', '时间'],
  ['✚', '支持'], ['✎', '编辑'], ['☰', '清单'], ['⌘', '系统'], ['⌕', '搜索'],
  ['◉', '评审'], ['◐', '进度'], ['◫', '看板'], ['⊞', '模块'], ['✦', '灵感'],
  ['⟲', '迭代'], ['⇄', '交接'], ['➜', '交付'], ['⌁', '分析'], ['▰', '库存'],
] as const;
function addRelation(){(form.relation_definitions ||= []).push({id:crypto.randomUUID(),name:'',target_type_id:''});}
function edit(t?: TaskType, duplicate = false) {
  if(t && isBuiltin(t) && !duplicate)return;
  targetProject.value = t?.project_id || props.projectId || null;
  Object.assign(
    form,
    {
      id: undefined,
      name: "",
      icon: "✓",
      icon_color: "blue",
      fields: [],
      related_type_ids: [],
      relation_definitions: [],
      creation_form:null,
      priority_mode_id:null,
      category:"未分类",form_templates:null,active_form_template:null,
      duration: 1,
      duration_unit: "days",
      states: [
        { id: "todo", name: "未开始", category: "todo" },
        { id: "doing", name: "进行中", category: "doing" },
        { id: "done", name: "已完成", category: "done" },
      ],
    },
    t ? clone(t) : {},
  );
  if(t && duplicate){
    form.id=undefined;
    form._version=undefined;
    form.name=t.name.slice(0, 110)+' · 副本';
    if(isBuiltin(t))form.category='未分类';
    targetProject.value=null;
  }
  configTab.value="basic";
  open.value = true;
}
function transition(source: TaskState,target:string,allowed:boolean){
  const rejected=new Set(source.reject_status_ids || []);
  if(allowed) rejected.delete(target); else rejected.add(target);
  source.reject_status_ids=[...rejected];
}
function removeState(index:number){
  const removed=form.states?.splice(index,1)[0];
  if(removed) for(const state of form.states || []) state.reject_status_ids=(state.reject_status_ids || []).filter(id=>id!==removed.id);
}
const draggedState=ref('');
function moveState(index:number,offset:number){
  const states=form.states,target=index+offset;
  if(busy.value || !states || index<0 || target<0 || target>=states.length)return;
  const item=states.splice(index,1)[0]!;
  states.splice(target,0,item);
}
function dropState(target:string,after=false){
 const states=form.states,source=draggedState.value;draggedState.value='';
 if(busy.value||!states||!source)return;
 const from=states.find(s=>s.id===source),to=states.find(s=>s.id===target);
 if(from&&to)form.states=moveAtBoundary(states,from,to,after);
}
async function save() {
  if (!(await typeForm.value?.validate().catch(() => false))) return;
  busy.value = true;
  await run(async () => {
    if (
      props.adminCatalog &&
      scopeFilter.value === "project" &&
      !targetProject.value
    )
      throw new Error("请选择所属项目");
    const b = {
      _version: form._version,
      name: form.name,
      icon: form.icon,
      icon_color: form.icon_color,
      fields: form.fields,
      duration: form.duration,
      duration_unit: form.duration_unit,
      related_type_ids: form.related_type_ids || [],
      relation_definitions: form.relation_definitions || [],
      states: form.states,
      creation_form:form.creation_form,
      priority_mode_id:form.priority_mode_id,
      category:form.category,form_templates:form.form_templates,active_form_template:form.active_form_template,
      project_id: targetProject.value,
    };
    await api(
      form.id ? "/types/" + form.id : "/types",
      form.id ? "PATCH" : "POST",
      b,
    );
    open.value = false;
    await refresh();
    emit("changed");
  }, "任务类型已保存");
  busy.value = false;
}
const draggedType=ref(''),sorting=ref(false);
async function reorderType(target:string,after=false){
 const source=draggedType.value;draggedType.value='';
 if(!source || source===target || sorting.value)return;
 const ids=moveAtBoundary(props.types.map(type=>type.id),source,target,after);
 sorting.value=true;
 await run(async()=>{await api('/types/order','PUT',{ids,versions:Object.fromEntries(props.types.map(type=>[type.id,type._version]))});await refresh();emit('changed');},'任务类型顺序已保存');
 sorting.value=false;
}
async function removeType(t:TaskType){await run(async()=>{await api('/types/'+t.id,'DELETE',{_version:t._version});await refresh();emit('changed')},'任务类型已删除')}
async function publish(t: TaskType) {
  await run(
    async () => {
      await api("/approvals", "POST", {
        kind: "type",
        source_id: t.id,
        name: t.name,
      });
    },
    isAdmin() ? "已发布到系统任务类型" : "审批申请已提交",
  );
}
</script>
<template>
  <div class="section-head">
    <h2>任务类型</h2>
    <el-button type="primary" @click="edit()">＋ 创建任务类型</el-button>
  </div>
  <div class="toolbar"><el-button v-if="adminCatalog" @click="categoryOpen=true">管理分类</el-button><el-radio-group v-model="categoryFilter"><el-radio-button label="全部" value="全部"/><el-radio-button v-for="category in categories" :key="category" :label="category" :value="category"/></el-radio-group></div>
  <div class="cards type-cards">
    <div v-for="t in visibleTypes" :key="t.id" class="card type-order-card" v-sort-drop="{active:!!draggedType&&!sorting,drop:(_index,after)=>reorderType(t.id,after)}" :draggable="!sorting" @dragstart="(event:DragEvent)=>{if((event.target as HTMLElement).closest('a,button')){event.preventDefault();return;}draggedType=t.id;}"  @dragend="draggedType=''">
      <span class="type-order-handle" title="拖动调整任务类型顺序">⠿</span>
      <div class="card-top">
        <span class="card-icon" :style="{color:colorValue(t.icon_color)}">{{
          t.icon || "✓"
        }}</span
        ><h3>{{ t.name }}</h3>
      </div>
      <p><el-tag size="small" type="info">{{t.category||'未分类'}}</el-tag> · {{ t.fields.length }} 个扩展属性 · {{ t.states.length }} 个任务状态</p>
      <div class="toolbar">
        <el-tag v-for="s in t.states" :key="s.id" size="small" :style="{color:taskStateColor(s),backgroundColor:taskStateColor(s)+'15',borderColor:taskStateColor(s)+'50'}">{{
          s.name
        }}</el-tag>
      </div>
      <div class="card-foot">
        <RouterLink :to="'/type-designer/' + t.id">{{ isBuiltin(t) ? '查看填写页面' : '设计填写页面' }}</RouterLink>
        <el-popconfirm title="确认删除？已被任务、项目或模板使用的类型不能删除。" @confirm="removeType(t)">
          <template #reference><el-button link type="danger" :disabled="isBuiltin(t)">删除</el-button></template>
        </el-popconfirm>
        <el-button link type="primary" :disabled="isBuiltin(t)" @click="edit(t)">编辑定义</el-button>
        <el-button link type="primary" @click="edit(t, true)">复制类型</el-button>
        <el-button v-if="t.project_id" link @click="publish(t)">{{
          isAdmin() ? "发布到系统" : "申请发布到系统"
        }}</el-button>
      </div>
    </div>
  </div>
  <TypeCategoryManager v-model="categoryOpen" @changed="categoriesChanged"/>
  <el-dialog
    v-model="open"
    :title="form.id ? '编辑任务类型' : '创建任务类型'"
    width="980"
    ><el-form
      ref="typeForm"
      :model="form"
      :rules="{
        name: [
          {
            required: true,
            whitespace: true,
            message: '请填写类型名称',
            trigger: 'blur',
          },
        ],
      }"
      label-position="top"
      ><el-tabs v-model="configTab"><el-tab-pane label="基本信息" name="basic"/><el-tab-pane label="状态流转" name="states"/><el-tab-pane label="属性设置" name="fields"/><el-tab-pane label="关联设置" name="relations"/><el-tab-pane label="模板管理" name="templates"/></el-tabs><div v-show="configTab==='basic'"><el-form-item label="类型图标">
        <div class="type-icon-picker">
          <span class="type-icon-preview" :style="{color:colorValue(form.icon_color)}" aria-label="图标效果预览">{{ form.icon || '✓' }}</span>
          <el-radio-group v-model="form.icon" class="type-icon-grid" aria-label="选择类型图标"
            :style="{ '--type-shape-color': colorValue(form.icon_color) }">
            <el-radio-button v-for="[icon, label] in iconChoices" :key="icon" :value="icon" :title="label">
              <span aria-hidden="true">{{ icon }}</span><span class="type-icon-description">{{ label }}</span>
            </el-radio-button>
          </el-radio-group>
          <ColorPalette v-model="form.icon_color" label="图标颜色"/>
        </div>
      </el-form-item>
      <el-form-item label="优先级模式"><el-select v-model="form.priority_mode_id" placeholder="默认优先级" clearable><el-option v-for="m in state.priorityModes" :key="m.id" :value="m.id" :label="m.name"/></el-select></el-form-item><el-form-item label="类型名称" prop="name" required><el-input v-model="form.name" /></el-form-item><el-form-item label="任务类型分类"><el-select v-model="form.category" :disabled="form.name==='通用任务'" filterable allow-create default-first-option><el-option v-for="category in categories.filter(value => value !== '系统内置')" :key="category" :label="category" :value="category"/></el-select></el-form-item>
      </div><div v-show="configTab==='states'"><h3>任务状态</h3>
      <p class="hint">至少覆盖未开始、进行中、已完成三个状态类型。拖动手柄或使用上下按钮调整顺序，第一项为初始状态；在下方矩阵勾选允许的流转方向。</p>
      <div v-for="(s, i) in form.states" :key="s.id" class="state-rule-row" v-sort-drop="{active:!!draggedState&&!busy,drop:(_index,after)=>dropState(s.id,after)}">
        <el-button class="state-order-handle" :icon="Rank" :draggable="!busy" :disabled="busy" :aria-label="'拖动调整状态'+(s.name || (i+1))+'顺序'" title="拖动调整状态顺序" @dragstart.stop="draggedState=s.id" @dragend="draggedState=''"/>
        <el-input
          v-model="s.name"
          placeholder="* 状态名称"
          :aria-label="'状态名称' + (i + 1)"
        /><el-select v-model="s.category" :aria-label="'状态类型' + (i + 1)"
          ><el-option
            v-for="(name, key) in state.categories"
            :key="key"
            :label="name"
            :value="key" /></el-select
        ><ColorPalette v-model="s.color" :label="'状态颜色' + (i + 1)"/><div class="state-row-actions"><el-button :icon="ArrowUp" :disabled="busy || i===0" :aria-label="'上移状态'+(s.name || (i+1))" title="上移" @click="moveState(i,-1)"/><el-button :icon="ArrowDown" :disabled="busy || i===(form.states?.length || 0)-1" :aria-label="'下移状态'+(s.name || (i+1))" title="下移" @click="moveState(i,1)"/><el-button link type="danger" :aria-label="'删除状态' + (s.name || (i + 1))" @click="removeState(i)">删除</el-button></div>
      </div>
      <el-button @click="form.states?.push(newState())">＋ 添加状态</el-button
      >
      <StateTransitionMatrix v-if="form.states" :states="form.states" @change="transition" />
      </div><div v-show="configTab==='relations'"><h3>关联设置</h3>
      <p class="hint">为关联命名并选择目标类型。多个关联可以指向同一种任务类型，例如“输入”和“输出”均关联交付物，各自独立管理。</p>
      <div v-for="(relation,index) in form.relation_definitions" :key="relation.id" class="named-relation-row"><el-input v-model="relation.name" :aria-label="'关联名称'+(index+1)" placeholder="关联名称，如输入" maxlength="60"/><el-select v-model="relation.target_type_id" filterable :aria-label="'关联对象'+(index+1)" placeholder="选择目标任务类型"><el-option v-for="target in types" :key="target.id" :label="target.name" :value="target.id"/></el-select><el-button type="danger" link :aria-label="'移除关联'+(index+1)" @click="form.relation_definitions!.splice(index,1)">移除</el-button></div>
      <el-button @click="addRelation">＋ 添加关联</el-button>
      <el-divider/>
      <el-form-item label="按任务类型关联"><el-select v-model="form.related_type_ids" multiple filterable clearable placeholder="未配置时，不显示关联入口"><el-option v-for="target in types" :key="target.id" :label="target.name" :value="target.id" /></el-select></el-form-item>
      </div><div v-show="configTab==='fields'"><h3>扩展属性</h3>
      <p class="hint">扩展属性在独立页面设计器中选择、排序、设置必填并预览。</p>
      <RouterLink
        v-if="form.id"
        :to="'/type-designer/' + form.id"
        @click="open = false"
        >打开填写页面设计器（请先保存本页修改）</RouterLink
      >
      <p v-else class="hint">保存任务类型后，可打开页面设计器。</p></div><div v-if="configTab==='templates'"><TaskCreationTemplate :type="form"/></div></el-form
    ><template #footer
      ><el-button @click="open = false">取消</el-button
      ><el-button type="primary" :loading="busy" @click="save"
        >保存类型</el-button
      ></template
    ></el-dialog
  >
</template>

<style scoped>
.type-cards .card {display:flex;flex-direction:column;gap:12px;padding:16px;min-width:0;}
.type-cards .card-top {justify-content:flex-start;gap:12px;margin:0;}
.type-cards .card-top h3 {margin:0;font-size:16px;min-width:0;overflow-wrap:anywhere;}
.type-cards .card-icon {display:grid;flex-shrink:0;}
.type-cards .card > p {margin:0;font-size:12px;color:var(--el-text-color-secondary);}
.type-cards .toolbar {display:flex;gap:6px;flex-wrap:wrap;margin:0;}
.type-cards .card-foot {margin:0;padding-top:12px;}
.type-icon-picker {display:flex; align-items:center; gap:16px; flex-wrap:wrap;}
.type-icon-preview {display:inline-flex; width:44px; height:44px; align-items:center;justify-content:center; font-size:28px; border-radius:8px; background:var(--el-fill-color-light);}
.type-icon-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(36px,1fr));gap:8px;flex:1 1 340px;}
.type-icon-grid :deep(.el-radio-button__inner) {display:grid;place-items:center;width:100%;height:36px;padding:0;border:1px solid var(--el-border-color);border-radius:6px;color:var(--type-shape-color);font-size:var(--el-font-size-medium);box-shadow:none;}
.type-icon-grid :deep(.el-radio-button.is-active .el-radio-button__inner) {color:var(--type-shape-color);background:var(--el-color-primary-light-9);border-color:var(--el-color-primary);}
.type-icon-description {position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;}
.type-icon-colors {display:flex;align-items:center;gap:12px;padding:5px;}
.type-color-swatch {width:24px;height:24px;border-radius:50%;border:2px solid transparent;cursor:pointer;}
.type-color-swatch.selected {outline:2px solid var(--el-text-color-primary);outline-offset:3px;}
.type-color-swatch:focus-visible {outline:2px solid var(--el-color-primary);outline-offset:3px;}
.state-rule-row {grid-template-columns:28px minmax(96px,128px) minmax(96px,112px) minmax(0,1fr) 112px;}
.state-order-handle {padding:0;width:28px;height:28px;border-color:transparent;color:var(--el-text-color-secondary);cursor:grab;}
.state-order-handle:active {cursor:grabbing;}
.state-row-actions {display:flex;gap:4px;align-items:center;justify-content:flex-end;}
.state-row-actions .el-button {margin:0;}
.state-row-actions .el-button:not(.is-link) {padding:0;width:28px;height:28px;}
@media(max-width:900px){.state-rule-row {grid-template-columns:28px repeat(2,minmax(0,1fr));}.state-rule-row > .el-select {grid-column:auto;}.state-rule-row > .color-palette {grid-column:2 / -1;}.state-row-actions {grid-column:2 / -1;}.type-icon-picker {gap:12px;}}
</style>

<style scoped>
.type-order-card{position:relative;cursor:grab;}.type-order-card:active{cursor:grabbing;}.type-order-handle{position:absolute;right:12px;top:10px;color:var(--el-text-color-secondary);font-size:20px;}.type-drop-target{outline:2px solid var(--el-color-primary);background:var(--el-color-primary-light-9);}
</style>

<style scoped>.named-relation-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 50px;gap:12px;margin:10px 0}.named-relation-row .el-button{margin:0}</style>
