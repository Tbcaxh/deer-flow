export interface StoredViewPreference<C> {
  selected:string;
  config?:C;
  view_configs?:Record<string,C>;
  view_config_versions?:Record<string,number>;
  hidden_views?:string[];
  view_order?:string[];
}
const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value));
const validId=(id:string)=>/^builtin:(?:all|owner|open|done)$/.test(id)||/^[a-zA-Z0-9_-]{1,64}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id);

/** Upgrade the previous single-config preference without applying it to every builtin view. */
export function storedViewConfigs<C>(preference:StoredViewPreference<C>|null|undefined,valid:(value:unknown)=>value is C):Record<string,C> {
  const configs=preference?.view_configs||{};
  const result:Record<string,C>={};
  for(const id of storedViewKeys(preference,valid))result[id]=copy((Object.hasOwn(configs,id)?configs[id]:preference?.config) as C);
  return result;
}

export function mergeStoredViewConfigs<C>(local:StoredViewPreference<C>|null|undefined,remote:StoredViewPreference<C>|null|undefined,valid:(value:unknown)=>value is C):Record<string,C> {
  return {...storedViewConfigs(remote,valid),...storedViewConfigs(local,valid)};
}

/** Same validity rules as storedViewConfigs but only the ids — no config copies. */
export function storedViewKeys<C>(preference:StoredViewPreference<C>|null|undefined,valid:(value:unknown)=>value is C):string[] {
  const result:string[]=[];
  for(const [id,config] of Object.entries(preference?.view_configs||{}))if(validId(id)&&valid(config))result.push(id);
  const id=preference?.selected;
  if(id&&validId(id)&&!result.includes(id)&&valid(preference?.config))result.push(id);
  return result;
}

/** Keep each snapshot's revision with the same source that supplied its config. */
export function mergeStoredViewVersions<C>(local:StoredViewPreference<C>|null|undefined,remote:StoredViewPreference<C>|null|undefined,valid:(value:unknown)=>value is C):Record<string,number> {
  const result:Record<string,number>={};
  for(const source of [remote,local])for(const id of storedViewKeys(source,valid)){
    const version=source?.view_config_versions?.[id];
    if(typeof version==='number'&&Number.isSafeInteger(version)&&version>0)result[id]=version;
    else delete result[id];
  }
  return result;
}

/** Migrate ids stored by older clients to their current builtin names. */
export const migrateBuiltinViewId=(id:string):string=>id==='builtin:archived'?'builtin:done':id;

/** A saved selection resolves when it names a builtin or one of the known custom views. */
export function isResolvableViewId(id:string,builtinIds:readonly string[],customIds:Iterable<string>):boolean {
  return builtinIds.includes(id)||[...customIds].includes(id);
}

export function rememberViewConfig<C>(cache:Record<string,C>,id:string,config:C,shared=false):Record<string,C> {
  if(shared||!validId(id))return cache;
  return {...cache,[id]:copy(config)};
}

/** Shared definitions remain authoritative; personal snapshots never mutate definitions. */
export function restoreViewConfig<C>(cache:Record<string,C>,id:string,fallback:C,shared=false,definitionVersion?:number,versions:Record<string,number>={}):C {
  const currentRevision=definitionVersion===undefined||versions[id]===definitionVersion;
  return copy(!shared&&currentRevision&&Object.hasOwn(cache,id)?cache[id]:fallback);
}
