import {ref,onMounted,onUnmounted} from 'vue';
export function deadlineTone(task:{due?:string|null;archived_at?:string|null},done:boolean,now=Date.now()):string{
 if(done||task.archived_at||!task.due)return '';
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 const day=task.due.slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return '';
 if(day<today)return 'deadline-overdue';
 if(day>today)return '';
 if(task.due.length>10){const value=task.due.replace(' ','T');const time=Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(value)?value:value+'+08:00');if(Number.isFinite(time)&&time<now)return 'deadline-overdue';}
 return 'deadline-today';
}
export function useDeadlineClock(){const now=ref(Date.now());let timer:ReturnType<typeof setInterval>;onMounted(()=>{timer=setInterval(()=>now.value=Date.now(),60000)});onUnmounted(()=>clearInterval(timer));return now;}
export function deadlineLabel(tone:string){return tone==='deadline-overdue'?'已逾期':tone==='deadline-today'?'今日截止':'';}
