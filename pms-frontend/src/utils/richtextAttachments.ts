import {Node,mergeAttributes} from '@tiptap/core';
export const ATTACHMENT_BYTES=50*1024*1024;
const videoExtensions=/\.(mp4|webm|ogg|mov)$/i;
const safeVideoSource=(value:unknown)=>typeof value==='string'&&/^\/api\/attachments\/[a-f0-9]{32}\/preview$/.test(value)?value:null;
export const AttachmentVideo=Node.create({
  name:'attachmentVideo',group:'block',atom:true,draggable:true,
  addAttributes(){return {src:{default:null,parseHTML:element=>safeVideoSource(element.getAttribute('src'))},title:{default:'视频'}};},
  parseHTML(){return [{tag:'video[src]',getAttrs:element=>safeVideoSource((element as HTMLElement).getAttribute('src'))?{}:false}];},
  renderHTML({HTMLAttributes}){return ['video',mergeAttributes(HTMLAttributes,{src:safeVideoSource(HTMLAttributes.src),controls:'',preload:'metadata'})];},
});
// 创建任务时（尚无 taskId）粘贴视频的暂存占位节点：blob 预览 + token 标记，任务创建后替换为真实附件（13692）。
export const PendingAttachmentVideo=Node.create({
  name:'pendingAttachmentVideo',group:'block',atom:true,draggable:true,
  addAttributes(){return {src:{default:null},name:{default:'视频'},token:{default:null}};},
  parseHTML(){return [{tag:'video[data-pending-attachment]'}];},
  renderHTML({node,HTMLAttributes}){return ['video',mergeAttributes(HTMLAttributes,{src:node.attrs.src,controls:'',preload:'metadata','data-pending-attachment':node.attrs.token,'data-pending-name':node.attrs.name})];},
});
export function attachmentContent(attachment:{id:string;name:string},file:Pick<File,'type'|'name'>){
  const link={type:'paragraph',content:[{type:'text',text:attachment.name,marks:[{type:'link',attrs:{href:'/api/attachments/'+attachment.id+'/view',target:'_blank',rel:'noopener noreferrer'}}]}]};
  return videoExtensions.test(file.name)?[{type:'attachmentVideo',attrs:{src:'/api/attachments/'+attachment.id+'/preview',title:attachment.name}},link]:[link];
}
type FileClipboard=Pick<DataTransfer,'files'> & Partial<Pick<DataTransfer,'items'|'types'|'getData'>>;
export function clipboardFiles(data:FileClipboard|null){
  const candidates=[...Array.from(data?.files||[]),...Array.from(data?.items||[]).filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter((file):file is File=>!!file)];
  const unique=new Map<string,File>();
  for(const file of candidates){const key=[file.name,file.size,file.type,file.lastModified].join('\0');if(!unique.has(key))unique.set(key,file);}
  return [...unique.values()];
}
/** A pasted path is not the file's bytes; never fetch the user's local filesystem. */
export function unavailableClipboardFile(data:FileClipboard|null){
  return !!data&&(Array.from(data.types||[]).includes('Files')||/^\s*file:\/\//im.test(data.getData?.('text/uri-list')||data.getData?.('text/plain')||''));
}
