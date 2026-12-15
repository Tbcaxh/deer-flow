import type {CopyableView} from './viewCopy';

export interface RenameableView<C> extends CopyableView<C> {
  scope:string;
  owner_id?:string;
}

export function canRenameView(view:{scope:string;owner_id?:string}|undefined,userId:string|undefined,projectAdmin=false):boolean {
  if(!view||!userId)return false;
  return view.scope==='personal'?view.owner_id===userId:view.scope==='project'&&projectAdmin;
}

/** Match the existing server contract; names are labels, not unique identifiers. */
export function viewNameError(value:unknown):string|undefined {
  if(typeof value!=='string'||!value.trim())return '请填写视图名称';
  if(Array.from(value.trim()).length>100)return '视图名称不能超过100个字';
}

export interface ViewRenameDependencies<C,V extends RenameableView<C>> {
  request:<T>(path:string,method:string,body:unknown)=>Promise<T>;
  pendingSave:Promise<unknown>|undefined;
  resolveSource:()=>V|undefined;
  canRename:(view:V)=>boolean;
  isActive:()=>boolean;
}

/** Keep the stored definition unchanged except for its name, after pending edits settle. */
export async function requestViewRename<C,V extends RenameableView<C>>(name:string,dependencies:ViewRenameDependencies<C,V>):Promise<V|undefined> {
  const {request,pendingSave,resolveSource,canRename,isActive}=dependencies;
  const error=viewNameError(name);
  if(error)throw new Error(error);
  if(!isActive())return;
  await pendingSave;
  if(!isActive())return;
  const source=resolveSource();
  if(!source)throw new Error('原视图已不存在，请刷新后重试');
  if(!canRename(source))throw new Error('无权重命名此视图');
  const nextName=name.trim();
  if(source.name===nextName)return;
  return request<V>('/task-views/'+source.id,'PATCH',{
    name:nextName,
    config:JSON.parse(JSON.stringify(source.config)),
    _version:source._version,
  });
}
