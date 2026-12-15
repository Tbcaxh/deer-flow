interface HierarchyTask { id:string; parent_id?:string|null }
export function timelineRows<T extends HierarchyTask>(matched:T[], available:T[], hierarchy='flat', overrides:Record<string,boolean>={}, includeContext=true){
  if(hierarchy==='flat')return matched.map(task=>({task,level:0,hasChildren:false,expanded:false}));
  const byId=new Map(available.map(task=>[task.id,task])),included=new Map(matched.map(task=>[task.id,task]));
  const rank=new Map(matched.map((task,i)=>[task.id,i]));
  if(includeContext)for(const task of matched){let parent=task.parent_id;const seen=new Set([task.id]);while(parent&&byId.has(parent)&&!seen.has(parent)){seen.add(parent);included.set(parent,byId.get(parent)!);rank.set(parent,Math.min(rank.get(parent)??Infinity,rank.get(task.id)!));parent=byId.get(parent)!.parent_id;}}
  const children=new Map<string,T[]>(),roots:T[]=[];
  for(const task of included.values()){if(task.parent_id&&included.has(task.parent_id)&&task.parent_id!==task.id){const siblings=children.get(task.parent_id)||[];siblings.push(task);children.set(task.parent_id,siblings);}else roots.push(task);}
  const sort=(list:T[])=>list.sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
  const result:{task:T;level:number;hasChildren:boolean;expanded:boolean}[]=[],seen=new Set<string>();
  const depth=hierarchy.startsWith('depth:')?Math.max(1,Math.min(10,Number(hierarchy.slice(6))||1)):1;
  function visit(task:T,level:number){if(seen.has(task.id))return;seen.add(task.id);const descendants=children.get(task.id)||[],hasChildren=descendants.length>0;const expanded=hierarchy!=='parents'&&(overrides[task.id]??(hierarchy==='expanded'||level+1<depth));result.push({task,level,hasChildren,expanded});if(expanded)for(const child of sort(descendants))visit(child,level+1);}
  for(const root of sort(roots))visit(root,0);
  // Broken historical cycles remain visible rather than disappearing.
  if(!roots.length)for(const task of sort([...included.values()]))if(!seen.has(task.id))visit(task,0);
  return result;
}
