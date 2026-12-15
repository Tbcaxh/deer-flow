export const AI_IMAGE_LIMIT=3,AI_IMAGE_BYTES=4*1024*1024;
export interface ChatImage{name:string;data_url:string}
export interface SuggestionTask {title:string;number?:number;due?:string|null;owner?:string|null;is_milestone?:boolean;completed?:boolean;archived_at?:string|null;deleted_at?:string|null}
export function analysisPrompts(projectName?:string,tasks:SuggestionTask[]=[],today=new Date().toLocaleDateString('sv-SE')){
  if(!projectName)return ['比较全部可访问项目的进度与风险，列出优先关注的项目','汇总全部可访问项目的逾期任务与负责人分布','比较各项目的任务描述和完成情况，指出信息缺失','汇总各项目的里程碑进度与延期风险'];
  const visible=tasks.filter(task=>!task.archived_at&&!task.deleted_at),open=visible.filter(task=>!task.completed),overdue=open.filter(task=>task.due&&task.due.slice(0,10)<today),unassigned=open.filter(task=>!task.owner),milestones=visible.filter(task=>task.is_milestone);
  const prompts=[`分析“${projectName}”的项目风险，并给出优先处理建议`];
  const focus=overdue[0]||unassigned[0]||milestones.find(task=>!task.completed)||open[0]||visible[0];
  if(focus)prompts.push(`分析“${projectName}”的${focus.number?'#'+focus.number+' ':''}“${focus.title}”，指出当前进展、缺失信息和下一步建议`);
  if(overdue.length)prompts.push(`分析“${projectName}”中当前可见的${overdue.length}项逾期未完成任务，建议处理顺序`);
  if(unassigned.length)prompts.push(`分析“${projectName}”中当前可见的${unassigned.length}项未分配负责人任务，指出责任落实风险`);
  if(milestones.length)prompts.push(`分析“${projectName}”中当前可见的${milestones.length}项里程碑的进度与延期风险`);
  if(prompts.length<4)prompts.push(`分析“${projectName}”的任务描述和完成情况，指出信息缺失`);
  if(prompts.length<4)prompts.push(`分析“${projectName}”的任务进度与负责人分布`);
  return prompts.slice(0,4);
}
export function imageFileError(file:Pick<File,'size'|'type'>,count:number){if(count>=AI_IMAGE_LIMIT)return `每次最多发送${AI_IMAGE_LIMIT}张图片`;if(!['image/png','image/jpeg','image/webp'].includes(file.type))return '请选择PNG、JPEG或WebP图片';if(file.size>AI_IMAGE_BYTES)return '每张图片最多4MB';return '';}
export async function readChatImage(file:File):Promise<ChatImage>{return {name:file.name||'截图.png',data_url:await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('图片读取失败，请重新选择'));reader.readAsDataURL(file);})};}
