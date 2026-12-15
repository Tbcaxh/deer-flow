<script setup lang="ts">
import {inject,ref as dockRef} from "vue";
import {useRouter} from "vue-router";
const projectRouter=useRouter();
async function openProject(){if(await commitEditing()){emit("update:modelValue",false);await projectRouter.push({path:"/project/"+props.project.id,query:{tab:"list"}});}}
const aiDockOpen=inject("aiDockOpen",dockRef(false));
import {minimizeTask} from "../utils/minimizedTasks";
import TaskDetailShell from "./TaskDetailShell.vue";
import AttachmentDropZone from "./AttachmentDropZone.vue";
import UserDisplay from "./UserDisplay.vue";
import UserSelect from "./UserSelect.vue";
import TaskCellOptions from "./TaskCellOptions.vue";
import {colorValue} from '../utils/colors';

import { provide, ref, watch, computed, defineAsyncComponent, nextTick } from "vue";
import { taskDisplayNumber, taskStateColor, taskStateChipStyle } from "../utils/labels";
import { richTextContext } from "../utils/richtext";
import { activityValue,activityExcerpt } from "../utils/activity";
import { richTextSummary } from "../utils/richTextSummary";
import {ElMessage,ElMessageBox} from "element-plus";
import { api, run, ApiError } from "../api";
import { state, userName, formatDate, priorityNames, taskDone } from "../store";
import type { Task, Project, TaskType, Comment } from "../types";
import type { Editor } from "@tiptap/vue-3";
const RichTextEditor = defineAsyncComponent(
  () => import("./RichTextEditor.vue"),
);
import {Edit,Paperclip,MoreFilled,Share,Minus,Flag,Connection,Lock,ChatDotRound,Delete,Close,Box,CopyDocument,Sort} from "@element-plus/icons-vue";
import RichTextContent from "./RichTextContent.vue";
import TaskRelations from "./TaskRelations.vue";
import TaskEditor from "./TaskEditor.vue";
import {taskCopyDefaults} from "../utils/taskCopy";
import TaskFormFields from "./TaskFormFields.vue";
import TaskCellEditor from "./TaskCellEditor.vue";
import DynamicFields from "./DynamicFields.vue";
import {provideInlineEditing} from '../utils/inlineEditing';
const inline=provideInlineEditing();
async function commitEditing(){if(await inline.commit())return true;ElMessage.info('请先保存或取消正在编辑的内容');return false;}
async function beforeClose(done:()=>void){if(await commitEditing())done();}
function childStatus(child:Task){return effectiveTypes.value.find(type=>type.id===child.type_id)?.states.find(status=>status.id===child.status);}
async function childChanged(){await run(load);emit('changed');}
const deletingTask=ref(false);
async function removeTask(){
 if(deletingTask.value||task.value?.can_delete!==true)return;
 deletingTask.value=true;
 try{
  if(!await commitEditing()||task.value?.can_delete!==true)return;
  const target={id:task.value.id,title:task.value.title,_version:task.value._version};
  try{await ElMessageBox.confirm('删除任务「'+target.title+'」？任务将从工作区移除，附件和评论仍保留。有子任务或外部后续任务时，请先调整关系。','删除任务',{type:'warning',confirmButtonText:'确认删除',cancelButtonText:'取消'});}catch{return;}
  await run(async()=>{
   await api('/tasks/batch','POST',{operation:'delete',tasks:[{id:target.id,_version:target._version}]});
   inline.release();task.value=undefined;audit.value=[];emit('update:modelValue',false);emit('changed');
  },'任务已删除');
 }finally{deletingTask.value=false;}
}

const props = defineProps<{
    modelValue: boolean;
    taskId: string;
    project: Project;
  }>(),
  emit = defineEmits<{
    (e: "update:modelValue", v: boolean): void;
    (e: "edit", v: Task): void;
    (e: "changed", task?: Task): void;
  }>();

interface ShareReceipt{status:'sending'|'accepted'|'unknown'|'failed';accepted:boolean;unknown:boolean;error?:string}
const shareOpen=ref(false),shareBusy=ref(false),shareRecipients=ref<string[]>([]),shareUsers=ref<typeof state.users>([]),shareRequestId=ref(''),shareResult=ref<ShareReceipt>(),shareError=ref('');
const shareLocked=computed(()=>shareBusy.value || !!shareResult.value && ['sending','accepted','unknown'].includes(shareResult.value.status));
async function openShare(){if(!task.value||!await commitEditing())return;const id=task.value.id;shareOpen.value=true;await run(async()=>{const choices=await api<typeof state.users>('/tasks/'+id+'/share-recipients');if(task.value?.id===id)shareUsers.value=choices;});}
function newShareRequestId(){
 // Web Crypto's randomUUID is unavailable on non-secure LAN HTTP origins.
 const bytes=crypto.getRandomValues(new Uint8Array(16));
 bytes[6]=(bytes[6]&0x0f)|0x40;
 bytes[8]=(bytes[8]&0x3f)|0x80;
 const hex=Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
async function shareTask(){
 if(!task.value||shareLocked.value||!shareRecipients.value.length)return;
 const id=task.value.id;shareBusy.value=true;shareError.value='';
 try{shareRequestId.value ||= newShareRequestId();const result=await api<ShareReceipt>('/tasks/'+id+'/share','POST',{_version:task.value._version,recipients:shareRecipients.value,request_id:shareRequestId.value});if(task.value?.id===id)shareResult.value=result;}
 catch(error){if(task.value?.id!==id)return;if(error instanceof ApiError && [400,403,404,409,422].includes(error.status)){shareError.value=error.message;}else{shareResult.value={status:'unknown',accepted:false,unknown:true};shareError.value='请求状态未知，请先核对钉钉回执，避免重复分享。';}}
 finally{shareBusy.value=false;}
}
async function minimizeCurrent(){if(!task.value||!await commitEditing())return;minimizeTask({id:task.value.id,projectId:task.value.project_id,title:task.value.title});emit('update:modelValue',false);}


type AuditPart = string | { image_id: string };
type TaskAuditEvent = {
  id: string;
  type: string;
  title: string;
  actor: string | null;
  created_at: string;
  changes?: { field: string; before: string; after: string; before_parts?: AuditPart[]; after_parts?: AuditPart[] }[];
};
type TaskAuditPage = { items: TaskAuditEvent[]; next_before: string | null };
const sidebar = ref("comments");
const audit = ref<TaskAuditEvent[]>([]);
const auditCursor = ref<string | null>(null);
const auditLoading = ref(false);
let auditRequest = 0;

async function loadOlderAudit() {
  const id = task.value?.id;
  const cursor = auditCursor.value;
  if (!id || !cursor || auditLoading.value) return;
  const request = ++auditRequest;
  auditLoading.value = true;
  try {
    const page = await api<TaskAuditPage>(
      "/tasks/" + id + "/audit-page?before=" + encodeURIComponent(cursor),
    );
    if (request !== auditRequest || id !== task.value?.id) return;
    audit.value.push(...page.items);
    auditCursor.value = page.next_before;
  } catch {
    if (request === auditRequest) ElMessage.error("加载历史动态失败，请重试");
  } finally {
    if (request === auditRequest) auditLoading.value = false;
  }
}
const section = ref("info"),
  shownId = ref(""),
  history = ref<string[]>([]);
watch(shownId,()=>{shareOpen.value=false;shareRecipients.value=[];shareUsers.value=[];shareResult.value=undefined;shareError.value='';shareRequestId.value='';});
async function openLinked(id: string) {
  if(!await commitEditing())return;
  if (shownId.value) history.value.push(shownId.value);
  shownId.value = id;
  section.value = "info";
  void run(load);
}
async function goBack() {
  if(!await commitEditing())return;
  const id = history.value.pop();
  if (id) {
    shownId.value = id;
    section.value = "info";
    void run(load);
  }
}
async function saveInlineField(key:string,value:unknown){
  if(!task.value)return;
  const body=key.startsWith('field:')?{fields:{...task.value.fields,[key.slice(6)]:value}}:{[key]:value};
  await api('/tasks/'+task.value.id,'PATCH',{_version:task.value._version,...body});await load();emit('changed',task.value);
}
const morePanel=ref(''),moreBusy=ref(false),parentDraft=ref<string|null>(null),accessDraft=ref('inherit'),rolesDraft=ref<string[]>([]),typeDraft=ref('');
async function moreAction(command:string){if(command==='delete'){await removeTask();return;}if(!task.value||!await commitEditing())return;if(command==='copy'){copyCurrent();return;}if(command==='archive'){await run(async()=>{await api('/tasks/'+task.value!.id+'/archive','POST',{_version:task.value!._version,archived:!task.value!.archived_at});await load();emit('changed');},'归档状态已更新');return;}if(command==='detach'){await run(()=>saveInlineField('parent_id',null),'已调整为主任务');return;}if(command==='milestone'){await run(()=>saveInlineField('is_milestone',!task.value!.is_milestone),'里程碑标记已更新');return;}if(command==='type'){typeDraft.value='';}parentDraft.value=task.value.parent_id||null;accessDraft.value=task.value.access_mode==='restricted'?'private':task.value.access_mode;rolesDraft.value=[...task.value.allowed_roles];morePanel.value=command;}
const parentCandidates=computed(()=>{const excluded=new Set([task.value?.id]);let changed=true;while(changed){changed=false;for(const t of props.project.tasks){if(t.parent_id&&excluded.has(t.parent_id)&&!excluded.has(t.id)){excluded.add(t.id);changed=true;}}}return props.project.tasks.filter(t=>!excluded.has(t.id)&&t.can_edit&&!t.archived_at);});
async function saveMore(){if(!task.value||moreBusy.value)return;moreBusy.value=true;try{await run(async()=>{await api('/tasks/'+task.value!.id,'PATCH',{_version:task.value!._version,...(morePanel.value==='parent'?{parent_id:parentDraft.value||null}:morePanel.value==='type'?{type_id:typeDraft.value}:{access_mode:accessDraft.value,allowed_roles:rolesDraft.value})});morePanel.value='';await load();emit('changed');},'任务设置已保存');}finally{moreBusy.value=false;}}
const previewModel=ref<Partial<Task> & {successors?:string[]}>({});
const creationOpen=ref(false),creationDefaults=ref<Partial<Task>>({}),creationRelation=ref<Task>(),creationTargetType=ref(''),creationRelationId=ref('');
const creationTypes=computed(()=>projectTypesForCreation());
function projectTypesForCreation(){return creationRelation.value ? effectiveTypes.value.filter(type=>(!creationTargetType.value||type.id===creationTargetType.value)&&(creationRelationId.value||effectiveTypes.value.find(t=>t.id===creationRelation.value?.type_id)?.related_type_ids?.includes(type.id))) : effectiveTypes.value;}
const canCopyCurrent=computed(()=>!!task.value && !(props.project.disabled_task_type_ids||[]).includes(task.value.type_id) && (props.project.can_manage || !!props.project.creatable_type_ids?.includes(task.value.type_id)));
function copyCurrent(){if(!task.value||!canCopyCurrent.value)return;creationRelation.value=undefined;creationTargetType.value='';creationRelationId.value='';creationDefaults.value=taskCopyDefaults(task.value);creationOpen.value=true;}
async function createChild(){if(!task.value || !await commitEditing())return;creationRelation.value=undefined;creationTargetType.value='';creationRelationId.value='';creationDefaults.value={parent_id:task.value.id,type_id:task.value.type_id,line_ids:[...(task.value.line_ids || [])]};creationOpen.value=true;}
async function createRelated(){if(!task.value || !await commitEditing())return;const relation=selectedRelation.value;const target=relation?.target_type_id;creationRelationId.value=relation?.relation_id||'';creationTargetType.value=target||'';creationRelation.value=task.value;creationDefaults.value={type_id:target};creationOpen.value=true;}
async function created(){await load();emit('changed');}
const imageUploads=ref(0);
provide(richTextContext,{projectId:computed(()=>props.project.id),taskId:computed(()=>task.value?.id),uploads:imageUploads,attachmentUploaded(attachment){
  if(task.value?.id===attachment.task_id&&!task.value.attachments.some(item=>item.id===attachment.id))task.value.attachments=[...task.value.attachments,attachment];
}});
const commentAttachment=ref<HTMLInputElement>();
const dependenciesOpen=ref(false);
async function editDependencies(){if(await commitEditing())dependenciesOpen.value=true;}
const task = ref<Task>(),
  comment = ref(""),
  mentions = ref<string[]>([]),
  uploading = ref(false);
const relationCounts=ref<Record<string,number>>({});
const expandedChanges=ref<Record<string,boolean>>({});
const auditDisplay = computed(() => audit.value.map(event => ({
  ...event,
  title: activityValue(event.title),
  changes: (event.changes || []).map((change, index) => {
    const before = activityValue(change.before);
    const after = activityValue(change.after);
    const excerpt = activityExcerpt(before, after);
    const history = event.type.startsWith("worktile.history.");
    return {
      ...change, key: event.id + ":" + index, before, after, excerpt,
      parts: history ? [change.before_parts, change.after_parts] : [],
      truncated: before !== excerpt[0] || after !== excerpt[1],
    };
  }),
})));

function historyImageUrl(part: { image_id: string }) {
  return /^[0-9a-f]{32}$/.test(part.image_id) ? "/api/editor-images/" + part.image_id : "";
}
function auditAction(event:{type:string;title:string;changes?:unknown[]}){
  if(event.type.startsWith('worktile.history.'))return event.title.replace(/^Worktile 历史 · /,'');
  if(event.type==='task.liked')return '点赞任务';
  if(event.type==='task.comment')return /」有新回复(?:，提及：.*)?$/.test(event.title)?'新增回复':'新增评论';
  if(event.type==='task.attachment')return event.title.includes('删除')?'删除附件':'新增附件';
  if(event.changes?.length)return '';
  return event.title.replace(/^任务「.*」/s,'').trim();
}
const commentHasContent=computed(()=>!!richTextSummary(comment.value));
const replyTo=ref<Comment>(),posting=ref(false),deletingComment=ref('');
const commentList=ref<HTMLElement>(),commentComposer=ref<HTMLElement>();
function commentExcerpt(text:string){const value=richTextSummary(text);return value.slice(0,160)+(value.length>160?'…':'');}
function locateComment(id:string){const element=Array.from(commentList.value?.querySelectorAll<HTMLElement>('[data-comment-id]')||[]).find(element=>element.dataset.commentId===id);element?.scrollIntoView({block:'nearest',behavior:'smooth'});element?.focus({preventScroll:true});}
async function reply(comment:Comment){if(!task.value?.can_edit || posting.value || !await commitEditing())return;replyTo.value=comment;await nextTick();commentComposer.value?.scrollIntoView({block:'nearest',behavior:'smooth'});const inputs=commentComposer.value?.querySelectorAll<HTMLElement>('textarea,[contenteditable=true]');Array.from(inputs||[]).find(input=>input.getClientRects().length)?.focus();}
async function removeComment(comment:Comment){
 if(comment.author!==state.me?.id || comment.can_delete===false || deletingComment.value || !await commitEditing())return;
 try{await ElMessageBox.confirm('删除这条评论？','删除评论',{type:'warning',confirmButtonText:'删除',cancelButtonText:'取消'});}catch{return;}
 deletingComment.value=comment.id;
 try{await run(async()=>{await api('/tasks/'+shownId.value+'/comments/'+comment.id,'DELETE');if(replyTo.value?.id===comment.id)replyTo.value=undefined;await load();emit('changed');},'评论已删除');}finally{deletingComment.value='';}
}
const latestTypes=ref<TaskType[]>();
const hideCompletedChildren = ref(false);
const shownChildren = computed(() => (task.value?.children || []).filter(
  child => !hideCompletedChildren.value || !taskDone(child, effectiveTypes.value),
));
const effectiveTypes=computed(()=>props.project.types.map(type=>latestTypes.value?.find(fresh=>fresh.id===type.id)||type));

watch(task,value=>{previewModel.value=value ? {...JSON.parse(JSON.stringify(value)),successors:props.project.tasks.filter(t=>t.dependencies.includes(value.id)).map(t=>t.id)} : {};},{flush:'sync'});
const type = computed(() =>
  effectiveTypes.value.find((t) => t.id === task.value?.type_id),
);
const relatedTypes=computed(()=>[
 ...(type.value?.related_type_ids||[]).map(id=>({id,name:effectiveTypes.value.find(t=>t.id===id)?.name||'',target_type_id:id,relation_id:''})),
 ...(type.value?.relation_definitions||[]).map(r=>({id:'named:'+r.id,name:r.name,target_type_id:r.target_type_id,relation_id:r.id}))
].filter(r=>effectiveTypes.value.some(t=>t.id===r.target_type_id)));
const selectedRelation=computed(()=>relatedTypes.value.find(r=>'relations:'+r.id===section.value));
const commentEditor = ref<{ editor?: Editor; mode?: string }>();
const commentPlainText = computed(() => {
  const composer = commentEditor.value;
  if (composer?.mode && composer.mode !== "visual") return comment.value;
  void comment.value;
  const position = composer?.editor?.state.selection.$from;
  return position?.parent.textBetween(0, position.parentOffset, "\n", "\uFFFC") ?? "";
});
const mentionQuery = computed(() => commentPlainText.value.match(/@([^@\s]*)$/)?.[1]);
const mentionPicker = ref<"toolbar" | "text">();
const mentionPeople = computed(() => state.users.filter(user => user.active));
const mentionOptions = computed(() => {
  const query = mentionPicker.value === "text" ? (mentionQuery.value || "").toLocaleLowerCase() : "";
  return mentionPeople.value
    .filter(user => user.name.toLocaleLowerCase().includes(query))
    .map(user => ({ value: user.id, label: user.name }));
});
watch(mentionQuery, query => {
  mentionPicker.value = query === undefined ? undefined : "text";
});
function insertMention(id: string) {
  const person = mentionPeople.value.find(user => user.id === id);
  if (!person) return;
  const name = person.name;
  const editor = commentEditor.value?.editor;
  const query = mentionPicker.value === "text" ? mentionQuery.value : undefined;
  mentionPicker.value = undefined;
  const text = "@" + name + " ";
  if (!commentEditor.value?.mode || commentEditor.value.mode === "visual") {
    if (editor) {
      const { from, empty } = editor.state.selection;
      const chain = editor.chain().focus();
      if (query !== undefined && empty && from > query.length)
        chain.deleteRange({ from: from - query.length - 1, to: from });
      chain.insertContent({ type: "text", text }).run();
    }
  } else if (query !== undefined) {
    comment.value = comment.value.replace(/@([^@\s]*)$/, () => text);
  } else {
    comment.value += (comment.value && !/\s$/.test(comment.value) ? " " : "") + text;
  }
  if (!mentions.value.includes(id)) mentions.value.push(id);
}
const likeSaving=ref(false);
async function toggleLike(){
  const current=task.value;
  if(!current?.likes||likeSaving.value)return;
  likeSaving.value=true;
  try{
    await run(async()=>{
      const result=await api<NonNullable<Task['likes']>>('/tasks/'+current.id+'/like','PUT',{liked:!current.likes!.liked});
      if(task.value?.id===current.id)task.value.likes=result;
    });
  }finally{likeSaving.value=false;}
}
async function load() {
  if (props.modelValue && props.taskId) {
    const id = shownId.value || props.taskId;
    try {
    const [value, events, freshTypes] = await Promise.all([
      api<Task>("/tasks/" + id),
      api<TaskAuditPage>("/tasks/" + id + "/audit-page"),
      api<TaskType[]>("/types"),
    ]);
    if (id === (shownId.value || props.taskId)) {
      latestTypes.value=freshTypes;
      task.value = value;
      if(replyTo.value && !value.comments.some(comment=>comment.id===replyTo.value?.id)){replyTo.value=undefined;ElMessage.info('原评论已删除，已取消回复，草稿内容已保留');}
      auditRequest++;
      auditLoading.value = false;
      audit.value = events.items;
      auditCursor.value = events.next_before;
      const definitions=[...(effectiveTypes.value.find(t=>t.id===value.type_id)?.related_type_ids||[]).map(id=>({id,target_type_id:id,relation_id:''})),...(effectiveTypes.value.find(t=>t.id===value.type_id)?.relation_definitions||[]).map(r=>({id:'named:'+r.id,target_type_id:r.target_type_id,relation_id:r.id}))];
      const counts=await Promise.all(definitions.map(async r=>{const links=await api<Task[]>('/tasks/'+id+'/links?relation_id='+encodeURIComponent(r.relation_id));return [r.id,links.filter(t=>t.type_id===r.target_type_id).length] as const;}));
      if(id===(shownId.value||props.taskId))relationCounts.value=Object.fromEntries(counts);
    }
    } catch(error) {
      if(error instanceof ApiError && [403,404].includes(error.status)) {
        task.value=undefined;audit.value=[];emit('update:modelValue',false);emit('changed');
        ElMessage.info(error.status===403?'当前已无此任务的查看权限':'任务已不存在');
        return;
      }
      throw error;
    }
  }
}
watch(
  () => [props.modelValue, props.taskId],
  () => {
    task.value = undefined;
    inline.release();
    dependenciesOpen.value=false;
    expandedChanges.value={};
    auditRequest++;
    auditLoading.value = false;
    audit.value = [];
    auditCursor.value = null;
    comment.value = "";
    replyTo.value=undefined;
    mentions.value = [];
    mentionPicker.value = undefined;
    shownId.value = props.taskId;
    history.value = [];
    section.value = "info";
    void run(load);
  },
  { immediate: true },
);
async function post() {
  if(posting.value || imageUploads.value || !commentHasContent.value || !await commitEditing())return;
  if(posting.value)return;
  const id=shownId.value,text=comment.value,people=[...mentions.value],replyId=replyTo.value?.id;
  posting.value=true;
  try{await run(async () => {
    await api("/tasks/" + id + "/comments", "POST", {text,mentions:people,reply_to_id:replyId});
    if(id===shownId.value && comment.value===text){comment.value="";mentions.value=[];replyTo.value=undefined;}
    await load();emit("changed");await nextTick();if(commentList.value)commentList.value.scrollTop=commentList.value.scrollHeight;
  }, "评论已发表");}finally{posting.value=false;}
}
async function deleteAttachment(id:string,name:string){
  if(!task.value || !await commitEditing())return;
  try{await ElMessageBox.confirm('删除「'+name+'」？如需恢复，请联系管理员在后台附件管理中操作。','删除附件',{type:'warning',confirmButtonText:'删除',cancelButtonText:'取消'});}catch{return;}
  await run(async()=>{await api('/attachments/'+id+'/deletion','PATCH',{deleted:true,_version:task.value!._version});await load();emit('changed');},'附件已删除');
}
async function uploadFiles(files:File[]) {
  if(uploading.value||!task.value?.can_edit||!files.length)return;
  const id=shownId.value;
  uploading.value=true;
  let uploaded=0;
  const failed:string[]=[];
  try {
    for(const file of files){
      if(file.size>50*1024*1024){failed.push(file.name+'（超过50MB）');continue;}
      try {
        const data=new FormData();data.append('file',file);
        await api('/tasks/'+id+'/attachments','POST',data);uploaded++;
      } catch(error){failed.push(file.name+'（'+(error instanceof Error?error.message:'上传失败')+'）');}
    }
    if(uploaded){if(shownId.value===id)await run(load);emit('changed');ElMessage.success('已上传 '+uploaded+' 个附件');}
    if(failed.length)ElMessage.error('未上传：'+failed.join('、'));
  } finally {uploading.value=false;}
}
async function upload(ev:Event){
  const input=ev.target as HTMLInputElement;
  const files=Array.from(input.files||[]);input.value='';
  await uploadFiles(files);
}
</script>
<template>
  <TaskDetailShell :docked="aiDockOpen" :show-close="false"
    :model-value="modelValue"
    :title="task ? (taskDisplayNumber(task,type) ? taskDisplayNumber(task,type)+' · ' : '')+task.title : '任务详情'"
    :append-to-body="!aiDockOpen" :append-to="aiDockOpen ? '.workspace-primary' : 'body'" :modal="!aiDockOpen" :lock-scroll="!aiDockOpen" :modal-class="aiDockOpen ? 'task-docked-overlay' : ''" :class="{'task-detail-docked':aiDockOpen}" width="min(1440px, 90vw)" :before-close="beforeClose" class="task-detail-dialog" top="4vh"
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"

    ><template #header><div class="task-detail-heading"><div v-if="task" class="task-identity"><el-tag :style="{color:colorValue(type?.icon_color)}">{{type?.icon||'✓'}} {{type?.name}} <b>{{taskDisplayNumber(task,type)||task.id.slice(0,8)}}</b></el-tag><el-button link class="task-project-name" @click="openProject" :title="'进入项目：'+project.name">{{project.name}}</el-button><el-tag v-if="task.archived_at" type="info" size="small">已归档</el-tag><el-tag v-if="task.is_milestone" type="warning" size="small">◆ 里程碑</el-tag><el-tag v-if="['private','restricted'].includes(task.access_mode)" type="warning" size="small">隐私任务</el-tag></div><span v-else>任务详情</span><div class="task-header-actions"><el-button v-if="task?.likes" text class="task-like-button" :type="task.likes.liked?'primary':'default'" :aria-pressed="task.likes.liked" :disabled="likeSaving||!!task.archived_at||!!project.archived_at" :title="task.likes.liked?'取消点赞':'点赞'" @click="toggleLike">{{task.likes.liked?'已点赞':'点赞'}} {{task.likes.count}}</el-button><el-button v-if="task" text :icon="Share" aria-label="分享任务" title="分享任务" @click="openShare"/><el-dropdown v-if="task?.can_edit || task?.can_delete===true || canCopyCurrent" trigger="click" @command="moreAction"><el-button text :icon="MoreFilled" aria-label="任务更多操作"/><template #dropdown><el-dropdown-menu><el-dropdown-item v-if="canCopyCurrent" command="copy" :icon="CopyDocument">复制为新任务</el-dropdown-item><template v-if="task?.can_edit"><el-dropdown-item command="archive" :icon="Box">{{task.archived_at?'取消归档':'归档任务'}}</el-dropdown-item><el-dropdown-item command="milestone" :icon="Flag">{{task.is_milestone?'取消里程碑':'标记为里程碑'}}</el-dropdown-item><el-dropdown-item v-if="task.parent_id" command="detach" :icon="Connection">调整为主任务</el-dropdown-item><el-dropdown-item command="parent" :icon="Connection">{{task.parent_id?'调整父任务':'变更为子任务'}}</el-dropdown-item><el-dropdown-item command="type" :icon="Sort">变更类型</el-dropdown-item><el-dropdown-item command="access" :icon="Lock">访问权限</el-dropdown-item></template><el-dropdown-item v-if="task?.can_delete===true" command="delete" :icon="Delete" divided :disabled="deletingTask" class="task-delete-menu-item">{{deletingTask?'正在删除…':'删除任务'}}</el-dropdown-item></el-dropdown-menu></template></el-dropdown><el-button v-if="task" text :icon="Minus" aria-label="最小化任务" title="最小化任务" @click="minimizeCurrent"/><el-button text :icon="Close" aria-label="关闭任务详情" title="关闭任务详情" @click="beforeClose(()=>emit('update:modelValue',false))"/></div></div></template><template v-if="task">
      <el-button v-if="history.length" link @click="goBack">← 返回上个任务</el-button>
      <div class="detail task-detail-columns">
        <div class="task-information-pane">
          <div v-if="task.parent_task" class="task-parent-navigation">
            <span>父任务</span>
            <el-button link type="primary" :title="task.parent_task.title" @click="openLinked(task.parent_task.id)">
              <span class="task-parent-caption">{{ task.parent_task.number ? '#' + task.parent_task.number + ' ' : '' }}{{ task.parent_task.title }}</span>
            </el-button>
          </div>
      <el-form class="task-readonly-form task-heading-title" :model="previewModel" label-position="top" @submit.prevent><TaskFormFields :open-linked="openLinked" :model="previewModel" :project="project" :task="task" readonly :editable="!!task.can_edit" :save-field="saveInlineField" :only-keys="['title']"/></el-form>
      <el-form class="task-readonly-form task-summary-fields" :model="previewModel" label-position="top" @submit.prevent><TaskFormFields :open-linked="openLinked" :model="previewModel" :project="project" :task="task" readonly :editable="!!task.can_edit" :save-field="saveInlineField" :only-keys="['status','owner','start','due']"/></el-form>
          <el-tabs v-model="section" :before-leave="commitEditing"
            ><el-tab-pane label="任务信息" name="info" /><el-tab-pane
              :label="'子任务'+(task.children?.length?' '+task.children.length:'')"
              name="children" /><el-tab-pane
              v-for="related in relatedTypes" :key="related.id"
              :label="related.name+(relationCounts[related.id]?' '+relationCounts[related.id]:'')"
              :name="'relations:'+related.id" /><el-tab-pane
              label="依赖关系"
              name="dependencies" /><el-tab-pane
              :label="'附件 ' + (task.attachments?.length || 0)"
              name="attachments"
          /></el-tabs>
          <section v-if="section === 'info'">
            <el-form @submit.prevent :model="previewModel" :rules="{title:[{required:true,whitespace:true,message:'请填写任务标题',trigger:'blur'}],status:[{required:true,message:'请选择任务状态'}]}" hide-required-asterisk label-position="top" class="task-readonly-form">
              <TaskFormFields :open-linked="openLinked" :model="previewModel" :project="project" :task="task" readonly :editable="!!task.can_edit" :save-field="saveInlineField" :exclude-keys="['title','type_id','status','owner','start','due','dependencies','successors']" />
            </el-form>

          </section>
          <section v-if="section === 'children'">
            <div class="child-task-actions"><el-checkbox v-model="hideCompletedChildren">隐藏已完成任务</el-checkbox><el-button v-if="task.can_edit&&project.creatable_type_ids?.includes(task.type_id)" type="primary" @click="createChild">＋ 创建子任务</el-button></div>
            <el-table :data="shownChildren" row-key="id" class="task-children-table"
              ><template #empty><div class="task-children-empty"><strong>{{ task.children?.length ? '没有未完成的子任务' : '还没有子任务' }}</strong></div></template
              ><el-table-column prop="number" label="任务编号" min-width="120" sortable>
                <template #default="{ row }">{{ taskDisplayNumber(row, effectiveTypes.find(type => type.id === row.type_id)) || '—' }}</template>
              </el-table-column>
              <el-table-column prop="title" label="任务标题" min-width="220" sortable
                ><template #default="{ row }"
                  ><el-button link class="child-task-title" @click="openLinked(row.id)">{{
                    row.title
                  }}</el-button></template
                ></el-table-column
              ><el-table-column label="负责人" min-width="120"
                ><template #default="{ row }"><TaskCellEditor :task="row as Task" field="owner" label="负责人" :types="effectiveTypes" :project="project" @changed="childChanged"><UserDisplay :user-id="row.owner"/></TaskCellEditor></template></el-table-column
              ><el-table-column label="状态" width="120"><template #default="{row}"><TaskCellEditor :task="row as Task" field="status" label="状态" :types="effectiveTypes" :project="project" @changed="childChanged"><el-tag :style="taskStateChipStyle(childStatus(row as Task))">{{childStatus(row as Task)?.name||'未设置'}}</el-tag></TaskCellEditor></template></el-table-column
              ><el-table-column prop="due" label="截止时间" min-width="150" sortable><template #default="{row}"><TaskCellEditor :task="row as Task" field="due" label="截止时间" :types="effectiveTypes" :project="project" @changed="childChanged">{{row.due?formatDate(row.due):'未设置'}}</TaskCellEditor></template></el-table-column
              ><el-table-column prop="created_at" label="创建时间" min-width="170" sortable :sort-method="(a, b) => (Date.parse(a.created_at || '') || 0) - (Date.parse(b.created_at || '') || 0)">
                <template #default="{ row }">{{ row.created_at ? formatDate(row.created_at) : '—' }}</template>
              </el-table-column>
            </el-table
            >
          </section>
          <TaskRelations
            v-if="section.startsWith('relations:')"
            :key="section" :target-type-id="selectedRelation?.target_type_id" :relation-id="selectedRelation?.relation_id" :relation-name="selectedRelation?.name"
            :task="task"
            :project="project"
            @changed="
              load();
              emit('changed');
            "
            @create="createRelated"
            @open="openLinked"
          />
          <section v-if="section === 'dependencies'">
            <div class="section-head"><h3>前置任务</h3><el-button v-if="task.can_edit && project.can_manage" :icon="Edit" @click="editDependencies">编辑依赖关系</el-button></div>
            <div v-for="id in task.dependencies" :key="id" class="attachment">
              <el-button
                link
                :disabled="!project.tasks.some((t) => t.id === id)"
                @click="openLinked(id)"
                >{{
                  project.tasks.find((t) => t.id === id)?.title || "受限任务"
                }}</el-button
              >
            </div>
            <el-empty
              v-if="!task.dependencies.length"
              description="没有前置任务"
              :image-size="64"
            />
            <h3>后置任务</h3>
            <div
              v-for="next in project.tasks.filter((t) =>
                t.dependencies.includes(task!.id),
              )"
              :key="next.id"
              class="attachment"
            >
              <el-button link @click="openLinked(next.id)">{{
                next.title
              }}</el-button>
            </div>
            <p class="hint">
              前置 / 后置依赖参与自动排期。{{ project.can_manage ? '点击“编辑依赖关系”调整。' : '由项目管理员维护。' }}
            </p>
          </section>
          <section v-if="section === 'attachments'">
            <h3>附件</h3>
            <AttachmentDropZone v-if="task.can_edit" :busy="uploading" @files="uploadFiles"/>
            <el-empty
              v-if="!task.can_edit && !task.attachments?.length"
              description="暂无附件"
              :image-size="64"
            />
            <div v-for="a in task.attachments" :key="a.id" class="attachment">
              <div>
                {{ a.name
                }}<span class="sub"
                  >{{ (a.size / 1024).toFixed(1) }} 千字节 ·
                  {{ formatDate(a.created_at) }}</span
                >
              </div>
              <div class="toolbar">
                <a :href="'/api/attachments/'+a.id+'/view'" target="_blank" rel="noopener noreferrer">预览</a
                ><a :href="'/api/attachments/' + a.id + '/download'">下载</a><el-button v-if="task.can_edit" size="small" text type="danger" @click="deleteAttachment(a.id,a.name)">删除</el-button>
              </div>
            </div>

          </section>
        </div>
        <aside class="task-discussion">
          <el-tabs v-model="sidebar"
            ><el-tab-pane
              :label="'评论 ' + (task.comments?.length || 0)"
              name="comments" /><el-tab-pane label="动态" name="audit"
          /></el-tabs>
          <section v-if="sidebar === 'comments'" class="task-comments-panel">
            <div ref="commentList" class="task-comment-list" aria-label="任务评论列表">
              <article v-for="c in task.comments" :key="c.id" class="comment" :data-comment-id="c.id" tabindex="-1">
                <header class="task-comment-header"><UserDisplay :user-id="c.author"/><time class="muted">{{formatDate(c.created_at)}}</time><div class="task-comment-actions"><el-button v-if="task.can_edit" text :icon="ChatDotRound" aria-label="回复此评论" title="回复" :disabled="posting || !!deletingComment" @click="reply(c)"/><el-button v-if="c.author===state.me?.id && c.can_delete!==false" text :icon="Delete" aria-label="删除此评论" title="删除" :loading="deletingComment===c.id" :disabled="!!deletingComment" @click="removeComment(c)"/></div></header>
                <button v-if="c.reply_to" type="button" class="task-comment-reference" :disabled="c.reply_to.deleted" @click="locateComment(c.reply_to.id)"><span>回复 <UserDisplay :user-id="c.reply_to.author"/></span><span>{{c.reply_to.deleted?'原评论已删除':c.reply_to.excerpt}}</span></button>
                <RichTextContent :value="c.text" image-preview/>
                <div v-if="c.mentions?.length" class="task-comment-mentions"><el-tag v-for="person in c.mentions" :key="person" size="small">@<UserDisplay :user-id="person"/></el-tag></div>
              </article>
              <p v-if="!task.comments.length" class="task-comments-empty">还没有评论，写下第一条讨论吧</p>
            </div>
            <div v-if="task.can_edit" ref="commentComposer" class="task-comment-composer">
              <div v-if="replyTo" class="task-comment-replying"><div><span>回复 <UserDisplay :user-id="replyTo.author"/></span><p>{{commentExcerpt(replyTo.text)}}</p></div><el-button text :icon="Close" aria-label="取消回复" title="取消回复" :disabled="posting" @click="replyTo=undefined"/></div>
              <RichTextEditor ref="commentEditor" v-model="comment" :label="replyTo?'回复评论':'任务评论'" compact submit-on-enter @submit="post"><template #tools><el-button text :icon="Paperclip" aria-label="评论添加附件" :disabled="uploading || posting" @click="commentAttachment?.click()"/><el-button text aria-label="提及人员" :aria-expanded="!!mentionPicker" @mousedown.prevent @click="mentionPicker = mentionPicker ? undefined : 'toolbar'">@</el-button></template></RichTextEditor><div class="task-comment-send-row"><span class="hint">Enter 发送 · Shift+Enter 换行</span><el-button type="primary" :loading="posting" :disabled="posting || !commentHasContent || imageUploads>0" @click="post">发送</el-button></div><input ref="commentAttachment" type="file" hidden @change="upload"/>
              <div v-if="mentionPicker" class="mention-options" @keydown.esc.stop="mentionPicker = undefined">
                <TaskCellOptions :key="mentionPicker" :options="mentionOptions" label="提及人员"
                  @update:model-value="id => { if (typeof id === 'string') insertMention(id) }">
                  <template #option="{ option }"><UserDisplay :user-id="option.value" /></template>
                </TaskCellOptions>
              </div>
              <div v-if="mentions.length" class="toolbar"><el-tag v-for="id in mentions" :key="id" closable @close="mentions=mentions.filter(person=>person!==id)">@<UserDisplay :user-id="id"/></el-tag></div>
            </div>
          </section>
          <section v-if="sidebar === 'audit'">
            <article v-for="event in auditDisplay" :key="event.id" class="task-audit-event">
              <header class="task-audit-meta"><span class="task-audit-actor"><UserDisplay :user-id="event.actor" fallback="系统"/><span v-if="event.type.startsWith('worktile.history.')">Worktile 历史</span><span v-if="auditAction(event)">{{auditAction(event)}}</span></span><time>{{ formatDate(event.created_at) }}</time></header>
              <div v-for="change in event.changes" :key="change.key" class="task-audit-change">
                <span class="task-audit-field">{{ change.field }}</span>
                <dl>
                  <template v-for="(label, side) in ['变更前', '变更后']" :key="label">
                    <dt>{{ label }}</dt>
                    <dd>
                      <template v-if="change.parts[side] && (!change.truncated || expandedChanges[change.key])">
                        <template v-for="(part, index) in change.parts[side]" :key="index">
                          <template v-if="typeof part === 'string'">{{ part }}</template>
                          <el-image v-else-if="historyImageUrl(part)" class="history-image"
                            :src="historyImageUrl(part)" :preview-src-list="[historyImageUrl(part)]"
                            preview-teleported alt="Worktile 历史图片">
                            <template #error>图片暂不可用</template>
                          </el-image>
                        </template>
                      </template>
                      <template v-else>{{ expandedChanges[change.key] ? [change.before, change.after][side] : change.excerpt[side] }}</template>
                    </dd>
                  </template>
                </dl>
                <el-button v-if="change.truncated" link type="primary" @click="expandedChanges[change.key]=!expandedChanges[change.key]">{{ expandedChanges[change.key] ? '收起' : '展开变更内容' }}</el-button>
              </div>
            </article>
            <el-button v-if="auditCursor" link type="primary" :loading="auditLoading" @click="loadOlderAudit">
              加载更早动态
            </el-button>
            <el-empty
              v-if="!audit.length"
              description="暂无动态"
              :image-size="64"
            />
          </section>
        </aside></div></template
    ><TaskEditor v-model="dependenciesOpen" :project="project" :task="task" @saved="created"/><TaskEditor v-model="creationOpen" :project="{...project,types:creationTypes}" :initial="creationDefaults" :relation-from="creationRelation" :relation-id="creationRelationId" @saved="created"/><template #footer><div class="task-detail-footer">            <div v-if="task" class="record-meta">
              <span
                ><UserDisplay :user-id="task.created_by"/> 创建于
                {{ formatDate(task.created_at) }}</span
              ><span v-if="task.updated_at"
                ><UserDisplay v-if="task.updated_by" :user-id="task.updated_by"/> 更新于 {{ formatDate(task.updated_at) }}</span
              >
              <span class="task-actual-start" title="首次进入进行中时记录，独立于排期开始时间；历史时间不追溯">实际开始时间：{{task.actual_started_at?formatDate(task.actual_started_at):'未记录'}}</span>
            </div><div class="task-detail-actions"><el-button :disabled="deletingTask" @click="beforeClose(()=>emit('update:modelValue',false))">关闭</el-button></div></div></template></TaskDetailShell>
<el-dialog v-model="shareOpen" title="分享任务到钉钉" width="min(520px, 92vw)" append-to-body :close-on-click-modal="false" :close-on-press-escape="!shareBusy" :show-close="!shareBusy">
 <p>选择具备任务查看权限且已绑定钉钉的接收人。</p>
 <UserSelect :model-value="shareRecipients" :users="shareUsers" multiple :disabled="shareLocked" placeholder="选择钉钉接收人" @update:model-value="value=>shareRecipients=Array.isArray(value)?value:[]"/>
 <el-alert v-if="shareResult" :type="shareResult.accepted?'success':'warning'" :closable="false" :title="shareResult.accepted?'钉钉已受理分享请求，实际送达请由接收人确认':shareResult.status==='sending'?'请求正在处理中，请勿重复发送':shareResult.status==='unknown'?'发送状态未知，请先核对回执，勿重复发送':shareResult.error||'分享未受理'"/>
 <el-alert v-if="shareError" type="warning" :closable="false" :title="shareError"/>
 <template #footer><el-button :disabled="shareBusy" @click="shareOpen=false">关闭</el-button><el-button type="primary" :loading="shareBusy" :disabled="shareLocked || !shareRecipients.length" @click="shareTask">发送任务卡片</el-button></template>
</el-dialog>
<el-dialog :model-value="morePanel==='parent'" :title="task?.parent_id?'调整父任务':'变更为子任务'" width="min(520px,92vw)" append-to-body :close-on-click-modal="false" :close-on-press-escape="!moreBusy" :show-close="!moreBusy" @update:model-value="value=>{if(!value&&!moreBusy)morePanel='';}">
 <el-form label-position="top" @submit.prevent="parentDraft&&saveMore()"><el-form-item label="父任务"><el-select v-model="parentDraft" filterable :disabled="moreBusy" placeholder="选择父任务" aria-label="选择父任务" style="width:100%"><el-option v-for="candidate in parentCandidates" :key="candidate.id" :value="candidate.id" :label="'#'+candidate.number+' '+candidate.title"/></el-select></el-form-item></el-form>
 <p class="hint">仅可选择有编辑权限的任务，不能选择当前任务或其后代。</p>
 <template #footer><el-button :disabled="moreBusy" @click="morePanel=''">取消</el-button><el-button type="primary" :loading="moreBusy" :disabled="moreBusy||!parentDraft" @click="saveMore">保存</el-button></template>
</el-dialog>
<el-dialog :model-value="morePanel==='type'" title="变更任务类型" width="min(520px,92vw)" append-to-body :close-on-click-modal="false" :close-on-press-escape="!moreBusy" :show-close="!moreBusy" @update:model-value="value=>{if(!value&&!moreBusy)morePanel='';}">
 <el-form label-position="top" @submit.prevent="typeDraft&&saveMore()"><el-form-item label="新任务类型"><el-select v-model="typeDraft" filterable :disabled="moreBusy" placeholder="选择任务类型" aria-label="选择任务类型" style="width:100%"><el-option v-for="candidate in project.types" :key="candidate.id" :value="candidate.id" :label="candidate.name" :disabled="candidate.id===task?.type_id || !project.creatable_type_ids?.includes(candidate.id)"/></el-select></el-form-item></el-form>
 <p class="hint">变更后若原状态在新类型中不存在，任务状态将重置为新类型的第一个状态；已有属性数据会保留。</p>
 <template #footer><el-button :disabled="moreBusy" @click="morePanel=''">取消</el-button><el-button type="primary" :loading="moreBusy" :disabled="moreBusy||!typeDraft" @click="saveMore">保存</el-button></template>
</el-dialog></template>

<style>
/* 弹窗外壳（teleport 到 body，必须非 scoped） */
/* Element Plus 会把 --el-dialog-padding-primary 应用为弹窗容器自身内边距，
   与下方 header/body/footer 的内边距叠加，导致任务详情一周边距过大（左右达 40px）。 */
.el-dialog.task-detail-dialog{padding:0;}
.task-detail-dialog{border-radius:var(--pms-radius-lg);overflow:hidden;box-shadow:var(--pms-shadow-md);container-name:task-detail;container-type:inline-size;display:flex;flex-direction:column;max-height:92dvh;margin-bottom:4vh;}
.task-detail-dialog:not(.task-detail-docked){height:92dvh;}
.task-detail-dialog > .el-dialog__header{flex:none;margin:0;padding:16px 20px 12px;border-bottom:1px solid var(--pms-border-subtle);}
.task-detail-dialog > .el-dialog__body{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden;padding:14px 20px 0;}
.task-detail-dialog > .el-dialog__footer{flex:none;padding:12px 20px 14px;border-top:1px solid var(--pms-border-subtle);}
/* 只读数值字段不再显示加减按钮，避免出现两个无意义的空方块 */
.task-detail-dialog .el-input-number.is-disabled{width:100%!important;max-width:220px;}
.task-detail-dialog .el-input-number.is-disabled .el-input-number__decrease,
.task-detail-dialog .el-input-number.is-disabled .el-input-number__increase{display:none;}
.task-detail-dialog .el-input-number.is-disabled .el-input__wrapper{background:transparent;box-shadow:none!important;padding-left:0;}
@container task-detail (max-width:850px){.task-detail-dialog > .el-dialog__body{overflow:auto;display:block}}
@media(max-width:850px){.task-detail-dialog > .el-dialog__body{overflow:auto;display:block}}
</style>

<style scoped>
/* ==========================================================================
   任务详情：结构样式
   1) 骨架   2) 头部与标题   3) 信息表单   4) 子任务/依赖/附件
   5) 评论与动态   6) 底部信息   7) 响应式
   ========================================================================== */

/* ---------- 1. 骨架 ---------- */
.task-detail-columns{--task-summary-columns:4;--task-field-columns:2;display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:20px;align-items:stretch;min-width:0;min-height:0;flex:1;overflow:hidden}
.task-information-pane{min-width:0;min-height:0;padding:0 16px 16px 0;overflow:auto}
.task-discussion{min-width:0;min-height:0;display:flex;flex-direction:column;padding:2px 0 10px 20px;border-left:1px solid var(--pms-border-subtle);overflow:hidden}
.task-detail-actions{display:flex;align-items:center;gap:8px;margin-left:auto;flex:none}
.task-detail-actions>.el-button{margin-left:0}

/* ---------- 2. 头部与标题 ---------- */
.task-identity{flex:1;min-width:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12px}
.task-identity :deep(.el-tag){height:24px;padding:0 9px;border-color:transparent;background:color-mix(in srgb,currentColor 9%,transparent);font-size:12px;font-weight:500}
.task-identity b{margin-left:6px;font-weight:600;font-variant-numeric:tabular-nums}
.task-project-name{max-width:300px;margin-left:2px;padding-left:10px;border-left:1px solid var(--pms-border-subtle);color:var(--pms-text-secondary);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.task-project-name:hover{color:var(--pms-primary)}
.task-header-actions{display:flex;align-items:center;gap:2px;flex:none}
.task-header-actions>.el-button,.task-header-actions :deep(.el-dropdown>.el-button){width:28px;height:28px;margin:0;padding:0;border-radius:var(--pms-radius-sm);color:var(--pms-text-secondary)}
.task-header-actions>.task-like-button{width:auto;padding:0 8px;white-space:nowrap;}
.task-header-actions>.task-like-button[aria-pressed="true"]{color:var(--el-color-primary);}
.task-header-actions>.el-button:hover,.task-header-actions :deep(.el-dropdown>.el-button:hover){background:var(--pms-surface-muted);color:var(--pms-text)}

.task-parent-navigation{display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:var(--el-font-size-base);line-height:22px;color:var(--el-text-color-secondary)}
.task-parent-navigation > span{flex:none}
.task-parent-navigation .el-button,.task-parent-navigation .el-button :deep(span){min-width:0}
.task-parent-caption{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.task-heading-title{margin:0 0 12px}
.task-heading-title :deep(.el-form-item),.task-heading-title :deep(.el-form-item__label){margin:0!important;padding:0!important}
.task-heading-title :deep(.el-form-item__label){display:none}
.task-heading-title :deep(.el-form-item__content){min-height:32px;line-height:32px}
.task-heading-title :deep(.inline-editable-field){padding:0!important}
.task-heading-title :deep(.el-input),.task-heading-title :deep(.el-input__wrapper){height:36px;min-height:36px}
.task-heading-title :deep(.el-input__inner){height:32px;line-height:28px;font-size:20px;font-weight:600;letter-spacing:-.01em}
.task-heading-title :deep(.task-title-display){font-size:20px;line-height:28px;font-weight:600;letter-spacing:-.01em}

/* ---------- 3. 摘要与信息表单 ---------- */
.task-summary-fields{--task-field-columns:var(--task-summary-columns,4);margin:0 0 16px;padding:12px 14px;border:1px solid var(--pms-border-subtle);border-radius:var(--pms-radius-lg);background:var(--pms-surface-muted)}
.task-summary-fields :deep(.form-grid){gap:4px 20px}
.task-summary-fields :deep(.el-form-item){margin-bottom:0}
.task-summary-fields :deep(.el-form-item__content){min-height:26px;font-size:13px;font-weight:500;line-height:22px;color:var(--pms-text)}
.task-summary-fields :deep(.inline-editable-field){padding:0!important}

.task-readonly-form :deep(.el-input.is-disabled .el-input__inner),.task-readonly-form :deep(.el-select__wrapper.is-disabled .el-select__selected-item){-webkit-text-fill-color:var(--pms-text);color:var(--pms-text)}
.task-readonly-form :deep(.form-grid){grid-template-columns:repeat(var(--task-field-columns,2),minmax(0,1fr))}
.task-readonly-form :deep(.form-grid),.task-readonly-form :deep(.dynamic-fields-grid){gap:10px 24px;margin:0;padding:0}
.task-readonly-form :deep(.dynamic-fields-grid){margin-top:12px}
.task-readonly-form :deep(.el-form-item),.task-readonly-form :deep(.inline-editable-field),.task-readonly-form :deep(.inline-custom-field){margin:0!important;padding:0!important;min-width:0}
.task-readonly-form :deep(.el-form-item__label){padding:0!important;margin-bottom:4px;height:auto;font-size:12px;line-height:17px;font-weight:500;color:var(--pms-text-secondary)}
.task-readonly-form :deep(.el-form-item__content){line-height:22px;min-height:28px;font-size:13px;color:var(--pms-text)}
.task-readonly-form :deep(.rich-content){width:100%;line-height:1.75}
.task-readonly-form :deep(.rich-content p){margin:4px 0}
.task-readonly-form :deep(.inline-editable-field:not(.inline-field-active) .el-input__wrapper),.task-readonly-form :deep(.inline-editable-field:not(.inline-field-active):not(.task-status-field) .el-select__wrapper),.task-readonly-form :deep(.inline-custom-field:not(.inline-custom-active) .el-input__wrapper),.task-readonly-form :deep(.inline-custom-field:not(.inline-custom-active) .el-select__wrapper){padding-left:0!important}
.task-readonly-form :deep(.inline-editable-field),.task-readonly-form :deep(.inline-custom-field){border-radius:var(--pms-radius-sm);transition:background-color var(--pms-transition-fast)}
.task-readonly-form :deep(.el-select__wrapper),.task-readonly-form :deep(.el-input__wrapper){min-height:30px}
.task-readonly-form :deep(.el-input__inner){height:26px;line-height:26px}
.task-information-pane :deep(.el-form-item){margin-bottom:10px}
.task-information-pane :deep(.inline-editable-field){margin:0;padding:2px 8px}
.task-information-pane :deep(.el-form-item__label){margin-bottom:3px}
.task-information-pane .task-summary-fields :deep(.el-form-item__label){margin-bottom:8px;font-size:var(--el-font-size-extra-small);line-height:18px;font-weight:400;color:var(--pms-tone-10)}
.task-information-pane :deep(.rich-content){line-height:1.8;padding:2px 0}
.task-description-view{position:relative;width:100%;min-height:44px}
.task-description-view>.el-button{float:right}

/* ---------- 4. 子任务 / 依赖 / 附件 ---------- */
.child-task-actions{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px}
.task-children-table{border:1px solid var(--pms-border);border-radius:var(--pms-radius-md);overflow:hidden}
.task-children-table .child-task-title{font-size:13px;line-height:20px;font-weight:500;white-space:normal;text-align:left}
.task-children-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:34px 0;color:var(--pms-text-tertiary);font-size:12px;line-height:18px}
.task-children-empty strong{font-size:13px;font-weight:500;color:var(--pms-text-secondary)}
.task-information-pane .attachment{margin:8px 0;padding:10px 12px;border:1px solid var(--pms-border-subtle);border-radius:var(--pms-radius-md);font-size:13px}
.task-information-pane .attachment .sub{display:block;margin-top:2px;font-size:11px;color:var(--pms-text-tertiary)}

/* ---------- 5. 评论与动态 ---------- */
.task-discussion>.el-tabs{flex:none}
.task-comments-panel{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden}
.task-comment-list{flex:1;min-height:0;overflow:auto;padding-right:4px}
.task-comment-list>.comment{padding:14px 0;border-bottom:1px solid var(--pms-border-subtle);outline:0}
.task-comment-list>.comment:last-child{border-bottom:0}
.task-comment-list>.comment:focus{background:var(--pms-surface-muted)}
.task-comment-header{display:flex;align-items:center;gap:8px;min-width:0;font-size:12px;line-height:18px}
.task-comment-header>time{white-space:nowrap;font-size:11px;color:var(--pms-text-tertiary)}
.task-comment-actions{display:flex;gap:2px;margin-left:auto;flex:none}
.task-comment-actions>.el-button{margin:0;padding:4px;min-height:24px;height:24px;color:var(--pms-text-tertiary)}
.task-comment-actions>.el-button:hover{color:var(--pms-primary)}
.task-comment-list :deep(.rich-content){margin-top:6px;font-size:13px;line-height:21px;color:var(--pms-text)}
.task-comment-list :deep(.user-display){font-size:12px}
.task-comment-reference{display:flex;flex-direction:column;gap:4px;width:100%;box-sizing:border-box;margin-top:8px;padding:8px 12px;background:var(--pms-surface-muted);border:0;border-left:2px solid var(--pms-border-strong);border-radius:var(--pms-radius-sm);text-align:left;font:inherit;font-size:12px;line-height:18px;color:var(--pms-text-secondary);cursor:pointer}
.task-comment-reference>span:first-child,.task-comment-replying>div>span{display:flex;align-items:center;gap:4px}
.task-comment-reference>span:last-child{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.task-comment-reference:disabled{cursor:default}
.mention-options{margin-top:8px;padding:8px;border:1px solid var(--el-border-color-light);border-radius:var(--pms-radius-sm)}
.task-comment-mentions{display:flex;gap:4px;flex-wrap:wrap;margin-top:8px}
.task-comments-empty{display:flex;min-height:120px;align-items:center;justify-content:center;margin:4px 0 0;border:1px dashed var(--pms-border);border-radius:var(--pms-radius-lg);background:var(--pms-surface-muted);color:var(--pms-text-tertiary);font-size:12px}
.task-comment-composer{flex:none;margin-top:12px;padding-top:12px;border-top:1px solid var(--pms-border-subtle)}
.task-comment-composer :deep(.rich-editor){border-radius:var(--pms-radius-lg)}
.task-comment-composer :deep(.comment-editor .tiptap){min-height:80px!important;max-height:180px;padding:10px 12px}
.task-comment-composer :deep(.comment-editor-bottom){padding:4px 8px;background:var(--pms-surface-muted);border-top:1px solid var(--pms-border-subtle)}
.task-comment-send-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:8px}
.task-comment-send-row>.hint{margin:0;font-size:11px;line-height:18px;color:var(--pms-text-tertiary)}
.task-comment-send-row>.el-button{margin-left:auto;height:28px;padding:0 14px;font-size:12px}
.task-comment-replying{display:flex;gap:8px;align-items:flex-start;padding:8px 12px;margin-bottom:8px;border-radius:var(--pms-radius-sm);background:var(--pms-surface-muted);font-size:12px;line-height:18px;color:var(--pms-text-secondary)}
.task-comment-replying>div{min-width:0;flex:1}
.task-comment-replying p{margin:4px 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.task-comment-replying>.el-button{margin:0;padding:0;height:24px;min-height:24px}
.task-discussion>section:not(.task-comments-panel){flex:1;min-height:0;overflow:auto}

.task-audit-event{padding:14px 0;border-bottom:1px solid var(--pms-border-subtle);font-size:12.5px;line-height:20px}
.task-audit-event:first-child{padding-top:0}
.task-audit-change{margin-top:8px;padding:10px 12px;background:var(--pms-surface-muted);border:1px solid var(--pms-border-subtle);border-radius:var(--pms-radius-md);overflow-wrap:anywhere}
.task-audit-field{font-weight:500;color:var(--pms-text)}
.task-audit-change dl{display:grid;grid-template-columns:44px minmax(0,1fr);gap:4px 8px;margin:8px 0 0}
.task-audit-change dt{color:var(--pms-text-tertiary);font-size:11px}
.task-audit-change dd{margin:0;white-space:pre-wrap;min-width:0}
.history-image{display:block;max-width:100%;margin:4px 0;cursor:zoom-in}
.task-audit-change>.el-button{font-size:12px;margin-top:8px}
.task-audit-meta{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin:0 0 8px;font-size:11.5px;line-height:18px;color:var(--pms-text-tertiary)}
.task-audit-actor{display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px}
.task-audit-meta :deep(.user-display){font-size:11.5px}

/* ---------- 6. 底部信息 ---------- */
.task-detail-footer{display:flex;align-items:center;justify-content:space-between;gap:16px;text-align:left}
.task-detail-footer>.record-meta{margin:0;padding:0;border:0;min-width:0;row-gap:6px;gap:6px 12px;font-size:11.5px;line-height:18px;color:var(--pms-text-tertiary)}
.record-meta>span{display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap}
.record-meta>span+span{padding-left:12px;border-left:1px solid var(--pms-border-subtle)}
.task-detail-footer :deep(.user-display){font-size:11.5px}
.task-detail-footer>.el-button{margin-left:auto;flex:none}
.task-detail-actions>.el-button{height:30px;padding:0 16px;border-radius:var(--pms-radius-sm)}

/* ---------- 7. 响应式 ---------- */
@container task-detail (max-width:1000px){.task-detail-columns{--task-summary-columns:2}}
@media(max-width:1000px){.task-detail-columns{--task-summary-columns:2}}
@container task-detail (max-width:850px){
  .task-detail-columns{grid-template-columns:minmax(0,1fr);overflow:visible;flex:none;gap:0}
  .task-information-pane{padding:0;overflow:visible}
  .task-discussion{padding:16px 0 0;border-left:0;border-top:1px solid var(--pms-border-subtle);position:static;top:auto;max-height:none;overflow:visible}
  .task-comments-panel{min-height:320px;max-height:70vh}
}
@media(max-width:850px){
  .task-detail-columns{grid-template-columns:minmax(0,1fr);overflow:visible;flex:none;gap:0}
  .task-information-pane{padding:0;overflow:visible}
  .task-discussion{padding:16px 0 0;border-left:0;border-top:1px solid var(--pms-border-subtle);position:static;top:auto;max-height:none;overflow:visible}
  .task-comments-panel{min-height:320px;max-height:70vh}
}
@container task-detail (max-width:520px){
  .task-detail-columns{--task-summary-columns:1;--task-field-columns:1}
  .task-summary-fields{padding:10px 12px}
  .task-detail-footer{align-items:flex-end}
  .task-detail-footer>.record-meta{gap:6px}
  .record-meta>span+span{padding-left:0;border-left:0}
  .task-information-pane{padding:4px 0 12px}
}
@media(max-width:520px){
  .task-detail-columns{--task-summary-columns:1;--task-field-columns:1}
  .task-summary-fields{padding:10px 12px}
  .task-detail-footer{align-items:flex-end}
  .task-detail-footer>.record-meta{gap:6px}
  .record-meta>span+span{padding-left:0;border-left:0}
  .task-information-pane{padding:4px 0 12px}
}

/* 删除操作保持危险色 */
.task-delete-menu-item{color:var(--el-color-danger)}
</style>
