import {reactive} from 'vue';
export interface MinimizedTask{id:string;projectId:string;title:string}
export const minimizedTasks=reactive<MinimizedTask[]>([]);
export function minimizeTask(task:MinimizedTask){const old=minimizedTasks.findIndex(item=>item.id===task.id);if(old>=0)minimizedTasks.splice(old,1);minimizedTasks.push(task);}
export function removeMinimizedTask(id:string){const i=minimizedTasks.findIndex(item=>item.id===id);if(i>=0)minimizedTasks.splice(i,1);}
