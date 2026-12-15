<script setup lang="ts">
import {ref,watch} from 'vue';
import {ElMessage} from 'element-plus';
import {UploadFilled} from '@element-plus/icons-vue';
const props=defineProps<{disabled?:boolean;busy?:boolean}>();
const emit=defineEmits<{(e:'files',files:File[]):void}>();
const input=ref<HTMLInputElement>();
const depth=ref(0);
const hasFiles=(event:DragEvent)=>Array.from(event.dataTransfer?.types||[]).includes('Files');
function enter(event:DragEvent){if(!hasFiles(event))return;event.preventDefault();if(!props.disabled&&!props.busy)depth.value++;}
function over(event:DragEvent){if(!hasFiles(event))return;event.preventDefault();if(event.dataTransfer)event.dataTransfer.dropEffect=props.disabled||props.busy?'none':'copy';}
function leave(){depth.value=Math.max(0,depth.value-1);}
function drop(event:DragEvent){
  event.preventDefault();depth.value=0;
  if(props.disabled||props.busy)return;
  const items=Array.from(event.dataTransfer?.items||[]);
  const directories=items.filter(item=>item.kind==='file'&&item.webkitGetAsEntry?.()?.isDirectory);
  if(directories.length){ElMessage.warning('暂不支持上传文件夹，请拖入文件');return;}
  const files=Array.from(event.dataTransfer?.files||[]);
  if(files.length)emit('files',files);
}
function choose(event:Event){const target=event.target as HTMLInputElement;const files=Array.from(target.files||[]);target.value='';if(files.length&&!props.disabled&&!props.busy)emit('files',files);}
watch(()=>props.disabled||props.busy,()=>{depth.value=0;});
</script>
<template>
  <div class="attachment-drop-area" @dragenter="enter" @dragover="over" @dragleave="leave" @drop="drop">
    <button type="button" class="attachment-drop-zone" :class="{'is-dragging':depth>0}" :disabled="disabled||busy" :aria-busy="!!busy" aria-label="拖拽文件或点击上传附件" @click="input?.click()">
      <el-icon><UploadFilled/></el-icon>
      <span>{{busy?'附件上传中，请稍候…':depth>0?'松开即可上传附件':'将文件拖到这里，或点击选择文件'}}</span>
      <small>支持多文件，每个文件最大50MB</small>
    </button>
    <input ref="input" type="file" multiple hidden :disabled="disabled||busy" aria-label="选择任务附件" @change="choose"/>
  </div>
</template>
<style scoped>
.attachment-drop-area{margin:16px 0;min-width:0}
.attachment-drop-zone{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;width:100%;min-height:140px;padding:24px 16px;border:1px dashed var(--el-border-color);border-radius:4px;background:var(--el-fill-color-lighter);color:var(--el-text-color-regular);font:inherit;font-size:14px;line-height:22px;text-align:center;overflow-wrap:anywhere}
.attachment-drop-zone>.el-icon{font-size:24px;color:var(--el-color-primary)}
.attachment-drop-zone small{font-size:12px;line-height:18px;color:var(--el-text-color-secondary)}
.attachment-drop-zone:not(:disabled):hover,.attachment-drop-zone.is-dragging{border-color:var(--el-color-primary);background:var(--el-color-primary-light-9)}
.attachment-drop-zone:focus-visible{outline:2px solid var(--el-color-primary);outline-offset:2px}
.attachment-drop-zone:disabled{cursor:not-allowed;opacity:.7}
</style>
