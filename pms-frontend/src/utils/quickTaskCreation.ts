import type {Project,Task,TaskType} from '../types';

/** Browser-local calendar date shared by quick creation and the full editor. */
export function localDate(value = new Date()): string {
  const pad = (number: number) => String(number).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

export interface QuickTaskDraft {
  title:string;
  typeId:string;
  defaults?:Partial<Task>;
  parent?:Pick<Task,'id'|'project_id'|'type_id'|'title'|'can_edit'|'archived_at'|'line_ids'|'iteration'>;
}

/** The caller passes an already scoped project; no fallback to a global type is allowed. */
export function quickCreationTypes(project:Project,visibleTypes:Pick<TaskType,'id'>[]):TaskType[] {
  const visible=new Set(visibleTypes.map(type=>type.id));
  return project.types.filter(type=>visible.has(type.id));
}

export function initialQuickType(types:Pick<TaskType,'id'>[],parent?:Pick<Task,'type_id'>):string {
  return (parent&&types.find(type=>type.id===parent.type_id)||types[0])?.id||'';
}

/** Dates match the full editor; explicit group values win. No implicit owner assignment. */
export function quickTaskBody(project:Project,draft:QuickTaskDraft,defaultPriority:string|null=null) {
  const title=draft.title.trim();
  if(!title)throw new Error('请填写任务标题');
  if(title.length>300)throw new Error('任务标题最多300字');
  const type=project.types.find(type=>type.id===draft.typeId);
  if(!type)throw new Error('当前组件没有此任务类型的创建权限');
  if(draft.parent&&(draft.parent.project_id!==project.id||!draft.parent.can_edit||draft.parent.archived_at))throw new Error('当前任务不能添加子任务');
  const status=type.states.find(state=>state.category==='todo')?.id;
  if(!status)throw new Error('此任务类型没有可用的初始状态');
  const today=localDate();
  return {
    status,
    owner:null,start:today,due:today,participants:[],fields:{},priority:defaultPriority,
    line_ids:[...(draft.parent?.line_ids||[])],iteration:draft.parent?.iteration||'',
    ...JSON.parse(JSON.stringify(draft.defaults||{})),
    // Group defaults can never change identity or parentage.
    title,type_id:type.id,parent_id:draft.parent?.id||null,
  };
}

/** Required business fields are completed through the existing full editor. */
export function quickTaskMissingFields(type:TaskType,body:ReturnType<typeof quickTaskBody>):string[] {
  const names:Record<string,string>={title:'任务标题',type_id:'任务类型',status:'任务状态',owner:'负责人',participants:'参与人',line_ids:'计划线',start:'开始时间',due:'截止时间',priority:'优先级',iteration:'迭代',description:'任务描述',tags:'标签',parent_id:'父任务'};
  const detailOnly=new Set(['is_milestone','access_mode','allowed_roles','dependencies','successors']);
  const required=new Set([...(type.creation_form?.required||[]),...type.fields.filter(field=>field.required).map(field=>'field:'+field.key)]);
  return [...required].filter(key=>{
    if(detailOnly.has(key)||['duration','duration_unit'].includes(key))return false;
    const value=key.startsWith('field:')?(body.fields as Record<string,unknown>)[key.slice(6)]:(body as Record<string,unknown>)[key];
    return value==null||value===''||(Array.isArray(value)&&!value.length);
  }).map(key=>type.fields.find(field=>'field:'+field.key===key)?.name||names[key]||'必填字段');
}

export function quickCreateKey(event:{key:string;isComposing?:boolean;keyCode?:number},composing=false):'save'|'cancel'|undefined {
  if(event.isComposing||composing||event.keyCode===229)return;
  return event.key==='Enter'?'save':event.key==='Escape'?'cancel':undefined;
}

/** Insert an input row without changing the real task collection or selection state. */
export function quickTaskRows<T extends {id:string;children?:T[]}>(rows:T[],draft:T,parentId?:string,flat=false):T[] {
  if(!parentId)return [draft,...rows];
  if(flat){const index=rows.findIndex(row=>row.id===parentId);return index<0?rows:[...rows.slice(0,index+1),draft,...rows.slice(index+1)];}
  let found=false;
  const visit=(items:T[]):T[]=>items.map(row=>{
    if(row.id===parentId){found=true;return {...row,children:[draft,...(row.children||[])]};}
    if(row.children?.length)return {...row,children:visit(row.children)};
    return row;
  });
  const nested=visit(rows);
  if(found)return nested;
  return rows;
}

export function taskAncestorIds(tasks:{id:string;parent_id?:string|null}[],id:string):string[] {
  const byId=new Map(tasks.map(task=>[task.id,task])),seen=new Set<string>(),ids:string[]=[];
  let current:string|undefined=id;
  while(current&&!seen.has(current)){seen.add(current);ids.unshift(current);current=byId.get(current)?.parent_id||undefined;}
  return ids;
}

export function renderedTaskNode<T extends {id:string;children?:T[]}>(rows:T[],id:string):T|undefined {
  for(const row of rows){if(row.id===id)return row;const nested=row.children&&renderedTaskNode(row.children,id);if(nested)return nested;}
}
