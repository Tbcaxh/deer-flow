// Calendar-relative view values are evaluated on every read in the organization's timezone.
const day=(d:Date)=>d.toISOString().slice(0,10);
export function relativeRange(token:string,clock=new Date()):[string,string]|null{
 const local=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(clock);
 const now=new Date(local+'T00:00:00Z'),start=new Date(now),end=new Date(now);
 if(token==='@today'){}else if(token==='@tomorrow'){start.setUTCDate(start.getUTCDate()+1);end.setUTCDate(end.getUTCDate()+1);}else if(token==='@yesterday'){start.setUTCDate(start.getUTCDate()-1);end.setUTCDate(end.getUTCDate()-1);}
 else if(['@this_week','@last_week','@next_week'].includes(token)){const shift=token==='@last_week'?-7:token==='@next_week'?7:0;start.setUTCDate(start.getUTCDate()-(start.getUTCDay()+6)%7+shift);end.setTime(start.getTime());end.setUTCDate(end.getUTCDate()+6);}
 else if(['@this_month','@last_month','@next_month'].includes(token)){const shift=token==='@last_month'?-1:token==='@next_month'?1:0;start.setUTCDate(1);start.setUTCMonth(start.getUTCMonth()+shift);end.setUTCFullYear(start.getUTCFullYear(),start.getUTCMonth()+1,0);}
 else return null;
 return [day(start),day(end)];
}
export function matchViewValue(original:unknown,text:string,operator:string,value:string,dateLike=false,clock=new Date()):boolean{
 const empty=original===null||original===undefined||original===''||(Array.isArray(original)&&original.length===0);
 if(operator==='empty')return empty;if(operator==='filled')return !empty;
 if(operator==='in'||operator==='notin'){const options=value.split(/[、,，\n]/).map(v=>v.trim()).filter(Boolean),values=Array.isArray(original)?original.map(String):[text];const found=options.some(v=>values.includes(v));return operator==='in'?found:!found;}
 const range=dateLike?relativeRange(value,clock):null;
 if(range){if(empty)return operator==='ne';const actual=String(original).slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(actual))return false;const inside=actual>=range[0]&&actual<=range[1];return operator==='eq'?inside:operator==='ne'?!inside:operator==='gte'?actual>=range[0]:operator==='lte'?actual<=range[1]:false;}
 if(operator==='contains')return text.includes(value);if(operator==='eq')return text===value;if(operator==='ne')return text!==value;
 if(empty)return false;
 const a=typeof original==='number'?original:Number(original),b=Number(value),cmp=Number.isFinite(a)&&Number.isFinite(b)?a-b:text.localeCompare(value,'zh-CN',{numeric:true});return operator==='gte'?cmp>=0:cmp<=0;
}

export interface ViewCondition {field:string;operator:string;value:string;required?:boolean}
// Old quick filters were always ANDed with the condition expression.
export function unifiedConditions(config:{conditions:ViewCondition[];condition_logic?:string;relation?:string;completion?:string;query?:string;tag?:string}):ViewCondition[]{
 const rows=config.conditions.map(c=>c.field==='completion'?{...c,field:'category',operator:(c.value==='done'?c.operator:(c.operator==='ne'?'eq':'ne')),value:'done'}:{...c});
 const add=(field:string,operator:string,value:string)=>rows.push({field,operator,value,...(config.condition_logic==='or'&&config.conditions.length?{required:true}:{})});
 if(config.relation&&config.relation!=='all')add('relation','eq',config.relation);
 if(config.completion&&config.completion!=='all')add('category',config.completion==='done'?'eq':'ne','done');
 if(config.query)add('title','contains',config.query);
 if(config.tag)add('tags','in',config.tag);
 return rows;
}
export function evaluateConditions(conditions:ViewCondition[],logic:string|undefined,match:(c:ViewCondition)=>boolean):boolean{
 const required=conditions.filter(c=>c.required),regular=conditions.filter(c=>!c.required);
 return required.every(match)&&(!regular.length||(logic==='or'?regular.some(match):regular.every(match)));
}

export function archiveCondition(conditions:ViewCondition[],fallback="active"):ViewCondition[]{return conditions.some(c=>c.field==='archive')?conditions:[{field:'archive',operator:'eq',value:fallback,required:true},...conditions];}
