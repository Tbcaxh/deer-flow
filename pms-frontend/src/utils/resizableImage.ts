import Image from '@tiptap/extension-image';
import {ResizableNodeView,type Attributes} from '@tiptap/core';
import {closeHistory} from '@tiptap/pm/history';

function dimension(value:unknown):number|null {
  if(typeof value!=='number' && typeof value!=='string')return null;
  if(typeof value==='string' && !/^\d+(?:\.\d+)?(?:px)?$/.test(value.trim()))return null;
  const size=Number.parseFloat(String(value));
  return Number.isFinite(size) && size>0 && size<=100000 ? size : null;
}

/** Persisted dimensions remain unchanged when a narrower editor displays the image. */
export function fittedImageSize(attrs:{width?:unknown;height?:unknown},naturalWidth:number,naturalHeight:number,maxWidth:number){
  const width=dimension(attrs.width),height=dimension(attrs.height);
  const ratio=naturalWidth>0 && naturalHeight>0 ? naturalWidth/naturalHeight : 1;
  const sourceWidth=width || (height?height*ratio:naturalWidth);
  const sourceHeight=height || (width?width/ratio:naturalHeight);
  if(!(sourceWidth>0 && sourceHeight>0))return null;
  const scale=maxWidth>0 ? Math.min(1,maxWidth/sourceWidth) : 1;
  return {width:sourceWidth*scale,height:sourceHeight*scale};
}

/** Reuse Tiptap's official drag/ratio/history implementation, adding responsive bounds. */
export const ResizableImage=Image.extend({
  addAttributes(){
    const inherited:Attributes=this.parent?.() || {};
    return {
      ...inherited,
      ...Object.fromEntries(['width','height'].map(key=>[key,{
        ...inherited[key],default:null,
        parseHTML:(element:HTMLElement)=>dimension(element.getAttribute(key)) || dimension(element.style.getPropertyValue(key)),
        renderHTML:(attrs:Record<string,unknown>)=>dimension(attrs[key]) ? {[key]:dimension(attrs[key])} : {},
      }])),
    };
  },
  addNodeView(){
    const create=this.parent?.();
    if(!create)return null;
    return props=>{
      const view=create(props);
      if(!(view instanceof ResizableNodeView))return view;
      const image=view.element as HTMLImageElement;
      const availableWidth=()=>{
        const parent=view.container.parentElement;
        if(!parent)return 0;
        const style=getComputedStyle(parent);
        return Math.max(0,parent.clientWidth-Number.parseFloat(style.paddingLeft||'0')-Number.parseFloat(style.paddingRight||'0'));
      };
      const syncSize=()=>{
        const maxWidth=availableWidth();
        view.maxSize=maxWidth>0 ? {width:maxWidth} : undefined;
        if(view.container.dataset.resizeState==='true')return;
        const size=fittedImageSize(view.node.attrs,image.naturalWidth,image.naturalHeight,maxWidth);
        if(size){image.style.width=`${size.width}px`;image.style.height=`${size.height}px`;view.wrapper.style.width=`${size.width}px`;}
      };
      const onUpdate=view.onUpdate;
      view.onUpdate=(...args)=>{const accepted=onUpdate?.(...args);if(accepted!==false)syncSize();return accepted!==false;};
      const onResize=view.onResize;
      view.onResize=(width,height)=>{onResize?.(width,height);view.wrapper.style.width=`${width}px`;};
      const onCommit=view.onCommit;
      view.onCommit=(width,height)=>{
        if(!props.editor.isEditable)return;
        props.editor.view.dispatch(closeHistory(props.editor.state.tr));
        onCommit(width,height);
        props.editor.view.dispatch(closeHistory(props.editor.state.tr));
      };
      const prepareResize=(event:Event)=>{
        if(!props.editor.isEditable){event.preventDefault();event.stopImmediatePropagation();return;}
        if((event.target as HTMLElement).closest('[data-resize-handle]'))syncSize();
      };
      view.container.addEventListener('mousedown',prepareResize,true);
      view.container.addEventListener('touchstart',prepareResize,true);
      image.addEventListener('load',syncSize);
      const observer=typeof ResizeObserver!=='undefined' ? new ResizeObserver(syncSize) : undefined;
      let destroyed=false;
      queueMicrotask(()=>{if(!destroyed){syncSize();if(view.container.parentElement)observer?.observe(view.container.parentElement);}});
      const destroy=view.destroy.bind(view);
      view.destroy=()=>{destroyed=true;observer?.disconnect();image.removeEventListener('load',syncSize);view.container.removeEventListener('mousedown',prepareResize,true);view.container.removeEventListener('touchstart',prepareResize,true);destroy();};
      return view;
    };
  },
}).configure({resize:{enabled:true,directions:['top-left','top-right','bottom-left','bottom-right'],minWidth:48,minHeight:24,alwaysPreserveAspectRatio:true}});
