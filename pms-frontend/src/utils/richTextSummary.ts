import {marked} from 'marked';
import DOMPurify from 'dompurify';

/** Compact read-only summaries never show HTML/Markdown syntax or mount rich content. */
export function richTextSummary(value:unknown):string {
  if(typeof value!=='string'||!value)return '';
  const html=DOMPurify.sanitize(marked.parse(value,{async:false,gfm:true}));
  const spaced=html.replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote)>|<br\s*\/?\s*>/gi,' ');
  const document=new DOMParser().parseFromString(spaced,'text/html');
  document.querySelectorAll('img').forEach(image=>image.replaceWith(document.createTextNode('[图片]')));
  return document.body.textContent?.replace(/\s+/g,' ').trim()||'';
}
