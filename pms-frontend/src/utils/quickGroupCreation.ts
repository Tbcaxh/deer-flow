import type {FieldDef,Project,Task,TaskType} from '../types';

export interface CreationGroup {key:string;label:string;value:unknown;typeId?:string}
/** A group's display name is never used as an ID. Values are resolved for the chosen type. */
export function quickGroupPatch(group:CreationGroup|undefined,type:TaskType,project:Project,field?:FieldDef,priorities:{id:string;name:string}[]=[]):Partial<Task> {
  if(!group||group.key==='none')return {};
  const {key,label,value}=group;
  const empty=value==null||value===''||Array.isArray(value)&&!value.length;
  if(key.startsWith('field:')){
    if(!field)throw new Error('此任务类型不包含当前分组属性，请选择其他任务类型');
    let selected=value;
    if(field.type==='select'&&!empty){
      if(typeof selected!=='string')throw new Error('此分组不能直接用于当前属性');
      selected=field.label_aliases?.[selected]||selected;
      if(!field.options?.includes(String(selected)))throw new Error('分组选项不属于此任务类型，请选择其他任务类型');
    }
    if(field.type==='table')return {};
    return {fields:{[field.key]:empty?null:JSON.parse(JSON.stringify(selected))}};
  }
  if(key==='status'||key==='category'){
    const states=type.states.filter(state=>key==='category'?state.category===value:(group.typeId===type.id?state.id===value:state.name===label));
    if(states.length!==1)throw new Error('此分组对应多个状态或无可用状态，请补充信息后选择具体状态');
    return {status:states[0].id};
  }
  if(key==='type_id'){
    if(value!==type.id)throw new Error('请选择当前分组对应的任务类型');
    return {};
  }
  if(key==='project_id'){
    if(value!==project.id)throw new Error('所选项目与当前分组不一致');
    return {};
  }
  if(key==='priority'){
    if(empty)return {priority:null as unknown as string};
    const options=priorities.filter(option=>option.name===label);
    if(options.length!==1)throw new Error('分组优先级不属于当前任务类型，请选择其他任务类型');
    return {priority:options[0].id};
  }
  if(['owner','start','due'].includes(key))return {[key]:empty?null:value};
  if(['participants','line_ids','tags'].includes(key))return {[key]:empty?[]:JSON.parse(JSON.stringify(value))};
  if(['iteration','description'].includes(key))return {[key]:empty?'':String(value)};
  if(['duration','duration_unit','is_milestone','access_mode'].includes(key))return {[key]:value};
  // Task number, creator, timestamps and other system fields cannot be assigned on creation.
  return {};
}
