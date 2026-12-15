<script setup lang="ts">
import {ref,onMounted} from 'vue';
import {ElMessage,ElMessageBox} from 'element-plus';
import {ArrowUp,ArrowDown,Delete,Plus} from '@element-plus/icons-vue';
import {api,run} from '../api';

interface OptionItem {id?:string;label:string}
interface Source {id:string;name:string;options:string[];option_items:OptionItem[];_version:number}
interface DraftItem extends OptionItem {key:string}
const rows=ref<Source[]>([]),open=ref(false),busy=ref(false);
const form=ref<{id?:string;name:string;_version?:number}>({name:''});
const items=ref<DraftItem[]>([]);
let sequence=0;
const draftItem=(item:OptionItem):DraftItem=>({...item,key:item.id||'new-'+(++sequence)});
async function load(){rows.value=await api('/data-sources')}
onMounted(()=>run(load));
function edit(row?:Source){
  form.value=row?{id:row.id,name:row.name,_version:row._version}:{name:''};
  items.value=(row?(row.option_items||row.options.map(label=>({label}))):[{label:''}]).map(draftItem);
  open.value=true;
}
function add(){if(items.value.length<500)items.value.push(draftItem({label:''}));}
function move(index:number,offset:number){
  const target=index+offset;
  if(busy.value||target<0||target>=items.value.length)return;
  [items.value[index],items.value[target]]=[items.value[target]!,items.value[index]!];
}
async function save(){
  if(busy.value)return;
  if(!form.value.name.trim()){ElMessage.warning('请填写数据源名称');return;}
  const blank=items.value.findIndex(item=>!item.label.trim());
  if(blank>=0){ElMessage.warning('请填写第 '+(blank+1)+' 个选项的名称');return;}
  if(new Set(items.value.map(item=>item.label.trim())).size!==items.value.length){ElMessage.warning('选项名称不能重复');return;}
  busy.value=true;
  try{await run(async()=>{
    await api('/data-sources'+(form.value.id?'/'+form.value.id:''),form.value.id?'PATCH':'POST',{
      ...form.value,name:form.value.name.trim(),
      option_items:items.value.map(item=>({...(item.id?{id:item.id}:{}),label:item.label.trim()})),
    });
    open.value=false;await load();
  },'数据源已保存，已使用的选项名称同步更新');}finally{busy.value=false;}
}
async function remove(row:Source){
  await ElMessageBox.confirm('删除数据源“'+row.name+'”？已被引用的数据源无法删除。','删除数据源',{confirmButtonText:'删除',cancelButtonText:'取消',type:'warning'})
    .then(()=>run(async()=>{await api('/data-sources/'+row.id,'DELETE',{_version:row._version});await load()},'数据源已删除')).catch(()=>{});
}
</script>
<template>
  <section class="panel data-source-manager">
    <div class="section-head"><h2>选项数据源</h2><el-button type="primary" :icon="Plus" @click="edit()">创建数据源</el-button></div>
    <p class="hint">统一维护属性的下拉选项。修改选项名称后，已使用该选项的项目、任务和表格内容会同步显示新名称。</p>
    <el-table :data="rows">
      <el-table-column prop="name" label="数据源名称" min-width="150"/>
      <el-table-column label="选项" min-width="220"><template #default="{row}"><div class="source-tags"><el-tag v-for="(value,index) in row.options" :key="row.option_items?.[index]?.id||value" size="small">{{value}}</el-tag></div></template></el-table-column>
      <el-table-column label="操作" width="125"><template #default="{row}"><el-button link type="primary" @click="edit(row as Source)">编辑</el-button><el-button link type="danger" @click="remove(row as Source)">删除</el-button></template></el-table-column>
    </el-table>
  </section>
  <el-dialog v-model="open" title="数据源配置" width="640px" append-to-body :close-on-click-modal="!busy" :close-on-press-escape="!busy" :show-close="!busy">
    <el-form label-position="top" @submit.prevent>
      <el-form-item label="数据源名称" required><el-input v-model="form.name" :disabled="busy" maxlength="100" aria-label="数据源名称"/></el-form-item>
      <div class="source-options-heading"><label>选项名称</label><span class="hint">{{items.length}} / 500 项</span></div>
      <p class="hint source-option-help">直接修改原选项即可改名。调整顺序不会改变选项身份；已有数据正在使用的选项不能删除。</p>
      <div class="source-option-editor">
        <div v-for="(item,index) in items" :key="item.key" class="source-option-row">
          <span class="source-option-index">{{index+1}}</span>
          <el-input v-model="item.label" :disabled="busy" maxlength="500" placeholder="填写选项名称" :aria-label="'选项'+(index+1)+'名称'"/>
          <div class="source-option-actions">
            <el-button text :icon="ArrowUp" :disabled="busy||index===0" :aria-label="'上移选项：'+(item.label||index+1)" @click="move(index,-1)"/>
            <el-button text :icon="ArrowDown" :disabled="busy||index===items.length-1" :aria-label="'下移选项：'+(item.label||index+1)" @click="move(index,1)"/>
            <el-button text type="danger" :icon="Delete" :disabled="busy||items.length===1" :aria-label="'移除选项：'+(item.label||index+1)" @click="items.splice(index,1)"/>
          </div>
        </div>
      </div>
      <el-button class="add-source-option" :icon="Plus" :disabled="busy||items.length>=500" @click="add">添加选项</el-button>
    </el-form>
    <template #footer><el-button :disabled="busy" @click="open=false">取消</el-button><el-button type="primary" :loading="busy" @click="save">保存数据源</el-button></template>
  </el-dialog>
</template>
<style scoped>
.source-tags{display:flex;flex-wrap:wrap;gap:6px;padding:4px 0}
.source-options-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:14px}
.source-option-help{margin:8px 0 12px;font-size:12px;line-height:18px}
.source-option-editor{max-height:360px;overflow:auto;border-top:1px solid var(--el-border-color-lighter)}
.source-option-row{display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--el-border-color-lighter)}
.source-option-index{width:24px;flex:none;text-align:center;color:var(--el-text-color-secondary);font-size:12px}
.source-option-row>.el-input{min-width:0;flex:1}
.source-option-actions{display:flex;align-items:center;gap:0;flex:none}
.source-option-actions .el-button{margin:0;min-width:28px;padding:6px}
.add-source-option{margin-top:12px}
</style>
