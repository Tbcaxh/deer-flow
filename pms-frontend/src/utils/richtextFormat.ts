import { Extension, Mark, mergeAttributes, type Editor } from '@tiptap/core';
import Paragraph from '@tiptap/extension-paragraph';
import Heading from '@tiptap/extension-heading';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

const htmlStart=/^\s*<(?:div|p|h[1-6]|table|ul|ol|li|blockquote|pre|span|strong|b|em|i|u|s|a|img|video|hr|br)(?:\s|>|\/)/i;

/** The editor parses HTML directly. Markdown is rendered once before sanitizing. */
export function editorContent(source='') {
  const html=htmlStart.test(source)?source:marked.parse(source,{async:false,gfm:true,breaks:true});
  return DOMPurify.sanitize(html,{FORBID_TAGS:['script','style','iframe','object','embed','form','input','svg','math']});
}

/** Node rules also apply to native HTML paste and setContent reloads. */
export const ImportedParagraph=Paragraph.extend({
  parseHTML(){return (this.parent?.()||[]).map(rule=>{
    if(!('tag' in rule))return rule;
    return {...rule,preserveWhitespace:'full' as const,getAttrs:(element:HTMLElement)=>{
      // A block image cannot be an inline child of a paragraph. Parse only
      // this empty wrapper as a container instead of manufacturing an empty p.
      if(imageOnlyParagraph(element))return false;
      return rule.getAttrs?rule.getAttrs(element):rule.attrs||null;
    }};
  });},
});
export const ImportedHeading=Heading.extend({
  parseHTML(){return (this.parent?.()||[]).map(rule=>({...rule,preserveWhitespace:'full' as const}));},
});

function validColor(value:unknown){return typeof value==='string'&&/^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%+-]+\)|[a-z]+)$/i.test(value)?value:null;}
function validSize(value:unknown){return typeof value==='string'&&/^\d+(?:\.\d+)?(?:px|pt|em|rem|%)$/i.test(value)?value:null;}
function validAlignment(value:unknown){return typeof value==='string'&&['left','center','right','justify'].includes(value)?value:null;}
function validImageAlignment(value:unknown){return typeof value==='string'&&['left','center','right'].includes(value)?value:null;}
function imageOnlyParagraph(element:HTMLElement){
  return element.tagName==='P'&&element.childNodes.length===1&&element.firstElementChild?.tagName==='IMG'&&
    element.getAttributeNames().every(name=>name==='style')&&
    Array.from({length:element.style.length},(_,index)=>element.style.item(index)).every(name=>name==='text-align')&&
    (!element.style.textAlign||!!validImageAlignment(element.style.textAlign));
}
function importedImageAlignment(element:HTMLElement){
  const parent=element.parentElement?.closest<HTMLElement>('p,figure');
  return validImageAlignment(element.getAttribute('data-image-align'))||validImageAlignment(element.style.textAlign)||
    validImageAlignment(element.getAttribute('align'))||validImageAlignment(parent?.style.textAlign);
}
function validIndent(value:unknown){
  if(typeof value!=='string')return null;
  const indent=value.trim().toLowerCase();
  return /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|pt|em|rem))$/.test(indent)&&Number.isFinite(parseFloat(indent))?indent:null;
}

/** Worktile's imported inline formatting must survive a visual edit elsewhere. */
export const ImportedTextStyle=Mark.create({
  name:'importedTextStyle',
  addAttributes(){return {
    color:{default:null,parseHTML:element=>validColor(element.style.color),renderHTML:()=>({})},
    backgroundColor:{default:null,parseHTML:element=>validColor(element.style.backgroundColor),renderHTML:()=>({})},
    fontSize:{default:null,parseHTML:element=>validSize(element.style.fontSize),renderHTML:()=>({})},
  };},
  parseHTML(){return [{tag:'span[style]',getAttrs:element=>element instanceof HTMLElement && (element.style.color||element.style.backgroundColor||element.style.fontSize)?{}:false}];},
  renderHTML({mark,HTMLAttributes}){
    const styles=[validColor(mark.attrs.color)&&'color:'+mark.attrs.color,validColor(mark.attrs.backgroundColor)&&'background-color:'+mark.attrs.backgroundColor,validSize(mark.attrs.fontSize)&&'font-size:'+mark.attrs.fontSize].filter(Boolean).join(';');
    return ['span',mergeAttributes(HTMLAttributes,styles?{style:styles}:{}),0];
  },
});

export const ImportedAlignment=Extension.create({
  name:'importedAlignment',
  addGlobalAttributes(){return [{types:['paragraph','heading','tableCell','tableHeader'],attributes:{
    textAlign:{default:null,parseHTML:element=>validAlignment(element.style.textAlign),renderHTML:attributes=>validAlignment(attributes.textAlign)?{style:'text-align:'+attributes.textAlign}:{}},
  }},{types:['paragraph','heading'],attributes:{
    textIndent:{default:null,parseHTML:element=>validIndent(element.style.textIndent),renderHTML:attributes=>{
      const indent=validIndent(attributes.textIndent);
      return indent?{style:'text-indent:'+indent}:{};
    }},
  }},{types:['image'],attributes:{
    textAlign:{default:null,parseHTML:importedImageAlignment,renderHTML:attributes=>{
      const align=validImageAlignment(attributes.textAlign);
      return align?{'data-image-align':align}:{};
    }},
  }}];},
});

function textForWhitespace(value:unknown):string {
  if(!value||typeof value!=='object')return '';
  const node=value as {type?:string;text?:string;content?:unknown[]};
  if(node.type==='text')return node.text||'';
  if(node.type==='hardBreak')return '\n';
  return node.content?.map(textForWhitespace).join('')||'';
}

export function needsHtmlMarkdown(value:unknown):boolean {
  if(!value||typeof value!=='object')return false;
  const node=value as {type?:string;attrs?:Record<string,unknown>;marks?:unknown[];content?:unknown[]};
  // Markdown can trim edge spaces or reinterpret line breaks. Keep those
  // paragraphs as HTML, including whitespace split across adjacent marks.
  const significantWhitespace=['paragraph','heading'].includes(node.type||'')&&/ {2,}|[\t\r\n\u00a0]|^ | $/.test(textForWhitespace(node));
  return significantWhitespace||node.type==='attachmentVideo'||node.type==='importedTextStyle'||(node.type==='image'&&(Number(node.attrs?.width)>0||Number(node.attrs?.height)>0))||!!node.attrs?.textAlign||!!validIndent(node.attrs?.textIndent)||Number(node.attrs?.colspan)>1||Number(node.attrs?.rowspan)>1||!!node.marks?.some(needsHtmlMarkdown)||!!node.content?.some(needsHtmlMarkdown);
}

/** Markdown allows raw HTML for formats (e.g. merged cells) that it cannot express. */
export function editorMarkdown(editor:Pick<Editor,'getJSON'|'getHTML'|'getMarkdown'>){
  return needsHtmlMarkdown(editor.getJSON())?editor.getHTML():editor.getMarkdown();
}
