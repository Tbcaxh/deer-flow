<script setup lang="ts">
import {computed,nextTick,ref,watch} from 'vue';
import {api,ApiError} from '../api';
import {state,formatDate} from '../store';
import RichTextContent from './RichTextContent.vue';
import type {Project} from '../types';
import {analysisPrompts,imageFileError,readChatImage,type ChatImage} from '../utils/aiChat';
interface Answer{answer:string;model:string;as_of:string;project_count:number;task_count:number;detail_count:number;truncated:boolean}
interface Message{id:number;question:string;images?:ChatImage[];result?:Answer;error?:string;errorTitle?:string;pending:boolean}
const props=defineProps<{projectId?:string}>();
const scope=ref(props.projectId||'__all__'),question=ref(''),busy=ref(false),history=ref<Record<string,Message[]>>({}),messagesPane=ref<HTMLElement>();
const messages=computed(()=>history.value[scope.value]||[]);
const images=ref<ChatImage[]>([]),attachmentError=ref(''),readingImages=ref(false);
const scopeProject=ref<Project>();
const selectedProject=computed(()=>scopeProject.value?.id===scope.value?scopeProject.value:state.projects.find(project=>project.id===scope.value));
watch(scope,async(value,old,onCleanup)=>{scopeProject.value=undefined;if(value==='__all__')return;let cancelled=false;onCleanup(()=>{cancelled=true;});try{const project=await api<Project>('/projects/'+value);if(!cancelled&&scope.value===value)scopeProject.value=project;}catch{/* Keep basic project suggestions when the scope cannot be refreshed. */}},{immediate:true});
const prompts=computed(()=>analysisPrompts(scope.value==='__all__'?undefined:selectedProject.value?.name||'当前项目',(scopeProject.value?.id===scope.value?scopeProject.value.tasks:[]).map(task=>({...task,completed:!!task.completed_at||!!scopeProject.value?.types.find(type=>type.id===task.type_id)?.states.some(status=>status.id===task.status&&status.category==='done')}))));
const scopeDescription=computed(()=>scope.value==='__all__'?'比较全部可访问项目的进度、风险和任务情况。':`围绕“${selectedProject.value?.name||'当前项目'}”的任务、里程碑和交付情况进行分析。`);
async function addImages(files:File[]){if(busy.value||readingImages.value)return;readingImages.value=true;attachmentError.value='';const imageScope=scope.value;try{for(const file of files){const error=imageFileError(file,images.value.length);if(error){attachmentError.value=error;continue;}const image=await readChatImage(file);if(scope.value!==imageScope)return;images.value.push(image);}}catch(error){attachmentError.value=error instanceof Error?error.message:'图片读取失败';}finally{readingImages.value=false;}}
function removeImage(index:number){if(busy.value||readingImages.value)return;images.value.splice(index,1);attachmentError.value='';}
function pasteImages(event:ClipboardEvent){const files=Array.from(event.clipboardData?.items||[]).filter(item=>item.kind==='file'&&item.type.startsWith('image/')).map(item=>item.getAsFile()).filter((file):file is File=>!!file);if(files.length){event.preventDefault();const text=event.clipboardData?.getData('text/plain');if(text)question.value+=text;void addImages(files);}}
watch(()=>props.projectId,value=>{scope.value=value||'__all__'});
function scrollLatest(){nextTick(()=>{if(messagesPane.value)messagesPane.value.scrollTop=messagesPane.value.scrollHeight})}
watch(scope,()=>{images.value=[];attachmentError.value='';scrollLatest();});
function inputKeydown(event:Event|KeyboardEvent){if(!(event instanceof KeyboardEvent))return;if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229){event.preventDefault();void analyze();}}
async function analyze(value?:string,retryImages?:ChatImage[]){
  if(busy.value||readingImages.value)return;
  const submittedImages=(retryImages??images.value).map(image=>({...image}));
  const text=(value??question.value).trim()||(submittedImages.length?'请分析这次提交的截图，并结合当前分析范围给出建议。':'');if(!text)return;
  const requestedScope=scope.value;
  const message:Message={id:Date.now(),question:text,images:submittedImages,pending:true};
  (history.value[requestedScope]??=[]).push(message);
  const entry=history.value[requestedScope].at(-1)!;
  question.value='';images.value=[];attachmentError.value='';busy.value=true;scrollLatest();
  try{entry.result=await api<Answer>('/ai/analyze','POST',{question:text,project_id:requestedScope==='__all__'?null:requestedScope,images:submittedImages});}
  catch(error){
    entry.error=error instanceof Error?error.message:'请求失败，请稍后重试';
    entry.errorTitle=error instanceof ApiError?(error.status>=500?'AI模型服务暂不可用':error.status===429?'AI请求暂受限制':'本次分析未能完成'):'无法连接PMS服务';
  }finally{entry.pending=false;busy.value=false;scrollLatest();}
}
</script>
<template>
<section class="ai-chat">
  <div class="ai-chat-context"><div class="ai-scope"><span>分析范围</span><el-select v-model="scope" :teleported="false" :disabled="busy" filterable aria-label="AI分析范围"><el-option label="全部可访问项目" value="__all__"/><el-option v-for="p in state.projects" :key="p.id" :label="p.name" :value="p.id"/></el-select></div><p class="hint">只读分析，遵循你的数据权限。</p></div>
  <div ref="messagesPane" class="ai-messages" role="log" aria-label="AI对话历史" aria-live="polite">
    <div v-if="!messages.length" class="ai-welcome"><h3>有什么可以帮你分析？</h3><p class="hint">{{scopeDescription}}</p><div class="ai-prompts"><el-button v-for="item in prompts" :key="item" :disabled="busy" @click="analyze(item)">{{item}}</el-button></div></div>
    <article v-for="message in messages" :key="message.id" class="ai-turn">
      <div class="ai-user-message"><span class="ai-message-label">你</span><p>{{message.question}}</p><div v-if="message.images?.length" class="ai-image-list"><img v-for="(image,index) in message.images" :key="index" :src="image.data_url" :alt="image.name" class="ai-message-image"/></div></div>
      <div class="ai-assistant-message"><span class="ai-message-label">AI助手</span>
        <div v-if="message.pending" class="ai-pending"><el-skeleton :rows="3" animated/><p class="hint">正在分析授权数据…</p></div>
        <template v-else-if="message.result"><RichTextContent :value="message.result.answer"/><el-alert v-if="message.result.truncated" type="info" :closable="false" :title="'汇总覆盖全部授权任务；本次重点分析 '+message.result.detail_count+' 项任务明细。'"/><div class="ai-result-meta hint">{{message.result.model}} · {{formatDate(message.result.as_of)}} · {{message.result.project_count}} 个项目 / {{message.result.task_count}} 项任务</div></template>
        <div v-else-if="message.error" class="ai-error" role="alert"><strong>{{message.errorTitle}}</strong><p>{{message.error}}</p><el-button size="small" :disabled="busy" @click="analyze(message.question,message.images)">重试此问题</el-button></div>
      </div>
    </article>
  </div>
  <div class="ai-composer" @paste="pasteImages"><div v-if="images.length" class="ai-image-list"><div v-for="(image,index) in images" :key="index" class="ai-image-preview"><img :src="image.data_url" :alt="image.name"/><button type="button" :aria-label="'移除图片'+(index+1)" :disabled="busy || readingImages" @click="removeImage(index)">×</button></div></div><p v-if="attachmentError" class="ai-image-error" role="alert">{{attachmentError}}</p><el-input v-model="question" type="textarea" :rows="3" maxlength="2000" show-word-limit placeholder="输入问题，可粘贴截图" aria-label="AI分析问题" :disabled="busy" @keydown="inputKeydown"/><div class="ai-submit"><small class="hint">Enter 发送 · Shift+Enter 换行</small><el-button type="primary" :loading="busy" :disabled="readingImages || (!question.trim() && !images.length)" @click="analyze()">发送</el-button></div></div>
</section>
</template>
<style scoped>
.ai-chat{min-width:0;height:calc(100dvh - 150px);min-height:300px;display:flex;flex-direction:column;overflow:hidden}.ai-chat-context{flex:none;padding-bottom:8px;border-bottom:1px solid var(--el-border-color-light)}.ai-scope{display:flex;align-items:center;gap:8px;font-size:12px}.ai-scope>span{flex:none}.ai-scope .el-select{flex:1;min-width:0}.ai-chat-context .hint{margin:8px 0 0;font-size:12px}.ai-messages{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:16px 4px}.ai-welcome{padding:8px 4px}.ai-welcome h3{font-size:16px;font-weight:500;margin:8px 0}.ai-prompts{display:flex;flex-direction:column;gap:8px;margin-top:16px}.ai-prompts .el-button{margin:0;white-space:normal;min-height:32px;height:auto;padding:8px 10px;text-align:left;justify-content:flex-start;font-size:12px;font-weight:400}.ai-turn{margin-bottom:24px}.ai-message-label{font-size:12px;font-weight:600;color:var(--el-text-color-secondary)}.ai-user-message{margin-left:16px;background:var(--el-color-primary-light-9);border-radius:8px;padding:8px 12px}.ai-user-message p{white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0 0;line-height:22px;font-size:14px}.ai-assistant-message{padding:12px 4px 0;overflow-wrap:anywhere}.ai-assistant-message :deep(.rich-content){font-size:14px;line-height:22px}.ai-assistant-message :deep(table){max-width:100%}.ai-result-meta{font-size:12px;margin-top:12px}.ai-assistant-message .el-alert{margin-top:12px}.ai-composer{flex:none;border-top:1px solid var(--el-border-color-light);padding-top:12px}.ai-submit{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px}.ai-submit .hint{font-size:12px;margin:0}.ai-error{margin-top:8px;padding:12px;border:1px solid var(--el-color-warning-light-5);border-radius:4px;background:var(--el-color-warning-light-9);font-size:14px}.ai-error p{line-height:1.6;margin:8px 0}.ai-pending{margin-top:8px}.ai-image-list{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}.ai-image-preview{position:relative;width:80px;height:64px}.ai-image-preview img,.ai-message-image{width:80px;height:64px;object-fit:contain;border:1px solid var(--el-border-color-light);border-radius:4px;background:var(--el-bg-color)}.ai-image-preview button{position:absolute;right:0;top:0;width:24px;height:24px;padding:0;border:1px solid var(--el-border-color);border-radius:4px;color:var(--el-text-color-primary);background:var(--el-bg-color);cursor:pointer}.ai-image-error{color:var(--el-color-danger);font-size:12px;margin:8px 0}
</style>
