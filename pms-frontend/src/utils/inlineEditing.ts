import {provide,onMounted,onUnmounted,nextTick,type InjectionKey} from 'vue';
interface Entry {element:HTMLElement;save:()=>Promise<boolean>;cancel:()=>void}
export interface InlineEditing {release:()=>void;activate:(entry:Entry,begin:()=>Promise<void>)=>Promise<void>;commit:()=>Promise<boolean>}
export const inlineEditingKey:InjectionKey<InlineEditing>=Symbol('inline-task-editing');
export function provideInlineEditing(){
 let active:Entry|undefined,pending:Promise<boolean>|undefined;
 async function commit(){
  if(pending)return pending;
  if(!active)return true;
  const entry=active;
  pending=entry.save().then(ok=>{if(ok && active===entry)active=undefined;return ok;}).finally(()=>{pending=undefined;});
  return pending;
 }
 const controller:InlineEditing={commit,release(){active=undefined;},async activate(entry,begin){if(active?.element===entry.element)return;if(!await commit())return;active=entry;await begin();}};
 function outside(event:PointerEvent){const node=event.target as HTMLElement;if(!active || active.element.contains(node) || node.closest('.el-popper,.el-message-box,.el-overlay-dialog'))return;void commit();}
 // Dialog content is inside the overlay too: only the actual mask should be ignored by the document handler.
 function pointer(event:PointerEvent){const node=event.target as HTMLElement;if(node.closest('.el-dialog')){if(active && !active.element.contains(node) && !node.closest('.inline-editable-field,.inline-custom-field,.el-popper'))void commit();}else outside(event);}
 function keydown(event:KeyboardEvent){const node=event.target as HTMLElement;if(!active || !active.element.contains(node) || event.isComposing)return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();active.cancel();active=undefined;}else if(event.key==='Enter' && !node.closest('textarea,.tiptap,[contenteditable=true]')){const entry=active;setTimeout(()=>{if(active===entry && !Array.from(document.querySelectorAll('.el-popper [role=listbox]')).some(node=>node.getClientRects().length))void commit();},0);}}
 onMounted(()=>{document.addEventListener('pointerdown',pointer,true);document.addEventListener('keydown',keydown,true);});
 onUnmounted(()=>{document.removeEventListener('pointerdown',pointer,true);document.removeEventListener('keydown',keydown,true);});
 provide(inlineEditingKey,controller);return controller;
}
export async function focusField(element:HTMLElement){
 await nextTick();
 const input=element.querySelector<HTMLElement>('[contenteditable=true]') || element.querySelector<HTMLInputElement>('textarea:not([disabled]),input:not([disabled])');
 input?.focus();
 // Element Plus attaches its toggle handler to the wrapper/input, not the select root.
 // Focus may already open automatic-dropdown selects, so inspect it after Vue updates.
 const select=input?.closest<HTMLElement>('.el-select');
 if(!select)return;
 await nextTick();
 if(input?.getAttribute('aria-expanded')!=='true')select.querySelector<HTMLElement>('.el-select__wrapper:not(.is-disabled)')?.click();
}
