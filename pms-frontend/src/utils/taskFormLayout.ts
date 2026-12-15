import type {FieldDef,TaskFormConfig,TaskFormLayoutItem,TaskType} from '../types';

export const fixedTaskFields=['title','type_id','status','owner','start','due'] as const;
export const isFixedTaskField=(key:string)=>fixedTaskFields.some(item=>item===key);

export const nativeTaskFields=[
  ['title','任务标题'],['type_id','任务类型'],['status','任务状态'],['owner','负责人'],
  ['line_ids','计划线'],['is_milestone','里程碑'],['participants','参与人'],
  ['start','开始时间'],['due','截止时间'],['duration','标准执行时间'],['duration_unit','工期单位'],
  ['priority','优先级'],['iteration','迭代'],['parent_id','父任务'],['dependencies','前置任务'],
  ['successors','后置任务'],['access_mode','访问模式'],['allowed_roles','指定项目角色'],
  ['tags','标签'],['description','任务描述'],
] as const;

export function defaultFieldColumns(key:string,fields:FieldDef[]):number {
  const field=key.startsWith('field:')?fields.find(f=>'field:'+f.key===key):undefined;
  return field?.layout_columns || (field?(['table','richtext'].includes(field.type)?1:2):(['title','tags','description'].includes(key)?1:2));
}

// Layout does not determine visibility or clear values. Existing types keep their original order.
export function taskFormLayout(type:Pick<TaskType,'fields'|'creation_form'>):TaskFormLayoutItem[]{
  const keys=[...nativeTaskFields.map(([key])=>key),...type.fields.map(f=>'field:'+f.key)];
  const known=new Set<string>(keys),seen=new Set<string>(),layout:TaskFormLayoutItem[]=[];
  for(const item of type.creation_form?.layout || []){
    if(!known.has(item.key)||seen.has(item.key))continue;
    seen.add(item.key);
    layout.push({key:item.key,columns:[1,2,3,4].includes(item.columns)?item.columns:defaultFieldColumns(item.key,type.fields)});
  }
  for(const key of keys)if(!seen.has(key))layout.push({key,columns:defaultFieldColumns(key,type.fields)});
  return [...fixedTaskFields.map(key=>({key,columns:key==='title'?1:4})),...layout.filter(item=>!isFixedTaskField(item.key))];
}

export function withTaskFormLayout(config:TaskFormConfig|null|undefined,fields:FieldDef[],layout:TaskFormLayoutItem[]):TaskFormConfig{
  const known=new Set<string>([...nativeTaskFields.map(([key])=>key),...fields.map(f=>'field:'+f.key)]);
  return {
    visible:[...new Set([...fixedTaskFields,...(config?.visible || [...known]).filter(key=>known.has(key))])],
    ...(config?.detail_visible?{detail_visible:[...new Set([...fixedTaskFields,...config.detail_visible.filter(key=>known.has(key))])]}:{}),
    required:(config?.required || ['title','type_id']).filter(key=>known.has(key)),
    layout:layout.filter(item=>known.has(item.key)).map(item=>({...item})),
  };
}

// Page-design removals apply to both scenes of the active template only.
// Template settings can still configure the scenes independently afterwards.
export function withNativeFieldVisibility(config:TaskFormConfig,changes:Record<string,boolean>):TaskFormConfig{
  const editable=Object.entries(changes).filter(([key])=>!isFixedTaskField(key)&&nativeTaskFields.some(([native])=>native===key));
  if(!editable.length)return config;
  const result={...config,visible:[...config.visible],required:[...config.required],detail_visible:[...(config.detail_visible??config.visible)]};
  for(const [key,visible] of editable){
    for(const scene of ['visible','detail_visible'] as const){
      if(visible){if(!result[scene].includes(key))result[scene].push(key);}
      else result[scene]=result[scene].filter(item=>item!==key);
    }
    if(!visible)result.required=result.required.filter(item=>item!==key);
  }
  return result;
}

export function taskFieldVisible(type:Pick<TaskType,'creation_form'>|undefined,key:string,scene:'creation'|'detail'='creation'):boolean{
  if(isFixedTaskField(key))return true;
  const config=type?.creation_form;
  return !config || (scene==='detail'?(config.detail_visible ?? config.visible):config.visible).includes(key);
}
