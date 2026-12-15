import {computed,onMounted,onUnmounted,ref,watch} from 'vue';
type Point={x:number;y:number};
const storageKey='pms-ai-floating-position-v1';
export function boundFloatingPosition(point:Point,width:number,height:number,viewportWidth:number,viewportHeight:number):Point{
  return {x:Math.max(8,Math.min(point.x,Math.max(8,viewportWidth-width-8))),y:Math.max(8,Math.min(point.y,Math.max(8,viewportHeight-height-8)))};
}
export function useFloatingAssistant(open:()=>void){
  const floatingButton=ref<HTMLElement>(),position=ref<Point>(),isDragging=ref(false);
  let gesture:{id:number;x:number;y:number;left:number;top:number;moved:boolean}|undefined;
  let ignoreClick=false,clickTimer:ReturnType<typeof setTimeout>|undefined;
  const floatingStyle=computed(()=>position.value?{left:position.value.x+'px',top:position.value.y+'px',right:'auto',bottom:'auto'}:{});
  function bounded(point:Point){return boundFloatingPosition(point,floatingButton.value?.offsetWidth||108,floatingButton.value?.offsetHeight||40,window.innerWidth,window.innerHeight);}
  function resize(){if(position.value)position.value=bounded(position.value);}
  function dragStart(event:PointerEvent){
    if(event.button!==0)return;
    const element=event.currentTarget as HTMLElement,rect=element.getBoundingClientRect();
    gesture={id:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top,moved:false};
    element.setPointerCapture?.(event.pointerId);
  }
  function dragMove(event:PointerEvent){
    if(!gesture||gesture.id!==event.pointerId)return;
    const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y;
    if(!gesture.moved&&Math.hypot(dx,dy)<5)return;
    gesture.moved=true;isDragging.value=true;ignoreClick=true;event.preventDefault();
    position.value=bounded({x:gesture.left+dx,y:gesture.top+dy});
  }
  function dragEnd(event:PointerEvent){
    if(!gesture||gesture.id!==event.pointerId)return;
    const moved=gesture.moved;gesture=undefined;isDragging.value=false;
    if(moved&&position.value){try{localStorage.setItem(storageKey,JSON.stringify(position.value));}catch{/* Position persistence is optional. */}}
    if(clickTimer!==undefined)clearTimeout(clickTimer);
    clickTimer=setTimeout(()=>{ignoreClick=false;clickTimer=undefined;},0);
  }
  function activateAssistant(event?:MouseEvent){if(ignoreClick&&event?.detail!==0){event?.preventDefault();return;}open();}
  watch(floatingButton,resize);
  onMounted(()=>{
    try{const saved=JSON.parse(localStorage.getItem(storageKey)||'null');if(saved&&Number.isFinite(saved.x)&&Number.isFinite(saved.y))position.value=bounded(saved);}catch{/* Ignore invalid local preferences. */}
    window.addEventListener('resize',resize);
  });
  onUnmounted(()=>{window.removeEventListener('resize',resize);if(clickTimer!==undefined)clearTimeout(clickTimer);});
  return {floatingButton,floatingStyle,isDragging,dragStart,dragMove,dragEnd,activateAssistant};
}
