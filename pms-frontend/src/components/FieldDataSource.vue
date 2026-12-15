<script setup lang="ts">
import {vSortDrop,moveAtBoundary} from "../utils/sortDrop";
import {onMounted,ref,computed} from 'vue';
import type {FieldDef} from '../types';
import {ElMessageBox} from 'element-plus';
import {api,run} from '../api';
const props=defineProps<{field:FieldDef;disabled?:boolean;renameOptions?:boolean}>();
const emit=defineEmits<{(e:'update',patch:Partial<FieldDef>):void;(e:'rename',previous:string,next:string):void}>();
const rows=ref<{id:string;name:string;options:string[]}[]>([]);
const selected=computed(()=>rows.value.find(r=>r.id===props.field.data_source_id));
onMounted(()=>run(async()=>{rows.value=await api('/data-sources')}));
function choose(id:string){emit('update',{data_source_id:id||null,options:id?(rows.value.find(r=>r.id===id)?.options||[]):[...(props.field.options||[])]});}
async function rename(option:string){
  const options=props.field.options||[];
  let value:string;
  try{
    ({value}=await ElMessageBox.prompt('保存设计后会同步更新此任务类型的已有任务值。','修改选项名称',{
      inputValue:option,confirmButtonText:'确认',cancelButtonText:'取消',
      inputValidator:input=>!!input.trim()&&input.trim().length<=200&&(!options.includes(input.trim())||input.trim()===option)||'请输入不重复的选项名称（最多 200 字）',
    }));
  }catch{return;}
  const next=value.trim();
  if(next!==option)emit('rename',option,next);
}
const dragged=ref<number>();
function move(from:number,to:number){if(props.disabled)return;const options=[...(props.field.options||[])];if(to<0||to>=options.length)return;options.splice(to,0,...options.splice(from,1));emit('update',{options});}
function drop(index:number,after:boolean){const from=dragged.value;dragged.value=undefined;if(props.disabled||from===undefined)return;const options=props.field.options||[];const source=options[from],target=options[index];if(source!==undefined&&target!==undefined)emit('update',{options:moveAtBoundary(options,source,target,after)});}
</script>
<template><div class="field-data-source"><el-form-item label="选项数据源"><el-select :model-value="field.data_source_id||''" :disabled="disabled" aria-label="选项数据源" @change="choose"><el-option value="" label="自定义选项（当前配置）"/><el-option v-for="r in rows" :key="r.id" :value="r.id" :label="r.name"/></el-select></el-form-item><template v-if="field.data_source_id"><p class="hint">{{selected?.name||'公共数据源'}} · {{field.options?.length||0}} 个选项，随数据源更新；选项顺序请在数据源管理中调整。</p><div class="source-option-preview"><el-tag v-for="v in field.options" :key="v" size="small">{{v}}</el-tag><div v-if="!field.data_source_id && field.options?.length" class="option-order-list"><p class="hint">拖动选项调整顺序，或使用上移、下移；保存属性后生效。</p><div v-for="(option,index) in field.options" :key="option" class="option-order-row" :draggable="!disabled" @dragstart="dragged=index" v-sort-drop="{active:dragged!==undefined&&!disabled,drop:(_index,after)=>drop(index,after)}" @dragend="dragged=undefined"><span class="option-order-handle" aria-label="拖动排序选项">⠿</span><span>{{option}}</span><el-button link :disabled="disabled||index===0" :aria-label="'上移选项：'+option" @click="move(index,index-1)">上移</el-button><el-button link :disabled="disabled||index===field.options.length-1" :aria-label="'下移选项：'+option" @click="move(index,index+1)">下移</el-button></div></div></div></template><el-select v-else :model-value="field.options||[]" :disabled="disabled" multiple filterable allow-create default-first-option placeholder="输入选项后按回车添加" aria-label="自定义下拉选项" @update:model-value="v=>emit('update',{options:v,data_source_id:null})"/><div v-if="!field.data_source_id && field.options?.length" class="option-order-list"><p class="hint">拖动选项调整顺序，或使用上移、下移；保存属性后生效。</p><div v-for="(option,index) in field.options" :key="option" class="option-order-row" :draggable="!disabled" @dragstart="dragged=index" v-sort-drop="{active:dragged!==undefined&&!disabled,drop:(_index,after)=>drop(index,after)}" @dragend="dragged=undefined"><span class="option-order-handle" aria-label="拖动排序选项">⠿</span><span>{{option}}</span><el-button v-if="renameOptions" link :disabled="disabled" :aria-label="'修改选项名称：'+option" @click="rename(option)">改名</el-button><el-button link :disabled="disabled||index===0" :aria-label="'上移选项：'+option" @click="move(index,index-1)">上移</el-button><el-button link :disabled="disabled||index===field.options.length-1" :aria-label="'下移选项：'+option" @click="move(index,index+1)">下移</el-button></div></div></div></template>
<style scoped>.field-data-source{margin:12px 0}.source-option-preview{display:flex;flex-wrap:wrap;gap:6px;max-height:160px;overflow:auto}.field-data-source .el-form-item{margin-bottom:10px}</style>

<style scoped>.option-order-list{margin-top:12px;max-height:280px;overflow:auto}.option-order-row{display:flex;align-items:center;gap:10px;padding:7px 10px;border-bottom:1px solid var(--el-border-color-light)}.option-order-row>span:nth-child(2){flex:1}.option-order-handle{cursor:grab;color:var(--el-text-color-secondary)}</style>