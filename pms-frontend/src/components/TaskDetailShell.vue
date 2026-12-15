<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount} from 'vue';
defineOptions({inheritAttrs:false});
const panel=ref<HTMLElement>();
let closing=false;
const props=defineProps<{modelValue:boolean;docked:boolean;showClose?:boolean;beforeClose:(done:()=>void)=>void|Promise<void>}>();
const emit=defineEmits<{(e:'update:modelValue',value:boolean):void}>();
async function close(){if(closing)return;closing=true;try{await props.beforeClose(()=>emit('update:modelValue',false));}finally{closing=false;}}
function outside(event:PointerEvent){
  if(!props.docked||!props.modelValue)return;
  const target=event.target as HTMLElement;
  if(panel.value?.contains(target)||target.closest('.ai-dock,.el-popper,.el-overlay,.el-message-box'))return;
  void close();
}
function escape(event:KeyboardEvent){
  if(!props.docked||!props.modelValue||event.key!=='Escape'||event.isComposing||event.defaultPrevented)return;
  const target=event.target as HTMLElement;
  if(target.closest('.el-popper,.el-overlay,.el-message-box'))return;
  if(Array.from(document.querySelectorAll('.el-overlay-dialog,.el-message-box')).some(el=>el.getClientRects().length>0))return;
  event.preventDefault();void close();
}
onMounted(()=>{document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);});
onBeforeUnmount(()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);});
</script>
<template>
  <Teleport v-if="docked" to=".workspace-primary"><section v-if="modelValue" ref="panel" class="el-dialog task-detail-dialog task-detail-docked" role="region" :aria-label="String($attrs.title||'任务详情')"><header class="el-dialog__header"><slot name="header"/><el-button v-if="showClose!==false" class="task-dock-close" text aria-label="关闭任务详情" @click="close">×</el-button></header><div class="el-dialog__body"><slot/></div><footer class="el-dialog__footer"><slot name="footer"/></footer></section></Teleport>
  <el-dialog v-else v-bind="$attrs" :show-close="showClose!==false" :model-value="modelValue" :before-close="beforeClose" @update:model-value="emit('update:modelValue',$event)"><template #header><slot name="header"/></template><slot/><template #footer><slot name="footer"/></template></el-dialog>
</template>
