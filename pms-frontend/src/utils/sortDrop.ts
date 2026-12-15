import type {ObjectDirective} from 'vue';
import './sortDrop.css';
export function moveAtBoundary<T>(list:T[],source:T,target:T,after:boolean):T[]{
 const result=[...list],from=result.indexOf(source);if(from<0||source===target||!result.includes(target))return result;
 result.splice(from,1);result.splice(result.indexOf(target)+(after?1:0),0,source);return result;
}
type DropOptions={active:boolean;drop:(index:number,after:boolean)=>void;indexForTarget?:(target:HTMLElement)=>number;table?:boolean;axis?:'x'|'y'};
const cleanups=new WeakMap<HTMLElement,()=>void>();
const optionUpdaters=new WeakMap<HTMLElement,(value:DropOptions)=>void>();
export const vSortDrop:ObjectDirective<HTMLElement,DropOptions>={
 mounted(el,binding){let options=binding.value,marked:HTMLElement|undefined;
  const clear=()=>{marked?.removeAttribute('data-sort-insert');marked?.removeAttribute('data-sort-axis');marked=undefined};
  const row=(event:DragEvent)=>options.table?(event.target as Element)?.closest<HTMLElement>('tbody tr'):el;
  const isAfter=(event:DragEvent,target:HTMLElement)=>{const rect=target.getBoundingClientRect();return options.axis==='x'?event.clientX>=rect.left+rect.width/2:event.clientY>=rect.top+rect.height/2};
  const over=(event:DragEvent)=>{if(!options.active)return;const target=row(event);if(!target||!el.contains(target))return;event.preventDefault();if(event.dataTransfer)event.dataTransfer.dropEffect='move';clear();marked=target;target.dataset.sortAxis=options.axis||'y';target.dataset.sortInsert=isAfter(event,target)?'after':'before'};
  const drop=(event:DragEvent)=>{if(!options.active)return;const target=row(event);if(!target||!el.contains(target))return;event.preventDefault();event.stopPropagation();const after=isAfter(event,target);const index=options.indexForTarget?options.indexForTarget(target):options.table?Array.from(el.querySelectorAll('tbody tr')).indexOf(target):0;clear();options.drop(index,after)};
  const leave=(event:DragEvent)=>{if(!el.contains(event.relatedTarget as Node))clear()};
  el.addEventListener('dragover',over);el.addEventListener('drop',drop);el.addEventListener('dragleave',leave);document.addEventListener('dragend',clear);document.addEventListener('drop',clear);
  const updateOptions=(value:DropOptions)=>{options=value;if(!value.active)clear()};optionUpdaters.set(el,updateOptions);cleanups.set(el,()=>{clear();el.removeEventListener('dragover',over);el.removeEventListener('drop',drop);el.removeEventListener('dragleave',leave);document.removeEventListener('dragend',clear);document.removeEventListener('drop',clear);optionUpdaters.delete(el)});
 },updated(el,binding){optionUpdaters.get(el)?.(binding.value)},beforeUnmount(el){cleanups.get(el)?.();cleanups.delete(el)}
};
