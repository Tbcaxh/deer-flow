export interface CopyableView<C> {
  id:string;
  name:string;
  config:C;
  _version:number;
}

export interface ViewCopySnapshot<C> {
  id:string;
  name:string;
  projectId:string|null;
  config:C;
  saved:boolean;
}

/** A prompt or an asynchronous save must not change which view is being copied. */
export function captureViewCopy<C>(id:string,name:string,projectId:string|null,config:C,saved:boolean):ViewCopySnapshot<C> {
  return {id,name,projectId,config:JSON.parse(JSON.stringify(config)),saved};
}

export interface ViewCopyDependencies<C,V extends CopyableView<C>> {
  request:<T>(path:string,method:string,body:unknown)=>Promise<T>;
  pendingSave:()=>Promise<unknown>|undefined;
  resolveSource:()=>V|undefined;
  isActive:()=>boolean;
}

/** Copy a saved definition only after its last edit has succeeded, using its new version. */
export async function requestViewCopy<C,V extends CopyableView<C>>(snapshot:ViewCopySnapshot<C>,name:string,dependencies:ViewCopyDependencies<C,V>):Promise<V|undefined> {
  const {request,pendingSave,resolveSource,isActive}=dependencies;
  if(!isActive())return;
  if(snapshot.saved){
    // More edits may have joined the queue while an earlier save was in progress.
    let pending:Promise<unknown>|undefined;
    do {pending=pendingSave();await pending;} while(pending!==pendingSave());
  }
  if(!isActive())return;
  if(snapshot.saved){
    const source=resolveSource();
    if(!source)throw new Error('原视图已不存在，请刷新后重试');
    return request<V>('/task-views/'+source.id+'/copy','POST',{name:name.trim(),_version:source._version});
  }
  return request<V>('/task-views','POST',{
    name:name.trim(),scope:'personal',project_id:snapshot.projectId,
    config:JSON.parse(JSON.stringify(snapshot.config)),
  });
}
