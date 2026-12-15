<script setup lang="ts">
import { inject, ref, watch, computed, onBeforeUnmount } from "vue";
import { EditorContent, useEditor } from "@tiptap/vue-3";
import type { Mark } from '@tiptap/pm/model';
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import {ResizableImage} from "../utils/resizableImage";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { Markdown } from "@tiptap/markdown";
import { ElMessage, ElMessageBox } from "element-plus";
import {api} from "../api";
import {richTextContext,type RichTextAttachment} from "../utils/richtext";
import {editorContent,editorMarkdown,ImportedParagraph,ImportedHeading,ImportedTextStyle,ImportedAlignment,needsHtmlMarkdown} from "../utils/richtextFormat";
import {ImageClipboard,hasEditorImageFragment} from "../utils/richtextClipboard";
import RichFormatToolbar from "./RichFormatToolbar.vue";
import {attachmentViewerLink} from "../utils/attachmentLinks";
import {AttachmentVideo,PendingAttachmentVideo,attachmentContent,clipboardFiles,unavailableClipboardFile,ATTACHMENT_BYTES} from "../utils/richtextAttachments";
import {FullScreen,Close,Paperclip} from "@element-plus/icons-vue";
import RichTextContent from "./RichTextContent.vue";
const props = defineProps<{
  modelValue?: string;
  label?: string;
  disabled?: boolean;
  compact?: boolean;
  submitOnShiftEnter?: boolean;
  submitOnEnter?: boolean;
  /** 非任务场景的图片上传：返回图片地址；提供后粘贴或选择图片时调用，取代任务附件上传。 */
  uploadImage?: (file: File) => Promise<string>;
}>();
const emit = defineEmits<{ (e: "update:modelValue", value: string): void; (e: "submit"): void }>();
function submitShortcut(event:KeyboardEvent){
  const matches=props.submitOnEnter ? !event.shiftKey : props.submitOnShiftEnter && event.shiftKey;
  if(!matches || props.disabled || event.key!=="Enter" || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.keyCode===229 || !(event.target instanceof HTMLElement) || !event.target.closest('[role="textbox"],textarea'))return;
  event.preventDefault();event.stopPropagation();
  if(!event.repeat)emit("submit");
}
const context=inject(richTextContext,undefined),imageBusy=ref(false),attachmentInput=ref<HTMLInputElement>(),previewSource=ref('');
function previewImage(event:MouseEvent){if(!(event.target instanceof HTMLImageElement))return;const source=event.target.currentSrc||event.target.src;if(!source)return;event.preventDefault();event.stopPropagation();previewSource.value=source;}
function selectAttachments(event:Event){const input=event.target as HTMLInputElement;void pasteFiles(Array.from(input.files||[]));input.value='';}
async function pasteFiles(files:File[]){
  if(!context){
    // 非任务场景（如 ASPICE 评论）没有任务上下文：由调用方提供图片上传实现，仅支持图片。
    if(!props.uploadImage){ElMessage.warning('请在任务中粘贴图片或附件');return;}
    imageBusy.value=true;
    try{
      for(const file of files){
        if(!file.type.startsWith('image/')){ElMessage.warning('此处仅支持插入图片');continue;}
        if(file.size>5*1024*1024){ElMessage.warning('每张图片最多5兆字节');continue;}
        const url=await props.uploadImage(file);editor.value?.chain().focus().setImage({src:url,alt:'图片'}).run();
      }
    }catch(error){ElMessage.error(error instanceof Error ? error.message : '图片上传失败，请重试');}
    finally{imageBusy.value=false;}
    return;
  }
  if(imageBusy.value){ElMessage.warning('附件正在上传，请完成后再粘贴');return;}
  imageBusy.value=true;context.uploads.value++;
  const videoExtensions=/\.(mp4|webm|ogg|mov)$/i;
  try{
    for(const file of files){
      const isImage=file.type.startsWith('image/');
      if(file.size>(isImage?5*1024*1024:ATTACHMENT_BYTES)){ElMessage.warning(isImage?'每张图片最多5兆字节':'附件不得超过50MB');continue;}
      if(isImage){
        const body=new FormData();body.append('file',file,file.name || 'clipboard.png');
        body.append('project_id',context.projectId.value);if(context.taskId.value)body.append('task_id',context.taskId.value);const image=await api<{url:string}>('/editor-images','POST',body);editor.value?.chain().focus().setImage({src:image.url,alt:'图片'}).run();
      }
      else if(!context.taskId.value&&videoExtensions.test(file.name)){
        // 创建任务时暂无 taskId：视频以占位节点暂存，任务创建后由 flushPendingAttachments 上传并替换（13692）。
        const token=(crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random()).replace(/-/g,'');
        const url=URL.createObjectURL(file);
        pendingAttachments.value.push({token,file,url});
        if(context.pendingAttachments)context.pendingAttachments.value++;
        editor.value?.chain().focus().insertContent(
          {type:'pendingAttachmentVideo',attrs:{src:url,name:file.name,token}},
        ).run();
        ElMessage.info('视频已暂存，保存任务后自动上传');
      }
      else{
        if(!context.taskId.value){ElMessage.warning('请先保存任务，再粘贴视频或附件');continue;}
        const body=new FormData();body.append('file',file,file.name || 'attachment');
        const attachment=await api<RichTextAttachment>('/tasks/'+context.taskId.value+'/attachments','POST',body);editor.value?.chain().focus().insertContent(attachmentContent(attachment,file)).run();context.attachmentUploaded?.(attachment);
      }
    }
  }catch(error){ElMessage.error(error instanceof Error ? error.message : '附件上传失败，请重试');}
  finally{imageBusy.value=false;context.uploads.value--;}
}
// 任务创建成功后上传占位视频并替换占位节点为真实附件内容（13692）。
const pendingAttachments=ref<{token:string;file:File;url:string}[]>([]);
function clearPendingAttachments() {
  for (const item of pendingAttachments.value) URL.revokeObjectURL(item.url);
  if (context?.pendingAttachments) context.pendingAttachments.value -= pendingAttachments.value.length;
  pendingAttachments.value = [];
}
async function flushPendingAttachments(taskId:string) {
  const instance = editor.value;
  if (!instance) return false;
  let success = true;
  const findPlaceholder = (token: string) => {
    let position: { from: number; to: number } | undefined;
    instance.state.doc.descendants((node, pos) => {
      if (node.type.name === 'pendingAttachmentVideo' && node.attrs.token === token) {
        position = { from: pos, to: pos + node.nodeSize };
      }
    });
    return position;
  };
  try {
    for (const item of pendingAttachments.value) {
      if (!findPlaceholder(item.token)) continue;
      try {
        const body = new FormData();
        body.append('file', item.file, item.file.name);
        const attachment = await api<RichTextAttachment>('/tasks/'+taskId+'/attachments', 'POST', body);
        context?.attachmentUploaded?.(attachment);
        const position = findPlaceholder(item.token);
        if (position) instance.chain().insertContentAt(position, attachmentContent(attachment, item.file)).run();
      } catch {
        success = false;
      }
    }
    return success;
  } finally {
    clearPendingAttachments();
  }
}
if (context?.pendingAttachments) context.flushPendingAttachments = flushPendingAttachments;
onBeforeUnmount(clearPendingAttachments);
const mode = ref("visual"), fullscreen=ref(false);
const length=computed(()=>mode.value==='visual'?editor.value?.getText().length || 0:(props.modelValue || '').length);
const paragraphStyle = ref('paragraph');
const selectedFontSize = ref('');
const fontSizes = [12, 14, 16, 18, 20, 24, 28, 32];
function syncFormatting(editor: import("@tiptap/core").Editor) {
  paragraphStyle.value = editor.isActive('heading') ? String(editor.getAttributes('heading').level) : 'paragraph';
  selectedFontSize.value = editor.getAttributes('importedTextStyle').fontSize || '';
}
const editor = useEditor({
  extensions: [
    StarterKit.configure({ paragraph: false, heading: false, link: { openOnClick: false }, trailingNode: props.compact ? false : undefined }),
    ImportedParagraph,
    ImportedHeading,
    TableKit,
    ResizableImage,
    AttachmentVideo,
    PendingAttachmentVideo,
    ImageClipboard.configure({onFailure:()=>ElMessage.warning('无法写入剪贴板，图片已保留，请重试')}),
    TaskList,
    TaskItem.configure({ nested: true }),
    Markdown,
    ImportedTextStyle,
    ImportedAlignment,
  ],
  content: editorContent(props.modelValue),
  contentType: "html",
  editable: !props.disabled,
  editorProps: {
    // Tab 键：正文里插入制表符（否则浏览器默认把焦点移出编辑区，等于「不能用 Tab」）。
    // 列表项内保留默认缩进层级、表格内保留跳到下一单元格，这两处不接管。
    handleKeyDown:(view,event)=>{
      if(props.disabled||event.key!=='Tab'||event.ctrlKey||event.metaKey||event.altKey||event.isComposing)return false;
      const {$from}=view.state.selection;
      for(let depth=$from.depth;depth>0;depth--){
        const name=$from.node(depth).type.name;
        if(['listItem','taskItem','tableCell','tableHeader'].includes(name))return false;
      }
      const {state}=view;
      const {empty,from}=state.selection;
      if(event.shiftKey && (!empty || !$from.parentOffset || state.doc.textBetween(from-1,from)!=='\t'))return false;
      event.preventDefault();
      const transaction=event.shiftKey?state.tr.delete(from-1,from):state.tr.insertText('\t');
      view.dispatch(transaction.scrollIntoView());
      return true;
    },
    handleClick:(_view,_position,event)=>{const anchor=event.target instanceof HTMLElement?event.target.closest('a[href]'):null;const href=anchor&&attachmentViewerLink(anchor.getAttribute('href')||'');if(!href)return false;event.preventDefault();event.stopPropagation();window.open(href,'_blank','noopener,noreferrer');return true;},
    handlePaste:(_view,event)=>{
      if(props.disabled)return false;
      const files=clipboardFiles(event.clipboardData);
      if(hasEditorImageFragment(event.clipboardData)){
        // Let ProseMirror restore its image fragment, while separately uploading real files.
        const attachments=files.filter(file=>!file.type.startsWith('image/'));
        if(attachments.length)void pasteFiles(attachments);
        return false;
      }
      if(!files.length){if(unavailableClipboardFile(event.clipboardData)){event.preventDefault();ElMessage.warning('浏览器未提供附件内容，无法从本机路径粘贴；请使用附件按钮选择文件上传');return true;}return false;}
      event.preventDefault();void pasteFiles(files);return true;
    },
    attributes: {
      role: "textbox",
      "aria-label": props.label || "富文本编辑区",
      "aria-multiline": "true",
    },
  },
  onTransaction: ({editor}) => syncFormatting(editor),
  onUpdate: ({ editor }) => emit("update:modelValue", editor.getHTML()),
});
watch(
  () => props.modelValue,
  (value) => {
    if (editor.value && (value || "") !== editor.value.getHTML())
      editor.value.commands.setContent(editorContent(value), {
        contentType: "html",
        emitUpdate: false,
      });
  },
);
watch(
  () => props.disabled,
  (value) => editor.value?.setEditable(!value),
);
const markdownRetainsHtml=computed(()=>mode.value==='markdown' && !!editor.value && needsHtmlMarkdown(editor.value.getJSON()));
function changeMode(value:string){
  if(!['visual','markdown','preview'].includes(value)||mode.value===value)return;
  if(value==='markdown' && editor.value)emit('update:modelValue',editorMarkdown(editor.value));
  mode.value=value;
}
async function link() {
  try {
    const result = await ElMessageBox.prompt(
      "填写链接地址（https://、http:// 或 mailto:）",
      "插入链接",
      {
        inputValue: editor.value?.getAttributes("link").href || "",
        inputPattern: /^(https?:\/\/|mailto:).+/i,
        inputErrorMessage: "请填写有效链接",
      },
    );
    editor.value
      ?.chain()
      .focus()
      .extendMarkRange("link")
      .setLink({ href: result.value })
      .run();
  } catch {
    /* Cancel leaves content unchanged. */
  }
}
async function image(){try{const result=await ElMessageBox.prompt('填写图片地址（https:// 或 http://）','插入图片',{inputPattern:/^https?:\/\/.+/i,inputErrorMessage:'请填写有效图片地址'});editor.value?.chain().focus().setImage({src:result.value}).run();}catch{/*取消*/}}
function paragraph(value: string) {
  const chain = editor.value?.chain().focus();
  if (value === 'paragraph') chain?.setParagraph().run();
  else chain?.setHeading({ level: Number(value) as 1 | 2 | 3 }).run();
}

function applyFontSize(value: string) {
  editor.value?.chain().focus().command(({ tr, state }) => {
    const style = state.schema.marks.importedTextStyle;
    if (!style) return false;
    const { from, to, empty, $from } = state.selection;
    const replacement = (marks: readonly Mark[]) => {
      const attributes = { ...style.isInSet(marks)?.attrs, fontSize: value || null };
      return Object.values(attributes).some(Boolean) ? style.create(attributes) : null;
    };
    if (empty) {
      const mark = replacement(state.storedMarks || $from.marks());
      tr.removeStoredMark(style);
      if (mark) tr.addStoredMark(mark);
      return true;
    }
    state.doc.nodesBetween(from, to, (node, position) => {
      if (!node.isText) return;
      const start = Math.max(from, position);
      const end = Math.min(to, position + node.nodeSize);
      const mark = replacement(node.marks);
      tr.removeMark(start, end, style);
      if (mark) tr.addMark(start, end, mark);
    });
    return true;
  }).run();
}
// 暴露编辑器实例与模式，供评论输入框实现输入 @ 即时弹出人员候选（13664）。
defineExpose({ editor, mode });
</script>
<template>
  <RichTextContent v-if="disabled" :value="modelValue" image-preview />
  <div v-else class="rich-editor" @keydown.capture="submitShortcut" @click.capture="previewImage" :class="{'comment-editor':compact,'editor-fullscreen':fullscreen}">
    <div v-if="!compact" class="rich-toolbar body-rich-toolbar">
      <el-select v-if="mode==='visual'" :model-value="paragraphStyle" aria-label="段落样式" class="paragraph-style" @change="paragraph"><el-option label="正文" value="paragraph"/><el-option label="标题一" value="1"/><el-option label="标题二" value="2"/><el-option label="标题三" value="3"/></el-select>
      <el-select v-if="mode==='visual'" :model-value="selectedFontSize" aria-label="字号" placeholder="字号" class="paragraph-style" @change="applyFontSize">
        <el-option label="默认字号" value="" />
        <el-option v-for="size in fontSizes" :key="size" :label="size + ' px'" :value="size + 'px'" />
      </el-select>
      <RichFormatToolbar v-if="mode==='visual' && editor" :editor="editor" @link="link" @image="image"/>
      <el-button v-if="mode==='visual'" text :icon="Paperclip" aria-label="插入附件" title="选择附件并插入正文，最大50MB" :disabled="imageBusy" @click="attachmentInput?.click()"/><el-dropdown trigger="click" @command="changeMode"><el-button text aria-label="切换编辑模式">{{mode==='visual'?'富文本模式':mode==='markdown'?'Markdown 模式':'预览'}}⌄</el-button><template #dropdown><el-dropdown-menu><el-dropdown-item command="visual">富文本模式</el-dropdown-item><el-dropdown-item command="markdown">Markdown 模式</el-dropdown-item><el-dropdown-item command="preview">预览</el-dropdown-item></el-dropdown-menu></template></el-dropdown>
      <el-button text :icon="fullscreen?Close:FullScreen" :aria-label="fullscreen?'退出全屏':'全屏编辑'" @click="fullscreen=!fullscreen"/>
    </div>
    <input ref="attachmentInput" type="file" multiple hidden aria-label="选择富文本附件" @change="selectAttachments"/><p v-if="imageBusy" class="hint" role="status">图片或附件上传中…</p><EditorContent v-show="mode==='visual'" :editor="editor" />
    <p v-if="markdownRetainsHtml" class="hint rich-markdown-hint">已保留图片尺寸、合并单元格、对齐或文字样式所需的 HTML；切回富文本可继续编辑。</p>
    <el-input v-if="mode==='markdown'" :model-value="modelValue || ''" type="textarea" :rows="compact?4:10" :aria-label="(label || '富文本')+' Markdown'" placeholder="支持 Markdown 标题、列表、引用、代码和链接" @update:model-value="value=>emit('update:modelValue',value)"/>
    <div v-if="mode==='preview'" class="rich-preview"><RichTextContent :value="modelValue" image-preview/></div>
    <div v-if="compact" class="comment-editor-bottom">
      <div class="comment-tools"><slot name="tools"/><el-popover v-if="mode==='visual'" trigger="click" placement="top-start" :width="340" popper-class="comment-format-popover"><template #reference><el-button text aria-label="评论格式" title="文字格式"><u>A</u></el-button></template><RichFormatToolbar v-if="editor" :editor="editor" compact @link="link"/></el-popover><el-button text aria-label="文本源码" title="切换文本源码" :class="{active:mode==='markdown'}" @click="changeMode(mode==='markdown'?'visual':'markdown')">{ }</el-button><el-button text aria-label="预览评论" title="预览" @click="changeMode(mode==='preview'?'visual':'preview')">◫</el-button></div>
      <small class="muted">{{length}} 字</small><slot name="actions"/>
    </div>
  </div>
<el-image-viewer v-if="previewSource" :url-list="[previewSource]" :z-index="3100" teleported hide-on-click-modal @close="previewSource=''"/>
</template>

<style scoped>
.rich-markdown-hint{margin:0;padding:8px 12px;border-bottom:1px solid var(--el-border-color-light);font-size:12px;line-height:18px}
.rich-editor :deep(img){cursor:zoom-in}
.rich-editor :deep(img.ProseMirror-selectednode){outline:2px solid var(--el-color-primary);outline-offset:2px}
.rich-editor :deep([data-resize-container]){max-width:100%;margin:8px 0}
.rich-editor :deep([data-resize-container]:has(img[data-image-align="center"])){justify-content:center}
.rich-editor :deep([data-resize-container]:has(img[data-image-align="right"])){justify-content:flex-end}
.rich-editor :deep([data-resize-container]:has(img[data-image-align="left"])){justify-content:flex-start}
.rich-editor :deep([data-resize-wrapper]){max-width:100%;min-width:0}
.rich-editor :deep([data-resize-wrapper]>img){display:block;max-width:100%}
.rich-editor :deep([data-resize-handle]){display:none;width:12px;height:12px;box-sizing:border-box;border:2px solid var(--el-bg-color);border-radius:50%;background:var(--el-color-primary);z-index:2}
.rich-editor :deep([data-resize-container].ProseMirror-selectednode [data-resize-wrapper]),.rich-editor :deep([data-resize-state="true"] [data-resize-wrapper]){outline:1px solid var(--el-color-primary)}
.rich-editor :deep([data-resize-container].ProseMirror-selectednode [data-resize-handle]),.rich-editor :deep([data-resize-state="true"] [data-resize-handle]){display:block}
.rich-editor :deep([data-resize-handle="top-left"]){transform:translate(-50%,-50%);cursor:nwse-resize}
.rich-editor :deep([data-resize-handle="top-right"]){transform:translate(50%,-50%);cursor:nesw-resize}
.rich-editor :deep([data-resize-handle="bottom-left"]){transform:translate(-50%,50%);cursor:nesw-resize}
.rich-editor :deep([data-resize-handle="bottom-right"]){transform:translate(50%,50%);cursor:nwse-resize}
.rich-editor :deep(.tiptap[contenteditable="false"] [data-resize-handle]){display:none}
</style>

<style scoped>.rich-editor :deep(video){display:block;max-width:100%;max-height:480px;margin:8px 0;background:var(--el-fill-color-light);border-radius:4px}</style>

<style scoped>.rich-editor :deep(a[href*="/api/attachments/"]){color:var(--el-color-primary);text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}</style>
