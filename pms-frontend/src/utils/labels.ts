export const fieldTypeNames:Record<string,string>={text:'文本',richtext:'富文本',integer:'整数',decimal:'小数',percent:'百分比',date:'日期',datetime:'日期时间',checkbox:'复选框',select:'选择',table:'表格'};
export const deliveryStatusNames:Record<string,string>={pending:'待发送',sending:'发送中',processing:'发送中',accepted:'已受理',unknown:'状态待核对',failed:'发送失败',skipped:'已跳过',unconfigured:'未配置'};

export const taskStateColor=(state?:{color?:string;category?:string})=>state?.color || ({todo:'#f56c6c',doing:'#e6a23c',done:'#67c23a'} as Record<string,string>)[state?.category || ''] || '#537bd8';
/** 状态标签样式：颜色作为底色（淡底+同色描边+同色文字），不再只给文字上色。 */
export function taskStateChipStyle(state?:{color?:string;category?:string}){
  const color=taskStateColor(state);
  return {backgroundColor:color+'22',borderColor:color+'66',color};
}
export function taskDisplayNumber(task:{number?:number;fields?:Record<string,unknown>;source_id?:string}|undefined,type?:{fields:{key:string;name:string}[]}){
  if(!task)return '';
  if(task.number!==undefined)return String(task.number);
  const field=type?.fields.find(field=>field.name==='编号');
  const value=field?task.fields?.[field.key]:null;
  return value!==null && value!==undefined && value!=='' ? String(value) : /^\d+$/.test(task.source_id || '') ? task.source_id! : '';
}
