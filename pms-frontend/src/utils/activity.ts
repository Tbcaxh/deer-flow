import {richTextSummary} from './richTextSummary';

/** Audit payloads may contain legacy editor HTML. They are always presented as text. */
export function activityValue(value:unknown):string {
  if(value==null || value==='' || value==='None' || value==='null')return '未设置';
  const source=typeof value==='string'?value:typeof value==='object'?'配置内容':String(value);
  return richTextSummary(source).replace(/(?:https?:\/\/[^\s]+)?\/api\/editor-images\/[^\s<>"')]+/g,'[图片]') || '未设置';
}

export {activityExcerpt} from './changeExcerpt';
