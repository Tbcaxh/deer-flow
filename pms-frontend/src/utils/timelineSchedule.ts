const DAY=86400000;
interface ScheduledTask {start?:string|null;due?:string|null;start_date_only?:number|boolean;due_date_only?:number|boolean;is_milestone?:boolean}
function instant(value:string,dateOnly=false){
  if(dateOnly||/^\d{4}-\d{2}-\d{2}$/.test(value))return Date.parse(value.slice(0,10)+'T00:00:00+08:00');
  const normalized=value.replace(' ','T');return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)?normalized:normalized+'+08:00');
}
/** The timeline shows calendar span, separately from the task's standard execution effort. */
export function scheduledInterval(task:ScheduledTask):{start:number;end:number}|undefined {
  if(task.is_milestone){const value=task.due||task.start;if(!value)return;const time=instant(value);return Number.isFinite(time)?{start:time,end:time}:undefined;}
  if(!task.start||!task.due)return;
  const start=instant(task.start,!!task.start_date_only),end=instant(task.due,!!task.due_date_only)+(task.due_date_only||/^\d{4}-\d{2}-\d{2}$/.test(task.due)?DAY:0);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)return;
  return {start,end};
}
export function scheduledSpanLabel(task:ScheduledTask):string {
  if(task.is_milestone)return '';
  const interval=scheduledInterval(task);if(!interval)return '未排期';
  let seconds=Math.round((interval.end-interval.start)/1000);
  const days=Math.floor(seconds/86400);seconds%=86400;const hours=Math.floor(seconds/3600);seconds%=3600;const minutes=Math.floor(seconds/60);seconds%=60;
  return [days?days+'d':'',hours?hours+'h':'',minutes?minutes+'m':'',seconds?seconds+'s':''].filter(Boolean).join(' ')||'0m';
}
