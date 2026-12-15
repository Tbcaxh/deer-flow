import type {ObjectDirective} from 'vue';
const observers=new WeakMap<HTMLElement,ResizeObserver>();
export function headerNeedsCompact(available:number,label:number,extra:number){return available<label+extra;}
export const vHeaderFit:ObjectDirective<HTMLElement>={mounted(el){
 const update=()=>{const label=el.querySelector<HTMLElement>('.task-column-label');if(!label)return;const style=getComputedStyle(label),canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)return;ctx.font=style.font;const text=ctx.measureText(label.textContent||'').width;const actions=el.querySelector<HTMLElement>('.task-title-create')?.getBoundingClientRect().width||0;el.classList.toggle('compact-header',headerNeedsCompact(el.clientWidth,text,actions+52));};
 const observer=new ResizeObserver(update);observer.observe(el);observers.set(el,observer);update();
},updated(el){observers.get(el)?.unobserve(el);observers.get(el)?.observe(el)},beforeUnmount(el){observers.get(el)?.disconnect();observers.delete(el)}};
