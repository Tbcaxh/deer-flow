import type {InjectionKey,ComputedRef,Ref} from 'vue';
import type {Attachment} from '../types';
export type RichTextAttachment=Attachment & {task_id:string};
export interface RichTextContext {projectId:ComputedRef<string>;taskId:ComputedRef<string|undefined>;uploads:Ref<number>;attachmentUploaded?:(attachment:RichTextAttachment)=>void;
  /** 创建任务时暂存的待上传附件数（无 taskId 时粘贴视频先占位，13692）。 */
  pendingAttachments?:Ref<number>;
  /** 任务创建成功后由编辑器注册：上传占位附件并把占位节点替换为真实附件内容。 */
  flushPendingAttachments?:(taskId:string)=>Promise<boolean>}
export const richTextContext:InjectionKey<RichTextContext>=Symbol('task-rich-text-context');
